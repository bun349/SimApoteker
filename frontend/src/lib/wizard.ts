export const TOTAL_STEPS = 8;

export const STEPS = [
  { n: 1, label: "Identitas Kasus", title: "Identitas Kasus", desc: "Kode, jenis, judul, fokus KIE, dan instruksi tugas." },
  { n: 2, label: "Profil Pasien", title: "Profil Pasien Virtual", desc: "Data pasien, gaya bicara, dan kalimat pembuka." },
  { n: 3, label: "Data Klinis", title: "Data Klinis Kasus", desc: "Alergi, obat lain, kondisi penyerta, dan data klinis utama." },
  { n: 4, label: "Pemicu & Ucapan", title: "Pemicu & Ucapan Pasien", desc: "Emosi, pertanyaan, dan informasi kunci dari pasien." },
  { n: 5, label: "Kamus Istilah", title: "Kamus Istilah Medis", desc: "Istilah medis dan padanan bahasa awamnya." },
  { n: 6, label: "Kunci Konten", title: "Kunci Konten Klinis", desc: "Butir penilaian klinis, poin wajib, dan bobotnya." },
  { n: 7, label: "Kesalahan Kritis", title: "Kesalahan Kritis & Penalti", desc: "Kesalahan fatal yang mengurangi nilai mahasiswa." },
  { n: 8, label: "Bobot & Terbitkan", title: "Bobot Nilai & Terbitkan", desc: "Atur bobot nilai, penugasan praktikum, lalu terbitkan skenario." },
] as const;

export type StepState = "current" | "done" | "open" | "locked";

// maxStep = nilai progres_langkah (batas tertinggi yang boleh dibuka)
export function stepState(n: number, current: number, maxStep: number, allDone = false): StepState {
  if (n === current) return "current";
  if (n > maxStep) return "locked";
  return allDone || n < maxStep ? "done" : "open";
}

export const completedCount = (maxStep: number, current: number, currentValid: boolean) =>
  maxStep - 1 + (current === maxStep && currentValid ? 1 : 0);

export type FormulirDokumentasiOption = "Formulir 5" | "Formulir 7";

export const FORMULIR_DOKUMENTASI_OPTIONS: ReadonlyArray<{
  value: FormulirDokumentasiOption;
  label: string;
  desc: string;
}> = [
  {
    value: "Formulir 5",
    label: "Formulir 5 (Catatan Pengobatan Pasien)",
    desc: "Pencatatan identitas pasien, dokter, obat/dosis, dan instruksi penggunaan.",
  },
  {
    value: "Formulir 7",
    label: "Formulir 7 (Dokumentasi Konseling)",
    desc: "Pencatatan keluhan/diagnosis, riwayat alergi, obat penyerta, dan edukasi tindak lanjut.",
  },
];

export function normalizeFormulirDokumentasi(raw: unknown): FormulirDokumentasiOption[] {
  if (!Array.isArray(raw)) return [];
  const allowed: FormulirDokumentasiOption[] = ["Formulir 5", "Formulir 7"];
  const out: FormulirDokumentasiOption[] = [];
  for (const item of raw) {
    if (typeof item === "string" && allowed.includes(item as FormulirDokumentasiOption)) {
      const typed = item as FormulirDokumentasiOption;
      if (!out.includes(typed)) out.push(typed);
    }
  }
  return out;
}

export function getDefaultDokumentasiConfig(jenis?: string | null): {
  wajibDokumentasi: boolean;
  formulirDokumentasi: FormulirDokumentasiOption[];
} {
  const low = (jenis || "").trim().toLowerCase();
  if (low.includes("kronis")) {
    return { wajibDokumentasi: true, formulirDokumentasi: ["Formulir 5", "Formulir 7"] };
  }
  if (low.includes("akut") || low.includes("resep")) {
    return { wajibDokumentasi: true, formulirDokumentasi: ["Formulir 5"] };
  }
  return { wajibDokumentasi: false, formulirDokumentasi: [] };
}

