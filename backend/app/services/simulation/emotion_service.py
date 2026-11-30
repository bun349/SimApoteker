import re
from typing import Literal

PatientEmotion = Literal[
    "neutral",
    "anxious",
    "confused",
    "pain",
    "relieved",
    "sad",
    "angry",
    "surprised",
    "skeptical",
    "disgust",
]

VALID_EMOTIONS: frozenset[str] = frozenset(
    {
        "neutral",
        "anxious",
        "confused",
        "pain",
        "relieved",
        "sad",
        "angry",
        "surprised",
        "skeptical",
        "disgust",
    }
)

_EMOTION_ALIASES: dict[str, PatientEmotion] = {
    "neutral": "neutral",
    "netral": "neutral",
    "tenang": "neutral",
    "biasa": "neutral",
    "anxious": "anxious",
    "cemas": "anxious",
    "khawatir": "anxious",
    "takut": "anxious",
    "panik": "anxious",
    "fear": "anxious",
    "confused": "confused",
    "bingung": "confused",
    "heran": "confused",
    "kurang paham": "confused",
    "pain": "pain",
    "nyeri": "pain",
    "sakit": "pain",
    "kesakitan": "pain",
    "perih": "pain",
    "relieved": "relieved",
    "lega": "relieved",
    "senang": "relieved",
    "happy": "relieved",
    "terbantu": "relieved",
    "ramah": "relieved",
    "paham": "relieved",
    "sad": "sad",
    "sedih": "sad",
    "lesu": "sad",
    "putus asa": "sad",
    "capek": "sad",
    "kecewa": "sad",
    "angry": "angry",
    "marah": "angry",
    "kesal": "angry",
    "frustrasi": "angry",
    "jengkel": "angry",
    "surprised": "surprised",
    "kaget": "surprised",
    "terkejut": "surprised",
    "shock": "surprised",
    "skeptical": "skeptical",
    "skeptis": "skeptical",
    "ragu": "skeptical",
    "curiga": "skeptical",
    "tidak yakin": "skeptical",
    "disgust": "disgust",
    "mual": "disgust",
    "jijik": "disgust",
    "enek": "disgust",
    "pahit": "disgust",
}

# Mencocokkan tag di awal atau akhir respons, misal: [EMOSI:anxious] atau [EMOTION: pain]
_TAG_PATTERN = re.compile(
    r"^\s*\[(?:EMOSI|EMOTION)\s*:\s*([a-zA-Z\s_-]+?)\]\s*",
    re.IGNORECASE,
)
_TRAILING_TAG_PATTERN = re.compile(
    r"\s*\[(?:EMOSI|EMOTION)\s*:\s*([a-zA-Z\s_-]+?)\]\s*$",
    re.IGNORECASE,
)

