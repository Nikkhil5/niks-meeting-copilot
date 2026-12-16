const path = require('path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  screen,
  nativeImage,
} = require('electron');
const Store = require('electron-store');

const store = new Store({ name: 'niks-desktop-config' });

// macOS: a fully covered window stops repainting. The bot must keep painting
// while another app is in front, so disable occluded-window backgrounding.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const PET_WIDTH = 100;
const PET_HEIGHT = 110;
const EXPANDED_WIDTH = 352;
const EXPANDED_HEIGHT = 440;
const MAIN_WIDTH = 1100;
const MAIN_HEIGHT = 750;

// The desktop bot is always kept at this always-on-top level. It is never
// lowered, never hidden on blur, and never owned by the dashboard window.
const PET_TOP_LEVEL = 'floating';

let petWindow = null;
let mainWindow = null;
let tray = null;
let isQuitting = false;

// Only a deliberate user action (tray menu / Alt+N) may hide the bot.
// Every other hide attempt is undone, so app switching can never remove it.
let allowPetHide = false;

// True while the dashboard window is active and shows its own robot. The
// desktop bot then stays hidden, so the user never sees two robots at once.
let petSuppressed = false;

function getFrontendUrl() {
  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) return devUrl;
  const prodIndex = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'frontend-build', 'index.html')
    : path.join(__dirname, '..', 'frontend', 'build', 'index.html');
  return `file://${prodIndex}`;
}

function getTrayIconPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar', 'frontend-build', 'ironman.png');
  }
  return path.join(__dirname, '..', 'frontend', 'public', 'ironman.png');
}

function getBotHtmlPath() {
  // bot.html ships at the app root in both dev and packaged builds.
  return path.join(__dirname, 'bot.html');
}

function getDisplayForPoint(x, y) {
  try {
    return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  } catch {
    return screen.getPrimaryDisplay();
  }
}

// The dashboard shows its own robot only while it is on screen and in front.
// When the user switches to another app, the dashboard bot hides and the
// desktop pet floats above everything. So there is always exactly one bot.
function isDashboardActive() {
  return Boolean(
    mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized() &&
      mainWindow.isFocused()
  );
}

function clampWindowIntoView(win) {
  if (!win || win.isDestroyed()) return;
  const [x, y] = win.getPosition();
  const [w, h] = win.getSize();
  const next = clampPetPosition(x, y, w, h);
  if (next.x !== x || next.y !== y) win.setPosition(next.x, next.y);
}

function getDefaultPetPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: workArea.x + workArea.width - PET_WIDTH - 20,
    y: workArea.y + workArea.height - PET_HEIGHT - 20,
  };
}

// Keep the bot fully inside a real work area, so it can never end up on a
// display that is gone, behind the Dock, or off-screen.
function clampPetPosition(x, y, width = PET_WIDTH, height = PET_HEIGHT) {
  const safeX = Number.isFinite(x) ? x : getDefaultPetPosition().x;
  const safeY = Number.isFinite(y) ? y : getDefaultPetPosition().y;
  const { workArea } = getDisplayForPoint(safeX, safeY);
  return {
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - width, Math.round(safeX))),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - height, Math.round(safeY))),
  };
}

// Re-assert every property that keeps the bot above other applications and on
// every Space / full-screen Space. Safe to call at any time.
function applyPetWindowLevels(win = petWindow) {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(true, PET_TOP_LEVEL);
  win.setFullScreenable(false);
  if (process.platform === 'darwin') {
    // Visible over Brave, Safari, Finder, VS Code, Terminal and over
    // full-screen spaces. Panels do not need the process-type transform, so
    // skipTransformProcessType keeps the app a normal foreground app.
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  } else {
    win.setVisibleOnAllWorkspaces(true);
  }
}

// Bring the bot back to the visible desktop without taking focus from the app
// the user is working in.
function ensurePetVisible({ raise = true } = {}) {
  if (isQuitting || allowPetHide || petSuppressed) return;
  if (!petWindow || petWindow.isDestroyed()) {
    createFloatingBotWindow();
    return;
  }
  if (petWindow.isMinimized()) petWindow.restore();
  clampWindowIntoView(petWindow);
  applyPetWindowLevels(petWindow);

  if (!petWindow.isVisible()) {
    petWindow.showInactive();
  }
  if (raise) {
    try {
      petWindow.moveTop();
    } catch {
      // moveTop is optional; alwaysOnTop already keeps it above normal windows.
    }
  }
}

