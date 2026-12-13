import { supabase } from "@/lib/supabase";

export type StatusTugas = "Aktif" | "Selesai" | "Diarsipkan";

export interface KelasDropdown {
  id: string;
  nama_kelas: string;
  kode_kelas?: string;
}

export interface SkenarioDropdown {
  id: string;
  kode_skenario: string;
  judul: string;
  versi: string;
  jenis: string;
}

export const DEFAULT_PENALTI_TERLAMBAT = 5;
export const DEFAULT_PENALTI_OVERTIME_SIMULASI = 3;
export const DEFAULT_PENALTI_OVERTIME_DOKUMENTASI = 3;
export const DEFAULT_MAKS_DURASI_SIMULASI_MENIT = 10;
export const DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT = 3;

export interface TugasPraktikum {
  id: string;
  id_skenario: string;
  id_kelas: string;
  deadline: string;
  izinkan_terlambat: boolean;
  penalti_terlambat: number;
  penalti_overtime_simulasi: number;
  penalti_overtime_dokumentasi: number;
  maks_durasi_simulasi_menit: number;
  maks_durasi_dokumentasi_menit: number;
  status: StatusTugas;
  created_at: string;
  updated_at?: string;
  skenario: {
    id: string;
    kode_skenario: string;
    judul: string;
    versi: string;
    jenis: string;
    status_rilis: string;
  };
  kelas: {
    id: string;
    nama_kelas: string;
    kode_kelas?: string;
  };
  progress: {
    selesai: number;
    totalMahasiswa: number;
    perluDitinjau: number;
    totalSesi: number;
  };
}

const COMPLETED_STATUSES = [
  "selesai_otomatis",
  "perlu_ditinjau_dosen",
  "selesai_ditinjau",
] as const;

function isKelasActiveRow(row: { status?: string | null; is_active?: boolean | null }): boolean {
  const st = String(row.status || "").trim().toLowerCase();
  if (st === "aktif" || st === "arsip") return st === "aktif";
  return row.is_active !== false;
}

/** Mengonversi nilai datetime-local (tanpa zona waktu) sebagai WIB (+07:00) ke ISO UTC secara konsisten. */
function parseDeadlineToIsoWib(raw: string): string {
  const trimmed = (raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) {
    const withSec = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
    const dWib = new Date(`${withSec}+07:00`);
    if (!Number.isNaN(dWib.getTime())) return dWib.toISOString();
  }
  return new Date(trimmed).toISOString();
}

// 1. Ambil daftar kelas AKTIF milik dosen ini (kelas.id_dosen + plotting dosen_kelas); kelas arsip tidak muncul di penugasan baru
export async function fetchKelasDosen(dosenId: string): Promise<KelasDropdown[]> {
  type KelasRow = KelasDropdown & { status?: string | null; is_active?: boolean | null };
  let rows: KelasRow[] | null = null;
  let err: unknown = null;

  const res1 = await supabase
    .from("kelas")
    .select("id, nama_kelas, kode_kelas, status, is_active")
    .eq("id_dosen", dosenId)
    .order("nama_kelas", { ascending: true });
  if (res1.error) {
    const res2 = await supabase
      .from("kelas")
      .select("id, nama_kelas, kode_kelas, is_active")
      .eq("id_dosen", dosenId)
      .order("nama_kelas", { ascending: true });
    rows = (res2.data as KelasRow[] | null) ?? null;
    err = res2.error;
  } else {
    rows = (res1.data as KelasRow[] | null) ?? null;
  }

  if (err) throw new Error("Gagal mengambil data kelas.");
  const map = new Map<string, KelasDropdown>();
  for (const k of rows || []) {
    if (k.id && isKelasActiveRow(k)) {
      map.set(String(k.id), {
        id: String(k.id),
        nama_kelas: k.nama_kelas,
        kode_kelas: k.kode_kelas,
      });
    }
  }
  try {
    const { data: dk } = await supabase
      .from("dosen_kelas")
      .select("id_kelas")
      .eq("id_dosen", dosenId);
    const extraIds = Array.from(
      new Set(
        ((dk || []) as Array<{ id_kelas?: string }>)
          .map((r) => String(r.id_kelas || ""))
          .filter((id) => id && !map.has(id)),
      ),
    );
    if (extraIds.length > 0) {
      let extraRows: KelasRow[] | null = null;
      const e1 = await supabase
        .from("kelas")
        .select("id, nama_kelas, kode_kelas, status, is_active")
        .in("id", extraIds);
      if (e1.error) {
        const e2 = await supabase
          .from("kelas")
          .select("id, nama_kelas, kode_kelas, is_active")
          .in("id", extraIds);
        extraRows = (e2.data as KelasRow[] | null) ?? null;
      } else {
        extraRows = (e1.data as KelasRow[] | null) ?? null;
      }
      for (const k of extraRows || []) {
        if (k.id && isKelasActiveRow(k)) {
          map.set(String(k.id), {
            id: String(k.id),
            nama_kelas: k.nama_kelas,
            kode_kelas: k.kode_kelas,
          });
        }
      }
    }
  } catch {
    // Abaikan jika dosen_kelas belum dapat diakses
  }
  return Array.from(map.values()).sort((a, b) => a.nama_kelas.localeCompare(b.nama_kelas));
}

