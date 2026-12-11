"""Local asyncio event bus with transcript ordering, deduplication, and SQLite persistence."""

import asyncio
from collections import defaultdict
import logging
from typing import Any, AsyncIterator, Dict, List, Set

from app.database.session import db_session_scope
from app.models.db_models import TranscriptSegment
from app.schemas.transcript import TranscriptEvent

logger = logging.getLogger(__name__)


class SessionEventBus:
    """Distributes real-time session events to local WebSocket subscribers."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = defaultdict(set)
        self._seen_event_ids: Dict[str, Set[str]] = defaultdict(set)
        self._last_sequence: Dict[str, int] = defaultdict(int)
        self._pending_out_of_order: Dict[str, Dict[int, TranscriptEvent]] = defaultdict(dict)

    async def subscribe(self, session_id: str) -> AsyncIterator[Dict[str, Any]]:
        """Yield events published for a given session_id."""
        queue: asyncio.Queue = asyncio.Queue(maxsize=256)
        self._subscribers[session_id].add(queue)
        try:
            while True:
                event = await queue.get()
                yield event
        finally:
            self._subscribers[session_id].discard(queue)
            if not self._subscribers[session_id]:
                self._subscribers.pop(session_id, None)

    async def publish_event(self, session_id: str, event_type: str, payload: Dict[str, Any]) -> None:
        """Broadcast an application event to all local WebSocket subscribers."""
        envelope = {
            "type": event_type,
            "session_id": session_id,
            "payload": payload,
        }
        for queue in list(self._subscribers.get(session_id, ())):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(envelope)
            except asyncio.QueueFull:
                pass

    def _persist_final_segment(self, event: TranscriptEvent) -> bool:
        """Persist finalized transcript segment to SQLite before notifying clients."""
        with db_session_scope() as db:
            if db.query(TranscriptSegment).filter(TranscriptSegment.event_id == event.event_id).first():
                return False
            if (
                db.query(TranscriptSegment)
                .filter(
                    TranscriptSegment.session_id == event.session_id,
                    TranscriptSegment.sequence_number == event.sequence_number,
                )
                .first()
            ):
                return False

            db.add(
                TranscriptSegment(
                    id=event.transcript_id,
                    event_id=event.event_id,
                    session_id=event.session_id,
                    track_id=event.track_id,
                    source_type=event.source_type,
                    sequence_number=event.sequence_number,
                    text=event.text,
                    language=event.language,
                    start_timestamp=event.start_timestamp,
                    end_timestamp=event.end_timestamp,
                    is_final=True,
                )
            )
        return True

    async def handle_transcript_event(self, event: TranscriptEvent) -> List[TranscriptEvent]:
        """Deduplicate, order finalized segments, persist to SQLite, and broadcast."""
        if event.event_id in self._seen_event_ids[event.session_id]:
            return []
        self._seen_event_ids[event.session_id].add(event.event_id)

        if not event.is_final:
            await self.publish_event(event.session_id, "transcription.partial", event.model_dump())
            return [event]

        emitted: List[TranscriptEvent] = []
        session_id = event.session_id
        expected_seq = self._last_sequence[session_id] + 1

        if event.sequence_number < expected_seq:
            if self._persist_final_segment(event):
                await self.publish_event(session_id, "transcription.final", event.model_dump())
                emitted.append(event)
            return emitted

        self._pending_out_of_order[session_id][event.sequence_number] = event

        while expected_seq in self._pending_out_of_order[session_id]:
            ready = self._pending_out_of_order[session_id].pop(expected_seq)
            self._last_sequence[session_id] = expected_seq
            if self._persist_final_segment(ready):
                await self.publish_event(session_id, "transcription.final", ready.model_dump())
                emitted.append(ready)
            expected_seq += 1

        return emitted

    def clear_session(self, session_id: str) -> None:
        self._seen_event_ids.pop(session_id, None)
        self._last_sequence.pop(session_id, None)
        self._pending_out_of_order.pop(session_id, None)


event_bus = SessionEventBus()
