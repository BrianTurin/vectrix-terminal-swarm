const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('vx', {
  list: () => ipcRenderer.invoke('sessions:list'),
  buffer: (id) => ipcRenderer.invoke('sessions:buffer', id),
  create: (opts) => ipcRenderer.invoke('sessions:create', opts),
  resume: (id, size) => ipcRenderer.invoke('sessions:resume', id, size),
  stop: (id) => ipcRenderer.invoke('sessions:stop', id),
  sleep: (id) => ipcRenderer.invoke('sessions:sleep', id),
  remove: (id) => ipcRenderer.invoke('sessions:remove', id),
  update: (id, patch) => ipcRenderer.invoke('sessions:update', id, patch),
  reorder: (ids) => ipcRenderer.invoke('sessions:reorder', ids),
  write: (id, data) => ipcRenderer.send('pty:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  updateLatest: () => ipcRenderer.invoke('update:latest'),
  updateApply: () => ipcRenderer.invoke('update:apply'),
  tablero: () => ipcRenderer.invoke('fabrica:tablero'),
  tableroUltimo: () => ipcRenderer.invoke('fabrica:ultimo'),
  trabajos: () => ipcRenderer.invoke('trabajos:get'),
  agenda: {
    get: () => ipcRenderer.invoke('agenda:get'),
    add: (url) => ipcRenderer.invoke('agenda:add', url),
    remove: (id) => ipcRenderer.invoke('agenda:remove', id),
    refresh: () => ipcRenderer.invoke('agenda:refresh'),
  },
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
  findPaths: (text) => ipcRenderer.invoke('paths:find', text),
  revealPath: (p) => ipcRenderer.send('path:reveal', p),
  claudeImage: (sid, cwd, n) => ipcRenderer.invoke('claude:image', sid, cwd, n),
  killExternal: (id) => ipcRenderer.invoke('taller:kill', id),
  buscar: (q, n) => ipcRenderer.invoke('buscar:start', q, n),
  buscarStop: () => ipcRenderer.invoke('buscar:stop'),
  resumen: () => ipcRenderer.invoke('resumen:get'),
  disco: {
    get: () => ipcRenderer.invoke('disco:get'),
    medir: (n) => ipcRenderer.invoke('disco:medir', n),
    stop: () => ipcRenderer.invoke('disco:stop'),
  },
  celular: {
    get: () => ipcRenderer.invoke('celular:get'),
    set: (on) => ipcRenderer.invoke('celular:set', on),
  },
  history: () => ipcRenderer.invoke('claude:history'),
  // ruta real de un archivo soltado sobre la terminal (File no trae la ruta con el sandbox)
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
  },
  home: ipcRenderer.sendSync('home'),
  on: (channel, fn) => {
    const allowed = ['pty:data', 'pty:exit', 'session:focus', 'sessions:meta', 'win:state', 'taller:state', 'taller:ship', 'taller:ship-done', 'update:available', 'update:progress', 'gpu:gone', 'tablero', 'trabajos', 'agenda', 'agenda:soon', 'agenda:open', 'buscar', 'disco:item'];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
