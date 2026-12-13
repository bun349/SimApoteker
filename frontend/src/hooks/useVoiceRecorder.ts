import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeStudentSpeechApi, type TurnVocalMetrics } from "@/api/simulation";
import { formatMmSs } from "@/hooks/useSimulationSession";
import { useMicStore } from "@/store/micStore";

export interface VoiceTranscriptResult {
  transcript: string;
  statusAsrValid: boolean;
  source: "whisper" | "webspeech";
  vocalMetrics?: TurnVocalMetrics | null;
  sttReceiptId?: string | null;
}

interface UseVoiceRecorderOptions {
  /** Dipanggil sesaat sebelum merekam (misal `stopAudio()` untuk menghentikan suara pasien) */
  onBeforeStart?: () => void;
  /** Konteks singkat nama pasien/obat/skenario untuk membantu akurasi ejaan Whisper */
  contextHint?: string;
  /** Callback saat transkrip selesai diterima */
  onTranscribed?: (result: VoiceTranscriptResult) => void;
  /** Nonaktifkan perekaman (misal sesi selesai / sedang mengirim) */
  disabled?: boolean;
  /** Pertahankan stream mikrofon tetap hangat selama sesi aktif agar awal kalimat tidak terpotong */
  keepStreamWarm?: boolean;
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

// Jeda ekor singkat setelah melepas tombol Space / klik stop agar suku kata terakhir tidak terpotong
const TAIL_GRACE_MS = 220;
const SILENT_MIC_PEAK_THRESHOLD = 0.0015;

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

function createMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  if (mimeType) {
    try {
      return new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 128000 });
    } catch {
      return new MediaRecorder(stream, { mimeType });
    }
  }
  try {
    return new MediaRecorder(stream, { audioBitsPerSecond: 128000 });
  } catch {
    return new MediaRecorder(stream);
  }
}

function isStreamLive(stream: MediaStream | null): stream is MediaStream {
  if (!stream) return false;
  const tracks = stream.getAudioTracks();
  return tracks.length > 0 && tracks.every((t) => t.readyState === "live");
}

/**
 * Hook perekaman suara mikrofon mahasiswa berbasis `MediaRecorder` + Groq Whisper (`/api/simulation/stt`),
 * dengan stream pre-warm (mencegah kata awal terpotong), tail grace period 220ms (mencegah kata akhir terpotong),
 * deteksi level suara real-time, serta fallback Web Speech API hanya bila browser tidak mendukung `MediaRecorder`.
 */
