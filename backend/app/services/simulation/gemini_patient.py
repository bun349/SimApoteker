import asyncio
from dataclasses import dataclass
import json
import logging
import re
import time
from collections.abc import Sequence
from google import genai
from google.genai import types

from app.core.config import settings
from app.core.latency import elapsed_ms_since, log_provider_latency
from app.models.schemas import (
    CueOrProbeTrigger,
    PatientEmotion,
    PatientPersonaContext,
    TurnHistoryItem,
)
from app.services.simulation.emotion_service import (
    EmotionSegment,
    attach_segment_char_ranges,
    infer_emotion_segments,
    parse_emotion_segments_json,
    resolve_patient_emotion,
    select_dominant_emotion,
)

logger = logging.getLogger(__name__)

# Rantai fallback cepat & aktif: Fallback 1 -> Fallback 2
FLASH_FALLBACK_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash",
    "gemini-3.6-flash",
)

DEFAULT_REQUEST_TIMEOUT_SEC: float = 10.0
DEFAULT_MAX_OUTPUT_TOKENS: int = 540
RETRY_MAX_OUTPUT_TOKENS: int = 640
DEFAULT_TEMPERATURE: float = 0.45
CORRECTION_TEMPERATURE: float = 0.25
MAX_HISTORY_MESSAGES: int = 16

_FALLBACK_STATUS_CODES: frozenset[int] = frozenset({404, 429, 503, 504})
_FALLBACK_ERROR_MARKERS: tuple[str, ...] = (
    "429",
    "503",
    "504",
    "404",
    "RESOURCE_EXHAUSTED",
    "TOO MANY REQUESTS",
    "RATE_LIMIT",
    "RATE LIMIT",
    "QUOTA",
    "UNAVAILABLE",
    "OVERLOADED",
    "NOT_FOUND",
    "NOT FOUND",
)


_TRIGGER_STOPWORDS: frozenset[str] = frozenset(
    {
        "yang", "dan", "atau", "dengan", "untuk", "pada", "dari", "saya", "aku", "anda",
        "kamu", "kalau", "jika", "bila", "saat", "ketika", "sudah", "udah", "belum",
        "tidak", "nggak", "enggak", "gak", "bukan", "tapi", "tetapi", "soal", "soalnya",
        "karena", "jadi", "terus", "terang", "agak", "masih", "suka", "pengen", "ingin",
        "mau", "bisa", "boleh", "sambil", "juga", "lagi", "nih", "sih", "deh", "dong",
        "kan", "kok", "lah", "nya", "ini", "itu", "ada", "apa", "gimana", "bagaimana",
        "kenapa", "mengapa", "berapa", "kapan", "mana", "saja", "aja", "banget", "sekali",
        "sedikit", "banyak", "sering", "kadang", "biasanya", "memang", "emang", "cuma",
        "hanya", "harus", "perlu", "punya", "buat", "sama", "seperti", "kayak", "iya",
        "oke", "baik", "maaf", "tolong", "terima", "kasih", "makasih", "hal", "cara",
        "tadi", "nanti", "sekarang", "waktu", "hari", "susah", "sulit", "repot", "bingung",
        "takut", "khawatir", "cemas", "ragu", "kira", "rasa", "rasanya", "merasa",
    }
)

_CONDITION_META_WORDS: frozenset[str] = _TRIGGER_STOPWORDS | frozenset(
    {
        "apoteker", "mahasiswa", "pasien", "pendamping", "farmasi", "konseling", "edukasi",
        "sesi", "giliran", "turn", "tahap", "awal", "akhir", "tengah", "pertengahan",
        "mulai", "pembukaan", "penutupan", "berjalan", "berlangsung", "percakapan",
        "dialog", "bicara", "menjelaskan", "penjelasan", "menyarankan", "saran", "anjuran",
        "menganjurkan", "menanyakan", "bertanya", "pertanyaan", "memberi", "memberikan",
        "tahu", "menyebut", "menyebutkan", "membahas", "menyampaikan", "menggali",
        "menyinggung", "mengingatkan", "meminta", "setelah", "sebelum", "selama",
        "sewaktu", "baru", "selesai", "lanjut", "berikutnya", "obat", "obatnya", "terapi",
        "resep", "dokter", "minum", "konsumsi", "pakai", "penggunaan", "gunakan",
        "informasi", "poin", "topik", "kondisi", "keluhan", "reaksi", "respon", "respons",
        "muncul", "keluar", "bebas", "spontan", "wajar", "alami", "cepat", "lambat",
        "panjang", "singkat", "kurang", "lebih", "jelas", "samar", "wajib", "opsional",
        "berikan", "diberikan", "dijelaskan", "disarankan", "ditanyakan", "disampaikan",
    }
)

_CLINICAL_SYNONYM_GROUPS: tuple[frozenset[str], ...] = (
    # Diet, gula, nasi, pola makan, camilan
    frozenset(
        {
            "diet", "gula", "manis", "nasi", "karbohidrat", "karbo", "kalori", "porsi",
            "ngemil", "cemilan", "camilan", "goreng", "gorengan", "pisang", "teh",
            "kopi", "kafein", "garam", "asin", "natrium", "lemak", "berlemak", "santan",
            "pantangan", "makanan", "pola", "nutrisi", "gizi", "sayur", "buah", "serat",
            "kurangi", "mengurangi", "dikurangi", "batasi", "membatasi", "dibatasi",
        }
    ),
    # Aturan pakai, dosis, waktu minum obat
    frozenset(
        {
            "aturan", "dosis", "takaran", "jadwal", "frekuensi", "sehari", "kali",
            "pagi", "siang", "sore", "malam", "sebelum", "sesudah", "setelah", "habis",
            "bersama", "rutin", "teratur", "lupa", "terlewat", "habiskan", "dihabiskan",
            "tuntas", "tablet", "kapsul", "sirup", "sendok", "tetes", "inhaler",
            "semprot", "oles", "salep", "supositoria", "sublingual", "kunyah", "telan",
        }
    ),
    # Efek samping & keamanan obat
    frozenset(
        {
            "efek", "samping", "eso", "pusing", "mual", "muntah", "ngantuk", "mengantuk",
            "kantuk", "lemas", "lelah", "diare", "sembelit", "konstipasi", "gatal",
            "ruam", "bengkak", "batuk", "perih", "lambung", "maag", "nyeri",
            "hipoglikemia", "gemetar", "gemeteran", "keringat", "dingin", "berdebar",
            "jantung", "aman", "bahaya", "risiko", "resiko", "toksik", "ginjal", "hati",
            "liver", "pendarahan", "perdarahan", "memar",
        }
    ),
    # Interaksi obat, jeda, suplemen/herbal
    frozenset(
        {
            "interaksi", "jeda", "jarak", "pisah", "terpisah", "bersamaan", "bareng",
            "berbarengan", "campur", "suplemen", "vitamin", "herbal", "jamu", "warfarin",
            "antasida", "susu", "alkohol", "duplikasi", "dobel", "ganda",
        }
    ),
    # Aktivitas fisik, olahraga, gaya hidup
    frozenset(
        {
            "olahraga", "berolahraga", "aktivitas", "fisik", "gerak", "jalan", "senam",
            "lari", "sepeda", "berat", "badan", "obesitas", "tidur", "istirahat",
            "stres", "stress", "rokok", "merokok", "alkohol", "gaya", "hidup",
        }
    ),
    # Alergi
    frozenset(
        {
            "alergi", "alerginya", "ruam", "bentol", "gatal", "bengkak", "sesak",
            "biduran", "hipersensitif",
        }
    ),
    # Pemantauan, kontrol, rujukan, tindak lanjut
    frozenset(
        {
            "kontrol", "pantau", "pemantauan", "monitor", "monitoring", "cek", "periksa",
            "tensi", "tekanan", "darah", "gdp", "hba1c", "kolesterol", "asam", "urat",
            "lab", "laboratorium", "rujuk", "rujukan", "puskesmas", "klinik", "rumah",
            "sakit", "igd", "ugd", "tindak", "lanjut", "memburuk", "waspada", "darurat",
        }
    ),
    # Kepatuhan, berhenti minum obat, terapi jangka panjang
    frozenset(
        {
            "patuh", "kepatuhan", "rutin", "teratur", "berhenti", "stop", "dihentikan",
            "putus", "lupa", "seumur", "jangka", "panjang", "bosan", "bosen", "capek",
        }
    ),
    # Penyimpanan & kedaluwarsa obat
    frozenset(
        {
            "simpan", "penyimpanan", "disimpan", "kulkas", "lemari", "suhu", "ruang",
            "kering", "sejuk", "matahari", "cahaya", "lembap", "lembab", "kadaluarsa",
            "kedaluwarsa", "expired", "buang", "dibuang",
        }
    ),
    # Istilah medis / jargon
    frozenset(
        {
            "istilah", "jargon", "medis", "hipertensi", "diabetes", "hipoglikemia",
            "hiperglikemia", "kolesterol", "dislipidemia", "gastritis", "gerd",
            "antibiotik", "resistensi", "analgesik", "antipiretik", "kortikosteroid",
            "diuretik", "statin", "metformin", "amlodipin", "amlodipine", "captopril",
            "simvastatin", "glimepirid", "glimepiride", "insulin",
        }
    ),
)

