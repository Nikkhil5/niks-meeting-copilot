# NIKS — AI Meeting Copilot

NIKS is a local-first meeting copilot. It listens to a meeting in real time, shows a live transcript, and answers questions as the meeting goes on. It can also use your own documents (CV, notes, PDFs) to answer.

The assistant is called **NIKS**. It appears as a robot that floats on your screen.

---

## What it does

- **Live transcript** — speech goes from the browser tab (or microphone) to LiveKit, then to a local Python agent, which sends it to Sarvam speech-to-text. Transcript lines appear in the app within a few seconds.
- **Live answers** — NIKS detects questions in the meeting, searches your documents (RAG) and streams an answer in the answer panel.
- **Meeting summary** — discussion points, decisions and action items from a finished session.
- **Knowledge base** — upload PDF/DOCX files. They are split into chunks, embedded locally and stored in ChromaDB.
- **Desktop app, browser for development** — the Electron app is the product; the same React app runs at `localhost:3000` for development.

---

## Architecture

```text
┌──────────────────────────┐   ┌───────────────────┐
│  Electron desktop        │   │  Web app (dev)    │
│  dashboard + floating bot│   │  localhost:3000   │
└────────────┬─────────────┘   └─────────┬─────────┘
             │  REST + WebSocket          │
             ▼                            ▼
   ┌──────────────────────────────────────────────────────────────────┐
   │                 FastAPI backend  (127.0.0.1:8000)                │
   │  sessions · documents · livekit token · QA · events · summary    │
   │  SQLite (niks.db) · ChromaDB · LLM gateway (Gemini)             │
   └───────────┬──────────────────────────────────┬───────────────────┘
               │ LiveKit room (WebRTC)            │ events
               ▼                                  │
   ┌──────────────────────────────┐                │
   │ Python agent (agents/)       │ ───────────────┘
   │ Sarvam realtime STT          │
   │ question detection           │
   │ diarization / alignment      │
   └──────────────────────────────┘
```

Audio path: client publishes tab audio or mic audio to a LiveKit room. The agent joins the same room, transcribes with Sarvam (`saaras:v4`), then posts transcript and intelligence events to the backend. The backend keeps the session state and pushes events to the UI over WebSocket (`/api/v1/sessions/{id}/events`), with reconnect and backfill.

Text path: question → ChromaDB retrieval over your documents → Gemini (OpenAI-compatible endpoint) → streamed answer.

---

## Repository layout

```text
backend/
  app/
    main.py                 FastAPI app, CORS, health
    api/                    legacy routes: documents, transcription, qa, summary
    api/v1/                 sessions, livekit, qa, events (current API)
    services/               RAG, vector store, LLM gateway, summary, STT
    models/ database/       SQLAlchemy models and SQLite session
  agents/                   LiveKit agent: Sarvam STT, question detector,
                            diarization, utterance alignment, session manager
  tests/                    backend tests
  niks.db                   SQLite database (created on start)
  chroma_db/                vector store (created on start)
frontend/
  src/
    components/             HomeUpload, LaunchScreen, NiksCompanion
    components/workspace/   MeetingWorkspace, header, transcript, answer panel
    context/                NiksContext, MeetingSessionContext (WS sync)
    services/niksApi.js     API client
  public/                   static assets
desktop/                    Electron app: dashboard window, floating bot
docs/                       architecture notes
start_local.sh              start backend, agent and frontend together
```

---

## Requirements

- macOS, Linux or Windows for development
- Python 3.10+ with a local virtualenv at `venv/`
- Node.js 18+
- Accounts and API keys: LiveKit (URL, API key, secret), Sarvam AI, and one LLM provider (Gemini by default)
- Internet access for LiveKit (port 443 works; 7881 can be blocked) and the speech/LLM APIs

---

## Setup

```bash
# 1. Python environment
python3 -m venv venv
./venv/bin/pip install -r backend/requirements.txt

# 2. Frontend and desktop dependencies
cd frontend && npm install
cd ../desktop && npm install
```

Create a `.env` file in the project root. Copy `.env.example` and fill in the values:

