// ---------- subagentes de cada sesión ----------
// TALLER_BY_ID (arriba): presencia de todas las sesiones de la PC, con sus subagentes leídos de disco.
// cache: los <li> ya creados de esa lista; used: las claves que siguen vigentes en esta pasada
function subRows(claudeId, cache, used) {
  const subs = TALLER_BY_ID.get(claudeId)?.subagents || [];
  return subs.map((a) => {
    const key = `${claudeId}:${a.agentId}`;
    used.add(key);
    let li = cache.get(key);
    if (!li) {
      li = document.createElement('li');
      li.className = 'sub';
      li.dataset.parent = claudeId;
      li.dataset.agent = a.agentId;
      li.innerHTML = '<span class="sub-branch"></span><span class="s-dot"></span><span class="sub-name"></span><span class="sub-meta"></span>';
      li.$ = { name: li.querySelector('.sub-name'), meta: li.querySelector('.sub-meta') };
      cache.set(key, li);
    }
    li.classList.toggle('st-working', !!a.running);
    li.classList.toggle('st-done', !a.running);
    setText(li.$.name, a.description);
    setText(li.$.meta, `${a.type && a.type !== 'general-purpose' ? a.type + ' · ' : ''}${a.running ? 'trabajando' : 'terminó'} · ${ago(a.at)}`);
    const tip = `${a.description}\n${a.type || 'subagente'}${a.model ? ' · ' + a.model : ''}`;
    if (li.title !== tip) li.title = tip;
    return li;
  });
}
document.addEventListener('click', (e) => {
  const li = e.target.closest('.sub[data-agent]');
  if (li) window.vxExt?.open(li.dataset.parent, li.dataset.agent);
});

