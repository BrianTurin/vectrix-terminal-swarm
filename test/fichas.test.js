const test = require('node:test');
const assert = require('node:assert');
const { indexarTablero, fichaDe, choques } = require('../src/renderer/fichas');
const raiz = (o) => ({ repo: 'backend', path: '/wt/be-x', rama: 'feat/x', sucios: 0, sin_subir: 0, etapa: null, principal: false, ...o });
const T = (o) => ({ clave: 'VX-9', titulo: 'Algo', estado: 'En curso', raices: [], mrs: [], historia: {}, url: 'https://j/VX-9', ...o });
const now = 1e12;
const roots = [{ path: '/wt/be-x', at: now - 1000 }];

test('ticket por el worktree editado, con lo que falta', () => {
  const f = (r, t) => fichaDe({ roots }, '', indexarTablero({ tickets: [T({ raices: [raiz(r)], ...t })] }), now).etapa;
  assert.equal(f({ sucios: 2 }), 'sin commit');
  assert.equal(f({ sin_subir: 1 }), 'sin subir');
  assert.equal(f({}, { mrs: [{ iid: 1 }] }), 'MR abierta');
  assert.equal(f({ etapa: 'develop' }), 'falta main');
  assert.equal(f({ etapa: 'main' }), 'falta prod');
  assert.equal(f({ etapa: 'prod' }), 'en prod');
  assert.equal(f({}), 'en curso');
});

test('el ticket nombrado gana; sin ticket muestra la rama; sin datos, nada', () => {
  const idx = indexarTablero({ tickets: [T(), T({ clave: 'VX-10', raices: [raiz({})] })], sueltas: [raiz({ path: '/wt/z', rama: 'chore/z', sucios: 1 })] });
  assert.equal(fichaDe({ roots }, 'arreglar VX-9', idx, now).clave, 'VX-9');
  assert.equal(fichaDe({ roots, ticket: 'VX-9' }, '', idx, now).clave, 'VX-9');
  assert.equal(fichaDe({ roots }, 'VX-999', idx, now).clave, 'VX-10');
  assert.deepEqual(fichaDe({ roots: [{ path: '/wt/z', at: now }] }, '', idx, now), { clave: '', titulo: 'chore/z', url: '', etapa: 'sin commit', tono: 'pend' });
  assert.equal(fichaDe(null, 'hola', idx, now), null);
  assert.equal(fichaDe({ roots: [{ path: '/wt/be-x', at: now - 3 * 86400000 }] }, '', idx, now), null);
});

test('choque: dos sesiones en el mismo worktree hace poco', () => {
  const m = choques([{ id: 'a', roots }, { id: 'b', roots }, { id: 'c', roots: [{ path: '/wt/be-x', at: now - 5 * 3600000 }] }], now);
  assert.deepEqual([...m.keys()], ['a', 'b']);
  assert.deepEqual(m.get('a'), [{ path: '/wt/be-x', con: ['b'] }]);
});
