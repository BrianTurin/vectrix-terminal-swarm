// ---------- ir a… (Ctrl+Shift+P): buscar una sesión o una acción escribiendo ----------
// Con muchas sesiones Alt+N no alcanza y la lista hay que recorrerla con la vista: acá se escribe un
// pedazo del nombre, del título o de la carpeta y Enter. Sin texto, primero las que te necesitan.
let palette = null;
function paletteItems() {
  const rank = { permission: 0, attention: 1, working: 2, idle: 3, exited: 4 };
  const own = order
    .map((id, i) => ({ s: S.get(id), i }))
    .filter((x) => x.s && x.s.meta.id !== activeId)
    .sort((a, b) => (rank[a.s.state] ?? 3) - (rank[b.s.state] ?? 3) || (b.s.meta.lastActivity || 0) - (a.s.meta.lastActivity || 0))
    .map(({ s: x, i }) => {
      const l = sessionLabels(x.meta);
      return {
        name: l.head,
        hint: [l.sub, shortPath(x.meta.cwd), x.meta.branch].filter(Boolean).join(' · '),
        tag: STATE_LABEL[x.state] || '',
        cls: `st-${x.state}`,
        key: i < 9 ? `Alt ${i + 1}` : '',
        run: () => (x.meta.running ? select(x.meta.id) : (select(x.meta.id), resume(x.meta.id))),
      };
    });
  const ext = [...document.querySelectorAll('#ext-list > li[data-ext]')].map((li) => ({
    name: li.querySelector('.s-name')?.textContent || 'sesión',
    hint: ['otra terminal', li.querySelector('.s-cwd')?.textContent].filter(Boolean).join(' · '),
    tag: li.querySelector('.s-badge')?.textContent || '',
    cls: 'st-ext',
    run: () => li.click(),
  }));
  const closed = order.filter((id) => !S.get(id).meta.running);
  const inTaller = document.body.classList.contains('view-taller');
  const actions = [
    { name: 'Nueva sesión', key: 'Ctrl ⇧ T', run: openModal },
    { name: 'Buscar en todas las conversaciones…', key: 'Ctrl ⇧ G', run: () => window.vxBuscar.open() },
    { name: 'Resumen del día: qué se hizo y qué salió a prod', run: () => window.vxResumen.open() },
    { name: 'Disco: cuánto queda y qué lo ocupa', run: () => window.vxDisco.open() },
    { name: 'Celular: conectar o no las sesiones nuevas a la app de Claude', run: () => window.vxCelular.todas() },
    { name: 'Historial: abrir una conversación anterior…', run: openHistory },
    ...([...S.values()].filter((x) => x.meta.running).length > 1 ? [{ name: 'Mandar el mismo mensaje a varias sesiones…', run: openBroadcast }] : []),
    ...(closed.length > 1 ? [{ name: `Reanudar las ${closed.length} cerradas`, run: async () => { for (const id of closed) await resume(id, { focus: false }); } }] : []),
    { name: 'Te necesitan: ver y contestar lo que te espera', key: 'Ctrl ⇧ E', run: () => window.vxPend.toggle() },
    ...([...S.values()].some(needsYou) ? [{ name: 'Ir a la próxima que te espera', key: 'Ctrl ⇧ A', run: nextAttention }] : []),
    { name: panes ? 'Cerrar la vista dividida' : 'Dividir la vista: dos sesiones lado a lado', key: 'Ctrl ⇧ D', run: () => toggleSplit() },
    { name: inTaller ? 'Vista Sesiones' : 'Vista Agentes (3D)', run: () => setView(inTaller ? 'sesiones' : 'taller') },
    { name: 'Vista Fábrica (qué falta y a quién le toca)', run: () => setView('fabrica') },
    { name: 'Buscar en la terminal', key: 'Ctrl ⇧ F', run: openSearch },
    { name: 'Mostrar u ocultar el panel de sesiones', key: 'Ctrl ⇧ B', run: () => toggleSidebar() },
    { name: 'Agenda y calendarios', run: () => window.vxAgenda.open() },
    { name: 'Consumo de hoy por sesión…', run: openUsage },
    { name: 'Pausar las sesiones quietas…', run: choosePause },
    { name: 'Letra normal', key: 'Ctrl 0', run: () => setFontSize(FONT_DEFAULT) },
    {
      name: prefs.get('lazyResume', true) ? 'Al abrir la consola: reanudar todas las sesiones' : 'Al abrir la consola: reanudar sólo la activa (las demás al entrar)',
      run: () => {
        const on = !prefs.get('lazyResume', true);
        prefs.set('lazyResume', on);
        toast(on ? 'Al abrir la consola sólo arranca la sesión activa; las demás quedan en pausa hasta que entrás' : 'Al abrir la consola se reanudan todas las sesiones', 4200);
      },
    },
    {
      name: glOn ? 'Dibujar las terminales sin GPU (recomendado: la GPU se colgaba)' : 'Dibujar las terminales con GPU (WebGL; colgaba la GPU en esta PC)',
      run: () => {
        glOn = !glOn;
        prefs.set('webgl', glOn);
        repaintAll();
        toast(glOn ? 'Terminales con GPU (WebGL). Si la pantalla se rompe o se congela, volvé a apagarlo' : 'Terminales sin GPU', 4200);
      },
    },
    { name: 'Ver atajos', run: showShortcuts },
  ].map((a) => ({ ...a, hint: '', tag: 'acción', cls: 'act' }));
  return [...own, ...ext, ...actions];
}
function openPalette(custom) {
  if (palette) return;
  const back = document.createElement('div');
  back.className = 'modal-back palette-back';
  back.innerHTML =
    '<div class="modal palette"><input class="pal-input" autocomplete="off" spellcheck="false" /><ul class="folder-list pal-list"></ul><div class="pal-foot"><kbd>↑</kbd><kbd>↓</kbd> elegir · <kbd>Enter</kbd> ir · <kbd>Esc</kbd> cerrar</div></div>';
  document.body.appendChild(back);
  const input = back.querySelector('input');
  const ul = back.querySelector('ul');
  input.placeholder = custom?.placeholder || 'Ir a una sesión o acción…';
  const items = custom?.items || paletteItems();
  let shown = [];
  let at = 0;
  const close = () => {
    back.remove();
    palette = null;
  };
  const mark = () => {
    ul.querySelectorAll('.fl-item').forEach((li, i) => li.classList.toggle('sel', i === at));
    ul.querySelector('.fl-item.sel')?.scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = items.filter((it) => {
      const hay = `${it.name} ${it.hint} ${it.tag}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    at = Math.min(at, Math.max(0, shown.length - 1));
    ul.replaceChildren(
      ...shown.map((it, i) => {
        const li = document.createElement('li');
        li.className = `fl-item pal-item ${it.cls}`;
        li.dataset.i = i;
        li.innerHTML = '<span class="n"></span><span class="p"></span><span class="pal-tag"></span><span class="pal-key"></span>';
        li.children[0].textContent = it.name;
        li.children[1].textContent = it.hint;
        li.children[2].textContent = it.tag;
        li.children[3].textContent = it.key || '';
        return li;
      }),
    );
    if (!shown.length) ul.appendChild(Object.assign(document.createElement('li'), { className: 'fl-empty', textContent: 'Sin coincidencias' }));
    mark();
  };
  const go = (i) => {
    const it = shown[i];
    if (!it) return;
    close();
    S.get(activeId)?.term?.focus();
    it.run();
  };
  input.addEventListener('input', () => {
    at = 0;
    draw();
  });
  back.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      S.get(activeId)?.term?.focus();
    } else if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
      at = shown.length ? (at + 1) % shown.length : 0;
      mark();
    } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
      at = shown.length ? (at - 1 + shown.length) % shown.length : 0;
      mark();
    } else if (e.key === 'Enter') go(at);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  back.addEventListener('mousedown', (e) => {
    if (e.target === back) close();
  });
  ul.addEventListener('click', (e) => {
    const li = e.target.closest('.fl-item');
    if (li) go(+li.dataset.i);
  });
  palette = { close };
  draw();
  input.focus();
}

// Historial: conversaciones guardadas de Claude Code que no están en la lista (cerradas y quitadas, o
// de otra terminal ya cerrada), para retomarlas en una sesión nueva con todo su contexto.
async function openHistory() {
  const list = await vx.history();
  const own = new Set([...S.values()].map((x) => x.meta.claudeSessionId));
  const items = list
    .filter((h) => !own.has(h.id))
    .map((h) => {
      const live = TALLER_BY_ID.has(h.id);
      return {
        name: h.title || '(sin título)',
        hint: `${repoPath(h.cwd)} · ${ago(h.mtime) === 'ahora' ? 'recién' : 'hace ' + ago(h.mtime)}`,
        tag: live ? 'abierta en otra terminal' : h.size > 1e6 ? `${(h.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(h.size / 1024))} KB`,
        cls: live ? 'st-working' : 'act',
        run: async () => {
          if (live) return document.querySelector(`#ext-list > li[data-ext="${h.id}"]`)?.click();
          const meta = await vx.create({ cwd: h.cwd, name: '', resumeId: h.id, title: h.title, ...termSize() });
          if (!meta || meta.error) return toast(meta?.error || 'No se pudo abrir la conversación');
          addSession(meta);
        },
      };
    });
  if (!items.length) return toast('No hay conversaciones anteriores fuera de la lista');
  openPalette({ items, placeholder: 'Buscar una conversación anterior por título o carpeta…' });
}

