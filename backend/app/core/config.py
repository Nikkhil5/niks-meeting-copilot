"""Centralized local configuration for single-user NIKS Meeting Copilot."""

import os
from functools import lru_cache
from dotenv import find_dotenv, load_dotenv

load_dotenv(find_dotenv())


class Settings:
    """Application settings loaded from local .env."""

    APP_ENV: str = os.getenv("APP_ENV", "development")
    DEBUG: bool = os.getenv("DEBUG", "true").lower() == "true"
    API_HOST: str = os.getenv("API_HOST", "127.0.0.1")
    API_PORT: int = int(os.getenv("API_PORT", "8000"))
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000")

    # Local SQLite database
    DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./niks.db")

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
    STT_PROVIDER: str = os.getenv("STT_PROVIDER", "sarvam")

    # Locked Primary LLM (Gemini 3.5 Flash Lite)
    LLM_PROVIDER: str = os.getenv("LLM_PROVIDER", "gemini")
    GEMINI_API_KEY: str = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY") or ""
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    # RAG / ChromaDB
    CHROMA_PERSIST_DIRECTORY: str = os.getenv("CHROMA_PERSIST_DIRECTORY", "./chroma_db")
    EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "paraphrase-MiniLM-L3-v2")


@lru_cache()
def get_settings() -> Settings:
    return Settings()
