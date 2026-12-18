import * as THREE from 'three';
import {
  applyCharacterPresetToRig,
  cloneSkinnedObject,
  type LoadedModelsBundle,
} from '../assets/ModelLoader';
import { CHARACTER_PRESETS } from '../game/rules';
import type {
  ArinAnimState,
  CharacterId,
  CharacterPreset,
  SurfaceMaterial,
} from '../game/types';
import type { WorldCollision3D } from '../physics/WorldCollision3D';

export interface ArinInput {
  moveForward: number;
  moveRight: number;
  sprint: boolean;
  crouch: boolean;
  crawlToggle?: boolean;
  jumpJustPressed: boolean;
  cameraYaw: number;
  interactHeld: boolean;
}

export interface ArinStepEvents {
  footstep?: { surface: SurfaceMaterial; crouch: boolean; loudnessMeters: number };
  jumped?: boolean;
  landed?: boolean;
  fellOutOfBounds?: boolean;
}

export class ArinController {
  public readonly root = new THREE.Group();
  public readonly modelGroup: THREE.Group;
  public readonly mixer: THREE.AnimationMixer;
  public readonly flashlight: THREE.SpotLight;
  public readonly flashlightTarget = new THREE.Object3D();
  public readonly lampLensMat: THREE.MeshStandardMaterial;
  public readonly lampBeamMesh: THREE.Mesh;
  public readonly contactShadow: THREE.Mesh;

  public preset: CharacterPreset;
  private actions: Partial<Record<ArinAnimState, THREE.AnimationAction>> = {};
  private currentAnim: ArinAnimState = 'idle';
  private oneShotTimer = 0;

  public x = 0;
  public y = 0;
  public z = 0;
  public vy = 0;
  public yaw = 0;
  public grounded = true;
  public health = 100;
  public stamina = 100;
  public crouching = false;
  public crawling = false;
  public hiding = false;
  public lampActive = false;
  public lampFlicker = 1;
  public dead = false;

  private footstepAccum = 0;
  private wasGrounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;

  private readonly radius = 0.34;
  private readonly standHeight = 1.72;
  private readonly crouchHeight = 1.05;

