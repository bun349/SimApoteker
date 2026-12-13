"""Mesin Penilaian Komunikasi PaCT (Tool A–E) Hybrid Adaptif 4-Lapis (Gemini + Python).

Arsitektur 4 Lapis sesuai Pedoman Rubrik PaCT VIKIE:
- Lapis 1 (Preprocessing Python): penomoran giliran valid `MHS-xx` (tanpa backchannel murni),
  pemetaan jendela respons pemicu (`IK-xx` / `CUE-xx`), dan pemindaian awal jargon medis
  (`DEFAULT_MEDICAL_GLOSSARY` + kamus DB/skenario) sebelum memanggil Gemini.
- Lapis 2 (Ekstraksi Semantik Gemini): kontrak JSON terstruktur berisi klaim + bukti
  (`kode_giliran` & `kutipan`), tanpa menghitung skor.
- Lapis 3 (Verifikasi Bukti & Guardrails Python):
  * `verify_quote_fuzzy`: cek jendela `kode_giliran`, >= 75% token cocok atau SequenceMatcher >= 0.80.
  * Tool A: jendela pembukaan dinamis `max(1, min(4, indeks_giliran_edukasi_pertama))`.
  * Tool B: `is_verbatim_repeat` untuk B-2 (>= 80% salinan berurutan -> dianulir) & B-3 gugur bila kontraproduktif.
  * Tool D: `D-3` teach-back berbasis denylist (menolak pertanyaan tertutup tanpa kata tanya terbuka).
  * Tool E: `E-3` verifikasi kutipan + `len(topik_berbeda) >= 2` (rasio <= 10%); `E-4` hybrid
    (sudah dijelaskan sebelumnya / padanan kamus / `dijelaskan_kontekstual` Gemini yang terverifikasi, >= 80%).
- Lapis 4 (Kalkulasi Skor & Audit Trail 100% Python):
  * Skor Tool = max(0, 25 * kriteria_sah - (25 jika kontraproduktif sah)).
  * Tool B & C dirata-ratakan per pemicu; None jika tidak ada pemicu muncul.
  * Sesi pendek (< 5 giliran valid): B, C, D, dan total = None; hanya A dan E dihitung.
  * Pemetaan 5 level PaCT per Tool (Unsatisfactory..Proficient) & 3 level total (Perlu perbaikan/Cukup/Baik).
  * Audit trail lengkap untuk setiap penolakan kutipan, penganuliran, dan penalti -25.
"""

from __future__ import annotations

from collections import Counter
from difflib import SequenceMatcher
import re
from typing import Any


PACT_TOOL_META: dict[str, dict[str, str]] = {
    "A": {
        "kode": "A",
        "nama": "Membangun Koneksi",
        "indikator": "Sapaan & rapport, pengakuan keluhan/resep/terapi awal (adaptif), tujuan/agenda sesi (adaptif), dan kesepakatan agenda pada jendela pembukaan dinamis.",
    },
    "B": {
        "kode": "B",
        "nama": "Perspektif Pasien",
        "indikator": "Penggalian pemahaman/baseline (adaptif), parafrase non-verbatim, sikap tanpa menghakimi/bebas asumsi, serta validasi & integrasi perspektif per informasi kunci.",
    },
    "C": {
        "kode": "C",
        "nama": "Respons Empatik",
        "indikator": "Menanggapi isyarat emosi, menyebut emosi secara eksplisit, memvalidasi perasaan, dan tindak lanjut & dukungan verbal per isyarat emosi.",
    },
    "D": {
        "kode": "D",
        "nama": "Edukasi Kolaboratif",
        "indikator": "Rasionalisasi terapi, kolaborasi & kepatuhan (adaptif), verifikasi pemahaman (teach-back), serta penutupan & tindak lanjut (adaptif).",
    },
    "E": {
        "kode": "E",
        "nama": "Komunikasi Efektif",
        "indikator": "Transisi runtut, pertanyaan tidak menggiring, tidak ada pertanyaan bertumpuk, dan penggunaan kata awam bebas jargon.",
    },
}

CaseCategory = str  # "swamedikasi" | "akut" | "kronis"


def normalize_case_category(raw_category: str | None) -> CaseCategory:
    """Normalisasi jenis skenario ke salah satu dari: 'swamedikasi', 'akut', 'kronis'."""
    low = (raw_category or "").strip().lower()
    if "kronis" in low:
        return "kronis"
    if "akut" in low:
        return "akut"
    return "swamedikasi"


ADAPTIVE_CRITERIA_GUIDE: dict[CaseCategory, dict[str, dict[str, str]]] = {
    "swamedikasi": {
        "A-2": {
            "parameter": "Pengakuan / Mengulang Keluhan Awal",
            "deskripsi": "Mengakui atau mengulang keluhan maupun kebutuhan obat yang dicari pasien.",
        },
        "A-3": {
            "parameter": "Tujuan / Agenda Sesi",
            "deskripsi": "Menjelaskan agenda sesi konseling terkait penentuan rekomendasi obat.",
        },
        "B-1": {
            "parameter": "Penggalian Pemahaman / Baseline",
            "deskripsi": "Menggali pemahaman penyebab keluhan, obat yang sudah dicoba, atau permintaan spesifik pasien.",
        },
        "D-2": {
            "parameter": "Kolaborasi & Kepatuhan",
            "deskripsi": "Menawarkan opsi terapi (atau rujukan) dan menanyakan preferensi/kesediaan pasien.",
        },
        "D-4": {
            "parameter": "Penutupan & Tindak Lanjut",
            "deskripsi": "Mempersilakan pasien bertanya dan menyampaikan tanda bahaya (red flags) / kapan harus ke dokter.",
        },
    },
    "akut": {
        "A-2": {
            "parameter": "Pengakuan Resep Baru",
            "deskripsi": "Mengakui resep baru yang dibawa pasien (serta verifikasi nama lengkap pasien bila dilakukan di pembukaan).",
        },
        "A-3": {
            "parameter": "Tujuan / Agenda Sesi",
            "deskripsi": "Menjelaskan agenda sesi konseling terkait penjelasan aturan pakai resep baru.",
        },
        "B-1": {
            "parameter": "Penggalian Pemahaman / Baseline",
            "deskripsi": "Menggali pengetahuan awal pasien atau informasi yang sudah dijelaskan dokter (Three Prime Questions), tanpa harus mengulang anamnesis keluhan mendalam ala swamedikasi.",
        },
        "D-2": {
            "parameter": "Kolaborasi & Kepatuhan",
            "deskripsi": "Memastikan kesanggupan pasien menjalankan aturan pakai (jadwal, cara minum, durasi).",
        },
        "D-4": {
            "parameter": "Penutupan & Tindak Lanjut",
            "deskripsi": "Mempersilakan pasien bertanya dan menyampaikan kapan harus kontrol ulang jika gejala tidak membaik atau muncul efek samping.",
        },
    },
    "kronis": {
        "A-2": {
            "parameter": "Pengakuan Terapi Rutin / Tebus Ulang",
            "deskripsi": "Mengakui riwayat terapi rutin atau tebus ulang pasien.",
        },
        "A-3": {
            "parameter": "Tujuan / Agenda Sesi",
            "deskripsi": "Menjelaskan agenda sesi konseling terkait evaluasi terapi rutin.",
        },
        "B-1": {
            "parameter": "Penggalian Pemahaman Awal Pasien",
            "deskripsi": "Fleksibel menerima 3PQ klasik (penjelasan dokter) maupun pertanyaan evaluasi tebus ulang (cara minum di rumah, hasil kontrol, kendala, keyakinan terapi, atau penggunaan obat lain/herbal).",
        },
        "D-2": {
            "parameter": "Kolaborasi & Kepatuhan",
            "deskripsi": "Menggali hambatan kepatuhan (lupa, efek samping, rutinitas), mengonfirmasi/mengoreksi bagian aturan pakai yang keliru, menegaskan obat tidak boleh dihentikan sendiri meski merasa sehat, dan menyepakati strategi bersama.",
        },
        "D-4": {
            "parameter": "Penutupan & Tindak Lanjut",
            "deskripsi": "Mempersilakan pasien bertanya dan menyampaikan rencana pemantauan berkala, jadwal kontrol/tebus ulang, atau akses dukungan.",
        },
    },
}


def get_adaptive_criteria_guide(case_category: str | None) -> tuple[CaseCategory, dict[str, dict[str, str]]]:
    cat = normalize_case_category(case_category)
    return cat, ADAPTIVE_CRITERIA_GUIDE[cat]


# Daftar istilah medis & kefarmasian umum (lintas kasus, tidak spesifik penyakit)
DEFAULT_MEDICAL_GLOSSARY: list[dict[str, Any]] = [
    # --- Keamanan, Risiko & Efek Obat ---
    {
        "istilah": "kontraindikasi",
        "pencarian": ["kontraindikasi"],
        "padanan": ["tidak boleh dipakai", "tidak cocok", "dilarang digunakan", "pantangan"],
    },
    {
        "istilah": "toksisitas",
        "pencarian": ["toksisitas", "toksik"],
        "padanan": ["keracunan", "beracun", "berbahaya bagi tubuh"],
    },
    {
        "istilah": "hepatotoksik",
        "pencarian": ["hepatotoksik", "hepatotoksisitas"],
        "padanan": ["gangguan hati", "kerusakan hati", "merusak hati", "berbahaya bagi hati", "liver"],
    },
    {
        "istilah": "nefrotoksik",
        "pencarian": ["nefrotoksik", "nefrotoksisitas"],
        "padanan": ["gangguan ginjal", "kerusakan ginjal", "merusak ginjal"],
    },
    {
        "istilah": "teratogenik",
        "pencarian": ["teratogenik", "teratogen"],
        "padanan": ["berbahaya bagi janin", "cacat janin", "mengganggu perkembangan janin"],
    },
    {
        "istilah": "hipersensitivitas",
        "pencarian": ["hipersensitivitas", "reaksi hipersensitivitas"],
        "padanan": ["alergi", "reaksi alergi", "tidak cocok dengan obat"],
    },
    {
        "istilah": "resistensi",
        "pencarian": ["resistensi", "resisten"],
        "padanan": ["kebal obat", "tidak mempan lagi", "kuman menjadi kebal"],
    },
    {
        "istilah": "sedatif",
        "pencarian": ["sedatif", "sedasi"],
        "padanan": ["menyebabkan kantuk", "bikin ngantuk", "mengantuk"],
    },
    # --- Cara Pakai, Dosis & Sediaan ---
    {
        "istilah": "rekonstitusi",
        "pencarian": ["rekonstitusi"],
        "padanan": ["dilarutkan", "dicampur air", "melarutkan sirup kering"],
    },
    {
        "istilah": "polifarmasi",
        "pencarian": ["polifarmasi"],
        "padanan": ["banyak obat", "beberapa obat sekaligus", "obat lebih dari satu"],
    },
    {
        "istilah": "tapering off",
        "pencarian": ["tapering off", "tapering"],
        "padanan": ["mengurangi dosis bertahap", "diturunkan pelan-pelan", "berhenti bertahap"],
    },
    {
        "istilah": "sublingual",
        "pencarian": ["sublingual"],
        "padanan": ["di bawah lidah", "diletakkan di bawah lidah"],
    },
    {
        "istilah": "topikal",
        "pencarian": ["topikal"],
        "padanan": ["obat luar", "dioleskan di kulit", "pemakaian luar"],
    },
    {
        "istilah": "parenteral",
        "pencarian": ["parenteral"],
        "padanan": ["suntikan", "lewat suntik", "infus"],
    },
    # --- Cara Kerja Obat & Istilah Klinis Umum ---
    {
        "istilah": "absorpsi",
        "pencarian": ["absorpsi", "absorbsi"],
        "padanan": ["penyerapan obat", "diserap tubuh", "penyerapan"],
    },
    {
        "istilah": "ekskresi",
        "pencarian": ["ekskresi"],
        "padanan": ["pembuangan obat", "dikeluarkan dari tubuh", "dibuang lewat urine"],
    },
    {
        "istilah": "indikasi",
        "pencarian": ["indikasi"],
        "padanan": ["kegunaan obat", "untuk mengobati", "manfaat obat"],
    },
    {
        "istilah": "profilaksis",
        "pencarian": ["profilaksis"],
        "padanan": ["pencegahan", "untuk mencegah"],
    },
    {
        "istilah": "simtomatik",
        "pencarian": ["simtomatik", "simptomatik"],
        "padanan": ["meredakan gejala", "mengurangi keluhan saja"],
    },
    {
        "istilah": "komorbiditas",
        "pencarian": ["komorbiditas", "komorbid"],
        "padanan": ["penyakit penyerta", "penyakit bawaan", "penyakit lain"],
    },
    {
        "istilah": "etiologi",
        "pencarian": ["etiologi"],
        "padanan": ["penyebab penyakit", "penyebab keluhan"],
    },
    {
        "istilah": "prognosis",
        "pencarian": ["prognosis"],
        "padanan": ["perkiraan kesembuhan", "peluang sembuh", "perkembangan penyakit"],
    },
]

