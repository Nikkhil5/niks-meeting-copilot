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
const EXPANDED_WIDTH = 340;
const EXPANDED_HEIGHT = 400;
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

// True while the dashboard shows its own robot. The desktop bot then stays
// hidden, so the user never sees two robots at the same time.
let petSuppressed = false;
let dashboardRobotVisible = false;

function getFrontendUrl(query = '') {
  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) {
    return query ? `${devUrl}${query}` : devUrl;
  }
  const prodIndex = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'frontend-build', 'index.html')
    : path.join(__dirname, '..', 'frontend', 'build', 'index.html');
  const fileUrl = `file://${prodIndex}`;
  return query ? `${fileUrl}${query}` : fileUrl;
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

  const [x, y] = petWindow.getPosition();
  const [w, h] = petWindow.getSize();
  const clamped = clampPetPosition(x, y, w, h);
  if (clamped.x !== x || clamped.y !== y) {
    petWindow.setPosition(clamped.x, clamped.y);
  }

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
  if (petWindow && !petWindow.isDestroyed()) {
    ensurePetVisible();
    return petWindow;
  }

  const saved = store.get('petPosition');
  const initial = saved && typeof saved.x === 'number' && typeof saved.y === 'number'
    ? clampPetPosition(saved.x, saved.y)
    : getDefaultPetPosition();

  const options = {
    width: PET_WIDTH,
    height: PET_HEIGHT,
    x: initial.x,
    y: initial.y,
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

// The dashboard is "active" when its window is visible, not minimized and
// focused. While it is active it shows the in-dashboard robot, so the desktop
// bot hides. In every other state the desktop bot floats above all apps.
function syncBotWithDashboard() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    petSuppressed = false;
    if (!allowPetHide) ensurePetVisible();
    return;
  }

  const active = mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused();
  if (!mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('dashboard:active', active);
  }

  const showRobotInDashboard = active && dashboardRobotVisible;
  if (showRobotInDashboard) {
    if (petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) {
      petSuppressed = true;
      petWindow.hide();
      updateTrayMenu();
    } else {
      petSuppressed = true;
    }
    return;
  }

  petSuppressed = false;
  if (!allowPetHide) ensurePetVisible();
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
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(getFrontendUrl(''));

  ['focus', 'blur', 'show', 'hide', 'minimize', 'restore'].forEach((eventName) => {
    mainWindow.on(eventName, () => syncBotWithDashboard());
  });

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
  } else {
    // The dashboard already shows its own robot in this state. Focus the
    // dashboard instead of drawing a second robot on top of it.
    const dashboardShowingRobot =
      dashboardRobotVisible &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized() &&
      mainWindow.isFocused();
    if (dashboardShowingRobot) {
      createOrFocusMainWindow();
      updateTrayMenu();
      return;
    }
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

// The dashboard tells us when its own robot is on screen.
ipcMain.on('dashboard:robot-visible', (_event, visible) => {
  dashboardRobotVisible = Boolean(visible);
  syncBotWithDashboard();
});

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
  const reclampPet = () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const [x, y] = petWindow.getPosition();
    const [w, h] = petWindow.getSize();
    const next = clampPetPosition(x, y, w, h);
    if (next.x !== x || next.y !== y) petWindow.setPosition(next.x, next.y);
  };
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
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // Keep tray + bot alive until the user quits from the tray menu.
  if (isQuitting) {
    app.quit();
  }
});
