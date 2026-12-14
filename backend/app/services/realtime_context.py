"""Asynchronous ChromaDB context prefetcher and bounded rolling conversation memory."""

import asyncio
from dataclasses import dataclass, field
import logging
import time
from typing import Any, Dict, List, Optional

from app.services.rag_service import rag_service

logger = logging.getLogger(__name__)

MAX_RECENT_UTTERANCES = 12
MAX_QA_TURNS = 4
MAX_TRANSCRIPT_CHARS = 3500


@dataclass
class PreparedContext:
    question: str
    rag_chunks: List[Dict[str, Any]]
    system_prompt: str
    prompt: str
    started_at: float
    ready_at: float


@dataclass
class SessionMemory:
    recent_utterances: List[str] = field(default_factory=list)
    qa_history: List[Dict[str, str]] = field(default_factory=list)

    def add_utterance(self, text: str) -> None:
        cleaned = (text or "").strip()
        if not cleaned:
            return
        self.recent_utterances.append(cleaned)
        if len(self.recent_utterances) > MAX_RECENT_UTTERANCES:
            self.recent_utterances = self.recent_utterances[-MAX_RECENT_UTTERANCES:]

    def add_qa(self, question: str, answer: str) -> None:
        if not question.strip() or not answer.strip():
            return
        self.qa_history.append({"q": question.strip(), "a": answer.strip()})
        if len(self.qa_history) > MAX_QA_TURNS:
            self.qa_history = self.qa_history[-MAX_QA_TURNS:]

    def format_transcript(self) -> str:
        lines: List[str] = []
        total = 0
        for u in reversed(self.recent_utterances):
            if total + len(u) > MAX_TRANSCRIPT_CHARS:
                break
            lines.append(u)
            total += len(u) + 1
        lines.reverse()
        return "\n".join(lines)

    def format_qa_history(self) -> str:
        return "\n".join(f"Q: {t['q']}\nA: {t['a']}" for t in self.qa_history)