function createFloatingBotWindow() {
  if (petWindow && !petWindow.isDestroyed()) return petWindow;

  const saved = store.get('petPosition');
  const initial = saved && typeof saved.x === 'number' && typeof saved.y === 'number'
    ? clampPetPosition(saved.x, saved.y)
    : getDefaultPetPosition();

  const options = {
    width: PET_WIDTH,
    height: PET_HEIGHT,
    x: initial.x,
    y: initial.y,
    show: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: true,
    hasShadow: false,
    show: false,
    acceptFirstMouse: true,
    // Independent top-level window. It has no parent and no owner, so it is
    // not tied to the dashboard lifecycle.
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  };

  // A macOS panel is a non-activating top-level window: it floats above the
  // active application and does not disappear when NIKS is deactivated.
  if (process.platform === 'darwin') {
    options.type = 'panel';
  }

  // Independent top-level window: no parent, so the dashboard can never
  // hide, minimize or close it.
  petWindow = new BrowserWindow(options);
  applyPetWindowLevels(petWindow);

  petWindow.loadFile(getBotHtmlPath());

  petWindow.once('ready-to-show', () => {
    applyPetWindowLevels(petWindow);
    if (!allowPetHide && !petSuppressed) ensurePetVisible();
  });

  // Keep the bot on every Space, also when the user switches desktop.
  petWindow.on('show', () => applyPetWindowLevels(petWindow));

  // Never hide the bot because focus moved to another application.
  petWindow.on('blur', () => {
    if (!allowPetHide) applyPetWindowLevels(petWindow);
  });

  // Undo any hide that was not requested by the user or by the dashboard.
  petWindow.on('hide', () => {
    if (allowPetHide || petSuppressed || isQuitting) return;
    setImmediate(() => ensurePetVisible());
  });

  petWindow.on('minimize', () => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.restore();
  });

  petWindow.on('closed', () => {
    petWindow = null;
  });

  return petWindow;
}

// The dashboard shows its own robot only while it is active, so the desktop
// bot hides then. In every other state the desktop bot floats above all apps.
// The main process is the single source of truth: it hides the desktop pet
// before the dashboard shows its bot, and removes the dashboard bot before the
// desktop pet appears. The two bots can never be visible at the same time.
let lastDashboardActive = null;
let botSyncTimer = null;

function sendDashboardState(active) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('dashboard:active', active);
  }
}

function syncBotWithDashboard() {
  const active = isDashboardActive();
  lastDashboardActive = active;
  if (botSyncTimer) {
    clearTimeout(botSyncTimer);
    botSyncTimer = null;
  }

  const petVisible = Boolean(petWindow && !petWindow.isDestroyed() && petWindow.isVisible());
  petSuppressed = active;

  if (petSuppressed) {
    // Hide the desktop pet first. Only after the pet window is gone from the
    // screen does the dashboard get the signal to draw its own bot, so the two
    // bots are never visible in the same frame.
    if (petVisible) {
      petWindow.hide();
      updateTrayMenu();
    }
    const notify = () => {
      botSyncTimer = null;
      if (petSuppressed) sendDashboardState(true);
    };
    // Give the window server one frame to remove the pet before the dashboard
    // bot is drawn.
    botSyncTimer = setTimeout(notify, 16);
    return;
  }

  // Tell the dashboard to remove its bot first, then let the pet appear.
  sendDashboardState(false);
  if (allowPetHide) return;
  const showPet = () => {
    botSyncTimer = null;
    if (!petSuppressed && !allowPetHide && !isQuitting) ensurePetVisible();
  };
  // The dashboard hides its bot right away; 40ms covers the IPC round trip so
  // the pet never appears next to the dashboard bot.
  botSyncTimer = setTimeout(showPet, 40);
}

function createOrFocusMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  mainWindow = new BrowserWindow({
    width: MAIN_WIDTH,
    height: MAIN_HEIGHT,
    minWidth: 820,
    minHeight: 600,
    title: 'NIKS Meeting Copilot',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Show the dashboard only once it is ready, so the desktop pet does not
  // flash next to the dashboard bot during startup.
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
    syncBotWithDashboard();
  });

  mainWindow.loadURL(getFrontendUrl());

  ['focus', 'blur', 'show', 'hide', 'minimize', 'restore', 'enter-full-screen', 'leave-full-screen'].forEach((eventName) => {
    mainWindow.on(eventName, () => syncBotWithDashboard());
  });
  // Keep the desktop pet hidden while the dashboard window exists, even when a
  // page reload or a missed focus event leaves the state stale.
  syncBotWithDashboard();

  mainWindow.webContents.on('did-finish-load', () => syncBotWithDashboard());

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
    // The dashboard is gone, so the desktop bot must float again.
    petSuppressed = false;
    if (!isQuitting && !allowPetHide) ensurePetVisible();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    petSuppressed = false;
    if (!isQuitting && !allowPetHide) ensurePetVisible();
  });
}

