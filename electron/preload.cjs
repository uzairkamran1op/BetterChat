const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('betterchatDesktop', {
  minimize: () => ipcRenderer.send('bc:minimize'),
  maximize: () => ipcRenderer.send('bc:maximize'),
  close: () => ipcRenderer.send('bc:close'),
  onBeforeQuit: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = () => callback();
    ipcRenderer.on('bc:app-before-quit', handler);
    return () => ipcRenderer.removeListener('bc:app-before-quit', handler);
  },
  signalCleanupDone: () => ipcRenderer.send('bc:app-cleanup-done'),
  updater: {
    getState: () => ipcRenderer.invoke('bc:updater:get-state'),
    checkForUpdates: () => ipcRenderer.invoke('bc:updater:check'),
    performStartupCheck: () => ipcRenderer.invoke('bc:updater:startup-check'),
    downloadUpdate: () => ipcRenderer.invoke('bc:updater:download'),
    cancelDownload: () => ipcRenderer.invoke('bc:updater:cancel-download'),
    quitAndInstall: () => ipcRenderer.invoke('bc:updater:install'),
    setAutoCheck: (enabled) => ipcRenderer.invoke('bc:updater:set-auto-check', Boolean(enabled)),
    openReleasesPage: (url) => ipcRenderer.invoke('bc:updater:open-releases', url),
    onStateChange: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, nextState) => callback(nextState);
      ipcRenderer.on('bc:updater:state', handler);
      return () => ipcRenderer.removeListener('bc:updater:state', handler);
    },
  },
  storage: {
    getStatus: () => ipcRenderer.invoke('bc:s3:get-status'),
    testConnection: (candidate) => ipcRenderer.invoke('bc:s3:test-connection', candidate),
    saveCredentials: (payload) => ipcRenderer.invoke('bc:s3:save-credentials', payload),
    clearCredentials: () => ipcRenderer.invoke('bc:s3:clear-credentials'),
    upload: (payload) => ipcRenderer.invoke('bc:s3:upload', payload),
    cancelUpload: (uploadId) => ipcRenderer.invoke('bc:s3:upload-cancel', uploadId),
    presignDownload: (storageKey) => ipcRenderer.invoke('bc:s3:presign-download', storageKey),
    downloadBytes: (storageKey) => ipcRenderer.invoke('bc:s3:download', storageKey),
    deleteObject: (storageKey) => ipcRenderer.invoke('bc:s3:delete', storageKey),
    onUploadProgress: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, progress) => callback(progress);
      ipcRenderer.on('bc:s3:upload-progress', handler);
      return () => ipcRenderer.removeListener('bc:s3:upload-progress', handler);
    },
  },
});
