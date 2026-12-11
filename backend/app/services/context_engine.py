"""Meeting-aware AI orchestration engine using locked Gemini 3.5 Flash Lite + RAG."""

import json
import logging
import re
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.db_models import ConversationMessage, TranscriptSegment
from app.schemas.transcript import StructuredQAResponse
from app.services.llm_gateway import llm_gateway
from app.services.rag_service import rag_service

logger = logging.getLogger(__name__)

MAX_TRANSCRIPT_CHARS = 6000
MAX_HISTORY_TURNS = 6


class ContextEngine:
    """Assembles bounded meeting + RAG context and generates structured Gemini responses."""

    def _get_recent_transcript(self, db: Session, session_id: str) -> str:
        segments = (
            db.query(TranscriptSegment)
            .filter(
                TranscriptSegment.session_id == session_id,
                TranscriptSegment.is_final.is_(True),
            )
            .order_by(TranscriptSegment.sequence_number.asc())
            .all()
        )
        lines: List[str] = []
        total_chars = 0
        for seg in reversed(segments):
            line = f"[{seg.source_type}] {seg.text}"
            if total_chars + len(line) > MAX_TRANSCRIPT_CHARS:
                break
            lines.append(line)
            total_chars += len(line) + 1
        lines.reverse()
        return "\n".join(lines)

    def _get_recent_history(self, db: Session, session_id: str) -> str:
        msgs = (
            db.query(ConversationMessage)
            .filter(ConversationMessage.session_id == session_id)
            .order_by(ConversationMessage.created_at.desc())
            .limit(MAX_HISTORY_TURNS)
            .all()
        )
        msgs.reverse()
        return "\n".join(f"{m.role.upper()}: {m.content}" for m in msgs)

    def _parse_structured_response(
        self, raw_text: str, meeting_context: str, evidence: List[Dict[str, Any]]
    ) -> StructuredQAResponse:
        cleaned = raw_text.strip()
        json_match = re.search(r"\{[\s\S]*\}", cleaned)
        if json_match:
            try:
                parsed = json.loads(json_match.group(0))
                conf = str(parsed.get("confidence", "medium")).lower()
                if conf not in {"high", "medium", "low"}:
                    conf = "medium"
                return StructuredQAResponse(
                    answer=str(parsed.get("answer") or cleaned),
                    meeting_context=str(parsed.get("meeting_context") or meeting_context[:400]),
                    relevant_evidence=evidence,
                    recommended_action=str(parsed.get("recommended_action") or ""),
                    confidence=conf,  # type: ignore[arg-type]
                )
            except json.JSONDecodeError:
                pass

        return StructuredQAResponse(
            answer=cleaned,
            meeting_context=meeting_context[:400] if meeting_context else "",
            relevant_evidence=evidence,
            recommended_action="",
            confidence="high" if evidence else "medium",
        )

    def answer_question(
        self,
        db: Optional[Session],
        question: str,
        session_id: Optional[str] = None,
        max_context_chunks: int = 5,
        include_meeting_context: bool = True,
    ) -> StructuredQAResponse:
        """Generate a grounded response using finalized transcript + RAG + Gemini 3.5 Flash Lite."""
        meeting_context = ""
        history_context = ""
        if db is not None and session_id and include_meeting_context:
            meeting_context = self._get_recent_transcript(db, session_id)
            history_context = self._get_recent_history(db, session_id)

        rag_resp = rag_service.search_documents(question, n_results=max_context_chunks)
        rag_hits = rag_resp.get("results", []) if isinstance(rag_resp, dict) else []
        evidence = [
            {
                "document_id": h.get("metadata", {}).get("document_id", "unknown"),
                "filename": h.get("metadata", {}).get("filename", "document"),
                "snippet": (h.get("content") or h.get("text") or "")[:240],
                "similarity": h.get("similarity_score"),
            }
            for h in rag_hits
        ]
        rag_block = "\n".join(
            f"- ({e['filename']}): {e['snippet']}" for e in evidence
        ) or "No matching uploaded document snippets."

        system_prompt = (
            "You are NIKS, a precise real-time AI Meeting Copilot. "
            "Never fabricate facts or citations. If information is missing, state that clearly. "
            "Respond ONLY with valid JSON matching: "
            '{"answer": string, "meeting_context": string, "recommended_action": string, "confidence": "high"|"medium"|"low"}.'
        )
        prompt = (
            f"MEETING TRANSCRIPT (FINALIZED):\n{meeting_context or 'None yet.'}\n\n"
            f"RECENT CHAT HISTORY:\n{history_context or 'None.'}\n\n"
            f"PERSONAL DOCUMENT CONTEXT (RAG):\n{rag_block}\n\n"
            f"USER QUESTION:\n{question}"
        )

        llm_res = llm_gateway.generate_completion(
            prompt=prompt,
            max_tokens=800,
            temperature=0.3,
            system_prompt=system_prompt,
        )
        raw_content = llm_res.get("text") or llm_res.get("content") or ""
        return self._parse_structured_response(raw_content, meeting_context, evidence)


context_engine = ContextEngine()
