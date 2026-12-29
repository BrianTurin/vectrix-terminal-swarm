// Conversaciones guardadas de Claude Code: lista (la más reciente primero), ficha (título y carpeta), última
// respuesta y búsqueda por texto en todas.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COLA = 256 * 1024;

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

async function listar(base) {
  const files = [];
  const dirs = await fs.promises.readdir(base).catch(() => []);
  for (const d of dirs) {
    const names = await fs.promises.readdir(path.join(base, d)).catch(() => []);
    await Promise.all(
      names
        .filter((n) => n.endsWith('.jsonl') && UUID.test(n.slice(0, -6)))
        .map(async (n) => {
          const file = path.join(base, d, n);
          const st = await fs.promises.stat(file).catch(() => null);
          if (st && st.size > 600) files.push({ file, id: n.slice(0, -6), mtime: st.mtimeMs, size: st.size });
        }),
    );
  }
  return files.sort((a, b) => b.mtime - a.mtime);
}

const parse = (l) => {
  try {
    return JSON.parse(l);
  } catch {
    return null;
  }
};

// Lo que se dijo en un mensaje: ni herramientas, ni sus resultados, ni lo que agrega el sistema.
function textOf(d) {
  if (!d || (d.type !== 'user' && d.type !== 'assistant') || d.isMeta || d.isCompactSummary) return '';
  const c = d.message?.content;
  const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : '';
  return t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
}

// Título, carpeta y última respuesta, leyendo sólo la cola del archivo (pesan decenas de MB).
async function ficha(f) {
  const tail = await readSlice(f.file, Math.max(0, f.size - COLA), Math.min(f.size, COLA));
  const lines = tail.split('\n');
  let title = '';
  let ai = '';
  let last = '';
  for (let i = lines.length - 1; i >= 0 && !(title && last); i--) {
    const l = lines[i];
    if (!title && l.includes('"custom-title"')) title = parse(l)?.customTitle || '';
    else if (!ai && l.includes('"ai-title"')) ai = parse(l)?.aiTitle || '';
    else if (!last && l.includes('"type":"assistant"')) last = textOf(parse(l));
  }
  title ||= ai;
  let cwd = '';
  const at = tail.lastIndexOf('"cwd":"');
  if (at >= 0) cwd = parse(tail.slice(at + 6, tail.indexOf('"', at + 7) + 1)) || '';
  if (!title) {
    // sin título: el primer mensaje que escribiste
    const head = await readSlice(f.file, 0, Math.min(f.size, 48 * 1024));
    for (const l of head.split('\n')) {
      const t = l.includes('"type":"user"') && textOf(parse(l));
      if (t && !t.startsWith('<')) {
        title = t.replace(/\s+/g, ' ');
        break;
      }
    }
  }
  return { id: f.id, cwd, title: title.slice(0, 80), mtime: f.mtime, size: f.size, last };
}

// ---------- búsqueda ----------
const VOCALES = { a: 'aá', e: 'eé', i: 'ií', o: 'oó', u: 'uúü', n: 'nñ' };
const plano = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const palabras = (q) => plano(String(q)).split(/\s+/).filter((w) => w.length > 1);
// En el archivo el texto está como JSON: una comilla o una barra llevan otra barra adelante.
const patron = (w) => [...w].map((c) => (VOCALES[c] ? `[${VOCALES[c]}]` : /[a-z0-9]/.test(c) ? c : /["\\]/.test(c) ? '.{1,2}' : /[\u0080-\uffff]/.test(c) ? '.' : `\\x{${c.charCodeAt(0).toString(16)}}`)).join('');

function recorte(text, words) {
  // plano() conserva el largo en NFC salvo letras raras: alcanza para ubicar el recorte
  const at = Math.max(0, plano(text.normalize('NFC')).indexOf(words[0]));
  const from = Math.max(0, at - 70);
  return `${from ? '…' : ''}${text.slice(from, at + 170).replace(/\s+/g, ' ')}${text.length > at + 170 ? '…' : ''}`;
}

const TANDA = 40;
const MAX = 40; // conversaciones

// Va de lo más nuevo a lo más viejo por tandas y avisa a medida que encuentra. rg descarta lo que no tiene la palabra
// más larga; acá se confirma que estén todas en un mismo mensaje. Devuelve cancel().
function buscar({ base, query, onHits, onDone, rg = 'rg' }) {
  const words = palabras(query);
  let child = null;
  let off = false;
  const cancel = () => {
    off = true;
    child?.kill();
  };
  if (!words.length) {
    onDone({ n: 0 });
    return cancel;
  }
  const pat = patron([...words].sort((a, b) => b.length - a.length)[0]);

  const tanda = (files) =>
    new Promise((resolve, reject) => {
      const byFile = new Map(files.map((f) => [f.file, f]));
      const found = new Map();
      child = spawn('nice', ['-n', '10', rg, '-j', '2', '-i', '--no-heading', '--with-filename', '--null', '--no-line-number', '--color=never', '--no-config', '--no-ignore', '--hidden', '--max-columns=400000', '-e', pat, '--', ...byFile.keys()], { stdio: ['ignore', 'pipe', 'ignore'] });
      child.on('error', reject);
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (l) => {
        const cut = l.indexOf('\0');
        const f = cut > 0 && byFile.get(l.slice(0, cut));
        // tool_result: la salida de una herramienta, que es casi todo el volumen
        if (!f || off || !/"type":"(user|assistant)"/.test(l) || l.includes('"type":"tool_result"')) return;
        const d = parse(l.slice(cut + 1));
        const text = textOf(d);
        const p = plano(text);
        if (!text || !words.every((w) => p.includes(w))) return;
        const h = found.get(f.id) || { f, n: 0 };
        found.set(f.id, { f, n: h.n + 1, role: d.type, at: Date.parse(d.timestamp) || f.mtime, text: recorte(text, words) });
      });
      let code = null;
      child.on('exit', (c) => (code = c));
      rl.on('close', () => (code === 127 ? reject(new Error('falta rg')) : resolve([...found.values()])));
    });

  (async () => {
    const files = await listar(base);
    let n = 0;
    let seen = 0;
    for (let i = 0; i < files.length && n < MAX && !off; i += TANDA) {
      const got = await tanda(files.slice(i, i + TANDA));
      if (off) return;
      seen = Math.min(files.length, i + TANDA);
      const hits = await Promise.all(
        got.map(async (h) => {
          const { last, ...x } = await ficha(h.f).catch(() => ({ id: h.f.id, cwd: '', title: '' }));
          return { ...x, n: h.n, role: h.role, at: h.at, text: h.text };
        }),
      );
      n += hits.length;
      if (!off) onHits(hits.sort((a, b) => b.at - a.at), { seen, total: files.length });
    }
    if (!off) onDone({ n, seen, total: files.length });
  })().catch((e) => off || onDone({ error: /ENOENT|falta rg/.test(e.message) ? 'Falta ripgrep: sudo apt install ripgrep' : e.message }));
  return cancel;
}

module.exports = { UUID, listar, ficha, buscar, textOf };
