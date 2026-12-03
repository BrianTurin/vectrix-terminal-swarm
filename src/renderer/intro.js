// Secuencia de arranque: "entrando al futuro de los vehículos".
// Ignición → aceleración por una ruta neón → warp → llegada con el logo.
// Visual (canvas + DOM) y sonido (WebAudio sintetizado) salen de la misma línea de tiempo.
// Se saltea con cualquier tecla o click. Desactivar: VX_NO_INTRO=1 · sin sonido: VX_INTRO_MUTE=1
(() => {
  'use strict';

  // ---------- línea de tiempo (segundos) ----------
  const T = {
    hud: 0.05,
    beep1: 0.1,
    beep2: 0.24,
    crank: 0.4,
    sweep0: 0.45,
    catch: 0.9,
    sweep1: 1.3,
    drive: 1.4,
    warp: 4.4,
    flash: 4.95,
    tagline: 5.4,
    exit: 7.4,
    end: 8.0,
  };
  const GEARS = 5;
  const CHECKS = [
    ['IGNICIÓN', 'OK'],
    ['BATERÍA', '100%'],
    ['LIDAR 360°', 'ONLINE'],
    ['RED V2X', 'ONLINE'],
    ['PILOTO AUTOMÁTICO', 'ACTIVO'],
    ['NÚCLEO CLAUDE', 'LISTO'],
  ];
  const checkTime = (i) => T.drive + 0.2 + i * 0.45;
  const TAGLINE = 'BIENVENIDO AL FUTURO DE LOS VEHÍCULOS';
  const TAG_CPS = 0.032; // segundos por carácter

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const easeOut = (u) => 1 - (1 - u) ** 3;
  const easeIn = (u) => u * u * u;
  const span = (t, a, b) => clamp((t - a) / (b - a));

  function speedAt(t) {
    if (t < T.drive) return 0;
    if (t < T.warp) return 300 * span(t, T.drive, T.warp) ** 1.35;
    if (t < T.flash) return lerp(300, 1400, easeIn(span(t, T.warp, T.flash)));
    return lerp(1400, 40, easeOut(span(t, T.flash, T.flash + 1)));
  }
  function gearIndex(t) {
    return Math.min(GEARS - 1, Math.floor(span(t, T.drive, T.warp) * GEARS));
  }
  function rpmAt(t) {
    if (t < T.crank) return 0;
    if (t < T.catch) return 200 + 60 * Math.sin(t * 90);
    if (t < T.drive) return lerp(2200, 950, easeOut(span(t, T.catch, T.drive)));
    if (t < T.warp) {
      const p = span(t, T.drive, T.warp) * GEARS;
      const g = Math.min(GEARS - 1, Math.floor(p));
      const from = g === 0 ? 950 : 3800;
      return from + (7600 - from) * (p - g) ** 0.75;
    }
    if (t < T.flash) return lerp(7600, 8600, span(t, T.warp, T.flash));
    return lerp(8600, 1100, easeOut(span(t, T.flash, T.flash + 0.6)));
  }
  // la aguja hace el autotest de los autos al dar contacto: 0 → máx → 0
  function needleAt(t) {
    if (t >= T.sweep0 && t < T.sweep1) return 9000 * Math.sin(Math.PI * span(t, T.sweep0, T.sweep1));
    if (t < T.drive) return t < T.sweep0 ? 0 : 950 * span(t, T.sweep1, T.drive);
    return rpmAt(t);
  }

  // ---------- audio ----------
  function buildAudio(ctx, dest, base = 0) {
    const at = (t) => base + t;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    out.connect(comp).connect(dest);

    // reverb simple: delay con realimentación filtrada
    const dry = ctx.createGain();
    dry.connect(out);
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.21;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3200;
    const fb = ctx.createGain();
    fb.gain.value = 0.4;
    delay.connect(damp).connect(fb).connect(delay);
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    damp.connect(wet).connect(out);
    const send = (node, rev = 0) => {
      node.connect(dry);
      if (rev) {
        const g = ctx.createGain();
        g.gain.value = rev;
        node.connect(g).connect(delay);
      }
    };

    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = (t0, dur) => {
      const s = ctx.createBufferSource();
      s.buffer = nb;
      s.loop = true;
      s.start(at(t0));
      s.stop(at(t0 + dur));
      return s;
    };
    const vca = (t0, attack, peak, decay) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.gain.setValueAtTime(0.0001, at(t0));
      g.gain.exponentialRampToValueAtTime(peak, at(t0 + attack));
      g.gain.exponentialRampToValueAtTime(0.0001, at(t0 + attack + decay));
      return g;
    };
    const tone = (t0, f, dur, { type = 'sine', vol = 0.2, rev = 0.3, f1, attack = 0.005 } = {}) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f, at(t0));
      if (f1) o.frequency.exponentialRampToValueAtTime(f1, at(t0 + attack + dur));
      const g = vca(t0, attack, vol, dur);
      o.connect(g);
      send(g, rev);
      o.start(at(t0));
      o.stop(at(t0 + attack + dur + 0.05));
    };
    const filtered = (t0, dur, type, f0, f1, q, g) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.Q.value = q;
      f.frequency.setValueAtTime(f0, at(t0));
      if (f1) f.frequency.exponentialRampToValueAtTime(f1, at(t0 + dur));
      noise(t0, dur + 0.1).connect(f).connect(g);
      return f;
    };

    // ignición: dos beeps del tablero
    tone(T.beep1, 1046.5, 0.07, { type: 'square', vol: 0.07, rev: 0.2 });
    tone(T.beep2, 1568, 0.1, { type: 'square', vol: 0.07, rev: 0.3 });

    // servo de las agujas durante el autotest
    const mid = (T.sweep0 + T.sweep1) / 2;
    tone(T.sweep0, 280, mid - T.sweep0, { type: 'triangle', vol: 0.035, f1: 1100, attack: 0.05, rev: 0.2 });
    tone(mid, 1100, T.sweep1 - mid, { type: 'triangle', vol: 0.03, f1: 280, attack: 0.02, rev: 0.2 });

    // burro de arranque: ruido pulsado
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 13;
      const depth = ctx.createGain();
      depth.gain.value = 0.12;
      lfo.connect(depth).connect(g.gain);
      g.gain.setValueAtTime(0.12, at(T.crank));
      g.gain.setValueAtTime(0, at(T.catch));
      lfo.start(at(T.crank));
      lfo.stop(at(T.catch + 0.05));
      filtered(T.crank, T.catch - T.crank, 'bandpass', 700, 0, 1.5, g);
      send(g);
    }

    // motor: sierras siguiendo las rpm → saturación → filtro
    {
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      const o3 = ctx.createOscillator();
      o1.type = o2.type = 'sawtooth';
      o3.type = 'square';
      const pre = ctx.createGain();
      pre.gain.value = 0.45;
      const g3 = ctx.createGain();
      g3.gain.value = 0.25;
      o1.connect(pre);
      o2.connect(pre);
      o3.connect(g3).connect(pre);
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((i / 511.5 - 1) * 3);
      shaper.curve = curve;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 4;
      const eng = ctx.createGain();
      eng.gain.value = 0;
      pre.connect(shaper).connect(lp).connect(eng);
      send(eng, 0.08);

      const t1 = T.flash + 0.7;
      for (let t = T.crank; t <= t1; t += 1 / 60) {
        const r = Math.max(rpmAt(t), 200);
        const f = r / 30; // frecuencia de encendido de un 4 cilindros
        const m = t === T.crank ? 'setValueAtTime' : 'linearRampToValueAtTime';
        o1.frequency[m](f, at(t));
        o2.frequency[m](f * 0.5 * 1.006, at(t));
        o3.frequency[m](f * 2, at(t));
        lp.frequency[m](220 + r * 0.42, at(t));
      }
      const G = eng.gain;
      G.setValueAtTime(0, at(0));
      G.setValueAtTime(0.12, at(T.crank));
      G.linearRampToValueAtTime(0.6, at(T.catch + 0.04));
      G.linearRampToValueAtTime(0.38, at(T.drive));
      G.linearRampToValueAtTime(0.5, at(T.drive + 0.1));
      // cambios de marcha: corte breve + soplido de la válvula
      for (let k = 1; k < GEARS; k++) {
        const ts = T.drive + ((T.warp - T.drive) * k) / GEARS;
        G.linearRampToValueAtTime(0.5, at(ts - 0.03));
        G.linearRampToValueAtTime(0.12, at(ts));
        G.linearRampToValueAtTime(0.5, at(ts + 0.07));
        filtered(ts, 0.14, 'highpass', 2500, 0, 0.7, vca(ts, 0.005, 0.12, 0.14)).connect(dry);
      }
      // el motor de combustión se apaga al entrar en warp: futuro eléctrico
      G.linearRampToValueAtTime(0.45, at(T.warp));
      G.linearRampToValueAtTime(0, at(T.flash - 0.05));
      for (const o of [o1, o2, o3]) {
        o.start(at(T.crank));
        o.stop(at(t1));
      }
    }

    // zumbido eléctrico que acompaña la velocidad y domina en el warp
    {
      const e1 = ctx.createOscillator();
      const e2 = ctx.createOscillator();
      e1.type = 'sine';
      e2.type = 'triangle';
      const g = ctx.createGain();
      g.gain.value = 0;
      e1.connect(g);
      e2.connect(g);
      send(g, 0.3);
      for (let t = T.drive; t <= T.flash; t += 1 / 60) {
        const f = 240 + speedAt(t) * 2.6;
        const m = t === T.drive ? 'setValueAtTime' : 'linearRampToValueAtTime';
        e1.frequency[m](f, at(t));
        e2.frequency[m](f * 1.5 * 1.01, at(t));
      }
      g.gain.setValueAtTime(0, at(T.drive));
      g.gain.linearRampToValueAtTime(0.03, at(T.drive + 0.4));
      g.gain.linearRampToValueAtTime(0.05, at(T.warp));
      g.gain.linearRampToValueAtTime(0.14, at(T.flash - 0.04));
      g.gain.linearRampToValueAtTime(0, at(T.flash));
      e1.start(at(T.drive));
      e2.start(at(T.drive));
      e1.stop(at(T.flash + 0.05));
      e2.stop(at(T.flash + 0.05));
    }

    // checklist del HUD
    CHECKS.forEach((_, i) => tone(checkTime(i), 2400, 0.03, { vol: 0.04, rev: 0.4 }));

    // whoosh de entrada al warp
    {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.gain.setValueAtTime(0.0001, at(T.warp - 0.2));
      g.gain.exponentialRampToValueAtTime(0.5, at(T.flash - 0.03));
      g.gain.exponentialRampToValueAtTime(0.0001, at(T.flash + 0.25));
      filtered(T.warp - 0.2, T.flash - T.warp + 0.25, 'bandpass', 220, 7000, 1.2, g);
      send(g, 0.3);
    }

    // impacto de llegada
    tone(T.flash, 120, 0.9, { vol: 0.9, f1: 28, rev: 0.2 });
    tone(T.flash, 55, 1.2, { type: 'triangle', vol: 0.5, rev: 0 });
    filtered(T.flash, 0.4, 'lowpass', 2500, 300, 0.8, vca(T.flash, 0.003, 0.45, 0.4)).connect(dry);

    // acorde de llegada + destellos
    [164.81, 246.94, 329.63, 493.88, 659.25].forEach((f, i) =>
      tone(T.flash + 0.05, f, 2.6, { type: i < 2 ? 'triangle' : 'sine', vol: 0.16, attack: 0.06, rev: 0.6 }),
    );
    [1318.5, 1975.5, 2637, 3951].forEach((f, i) =>
      tone(T.flash + 0.3 + i * 0.07, f, 0.6, { vol: 0.1, rev: 0.8 }),
    );

    // tipeo del tagline
    for (let i = 0; i < TAGLINE.length; i += 2) {
      if (TAGLINE[i] !== ' ') tone(T.tagline + i * TAG_CPS, 3200, 0.015, { vol: 0.015, rev: 0.2 });
    }

    // salida
    {
      const g = vca(T.exit, 0.15, 0.14, 0.45);
      filtered(T.exit, 0.6, 'bandpass', 3000, 350, 1, g);
      send(g, 0.4);
    }

    return out;
  }

  // para probar el audio sin parlantes (OfflineAudioContext)
  window.vxIntro = { buildAudio, T };

  const q = new URLSearchParams(location.search);
  if (q.get('intro') === '0' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const MUTE = q.get('mute') === '1';

  // ---------- DOM ----------
  const NS = 'http://www.w3.org/2000/svg';
  const CX = 150;
  const CY = 150;
  const R = 120;
  const ARC = 240; // grados del dial
  const MAX_RPM = 9000;
  const polar = (v, r) => {
    const a = ((-ARC / 2 + ARC * v) * Math.PI) / 180;
    return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
  };
  const [ax0, ay0] = polar(0, R);
  const [ax1, ay1] = polar(1, R);
  const arcD = `M${ax0} ${ay0} A${R} ${R} 0 1 1 ${ax1} ${ay1}`;
  const ARC_LEN = (R * ARC * Math.PI) / 180;
  let ticks = '';
  for (let i = 0; i <= MAX_RPM / 500; i++) {
    const v = i / (MAX_RPM / 500);
    const major = i % 2 === 0;
    const [x1, y1] = polar(v, R - 4);
    const [x2, y2] = polar(v, R - (major ? 18 : 11));
    const red = i * 500 >= 7000;
    ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="tk${major ? ' mj' : ''}${red ? ' red' : ''}"/>`;
    if (major) {
      const [tx, ty] = polar(v, R - 32);
      ticks += `<text x="${tx}" y="${ty}" class="tn${red ? ' red' : ''}">${i / 2}</text>`;
    }
  }

  const el = document.createElement('div');
  el.className = 'intro';
  el.innerHTML = `
    <canvas class="intro-canvas"></canvas>
    <div class="intro-scan"></div>
    <div class="intro-vignette"></div>
    <div class="intro-hud">
      <i class="hc tl"></i><i class="hc tr"></i><i class="hc bl"></i><i class="hc br"></i>
      <div class="hud-top"><span class="isologo sm"></span>VECTRIX · DRIVE OS <em>v1.0</em></div>
      <ul class="hud-checks">${CHECKS.map(([k, v]) => `<li><span>${k}</span><i></i><b>${v}</b></li>`).join('')}</ul>
      <div class="hud-year">
        <label>AÑO</label>
        <b class="yr">2026</b>
        <span class="yr-sub">DESTINO · FUTURO</span>
        <div class="yr-bar"><i></i></div>
      </div>
      <div class="hud-gauge">
        <svg viewBox="0 0 300 300">
          <defs>
            <linearGradient id="vxg" x1="0" x2="1"><stop offset="0" stop-color="#2f6fd6"/><stop offset=".75" stop-color="#7fb4ff"/><stop offset="1" stop-color="#ff5470"/></linearGradient>
          </defs>
          <path d="${arcD}" class="g-track"/>
          <path d="${arcD}" class="g-fill" stroke-dasharray="${ARC_LEN}" stroke-dashoffset="${ARC_LEN}"/>
          ${ticks}
          <g class="g-needle"><line x1="${CX}" y1="${CY + 14}" x2="${CX}" y2="${CY - R + 10}"/></g>
          <circle cx="${CX}" cy="${CY}" r="7" class="g-hub"/>
        </svg>
        <div class="g-read">
          <b class="g-speed">0</b>
          <span>KM/H</span>
          <em class="g-gear">P</em>
        </div>
        <div class="g-rpm">RPM ×1000</div>
      </div>
    </div>
    <div class="intro-logo">
      <span class="isologo"></span>
      <img src="../../assets/vectrix-logo-white-tight.webp" alt="Vectrix" />
      <p class="tagline"></p>
      <div class="sig">UNA PLATAFORMA DE <b></b></div>
    </div>
    <div class="intro-flash"></div>
    <div class="intro-skip">click o cualquier tecla para saltar</div>`;
  document.body.appendChild(el);

  // ---------- túnel de nombres: clientes, hitos, marcas y la firma ----------
  let words = null;
  try {
    words = window.vx?.introWords?.();
  } catch {}
  words = words || { clientes: [], hitos: [], marcas: [], firma: 'ARTEKIUM' };
  const FIRMA = (words.firma || 'ARTEKIUM').toUpperCase();
  el.querySelector('.sig b').textContent = FIRMA;
  const shuffle = (a) => {
    a = [...a];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pool = [
    ...shuffle(words.clientes).slice(0, 90).map((x) => ({ text: x.text.toUpperCase(), logo: x.logo, kind: 'cliente' })),
    ...shuffle(words.hitos).slice(0, 45).map((x) => ({ text: x, kind: 'hito' })),
    ...shuffle(words.marcas).slice(0, 40).map((x) => ({ text: x.text.toUpperCase(), logo: x.logo, kind: 'marca' })),
  ];
  const W_START = T.drive + 0.2;
  const W_END = T.flash - 0.75;
  const flyers = shuffle(pool).map((w, i, all) => {
    const a = Math.random() * Math.PI * 2;
    return { ...w, t0: W_START + ((W_END - W_START) * i) / Math.max(1, all.length), a, r: 0.85 + Math.random() * 0.75 };
  });
  // logos precargados: se dibujan con el nombre chico debajo
  for (const f of flyers) {
    if (!f.logo) continue;
    const img = new Image();
    img.onload = () => (f.img = img);
    img.src = f.logo;
  }
  // la firma cruza por el centro justo antes del flash
  flyers.push({ text: FIRMA, kind: 'firma', t0: T.flash - 0.55, a: 0, r: 0 });
  const STYLE = {
    marca: { size: 10, weight: 700, color: '255,255,255' },
    cliente: { size: 9, weight: 700, color: '143,192,255' },
    hito: { size: 6, weight: 500, color: '120,225,255' },
    firma: { size: 30, weight: 900, color: '255,255,255' },
  };

  document.body.classList.add('intro-on');

  const $ = (s) => el.querySelector(s);
  const cv = $('.intro-canvas');
  const g = cv.getContext('2d');
  const fill = $('.g-fill');
  const needle = $('.g-needle');
  const speedEl = $('.g-speed');
  const gearEl = $('.g-gear');
  const yearEl = $('.yr');
  const yearBar = $('.yr-bar i');
  const tagEl = $('.tagline');
  const checks = [...el.querySelectorAll('.hud-checks li')];

  let W = 0;
  let H = 0;
  let skyline = [];
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = innerWidth;
    H = innerHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // ciudad del futuro en el horizonte
    skyline = [];
    let x = W * 0.12;
    while (x < W * 0.88) {
      const w = 10 + Math.random() * 34;
      const center = 1 - Math.abs((x + w / 2) / W - 0.5) * 2; // más alta al centro
      const h = (14 + Math.random() * 70) * (0.35 + center) * (H / 900);
      const lights = [];
      for (let i = 0; i < h / 6; i++) if (Math.random() < 0.35) lights.push([Math.random() * (w - 4) + 2, Math.random() * h]);
      skyline.push({ x, w, h, lights, spire: Math.random() < 0.18 });
      x += w + Math.random() * 6;
    }
  }
  resize();
  addEventListener('resize', resize);

  const spawn = (fresh) => {
    const a = Math.random() * Math.PI * 2;
    const r = 0.25 + Math.random() * 2.2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.7, z: fresh ? Math.random() : 1, w: Math.random() < 0.18 };
  };
  const stars = Array.from({ length: 460 }, () => spawn(true));
  const rings = Array.from({ length: 14 }, (_, i) => ({ z: (i + 1) / 14 }));

  let travel = 0;
  let warpZ = 0;

  function draw(t, dt) {
    const speed = speedAt(t);
    const v = speed / 300;
    const warp = clamp(span(t, T.warp - 0.2, T.flash) * (t < T.flash + 0.05 ? 1 : 0));
    const arrive = span(t, T.flash, T.flash + 1.2);
    const cx = W / 2;
    const hy = H * 0.56;
    travel += v * 38 * dt;

    // cielo
    g.fillStyle = '#04060a';
    g.fillRect(0, 0, W, H);
    const glow = clamp(span(t, 0.3, T.drive) * 0.7 + span(t, T.drive, T.warp) * 0.5 + warp);
    const rg = g.createRadialGradient(cx, hy, 0, cx, hy, W * 0.65);
    rg.addColorStop(0, `rgba(60,130,255,${0.32 * glow})`);
    rg.addColorStop(0.35, `rgba(30,80,200,${0.12 * glow})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);

    const road = clamp(span(t, 0.2, 0.9) * (1 - warp) + (t > T.flash ? arrive * 0.55 : 0));
    if (road > 0.01) {
      // ciudad
      const rise = 0.5 + 0.5 * span(t, 0.3, T.warp);
      g.save();
      g.globalAlpha = road;
      for (const b of skyline) {
        const h = b.h * rise;
        g.fillStyle = '#070c16';
        g.fillRect(b.x, hy - h, b.w, h);
        g.fillStyle = 'rgba(110,170,255,0.55)';
        g.fillRect(b.x, hy - h, b.w, 1);
        if (b.spire) g.fillRect(b.x + b.w / 2 - 0.5, hy - h - 16 * rise, 1, 16 * rise);
        g.fillStyle = 'rgba(140,190,255,0.7)';
        for (const [lx, ly] of b.lights) if (ly < h) g.fillRect(b.x + lx, hy - ly, 2, 1.4);
      }
      // línea de horizonte
      g.fillStyle = 'rgba(120,180,255,0.9)';
      g.shadowColor = 'rgba(80,150,255,1)';
      g.shadowBlur = 14;
      g.fillRect(0, hy - 0.5, W, 1);
      g.shadowBlur = 0;

      // piso
      const fg = g.createLinearGradient(0, hy, 0, H);
      fg.addColorStop(0, '#050a14');
      fg.addColorStop(1, '#03050a');
      g.fillStyle = fg;
      g.fillRect(0, hy + 0.5, W, H - hy);

      const f = H * 0.9;
      const camH = 1.1;
      const proj = (xw, z) => [cx + (xw * f) / z / 6, hy + (camH * f) / z / 6];
      // grilla: transversales que corren hacia la cámara
      const sp = 2;
      const off = travel % sp;
      g.lineWidth = 1;
      for (let i = 0; i < 70; i++) {
        const z = 0.2 + i * sp - off;
        if (z <= 0.2) continue;
        const [, y] = proj(0, z);
        if (y > H) continue;
        const a = road * clamp(1 - z / 120) * 0.5;
        g.strokeStyle = `rgba(70,140,255,${a})`;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W, y);
        g.stroke();
      }
      // longitudinales hacia el punto de fuga
      for (let xw = -40; xw <= 40; xw += 2) {
        const [xb] = proj(xw, 0.25);
        g.strokeStyle = `rgba(70,140,255,${road * (Math.abs(xw) <= 4 ? 0.0 : 0.28)})`;
        g.beginPath();
        g.moveTo(xb, H * 3);
        g.lineTo(cx, hy);
        g.stroke();
      }
      // bordes de la ruta con glow
      g.shadowColor = 'rgba(80,160,255,1)';
      g.shadowBlur = 16;
      g.lineWidth = 2.2;
      g.strokeStyle = `rgba(140,195,255,${road})`;
      for (const xw of [-5, 5]) {
        const [xb, yb] = proj(xw, 0.15);
        g.beginPath();
        g.moveTo(xb, yb);
        g.lineTo(cx, hy);
        g.stroke();
      }
      // carriles discontinuos
      g.shadowBlur = 8;
      const dash = 5;
      const doff = travel % dash;
      for (const xw of [-1.7, 1.7]) {
        for (let i = 0; i < 30; i++) {
          const z0 = 0.3 + i * dash - doff;
          const z1 = z0 + 2;
          if (z0 <= 0.3) continue;
          const [x0, y0] = proj(xw, z0);
          const [x1, y1] = proj(xw, z1);
          g.lineWidth = Math.max(0.6, 7 / z0);
          g.strokeStyle = `rgba(200,225,255,${road * clamp(1 - z0 / 140) * 0.85})`;
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x1, y1);
          g.stroke();
        }
      }
      g.shadowBlur = 0;
      // niebla del horizonte
      const hf = g.createLinearGradient(0, hy, 0, hy + H * 0.1);
      hf.addColorStop(0, 'rgba(40,100,230,0.18)');
      hf.addColorStop(1, 'rgba(4,6,10,0)');
      g.fillStyle = hf;
      g.fillRect(0, hy, W, H * 0.1);
      g.restore();
    }

    // estelas de velocidad
    const sv = v * (0.55 + warp * 1.4);
    const vis = clamp(speed / 90);
    if (vis > 0) {
      const scale = W * 0.22;
      const tail = 0.012 + v * 0.03 + warp * 0.35;
      g.lineCap = 'round';
      for (const s of stars) {
        s.z -= sv * dt;
        if (s.z <= 0.03) Object.assign(s, spawn(false));
        const z2 = Math.min(1.2, s.z + tail);
        const x1 = cx + (s.x / s.z) * scale;
        const y1 = hy + (s.y / s.z) * scale;
        const x2 = cx + (s.x / z2) * scale;
        const y2 = hy + (s.y / z2) * scale;
        const a = vis * clamp(1 - s.z) * (0.9 - road * 0.45);
        g.strokeStyle = s.w || warp > 0.5 ? `rgba(235,245,255,${a})` : `rgba(110,175,255,${a})`;
        g.lineWidth = (1 - s.z) * (1.6 + warp * 2);
        g.beginPath();
        g.moveTo(x2, y2);
        g.lineTo(x1, y1);
        g.stroke();
      }
    }

    // nombres volando por las paredes del túnel
    {
      const scale = Math.min(W, H) * 0.2;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const w of flyers) {
        if (t < w.t0) break;
        const life = w.kind === 'firma' ? 0.55 : 1.2 - warp * 0.4;
        const z = 1 - ((t - w.t0) / life) * 0.96;
        if (z <= 0.04) continue;
        const st = STYLE[w.kind];
        const size = st.size / z;
        if (size > 260) continue;
        const px = cx + ((Math.cos(w.a) * w.r) / z) * scale;
        const py = hy + ((Math.sin(w.a) * w.r * 0.72) / z) * scale;
        const a = clamp((1 - z) * 4) * clamp((z - 0.04) * 5);
        g.font = `${st.weight} ${size}px Roboto, sans-serif`;
        g.fillStyle = `rgba(${st.color},${a})`;
        if (w.kind === 'firma') {
          g.shadowColor = 'rgba(90,160,255,1)';
          g.shadowBlur = 40;
          g.letterSpacing = `${size * 0.18}px`;
        }
        if (w.img) {
          // logo sobre una placa clara para que se lea cualquier branding
          const lh = size * 2.6;
          const lw = Math.min(lh * 4, (w.img.width / w.img.height) * lh);
          const pad = size * 0.5;
          g.globalAlpha = a;
          g.fillStyle = 'rgba(235,242,255,0.92)';
          g.shadowColor = 'rgba(80,150,255,0.9)';
          g.shadowBlur = 18;
          g.beginPath();
          g.roundRect(px - lw / 2 - pad, py - lh / 2 - pad, lw + pad * 2, lh + pad * 2, size * 0.5);
          g.fill();
          g.shadowBlur = 0;
          g.drawImage(w.img, px - lw / 2, py - lh / 2, lw, lh);
          g.globalAlpha = 1;
          g.font = `600 ${size * 0.55}px Roboto, sans-serif`;
          g.fillStyle = `rgba(${st.color},${a})`;
          g.fillText(w.text, px, py + lh / 2 + pad + size * 0.6);
        } else {
          g.fillText(w.text, px, py);
        }
        if (w.kind === 'firma') {
          g.shadowBlur = 0;
          g.letterSpacing = '0px';
        }
      }
    }

    // túnel del warp: anillos que vienen hacia la cámara
    if (warp > 0) {
      warpZ += dt * (0.6 + warp * 2.4);
      g.lineWidth = 2;
      for (const r of rings) {
        let z = r.z - (warpZ % 1);
        if (z <= 0.02) z += 1;
        const rad = (Math.min(W, H) * 0.12) / z;
        g.strokeStyle = `rgba(120,185,255,${warp * clamp(1 - z) * 0.7})`;
        g.shadowColor = 'rgba(80,150,255,1)';
        g.shadowBlur = 20;
        g.beginPath();
        // hexágono: guiño tech
        for (let k = 0; k <= 6; k++) {
          const a = (k / 6) * Math.PI * 2 + z * 1.5;
          const px = cx + Math.cos(a) * rad;
          const py = hy + Math.sin(a) * rad * 0.82;
          k ? g.lineTo(px, py) : g.moveTo(px, py);
        }
        g.stroke();
      }
      g.shadowBlur = 0;
    }

    // ---- HUD ----
    const n = clamp(needleAt(t) / MAX_RPM);
    needle.setAttribute('transform', `rotate(${-ARC / 2 + ARC * n} ${CX} ${CY})`);
    fill.setAttribute('stroke-dashoffset', String(ARC_LEN * (1 - n)));
    speedEl.textContent = t < T.warp ? String(Math.round(speed)).padStart(3, '0') : t < T.flash ? '∞' : '';
    gearEl.textContent = t < T.catch ? 'P' : t < T.drive ? 'N' : t < T.warp ? `D${gearIndex(t) + 1}` : 'Ω';
    checks.forEach((li, i) => li.classList.toggle('on', t >= checkTime(i)));
    const yp = span(t, T.drive, T.warp + 0.2);
    if (t < T.warp) yearEl.textContent = String(Math.round(lerp(2026, 2049, yp ** 1.6)));
    else if (t < T.flash) yearEl.textContent = String(2050 + Math.floor(Math.random() * 950));
    else yearEl.textContent = 'FUTURO';
    yearBar.style.width = `${yp * 100}%`;
    const nch = Math.floor(Math.max(0, t - T.tagline) / TAG_CPS);
    if (tagEl.textContent.length !== Math.min(nch, TAGLINE.length)) tagEl.textContent = TAGLINE.slice(0, nch);

    const phases = { 'p-hud': T.hud, 'p-gauge': T.sweep0 - 0.15, 'p-drive': T.drive, 'p-warp': T.warp, 'p-flash': T.flash, 'p-exit': T.exit };
    for (const [c, ts] of Object.entries(phases)) el.classList.toggle(c, t >= ts);
    el.style.setProperty('--shake', t > T.warp && t < T.flash ? `${(Math.random() - 0.5) * 6 * warp}px` : '0px');
  }

  // ---------- audio en vivo ----------
  let actx = null;
  let master = null;
  if (!MUTE && window.AudioContext) {
    try {
      actx = new AudioContext();
    } catch {
      actx = null;
    }
  }

  // ---------- loop ----------
  let t0 = null;
  let last = 0;
  let done = false;

  function block(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    skip();
  }
  addEventListener('keydown', block, true);
  addEventListener('mousedown', block, true);

  function skip() {
    if (t0 === null) return;
    const now = performance.now();
    if ((now - t0) / 1000 >= T.exit) return;
    t0 = now - T.exit * 1000;
    if (actx && master) {
      master.gain.cancelScheduledValues(actx.currentTime);
      master.gain.setValueAtTime(master.gain.value, actx.currentTime);
      master.gain.linearRampToValueAtTime(0, actx.currentTime + 0.35);
    }
  }

  function finish() {
    if (done) return;
    done = true;
    removeEventListener('keydown', block, true);
    removeEventListener('mousedown', block, true);
    removeEventListener('resize', resize);
    el.remove();
    document.body.classList.remove('intro-on');
    setTimeout(() => actx?.close().catch(() => {}), 2500);
    window.dispatchEvent(new Event('vx:intro-done'));
  }

  function frame(now) {
    if (done) return;
    if (t0 === null) {
      // el reloj arranca con el primer cuadro pintado (ventana visible) y el audio con él
      t0 = last = now;
      if (actx) {
        try {
          actx.resume().catch(() => {});
          master = buildAudio(actx, actx.destination, actx.currentTime + 0.02);
        } catch {}
      }
    }
    const t = Math.max(0, (now - t0) / 1000);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (t >= T.exit) document.body.classList.add('intro-reveal');
    if (t >= T.end) return finish();
    draw(t, dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
