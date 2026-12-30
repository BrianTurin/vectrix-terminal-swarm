const test = require('node:test');
const assert = require('node:assert');
const { crearRetenida, RETENER_MAX } = require('../src/renderer/retenida');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test('visible: pasa todo en el momento', () => {
  const out = [];
  const r = crearRetenida((d) => out.push(d), 30);
  r.recibir('a', false);
  r.recibir('b', false);
  assert.deepEqual(out, ['a', 'b']);
});

test('oculta: junta, escribe una sola vez y no pierde ni desordena', async () => {
  const out = [];
  const r = crearRetenida((d) => out.push(d), 30);
  r.recibir('a', true);
  r.recibir('b', true);
  assert.ok(r.hay());
  assert.deepEqual(out, []);
  await espera(80);
  assert.deepEqual(out, ['ab']);
  assert.ok(!r.hay());
});

test('al volver a verse sale primero lo retenido', async () => {
  const out = [];
  const r = crearRetenida((d) => out.push(d), 30);
  r.recibir('a', true);
  r.recibir('b', false);
  assert.deepEqual(out, ['ab']);
  await espera(80);
  assert.deepEqual(out, ['ab']);
});

test('tiene tope y tirar descarta', async () => {
  const out = [];
  const r = crearRetenida((d) => out.push(d.length), 30);
  r.recibir('x'.repeat(RETENER_MAX + 1), true);
  assert.deepEqual(out, [RETENER_MAX + 1]);
  r.recibir('x', true);
  r.tirar();
  await espera(80);
  assert.equal(out.length, 1);
});