// Langkah 1
export interface Step1Form {
  kode: string;
  jenis: string;
  judul: string;
  fokusKie: string;
  instruksiTugas: string;
  wajibDokumentasi: boolean;
  formulirDokumentasi: FormulirDokumentasiOption[];
}
export const KODE_RE = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/; // contoh: SW-02
export const KODE_MAX = 30;
export const JUDUL_MIN = 5;
export const JUDUL_MAX = 160;
export const FOKUS_KIE_MAX = 1200;
export const INSTRUKSI_TUGAS_MAX = 1000;

export interface InstruksiTugasTemplate {
  peran: string;
  poin: string[];
}

export const DEFAULT_INSTRUKSI_TUGAS: Record<string, InstruksiTugasTemplate> = {
  Swamedikasi: {
    peran:
      "Anda apoteker di apotek yang melayani pasien swamedikasi dengan keluhan [sebutkan keluhan]. Gali informasi secara sistematis dan berikan rekomendasi terapi yang aman.",
    poin: [
      "Penggalian keluhan, durasi, dan obat yang sudah dicoba",
      "Riwayat alergi, penyakit penyerta, dan obat rutin",
      "Rekomendasi terapi yang tepat atau rujukan dokter",
      "Aturan pakai, dosis, dan lama penggunaan obat",
      "Efek samping dan tanda bahaya (red flags)",
      "Edukasi non-farmakologis dan penyimpanan obat",
    ],
  },
  "Resep Akut": {
    peran:
      "Anda apoteker di apotek yang menyerahkan obat resep akut kepada [Nama Pasien] untuk keluhan [sebutkan keluhan]. Lakukan pelayanan KIE secara sistematis.",
    poin: [
      "Pemahaman awal lewat Three Prime Questions",
      "Riwayat alergi dan obat penyerta",
      "Aturan pakai dan pentingnya kepatuhan",
      "Efek samping dan tanda bahaya",
      "Kapan kembali ke dokter",
      "Cara penyimpanan obat",
    ],
  },
  "Resep Kronis": {
    peran:
      "Anda apoteker di apotek yang melayani pasien tebus ulang terapi kronis [sebutkan kondisi]. Lakukan evaluasi terapi dan KIE secara sistematis.",
    poin: [
      "Evaluasi cara minum obat dan hasil kontrol terakhir",
      "Kendala kepatuhan, efek samping, dan obat lain/herbal",
      "Penegasan kepatuhan terapi jangka panjang",
      "Penanganan interaksi obat atau penyesuaian jadwal",
      "Edukasi gaya hidup dan pemantauan mandiri",
      "Jadwal kontrol ulang dan tanda bahaya",
    ],
  },
};

export function getDefaultInstruksiTugas(jenis?: string | null): InstruksiTugasTemplate {
  const low = (jenis || "").trim().toLowerCase();
  if (low.includes("kronis")) return DEFAULT_INSTRUKSI_TUGAS["Resep Kronis"];
  if (low.includes("akut") || low.includes("resep")) return DEFAULT_INSTRUKSI_TUGAS["Resep Akut"];
  return DEFAULT_INSTRUKSI_TUGAS.Swamedikasi;
}