// Tokens de hoy de cada sesión viva (con sus subagentes), de la que más gastó a la que menos.
function openUsage() {
  const list = [...TALLER_BY_ID.values()].filter((a) => a.rastro?.tokens).sort((a, b) => b.rastro.tokens - a.rastro.tokens);
  if (!list.length) return toast('Todavía no hay consumo leído de hoy');
  openPalette({
    placeholder: `Hoy: ${fmtTok(list.reduce((n, a) => n + a.rastro.tokens, 0))} tokens en ${list.length} sesiones (cuenta el contexto que se relee)`,
    items: list.map((a) => {
      const own = [...S.values()].find((s) => s.meta.claudeSessionId === a.id);
      return {
        name: titleOf(a.id),
        hint: a.ctx >= CTX_ALTO ? `contexto ${fmtTok(a.ctx)}: conviene /compact o /clear` : a.ctx ? `contexto ${fmtTok(a.ctx)}` : '',
        tag: fmtTok(a.rastro.tokens),
        cls: 'act',
        run: () => (own ? select(own.meta.id) : window.vxExt?.open(a.id)),
      };
    }),
  });
}

// El mismo mensaje a varias sesiones a la vez ("commiteá lo tuyo", "frená", "¿en qué estás?").
function openBroadcast() {
  const running = order.map((id) => S.get(id)).filter((x) => x.meta.running && x.term);
  if (!running.length) return toast('No hay sesiones abiertas');
  const body = document.createElement('div');
  body.className = 'bc';
  body.innerHTML = '<textarea rows="4" placeholder="Mensaje…" spellcheck="false"></textarea><div class="bc-head"><span>Sesiones</span><button class="foot-more" data-all>todas</button><button class="foot-more" data-none>ninguna</button></div><div class="bc-list"></div>';
  const ta = body.querySelector('textarea');
  const box = body.querySelector('.bc-list');
  for (const x of running) {
    const row = document.createElement('label');
    row.className = `bc-row st-${x.state}`;
    row.innerHTML = '<input type="checkbox" /><span class="n"></span><span class="t"></span>';
    row.firstChild.value = x.meta.id;
    row.firstChild.checked = x.state !== 'working' && x.state !== 'permission'; // las ocupadas, sólo si las tildás
    row.children[1].textContent = sessionLabels(x.meta).head;
    row.children[2].textContent = STATE_LABEL[x.state];
    box.appendChild(row);
  }
  const picked = () => [...box.querySelectorAll('input:checked')].map((i) => i.value);
  const sync = () => {
    const ok = body.vxOk;
    if (!ok) return;
    const n = picked().length;
    ok.textContent = n ? `Enviar a ${n}` : 'Enviar';
    ok.disabled = !n || !ta.value.trim();
  };
  body.addEventListener('input', sync);
  body.addEventListener('click', (e) => {
    const all = e.target.closest('[data-all]');
    if (!all && !e.target.closest('[data-none]')) return;
    box.querySelectorAll('input').forEach((i) => (i.checked = !!all));
    sync();
  });
  const res = openDialog({ title: 'Mismo mensaje a varias sesiones', body, ok: 'Enviar' });
  body.closest('.modal')?.querySelector('.hint')?.replaceChildren(...Object.assign(document.createElement('span'), { innerHTML: '<kbd>Ctrl</kbd><kbd>Enter</kbd> enviar · <kbd>Esc</kbd> cancelar' }).childNodes);
  sync();
  res.then((ok) => {
    const text = ta.value.trim();
    if (!ok || !text) return;
    const ids = picked();
    for (const id of ids) {
      const x = S.get(id);
      if (!x?.meta.running || !x.term) continue;
      x.term.paste(text); // respeta el pegado entre corchetes: los saltos de línea no envían a medias
      x.inputAt = Date.now();
      setTimeout(() => vx.write(id, '\r'), 150);
    }
    toast(`Enviado a ${ids.length} ${ids.length === 1 ? 'sesión' : 'sesiones'}`);
  });
}
