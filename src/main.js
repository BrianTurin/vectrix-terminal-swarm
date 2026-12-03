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

// ---------- palabras del túnel de la intro ----------
// Clientes/concesionarios e hitos propios van en un archivo local (no se versiona):
//   ~/.config/vectrix-console/intro.json  →  { "clientes": [], "hitos": [], "marcas": [] }
const INTRO_CFG = process.env.VX_INTRO_WORDS || path.join(HOME, '.config', 'vectrix-console', 'intro.json');
const MARCAS = [
  'Toyota', 'Volkswagen', 'Ford', 'Chevrolet', 'Fiat', 'Renault', 'Peugeot', 'Citroën', 'Jeep', 'RAM',
  'Nissan', 'Honda', 'Hyundai', 'Kia', 'BYD', 'Mercedes-Benz', 'BMW', 'Audi', 'Chery', 'Haval',
  'Mitsubishi', 'Suzuki', 'DS', 'Iveco', 'Volvo', 'Subaru', 'Mazda', 'Dodge', 'Porsche', 'Land Rover',
  'Jaguar', 'Mini', 'Alfa Romeo', 'Lexus', 'Geely', 'JAC', 'GWM', 'Tesla',
];
// logos: ~/.config/vectrix-console/logos/<nombre>.(png|svg|webp|jpg), matcheados por nombre
// (o explícitos: { "nombre": "X", "logo": "/ruta/logo.png" })
const LOGOS_DIR = path.join(path.dirname(INTRO_CFG), 'logos');
const slug = (x) =>
  String(x)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const MIME = { '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
function logoIndex() {
  const idx = new Map();
  try {
    for (const f of fs.readdirSync(LOGOS_DIR)) {
      const ext = path.extname(f).toLowerCase();
      if (MIME[ext]) idx.set(slug(path.basename(f, ext)), path.join(LOGOS_DIR, f));
    }
  } catch {}
  return idx;
}
function dataUrl(file) {
  try {
    const ext = path.extname(file).toLowerCase();
    if (!MIME[ext] || fs.statSync(file).size > 400 * 1024) return null;
    return `data:${MIME[ext]};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch {
    return null;
  }
}

function introWords() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(INTRO_CFG, 'utf8'));
  } catch {}
  const logos = logoIndex();
  // cada entrada: "Nombre" o { nombre, logo } → { text, logo? }
  const arr = (v) =>
    (Array.isArray(v) ? v : [])
      .map((x) => (typeof x === 'string' ? { nombre: x } : x))
      .filter((x) => x && typeof x.nombre === 'string' && x.nombre.trim())
      .map((x) => {
        const file = x.logo ? path.resolve(path.dirname(INTRO_CFG), x.logo) : logos.get(slug(x.nombre));
        return { text: x.nombre.trim(), logo: file ? dataUrl(file) : null };
      });
  let hitos = arr(cfg.hitos).map((h) => h.text);
  // sin hitos propios: se toman las novedades del producto (frontend-admin) si el repo está
  const nov = path.join(REPOS_DIR, 'vectra', 'frontend-admin', 'apps', 'web', 'src', 'entities', 'novedad', 'model', 'novedades.json');
  if (!hitos.length) {
    try {
      hitos = JSON.parse(fs.readFileSync(nov, 'utf8'))
        .filter((n) => n.tipo === 'feature')
        .map((n) => n.titulo?.es)
        .filter(Boolean);
    } catch {}
  }
  return {
    clientes: arr(cfg.clientes),
    hitos,
    marcas: arr(cfg.marcas?.length ? cfg.marcas : MARCAS),
    firma: typeof cfg.firma === 'string' ? cfg.firma : 'ARTEKIUM',
  };
}
ipcMain.on('intro:words', (e) => (e.returnValue = introWords()));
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
});

app.on('before-quit', () => {
  if (quitting) return;
  saveStore();
  quitting = true;
  for (const { proc } of sessions.values()) proc?.kill();
});
app.on('window-all-closed', () => app.quit());
