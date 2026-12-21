// Neowake-Fenster: dieselbe Brücke wie auf dem Handy (window.FoxNW.report / result).
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('FoxNW', {
  report: (json) => ipcRenderer.send('nw:report', String(json == null ? '' : json)),
  result: (json) => ipcRenderer.send('nw:result', String(json == null ? '' : json)),
});
