import { getAuthHeaders, getAuthHeadersSync } from "@/api/authHeaders";
import type { MandiriTimerConfig } from "@/lib/mandiriTimer";
import type { CaseMode } from "@/types/simulation";
import type { EvaluationStatusEnum, PatientPersonaContext } from "@/types/session";
import {
  normalizePatientEmotion,
  type ElevenLabsAlignment,
  type EmotionSegment,
  type PatientEmotion,
} from "@/lib/avatarVisemes";

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") || "";

function normalizePersonaContext(raw: unknown): PatientPersonaContext {
  const ctx = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawPatient = (
    ctx.patient && typeof ctx.patient === "object" ? ctx.patient : {}
  ) as Record<string, unknown>;
  const rawBrief = (
    (ctx.briefSummary ?? ctx.brief_summary) &&
    typeof (ctx.briefSummary ?? ctx.brief_summary) === "object"
      ? (ctx.briefSummary ?? ctx.brief_summary)
      : {}
  ) as Record<string, unknown>;

  const asStr = (val: unknown, fallback = ""): string =>
    typeof val === "string" ? val : fallback;
  const asOptStr = (val: unknown): string | undefined =>
    typeof val === "string" && val.trim() ? val : undefined;
  const asStrArr = (val: unknown): string[] =>
    Array.isArray(val) ? val.filter((x): x is string => typeof x === "string") : [];

  return {
    skenarioId: asStr(ctx.skenarioId ?? ctx.skenario_id),
    kodeSkenario: asStr(ctx.kodeSkenario ?? ctx.kode_skenario),
    versi: asStr(ctx.versi),
    jenis: (asStr(ctx.jenis, "swamedikasi") as PatientPersonaContext["jenis"]),
    judul: asStr(ctx.judul),
    openingLine: asStr(ctx.openingLine ?? ctx.opening_line),
    patient: {
      nama: asStr(rawPatient.nama, "Pasien"),
      kategoriUsia: asStr(rawPatient.kategoriUsia ?? rawPatient.kategori_usia, "Dewasa"),
      jenisKelamin: asStr(rawPatient.jenisKelamin ?? rawPatient.jenis_kelamin, "Tidak disebutkan"),
      peranKomunikasi: asOptStr(rawPatient.peranKomunikasi ?? rawPatient.peran_komunikasi),
      gayaBicara: asOptStr(rawPatient.gayaBicara ?? rawPatient.gaya_bicara),
      literasi: asOptStr(rawPatient.literasi),
      kategoriKhusus: asStrArr(rawPatient.kategoriKhusus ?? rawPatient.kategori_khusus),
      riwayatAlergi: asOptStr(rawPatient.riwayatAlergi ?? rawPatient.riwayat_alergi),
      obatLainSuplemen: asStrArr(rawPatient.obatLainSuplemen ?? rawPatient.obat_lain_suplemen),
      kondisiPenyerta: asOptStr(rawPatient.kondisiPenyerta ?? rawPatient.kondisi_penyerta),
    },
    briefSummary: {
      statusResep: asOptStr(rawBrief.statusResep ?? rawBrief.status_resep),
      unitLayanan: asOptStr(rawBrief.unitLayanan ?? rawBrief.unit_layanan),
      obat: asStrArr(rawBrief.obat),
      signa: asStrArr(rawBrief.signa),
      jumlah: asStrArr(rawBrief.jumlah),
    },
    patientFacts:
      (ctx.patientFacts ?? ctx.patient_facts) &&
      typeof (ctx.patientFacts ?? ctx.patient_facts) === "object"
        ? ((ctx.patientFacts ?? ctx.patient_facts) as Record<string, string>)
        : undefined,
    keyInfoTriggers: Array.isArray(ctx.keyInfoTriggers ?? ctx.key_info_triggers)
      ? ((ctx.keyInfoTriggers ?? ctx.key_info_triggers) as PatientPersonaContext["keyInfoTriggers"])
      : undefined,
    cueTriggers: Array.isArray(ctx.cueTriggers ?? ctx.cue_triggers)
      ? ((ctx.cueTriggers ?? ctx.cue_triggers) as PatientPersonaContext["cueTriggers"])
      : undefined,
    probeTriggers: Array.isArray(ctx.probeTriggers ?? ctx.probe_triggers)
      ? ((ctx.probeTriggers ?? ctx.probe_triggers) as PatientPersonaContext["probeTriggers"])
      : undefined,
    glossary: Array.isArray(ctx.glossary)
      ? (ctx.glossary as PatientPersonaContext["glossary"])
      : undefined,
    wajibDokumentasi:
      typeof ctx.wajibDokumentasi === "boolean"
        ? ctx.wajibDokumentasi
        : typeof ctx.wajib_dokumentasi === "boolean"
          ? ctx.wajib_dokumentasi
          : undefined,
    formulirDokumentasi: Array.isArray(ctx.formulirDokumentasi ?? ctx.formulir_dokumentasi)
      ? ((ctx.formulirDokumentasi ?? ctx.formulir_dokumentasi) as unknown[]).filter(
          (x): x is "Formulir 5" | "Formulir 7" => x === "Formulir 5" || x === "Formulir 7",
        )
      : undefined,
  };
}

