const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vx', {
  list: () => ipcRenderer.invoke('sessions:list'),
  buffer: (id) => ipcRenderer.invoke('sessions:buffer', id),
  create: (opts) => ipcRenderer.invoke('sessions:create', opts),
  resume: (id, size) => ipcRenderer.invoke('sessions:resume', id, size),
  stop: (id) => ipcRenderer.invoke('sessions:stop', id),
  remove: (id) => ipcRenderer.invoke('sessions:remove', id),
  update: (id, patch) => ipcRenderer.invoke('sessions:update', id, patch),
  reorder: (ids) => ipcRenderer.invoke('sessions:reorder', ids),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  updateLatest: () => ipcRenderer.invoke('update:latest'),
  updateApply: () => ipcRenderer.invoke('update:apply'),
  tallerState: () => ipcRenderer.invoke('taller:get'),
  transcript: (id, agentId) => ipcRenderer.invoke('taller:transcript', id, agentId),
  adopt: (id, size) => ipcRenderer.invoke('taller:adopt', id, size),
  getActive: () => ipcRenderer.invoke('ui:get-active'),
  setActive: (id) => ipcRenderer.send('ui:set-active', id),
  suggested: () => ipcRenderer.invoke('folders:suggested'),
  pickFolder: () => ipcRenderer.invoke('folders:pick'),
  notify: (id, title, body) => ipcRenderer.send('notify', id, title, body),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  openPath: (p) => ipcRenderer.send('open-path', p),
  claudeImage: (sid, cwd, n) => ipcRenderer.invoke('claude:image', sid, cwd, n),
  killExternal: (id) => ipcRenderer.invoke('taller:kill', id),
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
  },
  home: ipcRenderer.sendSync('home'),
  on: (channel, fn) => {
    const allowed = ['pty:data', 'pty:exit', 'session:focus', 'win:state', 'taller:state', 'taller:ship', 'taller:ship-done', 'update:available', 'update:progress'];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
