// Procesos de la PC leídos de /proc: qué comandos de vx están corriendo y de qué sesión, y si una sesión
// tiene algo colgado de ella (para no pausarla). Sin /proc (otro sistema) devuelve vacío.
const fs = require('fs');
const path = require('path');

const VX = new Set(['subir', 'checks', 'deploy', 'prod', 'pipeline', 'mr', 'cola', 'pantallas']);

function readProcs(root = '/proc') {
  const out = new Map(); // pid → { ppid, comm, start }
  let pids = [];
  try {
    pids = fs.readdirSync(root).filter((p) => /^\d+$/.test(p));
  } catch {}
  for (const p of pids) {
    try {
      const s = fs.readFileSync(path.join(root, p, 'stat'), 'utf8');
      const end = s.lastIndexOf(')');
      const a = s.slice(end + 2).split(' ');
      out.set(Number(p), { ppid: Number(a[1]), comm: s.slice(s.indexOf('(') + 1, end), start: Number(a[19]) });
    } catch {}
  }
  return out;
}
const argvOf = (pid, root = '/proc') => {
  try {
    return fs.readFileSync(path.join(root, String(pid), 'cmdline'), 'utf8').split('\0').filter(Boolean);
  } catch {
    return [];
  }
};

function hasChildren(pid, procs = readProcs()) {
  for (const p of procs.values()) if (p.ppid === pid) return true;
  return false;
}

// ["python3","/x/bin/vx","subir","/wt/fa-x"] → { cmd:'subir', what:'fa-x' }; null si no es un comando de vx que interese
// cwd: para "vx subir ."
function vxCommand(argv, cwd = '') {
  const i = argv.slice(0, 4).findIndex((a) => path.basename(a) === 'vx');
  if (i < 0) return null;
  const cmd = argv[i + 1];
  const args = argv.slice(i + 2);
  if (!VX.has(cmd) || (cmd === 'cola' && !args.length)) return null; // "vx cola" solo es la consulta de estado
  const words = args.filter((a) => !a.startsWith('-')).map((a) => (a === '.' && cwd ? path.basename(cwd) : a));
  if (cmd === 'cola' && words[0] === 'timeout') words.splice(0, 2);
  const what = cmd === 'cola' ? words.slice(0, 3).join(' ') : words.map((a) => (a.includes('/') ? path.basename(a) : a)).slice(0, 2).join(' ');
  return { cmd, what: what.slice(0, 60) };
}

// sessionPids: Map pid de claude → id de conversación
function trabajos(sessionPids, { root = '/proc', procs = readProcs(root), now = Date.now(), uptime } = {}) {
  let up = uptime;
  if (up === undefined) {
    try {
      up = Number(fs.readFileSync(path.join(root, 'uptime'), 'utf8').split(' ')[0]);
    } catch {
      return [];
    }
  }
  const found = new Map();
  for (const [pid, p] of procs) {
    if (!/^(python|vx)/.test(p.comm)) continue;
    let c = vxCommand(argvOf(pid, root));
    if (c?.what.split(' ').includes('.')) {
      try {
        c = vxCommand(argvOf(pid, root), fs.readlinkSync(path.join(root, String(pid), 'cwd')));
      } catch {}
    }
    if (c) found.set(pid, { pid, ...c, since: Math.round(now - (up - p.start / 100) * 1000) });
  }
  const out = [];
  for (const [pid, j] of found) {
    let inner = false; // "vx subir" lanza "vx checks": se muestra sólo el de afuera
    let session = '';
    const visited = new Set();
    for (let q = procs.get(pid)?.ppid; q > 1 && !visited.has(q); q = procs.get(q)?.ppid) {
      visited.add(q);
      if (found.has(q)) inner = true;
      if (!session && sessionPids.has(q)) session = sessionPids.get(q);
    }
    if (!inner) out.push({ ...j, session });
  }
  return out.sort((a, b) => a.since - b.since);
}

module.exports = { readProcs, hasChildren, vxCommand, trabajos };
