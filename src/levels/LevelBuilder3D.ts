import * as THREE from 'three';
import type { BoxColliderDef, ChapterDef, StoryPropDef } from '../game/types';
import type { PBRMaterialLibrary } from '../materials/PBRMaterials';

export interface DoorVisualHandle {
  colliderId: string;
  opensOnFlag: string;
  mesh: THREE.Object3D;
  closedY: number;
}

export interface BuiltLevel3D {
  root: THREE.Group;
  rayOccluders: THREE.Object3D[];
  doors: DoorVisualHandle[];
  flickerLights: Array<{
    light: THREE.PointLight;
    baseIntensity: number;
    phase: number;
    cyclePeriod?: number;
    cycleDuty?: number;
  }>;
  interactableMarkers: Map<string, THREE.Mesh>;
  animatedProps: Array<{ mesh: THREE.Object3D; kind: string }>;
  particlePoints: THREE.Points;
  updateParticles: (dt: number, timeSec: number, rain: boolean) => void;
  updateDoorsAndLights: (timeSec: number, openFlags: Record<string, boolean>, dt: number) => void;
  updateWayfinding: (
    target: { x: number; y: number; z: number; requiresSwitchToMote?: boolean } | null,
    playerX: number,
    playerY: number,
    playerZ: number,
    hintActive: boolean,
    timeSec: number,
  ) => void;
  updateLiberationSequence: (triggered: boolean, dt: number, elapsed: number) => void;
}

