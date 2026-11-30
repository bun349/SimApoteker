"""Segmentasi suara aktif vs jeda hening berbasis Silero VAD (ONNX/Torch) dengan fallback RMS."""

from __future__ import annotations

from dataclasses import dataclass
import io
import logging
import os
import subprocess
import tempfile
from typing import Any
import numpy as np

logger = logging.getLogger(__name__)

TARGET_SR = 16000
DEFAULT_MIN_SILENCE_SEC = 0.5
DEFAULT_MIN_SPEECH_SEC = 0.25

_SILERO_MODEL: Any = None
_SILERO_ENGINE: str | None = None
_SILERO_INIT_TRIED = False


@dataclass(slots=True)
class SpeechSegment:
    start_sec: float
    end_sec: float

    @property
    def duration_sec(self) -> float:
        return max(0.0, self.end_sec - self.start_sec)

    def to_dict(self) -> dict[str, float]:
        return {
            "start_sec": round(self.start_sec, 3),
            "end_sec": round(self.end_sec, 3),
        }


@dataclass(slots=True)
class VADResult:
    segments: list[SpeechSegment]
    active_speech_sec: float
    total_audio_sec: float
    silence_sec: float
    silence_ratio_pct: float
    vad_engine: str


def _resample_to_16k(y: np.ndarray, orig_sr: int) -> np.ndarray:
    if y.ndim > 1:
        y = np.mean(y, axis=-1)
    y = np.asarray(y, dtype=np.float32)
    if orig_sr == TARGET_SR or y.size == 0:
        return y
    import librosa

    return librosa.resample(y, orig_sr=orig_sr, target_sr=TARGET_SR).astype(np.float32)


def _decode_with_soundfile(audio_bytes: bytes) -> tuple[np.ndarray, int] | None:
    try:
        import soundfile as sf

        y, sr = sf.read(io.BytesIO(audio_bytes), dtype="float32", always_2d=False)
        return np.asarray(y, dtype=np.float32), int(sr)
    except Exception:
        return None


def _decode_with_pyav(audio_bytes: bytes) -> tuple[np.ndarray, int] | None:
    try:
        import av  # type: ignore[import-not-found]
    except ImportError:
        return None

    try:
        container = av.open(io.BytesIO(audio_bytes))
        audio_stream = next((s for s in container.streams if s.type == "audio"), None)
        if audio_stream is None:
            container.close()
            return None

        resampler = av.AudioResampler(format="fltp", layout="mono", rate=TARGET_SR)
        chunks: list[np.ndarray] = []
        for frame in container.decode(audio_stream):
            resampled = resampler.resample(frame)
            frames = resampled if isinstance(resampled, list) else [resampled]
            for rf in frames:
                if rf is None:
                    continue
                arr = rf.to_ndarray()
                chunks.append(arr.reshape(-1).astype(np.float32, copy=False))
        container.close()

        if not chunks:
            return None
        return np.concatenate(chunks), TARGET_SR
    except Exception as exc:
        logger.debug("PyAV decode gagal: %s", exc)
        return None


def _decode_with_ffmpeg(audio_bytes: bytes) -> tuple[np.ndarray, int] | None:
    ffmpeg_exe: str | None = None
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]

        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        ffmpeg_exe = "ffmpeg"

    try:
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                "pipe:0",
                "-ac",
                "1",
                "-ar",
                str(TARGET_SR),
                "-f",
                "f32le",
                "pipe:1",
            ],
            input=audio_bytes,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=15,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            return None
        y = np.frombuffer(proc.stdout, dtype=np.float32).copy()
        return (y, TARGET_SR) if y.size > 0 else None
    except Exception:
        return None


