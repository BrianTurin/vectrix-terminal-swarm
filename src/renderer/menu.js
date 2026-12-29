// ---------- menú contextual (click derecho) en sesiones, sesiones de otras terminales y subagentes ----------
// Lo que cierra o borra pide un segundo click en el mismo ítem.
(() => {
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.hidden = true;
  document.body.appendChild(menu);
  let armedEl = null;

  const copy = (text) => navigator.clipboard.writeText(text).catch(() => {});
  const shq = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${String(p).replace(/'/g, `'\\''`)}'`);
  function hide() {
    menu.hidden = true;
    armedEl = null;
  }
  function show(x, y, items) {
    menu.replaceChildren(
      ...items.map((it) => {
        if (it === '-') {
          const hr = document.createElement('div');
          hr.className = 'ctx-sep';
          return hr;
        }
        const b = document.createElement('button');
        b.className = 'ctx-item' + (it.danger ? ' danger' : '');
        b.textContent = it.label;
        b.disabled = !!it.disabled;
        b.onclick = async (e) => {
          e.stopPropagation();
          if (it.confirm && armedEl !== b) {
            armedEl = b;
            b.classList.add('armed');
            b.textContent = it.confirm;
            return;
          }
          hide();
          await it.run();
        };
        return b;
      }),
    );
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, innerWidth - r.width - 6)}px`;
    menu.style.top = `${Math.min(y, innerHeight - r.height - 6)}px`;
  }

  function consoleItems(id) {
    const s = S.get(id);
    if (!s) return [];
    const li = document.querySelector(`#session-list .session[data-id="${id}"]`);
    return [
      { label: 'Abrir', run: () => select(id) },
      { label: 'Renombrar', run: () => li && startRename(li, id) },
      s.meta.running ? { label: 'Detener', confirm: '¿Detener? click de nuevo', danger: true, run: () => vx.stop(id) } : { label: 'Reanudar', run: () => resume(id) },
      ...(s.meta.running && !isShown(id) ? [{ label: 'Pausar (libera memoria)', run: () => pauseSession(id) }] : []),
      ...(s.meta.running ? [{ label: 'Seguir en el celular…', run: () => window.vxCelular.una(id) }] : []),
      ...(id !== activeId && !(panes && panes.includes(id)) ? [{ label: 'Abrir al lado', run: () => toggleSplit(id) }] : []),
      ...(panes ? [{ label: 'Cerrar la vista dividida', run: () => toggleSplit() }] : []),
      ...(order.some((x) => x !== id && !S.get(x).meta.running)
        ? [{ label: 'Reanudar todas las cerradas', run: async () => { for (const x of order.filter((y) => !S.get(y).meta.running)) await resume(x, { focus: false }); } }]
        : []),
      '-',
      { label: 'Copiar ID de la conversación', run: () => copy(s.meta.claudeSessionId) },
      { label: 'Copiar comando para reanudar', run: () => copy(`cd ${shq(s.meta.cwd)} && claude --resume ${s.meta.claudeSessionId}`) },
      { label: 'Copiar carpeta', run: () => copy(s.meta.cwd) },
      { label: 'Abrir carpeta', run: () => vx.openPath(s.meta.cwd) },
      '-',
      s.meta.running
        ? { label: 'Detener y quitar de la lista', confirm: '¿Seguro? click de nuevo', danger: true, run: () => removeSession(id) }
        : { label: 'Quitar de la lista', confirm: '¿Seguro? click de nuevo', danger: true, run: () => removeSession(id) },
    ];
  }

  function extItems(id) {
    const a = TALLER_BY_ID.get(id);
    if (!a) return [];
    return [
      { label: 'Ver conversación', run: () => window.vxExt?.open(id) },
      { label: 'Traer a la consola', confirm: 'Se cierra allá · click de nuevo', run: () => adopt(id) },
      '-',
      { label: 'Copiar ID de la conversación', run: () => copy(id) },
      { label: 'Copiar comando para reanudar', run: () => copy(`cd ${shq(a.cwd)} && claude --resume ${id}`) },
      { label: 'Copiar carpeta', run: () => copy(a.cwd) },
      { label: 'Abrir carpeta', run: () => vx.openPath(a.cwd) },
      '-',
      {
        label: 'Cerrar sesión (en la otra terminal)',
        confirm: '¿Cerrarla? click de nuevo',
        danger: true,
        run: async () => {
          const r = await vx.killExternal(id);
          toast(r?.error || 'Sesión cerrada · la conversación queda guardada');
        },
      },
    ];
  }

  function subItems(parent, agentId) {
    const sub = (TALLER_BY_ID.get(parent)?.subagents || []).find((x) => x.agentId === agentId);
    return [
      { label: 'Ver conversación del subagente', run: () => window.vxExt?.open(parent, agentId) },
      { label: 'Ver la sesión que lo lanzó', run: () => {
        const own = [...S.values()].find((s) => s.meta.claudeSessionId === parent);
        own ? select(own.meta.id) : window.vxExt?.open(parent);
      } },
      '-',
      { label: 'Copiar descripción', disabled: !sub, run: () => copy(sub?.description || '') },
    ];
  }

  async function adopt(id) {
    const r = await vx.adopt(id, termSize());
    if (r?.error) return toast(r.error);
    window.vxExt?.close();
    addSession(r.meta);
    render();
  }

  // click derecho en la terminal: copiar, pegar, buscar y tamaño de letra
  function termItems() {
    const s = S.get(activeId);
    if (!s?.term) return [];
    const sel = s.term.getSelection();
    return [
      { label: 'Copiar', disabled: !sel, run: () => copy(sel) },
      { label: 'Pegar', disabled: !s.meta.running, run: () => navigator.clipboard.readText().then((t) => t && s.term.paste(t)).catch(() => {}).finally(() => s.term.focus()) },
      { label: 'Seleccionar todo', run: () => s.term.selectAll() },
      '-',
      { label: 'Buscar…', run: () => openSearch() },
      { label: 'Letra más grande', run: () => setFontSize(fontSize + 1) },
      { label: 'Letra más chica', run: () => setFontSize(fontSize - 1) },
      '-',
      { label: 'Atajos', run: () => showShortcuts() },
    ];
  }

  document.addEventListener('contextmenu', (e) => {
    const sub = e.target.closest('.sub[data-agent]');
    const ext = !sub && e.target.closest('#ext-list [data-ext]');
    const own = !sub && !ext && e.target.closest('#session-list .session[data-id]');
    const term = !sub && !ext && !own && e.target.closest('.term.active');
    if (!sub && !ext && !own && !term) return hide();
    e.preventDefault();
    const items = sub ? subItems(sub.dataset.parent, sub.dataset.agent) : ext ? extItems(ext.dataset.ext) : own ? consoleItems(own.dataset.id) : termItems();
    if (items.length) show(e.clientX, e.clientY, items);
  });
  addEventListener('mousedown', (e) => !(e.target instanceof Node && menu.contains(e.target)) && hide(), true);
  addEventListener('keydown', (e) => e.key === 'Escape' && hide(), true);
  addEventListener('blur', hide);
  addEventListener('resize', hide);
})();
