import asyncio
import io
import logging
import re
import time
from dataclasses import dataclass
from typing import Any

import numpy as np
from groq import AsyncGroq

from app.core.config import settings
from app.core.latency import elapsed_ms_since, log_provider_latency
from app.services.vocal.acoustic_extractor import concat_active_speech, extract_acoustic_features
from app.services.vocal.syllable_counter import hitung_laju_bicara
from app.services.vocal.vad_segmenter import (
    DEFAULT_MIN_SILENCE_SEC,
    decode_audio_bytes_to_mono_16k,
    detect_active_speech_segments,
)
from app.services.vocal.vocal_observer import MIN_ACTIVE_SPEECH_SEC

logger = logging.getLogger(__name__)

# Prioritaskan whisper-large-v3 (decoder penuh 32-layer) untuk akurasi Bahasa Indonesia & istilah farmasi,
# dengan whisper-large-v3-turbo sebagai cadangan bila timeout/rate-limit.
_FALLBACK_STT_MODELS: tuple[str, ...] = (
    "whisper-large-v3",
    "whisper-large-v3-turbo",
)

_BASE_PHARMACY_PROMPT = (
    "Transkripsi percakapan konseling KIE apotek dalam Bahasa Indonesia yang jelas antara apoteker dan pasien. "
    "Istilah umum: resep, dosis, aturan pakai, sehari dua kali, sehari tiga kali, "
    "sebelum makan, sesudah makan, efek samping, alergi obat, tablet, kapsul, sirup, inhaler."
)

# Halusinasi subtitle/YouTube yang TIDAK pernah diucapkan mahasiswa apoteker
_ALWAYS_HALLUCINATIONS: frozenset[str] = frozenset(
    {
        "terima kasih telah menonton.",
        "terima kasih telah menonton",
        "terima kasih sudah menonton.",
        "terima kasih sudah menonton",
        "terima kasih telah menyaksikan.",
        "terima kasih telah menyaksikan",
        "selamat menonton.",
        "selamat menonton",
        "jangan lupa subscribe",
        "jangan lupa like dan subscribe",
        "subscribe",
        "subtitles by",
        "amara.org",
        "translated by",
    }
)

# Pola suffix halusinasi yang kadang menempel di akhir kalimat asli Whisper
_TRAILING_HALLUCINATION_RE = re.compile(
    r"(?:\s*(?:terima kasih (?:telah|sudah) (?:menonton|menyaksikan)|selamat menonton|"
    r"jangan lupa (?:like|komen|subscribe)[^.]*|subtitles by[^.]*|amara\.org)[.!?\s]*)+$",
    re.IGNORECASE,
)

# Frasa singkat yang bisa jadi ucapan nyata mahasiswa ("Terima kasih") ATAU halusinasi saat audio hening
_SILENCE_ONLY_HALLUCINATIONS: frozenset[str] = frozenset(
    {
        "terima kasih.",
        "terima kasih",
        "terima kasih banyak.",
        "terima kasih banyak",
        "oke.",
        "oke",
        "ya.",
        "ya",
    }
)

# Normalisasi aman untuk salah eja fonetik Whisper yang sangat umum pada istilah farmasi Indonesia
_SAFE_PHARMACY_CORRECTIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bpara\s+setamol\b", re.IGNORECASE), "parasetamol"),
    (re.compile(r"\bibu\s+profen\b", re.IGNORECASE), "ibuprofen"),
    (re.compile(r"\bamoksi\s*silin\b", re.IGNORECASE), "amoksisilin"),
    (re.compile(r"\bome\s+prazol[e]?\b", re.IGNORECASE), "omeprazole"),
    (re.compile(r"\banta\s+sida\b", re.IGNORECASE), "antasida"),
    (re.compile(r"\bamlo\s+dipin[e]?\b", re.IGNORECASE), "amlodipine"),
    (re.compile(r"\bsimva\s+statin\b", re.IGNORECASE), "simvastatin"),
    (re.compile(r"\bsalbu\s+tamol\b", re.IGNORECASE), "salbutamol"),
    (re.compile(r"\bmet\s+formin\b", re.IGNORECASE), "metformin"),
    (re.compile(r"\bceti\s+rizin[e]?\b", re.IGNORECASE), "cetirizine"),
    (re.compile(r"\bkapto\s+pril\b", re.IGNORECASE), "kaptopril"),
)

