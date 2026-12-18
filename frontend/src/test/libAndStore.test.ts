import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock supabase client before importing modules that reference it
const { mockAuth, mockFrom } = vi.hoisted(() => ({
  mockAuth: {
    signInWithPassword: vi.fn(),
    signOut: vi.fn(async () => ({ error: null })),
    getSession: vi.fn(async () => ({ data: { session: null } })),
    onAuthStateChange: vi.fn(() => ({
      data: { subscription: { unsubscribe: vi.fn() } },
    })),
    resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    updateUser: vi.fn(async () => ({ error: null })),
  },
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: mockAuth,
    from: mockFrom,
  },
}));

import { isUnpadEmail, isValidEmail, signIn } from "@/api/auth";
import { getDeadlineInfo, getUpcomingDeadlines } from "@/lib/deadline";
import {
  DEFAULT_KOM,
  klinisOf,
  normalizeModes,
  parseStep8,
  step8Checks,
  targetVersi,
} from "@/lib/finalisasi";
import { duplicateKeys, newRow as newKamusRow, parseCsv, step5Checks } from "@/lib/kamus";
import {
  DEFAULT_MANDIRI_TIMER_CONFIG,
  loadMandiriTimerConfig,
  loadSessionTimerSnapshot,
  normalizeMandiriTimerConfig,
  saveMandiriTimerConfig,
  saveSessionTimerSnapshot,
} from "@/lib/mandiriTimer";
import {
  GLOBAL,
  buildKesalahan,
  maxPenalty,
  newRow as newPenaltiRow,
  step7Checks,
} from "@/lib/penalti";
import {
  formatClinicalStatusLabel,
  formatPactLevelLabel,
  formatPlainItemReason,
  formatPlainReviewReason,
  sanitizeTechnicalText,
} from "@/lib/raporFormatters";
import { homeFor, roleLabel } from "@/lib/roles";
import { newRow as newRubrikRow, step6Checks } from "@/lib/rubrik";
import {
  cleanSigna,
  clearVikieSessionStorage,
  formatDate,
  formatDeadline,
  parseWibDatetimeLocal,
  scoreTone,
} from "@/lib/utils";
import {
  KODE_RE,
  parseFokusKiePoints,
  serializeFokusKiePoints,
  step2Checks,
  stepState,
} from "@/lib/wizard";
import { useAuthStore } from "@/store/authStore";
import type { PatientCase } from "@/types/simulation";

describe("utils.ts", () => {
  it("formatDeadline selalu mencantumkan akhiran WIB dan konversi Asia/Jakarta", () => {
    // 2026-06-15T10:30:00Z -> 17:30 WIB
    const formatted = formatDeadline("2026-06-15T10:30:00Z");
    expect(formatted).toContain("WIB");
    expect(formatted).toContain("17:30");
    expect(formatDeadline("invalid-date")).toBe("—");
  });

  it("formatDate konsisten menggunakan zona Asia/Jakarta", () => {
    // Tanggal berbeda dari hari ini
    const past = formatDate("2025-01-10T01:15:00Z"); // 08:15 WIB
    expect(past).toContain("08:15 WIB");
    expect(past).toContain("2025");

    // Hari ini dalam WIB
    const nowIso = new Date().toISOString();
    const todayStr = formatDate(nowIso);
    expect(todayStr).toMatch(/^Hari ini, \d{2}:\d{2} WIB$/);
    expect(formatDate("not-a-date")).toBe("—");
  });

  it("parseWibDatetimeLocal mem-parsing datetime-local sebagai +07:00", () => {
    const ms = parseWibDatetimeLocal("2026-06-15T14:00");
    expect(ms).toBe(Date.parse("2026-06-15T14:00:00+07:00"));
    expect(parseWibDatetimeLocal("2026-06-15T14:00:00Z")).toBe(
      Date.parse("2026-06-15T14:00:00Z"),
    );
    expect(Number.isNaN(parseWibDatetimeLocal(""))).toBe(true);
  });

  it("scoreTone mengikuti ambang batas resmi (>= 70 kompeten, >= 85 sangat baik)", () => {
    expect(scoreTone(85)).toBe("text-emerald-700");
    expect(scoreTone(70)).toBe("text-navy-800");
    expect(scoreTone(69)).toBe("text-red-700");
    expect(scoreTone(0)).toBe("text-red-700");
  });

  it("clearVikieSessionStorage hanya menghapus kunci berawalan vikie_", () => {
    sessionStorage.clear();
    sessionStorage.setItem("vikie_timer_1", "100");
    sessionStorage.setItem("vikie_doc_1", "saved");
    sessionStorage.setItem("other_key", "keep");

    clearVikieSessionStorage();

    expect(sessionStorage.getItem("vikie_timer_1")).toBeNull();
    expect(sessionStorage.getItem("vikie_doc_1")).toBeNull();
    expect(sessionStorage.getItem("other_key")).toBe("keep");
  });

  it("cleanSigna menghapus nama obat berulang dan penjelasan dalam kurung", () => {
    expect(cleanSigna("Amoksisilin: 3x1 kapsul (diminum 3 kali sehari)", "Amoksisilin 500 mg")).toBe(
      "3x1 kapsul",
    );
  });
});

