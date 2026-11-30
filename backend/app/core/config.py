from functools import lru_cache
import os
from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

load_dotenv()  # Load environment variables from .env file


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    SUPABASE_URL: str = os.getenv("SUPABASE_URL", "")
    SUPABASE_KEY: str = os.getenv("SUPABASE_KEY", "")
    SUPABASE_SECRET_KEY: str = os.getenv("SUPABASE_SECRET_KEY", "")
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")

    # Groq Whisper STT configuration
    GROQ_API_KEY: str = os.getenv("GROQ_API_KEY", "")
    GROQ_STT_MODEL: str = os.getenv("GROQ_STT_MODEL", "whisper-large-v3-turbo")

    # ElevenLabs TTS configuration (mendukung nama env ELEVEN_LABS_API_KEY maupun ELEVENLABS_API_KEY)
    ELEVENLABS_ENABLED: bool = os.getenv("ELEVENLABS_ENABLED", "true").strip().lower() in (
        "1",
        "true",
        "yes",
        "on",
    )
    ELEVEN_LABS_API_KEY: str = os.getenv("ELEVEN_LABS_API_KEY", "")
    ELEVENLABS_API_KEY: str = os.getenv("ELEVENLABS_API_KEY", "")
    ELEVENLABS_MODEL_ID: str = os.getenv("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2")
    ELEVENLABS_VOICE_ID: str = os.getenv("ELEVENLABS_VOICE_ID", "")
    ELEVENLABS_FEMALE_VOICE_ID: str = os.getenv(
        "ELEVENLABS_FEMALE_VOICE_ID",
        "EXAVITQu4vr4xnSDxMaL",  # Sarah - suara wanita natural multibahasa
    )
    ELEVENLABS_MALE_VOICE_ID: str = os.getenv(
        "ELEVENLABS_MALE_VOICE_ID",
        "pNInz6obpgDQGcFmaJgB",  # Adam - suara pria natural multibahasa
    )

    @property
    def resolved_elevenlabs_api_key(self) -> str:
        return (self.ELEVEN_LABS_API_KEY or self.ELEVENLABS_API_KEY or "").strip()


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