def _decode_with_librosa_temp(audio_bytes: bytes, suffix: str) -> tuple[np.ndarray, int] | None:
    tmp_path: str | None = None
    try:
        import librosa

        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as f:
            f.write(audio_bytes)
            tmp_path = f.name
        y, sr = librosa.load(tmp_path, sr=TARGET_SR, mono=True)
        return np.asarray(y, dtype=np.float32), int(sr)
    except Exception:
        return None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def decode_audio_bytes_to_mono_16k(
    audio_bytes: bytes,
    *,
    filename: str | None = None,
    content_type: str | None = None,
) -> tuple[np.ndarray, int]:
    """Decode bytes audio browser (`webm/opus`, `mp4`, `ogg`, `wav`) menjadi mono 16 kHz float32."""
    if not audio_bytes:
        return np.array([], dtype=np.float32), TARGET_SR

    decoded = (
        _decode_with_soundfile(audio_bytes)
        or _decode_with_pyav(audio_bytes)
        or _decode_with_ffmpeg(audio_bytes)
    )

    if decoded is None:
        ext = ".webm"
        if filename and "." in filename:
            ext = "." + filename.rsplit(".", 1)[-1].lower()
        elif content_type:
            ct = content_type.lower()
            if "mp4" in ct or "m4a" in ct:
                ext = ".m4a"
            elif "wav" in ct:
                ext = ".wav"
            elif "ogg" in ct:
                ext = ".ogg"
        decoded = _decode_with_librosa_temp(audio_bytes, ext)

    if decoded is None:
        return np.array([], dtype=np.float32), TARGET_SR

    y, sr = decoded
    y_16k = _resample_to_16k(y, sr)
    return y_16k, TARGET_SR


def _get_silero_model() -> tuple[Any, str | None]:
    """Lazy-load Silero VAD (prioritas ONNX agar ringan di CPU tanpa PyTorch berat)."""
    global _SILERO_MODEL, _SILERO_ENGINE, _SILERO_INIT_TRIED
    if _SILERO_INIT_TRIED:
        return _SILERO_MODEL, _SILERO_ENGINE

    _SILERO_INIT_TRIED = True
    try:
        from silero_vad import load_silero_vad  # type: ignore[import-not-found]

        try:
            _SILERO_MODEL = load_silero_vad(onnx=True)
            _SILERO_ENGINE = "silero_onnx"
            return _SILERO_MODEL, _SILERO_ENGINE
        except Exception as onnx_exc:
            logger.debug("Silero VAD ONNX tidak tersedia (%s); mencoba mode Torch.", onnx_exc)
            _SILERO_MODEL = load_silero_vad(onnx=False)
            _SILERO_ENGINE = "silero_torch"
            return _SILERO_MODEL, _SILERO_ENGINE
    except Exception as exc:
        logger.info("Silero VAD belum terpasang (%s); memakai fallback VAD berbasis energi RMS.", exc)
        _SILERO_MODEL = None
        _SILERO_ENGINE = None
        return None, None


def _run_silero_vad(
    y_16k: np.ndarray,
    *,
    min_silence_sec: float,
    min_speech_sec: float,
) -> tuple[list[SpeechSegment], str] | None:
    model, engine = _get_silero_model()
    if model is None or engine is None:
        return None

    try:
        from silero_vad import get_speech_timestamps  # type: ignore[import-not-found]

        raw_ts = get_speech_timestamps(
            y_16k,
            model,
            sampling_rate=TARGET_SR,
            min_silence_duration_ms=int(round(min_silence_sec * 1000)),
            min_speech_duration_ms=int(round(min_speech_sec * 1000)),
            return_seconds=True,
        )
        segments = [
            SpeechSegment(start_sec=float(seg["start"]), end_sec=float(seg["end"]))
            for seg in raw_ts
            if float(seg["end"]) > float(seg["start"])
        ]
        return segments, engine
    except Exception as exc:
        logger.warning("Eksekusi Silero VAD gagal (%s); beralih ke fallback VAD energi RMS.", exc)
        return None


