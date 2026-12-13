import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileText, RotateCcw, X } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useCaseDetail } from "@/hooks/useCaseDetail";
import { formatMmSs, useSimulationSession } from "@/hooks/useSimulationSession";
import { usePatientAudio } from "@/hooks/usePatientAudio";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { useGoBack } from "@/hooks/useGoBack";
import { PrescriptionSheet } from "@/components/simulation/PrescriptionSheet";
import { ChronicPrescriptionSheet } from "@/components/simulation/ChronicPrescriptionSheet";
import { SessionHeader } from "@/components/simulation/session/SessionHeader";
import { AvatarPanel } from "@/components/simulation/session/AvatarPanel";
import { TranscriptPanel } from "@/components/simulation/session/TranscriptPanel";
import { SessionControls } from "@/components/simulation/session/SessionControls";
import { ForceFinishModal } from "@/components/simulation/session/ForceFinishModal";
import {
  DEFAULT_MANDIRI_TIMER_CONFIG,
  loadMandiriTimerConfig,
  saveSessionTimerSnapshot,
} from "@/lib/mandiriTimer";
import {
  base64AudioToBlob,
  resolvePatientAvatarModel,
  type PatientEmotion,
} from "@/lib/avatarVisemes";
import type { CaseMode } from "@/types/simulation";

