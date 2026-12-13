"""Modul Pengamatan Vokal (Observasional / Intra-Sesi Self-Baseline / Non-Penalti).

Menyelaraskan pipeline Silero VAD + Groq Whisper ASR + Librosa (`app.services.vocal`)
dengan penyimpanan rapor evaluasi VIKIE tanpa memengaruhi nilai KIE maupun dokumentasi.
"""

from __future__ import annotations

import math
from typing import Any

from app.services.vocal.vocal_observer import (
    MIN_ACTIVE_SPEECH_SEC,
    format_rentang_waktu,
    susun_pengamatan_vokal_sesi,
)


def _to_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _row_to_observer_turn(row: dict[str, Any], index: int) -> dict[str, Any]:
    """Mengubah baris `transkrip_dialog` mahasiswa menjadi input standar `vocal_observer`."""
    nested = row.get("fitur_vokal") if isinstance(row.get("fitur_vokal"), dict) else {}
    teks = str(row.get("teks") or "").strip()
    kode = str(row.get("kode_giliran") or f"MHS-{index:02d}")
    waktu_mulai = int(_to_float(row.get("waktu_mulai_detik")) or 0)

    asr_valid = row.get("status_asr_valid", True) is not False

    def _first_float(*vals: Any) -> float | None:
        for v in vals:
            parsed = _to_float(v)
            if parsed is not None:
                return parsed
        return None

    active_sec = _first_float(
        nested.get("active_speech_sec"),
        nested.get("durasi_bicara_aktif_detik"),
        row.get("active_speech_sec"),
    )
    total_dur = _first_float(
        nested.get("durasi_audio_detik"),
        nested.get("duration_sec"),
        row.get("durasi_audio_detik"),
    )
    if active_sec is None and total_dur is not None and total_dur > 0:
        active_sec = total_dur

    pitch = _first_float(nested.get("mean_pitch_hz"), nested.get("pitch_hz"), row.get("pitch_hz"))
    energy = _first_float(
        nested.get("mean_energy"),
        nested.get("stabilitas_volume_rms"),
        nested.get("volume_rms"),
        row.get("stabilitas_volume_rms"),
        row.get("volume_rms"),
    )
    kekuatan_db = _first_float(nested.get("kekuatan_db"), row.get("kekuatan_db"))
    rasio_jeda = _first_float(
        nested.get("rasio_jeda_persen"),
        nested.get("silence_ratio_pct"),
        row.get("rasio_jeda_persen"),
    )

    sumber = str(nested.get("sumber_input") or row.get("sumber_input") or "").lower()
    explicit_audio_valid = nested.get("audio_valid")
    has_audio_signal = (
        sumber in ("audio", "voice", "suara")
        or explicit_audio_valid is True
        or (active_sec is not None and active_sec >= MIN_ACTIVE_SPEECH_SEC)
        or pitch is not None
        or energy is not None
    )
    audio_valid = bool(asr_valid and has_audio_signal and (explicit_audio_valid is not False))

    rentang_waktu = str(
        nested.get("rentang_waktu")
        or format_rentang_waktu(waktu_mulai, total_dur or active_sec)
    )

    return {
        "kode_giliran": kode,
        "waktu_mulai_detik": waktu_mulai,
        "rentang_waktu": rentang_waktu,
        "kutipan": teks,
        "active_speech_sec": active_sec or 0.0,
        "durasi_audio_detik": total_dur,
        "mean_pitch_hz": pitch,
        "mean_energy": energy,
        "kekuatan_db": kekuatan_db,
        "rasio_jeda_persen": rasio_jeda,
        "vad_engine": nested.get("vad_engine"),
        "audio_valid": audio_valid,
    }


