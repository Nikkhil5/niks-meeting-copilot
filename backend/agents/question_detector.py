"""Deterministic QuestionDetector supporting English, Hindi, Hinglish, and follow-ups."""

import re
from typing import Dict, Set

_EN_STARTERS = (
    "what is", "what are", "what was", "what were", "what would", "what about",
    "why ", "why?", "how ", "how?", "when ", "where ", "who ", "which ",
    "can you", "could you", "would you", "will you", "do you", "did you", "have you",
    "explain ", "describe ", "tell me about", "walk me through", "how do you handle",
    "how would you", "why did you",
)

_HI_STARTERS = (
    "kya ", "kaise ", "kyun ", "kyu ", "kab ", "kahan ", "kaun ", "kitna ",
    "batao", "bataiye", "samjhao", "samjhaiye", "kaise karoge", "iska ", "isko kaise",
)

_FOLLOWUP_PATTERNS = (
    "what about that", "why did you choose it", "how would you improve",
    "can you explain that", "and what about", "what was your role",
    "aur ", "iska kya", "usko kaise", "ispe ", "about that",
)

_TECHNICAL_TERMS = {
    "architecture", "api", "database", "latency", "performance", "scale", "scaling",
    "cache", "caching", "websocket", "webrtc", "livekit", "rag", "llm", "python",
    "fastapi", "react", "sql", "sqlite", "chroma", "chromadb", "docker", "async",
    "concurrency", "memory", "security", "auth", "token", "deploy", "system",
}

_DANGLING_ENDINGS = {"and", "or", "the", "a", "an", "to", "of", "in", "for", "with", "about", "ki", "ka", "ke"}


class QuestionDetector:
    """Fast rule-based detector with duplicate suppression and heuristic confidence."""

    def __init__(self) -> None:
        self._recent_normalized: Set[str] = set()

    @staticmethod
    def _normalize(text: str) -> str:
        return re.sub(r"[^\w\s]", "", text.lower()).strip()

    def is_duplicate(self, text: str) -> bool:
        norm = self._normalize(text)
        return norm in self._recent_normalized

    def mark_seen(self, text: str) -> None:
        norm = self._normalize(text)
        if norm:
            if len(self._recent_normalized) > 200:
                self._recent_normalized.clear()
            self._recent_normalized.add(norm)

    def clear_history(self) -> None:
        self._recent_normalized.clear()

    def detect(self, text: str, is_final: bool = False) -> Dict[str, object]:
        cleaned = (text or "").strip()
        lowered = cleaned.lower()
        words = [w for w in re.split(r"\s+", lowered) if w]

        if len(words) < 2:
            return {
                "is_candidate": False,
                "confidence": 0.0,
                "question_text": cleaned,
                "question_type": "general",
                "needs_more_context": True,
            }

        has_qmark = cleaned.endswith("?")
        starts_en = any(lowered.startswith(p) for p in _EN_STARTERS)
        starts_hi = any(lowered.startswith(p) for p in _HI_STARTERS)
        contains_q_phrase = any(p in lowered for p in _EN_STARTERS + _HI_STARTERS)
        is_followup = any(p in lowered for p in _FOLLOWUP_PATTERNS)

        score = 0.0
        if has_qmark:
            score += 0.5
        if starts_en or starts_hi:
            score += 0.45
        elif contains_q_phrase:
            score += 0.35
        if is_followup:
            score += 0.35

        # Penalize very short fragments unless they end with '?'
        if len(words) < 3 and not has_qmark:
            score -= 0.25

        last_word = re.sub(r"[^\w]", "", words[-1])
        needs_more_context = (not is_final and not has_qmark and len(words) < 4) or (
            last_word in _DANGLING_ENDINGS and not has_qmark
        )

        # Ordinary declarative statements without interrogative cues stay below threshold
        is_candidate = score >= 0.35 and not (len(words) < 3 and not has_qmark)

        q_type = "general"
        if is_followup:
            q_type = "follow_up"
        elif any(t in lowered for t in _TECHNICAL_TERMS):
            q_type = "technical"
        elif any(p in lowered for p in ("tell me about", "your role", "walk me through", "batao")):
            q_type = "behavioral"
        elif has_qmark:
            q_type = "clarification"

        return {
            "is_candidate": bool(is_candidate),
            "confidence": round(max(0.0, min(0.99, score)), 2),
            "question_text": cleaned,
            "question_type": q_type,
            "needs_more_context": bool(needs_more_context),
        }
