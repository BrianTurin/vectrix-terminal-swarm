// Taller: presencia y actividad de todas las sesiones de Claude Code de la PC.
// - Presencia: ~/.claude/sessions/<pid>.json (nombre, cwd, busy/idle), pid vivo = sesión viva.
// - Actividad: hooks globales de Claude Code → POST http://127.0.0.1:47821/hook (bin/vx-taller-hook).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { crearRastro } = require('./rastro');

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
const RETRY_FILE = 10000; // sesión recién abierta: todavía no hay transcript; no se busca en cada pasada
function taskTitle(id, cwd) {
  let c = titles.get(id);
  if (!c || (!c.file && Date.now() - c.at > RETRY_FILE)) {
    c = { file: transcriptFor(id, cwd), size: -1, title: c?.title || '', at: Date.now() };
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
    let ctx = -1;
    for (let i = lines.length - 1; i >= 0 && !(ai && custom && ctx >= 0); i--) {
      const l = lines[i];
      // contexto en uso = lo que entró al modelo en el último turno de la conversación principal
      if (ctx < 0 && l.includes('"usage"') && l.includes('"type":"assistant"') && !l.includes('"isSidechain":true')) {
        try {
          const u = JSON.parse(l).message?.usage;
          if (u) ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        } catch {}
      } else if (!custom && l.includes('"custom-title"')) {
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
    if (ctx >= 0) c.ctx = ctx;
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
const subGone = new Set(); // subagentes terminados hace rato: no se vuelven a mirar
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
    // una sesión larga junta cientos de subagentes viejos: cada pasada hacía dos stat por cada uno
    if (subGone.has(mf)) continue;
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
      if (!running && now - at > SUB_DONE_SHOW) {
        subGone.add(mf);
        subMeta.delete(mf);
        continue;
      }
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
  const rastro = crearRastro();
  let pushTimer = null;
  let lastPushed = '';

  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code === 'EPERM';
    }
  };
  // ¿El pid sigue siendo esa sesión de Claude? El archivo de presencia guarda el arranque del proceso
  // (procStart = campo 22 de /proc/<pid>/stat); si el pid se recicló para otro programa, no coincide.
  // Sin /proc (o sin el dato) alcanza con que el pid esté vivo.
  const sameProcess = (pid, procStart) => {
    if (!alive(pid)) return false;
    if (!procStart) return true;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      return !start || start === String(procStart);
    } catch {
      return true;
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
        if (!d.sessionId || !d.pid || !sameProcess(d.pid, d.procStart)) continue;
        seen.add(d.sessionId);
        presence.set(d.sessionId, {
          name: d.name || path.basename(d.cwd || '') || 'claude',
          title: taskTitle(d.sessionId, d.cwd),
          subagents: subagentsOf(titles.get(d.sessionId)?.file),
          ctx: titles.get(d.sessionId)?.ctx || 0,
          cwd: d.cwd || '',
          status: d.status || 'idle',
          pid: d.pid,
          procStart: d.procStart || '',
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
    return [...presence.entries()].map(([id, p]) => ({ id, ...p, activity: activity.get(id) || null, rastro: rastro.get(id) }));
  }

  // sólo se manda si cambió algo: la pasada es cada 1,5 s y casi siempre da lo mismo
  function push() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const st = state();
      const sig = JSON.stringify(st);
      if (sig === lastPushed) return;
      lastPushed = sig;
      send('taller:state', st);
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
      case 'Notification': {
        // Sólo cuenta como "te necesita" un pedido de permiso o una pregunta. El aviso de "Claude está
        // esperando tu mensaje" (sesión quieta un rato) no es un pedido: antes aparecía como permiso.
        const kind = String(h.ntype || '');
        const msg = String(h.detail || '');
        const idle = kind ? /idle|auth/.test(kind) : /waiting for your input|esperando tu/i.test(msg);
        if (!idle) {
          a.waiting = true;
          a.detail = msg;
        }
        break;
      }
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
    // sólo el hook local: una página abierta en el navegador manda Origin y no tiene nada que hacer acá
    if (req.method !== 'POST' || req.url !== '/hook' || req.headers.origin) {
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

  // tokens del día, repos editados y ticket: lee las conversaciones de a una, sólo lo nuevo
  let tracing = false;
  async function trace() {
    if (tracing) return;
    tracing = true;
    try {
      for (const id of [...presence.keys()]) await rastro.update(id, titles.get(id)?.file).catch(() => {});
      rastro.keep(new Set(presence.keys()));
      push();
    } finally {
      tracing = false;
    }
  }

  scan();
  const timer = setInterval(scan, 1500);
  const traceTimer = setInterval(trace, 20000);
  setTimeout(trace, 3000);
  try {
    fs.watch(SESSIONS_DIR, () => setTimeout(scan, 100));
  } catch {}

  return {
    state,
    // ¿la conversación programó tareas (CronCreate, ScheduleWakeup, Monitor)? Viven dentro del proceso de Claude.
    scheduled: async (id) => {
      const file = transcriptFor(id, presence.get(id)?.cwd);
      if (!file) return true;
      let rest = '';
      for await (const c of fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 })) {
        if (/"name":"(?:CronCreate|ScheduleWakeup|Monitor)"/.test(rest + c)) return true;
        rest = c.slice(-64);
      }
      return false;
    },
    verify: (p) => !!p && sameProcess(p.pid, p.procStart),
    transcript: (id, agentId) => {
      const file = transcriptFor(id, presence.get(id)?.cwd);
      return agentId ? readTranscript(subTranscriptFile(file, agentId), { sidechain: true }) : readTranscript(file);
    },
    stop() {
      clearInterval(timer);
      clearInterval(traceTimer);
      server.close();
    },
  };
};