export default function SessionPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const goBack = useGoBack("/simulasi");

  const profile = useAuthStore((s) => s.profile);
  const rawMode = sp.get("mode");
  const mode: CaseMode = rawMode === "mandiri" ? "mandiri" : "praktikum";
  const tugasId = sp.get("tugas");

  const [size, setSize] = useState(16);
  const [showForceFinishModal, setShowForceFinishModal] = useState(false);
  const [showPracticumConfirmModal, setShowPracticumConfirmModal] = useState(false);
  const [showPrescriptionModal, setShowPrescriptionModal] = useState(false);
  const [pendingMissingItems, setPendingMissingItems] = useState<string[]>([]);

  const { data: caseDetail } = useCaseDetail(id, mode, tugasId);
  const initialMandiriConfig = useMemo(
    () => (mode === "mandiri" && id ? loadMandiriTimerConfig(id) : null),
    [id, mode],
  );

  const spaceHoldActiveRef = useRef<boolean>(false);

  const {
    sessionId,
    activeTimerConfig,
    isPracticumBlocked,
    isResumed,
    isPageVisible,
    isSessionFinished,
    personaContext,
    messages,
    studentTurnCount,
    elapsedSec,
    elapsedLabel,
    resumedFromLabel,
    isStarting,
    isSending,
    isFinishing,
    canFinishSession,
    finishResult,
    patientEmotion: sessionEmotion,
    latestPatientSpeech,
    error,
    sendMessage,
    finishSession,
    syncDurationToServer,
    retryStartSession,
  } = useSimulationSession({
    skenarioId: id ?? "",
    mode,
    idMahasiswa: profile?.id ?? "",
    studentName: profile?.nama_lengkap ?? "Mahasiswa",
    allowLocalFallback: false,
    konfigurasiWaktu: initialMandiriConfig,
  });

  const timerPolicy = useMemo(() => {
    if (mode === "mandiri") {
      const cfg = activeTimerConfig ?? initialMandiriConfig ?? DEFAULT_MANDIRI_TIMER_CONFIG;
      const limitActive = cfg.batas_waktu_aktif !== false;
      const penaltyActive = limitActive && cfg.penalti_aktif === true;
      return {
        batasWaktuAktif: limitActive,
        maksDurasiSimulasiMenit: cfg.maks_durasi_simulasi_menit,
        maksDurasiDokumentasiMenit: cfg.maks_durasi_dokumentasi_menit,
        penaltiOvertimeSimulasi: penaltyActive ? cfg.penalti_overtime_simulasi : 0,
        penaltiOvertimeDokumentasi: penaltyActive ? cfg.penalti_overtime_dokumentasi : 0,
      };
    }
    return {
      batasWaktuAktif: true,
      maksDurasiSimulasiMenit: caseDetail?.maksDurasiSimulasiMenit ?? 10,
      maksDurasiDokumentasiMenit: caseDetail?.maksDurasiDokumentasiMenit ?? 3,
      penaltiOvertimeSimulasi: caseDetail?.penaltiOvertimeSimulasi ?? 3,
      penaltiOvertimeDokumentasi: caseDetail?.penaltiOvertimeDokumentasi ?? 3,
    };
  }, [mode, activeTimerConfig, initialMandiriConfig, caseDetail]);

  useEffect(() => {
    if (!sessionId) return;
    saveSessionTimerSnapshot(sessionId, timerPolicy);
  }, [sessionId, timerPolicy]);

  useEffect(() => {
    if (!sessionId) return;
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["catalog"] });
  }, [sessionId, queryClient]);

  const simLimitSec = timerPolicy.maksDurasiSimulasiMenit * 60;
  const simLimitLabel = timerPolicy.batasWaktuAktif ? formatMmSs(simLimitSec) : undefined;
  const isSimOvertime = timerPolicy.batasWaktuAktif && elapsedSec > simLimitSec;

  const {
    audioElement,
    alignment,
    isPlaying: isAudioPlaying,
    playAudio,
    playTextLipSync,
    stopAudio,
  } = usePatientAudio(id ?? sessionId);

  const lastPlayedSpeechIdRef = useRef<string | null>(null);

  useEffect(() => {
    lastPlayedSpeechIdRef.current = null;
  }, [id, sessionId]);

  useEffect(() => {
    if (!latestPatientSpeech) return;
    if (lastPlayedSpeechIdRef.current === latestPatientSpeech.id) return;
    lastPlayedSpeechIdRef.current = latestPatientSpeech.id;

    if (latestPatientSpeech.audioBase64) {
      try {
        const audioBlob = base64AudioToBlob(
          latestPatientSpeech.audioBase64,
          latestPatientSpeech.audioMimeType,
        );
        void playAudio({
          src: audioBlob,
          alignment: latestPatientSpeech.alignment,
        });
        return;
      } catch {
        // Jatuh ke lip-sync sintetis bila base64 tidak valid
      }
    }

    if (latestPatientSpeech.text) {
      playTextLipSync(latestPatientSpeech.text, {
        jenisKelamin: personaContext?.patient.jenisKelamin,
      });
    }
  }, [latestPatientSpeech, personaContext?.patient.jenisKelamin, playAudio, playTextLipSync]);

  const patientEmotion: PatientEmotion = isSessionFinished ? "relieved" : sessionEmotion;

  const sttContextHint = useMemo(() => {
    if (!personaContext) return "";
    const parts = [
      personaContext.patient.nama,
      ...(personaContext.briefSummary?.obat ?? []),
      ...(personaContext.patient.obatLainSuplemen ?? []),
      ...(personaContext.glossary ?? []).map((g) => g.istilah),
      personaContext.judul,
    ];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const raw of parts) {
      const cleaned = (raw ?? "").trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(cleaned);
    }
    return unique.join(", ");
  }, [personaContext]);

  const voiceDisabled =
    !sessionId || isStarting || isSending || isFinishing || isSessionFinished || isPracticumBlocked;

  const {
    isRecording,
    isTranscribing,
    recordTime,
    audioLevel,
    recorderError,
    startRecording,
    stopRecording,
    toggleRecording,
    cancelRecording,
  } = useVoiceRecorder({
    onBeforeStart: stopAudio,
    contextHint: sttContextHint,
    disabled: voiceDisabled,
    keepStreamWarm: Boolean(sessionId) && !isSessionFinished && !isPracticumBlocked,
    onTranscribed: ({ transcript, statusAsrValid, vocalMetrics, sttReceiptId }) => {
      const cleanText = transcript.trim();
      if (!cleanText || voiceDisabled) return;
      stopAudio();
      void sendMessage(cleanText, {
        statusAsrValid,
        vocalMetrics: vocalMetrics ?? null,
        sttReceiptId: sttReceiptId ?? null,
      });
    },
  });

  const handleCancelRecording = useCallback(() => {
    spaceHoldActiveRef.current = false;
    cancelRecording();
  }, [cancelRecording]);

  const isAnyModalOpen =
    showPrescriptionModal || showForceFinishModal || showPracticumConfirmModal;

  // Simpan status terbaru di ref agar listener keyboard tahan Space selalu stabil tanpa melewatkan keyup
  const spaceControlRef = useRef({
    voiceDisabled,
    isRecording,
    isTranscribing,
    isAnyModalOpen,
    startRecording,
    stopRecording,
  });

  useEffect(() => {
    spaceControlRef.current = {
      voiceDisabled,
      isRecording,
      isTranscribing,
      isAnyModalOpen,
      startRecording,
      stopRecording,
    };
  }, [voiceDisabled, isRecording, isTranscribing, isAnyModalOpen, startRecording, stopRecording]);

  // Pintasan tahan Space untuk bicara: tekan & tahan Space untuk merekam, lepas Space untuk berhenti & langsung kirim
  useEffect(() => {
    const isSpaceKey = (e: KeyboardEvent): boolean => e.code === "Space" || e.key === " ";

    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isSpaceKey(e)) return;
      const state = spaceControlRef.current;
      const hasActiveDialog = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"]'),
      );
      if (state.isAnyModalOpen || hasActiveDialog || isTypingTarget(e.target)) return;

      // Cegah scroll halaman maupun klik tombol terfokus selama tombol Space ditekan/ditahan
      e.preventDefault();
      if (e.repeat) return;
      if (state.voiceDisabled || state.isTranscribing) return;

      if (!state.isRecording && !spaceHoldActiveRef.current) {
        spaceHoldActiveRef.current = true;
        void state.startRecording();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!isSpaceKey(e)) return;
      const state = spaceControlRef.current;
      if (spaceHoldActiveRef.current) {
        e.preventDefault();
        spaceHoldActiveRef.current = false;
        state.stopRecording();
      } else if (!state.isAnyModalOpen && !isTypingTarget(e.target)) {
        e.preventDefault();
      }
    };

    const handleReleaseIfBlurred = () => {
      if (!spaceHoldActiveRef.current) return;
      spaceHoldActiveRef.current = false;
      spaceControlRef.current.stopRecording();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleReleaseIfBlurred();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleReleaseIfBlurred);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleReleaseIfBlurred);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const patientModelUrl =
    isStarting && !personaContext
      ? undefined
      : resolvePatientAvatarModel(personaContext?.patient.jenisKelamin);

  const patientName = personaContext?.patient.nama ?? "Pasien";
  const subtitleParts = [
    personaContext?.patient.kategoriUsia,
    personaContext?.patient.jenisKelamin,
    personaContext?.patient.peranKomunikasi,
  ].filter(Boolean);
  const subtitle = subtitleParts.join(" · ") || "Simulasi KIE";

  const handleExitSession = () => {
    handleCancelRecording();
    stopAudio();
    if (!isSessionFinished) {
      void syncDurationToServer(sessionId, elapsedSec, true);
    }
    goBack(id ? `/simulasi/${id}?mode=${mode}` : "/simulasi");
  };

  const invalidateStudentProgress = () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["catalog"] });
  };

  const resolvePostFinishPath = (
    targetSessionId: string,
    evalStatus?: string | null,
  ): string => {
    const norm = (evalStatus || "").trim().toLowerCase().replace(/_/g, " ");
    if (norm === "tidak cukup data" || norm === "tidak dapat dinilai") {
      return `/rapor?sesi=${encodeURIComponent(targetSessionId)}`;
    }
    return `/dokumentasi?sesi=${encodeURIComponent(targetSessionId)}`;
  };

  useEffect(() => {
    if (!showPracticumConfirmModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isFinishing) {
        setShowPracticumConfirmModal(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPracticumConfirmModal, isFinishing]);

  const handleFinishClick = async () => {
    handleCancelRecording();
    stopAudio();

    if (mode === "praktikum") {
      setShowPracticumConfirmModal(true);
      return;
    }

    const res = await finishSession({
      forceFinish: false,
      discardOnForceFinish: false,
    });
    if (!res) return;

    if (res.canFinish && sessionId) {
      invalidateStudentProgress();
      navigate(resolvePostFinishPath(sessionId, res.evaluationStatus), { replace: true });
      return;
    }

    if (!res.canFinish && mode === "mandiri") {
      setPendingMissingItems(res.missingItems ?? []);
      setShowForceFinishModal(true);
    }
  };

  const handleConfirmFinishPracticum = async () => {
    handleCancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: false,
    });
    if (res?.canFinish && sessionId) {
      invalidateStudentProgress();
      setShowPracticumConfirmModal(false);
      navigate(resolvePostFinishPath(sessionId, res.evaluationStatus), { replace: true });
    }
  };

  const handleConfirmSaveAndFinish = async () => {
    handleCancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: false,
    });
    if (res?.canFinish) {
      invalidateStudentProgress();
      setShowForceFinishModal(false);
      navigate(
        sessionId ? resolvePostFinishPath(sessionId, res.evaluationStatus) : "/riwayat",
        { replace: true },
      );
    }
  };

  const handleConfirmDiscardAndFinish = async () => {
    handleCancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: true,
    });
    if (res?.canFinish) {
      invalidateStudentProgress();
      setShowForceFinishModal(false);
      navigate("/riwayat", { replace: true });
    }
  };

  const isChronicPrescription =
    personaContext?.jenis === "resep_kronis" ||
    Boolean(caseDetail?.chronicRx) ||
    (caseDetail?.category || "").toUpperCase().includes("KRONIS");

  const isAcutePrescription =
    personaContext?.jenis === "resep_akut" ||
    Boolean(caseDetail?.prescription) ||
    (caseDetail?.category || "").toUpperCase().includes("AKUT");

  const canViewPrescription =
    (isChronicPrescription || isAcutePrescription) &&
    Boolean(
      caseDetail?.chronicRx ||
        caseDetail?.prescription ||
        (personaContext?.briefSummary?.obat?.length ?? 0) > 0,
    );

  // Tutup modal salinan resep dengan tombol Escape
  useEffect(() => {
    if (!showPrescriptionModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowPrescriptionModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPrescriptionModal]);

  // Konservasi hint: mode praktikum hanya menampilkan kategori umum tanpa bocoran pemicu spesifik
  const finishHint = isSessionFinished
    ? "Sesi selesai. Lanjut ke halaman evaluasi."
    : isFinishing
      ? "Memeriksa kelengkapan sesi..."
      : mode === "praktikum"
        ? studentTurnCount < 1
          ? "Lakukan minimal 1 percakapan sebelum mengakhiri sesi."
          : "Klik Selesaikan Sesi jika konseling sudah selesai untuk lanjut ke dokumentasi."
        : finishResult && !finishResult.canFinish && finishResult.missingItems.length > 0
          ? `Belum terpenuhi: ${finishResult.missingItems.join(" • ")}`
          : "Klik Selesaikan Sesi kapan saja jika ingin mengakhiri latihan.";

  if (isPracticumBlocked) {
    return (
      <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-amber-200 bg-white p-7 text-center shadow-sm">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-amber-100 text-amber-800">
          <AlertTriangle size={24} />
        </div>
        <h1 className="mt-4 font-serif text-xl font-bold text-navy-900">
          Sesi Praktikum Tidak Dapat Dimulai
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {error ||
            "Tugas praktikum ini sudah diselesaikan, melewati tenggat, atau kelas Anda sedang diarsipkan."}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/riwayat"
            className="rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            Lihat Riwayat &amp; Rapor
          </Link>
          <button
            type="button"
            onClick={() => navigate("/simulasi")}
            className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-ink transition hover:bg-slate-50"
          >
            Kembali ke Daftar Kasus
          </button>
        </div>
      </div>
    );
  }

  if (!isStarting && !sessionId && error) {
    return (
      <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-red-200 bg-white p-7 text-center shadow-sm">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-red-50 text-red-600">
          <AlertTriangle size={24} />
        </div>
        <h1 className="mt-4 font-serif text-xl font-bold text-navy-900">
          Gagal Memulai Sesi Simulasi
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{error}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void retryStartSession()}
            className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-navy-800"
          >
            <RotateCcw size={14} /> Coba Mulai Ulang
          </button>
          <button
            type="button"
            onClick={handleExitSession}
            className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs font-semibold text-ink transition hover:bg-slate-50"
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 lg:h-[calc(100vh-7rem)]">
      <div data-tour="session-header">
        <SessionHeader
          title={personaContext?.judul || "Sesi Simulasi KIE"}
          modeLabel={mode.toUpperCase()}
          elapsed={elapsedLabel}
          limit={simLimitLabel}
          isOvertime={isSimOvertime}
          overtimePenalty={timerPolicy.penaltiOvertimeSimulasi}
          onExit={handleExitSession}
          showPrescriptionButton={canViewPrescription}
          onOpenPrescription={() => setShowPrescriptionModal(true)}
        />
      </div>

      {isSimOvertime && !isSessionFinished && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900"
        >
          Waktu simulasi telah melewati {simLimitLabel}. Anda tetap dapat menyelesaikan konseling
          hingga tuntas
          {timerPolicy.penaltiOvertimeSimulasi > 0 ? (
            <>
              {" "}
              dengan pengurangan <b>−{timerPolicy.penaltiOvertimeSimulasi} poin</b> pada nilai
              gabungan.
            </>
          ) : (
            " tanpa pengurangan poin."
          )}
        </div>
      )}

      {isResumed && !isSessionFinished && (
        <div
          role="status"
          className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-sky-900"
        >
          Sesi dilanjutkan otomatis dari durasi terakhir ({resumedFromLabel || elapsedLabel})
          {mode === "mandiri" && !isPageVisible ? " — timer dijeda karena tab tidak aktif." : "."}
        </div>
      )}

      {(error || recorderError) && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
        >
          {recorderError || error}
        </div>
      )}

      {isSessionFinished && finishResult?.canFinish && (
        <div
          role="status"
          className="rounded-xl border border-lime-300 bg-lime-50 px-4 py-2.5 text-xs font-semibold text-lime-900"
        >
          Sesi telah selesai. Mengarahkan ke tahap berikutnya...
        </div>
      )}

      <div className="grid flex-1 gap-4 lg:min-h-0 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div data-tour="session-avatar" className="min-h-0">
          <AvatarPanel
            modelUrl={patientModelUrl}
            audioElement={audioElement}
            alignment={alignment}
            emotion={patientEmotion}
            emotionSegments={isSessionFinished ? undefined : latestPatientSpeech?.emotionSegments}
            thinking={isSending && !isAudioPlaying}
            name={patientName}
            subtitle={subtitle}
            patientStatus={
              isStarting
                ? "Menyiapkan Sesi..."
                : isSessionFinished
                  ? "Pasien Pamit"
                  : isAudioPlaying
                    ? "Pasien Berbicara"
                    : isSending
                      ? "Pasien Merespons"
                      : messages.length === 0 && isAcutePrescription
                        ? "Menunggu Sapaan Apoteker"
                        : "Pasien Mendengarkan"
            }
            virtualStatus={
              isSessionFinished
                ? "Sesi Selesai"
                : isAudioPlaying
                  ? "Sedang Berbicara..."
                  : isSending
                    ? "Sedang Merespons..."
                    : "Pasien Virtual Siap"
            }
            speaking={isAudioPlaying || isSending}
          />
        </div>

        <div className="flex min-h-0 flex-col">
          <div data-tour="session-transcript" className="min-h-0 flex-1">
            <TranscriptPanel
              messages={messages}
              fontSize={size}
              onFontSize={(d) => setSize((s) => Math.min(22, Math.max(12, s + d)))}
              typing={isSending}
              emptyHint={
                isAcutePrescription
                  ? "Pasien telah menyerahkan salinan resep dokter di loket dan menunggu Anda. Awali sesi dengan sapaan, verifikasi nama lengkap pasien, dan konfirmasi resep baru."
                  : undefined
              }
            />
          </div>
        </div>
      </div>

      <div data-tour="session-controls">
        <SessionControls
          recording={isRecording}
          isTranscribing={isTranscribing}
          isSending={isSending || isStarting}
          recordTime={recordTime}
          audioLevel={audioLevel}
          canFinish={canFinishSession}
          studentTurnCount={studentTurnCount}
          mode={mode}
          isFinishing={isFinishing}
          isSessionFinished={isSessionFinished || isPracticumBlocked}
          finishHint={finishHint}
          onToggleRecord={toggleRecording}
          onCancelRecord={handleCancelRecording}
          onFinish={handleFinishClick}
          onDiscardZeroTurn={() => {
            handleCancelRecording();
            stopAudio();
            setPendingMissingItems([]);
            setShowForceFinishModal(true);
          }}
        />
      </div>

      <ForceFinishModal
        open={showForceFinishModal}
        isSubmitting={isFinishing}
        studentTurnCount={studentTurnCount}
        missingItems={pendingMissingItems}
        onCancel={() => setShowForceFinishModal(false)}
        onConfirmSaveAndFinish={handleConfirmSaveAndFinish}
        onConfirmDiscardAndFinish={handleConfirmDiscardAndFinish}
      />

      {showPrescriptionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="prescription-modal-title"
          onClick={() => setShowPrescriptionModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/45 p-4 backdrop-blur-[1px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-cream shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-line bg-white px-5 py-3.5">
              <div className="flex items-center gap-2 text-navy-900">
                <FileText size={17} />
                <h2 id="prescription-modal-title" className="text-sm font-bold sm:text-base">
                  {isChronicPrescription ? "Salinan Resep Kronis" : "Salinan Resep Dokter"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPrescriptionModal(false)}
                aria-label="Tutup salinan resep"
                className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto p-4 sm:p-5">
              {isChronicPrescription && caseDetail?.chronicRx ? (
                <ChronicPrescriptionSheet rx={caseDetail.chronicRx} />
              ) : caseDetail?.prescription ? (
                <PrescriptionSheet
                  rx={caseDetail.prescription}
                  prescriptionNumber={personaContext?.kodeSkenario || caseDetail.caseLabel}
                />
              ) : (
                <div className="rounded-xl border border-line bg-white p-5 text-sm">
                  <p className="font-semibold text-navy-900">Ringkasan Resep</p>
                  <ul className="mt-3 space-y-2">
                    {(personaContext?.briefSummary?.obat ?? []).map((obat, idx) => (
                      <li key={`${obat}-${idx}`} className="rounded-lg border border-line px-3.5 py-2.5">
                        <p className="font-semibold text-ink">R/ {obat}</p>
                        {personaContext?.briefSummary?.signa?.[idx] && (
                          <p className="mt-0.5 text-xs text-muted">
                            Signa: {personaContext.briefSummary.signa[idx]}
                          </p>
                        )}
                        {personaContext?.briefSummary?.jumlah?.[idx] && (
                          <p className="mt-0.5 text-xs text-muted">
                            Jumlah: {personaContext.briefSummary.jumlah[idx]}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-line bg-white px-5 py-3">
              <button
                type="button"
                onClick={() => setShowPrescriptionModal(false)}
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-navy-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {showPracticumConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="practicum-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-xl">
            <h2
              id="practicum-confirm-title"
              className="font-serif text-lg font-bold text-navy-900"
            >
              Akhiri Sesi Praktikum?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Yakin ingin mengakhiri sesi praktikum sekarang? Pastikan seluruh informasi dan edukasi
              sudah Anda sampaikan. Setelah diakhiri, percakapan tidak bisa dilanjutkan lagi dan
              Anda akan langsung masuk ke formulir dokumentasi konseling.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isFinishing}
                onClick={() => setShowPracticumConfirmModal(false)}
                className="rounded-xl border border-line bg-cream px-4 py-2 text-xs font-semibold text-navy-900 hover:bg-sky-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handleConfirmFinishPracticum}
                className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white hover:bg-navy-800 disabled:opacity-50"
              >
                {isFinishing ? "Memproses..." : "Ya, Akhiri & Lanjut Dokumentasi"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}