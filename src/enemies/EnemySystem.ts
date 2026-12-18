import * as THREE from 'three';
import { cloneSkinnedObject, type LoadedModelsBundle } from '../assets/ModelLoader';
import {
  computeNoiseAwarenessJump3D,
  computeVisionAwarenessRate3D,
  isEnemyAttackInReach,
  isInsideEnemySurrounding,
  isOccludedByBox3D,
  stepAwareness,
} from '../game/rules';
import type { BoxColliderDef, EnemySpawnDef, EnemyState, EnemySyncEntry, Vec3 } from '../game/types';
import { createOscilloscopeScreenTexture } from '../materials/PBRMaterials';
import type { WorldCollision3D } from '../physics/WorldCollision3D';

export type EnemyAttackPhase = 'none' | 'windup' | 'recover';

export interface EnemyRuntime {
  def: EnemySpawnDef;
  root: THREE.Group;
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;
  state: EnemyState;
  awareness: number;
  waypointIdx: number;
  stareTimer: number;
  searchTimer: number;
  attackCooldown: number;
  attackPhase: EnemyAttackPhase;
  attackTimer: number;
  attackWindupDuration: number;
  attackKind: 0 | 1;
  lostSightTimer: number;
  disabledTimer: number;
  permanentlyShutdown: boolean;
  targetPos: Vec3;
  mixer?: THREE.AnimationMixer;
  actions?: Record<string, THREE.AnimationAction>;
  currentAction?: string;
  oscilloscope?: ReturnType<typeof createOscilloscopeScreenTexture>;
  eyeLight?: THREE.PointLight;
  visionConeMesh?: THREE.Mesh;
  animParts: THREE.Object3D[];
  stepSoundAccum: number;
}

export interface EnemySystemCallbacks {
  onEnemyStateAlert?: (state: EnemyState, type: EnemySpawnDef['type']) => void;
  onPlayerDamaged?: (amount: number) => void;
  onLeviathanFootstep?: () => void;
}

export class EnemySystem {
  public readonly container = new THREE.Group();
  public enemies: EnemyRuntime[] = [];
  private noiseQueue: Array<{ x: number; y: number; z: number; loudness: number }> = [];

  public emitNoise(x: number, y: number, z: number, loudness: number): void {
    this.noiseQueue.push({ x, y, z, loudness });
  }

  public buildForChapter(spawns: EnemySpawnDef[], bundle: LoadedModelsBundle): void {
    this.clear();

    for (const def of spawns) {
      if (def.type === 'terminal') {
        this.enemies.push(this.createTerminalEnemy(def, bundle));
      } else if (def.type === 'crawler') {
        this.enemies.push(this.createCrawlerEnemy(def));
      } else if (def.type === 'watcher') {
        this.enemies.push(this.createWatcherEnemy(def));
      } else if (def.type === 'carrier') {
        this.enemies.push(this.createCarrierEnemy(def));
      } else {
        this.enemies.push(this.createArchivistEnemy(def));
      }
    }
  }

  private createVisionConeMesh(range: number, halfAngleDeg: number, hexColor: string): THREE.Mesh {
    const len = Math.min(6.5, range * 0.52);
    const r = Math.min(2.1, Math.tan(THREE.MathUtils.degToRad(halfAngleDeg)) * len * 0.85);
    const geo = new THREE.ConeGeometry(r, len, 18, 1, true);
    geo.translate(0, -len * 0.5, 0);
    geo.rotateX(-Math.PI * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 0.036,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Mesh(geo, mat);
  }

  private createTerminalEnemy(def: EnemySpawnDef, bundle: LoadedModelsBundle): EnemyRuntime {
    const root = new THREE.Group();
    const robot = cloneSkinnedObject(bundle.robotScene);
    root.add(robot);

    const mixer = new THREE.AnimationMixer(robot);
    const actions: Record<string, THREE.AnimationAction> = {};
    Object.entries(bundle.robotClips).forEach(([k, clip]) => {
      const a = mixer.clipAction(clip);
      actions[k] = a;
    });
    actions.Idle?.play();

    let headBone: THREE.Object3D = robot;
    robot.traverse((obj) => {
      if ((obj as THREE.Bone).isBone && obj.name === 'Head') {
        headBone = obj;
      }
    });

    const osc = createOscilloscopeScreenTexture();
    const crtBox = new THREE.Group();
    const casing = new THREE.Mesh(
      new THREE.BoxGeometry(0.011, 0.0085, 0.009),
      new THREE.MeshStandardMaterial({ color: 0x161c22, roughness: 0.45, metalness: 0.72 }),
    );
    crtBox.add(casing);
    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.0092, 0.0066),
      new THREE.MeshBasicMaterial({ map: osc.texture }),
    );
    screenMesh.position.z = 0.0048;
    crtBox.add(screenMesh);

    if (headBone === robot) {
      crtBox.scale.setScalar(42);
      crtBox.position.set(0, 1.65, 0.14);
    } else {
      crtBox.position.set(0, 0.001, 0.003);
    }
    headBone.add(crtBox);

