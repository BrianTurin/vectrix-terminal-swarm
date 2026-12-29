// Agenda: próximas reuniones de Google Calendar (o cualquier calendario con dirección iCal).
// Se usa la "dirección secreta en formato iCal" de cada calendario: sólo lectura, sin login ni permisos.
// Esa dirección es una credencial: se guarda en la carpeta de datos con permisos 600 y nunca sale entera al renderer.
//
// Además deja un archivo con los horarios de las reuniones para los hooks de Claude (bin/vx-taller-hook). Va sin
// títulos a propósito: una invitación la puede mandar cualquiera y su texto no tiene que llegarle a un agente.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIA = 86400000;
const CADA = 5 * 60 * 1000;
const MAX_ICS = 25 * 1024 * 1024;
const AVISOS_MIN = [10, 1];

// ---------- lectura del .ics ----------
const unesc = (t) => t.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// "DTSTART;TZID=America/Argentina/Buenos_Aires:20261229T150000" → { name, params, value }
function parseLine(line) {
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name, ...ps] = line.slice(0, colon).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params = {};
  for (const p of ps) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

const fmts = new Map();
function wallAt(ms, tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmts.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
// hora de reloj (guardada como si fuera UTC) en una zona → instante real. Dos vueltas por los cambios de horario.
function toEpoch(wall, tz) {
  if (tz === 'UTC') return wall;
  let t = wall;
  for (let i = 0; i < 2; i++) t += wall - wallAt(t, tz);
  return t;
}
function validTz(tz, def) {
  if (!tz) return def;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return def;
  }
}

// → { wall, tz, allDay } (wall = hora de reloj en ms, como si fuera UTC)
function parseDate(value, params, defTz) {
  const m = String(value).match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/);
  if (!m) return null;
  const allDay = m[4] === undefined;
  return {
    wall: Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)),
    tz: m[7] ? 'UTC' : validTz(params.TZID, defTz),
    allDay,
  };
}
function parseDuration(v) {
  const m = String(v || '').match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * ((+(m[2] || 0) * 7 + +(m[3] || 0)) * DIA + (+(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000);
}

function parseIcs(text, localTz = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const cal = { name: '', events: [] };
  let defTz = localTz;
  let ev = null;
  let nested = 0; // VALARM dentro del evento: su DESCRIPTION no es la del evento
  for (const raw of lines) {
    const l = parseLine(raw);
    if (!l) continue;
    if (l.name === 'BEGIN') {
      if (l.value === 'VEVENT') ev = { attendees: [], exdates: [], rdates: [] };
      else if (ev) nested++;
      continue;
    }
    if (l.name === 'END') {
      if (l.value === 'VEVENT') {
        if (ev?.start && ev.uid) cal.events.push(ev);
        ev = null;
        nested = 0;
      } else if (ev) nested--;
      continue;
    }
    if (!ev) {
      if (l.name === 'X-WR-CALNAME') cal.name = unesc(l.value);
      else if (l.name === 'X-WR-TIMEZONE') defTz = validTz(l.value, defTz);
      continue;
    }
    if (nested) continue;
    if (l.name === 'UID') ev.uid = l.value;
    else if (l.name === 'SUMMARY') ev.title = unesc(l.value);
    else if (l.name === 'DESCRIPTION') ev.description = unesc(l.value);
    else if (l.name === 'LOCATION') ev.location = unesc(l.value);
    else if (l.name === 'STATUS') ev.status = l.value.toUpperCase();
    else if (l.name === 'TRANSP') ev.free = l.value.toUpperCase() === 'TRANSPARENT';
    else if (l.name === 'X-GOOGLE-CONFERENCE') ev.conference = l.value;
    else if (l.name === 'DTSTART') ev.start = parseDate(l.value, l.params, defTz);
    else if (l.name === 'DTEND') ev.end = parseDate(l.value, l.params, defTz);
    else if (l.name === 'DURATION') ev.duration = parseDuration(l.value);
    else if (l.name === 'RRULE') ev.rrule = l.value;
    else if (l.name === 'RECURRENCE-ID') ev.recurrenceId = parseDate(l.value, l.params, defTz);
    else if (l.name === 'EXDATE') ev.exdates.push(...l.value.split(',').map((v) => parseDate(v, l.params, defTz)).filter(Boolean));
    else if (l.name === 'RDATE') ev.rdates.push(...l.value.split(',').map((v) => parseDate(v, l.params, defTz)).filter(Boolean));
    else if (l.name === 'ATTENDEE') ev.attendees.push({ email: l.value.replace(/^mailto:/i, '').toLowerCase(), partstat: (l.params.PARTSTAT || '').toUpperCase() });
  }
  return cal;
}

// ---------- repeticiones ----------
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

// días (UTC 00:00) de un mes que pide la regla, en orden
function monthDays(y, m, r, defDay) {
  const n = daysIn(y, m);
  const out = new Set();
  if (r.bymonthday.length) for (const d of r.bymonthday) out.add(d > 0 ? d : n + 1 + d);
  if (r.byday.length) {
    const byDay = new Set();
    for (const { ord, wd } of r.byday) {
      const all = [];
      for (let d = 1; d <= n; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === wd) all.push(d);
      for (const d of ord ? [ord > 0 ? all[ord - 1] : all[all.length + ord]] : all) if (d) byDay.add(d);
    }
    if (r.bymonthday.length) {
      for (const d of [...out]) if (!byDay.has(d)) out.delete(d);
    } else for (const d of byDay) out.add(d);
  }
  if (!r.bymonthday.length && !r.byday.length) out.add(defDay);
  return [...out].filter((d) => d >= 1 && d <= n).sort((a, b) => a - b).map((d) => Date.UTC(y, m, d));
}
const pickPos = (list, pos) => (pos.length ? pos.map((p) => (p > 0 ? list[p - 1] : list[list.length + p])).filter((x) => x !== undefined).sort((a, b) => a - b) : list);

function parseRule(text) {
  const kv = Object.fromEntries(text.split(';').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.toUpperCase(), v]));
  const nums = (v) => (v ? v.split(',').map(Number).filter(Number.isInteger) : []);
  return {
    freq: kv.FREQ,
    interval: Math.max(1, Number(kv.INTERVAL) || 1),
    count: Number(kv.COUNT) || 0,
    until: kv.UNTIL || '',
    wkst: WD[kv.WKST] ?? 1,
    byday: (kv.BYDAY || '').split(',').map((d) => d.match(/^([+-]?\d+)?([A-Z]{2})$/)).filter((m) => m && WD[m[2]] !== undefined).map((m) => ({ ord: Number(m[1]) || 0, wd: WD[m[2]] })),
    bymonthday: nums(kv.BYMONTHDAY),
    bymonth: nums(kv.BYMONTH),
    bysetpos: nums(kv.BYSETPOS),
  };
}