# Pola rule-based untuk konfirmasi / guardrails deterministik
_GREETING_RE = re.compile(
    r"\b(?:selamat\s+(?:pagi|siang|sore|malam)|assalamu'?alaikum|salam\s+sejahtera|halo|hai|permisi|wilujeng\s+(?:enjing|siang|sonten|wengi)|sugeng\s+(?:enjang|siang|sonten|dalu))\b",
    re.IGNORECASE,
)
_TRANSITION_RE = re.compile(
    r"\b(?:sekarang\s+kita\s+(?:bahas|lanjut|masuk)|selanjutnya|berikutnya|setelah\s+ini|setelah\s+itu|kemudian\s+(?:untuk|soal|terkait|kita)|nah\s*,?\s*sekarang|baik\s*,?\s*(?:sekarang|selanjutnya|berikutnya|kita\s+lanjut|untuk)|oke\s*,?\s*(?:sekarang|selanjutnya|berikutnya)|sebelum\s+kita\s+(?:lanjut|tutup)|terakhir\s*,?\s*(?:saya|kita|untuk))\b",
    re.IGNORECASE,
)
_EXPLAINER_RE = re.compile(
    r"\b(?:yaitu|artinya|maksudnya|istilahnya|itu\s+(?:obat|adalah|merupakan|berarti)|yang\s+(?:berarti|artinya|berfungsi\s+untuk|gunanya))\b",
    re.IGNORECASE,
)
# Denylist & open-question guardrails untuk Tool D-3 (Teach-Back)
_OPEN_TEACH_BACK_RE = re.compile(
    r"\b(?:bagaimana|gimana|kapan|berapa|coba|ulang(?:i|in)?|jelas(?:kan|in)|sebut(?:kan|in)|sampai(?:kan|in)|cerita(?:kan|in)?|contoh(?:kan|in)|prakt[ei]k(?:kan|in)?|dengan\s+kata(?:-kata)?\s+(?:sendiri|bapak|ibu|anda)|seperti\s+apa|kayak\s+(?:apa|gimana)|apa\s+(?:saja|aja))\b",
    re.IGNORECASE,
)
_CLOSED_TEACH_BACK_DENYLIST_RE = re.compile(
    r"\b(?:paham|mengerti|ngerti|jelas|bingung|mudah\s+dipahami|bisa\s+dipahami|bisa\s+dimengerti|ada\s+pertanyaan|ada\s+yang\s+(?:mau|ingin)\s+ditanya(?:kan)?)\b",
    re.IGNORECASE,
)
_TRAILING_CLOSED_CHECK_RE = re.compile(
    r"\b(?:paham|mengerti|ngerti|jelas|bingung)\s*(?:ya|kan|kah|bu|ibu|pak|bapak|mbak|mas|kak|anda)?\s*\??$",
    re.IGNORECASE,
)
_QUESTION_STARTER_RE = re.compile(
    r"\b(?:apakah|berapa|kapan|bagaimana|gimana|kenapa|mengapa|siapa|di\s*mana|ke\s*mana|adakah|pernahkah|sudah\s+berapa|sejak\s+kapan|obat\s+apa|keluhan\s+apa|apa\s+(?:yang|saja|ada|keluhan|obat|bapak|ibu|kak|mas|mbak|anda)|boleh\s+(?:tahu|ceritakan|saya\s+tahu)|bisa\s+(?:ceritakan|jelaskan|sebutkan)|menurut\s+(?:bapak|ibu|anda))\b",
    re.IGNORECASE,
)
_CLAUSE_QUESTION_RE = re.compile(
    r"\b(?:apakah|berapa|kapan|bagaimana|gimana|kenapa|mengapa|siapa|adakah|pernahkah|sudah\s+berapa|sejak\s+kapan|obat\s+apa|keluhan\s+apa|apa\s+yang|apa\s+saja|apa\s+ada|apa\s+bapak|apa\s+ibu)\b",
    re.IGNORECASE,
)
_BACKCHANNEL_ONLY = {
    "iya", "ya", "hmm", "hm", "hmmm", "mmm", "oh", "ooh", "oke", "ok", "baik",
    "heeh", "he", "eh", "hehe", "sip", "nah", "uh", "um", "emm", "anu",
}
_ASR_FILLER_TOKENS = {
    "eh", "ee", "eee", "uh", "uhh", "um", "umm", "em", "emm", "hmm", "hm", "hmmm", "mmm", "anu",
}
_RX_OR_OPENING_ACK_RE = re.compile(
    r"\b(?:selamat\s+(?:pagi|siang|sore|malam)|assalamu'?alaikum|salam\s+sejahtera|halo|hai|permisi|"
    r"resep(?:\s+baru|\s+obat)?|tebus\s+ulang|terapi\s+rutin|obat\s+rutin|ambil\s+obat|kontrol\s+rutin)\b",
    re.IGNORECASE,
)
_ACTUAL_EDU_INSTRUCTION_RE = re.compile(
    r"\b(?:diminum|minumlah|minum\s+\w+\s+saja|kali\s+sehari|\d+\s*x\s*\d+|"
    r"sesudah\s+makan|setelah\s+makan|sebelum\s+makan|bersama\s+makan|"
    r"dosis(?:nya)?\s+(?:adalah|yaitu|\d)|saya\s+(?:sarankan|rekomendasikan|anjurkan)|"
    r"dioleskan|dioles|tetes\s+sehari|sampai\s+habis|setiap\s+\d+\s+jam|"
    r"efek\s+samping(?:nya)?|cara\s+(?:minum|pakai)(?:nya)?\s+(?:yaitu|adalah|diminum|dioles)|"
    r"disimpan\s+di|simpan\s+di)\b",
    re.IGNORECASE,
)


def normalize_text(teks: str) -> str:
    if not teks:
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]|_", " ", teks.lower())).strip()


def _tokenize_for_fuzzy(teks: str) -> tuple[str, list[str]]:
    """Bersihkan tanda baca dan filler keraguan ASR secara seragam sebelum pencocokan fuzzy."""
    norm = normalize_text(teks)
    raw_words = norm.split()
    cleaned = [w for w in raw_words if w not in _ASR_FILLER_TOKENS]
    words = cleaned if len(cleaned) >= 2 else raw_words
    return " ".join(words), words


def is_backchannel_turn(teks: str) -> bool:
    """True bila ucapan mahasiswa kosong atau hanya berisi backchannel (mis. 'hmm', 'iya', 'oke')."""
    words = normalize_text(teks).split()
    if not words:
        return True
    return all(w in _BACKCHANNEL_ONLY for w in words)


