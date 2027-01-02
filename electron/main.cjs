const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BetterChatUpdater } = require('./updater.cjs');
const { registerDesktopS3Handlers } = require('./s3Desktop.cjs');

const SMOKE_OUT_PATH = process.env.BETTERCHAT_WINDOWS_SMOKE_OUT
  ? String(process.env.BETTERCHAT_WINDOWS_SMOKE_OUT).trim()
  : '';
let smokeUserDataDir = '';

if (SMOKE_OUT_PATH) {
  smokeUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'betterchat-smoke-'));
  app.setPath('userData', smokeUserDataDir);
  app.commandLine.appendSwitch('disable-gpu');
}

let mainWindow = null;
let updater = null;

if (process.platform === 'win32') {
  app.setAppUserModelId('com.uzair.betterchat');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'BetterChat',
    icon: path.join(__dirname, '../build/icon.ico'),
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#08080A',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open external links (such as shared file attachments) in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (!updater) {
    updater = new BetterChatUpdater();
  }
  updater.init(mainWindow);

  const devUrl = process.env.BETTERCHAT_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.on('bc:minimize', () => mainWindow?.minimize());
ipcMain.on('bc:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('bc:close', () => mainWindow?.close());

ipcMain.handle('bc:updater:get-state', () => {
  if (!updater) updater = new BetterChatUpdater();
  return updater.getState();
});
ipcMain.handle('bc:updater:check', () => updater?.checkForUpdates());
ipcMain.handle('bc:updater:startup-check', () => updater?.performStartupCheck());
ipcMain.handle('bc:updater:download', () => updater?.downloadUpdate());
ipcMain.handle('bc:updater:cancel-download', () => updater?.cancelDownload());
ipcMain.handle('bc:updater:install', () => updater?.quitAndInstall());
ipcMain.handle('bc:updater:set-auto-check', (_event, enabled) =>
  updater?.setAutoCheckEnabled(Boolean(enabled)),
);
ipcMain.handle('bc:updater:open-releases', (_event, url) =>
  updater?.openReleasesPage(url),
);

registerDesktopS3Handlers(app, ipcMain, safeStorage);

app.whenReady().then(() => {
  if (SMOKE_OUT_PATH) {
    const { runDesktopSmokeCheck } = require('./desktopSmoke.cjs');
    void runDesktopSmokeCheck({
      app,
      BrowserWindow,
      safeStorage,
      smokeOutPath: SMOKE_OUT_PATH,
      smokeUserDataDir,
    });
    return;
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let quitCleanupCompleted = false;
let quitCleanupPending = false;

ipcMain.on('bc:app-cleanup-done', () => {
  if (quitCleanupPending) {
    quitCleanupCompleted = true;
    quitCleanupPending = false;
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (quitCleanupCompleted || SMOKE_OUT_PATH) return;
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;

  if (!quitCleanupPending) {
    event.preventDefault();
    quitCleanupPending = true;
    try {
      mainWindow.webContents.send('bc:app-before-quit');
    } catch {
      quitCleanupCompleted = true;
      quitCleanupPending = false;
      app.quit();
      return;
    }
    setTimeout(() => {
      if (quitCleanupPending) {
        quitCleanupCompleted = true;
        quitCleanupPending = false;
        app.quit();
      }
    }, 1200);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
