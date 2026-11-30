import asyncio
import logging
import re
from dataclasses import dataclass
from typing import Any

from groq import AsyncGroq

from app.core.config import settings
from app.services.vocal.acoustic_extractor import concat_active_speech, extract_acoustic_features
from app.services.vocal.syllable_counter import hitung_laju_bicara
from app.services.vocal.vad_segmenter import (
    DEFAULT_MIN_SILENCE_SEC,
    decode_audio_bytes_to_mono_16k,
    detect_active_speech_segments,
)
from app.services.vocal.vocal_observer import MIN_ACTIVE_SPEECH_SEC

logger = logging.getLogger(__name__)

_FALLBACK_STT_MODELS: tuple[str, ...] = (
    "whisper-large-v3-turbo",
    "whisper-large-v3",
)

_BASE_PHARMACY_PROMPT = (
    "Percakapan konseling KIE apotek dalam Bahasa Indonesia antara apoteker dan pasien. "
    "Istilah obat dan dosis: paracetamol, amoxicillin, ibuprofen, omeprazole, antasida, "
    "cetirizine, metformin, amlodipine, simvastatin, salbutamol, kaptopril, "
    "sehari dua kali, sehari tiga kali, sesudah makan, sebelum makan, efek samping, alergi obat."
)

# Halusinasi umum Whisper saat rekaman hening/noise sangat kecil
_SILENCE_HALLUCINATIONS: frozenset[str] = frozenset(
    {
        "terima kasih.",
        "terima kasih",
        "terima kasih telah menonton.",
        "terima kasih telah menonton",
        "terima kasih sudah menonton.",
        "terima kasih sudah menonton",
        "selamat menonton.",
        "subscribe",
        "subtitles by",
        "amara.org",
    }
)

MIN_AUDIO_BYTES = 400
MAX_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB


@dataclass(slots=True)
class STTResult:
    transcript: str
    model: str
    status_asr_valid: bool
    vocal_metrics: dict[str, Any] | None = None


