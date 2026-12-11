const dot = document.getElementById("dot");
const backendStatus = document.getElementById("backendStatus");
const captureStatus = document.getElementById("captureStatus");
const durationText = document.getElementById("durationText");
const toggleBot = document.getElementById("toggleBot");
const includeMic = document.getElementById("includeMic");
const primaryBtn = document.getElementById("primaryBtn");
const stopBtn = document.getElementById("stopBtn");
const openWorkspace = document.getElementById("openWorkspace");
const errorBox = document.getElementById("errorBox");

let captureState = "idle";
let captureStartedAt = null;
let activeSessionId = null;
let timerId = null;

function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function renderState() {
  if (captureState === "capturing") {
    captureStatus.textContent = "Capturing";
    primaryBtn.textContent = "Pause";
    stopBtn.style.display = "block";
  } else if (captureState === "paused") {
    captureStatus.textContent = "Paused";
    primaryBtn.textContent = "Resume";
    stopBtn.style.display = "block";
  } else {
    captureStatus.textContent = captureState === "error" ? "Error" : "Idle";
    primaryBtn.textContent = "Start Tab Capture";
    stopBtn.style.display = "none";
    durationText.textContent = "00:00";
  }
}

function startTimerLoop() {
  if (timerId) clearInterval(timerId);
  timerId = setInterval(() => {
    if (captureState === "capturing" && captureStartedAt) {
      durationText.textContent = formatElapsed(Date.now() - captureStartedAt);
    }
  }, 1000);
}

chrome.runtime.sendMessage({ type: "NIKS_HEALTH" }, (res) => {
  if (res && res.ok) {
    dot.classList.add("ok");
    backendStatus.textContent = "Connected";
  } else {
    backendStatus.textContent = "Disconnected";
  }
});

chrome.runtime.sendMessage({ type: "NIKS_GET_POPUP_STATE" }, (res) => {
  if (res && res.ok) {
    captureState = res.captureState || "idle";
    captureStartedAt = res.captureStartedAt || null;
    activeSessionId = res.activeSessionId || null;
    renderState();
    startTimerLoop();
  }
});

chrome.storage.local.get(["niksEnabled", "includeMic"], (res) => {
  toggleBot.checked = res.niksEnabled !== false;
  includeMic.checked = Boolean(res.includeMic);
});

toggleBot.addEventListener("change", () => chrome.storage.local.set({ niksEnabled: toggleBot.checked }));
includeMic.addEventListener("change", () => chrome.storage.local.set({ includeMic: includeMic.checked }));

primaryBtn.addEventListener("click", async () => {
  errorBox.style.display = "none";
  primaryBtn.disabled = true;
  try {
    if (captureState === "idle" || captureState === "error") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) throw new Error("No active tab found");
      const res = await chrome.runtime.sendMessage({
        type: "NIKS_START_TAB_CAPTURE",
        tabId: tab.id,
        includeMic: includeMic.checked,
      });
      if (!res || !res.ok) throw new Error(res?.error || "Failed to start capture");
      captureState = "capturing";
      captureStartedAt = Date.now();
      activeSessionId = res.sessionId || null;
      startTimerLoop();
    } else if (captureState === "capturing") {
      await chrome.runtime.sendMessage({ type: "NIKS_PAUSE_TAB_CAPTURE" });
      captureState = "paused";
    } else if (captureState === "paused") {
      await chrome.runtime.sendMessage({ type: "NIKS_RESUME_TAB_CAPTURE" });
      captureState = "capturing";
    }
    renderState();
  } catch (err) {
    captureState = "error";
    errorBox.textContent = err.message || String(err);
    errorBox.style.display = "block";
    renderState();
  } finally {
    primaryBtn.disabled = false;
  }
});

stopBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "NIKS_STOP_TAB_CAPTURE" });
  captureState = "idle";
  captureStartedAt = null;
  activeSessionId = null;
  renderState();
});

openWorkspace.addEventListener("click", () => {
  const url = activeSessionId
    ? `http://localhost:3000/?session_id=${encodeURIComponent(activeSessionId)}`
    : "http://localhost:3000";
  chrome.tabs.create({ url });
});
