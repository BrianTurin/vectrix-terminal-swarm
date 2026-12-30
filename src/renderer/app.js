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
// Vista dividida: dos sesiones lado a lado, [izquierda, derecha]. La activa (la que recibe el teclado)
// es una de las dos; elegir otra sesión reemplaza el panel donde estás parado.
let panes = null;
const isShown = (id) => (panes ? panes.includes(id) : id === activeId);
let windowFocused = document.hasFocus();
// presencia de todas las sesiones de Claude de la PC (hooks + ~/.claude/sessions), por id de conversación
let TALLER_BY_ID = new Map();

// preferencias de la interfaz (tamaño de letra, ancho del panel, carpetas recientes)
const prefs = {
  get(k, def) {
    try {
      const v = localStorage.getItem(`vx.${k}`);
      return v === null ? def : JSON.parse(v);
    } catch {
      return def;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`vx.${k}`, JSON.stringify(v));
    } catch {}
  },
};
const setText = (el, t) => {
  if (el.textContent !== t) el.textContent = t;
};
// deja `parent` con exactamente `nodes` en ese orden, moviendo sólo lo que cambió de lugar: los
// elementos que ya estaban no se recrean (no se pierde el hover, el arrastre ni un click a medio hacer)
function reconcile(parent, nodes) {
  for (let i = 0; i < nodes.length; i++) {
    if (parent.children[i] !== nodes[i]) parent.insertBefore(nodes[i], parent.children[i] || null);
  }
  while (parent.children.length > nodes.length) parent.lastElementChild.remove();
}

let toastEl = null;
let toastTimer = null;
function toast(msg, ms = 3200) {
  toastEl ??= Object.assign(document.createElement('div'), { className: 'ctx-toast' });
  toastEl.textContent = msg;
  if (!toastEl.isConnected) document.body.appendChild(toastEl);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.remove(), ms);
}

// Diálogo propio (confirmaciones y ayuda). Enter acepta, Esc o click afuera cancela. Uno a la vez.
let dialogClose = null;
function openDialog({ title, body, ok = 'Aceptar', cancel = 'Cancelar', danger = false }) {
  dialogClose?.(false);
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back dialog-back';
    back.innerHTML = `<div class="modal dialog" role="dialog" aria-modal="true"><div class="modal-head"><span class="isologo sm"></span><span class="d-title"></span></div>
      <div class="d-body"></div><div class="modal-foot"><span class="hint"></span><span class="d-btns"></span></div></div>`;
    back.querySelector('.d-title').textContent = title;
    const b = back.querySelector('.d-body');
    if (body instanceof Node) b.appendChild(body);
    else b.textContent = body || '';
    const btns = back.querySelector('.d-btns');
    const mk = (label, cls, val) => {
      const x = Object.assign(document.createElement('button'), { className: cls, textContent: label });
      x.onclick = () => done(val);
      btns.appendChild(x);
      return x;
    };
    if (cancel) mk(cancel, 'ghost', false);
    const okBtn = mk(ok, 'primary' + (danger ? ' danger' : ''), true);
    back.querySelector('.hint').innerHTML = cancel ? '<kbd>Enter</kbd> aceptar · <kbd>Esc</kbd> cancelar' : '<kbd>Esc</kbd> cerrar';
    const onKey = (e) => {
      if (e.key === 'Enter' && !e.ctrlKey && document.activeElement?.tagName === 'TEXTAREA') return e.stopPropagation();
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        // un campo o botón propio del contenido (la agenda) usa su Enter
        const inside = b.contains(document.activeElement) && document.activeElement;
        if (e.key === 'Enter' && (inside?.vxEnter || inside?.tagName === 'BUTTON')) return (inside.vxEnter || inside).click();
        // Enter con el foco en "Cancelar" (Tab) cancela: vale el botón enfocado
        const focused = btns.contains(document.activeElement) ? document.activeElement : okBtn;
        if (e.key === 'Enter' && okBtn.disabled && focused === okBtn) return;
        if (e.key === 'Enter') focused.click();
        else done(false);
      } else if (e.key !== 'Tab') e.stopPropagation(); // nada llega a la terminal de atrás
    };
    function done(val) {
      if (dialogClose !== done) return;
      dialogClose = null;
      removeEventListener('keydown', onKey, true);
      back.remove();
      S.get(activeId)?.term?.focus();
      resolve(val);
    }
    dialogClose = done;
    back.addEventListener('mousedown', (e) => e.target === back && done(false));
    addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    okBtn.focus();
    if (body instanceof Node) {
      body.vxOk = okBtn; // el contenido puede cambiarle el texto o deshabilitarlo
      body.querySelector('textarea, input[type=text]')?.focus();
    }
  });
}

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

// contexto que lleva usado la conversación (tokens del último turno, lo lee main del transcript)
const fmtTok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
const ctxOf = (s) => TALLER_BY_ID.get(s.meta.claudeSessionId)?.ctx || 0;

