import type { MutableRefObject } from "react";

export interface ElevenLabsAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export type PatientEmotion =
  | "neutral"
  | "anxious"
  | "confused"
  | "pain"
  | "relieved"
  | "sad"
  | "angry"
  | "surprised"
  | "skeptical"
  | "disgust";

export interface EmotionSegment {
  text: string;
  emotion: PatientEmotion;
  intensity: number;
  char_start?: number;
  char_end?: number;
}

export interface TimedEmotionSegment {
  text: string;
  emotion: PatientEmotion;
  intensity: number;
  startTime: number;
  endTime: number;
}

export interface EmotionSample {
  emotion: PatientEmotion;
  intensity: number;
  weights: Record<string, number>;
}

export const OCULUS_VISEMES = [
  "viseme_sil",
  "viseme_PP",
  "viseme_FF",
  "viseme_TH",
  "viseme_DD",
  "viseme_kk",
  "viseme_CH",
  "viseme_SS",
  "viseme_nn",
  "viseme_RR",
  "viseme_aa",
  "viseme_E",
  "viseme_I",
  "viseme_O",
  "viseme_U",
] as const;

export type VisemeName = (typeof OCULUS_VISEMES)[number];

/**
 * Memetakan karakter/gugus huruf Bahasa Indonesia pada indeks aktif
 * ke 15 Oculus viseme milik avatar Ready Player Me (`brunette.glb` / `david.glb`).
 */
export function mapIndonesianPhonemeToViseme(
  characters: string[],
  idx: number,
): VisemeName {
  const raw = characters[idx];
  if (!raw || !/[a-zA-Z]/.test(raw)) {
    return "viseme_sil";
  }

  const curr = raw.toLowerCase();
  const prev = idx > 0 ? (characters[idx - 1] ?? "").toLowerCase() : "";
  const next = idx + 1 < characters.length ? (characters[idx + 1] ?? "").toLowerCase() : "";

  const pairForward = curr + next;
  const pairBackward = prev + curr;

  if (pairForward === "ng" || pairBackward === "ng") return "viseme_nn";
  if (pairForward === "ny" || pairBackward === "ny") return "viseme_nn";
  if (pairForward === "sy" || pairBackward === "sy") return "viseme_CH";
  if (pairForward === "kh" || pairBackward === "kh") return "viseme_kk";
  if (pairForward === "th" || pairBackward === "th") return "viseme_TH";

  if (curr === "a") return "viseme_aa";
  if (curr === "i" || curr === "y") return "viseme_I";
  if (curr === "u" || curr === "w") return "viseme_U";
  if (curr === "e") return "viseme_E";
  if (curr === "o") return "viseme_O";

  if (curr === "p" || curr === "b" || curr === "m") return "viseme_PP";
  if (curr === "f" || curr === "v") return "viseme_FF";
  if (curr === "t" || curr === "d") return "viseme_DD";
  if (curr === "n" || curr === "l") return "viseme_nn";
  if (curr === "k" || curr === "g" || curr === "q" || curr === "x" || curr === "h") {
    return "viseme_kk";
  }
  if (curr === "c" || curr === "j") return "viseme_CH";
  if (curr === "s" || curr === "z") return "viseme_SS";
  if (curr === "r") return "viseme_RR";

  return "viseme_sil";
}

/**
 * Mencari viseme aktif berdasarkan waktu pemutaran audio aktual (`audio.currentTime`)
 * dengan hint indeks untuk pencarian O(1) amortisasi saat audio berjalan maju.
 */
export function getActiveVisemeFromAlignment(
  timeSec: number,
  alignment: ElevenLabsAlignment | null | undefined,
  hintIdxRef: MutableRefObject<number>,
): VisemeName | null {
  if (!alignment) return null;

  const {
    characters,
    character_start_times_seconds: starts,
    character_end_times_seconds: ends,
  } = alignment;

  const len = Math.min(characters?.length ?? 0, starts?.length ?? 0, ends?.length ?? 0);
  if (len === 0) return null;

  let idx = Math.max(0, Math.min(hintIdxRef.current, len - 1));

  if (timeSec < starts[idx]) {
    idx = 0;
  }

  while (idx < len && timeSec > ends[idx]) {
    idx++;
  }

  hintIdxRef.current = Math.min(idx, len - 1);

  if (idx >= len) return null;
  if (timeSec >= starts[idx] && timeSec <= ends[idx]) {
    return mapIndonesianPhonemeToViseme(characters, idx);
  }

  return "viseme_sil";
}