// 2. Ambil seluruh skenario berstatus 'rilis' milik dosen agar bebas dipilih untuk dijadikan tugas praktikum
export async function fetchSkenarioPraktikum(dosenId: string): Promise<SkenarioDropdown[]> {
  const { data, error } = await supabase
    .from("skenario_praktikum")
    .select("id, kode_skenario, judul, versi, jenis")
    .eq("id_dosen_penyusun", dosenId)
    .eq("status_rilis", "rilis")
    .order("created_at", { ascending: false });

  if (error) throw new Error("Gagal mengambil daftar skenario.");
  return (data || []) as SkenarioDropdown[];
}

export interface TugasRingkasSkenario {
  id: string;
  id_kelas: string;
  nama_kelas: string;
  deadline: string;
  status: StatusTugas;
}

export async function fetchTugasBySkenario(skenarioId: string): Promise<TugasRingkasSkenario[]> {
  const { data, error } = await supabase
    .from("tugas_praktikum")
    .select("id, id_kelas, deadline, status, kelas:kelas (id, nama_kelas)")
    .eq("id_skenario", skenarioId)
    .neq("status", "Diarsipkan")
    .order("deadline", { ascending: true });

  if (error) return [];

  return ((data || []) as Array<Record<string, any>>).map((row) => {
    const kls = Array.isArray(row.kelas) ? row.kelas[0] : row.kelas;
    return {
      id: String(row.id),
      id_kelas: String(row.id_kelas),
      nama_kelas: String(kls?.nama_kelas || "Kelas"),
      deadline: String(row.deadline),
      status: (row.status || "Aktif") as StatusTugas,
    };
  });
}