def _dedupe_models(primary: str) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for name in (primary, *_FALLBACK_STT_MODELS):
        cleaned = (name or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered.append(cleaned)
    return ordered


def _sanitize_filename(filename: str | None, content_type: str | None) -> str:
    raw = (filename or "").strip()
    if raw and "." in raw:
        return re.sub(r"[^a-zA-Z0-9._-]", "_", raw)

    ct = (content_type or "").lower()
    if "mp4" in ct or "m4a" in ct:
        return "rekaman.m4a"
    if "ogg" in ct:
        return "rekaman.ogg"
    if "wav" in ct:
        return "rekaman.wav"
    if "mpeg" in ct or "mp3" in ct:
        return "rekaman.mp3"
    return "rekaman.webm"


def _build_stt_prompt(context_hint: str | None) -> str:
    hint = (context_hint or "").strip()
    if not hint:
        return _BASE_PHARMACY_PROMPT
    safe_hint = re.sub(r"\s+", " ", hint)[:240]
    return f"{_BASE_PHARMACY_PROMPT} Konteks skenario: {safe_hint}."


def _clean_transcript(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return ""
    if cleaned.lower() in _SILENCE_HALLUCINATIONS:
        return ""
    if re.fullmatch(r"[.\-_,!?\s…]+", cleaned):
        return ""
    return cleaned


def _extract_raw_audio_features(
    audio_bytes: bytes,
    filename: str | None,
    content_type: str | None,
) -> dict[str, Any] | None:
    """
    Menjalankan decode + Silero VAD + Librosa (pitch & energy) pada thread terpisah
    sehingga bisa berjalan paralel dengan request jaringan Groq Whisper.
    """
    try:
        y_16k, sr = decode_audio_bytes_to_mono_16k(
            audio_bytes,
            filename=filename,
            content_type=content_type,
        )
        if y_16k.size == 0:
            return None

        vad = detect_active_speech_segments(
            y_16k,
            sr=sr,
            min_silence_sec=DEFAULT_MIN_SILENCE_SEC,
        )
        seg_tuples = [(s.start_sec, s.end_sec) for s in vad.segments]
        y_speech = concat_active_speech(y_16k, sr, seg_tuples)
        acoustic = extract_acoustic_features(y_speech, sr=sr)

        return {
            "vad_engine": vad.vad_engine,
            "durasi_audio_detik": vad.total_audio_sec,
            "active_speech_sec": vad.active_speech_sec,
            "silence_sec": vad.silence_sec,
            "rasio_jeda_persen": vad.silence_ratio_pct,
            "jumlah_segmen_aktif": len(vad.segments),
            "segmen_aktif": [s.to_dict() for s in vad.segments],
            "mean_pitch_hz": acoustic.mean_pitch_hz,
            "mean_energy": acoustic.mean_energy,
            "kekuatan_db": acoustic.mean_db,
            "valid_f0_frame_ratio": acoustic.valid_f0_frame_ratio,
        }
    except Exception as exc:
        logger.warning("Ekstraksi fitur vokal audio dilewati (%s).", exc)
        return None


def _finalize_vocal_metrics(
    *,
    raw_audio: dict[str, Any] | None,
    transcript: str,
    whisper_response: Any,
) -> dict[str, Any]:
    whisper_duration: float | None = None
    raw_dur = getattr(whisper_response, "duration", None)
    if isinstance(raw_dur, (int, float)) and raw_dur > 0:
        whisper_duration = float(raw_dur)

    whisper_segments_raw = getattr(whisper_response, "segments", None) or []
    whisper_segments: list[dict[str, Any]] = []
    for seg in whisper_segments_raw:
        if isinstance(seg, dict):
            s0 = seg.get("start")
            s1 = seg.get("end")
            txt = seg.get("text", "")
        else:
            s0 = getattr(seg, "start", None)
            s1 = getattr(seg, "end", None)
            txt = getattr(seg, "text", "")
        if isinstance(s0, (int, float)) and isinstance(s1, (int, float)) and s1 > s0:
            whisper_segments.append(
                {"start": round(float(s0), 3), "end": round(float(s1), 3), "text": str(txt).strip()}
            )

    if raw_audio is not None:
        active_sec = float(raw_audio.get("active_speech_sec") or 0.0)
        suku_kata, sps, wpm = hitung_laju_bicara(transcript, active_sec)
        audio_valid = bool(transcript) and active_sec >= MIN_ACTIVE_SPEECH_SEC
        return {
            "sumber_input": "audio",
            "audio_valid": audio_valid,
            **raw_audio,
            "jumlah_suku_kata": suku_kata,
            "laju_bicara_sps": sps,
            "wpm": wpm,
            "whisper_segments": whisper_segments[:25],
        }

    # Fallback jika decoder audio lokal belum tersedia: pakai durasi segmen Groq Whisper
    est_active = sum(s["end"] - s["start"] for s in whisper_segments) if whisper_segments else (whisper_duration or 0.0)
    suku_kata, sps, wpm = hitung_laju_bicara(transcript, est_active)
    audio_valid = bool(transcript) and est_active >= MIN_ACTIVE_SPEECH_SEC
    return {
        "sumber_input": "audio",
        "audio_valid": audio_valid,
        "vad_engine": "whisper_segments_only" if est_active > 0 else "decode_unavailable",
        "durasi_audio_detik": round(whisper_duration, 3) if whisper_duration else round(est_active, 3),
        "active_speech_sec": round(est_active, 3),
        "silence_sec": 0.0,
        "rasio_jeda_persen": None,
        "jumlah_segmen_aktif": len(whisper_segments),
        "segmen_aktif": [
            {"start_sec": s["start"], "end_sec": s["end"]} for s in whisper_segments[:25]
        ],
        "jumlah_suku_kata": suku_kata,
        "laju_bicara_sps": sps,
        "wpm": wpm,
        "mean_pitch_hz": None,
        "mean_energy": None,
        "kekuatan_db": None,
        "whisper_segments": whisper_segments[:25],
    }


class GroqWhisperSTTService:
    """
    Service Speech-to-Text (STT) Bahasa Indonesia berbasis Groq Whisper API
    yang sekaligus mengekstrak metrik pengamatan vokal (Silero VAD + Librosa) secara paralel.
    """

    def __init__(
        self,
        *,
        api_key: str | None = None,
        default_model: str | None = None,
        timeout_seconds: float = 15.0,
    ) -> None:
        self.api_key = (
            api_key if api_key is not None else settings.GROQ_API_KEY
        ).strip()
        self.default_model = (
            default_model or settings.GROQ_STT_MODEL or "whisper-large-v3-turbo"
        ).strip()
        self.timeout_seconds = max(3.0, float(timeout_seconds))
        self._client: AsyncGroq | None = (
            AsyncGroq(api_key=self.api_key) if self.api_key else None
        )

    async def _call_whisper(
        self,
        *,
        safe_filename: str,
        audio_bytes: bytes,
        mime_type: str,
        prompt: str,
    ) -> tuple[Any, str]:
        assert self._client is not None
        models_to_try = _dedupe_models(self.default_model)
        last_error: Exception | None = None

        for candidate_model in models_to_try:
            try:
                response = await asyncio.wait_for(
                    self._client.audio.transcriptions.create(
                        model=candidate_model,
                        file=(safe_filename, audio_bytes, mime_type),
                        language="id",
                        prompt=prompt,
                        response_format="verbose_json",
                        timestamp_granularities=["segment"],
                        temperature=0.0,
                    ),
                    timeout=self.timeout_seconds,
                )
                return response, candidate_model
            except asyncio.TimeoutError as exc:
                last_error = exc
                logger.warning(
                    "Groq Whisper '%s' timeout (>%.1fs); mencoba model cadangan.",
                    candidate_model,
                    self.timeout_seconds,
                )
                continue
            except Exception as exc:
                last_error = exc
                err_lower = str(exc).lower()
                if any(
                    marker in err_lower
                    for marker in ("401", "invalid_api_key", "unauthorized", "400")
                ):
                    raise RuntimeError(
                        f"Layanan STT Groq gagal memproses audio: {exc}"
                    ) from exc

                logger.warning(
                    "Groq Whisper '%s' gagal (%s); mencoba model cadangan.",
                    candidate_model,
                    exc,
                )
                continue

        raise RuntimeError(
            f"Semua model STT Groq gagal ({', '.join(models_to_try)}): {last_error}"
        ) from last_error

    async def transcribe_audio(
        self,
        *,
        audio_bytes: bytes,
        filename: str | None = None,
        content_type: str | None = None,
        context_hint: str | None = None,
    ) -> STTResult:
        if not audio_bytes or len(audio_bytes) < MIN_AUDIO_BYTES:
            raise ValueError(
                "Rekaman suara terlalu singkat atau kosong. Coba berbicara sedikit lebih lama."
            )

        if len(audio_bytes) > MAX_AUDIO_BYTES:
            raise ValueError("Ukuran file rekaman melebihi batas 15 MB.")

        if self._client is None:
            raise RuntimeError(
                "GROQ_API_KEY belum dikonfigurasi pada server untuk layanan Speech-to-Text."
            )

        safe_filename = _sanitize_filename(filename, content_type)
        mime_type = (content_type or "audio/webm").split(";")[0].strip() or "audio/webm"
        prompt = _build_stt_prompt(context_hint)

        # Jalankan Groq Whisper & ekstraksi akustik Silero VAD + Librosa secara paralel
        whisper_task = self._call_whisper(
            safe_filename=safe_filename,
            audio_bytes=audio_bytes,
            mime_type=mime_type,
            prompt=prompt,
        )
        vocal_task = asyncio.to_thread(
            _extract_raw_audio_features,
            audio_bytes,
            safe_filename,
            mime_type,
        )

        (response, used_model), raw_audio = await asyncio.gather(whisper_task, vocal_task)
        raw_text = getattr(response, "text", "") or ""
        cleaned = _clean_transcript(str(raw_text))

        vocal_metrics = _finalize_vocal_metrics(
            raw_audio=raw_audio,
            transcript=cleaned,
            whisper_response=response,
        )

        return STTResult(
            transcript=cleaned,
            model=used_model,
            status_asr_valid=bool(cleaned),
            vocal_metrics=vocal_metrics,
        )
