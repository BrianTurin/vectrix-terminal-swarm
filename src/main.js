const { app, BrowserWindow, ipcMain, dialog, Notification, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const pty = require('node-pty');

const HOME = os.homedir();
const STORE = () => path.join(app.getPath('userData'), 'sessions.json');
const CLAUDE_PROJECTS = path.join(HOME, '.claude', 'projects');
// carpeta donde se buscan repos para sugerir (override: VX_REPOS_DIR)
const REPOS_DIR = process.env.VX_REPOS_DIR || path.join(HOME, 'repositories');
const SHELL = process.env.SHELL || '/bin/bash';
const BUFFER_MAX = 2_000_000; // replay si el renderer se recarga

/** id -> { meta, proc } */
const sessions = new Map();
let win;
let taller = null;
let updater = null;

// ---------- persistencia ----------
// sessions.json: { sessions: [...], active }. Cada sesión recuerda si estaba abierta (open)
// para reabrirla sola si la app se cerró o la PC se cayó.
let activeId = null;
let quitting = false;

function loadStore() {
  for (const f of [STORE(), STORE() + '.bak']) {
    try {
      const data = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(data)) return { sessions: data, active: null }; // formato viejo
      if (data && Array.isArray(data.sessions)) return data;
    } catch {}
  }
  return { sessions: [], active: null };
}

function saveStore() {
  const list = [...sessions.values()].map(({ meta }) => ({
    id: meta.id,
    name: meta.name,
    cwd: meta.cwd,
    claudeSessionId: meta.claudeSessionId,
    title: meta.title || '',
    createdAt: meta.createdAt,
    lastActivity: meta.lastActivity,
    open: !!meta.running,
  }));
  // escritura atómica: tmp + fsync + rename, y copia de la versión anterior
  // (un corte de luz en medio de la escritura no puede dejar el archivo roto)
  const file = STORE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify({ sessions: list, active: activeId }, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.copyFileSync(file, `${file}.bak`);
  } catch {}
  fs.renameSync(tmp, file);
}

// ¿Claude ya escribió la conversación a disco? (si no, --resume falla)
function conversationExists(uuid) {
  try {
    return fs
      .readdirSync(CLAUDE_PROJECTS)
      .some((dir) => fs.existsSync(path.join(CLAUDE_PROJECTS, dir, `${uuid}.jsonl`)));
  } catch {
    return false;
  }
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ---------- pty ----------
function spawnClaude(meta, { cols = 120, rows = 34 } = {}) {
  const resume = conversationExists(meta.claudeSessionId);
  const args = resume
    ? `--resume ${q(meta.claudeSessionId)}`
    : `--session-id ${q(meta.claudeSessionId)}`;

  // shell interactivo + login: mismo PATH/nvm que en una terminal normal
  const proc = pty.spawn(SHELL, ['-lic', `exec claude ${args}`], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: fs.existsSync(meta.cwd) ? meta.cwd : HOME,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });

  const entry = sessions.get(meta.id);
  entry.proc = proc;
  meta.running = true;
  meta.exitCode = null;

  entry.buffer = '';
  proc.onData((data) => {
    meta.lastActivity = Date.now();
    entry.buffer += data;
    if (entry.buffer.length > BUFFER_MAX) entry.buffer = entry.buffer.slice(-BUFFER_MAX);
    send('pty:data', meta.id, data);
  });
  proc.onExit(({ exitCode }) => {
    if (entry.proc !== proc) return;
    entry.proc = null;
    meta.running = false;
    meta.exitCode = exitCode;
    send('pty:exit', meta.id, exitCode);
    // al salir de la app las sesiones mueren, pero tienen que quedar marcadas como abiertas
    if (!quitting) saveStore();
  });
  return publicMeta(meta);
}

// rama git (soporta worktrees: .git es archivo "gitdir: …")
function gitBranch(cwd) {
  try {
    let dir = path.join(cwd, '.git');
    if (fs.statSync(dir).isFile()) {
      const m = fs.readFileSync(dir, 'utf8').match(/gitdir:\s*(.+)/);
      dir = path.resolve(cwd, m[1].trim());
    }
    const head = fs.readFileSync(path.join(dir, 'HEAD'), 'utf8').trim();
    return head.startsWith('ref:') ? head.replace(/^ref:\s*refs\/heads\//, '') : head.slice(0, 8);
  } catch {
    return '';
  }
}

const publicMeta = (m) => ({ ...m, branch: gitBranch(m.cwd) });

// ---------- carpetas sugeridas ----------
function listDirs(base) {
  try {
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => path.join(base, d.name));
  } catch {
    return [];
  }
}

function suggestedFolders() {
  const repos = REPOS_DIR;
  const groups = [];
  const vectra = path.join(repos, 'vectra');
  const isRepo = (p) => fs.existsSync(path.join(p, '.git'));
  if (fs.existsSync(vectra)) {
    groups.push({ label: 'vectra', items: [vectra, ...listDirs(vectra).filter(isRepo)] });
  }
  const wt = path.join(repos, 'vectra-wt');
  if (fs.existsSync(wt)) groups.push({ label: 'worktrees', items: listDirs(wt) });
  const others = listDirs(repos).filter((p) => !['vectra', 'vectra-wt'].includes(path.basename(p)));
  if (others.length) groups.push({ label: 'repositories', items: others });
  return groups;
}

