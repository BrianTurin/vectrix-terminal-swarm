const { app, BrowserWindow, ipcMain, dialog, Notification, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { connect } = require('./sosten');
const { hasChildren, trabajos } = require('./procesos');

const HOME = os.homedir();
const STORE = () => path.join(app.getPath('userData'), 'sessions.json');
const CLAUDE_PROJECTS = path.join(HOME, '.claude', 'projects');
// carpeta donde se buscan repos para sugerir (override: VX_REPOS_DIR)
const REPOS_DIR = process.env.VX_REPOS_DIR || path.join(HOME, 'repositories');
const SHELL = process.env.SHELL || '/bin/bash';
// comando que se lanza en cada sesión (override: VX_CLAUDE_CMD, p. ej. un wrapper o un binario de prueba)
const CLAUDE_CMD = process.env.VX_CLAUDE_CMD || 'claude';
const BUFFER_MAX = 2_000_000; // replay si el renderer se recarga
const OUT_BATCH_MS = 4; // la salida de la pty se agrupa antes de mandarla al renderer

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
let dirty = false; // hay algo sin guardar (título, actividad, orden…)
let saveTimer = null;

const almacen = require('./almacen');
const loadStore = () => almacen.load(STORE());
function saveStore() {
  almacen.save(STORE(), [...sessions.values()].map(({ meta }) => meta), activeId);
  dirty = false;
  clearTimeout(saveTimer);
  saveTimer = null;
}

// Guardado diferido: varios cambios seguidos (renombrar, reordenar, cambiar de sesión) hacen una sola
// escritura con fsync en vez de una por cambio, y nunca traban el proceso principal en el momento.
function scheduleSave(ms = 400) {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveStore();
    } catch {}
  }, ms);
}

