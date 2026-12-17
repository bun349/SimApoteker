import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Any

from elevenlabs import VoiceSettings
from elevenlabs.client import AsyncElevenLabs

from app.core.config import settings
from app.core.latency import elapsed_ms_since, log_provider_latency

logger = logging.getLogger(__name__)

# Model multibahasa ekspresif: utama -> fallback 1 -> fallback 2
_FALLBACK_TTS_MODELS: tuple[str, ...] = (
    "eleven_v4_turbo",
    "eleven_v3_conversational",
    "eleven_flash_v2_5",
)

# Model yang menerima parameter `language_code` pada API ElevenLabs
_LANGUAGE_CODE_MODELS: frozenset[str] = frozenset(
    {
        "eleven_v4_turbo",
        "eleven_v3_conversational",
        "eleven_v3",
        "eleven_flash_v2_5",
        "eleven_turbo_v2_5",
    }
)

# Model v3 tidak mendukung parameter `speed`, `style`, `previous_text`, maupun `use_speaker_boost`
_V3_MODELS: frozenset[str] = frozenset({"eleven_v3", "eleven_v3_conversational"})

# Preset prosodi per emosi agar intonasi percakapan Bahasa Indonesia terdengar alami & tidak robotik:
# - stability lebih rendah (0.28–0.40) -> variasi naik-turun nada lebih hidup
# - style lebih terasa (0.18–0.38) -> ekspresi percakapan lebih manusiawi
# - speed dijaga >= 0.99 pada v2/v2.5 agar tidak muncul artefak peregangan suara yang robotik
_EMOTION_VOICE_PROFILES: dict[str, dict[str, float]] = {
    "neutral":   {"stability": 0.40, "similarity_boost": 0.75, "style": 0.18, "speed": 1.00},
    "anxious":   {"stability": 0.30, "similarity_boost": 0.75, "style": 0.30, "speed": 1.03},
    "confused":  {"stability": 0.32, "similarity_boost": 0.75, "style": 0.28, "speed": 1.00},
    "pain":      {"stability": 0.30, "similarity_boost": 0.75, "style": 0.34, "speed": 0.99},
    "relieved":  {"stability": 0.38, "similarity_boost": 0.75, "style": 0.24, "speed": 1.00},
    "sad":       {"stability": 0.33, "similarity_boost": 0.75, "style": 0.30, "speed": 0.99},
    "angry":     {"stability": 0.28, "similarity_boost": 0.75, "style": 0.38, "speed": 1.04},
    "surprised": {"stability": 0.28, "similarity_boost": 0.75, "style": 0.36, "speed": 1.03},
    "skeptical": {"stability": 0.34, "similarity_boost": 0.75, "style": 0.26, "speed": 1.00},
    "disgust":   {"stability": 0.32, "similarity_boost": 0.75, "style": 0.30, "speed": 1.00},
}


def _is_male_gender(jenis_kelamin: str | None) -> bool:
    gender = (jenis_kelamin or "").strip().lower()
    if not gender:
        return False
    if gender in {"p", "f", "w", "perempuan", "wanita", "female", "cewek"}:
        return False
    if any(m in gender for m in ("perempuan", "wanita", "female", "cewek")):
        return False
    if gender in {"l", "m", "laki-laki", "laki laki", "pria", "male", "cowok"}:
        return True
    return bool(re.search(r"\b(?:laki|pria|male|cowok)\b", gender))


