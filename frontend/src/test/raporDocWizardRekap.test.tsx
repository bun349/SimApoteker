import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFetchSessionDoc,
  mockSaveDoc,
  mockStreamRapor,
  mockFetchRapor,
  mockFetchDocEval,
  mockSubmitDosenDocReview,
  mockFetchDosenRecap,
  mockFetchDosenDashboard,
} = vi.hoisted(() => ({
  mockFetchSessionDoc: vi.fn(),
  mockSaveDoc: vi.fn(),
  mockStreamRapor: vi.fn(),
  mockFetchRapor: vi.fn(),
  mockFetchDocEval: vi.fn(),
  mockSubmitDosenDocReview: vi.fn(),
  mockFetchDosenRecap: vi.fn(),
  mockFetchDosenDashboard: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(),
  },
}));

vi.mock("@/api/evaluation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/evaluation")>();
  return {
    ...actual,
    fetchSessionDocumentationApi: mockFetchSessionDoc,
    streamSessionRaporApi: mockStreamRapor,
    fetchSessionRaporApi: mockFetchRapor,
  };
});

vi.mock("@/api/simulation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/simulation")>();
  return {
    ...actual,
    saveSimulationDocumentationApi: mockSaveDoc,
  };
});

vi.mock("@/api/dokumentasiEval", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/dokumentasiEval")>();
  return {
    ...actual,
    fetchDocumentationEvaluationApi: mockFetchDocEval,
    submitDosenDocumentationReviewApi: mockSubmitDosenDocReview,
  };
});

vi.mock("@/api/rekap", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/rekap")>();
  return {
    ...actual,
    fetchDosenRecapApi: mockFetchDosenRecap,
  };
});

vi.mock("@/api/dosenDashboard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/dosenDashboard")>();
  return {
    ...actual,
    fetchDosenDashboardData: mockFetchDosenDashboard,
  };
});

import type { RaporBundleResponse, RaporStreamCallbacks } from "@/api/evaluation";
import { StepIdentitas } from "@/components/dosen/wizard/StepIdentitas";
import { DocumentationEvaluationPanel } from "@/components/rapor/DocumentationEvaluationPanel";
import DocumentationPage from "@/pages/DocumentationPage";
import RaporPage from "@/pages/RaporPage";
import DosenDashboardPage from "@/pages/dosen/DosenDashboardPage";
import RekapKelasPage from "@/pages/dosen/RekapKelasPage";
import { useAuthStore } from "@/store/authStore";