def prepare_valid_student_rows(student_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Lapis 1 Preprocessing: saring giliran valid mahasiswa (bukan ASR gagal / backchannel murni)
    dan pastikan setiap giliran memiliki `kode_giliran` unik (`MHS-01`, `MHS-02`, ...)."""
    prepared: list[dict[str, Any]] = []
    valid_seq = 0
    for row in student_rows or []:
        if not isinstance(row, dict):
            continue
        if row.get("status_asr_valid", True) is False:
            continue
        teks = str(row.get("teks") or "").strip()
        if not teks or is_backchannel_turn(teks):
            continue
        valid_seq += 1
        item = dict(row)
        existing_code = str(item.get("kode_giliran") or "").strip()
        if not existing_code:
            num = int(item.get("nomor_giliran_pembicara") or valid_seq)
            item["kode_giliran"] = f"MHS-{num:02d}"
        if not item.get("nomor_giliran_pembicara"):
            item["nomor_giliran_pembicara"] = valid_seq
        prepared.append(item)
    return prepared


def pact_level_info(score: float | None) -> tuple[int, str]:
    """Konversi skor Tool PaCT (0–100) ke skala 5 tingkat PaCT sesuai Bagian 2.9 Rubrik."""
    if score is None:
        return 0, "Tidak dapat dinilai"
    val = float(score)
    if val >= 87.5:
        return 5, "Proficient"
    if val >= 62.5:
        return 4, "Capable"
    if val >= 37.5:
        return 3, "Adequate"
    if val >= 12.5:
        return 2, "Needs Improvement"
    return 1, "Unsatisfactory"


def communication_overall_level(score: int | float | None) -> str:
    """Konversi skor Komunikasi gabungan (0–100) ke 3 level sesuai Bagian 2.9 Rubrik."""
    if score is None:
        return "Tidak dapat dinilai"
    val = int(round(float(score)))
    if val >= 80:
        return "Baik"
    if val >= 60:
        return "Cukup"
    return "Perlu perbaikan"


def _row_code(row: dict[str, Any], fallback_idx: int) -> str:
    kode = str(row.get("kode_giliran") or "").strip()
    if kode:
        return kode
    num = int(row.get("nomor_giliran_pembicara") or fallback_idx)
    return f"MHS-{num:02d}"


def _row_num(row: dict[str, Any], fallback_idx: int) -> int:
    return int(row.get("nomor_giliran_pembicara") or fallback_idx)


def _fuzzy_match_in_haystack(needle: str, q_words: list[str], haystack: str) -> bool:
    """Bandingkan kutipan AI terhadap teks asli satu giliran mahasiswa.

    Lolos bila:
    - Substring eksak (`needle in haystack`), ATAU
    - Pada jendela lokal terbaik di giliran tersebut: >= 75% token kata cocok
      (toleran typo minor karakter), ATAU `SequenceMatcher` >= 0.80.
    """
    if not needle or not haystack:
        return False
    if needle in haystack:
        return True

    h_words = haystack.split()
    if not h_words or not q_words:
        return False

    q_len = len(q_words)
    h_len = len(h_words)

    def _window_passes(w_words: list[str]) -> bool:
        w_text = " ".join(w_words)
        if SequenceMatcher(None, needle, w_text).ratio() >= 0.80:
            return True

        # Cocokkan token berbasis multiset (exact dulu, lalu typo minor >= 0.85 untuk kata >= 4 huruf)
        remaining = Counter(w_words)
        matched = 0
        unmatched_q: list[str] = []
        for qw in q_words:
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
                best_r = 0.0
                for tok in avail_tokens:
                    if remaining.get(tok, 0) <= 0:
                        continue
                    r = SequenceMatcher(None, qw, tok).ratio()
                    if r >= 0.85 and r > best_r:
                        best_r = r
                        best_tok = tok
                if best_tok is not None:
                    remaining[best_tok] -= 1
                    matched += 1

        return (matched / q_len) >= 0.75

    # Jika teks giliran lebih pendek atau hampir sama panjangnya dengan kutipan
    if h_len <= q_len + 2:
        return _window_passes(h_words)

    # Geser jendela lokal sepanjang teks giliran agar kutipan potongan di tengah giliran
    # panjang tidak terdistorsi oleh kata-kata di luar bagian kutipan.
    window_sizes = sorted({
        max(1, q_len - 1),
        q_len,
        min(h_len, q_len + 2),
    })
    for win_size in window_sizes:
        for start in range(0, h_len - win_size + 1):
            if _window_passes(h_words[start : start + win_size]):
                return True

    return False


def verify_quote_fuzzy(
    quote: str,
    allowed_rows: list[dict[str, Any]],
    claimed_turn_code: str | None = None,
) -> tuple[bool, str | None, int | None, int | None]:
    """Lapis 3 Guardrail: Verifikasi kutipan adaptif tahan typo minor & perbedaan tanda baca.

    1. Menormalisasi tanda baca & filler ASR secara seragam pada kutipan dan transkrip.
    2. Menolak kutipan < 2 kata atau backchannel murni.
    3. Jika `claimed_turn_code` disertakan oleh AI, wajib berada pada `allowed_rows`
       (jendela giliran yang diizinkan); jika di luar jendela langsung DITOLAK.
    4. Membandingkan `quote` dengan teks asli giliran menggunakan `_fuzzy_match_in_haystack`
       (>= 75% token kata cocok atau SequenceMatcher >= 0.80).

    Mengembalikan (valid, kode_giliran, nomor_giliran_pembicara, waktu_mulai_detik).
    """
    if not quote or not allowed_rows:
        return False, None, None, None
    needle, q_words = _tokenize_for_fuzzy(quote)
    if len(q_words) < 2:
        return False, None, None, None
    if all(w in _BACKCHANNEL_ONLY for w in q_words):
        return False, None, None, None

    claimed = (claimed_turn_code or "").strip().upper()
    candidates: list[tuple[int, dict[str, Any]]] = []

    if claimed:
        for idx, row in enumerate(allowed_rows, start=1):
            if _row_code(row, idx).upper() == claimed:
                candidates.append((idx, row))
                break
        # Kode giliran yang diklaim AI berada di luar jendela giliran yang diizinkan -> TOLAK
        if not candidates:
            return False, None, None, None
    else:
        candidates = list(enumerate(allowed_rows, start=1))

    for idx, row in candidates:
        haystack, _ = _tokenize_for_fuzzy(str(row.get("teks") or ""))
        if _fuzzy_match_in_haystack(needle, q_words, haystack):
            return (
                True,
                _row_code(row, idx),
                _row_num(row, idx),
                int(row.get("waktu_mulai_detik") or 0),
            )

    return False, None, None, None


def verify_quote_in_rows(
    quote: str,
    allowed_rows: list[dict[str, Any]],
    claimed_turn_code: str | None = None,
) -> tuple[bool, str | None, int | None, int | None]:
    """Alias kompatibilitas ke `verify_quote_fuzzy`."""
    return verify_quote_fuzzy(quote, allowed_rows, claimed_turn_code=claimed_turn_code)


def is_verbatim_repeat(student_quote: str, patient_quote: str) -> bool:
    """Deteksi apakah kutipan mahasiswa hanya mengulang kalimat pasien kata demi kata (Tool B-2).

    Contoh (P-12):
      Pasien:    "Saya juga minum obat pengencer darah dari dokter."
      Mahasiswa: "Minum obat pengencer darah dari dokter." -> True (pengulangan harfiah)
      Mahasiswa: "Oh, Bapak minum pengencer darah dari dokter ya." -> False (parafrase)
    """
    s_norm = normalize_text(student_quote)
    p_norm = normalize_text(patient_quote)
    if not s_norm or not p_norm:
        return False

    s_words = s_norm.split()
    p_words = p_norm.split()
    if len(s_words) < 2:
        return True

    # Jika seluruh kutipan mahasiswa muncul verbatim di ucapan pasien (tanpa kata sendiri)
    if s_norm in p_norm:
        return True

    # Cek panjang blok kata berurutan terpanjang yang sama persis
    matcher = SequenceMatcher(None, s_words, p_words)
    longest = matcher.find_longest_match(0, len(s_words), 0, len(p_words)).size
    # Jika >= 80% kata mahasiswa adalah salinan berurutan persis dari pasien tanpa pembingkaian kata sendiri
    if len(s_words) >= 3 and (longest / len(s_words)) >= 0.80:
        return True

    # Rasio kemiripan urutan karakter sangat tinggi tanpa substitusi kata ganti
    char_ratio = SequenceMatcher(None, s_norm, p_norm).ratio()
    if char_ratio >= 0.88 and longest >= max(3, len(s_words) - 1):
        return True

    return False


def is_valid_teach_back(quote: str) -> bool:
    """Tool D-3 Guardrail Berbasis Denylist:

    Gemini bebas meloloskan gaya bahasa santai/alami (mis. "Coba Bu, nanti di rumah
    kira-kira diminumnya gimana aja?"), tetapi Python menolak klaim jika kutipan
    pendek/tertutup dan hanya mengandung kata tanya tertutup ("paham?", "mengerti?",
    "jelas ya?") tanpa kata tanya terbuka ("bagaimana", "gimana", "kapan", "coba", "ulang", dll.).
    """
    norm = normalize_text(quote)
    words = norm.split()
    if len(words) < 2:
        return False
    if all(w in _BACKCHANNEL_ONLY for w in words):
        return False

    # Ada kata tanya / ajakan terbuka -> SAH
    if _OPEN_TEACH_BACK_RE.search(quote):
        return True

    # Denylist: kutipan pendek dengan kata tanya tertutup atau diakhiri konfirmasi tertutup tanpa ajakan terbuka
    if _CLOSED_TEACH_BACK_DENYLIST_RE.search(quote) and (
        len(words) <= 15 or _TRAILING_CLOSED_CHECK_RE.search(quote.strip())
    ):
        return False

    return True


def count_question_clauses(turn_text: str) -> int:
    """Hitung jumlah klausa pertanyaan berbeda dalam satu giliran mahasiswa (Tool E-3 fallback & penghitung giliran bertanya)."""
    text = (turn_text or "").strip()
    if not text:
        return 0

    if "?" in text:
        segments = [seg.strip() for seg in text.split("?") if seg.strip()]
        q_segments = segments if text.rstrip().endswith("?") else segments[:-1]
        total = 0
        for seg in q_segments:
            sub_clauses = re.split(r"(?:,\s*(?:dan\s+)?|\s+dan\s+|\s+serta\s+)", seg, flags=re.IGNORECASE)
            q_sub = sum(1 for sc in sub_clauses if _CLAUSE_QUESTION_RE.search(sc))
            total += max(1, q_sub)
        return total

    if not _QUESTION_STARTER_RE.search(text):
        return 0

    parts = re.split(r"[.!;\n]+|,\s*(?:dan\s+)?|\s+dan\s+", text, flags=re.IGNORECASE)
    q_count = sum(1 for p in parts if _CLAUSE_QUESTION_RE.search(p.strip()))
    return max(1, q_count)


def _merge_glossary(kamus_entries: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}
    for entry in DEFAULT_MEDICAL_GLOSSARY:
        merged[entry["istilah"].lower()] = {
            "istilah": entry["istilah"],
            "pencarian": list(entry["pencarian"]),
            "padanan": list(entry["padanan"]),
        }
    for entry in kamus_entries or []:
        if not isinstance(entry, dict):
            continue
        istilah = str(entry.get("istilah") or "").strip()
        if not istilah:
            continue
        pencarian = [str(p).strip().lower() for p in (entry.get("pencarian") or [istilah]) if str(p).strip()]
        padanan = [str(p).strip().lower() for p in (entry.get("padanan") or []) if str(p).strip()]
        if pencarian and padanan:
            merged[istilah.lower()] = {
                "istilah": istilah,
                "pencarian": list(dict.fromkeys(pencarian)),
                "padanan": list(dict.fromkeys(padanan)),
            }
    return list(merged.values())


def _term_in_text(term: str, text_lower: str) -> bool:
    escaped = re.escape(term.lower())
    return bool(re.search(rf"(?<!\w){escaped}(?!\w)", text_lower))


def scan_jargon_occurrences(
    valid_student_rows: list[dict[str, Any]],
    kamus_entries: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Lapis 1 Preprocessing (E-4): Pindai transkrip mahasiswa terhadap kamus medis
    (`DEFAULT_MEDICAL_GLOSSARY` + kamus DB/skenario) sebelum memanggil Gemini.

    Mengembalikan daftar kemunculan istilah medis beserta `kode_giliran`, `indeks_giliran`,
    `padanan_diharapkan`, dan status awal apakah sudah ada padanan kamus di giliran sama/sebelumnya.
    """
    glossary = _merge_glossary(kamus_entries)
    occurrences: list[dict[str, Any]] = []
    explained_by_rule_seen: set[str] = set()

    for idx0, row in enumerate(valid_student_rows):
        teks = str(row.get("teks") or "").strip()
        teks_low = teks.lower()
        kode = _row_code(row, idx0 + 1)
        waktu = int(row.get("waktu_mulai_detik") or 0)

        for entry in glossary:
            istilah_key = entry["istilah"].lower()
            matched_term = next((t for t in entry["pencarian"] if _term_in_text(t, teks_low)), None)
            if not matched_term:
                continue

            already_explained_before = istilah_key in explained_by_rule_seen
            has_padanan = any(_term_in_text(p, teks_low) for p in entry["padanan"])
            has_explainer = bool(_EXPLAINER_RE.search(teks))
            explained_by_rule = already_explained_before or has_padanan or has_explainer
            if explained_by_rule:
                explained_by_rule_seen.add(istilah_key)

            occurrences.append({
                "istilah": entry["istilah"],
                "kata_ditemukan": matched_term,
                "pencarian": list(entry["pencarian"]),
                "padanan_diharapkan": list(entry["padanan"]),
                "kode_giliran": kode,
                "indeks_giliran": idx0,
                "waktu_detik": waktu,
                "kutipan": teks[:200],
                "sudah_dijelaskan_sebelumnya_rule": already_explained_before,
                "ada_padanan_kamus_giliran_sama": has_padanan or has_explainer,
            })

    return occurrences


def evaluate_tool_e_rule_based(
    valid_student_rows: list[dict[str, Any]],
    kamus_entries: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Analisis awal Tool E berbasis aturan Python (giliran bertanya, fallback E-3, transisi, & scan jargon E-4)."""
    question_turns: list[dict[str, Any]] = []
    compounded_turns_rule: list[dict[str, Any]] = []
    transition_matches: list[dict[str, Any]] = []

    for idx, row in enumerate(valid_student_rows, start=1):
        teks = str(row.get("teks") or "").strip()
        kode = _row_code(row, idx)
        waktu = int(row.get("waktu_mulai_detik") or 0)

        q_count = count_question_clauses(teks)
        if q_count >= 1:
            q_info = {
                "kode_giliran": kode,
                "waktu_detik": waktu,
                "jumlah_klausa": q_count,
                "kutipan": teks[:200],
            }
            question_turns.append(q_info)
            if q_count >= 2:
                compounded_turns_rule.append(q_info)

        if _TRANSITION_RE.search(teks):
            transition_matches.append({
                "kode_giliran": kode,
                "waktu_detik": waktu,
                "kutipan": teks[:200],
            })

    total_q = len(question_turns)
    compounded_ratio = (len(compounded_turns_rule) / total_q) if total_q > 0 else 1.0
    e3_ok = total_q >= 1 and compounded_ratio <= 0.10

    jargon_scanned = scan_jargon_occurrences(valid_student_rows, kamus_entries)

    return {
        "question_turns": question_turns,
        "compounded_turns": compounded_turns_rule,
        "compounded_ratio": round(compounded_ratio, 4) if total_q > 0 else None,
        "e3_ok": e3_ok,
        "jargon_scanned": jargon_scanned,
        "transition_matches": transition_matches,
    }


def _extract_crit_obj(container: dict[str, Any] | None, code: str) -> dict[str, Any]:
    if not isinstance(container, dict):
        return {}
    val = container.get(code) or container.get(code.lower()) or container.get(code.replace("-", "_"))
    return val if isinstance(val, dict) else {}


def _extract_contra_obj(container: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(container, dict):
        return {}
    val = container.get("kontraproduktif")
    return val if isinstance(val, dict) else {}


def _resolve_opening_window(
    valid_student_rows: list[dict[str, Any]],
    raw_d: dict[str, Any],
    log_audit: list[str] | None = None,
) -> tuple[list[dict[str, Any]], int, int | None, int | None]:
    """Tentukan jendela pembukaan dinamis Tool A: `max(1, min(4, indeks_giliran_edukasi_pertama))`.

    Guardrail kasus resep akut/kronis:
    Bila AI keliru menandai giliran pembukaan (MHS-01/MHS-02) yang sekadar menyapa atau
    mengakui resep/terapi rutin (tanpa instruksi dosis/rekomendasi obat nyata) sebagai
    `kode_giliran_rekomendasi_pertama`, Python menggeser batas edukasi ke giliran edukasi
    nyata berikutnya agar A-2/A-3/A-4 tidak gugur.

    Mengembalikan (opening_rows, opening_limit, effective_edu_idx, d_start_idx).
    """
    n_rows = len(valid_student_rows)
    if n_rows == 0:
        return [], 0, None, None

    code_to_idx = {
        _row_code(r, i + 1).upper(): i
        for i, r in enumerate(valid_student_rows)
    }

    first_rec_code = str(raw_d.get("kode_giliran_rekomendasi_pertama") or "").strip().upper()
    first_edu_idx: int | None = code_to_idx.get(first_rec_code) if first_rec_code else None
    effective_edu_idx = first_edu_idx

    # Guardrail: cegah false-positive pada MHS-01/MHS-02 yang hanya menyapa atau mengakui resep
    if first_edu_idx is not None and first_edu_idx <= 1:
        turn_text = str(valid_student_rows[first_edu_idx].get("teks") or "").strip()
        looks_like_opening_ack = bool(_RX_OR_OPENING_ACK_RE.search(turn_text))
        has_actual_edu = bool(_ACTUAL_EDU_INSTRUCTION_RE.search(turn_text))
        if looks_like_opening_ack and not has_actual_edu:
            shifted_idx: int | None = None
            # 1) Cari giliran paling awal dari kriteria D-1..D-4 setelah giliran pembukaan ini
            d_candidate_indices: list[int] = []
            for d_code in ("D-1", "D-2", "D-3", "D-4"):
                c_obj = _extract_crit_obj(raw_d, d_code)
                if not c_obj.get("terpenuhi"):
                    continue
                c_turn = str(c_obj.get("kode_giliran") or "").strip().upper()
                c_idx = code_to_idx.get(c_turn)
                if c_idx is not None and c_idx > first_edu_idx:
                    d_candidate_indices.append(c_idx)
            if d_candidate_indices:
                shifted_idx = min(d_candidate_indices)
            else:
                # 2) Cari giliran pertama setelahnya yang memuat instruksi dosis/rekomendasi nyata
                for i in range(first_edu_idx + 1, n_rows):
                    t_next = str(valid_student_rows[i].get("teks") or "").strip()
                    if _ACTUAL_EDU_INSTRUCTION_RE.search(t_next):
                        shifted_idx = i
                        break

            effective_edu_idx = shifted_idx
            if log_audit is not None:
                shifted_label = (
                    _row_code(valid_student_rows[shifted_idx], shifted_idx + 1)
                    if shifted_idx is not None
                    else "default(maks 4)"
                )
                log_audit.append(
                    f"[PaCT-A] Guardrail: {first_rec_code} terdeteksi sebagai sapaan/pengakuan resep "
                    f"(bukan edukasi dosis); batas edukasi disesuaikan ke {shifted_label}."
                )

    if effective_edu_idx is not None:
        opening_limit = max(1, min(4, effective_edu_idx))
    else:
        opening_limit = min(4, n_rows)

    d_start_idx = effective_edu_idx if effective_edu_idx is not None else first_edu_idx
    return valid_student_rows[:opening_limit], opening_limit, effective_edu_idx, d_start_idx


def evaluate_pact_deterministic(
    *,
    ai_pact_klasifikasi: dict[str, Any] | None,
    valid_student_rows: list[dict[str, Any]],
    detail_pemicu: dict[str, Any] | None,
    kamus_entries: list[dict[str, Any]] | None,
    short_session: bool = False,
    case_category: str | None = "swamedikasi",
    force_full_evaluation: bool = False,
) -> dict[str, Any]:
    """Lapis 3 & 4: Verifikasi bukti + guardrails & kalkulasi skor deterministik PaCT (Tool A–E).

    Adaptasi kategori kasus (`swamedikasi`, `akut`, `kronis`) diterapkan pada kriteria A-2, A-3, B-1, D-2, dan D-4.

    Aturan sesi pendek (`short_session=True` atau `len(valid_student_rows) < 5`, kecuali `force_full_evaluation=True`):
      - Tool A dan Tool E tetap dihitung dengan catatan "sesi terlalu pendek".
      - Tool B, Tool C, dan Tool D berstatus tidak dapat dinilai (`None`).
      - `skor_komunikasi_mentah` dan `skor_komunikasi_tampil` bernilai `None`.
    """
    # Pastikan giliran mahasiswa bersih dari backchannel murni & memiliki kode MHS-xx
    clean_rows = prepare_valid_student_rows(valid_student_rows)
    is_short = False if force_full_evaluation else (bool(short_session) or len(clean_rows) < 5)

    klas = ai_pact_klasifikasi if isinstance(ai_pact_klasifikasi, dict) else {}
    norm_category, adaptive = get_adaptive_criteria_guide(case_category)
    log_audit: list[str] = [
        f"[PaCT-INIT] Kategori adaptif PaCT: {norm_category} | Giliran valid: {len(clean_rows)} | Sesi pendek: {is_short}."
    ]
    kriteria_all: list[dict[str, Any]] = []
    tools_detail: dict[str, dict[str, Any]] = {}
    tool_scores: dict[str, float | None] = {"A": None, "B": None, "C": None, "D": None, "E": None}

    # Peta cepat kode_giliran (uppercase) -> row
    row_by_code: dict[str, dict[str, Any]] = {}
    for idx, row in enumerate(clean_rows, start=1):
        row_by_code[_row_code(row, idx).upper()] = row

    raw_d = klas.get("tool_d") if isinstance(klas.get("tool_d"), dict) else {}

    # =========================================================================
    # TOOL A: MEMBANGUN KONEKSI (Jendela Pembukaan Dinamis: max(1, min(4, idx_edukasi_pertama)))
    # =========================================================================
    opening_rows, opening_limit, first_edu_idx, d_start_idx = _resolve_opening_window(
        clean_rows, raw_d, log_audit=log_audit
    )
    opening_codes = [_row_code(r, i + 1) for i, r in enumerate(opening_rows)]
    if opening_codes:
        log_audit.append(
            f"[PaCT-A] Jendela pembukaan dinamis: {opening_codes[0]} s.d. {opening_codes[-1]} "
            f"(batas={opening_limit}, indeks_edukasi_pertama={first_edu_idx})."
        )

    raw_a = klas.get("tool_a") if isinstance(klas.get("tool_a"), dict) else {}
    a_specs = [
        (
            "A-1",
            "Sapaan & Rapport",
            "Menyapa pasien dengan hangat dan panggilan yang sopan (penyebutan nama/peran apoteker menjadi penguat).",
        ),
        (
            "A-2",
            adaptive["A-2"]["parameter"],
            adaptive["A-2"]["deskripsi"],
        ),
        (
            "A-3",
            adaptive["A-3"]["parameter"],
            adaptive["A-3"]["deskripsi"],
        ),
        (
            "A-4",
            "Kesepakatan Agenda",
            "Memastikan agenda sesuai kebutuhan pasien atau menanyakan hal lain yang ingin dibahas.",
        ),
    ]
    a_passed = 0
    a_quotes: list[str] = []
    a_turns: list[str] = []

    for code, param, default_reason in a_specs:
        c_obj = _extract_crit_obj(raw_a, code)
        ai_ok = bool(c_obj.get("terpenuhi"))
        quote = str(c_obj.get("kutipan") or "").strip()
        claimed_turn = str(c_obj.get("kode_giliran") or "").strip() or None
        alasan = str(c_obj.get("alasan") or "").strip()
        valid = False
        kode_gil: str | None = None
        waktu: int | None = None
        rejected = False

        if ai_ok:
            valid, kode_gil, _, waktu = verify_quote_fuzzy(
                quote, opening_rows, claimed_turn_code=claimed_turn
            )
            if not valid:
                rejected = True
                log_audit.append(
                    f"[PaCT-A] {code} DITOLAK oleh guardrail verifikasi kutipan "
                    f"(kode_giliran={claimed_turn}, jendela={opening_codes}, kutipan='{quote[:80]}')."
                )

        # Fallback rule-based hanya untuk A-1 (sapaan hangat) pada jendela pembukaan bila AI tidak mengklaim
        if not valid and not rejected and code == "A-1":
            for idx, r in enumerate(opening_rows, start=1):
                t = str(r.get("teks") or "").strip()
                if _GREETING_RE.search(t) and len(normalize_text(t).split()) >= 2:
                    valid = True
                    quote = t[:180]
                    kode_gil = _row_code(r, idx)
                    waktu = int(r.get("waktu_mulai_detik") or 0)
                    alasan = alasan or f"Sapaan hangat terdeteksi pada jendela pembukaan ({kode_gil})."
                    break

        if valid:
            a_passed += 1
            if quote:
                a_quotes.append(quote)
            if kode_gil:
                a_turns.append(kode_gil)

        kriteria_all.append({
            "kode": code,
            "pilar": "A",
            "kategori": "Membangun Koneksi",
            "parameter": param,
            "status": "terpenuhi" if valid else ("ditolak" if rejected else "tidak_terpenuhi"),
            "skor_poin": 25.0 if valid else 0.0,
            "maks_poin": 25.0,
            "kutipan": quote if (valid or rejected) else "",
            "kutipan_ditolak": rejected,
            "kode_giliran": kode_gil,
            "waktu_detik": waktu,
            "alasan": (
                "Belum ditemukan bukti yang jelas pada tahap pembukaan percakapan."
                if rejected
                else (alasan or (default_reason if valid else f"Belum tampak pada tahap pembukaan: {default_reason}"))
            ),
        })

    # Perilaku kontraproduktif Tool A (-25, min 0)
    contra_a = _extract_contra_obj(raw_a)
    a_contra_ok = False
    a_contra_quote = str(contra_a.get("kutipan") or "").strip()
    a_contra_turn = str(contra_a.get("kode_giliran") or "").strip() or None
    if contra_a.get("terjadi"):
        a_contra_ok, a_c_code, _, _ = verify_quote_fuzzy(
            a_contra_quote, opening_rows, claimed_turn_code=a_contra_turn
        )
        if a_contra_ok:
            log_audit.append(f"[PaCT-A] Perilaku kontraproduktif terverifikasi ({a_c_code}): penalti -25 poin.")
        else:
            log_audit.append(
                f"[PaCT-A] Klaim kontraproduktif DITOLAK (kode_giliran={a_contra_turn}, kutipan='{a_contra_quote[:80]}')."
            )

    skor_a = float(max(0, (25 * a_passed) - (25 if a_contra_ok else 0)))
    lvl_a_num, lvl_a_lbl = pact_level_info(skor_a)
    a_notes: list[str] = []
    if is_short:
        a_notes.append("sesi terlalu pendek")
    elif len(opening_rows) < 2:
        a_notes.append("berdasar data terbatas")
    if a_contra_ok:
        a_notes.append("pengurangan sikap kurang mendukung (-25)")

    tool_scores["A"] = skor_a
    tools_detail["A"] = {
        "kode": "A",
        "nama": PACT_TOOL_META["A"]["nama"],
        "indikator": PACT_TOOL_META["A"]["indikator"],
        "skor": skor_a,
        "skor_tampil": int(round(skor_a)),
        "skala_level": lvl_a_num,
        "label_level": lvl_a_lbl,
        "alasan": (
            f"{a_passed} dari 4 kriteria membangun koneksi terpenuhi pada awal percakapan"
            + (f" ({'; '.join(a_notes)})." if a_notes else ".")
        ),
        "kutipan": a_quotes[0] if a_quotes else "",
        "bukti_giliran": list(dict.fromkeys(a_turns)),
        "jendela_pembukaan": opening_codes,
        "catatan": ", ".join(a_notes) if a_notes else None,
        "kontraproduktif": a_contra_ok,
    }
    log_audit.append(f"[PaCT-A] {a_passed}/4 kriteria sah, kontraproduktif={a_contra_ok} -> skor {skor_a:.0f} ({lvl_a_lbl}).")

    # =========================================================================
    # TOOL B: PERSPEKTIF PASIEN (Per informasi kunci yang muncul; jendela respons pemicu)
    # =========================================================================
    pemicu_items = (detail_pemicu or {}).get("items") if isinstance(detail_pemicu, dict) else []
    pemicu_items = pemicu_items if isinstance(pemicu_items, list) else []

    ik_events_appeared = [
        it for it in pemicu_items
        if isinstance(it, dict) and it.get("kategori") == "informasi_kunci" and it.get("sudah_dimunculkan")
    ]
    raw_b_list = klas.get("tool_b") if isinstance(klas.get("tool_b"), list) else []
    raw_b_map = {
        str(x.get("kode_pemicu") or "").strip().upper(): x
        for x in raw_b_list
        if isinstance(x, dict) and str(x.get("kode_pemicu") or "").strip()
    }

    b_event_results: list[dict[str, Any]] = []
    if is_short:
        tool_scores["B"] = None
        tools_detail["B"] = {
            "kode": "B",
            "nama": PACT_TOOL_META["B"]["nama"],
            "indikator": PACT_TOOL_META["B"]["indikator"],
            "skor": None,
            "skor_tampil": None,
            "skala_level": 0,
            "label_level": "Tidak dapat dinilai",
            "alasan": "Tidak cukup data (sesi memiliki kurang dari 5 giliran valid mahasiswa).",
            "kutipan": "",
            "bukti_giliran": [],
            "catatan": "sesi terlalu pendek",
        }
        log_audit.append("[PaCT-B] Tidak cukup data karena giliran valid < 5 (sesi terlalu pendek).")
    elif not ik_events_appeared:
        tool_scores["B"] = None
        tools_detail["B"] = {
            "kode": "B",
            "nama": PACT_TOOL_META["B"]["nama"],
            "indikator": PACT_TOOL_META["B"]["indikator"],
            "skor": None,
            "skor_tampil": None,
            "skala_level": 0,
            "label_level": "Tidak dapat dinilai",
            "alasan": "Tidak ada informasi kunci pasien yang muncul pada sesi ini.",
            "kutipan": "",
            "bukti_giliran": [],
            "catatan": "tidak ada informasi kunci yang muncul",
        }
        log_audit.append("[PaCT-B] Tidak ada informasi kunci muncul -> Tidak dapat dinilai.")
    else:
        b_specs = [
            (
                "B-1",
                adaptive["B-1"]["parameter"],
                adaptive["B-1"]["deskripsi"],
            ),
            (
                "B-2",
                "Parafrase",
                "Mengulang isi informasi/perspektif pasien dengan kata sendiri (bukan pengulangan harfiah).",
            ),
            (
                "B-3",
                "Tanpa Menghakimi / Bebas Asumsi",
                "Menanggapi informasi, kebiasaan, atau keyakinan pasien tanpa menyalahkan, menggurui, atau berasumsi.",
            ),
            (
                "B-4",
                "Validasi & Integrasi Perspektif",
                "Memastikan pemahaman apoteker sudah benar atau mengakui bagaimana perspektif pasien memengaruhi pembahasan/rencana.",
            ),
        ]
        b_scores_per_ik: list[float] = []
        b_sample_quote = ""
        b_sample_turns: list[str] = []

        for ik_ev in ik_events_appeared:
            ik_code = str(ik_ev.get("kode") or "IK-01")
            patient_q = str(ik_ev.get("kutipan_pasien") or "")
            window_codes = [str(c).strip() for c in (ik_ev.get("kode_giliran_mahasiswa") or []) if str(c).strip()]
            allowed_rows = [row_by_code[c.upper()] for c in window_codes if c.upper() in row_by_code]
            if not allowed_rows and ik_ev.get("giliran_mahasiswa_respons"):
                resp_nums = set(int(n) for n in ik_ev["giliran_mahasiswa_respons"] if n)
                allowed_rows = [
                    r for idx, r in enumerate(clean_rows, start=1)
                    if _row_num(r, idx) in resp_nums
                ]

            ev_data = raw_b_map.get(ik_code.strip().upper()) or {}
            contra_b = _extract_contra_obj(ev_data)
            b_contra_ok = False
            b_contra_q = str(contra_b.get("kutipan") or "").strip()
            b_contra_t = str(contra_b.get("kode_giliran") or "").strip() or None
            if contra_b.get("terjadi"):
                b_contra_ok, b_c_code, _, _ = verify_quote_fuzzy(
                    b_contra_q, allowed_rows, claimed_turn_code=b_contra_t
                )
                if b_contra_ok:
                    log_audit.append(
                        f"[PaCT-B] {ik_code} kontraproduktif terverifikasi ({b_c_code}): penalti -25 poin."
                    )
                else:
                    log_audit.append(
                        f"[PaCT-B] {ik_code} klaim kontraproduktif DITOLAK (kode_giliran={b_contra_t})."
                    )

            ev_passed = 0
            ev_verbatim = False
            ev_criteria_summary: dict[str, bool] = {}

            for code, param, default_reason in b_specs:
                c_obj = _extract_crit_obj(ev_data, code)
                ai_ok = bool(c_obj.get("terpenuhi"))
                quote = str(c_obj.get("kutipan") or "").strip()
                claimed_turn = str(c_obj.get("kode_giliran") or "").strip() or None
                alasan = str(c_obj.get("alasan") or "").strip()
                valid = False
                kode_gil: str | None = None
                waktu: int | None = None
                rejected = False

                if ai_ok:
                    valid, kode_gil, _, waktu = verify_quote_fuzzy(
                        quote, allowed_rows, claimed_turn_code=claimed_turn
                    )
                    if not valid:
                        rejected = True
                        log_audit.append(
                            f"[PaCT-B] {ik_code} {code} DITOLAK oleh guardrail kutipan/jendela "
                            f"(kode_giliran={claimed_turn}, jendela={window_codes}, kutipan='{quote[:80]}')."
                        )

                # Guardrail B-2: pengulangan harfiah (>= 80% kata berurutan dari pasien) -> dianulir
                if code == "B-2" and valid and is_verbatim_repeat(quote, patient_q):
                    valid = False
                    ev_verbatim = True
                    alasan = "Pengulangan harfiah kalimat pasien (bukan parafrase dengan kata sendiri)."
                    log_audit.append(
                        f"[PaCT-B] {ik_code} B-2 DIANULIR sebagai pengulangan harfiah (verbatim >= 80%)."
                    )

                # Guardrail B-3: otomatis gugur bila kontraproduktif terverifikasi pada pemicu yang sama
                if code == "B-3" and b_contra_ok:
                    if valid:
                        log_audit.append(
                            f"[PaCT-B] {ik_code} B-3 DIANULIR karena perilaku kontraproduktif terverifikasi pada pemicu sama."
                        )
                    valid = False
                    alasan = "Terdapat pernyataan yang menyalahkan atau menghakimi pasien sehingga sikap tidak menghakimi belum terpenuhi."

                if valid:
                    ev_passed += 1
                    if not b_sample_quote and quote:
                        b_sample_quote = quote
                    if kode_gil:
                        b_sample_turns.append(kode_gil)

                ev_criteria_summary[code] = valid
                kriteria_all.append({
                    "kode": f"{code} ({ik_code})" if len(ik_events_appeared) > 1 else code,
                    "pilar": "B",
                    "kategori": "Perspektif Pasien",
                    "parameter": param,
                    "status": "terpenuhi" if valid else ("ditolak" if rejected else "tidak_terpenuhi"),
                    "skor_poin": 25.0 if valid else 0.0,
                    "maks_poin": 25.0,
                    "kutipan": quote if (valid or rejected or ev_verbatim) else "",
                    "kutipan_ditolak": rejected,
                    "kode_giliran": kode_gil,
                    "waktu_detik": waktu,
                    "alasan": (
                        "Belum ditemukan tanggapan yang sesuai saat pasien menyampaikan informasi tersebut."
                        if rejected
                        else (alasan or (default_reason if valid else "Belum tampak tanggapan atas informasi penting yang disampaikan pasien."))
                    ),
                })

            ev_score = float(max(0, (25 * ev_passed) - (25 if b_contra_ok else 0)))
            b_scores_per_ik.append(ev_score)
            b_event_results.append({
                "kode_pemicu": ik_code,
                "kutipan_pasien": patient_q,
                "skor": ev_score,
                "kriteria": ev_criteria_summary,
                "pengulangan_harfiah": ev_verbatim,
                "kontraproduktif": b_contra_ok,
            })

        skor_b = round(sum(b_scores_per_ik) / len(b_scores_per_ik), 2)
        lvl_b_num, lvl_b_lbl = pact_level_info(skor_b)
        b_note = "berdasar data terbatas" if len(ik_events_appeared) == 1 else None
        tool_scores["B"] = skor_b
        tools_detail["B"] = {
            "kode": "B",
            "nama": PACT_TOOL_META["B"]["nama"],
            "indikator": PACT_TOOL_META["B"]["indikator"],
            "skor": skor_b,
            "skor_tampil": int(round(skor_b)),
            "skala_level": lvl_b_num,
            "label_level": lvl_b_lbl,
            "alasan": (
                f"Rata-rata dari {len(ik_events_appeared)} informasi kunci pasien yang muncul"
                + (f" ({b_note})." if b_note else ".")
            ),
            "kutipan": b_sample_quote,
            "bukti_giliran": list(dict.fromkeys(b_sample_turns)),
            "catatan": b_note,
            "jumlah_kejadian": len(ik_events_appeared),
        }
        log_audit.append(
            f"[PaCT-B] {len(ik_events_appeared)} informasi kunci -> skor {skor_b:.2f} ({lvl_b_lbl})."
        )

    # =========================================================================
    # TOOL C: RESPONS EMPATIK (Per isyarat emosi/cue yang muncul; jendela respons pemicu)
    # =========================================================================
    cue_events_appeared = [
        it for it in pemicu_items
        if isinstance(it, dict) and it.get("kategori") == "cue" and it.get("sudah_dimunculkan")
    ]
    raw_c_list = klas.get("tool_c") if isinstance(klas.get("tool_c"), list) else []
    raw_c_map = {
        str(x.get("kode_pemicu") or "").strip().upper(): x
        for x in raw_c_list
        if isinstance(x, dict) and str(x.get("kode_pemicu") or "").strip()
    }

    c_event_results: list[dict[str, Any]] = []
    if is_short:
        tool_scores["C"] = None
        tools_detail["C"] = {
            "kode": "C",
            "nama": PACT_TOOL_META["C"]["nama"],
            "indikator": PACT_TOOL_META["C"]["indikator"],
            "skor": None,
            "skor_tampil": None,
            "skala_level": 0,
            "label_level": "Tidak dapat dinilai",
            "alasan": "Tidak cukup data (sesi memiliki kurang dari 5 giliran valid mahasiswa).",
            "kutipan": "",
            "bukti_giliran": [],
            "catatan": "sesi terlalu pendek",
        }
        log_audit.append("[PaCT-C] Tidak cukup data karena giliran valid < 5 (sesi terlalu pendek).")
    elif not cue_events_appeared:
        tool_scores["C"] = None
        tools_detail["C"] = {
            "kode": "C",
            "nama": PACT_TOOL_META["C"]["nama"],
            "indikator": PACT_TOOL_META["C"]["indikator"],
            "skor": None,
            "skor_tampil": None,
            "skala_level": 0,
            "label_level": "Tidak dapat dinilai",
            "alasan": "Tidak ada isyarat emosi pasien yang muncul pada sesi ini.",
            "kutipan": "",
            "bukti_giliran": [],
            "catatan": "tidak ada isyarat emosi yang muncul",
        }
        log_audit.append("[PaCT-C] Tidak ada cue emosi muncul -> Tidak dapat dinilai.")
    else:
        c_specs = [
            ("C-1", "Menanggapi Isyarat Emosi", "Merujuk pada perasaan pasien (bukan sekadar backchannel dan tidak mengalihkan topik)."),
            ("C-2", "Menyebut Emosi", "Menyebut perasaan pasien secara eksplisit sebagai bentuk pengakuan."),
            ("C-3", "Validasi Emosi", "Mengakui bahwa perasaan pasien wajar/dapat dipahami dengan kata sendiri."),
            ("C-4", "Tindak Lanjut & Dukungan", "Mengundang pasien bercerita lebih lanjut atau menawarkan penenangan/dukungan verbal."),
        ]
        c_scores_per_cue: list[float] = []
        c_sample_quote = ""
        c_sample_turns: list[str] = []

        for cue_ev in cue_events_appeared:
            cue_code = str(cue_ev.get("kode") or "CUE-01")
            patient_q = str(cue_ev.get("kutipan_pasien") or "")
            window_codes = [str(c).strip() for c in (cue_ev.get("kode_giliran_mahasiswa") or []) if str(c).strip()]
            allowed_rows = [row_by_code[c.upper()] for c in window_codes if c.upper() in row_by_code]
            if not allowed_rows and cue_ev.get("giliran_mahasiswa_respons"):
                resp_nums = set(int(n) for n in cue_ev["giliran_mahasiswa_respons"] if n)
                allowed_rows = [
                    r for idx, r in enumerate(clean_rows, start=1)
                    if _row_num(r, idx) in resp_nums
                ]

            ev_data = raw_c_map.get(cue_code.strip().upper()) or {}
            contra_c = _extract_contra_obj(ev_data)
            c_contra_ok = False
            c_contra_q = str(contra_c.get("kutipan") or "").strip()
            c_contra_t = str(contra_c.get("kode_giliran") or "").strip() or None
            if contra_c.get("terjadi"):
                c_contra_ok, c_c_code, _, _ = verify_quote_fuzzy(
                    c_contra_q, allowed_rows, claimed_turn_code=c_contra_t
                )
                if c_contra_ok:
                    log_audit.append(
                        f"[PaCT-C] {cue_code} kontraproduktif terverifikasi ({c_c_code}): penalti -25 poin."
                    )
                else:
                    log_audit.append(
                        f"[PaCT-C] {cue_code} klaim kontraproduktif DITOLAK (kode_giliran={c_contra_t})."
                    )

            ev_passed = 0
            ev_criteria_summary: dict[str, bool] = {}

            for code, param, default_reason in c_specs:
                c_obj = _extract_crit_obj(ev_data, code)
                ai_ok = bool(c_obj.get("terpenuhi"))
                quote = str(c_obj.get("kutipan") or "").strip()
                claimed_turn = str(c_obj.get("kode_giliran") or "").strip() or None
                alasan = str(c_obj.get("alasan") or "").strip()
                valid = False
                kode_gil: str | None = None
                waktu: int | None = None
                rejected = False

                if ai_ok:
                    valid, kode_gil, _, waktu = verify_quote_fuzzy(
                        quote, allowed_rows, claimed_turn_code=claimed_turn
                    )
                    if not valid:
                        rejected = True
                        log_audit.append(
                            f"[PaCT-C] {cue_code} {code} DITOLAK oleh guardrail kutipan/jendela "
                            f"(kode_giliran={claimed_turn}, jendela={window_codes}, kutipan='{quote[:80]}')."
                        )

                if valid:
                    ev_passed += 1
                    if not c_sample_quote and quote:
                        c_sample_quote = quote
                    if kode_gil:
                        c_sample_turns.append(kode_gil)

                ev_criteria_summary[code] = valid
                kriteria_all.append({
                    "kode": f"{code} ({cue_code})" if len(cue_events_appeared) > 1 else code,
                    "pilar": "C",
                    "kategori": "Respons Empatik",
                    "parameter": param,
                    "status": "terpenuhi" if valid else ("ditolak" if rejected else "tidak_terpenuhi"),
                    "skor_poin": 25.0 if valid else 0.0,
                    "maks_poin": 25.0,
                    "kutipan": quote if (valid or rejected) else "",
                    "kutipan_ditolak": rejected,
                    "kode_giliran": kode_gil,
                    "waktu_detik": waktu,
                    "alasan": (
                        "Belum ditemukan tanggapan empatik yang sesuai saat pasien menyampaikan kekhawatirannya."
                        if rejected
                        else (alasan or (default_reason if valid else "Belum tampak tanggapan empatik saat pasien menyampaikan kekhawatirannya."))
                    ),
                })

            ev_score = float(max(0, (25 * ev_passed) - (25 if c_contra_ok else 0)))
            c_scores_per_cue.append(ev_score)
            c_event_results.append({
                "kode_pemicu": cue_code,
                "jenis_isyarat": cue_ev.get("mode"),
                "kutipan_pasien": patient_q,
                "skor": ev_score,
                "kriteria": ev_criteria_summary,
                "kontraproduktif": c_contra_ok,
            })

        skor_c = round(sum(c_scores_per_cue) / len(c_scores_per_cue), 2)
        lvl_c_num, lvl_c_lbl = pact_level_info(skor_c)
        cakupan_n = sum(1 for s in c_scores_per_cue if s > 0)
        c_note = "berdasar data terbatas" if len(cue_events_appeared) == 1 else None
        tool_scores["C"] = skor_c
        tools_detail["C"] = {
            "kode": "C",
            "nama": PACT_TOOL_META["C"]["nama"],
            "indikator": PACT_TOOL_META["C"]["indikator"],
            "skor": skor_c,
            "skor_tampil": int(round(skor_c)),
            "skala_level": lvl_c_num,
            "label_level": lvl_c_lbl,
            "alasan": (
                f"Rata-rata dari {len(cue_events_appeared)} isyarat emosi (cakupan {cakupan_n} dari {len(cue_events_appeared)})"
                + (f"; {c_note}." if c_note else ".")
            ),
            "kutipan": c_sample_quote,
            "bukti_giliran": list(dict.fromkeys(c_sample_turns)),
            "catatan": c_note,
            "cakupan": f"{cakupan_n}/{len(cue_events_appeared)}",
        }
        log_audit.append(
            f"[PaCT-C] {len(cue_events_appeared)} cue emosi (cakupan {cakupan_n}/{len(cue_events_appeared)}) -> skor {skor_c:.2f} ({lvl_c_lbl})."
        )

    # =========================================================================
    # TOOL D: EDUKASI KOLABORATIF (Sejak giliran rekomendasi/info obat pertama)
    # =========================================================================
    if is_short:
        tool_scores["D"] = None
        tools_detail["D"] = {
            "kode": "D",
            "nama": PACT_TOOL_META["D"]["nama"],
            "indikator": PACT_TOOL_META["D"]["indikator"],
            "skor": None,
            "skor_tampil": None,
            "skala_level": 0,
            "label_level": "Tidak dapat dinilai",
            "alasan": "Tidak cukup data (sesi memiliki kurang dari 5 giliran valid mahasiswa).",
            "kutipan": "",
            "bukti_giliran": [],
            "catatan": "sesi terlalu pendek",
        }
        log_audit.append("[PaCT-D] Tidak cukup data karena giliran valid < 5 (sesi terlalu pendek).")
    else:
        ada_rekom = raw_d.get("ada_rekomendasi_obat")
        if ada_rekom is None:
            ada_rekom = any(
                bool(_extract_crit_obj(raw_d, c).get("kutipan"))
                for c in ("D-1", "D-2", "D-3", "D-4")
            )
        if not ada_rekom:
            tool_scores["D"] = None
            tools_detail["D"] = {
                "kode": "D",
                "nama": PACT_TOOL_META["D"]["nama"],
                "indikator": PACT_TOOL_META["D"]["indikator"],
                "skor": None,
                "skor_tampil": None,
                "skala_level": 0,
                "label_level": "Tidak dapat dinilai",
                "alasan": "Mahasiswa tidak menyampaikan rekomendasi atau informasi obat pada sesi ini.",
                "kutipan": "",
                "bukti_giliran": [],
                "catatan": "tidak ada rekomendasi obat",
            }
            log_audit.append("[PaCT-D] Tidak ada rekomendasi/informasi obat -> Tidak dapat dinilai.")
        else:
            start_idx = d_start_idx if d_start_idx is not None else 0
            d_allowed_rows = clean_rows[start_idx:]

            d_specs = [
                (
                    "D-1",
                    "Rasionalisasi Terapi",
                    "Menyebutkan alasan atau manfaat di balik rekomendasi/instruksi obat yang dikaitkan dengan kondisi pasien.",
                ),
                (
                    "D-2",
                    adaptive["D-2"]["parameter"],
                    adaptive["D-2"]["deskripsi"],
                ),
                (
                    "D-3",
                    "Verifikasi Pemahaman (Teach-Back)",
                    "Meminta pasien mengulang/menjelaskan kembali informasi penting dengan kata sendiri.",
                ),
                (
                    "D-4",
                    adaptive["D-4"]["parameter"],
                    adaptive["D-4"]["deskripsi"],
                ),
            ]
            d_passed = 0
            d_quotes: list[str] = []
            d_turns: list[str] = []

            for code, param, default_reason in d_specs:
                c_obj = _extract_crit_obj(raw_d, code)
                ai_ok = bool(c_obj.get("terpenuhi"))
                quote = str(c_obj.get("kutipan") or "").strip()
                claimed_turn = str(c_obj.get("kode_giliran") or "").strip() or None
                alasan = str(c_obj.get("alasan") or "").strip()
                valid = False
                kode_gil: str | None = None
                waktu: int | None = None
                rejected = False

                if ai_ok:
                    valid, kode_gil, _, waktu = verify_quote_fuzzy(
                        quote, d_allowed_rows, claimed_turn_code=claimed_turn
                    )
                    if not valid:
                        rejected = True
                        log_audit.append(
                            f"[PaCT-D] {code} DITOLAK oleh guardrail kutipan/jendela "
                            f"(kode_giliran={claimed_turn}, kutipan='{quote[:80]}')."
                        )

                # Guardrail D-3 berbasis denylist: tolak pertanyaan tertutup tanpa kata tanya terbuka
                if code == "D-3" and valid and not is_valid_teach_back(quote):
                    valid = False
                    rejected = True
                    alasan = "Pertanyaan tertutup (mis. 'Paham ya?' / 'Sudah jelas?') tanpa kata tanya terbuka bukan teach-back (ditolak)."
                    log_audit.append(
                        f"[PaCT-D] D-3 DITOLAK oleh denylist teach-back (pertanyaan tertutup): '{quote[:80]}'."
                    )

                if valid:
                    d_passed += 1
                    if quote:
                        d_quotes.append(quote)
                    if kode_gil:
                        d_turns.append(kode_gil)

                kriteria_all.append({
                    "kode": code,
                    "pilar": "D",
                    "kategori": "Edukasi Kolaboratif",
                    "parameter": param,
                    "status": "terpenuhi" if valid else ("ditolak" if rejected else "tidak_terpenuhi"),
                    "skor_poin": 25.0 if valid else 0.0,
                    "maks_poin": 25.0,
                    "kutipan": quote if (valid or rejected) else "",
                    "kutipan_ditolak": rejected,
                    "kode_giliran": kode_gil,
                    "waktu_detik": waktu,
                    "alasan": (
                        alasan or "Belum ditemukan bukti yang jelas pada bagian penjelasan obat."
                        if rejected
                        else (alasan or (default_reason if valid else f"Belum ditemukan: {default_reason}"))
                    ),
                })

            contra_d = _extract_contra_obj(raw_d)
            d_contra_ok = False
            d_contra_q = str(contra_d.get("kutipan") or "").strip()
            d_contra_t = str(contra_d.get("kode_giliran") or "").strip() or None
            if contra_d.get("terjadi"):
                d_contra_ok, d_c_code, _, _ = verify_quote_fuzzy(
                    d_contra_q, d_allowed_rows, claimed_turn_code=d_contra_t
                )
                if d_contra_ok:
                    log_audit.append(f"[PaCT-D] Perilaku kontraproduktif terverifikasi ({d_c_code}): penalti -25 poin.")
                else:
                    log_audit.append(f"[PaCT-D] Klaim kontraproduktif DITOLAK (kode_giliran={d_contra_t}).")

            skor_d = float(max(0, (25 * d_passed) - (25 if d_contra_ok else 0)))
            lvl_d_num, lvl_d_lbl = pact_level_info(skor_d)
            d_notes: list[str] = []
            if len(clean_rows) - start_idx <= 2:
                d_notes.append("berdasar data terbatas")
            if d_contra_ok:
                d_notes.append("pengurangan sikap kurang mendukung (-25)")

            tool_scores["D"] = skor_d
            tools_detail["D"] = {
                "kode": "D",
                "nama": PACT_TOOL_META["D"]["nama"],
                "indikator": PACT_TOOL_META["D"]["indikator"],
                "skor": skor_d,
                "skor_tampil": int(round(skor_d)),
                "skala_level": lvl_d_num,
                "label_level": lvl_d_lbl,
                "alasan": (
                    f"{d_passed} dari 4 kriteria edukasi kolaboratif terpenuhi"
                    + (f" ({'; '.join(d_notes)})." if d_notes else ".")
                ),
                "kutipan": d_quotes[0] if d_quotes else "",
                "bukti_giliran": list(dict.fromkeys(d_turns)),
                "catatan": ", ".join(d_notes) if d_notes else None,
                "kontraproduktif": d_contra_ok,
            }
            log_audit.append(f"[PaCT-D] {d_passed}/4 kriteria sah, kontraproduktif={d_contra_ok} -> skor {skor_d:.0f} ({lvl_d_lbl}).")

    # =========================================================================
    # TOOL E: KOMUNIKASI EFEKTIF (Hybrid Adaptif: Python Preprocessing + Gemini + Guardrails)
    # =========================================================================
    e_rule = evaluate_tool_e_rule_based(clean_rows, kamus_entries)
    raw_e = klas.get("tool_e") if isinstance(klas.get("tool_e"), dict) else {}

    # E-1: Transisi runtut (>= 2 penanda transisi dengan kutipan sah)
    valid_transitions: list[dict[str, Any]] = []
    seen_trans_turns: set[str] = set()

    for tm in e_rule["transition_matches"]:
        t_key = str(tm["kode_giliran"]).upper()
        if t_key not in seen_trans_turns:
            seen_trans_turns.add(t_key)
            valid_transitions.append(tm)

    ai_transitions = raw_e.get("transisi") if isinstance(raw_e.get("transisi"), list) else []
    for item in ai_transitions:
        if not isinstance(item, dict):
            continue
        q = str(item.get("kutipan") or "").strip()
        claimed_turn = str(item.get("kode_giliran") or "").strip() or None
        ok, kg, _, wt = verify_quote_fuzzy(q, clean_rows, claimed_turn_code=claimed_turn)
        if not ok:
            if q:
                log_audit.append(
                    f"[PaCT-E] E-1 klaim transisi DITOLAK (kode_giliran={claimed_turn}, kutipan='{q[:80]}')."
                )
            continue
        if kg and kg.upper() not in seen_trans_turns:
            seen_trans_turns.add(kg.upper())
            valid_transitions.append({"kode_giliran": kg, "waktu_detik": wt, "kutipan": q})

    e1_ok = len(valid_transitions) >= 2
    kriteria_all.append({
        "kode": "E-1",
        "pilar": "E",
        "kategori": "Komunikasi Efektif",
        "parameter": "Transisi Runtut",
        "status": "terpenuhi" if e1_ok else "tidak_terpenuhi",
        "skor_poin": 25.0 if e1_ok else 0.0,
        "maks_poin": 25.0,
        "kutipan": valid_transitions[0]["kutipan"] if valid_transitions else "",
        "kutipan_ditolak": False,
        "kode_giliran": valid_transitions[0]["kode_giliran"] if valid_transitions else None,
        "waktu_detik": valid_transitions[0]["waktu_detik"] if valid_transitions else None,
        "alasan": (
            f"Terdeteksi {len(valid_transitions)} kalimat transisi antartopik (syarat minimal 2)."
            if e1_ok
            else f"Baru ditemukan {len(valid_transitions)} kalimat transisi (syarat minimal 2)."
        ),
    })

    # Kumpulkan giliran bertanya untuk penyebut E-2 & E-3
    question_turns: list[dict[str, Any]] = list(e_rule["question_turns"])
    question_turn_codes: set[str] = {str(q["kode_giliran"]).upper() for q in question_turns}

    # E-2: Pertanyaan tidak menggiring (>= 1 pertanyaan dan <= 10% pertanyaan menggiring)
    ai_leading = raw_e.get("pertanyaan_menggiring") if isinstance(raw_e.get("pertanyaan_menggiring"), list) else []
    valid_leading: list[dict[str, Any]] = []
    seen_lead_quotes: set[str] = set()
    for item in ai_leading:
        if not isinstance(item, dict):
            continue
        q = str(item.get("kutipan") or "").strip()
        claimed_turn = str(item.get("kode_giliran") or "").strip() or None
        ok, kg, _, wt = verify_quote_fuzzy(q, clean_rows, claimed_turn_code=claimed_turn)
        if not ok:
            if q:
                log_audit.append(
                    f"[PaCT-E] E-2 klaim pertanyaan menggiring DITOLAK (kode_giliran={claimed_turn}, kutipan='{q[:80]}')."
                )
            continue
        if kg and kg.upper() not in question_turn_codes:
            question_turn_codes.add(kg.upper())
            question_turns.append({
                "kode_giliran": kg,
                "waktu_detik": wt or 0,
                "jumlah_klausa": 1,
                "kutipan": q[:200],
            })
        q_norm = normalize_text(q)
        if q_norm not in seen_lead_quotes:
            seen_lead_quotes.add(q_norm)
            valid_leading.append({
                "kode_giliran": kg,
                "waktu_detik": wt,
                "kutipan": q,
                "alasan": str(item.get("alasan") or "Pertanyaan menggiring jawaban pasien."),
            })

    # E-3: Pertanyaan bertumpuk (Hybrid: jika AI berjalan normal & bukan sesi pendek, percayai hasil AI
    # termasuk `[]` = 0 pelanggaran; fallback ke regex `count_question_clauses()` HANYA bila AI None/gagal atau sesi pendek)
    ai_e3_available = isinstance(ai_pact_klasifikasi, dict) and bool(ai_pact_klasifikasi) and not is_short
    compounded: list[dict[str, Any]] = []
    if ai_e3_available:
        raw_ai_compounded = raw_e.get("pertanyaan_bertumpuk")
        ai_comp_items = raw_ai_compounded if isinstance(raw_ai_compounded, list) else []
        seen_comp_turns: set[str] = set()
        for item in ai_comp_items:
            if not isinstance(item, dict):
                continue
            q = str(item.get("kutipan") or "").strip()
            claimed_turn = str(item.get("kode_giliran") or "").strip() or None
            raw_topics = item.get("topik_berbeda")
            topics = [str(t).strip() for t in (raw_topics or []) if str(t).strip()] if isinstance(raw_topics, list) else []

            ok, kg, _, wt = verify_quote_fuzzy(q, clean_rows, claimed_turn_code=claimed_turn)
            if not ok:
                log_audit.append(
                    f"[PaCT-E] E-3 klaim pertanyaan bertumpuk DITOLAK (kode_giliran={claimed_turn}, kutipan='{q[:80]}')."
                )
                continue
            if len(topics) < 2:
                log_audit.append(
                    f"[PaCT-E] E-3 klaim pada {kg} diabaikan karena topik_berbeda < 2 ({topics})."
                )
                continue

            if kg and kg.upper() not in question_turn_codes:
                question_turn_codes.add(kg.upper())
                question_turns.append({
                    "kode_giliran": kg,
                    "waktu_detik": wt or 0,
                    "jumlah_klausa": len(topics),
                    "kutipan": q[:200],
                })
            if kg and kg.upper() not in seen_comp_turns:
                seen_comp_turns.add(kg.upper())
                compounded.append({
                    "kode_giliran": kg,
                    "waktu_detik": wt or 0,
                    "jumlah_klausa": len(topics),
                    "topik_berbeda": topics,
                    "kutipan": q,
                })
    else:
        compounded = list(e_rule["compounded_turns"])
        log_audit.append(
            f"[PaCT-E] E-3 fallback ke deteksi rule-based (count_question_clauses) karena AI tidak tersedia/sesi pendek "
            f"(temuan={len(compounded)})."
        )

    total_q = len(question_turns)
    leading_ratio = (len(valid_leading) / total_q) if total_q > 0 else 1.0
    e2_ok = total_q >= 1 and leading_ratio <= 0.10
    kriteria_all.append({
        "kode": "E-2",
        "pilar": "E",
        "kategori": "Komunikasi Efektif",
        "parameter": "Pertanyaan Tidak Menggiring",
        "status": "terpenuhi" if e2_ok else "tidak_terpenuhi",
        "skor_poin": 25.0 if e2_ok else 0.0,
        "maks_poin": 25.0,
        "kutipan": (
            valid_leading[0]["kutipan"]
            if valid_leading
            else (question_turns[0]["kutipan"] if question_turns else "")
        ),
        "kutipan_ditolak": False,
        "kode_giliran": (
            valid_leading[0]["kode_giliran"]
            if valid_leading
            else (question_turns[0]["kode_giliran"] if question_turns else None)
        ),
        "waktu_detik": (
            valid_leading[0]["waktu_detik"]
            if valid_leading
            else (question_turns[0]["waktu_detik"] if question_turns else None)
        ),
        "alasan": (
            "Tidak ada pertanyaan mahasiswa yang terdeteksi."
            if total_q == 0
            else (
                f"{len(valid_leading)} dari {total_q} giliran bertanya bersifat menggiring ({round(leading_ratio * 100)}%, batas ≤10%)."
            )
        ),
    })

    compounded_ratio = (len(compounded) / total_q) if total_q > 0 else 1.0
    e3_ok = total_q >= 1 and compounded_ratio <= 0.10
    kriteria_all.append({
        "kode": "E-3",
        "pilar": "E",
        "kategori": "Komunikasi Efektif",
        "parameter": "Tidak Ada Pertanyaan Bertumpuk",
        "status": "terpenuhi" if e3_ok else "tidak_terpenuhi",
        "skor_poin": 25.0 if e3_ok else 0.0,
        "maks_poin": 25.0,
        "kutipan": (
            compounded[0]["kutipan"]
            if compounded
            else (question_turns[0]["kutipan"] if question_turns else "")
        ),
        "kutipan_ditolak": False,
        "kode_giliran": (
            compounded[0]["kode_giliran"]
            if compounded
            else (question_turns[0]["kode_giliran"] if question_turns else None)
        ),
        "waktu_detik": (
            compounded[0]["waktu_detik"]
            if compounded
            else (question_turns[0]["waktu_detik"] if question_turns else None)
        ),
        "alasan": (
            "Tidak ada pertanyaan mahasiswa yang terdeteksi."
            if total_q == 0
            else (
                f"{len(compounded)} dari {total_q} giliran bertanya memuat pertanyaan bertumpuk "
                f"({round(compounded_ratio * 100)}%, batas ≤10%)."
            )
        ),
    })

    # E-4: Kata awam / bebas jargon (Hybrid: Lapis 1 scan + (a) giliran sebelumnya / (b) padanan kamus / (c) kontekstual Gemini)
    ai_jargon_explanations = (
        raw_e.get("penjelasan_jargon")
        if isinstance(raw_e.get("penjelasan_jargon"), list)
        else []
    )
    term_occurrences: list[dict[str, Any]] = []
    unexplained: list[dict[str, Any]] = []
    explained_terms_seen: set[str] = set()

    for occ in e_rule["jargon_scanned"]:
        istilah = str(occ["istilah"])
        istilah_key = istilah.lower()
        pencarian_keys = {p.lower() for p in (occ.get("pencarian") or [istilah_key])}
        pencarian_keys.add(istilah_key)
        kode = str(occ["kode_giliran"])
        idx0 = int(occ["indeks_giliran"])
        waktu = int(occ["waktu_detik"])

        # (a) Sudah dijelaskan pada giliran sebelumnya
        if istilah_key in explained_terms_seen:
            term_occurrences.append({
                "istilah": istilah,
                "dijelaskan": True,
                "sumber": "giliran_sebelumnya",
                "alasan": "Sudah dijelaskan pada giliran sebelumnya.",
                "kode_giliran": kode,
                "waktu_detik": waktu,
            })
            continue

        # (b) Ada padanan kamus / kata penjelas eksplisit di giliran yang sama
        if occ.get("ada_padanan_kamus_giliran_sama"):
            explained_terms_seen.add(istilah_key)
            term_occurrences.append({
                "istilah": istilah,
                "dijelaskan": True,
                "sumber": "kamus_giliran_sama",
                "alasan": "Disertai padanan awam/penjelasan pada giliran yang sama.",
                "kode_giliran": kode,
                "waktu_detik": waktu,
            })
            continue

        # (c) Gemini melaporkan dijelaskan_kontekstual=True dengan kutipan lolos verify_quote_fuzzy di sekitar giliran tersebut (idx-1..idx+1)
        nearby_rows = clean_rows[max(0, idx0 - 1) : min(len(clean_rows), idx0 + 2)]
        contextual_verified = False
        contextual_quote = ""
        contextual_turn: str | None = None

        for exp in ai_jargon_explanations:
            if not isinstance(exp, dict):
                continue
            exp_term = str(exp.get("istilah") or "").strip().lower()
            if exp_term not in pencarian_keys:
                continue
            if not bool(exp.get("dijelaskan_kontekstual")):
                continue
            exp_quote = str(exp.get("kutipan") or "").strip()
            exp_turn = str(exp.get("kode_giliran") or "").strip() or None
            ok, kg, _, _ = verify_quote_fuzzy(exp_quote, nearby_rows, claimed_turn_code=exp_turn)
            if ok:
                contextual_verified = True
                contextual_quote = exp_quote
                contextual_turn = kg
                log_audit.append(
                    f"[PaCT-E] E-4 istilah '{istilah}' ({kode}) terverifikasi dijelaskan kontekstual pada {kg}."
                )
                break
            else:
                log_audit.append(
                    f"[PaCT-E] E-4 klaim penjelasan kontekstual untuk '{istilah}' DITOLAK "
                    f"(kode_giliran={exp_turn}, sekitar={kode}, kutipan='{exp_quote[:80]}')."
                )

        if contextual_verified:
            explained_terms_seen.add(istilah_key)
            term_occurrences.append({
                "istilah": istilah,
                "dijelaskan": True,
                "sumber": "kontekstual_gemini_terverifikasi",
                "alasan": f"Dijelaskan secara kontekstual pada {contextual_turn}.",
                "kode_giliran": contextual_turn or kode,
                "waktu_detik": waktu,
                "kutipan_penjelasan": contextual_quote,
            })
        else:
            un_occ = {
                "istilah": istilah,
                "dijelaskan": False,
                "padanan_diharapkan": occ.get("padanan_diharapkan") or [],
                "kode_giliran": kode,
                "waktu_detik": waktu,
                "kutipan": occ.get("kutipan") or "",
            }
            term_occurrences.append(un_occ)
            unexplained.append(un_occ)

    total_terms = len(term_occurrences)
    explained_terms = sum(1 for o in term_occurrences if o["dijelaskan"])
    if total_terms == 0:
        e4_ok = True
        e4_ratio = 1.0
        e4_note = "tidak ada istilah medis"
    else:
        e4_ratio = explained_terms / total_terms
        e4_ok = e4_ratio >= 0.80
        e4_note = f"{explained_terms}/{total_terms} istilah dijelaskan ({round(e4_ratio * 100)}%)"

    kriteria_all.append({
        "kode": "E-4",
        "pilar": "E",
        "kategori": "Komunikasi Efektif",
        "parameter": "Kata Awam (Bebas Jargon)",
        "status": "terpenuhi" if e4_ok else "tidak_terpenuhi",
        "skor_poin": 25.0 if e4_ok else 0.0,
        "maks_poin": 25.0,
        "kutipan": unexplained[0]["kutipan"] if unexplained else "",
        "kutipan_ditolak": False,
        "kode_giliran": unexplained[0]["kode_giliran"] if unexplained else None,
        "waktu_detik": unexplained[0]["waktu_detik"] if unexplained else None,
        "alasan": (
            "Tidak ada istilah medis rumit dari kamus yang dipakai (terpenuhi)."
            if not term_occurrences
            else f"Istilah medis dijelaskan: {e4_note} (syarat minimal 80%)."
        ),
    })

    # Kontraproduktif Tool E (-25, min 0)
    contra_e = _extract_contra_obj(raw_e)
    e_contra_ok = False
    e_contra_q = str(contra_e.get("kutipan") or "").strip()
    e_contra_t = str(contra_e.get("kode_giliran") or "").strip() or None
    if contra_e.get("terjadi"):
        e_contra_ok, e_c_code, _, _ = verify_quote_fuzzy(
            e_contra_q, clean_rows, claimed_turn_code=e_contra_t
        )
        if e_contra_ok:
            log_audit.append(f"[PaCT-E] Perilaku kontraproduktif (ketus/menggurui) pada {e_c_code}: penalti -25 poin.")
        else:
            log_audit.append(f"[PaCT-E] Klaim kontraproduktif DITOLAK (kode_giliran={e_contra_t}).")

    e_passed = sum(1 for ok in (e1_ok, e2_ok, e3_ok, e4_ok) if ok)
    skor_e = float(max(0, (25 * e_passed) - (25 if e_contra_ok else 0)))
    lvl_e_num, lvl_e_lbl = pact_level_info(skor_e)
    e_notes: list[str] = []
    if is_short:
        e_notes.append("sesi terlalu pendek")
    elif total_q < 3 or (0 < len(term_occurrences) < 3):
        e_notes.append("berdasar data terbatas")
    if not term_occurrences:
        e_notes.append("tidak ada istilah medis")
    if e_contra_ok:
        e_notes.append("pengurangan sikap kurang mendukung (-25)")

    tool_scores["E"] = skor_e
    tools_detail["E"] = {
        "kode": "E",
        "nama": PACT_TOOL_META["E"]["nama"],
        "indikator": PACT_TOOL_META["E"]["indikator"],
        "skor": skor_e,
        "skor_tampil": int(round(skor_e)),
        "skala_level": lvl_e_num,
        "label_level": lvl_e_lbl,
        "alasan": (
            f"{e_passed} dari 4 kriteria komunikasi efektif terpenuhi"
            + (f" ({'; '.join(e_notes)})." if e_notes else ".")
        ),
        "kutipan": (
            valid_transitions[0]["kutipan"]
            if valid_transitions
            else (question_turns[0]["kutipan"] if question_turns else "")
        ),
        "bukti_giliran": list(
            dict.fromkeys(
                [t["kode_giliran"] for t in valid_transitions[:2]]
                + [u["kode_giliran"] for u in unexplained[:2]]
            )
        ),
        "catatan": ", ".join(e_notes) if e_notes else None,
        "kontraproduktif": e_contra_ok,
    }
    log_audit.append(
        f"[PaCT-E] E-1={e1_ok}, E-2={e2_ok}, E-3={e3_ok}, E-4={e4_ok} ({e4_note}), "
        f"kontraproduktif={e_contra_ok} -> skor {skor_e:.0f} ({lvl_e_lbl})."
    )

    # =========================================================================
    # LAPIS 4: SKOR KOMUNIKASI TOTAL (Rata-rata Tool yang dapat dinilai; syarat >= 3 Tool)
    # =========================================================================
    assessed = [v for v in tool_scores.values() if v is not None]
    assessed_count = len(assessed)
    if is_short or assessed_count < 3:
        skor_kom_mentah = None
        skor_kom_tampil = None
        catatan_global = (
            "Sesi terlalu singkat (kurang dari 5 giliran valid): hanya aspek Membangun Koneksi dan Komunikasi Efektif yang dapat dinilai."
            if is_short
            else f"Baru {assessed_count} dari 5 aspek komunikasi yang dapat dinilai (minimal 3 aspek)."
        )
        log_audit.append(f"[PaCT-TOTAL] {catatan_global}")
    else:
        skor_kom_mentah = round(sum(assessed) / assessed_count, 2)
        skor_kom_tampil = int(round(skor_kom_mentah))
        catatan_global = (
            f"Rata-rata dari {assessed_count} aspek komunikasi yang dapat dinilai."
            if assessed_count < 5
            else None
        )
        log_audit.append(
            f"[PaCT-TOTAL] {assessed_count}/5 Tool dinilai -> mentah={skor_kom_mentah:.2f}, "
            f"tampil={skor_kom_tampil} ({communication_overall_level(skor_kom_tampil)})."
        )

    pelanggaran_jargon = [
        {
            "istilah": u["istilah"],
            "padanan_diharapkan": u.get("padanan_diharapkan") or [],
            "kode_giliran": u.get("kode_giliran"),
            "tool": "E",
        }
        for u in unexplained
    ]

    return {
        "skor_tool_a": tool_scores["A"],
        "skor_tool_b": tool_scores["B"],
        "skor_tool_c": tool_scores["C"],
        "skor_tool_d": tool_scores["D"],
        "skor_tool_e": tool_scores["E"],
        "skor_komunikasi_mentah": skor_kom_mentah,
        "skor_komunikasi_tampil": skor_kom_tampil,
        "level_komunikasi": communication_overall_level(skor_kom_tampil),
        "jumlah_tool_dinilai": assessed_count,
        "detail_pact": {
            "case_category": norm_category,
            "jendela_pembukaan_tool_a": opening_codes,
            "tools": tools_detail,
            "kriteria": kriteria_all,
            "jargon_terdeteksi": term_occurrences,
            "pelanggaran_jargon": pelanggaran_jargon,
            "pertanyaan_menggiring": valid_leading,
            "pertanyaan_bertumpuk": compounded,
            "kejadian_tool_b": b_event_results,
            "kejadian_tool_c": c_event_results,
            "skor_komunikasi_mentah": skor_kom_mentah,
            "skor_komunikasi_tampil": skor_kom_tampil,
            "level_komunikasi": communication_overall_level(skor_kom_tampil),
            "jumlah_tool_dinilai": assessed_count,
            "catatan": catatan_global,
        },
        "log_audit": log_audit,
    }
