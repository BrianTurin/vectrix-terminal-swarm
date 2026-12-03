// Intro "entrando al futuro de los vehículos": video (assets/intro.mp4) con capas encima.
// - Túnel (7.2–9.5 s) en cámara lenta, con rampa de velocidad para salir sin tirón.
// - Warp: ARTEKIUM cruza hacia la cámara y llega justo con el flash del cambio a día.
// - Ciudad de día: logo Vectrix + frase; el último cuadro queda congelado con un zoom lento.
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  if (q.get('intro') === '0' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const MUTE = q.get('mute') === '1';

  // tiempos en segundos del video
  const T = {
    firma: 9.5, // ARTEKIUM sale del warp…
    flash: 10.24, // …y pasa por la cámara justo cuando aparece la ciudad de día
    logo: 10.3,
    tagline: 10.85,
    hold: 1.9, // segundos de cuadro congelado después del final del video
    out: 0.6,
  };
  const TAGLINE = 'BIENVENIDO AL FUTURO DE LOS VEHÍCULOS';
  const TAG_CPS = 0.032;

  const el = document.createElement('div');
  el.className = 'intro intro-video';
  el.innerHTML = `
    <video class="intro-media" src="../../assets/intro.mp4" preload="auto" playsinline ${MUTE ? 'muted' : ''}></video>
    <canvas class="intro-canvas"></canvas>
    <div class="intro-vignette"></div>
    <div class="intro-scrim"></div>
    <div class="intro-flash"></div>
    <div class="intro-logo">
      <span class="isologo"></span>
      <img src="../../assets/vectrix-logo-white-tight.webp" alt="Vectrix" />
      <p class="tagline"></p>
    </div>
    <div class="intro-skip">click o cualquier tecla para saltar</div>`;
  document.body.appendChild(el);
  document.body.classList.add('intro-on');

  const $ = (s) => el.querySelector(s);
  const video = $('.intro-media');
  const cv = $('.intro-canvas');
  const g = cv.getContext('2d');
  const tagEl = $('.tagline');

  // logo oficial de Artekium (versión clara, del sitio artekium.com)
  // se rasteriza una sola vez con su brillo; escalar un SVG con sombra en cada cuadro hacía perder cuadros
  let logoBmp = null;
  const artekium = new Image();
  artekium.onload = () => {
    const w = 1200;
    const h = Math.round((w * artekium.naturalHeight) / artekium.naturalWidth);
    const pad = 60;
    const c = document.createElement('canvas');
    c.width = w + pad * 2;
    c.height = h + pad * 2;
    const x = c.getContext('2d');
    x.shadowColor = 'rgba(150,170,255,0.9)';
    x.shadowBlur = 40;
    x.drawImage(artekium, pad, pad, w, h);
    logoBmp = c;
  };
  artekium.src = '../../assets/artekium-logo-white.svg';

  let W = 0;
  let H = 0;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = innerWidth;
    H = innerHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  addEventListener('resize', resize);

  // ARTEKIUM sale del warp y pasa por la cámara justo con el flash del cambio a día
  function drawFirma(t) {
    const u = (t - T.firma) / (T.flash + 0.12 - T.firma);
    if (u < 0 || u > 1 || !logoBmp) return;
    const p = Math.pow(u, 2.6);
    const s = 0.2 + 7 * p;
    const w = Math.min(W * 0.34, 520) * (logoBmp.width / 1200);
    const h = (w * logoBmp.height) / logoBmp.width;
    g.save();
    g.globalAlpha = Math.min(1, u / 0.15) * (u > 0.85 ? (1 - u) / 0.15 : 1);
    g.translate(W / 2, H * 0.4);
    g.scale(s, s);
    g.drawImage(logoBmp, -w / 2, -h / 2, w, h);
    g.restore();
  }

  // ---------- reloj: el del video; al terminar sigue con el reloj del sistema (cuadro congelado) ----------
  let endedAt = null;
  let done = false;
  let exiting = false;
  const clock = () => (endedAt === null ? video.currentTime : video.duration + (performance.now() - endedAt) / 1000);
  video.addEventListener('ended', () => (endedAt = performance.now()));
  video.addEventListener('error', () => finish());

  function frame() {
    if (done) return;
    const t = clock();
    g.clearRect(0, 0, W, H);
    drawFirma(t);
    el.classList.toggle('p-flash', t >= T.flash);
    el.classList.toggle('p-logo', t >= T.logo);
    const nch = Math.floor(Math.max(0, t - T.tagline) / TAG_CPS);
    const txt = TAGLINE.slice(0, nch);
    if (tagEl.textContent !== txt) tagEl.textContent = txt;
    if (endedAt !== null && t >= video.duration + T.hold) exit();
    requestAnimationFrame(frame);
  }

  function exit() {
    if (exiting) return;
    exiting = true;
    el.classList.add('p-exit');
    document.body.classList.add('intro-reveal');
    const v0 = video.volume;
    const t0 = performance.now();
    const fade = () => {
      const k = Math.min(1, (performance.now() - t0) / (T.out * 1000));
      video.volume = v0 * (1 - k);
      if (k < 1 && !done) requestAnimationFrame(fade);
    };
    fade();
    setTimeout(finish, T.out * 1000);
  }

  function finish() {
    if (done) return;
    done = true;
    removeEventListener('keydown', block, true);
    removeEventListener('mousedown', block, true);
    removeEventListener('resize', resize);
    video.pause();
    el.remove();
    document.body.classList.remove('intro-on');
    document.body.classList.add('intro-reveal');
    window.dispatchEvent(new Event('vx:intro-done'));
  }

  function block(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    exit();
  }
  addEventListener('keydown', block, true);
  addEventListener('mousedown', block, true);

  // arranca cuando la ventana ya se ve (primer cuadro pintado)
  requestAnimationFrame(() => {
    video.play().catch(() => {
      // sin permiso de audio: mejor mudo que nada
      video.muted = true;
      video.play().catch(() => finish());
    });
    requestAnimationFrame(frame);
  });
})();