  public constructor(
    bundle: LoadedModelsBundle,
    isSoftwareGl: boolean,
    initialCharacterId: CharacterId = 'kael',
  ) {
    this.preset = CHARACTER_PRESETS[initialCharacterId];
    this.modelGroup = cloneSkinnedObject(bundle.arinScene);
    applyCharacterPresetToRig(this.modelGroup, this.preset);
    this.root.add(this.modelGroup);
    this.mixer = new THREE.AnimationMixer(this.modelGroup);

    (Object.keys(bundle.arinClips) as ArinAnimState[]).forEach((key) => {
      const clip = bundle.arinClips[key];
      const action = this.mixer.clipAction(clip);
      if (key === 'jump' || key === 'land' || key === 'interact' || key === 'openDoor' || key === 'death') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions[key] = action;
    });
    this.actions.idle?.play();

    const spine2 = this.findBone('Spine2') ?? this.modelGroup;
    const leftForeArm = this.findBone('LeftForeArm') ?? this.modelGroup;

    const pack = this.buildSurvivalBackpack();
    if (spine2 === this.modelGroup) {
      pack.position.set(0, 1.28, -0.18);
    } else {
      pack.position.set(0, 0.04, -0.16);
    }
    spine2.add(pack);

    const wristCuff = this.buildWristDevice();
    if (leftForeArm === this.modelGroup) {
      wristCuff.position.set(0.32, 0.95, 0.1);
    } else {
      wristCuff.position.set(0, 0.14, 0);
    }
    leftForeArm.add(wristCuff);

    this.lampLensMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      emissive: new THREE.Color('#93c5fd'),
      emissiveIntensity: 0,
      roughness: 0.2,
      metalness: 0.5,
    });
    const lampHousing = new THREE.Group();
    const housingBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.036, 0.085, 10),
      new THREE.MeshStandardMaterial({ color: 0x1e252b, roughness: 0.4, metalness: 0.75 }),
    );
    housingBody.rotation.x = Math.PI * 0.5;
    lampHousing.add(housingBody);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.029, 12), this.lampLensMat);
    lens.position.z = 0.044;
    lampHousing.add(lens);
    if (spine2 === this.modelGroup) {
      lampHousing.position.set(0.09, 1.32, 0.17);
    } else {
      lampHousing.position.set(0.08, 0.08, 0.14);
    }
    spine2.add(lampHousing);

    const beamGeo = new THREE.ConeGeometry(0.42, 2.2, 16, 1, true);
    beamGeo.translate(0, -1.1, 0);
    beamGeo.rotateX(-Math.PI * 0.5);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xbfe3ff,
      transparent: true,
      opacity: 0.022,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.lampBeamMesh = new THREE.Mesh(beamGeo, beamMat);
    this.lampBeamMesh.position.set(0.08, 1.38, 0.26);
    this.lampBeamMesh.visible = false;
    this.root.add(this.lampBeamMesh);

    this.flashlight = new THREE.SpotLight(0xd7ecff, 0, 20, Math.PI * 0.22, 0.58, 1.35);
    this.flashlight.position.set(0.08, 1.38, 0.22);
    this.flashlight.castShadow = !isSoftwareGl;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.shadow.bias = -0.0008;
    this.flashlightTarget.position.set(0.08, 1.15, 6.5);
    this.root.add(this.flashlight);
    this.root.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.contactShadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), shadowMat);
    this.contactShadow.rotation.x = -Math.PI * 0.5;
    this.contactShadow.position.y = 0.015;
    this.root.add(this.contactShadow);
  }

  public setCharacterPreset(charId: CharacterId): void {
    this.preset = CHARACTER_PRESETS[charId];
    applyCharacterPresetToRig(this.modelGroup, this.preset);
  }

  private findBone(name: string): THREE.Object3D | null {
    let found: THREE.Object3D | null = null;
    this.modelGroup.traverse((o) => {
      if (!found && o.name === name) {
        found = o;
      }
    });
    return found;
  }

  private buildSurvivalBackpack(): THREE.Group {
    const g = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x1b2229, roughness: 0.78, metalness: 0.25 });
    const armorMat = new THREE.MeshStandardMaterial({ color: 0x2a343f, roughness: 0.56, metalness: 0.45 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x525d69, roughness: 0.38, metalness: 0.78 });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.115), hullMat);
    body.castShadow = true;
    g.add(body);

    const upperShell = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.12, 0.13), armorMat);
    upperShell.position.set(0, 0.12, -0.01);
    g.add(upperShell);

    const lowerBedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.25, 10), armorMat);
    lowerBedroll.rotation.z = Math.PI * 0.5;
    lowerBedroll.position.set(0, -0.17, -0.01);
    g.add(lowerBedroll);

    for (const sx of [-0.115, 0.115]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 8), frameMat);
      rail.position.set(sx, 0, -0.048);
      g.add(rail);

      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.26, 0.11), hullMat);
      strap.position.set(sx * 0.72, 0.04, 0.075);
      g.add(strap);
    }

    const telemetryBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.014, 0.012), ledMat);
    telemetryBar.position.set(0, 0.11, -0.078);
    g.add(telemetryBar);

    const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.2, 10), frameMat);
    canister.position.set(0.132, -0.01, -0.01);
    g.add(canister);

    return g;
  }

  private buildWristDevice(): THREE.Group {
    const g = new THREE.Group();
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.046, 0.07, 12),
      new THREE.MeshStandardMaterial({ color: 0x161b20, roughness: 0.55, metalness: 0.5 }),
    );
    g.add(band);

    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.048, 0.014),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 0.75,
        roughness: 0.2,
      }),
    );
    screen.position.set(0, 0.005, 0.048);
    g.add(screen);
    return g;
  }

  public spawnAt(x: number, y: number, z: number, yaw: number, lampActive: boolean): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.vy = 0;
    this.yaw = yaw;
    this.grounded = true;
    this.wasGrounded = true;
    this.health = 100;
    this.stamina = 100;
    this.crouching = false;
    this.crawling = false;
    this.hiding = false;
    this.dead = false;
    this.lampActive = lampActive;
    this.oneShotTimer = 0;
    this.setAnimState('idle', true);
    this.syncVisualTransform();
  }

  public teleportRespawn(x: number, y: number, z: number, yaw?: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.vy = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.grounded = true;
    this.wasGrounded = true;
    this.oneShotTimer = 0.25;
    this.setAnimState('land', true);
    this.syncVisualTransform();
  }

  public triggerActionAnim(anim: 'interact' | 'openDoor' | 'death', duration = 0.75): void {
    this.oneShotTimer = duration;
    this.setAnimState(anim, true);
  }

  public setAnimState(next: ArinAnimState, force = false): void {
    if (!force && this.currentAnim === next) return;
    const prevAction = this.actions[this.currentAnim];
    const nextAction = this.actions[next] ?? this.actions.idle;
    if (!nextAction) return;

    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);
    nextAction.setEffectiveTimeScale(next === 'sprint' ? 1.32 : next === 'turn' ? 0.75 : 1.0);
    nextAction.play();

    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, next === 'death' ? 0.2 : 0.16, false);
    }
    this.currentAnim = next;
  }

  public getCurrentAnim(): ArinAnimState {
    return this.currentAnim;
  }

  public updateLocal(
    dt: number,
    input: ArinInput,
    collision: WorldCollision3D,
    openFlags: Record<string, boolean>,
    activeControlled: boolean,
    isCrawlKeyHeld: boolean,
    timeSec: number,
    movementLocked = false,
  ): ArinStepEvents {
    const events: ArinStepEvents = {};
    this.mixer.update(dt);

    if (this.dead) {
      this.updateFlashlightVisual(timeSec);
      this.syncVisualTransform();
      return events;
    }

    if (this.oneShotTimer > 0) {
      this.oneShotTimer = Math.max(0, this.oneShotTimer - dt);
    }

    if (movementLocked) {
      this.crouching = false;
      this.crawling = false;
      if (this.oneShotTimer <= 0) this.setAnimState('idle');
      this.updateFlashlightVisual(timeSec);
      this.syncVisualTransform();
      return events;
    }

    if (activeControlled) {
      this.crouching = input.crouch || isCrawlKeyHeld;
      this.crawling = isCrawlKeyHeld;
    } else {
      this.crouching = false;
      this.crawling = false;
    }

    const wantsMove =
      activeControlled && (Math.abs(input.moveForward) > 0.01 || Math.abs(input.moveRight) > 0.01);
    const canSprint = input.sprint && !this.crouching && !this.hiding && this.stamina > 8 && wantsMove;
    if (canSprint) {
      this.stamina = Math.max(0, this.stamina - 20 * dt);
    } else {
      this.stamina = Math.min(100, this.stamina + 16 * this.preset.staminaRegenMult * dt);
    }

    const climbVol = activeControlled ? collision.findClimbVolume(this.x, this.y, this.z) : null;
    let climbing = false;

    if (
      (climbVol && Math.abs(input.moveForward) > 0.1 && this.grounded === false) ||
      (climbVol && input.moveForward > 0.1 && this.y < climbVol.maxY - 0.15)
    ) {
      climbing = true;
      this.y = Math.max(climbVol.minY, Math.min(climbVol.maxY, this.y + input.moveForward * 2.4 * dt));
      this.vy = 0;
      this.grounded = this.y <= climbVol.minY + 0.04;
      this.yaw = climbVol.facingYaw;
    } else {
      const camFwdX = -Math.sin(input.cameraYaw);
      const camFwdZ = -Math.cos(input.cameraYaw);
      const camRightX = Math.cos(input.cameraYaw);
      const camRightZ = -Math.sin(input.cameraYaw);

      let wishX = camFwdX * input.moveForward + camRightX * input.moveRight;
      let wishZ = camFwdZ * input.moveForward + camRightZ * input.moveRight;
      const mag = Math.hypot(wishX, wishZ);
      if (mag > 0.001) {
        wishX /= mag;
        wishZ /= mag;
      }

      const speed = this.crawling
        ? 1.4
        : this.crouching
          ? 2.25
          : canSprint
            ? 5.5
            : 3.55;

      const moveDist = mag > 0.01 && activeControlled && !this.hiding ? speed * dt : 0;
      const nextX = this.x + wishX * moveDist;
      const nextZ = this.z + wishZ * moveDist;

      let yawDelta = 0;
      if (moveDist > 0.0001) {
        const targetYaw = Math.atan2(wishX, wishZ);
        let diff = targetYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        yawDelta = Math.abs(diff);
        this.yaw += diff * (1 - Math.exp(-12 * dt));
      }

      const charHeight = this.crouching ? this.crouchHeight : this.standHeight;
      const solved = collision.resolveHorizontalCylinder(
        nextX,
        this.y,
        nextZ,
        this.radius,
        charHeight,
        false,
        openFlags,
      );
      this.x = solved.x;
      this.z = solved.z;

      if (this.grounded) this.coyoteTimer = 0.1;
      else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

      if (activeControlled && input.jumpJustPressed) {
        this.jumpBufferTimer = 0.12;
      } else {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      }

      if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.crouching && !this.hiding) {
        this.vy = 6.2;
        this.grounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        events.jumped = true;
        this.setAnimState('jump', true);
      }

      this.vy -= 17.5 * dt;
      this.y += this.vy * dt;

      const floorCheck = collision.getFloorHeightAt(this.x, this.y, this.z, this.radius * 0.85, openFlags);
      if (this.y <= floorCheck.floorY + 0.02 && this.vy <= 0) {
        if (!this.wasGrounded && this.vy < -3.5) {
          events.landed = true;
          this.oneShotTimer = 0.24;
          this.setAnimState('land', true);
        }
        this.y = floorCheck.floorY;
        this.vy = 0;
        this.grounded = true;
      } else if (this.y > floorCheck.floorY + 0.06) {
        this.grounded = false;
      }

      if (this.y < -3.5) {
        events.fellOutOfBounds = true;
      }

      this.wasGrounded = this.grounded;

      if (this.grounded && moveDist > 0.001) {
        this.footstepAccum += moveDist;
        const stepLength = canSprint ? 1.55 : this.crouching ? 1.15 : 1.32;
        if (this.footstepAccum >= stepLength) {
          this.footstepAccum -= stepLength;
          const baseNoise = canSprint ? 8.5 : this.crouching ? 1.6 : 4.2;
          events.footstep = {
            surface: floorCheck.material,
            crouch: this.crouching,
            loudnessMeters: baseNoise * this.preset.footstepNoiseMult,
          };
        }
      }

      if (this.oneShotTimer <= 0) {
        if (!this.grounded) {
          this.setAnimState(this.vy > 0.5 ? 'jump' : 'fall');
        } else if (this.crawling) {
          this.setAnimState('crawl');
        } else if (this.crouching) {
          this.setAnimState('crouch');
        } else if (moveDist > 0.001) {
          if (yawDelta > 1.35 && moveDist < 0.04) {
            this.setAnimState('turn');
          } else if (canSprint) {
            this.setAnimState('sprint');
          } else if (speed > 4.2) {
            this.setAnimState('run');
          } else {
            this.setAnimState('walk');
          }
        } else {
          this.setAnimState('idle');
        }
      }
    }

    if (climbing && this.oneShotTimer <= 0) {
      this.setAnimState('climb');
    }

    this.updateFlashlightVisual(timeSec);
    this.syncVisualTransform();
    return events;
  }

  public applyRemoteSync(
    dt: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    targetYaw: number,
    anim: ArinAnimState,
    crouching: boolean,
    lampActive: boolean,
    health: number,
    timeSec: number,
  ): void {
    this.mixer.update(dt);
    const k = 1 - Math.exp(-14 * dt);
    this.x += (targetX - this.x) * k;
    this.y += (targetY - this.y) * k;
    this.z += (targetZ - this.z) * k;

    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * k;

    this.crouching = crouching;
    this.lampActive = lampActive;
    this.health = health;
    this.setAnimState(anim);
    this.updateFlashlightVisual(timeSec);
    this.syncVisualTransform();
  }

  private updateFlashlightVisual(timeSec: number): void {
    if (!this.lampActive) {
      this.flashlight.intensity = 0;
      this.lampLensMat.emissiveIntensity = 0;
      this.lampBeamMesh.visible = false;
      this.lampFlicker = 1;
      return;
    }

    const noise = Math.sin(timeSec * 19.3) * Math.sin(timeSec * 43.1) > 0.94 ? 0.32 : 1.0;
    this.lampFlicker = noise;
    this.flashlight.intensity = 5.4 * noise;
    this.lampLensMat.emissiveIntensity = 2.4 * noise;
    this.lampBeamMesh.visible = true;
    const beamMat = this.lampBeamMesh.material as THREE.MeshBasicMaterial;
    beamMat.opacity = 0.048 * noise;
  }

  private syncVisualTransform(): void {
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.yaw;
    this.root.visible = !this.hiding;
  }

  public dispose(): void {
    this.mixer.stopAllAction();
  }
}
