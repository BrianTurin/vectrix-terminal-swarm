// sessions.json: { sessions: [...], active }. Es la lista de sesiones de la consola; perderla es perder de
// vista el trabajo abierto, así que se escribe entera a un temporal, con copia .bak de la anterior.
const fs = require('fs');
const path = require('path');

function load(file) {
  for (const f of [file, `${file}.bak`]) {
    try {
      const data = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(data)) return { sessions: data, active: null }; // formato viejo
      if (data && Array.isArray(data.sessions)) return data;
    } catch {}
  }
  return { sessions: [], active: null };
}

function save(file, metas, activeId) {
  const list = metas.map((meta) => ({
    id: meta.id,
    name: meta.name,
    cwd: meta.cwd,
    claudeSessionId: meta.claudeSessionId,
    title: meta.title || '',
    createdAt: meta.createdAt,
    lastActivity: meta.lastActivity,
    // "open" = tiene que estar abierta. No es lo mismo que "running": al arrancar, hasta que el renderer
    // la reanuda (y con la intro en pantalla tarda), todavía no corre; si la app se cerraba en ese rato
    // se guardaba como cerrada y la sesión no volvía a abrirse sola.
    open: !!meta.open,
  }));
  // (un corte de luz en medio de la escritura no puede dejar el archivo roto)
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, JSON.stringify({ sessions: list, active: activeId }, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.copyFileSync(file, `${file}.bak`);
  } catch {}
  fs.renameSync(tmp, file);
}

module.exports = { load, save };
