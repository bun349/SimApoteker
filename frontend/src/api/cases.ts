import { supabase } from "@/lib/supabase";
import { fetchStudentHistoryApi } from "@/api/evaluation";
import type {
  CaseCategory,
  CaseDetail,
  CaseMode,
  ChronicPrescription,
  PatientCase,
  Prescription,
  PrescriptionItem,
} from "@/types/simulation";

// =========================================
// MOCK DATA DINONAKTIFKAN (SUDAH LIVE)
// =========================================
const USE_MOCK = false;

const PRACTICUM_COMPLETED_STATUSES = [
  "selesai_otomatis",
  "perlu_ditinjau_dosen",
  "selesai_ditinjau",
  "tidak_cukup_data",
  "tidak_dapat_dinilai",
] as const;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const CATEGORY: Record<string, CaseCategory> = {
  swamedikasi: "SWAMEDIKASI",
  resep_akut: "RESEP AKUT",
  resep_kronis: "RESEP KRONIS",
};

const DEFAULT_INSTRUKSI: Record<CaseCategory, string> = {
  SWAMEDIKASI:
    "Gali keluhan dan riwayat pasien, lalu berikan rekomendasi terapi yang tepat dan aman.",
  "RESEP AKUT":
    "Periksa resep, cek riwayat alergi pasien, dan jelaskan aturan pakai obat hingga tuntas.",
  "RESEP KRONIS":
    "Periksa resep rutin, cek kepatuhan minum obat, dan berikan edukasi terapi jangka panjang.",
};

// Fungsi utilitas untuk mem-parsing JSONB profil pasien dan klinis (Katalog)
const extractNama = (p: unknown) =>
  isObj(p) ? str(p.nama_pasien) || str(p.nama) || "Pasien" : "Pasien";

const extractMeta = (p: unknown) => {
  if (!isObj(p)) return "Pasien";
  const peran = str(p.peran_komunikasi) || str(p.peran);
  const kategoriUsia = str(p.kategori_usia);
  const jk = str(p.jenis_kelamin);
  return [peran, kategoriUsia, jk].filter(Boolean).join(" · ") || "Pasien";
};

const normalizeCategory = (jenis: unknown): CaseCategory => {
  const low = str(jenis).toLowerCase();
  if (low === "resep_akut" || low === "resep akut") return "RESEP AKUT";
  if (low === "resep_kronis" || low === "resep kronis") return "RESEP KRONIS";
  return "SWAMEDIKASI";
};

const extractDiagnosis = (k: unknown, judul?: unknown, fokus?: unknown) => {
  const title = str(judul);
  if (title) return title;
  if (isObj(k)) {
    const akut = isObj(k.resep_akut) ? k.resep_akut : undefined;
    const swa = isObj(k.swamedikasi) ? k.swamedikasi : undefined;
    const kronis = isObj(k.resep_kronis) ? k.resep_kronis : undefined;
    const fromKlinis =
      str(akut?.diagnosis) ||
      str(swa?.jenis_keluhan) ||
      str(kronis?.diagnosis) ||
      str(k.keluhan_utama) ||
      str(k.diagnosis_utama);
    if (fromKlinis) return fromKlinis;
  }
  return str(fokus) || "Konseling KIE";
};

function splitDokter(s: string): { nama: string; sip: string } {
  const m = s.match(/^(.*?)[\s,|]*\(?\s*(SIP[^)]*)\)?\s*$/i);
  if (!m || !m[2]) return { nama: s, sip: "" };
  return { nama: m[1].trim(), sip: `SIP: ${m[2].replace(/^SIP[:\s]*/i, "").trim()}` };
}

const qtyOf = (s: string) => s.match(/No\.?\s*([IVXLCDM\d]+)/i)?.[1] ?? s;