// ticket y etapa de cada conversación (fichas.js), y si otra sesión está editando el mismo worktree
const CTX_ALTO = 200_000; // desde acá cada mensaje sale caro: conviene cortar
let tableroIdx = null;
let CLASH = new Map();
vx.on('tablero', (t) => {
  tableroIdx = indexarTablero(t);
  render();
});
vx.tableroUltimo().then((t) => t && (tableroIdx = indexarTablero(t)) && render());
const titleOf = (id) => {
  const own = [...S.values()].find((s) => s.meta.claudeSessionId === id);
  const a = TALLER_BY_ID.get(id);
  return own ? sessionLabels(own.meta).head : a?.title || a?.name || 'otra sesión';
};
// completa la línea de ticket de un ítem de la lista y devuelve lo que va en su globo
function fillExtra(li, claudeId, text) {
  const a = TALLER_BY_ID.get(claudeId);
  const f = fichaDe(a?.rastro, text, tableroIdx);
  const clash = CLASH.get(claudeId);
  setText(li.$.key, f?.clave || '');
  li.$.key.dataset.url = f?.url || '';
  setText(li.$.stage, f ? (f.clave ? f.etapa : `${f.titulo} · ${f.etapa}`) : '');
  li.$.stage.dataset.tone = f?.tono || '';
  setText(li.$.clash, clash ? 'mismo worktree' : '');
  const ctx = a?.ctx || 0;
  return [
    f && [f.clave, f.titulo, f.etapa].filter(Boolean).join(' · '),
    ...(clash || []).map((c) => `⚠ También edita ${repoPath(c.path)}: ${c.con.map(titleOf).join(', ')}`),
    ctx ? `contexto en uso: ${fmtTok(ctx)} tokens${ctx >= CTX_ALTO ? ' · conviene /compact, o /clear si cambiás de tema' : ''}` : '',
    a?.rastro?.tokens ? `hoy: ${fmtTok(a.rastro.tokens)} tokens` : '',
  ];
}
const EXTRA_HTML = '<span class="s-extra"><button class="s-key" title="Abrir el ticket en Jira"></button><span class="s-stage"></span><span class="s-clash"></span></span>';
document.addEventListener('click', (e) => {
  const url = e.target.closest?.('.s-key')?.dataset.url;
  if (!url) return;
  e.stopPropagation();
  vx.openExternal(url);
}, true);

const STATE_LABEL = {
  working: 'trabajando',
  permission: 'pide permiso',
  attention: 'te espera',
  idle: 'listo',
  exited: 'cerrada',
  asleep: 'en pausa',
};

// Pedido de permiso (o pregunta) pendiente, avisado por el hook Notification de Claude Code. Deja de
// contar cuando contestás en esa terminal: el hook recién vuelve a hablar al terminar la herramienta.
function permissionOf(s) {
  const a = TALLER_BY_ID.get(s.meta.claudeSessionId)?.activity;
  return s.meta.running && a?.waiting && a.at > (s.inputAt || 0) ? a : null;
}

function computeState(s) {
  if (!s.meta.running) return s.asleep ? 'asleep' : 'exited';
  if (permissionOf(s)) return 'permission';
  if (s.busy) return 'working';
  return s.attention ? 'attention' : 'idle';
}
const needsYou = (s) => s.state === 'attention' || s.state === 'permission';

// ---------- terminal ----------
const FONT_DEFAULT = 13.5;
let fontSize = Math.min(24, Math.max(9, Number(prefs.get('fontSize', FONT_DEFAULT)) || FONT_DEFAULT));

function makeTerm(s) {
  if (s.term) {
    s.salida.tirar();
    dropGl(s);
    s.term.dispose();
    s.el.remove();
  }
  // "measuring": se arma con tamaño real aunque no sea la activa (después queda con display:none),
  // así xterm mide la letra y la pty arranca con las columnas correctas en vez de 80x24
  const el = document.createElement('div');
  el.className = 'term measuring';
  $('terminals').appendChild(el);

  const term = new Terminal({
    fontFamily: "'JetBrains Mono Variable', 'Ubuntu Mono', monospace",
    fontSize,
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
  registerImageLinks(term, s);
  registerSessionLinks(term, s);
  registerPathLinks(term);

  term.onData((d) => {
    // tecla "de verdad" (Enter, Esc, texto): contesta un pedido de permiso. Los reportes automáticos
    // de la terminal (foco, mouse, flechas) no cuentan.
    if (d === '\r' || d === '\x1b' || (d.charCodeAt(0) >= 0x20 && d.charCodeAt(0) !== 0x7f)) {
      const had = s.state === 'permission';
      s.inputAt = Date.now();
      if (had) render();
    }
    vx.write(s.meta.id, d);
  });
  term.onResize(({ cols, rows }) => {
    vx.resize(s.meta.id, cols, rows);
  });
  term.onTitleChange((t) => {
    // Claude Code cambia el título varias veces por segundo (el spinner): sólo se redibuja la lista
    // si cambió algo que se ve (trabajando/listo o el nombre de la tarea)
    const busy = isBusyTitle(t);
    let changed = busy !== s.busy;
    if (s.busy && !busy && !s.replaying) {
      // terminó un turno: si no la estás mirando, te avisa
      const seen = isShown(s.meta.id) && windowFocused;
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
      changed = true;
    }
    if (changed) render();
  });

  term.attachCustomKeyEventHandler((e) => {
    // Shift+Enter => salto de línea en Claude Code. Cortar también el keypress: si no, xterm manda además
    // el '\r' del keypress y el mensaje se envía.
    if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === 'Enter') {
      if (e.type === 'keydown') {
        e.preventDefault();
        vx.write(s.meta.id, '\x1b\r');
      }
      return false;
    }
    if (e.type !== 'keydown') return true;
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') {
      e.preventDefault();
      const sel = term.getSelection();
      if (sel) navigator.clipboard.writeText(sel);
      return false;
    }
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') {
      // sin esto pegaba dos veces: Chromium además hace su pegado propio de Ctrl+Shift+V ("pegar sin
      // formato") sobre el textarea de xterm, que lo vuelve a mandar a la terminal
      e.preventDefault();
      navigator.clipboard.readText().then((t) => t && term.paste(t));
      return false;
    }
    if (isAppShortcut(e)) return false;
    return true;
  });

  s.term = term;
  s.fit = fit;
  s.search = search;
  s.el = el;
  maskClaudeLogo(term, s);
  inlineImages(term, s);
  ensureGl(s); // antes de medir: el render por GPU redondea el ancho de la celda y cambia las columnas
  try {
    fit.fit();
  } catch {}
  el.classList.remove('measuring');
  // vista dividida: un click en el otro panel le pasa el teclado
  el.addEventListener('mousedown', () => panes && activeId !== s.meta.id && select(s.meta.id, { reveal: false }), true);
  layoutPanes();
  for (const chunk of s.pending.splice(0)) term.write(chunk);
}

