"""Meeting-aware Q&A endpoint (/api/v1/qa/ask) using Gemini 3.5 Flash Lite + RAG."""

import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.db_models import ConversationMessage, MeetingSession
from app.schemas.transcript import QAAssistRequest, StructuredQAResponse
from app.services.context_engine import context_engine
from app.services.event_bus import event_bus

router = APIRouter()


@router.post("/ask", response_model=StructuredQAResponse)
async def ask_meeting_aware_question(body: QAAssistRequest, db: Session = Depends(get_db)):
    """Answer questions using finalized live transcript + personal RAG + Gemini 3.5 Flash Lite."""
    if not body.session_id:
        raise HTTPException(status_code=422, detail="session_id is required for meeting QA")

    session = db.query(MeetingSession).filter(MeetingSession.id == body.session_id).first()
    if session is None:
        raise HTTPException(status_code=404, detail="Meeting session not found")

    effective_session_id = body.session_id
    await event_bus.publish_event(body.session_id, "assistant.thinking", {"question": body.question})
    db.add(ConversationMessage(session_id=body.session_id, role="user", content=body.question))
    db.commit()

    response = context_engine.answer_question(
        db=db,
        question=body.question,
        session_id=effective_session_id,
        max_context_chunks=body.max_context_chunks,
        include_meeting_context=body.include_meeting_context,
    )

    if effective_session_id:
        db.add(
            ConversationMessage(
                session_id=effective_session_id,
                role="assistant",
                content=response.answer,
                structured_json=json.dumps(response.model_dump()),
            )
        )
        db.commit()
        await event_bus.publish_event(effective_session_id, "assistant.response", response.model_dump())

    return response
