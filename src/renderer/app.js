/* global Terminal, FitAddon, WebLinksAddon, vx */
'use strict';

const $ = (id) => document.getElementById(id);
const HOME = vx.home;

// Claude Code pone el estado en el título OSC: "✳ …" = en reposo, spinner (◐ ✶ ✻ …) = trabajando
const isBusyTitle = (t) => !!t && !t.startsWith('✳') && /^[^\p{L}\p{N}\s]/u.test(t);

const XTERM_THEME = {
  background: '#080b10',
  foreground: '#d6dfeb',
  cursor: '#5c9cf0',
  cursorAccent: '#080b10',
  selectionBackground: 'rgba(76, 143, 230, 0.35)',
  black: '#1a2130',
  red: '#f0707a',
  green: '#5fd4a0',
  yellow: '#f2c46b',
  blue: '#5c9cf0',
  magenta: '#b48cf2',
  cyan: '#5fd0f0',
  white: '#c8d2e0',
  brightBlack: '#4a5566',
  brightRed: '#ff8f97',
  brightGreen: '#7fe8b8',
  brightYellow: '#ffd88a',
  brightBlue: '#86b8ff',
  brightMagenta: '#cbabff',
  brightCyan: '#8ae4ff',
  brightWhite: '#f2f6fb',
};

/** id -> { meta, term, fit, el, busy, state, attention, pending[] } */
const S = new Map();
let order = [];
let activeId = null;
let windowFocused = document.hasFocus();

// ---------- helpers ----------
const shortPath = (p) => (p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);
const repoPath = (p) => shortPath(p).replace(/^~\/repositories\//, '');
const cleanTitle = (t) => (t || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();

function ago(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 10) return 'ahora';
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

const STATE_LABEL = {
  working: 'trabajando',
  attention: 'te espera',
  idle: 'listo',
  exited: 'cerrada',
};

function computeState(s) {
  if (!s.meta.running) return 'exited';
  if (s.busy) return 'working';
  return s.attention ? 'attention' : 'idle';
}

// ---------- terminal ----------
function makeTerm(s) {
  if (s.term) {
    s.term.dispose();
    s.el.remove();
  }
  const el = document.createElement('div');
  el.className = 'term';
  $('terminals').appendChild(el);

  const term = new Terminal({
    fontFamily: "'JetBrains Mono Variable', 'Ubuntu Mono', monospace",
    fontSize: 13.5,
    lineHeight: 1.18,
    letterSpacing: 0,
    cursorBlink: true,
    cursorStyle: 'bar',
    scrollback: 20000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: XTERM_THEME,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, url) => vx.openExternal(url)));
  term.open(el);

  term.onData((d) => {
    vx.write(s.meta.id, d);
  });
  term.onResize(({ cols, rows }) => {
    vx.resize(s.meta.id, cols, rows);
  });
  term.onTitleChange((t) => {
    const busy = isBusyTitle(t);
    if (s.busy && !busy && !s.replaying) {
      // terminó un turno: si no la estás mirando, te avisa
      const seen = s.meta.id === activeId && windowFocused;
      if (!seen) {
        s.attention = true;
        vx.notify(s.meta.id, `${s.meta.name} te espera`, s.meta.title || shortPath(s.meta.cwd));
      }
    }
    s.busy = busy;
    const title = cleanTitle(t);
    if (title && title !== s.meta.title && !/^claude( code)?$/i.test(title)) {
      s.meta.title = title;
      vx.update(s.meta.id, { title });
    }
    render();
  });

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
      const sel = term.getSelection();
      if (sel) navigator.clipboard.writeText(sel);
      return false;
    }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') {
      navigator.clipboard.readText().then((t) => t && term.paste(t));
      return false;
    }
    // Shift+Enter => salto de línea en Claude Code
    if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === 'Enter') {
      vx.write(s.meta.id, '\x1b\r');
      return false;
    }
    if (isAppShortcut(e)) return false;
    return true;
  });

  s.term = term;
  s.fit = fit;
  s.el = el;
  for (const chunk of s.pending.splice(0)) term.write(chunk);
}