function togglePetVisibility() {
  if (!petWindow || petWindow.isDestroyed()) {
    allowPetHide = false;
    createFloatingBotWindow();
    updateTrayMenu();
    return;
  }
  if (petWindow.isVisible()) {
    allowPetHide = true;
    petWindow.hide();
  } else if (isDashboardActive()) {
    // The dashboard already shows its robot here; focus it instead of drawing
    // a second robot on top of it.
    createOrFocusMainWindow();
  } else {
    allowPetHide = false;
    petSuppressed = false;
    ensurePetVisible();
  }
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const petVisible = petWindow && !petWindow.isDestroyed() && petWindow.isVisible();
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show NIKS',
      click: () => createOrFocusMainWindow(),
    },
    {
      label: petVisible ? 'Hide Pet' : 'Show Pet',
      click: () => togglePetVisibility(),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  let icon = nativeImage.createFromPath(getTrayIconPath());
  if (!icon.isEmpty()) {
    icon = icon.resize({ width: 18, height: 18 });
  }
  tray = new Tray(icon);
  tray.setToolTip('NIKS Meeting Copilot');
  tray.on('click', () => createOrFocusMainWindow());
  updateTrayMenu();
}

// IPC handlers
ipcMain.on('pet:set-ignore-mouse', (_event, ignore) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (ignore) {
    petWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    petWindow.setIgnoreMouseEvents(false);
  }
});

ipcMain.on('pet:set-expanded', (_event, expanded) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const [curX, curY] = petWindow.getPosition();
  const [curW, curH] = petWindow.getSize();
  const rightEdge = curX + curW;
  const bottomEdge = curY + curH;
  const targetW = expanded ? EXPANDED_WIDTH : PET_WIDTH;
  const targetH = expanded ? EXPANDED_HEIGHT : PET_HEIGHT;
  const next = clampPetPosition(rightEdge - targetW, bottomEdge - targetH, targetW, targetH);
  petWindow.setBounds({ x: next.x, y: next.y, width: targetW, height: targetH });
  applyPetWindowLevels(petWindow);
});

ipcMain.on('pet:open-main', () => {
  createOrFocusMainWindow();
});

// The dashboard asks for the current state when it mounts, because the focus
// event has already fired by then.
ipcMain.handle('dashboard:state', () => isDashboardActive());

ipcMain.on('pet:move-by', (_event, { dx, dy }) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const [curX, curY] = petWindow.getPosition();
  const [curW, curH] = petWindow.getSize();
  const next = clampPetPosition(curX + (dx || 0), curY + (dy || 0), curW, curH);
  petWindow.setPosition(next.x, next.y);
});

ipcMain.on('pet:save-position', () => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const [x, y] = petWindow.getPosition();
  store.set('petPosition', { x, y });
});

app.whenReady().then(() => {
  createFloatingBotWindow();
  createOrFocusMainWindow();
  createTray();

  globalShortcut.register('Alt+N', () => {
    togglePetVisibility();
  });

  // Display changes (unplug, resolution change, Dock move) must not push the
  // bot off-screen.
  const reclampPet = () => clampWindowIntoView(petWindow);
  screen.on('display-metrics-changed', reclampPet);
  screen.on('display-removed', reclampPet);
  screen.on('display-added', reclampPet);

  // Another app coming to the front must not change the bot's window level.
  app.on('browser-window-focus', () => {
    if (!allowPetHide) applyPetWindowLevels(petWindow);
  });

  app.on('activate', () => {
    createOrFocusMainWindow();
    syncBotWithDashboard();
  });

  // Focus/blur events can be missed when macOS activates the app through the
  // Dock or a Space switch. A light poll keeps the pet and the dashboard in
  // sync even when no event fires.
  setInterval(() => {
    if (isDashboardActive() !== lastDashboardActive) syncBotWithDashboard();
  }, 150);
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

// Subscribing to this event stops Electron's default quit when the last window
// closes. The tray and the desktop bot keep the app alive until the user picks
// Quit from the tray menu.
app.on('window-all-closed', () => {});