export function buildLevel3D(
  chapter: ChapterDef,
  mats: PBRMaterialLibrary,
  isSoftwareGl: boolean,
): BuiltLevel3D {
  const root = new THREE.Group();
  const rayOccluders: THREE.Object3D[] = [];
  const doors: DoorVisualHandle[] = [];
  const flickerLights: BuiltLevel3D['flickerLights'] = [];
  const interactableMarkers = new Map<string, THREE.Mesh>();
  const animatedProps: BuiltLevel3D['animatedProps'] = [];

  let heroPodGlass: THREE.Mesh | null = null;
  let heroPodRing: THREE.Mesh | null = null;
  let masterSwitchLever: THREE.Group | null = null;
  let masterSwitchLamp: THREE.MeshBasicMaterial | null = null;
  const towerBeaconMats: THREE.MeshBasicMaterial[] = [];
  const podSleeves: Array<{ glass: THREE.Mesh; sleeper: THREE.Group; initZ: number; initX: number }> = [];
  const roadPolesLeft: THREE.Vector3[] = [];
  const roadPolesRight: THREE.Vector3[] = [];

  // 1. Atmospheric lighting (high-contrast horror + twilight horizon clarity)
  const hemi = new THREE.HemisphereLight(
    chapter.colorScript.keyLightHex,
    chapter.colorScript.fillLightHex,
    chapter.colorScript.outdoor ? 0.85 : 0.72,
  );
  root.add(hemi);

  const dirKey = new THREE.DirectionalLight(
    chapter.colorScript.keyLightHex,
    chapter.colorScript.outdoor ? 1.05 : 0.88,
  );
  dirKey.position.set(10, 22, 14);
  if (!isSoftwareGl) {
    dirKey.castShadow = true;
    dirKey.shadow.mapSize.set(1024, 1024);
    dirKey.shadow.camera.near = 2;
    dirKey.shadow.camera.far = 75;
    dirKey.shadow.camera.left = -28;
    dirKey.shadow.camera.right = 28;
    dirKey.shadow.camera.top = 28;
    dirKey.shadow.camera.bottom = -28;
    dirKey.shadow.bias = -0.0005;
  }
  root.add(dirKey);

  // Exterior twilight/dusk mountain ridge, glowing moon, and distant horizon silhouettes for outdoor levels
  if (chapter.colorScript.outdoor) {
    const isTower = chapter.colorScript.biome === 'tower';
    const moonDisc = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 24),
      new THREE.MeshBasicMaterial({
        color: isTower ? 0xfbbf24 : 0xdbeafe,
        transparent: true,
        opacity: 0.52,
        fog: false,
      }),
    );
    moonDisc.position.set(-16, 22, -78);
    root.add(moonDisc);

    const ridgeMat = new THREE.MeshStandardMaterial({
      color: isTower ? 0x161210 : 0x101324,
      roughness: 0.96,
    });
    for (let i = -5; i <= 5; i++) {
      const h = 7 + ((Math.abs(i) * 5 + 3) % 7);
      const ridge = new THREE.Mesh(new THREE.ConeGeometry(11, h, 6), ridgeMat);
      ridge.position.set(i * 15, h * 0.42 - 0.8, -68 - Math.abs(i) * 2.5);
      root.add(ridge);
    }

    // Highway dashed yellow center line strips for Chapter 2 Dead Highway
    if (chapter.colorScript.biome === 'dusk_highway') {
      const stripeMat = new THREE.MeshBasicMaterial({ color: 0xd97706 });
      for (let z = 14; z >= -62; z -= 3.6) {
        const s1 = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 1.65), stripeMat);
        s1.rotation.x = -Math.PI * 0.5;
        s1.position.set(-0.14, 0.015, z);
        root.add(s1);
        const s2 = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 1.65), stripeMat);
        s2.rotation.x = -Math.PI * 0.5;
        s2.position.set(0.14, 0.015, z);
        root.add(s2);
      }
    }
  }

  // 2. Build 3D architectural colliders (floors, terrain shoulders, walls, glass, doors)
  for (const col of chapter.colliders) {
    const mesh = buildColliderMesh(col, mats);
    mesh.position.set(col.x, col.y, col.z);
    if (!col.transparent) {
      mesh.castShadow = Boolean(col.isWall);
      mesh.receiveShadow = true;
    }
    root.add(mesh);

    if (col.isWall && !col.transparent && !col.moteOnlyPass) {
      rayOccluders.push(mesh);
    }

    if (col.isDoor && col.opensOnFlag) {
      doors.push({
        colliderId: col.id,
        opensOnFlag: col.opensOnFlag,
        mesh,
        closedY: col.y,
      });
    }
  }

  // 3. Wet puddle decals on floor
  if (chapter.colorScript.wetFloor) {
    for (let i = 0; i < 6; i++) {
      const pz = 8 - i * 8;
      const px = (i % 2 === 0 ? 1 : -1) * (1.2 + (i % 3) * 0.7);
      const puddle = new THREE.Mesh(
        new THREE.CircleGeometry(1.4 + (i % 2) * 0.6, 20),
        mats.wetDecal,
      );
      puddle.rotation.x = -Math.PI * 0.5;
      puddle.position.set(px, 0.014, pz);
      root.add(puddle);
    }
  }

  // 4. Climbing ladders for climbVolumes
  for (const c of chapter.climbVolumes) {
    const ladder = new THREE.Group();
    const h = c.maxY - c.minY;
    for (const sx of [-0.24, 0.24]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, h, 8), mats.pipeMetal);
      rail.position.set(sx, h * 0.5, 0);
      ladder.add(rail);
    }
    const rungs = Math.floor(h / 0.36);
    for (let r = 0; r < rungs; r++) {
      const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.48, 8), mats.pipeMetal);
      rung.rotation.z = Math.PI * 0.5;
      rung.position.set(0, 0.28 + r * 0.36, 0);
      ladder.add(rung);
    }
    ladder.position.set(c.x, c.minY, c.z);
    ladder.rotation.y = c.facingYaw;
    root.add(ladder);
  }

  // 5. Practical ceiling/streetlights & PointLights
  const fixtureMat = new THREE.MeshStandardMaterial({ color: 0x1b222a, roughness: 0.5, metalness: 0.7 });
  chapter.lights.slice(0, 5).forEach((l, idx) => {
    const pt = new THREE.PointLight(l.color, l.intensity, l.radius * 1.45, 1.45);
    pt.position.set(l.x, l.y - 0.3, l.z);
    root.add(pt);

    if (!chapter.colorScript.outdoor) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 0.28), fixtureMat);
      housing.position.set(l.x, l.y, l.z);
      root.add(housing);

      const bulb = new THREE.Mesh(
        new THREE.BoxGeometry(0.84, 0.06, 0.16),
        new THREE.MeshBasicMaterial({ color: l.color }),
      );
      bulb.position.set(l.x, l.y - 0.06, l.z);
      root.add(bulb);
    }

    if (l.flicker || l.cyclePeriod) {
      flickerLights.push({
        light: pt,
        baseIntensity: l.intensity,
        phase: idx * 2.1,
        cyclePeriod: l.cyclePeriod,
        cycleDuty: l.cycleDuty,
      });
    }
  });

  // 6. Rich 3D Story Props
  for (const prop of chapter.storyProps) {
    const built = buildStoryProp(prop, mats, chapter.colorScript.accentHex, {
      onHeroTube: (glass, ring) => {
        heroPodGlass = glass;
        heroPodRing = ring;
      },
      onMasterSwitch: (lever, lampMat) => {
        masterSwitchLever = lever;
        masterSwitchLamp = lampMat;
      },
      onTowerBeacon: (mat) => {
        towerBeaconMats.push(mat);
      },
      onSomniaPod: (glass, sleeper) => {
        podSleeves.push({ glass, sleeper, initX: prop.x, initZ: prop.z });
      },
    });
    built.position.set(prop.x, prop.y, prop.z);
    if (prop.yaw) built.rotation.y = prop.yaw;
    if (prop.scale) built.scale.setScalar(prop.scale);
    root.add(built);

    if (prop.kind === 'signal_core' || prop.kind === 'dream_stream') {
      animatedProps.push({ mesh: built, kind: prop.kind });
    }
    if (prop.kind === 'utility_pole') {
      if (prop.x < 0) roadPolesLeft.push(new THREE.Vector3(prop.x + 0.55, prop.y + 5.7, prop.z));
      else roadPolesRight.push(new THREE.Vector3(prop.x - 0.55, prop.y + 5.7, prop.z));
    }
  }

  // Span sagging overhead power cables between sequential roadside utility poles
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x090b10 });
  const spanWireRow = (pts: THREE.Vector3[]) => {
    pts.sort((a, b) => a.z - b.z);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.distanceTo(b) > 26) continue;
      for (const offsetZ of [-0.35, 0.35]) {
        const p0 = new THREE.Vector3(a.x + offsetZ, a.y, a.z);
        const p2 = new THREE.Vector3(b.x + offsetZ, b.y, b.z);
        const mid = p0.clone().lerp(p2, 0.5);
        mid.y -= 1.05;
        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
        const wireGeo = new THREE.TubeGeometry(curve, 12, 0.024, 5, false);
        root.add(new THREE.Mesh(wireGeo, wireMat));
      }
    }
  };
  spanWireRow(roadPolesLeft);
  spanWireRow(roadPolesRight);

  // 7. Interactive terminal/beacon markers
  for (const inter of chapter.interactables) {
    const color =
      inter.requiredRole === 'mote'
        ? '#38bdf8'
        : inter.requiredRole === 'both'
          ? '#10b981'
          : '#f59e0b';
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.26, 0.34, 24),
      new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.78,
      }),
    );
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.set(inter.x, Math.max(0.03, inter.y - 0.95), inter.z);
    root.add(ring);
    interactableMarkers.set(inter.id, ring);

    if (
      inter.kind === 'fuse_panel' ||
      inter.kind === 'power_router' ||
      inter.kind === 'triad_console' ||
      inter.kind === 'key_pickup' ||
      inter.kind === 'broadcast_heist'
    ) {
      const ped = new THREE.Group();
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.14, 0.56), mats.pipeMetal);
      plinth.position.y = 0.07;
      ped.add(plinth);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.96, 0.4), mats.darkChassis);
      base.position.y = 0.55;
      base.castShadow = true;
      ped.add(base);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.34, 0.44), mats.podFrame);
      hood.position.set(0, 1.14, 0.02);
      hood.rotation.x = -0.22;
      ped.add(hood);
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.42, 0.22),
        new THREE.MeshBasicMaterial({ color }),
      );
      screen.position.set(0, 1.14, 0.245);
      screen.rotation.x = -0.22;
      ped.add(screen);
      const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.0, 8), mats.pipeMetal);
      conduit.position.set(-0.31, 0.5, -0.08);
      ped.add(conduit);
      ped.position.set(inter.x, 0, inter.z);
      root.add(ped);
    }
  }

  // 8. 3D Wayfinding Beacon + Pooled Floor Hint Arrows (Zero allocation during runtime)
  const beaconGroup = new THREE.Group();
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const beaconColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 3.6, 12, 1, true), beaconMat);
  beaconColumn.position.y = 1.8;
  beaconGroup.add(beaconColumn);

  const beaconRingMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  const beaconRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.55, 24), beaconRingMat);
  beaconRing.rotation.x = -Math.PI * 0.5;
  beaconRing.position.y = 0.05;
  beaconGroup.add(beaconRing);
  beaconGroup.visible = false;
  root.add(beaconGroup);

  const hintChevrons: THREE.Mesh[] = [];
  const chevronShape = new THREE.ConeGeometry(0.24, 0.45, 3);
  chevronShape.rotateX(Math.PI * 0.5);
  chevronShape.scale(1.1, 0.14, 1.1);
  for (let i = 0; i < 10; i++) {
    const cMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const chev = new THREE.Mesh(chevronShape, cMat);
    chev.visible = false;
    root.add(chev);
    hintChevrons.push(chev);
  }

  // 9. Pooled dust motes / rain particle field
  const pCount = isSoftwareGl ? 180 : 340;
  const positions = new Float32Array(pCount * 3);
  const speeds = new Float32Array(pCount);
  const spanX = chapter.bounds.maxX - chapter.bounds.minX;
  const spanZ = chapter.bounds.maxZ - chapter.bounds.minZ;
  for (let i = 0; i < pCount; i++) {
    positions[i * 3] = chapter.bounds.minX + Math.random() * spanX;
    positions[i * 3 + 1] = Math.random() * 5.6;
    positions[i * 3 + 2] = chapter.bounds.minZ + Math.random() * spanZ;
    speeds[i] = 0.3 + Math.random() * 0.7;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    color: chapter.colorScript.rain ? 0x9ec5e6 : 0xb8cbd9,
    size: chapter.colorScript.rain ? 0.08 : 0.055,
    transparent: true,
    opacity: chapter.colorScript.rain ? 0.52 : 0.34,
    depthWrite: false,
  });
  const particlePoints = new THREE.Points(pGeo, pMat);
  root.add(particlePoints);

  const updateParticles = (dt: number, timeSec: number, rain: boolean) => {
    const posAttr = pGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < pCount; i++) {
      const idx = i * 3;
      if (rain) {
        arr[idx + 1] -= (7.5 + speeds[i] * 3.5) * dt;
        if (arr[idx + 1] < 0.02) arr[idx + 1] = 5.8;
      } else {
        arr[idx] += Math.sin(timeSec * 0.6 + i) * 0.08 * dt;
        arr[idx + 1] += Math.cos(timeSec * 0.4 + i) * 0.05 * dt;
        if (arr[idx + 1] < 0.1) arr[idx + 1] = 4.6;
        if (arr[idx + 1] > 4.9) arr[idx + 1] = 0.2;
      }
    }
    posAttr.needsUpdate = true;
  };

  const updateDoorsAndLights = (
    timeSec: number,
    openFlags: Record<string, boolean>,
    dt: number,
  ) => {
    for (const d of doors) {
      const open = Boolean(openFlags[d.opensOnFlag]);
      const targetY = open ? d.closedY + 2.85 : d.closedY;
      d.mesh.position.y += (targetY - d.mesh.position.y) * (1 - Math.exp(-5.5 * dt));
    }

    if (heroPodGlass) {
      const escaped = Boolean(openFlags.ch1_pod_escaped);
      const targetY = escaped ? 3.55 : 1.32;
      heroPodGlass.position.y += (targetY - heroPodGlass.position.y) * (1 - Math.exp(-7 * dt));
      if (heroPodRing) {
        (heroPodRing.material as THREE.MeshBasicMaterial).color.setHex(
          escaped ? 0x10b981 : 0x38bdf8,
        );
      }
    }

    if (masterSwitchLever) {
      const shutdown = Boolean(openFlags.tower_master_shutdown);
      const targetRot = shutdown ? -0.92 : 0.45;
      masterSwitchLever.rotation.x += (targetRot - masterSwitchLever.rotation.x) * (1 - Math.exp(-8 * dt));
      if (masterSwitchLamp) {
        masterSwitchLamp.color.setHex(shutdown ? 0x10b981 : 0xef4444);
      }
    }

    for (const fl of flickerLights) {
      if (fl.cyclePeriod) {
        const mod = (timeSec % fl.cyclePeriod) / fl.cyclePeriod;
        fl.light.intensity = mod < (fl.cycleDuty ?? 0.5) ? fl.baseIntensity : 0.05;
      } else {
        const n = Math.sin(timeSec * 14 + fl.phase) * Math.sin(timeSec * 31 + fl.phase);
        fl.light.intensity = n > 0.88 ? fl.baseIntensity * 0.25 : fl.baseIntensity;
      }
    }

    for (const ap of animatedProps) {
      if (ap.kind === 'signal_core') {
        ap.mesh.rotation.y = timeSec * 0.45;
      }
    }
  };

  const updateWayfinding = (
    target: { x: number; y: number; z: number; requiresSwitchToMote?: boolean } | null,
    playerX: number,
    playerY: number,
    playerZ: number,
    hintActive: boolean,
    timeSec: number,
  ) => {
    if (!target) {
      beaconGroup.visible = false;
      for (const c of hintChevrons) c.visible = false;
      return;
    }

    beaconGroup.visible = true;
    beaconGroup.position.set(target.x, Math.max(0, target.y - 1.0), target.z);
    const tint = target.requiresSwitchToMote ? 0x38bdf8 : hintActive ? 0x22d3ee : 0xf59e0b;
    beaconMat.color.setHex(tint);
    beaconRingMat.color.setHex(tint);
    const pulseScale = 0.88 + Math.sin(timeSec * 4.2) * 0.16;
    beaconRing.scale.setScalar(pulseScale);
    beaconColumn.rotation.y = timeSec * 1.4;

    const dx = target.x - playerX;
    const dz = target.z - playerZ;
    const dist = Math.hypot(dx, dz);

    if (!hintActive || dist < 1.8) {
      for (const c of hintChevrons) c.visible = false;
      return;
    }

    const dirX = dx / dist;
    const dirZ = dz / dist;
    const yaw = Math.atan2(dirX, dirZ);
    const spacing = Math.min(2.2, (dist - 1.1) / 8);

    for (let i = 0; i < hintChevrons.length; i++) {
      const d = 1.4 + i * spacing;
      if (d > dist - 0.8) {
        hintChevrons[i].visible = false;
        continue;
      }
      const chev = hintChevrons[i];
      chev.visible = true;
      chev.position.set(playerX + dirX * d, Math.max(0.06, playerY + 0.06), playerZ + dirZ * d);
      chev.rotation.y = yaw;
      const wave = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(timeSec * 6.5 - i * 0.65));
      (chev.material as THREE.MeshBasicMaterial).opacity = wave;
    }
  };

  let liberationStarted = false;
  const updateLiberationSequence = (triggered: boolean, dt: number, elapsed: number) => {
    if (!triggered) return;
    if (!liberationStarted) {
      liberationStarted = true;
      for (const m of towerBeaconMats) {
        m.color.setHex(0x10b981);
      }
    }

    // Shift sky light toward clear warm sunrise gold
    const dawn = Math.min(1, elapsed / 3.5);
    hemi.color.set('#fef08a').lerp(new THREE.Color('#7dd3fc'), 0.25);
    hemi.intensity = 0.85 + dawn * 0.65;
    dirKey.color.set('#fde68a');
    dirKey.intensity = 1.05 + dawn * 0.8;

    // Retract Somnia Pod glasses upward and walk freed humans gently out along +Z
    podSleeves.forEach((ps, idx) => {
      ps.glass.position.y += (3.65 - ps.glass.position.y) * (1 - Math.exp(-4.5 * dt));
      const walkPhase = Math.max(0, elapsed - 0.55 - idx * 0.14);
      if (walkPhase > 0) {
        ps.sleeper.position.z = Math.min(4.2, walkPhase * 1.15);
        ps.sleeper.position.y = 0.04 * Math.abs(Math.sin(walkPhase * 7));
        // Lower from suspended pose down onto ground
        const standLerp = Math.min(1, walkPhase * 1.4);
        ps.sleeper.scale.y = 1;
        ps.sleeper.position.y -= (1 - standLerp) * 0.22;
      }
    });
  };

  return {
    root,
    rayOccluders,
    doors,
    flickerLights,
    interactableMarkers,
    animatedProps,
    particlePoints,
    updateParticles,
    updateDoorsAndLights,
    updateWayfinding,
    updateLiberationSequence,
  };
}

