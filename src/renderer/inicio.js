// ---------- init ----------
(async () => {
  await document.fonts.load("13px 'JetBrains Mono Variable'").catch(() => {});
  // con la intro en pantalla no se abre nada: arrancar varias sesiones de Claude a la vez la trababa
  await window.vxIntroGate;
  const list = await vx.list();
  for (const m of list) {
    const s = addSession(m, { focus: false });
    if (m.running) {
      s.replaying = true;
      const buf = await vx.buffer(m.id);
      s.term.write(buf, () => (s.replaying = false));
    }
  }
  const saved = await vx.getActive();
  if (order.length) select(S.has(saved) ? saved : order[0]);
  renderNow();
  // reabrir las sesiones que estaban abiertas cuando la app se cerró o la PC se cayó
  const reopen = list.filter((m) => m.open && !m.running).map((m) => m.id);
  if (S.has(saved) && reopen.includes(saved)) reopen.unshift(...reopen.splice(reopen.indexOf(saved), 1));
  // "abrir a demanda": sólo arranca la que estabas mirando; las demás quedan en pausa hasta que entrás
  const lazy = prefs.get('lazyResume', true);
  for (const id of reopen) {
    if (lazy && id !== activeId) {
      S.get(id).asleep = true;
      continue;
    }
    await resume(id, { focus: id === activeId });
    await new Promise((r) => setTimeout(r, 250));
  }
  if (lazy) render();
  if (activeId) select(activeId);
})();
tickClock();

// ---------- versión nueva ----------
(() => {
  const box = $('sb-update');
  const text = $('sb-update-text');
  const btn = $('sb-update-btn');
  const show = (u) => {
    if (!u?.count) return;
    text.textContent = `Versión nueva · ${u.count} cambio${u.count > 1 ? 's' : ''}`;
    box.title = u.commits.join('\n');
    box.hidden = false;
  };
  vx.on('update:available', show);
  vx.on('update:progress', (msg) => {
    text.textContent = msg;
    btn.hidden = true;
  });
  vx.updateLatest().then(show);
  btn.onclick = async () => {
    btn.disabled = true;
    text.textContent = 'Actualizando…';
    const r = await vx.updateApply();
    if (!r?.ok) {
      text.textContent = r?.error || 'No se pudo actualizar';
      btn.disabled = false;
      btn.textContent = 'Reintentar';
    }
  };
})();
