# 🤖 NIKS — Meeting Copilot

A privacy-first local AI Meeting Copilot that helps users prepare for, record, transcribe, summarize, and interact with meeting/interview content.

The assistant is called **NIKS**.

The project is designed around a local-first architecture where documents, transcripts, RAG retrieval, and meeting intelligence are processed through the local backend.

---

## ⚠️ READ THIS FIRST — Task For This Session

The current HomeUpload UI has been patched repeatedly and has become unreliable.

**Do not patch the existing HomeUpload UI.** Rebuild it fresh using the architecture, rules, and design spec in this document. Everything below is the full specification — functional requirements and visual design both included. Where Section 23 of the original spec (visual design) conflicts with the **New Visual Design Spec** near the end of this document, the new spec wins.

---

## 1. Project Vision

NIKS is an AI meeting companion. The system should allow a user to:

1. Upload reference documents such as CVs/PDFs.
2. Build a local knowledge base using RAG.
3. Start a meeting/interview session.
4. Record audio.
5. Transcribe the recording.
6. Perform speaker diarization.
7. Generate meeting summaries.
8. Extract discussion points and action items.
9. Ask questions about the meeting and uploaded documents.
10. Interact with the NIKS AI companion.

The application should feel like a polished AI product rather than a generic CRUD dashboard.

---

## 2. High-Level Architecture

```text
                    ┌──────────────────────────┐
                    │       React Frontend     │
                    │                          │
                    │  Meeting Copilot UI      │
                    │  NIKS Companion          │
                    │  Upload / Meeting UI     │
                    └────────────┬─────────────┘
                                 │
                                 │ HTTP REST
                                 ▼
                    ┌──────────────────────────┐
                    │       FastAPI Backend     │
                    │                          │
                    │  Documents                │
                    │  RAG                      │
                    │  Transcription            │
                    │  Diarization              │
                    │  Summary                   │
                    │  Q&A                       │
                    └────────────┬─────────────┘
                                 │
             ┌───────────────────┼───────────────────┐
             ▼                   ▼                   ▼
        ChromaDB             NeMo STT           Groq LLM
        Vector Store         + Diarization       GPT-OSS-20B
             │                                       │
             ▼                                       ▼
       Sentence                          AI reasoning / generation
       Transformers
```

---

## 3. Technology Stack

**Frontend:** React, JavaScript, CSS, React Hooks, Context API, MediaRecorder API, REST API

**Backend:** Python, FastAPI, Uvicorn

**Speech-to-Text:** NVIDIA NeMo, model `nvidia/parakeet-tdt-0.6b-v2`, runs locally

**Diarization:** NeMo diarization pipeline, outputs `SPEAKER_A`, `SPEAKER_B`, etc.

**LLM:** Groq API, model `openai/gpt-oss-20b`, endpoint `https://api.groq.com/openai/v1`. Used for summarization, meeting analysis, Q&A, structured AI responses.

**Embeddings:** Sentence Transformers, generated locally

**Vector Database:** ChromaDB — used for uploaded document chunks, semantic search, RAG retrieval

---

## 4. Backend API Reference

Backend runs by default on `http://localhost:8000`.

**Health:** `GET /health`

### Document APIs
- `POST /api/documents/upload` — multipart `file`, returns a document identifier
- `POST /api/documents/process` — multipart `file`, `document_id`, returns `task_id`
- `GET /api/documents/progress/{task_id}` — poll processing status: `pending`, `processing`, `completed`, `failed`

### Transcription APIs
- `POST /api/transcription/upload` — multipart `file`
- `POST /api/transcription/transcribe` — multipart `file`, `speaker_labels`, `language_detection`; performs speech recognition, speaker diarization, transcript generation

### Summary APIs
- `POST /api/summary/generate-from-transcript/{transcript_id}`
- `POST /api/summary/generate-from-text` — JSON `{ "transcript_text": "..." }`

### Q&A
- `POST /api/qa/ask-question` — uses retrieved document/transcript context + Groq LLM generation

---

## 5. RAG Pipeline

```text
PDF → Text Extraction → Chunking → Sentence Transformer Embeddings
    → ChromaDB → Semantic Retrieval → Groq → Answer
```

The retrieval implementation uses precomputed query embeddings. **Do NOT replace the existing RAG implementation unless necessary.**

---

## 6. Meeting Workflow

```text
IDLE → ONLINE → RECORDING → TRANSCRIBING → GENERATING_SUMMARY → READY
```

Error state: `ERROR`

---

## 7. NIKS Companion

Existing component: `NiksCompanion.jsx`
Existing styling: `NiksCompanion.css`
Existing image: `/ironman.png`

**Do NOT create a second NIKS architecture.** Reuse the existing companion and its existing launch mechanism (`onLaunch` callback).

---

## 8. Frontend Structure

```text
frontend/
│
├── src/
│   ├── components/
│   │   ├── HomeUpload.jsx
│   │   ├── NiksCompanion.jsx
│   │   └── ...
│   │
│   ├── hooks/
│   │   └── useAudioRecording.js
│   │
│   ├── services/
│   │   └── niksApi.js
│   │
│   ├── context/
│   │   ├── MeetingSessionContext
│   │   └── CrossTabContext
│   │
│   └── ...
```

---

## 9. STRICT FUNCTIONAL RULES — Do Not Violate

