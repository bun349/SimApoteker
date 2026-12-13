import {
  getAuthHeaders,
  isClientAuthOrStateError,
  throwIfClientHttpError,
} from "@/api/authHeaders";
import { supabase } from "@/lib/supabase";
import type { DocumentationRecord, RaporReviewerInfo } from "@/api/evaluation";

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") || "";

export type StatusDokumentasi =
  | "belum_diisi"
  | "otomatis"
  | "perlu_ditinjau_dosen"
  | "selesai_ditinjau";

// 1. Kontrak JSONB: detail_kelengkapan
export interface DetailKelengkapanItem {
  field: string;
  label: string;
  status: "lengkap" | "kurang_jelas" | "kosong" | "opsional";
  catatan: string;
}

// 2. Kontrak JSONB: detail_akurasi_klinis
export interface DetailAkurasiKlinisItem {
  kode: string;
  aspek: string;
  isi_mahasiswa: string;
  kunci_skenario: string;
  status: "akurat" | "parsial" | "keliru" | "tidak_ditulis";
  penalti: number;
}

// 3. Kontrak JSONB: detail_konsistensi_fabrikasi
export interface DetailKonsistensiFabrikasiItem {
  jenis: "fabrikasi" | "kesalahan_klinis" | "kelalaian_minor";
  tingkat: "berat" | "sedang" | "minor";
  field_terkait: string;
  klaim_di_form: string;
  bukti_transkrip: string | null;
  kode_giliran: string | null;
  penalti: number;
  alasan: string;
}

// 4. Kontrak JSONB: umpan_balik_dokumentasi
export interface UmpanBalikDokumentasi {
  yang_sudah_baik?: string[];
  perlu_dilengkapi?: string[];
  saran_perbaikan?: string[];
}

export interface PenilaianDokumentasiRecord {
  id?: string;
  id_sesi: string;
  id_dokumentasi?: string | null;
  status_penilaian: StatusDokumentasi;
  skor_kelengkapan: number | null;
  skor_akurasi_klinis: number | null;
  skor_konsistensi_transkrip: number | null;
  total_penalti_minor: number;
  total_penalti_klinis: number;
  total_penalti_fabrikasi: number;
  total_penalti: number;
  skor_dokumentasi_mentah: number | null;
  skor_dokumentasi_tampil: number | null;
  detail_kelengkapan: DetailKelengkapanItem[];
  detail_akurasi_klinis: DetailAkurasiKlinisItem[];
  detail_konsistensi_fabrikasi: DetailKonsistensiFabrikasiItem[];
  umpan_balik_dokumentasi: UmpanBalikDokumentasi;
  is_overridden?: boolean;
  skor_kelengkapan_dosen?: number | null;
  skor_akurasi_dosen?: number | null;
  skor_konsistensi_dosen?: number | null;
  nilai_resmi_dokumentasi?: number | null;
  catatan_override_butir?: Array<Record<string, unknown>>;
  komentar_dosen_dokumentasi?: string | null;
  id_dosen_peninjau?: string | null;
  waktu_ditinjau?: string | null;
  log_audit_sistem: string[];
  metadata_evaluasi?: Record<string, unknown>;
}

export interface DocumentationEvaluationBundle {
  session_id: string;
  exists: boolean;
  persisted?: boolean;
  session?: {
    id?: string;
    mode?: string;
    status_evaluasi?: string;
  };
  documentation: DocumentationRecord | null;
  evaluation: PenilaianDokumentasiRecord | null;
  reviewer?: RaporReviewerInfo | null;
  scenario?: {
    id?: string;
    kode_skenario?: string;
    versi?: string;
    judul?: string;
    jenis?: string;
  };
}

export interface SubmitDosenDocReviewPayload {
  sessionId: string;
  idDosen: string;
  authUserId?: string | null;
  namaDosen?: string;
  skorKelengkapanDosen?: number | null;
  skorAkurasiDosen?: number | null;
  skorKonsistensiDosen?: number | null;
  nilaiResmiDokumentasi: number;
  isOverridden?: boolean;
  komentarDosenDokumentasi?: string;
  alasanPerubahan?: string;
}

