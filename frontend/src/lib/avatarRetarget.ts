import * as THREE from "three";

// Konstanta tinggi referensi dari model standar brunette.glb (TalkingHead)
export const REFERENCE_HIPS_HEIGHT_M = 1.037;
export const REFERENCE_EYE_HEIGHT_M = 1.634;
export const REFERENCE_HEAD_HEIGHT_M = 1.557;

const MIXAMO_BONES = [
  "Hips",
  "Spine",
  "Spine1",
  "Spine2",
  "Neck",
  "Head",
  "LeftShoulder",
  "LeftArm",
  "LeftForeArm",
  "LeftHand",
  "RightShoulder",
  "RightArm",
  "RightForeArm",
  "RightHand",
  "LeftUpLeg",
  "LeftLeg",
  "LeftFoot",
  "LeftToeBase",
  "RightUpLeg",
  "RightLeg",
  "RightFoot",
  "RightToeBase",
  "LeftHandThumb1",
  "LeftHandThumb2",
  "LeftHandThumb3",
  "LeftHandIndex1",
  "LeftHandIndex2",
  "LeftHandIndex3",
  "LeftHandMiddle1",
  "LeftHandMiddle2",
  "LeftHandMiddle3",
  "LeftHandRing1",
  "LeftHandRing2",
  "LeftHandRing3",
  "LeftHandPinky1",
  "LeftHandPinky2",
  "LeftHandPinky3",
  "RightHandThumb1",
  "RightHandThumb2",
  "RightHandThumb3",
  "RightHandIndex1",
  "RightHandIndex2",
  "RightHandIndex3",
  "RightHandMiddle1",
  "RightHandMiddle2",
  "RightHandMiddle3",
  "RightHandRing1",
  "RightHandRing2",
  "RightHandRing3",
  "RightHandPinky1",
  "RightHandPinky2",
  "RightHandPinky3",
] as const;

const MIXAMO_BONE_SET: ReadonlySet<string> = new Set(MIXAMO_BONES);

export interface BoneTransformDelta {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

export interface AvatarRetargetConfig {
  bones?: Record<string, BoneTransformDelta>;
  scaleToEyesLevel?: number;
  scaleToHipsLevel?: number;
  origin?: { x?: number; y?: number; z?: number };
}

export interface AvatarModelProfile {
  id: string;
  retarget?: AvatarRetargetConfig;
  baselineHeadPitch: number;
  baselineEyeBlink: number;
}

const DEFAULT_PROFILE: AvatarModelProfile = {
  id: "default",
  baselineHeadPitch: 0,
  baselineEyeBlink: 0,
};

/**
 * Profil kalibrasi AvatarSDK (`avatarsdk.glb`) untuk SimApoteker:
 * - Retarget bahu (`LeftShoulder`/`RightShoulder` +-0.3 rad) mengikuti konfigurasi TalkingHead
 *   agar pose & gestur lengan standar Mixamo (`avatarGestures.ts`) sejajar tanpa bahu tertarik.
 *   (Catatan: rotasi leher TalkingHead tidak diterapkan karena SimApoteker menganimasikan
 *   tulang punggung/leher/kepala secara relatif terhadap rest pose asli GLB yang sudah datar.)
 * - Skala otomatis ke tinggi mata referensi (1.634m) agar framing setara `brunette.glb`.
 * - Baseline kelopak mata (0.05) agar tatapan rileks & natural.
 */
const AVATARSDK_PROFILE: AvatarModelProfile = {
  id: "avatarsdk",
  retarget: {
    bones: {
      LeftShoulder: { rz: -0.3 },
      RightShoulder: { rz: 0.3 },
    },
    scaleToEyesLevel: 1.0,
  },
  baselineHeadPitch: 0,
  baselineEyeBlink: 0.05,
};

export function getAvatarModelProfile(modelUrl?: string | null): AvatarModelProfile {
  const normalized = (modelUrl ?? "").toLowerCase();
  if (normalized.includes("avatarsdk")) {
    return AVATARSDK_PROFILE;
  }
  return DEFAULT_PROFILE;
}

function isMixamoSkeleton(skeleton: THREE.Skeleton): boolean {
  const boneNames = new Set(skeleton.bones.map((b) => b.name));
  return MIXAMO_BONES.every((name) => boneNames.has(name));
}

function findMixamoSkeletons(root: THREE.Object3D): THREE.Skeleton[] {
  const skeletons = new Set<THREE.Skeleton>();
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton && isMixamoSkeleton(obj.skeleton)) {
      skeletons.add(obj.skeleton);
    }
  });
  return Array.from(skeletons);
}