def resolve_voice_settings(
    emotion: str | None = None,
    intensity: float | None = None,
    *,
    is_male: bool = False,
    model_id: str | None = None,
) -> VoiceSettings:
    key = (emotion or "neutral").strip().lower()
    neutral = _EMOTION_VOICE_PROFILES["neutral"]
    target = _EMOTION_VOICE_PROFILES.get(key, neutral)

    # Interpolasi lembut antara profil netral dan profil emosi berdasarkan intensity (0..1)
    blend = 1.0 if intensity is None else max(0.35, min(1.0, float(intensity)))
    if key == "neutral":
        blend = 1.0

    def _lerp(a: float, b: float, t: float) -> float:
        return a + (b - a) * t

    stability = _lerp(neutral["stability"], target["stability"], blend)
    similarity_boost = _lerp(neutral["similarity_boost"], target["similarity_boost"], blend)
    style = _lerp(neutral["style"], target["style"], blend)
    speed = _lerp(neutral["speed"], target["speed"], blend)

    # Suara pria pada ElevenLabs cenderung lebih datar/kaku pada stability sedang,
    # sehingga diberi rentang nada lebih dinamis dan ekspresi sedikit lebih tinggi
    if is_male:
        stability = max(0.24, stability - 0.06)
        style = min(0.45, style + 0.08)
        speed = max(1.00, speed)

    normalized_model = (model_id or "").strip().lower()
    if normalized_model in _V3_MODELS:
        # eleven_v3 hanya menerima nilai stability diskret: 0.0 (Creative), 0.5 (Natural), atau 1.0 (Robust)
        v3_stability = 0.0 if stability < 0.25 else (0.5 if stability < 0.75 else 1.0)
        return VoiceSettings(
            stability=v3_stability,
            similarity_boost=round(similarity_boost, 3),
        )

    return VoiceSettings(
        stability=round(stability, 3),
        similarity_boost=round(similarity_boost, 3),
        style=round(style, 3),
        use_speaker_boost=True,
        speed=round(speed, 3),
    )


@dataclass(slots=True)
class TTSAlignmentData:
    characters: list[str]
    character_start_times_seconds: list[float]
    character_end_times_seconds: list[float]

    def to_dict(self) -> dict[str, Any]:
        return {
            "characters": self.characters,
            "character_start_times_seconds": self.character_start_times_seconds,
            "character_end_times_seconds": self.character_end_times_seconds,
        }


@dataclass(slots=True)
class TTSResult:
    audio_base64: str | None = None
    audio_mime_type: str = "audio/mpeg"
    alignment: TTSAlignmentData | None = None


def _extract_alignment(response: Any) -> TTSAlignmentData | None:
    """
    Menormalisasi alignment dari `AudioWithTimestampsResponse` milik ElevenLabs SDK v2
    ke format `{ characters, character_start_times_seconds, character_end_times_seconds }`.
    """
    raw_alignment = getattr(response, "alignment", None) or getattr(
        response, "normalized_alignment", None
    )
    if raw_alignment is None:
        return None

    chars = list(getattr(raw_alignment, "characters", None) or [])
    starts = [
        float(t)
        for t in (getattr(raw_alignment, "character_start_times_seconds", None) or [])
    ]
    ends = [
        float(t)
        for t in (getattr(raw_alignment, "character_end_times_seconds", None) or [])
    ]

    min_len = min(len(chars), len(starts), len(ends))
    if min_len == 0:
        return None

    return TTSAlignmentData(
        characters=chars[:min_len],
        character_start_times_seconds=starts[:min_len],
        character_end_times_seconds=ends[:min_len],
    )


def _dedupe_models(primary: str) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for model in (primary, *_FALLBACK_TTS_MODELS):
        cleaned = (model or "").strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            ordered.append(cleaned)
    return ordered


ELEVEN_LABS_VOICES: dict[str, str] = {
    "female": "fUesUKVrbYRcEnWoLXet",  # Citra (muda: remaja/dewasa)
    "male": "SCDJ1Fy4al0KS1awS6H9",  # Janu (muda: remaja/dewasa)
    "female_old": "uQyqjJGSy9EJK7ZcWe4B",  # Lunetta (tua: lansia)
    "male_old": "gQQvBatMocMgEreeSqHb",  # Baron (tua: lansia)
}


def _is_elderly_age(kategori_usia: str | None) -> bool:
    low = (kategori_usia or "").strip().lower()
    if not low:
        return False
    return any(kw in low for kw in ("lansia", "geriatri", "tua", "elderly", "senior"))