function wrap(ui: React.ReactElement, initialEntries = ["/"]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function makeRaporBundle(overrides?: {
  mode?: "mandiri" | "praktikum";
  statusEvaluasi?: string;
  statusRapor?: RaporBundleResponse["rapor"]["status_rapor"];
  fokusKie?: string | null;
}): RaporBundleResponse {
  const mode = overrides?.mode ?? "praktikum";
  const statusEvaluasi = overrides?.statusEvaluasi ?? "selesai_otomatis";
  const statusRapor = overrides?.statusRapor ?? "otomatis";
  return {
    session: {
      id: "ses-1",
      kode_sesi: "SES-001",
      id_skenario: "scn-1",
      id_mahasiswa: "mhs-1",
      mode,
      jumlah_giliran_mahasiswa: 6,
      jumlah_giliran_valid: 6,
      status_evaluasi: statusEvaluasi,
      perlu_ditinjau_dosen: false,
      alasan_tinjau_dosen: [],
      waktu_mulai: "2026-06-15T10:00:00Z",
      waktu_selesai: "2026-06-15T10:06:00Z",
      durasi_aktif_detik: 360,
    },
    scenario: {
      id: "scn-1",
      kode_skenario: "SW-01",
      versi: "1.0",
      judul: "Swamedikasi Nyeri Lutut & Warfarin",
      jenis: "swamedikasi",
      fokus_kie:
        overrides?.fokusKie !== undefined
          ? overrides.fokusKie
          : "Mendeteksi interaksi ibuprofen-warfarin\nEdukasi tanda bahaya perdarahan",
      memuat_ddi: true,
      bobot_komunikasi: 20,
      bobot_konten: 80,
      nama_pasien: "Pak Budi",
    },
    student: {
      id: "mhs-1",
      nama_lengkap: "Budi Mahasiswa",
      nomor_induk: "260110220001",
      email: "budi@mail.unpad.ac.id",
      id_kelas: "k-1",
      nama_kelas: "Kelas KIE A",
      kode_kelas: "KIE-A",
    },
    reviewer: null,
    transcript: [],
    has_documentation: true,
    documentation: null,
    rapor: {
      id: "rp-1",
      id_sesi: "ses-1",
      skor_tool_a: 80,
      skor_tool_b: 75,
      skor_tool_c: 75,
      skor_tool_d: 85,
      skor_tool_e: 80,
      skor_komunikasi_mentah: 79,
      skor_komunikasi_tampil: 79,
      detail_pact: null,
      skor_prosedur: 85,
      skor_penanganan_ddi: 90,
      skor_kelengkapan: 80,
      skor_konten_mentah: 85,
      skor_konten_tampil: 85,
      total_penalti_prosedur: 0,
      total_penalti_ddi: 0,
      total_penalti_kelengkapan: 0,
      detail_butir_konten: { items: [] },
      detail_kesalahan_kritis: { items: [] },
      nilai_gabungan_sistem_mentah: 83.8,
      nilai_gabungan_sistem_tampil: 84,
      layak_tampil_vokal: false,
      data_pengamatan_vokal: null,
      narasi_pengamatan_vokal: null,
      umpan_balik_rapor: null,
      detail_pemicu: null,
      log_audit_sistem: [],
      metadata_evaluasi: null,
      is_overridden: false,
      id_dosen_peninjau: null,
      skor_komunikasi_dosen: null,
      skor_konten_dosen: null,
      nilai_resmi_akhir: null,
      catatan_override_butir: null,
      komentar_dosen_untuk_mahasiswa: null,
      waktu_ditinjau: null,
      status_rapor: statusRapor,
    },
  };
}

describe("DocumentationPage.tsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("Mode Praktikum terkunci setelah 1x kirim (redirect ke penilaian dokumentasi)", async () => {
    mockFetchSessionDoc.mockResolvedValueOnce({
      session: { id: "ses-p1", mode: "praktikum", status_evaluasi: "selesai_otomatis" },
      documentation: { id: "dok-1", nama_pasien: "Pak Budi" },
    });

    wrap(
      <Routes>
        <Route path="/dokumentasi" element={<DocumentationPage />} />
        <Route path="/dokumentasi/penilaian" element={<div>Halaman Penilaian Dokumentasi</div>} />
      </Routes>,
      ["/dokumentasi?sesi=ses-p1"],
    );

    expect(await screen.findByText("Halaman Penilaian Dokumentasi")).toBeInTheDocument();
  });

  it("Mode Mandiri dengan ?edit=1 mengizinkan ubah ulang dan mengisi form dari data tersimpan", async () => {
    mockFetchSessionDoc.mockResolvedValueOnce({
      session: { id: "ses-m1", mode: "mandiri", status_evaluasi: "selesai_otomatis" },
      documentation: {
        id: "dok-2",
        nama_pasien: "Ibu Sari",
        keluhan_diagnosa: "Demam dan batuk 2 hari",
      },
    });

    wrap(
      <Routes>
        <Route path="/dokumentasi" element={<DocumentationPage />} />
      </Routes>,
      ["/dokumentasi?sesi=ses-m1&edit=1"],
    );

    expect(await screen.findByDisplayValue("Ibu Sari")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Demam dan batuk 2 hari")).toBeInTheDocument();
  });

  it("memblokir sesi tidak_cukup_data / tidak_dapat_dinilai", async () => {
    mockFetchSessionDoc.mockResolvedValueOnce({
      session: { id: "ses-tcd", mode: "praktikum", status_evaluasi: "tidak_cukup_data" },
      documentation: null,
    });

    wrap(
      <Routes>
        <Route path="/dokumentasi" element={<DocumentationPage />} />
      </Routes>,
      ["/dokumentasi?sesi=ses-tcd"],
    );

    expect(
      await screen.findByText(/berstatus tidak cukup data atau tidak dapat dinilai/i),
    ).toBeInTheDocument();
  });
});

