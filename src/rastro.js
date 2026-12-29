// Rastro de cada sesión, leído de su conversación en disco: tokens del día, repos donde editó y ticket que tomó.
// Se lee de a pedazos y sólo lo nuevo (las conversaciones pesan decenas de MB); la primera vez, la cola.
const fs = require('fs');
const path = require('path');

const FIRST = 32 * 1024 * 1024;
const CHUNK = 1024 * 1024;
const EDITED = /"name":"(?:Edit|Write|MultiEdit|NotebookEdit)"/;
const TOMAR = /\bvx jira (?:tomar|mover|comentar|avance)\s+(VX-\d+)/;

const dayOf = (ms) => new Date(ms).toLocaleDateString('sv'); // AAAA-MM-DD local

// raíz git de un archivo (los worktrees tienen .git como archivo). null si no está en un repo.
const rootCache = new Map();
function gitRoot(file) {
  const start = path.dirname(file);
  if (rootCache.has(start)) return rootCache.get(start);
  let dir = start;
  let root = null;
  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      root = dir;
      break;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (rootCache.size > 5000) rootCache.clear();
  rootCache.set(start, root);
  return root;
}

const empty = () => ({ files: new Map(), day: '', tokens: 0, output: 0, roots: new Map(), ticket: '', seen: new Set() });

// Una línea de la conversación. `main` = la principal (los subagentes suman tokens, pero no definen el ticket).
function readLine(r, line, main, now) {
  if (line.includes('"usage"') && line.includes('"type":"assistant"')) {
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    const at = Date.parse(d.timestamp) || now;
    const u = d.message?.usage;
    const id = d.message?.id;
    // la misma respuesta ocupa varias líneas (texto, herramienta…) y cada una repite el consumo
    if (u && dayOf(at) === r.day && !(id && r.seen.has(id))) {
      if (id) r.seen.add(id);
      r.tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0);
      r.output += u.output_tokens || 0;
    }
    if (!Array.isArray(d.message?.content)) return;
    if (EDITED.test(line)) {
      for (const c of d.message.content) {
        const f = c.type === 'tool_use' && (c.input?.file_path || c.input?.notebook_path);
        if (!f || !path.isAbsolute(f) || !/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.name)) continue;
        const root = gitRoot(f);
        if (root) r.roots.set(root, Math.max(at, r.roots.get(root) || 0));
      }
    }
    if (main && line.includes('vx jira ')) {
      for (const c of d.message.content) {
        const m = c.type === 'tool_use' && c.name === 'Bash' && String(c.input?.command || '').match(TOMAR);
        if (m) r.ticket = m[1];
      }
    }
  }
}

async function readNew(r, file, main, now) {
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st) return;
  let f = r.files.get(file);
  if (!f || st.size < f.off) {
    const off = Math.max(0, st.size - FIRST);
    f = { off, rest: null, skip: off > 0 };
    r.files.set(file, f);
  }
  if (st.size === f.off) return;
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(CHUNK, st.size - f.off));
    while (f.off < st.size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, st.size - f.off), f.off);
      if (!bytesRead) break;
      f.off += bytesRead;
      // se corta por bytes: una letra con tilde puede quedar partida entre dos pedazos
      let data = Buffer.from(buf.subarray(0, bytesRead));
      if (f.rest) data = Buffer.concat([f.rest, data]);
      const nl = data.lastIndexOf(10);
      f.rest = data.subarray(nl + 1);
      if (nl < 0) continue;
      const lines = data.toString('utf8', 0, nl).split('\n');
      if (f.skip) {
        lines.shift(); // primera línea cortada
        f.skip = false;
      }
      for (const l of lines) readLine(r, l, main, now);
    }
  } finally {
    await fh.close();
  }
}

function crearRastro() {
  const all = new Map(); // id de conversación → rastro
  async function update(id, transcript, now = Date.now()) {
    if (!transcript) return;
    let r = all.get(id);
    if (!r) all.set(id, (r = empty()));
    const day = dayOf(now);
    if (r.day !== day) Object.assign(r, { day, tokens: 0, output: 0, seen: new Set() });
    await readNew(r, transcript, true, now);
    // los subagentes gastan aparte; los que no se tocaron hoy no suman
    const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
    const names = await fs.promises.readdir(dir).catch(() => []);
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n);
      const st = await fs.promises.stat(f).catch(() => null);
      if (st && dayOf(st.mtimeMs) === day) await readNew(r, f, false, now);
    }
  }
  return {
    update,
    get(id) {
      const r = all.get(id);
      return r ? { tokens: r.tokens, output: r.output, ticket: r.ticket, roots: [...r.roots].map(([p, at]) => ({ path: p, at })) } : null;
    },
    keep(ids) {
      for (const id of all.keys()) if (!ids.has(id)) all.delete(id);
    },
  };
}

module.exports = { crearRastro, gitRoot };
