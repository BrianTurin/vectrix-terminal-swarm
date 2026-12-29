// ---------- barra de abajo: comandos de vx en marcha y cola de pesados ----------
(() => {
  const btn = $('sb-jobs');
  let st = { jobs: [], cola: '' };
  const dur = (t) => {
    const m = Math.floor((Date.now() - t) / 60000);
    return m < 1 ? 'recién' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  };
  const label = (j) => `vx ${j.cmd}${j.what ? ` ${j.what}` : ''}`;
  function owner(id) {
    const own = [...S.values()].find((s) => s.meta.claudeSessionId === id);
    if (own) return { name: sessionLabels(own.meta).head, go: () => select(own.meta.id) };
    const a = TALLER_BY_ID.get(id);
    return a ? { name: a.title || a.name, go: () => window.vxExt?.open(id) } : null;
  }
  function draw() {
    const { jobs, cola } = st;
    const parts = [];
    if (jobs.length) parts.push(jobs.length === 1 ? `${label(jobs[0])} · ${dur(jobs[0].since)}` : `${jobs.length} trabajos de vx`);
    if (cola?.used) parts.push(`cola ${cola.used}/${cola.total}${cola.waiting ? ' · hay espera' : ''}`);
    btn.hidden = !parts.length;
    btn.classList.toggle('warn', !!cola?.waiting);
    setText(btn, parts.join('  ·  '));
  }
  btn.onclick = () => {
    if (!st.jobs.length) return toast(`Cola de pesados: ${st.cola.used} de ${st.cola.total} cupos en uso${st.cola.waiting ? ', hay comandos esperando' : ''}`);
    openPalette({
      placeholder: 'Trabajos de vx en marcha: Enter va a la sesión que lo lanzó',
      items: st.jobs.map((j) => {
        const o = owner(j.session);
        return { name: label(j), hint: o?.name || 'fuera de una sesión', tag: dur(j.since), cls: 'st-working', run: () => o?.go() };
      }),
    });
  };
  vx.on('trabajos', (x) => {
    st = x;
    draw();
  });
  vx.trabajos();
  setInterval(draw, 30000);
})();