export const DEFAULT_FOKUS_KIE: Record<string, string[]> = {
  Swamedikasi: [
    "Menggali keluhan utama, durasi, riwayat alergi, penyakit penyerta, serta obat/suplemen rutin sebelum merekomendasikan terapi.",
    "Mengidentifikasi masalah terkait obat atau tanda bahaya (red flags) yang memerlukan penolakan obat atau rujukan ke dokter [sebutkan kondisi/interaksi kunci].",
    "Memberikan keputusan terapi yang aman dan tepat (rekomendasi obat/dosis/lama pakai atau terapi non-farmakologis) [sebutkan terapi utama].",
    "Mengedukasi efek samping, tanda bahaya yang mengharuskan pasien segera ke dokter, serta cara penyimpanan obat.",
  ],
  "Resep Akut": [
    "Menggali pemahaman awal pasien melalui Three Prime Questions, riwayat alergi, dan obat penyerta.",
    "Menjelaskan aturan pakai, dosis, cara penggunaan sediaan khusus (bila ada), serta pentingnya kepatuhan hingga terapi selesai [sebutkan obat utama].",
    "Mendeteksi dan mengantisipasi potensi interaksi obat, kontraindikasi, atau kesalahan penggunaan [sebutkan risiko kunci].",
    "Mengedukasi efek samping yang mungkin timbul, tanda bahaya, kapan harus kembali ke dokter, dan cara penyimpanan obat.",
  ],
  "Resep Kronis": [
    "Mengevaluasi kepatuhan minum obat, hasil pemantauan/kontrol terakhir, keluhan efek samping, serta penggunaan obat lain/herbal.",
    "Mendeteksi dan menangani masalah terapi jangka panjang atau interaksi obat [sebutkan obat/interaksi kunci].",
    "Menegaskan kepatuhan terapi jangka panjang tanpa menghentikan obat sendiri serta edukasi gaya hidup dan pemantauan mandiri.",
    "Mengedukasi tanda bahaya, penanganan bila lupa minum obat, dan jadwal kontrol ulang ke dokter.",
  ],
};

export function getDefaultFokusKie(jenis?: string | null): string[] {
  const low = (jenis || "").trim().toLowerCase();
  if (low.includes("kronis")) return DEFAULT_FOKUS_KIE["Resep Kronis"];
  if (low.includes("akut") || low.includes("resep")) return DEFAULT_FOKUS_KIE["Resep Akut"];
  return DEFAULT_FOKUS_KIE.Swamedikasi;
}

/**
 * Memecah string `instruksi_tugas` menjadi `{ peran, poin }`.
 * Baris pertama = peran apoteker, baris berikutnya = daftar poin "Pastikan Anda Mencakup".
 * Jika kosong atau hanya 1 baris (data lama), melengkapi dengan template default sesuai kategori.
 */
export function parseInstruksiTugasStructured(
  raw?: string | null,
  jenis?: string | null,
): InstruksiTugasTemplate {
  const def = getDefaultInstruksiTugas(jenis);
  const lines = parseFokusKiePoints(raw);
  if (lines.length === 0) {
    return { peran: def.peran, poin: [...def.poin] };
  }
  if (lines.length === 1) {
    return { peran: lines[0], poin: [...def.poin] };
  }
  return {
    peran: lines[0],
    poin: lines.slice(1),
  };
}

/** Menggabungkan peran apoteker + daftar poin cakupan menjadi string multi-baris untuk database. */
export function serializeInstruksiTugasStructured(peran: string, poin: string[]): string {
  const cleanPeran = peran.replace(/[\r\n]+/g, " ").trim();
  const cleanPoin = poin
    .map((p) => p.replace(/[\r\n]+/g, " ").replace(/^\s*(?:[-•*–—]+|\d+[.)])\s*/, "").trim())
    .filter((p) => p.length > 0);
  if (!cleanPeran && cleanPoin.length === 0) return "";
  if (!cleanPeran) return cleanPoin.join("\n");
  return [cleanPeran, ...cleanPoin].join("\n");
}

/** Memecah string `fokus_kie` (format per baris / bullet / legacy) menjadi daftar poin bersih. */
export function parseFokusKiePoints(raw?: string | null): string[] {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-•*–—]+|\d+[.)])\s*/, "").trim())
    .filter((line) => line.length > 0);
}

/** Menggabungkan daftar poin Fokus KIE menjadi string multi-baris bersih untuk disimpan di database. */
export function serializeFokusKiePoints(points: string[]): string {
  return points
    .map((p) => p.replace(/[\r\n]+/g, " ").replace(/^\s*(?:[-•*–—]+|\d+[.)])\s*/, "").trim())
    .filter((p) => p.length > 0)
    .join("\n");
}

