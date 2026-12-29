// Resumen del día: conversaciones con actividad y lo que salió a prod (tags prod-AAAAMMDD-N de cada repo).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { listar, ficha } = require('./conversaciones');

const git = (cwd, args, timeout = 15000) =>
  new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout, maxBuffer: 4e6, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (e, out) => resolve(e ? null : out));
  });

function repos(base) {
  const dirs = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory() && !x.name.startsWith('.')).map((x) => path.join(d, x.name));
    } catch {
      return [];
    }
  };
  const top = dirs(base);
  // un worktree tiene `.git` como archivo: comparte los tags con su checkout principal
  const isRepo = (p) => fs.statSync(path.join(p, '.git'), { throwIfNoEntry: false })?.isDirectory();
  const plain = (p) => !fs.existsSync(path.join(p, '.git'));
  return [...top.filter(isRepo), ...top.filter(plain).flatMap((p) => dirs(p).flatMap((d) => (isRepo(d) ? [d] : plain(d) ? dirs(d).filter(isRepo) : [])))];
}

// "sha\trefs/tags/prod-20261229-2" -> tags ordenados; los anotados traen además el commit (^{}), que es el que vale
function leerTags(out) {
  const tags = new Map();
  for (const l of (out || '').split('\n')) {
    const m = l.match(/^([0-9a-f]{40})\trefs\/tags\/(prod-(\d{8})-(\d+))(\^\{\})?$/);
    if (m) tags.set(m[2], { tag: m[2], day: m[3], n: +m[4], sha: m[1] });
  }
  return [...tags.values()].sort((a, b) => a.day.localeCompare(b.day) || a.n - b.n);
}

// Qué entró en cada tag de hoy. Sin `git fetch`: esos repos los usan otras sesiones. Si el commit no está bajado, va el tag solo.
async function salidas(repo, day) {
  const out = await git(repo, ['ls-remote', '--tags', 'origin', 'refs/tags/prod-*']);
  if (out == null) return { repo: path.basename(repo), error: true, tags: [] };
  const all = leerTags(out);
  const tags = await Promise.all(
    all.map(async (t, i) => {
      if (t.day !== day) return null;
      const prev = all[i - 1];
      const log = prev && (await git(repo, ['log', '--no-merges', '--format=%s', '-n', '30', `${prev.sha}..${t.sha}`]));
      return { tag: t.tag, subjects: (log || '').split('\n').filter(Boolean) };
    }),
  );
  return { repo: path.basename(repo), tags: tags.filter(Boolean) };
}

async function resumen({ projects, reposDir, now = Date.now() }) {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const day = new Date(now).toLocaleDateString('sv').replace(/-/g, '');
  const files = (await listar(projects)).filter((f) => f.mtime >= start).slice(0, 60);
  const [chats, prod] = await Promise.all([
    Promise.all(files.map((f) => ficha(f).catch(() => null))),
    Promise.all(repos(reposDir).map((r) => salidas(r, day))),
  ]);
  return {
    chats: chats.filter((c) => c?.cwd).map((c) => ({ ...c, last: c.last.slice(-700) })),
    prod: prod.filter((p) => p.tags.length),
    failed: prod.filter((p) => p.error).map((p) => p.repo),
  };
}

module.exports = { resumen, leerTags, repos };