function normalizeAlignment(raw: unknown): ElevenLabsAlignment | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  const characters = Array.isArray(candidate.characters) ? candidate.characters : null;
  const starts = Array.isArray(candidate.character_start_times_seconds)
    ? candidate.character_start_times_seconds
    : null;
  const ends = Array.isArray(candidate.character_end_times_seconds)
    ? candidate.character_end_times_seconds
    : null;

  if (!characters || !starts || !ends || characters.length === 0) {
    return null;
  }

  return {
    characters: characters.map((c) => String(c)),
    character_start_times_seconds: starts.map((n) => Number(n)),
    character_end_times_seconds: ends.map((n) => Number(n)),
  };
}

function normalizeEmotionSegments(raw: unknown): EmotionSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: EmotionSegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    if (!text) continue;
    const emotion =
      normalizePatientEmotion(typeof obj.emotion === "string" ? obj.emotion : null) ?? "neutral";
    const rawInt = Number(obj.intensity);
    const intensity = Number.isFinite(rawInt) ? Math.max(0, Math.min(1, rawInt)) : 0.75;
    const charStart =
      typeof obj.char_start === "number" && Number.isFinite(obj.char_start)
        ? Math.max(0, Math.floor(obj.char_start))
        : undefined;
    const charEnd =
      typeof obj.char_end === "number" && Number.isFinite(obj.char_end)
        ? Math.max(0, Math.floor(obj.char_end))
        : undefined;
    out.push({
      text,
      emotion,
      intensity,
      char_start: charStart,
      char_end: charEnd,
    });
  }
  return out;
}

export interface TurnHistoryPayload {
  role: "student" | "patient";
  text: string;
}

export interface ResumedTranscriptItem {
  id?: string | null;
  urutan_global?: number | null;
  kode_giliran?: string | null;
  nomor_giliran_pembicara?: number | null;
  pembicara: string;
  waktu_mulai_detik?: number;
  teks: string;
}

export interface StartSimulationApiResponse {
  sessionId: string;
  skenarioId: string;
  mode: CaseMode;
  evaluationStatus: EvaluationStatusEnum;
  openingTurnId: string;
  openingKodeGiliran: string;
  openingText: string;
  personaContext: PatientPersonaContext;
  createdAt: string;
  isResumed?: boolean;
  durasiAktifDetik?: number;
  konfigurasiWaktu?: MandiriTimerConfig | null;
  transcript?: ResumedTranscriptItem[];
  audioBase64?: string | null;
  audioMimeType?: string;
  alignment?: ElevenLabsAlignment | null;
  emotion?: PatientEmotion;
  emotionSegments?: EmotionSegment[];
  patientDeparted?: boolean;
}

export interface SendTurnApiResponse {
  sessionId: string;
  evaluationStatus: EvaluationStatusEnum;
  studentTurnId: string;
  studentKodeGiliran: string;
  turnId: string;
  patientKodeGiliran: string;
  replyText: string;
  studentTurnCount: number;
  createdAt: string;
  audioBase64?: string | null;
  audioMimeType?: string;
  alignment?: ElevenLabsAlignment | null;
  emotion?: PatientEmotion;
  emotionSegments?: EmotionSegment[];
  patientDeparted?: boolean;
}

export interface SynthesizeSpeechApiResponse {
  audioBase64: string | null;
  audioMimeType: string;
  alignment: ElevenLabsAlignment | null;
  emotion: PatientEmotion;
  emotionSegments?: EmotionSegment[];
}

export interface TurnVocalMetrics {
  sumber_input?: string;
  audio_valid?: boolean;
  vad_engine?: string;
  durasi_audio_detik?: number | null;
  active_speech_sec?: number | null;
  silence_sec?: number | null;
  rasio_jeda_persen?: number | null;
  jumlah_segmen_aktif?: number;
  jumlah_suku_kata?: number;
  laju_bicara_sps?: number | null;
  wpm?: number | null;
  mean_pitch_hz?: number | null;
  mean_energy?: number | null;
  kekuatan_db?: number | null;
  rentang_waktu?: string;
  [key: string]: unknown;
}