const FALLBACK_FIELD_RULES: Array<{
  field: keyof DocumentationRecord;
  label: string;
  required: boolean;
  minChars: number;
}> = [
  { field: "nama_pasien", label: "Nama Pasien / Pendamping", required: true, minChars: 2 },
  { field: "usia_pasien", label: "Usia / Kategori Usia", required: true, minChars: 1 },
  { field: "jenis_kelamin", label: "Jenis Kelamin", required: true, minChars: 1 },
  { field: "nama_dokter", label: "Nama Dokter", required: false, minChars: 2 },
  { field: "keluhan_diagnosa", label: "Keluhan Utama / Diagnosa", required: true, minChars: 5 },
  { field: "riwayat_alergi", label: "Riwayat Alergi Obat", required: true, minChars: 3 },
  { field: "obat_lain_penyerta", label: "Obat Lain / Kondisi Penyerta", required: true, minChars: 3 },
  { field: "nama_obat_dosis", label: "Daftar Obat, Dosis & Aturan Pakai", required: true, minChars: 8 },
  { field: "instruksi_khusus", label: "Instruksi Khusus & Penyimpanan", required: true, minChars: 8 },
  {
    field: "edukasi_tindak_lanjut",
    label: "Ringkasan Edukasi & Rencana Tindak Lanjut",
    required: true,
    minChars: 12,
  },
];

function isJunkText(val: string): boolean {
  const clean = val.replace(/\s+/g, " ").trim();
  if (!clean) return true;
  if (["-", "--", "---", ".", "..", "...", "n/a", "na", "kosong", "belum diisi"].includes(clean.toLowerCase())) {
    return true;
  }
  return /^[\W_]+$/.test(clean);
}

function buildDeterministicFallbackEval(
  sessionId: string,
  doc: DocumentationRecord | null,
): PenilaianDokumentasiRecord {
  if (!doc) {
    return {
      id_sesi: sessionId,
      id_dokumentasi: null,
      status_penilaian: "belum_diisi",
      skor_kelengkapan: null,
      skor_akurasi_klinis: null,
      skor_konsistensi_transkrip: null,
      total_penalti_minor: 0,
      total_penalti_klinis: 0,
      total_penalti_fabrikasi: 0,
      total_penalti: 0,
      skor_dokumentasi_mentah: null,
      skor_dokumentasi_tampil: null,
      detail_kelengkapan: FALLBACK_FIELD_RULES.map((r) => ({
        field: String(r.field),
        label: r.label,
        status: r.required ? "kosong" : "opsional",
        catatan: "Formulir dokumentasi belum dikumpulkan.",
      })),
      detail_akurasi_klinis: [],
      detail_konsistensi_fabrikasi: [],
      umpan_balik_dokumentasi: {
        yang_sudah_baik: [],
        perlu_dilengkapi: ["Formulir dokumentasi Formulir 5 & 7 belum diisi."],
        saran_perbaikan: ["Lengkapi formulir dokumentasi konseling untuk dievaluasi."],
      },
      log_audit_sistem: [],
    };
  }

  let totalReq = 0;
  let earnedReq = 0;
  const details: DetailKelengkapanItem[] = FALLBACK_FIELD_RULES.map((r) => {
    const val = String(doc[r.field] ?? "").trim();
    const empty = isJunkText(val);
    if (!r.required) {
      return {
        field: String(r.field),
        label: r.label,
        status: empty ? "opsional" : "lengkap",
        catatan: empty ? "Opsional." : "Terisi jelas sesuai format.",
      };
    }
    totalReq += 1;
    if (empty) {
      return {
        field: String(r.field),
        label: r.label,
        status: "kosong",
        catatan: "Belum diisi atau hanya tanda strip.",
      };
    }
    if (val.length < r.minChars) {
      earnedReq += 0.5;
      return {
        field: String(r.field),
        label: r.label,
        status: "kurang_jelas",
        catatan: "Isian terlalu singkat; tambahkan detail klinis.",
      };
    }
    earnedReq += 1;
    return {
      field: String(r.field),
      label: r.label,
      status: "lengkap",
      catatan: "Terisi jelas sesuai format.",
    };
  });

  const kelengkapan = totalReq > 0 ? Number(((earnedReq / totalReq) * 100).toFixed(2)) : 0;
  return {
    id_sesi: sessionId,
    id_dokumentasi: doc.id,
    status_penilaian: "otomatis",
    skor_kelengkapan: kelengkapan,
    skor_akurasi_klinis: null,
    skor_konsistensi_transkrip: null,
    total_penalti_minor: 0,
    total_penalti_klinis: 0,
    total_penalti_fabrikasi: 0,
    total_penalti: 0,
    skor_dokumentasi_mentah: null,
    skor_dokumentasi_tampil: null,
    detail_kelengkapan: details,
    detail_akurasi_klinis: [],
    detail_konsistensi_fabrikasi: [],
    umpan_balik_dokumentasi: {
      yang_sudah_baik: ["Formulir dokumentasi telah tersimpan."],
      perlu_dilengkapi: [
        "Jalankan Evaluasi Ulang saat server aktif untuk analisis Akurasi Klinis & Kesesuaian Transkrip.",
      ],
      saran_perbaikan: [],
    },
    log_audit_sistem: [],
  };
}