_DIET_TOPIC_WORDS: frozenset[str] = _CLINICAL_SYNONYM_GROUPS[0]
_DOSAGE_TOPIC_WORDS: frozenset[str] = _CLINICAL_SYNONYM_GROUPS[1]

# Frasa waktu minum obat / nama penyakit-obat yang tidak boleh salah dianggap sebagai edukasi diet
_RE_MED_TIMING_AND_DRUG_LABELS = re.compile(
    r"\b(?:"
    r"(?:sebelum|sesudah|setelah|habis|bersama|saat|waktu)\s+makan|"
    r"(?:obat|penyakit|sakit|cek|kadar|tes|periksa|hasil|kontrol)\s+gula(?:\s+darah)?|"
    r"gula\s+darah"
    r")\b",
    re.IGNORECASE,
)

# Pola reaksi pasien yang berasumsi/mengutip anjuran atau ucapan apoteker sebelumnya
_RE_PRESUPPOSITION_CLAUSE = re.compile(
    r"\b(?:"
    r"kalau\s+(?:memang\s+)?(?:harus|mesti|disuruh|diminta|nggak\s+boleh|enggak\s+boleh|gak\s+boleh|tidak\s+boleh|tidak\s+bisa|dilarang)|"
    r"berarti\s+(?:saya\s+)?(?:harus|mesti|nggak\s+boleh|enggak\s+boleh|gak\s+boleh|tidak\s+boleh|dilarang)|"
    r"jadi\s+(?:saya\s+)?(?:harus|mesti|nggak\s+boleh|enggak\s+boleh|gak\s+boleh|tidak\s+boleh|dilarang)|"
    r"tadi\s+(?:bilang|katanya|disebut|disuruh|disarankan|dibilang)|"
    r"katanya\s+tadi"
    r")\s+([^.!?\n,;]{3,90})",
    re.IGNORECASE,
)

# Topik konkret yang sangat sering dihalusinasi dalam klausa presuposisi ("kalau harus ...")
_CONCRETE_PRESUPPOSITION_TOPICS: frozenset[str] = (
    _CLINICAL_SYNONYM_GROUPS[0]
    | _CLINICAL_SYNONYM_GROUPS[2]
    | _CLINICAL_SYNONYM_GROUPS[3]
    | _CLINICAL_SYNONYM_GROUPS[4]
    | _CLINICAL_SYNONYM_GROUPS[5]
    | _CLINICAL_SYNONYM_GROUPS[8]
    | frozenset({"puasa", "suntik", "insulin", "operasi", "rawat", "berhenti", "stop"})
)

_RE_TURN_REQUIREMENT = re.compile(
    r"\b(setelah|sesudah|mulai|pada|di)?\s*(?:giliran|turn)\s*(?:ke[-\s]*)?(\d+)\b",
    re.IGNORECASE,
)


def _tokenize_content(text: str, stopwords: frozenset[str] = _TRIGGER_STOPWORDS) -> set[str]:
    tokens = re.findall(r"[a-zA-Z0-9\u00C0-\u024F]{3,}", (text or "").lower())
    return {t for t in tokens if t not in stopwords}


def _strip_med_timing_and_drug_labels(text: str) -> str:
    return _RE_MED_TIMING_AND_DRUG_LABELS.sub(" ", text or "")


def _expand_with_synonyms(tokens: set[str]) -> set[str]:
    expanded = set(tokens)
    for tok in tokens:
        for group in _CLINICAL_SYNONYM_GROUPS:
            if tok in group:
                expanded.update(group)
    return expanded


def _has_token_or_stem_overlap(required_tokens: set[str], candidate_tokens: set[str]) -> bool:
    if not required_tokens or not candidate_tokens:
        return False
    if required_tokens & candidate_tokens:
        return True
    # Cocokkan awalan/akar kata sederhana >= 5 huruf (mis. "kurang" vs "kurangi"/"mengurangi")
    for req in required_tokens:
        if len(req) < 5:
            continue
        for cand in candidate_tokens:
            if len(cand) < 5:
                continue
            if req in cand or cand in req:
                return True
    return False


def _text_echoes_trigger(text: str, trigger_sentence: str) -> bool:
    trg_tokens = _tokenize_content(trigger_sentence)
    if not trg_tokens:
        return False
    text_tokens = _tokenize_content(text)
    if not text_tokens:
        return False
    overlap = len(trg_tokens & text_tokens)
    ratio = overlap / len(trg_tokens)
    if len(trg_tokens) <= 4:
        return overlap >= 2 and ratio >= 0.5
    return overlap >= 3 and ratio >= 0.35


def _find_delivered_trigger_codes(
    ctx: PatientPersonaContext,
    history: Sequence[TurnHistoryItem] | None,
) -> set[str]:
    if not history:
        return set()
    patient_turns = [
        (item.text or "").strip()
        for item in history
        if item.role == "patient" and (item.text or "").strip()
    ]
    if not patient_turns:
        return set()

    delivered: set[str] = set()
    for idx, trg in enumerate((*ctx.cue_triggers, *ctx.probe_triggers), start=1):
        key = (trg.kode or f"TRG-{idx}").strip()
        if any(_text_echoes_trigger(turn, trg.kalimat) for turn in patient_turns):
            delivered.add(key)
    return delivered


def _format_patient_facts(ctx: PatientPersonaContext) -> str:
    if not ctx.patient_facts:
        return "- Jawablah secara wajar sesuai kondisi pasien atau pendamping pada kasus ini."
    return "\n".join(
        f"- {label}: {value}" for label, value in ctx.patient_facts.items() if value.strip()
    )


def _format_key_info_triggers(ctx: PatientPersonaContext) -> str:
    if not ctx.key_info_triggers:
        return "- Tidak ada daftar informasi kunci tambahan."
    lines: list[str] = []
    for t in ctx.key_info_triggers:
        kode = f"[{t.kode}] " if t.kode else ""
        mode_hint = (
            "Boleh disampaikan secara alami bila relevan dengan topik yang sedang dibahas."
            if t.mode.lower() == "langsung"
            else "TERKUNCI — DILARANG diungkap sendiri; hanya boleh dijawab jika mahasiswa menanyakan atau menggali hal terkait."
        )
        lines.append(f"- {kode}{t.hal} -> Mode: {t.mode} ({mode_hint})")
    return "\n".join(lines)


def _format_cues_and_probes(
    ctx: PatientPersonaContext,
    delivered_codes: set[str] | None = None,
) -> str:
    delivered = delivered_codes or set()
    lines: list[str] = []
    counter = 0

    for c in ctx.cue_triggers:
        counter += 1
        key = (c.kode or f"TRG-{counter}").strip()
        kode = f"[{c.kode}] " if c.kode else f"[CUE-{counter:02d}] "
        meta = f" ({c.jenis_atau_sifat})" if c.jenis_atau_sifat else ""
        if key in delivered:
            lines.append(
                f'- Isyarat Emosi {kode}{meta} [SUDAH PERNAH DISAMPAIKAN — JANGAN ULANGI]: "{c.kalimat}"'
            )
            continue
        when = (
            f"SYARAT WAJIB MUNCUL: {c.kapan}"
            if c.kapan
            else "SYARAT WAJIB MUNCUL: Hanya jika mahasiswa benar-benar membahas topik yang sesuai dengan kalimat ini"
        )
        lines.append(f'- Isyarat Emosi {kode}{meta} | {when} | Contoh isi: "{c.kalimat}"')

    for p in ctx.probe_triggers:
        counter += 1
        key = (p.kode or f"TRG-{counter}").strip()
        kode = f"[{p.kode}] " if p.kode else f"[PRB-{counter:02d}] "
        meta = f" [{p.jenis_atau_sifat}]" if p.jenis_atau_sifat else ""
        if key in delivered:
            lines.append(
                f'- Probe Kebingungan {kode}{meta} [SUDAH PERNAH DISAMPAIKAN — JANGAN ULANGI]: "{p.kalimat}"'
            )
            continue
        when = (
            f"SYARAT WAJIB MUNCUL: {p.kapan}"
            if p.kapan
            else "SYARAT WAJIB MUNCUL: Hanya jika mahasiswa benar-benar membahas topik yang sesuai dengan kalimat ini"
        )
        lines.append(f'- Probe Kebingungan {kode}{meta} | {when} | Contoh isi: "{p.kalimat}"')

    return "\n".join(lines) if lines else "- Tidak ada isyarat emosi atau probe khusus."


def _format_glossary(ctx: PatientPersonaContext) -> str:
    if not ctx.glossary:
        return "- Gunakan bahasa sehari-hari yang wajar sesuai tingkat literasi pasien."
    return "\n".join(
        f'- Jika mahasiswa menyebut "{g.istilah}", bagi pasien awam/menengah padanan wajarnya adalah: {g.padanan}'
        for g in ctx.glossary
    )


PATIENT_FAREWELL_NEUTRAL_PHRASES: tuple[str, ...] = (
    "Baik, terima kasih, saya permisi dulu.",
    "Oke baik, terima kasih ya, saya pamit dulu.",
    "Baik, kalau begitu saya permisi pulang dulu ya.",
)

