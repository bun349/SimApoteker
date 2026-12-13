import * as THREE from "three";
import type { PatientEmotion } from "@/lib/avatarVisemes";

interface EulerTriple {
  x: number;
  y: number;
  z: number;
}

type PoseDefinition = Record<string, EulerTriple>;

export const UPPER_BODY_GESTURE_BONES = [
  "LeftShoulder",
  "LeftArm",
  "LeftForeArm",
  "LeftHand",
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
  "RightShoulder",
  "RightArm",
  "RightForeArm",
  "RightHand",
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

export type GestureBoneName = (typeof UPPER_BODY_GESTURE_BONES)[number];

/** Jari-jari rileks alami untuk tangan kiri (dikalibrasi dari rig brunette.glb) */
const RELAXED_LEFT_FINGERS: PoseDefinition = {
  LeftHandThumb1: { x: 0.435, y: -0.044, z: 0.457 },
  LeftHandThumb2: { x: -0.028, y: 0.002, z: -0.246 },
  LeftHandThumb3: { x: -0.18, y: -0.02, z: 0.08 },
  LeftHandIndex1: { x: 0.218, y: 0.008, z: -0.081 },
  LeftHandIndex2: { x: 0.165, y: -0.001, z: -0.017 },
  LeftHandIndex3: { x: 0.14, y: -0.001, z: -0.017 },
  LeftHandMiddle1: { x: 0.235, y: -0.011, z: -0.065 },
  LeftHandMiddle2: { x: 0.182, y: -0.002, z: -0.019 },
  LeftHandMiddle3: { x: 0.16, y: -0.002, z: -0.019 },
  LeftHandRing1: { x: 0.316, y: -0.017, z: 0.008 },
  LeftHandRing2: { x: 0.253, y: -0.003, z: -0.026 },
  LeftHandRing3: { x: 0.22, y: -0.003, z: -0.026 },
  LeftHandPinky1: { x: 0.336, y: -0.062, z: 0.088 },
  LeftHandPinky2: { x: 0.276, y: -0.004, z: -0.028 },
  LeftHandPinky3: { x: 0.24, y: -0.004, z: -0.028 },
};

/** Jari-jari rileks alami untuk tangan kanan */
const RELAXED_RIGHT_FINGERS: PoseDefinition = {
  RightHandThumb1: { x: 0.44, y: 0.048, z: -0.549 },
  RightHandThumb2: { x: -0.056, y: -0.008, z: 0.274 },
  RightHandThumb3: { x: -0.2, y: 0.025, z: -0.08 },
  RightHandIndex1: { x: 0.169, y: -0.011, z: 0.105 },
  RightHandIndex2: { x: 0.134, y: 0.001, z: 0.011 },
  RightHandIndex3: { x: 0.12, y: 0.001, z: 0.011 },
  RightHandMiddle1: { x: 0.288, y: 0.014, z: 0.092 },
  RightHandMiddle2: { x: 0.248, y: 0.003, z: 0.02 },
  RightHandMiddle3: { x: 0.22, y: 0.003, z: 0.02 },
  RightHandRing1: { x: 0.369, y: 0.019, z: 0.006 },
  RightHandRing2: { x: 0.321, y: 0.004, z: 0.026 },
  RightHandRing3: { x: 0.28, y: 0.004, z: 0.026 },
  RightHandPinky1: { x: 0.468, y: 0.085, z: -0.03 },
  RightHandPinky2: { x: 0.427, y: 0.007, z: 0.034 },
  RightHandPinky3: { x: 0.18, y: 0.001, z: 0.012 },
};

/** Jari terbuka lembut untuk gestur berbicara / menjelaskan */
const OPEN_LEFT_FINGERS: PoseDefinition = {
  LeftHandThumb1: { x: 0.52, y: -0.22, z: 0.48 },
  LeftHandThumb2: { x: -0.08, y: -0.01, z: -0.14 },
  LeftHandThumb3: { x: 0, y: 0, z: 0 },
  LeftHandIndex1: { x: 0.06, y: -0.03, z: -0.08 },
  LeftHandIndex2: { x: 0.18, y: 0, z: -0.04 },
  LeftHandIndex3: { x: 0.08, y: 0, z: 0 },
  LeftHandMiddle1: { x: 0.09, y: -0.08, z: -0.06 },
  LeftHandMiddle2: { x: 0.2, y: 0.01, z: -0.05 },
  LeftHandMiddle3: { x: 0.08, y: 0, z: 0 },
  LeftHandRing1: { x: 0.14, y: -0.15, z: -0.08 },
  LeftHandRing2: { x: 0.22, y: 0.01, z: -0.05 },
  LeftHandRing3: { x: 0.09, y: 0, z: 0 },
  LeftHandPinky1: { x: 0.18, y: -0.22, z: -0.12 },
  LeftHandPinky2: { x: 0.16, y: 0.01, z: 0 },
  LeftHandPinky3: { x: 0.08, y: 0, z: 0 },
};

const OPEN_RIGHT_FINGERS: PoseDefinition = {
  RightHandThumb1: { x: 0.52, y: 0.22, z: -0.48 },
  RightHandThumb2: { x: -0.08, y: 0.01, z: 0.14 },
  RightHandThumb3: { x: 0, y: 0, z: 0 },
  RightHandIndex1: { x: 0.06, y: 0.03, z: 0.08 },
  RightHandIndex2: { x: 0.18, y: 0, z: 0.04 },
  RightHandIndex3: { x: 0.08, y: 0, z: 0 },
  RightHandMiddle1: { x: 0.09, y: 0.08, z: 0.06 },
  RightHandMiddle2: { x: 0.2, y: -0.01, z: 0.05 },
  RightHandMiddle3: { x: 0.08, y: 0, z: 0 },
  RightHandRing1: { x: 0.14, y: 0.15, z: 0.08 },
  RightHandRing2: { x: 0.22, y: -0.01, z: 0.05 },
  RightHandRing3: { x: 0.09, y: 0, z: 0 },
  RightHandPinky1: { x: 0.18, y: 0.22, z: 0.12 },
  RightHandPinky2: { x: 0.16, y: -0.01, z: 0 },
  RightHandPinky3: { x: 0.08, y: 0, z: 0 },
};

/** Jari mengepal lembut (untuk emosi kesal/frustrasi) */
const TENSE_LEFT_FINGERS: PoseDefinition = {
  LeftHandThumb1: { x: 0.65, y: 0.15, z: 0.42 },
  LeftHandThumb2: { x: 0.22, y: -0.18, z: -0.2 },
  LeftHandThumb3: { x: 0.15, y: 0, z: 0 },
  LeftHandIndex1: { x: 1.05, y: -0.06, z: -0.1 },
  LeftHandIndex2: { x: 1.35, y: -0.08, z: -0.08 },
  LeftHandIndex3: { x: 0.45, y: 0, z: 0 },
  LeftHandMiddle1: { x: 1.12, y: -0.06, z: -0.08 },
  LeftHandMiddle2: { x: 1.4, y: -0.08, z: -0.08 },
  LeftHandMiddle3: { x: 0.42, y: 0, z: 0 },
  LeftHandRing1: { x: 1.18, y: -0.08, z: -0.04 },
  LeftHandRing2: { x: 1.38, y: -0.08, z: -0.08 },
  LeftHandRing3: { x: 0.35, y: 0, z: 0 },
  LeftHandPinky1: { x: 1.2, y: -0.08, z: -0.02 },
  LeftHandPinky2: { x: 1.28, y: -0.05, z: -0.08 },
  LeftHandPinky3: { x: 0.42, y: 0, z: 0 },
};

const TENSE_RIGHT_FINGERS: PoseDefinition = {
  RightHandThumb1: { x: 0.65, y: -0.15, z: -0.42 },
  RightHandThumb2: { x: 0.22, y: 0.18, z: 0.2 },
  RightHandThumb3: { x: 0.15, y: 0, z: 0 },
  RightHandIndex1: { x: 1.05, y: 0.06, z: 0.1 },
  RightHandIndex2: { x: 1.35, y: 0.08, z: 0.08 },
  RightHandIndex3: { x: 0.45, y: 0, z: 0 },
  RightHandMiddle1: { x: 1.12, y: 0.06, z: 0.08 },
  RightHandMiddle2: { x: 1.4, y: 0.08, z: 0.08 },
  RightHandMiddle3: { x: 0.42, y: 0, z: 0 },
  RightHandRing1: { x: 1.18, y: 0.08, z: 0.04 },
  RightHandRing2: { x: 1.38, y: 0.08, z: 0.08 },
  RightHandRing3: { x: 0.35, y: 0, z: 0 },
  RightHandPinky1: { x: 1.2, y: 0.08, z: 0.02 },
  RightHandPinky2: { x: 1.28, y: 0.05, z: 0.08 },
  RightHandPinky3: { x: 0.42, y: 0, z: 0 },
};

const RELAXED_LEFT_ARM: PoseDefinition = {
  LeftShoulder: { x: 1.6, y: -0.14, z: -1.6 },
  LeftArm: { x: 1.29, y: 0.5, z: -0.08 },
  LeftForeArm: { x: 0.04, y: 0, z: 0.24 },
  LeftHand: { x: -0.14, y: -0.12, z: 0.08 },
  ...RELAXED_LEFT_FINGERS,
};

const RELAXED_RIGHT_ARM: PoseDefinition = {
  RightShoulder: { x: 1.6, y: 0.14, z: 1.6 },
  RightArm: { x: 1.29, y: -0.5, z: 0.08 },
  RightForeArm: { x: 0.04, y: 0, z: -0.24 },
  RightHand: { x: -0.14, y: 0.12, z: -0.08 },
  ...RELAXED_RIGHT_FINGERS,
};

const TALK_LEFT_ARM: PoseDefinition = {
  LeftShoulder: { x: 1.64, y: -0.02, z: -1.56 },
  LeftArm: { x: 1.08, y: 0.02, z: 0.42 },
  LeftForeArm: { x: 0.38, y: -0.06, z: 1.48 },
  LeftHand: { x: -0.14, y: -0.18, z: 0.06 },
  ...OPEN_LEFT_FINGERS,
};

const TALK_RIGHT_ARM: PoseDefinition = {
  RightShoulder: { x: 1.64, y: 0.02, z: 1.56 },
  RightArm: { x: 1.08, y: -0.02, z: -0.42 },
  RightForeArm: { x: 0.38, y: 0.06, z: -1.48 },
  RightHand: { x: -0.14, y: 0.18, z: -0.06 },
  ...OPEN_RIGHT_FINGERS,
};

const CHEST_GUARD_LEFT_ARM: PoseDefinition = {
  LeftShoulder: { x: 1.66, y: -0.04, z: -1.6 },
  LeftArm: { x: 0.86, y: 0.3, z: 0.8 },
  LeftForeArm: { x: 0.1, y: -0.06, z: 1.66 },
  LeftHand: { x: -0.32, y: -0.18, z: 0.04 },
  ...RELAXED_LEFT_FINGERS,
};

type GesturePoseName =
  | "relaxed_idle"
  | "talk_open"
  | "talk_left"
  | "talk_right"
  | "shrug"
  | "chest_guard"
  | "namaste"
  | "surprised_lift"
  | "skeptical_onehand"
  | "angry_tense"
  | "sad_droop"
  | "disgust_ward";

const RAW_GESTURE_POSES: Record<GesturePoseName, PoseDefinition> = {
  // Posisi berdiri rileks alami (menggantikan A-pose kaku bawaan GLB)
  relaxed_idle: {
    ...RELAXED_LEFT_ARM,
    ...RELAXED_RIGHT_ARM,
  },

  // Kedua tangan terbuka natural di depan dada bawah saat menjelaskan
  talk_open: {
    ...TALK_LEFT_ARM,
    ...TALK_RIGHT_ARM,
  },

  // Gestur berbicara fokus tangan kiri, tangan kanan santai di samping
  talk_left: {
    ...TALK_LEFT_ARM,
    ...RELAXED_RIGHT_ARM,
  },

  // Gestur berbicara fokus tangan kanan, tangan kiri santai di samping
  talk_right: {
    ...RELAXED_LEFT_ARM,
    ...TALK_RIGHT_ARM,
  },

  // Gestur mengangkat kedua telapak tangan terbuka di depan dada bawah (bingung / bertanya)
  shrug: {
    LeftShoulder: { x: 1.68, y: 0.08, z: -1.48 },
    LeftArm: { x: 1.12, y: -0.25, z: 0.18 },
    LeftForeArm: { x: 0.98, y: 0.06, z: 1.62 },
    LeftHand: { x: 0.04, y: -0.12, z: 0.04 },
    ...OPEN_LEFT_FINGERS,
    RightShoulder: { x: 1.68, y: -0.08, z: 1.48 },
    RightArm: { x: 1.12, y: 0.25, z: -0.18 },
    RightForeArm: { x: 0.98, y: -0.06, z: -1.62 },
    RightHand: { x: 0.04, y: 0.12, z: -0.04 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Tangan kiri mendekap lembut di depan dada (nyeri / cemas), nol clipping
  chest_guard: {
    ...CHEST_GUARD_LEFT_ARM,
    RightShoulder: { x: 1.6, y: 0.12, z: 1.58 },
    RightArm: { x: 1.24, y: -0.42, z: 0.02 },
    RightForeArm: { x: 0.08, y: 0.04, z: -0.52 },
    RightHand: { x: -0.14, y: 0.1, z: -0.08 },
    ...RELAXED_RIGHT_FINGERS,
  },

  // Gestur tangan mengatup sopan di depan dada (lega / terima kasih khas Indonesia)
  namaste: {
    LeftShoulder: { x: 1.71, y: -0.01, z: -1.63 },
    LeftArm: { x: 0.68, y: 0.34, z: 0.98 },
    LeftForeArm: { x: 0.08, y: -0.06, z: 1.86 },
    LeftHand: { x: -0.56, y: -0.2, z: 0.08 },
    LeftHandThumb1: { x: 0.404, y: -0.05, z: 0.537 },
    LeftHandThumb2: { x: -0.02, y: 0.004, z: -0.154 },
    LeftHandThumb3: { x: -0.049, y: 0.002, z: -0.019 },
    LeftHandIndex1: { x: -0.113, y: -0.001, z: 0.014 },
    LeftHandIndex2: { x: 0.003, y: 0, z: 0 },
    LeftHandIndex3: { x: 0.002, y: 0, z: 0 },
    LeftHandMiddle1: { x: -0.113, y: -0.001, z: 0.014 },
    LeftHandMiddle2: { x: 0.004, y: 0, z: 0 },
    LeftHandMiddle3: { x: 0.002, y: 0, z: 0 },
    LeftHandRing1: { x: -0.113, y: -0.001, z: 0.014 },
    LeftHandRing2: { x: 0.003, y: 0, z: 0 },
    LeftHandRing3: { x: 0.002, y: 0, z: 0 },
    LeftHandPinky1: { x: -0.122, y: -0.001, z: -0.057 },
    LeftHandPinky2: { x: 0.012, y: 0.001, z: 0.07 },
    LeftHandPinky3: { x: 0.002, y: 0, z: 0 },
    RightShoulder: { x: 1.73, y: 0.04, z: 1.62 },
    RightArm: { x: 0.76, y: -0.32, z: -0.96 },
    RightForeArm: { x: 0.08, y: 0.06, z: -1.84 },
    RightHand: { x: -0.54, y: 0.12, z: -0.12 },
    RightHandThumb1: { x: 0.227, y: 0.418, z: -0.776 },
    RightHandThumb2: { x: -0.011, y: -0.003, z: 0.171 },
    RightHandThumb3: { x: -0.041, y: -0.001, z: -0.013 },
    RightHandIndex1: { x: -0.236, y: 0.003, z: -0.028 },
    RightHandIndex2: { x: 0.004, y: 0, z: 0.001 },
    RightHandIndex3: { x: 0.002, y: 0, z: 0 },
    RightHandMiddle1: { x: -0.236, y: 0.003, z: -0.028 },
    RightHandMiddle2: { x: 0.004, y: 0, z: 0.001 },
    RightHandMiddle3: { x: 0.002, y: 0, z: 0 },
    RightHandRing1: { x: -0.236, y: 0.003, z: -0.028 },
    RightHandRing2: { x: 0.004, y: 0, z: 0.001 },
    RightHandRing3: { x: 0.002, y: 0, z: 0 },
    RightHandPinky1: { x: -0.236, y: 0.003, z: -0.028 },
    RightHandPinky2: { x: 0.004, y: 0, z: 0.001 },
    RightHandPinky3: { x: 0.002, y: 0, z: 0 },
  },

  // Tangan kiri terangkat lembut di depan dada (reaksi kaget/terkejut)
  surprised_lift: {
    LeftShoulder: { x: 1.66, y: 0.08, z: -1.52 },
    LeftArm: { x: 1.22, y: -0.15, z: 0.68 },
    LeftForeArm: { x: -0.22, y: -0.08, z: 1.58 },
    LeftHand: { x: -0.28, y: -0.16, z: 0.04 },
    ...OPEN_LEFT_FINGERS,
    RightShoulder: { x: 1.64, y: -0.04, z: 1.54 },
    RightArm: { x: 1.12, y: 0.08, z: -0.38 },
    RightForeArm: { x: 0.32, y: 0.06, z: -1.35 },
    RightHand: { x: -0.16, y: 0.16, z: -0.05 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Satu tangan terbuka miring bertanya/ragu (skeptis)
  skeptical_onehand: {
    ...RELAXED_LEFT_ARM,
    RightShoulder: { x: 1.66, y: -0.04, z: 1.52 },
    RightArm: { x: 1.12, y: 0.15, z: -0.34 },
    RightForeArm: { x: 0.68, y: -0.08, z: -1.52 },
    RightHand: { x: -0.08, y: 0.16, z: -0.16 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Gestur tegas saat berbicara dengan emosi kesal/frustrasi (terkendali, tidak kaku)
  angry_tense: {
    LeftShoulder: { x: 1.64, y: 0.02, z: -1.54 },
    LeftArm: { x: 1.1, y: 0.05, z: 0.38 },
    LeftForeArm: { x: 0.25, y: -0.04, z: 1.45 },
    LeftHand: { x: -0.1, y: -0.14, z: 0.05 },
    ...TENSE_LEFT_FINGERS,
    RightShoulder: { x: 1.64, y: -0.02, z: 1.54 },
    RightArm: { x: 1.1, y: -0.05, z: -0.38 },
    RightForeArm: { x: 0.25, y: 0.04, z: -1.45 },
    RightHand: { x: -0.1, y: 0.14, z: -0.05 },
    ...TENSE_RIGHT_FINGERS,
  },

  // Bahu agak turun lesu (sedih / lelah)
  sad_droop: {
    LeftShoulder: { x: 1.56, y: -0.18, z: -1.64 },
    LeftArm: { x: 1.32, y: 0.52, z: -0.1 },
    LeftForeArm: { x: 0.04, y: 0, z: 0.28 },
    LeftHand: { x: -0.16, y: -0.12, z: 0.08 },
    ...RELAXED_LEFT_FINGERS,
    RightShoulder: { x: 1.56, y: 0.18, z: 1.64 },
    RightArm: { x: 1.32, y: -0.52, z: 0.1 },
    RightForeArm: { x: 0.04, y: 0, z: -0.28 },
    RightHand: { x: -0.16, y: 0.12, z: -0.08 },
    ...RELAXED_RIGHT_FINGERS,
  },

  // Satu tangan di dada/perut + satu tangan menolak lembut (mual / tidak suka rasa obat)
  disgust_ward: {
    ...CHEST_GUARD_LEFT_ARM,
    RightShoulder: { x: 1.64, y: -0.06, z: 1.52 },
    RightArm: { x: 1.24, y: 0.18, z: -0.52 },
    RightForeArm: { x: -0.15, y: 0.1, z: -1.42 },
    RightHand: { x: -0.34, y: 0.2, z: -0.08 },
    ...OPEN_RIGHT_FINGERS,
  },
};

type BakedPose = Record<string, THREE.Quaternion>;

function bakePose(def: PoseDefinition): BakedPose {
  const baked: BakedPose = {};
  const euler = new THREE.Euler(0, 0, 0, "XYZ");
  for (const [boneName, rot] of Object.entries(def)) {
    euler.set(rot.x, rot.y, rot.z, "XYZ");
    baked[boneName] = new THREE.Quaternion().setFromEuler(euler).normalize();
  }
  return baked;
}

const BAKED_POSES: Record<GesturePoseName, BakedPose> = {
  relaxed_idle: bakePose(RAW_GESTURE_POSES.relaxed_idle),
  talk_open: bakePose(RAW_GESTURE_POSES.talk_open),
  talk_left: bakePose(RAW_GESTURE_POSES.talk_left),
  talk_right: bakePose(RAW_GESTURE_POSES.talk_right),
  shrug: bakePose(RAW_GESTURE_POSES.shrug),
  chest_guard: bakePose(RAW_GESTURE_POSES.chest_guard),
  namaste: bakePose(RAW_GESTURE_POSES.namaste),
  surprised_lift: bakePose(RAW_GESTURE_POSES.surprised_lift),
  skeptical_onehand: bakePose(RAW_GESTURE_POSES.skeptical_onehand),
  angry_tense: bakePose(RAW_GESTURE_POSES.angry_tense),
  sad_droop: bakePose(RAW_GESTURE_POSES.sad_droop),
  disgust_ward: bakePose(RAW_GESTURE_POSES.disgust_ward),
};

// Scratch objek yang dipakai ulang setiap frame agar tidak memicu GC di 60fps
const _targetQuat = new THREE.Quaternion();
const _deltaQuat = new THREE.Quaternion();
const _deltaEuler = new THREE.Euler(0, 0, 0, "XYZ");

export interface GestureStateTracker {
  lastEmotion: PatientEmotion;
  emotionChangedAt: number;
}

function selectSpeakingConversationalPose(elapsed: number): {
  primary: GesturePoseName;
  secondary: GesturePoseName;
  blend: number;
  speed: number;
} {
  // Irama percakapan tenang (~9.5 detik per siklus) dengan jeda turun rileks agar tidak melambai terus-menerus
  const phase = (elapsed * 0.105) % 1;
  if (phase < 0.22) {
    return {
      primary: "relaxed_idle",
      secondary: "talk_right",
      blend: phase / 0.22,
      speed: 2.8,
    };
  }
  if (phase < 0.44) {
    return {
      primary: "talk_right",
      secondary: "talk_open",
      blend: ((phase - 0.22) / 0.22) * 0.75,
      speed: 2.6,
    };
  }
  if (phase < 0.62) {
    return {
      primary: "talk_open",
      secondary: "relaxed_idle",
      blend: ((phase - 0.44) / 0.18) * 0.65,
      speed: 2.6,
    };
  }
  if (phase < 0.84) {
    return {
      primary: "talk_left",
      secondary: "talk_open",
      blend: ((phase - 0.62) / 0.22) * 0.55,
      speed: 2.6,
    };
  }
  return {
    primary: "talk_left",
    secondary: "relaxed_idle",
    blend: (phase - 0.84) / 0.16,
    speed: 2.5,
  };
}

function selectActivePose(
  emotion: PatientEmotion,
  isSpeaking: boolean,
  isThinking: boolean,
  elapsed: number,
  sinceEmotionChange: number,
): { primary: GesturePoseName; secondary: GesturePoseName; blend: number; speed: number } {
  // Saat sedang berpikir menyiapkan jawaban, pertahankan tangan tenang di samping
  // (isyarat berpikir dibawa oleh arah pandang & kemiringan kepala yang halus)
  if (isThinking && !isSpeaking) {
    return {
      primary: emotion === "sad" ? "sad_droop" : "relaxed_idle",
      secondary: "relaxed_idle",
      blend: 0,
      speed: 2.4,
    };
  }

  switch (emotion) {
    case "pain":
      if (isSpeaking || sinceEmotionChange < 3.4) {
        return {
          primary: "chest_guard",
          secondary: isSpeaking ? "talk_right" : "chest_guard",
          blend: isSpeaking ? 0.16 : 0,
          speed: 3.0,
        };
      }
      return { primary: "relaxed_idle", secondary: "chest_guard", blend: 0, speed: 2.2 };

    case "anxious":
      if (isSpeaking) {
        return {
          primary: "chest_guard",
          secondary: "talk_open",
          blend: 0.3,
          speed: 3.0,
        };
      }
      if (sinceEmotionChange < 3.0) {
        return {
          primary: "chest_guard",
          secondary: "relaxed_idle",
          blend: 0.18,
          speed: 2.8,
        };
      }
      return { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.2 };

    case "confused":
      if (sinceEmotionChange < 3.2) {
        return {
          primary: "shrug",
          secondary: "talk_open",
          blend: isSpeaking ? 0.15 : 0.2,
          speed: 3.4,
        };
      }
      return isSpeaking
        ? selectSpeakingConversationalPose(elapsed)
        : { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.2 };

    case "relieved":
      if (sinceEmotionChange < 3.0) {
        return {
          primary: "namaste",
          secondary: "talk_open",
          blend: isSpeaking ? 0.1 : 0,
          speed: 3.4,
        };
      }
      return isSpeaking
        ? selectSpeakingConversationalPose(elapsed)
        : { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.2 };

    case "surprised":
      if (sinceEmotionChange < 2.2) {
        return {
          primary: "surprised_lift",
          secondary: "talk_open",
          blend: 0.1,
          speed: 4.8,
        };
      }
      return isSpeaking
        ? selectSpeakingConversationalPose(elapsed)
        : { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.4 };

    case "skeptical":
      if (isSpeaking || sinceEmotionChange < 2.8) {
        return {
          primary: "skeptical_onehand",
          secondary: isSpeaking ? "talk_right" : "relaxed_idle",
          blend: isSpeaking ? 0.15 : 0.12,
          speed: 3.0,
        };
      }
      return { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.2 };

    case "angry":
      if (isSpeaking || sinceEmotionChange < 2.8) {
        return {
          primary: "angry_tense",
          secondary: "talk_open",
          blend: isSpeaking ? 0.2 : 0.15,
          speed: 3.6,
        };
      }
      return { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.4 };

    case "sad":
      return {
        primary: "sad_droop",
        secondary: isSpeaking ? "talk_left" : "sad_droop",
        blend: isSpeaking ? 0.22 : 0,
        speed: 2.2,
      };

    case "disgust":
      if (sinceEmotionChange < 3.2) {
        return {
          primary: "disgust_ward",
          secondary: "chest_guard",
          blend: isSpeaking ? 0.16 : 0.12,
          speed: 3.4,
        };
      }
      return isSpeaking
        ? { primary: "chest_guard", secondary: "talk_right", blend: 0.28, speed: 2.8 }
        : { primary: "relaxed_idle", secondary: "relaxed_idle", blend: 0, speed: 2.2 };

    case "neutral":
    default: {
      if (!isSpeaking) {
        // Saat mendengarkan apoteker: berdiri tenang dan fokus tanpa gerakan tangan yang mengganggu
        return {
          primary: "relaxed_idle",
          secondary: "relaxed_idle",
          blend: 0,
          speed: 2.2,
        };
      }

      return selectSpeakingConversationalPose(elapsed);
    }
  }
}

/**
 * Menerapkan gestur lengan, tangan, dan jari-jari yang natural pada rig avatar Ready Player Me
 * (`brunette.glb` & `david.glb`) menggunakan slerp quaternion bebas gimbal-lock.
 */
export function applyUpperBodyGesture(params: {
  bones: Partial<Record<GestureBoneName, THREE.Object3D>>;
  tracker: GestureStateTracker;
  emotion: PatientEmotion;
  isSpeaking: boolean;
  isThinking?: boolean;
  elapsed: number;
  delta: number;
}): void {
  const { bones, tracker, emotion, isSpeaking, isThinking = false, elapsed, delta } = params;

  if (tracker.lastEmotion !== emotion) {
    tracker.lastEmotion = emotion;
    tracker.emotionChangedAt = elapsed;
  }

  const sinceEmotionChange = Math.max(0, elapsed - tracker.emotionChangedAt);
  const { primary, secondary, blend, speed } = selectActivePose(
    emotion,
    isSpeaking,
    isThinking,
    elapsed,
    sinceEmotionChange,
  );

  const primaryPose = BAKED_POSES[primary];
  const secondaryPose = BAKED_POSES[secondary];
  const dampFactor = 1 - Math.exp(-speed * delta);

  // Osilasi mikro organik: sangat halus saat diam (napas) dan terkendali saat berbicara
  const breathSpeed = emotion === "anxious" || emotion === "angry" ? 1.45 : 1.05;
  const breathSway = Math.sin(elapsed * breathSpeed) * 0.011;
  const speakCadenceL = isSpeaking
    ? Math.sin(elapsed * 1.9) * 0.028 + Math.sin(elapsed * 3.1 + 0.6) * 0.012
    : Math.sin(elapsed * 0.55) * 0.005;
  const speakCadenceR = isSpeaking
    ? Math.cos(elapsed * 1.65 + 0.9) * 0.028 + Math.sin(elapsed * 2.8) * 0.012
    : Math.cos(elapsed * 0.52 + 1.1) * 0.005;
  const wristWaveL = isSpeaking
    ? Math.sin(elapsed * 2.2) * 0.036 + Math.cos(elapsed * 3.4) * 0.014
    : Math.sin(elapsed * 0.6) * 0.006;
  const wristWaveR = isSpeaking
    ? Math.cos(elapsed * 2.0 + 0.5) * 0.036 + Math.sin(elapsed * 3.2) * 0.014
    : Math.cos(elapsed * 0.56) * 0.006;

  for (const boneName of UPPER_BODY_GESTURE_BONES) {
    const bone = bones[boneName];
    if (!bone) continue;

    const qPrimary = primaryPose[boneName];
    if (!qPrimary) continue;

    _targetQuat.copy(qPrimary);
    if (blend > 0.001 && secondaryPose[boneName]) {
      _targetQuat.slerp(secondaryPose[boneName], blend);
    }

    if (boneName === "LeftShoulder") {
      _deltaEuler.set(0, 0, breathSway, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    } else if (boneName === "RightShoulder") {
      _deltaEuler.set(0, 0, -breathSway, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    } else if (boneName === "LeftForeArm") {
      _deltaEuler.set(speakCadenceL * 0.75, speakCadenceL * 0.25, speakCadenceL, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    } else if (boneName === "RightForeArm") {
      _deltaEuler.set(speakCadenceR * 0.75, -speakCadenceR * 0.25, -speakCadenceR, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    } else if (boneName === "LeftHand") {
      _deltaEuler.set(wristWaveL, wristWaveL * 0.3, wristWaveL * 0.5, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    } else if (boneName === "RightHand") {
      _deltaEuler.set(wristWaveR, -wristWaveR * 0.3, -wristWaveR * 0.5, "XYZ");
      _deltaQuat.setFromEuler(_deltaEuler);
      _targetQuat.multiply(_deltaQuat);
    }

    bone.quaternion.slerp(_targetQuat, dampFactor);
  }
}
