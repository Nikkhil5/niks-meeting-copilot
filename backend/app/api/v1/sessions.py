"""Single-user meeting session lifecycle, transcripts, and summary endpoints (/api/v1/sessions)."""

from datetime import datetime, timezone
import json
import os
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from app.core.security import (
    consume_pairing_code,
    create_pairing_code,
    create_session_token,
    is_auth_required,
    verify_session_token,
)
from pydantic import BaseModel, Field

from app.database.session import get_db
from app.models.db_models import ActionItem, MeetingSession, MeetingSummary, SessionNote, TranscriptSegment
from app.schemas.transcript import (
    PairingCodeResponse,
    PairingExchangeRequest,
    PairingExchangeResponse,
    SessionCreateRequest,
    SessionResponse,
)
from app.services.event_bus import event_bus
from app.services.meeting_summary_service import meeting_summary_service

router = APIRouter()


def _get_session_or_404(db: Session, session_id: str) -> MeetingSession:
    session = db.query(MeetingSession).filter(MeetingSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session


def _serialize_session(s: MeetingSession, session_token: Optional[str] = None) -> SessionResponse:
    return SessionResponse(
        session_id=s.id,
        title=s.title,
        livekit_room=s.livekit_room,
        status=s.status,
        tab_audio_enabled=s.tab_audio_enabled,
        mic_audio_enabled=s.mic_audio_enabled,
        started_at=s.started_at.isoformat(),
        ended_at=s.ended_at.isoformat() if s.ended_at else None,
        session_token=session_token,
    )


def _check_create_auth(x_niks_api_key: Optional[str]) -> None:
    if not is_auth_required():
        return
    expected = os.getenv("NIKS_API_KEY", "")
    if not expected or x_niks_api_key != expected:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing API key")


def _check_session_auth(session_id: str, authorization: Optional[str]) -> None:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            verify_session_token(token, expected_session_id=session_id)
            return
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc
    if is_auth_required():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing session token")


@router.post("", response_model=SessionResponse, status_code=status.HTTP_201_CREATED)
async def create_session(
    body: SessionCreateRequest,
    db: Session = Depends(get_db),
    x_niks_api_key: Optional[str] = Header(default=None),
):
    """Create a local meeting session with a unique LiveKit room and short-lived session token."""
    _check_create_auth(x_niks_api_key)

    # This is a single-user desktop product, so only one meeting may be live.
    # Ending the previous session here also stops its LiveKit agent and keeps
    # stale "active" rows (and their cloud rooms) from piling up.
    previous = (
        db.query(MeetingSession)
        .filter(MeetingSession.status.in_(["active", "paused"]))
        .all()
    )
    if previous:
        ended_at = datetime.now(timezone.utc)
        for old in previous:
            old.status = "ended"
            old.ended_at = ended_at
        db.commit()
        for old in previous:
            await event_bus.publish_event(
                old.id, "session.disconnected", {"session_id": old.id}
            )

    session_id = str(uuid.uuid4())
    room_name = f"niks-room-{session_id[:12]}"
    record = MeetingSession(
        id=session_id,
        title=body.title,
        livekit_room=room_name,
        status="active",
        tab_audio_enabled=body.tab_audio_enabled,
        mic_audio_enabled=body.mic_audio_enabled,
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    token = create_session_token(session_id, role="host")
    payload = _serialize_session(record, session_token=token)
    await event_bus.publish_event(session_id, "session.started", payload.model_dump(exclude={"session_token"}))
    return payload


@router.post("/{session_id}/pairing-code", response_model=PairingCodeResponse)
async def issue_pairing_code(
    session_id: str,
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(default=None),
):
    """Issue a one-time short-TTL pairing code for the Chrome extension."""
    _check_session_auth(session_id, authorization)
    _get_session_or_404(db, session_id)
    ttl = 120
    code = create_pairing_code(session_id, ttl_seconds=ttl)
    return PairingCodeResponse(pairing_code=code, session_id=session_id, expires_in=ttl)


@router.post("/pair", response_model=PairingExchangeResponse)
async def exchange_pairing_code(body: PairingExchangeRequest, db: Session = Depends(get_db)):
    """Exchange a one-time pairing code for a session_token."""
    session_id = consume_pairing_code(body.pairing_code)
    if not session_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired pairing code")
    _get_session_or_404(db, session_id)
    ttl = 3600
    token = create_session_token(session_id, role="extension", ttl_seconds=ttl)
    return PairingExchangeResponse(session_id=session_id, session_token=token, expires_in=ttl)


@router.get("/active")
async def get_active_session(db: Session = Depends(get_db)):
    """Return the most recent active session if one exists."""
    record = (
        db.query(MeetingSession)
        .filter(MeetingSession.status == "active")
        .order_by(MeetingSession.started_at.desc())
        .first()
    )
    if record is None:
        return {"active_session": None}
    return {"active_session": _serialize_session(record).model_dump()}


@router.get("/{session_id}", response_model=SessionResponse)
async def get_session(session_id: str, db: Session = Depends(get_db)):
    return _serialize_session(_get_session_or_404(db, session_id))


@router.post("/{session_id}/pause", response_model=SessionResponse)
async def pause_session(session_id: str, db: Session = Depends(get_db)):
    """Pause an active meeting session and notify WebSocket subscribers."""
    record = _get_session_or_404(db, session_id)
    if record.status == "ended":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Session has already ended")
    record.status = "paused"
    db.commit()
    db.refresh(record)

    await event_bus.publish_event(session_id, "session.paused", {"session_id": session_id, "status": "paused"})
    return _serialize_session(record)


@router.post("/{session_id}/resume", response_model=SessionResponse)
async def resume_session(session_id: str, db: Session = Depends(get_db)):
    """Resume a paused meeting session and notify WebSocket subscribers."""
    record = _get_session_or_404(db, session_id)
    if record.status == "ended":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Session has already ended")
    record.status = "active"
    db.commit()
    db.refresh(record)

    await event_bus.publish_event(session_id, "session.resumed", {"session_id": session_id, "status": "active"})
    return _serialize_session(record)


@router.post("/{session_id}/end", response_model=SessionResponse)
async def end_session(session_id: str, db: Session = Depends(get_db)):
    record = _get_session_or_404(db, session_id)
    record.status = "ended"
    record.ended_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(record)

    await event_bus.publish_event(session_id, "session.disconnected", {"session_id": session_id})
    event_bus.clear_session(session_id)
    return _serialize_session(record)


@router.get("/{session_id}/transcripts")
async def get_session_transcripts(session_id: str, db: Session = Depends(get_db)):
    _get_session_or_404(db, session_id)
    segments = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.session_id == session_id)
        .order_by(TranscriptSegment.sequence_number.asc())
        .all()
    )
    return {
        "session_id": session_id,
        "count": len(segments),
        "segments": [
            {
                "event_id": seg.event_id,
                "transcript_id": seg.id,
                "track_id": seg.track_id,
                "source_type": seg.source_type,
                "sequence_number": seg.sequence_number,
                "text": seg.text,
                "language": seg.language,
                "start_timestamp": seg.start_timestamp,
                "end_timestamp": seg.end_timestamp,
                "is_final": seg.is_final,
                "created_at": seg.created_at.isoformat(),
            }
            for seg in segments
        ],
    }