// horas de reloj de cada repetición, en orden, hasta `maxWall`
function* occurrences(start, ruleText, maxWall) {
  const r = parseRule(ruleText);
  const time = start.wall % DIA;
  const day0 = start.wall - time;
  const d0 = new Date(day0);
  // UNTIL en UTC se compara contra el instante real; sin hora, vale el día entero
  const u = r.until ? parseDate(r.until, {}, start.tz) : null;
  const untilOk = (wall) => !u || (u.allDay ? wall < u.wall + DIA : toEpoch(wall, start.tz) <= toEpoch(u.wall, u.tz));
  let n = 0;
  for (let k = 0; k < 20000; k++) {
    let days = [];
    let base;
    if (r.freq === 'DAILY') {
      base = day0 + k * r.interval * DIA;
      const d = new Date(base);
      if ((!r.byday.length || r.byday.some((x) => x.wd === d.getUTCDay())) && (!r.bymonth.length || r.bymonth.includes(d.getUTCMonth() + 1))) days = [base];
    } else if (r.freq === 'WEEKLY') {
      base = day0 - ((d0.getUTCDay() - r.wkst + 7) % 7) * DIA + k * r.interval * 7 * DIA;
      const wds = r.byday.length ? r.byday.map((x) => x.wd) : [d0.getUTCDay()];
      days = wds.map((wd) => base + ((wd - r.wkst + 7) % 7) * DIA).sort((a, b) => a - b);
      if (r.bymonth.length) days = days.filter((d) => r.bymonth.includes(new Date(d).getUTCMonth() + 1));
    } else if (r.freq === 'MONTHLY') {
      const m = d0.getUTCMonth() + k * r.interval;
      const y = d0.getUTCFullYear() + Math.floor(m / 12);
      base = Date.UTC(y, m % 12, 1);
      if (!r.bymonth.length || r.bymonth.includes((m % 12) + 1)) days = monthDays(y, m % 12, r, d0.getUTCDate());
    } else if (r.freq === 'YEARLY') {
      const y = d0.getUTCFullYear() + k * r.interval;
      base = Date.UTC(y, 0, 1);
      const months = r.bymonth.length ? [...r.bymonth].sort((a, b) => a - b) : [d0.getUTCMonth() + 1];
      days = months.flatMap((m) => monthDays(y, m - 1, r, d0.getUTCDate()));
    } else {
      yield start.wall; // frecuencia que un calendario de reuniones no usa: sólo la primera
      return;
    }
    for (const d of pickPos(days, r.bysetpos)) {
      const wall = d + time;
      if (wall < start.wall) continue;
      if (!untilOk(wall) || (r.count && n >= r.count)) return;
      n++;
      if (wall > maxWall) return;
      yield wall;
    }
    if (base > maxWall) return;
  }
}

