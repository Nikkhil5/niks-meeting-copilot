"""LiveKit Python Meeting Agent subscribing to tab_audio & microphone_audio tracks."""

import asyncio
import json
import logging
from typing import Dict, Literal, Optional

from agents.acoustic_diarizer import create_diarizer
from agents.audio_processor import BoundedAudioQueue, convert_to_sarvam_pcm16
from agents.realtime_intelligence import RealtimeIntelligenceEngine
from agents.sarvam_realtime_stt import SarvamRealtimeSTTClient
from agents.transcript_events import TranscriptEventEmitter
from agents.utterance_aligner import UtteranceAligner
from app.core.config import get_settings
from app.core.security import create_livekit_token
from app.services.event_bus import event_bus

logger = logging.getLogger(__name__)


def resolve_source_type(track_name: str, participant_metadata: str = "") -> Literal["tab_audio", "microphone_audio"]:
    """Determine whether an incoming LiveKit track is tab_audio or microphone_audio."""
    lowered = (track_name or "").lower()
    if "mic" in lowered:
        return "microphone_audio"
    if "tab" in lowered:
        return "tab_audio"
    if participant_metadata:
        try:
            meta = json.loads(participant_metadata)
            if meta.get("source_type") in {"tab_audio", "microphone_audio"}:
                return meta["source_type"]
        except json.JSONDecodeError:
            pass
    return "tab_audio"


