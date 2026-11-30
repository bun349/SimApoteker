import { supabase } from "@/lib/supabase";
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
    "Lakukan konseling awal dan penggalian riwayat secara menyeluruh untuk memberikan rekomendasi terapi yang rasional serta aman bagi pasien.",
  "RESEP AKUT":
    "Lakukan skrining kelayakan resep, konfirmasi riwayat alergi pada pasien, dan berikan konseling aturan pakai serta kepatuhan antibiotik hingga tuntas.",
  "RESEP KRONIS":
    "Lakukan skrining kelayakan resep kronis, verifikasi kepatuhan minum obat, dan berikan konseling serta rencana kepatuhan terapi jangka panjang.",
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
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean)
      : [];
    const signaList = str(rk.aturan_pakai)
      ? str(rk.aturan_pakai)
          .split(".")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    chronicRx = {
      facility: str(rk.klinik) || "Klinik Pratama Universitas Padjadjaran",
      address: str(rk.alamat) || "Jl. Raya Bandung-Sumedang Km. 21, Jatinangor, Sumedang",
      doctor: str(rk.dokter) || "dr. Suryo Pratomo, Sp.PD",
      rxNumber: `RX-${new Date().getFullYear()}-${str(raw.kode)}`,
      date: str(rk.tanggal) || todayLong(),
      items: obatList.map((obat, idx) => ({
        drug: obat,
        qty: "XXX",
        signa: signaList[idx] || "S 1 dd 1 tab",
      })),
      patientLine: kategoriUsia ? `${nama} (${kategoriUsia})` : nama,
      addressLine: "Sesuai Data Rekam Medis",
      stamp: "SALINAN RESEP SESUAI ASLI - CAP LEGALISIR FARMASI",
    };
  }

  const visitStatus = str(rk.status_resep) || "Rawat Jalan Rutin";
  const clinicUnit = str(rk.unit_layanan) || "Poli Penyakit Dalam";

  return {
    id: str(raw.id),
    category,
    modes: (Array.isArray(raw.modes) ? raw.modes : []).filter(
      (m): m is CaseMode => m === "praktikum" || m === "mandiri",
    ),
    patientName: nama,
    patientMeta: "",
    diagnosis: "", // sengaja kosong: tidak boleh sampai ke mahasiswa
    deadline: "",
    focus: "",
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
    refillBadge:
      category === "RESEP KRONIS" && visitStatus.includes("Iter") ? visitStatus : undefined,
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
  const activeSessionStartedAt = new Map<string, number>();
  const completedPracticumSet = new Set<string>();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: profil } = await supabase
      .from("pengguna")
      .select("id, id_kelas")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    if (profil?.id) studentId = profil.id;
    if (profil?.id_kelas) studentClassId = profil.id_kelas;

    if (studentId) {
      const { data: activeRows } = await supabase
        .from("sesi_simulasi")
        .select("id_skenario, waktu_mulai")
        .eq("id_mahasiswa", studentId)
        .eq("mode", mode)
        .eq("status_evaluasi", "berjalan")
        .order("waktu_mulai", { ascending: false });

      for (const row of (activeRows as Array<{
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
        const { data: completedRows } = await supabase
          .from("sesi_simulasi")
          .select("id_skenario")
          .eq("id_mahasiswa", studentId)
          .eq("mode", "praktikum")
          .in("status_evaluasi", [
            "selesai_otomatis",
            "perlu_ditinjau_dosen",
            "selesai_ditinjau",
          ]);

        for (const row of (completedRows as Array<{ id_skenario?: string | null }> | null) || []) {
          if (typeof row.id_skenario === "string" && row.id_skenario) {
            completedPracticumSet.add(row.id_skenario);
          }
        }
      }
    }
  }

  if (mode === "mandiri") {
    const { data, error } = await supabase
      .from("skenario_praktikum")
      .select(
        "id, kode_skenario, versi, judul, jenis, mode_rilis, profil_pasien, fokus_kie, instruksi_tugas, data_klinis_khusus, created_at",
      )
      .eq("status_rilis", "rilis")
      .contains("mode_rilis", ["mandiri"])
      .order("created_at", { ascending: false });

    if (error) throw error;

    // Utamakan yang sedang berjalan sesinya, lalu berdasarkan kebaruan skenario (created_at desc)
    return (data || [])
      .map((r: any) => {
        const hasActiveSession = activeSessionStartedAt.has(r.id);
        const createdTs = r.created_at ? new Date(r.created_at).getTime() : 0;
        return {
          item: {
            id: r.id,
            category: normalizeCategory(r.jenis),
            modes: r.mode_rilis || ["mandiri"],
            estimatedMinutes: "~10 - 15 Menit",
            patientName: extractNama(r.profil_pasien),
            patientMeta: extractMeta(r.profil_pasien),
            diagnosis: extractDiagnosis(r.data_klinis_khusus, r.judul, r.fokus_kie),
            focus: str(r.fokus_kie) || str(r.instruksi_tugas) || "Latihan KIE Mandiri",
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

  let tugasQuery = supabase
    .from("tugas_praktikum")
    .select(`
      id, id_kelas, deadline, status,
      skenario:skenario_praktikum (
        id, kode_skenario, versi, judul, jenis, status_rilis, mode_rilis, profil_pasien, fokus_kie, instruksi_tugas, data_klinis_khusus
      )
    `)
    .eq("status", "Aktif")
    .order("deadline", { ascending: true });

  if (studentClassId) {
    tugasQuery = tugasQuery.eq("id_kelas", studentClassId);
  }

  const { data, error } = await tugasQuery;
  if (error) throw error;

  // Utamakan tenggat (deadline terdekat), lalu sesi yang sedang berjalan
  return (data || [])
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
          modes: s.mode_rilis || ["praktikum"],
          estimatedMinutes: "~15 - 20 Menit",
          patientName: extractNama(s.profil_pasien),
          patientMeta: extractMeta(s.profil_pasien),
          diagnosis: extractDiagnosis(s.data_klinis_khusus, s.judul, s.fokus_kie),
          focus: str(s.fokus_kie) || str(s.instruksi_tugas) || "Ujian Praktikum KIE",
          deadline: t.deadline,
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

    return Boolean(running && running.length > 0);
  } catch {
    return false;
  }
}

// =========================================
// 2. FETCH DETAIL KASUS (SAAT MASUK SIMULASI)
// =========================================
export async function fetchCaseDetail(id: string, mode: CaseMode): Promise<CaseDetail> {
  if (USE_MOCK) {
    return {} as CaseDetail;
  }

  const activeSessionPromise = checkHasActiveSession(id, mode);

  // 1. Coba RPC ambil_brief_kasus terlebih dahulu
  try {
    const { data, error } = await supabase.rpc("ambil_brief_kasus", {
      p_id: id,
      p_mode: mode,
    });

    if (!error && data) {
      const detail = mapBrief(data);
      detail.hasActiveSession = await activeSessionPromise;
      return detail;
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
  detail.hasActiveSession = await activeSessionPromise;
  return detail;
}