// ¿Claude ya escribió la conversación a disco? (si no, --resume falla)
function conversationExists(uuid, cwd) {
  // lo normal: la carpeta del proyecto es el cwd con los no-alfanuméricos como "-"
  if (cwd && fs.existsSync(path.join(CLAUDE_PROJECTS, String(cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${uuid}.jsonl`))) return true;
  try {
    return fs
      .readdirSync(CLAUDE_PROJECTS)
      .some((dir) => fs.existsSync(path.join(CLAUDE_PROJECTS, dir, `${uuid}.jsonl`)));
  } catch {
    return false;
  }
}

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ---------- pty (en un sostenedor aparte: ver holder.js) ----------
// Cada sesión corre dentro de un proceso propio que no depende de la consola: cerrar o reiniciar la
// consola (por ejemplo, si la pantalla se rompe) no corta lo que Claude está haciendo. Al volver, la
// consola se reengancha al socket de cada sesión viva.
const SOCK_DIR = path.join(
  process.env.XDG_RUNTIME_DIR || os.tmpdir(),
  `vectrix-console-${process.getuid?.() ?? 0}`,
  crypto.createHash('sha1').update(app.getPath('userData')).digest('hex').slice(0, 10),
);
const sockPath = (id) => path.join(SOCK_DIR, `${id}.sock`);

const connectHolder = (id, timeoutMs) => connect(sockPath(id), timeoutMs);

function startHolder(meta, cols, rows) {
  const resume = conversationExists(meta.claudeSessionId, meta.cwd);
  const args = resume ? `--resume ${q(meta.claudeSessionId)}` : `--session-id ${q(meta.claudeSessionId)}`;
  fs.mkdirSync(SOCK_DIR, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, [path.join(__dirname, 'holder.js')], {
    detached: true, // su propio grupo de procesos: cerrar la consola no lo arrastra
    stdio: 'ignore',
    cwd: HOME,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      VX_HOLDER: JSON.stringify({
        sock: sockPath(meta.id),
        // shell interactivo + login: mismo PATH/nvm que en una terminal normal
        shell: SHELL,
        args: ['-lic', `exec ${CLAUDE_CMD} ${args}`],
        cwd: fs.existsSync(meta.cwd) ? meta.cwd : HOME,
        cols,
        rows,
      }),
    },
  });
  child.unref();
}

// engancharse a la sesión viva o, si no hay, arrancarla
async function attachOrStart(meta, { cols = 120, rows = 34 } = {}) {
  let got = await connectHolder(meta.id, 600);
  if (!got) {
    startHolder(meta, cols, rows);
    for (let i = 0; i < 50 && !got; i++) {
      await new Promise((r) => setTimeout(r, 100));
      if (fs.existsSync(sockPath(meta.id))) got = await connectHolder(meta.id);
    }
  }
  if (!got) return { error: 'No se pudo abrir la sesión' };
  wireProc(meta, got.proc, got.buf);
  return publicMeta(meta);
}

function wireProc(meta, proc, buf) {
  const entry = sessions.get(meta.id);
  entry.proc = proc;
  meta.running = true;
  meta.open = true;
  meta.exitCode = null;

  // Copia de la salida para el replay (por si el renderer se recarga): trozos sueltos que se recortan
  // de a tandas. Concatenar y cortar un string de 2 MB en cada trozo que llegaba era lo más caro del proceso.
  // Arranca con lo que guardó el sostenedor (lo que pasó mientras la consola estaba cerrada).
  entry.chunks = buf ? [buf] : [];
  entry.size = buf ? buf.length : 0;
  entry.out = [];
  clearTimeout(entry.flush);
  entry.flush = null;
  const flush = () => {
    clearTimeout(entry.flush);
    entry.flush = null;
    if (!entry.out.length) return;
    const data = entry.out.length === 1 ? entry.out[0] : entry.out.join('');
    entry.out = [];
    send('pty:data', meta.id, data);
  };
  proc.onData((data) => {
    if (entry.proc !== proc) return;
    meta.lastActivity = Date.now();
    dirty = true;
    entry.chunks.push(data);
    entry.size += data.length;
    if (entry.size > BUFFER_MAX * 1.5) {
      const all = entry.chunks.join('').slice(-BUFFER_MAX);
      entry.chunks = [all];
      entry.size = all.length;
    }
    // un solo mensaje al renderer por tanda: cuando Claude escribe mucho llegan cientos de trozos por segundo
    entry.out.push(data);
    if (!entry.flush) entry.flush = setTimeout(flush, OUT_BATCH_MS);
  });
  proc.onExit(({ exitCode }) => {
    if (entry.proc !== proc) return;
    flush();
    entry.proc = null;
    meta.running = false;
    meta.exitCode = exitCode;
    send('pty:exit', meta.id, exitCode);
    // al salir de la app las sesiones mueren, pero tienen que quedar marcadas como abiertas
    if (!quitting) {
      // en pausa: se cerró para liberar memoria, pero sigue contando como abierta y vuelve sola al entrar
      meta.open = !!entry.sleeping;
      entry.sleeping = false;
      scheduleSave();
    }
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

const publicMeta = (m) => {
  m.branch = gitBranch(m.cwd);
  return { ...m };
};
// la rama cambia mientras la sesión trabaja (checkout, worktree): se revisa cada tanto y se avisa si cambió
function refreshBranches() {
  for (const { meta } of sessions.values()) {
    if (!meta.running) continue;
    const b = gitBranch(meta.cwd);
    if (b !== meta.branch) {
      meta.branch = b;
      send('sessions:meta', meta.id, { branch: b });
    }
  }
}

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

ipcMain.handle('sessions:buffer', (_e, id) => sessions.get(id)?.chunks?.join('') || '');

// Conversaciones guardadas de Claude Code (todas las carpetas), las más recientes primero: para volver
// a abrir una que ya no está en la lista. Sólo se lee la cola de cada archivo (título y carpeta).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
async function readSlice(file, start, len) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, start);
    return buf.toString('utf8', 0, bytesRead);
  } finally {
    await fh.close();
  }
}
ipcMain.handle('claude:history', async () => {
  const files = [];
  let dirs = [];
  try {
    dirs = await fs.promises.readdir(CLAUDE_PROJECTS);
  } catch {
    return [];
  }
  for (const d of dirs) {
    let names = [];
    try {
      names = await fs.promises.readdir(path.join(CLAUDE_PROJECTS, d));
    } catch {
      continue;
    }
    await Promise.all(
      names
        .filter((n) => n.endsWith('.jsonl') && UUID.test(n.slice(0, -6)))
        .map(async (n) => {
          try {
            const file = path.join(CLAUDE_PROJECTS, d, n);
            const st = await fs.promises.stat(file);
            if (st.size > 600) files.push({ file, id: n.slice(0, -6), mtime: st.mtimeMs, size: st.size });
          } catch {}
        }),
    );
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const out = [];
  for (const f of files.slice(0, 80)) {
    try {
      const len = Math.min(f.size, 256 * 1024);
      const tail = await readSlice(f.file, f.size - len, len);
      let title = '';
      let ai = '';
      const lines = tail.split('\n');
      for (let i = lines.length - 1; i >= 0 && !title; i--) {
        const l = lines[i];
        try {
          if (l.includes('"custom-title"')) title = JSON.parse(l).customTitle || '';
          else if (!ai && l.includes('"ai-title"')) ai = JSON.parse(l).aiTitle || '';
        } catch {}
      }
      title ||= ai;
      let cwd = '';
      const at = tail.lastIndexOf('"cwd":"');
      if (at >= 0) {
        const end = tail.indexOf('"', at + 7);
        try {
          cwd = JSON.parse(tail.slice(at + 6, end + 1));
        } catch {}
      }
      if (!title) {
        // sin título: el primer mensaje que escribiste
        const head = await readSlice(f.file, 0, Math.min(f.size, 48 * 1024));
        for (const l of head.split('\n')) {
          if (!l.includes('"type":"user"')) continue;
          try {
            const c = JSON.parse(l).message?.content;
            const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : '';
            if (t.trim() && !t.trim().startsWith('<')) {
              title = t.trim().replace(/\s+/g, ' ').slice(0, 80);
              break;
            }
          } catch {}
        }
      }
      if (cwd) out.push({ id: f.id, cwd, title: title.slice(0, 80), mtime: f.mtime, size: f.size });
    } catch {}
  }
  return out;
});

ipcMain.handle('sessions:create', async (_e, { cwd, name, cols, rows, resumeId, title }) => {
  // sin esto la sesión arrancaba callada en HOME y quedaba anotada con una carpeta que no existe
  try {
    if (typeof cwd !== 'string' || !fs.statSync(cwd).isDirectory()) throw new Error('no es carpeta');
  } catch {
    return { error: `La carpeta no existe: ${cwd}` };
  }
  // abrir una conversación guardada (historial): tiene que existir y no estar ya en la lista
  if (resumeId != null) {
    if (typeof resumeId !== 'string' || !UUID.test(resumeId) || !conversationExists(resumeId, cwd)) return { error: 'No encontré esa conversación' };
    if ([...sessions.values()].some((e) => e.meta.claudeSessionId === resumeId)) return { error: 'Esa conversación ya está en la lista' };
  }
  const meta = {
    id: crypto.randomUUID(),
    claudeSessionId: resumeId || crypto.randomUUID(),
    name: name?.trim() || path.basename(cwd),
    cwd,
    title: typeof title === 'string' ? title.slice(0, 300) : '',
    createdAt: Date.now(),
    lastActivity: Date.now(),
    running: false,
  };
  sessions.set(meta.id, { meta, proc: null });
  const out = await attachOrStart(meta, { cols, rows });
  if (out.error) {
    sessions.delete(meta.id);
    return out;
  }
  scheduleSave();
  return out;
});

ipcMain.handle('sessions:resume', (_e, id, size) => {
  const entry = sessions.get(id);
  if (!entry || entry.proc) return entry && publicMeta(entry.meta);
  return attachOrStart(entry.meta, size);
});

ipcMain.handle('sessions:stop', (_e, id) => {
  const entry = sessions.get(id);
  entry?.proc?.kill();
});

// Pausar: cierra Claude para liberar su memoria (la conversación está en disco) y al entrar se reanuda.
// Sólo si está quieta de verdad: nada colgado del proceso ni tareas programadas, que se perderían.
ipcMain.handle('sessions:sleep', async (_e, id) => {
  const entry = sessions.get(id);
  if (!entry?.proc) return { error: 'La sesión no está abierta' };
  const p = (taller?.state() || []).find((x) => x.id === entry.meta.claudeSessionId);
  if (!p || !taller.verify(p)) return { error: 'No pude confirmar que esté quieta' };
  if (p.status !== 'idle' || p.activity?.waiting || p.subagents?.some((a) => a.running) || hasChildren(p.pid)) return { error: 'Tiene algo en marcha' };
  if (!conversationExists(entry.meta.claudeSessionId, entry.meta.cwd)) return { error: 'Todavía no tiene conversación guardada' };
  if (await taller.scheduled(p.id)) return { error: 'Tiene tareas programadas' };
  if (!entry.proc) return { error: 'La sesión no está abierta' };
  entry.sleeping = true;
  entry.proc.kill();
  return { ok: true };
});

ipcMain.handle('sessions:remove', (_e, id) => {
  const entry = sessions.get(id);
  if (!entry) return;
  const proc = entry.proc;
  entry.proc = null;
  clearTimeout(entry.flush);
  proc?.kill();
  sessions.delete(id);
  if (activeId === id) activeId = null;
  scheduleSave();
});

ipcMain.handle('sessions:update', (_e, id, patch) => {
  const entry = sessions.get(id);
  if (!entry) return;
  if (!patch || typeof patch !== 'object') return;
  for (const k of ['name', 'title']) if (typeof patch[k] === 'string') entry.meta[k] = patch[k].slice(0, 300);
  scheduleSave();
});

ipcMain.handle('sessions:reorder', (_e, ids) => {
  const reordered = new Map(ids.filter((id) => sessions.has(id)).map((id) => [id, sessions.get(id)]));
  for (const [id, e] of sessions) if (!reordered.has(id)) reordered.set(id, e);
  sessions.clear();
  for (const [id, e] of reordered) sessions.set(id, e);
  scheduleSave();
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
  if (!p || !taller.verify(p)) return { error: 'La sesión ya no está abierta' };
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
  const out = await attachOrStart(meta, size);
  scheduleSave();
  return { meta: out };
});
// Tablero de la fábrica: `vx tablero` cruza Jira, GitLab, los worktrees y las sesiones. Tarda unos segundos y
// hace red, así que si ya hay una lectura en curso se comparte.
let tableroEnCurso = null;
let ultimoTablero = null;
function leerTablero() {
  tableroEnCurso ||= new Promise((resolve) => {
    execFile(VX_BIN, ['tablero', '--json'], { timeout: 120000, maxBuffer: 32 << 20 }, (err, out, stderr) => {
      try {
        const data = JSON.parse(out);
        ultimoTablero = data;
        send('tablero', data);
        resolve(data);
      } catch {
        const viejo = /invalid choice/.test(stderr || '');
        resolve({ error: viejo ? 'Este vx todavía no trae el tablero: actualizá el checkout de vectrix-claude.' : String(stderr || err?.message || 'vx no respondió').trim().slice(-300) });
      }
    });
  }).finally(() => (tableroEnCurso = null));
  return tableroEnCurso;
}
ipcMain.handle('fabrica:tablero', leerTablero);
ipcMain.handle('fabrica:ultimo', () => ultimoTablero);

// Barra de abajo: comandos de vx en marcha (subir, checks, pipeline…) y cupos de la cola. Con la ventana
// minimizada no se consulta nada.
const VX_BIN = process.env.VX_BIN || path.join(HOME, '.local', 'bin', 'vx');
let cola = '';
let lastJobs = '';
const visible = () => win && !win.isDestroyed() && !win.isMinimized() && win.isVisible();
function mirarTrabajos() {
  if (!visible() || !taller) return;
  const pids = new Map(taller.state().map((x) => [x.pid, x.id]));
  const st = { jobs: trabajos(pids), cola };
  const sig = JSON.stringify([st.cola, st.jobs.map((j) => [j.pid, j.session])]);
  if (sig === lastJobs) return;
  lastJobs = sig;
  send('trabajos', st);
}
function mirarCola() {
  if (!visible() || !fs.existsSync(VX_BIN)) return;
  execFile(VX_BIN, ['cola'], { timeout: 10000 }, (err, out) => {
    const m = !err && String(out).match(/(\d+) de (\d+) cupos en uso · (.*)/);
    cola = m ? { used: +m[1], total: +m[2], waiting: !/nadie/.test(m[3]) } : '';
    mirarTrabajos();
  });
}
ipcMain.handle('trabajos:get', () => {
  lastJobs = '';
  mirarTrabajos();
});

// Agenda: avisa aunque la ventana esté al frente (una reunión no se puede perder)
let agenda = null;
ipcMain.handle('agenda:get', () => agenda?.state() ?? { calendars: [], events: [] });
ipcMain.handle('agenda:add', (_e, url) => agenda?.add(url) ?? { error: 'no disponible' });
ipcMain.handle('agenda:remove', (_e, id) => agenda?.remove(String(id)));
ipcMain.handle('agenda:refresh', () => agenda?.refresh());
ipcMain.handle('ui:get-active', () => activeId);
ipcMain.on('ui:set-active', (_e, id) => {
  if (activeId === id || !sessions.has(id)) return;
  activeId = id;
  scheduleSave(1500);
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

// Las notificaciones se guardan mientras están en pantalla: sin una referencia viva el recolector
// de basura se las lleva y el click deja de traer la sesión al frente.
const liveNotes = new Set();
ipcMain.on('notify', (_e, id, title, body) => {
  if (!win?.isFocused()) showNote(title, body, () => send('session:focus', id));
});
function showNote(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title || 'Vectrix Console'), body: String(body || ''), icon: ICON, silent: false });
  liveNotes.add(n);
  if (liveNotes.size > 30) liveNotes.delete(liveNotes.values().next().value);
  n.on('close', () => liveNotes.delete(n));
  n.on('click', () => {
    liveNotes.delete(n);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    onClick?.();
  });
  n.show();
}

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:maximize', () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win?.close());
// abrir la carpeta de una sesión en el explorador de archivos
ipcMain.on('open-path', (_e, p) => {
  try {
    if (typeof p === 'string' && fs.statSync(p).isDirectory()) shell.openPath(p);
  } catch {}
});

// rutas de archivos escritas en la terminal ("/home/…/Grabación 14-27.mp4", "~/x"): devuelve las que existen,
// con espacios incluidos (se prueba del final hacia atrás por cada espacio). Clic → carpeta con el archivo marcado.
const PATH_TRAIL = /[.,;:)\]}'"`»]+$|:\d+(?::\d+)?$/;
function expandHome(p) {
  return p.startsWith('~/') ? path.join(HOME, p.slice(2)) : p;
}
ipcMain.handle('paths:find', (_e, text) => {
  const out = [];
  if (typeof text !== 'string' || text.length > 4000) return out;
  const re = /(?<=^|[\s'"`(\[«])(?:~\/|\/)(?=[^\s/])/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index;
    const ends = [];
    for (let i = start; i <= text.length && ends.length < 12; i++) if (i === text.length || text[i] === ' ') ends.push(i);
    for (const end of ends.reverse()) {
      let raw = text.slice(start, end);
      for (let k = 0; k < 3 && PATH_TRAIL.test(raw); k++) raw = raw.replace(PATH_TRAIL, '');
      if (raw.length < 3 || raw.length > 1024) continue;
      const abs = expandHome(raw);
      try {
        fs.statSync(abs);
      } catch {
        continue;
      }
      out.push({ start, end: start + raw.length, path: abs });
      re.lastIndex = start + raw.length;
      break;
    }
  }
  return out;
});
ipcMain.on('path:reveal', (_e, p) => {
  try {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return;
    if (fs.statSync(p).isDirectory()) shell.openPath(p);
    else shell.showItemInFolder(p);
  } catch {}
});

// cerrar una sesión abierta en otra terminal (SIGTERM; la conversación queda guardada)
ipcMain.handle('taller:kill', (_e, id) => {
  const p = (taller?.state() || []).find((x) => x.id === id);
  if (!p || !taller.verify(p)) return { error: 'La sesión ya no está abierta' };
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
ipcMain.handle('claude:image', async (_e, sid, cwd, n) => {
  if (typeof sid !== 'string' || !/^[0-9a-f-]{36}$/i.test(sid) || typeof cwd !== 'string' || !Number.isInteger(n) || n < 1 || n > 9999) return null;
  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  const proj = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  for (const tmp of new Set([process.env.CLAUDE_CODE_TMPDIR, os.tmpdir(), '/tmp'].filter(Boolean))) {
    const dir = path.join(tmp, `claude-${uid}`, proj, sid, 'images');
    for (const [ext, mime] of Object.entries(IMG_EXT)) {
      try {
        const f = path.join(dir, `${n}.${ext}`);
        if ((await fs.promises.stat(f)).size > 25e6) return null;
        return `data:image/${mime};base64,${(await fs.promises.readFile(f)).toString('base64')}`;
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
  // cerrar ya no pregunta: las sesiones siguen trabajando en sus sostenedores (holder.js)
  win.on('closed', () => {
    win = null;
  });
  win.on('maximize', () => send('win:state', true));
  win.on('unmaximize', () => send('win:state', false));

  // VX_LOG=1 => consola del renderer a stdout (diagnóstico)
  if (process.env.VX_LOG || process.env.VX_SHOT) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level || '', e.message, e.sourceId ? `(${path.basename(e.sourceId)}:${e.lineNumber})` : ''));
    win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer] proceso caído:', d.reason));
  }
  // VX_SHOT=/ruta.png => captura tras cargar y sale (para pruebas). VX_EVAL=<js> corre antes en el
  // renderer; si devuelve algo (o una promesa), queda en <ruta.png>.json
  if (process.env.VX_SHOT) {
    win.webContents.on('did-finish-load', () =>
      setTimeout(async () => {
        if (process.env.VX_EVAL) {
          const result = await win.webContents.executeJavaScript(process.env.VX_EVAL).catch((e) => ({ error: String(e?.message || e) }));
          if (result !== undefined) fs.writeFileSync(`${process.env.VX_SHOT}.json`, JSON.stringify(result, null, 1));
        }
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
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
// la GPU se colgó y Chromium reinició su proceso: el renderer redibuja las terminales (ver repaintAll)
app.on('child-process-gone', (_e, d) => {
  if (d.type === 'GPU') send('gpu:gone', d.reason);
});
app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.whenReady().then(async () => {
  if (!gotLock) return; // ya hay una consola abierta: esta instancia sólo la trae al frente
  const store = loadStore();
  for (const m of store.sessions) {
    sessions.set(m.id, { meta: { ...m, running: false, exitCode: null }, proc: null });
  }
  // las sesiones que siguieron trabajando con la consola cerrada: reengancharse con lo que escribieron
  await Promise.all(
    [...sessions.values()].map(async ({ meta }) => {
      if (!fs.existsSync(sockPath(meta.id))) return;
      const got = await connectHolder(meta.id);
      if (got) wireProc(meta, got.proc, got.buf);
    }),
  );
  activeId = sessions.has(store.active) ? store.active : null;
  // guardado periódico (título, última actividad) por si la PC se cae; sólo si cambió algo
  setInterval(() => {
    try {
      if (dirty) saveStore();
    } catch {}
    refreshBranches();
  }, 20000);
  createWindow();
  const data = app.getPath('userData');
  agenda = require('./agenda').startAgenda({
    dir: data,
    // lo leen los hooks de las sesiones; con datos de prueba (VX_DATA) no se pisa el de verdad
    out: process.env.VX_AGENDA_OUT || (process.env.VX_DATA || !process.env.XDG_RUNTIME_DIR ? path.join(data, 'reuniones.json') : path.join(process.env.XDG_RUNTIME_DIR, 'vectrix-reuniones.json')),
    send,
    notify: (e, min) => {
      showNote(min > 1 ? `En ${min} minutos: ${e.title}` : `Empieza ahora: ${e.title}`, e.link ? 'Hacé click para ver la agenda y entrar' : e.location || '', () => send('agenda:open'));
      send('agenda:soon', e, min);
    },
  });
  setInterval(mirarTrabajos, 6000);
  setInterval(mirarCola, 30000);
  setTimeout(mirarCola, 4000);
  // ticket y etapa de cada sesión: el tablero hace red, así que cada 10 minutos y sólo con la ventana a la vista
  const tableroSolo = () => visible() && fs.existsSync(VX_BIN) && leerTablero();
  setTimeout(tableroSolo, 15000);
  setInterval(tableroSolo, 10 * 60 * 1000);
  // Taller: presencia y actividad de todas las sesiones de Claude de la PC
  taller = require('./taller')(send);
  // aviso de versión nueva (instalaciones por git clone)
  updater = require('./updater')(send);
});

app.on('before-quit', () => {
  if (quitting) return;
  try {
    saveStore();
  } catch {}
  quitting = true;
  taller?.stop();
  agenda?.stop();
  // las sesiones NO se cortan: siguen en sus sostenedores y la consola se reengancha al volver
  for (const { proc } of sessions.values()) proc?.detach?.();
});
app.on('window-all-closed', () => app.quit());