function fitActive() {
  const s = S.get(activeId);
  if (!s?.term) return;
  try {
    s.fit.fit();
  } catch {}
}

function termSize() {
  const s = S.get(activeId);
  if (s?.term) return { cols: s.term.cols, rows: s.term.rows };
  const box = $('terminals').getBoundingClientRect();
  return { cols: Math.max(60, Math.floor((box.width - 20) / 8.2)), rows: Math.max(20, Math.floor((box.height - 20) / 18.5)) };
}

// ---------- sesiones ----------
function addSession(meta, { focus = true } = {}) {
  const s = { meta, term: null, fit: null, el: null, busy: false, replaying: false, state: 'exited', attention: false, pending: [] };
  S.set(meta.id, s);
  if (!order.includes(meta.id)) order.push(meta.id);
  if (meta.running) makeTerm(s);
  if (focus) select(meta.id);
  return s;
}

async function newSession(cwd, name) {
  const size = termSize();
  const meta = await vx.create({ cwd, name, ...size });
  const s = addSession(meta, { focus: false });
  select(meta.id);
  // el enjambre arma la pantalla nueva
  if (s.el) window.vxSwarm?.build(s.el, $('btn-new'));
}

async function resume(id, { focus = true } = {}) {
  const s = S.get(id);
  if (!s || s.meta.running) return;
  s.pending = [];
  makeTerm(s);
  if (focus) select(id);
  fitActive();
  const meta = await vx.resume(id, { cols: s.term.cols, rows: s.term.rows });
  Object.assign(s.meta, meta, { running: true });
  s.busy = false;
  render();
}

async function closeOrRemove(id) {
  const s = S.get(id);
  if (!s) return;
  if (s.meta.running) {
    await vx.stop(id);
    return;
  }
  await vx.remove(id);
  s.term?.dispose();
  s.el?.remove();
  S.delete(id);
  order = order.filter((x) => x !== id);
  if (activeId === id) activeId = order[0] ?? null;
  render();
  if (activeId) select(activeId);
}

function select(id) {
  if (!S.has(id)) return;
  activeId = id;
  vx.setActive(id);
  const s = S.get(id);
  s.attention = false;
  for (const x of S.values()) x.el?.classList.toggle('active', x.meta.id === id);
  render();
  requestAnimationFrame(() => {
    fitActive();
    s.term?.focus();
  });
}

function cycle(delta) {
  if (!order.length) return;
  const i = Math.max(0, order.indexOf(activeId));
  select(order[(i + delta + order.length) % order.length]);
}

// ---------- render ----------
const ICONS = {
  rename: '<svg viewBox="0 0 16 16"><path d="M3 13h3l7-7-3-3-7 7z"/></svg>',
  stop: '<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1"/></svg>',
  remove: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3.5v9l7-4.5z"/></svg>',
};

function sessionItem(s, idx) {
  const li = document.createElement('li');
  li.className = `session st-${s.state}` + (s.meta.id === activeId ? ' active' : '');
  li.dataset.id = s.meta.id;
  li.draggable = true;
  li.innerHTML = `
    <span class="s-dot"></span>
    <span class="s-name"></span>
    <span class="s-badge">${STATE_LABEL[s.state]}</span>
    <span class="s-title"></span>
    <span class="s-meta"><span class="s-cwd"></span><span class="s-branch"></span><span class="s-ago"></span></span>
    <span class="s-actions">
      <button data-act="rename" title="Renombrar">${ICONS.rename}</button>
      ${s.meta.running
        ? `<button data-act="stop" title="Detener">${ICONS.stop}</button>`
        : `<button data-act="resume" title="Reanudar">${ICONS.play}</button>
           <button data-act="remove" class="danger" title="Quitar de la lista">${ICONS.remove}</button>`}
    </span>`;
  li.querySelector('.s-name').textContent = s.meta.name;
  li.querySelector('.s-title').textContent = s.meta.title && s.meta.title !== s.meta.name ? s.meta.title : '';
  li.querySelector('.s-cwd').textContent = repoPath(s.meta.cwd);
  li.querySelector('.s-branch').textContent = s.meta.branch ? `⎇ ${s.meta.branch}` : '';
  li.querySelector('.s-ago').textContent = (idx < 9 ? `alt+${idx + 1} · ` : '') + ago(s.meta.lastActivity || s.meta.createdAt);
  return li;
}