export interface TranscribeSpeechApiResponse {
  transcript: string;
  model: string;
  statusAsrValid: boolean;
  vocalMetrics: TurnVocalMetrics | null;
  sttReceiptId?: string | null;
}

export interface FinishChecklistItem {
  key: string;
  label: string;
  satisfied: boolean;
}

export interface FinishSimulationApiResponse {
  sessionId: string;
  canFinish: boolean;
  evaluationStatus: EvaluationStatusEnum;
  allTriggersCovered: boolean;
  followUpPlanDelivered: boolean;
  missingItems: string[];
  checklist: FinishChecklistItem[];
  farewellMessage: string | null;
  finishedAt: string | null;
  discarded?: boolean;
  wajibDokumentasi?: boolean;
  formulirDokumentasi?: ("Formulir 5" | "Formulir 7")[];
}

export async function startSimulationApi(params: {
  skenarioId: string;
  mode: CaseMode;
  idMahasiswa: string;
  waktuMulaiDetik?: number;
  konfigurasiWaktu?: MandiriTimerConfig | null;
}): Promise<StartSimulationApiResponse> {
  const headers = await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(`${API_BASE}/api/simulation/start`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      skenario_id: params.skenarioId,
      mode: params.mode,
      id_mahasiswa: params.idMahasiswa,
      waktu_mulai_detik: params.waktuMulaiDetik ?? 0,
      ...(params.konfigurasiWaktu ? { konfigurasi_waktu: params.konfigurasiWaktu } : {}),
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    const error = new Error(err?.detail || "Gagal memulai sesi simulasi.") as Error & {
      status?: number;
    };
    error.status = res.status;
    throw error;
  }

  const data = await res.json();
  const rawCfg = data.konfigurasi_waktu;
  const konfigurasiWaktu: MandiriTimerConfig | null =
    rawCfg && typeof rawCfg === "object"
      ? {
          batas_waktu_aktif: rawCfg.batas_waktu_aktif !== false,
          maks_durasi_simulasi_menit: Number(rawCfg.maks_durasi_simulasi_menit) || 10,
          maks_durasi_dokumentasi_menit: Number(rawCfg.maks_durasi_dokumentasi_menit) || 3,
          penalti_aktif: rawCfg.penalti_aktif === true,
          penalti_overtime_simulasi: Number(rawCfg.penalti_overtime_simulasi ?? 3),
          penalti_overtime_dokumentasi: Number(rawCfg.penalti_overtime_dokumentasi ?? 3),
        }
      : null;

  const audioBase64 = typeof data.audio_base64 === "string" ? data.audio_base64 : null;
  const audioMimeType = typeof data.audio_mime_type === "string" ? data.audio_mime_type : "audio/mpeg";
  console.log("[ElevenLabs Debug] startSimulationApi response:", {
    hasAudioBase64: Boolean(audioBase64),
    audioBase64Length: audioBase64?.length ?? 0,
    audioMimeType,
    hasAlignment: Boolean(data.alignment),
    isResumed: Boolean(data.is_resumed ?? data.isResumed ?? false),
    ttsError: data.tts_error ?? data.audio_error ?? null,
  });
  if (!audioBase64) {
    console.warn(
      "[ElevenLabs Debug] startSimulationApi: backend mengembalikan audio_base64 = null (cek log backend ElevenLabs / ELEVENLABS_API_KEY / kuota).",
    );
  }

  return {
    sessionId: data.session_id,
    skenarioId: data.skenario_id,
    mode: data.mode,
    evaluationStatus: data.status_evaluasi,
    openingTurnId: data.opening_turn_id,
    openingKodeGiliran: data.opening_kode_giliran ?? "PSN-01",
    openingText: data.opening_text,
    personaContext: normalizePersonaContext(data.persona_context),
    createdAt: data.created_at,
    isResumed: Boolean(data.is_resumed ?? data.isResumed ?? false),
    durasiAktifDetik:
      typeof data.durasi_aktif_detik === "number"
        ? data.durasi_aktif_detik
        : typeof data.durasiAktifDetik === "number"
          ? data.durasiAktifDetik
          : 0,
    konfigurasiWaktu,
    transcript: Array.isArray(data.transcript) ? data.transcript : [],
    audioBase64,
    audioMimeType,
    alignment: normalizeAlignment(data.alignment),
    emotion: normalizePatientEmotion(data.emotion) ?? undefined,
    emotionSegments: normalizeEmotionSegments(data.emotion_segments),
    patientDeparted: Boolean(data.patient_departed),
  };
}

