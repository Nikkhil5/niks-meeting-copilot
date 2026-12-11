"""Minimal SQLite ORM models for single-user local meeting sessions and transcripts."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import relationship

from app.database.session import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_uuid() -> str:
    return str(uuid.uuid4())


class MeetingSession(Base):
    __tablename__ = "meeting_sessions"

    id = Column(String(36), primary_key=True, default=_new_uuid)
    title = Column(String(255), nullable=False, default="Live Meeting Session")
    livekit_room = Column(String(128), nullable=False, unique=True)
    status = Column(String(32), nullable=False, default="active", index=True)
    tab_audio_enabled = Column(Boolean, default=True, nullable=False)
    mic_audio_enabled = Column(Boolean, default=False, nullable=False)
    started_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    ended_at = Column(DateTime(timezone=True), nullable=True)

    segments = relationship("TranscriptSegment", back_populates="session", cascade="all, delete-orphan")
    messages = relationship("ConversationMessage", back_populates="session", cascade="all, delete-orphan")
    summaries = relationship("MeetingSummary", back_populates="session", cascade="all, delete-orphan")
    action_items = relationship("ActionItem", back_populates="session", cascade="all, delete-orphan")


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"
    __table_args__ = (
        Index("ix_transcript_session_seq", "session_id", "sequence_number", unique=True),
    )

    id = Column(String(36), primary_key=True, default=_new_uuid)
    event_id = Column(String(64), unique=True, nullable=False, index=True)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    track_id = Column(String(128), nullable=False, default="default_track")
    source_type = Column(String(32), nullable=False, default="tab_audio")
    sequence_number = Column(Integer, nullable=False)
    text = Column(Text, nullable=False)
    language = Column(String(24), nullable=False, default="en-IN")
    start_timestamp = Column(Integer, nullable=False, default=0)
    end_timestamp = Column(Integer, nullable=False, default=0)
    is_final = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    session = relationship("MeetingSession", back_populates="segments")


class ConversationMessage(Base):
    __tablename__ = "conversation_messages"

    id = Column(String(36), primary_key=True, default=_new_uuid)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(24), nullable=False)  # user | assistant
    content = Column(Text, nullable=False)
    structured_json = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    session = relationship("MeetingSession", back_populates="messages")


class MeetingSummary(Base):
    __tablename__ = "meeting_summaries"

    id = Column(String(36), primary_key=True, default=_new_uuid)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    summary_text = Column(Text, nullable=False)
    discussion_points_json = Column(Text, nullable=False, default="[]")
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    session = relationship("MeetingSession", back_populates="summaries")


class ActionItem(Base):
    __tablename__ = "action_items"

    id = Column(String(36), primary_key=True, default=_new_uuid)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    description = Column(Text, nullable=False)
    status = Column(String(32), nullable=False, default="open")
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    session = relationship("MeetingSession", back_populates="action_items")


class SessionEventRecord(Base):
    __tablename__ = "session_events"
    __table_args__ = (
        Index("ix_session_events_session_seq", "session_id", "seq", unique=True),
    )

    id = Column(String(36), primary_key=True, default=_new_uuid)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    seq = Column(Integer, nullable=False)
    event_type = Column(String(64), nullable=False)
    payload_json = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)


class SessionNote(Base):
    __tablename__ = "session_notes"

    id = Column(String(36), primary_key=True, default=_new_uuid)
    session_id = Column(String(36), ForeignKey("meeting_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    question = Column(Text, nullable=False, default="")
    content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