function rebindSkeleton(skeleton: THREE.Skeleton, root: THREE.Object3D): void {
  const originalScale = root.scale.clone();
  root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);
  for (const bone of skeleton.bones) {
    bone.updateMatrixWorld(true);
  }

  const oldBoneWorldMatrices = skeleton.bones.map((b) => b.matrixWorld.clone());
  const identityElements = new THREE.Matrix4().elements;
  const skinMatrices = skeleton.bones.map((_, idx) =>
    new THREE.Matrix4().multiplyMatrices(oldBoneWorldMatrices[idx], skeleton.boneInverses[idx]),
  );
  const changedBoneSet = new Set<number>();
  for (let idx = 0; idx < skinMatrices.length; idx++) {
    const els = skinMatrices[idx].elements;
    for (let k = 0; k < 16; k++) {
      if (Math.abs(els[k] - identityElements[k]) > 1e-5) {
        changedBoneSet.add(idx);
        break;
      }
    }
  }

  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton === skeleton) {
      meshes.push(obj);
    }
  });

  const vertex = new THREE.Vector3();
  const tempVertex = new THREE.Vector3();
  const skinnedWorld = new THREE.Vector3();

  for (const mesh of meshes) {
    const posAttr = mesh.geometry.attributes.position;
    const skinIndex = mesh.geometry.attributes.skinIndex;
    const skinWeight = mesh.geometry.attributes.skinWeight;
    if (!posAttr || !skinIndex || !skinWeight) continue;

    let meshModified = false;
    for (let i = 0; i < posAttr.count; i++) {
      const b0 = skinIndex.getX(i);
      const b1 = skinIndex.getY(i);
      const b2 = skinIndex.getZ(i);
      const b3 = skinIndex.getW(i);

      const w0 = skinWeight.getX(i);
      const w1 = skinWeight.getY(i);
      const w2 = skinWeight.getZ(i);
      const w3 = skinWeight.getW(i);

      const affected =
        (w0 !== 0 && changedBoneSet.has(b0)) ||
        (w1 !== 0 && changedBoneSet.has(b1)) ||
        (w2 !== 0 && changedBoneSet.has(b2)) ||
        (w3 !== 0 && changedBoneSet.has(b3));
      if (!affected) continue;

      meshModified = true;
      vertex.fromBufferAttribute(posAttr, i);
      skinnedWorld.set(0, 0, 0);

      if (w0) {
        tempVertex.copy(vertex).applyMatrix4(skinMatrices[b0]).multiplyScalar(w0);
        skinnedWorld.add(tempVertex);
      }
      if (w1) {
        tempVertex.copy(vertex).applyMatrix4(skinMatrices[b1]).multiplyScalar(w1);
        skinnedWorld.add(tempVertex);
      }
      if (w2) {
        tempVertex.copy(vertex).applyMatrix4(skinMatrices[b2]).multiplyScalar(w2);
        skinnedWorld.add(tempVertex);
      }
      if (w3) {
        tempVertex.copy(vertex).applyMatrix4(skinMatrices[b3]).multiplyScalar(w3);
        skinnedWorld.add(tempVertex);
      }

      posAttr.setXYZ(i, skinnedWorld.x, skinnedWorld.y, skinnedWorld.z);
    }

    if (!meshModified) continue;

    posAttr.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    if (mesh.geometry.attributes.tangent) {
      mesh.geometry.computeTangents();
    }
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  }

  skeleton.boneInverses = skeleton.bones.map((b) => new THREE.Matrix4().copy(b.matrixWorld).invert());
  skeleton.pose();

  root.scale.copy(originalScale);
  root.updateMatrixWorld(true);
}

