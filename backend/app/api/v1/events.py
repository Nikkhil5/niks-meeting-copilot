"""Local WebSocket events and Agent-to-FastAPI transcript ingest endpoints."""

import asyncio
import logging

from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy.orm import Session

from app.core.security import is_auth_required, verify_session_token
from app.database.session import get_db
from app.models.db_models import MeetingSession
from app.schemas.transcript import TranscriptEvent
from app.services.event_bus import event_bus

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/{session_id}/transcript-events")
async def ingest_agent_transcript_event(
    session_id: str,
    event: TranscriptEvent,
    db: Session = Depends(get_db),
):
    """Receive TranscriptEvents from the local LiveKit Python Agent process."""
    if event.session_id != session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="session_id mismatch")
    session = db.query(MeetingSession).filter(MeetingSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    emitted = await event_bus.handle_transcript_event(event)
    return {"accepted": True, "emitted_count": len(emitted)}


@router.post("/{session_id}/intelligence-events")
async def ingest_intelligence_event(
    session_id: str,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
):
    """Receive streaming question/context/answer events from the local LiveKit Agent."""
    session = db.query(MeetingSession).filter(MeetingSession.id == session_id).first()
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    event_type = str(body.get("event_type") or "")
    payload = body.get("payload") if isinstance(body.get("payload"), dict) else body
    if not event_type:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="event_type is required")

    await event_bus.publish_event(session_id, event_type, payload)
    return {"accepted": True, "event_type": event_type}


@router.websocket("/{session_id}/events")
async def session_events_ws(
    websocket: WebSocket,
    session_id: str,
    token: Optional[str] = Query(default=None),
    last_seq: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Stream real-time transcript, session, and assistant events over WebSocket."""
    if token:
        try:
            verify_session_token(token, expected_session_id=session_id)
        except ValueError:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return
    elif is_auth_required():
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    session = db.query(MeetingSession).filter(MeetingSession.id == session_id).first()
    if session is None:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    await websocket.send_json(
        {
            "type": "session.connected",
            "session_id": session_id,
            "seq": 0,
            "payload": {"livekit_room": session.livekit_room, "status": session.status},
        }
    )

    if last_seq > 0:
        missed = await event_bus.get_events_since(session_id, last_seq)
        for ev in missed:
            await websocket.send_json(ev)

    async def _pump_events():
        async for ev in event_bus.subscribe(session_id):
            await websocket.send_json(ev)

    pump_task = asyncio.create_task(_pump_events())
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong", "session_id": session_id})
    except WebSocketDisconnect:
        logger.debug("WebSocket disconnected for session %s", session_id)
    finally:
        pump_task.cancel()
        try:
            await pump_task
        except asyncio.CancelledError:
            pass