describe("rubrik.ts", () => {
  it("mensyaratkan minimal 1 Prosedur DAN 1 Kelengkapan Informasi (&& bukan ||)", () => {
    const prosedurOnly = {
      rows: [
        newRubrikRow([], {
          id: "K-01",
          kategori: "Prosedur",
          bobot: 2,
          butir: "Menanyakan riwayat keluhan pasien secara lengkap",
          komponen: "durasi; keparahan",
        }),
      ],
    };
    const checksProsedurOnly = step6Checks(prosedurOnly);
    expect(checksProsedurOnly[3].ok).toBe(false);

    const kelengkapanOnly = {
      rows: [
        newRubrikRow([], {
          id: "K-01",
          kategori: "Kelengkapan Informasi",
          bobot: 2,
          butir: "Menjelaskan dosis dan aturan pakai obat dengan benar",
          komponen: "dosis; frekuensi",
        }),
      ],
    };
    expect(step6Checks(kelengkapanOnly)[3].ok).toBe(false);

    const both = {
      rows: [...prosedurOnly.rows, { ...kelengkapanOnly.rows[0], id: "K-02" }],
    };
    const checksBoth = step6Checks(both);
    expect(checksBoth.every((c) => c.ok)).toBe(true);
  });
});

describe("kamus.ts", () => {
  it("parseCsv mem-parsing CSV koma yang padanannya mengandung sinonim bertitik koma", () => {
    const csv = [
      "\uFEFFistilah,padanan",
      "Hepatotoksik,merusak hati; gangguan hati; racun hati",
      '"Antikoagulan, oral","pengencer darah; pencegah gumpalan"',
    ].join("\n");

    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      istilah: "Hepatotoksik",
      padanan: "merusak hati; gangguan hati; racun hati",
    });
    expect(rows[1]).toEqual({
      istilah: "Antikoagulan, oral",
      padanan: "pengencer darah; pencegah gumpalan",
    });
  });

  it("mendeteksi duplikat istilah secara case-insensitive pada step5Checks", () => {
    const r1 = newKamusRow({ istilah: "NSAID", padanan: "anti nyeri" });
    const r2 = newKamusRow({ istilah: "nsaid", padanan: "pereda radang" });
    expect(duplicateKeys({ rows: [r1, r2] }).size).toBe(2);
    expect(step5Checks({ rows: [r1, r2] })[0].ok).toBe(false);
    expect(step5Checks({ rows: [r1] }).every((c) => c.ok)).toBe(true);
  });
});