function render() {
  for (const s of S.values()) s.state = computeState(s);

  const list = $('session-list');
  if (!list.querySelector('input')) {
    list.replaceChildren(...order.map((id, i) => sessionItem(S.get(id), i)));
  }
  $('count').textContent = order.length;

  const counts = { working: 0, attention: 0, idle: 0, exited: 0 };
  for (const s of S.values()) counts[s.state]++;
  $('stats').innerHTML = [
    counts.working && `<span class="stat"><span class="s-dot" style="background:var(--working);box-shadow:0 0 6px var(--working);width:6px;height:6px;border-radius:50%"></span><b>${counts.working}</b> trabajando</span>`,
    counts.attention && `<span class="stat"><span style="background:var(--attention);box-shadow:0 0 6px var(--attention);width:6px;height:6px;border-radius:50%"></span><b>${counts.attention}</b> te esperan</span>`,
  ].filter(Boolean).join('');
  $('sb-counts').innerHTML = `
    <span class="sb-c w"><b>${counts.working}</b> trabajando</span> ·
    <span class="sb-c a"><b>${counts.attention}</b> esperando</span> ·
    <span class="sb-c"><b>${counts.idle}</b> listas</span> ·
    <span class="sb-c"><b>${counts.exited}</b> cerradas</span>`;

  const s = S.get(activeId);
  $('empty').hidden = !!s;
  $('stage-head').hidden = !s;
  if (!s) {
    // sin sesión activa no puede quedar colgado el cartel de una sesión cerrada
    document.querySelector('.term-overlay')?.remove();
    return;
  }
  const st = $('sh-status');
  st.className = `sh-status st-${s.state}`;
  st.textContent = STATE_LABEL[s.state];
  $('sh-name').textContent = s.meta.name;
  $('sh-cwd').textContent = shortPath(s.meta.cwd) + (s.meta.branch ? `  ⎇ ${s.meta.branch}` : '');
  $('sh-title').textContent = s.meta.title && s.meta.title !== s.meta.name ? s.meta.title : '';
  $('sh-action').textContent = s.meta.running ? 'Detener' : 'Reanudar';
  for (const x of S.values()) x.el?.classList.toggle('st-working', x.state === 'working');

  // overlay de sesión cerrada
  let ov = document.querySelector('.term-overlay');
  if (!s.meta.running) {
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'term-overlay';
      $('terminals').appendChild(ov);
    }
    ov.innerHTML = `<div class="box"><h2>Sesión cerrada</h2>
      <p>${s.meta.exitCode != null ? `Claude salió (código ${s.meta.exitCode}). ` : ''}La conversación sigue guardada.</p>
      <button class="primary" data-resume>Reanudar conversación <span class="kbds"><kbd>Enter</kbd></span></button></div>`;
    ov.querySelector('[data-resume]').onclick = () => resume(s.meta.id);
  } else {
    ov?.remove();
  }
}

// ---------- eventos pty ----------
vx.on('pty:data', (id, data) => {
  const s = S.get(id);
  if (!s) return;
  const now = Date.now();
  s.meta.lastActivity = now;
  if (s.term) s.term.write(data);
  else s.pending.push(data);
});

vx.on('pty:exit', (id, code) => {
  const s = S.get(id);
  if (!s) return;
  s.meta.running = false;
  s.meta.exitCode = code;
  s.busy = false;
  render();
});

vx.on('session:focus', (id) => select(id));
window.addEventListener('focus', () => {
  windowFocused = true;
  const s = S.get(activeId);
  if (s) s.attention = false;
  render();
});
window.addEventListener('blur', () => (windowFocused = false));