// ---------- IPC ----------
ipcMain.handle('sessions:list', () => [...sessions.values()].map(({ meta }) => publicMeta(meta)));

ipcMain.handle('sessions:buffer', (_e, id) => sessions.get(id)?.buffer || '');

ipcMain.handle('sessions:create', (_e, { cwd, name, cols, rows }) => {
  const meta = {
    id: crypto.randomUUID(),
    claudeSessionId: crypto.randomUUID(),
    name: name?.trim() || path.basename(cwd),
    cwd,
    title: '',
    createdAt: Date.now(),
    lastActivity: Date.now(),
    running: false,
  };
  sessions.set(meta.id, { meta, proc: null });
  const out = spawnClaude(meta, { cols, rows });
  saveStore();
  return out;
});

ipcMain.handle('sessions:resume', (_e, id, size) => {
  const entry = sessions.get(id);
  if (!entry || entry.proc) return entry && publicMeta(entry.meta);
  return spawnClaude(entry.meta, size);
});

ipcMain.handle('sessions:stop', (_e, id) => {
  const entry = sessions.get(id);
  entry?.proc?.kill();
});

ipcMain.handle('sessions:remove', (_e, id) => {
  const entry = sessions.get(id);
  if (!entry) return;
  const proc = entry.proc;
  entry.proc = null;
  proc?.kill();
  sessions.delete(id);
  saveStore();
});

ipcMain.handle('sessions:update', (_e, id, patch) => {
  const entry = sessions.get(id);
  if (!entry) return;
  for (const k of ['name', 'title']) if (k in patch) entry.meta[k] = patch[k];
  saveStore();
});

ipcMain.handle('sessions:reorder', (_e, ids) => {
  const reordered = new Map(ids.filter((id) => sessions.has(id)).map((id) => [id, sessions.get(id)]));
  for (const [id, e] of sessions) if (!reordered.has(id)) reordered.set(id, e);
  sessions.clear();
  for (const [id, e] of reordered) sessions.set(id, e);
  saveStore();
});

ipcMain.handle('update:check', () => updater?.check() ?? null);
ipcMain.handle('update:latest', () => updater?.latest() ?? null);
ipcMain.handle('update:apply', () => updater?.apply() ?? { ok: false, error: 'no disponible' });
ipcMain.handle('taller:get', () => taller?.state() || []);
ipcMain.handle('taller:transcript', (_e, id, agentId) => taller?.transcript(id, agentId) || []);

// Traer a la consola una sesión abierta en otra terminal: se cierra allá (SIGTERM, la conversación
// ya está en disco) y se reanuda acá con --resume. Dos procesos sobre la misma conversación la rompen.
ipcMain.handle('taller:adopt', async (_e, id, size) => {
  const p = (taller?.state() || []).find((x) => x.id === id);
  if (!p) return { error: 'La sesión ya no está abierta' };
  for (const { meta } of sessions.values()) if (meta.claudeSessionId === id) return { error: 'Ya está en la consola' };
  const alive = () => {
    try {
      process.kill(p.pid, 0);
      return true;
    } catch (e) {
      return e.code === 'EPERM';
    }
  };
  try {
    process.kill(p.pid, 'SIGTERM');
  } catch (e) {
    if (e.code !== 'ESRCH') return { error: `No se pudo cerrar la sesión de allá (${e.code})` };
  }
  for (let i = 0; i < 60 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive()) return { error: 'La sesión de allá no se cerró; cerrala a mano y probá de nuevo' };
  const meta = {
    id: crypto.randomUUID(),
    claudeSessionId: id,
    name: p.name || path.basename(p.cwd || HOME),
    cwd: p.cwd && fs.existsSync(p.cwd) ? p.cwd : HOME,
    title: p.title || '',
    createdAt: Date.now(),
    lastActivity: Date.now(),
    running: false,
  };
  sessions.set(meta.id, { meta, proc: null });
  const out = spawnClaude(meta, size);
  saveStore();
  return { meta: out };
});
ipcMain.handle('ui:get-active', () => activeId);
ipcMain.on('ui:set-active', (_e, id) => {
  if (activeId === id || !sessions.has(id)) return;
  activeId = id;
  try {
    saveStore();
  } catch {}
});

ipcMain.on('pty:write', (_e, id, data) => sessions.get(id)?.proc?.write(data));
ipcMain.on('pty:resize', (_e, id, cols, rows) => {
  try {
    sessions.get(id)?.proc?.resize(cols, rows);
  } catch {}
});

ipcMain.on('home', (e) => (e.returnValue = HOME));

