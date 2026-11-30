import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import {
  EXPRESSION_KEYS,
  MOUTH_EXPRESSION_KEY_SET,
  OCULUS_VISEMES,
  getActiveVisemeFromAlignment,
  getEmotionWeights,
  getVisemeJawAccent,
  type ElevenLabsAlignment,
  type PatientEmotion,
  type VisemeName,
} from "@/lib/avatarVisemes";
import {
  UPPER_BODY_GESTURE_BONES,
  applyUpperBodyGesture,
  type GestureBoneName,
  type GestureStateTracker,
} from "@/lib/avatarGestures";
import type { LipSyncAudioLike } from "@/hooks/usePatientAudio";

interface MorphMeshEntry {
  mesh: THREE.Mesh;
  dict: Record<string, number>;
}

interface SavedRotation {
  x: number;
  y: number;
  z: number;
}

interface AvatarRigCache {
  mouthMeshes: MorphMeshEntry[];
  teethMeshes: MorphMeshEntry[];
  expressionMeshes: MorphMeshEntry[];
  eyeMeshes: MorphMeshEntry[];
  headBone: THREE.Object3D | null;
  neckBone: THREE.Object3D | null;
  spineBone: THREE.Object3D | null;
  spine1Bone: THREE.Object3D | null;
  spine2Bone: THREE.Object3D | null;
  jawBone: THREE.Object3D | null;
  leftEyeBone: THREE.Object3D | null;
  rightEyeBone: THREE.Object3D | null;
  restHead: SavedRotation;
  restNeck: SavedRotation;
  restSpine: SavedRotation;
  restSpine1: SavedRotation;
  restSpine2: SavedRotation;
  restJaw: SavedRotation;
  restLeftEye: SavedRotation;
  restRightEye: SavedRotation;
  gestureBones: Partial<Record<GestureBoneName, THREE.Object3D>>;
}

interface BlinkState {
  nextBlinkAt: number;
  blinkStart: number;
  blinkDuration: number;
  pendingDoubleBlink: boolean;
}

interface GazeState {
  nextShiftAt: number;
  targetX: number;
  targetY: number;
  holdingContact: boolean;
}

interface HeadMotionState {
  nextShiftAt: number;
  targetYaw: number;
  targetPitch: number;
  targetRoll: number;
  nodStart: number;
  nodDuration: number;
  nodStrength: number;
}

interface MicroExpressionState {
  nextPulseAt: number;
  pulseStart: number;
  pulseDuration: number;
  browPulseStrength: number;
  squintPulseStrength: number;
}

export interface BrunetteAvatarModelProps {
  modelUrl: string;
  audioElement?: LipSyncAudioLike | null;
  alignment?: ElevenLabsAlignment | null;
  emotion: PatientEmotion;
  thinking?: boolean;
  onLoaded?: () => void;
}

const DEFAULT_MODEL_URL = "/models/brunette.glb";
const GESTURE_BONE_SET: ReadonlySet<string> = new Set(UPPER_BODY_GESTURE_BONES);

/**
 * Menormalkan nama tulang dari ekspor glTF/Sketchfab (mis. `Head_3`, `LeftArm_27`,
 * `mixamorigLeftForeArm`) menjadi nama standar rig Ready Player Me / Mixamo.
 */
function normalizeBoneName(rawName: string): string {
  return rawName
    .replace(/^mixamorig[:_]?/i, "")
    .replace(/_\d+$/, "");
}

function pseudoRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function createEmptyRig(): AvatarRigCache {
  const zero = { x: 0, y: 0, z: 0 };
  return {
    mouthMeshes: [],
    teethMeshes: [],
    expressionMeshes: [],
    eyeMeshes: [],
    headBone: null,
    neckBone: null,
    spineBone: null,
    spine1Bone: null,
    spine2Bone: null,
    jawBone: null,
    leftEyeBone: null,
    rightEyeBone: null,
    restHead: { ...zero },
    restNeck: { ...zero },
    restSpine: { ...zero },
    restSpine1: { ...zero },
    restSpine2: { ...zero },
    restJaw: { ...zero },
    restLeftEye: { ...zero },
    restRightEye: { ...zero },
    gestureBones: {},
  };
}

function dampInfluence(
  influences: number[],
  idx: number,
  target: number,
  lambda: number,
  delta: number,
): void {
  influences[idx] = THREE.MathUtils.damp(influences[idx] ?? 0, target, lambda, delta);
}

