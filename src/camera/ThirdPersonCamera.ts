import * as THREE from 'three';
import type { WorldCollision3D } from '../physics/WorldCollision3D';

export class ThirdPersonCamera {
  public yaw = 0;
  public pitch = -0.16;
  public distance = 3.25;
  public readonly minDistance = 1.85;
  public readonly maxDistance = 5.4;

  private currentPos = new THREE.Vector3(0.45, 2.0, 15.0);
  private currentLook = new THREE.Vector3(0.15, 1.45, 11.0);
  private trauma = 0;

  public resetBehind(targetX: number, targetY: number, targetZ: number, characterYaw: number): void {
    // Character faces (sin(yaw), cos(yaw)); camera faces (-sin(camYaw), -cos(camYaw))
    // To place camera directly behind character: camYaw = characterYaw - Math.PI
    this.yaw = characterYaw - Math.PI;
    this.pitch = -0.14;
    this.distance = 3.25;

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    this.currentPos.set(
      targetX - fwdX * this.distance + rightX * 0.44,
      targetY + 1.68 - Math.sin(this.pitch) * this.distance,
      targetZ - fwdZ * this.distance + rightZ * 0.44,
    );
    this.currentLook.set(
      targetX + rightX * 0.25 + fwdX * 1.2,
      targetY + 1.42,
      targetZ + rightZ * 0.25 + fwdZ * 1.2,
    );
  }

  public addLookDelta(dx: number, dy: number, sensitivity: number, invertY: boolean): void {
    const sens = 0.0024 * sensitivity;
    this.yaw -= dx * sens;
    const signY = invertY ? -1 : 1;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens * signY, -0.68, 0.58);
  }

  public adjustZoom(deltaY: number): void {
    this.distance = THREE.MathUtils.clamp(
      this.distance + deltaY * 0.0025,
      this.minDistance,
      this.maxDistance,
    );
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  public updateGameplay(
    camera: THREE.PerspectiveCamera,
    targetX: number,
    targetY: number,
    targetZ: number,
    crouching: boolean,
    isMote: boolean,
    collision: WorldCollision3D,
    dt: number,
    screenShakeEnabled: boolean,
    timeSec: number,
  ): void {
    const eyeHeight = isMote ? 0.15 : crouching ? 1.05 : 1.52;
    const shoulderOffset = isMote ? 0.34 : 0.48;
    const dist = isMote ? this.distance * 0.85 : this.distance;

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);

    const pivotX = targetX + rightX * shoulderOffset;
    const pivotY = targetY + eyeHeight;
    const pivotZ = targetZ + rightZ * shoulderOffset;

    const desiredX = pivotX - fwdX * dist * cosPitch;
    const desiredY = pivotY - sinPitch * dist + 0.16;
    const desiredZ = pivotZ - fwdZ * dist * cosPitch;

    // 3D raycast pull-in against solid architecture
    const clipped = collision.clipCameraRay(
      targetX,
      pivotY,
      targetZ,
      desiredX,
      Math.max(targetY + 0.35, desiredY),
      desiredZ,
      0.32,
    );

    const damp = 1 - Math.exp(-13 * dt);
    this.currentPos.x += (clipped.x - this.currentPos.x) * damp;
    this.currentPos.y += (clipped.y - this.currentPos.y) * damp;
    this.currentPos.z += (clipped.z - this.currentPos.z) * damp;

    const lookTargetX = targetX + rightX * (shoulderOffset * 0.55) + fwdX * 2.2;
    const lookTargetY = targetY + eyeHeight - 0.08 + sinPitch * 1.4;
    const lookTargetZ = targetZ + rightZ * (shoulderOffset * 0.55) + fwdZ * 2.2;

    this.currentLook.x += (lookTargetX - this.currentLook.x) * damp;
    this.currentLook.y += (lookTargetY - this.currentLook.y) * damp;
    this.currentLook.z += (lookTargetZ - this.currentLook.z) * damp;

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);

    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - dt * 1.8);
      if (screenShakeEnabled) {
        const s = this.trauma * this.trauma;
        camera.rotation.z += Math.sin(timeSec * 37) * 0.04 * s;
        camera.rotation.x += Math.cos(timeSec * 29) * 0.025 * s;
      }
    }
  }

  /**
   * Slow moody title/lobby camera framing around active operative in Pod 14-B.
   */
  public updateCinematicTitle(
    camera: THREE.PerspectiveCamera,
    targetX: number,
    targetY: number,
    targetZ: number,
    t: number,
    openingProgress: number | null,
  ): void {
    if (openingProgress !== null) {
      this.updateOpeningCutscene(camera, openingProgress * 15.0, 15.0, targetX, targetY, targetZ);
      return;
    }

    // Hero Showcase angle: place operative cleanly on right-of-center so left AAA menu leaves character unobstructed
    const drift = Math.sin(t * 0.32) * 0.35;
    camera.position.set(targetX - 0.75 + drift, targetY + 1.48, targetZ - 2.35);
    camera.lookAt(targetX - 0.45, targetY + 1.18, targetZ + 0.3);
  }

  /**
   * Continuous animated 3D video opening: 3 smooth moving shots through the live lab & robot hall
   * ending cleanly on the selected hero waking inside Pod 14-B.
   */
  public updateOpeningCutscene(
    camera: THREE.PerspectiveCamera,
    elapsedSec: number,
    totalDurationSec: number,
    heroX: number,
    heroY: number,
    heroZ: number,
  ): void {
    const u = THREE.MathUtils.clamp(elapsedSec / Math.max(1, totalDurationSec), 0, 1);

    if (u < 0.34) {
      // Shot 1: Wide crane glide down the Pod Bay showing glowing blue containment tubes
      const s = u / 0.34;
      const ease = s * s * (3 - 2 * s);
      camera.position.set(-2.4 + ease * 3.8, 3.0 - ease * 0.75, 2.2 + ease * 6.5);
      camera.lookAt(0, 1.35, 11.2);
    } else if (u < 0.68) {
      // Shot 2: Low ominous corridor sweep watching the patrolling Sentinel robot in the security hall
      const s = (u - 0.34) / 0.34;
      const ease = s * s * (3 - 2 * s);
      camera.position.set(2.5 - ease * 4.4, 1.35 + Math.sin(s * Math.PI) * 0.35, -7.5 - ease * 9.0);
      camera.lookAt(-0.4, 1.25, -18.5 - ease * 2.5);
    } else {
      // Shot 3: Smooth push-in straight to Pod 14-B and our young survivor ready to break out
      const s = (u - 0.68) / 0.32;
      const ease = s * s * (3 - 2 * s);
      camera.position.set(
        heroX + 1.85 - ease * 2.55,
        heroY + 2.05 - ease * 0.55,
        heroZ - 4.4 + ease * 2.1,
      );
      camera.lookAt(heroX - ease * 0.35, heroY + 1.22, heroZ + 0.25);
    }
  }

  /**
   * Dramatic sweeping orbit showing the Control Tower powering down and humans walking out of open Somnia pods.
   */
  public updateLiberationOrbit(
    camera: THREE.PerspectiveCamera,
    centerX: number,
    centerY: number,
    centerZ: number,
    elapsed: number,
  ): void {
    const ang = elapsed * 0.32;
    const rad = 14.5 + elapsed * 0.8;
    camera.position.set(
      centerX + Math.sin(ang) * rad,
      centerY + 4.8 + Math.min(3.0, elapsed * 0.5),
      centerZ + Math.cos(ang) * rad * 0.85,
    );
    camera.lookAt(centerX, centerY + 1.8, centerZ - 4.5);
  }
}
