const DEFAULT_BACKEND_URL = "http://localhost:8000";

let activeTabId = null;
let activeSessionId = null;
let sessionSocket = null;
let captureState = "idle"; // idle | starting | capturing | paused | error
let captureStartedAt = null;

async function getBackendUrl() {
  try {
    const stored = await chrome.storage.local.get(["backendUrl"]);
    return (stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
  } catch {
    return DEFAULT_BACKEND_URL;
  }
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/webm" });
}

async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (!existing) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
      justification: "Capture tab audio and stream WebRTC tracks while preserving meeting playback.",
    });
  }
}

function relayToTab(tabId, payload) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

function connectSessionWebSocket(baseUrl, sessionId) {
  if (sessionSocket) {
    try {
      sessionSocket.close();
    } catch {}
    sessionSocket = null;
  }
  const wsUrl = baseUrl.replace(/^http/, "ws") + `/api/v1/sessions/${sessionId}/events`;
  sessionSocket = new WebSocket(wsUrl);
  sessionSocket.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      relayToTab(activeTabId, { type: "NIKS_SESSION_EVENT", event: msg });
    } catch {}
  };
  sessionSocket.onclose = () => {
    sessionSocket = null;
  };
}

async function startTabCaptureSession(tabId, includeMic) {
  const baseUrl = await getBackendUrl();
  activeTabId = tabId;

  const sessionRes = await fetch(`${baseUrl}/api/v1/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Chrome Tab Meeting",
      tab_audio_enabled: true,
      mic_audio_enabled: Boolean(includeMic),
    }),
  });
  const sessionData = await sessionRes.json();
  if (!sessionRes.ok) {
    throw new Error(sessionData.detail || "Failed to create meeting session");
  }
  activeSessionId = sessionData.session_id;
  connectSessionWebSocket(baseUrl, activeSessionId);

  let livekitUrl = "";
  let livekitToken = "";
  try {
    const lkRes = await fetch(`${baseUrl}/api/v1/livekit/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: activeSessionId,
        source_type: "tab_audio",
      }),
    });
    if (lkRes.ok) {
      const lkData = await lkRes.json();
      livekitUrl = lkData.url;
      livekitToken = lkData.token;
    }
  } catch {}

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  await ensureOffscreenDocument();

  const offscreenRes = await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "START_CAPTURE",
    sessionId: activeSessionId,
    streamId,
    includeMic: Boolean(includeMic),
    livekitUrl,
    livekitToken,
  });

  if (!offscreenRes || !offscreenRes.ok) {
    captureState = "error";
    captureStartedAt = null;
    throw new Error(offscreenRes?.error || "Offscreen capture failed");
  }

  captureState = "capturing";
  captureStartedAt = Date.now();
  await chrome.storage.local.set({
    activeSessionId,
    captureActive: true,
    captureState,
    captureStartedAt,
  });

  relayToTab(activeTabId, {
    type: "NIKS_SESSION_STARTED",
    sessionId: activeSessionId,
    mode: offscreenRes?.mode || "webrtc",
  });

  return { ok: true, sessionId: activeSessionId, mode: offscreenRes?.mode };
}

