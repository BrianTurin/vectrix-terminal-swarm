const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { buscar, listar, ficha } = require('../src/conversaciones');
const { resumen, leerTags } = require('../src/resumen');
const { bytesDe, leerDocker, poco } = require('../src/disco');

const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const msg = (type, content, extra = {}) => JSON.stringify({ type, cwd: '/tmp', timestamp: '2026-12-29T10:00:00Z', message: { content }, ...extra });
const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vxm-'));
  t.after(() => fs.rmSync(d, { recursive: true }));
  return d;
};
function chats(dir, list) {
  fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
  list.forEach((lines, i) => {
    const f = path.join(dir, 'p', `${id(i)}.jsonl`);
    fs.writeFileSync(f, lines.join('\n') + '\n' + ' '.repeat(700));
    const at = Date.now() / 1000 - i * 60;
    fs.utimesSync(f, at, at);
  });
}
const search = (base, query) =>
  new Promise((resolve) => {
    const hits = [];
    buscar({ base, query, onHits: (h) => hits.push(...h), onDone: (r) => resolve({ hits, ...r }) });
  });

test('buscar: sin acentos, todas las palabras en un mensaje, sin herramientas ni avisos del sistema', async (t) => {
  const dir = tmp(t);
  chats(dir, [
    [msg('user', 'arreglá la Cotización de Ñandú "urgente"'), JSON.stringify({ type: 'ai-title', aiTitle: 'Ñandú' })],
    [msg('user', [{ type: 'tool_result', content: 'cotizacion nandu' }])],
    [msg('assistant', [{ type: 'text', text: 'la cotización salió' }]), msg('assistant', [{ type: 'text', text: 'y el ñandú también' }])],
    [msg('user', '<system-reminder>cotizacion nandu</system-reminder>hola')],
    [msg('user', 'cotizacion nandu', { isCompactSummary: true })],
  ]);
  const r = await search(dir, 'NANDU cotizacion');
  assert.deepEqual(r.hits.map((h) => h.id), [id(0)]);
  assert.equal(r.hits[0].title, 'Ñandú');
  assert.match(r.hits[0].text, /Cotización/);
  assert.equal(r.total, 5);
  assert.equal((await search(dir, '"urgente"')).hits.length, 1);
  assert.equal((await search(dir, 'a.*b [x')).hits.length, 0);
  assert.equal((await search(dir, ' ')).n, 0);
});

test('ficha: título, carpeta y última respuesta', async (t) => {
  const dir = tmp(t);
  chats(dir, [[msg('user', 'primer pedido'), msg('assistant', [{ type: 'text', text: 'listo' }]), msg('assistant', [{ type: 'tool_use', name: 'Bash' }])]]);
  const f = await ficha((await listar(dir))[0]);
  assert.deepEqual([f.title, f.cwd, f.last], ['primer pedido', '/tmp', 'listo']);
});

test('tags de prod: orden numérico y commit del tag anotado', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const out = `${a}\trefs/tags/prod-20261229-10\n${a}\trefs/tags/prod-20261229-9\n${b}\trefs/tags/prod-20261229-9^{}\n${a}\trefs/tags/otro\n`;
  assert.deepEqual(leerTags(out).map((t) => [t.tag, t.sha]), [['prod-20261229-9', b], ['prod-20261229-10', a]]);
});

test('resumen: lo de hoy y lo que entró en cada salida a prod', async (t) => {
  const dir = tmp(t);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { stdio: 'pipe' });
  const repo = path.join(dir, 'repos/vectra/be');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', repo);
  // un worktree del mismo repo no cuenta dos veces
  fs.mkdirSync(path.join(dir, 'repos/vectra-wt/be-x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'repos/vectra-wt/be-x/.git'), 'gitdir: x');
  const day = new Date().toLocaleDateString('sv').replace(/-/g, '');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'uno');
  git(repo, 'tag', 'prod-20200101-1');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'dos');
  git(repo, 'tag', `prod-${day}-1`);
  const base = path.join(dir, 'chats');
  chats(base, [[msg('user', 'hoy')], [msg('user', 'viejo')]]);
  fs.utimesSync(path.join(base, 'p', `${id(1)}.jsonl`), 1e9, 1e9);
  const r = await resumen({ projects: base, reposDir: path.join(dir, 'repos') });
  assert.deepEqual(r.chats.map((c) => c.title), ['hoy']);
  assert.deepEqual(r.prod, [{ repo: 'be', tags: [{ tag: `prod-${day}-1`, subjects: ['dos'] }] }]);
  assert.deepEqual(r.failed, []);
});

test('disco: tamaños de docker y cuándo avisa', () => {
  assert.equal(bytesDe('14.6GB (58%)'), 14.6e9);
  assert.equal(bytesDe('0B'), 0);
  const it = leerDocker('{"Type":"Images","Size":"25GB","Reclaimable":"14.6GB (58%)"}\nbasura\n{"Type":"Containers","Size":"0B","Reclaimable":"0B"}\n');
  assert.deepEqual(it.map((x) => [x.id, x.bytes, x.reclaim]), [['docker-Images', 25e9, 14.6e9]]);
  assert.ok(poco({ pct: 94, free: 90e9 }) && poco({ pct: 50, free: 20e9 }) && !poco({ pct: 80, free: 90e9 }));
});

test('hook: con una reunión encima, subir a prod pregunta; leer no', (t) => {
  const dir = tmp(t);
  const out = path.join(dir, 'reuniones.json');
  const meeting = (min) => fs.writeFileSync(out, JSON.stringify({ ts: Date.now(), reuniones: [[Date.now() + min * 60000, Date.now() + (min + 30) * 60000]] }));
  const run = (command) => {
    const r = spawnSync('python3', [path.join(__dirname, '../bin/vx-taller-hook')], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { PATH: process.env.PATH, VX_AGENDA_OUT: out, VX_TALLER_PORT: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
  };
  const sube = [
    'git tag prod-20261229-7 abc',
    'git -C x tag -a prod-20261229-7 -m x',
    'cd a && git push origin prod-20261229-7',
    'git push origin refs/tags/prod-20261229-7',
    'vx prod be --si abc123',
    'cd x; vx prod fa --hasta prod --si a1',
    'bash infra/scripts/manual-deploy-int.sh',
    "curl -X POST -H 'a: b' 'https://g/api/v4/projects/1/repository/tags?tag_name=prod-20261229-7&ref=a'",
  ];
  const lee = [
    'git log prod-20261229-1..main',
    "git tag -l 'prod-20261229-*'",
    'git tag --list prod-20261229-1',
    'git tag --sort=-creatordate | rg prod-20261229',
    "git ls-remote --tags origin 'prod-20261229-*'",
    'vx prod be',
    "rg 'vx prod be --si' docs",
    'git push origin feat/x && git log prod-20261229-1',
    'curl https://g/repository/tags?search=prod-20261229',
    'cat x/vx-deploy-prod.sh',
  ];
  meeting(10);
  for (const c of sube) {
    const h = run(c);
    assert.equal(h.permissionDecision, 'ask', c);
    assert.match(h.permissionDecisionReason, /reunión a las .*sube a prod/, c);
  }
  for (const c of lee) assert.equal(run(c).permissionDecision, undefined, c);
  meeting(120);
  assert.equal(run(sube[0]).permissionDecision, undefined);
  fs.rmSync(out);
  assert.equal(run(sube[0]).permissionDecision, undefined);
});
