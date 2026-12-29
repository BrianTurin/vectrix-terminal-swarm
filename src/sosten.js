// Conexión de la consola con el sostenedor de una sesión (holder.js), por su socket unix.
const net = require('net');

// cliente del sostenedor con la misma forma que una pty de node-pty (onData, onExit, write, resize, kill)
function connect(sockFile, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const sock = net.connect(sockFile);
    const dataFns = [];
    const exitFns = [];
    let hello = null;
    let done = false;
    let exited = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      sock.destroy();
      finish(null);
    }, timeoutMs);
    const fireExit = (code) => {
      if (exited) return;
      exited = true;
      for (const f of exitFns) f({ exitCode: code });
    };
    const proc = {
      onData: (f) => dataFns.push(f),
      onExit: (f) => exitFns.push(f),
      write: (d) => !sock.destroyed && sock.write(JSON.stringify({ t: 'w', d }) + '\n'),
      resize: (c, r) => !sock.destroyed && sock.write(JSON.stringify({ t: 'r', c, r }) + '\n'),
      kill: () => !sock.destroyed && sock.write(JSON.stringify({ t: 'k' }) + '\n'),
      detach: () => {
        exited = true; // soltar sin avisar "terminó": la sesión sigue viva en su sostenedor
        sock.destroy();
      },
    };
    sock.setEncoding('utf8');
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
        if (m.t === 'hello') {
          hello = m;
          finish({ proc, buf: m.buf || '' });
        } else if (m.t === 'd') for (const f of dataFns) f(m.d);
        else if (m.t === 'x') fireExit(m.code);
      }
    });
    sock.on('error', () => finish(null));
    // si el sostenedor se muere sin avisar (lo mataron), la sesión terminó
    sock.on('close', () => {
      if (!hello) return finish(null);
      fireExit(null);
    });
  });
}

module.exports = { connect };
