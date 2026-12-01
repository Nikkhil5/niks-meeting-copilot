"""Unified STT service selector (Sarvam AI cloud STT or local NVIDIA NeMo)."""

import os
from dotenv import find_dotenv, load_dotenv

load_dotenv(find_dotenv())


def get_stt_service():
    """Return the active STT service based on STT_PROVIDER or available credentials."""
    provider = os.getenv("STT_PROVIDER", "").strip().lower()
    if provider == "sarvam" or (
        not provider and (os.getenv("SARVAM_API_KEY") or os.getenv("sarvam_api"))
    ):
        from app.services.sarvam_stt_service import sarvam_stt_service

        return sarvam_stt_service

    from app.services.nemo_service import nemo_service

    return nemo_service


stt_service = get_stt_service()
