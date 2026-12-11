"""Versioned API v1 router for single-user local sessions, LiveKit, Q&A, and events."""

from fastapi import APIRouter

from app.api.documents import router as documents_router
from app.api.v1.events import router as events_router
from app.api.v1.livekit import router as livekit_router
from app.api.v1.qa import router as qa_router
from app.api.v1.sessions import router as sessions_router

v1_router = APIRouter(prefix="/api/v1")
v1_router.include_router(documents_router, prefix="/documents", tags=["v1-documents"])
v1_router.include_router(sessions_router, prefix="/sessions", tags=["v1-sessions"])
v1_router.include_router(events_router, prefix="/sessions", tags=["v1-events"])
v1_router.include_router(livekit_router, prefix="/livekit", tags=["v1-livekit"])
v1_router.include_router(qa_router, prefix="/qa", tags=["v1-qa"])
