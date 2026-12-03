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

// Conversación de una sesión (para verla desde la consola aunque esté abierta en otra terminal):
// mensajes del usuario, respuestas y herramientas, de la cola del transcript. Sin subagentes.
const LOG_TAIL = 768 * 1024;
const clip = (t, n) => (t.length > n ? t.slice(0, n) + '…' : t);
function toolSummary(name, input = {}) {
  const v = input.command || input.file_path || input.pattern || input.url || input.description || input.prompt || input.query || '';
  return `${name}${v ? ' · ' + clip(String(v).replace(/\s+/g, ' '), 140) : ''}`;
}
// Subagentes: Claude Code guarda cada uno en <transcript sin .jsonl>/subagents/agent-<id>.jsonl con un
// .meta.json al lado (descripción, tipo, finished). Activo = sin terminar y escrito hace poco.
const subMeta = new Map(); // archivo meta → { mtime, data }
const SUB_STALE = 15 * 60 * 1000;
const SUB_DONE_SHOW = 5 * 60 * 1000;
function subagentsOf(transcript) {
  if (!transcript) return [];
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.meta.json'));
  } catch {
    return [];
  }
  const now = Date.now();
  const out = [];
  for (const f of files) {
    const mf = path.join(dir, f);
    const agentId = f.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
    try {
      const ms = fs.statSync(mf).mtimeMs;
      let c = subMeta.get(mf);
      if (!c || c.mtime !== ms) {
        c = { mtime: ms, data: JSON.parse(fs.readFileSync(mf, 'utf8')) };
        subMeta.set(mf, c);
      }
      let at = ms;
      try {
        at = Math.max(at, fs.statSync(path.join(dir, `agent-${agentId}.jsonl`)).mtimeMs);
      } catch {}
      const running = !c.data.finished && now - at < SUB_STALE;
      if (!running && now - at > SUB_DONE_SHOW) continue;
      out.push({ agentId, description: c.data.description || c.data.agentType || 'subagente', type: c.data.agentType || '', model: c.data.model || '', running, at });
    } catch {}
  }
  return out.sort((a, b) => a.at - b.at);
}
function subTranscriptFile(transcript, agentId) {
  if (!transcript || !/^[a-z0-9]+$/i.test(agentId)) return null;
  const f = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents', `agent-${agentId}.jsonl`);
  return fs.existsSync(f) ? f : null;
}
function readTranscript(file, { sidechain = false } = {}) {
  if (!file) return [];
  let text = '';
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(LOG_TAIL, size);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    text = buf.toString('utf8');
    if (len < size) text = text.slice(text.indexOf('\n') + 1); // primera línea cortada
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if ((d.isSidechain && !sidechain) || d.isMeta || !d.message) continue;
    const c = d.message.content;
    if (d.type === 'user') {
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
      // los comandos y avisos internos vienen envueltos en <etiquetas>
      if (t.trim() && !/^\s*<(command|local-command|system-reminder|bash-|user-memory)/.test(t)) out.push({ role: 'user', text: clip(t.trim(), 4000), at: d.timestamp });
    } else if (d.type === 'assistant' && Array.isArray(c)) {
      for (const x of c) {
        if (x.type === 'text' && x.text.trim()) out.push({ role: 'assistant', text: clip(x.text.trim(), 6000), at: d.timestamp });
        else if (x.type === 'tool_use') out.push({ role: 'tool', text: toolSummary(x.name, x.input), at: d.timestamp });
      }
    }
  }
  return out.slice(-150);
}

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
          subagents: subagentsOf(titles.get(d.sessionId)?.file),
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
    transcript: (id, agentId) => {
      const file = transcriptFor(id, presence.get(id)?.cwd);
      return agentId ? readTranscript(subTranscriptFile(file, agentId), { sidechain: true }) : readTranscript(file);
    },
    stop() {
      clearInterval(timer);
      server.close();
    },
  };
};