def evaluate_vocal_observation(
    transcript_rows: list[dict[str, Any]],
    *,
    session: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Menghitung pengamatan vokal intra-sesi (self-baseline, non-penalti) untuk rapor_penilaian.

    Mengembalikan dict kompatibel dengan `scoring_engine.py` & `VocalChart.tsx`:
      - layak_tampil_vokal (bool)
      - data_pengamatan_vokal (list[dict]: ringkasan baseline_sesi + entri per giliran)
      - narasi_pengamatan_vokal (str)
      - ringkasan_vokal (dict)
      - baseline_sesi (dict | None)
    """
    student_rows = [
        r
        for r in transcript_rows
        if str(r.get("pembicara") or "").lower() == "mahasiswa"
        and str(r.get("teks") or "").strip()
    ]
    total_student_turns = len(student_rows)
    valid_asr_turns = sum(
        1 for r in student_rows if r.get("status_asr_valid", True) is not False
    )

    session_asr_pct = _to_float((session or {}).get("persentase_audio_valid"))
    validitas_asr_persen = (
        round(session_asr_pct, 1)
        if session_asr_pct is not None and total_student_turns == 0
        else (
            round((valid_asr_turns / total_student_turns) * 100.0, 1)
            if total_student_turns > 0
            else 0.0
        )
    )

    observer_turns = [
        _row_to_observer_turn(r, idx) for idx, r in enumerate(student_rows, start=1)
    ]
    obs = susun_pengamatan_vokal_sesi(observer_turns, min_active_sec=MIN_ACTIVE_SPEECH_SEC)

    baseline = obs.get("baseline_sesi")
    giliran_list: list[dict[str, Any]] = obs.get("giliran") or []
    valid_turns = [g for g in giliran_list if g.get("status_data") == "valid"]
    audio_turn_count = len(valid_turns)

    wpm_vals = [g["wpm"] for g in valid_turns if isinstance(g.get("wpm"), (int, float))]
    jeda_vals = [
        g["rasio_jeda_persen"]
        for g in valid_turns
        if isinstance(g.get("rasio_jeda_persen"), (int, float))
    ]
    db_vals = [
        g["kekuatan_db"]
        for g in valid_turns
        if isinstance(g.get("kekuatan_db"), (int, float))
    ]

    summary_entry: dict[str, Any] = {
        "tipe": "ringkasan",
        "mode_pengamatan": "intra_sesi_self_baseline",
        "catatan_kelayakan": obs.get("catatan_kelayakan"),
        "audio_turns": audio_turn_count,
        "total_student_turns": total_student_turns,
        "jumlah_giliran_valid": baseline["jumlah_giliran_valid"] if baseline else 0,
        "rata_rata_laju_suku_kata_per_detik": (
            baseline["rata_rata_laju_suku_kata_per_detik"] if baseline else None
        ),
        "rata_rata_nada_hz": baseline["rata_rata_nada_hz"] if baseline else None,
        "rata_rata_energi": baseline["rata_rata_energi"] if baseline else None,
        # Field kompatibilitas mundur untuk komponen lama
        "wpm_rata_rata": round(sum(wpm_vals) / len(wpm_vals), 1) if wpm_vals else None,
        "rasio_jeda_persen": round(sum(jeda_vals) / len(jeda_vals), 1) if jeda_vals else None,
        "stabilitas_volume_rms": baseline["rata_rata_energi"] if baseline else None,
        "pitch_rata_rata_hz": baseline["rata_rata_nada_hz"] if baseline else None,
        "intensitas_rata_rata_db": round(sum(db_vals) / len(db_vals), 1) if db_vals else None,
        "validitas_asr_persen": validitas_asr_persen,
    }

    giliran_entries = [
        {
            "tipe": "giliran",
            **g,
            # Alias kompatibilitas mundur untuk grafik lama
            "pitch_hz": g.get("nada_rata_rata_hz"),
            "status_asr_valid": g.get("status_data") == "valid",
        }
        for g in giliran_list
    ]

    data_pengamatan = [summary_entry, *giliran_entries]
    return {
        "layak_tampil_vokal": bool(obs.get("layak_tampil_vokal", False)),
        "catatan_kelayakan": obs.get("catatan_kelayakan"),
        "baseline_sesi": baseline,
        "data_pengamatan_vokal": data_pengamatan,
        "narasi_pengamatan_vokal": str(obs.get("narasi_pengamatan_vokal") or ""),
        "ringkasan_vokal": summary_entry,
    }