@router.get("/{session_id}/summary")
async def get_or_generate_session_summary(session_id: str, db: Session = Depends(get_db)):
    _get_session_or_404(db, session_id)
    segments = (
        db.query(TranscriptSegment)
        .filter(TranscriptSegment.session_id == session_id, TranscriptSegment.is_final.is_(True))
        .order_by(TranscriptSegment.sequence_number.asc())
        .all()
    )
    full_text = "\n".join(f"[{s.source_type}] {s.text}" for s in segments).strip()
    if not full_text:
        return {"session_id": session_id, "summary": "", "discussion_points": [], "action_items": []}

    result = meeting_summary_service.generate_summary_from_text(full_text)
    summary_text = result.get("summary", "")
    points = result.get("discussion_points", [])
    items = result.get("action_items", [])

    db.add(
        MeetingSummary(
            session_id=session_id,
            summary_text=summary_text,
            discussion_points_json=json.dumps(points),
        )
    )
    for item in items:
        desc = item.get("task") if isinstance(item, dict) else str(item)
        if desc:
            db.add(ActionItem(session_id=session_id, description=desc))
    db.commit()

    await event_bus.publish_event(
        session_id,
        "summary.updated",
        {"summary": summary_text, "discussion_points": points, "action_items": items},
    )
    return {
        "session_id": session_id,
        "summary": summary_text,
        "discussion_points": points,
        "action_items": items,
    }


class NoteCreateRequest(BaseModel):
    question: str = ""
    content: str = Field(..., min_length=1, max_length=10000)


@router.post("/{session_id}/notes", status_code=status.HTTP_201_CREATED)
async def create_session_note(
    session_id: str,
    body: NoteCreateRequest,
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(default=None),
):
    """Persist a saved Q&A or meeting note in SQLite."""
    _check_session_auth(session_id, authorization)
    _get_session_or_404(db, session_id)
    note = SessionNote(
        session_id=session_id,
        question=body.question.strip(),
        content=body.content.strip(),
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    return {
        "id": note.id,
        "session_id": note.session_id,
        "question": note.question,
        "content": note.content,
        "created_at": note.created_at.isoformat(),
    }


@router.get("/{session_id}/notes")
async def list_session_notes(session_id: str, db: Session = Depends(get_db)):
    """List saved notes for a meeting session."""
    _get_session_or_404(db, session_id)
    notes = (
        db.query(SessionNote)
        .filter(SessionNote.session_id == session_id)
        .order_by(SessionNote.created_at.asc())
        .all()
    )
    return {
        "session_id": session_id,
        "notes": [
            {
                "id": n.id,
                "question": n.question,
                "content": n.content,
                "created_at": n.created_at.isoformat(),
            }
            for n in notes
        ],
    }
