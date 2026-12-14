const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('niksDesktop', {
  isElectron: true,
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:set-ignore-mouse', Boolean(ignore)),
  setBotExpanded: (expanded) => ipcRenderer.send('pet:set-expanded', Boolean(expanded)),
  openMainWindow: () => ipcRenderer.send('pet:open-main'),
  movePetBy: (dx, dy) => ipcRenderer.send('pet:move-by', { dx, dy }),
  savePetPosition: () => ipcRenderer.send('pet:save-position'),
  // The dashboard robot is only drawn while the dashboard window is active.
  onDashboardActive: (callback) => {
    const listener = (_event, active) => callback(Boolean(active));
    ipcRenderer.on('dashboard:active', listener);
    return () => ipcRenderer.removeListener('dashboard:active', listener);
  },
  setDashboardRobotVisible: (visible) =>
    ipcRenderer.send('dashboard:robot-visible', Boolean(visible)),
});
