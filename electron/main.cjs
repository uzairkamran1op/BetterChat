const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { BetterChatUpdater } = require('./updater.cjs');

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
ipcMain.handle('bc:updater:install', () => updater?.quitAndInstall());
ipcMain.handle('bc:updater:set-auto-check', (_event, enabled) =>
  updater?.setAutoCheckEnabled(Boolean(enabled)),
);
ipcMain.handle('bc:updater:open-releases', (_event, url) =>
  updater?.openReleasesPage(url),
);

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
