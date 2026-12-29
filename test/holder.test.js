// Lo que puede hacer perder trabajo: la sesión tiene que sobrevivir a que la consola se vaya, y la lista guardada
// a un archivo roto. Usa el sostenedor de verdad con un shell en lugar de Claude.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { connect } = require('../src/sosten');
const almacen = require('../src/almacen');

const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) {
    const v = await fn();
    if (v) return v;
  }
  throw new Error('no pasó a tiempo');
};
function start(dir, script) {
  const sock = path.join(dir, 's.sock');
  const p = spawn(process.execPath, [path.join(__dirname, '../src/holder.js')], {
    stdio: 'ignore',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VX_HOLDER: JSON.stringify({ sock, shell: '/bin/sh', args: ['-c', script], cwd: dir, cols: 80, rows: 24 }) },
  });
  return { sock, p, open: () => until(() => fs.existsSync(sock) && connect(sock, 1000)) };
}

test('soltar la consola no corta la sesión y al volver está todo lo escrito', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = start(dir, 'echo listo; while read l; do echo "eco:$l"; done');
  t.after(() => h.p.kill());
  let a = await h.open();
  let out = a.buf;
  let exits = 0;
  a.proc.onData((d) => (out += d));
  a.proc.onExit(() => exits++);
  a.proc.write('uno\r');
  await until(() => out.includes('eco:uno'));
  a.proc.write('dos\r');
  a.proc.detach();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(exits, 0, 'soltarla no es que terminó');
  assert.equal(h.p.exitCode, null);
  const b = await h.open();
  assert.match(b.buf, /listo[\s\S]*eco:uno[\s\S]*eco:dos/);
  const end = new Promise((r) => b.proc.onExit(r));
  b.proc.kill();
  await end;
  await until(() => h.p.exitCode !== null && !fs.existsSync(h.sock));
});

test('avisa el código de salida y sin sostenedor devuelve null', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = start(dir, 'read l; exit 7');
  const a = await h.open();
  const end = new Promise((r) => a.proc.onExit(r));
  a.proc.write('ya\r');
  assert.equal((await end).exitCode, 7);
  assert.equal(await connect(path.join(dir, 'nada.sock'), 300), null);
});

test('lista guardada: ida y vuelta, archivo roto usa la copia, formato viejo', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, 'd/sessions.json');
  assert.deepEqual(almacen.load(f), { sessions: [], active: null });
  const m = { id: 'a', name: 'A', cwd: '/x', claudeSessionId: 'c', createdAt: 1, lastActivity: 2, open: true, running: true };
  almacen.save(f, [m], 'a');
  almacen.save(f, [m, { ...m, id: 'b', open: false }], 'b');
  const d = almacen.load(f);
  assert.deepEqual(d.sessions.map((s) => [s.id, s.open]), [['a', true], ['b', false]]);
  assert.equal(d.active, 'b');
  fs.writeFileSync(f, '{"sessions": [');
  assert.deepEqual(almacen.load(f).sessions.map((s) => s.id), ['a']);
  fs.writeFileSync(f, JSON.stringify([m]));
  assert.equal(almacen.load(f).sessions.length, 1);
});
