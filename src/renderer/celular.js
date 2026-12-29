// ---------- seguir desde el celular (Remote Control de Claude Code) ----------
(() => {
  const NOTA = 'Mientras está conectada, la conversación se guarda en los servidores de Anthropic y la podés seguir y contestar desde la app de Claude, con tu misma cuenta. La primera vez, Claude te pide confirmarlo en la terminal.';

  // una sola sesión que ya está abierta: el comando se escribe en su terminal, así que tiene que estar libre
  async function una(id) {
    const s = S.get(id);
    if (!s?.meta.running || !s.term) return;
    if (s.state === 'working' || s.state === 'permission') return toast('Está ocupada: probá cuando termine');
    const ok = await openDialog({ title: 'Seguir en el celular', body: NOTA, ok: 'Conectar' });
    if (!ok || !s.meta.running) return;
    if (s.state === 'working' || draftOf(s) !== false) return toast('Tiene algo escrito o abierto: no la conecté');
    s.term.paste('/remote-control');
    s.inputAt = Date.now();
    setTimeout(() => vx.write(id, '\r'), 250);
    select(id);
  }

  async function todas() {
    const on = await vx.celular.get();
    if (on) {
      await vx.celular.set(false);
      return toast('Las sesiones que abras desde ahora no se conectan al celular. Las que ya están conectadas siguen hasta que las cierres.', 6000);
    }
    const ok = await openDialog({ title: 'Conectar al celular las sesiones nuevas', body: `Vale para las que abras o reanudes desde ahora. ${NOTA}`, ok: 'Activar' });
    if (!ok) return;
    await vx.celular.set(true);
    toast('Activado: las sesiones que abras o reanudes aparecen en la app de Claude', 5000);
  }
  window.vxCelular = { una, todas };
})();