// ---------- sesiones abiertas en otras terminales ----------
// Todas las sesiones vivas de Claude Code de la PC (presencia del Taller) que no son de la consola.
// Se ven en solo lectura; "Traer a la consola" la cierra allá y la reanuda acá.
(() => {
  const list = $('ext-list');
  const view = $('ext-view');
  const log = $('ext-log');
  const note = $('ext-note');
  const btn = $('ext-adopt');
  let all = [];
  let ext = [];
  let current = null;
  let currentAgent = '';
  let poll = null;
  let armTimer = null;
  let lastSig = '';

  const stateOf = (a) => (a.activity?.waiting ? 'attention' : a.status === 'busy' ? 'working' : 'idle');
  const LABEL = { working: 'trabajando', attention: 'pide permiso', idle: 'lista' };
  const extEls = new Map(); // id de conversación -> li
  const extSubEls = new Map();

  function renderList() {
    const own = new Set([...S.values()].map((s) => s.meta.claudeSessionId));
    ext = all.filter((a) => !own.has(a.id)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    $('ext-head').hidden = !ext.length;
    setText($('ext-count'), String(ext.length));
    const used = new Set();
    const nodes = ext.flatMap((a) => {
      const st = stateOf(a);
      let li = extEls.get(a.id);
      if (!li) {
        li = document.createElement('li');
        li.dataset.ext = a.id;
        li.innerHTML =
          '<span class="s-dot"></span><span class="s-name"></span><span class="s-badge"></span><span class="s-title"></span><span class="s-meta"><span class="s-cwd"></span><span class="s-ago"></span></span>' + EXTRA_HTML;
        li.$ = Object.fromEntries(['name', 'badge', 'title', 'cwd', 'ago', 'key', 'stage', 'clash'].map((k) => [k, li.querySelector(`.s-${k}`)]));
        extEls.set(a.id, li);
      }
      const cls = `session ext st-${st}` + (a.id === current && !currentAgent ? ' active' : '');
      if (li.className !== cls) li.className = cls;
      setText(li.$.name, a.title || a.name);
      setText(li.$.badge, LABEL[st]);
      setText(li.$.title, a.title ? a.name : '');
      setText(li.$.cwd, cwdLabel(a.cwd));
      setText(li.$.ago, ago(a.activity?.at || a.updatedAt || a.startedAt));
      const tip = [a.title, a.name, shortPath(a.cwd), ...fillExtra(li, a.id, `${a.name} ${a.title}`), st === 'attention' ? a.activity?.detail : ''].filter(Boolean).join('\n');
      if (li.title !== tip) li.title = tip;
      return [li, ...subRows(a.id, extSubEls, used)];
    });
    for (const id of [...extEls.keys()]) if (!ext.some((a) => a.id === id)) extEls.delete(id);
    for (const k of [...extSubEls.keys()]) if (!used.has(k)) extSubEls.delete(k);
    reconcile(list, nodes);
    markSub();
    if (current && !all.some((a) => a.id === current)) close();
    else if (current) head();
  }
  // subagente que se está mirando (puede colgar de una sesión de la consola o de una de afuera)
  function markSub() {
    for (const x of document.querySelectorAll('.sub.active')) {
      if (x.dataset.parent !== current || x.dataset.agent !== currentAgent) x.classList.remove('active');
    }
    if (current && currentAgent) document.querySelector(`.sub[data-parent="${current}"][data-agent="${currentAgent}"]`)?.classList.add('active');
  }

  function head() {
    const a = all.find((x) => x.id === current);
    if (!a) return;
    const own = !ext.some((x) => x.id === current);
    const sub = currentAgent && (a.subagents || []).find((x) => x.agentId === currentAgent);
    const st = sub ? (sub.running ? 'working' : 'idle') : stateOf(a);
    $('ext-status').className = `sh-status st-${st}`;
    $('ext-status').textContent = sub ? (sub.running ? 'trabajando' : 'terminó') : LABEL[st];
    $('ext-title').textContent = sub ? sub.description : a.title || a.name;
    $('ext-cwd').textContent = sub
      ? `subagente${sub.type ? ' ' + sub.type : ''} de «${a.title || a.name}»`
      : `${shortPath(a.cwd)} · sesión ${a.name} · pid ${a.pid}`;
    $('ext-title').title = $('ext-title').textContent;
    btn.hidden = !!currentAgent || own;
    $('ext-banner').textContent = currentAgent
      ? 'Subagente · solo lectura, se actualiza sola'
      : 'Abierta en otra terminal · solo lectura, se actualiza sola';
  }

  async function load() {
    if (!current) return;
    const id = current;
    const agent = currentAgent;
    const items = await vx.transcript(id, agent || undefined);
    if (id !== current || agent !== currentAgent) return;
    const sig = items.length + '|' + (items.at(-1)?.text || '');
    if (sig === lastSig) return;
    lastSig = sig;
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    if (!items.length) {
      log.innerHTML = '<div class="ext-empty">Todavía no hay mensajes en esta sesión.</div>';
      return;
    }
    log.replaceChildren(
      ...items.map((m) => {
        const d = document.createElement('div');
        d.className = `ext-msg ${m.role}`;
        d.textContent = m.role === 'tool' ? `▸ ${m.text}` : m.text;
        return d;
      }),
    );
    if (atBottom || !log.dataset.seen) log.scrollTop = log.scrollHeight;
    log.dataset.seen = '1';
  }

  function disarm() {
    clearTimeout(armTimer);
    btn.classList.remove('armed');
    btn.textContent = 'Traer a la consola';
  }

  function open(id, agentId = '') {
    if (document.body.matches('.view-taller, .view-fabrica')) setView('sesiones');
    if (!sbar.hidden) closeSearch();
    current = id;
    currentAgent = agentId;
    lastSig = '';
    delete log.dataset.seen;
    log.replaceChildren();
    note.textContent = '';
    note.className = 'ext-note';
    disarm();
    view.hidden = false;
    document.body.classList.add('ext-on');
    renderList();
    load();
    clearInterval(poll);
    poll = setInterval(load, 2000);
  }

  function close() {
    if (!current) return;
    current = null;
    currentAgent = '';
    clearInterval(poll);
    disarm();
    view.hidden = true;
    document.body.classList.remove('ext-on');
    renderList();
    requestAnimationFrame(() => {
      fitActive();
      S.get(activeId)?.term?.focus();
    });
  }

  btn.onclick = async () => {
    if (!current) return;
    if (!btn.classList.contains('armed')) {
      // dos pasos: cierra el proceso de la otra terminal
      btn.classList.add('armed');
      btn.textContent = 'Confirmar';
      note.className = 'ext-note';
      note.textContent = 'Se cierra en la otra terminal y sigue acá con la misma conversación.';
      armTimer = setTimeout(() => {
        disarm();
        note.textContent = '';
      }, 6000);
      return;
    }
    disarm();
    btn.disabled = true;
    note.textContent = 'Cerrando la sesión de allá…';
    const r = await vx.adopt(current, termSize());
    btn.disabled = false;
    if (r?.error) {
      note.className = 'ext-note err';
      note.textContent = r.error;
      return;
    }
    close();
    addSession(r.meta);
    renderList();
    render();
  };

  list.addEventListener('click', (e) => {
    const li = e.target.closest('[data-ext]');
    if (li) open(li.dataset.ext);
  });
  // los subagentes de las sesiones de la consola cuelgan de la lista principal: se redibuja si cambian
  function setAll(l) {
    all = l || [];
    TALLER_BY_ID = new Map(all.map((a) => [a.id, a]));
    CLASH = choques(all.map((a) => ({ id: a.id, roots: a.rastro?.roots })));
    // una sesión de la consola pide permiso: se avisa una vez por pedido si no la estás mirando
    for (const s of S.values()) {
      const p = permissionOf(s);
      if (!p || s.permAt === p.at) continue;
      s.permAt = p.at;
      if (!isShown(s.meta.id) || !windowFocused) vx.notify(s.meta.id, `${sessionLabels(s.meta).head} pide permiso`, p.detail || shortPath(s.meta.cwd));
    }
    renderList();
    render();
  }
  vx.on('taller:state', setAll);
  vx.tallerState().then(setAll);
  setInterval(() => {
    renderList();
    render();
  }, 30000); // refresca los "hace X"
  window.vxExt = { open, close };
})();
