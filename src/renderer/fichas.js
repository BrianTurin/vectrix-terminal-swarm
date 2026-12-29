// Ficha de cada sesión: en qué ticket está y qué le falta, cruzando los repos donde editó (src/rastro.js) con el
// tablero de `vx`; y choques: dos sesiones vivas editando el mismo worktree. Puras: test/fichas.test.js.
((root, api) => (typeof module === 'object' ? (module.exports = api) : Object.assign(root, api)))(globalThis, (() => {
  const HORA = 3600000;
  const RANK = { develop: 0, main: 1, prod: 2 };
  const FALTA = ['falta main', 'falta prod', 'en prod'];

  function indexarTablero(data) {
    const byPath = new Map();
    const byKey = new Map();
    for (const t of data?.tickets || []) {
      byKey.set(t.clave, t);
      // un worktree puede figurar en más de un ticket: gana el que todavía no salió
      for (const r of t.raices || []) if (!r.principal && (!byPath.has(r.path) || r.etapa !== 'prod')) byPath.set(r.path, { t, r });
    }
    for (const r of data?.sueltas || []) if (!r.principal && !byPath.has(r.path)) byPath.set(r.path, { t: null, r });
    return { byPath, byKey };
  }

  function etapaDe(raices, t) {
    const sum = (k) => raices.reduce((a, r) => a + (r[k] || 0), 0);
    if (sum('sucios')) return ['sin commit', 'pend'];
    if (sum('sin_subir')) return ['sin subir', 'pend'];
    if (t?.mrs?.length) return ['MR abierta', 'curso'];
    const et = [...raices.map((r) => r.etapa), ...(raices.length ? [] : Object.values(t?.historia || {}))].filter((e) => e in RANK).map((e) => RANK[e]);
    if (et.length) {
      const min = Math.min(...et);
      return [FALTA[min], min === 2 ? 'listo' : 'curso'];
    }
    return [t ? t.estado.toLowerCase() : 'sin cambios', ''];
  }

  // texto: nombre y título de la sesión (puede nombrar el ticket)
  function fichaDe(rastro, texto, idx, now = Date.now()) {
    if (!idx) return null;
    const mine = (rastro?.roots || []).filter((r) => now - r.at < 24 * HORA).sort((a, b) => b.at - a.at).map((r) => idx.byPath.get(r.path)).filter(Boolean);
    const key = [rastro?.ticket, String(texto || '').match(/\bVX-\d+\b/i)?.[0].toUpperCase()].find((k) => k && idx.byKey.has(k));
    const t = key ? idx.byKey.get(key) : mine[0]?.t || null;
    if (!t && !mine.length) return null;
    const own = mine.filter((m) => m.t === t).map((m) => m.r);
    const [etapa, tono] = etapaDe(own.length ? own : t ? (t.raices || []).filter((r) => !r.principal) : [mine[0].r], t);
    return t ? { clave: t.clave, titulo: t.titulo, url: t.url, etapa, tono } : { clave: '', titulo: mine[0].r.rama, url: '', etapa, tono };
  }

  // list: [{ id, roots:[{path,at}] }] de sesiones vivas → Map id → [{ path, con:[ids] }]
  function choques(list, now = Date.now(), ventana = 3 * HORA) {
    const by = new Map();
    for (const s of list) for (const r of s.roots || []) if (now - r.at < ventana) by.set(r.path, [...(by.get(r.path) || []), s.id]);
    const out = new Map();
    for (const [path, ids] of by) if (ids.length > 1) for (const id of ids) out.set(id, [...(out.get(id) || []), { path, con: ids.filter((x) => x !== id) }]);
    return out;
  }

  return { indexarTablero, fichaDe, choques };
})());