/**
 * Kunci ARKit blendshape ekspresi yang terverifikasi tersedia di `brunette.glb`
 * dan `david.glb` (`Wolf3D_Head` & `Wolf3D_Beard`), terpisah dari 15 `viseme_*`.
 */
export const EXPRESSION_KEYS = [
  "browInnerUp",
  "browDownLeft",
  "browDownRight",
  "browOuterUpLeft",
  "browOuterUpRight",
  "eyeSquintLeft",
  "eyeSquintRight",
  "eyeWideLeft",
  "eyeWideRight",
  "cheekSquintLeft",
  "cheekSquintRight",
  "noseSneerLeft",
  "noseSneerRight",
  "jawForward",
  "jawOpen",
  "mouthSmile",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthDimpleLeft",
  "mouthDimpleRight",
  "mouthFrownLeft",
  "mouthFrownRight",
  "mouthPucker",
  "mouthFunnel",
  "mouthLeft",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthRollLower",
  "mouthRollUpper",
  "mouthShrugLower",
  "mouthShrugUpper",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "mouthLowerDownLeft",
  "mouthLowerDownRight",
] as const;

export const MOUTH_EXPRESSION_KEY_SET = new Set<string>([
  "jawForward",
  "jawOpen",
  "mouthSmile",
  "mouthSmileLeft",
  "mouthSmileRight",
  "mouthDimpleLeft",
  "mouthDimpleRight",
  "mouthFrownLeft",
  "mouthFrownRight",
  "mouthPucker",
  "mouthFunnel",
  "mouthLeft",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthRollLower",
  "mouthRollUpper",
  "mouthShrugLower",
  "mouthShrugUpper",
  "mouthUpperUpLeft",
  "mouthUpperUpRight",
  "mouthLowerDownLeft",
  "mouthLowerDownRight",
]);

/**
 * Bobot ARKit blendshape yang dikalibrasi khusus untuk `brunette.glb`
 * agar setiap emosi terbaca jelas pada jarak kamera konseling KIE namun tetap natural.
 */
