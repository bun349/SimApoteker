"""Mesin Penilaian Konten Klinis Adaptif & Kesalahan Kritis Deterministik (Rubrik VIKIE).

Fondasi deterministik Rubrik VIKIE (bobot 3/2/1, skor 1/0.5/0, penalti maksimum per pilar,
tanpa pembulatan di tengah) yang diperluas dengan 5 tahap adaptif:
1. Tahap 1 — Gerbang Kelayakan Sesi Adaptif:
   - Parameter konfigurasi per skenario: `min_valid_turns` (default 5), `min_total_words` (default 80).
   - 0 giliran -> `tidak_dapat_dinilai` (semua mode).
   - giliran < min_valid_turns DAN kata < min_total_words:
     * mode `praktikum` -> `tidak_cukup_data` (skor konten None).
     * mode `mandiri` -> tetap evaluasi penuh + penanda `sesi_terlalu_singkat`.
   - giliran < min_valid_turns TETAPI kata >= min_total_words -> lanjut evaluasi penuh.
2. Tahap 2 — Validasi Kutipan Bertingkat (Layered Anti-Hallucination):
   - Lapis 1: Exact substring match (>= 2 kata setelah normalisasi tanda baca & spasi) -> Sah (Penuh).
   - Lapis 2: Normalisasi angka & singkatan medis umum ("3x1" <-> "tiga kali satu", "sdm" <-> "sendok makan") -> Sah (Normalisasi).
   - Lapis 3: Token overlap / SequenceMatcher >= 75% (minimal 2 kata cocok) pada giliran yang ditunjuk (`kode_giliran`) -> Sah (Fuzzy) + log_audit.
   - Fallback gagal Lapis 1–3:
     * Non-kritis (bobot < 3): skor -> 0 (`kutipan_ditolak = True`).
     * Kritis (bobot >= 3): mode `praktikum` -> status `ambigu_kritis` (rentang 0..1 + tinjau dosen);
       mode `mandiri` -> skor 0 + catatan audit.
3. Tahap 3 — Evaluasi Kesalahan Kritis (KK) & Dampak Berjenjang:
   - Jendela koreksi diri: jarak == 0 (penalti 0, tanpa eskalasi), 0 < jarak <= koreksi_maks_giliran
     (penalti 0, tampil + tinjau dosen di praktikum / peringatan belajar di mandiri),
     di luar batas / bisa_dikoreksi == False (penalti aktif + tinjau/peringatan).
   - Penalti maksimum (max) per pilar; gagal global -> penalti 100 ke semua pilar aktif.
   - `dampak_butir_terkait`: `"gugurkan"` (default, paksa 0.0) atau `"turunkan_parsial"` (`min(nilai, 0.5)`).
4. Tahap 4 — Penanganan Gangguan ASR Terlokalisasi & Ambiguitas:
   - Toleransi ASR hanya aktif jika jumlah giliran gagal ASR >= 2 ATAU proporsi > 15% dari total giliran mahasiswa.
   - Jika hanya 1 giliran gagal dan <= 15%: tandai `periksa_audio` sebagai informasi metadata tanpa otomatis
     mengeluarkan butir bernilai 0.
   - Saat toleransi ASR aktif atau butir ambigu: non-kritis -> `tidak_dapat_dinilai` (keluar pembagi);
     kritis -> rentang [0.0, 1.0] + tinjau dosen (praktikum) / peringatan belajar (mandiri).
5. Tahap 5 — Perhitungan Skor & Eskalasi Berbasis Konfigurasi:
   - Skor dasar, skor akhir pilar, dan skor konten total tanpa pembulatan antara.
   - Mode `mandiri` tidak memicu `perlu_ditinjau_dosen` (borderline/selisih non-aktif, KK & ambigu > 25%
     sebagai peringatan belajar); mode `praktikum` mengaktifkan seluruh eskalasi dosen.
"""

from __future__ import annotations

from collections import Counter
from difflib import SequenceMatcher
import re
from typing import Any

DEFAULT_MIN_VALID_TURNS = 5
DEFAULT_MIN_TOTAL_WORDS = 80
DEFAULT_ASR_MIN_FAILED_TURNS = 2
DEFAULT_ASR_MAX_FAILED_RATIO = 0.15
DEFAULT_FUZZY_TOKEN_THRESHOLD = 0.75
DEFAULT_FUZZY_MIN_MATCHED_WORDS = 2
DEFAULT_BORDERLINE_LOW = 58.0
DEFAULT_BORDERLINE_HIGH = 62.0
DEFAULT_EXTREME_DIFF_THRESHOLD = 45.0
DEFAULT_AMBIGUOUS_RATIO_THRESHOLD = 0.25

PENANDA_SESI_TERLALU_SINGKAT = "sesi_terlalu_singkat"

# Pemetaan kata bilangan Bahasa Indonesia ke angka kanonik
_ID_UNIT_NUMBERS: dict[str, int] = {
    "nol": 0,
    "kosong": 0,
    "satu": 1,
    "dua": 2,
    "tiga": 3,
    "empat": 4,
    "lima": 5,
    "enam": 6,
    "tujuh": 7,
    "delapan": 8,
    "sembilan": 9,
}

# Singkatan medis / farmasi & variasi ejaan obat umum di Indonesia
_MEDICAL_ABBREV_MAP: dict[str, str] = {
    "sdm": "sendok makan",
    "sdt": "sendok teh",
    "tab": "tablet",
    "tabl": "tablet",
    "kap": "kapsul",
    "kaps": "kapsul",
    "kapl": "kaplet",
    "syr": "sirup",
    "susp": "suspensi",
    "supp": "supositoria",
    "gtt": "tetes",
    "tts": "tetes",
    "inj": "injeksi",
    "amp": "ampul",
    "btl": "botol",
    "fl": "botol",
    "bks": "bungkus",
    "sch": "bungkus",
    "mg": "miligram",
    "ml": "mililiter",
    "mcg": "mikrogram",
    "gr": "gram",
    "kg": "kilogram",
    "dr": "dokter",
    "rs": "rumah sakit",
    "igd": "instalasi gawat darurat",
    "eso": "efek samping obat",
    "ddi": "interaksi obat",
    "oains": "nsaid",
    "prn": "bila perlu",
    "pct": "parasetamol",
    "paracetamol": "parasetamol",
    "amoxicillin": "amoksisilin",
    "captopril": "kaptopril",
    "omeprazole": "omeprazol",
    "lansoprazole": "lansoprazol",
    "cetirizine": "setirizin",
    "loratadine": "loratadin",
    "diclofenac": "diklofenak",
    "dexamethasone": "deksametason",
    "ranitidine": "ranitidin",
    "amlodipine": "amlodipin",
    "glibenclamide": "glibenklamid",
    "metronidazole": "metronidazol",
    "ciprofloxacin": "siprofloksasin",
    "azithromycin": "azitromisin",
    "chlorpheniramine": "klorfeniramin",
    "ctm": "klorfeniramin",
}


def _clamp(val: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, float(val)))


def _normalisasi_teks(teks: str) -> str:
    if not teks:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", teks.lower())).strip()


def _normalize_indonesian_numbers(tokens: list[str]) -> list[str]:
    """Konversi kata bilangan Bahasa Indonesia ke digit kanonik (mis. 'tiga' -> '3', 'lima ratus' -> '500')."""
    out: list[str] = []
    n = len(tokens)
    i = 0

    while i < n:
        tok = tokens[i]
        if tok == "sekali":
            out.extend(["1", "kali"])
            i += 1
            continue

        # Cek apakah token memulai frasa bilangan
        if tok in _ID_UNIT_NUMBERS or tok in ("sepuluh", "sebelas", "seratus", "seribu"):
            total = 0
            current = 0
            consumed = 0
            j = i
            while j < n:
                t = tokens[j]
                if t in _ID_UNIT_NUMBERS:
                    val = _ID_UNIT_NUMBERS[t]
                    if current > 0 and current < 10 and total == 0:
                        # Dua angka satuan berurutan tanpa pengali (mis. "satu dua") -> hentikan frasa
                        break
                    current += val
                    j += 1
                    consumed += 1
                elif t == "sepuluh":
                    if current > 0:
                        break
                    current += 10
                    j += 1
                    consumed += 1
                elif t == "sebelas":
                    if current > 0:
                        break
                    current += 11
                    j += 1
                    consumed += 1
                elif t == "belas":
                    if 1 <= current <= 9:
                        current += 10
                        j += 1
                        consumed += 1
                    else:
                        break
                elif t == "puluh":
                    if 1 <= current <= 9:
                        current *= 10
                        j += 1
                        consumed += 1
                    else:
                        break
                elif t == "seratus":
                    if current > 0:
                        break
                    total += 100
                    j += 1
                    consumed += 1
                elif t == "ratus":
                    if 1 <= current <= 9:
                        total += current * 100
                        current = 0
                        j += 1
                        consumed += 1
                    else:
                        break
                elif t == "seribu":
                    if current > 0:
                        break
                    total += 1000
                    j += 1
                    consumed += 1
                elif t == "ribu":
                    if current > 0:
                        total += current * 1000
                        current = 0
                        j += 1
                        consumed += 1
                    else:
                        break
                else:
                    break

            if consumed > 0:
                out.append(str(total + current))
                i = j
                continue

        out.append(tok)
        i += 1

    return out


