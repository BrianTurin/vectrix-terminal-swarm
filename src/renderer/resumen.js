// ---------- resumen del día ----------
(() => {
  $('sb-day').onclick = open;
  const h3 = (t) => Object.assign(document.createElement('h3'), { textContent: t });
  const p = (t) => Object.assign(document.createElement('p'), { className: 'ag-note', textContent: t });

  function chatRow(c) {
    const own = [...S.values()].find((s) => s.meta.claudeSessionId === c.id);
    const live = TALLER_BY_ID.get(c.id);
    const el = document.createElement('div');
    el.className = `pend-card${own ? ` st-${own.state}` : ''}`;
    el.innerHTML = '<div class="pc-top"><button class="pc-name" title="Abrir la conversación"></button><span class="ag-time"></span></div><div class="pc-detail rd-last"></div>';
    el.querySelector('.pc-name').textContent = c.title || '(sin título)';
    el.querySelector('.pc-name').onclick = () => {
      dialogClose?.(false);
      window.vxBuscar.abrir(c);
    };
    const r = live?.rastro;
    el.querySelector('.ag-time').textContent = [r?.ticket, r?.tokens ? `${fmtTok(r.tokens)} tokens` : '', own && needsYou(own) ? 'te espera' : own?.state === 'working' ? 'trabajando' : hhmmOf(c.mtime)].filter(Boolean).join(' · ');
    el.querySelector('.rd-last').textContent = c.last || '';
    return el;
  }
  const hhmmOf = (t) => new Date(t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

  function prodRow(r) {
    const el = document.createElement('div');
    el.className = 'rd-prod';
    // lo último primero; las correcciones de la revisión automática no dicen qué cambió
    const subjects = [...new Set(r.tags.toReversed().flatMap((t) => t.subjects))].filter((s) => !/correcciones de revisión/i.test(s));
    const head = document.createElement('div');
    head.className = 'rd-repo';
    head.append(Object.assign(document.createElement('b'), { textContent: r.repo }), Object.assign(document.createElement('span'), { className: 'ag-time', textContent: r.tags.map((t) => t.tag.replace(/^prod-\d+/, '')).join(' ') }));
    el.append(head);
    const ul = document.createElement('ul');
    for (const s of subjects.slice(0, 8)) ul.appendChild(Object.assign(document.createElement('li'), { textContent: s }));
    if (subjects.length > 8) ul.appendChild(Object.assign(document.createElement('li'), { textContent: `y ${subjects.length - 8} más` }));
    if (!r.tags.some((t) => t.subjects.length)) ul.appendChild(Object.assign(document.createElement('li'), { textContent: 'Sin detalle: esos commits no están bajados en esta PC' }));
    el.append(ul);
    return el;
  }

  async function open() {
    const body = document.createElement('div');
    body.className = 'ag-body rd-body';
    body.append(p('Juntando lo de hoy…'));
    openDialog({ title: `Hoy, ${new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}`, body, ok: 'Cerrar', cancel: '' });
    const r = await vx.resumen();
    if (!body.isConnected) return;
    if (r.error) return body.replaceChildren(p(`No se pudo armar: ${r.error}`));
    const wait = order.map((id) => S.get(id)).filter(needsYou);
    const out = [];
    if (wait.length) {
      const b = Object.assign(document.createElement('button'), { className: 'primary', textContent: wait.length === 1 ? 'Te espera 1 sesión: contestarla' : `Te esperan ${wait.length} sesiones: contestarlas` });
      b.onclick = () => {
        dialogClose?.(false);
        window.vxPend.toggle();
      };
      out.push(b);
    }
    out.push(h3('Salió a prod'), ...(r.prod.length ? r.prod.map(prodRow) : [p('Nada por ahora.')]));
    if (r.failed.length) out.push(p(`Sin respuesta del servidor de git: ${r.failed.join(', ')}`));
    out.push(h3(`Conversaciones de hoy (${r.chats.length})`), ...r.chats.map(chatRow));
    body.replaceChildren(...out);
  }
  window.vxResumen = { open };
})();