export function getEmotionWeights(emotion: PatientEmotion): Record<string, number> {
  switch (emotion) {
    case "anxious":
      return {
        browInnerUp: 0.88,
        browDownLeft: 0.34,
        browDownRight: 0.34,
        eyeWideLeft: 0.38,
        eyeWideRight: 0.38,
        mouthFrownLeft: 0.45,
        mouthFrownRight: 0.45,
        mouthStretchLeft: 0.32,
        mouthStretchRight: 0.32,
        mouthShrugLower: 0.25,
        mouthPressLeft: 0.2,
        mouthPressRight: 0.2,
      };
    case "confused":
      return {
        browInnerUp: 0.58,
        browDownLeft: 0.72,
        browOuterUpRight: 0.76,
        eyeSquintLeft: 0.32,
        eyeWideRight: 0.24,
        mouthPucker: 0.34,
        mouthLeft: 0.24,
        mouthRollLower: 0.28,
        mouthShrugLower: 0.22,
      };
    case "pain":
      return {
        browDownLeft: 0.86,
        browDownRight: 0.86,
        browInnerUp: 0.55,
        eyeSquintLeft: 0.72,
        eyeSquintRight: 0.72,
        cheekSquintLeft: 0.38,
        cheekSquintRight: 0.38,
        noseSneerLeft: 0.42,
        noseSneerRight: 0.42,
        mouthFrownLeft: 0.68,
        mouthFrownRight: 0.68,
        mouthStretchLeft: 0.3,
        mouthStretchRight: 0.3,
        mouthUpperUpLeft: 0.24,
        mouthUpperUpRight: 0.24,
      };
    case "relieved":
      return {
        browInnerUp: 0.16,
        browOuterUpLeft: 0.2,
        browOuterUpRight: 0.2,
        mouthSmile: 0.56,
        mouthSmileLeft: 0.62,
        mouthSmileRight: 0.62,
        mouthDimpleLeft: 0.24,
        mouthDimpleRight: 0.24,
        cheekSquintLeft: 0.46,
        cheekSquintRight: 0.46,
        eyeSquintLeft: 0.22,
        eyeSquintRight: 0.22,
      };
    case "sad":
      return {
        browInnerUp: 0.86,
        browDownRight: 0.22,
        browDownLeft: 0.14,
        eyeSquintLeft: 0.54,
        eyeSquintRight: 0.54,
        mouthFrownLeft: 0.82,
        mouthFrownRight: 0.82,
        mouthPucker: 0.36,
        mouthShrugLower: 0.34,
        mouthRollLower: 0.22,
      };
    case "angry":
      return {
        browDownLeft: 0.92,
        browDownRight: 0.92,
        eyeSquintLeft: 0.56,
        eyeSquintRight: 0.56,
        noseSneerLeft: 0.56,
        noseSneerRight: 0.56,
        jawForward: 0.32,
        mouthFrownLeft: 0.72,
        mouthFrownRight: 0.72,
        mouthPressLeft: 0.5,
        mouthPressRight: 0.5,
        mouthRollLower: 0.28,
        mouthShrugLower: 0.32,
      };
    case "surprised":
      return {
        browInnerUp: 0.95,
        browOuterUpLeft: 0.9,
        browOuterUpRight: 0.9,
        eyeWideLeft: 0.84,
        eyeWideRight: 0.84,
        jawOpen: 0.38,
        mouthFunnel: 0.32,
        mouthLowerDownLeft: 0.2,
        mouthLowerDownRight: 0.2,
      };
    case "skeptical":
      return {
        browDownLeft: 0.8,
        browOuterUpRight: 0.82,
        eyeSquintLeft: 0.56,
        eyeSquintRight: 0.16,
        mouthLeft: 0.44,
        mouthPressLeft: 0.38,
        mouthPressRight: 0.34,
        mouthFrownRight: 0.28,
        mouthShrugUpper: 0.28,
      };
    case "disgust":
      return {
        browDownLeft: 0.78,
        browDownRight: 0.46,
        browInnerUp: 0.28,
        eyeSquintLeft: 0.74,
        eyeSquintRight: 0.74,
        noseSneerLeft: 0.96,
        noseSneerRight: 0.86,
        mouthShrugUpper: 0.72,
        mouthUpperUpLeft: 0.52,
        mouthUpperUpRight: 0.44,
        mouthFrownLeft: 0.52,
        mouthFrownRight: 0.52,
        mouthLeft: 0.22,
      };
    case "neutral":
    default:
      // Baseline ramah/hidup ringan agar wajah netral tidak terlihat datar/mati
      return {
        mouthSmileLeft: 0.12,
        mouthSmileRight: 0.12,
        cheekSquintLeft: 0.08,
        cheekSquintRight: 0.08,
        browOuterUpLeft: 0.06,
        browOuterUpRight: 0.06,
      };
  }
}

/**
 * Tambahan bukaan rahang ringan untuk vokal terbuka agar artikulasi bicara lebih ekspresif.
 */
export function getVisemeJawAccent(viseme: VisemeName | null): number {
  switch (viseme) {
    case "viseme_aa":
      return 0.26;
    case "viseme_O":
      return 0.2;
    case "viseme_E":
      return 0.16;
    case "viseme_U":
    case "viseme_I":
      return 0.1;
    case "viseme_DD":
    case "viseme_kk":
    case "viseme_CH":
    case "viseme_RR":
      return 0.07;
    default:
      return 0;
  }
}

const VALID_EMOTIONS: ReadonlySet<PatientEmotion> = new Set([
  "neutral",
  "anxious",
  "confused",
  "pain",
  "relieved",
  "sad",
  "angry",
  "surprised",
  "skeptical",
  "disgust",
]);

