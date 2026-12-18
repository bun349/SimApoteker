import { useCallback, useEffect, useRef, useState } from "react";
import {
  finishSimulationApi,
  pauseSimulationDurationApi,
  sendSimulationTurnApi,
  startSimulationApi,
  type FinishSimulationApiResponse,
  type ResumedTranscriptItem,
  type TurnHistoryPayload,
  type TurnVocalMetrics,
} from "@/api/simulation";
import type { Msg } from "@/components/simulation/session/TranscriptPanel";
import {
  inferPatientEmotionFromText,
  type ElevenLabsAlignment,
  type EmotionSegment,
  type PatientEmotion,
} from "@/lib/avatarVisemes";
import type { MandiriTimerConfig } from "@/lib/mandiriTimer";
import type { CaseMode } from "@/types/simulation";
import type { EvaluationStatusEnum, PatientPersonaContext } from "@/types/session";

const OPENING_OR_INQUIRY_RE =
  /\b(mau tanya|ingin tanya|boleh tanya|mau beli|mau tebus|mau nebus|mau konsultasi|ada obat|keluhan|sakit apa)\b/i;

const NATURAL_FAREWELL_PATTERNS: RegExp[] = [
  /\b(saya\s+)?pamit(\s+(dulu|pulang|ya|pak|bu|mbak|mas|dok|apoteker))*\b/i,
  /\b(saya\s+)?permisi\s+(dulu|pulang|ya|pak|bu|mbak|mas)\b/i,
  /\b(saya\s+)?pulang\s+dulu\b/i,
  /\b(sampai\s+jumpa|selamat\s+tinggal|duluan\s+ya)\b/i,
  /\bterima\s+kasih\b.{0,60}\b(permisi|pamit|pulang|mari)\b/i,
];

function detectNaturalFarewell(text?: string | null): boolean {
  const raw = (text ?? "").trim();
  if (!raw || raw.includes("?")) return false;
  const norm = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm || OPENING_OR_INQUIRY_RE.test(norm)) return false;
  return NATURAL_FAREWELL_PATTERNS.some((pat) => pat.test(norm));
}

export interface PatientSpeechCue {
  id: string;
  text: string;
  audioBase64: string | null;
  audioMimeType: string;
  alignment: ElevenLabsAlignment | null;
  emotion: PatientEmotion;
  emotionSegments?: EmotionSegment[];
}

export function formatMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const VALID_STATUSES: EvaluationStatusEnum[] = [
  "berjalan",
  "selesai otomatis",
  "perlu ditinjau dosen",
  "selesai ditinjau",
  "tidak cukup data",
  "tidak dapat dinilai",
];

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

function normalizeEvaluationStatus(raw?: string): EvaluationStatusEnum {
  const cleaned = raw?.trim().replace(/_/g, " ");
  if (cleaned && (VALID_STATUSES as string[]).includes(cleaned)) {
    return cleaned as EvaluationStatusEnum;
  }
  if (raw === "menunggu_evaluasi" || raw === "selesai") {
    return "selesai otomatis";
  }
  return "berjalan";
}

interface UseSimulationSessionParams {
  skenarioId: string;
  mode: CaseMode;
  idMahasiswa: string;
  studentName?: string;
  allowLocalFallback?: boolean;
  konfigurasiWaktu?: MandiriTimerConfig | null;
}