function buildColliderMesh(col: BoxColliderDef, mats: PBRMaterialLibrary): THREE.Object3D {
  const rx = Math.max(1, Math.round(Math.max(col.w, col.d) / 3));
  const ry = Math.max(1, Math.round(col.h / 2.2));
  const mat = mats.getRepeatedSurface(col.material, rx, ry);
  const geo = new THREE.BoxGeometry(col.w, col.h, col.d);
  const mesh = new THREE.Mesh(geo, mat);

  if (col.isDoor) {
    const group = new THREE.Group();
    group.add(mesh);
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(col.w * 0.96, 0.22, col.d + 0.04),
      mats.hazardTrim,
    );
    bar.position.y = -col.h * 0.4 + 0.14;
    group.add(bar);
    return group;
  }

  return mesh;
}

function buildStoryProp(
  prop: StoryPropDef,
  mats: PBRMaterialLibrary,
  accentHex: string,
  hooks: {
    onHeroTube: (glass: THREE.Mesh, ring: THREE.Mesh) => void;
    onMasterSwitch: (lever: THREE.Group, lampMat: THREE.MeshBasicMaterial) => void;
    onTowerBeacon: (mat: THREE.MeshBasicMaterial) => void;
    onSomniaPod: (glass: THREE.Mesh, sleeper: THREE.Group) => void;
  },
): THREE.Group {
  const g = new THREE.Group();

  if (prop.kind === 'hero_tube') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.95, 0.22, 20), mats.podFrame);
    base.position.y = 0.11;
    g.add(base);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.82, 0.36, 20), mats.podFrame);
    cap.position.y = 2.62;
    g.add(cap);

    // 4 heavy structural struts around Hero Containment Pod
    for (const ang of [Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.75, -Math.PI * 0.25]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.38, 0.12), mats.pipeMetal);
      strut.position.set(Math.sin(ang) * 0.78, 1.38, Math.cos(ang) * 0.78);
      g.add(strut);
    }

    const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.025, 8, 28), ringMat);
    glowRing.rotation.x = Math.PI * 0.5;
    glowRing.position.y = 2.42;
    g.add(glowRing);

    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.72, 2.2, 24, 1, true),
      mats.podFluid,
    );
    glass.position.y = 1.32;
    g.add(glass);

    hooks.onHeroTube(glass, glowRing);
    return g;
  }

  if (prop.kind === 'somnia_pod' || prop.kind === 'open_pod') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.26, 16), mats.podFrame);
    base.position.y = 0.13;
    g.add(base);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.68, 0.34, 16), mats.podFrame);
    cap.position.y = 2.48;
    g.add(cap);

    for (const ang of [0, Math.PI * 0.65, -Math.PI * 0.65]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.2, 0.12), mats.pipeMetal);
      rib.position.set(Math.sin(ang) * 0.62, 1.35, Math.cos(ang) * 0.62);
      g.add(rib);
    }

    if (prop.kind === 'somnia_pod') {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 2.05, 20), mats.podFluid);
      tank.position.y = 1.32;
      g.add(tank);

      const sleeper = new THREE.Group();
      const silMat = new THREE.MeshStandardMaterial({
        color: 0x22384a,
        emissive: new THREE.Color('#0c334a'),
        emissiveIntensity: 0.3,
        roughness: 0.6,
      });
      const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.34, 6, 10), silMat);
      chest.position.set(0, 1.34, 0.02);
      sleeper.add(chest);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 12), silMat);
      head.position.set(0, 1.74, 0.05);
      sleeper.add(head);
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.44, 4, 8), silMat);
        arm.position.set(side * 0.21, 1.24, 0.05);
        arm.rotation.z = side * 0.18;
        sleeper.add(arm);
        const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.58, 4, 8), silMat);
        leg.position.set(side * 0.09, 0.72, 0.01);
        sleeper.add(leg);
      }
      g.add(sleeper);

      const glowRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.58, 0.018, 8, 24),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      );
      glowRing.rotation.x = Math.PI * 0.5;
      glowRing.position.y = 2.31;
      g.add(glowRing);

      hooks.onSomniaPod(tank, sleeper);
    } else {
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), mats.darkChassis);
      cable.position.set(0.2, 1.8, 0.25);
      cable.rotation.z = 0.24;
      g.add(cable);
    }
    return g;
  }

  if (prop.kind === 'pine_tree') {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x102119, roughness: 0.85 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 3.2, 7), trunkMat);
    trunk.position.y = 1.6;
    trunk.castShadow = true;
    g.add(trunk);
    for (let t = 0; t < 3; t++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.75 - t * 0.38, 2.35, 8), leafMat);
      cone.position.y = 2.9 + t * 1.45;
      cone.castShadow = true;
      g.add(cone);
    }
    return g;
  }

  if (prop.kind === 'palm_tree') {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2f251e, roughness: 0.9 });
    const frondMat = new THREE.MeshStandardMaterial({
      color: 0x182b1d,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    // Slightly curved palm trunk segments
    let curY = 0;
    let curX = 0;
    for (let s = 0; s < 5; s++) {
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16 - s * 0.018, 0.19 - s * 0.018, 1.35, 8),
        trunkMat,
      );
      seg.position.set(curX, curY + 0.65, 0);
      seg.rotation.z = -0.06 * s;
      seg.castShadow = true;
      g.add(seg);
      curY += 1.25;
      curX += 0.07 * s;
    }
    // 6 arched tropical palm fronds matching the attached Once Human key art
    for (let f = 0; f < 6; f++) {
      const ang = (f * Math.PI * 2) / 6;
      const frondPivot = new THREE.Group();
      frondPivot.position.set(curX, curY, 0);
      frondPivot.rotation.y = ang;
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.04, 2.75), frondMat);
      leaf.position.set(0, 0.12, 1.32);
      leaf.rotation.x = 0.34;
      frondPivot.add(leaf);
      g.add(frondPivot);
    }
    return g;
  }

  if (prop.kind === 'utility_pole') {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x261f1b, roughness: 0.92 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 6.4, 8), poleMat);
    pole.position.y = 3.2;
    pole.castShadow = true;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), poleMat);
    arm.position.set(0, 5.75, 0);
    g.add(arm);
    for (const sx of [-0.55, 0.55]) {
      const ins = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.045, 0.14, 6),
        mats.pipeMetal,
      );
      ins.position.set(sx, 5.88, 0);
      g.add(ins);
    }
    return g;
  }

  if (prop.kind === 'control_tower') {
    // Imposing EIDOLON Control Tower Spire
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.2, 5.6), mats.surfaces.concrete);
    pedestal.position.y = 0.6;
    g.add(pedestal);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.2, 14, 12), mats.darkChassis);
    core.position.y = 8.0;
    core.castShadow = true;
    g.add(core);
    for (let tier = 0; tier < 3; tier++) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(2.5 - tier * 0.3, 2.6 - tier * 0.3, 0.45, 16), mats.pipeMetal);
      ring.position.y = 3.8 + tier * 3.8;
      g.add(ring);
    }
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.55, 7, 10), mats.pipeMetal);
    spire.position.y = 17.5;
    g.add(spire);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 14), beaconMat);
    beacon.position.y = 21.1;
    g.add(beacon);
    hooks.onTowerBeacon(beaconMat);
    return g;
  }

  if (prop.kind === 'master_switch') {
    const consoleBase = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.25, 0.82), mats.darkChassis);
    consoleBase.position.y = 0.625;
    consoleBase.castShadow = true;
    g.add(consoleBase);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.25, 0.9), mats.hazardTrim);
    hood.position.y = 1.32;
    g.add(hood);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.16, 14), lampMat);
    lamp.position.set(0, 1.52, -0.2);
    g.add(lamp);

    const leverGroup = new THREE.Group();
    leverGroup.position.set(0, 1.38, 0.18);
    leverGroup.rotation.x = 0.45;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8), mats.pipeMetal);
    arm.position.y = 0.36;
    leverGroup.add(arm);
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.52, 10),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 }),
    );
    grip.rotation.z = Math.PI * 0.5;
    grip.position.y = 0.72;
    leverGroup.add(grip);
    g.add(leverGroup);

    hooks.onMasterSwitch(leverGroup, lampMat);
    return g;
  }

  if (prop.kind === 'desk_terminal') {
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.84, 0.75), mats.darkChassis);
    desk.position.y = 0.42;
    desk.castShadow = true;
    g.add(desk);
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.4, 0.34), mats.podFrame);
    monitor.position.set(-0.2, 1.04, 0);
    g.add(monitor);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.28),
      new THREE.MeshBasicMaterial({ color: accentHex }),
    );
    screen.position.set(-0.2, 1.05, 0.175);
    g.add(screen);
    return g;
  }

  if (prop.kind === 'locker') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.15, 0.75), mats.rustMachinery);
    body.position.y = 1.075;
    body.castShadow = true;
    g.add(body);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.78), mats.hazardTrim);
    trim.position.y = 1.95;
    g.add(trim);
    return g;
  }

  if (prop.kind === 'crate') {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.1, 1.15), mats.rustMachinery);
    box.position.y = 0.55;
    box.castShadow = true;
    g.add(box);
    return g;
  }

  if (prop.kind === 'pipe_run') {
    for (let i = -1; i <= 1; i++) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 18, 12), mats.pipeMetal);
      pipe.rotation.x = Math.PI * 0.5;
      pipe.position.set(i * 0.65, 0, 0);
      g.add(pipe);
    }
    return g;
  }

  if (prop.kind === 'signage') {
    const signMat = mats.createSignageMaterial(prop.label ?? 'SECTOR 4', accentHex);
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.76, 0.08), signMat);
    g.add(board);
    return g;
  }

  if (prop.kind === 'derelict_car' || prop.kind === 'tram_car') {
    const isTram = prop.kind === 'tram_car';
    const w = isTram ? 2.4 : 1.95;
    const h = isTram ? 2.1 : 1.15;
    const l = isTram ? 6.2 : 4.2;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mats.rustMachinery);
    hull.position.y = h * 0.5 + 0.28;
    hull.castShadow = true;
    g.add(hull);
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.88, h * 0.55, l * 0.52),
      mats.darkChassis,
    );
    cabin.position.y = h + 0.35;
    g.add(cabin);
    for (const sx of [-w * 0.45, w * 0.45]) {
      for (const sz of [-l * 0.34, l * 0.34]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 12), mats.darkChassis);
        wheel.rotation.z = Math.PI * 0.5;
        wheel.position.set(sx, 0.32, sz);
        g.add(wheel);
      }
    }
    return g;
  }

  if (prop.kind === 'server_rack' || prop.kind === 'cryo_vat') {
    const isVat = prop.kind === 'cryo_vat';
    const tower = new THREE.Mesh(
      isVat ? new THREE.CylinderGeometry(0.95, 1.05, 3.6, 16) : new THREE.BoxGeometry(1.4, 3.2, 1.1),
      isVat ? mats.podFluid : mats.darkChassis,
    );
    tower.position.y = 1.75;
    tower.castShadow = !isVat;
    g.add(tower);
    if (!isVat) {
      const leds = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 2.5, 0.06),
        new THREE.MeshBasicMaterial({ color: accentHex }),
      );
      leds.position.set(0.45, 1.7, 0.56);
      g.add(leds);
    }
    return g;
  }

  // Signal Core / Dream Stream centerpiece
  const orb = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.15, 2),
    new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: new THREE.Color(accentHex),
      emissiveIntensity: 1.8,
      roughness: 0.15,
      metalness: 0.7,
    }),
  );
  g.add(orb);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.06, 10, 40), mats.pipeMetal);
  ring.rotation.x = Math.PI * 0.35;
  g.add(ring);
  return g;
}