def _normalisasi_medis_dan_angka(teks: str) -> str:
    """Lapis 2 Normalisasi: angka, pola frekuensi ('3x1' <-> 'tiga kali satu'), dan singkatan medis umum."""
    if not teks:
        return ""

    s = teks.lower()
    # Normalisasi simbol pecahan & perkalian sebelum penghapusan tanda baca
    s = s.replace("×", "x")
    s = s.replace("½", " setengah ")
    s = s.replace("¼", " seperempat ")
    s = s.replace("¾", " tiga perempat ")
    s = re.sub(r"\b1\s*/\s*2\b", " setengah ", s)
    s = re.sub(r"\b1\s*/\s*4\b", " seperempat ", s)

    # Pola dosis / frekuensi kompak: "3x1" -> "3 kali 1", "3x sehari" -> "3 kali sehari", "3 dd 1" -> "3 kali sehari 1"
    s = re.sub(r"(\d+)\s*x\s*(\d+)", r"\1 kali \2", s)
    s = re.sub(r"(\d+)\s*x\s*(sehari|hari|minggu|bulan|jam)\b", r"\1 kali \2", s)
    s = re.sub(r"\b(\d+)\s*x\b", r"\1 kali", s)
    s = re.sub(r"\b(\d+)\s*d\.?\s*d\.?\s*(\d+)\b", r"\1 kali sehari \2", s)

    # Pisahkan angka yang menempel pada satuan medis ("500mg" -> "500 mg", "5ml" -> "5 ml", "2g" -> "2 gram")
    s = re.sub(r"(\d+)\s*(mg|ml|mcg|gr|kg|iu|cc)\b", r"\1 \2", s)
    s = re.sub(r"(\d+)\s*g\b", r"\1 gram", s)

    # Normalisasi tanda baca & spasi
    s = _normalisasi_teks(s)
    if not s:
        return ""

    # Konversi kata bilangan Indonesia ke digit kanonik
    tokens = _normalize_indonesian_numbers(s.split())

    # Ekspansi singkatan medis & penyamaan ejaan umum
    expanded: list[str] = []
    for tok in tokens:
        mapped = _MEDICAL_ABBREV_MAP.get(tok)
        if mapped:
            expanded.extend(mapped.split())
        else:
            expanded.append(tok)

    return " ".join(expanded)


# =============================================================================
# TAHAP 1: GERBANG KELAYAKAN SESI ADAPTIF
# =============================================================================
def _parse_positive_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = int(value)
        return parsed if parsed >= 1 else None
    except (TypeError, ValueError):
        return None


def resolve_eligibility_config(scenario: dict[str, Any] | None) -> tuple[int, int]:
    """Ambil parameter konfigurasi gerbang kelayakan (`min_valid_turns`, `min_total_words`) dari skenario."""
    if not isinstance(scenario, dict):
        return DEFAULT_MIN_VALID_TURNS, DEFAULT_MIN_TOTAL_WORDS

    containers: list[dict[str, Any]] = [scenario]
    for key in ("konfigurasi_evaluasi", "data_klinis_khusus", "kunci_konten"):
        sub = scenario.get(key)
        if isinstance(sub, dict):
            containers.append(sub)

    min_turns: int | None = None
    min_words: int | None = None
    for container in containers:
        if min_turns is None:
            min_turns = _parse_positive_int(container.get("min_valid_turns"))
        if min_words is None:
            min_words = _parse_positive_int(container.get("min_total_words"))

    return (
        min_turns if min_turns is not None else DEFAULT_MIN_VALID_TURNS,
        min_words if min_words is not None else DEFAULT_MIN_TOTAL_WORDS,
    )


def count_valid_words(valid_student_rows: list[dict[str, Any]]) -> int:
    """Hitung total kata valid mahasiswa pada daftar giliran valid."""
    total = 0
    for row in valid_student_rows or []:
        if not isinstance(row, dict):
            continue
        teks = _normalisasi_teks(str(row.get("teks") or ""))
        if teks:
            total += len(teks.split())
    return total


def evaluate_session_eligibility(
    *,
    valid_student_rows: list[dict[str, Any]],
    mode: str = "praktikum",
    min_valid_turns: int = DEFAULT_MIN_VALID_TURNS,
    min_total_words: int = DEFAULT_MIN_TOTAL_WORDS,
) -> dict[str, Any]:
    """Tahap 1: Evaluasi kelayakan sesi adaptif berdasarkan jumlah giliran valid, total kata, dan mode."""
    jumlah_giliran = len(valid_student_rows or [])
    total_kata = count_valid_words(valid_student_rows or [])
    mode_norm = (mode or "praktikum").strip().lower()
    min_turns = max(1, int(min_valid_turns))
    min_words = max(1, int(min_total_words))

    if jumlah_giliran == 0:
        return {
            "lanjut_evaluasi": False,
            "status": "tidak_dapat_dinilai",
            "jumlah_giliran": 0,
            "total_kata": 0,
            "min_valid_turns": min_turns,
            "min_total_words": min_words,
            "penanda_sesi": [],
            "alasan": "Tidak terdapat giliran komunikasi mahasiswa yang valid (0 giliran).",
        }

    if jumlah_giliran < min_turns and total_kata < min_words:
        if mode_norm == "praktikum":
            return {
                "lanjut_evaluasi": False,
                "status": "tidak_cukup_data",
                "jumlah_giliran": jumlah_giliran,
                "total_kata": total_kata,
                "min_valid_turns": min_turns,
                "min_total_words": min_words,
                "penanda_sesi": [PENANDA_SESI_TERLALU_SINGKAT],
                "alasan": (
                    f"Jumlah giliran valid ({jumlah_giliran} < {min_turns}) dan total kata valid "
                    f"({total_kata} < {min_words}) belum memenuhi ambang kelayakan mode praktikum."
                ),
            }
        return {
            "lanjut_evaluasi": True,
            "status": "lanjut_dengan_catatan",
            "jumlah_giliran": jumlah_giliran,
            "total_kata": total_kata,
            "min_valid_turns": min_turns,
            "min_total_words": min_words,
            "penanda_sesi": [PENANDA_SESI_TERLALU_SINGKAT],
            "alasan": (
                f"Sesi mandiri di bawah ambang ({jumlah_giliran} giliran < {min_turns}, "
                f"{total_kata} kata < {min_words}); tetap dievaluasi penuh sebagai umpan balik latihan "
                f"dengan penanda '{PENANDA_SESI_TERLALU_SINGKAT}'."
            ),
        }

    if jumlah_giliran < min_turns and total_kata >= min_words:
        return {
            "lanjut_evaluasi": True,
            "status": "layak",
            "jumlah_giliran": jumlah_giliran,
            "total_kata": total_kata,
            "min_valid_turns": min_turns,
            "min_total_words": min_words,
            "penanda_sesi": [],
            "alasan": (
                f"Jumlah giliran valid ({jumlah_giliran} < {min_turns}), namun total kata valid "
                f"mencukupi ({total_kata} >= {min_words} kata); dilanjutkan ke evaluasi penuh."
            ),
        }

    return {
        "lanjut_evaluasi": True,
        "status": "layak",
        "jumlah_giliran": jumlah_giliran,
        "total_kata": total_kata,
        "min_valid_turns": min_turns,
        "min_total_words": min_words,
        "penanda_sesi": [],
        "alasan": f"Memenuhi ambang kelayakan sesi ({jumlah_giliran} >= {min_turns} giliran, {total_kata} kata).",
    }


