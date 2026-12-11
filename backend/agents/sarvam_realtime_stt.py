"""Sarvam AI Realtime Streaming STT WebSocket client (`saaras:v4`, `stream_type=fast`, VAD)."""

import asyncio
import base64
from collections import deque
import json
import logging
import os
import random
import time
from typing import Any, Awaitable, Callable, Deque, Dict, Optional
from urllib.parse import urlencode

import websockets

from app.core.config import get_settings

logger = logging.getLogger(__name__)

TranscriptCallback = Callable[[Dict[str, Any]], Awaitable[None]]

SUPPORTED_VAD_SILENCE_MS = (400, 600, 800)


class SarvamRealtimeSTTClient:
    """Persistent WebSocket client streaming 16 kHz mono PCM16 audio to Sarvam AI."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        ws_url: Optional[str] = None,
        model: Optional[str] = None,
        language_code: str = "auto",
        mode: Optional[str] = None,
        stream_type: str = "fast",
        silence_duration_ms: Optional[int] = None,
        max_retries: int = 5,
    ) -> None:
        settings = get_settings()
        self.api_key = api_key or settings.SARVAM_API_KEY
        self.ws_url = ws_url or settings.SARVAM_WS_URL
        self.model = model or settings.SARVAM_STT_MODEL or "saaras:v4"
        self.language_code = language_code
        raw_mode = (mode or settings.SARVAM_STT_MODE or "transcribe").strip().lower()
        self.mode = raw_mode if raw_mode in {"transcribe", "translate", "verbatim", "translit", "codemix"} else "transcribe"
        self.stream_type = os.getenv("SARVAM_STREAM_TYPE", stream_type)
        env_vad = int(os.getenv("SARVAM_VAD_SILENCE_MS", "400"))
        self.silence_duration_ms = silence_duration_ms if silence_duration_ms is not None else env_vad
        self.max_retries = max_retries
        self._ws = None
        self._closed = False
        self._audio_ring_buffer: Deque[bytes] = deque(maxlen=40)  # ~3.2s audio ring buffer for reconnect replay

    def build_ws_uri(self) -> str:
        is_realtime = "speech-to-text-realtime" in self.ws_url
        if is_realtime:
            params: Dict[str, Any] = {
                "language_code": self.language_code,
                "model": self.model,
                "stream_type": self.stream_type,
                "vad_signals": "true",
                "silence_duration_ms": self.silence_duration_ms,
            }
        else:
            params = {
                "language-code": self.language_code,
                "model": self.model,
                "mode": self.mode,
            }
        sep = "&" if "?" in self.ws_url else "?"
        return f"{self.ws_url}{sep}{urlencode(params)}"

    def build_audio_payload(self, pcm16_bytes: bytes) -> str:
        encoded = base64.b64encode(pcm16_bytes).decode("ascii")
        if "speech-to-text-realtime" in self.ws_url:
            return json.dumps({"event": "audio_input", "audio": encoded})
        return json.dumps(
            {
                "audio": {
                    "data": encoded,
                    "sample_rate": "16000",
                    "encoding": "pcm_s16le",
                }
            }
        )

    @staticmethod
    def parse_server_message(raw_message: str) -> Optional[Dict[str, Any]]:
        """Normalize Sarvam WebSocket event into transcript.partial/final, VAD, or error."""
        received_at = time.perf_counter()
        try:
            data = json.loads(raw_message)
        except json.JSONDecodeError:
            return None

        event_type = str(data.get("type") or data.get("event") or "").lower()
        payload = data.get("data") if isinstance(data.get("data"), dict) else data

        if "error" in event_type or data.get("error"):
            return {
                "kind": "error",
                "error": str(data.get("error") or payload.get("message") or "Sarvam WS error"),
                "received_at": received_at,
            }

        signal_type = str(payload.get("signal_type") or event_type).lower()
        if signal_type in {"start_speech", "speech_start", "vad.speech_start"}:
            return {"kind": "vad", "event": "vad.speech_start", "received_at": received_at}
        if signal_type in {"end_speech", "speech_end", "vad.speech_end"}:
            return {"kind": "vad", "event": "vad.speech_end", "received_at": received_at}

        transcript = (
            payload.get("transcript")
            or payload.get("text")
            or data.get("transcript")
            or ""
        ).strip()

        if not transcript:
            return None

        is_final = bool(
            payload.get("is_final")
            if "is_final" in payload
            else event_type in {"final", "transcript.final", "transcript_final", "data"}
        )
        return {
            "kind": "transcript",
            "text": transcript,
            "is_final": is_final,
            "language": str(payload.get("language_code") or payload.get("language") or "en-IN"),
            "start_timestamp": int(payload.get("start_time_ms") or 0),
            "end_timestamp": int(payload.get("end_time_ms") or 0),
            "received_at": received_at,
        }

    async def stream_session(
        self,
        audio_queue: Any,
        on_event: TranscriptCallback,
    ) -> None:
        """Keep one persistent WebSocket connection and stream PCM16 frames with bounded retries."""
        if not self.api_key:
            raise RuntimeError("Sarvam API key is missing")

        attempt = 0
        uri = self.build_ws_uri()
        headers = {"Api-Subscription-Key": self.api_key}

        while not self._closed:
            try:
                async with websockets.connect(uri, additional_headers=headers, ping_interval=20) as ws:
                    self._ws = ws
                    reconnecting = attempt > 0
                    attempt = 0
                    await on_event({"kind": "status", "status": "connected"})

                    if reconnecting and self._audio_ring_buffer:
                        for buffered_frame in list(self._audio_ring_buffer):
                            await ws.send(self.build_audio_payload(buffered_frame))

                    async def _send_loop() -> None:
                        while not self._closed:
                            frame = await audio_queue.get()
                            if frame is None:
                                break
                            self._audio_ring_buffer.append(frame)
                            await ws.send(self.build_audio_payload(frame))

                    async def _recv_loop() -> None:
                        async for raw in ws:
                            parsed = self.parse_server_message(raw if isinstance(raw, str) else raw.decode("utf-8"))
                            if parsed is not None:
                                await on_event(parsed)

                    send_task = asyncio.create_task(_send_loop())
                    recv_task = asyncio.create_task(_recv_loop())
                    done, pending = await asyncio.wait(
                        {send_task, recv_task},
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    for task in pending:
                        task.cancel()
                    for task in done:
                        exc = task.exception()
                        if exc and not isinstance(exc, asyncio.CancelledError):
                            raise exc
                    return
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                attempt += 1
                if attempt > self.max_retries:
                    logger.error("Sarvam Realtime STT exceeded max retries (%d): %s", self.max_retries, exc)
                    await on_event({"kind": "error", "error": f"Sarvam STT disconnected: {exc}"})
                    return
                backoff = min(30.0, (2 ** (attempt - 1)) + random.uniform(0.0, 0.5))
                logger.warning("Sarvam WS retry %d/%d in %.2fs: %s", attempt, self.max_retries, backoff, exc)
                await asyncio.sleep(backoff)

    async def close(self) -> None:
        self._closed = True
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:
                pass
