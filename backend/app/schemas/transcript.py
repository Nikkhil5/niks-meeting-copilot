"""Standardized single-user schemas for sessions, LiveKit tokens, transcripts, and Q&A."""

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional
import uuid

from pydantic import BaseModel, Field


class TranscriptEvent(BaseModel):
    event_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    session_id: str
    track_id: str = "default_track"
    source_type: Literal["tab_audio", "microphone_audio"] = "tab_audio"
    sequence_number: int = Field(..., ge=1)
    transcript_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    text: str
    language: str = "en-IN"
    start_timestamp: int = 0
    end_timestamp: int = 0
    is_final: bool = True
    speaker_label: Optional[str] = None
    pitch_hz: Optional[float] = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class SessionCreateRequest(BaseModel):
    title: str = "Live Meeting Session"
    tab_audio_enabled: bool = True
    mic_audio_enabled: bool = False


class SessionResponse(BaseModel):
    session_id: str
    title: str
    livekit_room: str
    status: str
    tab_audio_enabled: bool
    mic_audio_enabled: bool
    started_at: str
    ended_at: Optional[str] = None
    session_token: Optional[str] = None


class PairingCodeResponse(BaseModel):
    pairing_code: str
    session_id: str
    expires_in: int = 120


class PairingExchangeRequest(BaseModel):
    pairing_code: str = Field(..., min_length=4, max_length=16)


class PairingExchangeResponse(BaseModel):
    session_id: str
    session_token: str
    expires_in: int


class LiveKitTokenRequest(BaseModel):
    session_id: str
    identity: Optional[str] = None
    name: Optional[str] = None
    source_type: Literal["tab_audio", "microphone_audio", "observer"] = "tab_audio"


class LiveKitTokenResponse(BaseModel):
    token: str
    url: str
    room_name: str
    identity: str
    expires_in: int


class QAAssistRequest(BaseModel):
    session_id: Optional[str] = None
    question: str = Field(..., min_length=1, max_length=4000)
    max_context_chunks: int = Field(default=5, ge=1, le=20)
    include_meeting_context: bool = True


class StructuredQAResponse(BaseModel):
    answer: str
    meeting_context: str = ""
    relevant_evidence: List[Dict[str, Any]] = Field(default_factory=list)
    recommended_action: str = ""
    confidence: Literal["high", "medium", "low"] = "medium"
