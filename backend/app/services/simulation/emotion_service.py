from dataclasses import dataclass
import json
import re
from typing import Any, Literal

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


@dataclass(slots=True)
class EmotionSegment:
    text: str
    emotion: PatientEmotion
    intensity: float = 0.75
    char_start: int = 0
    char_end: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "emotion": self.emotion,
            "intensity": self.intensity,
            "char_start": self.char_start,
            "char_end": self.char_end,
        }


_SENTENCE_SPLIT_PATTERN = re.compile(r"(?<=[.!?…])\s+")
_FENCE_PATTERN = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def normalize_intensity(raw: Any, default: float = 0.75) -> float:
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return default
    if val != val:  # NaN guard
        return default
    return round(max(0.0, min(1.0, val)), 2)


def attach_segment_char_ranges(
    segments: list[EmotionSegment],
) -> tuple[str, list[EmotionSegment]]:
    """
    Menggabungkan daftar segmen kalimat dengan satu spasi serta menghitung `char_start`
    dan `char_end` eksak relatif terhadap teks gabungan untuk pemetaan ke alignment TTS.
    """
    cleaned_segments: list[EmotionSegment] = []
    parts: list[str] = []
    cursor = 0

    for seg in segments:
        clean_seg_text, embedded_tag = extract_emotion_tag(seg.text)
        clean_seg_text = re.sub(r"\s+", " ", clean_seg_text).strip()
        if not clean_seg_text:
            continue

        resolved_emotion: PatientEmotion = (
            seg.emotion
            if seg.emotion in VALID_EMOTIONS
            else (embedded_tag or infer_patient_emotion(clean_seg_text))
        )
        if parts:
            cursor += 1  # spasi pemisah antar segmen

        start = cursor
        end = start + len(clean_seg_text)
        cursor = end

        parts.append(clean_seg_text)
        cleaned_segments.append(
            EmotionSegment(
                text=clean_seg_text,
                emotion=resolved_emotion,
                intensity=normalize_intensity(seg.intensity),
                char_start=start,
                char_end=end,
            )
        )

    return " ".join(parts), cleaned_segments


def _extract_json_object(raw_text: str) -> dict[str, Any] | None:
    text = (raw_text or "").strip()
    if not text:
        return None

    stripped = _FENCE_PATTERN.sub("", text).strip()
    candidates = [stripped]

    first_brace = stripped.find("{")
    last_brace = stripped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        sliced = stripped[first_brace : last_brace + 1]
        if sliced != stripped:
            candidates.append(sliced)

    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except (ValueError, TypeError):
            continue
    return None


def parse_emotion_segments_json(
    raw_text: str,
) -> tuple[str, list[EmotionSegment]] | None:
    """
    Mem-parsing output JSON terstruktur Gemini berbentuk:
    `{"segments": [{"text": "...", "emotion": "anxious", "intensity": 0.7}, ...]}`.
    Mengembalikan `None` bila gagal agar pemanggil dapat fallback ke mode satu emosi.
    """
    payload = _extract_json_object(raw_text)
    if not payload:
        return None

    raw_segments = payload.get("segments")
    if not isinstance(raw_segments, list) or not raw_segments:
        # Terima juga bentuk ringkas satu objek `{"text": ..., "emotion": ...}`
        single_text = payload.get("text") or payload.get("reply")
        if isinstance(single_text, str) and single_text.strip():
            raw_segments = [
                {
                    "text": single_text,
                    "emotion": payload.get("emotion"),
                    "intensity": payload.get("intensity", 0.75),
                }
            ]
        else:
            return None

    parsed_segments: list[EmotionSegment] = []
    for item in raw_segments:
        if not isinstance(item, dict):
            continue
        seg_text_raw = item.get("text")
        if not isinstance(seg_text_raw, str):
            continue
        clean_seg_text, embedded_tag = extract_emotion_tag(seg_text_raw)
        clean_seg_text = re.sub(r"\s+", " ", clean_seg_text).strip()
        if not clean_seg_text:
            continue

        raw_emo = item.get("emotion")
        emotion = (
            normalize_emotion(str(raw_emo)) if raw_emo is not None else None
        ) or embedded_tag or infer_patient_emotion(clean_seg_text)

        default_int = 0.45 if emotion == "neutral" else 0.75
        intensity = normalize_intensity(item.get("intensity"), default=default_int)

        parsed_segments.append(
            EmotionSegment(
                text=clean_seg_text,
                emotion=emotion,
                intensity=intensity,
            )
        )

    if not parsed_segments:
        return None

    return attach_segment_char_ranges(parsed_segments)


def infer_emotion_segments(
    text: str,
    *,
    fallback_emotion: PatientEmotion | None = None,
    default_intensity: float = 0.72,
) -> list[EmotionSegment]:
    """
    Memecah teks biasa menjadi segmen per kalimat dan menentukan emosi tiap kalimat
    (digunakan untuk kalimat pembuka, endpoint `/tts`, dan fallback bila JSON gagal).
    """
    clean_text, tagged = extract_emotion_tag(text)
    clean_text = re.sub(r"\s+", " ", clean_text).strip()
    if not clean_text:
        return []

    base_fallback = tagged or fallback_emotion
    sentences = [s.strip() for s in _SENTENCE_SPLIT_PATTERN.split(clean_text) if s.strip()]
    if not sentences:
        sentences = [clean_text]

    raw_segments: list[EmotionSegment] = []
    for sent in sentences:
        inferred = infer_patient_emotion(sent)
        if inferred == "neutral" and base_fallback is not None:
            inferred = base_fallback
        intensity = 0.45 if inferred == "neutral" else normalize_intensity(default_intensity)
        raw_segments.append(
            EmotionSegment(
                text=sent,
                emotion=inferred,
                intensity=intensity,
            )
        )

    _, segments = attach_segment_char_ranges(raw_segments)
    return segments


def select_dominant_emotion(
    segments: list[EmotionSegment],
    *,
    fallback: PatientEmotion = "neutral",
) -> tuple[PatientEmotion, float]:
    """
    Menentukan emosi dominan dan rata-rata intensitas tertimbangnya dari daftar segmen
    untuk pengaturan prosodi TTS (single-request) dan fallback emosi global.
    """
    if not segments:
        return fallback, 0.7

    weighted_scores: dict[PatientEmotion, float] = {}
    weighted_intensity_sum: dict[PatientEmotion, float] = {}

    for seg in segments:
        char_weight = max(1, len(seg.text))
        intensity_factor = max(0.3, float(seg.intensity))
        # Beri bobot sedikit lebih tinggi untuk emosi non-netral agar nada TTS tetap terasa hidup
        non_neutral_boost = 1.35 if seg.emotion != "neutral" else 0.75
        score = char_weight * intensity_factor * non_neutral_boost

        weighted_scores[seg.emotion] = weighted_scores.get(seg.emotion, 0.0) + score
        weighted_intensity_sum[seg.emotion] = (
            weighted_intensity_sum.get(seg.emotion, 0.0) + score * seg.intensity
        )

    dominant = max(weighted_scores, key=lambda emo: weighted_scores[emo])
    dom_score = weighted_scores[dominant]
    dom_intensity = (
        weighted_intensity_sum[dominant] / dom_score if dom_score > 0 else 0.75
    )
    return dominant, normalize_intensity(dom_intensity, default=0.75)
