import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeStudentSpeechApi, type TurnVocalMetrics } from "@/api/simulation";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { useMicStore } from "@/store/micStore";

export interface VoiceTranscriptResult {
  transcript: string;
  statusAsrValid: boolean;
  source: "whisper" | "webspeech";
  vocalMetrics?: TurnVocalMetrics | null;
}

interface UseVoiceRecorderOptions {
  /** Dipanggil sesaat sebelum merekam (misal `stopAudio()` untuk menghentikan suara pasien) */
  onBeforeStart?: () => void;
  /** Konteks singkat nama obat/skenario untuk membantu akurasi ejaan Whisper */
  contextHint?: string;
  /** Callback saat transkrip selesai diterima */
  onTranscribed?: (result: VoiceTranscriptResult) => void;
  /** Nonaktifkan perekaman (misal sesi selesai / sedang mengirim) */
  disabled?: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function pickSupportedRecorderMime(): { mimeType: string; extension: string } {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: "", extension: "webm" };
  }

  const candidates: Array<{ mimeType: string; extension: string }> = [
    { mimeType: "audio/webm;codecs=opus", extension: "webm" },
    { mimeType: "audio/webm", extension: "webm" },
    { mimeType: "audio/mp4", extension: "m4a" },
    { mimeType: "audio/ogg;codecs=opus", extension: "ogg" },
  ];

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return { mimeType: "", extension: "webm" };
}

/**
 * Hook perekaman suara mikrofon mahasiswa berbasis `MediaRecorder` + Groq Whisper (`/api/simulation/stt`),
 * dengan fallback Web Speech API hanya bila browser tidak mendukung `MediaRecorder`.
 */