// ---------- reuniones de una ventana de tiempo ----------
const LINK = /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+|[\w.-]*zoom\.us\/(?:j|my|w)\/[^\s<>")]+|teams\.(?:microsoft|live)\.com\/[^\s<>")]+|[\w.-]*webex\.com\/[^\s<>")]+)/i;
function linkOf(e) {
  for (const t of [e.conference, e.location, e.description]) {
    const m = String(t || '').match(LINK);
    if (m) return m[0];
  }
  return '';
}

function eventsBetween(cal, from, to) {
  const out = [];
  const overrides = new Map(); // uid → instantes que se movieron o cancelaron sueltos
  for (const e of cal.events) {
    if (!e.recurrenceId) continue;
    if (!overrides.has(e.uid)) overrides.set(e.uid, new Set());
    overrides.get(e.uid).add(toEpoch(e.recurrenceId.wall, e.recurrenceId.tz));
  }
  const me = cal.name.toLowerCase(); // el calendario principal de una cuenta se llama como su mail
  for (const e of cal.events) {
    if (e.status === 'CANCELLED') continue;
    const mine = e.attendees.find((a) => a.email === me);
    if (mine?.partstat === 'DECLINED') continue;
    const s = e.start;
    const dur = Math.max(0, e.end ? toEpoch(e.end.wall, e.end.tz) - toEpoch(s.wall, s.tz) : e.duration ?? (s.allDay ? DIA : 0));
    const skip = new Set(e.exdates.map((d) => toEpoch(d.wall, d.tz)));
    const moved = e.recurrenceId ? null : overrides.get(e.uid);
    const add = (at) => {
      if (at + Math.max(dur, 1) <= from || at >= to || skip.has(at) || moved?.has(at)) return;
      out.push({ id: `${e.uid}@${at}`, title: (e.title || 'Sin título').slice(0, 200), start: at, end: at + dur, allDay: s.allDay, free: !!e.free, pending: mine?.partstat === 'NEEDS-ACTION', link: linkOf(e), location: (e.location || '').slice(0, 200) });
    };
    if (e.rrule && !e.recurrenceId) for (const wall of occurrences(s, e.rrule, to + DIA)) add(toEpoch(wall, s.tz));
    else add(toEpoch(s.wall, s.tz));
    for (const d of e.rdates) add(toEpoch(d.wall, d.tz));
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

// reunión de verdad: con hora y que te ocupa (los "todo el día" y los "disponible" no frenan nada)
const isMeeting = (e) => !e.allDay && !e.free && e.end > e.start;

// ---------- servicio ----------
function normalizeUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim().replace(/^webcal:/i, 'https:'));
  } catch {
    return { error: 'Eso no es una dirección' };
  }
  if (u.protocol !== 'https:') return { error: 'Tiene que empezar con https://' };
  if (/calendar\.google\.com$/.test(u.hostname) && !/\.ics$/.test(u.pathname)) return { error: 'Esa no es la dirección iCal: tiene que terminar en .ics' };
  return { url: u.href };
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (res.status === 404 || res.status === 403) throw new Error('El calendario rechazó la dirección: copiala de nuevo');
  if (!res.ok) throw new Error(`El calendario respondió ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_ICS) throw new Error('El calendario es demasiado grande');
  const text = await res.text();
  if (text.length > MAX_ICS) throw new Error('El calendario es demasiado grande');
  if (!/^\s*BEGIN:VCALENDAR/.test(text)) throw new Error('Esa dirección no devuelve un calendario');
  return text;
}

function startAgenda({ dir, out, send, notify, get = download, now = Date.now }) {
  const file = path.join(dir, 'agenda.json');
  let cals = []; // { id, url, name }
  const data = new Map(); // id → { cal, at, error }
  const avisados = new Set();
  let events = [];
  try {
    cals = JSON.parse(fs.readFileSync(file, 'utf8')).calendars.filter((c) => c.id && c.url);
  } catch {}

  const write = (f, obj) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    fs.renameSync(tmp, f);
  };
  const save = () => write(file, { calendars: cals });

  const state = () => ({
    calendars: cals.map((c) => ({ id: c.id, name: c.name || 'Calendario', host: new URL(c.url).hostname, at: data.get(c.id)?.at || 0, error: data.get(c.id)?.error || '' })),
    events,
  });

  let last = '';
  function rebuild(force = false) {
    const t = now();
    const seen = new Set();
    events = cals
      .flatMap((c) => (data.get(c.id)?.cal ? eventsBetween(data.get(c.id).cal, t - 60000, t + 7 * DIA).map((e) => ({ ...e, cal: c.name })) : []))
      .filter((e) => !seen.has(e.id) && seen.add(e.id)) // la misma reunión en dos calendarios tuyos
      .sort((a, b) => a.start - b.start);
    const st = state();
    const sig = JSON.stringify([st.events, st.calendars.map((c) => [c.id, c.name, c.error, !!c.at])]);
    const changed = sig !== last;
    if (changed) {
      last = sig;
      send('agenda', st);
    }
    // el archivo de los hooks lleva la hora en que se escribió: al refrescar se renueva aunque no haya cambios
    if (!changed && !force) return;
    try {
      if (cals.length) write(out, { ts: t, reuniones: events.filter((e) => isMeeting(e) && e.start < t + 2 * DIA).map((e) => [e.start, e.end]) });
      else fs.rmSync(out, { force: true });
    } catch {}
  }

  async function load(c) {
    const prev = data.get(c.id);
    try {
      const cal = parseIcs(await get(c.url));
      if (!cals.includes(c)) return; // la sacaron mientras bajaba
      data.set(c.id, { cal, at: now(), error: '' });
      if (cal.name && cal.name !== c.name) {
        c.name = cal.name;
        save();
      }
    } catch (e) {
      // sin red se sigue con lo último que se bajó: una reunión vieja a la vista es mejor que ninguna
      data.set(c.id, { cal: prev?.cal, at: prev?.at || 0, error: e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'Sin conexión con el calendario' : e.message });
    }
  }
  const refresh = async () => {
    await Promise.all(cals.map(load));
    rebuild(true);
  };

  function tick() {
    const t = now();
    for (const e of events) {
      if (!isMeeting(e)) continue;
      const min = (e.start - t) / 60000;
      for (const a of AVISOS_MIN) {
        const k = `${e.id}|${a}`;
        if (min > a || min < a - 2 || avisados.has(k)) continue;
        avisados.add(k);
        notify(e, Math.max(0, Math.round(min)));
      }
    }
    rebuild(); // las que terminaron salen solas
  }

  const timers = [setInterval(refresh, CADA), setInterval(tick, 15000)];
  refresh();

  return {
    state,
    refresh: async () => (await refresh(), state()),
    async add(raw) {
      const { url, error } = normalizeUrl(raw);
      if (error) return { error };
      if (cals.some((c) => c.url === url)) return { error: 'Ese calendario ya está' };
      const c = { id: crypto.randomUUID(), url, name: '' };
      cals.push(c);
      await load(c);
      const err = data.get(c.id)?.error;
      if (err) {
        cals = cals.filter((x) => x !== c);
        data.delete(c.id);
        return { error: err };
      }
      save();
      rebuild();
      return state();
    },
    remove(id) {
      cals = cals.filter((c) => c.id !== id);
      data.delete(id);
      save();
      rebuild();
      return state();
    },
    stop: () => timers.forEach(clearInterval),
  };
}

module.exports = { startAgenda, parseIcs, eventsBetween, isMeeting, normalizeUrl };
