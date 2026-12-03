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
    warp: 5.4,
    flash: 5.95,
    tagline: 6.4,
    exit: 8.2,
    end: 8.8,
  };
  // prólogo (POV en la calle → subirse al auto) antes de la ignición
  const PRE = 3.8;
  for (const k of Object.keys(T)) T[k] += PRE;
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

    // ---- prólogo: ciudad, el auto que llega y frena, puertas, portazo ----
    {
      const PRO = PRE;
      const bpf = (type, f, q) => {
        const b = ctx.createBiquadFilter();
        b.type = type;
        b.frequency.value = f;
        b.Q.value = q;
        return b;
      };
      // ambiente de ciudad
      const amb = ctx.createGain();
      amb.gain.value = 0;
      amb.gain.setValueAtTime(0.0001, at(0));
      amb.gain.exponentialRampToValueAtTime(0.14, at(0.6));
      amb.gain.setValueAtTime(0.14, at(PRO - 0.45));
      amb.gain.exponentialRampToValueAtTime(0.004, at(PRO - 0.2)); // la puerta cierra: silencio de cabina
      amb.gain.linearRampToValueAtTime(0, at(T.drive));
      noise(0, T.drive).connect(bpf('lowpass', 500, 0.7)).connect(amb);
      send(amb, 0.2);
      // el auto eléctrico que se acerca: zumbido con Doppler + rodadura
      const cz = (p) => lerp(85, 3.4, 1 - (1 - clamp((p - 0.35) / (2.25 - 0.35))) ** 3);
      const cv = (p) => (p < 0.35 || p > 2.25 ? 0 : 3 * (1 - clamp((p - 0.35) / 1.9)) ** 2);
      const e = ctx.createOscillator();
      const e2 = ctx.createOscillator();
      e2.type = 'triangle';
      const eg = ctx.createGain();
      eg.gain.value = 0;
      e.connect(eg);
      e2.connect(eg);
      send(eg, 0.3);
      const tire = ctx.createGain();
      tire.gain.value = 0;
      noise(0.3, 2.2).connect(bpf('bandpass', 1300, 0.6)).connect(tire);
      send(tire, 0.2);
      for (let p = 0.3; p <= 2.6; p += 1 / 60) {
        const z = cz(p);
        const vel = cv(p);
        const doppler = 1 + vel * 0.12;
        const m = p === 0.3 ? 'setValueAtTime' : 'linearRampToValueAtTime';
        e.frequency[m]((240 + vel * 520) * doppler, at(p));
        e2.frequency[m]((240 + vel * 520) * doppler * 1.5, at(p));
        eg.gain[m](Math.min(0.3, 5 / z) * (0.3 + vel * 0.6), at(p));
        tire.gain[m](Math.min(0.5, 8 / z) * vel * 0.7, at(p));
      }
      eg.gain.linearRampToValueAtTime(0.012, at(2.4));
      eg.gain.linearRampToValueAtTime(0.0, at(PRO - 0.25));
      e.start(at(0.3));
      e2.start(at(0.3));
      e.stop(at(PRO));
      e2.stop(at(PRO));
      // frenado regenerativo: silbido que baja
      tone(1.6, 1500, 0.7, { type: 'sine', vol: 0.12, f1: 260, attack: 0.08, rev: 0.3 });
      // llegó: chime de desbloqueo
      tone(2.32, 880, 0.25, { vol: 0.16, rev: 0.5 });
      tone(2.42, 1318.5, 0.4, { vol: 0.16, rev: 0.5 });
      // puertas hidráulicas: siseo + servo
      {
        const gh = vca(2.45, 0.04, 0.3, 0.55);
        const f = bpf('bandpass', 4200, 1.2);
        f.frequency.setValueAtTime(4200, at(2.45));
        f.frequency.exponentialRampToValueAtTime(1600, at(3.0));
        noise(2.45, 0.7).connect(f).connect(gh);
        send(gh, 0.3);
        tone(2.45, 320, 0.5, { type: 'sawtooth', vol: 0.025, f1: 620, attack: 0.05, rev: 0.2 });
      }
      // te subís: whoosh
      {
        const gw = vca(2.95, 0.3, 0.3, 0.35);
        const f = bpf('bandpass', 400, 1);
        f.frequency.setValueAtTime(400, at(2.95));
        f.frequency.exponentialRampToValueAtTime(2200, at(3.5));
        noise(2.95, 0.7).connect(f).connect(gw);
        send(gw, 0.3);
      }
      // portazo: golpe grave + sello
      tone(PRO - 0.25, 75, 0.35, { type: 'sine', vol: 0.6, f1: 40, rev: 0.1 });
      {
        const gt = vca(PRO - 0.25, 0.002, 0.3, 0.12);
        noise(PRO - 0.25, 0.15).connect(bpf('lowpass', 900, 0.8)).connect(gt);
        send(gt, 0.15);
      }
    }

    // ignición: dos beeps del tablero
    tone(T.beep1, 1046.5, 0.07, { type: 'square', vol: 0.07, rev: 0.2 });
    tone(T.beep2, 1568, 0.1, { type: 'square', vol: 0.07, rev: 0.3 });

    // servo de las agujas durante el autotest
    const mid = (T.sweep0 + T.sweep1) / 2;
    tone(T.sweep0, 280, mid - T.sweep0, { type: 'triangle', vol: 0.035, f1: 1100, attack: 0.05, rev: 0.2 });
    tone(mid, 1100, T.sweep1 - mid, { type: 'triangle', vol: 0.03, f1: 280, attack: 0.02, rev: 0.2 });

    // ---- perfil de acelerador y presión del turbo (precalculado sobre la línea de tiempo) ----
    const shifts = Array.from({ length: GEARS - 1 }, (_, k) => T.drive + ((T.warp - T.drive) * (k + 1)) / GEARS);
    const thrAt = (t) => {
      if (t < T.catch) return 0;
      if (t < T.catch + 0.18) return 1; // acelerón al arrancar
      if (t < T.drive) return 0.12; // ralentí
      if (t >= T.flash - 0.05) return 0;
      for (const ts of shifts) if (t > ts - 0.03 && t < ts + 0.1) return 0; // embrague
      return 1;
    };
    const DT = 1 / 120;
    const boostArr = [];
    for (let t = 0, b = 0; t <= T.flash + 1.5; t += DT) {
      const target = thrAt(t) * clamp((rpmAt(t) - 1800) / 5200);
      b += (target - b) * (DT / (target > b ? 0.45 : 0.06)); // el turbo tarda en cargar y se descarga de golpe
      boostArr.push(b);
    }
    const boostAt = (t) => boostArr[Math.min(boostArr.length - 1, Math.max(0, Math.round(t / DT)))];
    const auto = (param, t0, t1, fn) => {
      for (let t = t0; t <= t1; t += 1 / 60) param[t === t0 ? 'setValueAtTime' : 'linearRampToValueAtTime'](fn(t), at(t));
    };
    const noiseInto = (t0, dur, node) => noise(t0, dur).connect(node);
    const bp = (type, f, q, gain) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      if (gain !== undefined) b.gain.value = gain;
      return b;
    };

    // burro de arranque: motor eléctrico que gime + compresiones que lo frenan
    {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const wob = ctx.createOscillator();
      wob.frequency.value = 11;
      const wobAmt = ctx.createGain();
      wobAmt.gain.value = 35;
      wob.connect(wobAmt).connect(o.frequency);
      o.frequency.setValueAtTime(150, at(T.crank));
      o.frequency.linearRampToValueAtTime(190, at(T.catch));
      const g = ctx.createGain();
      g.gain.value = 0;
      g.gain.setValueAtTime(0.0001, at(T.crank));
      g.gain.exponentialRampToValueAtTime(0.07, at(T.crank + 0.05));
      g.gain.setValueAtTime(0.07, at(T.catch - 0.04));
      g.gain.exponentialRampToValueAtTime(0.0001, at(T.catch + 0.05));
      o.connect(bp('lowpass', 1400, 1)).connect(g);
      send(g);
      for (const x of [o, wob]) {
        x.start(at(T.crank));
        x.stop(at(T.catch + 0.1));
      }
      const pg = ctx.createGain();
      pg.gain.value = 0;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 11;
      const depth = ctx.createGain();
      depth.gain.value = 0.09;
      lfo.connect(depth).connect(pg.gain);
      pg.gain.setValueAtTime(0.09, at(T.crank));
      pg.gain.setValueAtTime(0, at(T.catch));
      lfo.start(at(T.crank));
      lfo.stop(at(T.catch + 0.05));
      noiseInto(T.crank, T.catch - T.crank, bp('bandpass', 500, 1.2)).connect(pg);
      send(pg);
    }

    // motor: espectro de pulsos de combustión → saturación según carga → resonancias de escape/admisión
    {
      const N = 48;
      const re = new Float32Array(N);
      const im = new Float32Array(N);
      for (let n = 1; n < N; n++) im[n] = ((n % 2 ? 1 : -0.7) / n ** 0.85) * (1 + 0.8 * Math.exp(-((n - 3) ** 2) / 3));
      const wave = ctx.createPeriodicWave(re, im);
      const subIm = new Float32Array(8);
      subIm[1] = 1;
      subIm[2] = 0.5;
      subIm[3] = 0.25;
      const subWave = ctx.createPeriodicWave(new Float32Array(8), subIm);

      const oMain = ctx.createOscillator();
      oMain.setPeriodicWave(wave);
      const oSub = ctx.createOscillator(); // orden del cigüeñal: el retumbe grave
      oSub.setPeriodicWave(subWave);
      const subG = ctx.createGain();
      subG.gain.value = 0.55;
      const drive = ctx.createGain();
      oMain.connect(drive);
      oSub.connect(subG).connect(drive);

      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(2048);
      for (let i = 0; i < curve.length; i++) {
        const x = i / 1023.5 - 1;
        curve[i] = Math.tanh(x * 2.2 + 0.25 * x * x) * 0.9; // asimétrica: armónicos pares, más "metal"
      }
      shaper.curve = curve;
      shaper.oversample = '2x';
      const exhaust = bp('peaking', 150, 1.1, 7);
      const intake = bp('peaking', 580, 2, 4);
      const lp = bp('lowpass', 1000, 0.8);
      const eng = ctx.createGain();
      eng.gain.value = 0;
      drive.connect(shaper).connect(exhaust).connect(intake).connect(lp).connect(eng);
      send(eng, 0.05);

      // aspereza: la amplitud varía ciclo a ciclo como en un motor real
      const rough = ctx.createGain();
      rough.gain.value = 0.22;
      noiseInto(T.crank, T.flash + 0.6 - T.crank, bp('lowpass', 45, 0.7)).connect(rough).connect(eng.gain);

      const t1 = T.flash + 0.5;
      auto(oMain.frequency, T.crank, t1, (t) => Math.max(rpmAt(t), 200) / 30); // 4 cilindros: 2 explosiones por vuelta
      auto(oSub.frequency, T.crank, t1, (t) => (Math.max(rpmAt(t), 200) / 60) * 1.004);
      auto(drive.gain, T.crank, t1, (t) => 0.5 + thrAt(t) * 1.6);
      auto(lp.frequency, T.crank, t1, (t) => 300 + rpmAt(t) * (0.25 + 0.35 * thrAt(t)));
      auto(eng.gain, T.crank, t1, (t) => {
        if (t < T.catch) return 0.12;
        const base = 0.3 + 0.32 * thrAt(t);
        const fadeOut = t > T.warp ? 1 - span(t, T.warp + 0.15, T.flash - 0.05) : 1; // futuro eléctrico: el motor se apaga
        return base * fadeOut;
      });
      for (const o of [oMain, oSub]) {
        o.start(at(T.crank));
        o.stop(at(t1 + 0.05));
      }
    }

    // turbo: silbido que sube con la presión + soplido de admisión
    {
      const w1 = ctx.createOscillator();
      const w2 = ctx.createOscillator();
      w2.type = 'triangle';
      const wg = ctx.createGain();
      wg.gain.value = 0;
      const w2g = ctx.createGain();
      w2g.gain.value = 0.3;
      w1.connect(wg);
      w2.connect(w2g).connect(wg);
      send(wg, 0.15);
      const hiss = ctx.createGain();
      hiss.gain.value = 0;
      noiseInto(T.catch, T.flash + 0.3 - T.catch, bp('highpass', 3800, 0.7)).connect(hiss);
      send(hiss);
      const t1 = T.flash + 0.3;
      auto(w1.frequency, T.catch, t1, (t) => 2200 + boostAt(t) * 7000);
      auto(w2.frequency, T.catch, t1, (t) => (2200 + boostAt(t) * 7000) * 1.51);
      auto(wg.gain, T.catch, t1, (t) => boostAt(t) ** 2 * 0.045);
      auto(hiss.gain, T.catch, t1, (t) => boostAt(t) * 0.05);
      for (const o of [w1, w2]) {
        o.start(at(T.catch));
        o.stop(at(t1 + 0.05));
      }
    }

    // válvula de alivio ("pssh" + flutter tututu), golpe de caja y petardeo del escape
    const pops = (t0, t1, n) => {
      for (let i = 0; i < n; i++) {
        const tp = t0 + Math.random() * (t1 - t0);
        const d = 0.015 + Math.random() * 0.03;
        const g = vca(tp, 0.002, 0.25 + Math.random() * 0.3, d);
        noiseInto(tp, d + 0.02, bp('lowpass', 900 + Math.random() * 1200, 0.9)).connect(g);
        send(g, 0.25);
        tone(tp, 70 + Math.random() * 40, 0.05, { type: 'triangle', vol: 0.25, rev: 0.1 });
      }
    };
    const blowOff = (ts) => {
      const b = boostAt(ts - 0.04);
      if (b < 0.15) return;
      const g = vca(ts, 0.008, 0.32 * b, 0.26);
      const f = bp('bandpass', 2400, 0.9);
      f.frequency.setValueAtTime(2600, at(ts));
      f.frequency.exponentialRampToValueAtTime(1300, at(ts + 0.28));
      noiseInto(ts, 0.35, f).connect(g);
      send(g, 0.2);
      for (let i = 0; i < 4; i++) {
        const tf = ts + 0.1 + i * 0.045;
        const gf = vca(tf, 0.003, 0.12 * b * (1 - i * 0.2), 0.03);
        noiseInto(tf, 0.05, bp('bandpass', 950, 1.5)).connect(gf);
        send(gf);
      }
    };
    pops(T.catch + 0.2, T.catch + 0.5, 4); // petardeo tras el acelerón de arranque
    for (const ts of shifts) {
      blowOff(ts);
      tone(ts, 65, 0.09, { type: 'triangle', vol: 0.22, rev: 0 }); // golpe de la caja
      pops(ts + 0.02, ts + 0.16, 2);
    }
    blowOff(T.flash - 0.04);

    // rodadura y viento: crecen con la velocidad
    {
      const road = ctx.createGain();
      road.gain.value = 0;
      noiseInto(T.drive, T.flash + 0.2 - T.drive, bp('lowpass', 320, 0.7)).connect(road);
      send(road);
      const wind = ctx.createGain();
      wind.gain.value = 0;
      noiseInto(T.drive, T.flash + 0.2 - T.drive, bp('bandpass', 1100, 0.5)).connect(wind);
      send(wind, 0.1);
      auto(road.gain, T.drive, T.flash, (t) => clamp(speedAt(t) / 300) * 0.1);
      auto(wind.gain, T.drive, T.flash, (t) => clamp(speedAt(t) / 300) ** 2 * 0.05);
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
      g.gain.linearRampToValueAtTime(0.012, at(T.drive + 0.4));
      g.gain.linearRampToValueAtTime(0.02, at(T.warp));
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
    {
      const g = vca(T.flash, 0.003, 0.45, 0.4);
      filtered(T.flash, 0.4, 'lowpass', 2500, 300, 0.8, g);
      send(g);
    }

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
    </div>
    <div class="intro-flash"></div>
    <div class="intro-skip">click o cualquier tecla para saltar</div>`;
  document.body.appendChild(el);

  // ---------- túnel de nombres: clientes y marcas con su branding, y la firma ----------
  let words = null;
  try {
    words = window.vx?.introWords?.();
  } catch {}
  words = words || { clientes: [], marcas: [], firma: 'ARTEKIUM' };
  const FIRMA = (words.firma || 'ARTEKIUM').toUpperCase();
  const shuffle = (a) => {
    a = [...a];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pool = [
    ...shuffle(words.clientes).slice(0, 12).map((x) => ({ text: x.text.toUpperCase(), logo: x.logo, kind: 'cliente' })),
    ...shuffle(words.marcas).slice(0, 12).map((x) => ({ text: x.text.toUpperCase(), logo: x.logo, kind: 'marca' })),
  ];
  const W_START = T.drive + 0.2;
  const W_END = T.warp - 1.2;
  const flyers = shuffle(pool).map((w, i, all) => {
    const a = Math.random() * Math.PI * 2;
    return { ...w, t0: W_START + ((W_END - W_START) * i) / Math.max(1, all.length), a, r: 0.6 + Math.random() * 0.45 };
  });
  // logos precargados: se dibujan con el nombre chico debajo
  for (const f of flyers) {
    if (!f.logo) continue;
    const img = new Image();
    img.onload = () => {
      // ¿logo claro (escudo blanco) u oscuro/a color? los claros brillan solos, el resto va sobre placa
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const cx2 = c.getContext('2d');
        cx2.drawImage(img, 0, 0, 24, 24);
        const px = cx2.getImageData(0, 0, 24, 24).data;
        let sum = 0;
        let n = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 128) continue;
          sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
          n++;
        }
        f.light = n > 0 && sum / n > 0.8 && n < 24 * 24 * 0.9; // claro y con transparencia
      } catch {}
      f.img = img;
    };
    img.src = f.logo;
  }
  // la firma cruza por el centro justo antes del flash
  flyers.push({ text: FIRMA, kind: 'firma', t0: T.flash - 0.55, a: 0, r: 0 });
  const STYLE = {
    marca: { size: 10, weight: 700, color: '255,255,255' },
    cliente: { size: 9, weight: 700, color: '143,192,255' },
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

  // ---------- prólogo: POV en la calle, llega el auto, te subís ----------
  // mundo en metros: cámara a 1,6 m de altura mirando calle abajo; z = distancia
  const CAM_H = 1.6;
  const CAR_X = -1.4; // carril donde frena el auto
  const CAR_STOP = 3.4; // distancia a la que frena
  const P = { fadeIn: 0.5, arrive0: 0.35, stop: 2.25, doors0: 2.45, doors1: 2.95, board0: 2.95, close: PRE - 0.25 };
  const carZAt = (p) => lerp(85, CAR_STOP, easeOut(span(p, P.arrive0, P.stop)));
  const carVAt = (p) => (p < P.arrive0 || p > P.stop ? 0 : 3 * (1 - span(p, P.arrive0, P.stop)) ** 2); // derivada de easeOut
  const doorsAt = (p) => easeOut(span(p, P.doors0, P.doors1));

  const rnd = (a, b) => a + Math.random() * (b - a);
  const street = [];
  for (const side of [-1, 1]) {
    for (let z = 4; z < 140; ) {
      const d = rnd(8, 18);
      const h = rnd(9, 34);
      const cols = Math.max(2, Math.round(d / 2.2));
      const rows = Math.max(3, Math.round(h / 3));
      const lit = Array.from({ length: rows * cols }, () => Math.random() < 0.38);
      street.push({ x: side * rnd(10, 12), z0: z, z1: z + d, h, cols, rows, lit, hue: Math.random() < 0.2 });
      z += d + rnd(0.5, 3);
    }
  }
  const lamps = [];
  for (let z = 6; z < 130; z += 16) lamps.push({ x: -8.5, z }, { x: 6.5, z: z + 8 });

  function drawPrologue(p) {
    const cx = W / 2;
    const hy = H * 0.5;
    const F = H * 0.95;
    const pr = (x, y, z) => [cx + (x * F) / z, hy + ((CAM_H - y) * F) / z];
    const carZ = carZAt(p);
    const [carSX, carSY] = pr(CAR_X, 0.95, carZ);

    g.save();
    // subirse: la cámara avanza hacia la cabina del auto
    const board = easeIn(span(p, P.board0, P.close));
    if (board > 0) {
      const zs = 1 + board * 7;
      g.translate(carSX, carSY);
      g.scale(zs, zs);
      g.translate(-carSX, -carSY);
    }

    // cielo nocturno con resplandor de ciudad
    const sky = g.createLinearGradient(0, 0, 0, hy);
    sky.addColorStop(0, '#02040a');
    sky.addColorStop(1, '#0b1730');
    g.fillStyle = sky;
    g.fillRect(-W, -H, W * 3, hy + H);
    const hg = g.createRadialGradient(cx, hy, 0, cx, hy, W * 0.5);
    hg.addColorStop(0, 'rgba(70,130,255,0.35)');
    hg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hg;
    g.fillRect(-W, -H, W * 3, H * 2);

    // asfalto mojado
    const gr = g.createLinearGradient(0, hy, 0, H);
    gr.addColorStop(0, '#0a1222');
    gr.addColorStop(1, '#05080f');
    g.fillStyle = gr;
    g.fillRect(-W, hy, W * 3, H * 2);
    // veredas
    g.fillStyle = 'rgba(25,40,70,0.5)';
    for (const [a, b] of [[-11, -7], [5, 11]]) {
      const q = [pr(a, 0, 1.2), pr(b, 0, 1.2), pr(b, 0, 200), pr(a, 0, 200)];
      g.beginPath();
      q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
    }
    // líneas de carril
    g.strokeStyle = 'rgba(200,220,255,0.55)';
    for (const lx of [-7, 5]) {
      const [x0, y0] = pr(lx, 0, 1.2);
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(cx, hy);
      g.stroke();
    }
    for (let z = 2; z < 120; z += 6) {
      const [x0, y0] = pr(-1, 0, z);
      const [x1, y1] = pr(-1, 0, z + 3);
      g.lineWidth = Math.max(0.5, 12 / z);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }

    // edificios: fachadas con ventanas
    const order = [...street].sort((a, b) => b.z0 - a.z0);
    for (const b of order) {
      const z0 = Math.max(b.z0, 1.5);
      if (z0 >= b.z1) continue;
      const q = [pr(b.x, 0, z0), pr(b.x, b.h, z0), pr(b.x, b.h, b.z1), pr(b.x, 0, b.z1)];
      g.fillStyle = b.hue ? '#0b1428' : '#080d18';
      g.beginPath();
      q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
      g.strokeStyle = 'rgba(90,150,255,0.35)';
      g.lineWidth = 1;
      g.stroke();
      for (let r = 0; r < b.rows; r++) {
        for (let c = 0; c < b.cols; c++) {
          if (!b.lit[r * b.cols + c]) continue;
          const wz0 = b.z0 + ((b.z1 - b.z0) * (c + 0.25)) / b.cols;
          const wz1 = b.z0 + ((b.z1 - b.z0) * (c + 0.75)) / b.cols;
          if (wz0 < 1.5) continue;
          const wy0 = (b.h * (r + 0.3)) / b.rows;
          const wy1 = (b.h * (r + 0.75)) / b.rows;
          const w = [pr(b.x, wy0, wz0), pr(b.x, wy1, wz0), pr(b.x, wy1, wz1), pr(b.x, wy0, wz1)];
          g.fillStyle = (r + c) % 5 === 0 ? 'rgba(255,200,140,0.55)' : 'rgba(130,185,255,0.5)';
          g.beginPath();
          w.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          g.fill();
        }
      }
    }

    // faroles con charco de luz
    for (const l of [...lamps].sort((a, b) => b.z - a.z)) {
      if (l.z < 2) continue;
      const [bx, by] = pr(l.x, 0, l.z);
      const [tx, ty] = pr(l.x, 6, l.z);
      const [hx, hy2] = pr(l.x + (l.x < 0 ? 1.4 : -1.4), 6, l.z);
      g.strokeStyle = 'rgba(30,45,70,1)';
      g.lineWidth = Math.max(1, 2.5 / l.z * 6);
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(tx, ty);
      g.lineTo(hx, hy2);
      g.stroke();
      const rr = Math.max(4, 60 / l.z * 6);
      const lg = g.createRadialGradient(hx, hy2, 0, hx, hy2, rr);
      lg.addColorStop(0, 'rgba(210,230,255,0.95)');
      lg.addColorStop(0.2, 'rgba(120,180,255,0.4)');
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = lg;
      g.fillRect(hx - rr, hy2 - rr, rr * 2, rr * 2);
      const [px, py] = pr(l.x + (l.x < 0 ? 1.4 : -1.4), 0, l.z);
      g.save();
      g.translate(px, py);
      g.scale(1, 0.25);
      const pg = g.createRadialGradient(0, 0, 0, 0, 0, rr * 2.4);
      pg.addColorStop(0, 'rgba(110,170,255,0.28)');
      pg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = pg;
      g.fillRect(-rr * 2.4, -rr * 2.4, rr * 4.8, rr * 4.8);
      g.restore();
    }

    if (p >= P.arrive0) drawCar(pr, carZ, p);
    g.restore();

    // fundidos: entrada desde negro y cierre de puerta
    const black = Math.max(1 - span(p, 0, P.fadeIn), span(p, P.close - 0.3, P.close));
    if (black > 0) {
      g.fillStyle = `rgba(2,3,6,${black})`;
      g.fillRect(0, 0, W, H);
    }
  }

  function drawCar(pr, z, p) {
    const s = (H * 0.95) / z; // px por metro
    const [ox, oy] = pr(CAR_X, 0, z); // base del auto
    const X = (x) => ox + x * s;
    const Y = (y) => oy - y * s;
    const near = clamp(1 - (z - CAR_STOP) / 40);
    const v = carVAt(p);
    const doors = doorsAt(p);

    // reflejos de las luces en el asfalto mojado
    for (const lx of [-0.85, 0.85]) {
      const len = s * 0.9 + 40;
      const rg = g.createLinearGradient(0, oy, 0, oy + len);
      rg.addColorStop(0, `rgba(180,215,255,${0.16 + near * 0.1})`);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      for (let k = -1; k <= 1; k++) g.fillRect(X(lx) + k * s * 0.05 - s * 0.015, oy, s * 0.03, len * (1 - Math.abs(k) * 0.3));
    }
    // luz de piso
    g.save();
    g.translate(ox, oy);
    g.scale(1, 0.18);
    const ug = g.createRadialGradient(0, 0, 0, 0, 0, s * 1.6);
    ug.addColorStop(0, 'rgba(60,140,255,0.6)');
    ug.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = ug;
    g.fillRect(-s * 1.6, -s * 1.6, s * 3.2, s * 3.2);
    g.restore();

    // ruedas
    g.fillStyle = '#05070b';
    for (const sx of [-1, 1]) {
      g.beginPath();
      g.roundRect(X(sx * 0.98) - (sx > 0 ? s * 0.3 : 0), Y(0.38), s * 0.3, s * 0.38, s * 0.06);
      g.fill();
    }
    // carrocería: frente bajo y ancho, cuña futurista
    const body = [[-1.06, 0.2], [-1.1, 0.5], [-1.0, 0.72], [-0.62, 1.18], [0.62, 1.18], [1.0, 0.72], [1.1, 0.5], [1.06, 0.2], [0.85, 0.1], [-0.85, 0.1]];
    const bg = g.createLinearGradient(0, Y(1.2), 0, Y(0.1));
    bg.addColorStop(0, '#1c2a44');
    bg.addColorStop(0.5, '#0d1524');
    bg.addColorStop(1, '#060a12');
    g.fillStyle = bg;
    g.beginPath();
    body.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(120,180,255,0.55)';
    g.lineWidth = Math.max(1, s * 0.012);
    g.stroke();

    // parabrisas: vidrio oscuro con reflejo, se ilumina la cabina al abrir
    const ws = [[-0.86, 0.76], [-0.56, 1.13], [0.56, 1.13], [0.86, 0.76]];
    const wg = g.createLinearGradient(X(-0.8), Y(1.1), X(0.8), Y(0.76));
    wg.addColorStop(0, `rgba(30,60,110,${0.9})`);
    wg.addColorStop(0.5, `rgba(${10 + doors * 60},${20 + doors * 90},${40 + doors * 140},0.95)`);
    wg.addColorStop(1, 'rgba(8,14,26,0.95)');
    g.fillStyle = wg;
    g.beginPath();
    ws.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(170,210,255,0.25)';
    g.beginPath();
    g.moveTo(X(-0.4), Y(1.1));
    g.lineTo(X(-0.1), Y(0.8));
    g.stroke();

    // barra LED de luces + faros
    g.save();
    g.shadowColor = 'rgba(150,200,255,1)';
    g.shadowBlur = Math.max(8, s * 0.15);
    g.strokeStyle = '#e8f2ff';
    g.lineWidth = Math.max(1.5, s * 0.035);
    g.beginPath();
    g.moveTo(X(-0.98), Y(0.6));
    g.lineTo(X(0.98), Y(0.6));
    g.stroke();
    g.strokeStyle = 'rgba(90,160,255,0.9)';
    g.lineWidth = Math.max(1, s * 0.015);
    g.beginPath();
    g.moveTo(X(-0.55), Y(0.28));
    g.lineTo(X(0.55), Y(0.28));
    g.stroke();
    g.restore();
    // destello de faros (más fuerte mientras viene)
    for (const lx of [-0.9, 0.9]) {
      const fr = s * (0.5 + (1 - near) * 2) + 20;
      const fg = g.createRadialGradient(X(lx), Y(0.6), 0, X(lx), Y(0.6), fr);
      fg.addColorStop(0, `rgba(255,255,255,${0.85})`);
      fg.addColorStop(0.15, `rgba(170,210,255,${0.45})`);
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fg;
      g.fillRect(X(lx) - fr, Y(0.6) - fr, fr * 2, fr * 2);
    }
    // destello anamórfico horizontal
    const streak = 0.25 + v * 0.4;
    const sg = g.createLinearGradient(X(0) - W * 0.6, 0, X(0) + W * 0.6, 0);
    sg.addColorStop(0, 'rgba(80,150,255,0)');
    sg.addColorStop(0.5, `rgba(140,195,255,${streak})`);
    sg.addColorStop(1, 'rgba(80,150,255,0)');
    g.fillStyle = sg;
    g.fillRect(X(0) - W * 0.6, Y(0.6) - 1.5, W * 1.2, 3);

    // puertas de ala de gaviota
    if (doors > 0) {
      for (const sx of [-1, 1]) {
        // panel que gira hacia arriba desde el techo: borde superior plano, ventanilla clara
        const lift = doors * 0.9;
        const out = 0.62 + doors * 0.5;
        const door = [[sx * 0.6, 1.18], [sx * (0.6 + doors * 0.15), 1.18 + lift], [sx * (out + 0.28), 1.18 + lift * 0.82], [sx * 1.02, 0.74]];
        g.fillStyle = 'rgba(16,26,46,0.95)';
        g.strokeStyle = 'rgba(130,190,255,0.7)';
        g.lineWidth = Math.max(1, s * 0.012);
        g.beginPath();
        door.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
        g.closePath();
        g.fill();
        g.stroke();
        const win = door.map(([x, y], i) => [x + (i < 2 ? sx * 0.08 : -sx * 0.06), y + (i === 0 || i === 3 ? 0.12 : -0.1) * doors]);
        g.fillStyle = `rgba(90,150,230,${0.35 * doors})`;
        g.beginPath();
        win.forEach(([x, y], i) => (i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
        g.closePath();
        g.fill();
        // luz interior que se derrama por la puerta abierta
        const ig = g.createRadialGradient(X(sx * 0.9), Y(0.9), 0, X(sx * 0.9), Y(0.9), s * 0.9);
        ig.addColorStop(0, `rgba(120,190,255,${0.45 * doors})`);
        ig.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = ig;
        g.fillRect(X(sx * 0.9) - s, Y(0.9) - s, s * 2, s * 2);
      }
    }
  }

  // marco de la cabina (parantes, techo y tablero) mientras manejás
  function drawCockpit(t) {
    const a = span(t, PRE, PRE + 0.6) * (1 - span(t, T.warp - 0.3, T.warp + 0.1));
    if (a <= 0) return;
    g.save();
    g.globalAlpha = a;
    g.fillStyle = '#020306';
    // techo
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(W, 0);
    g.lineTo(W, H * 0.06);
    g.quadraticCurveTo(W / 2, H * 0.1, 0, H * 0.06);
    g.fill();
    // parantes A
    for (const sx of [0, 1]) {
      const x0 = sx ? W : 0;
      const d = sx ? -1 : 1;
      g.beginPath();
      g.moveTo(x0, 0);
      g.lineTo(x0 + d * W * 0.1, 0);
      g.lineTo(x0 + d * W * 0.035, H * 0.78);
      g.lineTo(x0, H * 0.8);
      g.fill();
      g.strokeStyle = 'rgba(90,150,255,0.35)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x0 + d * W * 0.1, 0);
      g.lineTo(x0 + d * W * 0.035, H * 0.78);
      g.stroke();
    }
    // tablero
    g.beginPath();
    g.moveTo(0, H * 0.78);
    g.quadraticCurveTo(W / 2, H * 0.66, W, H * 0.78);
    g.lineTo(W, H);
    g.lineTo(0, H);
    g.fill();
    g.strokeStyle = 'rgba(110,170,255,0.45)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, H * 0.78);
    g.quadraticCurveTo(W / 2, H * 0.66, W, H * 0.78);
    g.stroke();
    g.restore();
  }

  function draw(t, dt) {
    if (t < PRE) return drawPrologue(t);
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
    const glow = clamp(span(t, PRE + 0.3, T.drive) * 0.7 + span(t, T.drive, T.warp) * 0.5 + warp);
    const rg = g.createRadialGradient(cx, hy, 0, cx, hy, W * 0.65);
    rg.addColorStop(0, `rgba(60,130,255,${0.32 * glow})`);
    rg.addColorStop(0.35, `rgba(30,80,200,${0.12 * glow})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);

    const road = clamp(span(t, PRE + 0.2, PRE + 0.9) * (1 - warp) + (t > T.flash ? arrive * 0.55 : 0));
    if (road > 0.01) {
      // ciudad
      const rise = 0.5 + 0.5 * span(t, PRE + 0.3, T.warp);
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
        const life = w.kind === 'firma' ? 0.55 : 2.3 - warp * 0.7;
        const u = (t - w.t0) / life;
        if (u >= 1) continue;
        // se acerca parejo hasta tamaño legible, se queda ahí y al final pasa rápido junto a la cámara
        const z = w.kind === 'firma' ? 1 - u * 0.96 : 1 - 0.96 * (0.5 * u + 0.5 * u ** 5);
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
        if (w.img && w.kind === 'marca' && w.light) {
          // escudo de la marca en blanco con brillo, nombre chico debajo
          const lh = size * 3;
          const ratio = w.img.width && w.img.height ? w.img.width / w.img.height : 1;
          const lw = Math.min(lh * 3, ratio * lh);
          g.globalAlpha = a;
          g.shadowColor = 'rgba(90,165,255,0.95)';
          g.shadowBlur = 22;
          g.drawImage(w.img, px - lw / 2, py - lh / 2, lw, lh);
          g.shadowBlur = 0;
          g.globalAlpha = 1;
          g.font = `700 ${size * 0.6}px Roboto, sans-serif`;
          g.letterSpacing = `${size * 0.12}px`;
          g.fillStyle = `rgba(220,232,255,${a * 0.9})`;
          g.fillText(w.text, px, py + lh / 2 + size * 0.75);
          g.letterSpacing = '0px';
        } else if (w.img) {
          // logo del cliente sobre una placa clara para que se lea cualquier branding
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

    drawCockpit(t);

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
