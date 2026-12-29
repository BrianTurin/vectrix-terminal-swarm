const test = require('node:test');
const assert = require('node:assert');
const { leerPregunta, hayBorrador } = require('../src/renderer/pantalla');
const L = (s) => s.split('\n');

test('permiso de Bash', () => {
  const q = leerPregunta(L(`● Voy a correr los tests
──────────────────────────────────
 Bash command

   npm test
   Corre los tests

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for npm test commands
   3. No, and tell Claude what to do differently (esc)

 Esc to cancel · Tab to amend
`));
  assert.equal(q.question, 'Do you want to proceed?');
  assert.match(q.detail, /^Bash command\nnpm test/);
  assert.deepEqual(q.options.map((o) => o.n), [1, 2, 3]);
  assert.ok(q.options[0].on && !q.multi);
});

test('pregunta con descripciones y opción de texto libre', () => {
  const q = leerPregunta(L(`────────────
 ☐ Alcance

¿Qué hago con lo viejo?

❯ 1. Borrarlo (Recommended)
     No lo usa nadie
  2. Dejarlo
     Queda como está
  3. Type something.
────────────
  4. Chat about this

Enter to select · ↑/↓ to navigate · Esc to cancel`));
  assert.equal(q.question, '¿Qué hago con lo viejo?');
  assert.deepEqual(q.options.map((o) => o.free), [false, false, true, true]);
});

test('selección múltiple se marca', () => {
  assert.ok(leerPregunta(L('¿Cuáles?\n❯ 1. [ ] Uno\n  2. [✔] Dos')).multi);
});

test('una lista numerada de una respuesta no es una pregunta', () => {
  assert.equal(leerPregunta(L('● Pasos:\n  1. Uno\n  2. Dos\n\n────────\n❯ \n────────\n  ? for shortcuts')), null);
  assert.equal(leerPregunta(L('  1. Uno\n  2. Dos')), null);
  assert.equal(leerPregunta([]), null);
});

test('borrador: texto sí, sugerencia atenuada y caja vacía no', () => {
  const row = (t, dimFrom = Infinity) => [...t].map((ch, i) => ({ ch, dim: i >= dimFrom }));
  assert.equal(hayBorrador([row('────'), row('❯ hola'), row('────')]), true);
  assert.equal(hayBorrador([row('❯ mensaje viejo'), row('❯ ')]), false);
  assert.equal(hayBorrador([row('❯ corré los tests', 3)]), false);
  assert.equal(hayBorrador([row('nada')]), null);
});