// 3. Ambil daftar tugas yang sudah didistribusikan beserta progres pengerjaan ringkas per kelas
export async function fetchDaftarTugas(dosenId: string): Promise<TugasPraktikum[]> {
  // Ambil kelas milik dosen (kelas.id_dosen + dosen_kelas) agar tugas yang id_dosen_penugasan-nya auth.uid() tetap terbaca
  const kelasOwned = await fetchKelasDosen(dosenId);

  const kelasMap = new Map<string, { id: string; nama_kelas: string; kode_kelas?: string }>();
  for (const k of kelasOwned) {
    if (k.id) {
      kelasMap.set(String(k.id), {
        id: String(k.id),
        nama_kelas: String(k.nama_kelas || "Kelas"),
        kode_kelas: k.kode_kelas ? String(k.kode_kelas) : undefined,
      });
    }
  }
  const ownedKelasIds = Array.from(kelasMap.keys());

  const tugasById = new Map<string, Record<string, any>>();
  const selectWithLate =
    "id, id_skenario, id_kelas, deadline, izinkan_terlambat, penalti_terlambat, penalti_overtime_simulasi, penalti_overtime_dokumentasi, maks_durasi_simulasi_menit, maks_durasi_dokumentasi_menit, status, created_at, updated_at";
  const selectLegacy =
    "id, id_skenario, id_kelas, deadline, status, created_at, updated_at";

  const fetchTugasRows = async (cols: string) => {
    const queries: PromiseLike<{ data: any[] | null; error: any }>[] = [];
    if (ownedKelasIds.length > 0) {
      queries.push(
        supabase
          .from("tugas_praktikum")
          .select(cols)
          .in("id_kelas", ownedKelasIds)
          .order("created_at", { ascending: false }),
      );
    }
    queries.push(
      supabase
        .from("tugas_praktikum")
        .select(cols)
        .eq("id_dosen_penugasan", dosenId)
        .order("created_at", { ascending: false }),
    );
    return Promise.all(queries);
  };

  let results = await fetchTugasRows(selectWithLate);
  if (
    results.some(
      (r) =>
        r.error &&
        /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
          String(r.error.message || ""),
        ),
    )
  ) {
    results = await fetchTugasRows(selectLegacy);
  }
  for (const res of results) {
    if (res.error) continue;
    for (const row of (res.data || []) as Array<Record<string, any>>) {
      if (row.id && !tugasById.has(String(row.id))) {
        tugasById.set(String(row.id), row);
      }
    }
  }

  const rawRows = Array.from(tugasById.values()).sort((a, b) =>
    String(b.created_at || "").localeCompare(String(a.created_at || "")),
  );
  if (rawRows.length === 0) return [];

  const kelasIds = Array.from(
    new Set(rawRows.map((r) => String(r.id_kelas || "")).filter(Boolean)),
  );
  const skenarioIds = Array.from(
    new Set(rawRows.map((r) => String(r.id_skenario || "")).filter(Boolean)),
  );

  // Lengkapi kelas yang belum ada di kelasMap + ambil metadata skenario secara terpisah
  const missingKelasIds = kelasIds.filter((id) => !kelasMap.has(id));
  const [extraKelasRes, skenarioRes] = await Promise.all([
    missingKelasIds.length > 0
      ? supabase
          .from("kelas")
          .select("id, nama_kelas, kode_kelas, status, is_active")
          .in("id", missingKelasIds)
      : Promise.resolve({ data: [] as Record<string, any>[] }),
    skenarioIds.length > 0
      ? supabase
          .from("skenario_praktikum")
          .select("id, kode_skenario, judul, versi, jenis, status_rilis")
          .in("id", skenarioIds)
      : Promise.resolve({ data: [] as Record<string, any>[] }),
  ]);

  for (const k of (extraKelasRes.data || []) as Array<Record<string, any>>) {
    if (k.id && isKelasActiveRow(k)) {
      kelasMap.set(String(k.id), {
        id: String(k.id),
        nama_kelas: String(k.nama_kelas || "Kelas"),
        kode_kelas: k.kode_kelas ? String(k.kode_kelas) : undefined,
      });
    }
  }

  // Saring tugas dari kelas yang sudah diarsipkan agar daftar penugasan tetap fokus ke kelas aktif
  const activeClassRows = rawRows.filter((r) => !r.id_kelas || kelasMap.has(String(r.id_kelas)));
  if (activeClassRows.length === 0) return [];

  const skenarioMap = new Map<string, Record<string, any>>();
  for (const s of (skenarioRes.data || []) as Array<Record<string, any>>) {
    if (s.id) skenarioMap.set(String(s.id), s);
  }

  // Hitung jumlah mahasiswa per kelas & progres sesi praktikum (graceful bila RLS membatasi)
  const studentsByClass = new Map<string, Set<string>>();
  const classOfStudent = new Map<string, string>();

  if (kelasIds.length > 0) {
    const [{ data: mhsRows }, { data: akRows }] = await Promise.all([
      supabase
        .from("pengguna")
        .select("id, id_kelas")
        .eq("peran", "mahasiswa")
        .in("id_kelas", kelasIds),
      supabase
        .from("anggota_kelas")
        .select("id_mahasiswa, id_kelas")
        .in("id_kelas", kelasIds),
    ]);

    for (const m of (mhsRows || []) as Array<{ id: string; id_kelas: string | null }>) {
      if (!m.id_kelas) continue;
      if (!studentsByClass.has(m.id_kelas)) {
        studentsByClass.set(m.id_kelas, new Set());
      }
      studentsByClass.get(m.id_kelas)!.add(m.id);
      classOfStudent.set(m.id, m.id_kelas);
    }
    for (const ak of (akRows || []) as Array<{ id_mahasiswa: string; id_kelas: string }>) {
      if (!ak.id_kelas || !ak.id_mahasiswa) continue;
      if (!studentsByClass.has(ak.id_kelas)) {
        studentsByClass.set(ak.id_kelas, new Set());
      }
      studentsByClass.get(ak.id_kelas)!.add(ak.id_mahasiswa);
      if (!classOfStudent.has(ak.id_mahasiswa)) {
        classOfStudent.set(ak.id_mahasiswa, ak.id_kelas);
      }
    }
  }

  // Key: `${id_kelas}::${id_skenario}`
  const completedByKey = new Map<string, Set<string>>();
  const reviewByKey = new Map<string, Set<string>>();
  const startedByKey = new Map<string, Set<string>>();

  if (skenarioIds.length > 0 && classOfStudent.size > 0) {
    const studentIds = Array.from(classOfStudent.keys());
    const sesiRowsAll: Array<{
      id: string;
      id_mahasiswa: string;
      id_skenario: string;
      status_evaluasi: string;
      perlu_ditinjau_dosen: boolean;
    }> = [];
    const CHUNK = 100;
    for (let i = 0; i < studentIds.length; i += CHUNK) {
      const stuChunk = studentIds.slice(i, i + CHUNK);
      const { data: sesiRows } = await supabase
        .from("sesi_simulasi")
        .select("id, id_mahasiswa, id_skenario, status_evaluasi, perlu_ditinjau_dosen")
        .eq("mode", "praktikum")
        .in("id_skenario", skenarioIds)
        .in("id_mahasiswa", stuChunk)
        .limit(5000);
      if (sesiRows?.length) {
        sesiRowsAll.push(
          ...(sesiRows as Array<{
            id: string;
            id_mahasiswa: string;
            id_skenario: string;
            status_evaluasi: string;
            perlu_ditinjau_dosen: boolean;
          }>),
        );
      }
    }

    // Ikut hitung sesi yang dokumentasinya berstatus perlu_ditinjau_dosen agar selaras dengan Antrean & Dashboard
    const docReviewSessionIds = new Set<string>();
    const allSesiIds = sesiRowsAll.map((s) => s.id).filter(Boolean);
    for (let i = 0; i < allSesiIds.length; i += CHUNK) {
      const sChunk = allSesiIds.slice(i, i + CHUNK);
      const { data: docRows } = await supabase
        .from("penilaian_dokumentasi")
        .select("id_sesi")
        .eq("status_penilaian", "perlu_ditinjau_dosen")
        .in("id_sesi", sChunk);
      for (const dr of (docRows || []) as Array<{ id_sesi?: string }>) {
        if (dr.id_sesi) docReviewSessionIds.add(String(dr.id_sesi));
      }
    }

    for (const s of sesiRowsAll) {
      const klsId = classOfStudent.get(s.id_mahasiswa);
      if (!klsId) continue;
      const key = `${klsId}::${s.id_skenario}`;

      if (!startedByKey.has(key)) startedByKey.set(key, new Set());
      startedByKey.get(key)!.add(s.id_mahasiswa);

      if ((COMPLETED_STATUSES as readonly string[]).includes(s.status_evaluasi)) {
        if (!completedByKey.has(key)) completedByKey.set(key, new Set());
        completedByKey.get(key)!.add(s.id_mahasiswa);
      }

      const needsOralReview =
        s.status_evaluasi !== "selesai_ditinjau" &&
        (s.status_evaluasi === "perlu_ditinjau_dosen" || s.perlu_ditinjau_dosen);
      const needsDocReview = docReviewSessionIds.has(s.id);
      if (needsOralReview || needsDocReview) {
        if (!reviewByKey.has(key)) reviewByKey.set(key, new Set());
        reviewByKey.get(key)!.add(s.id_mahasiswa);
      }
    }
  }

  return activeClassRows.map((d) => {
    const sken = skenarioMap.get(String(d.id_skenario || ""));
    const kls = kelasMap.get(String(d.id_kelas || ""));
    const key = `${d.id_kelas}::${d.id_skenario}`;
    const totalMahasiswa = studentsByClass.get(String(d.id_kelas))?.size ?? 0;
    const selesai = completedByKey.get(key)?.size ?? 0;
    const perluDitinjau = reviewByKey.get(key)?.size ?? 0;
    const totalSesi = startedByKey.get(key)?.size ?? 0;

    const skenarioStatus = String(sken?.status_rilis || "rilis").toLowerCase();
    // Jika skenario induknya sudah berstatus 'arsip', otomatis kelompokkan tugas ke 'Diarsipkan'
    const effectiveStatus: StatusTugas =
      skenarioStatus === "arsip" ? "Diarsipkan" : ((d.status || "Aktif") as StatusTugas);

    return {
      id: String(d.id),
      id_skenario: String(d.id_skenario),
      id_kelas: String(d.id_kelas),
      deadline: String(d.deadline),
      izinkan_terlambat: Boolean(d.izinkan_terlambat),
      penalti_terlambat:
        typeof d.penalti_terlambat === "number" && Number.isFinite(d.penalti_terlambat)
          ? Math.max(0, Math.min(50, Math.round(d.penalti_terlambat)))
          : DEFAULT_PENALTI_TERLAMBAT,
      penalti_overtime_simulasi:
        typeof d.penalti_overtime_simulasi === "number" && Number.isFinite(d.penalti_overtime_simulasi)
          ? Math.max(0, Math.min(20, Math.round(d.penalti_overtime_simulasi)))
          : DEFAULT_PENALTI_OVERTIME_SIMULASI,
      penalti_overtime_dokumentasi:
        typeof d.penalti_overtime_dokumentasi === "number" && Number.isFinite(d.penalti_overtime_dokumentasi)
          ? Math.max(0, Math.min(20, Math.round(d.penalti_overtime_dokumentasi)))
          : DEFAULT_PENALTI_OVERTIME_DOKUMENTASI,
      maks_durasi_simulasi_menit:
        typeof d.maks_durasi_simulasi_menit === "number" && Number.isFinite(d.maks_durasi_simulasi_menit)
          ? Math.max(1, Math.min(60, Math.round(d.maks_durasi_simulasi_menit)))
          : DEFAULT_MAKS_DURASI_SIMULASI_MENIT,
      maks_durasi_dokumentasi_menit:
        typeof d.maks_durasi_dokumentasi_menit === "number" && Number.isFinite(d.maks_durasi_dokumentasi_menit)
          ? Math.max(1, Math.min(30, Math.round(d.maks_durasi_dokumentasi_menit)))
          : DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT,
      status: effectiveStatus,
      created_at: String(d.created_at),
      updated_at: d.updated_at ? String(d.updated_at) : undefined,
      skenario: {
        id: String(sken?.id || d.id_skenario),
        kode_skenario: String(sken?.kode_skenario || "-"),
        judul: String(sken?.judul || "Skenario Praktikum"),
        versi: String(sken?.versi || "0.1"),
        jenis: String(sken?.jenis || "swamedikasi"),
        status_rilis: skenarioStatus,
      },
      kelas: {
        id: String(kls?.id || d.id_kelas),
        nama_kelas: String(kls?.nama_kelas || "Kelas"),
        kode_kelas: kls?.kode_kelas,
      },
      progress: {
        selesai,
        totalMahasiswa,
        perluDitinjau,
        totalSesi,
      },
    };
  });
}

