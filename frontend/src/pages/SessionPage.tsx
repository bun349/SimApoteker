import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileText,
  HelpCircle,
  Loader2,
  Lock,
  Mic,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useUiStore } from "@/store/uiStore";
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
import { ForceFinishModal } from "@/components/simulation/session/ForceFinishModal";
import { cn } from "@/lib/utils";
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

const RE_PRESCRIPTION_HANDOVER =
  /\b(resep|resepnya|salinan|tebus|menebus|iter|kopi\s+resep|copy\s+resep|obat\s+rutin|obat\s+bulanan|surat\s+dokter|ini\s+obatnya|ambil\s+obat|serahkan|menyerahkan|kasih\s+resep|ngasih\s+resep|berikan\s+resep)\b/i;

export default function SessionPage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const goBack = useGoBack("/simulasi");

  const profile = useAuthStore((s) => s.profile);
  const requestTourStart = useUiStore((s) => s.requestTourStart);
  const rawMode = sp.get("mode");
  const mode: CaseMode = rawMode === "mandiri" ? "mandiri" : "praktikum";
  const tugasId = sp.get("tugas");

  const [size, setSize] = useState(14);
  const [showTranscript, setShowTranscript] = useState(false);
  const [dismissedResumedNotice, setDismissedResumedNotice] = useState(false);
  const [chronicPrescriptionUnlocked, setChronicPrescriptionUnlocked] = useState(false);
  const [hasAvatarDeparted, setHasAvatarDeparted] = useState(false);
  const [showForceFinishModal, setShowForceFinishModal] = useState(false);
  const [showMandiriEarlyExitModal, setShowMandiriEarlyExitModal] = useState(false);
  const [showPracticumConfirmModal, setShowPracticumConfirmModal] = useState(false);
  const [showPrescriptionModal, setShowPrescriptionModal] = useState(false);
  const [pendingMissingItems] = useState<string[]>([]);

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
    finishResult,
    patientEmotion: sessionEmotion,
    latestPatientSpeech,
    patientDeparted = false,
    departedSpeechId = null,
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
    isPlaying: isAudioPlaying = false,
    completedSpeechId = null,
    playAudio,
    playTextLipSync,
    stopAudio,
  } = usePatientAudio(id ?? sessionId);

  const lastPlayedSpeechIdRef = useRef<string | null>(null);

  useEffect(() => {
    lastPlayedSpeechIdRef.current = null;
    setDismissedResumedNotice(false);
    setChronicPrescriptionUnlocked(false);
    setHasAvatarDeparted(false);
  }, [id, sessionId]);

  useEffect(() => {
    if (!latestPatientSpeech) return;
    if (lastPlayedSpeechIdRef.current === latestPatientSpeech.id) return;
    lastPlayedSpeechIdRef.current = latestPatientSpeech.id;

    console.log("[ElevenLabs Debug] SessionPage latestPatientSpeech diterima:", {
      speechId: latestPatientSpeech.id,
      hasAudioBase64: Boolean(latestPatientSpeech.audioBase64),
      audioBase64Length: latestPatientSpeech.audioBase64?.length ?? 0,
      audioMimeType: latestPatientSpeech.audioMimeType,
      textPreview: latestPatientSpeech.text?.slice(0, 60),
    });

    if (latestPatientSpeech.audioBase64) {
      try {
        const audioBlob = base64AudioToBlob(
          latestPatientSpeech.audioBase64,
          latestPatientSpeech.audioMimeType,
        );
        console.log("[ElevenLabs Debug] Base64 berhasil dikonversi ke Blob:", {
          size: audioBlob.size,
          type: audioBlob.type,
        });
        void playAudio({
          speechId: latestPatientSpeech.id,
          src: audioBlob,
          alignment: latestPatientSpeech.alignment,
        });
        return;
      } catch (err) {
        console.error("[ElevenLabs Debug] Gagal decode base64AudioToBlob, jatuh ke Web Speech API:", err);
      }
    } else {
      console.warn(
        "[ElevenLabs Debug] Tidak ada audioBase64 dari ElevenLabs pada ucapan ini — fallback ke Web Speech API browser.",
      );
    }

    if (latestPatientSpeech.text && playTextLipSync) {
      playTextLipSync(latestPatientSpeech.text, {
        speechId: latestPatientSpeech.id,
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

  // Tunggu ucapan pamit pasien selesai diputar sebelum avatar pergi & tombol Selesaikan Sesi muncul di balon chat
  useEffect(() => {
    if (!patientDeparted || hasAvatarDeparted) return;
    if (departedSpeechId && latestPatientSpeech?.id === departedSpeechId) {
      if (!isAudioPlaying && completedSpeechId === departedSpeechId) {
        setHasAvatarDeparted(true);
        return;
      }
      // Pengaman jika audio/TTS browser tidak memicu event onend secara normal
      if (!isAudioPlaying) {
        const timer = window.setTimeout(() => {
          setHasAvatarDeparted(true);
        }, 1200);
        return () => window.clearTimeout(timer);
      }
      return;
    }
    if (!isAudioPlaying) {
      setHasAvatarDeparted(true);
    }
  }, [
    patientDeparted,
    hasAvatarDeparted,
    departedSpeechId,
    latestPatientSpeech?.id,
    isAudioPlaying,
    completedSpeechId,
  ]);

  const voiceDisabled =
    !sessionId ||
    isStarting ||
    isSending ||
    isFinishing ||
    isSessionFinished ||
    isPracticumBlocked ||
    hasAvatarDeparted;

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
    showPrescriptionModal ||
    showForceFinishModal ||
    showMandiriEarlyExitModal ||
    showPracticumConfirmModal;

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
    finishMeta?: {
      wajibDokumentasi?: boolean;
      formulirDokumentasi?: ("Formulir 5" | "Formulir 7")[];
    },
  ): string => {
    const norm = (evalStatus || "").trim().toLowerCase().replace(/_/g, " ");
    if (norm === "tidak cukup data" || norm === "tidak dapat dinilai") {
      return `/rapor?sesi=${encodeURIComponent(targetSessionId)}`;
    }
    const forms = finishMeta?.formulirDokumentasi ?? personaContext?.formulirDokumentasi ?? [];
    const wajib = finishMeta?.wajibDokumentasi ?? personaContext?.wajibDokumentasi;
    const docRequired = wajib === true || forms.length > 0;
    if (wajib === false && forms.length === 0) {
      return `/rapor?sesi=${encodeURIComponent(targetSessionId)}`;
    }
    if (!docRequired && wajib === undefined) {
      return `/dokumentasi?sesi=${encodeURIComponent(targetSessionId)}`;
    }
    if (!docRequired) {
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

  const handleEarlyFinishClick = () => {
    handleCancelRecording();
    stopAudio();

    if (mode === "praktikum") {
      setShowPracticumConfirmModal(true);
      return;
    }

    setShowMandiriEarlyExitModal(true);
  };

  const handleCompleteAfterDeparture = async () => {
    handleCancelRecording();
    stopAudio();

    const res = await finishSession({
      forceFinish: true,
      discardOnForceFinish: false,
    });
    if (res?.canFinish && sessionId) {
      invalidateStudentProgress();
      navigate(
        resolvePostFinishPath(sessionId, res.evaluationStatus, {
          wajibDokumentasi: res.wajibDokumentasi,
          formulirDokumentasi: res.formulirDokumentasi,
        }),
        { replace: true },
      );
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
      navigate(
        resolvePostFinishPath(sessionId, res.evaluationStatus, {
          wajibDokumentasi: res.wajibDokumentasi,
          formulirDokumentasi: res.formulirDokumentasi,
        }),
        { replace: true },
      );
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
        sessionId
          ? resolvePostFinishPath(sessionId, res.evaluationStatus, {
              wajibDokumentasi: res.wajibDokumentasi,
              formulirDokumentasi: res.formulirDokumentasi,
            })
          : "/riwayat",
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
      setShowMandiriEarlyExitModal(false);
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

  // Untuk resep kronis, tunggu avatar selesai mengatakan penyerahan resep sebelum tombol Salinan Resep muncul
  useEffect(() => {
    if (!isChronicPrescription || chronicPrescriptionUnlocked) return;

    const patientMessages = messages.filter((m) => m.from === "pasien");
    if (patientMessages.length === 0) return;

    if (isResumed) {
      setChronicPrescriptionUnlocked(true);
      return;
    }

    const handoverMsg =
      patientMessages.find((m) => RE_PRESCRIPTION_HANDOVER.test(m.text)) ??
      (studentTurnCount >= 2 ? patientMessages[patientMessages.length - 1] : null);

    if (!handoverMsg) return;

    if (latestPatientSpeech?.id === handoverMsg.id) {
      if (!isAudioPlaying && completedSpeechId === handoverMsg.id) {
        setChronicPrescriptionUnlocked(true);
      }
    } else if (!isAudioPlaying) {
      setChronicPrescriptionUnlocked(true);
    }
  }, [
    isChronicPrescription,
    chronicPrescriptionUnlocked,
    messages,
    isResumed,
    studentTurnCount,
    latestPatientSpeech?.id,
    isAudioPlaying,
    completedSpeechId,
  ]);

  const showPrescriptionButton =
    canViewPrescription &&
    (isAcutePrescription || (isChronicPrescription && chronicPrescriptionUnlocked));

  const latestPatientMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].from === "pasien") {
        return messages[i];
      }
    }
    return null;
  }, [messages]);

  const isAvatarWaitingToSpeak =
    isStarting || isSending || (!latestPatientMessage && !isSessionFinished);

  const isVoiceBusy = isTranscribing || isSending || isStarting;
  const isEarlyFinishDisabled =
    isSessionFinished ||
    isPracticumBlocked ||
    isFinishing ||
    isVoiceBusy ||
    isRecording ||
    (mode === "praktikum" && studentTurnCount < 1);
  const showEarlyLockIcon =
    mode === "praktikum" && studentTurnCount < 1 && !isSessionFinished;
  const isMicDisabled =
    isSessionFinished || isPracticumBlocked || isFinishing || isVoiceBusy || hasAvatarDeparted;

  const turnCaption = isSessionFinished
    ? "Sesi selesai"
    : hasAvatarDeparted
      ? "Pasien telah berpamitan. Klik Selesaikan Sesi pada balon percakapan."
      : isRecording
        ? "Lepas Space atau klik untuk kirim"
        : isTranscribing
          ? "Memproses suara Anda..."
          : isSending || isStarting
            ? "Pasien sedang menyiapkan jawaban..."
            : isAudioPlaying
              ? "Pasien sedang berbicara..."
              : "Giliran Anda";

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
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3.5 lg:h-[calc(100vh-5.75rem)]">
      <div data-tour="session-header">
        <SessionHeader
          title={personaContext?.judul || caseDetail?.title || "Sesi Simulasi KIE"}
          modeLabel={mode.toUpperCase()}
          elapsed={elapsedLabel}
          limit={simLimitLabel}
          isOvertime={isSimOvertime}
          overtimePenalty={timerPolicy.penaltiOvertimeSimulasi}
          onExit={handleExitSession}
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

      {isResumed && !isSessionFinished && !dismissedResumedNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-sky-900"
        >
          <span>
            Sesi dilanjutkan otomatis dari durasi terakhir ({resumedFromLabel || elapsedLabel})
            {mode === "mandiri" && !isPageVisible ? " — timer dijeda karena tab tidak aktif." : "."}
          </span>
          <button
            type="button"
            onClick={() => setDismissedResumedNotice(true)}
            aria-label="Hapus notifikasi durasi sesi"
            title="Hapus notifikasi"
            className="shrink-0 rounded-md p-1 text-sky-700 transition hover:bg-sky-200/60 hover:text-sky-950"
          >
            <X size={14} />
          </button>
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

      {/* Panggung Utama Simulasi */}
      <div
        className="relative flex min-h-[540px] flex-1 flex-col overflow-hidden rounded-3xl border border-line bg-cream bg-cover bg-center shadow-xs dark:border-[#1e2d42] dark:bg-[#0b1220] lg:min-h-0"
        style={{ backgroundImage: "url('/images/pharmacy-bg.jpg')" }}
      >
        {/* Lapisan halus agar kontras UI & dark mode tetap nyaman */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/10 via-transparent to-navy-950/20 dark:from-[#0b1220]/55 dark:via-[#0b1220]/35 dark:to-[#0b1220]/70"
        />

        {/* Avatar 3D berpijak di bagian bawah panggung (bergeser keluar saat pasien pamit) */}
        <div
          data-tour="session-avatar"
          className={cn(
            "absolute inset-0 h-full w-full transition-all duration-700 ease-in-out",
            hasAvatarDeparted && "pointer-events-none translate-x-20 opacity-0",
          )}
        >
          <AvatarPanel
            frameless
            modelUrl={patientModelUrl}
            audioElement={audioElement}
            alignment={alignment}
            emotion={patientEmotion}
            emotionSegments={isSessionFinished ? undefined : latestPatientSpeech?.emotionSegments}
            thinking={isSending && !isAudioPlaying}
            name={patientName}
            subtitle={subtitle}
            speaking={isAudioPlaying || isSending}
          />
        </div>

        {/* Pojok Kiri Atas: Tombol Transkrip & Salinan Resep di bawahnya */}
        <div className="pointer-events-none absolute left-4 top-4 z-20 flex max-w-[calc(100%-2rem)] flex-col items-start gap-2.5 sm:left-5 sm:top-5">
          <button
            type="button"
            data-tour="session-transcript"
            onClick={() => setShowTranscript((prev) => !prev)}
            aria-expanded={showTranscript}
            className="pointer-events-auto inline-flex items-center gap-2.5 rounded-full border border-line bg-white/95 px-3.5 py-2 text-sm font-semibold text-navy-900 shadow-sm backdrop-blur-xs transition hover:border-navy-900/25 hover:bg-slate-50 dark:border-[#263852] dark:bg-[#111c2e]/95 dark:text-slate-100 dark:hover:bg-[#162338]"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-sky-50 text-navy-900 dark:bg-gold-400/15 dark:text-gold-400">
              <ChevronDown
                size={14}
                className={cn("transition-transform duration-200", showTranscript && "rotate-180")}
              />
            </span>
            <span>Transkrip</span>
            {messages.length > 0 && (
              <span className="rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-navy-900 dark:bg-gold-400/20 dark:text-gold-400">
                {messages.length}
              </span>
            )}
          </button>

          {showPrescriptionButton && (
            <button
              type="button"
              onClick={() => setShowPrescriptionModal(true)}
              className="animate-page-enter pointer-events-auto inline-flex items-center gap-2.5 rounded-full border border-line bg-white/95 px-3.5 py-2 text-sm font-semibold text-navy-900 shadow-sm backdrop-blur-xs transition hover:border-navy-900/25 hover:bg-slate-50 dark:border-[#263852] dark:bg-[#111c2e]/95 dark:text-slate-100 dark:hover:bg-[#162338]"
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-sky-50 text-navy-900 dark:bg-gold-400/15 dark:text-gold-400">
                <FileText size={13} />
              </span>
              <span>Salinan Resep</span>
            </button>
          )}

          {showTranscript && (
            <div className="pointer-events-auto mt-0.5 h-[min(360px,48vh)] w-[min(370px,calc(100vw-3rem))] overflow-hidden rounded-2xl shadow-xl ring-1 ring-line/90 dark:ring-[#263852]">
              <TranscriptPanel
                messages={messages}
                fontSize={size}
                onFontSize={(d) => setSize((s) => Math.min(20, Math.max(12, s + d)))}
                typing={isSending}
                emptyHint={
                  isAcutePrescription
                    ? "Pasien telah menyerahkan salinan resep dokter di loket dan menunggu Anda. Awali sesi dengan sapaan, verifikasi nama lengkap pasien, dan konfirmasi resep baru."
                    : undefined
                }
              />
            </div>
          )}
        </div>

        {/* Balon Ucapan di sebelah kanan kepala avatar */}
        <div className="pointer-events-none absolute right-4 top-20 z-10 max-w-[240px] sm:left-[calc(50%+105px)] sm:right-auto sm:top-[25%] sm:max-w-[300px] lg:left-[calc(50%+125px)] lg:max-w-[350px]">
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-auto relative rounded-2xl border border-line bg-white/95 px-5 py-3.5 text-sm leading-relaxed text-ink shadow-[0_10px_28px_-6px_rgba(6,42,77,0.14)] backdrop-blur-xs dark:border-[#263852] dark:bg-[#111c2e]/95 dark:text-slate-100"
          >
            {/* Ekor balon ucapan mengarah ke avatar */}
            <span
              aria-hidden="true"
              className="hidden h-3.5 w-3.5 -translate-y-1/2 rotate-45 rounded-[2px] border-b border-l border-line bg-white sm:absolute sm:-left-2 sm:top-7 sm:block dark:border-[#263852] dark:bg-[#111c2e]"
            />
            {isAvatarWaitingToSpeak ? (
              <span
                className="inline-flex items-center gap-1.5 py-1"
                aria-label="Pasien sedang menunggu untuk berbicara"
              >
                <span className="sr-only">...</span>
                <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
                <span className="h-2 w-2 animate-bounce rounded-full bg-slate-400" />
              </span>
            ) : (
              <>
                <p className="max-h-40 overflow-y-auto whitespace-pre-line font-medium">
                  {latestPatientMessage?.text}
                </p>
                {hasAvatarDeparted && !isSessionFinished && (
                  <div className="mt-3 border-t border-line pt-3 dark:border-[#263852]">
                    <button
                      type="button"
                      disabled={isFinishing}
                      onClick={() => void handleCompleteAfterDeparture()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-navy-900 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-navy-800 disabled:opacity-50 sm:text-sm dark:bg-gold-400 dark:text-[#062a4d] dark:hover:bg-gold-500"
                    >
                      {isFinishing ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={15} />
                      )}
                      {isFinishing ? "Menyelesaikan..." : "Selesaikan Sesi"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Tombol Tekan atau tahan Space untuk bicara di tengah bawah avatar */}
        <div
          data-tour="session-controls"
          className="pointer-events-none absolute inset-x-4 bottom-5 z-20 flex flex-col items-center gap-2 sm:inset-x-5"
        >
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={toggleRecording}
              disabled={isMicDisabled}
              aria-pressed={isRecording}
              className={cn(
                "inline-flex items-center justify-center gap-2.5 rounded-full px-6 py-3 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55",
                isRecording
                  ? "bg-red-600 text-white shadow-[0_10px_24px_-6px_rgba(220,38,38,0.45)] ring-1 ring-white/20 hover:bg-red-700"
                  : "bg-navy-900 text-white shadow-[0_10px_24px_-6px_rgba(6,42,77,0.45)] ring-1 ring-white/20 hover:bg-navy-800 dark:bg-gold-400 dark:text-[#062a4d] dark:shadow-[0_10px_24px_-6px_rgba(245,184,32,0.35)] dark:ring-0 dark:hover:bg-gold-500",
              )}
            >
              {isVoiceBusy ? (
                <Loader2 size={17} className="animate-spin" />
              ) : isRecording ? (
                <Square size={14} fill="currentColor" />
              ) : (
                <Mic size={17} className="text-gold-400 dark:text-[#062a4d]" />
              )}
              <span>
                {isTranscribing
                  ? "Memproses suara..."
                  : isSending || isStarting
                    ? "Menunggu respons..."
                    : isRecording
                      ? `Selesai & Kirim (${recordTime})`
                      : "Tekan atau tahan Space untuk bicara"}
              </span>
              {isRecording && (
                <span aria-hidden="true" className="ml-0.5 inline-flex h-3.5 items-end gap-0.5">
                  {[0.45, 0.9, 1, 0.6].map((weight, idx) => {
                    const pct = Math.max(20, Math.min(100, Math.round(audioLevel * weight * 100)));
                    return (
                      <span
                        key={idx}
                        style={{ height: `${pct}%` }}
                        className="w-0.5 rounded-full bg-white transition-[height] duration-75"
                      />
                    );
                  })}
                </span>
              )}
            </button>

            {isRecording && (
              <button
                type="button"
                onClick={handleCancelRecording}
                disabled={isSessionFinished}
                className="rounded-full border border-line bg-white/95 px-4 py-2.5 text-xs font-semibold text-navy-900 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-[#263852] dark:bg-[#111c2e]/95 dark:text-slate-100 dark:hover:bg-[#162338]"
              >
                Batalkan
              </button>
            )}
          </div>

          <p className="rounded-full border border-line/80 bg-white/90 px-3 py-0.5 text-xs font-medium text-navy-900 shadow-xs backdrop-blur-xs dark:border-[#263852] dark:bg-[#111c2e]/90 dark:text-slate-200">
            {turnCaption}
          </p>
        </div>

        {/* Pojok Kanan Atas: Tombol Panduan Fitur melayang */}
        <div className="pointer-events-none absolute right-4 top-4 z-20 sm:right-5 sm:top-5">
          <button
            type="button"
            data-tour-fab="true"
            onClick={requestTourStart}
            aria-label="Buka panduan fitur halaman ini"
            title="Panduan Fitur"
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-line bg-white/95 px-3.5 py-2 text-xs font-semibold text-navy-900 shadow-sm backdrop-blur-xs transition hover:border-navy-900/30 hover:bg-slate-50 sm:text-sm dark:border-white/15 dark:bg-[#0B172A]/95 dark:text-white dark:hover:border-gold-400/50 dark:hover:bg-[#0F203A]"
          >
            <HelpCircle size={16} className="text-navy-900 dark:text-gold-400" />
            <span className="hidden sm:inline">Panduan Fitur</span>
          </button>
        </div>

        {/* Pojok Kanan: Tombol Akhiri Lebih Awal (selama pasien belum pamit) */}
        {!hasAvatarDeparted && !isSessionFinished && (
          <div className="pointer-events-none absolute right-4 top-16 z-20 flex flex-col items-end gap-1.5 sm:bottom-5 sm:right-5 sm:top-auto">
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
              <button
                data-tour="session-early-finish"
                type="button"
                onClick={handleEarlyFinishClick}
                disabled={isEarlyFinishDisabled}
                title={
                  mode === "mandiri"
                    ? "Akhiri sesi latihan lebih awal (tanpa laporan/rapor)"
                    : finishHint
                }
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold shadow-sm backdrop-blur-xs transition sm:text-sm",
                  !isEarlyFinishDisabled
                    ? "border border-line bg-white/95 text-navy-900 hover:border-navy-900/30 hover:bg-slate-50 dark:border-[#263852] dark:bg-[#111c2e]/95 dark:text-slate-100 dark:hover:bg-[#162338]"
                    : "cursor-not-allowed border border-line/80 bg-white/80 text-slate-400 dark:border-[#1e2d42] dark:bg-[#111c2e]/70 dark:text-slate-500",
                )}
              >
                {showEarlyLockIcon && <Lock size={13} />}
                {isFinishing ? "Memproses..." : "Akhiri Lebih Awal"}
              </button>
            </div>
          </div>
        )}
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

      {showMandiriEarlyExitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mandiri-early-exit-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/40 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-xl">
            <h2
              id="mandiri-early-exit-title"
              className="font-serif text-lg font-bold text-navy-900"
            >
              Akhiri Sesi Mandiri Lebih Awal?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Seluruh informasi yang dinilai belum tuntas sampai pasien berpamitan. Jika Anda
              mengakhiri sesi sekarang, <b>sesi akan dibatalkan/dihapus tanpa laporan (rapor)</b>{" "}
              dan Anda dapat mengulang latihan kembali kapan saja.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isFinishing}
                onClick={() => setShowMandiriEarlyExitModal(false)}
                className="rounded-xl border border-line bg-cream px-4 py-2 text-xs font-semibold text-navy-900 hover:bg-sky-50 disabled:opacity-50"
              >
                Lanjutkan Sesi
              </button>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handleConfirmDiscardAndFinish}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isFinishing ? "Menghapus..." : "Akhiri & Hapus Sesi"}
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