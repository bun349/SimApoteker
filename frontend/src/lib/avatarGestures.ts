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
  LeftShoulder: { x: 1.62, y: -0.166, z: -1.605 },
  LeftArm: { x: 1.275, y: 0.544, z: -0.092 },
  LeftForeArm: { x: 0, y: 0, z: 0.302 },
  LeftHand: { x: -0.225, y: -0.154, z: 0.11 },
  ...RELAXED_LEFT_FINGERS,
};

const RELAXED_RIGHT_ARM: PoseDefinition = {
  RightShoulder: { x: 1.615, y: 0.064, z: 1.53 },
  RightArm: { x: 1.313, y: -0.424, z: 0.131 },
  RightForeArm: { x: 0, y: 0, z: -0.317 },
  RightHand: { x: -0.158, y: -0.639, z: -0.196 },
  ...RELAXED_RIGHT_FINGERS,
};

const TALK_LEFT_ARM: PoseDefinition = {
  LeftShoulder: { x: 1.68, y: 0.05, z: -1.52 },
  LeftArm: { x: 1.18, y: -0.3, z: 0.35 },
  LeftForeArm: { x: 0.55, y: -0.1, z: 1.35 },
  LeftHand: { x: -0.2, y: -0.25, z: 0.05 },
  ...OPEN_LEFT_FINGERS,
};

const TALK_RIGHT_ARM: PoseDefinition = {
  RightShoulder: { x: 1.68, y: -0.05, z: 1.52 },
  RightArm: { x: 1.18, y: 0.3, z: -0.35 },
  RightForeArm: { x: 0.55, y: 0.1, z: -1.35 },
  RightHand: { x: -0.2, y: 0.25, z: -0.05 },
  ...OPEN_RIGHT_FINGERS,
};