class RealtimeContextPrefetcher:
    """Debounced, cancellable RAG context prefetch with per-session rolling memory."""

    def __init__(self, debounce_seconds: float = 0.18, max_chunks: int = 4) -> None:
        self.debounce_seconds = debounce_seconds
        self.max_chunks = max_chunks
        self._memories: Dict[str, SessionMemory] = {}
        self._prefetch_tasks: Dict[str, asyncio.Task] = {}
        self._cached_contexts: Dict[str, PreparedContext] = {}
        self._active_queries: Dict[str, str] = {}

    def get_memory(self, session_id: str) -> SessionMemory:
        if session_id not in self._memories:
            self._memories[session_id] = SessionMemory()
        return self._memories[session_id]

    @staticmethod
    def _substantially_different(q1: str, q2: str) -> bool:
        w1 = set(q1.lower().split())
        w2 = set(q2.lower().split())
        if not w1 or not w2:
            return True
        overlap = len(w1 & w2) / max(len(w1), len(w2))
        return overlap < 0.6

    def build_prompts(
        self,
        session_id: str,
        question: str,
        rag_chunks: List[Dict[str, Any]],
        reply_mode: str = "standard",
        word_budget: str = "50-100 words",
    ) -> tuple[str, str]:
        mem = self.get_memory(session_id)
        transcript_block = mem.format_transcript()
        qa_block = mem.format_qa_history()
        rag_block = "\n".join(
            f"- {(c.get('content') or c.get('text') or '')[:280]}" for c in rag_chunks
        ) or "None."

        system_prompt = (
            "You are NIKS, a real-time AI meeting and interview copilot. "
            "Always respond in clear, natural, ready-to-speak English "
            "(even if the meeting turn is in Hindi or Hinglish). "
            f"Target reply length: {word_budget} (mode: {reply_mode}). "
            "For brief turns (0-50 words), give a crisp 1-2 sentence reply you can say immediately. "
            "For standard turns (50-100 words), give a balanced, direct point with supporting context. "
            "For detailed/pause moments (100-150 words), give a thorough, well-structured response. "
            "Use first-person when answering interview questions or proposing next steps. "
            "Ground your reply in the meeting transcript, prior Q&A memory, and personal RAG documents. "
            "Never fabricate experience, projects, or unsupported facts."
        )
        prompt = (
            f"RECENT MEETING TRANSCRIPT:\n{transcript_block or 'None yet.'}\n\n"
            f"RECENT Q&A MEMORY:\n{qa_block or 'None.'}\n\n"
            f"PERSONAL DOCUMENT CONTEXT (RAG):\n{rag_block}\n\n"
            f"LATEST DISCUSSION / QUESTION:\n{question}\n\n"
            f"SUGGEST A SUITABLE ENGLISH REPLY ({word_budget}):"
        )
        return system_prompt, prompt

    def rewrite_followup_query(self, session_id: str, question: str) -> str:
        """Rewrite ambiguous follow-ups into standalone RAG queries using last N turns (<1ms)."""
        cleaned = (question or "").strip()
        if not cleaned:
            return cleaned
        lowered = cleaned.lower()
        words = lowered.split()
        pronouns = {"it", "that", "this", "they", "them", "those", "there", "iska", "uska", "ispe", "woh"}
        is_followup = (
            any(w.strip("?.!,") in pronouns for w in words)
            or lowered.startswith(("and ", "what about", "how about", "why did you", "aur "))
        )
        if not is_followup or len(words) > 10:
            return cleaned

        mem = self.get_memory(session_id)
        context_hint = ""
        if mem.qa_history:
            context_hint = mem.qa_history[-1]["q"]
        elif mem.recent_utterances:
            # Strip "[source_type] " prefix if present
            last_u = mem.recent_utterances[-1]
            context_hint = last_u.split("] ", 1)[-1] if "] " in last_u else last_u

        if not context_hint:
            return cleaned
        return f"{cleaned} (context: {context_hint[:140]})"

    async def _run_prefetch(self, session_id: str, question: str, skip_debounce: bool = False) -> PreparedContext:
        if not skip_debounce and self.debounce_seconds > 0:
            await asyncio.sleep(self.debounce_seconds)

        started_at = time.perf_counter()
        search_query = self.rewrite_followup_query(session_id, question)
        rag_resp = await asyncio.to_thread(rag_service.search_documents, search_query, self.max_chunks)
        rag_chunks = rag_resp.get("results", []) if isinstance(rag_resp, dict) else []
        system_prompt, prompt = self.build_prompts(session_id, question, rag_chunks)
        ready_at = time.perf_counter()

        ctx = PreparedContext(
            question=question,
            rag_chunks=rag_chunks,
            system_prompt=system_prompt,
            prompt=prompt,
            started_at=started_at,
            ready_at=ready_at,
        )
        self._cached_contexts[session_id] = ctx
        return ctx

    def schedule_prefetch(self, session_id: str, question: str) -> Optional[asyncio.Task]:
        """Schedule debounced RAG prefetch; cancels stale task if question changed substantially."""
        prev_q = self._active_queries.get(session_id, "")
        existing_task = self._prefetch_tasks.get(session_id)
        if existing_task and not existing_task.done():
            if not self._substantially_different(prev_q, question):
                return existing_task
            existing_task.cancel()

        self._active_queries[session_id] = question
        task = asyncio.create_task(self._run_prefetch(session_id, question, skip_debounce=False))
        self._prefetch_tasks[session_id] = task
        return task

    async def get_or_prepare_context(
        self,
        session_id: str,
        final_question: str,
        reply_mode: str = "standard",
        word_budget: str = "50-100 words",
    ) -> PreparedContext:
        """Return cached context if matching, await in-flight prefetch, or run fresh retrieval."""
        cached = self._cached_contexts.get(session_id)
        if cached and not self._substantially_different(cached.question, final_question):
            # Refresh prompts with latest memory while reusing prefetched RAG chunks
            sys_p, user_p = self.build_prompts(
                session_id,
                final_question,
                cached.rag_chunks,
                reply_mode=reply_mode,
                word_budget=word_budget,
            )
            return PreparedContext(
                question=final_question,
                rag_chunks=cached.rag_chunks,
                system_prompt=sys_p,
                prompt=user_p,
                started_at=cached.started_at,
                ready_at=cached.ready_at,
            )

        task = self._prefetch_tasks.get(session_id)
        if task and not task.done():
            prev_q = self._active_queries.get(session_id, "")
            if not self._substantially_different(prev_q, final_question):
                try:
                    return await task
                except asyncio.CancelledError:
                    pass
            else:
                task.cancel()

        return await self._run_prefetch(session_id, final_question, skip_debounce=True)

    def clear_session(self, session_id: str) -> None:
        task = self._prefetch_tasks.pop(session_id, None)
        if task and not task.done():
            task.cancel()
        self._cached_contexts.pop(session_id, None)
        self._active_queries.pop(session_id, None)
        self._memories.pop(session_id, None)


realtime_context = RealtimeContextPrefetcher()
