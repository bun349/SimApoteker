"""Estimasi jumlah suku kata dan laju bicara Bahasa Indonesia untuk pengamatan vokal."""

from __future__ import annotations

import re

_VOKAL = frozenset("aiueo")


def hitung_suku_kata_id(teks: str) -> int:
    """Estimasi jumlah suku kata Bahasa Indonesia berbasis gugus vokal."""
    bersih = "".join(ch.lower() if ch.isalpha() or ch.isspace() else " " for ch in (teks or ""))
    total = 0
    for kata in bersih.split():
        prev_vokal = False
        suku = 0
        for ch in kata:
            is_v = ch in _VOKAL
            if is_v and not prev_vokal:
                suku += 1
            prev_vokal = is_v
        total += max(1, suku)
    return total


def hitung_jumlah_kata(teks: str) -> int:
    tokens = re.findall(r"[A-Za-z0-9]+", teks or "")
    return len(tokens)


def hitung_laju_bicara(
    teks: str,
    active_speech_sec: float,
) -> tuple[int, float | None, float | None]:
    """Mengembalikan `(jumlah_suku_kata, speaking_rate_sps, wpm)` pada durasi bicara aktif."""
    suku_kata = hitung_suku_kata_id(teks)
    kata = hitung_jumlah_kata(teks)
    if active_speech_sec <= 0:
        return suku_kata, None, None

    sps = round(suku_kata / active_speech_sec, 2) if suku_kata > 0 else None
    wpm = round((kata / active_speech_sec) * 60.0, 1) if kata > 0 else None
    return suku_kata, sps, wpm
