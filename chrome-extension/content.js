(() => {
  if (window.__NIKS_EXTENSION_LOADED__) return;
  window.__NIKS_EXTENSION_LOADED__ = true;

  const HOST_ID = "niks-copilot-ext-root";
  const CHUNK_MS = 2500; // 2.5s fast continuous chunks for rapid conversation response

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; bottom: 24px; right: 24px;";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  const avatarUrl = chrome.runtime.getURL("assets/ironman.png");

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
        color: #EDE8DF;
      }

      * { box-sizing: border-box; }

      .niks-wrap {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 12px;
      }

      /* Floating Orb */
      .niks-orb-row {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .niks-hover-pill {
        opacity: 0;
        transform: translateX(8px) scale(0.96);
        pointer-events: none;
        background: #161412;
        color: #EDE8DF;
        border: 1px solid rgba(200, 138, 61, 0.45);
        padding: 7px 12px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        white-space: nowrap;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        transition: opacity 0.22s ease, transform 0.22s ease;
      }

      .niks-orb-row:hover .niks-hover-pill,
      .niks-orb-row.is-listening .niks-hover-pill {
        opacity: 1;
        transform: translateX(0) scale(1);
      }

      .niks-orb {
        position: relative;
        width: 62px;
        height: 62px;
        border-radius: 50%;
        border: 2px solid #C88A3D;
        background: #161412;
        padding: 0;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
        animation: niksFloat 3.2s ease-in-out infinite;
        transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.2s ease, box-shadow 0.2s ease;
        outline: none;
        user-select: none;
      }

      .niks-orb:hover {
        transform: scale(1.1) translateY(-2px);
        border-color: #E3A75A;
        box-shadow: 0 12px 32px rgba(200, 138, 61, 0.35);
      }

      .niks-orb.is-listening {
        border-color: #E3A75A;
        animation: niksPulse 1.6s ease-in-out infinite;
      }

      .niks-orb img {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        object-fit: cover;
        pointer-events: none;
      }

      .niks-ring {
        position: absolute;
        inset: -6px;
        border-radius: 50%;
        border: 2px solid rgba(200, 138, 61, 0.45);
        opacity: 0;
        pointer-events: none;
      }

      .niks-orb:hover .niks-ring,
      .niks-orb.is-listening .niks-ring {
        opacity: 1;
        animation: niksRipple 1.8s ease-out infinite;
      }

      .niks-badge {
        position: absolute;
        bottom: -2px;
        right: -2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #4A5568;
        border: 2px solid #161412;
        transition: background 0.2s ease;
      }

      .niks-orb.is-listening .niks-badge {
        background: #C88A3D;
      }

      /* Chat Panel */
      .niks-panel {
        width: 360px;
        max-width: calc(100vw - 32px);
        height: 470px;
        max-height: calc(100vh - 110px);
        background: #161412;
        border: 1px solid #4A5568;
        border-radius: 16px;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
        display: none;
        flex-direction: column;
        overflow: hidden;
        transform-origin: bottom right;
        animation: niksPopIn 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }

      .niks-panel.is-open {
        display: flex;
      }

      .niks-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        border-bottom: 1px solid rgba(74, 85, 104, 0.45);
        background: #1D1A17;
        cursor: grab;
        user-select: none;
      }

      .niks-header-left {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .niks-header-avatar {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        object-fit: cover;
        border: 1.5px solid #C88A3D;
      }

      .niks-title {
        font-size: 14px;
        font-weight: 700;
        letter-spacing: 0.03em;
        color: #EDE8DF;
      }

      .niks-subtitle {
        font-size: 11px;
        color: #A8A095;
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .niks-wave {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        height: 10px;
      }

      .niks-wave span {
        display: block;
        width: 2px;
        height: 4px;
        background: #C88A3D;
        border-radius: 2px;
      }

      .niks-wave.active span {
        animation: niksBar 0.8s ease-in-out infinite;
      }

      .niks-wave.active span:nth-child(2) { animation-delay: 0.15s; }
      .niks-wave.active span:nth-child(3) { animation-delay: 0.3s; }
      .niks-wave.active span:nth-child(4) { animation-delay: 0.45s; }

      .niks-header-actions {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .niks-icon-btn {
        background: transparent;
        border: 1px solid rgba(74, 85, 104, 0.6);
        color: #EDE8DF;
        border-radius: 8px;
        padding: 5px 8px;
        font-size: 11px;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease;
      }

      .niks-icon-btn:hover {
        background: rgba(200, 138, 61, 0.15);
        border-color: #C88A3D;
      }

      .niks-controls {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        border-bottom: 1px solid rgba(74, 85, 104, 0.35);
        background: #161412;
      }

      .niks-btn-primary {
        flex: 1;
        background: #C88A3D;
        color: #161412;
        border: none;
        border-radius: 8px;
        padding: 8px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s ease;
      }

      .niks-btn-primary:hover {
        background: #D89B4E;
      }

      .niks-btn-primary.is-stop {
        background: #8B3A2F;
        color: #EDE8DF;
      }

      .niks-btn-secondary {
        background: transparent;
        color: #EDE8DF;
        border: 1px solid #4A5568;
        border-radius: 8px;
        padding: 8px 10px;
        font-size: 12px;
        cursor: pointer;
      }

      .niks-btn-secondary:hover {
        border-color: #C88A3D;
      }

      .niks-messages {
        flex: 1;
        overflow-y: auto;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .niks-msg {
        max-width: 88%;
        padding: 9px 12px;
        border-radius: 12px;
        font-size: 12.5px;
        line-height: 1.45;
        word-break: break-word;
        white-space: pre-wrap;
      }

      .niks-msg.bot {
        align-self: flex-start;
        background: #211E1B;
        border: 1px solid rgba(74, 85, 104, 0.45);
        color: #EDE8DF;
      }

      .niks-msg.user {
        align-self: flex-end;
        background: #C88A3D;
        color: #161412;
        font-weight: 500;
      }

      .niks-msg.heard {
        align-self: flex-start;
        background: rgba(200, 138, 61, 0.12);
        border: 1px dashed rgba(200, 138, 61, 0.5);
        color: #EDE8DF;
        font-size: 12px;
      }

      .niks-msg.error {
        align-self: flex-start;
        background: rgba(139, 58, 47, 0.25);
        border: 1px solid #8B3A2F;
        color: #EDE8DF;
      }

      .niks-input-row {
        display: flex;
        gap: 8px;
        padding: 10px 12px;
        border-top: 1px solid rgba(74, 85, 104, 0.45);
        background: #1D1A17;
      }

      .niks-input {
        flex: 1;
        background: #161412;
        border: 1px solid #4A5568;
        border-radius: 8px;
        color: #EDE8DF;
        padding: 8px 10px;
        font-size: 12.5px;
        outline: none;
      }

      .niks-input:focus {
        border-color: #C88A3D;
      }

      @keyframes niksFloat {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-5px); }
      }

      @keyframes niksPulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(200, 138, 61, 0.55); }
        50% { box-shadow: 0 0 0 12px rgba(200, 138, 61, 0); }
      }

      @keyframes niksRipple {
        0% { transform: scale(0.95); opacity: 0.75; }
        100% { transform: scale(1.35); opacity: 0; }
      }

      @keyframes niksBar {
        0%, 100% { height: 3px; }
        50% { height: 10px; }
      }

      @keyframes niksPopIn {
        0% { opacity: 0; transform: scale(0.92) translateY(10px); }
        100% { opacity: 1; transform: scale(1) translateY(0); }
      }

      @media (prefers-reduced-motion: reduce) {
        .niks-orb, .niks-ring, .niks-wave.active span, .niks-panel {
          animation: none !important;
        }
      }
    </style>

    <div class="niks-wrap">
      <div class="niks-panel" id="niksPanel" role="dialog" aria-label="NIKS Meeting Copilot">
        <div class="niks-header" id="niksDragHandle">
          <div class="niks-header-left">
            <img class="niks-header-avatar" src="${avatarUrl}" alt="NIKS" />
            <div>
              <div class="niks-title">NIKS Copilot</div>
              <div class="niks-subtitle">
                <span class="niks-wave" id="niksWave"><span></span><span></span><span></span><span></span></span>
                <span id="niksStatusText">Ready — tap Listen</span>
              </div>
            </div>
          </div>
          <div class="niks-header-actions">
            <button type="button" class="niks-icon-btn" id="niksClearBtn" title="Clear chat">Clear</button>
            <button type="button" class="niks-icon-btn" id="niksCloseBtn" title="Minimize">✕</button>
          </div>
        </div>

        <div class="niks-controls">
          <button type="button" class="niks-btn-primary" id="niksListenBtn">Start Listening</button>
          <button type="button" class="niks-btn-secondary" id="niksSummaryBtn">Summarize</button>
        </div>

        <div class="niks-messages" id="niksMessages">
          <div class="niks-msg bot">Hi! Main NIKS hoon. Mujhe touch ya click karo — main sab baatein sun kar yahin chat mein explain aur answer karunga.</div>
        </div>

        <form class="niks-input-row" id="niksForm">
          <input class="niks-input" id="niksInput" type="text" placeholder="Ask NIKS anything..." autocomplete="off" />
          <button type="submit" class="niks-btn-secondary">Send</button>
        </form>
      </div>

      <div class="niks-orb-row" id="niksOrbRow">
        <div class="niks-hover-pill" id="niksHoverPill">NIKS • Tap to Listen & Chat</div>
        <button type="button" class="niks-orb" id="niksOrb" aria-label="Open NIKS Assistant">
          <span class="niks-ring"></span>
          <img src="${avatarUrl}" alt="NIKS" />
          <span class="niks-badge"></span>
        </button>
      </div>
    </div>
  `;

  const panel = shadow.getElementById("niksPanel");
  const orbRow = shadow.getElementById("niksOrbRow");
  const orb = shadow.getElementById("niksOrb");
  const hoverPill = shadow.getElementById("niksHoverPill");
  const wave = shadow.getElementById("niksWave");
  const statusText = shadow.getElementById("niksStatusText");
  const listenBtn = shadow.getElementById("niksListenBtn");
  const summaryBtn = shadow.getElementById("niksSummaryBtn");
  const clearBtn = shadow.getElementById("niksClearBtn");
  const closeBtn = shadow.getElementById("niksCloseBtn");
  const messagesEl = shadow.getElementById("niksMessages");
  const form = shadow.getElementById("niksForm");
  const input = shadow.getElementById("niksInput");

  let isOpen = false;
  let isListening = false;
  let isTabCaptureActive = false;
  let activeSessionId = null;
  let partialBubble = null;
  let mediaStream = null;
  let mediaRecorder = null;
  let chunkTimer = null;
  let fullTranscript = "";
  let isDragging = false;
  let wasDragged = false;
  const streamingBubbles = new Map(); // response_id -> HTMLElement

  function addMessage(text, kind = "bot") {
    const div = document.createElement("div");
    div.className = `niks-msg ${kind}`;
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setStatus(text, listeningState = isListening) {
    statusText.textContent = text;
    wave.classList.toggle("active", listeningState);
    orb.classList.toggle("is-listening", listeningState);
    orbRow.classList.toggle("is-listening", listeningState);
    listenBtn.textContent = listeningState ? "Stop Listening" : "Start Listening";
    listenBtn.classList.toggle("is-stop", listeningState);
    hoverPill.textContent = listeningState ? "NIKS • Listening live..." : "NIKS • Tap to Listen & Chat";
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result || "";
        const base64 = String(result).split(",")[1] || "";
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function processAudioChunk(blob) {
    if (!blob || blob.size < 1500) return;
    try {
      setStatus("Transcribing...", isListening);
      const audioBase64 = await blobToBase64(blob);
      const sttRes = await chrome.runtime.sendMessage({
        type: "NIKS_TRANSCRIBE",
        audioBase64,
        mimeType: blob.type || "audio/webm",
        filename: `niks_live_${Date.now()}.webm`,
      });

      if (!sttRes || !sttRes.ok) {
        addMessage(`STT Error: ${sttRes?.error || "Backend unreachable"}`, "error");
        setStatus(isListening ? "Listening..." : "Ready", isListening);
        return;
      }

      const heard = (sttRes.data?.text || "").trim();
      if (!heard) {
        setStatus(isListening ? "Listening..." : "Ready", isListening);
        return;
      }

      fullTranscript = fullTranscript ? `${fullTranscript}\n${heard}` : heard;
      addMessage(`[mic] ${heard}`, "heard");

      // Automatically provide a fast AI response when meaningful speech is heard
      const words = heard.split(/\s+/).filter(Boolean);
      if (words.length >= 3 || heard.includes("?")) {
        setStatus("Responding...", isListening);
        const qaRes = await chrome.runtime.sendMessage({
          type: "NIKS_ASK",
          sessionId: activeSessionId,
          question:
            `Live conversation: "${heard}"\n` +
            `Recent context: ${fullTranscript.slice(-1200)}\n` +
            `Give a crisp, immediate talking-point or direct answer.`,
          maxContextChunks: 4,
        });
        if (qaRes && qaRes.ok && qaRes.data?.answer) {
          addMessage(qaRes.data.answer, "bot");
        }
      }
    } catch (err) {
      addMessage(`Error: ${err.message || err}`, "error");
    } finally {
      setStatus(isListening ? "Listening..." : "Ready", isListening);
    }
  }

  function startRecorderCycle() {
    if (!mediaStream || !isListening) return;
    const chunks = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";

    mediaRecorder = new MediaRecorder(mediaStream, { mimeType });
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      processAudioChunk(blob);
      if (isListening) {
        startRecorderCycle();
      }
    };

    mediaRecorder.start();
    chunkTimer = setTimeout(() => {
      if (mediaRecorder && mediaRecorder.state === "recording") {
        mediaRecorder.stop();
      }
    }, CHUNK_MS);
  }

  async function startListening() {
    if (isListening) return;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      isListening = true;
      setStatus("Listening...", true);
      startRecorderCycle();
    } catch (err) {
      addMessage(
        `Microphone access nahi mila (${err.message || "Permission denied"}). Browser address bar mein mic allow karein.`,
        "error"
      );
      setStatus("Mic blocked", false);
    }
  }

  function stopListening() {
    isListening = false;
    if (chunkTimer) {
      clearTimeout(chunkTimer);
      chunkTimer = null;
    }
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    setStatus("Ready", false);
  }

  function togglePanel(openState) {
    isOpen = typeof openState === "boolean" ? openState : !isOpen;
    panel.classList.toggle("is-open", isOpen);
  }

  // Hovering wakes up the orb; clicking/touching opens chat and starts listening
  orb.addEventListener("click", () => {
    if (wasDragged) {
      wasDragged = false;
      return;
    }
    togglePanel(true);
    if (!isListening) {
      startListening();
    }
  });

  closeBtn.addEventListener("click", () => togglePanel(false));

  clearBtn.addEventListener("click", () => {
    fullTranscript = "";
    messagesEl.innerHTML = "";
    addMessage("Chat clear ho gaya. Sunne ke liye Start Listening dabaiye.", "bot");
  });

  listenBtn.addEventListener("click", () => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  });

  summaryBtn.addEventListener("click", async () => {
    if (!fullTranscript.trim()) {
      addMessage("Abhi tak koi audio record nahi hua hai. Pehle Start Listening par click karein.", "bot");
      return;
    }
    setStatus("Summarizing...", isListening);
    const res = await chrome.runtime.sendMessage({
      type: "NIKS_SUMMARY_TEXT",
      transcriptText: fullTranscript,
    });
    setStatus(isListening ? "Listening..." : "Ready", isListening);
    if (res && res.ok) {
      const s = res.data?.summary || JSON.stringify(res.data);
      addMessage(`Summary:\n${s}`, "bot");
    } else {
      addMessage(`Summary error: ${res?.error || "Failed"}`, "error");
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    addMessage(q, "user");

    const prompt = fullTranscript
      ? `Meeting/Conversation context so far:\n${fullTranscript.slice(-2000)}\n\nUser question: ${q}`
      : q;

    setStatus("Thinking...", isListening || isTabCaptureActive);
    const res = await chrome.runtime.sendMessage({
      type: "NIKS_ASK",
      sessionId: activeSessionId,
      question: activeSessionId ? q : prompt,
      maxContextChunks: 5,
    });
    setStatus(isListening || isTabCaptureActive ? "Listening..." : "Ready", isListening || isTabCaptureActive);

    if (res && res.ok && res.data?.answer) {
      addMessage(res.data.answer, "bot");
    } else {
      addMessage(`Error: ${res?.error || "Backend se response nahi aaya"}`, "error");
    }
  });

  // Receive live WebRTC / WebSocket session events from background.js
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "NIKS_SESSION_STARTED") {
      activeSessionId = message.sessionId;
      isTabCaptureActive = true;
      togglePanel(true);
      setStatus(`Live (${message.mode || "webrtc"})`, true);
      addMessage(`Session started (${message.mode || "webrtc"}). Tab audio live sun raha hoon.`, "bot");
    } else if (message.type === "NIKS_SESSION_ENDED" || message.type === "NIKS_CAPTURE_ENDED") {
      isTabCaptureActive = false;
      activeSessionId = null;
      if (partialBubble) {
        partialBubble.remove();
        partialBubble = null;
      }
      setStatus("Ready", isListening);
      addMessage("Tab capture session ended.", "bot");
    } else if (message.type === "NIKS_CAPTURE_WARNING" && message.warning) {
      addMessage(message.warning, "error");
    } else if (message.type === "NIKS_SESSION_EVENT" && message.event) {
      const ev = message.event;
      const p = ev.payload || {};
      if (ev.type === "transcription.partial" && p.text) {
        if (!partialBubble) {
          partialBubble = document.createElement("div");
          partialBubble.className = "niks-msg heard";
          messagesEl.appendChild(partialBubble);
        }
        partialBubble.textContent = `[${p.source_type || "tab_audio"} …] ${p.text}`;
        messagesEl.scrollTop = messagesEl.scrollHeight;
      } else if (ev.type === "transcription.final" && p.text) {
        if (partialBubble) {
          partialBubble.remove();
          partialBubble = null;
        }
        const label = p.source_type === "microphone_audio" ? "mic" : "tab_audio";
        fullTranscript = fullTranscript ? `${fullTranscript}\n[${label}] ${p.text}` : `[${label}] ${p.text}`;
        addMessage(`[${label}] ${p.text}`, "heard");
      } else if (ev.type === "assistant.answer.started" && p.response_id) {
        if (!streamingBubbles.has(p.response_id)) {
          const el = document.createElement("div");
          el.className = "niks-msg bot";
          el.textContent = "…";
          messagesEl.appendChild(el);
          streamingBubbles.set(p.response_id, el);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
        setStatus("Answering…", isListening || isTabCaptureActive);
      } else if (ev.type === "assistant.answer.delta" && p.response_id) {
        const el = streamingBubbles.get(p.response_id);
        if (el) {
          if (el.textContent === "…") el.textContent = "";
          el.textContent += p.text || "";
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
      } else if (ev.type === "assistant.answer.completed" && p.response_id) {
        const el = streamingBubbles.get(p.response_id);
        if (el && p.text) el.textContent = p.text;
        setStatus(isListening || isTabCaptureActive ? "Listening…" : "Ready", isListening || isTabCaptureActive);
      } else if (ev.type === "assistant.answer.cancelled" && p.response_id) {
        const el = streamingBubbles.get(p.response_id);
        if (el) el.textContent += " [cancelled]";
      } else if (ev.type === "question.candidate" && p.text) {
        setStatus(`Candidate: ${p.text.slice(0, 28)}…`, true);
      } else if (ev.type === "context.preparing") {
        setStatus("Preparing RAG context…", true);
      } else if (ev.type === "assistant.response" && p.answer) {
        addMessage(p.answer, "bot");
      } else if (ev.type === "session.error" && p.error) {
        addMessage(`Session error: ${p.error}`, "error");
      }
    }
  });

  // Dragging support on the orb
  let startX = 0;
  let startY = 0;
  let origRight = 24;
  let origBottom = 24;

  orb.addEventListener("pointerdown", (e) => {
    isDragging = true;
    wasDragged = false;
    startX = e.clientX;
    startY = e.clientY;
    origRight = parseInt(host.style.right || "24", 10);
    origBottom = parseInt(host.style.bottom || "24", 10);
    orb.setPointerCapture(e.pointerId);
  });

  orb.addEventListener("pointermove", (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      wasDragged = true;
      host.style.right = `${Math.max(8, origRight - dx)}px`;
      host.style.bottom = `${Math.max(8, origBottom - dy)}px`;
    }
  });

  orb.addEventListener("pointerup", (e) => {
    isDragging = false;
    try {
      orb.releasePointerCapture(e.pointerId);
    } catch {}
  });

  // Respect extension visibility toggle
  chrome.storage.local.get(["niksEnabled"], (res) => {
    if (res.niksEnabled === false) {
      host.style.display = "none";
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.niksEnabled) {
      host.style.display = changes.niksEnabled.newValue === false ? "none" : "block";
    }
  });
})();
