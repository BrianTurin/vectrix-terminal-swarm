// Aviso de versión nueva para instalaciones hechas con `git clone`.
// Al arrancar (y cada 6 h) hace `git fetch` de la rama y, si hay commits nuevos, avisa a la UI.
// "Actualizar" = `git pull --ff-only` + `npm install` si cambiaron las dependencias + reiniciar.
const { app } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..');
const BRANCH = 'main';
const EVERY = 6 * 60 * 60 * 1000;

function run(cmd, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: DIR, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(stdout.trim());
    });
  });
}

module.exports = function startUpdater(send) {
  let latest = null; // { count, commits: [subject] }
  let busy = false;

  async function check() {
    if (!fs.existsSync(path.join(DIR, '.git'))) return null;
    try {
      await run('git', ['fetch', '--quiet', 'origin', BRANCH], 20000);
      const count = Number(await run('git', ['rev-list', '--count', `HEAD..origin/${BRANCH}`]));
      if (!count) return (latest = null);
      const log = await run('git', ['log', '--format=%s', '-n', '5', `HEAD..origin/${BRANCH}`]);
      latest = { count, commits: log.split('\n').filter(Boolean) };
      send('update:available', latest);
      return latest;
    } catch {
      return null; // sin red o sin remoto: no molesta
    }
  }

  async function apply() {
    if (busy) return { ok: false, error: 'Ya se está actualizando' };
    busy = true;
    try {
      const dirty = (await run('git', ['status', '--porcelain', '--untracked-files=no'])).trim();
      if (dirty) return { ok: false, error: 'Hay cambios locales en el repo de la consola; actualizá a mano con git pull' };
      const before = await run('git', ['rev-parse', 'HEAD']);
      send('update:progress', 'Descargando la versión nueva…');
      await run('git', ['pull', '--ff-only', '--quiet', 'origin', BRANCH], 60000);
      const changed = await run('git', ['diff', '--name-only', before, 'HEAD']);
      if (/^package(-lock)?\.json$/m.test(changed)) {
        send('update:progress', 'Instalando dependencias…');
        await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], 10 * 60 * 1000);
      }
      send('update:progress', 'Reiniciando…');
      setTimeout(() => {
        app.relaunch();
        app.quit(); // before-quit guarda las sesiones; al volver se reabren solas
      }, 600);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      busy = false;
    }
  }

  setTimeout(check, 8000);
  setInterval(check, EVERY);
  return { check, apply, latest: () => latest };
};
