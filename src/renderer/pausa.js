// ---------- pausar sesiones quietas ----------
// Cada Claude abierto son ~250 MB aunque no haga nada. Pausar lo cierra y al entrar vuelve con la misma
// conversación. Main se asegura de que no tenga nada en marcha; acá se mira que no haya un mensaje a medio escribir.
const PAUSA_DEF = 6; // horas sin actividad; 0 = nunca sola

function screenRows(term) {
  const b = term.buffer.active;
  const out = [];
  for (let y = b.baseY; y < b.baseY + term.rows; y++) out.push(b.getLine(y));
  return out.filter(Boolean);
}
// con salida sin escribir la pantalla es vieja: se escribe y se contesta "no sé" (el que pregunta vuelve a mirar)
const vieja = (s) => s.salida.hay() && (s.salida.soltar(), true);
const screenLines = (s) => (s.term && !vieja(s) ? screenRows(s.term).map((l) => l.translateToString(true)) : []);
function draftOf(s) {
  if (!s.term || vieja(s)) return null;
  return hayBorrador(
    screenRows(s.term).map((l) => {
      const row = [];
      for (let x = 0; x < l.length; x++) {
        const c = l.getCell(x);
        if (c.getWidth()) row.push({ ch: c.getChars() || ' ', dim: !!c.isDim() });
      }
      return row;
    }),
  );
}

async function pauseSession(id, { auto = false } = {}) {
  const s = S.get(id);
  if (!s?.meta.running) return false;
  const draft = draftOf(s);
  if (draft !== false) {
    if (!auto) toast(draft ? 'Tiene un mensaje sin enviar: no la pausé' : 'Tiene algo abierto en pantalla: no la pausé');
    return false;
  }
  const r = await vx.sleep(id);
  if (r?.error) {
    if (!auto) toast(`No la pausé: ${r.error.charAt(0).toLowerCase()}${r.error.slice(1)}`);
    return false;
  }
  s.asleep = true;
  render();
  return true;
}

setInterval(async () => {
  const h = Number(prefs.get('pausaHoras', PAUSA_DEF));
  if (!h) return;
  for (const id of [...order]) {
    const s = S.get(id);
    if (!s || computeState(s) !== 'idle' || isShown(id) || Date.now() - (s.meta.lastActivity || 0) < h * 3600000) continue;
    await pauseSession(id, { auto: true });
  }
}, 5 * 60 * 1000);

function choosePause() {
  const now = Number(prefs.get('pausaHoras', PAUSA_DEF));
  openPalette({
    placeholder: 'Pausar las sesiones quietas después de…',
    items: [2, 4, 6, 12, 24, 0].map((h) => ({
      name: h ? `${h} horas sin actividad` : 'Nunca (sólo a mano)',
      hint: '',
      tag: h === now ? 'actual' : '',
      cls: 'act',
      run: () => {
        prefs.set('pausaHoras', h);
        toast(h ? `Las sesiones quietas se pausan a las ${h} horas y vuelven solas al entrar` : 'Las sesiones no se pausan solas');
      },
    })),
  });
}

// El latido de los puntos va por reloj y no por animación CSS: una animación infinita obliga a componer la ventana
// entera 60 veces por segundo mientras alguien trabaje (con 3 sesiones eran 2/3 del CPU de la consola).
setInterval(() => {
  const beat = windowFocused && [...S.values()].some((s) => s.state === 'working' || s.state === 'permission');
  for (const id of ['session-list', 'ext-list']) $(id).classList.toggle('beat', beat && !$(id).classList.contains('beat'));
}, 800);