describe("RaporPage.tsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "mhs-1",
        nama_lengkap: "Budi Mahasiswa",
        peran: "mahasiswa",
        nomor_induk: "260110220001",
      } as never,
      initializing: false,
    });
  });

  it("menyembunyikan Fokus KIE bila status tidak_cukup_data dan menyembunyikan tombol Evaluasi Ulang mahasiswa pada Mode Praktikum", async () => {
    const bundle = makeRaporBundle({
      mode: "praktikum",
      statusEvaluasi: "tidak_cukup_data",
      statusRapor: "tidak_cukup_data",
      fokusKie: "Rahasia DDI Warfarin",
    });

    mockStreamRapor.mockImplementationOnce(
      async (_sid: string, callbacks: RaporStreamCallbacks) => {
        callbacks.onComplete?.(bundle);
        return true;
      },
    );

    wrap(
      <Routes>
        <Route path="/rapor" element={<RaporPage />} />
      </Routes>,
      ["/rapor?sesi=ses-1"],
    );

    expect(await screen.findByText(/Rapor Evaluasi KIE/i)).toBeInTheDocument();
    expect(screen.queryByText(/Fokus KIE Kasus/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Rahasia DDI Warfarin/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Evaluasi Ulang/i })).not.toBeInTheDocument();
  });

  it("mendukung progressive loading (Cetak PDF nonaktif sampai stage_complete) dan klik kartu nilai membuka rincian tanpa label kategori", async () => {
    const user = userEvent.setup();
    const bundle = makeRaporBundle({ mode: "praktikum", statusRapor: "otomatis" });
    let capturedCallbacks: RaporStreamCallbacks | null = null;
    let resolveStream!: (ok: boolean) => void;

    mockStreamRapor.mockImplementationOnce(
      (_sid: string, callbacks: RaporStreamCallbacks) => {
        capturedCallbacks = callbacks;
        callbacks.onInit?.({
          session: bundle.session,
          scenario: bundle.scenario,
          student: bundle.student,
          reviewer: null,
          transcript: [],
          has_documentation: true,
          documentation: null,
          init: {
            layak_tampil_vokal: false,
            data_pengamatan_vokal: [],
            narasi_pengamatan_vokal: "",
            bobot_komunikasi: 0.2,
            bobot_konten: 0.8,
            jumlah_giliran_valid: 6,
          },
        });
        return new Promise<boolean>((resolve) => {
          resolveStream = resolve;
        });
      },
    );

    wrap(
      <Routes>
        <Route path="/rapor" element={<RaporPage />} />
      </Routes>,
      ["/rapor?sesi=ses-1"],
    );

    // Tahap 1 (progressive loading): tombol Cetak / Unduh PDF masih nonaktif
    const printBtn = await screen.findByRole("button", { name: /Cetak \/ Unduh PDF/i });
    expect(printBtn).toBeDisabled();

    // Selesaikan SSE -> tombol Cetak / Unduh PDF aktif
    await act(async () => {
      capturedCallbacks?.onComplete?.(bundle);
      resolveStream(true);
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cetak \/ Unduh PDF/i })).toBeEnabled();
    });

    // Klik kartu Nilai Gabungan Sistem untuk membuka modal rincian asal perhitungan skor
    const nilaiCard = screen.getByText("Nilai Gabungan Sistem").closest("[role='button']") as HTMLElement;
    expect(nilaiCard).not.toBeNull();
    // Tidak ada label kategori pada kartu Nilai Gabungan
    expect(nilaiCard.textContent).not.toMatch(/Sangat Baik|Kompeten|Perlu Perbaikan/i);

    await user.click(nilaiCard);
    expect(await screen.findByText(/Asal Perhitungan Nilai Gabungan Sistem/i)).toBeInTheDocument();
  });
});