_EMOTION_KEYWORDS: dict[PatientEmotion, tuple[str, ...]] = {
    "pain": (
        "nyeri",
        "sakit",
        "perih",
        "cekot",
        "melilit",
        "mulas",
        "pusing",
        "berdenyut",
        "sesak",
        "demam",
        "ngilu",
        "kambuh",
        "panas banget",
        "tidak tahan",
        "nggak tahan",
        "gak tahan",
    ),
    "disgust": (
        "mual",
        "muntah",
        "enek",
        "pahit banget",
        "rasanya pahit",
        "bau obat",
        "tidak enak rasanya",
        "nggak enak rasanya",
        "jijik",
        "bikin mual",
    ),
    "angry": (
        "kesal",
        "marah",
        "lama banget",
        "kok lama",
        "tidak sembuh",
        "nggak sembuh",
        "gak sembuh",
        "percuma",
        "ribet banget",
        "kok gitu sih",
        "jengkel",
        "frustrasi",
    ),
    "surprised": (
        "hah",
        "serius",
        "masa sih",
        "beneran",
        "waduh",
        "astaga",
        "kaget",
        "terkejut",
        "baru tahu",
        "baru tau",
        "ternyata",
    ),
    "skeptical": (
        "yakin",
        "beneran aman",
        "ragu",
        "generik",
        "kok murah",
        "katanya di internet",
        "kata tetangga",
        "lebih manjur",
        "emang perlu",
        "memang harus",
        "curiga",
    ),
    "anxious": (
        "takut",
        "khawatir",
        "cemas",
        "was-was",
        "waswas",
        "bahaya",
        "efek samping",
        "aman nggak",
        "aman gak",
        "aman tidak",
        "bahaya nggak",
        "parah",
        "serius nggak",
        "deg-degan",
        "alergi",
    ),
    "sad": (
        "sedih",
        "capek minum obat",
        "lelah",
        "bosan minum obat",
        "bosen minum obat",
        "seumur hidup",
        "putus asa",
        "lesu",
        "kecewa",
        "berat banget",
    ),
    "confused": (
        "bingung",
        "maksudnya",
        "kurang paham",
        "belum paham",
        "nggak ngerti",
        "gak ngerti",
        "tidak mengerti",
        "gimana cara",
        "bagaimana cara",
        "berapa kali",
        "sebelum atau sesudah",
        "lupa",
        "kok beda",
        "istilah",
        "apa itu",
    ),
    "relieved": (
        "terima kasih",
        "makasih",
        "lega",
        "jelas banget",
        "sudah jelas",
        "sudah paham",
        "oh begitu",
        "oh gitu",
        "baik mbak",
        "baik mas",
        "baik bu",
        "baik pak",
        "alhamdulillah",
        "terbantu",
        "syukurlah",
    ),
    "neutral": (),
}


def normalize_emotion(raw: str | None) -> PatientEmotion | None:
    if not raw:
        return None
    cleaned = raw.strip().lower().replace("-", " ").replace("_", " ")
    if cleaned in _EMOTION_ALIASES:
        return _EMOTION_ALIASES[cleaned]
    if cleaned in VALID_EMOTIONS:
        return cleaned  # type: ignore[return-value]
    return None


def extract_emotion_tag(raw_text: str) -> tuple[str, PatientEmotion | None]:
    """
    Memisahkan tag `[EMOSI:...]` dari teks balasan LLM agar transkrip & TTS tetap bersih.
    """
    text = (raw_text or "").strip()
    if not text:
        return "", None

    emotion: PatientEmotion | None = None

    match = _TAG_PATTERN.match(text)
    if match:
        emotion = normalize_emotion(match.group(1))
        text = text[match.end() :].strip()

    trailing = _TRAILING_TAG_PATTERN.search(text)
    if trailing:
        if emotion is None:
            emotion = normalize_emotion(trailing.group(1))
        text = text[: trailing.start()].strip()

    return text, emotion


def infer_patient_emotion(text: str) -> PatientEmotion:
    """
    Fallback ringan berbasis kata kunci klinis Bahasa Indonesia bila tag emosi LLM tidak tersedia.
    """
    lower = (text or "").lower()
    if not lower.strip():
        return "neutral"

    scores: dict[PatientEmotion, int] = {e: 0 for e in VALID_EMOTIONS}  # type: ignore[misc]

    for emotion, keywords in _EMOTION_KEYWORDS.items():
        for kw in keywords:
            if kw in lower:
                scores[emotion] += 1

    # Urutan prioritas saat skor seri
    priority: tuple[PatientEmotion, ...] = (
        "pain",
        "disgust",
        "angry",
        "surprised",
        "anxious",
        "skeptical",
        "sad",
        "confused",
        "relieved",
    )
    best_emotion: PatientEmotion = "neutral"
    best_score = 0
    for emotion in priority:
        if scores[emotion] > best_score:
            best_score = scores[emotion]
            best_emotion = emotion

    return best_emotion


def resolve_patient_emotion(raw_text: str) -> tuple[str, PatientEmotion]:
    clean_text, tagged = extract_emotion_tag(raw_text)
    emotion = tagged if tagged is not None else infer_patient_emotion(clean_text)
    return clean_text, emotion