1. **Do NOT modify the backend** (FastAPI routes, Groq gateway, NeMo, transcription, diarization, RAG, ChromaDB, embeddings, QA, summary service) unless a genuine API integration bug is discovered.
2. **Do NOT patch or reuse the old HomeUpload JSX.** Rebuild it fresh.
3. **Do NOT create a second NIKS companion, modal, or floating window.** Reuse `NiksCompanion.jsx` and its existing launch callback.
4. **Do NOT create a new API client or hardcode endpoints.** Use the existing `niksApi.js` functions: `uploadDocument()`, `processDocument()`, `getDocumentProgress()`.
5. **Use a single explicit state machine** with one value rendered at a time:
   ```javascript
   const [status, setStatus] = useState("idle");
   // allowed values: idle, file_selected, uploading, processing, completed, error
   ```
   Never use combinations like `!file && !processing && !uploading && !error` throughout the JSX — this caused previous UI conflicts.
6. **Every primary action must be a real `<button>`.** Never use `<div onClick={...}>` for primary actions.
7. **File input must be real:**
   ```jsx
   <input type="file" accept=".pdf,application/pdf" />
   ```
   Support both click-to-browse and drag-and-drop.
8. **Progress must reflect real backend state** from `getDocumentProgress()`. Never fake or simulate a 0→100% bar.
9. **Never commit secrets.** Groq API credentials come from environment variables only.
10. **Priority order:** functionality > reliability > usability > visual polish. If a trade-off is needed, keep it simple and working over impressive-looking.

---

## 10. Required Screens / States

### Idle — Home Screen
```text
NIKS
Meeting Copilot

Your private AI meeting companion

[ Upload Reference Document ]
Drop a PDF here, or choose a file
[ Choose PDF ]

Knowledge Base
Status: Not initialized

[ Start NIKS ]
```

### File Selected
```text
CV.pdf
2.4 MB
[ Remove ]
[ Initialize Knowledge Base ]
```

### Processing
```text
Initializing Knowledge Base
CV.pdf
Uploading...       ██████████░░░░░░
Processing document...
Building embeddings...
Indexing knowledge...
```
(Use actual backend progress — do not fake percentages.)

### Completed
```text
✓ Knowledge Base Ready
Your document has been indexed successfully.
Documents: 1     Knowledge: READY
[ Launch NIKS ]
```
`Launch NIKS` must call the existing `onLaunch` mechanism:
```jsx
<button type="button" onClick={onLaunch}>LAUNCH NIKS</button>
```

### Error
```text
⚠ Initialization Failed
Unable to process the document.
[ Try Again ]
[ Choose Another File ]
```

---

## 11. New Visual Design Spec (overrides any previous cyan/near-black direction)

Avoid a near-black background with a cyan/blue glow — that look is a generic "AI dashboard" cliché and must not be used here.

**Color tokens:**
| Token | Hex | Use |
|---|---|---|
| Background | `#161412` | warm graphite, not pure black |
| Text | `#EDE8DF` | warm paper-white |
| Primary accent | `#C88A3D` | brass/amber — used sparingly, for the primary action and one memorable visual element only |
| Secondary / borders | `#4A5568` | muted slate |
| Error state | `#8B3A2F` | muted rust-red, error only |

**Typography:**
- Headings / NIKS wordmark: `Space Grotesk`
- Body, labels, data: `Inter`
- No more than these two font families anywhere in the UI.

**Layout:**
- Single-column, centered flow, max-width ~480px for the upload card.
- The **one** memorable visual element on the idle screen is a subtle, softly animated audio waveform near the top (ties to the product being an audio/meeting assistant) — not a glowing ring, not a pulsing border, not a HUD scan-line effect.
- Everything else stays quiet, flat, and minimal: no gradients, no heavy drop shadows, no decorative motion beyond the waveform and standard hover/focus states.
- Respect visible keyboard focus states and `prefers-reduced-motion`.

**Copy tone:**
- Buttons name the exact action: "Choose PDF", "Initialize Knowledge Base", "Launch NIKS" — never vague labels like "Submit" or "Continue".
- Error messages state what went wrong and what to do next, in plain language, without apologizing.

**Icons:** Use simple inline SVG or an already-installed icon library. Never render raw `svg` markup as visible text.

---

## 12. Development

```bash
# Backend
cd backend
uvicorn app.main:app --reload --port 8000

# Frontend
cd frontend
npm start
```

Frontend: `http://localhost:3000`
Backend: `http://localhost:8000`
Health: `http://localhost:8000/health`

---

## 13. Testing Requirement — Do Not Skip

**Do not report the UI as complete just because `npm run build` succeeds.** Build success only proves compilation. The UI is only complete after real browser interaction has been tested.

Before declaring the task done, verify all of the following in an actual running browser:

1. Home screen renders with no console errors.
2. Clicking "Choose PDF" opens the native file picker.
3. Selecting a PDF shows the filename and size.
4. Clicking "Initialize Knowledge Base" triggers real requests — confirm `POST /api/documents/upload`, `POST /api/documents/process`, and `GET /api/documents/progress/...` appear in the backend terminal log.
5. On completion, "Knowledge Base Ready" renders with the real document count from the backend.
6. Clicking "Launch NIKS" opens the existing NIKS companion via its existing `onLaunch` mechanism.
7. Browser console shows no runtime errors at any step.

Only report the task as done after all 7 checks pass in an actual running browser.

---

## 14. Development Philosophy

Prefer simple, stable, predictable, functional over complex, over-engineered, animation-heavy.

Priority order:
```text
FUNCTIONALITY → RELIABILITY → USABILITY → VISUAL POLISH
```