export function normalizePatientEmotion(raw?: string | null): PatientEmotion | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase() as PatientEmotion;
  return VALID_EMOTIONS.has(cleaned) ? cleaned : null;
}

const FRONTEND_EMOTION_KEYWORDS: Record<Exclude<PatientEmotion, "neutral">, string[]> = {
  pain: [
    "nyeri",
    "sakit",
    "perih",
    "cekot",
    "melilit",
    "mulas",
    "pusing",
    "sesak",
    "demam",
    "ngilu",
  ],
  disgust: [
    "mual",
    "muntah",
    "enek",
    "pahit banget",
    "rasanya pahit",
    "bau obat",
    "jijik",
    "bikin mual",
  ],
  angry: [
    "kesal",
    "marah",
    "lama banget",
    "nggak sembuh",
    "gak sembuh",
    "tidak sembuh",
    "percuma",
    "jengkel",
    "frustrasi",
  ],
  surprised: [
    "hah",
    "serius",
    "masa sih",
    "beneran",
    "waduh",
    "kaget",
    "terkejut",
    "baru tahu",
    "ternyata",
  ],
  skeptical: [
    "yakin",
    "ragu",
    "generik",
    "kok murah",
    "katanya di internet",
    "kata tetangga",
    "emang perlu",
    "curiga",
  ],
  anxious: [
    "takut",
    "khawatir",
    "cemas",
    "was-was",
    "bahaya",
    "efek samping",
    "aman nggak",
    "aman gak",
    "alergi",
  ],
  sad: [
    "sedih",
    "capek minum obat",
    "lelah",
    "bosan minum obat",
    "bosen minum obat",
    "seumur hidup",
    "putus asa",
    "lesu",
    "kecewa",
  ],
  confused: [
    "bingung",
    "maksudnya",
    "kurang paham",
    "belum paham",
    "nggak ngerti",
    "gak ngerti",
    "gimana cara",
    "bagaimana cara",
    "aturan minum",
    "lupa",
    "kok beda",
  ],
  relieved: [
    "terima kasih",
    "makasih",
    "lega",
    "sudah jelas",
    "sudah paham",
    "oh begitu",
    "oh gitu",
    "terbantu",
    "alhamdulillah",
    "syukurlah",
  ],
};

/**
 * Fallback ringan inferensi emosi di frontend apabila backend belum mengirim field `emotion`.
 */
