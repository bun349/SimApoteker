from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


ModeSesi = Literal["mandiri", "praktikum"]
JenisSkenario = Literal["swamedikasi", "resep_akut", "resep_kronis"]
JenisFormulirDokumentasi = Literal["Formulir 5", "Formulir 7"]
PatientEmotion = Literal[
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
]
StatusEvaluasi = Literal[
    "berjalan",
    "selesai_otomatis",
    "perlu_ditinjau_dosen",
    "selesai_ditinjau",
    "tidak_cukup_data",
    "tidak_dapat_dinilai",
    "selesai otomatis",
    "perlu ditinjau dosen",
    "selesai ditinjau",
    "tidak cukup data",
    "tidak dapat dinilai",
]


class ElevenLabsAlignmentSchema(BaseModel):
    characters: list[str] = Field(default_factory=list)
    character_start_times_seconds: list[float] = Field(default_factory=list)
    character_end_times_seconds: list[float] = Field(default_factory=list)


class EmotionSegmentSchema(BaseModel):
    text: str
    emotion: PatientEmotion = "neutral"
    intensity: float = Field(default=0.75, ge=0.0, le=1.0)
    char_start: int = Field(default=0, ge=0)
    char_end: int = Field(default=0, ge=0)


class SynthesizeSpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    voice_id: Optional[str] = None
    jenis_kelamin: Optional[str] = None
    kategori_usia: Optional[str] = None
    model_id: Optional[str] = None


class SynthesizeSpeechResponse(BaseModel):
    audio_base64: Optional[str] = None
    audio_mime_type: str = "audio/mpeg"
    alignment: Optional[ElevenLabsAlignmentSchema] = None
    emotion: PatientEmotion = "neutral"
    emotion_segments: list[EmotionSegmentSchema] = Field(default_factory=list)
    patient_departed: bool = False


class TranscribeSpeechResponse(BaseModel):
    transcript: str
    model: str = "whisper-large-v3-turbo"
    status_asr_valid: bool = True
    vocal_metrics: Optional[dict[str, Any]] = None
    stt_receipt_id: Optional[str] = None


class SafePatientInfo(BaseModel):
    nama: str
    kategori_usia: str
    jenis_kelamin: str
    peran_komunikasi: Optional[str] = None
    gaya_bicara: Optional[str] = None
    literasi: Optional[str] = None
    kategori_khusus: list[str] = Field(default_factory=list)
    riwayat_alergi: str = "Tidak diketahui"
    obat_lain_suplemen: list[str] = Field(default_factory=list)
    kondisi_penyerta: str = "Tidak diketahui"


class SafeBriefSummary(BaseModel):
    status_resep: Optional[str] = None
    unit_layanan: Optional[str] = None
    obat: list[str] = Field(default_factory=list)
    signa: list[str] = Field(default_factory=list)
    jumlah: list[str] = Field(default_factory=list)
    arti_kode_resep: Optional[str] = None


class KeyInfoTrigger(BaseModel):
    kode: str = ""
    hal: str = ""
    mode: str = "Bila Ditanya"  # "Langsung" | "Bila Ditanya"


class CueOrProbeTrigger(BaseModel):
    kode: str = ""
    jenis_atau_sifat: str = ""
    kapan: str = ""
    kalimat: str = ""


class GlossaryEntry(BaseModel):
    istilah: str
    padanan: str


class PatientPersonaContext(BaseModel):
    skenario_id: str
    kode_skenario: str
    versi: str
    jenis: JenisSkenario
    judul: str
    opening_line: str
    patient: SafePatientInfo
    brief_summary: SafeBriefSummary = Field(default_factory=SafeBriefSummary)
    patient_facts: dict[str, str] = Field(default_factory=dict)
    key_info_triggers: list[KeyInfoTrigger] = Field(default_factory=list)
    cue_triggers: list[CueOrProbeTrigger] = Field(default_factory=list)
    probe_triggers: list[CueOrProbeTrigger] = Field(default_factory=list)
    glossary: list[GlossaryEntry] = Field(default_factory=list)
    wajib_dokumentasi: bool = False
    formulir_dokumentasi: list[JenisFormulirDokumentasi] = Field(default_factory=list)


class TurnHistoryItem(BaseModel):
    role: Literal["student", "patient"]
    text: str


class SimulationTurnRequest(BaseModel):
    session_id: str
    skenario_id: str
    mode: ModeSesi
    student_message: str = Field(min_length=1, max_length=2000)
    waktu_mulai_detik: int = Field(default=0, ge=0)
    status_asr_valid: bool = True
    vocal_metrics: Optional[dict[str, Any]] = None
    stt_receipt_id: Optional[str] = None
    history: list[TurnHistoryItem] = Field(default_factory=list)


