"""Single-user meeting session lifecycle, transcripts, and summary endpoints (/api/v1/sessions)."""

from datetime import datetime, timezone
import json
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.db_models import ActionItem, MeetingSession, MeetingSummary, TranscriptSegment
from app.schemas.transcript import SessionCreateRequest, SessionResponse
from app.services.event_bus import event_bus
from app.services.meeting_summary_service import meeting_summary_service

router = APIRouter()


def _get_session_or_404(db: Session, session_id: str) -> MeetingSession:
    session = db.query(MeetingSession).filter(MeetingSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session


def _serialize_session(s: MeetingSession) -> SessionResponse:
    return SessionResponse(
        session_id=s.id,
        title=s.title,
        livekit_room=s.livekit_room,
        status=s.status,
        tab_audio_enabled=s.tab_audio_enabled,
        mic_audio_enabled=s.mic_audio_enabled,
        started_at=s.started_at.isoformat(),
        ended_at=s.ended_at.isoformat() if s.ended_at else None,
    )


@router.post("", response_model=SessionResponse, status_code=status.HTTP_201_CREATED)
async def create_session(body: SessionCreateRequest, db: Session = Depends(get_db)):
    """Create a local meeting session with a unique LiveKit room."""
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

    payload = _serialize_session(record)
    await event_bus.publish_event(session_id, "session.started", payload.model_dump())
    return payload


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
