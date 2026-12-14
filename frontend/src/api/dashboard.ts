import { supabase } from "@/lib/supabase";
import { fetchStudentHistoryApi } from "@/api/evaluation";
import type {
  CaseCategory,
  CaseMode,
  DashboardData,
  EvaluationStatus,
  PatientCase,
  SimulationHistory,
  Student,
} from "@/types/simulation";

interface ScenarioRow {
  id: string;
  kode_skenario?: string | null;
  versi?: string | null;
  judul?: string | null;
  jenis?: string | null;
  status_rilis?: string | null;
  mode_rilis?: string[] | null;
  profil_pasien?: Record<string, unknown> | null;
  fokus_kie?: string | null;
  instruksi_tugas?: string | null;
  data_klinis_khusus?: Record<string, unknown> | null;
}

interface TugasPraktikumRow {
  id: string;
  id_kelas?: string | null;
  deadline?: string | null;
  izinkan_terlambat?: boolean | null;
  penalti_terlambat?: number | null;
  penalti_overtime_simulasi?: number | null;
  penalti_overtime_dokumentasi?: number | null;
  maks_durasi_simulasi_menit?: number | null;
  maks_durasi_dokumentasi_menit?: number | null;
  status?: string | null;
  skenario?: ScenarioRow | ScenarioRow[] | null;
}

const PRACTICUM_COMPLETED_STATUSES = [
  "selesai_otomatis",
  "perlu_ditinjau_dosen",
  "selesai_ditinjau",
  "tidak_cukup_data",
  "tidak_dapat_dinilai",
] as const;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const cleanStr = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function normalizeCategory(jenis: unknown): CaseCategory {
  const low = cleanStr(jenis).toLowerCase();
  if (low === "resep_akut" || low === "resep akut") return "RESEP AKUT";
  if (low === "resep_kronis" || low === "resep kronis") return "RESEP KRONIS";
  return "SWAMEDIKASI";
}

function extractNama(p: Record<string, unknown> | null | undefined): string {
  if (!isObj(p)) return "Pasien";
  return cleanStr(p.nama_pasien) || cleanStr(p.nama) || "Pasien";
}

function extractMeta(p: Record<string, unknown> | null | undefined): string {
  if (!isObj(p)) return "Pasien";
  const peran = cleanStr(p.peran_komunikasi) || cleanStr(p.peran);
  const kategoriUsia = cleanStr(p.kategori_usia);
  const jenisKelamin = cleanStr(p.jenis_kelamin);
  const parts = [peran, kategoriUsia, jenisKelamin].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Pasien";
}

const DEFAULT_CARD_INSTRUKSI: Record<CaseCategory, string> = {
  SWAMEDIKASI:
    "Gali keluhan dan riwayat pasien, lalu berikan rekomendasi terapi yang tepat dan aman.",
  "RESEP AKUT":
    "Periksa resep, cek riwayat alergi pasien, dan jelaskan aturan pakai obat hingga tuntas.",
  "RESEP KRONIS":
    "Periksa resep rutin, cek kepatuhan minum obat, dan berikan edukasi terapi jangka panjang.",
};

function extractKasus(s: ScenarioRow): string {
  const judul = cleanStr(s.judul);
  if (judul) return judul;

  const klinis = isObj(s.data_klinis_khusus) ? s.data_klinis_khusus : {};
  const swa = isObj(klinis.swamedikasi) ? klinis.swamedikasi : {};
  const akut = isObj(klinis.resep_akut) ? klinis.resep_akut : {};
  const kronis = isObj(klinis.resep_kronis) ? klinis.resep_kronis : {};

  return (
    cleanStr(akut.diagnosis) ||
    cleanStr(kronis.diagnosis) ||
    cleanStr(swa.jenis_keluhan) ||
    cleanStr(klinis.keluhan_utama) ||
    cleanStr(klinis.diagnosis_utama) ||
    cleanStr(s.instruksi_tugas) ||
    "Kasus KIE Praktikum"
  );
}