export function useVoiceRecorder({
  onBeforeStart,
  contextHint,
  onTranscribed,
  disabled = false,
}: UseVoiceRecorderOptions = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [recorderError, setRecorderError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const extRef = useRef<string>("webm");
  const mimeRef = useRef<string>("audio/webm");
  const timerRef = useRef<number | null>(null);
  const canceledRef = useRef(false);
  const fallbackRecRef = useRef<SpeechRecognitionLike | null>(null);
  const fallbackTextRef = useRef<string>("");
  const mountedRef = useRef(true);

  const onBeforeStartRef = useRef(onBeforeStart);
  const onTranscribedRef = useRef(onTranscribed);
  const contextHintRef = useRef(contextHint);

  useEffect(() => {
    onBeforeStartRef.current = onBeforeStart;
    onTranscribedRef.current = onTranscribed;
    contextHintRef.current = contextHint;
  }, [onBeforeStart, onTranscribed, contextHint]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const cancelRecording = useCallback(() => {
    canceledRef.current = true;
    stopTimer();

    const fallbackRec = fallbackRecRef.current;
    if (fallbackRec) {
      fallbackRecRef.current = null;
      try {
        fallbackRec.abort();
      } catch {
        // ignore
      }
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    chunksRef.current = [];
    releaseStream();

    if (mountedRef.current) {
      setIsRecording(false);
      setRecordSec(0);
    }
  }, [releaseStream, stopTimer]);

  const startRecording = useCallback(async () => {
    if (disabled || isRecording || isTranscribing) return;

    setRecorderError(null);
    canceledRef.current = false;
    onBeforeStartRef.current?.();

    const canUseMediaRecorder =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";

    if (!canUseMediaRecorder) {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setRecorderError(
          "Browser ini belum mendukung perekaman mikrofon. Silakan ketik tanggapan Anda secara manual.",
        );
        return;
      }

      try {
        const rec = new Ctor();
        rec.lang = "id-ID";
        rec.continuous = true;
        rec.interimResults = false;
        fallbackTextRef.current = "";

        rec.onresult = (ev) => {
          const parts: string[] = [];
          for (let i = 0; i < ev.results.length; i++) {
            const text = ev.results[i]?.[0]?.transcript?.trim();
            if (text) parts.push(text);
          }
          fallbackTextRef.current = parts.join(" ").trim();
        };
        rec.onerror = () => {
          if (mountedRef.current) {
            setRecorderError("Pengenalan suara browser gagal. Silakan coba lagi atau ketik manual.");
          }
        };
        rec.onend = () => {
          stopTimer();
          fallbackRecRef.current = null;
          if (!mountedRef.current) return;
          setIsRecording(false);
          setRecordSec(0);
          if (!canceledRef.current && fallbackTextRef.current) {
            onTranscribedRef.current?.({
              transcript: fallbackTextRef.current,
              statusAsrValid: true,
              source: "webspeech",
            });
          }
        };

        fallbackRecRef.current = rec;
        rec.start();
        setIsRecording(true);
        setRecordSec(0);
        timerRef.current = window.setInterval(() => {
          setRecordSec((s) => s + 1);
        }, 1000);
      } catch {
        setRecorderError("Gagal memulai pengenalan suara browser.");
      }
      return;
    }

    try {
      const selectedId = useMicStore.getState().selectedId;
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedId ? { ...baseAudio, deviceId: { exact: selectedId } } : baseAudio,
        });
      } catch {
        // Fallback jika deviceId tersimpan tidak lagi terpasang
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
      }

      if (!mountedRef.current || canceledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const { mimeType, extension } = pickSupportedRecorderMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      extRef.current = extension;
      mimeRef.current = recorder.mimeType || mimeType || "audio/webm";

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        releaseStream();
        const wasCanceled = canceledRef.current;
        const collectedChunks = chunksRef.current;
        chunksRef.current = [];
        recorderRef.current = null;

        if (!mountedRef.current) return;
        setIsRecording(false);
        setRecordSec(0);

        if (wasCanceled) return;

        const blob = new Blob(collectedChunks, { type: mimeRef.current || "audio/webm" });
        if (blob.size < 400) {
          setRecorderError(
            "Rekaman suara terlalu singkat atau tidak terdengar. Coba tekan dan bicara lebih jelas.",
          );
          return;
        }

        setIsTranscribing(true);
        void transcribeStudentSpeechApi({
          audioBlob: blob,
          filename: `rekaman.${extRef.current}`,
          contextHint: contextHintRef.current,
        })
          .then((res) => {
            if (!mountedRef.current) return;
            const cleanText = res.transcript.trim();
            if (!cleanText) {
              setRecorderError(
                "Suara tidak terdeteksi jelas pada rekaman. Coba ulangi bicara dekat mikrofon.",
              );
              return;
            }
            onTranscribedRef.current?.({
              transcript: cleanText,
              statusAsrValid: res.statusAsrValid,
              source: "whisper",
              vocalMetrics: res.vocalMetrics,
            });
          })
          .catch((err: unknown) => {
            if (!mountedRef.current) return;
            const msg =
              err instanceof Error
                ? err.message
                : "Gagal mentranskripsi rekaman suara di server.";
            setRecorderError(`${msg} Anda juga dapat mengetik tanggapan secara manual.`);
          })
          .finally(() => {
            if (mountedRef.current) {
              setIsTranscribing(false);
            }
          });
      };

      recorder.onerror = () => {
        stopTimer();
        releaseStream();
        recorderRef.current = null;
        if (mountedRef.current) {
          setIsRecording(false);
          setRecordSec(0);
          setRecorderError("Terjadi gangguan saat merekam mikrofon. Silakan coba lagi.");
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordSec(0);
      timerRef.current = window.setInterval(() => {
        setRecordSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      releaseStream();
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setRecorderError(
          "Izin mikrofon ditolak browser. Aktifkan izin mikrofon di bilah alamat atau ketik manual.",
        );
      } else if (name === "NotFoundError") {
        setRecorderError("Perangkat mikrofon tidak ditemukan pada perangkat Anda.");
      } else {
        setRecorderError("Gagal mengakses mikrofon. Pastikan mikrofon tidak dipakai aplikasi lain.");
      }
    }
  }, [disabled, isRecording, isTranscribing, releaseStream, stopTimer]);

  const stopRecording = useCallback(() => {
    if (!isRecording) return;

    const fallbackRec = fallbackRecRef.current;
    if (fallbackRec) {
      try {
        fallbackRec.stop();
      } catch {
        // ignore
      }
      return;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        cancelRecording();
      }
    }
  }, [cancelRecording, isRecording]);

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      void startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  const clearRecorderError = useCallback(() => {
    setRecorderError(null);
  }, []);

  // Cleanup saat komponen unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      canceledRef.current = true;
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (fallbackRecRef.current) {
        try {
          fallbackRecRef.current.abort();
        } catch {
          // ignore
        }
        fallbackRecRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  return {
    isRecording,
    isTranscribing,
    recordSec,
    recordTime: formatMmSs(recordSec),
    recorderError,
    startRecording,
    stopRecording,
    toggleRecording,
    cancelRecording,
    clearRecorderError,
  };
}