// Render por GPU con tope. Cada terminal con WebGL es un contexto de GPU aparte y Chromium admite ~16
// por ventana (al pasarse le saca el render a la más vieja, sin avisar): se dejan 12 para las últimas
// usadas (la vista Agentes usa otro). Ocultas no dibujan (display:none), sólo guardan su atlas. Las que
// quedan afuera usan el render DOM hasta que se vuelve a entrar; medido: el render DOM oculto gasta
// más si la salida hace scroll, por eso el tope es alto y no "sólo la activa".
// Si el contexto se pierde, xterm vuelve solo al render DOM y se reintenta al volver a entrar.
// APAGADO por defecto: en esta PC (Radeon 680M, Mesa 25.2, kernel 7.0) el WebGL de las terminales
// colgaba la GPU ("ring gfx timeout" + "GPU reset" con el proceso de GPU de la consola como culpable):
// 0 cuelgues en los arranques anteriores, 11 desde que se prendió el 03/12. Se prende desde Ir a….
let glOn = prefs.get('webgl', false);
const GL_MAX = 12;
let glLru = []; // la más reciente al final
function dropGl(s) {
  glLru = glLru.filter((x) => x !== s);
  const gl = s.gl;
  s.gl = null;
  try {
    gl?.dispose();
  } catch {}
}
function ensureGl(s) {
  if (!s.term || !glOn) return;
  glLru = glLru.filter((x) => x !== s);
  if (!s.gl) {
    try {
      const gl = new WebglAddon.WebglAddon();
      gl.onContextLoss(() => dropGl(s));
      s.term.loadAddon(gl);
      s.gl = gl;
    } catch {}
  }
  if (s.gl) glLru.push(s);
  while (glLru.length > GL_MAX) dropGl(glLru[0]);
}

// Repintado completo. Cuando la GPU se cuelga (amdgpu "ring gfx timeout" + "GPU reset", visto en esta
// PC varias veces por día) Chromium reinicia su proceso de GPU y los contextos WebGL de xterm quedan
// con el atlas de letras vacío: la terminal muestra unas pocas letras sueltas sobre negro. xterm sólo
// reconstruye la terminal que recibió el evento y comparte el atlas entre todas, así que se tiran los
// contextos de TODAS, se borra el atlas y se vuelven a crear sólo para las que se ven.
// Lo dispara: pérdida de contexto en cualquier canvas, la caída del proceso de GPU (main) o Ctrl+Shift+R.
let repaintTimer = null;
function repaintAll(manual = false) {
  clearTimeout(repaintTimer);
  repaintTimer = null;
  for (const s of S.values()) if (s.gl) dropGl(s);
  for (const s of S.values()) {
    if (!s.term) continue;
    try {
      s.term.clearTextureAtlas();
    } catch {}
  }
  for (const id of panes || [activeId]) {
    const s = S.get(id);
    if (s?.term) ensureGl(s);
  }
  for (const s of S.values()) s.term?.refresh(0, s.term.rows - 1);
  fitActive();
  placeShown();
  if (manual) toast('Terminal redibujada', 1100);
}
// la GPU tarda en volver después del reset: se espera a que se calme (varios eventos seguidos = uno)
function repaintSoon(ms = 1500) {
  clearTimeout(repaintTimer);
  repaintTimer = setTimeout(() => repaintAll(), ms);
}
// webglcontextlost/restored no burbujean, pero la fase de captura en document los ve igual
document.addEventListener('webglcontextlost', () => repaintSoon(), true);
document.addEventListener('webglcontextrestored', () => repaintSoon(300), true);
vx.on('gpu:gone', () => repaintSoon());

