import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ArinAnimState, CharacterPreset } from '../game/types';

export interface LoadedModelsBundle {
  arinScene: THREE.Group;
  arinClips: Record<ArinAnimState, THREE.AnimationClip>;
  robotScene: THREE.Group;
  robotClips: Record<string, THREE.AnimationClip>;
  arinLoaded: boolean;
  robotLoaded: boolean;
}

let cachedPromise: Promise<LoadedModelsBundle> | null = null;

function alignBoneWorldDir(
  bone: THREE.Object3D | undefined,
  child: THREE.Object3D | undefined,
  targetWorldDir: THREE.Vector3,
): void {
  if (!bone || !child || !bone.parent) return;
  bone.updateMatrixWorld(true);
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  bone.getWorldPosition(p0);
  child.getWorldPosition(p1);
  const curDir = p1.sub(p0);
  if (curDir.lengthSq() < 1e-6) return;
  curDir.normalize();

  const deltaWorld = new THREE.Quaternion().setFromUnitVectors(curDir, targetWorldDir);
  const parentWorldQ = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(parentWorldQ);
  const curWorldQ = new THREE.Quaternion();
  bone.getWorldQuaternion(curWorldQ);
  const newWorldQ = deltaWorld.multiply(curWorldQ);
  bone.quaternion.copy(parentWorldQ.invert().multiply(newWorldQ));
  bone.updateMatrixWorld(true);
}

interface RetargetBindData {
  bBind: Map<string, THREE.Quaternion>;
  parentNames: Map<string, string>;
  humanBoneNames: Set<string>;
}

/**
 * Computes per-bone world bind-pose conversion quaternions B_bind = inv(S_bindWorld) * T_tposeWorld
 * after temporarily rotating ReadyPlayerMe A-pose arms into Mixamo T-pose horizontal alignment.
 */
function buildMixamoRetargetData(
  humanScene: THREE.Object3D,
  animsScene: THREE.Object3D | null,
): RetargetBindData {
  const humanClone = SkeletonUtils.clone(humanScene);
  const humanMap = new Map<string, THREE.Object3D>();
  const parentNames = new Map<string, string>();
  const humanBoneNames = new Set<string>();

  humanClone.traverse((o) => {
    if (o.name) {
      const clean = o.name.replace(/^mixamorig:?/g, '');
      humanMap.set(clean, o);
      humanBoneNames.add(clean);
      if (o.parent?.name) {
        parentNames.set(clean, o.parent.name.replace(/^mixamorig:?/g, ''));
      }
    }
  });

  alignBoneWorldDir(humanMap.get('LeftArm'), humanMap.get('LeftForeArm'), new THREE.Vector3(1, 0, 0));
  alignBoneWorldDir(humanMap.get('RightArm'), humanMap.get('RightForeArm'), new THREE.Vector3(-1, 0, 0));
  alignBoneWorldDir(humanMap.get('LeftForeArm'), humanMap.get('LeftHand'), new THREE.Vector3(1, 0, 0));
  alignBoneWorldDir(humanMap.get('RightForeArm'), humanMap.get('RightHand'), new THREE.Vector3(-1, 0, 0));
  humanClone.updateMatrixWorld(true);

  const sourceMap = new Map<string, THREE.Object3D>();
  if (animsScene) {
    animsScene.updateMatrixWorld(true);
    animsScene.traverse((o) => {
      if (o.name) {
        sourceMap.set(o.name.replace(/^mixamorig:?/g, ''), o);
      }
    });
  }

  const bBind = new Map<string, THREE.Quaternion>();
  for (const [name, hObj] of humanMap.entries()) {
    const tw = new THREE.Quaternion();
    hObj.getWorldQuaternion(tw);
    const sObj = sourceMap.get(name);
    const sw = new THREE.Quaternion();
    if (sObj) sObj.getWorldQuaternion(sw);
    bBind.set(name, sw.invert().multiply(tw));
  }

  return { bBind, parentNames, humanBoneNames };
}