# =============================================================================
# TAHAP 2: VALIDASI KUTIPAN BERTINGKAT (LAYERED ANTI-HALLUCINATION)
# =============================================================================
def _row_meta(row: dict[str, Any], fallback_idx: int) -> tuple[str, int, int]:
    num = int(row.get("nomor_giliran_pembicara") or fallback_idx)
    kode = str(row.get("kode_giliran") or f"MHS-{num:02d}").strip()
    waktu = int(row.get("waktu_mulai_detik") or 0)
    return kode, num, waktu


def _resolve_target_row(
    student_rows: list[dict[str, Any]],
    kode_giliran: str | None = None,
    nomor_giliran: int | None = None,
) -> tuple[dict[str, Any] | None, int | None]:
    kode_clean = str(kode_giliran or "").strip().upper()
    if kode_clean:
        for idx, row in enumerate(student_rows, start=1):
            r_kode, _, _ = _row_meta(row, idx)
            if r_kode.upper() == kode_clean:
                return row, idx
        # Coba cocokkan angka giliran jika format kode berbeda minor (mis. "MHS-3" vs "MHS-03")
        m = re.search(r"(\d+)$", kode_clean)
        if m:
            target_num = int(m.group(1))
            for idx, row in enumerate(student_rows, start=1):
                _, r_num, _ = _row_meta(row, idx)
                if r_num == target_num:
                    return row, idx
        return None, None

    if isinstance(nomor_giliran, int):
        for idx, row in enumerate(student_rows, start=1):
            _, r_num, _ = _row_meta(row, idx)
            if r_num == nomor_giliran:
                return row, idx
    return None, None


def _fuzzy_token_similarity(
    q_tokens: list[str],
    h_tokens: list[str],
) -> tuple[float, int]:
    """Hitung kemiripan token terbaik (multiset + toleransi typo SequenceMatcher) pada jendela lokal."""
    if not q_tokens or not h_tokens:
        return 0.0, 0

    q_len = len(q_tokens)
    h_len = len(h_tokens)
    q_joined = " ".join(q_tokens)

    def _score_window(w_tokens: list[str]) -> tuple[float, int]:
        remaining = Counter(w_tokens)
        matched = 0
        unmatched_q: list[str] = []

        for qw in q_tokens:
            if remaining.get(qw, 0) > 0:
                remaining[qw] -= 1
                matched += 1
            else:
                unmatched_q.append(qw)

        if unmatched_q:
            avail_tokens = [tok for tok, cnt in remaining.items() if cnt > 0]
            for qw in unmatched_q:
                if len(qw) < 4:
                    continue
                best_tok = None
                best_ratio = 0.0
                for tok in avail_tokens:
                    if remaining.get(tok, 0) <= 0:
                        continue
                    ratio = SequenceMatcher(None, qw, tok).ratio()
                    if ratio >= 0.80 and ratio > best_ratio:
                        best_ratio = ratio
                        best_tok = tok
                if best_tok is not None:
                    remaining[best_tok] -= 1
                    matched += 1

        token_ratio = matched / q_len
        seq_ratio = SequenceMatcher(None, q_joined, " ".join(w_tokens)).ratio()
        # Jika minimal 2 kata cocok, gunakan kemiripan terbaik antara rasio token & SequenceMatcher
        combined_ratio = max(token_ratio, seq_ratio) if matched >= DEFAULT_FUZZY_MIN_MATCHED_WORDS else token_ratio
        return combined_ratio, matched

    if h_len <= q_len + 3:
        return _score_window(h_tokens)

    best_score = 0.0
    best_matched = 0
    window_sizes = sorted({max(2, q_len - 1), q_len, min(h_len, q_len + 3)})
    for win_size in window_sizes:
        for start in range(0, h_len - win_size + 1):
            score, matched = _score_window(h_tokens[start : start + win_size])
            if (score > best_score) or (score == best_score and matched > best_matched):
                best_score = score
                best_matched = matched
            if best_score >= 1.0 and best_matched >= q_len:
                return best_score, best_matched

    return best_score, best_matched


def verify_clinical_quote_layered(
    kutipan: str,
    valid_student_rows: list[dict[str, Any]],
    *,
    kode_giliran: str | None = None,
    nomor_giliran: int | None = None,
) -> dict[str, Any]:
    """Validasi kutipan bertingkat 3 lapis (Anti-Hallucination adaptif).

    Lapis 1: Exact substring match (>= 2 kata, normalisasi tanda baca & spasi) -> Sah (Penuh).
    Lapis 2: Normalisasi angka & singkatan medis umum -> Sah (Normalisasi).
    Lapis 3: Token overlap / SequenceMatcher >= 75% (minimal 2 kata cocok) pada giliran ditunjuk -> Sah (Fuzzy).
    """
    rejected_base: dict[str, Any] = {
        "sah": False,
        "lapis": None,
        "status": "ditolak",
        "label": "Ditolak",
        "kode_giliran": kode_giliran,
        "nomor_giliran": nomor_giliran,
        "waktu_detik": None,
        "kemiripan": 0.0,
        "kata_cocok": 0,
    }

    if not kutipan or not valid_student_rows:
        return rejected_base

    target_row, target_idx = _resolve_target_row(
        valid_student_rows,
        kode_giliran=kode_giliran,
        nomor_giliran=nomor_giliran,
    )

    # Susun urutan pemeriksaan (prioritaskan giliran yang ditunjuk bila ada)
    ordered_rows: list[tuple[int, dict[str, Any]]] = []
    if target_row is not None and target_idx is not None:
        ordered_rows.append((target_idx, target_row))
    for idx, row in enumerate(valid_student_rows, start=1):
        if target_idx is not None and idx == target_idx:
            continue
        ordered_rows.append((idx, row))

    # --- LAPIS 1: Exact substring match (normalisasi tanda baca & spasi) ---
    needle_l1 = _normalisasi_teks(kutipan)
    l1_words = needle_l1.split()
    if len(l1_words) >= 2:
        row_norms_l1: list[str] = []
        for idx, row in ordered_rows:
            haystack_l1 = _normalisasi_teks(str(row.get("teks") or ""))
            row_norms_l1.append(haystack_l1)
            if needle_l1 in haystack_l1:
                r_kode, r_num, r_sec = _row_meta(row, idx)
                return {
                    "sah": True,
                    "lapis": 1,
                    "status": "sah_penuh",
                    "label": "Sah (Penuh)",
                    "kode_giliran": r_kode,
                    "nomor_giliran": r_num,
                    "waktu_detik": r_sec,
                    "kemiripan": 1.0,
                    "kata_cocok": len(l1_words),
                }
        # Cek lintas giliran berurutan jika kutipan menggabungkan dua giliran berturut-turut
        gabungan_l1 = " ".join(_normalisasi_teks(str(r.get("teks") or "")) for r in valid_student_rows)
        if needle_l1 in gabungan_l1:
            r_kode, r_num, r_sec = (
                _row_meta(target_row, target_idx)
                if target_row is not None and target_idx is not None
                else (kode_giliran, nomor_giliran, None)
            )
            return {
                "sah": True,
                "lapis": 1,
                "status": "sah_penuh",
                "label": "Sah (Penuh)",
                "kode_giliran": r_kode,
                "nomor_giliran": r_num,
                "waktu_detik": r_sec,
                "kemiripan": 1.0,
                "kata_cocok": len(l1_words),
            }

    # --- LAPIS 2: Normalisasi angka & singkatan medis umum ---
    needle_l2 = _normalisasi_medis_dan_angka(kutipan)
    l2_words = needle_l2.split()
    if len(l2_words) >= 2:
        for idx, row in ordered_rows:
            haystack_l2 = _normalisasi_medis_dan_angka(str(row.get("teks") or ""))
            if needle_l2 in haystack_l2:
                r_kode, r_num, r_sec = _row_meta(row, idx)
                return {
                    "sah": True,
                    "lapis": 2,
                    "status": "sah_normalisasi",
                    "label": "Sah (Normalisasi)",
                    "kode_giliran": r_kode,
                    "nomor_giliran": r_num,
                    "waktu_detik": r_sec,
                    "kemiripan": 1.0,
                    "kata_cocok": len(l2_words),
                }
        gabungan_l2 = " ".join(
            _normalisasi_medis_dan_angka(str(r.get("teks") or "")) for r in valid_student_rows
        )
        if needle_l2 in gabungan_l2:
            r_kode, r_num, r_sec = (
                _row_meta(target_row, target_idx)
                if target_row is not None and target_idx is not None
                else (kode_giliran, nomor_giliran, None)
            )
            return {
                "sah": True,
                "lapis": 2,
                "status": "sah_normalisasi",
                "label": "Sah (Normalisasi)",
                "kode_giliran": r_kode,
                "nomor_giliran": r_num,
                "waktu_detik": r_sec,
                "kemiripan": 1.0,
                "kata_cocok": len(l2_words),
            }

    # --- LAPIS 3: Token overlap / SequenceMatcher pada giliran yang ditunjuk (kode_giliran) ---
    if target_row is not None and target_idx is not None and len(l2_words) >= 2:
        target_norm = _normalisasi_medis_dan_angka(str(target_row.get("teks") or ""))
        h_words = target_norm.split()
        if len(h_words) >= 2:
            sim_ratio, matched_words = _fuzzy_token_similarity(l2_words, h_words)
            if matched_words >= DEFAULT_FUZZY_MIN_MATCHED_WORDS and sim_ratio >= DEFAULT_FUZZY_TOKEN_THRESHOLD:
                r_kode, r_num, r_sec = _row_meta(target_row, target_idx)
                return {
                    "sah": True,
                    "lapis": 3,
                    "status": "sah_fuzzy",
                    "label": "Sah (Fuzzy)",
                    "kode_giliran": r_kode,
                    "nomor_giliran": r_num,
                    "waktu_detik": r_sec,
                    "kemiripan": round(sim_ratio, 4),
                    "kata_cocok": matched_words,
                }
            rejected_base["kemiripan"] = round(sim_ratio, 4)
            rejected_base["kata_cocok"] = matched_words

    return rejected_base


