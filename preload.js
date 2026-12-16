const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desk', {
  klines: q => ipcRenderer.invoke('klines', q),
  check: q => ipcRenderer.invoke('check', q),
  onProgress: fn => ipcRenderer.on('klines:progress', (_e, d) => fn(d)),
  open: url => ipcRenderer.invoke('open', url),
});
