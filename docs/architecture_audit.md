# NIKS — Meeting Copilot: Architecture Audit

## 1. Baseline Test Results (Pre-Upgrade)

- **Frontend (`cd frontend && CI=true npm test -- --watchAll=false`):**
  - 3 test suites total: 1 passed (`src/LaunchFlow.test.js`), 2 failed (`src/components/NiksCompanion.timer-e2e.test.js`, `src/hooks/useAudioRecording.test.js` — 2 tests passed, 4 failed).
  - Failure causes observed: `BroadcastChannel is not defined` in Jest DOM environment (`CrossTabContext.jsx`), and `useAudioRecording.test.js` async `MediaRecorder` mock timeout / state timing issues.
- **Backend (`venv/bin/python`):**
  - Installed: `fastapi`, `httpx`, `chromadb`, `sentence_transformers`, `pydantic`, `websockets`, `sqlalchemy`.
  - Not yet installed in `venv`: `livekit`, `livekit-api`, `livekit-agents`.

---

## 2. What Is Already Implemented & Working

### FastAPI Backend (`backend/app/`)
- **Entry & Middleware (`app/main.py`):** Structured JSON logging with correlation IDs, CORS middleware (`CORS_ALLOW_ORIGINS`), `/health` endpoint, startup service checks.
- **Document & RAG Pipeline:**
  - `api/documents.py`: `/api/documents/upload`, `/process`, `/progress/{task_id}`, `/search`, `/`, `/stats`.
  - `services/text_extractor.py`, `chunker.py`, `embedding_service.py` (Sentence Transformers `paraphrase-MiniLM-L3-v2`), `vector_store.py` (ChromaDB), `rag_service.py`, `task_manager.py`.
- **LLM Gateway (`services/llm_gateway.py`):**
  - Supports Gemini (`gemini-3.5-flash-lite` via `GOOGLE_API_KEY` OpenAI-compatible endpoint) as primary, plus OpenRouter and Groq fallbacks.
- **STT & Summary/QA:**
  - `services/stt_service.py` selector: `SarvamSTTService` (`saaras:v4` REST `/speech-to-text`) + `NeMoService` fallback.
  - `api/transcription.py`, `api/summary.py`, `api/qa.py`, `services/qa_service.py`, `services/meeting_summary_service.py`, `services/question_extractor.py`.

### React Frontend (`frontend/src/`)
- `HomeUpload.jsx`: PDF upload + backend progress polling + `onLaunch` callback.
- `NiksCompanion.jsx`: Floating avatar + HUD with recording controls, transcript/summary/action items display.
- `context/MeetingSessionContext.jsx`, `NiksContext.jsx`, `CrossTabContext.jsx`.
- `hooks/useAudioRecording.js`, `services/niksApi.js`.

### Chrome Extension (`chrome-extension/`)
- Manifest V3 (`manifest.json`), `background.js` service worker bridge, `content.js` Shadow DOM floating orb + chat UI, `popup.html` / `popup.js`.

---

## 3. Partially Implemented / Missing / Bugs & Weaknesses

| Area | Finding | Impact |
|---|---|---|
| **Audio Transport** | Uses `MediaRecorder` 10s `.webm` chunks over REST (`POST /api/transcription/transcribe`) | High latency (10s+), no streaming partial transcripts, no `tabCapture` |
| **WebRTC / LiveKit** | Not implemented (`livekit` SDK missing from backend & extension) | Cannot stream real-time `tab_audio` + `microphone_audio` tracks |
| **Offscreen Document** | Missing in `chrome-extension/` | MV3 service worker cannot hold continuous `MediaStream` / `AudioContext` |
| **Tab Audio Capture** | Not implemented (`chrome.tabCapture` missing); mic-only in content script | Cannot capture remote meeting participants' audio |
| **Realtime STT** | Sarvam REST only; no WebSocket (`wss://api.sarvam.ai/speech-to-text-realtime/ws`) | No real-time partial/final transcript streaming or PCM16 conversion |
| **Session & Event Bus** | Client-side random `sessionId` only; no server session store, no WS `/events` | Extension & React dashboard cannot share a live authenticated session |
| **LLM Orchestration** | `content.js` calls `NIKS_ASK` on *every* 10s audio chunk | Unnecessary Gemini calls & latency; no structured answer schema |
| **Database & Auth** | File-based `./transcripts/*.json` only; no SQLAlchemy/SQLite/PostgreSQL models, no JWT auth, no tenant isolation | No durable relational records, no user/session ownership |
| **Frontend State Bugs** | `MeetingSessionContext.jsx` `updateMeetingState` uses stale closure `{ ...state, ...updates }` instead of `setState(prev => ...)` | Timer updates overwrite concurrent state changes |

---

## 4. What Remains Untouched vs. What Changes

- **Untouched / Preserved:**
  - Locked primary LLM: `gemini-3.5-flash-lite` in `llm_gateway.py`.
  - Existing ChromaDB + Sentence Transformers RAG pipeline (`rag_service.py`, `vector_store.py`, `embedding_service.py`).
  - Legacy `/api/documents`, `/api/transcription`, `/api/summary`, `/api/qa` routes (kept operational).
  - Existing `HomeUpload.jsx` and `NiksCompanion.jsx` visual flow (extended cleanly).
- **Modified / Added:**
  - Backend: Add `app/core/` (config, security/JWT, LiveKit tokens), `app/database/` & `app/models/` (SQLAlchemy + SQLite/PostgreSQL), `app/api/v1/` (sessions, livekit, documents, qa, transcripts, summary, WS events), `backend/agents/` (LiveKit Python Agent + Sarvam Realtime WebSocket STT + PCM16 conversion + bounded queues).
  - Chrome Extension: Add `offscreen.html`, `audio-engine.js`, `audio-worklet.js`, `livekit-client.js`, update `manifest.json`, `background.js`, `popup.js`, `content.js` with `tabCapture` + playback preservation + WebRTC publishing + WebM fallback.
  - React Frontend: Fix `MeetingSessionContext.jsx` functional state update, add authenticated WebSocket client + live partial/final transcript & session controls.