export async function fetchDashboard(): Promise<DashboardData> {
  // 1. Autentikasi Pengguna
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error("Belum login atau sesi telah berakhir.");
  }

  // 2. Ambil Profil Mahasiswa dari tabel pengguna + join tabel kelas (termasuk status arsip)
  let profil: any = null;
  let profilErr: any = null;
  const pRes1 = await supabase
    .from("pengguna")
    .select(`
      id,
      nama_lengkap,
      nomor_induk,
      id_kelas,
      kelas!pengguna_id_kelas_fkey (id, nama_kelas, kode_kelas, tahun_ajaran, id_dosen, status, is_active)
    `)
    .eq("auth_user_id", user.id)
    .single();
  if (pRes1.error) {
    const pRes2 = await supabase
      .from("pengguna")
      .select(`
        id,
        nama_lengkap,
        nomor_induk,
        id_kelas,
        kelas!pengguna_id_kelas_fkey (id, nama_kelas, kode_kelas, id_dosen, is_active)
      `)
      .eq("auth_user_id", user.id)
      .single();
    profil = pRes2.data;
    profilErr = pRes2.error;
  } else {
    profil = pRes1.data;
  }

  if (profilErr || !profil) {
    throw new Error("Gagal mengambil data profil mahasiswa.");
  }

  const kls = Array.isArray(profil.kelas) ? profil.kelas[0] : profil.kelas;
  const namaKelas = kls?.nama_kelas || "Belum Terdaftar di Kelas";
  const nowYear = new Date().getFullYear();
  const academicYear =
    typeof kls?.tahun_ajaran === "string" && kls.tahun_ajaran.trim()
      ? kls.tahun_ajaran.trim()
      : `${nowYear}/${nowYear + 1}`;
  const klsStatus = String(kls?.status || "").trim().toLowerCase();
  const isClassArchived = Boolean(
    kls && (klsStatus === "arsip" || (klsStatus !== "aktif" && kls?.is_active === false)),
  );

  // Ambil nama dosen pengampu kelas secara dinamis dari tabel pengguna
  let supervisorName = "Dosen Pengampu";
  if (kls?.id_dosen) {
    const { data: dosenRow } = await supabase
      .from("pengguna")
      .select("nama_lengkap")
      .eq("id", kls.id_dosen)
      .maybeSingle();
    if (dosenRow?.nama_lengkap) {
      supervisorName = dosenRow.nama_lengkap;
    }
  }

  // 3. Ambil Katalog Latihan Mandiri (seluruh skenario berstatus rilis otomatis masuk katalog mandiri)
  const { data: mandiriRaw, error: mandiriErr } = await supabase
    .from("skenario_praktikum")
    .select(
      "id, kode_skenario, versi, judul, jenis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus, created_at",
    )
    .eq("status_rilis", "rilis")
    .order("created_at", { ascending: false });

  if (mandiriErr) throw mandiriErr;

  // 4. Ambil Tugas Praktikum aktif hanya jika mahasiswa berada di kelas aktif (bukan arsip)
  let tugasRaw: unknown[] | null = [];
  if (profil.id_kelas && !isClassArchived) {
    const t1 = await supabase
      .from("tugas_praktikum")
      .select(`
        id,
        id_kelas,
        deadline,
        izinkan_terlambat,
        penalti_terlambat,
        penalti_overtime_simulasi,
        penalti_overtime_dokumentasi,
        maks_durasi_simulasi_menit,
        maks_durasi_dokumentasi_menit,
        status,
        skenario:skenario_praktikum (
          id, kode_skenario, versi, judul, jenis, status_rilis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus
        )
      `)
      .eq("status", "Aktif")
      .eq("id_kelas", profil.id_kelas)
      .order("deadline", { ascending: true });
    if (
      t1.error &&
      /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
        String(t1.error.message || ""),
      )
    ) {
      const t2 = await supabase
        .from("tugas_praktikum")
        .select(`
          id,
          id_kelas,
          deadline,
          status,
          skenario:skenario_praktikum (
            id, kode_skenario, versi, judul, jenis, status_rilis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus
          )
        `)
        .eq("status", "Aktif")
        .eq("id_kelas", profil.id_kelas)
        .order("deadline", { ascending: true });
      if (t2.error) throw t2.error;
      tugasRaw = t2.data;
    } else {
      if (t1.error) throw t1.error;
      tugasRaw = t1.data;
    }
  }

  // 5. Ambil status selesai praktikum & sesi berjalan (mandiri/praktikum) dari sesi_simulasi
  const [completedPracticumRes, activeSessionsRes] = await Promise.all([
    supabase
      .from("sesi_simulasi")
      .select("id_skenario, status_evaluasi")
      .eq("id_mahasiswa", profil.id)
      .eq("mode", "praktikum")
      .in("status_evaluasi", [...PRACTICUM_COMPLETED_STATUSES]),
    supabase
      .from("sesi_simulasi")
      .select("id_skenario, mode, waktu_mulai")
      .eq("id_mahasiswa", profil.id)
      .eq("status_evaluasi", "berjalan")
      .order("waktu_mulai", { ascending: false }),
  ]);

  if (completedPracticumRes.error) {
    console.warn("Gagal memeriksa status selesai praktikum via Supabase:", completedPracticumRes.error);
  }
  if (activeSessionsRes.error) {
    console.warn("Gagal memeriksa sesi berjalan via Supabase:", activeSessionsRes.error);
  }

  const completedPracticumSet = new Set<string>(
    ((completedPracticumRes.data as Array<{ id_skenario?: string | null }> | null) || [])
      .map((row) => row.id_skenario)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );

  // Peta sesi berjalan per mode: id_skenario -> timestamp mulai terbaru
  const activeMandiriStartedAt = new Map<string, number>();
  const activePraktikumStartedAt = new Map<string, number>();
  const registerRunning = (modeVal: unknown, skenId: unknown, waktuMulai: unknown) => {
    if (typeof skenId !== "string" || !skenId) return;
    const ts = typeof waktuMulai === "string" ? new Date(waktuMulai).getTime() : 0;
    const safeTs = Number.isFinite(ts) ? ts : 0;
    if (modeVal === "praktikum") {
      if (!activePraktikumStartedAt.has(skenId) || safeTs > activePraktikumStartedAt.get(skenId)!) {
        activePraktikumStartedAt.set(skenId, safeTs);
      }
    } else if (modeVal === "mandiri") {
      if (!activeMandiriStartedAt.has(skenId) || safeTs > activeMandiriStartedAt.get(skenId)!) {
        activeMandiriStartedAt.set(skenId, safeTs);
      }
    }
  };

  for (const row of (activeSessionsRes.data as Array<{
    id_skenario?: string | null;
    mode?: string | null;
    waktu_mulai?: string | null;
  }> | null) || []) {
    registerRunning(row.mode, row.id_skenario, row.waktu_mulai);
  }

  // 6. Ambil Riwayat Sesi & Ringkasan Nilai (Backend API + fallback otomatis Supabase)
  let history: SimulationHistory[] = [];
  let historyTotal = 0;
  let totalSessions = 0;
  let avgPact: number | null = null;
  let avgKontenKlinis: number | null = null;
  let avgDokumentasi: number | null = null;

  try {
    const histRes = await fetchStudentHistoryApi(profil.id);
    // Gabungkan sesi berjalan dari backend history (kebal kendala RLS)
    for (const it of histRes.items) {
      if (it.status_evaluasi === "berjalan") {
        registerRunning(it.mode, it.id_skenario, it.waktu_mulai);
      }
    }
    const finished = histRes.items.filter((it) => it.status_evaluasi !== "berjalan");

    // Gabungkan juga status selesai praktikum dari hasil history agar kebal kendala RLS
    for (const it of finished) {
      if (
        it.mode === "praktikum" &&
        (PRACTICUM_COMPLETED_STATUSES as readonly string[]).includes(it.status_evaluasi) &&
        it.id_skenario
      ) {
        completedPracticumSet.add(it.id_skenario);
      }
    }

    totalSessions = histRes.summary.total_sessions;
    historyTotal = finished.length;

    const gradableFinished = finished.filter(
      (it) =>
        it.status_evaluasi !== "tidak_cukup_data" &&
        it.status_evaluasi !== "tidak_dapat_dinilai",
    );

    const komScores = gradableFinished
      .map((it) => {
        const rp = it.rapor;
        if (!rp || rp.status_rapor === "tidak_cukup_data" || rp.status_rapor === "tidak_dapat_dinilai") {
          return null;
        }
        if (rp.is_overridden && typeof rp.skor_komunikasi_dosen === "number") {
          return rp.skor_komunikasi_dosen;
        }
        return rp.skor_komunikasi_tampil;
      })
      .filter((v): v is number => typeof v === "number");
    if (komScores.length > 0) {
      avgPact = Number((komScores.reduce((a, b) => a + b, 0) / komScores.length).toFixed(1));
    }

    const kontenScores = gradableFinished
      .map((it) => {
        const rp = it.rapor;
        if (!rp || rp.status_rapor === "tidak_cukup_data" || rp.status_rapor === "tidak_dapat_dinilai") {
          return null;
        }
        if (rp.is_overridden && typeof rp.skor_konten_dosen === "number") {
          return rp.skor_konten_dosen;
        }
        return rp.skor_konten_tampil;
      })
      .filter((v): v is number => typeof v === "number");
    if (kontenScores.length > 0) {
      avgKontenKlinis = Number(
        (kontenScores.reduce((a, b) => a + b, 0) / kontenScores.length).toFixed(1),
      );
    }

    const docScoresFromApi = gradableFinished
      .map((it) => it.dokumentasi_score)
      .filter((v): v is number => typeof v === "number");
    if (docScoresFromApi.length > 0) {
      avgDokumentasi = Number(
        (docScoresFromApi.reduce((a, b) => a + b, 0) / docScoresFromApi.length).toFixed(1),
      );
    } else if (typeof histRes.summary.avg_dokumentasi === "number") {
      avgDokumentasi = histRes.summary.avg_dokumentasi;
    } else if (finished.length > 0) {
      // Fallback langsung ke tabel penilaian_dokumentasi via Supabase
      try {
        const finishedIds = finished.map((it) => it.id);
        const { data: docEvalRows } = await supabase
          .from("penilaian_dokumentasi")
          .select("nilai_resmi_dokumentasi, skor_dokumentasi_tampil")
          .in("id_sesi", finishedIds);
        const docScores = ((docEvalRows || []) as Array<Record<string, unknown>>)
          .map((r) => {
            const val = r.nilai_resmi_dokumentasi ?? r.skor_dokumentasi_tampil;
            return typeof val === "number" ? val : null;
          })
          .filter((v): v is number => v !== null);
        if (docScores.length > 0) {
          avgDokumentasi = Number(
            (docScores.reduce((a, b) => a + b, 0) / docScores.length).toFixed(1),
          );
        }
      } catch {
        // Abaikan jika tabel penilaian_dokumentasi belum tersedia
      }
    }

    const mapStatus = (s: string, penanda: string[]): EvaluationStatus => {
      if (s === "perlu_ditinjau_dosen") return "pending_review";
      if (s === "tidak_cukup_data") return "insufficient_data";
      if (s === "tidak_dapat_dinilai") return "ungradable";
      if (
        s === "selesai_ditinjau" ||
        (s === "selesai_otomatis" && !penanda.includes("ada_penilaian_terlewat"))
      ) {
        return "reviewed";
      }
      return "graded";
    };

    history = finished.slice(0, 5).map((it) => {
      const score =
        it.status_evaluasi === "tidak_cukup_data" || it.status_evaluasi === "tidak_dapat_dinilai"
          ? null
          : (it.rapor?.nilai_resmi_akhir ?? it.rapor?.nilai_gabungan_sistem_tampil ?? null);
      return {
        id: it.id,
        skenarioId: it.id_skenario,
        title: it.scenario.judul,
        category: normalizeCategory(it.scenario.jenis),
        patient: it.scenario.nama_pasien,
        mode: it.mode === "praktikum" ? "Praktikum" : "Mandiri",
        takenAt: it.waktu_selesai || it.waktu_mulai,
        status: mapStatus(it.status_evaluasi, it.penanda_khusus || []),
        score,
        scoreLabel:
          it.status_evaluasi === "tidak_cukup_data"
            ? "Tidak Cukup Data"
            : it.status_evaluasi === "tidak_dapat_dinilai"
              ? "Tidak Dapat Dinilai"
              : score == null
                ? "Menunggu Evaluasi"
                : score >= 85
                  ? "Sangat Baik"
                  : score >= 70
                    ? "Kompeten"
                    : "Perlu Perbaikan",
      };
    });
  } catch (err) {
    console.warn("Riwayat dasbor gagal dimuat:", err);
  }

  // Mapping & pengurutan kartu kasus Mandiri:
  // Utamakan yang sedang berjalan sesinya, setelah itu berdasarkan kebaruan skenario (created_at desc)
  const mandiriRows = (mandiriRaw as Array<ScenarioRow & { created_at?: string | null }> | null) || [];
  const casesMandiri: PatientCase[] = mandiriRows
    .map((r) => {
      const kasusText = extractKasus(r);
      const hasActiveSession = activeMandiriStartedAt.has(r.id);
      const createdTs = r.created_at ? new Date(r.created_at).getTime() : 0;
      return {
        item: {
          id: r.id,
          category: normalizeCategory(r.jenis),
          modes: ["mandiri"] as CaseMode[],
          estimatedMinutes: "~10 - 15 Menit",
          patientName: extractNama(r.profil_pasien),
          patientMeta: extractMeta(r.profil_pasien),
          diagnosis: kasusText,
          focus: cleanStr(r.instruksi_tugas) || DEFAULT_CARD_INSTRUKSI[normalizeCategory(r.jenis)],
          hasActiveSession,
        } satisfies PatientCase,
        activeTs: activeMandiriStartedAt.get(r.id) ?? -1,
        createdTs: Number.isFinite(createdTs) ? createdTs : 0,
      };
    })
    .sort((a, b) => {
      if (a.item.hasActiveSession !== b.item.hasActiveSession) {
        return a.item.hasActiveSession ? -1 : 1;
      }
      if (a.item.hasActiveSession && b.item.hasActiveSession && a.activeTs !== b.activeTs) {
        return b.activeTs - a.activeTs;
      }
      return b.createdTs - a.createdTs;
    })
    .map((x) => x.item);

  // Mapping & pengurutan kartu kasus Praktikum:
  // Utamakan tenggat (deadline terdekat), setelah itu sesi yang sedang berjalan
  const casesPraktikum: PatientCase[] = ((tugasRaw as TugasPraktikumRow[] | null) || [])
    .map((t) => {
      const s = Array.isArray(t.skenario) ? t.skenario[0] : t.skenario;
      if (!s?.id) return null;
      // Skenario yang sudah diarsipkan/draft tidak muncul di daftar tugas aktif mahasiswa
      const stRilis = String(s.status_rilis || "rilis").toLowerCase();
      if (stRilis !== "rilis") return null;
      const kasusText = extractKasus(s);
      const isCompleted = completedPracticumSet.has(s.id);
      const hasActiveSession = !isCompleted && activePraktikumStartedAt.has(s.id);
      const deadlineTs = t.deadline ? new Date(t.deadline).getTime() : Number.POSITIVE_INFINITY;
      return {
        item: {
          id: s.id,
          tugasId: t.id,
          category: normalizeCategory(s.jenis),
          modes: ["praktikum"] as CaseMode[],
          estimatedMinutes: "~15 - 20 Menit",
          patientName: extractNama(s.profil_pasien),
          patientMeta: extractMeta(s.profil_pasien),
          diagnosis: kasusText,
          focus: cleanStr(s.instruksi_tugas) || DEFAULT_CARD_INSTRUKSI[normalizeCategory(s.jenis)],
          deadline: t.deadline ?? undefined,
          izinkanTerlambat: Boolean(t.izinkan_terlambat),
          penaltiTerlambat:
            typeof t.penalti_terlambat === "number" ? t.penalti_terlambat : 5,
          penaltiOvertimeSimulasi:
            typeof t.penalti_overtime_simulasi === "number" ? t.penalti_overtime_simulasi : 3,
          penaltiOvertimeDokumentasi:
            typeof t.penalti_overtime_dokumentasi === "number"
              ? t.penalti_overtime_dokumentasi
              : 3,
          maksDurasiSimulasiMenit:
            typeof t.maks_durasi_simulasi_menit === "number" ? t.maks_durasi_simulasi_menit : 10,
          maksDurasiDokumentasiMenit:
            typeof t.maks_durasi_dokumentasi_menit === "number"
              ? t.maks_durasi_dokumentasi_menit
              : 3,
          isPracticumCompleted: isCompleted,
          hasActiveSession,
        } satisfies PatientCase,
        deadlineTs: Number.isFinite(deadlineTs) ? deadlineTs : Number.POSITIVE_INFINITY,
        activeTs: activePraktikumStartedAt.get(s.id) ?? -1,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => {
      if (a.deadlineTs !== b.deadlineTs) {
        return a.deadlineTs - b.deadlineTs;
      }
      if (a.item.hasActiveSession !== b.item.hasActiveSession) {
        return a.item.hasActiveSession ? -1 : 1;
      }
      return b.activeTs - a.activeTs;
    })
    .map((x) => x.item);

  const allCases = [...casesPraktikum, ...casesMandiri];

  const nowMs = Date.now();
  const sortedDeadlines = casesPraktikum
    .filter((c) => !c.isPracticumCompleted)
    .map((c) => (c.deadline ? new Date(c.deadline).getTime() : NaN))
    .filter((ts) => Number.isFinite(ts) && ts > nowMs)
    .sort((a, b) => a - b);

  const nearestDeadline =
    sortedDeadlines.length > 0 ? new Date(sortedDeadlines[0]).toISOString() : "";

  const student: Student = {
    id: profil.id,
    name: profil.nama_lengkap,
    nim: profil.nomor_induk,
    role: "Mahasiswa",
    academicYear,
    block: namaKelas,
    isClassArchived,
    supervisor: supervisorName,
    totalSessions,
    avgPact,
    avgKontenKlinis,
    avgDokumentasi,
    activeMode: casesPraktikum.length > 0 ? "practicum" : "self",
    mandatoryTasks: casesPraktikum.length,
    nearestDeadline,
    selfBankCount: casesMandiri.length,
  };

  return {
    student,
    cases: allCases,
    history,
    historyTotal,
    completedPracticumIds: Array.from(completedPracticumSet),
  };
}