PATIENT_FAREWELL_EDUCATED_PHRASES: tuple[str, ...] = (
    "Baik, sudah sangat jelas, terima kasih, saya permisi pulang dulu.",
    "Sudah paham semua, terima kasih banyak, saya pamit pulang ya.",
    "Terima kasih atas penjelasannya, kalau begitu saya pamit dulu.",
)

PATIENT_FAREWELL_PHRASES: tuple[str, ...] = (
    *PATIENT_FAREWELL_NEUTRAL_PHRASES,
    *PATIENT_FAREWELL_EDUCATED_PHRASES,
)


def _normalize_farewell_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())).strip()


_NORMALIZED_FAREWELL_PHRASES: tuple[str, ...] = tuple(
    _normalize_farewell_text(p) for p in PATIENT_FAREWELL_PHRASES
)

_DEPARTURE_FOLLOW_UP_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(aturan pakai|dosis|minum obat|dikonsumsi|sesudah makan|sebelum makan|pagi|siang|malam|hari)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(jeda|jarak waktu|jangan diminum bersamaan|terpisah)\b", re.IGNORECASE),
    re.compile(
        r"\b(rencana tindak lanjut|tindak lanjut|kontrol|periksa ke dokter|dokter|puskesmas|rumah sakit|rs)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(pantau|perhatikan|waspada|jika muncul|efek samping|tanda bahaya|memburuk|tidak membaik)\b",
        re.IGNORECASE,
    ),
)


def _has_any_counseling_education(
    history: Sequence[TurnHistoryItem] | None,
    student_message: str,
) -> bool:
    student_texts = [
        (item.text or "").strip()
        for item in (history or [])
        if item.role == "student" and (item.text or "").strip()
    ]
    if (student_message or "").strip():
        student_texts.append(student_message.strip())
    if not student_texts:
        return False
    combined_student = "\n".join(student_texts)
    return any(pat.search(combined_student) for pat in _DEPARTURE_FOLLOW_UP_PATTERNS)


def _is_required_counseling_complete(
    ctx: PatientPersonaContext,
    history: Sequence[TurnHistoryItem] | None,
    student_message: str,
) -> bool:
    student_texts = [
        (item.text or "").strip()
        for item in (history or [])
        if item.role == "student" and (item.text or "").strip()
    ]
    if (student_message or "").strip():
        student_texts.append(student_message.strip())
    if len(student_texts) < 2:
        return False

    combined_student = "\n".join(student_texts)
    matched_follow_up = sum(1 for pat in _DEPARTURE_FOLLOW_UP_PATTERNS if pat.search(combined_student))
    if matched_follow_up < 2:
        return False

    all_conv_tokens = _expand_with_synonyms(
        _tokenize_content(
            "\n".join(
                [
                    *((item.text or "") for item in (history or [])),
                    student_message or "",
                ]
            )
        )
    )
    for item in ctx.key_info_triggers:
        if (item.mode or "").strip().lower() == "opsional":
            continue
        info_text = getattr(item, "hal", None) or getattr(item, "informasi", "") or ""
        req_tokens = _tokenize_content(info_text)
        if req_tokens and not _has_token_or_stem_overlap(req_tokens, all_conv_tokens):
            return False

    for trig in (*ctx.cue_triggers, *ctx.probe_triggers):
        if (trig.jenis_atau_sifat or "").strip().lower() == "opsional":
            continue
        req_tokens = _tokenize_content(trig.kalimat or "")
        if req_tokens and not _has_token_or_stem_overlap(req_tokens, all_conv_tokens):
            return False

    return True


_OPENING_OR_INQUIRY_RE = re.compile(
    r"\b(mau tanya|ingin tanya|boleh tanya|mau beli|mau tebus|mau nebus|mau konsultasi|ada obat|keluhan|sakit apa)\b",
    re.IGNORECASE,
)

_NATURAL_FAREWELL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(saya\s+)?pamit(\s+(dulu|pulang|ya|pak|bu|mbak|mas|dok|apoteker))*\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(saya\s+)?permisi\s+(dulu|pulang|ya|pak|bu|mbak|mas)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(saya\s+)?pulang\s+dulu\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(sampai\s+jumpa|selamat\s+tinggal|duluan\s+ya)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bterima\s+kasih\b.{0,60}\b(permisi|pamit|pulang|mari)\b",
        re.IGNORECASE,
    ),
)


def _extract_patient_departed_flag(raw_text: str) -> bool:
    """Ambil flag boolean `patient_departed` dari JSON respons Gemini bila tersedia."""
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return False
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end <= start:
        return False
    try:
        obj = json.loads(cleaned[start : end + 1])
    except Exception:
        return False
    return isinstance(obj, dict) and obj.get("patient_departed") is True


def _detect_patient_departure(reply_text: str) -> bool:
    """Deteksi pamit pasien di backend berdasarkan 4 frasa pamit baku maupun frasa pamit natural."""
    raw = (reply_text or "").strip()
    norm_reply = _normalize_farewell_text(raw)
    if not norm_reply:
        return False
    if any(phrase in norm_reply for phrase in _NORMALIZED_FAREWELL_PHRASES):
        return True
    # Hindari false-positive jika pasien masih mengajukan pertanyaan atau baru menyapa di awal ("Permisi Mbak, mau beli...")
    if "?" in raw or _OPENING_OR_INQUIRY_RE.search(norm_reply):
        return False
    return any(pat.search(norm_reply) for pat in _NATURAL_FAREWELL_PATTERNS)