setInterval(() => {
  $('sb-clock').textContent = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  for (const li of document.querySelectorAll('.session')) {
    const s = S.get(li.dataset.id);
    const i = order.indexOf(li.dataset.id);
    if (s) li.querySelector('.s-ago').textContent = (i < 9 ? `alt+${i + 1} · ` : '') + ago(s.meta.lastActivity || s.meta.createdAt);
  }
}, 15000);

new ResizeObserver(() => fitActive()).observe($('terminals'));

// ---------- sidebar interacción ----------
$('session-list').addEventListener('click', (e) => {
  const li = e.target.closest('.session');
  if (!li) return;
  const id = li.dataset.id;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'rename') return startRename(li, id);
  if (act === 'stop') return vx.stop(id);
  if (act === 'resume') return resume(id);
  if (act === 'remove') return closeOrRemove(id);
  select(id);
});
$('session-list').addEventListener('dblclick', (e) => {
  const li = e.target.closest('.session');
  if (li && e.target.closest('.s-name')) startRename(li, li.dataset.id);
});

function startRename(li, id) {
  const s = S.get(id);
  const box = li.querySelector('.s-name');
  const input = document.createElement('input');
  input.value = s.meta.name;
  box.replaceChildren(input);
  input.focus();
  input.select();
  const done = (save) => {
    const v = input.value.trim();
    input.remove();
    if (save && v) {
      s.meta.name = v;
      vx.update(id, { name: v });
    }
    render();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') done(true);
    if (e.key === 'Escape') done(false);
  });
  input.addEventListener('blur', () => done(true));
}

// drag & drop para reordenar
let dragId = null;
$('session-list').addEventListener('dragstart', (e) => {
  const li = e.target.closest('.session');
  dragId = li?.dataset.id;
  li?.classList.add('dragging');
});
$('session-list').addEventListener('dragover', (e) => {
  e.preventDefault();
  document.querySelectorAll('.drop-above').forEach((x) => x.classList.remove('drop-above'));
  e.target.closest('.session')?.classList.add('drop-above');
});
$('session-list').addEventListener('drop', (e) => {
  e.preventDefault();
  const target = e.target.closest('.session')?.dataset.id;
  if (dragId && target && dragId !== target) {
    order = order.filter((x) => x !== dragId);
    order.splice(order.indexOf(target), 0, dragId);
    vx.reorder(order);
  }
  dragId = null;
  render();
});
$('session-list').addEventListener('dragend', () => {
  dragId = null;
  render();
});

$('sh-action').onclick = () => {
  const s = S.get(activeId);
  if (!s) return;
  s.meta.running ? vx.stop(s.meta.id) : resume(s.meta.id);
};

// ---------- modal nueva sesión ----------
let folders = [];
let flat = [];
let sel = 0;

async function openModal() {
  folders = await vx.suggested();
  $('m-filter').value = '';
  $('m-name').value = '';
  sel = 0;
  renderFolders();
  $('modal').hidden = false;
  $('m-filter').focus();
}
function closeModal() {
  $('modal').hidden = true;
  S.get(activeId)?.term?.focus();
}

function renderFolders() {
  const q = $('m-filter').value.trim().toLowerCase();
  const ul = $('m-folders');
  ul.replaceChildren();
  flat = [];
  for (const g of folders) {
    const items = g.items.filter((p) => !q || p.toLowerCase().includes(q));
    if (!items.length) continue;
    const h = document.createElement('li');
    h.className = 'fl-group';
    h.textContent = g.label;
    ul.appendChild(h);
    for (const p of items) {
      const li = document.createElement('li');
      li.className = 'fl-item';
      li.dataset.i = flat.length;
      li.innerHTML = '<span class="n"></span><span class="p"></span>';
      li.querySelector('.n').textContent = p.split('/').pop();
      li.querySelector('.p').textContent = shortPath(p);
      ul.appendChild(li);
      flat.push(p);
    }
  }
  if (!flat.length) {
    const li = document.createElement('li');
    li.className = 'fl-empty';
    li.textContent = q.startsWith('/') || q.startsWith('~') ? 'Enter para usar esa ruta' : 'Sin coincidencias';
    ul.appendChild(li);
  }
  sel = Math.min(sel, Math.max(0, flat.length - 1));
  highlight();
}
function highlight() {
  document.querySelectorAll('.fl-item').forEach((li) => li.classList.toggle('sel', +li.dataset.i === sel));
  document.querySelector('.fl-item.sel')?.scrollIntoView({ block: 'nearest' });
}
async function launchFromModal(path) {
  let cwd = path ?? flat[sel];
  const raw = $('m-filter').value.trim();
  if (!cwd && (raw.startsWith('/') || raw.startsWith('~'))) cwd = raw.replace(/^~/, HOME);
  if (!cwd) return;
  const name = $('m-name').value;
  closeModal();
  await newSession(cwd, name);
}

