// Intro "entrando al futuro de los vehículos": video (assets/intro.mp4) con capas encima.
// - Túnel (7.2–9.5 s) en cámara lenta, con rampa de velocidad para salir sin tirón.
// - Warp: ARTEKIUM aparece, se deja leer y cruza hacia la cámara justo con el flash del cambio a día.
// - Ciudad de día: logo Vectrix + frase; el último cuadro queda congelado con un zoom lento.
//
// Para que no se trabe: todo lo que se mueve encima del video es transform/opacity (lo resuelve la GPU,
// sin repintar), no hay filtros animados a pantalla completa y la consola no abre ninguna sesión hasta
// que la intro empieza a irse (window.vxIntroGate; app.js lo espera antes de arrancar las sesiones).
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  if (q.get('intro') === '0' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const MUTE = q.get('mute') === '1';

  let openGate = () => {};
  window.vxIntroGate = new Promise((r) => (openGate = r));
  // pase lo que pase con el video, la consola arranca
  const failsafe = setTimeout(() => finish(), 25000);

  // tiempos en segundos del video
  const T = {
    firma: 8.55, // ARTEKIUM sale del fondo del túnel (oscuro: se lee) y se queda ~1,3 s a tamaño de lectura…
    flash: 10.24, // …y pasa por la cámara justo cuando aparece la ciudad de día
    logo: 10.3,
    tagline: 10.85,
    hold: 2.4, // segundos de cuadro congelado después del final del video (la frase completa se lee ~2 s)
    out: 0.6,
  };
  const TAGLINE = 'BIENVENIDO AL FUTURO DE LOS VEHÍCULOS';
  const TAG_CPS = 0.024;

  const el = document.createElement('div');
  el.className = 'intro intro-video';
  el.innerHTML = `
    <video class="intro-media" src="../../assets/intro.mp4" preload="auto" playsinline ${MUTE ? 'muted' : ''}></video>
    <div class="intro-vignette"></div>
    <div class="intro-scrim"></div>
    <div class="intro-flash"></div>
    <div class="intro-logo">
      <span class="isologo"></span>
      <img src="../../assets/vectrix-logo-white-tight.webp" alt="Vectrix" />
      <p class="tagline"><span class="on"></span><span class="off"></span></p>
    </div>
    <div class="intro-skip">click o cualquier tecla para saltar</div>`;
  document.body.appendChild(el);
  document.body.classList.add('intro-on');

  const $ = (s) => el.querySelector(s);
  const video = $('.intro-media');
  const tagOn = $('.tagline .on');
  const tagOff = $('.tagline .off');
  tagOff.textContent = TAGLINE; // la frase ocupa su lugar desde el principio: las letras aparecen sin correrse

  // logo oficial de Artekium (versión clara, del sitio artekium.com). Se rasteriza una sola vez con su
  // brillo en un canvas propio y después sólo se le cambia transform/opacity: antes se redibujaba
  // escalado en un canvas a pantalla completa en cada cuadro.
  let firma = null;
  const artekium = new Image();
  artekium.onload = () => {
    const w = 1200;
    const h = Math.round((w * artekium.naturalHeight) / artekium.naturalWidth);
    const pad = 150;
    const c = document.createElement('canvas');
    c.className = 'intro-firma';
    c.width = w + pad * 2;
    c.height = h + pad * 2;
    const x = c.getContext('2d');
    // velo oscuro detrás (viaja con el logo): sobre los destellos claros del warp el lema no se leía
    x.save();
    x.translate(c.width / 2, c.height / 2);
    x.scale(1, c.height / c.width);
    const veil = x.createRadialGradient(0, 0, 0, 0, 0, c.width / 2);
    veil.addColorStop(0, 'rgba(3,8,22,0.78)');
    veil.addColorStop(0.55, 'rgba(3,8,22,0.5)');
    veil.addColorStop(1, 'rgba(3,8,22,0)');
    x.fillStyle = veil;
    x.fillRect(-c.width / 2, -c.width / 2, c.width, c.width);
    x.restore();
    // halo oscuro pegado a las letras (el lema violeta se perdía sobre los destellos) y encima el brillo
    x.shadowColor = 'rgba(2,6,20,0.95)';
    x.shadowBlur = 22;
    x.drawImage(artekium, pad, pad, w, h);
    x.drawImage(artekium, pad, pad, w, h);
    x.shadowColor = 'rgba(150,170,255,0.55)';
    x.shadowBlur = 26;
    x.drawImage(artekium, pad, pad, w, h);
    c.style.width = `calc(min(34vw, 520px) * ${(c.width / w).toFixed(3)})`;
    el.insertBefore(c, $('.intro-flash'));
    firma = c;
  };
  artekium.src = '../../assets/artekium-logo-white.svg';

  // ARTEKIUM: entra chico desde el fondo del túnel, llega rápido a tamaño de lectura, se queda (~1,3 s
  // en total: antes eran 0,6 s y no se llegaba a leer) y recién ahí acelera hacia la cámara, para pasar
  // justo con el flash
  let firmaOn = false;
  function drawFirma(t) {
    if (!firma) return;
    const u = (t - T.firma) / (T.flash + 0.12 - T.firma);
    if (u < 0 || u > 1) {
      if (firmaOn) {
        firmaOn = false;
        firma.style.opacity = '0';
      }
      return;
    }
    firmaOn = true;
    const READ = 0.75;
    const k = Math.min(1, u / READ);
    const s = u < READ ? 0.42 + 0.6 * (1 - Math.pow(1 - k, 3)) : 1.02 + 6.5 * Math.pow((u - READ) / (1 - READ), 2.4);
    firma.style.opacity = String(Math.min(1, u / 0.08) * (u > 0.92 ? (1 - u) / 0.08 : 1));
    firma.style.transform = `translate(-50%, -50%) scale(${s.toFixed(4)})`;
  }

  // ---------- reloj: el del video; al terminar sigue con el reloj del sistema (cuadro congelado) ----------
  let endedAt = null;
  let done = false;
  let exiting = false;
  const clock = () => (endedAt === null ? video.currentTime : video.duration + (performance.now() - endedAt) / 1000);
  video.addEventListener('ended', () => (endedAt = performance.now()));
  video.addEventListener('error', () => finish());

  let shown = 0;
  function frame() {
    if (done) return;
    const t = clock();
    drawFirma(t);
    if (t >= T.flash) el.classList.add('p-flash');
    if (t >= T.logo) el.classList.add('p-logo');
    const nch = Math.min(TAGLINE.length, Math.floor(Math.max(0, t - T.tagline) / TAG_CPS));
    if (nch !== shown) {
      shown = nch;
      tagOn.textContent = TAGLINE.slice(0, nch);
      tagOff.textContent = TAGLINE.slice(nch);
    }
    if (endedAt !== null && t >= video.duration + T.hold) exit();
    requestAnimationFrame(frame);
  }

  function exit() {
    if (exiting) return;
    exiting = true;
    el.classList.add('p-exit');
    document.body.classList.add('intro-reveal');
    openGate(); // la consola empieza a abrir las sesiones mientras la intro se va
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
    clearTimeout(failsafe);
    openGate();
    removeEventListener('keydown', block, true);
    removeEventListener('mousedown', block, true);
    video.pause();
    video.removeAttribute('src'); // suelta el decodificador y la memoria del video
    video.load();
    el.remove();
    document.body.classList.remove('intro-on');
    document.body.classList.add('intro-reveal');
    setTimeout(() => document.body.classList.remove('intro-reveal'), 1200);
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
