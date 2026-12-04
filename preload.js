'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('api', {
  version: () => ipcRenderer.invoke('app:version'),
  checkQC: (id) => ipcRenderer.invoke('qc:check', id),
  checkStep: (i, ip) => ipcRenderer.invoke('step:check', i, ip),
  connect: (a) => ipcRenderer.invoke('ssh:connect', a),
  listDirs: (p) => ipcRenderer.invoke('nas:list', p),
  pickFiles: () => ipcRenderer.invoke('pick:files'),
  pickFolder: () => ipcRenderer.invoke('pick:folder'),
  pathOf: (file) => webUtils.getPathForFile(file),
  plan: (a) => ipcRenderer.invoke('transfer:plan', a),
  run: (a) => ipcRenderer.invoke('transfer:run', a),
  verify: (a) => ipcRenderer.invoke('transfer:verify', a),
  stop: () => ipcRenderer.invoke('transfer:stop'),
  onEvent: (cb) => ipcRenderer.on('transfer:event', (_e, t, d) => cb(t, d))
});