// 4. Simpan tugas baru
export async function createTugas(
  dosenId: string,
  payload: {
    id_skenario: string;
    id_kelas: string;
    deadline: string;
    izinkan_terlambat?: boolean;
    penalti_terlambat?: number;
    penalti_overtime_simulasi?: number;
    penalti_overtime_dokumentasi?: number;
    maks_durasi_simulasi_menit?: number;
    maks_durasi_dokumentasi_menit?: number;
    status?: StatusTugas;
  },
) {
  const targetStatus = payload.status || "Aktif";
  if (targetStatus === "Aktif") {
    const { data: dupRows } = await supabase
      .from("tugas_praktikum")
      .select("id")
      .eq("id_skenario", payload.id_skenario)
      .eq("id_kelas", payload.id_kelas)
      .eq("status", "Aktif")
      .limit(1);
    if ((dupRows || []).length > 0) {
      throw new Error(
        "Tugas aktif untuk skenario dan kelas ini sudah ada. Ubah deadline/pengaturan pada tugas yang sudah tersedia atau tutup tugas lama terlebih dahulu.",
      );
    }
  }

  const penaltiTerlambat = Math.max(
    0,
    Math.min(50, Math.round(payload.penalti_terlambat ?? DEFAULT_PENALTI_TERLAMBAT)),
  );
  const penaltiSim = Math.max(
    0,
    Math.min(20, Math.round(payload.penalti_overtime_simulasi ?? DEFAULT_PENALTI_OVERTIME_SIMULASI)),
  );
  const penaltiDoc = Math.max(
    0,
    Math.min(
      20,
      Math.round(payload.penalti_overtime_dokumentasi ?? DEFAULT_PENALTI_OVERTIME_DOKUMENTASI),
    ),
  );
  const maksSimMenit = Math.max(
    1,
    Math.min(60, Math.round(payload.maks_durasi_simulasi_menit ?? DEFAULT_MAKS_DURASI_SIMULASI_MENIT)),
  );
  const maksDocMenit = Math.max(
    1,
    Math.min(
      30,
      Math.round(payload.maks_durasi_dokumentasi_menit ?? DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT),
    ),
  );

  const baseRow = {
    id_skenario: payload.id_skenario,
    id_kelas: payload.id_kelas,
    deadline: parseDeadlineToIsoWib(payload.deadline),
    id_dosen_penugasan: dosenId,
    status: targetStatus,
  };
  const { error } = await supabase.from("tugas_praktikum").insert({
    ...baseRow,
    izinkan_terlambat: Boolean(payload.izinkan_terlambat),
    penalti_terlambat: penaltiTerlambat,
    penalti_overtime_simulasi: penaltiSim,
    penalti_overtime_dokumentasi: penaltiDoc,
    maks_durasi_simulasi_menit: maksSimMenit,
    maks_durasi_dokumentasi_menit: maksDocMenit,
  });

  if (error) {
    if (
      /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
        String(error.message || ""),
      )
    ) {
      const hasCustomPolicy =
        Boolean(payload.izinkan_terlambat) ||
        penaltiTerlambat !== DEFAULT_PENALTI_TERLAMBAT ||
        penaltiSim !== DEFAULT_PENALTI_OVERTIME_SIMULASI ||
        penaltiDoc !== DEFAULT_PENALTI_OVERTIME_DOKUMENTASI ||
        maksSimMenit !== DEFAULT_MAKS_DURASI_SIMULASI_MENIT ||
        maksDocMenit !== DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT;
      if (hasCustomPolicy) {
        throw new Error(
          "Kolom pengaturan durasi/penalti belum tersedia di database. Jalankan migrasi add_izinkan_terlambat_tugas.sql di Supabase terlebih dahulu.",
        );
      }
      const retry = await supabase.from("tugas_praktikum").insert(baseRow);
      if (retry.error) throw new Error("Gagal membuat tugas praktikum.");
    } else {
      throw new Error("Gagal membuat tugas praktikum.");
    }
  }

  // Pastikan mode_rilis skenario ikut menandai 'praktikum' (beserta 'mandiri' yang selalu aktif)
  try {
    await supabase
      .from("skenario_praktikum")
      .update({
        mode_rilis: ["mandiri", "praktikum"],
        updated_at: new Date().toISOString(),
      })
      .eq("id", payload.id_skenario)
      .eq("id_dosen_penyusun", dosenId);
  } catch {
    // Abaikan jika dosen bukan penyusun asli skenario; akses praktikum tetap dijamin lewat tugas_praktikum
  }
}

