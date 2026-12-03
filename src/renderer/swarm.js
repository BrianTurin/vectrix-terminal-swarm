// Enjambre de nano-drones que arma cada terminal nueva.
// Salen del botón "+", vuelan en bandada hasta el panel y se acomodan formando
// el marco y las líneas de texto; después la terminal se materializa.
// window.vxSwarm.build(panelEl, originEl?) → Promise
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  const MUTE = q.get('mute') === '1';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);

  const FLY = 0.4; // vuelo libre en bandada
  const ASSEMBLE = 0.5; // ventana en la que cada dron va a su lugar
  const REVEAL = 1.3; // la terminal se materializa
  const END = 1.85;
  const MAX_DRONES = 1100;

  let current = null;

  // ---------- sonido: zumbido de enjambre + encastre ----------
  let actx = null;
  function playSound() {
    if (MUTE || !window.AudioContext) return;
    try {
      actx = actx || new AudioContext();
      actx.resume().catch(() => {});
      const c = actx;
      const t = c.currentTime + 0.01;
      const out = c.createGain();
      out.gain.value = 0.35;
      const comp = c.createDynamicsCompressor();
      out.connect(comp).connect(c.destination);

      // zumbido: sierras desafinadas → pasabanda → trémolo de alas
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.5;
      bp.frequency.setValueAtTime(700, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + REVEAL);
      const trem = c.createGain();
      trem.gain.value = 0.5;
      const lfo = c.createOscillator();
      lfo.frequency.value = 31;
      const lfoAmt = c.createGain();
      lfoAmt.gain.value = 0.35;
      lfo.connect(lfoAmt).connect(trem.gain);
      const env = c.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.5, t + 0.12);
      env.gain.setValueAtTime(0.5, t + REVEAL - 0.15);
      env.gain.exponentialRampToValueAtTime(0.0001, t + REVEAL + 0.1);
      bp.connect(trem).connect(env).connect(out);
      const oscs = [];
      for (let i = 0; i < 7; i++) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        const f = 105 + i * 9 + Math.random() * 6;
        o.frequency.setValueAtTime(f, t);
        o.frequency.exponentialRampToValueAtTime(f * 1.7, t + REVEAL);
        o.connect(bp);
        oscs.push(o);
      }
      for (const o of [...oscs, lfo]) {
        o.start(t);
        o.stop(t + REVEAL + 0.2);
      }

      // encastre: clack metálico + golpe grave + brillo
      const tone = (at, f, dur, type, vol, f1) => {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f, at);
        if (f1) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(vol, at + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + dur + 0.05);
      };
      const lock = t + REVEAL;
      tone(lock, 2200, 0.06, 'square', 0.12);
      tone(lock + 0.035, 1500, 0.08, 'square', 0.08);
      tone(lock, 140, 0.35, 'sine', 0.6, 45);
      tone(lock + 0.08, 1318.5, 0.5, 'sine', 0.12);
      tone(lock + 0.16, 1975.5, 0.6, 'sine', 0.1);
    } catch {}
  }

  // ---------- destinos: marco + barra de título + líneas tipo texto ----------
  function targetsFor(r) {
    const pts = [];
    const seg = []; // índice del vecino con el que se une (-1: ninguno)
    const line = (x0, y0, x1, y1, step) => {
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let i = 0; i <= n; i++) {
        pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
        seg.push(i < n ? pts.length : -1);
      }
    };
    const { left: L, top: T, right: R, bottom: B } = r;
    line(L, T, R, T, 9);
    line(R, T, R, B, 9);
    line(R, B, L, B, 9);
    line(L, B, L, T, 9);
    line(L + 12, T + 30, R - 12, T + 30, 14);
    for (let y = T + 52; y < B - 20; y += 24) {
      if (Math.random() < 0.18) continue; // líneas vacías, como una terminal real
      const len = (R - L - 40) * (0.15 + Math.random() * 0.7);
      line(L + 18, y, L + 18 + len, y, 15);
    }
    // si hay demasiados, se submuestrea manteniendo el marco
    if (pts.length > MAX_DRONES) {
      const keep = MAX_DRONES / pts.length;
      const idx = [];
      for (let i = 0; i < pts.length; i++) if (i < 400 || Math.random() < keep) idx.push(i);
      const map = new Map(idx.map((v, k) => [v, k]));
      return {
        pts: idx.map((i) => pts[i]),
        seg: idx.map((i) => (map.has(seg[i]) ? map.get(seg[i]) : -1)),
      };
    }
    return { pts, seg };
  }

  // campo de flujo barato (pseudo curl-noise) para el vuelo en bandada
  const flow = (x, y, t) => {
    const a = Math.sin(x * 0.011 + t * 2.1) + Math.cos(y * 0.013 - t * 1.7) + Math.sin((x + y) * 0.006 + t);
    return [Math.cos(a * 2.2), Math.sin(a * 2.2)];
  };

  function build(panel, originEl) {
    if (current) current.finish();
    if (REDUCED || !panel) return Promise.resolve();

    const r = panel.getBoundingClientRect();
    if (r.width < 50 || r.height < 50) return Promise.resolve();
    const o = (originEl || document.getElementById('btn-new'))?.getBoundingClientRect();
    const ox = o ? o.left + o.width / 2 : r.left;
    const oy = o ? o.top + o.height / 2 : r.top;

    const { pts, seg } = targetsFor(r);
    const tcx = r.left + r.width / 2;
    const tcy = r.top + r.height / 2;
    // los drones llegan de arriba hacia abajo: la pantalla se "imprime"
    const drones = pts.map(([tx, ty]) => {
      const a = Math.random() * Math.PI * 2;
      const sp = 250 + Math.random() * 650;
      return {
        x: ox + Math.cos(a) * 6,
        y: oy + Math.sin(a) * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        tx,
        ty,
        go: FLY + ((ty - r.top) / r.height) * ASSEMBLE + Math.random() * 0.08,
        locked: false,
        hue: Math.random() < 0.12 ? 'w' : Math.random() < 0.5 ? 'c' : 'b',
      };
    });

    const cv = document.createElement('canvas');
    cv.className = 'swarm-canvas';
    document.body.appendChild(cv);
    const dpr = window.devicePixelRatio || 1;
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    panel.classList.add('swarm-hidden');
    playSound();

    return new Promise((resolve) => {
      let t0 = null;
      let last = 0;
      let revealed = false;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cv.remove();
        panel.classList.remove('swarm-hidden');
        if (!revealed) panel.classList.add('swarm-reveal');
        setTimeout(() => panel.classList.remove('swarm-reveal'), 600);
        current = null;
        resolve();
      };
      current = { finish };

      const frame = (now) => {
        if (done) return;
        if (t0 === null) t0 = last = now;
        const t = (now - t0) / 1000;
        const dt = Math.min(0.033, (now - last) / 1000);
        last = now;
        if (t >= END) return finish();

        if (!revealed && t >= REVEAL) {
          revealed = true;
          panel.classList.remove('swarm-hidden');
          panel.classList.add('swarm-reveal');
        }

        // centro de la bandada: viaja del botón al panel
        const u = easeInOut(clamp(t / (FLY + 0.1)));
        const cx = ox + (tcx - ox) * u;
        const cy = oy + (tcy - oy) * u;

        // física en sub-pasos para que el resorte sea estable
        const steps = 2;
        const h = dt / steps;
        for (let k = 0; k < steps; k++) {
          for (const d of drones) {
            if (d.locked) continue;
            let ax;
            let ay;
            if (t < d.go) {
              const [fx, fy] = flow(d.x, d.y, t);
              ax = fx * 650 + (cx - d.x) * 9;
              ay = fy * 650 + (cy - d.y) * 9;
              d.vx *= 0.985;
              d.vy *= 0.985;
            } else {
              // resorte apenas sub-amortiguado: llegan con un pequeño rebote
              const K = 260;
              const C = 24;
              ax = (d.tx - d.x) * K - d.vx * C;
              ay = (d.ty - d.y) * K - d.vy * C;
            }
            d.vx += ax * h;
            d.vy += ay * h;
            const sp = Math.hypot(d.vx, d.vy);
            if (sp > 1400) {
              d.vx *= 1400 / sp;
              d.vy *= 1400 / sp;
            }
            d.x += d.vx * h;
            d.y += d.vy * h;
            // rezagados: se acercan sí o sí para estar encastrados antes del reveal
            if (t > d.go + 0.3) {
              const pull = clamp((t - d.go - 0.3) * 4);
              d.x += (d.tx - d.x) * pull * 0.25;
              d.y += (d.ty - d.y) * pull * 0.25;
            }
            if (t > d.go && Math.abs(d.tx - d.x) < 0.8 && Math.abs(d.ty - d.y) < 0.8 && sp < 25) {
              d.locked = true;
              d.x = d.tx;
              d.y = d.ty;
            }
          }
        }

        g.clearRect(0, 0, innerWidth, innerHeight);
        const fade = t < REVEAL ? 1 : 1 - clamp((t - REVEAL) / (END - REVEAL));
        g.globalCompositeOperation = 'lighter';

        // malla: los drones encastrados se unen con su vecino → marco y líneas
        g.lineWidth = 1;
        g.strokeStyle = `rgba(110,175,255,${0.55 * fade})`;
        g.beginPath();
        for (let i = 0; i < drones.length; i++) {
          const j = seg[i];
          if (j < 0) continue;
          const a = drones[i];
          const b = drones[j];
          if (!a.locked || !b.locked) continue;
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
        }
        g.stroke();

        // drones con estela
        for (const d of drones) {
          const col = d.hue === 'w' ? '235,245,255' : d.hue === 'c' ? '120,230,255' : '100,165,255';
          const tail = d.locked ? 0 : 0.022;
          if (tail) {
            g.strokeStyle = `rgba(${col},${0.45 * fade})`;
            g.beginPath();
            g.moveTo(d.x - d.vx * tail, d.y - d.vy * tail);
            g.lineTo(d.x, d.y);
            g.stroke();
          }
          g.fillStyle = `rgba(${col},${(d.locked ? 0.75 : 0.95) * fade})`;
          const s = d.locked ? 1.6 : 2.2;
          g.fillRect(d.x - s / 2, d.y - s / 2, s, s);
        }

        // barrido de escaneo durante el armado
        if (t > FLY && t < REVEAL + 0.3) {
          const sy = r.top + r.height * clamp((t - FLY) / (REVEAL - FLY));
          const grd = g.createLinearGradient(0, sy - 30, 0, sy + 2);
          grd.addColorStop(0, 'rgba(80,160,255,0)');
          grd.addColorStop(1, `rgba(120,200,255,${0.35 * fade})`);
          g.fillStyle = grd;
          g.fillRect(r.left, sy - 30, r.width, 32);
        }
        g.globalCompositeOperation = 'source-over';
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  window.vxSwarm = { build };
})();
