'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, pick) => (callback) => {
  const listener = (_e, payload) => callback(pick(payload));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('niksPet', {
  getState: () => ipcRenderer.invoke('bot:get-state'),
  onState: subscribe('bot:state', (p) => p),
  onLevel: subscribe('bot:level', (p) => p),
  onBubble: subscribe('bot:bubble', (p) => p),
  onAnchor: subscribe('bot:anchor', (p) => p),
  setInteractive: (interactive) => ipcRenderer.send('pet:interactive', Boolean(interactive)),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  copyAnswer: () => ipcRenderer.send('pet:copy'),
  action: (name) => ipcRenderer.send('pet:action', name),
});