describe("deadline.ts", () => {
  const fixedNow = Date.parse("2026-06-15T10:00:00+07:00");

  it("getDeadlineInfo mengklasifikasikan overdue, critical, warning, normal dengan format WIB", () => {
    const overdue = getDeadlineInfo("2026-06-15T09:00:00+07:00", fixedNow);
    expect(overdue.urgency).toBe("overdue");
    expect(overdue.remainingLabel).toBe("Tenggat terlewat");
    expect(overdue.formattedDate).toContain("WIB");

    const critical = getDeadlineInfo("2026-06-15T15:00:00+07:00", fixedNow);
    expect(critical.urgency).toBe("critical");
    expect(critical.remainingLabel).toContain("5 jam");

    const warning = getDeadlineInfo("2026-06-17T10:00:00+07:00", fixedNow);
    expect(warning.urgency).toBe("warning");
    expect(warning.remainingLabel).toContain("2 hari");

    const normal = getDeadlineInfo("2026-06-25T10:00:00+07:00", fixedNow);
    expect(normal.urgency).toBe("normal");
    expect(normal.formattedDate).toContain("WIB");
  });

  it("getUpcomingDeadlines menyaring tugas praktikum aktif yang belum dikerjakan dan mengurutkan terdekat", () => {
    const makeCase = (overrides: Partial<PatientCase>): PatientCase =>
      ({
        id: "c-1",
        title: "Kasus",
        category: "Swamedikasi",
        modes: ["praktikum"],
        ...overrides,
      }) as PatientCase;

    const cases: PatientCase[] = [
      makeCase({ id: "overdue", deadline: "2026-06-15T08:00:00+07:00" }),
      makeCase({ id: "done", deadline: "2026-06-15T18:00:00+07:00", isPracticumCompleted: true }),
      makeCase({ id: "soon-2", deadline: "2026-06-16T10:00:00+07:00" }),
      makeCase({ id: "soon-1", deadline: "2026-06-15T14:00:00+07:00" }),
      makeCase({ id: "mandiri-only", modes: ["mandiri"], deadline: "2026-06-15T12:00:00+07:00" }),
    ];

    const upcoming = getUpcomingDeadlines(cases, [], 72, fixedNow);
    expect(upcoming.map((u) => u.caseItem.id)).toEqual(["soon-1", "soon-2"]);
  });
});

describe("mandiriTimer.ts", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("menormalisasi konfigurasi timer mandiri (batas waktu nonaktif, custom menit, penalti aktif/nonaktif)", () => {
    expect(normalizeMandiriTimerConfig(null)).toEqual(DEFAULT_MANDIRI_TIMER_CONFIG);

    const custom = normalizeMandiriTimerConfig({
      batas_waktu_aktif: false,
      maks_durasi_simulasi_menit: 15,
      maks_durasi_dokumentasi_menit: 5,
      penalti_aktif: true,
      penalti_overtime_simulasi: 4,
      penalti_overtime_dokumentasi: 2,
    });
    expect(custom.batas_waktu_aktif).toBe(false);
    expect(custom.maks_durasi_simulasi_menit).toBe(15);
    expect(custom.maks_durasi_dokumentasi_menit).toBe(5);
    expect(custom.penalti_aktif).toBe(true);
    expect(custom.penalti_overtime_simulasi).toBe(4);
    expect(custom.penalti_overtime_dokumentasi).toBe(2);

    // Clamping nilai ekstrem
    const clamped = normalizeMandiriTimerConfig({
      maks_durasi_simulasi_menit: 999,
      maks_durasi_dokumentasi_menit: 0,
      penalti_overtime_simulasi: 50,
    });
    expect(clamped.maks_durasi_simulasi_menit).toBe(60);
    expect(clamped.maks_durasi_dokumentasi_menit).toBe(1);
    expect(clamped.penalti_overtime_simulasi).toBe(20);
  });

  it("menyimpan dan memuat konfigurasi mandiri & snapshot sesi dari sessionStorage", () => {
    const cfg = normalizeMandiriTimerConfig({
      batas_waktu_aktif: true,
      maks_durasi_simulasi_menit: 12,
      penalti_aktif: true,
    });
    saveMandiriTimerConfig("scn-1", cfg);
    expect(loadMandiriTimerConfig("scn-1")).toEqual(cfg);

    saveSessionTimerSnapshot("ses-1", {
      batasWaktuAktif: false,
      maksDurasiSimulasiMenit: 12,
      maksDurasiDokumentasiMenit: 4,
      penaltiOvertimeSimulasi: 0,
      penaltiOvertimeDokumentasi: 0,
    });
    expect(loadSessionTimerSnapshot("ses-1")).toEqual({
      batasWaktuAktif: false,
      maksDurasiSimulasiMenit: 12,
      maksDurasiDokumentasiMenit: 4,
      penaltiOvertimeSimulasi: 0,
      penaltiOvertimeDokumentasi: 0,
    });
  });
});

