const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('betterchatDesktop', {
  minimize: () => ipcRenderer.send('bc:minimize'),
  maximize: () => ipcRenderer.send('bc:maximize'),
  close: () => ipcRenderer.send('bc:close'),
});
