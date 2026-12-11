"""LiveKit access token issuance endpoint (/api/v1/livekit/token)."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import create_livekit_token
from app.database.session import get_db
from app.models.db_models import MeetingSession
from app.schemas.transcript import LiveKitTokenRequest, LiveKitTokenResponse

router = APIRouter()


@router.post("/token", response_model=LiveKitTokenResponse)
async def issue_livekit_token(body: LiveKitTokenRequest, db: Session = Depends(get_db)):
    """Issue a short-lived LiveKit room token for an active meeting session."""
    settings = get_settings()
    session = db.query(MeetingSession).filter(MeetingSession.id == body.session_id).first()
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if session.status == "ended":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session already ended")

    if not settings.LIVEKIT_URL or not settings.LIVEKIT_API_KEY or not settings.LIVEKIT_API_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit server credentials are not configured",
        )

    identity = body.identity or f"niks-{body.source_type}"
    can_publish = body.source_type != "observer"
    token = create_livekit_token(
        room_name=session.livekit_room,
        identity=identity,
        name=body.name or identity,
        metadata={"session_id": session.id, "source_type": body.source_type},
        can_publish=can_publish,
        can_subscribe=True,
        ttl_seconds=settings.LIVEKIT_TOKEN_TTL_SECONDS,
    )
    return LiveKitTokenResponse(
        token=token,
        url=settings.LIVEKIT_URL,
        room_name=session.livekit_room,
        identity=identity,
        expires_in=settings.LIVEKIT_TOKEN_TTL_SECONDS,
    )