describe("raporFormatters.ts", () => {
  it("menerjemahkan alasan tinjauan teknis ke bahasa sederhana tanpa kode internal", () => {
    const raw =
      "Bukti kutipan pada butir kritis K-04 (Terapi Oralit) gagal verifikasi Lapis 1-3 (diubah menjadi ambigu_kritis dengan rentang 0-1).";
    const plain = formatPlainReviewReason(raw);
    expect(plain).not.toMatch(/lapis\s*1|ambigu_kritis|rentang/i);
    expect(plain).toContain("K-04");
    expect(plain).toContain("perlu diperiksa langsung oleh dosen");

    const borderline = formatPlainReviewReason("Nilai berada pada rentang borderline 60.4");
    expect(borderline).toContain("(60)");
    expect(borderline).not.toMatch(/borderline/i);
  });

  it("mensanitasi istilah teknis pada alasan butir dan label status", () => {
    expect(
      formatPlainItemReason("Gagal validasi Lapis 1-3", {
        status: "ambigu_kritis",
        kutipanDitolak: true,
      }),
    ).toContain("perlu diperiksa langsung oleh dosen");

    const sanitized = sanitizeTechnicalText("Tool A baik; berdasar data terbatas (toleransi ASR aktif)");
    expect(sanitized).toContain("Membangun Koneksi");
    expect(sanitized).not.toContain("Tool A");
    expect(sanitized).not.toContain("ASR");

    expect(formatClinicalStatusLabel("ambigu_kritis")).toBe("Perlu Diperiksa Dosen");
    expect(formatPactLevelLabel("Proficient", 90)).toBe("Sangat Baik");
    expect(formatPactLevelLabel(null, 50)).toBe("Cukup");
  });
});

describe("penalti.ts, finalisasi.ts, & wizard.ts", () => {
  it("penalti.ts: Fatal Error mengenolkan Skor Konten Klinis (= 0) dan menonaktifkan koreksi", () => {
    expect(GLOBAL).toBe("Global (Skor Konten Klinis = 0)");
    const fatalRow = newPenaltiRow([], {
      id: "KK-01",
      judul: "Memberikan NSAID pada pasien warfarin",
      kategori: "Prosedur",
      gagal: true,
      poin: 25,
      koreksi: true,
      deskripsi: "Pasien berisiko mengalami perdarahan hebat.",
      kriteria: "Mahasiswa merekomendasikan ibuprofen tanpa menolak.",
    });
    const built = buildKesalahan({}, { rows: [fatalRow] }) as {
      butir: Array<Record<string, unknown>>;
    };
    expect(built.butir[0].kategori).toBe(GLOBAL);
    expect(built.butir[0].poin).toBe(100);
    expect(built.butir[0].koreksi).toBe(false);
    expect(maxPenalty({ rows: [fatalRow] })).toBe(100);
    expect(step7Checks({ rows: [fatalRow] }).every((c) => c.ok)).toBe(true);
  });

  it("finalisasi.ts: bobot default 20/80, normalisasi mode, dan validasi siap terbit", () => {
    expect(DEFAULT_KOM).toBe(20);
    expect(klinisOf(DEFAULT_KOM)).toBe(80);
    expect(normalizeModes(["praktikum"])).toEqual(["mandiri", "praktikum"]);
    expect(normalizeModes([])).toEqual(["mandiri"]);
    expect(targetVersi("0.1")).toBe("1.0");
    expect(targetVersi("1.2")).toBe("1.2");

    const form = parseStep8(20, ["mandiri", "praktikum"]);
    expect(form.kom).toBe(20);
    // Belum isi kelas & deadline saat jadwalkanSekarang=true -> tidak siap terbit
    expect(step8Checks(form, true, true).at(-1)?.ok).toBe(false);

    form.praktikumAssignment.kelasIds = ["k-1"];
    form.praktikumAssignment.deadline = "2026-07-01T23:59";
    expect(step8Checks(form, true, true).every((c) => c.ok)).toBe(true);
  });

  it("wizard.ts: validasi kode, Fokus KIE per poin, stepState, dan aturan step2 per jenis kasus", () => {
    expect(KODE_RE.test("SW-01")).toBe(true);
    expect(KODE_RE.test("sw01")).toBe(false);

    const parsed = parseFokusKiePoints("- Poin pertama\n2. Poin kedua\n• Poin ketiga");
    expect(parsed).toEqual(["Poin pertama", "Poin kedua", "Poin ketiga"]);
    expect(serializeFokusKiePoints(parsed)).toBe("Poin pertama\nPoin kedua\nPoin ketiga");

    expect(stepState(2, 2, 4)).toBe("current");
    expect(stepState(1, 2, 4)).toBe("done");
    expect(stepState(5, 2, 4)).toBe("locked");

    // Resep Akut tidak mewajibkan kalimat pembuka
    const baseStep2 = {
      nama: "Pak Budi",
      kategoriUsia: "Dewasa",
      jenisKelamin: "Laki-laki",
      kategori: [],
      riwayatAlergi: "",
      kondisiPenyerta: "",
      peranKomunikasi: "Pasien",
      gayaBicara: "Normal dan koperatif",
      literasi: "Sedang",
      kalimat: "",
      memuatIk: false,
      unitLayanan: "",
      statusKunjungan: "",
      ketentuanIter: "",
      pengambilanSaatIni: "",
    };
    expect(step2Checks(baseStep2, "resep_akut").every((c) => c.ok)).toBe(true);
    expect(step2Checks(baseStep2, "swamedikasi").every((c) => c.ok)).toBe(false);
    expect(
      step2Checks({ ...baseStep2, kalimat: "Saya mau tebus obat rutin." }, "resep_kronis").at(-1)?.ok,
    ).toBe(false);
  });
});

