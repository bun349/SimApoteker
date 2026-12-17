import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildSyntheticAlignmentFromText,
  type ElevenLabsAlignment,
} from "@/lib/avatarVisemes";

/**
 * Kontrak minimal yang dibaca oleh `BrunetteAvatarModel` di `useFrame`.
 * Kompatibel penuh dengan `HTMLAudioElement` maupun jam lip-sync sintetis (tanpa ElevenLabs).
 */
export interface LipSyncAudioLike {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
}

export interface PatientAudioSource {
  /** ID unik giliran ucapan pasien (opsional, untuk melacak kapan ucapan selesai diputar) */
  speechId?: string;
  /** URL audio (HTTP/HTTPS, data URL, atau Blob) */
  src: string | Blob;
  /** Character-level alignment dari ElevenLabs TTS (`with-timestamps`) */
  alignment?: ElevenLabsAlignment | null;
}

interface SyntheticClockHandle {
  stop: () => void;
  clock: LipSyncAudioLike;
}

function createSyntheticSpeechClock(durationSec: number): SyntheticClockHandle {
  const startedAtMs = performance.now();
  let stopped = false;

  const clock: LipSyncAudioLike = {
    get currentTime() {
      if (stopped) return durationSec;
      return Math.max(0, (performance.now() - startedAtMs) / 1000);
    },
    get paused() {
      return stopped;
    },
    get ended() {
      return stopped || (performance.now() - startedAtMs) / 1000 >= durationSec;
    },
  };

  return {
    clock,
    stop: () => {
      stopped = true;
    },
  };
}

/**
 * Mengelola lifecycle audio pasien (`HTMLAudioElement` ElevenLabs maupun fallback
 * lip-sync sintetis + Web Speech API browser) serta cleanup penuh saat ganti sesi / unmount.
 */
