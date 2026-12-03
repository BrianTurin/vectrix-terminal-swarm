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
// Todas las sesiones son en vectra: la carpeta raíz no aporta, sólo se muestra si es otra.
const cwdLabel = (p) => (repoPath(p) === 'vectra' ? '' : repoPath(p));
// Arriba va el nombre puesto a mano; si no hay, el título de la terminal. Abajo, el título si arriba quedó el nombre.
function sessionLabels(m) {
  const custom = m.name && m.name !== (m.cwd || '').split('/').pop() ? m.name : '';
  const head = custom || m.title || m.name;
  return { head, sub: custom && m.title && m.title !== custom ? m.title : '' };
}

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
    // fondo transparente: se ve la grilla y la V de .term (con WebGL hace falta allowTransparency)
    allowTransparency: true,
    theme: { ...XTERM_THEME, background: '#00000000' },
    // links OSC 8 que emite Claude Code (docs, PRs, etc.)
    linkHandler: { activate: (_e, uri) => vx.openExternal(uri) },
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon((_e, url) => vx.openExternal(url)));
  // ancho correcto de símbolos y emojis que usa Claude Code (⏺ ✻ ⎿ …)
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  // OSC 52: lo que Claude copia llega al portapapeles
  term.loadAddon(new ClipboardAddon.ClipboardAddon());
  // imágenes sixel / iTerm (herramientas que sí mandan imágenes a la terminal)
  try {
    term.loadAddon(new ImageAddon.ImageAddon({ sixelSupport: true, iipSupport: true }));
  } catch {}
  const search = new SearchAddon.SearchAddon();
  term.loadAddon(search);
  term.open(el);
  loadWebgl(term);
  registerImageLinks(term, s);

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
        vx.notify(s.meta.id, `${sessionLabels(s.meta).head} te espera`, sessionLabels(s.meta).sub || shortPath(s.meta.cwd));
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
  s.search = search;
  s.el = el;
  maskClaudeLogo(term);
  for (const chunk of s.pending.splice(0)) term.write(chunk);
}

// Render por GPU. Si el contexto WebGL se pierde (o no hay), xterm vuelve solo al render DOM.
function loadWebgl(term) {
  try {
    const gl = new WebglAddon.WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    term.loadAddon(gl);
  } catch {}
}

// ---------- imágenes de Claude Code: [Image #N] ----------
// Claude Code sólo escribe el texto; la imagen está en su carpeta temporal (la lee main).
const imgCache = new Map(); // "sid:n" -> Promise<dataURL|null>
function claudeImage(s, n) {
  const sid = s.meta.claudeSessionId;
  if (!sid) return Promise.resolve(null);
  const k = `${sid}:${n}`;
  if (!imgCache.has(k)) imgCache.set(k, vx.claudeImage(sid, s.meta.cwd, n).catch(() => null));
  return imgCache.get(k);
}
const imgPop = document.createElement('div');
imgPop.className = 'img-pop';
imgPop.hidden = true;
document.body.appendChild(imgPop);
let imgPopFor = null;
function showImgPop(s, n, ev) {
  imgPopFor = `${s.meta.id}:${n}`;
  const key = imgPopFor;
  claudeImage(s, n).then((url) => {
    if (imgPopFor !== key) return;
    imgPop.innerHTML = url ? `<img src="${url}" alt=""><span>Imagen #${n} · clic para ampliar</span>` : `<span>Imagen #${n} no disponible</span>`;
    imgPop.hidden = false;
    const pad = 16, w = Math.min(480, innerWidth - 2 * pad);
    imgPop.style.left = `${Math.min(ev.clientX + 14, innerWidth - w - pad)}px`;
    imgPop.style.top = `${ev.clientY + 18 + 380 > innerHeight ? Math.max(pad, ev.clientY - 380) : ev.clientY + 18}px`;
  });
}
function hideImgPop() {
  imgPopFor = null;
  imgPop.hidden = true;
}
function openImgBox(s, n) {
  hideImgPop();
  claudeImage(s, n).then((url) => {
    if (!url) return;
    const box = document.createElement('div');
    box.className = 'img-box';
    box.innerHTML = `<img src="${url}" alt=""><span>Imagen #${n} · Esc para cerrar</span>`;
    const close = () => {
      box.remove();
      removeEventListener('keydown', onKey, true);
      s.term?.focus();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    box.addEventListener('click', close);
    addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
  });
}
function registerImageLinks(term, s) {
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      // texto por celda: así las columnas coinciden aunque haya caracteres anchos antes
      let text = '';
      const cols = [];
      for (let x = 0; x < line.length; x++) {
        const ch = line.getCell(x)?.getChars() || '';
        if (!ch && line.getCell(x)?.getWidth() === 0) continue;
        for (const c of ch || ' ') {
          text += c;
          cols.push(x);
        }
      }
      const out = [];
      for (const m of text.matchAll(/\[Image #(\d+)\]/g)) {
        const n = +m[1];
        out.push({
          range: { start: { x: cols[m.index] + 1, y }, end: { x: cols[m.index + m[0].length - 1] + 1, y } },
          text: m[0],
          decorations: { underline: true, pointerCursor: true },
          hover: (ev) => showImgPop(s, n, ev),
          leave: hideImgPop,
          activate: () => openImgBox(s, n),
        });
      }
      cb(out.length ? out : undefined);
    },
  });
}