class MeetingRoomAgent:
    """Connects to a single LiveKit room and streams each audio track to Sarvam Realtime STT."""

    def __init__(self, session_id: str, room_name: str) -> None:
        self.session_id = session_id
        self.room_name = room_name
        self.emitter = TranscriptEventEmitter(session_id=session_id)
        self.intelligence = RealtimeIntelligenceEngine(
            session_id=session_id,
            publish_fn=self.emitter.publish_intelligence_event,
        )
        self.aligner = UtteranceAligner()
        self._track_tasks: Dict[str, asyncio.Task] = {}
        self._track_queues: Dict[str, BoundedAudioQueue] = {}
        self._stt_clients: Dict[str, SarvamRealtimeSTTClient] = {}
        self._room = None
        self._is_paused: bool = False

    def set_paused(self, paused: bool) -> None:
        """Pause or resume audio forwarding and transcription for this session."""
        self._is_paused = paused

    async def handle_track_subscribed(
        self,
        track_id: str,
        track_name: str,
        participant_metadata: str,
        audio_stream: object,
    ) -> None:
        """Start an isolated STT pipeline for a newly subscribed LiveKit audio track."""
        source_type = resolve_source_type(track_name, participant_metadata)
        await event_bus.publish_event(
            self.session_id,
            "audio.track_added",
            {"track_id": track_id, "source_type": source_type},
        )

        queue = BoundedAudioQueue(maxsize=100)
        stt_client = SarvamRealtimeSTTClient()
        is_mic = source_type == "microphone_audio"
        diarizer = None if is_mic else create_diarizer(prefix="Speaker")
        self._track_queues[track_id] = queue
        self._stt_clients[track_id] = stt_client

        async def _on_stt_event(ev: dict) -> None:
            if self._is_paused and ev.get("kind") != "status":
                return
            if ev.get("kind") == "status":
                await self.emitter.publish_intelligence_event(
                    "sarvam.status",
                    {"status": ev.get("status", "disconnected"), "track_id": track_id},
                )
            elif ev.get("kind") == "vad":
                await self.intelligence.handle_vad_event(ev["event"], ev.get("received_at"))
            elif ev.get("kind") == "transcript":
                is_final_seg = bool(ev.get("is_final"))
                assign_fn = (
                    (lambda _f: ("You", None))
                    if is_mic
                    else (lambda f: diarizer.assign_speaker(is_final=f))
                )
                drop_echo, speaker_label, pitch_hz, start_ms, end_ms = self.aligner.align_transcript(
                    track_id=track_id,
                    source_type=source_type,
                    text=ev["text"],
                    is_final=is_final_seg,
                    assign_fn=assign_fn,
                )
                if drop_echo:
                    logger.debug("Dropped mic echo duplicate for session %s: %s", self.session_id, ev["text"])
                    return

                asyncio.create_task(
                    self.emitter.emit(
                        text=ev["text"],
                        is_final=is_final_seg,
                        track_id=track_id,
                        source_type=source_type,
                        language=ev.get("language", "en-IN"),
                        start_timestamp=start_ms,
                        end_timestamp=end_ms,
                        speaker_label=speaker_label,
                        pitch_hz=pitch_hz,
                    )
                )
                if is_final_seg:
                    asyncio.create_task(
                        self.intelligence.handle_final_transcript(
                            ev["text"], source_type=source_type, received_at=ev.get("received_at")
                        )
                    )
                elif source_type == "tab_audio":
                    asyncio.create_task(
                        self.intelligence.handle_partial_transcript(
                            ev["text"], received_at=ev.get("received_at")
                        )
                    )
            elif ev.get("kind") == "error":
                await self.emitter.publish_intelligence_event(
                    "sarvam.status",
                    {"status": "error", "error": ev.get("error", "STT error"), "track_id": track_id},
                )
                await event_bus.publish_event(
                    self.session_id,
                    "session.error",
                    {"track_id": track_id, "error": ev.get("error", "STT error")},
                )

        async def _pump_audio() -> None:
            frames_seen = 0
            pcm_batch = bytearray()
            batch_bytes = 2560  # 80ms @ 16kHz mono PCM16 (reduces WS frames 8x vs 10ms)
            try:
                async for frame_event in audio_stream:  # type: ignore[attr-defined]
                    if self._is_paused:
                        continue
                    self.intelligence.mark_audio_received()
                    frame = getattr(frame_event, "frame", frame_event)
                    raw_pcm = bytes(getattr(frame, "data", b""))
                    sample_rate = int(getattr(frame, "sample_rate", 48000))
                    channels = int(getattr(frame, "num_channels", 1))
                    pcm16 = convert_to_sarvam_pcm16(raw_pcm, sample_rate=sample_rate, channels=channels)
                    if pcm16:
                        self.aligner.advance_audio_clock(track_id, pcm16)
                        if diarizer is not None:
                            diarizer.process_pcm16(pcm16)
                        pcm_batch.extend(pcm16)
                        if len(pcm_batch) >= batch_bytes:
                            queue.put_nowait_drop_oldest(bytes(pcm_batch))
                            pcm_batch.clear()
                            frames_seen += 1
                            if frames_seen == 1 or frames_seen % 15 == 0:
                                asyncio.create_task(
                                    self.emitter.publish_intelligence_event(
                                        "audio.frames_received",
                                        {"track_id": track_id, "source_type": source_type, "frames": frames_seen},
                                    )
                                )
            finally:
                if pcm_batch:
                    queue.put_nowait_drop_oldest(bytes(pcm_batch))
                    pcm_batch.clear()
                await queue.close()

        async def _run_track() -> None:
            pump_task = asyncio.create_task(_pump_audio())
            stt_task = asyncio.create_task(stt_client.stream_session(queue, _on_stt_event))
            try:
                await asyncio.gather(pump_task, stt_task)
            except asyncio.CancelledError:
                pump_task.cancel()
                stt_task.cancel()
                raise

        self._track_tasks[track_id] = asyncio.create_task(_run_track())

    async def handle_track_unsubscribed(self, track_id: str) -> None:
        queue = self._track_queues.pop(track_id, None)
        if queue:
            await queue.close()
        client = self._stt_clients.pop(track_id, None)
        if client:
            await client.close()
        task = self._track_tasks.pop(track_id, None)
        if task and not task.done():
            task.cancel()
        await event_bus.publish_event(
            self.session_id,
            "audio.track_removed",
            {"track_id": track_id},
        )

    async def run(self) -> None:
        """Connect to LiveKit room using `livekit.rtc` and process subscribed audio tracks."""
        settings = get_settings()
        if not settings.LIVEKIT_URL or not settings.LIVEKIT_API_KEY or not settings.LIVEKIT_API_SECRET:
            raise RuntimeError("LiveKit credentials are not configured")

        try:
            from livekit import rtc  # type: ignore
        except ImportError as exc:
            raise RuntimeError("livekit Python SDK is not installed. Install `livekit` and `livekit-agents`.") from exc

        token = create_livekit_token(
            room_name=self.room_name,
            identity=f"niks-agent-{self.session_id[:8]}",
            name="NIKS Agent",
            can_publish=False,
            can_subscribe=True,
        )
        room = rtc.Room()
        self._room = room

        @room.on("track_subscribed")
        def _on_track(track, publication, participant):
            if track.kind == rtc.TrackKind.KIND_AUDIO:
                audio_stream = rtc.AudioStream(track)
                asyncio.create_task(
                    self.handle_track_subscribed(
                        track_id=publication.sid,
                        track_name=publication.name or "",
                        participant_metadata=participant.metadata or "",
                        audio_stream=audio_stream,
                    )
                )

        @room.on("track_unsubscribed")
        def _on_track_removed(_track, publication, _participant):
            asyncio.create_task(self.handle_track_unsubscribed(publication.sid))

        await room.connect(settings.LIVEKIT_URL, token)
        logger.info("Agent joined LiveKit room %s for session %s", self.room_name, self.session_id)
        try:
            while True:
                await asyncio.sleep(1.0)
        except asyncio.CancelledError:
            await self.cleanup()
            raise

    async def cleanup(self) -> None:
        for tid in list(self._track_tasks.keys()):
            await self.handle_track_unsubscribed(tid)
        await self.intelligence.cleanup()
        await self.emitter.close()
        if self._room is not None:
            try:
                await self._room.disconnect()
            except Exception:
                pass
