(() => {
  const root = document.getElementById("root");
  if (!root || !globalThis.NiksSharedHUD) return;

  let lastSeq = 0;
  let port = null;

  const hud = globalThis.NiksSharedHUD.mount(root, {
    surface: "sidepanel",
    onPauseResume: (isPaused) => {
      chrome.runtime.sendMessage({
        type: isPaused ? "NIKS_RESUME_TAB_CAPTURE" : "NIKS_PAUSE_TAB_CAPTURE",
      });
    },
    onStop: () => {
      chrome.runtime.sendMessage({ type: "NIKS_STOP_TAB_CAPTURE" });
    },
  });

  function connectPort() {
    port = chrome.runtime.connect({ name: "niks-hud" });
    port.onMessage.addListener((msg) => {
      if (msg.type === "NIKS_STATE_SNAPSHOT" && msg.state) {
        if (typeof msg.state.last_seq === "number") lastSeq = msg.state.last_seq;
        hud.render(msg.state);
      }
    });
    port.onDisconnect.addListener(() => {
      setTimeout(connectPort, 800);
    });
    port.postMessage({ type: "NIKS_SYNC", last_seq: lastSeq });
  }

  connectPort();
})();