describe("DocumentationEvaluationPanel.tsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "dosen-1",
        auth_user_id: "auth-d1",
        nama_lengkap: "Dr. Ani Dosen",
        peran: "dosen",
      } as never,
      initializing: false,
    });
  });

  it("menyetujui nilai dokumentasi tanpa mengubah angka tidak mengirim isOverridden = true", async () => {
    const user = userEvent.setup();
    const docBundle = {
      session_id: "ses-doc-1",
      exists: true,
      persisted: true,
      session: { id: "ses-doc-1", mode: "praktikum", status_evaluasi: "selesai_otomatis" },
      documentation: { id: "dok-1", id_sesi: "ses-doc-1", nama_pasien: "Pak Budi" },
      evaluation: {
        id: "ev-1",
        id_sesi: "ses-doc-1",
        status_penilaian: "perlu_ditinjau_dosen",
        skor_kelengkapan: 85,
        skor_akurasi_klinis: 80,
        skor_konsistensi_transkrip: 90,
        skor_dokumentasi_mentah: 85,
        skor_dokumentasi_tampil: 85,
        nilai_resmi_dokumentasi: null,
        is_overridden: false,
        detail_kelengkapan: [],
        detail_akurasi_klinis: [],
        detail_konsistensi_fabrikasi: [],
        umpan_balik_dokumentasi: "Catatan cukup lengkap.",
        log_audit_sistem: [],
        metadata_evaluasi: {},
      },
      reviewer: null,
      scenario: { id: "scn-1", judul: "Swamedikasi" },
    };

    mockFetchDocEval.mockResolvedValue(docBundle);
    mockSubmitDosenDocReview.mockResolvedValueOnce({ evaluation: docBundle.evaluation });

    wrap(<DocumentationEvaluationPanel sessionId="ses-doc-1" isDosenView={true} />);

    // Buka tab Tinjauan Dosen lalu klik Simpan & Tetapkan tanpa mengubah angka
    const reviewTab = await screen.findByRole("button", { name: /Tinjauan Dosen/i });
    await user.click(reviewTab);

    const submitBtn = await screen.findByRole("button", {
      name: /Simpan & Tetapkan Nilai Resmi Dokumentasi/i,
    });
    await user.click(submitBtn);

    await waitFor(() => {
      expect(mockSubmitDosenDocReview).toHaveBeenCalledTimes(1);
    });
    const sentPayload = mockSubmitDosenDocReview.mock.calls[0][0] as Record<string, unknown>;
    expect(sentPayload.nilaiResmiDokumentasi).toBe(85);
    expect(sentPayload.isOverridden).not.toBe(true);
  });
});

describe("StepIdentitas.tsx (Wizard Revisi)", () => {
  it("mengunci input Kode Skenario saat isRevision = true dan tidak menandainya invalid walau kodeStatus = taken", () => {
    render(
      <StepIdentitas
        form={{
          kode: "SW-01",
          jenis: "swamedikasi",
          judul: "Swamedikasi Nyeri Lutut",
          fokusKie: "Deteksi interaksi obat",
          instruksiTugas: "Lakukan konseling swamedikasi.",
          wajibDokumentasi: false,
          formulirDokumentasi: [],
        }}
        onChange={vi.fn()}
        kodeStatus="taken"
        versi="1.1"
        beku={false}
        author="Dr. Ani"
        dateLabel="15 Jun 2026"
        isRevision={true}
      />,
    );

    const kodeInput = screen.getByLabelText(/Kode Skenario/i);
    expect(kodeInput).toBeDisabled();
    expect(kodeInput).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText(/Kode ini sudah dipakai skenario lain/i)).not.toBeInTheDocument();
  });
});

