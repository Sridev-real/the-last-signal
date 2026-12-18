import * as THREE from 'three';
import { stepBattery } from '../game/rules';
import type { WorldCollision3D } from '../physics/WorldCollision3D';

export interface MoteInput {
  moveForward: number;
  moveRight: number;
  ascend: number;
  scanHeld: boolean;
  cameraYaw: number;
}

export class MoteController {
  public readonly root = new THREE.Group();
  public readonly droneBody = new THREE.Group();
  public readonly ringOuter: THREE.Mesh;
  public readonly ringInner: THREE.Mesh;
  public readonly eyeLight: THREE.PointLight;
  public readonly eyeLensMat: THREE.MeshStandardMaterial;
  public readonly scanConeMesh: THREE.Mesh;
  public readonly hackBeamMesh: THREE.Mesh;
  public readonly shadowDisc: THREE.Mesh;

  public x = 0;
  public y = 1.6;
  public z = 0;
  public yaw = 0;
  public active = false;
  public battery = 100;
  public scanning = false;
  public hackingTimer = 0;
  public commandState: 'Dormant' | 'Following' | 'Scanning' | 'Hacking' | 'Distracting' = 'Dormant';

  private hackTargetWorld = new THREE.Vector3();
  private pulseCooldown = 0;

  public constructor() {
    // 1. Central beveled octagonal core chassis
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x26313c,
      roughness: 0.42,
      metalness: 0.78,
    });
    const alloyMat = new THREE.MeshStandardMaterial({
      color: 0x5c6f82,
      roughness: 0.28,
      metalness: 0.85,
    });
    const thrusterGlowMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color('#0ea5e9'),
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    this.eyeLensMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: new THREE.Color('#38bdf8'),
      emissiveIntensity: 2.2,
      roughness: 0.1,
      metalness: 0.2,
    });

    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.18, 8), darkMetal);
    core.rotation.x = Math.PI * 0.5;
    core.castShadow = true;
    this.droneBody.add(core);

    const visorBezel = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.022, 8, 20), alloyMat);
    visorBezel.position.z = 0.095;
    this.droneBody.add(visorBezel);

    const apertureLens = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), this.eyeLensMat);
    apertureLens.scale.z = 0.55;
    apertureLens.position.z = 0.09;
    this.droneBody.add(apertureLens);

    // Side ion thruster pods
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.22, 10), alloyMat);
      pod.position.set(side * 0.27, -0.02, -0.02);
      this.droneBody.add(pod);

      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.03, 10), thrusterGlowMat);
      nozzle.position.set(side * 0.27, -0.14, -0.02);
      this.droneBody.add(nozzle);

      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.032, 0.036), darkMetal);
      strut.position.set(side * 0.18, 0.01, -0.02);
      this.droneBody.add(strut);
    }

    // Gyroscopic telemetry rings
    this.ringOuter = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.01, 6, 28), alloyMat);
    this.ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.008, 6, 24), thrusterGlowMat);
    this.droneBody.add(this.ringOuter);
    this.droneBody.add(this.ringInner);

    // Diagnostic top antenna + rear tail fin
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, 0.16, 6), alloyMat);
    antenna.position.set(-0.08, 0.16, -0.04);
    this.droneBody.add(antenna);

    this.root.add(this.droneBody);

    // Soft drone light
    this.eyeLight = new THREE.PointLight('#38bdf8', 1.6, 8, 1.5);
    this.eyeLight.position.set(0, 0, 0.22);
    this.droneBody.add(this.eyeLight);

    // Volumetric scan cone
    const coneGeo = new THREE.ConeGeometry(0.85, 3.6, 18, 1, true);
    coneGeo.translate(0, -1.8, 0);
    coneGeo.rotateX(-Math.PI * 0.5);
    this.scanConeMesh = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.11,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scanConeMesh.position.z = 0.12;
    this.scanConeMesh.visible = false;
    this.droneBody.add(this.scanConeMesh);

    // Precision hack laser beam
    const beamGeo = new THREE.CylinderGeometry(0.016, 0.024, 1, 8);
    beamGeo.translate(0, 0.5, 0);
    beamGeo.rotateX(Math.PI * 0.5);
    this.hackBeamMesh = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.hackBeamMesh.visible = false;
    this.root.add(this.hackBeamMesh);

    // Contact shadow disc
    this.shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.28, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    this.shadowDisc.rotation.x = -Math.PI * 0.5;
    this.root.add(this.shadowDisc);
  }

  public spawnAt(x: number, y: number, z: number, active: boolean): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.active = active;
    this.battery = 100;
    this.scanning = false;
    this.hackingTimer = 0;
    this.commandState = active ? 'Following' : 'Dormant';
    this.syncVisual(0);
  }

  public triggerHackBeam(wx: number, wy: number, wz: number, seconds = 0.65): void {
    this.hackTargetWorld.set(wx, wy, wz);
    this.hackingTimer = seconds;
    this.commandState = 'Hacking';
  }

  public canEmitNoisePulse(): boolean {
    return this.active && this.battery >= 12 && this.pulseCooldown <= 0;
  }

  public consumeNoisePulse(): void {
    this.battery = Math.max(0, this.battery - 12);
    this.pulseCooldown = 1.6;
    this.commandState = 'Distracting';
  }

  public updateLocal(
    dt: number,
    controlled: boolean,
    input: MoteInput,
    arinPos: { x: number; y: number; z: number; yaw: number },
    collision: WorldCollision3D,
    openFlags: Record<string, boolean>,
    timeSec: number,
  ): void {
    this.pulseCooldown = Math.max(0, this.pulseCooldown - dt);
    if (this.hackingTimer > 0) {
      this.hackingTimer = Math.max(0, this.hackingTimer - dt);
    }

    if (!this.active) {
      this.commandState = 'Dormant';
      this.scanning = false;
      this.eyeLight.intensity = 0.15;
      this.eyeLensMat.emissiveIntensity = 0.25;
      this.syncVisual(timeSec);
      return;
    }

    this.scanning = controlled && input.scanHeld && this.battery > 1;
    const drainRate = this.scanning ? 16 : 0;
    this.battery = stepBattery(this.battery, drainRate, dt);

    if (controlled) {
      const fwdX = -Math.sin(input.cameraYaw);
      const fwdZ = -Math.cos(input.cameraYaw);
      const rightX = Math.cos(input.cameraYaw);
      const rightZ = -Math.sin(input.cameraYaw);

      let wx = fwdX * input.moveForward + rightX * input.moveRight;
      let wz = fwdZ * input.moveForward + rightZ * input.moveRight;
      const mag = Math.hypot(wx, wz);
      if (mag > 0.001) {
        wx /= mag;
        wz /= mag;
        const targetYaw = Math.atan2(wx, wz);
        let diff = targetYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.yaw += diff * (1 - Math.exp(-10 * dt));
      }

      const speed = 5.4;
      const nx = this.x + wx * (mag > 0.01 ? speed * dt : 0);
      const ny = this.y + input.ascend * 3.8 * dt;
      const nz = this.z + wz * (mag > 0.01 ? speed * dt : 0);

      const solved = collision.resolveSphere3D(nx, ny, nz, 0.26, openFlags);
      this.x = solved.x;
      this.y = solved.y;
      this.z = solved.z;
    } else {
      // Orbit gently over Arin's left shoulder in Solo AI companion mode
      const shoulderX = arinPos.x - Math.cos(arinPos.yaw) * 0.72 - Math.sin(arinPos.yaw) * 0.65;
      const shoulderZ = arinPos.z + Math.sin(arinPos.yaw) * 0.72 - Math.cos(arinPos.yaw) * 0.65;
      const shoulderY = arinPos.y + 1.62;

      const followRate = 1 - Math.exp(-4.5 * dt);
      const solved = collision.resolveSphere3D(
        this.x + (shoulderX - this.x) * followRate,
        this.y + (shoulderY - this.y) * followRate,
        this.z + (shoulderZ - this.z) * followRate,
        0.24,
        openFlags,
      );
      this.x = solved.x;
      this.y = solved.y;
      this.z = solved.z;

      let diff = arinPos.yaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * followRate;
    }

    if (this.hackingTimer > 0) this.commandState = 'Hacking';
    else if (this.scanning) this.commandState = 'Scanning';
    else if (this.pulseCooldown > 1.0) this.commandState = 'Distracting';
    else this.commandState = 'Following';

    this.syncVisual(timeSec);
  }

  public applyRemoteSync(
    dt: number,
    tx: number,
    ty: number,
    tz: number,
    tyaw: number,
    scanning: boolean,
    battery: number,
    active: boolean,
    timeSec: number,
  ): void {
    const k = 1 - Math.exp(-14 * dt);
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    this.z += (tz - this.z) * k;

    let diff = tyaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * k;

    this.scanning = scanning;
    this.battery = battery;
    this.active = active;
    this.commandState = !active ? 'Dormant' : scanning ? 'Scanning' : 'Following';
    this.syncVisual(timeSec);
  }

  private syncVisual(timeSec: number): void {
    const hover = this.active ? Math.sin(timeSec * 3.1) * 0.06 : 0;
    this.root.position.set(this.x, this.y, this.z);
    this.droneBody.position.y = hover;
    this.droneBody.rotation.y = this.yaw;

    if (this.active) {
      this.ringOuter.rotation.x = timeSec * 1.1;
      this.ringOuter.rotation.y = timeSec * 0.7;
      this.ringInner.rotation.y = -timeSec * 1.4;
      this.eyeLight.intensity = this.scanning ? 2.6 : 1.35;
      this.eyeLensMat.emissive.set(
        this.hackingTimer > 0 ? '#34d399' : this.scanning ? '#fbbf24' : '#38bdf8',
      );
      this.eyeLensMat.emissiveIntensity = this.scanning ? 3.0 : 2.1;
    }

    this.scanConeMesh.visible = this.scanning;

    if (this.hackingTimer > 0) {
      this.hackBeamMesh.visible = true;
      this.hackBeamMesh.position.set(0, hover, 0);
      this.hackBeamMesh.lookAt(this.hackTargetWorld);
      const dist = this.root.position.distanceTo(this.hackTargetWorld);
      this.hackBeamMesh.scale.set(1, 1, Math.max(0.2, dist));
    } else {
      this.hackBeamMesh.visible = false;
    }

    // Drop contact shadow onto nearest floor below
    this.shadowDisc.position.set(0, Math.max(-this.y + 0.02, -3.5), 0);
  }
}
