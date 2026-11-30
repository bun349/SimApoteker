import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Send } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useSimulationSession } from "@/hooks/useSimulationSession";
import { usePatientAudio } from "@/hooks/usePatientAudio";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import type { TurnVocalMetrics } from "@/api/simulation";
import { SessionHeader } from "@/components/simulation/session/SessionHeader";
import { AvatarPanel } from "@/components/simulation/session/AvatarPanel";
import { TranscriptPanel } from "@/components/simulation/session/TranscriptPanel";
import { SessionControls } from "@/components/simulation/session/SessionControls";
import { ForceFinishModal } from "@/components/simulation/session/ForceFinishModal";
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

  const profile = useAuthStore((s) => s.profile);
  const rawMode = sp.get("mode");
  const mode: CaseMode = rawMode === "mandiri" ? "mandiri" : "praktikum";

  const [size, setSize] = useState(16);
  const [draftText, setDraftText] = useState("");
  const [showForceFinishModal, setShowForceFinishModal] = useState(false);
  const [showPracticumConfirmModal, setShowPracticumConfirmModal] = useState(false);
  const [pendingMissingItems, setPendingMissingItems] = useState<string[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastAsrValidRef = useRef<boolean>(true);
  const pendingVocalMetricsRef = useRef<TurnVocalMetrics | null>(null);
  const spaceHoldActiveRef = useRef<boolean>(false);

  const {
    sessionId,
    isPracticumBlocked,
    isResumed,
    isPageVisible,
    isSessionFinished,
    personaContext,
    messages,
    studentTurnCount,
    elapsedSec,
    elapsedLabel,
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
  } = useSimulationSession({
    skenarioId: id ?? "",
    mode,
    idMahasiswa: profile?.id ?? "",
    studentName: profile?.nama_lengkap ?? "Mahasiswa",
  });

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
      playTextLipSync(latestPatientSpeech.text);
    }
  }, [latestPatientSpeech, playAudio, playTextLipSync]);

  const patientEmotion: PatientEmotion = isSessionFinished ? "relieved" : sessionEmotion;

  const sttContextHint = useMemo(() => {
    const obat = personaContext?.briefSummary?.obat ?? [];
    const glossaryTerms = (personaContext?.glossary ?? []).map((g) => g.istilah);
    return [...obat, ...glossaryTerms].filter(Boolean).join(", ");
  }, [personaContext]);

  const voiceDisabled =
    isSending || isFinishing || isSessionFinished || isPracticumBlocked;

  const {
    isRecording,
    isTranscribing,
    recordTime,
    recorderError,
    startRecording,
    stopRecording,
    toggleRecording,
    cancelRecording,
    clearRecorderError,
  } = useVoiceRecorder({
    onBeforeStart: stopAudio,
    contextHint: sttContextHint,
    disabled: voiceDisabled,
    onTranscribed: ({ transcript, statusAsrValid, vocalMetrics }) => {
      lastAsrValidRef.current = statusAsrValid;
      pendingVocalMetricsRef.current = vocalMetrics ?? null;
      setDraftText((prev) => {
        const trimmedPrev = prev.trim();
        return trimmedPrev ? `${trimmedPrev} ${transcript}` : transcript;
      });
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    },
  });

  // Pintasan tahan Space untuk bicara (saat fokus tidak sedang mengetik di input/textarea)
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || voiceDisabled || isTranscribing) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      if (!isRecording && !spaceHoldActiveRef.current) {
        spaceHoldActiveRef.current = true;
        void startRecording();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !spaceHoldActiveRef.current) return;
      e.preventDefault();
      spaceHoldActiveRef.current = false;
      stopRecording();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [isRecording, isTranscribing, startRecording, stopRecording, voiceDisabled]);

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
    cancelRecording();
    stopAudio();
    if (!isSessionFinished) {
      void syncDurationToServer(sessionId, elapsedSec, true);
    }
    navigate(id ? `/simulasi/${id}?mode=${mode}` : "/simulasi");
  };

  const handleSendText = async (e: FormEvent) => {
    e.preventDefault();
    if (
      !draftText.trim() ||
      isSending ||
      isFinishing ||
      isSessionFinished ||
      isPracticumBlocked ||
      isTranscribing
    ) {
      return;
    }
    if (isRecording) {
      cancelRecording();
    }
    stopAudio();
    clearRecorderError();
    const textToSend = draftText;
    const asrValid = lastAsrValidRef.current;
    const vocalMetrics = pendingVocalMetricsRef.current;
    lastAsrValidRef.current = true;
    pendingVocalMetricsRef.current = null;
    setDraftText("");
    await sendMessage(textToSend, {
      statusAsrValid: asrValid,
      vocalMetrics,
    });
  };

  const handleFinishClick = async () => {
    if (mode === "praktikum") {
      setShowPracticumConfirmModal(true);
      return;
    }

    cancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: false,
      discardOnForceFinish: false,
    });
    if (!res) return;

    if (res.canFinish && sessionId) {
      navigate(`/dokumentasi?sesi=${encodeURIComponent(sessionId)}`, { replace: true });
      return;
    }

    if (!res.canFinish && mode === "mandiri") {
      setPendingMissingItems(res.missingItems ?? []);
      setShowForceFinishModal(true);
    }
  };

  const handleConfirmFinishPracticum = async () => {
    cancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: false,
    });
    if (res?.canFinish && sessionId) {
      setShowPracticumConfirmModal(false);
      navigate(`/dokumentasi?sesi=${encodeURIComponent(sessionId)}`, { replace: true });
    }
  };

  const handleConfirmSaveAndFinish = async () => {
    cancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: false,
    });
    if (res?.canFinish) {
      setShowForceFinishModal(false);
      navigate(
        sessionId ? `/dokumentasi?sesi=${encodeURIComponent(sessionId)}` : "/riwayat",
        { replace: true },
      );
    }
  };

  const handleConfirmDiscardAndFinish = async () => {
    cancelRecording();
    stopAudio();
    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: true,
    });
    if (res?.canFinish) {
      setShowForceFinishModal(false);
      navigate("/riwayat", { replace: true });
    }
  };

  // Konservasi hint: mode praktikum hanya menampilkan kategori umum tanpa bocoran pemicu spesifik
  const finishHint = isSessionFinished
    ? "Sesi telah berakhir. Pasien sudah pamit dan sesi diarahkan ke evaluasi."
    : isFinishing
      ? "Memeriksa kelengkapan pemicu & rencana tindak lanjut..."
      : mode === "praktikum"
        ? studentTurnCount < 1
          ? "Lakukan minimal 1 giliran percakapan sebelum menyelesaikan sesi praktikum."
          : "Tekan Selesaikan Sesi jika konseling telah selesai untuk melanjutkan ke dokumentasi kefarmasian."
        : finishResult && !finishResult.canFinish && finishResult.missingItems.length > 0
          ? `Belum terpenuhi: ${finishResult.missingItems.join(" • ")}`
          : "Mode mandiri: jika syarat belum lengkap, menekan Selesaikan Sesi akan membuka opsi konfirmasi pengakhiran/penghapusan sesi.";

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 lg:h-[calc(100vh-7rem)]">
      <SessionHeader
        title={personaContext?.judul || "Sesi Simulasi KIE"}
        modeLabel={mode.toUpperCase()}
        elapsed={elapsedLabel}
        limit="10:00"
        onExit={handleExitSession}
      />

      {isResumed && !isSessionFinished && (
        <div
          role="status"
          className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-sky-900"
        >
          Sesi dilanjutkan otomatis dari durasi terakhir ({elapsedLabel})
          {!isPageVisible ? " — timer dijeda karena tab tidak aktif." : "."}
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
          Sesi telah diakhiri dengan status evaluasi:{" "}
          <span className="uppercase">{finishResult.evaluationStatus}</span>.
        </div>
      )}

      <div className="grid flex-1 gap-4 lg:min-h-0 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <AvatarPanel
          modelUrl={patientModelUrl}
          audioElement={audioElement}
          alignment={alignment}
          emotion={patientEmotion}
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
                    : "Pasien Mendengarkan"
          }
          audioLabel={isAudioPlaying ? "Suara Pasien Aktif" : "16kHz Audio Aktif"}
          virtualStatus={
            isSessionFinished
              ? "Sesi Selesai"
              : isAudioPlaying
                ? "Sedang Berbicara..."
                : isSending
                  ? "Sedang Merespons..."
                  : "Virtual Pasien Standby"
          }
          speaking={isAudioPlaying || isSending}
        />

        <div className="flex min-h-0 flex-col gap-3">
          <div className="min-h-0 flex-1">
            <TranscriptPanel
              messages={messages}
              fontSize={size}
              onFontSize={(d) => setSize((s) => Math.min(22, Math.max(12, s + d)))}
              typing={isSending}
            />
          </div>

          <form
            onSubmit={handleSendText}
            className="flex items-center gap-2 rounded-2xl border border-line bg-white px-4 py-2.5 shadow-sm"
          >
            <input
              ref={inputRef}
              type="text"
              value={draftText}
              onChange={(e) => {
                setDraftText(e.target.value);
                if (recorderError) clearRecorderError();
              }}
              disabled={
                isSending || isFinishing || isSessionFinished || isPracticumBlocked || isTranscribing
              }
              placeholder={
                isPracticumBlocked
                  ? "Percobaan praktikum untuk skenario ini sudah selesai."
                  : isSessionFinished
                    ? "Sesi percakapan telah selesai."
                    : isTranscribing
                      ? "Mentranskripsi suara Anda..."
                      : isStarting
                        ? "Ketik tanggapan apoteker di sini (menghubungkan sesi...)"
                        : "Ketik atau rekam suara tanggapan apoteker (cek istilah obat lalu tekan Enter)..."
              }
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted/60 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={
                !draftText.trim() ||
                isSending ||
                isFinishing ||
                isSessionFinished ||
                isPracticumBlocked ||
                isTranscribing
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send size={14} /> Kirim
            </button>
          </form>
        </div>
      </div>

      <SessionControls
        recording={isRecording}
        isTranscribing={isTranscribing}
        recordTime={recordTime}
        canFinish={canFinishSession}
        mode={mode}
        isFinishing={isFinishing}
        isSessionFinished={isSessionFinished || isPracticumBlocked}
        finishHint={finishHint}
        onToggleRecord={toggleRecording}
        onCancelRecord={cancelRecording}
        onFinish={handleFinishClick}
      />

      <ForceFinishModal
        open={showForceFinishModal}
        isSubmitting={isFinishing}
        studentTurnCount={studentTurnCount}
        missingItems={pendingMissingItems}
        onCancel={() => setShowForceFinishModal(false)}
        onConfirmSaveAndFinish={handleConfirmSaveAndFinish}
        onConfirmDiscardAndFinish={handleConfirmDiscardAndFinish}
      />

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
              Setelah diakhiri, percakapan tidak dapat dilanjutkan kembali dan Anda akan
              langsung diarahkan ke halaman pengisian dokumentasi kefarmasian.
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