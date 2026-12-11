/**
 * Offscreen Audio Engine:
 * - Captures tab audio via chrome.tabCapture streamId
 * - Preserves tab audio playback to user speakers via AudioContext destination
 * - Optionally captures microphone audio when enabled
 * - Publishes separate tracks (`tab_audio`, `microphone_audio`) to LiveKit WebRTC,
 *   with automatic MediaRecorder WebM chunk fallback when LiveKit is unconfigured.
 */
(() => {
  let audioCtx = null;
  let tabStream = null;
  let micStream = null;
  let livekitClient = null;
  let fallbackRecorder = null;
  let fallbackTimer = null;
  let activeSessionId = null;
  let activeBaseUrl = null;
  let activeSessionToken = null;
  let ws = null;
  let wsReconnectTimer = null;
  let wsAttempt = 0;
  let lastSeq = 0;
  let isStopping = false;
  let isPaused = false;

  function connectSessionWs(baseUrl, sessionId, sessionToken) {
    if (!baseUrl || !sessionId) return;
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    const qsParams = new URLSearchParams();
    if (sessionToken) qsParams.set("token", sessionToken);
    if (lastSeq > 0) qsParams.set("last_seq", String(lastSeq));
    const qs = qsParams.toString() ? `?${qsParams.toString()}` : "";
    const wsUrl = baseUrl.replace(/^http/, "ws") + `/api/v1/sessions/${sessionId}/events${qs}`;
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      wsAttempt = 0;
      chrome.runtime.sendMessage({ type: "NIKS_OFFSCREEN_WS_STATUS", status: "connected", sessionId });
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (typeof msg.seq === "number" && msg.seq > lastSeq) {
          lastSeq = msg.seq;
        }
        chrome.runtime.sendMessage({ type: "NIKS_OFFSCREEN_WS_EVENT", event: msg });
      } catch {}
    };

    ws.onclose = () => {
      ws = null;
      if (isStopping || !activeSessionId) return;
      chrome.runtime.sendMessage({ type: "NIKS_OFFSCREEN_WS_STATUS", status: "reconnecting", sessionId });
      const delay = Math.min(10000, 1000 * Math.pow(2, wsAttempt));
      wsAttempt += 1;
      wsReconnectTimer = setTimeout(() => {
        if (!isStopping && activeSessionId) {
          connectSessionWs(activeBaseUrl, activeSessionId, activeSessionToken);
        }
      }, delay);
    };

    ws.onerror = () => {
      chrome.runtime.sendMessage({ type: "NIKS_OFFSCREEN_WS_STATUS", status: "error", sessionId });
    };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || "");
        resolve(result.split(",")[1] || "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function acquireTabAudio(streamId) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });

    // CRITICAL: Preserve tab audio playback so the user still hears their meeting
    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    source.connect(audioCtx.destination);

    return stream;
  }

  async function acquireMicAudio() {
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }

  function startWebMFallback(stream, sessionId, sourceType) {
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";

    const runCycle = () => {
      if (isStopping || !stream.active) return;
      const chunks = [];
      fallbackRecorder = new MediaRecorder(stream, { mimeType });
      fallbackRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      fallbackRecorder.onstop = async () => {
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size >= 1500) {
          const audioBase64 = await blobToBase64(blob);
          chrome.runtime.sendMessage({
            type: "NIKS_OFFSCREEN_CHUNK",
            sessionId,
            sourceType,
            audioBase64,
            mimeType,
          });
        }
        if (!isStopping && stream.active) runCycle();
      };
      fallbackRecorder.start();
      fallbackTimer = setTimeout(() => {
        if (fallbackRecorder && fallbackRecorder.state === "recording") {
          fallbackRecorder.stop();
        }
      }, 8000);
    };
    runCycle();
  }

  async function startCapture({ sessionId, streamId, includeMic, livekitUrl, livekitToken, baseUrl, sessionToken }) {
    await stopCapture();
    isStopping = false;
    activeSessionId = sessionId;
    activeBaseUrl = baseUrl || "http://localhost:8000";
    activeSessionToken = sessionToken || null;
    lastSeq = 0;
    wsAttempt = 0;

    if (activeSessionId && activeBaseUrl) {
      connectSessionWs(activeBaseUrl, activeSessionId, activeSessionToken);
    }

    tabStream = await acquireTabAudio(streamId);
    const tabTrack = tabStream.getAudioTracks()[0];
    tabTrack.onended = () => {
      chrome.runtime.sendMessage({ type: "NIKS_CAPTURE_ENDED", reason: "tab_track_ended", sessionId });
      stopCapture();
    };

    if (includeMic) {
      try {
        micStream = await acquireMicAudio();
      } catch (err) {
        chrome.runtime.sendMessage({
          type: "NIKS_CAPTURE_WARNING",
          warning: `Microphone unavailable (${err.message}); continuing with tab audio only.`,
        });
      }
    }

    // If LiveKit is configured, publish via WebRTC and surface explicit errors on failure
    if (livekitUrl && livekitToken && globalThis.NiksLiveKitClient) {
      try {
        livekitClient = new globalThis.NiksLiveKitClient();
        await livekitClient.connect(livekitUrl, livekitToken, {
          onDisconnected: () => chrome.runtime.sendMessage({ type: "NIKS_LIVEKIT_STATUS", status: "disconnected", sessionId }),
          onReconnecting: () => chrome.runtime.sendMessage({ type: "NIKS_LIVEKIT_STATUS", status: "reconnecting", sessionId }),
          onReconnected: () => chrome.runtime.sendMessage({ type: "NIKS_LIVEKIT_STATUS", status: "connected", sessionId }),
        });
        await livekitClient.publishMediaStreamTrack(tabTrack, "tab_audio");
        if (micStream && micStream.getAudioTracks()[0]) {
          await livekitClient.publishMediaStreamTrack(micStream.getAudioTracks()[0], "microphone_audio");
        }
        chrome.runtime.sendMessage({ type: "NIKS_LIVEKIT_STATUS", status: "connected", mode: "webrtc", sessionId });
        return { ok: true, mode: "webrtc" };
      } catch (err) {
        chrome.runtime.sendMessage({
          type: "NIKS_LIVEKIT_STATUS",
          status: "error",
          error: err.message || String(err),
          sessionId,
        });
        await stopCapture();
        return { ok: false, error: `LiveKit WebRTC connection failed: ${err.message || err}` };
      }
    }

    // Explicit fallback only when LiveKit is not configured
    startWebMFallback(tabStream, sessionId, "tab_audio");
    chrome.runtime.sendMessage({ type: "NIKS_LIVEKIT_STATUS", status: "fallback_rest", mode: "webm_rest", sessionId });
    return { ok: true, mode: "webm_rest" };
  }

  async function stopCapture() {
    isStopping = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (fallbackRecorder && fallbackRecorder.state === "recording") {
      try {
        fallbackRecorder.stop();
      } catch {}
    }
    fallbackRecorder = null;

    if (livekitClient) {
      await livekitClient.disconnect();
      livekitClient = null;
    }
    if (tabStream) {
      tabStream.getTracks().forEach((t) => t.stop());
      tabStream = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    if (audioCtx) {
      try {
        await audioCtx.close();
      } catch {}
      audioCtx = null;
    }
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }
    activeSessionId = null;
    activeBaseUrl = null;
    activeSessionToken = null;
  }

  async function pauseCapture() {
    isPaused = true;
    if (tabStream) tabStream.getAudioTracks().forEach((t) => { t.enabled = false; });
    if (micStream) micStream.getAudioTracks().forEach((t) => { t.enabled = false; });
    if (fallbackRecorder && fallbackRecorder.state === "recording") {
      try { fallbackRecorder.pause(); } catch {}
    }
    return { ok: true, state: "paused" };
  }

  async function resumeCapture() {
    isPaused = false;
    if (tabStream) tabStream.getAudioTracks().forEach((t) => { t.enabled = true; });
    if (micStream) micStream.getAudioTracks().forEach((t) => { t.enabled = true; });
    if (fallbackRecorder && fallbackRecorder.state === "paused") {
      try { fallbackRecorder.resume(); } catch {}
    }
    return { ok: true, state: "capturing" };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.target !== "offscreen") return false;
    (async () => {
      if (message.type === "START_CAPTURE") {
        isPaused = false;
        const res = await startCapture(message);
        sendResponse(res);
      } else if (message.type === "PAUSE_CAPTURE") {
        sendResponse(await pauseCapture());
      } else if (message.type === "RESUME_CAPTURE") {
        sendResponse(await resumeCapture());
      } else if (message.type === "STOP_CAPTURE") {
        await stopCapture();
        sendResponse({ ok: true });
      }
    })().catch((err) => {
      sendResponse({ ok: false, error: err.message || String(err) });
    });
    return true;
  });
})();
