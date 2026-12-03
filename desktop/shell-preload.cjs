'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopAPI', Object.freeze({
  request: message => ipcRenderer.invoke('app:request', message),
  onStatus: callback => ipcRenderer.on('app:status', (_event, text) => callback(text)),
  onState: callback => ipcRenderer.on('app:state', (_event, state) => callback(state)),
  onAlert: callback => ipcRenderer.on('notifications:alert', (_event, alert) => callback(alert))
}));
