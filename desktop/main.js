'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const {
  app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain,
  screen, nativeImage, powerMonitor, clipboard,
} = require('electron');
const Store = require('electron-store');
const {
  WINDOW_SIZE,
  defaultBotPosition,
  clampBotPosition,
  computeWindowBounds,
} = require('./petGeometry');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const isMac = process.platform === 'darwin';
const store = new Store({ name: 'niks-desktop-config' });

const MAIN = { width: 1100, height: 750 };
const PET_LEVEL = 'floating';
const MOODS = new Set(['sleepy', 'idle', 'listening', 'hearing', 'noticed', 'thinking', 'speaking', 'happy', 'error']);
const BUBBLE_KINDS = new Set(['question', 'preparing', 'streaming', 'answer', 'error', 'info']);
const ACTIONS = new Set(['open-dashboard', 'toggle-record']);
const SHORTCUT = 'Control+Alt+N';

const botState = {
  mood: 'idle',
  level: 0.15,
  bubble: null,
  fullText: '',
  anchor: { h: 'right', v: 'bottom' },
};

let petWindow = null;
let mainWindow = null;
let tray = null;
let quitting = false;
let petHiddenByUser = Boolean(store.get('petHidden', false));
let contentProtection = store.get('contentProtection', true) !== false;
let botPos = null;
let drag = null;

function frontendUrl(hash = '') {
  const dev = process.env.ELECTRON_START_URL;
  if (dev) return `${dev}${hash}`;
  const index = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'frontend-build', 'index.html')
    : path.join(__dirname, '..', 'frontend', 'build', 'index.html');
  return `${pathToFileURL(index).href}${hash}`;
}

function trayIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'frontend-build', 'ironman.png')
    : path.join(__dirname, '..', 'frontend', 'public', 'ironman.png');
}

const fromWindow = (win) => (e) => Boolean(win && !win.isDestroyed() && e.sender === win.webContents);
const fromPet = (e) => fromWindow(petWindow)(e);
const fromMain = (e) => fromWindow(mainWindow)(e);

function getWorkAreaForPoint(x, y) {
  try {
    return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea;
  } catch {
    return screen.getPrimaryDisplay().workArea;
  }
}

function applyPetPlacement() {
  if (!petWindow || petWindow.isDestroyed()) return;
  petWindow.setAlwaysOnTop(true, PET_LEVEL);
  petWindow.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  if (isMac) petWindow.setHiddenInMissionControl(true);
  if (typeof petWindow.setContentProtection === 'function') {
    petWindow.setContentProtection(contentProtection);
  }

  const primary = screen.getPrimaryDisplay().workArea;
  const raw = botPos || store.get('petPosition') || defaultBotPosition(primary);
  const workArea = getWorkAreaForPoint(raw.x, raw.y);
  botPos = clampBotPosition(raw.x, raw.y, workArea);
  const bounds = computeWindowBounds(botPos, workArea);
  botState.anchor = bounds.anchor;
  petWindow.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  petWindow.webContents.send('bot:anchor', bounds.anchor);
}

function setPetIgnoreMouse(ignore) {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (ignore) {
    petWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    petWindow.setIgnoreMouseEvents(false);
  }
}

