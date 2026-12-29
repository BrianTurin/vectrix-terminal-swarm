// Disco: cuánto queda y qué ocupa. Sólo mide; la consola no borra nada.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

async function libre(dir) {
  const s = await fs.promises.statfs(dir);
  const total = s.blocks * s.bsize;
  const free = s.bavail * s.bsize;
  const used = (s.blocks - s.bfree) * s.bsize;
  return { total, free, pct: Math.round((used / (used + free)) * 100) };
}
const poco = (d) => !!d && (d.pct >= 90 || d.free < 30e9);

// `cmd` se copia al portapapeles: nunca lo corre la consola. Sin `cmd`, no hay forma segura de achicarlo a ciegas.
const lugares = (home, reposDir) => [
  { id: 'wt', name: 'Worktrees de vectra', path: path.join(reposDir, 'vectra-wt'), note: 'El comando lista los que ya están mergeados; no borra ninguno.', cmd: 'vx wt limpiar' },
  { id: 'vx', name: 'Caché de vx', path: path.join(home, '.cache/vx'), note: 'Casi todo son fotos bajadas para el catálogo y entornos de Python: mirá adentro antes de borrar.' },
  { id: 'claude', name: 'Conversaciones de Claude', path: path.join(home, '.claude/projects'), note: 'Acá están tu historial y la memoria. No conviene borrarlo a mano.' },
  { id: 'pnpm', name: 'Paquetes de pnpm', path: path.join(home, '.local/share/pnpm'), note: 'Saca sólo los que no usa ningún proyecto.', cmd: 'pnpm store prune' },
  { id: 'm2', name: 'Paquetes de Maven', path: path.join(home, '.m2'), note: 'Los builds locales van sin internet y dependen de esto: mejor dejarlo.' },
  { id: 'pw', name: 'Navegadores de Playwright', path: path.join(home, '.cache/ms-playwright'), note: 'Se vuelven a bajar si hacen falta.' },
  { id: 'trash', name: 'Papelera', path: path.join(home, '.local/share/Trash'), note: 'Vaciarla es definitivo.' },
];

// Una carpeta por vez y con la prioridad de disco más baja: medir no puede trabar la PC.
function medir({ home, reposDir, onItem, onDone, docker = 'docker' }) {
  let off = false;
  let child = null;
  const du = (p) =>
    new Promise((resolve) => {
      let out = '';
      child = spawn('nice', ['-n', '19', 'ionice', '-c', '3', 'du', '-sxB1', '--', p], { stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.on('data', (d) => (out += d));
      child.on('error', () => resolve(null));
      child.on('close', () => resolve(/^\d+/.test(out) ? parseInt(out, 10) : null));
    });
  (async () => {
    await new Promise((resolve) => {
      execFile(docker, ['system', 'df', '--format', '{{json .}}'], { timeout: 60000 }, (e, out) => {
        if (!e && !off) for (const it of leerDocker(out)) onItem(it);
        resolve();
      });
    });
    const list = lugares(home, reposDir).filter((l) => fs.existsSync(l.path));
    // la más grande suele tardar minutos: al final, así el resto aparece enseguida
    for (const l of [...list.slice(1), list[0]]) {
      if (off || !l) return;
      const bytes = await du(l.path);
      if (!off) onItem({ ...l, bytes });
    }
    if (!off) onDone();
  })();
  return () => {
    off = true;
    child?.kill();
  };
}

const UNIDAD = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
const bytesDe = (s) => {
  const m = String(s).match(/^([\d.]+)\s*([KMGT]?B)/i);
  return m ? Math.round(+m[1] * UNIDAD[m[2].toUpperCase()]) : null;
};
const DOCKER = {
  Images: ['Imágenes de Docker', 'Saca las que ningún contenedor usa y tienen más de 10 días. Las que falten se vuelven a bajar o construir.', 'docker image prune -a --filter until=240h'],
  'Build Cache': ['Caché de builds de Docker', 'Saca la que no se usó en la última semana. El próximo build tarda más.', 'docker builder prune --filter until=168h'],
  Containers: ['Contenedores de Docker', 'Los detenidos pueden ser los de tus apps locales: mirá cuáles son antes de sacar alguno.', 'docker ps -a --size'],
  'Local Volumes': ['Volúmenes de Docker', 'Son las bases locales. No los borres sin saber de cuál es cada uno.', 'docker system df -v'],
};
function leerDocker(out) {
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      let d;
      try {
        d = JSON.parse(l);
      } catch {
        return null;
      }
      const k = DOCKER[d.Type];
      return k && { id: `docker-${d.Type}`, name: k[0], note: k[1], cmd: k[2], bytes: bytesDe(d.Size), reclaim: bytesDe(d.Reclaimable) };
    })
    .filter((x) => x && x.bytes);
}

module.exports = { libre, poco, medir, leerDocker, bytesDe };
