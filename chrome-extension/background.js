const DEFAULT_BACKEND_URL = "http://localhost:8000";
const HUD_PORT_NAME = "niks-hud";

const DEFAULT_HUB_STATE = {
  sessionId: null,
  sessionToken: null,
  activeTabId: null,
  captureState: "idle", // idle | starting | capturing | paused | error
  captureStartedAt: null,
  wsStatus: "disconnected",
  last_seq: 0,
  partialTranscript: "",
  partialSpeaker: "",
  transcripts: [], // [{ id, speaker, text, timestamp, pitchHz }]
  confirmedQuestion: "",
  contextStatus: "idle", // idle | preparing | ready
  answer: null, // { response_id, question, text, status }
  error: "",
};

let hubState = { ...DEFAULT_HUB_STATE };
let eventLog = []; // [{ seq, type, payload }]
const connectedPorts = new Set();

let restorePromise = (async () => {
  try {
    const stored = await chrome.storage.session.get(["niksHubState", "niksEventLog"]);
    if (stored.niksHubState) {
      hubState = { ...DEFAULT_HUB_STATE, ...stored.niksHubState };
    }
    if (Array.isArray(stored.niksEventLog)) {
      eventLog = stored.niksEventLog;
    }
  } catch {}
})();

async function ensureRestored() {
  await restorePromise;
}

async function saveSnapshot() {
  try {
    await chrome.storage.session.set({
      niksHubState: hubState,
      niksEventLog: eventLog.slice(-150),
    });
  } catch {}
}

function broadcastToPorts(message) {
  for (const port of Array.from(connectedPorts)) {
    try {
      port.postMessage(message);
    } catch {
      connectedPorts.delete(port);
    }
  }
}

async function getBackendUrl() {
  try {
    const stored = await chrome.storage.local.get(["backendUrl"]);
    return (stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
  } catch {
    return DEFAULT_BACKEND_URL;
  }
}

async function ensureOffscreenDocument() {
  const existing = await chrome.offscreen.hasDocument();
  if (!existing) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
      justification: "Capture tab audio, stream WebRTC tracks, and keep session WebSocket alive.",
    });
  }
}

function applySessionEvent(ev) {
  if (!ev || !ev.type) return;
  const p = ev.payload || {};
  const seq = typeof ev.seq === "number" ? ev.seq : hubState.last_seq;
  if (seq > hubState.last_seq) {
    hubState.last_seq = seq;
  }
  if (typeof ev.seq === "number") {
    eventLog.push({ seq: ev.seq, type: ev.type, payload: p });
    if (eventLog.length > 200) eventLog = eventLog.slice(-150);
  }

  switch (ev.type) {
    case "transcription.partial":
      hubState.partialTranscript = p.text || "";
      hubState.partialSpeaker = p.speaker_label || (p.source_type === "microphone_audio" ? "You" : "Speaker 1");
      break;
    case "transcription.final":
      hubState.partialTranscript = "";
      hubState.partialSpeaker = "";
      if (p.text) {
        const speaker = p.speaker_label || (p.source_type === "microphone_audio" ? "You" : "Speaker 1");
        hubState.transcripts = [
          ...hubState.transcripts.slice(-99),
          {
            id: p.event_id || p.transcript_id || `${Date.now()}-${hubState.transcripts.length}`,
            speaker,
            text: p.text,
            pitchHz: p.pitch_hz || null,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ];
      }
      break;
    case "question.detected":
      hubState.confirmedQuestion = p.text || "";
      break;
    case "context.preparing":
      hubState.contextStatus = "preparing";
      break;
    case "context.ready":
      hubState.contextStatus = "ready";
      break;
    case "assistant.answer.started":
      hubState.answer = {
        response_id: p.response_id,
        question: p.question || hubState.confirmedQuestion || "",
        text: "",
        status: "streaming",
      };
      break;
    case "assistant.answer.delta":
      if (hubState.answer && hubState.answer.response_id === p.response_id) {
        hubState.answer = {
          ...hubState.answer,
          text: hubState.answer.text + (p.text || ""),
        };
      }
      break;
    case "assistant.answer.completed":
      hubState.contextStatus = "idle";
      hubState.answer = {
        response_id: p.response_id || hubState.answer?.response_id || "done",
        question: p.question || hubState.answer?.question || hubState.confirmedQuestion || "",
        text: p.text || hubState.answer?.text || "",
        status: "completed",
      };
      break;
    case "assistant.answer.cancelled":
      if (hubState.answer) {
        hubState.answer = { ...hubState.answer, status: "cancelled" };
      }
      break;
    case "assistant.error":
      hubState.error = p.text || "Error generating answer";
      if (hubState.answer) {
        hubState.answer = { ...hubState.answer, status: "error", text: hubState.error };
      }
      break;
    case "session.paused":
      hubState.captureState = "paused";
      break;
    case "session.resumed":
      hubState.captureState = "capturing";
      break;
    case "session.disconnected":
      hubState.captureState = "idle";
      break;
    default:
      break;
  }

  broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState, event: ev });
  // Persist durable snapshots on non-delta/non-partial events to avoid storage thrashing
  if (ev.type !== "transcription.partial" && ev.type !== "assistant.answer.delta") {
    saveSnapshot();
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== HUD_PORT_NAME) return;
  connectedPorts.add(port);

  port.onMessage.addListener(async (msg) => {
    await ensureRestored();
    if (!msg || !msg.type) return;

    if (msg.type === "NIKS_SYNC") {
      const clientSeq = typeof msg.last_seq === "number" ? msg.last_seq : 0;
      const replay = eventLog.filter((e) => e.seq > clientSeq);
      port.postMessage({
        type: "NIKS_STATE_SNAPSHOT",
        state: hubState,
        replay,
      });
    }
  });

  port.onDisconnect.addListener(() => {
    connectedPorts.delete(port);
  });
});