export function useVoiceRecorder({
  onBeforeStart,
  contextHint,
  onTranscribed,
  disabled = false,
  keepStreamWarm = false,
}: UseVoiceRecorderOptions = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [recorderError, setRecorderError] = useState<string | null>(null);

  const selectedMicId = useMicStore((s) => s.selectedId);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamDeviceIdRef = useRef<string | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const extRef = useRef<string>("webm");
  const mimeRef = useRef<string>("audio/webm");
  const timerRef = useRef<number | null>(null);
  const tailTimerRef = useRef<number | null>(null);
  const levelTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const maxPeakRef = useRef<number>(0);
  const hasMeterSampleRef = useRef<boolean>(false);
  const canceledRef = useRef(false);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const fallbackRecRef = useRef<SpeechRecognitionLike | null>(null);
  const fallbackTextRef = useRef<string>("");
  const mountedRef = useRef(true);

  const onBeforeStartRef = useRef(onBeforeStart);
  const onTranscribedRef = useRef(onTranscribed);
  const contextHintRef = useRef(contextHint);
  const keepStreamWarmRef = useRef(keepStreamWarm);

  useEffect(() => {
    onBeforeStartRef.current = onBeforeStart;
    onTranscribedRef.current = onTranscribed;
    contextHintRef.current = contextHint;
    keepStreamWarmRef.current = keepStreamWarm;
  }, [onBeforeStart, onTranscribed, contextHint, keepStreamWarm]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearTailTimer = useCallback(() => {
    if (tailTimerRef.current !== null) {
      window.clearTimeout(tailTimerRef.current);
      tailTimerRef.current = null;
    }
  }, []);

  const stopLevelMeter = useCallback(() => {
    if (levelTimerRef.current !== null) {
      window.clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    if (analyserSourceRef.current) {
      try {
        analyserSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserSourceRef.current = null;
    }
    if (mountedRef.current) {
      setAudioLevel(0);
    }
  }, []);

  const startLevelMeter = useCallback(
    (stream: MediaStream) => {
      stopLevelMeter();
      maxPeakRef.current = 0;
      hasMeterSampleRef.current = false;

      if (typeof window === "undefined") return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        let ctx = audioCtxRef.current;
        if (!ctx || ctx.state === "closed") {
          ctx = new AudioCtx();
          audioCtxRef.current = ctx;
        }
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.5;
        source.connect(analyser);
        analyserSourceRef.current = source;

        const data = new Float32Array(analyser.fftSize);
        levelTimerRef.current = window.setInterval(() => {
          if (!mountedRef.current) return;
          analyser.getFloatTimeDomainData(data);
          let sumSq = 0;
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const v = Math.abs(data[i]);
            if (v > peak) peak = v;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          hasMeterSampleRef.current = true;
          if (peak > maxPeakRef.current) {
            maxPeakRef.current = peak;
          }
          // Skalakan RMS percakapan normal (~0.01-0.18) ke rentang 0..1 untuk indikator UI
          const normalized = Math.min(1, Math.max(0, rms * 6.5));
          setAudioLevel(normalized);
        }, 65);
      } catch {
        // Indikator level opsional; abaikan bila AudioContext tidak tersedia
      }
    },
    [stopLevelMeter],
  );

  const releaseStream = useCallback(() => {
    stopLevelMeter();
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      streamDeviceIdRef.current = null;
    }
  }, [stopLevelMeter]);

  const acquireMicStream = useCallback(async (): Promise<MediaStream> => {
    const selectedId = useMicStore.getState().selectedId;
    if (
      isStreamLive(streamRef.current) &&
      streamDeviceIdRef.current === (selectedId ?? null)
    ) {
      return streamRef.current;
    }

    releaseStream();

    const baseAudio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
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

    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("Komponen sudah tidak aktif.");
    }

    streamRef.current = stream;
    streamDeviceIdRef.current = selectedId ?? null;
    return stream;
  }, [releaseStream]);

  // Pre-warm mikrofon secara senyap jika izin sudah pernah diberikan sebelumnya
  // (mis. dari kartu Cek Mikrofon), sehingga giliran ke-1 pun mulai merekam < 5ms tanpa memotong kata awal.
  useEffect(() => {
    if (!keepStreamWarm) {
      if (!recorderRef.current) {
        releaseStream();
      }
      return;
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      return;
    }

    let cancelled = false;
    const prewarmIfPermitted = async () => {
      try {
        if (!navigator.permissions?.query) return;
        const perm = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (cancelled || perm.state !== "granted") return;
        if (startingRef.current || recorderRef.current) return;
        const warmStream = await acquireMicStream();
        if (cancelled || !mountedRef.current) {
          warmStream.getTracks().forEach((track) => track.stop());
          if (streamRef.current === warmStream) {
            streamRef.current = null;
            streamDeviceIdRef.current = null;
          }
        }
      } catch {
        // Browser tidak mendukung permissions.query("microphone"); stream akan dibuat saat rekam pertama
      }
    };
    void prewarmIfPermitted();

    return () => {
      cancelled = true;
    };
  }, [keepStreamWarm, selectedMicId, acquireMicStream, releaseStream]);

  const cancelRecording = useCallback(() => {
    canceledRef.current = true;
    stopRequestedRef.current = false;
    startingRef.current = false;
    stoppingRef.current = false;
    clearTailTimer();
    stopTimer();
    stopLevelMeter();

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
    if (!keepStreamWarmRef.current) {
      releaseStream();
    }

    if (mountedRef.current) {
      setIsRecording(false);
      setRecordSec(0);
    }
  }, [clearTailTimer, releaseStream, stopLevelMeter, stopTimer]);

  const startRecording = useCallback(async () => {
    if (
      disabled ||
      isRecording ||
      isTranscribing ||
      startingRef.current ||
      stoppingRef.current ||
      recorderRef.current !== null ||
      fallbackRecRef.current !== null
    ) {
      return;
    }

    setRecorderError(null);
    canceledRef.current = false;
    stoppingRef.current = false;
    stopRequestedRef.current = false;
    clearTailTimer();
    onBeforeStartRef.current?.();

    const canUseMediaRecorder =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";

    if (!canUseMediaRecorder) {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setRecorderError(
          "Browser ini belum mendukung perekaman mikrofon. Gunakan browser modern seperti Chrome atau Edge.",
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
          stoppingRef.current = false;
          if (mountedRef.current) {
            setRecorderError("Pengenalan suara browser gagal. Silakan coba rekam ulang.");
          }
        };
        rec.onend = () => {
          stoppingRef.current = false;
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

    startingRef.current = true;
    try {
      const stream = await acquireMicStream();

      startingRef.current = false;
      if (!mountedRef.current || canceledRef.current || stopRequestedRef.current) {
        stopRequestedRef.current = false;
        if (!keepStreamWarmRef.current) {
          releaseStream();
        }
        return;
      }

      const { mimeType, extension } = pickSupportedRecorderMime();
      const recorder = createMediaRecorder(stream, mimeType);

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
        clearTailTimer();
        stopTimer();
        const peakObserved = maxPeakRef.current;
        const meterHadSamples = hasMeterSampleRef.current;
        stopLevelMeter();

        if (!keepStreamWarmRef.current) {
          releaseStream();
        }

        const wasCanceled = canceledRef.current;
        const collectedChunks = chunksRef.current;
        chunksRef.current = [];
        recorderRef.current = null;
        stoppingRef.current = false;

        if (!mountedRef.current) return;
        setIsRecording(false);
        setRecordSec(0);

        if (wasCanceled) return;

        const blob = new Blob(collectedChunks, { type: mimeRef.current || "audio/webm" });
        if (blob.size < 350) {
          setRecorderError(
            "Rekaman suara terlalu singkat atau tidak terdengar. Tahan Space atau tombol rekam sedikit lebih lama.",
          );
          return;
        }

        if (meterHadSamples && peakObserved < SILENT_MIC_PEAK_THRESHOLD) {
          setRecorderError(
            "Mikrofon tidak menangkap suara. Pastikan mikrofon tidak di-mute atau pilih perangkat mikrofon yang benar.",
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
                "Suara tidak terdeteksi jelas pada rekaman. Coba bicara lebih dekat ke mikrofon.",
              );
              return;
            }
            onTranscribedRef.current?.({
              transcript: cleanText,
              statusAsrValid: res.statusAsrValid,
              source: "whisper",
              vocalMetrics: res.vocalMetrics,
              sttReceiptId: res.sttReceiptId ?? null,
            });
          })
          .catch((err: unknown) => {
            if (!mountedRef.current) return;
            const msg =
              err instanceof Error
                ? err.message
                : "Gagal mentranskripsi rekaman suara di server.";
            setRecorderError(`${msg} Silakan coba rekam ulang.`);
          })
          .finally(() => {
            if (mountedRef.current) {
              setIsTranscribing(false);
            }
          });
      };

      recorder.onerror = () => {
        clearTailTimer();
        stopTimer();
        stopLevelMeter();
        if (!keepStreamWarmRef.current) {
          releaseStream();
        }
        recorderRef.current = null;
        stoppingRef.current = false;
        if (mountedRef.current) {
          setIsRecording(false);
          setRecordSec(0);
          setRecorderError("Terjadi gangguan saat merekam mikrofon. Silakan coba lagi.");
        }
      };

      startLevelMeter(stream);
      recorder.start(100);
      setIsRecording(true);
      setRecordSec(0);
      timerRef.current = window.setInterval(() => {
        setRecordSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      startingRef.current = false;
      stopRequestedRef.current = false;
      releaseStream();
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setRecorderError(
          "Izin mikrofon ditolak browser. Aktifkan izin mikrofon di bilah alamat lalu coba lagi.",
        );
      } else if (name === "NotFoundError") {
        setRecorderError("Perangkat mikrofon tidak ditemukan pada perangkat Anda.");
      } else {
        setRecorderError("Gagal mengakses mikrofon. Pastikan mikrofon tidak dipakai aplikasi lain.");
      }
    }
  }, [
    acquireMicStream,
    clearTailTimer,
    disabled,
    isRecording,
    isTranscribing,
    releaseStream,
    startLevelMeter,
    stopLevelMeter,
    stopTimer,
  ]);

  const stopRecording = useCallback(() => {
    if (startingRef.current) {
      stopRequestedRef.current = true;
      return;
    }
    if (stoppingRef.current) return;

    const fallbackRec = fallbackRecRef.current;
    if (fallbackRec) {
      stoppingRef.current = true;
      try {
        fallbackRec.stop();
      } catch {
        stoppingRef.current = false;
      }
      return;
    }

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      stoppingRef.current = true;
      clearTailTimer();
      tailTimerRef.current = window.setTimeout(() => {
        tailTimerRef.current = null;
        const activeRecorder = recorderRef.current;
        if (!activeRecorder || activeRecorder.state === "inactive") {
          stoppingRef.current = false;
          return;
        }
        try {
          activeRecorder.requestData();
        } catch {
          // ignore
        }
        try {
          activeRecorder.stop();
        } catch {
          cancelRecording();
        }
      }, TAIL_GRACE_MS);
    }
  }, [cancelRecording, clearTailTimer]);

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

  // Cleanup penuh saat komponen unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      canceledRef.current = true;
      if (tailTimerRef.current !== null) {
        window.clearTimeout(tailTimerRef.current);
        tailTimerRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (levelTimerRef.current !== null) {
        window.clearInterval(levelTimerRef.current);
        levelTimerRef.current = null;
      }
      if (analyserSourceRef.current) {
        try {
          analyserSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        analyserSourceRef.current = null;
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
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
    audioLevel,
    recorderError,
    startRecording,
    stopRecording,
    toggleRecording,
    cancelRecording,
    clearRecorderError,
  };
}
