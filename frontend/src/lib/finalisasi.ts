export const MIN_KOM = 10; // PaCT minimal 10%
export const MAX_KOM = 50; // Klinis minimal 50%
export const DEFAULT_KOM = 20;

export const PRESETS = [
  { kom: 15, label: "15% : 85%" },
  { kom: 20, label: "20% : 80% (Standar)" },
  { kom: 30, label: "30% : 70%" },
];

export type ModeRilis = "praktikum" | "mandiri";
export const MODES: { key: ModeRilis; title: string; desc: string; locked?: boolean }[] = [
  {
    key: "mandiri",
    title: "Katalog Latihan Mandiri",
    desc: "Otomatis aktif. Tidak dinilai resmi, mahasiswa tetap mendapat umpan balik.",
    locked: true,
  },
  {
    key: "praktikum",
    title: "Tugas Praktikum Terjadwal",
    desc: "Opsional. Dinilai resmi dan dapat ditinjau oleh dosen.",
  },
];

export interface Step8AssignmentForm {
  kelasIds: string[];
  deadline: string;
  jadwalkanSekarang: boolean;
  izinkanTerlambat: boolean;
  penaltiTerlambat: number;
  penaltiOvertimeSimulasi: number;
  penaltiOvertimeDokumentasi: number;
  maksDurasiSimulasiMenit: number;
  maksDurasiDokumentasiMenit: number;
}

export interface Step8Form {
  kom: number;
  modes: ModeRilis[];
  praktikumAssignment: Step8AssignmentForm;
}

export function normalizeModes(modes?: string[] | null): ModeRilis[] {
  const valid = (modes ?? []).filter(
    (m): m is ModeRilis => m === "praktikum" || m === "mandiri",
  );
  return valid.includes("praktikum") ? ["mandiri", "praktikum"] : ["mandiri"];
}

export function parseStep8(kom: number, modes: string[]): Step8Form {
  const k = Number.isFinite(kom) ? kom : DEFAULT_KOM;
  return {
    kom: Math.min(MAX_KOM, Math.max(MIN_KOM, Math.round(k / 5) * 5)),
    modes: normalizeModes(modes),
    praktikumAssignment: {
      kelasIds: [],
      deadline: "",
      jadwalkanSekarang: true,
      izinkanTerlambat: false,
      penaltiTerlambat: 5,
      penaltiOvertimeSimulasi: 3,
      penaltiOvertimeDokumentasi: 3,
      maksDurasiSimulasiMenit: 10,
      maksDurasiDokumentasiMenit: 3,
    },
  };
}

export const klinisOf = (kom: number) => 100 - kom;
export const rasioOk = (kom: number) => kom >= MIN_KOM && kom <= MAX_KOM;

// 0.1 -> 1.0 saat pertama kali dirilis; versi lain dipertahankan
export const targetVersi = (v: string) => (/^0\./.test(v) ? "1.0" : v);

export function step8Checks(f: Step8Form, allStepsOk: boolean, hasKelas = true) {
  const rasio = rasioOk(f.kom);
  const isPraktikum = f.modes.includes("praktikum");
  const needsSchedule = isPraktikum && f.praktikumAssignment.jadwalkanSekarang && hasKelas;
  const scheduleOk =
    !needsSchedule ||
    (f.praktikumAssignment.kelasIds.length > 0 &&
      f.praktikumAssignment.deadline.trim().length > 0);

  const checks = [
    { label: "Rasio Bobot Ditetapkan", ok: rasio },
    { label: "Validasi Seluruh Langkah Aman", ok: allStepsOk },
  ];

  if (needsSchedule) {
    checks.push({ label: "Kelas & Tenggat Praktikum Diisi", ok: scheduleOk });
  }

  checks.push({
    label: "Skenario Siap Diterbitkan",
    ok: rasio && allStepsOk && scheduleOk,
  });

  return checks;
}