ipcMain.handle('folders:suggested', () => suggestedFolders());
ipcMain.handle('folders:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    defaultPath: fs.existsSync(REPOS_DIR) ? REPOS_DIR : HOME,
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.on('notify', (_e, id, title, body) => {
  if (win?.isFocused()) return;
  const n = new Notification({ title, body, icon: ICON, silent: false });
  n.on('click', () => {
    if (!win) return;
    win.show();
    win.focus();
    send('session:focus', id);
  });
  n.show();
});

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:maximize', () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win?.close());
// abrir la carpeta de una sesión en el explorador de archivos
ipcMain.on('open-path', (_e, p) => {
  try {
    if (typeof p === 'string' && fs.statSync(p).isDirectory()) shell.openPath(p);
  } catch {}
});

// cerrar una sesión abierta en otra terminal (SIGTERM; la conversación queda guardada)
ipcMain.handle('taller:kill', (_e, id) => {
  const p = (taller?.state() || []).find((x) => x.id === id);
  if (!p) return { error: 'La sesión ya no está abierta' };
  for (const { meta } of sessions.values()) if (meta.claudeSessionId === id) return { error: 'Es de la consola: detenela desde su menú' };
  try {
    process.kill(p.pid, 'SIGTERM');
    return { ok: true };
  } catch (e) {
    return { error: `No se pudo cerrar (${e.code})` };
  }
});

// Imagen pegada en una sesión de Claude Code ([Image #N]): Claude la guarda en
// <tmp>/claude-<uid>/<cwd con no-alfanuméricos como "-">/<id de sesión>/images/N.<ext>.
// Sólo se lee de ahí, con id de sesión y número validados; vuelve como data URL (la CSP no deja cargar file://).
const IMG_EXT = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif' };
ipcMain.handle('claude:image', (_e, sid, cwd, n) => {
  if (typeof sid !== 'string' || !/^[0-9a-f-]{36}$/i.test(sid) || typeof cwd !== 'string' || !Number.isInteger(n) || n < 1 || n > 9999) return null;
  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  const proj = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  for (const tmp of new Set([process.env.CLAUDE_CODE_TMPDIR, os.tmpdir(), '/tmp'].filter(Boolean))) {
    const dir = path.join(tmp, `claude-${uid}`, proj, sid, 'images');
    for (const [ext, mime] of Object.entries(IMG_EXT)) {
      try {
        const f = path.join(dir, `${n}.${ext}`);
        if (fs.statSync(f).size > 25e6) return null;
        return `data:image/${mime};base64,${fs.readFileSync(f).toString('base64')}`;
      } catch {}
    }
  }
  return null;
});

ipcMain.on('open-external', (_e, url) => {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
});

// ---------- ventana ----------
// enviar al renderer solo si la ventana sigue viva (las pty pueden emitir mientras se cierra)
function send(channel, ...args) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(channel, ...args);
}
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 900,
    minHeight: 560,
    frame: false,
    show: false,
    backgroundColor: '#07090d',
    title: 'Vectrix Console',
    icon: fs.existsSync(ICON) ? nativeImage.createFromPath(ICON) : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.removeMenu();
  // arranca maximizada
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  win.webContents.on('did-finish-load', () => send('win:state', win.isMaximized()));
  const intro = !process.env.VX_NO_INTRO && (!process.env.VX_SHOT || process.env.VX_INTRO);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: { intro: intro ? '1' : '0', mute: process.env.VX_INTRO_MUTE ? '1' : '0' },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => {
    win = null;
  });
  win.on('maximize', () => send('win:state', true));
  win.on('unmaximize', () => send('win:state', false));

  // VX_LOG=1 => consola del renderer a stdout (diagnóstico)
  if (process.env.VX_LOG || process.env.VX_SHOT) {
    win.webContents.on('console-message', (e, _lvl, msg) => console.log('[renderer]', e.message ?? msg));
  }
  // VX_SHOT=/ruta.png => captura tras cargar y sale (para pruebas)
  if (process.env.VX_SHOT) {
    win.webContents.on('did-finish-load', () =>
      setTimeout(async () => {
        if (process.env.VX_EVAL) await win.webContents.executeJavaScript(process.env.VX_EVAL).catch(() => {});
        setTimeout(async () => {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(process.env.VX_SHOT, img.toPNG());
          app.quit();
        }, Number(process.env.VX_WAIT || 1500));
      }, 800),
    );
  }
}

app.setName('Vectrix Console');
if (process.env.VX_DATA) app.setPath('userData', process.env.VX_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  const store = loadStore();
  for (const m of store.sessions) {
    sessions.set(m.id, { meta: { ...m, running: false, exitCode: null }, proc: null });
  }
  activeId = sessions.has(store.active) ? store.active : null;
  // guardado periódico (título, última actividad) por si la PC se cae
  setInterval(() => {
    try {
      saveStore();
    } catch {}
  }, 20000);
  createWindow();
  // Taller: presencia y actividad de todas las sesiones de Claude de la PC
  taller = require('./taller')(send);
  // aviso de versión nueva (instalaciones por git clone)
  updater = require('./updater')(send);
});

app.on('before-quit', () => {
  if (quitting) return;
  saveStore();
  quitting = true;
  for (const { proc } of sessions.values()) proc?.kill();
});
app.on('window-all-closed', () => app.quit());