async function assertDosenOwnsTugas(tugasId: string, dosenId: string): Promise<{
  id: string;
  id_skenario: string;
  id_kelas: string;
}> {
  const { data: tugasRow, error: fetchErr } = await supabase
    .from("tugas_praktikum")
    .select("id, id_skenario, id_kelas, id_dosen_penugasan")
    .eq("id", tugasId)
    .maybeSingle();

  if (fetchErr || !tugasRow) {
    throw new Error("Data tugas praktikum tidak ditemukan.");
  }

  const row = tugasRow as {
    id: string;
    id_skenario: string;
    id_kelas: string;
    id_dosen_penugasan?: string | null;
  };
  if (row.id_dosen_penugasan && String(row.id_dosen_penugasan) === String(dosenId)) {
    return { id: row.id, id_skenario: row.id_skenario, id_kelas: row.id_kelas };
  }

  const ownedClasses = await fetchKelasDosen(dosenId);
  const ownsClass = ownedClasses.some((k) => String(k.id) === String(row.id_kelas));
  if (!ownsClass) {
    throw new Error("Anda tidak memiliki izin mengubah penugasan untuk kelas ini.");
  }
  return { id: row.id, id_skenario: row.id_skenario, id_kelas: row.id_kelas };
}

// 5. Ubah status (Aktif / Selesai / Diarsipkan)
export async function updateStatusTugas(id: string, dosenId: string, status: StatusTugas) {
  const currentRow = await assertDosenOwnsTugas(id, dosenId);
  if (status === "Aktif") {
    if (currentRow.id_skenario && currentRow.id_kelas) {
      const { data: dupRows } = await supabase
        .from("tugas_praktikum")
        .select("id")
        .eq("id_skenario", currentRow.id_skenario)
        .eq("id_kelas", currentRow.id_kelas)
        .eq("status", "Aktif")
        .neq("id", id)
        .limit(1);
      if ((dupRows || []).length > 0) {
        throw new Error(
          "Sudah ada tugas aktif lain untuk skenario dan kelas ini. Tutup atau arsipkan tugas aktif tersebut terlebih dahulu.",
        );
      }
    }
  }

  const { error } = await supabase
    .from("tugas_praktikum")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) throw new Error("Gagal mengubah status tugas.");
}

