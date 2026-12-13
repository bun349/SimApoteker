"""Orkestrasi pengamatan vokal intra-sesi (self-baseline, deskriptif, non-penalti) untuk VIKIE."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any
import numpy as np

from app.services.vocal.acoustic_extractor import (
    concat_active_speech,
    ekstrak_pitch_dan_energi,
    extract_acoustic_features,
)
from app.services.vocal.syllable_counter import hitung_laju_bicara, hitung_suku_kata_id
from app.services.vocal.vad_segmenter import (
    DEFAULT_MIN_SILENCE_SEC,
    decode_audio_bytes_to_mono_16k,
    detect_active_speech_segments,
)

MIN_ACTIVE_SPEECH_SEC = 0.6


@dataclass
class TurnVocalMetric:
    kode_giliran: str
    rentang_waktu: str
    kutipan: str
    status_data: str  # "valid" | "tidak_tersedia"
    alasan_status: str | None = None
    laju_bicara_sps: float | None = None
    rasio_laju_bicara: float | None = None
    nada_rata_rata_hz: float | None = None
    rasio_nada: float | None = None
    energi_rata_rata: float | None = None
    rasio_energi: float | None = None
    catatan: str = ""
    # Field tambahan untuk kompatibilitas grafik & audit teknis
    waktu_mulai_detik: int = 0
    durasi_bicara_aktif_detik: float | None = None
    durasi_audio_detik: float | None = None
    rasio_jeda_persen: float | None = None
    wpm: float | None = None
    kekuatan_db: float | None = None
    vad_engine: str | None = None


def format_mm_ss(sec: int | float) -> str:
    safe = max(0, int(round(float(sec))))
    mins = safe // 60
    rem = safe % 60
    return f"{mins:02d}:{rem:02d}"


def format_rentang_waktu(start_sec: int | float, duration_sec: float | None = None) -> str:
    start_i = max(0, int(round(float(start_sec))))
    dur_i = max(1, int(round(float(duration_sec)))) if duration_sec and duration_sec > 0 else 0
    if dur_i <= 0:
        return format_mm_ss(start_i)
    return f"{format_mm_ss(start_i)} - {format_mm_ss(start_i + dur_i)}"


def analyze_turn_audio(
    *,
    audio_bytes: bytes,
    transcript: str,
    filename: str | None = None,
    content_type: str | None = None,
    whisper_duration_sec: float | None = None,
    whisper_segments: list[dict[str, Any]] | None = None,
    min_silence_sec: float = DEFAULT_MIN_SILENCE_SEC,
) -> dict[str, Any]:
    """
    Menganalisis satu rekaman giliran suara mahasiswa (`POST /api/simulation/stt`):
    1. Decode audio browser ke 16 kHz mono.
    2. Jalankan Silero VAD (fallback RMS bila Silero tidak tersedia) untuk memisahkan jeda >= 0,5 detik.
    3. Ekstrak mean pitch (F0 valid) dan mean energy (RMS) dengan Librosa hanya pada segmen suara aktif.
    4. Hitung jumlah suku kata Bahasa Indonesia & speaking_rate_sps.
    """
    clean_text = (transcript or "").strip()
    y_16k, sr = decode_audio_bytes_to_mono_16k(
        audio_bytes,
        filename=filename,
        content_type=content_type,
    )

    if y_16k.size == 0:
        # Jika decode audio lokal gagal tetapi Whisper mengembalikan segmen/durasi,
        # tetap catat durasi bicara aktif estimasi dari segmen Whisper tanpa memaksakan pitch/energi.
        est_active = 0.0
        if whisper_segments:
            for seg in whisper_segments:
                s0 = float(seg.get("start") or 0.0)
                s1 = float(seg.get("end") or 0.0)
                if s1 > s0:
                    est_active += s1 - s0
        elif whisper_duration_sec and whisper_duration_sec > 0:
            est_active = float(whisper_duration_sec)

        suku_kata, sps, wpm = hitung_laju_bicara(clean_text, est_active)
        audio_valid = bool(clean_text) and est_active >= MIN_ACTIVE_SPEECH_SEC
        return {
            "sumber_input": "audio",
            "audio_valid": audio_valid,
            "vad_engine": "whisper_segments_only" if est_active > 0 else "decode_unavailable",
            "durasi_audio_detik": round(whisper_duration_sec, 3) if whisper_duration_sec else round(est_active, 3),
            "active_speech_sec": round(est_active, 3),
            "silence_sec": 0.0,
            "rasio_jeda_persen": None,
            "jumlah_segmen_aktif": len(whisper_segments or []),
            "segmen_aktif": [],
            "jumlah_suku_kata": suku_kata,
            "laju_bicara_sps": sps,
            "wpm": wpm,
            "mean_pitch_hz": None,
            "mean_energy": None,
            "kekuatan_db": None,
        }

    vad = detect_active_speech_segments(
        y_16k,
        sr=sr,
        min_silence_sec=min_silence_sec,
    )
    seg_tuples = [(s.start_sec, s.end_sec) for s in vad.segments]
    y_speech = concat_active_speech(y_16k, sr, seg_tuples)
    acoustic = extract_acoustic_features(y_speech, sr=sr)

    suku_kata, sps, wpm = hitung_laju_bicara(clean_text, vad.active_speech_sec)
    audio_valid = bool(clean_text) and vad.active_speech_sec >= MIN_ACTIVE_SPEECH_SEC

    return {
        "sumber_input": "audio",
        "audio_valid": audio_valid,
        "vad_engine": vad.vad_engine,
        "durasi_audio_detik": vad.total_audio_sec,
        "active_speech_sec": vad.active_speech_sec,
        "silence_sec": vad.silence_sec,
        "rasio_jeda_persen": vad.silence_ratio_pct,
        "jumlah_segmen_aktif": len(vad.segments),
        "segmen_aktif": [s.to_dict() for s in vad.segments],
        "jumlah_suku_kata": suku_kata,
        "laju_bicara_sps": sps,
        "wpm": wpm,
        "mean_pitch_hz": acoustic.mean_pitch_hz,
        "mean_energy": acoustic.mean_energy,
        "kekuatan_db": acoustic.mean_db,
        "valid_f0_frame_ratio": acoustic.valid_f0_frame_ratio,
    }


def _fmt_ratio_id(val: float) -> str:
    return f"{val:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def susun_pengamatan_vokal_sesi(
    turns: list[dict[str, Any]],
    min_active_sec: float = MIN_ACTIVE_SPEECH_SEC,
) -> dict[str, Any]:
    """
    Menyusun pengamatan vokal intra-sesi (self-baseline) dari seluruh giliran mahasiswa.
    Tidak membandingkan dengan standar kaku eksternal dan tidak memengaruhi nilai KIE/dokumentasi.
    """
    hasil_giliran: list[TurnVocalMetric] = []
    valid_items: list[dict[str, Any]] = []

    for t in turns:
        kode = str(t.get("kode_giliran") or "-")
        waktu_mulai = int(t.get("waktu_mulai_detik") or 0)
        durasi_audio = t.get("durasi_audio_detik")
        durasi_aktif = float(t.get("active_speech_sec") or 0.0)
        waktu = str(
            t.get("rentang_waktu")
            or format_rentang_waktu(
                waktu_mulai,
                float(durasi_audio) if durasi_audio is not None else durasi_aktif,
            )
        )
        kutipan = (t.get("kutipan") or "").strip()
        pitch = t.get("mean_pitch_hz")
        energy = t.get("mean_energy")
        kekuatan_db = t.get("kekuatan_db")
        rasio_jeda = t.get("rasio_jeda_persen")
        vad_engine = t.get("vad_engine")
        audio_valid = bool(t.get("audio_valid", False))

        if not audio_valid or durasi_aktif < min_active_sec or not kutipan:
            hasil_giliran.append(
                TurnVocalMetric(
                    kode_giliran=kode,
                    rentang_waktu=waktu,
                    kutipan=kutipan,
                    status_data="tidak_tersedia",
                    alasan_status="Durasi suara aktif terlalu singkat atau data audio/transkrip belum memadai.",
                    catatan="Data vokal pada giliran ini tidak tersedia sehingga tidak dihitung.",
                    waktu_mulai_detik=waktu_mulai,
                    durasi_bicara_aktif_detik=round(durasi_aktif, 2) if durasi_aktif > 0 else None,
                    durasi_audio_detik=round(float(durasi_audio), 2) if durasi_audio is not None else None,
                    vad_engine=vad_engine,
                )
            )
            continue

        suku_kata, rate_sps, wpm = hitung_laju_bicara(kutipan, durasi_aktif)
        if rate_sps is None:
            hasil_giliran.append(
                TurnVocalMetric(
                    kode_giliran=kode,
                    rentang_waktu=waktu,
                    kutipan=kutipan,
                    status_data="tidak_tersedia",
                    alasan_status="Transkrip tidak memiliki suku kata yang dapat dihitung.",
                    catatan="Data vokal pada giliran ini tidak tersedia sehingga tidak dihitung.",
                    waktu_mulai_detik=waktu_mulai,
                )
            )
            continue

        turn_idx = len(hasil_giliran)
        item_valid = {
            "turn_idx": turn_idx,
            "kode_giliran": kode,
            "rentang_waktu": waktu,
            "kutipan": kutipan,
            "suku_kata": suku_kata,
            "rate_sps": rate_sps,
            "pitch": float(pitch) if pitch is not None else None,
            "energy": float(energy) if energy is not None else None,
        }
        valid_items.append(item_valid)
        hasil_giliran.append(
            TurnVocalMetric(
                kode_giliran=kode,
                rentang_waktu=waktu,
                kutipan=kutipan,
                status_data="valid",
                laju_bicara_sps=rate_sps,
                nada_rata_rata_hz=round(float(pitch), 1) if pitch is not None else None,
                energi_rata_rata=round(float(energy), 4) if energy is not None else None,
                waktu_mulai_detik=waktu_mulai,
                durasi_bicara_aktif_detik=round(durasi_aktif, 2),
                durasi_audio_detik=round(float(durasi_audio), 2) if durasi_audio is not None else None,
                rasio_jeda_persen=round(float(rasio_jeda), 1) if rasio_jeda is not None else None,
                wpm=wpm,
                kekuatan_db=round(float(kekuatan_db), 1) if kekuatan_db is not None else None,
                vad_engine=vad_engine,
            )
        )

    if not valid_items:
        return {
            "layak_tampil_vokal": False,
            "catatan_kelayakan": (
                "Tidak ada giliran audio yang memenuhi syarat kelayakan pada sesi ini; "
                "pengamatan vokal bersifat observasional dan tidak memengaruhi nilai."
            ),
            "baseline_sesi": None,
            "giliran": [asdict(g) for g in hasil_giliran],
            "narasi_pengamatan_vokal": (
                "Pengamatan vokal belum tersedia karena tidak ada giliran audio yang memadai pada sesi ini. "
                "Pengamatan vokal bersifat deskriptif dan tidak memengaruhi nilai KIE maupun dokumentasi."
            ),
        }

    avg_rate = float(np.mean([x["rate_sps"] for x in valid_items]))
    pitches = [x["pitch"] for x in valid_items if x["pitch"] is not None]
    energies = [x["energy"] for x in valid_items if x["energy"] is not None]

    avg_pitch = float(np.mean(pitches)) if pitches else None
    avg_energy = float(np.mean(energies)) if energies else None

    valid_map = {x["turn_idx"]: x for x in valid_items}
    ringkasan_kalimat: list[tuple[float, str]] = []

    for turn_idx, g in enumerate(hasil_giliran):
        if g.status_data != "valid":
            continue
        src = valid_map[turn_idx]
        rasio_rate = round(src["rate_sps"] / avg_rate, 2) if avg_rate > 0 else None
        rasio_pitch = (
            round(src["pitch"] / avg_pitch, 2)
            if (src["pitch"] is not None and avg_pitch and avg_pitch > 0)
            else None
        )
        rasio_energy = (
            round(src["energy"] / avg_energy, 2)
            if (src["energy"] is not None and avg_energy and avg_energy > 0)
            else None
        )

        g.rasio_laju_bicara = rasio_rate
        g.rasio_nada = rasio_pitch
        g.rasio_energi = rasio_energy

        bagian_ket: list[str] = []
        if rasio_rate is not None:
            bagian_ket.append(f"laju bicara sekitar {_fmt_ratio_id(rasio_rate)}x")
        if rasio_pitch is not None:
            bagian_ket.append(f"nada sekitar {_fmt_ratio_id(rasio_pitch)}x")
        if rasio_energy is not None:
            bagian_ket.append(f"energi suara sekitar {_fmt_ratio_id(rasio_energy)}x")

        if bagian_ket:
            if len(bagian_ket) > 1:
                gabungan = ", ".join(bagian_ket[:-1]) + f", dan {bagian_ket[-1]}"
            else:
                gabungan = bagian_ket[0]
            g.catatan = f"{gabungan[0].upper()}{gabungan[1:]} rata-rata Anda dalam sesi ini."
        else:
            g.catatan = "Tercatat sebagai segmen bicara aktif dalam sesi ini."

        # Soroti giliran dengan deviasi rasio paling terlihat untuk narasi ringkas (deskriptif non-penalti)
        dev_score = max(
            abs((rasio_rate or 1.0) - 1.0),
            abs((rasio_pitch or 1.0) - 1.0),
            abs((rasio_energy or 1.0) - 1.0),
        )
        kutipan_singkat = g.kutipan if len(g.kutipan) <= 95 else g.kutipan[:92].rstrip() + "..."
        ringkasan_kalimat.append(
            (
                dev_score,
                f'Pada giliran {g.kode_giliran} ({g.rentang_waktu}) saat menyampaikan "{kutipan_singkat}", '
                + (
                    f"laju bicara sekitar {_fmt_ratio_id(rasio_rate)} kali rata-rata sesi Anda"
                    if rasio_rate is not None
                    else "tercatat segmen suara aktif"
                )
                + (
                    f" dan nada sekitar {_fmt_ratio_id(rasio_pitch)} kali rata-rata sesi Anda."
                    if rasio_pitch is not None
                    else "."
                ),
            )
        )

    # Pilih hingga 2 giliran paling kontras untuk narasi observasional singkat
    ringkasan_kalimat.sort(key=lambda pair: pair[0], reverse=True)
    highlight_texts = [text for _, text in ringkasan_kalimat[:2]]

    return {
        "layak_tampil_vokal": True,
        "catatan_kelayakan": None,
        "baseline_sesi": {
            "jumlah_giliran_valid": len(valid_items),
            "rata_rata_laju_suku_kata_per_detik": round(avg_rate, 2),
            "rata_rata_nada_hz": round(avg_pitch, 1) if avg_pitch is not None else None,
            "rata_rata_energi": round(avg_energy, 4) if avg_energy is not None else None,
        },
        "giliran": [asdict(g) for g in hasil_giliran],
        "narasi_pengamatan_vokal": (
            "Pengamatan vokal bersifat deskriptif terhadap rata-rata sesi Anda sendiri dan tidak memengaruhi nilai KIE maupun dokumentasi. "
            + " ".join(highlight_texts)
        ).strip(),
    }


__all__ = [
    "MIN_ACTIVE_SPEECH_SEC",
    "TurnVocalMetric",
    "analyze_turn_audio",
    "ekstrak_pitch_dan_energi",
    "format_mm_ss",
    "format_rentang_waktu",
    "hitung_suku_kata_id",
    "susun_pengamatan_vokal_sesi",
]
