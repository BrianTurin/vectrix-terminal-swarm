const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { crearRastro } = require('../src/rastro');
const { vxCommand, trabajos } = require('../src/procesos');

test('tokens del día sin duplicar, repos, ticket, subagentes y lectura de sólo lo nuevo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vxr-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const f = path.join(dir, 'c.jsonl');
  const line = (id, content, ts = new Date().toISOString()) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, usage: { input_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 }, content } }) + '\n';
  fs.writeFileSync(f, line('m0', [], '2020-01-01T00:00:00Z') + line('m1', [{ type: 'text', text: 'á'.repeat(700000) }]) + line('m1', [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(repo, 'src/a.js') } }]));
  const r = crearRastro();
  await r.update('c', f);
  assert.equal(r.get('c').tokens, 116);
  assert.deepEqual(r.get('c').roots.map((x) => x.path), [repo]);
  // una línea a medio escribir se completa en la próxima lectura
  const l2 = line('m2', [{ type: 'tool_use', name: 'Bash', input: { command: 'vx jira tomar VX-380' } }]);
  fs.appendFileSync(f, l2.slice(0, 40));
  await r.update('c', f);
  assert.equal(r.get('c').tokens, 116);
  fs.appendFileSync(f, l2.slice(40));
  fs.mkdirSync(path.join(dir, 'c/subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'c/subagents/agent-1.jsonl'), line('s1', []));
  await r.update('c', f);
  assert.equal(r.get('c').tokens, 116 * 3);
  assert.equal(r.get('c').ticket, 'VX-380');
  r.keep(new Set());
  assert.equal(r.get('c'), null);
  fs.rmSync(dir, { recursive: true });
});

test('comandos de vx: reconoce, ignora consultas y muestra sólo el de afuera con su sesión', () => {
  assert.deepEqual(vxCommand(['python3', '/h/.local/bin/vx', 'subir', '/wt/fa-x', '--si']), { cmd: 'subir', what: 'fa-x' });
  assert.equal(vxCommand(['vx', 'subir', '.'], '/wt/be-x').what, 'be-x');
  assert.equal(vxCommand(['vx', 'cola', 'timeout', '100', 'npm', 'test']).what, 'npm test');
  assert.equal(vxCommand(['vx', 'cola']), null);
  assert.equal(vxCommand(['vx', 'repos']), null);
  assert.equal(vxCommand(['bash', '-c', 'vx subir x']), null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vxp-'));
  const mk = (pid, ppid, comm, argv) => {
    fs.mkdirSync(path.join(root, String(pid)));
    fs.writeFileSync(path.join(root, String(pid), 'stat'), `${pid} (${comm}) S ${ppid} ${'0 '.repeat(17)}5000 0`);
    fs.writeFileSync(path.join(root, String(pid), 'cmdline'), argv.join('\0'));
  };
  fs.writeFileSync(path.join(root, 'uptime'), '110.0 0');
  mk(10, 1, 'claude (x)', ['claude']);
  mk(11, 10, 'bash', ['bash']);
  mk(12, 11, 'python3', ['python3', '/b/vx', 'subir', '/wt/fa-x']);
  mk(13, 12, 'python3', ['python3', '/b/vx', 'checks', '/wt/fa-x']);
  assert.deepEqual(trabajos(new Map([[10, 'conv']]), { root, now: 1e6 }), [{ pid: 12, cmd: 'subir', what: 'fa-x', since: 1e6 - 60000, session: 'conv' }]);
  fs.rmSync(root, { recursive: true });
});