async function fetchDocEvalFromSupabase(sessionId: string): Promise<DocumentationEvaluationBundle> {
  const [sessRes, docRes, evalRes] = await Promise.all([
    supabase
      .from("sesi_simulasi")
      .select("id, mode, status_evaluasi")
      .eq("id", sessionId)
      .limit(1),
    supabase.from("dokumentasi_konseling").select("*").eq("id_sesi", sessionId).limit(1),
    supabase.from("penilaian_dokumentasi").select("*").eq("id_sesi", sessionId).limit(1),
  ]);

  const sessRow = ((sessRes.data || [])[0] || null) as
    | { id?: string; mode?: string; status_evaluasi?: string }
    | null;
  const doc = ((docRes.data || [])[0] || null) as DocumentationRecord | null;
  const savedEval =
    !evalRes.error && evalRes.data && evalRes.data.length > 0
      ? (evalRes.data[0] as PenilaianDokumentasiRecord)
      : null;

  let reviewer: RaporReviewerInfo | null = null;
  if (savedEval?.id_dosen_peninjau) {
    let { data: revData } = await supabase
      .from("pengguna")
      .select("id, nama_lengkap, nomor_induk, email")
      .eq("auth_user_id", savedEval.id_dosen_peninjau)
      .limit(1);
    if (!revData || revData.length === 0) {
      const byId = await supabase
        .from("pengguna")
        .select("id, nama_lengkap, nomor_induk, email")
        .eq("id", savedEval.id_dosen_peninjau)
        .limit(1);
      revData = byId.data;
    }
    const r = (revData || [])[0] as Record<string, any> | undefined;
    if (r?.id) {
      reviewer = {
        id: String(r.id),
        nama_lengkap: String(r.nama_lengkap || "Dosen Penguji"),
        nomor_induk: r.nomor_induk ? String(r.nomor_induk) : "",
        email: r.email ? String(r.email) : "",
      };
    }
  }

  return {
    session_id: sessionId,
    exists: doc !== null,
    persisted: savedEval !== null,
    session: sessRow ?? undefined,
    documentation: doc,
    evaluation: savedEval ?? buildDeterministicFallbackEval(sessionId, doc),
    reviewer,
  };
}

export async function fetchDocumentationEvaluationApi(
  sessionId: string,
  options?: { autoEvaluate?: boolean; force?: boolean },
): Promise<DocumentationEvaluationBundle> {
  const qs = new URLSearchParams();
  qs.set("auto_evaluate", String(options?.autoEvaluate ?? true));
  if (options?.force) qs.set("force", "true");

  try {
    const headers = await getAuthHeaders();
    const res = await fetch(
      `${API_BASE}/api/evaluation/dokumentasi/${encodeURIComponent(sessionId)}?${qs.toString()}`,
      { headers },
    );
    if (res.ok) {
      return (await res.json()) as DocumentationEvaluationBundle;
    }
    await throwIfClientHttpError(res, "Akses penilaian dokumentasi tidak diizinkan.");
  } catch (err) {
    if (isClientAuthOrStateError(err)) throw err;
    // Fallback langsung ke Supabase jika backend belum direstart / tidak terjangkau
  }

  return fetchDocEvalFromSupabase(sessionId);
}

export async function recalculateDocumentationEvaluationApi(
  sessionId: string,
): Promise<DocumentationEvaluationBundle> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `${API_BASE}/api/evaluation/dokumentasi/${encodeURIComponent(sessionId)}?force=true`,
    { method: "POST", headers },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.detail || "Gagal mengevaluasi ulang dokumentasi.");
  }
  return (await res.json()) as DocumentationEvaluationBundle;
}

