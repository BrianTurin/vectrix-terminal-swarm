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
function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE(), 'utf8'));
  } catch {
    return [];
  }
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
  }));
  fs.mkdirSync(path.dirname(STORE()), { recursive: true });
  fs.writeFileSync(STORE(), JSON.stringify(list, null, 2));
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
    win?.webContents.send('pty:data', meta.id, data);
  });
  proc.onExit(({ exitCode }) => {
    if (entry.proc !== proc) return;
    entry.proc = null;
    meta.running = false;
    meta.exitCode = exitCode;
    win?.webContents.send('pty:exit', meta.id, exitCode);
    saveStore();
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
    win.show();
    win.focus();
    win.webContents.send('session:focus', id);
  });
  n.show();
});

ipcMain.on('win:minimize', () => win.minimize());
ipcMain.on('win:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win.close());
ipcMain.on('open-external', (_e, url) => {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
});

// ---------- ventana ----------
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 900,
    minHeight: 560,
    frame: false,
    backgroundColor: '#07090d',
    title: 'Vectrix Console',
    icon: fs.existsSync(ICON) ? nativeImage.createFromPath(ICON) : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('maximize', () => win.webContents.send('win:state', true));
  win.on('unmaximize', () => win.webContents.send('win:state', false));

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
  for (const m of loadStore()) {
    sessions.set(m.id, { meta: { ...m, running: false, exitCode: null }, proc: null });
  }
  createWindow();
});

app.on('before-quit', () => {
  saveStore();
  for (const { proc } of sessions.values()) proc?.kill();
});
app.on('window-all-closed', () => app.quit());