function adaptMixamoClipToHuman(
  clip: THREE.AnimationClip,
  targetName: string,
  retarget: RetargetBindData,
  scaleCmPosition = true,
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const qSrc = new THREE.Quaternion();
  const qOut = new THREE.Quaternion();
  const identityQ = new THREE.Quaternion();

  for (const track of clip.tracks) {
    const cleanName = track.name.replace(/^mixamorig:?/g, '');
    const dotIdx = cleanName.indexOf('.');
    const boneName = dotIdx >= 0 ? cleanName.slice(0, dotIdx) : cleanName;
    if (!retarget.humanBoneNames.has(boneName)) continue;

    if (cleanName.endsWith('.quaternion') && track instanceof THREE.QuaternionKeyframeTrack) {
      const pName = retarget.parentNames.get(boneName) ?? '';
      const bpInv = (retarget.bBind.get(pName) ?? identityQ).clone().invert();
      const bb = retarget.bBind.get(boneName) ?? identityQ;

      const vals = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 4) {
        qSrc.set(track.values[i], track.values[i + 1], track.values[i + 2], track.values[i + 3]);
        qOut.copy(bpInv).multiply(qSrc).multiply(bb);
        vals[i] = qOut.x;
        vals[i + 1] = qOut.y;
        vals[i + 2] = qOut.z;
        vals[i + 3] = qOut.w;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(cleanName, track.times.slice(), vals));
    } else if (cleanName === 'Hips.position' && track instanceof THREE.VectorKeyframeTrack) {
      const posScale = scaleCmPosition ? 0.01 : 1.0;
      const values = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 3) {
        values[i] = track.values[i] * posScale;
        values[i + 1] = track.values[i + 1] * posScale;
        values[i + 2] = track.values[i + 2] * posScale;
      }
      tracks.push(new THREE.VectorKeyframeTrack('Hips.position', track.times.slice(), values));
    }
  }

  return new THREE.AnimationClip(targetName, clip.duration, tracks);
}