MIN_AUDIO_BYTES = 350
MAX_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB
_TRIM_PADDING_SEC = 0.30
_TARGET_RMS = 0.09
_MAX_NORM_GAIN = 16.0  # Maks +24 dB agar noise hening tidak ikut menguat drastis
_PEAK_CEILING = 0.92


@dataclass(slots=True)
class STTResult:
    transcript: str
    model: str
    status_asr_valid: bool
    vocal_metrics: dict[str, Any] | None = None


@dataclass(slots=True)
class _PreparedAudio:
    whisper_bytes: bytes
    whisper_filename: str
    whisper_mime: str
    y_speech: np.ndarray | None
    sr: int
    vad_summary: dict[str, Any] | None
    has_clear_speech: bool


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
    """
    Menyusun prompt Whisper yang memprioritaskan kata kunci skenario aktif
    (nama pasien, obat pada resep, glosarium) terlebih dahulu agar tidak terpotong
    batas 224 token dan tidak bias ke nama obat yang tidak relevan.
    """
    raw_hint = (context_hint or "").strip()
    if not raw_hint:
        return _BASE_PHARMACY_PROMPT

    seen_lower: set[str] = set()
    deduped_terms: list[str] = []
    for part in re.split(r"[,;\n]+", raw_hint):
        term = re.sub(r"\s+", " ", part).strip()
        if not term:
            continue
        key = term.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            deduped_terms.append(term)

    if not deduped_terms:
        return _BASE_PHARMACY_PROMPT

    scenario_hint = ", ".join(deduped_terms)[:320]
    return f"Konteks skenario apotek: {scenario_hint}. {_BASE_PHARMACY_PROMPT}"


def _apply_safe_pharmacy_normalization(text: str) -> str:
    result = text
    for pattern, replacement in _SAFE_PHARMACY_CORRECTIONS:
        result = pattern.sub(replacement, result)
    return result


