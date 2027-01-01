const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('betterchatDesktop', {
  minimize: () => ipcRenderer.send('bc:minimize'),
  maximize: () => ipcRenderer.send('bc:maximize'),
  close: () => ipcRenderer.send('bc:close'),
  updater: {
    getState: () => ipcRenderer.invoke('bc:updater:get-state'),
    checkForUpdates: () => ipcRenderer.invoke('bc:updater:check'),
    performStartupCheck: () => ipcRenderer.invoke('bc:updater:startup-check'),
    downloadUpdate: () => ipcRenderer.invoke('bc:updater:download'),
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
});