function setFontSize(px) {
  fontSize = Math.min(24, Math.max(9, Math.round(px * 2) / 2));
  prefs.set('fontSize', fontSize);
  // las ocultas toman el tamaño nuevo al entrar (select): ahí xterm puede medir la letra
  for (const id of panes || [activeId]) {
    const s = S.get(id);
    if (s?.term) s.term.options.fontSize = fontSize;
  }
  fitActive();
  placeShown();
  toast(`Letra ${fontSize}px${fontSize === FONT_DEFAULT ? ' (normal)' : ''}`, 1100);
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
function maskClaudeLogo(term, s) {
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
    if (!isShown(s.meta.id)) return; // oculta: se acomoda al entrar
    const screen = term.element?.querySelector('.xterm-screen');
    if (!screen || !screen.clientWidth) return;
    if (mask.parentElement !== screen) screen.appendChild(mask);
    const buf = term.buffer.active;
    let row = -1, at = -1;
    for (let r = 0; r < term.rows; r++) {
      at = logoAt(buf, buf.viewportY + r);
      if (at >= 0) { row = r; break; }
    }
    if (row < 0) { mask.style.display = 'none'; return; }
    if (mask.style.display === 'none') {
      // recién aparece: la V entra suave una sola vez
      mask.classList.add('vx-in');
      setTimeout(() => mask.classList.remove('vx-in'), 700);
    }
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
  const schedule = () => { if (!timer && isShown(s.meta.id)) timer = setTimeout(place, 30); };
  term.onWriteParsed(schedule);
  term.onScroll(schedule);
  term.onResize(schedule);
  term.buffer.onBufferChange(schedule);
  s.placeLogo = schedule;
}

// ---------- vistas: Sesiones / Agentes ----------
// La vista 3D de Agentes no se carga hasta que se abre por primera vez (no gasta memoria ni GPU si
// nunca se usa) y mientras está cerrada no dibuja ni procesa nada.
let taller3d = null;
function setView(v) {
  document.querySelectorAll('.view-tab').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  document.body.classList.toggle('view-taller', v === 'taller');
  document.body.classList.toggle('view-fabrica', v === 'fabrica');
  window.vxFabrica.show(v === 'fabrica');
  if (v === 'taller') {
    taller3d ||= import('./taller3d.js').catch((e) => {
      taller3d = null;
      console.error('[agentes] no cargó la vista 3D', e);
    });
    taller3d.then((m) => m && m.show(document.body.classList.contains('view-taller')));
  } else {
    taller3d?.then((m) => m?.show(false));
    requestAnimationFrame(() => {
      fitActive();
      if (v === 'sesiones' && !document.body.classList.contains('ext-on')) S.get(activeId)?.term?.focus();
    });
  }
}
document.querySelectorAll('.view-tab').forEach((b) => (b.onclick = () => setView(b.dataset.view)));

// ajusta al tamaño de su caja las terminales que se ven (una, o dos con la vista dividida)
function fitActive() {
  for (const id of panes || [activeId]) {
    const s = S.get(id);
    if (!s?.term) continue;
    try {
      s.fit.fit();
    } catch {}
  }
}
function placeShown() {
  for (const id of panes || [activeId]) {
    const s = S.get(id);
    s?.placeLogo?.();
    s?.placeImages?.();
  }
}
// qué terminal se ve y dónde: la activa sola, o las dos de la vista dividida
function layoutPanes() {
  if (panes && (panes[0] === panes[1] || !panes.every((id) => S.has(id)) || !panes.includes(activeId))) panes = null;
  $('terminals').classList.toggle('split-on', !!panes);
  for (const x of S.values()) {
    if (!x.el) continue;
    const id = x.meta.id;
    x.el.classList.toggle('active', id === activeId);
    x.el.classList.toggle('pane-l', !!panes && id === panes[0]);
    x.el.classList.toggle('pane-r', !!panes && id === panes[1]);
  }
}
// Dividir / cerrar la vista dividida. Con `other`, esa sesión va al otro panel.
async function toggleSplit(other) {
  if (!S.has(activeId)) return;
  if (panes && (!other || other === activeId)) panes = null;
  else {
    other ||= order
      .filter((id) => id !== activeId && S.get(id).meta.running)
      .sort((a, b) => (S.get(b).meta.lastActivity || 0) - (S.get(a).meta.lastActivity || 0))[0];
    if (!other || other === activeId) return toast('Hace falta otra sesión abierta para dividir la vista');
    if (!S.get(other).meta.running) await resume(other, { focus: false });
    if (!S.has(other) || !S.has(activeId)) return;
    panes = panes && panes[1] === activeId ? [other, activeId] : [activeId, other];
  }
  select(activeId, { reveal: true });
}
// Al arrastrar el borde de la ventana o del panel llegan decenas de tamaños por segundo y cada uno
// hacía redibujar todo a Claude Code: se ajusta una vez, cuando el tamaño se queda quieto.
let fitTimer = null;
function fitSoon(ms = 70) {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(fitActive, ms);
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
  s.salida = crearRetenida((data) => s.term?.write(data));
  S.set(meta.id, s);
  if (!order.includes(meta.id)) order.push(meta.id);
  if (meta.running) makeTerm(s);
  if (focus) select(meta.id);
  return s;
}

async function newSession(cwd, name) {
  const size = termSize();
  const meta = await vx.create({ cwd, name, ...size });
  if (!meta || meta.error) return toast(meta?.error || 'No se pudo abrir la sesión');
  prefs.set('recent', [cwd, ...prefs.get('recent', []).filter((p) => p !== cwd)].slice(0, 6));
  const s = addSession(meta, { focus: false });
  select(meta.id);
  // el enjambre arma la pantalla nueva
  if (s.el) window.vxSwarm?.build(s.el, $('btn-new'));
}

async function resume(id, { focus = true } = {}) {
  const s = S.get(id);
  if (!s || s.meta.running) return;
  if (s.resuming) return;
  s.resuming = true;
  try {
    s.pending = [];
    s.asleep = false;
    s.inputAt = Date.now(); // un permiso viejo no cuenta para el proceso nuevo
    makeTerm(s);
    if (focus) select(id);
    const meta = await vx.resume(id, { cols: s.term.cols, rows: s.term.rows });
    if (meta) Object.assign(s.meta, meta, { running: true });
    s.busy = false;
  } finally {
    s.resuming = false;
  }
  render();
}

// Detener corta el turno en curso: si está trabajando, se pregunta antes.
async function stopSession(id) {
  const s = S.get(id);
  if (!s?.meta.running) return;
  if (computeState(s) === 'working') {
    const ok = await openDialog({
      title: `¿Detener «${sessionLabels(s.meta).head}»?`,
      body: 'Está trabajando: se corta lo que está haciendo ahora. La conversación queda guardada y se puede reanudar.',
      ok: 'Detener',
      danger: true,
    });
    if (!ok) return;
  }
  vx.stop(id);
}

// Quitar de la lista (si está abierta, main la cierra). La conversación queda en disco.
async function removeSession(id) {
  const s = S.get(id);
  if (!s) return;
  await vx.remove(id);
  s.salida.tirar();
  dropGl(s);
  s.term?.dispose();
  s.el?.remove();
  S.delete(id);
  const at = order.indexOf(id);
  order = order.filter((x) => x !== id);
  if (panes?.includes(id)) {
    panes = null;
    layoutPanes();
    requestAnimationFrame(fitActive);
  }
  if (activeId === id) {
    activeId = null;
    const next = order[Math.min(at, order.length - 1)];
    if (next) select(next, { reveal: false });
  }
  render();
}

function closeOrRemove(id) {
  const s = S.get(id);
  if (!s) return;
  return s.meta.running ? stopSession(id) : removeSession(id);
}

// reveal: si está abierta la vista Agentes o una conversación de otra terminal, vuelve a la terminal
function select(id, { reveal = true } = {}) {
  if (!S.has(id)) return;
  if (reveal) {
    if (document.body.matches('.view-taller, .view-fabrica')) setView('sesiones');
    window.vxExt?.close();
  }
  if (!sbar.hidden && activeId !== id) closeSearch();
  hideImgPop(true);
  if (panes && !panes.includes(id)) panes[Math.max(0, panes.indexOf(activeId))] = id; // reemplaza el panel donde estás
  activeId = id;
  vx.setActive(id);
  const s = S.get(id);
  s.attention = false;
  layoutPanes();
  for (const pid of panes || [id]) {
    const x = S.get(pid);
    if (!x?.term) continue;
    x.salida.soltar();
    x.attention = false;
    if (x.term.options.fontSize !== fontSize) x.term.options.fontSize = fontSize;
    ensureGl(x);
  }
  fitActive();
  render();
  s.term?.focus();
  if (s.asleep && !s.meta.running) resume(id); // estaba en pausa desde el arranque: se abre al entrar
  requestAnimationFrame(() => {
    if (activeId !== id) return;
    fitActive();
    placeShown();
  });
}

function cycle(delta) {
  if (!order.length) return;
  const i = Math.max(0, order.indexOf(activeId));
  select(order[(i + delta + order.length) % order.length]);
}

// salta a la próxima sesión que te necesita (terminó un turno o pide permiso), después de la activa
function nextAttention() {
  for (const s of S.values()) s.state = computeState(s);
  const ids = order.filter((id) => needsYou(S.get(id)));
  if (!ids.length) return toast('Ninguna sesión te está esperando', 1800);
  const i = order.indexOf(activeId);
  select(ids.find((id) => order.indexOf(id) > i) || ids[0]);
}

// ---------- render ----------
const ICONS = {
  rename: '<svg viewBox="0 0 16 16"><path d="M3 13h3l7-7-3-3-7 7z"/></svg>',
  stop: '<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1"/></svg>',
  remove: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  play: '<svg viewBox="0 0 16 16"><path d="M5 3.5v9l7-4.5z"/></svg>',
};

// Los ítems de la lista se crean una vez y después sólo se les cambia lo que cambió. Antes se
// rearmaba la lista entera en cada cambio de título de cualquier sesión (varias veces por segundo
// con Claude trabajando): se perdía el hover y a veces el click caía en un elemento ya reemplazado.
const sessionEls = new Map(); // id -> li
const ownSubEls = new Map(); // "conversación:agente" -> li
function sessionEl(id) {
  const li = document.createElement('li');
  li.dataset.id = id;
  li.draggable = true;
  li.innerHTML =
    '<span class="s-dot"></span><span class="s-name"></span><span class="s-badge"></span><span class="s-title"></span>' +
    '<span class="s-meta"><span class="s-cwd"></span><span class="s-branch"></span><span class="s-ctx"></span><span class="s-ago"></span></span>' + EXTRA_HTML + '<span class="s-actions"></span>';
  li.$ = Object.fromEntries(['name', 'badge', 'title', 'cwd', 'branch', 'ctx', 'ago', 'actions', 'key', 'stage', 'clash'].map((k) => [k, li.querySelector(`.s-${k}`)]));
  return li;
}
const agoLabel = (s, idx) => (idx < 9 ? `alt+${idx + 1} · ` : '') + ago(s.meta.lastActivity || s.meta.createdAt);
function updateSessionEl(li, s, idx) {
  const cls = `session st-${s.state}` + (s.meta.id === activeId ? ' active' : panes?.includes(s.meta.id) ? ' paned' : '') + (li.classList.contains('dragging') ? ' dragging' : '') + (li.classList.contains('drop-above') ? ' drop-above' : '');
  if (li.className !== cls) li.className = cls;
  if (li.running !== s.meta.running) {
    li.running = s.meta.running;
    li.$.actions.innerHTML =
      `<button data-act="rename" title="Renombrar">${ICONS.rename}</button>` +
      (s.meta.running
        ? `<button data-act="stop" title="Detener">${ICONS.stop}</button>`
        : `<button data-act="resume" title="Reanudar">${ICONS.play}</button><button data-act="remove" class="danger" title="Quitar de la lista">${ICONS.remove}</button>`);
  }
  const lb = sessionLabels(s.meta);
  if (!li.$.name.querySelector('input')) setText(li.$.name, lb.head); // no pisar un renombrado en curso
  setText(li.$.badge, STATE_LABEL[s.state]);
  setText(li.$.title, lb.sub);
  setText(li.$.cwd, cwdLabel(s.meta.cwd));
  setText(li.$.branch, s.meta.branch ? `⎇ ${s.meta.branch}` : '');
  setText(li.$.ago, agoLabel(s, idx));
  const ctx = s.meta.running ? ctxOf(s) : 0;
  setText(li.$.ctx, ctx ? fmtTok(ctx) : '');
  li.$.ctx.classList.toggle('high', ctx >= CTX_ALTO);
  const extra = fillExtra(li, s.meta.claudeSessionId, `${s.meta.name} ${s.meta.title}`);
  const tip = [lb.head, lb.sub, shortPath(s.meta.cwd), ...extra, s.state === 'permission' ? permissionOf(s)?.detail : ''].filter(Boolean).join('\n');
  if (li.title !== tip) li.title = tip;
}

// Varios cambios en el mismo cuadro (títulos, estados, presencia) hacen un solo dibujo.
let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  // con la ventana oculta no hay cuadros: el timer asegura que el estado (y el aviso a main) no se atrase
  const run = () => {
    if (!renderQueued) return;
    renderQueued = false;
    renderNow();
  };
  requestAnimationFrame(run);
  setTimeout(run, 250);
}