def _run_rms_vad_fallback(
    y_16k: np.ndarray,
    *,
    sr: int,
    min_silence_sec: float,
    min_speech_sec: float,
) -> list[SpeechSegment]:
    """Fallback VAD berbasis energi RMS yang memisahkan jeda >= min_silence_sec."""
    import librosa

    if y_16k.size == 0:
        return []

    peak = float(np.max(np.abs(y_16k)))
    if peak < 1e-4:
        return []

    frame_length = 512
    hop_length = 160  # 10 ms pada 16 kHz
    rms = librosa.feature.rms(y=y_16k, frame_length=frame_length, hop_length=hop_length)[0]
    if rms.size == 0:
        return []

    noise_floor = float(np.percentile(rms, 15))
    speech_ref = float(np.percentile(rms, 90))
    threshold = max(0.004, noise_floor * 2.2, speech_ref * 0.14)
    active_frames = rms >= threshold

    raw_segments: list[SpeechSegment] = []
    frame_dur = hop_length / float(sr)
    in_seg = False
    start_idx = 0

    for idx, is_active in enumerate(active_frames):
        if is_active and not in_seg:
            in_seg = True
            start_idx = idx
        elif not is_active and in_seg:
            in_seg = False
            raw_segments.append(
                SpeechSegment(
                    start_sec=start_idx * frame_dur,
                    end_sec=idx * frame_dur,
                )
            )
    if in_seg:
        raw_segments.append(
            SpeechSegment(
                start_sec=start_idx * frame_dur,
                end_sec=len(y_16k) / float(sr),
            )
        )

    # Gabungkan segmen yang hanya dipisah jeda < min_silence_sec (0.5 detik)
    merged: list[SpeechSegment] = []
    for seg in raw_segments:
        if not merged:
            merged.append(seg)
            continue
        gap = seg.start_sec - merged[-1].end_sec
        if gap < min_silence_sec:
            merged[-1] = SpeechSegment(start_sec=merged[-1].start_sec, end_sec=seg.end_sec)
        else:
            merged.append(seg)

    return [s for s in merged if s.duration_sec >= min_speech_sec]


def detect_active_speech_segments(
    y_16k: np.ndarray,
    *,
    sr: int = TARGET_SR,
    min_silence_sec: float = DEFAULT_MIN_SILENCE_SEC,
    min_speech_sec: float = DEFAULT_MIN_SPEECH_SEC,
) -> VADResult:
    """Mendeteksi segmen bicara aktif dan mengeluarkan jeda hening >= 0,5 detik."""
    if y_16k.size == 0 or sr <= 0:
        return VADResult(
            segments=[],
            active_speech_sec=0.0,
            total_audio_sec=0.0,
            silence_sec=0.0,
            silence_ratio_pct=0.0,
            vad_engine="none",
        )

    y_mono = _resample_to_16k(y_16k, sr)
    total_sec = float(y_mono.size) / float(TARGET_SR)

    silero_res = _run_silero_vad(
        y_mono,
        min_silence_sec=min_silence_sec,
        min_speech_sec=min_speech_sec,
    )
    if silero_res is not None:
        segments, engine = silero_res
    else:
        segments = _run_rms_vad_fallback(
            y_mono,
            sr=TARGET_SR,
            min_silence_sec=min_silence_sec,
            min_speech_sec=min_speech_sec,
        )
        engine = "rms_energy_fallback"

    active_sec = sum(seg.duration_sec for seg in segments)
    active_sec = min(total_sec, max(0.0, active_sec))
    silence_sec = max(0.0, total_sec - active_sec)
    silence_ratio = round((silence_sec / total_sec) * 100.0, 1) if total_sec > 0 else 0.0

    return VADResult(
        segments=segments,
        active_speech_sec=round(active_sec, 3),
        total_audio_sec=round(total_sec, 3),
        silence_sec=round(silence_sec, 3),
        silence_ratio_pct=silence_ratio,
        vad_engine=engine,
    )
