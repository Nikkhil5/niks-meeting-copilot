# NIKS — Meeting Copilot: Implementation Plan

## Phase A — Audit (Completed)
- Inspect all Extension, React, and FastAPI files.
- Record baseline test results.
- Document `architecture_audit.md` and `current_vs_target_architecture.md`.

## Phase B — Backend Foundation (`/api/v1/`, Database, Security, LiveKit Tokens)
1. **Configuration & Security (`app/core/config.py`, `app/core/security.py`):**
   - Centralize env config (`GEMINI_MODEL=gemini-3.5-flash-lite`, `SARVAM_STT_MODEL=saaras:v4`, LiveKit, JWT, DB, Redis).
   - Implement HMAC-SHA256 JWT issuance/verification + LiveKit AccessToken (JWT) generator with room grants (`roomJoin`, `canPublish`, `canSubscribe`) and short TTL.
2. **Database (`app/database/session.py`, `app/models/db_models.py`):**
   - SQLAlchemy ORM models (`User`, `MeetingSession`, `TranscriptSegment`, `ConversationMessage`, `MeetingSummary`, `ActionItem`, `DocumentRecord`, `AuditEvent`).
   - Works out-of-the-box locally with SQLite (`sqlite+aiosqlite` / `sqlite:///./niks.db`) or PostgreSQL via `DATABASE_URL`.
3. **Event Bus & Transcript Schema (`app/services/event_bus.py`, `app/schemas/transcript.py`):**
   - Standardized `TranscriptEvent` schema (`event_id`, `session_id`, `user_id`, `track_id`, `source_type`, `sequence_number`, `transcript_id`, `text`, `language`, `start_timestamp`, `end_timestamp`, `is_final`, `created_at`).
   - Sequence ordering, idempotency/deduplication, Redis pub/sub with in-memory asyncio fallback.
4. **Versioned API (`app/api/v1/`):**
   - `auth.py`, `sessions.py`, `livekit.py`, `documents.py`, `qa.py`, `summary.py`, `events.py` (WebSocket `/api/v1/sessions/{session_id}/events`).
   - Preserve all legacy `/api/*` routes.

## Phase C — LiveKit Python Agent & Sarvam Realtime STT (`backend/agents/`)
1. `audio_processor.py`: Resample & convert incoming audio frames to 16 kHz, mono, 16-bit little-endian PCM (`pcm_s16le`), bounded `asyncio.Queue` with backpressure.
2. `sarvam_realtime_stt.py`: Async WebSocket client for Sarvam Realtime (`wss://api.sarvam.ai/speech-to-text-realtime/ws` & `/speech-to-text/ws`) with exponential backoff + jitter, partial/final/VAD event parsing, and REST fallback.
3. `transcript_events.py`: Deduplication, sequence tracking, persistence-before-notification.
4. `session_manager.py`, `meeting_agent.py`, `entrypoint.py`: Isolated per-session LiveKit room worker subscribing to `tab_audio` and `microphone_audio` tracks.

## Phase D — Chrome Extension MV3 Upgrade (`chrome-extension/`)
1. `offscreen.html`, `audio-engine.js`, `audio-worklet.js`: `tabCapture` stream acquisition, `AudioContext` playback preservation (`source.connect(audioCtx.destination)`), optional `microphone_audio`, clean teardown.
2. `livekit-client.js`: WebRTC room connection & separate track publishing (`tab_audio`, `microphone_audio`) with token refresh and reconnect, plus WebM fallback when LiveKit is unconfigured.
3. `popup.html` / `popup.js`, `background.js`, `content.js`: User-initiated capture flow from extension popup/action, session management, WebSocket live transcript & AI chat updates.

## Phase E — React Frontend Upgrade (`frontend/src/`)
1. Fix `MeetingSessionContext.jsx` stale-state updates and add WebSocket live event subscription (`session.*`, `transcription.partial`, `transcription.final`, `assistant.response`, `summary.updated`).
2. Update `niksApi.js` with v1 session/token/WebSocket helpers while keeping legacy methods intact.
3. Update `NiksCompanion.jsx` to display live connection status, partial + final transcripts, source badges (`tab_audio` / `microphone_audio`), and structured AI chat responses.

## Phase F — Testing, Local Infra & Verification
1. Add `docker-compose.yml` (local PostgreSQL + Redis) and update `.env.example` (never overwrite `.env`).
2. Backend `pytest` unit + integration suite (`backend/tests/`): audio PCM conversion, transcript ordering/dedup, JWT & LiveKit tokens, mocked Sarvam WS, v1 API endpoints, tenant isolation, Gemini Q&A.
3. Frontend Jest tests & Chrome Extension validation tests.
4. Run full test suites and record exact pass/fail results.
