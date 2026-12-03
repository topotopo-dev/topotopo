'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame && process.argv.includes('--topotopo-origin=' + location.origin)) {
  contextBridge.exposeInMainWorld('topotopoDesktop', {
    pickFolder: title => ipcRenderer.invoke('topotopo:pick-folder', title),
  });
}
