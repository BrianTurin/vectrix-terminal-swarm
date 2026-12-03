// Taller: presencia y actividad de todas las sesiones de Claude Code de la PC.
// - Presencia: ~/.claude/sessions/<pid>.json (nombre, cwd, busy/idle), pid vivo = sesión viva.
// - Actividad: hooks globales de Claude Code → POST http://127.0.0.1:47821/hook (bin/vx-taller-hook).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PORT = Number(process.env.VX_TALLER_PORT || 47821);
const SESSIONS_DIR = path.join(os.homedir(), '.claude', 'sessions');
const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
const TAIL = 512 * 1024;

// Título de la tarea: Claude Code va dejando en el transcript un "ai-title" (o "custom-title" si se
// renombró a mano). Se lee solo la cola del archivo y se cachea por tamaño.
const titles = new Map(); // sessionId → { file, size, title }
function transcriptFor(id, cwd) {
  const guess = path.join(PROJECTS_DIR, String(cwd || '').replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);
  if (fs.existsSync(guess)) return guess;
  try {
    for (const d of fs.readdirSync(PROJECTS_DIR)) {
      const f = path.join(PROJECTS_DIR, d, `${id}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return null;
}
function taskTitle(id, cwd) {
  let c = titles.get(id);
  if (!c || !c.file) {
    c = { file: transcriptFor(id, cwd), size: -1, title: '' };
    titles.set(id, c);
  }
  if (!c.file) return '';
  try {
    const size = fs.statSync(c.file).size;
    if (size === c.size) return c.title;
    const fd = fs.openSync(c.file, 'r');
    const len = Math.min(TAIL, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    let ai = '';
    let custom = '';
    for (let i = lines.length - 1; i >= 0 && !(ai && custom); i--) {
      const l = lines[i];
      if (!custom && l.includes('"custom-title"')) {
        try {
          custom = JSON.parse(l).customTitle || '';
        } catch {}
      } else if (!ai && l.includes('"ai-title"')) {
        try {
          ai = JSON.parse(l).aiTitle || '';
        } catch {}
      }
    }
    c.size = size;
    c.title = (custom || ai || c.title || '').trim().slice(0, 60);
  } catch {}
  return c.title;
}
const MAX_BODY = 16 * 1024;

module.exports = function startTaller(send) {
  const presence = new Map(); // sessionId → { name, cwd, status, pid, updatedAt }
  const activity = new Map(); // sessionId → { event, tool, detail, at, waiting, helpers }
  let pushTimer = null;

  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code === 'EPERM';
    }
  };

  function scan() {
    const seen = new Set();
    let files = [];
    try {
      files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.json'));
    } catch {}
    for (const f of files) {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf8'));
        if (!d.sessionId || !d.pid || !alive(d.pid)) continue;
        seen.add(d.sessionId);
        presence.set(d.sessionId, {
          name: d.name || path.basename(d.cwd || '') || 'claude',
          title: taskTitle(d.sessionId, d.cwd),
          cwd: d.cwd || '',
          status: d.status || 'idle',
          pid: d.pid,
          updatedAt: d.statusUpdatedAt || d.updatedAt || Date.now(),
          startedAt: d.startedAt || Date.now(),
        });
      } catch {}
    }
    for (const id of [...presence.keys()]) if (!seen.has(id)) presence.delete(id);
    for (const id of [...titles.keys()]) if (!seen.has(id)) titles.delete(id);
    for (const id of [...activity.keys()]) if (!presence.has(id) && Date.now() - activity.get(id).at > 60000) activity.delete(id);
    push();
  }

  function state() {
    return [...presence.entries()].map(([id, p]) => ({ id, ...p, activity: activity.get(id) || null }));
  }

  function push() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      send('taller:state', state());
    }, 80);
  }

  function onHook(h) {
    const id = h.session_id;
    if (!id) return;
    const prev = activity.get(id) || { helpers: 0 };
    const a = { ...prev, event: h.event, at: Date.now() };
    switch (h.event) {
      case 'PreToolUse':
        a.tool = h.tool || '';
        a.detail = h.detail || '';
        a.waiting = false;
        if (a.tool === 'Agent' || a.tool === 'Task') a.helpers = Math.min(4, (prev.helpers || 0) + 1);
        if (h.ship) {
          // true en versiones viejas del hook = push común
          const kind = h.ship === true ? 'push' : String(h.ship);
          a.shipping = kind;
          send('taller:ship', { id, kind, detail: h.detail || '' });
        }
        break;
      case 'UserPromptSubmit':
        a.tool = 'Prompt';
        a.detail = '';
        a.waiting = false;
        break;
      case 'Notification':
        // permiso pendiente o esperando input
        a.waiting = true;
        a.detail = h.detail || '';
        break;
      case 'SubagentStop':
        a.helpers = Math.max(0, (prev.helpers || 0) - 1);
        break;
      case 'Stop':
        // terminó el turno: si estaba despachando, el camión se va
        if (prev.shipping) send('taller:ship-done', { id });
        a.shipping = '';
        a.tool = 'Stop';
        a.detail = '';
        a.waiting = false;
        a.helpers = 0;
        break;
      case 'PreCompact':
        a.tool = 'Compact';
        a.detail = '';
        break;
      case 'SessionEnd':
        if (prev.shipping) send('taller:ship-done', { id });
        a.ended = true;
        presence.delete(id);
        break;
      case 'SessionStart':
        a.tool = 'Start';
        a.ended = false;
        break;
    }
    activity.set(id, a);
    push();
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/hook') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > MAX_BODY) req.destroy();
    });
    req.on('end', () => {
      res.writeHead(204).end();
      try {
        onHook(JSON.parse(body));
      } catch {}
    });
  });
  // si ya hay otra consola escuchando, esta funciona solo con presencia
  server.on('error', () => {});
  server.listen(PORT, '127.0.0.1');

  scan();
  const timer = setInterval(scan, 1500);
  try {
    fs.watch(SESSIONS_DIR, () => setTimeout(scan, 100));
  } catch {}

  return {
    state,
    stop() {
      clearInterval(timer);
      server.close();
    },
  };
};
