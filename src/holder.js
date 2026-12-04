// Sostenedor de una sesión: proceso aparte (Electron en modo Node, por el ABI de node-pty) que es dueño
// de la pty de Claude Code. Sobrevive al cierre o reinicio de la consola: el trabajo en curso sigue y la
// consola, al volver, se reengancha por el socket y recibe la salida guardada.
//
// Protocolo por socket unix, una línea JSON por mensaje.
//   consola → sostenedor: {t:'w', d} escribir · {t:'r', c, r} tamaño · {t:'k'} matar
//   sostenedor → consola: {t:'hello', pid, buf} al conectar · {t:'d', d} salida · {t:'x', code} terminó
// Un solo cliente a la vez (el último que se conecta gana). Al terminar Claude se cierra todo.
const net = require('net');
const fs = require('fs');
const pty = require('node-pty');

const cfg = JSON.parse(process.env.VX_HOLDER || '{}');
delete process.env.VX_HOLDER;
delete process.env.ELECTRON_RUN_AS_NODE;
const BUFFER_MAX = 2_000_000;

let chunks = [];
let size = 0;
let client = null;
let exited = false;

const proc = pty.spawn(cfg.shell, cfg.args, {
  name: 'xterm-256color',
  cols: cfg.cols || 120,
  rows: cfg.rows || 34,
  cwd: cfg.cwd,
  env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
});

const send = (msg) => {
  if (client && !client.destroyed) client.write(JSON.stringify(msg) + '\n');
};

proc.onData((d) => {
  chunks.push(d);
  size += d.length;
  if (size > BUFFER_MAX * 1.5) {
    const all = chunks.join('').slice(-BUFFER_MAX);
    chunks = [all];
    size = all.length;
  }
  send({ t: 'd', d });
});

proc.onExit(({ exitCode }) => {
  exited = true;
  send({ t: 'x', code: exitCode });
  cleanup();
  // un momento para que el mensaje salga antes de cerrar
  setTimeout(() => process.exit(0), 300);
});

function cleanup() {
  try {
    fs.unlinkSync(cfg.sock);
  } catch {}
}

try {
  fs.unlinkSync(cfg.sock);
} catch {}
const server = net.createServer((sock) => {
  if (client && !client.destroyed) client.destroy();
  client = sock;
  sock.setEncoding('utf8');
  sock.write(JSON.stringify({ t: 'hello', pid: proc.pid, buf: chunks.join('') }) + '\n');
  let acc = '';
  sock.on('data', (s) => {
    acc += s;
    let i;
    while ((i = acc.indexOf('\n')) >= 0) {
      const line = acc.slice(0, i);
      acc = acc.slice(i + 1);
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (exited) continue;
      try {
        if (m.t === 'w' && typeof m.d === 'string') proc.write(m.d);
        else if (m.t === 'r' && m.c > 0 && m.r > 0) proc.resize(m.c, m.r);
        else if (m.t === 'k') proc.kill();
      } catch {}
    }
  });
  sock.on('error', () => {});
  sock.on('close', () => {
    if (client === sock) client = null;
  });
});
server.listen(cfg.sock, () => {
  try {
    fs.chmodSync(cfg.sock, 0o600);
  } catch {}
});
server.on('error', () => {
  try {
    proc.kill();
  } catch {}
  process.exit(1);
});
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    try {
      proc.kill();
    } catch {}
    cleanup();
    process.exit(0);
  });
}