| Variable | Use |
|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | WebRTC room for live audio |
| `SARVAM_API_KEY` | Speech-to-text (`SARVAM_STT_MODEL=saaras:v4`) |
| `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL` | Answers and summaries |
| `DATABASE_URL` | SQLite path, default `sqlite:///./niks.db` |
| `CHROMA_PERSIST_DIRECTORY`, `EMBEDDING_MODEL` | Vector store and local embeddings |
| `BROWSERLESS_TOKEN` | Optional: Browserless managed browsers for the Playwright example in `browserless/` |

Optional: `OPENROUTER_API_KEY` or `GROQ_API_KEY` as a fallback LLM provider. `LLM_PROVIDER` accepts `gemini`, `openrouter` or `groq`.

Never commit `.env` or API keys.

---

## Run

All three services together:

```bash
./start_local.sh
```

Or start them one by one:

```bash
# Backend
./venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --app-dir backend

# LiveKit agent (needed for live transcript; without it Start works but no lines arrive)
cd backend && ../venv/bin/python -m agents.entrypoint

# Desktop app with React dev server
cd frontend && npm run electron:dev
```

URLs:

- App (dev): `http://localhost:3000`
- API: `http://127.0.0.1:8000`
- Health: `http://127.0.0.1:8000/health`
- API docs: `http://127.0.0.1:8000/docs`

Health returns the state of the LLM gateway, LiveKit, Sarvam and the vector store. Use it first when something does not work.

---

## Desktop app

The desktop app has one dashboard window and one floating bot:

- Dashboard focused (you are on the NIKS page): the robot is drawn **inside** the page only, pinned to the waveform bar (it does not float over the meeting content).
- Another app is in front, or the dashboard is minimized, hidden or closed: the robot floats above all apps and stays inside the visible screen area. Drag it to move it; the position is saved.
- macOS: the bot is a `panel` window at the `floating` level, visible on all Spaces including full screen.
- `Alt+N` and the tray menu show or hide the bot. That is the only way to hide it.

See `desktop/README.md` for build steps. `npm run electron:build` writes the installer to `desktop/dist/`.

## API

Current API is under `/api/v1`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/sessions` | Start a session (ends older active ones) |
| GET | `/api/v1/sessions/active` | Current active session |
| GET | `/api/v1/sessions/{id}` | Session state |
| POST | `/api/v1/sessions/{id}/pause` · `/resume` · `/end` | Control the session |
| GET | `/api/v1/sessions/{id}/transcripts` | Transcript segments |
| GET | `/api/v1/sessions/{id}/summary` | Summary, generated if missing |
| POST/GET | `/api/v1/sessions/{id}/notes` | Session notes |
| WS | `/api/v1/sessions/{id}/events` | Live transcript and intelligence events |
| POST | `/api/v1/livekit/token` | Room token for the client |
| POST | `/api/v1/qa/ask` | Meeting-aware question with streamed answer |
| POST | `/api/v1/documents/upload` · `/process` | Add a document to the knowledge base |
| GET | `/api/v1/documents/progress/{task_id}` · `/` · `/stats` · `/search` | Processing state, list, stats, search |

Legacy routes remain for compatibility: `/api/documents/*`, `/api/transcription/*`, `/api/qa/*`, `/api/summary/*`.

---

## Tests

```bash
cd frontend && CI=true npm test     # React tests (workspace, launch flow, streaming)
cd backend && ../venv/bin/python -m pytest tests
```

The backend tests need `pytest` in `venv/` (`./venv/bin/pip install pytest`).

---

## Troubleshooting

- **No transcript lines** — check that the agent is running (`python -m agents.entrypoint`), LiveKit keys are set, and `/health` reports LiveKit as configured.
- **Answer stays empty** — check `GEMINI_API_KEY` and `GEMINI_MODEL`; `/health` shows the gateway state.
- **Knowledge base empty** — upload a PDF, watch `GET /api/v1/documents/progress/{task_id}` until `completed`, then check `/api/v1/documents/stats`.
- **Bot does not float** — on macOS, allow the app under System Settings → Privacy & Security → Accessibility if window control fails.
- **Port already in use** — stop the old backend or agent process; the app expects exactly one of each on `127.0.0.1:8000`.

---

## Notes

- Data stays local: SQLite database, ChromaDB folder, uploaded documents and transcripts are all in the project directory. Only audio goes to Sarvam and only text prompts go to the LLM provider.
- Do not change the RAG pipeline, embedding model or vector store without re-indexing the documents.