    // Biomechanical back-reactor & spiked shoulder cables for horror presence
    const spineMat = new THREE.MeshStandardMaterial({ color: 0x1e1619, roughness: 0.6, metalness: 0.5 });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const reactor = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.46, 8), spineMat);
    reactor.position.set(0, 1.32, -0.24);
    root.add(reactor);
    const coreCell = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.34, 8), coreMat);
    coreCell.position.set(0, 1.32, -0.34);
    root.add(coreCell);

    const eyeLight = new THREE.PointLight('#f59e0b', 1.4, 7, 1.6);
    eyeLight.position.set(0, 1.65, 0.4);
    root.add(eyeLight);

    const cone = this.createVisionConeMesh(def.visionRange, def.visionHalfAngleDeg, '#f59e0b');
    cone.position.set(0, 1.45, 0.25);
    root.add(cone);

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 18),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.015;
    root.add(shadow);

    root.position.set(def.x, def.y, def.z);
    root.rotation.y = def.yaw;
    this.container.add(root);

    return {
      def,
      root,
      x: def.x,
      y: def.y,
      z: def.z,
      vy: 0,
      yaw: def.yaw,
      state: 'patrol',
      awareness: 0,
      waypointIdx: 0,
      stareTimer: 0,
      searchTimer: 0,
      attackCooldown: 0,
      attackPhase: 'none',
      attackTimer: 0,
      attackWindupDuration: 0.5,
      attackKind: 0,
      lostSightTimer: 0,
      disabledTimer: 0,
      permanentlyShutdown: false,
      targetPos: { x: def.x, y: def.y, z: def.z },
      mixer,
      actions,
      currentAction: 'Idle',
      oscilloscope: osc,
      eyeLight,
      visionConeMesh: cone,
      animParts: [],
      stepSoundAccum: 0,
    };
  }

  /**
   * "THE CARRIER" — Iconic Bus-Spider Leviathan Boss modeled after the attached Once Human key art:
   * A scarred crimson transit bus hull grafted onto huge articulated fleshy/metallic spider limbs,
   * blazing red cabin windshield, headlights, and dangling severed underside tendrils.
   */
  private createCarrierEnemy(def: EnemySpawnDef): EnemyRuntime {
    const root = new THREE.Group();

    const busBodyMat = new THREE.MeshStandardMaterial({
      color: 0x451b1e,
      roughness: 0.72,
      metalness: 0.38,
    });
    const busTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.58,
      metalness: 0.62,
    });
    const fleshMat = new THREE.MeshStandardMaterial({
      color: 0x2b1216,
      roughness: 0.78,
      metalness: 0.14,
    });
    const crimsonGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff2a3c,
      emissive: new THREE.Color('#ef233c'),
      emissiveIntensity: 2.6,
      roughness: 0.15,
    });

    // Main Elevated Transit Bus Torso (y = 2.65m above ground)
    const busGroup = new THREE.Group();
    busGroup.position.y = 2.65;

    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.38, 3.85), busBodyMat);
    hull.castShadow = true;
    busGroup.add(hull);

    // Roof HVAC units & weathered destination header
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.14, 3.65), busTrimMat);
    roof.position.y = 0.74;
    busGroup.add(roof);
    const acPod = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.22, 1.15), busTrimMat);
    acPod.position.set(0, 0.88, -0.4);
    busGroup.add(acPod);

    // Split glowing red windshields (+Z front face)
    for (const sx of [-0.42, 0.42]) {
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.62), crimsonGlowMat);
      glass.position.set(sx, 0.2, 1.935);
      busGroup.add(glass);
    }

    // Heavy front bumper + blazing crimson headlights
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.24, 0.25), busTrimMat);
    bumper.position.set(0, -0.54, 1.96);
    busGroup.add(bumper);

    for (const sx of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.08), crimsonGlowMat);
      hl.position.set(sx, -0.34, 1.94);
      busGroup.add(hl);
    }

    // Glowing side bus windows
    for (let z = -1.1; z <= 1.1; z += 0.72) {
      for (const sx of [-0.885, 0.885]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.46), crimsonGlowMat);
        win.position.set(sx, 0.2, z);
        win.rotation.y = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        busGroup.add(win);
      }
    }

    // Torn organic underbelly mass & dangling severed arms/cables
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 10), fleshMat);
    belly.scale.set(1.0, 0.58, 1.55);
    belly.position.y = -0.82;
    busGroup.add(belly);

    const animParts: THREE.Object3D[] = [busGroup];

    for (let t = 0; t < 6; t++) {
      const tendril = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.85, 4, 8), fleshMat);
      const tx = ((t % 2) * 2 - 1) * (0.28 + (t % 3) * 0.16);
      const tz = -0.9 + Math.floor(t / 2) * 0.9;
      tendril.position.set(tx, -1.25, tz);
      tendril.rotation.z = ((t % 2) * 2 - 1) * 0.18;
      busGroup.add(tendril);
    }

    // 6 Giant Articulated Sinewy Spider Limbs (Hip -> Arching Femur -> Knee -> Clawed Tibia)
    const legAnchorZ = [1.15, -0.05, -1.25];
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.86, 2.2, legAnchorZ[row]);

      // Bulging biomechanical shoulder socket
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), fleshMat);
      shoulder.add(socket);

      // Femur angling outward and HIGH upward like the Once Human art
      const femurPivot = new THREE.Group();
      const femur = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.85, 6, 10), fleshMat);
      femur.position.set(side * 0.85, 0.72, 0);
      femur.rotation.z = side * -0.88;
      femur.castShadow = true;
      femurPivot.add(femur);

      // Jointed Knee Bulb
      const knee = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), busTrimMat);
      knee.position.set(side * 1.65, 1.38, 0);
      femurPivot.add(knee);

      // Long tapering Tibia plunging down to ground (y ~ -2.2 relative to shoulder)
      const tibia = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.065, 3.65, 8), fleshMat);
      tibia.position.set(side * 2.15, -0.4, 0);
      tibia.rotation.z = side * 0.28;
      tibia.castShadow = true;
      femurPivot.add(tibia);

      // Huge 3-clawed hand-foot gripping tarmac
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.55, 6), busTrimMat);
        claw.position.set(side * 2.68 + side * 0.12, -2.18, c * 0.22);
        claw.rotation.z = side * -1.25;
        claw.rotation.y = c * 0.35;
        femurPivot.add(claw);
      }

      shoulder.add(femurPivot);
      root.add(shoulder);
      animParts.push(shoulder);
    }

    root.add(busGroup);

    const eyeLight = new THREE.PointLight('#ef233c', 3.4, 17, 1.35);
    eyeLight.position.set(0, 2.7, 2.4);
    root.add(eyeLight);

    const cone = this.createVisionConeMesh(def.visionRange, def.visionHalfAngleDeg, '#ef4444');
    cone.position.set(0, 2.35, 1.95);
    root.add(cone);

    // Massive dark contact shadow beneath spider stance
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.6, 22),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.position.y = 0.02;
    root.add(shadow);

    root.position.set(def.x, def.y, def.z);
    root.rotation.y = def.yaw;
    this.container.add(root);

    return {
      def,
      root,
      x: def.x,
      y: def.y,
      z: def.z,
      vy: 0,
      yaw: def.yaw,
      state: 'patrol',
      awareness: 0,
      waypointIdx: 0,
      stareTimer: 0,
      searchTimer: 0,
      attackCooldown: 0,
      attackPhase: 'none',
      attackTimer: 0,
      attackWindupDuration: 0.62,
      attackKind: 0,
      lostSightTimer: 0,
      disabledTimer: 0,
      permanentlyShutdown: false,
      targetPos: { x: def.x, y: def.y, z: def.z },
      eyeLight,
      visionConeMesh: cone,
      animParts,
      stepSoundAccum: 0,
    };
  }

  private createCrawlerEnemy(def: EnemySpawnDef): EnemyRuntime {
    const root = new THREE.Group();
    const fleshMat = new THREE.MeshStandardMaterial({ color: 0x261419, roughness: 0.72, metalness: 0.22 });
    const boneArmorMat = new THREE.MeshStandardMaterial({ color: 0x20272f, roughness: 0.45, metalness: 0.68 });
    const opticMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: new THREE.Color('#ef233c'),
      emissiveIntensity: 2.3,
      roughness: 0.15,
    });

    // Organic curved segmented spine carapace
    const carapace = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.62, 6, 10), fleshMat);
    carapace.rotation.x = Math.PI * 0.44;
    carapace.position.y = 0.46;
    carapace.castShadow = true;
    root.add(carapace);

    // Ribbed armored dorsal plates + glowing spinal core
    for (let r = -1; r <= 1; r++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.12), boneArmorMat);
      rib.position.set(0, 0.54, r * 0.22);
      root.add(rib);
    }

    const headPod = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), boneArmorMat);
    headPod.scale.set(1.0, 0.82, 1.2);
    headPod.position.set(0, 0.48, 0.44);
    root.add(headPod);

    // Twin predatory red eyes + mandibles
    for (const sx of [-0.075, 0.075]) {
      const optic = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), opticMat);
      optic.position.set(sx, 0.51, 0.62);
      root.add(optic);

      const fang = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.14, 6), boneArmorMat);
      fang.position.set(sx * 1.15, 0.39, 0.64);
      fang.rotation.x = Math.PI * 0.65;
      root.add(fang);
    }

    // 6 heavy jagged spider legs
    const animParts: THREE.Object3D[] = [];
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2) - 1;
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.18, 0.42, row * 0.25);

      const upperLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.42, 4, 8), fleshMat);
      upperLeg.position.set(side * 0.22, 0.14, 0);
      upperLeg.rotation.z = side * -0.92;
      pivot.add(upperLeg);

      const lowerLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.012, 0.54, 6), boneArmorMat);
      lowerLeg.position.set(side * 0.44, -0.14, 0);
      lowerLeg.rotation.z = side * 0.22;
      pivot.add(lowerLeg);

      root.add(pivot);
      animParts.push(pivot);
    }

    const eyeLight = new THREE.PointLight('#fb7185', 1.35, 6.5, 1.5);
    eyeLight.position.set(0, 0.55, 0.66);
    root.add(eyeLight);

    const cone = this.createVisionConeMesh(def.visionRange, def.visionHalfAngleDeg, '#f43f5e');
    cone.position.set(0, 0.46, 0.58);
    root.add(cone);

    root.position.set(def.x, def.y, def.z);
    root.rotation.y = def.yaw;
    this.container.add(root);

    return {
      def,
      root,
      x: def.x,
      y: def.y,
      z: def.z,
      vy: 0,
      yaw: def.yaw,
      state: 'patrol',
      awareness: 0,
      waypointIdx: 0,
      stareTimer: 0,
      searchTimer: 0,
      attackCooldown: 0,
      attackPhase: 'none',
      attackTimer: 0,
      attackWindupDuration: 0.48,
      attackKind: 0,
      lostSightTimer: 0,
      disabledTimer: 0,
      permanentlyShutdown: false,
      targetPos: { x: def.x, y: def.y, z: def.z },
      eyeLight,
      visionConeMesh: cone,
      animParts,
      stepSoundAccum: 0,
    };
  }

  private createWatcherEnemy(def: EnemySpawnDef): EnemyRuntime {
    const root = new THREE.Group();
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x222931, roughness: 0.4, metalness: 0.78 });
    const opticMat = new THREE.MeshStandardMaterial({
      color: 0xf87171,
      emissive: new THREE.Color('#ef4444'),
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });

    const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.28, 12), housingMat);
    mount.position.y = 0.14;
    root.add(mount);

    const gimbal = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.42), housingMat);
    gimbal.add(body);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.08, 12), opticMat);
    lens.rotation.x = Math.PI * 0.5;
    lens.position.z = 0.22;
    gimbal.add(lens);

    const cone = this.createVisionConeMesh(def.visionRange, def.visionHalfAngleDeg, '#ef4444');
    cone.position.z = 0.22;
    gimbal.add(cone);
    gimbal.rotation.x = THREE.MathUtils.degToRad(34);
    root.add(gimbal);

    const eyeLight = new THREE.PointLight('#ef4444', 1.4, 9, 1.5);
    eyeLight.position.set(0, -0.3, 0.4);
    gimbal.add(eyeLight);

    root.position.set(def.x, def.y, def.z);
    root.rotation.y = def.yaw;
    this.container.add(root);

    return {
      def,
      root,
      x: def.x,
      y: def.y,
      z: def.z,
      vy: 0,
      yaw: def.yaw,
      state: 'patrol',
      awareness: 0,
      waypointIdx: 0,
      stareTimer: 0,
      searchTimer: 0,
      attackCooldown: 0,
      attackPhase: 'none',
      attackTimer: 0,
      attackWindupDuration: 0.5,
      attackKind: 0,
      lostSightTimer: 0,
      disabledTimer: 0,
      permanentlyShutdown: false,
      targetPos: { x: def.x, y: def.y, z: def.z },
      eyeLight,
      visionConeMesh: cone,
      animParts: [gimbal],
      stepSoundAccum: 0,
    };
  }

  private createArchivistEnemy(def: EnemySpawnDef): EnemyRuntime {
    const root = new THREE.Group();
    const monolithMat = new THREE.MeshStandardMaterial({ color: 0x171424, roughness: 0.35, metalness: 0.8 });
    const violetMat = new THREE.MeshStandardMaterial({
      color: 0xc4b5fd,
      emissive: new THREE.Color('#8b5cf6'),
      emissiveIntensity: 2.0,
      roughness: 0.15,
    });

    const coreGroup = new THREE.Group();
    const obelisk = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 1), monolithMat);
    obelisk.scale.set(0.8, 1.9, 0.8);
    obelisk.position.y = 1.6;
    obelisk.castShadow = true;
    coreGroup.add(obelisk);

    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.025, 8, 28), violetMat);
    ring1.position.y = 1.6;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.02, 8, 32), monolithMat);
    ring2.position.y = 1.6;
    coreGroup.add(ring1, ring2);

    root.add(coreGroup);

    const eyeLight = new THREE.PointLight('#8b5cf6', 2.0, 9, 1.5);
    eyeLight.position.y = 1.6;
    root.add(eyeLight);

    const cone = this.createVisionConeMesh(def.visionRange, def.visionHalfAngleDeg, '#a78bfa');
    cone.position.set(0, 1.6, 0.3);
    root.add(cone);

    root.position.set(def.x, def.y, def.z);
    root.rotation.y = def.yaw;
    this.container.add(root);

    return {
      def,
      root,
      x: def.x,
      y: def.y,
      z: def.z,
      vy: 0,
      yaw: def.yaw,
      state: 'patrol',
      awareness: 0,
      waypointIdx: 0,
      stareTimer: 0,
      searchTimer: 0,
      attackCooldown: 0,
      attackPhase: 'none',
      attackTimer: 0,
      attackWindupDuration: 0.5,
      attackKind: 0,
      lostSightTimer: 0,
      disabledTimer: 0,
      permanentlyShutdown: false,
      targetPos: { x: def.x, y: def.y, z: def.z },
      eyeLight,
      visionConeMesh: cone,
      animParts: [ring1, ring2, obelisk],
      stepSoundAccum: 0,
    };
  }

  public disableEnemy(id: string, durationSeconds = 12): void {
    const e = this.enemies.find((en) => en.def.id === id);
    if (!e) return;
    e.state = 'disabled';
    e.awareness = 0;
    e.disabledTimer = durationSeconds;
    if (e.visionConeMesh) e.visionConeMesh.visible = false;
  }

  public shutdownAllForLiberation(): void {
    for (const e of this.enemies) {
      e.permanentlyShutdown = true;
      e.state = 'disabled';
      e.awareness = 0;
      e.disabledTimer = 99999;
      if (e.visionConeMesh) e.visionConeMesh.visible = false;
      if (e.eyeLight) e.eyeLight.intensity = 0;
      if (e.def.type === 'terminal') {
        this.switchRobotAnim(e, 'Death');
      } else if (e.def.type === 'carrier') {
        e.root.position.y = -0.7;
        e.root.rotation.z = 0.14;
      }
      e.oscilloscope?.redraw(0, 0, '#334155');
    }
  }

  public disableNearestInRange(x: number, y: number, z: number, range = 9): boolean {
    let best: EnemyRuntime | null = null;
    let bestD = range;
    for (const e of this.enemies) {
      if (e.state === 'disabled') continue;
      const d = Math.hypot(e.x - x, e.y - y, e.z - z);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) return false;
    this.disableEnemy(best.def.id, 10);
    return true;
  }

  private getSurroundingRadius(type: EnemySpawnDef['type']): number {
    if (type === 'carrier') return 14.5;
    if (type === 'terminal') return 10.5;
    if (type === 'crawler') return 8.5;
    if (type === 'archivist') return 11.5;
    return 11.0;
  }

  /**
   * Gentle patrol-only update during the 3D video opening so robots patrol live on camera
   * without scanning or attacking before the game starts.
   */
  public stepOpeningPatrolOnly(dt: number, timeSec: number): void {
    for (const e of this.enemies) {
      e.mixer?.update(dt);
      let moveSpeed = 0;
      if (e.def.type === 'watcher') {
        const minRad = THREE.MathUtils.degToRad(e.def.sweepMinDeg ?? -45);
        const maxRad = THREE.MathUtils.degToRad(e.def.sweepMaxDeg ?? 45);
        const mid = (minRad + maxRad) * 0.5;
        const amp = (maxRad - minRad) * 0.5;
        e.yaw = e.def.yaw + mid + Math.sin(timeSec * 0.85) * amp;
      } else if (e.def.waypoints.length > 0) {
        const wp = e.def.waypoints[e.waypointIdx % e.def.waypoints.length];
        const dx = wp.x - e.x;
        const dz = wp.z - e.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.65) {
          e.waypointIdx = (e.waypointIdx + 1) % e.def.waypoints.length;
        } else {
          moveSpeed = e.def.speedPatrol;
          e.yaw = Math.atan2(dx, dz);
          e.x += (dx / d) * moveSpeed * dt;
          e.z += (dz / d) * moveSpeed * dt;
        }
      }
      this.updateEnemyVisuals(e, moveSpeed, timeSec, dt);
    }
  }

  public updateHost(
    dt: number,
    timeSec: number,
    target: { x: number; y: number; z: number; lit: boolean; crouching: boolean; hiding: boolean },
    walls: BoxColliderDef[],
    collision: WorldCollision3D,
    openFlags: Record<string, boolean>,
    callbacks: EnemySystemCallbacks,
  ): { highestAwareness: number; highestState: EnemyState } {
    const noises = this.noiseQueue.splice(0);
    let highestAwareness = 0;
    let highestState: EnemyState = 'patrol';

    for (const e of this.enemies) {
      e.mixer?.update(dt);
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      if (e.state === 'disabled') {
        e.attackPhase = 'none';
        e.attackTimer = 0;
        if (!e.permanentlyShutdown) {
          e.disabledTimer = Math.max(0, e.disabledTimer - dt);
          if (e.disabledTimer <= 0) {
            e.state = 'patrol';
            if (e.visionConeMesh) e.visionConeMesh.visible = true;
          }
        }
        if (e.eyeLight) e.eyeLight.intensity = 0.04;
        continue;
      }

      // 1. Strict Surrounding Perimeter Gate:
      // Enemies only react to vision or footsteps when the player has entered their surroundings.
      const surRadius = this.getSurroundingRadius(e.def.type);
      const inSurrounding = isInsideEnemySurrounding(
        e.x,
        e.def.type === 'watcher' ? e.y - 1.4 : e.y,
        e.z,
        target.x,
        target.y,
        target.z,
        surRadius,
      );

      let visionRate = 0;
      if (inSurrounding) {
        visionRate = computeVisionAwarenessRate3D({
          enemyX: e.x,
          enemyY: e.def.type === 'watcher' ? e.y - 1.4 : e.y,
          enemyZ: e.z,
          enemyYaw: e.yaw,
          visionRange: Math.min(e.def.visionRange, surRadius),
          visionHalfAngleDeg: e.def.visionHalfAngleDeg,
          targetX: target.x,
          targetY: target.y,
          targetZ: target.z,
          targetLit: target.lit,
          targetCrouching: target.crouching,
          targetHiding: target.hiding,
          walls,
          openFlags,
        });
      }

      if (visionRate > 0) {
        e.lostSightTimer = 0;
        e.targetPos = { x: target.x, y: target.y, z: target.z };
      } else {
        e.lostSightTimer += dt * (inSurrounding ? 1 : 2.2);
      }

      let noiseJump = 0;
      for (const n of noises) {
        // Noise outside this enemy's surrounding perimeter does not falsely pull distant guards
        if (!isInsideEnemySurrounding(e.x, e.y, e.z, n.x, n.y, n.z, surRadius)) continue;
        const j = computeNoiseAwarenessJump3D(
          e.x,
          e.y,
          e.z,
          n.x,
          n.y,
          n.z,
          n.loudness,
          e.def.hearingMultiplier,
        );
        if (j > noiseJump) {
          noiseJump = j;
          e.targetPos = { x: n.x, y: n.y, z: n.z };
        }
      }

      // If target stepped far outside surrounding while in chase, cancel pending attack and let chase decay fast
      if (!inSurrounding && e.state === 'chase') {
        e.lostSightTimer = Math.max(e.lostSightTimer, 2.3);
        e.awareness = Math.max(0, e.awareness - dt * 0.45);
      }

      const prevState = e.state;
      const step = stepAwareness(
        e.awareness,
        e.state,
        e.stareTimer,
        e.searchTimer,
        visionRate,
        noiseJump,
        dt,
        e.lostSightTimer,
      );
      e.awareness = step.awareness;
      e.state = step.state;
      e.stareTimer = step.stareTimer;
      e.searchTimer = step.searchTimer;

      if (e.state !== prevState && (e.state === 'suspicious' || e.state === 'investigate' || e.state === 'chase')) {
        callbacks.onEnemyStateAlert?.(e.state, e.def.type);
      }

      let moveSpeed = 0;
      let goalX = e.x;
      let goalZ = e.z;

      if (e.def.type === 'watcher') {
        const minRad = THREE.MathUtils.degToRad(e.def.sweepMinDeg ?? -45);
        const maxRad = THREE.MathUtils.degToRad(e.def.sweepMaxDeg ?? 45);
        const mid = (minRad + maxRad) * 0.5;
        const amp = (maxRad - minRad) * 0.5;
        if ((e.state === 'chase' || e.state === 'investigate') && inSurrounding) {
          const desiredYaw = Math.atan2(target.x - e.x, target.z - e.z);
          e.yaw += (desiredYaw - e.yaw) * (1 - Math.exp(-4 * dt));
        } else {
          e.yaw = e.def.yaw + mid + Math.sin(timeSec * 0.85) * amp;
        }
      } else {
        // Handle multi-phase telegraphed melee attack state machine
        const colRad = e.def.type === 'carrier' ? 0.9 : 0.38;
        if (e.attackPhase === 'windup') {
          e.attackTimer = Math.max(0, e.attackTimer - dt);
          // Turn toward player at start of windup so the telegraph is clear
          const desiredYaw = Math.atan2(target.x - e.x, target.z - e.z);
          let diff = desiredYaw - e.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          e.yaw += diff * (1 - Math.exp(-9 * dt));

          // Carrier Headlight Charge (kind 1) dashes forward in late windup
          if (e.def.type === 'carrier' && e.attackKind === 1 && e.attackTimer < 0.28) {
            const chargeSpd = 6.2;
            const nx = e.x + Math.sin(e.yaw) * chargeSpd * dt;
            const nz = e.z + Math.cos(e.yaw) * chargeSpd * dt;
            const solved = collision.resolveHorizontalCylinder(nx, e.y, nz, colRad, 1.8, false, openFlags);
            e.x = solved.x;
            e.z = solved.z;
          } else if (e.def.type === 'crawler' && e.attackKind === 0 && e.attackTimer < 0.25) {
            const pounceSpd = 4.5;
            const nx = e.x + Math.sin(e.yaw) * pounceSpd * dt;
            const nz = e.z + Math.cos(e.yaw) * pounceSpd * dt;
            const solved = collision.resolveHorizontalCylinder(nx, e.y, nz, colRad, 1.8, false, openFlags);
            e.x = solved.x;
            e.z = solved.z;
          }

          if (e.attackTimer <= 0) {
            const hitRadius =
              e.def.type === 'carrier' ? (e.attackKind === 1 ? 3.1 : 2.75) : 1.55;
            if (
              !target.hiding &&
              isEnemyAttackInReach({
                enemyX: e.x,
                enemyY: e.y,
                enemyZ: e.z,
                targetX: target.x,
                targetY: target.y,
                targetZ: target.z,
                hitRadius,
                walls,
                openFlags,
              })
            ) {
              callbacks.onPlayerDamaged?.(
                e.def.type === 'carrier' ? (e.attackKind === 1 ? 42 : 36) : 28,
              );
            }
            if (e.def.type === 'carrier') {
              callbacks.onLeviathanFootstep?.();
            }
            e.attackPhase = 'recover';
            e.attackTimer = 0.55;
            e.attackCooldown = 0.9;
          }
        } else if (e.attackPhase === 'recover') {
          e.attackTimer = Math.max(0, e.attackTimer - dt);
          if (e.attackTimer <= 0) {
            e.attackPhase = 'none';
          }
        } else {
          // Normal movement: Patrol / Investigate / Chase
          if (e.state === 'chase' && inSurrounding) {
            goalX = target.x;
            goalZ = target.z;
            moveSpeed = e.def.speedChase;
          } else if (e.state === 'investigate' || e.state === 'search') {
            if (e.stareTimer > 0) {
              goalX = e.targetPos.x;
              goalZ = e.targetPos.z;
              moveSpeed = 0;
            } else {
              goalX = e.targetPos.x;
              goalZ = e.targetPos.z;
              moveSpeed = e.def.speedPatrol * 1.15;
            }
          } else if (e.def.waypoints.length > 0) {
            const wp = e.def.waypoints[e.waypointIdx % e.def.waypoints.length];
            goalX = wp.x;
            goalZ = wp.z;
            moveSpeed = e.state === 'suspicious' ? e.def.speedPatrol * 0.45 : e.def.speedPatrol;
            if (Math.hypot(goalX - e.x, goalZ - e.z) < 0.65) {
              e.waypointIdx = (e.waypointIdx + 1) % e.def.waypoints.length;
            }
          }

          const dx = goalX - e.x;
          const dz = goalZ - e.z;
          const distToGoal = Math.hypot(dx, dz);
          if (distToGoal > 0.05) {
            const desiredYaw = Math.atan2(dx, dz);
            let diff = desiredYaw - e.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            e.yaw += diff * (1 - Math.exp(-(e.def.type === 'carrier' ? 3.5 : 7) * dt));

            if (moveSpeed > 0.01) {
              const nx = e.x + (dx / distToGoal) * moveSpeed * dt;
              const nz = e.z + (dz / distToGoal) * moveSpeed * dt;
              const solved = collision.resolveHorizontalCylinder(nx, e.y, nz, colRad, 1.8, false, openFlags);
              // Prevent ground enemies from walking off floor drops into void
              const aheadFloor = collision.getFloorHeightAt(solved.x, e.y + 0.6, solved.z, colRad * 0.6, openFlags);
              if (e.def.type === 'archivist' || aheadFloor.floorY >= e.y - 1.5) {
                e.x = solved.x;
                e.z = solved.z;
              }

              if (e.def.type === 'carrier') {
                e.stepSoundAccum += moveSpeed * dt;
                if (e.stepSoundAccum >= 1.9) {
                  e.stepSoundAccum = 0;
                  const dPlayer = Math.hypot(target.x - e.x, target.z - e.z);
                  if (dPlayer < 26) callbacks.onLeviathanFootstep?.();
                }
              }
            }
          }

          // Check trigger to start a telegraphed attack windup (never hits through walls or across floors)
          const triggerDist = e.def.type === 'carrier' ? 2.85 : 1.75;
          const playerDist = Math.hypot(target.x - e.x, target.z - e.z);
          if (
            e.state === 'chase' &&
            inSurrounding &&
            !target.hiding &&
            e.attackCooldown <= 0 &&
            playerDist <= triggerDist &&
            Math.abs(target.y - e.y) <= 1.85 &&
            !isOccludedByBox3D(
              e.x,
              e.y + 1.05,
              e.z,
              target.x,
              target.y + 1.05,
              target.z,
              walls,
              openFlags,
            )
          ) {
            e.attackPhase = 'windup';
            e.attackKind = e.attackKind === 0 ? 1 : 0;
            e.attackWindupDuration = e.def.type === 'carrier' ? 0.62 : 0.48;
            e.attackTimer = e.attackWindupDuration;
            if (e.def.type === 'terminal') {
              this.switchRobotAnim(e, e.attackKind === 0 ? 'Punch' : 'Jump');
            }
          }
        }

        // Grounding / gravity physics for walking enemies
        if (e.def.type === 'terminal' || e.def.type === 'carrier' || e.def.type === 'crawler') {
          const groundCheck = collision.getFloorHeightAt(e.x, e.y + 0.6, e.z, 0.35, openFlags);
          if (groundCheck.floorY > -40) {
            if (e.y > groundCheck.floorY + 0.03) {
              e.vy -= 20 * dt;
              e.y = Math.max(groundCheck.floorY, e.y + e.vy * dt);
            } else {
              e.y = groundCheck.floorY;
              e.vy = 0;
            }
          }
        }
      }

      this.updateEnemyVisuals(e, moveSpeed, timeSec, dt);

      if (e.awareness > highestAwareness) highestAwareness = e.awareness;
      if (e.state === 'chase') highestState = 'chase';
      else if (highestState !== 'chase' && (e.state === 'investigate' || e.state === 'search')) {
        highestState = e.state;
      }
    }

    return { highestAwareness, highestState };
  }

  public applyRemoteSync(entries: EnemySyncEntry[], dt: number, timeSec: number): {
    highestAwareness: number;
    highestState: EnemyState;
  } {
    let highestAwareness = 0;
    let highestState: EnemyState = 'patrol';
    for (const snap of entries) {
      const e = this.enemies.find((en) => en.def.id === snap.id);
      if (!e) continue;
      e.mixer?.update(dt);
      const k = 1 - Math.exp(-12 * dt);
      e.x += (snap.x - e.x) * k;
      e.y += (snap.y - e.y) * k;
      e.z += (snap.z - e.z) * k;
      let diff = snap.yaw - e.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      e.yaw += diff * k;
      e.state = snap.state;
      e.awareness = snap.awareness;

      const speed = e.state === 'chase' ? e.def.speedChase : e.state === 'patrol' ? e.def.speedPatrol : 0;
      this.updateEnemyVisuals(e, speed, timeSec, dt);
      if (e.awareness > highestAwareness) highestAwareness = e.awareness;
      if (e.state === 'chase') highestState = 'chase';
    }
    return { highestAwareness, highestState };
  }

  public exportSyncSnapshot(): EnemySyncEntry[] {
    return this.enemies.map((e) => ({
      id: e.def.id,
      x: Number(e.x.toFixed(2)),
      y: Number(e.y.toFixed(2)),
      z: Number(e.z.toFixed(2)),
      yaw: Number(e.yaw.toFixed(2)),
      state: e.state,
      awareness: Number(e.awareness.toFixed(2)),
    }));
  }

  private switchRobotAnim(e: EnemyRuntime, next: string): void {
    if (!e.actions || e.currentAction === next) return;
    const target = e.actions[next] ?? e.actions.Idle;
    if (!target) return;
    const prev = e.currentAction ? e.actions[e.currentAction] : undefined;
    target.reset().play();
    if (prev && prev !== target) {
      prev.crossFadeTo(target, 0.2, false);
    }
    e.currentAction = next;
  }

  private updateEnemyVisuals(e: EnemyRuntime, moveSpeed: number, timeSec: number, _dt: number): void {
    e.root.position.set(e.x, e.y, e.z);
    e.root.rotation.set(0, e.yaw, 0);

    const inWindup = e.attackPhase === 'windup';
    const inRecover = e.attackPhase === 'recover';
    const windupRatio = inWindup
      ? 1 - THREE.MathUtils.clamp(e.attackTimer / Math.max(0.1, e.attackWindupDuration), 0, 1)
      : 0;
    const recoverRatio = inRecover ? THREE.MathUtils.clamp(e.attackTimer / 0.55, 0, 1) : 0;

    const colorHex =
      inWindup || e.state === 'chase'
        ? '#ef4444'
        : e.state === 'investigate' || e.state === 'search'
          ? '#f97316'
          : '#f59e0b';

    if (e.eyeLight) {
      e.eyeLight.color.set(e.def.type === 'carrier' ? '#ef233c' : colorHex);
      e.eyeLight.intensity = inWindup
        ? e.def.type === 'carrier'
          ? 7.2
          : 5.2
        : e.def.type === 'carrier'
          ? 3.8
          : e.state === 'chase'
            ? 2.8
            : 1.35;
    }
    if (e.visionConeMesh) {
      const m = e.visionConeMesh.material as THREE.MeshBasicMaterial;
      m.color.set(colorHex);
      m.opacity = e.state === 'chase' ? 0.075 : 0.036;
    }

    if (e.def.type === 'terminal') {
      if (inWindup) {
        if (e.attackKind === 0) {
          // Action 0: Overhead Smash windup — lean back before slamming forward
          this.switchRobotAnim(e, 'Punch');
          e.root.rotation.x = -0.22 * windupRatio;
        } else {
          // Action 1: Spinning sweep coil — twist torso sideways before whipping across
          this.switchRobotAnim(e, 'Idle');
          e.root.rotation.y = e.yaw - 1.2 * windupRatio;
          e.root.rotation.z = 0.14 * windupRatio;
        }
      } else if (inRecover) {
        if (e.attackKind === 0) {
          e.root.rotation.x = 0.28 * recoverRatio;
        } else {
          e.root.rotation.y = e.yaw + 2.4 * (1 - recoverRatio);
        }
      } else if (e.attackCooldown <= 0.4) {
        if (e.state === 'chase' && moveSpeed > 0.2) this.switchRobotAnim(e, 'Running');
        else if (moveSpeed > 0.2) this.switchRobotAnim(e, 'Walking');
        else this.switchRobotAnim(e, 'Idle');
      }
      e.oscilloscope?.redraw(timeSec, e.awareness, colorHex);
    } else if (e.def.type === 'carrier') {
      // Articulated 6-leg Leviathan spider walk & distinct telegraphed attack body motions
      const busGroup = e.animParts[0];
      const legSpeed = moveSpeed > 0.1 ? 5.2 : 1.2;
      if (busGroup) {
        if (inWindup) {
          if (e.attackKind === 0) {
            // Action 0: Rears bus hull high upward before slamming front legs down
            busGroup.position.y = 2.65 + windupRatio * 1.15;
            busGroup.rotation.x = -0.34 * windupRatio;
            busGroup.rotation.z = Math.sin(timeSec * 22) * 0.06;
          } else {
            // Action 1: Crouches bus chassis low for Headlight Charge
            busGroup.position.y = 2.65 - windupRatio * 0.52;
            busGroup.rotation.x = 0.18 * windupRatio;
            busGroup.rotation.z = 0;
          }
        } else if (inRecover) {
          if (e.attackKind === 0) {
            busGroup.position.y = 2.65 - recoverRatio * 0.42;
            busGroup.rotation.x = 0.22 * recoverRatio;
          } else {
            busGroup.position.y = 2.65;
            busGroup.rotation.x = 0;
          }
        } else {
          busGroup.position.y =
            2.65 + Math.sin(timeSec * legSpeed * 2) * (moveSpeed > 0.1 ? 0.14 : 0.04);
          busGroup.rotation.z = Math.sin(timeSec * legSpeed) * 0.045;
          busGroup.rotation.x = moveSpeed > 0.1 ? 0.06 : 0;
        }
      }
      for (let i = 1; i < e.animParts.length; i++) {
        const shoulder = e.animParts[i];
        const side = (i - 1) % 2 === 0 ? -1 : 1;
        const row = Math.floor((i - 1) / 2);
        if (inWindup && e.attackKind === 0 && row === 0) {
          // Lift the giant front spider legs high into the air!
          shoulder.rotation.z = side * (0.65 * windupRatio);
          shoulder.rotation.y = side * -0.25;
        } else {
          const phase = timeSec * legSpeed + i * 1.15;
          shoulder.rotation.y = Math.sin(phase) * (moveSpeed > 0.1 ? 0.34 : 0.06);
          shoulder.rotation.z = side * Math.max(0, Math.cos(phase)) * (moveSpeed > 0.1 ? 0.22 : 0.03);
        }
      }
    } else if (e.def.type === 'crawler') {
      const legSpeed = moveSpeed > 0.1 ? 14 : 3;
      if (inWindup) {
        if (e.attackKind === 0) {
          e.root.position.y = e.y + Math.sin(windupRatio * Math.PI) * 0.55;
          e.root.rotation.x = -0.28 * windupRatio;
        } else {
          e.root.rotation.y = e.yaw + (windupRatio - 0.5) * 1.6;
        }
      }
      e.animParts.forEach((leg, idx) => {
        leg.rotation.x =
          Math.sin(timeSec * legSpeed + idx * 1.4) * (inWindup ? 0.58 : moveSpeed > 0.1 ? 0.42 : 0.08);
      });
    } else if (e.def.type === 'archivist') {
      const [ring1, ring2, obelisk] = e.animParts;
      if (ring1) {
        ring1.rotation.x = timeSec * (inWindup ? 3.2 : 1.3);
        ring1.rotation.y = timeSec * 0.9;
      }
      if (ring2) {
        ring2.rotation.z = -timeSec * 0.85;
      }
      if (obelisk) {
        obelisk.position.y = 1.6 + Math.sin(timeSec * 2.2) * 0.18;
      }
    }
  }

  public clear(): void {
    for (const e of this.enemies) {
      e.mixer?.stopAllAction();
      e.oscilloscope?.texture.dispose();
    }
    this.enemies = [];
    this.noiseQueue = [];
    while (this.container.children.length > 0) {
      this.container.remove(this.container.children[0]);
    }
  }
}