export function inferPatientEmotionFromText(text: string): PatientEmotion {
  const lower = (text || "").toLowerCase();
  if (!lower.trim()) return "neutral";

  const priority: Array<Exclude<PatientEmotion, "neutral">> = [
    "pain",
    "disgust",
    "angry",
    "surprised",
    "anxious",
    "skeptical",
    "sad",
    "confused",
    "relieved",
  ];
  let best: PatientEmotion = "neutral";
  let bestScore = 0;

  for (const emotion of priority) {
    let score = 0;
    for (const kw of FRONTEND_EMOTION_KEYWORDS[emotion]) {
      if (lower.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = emotion;
    }
  }

  return best;
}

/**
 * Mengonversi audio base64 dari endpoint TTS backend menjadi `Blob`
 * agar dapat diputar bersih melalui `usePatientAudio` (dan dicabut URL-nya saat selesai).
 */
export function base64AudioToBlob(base64: string, mimeType = "audio/mpeg"): Blob {
  const cleaned = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64;
  const binary = window.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/mpeg" });
}

export const FEMALE_AVATAR_MODEL_URL = "/models/brunette.glb";
export const MALE_AVATAR_MODEL_URL = "/models/david.glb";

/**
 * Memilih file avatar `.glb` otomatis berdasarkan `jenisKelamin` pasien pada skenario.
 * Laki-laki -> `david.glb` (HeadAudio / Ready Player Me), Perempuan / default -> `brunette.glb`.
 */
export function resolvePatientAvatarModel(jenisKelamin?: string | null): string {
  const gender = (jenisKelamin ?? "").trim().toLowerCase();
  if (
    gender === "l" ||
    gender === "m" ||
    gender.includes("laki") ||
    gender.includes("pria") ||
    gender === "male"
  ) {
    return MALE_AVATAR_MODEL_URL;
  }
  return FEMALE_AVATAR_MODEL_URL;
}

/**
 * Membuat alignment karakter sintetis dari teks Bahasa Indonesia agar lip-sync 15 Oculus viseme
 * tetap bekerja saat ElevenLabs dinonaktifkan atau sedang dalam mode pengujian avatar.
 */
export function buildSyntheticAlignmentFromText(text: string): {
  alignment: ElevenLabsAlignment;
  durationSec: number;
} {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  const characters: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];

  let cursor = 0.04;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const lower = ch.toLowerCase();
    let step: number;

    if (/[aiueo]/.test(lower)) {
      step = 0.078;
    } else if (/[a-z]/.test(lower)) {
      step = 0.052;
    } else if (ch === " ") {
      step = 0.05;
    } else if (ch === "," || ch === ";" || ch === ":") {
      step = 0.2;
    } else if (ch === "." || ch === "?" || ch === "!" || ch === "…") {
      step = 0.32;
    } else {
      step = 0.04;
    }

    characters.push(ch);
    starts.push(cursor);
    cursor += step;
    ends.push(cursor);
  }

  return {
    alignment: {
      characters,
      character_start_times_seconds: starts,
      character_end_times_seconds: ends,
    },
    durationSec: cursor + 0.12,
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Menghitung bobot blendshape ARKit yang sudah diskalakan oleh `intensity` (0..1)
 * dengan interpolasi lembut dari baseline wajah `neutral`.
 */
export function getScaledEmotionWeights(
  emotion: PatientEmotion,
  intensity = 0.78,
): Record<string, number> {
  const neutralWeights = getEmotionWeights("neutral");
  if (emotion === "neutral") {
    return neutralWeights;
  }

  const targetWeights = getEmotionWeights(emotion);
  const scale = clamp01(Math.max(0.25, intensity));
  const result: Record<string, number> = {};

  for (const key of EXPRESSION_KEYS) {
    const nVal = neutralWeights[key] ?? 0;
    const tVal = targetWeights[key] ?? 0;
    if (nVal !== 0 || tVal !== 0) {
      result[key] = nVal + (tVal - nVal) * scale;
    }
  }
  return result;
}

function blendWeightMaps(
  a: Record<string, number>,
  b: Record<string, number>,
  alpha: number,
): Record<string, number> {
  const t = clamp01(alpha);
  const out: Record<string, number> = {};
  for (const key of EXPRESSION_KEYS) {
    const va = a[key] ?? 0;
    const vb = b[key] ?? 0;
    if (va !== 0 || vb !== 0) {
      out[key] = va + (vb - va) * t;
    }
  }
  return out;
}

function extractAnchorWords(text: string): string[] {
  const matches: string[] = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return matches.filter((w) => w.length >= 2);
}

/**
 * Memetakan daftar segmen emosi per kalimat (`EmotionSegment[]`) ke jendela waktu
 * `[startTime, endTime]` menggunakan data `alignment` karakter dari ElevenLabs TTS
 * (maupun alignment sintetis).
 */
export function buildEmotionTimeline(
  segments: EmotionSegment[] | null | undefined,
  alignment: ElevenLabsAlignment | null | undefined,
): TimedEmotionSegment[] {
  if (!segments || segments.length === 0 || !alignment) return [];

  const {
    characters,
    character_start_times_seconds: starts,
    character_end_times_seconds: ends,
  } = alignment;

  const len = Math.min(characters?.length ?? 0, starts?.length ?? 0, ends?.length ?? 0);
  if (len === 0) return [];

  const totalDuration = Math.max(0.1, ends[len - 1] ?? starts[len - 1] ?? 0.1);
  const alignedLower = characters.slice(0, len).join("").toLowerCase();
  const totalSegChars = Math.max(
    1,
    segments.reduce((acc, s) => acc + Math.max(1, (s.text || "").trim().length), 0),
  );

  // Tahap 1: Tentukan rentang karakter [startIdx, endIdx) pada alignment untuk setiap segmen
  const ranges: Array<{ startIdx: number; endIdx: number } | null> = [];
  let searchCursor = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const cleanText = (seg.text || "").trim();
    const cleanLower = cleanText.toLowerCase();

    let foundStart = -1;
    let foundEnd = -1;

    // 1a. Coba cocokkan substring persis mulai dari posisi kursor
    if (cleanLower) {
      const exactIdx = alignedLower.indexOf(cleanLower, searchCursor);
      if (exactIdx !== -1) {
        foundStart = exactIdx;
        foundEnd = Math.min(len, exactIdx + cleanLower.length);
      }
    }

    // 1b. Gunakan hint char_start/char_end dari backend jika tersedia dan konsisten
    if (
      foundStart === -1 &&
      typeof seg.char_start === "number" &&
      typeof seg.char_end === "number" &&
      seg.char_start >= searchCursor &&
      seg.char_end > seg.char_start &&
      seg.char_start < len
    ) {
      const clampedStart = Math.max(searchCursor, Math.min(len - 1, seg.char_start));
      const clampedEnd = Math.max(clampedStart + 1, Math.min(len, seg.char_end));
      foundStart = clampedStart;
      foundEnd = clampedEnd;
    }

    // 1c. Fallback anchor kata awal & akhir (tahan terhadap normalisasi angka/tanda baca TTS)
    if (foundStart === -1 && cleanLower) {
      const words = extractAnchorWords(cleanLower);
      if (words.length > 0) {
        const firstAnchor = words[0];
        const idxFirst = alignedLower.indexOf(firstAnchor, searchCursor);
        if (idxFirst !== -1) {
          foundStart = idxFirst;
          const lastAnchor = words[words.length - 1];
          const idxLast = alignedLower.indexOf(lastAnchor, idxFirst);
          foundEnd =
            idxLast !== -1
              ? Math.min(len, idxLast + lastAnchor.length)
              : Math.min(len, idxFirst + cleanLower.length);
        }
      }
    }

    if (foundStart !== -1 && foundEnd > foundStart) {
      ranges.push({ startIdx: foundStart, endIdx: foundEnd });
      searchCursor = foundEnd;
    } else {
      ranges.push(null);
    }
  }

  // Tahap 2: Konversi ke timestamp detik dan isi segmen yang belum terjangkar secara proporsional
  const rawTimed: TimedEmotionSegment[] = [];
  let proportionalCursor = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segChars = Math.max(1, (seg.text || "").trim().length);
    const propDuration = (segChars / totalSegChars) * totalDuration;
    const range = ranges[i];

    let sTime: number;
    let eTime: number;

    if (range) {
      const lastCharIdx = Math.max(range.startIdx, Math.min(len - 1, range.endIdx - 1));
      sTime = starts[range.startIdx] ?? proportionalCursor;
      eTime = ends[lastCharIdx] ?? Math.min(totalDuration, sTime + propDuration);
    } else {
      sTime = proportionalCursor;
      eTime = Math.min(totalDuration, sTime + propDuration);
    }

    if (eTime <= sTime) {
      eTime = Math.min(totalDuration, sTime + Math.max(0.15, propDuration));
    }

    rawTimed.push({
      text: seg.text,
      emotion: seg.emotion,
      intensity: clamp01(Number.isFinite(seg.intensity) ? seg.intensity : 0.75),
      startTime: Math.max(0, sTime),
      endTime: Math.max(sTime + 0.05, eTime),
    });

    proportionalCursor = Math.max(proportionalCursor, eTime);
  }

  // Tahap 3: Buat jendela waktu kontinu + sedikit lead-in (antisipasi ekspresi 0.10s sebelum kalimat baru)
  const LEAD_IN_SEC = 0.1;
  const timeline: TimedEmotionSegment[] = rawTimed.map((seg) => ({ ...seg }));

  timeline[0].startTime = 0;
  for (let i = 1; i < timeline.length; i++) {
    const prev = timeline[i - 1];
    const curr = timeline[i];
    const shiftedStart = Math.max(prev.startTime + 0.12, curr.startTime - LEAD_IN_SEC);
    curr.startTime = shiftedStart;
    prev.endTime = shiftedStart;
  }
  timeline[timeline.length - 1].endTime = Math.max(
    timeline[timeline.length - 1].startTime + 0.12,
    totalDuration,
  );

  return timeline;
}