export function useSimulationSession({
  skenarioId,
  mode,
  idMahasiswa,
  studentName = "Mahasiswa",
  allowLocalFallback = true,
  konfigurasiWaktu = null,
}: UseSimulationSessionParams) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [activeTimerConfig, setActiveTimerConfig] = useState<MandiriTimerConfig | null>(
    mode === "mandiri" ? konfigurasiWaktu : null,
  );
  const [isLocalMode, setIsLocalMode] = useState(false);
  const [isPracticumBlocked, setIsPracticumBlocked] = useState(false);
  const [isResumed, setIsResumed] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  );
  const [evaluationStatus, setEvaluationStatus] = useState<EvaluationStatusEnum>("berjalan");
  const [personaContext, setPersonaContext] = useState<PatientPersonaContext | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [studentTurnCount, setStudentTurnCount] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [resumedFromSec, setResumedFromSec] = useState<number | null>(null);
  const [isStarting, setIsStarting] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [finishResult, setFinishResult] = useState<FinishSimulationApiResponse | null>(null);
  const [patientEmotion, setPatientEmotion] = useState<PatientEmotion>("neutral");
  const [latestPatientSpeech, setLatestPatientSpeech] = useState<PatientSpeechCue | null>(null);
  const [patientDeparted, setPatientDeparted] = useState(false);
  const [departedSpeechId, setDepartedSpeechId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startedKeyRef = useRef<string | null>(null);
  const elapsedRef = useRef(0);
  const practicumAnchorMsRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const statusRef = useRef<EvaluationStatusEnum>("berjalan");

  useEffect(() => {
    elapsedRef.current = elapsedSec;
    sessionIdRef.current = sessionId;
    statusRef.current = evaluationStatus;
  }, [elapsedSec, sessionId, evaluationStatus]);

  const syncDurationToServer = useCallback(
    async (targetSid: string | null, sec: number, useKeepalive = false) => {
      if (!targetSid || !isValidUuid(targetSid) || statusRef.current !== "berjalan") return;
      try {
        await pauseSimulationDurationApi({
          sessionId: targetSid,
          durasiDetik: sec,
          keepalive: useKeepalive,
        });
      } catch {
        // Abaikan kegagalan jaringan saat tab ditutup/unmount
      }
    },
    [],
  );

  // Pantau visibilitas tab/jendela dan sinkronkan durasi saat keluar/sembunyi
  useEffect(() => {
    const handleVisibilityChange = () => {
      const visible = document.visibilityState === "visible";
      setIsPageVisible(visible);
      if (mode === "praktikum" && visible && practicumAnchorMsRef.current !== null && statusRef.current === "berjalan") {
        const wallSec = Math.max(0, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000));
        setElapsedSec((prev) => Math.max(prev, wallSec));
      }
      if (!visible && isValidUuid(sessionIdRef.current) && statusRef.current === "berjalan") {
        const syncSec =
          mode === "praktikum" && practicumAnchorMsRef.current !== null
            ? Math.max(elapsedRef.current, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000))
            : elapsedRef.current;
        void syncDurationToServer(sessionIdRef.current, syncSec, true);
      }
    };

    const handlePageLeave = () => {
      setIsPageVisible(false);
      if (isValidUuid(sessionIdRef.current) && statusRef.current === "berjalan") {
        const syncSec =
          mode === "praktikum" && practicumAnchorMsRef.current !== null
            ? Math.max(elapsedRef.current, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000))
            : elapsedRef.current;
        void syncDurationToServer(sessionIdRef.current, syncSec, true);
      }
    };

    const handlePageShow = () => {
      setIsPageVisible(document.visibilityState === "visible");
      if (mode === "praktikum" && practicumAnchorMsRef.current !== null && statusRef.current === "berjalan") {
        const wallSec = Math.max(0, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000));
        setElapsedSec((prev) => Math.max(prev, wallSec));
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageLeave);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("beforeunload", handlePageLeave);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageLeave);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("beforeunload", handlePageLeave);
      if (isValidUuid(sessionIdRef.current) && statusRef.current === "berjalan") {
        const syncSec =
          mode === "praktikum" && practicumAnchorMsRef.current !== null
            ? Math.max(elapsedRef.current, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000))
            : elapsedRef.current;
        void syncDurationToServer(sessionIdRef.current, syncSec, true);
      }
    };
  }, [mode, syncDurationToServer]);

  // Timer: pada mode praktikum tetap berjalan meski pindah tab (berbasis wall-clock);
  // pada mode mandiri berhenti sementara saat tab disembunyikan.
  useEffect(() => {
    if (!sessionId || evaluationStatus !== "berjalan") return;
    if (mode === "mandiri" && !isPageVisible) return;

    const timer = window.setInterval(() => {
      if (mode === "praktikum" && practicumAnchorMsRef.current !== null) {
        const wallSec = Math.max(0, Math.floor((Date.now() - practicumAnchorMsRef.current) / 1000));
        setElapsedSec((prev) => Math.max(prev + 1, wallSec));
      } else {
        setElapsedSec((prev) => prev + 1);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionId, evaluationStatus, isPageVisible, mode]);

  const initializeSession = useCallback(
    async (options?: { force?: boolean; currentElapsedSec?: number }) => {
      if (!skenarioId) return null;

      const startSec = Math.max(0, Math.floor(options?.currentElapsedSec ?? 0));
      setIsStarting(true);
      setIsPracticumBlocked(false);
      setError(null);
      if (options?.force) {
        setFinishResult(null);
      }

      const activateLocalTestSession = (reason?: string) => {
        if (!allowLocalFallback) {
          setError(reason || "Gagal memulai sesi.");
          setIsStarting(false);
          return null;
        }
        const localSid = `local-test-${Date.now()}`;
        setSessionId(localSid);
        setIsLocalMode(true);
        setIsResumed(false);
        setEvaluationStatus("berjalan");
        setElapsedSec(startSec);
        setStudentTurnCount(0);
        const localOpening =
          "Halo Mbak/Mas, saya mau tanya soal keluhan dan obat saya. Silakan mulai konselingnya.";
        const localOpeningEmotion = inferPatientEmotionFromText(localOpening);
        setMessages([
          {
            id: `opening-${localSid}`,
            from: "pasien",
            name: "Pasien (Mode Uji Ketik)",
            time: formatMmSs(startSec),
            text: localOpening,
          },
        ]);
        setPatientEmotion(localOpeningEmotion);
        setLatestPatientSpeech({
          id: `opening-${localSid}`,
          text: localOpening,
          audioBase64: null,
          audioMimeType: "audio/mpeg",
          alignment: null,
          emotion: localOpeningEmotion,
        });
        if (reason) {
          setError(`Mode uji ketik aktif (${reason}).`);
        }
        setIsStarting(false);
        return localSid;
      };

      if (!idMahasiswa) {
        return activateLocalTestSession("ID mahasiswa belum tersedia");
      }

      try {
        const started = await startSimulationApi({
          skenarioId,
          mode,
          idMahasiswa,
          waktuMulaiDetik: startSec,
          konfigurasiWaktu: mode === "mandiri" ? konfigurasiWaktu : null,
        });

        const resumedFlag = Boolean(started.isResumed);
        const savedDuration =
          typeof started.durasiAktifDetik === "number"
            ? Math.max(0, Math.floor(started.durasiAktifDetik))
            : startSec;
        const rawTranscript: ResumedTranscriptItem[] = Array.isArray(started.transcript)
          ? started.transcript
          : [];

        const resolvedElapsed = resumedFlag ? savedDuration : startSec;
        const patientLabel = `Pasien (${started.personaContext.patient.nama})`;
        const actorLabel = `Anda (${studentName})`;

        let initialMessages: Msg[];
        let initialTurnCount = 0;

        if (resumedFlag && rawTranscript.length > 0) {
          initialMessages = rawTranscript.map((row, idx) => {
            const isStudent = row.pembicara === "mahasiswa";
            if (isStudent) initialTurnCount += 1;
            const rowSec =
              typeof row.waktu_mulai_detik === "number" ? row.waktu_mulai_detik : resolvedElapsed;
            return {
              id: row.id || `resumed-${idx}`,
              from: isStudent ? "anda" : "pasien",
              name: isStudent ? actorLabel : patientLabel,
              time: formatMmSs(rowSec),
              text: row.teks,
            };
          });
        } else if (started.openingText && started.openingText.trim()) {
          initialMessages = [
            {
              id: started.openingTurnId,
              from: "pasien",
              name: patientLabel,
              time: formatMmSs(resolvedElapsed),
              text: started.openingText,
            },
          ];
        } else {
          // Resep akut: tidak ada kalimat pembuka pasien; apoteker yang membuka percakapan terlebih dahulu
          initialMessages = [];
        }

        const resolvedEmotion =
          started.emotion ??
          (started.openingText ? inferPatientEmotionFromText(started.openingText) : "neutral");

        setSessionId(started.sessionId);
        if (started.konfigurasiWaktu) {
          setActiveTimerConfig(started.konfigurasiWaktu);
        } else if (mode === "mandiri" && konfigurasiWaktu) {
          setActiveTimerConfig(konfigurasiWaktu);
        }
        setIsLocalMode(false);
        setIsResumed(resumedFlag);
        setEvaluationStatus(normalizeEvaluationStatus(started.evaluationStatus));
        setPersonaContext(started.personaContext);
        practicumAnchorMsRef.current =
          mode === "praktikum" ? Date.now() - resolvedElapsed * 1000 : null;
        setElapsedSec(resolvedElapsed);
        setResumedFromSec(resumedFlag ? resolvedElapsed : null);
        setStudentTurnCount(initialTurnCount);
        const lastMsg = initialMessages[initialMessages.length - 1];
        const resumedAlreadyDeparted =
          Boolean(started.patientDeparted) ||
          (resumedFlag &&
            initialTurnCount >= 2 &&
            lastMsg?.from === "pasien" &&
            detectNaturalFarewell(lastMsg.text));
        setFinishResult(null);
        setPatientDeparted(resumedAlreadyDeparted);
        setDepartedSpeechId(null);
        setMessages(initialMessages);
        setPatientEmotion(resolvedEmotion);
        if (!resumedFlag && started.openingText) {
          setLatestPatientSpeech({
            id: started.openingTurnId || `opening-${started.sessionId}`,
            text: started.openingText,
            audioBase64: started.audioBase64 ?? null,
            audioMimeType: started.audioMimeType ?? "audio/mpeg",
            alignment: started.alignment ?? null,
            emotion: resolvedEmotion,
            emotionSegments: started.emotionSegments,
          });
        } else {
          setLatestPatientSpeech(null);
        }
        setIsStarting(false);
        return started.sessionId;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Server simulasi belum merespons. Silakan coba lagi.";
        const httpStatus =
          err && typeof err === "object" && "status" in err
            ? Number((err as { status?: unknown }).status)
            : undefined;
        const practicumBlocked =
          mode === "praktikum" &&
          (httpStatus === 409 ||
            /percobaan mode praktikum.*sudah selesai|sudah diarsipkan|belum terdaftar di kelas aktif|409/i.test(
              message,
            ));

        if (practicumBlocked) {
          setSessionId(null);
          setIsLocalMode(false);
          setIsPracticumBlocked(true);
          setIsResumed(false);
          setMessages([]);
          setError(message);
          setIsStarting(false);
          return null;
        }

        return activateLocalTestSession(message);
      }
    },
    [skenarioId, mode, idMahasiswa, studentName, allowLocalFallback, konfigurasiWaktu],
  );

  // Mulai atau lanjutkan sesi saat halaman dibuka atau parameter utama berubah
  useEffect(() => {
    if (!skenarioId) return;
    const initKey = `${skenarioId}::${mode}::${idMahasiswa}`;
    if (startedKeyRef.current === initKey) return;
    startedKeyRef.current = initKey;

    void initializeSession({ force: true, currentElapsedSec: 0 });
  }, [skenarioId, mode, idMahasiswa, initializeSession]);

  const retryStartSession = useCallback(async () => {
    startedKeyRef.current = `${skenarioId}::${mode}::${idMahasiswa}`;
    return initializeSession({ force: true, currentElapsedSec: 0 });
  }, [skenarioId, mode, idMahasiswa, initializeSession]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      options?: {
        waktuMulaiDetik?: number;
        statusAsrValid?: boolean;
        vocalMetrics?: TurnVocalMetrics | null;
        sttReceiptId?: string | null;
      },
    ) => {
      const cleanText = rawText.trim();
      if (!cleanText || isSending || isFinishing || isPracticumBlocked || evaluationStatus !== "berjalan") return;

      setIsSending(true);
      setError(null);

      const turnSec = options?.waktuMulaiDetik ?? elapsedRef.current;
      const patientLabel = `Pasien (${personaContext?.patient.nama ?? (isLocalMode ? "Mode Uji Ketik" : "Pasien")})`;
      const studentLabel = `Anda (${studentName})`;
      const tempStudentId = `tmp-mhs-${Date.now()}`;

      const optimisticStudentMsg: Msg = {
        id: tempStudentId,
        from: "anda",
        name: studentLabel,
        time: formatMmSs(turnSec),
        text: cleanText,
      };

      const historyPayload: TurnHistoryPayload[] = messages.map((m) => ({
        role: m.from === "anda" ? "student" : "patient",
        text: m.text,
      }));

      setMessages((prev) => [...prev, optimisticStudentMsg]);

      try {
        let targetSessionId = sessionId;

        if (!isValidUuid(targetSessionId) && idMahasiswa) {
          const syncedId = await initializeSession({ force: false, currentElapsedSec: turnSec });
          if (isValidUuid(syncedId)) {
            targetSessionId = syncedId;
          }
        }

        if (!isValidUuid(targetSessionId)) {
          throw new Error("Koneksi sesi simulasi belum siap. Silakan muat ulang halaman.");
        }

        const res = await sendSimulationTurnApi({
          sessionId: targetSessionId,
          skenarioId,
          mode,
          studentMessage: cleanText,
          waktuMulaiDetik: turnSec,
          statusAsrValid: options?.statusAsrValid ?? true,
          vocalMetrics: options?.vocalMetrics ?? null,
          sttReceiptId: options?.sttReceiptId ?? null,
          history: historyPayload,
        });

        setIsLocalMode(false);
        setEvaluationStatus(normalizeEvaluationStatus(res.evaluationStatus));
        setStudentTurnCount(res.studentTurnCount);

        // Sinkronkan durasi aktif saat giliran berhasil tersimpan
        void syncDurationToServer(targetSessionId, elapsedRef.current, false);

        const resolvedEmotion = res.emotion ?? inferPatientEmotionFromText(res.replyText);
        setPatientEmotion(resolvedEmotion);
        const departedNow =
          Boolean(res.patientDeparted) ||
          (res.studentTurnCount >= 2 && detectNaturalFarewell(res.replyText));
        if (departedNow) {
          setPatientDeparted(true);
          setDepartedSpeechId(res.turnId);
        }
        setLatestPatientSpeech({
          id: res.turnId,
          text: res.replyText,
          audioBase64: res.audioBase64 ?? null,
          audioMimeType: res.audioMimeType ?? "audio/mpeg",
          alignment: res.alignment ?? null,
          emotion: resolvedEmotion,
          emotionSegments: res.emotionSegments,
        });

        const resolvedPatientLabel = `Pasien (${personaContext?.patient.nama ?? "Pasien"})`;
        const patientReplyMsg: Msg = {
          id: res.turnId,
          from: "pasien",
          name: resolvedPatientLabel,
          time: formatMmSs(elapsedRef.current),
          text: res.replyText,
        };

        setMessages((prev) => [
          ...prev.map((m) => (m.id === tempStudentId ? { ...m, id: res.studentTurnId } : m)),
          patientReplyMsg,
        ]);
      } catch (err) {
        if (allowLocalFallback) {
          const fallbackSid = sessionId ?? `local-test-${Date.now()}`;
          if (!sessionId) setSessionId(fallbackSid);
          const nextCount = studentTurnCount + 1;
          const localReply = `[Balasan Lokal Uji Ketik] Saya mengerti terkait: "${cleanText}". Ada lagi yang ingin ditanyakan atau dijelaskan?`;
          const localReplyId = `local-reply-${Date.now()}`;
          const localReplyEmotion = inferPatientEmotionFromText(localReply);
          setIsLocalMode(true);
          setStudentTurnCount(nextCount);
          setPatientEmotion(localReplyEmotion);
          setLatestPatientSpeech({
            id: localReplyId,
            text: localReply,
            audioBase64: null,
            audioMimeType: "audio/mpeg",
            alignment: null,
            emotion: localReplyEmotion,
          });
          setMessages((prev) => [
            ...prev,
            {
              id: localReplyId,
              from: "pasien",
              name: patientLabel,
              time: formatMmSs(elapsedRef.current),
              text: localReply,
            },
          ]);
          setError(
            err instanceof Error
              ? `Layanan percakapan sedang tidak aktif (${err.message}). Menampilkan balasan sementara.`
              : "Layanan percakapan sedang tidak aktif. Menampilkan balasan sementara.",
          );
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempStudentId));
          setError(err instanceof Error ? err.message : "Gagal memproses balasan pasien.");
        }
      } finally {
        setIsSending(false);
      }
    },
    [
      sessionId,
      isSending,
      isFinishing,
      isPracticumBlocked,
      evaluationStatus,
      personaContext,
      isLocalMode,
      studentName,
      messages,
      idMahasiswa,
      initializeSession,
      skenarioId,
      mode,
      syncDurationToServer,
      allowLocalFallback,
      studentTurnCount,
    ],
  );

  const finishSession = useCallback(
    async (options?: {
      forceFinish?: boolean;
      discardOnForceFinish?: boolean;
    }) => {
      if (!sessionId || isFinishing || isSending) return null;

      setIsFinishing(true);
      setError(null);

      try {
        if (!isValidUuid(sessionId)) {
          throw new Error("Sesi belum tersinkron dengan server sehingga belum dapat diakhiri.");
        }

        const finalSec = elapsedRef.current;
        await syncDurationToServer(sessionId, finalSec, false);

        const res = await finishSimulationApi({
          sessionId,
          skenarioId,
          mode,
          durasiDetik: finalSec,
          forceFinish: options?.forceFinish ?? false,
          discardOnForceFinish: options?.discardOnForceFinish ?? false,
        });

        const normalizedStatus = normalizeEvaluationStatus(res.evaluationStatus);
        const normalizedRes: FinishSimulationApiResponse = {
          ...res,
          evaluationStatus: normalizedStatus,
        };

        setFinishResult(normalizedRes);

        if (res.canFinish) {
          setEvaluationStatus(normalizedStatus);
          setPatientEmotion("relieved");
        }

        if (res.canFinish && res.farewellMessage) {
          const patientLabel = `Pasien (${personaContext?.patient.nama ?? "Pasien"})`;
          setMessages((prev) => [
            ...prev,
            {
              id: `farewell-${sessionId}`,
              from: "pasien",
              name: patientLabel,
              time: formatMmSs(finalSec),
              text: res.farewellMessage!,
            },
          ]);
        }

        return normalizedRes;
      } catch (err) {
        if (allowLocalFallback || isLocalMode) {
          const farewell =
            "Baik, terima kasih banyak atas penjelasannya ya. Saya pamit dulu (sesi uji ketik selesai).";
          const patientLabel = `Pasien (${personaContext?.patient.nama ?? "Mode Uji Ketik"})`;
          const localStatus: EvaluationStatusEnum = "selesai otomatis";
          const localFinish: FinishSimulationApiResponse = {
            sessionId,
            canFinish: true,
            evaluationStatus: localStatus,
            allTriggersCovered: true,
            followUpPlanDelivered: true,
            missingItems: [],
            checklist: [],
            farewellMessage: farewell,
            finishedAt: new Date().toISOString(),
          };
          setFinishResult(localFinish);
          setEvaluationStatus(localStatus);
          setMessages((prev) => [
            ...prev,
            {
              id: `farewell-local-${Date.now()}`,
              from: "pasien",
              name: patientLabel,
              time: formatMmSs(elapsedRef.current),
              text: farewell,
            },
          ]);
          return localFinish;
        }
        setError(err instanceof Error ? err.message : "Gagal menyelesaikan sesi.");
        return null;
      } finally {
        setIsFinishing(false);
      }
    },
    [
      sessionId,
      isFinishing,
      isSending,
      skenarioId,
      mode,
      syncDurationToServer,
      personaContext,
      allowLocalFallback,
      isLocalMode,
    ],
  );

  const isSessionFinished = evaluationStatus !== "berjalan";
  const canFinishSession =
    studentTurnCount >= 1 && !isSending && !isFinishing && !isSessionFinished && !isPracticumBlocked;

  return {
    sessionId,
    activeTimerConfig,
    isLocalMode,
    isPracticumBlocked,
    isResumed,
    isPageVisible,
    evaluationStatus,
    isSessionFinished,
    personaContext,
    messages,
    studentTurnCount,
    elapsedSec,
    elapsedLabel: formatMmSs(elapsedSec),
    resumedFromLabel: resumedFromSec != null ? formatMmSs(resumedFromSec) : null,
    isStarting,
    isSending,
    isFinishing,
    canFinishSession,
    finishResult,
    patientEmotion,
    latestPatientSpeech,
    patientDeparted,
    departedSpeechId,
    error,
    sendMessage,
    finishSession,
    syncDurationToServer,
    retryStartSession,
  };
}