// ===== Langkah 2 =====
export interface Step2Form {
  nama: string;
  kategoriUsia: string;
  jenisKelamin: string;
  kategori: string[];
  riwayatAlergi: string;
  kondisiPenyerta: string;
  peranKomunikasi: string; // Penanda apakah yang bicara pasien sendiri atau pendamping
  gayaBicara: string;
  literasi: string;
  kalimat: string;
  memuatIk: boolean;
  // Field tambahan khusus untuk Resep Kronis
  unitLayanan: string;
  statusKunjungan: string;
  ketentuanIter: string;
  pengambilanSaatIni: string;
}

export const STATUS_KUNJUNGAN_OPSI = [
  "Pasien Baru (Resep Baru)",
  "Rawat Jalan Rutin",
  "Pasien Rujuk Balik (PRB)",
] as const;

export const KETENTUAN_ITER_OPSI = [
  "Tanpa Iter (1x tebus)",
  "Iter 1x (total 2x tebus)",
  "Iter 2x (total 3x tebus)",
  "Iter 3x (total 4x tebus)",
] as const;

export const PENGAMBILAN_ITER_OPSI = [
  "Pengambilan Awal (Resep Asli / det orig)",
  "Pengulangan ke-1 (det iter 1x)",
  "Pengulangan ke-2 (det iter 2x)",
  "Pengulangan ke-3 (det iter 3x)",
] as const;

export function getMaxIterCount(ketentuanIter?: string | null): number {
  const s = (ketentuanIter || "").trim().toLowerCase();
  if (!s || s.includes("tanpa iter")) return 0;
  const m = s.match(/iter\s*(\d+)/i);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.max(0, Math.min(3, n)) : 0;
}

export function getPengambilanIterOptions(ketentuanIter?: string | null): string[] {
  const max = getMaxIterCount(ketentuanIter);
  if (max <= 0) return [];
  return PENGAMBILAN_ITER_OPSI.slice(0, max + 1);
}

export function formatStatusResepSummary(
  statusKunjungan?: string | null,
  ketentuanIter?: string | null,
  pengambilanSaatIni?: string | null,
): string {
  const parts: string[] = [];
  const sk = (statusKunjungan || "").trim();
  const ki = (ketentuanIter || "").trim();
  const ps = (pengambilanSaatIni || "").trim();
  if (sk) parts.push(sk);
  if (ki) {
    if (getMaxIterCount(ki) > 0 && ps) {
      parts.push(`${ki} — ${ps}`);
    } else {
      parts.push(ki);
    }
  }
  return parts.join(" • ");
}

function parseLegacyStatusResep(raw: string): {
  statusKunjungan: string;
  ketentuanIter: string;
  pengambilanSaatIni: string;
} {
  const s = raw.trim();
  if (!s) return { statusKunjungan: "", ketentuanIter: "", pengambilanSaatIni: "" };
  const low = s.toLowerCase();

  let statusKunjungan = "Rawat Jalan Rutin";
  if (low.includes("baru")) statusKunjungan = "Pasien Baru (Resep Baru)";
  else if (low.includes("rujuk balik") || low.includes("prb")) statusKunjungan = "Pasien Rujuk Balik (PRB)";

  let ketentuanIter = "Tanpa Iter (1x tebus)";
  let pengambilanSaatIni = "";
  if (low.includes("iter 3")) {
    ketentuanIter = "Iter 3x (total 4x tebus)";
    pengambilanSaatIni = PENGAMBILAN_ITER_OPSI[0];
  } else if (low.includes("iter 2")) {
    ketentuanIter = "Iter 2x (total 3x tebus)";
    pengambilanSaatIni = low.includes("ke-2") ? PENGAMBILAN_ITER_OPSI[2] : PENGAMBILAN_ITER_OPSI[0];
  } else if (low.includes("iter 1")) {
    ketentuanIter = "Iter 1x (total 2x tebus)";
    pengambilanSaatIni = low.includes("ke-1") ? PENGAMBILAN_ITER_OPSI[1] : PENGAMBILAN_ITER_OPSI[0];
  }

  return { statusKunjungan, ketentuanIter, pengambilanSaatIni };
}