// ---------- buscar en la terminal activa (Ctrl+Shift+F) ----------
const SEARCH_DECO = {
  matchBackground: '#24456e',
  matchBorder: '#3f7fd6',
  matchOverviewRuler: '#5c9cf0',
  activeMatchBackground: '#3f7fd6',
  activeMatchBorder: '#86b8ff',
  activeMatchColorOverviewRuler: '#86b8ff',
};
const sbar = document.createElement('div');
sbar.className = 'term-search';
sbar.hidden = true;
sbar.innerHTML = '<input type="text" placeholder="buscar…" spellcheck="false"><span class="ts-count"></span><button data-d="-1" title="Anterior (Shift+Enter)">↑</button><button data-d="1" title="Siguiente (Enter)">↓</button><button data-x title="Cerrar (Esc)">✕</button>';
document.body.appendChild(sbar);
const sInput = sbar.querySelector('input');
let sCountSub = null;
function runSearch(dir = 1) {
  const s = S.get(activeId);
  if (!s?.search) return;
  const q = sInput.value;
  if (!q) {
    s.search.clearDecorations();
    sbar.querySelector('.ts-count').textContent = '';
    return;
  }
  const opts = { decorations: SEARCH_DECO, incremental: dir === 0 };
  dir < 0 ? s.search.findPrevious(q, opts) : s.search.findNext(q, opts);
}
function openSearch() {
  const s = S.get(activeId);
  if (!s?.search) return;
  sCountSub?.dispose();
  sCountSub = s.search.onDidChangeResults(({ resultIndex, resultCount }) => {
    sbar.querySelector('.ts-count').textContent = resultCount ? `${resultIndex + 1}/${resultCount}` : 'sin resultados';
  });
  const sel = s.term.getSelection();
  if (sel && !sel.includes('\n')) sInput.value = sel;
  sbar.hidden = false;
  sInput.focus();
  sInput.select();
  if (sInput.value) runSearch(0);
}
function closeSearch() {
  sbar.hidden = true;
  sCountSub?.dispose();
  sCountSub = null;
  const s = S.get(activeId);
  s?.search?.clearDecorations();
  s?.term?.focus();
}
sInput.addEventListener('input', () => runSearch(0));
sInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runSearch(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSearch();
  }
});
sbar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.x !== undefined) closeSearch();
  else runSearch(+b.dataset.d);
});