describe("auth.ts, roles.ts, & authStore.ts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("isUnpadEmail & isValidEmail menegakkan kebijakan @mail.unpad.ac.id", () => {
    expect(isUnpadEmail("budi22001@mail.unpad.ac.id")).toBe(true);
    expect(isUnpadEmail("ani.dosen@MAIL.UNPAD.AC.ID")).toBe(true);
    // Domain @unpad.ac.id tanpa mail. harus ditolak
    expect(isUnpadEmail("budi@unpad.ac.id")).toBe(false);
    expect(isUnpadEmail("admin@gmail.com")).toBe(false);

    // isValidEmail mengizinkan domain lain untuk admin
    expect(isValidEmail("admin@vikie.local")).toBe(true);
    expect(isValidEmail("admin@gmail.com")).toBe(true);
    expect(isValidEmail("bukan-email")).toBe(false);
  });

  it("signIn menolak akun nonaktif dan akun mahasiswa/dosen di luar @mail.unpad.ac.id, namun mengizinkan admin", async () => {
    const mockProfileQuery = (prof: { is_active: boolean; peran: string }) => {
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: prof }),
          }),
        }),
      });
    };

    mockAuth.signInWithPassword.mockResolvedValue({
      data: { user: { id: "u-1" } },
      error: null,
    });

    // 1. Akun nonaktif
    mockProfileQuery({ is_active: false, peran: "mahasiswa" });
    await expect(signIn("mhs@mail.unpad.ac.id", "secret")).rejects.toThrow(/dinonaktifkan/i);
    expect(mockAuth.signOut).toHaveBeenCalled();

    // 2. Mahasiswa dengan email luar @mail.unpad.ac.id
    mockProfileQuery({ is_active: true, peran: "mahasiswa" });
    await expect(signIn("mhs@unpad.ac.id", "secret")).rejects.toThrow(/@mail\.unpad\.ac\.id/i);

    // 3. Admin dengan domain non-unpad diizinkan
    mockProfileQuery({ is_active: true, peran: "admin" });
    await expect(signIn("admin@vikie.local", "secret")).resolves.toBeUndefined();
  });

  it("roles.ts memetakan rute beranda dan label 3 role, dan authStore membersihkan state saat logout", () => {
    expect(homeFor("mahasiswa")).toBe("/");
    expect(homeFor("dosen")).toBe("/dosen");
    expect(homeFor("admin")).toBe("/admin");
    expect(roleLabel).toEqual({
      mahasiswa: "Mahasiswa",
      dosen: "Dosen",
      admin: "Administrator",
    });

    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: { id: "p-1", peran: "mahasiswa", nama_lengkap: "Budi" } as never,
      initializing: false,
    });
    sessionStorage.setItem("vikie_active_session", "ses-1");

    useAuthStore.getState().clearSession();
    clearVikieSessionStorage();

    expect(useAuthStore.getState().session).toBeNull();
    expect(useAuthStore.getState().profile).toBeNull();
    expect(sessionStorage.getItem("vikie_active_session")).toBeNull();
  });
});