class ElevenLabsTTSService:
    """
    Service TTS Bahasa Indonesia berbasis ElevenLabs `convert_with_timestamps`.
    Dirancang fail-safe: jika API key kosong, kuota habis, timeout, atau error jaringan,
    service mengembalikan `TTSResult(audio_base64=None, alignment=None)` agar simulasi
    tetap berjalan normal dengan teks.
    """

    def __init__(
        self,
        *,
        api_key: str | None = None,
        enabled: bool | None = None,
        default_model_id: str | None = None,
        timeout_seconds: float = 18.0,
    ) -> None:
        self.enabled = settings.ELEVENLABS_ENABLED if enabled is None else enabled
        self.api_key = (
            api_key if api_key is not None else settings.resolved_elevenlabs_api_key
        ).strip()
        self.default_model_id = (
            default_model_id or settings.ELEVENLABS_MODEL_ID or "eleven_v4_turbo"
        ).strip()
        self.timeout_seconds = timeout_seconds
        self._client: AsyncElevenLabs | None = (
            AsyncElevenLabs(api_key=self.api_key)
            if (self.enabled and self.api_key)
            else None
        )

    def resolve_voice_id(
        self,
        *,
        voice_id: str | None = None,
        jenis_kelamin: str | None = None,
        kategori_usia: str | None = None,
    ) -> str:
        if voice_id and voice_id.strip():
            return voice_id.strip()

        is_old = _is_elderly_age(kategori_usia)
        clean_gender = (jenis_kelamin or "").strip()
        if _is_male_gender(clean_gender):
            if is_old:
                return (
                    getattr(settings, "ELEVENLABS_MALE_OLD_VOICE_ID", "")
                    or ELEVEN_LABS_VOICES["male_old"]
                ).strip()
            return (
                getattr(settings, "ELEVENLABS_MALE_VOICE_ID", "")
                or ELEVEN_LABS_VOICES["male"]
            ).strip()

        clean_low = clean_gender.lower()
        if clean_low and (
            clean_low in {"p", "f", "w"}
            or any(
                kw in clean_low
                for kw in ("perempuan", "wanita", "female", "cewek", "ibu", "mbak", "nyonya")
            )
        ):
            if is_old:
                return (
                    getattr(settings, "ELEVENLABS_FEMALE_OLD_VOICE_ID", "")
                    or ELEVEN_LABS_VOICES["female_old"]
                ).strip()
            return (
                getattr(settings, "ELEVENLABS_FEMALE_VOICE_ID", "")
                or ELEVEN_LABS_VOICES["female"]
            ).strip()

        if settings.ELEVENLABS_VOICE_ID.strip():
            return settings.ELEVENLABS_VOICE_ID.strip()

        if is_old:
            return (
                getattr(settings, "ELEVENLABS_FEMALE_OLD_VOICE_ID", "")
                or ELEVEN_LABS_VOICES["female_old"]
            ).strip()
        return (
            getattr(settings, "ELEVENLABS_FEMALE_VOICE_ID", "")
            or ELEVEN_LABS_VOICES["female"]
        ).strip()

    async def synthesize_with_timestamps(
        self,
        *,
        text: str,
        voice_id: str | None = None,
        jenis_kelamin: str | None = None,
        kategori_usia: str | None = None,
        model_id: str | None = None,
        emotion: str | None = None,
        emotion_intensity: float | None = None,
        previous_text: str | None = None,
    ) -> TTSResult:
        clean_text = (text or "").strip()
        if not clean_text:
            return TTSResult()

        if self._client is None:
            if not self.enabled:
                logger.info(
                    "ElevenLabs TTS dinonaktifkan (ELEVENLABS_ENABLED=false); memakai fallback teks/lip-sync frontend."
                )
            else:
                logger.warning(
                    "ELEVEN_LABS_API_KEY belum dikonfigurasi; TTS dilewati (fallback teks)."
                )
            return TTSResult()

        chosen_voice = self.resolve_voice_id(
            voice_id=voice_id,
            jenis_kelamin=jenis_kelamin,
            kategori_usia=kategori_usia,
        )
        is_male = _is_male_gender(jenis_kelamin) or chosen_voice in (
            settings.ELEVENLABS_MALE_VOICE_ID.strip(),
            getattr(settings, "ELEVENLABS_MALE_OLD_VOICE_ID", ELEVEN_LABS_VOICES["male_old"]).strip(),
        )
        clean_prev = (previous_text or "").strip()[:240] or None
        models_to_try = _dedupe_models(model_id or self.default_model_id)

        for idx, candidate_model in enumerate(models_to_try, start=1):
            attempt_start = time.perf_counter()
            logger.info(
                "[DEBUG-ELEVENLABS] Mulai percobaan %d/%d | model=%s | voice_id=%s | chars=%d",
                idx,
                len(models_to_try),
                candidate_model,
                chosen_voice,
                len(clean_text),
            )
            voice_settings = resolve_voice_settings(
                emotion,
                intensity=emotion_intensity,
                is_male=is_male,
                model_id=candidate_model,
            )
            kwargs: dict[str, Any] = {
                "voice_id": chosen_voice,
                "text": clean_text,
                "model_id": candidate_model,
                "output_format": "mp3_44100_128",
                "voice_settings": voice_settings,
            }
            if clean_prev and candidate_model.strip().lower() not in _V3_MODELS:
                kwargs["previous_text"] = clean_prev
            if candidate_model in _LANGUAGE_CODE_MODELS:
                kwargs["language_code"] = "id"

            try:
                response = await asyncio.wait_for(
                    self._client.text_to_speech.convert_with_timestamps(**kwargs),
                    timeout=self.timeout_seconds,
                )
                audio_b64 = getattr(response, "audio_base_64", None)
                if not audio_b64:
                    log_provider_latency(
                        "ELEVENLABS",
                        elapsed_ms_since(attempt_start),
                        status="KOSONG",
                        level="warning",
                        model=candidate_model,
                        teks=f"{len(clean_text)} karakter",
                    )
                    logger.warning(
                        "ElevenLabs (%s) mengembalikan audio kosong.", candidate_model
                    )
                    continue

                alignment = _extract_alignment(response)
                elapsed_ms = elapsed_ms_since(attempt_start)
                logger.info(
                    "[DEBUG-ELEVENLABS] BERHASIL | model=%s | voice_id=%s | waktu=%.0f ms | audio=%.1f KB",
                    candidate_model,
                    chosen_voice,
                    elapsed_ms,
                    len(str(audio_b64)) / 1024.0,
                )
                log_provider_latency(
                    "ELEVENLABS",
                    elapsed_ms,
                    status="OK",
                    model=candidate_model,
                    teks=f"{len(clean_text)} karakter",
                    audio=f"{len(str(audio_b64)) / 1024.0:.1f} KB",
                )
                return TTSResult(
                    audio_base64=str(audio_b64),
                    audio_mime_type="audio/mpeg",
                    alignment=alignment,
                )
            except asyncio.TimeoutError:
                log_provider_latency(
                    "ELEVENLABS",
                    elapsed_ms_since(attempt_start),
                    status="TIMEOUT",
                    level="warning",
                    model=candidate_model,
                    teks=f"{len(clean_text)} karakter",
                )
                logger.warning(
                    "ElevenLabs TTS timeout (>%.1fs) pada model '%s'; mencoba model fallback.",
                    self.timeout_seconds,
                    candidate_model,
                )
                continue
            except Exception as exc:
                log_provider_latency(
                    "ELEVENLABS",
                    elapsed_ms_since(attempt_start),
                    status=f"ERROR ({type(exc).__name__})",
                    level="warning",
                    model=candidate_model,
                    teks=f"{len(clean_text)} karakter",
                )
                err_text = str(exc).lower()
                # Jika masalah autentikasi / kuota habis, tidak perlu retry model lain
                if any(
                    marker in err_text
                    for marker in (
                        "401",
                        "unauthorized",
                        "invalid_api_key",
                        "quota",
                        "429",
                        "rate_limit",
                        "payment_required",
                    )
                ):
                    logger.warning(
                        "ElevenLabs TTS gagal (%s); fallback ke teks saja.", exc
                    )
                    break

                logger.warning(
                    "ElevenLabs TTS model '%s' (voice_id=%s) gagal (%s); mencoba model cadangan.",
                    candidate_model,
                    chosen_voice,
                    exc,
                )
                continue

        return TTSResult()