export function usePatientAudio(resetKey?: string | null) {
  const [audioElement, setAudioElement] = useState<LipSyncAudioLike | null>(null);
  const [alignment, setAlignment] = useState<ElevenLabsAlignment | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [completedSpeechId, setCompletedSpeechId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const syntheticHandleRef = useRef<SyntheticClockHandle | null>(null);
  const syntheticTimerRef = useRef<number | null>(null);
  const activeSpeechIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const markSpeechCompleted = useCallback((speechId?: string | null) => {
    if (!speechId || !mountedRef.current) return;
    setCompletedSpeechId(speechId);
  }, []);

  const revokeObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const clearSyntheticPlayback = useCallback(() => {
    if (syntheticTimerRef.current !== null) {
      window.clearTimeout(syntheticTimerRef.current);
      syntheticTimerRef.current = null;
    }
    if (syntheticHandleRef.current) {
      syntheticHandleRef.current.stop();
      syntheticHandleRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Abaikan jika speechSynthesis tidak tersedia
      }
    }
  }, []);

  const stopAudio = useCallback(() => {
    const interruptedSpeechId = activeSpeechIdRef.current;
    activeSpeechIdRef.current = null;
    clearSyntheticPlayback();

    const audio = audioRef.current;
    if (audio) {
      audio.onplay = null;
      audio.onpause = null;
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute("src");
        audio.load();
      } catch {
        // Abaikan error saat membersihkan element audio yang belum termuat
      }
      audioRef.current = null;
    }

    revokeObjectUrl();

    if (mountedRef.current) {
      if (interruptedSpeechId) {
        setCompletedSpeechId(interruptedSpeechId);
      }
      setAudioElement(null);
      setAlignment(null);
      setIsPlaying(false);
    }
  }, [clearSyntheticPlayback, revokeObjectUrl]);

  const playAudio = useCallback(
    async ({ speechId, src, alignment: nextAlignment = null }: PatientAudioSource) => {
      stopAudio();
      if (!mountedRef.current) return;
      activeSpeechIdRef.current = speechId ?? null;

      let resolvedUrl: string;
      if (src instanceof Blob) {
        resolvedUrl = URL.createObjectURL(src);
        objectUrlRef.current = resolvedUrl;
      } else {
        resolvedUrl = src;
      }

      const audio = new Audio(resolvedUrl);
      audio.preload = "auto";
      audioRef.current = audio;

      audio.onplay = () => {
        if (mountedRef.current && audioRef.current === audio) {
          setIsPlaying(true);
        }
      };

      audio.onpause = () => {
        if (mountedRef.current && audioRef.current === audio) {
          setIsPlaying(false);
        }
      };

      audio.onended = () => {
        if (mountedRef.current && audioRef.current === audio) {
          if (activeSpeechIdRef.current === (speechId ?? null)) {
            activeSpeechIdRef.current = null;
          }
          setIsPlaying(false);
          markSpeechCompleted(speechId);
        }
      };

      audio.onerror = () => {
        console.error("[ElevenLabs Debug] HTMLAudioElement onerror:", {
          speechId,
          code: audio.error?.code,
          message: audio.error?.message,
          networkState: audio.networkState,
          readyState: audio.readyState,
        });
        if (mountedRef.current && audioRef.current === audio) {
          if (activeSpeechIdRef.current === (speechId ?? null)) {
            activeSpeechIdRef.current = null;
          }
          setIsPlaying(false);
          markSpeechCompleted(speechId);
        }
      };

      setAudioElement(audio);
      setAlignment(nextAlignment);

      try {
        console.log("[ElevenLabs Debug] Memanggil audio.play() untuk speechId:", speechId);
        await audio.play();
        console.log("[ElevenLabs Debug] audio.play() BERHASIL diputar:", speechId);
      } catch (err) {
        console.error(
          "[ElevenLabs Debug] audio.play() GAGAL (kemungkinan diblokir kebijakan autoplay browser atau format audio rusak):",
          err,
        );
        if (mountedRef.current && audioRef.current === audio) {
          if (activeSpeechIdRef.current === (speechId ?? null)) {
            activeSpeechIdRef.current = null;
          }
          setIsPlaying(false);
          markSpeechCompleted(speechId);
        }
      }
    },
    [markSpeechCompleted, stopAudio],
  );

  /**
   * Memutar lip-sync 15 Oculus viseme langsung dari teks Bahasa Indonesia tanpa ElevenLabs
   * (disertai suara browser Web Speech `id-ID` bila tersedia, dan tetap berjalan secara visual
   * meskipun browser memblokir suara).
   */
  const playTextLipSync = useCallback(
    (
      text: string,
      options?: { speechId?: string; useBrowserTts?: boolean; jenisKelamin?: string | null },
    ) => {
      stopAudio();
      const clean = (text || "").trim();
      if (!clean || !mountedRef.current) {
        markSpeechCompleted(options?.speechId);
        return;
      }
      activeSpeechIdRef.current = options?.speechId ?? null;

      const { alignment: syntheticAlignment, durationSec } =
        buildSyntheticAlignmentFromText(clean);

      const handle = createSyntheticSpeechClock(durationSec);
      syntheticHandleRef.current = handle;

      setAudioElement(handle.clock);
      setAlignment(syntheticAlignment);
      setIsPlaying(true);

      const finishPlayback = () => {
        if (syntheticHandleRef.current !== handle) return;
        handle.stop();
        syntheticHandleRef.current = null;
        if (activeSpeechIdRef.current === (options?.speechId ?? null)) {
          activeSpeechIdRef.current = null;
        }
        if (syntheticTimerRef.current !== null) {
          window.clearTimeout(syntheticTimerRef.current);
          syntheticTimerRef.current = null;
        }
        if (mountedRef.current) {
          setIsPlaying(false);
          markSpeechCompleted(options?.speechId);
        }
      };

      // Timer utama agar lip-sync pasti berhenti bersih tepat setelah teks selesai
      syntheticTimerRef.current = window.setTimeout(
        finishPlayback,
        Math.ceil(durationSec * 1000) + 120,
      );

      // Opsional: putar suara lokal browser (gratis, tanpa kuota ElevenLabs)
      if (
        options?.useBrowserTts !== false &&
        typeof window !== "undefined" &&
        "speechSynthesis" in window
      ) {
        try {
          const speakWithVoices = (voices: SpeechSynthesisVoice[]) => {
            if (!mountedRef.current || syntheticHandleRef.current !== handle) return;
            const utterance = new SpeechSynthesisUtterance(clean);
            utterance.lang = "id-ID";
            utterance.rate = 1.02;
            const rawGender = (options?.jenisKelamin || "").trim().toLowerCase();
            const isFemale = /perempuan|wanita|female/.test(rawGender) || rawGender === "p";
            const isMale =
              !isFemale &&
              (/\bmale\b|laki|pria/.test(rawGender) || rawGender === "l");
            const idVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("id"));
            const idVoice = isMale
              ? idVoices.find(
                  (v) =>
                    !/female|wanita|gadis|damayanti/i.test(v.name) &&
                    /\bmale\b|pria|laki|ardhi|budi|andika/i.test(v.name),
                ) || idVoices[0]
              : idVoices.find((v) => /female|wanita|gadis|damayanti/i.test(v.name)) ||
                idVoices[0];
            if (idVoice) {
              utterance.voice = idVoice;
            }
            utterance.onend = () => {
              finishPlayback();
            };
            window.speechSynthesis.speak(utterance);
          };

          const initialVoices = window.speechSynthesis.getVoices();
          if (initialVoices.length > 0) {
            speakWithVoices(initialVoices);
          } else {
            let spoken = false;
            const onVoicesChanged = () => {
              if (spoken) return;
              spoken = true;
              window.speechSynthesis.removeEventListener?.("voiceschanged", onVoicesChanged);
              speakWithVoices(window.speechSynthesis.getVoices());
            };
            window.speechSynthesis.addEventListener?.("voiceschanged", onVoicesChanged);
            window.setTimeout(() => {
              if (spoken) return;
              spoken = true;
              window.speechSynthesis.removeEventListener?.("voiceschanged", onVoicesChanged);
              speakWithVoices(window.speechSynthesis.getVoices());
            }, 250);
          }
        } catch {
          // Tetap lanjutkan lip-sync visual bila Web Speech API tidak didukung
        }
      }
    },
    [markSpeechCompleted, stopAudio],
  );

  // Hentikan audio bersih saat berpindah skenario / sesi
  useEffect(() => {
    activeSpeechIdRef.current = null;
    stopAudio();
    setCompletedSpeechId(null);
  }, [resetKey, stopAudio]);

  // Cleanup saat komponen unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSyntheticPlayback();
      const audio = audioRef.current;
      if (audio) {
        audio.onplay = null;
        audio.onpause = null;
        audio.onended = null;
        audio.onerror = null;
        try {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        } catch {
          // ignore
        }
        audioRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [clearSyntheticPlayback]);

  return {
    audioElement,
    alignment,
    isPlaying,
    completedSpeechId,
    playAudio,
    playTextLipSync,
    stopAudio,
  };
}