def _find_turn_for_quote(
    kutipan: str,
    student_rows: list[dict[str, Any]],
    *,
    kode_giliran: str | None = None,
    nomor_giliran: int | None = None,
) -> tuple[str | None, int | None, int | None]:
    verif = verify_clinical_quote_layered(
        kutipan,
        student_rows,
        kode_giliran=kode_giliran,
        nomor_giliran=nomor_giliran,
    )
    if verif["sah"]:
        return verif["kode_giliran"], verif["nomor_giliran"], verif["waktu_detik"]
    return None, None, None


def normalize_pillar(raw_category: str) -> str:
    low = (raw_category or "").strip().lower()
    if "global" in low or "seluruh" in low:
        return "global"
    if "ddi" in low or "interaksi" in low or "keamanan" in low:
        return "ddi"
    if "kelengkapan" in low or "edukasi" in low or "informasi" in low or "konseling" in low:
        return "kelengkapan"
    return "prosedur"


def clinical_level(score: int | float | None) -> str:
    """Konversi skor konten klinis (0–100) ke 3 level sesuai Bagian 2.9 Rubrik."""
    if score is None:
        return "Tidak dapat dinilai"
    val = int(round(float(score)))
    if val >= 80:
        return "Baik"
    if val >= 60:
        return "Cukup"
    return "Perlu perbaikan"