function transformBonePreservingChildren(
  boneName: string,
  skeleton: THREE.Skeleton,
  delta: BoneTransformDelta,
): void {
  const bone = skeleton.bones.find((b) => b.name === boneName);
  if (!bone) return;

  const savedWorldTransforms: Array<{ bone: THREE.Object3D; matrixWorld: THREE.Matrix4 }> = [];
  const saveWorld = (node: THREE.Object3D): void => {
    node.updateWorldMatrix(true, false);
    savedWorldTransforms.push({ bone: node, matrixWorld: node.matrixWorld.clone() });
    for (const child of node.children) {
      if (MIXAMO_BONE_SET.has(child.name)) {
        saveWorld(child);
      }
    }
  };
  saveWorld(bone);

  if (delta.x) bone.position.x += delta.x;
  if (delta.y) bone.position.y += delta.y;
  if (delta.z) bone.position.z += delta.z;

  if (delta.rx) bone.rotation.x += delta.rx;
  if (delta.ry) bone.rotation.y += delta.ry;
  if (delta.rz) bone.rotation.z += delta.rz;

  bone.updateMatrixWorld(true);

  const parentWorldInverse = new THREE.Matrix4();
  const localMatrix = new THREE.Matrix4();

  for (const { bone: desc, matrixWorld } of savedWorldTransforms) {
    if (desc === bone) continue;

    if (desc.parent) {
      desc.parent.updateWorldMatrix(true, false);
      parentWorldInverse.copy(desc.parent.matrixWorld).invert();
    } else {
      parentWorldInverse.identity();
    }

    localMatrix.multiplyMatrices(parentWorldInverse, matrixWorld);
    localMatrix.decompose(desc.position, desc.quaternion, desc.scale);
    desc.updateMatrixWorld(true);
  }
}

function scaleRootToBoneHeight(
  root: THREE.Object3D,
  boneName: string,
  targetHeight: number,
): void {
  root.updateWorldMatrix(true, true);

  let targetBone: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!targetBone && (obj instanceof THREE.Bone || obj.type === "Bone") && obj.name === boneName) {
      targetBone = obj;
    }
  });
  if (!targetBone) return;

  const boneWorldPos = new THREE.Vector3();
  (targetBone as THREE.Object3D).getWorldPosition(boneWorldPos);
  const currentHeight = boneWorldPos.y;
  if (currentHeight <= 0) return;

  const scaleFactor = targetHeight / currentHeight;
  root.scale.multiplyScalar(scaleFactor);
  root.updateMatrixWorld(true);
}

/**
 * Menerapkan retargeting rig TalkingHead secara idempoten pada scene GLB yang dimuat `useGLTF`.
 * Aman dipanggil berulang (React StrictMode / remount dari cache `useGLTF`) karena
 * penanda `userData.__avatarRetargetApplied` mencegah mutasi ganda.
 */
export function applyAvatarRetargetOnce(
  scene: THREE.Object3D,
  profile: AvatarModelProfile,
): void {
  const retarget = profile.retarget;
  if (!retarget) return;

  if (scene.userData.__avatarRetargetApplied === profile.id) {
    return;
  }

  const targetRoot = scene.getObjectByName("Armature") ?? scene;
  const skeletons = findMixamoSkeletons(targetRoot);
  if (skeletons.length === 0) {
    scene.userData.__avatarRetargetApplied = profile.id;
    return;
  }

  for (const skeleton of skeletons) {
    skeleton.pose();

    const boneNameSet = new Set(skeleton.bones.map((b) => b.name));
    let didTransformBones = false;

    if (retarget.bones) {
      for (const [boneName, delta] of Object.entries(retarget.bones)) {
        if (!boneNameSet.has(boneName)) continue;
        transformBonePreservingChildren(boneName, skeleton, delta);
        didTransformBones = true;
      }
    }

    if (didTransformBones) {
      rebindSkeleton(skeleton, targetRoot);
    }

    if (retarget.scaleToEyesLevel !== undefined) {
      scaleRootToBoneHeight(
        targetRoot,
        "LeftEye",
        REFERENCE_EYE_HEIGHT_M * retarget.scaleToEyesLevel,
      );
    } else if (retarget.scaleToHipsLevel !== undefined) {
      scaleRootToBoneHeight(
        targetRoot,
        "Hips",
        REFERENCE_HIPS_HEIGHT_M * retarget.scaleToHipsLevel,
      );
    }

    if (retarget.origin) {
      targetRoot.position.x += retarget.origin.x ?? 0;
      targetRoot.position.y += retarget.origin.y ?? 0;
      targetRoot.position.z += retarget.origin.z ?? 0;
      targetRoot.updateMatrixWorld(true);
    }
  }

  scene.userData.__avatarRetargetApplied = profile.id;
}