export const KALIMAT_MAX = 180;
export const KALIMAT_MIN = 10;

export const JENIS_KELAMIN = ["Laki-laki", "Perempuan"];

export const KATEGORI_USIA = ["Balita", "Anak-anak", "Remaja", "Dewasa", "Lansia"];

export const PERAN_KOMUNIKASI = ["Pasien", "Pendamping (Keluarga/Kerabat)"];

export const KATEGORI_KHUSUS = [
  { key: "pediatri", label: "Pediatri", hint: "(<18 th)" },
  { key: "geriatri", label: "Geriatri", hint: "(≥60 th)" },
  { key: "ibu_hamil_menyusui", label: "Ibu Hamil & Menyusui", hint: "" },
  { key: "gangguan_fungsi_organ", label: "Gangguan Fungsi Hati/Ginjal", hint: "" },
  { key: "penyakit_kronis", label: "Penyakit Kronis", hint: "" },
  { key: "indeks_terapi_sempit", label: "Pengguna Obat Indeks Terapi Sempit", hint: "" },
  { key: "polifarmasi", label: "Polifarmasi (>5 macam obat)", hint: "" },
];

// value = yang disimpan di database, label = yang tampil
export const GAYA_BICARA = [
  { value: "Normal dan koperatif", label: "Normal & Koperatif" },
  { value: "Cemas dan peragu", label: "Cemas & Peragu (Sering bertanya ulang)" },
  { value: "Singkat dan pasif", label: "Singkat & Pasif (Menjawab seperlunya)" },
  { value: "Banyak bicara", label: "Banyak Bicara (Sering keluar topik)" },
  { value: "Tidak sabar", label: "Tidak Sabar (Terburu-buru)" },
  { value: "LAINNYA", label: "Lainnya (Ketik gaya bicara spesifik...)" },
];

export const LITERASI = [
  { value: "Awam", label: "Awam (Tidak paham istilah medis)" },
  { value: "Sedang", label: "Sedang (Paham istilah awam)" },
  { value: "Tinggi", label: "Tinggi (Paham istilah medis)" },
];

export interface Step2ExtraInput {
  riwayatAlergi?: string;
  kondisiPenyerta?: string;
}

/**
 * PARSING DARI DATABASE KE FORM
 * Menyertakan parameter `dataKlinis` karena untuk resep kronis,
 * info unitLayanan dan statusKunjungan disimpan di sana.
 */