function buildProceduralMixamoClips(): Record<string, THREE.AnimationClip> {
  const qTrack = (bone: string, times: number[], eulersDeg: Array<[number, number, number]>) => {
    const vals: number[] = [];
    const e = new THREE.Euler();
    const q = new THREE.Quaternion();
    for (const [rx, ry, rz] of eulersDeg) {
      e.set(
        THREE.MathUtils.degToRad(rx),
        THREE.MathUtils.degToRad(ry),
        THREE.MathUtils.degToRad(rz),
        'XYZ',
      );
      q.setFromEuler(e);
      vals.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, vals);
  };

  const vTrack = (bone: string, times: number[], pts: Array<[number, number, number]>) => {
    const vals: number[] = [];
    for (const [x, y, z] of pts) vals.push(x, y, z);
    return new THREE.VectorKeyframeTrack(`${bone}.position`, times, vals);
  };

  const crouch = new THREE.AnimationClip('crouch', 1.4, [
    vTrack('Hips', [0, 0.7, 1.4], [[0, 0.74, 0.02], [0, 0.72, 0.02], [0, 0.74, 0.02]]),
    qTrack('Spine', [0, 0.7, 1.4], [[24, 0, 0], [27, 0, 0], [24, 0, 0]]),
    qTrack('Spine1', [0, 0.7, 1.4], [[12, 0, 0], [14, 0, 0], [12, 0, 0]]),
    qTrack('Head', [0, 0.7, 1.4], [[-18, 0, 0], [-20, 0, 0], [-18, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.7, 1.4], [[-54, 0, 4], [-56, 0, 4], [-54, 0, 4]]),
    qTrack('LeftLeg', [0, 0.7, 1.4], [[92, 0, 0], [96, 0, 0], [92, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.7, 1.4], [[-48, 0, -4], [-50, 0, -4], [-48, 0, -4]]),
    qTrack('RightLeg', [0, 0.7, 1.4], [[85, 0, 0], [88, 0, 0], [85, 0, 0]]),
    qTrack('LeftArm', [0, 0.7, 1.4], [[20, 0, 28], [22, 0, 28], [20, 0, 28]]),
    qTrack('RightArm', [0, 0.7, 1.4], [[20, 0, -28], [22, 0, -28], [20, 0, -28]]),
  ]);

  const crawl = new THREE.AnimationClip('crawl', 0.85, [
    vTrack('Hips', [0, 0.42, 0.85], [[0, 0.62, 0.04], [0, 0.6, 0.06], [0, 0.62, 0.04]]),
    qTrack('Spine', [0, 0.42, 0.85], [[32, 4, 0], [32, -4, 0], [32, 4, 0]]),
    qTrack('Head', [0, 0.42, 0.85], [[-24, 0, 0], [-24, 0, 0], [-24, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.42, 0.85], [[-74, 0, 4], [-42, 0, 4], [-74, 0, 4]]),
    qTrack('LeftLeg', [0, 0.42, 0.85], [[102, 0, 0], [82, 0, 0], [102, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.42, 0.85], [[-42, 0, -4], [-74, 0, -4], [-42, 0, -4]]),
    qTrack('RightLeg', [0, 0.42, 0.85], [[82, 0, 0], [102, 0, 0], [82, 0, 0]]),
    qTrack('LeftArm', [0, 0.42, 0.85], [[-18, 0, 24], [18, 0, 24], [-18, 0, 24]]),
    qTrack('RightArm', [0, 0.42, 0.85], [[18, 0, -24], [-18, 0, -24], [18, 0, -24]]),
  ]);

  const jump = new THREE.AnimationClip('jump', 0.5, [
    vTrack('Hips', [0, 0.25, 0.5], [[0, 1.06, 0], [0, 1.08, 0], [0, 1.05, 0]]),
    qTrack('Spine', [0, 0.5], [[8, 0, 0], [6, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.5], [[-28, 0, 4], [-18, 0, 4]]),
    qTrack('LeftLeg', [0, 0.5], [[48, 0, 0], [34, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.5], [[8, 0, -4], [-10, 0, -4]]),
    qTrack('RightLeg', [0, 0.5], [[20, 0, 0], [28, 0, 0]]),
    qTrack('LeftArm', [0, 0.5], [[-22, 0, 40], [-14, 0, 48]]),
    qTrack('RightArm', [0, 0.5], [[-20, 0, -40], [-12, 0, -48]]),
  ]);

  const fall = new THREE.AnimationClip('fall', 0.6, [
    vTrack('Hips', [0, 0.6], [[0, 1.02, 0], [0, 1.02, 0]]),
    qTrack('Spine', [0, 0.6], [[14, 0, 0], [16, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.6], [[-22, 0, 8], [-25, 0, 8]]),
    qTrack('LeftLeg', [0, 0.6], [[36, 0, 0], [40, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.6], [[-16, 0, -8], [-19, 0, -8]]),
    qTrack('LeftArm', [0, 0.6], [[-30, 0, 58], [-35, 0, 62]]),
    qTrack('RightArm', [0, 0.6], [[-30, 0, -58], [-35, 0, -62]]),
  ]);

  const land = new THREE.AnimationClip('land', 0.35, [
    vTrack('Hips', [0, 0.14, 0.35], [[0, 0.94, 0], [0, 0.8, 0], [0, 1.0, 0]]),
    qTrack('Spine', [0, 0.14, 0.35], [[16, 0, 0], [26, 0, 0], [8, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.14, 0.35], [[-30, 0, 4], [-55, 0, 4], [-10, 0, 4]]),
    qTrack('LeftLeg', [0, 0.14, 0.35], [[52, 0, 0], [88, 0, 0], [18, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.14, 0.35], [[-28, 0, -4], [-52, 0, -4], [-10, 0, -4]]),
    qTrack('RightLeg', [0, 0.14, 0.35], [[48, 0, 0], [85, 0, 0], [16, 0, 0]]),
  ]);

  const climb = new THREE.AnimationClip('climb', 0.8, [
    vTrack('Hips', [0, 0.4, 0.8], [[0, 1.02, 0], [0, 1.05, 0], [0, 1.02, 0]]),
    qTrack('Spine', [0, 0.8], [[8, 0, 0], [8, 0, 0]]),
    qTrack('LeftArm', [0, 0.4, 0.8], [[-88, 0, 12], [-30, 0, 16], [-88, 0, 12]]),
    qTrack('LeftForeArm', [0, 0.4, 0.8], [[-42, 0, 0], [-72, 0, 0], [-42, 0, 0]]),
    qTrack('RightArm', [0, 0.4, 0.8], [[-30, 0, -16], [-88, 0, -12], [-30, 0, -16]]),
    qTrack('RightForeArm', [0, 0.4, 0.8], [[-72, 0, 0], [-42, 0, 0], [-72, 0, 0]]),
    qTrack('LeftUpLeg', [0, 0.4, 0.8], [[-22, 0, 5], [-56, 0, 5], [-22, 0, 5]]),
    qTrack('LeftLeg', [0, 0.4, 0.8], [[36, 0, 0], [84, 0, 0], [36, 0, 0]]),
    qTrack('RightUpLeg', [0, 0.4, 0.8], [[-56, 0, -5], [-22, 0, -5], [-56, 0, -5]]),
    qTrack('RightLeg', [0, 0.4, 0.8], [[84, 0, 0], [36, 0, 0], [84, 0, 0]]),
  ]);

  const interact = new THREE.AnimationClip('interact', 0.65, [
    qTrack('Spine', [0, 0.3, 0.65], [[4, 0, 0], [15, -10, 0], [4, 0, 0]]),
    qTrack('RightArm', [0, 0.3, 0.65], [[14, 0, -34], [-58, 12, -16], [14, 0, -34]]),
    qTrack('RightForeArm', [0, 0.3, 0.65], [[-18, 0, 0], [-44, 0, 0], [-18, 0, 0]]),
  ]);

  const openDoor = new THREE.AnimationClip('openDoor', 0.7, [
    qTrack('Spine', [0, 0.32, 0.7], [[6, 0, 0], [18, -16, 0], [6, 0, 0]]),
    qTrack('RightArm', [0, 0.32, 0.7], [[12, 0, -32], [-72, 8, -14], [12, 0, -32]]),
    qTrack('RightForeArm', [0, 0.32, 0.7], [[-22, 0, 0], [-20, 0, 0], [-22, 0, 0]]),
  ]);

  const push = new THREE.AnimationClip('push', 0.8, [
    vTrack('Hips', [0, 0.4, 0.8], [[0, 0.94, 0.04], [0, 0.92, 0.06], [0, 0.94, 0.04]]),
    qTrack('Spine', [0, 0.4, 0.8], [[28, 0, 0], [30, 0, 0], [28, 0, 0]]),
    qTrack('LeftArm', [0, 0.4, 0.8], [[-68, 0, 10], [-74, 0, 10], [-68, 0, 10]]),
    qTrack('RightArm', [0, 0.4, 0.8], [[-68, 0, -10], [-74, 0, -10], [-68, 0, -10]]),
    qTrack('LeftUpLeg', [0, 0.4, 0.8], [[-18, 0, 4], [-34, 0, 4], [-18, 0, 4]]),
    qTrack('RightUpLeg', [0, 0.4, 0.8], [[-34, 0, -4], [-18, 0, -4], [-34, 0, -4]]),
  ]);

  const pull = new THREE.AnimationClip('pull', 0.8, [
    vTrack('Hips', [0, 0.4, 0.8], [[0, 0.92, -0.04], [0, 0.9, -0.06], [0, 0.92, -0.04]]),
    qTrack('Spine', [0, 0.4, 0.8], [[-12, 0, 0], [-16, 0, 0], [-12, 0, 0]]),
    qTrack('LeftArm', [0, 0.4, 0.8], [[-60, 0, 12], [-52, 0, 12], [-60, 0, 12]]),
    qTrack('RightArm', [0, 0.4, 0.8], [[-60, 0, -12], [-52, 0, -12], [-60, 0, -12]]),
  ]);

  const death = new THREE.AnimationClip('death', 0.95, [
    vTrack('Hips', [0, 0.45, 0.95], [[0, 1.0, 0], [0, 0.56, -0.15], [0, 0.18, -0.45]]),
    qTrack('Hips', [0, 0.45, 0.95], [[0, 0, 0], [-42, 6, 8], [-84, 10, 14]]),
    qTrack('Spine', [0, 0.45, 0.95], [[6, 0, 0], [18, 0, 0], [12, 0, 0]]),
    qTrack('LeftArm', [0, 0.45, 0.95], [[10, 0, 35], [-10, 0, 62], [-5, 0, 74]]),
    qTrack('RightArm', [0, 0.45, 0.95], [[10, 0, -35], [-10, 0, -62], [-5, 0, -74]]),
  ]);

  return {
    crouch,
    crawl,
    jump,
    fall,
    land,
    climb,
    interact,
    openDoor,
    push,
    pull,
    death,
  };
}

function buildFallbackHumanScene(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3b444e, roughness: 0.65, metalness: 0.2 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd9b193, roughness: 0.58 });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.62, 12), mat);
  torso.name = 'Wolf3D_Outfit_Top';
  torso.position.y = 1.15;
  g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 12), skin);
  head.name = 'Wolf3D_Head';
  head.position.y = 1.62;
  g.add(head);
  const hips = new THREE.Bone();
  hips.name = 'Hips';
  const headBone = new THREE.Bone();
  headBone.name = 'Head';
  headBone.position.y = 1.62;
  g.add(hips);
  g.add(headBone);
  return g;
}

function buildFallbackRobotScene(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x262f38, roughness: 0.4, metalness: 0.72 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 1.35, 10), mat);
  body.position.y = 0.85;
  g.add(body);
  return g;
}

/**
 * Customizes a cloned human operative rig into a crisp, young survivor preset (zero old beard/fedora)
 * with tailored tactical hair, optional glowing visor or hood, and distinct jacket/rig palette.
 */
export function applyCharacterPresetToRig(modelRoot: THREE.Object3D, preset: CharacterPreset): void {
  let headBone: THREE.Object3D | null = null;
  let spine2Bone: THREE.Object3D | null = null;

  modelRoot.traverse((obj) => {
    if (obj.name === 'Head') headBone = obj;
    if (obj.name === 'Spine2') spine2Bone = obj;

    // Hide old beard & fedora permanently so character reads as youthful tactical operative
    if (obj.name.includes('Headwear') || obj.name.includes('Beard')) {
      obj.visible = false;
    }

    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;

      // Clone material on instance so preset switches never bleed across other instances
      if (!mesh.userData.clonedPresetMat) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else if (mesh.material) {
          mesh.material = mesh.material.clone();
        }
        mesh.userData.clonedPresetMat = true;
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (mesh.name.includes('Outfit_Top')) {
            m.color.set(preset.jacketHex);
            m.roughness = 0.72;
            m.metalness = 0.16;
          } else if (mesh.name.includes('Outfit_Bottom')) {
            m.color.set(preset.pantsHex);
            m.roughness = 0.82;
          } else if (mesh.name.includes('Outfit_Footwear')) {
            m.color.set('#12161b');
            m.roughness = 0.65;
          } else if (mesh.name.includes('Head') || mesh.name.includes('Body')) {
            m.color.set(preset.skinHex);
            m.roughness = 0.56;
          }
        }
      }
    }
  });

  if (headBone) {
    const h = headBone as THREE.Object3D;
    const oldGear = h.getObjectByName('PresetHeadGear');
    if (oldGear) h.remove(oldGear);

    const headGear = new THREE.Group();
    headGear.name = 'PresetHeadGear';

    const hairMat = new THREE.MeshStandardMaterial({
      color: preset.hairHex,
      roughness: 0.74,
      metalness: 0.06,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1a222b,
      roughness: 0.36,
      metalness: 0.78,
    });
    const accentGlow = new THREE.MeshBasicMaterial({ color: preset.accentHex });

    // Full skull crown hair dome covering y = 0.125 .. 0.246 (completely covers HeadTop_End = 0.226)
    const hairCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat,
    );
    hairCrown.position.set(0, 0.132, -0.008);
    hairCrown.scale.set(1.03, 0.98, 1.12);
    headGear.add(hairCrown);

    // Full back-of-head & nape hair wrap (covers rear skull down to neck hairline)
    const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.114, 18, 14), hairMat);
    backHair.position.set(0, 0.112, -0.044);
    backHair.scale.set(0.98, 1.06, 0.74);
    headGear.add(backHair);

    // Temple / sideburn hair locks on both sides above ears
    for (const sx of [-1, 1]) {
      const sideLock = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.075, 4, 8), hairMat);
      sideLock.position.set(sx * 0.092, 0.115, 0.012);
      sideLock.rotation.z = sx * 0.14;
      sideLock.rotation.x = 0.18;
      headGear.add(sideLock);
    }

    if (preset.id === 'kael') {
      // Full thick textured wavy locks across top & forehead
      for (const [lx, ly, lz, ry, rx] of [
        [0, 0.212, 0.046, 0, 0.28],
        [-0.042, 0.198, 0.052, 0.28, 0.34],
        [0.042, 0.198, 0.052, -0.28, 0.34],
      ] as Array<[number, number, number, number, number]>) {
        const wave = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.078, 4, 8), hairMat);
        wave.position.set(lx, ly, lz);
        wave.rotation.set(rx, ry, 0);
        headGear.add(wave);
      }
    } else if (preset.id === 'elena') {
      // Parted front framing locks + long flowing ponytail
      for (const sx of [-1, 1]) {
        const curtain = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.088, 4, 8), hairMat);
        curtain.position.set(sx * 0.068, 0.135, 0.068);
        curtain.rotation.set(0.35, sx * 0.3, sx * 0.22);
        headGear.add(curtain);
      }
      const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.19, 5, 10), hairMat);
      tail.position.set(0, 0.042, -0.145);
      tail.rotation.x = 0.36;
      headGear.add(tail);
    } else {
      // Sleek layered fringe & textured back nape (Ryn)
      const fringe = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.042, 0.065), hairMat);
      fringe.position.set(0, 0.165, 0.072);
      fringe.rotation.x = 0.32;
      headGear.add(fringe);
      const napeCut = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.075, 0.045), hairMat);
      napeCut.position.set(0, 0.038, -0.095);
      napeCut.rotation.x = -0.2;
      headGear.add(napeCut);
    }

    if (preset.hasVisor) {
      // Slim optical eyepiece at actual LeftEye height (y=0.088)
      const visorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.024, 0.02), trimMat);
      visorFrame.position.set(0.034, 0.088, 0.108);
      headGear.add(visorFrame);
      const visorGlass = new THREE.Mesh(
        new THREE.BoxGeometry(0.052, 0.015, 0.008),
        new THREE.MeshBasicMaterial({ color: preset.accentHex, transparent: true, opacity: 0.88 }),
      );
      visorGlass.position.set(0.034, 0.088, 0.118);
      headGear.add(visorGlass);
    }

    // Compact comms earpiece
    const earpiece = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.036, 0.038), trimMat);
    earpiece.position.set(0.102, 0.072, 0.006);
    headGear.add(earpiece);

    const commLed = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.012), accentGlow);
    commLed.position.set(0.112, 0.072, 0.014);
    headGear.add(commLed);

    h.add(headGear);
  }

  if (spine2Bone) {
    const s2 = spine2Bone as THREE.Object3D;
    const oldShoulder = s2.getObjectByName('PresetShoulderPad');
    if (oldShoulder) s2.remove(oldShoulder);

    const armorGroup = new THREE.Group();
    armorGroup.name = 'PresetShoulderPad';
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0x1d252d,
      roughness: 0.42,
      metalness: 0.72,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.05, 0.15), plateMat);
    pad.position.set(-0.19, 0.11, 0);
    pad.rotation.z = 0.25;
    armorGroup.add(pad);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.098, 0.014, 0.154),
      new THREE.MeshBasicMaterial({ color: preset.accentHex }),
    );
    stripe.position.set(-0.19, 0.13, 0);
    stripe.rotation.z = 0.25;
    armorGroup.add(stripe);

    s2.add(armorGroup);
  }
}

