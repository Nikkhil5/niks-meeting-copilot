"""Centralized local configuration for single-user NIKS Meeting Copilot."""

import os
from functools import lru_cache
from pathlib import Path
from dotenv import find_dotenv, load_dotenv

load_dotenv(find_dotenv())

# The repository root. Relative data paths (SQLite file, ChromaDB folder) are
# resolved against this folder so the backend, the agent and tests all read
# and write the same files no matter which directory they are started from.
PROJECT_ROOT = Path(__file__).resolve().parents[3]


def _resolve_path(value: str) -> str:
    path = Path(value).expanduser()
    if path.is_absolute():
        return str(path)
    return str((PROJECT_ROOT / path).resolve())


def _resolve_sqlite_url(url: str) -> str:
    if not url.startswith("sqlite:///"):
        return url
    raw = url[len("sqlite:///"):]
    if not raw or raw.startswith(":memory:"):
        return url
    return f"sqlite:///{_resolve_path(raw)}"


class Settings:
    """Application settings loaded from local .env."""

    APP_ENV: str = os.getenv("APP_ENV", "development")
    DEBUG: bool = os.getenv("DEBUG", "true").lower() == "true"
    API_HOST: str = os.getenv("API_HOST", "127.0.0.1")
    API_PORT: int = int(os.getenv("API_PORT", "8000"))
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000")

    # Local SQLite database
    DATABASE_URL: str = _resolve_sqlite_url(os.getenv("DATABASE_URL", "sqlite:///./niks.db"))

    # LiveKit WebRTC
    LIVEKIT_URL: str = os.getenv("LIVEKIT_URL", "")
    LIVEKIT_API_KEY: str = os.getenv("LIVEKIT_API_KEY", "")
    LIVEKIT_API_SECRET: str = os.getenv("LIVEKIT_API_SECRET", "")
    LIVEKIT_TOKEN_TTL_SECONDS: int = int(os.getenv("LIVEKIT_TOKEN_TTL_SECONDS", "3600"))

    # Sarvam AI STT
    SARVAM_API_KEY: str = os.getenv("SARVAM_API_KEY") or os.getenv("sarvam_api") or ""
    SARVAM_STT_MODEL: str = os.getenv("SARVAM_STT_MODEL", "saaras:v4")
    SARVAM_STT_MODE: str = os.getenv("SARVAM_STT_MODE", "transcribe")
    SARVAM_WS_URL: str = os.getenv("SARVAM_WS_URL", "wss://api.sarvam.ai/speech-to-text-realtime/ws")

    # Locked Primary LLM (Gemini 3.5 Flash Lite)
    LLM_PROVIDER: str = os.getenv("LLM_PROVIDER", "gemini")
    GEMINI_API_KEY: str = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY") or ""
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    # RAG / ChromaDB
    CHROMA_PERSIST_DIRECTORY: str = _resolve_path(os.getenv("CHROMA_PERSIST_DIRECTORY", "./chroma_db"))
    EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "paraphrase-MiniLM-L3-v2")

    SUPPORTED_SARVAM_MODELS = frozenset({"saaras:v4", "saarika:v2.5", "saarika:v2", "saaras:v2.5"})

    def validate_model_ids(self) -> None:
        """Fail fast with a clear error if configured STT or LLM model IDs are invalid."""
        if self.SARVAM_STT_MODEL not in self.SUPPORTED_SARVAM_MODELS:
            raise ValueError(
                f"Unsupported SARVAM_STT_MODEL '{self.SARVAM_STT_MODEL}'. "
                f"Expected one of: {sorted(self.SUPPORTED_SARVAM_MODELS)}"
            )
        if not self.GEMINI_MODEL or not self.GEMINI_MODEL.startswith("gemini-"):
            raise ValueError(
                f"Invalid GEMINI_MODEL '{self.GEMINI_MODEL}'. Expected a valid 'gemini-*' model ID."
            )


@lru_cache()
def get_settings() -> Settings:
    return Settings()
