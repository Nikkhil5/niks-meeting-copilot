const dot = document.getElementById("dot");
const backendStatus = document.getElementById("backendStatus");
const toggleBot = document.getElementById("toggleBot");
const openDashboard = document.getElementById("openDashboard");

chrome.runtime.sendMessage({ type: "NIKS_HEALTH" }, (res) => {
  if (res && res.ok) {
    dot.classList.add("ok");
    backendStatus.textContent = "Backend online (localhost:8000)";
  } else {
    backendStatus.textContent = "Backend offline — start uvicorn";
  }
});

chrome.storage.local.get(["niksEnabled"], (res) => {
  toggleBot.checked = res.niksEnabled !== false;
});

toggleBot.addEventListener("change", () => {
  chrome.storage.local.set({ niksEnabled: toggleBot.checked });
});

openDashboard.addEventListener("click", () => {
  chrome.tabs.create({ url: "http://localhost:3000" });
});