let lastStats = '';
let lastCounts = '';
function renderNow() {
  const counts = { working: 0, permission: 0, attention: 0, idle: 0, exited: 0, asleep: 0 };
  for (const s of S.values()) counts[(s.state = computeState(s))]++;

  const used = new Set();
  const nodes = order.flatMap((id, i) => {
    const s = S.get(id);
    let li = sessionEls.get(id);
    if (!li) sessionEls.set(id, (li = sessionEl(id)));
    updateSessionEl(li, s, i);
    return [li, ...subRows(s.meta.claudeSessionId, ownSubEls, used)];
  });
  for (const id of [...sessionEls.keys()]) if (!S.has(id)) sessionEls.delete(id);
  for (const k of [...ownSubEls.keys()]) if (!used.has(k)) ownSubEls.delete(k);
  reconcile($('session-list'), nodes);
  setText($('count'), String(order.length));

  const waiting = counts.attention + counts.permission;
  const stats = [
    counts.working && `<span class="stat"><i class="st-led w"></i><b>${counts.working}</b> trabajando</span>`,
    waiting && `<button class="stat jump" data-jump title="Ver y contestar lo que te espera (Ctrl+Shift+E) · Ctrl+Shift+A va a la próxima"><i class="st-led a"></i><b>${waiting}</b> ${waiting > 1 ? 'te esperan' : 'te espera'}${counts.permission ? ` · ${counts.permission} con permiso` : ''}</button>`,
  ].filter(Boolean).join('');
  if (stats !== lastStats) $('stats').innerHTML = lastStats = stats;
  const sb = `<span class="sb-c w"><b>${counts.working}</b> trabajando</span> · <span class="sb-c a"><b>${waiting}</b> esperando</span> · <span class="sb-c"><b>${counts.idle}</b> listas</span> · <span class="sb-c"><b>${counts.exited}</b> cerradas</span>${counts.asleep ? ` · <span class="sb-c"><b>${counts.asleep}</b> en pausa</span>` : ''}`;
  if (sb !== lastCounts) $('sb-counts').innerHTML = lastCounts = sb;

  for (const x of S.values()) x.el?.classList.toggle('st-working', x.state === 'working');
  window.vxPend?.sync();
  const s = S.get(activeId);
  $('empty').hidden = !!s;
  $('stage-head').hidden = !s;
  let ov = document.querySelector('.term-overlay');
  if (!s) {
    // sin sesión activa no puede quedar colgado el cartel de una sesión cerrada
    ov?.remove();
    return;
  }
  const st = $('sh-status');
  const stCls = `sh-status st-${s.state}`;
  if (st.className !== stCls) st.className = stCls;
  setText(st, STATE_LABEL[s.state]);
  const lb = sessionLabels(s.meta);
  setText($('sh-name'), lb.head);
  const ctx = s.meta.running ? ctxOf(s) : 0;
  setText($('sh-cwd'), shortPath(s.meta.cwd) + (s.meta.branch ? `  ⎇ ${s.meta.branch}` : '') + (ctx ? `  ·  contexto ${fmtTok(ctx)}${ctx >= CTX_ALTO ? ' (conviene /compact o /clear)' : ''}` : ''));
  setText($('sh-title'), lb.sub);
  setText($('sh-action'), s.meta.running ? 'Detener' : 'Reanudar');

  // overlay de sesión cerrada
  if (!s.meta.running && !s.resuming) {
    if (!ov) {
      ov = document.createElement('div');
      ov.className = 'term-overlay';
      $('terminals').appendChild(ov);
    }
    const side = panes ? (panes[0] === s.meta.id ? ' pane-l' : ' pane-r') : '';
    if (ov.className !== 'term-overlay' + side) ov.className = 'term-overlay' + side;
    const key = `${s.meta.id}|${s.meta.exitCode}`;
    if (ov.dataset.k !== key) {
      ov.dataset.k = key;
      ov.innerHTML = `<div class="box"><h2>Sesión cerrada</h2>
        <p>${s.meta.exitCode != null ? `Claude salió (código ${Number(s.meta.exitCode)}). ` : ''}La conversación sigue guardada.</p>
        <button class="primary" data-resume>Reanudar conversación <span class="kbds"><kbd>Enter</kbd></span></button></div>`;
      ov.querySelector('[data-resume]').onclick = () => resume(s.meta.id);
    }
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
  if (s.term) s.salida.recibir(data, !isShown(id) && computeState(s) === 'working');
  else s.pending.push(data);
});