// Tapa el logo de Claude Code (3 filas de bloques a la izquierda de "Claude Code")
// con el isologo de Vectrix. Claude Code no deja cambiarlo; acá sólo se cubre.
// Es una capa DOM propia: Claude Code dibuja en el buffer alternativo y ahí xterm
// no admite markers ni decorations.
function maskClaudeLogo(term) {
  const mask = document.createElement('div');
  mask.className = 'vx-logo-mask';
  mask.style.display = 'none';
  let timer = null;
  // columna donde empieza "Claude Code" si la línea tiene el logo a la izquierda; si no, -1
  const logoAt = (buf, y) => {
    const text = buf.getLine(y)?.translateToString(true) || '';
    const at = text.indexOf('Claude Code');
    return at >= 2 && /[\u2580-\u259f]/.test(text.slice(0, at)) ? at : -1;
  };
  const place = () => {
    timer = null;
    const screen = term.element?.querySelector('.xterm-screen');
    if (!screen) return;
    if (mask.parentElement !== screen) screen.appendChild(mask);
    const buf = term.buffer.active;
    let row = -1, at = -1;
    for (let r = 0; r < term.rows; r++) {
      at = logoAt(buf, buf.viewportY + r);
      if (at >= 0) { row = r; break; }
    }
    if (row < 0) { mask.style.display = 'none'; return; }
    const cw = screen.clientWidth / term.cols;
    const ch = screen.clientHeight / term.rows;
    Object.assign(mask.style, {
      display: 'block',
      left: '0px',
      top: `${row * ch}px`,
      width: `${(at - 1) * cw}px`,
      height: `${Math.min(3, term.rows - row) * ch}px`,
    });
  };
  const schedule = () => { if (!timer) timer = setTimeout(place, 30); };
  term.onWriteParsed(schedule);
  term.onScroll(schedule);
  term.onResize(schedule);
  term.buffer.onBufferChange(schedule);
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
  window.vxExt?.close();
  if (!sbar.hidden && activeId !== id) closeSearch();
  hideImgPop();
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
  const lb = sessionLabels(s.meta);
  li.querySelector('.s-name').textContent = lb.head;
  li.title = [lb.head, lb.sub, shortPath(s.meta.cwd)].filter(Boolean).join('\n');
  li.querySelector('.s-title').textContent = lb.sub;
  li.querySelector('.s-cwd').textContent = cwdLabel(s.meta.cwd);
  li.querySelector('.s-branch').textContent = s.meta.branch ? `⎇ ${s.meta.branch}` : '';
  li.querySelector('.s-ago').textContent = (idx < 9 ? `alt+${idx + 1} · ` : '') + ago(s.meta.lastActivity || s.meta.createdAt);
  return li;
}