# =============================================================================
# TAHAP 2, 3, 4, & 5: EVALUASI DETERMINISTIK KONTEN KLINIS & KESALAHAN KRITIS
# =============================================================================
def evaluate_clinical_and_critical_errors(
    *,
    butir_aktif: dict[str, dict[str, Any]],
    kesalahan_kritis_rules: dict[str, dict[str, Any]],
    raw_butir: dict[str, Any] | None,
    raw_kk: dict[str, Any] | None,
    valid_student_rows: list[dict[str, Any]],
    all_student_rows: list[dict[str, Any]] | None = None,
    memuat_ddi: bool = False,
    jenis_skenario: str = "swamedikasi",
    mode: str = "praktikum",
) -> dict[str, Any]:
    """Jalankan evaluasi deterministik Kesalahan Kritis + Konten Klinis Adaptif (Tahap 2–5)."""
    raw_butir = raw_butir if isinstance(raw_butir, dict) else {}
    raw_kk = raw_kk if isinstance(raw_kk, dict) else {}
    mode_norm = (mode or "praktikum").strip().lower()
    is_praktikum = mode_norm == "praktikum"

    urutan_giliran_mhs = [
        int(r.get("nomor_giliran_pembicara") or idx)
        for idx, r in enumerate(valid_student_rows, start=1)
    ]

    # Tahap 4: Evaluasi proporsi gangguan ASR terlokalisasi
    all_rows = all_student_rows if all_student_rows is not None else valid_student_rows
    total_student_turns_all = len(all_rows)
    asr_failed_count = sum(1 for r in all_rows if r.get("status_asr_valid") is False)
    asr_failed_ratio = (
        asr_failed_count / total_student_turns_all if total_student_turns_all > 0 else 0.0
    )
    has_any_asr_failure = asr_failed_count > 0
    asr_tolerance_active = (
        asr_failed_count >= DEFAULT_ASR_MIN_FAILED_TURNS
        or asr_failed_ratio > DEFAULT_ASR_MAX_FAILED_RATIO
    )

    info_asr = {
        "jumlah_gagal_asr": asr_failed_count,
        "total_giliran_mahasiswa": total_student_turns_all,
        "proporsi_gagal_asr": round(asr_failed_ratio, 4),
        "toleransi_asr_aktif": asr_tolerance_active,
    }

    log_audit: list[str] = []
    alasan_tinjau_dosen: list[str] = []
    peringatan_belajar: list[str] = []
    penanda_sesi: list[str] = []

    if has_any_asr_failure:
        penanda_sesi.append("periksa_audio")
        if asr_tolerance_active:
            log_audit.append(
                f"[ASR] Toleransi ASR AKTIF ({asr_failed_count}/{total_student_turns_all} giliran gagal = "
                f"{asr_failed_ratio:.1%}); butir bernilai 0 non-kritis dikeluarkan & kritis menjadi rentang 0..1."
            )
        else:
            log_audit.append(
                f"[ASR] Gangguan audio terlokalisasi ({asr_failed_count}/{total_student_turns_all} giliran gagal = "
                f"{asr_failed_ratio:.1%} <= 15%); ditandai 'periksa_audio' di metadata tanpa otomatis "
                f"mengeluarkan butir bernilai 0."
            )

    def _record_escalation_or_warning(message: str) -> None:
        if is_praktikum:
            alasan_tinjau_dosen.append(message)
        else:
            peringatan_belajar.append(message)

    # =========================================================================
    # TAHAP 3: KESALAHAN KRITIS, JENDELA KOREKSI, & DAMPAK BERJENJANG
    # =========================================================================
    penalti_pilar: dict[str, float] = {"prosedur": 0.0, "ddi": 0.0, "kelengkapan": 0.0}
    ada_gagal_global = False
    dampak_butir_karena_kk: dict[str, str] = {}  # item_id -> "gugurkan" | "turunkan_parsial"
    kk_items_detail: list[dict[str, Any]] = []

    def _to_int_or_none(raw_val: Any) -> int | None:
        if isinstance(raw_val, bool) or raw_val is None:
            return None
        if isinstance(raw_val, int):
            return raw_val
        try:
            return int(str(raw_val).strip())
        except (TypeError, ValueError):
            return None

    for kk_id, aturan in kesalahan_kritis_rules.items():
        data_kk = raw_kk.get(kk_id) if isinstance(raw_kk.get(kk_id), dict) else {}
        if not data_kk.get("terjadi"):
            continue

        terkena_penalti = True
        perlu_tinjau_kk = True
        bisa_dikoreksi = bool(aturan.get("bisa_dikoreksi", True))
        raw_maks = aturan.get("koreksi_maks_giliran")
        maks_jarak = 2 if raw_maks is None else max(0, int(raw_maks))
        raw_dampak = str(aturan.get("dampak_butir_terkait") or "gugurkan").strip().lower()
        dampak_butir = "turunkan_parsial" if raw_dampak == "turunkan_parsial" else "gugurkan"

        kutipan_kk = str(data_kk.get("kutipan") or "").strip()
        kode_gil_terjadi = data_kk.get("kode_giliran_terjadi")
        num_gil_terjadi = _to_int_or_none(data_kk.get("nomor_giliran_terjadi"))
        waktu_terjadi = None

        found_kode, found_num, found_sec = _find_turn_for_quote(
            kutipan_kk,
            valid_student_rows,
            kode_giliran=kode_gil_terjadi,
            nomor_giliran=num_gil_terjadi,
        )
        # Verifikasi kutipan KK (berlaku di Praktikum maupun Mandiri): bila AI mengklaim kutipan ucapan
        # namun kutipan itu tidak ada di transkrip mahasiswa (lapis 1–3), tolak temuan halusinasi.
        if kutipan_kk and not found_kode:
            layered_kk = verify_clinical_quote_layered(
                kutipan_kk,
                valid_student_rows,
                kode_giliran=kode_gil_terjadi,
                nomor_giliran=num_gil_terjadi,
            )
            if layered_kk.get("sah"):
                found_kode = layered_kk.get("kode_giliran")
                found_num = _to_int_or_none(layered_kk.get("nomor_giliran")) or num_gil_terjadi
                found_sec = layered_kk.get("waktu_detik")
            else:
                log_audit.append(
                    f"[KK-ANTI-HALUSINASI] Klaim {kk_id} ({aturan.get('judul')}) ditolak karena kutipan "
                    f"'{kutipan_kk[:80]}' tidak ditemukan di transkrip mahasiswa (mode {mode_norm})."
                )
                continue

        if found_kode:
            kode_gil_terjadi = found_kode
            num_gil_terjadi = found_num
            waktu_terjadi = found_sec

        status_koreksi = "Tidak dikoreksi"
        catatan_algoritma = ""
        dikoreksi_sah = False

        if bisa_dikoreksi and data_kk.get("dikoreksi"):
            num_gil_koreksi = _to_int_or_none(data_kk.get("nomor_giliran_koreksi"))
            jarak: int | None = None
            if (
                isinstance(num_gil_terjadi, int)
                and isinstance(num_gil_koreksi, int)
                and num_gil_terjadi in urutan_giliran_mhs
                and num_gil_koreksi in urutan_giliran_mhs
            ):
                jarak = urutan_giliran_mhs.index(num_gil_koreksi) - urutan_giliran_mhs.index(num_gil_terjadi)
            elif isinstance(num_gil_terjadi, int) and isinstance(num_gil_koreksi, int):
                jarak = num_gil_koreksi - num_gil_terjadi

            if jarak is not None and jarak == 0:
                # Koreksi pada giliran yang sama -> penalti 0, tidak memicu tinjauan dosen
                terkena_penalti = False
                dikoreksi_sah = True
                perlu_tinjau_kk = False
                status_koreksi = "Koreksi di Giliran yang Sama"
                catatan_algoritma = (
                    "Tidak ada pengurangan nilai karena Anda langsung meralat penjelasan pada giliran yang sama."
                )
            elif jarak is not None and 0 < jarak <= maks_jarak:
                # Koreksi setelah pasien menanggapi dalam batas <= koreksi_maks_giliran (T-06)
                terkena_penalti = False
                dikoreksi_sah = True
                perlu_tinjau_kk = True
                status_koreksi = f"Berhasil Diralat (≤ {maks_jarak} Giliran)"
                catatan_algoritma = (
                    "Tidak ada pengurangan nilai karena Anda sempat meralat penjelasan, "
                    "namun kesalahan awal tetap dicatat dan "
                    + (
                        "akan diperiksa oleh dosen."
                        if is_praktikum
                        else "menjadi catatan bahan belajar."
                    )
                )
            elif jarak is not None and jarak > maks_jarak:
                status_koreksi = "Ralat dilakukan terlalu lambat"
            else:
                status_koreksi = "Perbaikan belum terdeteksi di percakapan"
        elif not bisa_dikoreksi:
            status_koreksi = "Kesalahan penting yang langsung dikenai pengurangan nilai"

        pilar_target = normalize_pillar(str(aturan.get("kategori") or "Prosedur"))
        raw_penalti = aturan.get("penalti")
        nilai_penalti_aturan = 25.0 if raw_penalti is None else _clamp(float(raw_penalti), 0.0, 100.0)
        penalti_diterapkan = nilai_penalti_aturan if terkena_penalti else 0.0
        butir_terkait_ids = [str(b_id) for b_id in (aturan.get("butir_terkait") or []) if str(b_id).strip()]

        if terkena_penalti:
            if aturan.get("gagal") or pilar_target == "global":
                ada_gagal_global = True
                penalti_pilar["prosedur"] = max(penalti_pilar["prosedur"], 100.0)
                penalti_pilar["kelengkapan"] = max(penalti_pilar["kelengkapan"], 100.0)
                if memuat_ddi:
                    penalti_pilar["ddi"] = max(penalti_pilar["ddi"], 100.0)
            else:
                # Tetap mengambil SATU penalti terbesar (max) per pilar (T-09)
                penalti_pilar[pilar_target] = max(penalti_pilar[pilar_target], penalti_diterapkan)

            # Dampak berjenjang ke butir_terkait ("gugurkan" lebih kuat daripada "turunkan_parsial")
            for b_id in butir_terkait_ids:
                if dampak_butir == "gugurkan":
                    dampak_butir_karena_kk[b_id] = "gugurkan"
                elif dampak_butir_karena_kk.get(b_id) != "gugurkan":
                    dampak_butir_karena_kk[b_id] = "turunkan_parsial"

        if perlu_tinjau_kk:
            _record_escalation_or_warning(
                f"Terdapat catatan kesalahan kritis ({aturan.get('judul')}) yang "
                + ("perlu diperiksa dosen." if is_praktikum else "perlu diperhatikan sebagai bahan evaluasi mandiri.")
            )

        log_audit.append(
            f"[KK] {kk_id} ({aturan.get('judul')}) | Pilar={pilar_target} | "
            f"Status={status_koreksi} | Penalti=-{penalti_diterapkan} | Dampak={dampak_butir}"
        )

        kk_items_detail.append({
            "id": kk_id,
            "judul": aturan.get("judul", kk_id),
            "deskripsi": str(data_kk.get("alasan") or aturan.get("deskripsi") or ""),
            "kategori": aturan.get("kategori", "Prosedur"),
            "pilar": pilar_target,
            "kutipan": kutipan_kk,
            "kode_giliran_terjadi": kode_gil_terjadi,
            "nomor_giliran_terjadi": num_gil_terjadi,
            "waktu_detik": waktu_terjadi,
            "dikoreksi": dikoreksi_sah,
            "kode_giliran_koreksi": data_kk.get("kode_giliran_koreksi"),
            "status_koreksi": status_koreksi,
            "bisa_dikoreksi": bisa_dikoreksi,
            "koreksi_maks_giliran": maks_jarak,
            "dampak_butir_terkait": dampak_butir,
            "butir_terkait": butir_terkait_ids,
            "penalti_diterapkan": round(penalti_diterapkan, 2),
            "catatan_algoritma": catatan_algoritma,
        })

    # =========================================================================
    # TAHAP 2, 4, & 5: KONTEN KLINIS PER BUTIR & KATEGORI
    # =========================================================================
    pilar_bobot: dict[str, float] = {"prosedur": 0.0, "ddi": 0.0, "kelengkapan": 0.0}
    pilar_poin_nom: dict[str, float] = {"prosedur": 0.0, "ddi": 0.0, "kelengkapan": 0.0}
    pilar_poin_min: dict[str, float] = {"prosedur": 0.0, "ddi": 0.0, "kelengkapan": 0.0}
    pilar_poin_max: dict[str, float] = {"prosedur": 0.0, "ddi": 0.0, "kelengkapan": 0.0}
    pilar_total_butir: dict[str, int] = {"prosedur": 0, "ddi": 0, "kelengkapan": 0}
    pilar_terpenuhi: dict[str, int] = {"prosedur": 0, "ddi": 0, "kelengkapan": 0}

    detail_butir_list: list[dict[str, Any]] = []
    missing_clinical_items: list[str] = []
    total_active_items = 0
    ambiguous_items = 0
    has_range_uncertainty = False

    for item_id, detail in butir_aktif.items():
        data_b = raw_butir.get(item_id) if isinstance(raw_butir.get(item_id), dict) else {}
        pilar = normalize_pillar(str(detail.get("kategori") or "Prosedur"))
        if pilar == "global":
            pilar = "prosedur"
        bobot = float(detail.get("bobot") or 1.0)
        is_critical_item = bobot >= 3.0
        berlaku = bool(data_b.get("berlaku", True))

        if not berlaku:
            detail_butir_list.append({
                "kode": item_id,
                "parameter": detail["nama_butir"],
                "kategori": detail["kategori"],
                "pilar": pilar,
                "bobot": bobot,
                "berlaku": False,
                "status": "diabaikan",
                "skor": None,
                "ambigu": False,
                "kutipan": "",
                "kutipan_ditolak": False,
                "status_validasi_kutipan": "tidak_diperlukan",
                "kode_giliran": None,
                "waktu_detik": None,
                "alasan": str(data_b.get("alasan") or "Poin ini tidak berlaku pada alur kasus ini."),
            })
            log_audit.append(f"[KONTEN] {item_id} tidak berlaku kondisional (dikeluarkan dari pembagi).")
            continue

        raw_skor = float(data_b.get("skor", 0.0))
        nilai = 1.0 if raw_skor >= 0.75 else (0.5 if raw_skor >= 0.25 else 0.0)
        ambigu = bool(data_b.get("ambigu", False))
        kutipan = str(data_b.get("kutipan") or "").strip()
        kode_gil = data_b.get("kode_giliran")
        num_gil = data_b.get("nomor_giliran") if isinstance(data_b.get("nomor_giliran"), int) else None
        waktu_detik = None
        kutipan_ditolak = False
        status_validasi_kutipan = "tidak_diperlukan"
        alasan = str(data_b.get("alasan") or "").strip()

        # Terapkan dampak berjenjang KK terhadap butir_terkait
        dampak_kk_item = dampak_butir_karena_kk.get(item_id)
        gugur_kk = dampak_kk_item == "gugurkan"
        if gugur_kk and nilai > 0:
            nilai = 0.0
            alasan = "Poin ini tidak mendapatkan nilai karena terdapat kesalahan kritis terkait yang belum diralat."
            log_audit.append(f"[KONTEN] {item_id} digugurkan menjadi 0.0 akibat kesalahan kritis.")
        elif dampak_kk_item == "turunkan_parsial" and nilai > 0.5:
            nilai = 0.5
            catatan_parsial = "Nilai poin ini hanya dihitung sebagian karena ada kesalahan kritis terkait."
            alasan = f"{alasan} {catatan_parsial}".strip() if alasan else catatan_parsial
            log_audit.append(f"[KONTEN] {item_id} dibatasi menjadi 0.5 (turunkan_parsial) akibat kesalahan kritis.")

        # Tahap 2: Validasi Kutipan Bertingkat (Lapis 1 -> Lapis 2 -> Lapis 3)
        if nilai > 0:
            verif = verify_clinical_quote_layered(
                kutipan,
                valid_student_rows,
                kode_giliran=kode_gil,
                nomor_giliran=num_gil,
            )
            if verif["sah"]:
                status_validasi_kutipan = verif["status"]
                if verif["kode_giliran"]:
                    kode_gil = verif["kode_giliran"]
                if verif["waktu_detik"] is not None:
                    waktu_detik = verif["waktu_detik"]
                if verif["lapis"] == 2:
                    log_audit.append(
                        f"[VALIDASI-KUTIPAN-L2] Kutipan pada {item_id} lolos Lapis 2 (normalisasi angka/medis) "
                        f"pada {kode_gil or '-'}."
                    )
                elif verif["lapis"] == 3:
                    log_audit.append(
                        f"[VALIDASI-KUTIPAN-FUZZY] Kutipan pada {item_id} lolos Lapis 3 "
                        f"(kemiripan={verif['kemiripan']:.0%}, kata_cocok={verif['kata_cocok']}, "
                        f"giliran={kode_gil or '-'})."
                    )
            else:
                kutipan_ditolak = True
                status_validasi_kutipan = "ditolak"

                # Fallback Aman: Butir Kritis (bobot >= 3) pada mode praktikum -> ambigu_kritis (rentang 0..1)
                if is_critical_item and is_praktikum:
                    has_range_uncertainty = True
                    ambiguous_items += 1
                    total_active_items += 1
                    pilar_total_butir[pilar] += 1
                    pilar_bobot[pilar] += bobot
                    pilar_poin_nom[pilar] += 0.0
                    pilar_poin_min[pilar] += 0.0
                    pilar_poin_max[pilar] += 1.0 * bobot
                    alasan_tinjau_dosen.append(
                        f"Poin penting ({detail['nama_butir']}) perlu diperiksa langsung oleh dosen "
                        f"karena sistem belum bisa memastikan buktinya di percakapan."
                    )
                    detail_butir_list.append({
                        "kode": item_id,
                        "parameter": detail["nama_butir"],
                        "kategori": detail["kategori"],
                        "pilar": pilar,
                        "bobot": bobot,
                        "berlaku": True,
                        "status": "ambigu_kritis",
                        "skor": None,
                        "rentang_skor": [0.0, 1.0],
                        "ambigu": True,
                        "kutipan": kutipan,
                        "kutipan_ditolak": True,
                        "status_validasi_kutipan": "ditolak",
                        "kode_giliran": kode_gil,
                        "waktu_detik": waktu_detik,
                        "alasan": (
                            "Sistem belum dapat memastikan bagian percakapan yang menunjukkan poin ini, "
                            "sehingga perlu diperiksa langsung oleh dosen."
                        ),
                    })
                    log_audit.append(
                        f"[ANTI-HALUSINASI-KRITIS] Kutipan '{kutipan}' pada {item_id} (bobot {bobot:g}) "
                        f"gagal Lapis 1–3 pada mode praktikum -> status ambigu_kritis (rentang 0..1) & tinjau dosen."
                    )
                    continue

                # Non-kritis (semua mode) atau kritis pada mode mandiri -> skor 0
                nilai = 0.0
                if is_critical_item:
                    alasan = (
                        "Poin ini belum ditemukan secara jelas pada percakapan Anda."
                    )
                    log_audit.append(
                        f"[ANTI-HALUSINASI] Kutipan '{kutipan}' pada butir kritis {item_id} tidak terverifikasi "
                        f"(mode {mode_norm}); skor -> 0."
                    )
                else:
                    alasan = (
                        "Poin ini belum ditemukan secara jelas pada percakapan Anda."
                    )
                    log_audit.append(
                        f"[ANTI-HALUSINASI] Kutipan '{kutipan}' pada {item_id} ditolak (Lapis 1–3); skor -> 0."
                    )

        # Tahap 4 (1): Gangguan ASR (HANYA aktif jika gagal ASR >= 2 ATAU proporsi > 15%)
        if nilai == 0.0 and not kutipan_ditolak and not gugur_kk and asr_tolerance_active:
            if not is_critical_item:
                detail_butir_list.append({
                    "kode": item_id,
                    "parameter": detail["nama_butir"],
                    "kategori": detail["kategori"],
                    "pilar": pilar,
                    "bobot": bobot,
                    "berlaku": True,
                    "status": "tidak_dapat_dinilai",
                    "skor": None,
                    "ambigu": False,
                    "kutipan": "",
                    "kutipan_ditolak": False,
                    "status_validasi_kutipan": "tidak_diperlukan",
                    "kode_giliran": None,
                    "waktu_detik": None,
                    "alasan": (
                        "Poin ini belum dapat dinilai karena beberapa rekaman suara kurang jelas tertangkap sistem."
                    ),
                })
                log_audit.append(
                    f"[KONTEN-ASR] {item_id} (non-kritis) dikeluarkan dari pembagi karena toleransi ASR aktif."
                )
                continue
            else:
                has_range_uncertainty = True
                total_active_items += 1
                pilar_total_butir[pilar] += 1
                pilar_bobot[pilar] += bobot
                pilar_poin_nom[pilar] += 0.0
                pilar_poin_min[pilar] += 0.0
                pilar_poin_max[pilar] += 1.0 * bobot
                _record_escalation_or_warning(
                    f"Poin penting ({detail['nama_butir']}) "
                    + (
                        "perlu diperiksa dosen karena sebagian suara kurang jelas terekam."
                        if is_praktikum
                        else "belum dapat dipastikan karena sebagian suara kurang jelas terekam."
                    )
                )
                detail_butir_list.append({
                    "kode": item_id,
                    "parameter": detail["nama_butir"],
                    "kategori": detail["kategori"],
                    "pilar": pilar,
                    "bobot": bobot,
                    "berlaku": True,
                    "status": "rentang_asr",
                    "skor": None,
                    "rentang_skor": [0.0, 1.0],
                    "ambigu": False,
                    "kutipan": "",
                    "kutipan_ditolak": False,
                    "status_validasi_kutipan": "tidak_diperlukan",
                    "kode_giliran": None,
                    "waktu_detik": None,
                    "alasan": (
                        "Sebagian rekaman suara kurang jelas sehingga poin penting ini perlu diperiksa langsung oleh dosen."
                        if is_praktikum
                        else "Sebagian rekaman suara kurang jelas sehingga poin penting ini belum dapat dipastikan penuh."
                    ),
                })
                log_audit.append(
                    f"[KONTEN-ASR] {item_id} (kritis) dihitung sebagai rentang 0..1"
                    + (" dan memicu tinjauan dosen." if is_praktikum else " (peringatan belajar).")
                )
                continue

        # Tahap 4 (2): Butir ambigu (T-10)
        if ambigu and not gugur_kk and not kutipan_ditolak:
            ambiguous_items += 1
            if not is_critical_item:
                total_active_items += 1
                detail_butir_list.append({
                    "kode": item_id,
                    "parameter": detail["nama_butir"],
                    "kategori": detail["kategori"],
                    "pilar": pilar,
                    "bobot": bobot,
                    "berlaku": True,
                    "status": "tidak_dapat_dinilai",
                    "skor": None,
                    "ambigu": True,
                    "kutipan": kutipan,
                    "kutipan_ditolak": False,
                    "status_validasi_kutipan": status_validasi_kutipan,
                    "kode_giliran": kode_gil,
                    "waktu_detik": waktu_detik,
                    "alasan": alasan or "Penjelasan pada poin ini masih kurang jelas sehingga tidak dimasukkan ke perhitungan nilai.",
                })
                log_audit.append(f"[KONTEN-AMBIGU] {item_id} (non-kritis) ambigu -> dikeluarkan dari pembagi.")
                continue
            else:
                has_range_uncertainty = True
                total_active_items += 1
                pilar_total_butir[pilar] += 1
                pilar_bobot[pilar] += bobot
                pilar_poin_nom[pilar] += nilai * bobot
                pilar_poin_min[pilar] += 0.0
                pilar_poin_max[pilar] += 1.0 * bobot
                _record_escalation_or_warning(
                    f"Poin penting ({detail['nama_butir']}) "
                    + (
                        "perlu diperiksa dosen karena penyampaiannya masih kurang jelas."
                        if is_praktikum
                        else "perlu diperjelas kembali pada latihan berikutnya."
                    )
                )
                detail_butir_list.append({
                    "kode": item_id,
                    "parameter": detail["nama_butir"],
                    "kategori": detail["kategori"],
                    "pilar": pilar,
                    "bobot": bobot,
                    "berlaku": True,
                    "status": "ambigu_kritis",
                    "skor": nilai,
                    "rentang_skor": [0.0, 1.0],
                    "ambigu": True,
                    "kutipan": kutipan,
                    "kutipan_ditolak": False,
                    "status_validasi_kutipan": status_validasi_kutipan,
                    "kode_giliran": kode_gil,
                    "waktu_detik": waktu_detik,
                    "alasan": alasan
                    or (
                        "Penyampaian poin ini masih kurang jelas sehingga perlu diperiksa langsung oleh dosen."
                        if is_praktikum
                        else "Penyampaian poin ini masih kurang jelas sehingga menjadi catatan perbaikan mandiri."
                    ),
                })
                log_audit.append(
                    f"[KONTEN-AMBIGU] {item_id} (kritis) ambigu -> rentang 0..1"
                    + (" & memicu tinjauan dosen." if is_praktikum else " (peringatan belajar).")
                )
                continue

        # 3) Butir normal
        total_active_items += 1
        pilar_total_butir[pilar] += 1

        if nilai >= 1.0:
            status_butir = "terpenuhi"
            pilar_terpenuhi[pilar] += 1
        elif nilai >= 0.5:
            status_butir = "parsial"
            missing_clinical_items.append(detail["nama_butir"])
        elif kutipan_ditolak:
            status_butir = "ditolak"
            missing_clinical_items.append(detail["nama_butir"])
        else:
            status_butir = "terlewat"
            missing_clinical_items.append(detail["nama_butir"])

        pilar_bobot[pilar] += bobot
        pilar_poin_nom[pilar] += nilai * bobot
        pilar_poin_min[pilar] += nilai * bobot
        pilar_poin_max[pilar] += nilai * bobot

        detail_butir_list.append({
            "kode": item_id,
            "parameter": detail["nama_butir"],
            "kategori": detail["kategori"],
            "pilar": pilar,
            "bobot": bobot,
            "berlaku": True,
            "status": status_butir,
            "skor": nilai,
            "ambigu": False,
            "kutipan": kutipan,
            "kutipan_ditolak": kutipan_ditolak,
            "status_validasi_kutipan": status_validasi_kutipan,
            "kode_giliran": kode_gil,
            "waktu_detik": waktu_detik,
            "alasan": alasan,
        })

    # =========================================================================
    # TAHAP 5: SKOR PER PILAR & SKOR KONTEN TOTAL (TANPA PEMBULATAN ANTARA)
    # =========================================================================
    def _calc_pillar_exact(p_key: str) -> tuple[float | None, float | None, float | None, float | None]:
        w = pilar_bobot[p_key]
        if w <= 0:
            return None, None, None, None
        dasar = (pilar_poin_nom[p_key] / w) * 100.0
        akhir_nom = _clamp(dasar - penalti_pilar[p_key])
        akhir_min = _clamp(((pilar_poin_min[p_key] / w) * 100.0) - penalti_pilar[p_key])
        akhir_max = _clamp(((pilar_poin_max[p_key] / w) * 100.0) - penalti_pilar[p_key])
        return dasar, akhir_nom, akhir_min, akhir_max

    p_dasar, p_akhir, p_min, p_max = _calc_pillar_exact("prosedur")
    d_active = memuat_ddi or pilar_bobot["ddi"] > 0
    d_dasar, d_akhir, d_min, d_max = _calc_pillar_exact("ddi") if d_active else (None, None, None, None)
    k_dasar, k_akhir, k_min, k_max = _calc_pillar_exact("kelengkapan")

    active_pillars: list[tuple[str, float, float, float, float]] = []
    if p_akhir is not None:
        active_pillars.append(("prosedur", pilar_bobot["prosedur"], p_akhir, p_min or 0.0, p_max or 0.0))
    if d_akhir is not None:
        active_pillars.append(("ddi", pilar_bobot["ddi"], d_akhir, d_min or 0.0, d_max or 0.0))
    if k_akhir is not None:
        active_pillars.append(("kelengkapan", pilar_bobot["kelengkapan"], k_akhir, k_min or 0.0, k_max or 0.0))

    total_w = sum(w for _, w, _, _, _ in active_pillars)
    skor_konten_rentang: list[int] | None = None

    if ada_gagal_global:
        skor_konten_mentah: float | None = 0.0
        skor_konten_tampil: int | None = 0
        log_audit.append("[KONTEN] Penalti gagal global (-100%) diterapkan pada skor konten.")
    elif total_w > 0:
        konten_exact = sum(akhir * w for _, w, akhir, _, _ in active_pillars) / total_w
        skor_konten_mentah = round(konten_exact, 4)
        skor_konten_tampil = int(round(konten_exact))
        if has_range_uncertainty:
            min_exact = sum(smin * w for _, w, _, smin, _ in active_pillars) / total_w
            max_exact = sum(smax * w for _, w, _, _, smax in active_pillars) / total_w
            skor_konten_rentang = [int(round(min_exact)), int(round(max_exact))]
            log_audit.append(
                f"[KONTEN-RENTANG] Terdapat butir kritis ambigu/ASR -> rentang skor konten "
                f"{skor_konten_rentang[0]}–{skor_konten_rentang[1]}."
            )
    else:
        skor_konten_mentah = None
        skor_konten_tampil = None
        log_audit.append("[KONTEN] Tidak ada butir yang dapat dinilai -> skor konten Tidak dapat dinilai.")

    if total_active_items > 0 and (ambiguous_items / total_active_items) > DEFAULT_AMBIGUOUS_RATIO_THRESHOLD:
        msg = (
            "Cukup banyak poin klinis yang penyampaiannya belum jelas sehingga perlu diperiksa dosen."
            if is_praktikum
            else "Cukup banyak poin klinis yang penyampaiannya masih kurang jelas dan perlu diperbaiki."
        )
        _record_escalation_or_warning(msg)
        log_audit.append(
            "[ESKALASI] Proporsi butir ambigu > 25% memicu tinjauan dosen."
            if is_praktikum
            else "[PERINGATAN-BELAJAR] Proporsi butir ambigu > 25% dicatat sebagai peringatan belajar."
        )

    if d_akhir is None:
        log_audit.append("[NORMALISASI] Kategori Penanganan DDI tidak aktif (bobot W mengikuti butir berlaku).")

    ringkasan_pilar = {
        "prosedur": {
            "label": "Prosedur Swamedikasi" if jenis_skenario == "swamedikasi" else "Prosedur KIE",
            "bobot_w": round(pilar_bobot["prosedur"], 2),
            "skor_dasar": round(p_dasar, 2) if p_dasar is not None else None,
            "penalti": round(penalti_pilar["prosedur"], 2),
            "skor_akhir": round(p_akhir, 2) if p_akhir is not None else None,
            "terpenuhi": pilar_terpenuhi["prosedur"],
            "total": pilar_total_butir["prosedur"],
        },
        "ddi": {
            "label": "Penanganan Interaksi Obat (DDI)",
            "aktif": d_akhir is not None,
            "bobot_w": round(pilar_bobot["ddi"], 2),
            "skor_dasar": round(d_dasar, 2) if d_dasar is not None else None,
            "penalti": round(penalti_pilar["ddi"], 2),
            "skor_akhir": round(d_akhir, 2) if d_akhir is not None else None,
            "terpenuhi": pilar_terpenuhi["ddi"],
            "total": pilar_total_butir["ddi"],
        },
        "kelengkapan": {
            "label": "Kelengkapan Konseling",
            "bobot_w": round(pilar_bobot["kelengkapan"], 2),
            "skor_dasar": round(k_dasar, 2) if k_dasar is not None else None,
            "penalti": round(penalti_pilar["kelengkapan"], 2),
            "skor_akhir": round(k_akhir, 2) if k_akhir is not None else None,
            "terpenuhi": pilar_terpenuhi["kelengkapan"],
            "total": pilar_total_butir["kelengkapan"],
        },
    }

    alasan_tinjau_unik = list(dict.fromkeys(alasan_tinjau_dosen))
    peringatan_belajar_unik = list(dict.fromkeys(peringatan_belajar))

    return {
        "skor_prosedur": round(p_akhir, 2) if p_akhir is not None else None,
        "skor_penanganan_ddi": round(d_akhir, 2) if d_akhir is not None else None,
        "skor_kelengkapan": round(k_akhir, 2) if k_akhir is not None else None,
        "skor_konten_mentah": skor_konten_mentah,
        "skor_konten_tampil": skor_konten_tampil,
        "skor_konten_rentang": skor_konten_rentang,
        "level_konten": clinical_level(skor_konten_tampil),
        "total_bobot_w": round(total_w, 2),
        "detail_butir_konten": {
            "items": detail_butir_list,
            "ringkasan_pilar": ringkasan_pilar,
            "rentang_skor": skor_konten_rentang,
            "total_bobot_w": round(total_w, 2),
            "info_asr": info_asr,
        },
        "detail_kesalahan_kritis": {
            "items": kk_items_detail,
            "jumlah_temuan": len(kk_items_detail),
            "jumlah_penalti_aktif": sum(1 for x in kk_items_detail if x["penalti_diterapkan"] > 0),
        },
        "total_penalti_prosedur": round(penalti_pilar["prosedur"], 2),
        "total_penalti_ddi": round(penalti_pilar["ddi"], 2),
        "total_penalti_kelengkapan": round(penalti_pilar["kelengkapan"], 2),
        "missing_clinical_items": missing_clinical_items,
        "alasan_tinjau_dosen": alasan_tinjau_unik,
        "peringatan_belajar": peringatan_belajar_unik,
        "penanda_sesi": penanda_sesi,
        "info_asr": info_asr,
        "log_audit": log_audit,
    }