vx.on('pty:exit', (id, code) => {
  const s = S.get(id);
  if (!s) return;
  s.salida.soltar();
  s.meta.running = false;
  s.meta.exitCode = code;
  s.busy = false;
  render();
});

vx.on('session:focus', (id) => select(id));
vx.on('sessions:meta', (id, patch) => {
  const s = S.get(id);
  if (!s || !patch) return;
  Object.assign(s.meta, patch);
  render();
});
vx.on('win:state', (max) => {
  $('wc-max').title = max ? 'Restaurar' : 'Maximizar';
  $('wc-max').innerHTML = max
    ? '<svg viewBox="0 0 12 12"><rect x="2" y="4" width="6" height="6" /><path d="M4 4V2h6v6H8" /></svg>'
    : '<svg viewBox="0 0 12 12"><rect x="2.5" y="2.5" width="7" height="7" /></svg>';
});
window.addEventListener('focus', () => {
  windowFocused = true;
  const s = S.get(activeId);
  if (s) s.attention = false;
  render();
});
window.addEventListener('blur', () => (windowFocused = false));

const tickClock = () => setText($('sb-clock'), new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }));
setInterval(() => {
  tickClock();
  order.forEach((id, i) => {
    const li = sessionEls.get(id);
    if (li) setText(li.$.ago, agoLabel(S.get(id), i));
  });
}, 15000);