export async function submitDosenDocumentationReviewApi(
  payload: SubmitDosenDocReviewPayload,
): Promise<void> {
  try {
    const headers = await getAuthHeaders({ "Content-Type": "application/json" });
    const res = await fetch(
      `${API_BASE}/api/evaluation/dosen/dokumentasi/${encodeURIComponent(payload.sessionId)}/review`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          id_dosen: payload.idDosen,
          skor_kelengkapan_dosen: payload.skorKelengkapanDosen ?? null,
          skor_akurasi_dosen: payload.skorAkurasiDosen ?? null,
          skor_konsistensi_dosen: payload.skorKonsistensiDosen ?? null,
          nilai_resmi_dokumentasi: payload.nilaiResmiDokumentasi,
          is_overridden: payload.isOverridden ?? null,
          komentar_dosen_dokumentasi: payload.komentarDosenDokumentasi ?? null,
          alasan_perubahan: payload.alasanPerubahan ?? null,
        }),
      },
    );
    if (res.ok) return;
    await throwIfClientHttpError(res, "Dokumentasi belum dapat dinilai atau akses ditolak.");
  } catch (err) {
    if (isClientAuthOrStateError(err)) throw err;
    if (err instanceof Error && /belum diisi|belum dapat dinilai/i.test(err.message)) {
      throw err;
    }
  }

  // Fallback langsung ke Supabase (id_dosen_peninjau merujuk ke auth.users(id))
  const { data: rows, error: fetchErr } = await supabase
    .from("penilaian_dokumentasi")
    .select("nilai_resmi_dokumentasi, skor_dokumentasi_tampil, status_penilaian, log_audit_sistem")
    .eq("id_sesi", payload.sessionId)
    .limit(1);

  if (fetchErr || !rows || rows.length === 0) {
    throw new Error(
      "Penilaian dokumentasi untuk sesi ini belum tersedia di database. Jalankan Evaluasi Ulang terlebih dahulu.",
    );
  }

  const existing = rows[0] as Record<string, any>;
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const wibStr = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  })
    .format(nowDate)
    .replace(/\./g, ":");
  const prevScore = existing.nilai_resmi_dokumentasi ?? existing.skor_dokumentasi_tampil ?? "—";
  const prevStatus = String(existing.status_penilaian || "otomatis");
  const cleanNote = payload.komentarDosenDokumentasi?.trim() || null;
  const reason = payload.alasanPerubahan?.trim() || cleanNote || "";

  const auditEntry =
    `[TINJAUAN DOSEN] Nilai resmi dokumentasi diperbarui dari ${prevScore} menjadi ${payload.nilaiResmiDokumentasi} ` +
    `(status sebelumnya: ${prevStatus}) oleh ${payload.namaDosen || "Dosen Penguji"} pada ${wibStr} WIB` +
    (reason ? ` — catatan: ${reason.slice(0, 220)}` : "");

  const nextLogs = [
    ...(Array.isArray(existing.log_audit_sistem)
      ? existing.log_audit_sistem.map(String)
      : []),
    auditEntry,
  ];

  const pillarDiffers = (submitted: number | null | undefined, sysVal: unknown): boolean => {
    if (submitted == null) return false;
    if (sysVal == null) return true;
    return Math.abs(Number(submitted) - Number(sysVal)) >= 0.5;
  };
  const kelChanged = pillarDiffers(payload.skorKelengkapanDosen, existing.skor_kelengkapan);
  const akuChanged = pillarDiffers(payload.skorAkurasiDosen, existing.skor_akurasi_klinis);
  const konChanged = pillarDiffers(payload.skorKonsistensiDosen, existing.skor_konsistensi_transkrip);
  const sysScore = existing.skor_dokumentasi_tampil;
  const finalChanged =
    sysScore != null && Math.abs(payload.nilaiResmiDokumentasi - Math.round(Number(sysScore))) > 0;

  const computedOverridden =
    payload.isOverridden != null
      ? payload.isOverridden
      : finalChanged || kelChanged || akuChanged || konChanged;

  const updateBody: Record<string, unknown> = {
    is_overridden: computedOverridden,
    skor_kelengkapan_dosen: kelChanged ? payload.skorKelengkapanDosen ?? null : null,
    skor_akurasi_dosen: akuChanged ? payload.skorAkurasiDosen ?? null : null,
    skor_konsistensi_dosen: konChanged ? payload.skorKonsistensiDosen ?? null : null,
    nilai_resmi_dokumentasi: payload.nilaiResmiDokumentasi,
    komentar_dosen_dokumentasi: cleanNote,
    waktu_ditinjau: nowIso,
    status_penilaian: "selesai_ditinjau",
    log_audit_sistem: nextLogs,
    updated_at: nowIso,
  };
  if (payload.authUserId) {
    updateBody.id_dosen_peninjau = payload.authUserId;
  }

  const { error: updErr } = await supabase
    .from("penilaian_dokumentasi")
    .update(updateBody)
    .eq("id_sesi", payload.sessionId);

  if (updErr) throw new Error("Gagal menyimpan override nilai dokumentasi.");
}
