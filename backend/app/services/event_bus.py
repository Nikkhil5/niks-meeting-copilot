"""Abstract EventBus, monotonic per-session seq, SQLite WAL + aiosqlite batched writer, and replay."""

from abc import ABC, abstractmethod
import asyncio
from collections import defaultdict, deque
from datetime import datetime, timezone
import json
import logging
from typing import Any, AsyncIterator, Deque, Dict, List, Optional, Set, Tuple
import uuid

import aiosqlite

from app.database.session import db_session_scope, get_sqlite_path
from app.models.db_models import TranscriptSegment
from app.schemas.transcript import TranscriptEvent

logger = logging.getLogger(__name__)

PERSISTED_EVENT_TYPES = frozenset({
    "transcription.final",
    "context.ready",
    "assistant.answer.completed",
})


class AsyncBatchedEventWriter:
    """Batched async SQLite (WAL + aiosqlite) writer for durable session events."""

    def __init__(self, flush_interval_s: float = 0.08, max_batch_size: int = 16) -> None:
        self.flush_interval_s = flush_interval_s
        self.max_batch_size = max_batch_size
        self._pending: List[Tuple[str, str, int, str, str, str]] = []
        self._flush_task: Optional[asyncio.Task] = None
        self._lock = asyncio.Lock()

    def enqueue(self, session_id: str, seq: int, event_type: str, payload: Dict[str, Any]) -> None:
        row = (
            str(uuid.uuid4()),
            session_id,
            seq,
            event_type,
            json.dumps(payload),
            datetime.now(timezone.utc).isoformat(),
        )
        self._pending.append(row)
        try:
            loop = asyncio.get_running_loop()
            if len(self._pending) >= self.max_batch_size:
                loop.create_task(self.flush())
            elif self._flush_task is None or self._flush_task.done():
                self._flush_task = loop.create_task(self._delayed_flush())
        except RuntimeError:
            pass

    async def _delayed_flush(self) -> None:
        await asyncio.sleep(self.flush_interval_s)
        await self.flush()

    async def flush(self) -> None:
        async with self._lock:
            if not self._pending:
                return
            batch = self._pending[:]
            self._pending.clear()

        db_path = get_sqlite_path()
        try:
            async with aiosqlite.connect(db_path) as db:
                await db.execute("PRAGMA journal_mode=WAL;")
                await db.execute("PRAGMA synchronous=NORMAL;")
                await db.executemany(
                    """
                    INSERT OR IGNORE INTO session_events
                    (id, session_id, seq, event_type, payload_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    batch,
                )
                await db.commit()
        except Exception as exc:
            logger.debug("AsyncBatchedEventWriter flush error: %s", exc)

    async def fetch_since(self, session_id: str, last_seq: int) -> List[Dict[str, Any]]:
        await self.flush()
        db_path = get_sqlite_path()
        events: List[Dict[str, Any]] = []
        try:
            async with aiosqlite.connect(db_path) as db:
                async with db.execute(
                    """
                    SELECT seq, event_type, payload_json
                    FROM session_events
                    WHERE session_id = ? AND seq > ?
                    ORDER BY seq ASC
                    """,
                    (session_id, last_seq),
                ) as cursor:
                    async for seq, event_type, payload_json in cursor:
                        events.append({
                            "type": event_type,
                            "session_id": session_id,
                            "seq": seq,
                            "payload": json.loads(payload_json),
                        })
        except Exception as exc:
            logger.debug("AsyncBatchedEventWriter fetch_since error: %s", exc)
        return events


class AbstractEventBus(ABC):
    @abstractmethod
    async def subscribe(self, session_id: str) -> AsyncIterator[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    async def publish_event(self, session_id: str, event_type: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def handle_transcript_event(self, event: TranscriptEvent) -> List[TranscriptEvent]:
        raise NotImplementedError

    @abstractmethod
    async def get_events_since(self, session_id: str, last_seq: int) -> List[Dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def clear_session(self, session_id: str) -> None:
        raise NotImplementedError


class InMemoryEventBus(AbstractEventBus):
    """Default single-worker EventBus with monotonic seq, SQLite WAL persistence, and replay."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = defaultdict(set)
        self._seen_event_ids: Dict[str, Set[str]] = defaultdict(set)
        self._last_sequence: Dict[str, int] = defaultdict(int)
        self._pending_out_of_order: Dict[str, Dict[int, TranscriptEvent]] = defaultdict(dict)
        self._session_seq: Dict[str, int] = defaultdict(int)
        self._recent_durable: Dict[str, Deque[Dict[str, Any]]] = defaultdict(lambda: deque(maxlen=256))
        self._writer = AsyncBatchedEventWriter()

    def _next_seq(self, session_id: str) -> int:
        self._session_seq[session_id] += 1
        return self._session_seq[session_id]

    async def subscribe(self, session_id: str) -> AsyncIterator[Dict[str, Any]]:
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

    async def publish_event(self, session_id: str, event_type: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        seq = self._next_seq(session_id)
        envelope = {
            "type": event_type,
            "session_id": session_id,
            "seq": seq,
            "payload": payload,
        }

        if event_type in PERSISTED_EVENT_TYPES:
            self._recent_durable[session_id].append(envelope)
            self._writer.enqueue(session_id, seq, event_type, payload)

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
        return envelope

    async def get_events_since(self, session_id: str, last_seq: int) -> List[Dict[str, Any]]:
        db_events = await self._writer.fetch_since(session_id, last_seq)
        if db_events:
            return db_events
        return [ev for ev in self._recent_durable.get(session_id, ()) if ev.get("seq", 0) > last_seq]

    def _persist_final_segment(self, event: TranscriptEvent) -> bool:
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
        if event.event_id in self._seen_event_ids[event.session_id]:
            return []
        self._seen_event_ids[event.session_id].add(event.event_id)

        if not event.is_final:
            # Ephemeral partial: WebSocket only, never persisted to SQLite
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
        self._session_seq.pop(session_id, None)
        self._recent_durable.pop(session_id, None)


class RedisEventBusStub(AbstractEventBus):
    """Optional multi-worker Redis Pub/Sub EventBus stub (activate via REDIS_URL when scaling)."""

    def __init__(self, redis_url: str) -> None:
        self.redis_url = redis_url

    async def subscribe(self, session_id: str) -> AsyncIterator[Dict[str, Any]]:
        raise NotImplementedError("RedisEventBusStub requires redis.asyncio integration")
        yield {}

    async def publish_event(self, session_id: str, event_type: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError("RedisEventBusStub requires redis.asyncio integration")

    async def handle_transcript_event(self, event: TranscriptEvent) -> List[TranscriptEvent]:
        raise NotImplementedError("RedisEventBusStub requires redis.asyncio integration")

    async def get_events_since(self, session_id: str, last_seq: int) -> List[Dict[str, Any]]:
        raise NotImplementedError("RedisEventBusStub requires redis.asyncio integration")

    def clear_session(self, session_id: str) -> None:
        pass


SessionEventBus = InMemoryEventBus
event_bus: AbstractEventBus = InMemoryEventBus()