/**
 * Mengambil sampel ekspresi aktif pada waktu `timeSec` dengan crossfade halus (`smoothstep`)
 * di perbatasan antar kalimat sehingga perubahan ekspresi wajah avatar terasa natural.
 */
export function sampleEmotionTimeline(params: {
  timeSec: number;
  timeline: TimedEmotionSegment[];
  fallbackEmotion: PatientEmotion;
  isPlaying: boolean;
  hasEnded: boolean;
}): EmotionSample {
  const { timeSec, timeline, fallbackEmotion, isPlaying, hasEnded } = params;

  if (!timeline || timeline.length === 0) {
    const baseIntensity = fallbackEmotion === "neutral" ? 0.5 : 0.78;
    return {
      emotion: fallbackEmotion,
      intensity: baseIntensity,
      weights: getScaledEmotionWeights(fallbackEmotion, baseIntensity),
    };
  }

  if (!isPlaying) {
    if (hasEnded) {
      const last = timeline[timeline.length - 1];
      const lingeringIntensity = last.emotion === "neutral" ? 0.45 : Math.max(0.35, last.intensity * 0.72);
      return {
        emotion: last.emotion,
        intensity: lingeringIntensity,
        weights: getScaledEmotionWeights(last.emotion, lingeringIntensity),
      };
    }
    const first = timeline[0];
    const readyIntensity = first.emotion === "neutral" ? 0.45 : Math.max(0.35, first.intensity * 0.82);
    return {
      emotion: first.emotion,
      intensity: readyIntensity,
      weights: getScaledEmotionWeights(first.emotion, readyIntensity),
    };
  }

  // Cari segmen aktif pada timeSec
  let idx = timeline.length - 1;
  for (let i = 0; i < timeline.length; i++) {
    if (timeSec < timeline[i].endTime) {
      idx = i;
      break;
    }
  }

  const curr = timeline[idx];
  const currWeights = getScaledEmotionWeights(curr.emotion, curr.intensity);
  const CROSSFADE_HALF_SEC = 0.18;

  // Crossfade menuju segmen berikutnya menjelang akhir kalimat saat ini
  if (idx + 1 < timeline.length) {
    const next = timeline[idx + 1];
    const boundary = curr.endTime;
    const distToBoundary = boundary - timeSec;
    if (distToBoundary >= 0 && distToBoundary < CROSSFADE_HALF_SEC) {
      const rawT = (CROSSFADE_HALF_SEC - distToBoundary) / (CROSSFADE_HALF_SEC * 2);
      const alpha = smoothstep01(rawT);
      const nextWeights = getScaledEmotionWeights(next.emotion, next.intensity);
      return {
        emotion: alpha >= 0.5 ? next.emotion : curr.emotion,
        intensity: curr.intensity + (next.intensity - curr.intensity) * alpha,
        weights: blendWeightMaps(currWeights, nextWeights, alpha),
      };
    }
  }

  // Crossfade dari segmen sebelumnya tepat setelah memasuki kalimat baru
  if (idx > 0) {
    const prev = timeline[idx - 1];
    const boundary = curr.startTime;
    const distFromBoundary = timeSec - boundary;
    if (distFromBoundary >= 0 && distFromBoundary < CROSSFADE_HALF_SEC) {
      const rawT = 0.5 + distFromBoundary / (CROSSFADE_HALF_SEC * 2);
      const alpha = smoothstep01(rawT);
      const prevWeights = getScaledEmotionWeights(prev.emotion, prev.intensity);
      return {
        emotion: alpha >= 0.5 ? curr.emotion : prev.emotion,
        intensity: prev.intensity + (curr.intensity - prev.intensity) * alpha,
        weights: blendWeightMaps(prevWeights, currWeights, alpha),
      };
    }
  }

  return {
    emotion: curr.emotion,
    intensity: curr.intensity,
    weights: currWeights,
  };
}