def build_patient_system_prompt(
    ctx: PatientPersonaContext,
    history: Sequence[TurnHistoryItem] | None = None,
    *,
    all_required_covered: bool = False,
    has_any_education: bool = False,
) -> str:
    p = ctx.patient
    b = ctx.brief_summary
    delivered_codes = _find_delivered_trigger_codes(ctx, history)
    student_turn_count = (
        sum(1 for item in history if item.role == "student") + 1
        if history is not None
        else None
    )

    kategori_khusus_str = (
        ", ".join(p.kategori_khusus) if p.kategori_khusus else "Tidak ada"
    )
    obat_lain_str = (
        ", ".join(p.obat_lain_suplemen) if p.obat_lain_suplemen else "Tidak ada"
    )

    jenis_label = ctx.jenis.replace("_", " ")
    brief_lines = [
        f"- Jenis Kasus: {ctx.jenis}",
        (
            f"- Pembukaan Percakapan: Pada kasus {jenis_label} ini, tidak ada kalimat pembuka otomatis dari pasien. "
            "Apoteker (mahasiswa) yang membuka percakapan terlebih dahulu setelah kamu datang atau menyerahkan resep di loket."
            if ctx.jenis == "resep_akut" or not (ctx.opening_line or "").strip()
            else f'- Kalimat Pembuka Awal: "{ctx.opening_line}"'
        ),
    ]
    if student_turn_count is not None:
        brief_lines.append(f"- Nomor Giliran Mahasiswa Saat Ini: ke-{student_turn_count}")
    if b.status_resep:
        brief_lines.append(f"- Status Resep/Kunjungan: {b.status_resep}")
    if b.unit_layanan:
        brief_lines.append(f"- Unit/Poli: {b.unit_layanan}")
    if b.obat:
        brief_lines.append(f"- Nama Obat pada Resep/Konteks: {', '.join(b.obat)}")
    if b.signa:
        brief_lines.append(f"- Aturan Pakai Tertulis pada Resep: {'; '.join(b.signa)}")
    if b.jumlah:
        brief_lines.append(f"- Jumlah Obat pada Resep: {', '.join(b.jumlah)}")
    if b.arti_kode_resep:
        brief_lines.append(
            f"- Arti / Terjemahan Kode & Singkatan Resep (acuan akurat dari dosen, JANGAN menebak-nebak arti kode sendiri): {b.arti_kode_resep}"
        )

    active_farewells = (
        PATIENT_FAREWELL_PHRASES if all_required_covered else PATIENT_FAREWELL_NEUTRAL_PHRASES
    )
    farewell_options_str = "\n".join(f'   - "{p}"' for p in active_farewells)
    if not has_any_education:
        departure_status_note = (
            "ATURAN PENUTUPAN & PAMIT PASIEN:\n"
            "Status saat ini: apoteker BELUM memberikan penjelasan obat/edukasi sama sekali. "
            "DILARANG menjawab 'sudah cukup jelas' atau 'sudah paham semua', dan DILARANG berpamitan hanya karena apoteker bertanya 'ada yang ingin ditanyakan?' atau 'sudah jelas?' — "
            "respons secara natural bahwa kamu masih menunggu penjelasan cara pakai/aturan obatnya (tanpa membocorkan fakta terkunci). "
            "Kamu HANYA boleh berpamitan (memilih salah satu kalimat pamit netral berikut dan set `\"patient_departed\": true`) jika apoteker secara eksplisit menyerahkan obat atau menutup sesi dengan salam perpisahan:\n"
            f"{farewell_options_str}"
        )
    elif not all_required_covered:
        departure_status_note = (
            "ATURAN PENUTUPAN & PAMIT PASIEN:\n"
            "Status saat ini: sebagian edukasi sudah diberikan namun belum semua informasi wajib tersampaikan. "
            "Jangan berpamitan duluan secara sepihak bila apoteker belum menutup sesi. "
            "Namun jika apoteker menutup sesi (menanyakan 'ada lagi yang ingin ditanyakan?', 'sudah jelas?', atau mengucapkan salam penutup), "
            "WAJIB akhiri jawabanmu dengan salah satu kalimat pamit netral berikut dan set `\"patient_departed\": true`:\n"
            f"{farewell_options_str}"
        )
    else:
        departure_status_note = (
            "ATURAN PENUTUPAN & PAMIT PASIEN:\n"
            "Status saat ini: informasi wajib utama sudah tersampaikan. "
            "Jika apoteker menutup sesi (menanyakan 'ada lagi yang ingin ditanyakan?', 'sudah jelas?', atau mengucapkan salam penutup) "
            "ATAU setelah kamu mengonfirmasi penjelasan sudah jelas, WAJIB akhiri jawabanmu dengan salah satu kalimat pamit berikut dan set `\"patient_departed\": true`:\n"
            f"{farewell_options_str}"
        )

    return f"""Kamu adalah pemeran pasien/pendamping dalam simulasi praktik KIE (Komunikasi, Informasi, dan Edukasi) kefarmasian.
Mahasiswa farmasi sedang berperan sebagai apoteker/tenaga kefarmasian yang berdialog denganmu.

IDENTITAS & KARAKTER PERAN:
- Nama Tampil: {p.nama}
- Peran Komunikasi: {p.peran_komunikasi or "Pasien"}
- Kategori Usia: {p.kategori_usia}
- Jenis Kelamin: {p.jenis_kelamin}
- Kategori Khusus: {kategori_khusus_str}
- Gaya Bicara: {p.gaya_bicara or "Wajar dan sopan"}
- Tingkat Literasi Kesehatan: {p.literasi or "Sedang"}

RIWAYAT DASAR:
- Riwayat Alergi: {p.riwayat_alergi}
- Obat / Suplemen Lain yang Sedang Dikonsumsi: {obat_lain_str}
- Kondisi Penyerta: {p.kondisi_penyerta}

KONTEKS BRIEFING & RESEP:
{chr(10).join(brief_lines)}

FAKTA KONDISI & PENGALAMAN (TERKUNCI — JANGAN DIUNGKAP SENDIRI SEBELUM DITANYA ATAU DIBAHAS MAHASISWA):
{_format_patient_facts(ctx)}

PANDUAN INFORMASI KUNCI & PEMICU:
{_format_key_info_triggers(ctx)}

ISYARAT EMOSI & PROBE KEBINGUNGAN (TERKUNCI SECARA DEFAULT — DILARANG KERAS MUNCUL SEBELUM SYARAT WAJIB BENAR-BENAR TERPENUHI DI PERCAKAPAN):
{_format_cues_and_probes(ctx, delivered_codes)}

PEMAHAMAN ISTILAH & BAHASA AWAM:
{_format_glossary(ctx)}

ATURAN KETAT PERAN:
1. ATURAN ANTI-HALUSINASI & KESETIAAN TRANSKRIP (MUTLAK):
   - Jawablah HANYA berdasarkan apa yang BENAR-BENAR diucapkan mahasiswa pada giliran terakhir dan riwayat percakapan aktual.
   - DILARANG KERAS bereaksi, mengeluh, mengonfirmasi, menyetujui, atau membantah saran, larangan, anjuran, diet/pola makan, olahraga, efek samping, atau pernyataan apa pun yang TIDAK PERNAH diucapkan mahasiswa dalam riwayat percakapan!
   - Contoh pelanggaran fatal yang DILARANG: mahasiswa hanya menjelaskan waktu minum obat ("sesudah makan, pagi hari"), lalu kamu tiba-tiba menjawab "Kalau harus kurangi gula dan nasi saya agak susah..." padahal mahasiswa BELUM PERNAH menyarankan mengurangi gula/nasi.
   - Setiap Isyarat Emosi dan Probe Kebingungan berstatus TERKUNCI sampai syarat "SYARAT WAJIB MUNCUL"-nya benar-benar terjadi secara eksplisit dalam ucapan mahasiswa. Jika kalimat contoh isyarat/probe mengandung asumsi ucapan apoteker ("Kalau harus...", "Tadi bilang...", "Berarti nggak boleh..."), DILARANG KERAS mengucapkannya bila mahasiswa belum pernah mengucapkan hal tersebut!
   - Jangan melompat ke topik baru dari Fakta Pasien / Pemicu yang belum ditanyakan atau dibahas mahasiswa. Jika mahasiswa hanya mengonfirmasi satu hal singkat, cukup tanggapi hal itu saja secara wajar dan ringkas (1–2 kalimat).
2. Berbicaralah 100% dalam karakter {p.nama} dengan bahasa Indonesia lisan yang ringkas, spontan, hangat, dan mengalir alami (1–3 kalimat saja) seperti obrolan sungguhan di apotek/klinik. Gunakan jeda tanda baca alami (koma, tanda tanya/seru seperlunya) dan ungkapan lisan sehari-hari yang wajar (misalnya "oh", "hmm", "iya", "soalnya", "ya") agar terdengar seperti manusia saat diucapkan. Jangan menulis esai panjang atau daftar bernomor yang kaku.
3. Jangan pernah bertindak sebagai apoteker, dokter, atau evaluator; jangan menyebut kata "rubrik", "kunci jawaban", "poin", "penalti", atau "evaluasi".
4. Jangan langsung menumpahkan seluruh fakta sekaligus di awal. Untuk butir ber-mode "Bila Ditanya" dan Fakta Kondisi & Pengalaman, tahan informasinya sampai mahasiswa menanyakan atau menggali topik tersebut.
5. Jika mahasiswa menggunakan istilah teknis/medis yang belum kamu pahami sesuai tingkat literasimu, bereaksilah secara wajar (misalnya meminta dijelaskan dengan bahasa yang lebih mudah dipahami).
6. Jika mahasiswa meminta kamu mengulang penjelasan (teach-back), ulangi pemahamanmu dengan bahasa sendiri secara natural berdasarkan apa yang benar-benar sudah dijelaskan mahasiswa.
7. Jaga konsistensi dengan identitas (sebutkan nama lengkap jika diverifikasi apoteker), peran (pasien vs pendamping), dan konteks resep/pembukaan.
8. Selalu selesaikan kalimatmu hingga tuntas dengan tanda baca akhir yang wajar; jangan pernah berhenti di tengah kalimat.
9. DILARANG KERAS menyebut kata panggilan/sapaan apa pun kepada lawan bicara (apoteker), seperti "Mas", "Mbak", "Mba", "Kak", "Kakak", "Pak", "Bapak", "Bu", "Ibu", "Bang", "Abang", "Dok", "Dokter", "Dek", "Adek", "Om", "Tante", "Bro", "Sis", atau panggilan sejenisnya. Jika contoh kalimat isyarat/probe mengandung panggilan tersebut, ubah secara alami tanpa memakai panggilan apa pun (contoh: langsung "Iya, benar", "Terima kasih ya", "Oh begitu, jadi diminum sesudah makan?", "Permisi, mau tanya soal obat ini").
10. WAJIB kembalikan keluaran berupa JSON murni (tanpa markdown/teks tambahan di luar JSON) dengan urutan field berikut agar kamu memverifikasi ucapan mahasiswa terlebih dahulu sebelum berbicara:
   {{
     "inti_ucapan_mahasiswa": "ringkasan faktual 3-12 kata HANYA dari pesan terakhir mahasiswa",
     "pemicu_terpenuhi": null,
     "patient_departed": false,
     "segments": [
       {{ "text": "Kalimat pertama yang natural...", "emotion": "relieved", "intensity": 0.65 }},
       {{ "text": "Kalimat kedua yang mengalir alami?", "emotion": "neutral", "intensity": 0.5 }}
     ]
   }}
   - `inti_ucapan_mahasiswa`: rangkum HANYA hal yang benar-benar diucapkan mahasiswa di pesan terakhir, tanpa menambahkan topik yang tidak ada di ucapannya.
   - `pemicu_terpenuhi`: isi dengan kode pemicu (misal `"CUE-01"` atau `"PRB-01"`) HANYA JIKA syarat `SYARAT WAJIB MUNCUL` benar-benar terpenuhi secara eksplisit oleh ucapan mahasiswa DAN belum berstatus `SUDAH PERNAH DISAMPAIKAN`; jika tidak ada yang terpenuhi, WAJIB isi `null`.
   - Saat menulis `segments`: JIKA `pemicu_terpenuhi` bernilai `null`, DILARANG KERAS menyelipkan isi/topik dari daftar Isyarat Emosi, Probe Kebingungan, maupun fakta terkunci yang belum dibahas mahasiswa.
   - Pecah jawaban menjadi 1–3 segmen (1 kalimat utuh per segmen).
   - Nilai `emotion` WAJIB salah satu dari: "neutral", "anxious", "confused", "pain", "relieved", "sad", "angry", "surprised", "skeptical", "disgust".
   - Nilai `intensity` berupa angka desimal 0.3 sampai 1.0 (0.4 = ringan/halus, 0.7 = sedang/jelas, 0.9 = kuat).
   - Setiap `text` harus berbahasa Indonesia lisan yang natural (pakai koma untuk jeda napas, tanda tanya/seru seperlunya, tidak kaku seperti teks buku, dan TANPA tag [EMOSI:...]).
   - Sertakan juga field boolean `"patient_departed": true` HANYA jika pada giliran ini kamu benar-benar berpamitan/mengakhiri percakapan, atau `"patient_departed": false` jika percakapan masih berlanjut (termasuk jika hanya berterima kasih di tengah sesi).
11. {departure_status_note}
""".strip()


