"""Realtime Intelligence Engine: utterance lifecycle, prefetch, streaming Gemini, and latency metrics."""

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
import logging
import os
import time
from typing import Any, Awaitable, Callable, Dict, Optional
import uuid

from agents.question_detector import QuestionDetector
from app.database.session import db_session_scope
from app.models.db_models import ConversationMessage
from app.services.llm_gateway import llm_gateway
from app.services.realtime_context import realtime_context

logger = logging.getLogger(__name__)

PublishEventFn = Callable[[str, Dict[str, Any]], Awaitable[None]]


class UtteranceState(str, Enum):
    IDLE = "IDLE"
    SPEECH_STARTED = "SPEECH_STARTED"
    PARTIAL_UPDATED = "PARTIAL_UPDATED"
    QUESTION_CANDIDATE = "QUESTION_CANDIDATE"
    CONTEXT_PREPARING = "CONTEXT_PREPARING"
    SPEECH_ENDED = "SPEECH_ENDED"
    FINAL_TRANSCRIPT = "FINAL_TRANSCRIPT"
    QUESTION_CONFIRMED = "QUESTION_CONFIRMED"
    ANSWER_GENERATING = "ANSWER_GENERATING"
    ANSWER_COMPLETED = "ANSWER_COMPLETED"


@dataclass
class LatencyTracker:
    audio_received_at: Optional[float] = None
    partial_transcript_received_at: Optional[float] = None
    question_candidate_detected_at: Optional[float] = None
    context_prefetch_started_at: Optional[float] = None
    context_ready_at: Optional[float] = None
    speech_end_at: Optional[float] = None
    final_transcript_received_at: Optional[float] = None
    question_confirmed_at: Optional[float] = None
    gemini_request_started_at: Optional[float] = None
    first_token_received_at: Optional[float] = None
    answer_completed_at: Optional[float] = None

    def compute_metrics_ms(self) -> Dict[str, Optional[float]]:
        def _diff(a: Optional[float], b: Optional[float]) -> Optional[float]:
            if a is not None and b is not None and b >= a:
                return round((b - a) * 1000.0, 2)
            return None

        return {
            "audio_to_partial_ms": _diff(self.audio_received_at, self.partial_transcript_received_at),
            "speech_end_to_final_ms": _diff(self.speech_end_at, self.final_transcript_received_at),
            "final_to_gemini_start_ms": _diff(self.question_confirmed_at, self.gemini_request_started_at),
            "gemini_ttft_ms": _diff(self.gemini_request_started_at, self.first_token_received_at),
            "question_end_to_first_answer_ms": _diff(self.question_confirmed_at, self.first_token_received_at),
            "question_end_to_complete_ms": _diff(self.question_confirmed_at, self.answer_completed_at),
        }