export function parseStep2(
  profil: Record<string, unknown>,
  kalimat: string,
  dataKlinis: unknown = {},
  extra: Step2ExtraInput = {},
): Step2Form {
  const str = (k: string, d = "") => (typeof profil[k] === "string" ? (profil[k] as string) : d);

  const klinisObj =
    dataKlinis && typeof dataKlinis === "object" && !Array.isArray(dataKlinis)
      ? (dataKlinis as Record<string, unknown>)
      : {};
  const rkData =
    klinisObj.resep_kronis && typeof klinisObj.resep_kronis === "object" && !Array.isArray(klinisObj.resep_kronis)
      ? (klinisObj.resep_kronis as Record<string, unknown>)
      : {};

  const legacyStatus = typeof rkData.status_resep === "string" ? rkData.status_resep : "";
  const parsedLegacy = parseLegacyStatusResep(legacyStatus);
  const statusKunjungan =
    typeof rkData.status_kunjungan === "string" && rkData.status_kunjungan.trim()
      ? rkData.status_kunjungan
      : parsedLegacy.statusKunjungan;
  const ketentuanIter =
    typeof rkData.ketentuan_iter === "string" && rkData.ketentuan_iter.trim()
      ? rkData.ketentuan_iter
      : parsedLegacy.ketentuanIter;
  const pengambilanSaatIni =
    typeof rkData.pengambilan_saat_ini === "string" && rkData.pengambilan_saat_ini.trim()
      ? rkData.pengambilan_saat_ini
      : getMaxIterCount(ketentuanIter) > 0
        ? parsedLegacy.pengambilanSaatIni
        : "";

  return {
    nama: str("nama_pasien"),
    kategoriUsia: str("kategori_usia"),
    jenisKelamin: str("jenis_kelamin", "Laki-laki"),
    kategori: Array.isArray(profil.kategori_khusus)
      ? profil.kategori_khusus.filter((x): x is string => typeof x === "string")
      : [],
    riwayatAlergi: typeof extra.riwayatAlergi === "string" ? extra.riwayatAlergi : "",
    kondisiPenyerta: typeof extra.kondisiPenyerta === "string" ? extra.kondisiPenyerta : "",
    peranKomunikasi: str("peran_komunikasi", PERAN_KOMUNIKASI[0]),
    gayaBicara: str("gaya_bicara", GAYA_BICARA[0].value),
    literasi: str("literasi_kesehatan", LITERASI[0].value),
    kalimat,
    memuatIk: profil.kalimat_memuat_ik === true,
    unitLayanan: typeof rkData.unit_layanan === "string" ? rkData.unit_layanan : "",
    statusKunjungan,
    ketentuanIter,
    pengambilanSaatIni,
  };
}

/**
 * MENGGABUNGKAN (BUILD) KE DATABASE UNTUK OBJEK profil_pasien
 */
export function buildProfil(existing: Record<string, unknown>, f: Step2Form): Record<string, unknown> {
  // Jika sebelumnya ada kunci "usia" atau "pekerjaan" di draft lama, kita hapus agar database bersih
  const { usia, pekerjaan, ...rest } = existing;

  return {
    ...rest,
    nama_pasien: f.nama.trim(),
    kategori_usia: f.kategoriUsia,
    jenis_kelamin: f.jenisKelamin,
    kategori_khusus: f.kategori,
    peran_komunikasi: f.peranKomunikasi,
    gaya_bicara: f.gayaBicara,
    literasi_kesehatan: f.literasi,
    kalimat_memuat_ik: f.memuatIk,
  };
}

/**
 * FUNGSI VALIDASI UNTUK TOMBOL "LANJUT"
 * - Resep Akut: tidak memerlukan kalimat pembuka pasien (apoteker yang membuka percakapan).
 * - Resep Kronis: unit layanan dan status kunjungan wajib diisi.
 */
export const step2Checks = (f: Step2Form, jenisSkenario: string) => {
  const isResepKronis = jenisSkenario === "resep_kronis" || jenisSkenario === "RESEP KRONIS";
  const isResepAkut = jenisSkenario === "resep_akut" || jenisSkenario === "RESEP AKUT";

  const checks = [
    {
      label: "Demografi Pasien Lengkap",
      ok: f.nama.trim().length >= 2 && !!f.kategoriUsia && !!f.jenisKelamin,
    },
    { label: "Persona Komunikasi Ditetapkan", ok: !!f.peranKomunikasi && !!f.gayaBicara && !!f.literasi },
  ];

  if (!isResepAkut) {
    checks.push({
      label: "Kalimat Pembuka & Pemicu Disusun",
      ok: f.kalimat.trim().length >= KALIMAT_MIN,
    });
  }

  if (isResepKronis) {
    const needsIterPos = getMaxIterCount(f.ketentuanIter) > 0;
    checks.push({
      label: "Konteks Pelayanan Resep Dilengkapi",
      ok:
        !!f.unitLayanan &&
        !!f.statusKunjungan &&
        !!f.ketentuanIter &&
        (!needsIterPos || !!f.pengambilanSaatIni),
    });
  }

  return checks;
};