new ResizeObserver(() => fitSoon()).observe($('terminals'));

// soltar archivos sobre la terminal escribe su ruta (imágenes, logs, lo que sea), como en otras terminales
{
  const zone = $('terminals');
  const shq = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  zone.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    zone.classList.add('dropping');
  });
  zone.addEventListener('dragleave', (e) => !zone.contains(e.relatedTarget) && zone.classList.remove('dropping'));
  zone.addEventListener('drop', (e) => {
    zone.classList.remove('dropping');
    if (!hasFiles(e)) return;
    e.preventDefault();
    const box = e.target.closest?.('.term');
    const s = [...S.values()].find((x) => x.el && x.el === box) || S.get(activeId);
    if (!s?.term || !s.meta.running) return toast('Abrí o reanudá una sesión para soltar archivos');
    const paths = [...e.dataTransfer.files].map((f) => vx.pathForFile(f)).filter(Boolean);
    if (!paths.length) return;
    s.term.paste(paths.map(shq).join(' ') + ' ');
    s.term.focus();
  });
}

// ---------- sidebar interacción ----------
$('session-list').addEventListener('click', (e) => {
  if (e.target.closest('.sub')) return; // subagentes: los maneja el bloque de abajo
  const li = e.target.closest('.session');
  if (!li) return;
  const id = li.dataset.id;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'rename') return startRename(li, id);
  if (act === 'stop') return stopSession(id);
  if (act === 'resume') return resume(id);
  if (act === 'remove') return removeSession(id);
  select(id);
});
$('session-list').addEventListener('dblclick', (e) => {
  const li = e.target.closest('.session');
  if (li && e.target.closest('.s-name')) startRename(li, li.dataset.id);
});