const CHEST_GUARD_LEFT_ARM: PoseDefinition = {
  LeftShoulder: { x: 1.7, y: -0.02, z: -1.6 },
  LeftArm: { x: 0.85, y: 0.32, z: 0.82 },
  LeftForeArm: { x: 0.1, y: -0.06, z: 1.68 },
  LeftHand: { x: -0.35, y: -0.2, z: 0.05 },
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

  // Gestur berbicara fokus tangan kiri, tangan kanan santai mendukung
  talk_left: {
    ...TALK_LEFT_ARM,
    RightShoulder: { x: 1.64, y: 0.02, z: 1.54 },
    RightArm: { x: 1.24, y: -0.25, z: -0.08 },
    RightForeArm: { x: 0.18, y: 0.04, z: -0.78 },
    RightHand: { x: -0.15, y: -0.2, z: -0.1 },
    ...RELAXED_RIGHT_FINGERS,
  },

  // Gestur berbicara fokus tangan kanan, tangan kiri santai mendukung
  talk_right: {
    LeftShoulder: { x: 1.64, y: -0.02, z: -1.54 },
    LeftArm: { x: 1.24, y: 0.25, z: 0.08 },
    LeftForeArm: { x: 0.18, y: -0.04, z: 0.78 },
    LeftHand: { x: -0.15, y: 0.2, z: 0.1 },
    ...RELAXED_LEFT_FINGERS,
    ...TALK_RIGHT_ARM,
  },

  // Gestur mengangkat kedua telapak tangan terbuka (bingung / bertanya)
  shrug: {
    LeftShoulder: { x: 1.713, y: 0.141, z: -1.433 },
    LeftArm: { x: 1.136, y: -0.422, z: -0.416 },
    LeftForeArm: { x: 1.42, y: 0.123, z: 1.506 },
    LeftHand: { x: 0.073, y: -0.138, z: 0.064 },
    ...OPEN_LEFT_FINGERS,
    RightShoulder: { x: 1.732, y: -0.058, z: 1.407 },
    RightArm: { x: 1.305, y: 0.46, z: 0.118 },
    RightForeArm: { x: 1.25, y: -0.2, z: -1.55 },
    RightHand: { x: -0.048, y: 0.165, z: -0.39 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Tangan kiri mendekap lembut di depan dada (nyeri / cemas), nol clipping
  chest_guard: {
    ...CHEST_GUARD_LEFT_ARM,
    RightShoulder: { x: 1.62, y: 0.05, z: 1.54 },
    RightArm: { x: 1.22, y: -0.36, z: -0.16 },
    RightForeArm: { x: 0.08, y: 0.05, z: -0.68 },
    RightHand: { x: -0.15, y: -0.32, z: -0.12 },
    ...RELAXED_RIGHT_FINGERS,
  },

  // Gestur tangan mengatup sopan di depan dada (lega / terima kasih khas Indonesia)
  namaste: {
    LeftShoulder: { x: 1.711, y: -0.002, z: -1.625 },
    LeftArm: { x: 0.683, y: 0.334, z: 0.977 },
    LeftForeArm: { x: 0.086, y: -0.066, z: 1.843 },
    LeftHand: { x: -0.595, y: -0.229, z: 0.096 },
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
    RightShoulder: { x: 1.758, y: 0.099, z: 1.604 },
    RightArm: { x: 0.862, y: -0.292, z: -0.932 },
    RightForeArm: { x: 0.083, y: 0.066, z: -1.791 },
    RightHand: { x: -0.52, y: -0.001, z: -0.176 },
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

  // Tangan kiri terangkat kaget/terkejut dengan telapak terbuka
  surprised_lift: {
    LeftShoulder: { x: 1.66, y: 0.2, z: -1.44 },
    LeftArm: { x: 1.48, y: -0.45, z: 0.92 },
    LeftForeArm: { x: -0.52, y: -0.12, z: 1.48 },
    LeftHand: { x: -0.38, y: -0.2, z: 0.02 },
    ...OPEN_LEFT_FINGERS,
    RightShoulder: { x: 1.66, y: -0.08, z: 1.5 },
    RightArm: { x: 1.2, y: 0.22, z: -0.32 },
    RightForeArm: { x: 0.42, y: 0.08, z: -1.25 },
    RightHand: { x: -0.2, y: 0.2, z: -0.05 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Satu tangan miring bertanya ragu-ragu (skeptis)
  skeptical_onehand: {
    ...RELAXED_LEFT_ARM,
    RightShoulder: { x: 1.72, y: -0.06, z: 1.44 },
    RightArm: { x: 1.24, y: 0.36, z: -0.15 },
    RightForeArm: { x: 0.95, y: -0.12, z: -1.42 },
    RightHand: { x: -0.1, y: 0.22, z: -0.26 },
    ...OPEN_RIGHT_FINGERS,
  },

  // Gestur tegang dengan lengan ditekuk & tangan sedikit mengepal (kesal/frustrasi)
  angry_tense: {
    LeftShoulder: { x: 1.66, y: 0.08, z: -1.48 },
    LeftArm: { x: 1.15, y: -0.18, z: 0.25 },
    LeftForeArm: { x: 0.35, y: -0.05, z: 1.28 },
    LeftHand: { x: -0.12, y: -0.18, z: 0.05 },
    ...TENSE_LEFT_FINGERS,
    RightShoulder: { x: 1.66, y: -0.08, z: 1.48 },
    RightArm: { x: 1.15, y: 0.18, z: -0.25 },
    RightForeArm: { x: 0.35, y: 0.05, z: -1.28 },
    RightHand: { x: -0.12, y: 0.18, z: -0.05 },
    ...TENSE_RIGHT_FINGERS,
  },

  // Bahu agak turun lesu (sedih / lelah)
  sad_droop: {
    LeftShoulder: { x: 1.56, y: -0.22, z: -1.66 },
    LeftArm: { x: 1.32, y: 0.56, z: -0.12 },
    LeftForeArm: { x: 0.02, y: 0, z: 0.36 },
    LeftHand: { x: -0.24, y: -0.15, z: 0.12 },
    ...RELAXED_LEFT_FINGERS,
    RightShoulder: { x: 1.56, y: 0.12, z: 1.59 },
    RightArm: { x: 1.35, y: -0.46, z: 0.15 },
    RightForeArm: { x: 0.02, y: 0, z: -0.36 },
    RightHand: { x: -0.18, y: -0.58, z: -0.18 },
    ...RELAXED_RIGHT_FINGERS,
  },

  // Satu tangan di dada + satu tangan sedikit menolak halus (mual / tidak suka rasa obat)
  disgust_ward: {
    ...CHEST_GUARD_LEFT_ARM,
    RightShoulder: { x: 1.66, y: -0.12, z: 1.48 },
    RightArm: { x: 1.35, y: 0.35, z: -0.58 },
    RightForeArm: { x: -0.25, y: 0.15, z: -1.32 },
    RightHand: { x: -0.45, y: 0.25, z: -0.12 },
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

function selectActivePose(
  emotion: PatientEmotion,
  isSpeaking: boolean,
  isThinking: boolean,
  elapsed: number,
  sinceEmotionChange: number,
): { primary: GesturePoseName; secondary: GesturePoseName; blend: number; speed: number } {
  if (isThinking && emotion === "neutral") {
    // Saat sedang berpikir menyiapkan balasan, satu tangan agak terangkat ringan
    return {
      primary: "talk_left",
      secondary: "relaxed_idle",
      blend: 0.45,
      speed: 3.4,
    };
  }

  switch (emotion) {
    case "pain":
      return {
        primary: "chest_guard",
        secondary: isSpeaking ? "talk_right" : "chest_guard",
        blend: isSpeaking ? 0.24 : 0,
        speed: 4.2,
      };

    case "anxious":
      return {
        primary: "chest_guard",
        secondary: isSpeaking ? "talk_open" : "relaxed_idle",
        blend: isSpeaking ? 0.38 : 0.22,
        speed: 4.5,
      };

    case "confused":
      return {
        primary: "shrug",
        secondary: isSpeaking ? "talk_open" : "relaxed_idle",
        blend: isSpeaking ? 0.22 : 0.38,
        speed: 4.8,
      };

    case "relieved":
      if (sinceEmotionChange < 3.0) {
        return {
          primary: "namaste",
          secondary: "talk_open",
          blend: isSpeaking ? 0.14 : 0.05,
          speed: 4.4,
        };
      }
      return isSpeaking
        ? { primary: "talk_open", secondary: "talk_left", blend: 0.38, speed: 3.8 }
        : { primary: "relaxed_idle", secondary: "talk_open", blend: 0.12, speed: 3.0 };

    case "surprised":
      if (sinceEmotionChange < 2.6) {
        return {
          primary: "surprised_lift",
          secondary: "talk_open",
          blend: 0.12,
          speed: 6.5,
        };
      }
      return isSpeaking
        ? { primary: "talk_open", secondary: "talk_left", blend: 0.3, speed: 4.2 }
        : { primary: "relaxed_idle", secondary: "talk_left", blend: 0.18, speed: 3.2 };

    case "skeptical":
      return {
        primary: "skeptical_onehand",
        secondary: isSpeaking ? "talk_right" : "relaxed_idle",
        blend: isSpeaking ? 0.22 : 0.28,
        speed: 4.2,
      };

    case "angry":
      return {
        primary: "angry_tense",
        secondary: isSpeaking ? "talk_open" : "relaxed_idle",
        blend: isSpeaking ? 0.24 : 0.3,
        speed: 5.2,
      };

    case "sad":
      return {
        primary: "sad_droop",
        secondary: isSpeaking ? "talk_left" : "sad_droop",
        blend: isSpeaking ? 0.32 : 0,
        speed: 2.8,
      };

    case "disgust":
      return {
        primary: "disgust_ward",
        secondary: isSpeaking ? "chest_guard" : "relaxed_idle",
        blend: isSpeaking ? 0.22 : 0.3,
        speed: 4.8,
      };

    case "neutral":
    default: {
      if (!isSpeaking) {
        // Saat diam/mendengarkan, sesekali lakukan sedikit pergeseran postur tangan santai
        const idleShift = (Math.sin(elapsed * 0.28) + 1) * 0.5;
        return {
          primary: "relaxed_idle",
          secondary: idleShift > 0.5 ? "talk_left" : "talk_right",
          blend: 0.08 + Math.sin(elapsed * 0.45) * 0.04,
          speed: 2.6,
        };
      }

      // Saat berbicara, irama multi-harmonik non-metronomik antara kiri, terbuka, dan kanan
      const wave =
        Math.sin(elapsed * 0.72) * 0.6 + Math.sin(elapsed * 1.18 + 1.3) * 0.4;
      const cycle = (wave + 1) * 0.5;
      if (cycle < 0.34) {
        return {
          primary: "talk_left",
          secondary: "talk_open",
          blend: cycle / 0.34,
          speed: 4.6,
        };
      }
      if (cycle < 0.67) {
        return {
          primary: "talk_open",
          secondary: "talk_right",
          blend: (cycle - 0.34) / 0.33,
          speed: 4.6,
        };
      }
      return {
        primary: "talk_right",
        secondary: "talk_left",
        blend: (cycle - 0.67) / 0.33,
        speed: 4.6,
      };
    }
  }
}

/**
 * Menerapkan gestur lengan, tangan, dan jari-jari yang natural pada rig `brunette.glb`
 * menggunakan slerp quaternion bebas gimbal-lock + osilasi organik saat bicara/bernapas.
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

  // Osilasi non-monotonik multi-frekuensi agar gerakan terasa organik, bukan seperti metronom
  const breathSpeed = emotion === "anxious" || emotion === "angry" ? 1.55 : 1.1;
  const breathSway = Math.sin(elapsed * breathSpeed) * 0.022;
  const speakCadenceL = isSpeaking
    ? Math.sin(elapsed * 2.3) * 0.065 + Math.sin(elapsed * 3.7 + 0.6) * 0.03
    : Math.sin(elapsed * 0.62) * 0.018;
  const speakCadenceR = isSpeaking
    ? Math.cos(elapsed * 1.95 + 0.9) * 0.065 + Math.sin(elapsed * 3.3) * 0.03
    : Math.cos(elapsed * 0.58 + 1.1) * 0.018;
  const wristWaveL = isSpeaking
    ? Math.sin(elapsed * 2.9) * 0.095 + Math.cos(elapsed * 4.4) * 0.035
    : Math.sin(elapsed * 0.75) * 0.02;
  const wristWaveR = isSpeaking
    ? Math.cos(elapsed * 2.6 + 0.5) * 0.095 + Math.sin(elapsed * 4.1) * 0.035
    : Math.cos(elapsed * 0.7) * 0.02;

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
