import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSignIn, mockSignOut, mockCompleteFirstPassword } = vi.hoisted(() => ({
  mockSignIn: vi.fn(),
  mockSignOut: vi.fn(async () => ({ error: null })),
  mockCompleteFirstPassword: vi.fn(async () => undefined),
}));

vi.mock("@/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/auth")>();
  return {
    ...actual,
    signIn: mockSignIn,
    signOut: mockSignOut,
    completeFirstPasswordChange: mockCompleteFirstPassword,
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: mockSignOut,
    },
    from: vi.fn(),
  },
}));

// Mocks for SessionPage test
const { mockUseCaseDetail, mockUseSimulationSession } = vi.hoisted(() => ({
  mockUseCaseDetail: vi.fn(),
  mockUseSimulationSession: vi.fn(),
}));

vi.mock("@/hooks/useCaseDetail", () => ({
  useCaseDetail: mockUseCaseDetail,
}));

vi.mock("@/hooks/useSimulationSession", () => ({
  formatMmSs: (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`,
  useSimulationSession: mockUseSimulationSession,
}));

vi.mock("@/hooks/usePatientAudio", () => ({
  usePatientAudio: () => ({
    speaking: false,
    audioError: null,
    currentEmotion: "neutral",
    visemeFrameRef: { current: null },
    playAudio: vi.fn(),
    stopAudio: vi.fn(),
    replayLastAudio: vi.fn(),
    hasReplayableAudio: false,
  }),
}));

vi.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: () => ({
    isRecording: false,
    isTranscribing: false,
    recordTime: "00:00",
    audioLevel: 0,
    recorderError: null,
    clearError: vi.fn(),
    toggleRecording: vi.fn(),
    cancelRecording: vi.fn(),
    stopAndTranscribe: vi.fn(),
  }),
}));

vi.mock("@/components/simulation/session/AvatarPanel", () => ({
  AvatarPanel: () => <div data-testid="mock-avatar-panel" />,
}));

import { RequireAuth } from "@/components/auth/RequireAuth";
import { RequireRole } from "@/components/auth/RequireRole";
import { ForceFinishModal } from "@/components/simulation/session/ForceFinishModal";
import { SessionControls } from "@/components/simulation/session/SessionControls";
import ForceChangePasswordPage from "@/pages/ForceChangePasswordPage";
import LoginPage from "@/pages/LoginPage";
import SessionPage from "@/pages/SessionPage";
import { useAuthStore } from "@/store/authStore";

function wrapWithProviders(ui: React.ReactElement, initialEntries = ["/"]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("LoginPage.tsx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ session: null, profile: null, initializing: false });
  });

  it("menampilkan pesan error domain di luar @mail.unpad.ac.id dan tidak hilang karena race condition redirect", async () => {
    const user = userEvent.setup();
    mockSignIn.mockImplementation(async () => {
      // Simulasikan Supabase sempat mengisi session sementara sebelum validasi domain menolak & signOut
      useAuthStore.setState({ session: { access_token: "temp" } as never });
      await Promise.resolve();
      useAuthStore.setState({ session: null, profile: null });
      throw new Error("Akun mahasiswa dan dosen wajib menggunakan email @mail.unpad.ac.id.");
    });

    wrapWithProviders(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<div>Halaman Beranda</div>} />
      </Routes>,
      ["/login"],
    );

    await user.type(screen.getByLabelText(/Email Institusi/i), "budi@gmail.com");
    await user.type(screen.getByLabelText(/^Password$/i), "rahasia123");
    await user.click(screen.getByRole("button", { name: /Masuk/i }));

    expect(
      await screen.findByText(/wajib menggunakan email @mail\.unpad\.ac\.id/i),
    ).toBeInTheDocument();
    expect(screen.queryByText("Halaman Beranda")).not.toBeInTheDocument();
  });

  it("tetap menampilkan pesan error ketika akun sudah dinonaktifkan", async () => {
    const user = userEvent.setup();
    mockSignIn.mockRejectedValueOnce(
      new Error("Akun Anda sudah dinonaktifkan. Hubungi Admin untuk mengaktifkan kembali."),
    );

    wrapWithProviders(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>,
      ["/login"],
    );

    await user.type(screen.getByLabelText(/Email Institusi/i), "nonaktif@mail.unpad.ac.id");
    await user.type(screen.getByLabelText(/^Password$/i), "12052004");
    await user.click(screen.getByRole("button", { name: /Masuk/i }));

    expect(await screen.findByText(/Akun Anda sudah dinonaktifkan/i)).toBeInTheDocument();
  });
});

describe("RequireAuth, RequireRole, & ForceChangePasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("menolak mahasiswa mengakses rute /dosen/* dan /admin/* lalu mengarahkan ke beranda mahasiswa", () => {
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "mhs-1",
        auth_user_id: "auth-1",
        nama_lengkap: "Budi",
        peran: "mahasiswa",
        nomor_induk: "260110220001",
        email: "budi@mail.unpad.ac.id",
        is_active: true,
        must_change_password: false,
      } as never,
      initializing: false,
    });

    wrapWithProviders(
      <Routes>
        <Route element={<RequireAuth />}>
          <Route path="/" element={<div>Beranda Mahasiswa</div>} />
          <Route element={<RequireRole allow={["dosen"]} />}>
            <Route path="/dosen/rekap" element={<div>Halaman Rekap Dosen</div>} />
          </Route>
          <Route element={<RequireRole allow={["admin"]} />}>
            <Route path="/admin/users" element={<div>Halaman Admin</div>} />
          </Route>
        </Route>
      </Routes>,
      ["/dosen/rekap"],
    );

    expect(screen.getByText("Beranda Mahasiswa")).toBeInTheDocument();
    expect(screen.queryByText("Halaman Rekap Dosen")).not.toBeInTheDocument();
  });

  it("mengarahkan otomatis ke /ganti-password bila must_change_password = true", () => {
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "mhs-2",
        auth_user_id: "auth-2",
        nama_lengkap: "Citra",
        peran: "mahasiswa",
        nomor_induk: "260110220002",
        email: "citra@mail.unpad.ac.id",
        tanggal_lahir: "2004-08-20",
        is_active: true,
        must_change_password: true,
      } as never,
      initializing: false,
    });

    wrapWithProviders(
      <Routes>
        <Route element={<RequireAuth />}>
          <Route path="/" element={<div>Beranda Mahasiswa</div>} />
          <Route path="/ganti-password" element={<ForceChangePasswordPage />} />
        </Route>
      </Routes>,
      ["/"],
    );

    expect(screen.getByText(/Buat Password Baru/i)).toBeInTheDocument();
    expect(screen.queryByText("Beranda Mahasiswa")).not.toBeInTheDocument();
  });
});

describe("SessionControls, ForceFinishModal, & Dialog Akhiri Sesi", () => {
  it("Mode Mandiri saat 0 giliran: tombol Selesaikan Sesi nonaktif dan tombol Batalkan / Hapus Sesi tampil", async () => {
    const user = userEvent.setup();
    const onDiscard = vi.fn();

    render(
      <SessionControls
        recording={false}
        recordTime="00:00"
        canFinish={false}
        studentTurnCount={0}
        mode="mandiri"
        onToggleRecord={vi.fn()}
        onCancelRecord={vi.fn()}
        onFinish={vi.fn()}
        onDiscardZeroTurn={onDiscard}
      />,
    );

    const finishBtn = screen.getByRole("button", { name: /Selesaikan Sesi/i });
    expect(finishBtn).toBeDisabled();

    const discardBtn = screen.getByRole("button", { name: /Batalkan \/ Hapus Sesi/i });
    expect(discardBtn).toBeEnabled();
    await user.click(discardBtn);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("ForceFinishModal (Mode Mandiri) menampilkan peringatan penggalian belum tuntas & daftar pemicu", () => {
    render(
      <ForceFinishModal
        open={true}
        isSubmitting={false}
        studentTurnCount={5}
        missingItems={["Informasi Kunci IK-01 belum tergali", "Teach-back belum dilakukan"]}
        onCancel={vi.fn()}
        onConfirmSaveAndFinish={vi.fn()}
        onConfirmDiscardAndFinish={vi.fn()}
      />,
    );

    expect(screen.getByText(/Penggalian Belum Tuntas \(Belum Lengkap\)/i)).toBeInTheDocument();
    expect(screen.getByText("Informasi Kunci IK-01 belum tergali")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Simpan Transkrip & Akhiri/i })).toBeInTheDocument();
  });

  it("Mode Praktikum menampilkan dialog konfirmasi netral tanpa membocorkan pemicu", async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      session: { access_token: "tok" } as never,
      profile: {
        id: "mhs-1",
        nama_lengkap: "Budi",
        peran: "mahasiswa",
        nomor_induk: "260110220001",
      } as never,
      initializing: false,
    });

    mockUseCaseDetail.mockReturnValue({
      data: {
        id: "scn-1",
        code: "SW-01",
        title: "Swamedikasi Nyeri Lutut",
        category: "Swamedikasi",
        patientName: "Pak Budi",
        patientInfo: "Lansia · Laki-laki",
        modes: ["praktikum"],
        status: "Belum Dikerjakan",
      },
      isLoading: false,
    });

    mockUseSimulationSession.mockReturnValue({
      sessionId: "ses-prak-1",
      activeTimerConfig: null,
      isPracticumBlocked: false,
      isResumed: false,
      isPageVisible: true,
      isSessionFinished: false,
      personaContext: null,
      messages: [
        { id: "m-1", sender: "patient", text: "Halo, lutut saya nyeri.", time: "00:00" },
        { id: "m-2", sender: "student", text: "Halo Pak, sejak kapan nyerinya?", time: "00:15" },
      ],
      studentTurnCount: 1,
      elapsedSec: 30,
      elapsedLabel: "00:30",
      resumedFromLabel: null,
      isStarting: false,
      isSending: false,
      isFinishing: false,
      canFinishSession: true,
      finishResult: {
        canFinish: false,
        missingItems: ["IK-01 Warfarin rahasia"],
      },
      patientEmotion: "neutral",
      latestPatientSpeech: null,
      error: null,
      sendMessage: vi.fn(),
      finishSession: vi.fn(),
      syncDurationToServer: vi.fn(),
      retryStartSession: vi.fn(),
    });

    wrapWithProviders(
      <Routes>
        <Route path="/simulasi/:id/sesi" element={<SessionPage />} />
      </Routes>,
      ["/simulasi/scn-1/sesi?mode=praktikum"],
    );

    const finishBtn = await screen.findByRole("button", { name: /Selesaikan Sesi/i });
    await user.click(finishBtn);

    await waitFor(() => {
      expect(screen.getByText(/Akhiri Sesi Praktikum\?/i)).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Yakin ingin mengakhiri sesi praktikum sekarang\?/i),
    ).toBeInTheDocument();
    // Pemicu rahasia TIDAK boleh bocor di dialog praktikum
    expect(screen.queryByText(/IK-01 Warfarin rahasia/i)).not.toBeInTheDocument();
  });
});
