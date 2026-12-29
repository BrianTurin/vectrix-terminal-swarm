// ---------- te necesitan (Ctrl+Shift+E): todo lo que espera por vos, contestable desde un solo lugar ----------
(() => {
  const box = document.createElement('aside');
  box.className = 'pend';
  box.hidden = true;
  box.innerHTML = '<div class="pend-head"><span>Te necesitan</span><span class="count"></span><button class="foot-more" data-x title="Cerrar (Esc)">cerrar</button></div><div class="pend-list"></div>';
  document.querySelector('.stage').appendChild(box);
  const list = box.querySelector('.pend-list');
  const cards = new Map(); // clave -> tarjeta (se conservan: no se pierde lo que estás escribiendo)
  let poll = null;

  const button = (label, cls, run) => {
    const b = Object.assign(document.createElement('button'), { className: cls, textContent: label });
    b.onclick = run;
    return b;
  };

  function card(key) {
    const el = document.createElement('div');
    el.className = 'pend-card';
    el.innerHTML = '<div class="pc-top"><span class="s-dot"></span><button class="pc-name" title="Ir a la sesión"></button><span class="pc-tag"></span></div><div class="pc-detail"></div><div class="pc-q"></div><div class="pc-opts"></div><div class="pc-reply" hidden><textarea rows="2" spellcheck="false" placeholder="Responder…"></textarea><div class="pc-row"></div></div>';
    el.$ = Object.fromEntries(['name', 'tag', 'detail', 'q', 'opts', 'reply', 'row'].map((k) => [k, el.querySelector(`.pc-${k}`)]));
    cards.set(key, el);
    return el;
  }

  function answer(s, q, o) {
    // entre que se dibujó y el click pudo cambiar la pregunta: se manda sólo si en pantalla sigue la misma
    const now = leerPregunta(screenLines(s));
    if (!s.meta.running || !now || sigOf(now) !== sigOf(q)) return toast('Esa pregunta ya no está en pantalla'), sync();
    s.inputAt = Date.now();
    s.attention = false;
    vx.write(s.meta.id, String(o.n));
    render();
  }
  const sigOf = (q) => `${q.question}|${q.detail}|${q.options.map((o) => o.label).join('|')}`;

  function reply(s, el) {
    const ta = el.querySelector('textarea');
    const text = ta.value.trim();
    if (!text || !s.meta.running) return;
    if (draftOf(s) !== false) return toast('Esa sesión tiene algo escrito o abierto: contestale en su terminal');
    s.term.paste(text);
    s.inputAt = Date.now();
    s.attention = false;
    setTimeout(() => vx.write(s.meta.id, '\r'), 150);
    ta.value = '';
    render();
  }

  function fillOwn(el, s) {
    const lb = sessionLabels(s.meta);
    setText(el.$.name, lb.head);
    el.$.name.onclick = () => (select(s.meta.id), close());
    const q = leerPregunta(screenLines(s));
    const perm = permissionOf(s);
    setText(el.$.tag, q ? (perm ? STATE_LABEL.permission : 'pregunta') : STATE_LABEL[s.state]);
    const sig = q ? sigOf(q) : `sin|${s.state}`;
    if (el.sig === sig) return;
    el.sig = sig;
    el.$.opts.replaceChildren();
    el.$.reply.hidden = !!q || s.state !== 'attention';
    if (q) {
      setText(el.$.detail, q.detail);
      setText(el.$.q, q.question);
      const go = () => (select(s.meta.id), close());
      el.$.opts.append(...(q.multi ? [button('Elegir en la terminal', 'ghost', go)] : q.options.map((o) => button(o.free ? `${o.n}. ${o.label} (en la terminal)` : `${o.n}. ${o.label}`, 'ghost', o.free ? go : () => answer(s, q, o)))));
      return;
    }
    setText(el.$.detail, perm?.detail || lb.sub);
    setText(el.$.q, '');
    if (s.state !== 'attention') return el.$.opts.append(button('Ver en la terminal', 'ghost', () => (select(s.meta.id), close())));
    el.$.row.replaceChildren(
      button('Visto', 'ghost', () => ((s.attention = false), render())),
      button('Enviar', 'primary', () => reply(s, el)),
    );
    vx.transcript(s.meta.claudeSessionId).then((items) => {
      const last = (items || []).filter((m) => m.role === 'assistant').at(-1);
      if (last && el.sig === sig) setText(el.$.detail, last.text.length > 1200 ? `…${last.text.slice(-1200)}` : last.text);
    });
  }

  function sync() {
    if (box.hidden) return;
    const own = order.map((id) => S.get(id)).filter(needsYou).sort((a, b) => (a.state === 'permission' ? 0 : 1) - (b.state === 'permission' ? 0 : 1));
    const mine = new Set([...S.values()].map((s) => s.meta.claudeSessionId));
    const ext = [...TALLER_BY_ID.values()].filter((a) => a.activity?.waiting && !mine.has(a.id));
    const nodes = [];
    for (const s of own) {
      const el = cards.get(s.meta.id) || card(s.meta.id);
      el.className = `pend-card st-${s.state}`;
      fillOwn(el, s);
      nodes.push(el);
    }
    for (const a of ext) {
      const el = cards.get(a.id) || card(a.id);
      el.className = 'pend-card st-permission';
      setText(el.$.name, a.title || a.name);
      el.$.name.onclick = () => (window.vxExt?.open(a.id), close());
      setText(el.$.tag, 'en otra terminal');
      setText(el.$.detail, a.activity.detail || '');
      nodes.push(el);
    }
    for (const [k, el] of cards) if (!nodes.includes(el)) cards.delete(k);
    setText(box.querySelector('.count'), String(nodes.length));
    if (!nodes.length) nodes.push((box.none ??= Object.assign(document.createElement('div'), { className: 'pend-none', textContent: 'Nadie te está esperando.' })));
    reconcile(list, nodes);
  }

  function open() {
    if (document.body.matches('.view-taller, .view-fabrica')) setView('sesiones');
    box.hidden = false;
    for (const s of S.values()) s.state = computeState(s);
    sync();
    clearInterval(poll);
    poll = setInterval(sync, 1000); // la pregunta aparece en la terminal un instante después del aviso
    list.querySelector('.pc-opts button, textarea')?.focus();
  }
  function close() {
    if (box.hidden) return;
    box.hidden = true;
    clearInterval(poll);
    S.get(activeId)?.term?.focus();
  }
  box.querySelector('[data-x]').onclick = close;
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey) && e.target.tagName === 'TEXTAREA') {
      e.preventDefault();
      e.target.closest('.pend-card').querySelector('.pc-row .primary')?.click();
    } else return;
    e.stopPropagation();
  });
  window.vxPend = { sync, toggle: () => (box.hidden ? open() : close()) };
})();
