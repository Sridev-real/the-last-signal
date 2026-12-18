import * as THREE from 'three';
import type { BoxColliderDef, ClimbVolumeDef } from '../game/types';

export interface ActiveBox extends BoxColliderDef {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export class WorldCollision3D {
  private colliders: ActiveBox[] = [];
  private climbs: ClimbVolumeDef[] = [];
  private rayOccluders: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private tmpOrigin = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();

  public setWorldData(
    defs: BoxColliderDef[],
    climbs: ClimbVolumeDef[],
    rayOccluders: THREE.Object3D[],
  ): void {
    this.colliders = defs.map((b) => ({
      ...b,
      minX: b.x - b.w * 0.5,
      maxX: b.x + b.w * 0.5,
      minY: b.y - b.h * 0.5,
      maxY: b.y + b.h * 0.5,
      minZ: b.z - b.d * 0.5,
      maxZ: b.z + b.d * 0.5,
    }));
    this.climbs = climbs;
    this.rayOccluders = rayOccluders;
  }

  public getFloorHeightAt(
    x: number,
    y: number,
    z: number,
    radius: number,
    openFlags: Record<string, boolean>,
  ): { floorY: number; material: BoxColliderDef['material'] } {
    let bestY = -100;
    let mat: BoxColliderDef['material'] = 'metal';

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.isWall && c.h > 0.7) continue;
      if (c.opensOnFlag && openFlags[c.opensOnFlag]) continue;

      if (
        x + radius > c.minX &&
        x - radius < c.maxX &&
        z + radius > c.minZ &&
        z - radius < c.maxZ
      ) {
        if (c.maxY <= y + 0.52 && c.maxY > bestY) {
          bestY = c.maxY;
          mat = c.material;
        }
      }
    }

    return { floorY: bestY, material: mat };
  }

  /**
   * 3D sliding collision solver for character cylinder against all active wall/prop AABBs.
   */
  public resolveHorizontalCylinder(
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number,
    isMote: boolean,
    openFlags: Record<string, boolean>,
  ): { x: number; z: number } {
    let px = x;
    let pz = z;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.colliders.length; i++) {
        const c = this.colliders[i];
        if (isMote && c.moteOnlyPass) continue;
        if (c.opensOnFlag && openFlags[c.opensOnFlag]) continue;

        // Vertical overlap test (allow stepping smoothly onto 0.35m steps)
        if (y + height <= c.minY + 0.05 || y + 0.36 >= c.maxY) continue;

        const closestX = Math.max(c.minX, Math.min(px, c.maxX));
        const closestZ = Math.max(c.minZ, Math.min(pz, c.maxZ));
        const dx = px - closestX;
        const dz = pz - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            px += (dx / dist) * push;
            pz += (dz / dist) * push;
          } else {
            // Inside box — push out along shallowest axis
            const penLeft = Math.abs(px - c.minX);
            const penRight = Math.abs(c.maxX - px);
            const penFront = Math.abs(pz - c.minZ);
            const penBack = Math.abs(c.maxZ - pz);
            const m = Math.min(penLeft, penRight, penFront, penBack);
            if (m === penLeft) px = c.minX - radius;
            else if (m === penRight) px = c.maxX + radius;
            else if (m === penFront) pz = c.minZ - radius;
            else pz = c.maxZ + radius;
          }
        }
      }
    }

    return { x: px, z: pz };
  }

  /**
   * 3D sphere clamp inside level ceilings/floors for flying drone Mote.
   */
  public resolveSphere3D(
    x: number,
    y: number,
    z: number,
    radius: number,
    openFlags: Record<string, boolean>,
  ): { x: number; y: number; z: number } {
    let px = x;
    let py = y;
    let pz = z;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.moteOnlyPass) continue;
      if (c.opensOnFlag && openFlags[c.opensOnFlag]) continue;

      const cx = Math.max(c.minX, Math.min(px, c.maxX));
      const cy = Math.max(c.minY, Math.min(py, c.maxY));
      const cz = Math.max(c.minZ, Math.min(pz, c.maxZ));

      const dx = px - cx;
      const dy = py - cy;
      const dz = pz - cz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < radius * radius && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        px += (dx / dist) * push;
        py += (dy / dist) * push;
        pz += (dz / dist) * push;
      }
    }

    return { x: px, y: Math.max(0.35, Math.min(7.0, py)), z: pz };
  }

  public findClimbVolume(x: number, y: number, z: number): ClimbVolumeDef | null {
    for (const c of this.climbs) {
      const dist = Math.hypot(x - c.x, z - c.z);
      if (dist <= c.radius && y >= c.minY - 0.3 && y <= c.maxY + 0.3) {
        return c;
      }
    }
    return null;
  }

  /**
   * Raycasts from camera pivot to desired camera position against solid level geometry
   * so third-person camera pulls inward cleanly instead of clipping through walls.
   */
  public clipCameraRay(
    originX: number,
    originY: number,
    originZ: number,
    desiredX: number,
    desiredY: number,
    desiredZ: number,
    pullMargin = 0.28,
  ): { x: number; y: number; z: number } {
    this.tmpOrigin.set(originX, originY, originZ);
    this.tmpDir.set(desiredX - originX, desiredY - originY, desiredZ - originZ);
    const maxDist = this.tmpDir.length();
    if (maxDist < 0.05 || this.rayOccluders.length === 0) {
      return { x: desiredX, y: desiredY, z: desiredZ };
    }
    this.tmpDir.divideScalar(maxDist);
    this.raycaster.set(this.tmpOrigin, this.tmpDir);
    this.raycaster.near = 0.05;
    this.raycaster.far = maxDist;

    const hits = this.raycaster.intersectObjects(this.rayOccluders, false);
    if (hits.length > 0) {
      const hitDist = Math.max(0.55, hits[0].distance - pullMargin);
      return {
        x: originX + this.tmpDir.x * hitDist,
        y: originY + this.tmpDir.y * hitDist,
        z: originZ + this.tmpDir.z * hitDist,
      };
    }

    return { x: desiredX, y: desiredY, z: desiredZ };
  }
}