def _clean_transcript(text: str, *, allow_short_phrases: bool = True) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return ""

    # Buang suffix halusinasi subtitle/YouTube yang menempel di akhir kalimat valid
    cleaned = _TRAILING_HALLUCINATION_RE.sub("", cleaned).strip()
    if not cleaned:
        return ""

    lower = cleaned.lower()
    if lower in _ALWAYS_HALLUCINATIONS:
        return ""
    if not allow_short_phrases and lower in _SILENCE_ONLY_HALLUCINATIONS:
        return ""
    if re.fullmatch(r"[.\-_,!?\s…]+", cleaned):
        return ""

    cleaned = _apply_safe_pharmacy_normalization(cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _extract_clean_text_from_whisper(
    whisper_response: Any,
    *,
    has_clear_speech: bool,
) -> str:
    """
    Mengambil teks terbaik dari respons `verbose_json` Groq Whisper dengan menyaring
    segmen halusinasi (loop repetisi `compression_ratio` tinggi atau `no_speech_prob` tinggi
    pada audio hening), tanpa membuang ucapan asli mahasiswa seperti "Terima kasih".
    """
    segments = getattr(whisper_response, "segments", None) or []
    raw_text = str(getattr(whisper_response, "text", "") or "").strip()

    if not segments:
        return _clean_transcript(raw_text, allow_short_phrases=has_clear_speech)

    kept_parts: list[str] = []
    for seg in segments:
        if isinstance(seg, dict):
            seg_text = str(seg.get("text") or "").strip()
            no_speech = seg.get("no_speech_prob")
            avg_logprob = seg.get("avg_logprob")
            comp_ratio = seg.get("compression_ratio")
        else:
            seg_text = str(getattr(seg, "text", "") or "").strip()
            no_speech = getattr(seg, "no_speech_prob", None)
            avg_logprob = getattr(seg, "avg_logprob", None)
            comp_ratio = getattr(seg, "compression_ratio", None)

        if not seg_text:
            continue

        # Loop halusinasi Whisper (misal pengulangan kata berkali-kali)
        if isinstance(comp_ratio, (int, float)) and comp_ratio > 2.8:
            logger.debug("Menyaring segmen repetitif Whisper (compression_ratio=%.2f): %r", comp_ratio, seg_text)
            continue

        is_high_no_speech = isinstance(no_speech, (int, float)) and no_speech >= 0.85
        is_low_confidence = isinstance(avg_logprob, (int, float)) and avg_logprob <= -0.95

        # Jika Whisper sangat yakin segmen itu bukan suara DAN teksnya pola halusinasi hening -> buang
        if is_high_no_speech and (is_low_confidence or not has_clear_speech):
            if seg_text.lower() in _SILENCE_ONLY_HALLUCINATIONS or seg_text.lower() in _ALWAYS_HALLUCINATIONS:
                continue
            if is_low_confidence and not has_clear_speech:
                continue

        cleaned_seg = _clean_transcript(
            seg_text,
            allow_short_phrases=has_clear_speech or not is_high_no_speech,
        )
        if cleaned_seg:
            kept_parts.append(cleaned_seg)

    if kept_parts:
        joined = re.sub(r"\s+", " ", " ".join(kept_parts)).strip()
        return _clean_transcript(joined, allow_short_phrases=True)

    # Fallback konservatif ke raw_text jika has_clear_speech=True
    if has_clear_speech:
        return _clean_transcript(raw_text, allow_short_phrases=True)
    return ""


def _preprocess_audio_for_whisper(
    y_16k: np.ndarray,
    sr: int,
    seg_tuples: list[tuple[float, float]],
) -> bytes | None:
    """
    Mempersiapkan audio mono 16 kHz PCM-16 WAV yang bersih dan ternormalisasi khusus untuk Whisper:
    1. Hapus DC offset.
    2. High-pass filter 80 Hz (menghilangkan dengung AC/kipas/meja tanpa memotong suara manusia).
    3. Potong hening berlebih di awal/akhir dengan padding aman 300ms agar suku kata awal/akhir utuh.
    4. Normalisasi RMS + soft peak limiter agar suara mikrofon pelan terdengar jelas oleh Whisper.
    """
    if y_16k.size == 0 or sr <= 0:
        return None

    y = np.asarray(y_16k, dtype=np.float32).copy()
    if not np.all(np.isfinite(y)):
        y = np.nan_to_num(y, nan=0.0, posinf=0.0, neginf=0.0)

    # 1. Hapus DC offset
    y -= float(np.mean(y))

    # 2. High-pass filter 80 Hz (zero-phase Butterworth orde-2)
    if y.size >= 64:
        try:
            from scipy.signal import butter, sosfiltfilt

            sos = butter(2, 80.0, btype="highpass", fs=float(sr), output="sos")
            y = sosfiltfilt(sos, y).astype(np.float32, copy=False)
        except Exception as exc:
            logger.debug("High-pass filter dilewati: %s", exc)

    # 3. Trim hening panjang di awal/akhir dengan padding aman 300ms
    if seg_tuples:
        first_start = max(0.0, min(s[0] for s in seg_tuples) - _TRIM_PADDING_SEC)
        last_end = min(len(y) / float(sr), max(s[1] for s in seg_tuples) + _TRIM_PADDING_SEC)
        i0 = int(round(first_start * sr))
        i1 = int(round(last_end * sr))
        if i1 - i0 >= int(0.25 * sr):
            y = y[i0:i1]

    # 4. Normalisasi RMS lembut dengan batas gain maksimum + proteksi clipping
    rms = float(np.sqrt(np.mean(y * y))) if y.size > 0 else 0.0
    peak = float(np.max(np.abs(y))) if y.size > 0 else 0.0
    if rms > 1e-4 and peak > 1e-4:
        desired_gain = min(_TARGET_RMS / rms, _MAX_NORM_GAIN)
        if desired_gain > 1.05:
            y = y * desired_gain
            new_peak = float(np.max(np.abs(y)))
            if new_peak > _PEAK_CEILING:
                # Soft-clip halus di atas 0.85 agar puncak vokal tidak terdistorsi kasar
                y = np.tanh(y / _PEAK_CEILING) * _PEAK_CEILING
        elif peak > _PEAK_CEILING:
            y = y * (_PEAK_CEILING / peak)

    y = np.clip(y, -1.0, 1.0)

    try:
        import soundfile as sf

        buf = io.BytesIO()
        sf.write(buf, y, sr, format="WAV", subtype="PCM_16")
        return buf.getvalue()
    except Exception as exc:
        logger.debug("Encode WAV untuk Whisper gagal (%s); memakai audio asli.", exc)
        return None


def _prepare_audio_fast(
    audio_bytes: bytes,
    filename: str | None,
    content_type: str | None,
) -> _PreparedAudio:
    """
    Tahap cepat (~20-40ms): decode audio browser sekali ke mono 16 kHz, jalankan Silero VAD,
    dan hasilkan WAV 16 kHz bersih & ternormalisasi untuk Groq Whisper.
    Ekstraksi akustik Librosa (`pyin`) dipisah agar tetap berjalan PARALEL dengan panggilan Whisper.
    """
    safe_filename = _sanitize_filename(filename, content_type)
    mime_type = (content_type or "audio/webm").split(";")[0].strip() or "audio/webm"

    try:
        y_16k, sr = decode_audio_bytes_to_mono_16k(
            audio_bytes,
            filename=safe_filename,
            content_type=mime_type,
        )
        if y_16k.size == 0:
            return _PreparedAudio(
                whisper_bytes=audio_bytes,
                whisper_filename=safe_filename,
                whisper_mime=mime_type,
                y_speech=None,
                sr=sr,
                vad_summary=None,
                has_clear_speech=True,
            )

        vad = detect_active_speech_segments(
            y_16k,
            sr=sr,
            min_silence_sec=DEFAULT_MIN_SILENCE_SEC,
        )
        seg_tuples = [(s.start_sec, s.end_sec) for s in vad.segments]
        y_speech = concat_active_speech(y_16k, sr, seg_tuples)

        vad_summary = {
            "vad_engine": vad.vad_engine,
            "durasi_audio_detik": vad.total_audio_sec,
            "active_speech_sec": vad.active_speech_sec,
            "silence_sec": vad.silence_sec,
            "rasio_jeda_persen": vad.silence_ratio_pct,
            "jumlah_segmen_aktif": len(vad.segments),
            "segmen_aktif": [s.to_dict() for s in vad.segments],
        }

        overall_rms = float(np.sqrt(np.mean(y_16k * y_16k)))
        has_clear_speech = bool(vad.active_speech_sec >= 0.25 or overall_rms >= 0.008)

        wav_bytes = _preprocess_audio_for_whisper(y_16k, sr, seg_tuples)
        if wav_bytes and len(wav_bytes) >= MIN_AUDIO_BYTES:
            return _PreparedAudio(
                whisper_bytes=wav_bytes,
                whisper_filename="rekaman.wav",
                whisper_mime="audio/wav",
                y_speech=y_speech,
                sr=sr,
                vad_summary=vad_summary,
                has_clear_speech=has_clear_speech,
            )

        return _PreparedAudio(
            whisper_bytes=audio_bytes,
            whisper_filename=safe_filename,
            whisper_mime=mime_type,
            y_speech=y_speech,
            sr=sr,
            vad_summary=vad_summary,
            has_clear_speech=has_clear_speech,
        )
    except Exception as exc:
        logger.warning("Prapemrosesan audio & VAD dilewati (%s).", exc)
        return _PreparedAudio(
            whisper_bytes=audio_bytes,
            whisper_filename=safe_filename,
            whisper_mime=mime_type,
            y_speech=None,
            sr=16000,
            vad_summary=None,
            has_clear_speech=True,
        )


def _extract_acoustic_dict(prepared: _PreparedAudio) -> dict[str, Any] | None:
    if prepared.vad_summary is None or prepared.y_speech is None:
        return None
    try:
        acoustic = extract_acoustic_features(prepared.y_speech, sr=prepared.sr)
        return {
            **prepared.vad_summary,
            "mean_pitch_hz": acoustic.mean_pitch_hz,
            "mean_energy": acoustic.mean_energy,
            "kekuatan_db": acoustic.mean_db,
            "valid_f0_frame_ratio": acoustic.valid_f0_frame_ratio,
        }
    except Exception as exc:
        logger.warning("Ekstraksi fitur akustik vokal dilewati (%s).", exc)
        return {
            **prepared.vad_summary,
            "mean_pitch_hz": None,
            "mean_energy": None,
            "kekuatan_db": None,
            "valid_f0_frame_ratio": 0.0,
        }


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
        merged_audio = dict(raw_audio)
        active_sec = float(merged_audio.get("active_speech_sec") or 0.0)
        total_sec = float(merged_audio.get("durasi_audio_detik") or whisper_duration or 0.0)

        # Rescue bila Whisper berhasil mentranskripsi jelas tetapi VAD lokal meloloskan < MIN_ACTIVE_SPEECH_SEC
        if transcript and active_sec < MIN_ACTIVE_SPEECH_SEC:
            est_whisper = (
                sum(s["end"] - s["start"] for s in whisper_segments)
                if whisper_segments
                else (whisper_duration or 0.0)
            )
            if total_sec > 0:
                est_whisper = min(total_sec, est_whisper)
            if est_whisper >= MIN_ACTIVE_SPEECH_SEC:
                active_sec = round(est_whisper, 3)
                silence_sec = round(max(0.0, total_sec - active_sec), 3) if total_sec > 0 else 0.0
                silence_ratio = (
                    round((silence_sec / total_sec) * 100.0, 1) if total_sec > 0 else 0.0
                )
                merged_audio["active_speech_sec"] = active_sec
                merged_audio["silence_sec"] = silence_sec
                merged_audio["rasio_jeda_persen"] = silence_ratio
                merged_audio["vad_engine"] = f"{merged_audio.get('vad_engine') or 'rms'}+whisper_rescue"
                if whisper_segments and not merged_audio.get("segmen_aktif"):
                    merged_audio["jumlah_segmen_aktif"] = len(whisper_segments)
                    merged_audio["segmen_aktif"] = [
                        {"start_sec": s["start"], "end_sec": s["end"]}
                        for s in whisper_segments[:25]
                    ]

        suku_kata, sps, wpm = hitung_laju_bicara(transcript, active_sec)
        audio_valid = bool(transcript) and active_sec >= MIN_ACTIVE_SPEECH_SEC
        return {
            "sumber_input": "audio",
            "audio_valid": audio_valid,
            **merged_audio,
            "jumlah_suku_kata": suku_kata,
            "laju_bicara_sps": sps,
            "wpm": wpm,
            "whisper_segments": whisper_segments[:25],
        }

    # Fallback jika decoder audio lokal belum tersedia: pakai durasi segmen Groq Whisper
    est_active = (
        sum(s["end"] - s["start"] for s in whisper_segments)
        if whisper_segments
        else (whisper_duration or 0.0)
    )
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
    Service Speech-to-Text (STT) Bahasa Indonesia berbasis Groq Whisper API (`whisper-large-v3`),
    dilengkapi prapemrosesan audio (high-pass 80 Hz, trim hening ber-padding, normalisasi RMS)
    serta ekstraksi metrik pengamatan vokal (Silero VAD + Librosa) dari audio mentah.
    """

    def __init__(
        self,
        *,
        api_key: str | None = None,
        default_model: str | None = None,
        timeout_seconds: float = 18.0,
    ) -> None:
        self.api_key = (
            api_key if api_key is not None else settings.GROQ_API_KEY
        ).strip()
        self.default_model = (
            default_model or settings.GROQ_STT_MODEL or "whisper-large-v3"
        ).strip()
        self.timeout_seconds = max(3.0, float(timeout_seconds))
        self._client: AsyncGroq | None = (
            AsyncGroq(api_key=self.api_key) if self.api_key else None
        )

    async def _call_whisper_single(
        self,
        *,
        model: str,
        safe_filename: str,
        audio_bytes: bytes,
        mime_type: str,
        prompt: str | None,
        temperature: float = 0.0,
    ) -> Any:
        assert self._client is not None
        kwargs: dict[str, Any] = {
            "model": model,
            "file": (safe_filename, audio_bytes, mime_type),
            "language": "id",
            "response_format": "verbose_json",
            "timestamp_granularities": ["segment"],
            "temperature": temperature,
        }
        if prompt:
            kwargs["prompt"] = prompt

        start = time.perf_counter()
        try:
            response = await asyncio.wait_for(
                self._client.audio.transcriptions.create(**kwargs),
                timeout=self.timeout_seconds,
            )
            raw_text = str(getattr(response, "text", "") or "").strip()
            log_provider_latency(
                "GROQ",
                elapsed_ms_since(start),
                status="OK",
                model=model,
                audio=f"{len(audio_bytes) / 1024.0:.1f} KB",
                hasil=f"{len(raw_text)} karakter",
            )
            return response
        except asyncio.TimeoutError:
            log_provider_latency(
                "GROQ",
                elapsed_ms_since(start),
                status="TIMEOUT",
                level="warning",
                model=model,
                audio=f"{len(audio_bytes) / 1024.0:.1f} KB",
            )
            raise
        except Exception as exc:
            log_provider_latency(
                "GROQ",
                elapsed_ms_since(start),
                status=f"ERROR ({type(exc).__name__})",
                level="warning",
                model=model,
                audio=f"{len(audio_bytes) / 1024.0:.1f} KB",
            )
            raise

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
                response = await self._call_whisper_single(
                    model=candidate_model,
                    safe_filename=safe_filename,
                    audio_bytes=audio_bytes,
                    mime_type=mime_type,
                    prompt=prompt,
                    temperature=0.0,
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

        prompt = _build_stt_prompt(context_hint)

        # 1. Tahap cepat (~20-40ms): decode 16 kHz + Silero VAD + high-pass & normalisasi WAV untuk Whisper
        prepared = await asyncio.to_thread(
            _prepare_audio_fast,
            audio_bytes,
            filename,
            content_type,
        )

        # 2. Jalankan Groq Whisper & ekstraksi akustik Librosa (`pyin`) secara PARALEL agar latensi tetap rendah
        whisper_task = self._call_whisper(
            safe_filename=prepared.whisper_filename,
            audio_bytes=prepared.whisper_bytes,
            mime_type=prepared.whisper_mime,
            prompt=prompt,
        )
        acoustic_task = asyncio.to_thread(_extract_acoustic_dict, prepared)
        (response, used_model), raw_audio_features = await asyncio.gather(
            whisper_task,
            acoustic_task,
        )
        cleaned = _extract_clean_text_from_whisper(
            response,
            has_clear_speech=prepared.has_clear_speech,
        )

        # Rescue retry: bila audio jelas mengandung suara aktif tetapi hasil pertama kosong,
        # coba ulang sekali lagi dengan model cadangan / temperature=0.2 tanpa prompt agar tidak gagal ambil.
        if not cleaned and prepared.has_clear_speech:
            alt_models = [m for m in _dedupe_models(self.default_model) if m != used_model]
            rescue_model = alt_models[0] if alt_models else used_model
            try:
                logger.info(
                    "Hasil STT pertama kosong padahal ada suara aktif; menjalankan rescue retry (%s).",
                    rescue_model,
                )
                rescue_resp = await self._call_whisper_single(
                    model=rescue_model,
                    safe_filename=prepared.whisper_filename,
                    audio_bytes=prepared.whisper_bytes,
                    mime_type=prepared.whisper_mime,
                    prompt=None,
                    temperature=0.2,
                )
                rescue_cleaned = _extract_clean_text_from_whisper(
                    rescue_resp,
                    has_clear_speech=True,
                )
                if rescue_cleaned:
                    response = rescue_resp
                    used_model = rescue_model
                    cleaned = rescue_cleaned
            except Exception as exc:
                logger.warning("Rescue retry STT gagal: %s", exc)

        vocal_metrics = _finalize_vocal_metrics(
            raw_audio=raw_audio_features,
            transcript=cleaned,
            whisper_response=response,
        )

        return STTResult(
            transcript=cleaned,
            model=used_model,
            status_asr_valid=bool(cleaned),
            vocal_metrics=vocal_metrics,
        )