function startRename(li, id) {
  const s = S.get(id);
  if (!s) return;
  const box = li.querySelector('.s-name');
  if (box.querySelector('input')) return;
  const input = document.createElement('input');
  input.value = sessionLabels(s.meta).head;
  input.maxLength = 120;
  input.spellcheck = false;
  box.replaceChildren(input);
  li.draggable = false; // si no, seleccionar texto con el mouse arrastra la sesión
  input.focus();
  input.select();
  let closed = false;
  const done = (save) => {
    if (closed) return; // Enter saca el input y eso dispara blur: una sola vez
    closed = true;
    const v = input.value.trim();
    input.remove();
    li.draggable = true;
    if (save && v && v !== sessionLabels(s.meta).head) {
      s.meta.name = v;
      vx.update(id, { name: v });
    }
    render();
    S.get(activeId)?.term?.focus();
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
const clearDrag = () => {
  dragId = null;
  document.querySelectorAll('.drop-above, .dragging').forEach((x) => x.classList.remove('drop-above', 'dragging'));
};
$('session-list').addEventListener('dragover', (e) => {
  if (!dragId) return; // sólo el reordenado de sesiones; los archivos van a la terminal
  e.preventDefault();
  const over = e.target.closest('.session');
  for (const x of document.querySelectorAll('.drop-above')) if (x !== over) x.classList.remove('drop-above');
  over?.classList.add('drop-above');
});
$('session-list').addEventListener('drop', (e) => {
  e.preventDefault();
  const target = e.target.closest('.session')?.dataset.id;
  if (dragId && target && dragId !== target) {
    order = order.filter((x) => x !== dragId);
    order.splice(order.indexOf(target), 0, dragId);
    vx.reorder(order);
  }
  clearDrag();
  render();
});
$('session-list').addEventListener('dragend', () => {
  clearDrag();
  render();
});

$('sh-action').onclick = () => {
  const s = S.get(activeId);
  if (!s) return;
  s.meta.running ? stopSession(s.meta.id) : resume(s.meta.id);
};
$('stats').addEventListener('click', (e) => e.target.closest('[data-jump]') && window.vxPend.toggle());

// ---------- modal nueva sesión ----------
let folders = [];
let flat = [];
let sel = 0;

async function openModal() {
  folders = await vx.suggested();
  // lo último que usaste va primero: casi siempre se abre otra sesión en la misma carpeta
  const recent = [...new Set([...prefs.get('recent', []), ...[...S.values()].sort((a, b) => (b.meta.lastActivity || 0) - (a.meta.lastActivity || 0)).map((x) => x.meta.cwd)])].slice(0, 4);
  if (recent.length) folders = [{ label: 'recientes', items: recent }, ...folders];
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
// tamaño de letra como en GNOME Terminal: Ctrl y + / − / 0 (Ctrl+Shift+− sigue siendo el deshacer de Claude)
const zoomKey = (e) => {
  if (!e.ctrlKey || e.altKey || e.metaKey) return 0;
  if (e.key === '+' || e.key === '=') return 1;
  if (e.key === '-' && !e.shiftKey) return -1;
  if (e.key === '0' && !e.shiftKey) return 2;
  return 0;
};
function isAppShortcut(e) {
  if (e.ctrlKey && e.shiftKey && ['KeyT', 'KeyW', 'KeyF', 'KeyG', 'KeyA', 'KeyE', 'KeyB', 'KeyP', 'KeyD', 'KeyR'].includes(e.code)) return true;
  if (zoomKey(e)) return true;
  if (e.ctrlKey && (e.key === 'Tab' || e.key === 'PageUp' || e.key === 'PageDown')) return true;
  if (e.altKey && !e.ctrlKey && /^Digit[1-9]$/.test(e.code)) return true;
  if (e.ctrlKey && e.shiftKey && e.code === 'Enter') return true;
  return false;
}

window.addEventListener(
  'keydown',
  (e) => {
    if (document.querySelector('.modal-back:not([hidden])')) return;
    if (document.activeElement?.tagName === 'INPUT') return;
    const s = S.get(activeId);
    const onTerminal = !document.body.classList.contains('view-taller') && !document.body.classList.contains('ext-on');
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && onTerminal && s && !s.meta.running) {
      e.preventDefault();
      return resume(s.meta.id);
    }
    if (!isAppShortcut(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const zoom = zoomKey(e);
    if (zoom) setFontSize(zoom === 2 ? FONT_DEFAULT : fontSize + zoom);
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') openModal();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyA') nextAttention();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyE') window.vxPend.toggle();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyB') toggleSidebar();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyP') openPalette();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyD') toggleSplit();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyR') repaintAll(true);
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') openSearch();
    else if (e.ctrlKey && e.shiftKey && e.code === 'KeyG') window.vxBuscar.open();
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

// ---------- panel lateral: ocultar (Ctrl+Shift+B) y cambiar el ancho arrastrando el borde ----------
function toggleSidebar(off = !document.body.classList.contains('sb-off')) {
  document.body.classList.toggle('sb-off', off);
  prefs.set('sidebarOff', off);
}
{
  if (prefs.get('sidebarOff', false)) document.body.classList.add('sb-off');
  const setW = (w) => document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
  const saved = Number(prefs.get('sidebarW', 0));
  if (saved) setW(saved);
  const grip = $('sb-resizer');
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('on');
    let w = 0;
    const move = (ev) => setW((w = Math.round(Math.min(560, Math.max(220, ev.clientX)))));
    const up = () => {
      grip.classList.remove('on');
      grip.removeEventListener('pointermove', move);
      if (w) prefs.set('sidebarW', w);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  grip.addEventListener('dblclick', () => {
    document.documentElement.style.removeProperty('--sidebar-w');
    prefs.set('sidebarW', 0);
  });
  $('sb-toggle').onclick = () => toggleSidebar();
}

// ---------- atajos: ayuda ----------
const SHORTCUTS = [
  ['Sesiones'],
  ['Ctrl ⇧ T', 'Nueva sesión'],
  ['Ctrl ⇧ P', 'Ir a… (buscar sesión o acción por nombre)'],
  ['Ctrl ⇧ G', 'Buscar en todas las conversaciones'],
  ['Alt 1…9', 'Ir a la sesión N'],
  ['Ctrl Tab · Ctrl ⇧ Tab', 'Sesión siguiente / anterior'],
  ['Ctrl ⇧ E', 'Te necesitan: ver y contestar todo lo que te espera'],
  ['Ctrl ⇧ A', 'Ir a la próxima que te espera o pide permiso'],
  ['Ctrl ⇧ W', 'Detener la sesión (o quitarla si ya está cerrada)'],
  ['Enter', 'Reanudar la sesión cerrada'],
  ['Terminal'],
  ['Ctrl ⇧ F', 'Buscar en la terminal'],
  ['Ctrl ⇧ C · Ctrl ⇧ V', 'Copiar / pegar'],
  ['⇧ Enter', 'Salto de línea en el mensaje'],
  ['Ctrl +  ·  Ctrl −  ·  Ctrl 0', 'Letra más grande / más chica / normal'],
  ['~Soltar archivos', 'Escribe su ruta en la terminal'],
  ['Ventana'],
  ['Ctrl ⇧ B', 'Mostrar u ocultar el panel de sesiones'],
  ['Ctrl ⇧ D', 'Vista dividida: dos sesiones lado a lado (o click derecho → Abrir al lado)'],
  ['Ctrl ⇧ R', 'Redibujar la terminal (si se ve rota después de un cuelgue de la GPU)'],
  ['~Click derecho', 'Menú de la sesión o de la terminal'],
];
function showShortcuts() {
  const box = document.createElement('div');
  box.className = 'keys';
  for (const [k, what] of SHORTCUTS) {
    if (!what) {
      box.appendChild(Object.assign(document.createElement('h3'), { textContent: k }));
      continue;
    }
    const row = document.createElement('div');
    const keys = document.createElement('span');
    for (const part of k.startsWith('~') ? [] : k.split(' · ')) {
      if (keys.childNodes.length) keys.append(' · ');
      for (const key of part.trim().split(/\s+/)) keys.appendChild(Object.assign(document.createElement('kbd'), { textContent: key }));
    }
    if (k.startsWith('~')) keys.textContent = k.slice(1); // no es una tecla
    row.append(keys, Object.assign(document.createElement('span'), { textContent: what }));
    box.appendChild(row);
  }
  openDialog({ title: 'Atajos', body: box, ok: 'Listo', cancel: '' });
}
$('foot-keys').onclick = showShortcuts;