describe("RekapKelasPage & DosenDashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "dosen-1",
        auth_user_id: "auth-d1",
        nama_lengkap: "Dr. Ani Dosen",
        peran: "dosen",
      } as never,
      initializing: false,
    });
  });

  it("RekapKelasPage default hanya memuat kelas aktif dan toggle Tampilkan Kelas Arsip memuat kelas arsip", async () => {
    const user = userEvent.setup();
    mockFetchDosenRecap.mockImplementation(async ({ onlyActiveClasses }: { onlyActiveClasses?: boolean }) => ({
      filters: {
        kelas_list: onlyActiveClasses
          ? [{ id: "k-1", nama_kelas: "Kelas KIE A", kode_kelas: "KIE-A", status: "aktif", is_active: true }]
          : [
              { id: "k-1", nama_kelas: "Kelas KIE A", kode_kelas: "KIE-A", status: "aktif", is_active: true },
              { id: "k-3", nama_kelas: "Kelas Arsip 2025", kode_kelas: "KIE-ARSIP", status: "arsip", is_active: false },
            ],
        tugas_list: [],
      },
      selected_tugas: null,
      summary: {
        total_mahasiswa: 0,
        total_tuntas: 0,
        tingkat_penyelesaian_persen: 0,
        rata_rata_nilai: null,
        nilai_tertinggi: null,
        nilai_terendah: null,
        perlu_ditinjau_count: 0,
        belum_mengerjakan_count: 0,
        tidak_cukup_data_count: 0,
        total_sesi_dinilai: 0,
      },
      pact_aggregate: [],
      weakest_pillar: null,
      clinical_error_radar: [],
      task_columns: [],
      students: [],
    }));

    wrap(
      <Routes>
        <Route path="/dosen/rekap" element={<RekapKelasPage />} />
      </Routes>,
      ["/dosen/rekap"],
    );

    await waitFor(() => {
      expect(mockFetchDosenRecap).toHaveBeenCalledWith(
        expect.objectContaining({ onlyActiveClasses: true }),
      );
    });

    const arsipToggle = screen.getByLabelText(/Tampilkan Kelas Arsip/i);
    await user.click(arsipToggle);

    await waitFor(() => {
      expect(mockFetchDosenRecap).toHaveBeenCalledWith(
        expect.objectContaining({ onlyActiveClasses: false }),
      );
    });
    expect(await screen.findByText(/Kelas Arsip 2025/i)).toBeInTheDocument();
  });

  it("DosenDashboardPage memuat ringkasan kelas aktif melalui fetchDosenDashboardData", async () => {
    mockFetchDosenDashboard.mockResolvedValueOnce({
      recap: {
        filters: {
          kelas_list: [{ id: "k-1", nama_kelas: "Kelas KIE A", status: "aktif", is_active: true }],
          tugas_list: [],
        },
        selected_tugas: null,
        summary: {
          total_mahasiswa: 12,
          total_tuntas: 10,
          tingkat_penyelesaian_persen: 83.3,
          rata_rata_nilai: 82.5,
          nilai_tertinggi: 95,
          nilai_terendah: 68,
          perlu_ditinjau_count: 1,
          belum_mengerjakan_count: 2,
          tidak_cukup_data_count: 0,
          total_sesi_dinilai: 10,
        },
        pact_aggregate: [],
        weakest_pillar: null,
        clinical_error_radar: [],
        task_columns: [],
        students: [],
      },
      queue: { filters: { kelas_list: [], tugas_list: [] }, total_antrean: 1, items: [] },
      recentSessions: [],
      scenarioCounts: { total: 4, rilis: 3, draf: 1 },
    });

    wrap(
      <Routes>
        <Route path="/dosen" element={<DosenDashboardPage />} />
      </Routes>,
      ["/dosen"],
    );

    await waitFor(() => {
      expect(mockFetchDosenDashboard).toHaveBeenCalledWith(
        expect.objectContaining({ idDosen: "dosen-1" }),
      );
    });
  });
});