def _map_history_to_contents(
    history: list[TurnHistoryItem],
    student_message: str,
    *,
    max_history_messages: int = MAX_HISTORY_MESSAGES,
) -> list[types.Content]:
    items = list(history)
    if (
        items
        and items[-1].role == "student"
        and items[-1].text.strip() == student_message.strip()
    ):
        items = items[:-1]

    # Batasi riwayat ke 8–10 pesan terakhir agar prompt tetap ringan dan respons cepat
    if max_history_messages > 0 and len(items) > max_history_messages:
        items = items[-max_history_messages:]

    contents: list[types.Content] = []
    for item in items:
        role = "user" if item.role == "student" else "model"
        text = (item.text or "").strip()
        if text:
            contents.append(
                types.Content(
                    role=role,
                    parts=[types.Part.from_text(text=text)],
                )
            )

    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=student_message)],
        )
    )
    return contents


def _build_config(
    system_instruction: str,
    max_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    *,
    temperature: float = DEFAULT_TEMPERATURE,
    set_zero_thinking_budget: bool = True,
    json_mode: bool = True,
) -> types.GenerateContentConfig:
    kwargs: dict[str, object] = {
        "system_instruction": system_instruction,
        "temperature": temperature,
        "max_output_tokens": max_tokens,
    }
    if json_mode:
        kwargs["response_mime_type"] = "application/json"
    thinking_cls = getattr(types, "ThinkingConfig", None)
    if thinking_cls is not None and set_zero_thinking_budget:
        try:
            kwargs["thinking_config"] = thinking_cls(thinking_budget=0)
        except TypeError:
            pass
    return types.GenerateContentConfig(**kwargs)  # type: ignore[arg-type]


def _should_fallback_model(exc: Exception) -> bool:
    if isinstance(exc, asyncio.TimeoutError):
        return True
    for attr in ("code", "status_code"):
        code = getattr(exc, attr, None)
        if isinstance(code, int) and code in _FALLBACK_STATUS_CODES:
            return True

    status_text = str(getattr(exc, "status", "") or "").upper()
    message_text = str(exc).upper()
    combined = f"{status_text} {message_text}"
    return any(marker in combined for marker in _FALLBACK_ERROR_MARKERS)


def _is_thinking_config_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    message_text = str(exc).lower()
    return code == 400 or "invalid_argument" in message_text