async function stopTabCaptureSession() {
  const baseUrl = await getBackendUrl();
  try {
    const hasDoc = await chrome.offscreen.hasDocument();
    if (hasDoc) {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_CAPTURE" });
    }
  } catch {}

  if (sessionSocket) {
    try {
      sessionSocket.close();
    } catch {}
    sessionSocket = null;
  }

  if (activeSessionId) {
    try {
      await fetch(`${baseUrl}/api/v1/sessions/${activeSessionId}/end`, { method: "POST" });
    } catch {}
  }

  relayToTab(activeTabId, { type: "NIKS_SESSION_ENDED", sessionId: activeSessionId });
  activeSessionId = null;
  activeTabId = null;
  captureState = "idle";
  captureStartedAt = null;
  await chrome.storage.local.set({
    activeSessionId: null,
    captureActive: false,
    captureState: "idle",
    captureStartedAt: null,
  });
  return { ok: true };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) {
    stopTabCaptureSession();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target === "offscreen") return false;

  (async () => {
    const baseUrl = await getBackendUrl();

    if (message.type === "NIKS_HEALTH") {
      const res = await fetch(`${baseUrl}/health`);
      const data = await res.json();
      sendResponse({ ok: res.ok, data });
      return;
    }

    if (message.type === "NIKS_GET_POPUP_STATE") {
      sendResponse({
        ok: true,
        captureState,
        captureStartedAt,
        activeSessionId,
      });
      return;
    }

    if (message.type === "NIKS_START_TAB_CAPTURE") {
      captureState = "starting";
      const res = await startTabCaptureSession(message.tabId, message.includeMic);
      sendResponse(res);
      return;
    }

    if (message.type === "NIKS_PAUSE_TAB_CAPTURE") {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "PAUSE_CAPTURE" });
      captureState = "paused";
      await chrome.storage.local.set({ captureState });
      sendResponse({ ok: true, captureState });
      return;
    }

    if (message.type === "NIKS_RESUME_TAB_CAPTURE") {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "RESUME_CAPTURE" });
      captureState = "capturing";
      await chrome.storage.local.set({ captureState });
      sendResponse({ ok: true, captureState });
      return;
    }

    if (message.type === "NIKS_STOP_TAB_CAPTURE") {
      const res = await stopTabCaptureSession();
      sendResponse(res);
      return;
    }

    if (message.type === "NIKS_OFFSCREEN_CHUNK" || message.type === "NIKS_TRANSCRIBE") {
      const blob = base64ToBlob(message.audioBase64, message.mimeType || "audio/webm");
      const formData = new FormData();
      formData.append("file", blob, message.filename || `live_chunk_${Date.now()}.webm`);
      formData.append("speaker_labels", "true");
      formData.append("language_detection", "true");

      const res = await fetch(`${baseUrl}/api/transcription/transcribe`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Transcription failed (${res.status})`);
      }

      if (message.type === "NIKS_OFFSCREEN_CHUNK" && activeTabId && (data.text || "").trim()) {
        relayToTab(activeTabId, {
          type: "NIKS_SESSION_EVENT",
          event: {
            type: "transcription.final",
            session_id: message.sessionId,
            payload: {
              text: data.text.trim(),
              source_type: message.sourceType || "tab_audio",
              is_final: true,
            },
          },
        });
      }
      sendResponse({ ok: true, data });
      return;
    }

    if (message.type === "NIKS_ASK") {
      const sid = message.sessionId || activeSessionId;
      const endpoint = sid ? `${baseUrl}/api/v1/qa/ask` : `${baseUrl}/api/qa/ask-question`;
      const payload = sid
        ? {
            session_id: sid,
            question: message.question,
            max_context_chunks: message.maxContextChunks || 5,
            include_meeting_context: true,
          }
        : {
            question: message.question,
            max_context_chunks: message.maxContextChunks || 5,
          };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `QA failed (${res.status})`);
      }
      sendResponse({ ok: true, data });
      return;
    }

    if (message.type === "NIKS_SUMMARY_TEXT") {
      const res = await fetch(`${baseUrl}/api/summary/generate-from-text`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript_text: message.transcriptText }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Summary failed (${res.status})`);
      }
      sendResponse({ ok: true, data });
      return;
    }

    if (message.type === "NIKS_LIVEKIT_STATUS" || message.type === "NIKS_CAPTURE_WARNING" || message.type === "NIKS_CAPTURE_ENDED") {
      relayToTab(activeTabId || sender?.tab?.id, message);
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: "Unknown message type" });
  })().catch((err) => {
    sendResponse({ ok: false, error: err.message || String(err) });
  });

  return true;
});