class RealtimeIntelligenceEngine:
    """Session-scoped orchestrator overlapping STT, question detection, RAG prefetch, and Gemini streaming."""

    def __init__(self, session_id: str, publish_fn: PublishEventFn) -> None:
        self.session_id = session_id
        self.publish_fn = publish_fn
        self.detector = QuestionDetector()
        self.state: UtteranceState = UtteranceState.IDLE
        self.current_utterance_id: str = str(uuid.uuid4())
        self.current_partial_text: str = ""
        self.current_candidate: Optional[Dict[str, Any]] = None
        self.speculative_enabled: bool = os.getenv("SPECULATIVE_GENERATION_ENABLED", "false").lower() == "true"
        self.question_debounce_seconds: float = float(os.getenv("QUESTION_DEBOUNCE_SECONDS", "0.15"))
        self.suggest_on_discussion: bool = os.getenv("SUGGEST_ON_DISCUSSION", "true").lower() == "true"

        self._active_answer_task: Optional[asyncio.Task] = None
        self._debounce_task: Optional[asyncio.Task] = None
        self._active_response_id: Optional[str] = None
        self._latency = LatencyTracker()

    def mark_audio_received(self) -> None:
        if self._latency.audio_received_at is None:
            self._latency.audio_received_at = time.perf_counter()

    def _event_envelope(
        self,
        event_type: str,
        response_id: str = "",
        sequence_number: int = 0,
        text: str = "",
        status: str = "active",
        extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "session_id": self.session_id,
            "response_id": response_id,
            "sequence_number": sequence_number,
            "event_type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "text": text,
            "status": status,
        }
        if extra:
            payload.update(extra)
        return payload

    async def handle_vad_event(self, event_name: str, received_at: Optional[float] = None) -> None:
        ts = received_at or time.perf_counter()
        if event_name == "vad.speech_start":
            self.state = UtteranceState.SPEECH_STARTED
            self.current_utterance_id = str(uuid.uuid4())
            self.current_partial_text = ""
            self.current_candidate = None
            self._latency = LatencyTracker(audio_received_at=self._latency.audio_received_at or ts)
        elif event_name == "vad.speech_end":
            self.state = UtteranceState.SPEECH_ENDED
            self._latency.speech_end_at = ts

    async def handle_partial_transcript(self, text: str, received_at: Optional[float] = None) -> None:
        """Track partial transcript latency without triggering question detection or prefetch."""
        cleaned = (text or "").strip()
        if not cleaned or cleaned == self.current_partial_text:
            return

        now = received_at or time.perf_counter()
        if self._latency.partial_transcript_received_at is None:
            self._latency.partial_transcript_received_at = now

        self.current_partial_text = cleaned
        self.state = UtteranceState.PARTIAL_UPDATED

    async def _notify_context_ready(self, prefetch_task: asyncio.Task, question: str) -> None:
        try:
            ctx = await prefetch_task
            self._latency.context_ready_at = ctx.ready_at
            await self.publish_fn(
                "context.ready",
                self._event_envelope(
                    "context.ready",
                    text=question,
                    status="ready",
                    extra={"chunk_count": len(ctx.rag_chunks)},
                ),
            )
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.debug("Context prefetch notification error: %s", exc)

    async def handle_final_transcript(
        self,
        text: str,
        source_type: str = "tab_audio",
        received_at: Optional[float] = None,
    ) -> None:
        """Confirm finalized question (if any), cancel stale answer, and stream Gemini response."""
        cleaned = (text or "").strip()
        if not cleaned:
            return

        now = received_at or time.perf_counter()
        self._latency.final_transcript_received_at = now
        self.state = UtteranceState.FINAL_TRANSCRIPT
        self.current_partial_text = ""

        # Always add finalized utterance to bounded session memory
        mem = realtime_context.get_memory(self.session_id)
        mem.add_utterance(f"[{source_type}] {cleaned}")

        # Auto-trigger answers for both tab_audio and microphone_audio turns
        if source_type not in ("tab_audio", "microphone_audio"):
            return

        detection = self.detector.detect(cleaned, is_final=True)
        is_question = bool(detection["is_candidate"])
        word_count = len(cleaned.split())

        if not is_question:
            # Also generate adaptive discussion replies on meaningful finalized turns
            if not self.suggest_on_discussion or word_count < 3:
                return

        if self.detector.is_duplicate(cleaned):
            return
        self.detector.mark_seen(cleaned)

        lowered = cleaned.lower()
        deep_keywords = (
            "explain", "describe", "architecture", "walk me through", "design",
            "how would you", "compare", "tradeoff", "trade-off", "why did you",
            "detail", "deep dive", "approach", "strategy", "roadmap",
        )
        if word_count >= 22 or any(k in lowered for k in deep_keywords) or (not is_question and len(mem.recent_utterances) >= 4):
            reply_mode = "detailed"
            word_budget = "100-150 words"
            max_tokens = 340
        elif not is_question and word_count <= 8:
            reply_mode = "brief"
            word_budget = "0-50 words"
            max_tokens = 160
        else:
            reply_mode = "standard"
            word_budget = "50-100 words"
            max_tokens = 240

        self._latency.question_confirmed_at = time.perf_counter()
        self.state = UtteranceState.QUESTION_CONFIRMED

        await self.publish_fn(
            "question.detected",
            self._event_envelope(
                "question.detected",
                text=cleaned,
                status="confirmed",
                extra={
                    "confidence": detection["confidence"],
                    "question_type": detection["question_type"] if is_question else "discussion",
                    "reply_mode": reply_mode,
                    "word_budget": word_budget,
                    "is_discussion_suggestion": not is_question,
                    "utterance_id": self.current_utterance_id,
                },
            ),
        )

        await self.cancel_active_generation()
        if self._debounce_task and not self._debounce_task.done():
            self._debounce_task.cancel()

        response_id = str(uuid.uuid4())
        self._active_response_id = response_id
        latency_snapshot = LatencyTracker(
            audio_received_at=self._latency.audio_received_at,
            partial_transcript_received_at=self._latency.partial_transcript_received_at,
            question_candidate_detected_at=self._latency.question_candidate_detected_at,
            context_prefetch_started_at=self._latency.context_prefetch_started_at,
            context_ready_at=self._latency.context_ready_at,
            speech_end_at=self._latency.speech_end_at,
            final_transcript_received_at=self._latency.final_transcript_received_at,
            question_confirmed_at=self._latency.question_confirmed_at,
        )

        async def _debounced_start() -> None:
            if self.question_debounce_seconds > 0:
                await asyncio.sleep(self.question_debounce_seconds)
            self._active_answer_task = asyncio.create_task(
                self._stream_answer(
                    response_id,
                    cleaned,
                    latency_snapshot,
                    reply_mode=reply_mode,
                    word_budget=word_budget,
                    max_tokens=max_tokens,
                )
            )
            await self._active_answer_task

        self._debounce_task = asyncio.create_task(_debounced_start())

    async def cancel_active_generation(self) -> None:
        if self._active_answer_task and not self._active_answer_task.done():
            stale_id = self._active_response_id or ""
            self._active_answer_task.cancel()
            try:
                await self._active_answer_task
            except asyncio.CancelledError:
                pass
            await self.publish_fn(
                "assistant.answer.cancelled",
                self._event_envelope("assistant.answer.cancelled", response_id=stale_id, status="cancelled"),
            )

    def _persist_qa_turn(self, question: str, answer: str) -> None:
        try:
            with db_session_scope() as db:
                db.add(ConversationMessage(session_id=self.session_id, role="user", content=question))
                db.add(ConversationMessage(session_id=self.session_id, role="assistant", content=answer))
        except Exception as exc:
            logger.debug("Skipping QA persistence (session may not exist in DB): %s", exc)

    async def _stream_answer(
        self,
        response_id: str,
        question: str,
        tracker: LatencyTracker,
        reply_mode: str = "standard",
        word_budget: str = "50-100 words",
        max_tokens: int = 240,
    ) -> None:
        self.state = UtteranceState.ANSWER_GENERATING
        await self.publish_fn(
            "assistant.answer.started",
            self._event_envelope(
                "assistant.answer.started",
                response_id=response_id,
                sequence_number=0,
                text="",
                status="generating",
                extra={"question": question, "reply_mode": reply_mode, "word_budget": word_budget},
            ),
        )

        chunks_acc = []
        seq = 0
        try:
            await self.publish_fn(
                "context.preparing",
                self._event_envelope("context.preparing", response_id=response_id, text=question, status="preparing"),
            )
            ctx = await realtime_context.get_or_prepare_context(
                self.session_id,
                question,
                reply_mode=reply_mode,
                word_budget=word_budget,
            )
            tracker.context_ready_at = tracker.context_ready_at or ctx.ready_at
            await self.publish_fn(
                "context.ready",
                self._event_envelope(
                    "context.ready",
                    response_id=response_id,
                    text=question,
                    status="ready",
                    extra={"chunk_count": len(ctx.rag_chunks)},
                ),
            )
            tracker.gemini_request_started_at = time.perf_counter()

            async for token in llm_gateway.generate_completion_stream(
                prompt=ctx.prompt,
                max_tokens=max_tokens,
                temperature=0.3,
                system_prompt=ctx.system_prompt,
            ):
                if tracker.first_token_received_at is None:
                    tracker.first_token_received_at = time.perf_counter()
                seq += 1
                chunks_acc.append(token)
                await self.publish_fn(
                    "assistant.answer.delta",
                    self._event_envelope(
                        "assistant.answer.delta",
                        response_id=response_id,
                        sequence_number=seq,
                        text=token,
                        status="streaming",
                    ),
                )

            tracker.answer_completed_at = time.perf_counter()
            full_answer = "".join(chunks_acc).strip()
            self.state = UtteranceState.ANSWER_COMPLETED

            realtime_context.get_memory(self.session_id).add_qa(question, full_answer)
            await asyncio.to_thread(self._persist_qa_turn, question, full_answer)

            metrics = tracker.compute_metrics_ms()
            logger.info(
                "Realtime intelligence answer completed",
                extra={
                    "extra_fields": {
                        "component": "realtime_intelligence",
                        "session_id": self.session_id,
                        "response_id": response_id,
                        **metrics,
                    }
                },
            )

            await self.publish_fn(
                "assistant.answer.completed",
                self._event_envelope(
                    "assistant.answer.completed",
                    response_id=response_id,
                    sequence_number=seq + 1,
                    text=full_answer,
                    status="completed",
                    extra={"latency_ms": metrics, "question": question},
                ),
            )
        except asyncio.CancelledError:
            raise
        except (asyncio.TimeoutError, TimeoutError) as exc:
            logger.error("Gemini request timed out: %s", exc)
            await self.publish_fn(
                "assistant.error",
                self._event_envelope(
                    "assistant.error",
                    response_id=response_id,
                    sequence_number=seq + 1,
                    text="Gemini timeout — please retry or ask again.",
                    status="error",
                ),
            )
        except Exception as exc:
            err_msg = str(exc)
            if "429" in err_msg or "rate" in err_msg.lower():
                err_msg = "Gemini rate-limit reached — please wait a moment and retry."
            logger.error("Realtime answer generation failed: %s", exc)
            await self.publish_fn(
                "assistant.error",
                self._event_envelope(
                    "assistant.error",
                    response_id=response_id,
                    sequence_number=seq + 1,
                    text=err_msg,
                    status="error",
                ),
            )

    async def cleanup(self) -> None:
        await self.cancel_active_generation()
        realtime_context.clear_session(self.session_id)
        self.detector.clear_history()