function getEmotionHeadOffset(emotion: PatientEmotion): {
  pitch: number;
  yaw: number;
  roll: number;
} {
  switch (emotion) {
    case "pain":
      return { pitch: 0.085, yaw: 0.02, roll: -0.045 };
    case "anxious":
      return { pitch: -0.028, yaw: 0.03, roll: 0.03 };
    case "confused":
      return { pitch: -0.02, yaw: 0.035, roll: 0.095 };
    case "relieved":
      return { pitch: 0.02, yaw: 0, roll: 0.028 };
    case "sad":
      return { pitch: 0.115, yaw: -0.03, roll: -0.05 };
    case "angry":
      return { pitch: 0.048, yaw: 0, roll: -0.015 };
    case "surprised":
      return { pitch: -0.075, yaw: 0, roll: 0.02 };
    case "skeptical":
      return { pitch: -0.022, yaw: -0.065, roll: 0.095 };
    case "disgust":
      return { pitch: -0.035, yaw: -0.09, roll: -0.055 };
    case "neutral":
    default:
      return { pitch: 0, yaw: 0, roll: 0 };
  }
}

function applyAvatarFrame(params: {
  rig: AvatarRigCache;
  blink: BlinkState;
  gaze: GazeState;
  headMotion: HeadMotionState;
  microExpr: MicroExpressionState;
  gestureTracker: GestureStateTracker;
  elapsed: number;
  delta: number;
  isPlaying: boolean;
  isThinking: boolean;
  activeViseme: VisemeName | null;
  emotion: PatientEmotion;
}): void {
  const {
    rig,
    blink,
    gaze,
    headMotion,
    microExpr,
    gestureTracker,
    elapsed,
    delta,
    isPlaying,
    isThinking,
    activeViseme,
    emotion,
  } = params;

  const isArticulating = Boolean(isPlaying && activeViseme && activeViseme !== "viseme_sil");

  // ---------------------------------------------------------------------------
  // 1. Lip-sync 15 Oculus viseme + aksen bukaan rahang (Wolf3D_Head + Wolf3D_Teeth)
  // ---------------------------------------------------------------------------
  const vowelJawAccent = isArticulating ? getVisemeJawAccent(activeViseme) : 0;

  for (const entry of rig.mouthMeshes) {
    const influences = entry.mesh.morphTargetInfluences;
    if (!influences) continue;

    for (const v of OCULUS_VISEMES) {
      const idx = entry.dict[v];
      if (idx === undefined) continue;

      let target = 0;
      if (isPlaying && activeViseme) {
        if (v === activeViseme) {
          target = v === "viseme_sil" ? 0.1 : 0.92;
        }
      } else if (v === "viseme_sil") {
        target = 0.06;
      }

      dampInfluence(influences, idx, target, 20, delta);
    }
  }

  // Ikut gerakkan jawOpen pada mesh gigi (Wolf3D_Teeth / AvatarTeethLower) agar sinkron saat vokal lebar
  const emotionJaw = emotion === "surprised" && !isArticulating ? 0.34 : 0;
  for (const entry of rig.teethMeshes) {
    const influences = entry.mesh.morphTargetInfluences;
    if (!influences) continue;
    const jawIdx = entry.dict["jawOpen"];
    if (jawIdx !== undefined) {
      dampInfluence(influences, jawIdx, Math.max(vowelJawAccent, emotionJaw), 18, delta);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Ekspresi emosi + mikro-ekspresi hidup (alis bicara, napas emosi, berpikir)
  // ---------------------------------------------------------------------------
  if (microExpr.pulseStart < 0 && elapsed >= microExpr.nextPulseAt) {
    const r1 = pseudoRand(elapsed * 3.7);
    const r2 = pseudoRand(elapsed * 7.1 + 1.4);
    microExpr.pulseStart = elapsed;
    microExpr.pulseDuration = isPlaying ? 0.45 + r1 * 0.45 : 0.9 + r1 * 0.9;
    microExpr.nextPulseAt = elapsed + (isPlaying ? 0.9 + r2 * 1.4 : 2.6 + r2 * 3.4);
    microExpr.browPulseStrength = isPlaying ? 0.16 + r1 * 0.18 : 0.08 + r1 * 0.1;
    microExpr.squintPulseStrength = 0.06 + r2 * 0.1;
  }

  let microBrowPulse = 0;
  let microSquintPulse = 0;
  if (microExpr.pulseStart >= 0) {
    const p = (elapsed - microExpr.pulseStart) / microExpr.pulseDuration;
    if (p >= 1) {
      microExpr.pulseStart = -1;
    } else {
      const env = Math.sin(p * Math.PI);
      microBrowPulse = env * microExpr.browPulseStrength;
      microSquintPulse = env * microExpr.squintPulseStrength;
    }
  }

  // Modulasi organik +-10% agar ekspresi terasa hidup, tidak statis beku
  const emotionAliveScale = 0.94 + Math.sin(elapsed * 1.35) * 0.08;
  const emotionWeights = getEmotionWeights(emotion);

  // Terapkan ekspresi ke semua mesh ekspresi (Wolf3D_Head, AvatarHead, AvatarEyelashes, dll.)
  for (const entry of rig.expressionMeshes) {
    const influences = entry.mesh.morphTargetInfluences;
    if (!influences) continue;
    const dict = entry.dict;

    for (const key of EXPRESSION_KEYS) {
      const idx = dict[key];
      if (idx === undefined) continue;

      let target = (emotionWeights[key] ?? 0) * emotionAliveScale;

      if (key === "browInnerUp" || key === "browOuterUpLeft" || key === "browOuterUpRight") {
        if (emotion !== "angry") {
          target += microBrowPulse;
        }
        if (isThinking && key === "browInnerUp") {
          target += 0.22;
        }
      }
      if ((key === "eyeSquintLeft" || key === "eyeSquintRight") && emotion !== "surprised") {
        target += microSquintPulse;
      }
      if (isThinking && key === "mouthPucker" && !isArticulating) {
        target += 0.14;
      }

      if (isArticulating && MOUTH_EXPRESSION_KEY_SET.has(key)) {
        if (key === "jawOpen") {
          target = Math.max(target * 0.35, vowelJawAccent);
        } else {
          target *= 0.42;
        }
      }

      const clampedTarget = THREE.MathUtils.clamp(target, 0, 1);
      dampInfluence(influences, idx, clampedTarget, key === "jawOpen" ? 18 : 8.5, delta);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Kedipan mata alami (termasuk sesekali double-blink) + Saccadic Eye Gaze
  // ---------------------------------------------------------------------------
  if (blink.blinkStart < 0 && elapsed >= blink.nextBlinkAt) {
    const r1 = pseudoRand(elapsed * 13.7);
    const r2 = pseudoRand(elapsed * 19.3 + 2.1);
    blink.blinkStart = elapsed;
    blink.blinkDuration = 0.13 + r1 * 0.05;
    if (blink.pendingDoubleBlink) {
      blink.pendingDoubleBlink = false;
      blink.nextBlinkAt = elapsed + 2.4 + r2 * 2.8;
    } else if (r2 > 0.82) {
      // ~18% peluang kedip ganda cepat seperti manusia alami
      blink.pendingDoubleBlink = true;
      blink.nextBlinkAt = elapsed + 0.24 + r1 * 0.08;
    } else {
      blink.nextBlinkAt = elapsed + 2.3 + r2 * 2.9;
    }
  }

  let blinkAmount = 0;
  if (blink.blinkStart >= 0) {
    const progress = (elapsed - blink.blinkStart) / blink.blinkDuration;
    if (progress >= 1) {
      blink.blinkStart = -1;
      blinkAmount = 0;
    } else {
      blinkAmount = Math.sin(progress * Math.PI);
    }
  }

  // Saccadic eye gaze: fiksasi kontak mata lalu lirikan cepat natural
  if (elapsed >= gaze.nextShiftAt) {
    const r1 = pseudoRand(elapsed * 5.3);
    const r2 = pseudoRand(elapsed * 8.9 + 0.7);
    const r3 = pseudoRand(elapsed * 11.3 + 3.1);

    if (isThinking) {
      // Saat berpikir, lirik sedikit ke samping-atas seperti sedang mengingat
      gaze.holdingContact = false;
      gaze.targetX = (r1 > 0.5 ? 1 : -1) * (0.28 + r2 * 0.22);
      gaze.targetY = 0.18 + r3 * 0.16;
      gaze.nextShiftAt = elapsed + 0.9 + r1 * 0.9;
    } else if (!gaze.holdingContact || r1 < 0.65) {
      // Kembali fokus kontak mata dengan apoteker
      gaze.holdingContact = true;
      gaze.targetX = (r2 - 0.5) * 0.08;
      gaze.targetY = (r3 - 0.5) * 0.06;
      gaze.nextShiftAt = elapsed + (isPlaying ? 1.8 + r1 * 2.2 : 2.2 + r1 * 2.6);
    } else {
      // Lirik sebentar menyamping/bawah secara alami
      gaze.holdingContact = false;
      gaze.targetX = (r2 - 0.5) * 0.62;
      gaze.targetY = (r3 - 0.55) * 0.36;
      gaze.nextShiftAt = elapsed + 0.65 + r1 * 0.95;
    }
  }

  const emotionGazeYOffset =
    emotion === "sad" ? -0.22 : emotion === "pain" ? -0.14 : emotion === "anxious" ? 0.05 : 0;
  const finalGazeX = THREE.MathUtils.clamp(gaze.targetX, -0.55, 0.55);
  const finalGazeY = THREE.MathUtils.clamp(gaze.targetY + emotionGazeYOffset, -0.45, 0.45);

  const lookRight = Math.max(0, finalGazeX);
  const lookLeft = Math.max(0, -finalGazeX);
  const lookUp = Math.max(0, finalGazeY);
  const lookDown = Math.max(0, -finalGazeY);

  for (const entry of rig.eyeMeshes) {
    const influences = entry.mesh.morphTargetInfluences;
    if (!influences) continue;
    const dict = entry.dict;

    const blinkLeftIdx = dict["eyeBlinkLeft"];
    const blinkRightIdx = dict["eyeBlinkRight"];
    if (blinkLeftIdx !== undefined || blinkRightIdx !== undefined) {
      if (blinkLeftIdx !== undefined) {
        dampInfluence(influences, blinkLeftIdx, blinkAmount, 30, delta);
      }
      if (blinkRightIdx !== undefined) {
        dampInfluence(influences, blinkRightIdx, blinkAmount, 30, delta);
      }
    } else if (dict["eyesClosed"] !== undefined) {
      dampInfluence(influences, dict["eyesClosed"], blinkAmount, 30, delta);
    }

    // Kecepatan damp tinggi (~20) mensimulasikan saccade mata manusia yang responsif
    const gazeMap: Array<[string, number]> = [
      ["eyeLookInLeft", lookRight],
      ["eyeLookOutRight", lookRight],
      ["eyeLookOutLeft", lookLeft],
      ["eyeLookInRight", lookLeft],
      ["eyeLookUpLeft", lookUp],
      ["eyeLookUpRight", lookUp],
      ["eyeLookDownLeft", lookDown],
      ["eyeLookDownRight", lookDown],
    ];

    for (const [key, target] of gazeMap) {
      const idx = dict[key];
      if (idx !== undefined) {
        dampInfluence(influences, idx, target, 20, delta);
      }
    }
  }

  // Fallback arah pandang mata berbasis tulang LeftEye/RightEye bila model tidak punya morph target mata
  if (rig.eyeMeshes.length === 0) {
    const eyeYaw = finalGazeX * 0.24;
    const eyePitch = -finalGazeY * 0.18;
    if (rig.leftEyeBone) {
      rig.leftEyeBone.rotation.y = THREE.MathUtils.damp(
        rig.leftEyeBone.rotation.y,
        rig.restLeftEye.y + eyeYaw,
        18,
        delta,
      );
      rig.leftEyeBone.rotation.x = THREE.MathUtils.damp(
        rig.leftEyeBone.rotation.x,
        rig.restLeftEye.x + eyePitch,
        18,
        delta,
      );
    }
    if (rig.rightEyeBone) {
      rig.rightEyeBone.rotation.y = THREE.MathUtils.damp(
        rig.rightEyeBone.rotation.y,
        rig.restRightEye.y + eyeYaw,
        18,
        delta,
      );
      rig.rightEyeBone.rotation.x = THREE.MathUtils.damp(
        rig.rightEyeBone.rotation.x,
        rig.restRightEye.x + eyePitch,
        18,
        delta,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Gerakan kepala, anggukan alami, leher & pernapasan tulang belakang (non-kaku)
  // ---------------------------------------------------------------------------
  if (elapsed >= headMotion.nextShiftAt) {
    const r1 = pseudoRand(elapsed * 4.1);
    const r2 = pseudoRand(elapsed * 6.7 + 1.9);
    const r3 = pseudoRand(elapsed * 9.3 + 4.2);

    if (isThinking) {
      headMotion.targetYaw = (r1 > 0.5 ? 1 : -1) * (0.08 + r2 * 0.06);
      headMotion.targetPitch = -0.04 - r3 * 0.03;
      headMotion.targetRoll = (r1 > 0.5 ? 1 : -1) * 0.065;
      headMotion.nextShiftAt = elapsed + 1.4 + r2 * 1.2;
    } else {
      const ampYaw = isPlaying ? 0.14 : 0.11;
      const ampPitch = isPlaying ? 0.075 : 0.05;
      const ampRoll = isPlaying ? 0.07 : 0.055;
      headMotion.targetYaw = (r1 - 0.5) * 2 * ampYaw;
      headMotion.targetPitch = (r2 - 0.5) * 2 * ampPitch;
      headMotion.targetRoll = (r3 - 0.5) * 2 * ampRoll;
      headMotion.nextShiftAt = elapsed + (isPlaying ? 1.1 + r1 * 1.3 : 2.0 + r1 * 2.4);

      // Sesekali lakukan anggukan halus saat mendengarkan atau menekankan kalimat
      if (r2 > (isPlaying ? 0.45 : 0.62) && headMotion.nodStart < 0) {
        headMotion.nodStart = elapsed;
        headMotion.nodDuration = 0.45 + r3 * 0.25;
        headMotion.nodStrength = isPlaying ? 0.065 + r1 * 0.045 : 0.045 + r1 * 0.03;
      }
    }
  }

  let nodPitch = 0;
  if (headMotion.nodStart >= 0) {
    const p = (elapsed - headMotion.nodStart) / headMotion.nodDuration;
    if (p >= 1) {
      headMotion.nodStart = -1;
    } else {
      nodPitch = Math.sin(p * Math.PI) * headMotion.nodStrength;
    }
  }

  const headOffset = getEmotionHeadOffset(emotion);
  // Kepala sedikit mengikuti arah lirikan mata (eye-head coupling alami)
  const eyeFollowYaw = finalGazeX * 0.12;
  const eyeFollowPitch = -finalGazeY * 0.08;

  const speechHeadBob = isArticulating
    ? Math.sin(elapsed * 3.1) * 0.025 + Math.cos(elapsed * 1.9) * 0.015
    : 0;
  const speechHeadSway = isArticulating ? Math.sin(elapsed * 1.65) * 0.032 : 0;

  const targetHeadYaw =
    headMotion.targetYaw + headOffset.yaw + eyeFollowYaw + speechHeadSway;
  const targetHeadPitch =
    headMotion.targetPitch + headOffset.pitch + eyeFollowPitch + nodPitch + speechHeadBob;
  const targetHeadRoll =
    headMotion.targetRoll + headOffset.roll + Math.sin(elapsed * 0.45) * 0.018;

  if (rig.headBone) {
    rig.headBone.rotation.y = THREE.MathUtils.damp(
      rig.headBone.rotation.y,
      rig.restHead.y + targetHeadYaw,
      4.5,
      delta,
    );
    rig.headBone.rotation.x = THREE.MathUtils.damp(
      rig.headBone.rotation.x,
      rig.restHead.x + targetHeadPitch,
      5.0,
      delta,
    );
    rig.headBone.rotation.z = THREE.MathUtils.damp(
      rig.headBone.rotation.z,
      rig.restHead.z + targetHeadRoll,
      4.2,
      delta,
    );
  }

  if (rig.neckBone) {
    rig.neckBone.rotation.y = THREE.MathUtils.damp(
      rig.neckBone.rotation.y,
      rig.restNeck.y + targetHeadYaw * 0.45,
      3.8,
      delta,
    );
    rig.neckBone.rotation.x = THREE.MathUtils.damp(
      rig.neckBone.rotation.x,
      rig.restNeck.x + targetHeadPitch * 0.4,
      4.0,
      delta,
    );
    rig.neckBone.rotation.z = THREE.MathUtils.damp(
      rig.neckBone.rotation.z,
      rig.restNeck.z + targetHeadRoll * 0.35,
      3.8,
      delta,
    );
  }

  // Pernapasan & pergeseran beban tubuh lembut pada Spine -> Spine1 -> Spine2
  const breathSpeed = emotion === "anxious" || emotion === "angry" ? 1.55 : 1.1;
  const breathWave = Math.sin(elapsed * breathSpeed);
  const weightSwayZ = Math.sin(elapsed * 0.38) * 0.024;
  const weightTurnY = Math.sin(elapsed * 0.29 + 0.8) * 0.028;
  const torsoEmotionLean =
    emotion === "pain"
      ? 0.05
      : emotion === "sad"
        ? 0.04
        : emotion === "angry"
          ? 0.025
          : emotion === "surprised"
            ? -0.03
            : 0;

  if (rig.spineBone) {
    rig.spineBone.rotation.z = THREE.MathUtils.damp(
      rig.spineBone.rotation.z,
      rig.restSpine.z + weightSwayZ,
      2.2,
      delta,
    );
    rig.spineBone.rotation.y = THREE.MathUtils.damp(
      rig.spineBone.rotation.y,
      rig.restSpine.y + weightTurnY,
      2.2,
      delta,
    );
  }

  if (rig.spine1Bone) {
    rig.spine1Bone.rotation.x = THREE.MathUtils.damp(
      rig.spine1Bone.rotation.x,
      rig.restSpine1.x + breathWave * 0.012 + torsoEmotionLean * 0.45,
      2.8,
      delta,
    );
    rig.spine1Bone.rotation.z = THREE.MathUtils.damp(
      rig.spine1Bone.rotation.z,
      rig.restSpine1.z - weightSwayZ * 0.4,
      2.4,
      delta,
    );
  }

  if (rig.spine2Bone) {
    rig.spine2Bone.rotation.x = THREE.MathUtils.damp(
      rig.spine2Bone.rotation.x,
      rig.restSpine2.x + breathWave * 0.02 + torsoEmotionLean * 0.55,
      3.0,
      delta,
    );
    rig.spine2Bone.rotation.y = THREE.MathUtils.damp(
      rig.spine2Bone.rotation.y,
      rig.restSpine2.y + targetHeadYaw * 0.16,
      2.8,
      delta,
    );
  }

  if (rig.jawBone) {
    const targetJaw = isArticulating ? 0.04 : 0;
    rig.jawBone.rotation.x = THREE.MathUtils.damp(
      rig.jawBone.rotation.x,
      rig.restJaw.x + targetJaw,
      16,
      delta,
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Gestur lengan, tangan, dan jari yang selaras dengan emosi & percakapan
  // ---------------------------------------------------------------------------
  applyUpperBodyGesture({
    bones: rig.gestureBones,
    tracker: gestureTracker,
    emotion,
    isSpeaking: isPlaying,
    isThinking,
    elapsed,
    delta,
  });
}

export function BrunetteAvatarModel({
  modelUrl,
  audioElement = null,
  alignment = null,
  emotion,
  thinking = false,
  onLoaded,
}: BrunetteAvatarModelProps) {
  const { scene } = useGLTF(modelUrl);

  const groupRef = useRef<THREE.Group | null>(null);
  const rigRef = useRef<AvatarRigCache>(createEmptyRig());
  const charHintIdxRef = useRef<number>(0);
  const blinkStateRef = useRef<BlinkState>({
    nextBlinkAt: 1.8,
    blinkStart: -1,
    blinkDuration: 0.15,
    pendingDoubleBlink: false,
  });
  const gazeStateRef = useRef<GazeState>({
    nextShiftAt: 1.6,
    targetX: 0,
    targetY: 0,
    holdingContact: true,
  });
  const headMotionRef = useRef<HeadMotionState>({
    nextShiftAt: 1.2,
    targetYaw: 0,
    targetPitch: 0,
    targetRoll: 0,
    nodStart: -1,
    nodDuration: 0.5,
    nodStrength: 0.05,
  });
  const microExprRef = useRef<MicroExpressionState>({
    nextPulseAt: 1.4,
    pulseStart: -1,
    pulseDuration: 0.8,
    browPulseStrength: 0.12,
    squintPulseStrength: 0.08,
  });
  const gestureTrackerRef = useRef<GestureStateTracker>({
    lastEmotion: "neutral",
    emotionChangedAt: 0,
  });

  useEffect(() => {
    charHintIdxRef.current = 0;
  }, [alignment, audioElement]);

  useEffect(() => {
    const mouthEntries: MorphMeshEntry[] = [];
    const teethEntries: MorphMeshEntry[] = [];
    const expressionEntries: MorphMeshEntry[] = [];
    const eyeEntries: MorphMeshEntry[] = [];
    const allMorphEntries: MorphMeshEntry[] = [];
    const gestureBones: Partial<Record<GestureBoneName, THREE.Object3D>> = {};
    const restGestureQuats: Array<{ bone: THREE.Object3D; quat: THREE.Quaternion }> = [];
    let foundHeadBone: THREE.Object3D | null = null;
    let foundNeckBone: THREE.Object3D | null = null;
    let foundSpineBone: THREE.Object3D | null = null;
    let foundSpine1Bone: THREE.Object3D | null = null;
    let foundSpine2Bone: THREE.Object3D | null = null;
    let foundJawBone: THREE.Object3D | null = null;
    let foundLeftEyeBone: THREE.Object3D | null = null;
    let foundRightEyeBone: THREE.Object3D | null = null;

    scene.traverse((obj) => {
      if (obj instanceof THREE.Bone || obj.type === "Bone") {
        const normalized = normalizeBoneName(obj.name);
        const lower = normalized.toLowerCase();

        if (!foundHeadBone && lower === "head") {
          foundHeadBone = obj;
        } else if (!foundNeckBone && lower === "neck") {
          foundNeckBone = obj;
        } else if (!foundSpineBone && lower === "spine") {
          foundSpineBone = obj;
        } else if (!foundSpine1Bone && lower === "spine1") {
          foundSpine1Bone = obj;
        } else if (!foundSpine2Bone && lower === "spine2") {
          foundSpine2Bone = obj;
        } else if (!foundJawBone && (lower === "jaw" || lower.includes("jaw"))) {
          foundJawBone = obj;
        } else if (!foundLeftEyeBone && lower === "lefteye") {
          foundLeftEyeBone = obj;
        } else if (!foundRightEyeBone && lower === "righteye") {
          foundRightEyeBone = obj;
        }

        if (GESTURE_BONE_SET.has(normalized)) {
          const key = normalized as GestureBoneName;
          gestureBones[key] = obj;
          restGestureQuats.push({ bone: obj, quat: obj.quaternion.clone() });
        }
      }

      if (obj instanceof THREE.SkinnedMesh || obj instanceof THREE.Mesh) {
        obj.frustumCulled = false;
      }

      if (
        obj instanceof THREE.Mesh &&
        obj.morphTargetDictionary &&
        obj.morphTargetInfluences
      ) {
        const dict = obj.morphTargetDictionary;
        const entry: MorphMeshEntry = { mesh: obj, dict };
        allMorphEntries.push(entry);

        const isEyeballMesh = /^eye(left|right)|eyeball/i.test(obj.name);
        const isTeethMesh = /teeth/i.test(obj.name);
        const hasVisemes = dict["viseme_aa"] !== undefined || dict["viseme_PP"] !== undefined;
        const hasExpressions =
          dict["browInnerUp"] !== undefined ||
          dict["browDownLeft"] !== undefined ||
          dict["mouthSmileLeft"] !== undefined ||
          dict["cheekSquintLeft"] !== undefined;
        const hasEyeTargets =
          dict["eyeBlinkLeft"] !== undefined ||
          dict["eyesClosed"] !== undefined ||
          dict["eyeLookUpLeft"] !== undefined ||
          dict["eyeLookUpRight"] !== undefined;

        if (hasVisemes && !isEyeballMesh) {
          mouthEntries.push(entry);
        }
        if (isTeethMesh && dict["jawOpen"] !== undefined) {
          teethEntries.push(entry);
        }
        if (hasExpressions && !isEyeballMesh && !isTeethMesh) {
          expressionEntries.push(entry);
        }
        if (hasEyeTargets && !isTeethMesh) {
          eyeEntries.push(entry);
        }
      }
    });

    // Kalibrasi tinggi vertikal otomatis agar kepala semua avatar sejajar di 1.557m
    if (groupRef.current && foundHeadBone) {
      scene.updateMatrixWorld(true);
      const headWorldPos = new THREE.Vector3();
      (foundHeadBone as THREE.Object3D).getWorldPosition(headWorldPos);
      const currentGroupY = groupRef.current.position.y;
      const localHeadY = headWorldPos.y - currentGroupY;
      const yOffset = THREE.MathUtils.clamp(1.557 - localHeadY, -0.22, 0.22);
      groupRef.current.position.y = yOffset;
    }

    const saveRest = (bone: THREE.Object3D | null): SavedRotation =>
      bone
        ? { x: bone.rotation.x, y: bone.rotation.y, z: bone.rotation.z }
        : { x: 0, y: 0, z: 0 };

    const restHead = saveRest(foundHeadBone);
    const restNeck = saveRest(foundNeckBone);
    const restSpine = saveRest(foundSpineBone);
    const restSpine1 = saveRest(foundSpine1Bone);
    const restSpine2 = saveRest(foundSpine2Bone);
    const restJaw = saveRest(foundJawBone);
    const restLeftEye = saveRest(foundLeftEyeBone);
    const restRightEye = saveRest(foundRightEyeBone);

    rigRef.current = {
      mouthMeshes: mouthEntries,
      teethMeshes: teethEntries,
      expressionMeshes: expressionEntries,
      eyeMeshes: eyeEntries,
      headBone: foundHeadBone,
      neckBone: foundNeckBone,
      spineBone: foundSpineBone,
      spine1Bone: foundSpine1Bone,
      spine2Bone: foundSpine2Bone,
      jawBone: foundJawBone,
      leftEyeBone: foundLeftEyeBone,
      rightEyeBone: foundRightEyeBone,
      restHead,
      restNeck,
      restSpine,
      restSpine1,
      restSpine2,
      restJaw,
      restLeftEye,
      restRightEye,
      gestureBones,
    };

    onLoaded?.();

    return () => {
      for (const entry of allMorphEntries) {
        const influences = entry.mesh.morphTargetInfluences;
        if (!influences) continue;
        for (let i = 0; i < influences.length; i++) {
          influences[i] = 0;
        }
      }
      if (foundHeadBone) foundHeadBone.rotation.set(restHead.x, restHead.y, restHead.z);
      if (foundNeckBone) foundNeckBone.rotation.set(restNeck.x, restNeck.y, restNeck.z);
      if (foundSpineBone) foundSpineBone.rotation.set(restSpine.x, restSpine.y, restSpine.z);
      if (foundSpine1Bone) foundSpine1Bone.rotation.set(restSpine1.x, restSpine1.y, restSpine1.z);
      if (foundSpine2Bone) foundSpine2Bone.rotation.set(restSpine2.x, restSpine2.y, restSpine2.z);
      if (foundJawBone) foundJawBone.rotation.set(restJaw.x, restJaw.y, restJaw.z);
      if (foundLeftEyeBone) {
        foundLeftEyeBone.rotation.set(restLeftEye.x, restLeftEye.y, restLeftEye.z);
      }
      if (foundRightEyeBone) {
        foundRightEyeBone.rotation.set(restRightEye.x, restRightEye.y, restRightEye.z);
      }
      for (const item of restGestureQuats) {
        item.bone.quaternion.copy(item.quat);
      }
      rigRef.current = createEmptyRig();
    };
  }, [scene, onLoaded]);

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const elapsed = state.clock.elapsedTime;

    const isPlaying = Boolean(
      audioElement &&
        !audioElement.paused &&
        !audioElement.ended &&
        Number.isFinite(audioElement.currentTime) &&
        audioElement.currentTime >= 0,
    );

    const activeViseme: VisemeName | null = isPlaying
      ? getActiveVisemeFromAlignment(audioElement!.currentTime, alignment, charHintIdxRef)
      : null;

    applyAvatarFrame({
      rig: rigRef.current,
      blink: blinkStateRef.current,
      gaze: gazeStateRef.current,
      headMotion: headMotionRef.current,
      microExpr: microExprRef.current,
      gestureTracker: gestureTrackerRef.current,
      elapsed,
      delta,
      isPlaying,
      isThinking: thinking && !isPlaying,
      activeViseme,
      emotion,
    });
  });

  return (
    <group ref={groupRef}>
      <primitive object={scene} />
    </group>
  );
}

useGLTF.preload(DEFAULT_MODEL_URL);
