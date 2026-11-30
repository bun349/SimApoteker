"""Ekstraksi fitur akustik (mean pitch F0 & mean energy RMS) pada segmen suara aktif menggunakan Librosa."""

from __future__ import annotations

from dataclasses import dataclass
import math
import numpy as np


@dataclass(slots=True)
class AcousticFeatures:
    mean_pitch_hz: float | None = None
    mean_energy: float | None = None
    mean_db: float | None = None
    valid_f0_frame_ratio: float = 0.0


def concat_active_speech(
    y: np.ndarray,
    sr: int,
    segments: list[tuple[float, float]],
) -> np.ndarray:
    """Menggabungkan hanya potongan waveform pada segmen bicara aktif (tanpa jeda hening)."""
    if y.size == 0 or sr <= 0 or not segments:
        return np.array([], dtype=np.float32)

    slices: list[np.ndarray] = []
    n_samples = y.shape[0]
    for start_sec, end_sec in segments:
        i0 = max(0, min(n_samples, int(round(start_sec * sr))))
        i1 = max(i0, min(n_samples, int(round(end_sec * sr))))
        if i1 > i0:
            slices.append(y[i0:i1])

    if not slices:
        return np.array([], dtype=np.float32)
    return np.concatenate(slices).astype(np.float32, copy=False)


def ekstrak_pitch_dan_energi(
    y_speech: np.ndarray,
    sr: int,
    f0_min: float = 65.0,
    f0_max: float = 500.0,
) -> tuple[float | None, float | None]:
    """Menghitung mean pitch (mengabaikan frame unvoiced/NaN) dan mean energy RMS pada segmen vokal."""
    features = extract_acoustic_features(y_speech, sr=sr, f0_min=f0_min, f0_max=f0_max)
    return features.mean_pitch_hz, features.mean_energy


def extract_acoustic_features(
    y_speech: np.ndarray,
    sr: int = 16000,
    f0_min: float = 65.0,
    f0_max: float = 500.0,
) -> AcousticFeatures:
    """Ekstraksi mean_pitch_hz (F0 valid) dan mean_energy (RMS) pada segmen bicara aktif."""
    import librosa

    if y_speech.size == 0 or sr <= 0:
        return AcousticFeatures()

    y_clean = np.asarray(y_speech, dtype=np.float32)
    y_clean = y_clean[np.isfinite(y_clean)]
    if y_clean.size < max(512, int(sr * 0.1)):
        return AcousticFeatures()

    frame_length = min(2048, y_clean.size)
    hop_length = max(128, min(512, frame_length // 4))

    rms = librosa.feature.rms(y=y_clean, frame_length=frame_length, hop_length=hop_length)[0]
    finite_rms = rms[np.isfinite(rms)]
    mean_energy = float(np.mean(finite_rms)) if finite_rms.size > 0 else None

    mean_db: float | None = None
    if mean_energy is not None and mean_energy > 1e-6:
        # Konversi RMS relatif (0..1) ke skala dB intuitif (~35–85 dB untuk suara percakapan)
        dbfs = 20.0 * math.log10(mean_energy)
        mean_db = round(max(30.0, min(90.0, 90.0 + dbfs)), 1)

    mean_pitch: float | None = None
    valid_ratio = 0.0
    if y_clean.size >= frame_length:
        f0 = librosa.yin(
            y_clean,
            fmin=f0_min,
            fmax=f0_max,
            sr=sr,
            frame_length=frame_length,
            hop_length=hop_length,
        )
        # Filter frame tidak bernada / batas bawah-atas yin + gate energi rendah
        n_frames = min(f0.shape[0], rms.shape[0])
        f0_slice = f0[:n_frames]
        rms_slice = rms[:n_frames]
        energy_floor = max(1e-4, float(np.percentile(rms_slice, 20)) * 0.6) if n_frames > 0 else 1e-4

        voiced_mask = (
            np.isfinite(f0_slice)
            & (f0_slice > f0_min + 2.0)
            & (f0_slice < f0_max - 2.0)
            & (rms_slice >= energy_floor)
        )
        valid_f0 = f0_slice[voiced_mask]
        if n_frames > 0:
            valid_ratio = float(valid_f0.size) / float(n_frames)
        if valid_f0.size >= 3:
            mean_pitch = float(np.mean(valid_f0))

    return AcousticFeatures(
        mean_pitch_hz=round(mean_pitch, 1) if mean_pitch is not None else None,
        mean_energy=round(mean_energy, 4) if mean_energy is not None else None,
        mean_db=mean_db,
        valid_f0_frame_ratio=round(valid_ratio, 3),
    )
