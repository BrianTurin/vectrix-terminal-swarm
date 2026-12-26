// Vista Fábrica: los tickets en marcha, agrupados por a quién le toca. Los datos salen de `vx tablero --json`.
// Sólo lee: los botones abren Jira o la MR, o copian el comando. Con la vista cerrada no consulta nada.
(() => {
  const CADA = 60000;
  const COLS = [
    { id: 'vos', titulo: 'Te toca a vos', grupos: ['vos'], vacio: 'Nada espera por vos.' },
    { id: 'claude', titulo: 'Le toca a Claude', grupos: ['corriendo', 'claude'], vacio: 'Nada a medio hacer.' },
    { id: 'cola', titulo: 'Listos para tomar', grupos: ['cola'], vacio: 'Ningún ticket listo.' },
    { id: 'definir', titulo: 'Falta definir', grupos: ['definir'], vacio: 'Todo está definido.' },
  ];
  const root = document.getElementById('fabrica');
  let visible = false;
  let timer = null;
  let datos = null;
  let error = '';
  let cargando = false;

  // los textos vienen de Jira y GitLab: siempre textContent
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function boton(cls, text, fn, title) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = fn;
    if (title) b.title = title;
    return b;
  }

  function tarjeta(t) {
    const it = el('div', 'fb-item');
    const top = el('div', 'fb-top');
    top.append(boton('', t.clave, () => vx.openExternal(t.url), 'Abrir en Jira'));
    for (const m of t.mrs) top.append(boton('', `!${m.iid}`, () => vx.openExternal(m.url), `Abrir la MR de ${m.repo}`));
    if (t.comando) {
      const copiar = boton('fb-copy', 'Copiar comando', async () => {
        await navigator.clipboard.writeText(t.comando);
        copiar.textContent = 'Copiado';
        setTimeout(() => (copiar.textContent = 'Copiar comando'), 1500);
      }, t.comando);
      top.append(copiar);
    }
    const sub = t.subtareas ? ` · ${t.subtareas} ${t.subtareas === 1 ? 'subtarea' : 'subtareas'} en marcha` : '';
    it.append(top, el('div', 'fb-title', t.titulo), el('div', t.grupo === 'corriendo' ? 'fb-what fb-run' : 'fb-what', t.que + sub));
    return it;
  }

  function cabecera() {
    const h = el('div', 'fb-head');
    for (const [repo, r] of Object.entries(datos?.repos || {})) {
      const partes = [r.sin_main && `${r.sin_main} sin pasar a main`, r.tag && r.sin_prod && `${r.sin_prod} sin tag a prod`].filter(Boolean);
      if (!partes.length) continue;
      const c = el('span', 'fb-chip');
      c.append(el('b', '', repo), ` ${partes.join(', ')}`);
      h.append(c);
    }
    if (datos?.sueltas.length) {
      const nuevas = datos.sueltas.filter((r) => datos.ts - r.ts < 7 * 86400).length;
      h.append(el('span', '', `${nuevas} worktrees de esta semana sin ticket ni subir, ${datos.sueltas.length - nuevas} más viejos`));
    }
    if (error) h.append(el('span', 'fb-error', error));
    for (const e of datos?.errores || []) h.append(el('span', 'fb-error', e.slice(0, 160)));
    h.append(el('span', 'fb-space'));
    const hora = datos && new Date(datos.ts * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    h.append(el('span', '', cargando ? 'Leyendo Jira, GitLab y worktrees…' : hora ? `Leído ${hora}` : ''));
    const b = boton('ghost', 'Actualizar', cargar);
    b.disabled = cargando;
    h.append(b);
    return h;
  }

  function dibujar() {
    const scroll = [...root.querySelectorAll('.fb-list')].map((l) => l.scrollTop);
    const cols = el('div', 'fb-cols');
    for (const c of datos ? COLS : []) {
      const ts = c.grupos.flatMap((g) => datos.tickets.filter((t) => t.grupo === g));
      const col = el('div', `fb-col ${c.id}`);
      const h = el('h2', '', c.titulo);
      h.append(el('span', '', ts.length));
      const lista = el('div', 'fb-list');
      lista.append(...(ts.length ? ts.map(tarjeta) : [el('div', 'fb-void', c.vacio)]));
      col.append(h, lista);
      cols.append(col);
    }
    root.replaceChildren(cabecera(), cols);
    root.querySelectorAll('.fb-list').forEach((l, i) => (l.scrollTop = scroll[i] || 0));
  }

  async function cargar() {
    if (cargando) return;
    clearTimeout(timer);
    cargando = true;
    dibujar();
    try {
      const d = await vx.tablero();
      error = d.error || '';
      if (!d.error) datos = d; // si falla, queda la última lectura con su hora
    } catch (e) {
      error = String(e?.message || e);
    }
    cargando = false;
    if (!visible) return;
    dibujar();
    timer = setTimeout(cargar, CADA);
  }

  window.vxFabrica = {
    show(v) {
      if (v === visible) return;
      visible = v;
      root.hidden = !v;
      clearTimeout(timer);
      if (v) cargar();
    },
  };
})();
