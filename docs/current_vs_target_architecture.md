# Current vs. Target Architecture

## Current Architecture (Baseline)

```text
Chrome Extension (content.js) ──(10s WebM via background.js)──► FastAPI REST (/api/transcription/transcribe)
                                                                       │
                                                                       ▼
                                                              Sarvam REST (saaras:v4)
                                                                       │
                                                                       ▼
                                                              ./transcripts/{id}.json
                                                                       │
                                                              (Called on every chunk)
                                                                       ▼
                                                              Gemini 3.5 Flash Lite + ChromaDB
```

- **Transport:** HTTP POST every 10 seconds with `.webm` blobs.
- **Audio:** Microphone only from content script; no `chrome.tabCapture`, no Offscreen Document.
- **Events:** Polling / request-response only; no WebSocket event bus.
- **Storage:** JSON files on disk + ChromaDB; no relational session/transcript/summary tables.

---

## Target Architecture (Upgraded)

```text
Chrome Tab Audio + Optional Mic
        │
        ▼ (user-initiated via Extension Popup / Action)
Offscreen Document (offscreen.html + audio-engine.js + audio-worklet.js)
        │  [Preserves tab audio playback to user via AudioContext destination]
        ▼ (livekit-client.js — separate tracks: tab_audio, microphone_audio)
LiveKit SFU (WebRTC)
        │
        ▼
LiveKit Python Agent (backend/agents/meeting_agent.py)
        │  [Bounded asyncio queues, PCM 16kHz mono conversion]
        ▼
Sarvam Realtime STT WebSocket (wss://api.sarvam.ai/speech-to-text-realtime/ws, saaras:v4)
        │  [Partial + Final transcript events, sequence_number + idempotency]
        ▼
FastAPI Backend (/api/v1/sessions/{id}/events WebSocket + PostgreSQL/SQLite + Redis/In-Memory Bus)
        │
        ├──► React Frontend & Chrome Extension (live partial/final transcripts, status, AI answers)
        └──► Gemini 3.5 Flash Lite + ChromaDB RAG (triggered on user question / chat / smart trigger)
```

## Key Architectural Shifts

| Dimension | Current | Target |
|---|---|---|
| **Audio Transport** | 10s WebM HTTP POST | WebRTC via LiveKit (`tab_audio` + `microphone_audio` tracks) |
| **Extension Capture** | Content-script mic only | Offscreen Document + `chrome.tabCapture` + playback preservation + WebM fallback |
| **STT** | Sarvam REST `/speech-to-text` | Sarvam Realtime WebSocket (`saaras:v4`, 16kHz PCM16) + REST & NeMo fallbacks |
| **Media Worker** | Inside FastAPI request | Dedicated async `backend/agents/` worker |
| **Realtime UI Sync** | None / local state | Authenticated `/api/v1/sessions/{id}/events` WebSocket |
| **AI Orchestration** | Called per 10s chunk | Context-buffered, triggered on explicit query / smart trigger (`gemini-3.5-flash-lite`) |
| **Persistence** | `./transcripts/*.json` | SQLAlchemy (PostgreSQL / local SQLite) + ChromaDB + optional Redis pub/sub |