function render() {
  for (const s of S.values()) s.state = computeState(s);

  const list = $('session-list');
  if (!list.querySelector('input')) {
    list.replaceChildren(...order.flatMap((id, i) => [sessionItem(S.get(id), i), ...subRows(S.get(id).meta.claudeSessionId)]));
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
  const lb = sessionLabels(s.meta);
  $('sh-name').textContent = lb.head;
  $('sh-cwd').textContent = shortPath(s.meta.cwd) + (s.meta.branch ? `  ⎇ ${s.meta.branch}` : '');
  $('sh-title').textContent = lb.sub;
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
  if (e.target.closest('.sub')) return; // subagentes: los maneja el bloque de abajo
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
  if (e.ctrlKey && e.shiftKey && (e.code === 'KeyT' || e.code === 'KeyW' || e.code === 'KeyF')) return true;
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
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') openSearch();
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

// ---------- subagentes de cada sesión ----------
// TALLER_BY_ID: presencia de todas las sesiones de la PC (incluye sus subagentes, leídos de disco).
var TALLER_BY_ID = new Map();
function subRows(claudeId) {
  const subs = TALLER_BY_ID?.get(claudeId)?.subagents || [];
  return subs.map((a) => {
    const li = document.createElement('li');
    li.className = `sub ${a.running ? 'st-working' : 'st-done'}`;
    li.dataset.parent = claudeId;
    li.dataset.agent = a.agentId;
    li.innerHTML = '<span class="sub-branch"></span><span class="s-dot"></span><span class="sub-name"></span><span class="sub-meta"></span>';
    li.querySelector('.sub-name').textContent = a.description;
    li.querySelector('.sub-meta').textContent = `${a.type && a.type !== 'general-purpose' ? a.type + ' · ' : ''}${a.running ? 'trabajando' : 'terminó'} · ${ago(a.at)}`;
    li.title = `${a.description}\n${a.type || 'subagente'}${a.model ? ' · ' + a.model : ''}`;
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
  const LABEL = { working: 'trabajando', attention: 'esperando', idle: 'lista' };

  function renderList() {
    const own = new Set([...S.values()].map((s) => s.meta.claudeSessionId));
    ext = all.filter((a) => !own.has(a.id)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    $('ext-head').hidden = !ext.length;
    $('ext-count').textContent = ext.length;
    list.replaceChildren(
      ...ext.flatMap((a) => {
        const st = stateOf(a);
        const li = document.createElement('li');
        li.className = `session ext st-${st}` + (a.id === current ? ' active' : '');
        li.dataset.ext = a.id;
        li.innerHTML = `<span class="s-dot"></span><span class="s-name"></span><span class="s-badge">${LABEL[st]}</span>
          <span class="s-title"></span><span class="s-meta"><span class="s-cwd"></span><span class="s-ago"></span></span>`;
        li.querySelector('.s-name').textContent = a.title || a.name;
        li.querySelector('.s-title').textContent = a.title ? a.name : '';
        li.querySelector('.s-cwd').textContent = cwdLabel(a.cwd);
        li.querySelector('.s-ago').textContent = ago(a.activity?.at || a.updatedAt || a.startedAt);
        li.title = [a.title, a.name, shortPath(a.cwd)].filter(Boolean).join('\n');
        return [li, ...subRows(a.id)];
      }),
    );
    document.querySelectorAll('.sub.active').forEach((x) => x.classList.remove('active'));
    if (current) {
      document.querySelector(`.sub[data-parent="${current}"][data-agent="${currentAgent}"]`)?.classList.add('active');
      if (currentAgent) list.querySelector(`[data-ext="${current}"]`)?.classList.remove('active');
    }
    if (current && !all.some((a) => a.id === current)) close();
    else if (current) head();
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
    if (document.body.classList.contains('view-taller')) setView('sesiones');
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
    requestAnimationFrame(() => fitActive());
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
  };

  list.addEventListener('click', (e) => {
    const li = e.target.closest('[data-ext]');
    if (li) open(li.dataset.ext);
  });
  // los subagentes de las sesiones de la consola cuelgan de la lista principal: se redibuja si cambian
  let subSig = '';
  function setAll(l) {
    all = l || [];
    TALLER_BY_ID = new Map(all.map((a) => [a.id, a]));
    renderList();
    const sig = all.map((a) => a.id + ':' + (a.subagents || []).map((x) => x.agentId + (x.running ? '+' : '-')).join(',')).join('|');
    if (sig !== subSig) {
      subSig = sig;
      render();
    }
  }
  vx.on('taller:state', setAll);
  vx.tallerState().then(setAll);
  setInterval(() => {
    renderList();
    render();
  }, 30000); // refresca los "hace X"
  window.vxExt = { open, close };
})();

// ---------- menú contextual (click derecho) en sesiones, sesiones de otras terminales y subagentes ----------
// Lo que cierra o borra pide un segundo click en el mismo ítem.
(() => {
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.hidden = true;
  document.body.appendChild(menu);
  let armedEl = null;

  const copy = (text) => navigator.clipboard.writeText(text).catch(() => {});
  function hide() {
    menu.hidden = true;
    armedEl = null;
  }
  function show(x, y, items) {
    menu.replaceChildren(
      ...items.map((it) => {
        if (it === '-') {
          const hr = document.createElement('div');
          hr.className = 'ctx-sep';
          return hr;
        }
        const b = document.createElement('button');
        b.className = 'ctx-item' + (it.danger ? ' danger' : '');
        b.textContent = it.label;
        b.disabled = !!it.disabled;
        b.onclick = async (e) => {
          e.stopPropagation();
          if (it.confirm && armedEl !== b) {
            armedEl = b;
            b.classList.add('armed');
            b.textContent = it.confirm;
            return;
          }
          hide();
          await it.run();
        };
        return b;
      }),
    );
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(x, innerWidth - r.width - 6)}px`;
    menu.style.top = `${Math.min(y, innerHeight - r.height - 6)}px`;
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'ctx-toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  function consoleItems(id) {
    const s = S.get(id);
    if (!s) return [];
    const li = document.querySelector(`#session-list .session[data-id="${id}"]`);
    return [
      { label: 'Abrir', run: () => select(id) },
      { label: 'Renombrar', run: () => li && startRename(li, id) },
      s.meta.running ? { label: 'Detener', confirm: '¿Detener? click de nuevo', danger: true, run: () => vx.stop(id) } : { label: 'Reanudar', run: () => resume(id) },
      '-',
      { label: 'Copiar ID de la conversación', run: () => copy(s.meta.claudeSessionId) },
      { label: 'Copiar comando para reanudar', run: () => copy(`cd ${s.meta.cwd} && claude --resume ${s.meta.claudeSessionId}`) },
      { label: 'Copiar carpeta', run: () => copy(s.meta.cwd) },
      { label: 'Abrir carpeta', run: () => vx.openPath(s.meta.cwd) },
      '-',
      s.meta.running
        ? { label: 'Detener y quitar de la lista', confirm: '¿Seguro? click de nuevo', danger: true, run: async () => { await vx.stop(id); setTimeout(() => closeOrRemove(id), 400); } }
        : { label: 'Quitar de la lista', confirm: '¿Seguro? click de nuevo', danger: true, run: () => closeOrRemove(id) },
    ];
  }

  function extItems(id) {
    const a = TALLER_BY_ID.get(id);
    if (!a) return [];
    return [
      { label: 'Ver conversación', run: () => window.vxExt?.open(id) },
      { label: 'Traer a la consola', confirm: 'Se cierra allá · click de nuevo', run: () => adopt(id) },
      '-',
      { label: 'Copiar ID de la conversación', run: () => copy(id) },
      { label: 'Copiar comando para reanudar', run: () => copy(`cd ${a.cwd} && claude --resume ${id}`) },
      { label: 'Copiar carpeta', run: () => copy(a.cwd) },
      { label: 'Abrir carpeta', run: () => vx.openPath(a.cwd) },
      '-',
      {
        label: 'Cerrar sesión (en la otra terminal)',
        confirm: '¿Cerrarla? click de nuevo',
        danger: true,
        run: async () => {
          const r = await vx.killExternal(id);
          toast(r?.error || 'Sesión cerrada · la conversación queda guardada');
        },
      },
    ];
  }

  function subItems(parent, agentId) {
    const sub = (TALLER_BY_ID.get(parent)?.subagents || []).find((x) => x.agentId === agentId);
    return [
      { label: 'Ver conversación del subagente', run: () => window.vxExt?.open(parent, agentId) },
      { label: 'Ver la sesión que lo lanzó', run: () => {
        const own = [...S.values()].find((s) => s.meta.claudeSessionId === parent);
        own ? select(own.meta.id) : window.vxExt?.open(parent);
      } },
      '-',
      { label: 'Copiar descripción', disabled: !sub, run: () => copy(sub?.description || '') },
    ];
  }

  async function adopt(id) {
    const r = await vx.adopt(id, termSize());
    if (r?.error) return toast(r.error);
    window.vxExt?.close();
    addSession(r.meta);
  }

  document.addEventListener('contextmenu', (e) => {
    const sub = e.target.closest('.sub[data-agent]');
    const ext = !sub && e.target.closest('#ext-list [data-ext]');
    const own = !sub && !ext && e.target.closest('#session-list .session[data-id]');
    if (!sub && !ext && !own) return hide();
    e.preventDefault();
    const items = sub ? subItems(sub.dataset.parent, sub.dataset.agent) : ext ? extItems(ext.dataset.ext) : consoleItems(own.dataset.id);
    if (items.length) show(e.clientX, e.clientY, items);
  });
  addEventListener('mousedown', (e) => !menu.contains(e.target) && hide(), true);
  addEventListener('keydown', (e) => e.key === 'Escape' && hide(), true);
  addEventListener('blur', hide);
  addEventListener('resize', hide);
})();