export async function sendSimulationTurnApi(params: {
  sessionId: string;
  skenarioId: string;
  mode: CaseMode;
  studentMessage: string;
  waktuMulaiDetik: number;
  statusAsrValid?: boolean;
  vocalMetrics?: TurnVocalMetrics | null;
  sttReceiptId?: string | null;
  history: TurnHistoryPayload[];
}): Promise<SendTurnApiResponse> {
  const headers = await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(`${API_BASE}/api/simulation/turn`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: params.sessionId,
      skenario_id: params.skenarioId,
      mode: params.mode,
      student_message: params.studentMessage,
      waktu_mulai_detik: params.waktuMulaiDetik,
      status_asr_valid: params.statusAsrValid ?? true,
      vocal_metrics: params.vocalMetrics ?? null,
      stt_receipt_id: params.sttReceiptId ?? null,
      history: params.history,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal mengirim giliran percakapan.");
  }

  const data = await res.json();
  const audioBase64 = typeof data.audio_base64 === "string" ? data.audio_base64 : null;
  const audioMimeType = typeof data.audio_mime_type === "string" ? data.audio_mime_type : "audio/mpeg";
  console.log("[ElevenLabs Debug] sendSimulationTurnApi response:", {
    turnId: data.turn_id,
    hasAudioBase64: Boolean(audioBase64),
    audioBase64Length: audioBase64?.length ?? 0,
    audioMimeType,
    hasAlignment: Boolean(data.alignment),
    ttsError: data.tts_error ?? data.audio_error ?? null,
  });
  if (!audioBase64) {
    console.warn(
      "[ElevenLabs Debug] sendSimulationTurnApi: backend mengembalikan audio_base64 = null (cek log backend ElevenLabs / ELEVENLABS_API_KEY / kuota).",
    );
  }
  return {
    sessionId: data.session_id,
    evaluationStatus: data.status_evaluasi,
    studentTurnId: data.student_turn_id,
    studentKodeGiliran: data.student_kode_giliran ?? "MHS",
    turnId: data.turn_id,
    patientKodeGiliran: data.patient_kode_giliran ?? "PSN",
    replyText: data.reply_text,
    studentTurnCount: data.student_turn_count,
    createdAt: data.created_at,
    audioBase64,
    audioMimeType,
    alignment: normalizeAlignment(data.alignment),
    emotion: normalizePatientEmotion(data.emotion) ?? undefined,
    emotionSegments: normalizeEmotionSegments(data.emotion_segments),
    patientDeparted: Boolean(data.patient_departed),
  };
}

export async function synthesizePatientSpeechApi(params: {
  text: string;
  voiceId?: string;
  jenisKelamin?: string;
  modelId?: string;
}): Promise<SynthesizeSpeechApiResponse> {
  const headers = await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(`${API_BASE}/api/simulation/tts`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      text: params.text,
      voice_id: params.voiceId,
      jenis_kelamin: params.jenisKelamin,
      model_id: params.modelId,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    console.error("[ElevenLabs Debug] synthesizePatientSpeechApi HTTP error:", res.status, err);
    throw new Error(err?.detail || "Gagal mensintesis suara pasien.");
  }

  const data = await res.json();
  const audioBase64 = typeof data.audio_base64 === "string" ? data.audio_base64 : null;
  const audioMimeType = typeof data.audio_mime_type === "string" ? data.audio_mime_type : "audio/mpeg";
  console.log("[ElevenLabs Debug] synthesizePatientSpeechApi response:", {
    hasAudioBase64: Boolean(audioBase64),
    audioBase64Length: audioBase64?.length ?? 0,
    audioMimeType,
    hasAlignment: Boolean(data.alignment),
  });
  return {
    audioBase64,
    audioMimeType,
    alignment: normalizeAlignment(data.alignment),
    emotion: normalizePatientEmotion(data.emotion) ?? "neutral",
    emotionSegments: normalizeEmotionSegments(data.emotion_segments),
  };
}

