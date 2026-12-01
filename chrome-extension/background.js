const DEFAULT_BACKEND_URL = "http://localhost:8000";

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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    const baseUrl = await getBackendUrl();

    if (message.type === "NIKS_HEALTH") {
      const res = await fetch(`${baseUrl}/health`);
      const data = await res.json();
      sendResponse({ ok: res.ok, data });
      return;
    }

    if (message.type === "NIKS_TRANSCRIBE") {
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
      sendResponse({ ok: true, data });
      return;
    }

    if (message.type === "NIKS_ASK") {
      const res = await fetch(`${baseUrl}/api/qa/ask-question`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: message.question,
          max_context_chunks: message.maxContextChunks || 5,
        }),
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

    sendResponse({ ok: false, error: "Unknown message type" });
  })().catch((err) => {
    sendResponse({ ok: false, error: err.message || String(err) });
  });

  return true; // keep message channel open for async response
});