// 6. Ubah tenggat waktu (deadline), kebijakan keterlambatan, batas durasi, & penalti
export async function updateDeadlineTugas(
  id: string,
  dosenId: string,
  deadline: string,
  izinkanTerlambat?: boolean,
  penalties?: {
    penalti_terlambat?: number;
    penalti_overtime_simulasi?: number;
    penalti_overtime_dokumentasi?: number;
    maks_durasi_simulasi_menit?: number;
    maks_durasi_dokumentasi_menit?: number;
  },
) {
  await assertDosenOwnsTugas(id, dosenId);
  const updateBody: Record<string, unknown> = {
    deadline: parseDeadlineToIsoWib(deadline),
    updated_at: new Date().toISOString(),
  };
  if (typeof izinkanTerlambat === "boolean") {
    updateBody.izinkan_terlambat = izinkanTerlambat;
  }
  if (penalties?.penalti_terlambat !== undefined) {
    updateBody.penalti_terlambat = Math.max(0, Math.min(50, Math.round(penalties.penalti_terlambat)));
  }
  if (penalties?.penalti_overtime_simulasi !== undefined) {
    updateBody.penalti_overtime_simulasi = Math.max(
      0,
      Math.min(20, Math.round(penalties.penalti_overtime_simulasi)),
    );
  }
  if (penalties?.penalti_overtime_dokumentasi !== undefined) {
    updateBody.penalti_overtime_dokumentasi = Math.max(
      0,
      Math.min(20, Math.round(penalties.penalti_overtime_dokumentasi)),
    );
  }
  if (penalties?.maks_durasi_simulasi_menit !== undefined) {
    updateBody.maks_durasi_simulasi_menit = Math.max(
      1,
      Math.min(60, Math.round(penalties.maks_durasi_simulasi_menit)),
    );
  }
  if (penalties?.maks_durasi_dokumentasi_menit !== undefined) {
    updateBody.maks_durasi_dokumentasi_menit = Math.max(
      1,
      Math.min(30, Math.round(penalties.maks_durasi_dokumentasi_menit)),
    );
  }

  const { error } = await supabase
    .from("tugas_praktikum")
    .update(updateBody)
    .eq("id", id);

  if (error) {
    if (
      /izinkan_terlambat|penalti_terlambat|penalti_overtime|maks_durasi_|column|schema/i.test(
        String(error.message || ""),
      )
    ) {
      const hasCustomPolicy =
        Boolean(izinkanTerlambat) ||
        (penalties?.penalti_terlambat !== undefined &&
          Math.round(penalties.penalti_terlambat) !== DEFAULT_PENALTI_TERLAMBAT) ||
        (penalties?.penalti_overtime_simulasi !== undefined &&
          Math.round(penalties.penalti_overtime_simulasi) !== DEFAULT_PENALTI_OVERTIME_SIMULASI) ||
        (penalties?.penalti_overtime_dokumentasi !== undefined &&
          Math.round(penalties.penalti_overtime_dokumentasi) !== DEFAULT_PENALTI_OVERTIME_DOKUMENTASI) ||
        (penalties?.maks_durasi_simulasi_menit !== undefined &&
          Math.round(penalties.maks_durasi_simulasi_menit) !== DEFAULT_MAKS_DURASI_SIMULASI_MENIT) ||
        (penalties?.maks_durasi_dokumentasi_menit !== undefined &&
          Math.round(penalties.maks_durasi_dokumentasi_menit) !== DEFAULT_MAKS_DURASI_DOKUMENTASI_MENIT);
      if (hasCustomPolicy) {
        throw new Error(
          "Kolom pengaturan durasi/penalti belum tersedia di database. Jalankan migrasi add_izinkan_terlambat_tugas.sql di Supabase terlebih dahulu.",
        );
      }
      const retry = await supabase
        .from("tugas_praktikum")
        .update({
          deadline: updateBody.deadline,
          updated_at: updateBody.updated_at,
        })
        .eq("id", id);
      if (retry.error) throw new Error("Gagal memperbarui batas waktu tugas.");
      return;
    }
    throw new Error("Gagal memperbarui batas waktu tugas.");
  }
}

