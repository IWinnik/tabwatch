const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (ch) => (fn) => {
  const h = (e, ...a) => fn(...a);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('tabwatch', {
  platform: process.platform,
  // renderer -> main
  init: () => ipcRenderer.invoke('init'),
  newTab: (o) => ipcRenderer.send('tab:new', o || {}),
  input: (paneId, d, line) => ipcRenderer.send('tab:input', paneId, d, line),
  resize: (paneId, c, r) => ipcRenderer.send('tab:resize', paneId, c, r),
  close: (id) => ipcRenderer.send('tab:close', id),
  activate: (id) => ipcRenderer.send('tab:activate', id),
  rename: (id, t) => ipcRenderer.send('tab:rename', id, t),
  setColor: (id, hex) => ipcRenderer.send('tab:setColor', id, hex || null),
  prompt: (paneId, raw) => ipcRenderer.send('tab:prompt', paneId, raw),
  forget: (id) => ipcRenderer.send('tab:forget', id),
  resumeLast: (id) => ipcRenderer.send('tab:resumeLast', id),
  move: (id, dir) => ipcRenderer.send('tab:move', id, dir),
  moveTo: (id, index) => ipcRenderer.send('tab:move', id, index, true),
  split: (id) => ipcRenderer.send('tab:split', id),
  reopenClosed: (id) => ipcRenderer.send('tab:reopenClosed', id || null),
  listClosed: () => ipcRenderer.invoke('closed:list'),
  restoreAccept: () => ipcRenderer.send('restore:accept'),
  restoreDecline: () => ipcRenderer.send('restore:decline'),
  quit: () => ipcRenderer.send('app:quit'),
  exportSessions: () => ipcRenderer.invoke('sessions:export'),
  openSnapshots: () => ipcRenderer.send('sessions:openFolder'),
  devtools: () => ipcRenderer.send('devtools'),
  clipRead: () => ipcRenderer.invoke('clip:read'),
  clipWrite: (t) => ipcRenderer.send('clip:write', t),
  clipReadSelection: () => ipcRenderer.invoke('clip:readSelection'),
  clipWriteSelection: (t) => ipcRenderer.send('clip:writeSelection', t),
  searchSessions: (q) => ipcRenderer.invoke('sessions:search', String(q || '')),
  openSession: (item) => ipcRenderer.send('sessions:open', item),
  getUsage: () => ipcRenderer.invoke('usage:get'),
  gitDiff: (id) => ipcRenderer.invoke('git:diff', id),
  detectAgents: () => ipcRenderer.invoke('agents:detect'),
  setSettings: (partial) => ipcRenderer.send('settings:set', partial),
  setBadge: (count, png) => ipcRenderer.send('badge:set', count, png || null),
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),
  openExternal: (url) => ipcRenderer.send('shell:openExternal', String(url || '')),
  reloadWindow: () => ipcRenderer.send('window:reload'),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f) || ''; } catch { return ''; } },
  log: (msg) => ipcRenderer.send('log', String(msg).slice(0, 4000)),

  // main -> renderer
  onData: on('pty:data'),
  onAdded: on('tab:added'),
  onUpdated: on('tab:updated'),
  onRemoved: on('tab:removed'),
  onActivated: on('tab:activated'),
  onOrder: on('tabs:order'),
  onPaneAdded: on('pane:added'),
  onPaneRemoved: on('pane:removed'),
  onRestoreChanged: on('restore:changed'),
  onUsage: on('usage:updated'),
  onNotifyClick: on('notify:click'),
  onClosedChanged: on('closed:changed'),
  onNotice: on('notice'),
  onFullscreen: on('window:fullscreen'),
});