export async function transcribeStudentSpeechApi(params: {
  audioBlob: Blob;
  filename?: string;
  contextHint?: string;
}): Promise<TranscribeSpeechApiResponse> {
  const formData = new FormData();
  const safeName = params.filename || "rekaman.webm";
  formData.append("file", params.audioBlob, safeName);
  if (params.contextHint && params.contextHint.trim()) {
    formData.append("context_hint", params.contextHint.trim());
  }

  const headers = await getAuthHeaders();
  const res = await fetch(`${API_BASE}/api/simulation/stt`, {
    method: "POST",
    headers,
    body: formData,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal mentranskripsi rekaman suara.");
  }

  const data = await res.json();
  return {
    transcript: typeof data.transcript === "string" ? data.transcript : "",
    model: typeof data.model === "string" ? data.model : "whisper-large-v3-turbo",
    statusAsrValid: Boolean(data.status_asr_valid ?? Boolean(data.transcript)),
    vocalMetrics:
      data.vocal_metrics && typeof data.vocal_metrics === "object"
        ? (data.vocal_metrics as TurnVocalMetrics)
        : null,
    sttReceiptId: typeof data.stt_receipt_id === "string" ? data.stt_receipt_id : null,
  };
}

export async function pauseSimulationDurationApi(params: {
  sessionId: string;
  durasiDetik: number;
  keepalive?: boolean;
}): Promise<{ synced: boolean; durasiAktifDetik?: number }> {
  const headers = params.keepalive
    ? getAuthHeadersSync({ "Content-Type": "application/json" })
    : await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(
    `${API_BASE}/api/simulation/${encodeURIComponent(params.sessionId)}/pause`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify({ durasi_detik: Math.max(0, Math.floor(params.durasiDetik)) }),
      keepalive: params.keepalive ?? false,
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal menyinkronkan durasi sesi.");
  }

  const data = await res.json().catch(() => ({}));
  return {
    synced: Boolean(data?.synced ?? true),
    durasiAktifDetik:
      typeof data?.durasi_aktif_detik === "number" ? data.durasi_aktif_detik : undefined,
  };
}

export async function finishSimulationApi(params: {
  sessionId: string;
  skenarioId: string;
  mode: CaseMode;
  durasiDetik: number;
  forceFinish?: boolean;
  discardOnForceFinish?: boolean;
}): Promise<FinishSimulationApiResponse> {
  const headers = await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(`${API_BASE}/api/simulation/finish`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      session_id: params.sessionId,
      skenario_id: params.skenarioId,
      mode: params.mode,
      durasi_detik: params.durasiDetik,
      force_finish: params.forceFinish ?? false,
      discard_on_force_finish: params.discardOnForceFinish ?? false,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal menyelesaikan sesi simulasi.");
  }

  const data = await res.json();
  return {
    sessionId: data.session_id,
    canFinish: Boolean(data.can_finish),
    evaluationStatus: data.status_evaluasi,
    allTriggersCovered: Boolean(data.all_triggers_covered),
    followUpPlanDelivered: Boolean(data.follow_up_plan_delivered),
    missingItems: Array.isArray(data.missing_items) ? data.missing_items : [],
    checklist: Array.isArray(data.checklist) ? data.checklist : [],
    farewellMessage: typeof data.farewell_message === "string" ? data.farewell_message : null,
    finishedAt: typeof data.finished_at === "string" ? data.finished_at : null,
    discarded: Boolean(data.discarded),
    wajibDokumentasi:
      typeof data.wajibDokumentasi === "boolean"
        ? data.wajibDokumentasi
        : typeof data.wajib_dokumentasi === "boolean"
          ? data.wajib_dokumentasi
          : undefined,
    formulirDokumentasi: Array.isArray(data.formulirDokumentasi ?? data.formulir_dokumentasi)
      ? ((data.formulirDokumentasi ?? data.formulir_dokumentasi) as unknown[]).filter(
          (x): x is "Formulir 5" | "Formulir 7" => x === "Formulir 5" || x === "Formulir 7",
        )
      : undefined,
  };
}

export interface SaveDocumentationPayload {
  jenis_formulir?: "Formulir 5" | "Formulir 7";
  nama_pasien: string;
  usia_pasien: string;
  jenis_kelamin: string;
  nama_dokter: string;
  keluhan_diagnosa: string;
  riwayat_alergi: string;
  obat_lain_penyerta: string;
  nama_obat_dosis: string;
  instruksi_khusus: string;
  edukasi_tindak_lanjut: string;
  durasi_pengisian_detik: number;
  waktu_habis: boolean;
}

export async function saveSimulationDocumentationApi(
  sessionId: string,
  payload: SaveDocumentationPayload,
): Promise<{ id: string; sessionId: string; saved: boolean }> {
  const headers = await getAuthHeaders({ "Content-Type": "application/json" });
  const res = await fetch(
    `${API_BASE}/api/simulation/${encodeURIComponent(sessionId)}/documentation`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal menyimpan dokumentasi kefarmasian.");
  }

  const data = await res.json();
  return {
    id: data.id,
    sessionId: data.session_id,
    saved: Boolean(data.saved),
  };
}