// 7. Hapus tugas praktikum secara permanen (hanya jika belum ada mahasiswa yang memulai/menyelesaikan sesi)
export async function deleteTugas(id: string, dosenId: string) {
  // Verifikasi kepemilikan dosen & status penggunaan di database sebelum hard delete
  const tugasRow = await assertDosenOwnsTugas(id, dosenId);

  const [{ data: mhsRows }, { data: akRows }] = await Promise.all([
    supabase
      .from("pengguna")
      .select("id")
      .eq("peran", "mahasiswa")
      .eq("id_kelas", tugasRow.id_kelas),
    supabase
      .from("anggota_kelas")
      .select("id_mahasiswa")
      .eq("id_kelas", tugasRow.id_kelas),
  ]);

  const studentIdSet = new Set<string>();
  for (const m of (mhsRows || []) as Array<{ id: string }>) {
    if (m.id) studentIdSet.add(m.id);
  }
  for (const ak of (akRows || []) as Array<{ id_mahasiswa: string }>) {
    if (ak.id_mahasiswa) studentIdSet.add(ak.id_mahasiswa);
  }
  const studentIds = Array.from(studentIdSet);
  if (studentIds.length > 0) {
    for (let i = 0; i < studentIds.length; i += 100) {
      const chunk = studentIds.slice(i, i + 100);
      const { data: existingSessions } = await supabase
        .from("sesi_simulasi")
        .select("id")
        .eq("mode", "praktikum")
        .eq("id_skenario", tugasRow.id_skenario)
        .in("id_mahasiswa", chunk)
        .limit(1);

      if ((existingSessions || []).length > 0) {
        throw new Error(
          "Tugas tidak dapat dihapus permanen karena sudah ada mahasiswa yang memulai atau menyelesaikan simulasi. Gunakan fitur Arsipkan Tugas agar riwayat nilai tetap aman.",
        );
      }
    }
  }

  const { error } = await supabase
    .from("tugas_praktikum")
    .delete()
    .eq("id", id);

  if (error) throw new Error("Gagal menghapus tugas praktikum.");
}
