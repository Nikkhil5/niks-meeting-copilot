"""Standardized TranscriptEvent emitter for LiveKit Agent -> FastAPI local bridge."""

import logging
import os
import uuid
from typing import Any, Dict, Literal, Optional

import httpx

from app.schemas.transcript import TranscriptEvent
from app.services.event_bus import event_bus

logger = logging.getLogger(__name__)


class TranscriptEventEmitter:
    """Emits ordered TranscriptEvents from the LiveKit Agent to FastAPI over local HTTP."""

    def __init__(self, session_id: str, backend_url: Optional[str] = None) -> None:
        self.session_id = session_id
        self.backend_url = (backend_url or os.getenv("BACKEND_INTERNAL_URL", "http://127.0.0.1:8000")).rstrip("/")
        self._seq: int = 0
        self._client = httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=2.0))

    def next_sequence(self) -> int:
        self._seq += 1
        return self._seq

    async def emit(
        self,
        text: str,
        is_final: bool,
        track_id: str,
        source_type: Literal["tab_audio", "microphone_audio"] = "tab_audio",
        language: str = "en-IN",
        start_timestamp: int = 0,
        end_timestamp: int = 0,
        speaker_label: Optional[str] = None,
        pitch_hz: Optional[float] = None,
    ) -> None:
        seq = self.next_sequence() if is_final else max(1, self._seq + 1)
        event = TranscriptEvent(
            event_id=str(uuid.uuid4()),
            session_id=self.session_id,
            track_id=track_id,
            source_type=source_type,
            sequence_number=seq,
            text=text,
            language=language,
            start_timestamp=start_timestamp,
            end_timestamp=end_timestamp,
            is_final=is_final,
            speaker_label=speaker_label,
            pitch_hz=pitch_hz,
        )
        try:
            res = await self._client.post(
                f"{self.backend_url}/api/v1/sessions/{self.session_id}/transcript-events",
                json=event.model_dump(),
            )
            if res.status_code < 400:
                return
        except Exception as exc:
            logger.debug("HTTP bridge fallback to local event_bus: %s", exc)

        await event_bus.handle_transcript_event(event)

    async def publish_intelligence_event(self, event_type: str, payload: Dict[str, Any]) -> None:
        """Forward question/context/streaming-answer events to FastAPI WebSocket subscribers."""
        try:
            res = await self._client.post(
                f"{self.backend_url}/api/v1/sessions/{self.session_id}/intelligence-events",
                json={"event_type": event_type, "payload": payload},
            )
            if res.status_code < 400:
                return
        except Exception as exc:
            logger.debug("Intelligence HTTP bridge fallback to local event_bus: %s", exc)

        await event_bus.publish_event(self.session_id, event_type, payload)

    async def close(self) -> None:
        await self._client.aclose()
