'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('niksDesktop', {
  isElectron: true,
  setBotState: (state) => ipcRenderer.send('bot:state', { mood: state?.mood }),
  setBotLevel: (level) => ipcRenderer.send('bot:level', level),
  setBotBubble: (bubble) => ipcRenderer.send('bot:bubble', bubble),
  onBotAction: (callback) => {
    const listener = (_e, action) => callback(action);
    ipcRenderer.on('bot:action', listener);
    return () => ipcRenderer.removeListener('bot:action', listener);
  },
});