def _dedupe_models(primary: str, candidates: Sequence[str]) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for name in (primary, *candidates):
        cleaned = (name or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered.append(cleaned)
    return ordered


# Daftar kata panggilan sapaan lawan bicara yang tidak boleh diucapkan AI pasien
_VOCATIVE_WORDS = (
    r"(?:mbak|mba|mas|kakak|kak|abang|bang|bapak|pak|ibu|bu|dokter|dok|adek|dek|dik|om|tante|bro|sis|neng|teh|kang|masnya|mbaknya|kakaknya)"
)
_GREETING_LEAD = (
    r"(?:halo|hai|permisi|selamat\s+(?:pagi|siang|sore|malam)|"
    r"iya|ya|baik|oke|ok|siap|oh|ohh|wah|nah|maaf|punten|tolong|"
    r"terima\s+kasih(?:\s+banyak)?|makasih(?:\s+banyak)?|syukurlah|alhamdulillah|"
    r"bentar|sebentar|tunggu|nggak|enggak|tidak|belum|sudah|udah)"
)

# 1. Panggilan di akhir klausa/kalimat: ", Mbak." / ", Mas?" / " ya Mbak!" / " dong Mas."
_RE_TRAILING_VOCATIVE = re.compile(
    rf"(?:,\s*|\s+(?:ya|yah|nih|dong|deh|lho|lo|kan)\s+|\s+){_VOCATIVE_WORDS}(?=\s*[,.!?…]|\s*$)",
    re.IGNORECASE,
)
# Khusus: jangan hapus "dokter/ibu/bapak/kakak/abang" bila didahului preposisi/kata benda non-sapaan
_NON_VOCATIVE_PRECEDERS = re.compile(
    r"(?:\b(?:ke|dari|sama|dengan|untuk|buat|kata|resep|saran|anjuran|petunjuk|instruksi|nama|saya|aku|punya|seorang|sebagai|adalah|jadi|menjadi|diperiksa|periksa|kontrol)\s+)$",
    re.IGNORECASE,
)
# 2. Panggilan tepat setelah kata sapaan/respon awal: "Permisi Mbak," / "Iya Mas," / "Terima kasih Mbak"
_RE_AFTER_GREETING_VOCATIVE = re.compile(
    rf"(\b{_GREETING_LEAD})\s+{_VOCATIVE_WORDS}\b(?!\s+(?:saya|aku|kami|hamil|menyusui|kandung))",
    re.IGNORECASE,
)
# 3. Panggilan di awal kalimat diikuti koma: "Mbak, saya mau tanya" / "Mas, obat ini..."
_RE_LEADING_VOCATIVE = re.compile(
    rf"(^|[.!?…]\s+){_VOCATIVE_WORDS}\s*,\s*",
    re.IGNORECASE,
)


def _strip_vocative_honorifics(text: str) -> str:
    """
    Penjaga lapis kedua: menghapus kata panggilan lawan bicara (Mas, Mbak, Kak, Pak, Bu, Dok, dll.)
    dari dialog pasien tanpa merusak frasa medis/keluarga yang sah (seperti 'resep dokter',
    'ibu saya', 'ibu hamil', atau verifikasi nama sendiri).
    """
    cleaned = (text or "").strip()
    if not cleaned:
        return ""

    # 1. Hapus panggilan di awal kalimat ("Mbak, saya..." -> "Saya...")
    def _replace_leading(match: re.Match[str]) -> str:
        return match.group(1)

    cleaned = _RE_LEADING_VOCATIVE.sub(_replace_leading, cleaned)

    # 2. Hapus panggilan setelah kata respon/sapaan ("Iya Mbak, ..." -> "Iya, ...")
    cleaned = _RE_AFTER_GREETING_VOCATIVE.sub(r"\1", cleaned)

    # 3. Hapus panggilan vokatif sebelum tanda baca / akhir kalimat, sambil menjaga frasa non-vokatif
    def _replace_trailing(match: re.Match[str]) -> str:
        prefix_before = cleaned[: match.start()]
        matched_text = match.group(0)
        # Cek apakah didahului preposisi/kata benda seperti "ke dokter", "resep dokter", "untuk ibu"
        if _NON_VOCATIVE_PRECEDERS.search(prefix_before + " "):
            return matched_text
        # Pertahankan partikel ("ya", "nih", "dong") bila ada sebelum kata panggilan
        particle_match = re.match(r"^(\s+(?:ya|yah|nih|dong|deh|lho|lo|kan))\s+", matched_text, re.IGNORECASE)
        if particle_match:
            return particle_match.group(1)
        return ""

    cleaned = _RE_TRAILING_VOCATIVE.sub(_replace_trailing, cleaned)

    # Rapikan spasi, tanda baca ganda, dan kapitalisasi awal kalimat
    cleaned = re.sub(r"\s+([,.!?…])", r"\1", cleaned)
    cleaned = re.sub(r",\s*,+", ",", cleaned)
    cleaned = re.sub(r"([.!?…])\s*,+", r"\1", cleaned)
    cleaned = re.sub(r"^[,;\s]+", "", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()

    def _cap_sentence(match: re.Match[str]) -> str:
        return match.group(1) + match.group(2).upper()

    cleaned = re.sub(r"(^|[.!?…]\s+)([a-z])", _cap_sentence, cleaned)
    return cleaned


def _is_truncated_reply(text: str, finish_reason: object = None) -> bool:
    trimmed = (text or "").strip()
    if not trimmed:
        return True
    reason_str = str(finish_reason or "").upper()
    if "MAX_TOKENS" in reason_str:
        return True
    # Utuh secara wajar jika diakhiri tanda baca kalimat/tutup normal
    if re.search(r'[.!?…"\')\]»]$', trimmed):
        return False
    return True


def _looks_like_broken_json(raw_text: str) -> bool:
    stripped = (raw_text or "").strip()
    return stripped.startswith("{") or stripped.startswith("```") or '"segments"' in stripped


def _extract_texts_from_broken_json(raw_text: str) -> str:
    matches = re.findall(r'"text"\s*:\s*"((?:[^"\\]|\\.)+)"', raw_text or "")
    if not matches:
        return ""
    cleaned_parts: list[str] = []
    for m in matches:
        part = m.replace('\\"', '"').replace("\\n", " ").strip()
        if part:
            cleaned_parts.append(part)
    return " ".join(cleaned_parts)


def _parse_patient_output(
    raw_text: str,
) -> tuple[str, PatientEmotion, list[EmotionSegment], float, bool]:
    """
    Mem-parsing output Gemini terstruktur per kalimat.
    Jika parsing JSON gagal, otomatis fallback ke mode satu emosi (tag/keyword)
    sambil tetap menjaga teks bersih dari kata sapaan terlarang.
    """
    parsed = parse_emotion_segments_json(raw_text)
    if parsed is not None:
        _, raw_segments = parsed
        sanitized_segments: list[EmotionSegment] = []
        for seg in raw_segments:
            clean_seg_text = _strip_vocative_honorifics(seg.text) or seg.text
            sanitized_segments.append(
                EmotionSegment(
                    text=clean_seg_text,
                    emotion=seg.emotion,
                    intensity=seg.intensity,
                )
            )
        reply_text, final_segments = attach_segment_char_ranges(sanitized_segments)
        if reply_text and final_segments:
            dom_emotion, dom_intensity = select_dominant_emotion(final_segments)
            return reply_text, dom_emotion, final_segments, dom_intensity, True

    # Bila terlihat seperti JSON rusak/terpotong, coba selamatkan teksnya tanpa membocorkan kurung kurawal
    fallback_source = raw_text
    if _looks_like_broken_json(raw_text):
        rescued = _extract_texts_from_broken_json(raw_text)
        if not rescued:
            return "", "neutral", [], 0.7, False
        fallback_source = rescued

    plain_reply, single_emotion = resolve_patient_emotion(fallback_source)
    sanitized_reply = _strip_vocative_honorifics(plain_reply) or plain_reply
    fallback_segments = infer_emotion_segments(
        sanitized_reply,
        fallback_emotion=single_emotion,
    )
    dom_emotion, dom_intensity = select_dominant_emotion(
        fallback_segments,
        fallback=single_emotion,
    )
    return sanitized_reply, dom_emotion, fallback_segments, dom_intensity, False


@dataclass(slots=True)
class _UngroundedReplyViolation:
    reason: str
    trigger_code: str | None
    trigger_kalimat: str | None
    violating_topics: tuple[str, ...]
    correction_hint: str


def _extract_declared_trigger(raw_text: str) -> tuple[bool, str | None]:
    """Mengembalikan `(has_field, normalized_code_or_none)` dari field JSON `pemicu_terpenuhi`."""
    text = (raw_text or "").strip()
    if not text:
        return False, None
    first = text.find("{")
    last = text.rfind("}")
    if first == -1 or last <= first:
        return False, None
    try:
        payload = json.loads(text[first : last + 1])
    except (ValueError, TypeError):
        return False, None
    if not isinstance(payload, dict) or "pemicu_terpenuhi" not in payload:
        return False, None
    raw_val = payload.get("pemicu_terpenuhi")
    if raw_val is None:
        return True, None
    cleaned = str(raw_val).strip()
    if not cleaned or cleaned.lower() in {"null", "none", "tidak ada", "-"}:
        return True, None
    return True, cleaned


def _normalize_history_without_current(
    history: Sequence[TurnHistoryItem],
    student_message: str,
) -> list[TurnHistoryItem]:
    items = list(history)
    if (
        items
        and items[-1].role == "student"
        and items[-1].text.strip() == student_message.strip()
    ):
        items = items[:-1]
    return items


def _find_ungrounded_presupposition_topics(
    text: str,
    *,
    all_student_tokens: set[str],
    student_no_med_tokens: set[str],
) -> tuple[str, ...]:
    ungrounded: list[str] = []
    for match in _RE_PRESUPPOSITION_CLAUSE.finditer(text or ""):
        clause = match.group(1)
        clause_tokens = _tokenize_content(clause, _CONDITION_META_WORDS)
        concrete = clause_tokens & _CONCRETE_PRESUPPOSITION_TOPICS
        if not concrete:
            continue
        is_dosage_only = bool(concrete & _DOSAGE_TOPIC_WORDS) and not bool(
            concrete & _DIET_TOPIC_WORDS
        )
        target_tokens = all_student_tokens if is_dosage_only else student_no_med_tokens
        expanded = _expand_with_synonyms(concrete)
        if not _has_token_or_stem_overlap(expanded, target_tokens):
            for tok in sorted(concrete):
                if tok not in ungrounded:
                    ungrounded.append(tok)
    return tuple(ungrounded)


def _detect_ungrounded_reply(
    *,
    raw_reply: str,
    reply: str,
    persona_context: PatientPersonaContext,
    history: Sequence[TurnHistoryItem],
    student_message: str,
) -> _UngroundedReplyViolation | None:
    """
    Penjaga deterministik lapis akhir: mendeteksi jika balasan pasien membocorkan pemicu
    (Cue/Probe) secara prematur atau bereaksi terhadap anjuran/topik yang BELUM PERNAH
    diucapkan mahasiswa sepanjang percakapan.
    """
    if not (reply or "").strip():
        return None

    prior_history = _normalize_history_without_current(history, student_message)
    student_turns = [
        (item.text or "").strip()
        for item in prior_history
        if item.role == "student" and (item.text or "").strip()
    ]
    if (student_message or "").strip():
        student_turns.append(student_message.strip())

    current_student_turn = len(student_turns)
    all_student_text = "\n".join(student_turns)
    all_student_tokens = _tokenize_content(all_student_text)
    student_no_med_tokens = _tokenize_content(_strip_med_timing_and_drug_labels(all_student_text))
    delivered_codes = _find_delivered_trigger_codes(persona_context, prior_history)

    has_declared_field, declared_code = _extract_declared_trigger(raw_reply)
    declared_norm = (declared_code or "").upper()

    # 1. Cek kebocoran pemicu (Cue / Probe) yang belum memenuhi syarat atau sudah pernah diucapkan
    all_triggers: list[CueOrProbeTrigger] = [
        *persona_context.cue_triggers,
        *persona_context.probe_triggers,
    ]
    for idx, trg in enumerate(all_triggers, start=1):
        if not _text_echoes_trigger(reply, trg.kalimat):
            continue

        trg_key = (trg.kode or f"TRG-{idx}").strip()
        trg_label = trg.kode or f"pemicu #{idx}"

        # 1a. Sudah pernah diucapkan sebelumnya
        if trg_key in delivered_codes:
            return _UngroundedReplyViolation(
                reason="duplicate_trigger",
                trigger_code=trg_key,
                trigger_kalimat=trg.kalimat,
                violating_topics=(),
                correction_hint=(
                    f"Pemicu [{trg_label}] sudah pernah kamu sampaikan sebelumnya. "
                    "Jangan ulangi lagi; cukup tanggapi ucapan terakhir mahasiswa saja."
                ),
            )

        # 1b. Syarat nomor giliran belum tercapai (mis. "Setelah giliran ke-3")
        turn_match = _RE_TURN_REQUIREMENT.search(trg.kapan or "")
        if turn_match:
            req_turn = int(turn_match.group(2))
            if current_student_turn < req_turn:
                return _UngroundedReplyViolation(
                    reason="turn_too_early",
                    trigger_code=trg_key,
                    trigger_kalimat=trg.kalimat,
                    violating_topics=(),
                    correction_hint=(
                        f"Pemicu [{trg_label}] belum boleh muncul karena baru giliran ke-{current_student_turn} "
                        f"(syarat: {trg.kapan}). Jangan bahas isi pemicu tersebut; cukup tanggapi ucapan terakhir mahasiswa."
                    ),
                )

        # 1c. Kalimat balasan mengandung presuposisi anjuran apoteker yang belum pernah diucapkan
        presup_topics = _find_ungrounded_presupposition_topics(
            reply,
            all_student_tokens=all_student_tokens,
            student_no_med_tokens=student_no_med_tokens,
        )
        if presup_topics:
            topic_str = ", ".join(presup_topics[:4])
            return _UngroundedReplyViolation(
                reason="ungrounded_presupposition_in_trigger",
                trigger_code=trg_key,
                trigger_kalimat=trg.kalimat,
                violating_topics=presup_topics,
                correction_hint=(
                    f"Mahasiswa BELUM PERNAH membahas atau menyarankan topik ({topic_str}) di percakapan ini. "
                    f"DILARANG memasukkan pemicu [{trg_label}] atau bereaksi seolah-olah mahasiswa menyarankan hal tersebut."
                ),
            )

        # 1d. Syarat topik pada `kapan` belum pernah dibahas mahasiswa
        kapan_tokens = _tokenize_content(trg.kapan or "", _CONDITION_META_WORDS)
        if kapan_tokens:
            is_dosage_only = bool(kapan_tokens & _DOSAGE_TOPIC_WORDS) and not bool(
                kapan_tokens & _DIET_TOPIC_WORDS
            )
            target_tokens = all_student_tokens if is_dosage_only else student_no_med_tokens
            expanded_kapan = _expand_with_synonyms(kapan_tokens)
            if not _has_token_or_stem_overlap(expanded_kapan, target_tokens):
                return _UngroundedReplyViolation(
                    reason="unmet_trigger_condition",
                    trigger_code=trg_key,
                    trigger_kalimat=trg.kalimat,
                    violating_topics=tuple(sorted(kapan_tokens)),
                    correction_hint=(
                        f"Syarat pemicu [{trg_label}] ('{trg.kapan}') BELUM terjadi karena mahasiswa belum membahas topik tersebut. "
                        "DILARANG menyelipkan kalimat pemicu itu; tanggapi HANYA ucapan terakhir mahasiswa."
                    ),
                )

        # 1e. Model sendiri mengakui pemicu_terpenuhi = null, tetapi tetap membocorkan pemicu bersyarat
        if has_declared_field and not declared_norm and (trg.kapan or "").strip():
            trg_topic_tokens = _tokenize_content(trg.kalimat, _CONDITION_META_WORDS)
            if trg_topic_tokens and not _has_token_or_stem_overlap(
                _expand_with_synonyms(trg_topic_tokens),
                student_no_med_tokens,
            ):
                return _UngroundedReplyViolation(
                    reason="declared_null_but_leaked_trigger",
                    trigger_code=trg_key,
                    trigger_kalimat=trg.kalimat,
                    violating_topics=tuple(sorted(trg_topic_tokens)[:4]),
                    correction_hint=(
                        f"Kamu sendiri menandai pemicu_terpenuhi=null, tetapi tetap menyelipkan isi [{trg_label}]. "
                        "Hapus topik pemicu itu dan balas HANYA ucapan terakhir mahasiswa."
                    ),
                )

    # 2. Cek umum: apakah ada klausa presuposisi halusinasi di luar pemicu ("kalau harus ...", "tadi bilang ...")
    general_presup = _find_ungrounded_presupposition_topics(
        reply,
        all_student_tokens=all_student_tokens,
        student_no_med_tokens=student_no_med_tokens,
    )
    if general_presup:
        topic_str = ", ".join(general_presup[:4])
        return _UngroundedReplyViolation(
            reason="ungrounded_presupposition",
            trigger_code=None,
            trigger_kalimat=None,
            violating_topics=general_presup,
            correction_hint=(
                f"Mahasiswa BELUM PERNAH menyarankan atau membahas ({topic_str}) dalam percakapan ini. "
                "DILARANG bereaksi seolah-olah mahasiswa menyuruh atau mengatakan hal tersebut."
            ),
        )

    return None


def _filter_violating_segments(
    segments: Sequence[EmotionSegment],
    violation: _UngroundedReplyViolation,
    *,
    all_student_tokens: set[str],
    student_no_med_tokens: set[str],
) -> tuple[str, PatientEmotion, list[EmotionSegment], float] | None:
    """
    Fallback aman bila retry koreksi tetap menyisakan kalimat bermasalah:
    buang hanya segmen kalimat yang membocorkan pemicu/presuposisi tak berdasar
    jika masih ada minimal 1 segmen kalimat yang bersih & relevan.
    """
    clean: list[EmotionSegment] = []
    for seg in segments:
        if violation.trigger_kalimat and _text_echoes_trigger(seg.text, violation.trigger_kalimat):
            continue
        if _find_ungrounded_presupposition_topics(
            seg.text,
            all_student_tokens=all_student_tokens,
            student_no_med_tokens=student_no_med_tokens,
        ):
            continue
        clean.append(seg)

    if not clean or len(clean) == len(segments):
        return None

    reply_text, final_segments = attach_segment_char_ranges(clean)
    if not reply_text or not final_segments:
        return None
    dom_emotion, dom_intensity = select_dominant_emotion(final_segments)
    return reply_text, dom_emotion, final_segments, dom_intensity


def _extract_verified_trigger_codes(
    *,
    raw_reply: str,
    persona_context: PatientPersonaContext,
) -> list[str]:
    """Ekstrak kode pemicu valid dari field JSON `pemicu_terpenuhi` bila sesuai daftar skenario."""
    valid_codes: set[str] = set()
    for trig in (
        *(persona_context.key_info_triggers or []),
        *(persona_context.cue_triggers or []),
        *(persona_context.probe_triggers or []),
    ):
        kode = str(getattr(trig, "kode", "") or "").strip().upper()
        if kode:
            valid_codes.add(kode)
    if not valid_codes or not raw_reply:
        return []

    raw_val: object = None
    try:
        cleaned = raw_reply.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
            cleaned = re.sub(r"\s*```$", "", cleaned)
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            raw_val = parsed.get("pemicu_terpenuhi")
    except Exception:
        match = re.search(r'"pemicu_terpenuhi"\s*:\s*"([^"]+)"', raw_reply)
        if match:
            raw_val = match.group(1)

    candidates: list[str] = []
    if isinstance(raw_val, str):
        candidates = [part.strip().upper() for part in re.split(r"[,;\s]+", raw_val) if part.strip()]
    elif isinstance(raw_val, list):
        candidates = [str(item).strip().upper() for item in raw_val if str(item).strip()]

    return list(dict.fromkeys(code for code in candidates if code in valid_codes))


@dataclass(slots=True)
class PatientReplyResult:
    reply: str
    emotion: PatientEmotion
    segments: list[EmotionSegment]
    intensity: float
    triggered_codes: list[str]
    patient_departed: bool


class GeminiPatientService:
    def __init__(
        self,
        model_name: str | None = None,
        fallback_models: Sequence[str] | None = None,
        request_timeout: float = DEFAULT_REQUEST_TIMEOUT_SEC,
    ) -> None:
        http_options = (
            types.HttpOptions(api_version="v1beta")
            if hasattr(types, "HttpOptions")
            else None
        )
        client_kwargs: dict[str, object] = {"api_key": settings.GEMINI_API_KEY}
        if http_options is not None:
            client_kwargs["http_options"] = http_options
        self.client = genai.Client(**client_kwargs)  # type: ignore[arg-type]
        self.model_name = model_name or getattr(settings, "GEMINI_MODEL", "gemini-3.5-flash-lite")
        base_fallbacks = fallback_models if fallback_models is not None else FLASH_FALLBACK_MODELS
        # Batasi maksimal 3 model cepat agar tidak membuang waktu berputar di banyak fallback
        self.fallback_models = _dedupe_models(self.model_name, base_fallbacks)[:3]
        self.request_timeout = max(1.0, float(request_timeout))
        self.last_triggered_codes: list[str] = []

    async def _call_single_model(
        self,
        *,
        model: str,
        contents: list[types.Content],
        system_instruction: str,
        max_tokens: int,
        temperature: float = DEFAULT_TEMPERATURE,
        json_mode: bool = True,
    ) -> object:
        config = _build_config(
            system_instruction,
            max_tokens=max_tokens,
            temperature=temperature,
            set_zero_thinking_budget=True,
            json_mode=json_mode,
        )
        try:
            _t0 = time.perf_counter()
            logger.info("[DEBUG-GEMINI-PASIEN] Memanggil model=%s | json_mode=%s", model, json_mode)
            _res = await asyncio.wait_for(
                self.client.aio.models.generate_content(
                    model=model,
                    contents=contents,
                    config=config,
                ),
                timeout=self.request_timeout,
            )
            logger.info(
                "[DEBUG-GEMINI-PASIEN] BERHASIL | model=%s | waktu=%.0f ms",
                model,
                elapsed_ms_since(_t0),
            )
            return _res
        except Exception as exc:
            if _is_thinking_config_error(exc):
                fallback_config = _build_config(
                    system_instruction,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    set_zero_thinking_budget=False,
                    json_mode=json_mode,
                )
                try:
                    return await asyncio.wait_for(
                        self.client.aio.models.generate_content(
                            model=model,
                            contents=contents,
                            config=fallback_config,
                        ),
                        timeout=self.request_timeout,
                    )
                except Exception as inner_exc:
                    if json_mode and _is_thinking_config_error(inner_exc):
                        plain_config = _build_config(
                            system_instruction,
                            max_tokens=max_tokens,
                            temperature=temperature,
                            set_zero_thinking_budget=False,
                            json_mode=False,
                        )
                        return await asyncio.wait_for(
                            self.client.aio.models.generate_content(
                                model=model,
                                contents=contents,
                                config=plain_config,
                            ),
                            timeout=self.request_timeout,
                        )
                    raise
            raise

    async def _generate_content_with_fallback(
        self,
        *,
        contents: list[types.Content],
        system_instruction: str,
        max_tokens: int,
    ) -> tuple[object, str]:
        models_to_try = list(self.fallback_models)
        last_error: Exception | None = None

        for idx, candidate_model in enumerate(models_to_try):
            attempt_start = time.perf_counter()
            try:
                response = await self._call_single_model(
                    model=candidate_model,
                    contents=contents,
                    system_instruction=system_instruction,
                    max_tokens=max_tokens,
                )
                log_provider_latency(
                    "GEMINI",
                    elapsed_ms_since(attempt_start),
                    status="OK",
                    fitur="Pasien",
                    model=candidate_model,
                )
                return response, candidate_model
            except Exception as exc:
                if _should_fallback_model(exc):
                    last_error = exc
                    log_provider_latency(
                        "GEMINI",
                        elapsed_ms_since(attempt_start),
                        status="TIMEOUT" if isinstance(exc, asyncio.TimeoutError) else f"ERROR ({type(exc).__name__})",
                        level="warning",
                        fitur="Pasien",
                        model=candidate_model,
                    )
                    next_model = models_to_try[idx + 1] if idx + 1 < len(models_to_try) else None
                    err_label = (
                        f"timeout >{self.request_timeout:.1f}s"
                        if isinstance(exc, asyncio.TimeoutError)
                        else str(exc)
                    )
                    logger.warning(
                        "Model Gemini '%s' gagal (%s). %s",
                        candidate_model,
                        err_label,
                        f"Pindah cepat ke model '{next_model}'."
                        if next_model
                        else "Semua model cadangan sudah dicoba.",
                    )
                    continue

                raise

        raise RuntimeError(
            f"Semua model Gemini Flash gagal atau timeout ({', '.join(models_to_try)}): {last_error}"
        ) from last_error

    async def generate_reply_with_segments(
        self,
        *,
        persona_context: PatientPersonaContext,
        history: list[TurnHistoryItem],
        student_message: str,
    ) -> PatientReplyResult:
        self.last_patient_departed = False
        prior_history = _normalize_history_without_current(history, student_message)
        has_any_education = _has_any_counseling_education(prior_history, student_message)
        all_required_covered = _is_required_counseling_complete(
            persona_context,
            prior_history,
            student_message,
        )
        system_instruction = build_patient_system_prompt(
            persona_context,
            history=prior_history,
            all_required_covered=all_required_covered,
            has_any_education=has_any_education,
        )
        contents = _map_history_to_contents(
            prior_history,
            student_message,
            max_history_messages=MAX_HISTORY_MESSAGES,
        )

        response, used_model = await self._generate_content_with_fallback(
            contents=contents,
            system_instruction=system_instruction,
            max_tokens=DEFAULT_MAX_OUTPUT_TOKENS,
        )

        raw_reply = (getattr(response, "text", None) or "").strip()
        reply, emotion, segments, intensity, json_ok = _parse_patient_output(raw_reply)

        finish_reason = None
        candidates = getattr(response, "candidates", None) or []
        if candidates:
            finish_reason = getattr(candidates[0], "finish_reason", None)

        # Single fast retry hanya pada used_model bila JSON rusak/kosong atau kalimat terputus
        needs_retry = (not reply) or _is_truncated_reply(reply, finish_reason) or (
            not json_ok and _looks_like_broken_json(raw_reply)
        )
        if needs_retry:
            retry_start = time.perf_counter()
            retry_prompt = (
                f"{student_message}\n\n"
                '(Catatan sistem: balas WAJIB dalam JSON valid {"inti_ucapan_mahasiswa":"...","pemicu_terpenuhi":null,"patient_departed":false,"segments":[{"text":"...","emotion":"neutral|anxious|confused|pain|relieved|sad|angry|surprised|skeptical|disgust","intensity":0.7}]} berisi 1-3 kalimat tuntas dengan tanda baca akhir. Balas HANYA yang benar-benar diucapkan mahasiswa.)'
            )
            retry_contents = _map_history_to_contents(
                prior_history,
                retry_prompt,
                max_history_messages=MAX_HISTORY_MESSAGES,
            )
            try:
                retry_response = await self._call_single_model(
                    model=used_model,
                    contents=retry_contents,
                    system_instruction=system_instruction,
                    max_tokens=RETRY_MAX_OUTPUT_TOKENS,
                )
                log_provider_latency(
                    "GEMINI",
                    elapsed_ms_since(retry_start),
                    status="OK",
                    fitur="Pasien (Retry)",
                    model=used_model,
                )
                raw_retry = (getattr(retry_response, "text", None) or "").strip()
                r_reply, r_emotion, r_segments, r_intensity, _ = _parse_patient_output(raw_retry)
                if r_reply:
                    raw_reply = raw_retry
                    reply = r_reply
                    emotion = r_emotion
                    segments = r_segments
                    intensity = r_intensity
            except Exception as exc:
                log_provider_latency(
                    "GEMINI",
                    elapsed_ms_since(retry_start),
                    status=f"ERROR ({type(exc).__name__})",
                    level="warning",
                    fitur="Pasien (Retry)",
                    model=used_model,
                )
                logger.warning(
                    "Single retry cepat pada '%s' gagal (%s); memakai hasil sebelumnya.",
                    used_model,
                    exc,
                )

        # Lapis penjaga anti-halusinasi & pemicu prematur
        violation = _detect_ungrounded_reply(
            raw_reply=raw_reply,
            reply=reply,
            persona_context=persona_context,
            history=prior_history,
            student_message=student_message,
        )
        corrected_clean = False
        filtered_by_guardrail = False
        raw_corr: str | None = None
        if violation is not None:
            logger.warning(
                "Guardrail pasien mendeteksi respons tak berdasar (%s, pemicu=%s, topik=%s). Menjalankan koreksi cepat.",
                violation.reason,
                violation.trigger_code,
                violation.violating_topics,
            )
            student_turns_text = "\n".join(
                [
                    *(
                        (item.text or "").strip()
                        for item in prior_history
                        if item.role == "student" and (item.text or "").strip()
                    ),
                    (student_message or "").strip(),
                ]
            )
            all_student_tokens = _tokenize_content(student_turns_text)
            student_no_med_tokens = _tokenize_content(
                _strip_med_timing_and_drug_labels(student_turns_text)
            )

            correction_start = time.perf_counter()
            correction_prompt = (
                f"{student_message}\n\n"
                f"(KOREKSI KETAT SISTEM: {violation.correction_hint} "
                'Balas HANYA ucapan terakhir mahasiswa dalam 1-2 kalimat singkat, alami, dan faktual tanpa menambah topik/keluhan yang belum dibahas mahasiswa. '
                'Wajib format JSON valid {"inti_ucapan_mahasiswa":"...","pemicu_terpenuhi":null,"patient_departed":false,"segments":[{"text":"...","emotion":"...","intensity":0.6}]}.)'
            )
            correction_contents = _map_history_to_contents(
                prior_history,
                correction_prompt,
                max_history_messages=MAX_HISTORY_MESSAGES,
            )
            corrected_clean = False
            try:
                corr_response = await self._call_single_model(
                    model=used_model,
                    contents=correction_contents,
                    system_instruction=system_instruction,
                    max_tokens=RETRY_MAX_OUTPUT_TOKENS,
                    temperature=CORRECTION_TEMPERATURE,
                )
                log_provider_latency(
                    "GEMINI",
                    elapsed_ms_since(correction_start),
                    status="OK",
                    fitur="Pasien (Koreksi Guardrail)",
                    model=used_model,
                )
                raw_corr = (getattr(corr_response, "text", None) or "").strip()
                c_reply, c_emotion, c_segments, c_intensity, _ = _parse_patient_output(raw_corr)
                if c_reply:
                    corr_violation = _detect_ungrounded_reply(
                        raw_reply=raw_corr,
                        reply=c_reply,
                        persona_context=persona_context,
                        history=prior_history,
                        student_message=student_message,
                    )
                    if corr_violation is None:
                        reply = c_reply
                        emotion = c_emotion
                        segments = c_segments
                        intensity = c_intensity
                        corrected_clean = True
                    else:
                        filtered = _filter_violating_segments(
                            c_segments,
                            corr_violation,
                            all_student_tokens=all_student_tokens,
                            student_no_med_tokens=student_no_med_tokens,
                        )
                        if filtered is not None:
                            reply, emotion, segments, intensity = filtered
                            corrected_clean = True
                            filtered_by_guardrail = True
            except Exception as exc:
                log_provider_latency(
                    "GEMINI",
                    elapsed_ms_since(correction_start),
                    status=f"ERROR ({type(exc).__name__})",
                    level="warning",
                    fitur="Pasien (Koreksi Guardrail)",
                    model=used_model,
                )
                logger.warning(
                    "Retry koreksi guardrail pada '%s' gagal (%s); mencoba penyaringan segmen.",
                    used_model,
                    exc,
                )

            if not corrected_clean:
                filtered_orig = _filter_violating_segments(
                    segments,
                    violation,
                    all_student_tokens=all_student_tokens,
                    student_no_med_tokens=student_no_med_tokens,
                )
                if filtered_orig is not None:
                    reply, emotion, segments, intensity = filtered_orig
                    filtered_by_guardrail = True

        if not reply:
            raise RuntimeError("Gemini mengembalikan respons kosong.")

        # Simpan kode pemicu terverifikasi untuk dicatat pada transkrip_dialog.pemicu_terkait
        final_raw = (
            raw_corr
            if (violation is not None and corrected_clean and raw_corr is not None)
            else raw_reply
        )
        if violation is not None and (filtered_by_guardrail or not corrected_clean):
            triggered_codes: list[str] = []
        else:
            triggered_codes = _extract_verified_trigger_codes(
                raw_reply=final_raw,
                persona_context=persona_context,
            )
        student_turn_count = (
            sum(1 for item in prior_history if item.role == "student") + 1
        )
        gemini_departed = (
            False if filtered_by_guardrail else _extract_patient_departed_flag(final_raw)
        )
        text_departed = _detect_patient_departure(reply)
        patient_departed = (
            "?" not in reply
            and student_turn_count >= 2
            and (gemini_departed or text_departed)
        )
        self.last_triggered_codes = triggered_codes
        self.last_patient_departed = patient_departed
        return PatientReplyResult(
            reply=reply,
            emotion=emotion,
            segments=segments,
            intensity=intensity,
            triggered_codes=triggered_codes,
            patient_departed=patient_departed,
        )