function createPetWindow() {
  const primary = screen.getPrimaryDisplay().workArea;
  const saved = store.get('petPosition');
  const workArea = saved ? getWorkAreaForPoint(saved.x, saved.y) : primary;
  botPos = saved ? clampBotPosition(saved.x, saved.y, workArea) : defaultBotPosition(primary);
  const bounds = computeWindowBounds(botPos, workArea);
  botState.anchor = bounds.anchor;

  petWindow = new BrowserWindow({
    width: WINDOW_SIZE.width,
    height: WINDOW_SIZE.height,
    x: bounds.x,
    y: bounds.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    acceptFirstMouse: true,
    ...(isMac ? { type: 'panel' } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-pet.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  applyPetPlacement();
  setPetIgnoreMouse(true);
  petWindow.loadURL(frontendUrl('#/pet'));

  petWindow.once('ready-to-show', () => {
    if (!petHiddenByUser) petWindow.showInactive();
  });
  petWindow.webContents.on('did-finish-load', () => {
    petWindow.webContents.send('bot:state', { mood: botState.mood });
    petWindow.webContents.send('bot:level', botState.level);
    petWindow.webContents.send('bot:anchor', botState.anchor);
    if (botState.bubble) petWindow.webContents.send('bot:bubble', botState.bubble);
  });
  petWindow.on('closed', () => { petWindow = null; });
}

function setPetHiddenByUser(hidden) {
  petHiddenByUser = hidden;
  store.set('petHidden', hidden);
  if (!petWindow || petWindow.isDestroyed()) {
    if (!hidden) createPetWindow();
  } else if (hidden) {
    petWindow.hide();
  } else {
    applyPetPlacement();
    petWindow.showInactive();
  }
  updateTrayMenu();
}

function createOrFocusMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  mainWindow = new BrowserWindow({
    width: MAIN.width,
    height: MAIN.height,
    minWidth: 820,
    minHeight: 600,
    title: 'NIKS Meeting Copilot',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-dashboard.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.ELECTRON_START_URL;
    const allowed = dev ? url.startsWith(new URL(dev).origin) : url.startsWith('file://');
    if (!allowed) e.preventDefault();
  });

  mainWindow.once('ready-to-show', () => { mainWindow.show(); mainWindow.focus(); });
  mainWindow.loadURL(frontendUrl());

  mainWindow.on('close', (e) => {
    if (!quitting) { e.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show NIKS', click: createOrFocusMainWindow },
    {
      label: petHiddenByUser ? 'Show Pet' : 'Hide Pet',
      click: () => setPetHiddenByUser(!petHiddenByUser),
    },
    {
      label: 'Hide from screen sharing',
      type: 'checkbox',
      checked: contentProtection,
      click: (item) => {
        contentProtection = Boolean(item.checked);
        store.set('contentProtection', contentProtection);
        if (petWindow && !petWindow.isDestroyed() && typeof petWindow.setContentProtection === 'function') {
          petWindow.setContentProtection(contentProtection);
        }
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  let icon = nativeImage.createFromPath(trayIconPath());
  if (!icon.isEmpty()) icon = icon.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('NIKS Meeting Copilot');
  tray.on('click', createOrFocusMainWindow);
  updateTrayMenu();
}

ipcMain.on('bot:state', (e, s) => {
  if (!fromMain(e)) return;
  const mood = MOODS.has(s?.mood) ? s.mood : 'idle';
  if (mood === botState.mood) return;
  botState.mood = mood;
  petWindow?.webContents.send('bot:state', { mood });
});

ipcMain.on('bot:level', (e, level) => {
  if (!fromMain(e)) return;
  const v = Math.max(0, Math.min(1, Number(level) || 0));
  botState.level = v;
  if (petWindow && petWindow.isVisible()) petWindow.webContents.send('bot:level', v);
});

ipcMain.on('bot:bubble', (e, raw) => {
  if (!fromMain(e)) return;
  if (raw === null || raw === undefined) {
    botState.bubble = null;
    botState.fullText = '';
    petWindow?.webContents.send('bot:bubble', null);
    return;
  }
  const kind = BUBBLE_KINDS.has(raw.kind) ? raw.kind : 'info';
  const sanitized = {
    id: String(raw.id || 'b').slice(0, 80),
    kind,
    title: String(raw.title || '').slice(0, 120),
    text: String(raw.text || '').slice(0, 600),
    status: String(raw.status || '').slice(0, 48),
  };
  botState.bubble = sanitized;
  botState.fullText = String(raw.fullText || raw.text || '').slice(0, 4000);
  petWindow?.webContents.send('bot:bubble', sanitized);
});

ipcMain.handle('bot:get-state', (e) => (
  fromPet(e)
    ? { mood: botState.mood, level: botState.level, bubble: botState.bubble, anchor: botState.anchor }
    : null
));

ipcMain.on('pet:interactive', (e, interactive) => {
  if (!fromPet(e) || drag) return;
  setPetIgnoreMouse(!interactive);
});

ipcMain.on('pet:copy', (e) => {
  if (!fromPet(e)) return;
  const text = botState.fullText || botState.bubble?.text || '';
  if (text) clipboard.writeText(text);
});

ipcMain.on('pet:action', (e, action) => {
  if (!fromPet(e) || !ACTIONS.has(action)) return;
  if (action === 'open-dashboard') createOrFocusMainWindow();
  else mainWindow?.webContents.send('bot:action', action);
});

ipcMain.on('pet:drag-start', (e) => {
  if (!fromPet(e) || !petWindow) return;
  if (drag) clearInterval(drag.timer);
  setPetIgnoreMouse(false);
  const c = screen.getCursorScreenPoint();
  const curBot = botPos || defaultBotPosition(screen.getPrimaryDisplay().workArea);
  const grab = { dx: c.x - curBot.x, dy: c.y - curBot.y };
  drag = {
    timer: setInterval(() => {
      if (!petWindow || petWindow.isDestroyed()) return;
      const p = screen.getCursorScreenPoint();
      const rawX = p.x - grab.dx;
      const rawY = p.y - grab.dy;
      const workArea = getWorkAreaForPoint(rawX, rawY);
      botPos = clampBotPosition(rawX, rawY, workArea);
      const bounds = computeWindowBounds(botPos, workArea);
      petWindow.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
      if (bounds.anchor.h !== botState.anchor.h || bounds.anchor.v !== botState.anchor.v) {
        botState.anchor = bounds.anchor;
        petWindow.webContents.send('bot:anchor', bounds.anchor);
      }
    }, 8),
  };
});

ipcMain.on('pet:drag-end', (e) => {
  if (!fromPet(e)) return;
  if (drag) { clearInterval(drag.timer); drag = null; }
  setPetIgnoreMouse(true);
  if (botPos) store.set('petPosition', botPos);
});

app.on('second-instance', createOrFocusMainWindow);

app.whenReady().then(() => {
  createPetWindow();
  createOrFocusMainWindow();
  createTray();

  if (!globalShortcut.register(SHORTCUT, () => setPetHiddenByUser(!petHiddenByUser))) {
    console.warn(`[niks] could not register ${SHORTCUT}`);
  }

  screen.on('display-metrics-changed', applyPetPlacement);
  screen.on('display-added', applyPetPlacement);
  screen.on('display-removed', applyPetPlacement);
  powerMonitor.on('resume', applyPetPlacement);
  powerMonitor.on('unlock-screen', applyPetPlacement);

  app.on('activate', createOrFocusMainWindow);
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {});