$('m-filter').addEventListener('input', () => {
  sel = 0;
  renderFolders();
});
$('m-folders').addEventListener('click', (e) => {
  const li = e.target.closest('.fl-item');
  if (!li) return;
  sel = +li.dataset.i;
  highlight();
});
$('m-folders').addEventListener('dblclick', (e) => {
  if (e.target.closest('.fl-item')) launchFromModal();
});
$('modal').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeModal();
  if (e.key === 'ArrowDown') { sel = Math.min(flat.length - 1, sel + 1); highlight(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); highlight(); e.preventDefault(); }
  if (e.key === 'Enter') { e.preventDefault(); launchFromModal(); }
  if (e.key === 'Tab' && document.activeElement === $('m-filter')) { e.preventDefault(); $('m-name').focus(); }
});
$('modal').addEventListener('mousedown', (e) => {
  if (e.target === $('modal')) closeModal();
});
$('m-go').onclick = () => launchFromModal();
$('m-pick').onclick = async () => {
  const p = await vx.pickFolder();
  if (p) launchFromModal(p);
};
$('btn-new').onclick = openModal;
$('empty-new').onclick = openModal;

// ---------- atajos ----------
function isAppShortcut(e) {
  if (e.ctrlKey && e.shiftKey && (e.code === 'KeyT' || e.code === 'KeyW')) return true;
  if (e.ctrlKey && (e.key === 'Tab' || e.key === 'PageUp' || e.key === 'PageDown')) return true;
  if (e.altKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) return true;
  if (e.ctrlKey && e.shiftKey && e.code === 'Enter') return true;
  return false;
}

window.addEventListener(
  'keydown',
  (e) => {
    if (!$('modal').hidden) return;
    if (document.activeElement?.tagName === 'INPUT') return;
    const s = S.get(activeId);
    if (e.key === 'Enter' && s && !s.meta.running) {
      e.preventDefault();
      return resume(s.meta.id);
    }
    if (!isAppShortcut(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') openModal();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyW') activeId && closeOrRemove(activeId);
    else if (e.ctrlKey && (e.key === 'Tab' || e.key === 'PageUp' || e.key === 'PageDown'))
      cycle(e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1);
    else if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const id = order[+e.code.slice(5) - 1];
      if (id) select(id);
    }
  },
  true,
);

// ---------- ventana ----------
$('wc-min').onclick = () => vx.win.minimize();
$('wc-max').onclick = () => vx.win.maximize();
$('wc-close').onclick = () => vx.win.close();
document.querySelector('.titlebar').addEventListener('dblclick', (e) => {
  if (!e.target.closest('.win-controls')) vx.win.maximize();
});

// ---------- init ----------
(async () => {
  await document.fonts.load("13px 'JetBrains Mono Variable'").catch(() => {});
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
  render();
  // reabrir las sesiones que estaban abiertas cuando la app se cerró o la PC se cayó
  const reopen = list.filter((m) => m.open && !m.running).map((m) => m.id);
  if (S.has(saved) && reopen.includes(saved)) reopen.unshift(...reopen.splice(reopen.indexOf(saved), 1));
  for (const id of reopen) {
    await resume(id, { focus: id === activeId });
    await new Promise((r) => setTimeout(r, 250));
  }
  if (activeId) select(activeId);
  $('sb-clock').textContent = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
})();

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
