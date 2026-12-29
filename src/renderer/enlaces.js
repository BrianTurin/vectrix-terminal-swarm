// ---------- imágenes de Claude Code: [Image #N] ----------
// Claude Code sólo escribe el texto; la imagen está en su carpeta temporal (la lee main).
const imgCache = new Map(); // "sid:n" -> Promise<dataURL|null>
function claudeImage(s, n) {
  const sid = s.meta.claudeSessionId;
  if (!sid) return Promise.resolve(null);
  const k = `${sid}:${n}`;
  if (!imgCache.has(k)) {
    const p = vx.claudeImage(sid, s.meta.cwd, n).catch(() => null);
    imgCache.set(k, p);
    // si todavía no estaba en disco, no queda "no disponible" para siempre: se vuelve a pedir
    p.then((url) => !url && setTimeout(() => imgCache.get(k) === p && imgCache.delete(k), 2500));
  }
  return imgCache.get(k);
}
const imgPop = document.createElement('div');
imgPop.className = 'img-pop';
imgPop.hidden = true;
document.body.appendChild(imgPop);
let imgPopFor = null;
let imgPopHide = null;
// Claude Code redibuja seguido y xterm reevalúa los links: llegan leave+hover seguidos. Para que no
// parpadee, el cierre espera un poco y si vuelve el mismo hover no se redibuja nada.
function showImgPop(s, n, ev) {
  clearTimeout(imgPopHide);
  const key = `${s.meta.id}:${n}`;
  if (imgPopFor === key) return;
  imgPopFor = key;
  claudeImage(s, n).then((url) => {
    if (imgPopFor !== key) return;
    imgPop.innerHTML = url ? `<img src="${url}" alt=""><span>Imagen #${n} · clic para ampliar</span>` : `<span>Imagen #${n} no disponible</span>`;
    imgPop.hidden = false;
    const pad = 16, w = Math.min(480, innerWidth - 2 * pad);
    imgPop.style.left = `${Math.min(ev.clientX + 14, innerWidth - w - pad)}px`;
    imgPop.style.top = `${ev.clientY + 18 + 380 > innerHeight ? Math.max(pad, ev.clientY - 380) : ev.clientY + 18}px`;
  });
}
function hideImgPop(now) {
  clearTimeout(imgPopHide);
  const go = () => {
    imgPopFor = null;
    imgPop.hidden = true;
  };
  if (now === true) go();
  else imgPopHide = setTimeout(go, 180);
}
function openImgBox(s, n) {
  hideImgPop(true);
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
// texto de una línea por celda: así las columnas coinciden aunque haya caracteres anchos antes
function lineCells(line) {
  let text = '';
  const cols = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    const ch = cell?.getChars() || '';
    if (!ch && cell?.getWidth() === 0) continue;
    for (const c of ch || ' ') {
      text += c;
      cols.push(x);
    }
  }
  return { text, cols };
}
const IMG_RE = /\[Image #(\d+)\]/g;
function registerImageLinks(term, s) {
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      const { text, cols } = lineCells(line);
      const out = [];
      for (const m of text.matchAll(IMG_RE)) {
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

// Rutas de archivos/carpetas que existen (absolutas o ~/…, con espacios): clic → abre la carpeta con el
// archivo marcado (o la carpeta misma). La existencia la resuelve main; se cachea por texto de línea.
const pathCache = new Map(); // texto de la línea -> Promise<[{start,end,path}]>
function findPathsCached(text) {
  let p = pathCache.get(text);
  if (!p) {
    if (pathCache.size > 400) pathCache.clear();
    p = vx.findPaths(text).catch(() => []);
    pathCache.set(text, p);
    setTimeout(() => pathCache.get(text) === p && pathCache.delete(text), 20000); // el archivo pudo aparecer
  }
  return p;
}
function registerPathLinks(term) {
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      const { text, cols } = lineCells(line);
      if (!/(?:^|[\s'"`(\[«])~?\/[^\s/]/.test(text)) return cb(undefined);
      findPathsCached(text).then((found) => {
        if (!found.length) return cb(undefined);
        cb(found.map((f) => ({
          range: { start: { x: cols[f.start] + 1, y }, end: { x: cols[f.end - 1] + 1, y } },
          text: text.slice(f.start, f.end),
          decorations: { underline: true, pointerCursor: true },
          hover: () => (term.element.title = 'clic: abrir la carpeta'),
          leave: () => term.element.removeAttribute('title'),
          activate: () => {
            term.element.removeAttribute('title');
            vx.revealPath(f.path);
          },
        })));
      });
    },
  });
}

// Nombres de sesiones vivas ("vectra-46", los de ~/.claude/sessions) como links: clic → su terminal en la
// consola, o su conversación si corre en otra terminal. Sólo los nombres que existen ahora.
let sessionNameRe = null;
let sessionNameSig = '';
function sessionNamePattern() {
  const names = [...new Set([...TALLER_BY_ID.values()].map((a) => a.name).filter((n) => n && n.length >= 4))];
  const sig = names.join('\n');
  if (sig !== sessionNameSig) {
    sessionNameSig = sig;
    const alts = names.sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    sessionNameRe = alts.length ? new RegExp(`(?<![\\w./-])(?:${alts.join('|')})(?![\\w/-])`, 'g') : null;
  }
  return sessionNameRe;
}
function sessionByName(name) {
  for (const a of TALLER_BY_ID.values()) if (a.name === name) return a;
  return null;
}
const ownByClaudeId = (cid) => [...S.values()].find((x) => x.meta.claudeSessionId === cid);
function registerSessionLinks(term, s) {
  term.registerLinkProvider({
    provideLinks(y, cb) {
      const re = sessionNamePattern();
      const line = re && term.buffer.active.getLine(y - 1);
      if (!line) return cb(undefined);
      const { text, cols } = lineCells(line);
      const out = [];
      for (const m of text.matchAll(re)) {
        const a = sessionByName(m[0]);
        if (!a || a.id === s.meta.claudeSessionId) continue; // la propia no lleva a ningún lado
        const name = m[0];
        out.push({
          range: { start: { x: cols[m.index] + 1, y }, end: { x: cols[m.index + name.length - 1] + 1, y } },
          text: name,
          decorations: { underline: true, pointerCursor: true },
          hover: () => {
            const live = sessionByName(name);
            if (!live) return;
            const where = ownByClaudeId(live.id) ? 'clic: ir a su terminal' : 'clic: ver su conversación (corre fuera de la consola)';
            term.element.title = [live.title, where].filter(Boolean).join('\n');
          },
          leave: () => term.element.removeAttribute('title'),
          activate: () => {
            term.element.removeAttribute('title');
            const live = sessionByName(name); // pudo cerrarse desde que se dibujó el link
            if (!live) return;
            const own = ownByClaudeId(live.id);
            if (own) select(own.meta.id);
            else window.vxExt?.open(live.id);
          },
        });
      }
      cb(out.length ? out : undefined);
    },
  });
}

// Miniaturas dibujadas en la terminal al lado de cada [Image #N]. La pantalla es de Claude Code (no se
// pueden insertar filas), así que van pegadas a la derecha de "⎿ [Image #N]" y crecen hacia abajo
// mientras haya celdas vacías, sin tapar texto. Una por imagen en pantalla.
const imgSize = new Map(); // url -> Promise<{w,h}|null>
function imageSize(url) {
  if (!imgSize.has(url))
    imgSize.set(url, new Promise((res) => {
      const im = new Image();
      im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
      im.onerror = () => res(null);
      im.src = url;
    }));
  return imgSize.get(url);
}
const INLINE_MAX_ROWS = 8;
function inlineImages(term, s) {
  const layer = document.createElement('div');
  layer.className = 'vx-img-layer';
  const thumbs = new Map(); // n -> <img>
  const sizes = new Map(); // "sesión:n" -> {url,w,h} | {at} mientras carga | {failed,at} si no estaba
  let timer = null;
  const blank = (line, c0, c1) => {
    if (!line) return false;
    for (let x = c0; x < c1; x++) {
      const ch = line.getCell(x)?.getChars();
      if (ch && ch !== ' ') return false;
    }
    return true;
  };
  const place = () => {
    timer = null;
    if (!isShown(s.meta.id)) return; // oculta: no hay nada que acomodar
    const screen = term.element?.querySelector('.xterm-screen');
    if (!screen || !screen.clientWidth || !s.meta.claudeSessionId) return;
    if (layer.parentElement !== screen) screen.appendChild(layer);
    const buf = term.buffer.active;
    const cw = screen.clientWidth / term.cols;
    const ch = screen.clientHeight / term.rows;
    const best = new Map(); // n -> {row, col, rows, wCols}
    for (let r = 0; r < term.rows; r++) {
      const line = buf.getLine(buf.viewportY + r);
      if (!line) continue;
      const raw = line.translateToString(true);
      if (!raw.includes('[Image #')) continue;
      const { text, cols } = lineCells(line);
      for (const m of text.matchAll(IMG_RE)) {
        const n = +m[1];
        const key = `${s.meta.claudeSessionId}:${n}`;
        const sz = sizes.get(key);
        if (!sz?.url) {
          if (!sz || (sz.failed && Date.now() - sz.at > 4000)) {
            sizes.set(key, { at: Date.now() });
            const fail = () => sizes.set(key, { failed: true, at: Date.now() });
            claudeImage(s, n).then((url) => (url ? imageSize(url).then((d) => (d ? (sizes.set(key, { url, ...d }), schedule()) : fail())) : fail()));
          }
          continue;
        }
        // sólo pegada a una mención que cierra la línea (la de "⎿ [Image #N]"): al lado de otro texto queda suelta
        if (text.slice(m.index + m[0].length).trim()) continue;
        const c0 = cols[m.index + m[0].length - 1] + 3;
        if (c0 >= term.cols - 3) continue;
        // ancho en celdas para k filas de alto, sin pasar el 45% de la terminal
        const need = (k) => Math.min(Math.ceil((k * ch * sz.w) / sz.h / cw), Math.floor(term.cols * 0.45));
        let k = 1;
        const fits = (k2) => {
          const c1 = c0 + need(k2);
          if (c1 > term.cols || r + k2 > term.rows) return false;
          for (let i = 0; i < k2; i++) if (!blank(buf.getLine(buf.viewportY + r + i), i === 0 ? c0 : c0 - 1, c1)) return false;
          return true;
        };
        if (!fits(1)) continue;
        while (k < INLINE_MAX_ROWS && fits(k + 1)) k++;
        const cand = { row: r, col: c0, rows: k, wCols: need(k), url: sz.url };
        if (!best.has(n) || best.get(n).rows <= k) best.set(n, cand);
      }
    }
    for (const [n, el] of thumbs) if (!best.has(n)) (el.remove(), thumbs.delete(n));
    for (const [n, b] of best) {
      let el = thumbs.get(n);
      if (el && el.getAttribute('src') !== b.url) (el.remove(), thumbs.delete(n), (el = null));
      if (!el) {
        el = document.createElement('img');
        el.className = 'vx-img-inline';
        el.alt = `Imagen #${n}`;
        el.title = `Imagen #${n} · clic para ampliar`;
        el.src = b.url;
        el.onclick = () => openImgBox(s, n);
        layer.appendChild(el);
        thumbs.set(n, el);
      }
      const pad = 2;
      Object.assign(el.style, {
        left: `${b.col * cw}px`,
        top: `${b.row * ch + pad}px`,
        height: `${b.rows * ch - 2 * pad}px`,
        maxWidth: `${b.wCols * cw}px`,
      });
    }
  };
  const schedule = () => { if (!timer && isShown(s.meta.id)) timer = setTimeout(place, 80); };
  term.onWriteParsed(schedule);
  term.onScroll(schedule);
  term.onResize(schedule);
  term.buffer.onBufferChange(schedule);
  s.placeImages = schedule;
}