class SimulationTurnResponse(BaseModel):
    session_id: str
    status_evaluasi: StatusEvaluasi
    student_turn_id: str
    student_kode_giliran: str
    turn_id: str
    patient_kode_giliran: str
    reply_text: str
    student_turn_count: int
    created_at: datetime
    audio_base64: Optional[str] = None
    audio_mime_type: str = "audio/mpeg"
    alignment: Optional[ElevenLabsAlignmentSchema] = None
    emotion: PatientEmotion = "neutral"
    emotion_segments: list[EmotionSegmentSchema] = Field(default_factory=list)
    patient_departed: bool = False


class MandiriTimerConfig(BaseModel):
    batas_waktu_aktif: bool = True
    maks_durasi_simulasi_menit: int = Field(default=10, ge=1, le=60)
    maks_durasi_dokumentasi_menit: int = Field(default=3, ge=1, le=30)
    penalti_aktif: bool = True
    penalti_overtime_simulasi: int = Field(default=3, ge=0, le=20)
    penalti_overtime_dokumentasi: int = Field(default=3, ge=0, le=20)


class StartSimulationRequest(BaseModel):
    skenario_id: str
    mode: ModeSesi
    id_mahasiswa: str
    waktu_mulai_detik: int = Field(default=0, ge=0)
    konfigurasi_waktu: Optional[MandiriTimerConfig] = None


class ResumedTranscriptItem(BaseModel):
    id: Optional[str] = None
    urutan_global: Optional[int] = None
    kode_giliran: Optional[str] = None
    nomor_giliran_pembicara: Optional[int] = None
    pembicara: str
    waktu_mulai_detik: int = 0
    teks: str


class StartSimulationResponse(BaseModel):
    session_id: str
    skenario_id: str
    mode: ModeSesi
    status_evaluasi: StatusEvaluasi
    opening_turn_id: str = ""
    opening_kode_giliran: str = ""
    opening_text: str = ""
    persona_context: PatientPersonaContext
    created_at: datetime
    is_resumed: bool = False
    durasi_aktif_detik: int = Field(default=0, ge=0)
    transcript: list[ResumedTranscriptItem] = Field(default_factory=list)
    audio_base64: Optional[str] = None
    audio_mime_type: str = "audio/mpeg"
    alignment: Optional[ElevenLabsAlignmentSchema] = None
    emotion: PatientEmotion = "neutral"
    emotion_segments: list[EmotionSegmentSchema] = Field(default_factory=list)
    patient_departed: bool = False
    konfigurasi_waktu: Optional[dict[str, Any]] = None


class FinishChecklistItem(BaseModel):
    key: str
    label: str
    satisfied: bool


class SimulationFinishRequest(BaseModel):
    session_id: str
    skenario_id: str
    durasi_detik: int = Field(default=0, ge=0)
    mode: str | None = None
    force_finish: bool = False
    discard_on_force_finish: bool = False


class SimulationFinishResponse(BaseModel):
    session_id: str
    skenario_id: str | None = None
    can_finish: bool
    status_evaluasi: str
    all_triggers_covered: bool
    follow_up_plan_delivered: bool
    missing_items: list[str] = Field(default_factory=list)
    checklist: list[FinishChecklistItem] = Field(default_factory=list)
    farewell_message: str | None = None
    finished_at: datetime | None = None
    discarded: bool = False
    wajib_dokumentasi: bool = False
    formulir_dokumentasi: list[JenisFormulirDokumentasi] = Field(default_factory=list)


class SaveDocumentationRequest(BaseModel):
    jenis_formulir: JenisFormulirDokumentasi = Field(default="Formulir 7")
    nama_pasien: str = Field(default="", max_length=200)
    usia_pasien: str = Field(default="", max_length=120)
    jenis_kelamin: str = Field(default="", max_length=60)
    nama_dokter: str = Field(default="", max_length=200)
    keluhan_diagnosa: str = Field(default="", max_length=2000)
    riwayat_alergi: str = Field(default="", max_length=1500)
    obat_lain_penyerta: str = Field(default="", max_length=1500)
    nama_obat_dosis: str = Field(default="", max_length=2500)
    instruksi_khusus: str = Field(default="", max_length=2500)
    edukasi_tindak_lanjut: str = Field(default="", max_length=3000)
    durasi_pengisian_detik: int = Field(default=0, ge=0, le=86400)
    waktu_habis: bool = Field(default=False)


class SaveDocumentationResponse(BaseModel):
    id: str
    session_id: str
    saved: bool = True