export async function loadAllGameModels(): Promise<LoadedModelsBundle> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = (async () => {
    const loader = new GLTFLoader();
    const loadGltf = (url: string): Promise<GLTF | null> =>
      new Promise((resolve) => {
        loader.load(
          url,
          (gltf) => resolve(gltf),
          undefined,
          () => resolve(null),
        );
      });

    const [arinGltf, animsGltf, robotGltf] = await Promise.all([
      loadGltf('/models/arin_human.glb'),
      loadGltf('/models/arin_anims.glb'),
      loadGltf('/models/robot_expressive.glb'),
    ]);

    const arinLoaded = Boolean(arinGltf && animsGltf);
    const robotLoaded = Boolean(robotGltf);

    const arinScene = arinGltf ? arinGltf.scene : buildFallbackHumanScene();
    const robotScene = robotGltf ? robotGltf.scene : buildFallbackRobotScene();

    arinScene.updateMatrixWorld(true);
    const boxArin = new THREE.Box3().setFromObject(arinScene);
    const hArin = boxArin.max.y - boxArin.min.y || 1.76;
    const targetHumanHeight = 1.76;
    const scaleFactor = targetHumanHeight / hArin;
    arinScene.scale.multiplyScalar(scaleFactor);
    arinScene.updateMatrixWorld(true);
    const boxArinAfter = new THREE.Box3().setFromObject(arinScene);
    arinScene.position.y -= boxArinAfter.min.y;

    // Cleanly remove old beard and fedora on base template before retargeting
    arinScene.traverse((obj) => {
      if (obj.name.includes('Headwear') || obj.name.includes('Beard')) {
        obj.visible = false;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
      }
    });

    // Scale & ground-align robotScene
    robotScene.updateMatrixWorld(true);
    const boxRobot = new THREE.Box3().setFromObject(robotScene);
    const hRobot = boxRobot.max.y - boxRobot.min.y || 2.0;
    robotScene.scale.multiplyScalar(2.02 / hRobot);
    robotScene.updateMatrixWorld(true);
    const boxRobotAfter = new THREE.Box3().setFromObject(robotScene);
    robotScene.position.y -= boxRobotAfter.min.y;

    robotScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.name.includes('Main') || m.color.r > 0.6) {
              m.color.set('#313b44');
              m.roughness = 0.45;
              m.metalness = 0.68;
            } else {
              m.color.set('#181f26');
              m.roughness = 0.55;
              m.metalness = 0.65;
            }
          }
        }
      }
    });

    const retarget = buildMixamoRetargetData(arinScene, animsGltf ? animsGltf.scene : null);

    const rawMap = new Map<string, THREE.AnimationClip>();
    if (animsGltf) {
      for (const c of animsGltf.animations) {
        rawMap.set(c.name, adaptMixamoClipToHuman(c, c.name, retarget, true));
      }
    }

    const rawProc = buildProceduralMixamoClips();
    const proc: Record<string, THREE.AnimationClip> = {};
    for (const [k, v] of Object.entries(rawProc)) {
      proc[k] = arinLoaded ? adaptMixamoClipToHuman(v, k, retarget, false) : v;
    }
    const idleClip = rawMap.get('idle') ?? proc.crouch;
    const walkClip = rawMap.get('walk') ?? idleClip;
    const runClip = rawMap.get('run') ?? walkClip;

    const arinClips: Record<ArinAnimState, THREE.AnimationClip> = {
      idle: idleClip,
      walk: walkClip,
      run: runClip,
      sprint: runClip,
      jump: proc.jump,
      fall: proc.fall,
      land: proc.land,
      crouch: proc.crouch,
      crawl: proc.crawl,
      turn: walkClip,
      climb: proc.climb,
      openDoor: proc.openDoor,
      interact: proc.interact,
      push: proc.push,
      pull: proc.pull,
      death: proc.death,
    };

    const robotClips: Record<string, THREE.AnimationClip> = {};
    if (robotGltf) {
      for (const c of robotGltf.animations) {
        robotClips[c.name] = c;
      }
    }

    return {
      arinScene,
      arinClips,
      robotScene,
      robotClips,
      arinLoaded,
      robotLoaded,
    };
  })();

  return cachedPromise;
}

export function cloneSkinnedObject(source: THREE.Object3D): THREE.Group {
  return SkeletonUtils.clone(source) as THREE.Group;
}