async function startTabCaptureSession(tabId, includeMic, pairingCode = null) {
  await ensureRestored();
  const baseUrl = await getBackendUrl();

  let sessionId = null;
  let sessionToken = null;
  if (pairingCode) {
    const pairRes = await fetch(`${baseUrl}/api/v1/sessions/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairing_code: pairingCode }),
    });
    const pairData = await pairRes.json();
    if (!pairRes.ok) throw new Error(pairData.detail || "Invalid or expired pairing code");
    sessionId = pairData.session_id;
    sessionToken = pairData.session_token || null;
  } else {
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
    if (!sessionRes.ok) throw new Error(sessionData.detail || "Failed to create meeting session");
    sessionId = sessionData.session_id;
    sessionToken = sessionData.session_token || null;
  }

  let livekitUrl = "";
  let livekitToken = "";
  try {
    const lkHeaders = { "Content-Type": "application/json" };
    if (sessionToken) lkHeaders.Authorization = `Bearer ${sessionToken}`;
    const lkRes = await fetch(`${baseUrl}/api/v1/livekit/token`, {
      method: "POST",
      headers: lkHeaders,
      body: JSON.stringify({ session_id: sessionId, source_type: "tab_audio" }),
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
    sessionId,
    sessionToken,
    baseUrl,
    streamId,
    includeMic: Boolean(includeMic),
    livekitUrl,
    livekitToken,
  });

  if (!offscreenRes || !offscreenRes.ok) {
    hubState = { ...hubState, captureState: "error", error: offscreenRes?.error || "Offscreen capture failed" };
    await saveSnapshot();
    broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
    throw new Error(hubState.error);
  }

  eventLog = [];
  hubState = {
    ...DEFAULT_HUB_STATE,
    sessionId,
    sessionToken,
    activeTabId: tabId,
    captureState: "capturing",
    captureStartedAt: Date.now(),
    wsStatus: "connected",
  };
  await saveSnapshot();
  broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
  return { ok: true, sessionId, mode: offscreenRes?.mode };
}

async function stopTabCaptureSession() {
  await ensureRestored();
  const baseUrl = await getBackendUrl();
  try {
    const hasDoc = await chrome.offscreen.hasDocument();
    if (hasDoc) {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_CAPTURE" });
    }
  } catch {}

  if (hubState.sessionId) {
    try {
      await fetch(`${baseUrl}/api/v1/sessions/${hubState.sessionId}/end`, { method: "POST" });
    } catch {}
  }

  hubState = {
    ...hubState,
    captureState: "idle",
    captureStartedAt: null,
    wsStatus: "disconnected",
    partialTranscript: "",
    partialSpeaker: "",
  };
  await saveSnapshot();
  broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target === "offscreen") return false;

  (async () => {
    await ensureRestored();
    const baseUrl = await getBackendUrl();

    if (message.type === "NIKS_OFFSCREEN_WS_EVENT") {
      applySessionEvent(message.event);
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "NIKS_OFFSCREEN_WS_STATUS") {
      hubState.wsStatus = message.status || "disconnected";
      broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
      saveSnapshot();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "NIKS_HEALTH") {
      const res = await fetch(`${baseUrl}/health`);
      const data = await res.json();
      sendResponse({ ok: res.ok, data });
      return;
    }

    if (message.type === "NIKS_GET_POPUP_STATE") {
      sendResponse({
        ok: true,
        captureState: hubState.captureState,
        captureStartedAt: hubState.captureStartedAt,
        activeSessionId: hubState.sessionId,
      });
      return;
    }

    if (message.type === "NIKS_START_TAB_CAPTURE") {
      hubState.captureState = "starting";
      const res = await startTabCaptureSession(message.tabId, message.includeMic, message.pairingCode || null);
      sendResponse(res);
      return;
    }

    if (message.type === "NIKS_PAUSE_TAB_CAPTURE") {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "PAUSE_CAPTURE" });
      if (hubState.sessionId) {
        fetch(`${baseUrl}/api/v1/sessions/${hubState.sessionId}/pause`, { method: "POST" }).catch(() => {});
      }
      hubState.captureState = "paused";
      await saveSnapshot();
      broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
      sendResponse({ ok: true, captureState: hubState.captureState });
      return;
    }

    if (message.type === "NIKS_RESUME_TAB_CAPTURE") {
      await chrome.runtime.sendMessage({ target: "offscreen", type: "RESUME_CAPTURE" });
      if (hubState.sessionId) {
        fetch(`${baseUrl}/api/v1/sessions/${hubState.sessionId}/resume`, { method: "POST" }).catch(() => {});
      }
      hubState.captureState = "capturing";
      await saveSnapshot();
      broadcastToPorts({ type: "NIKS_STATE_SNAPSHOT", state: hubState });
      sendResponse({ ok: true, captureState: hubState.captureState });
      return;
    }

    if (message.type === "NIKS_STOP_TAB_CAPTURE") {
      const res = await stopTabCaptureSession();
      sendResponse(res);
      return;
    }

    if (message.type === "NIKS_OPEN_SIDE_PANEL") {
      const targetTabId = sender.tab?.id || hubState.activeTabId;
      if (chrome.sidePanel && targetTabId) {
        await chrome.sidePanel.open({ tabId: targetTabId });
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "NIKS_OFFSCREEN_CHUNK") {
      const audioBlob = (() => {
        const binary = atob(message.audioBase64 || "");
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: message.mimeType || "audio/webm" });
      })();
      const formData = new FormData();
      formData.append("file", audioBlob, `ext_${Date.now()}.webm`);
      formData.append("speaker_labels", "true");
      formData.append("language_detection", "true");
      const trRes = await fetch(`${baseUrl}/api/transcription/transcribe`, { method: "POST", body: formData });
      if (trRes.ok) {
        const trData = await trRes.json();
        if (trData?.text?.trim()) {
          applySessionEvent({
            type: "transcription.final",
            seq: hubState.last_seq + 1,
            payload: { source_type: message.sourceType || "tab_audio", text: trData.text.trim() },
          });
        }
      }
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "NIKS_CAPTURE_ENDED") {
      await stopTabCaptureSession();
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
  })().catch((err) => {
    sendResponse({ ok: false, error: err.message || String(err) });
  });

  return true;
});