function buildAcuteItems(r: Record<string, unknown>): PrescriptionItem[] {
  const fromArray = (Array.isArray(r.items) ? r.items : []).filter(isObj).map((x) => ({
    drug: str(x.obat ?? x.drug),
    qty: qtyOf(str(x.jumlah ?? x.qty)),
    signa: str(x.signa),
  }));
  const items = fromArray.filter((i) => i.drug);
  if (items.length) return items;
  return str(r.obat) ? [{ drug: str(r.obat), qty: qtyOf(str(r.jumlah)), signa: str(r.signa) }] : [];
}

const todayLong = () =>
  new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(new Date());

function mapBrief(raw: unknown): CaseDetail {
  if (!isObj(raw)) throw new Error("Kasus tidak ditemukan");

  const jenis = str(raw.jenis);
  const category = CATEGORY[jenis] ?? "SWAMEDIKASI";
  const pasien = isObj(raw.pasien) ? raw.pasien : {};
  const r = isObj(raw.resep) ? raw.resep : {};
  const rk = isObj(raw.resep_kronis) ? raw.resep_kronis : {};

  const nama = str(pasien.nama) || "Pasien";
  const kategoriUsia = str(pasien.kategori_usia);
  const jk = str(pasien.jk);
  const dokter = splitDokter(str(r.dokter));

  const prescription: Prescription | undefined =
    category === "RESEP AKUT"
      ? {
          clinic: str(r.klinik) || "Klinik Pratama Universitas Padjadjaran",
          address: str(r.alamat) || "Jl. Raya Bandung-Sumedang Km. 21, Jatinangor, Sumedang",
          doctor: dokter.nama,
          sip: dokter.sip,
          room: str(r.poli),
          date: str(r.tanggal) || todayLong(),
          items: buildAcuteItems(r),
          patientName: kategoriUsia ? `${nama} (${kategoriUsia})` : nama,
          patientAddress: "",
        }
      : undefined;

  let chronicRx: ChronicPrescription | undefined;
  if (category === "RESEP KRONIS") {
    const obatList = str(rk.obat_utama)
      ? str(rk.obat_utama)
          .split(/[\n,;]+/)
          .map((o) => o.trim())
          .filter(Boolean)
      : [];
    const rawAturan = str(rk.aturan_pakai);
    const signaList = (() => {
      if (!rawAturan) return [];
      const byLineOrSemi = rawAturan
        .split(/[\n;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (byLineOrSemi.length > 1) return byLineOrSemi;
      const byComma = rawAturan
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (obatList.length > 1 && byComma.length === obatList.length) return byComma;
      // Pisahkan titik pemisah kalimat tanpa memotong angka desimal (mis. 0.5 / 1.5)
      return rawAturan
        .split(/(?<!\d)\.(?!\d)/)
        .map((s) => s.trim())
        .filter(Boolean);
    })();

    chronicRx = {
      facility: str(rk.klinik) || "Klinik Pratama Universitas Padjadjaran",
      address: str(rk.alamat) || "Jl. Raya Bandung-Sumedang Km. 21, Jatinangor, Sumedang",
      doctor: str(rk.dokter) || "Dokter Poli Penyakit Dalam",
      rxNumber: `RX-${new Date().getFullYear()}-${str(raw.kode)}`,
      date: str(rk.tanggal) || todayLong(),
      items: obatList.map((obat, idx) => {
        const isNonTablet = /\b(inhaler|insulin|pen|tetes|drops|sirup|salep|krim|gel|spray|semprot|supositoria|injeksi|botol|tube|vial)\b/i.test(obat);
        return {
          drug: obat,
          qty: isNonTablet ? "" : "XXX",
          signa: signaList[idx] || (signaList.length === 1 ? signaList[0] : "Sesuai aturan pakai dokter"),
        };
      }),
      patientLine: kategoriUsia ? `${nama} (${kategoriUsia})` : nama,
      addressLine: "Sesuai Data Rekam Medis",
      stamp: "SALINAN RESEP SESUAI ASLI - CAP LEGALISIR FARMASI",
    };
  }

  const visitStatus = str(rk.status_kunjungan) || str(rk.status_resep) || "Rawat Jalan Rutin";
  const clinicUnit = str(rk.unit_layanan) || "Poli Penyakit Dalam";
  const iterProvision = str(rk.ketentuan_iter) || undefined;
  const iterPosition = str(rk.pengambilan_saat_ini) || undefined;
  const hasExplicitIter = Boolean(iterProvision && !iterProvision.toLowerCase().includes("tanpa iter"));
  const computedRefillBadge =
    category === "RESEP KRONIS"
      ? hasExplicitIter
        ? [iterProvision, iterPosition].filter(Boolean).join(" — ")
        : visitStatus.includes("Iter")
          ? visitStatus
          : undefined
      : undefined;

  const parsedModes = (Array.isArray(raw.modes) ? raw.modes : []).filter(
    (m): m is CaseMode => m === "praktikum" || m === "mandiri",
  );
  const normalizedModes: CaseMode[] = parsedModes.includes("mandiri")
    ? parsedModes
    : ["mandiri", ...parsedModes];

  return {
    id: str(raw.id),
    category,
    modes: normalizedModes,
    patientName: nama,
    patientMeta: "",
    diagnosis: "", // sengaja kosong: tidak boleh sampai ke mahasiswa
    deadline: "",
    focus: "", // Fokus KIE tidak pernah dikirim atau ditampilkan sebelum simulasi selesai
    title: str(raw.judul),
    shortName: nama,
    ageLabel: kategoriUsia,
    gender: jk,
    patientSummary: [kategoriUsia, jk].filter(Boolean).join(" • "),
    avatarCode: `VP-${str(raw.kode)}`,
    caseLabel: category === "RESEP AKUT" ? "Kasus Praktik Resep Rawat Jalan" : undefined,
    refillStatus: category === "RESEP AKUT" ? "Resep Baru" : undefined,
    visitStatus: category === "RESEP KRONIS" ? visitStatus : undefined,
    clinicUnit: category === "RESEP KRONIS" ? clinicUnit : undefined,
    iterProvision: category === "RESEP KRONIS" ? iterProvision : undefined,
    iterPosition: category === "RESEP KRONIS" ? iterPosition : undefined,
    refillBadge: computedRefillBadge,
    instruction: str(raw.instruksi) || DEFAULT_INSTRUKSI[category],
    openingLine: str(raw.kalimat),
    prescription,
    chronicRx,
  };
}

// =========================================
// 1. FETCH KATALOG MANDIRI / PRAKTIKUM
// =========================================
export async function fetchCaseCatalog(mode: CaseMode): Promise<PatientCase[]> {
  if (USE_MOCK) {
    return [];
  }

  let studentId: string | null = null;
  let studentClassId: string | null = null;
  let isClassArchived = false;
  const activeSessionStartedAt = new Map<string, number>();
  const completedPracticumSet = new Set<string>();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    let profil: any = null;
    const p1 = await supabase
      .from("pengguna")
      .select("id, id_kelas, kelas!pengguna_id_kelas_fkey (id, status, is_active)")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (p1.error) {
      const p2 = await supabase
        .from("pengguna")
        .select("id, id_kelas, kelas!pengguna_id_kelas_fkey (id, is_active)")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      profil = p2.data;
    } else {
      profil = p1.data;
    }

    if (profil?.id) studentId = profil.id;
    if (profil?.id_kelas) studentClassId = profil.id_kelas;
    const kls = Array.isArray(profil?.kelas) ? profil.kelas[0] : profil?.kelas;
    if (kls) {
      const kst = String(kls.status || "").trim().toLowerCase();
      isClassArchived = kst === "arsip" || (kst !== "aktif" && kls.is_active === false);
    }

    if (studentId) {
      const [activeRes, completedRes] = await Promise.all([
        supabase
          .from("sesi_simulasi")
          .select("id_skenario, waktu_mulai")
          .eq("id_mahasiswa", studentId)
          .eq("mode", mode)
          .eq("status_evaluasi", "berjalan")
          .order("waktu_mulai", { ascending: false }),
        mode === "praktikum"
          ? supabase
              .from("sesi_simulasi")
              .select("id_skenario")
              .eq("id_mahasiswa", studentId)
              .eq("mode", "praktikum")
              .in("status_evaluasi", [...PRACTICUM_COMPLETED_STATUSES])
          : Promise.resolve({ data: null, error: null }),
      ]);

      for (const row of (activeRes.data as Array<{
        id_skenario?: string | null;
        waktu_mulai?: string | null;
      }> | null) || []) {
        if (typeof row.id_skenario === "string" && row.id_skenario) {
          const ts = row.waktu_mulai ? new Date(row.waktu_mulai).getTime() : 0;
          const safeTs = Number.isFinite(ts) ? ts : 0;
          if (!activeSessionStartedAt.has(row.id_skenario) || safeTs > activeSessionStartedAt.get(row.id_skenario)!) {
            activeSessionStartedAt.set(row.id_skenario, safeTs);
          }
        }
      }

      if (mode === "praktikum") {
        for (const row of (completedRes.data as Array<{ id_skenario?: string | null }> | null) || []) {
          if (typeof row.id_skenario === "string" && row.id_skenario) {
            completedPracticumSet.add(row.id_skenario);
          }
        }
      }

      // Hanya panggil backend history jika query Supabase sesi_simulasi gagal (mis. kendala RLS)
      if (activeRes.error || completedRes.error) {
        try {
          const histRes = await fetchStudentHistoryApi(studentId);
          for (const it of histRes.items) {
            if (!it.id_skenario) continue;
            if (it.status_evaluasi === "berjalan" && it.mode === mode) {
              const ts = it.waktu_mulai ? new Date(it.waktu_mulai).getTime() : 0;
              const safeTs = Number.isFinite(ts) ? ts : 0;
              if (
                !activeSessionStartedAt.has(it.id_skenario) ||
                safeTs > activeSessionStartedAt.get(it.id_skenario)!
              ) {
                activeSessionStartedAt.set(it.id_skenario, safeTs);
              }
            } else if (
              mode === "praktikum" &&
              it.mode === "praktikum" &&
              (PRACTICUM_COMPLETED_STATUSES as readonly string[]).includes(it.status_evaluasi)
            ) {
              completedPracticumSet.add(it.id_skenario);
            }
          }
        } catch (err) {
          console.warn("Gagal menyinkronkan status sesi katalog dari backend:", err);
        }
      }
    }
  }

  if (mode === "mandiri") {
    const { data, error } = await supabase
      .from("skenario_praktikum")
      .select(
        "id, kode_skenario, versi, judul, jenis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus, created_at",
      )
      .eq("status_rilis", "rilis")
      .order("created_at", { ascending: false });

    if (error) throw error;

    // Utamakan yang sedang berjalan sesinya, lalu berdasarkan kebaruan skenario (created_at desc)
    return (data || [])
      .map((r: any) => {
        const hasActiveSession = activeSessionStartedAt.has(r.id);
        const createdTs = r.created_at ? new Date(r.created_at).getTime() : 0;
        const rawModes: CaseMode[] = Array.isArray(r.mode_rilis)
          ? r.mode_rilis.filter(
              (m: unknown): m is CaseMode => m === "praktikum" || m === "mandiri",
            )
          : [];
        const modes: CaseMode[] = rawModes.includes("mandiri")
          ? rawModes
          : ["mandiri", ...rawModes];
        return {
          item: {
            id: r.id,
            category: normalizeCategory(r.jenis),
            modes,
            estimatedMinutes: "~10 - 15 Menit",
            patientName: extractNama(r.profil_pasien),
            patientMeta: extractMeta(r.profil_pasien),
            diagnosis: extractDiagnosis(r.data_klinis_khusus, r.judul),
            focus: str(r.instruksi_tugas) || DEFAULT_INSTRUKSI[normalizeCategory(r.jenis)],
            hasActiveSession,
          } satisfies PatientCase,
          activeTs: activeSessionStartedAt.get(r.id) ?? -1,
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
  }

  // Jika mahasiswa berada di kelas arsip atau belum punya kelas aktif, batasi akses tugas praktikum baru
  if (!studentClassId || isClassArchived) {
    return [];
  }

  let tugasData: any[] | null = null;
  const tugasRes1 = await supabase
    .from("tugas_praktikum")
    .select(`
      id, id_kelas, deadline, izinkan_terlambat, penalti_terlambat, penalti_overtime_simulasi, penalti_overtime_dokumentasi, maks_durasi_simulasi_menit, maks_durasi_dokumentasi_menit, status,
      skenario:skenario_praktikum (
        id, kode_skenario, versi, judul, jenis, status_rilis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus
      )
    `)
    .eq("status", "Aktif")
    .eq("id_kelas", studentClassId)
    .order("deadline", { ascending: true });

  if (
    tugasRes1.error &&
    /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
      String(tugasRes1.error.message || ""),
    )
  ) {
    const tugasRes2 = await supabase
      .from("tugas_praktikum")
      .select(`
        id, id_kelas, deadline, status,
        skenario:skenario_praktikum (
          id, kode_skenario, versi, judul, jenis, status_rilis, mode_rilis, profil_pasien, instruksi_tugas, data_klinis_khusus
        )
      `)
      .eq("status", "Aktif")
      .eq("id_kelas", studentClassId)
      .order("deadline", { ascending: true });
    if (tugasRes2.error) throw tugasRes2.error;
    tugasData = tugasRes2.data;
  } else {
    if (tugasRes1.error) throw tugasRes1.error;
    tugasData = tugasRes1.data;
  }

  // Utamakan tenggat (deadline terdekat), lalu sesi yang sedang berjalan
  return (tugasData || [])
    .map((t: any) => {
      const s = Array.isArray(t.skenario) ? t.skenario[0] : t.skenario;
      if (!s?.id) return null;
      // Sembunyikan tugas dari daftar aktif jika skenarionya sudah diarsipkan/draft
      const stRilis = String(s.status_rilis || "rilis").toLowerCase();
      if (stRilis !== "rilis") return null;
      const isCompleted = completedPracticumSet.has(s.id);
      const hasActiveSession = !isCompleted && activeSessionStartedAt.has(s.id);
      const deadlineTs = t.deadline ? new Date(t.deadline).getTime() : Number.POSITIVE_INFINITY;
      return {
        item: {
          id: s.id,
          tugasId: t.id,
          category: normalizeCategory(s.jenis),
          modes: (() => {
            const rawM: CaseMode[] = Array.isArray(s.mode_rilis)
              ? s.mode_rilis.filter(
                  (m: unknown): m is CaseMode => m === "praktikum" || m === "mandiri",
                )
              : [];
            return rawM.includes("praktikum") ? rawM : [...rawM, "praktikum"];
          })(),
          estimatedMinutes: "~15 - 20 Menit",
          patientName: extractNama(s.profil_pasien),
          patientMeta: extractMeta(s.profil_pasien),
          diagnosis: extractDiagnosis(s.data_klinis_khusus, s.judul),
          focus: str(s.instruksi_tugas) || DEFAULT_INSTRUKSI[normalizeCategory(s.jenis)],
          deadline: t.deadline,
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
        activeTs: activeSessionStartedAt.get(s.id) ?? -1,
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
}

function buildBriefPayloadFromRow(row: Record<string, unknown>): Record<string, unknown> {
  const jenis = str(row.jenis).toLowerCase();
  const profil = isObj(row.profil_pasien) ? row.profil_pasien : {};
  const klinis = isObj(row.data_klinis_khusus) ? row.data_klinis_khusus : {};

  const akutSrc = isObj(klinis.resep_akut) ? klinis.resep_akut : klinis;
  const kronisSrc = isObj(klinis.resep_kronis) ? klinis.resep_kronis : klinis;

  const modesRaw = Array.isArray(row.mode_rilis) ? row.mode_rilis : [];

  return {
    id: str(row.id),
    kode: str(row.kode_skenario),
    judul: str(row.judul),
    jenis,
    modes: modesRaw,
    fokus_kie: str(row.fokus_kie),
    instruksi: str(row.instruksi_tugas),
    kalimat: str(row.kalimat_pembuka),
    pasien: {
      nama: str(profil.nama_pasien) || str(profil.nama) || "Pasien",
      kategori_usia: str(profil.kategori_usia),
      jk: str(profil.jenis_kelamin) || str(profil.jk),
    },
    resep:
      jenis === "resep_akut"
        ? {
            klinik: str(akutSrc.klinik),
            alamat: str(akutSrc.alamat),
            dokter: str(akutSrc.dokter),
            poli: str(akutSrc.poli),
            tanggal: str(akutSrc.tanggal),
            items: Array.isArray(akutSrc.items) ? akutSrc.items : undefined,
            obat: str(akutSrc.obat),
            jumlah: str(akutSrc.jumlah),
            signa: str(akutSrc.signa),
          }
        : undefined,
    resep_kronis:
      jenis === "resep_kronis"
        ? {
            klinik: str(kronisSrc.klinik),
            alamat: str(kronisSrc.alamat),
            dokter: str(kronisSrc.dokter),
            tanggal: str(kronisSrc.tanggal),
            obat_utama: str(kronisSrc.obat_utama) || str(kronisSrc.dosis_sediaan),
            aturan_pakai: str(kronisSrc.aturan_pakai),
            status_resep: str(kronisSrc.status_resep),
            status_kunjungan: str(kronisSrc.status_kunjungan),
            ketentuan_iter: str(kronisSrc.ketentuan_iter),
            pengambilan_saat_ini: str(kronisSrc.pengambilan_saat_ini),
            unit_layanan: str(kronisSrc.unit_layanan),
          }
        : undefined,
  };
}

async function checkHasActiveSession(skenarioId: string, mode: CaseMode): Promise<boolean> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const { data: profil } = await supabase
      .from("pengguna")
      .select("id")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (!profil?.id) return false;

    const { data: running } = await supabase
      .from("sesi_simulasi")
      .select("id")
      .eq("id_mahasiswa", profil.id)
      .eq("id_skenario", skenarioId)
      .eq("mode", mode)
      .eq("status_evaluasi", "berjalan")
      .limit(1);

    if (running && running.length > 0) return true;

    try {
      const histRes = await fetchStudentHistoryApi(profil.id);
      return histRes.items.some(
        (it) =>
          it.id_skenario === skenarioId &&
          it.mode === mode &&
          it.status_evaluasi === "berjalan",
      );
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

async function checkIsStudentClassArchived(): Promise<boolean> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    let profil: any = null;
    const p1 = await supabase
      .from("pengguna")
      .select("peran, id_kelas, kelas!pengguna_id_kelas_fkey (id, status, is_active)")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (p1.error) {
      const p2 = await supabase
        .from("pengguna")
        .select("peran, id_kelas, kelas!pengguna_id_kelas_fkey (id, is_active)")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      profil = p2.data;
    } else {
      profil = p1.data;
    }
    if (!profil || profil.peran !== "mahasiswa") return false;
    if (!profil.id_kelas) return true;
    const kls = Array.isArray(profil.kelas) ? profil.kelas[0] : profil.kelas;
    if (!kls) return false;
    const kst = String(kls.status || "").trim().toLowerCase();
    return kst === "arsip" || (kst !== "aktif" && kls.is_active === false);
  } catch {
    return false;
  }
}

async function checkHasCompletedPracticum(skenarioId: string): Promise<boolean> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const { data: profil } = await supabase
      .from("pengguna")
      .select("id")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (!profil?.id) return false;

    const { data: finished } = await supabase
      .from("sesi_simulasi")
      .select("id")
      .eq("id_mahasiswa", profil.id)
      .eq("id_skenario", skenarioId)
      .eq("mode", "praktikum")
      .in("status_evaluasi", [...PRACTICUM_COMPLETED_STATUSES])
      .limit(1);

    if (finished && finished.length > 0) return true;

    try {
      const histRes = await fetchStudentHistoryApi(profil.id);
      return histRes.items.some(
        (it) =>
          it.id_skenario === skenarioId &&
          it.mode === "praktikum" &&
          (PRACTICUM_COMPLETED_STATUSES as readonly string[]).includes(it.status_evaluasi),
      );
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

async function checkPracticumDeadlineStatus(
  skenarioId: string,
  tugasId?: string | null,
): Promise<{
  isAssigned: boolean;
  isBlocked: boolean;
  deadline?: string;
  izinkanTerlambat?: boolean;
  penaltiTerlambat?: number;
  penaltiOvertimeSimulasi?: number;
  penaltiOvertimeDokumentasi?: number;
  maksDurasiSimulasiMenit?: number;
  maksDurasiDokumentasiMenit?: number;
}> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { isAssigned: false, isBlocked: false };

    const { data: profil } = await supabase
      .from("pengguna")
      .select("peran, id_kelas")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (!profil || profil.peran !== "mahasiswa") {
      return { isAssigned: true, isBlocked: false };
    }
    if (!profil.id_kelas) {
      return { isAssigned: false, isBlocked: false };
    }

    let row: any = null;
    const baseQ1 = supabase
      .from("tugas_praktikum")
      .select(
        "deadline, izinkan_terlambat, penalti_terlambat, penalti_overtime_simulasi, penalti_overtime_dokumentasi, maks_durasi_simulasi_menit, maks_durasi_dokumentasi_menit",
      )
      .eq("id_kelas", profil.id_kelas)
      .eq("id_skenario", skenarioId)
      .eq("status", "Aktif");
    const t1 = await (tugasId ? baseQ1.eq("id", tugasId) : baseQ1)
      .order("deadline", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (
      t1.error &&
      /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
        String(t1.error.message || ""),
      )
    ) {
      const baseQ2 = supabase
        .from("tugas_praktikum")
        .select("deadline")
        .eq("id_kelas", profil.id_kelas)
        .eq("id_skenario", skenarioId)
        .eq("status", "Aktif");
      const t2 = await (tugasId ? baseQ2.eq("id", tugasId) : baseQ2)
        .order("deadline", { ascending: false })
        .limit(1)
        .maybeSingle();
      row = t2.data;
    } else {
      row = t1.data;
    }

    if (!row) return { isAssigned: false, isBlocked: false };
    const deadlineTs = row.deadline ? new Date(row.deadline).getTime() : NaN;
    const allowLate = Boolean(row.izinkan_terlambat);
    const isBlocked = Number.isFinite(deadlineTs) && Date.now() > deadlineTs && !allowLate;
    return {
      isAssigned: true,
      isBlocked,
      deadline: row.deadline ? String(row.deadline) : undefined,
      izinkanTerlambat: allowLate,
      penaltiTerlambat: typeof row.penalti_terlambat === "number" ? row.penalti_terlambat : 5,
      penaltiOvertimeSimulasi:
        typeof row.penalti_overtime_simulasi === "number" ? row.penalti_overtime_simulasi : 3,
      penaltiOvertimeDokumentasi:
        typeof row.penalti_overtime_dokumentasi === "number"
          ? row.penalti_overtime_dokumentasi
          : 3,
      maksDurasiSimulasiMenit:
        typeof row.maks_durasi_simulasi_menit === "number" ? row.maks_durasi_simulasi_menit : 10,
      maksDurasiDokumentasiMenit:
        typeof row.maks_durasi_dokumentasi_menit === "number"
          ? row.maks_durasi_dokumentasi_menit
          : 3,
    };
  } catch {
    return { isAssigned: false, isBlocked: false };
  }
}

// =========================================
// 2. FETCH DETAIL KASUS (SAAT MASUK SIMULASI)
// =========================================
export async function fetchCaseDetail(
  id: string,
  mode: CaseMode,
  tugasId?: string | null,
): Promise<CaseDetail> {
  if (USE_MOCK) {
    return {} as CaseDetail;
  }

  const activeSessionPromise = checkHasActiveSession(id, mode);
  const completedPracticumPromise =
    mode === "praktikum" ? checkHasCompletedPracticum(id) : Promise.resolve(false);
  const archivedClassPromise =
    mode === "praktikum" ? checkIsStudentClassArchived() : Promise.resolve(false);
  const deadlinePromise =
    mode === "praktikum"
      ? checkPracticumDeadlineStatus(id, tugasId)
      : Promise.resolve({
          isAssigned: true as boolean,
          isBlocked: false as boolean,
          deadline: undefined,
          izinkanTerlambat: undefined,
          penaltiTerlambat: undefined,
          penaltiOvertimeSimulasi: undefined,
          penaltiOvertimeDokumentasi: undefined,
          maksDurasiSimulasiMenit: undefined,
          maksDurasiDokumentasiMenit: undefined,
        });

  const attachStatus = async (detail: CaseDetail): Promise<CaseDetail> => {
    const [hasActive, isCompleted, isArchived, dl] = await Promise.all([
      activeSessionPromise,
      completedPracticumPromise,
      archivedClassPromise,
      deadlinePromise,
    ]);
    detail.hasActiveSession = hasActive;
    detail.isPracticumCompleted = isCompleted;
    detail.isClassArchived = isArchived;
    detail.isPracticumAssigned = dl.isAssigned;
    if (dl.isAssigned && !detail.modes.includes("praktikum")) {
      detail.modes = [...detail.modes, "praktikum"];
    }
    if (dl.deadline) detail.deadline = dl.deadline;
    if (dl.izinkanTerlambat !== undefined) detail.izinkanTerlambat = dl.izinkanTerlambat;
    if (dl.penaltiTerlambat !== undefined) detail.penaltiTerlambat = dl.penaltiTerlambat;
    if (dl.penaltiOvertimeSimulasi !== undefined) {
      detail.penaltiOvertimeSimulasi = dl.penaltiOvertimeSimulasi;
    }
    if (dl.penaltiOvertimeDokumentasi !== undefined) {
      detail.penaltiOvertimeDokumentasi = dl.penaltiOvertimeDokumentasi;
    }
    if (dl.maksDurasiSimulasiMenit !== undefined) {
      detail.maksDurasiSimulasiMenit = dl.maksDurasiSimulasiMenit;
    }
    if (dl.maksDurasiDokumentasiMenit !== undefined) {
      detail.maksDurasiDokumentasiMenit = dl.maksDurasiDokumentasiMenit;
    }
    // Jika sesi sudah dimulai sebelum tenggat (hasActive), tetap boleh dilanjutkan (sesuai aturan waktu_mulai)
    detail.isDeadlineBlocked = dl.isBlocked && !hasActive;
    return detail;
  };

  // 1. Coba RPC ambil_brief_kasus terlebih dahulu
  try {
    const { data, error } = await supabase.rpc("ambil_brief_kasus", {
      p_id: id,
      p_mode: mode,
    });

    if (!error && data && isObj(data) && str(data.id)) {
      const detail = mapBrief(data);
      return attachStatus(detail);
    }
    if (error) {
      console.warn("Supabase RPC ambil_brief_kasus gagal, beralih ke fallback tabel:", error.message);
    }
  } catch (err) {
    console.warn("RPC ambil_brief_kasus exception, beralih ke fallback tabel:", err);
  }

  // 2. Fallback aman langsung ke kolom publik skenario_praktikum (status_rilis = 'rilis')
  const { data: row, error: fallbackErr } = await supabase
    .from("skenario_praktikum")
    .select(
      "id, kode_skenario, versi, judul, jenis, mode_rilis, profil_pasien, kalimat_pembuka, instruksi_tugas, data_klinis_khusus",
    )
    .eq("id", id)
    .eq("status_rilis", "rilis")
    .maybeSingle();

  if (fallbackErr || !row) {
    console.error("Fallback fetchCaseDetail gagal:", fallbackErr);
    throw new Error("Kasus tidak ditemukan");
  }

  const detail = mapBrief(buildBriefPayloadFromRow(row as Record<string, unknown>));
  return attachStatus(detail);
}