def evaluate_escalation_and_status(
    *,
    mode: str,
    skor_komunikasi_mentah: float | None,
    skor_komunikasi_tampil: int | None,
    skor_konten_mentah: float | None,
    skor_konten_tampil: int | None,
    nilai_gabungan_mentah: float | None,
    nilai_gabungan_tampil: int | None,
    alasan_tinjau_dosen: list[str] | None = None,
    peringatan_belajar: list[str] | None = None,
    is_overridden: bool = False,
    existing_nilai_resmi_akhir: int | None = None,
    borderline_range: tuple[float, float] = (DEFAULT_BORDERLINE_LOW, DEFAULT_BORDERLINE_HIGH),
    extreme_diff_threshold: float = DEFAULT_EXTREME_DIFF_THRESHOLD,
) -> dict[str, Any]:
    """Tahap 5: Tentukan eskalasi dosen dan `status_rapor` berdasarkan mode (`praktikum` vs `mandiri`)."""
    mode_norm = (mode or "praktikum").strip().lower()
    is_praktikum = mode_norm == "praktikum"
    alasan = list(alasan_tinjau_dosen or []) if is_praktikum else []
    peringatan = list(peringatan_belajar or [])
    if not is_praktikum and alasan_tinjau_dosen:
        peringatan.extend(alasan_tinjau_dosen)
    log_audit: list[str] = []

    low_b, high_b = borderline_range
    if is_praktikum and nilai_gabungan_mentah is not None and low_b <= nilai_gabungan_mentah <= high_b:
        alasan.append(
            f"Nilai sementara ({nilai_gabungan_mentah:.0f}) berada di sekitar batas kelulusan sehingga perlu dipastikan dosen."
        )
        log_audit.append(
            f"[ESKALASI] Nilai borderline ({low_b:g}-{high_b:g}) pada mode praktikum memicu tinjauan dosen."
        )

    if (
        is_praktikum
        and skor_komunikasi_mentah is not None
        and skor_konten_mentah is not None
        and abs(skor_komunikasi_mentah - skor_konten_mentah) >= extreme_diff_threshold
    ):
        alasan.append(
            f"Terdapat perbedaan nilai yang cukup jauh antara Komunikasi ({skor_komunikasi_tampil}) dan Konten Klinis ({skor_konten_tampil}) sehingga perlu diperiksa dosen."
        )
        log_audit.append(
            f"[ESKALASI] Anomali selisih ekstrem (>= {extreme_diff_threshold:g}) antar dimensi memicu tinjauan dosen."
        )

    alasan_unik = list(dict.fromkeys(alasan))
    peringatan_unik = list(dict.fromkeys(peringatan))

    if is_overridden:
        status_rapor = "selesai_ditinjau"
        nilai_resmi_akhir = (
            existing_nilai_resmi_akhir
            if existing_nilai_resmi_akhir is not None
            else nilai_gabungan_tampil
        )
    elif is_praktikum:
        if skor_komunikasi_mentah is None or skor_konten_mentah is None:
            status_rapor = "tidak_cukup_data"
            nilai_resmi_akhir = None
        elif alasan_unik:
            status_rapor = "perlu_ditinjau_dosen"
            nilai_resmi_akhir = nilai_gabungan_tampil
            log_audit.append(f"[STATUS] Eskalasi dosen dipicu oleh {len(alasan_unik)} alasan.")
        else:
            status_rapor = "otomatis"
            nilai_resmi_akhir = nilai_gabungan_tampil
    else:
        # Mode mandiri: tidak masuk antrean tinjau dosen.
        # Jika < 3 aspek PaCT terukur (skor komunikasi None) atau skor konten None, status konsisten "tidak_cukup_data",
        # sambil tetap menyimpan skor Konten Klinis & umpan balik parsial sebagai bahan latihan.
        if skor_konten_mentah is None or skor_komunikasi_mentah is None:
            status_rapor = "tidak_cukup_data"
            nilai_resmi_akhir = None
            log_audit.append(
                "[MODE-MANDIRI] Data komunikasi atau konten klinis belum mencukupi -> status tidak_cukup_data (skor parsial tetap ditampilkan untuk latihan)."
            )
        else:
            status_rapor = "otomatis"
            nilai_resmi_akhir = nilai_gabungan_tampil
            if peringatan_unik:
                log_audit.append(
                    f"[MODE-MANDIRI] {len(peringatan_unik)} temuan dicatat sebagai peringatan belajar (status otomatis)."
                )

    return {
        "status_rapor": status_rapor,
        "nilai_resmi_akhir": nilai_resmi_akhir,
        "alasan_tinjau_dosen": alasan_unik,
        "peringatan_belajar": peringatan_unik,
        "log_audit": log_audit,
    }


def compute_combined_score(
    *,
    skor_komunikasi_mentah: float | None,
    skor_konten_mentah: float | None,
    w_kom: float,
    w_kon: float,
    mode: str = "praktikum",
) -> tuple[float | None, int | None]:
    """Hitung nilai gabungan (Bagian 2.9 & G-01..G-07).

    Tidak dibulatkan sebelum digabungkan; pembulatan hanya pada skor tampil akhir.
    """
    if skor_komunikasi_mentah is None or skor_konten_mentah is None:
        return None, None
    raw = (float(w_kom) * float(skor_komunikasi_mentah)) + (float(w_kon) * float(skor_konten_mentah))
    return round(raw, 4), int(round(raw))
