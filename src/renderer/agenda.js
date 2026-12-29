// ---------- agenda: próxima reunión arriba, avisos y calendarios conectados ----------
(() => {
  const chip = $('ag-chip');
  let st = { calendars: [], events: [] };
  let dlg = null; // cuerpo del diálogo abierto
  const hhmm = (t) => new Date(t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const isMeeting = (e) => !e.allDay && !e.free && e.end > e.start;
  const dayKey = (t) => new Date(t).toLocaleDateString('sv');
  function inText(ms) {
    const m = Math.ceil(ms / 60000);
    if (m < 60) return `en ${m} min`;
    return `en ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  }

  function draw() {
    const now = Date.now();
    const next = st.events.find((e) => isMeeting(e) && e.end > now && !(e.start <= now && st.events.some((x) => isMeeting(x) && x.start > now && x.start - now < 15 * 60000)));
    const live = next && next.start <= now;
    const left = next ? next.start - now : Infinity;
    const err = st.calendars.some((c) => c.error);
    chip.hidden = false;
    chip.className = `stat jump ag${live ? ' live' : left < 15 * 60000 ? ' soon' : ''}`;
    let text = 'Conectar calendario';
    if (st.calendars.length) text = err && !st.events.length ? 'Calendario sin conexión' : 'Sin reuniones hoy';
    if (next && (live || dayKey(next.start) === dayKey(now))) text = live ? `Ahora · ${next.title} · hasta ${hhmm(next.end)}` : `${hhmm(next.start)} · ${next.title} · ${inText(left)}`;
    else if (next && dayKey(next.start) === dayKey(now + 86400000)) text = `Mañana ${hhmm(next.start)} · ${next.title}`;
    setText(chip, text);
    chip.title = 'Ver la agenda';
  }

  function eventRow(e) {
    const now = Date.now();
    const li = document.createElement('div');
    li.className = 'ag-ev' + (e.start <= now && e.end > now && isMeeting(e) ? ' live' : '') + (isMeeting(e) ? '' : ' soft');
    const time = Object.assign(document.createElement('span'), { className: 'ag-time', textContent: e.allDay ? 'todo el día' : `${hhmm(e.start)}–${hhmm(e.end)}` });
    const name = Object.assign(document.createElement('span'), { className: 'ag-name', textContent: e.title + (e.pending ? ' · sin responder' : '') });
    li.append(time, name);
    if (e.link) li.append(Object.assign(document.createElement('button'), { className: 'primary', textContent: 'Entrar', onclick: () => vx.openExternal(e.link) }));
    return li;
  }

  function fill() {
    if (!dlg?.isConnected) return;
    const now = Date.now();
    const groups = new Map();
    for (const e of st.events) {
      const k = dayKey(Math.max(e.start, now));
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    const days = [...groups].slice(0, 3).flatMap(([k, evs]) => {
      const label = k === dayKey(now) ? 'Hoy' : k === dayKey(now + 86400000) ? 'Mañana' : new Date(`${k}T12:00`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
      return [Object.assign(document.createElement('h3'), { textContent: label }), ...evs.map(eventRow)];
    });
    if (st.calendars.length && !days.length) days.push(Object.assign(document.createElement('p'), { textContent: 'Nada en los próximos 7 días.' }));
    dlg.querySelector('.ag-days').replaceChildren(...days);
    dlg.querySelector('.ag-cals').replaceChildren(
      ...st.calendars.map((c) => {
        const row = document.createElement('div');
        row.className = 'ag-cal' + (c.error ? ' err' : '');
        row.append(
          Object.assign(document.createElement('span'), { className: 'ag-name', textContent: c.name }),
          Object.assign(document.createElement('span'), { className: 'ag-time', textContent: c.error || (c.at ? `al día ${hhmm(c.at)}` : 'cargando…') }),
          Object.assign(document.createElement('button'), {
            className: 'ghost',
            textContent: 'Quitar',
            onclick: async (ev) => {
              if (ev.target.textContent === 'Quitar') return (ev.target.textContent = '¿Seguro?');
              set(await vx.agenda.remove(c.id));
            },
          }),
        );
        return row;
      }),
    );
  }

  function open() {
    const body = document.createElement('div');
    body.className = 'ag-body';
    body.innerHTML = `<div class="ag-days"></div><h3>Calendarios</h3><div class="ag-cals"></div>
      <div class="ag-add"><input type="password" autocomplete="off" spellcheck="false" placeholder="Dirección secreta en formato iCal (termina en .ics)" /><button class="primary">Conectar</button></div>
      <p class="ag-note">En Google Calendar: Configuración → tu calendario → Integrar el calendario → <b>Dirección secreta en formato iCal</b>. Es sólo lectura y queda guardada en esta PC. A los agentes les llega nada más que el horario de la reunión, nunca el título.</p>`;
    const input = body.querySelector('input');
    const btn = body.querySelector('.ag-add button');
    btn.onclick = async () => {
      if (!input.value.trim()) return;
      btn.disabled = true;
      btn.textContent = 'Conectando…';
      const r = await vx.agenda.add(input.value);
      btn.disabled = false;
      btn.textContent = 'Conectar';
      if (r?.error) return toast(r.error);
      input.value = '';
      set(r);
      toast('Calendario conectado');
    };
    input.vxEnter = btn;
    dlg = body;
    openDialog({ title: 'Agenda', body, ok: 'Cerrar', cancel: '' });
    fill();
    if (!st.calendars.length) input.focus();
  }

  function set(x) {
    if (!x?.events) return;
    st = x;
    draw();
    fill();
  }
  chip.onclick = open;
  vx.on('agenda', set);
  vx.on('agenda:open', open);
  vx.on('agenda:soon', (e, min) => toast(min > 1 ? `En ${min} minutos: ${e.title}` : `Empieza ahora: ${e.title}`, 12000));
  vx.agenda.get().then(set);
  setInterval(draw, 15000);
  window.vxAgenda = { open };
})();
