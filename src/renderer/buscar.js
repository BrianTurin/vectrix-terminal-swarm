// ---------- buscar en todas las conversaciones (Ctrl+Shift+G) ----------
(() => {
  let run = 0; // cada búsqueda lleva su número: lo que llegue de una anterior se descarta
  let ui = null;

  async function abrir(h) {
    const own = [...S.values()].find((s) => s.meta.claudeSessionId === h.id);
    if (own) {
      select(own.meta.id);
      if (!own.meta.running) resume(own.meta.id);
      return;
    }
    if (TALLER_BY_ID.has(h.id)) return window.vxExt?.open(h.id);
    if (!h.cwd) return toast('Esa conversación no dice en qué carpeta estaba');
    const meta = await vx.create({ cwd: h.cwd, name: '', resumeId: h.id, title: h.title, ...termSize() });
    if (!meta || meta.error) return toast(meta?.error || 'No se pudo abrir la conversación');
    addSession(meta);
  }

  function open() {
    if (ui) return;
    const back = document.createElement('div');
    back.className = 'modal-back palette-back';
    back.innerHTML = '<div class="modal palette bq"><input class="pal-input" autocomplete="off" spellcheck="false" placeholder="¿Dónde hablamos de…? Buscar en todas las conversaciones" /><ul class="folder-list pal-list"></ul><div class="pal-foot"></div></div>';
    document.body.appendChild(back);
    const input = back.querySelector('input');
    const ul = back.querySelector('ul');
    const foot = back.querySelector('.pal-foot');
    let hits = [];
    let at = 0;
    let timer = null;

    const close = () => {
      if (!ui) return;
      run++;
      vx.buscarStop();
      clearTimeout(timer);
      back.remove();
      ui = null;
      S.get(activeId)?.term?.focus();
    };
    const mark = () => {
      ul.querySelectorAll('.fl-item').forEach((li, i) => li.classList.toggle('sel', i === at));
      ul.querySelector('.fl-item.sel')?.scrollIntoView({ block: 'nearest' });
    };
    const add = (h) => {
      const li = document.createElement('li');
      li.className = 'fl-item bq-item';
      li.dataset.i = hits.push(h) - 1;
      li.innerHTML = '<div class="bq-top"><span class="n"></span><span class="bq-when"></span></div><div class="bq-text"></div>';
      const when = ago(h.at);
      li.querySelector('.n').textContent = h.title || '(sin título)';
      li.querySelector('.bq-when').textContent = [h.n > 1 ? `${h.n} menciones` : '', when === 'ahora' ? 'recién' : `hace ${when}`].filter(Boolean).join(' · ');
      li.querySelector('.bq-text').textContent = `${h.role === 'user' ? 'Vos' : 'Claude'}: ${h.text}`;
      ul.appendChild(li);
    };
    const search = () => {
      const q = input.value.trim();
      const n = ++run;
      hits = [];
      at = 0;
      ul.replaceChildren();
      if (q.length < 3) {
        vx.buscarStop();
        return setText(foot, 'Escribí al menos 3 letras. Busca en lo que escribiste vos y en lo que contestó Claude.');
      }
      setText(foot, 'Buscando…');
      ui.onData = (id, r) => {
        if (id !== n || !ui) return;
        for (const h of r.hits || []) add(h);
        mark();
        if (r.error) return setText(foot, r.error);
        if (!r.done) return setText(foot, `Buscando… ${r.seen} de ${r.total} conversaciones`);
        setText(foot, !hits.length ? `Sin resultados en ${r.total} conversaciones` : r.seen < r.total ? `Las ${hits.length} más recientes. Agregá una palabra para afinar.` : `${hits.length} ${hits.length === 1 ? 'conversación' : 'conversaciones'} · Enter abre`);
      };
      vx.buscar(q, n);
    };
    const go = (i) => {
      const h = hits[i];
      if (!h) return;
      close();
      abrir(h);
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(search, 350);
    });
    back.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown' && hits.length) (at = (at + 1) % hits.length), mark();
      else if (e.key === 'ArrowUp' && hits.length) (at = (at - 1 + hits.length) % hits.length), mark();
      else if (e.key === 'Enter') go(at);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    back.addEventListener('mousedown', (e) => e.target === back && close());
    ul.addEventListener('click', (e) => {
      const li = e.target.closest('.fl-item');
      if (li) go(+li.dataset.i);
    });
    ui = { close };
    search();
    input.focus();
  }

  vx.on('buscar', (n, r) => ui?.onData?.(n, r));
  window.vxBuscar = { open, abrir };
})();
