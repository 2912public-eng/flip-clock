/* ═══════════════════════════════════════════════════════
   SPLIT — Realistic Weather & Interactive Particle Engine
   Inspired by Black Lacquer Katana reference physics:
   - Exponential cursor damping & idle drift
   - Expanding click/tap radial displacement ripples
   - Multi-depth parallax & cursor light illumination
   - Adaptive DPR / frame pacing & clean module lifecycle
   ═══════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const WEATHER_STORE_KEY = 'flipclock.weather.v1';
  const WP_DB_NAME = 'split-flipclock-db';
  const WP_DB_STORE = 'wallpapers';
  const WP_DB_KEY = 'current';

  /* ─── Default Config ─── */
  const DEFAULT_WEATHER = {
    enabled: true,
    primary: 'none',       /* 1 of 18 presets */
    secondaries: [],       /* compatible layer overlays: fog, mist, wind, droplets, lightning, dust */
    intensity: 0.72,       /* 0.1 – 1.5 */
    speed: 1.0,            /* 0.3 – 2.0 */
    size: 1.0,             /* 0.5 – 1.8 */
    wind: 0.3,             /* 0 – 1.5 */
    windDir: 1,            /* -1 left, 0 calm/auto, 1 right */
    cursorInteract: true,
    cursorStrength: 0.85,  /* 0 – 1.5 */
    blur: 0,               /* 0 – 12 px */
    opacity: 0.9,          /* 0.1 – 1.0 */
    lightningFreq: 0.5,    /* 0.15 – 1.5 */
    flashStrength: 0.45,   /* 0 – 1.0 */
    sound: false,
    wpEnabled: false,
    wpOpacity: 0.48,       /* overlay tint opacity */
    wpBlur: 0,             /* wallpaper blur px */
    wpParallax: true,
    wpCursorLight: true,
    reducedMotionOverride: false,
  };

  const EFFECT_CATALOG = [
    { id: 'snow',         label: 'Snowfall',          icon: '❄',  cat: 'precip' },
    { id: 'heavy-snow',   label: 'Heavy Snowfall',    icon: '🌨', cat: 'precip' },
    { id: 'rain',         label: 'Rain',              icon: '🌧', cat: 'precip' },
    { id: 'heavy-rain',   label: 'Heavy Rain',        icon: '⛈', cat: 'precip' },
    { id: 'droplets',     label: 'Water Droplets',    icon: '💧', cat: 'precip' },
    { id: 'thunderstorm', label: 'Thunderstorm',      icon: '⚡', cat: 'storm' },
    { id: 'lightning',    label: 'Lightning',         icon: '🌩', cat: 'storm' },
    { id: 'fog',          label: 'Fog',               icon: '🌫', cat: 'atmo' },
    { id: 'mist',         label: 'Mist',              icon: '◌',  cat: 'atmo' },
    { id: 'wind',         label: 'Wind',              icon: '≈',  cat: 'atmo' },
    { id: 'leaves',       label: 'Falling Leaves',    icon: '🍂', cat: 'nature' },
    { id: 'sakura',       label: 'Cherry Blossom',    icon: '🌸', cat: 'nature' },
    { id: 'fireflies',    label: 'Fireflies',         icon: '✦',  cat: 'nature' },
    { id: 'particles',    label: 'Floating Particles',icon: '·',  cat: 'light' },
    { id: 'dust',         label: 'Dust Particles',    icon: '✧',  cat: 'light' },
    { id: 'bubbles',      label: 'Bubbles',           icon: '○',  cat: 'light' },
    { id: 'aurora',       label: 'Aurora',            icon: '≈',  cat: 'sky' },
    { id: 'none',         label: 'Disable All',       icon: '⊘',  cat: 'off' },
  ];

  const SECONDARY_OPTIONS = [
    { id: 'fog',       label: 'Fog' },
    { id: 'mist',      label: 'Mist' },
    { id: 'wind',      label: 'Wind' },
    { id: 'droplets',  label: 'Water Droplets' },
    { id: 'lightning', label: 'Lightning' },
    { id: 'dust',      label: 'Dust Beam' },
  ];

  /* ─── Helpers ─── */
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  /* Exact exponential damping from reference app.js */
  const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

  function readCfg() {
    try {
      const raw = localStorage.getItem(WEATHER_STORE_KEY);
      if (!raw) return { ...DEFAULT_WEATHER };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_WEATHER,
        ...parsed,
        secondaries: Array.isArray(parsed.secondaries) ? parsed.secondaries : [],
      };
    } catch {
      return { ...DEFAULT_WEATHER };
    }
  }

  function writeCfg(cfg) {
    try {
      localStorage.setItem(WEATHER_STORE_KEY, JSON.stringify(cfg));
    } catch {
      /* ignore */
    }
  }

  /* ─── IndexedDB Wallpaper Storage (supports large 4K photos) ─── */
  function openWpDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
      const req = indexedDB.open(WP_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(WP_DB_STORE)) {
          req.result.createObjectStore(WP_DB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveWallpaperData(dataUrl) {
    try {
      const db = await openWpDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(WP_DB_STORE, 'readwrite');
        tx.objectStore(WP_DB_STORE).put(dataUrl, WP_DB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      return false;
    }
  }

  async function loadWallpaperData() {
    try {
      const db = await openWpDb();
      return new Promise((resolve) => {
        const tx = db.transaction(WP_DB_STORE, 'readonly');
        const req = tx.objectStore(WP_DB_STORE).get(WP_DB_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function clearWallpaperData() {
    try {
      const db = await openWpDb();
      return new Promise((resolve) => {
        const tx = db.transaction(WP_DB_STORE, 'readwrite');
        tx.objectStore(WP_DB_STORE).delete(WP_DB_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch {
      return false;
    }
  }

  /* ─── Pre-rendered Soft Cloud Sprite for Silky 60fps Fog/Mist ─── */
  function createCloudSprite(size = 256, tint = '220,230,245') {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    const blobs = 14;
    for (let i = 0; i < blobs; i++) {
      const cx = size * (0.28 + Math.random() * 0.44);
      const cy = size * (0.3 + Math.random() * 0.4);
      const r = size * rand(0.18, 0.34);
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      const a = rand(0.08, 0.16);
      grad.addColorStop(0, `rgba(${tint},${a})`);
      grad.addColorStop(0.55, `rgba(${tint},${a * 0.45})`);
      grad.addColorStop(1, `rgba(${tint},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
    }
    return cv;
  }

  /* ─── Web Audio Ambient Weather Synthesizer ─── */
  const WeatherAudio = (() => {
    let ctx = null;
    let ambientNode = null;
    let ambientGain = null;
    let ambientFilter = null;
    let currentBed = null;
    let noiseBuffer = null;

    function ensureCtx() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    function getPinkNoise(c) {
      if (noiseBuffer) return noiseBuffer;
      const len = c.sampleRate * 3;
      const buf = c.createBuffer(1, len, c.sampleRate);
      const out = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.045;
        b6 = w * 0.115926;
      }
      noiseBuffer = buf;
      return buf;
    }

    function stopBed() {
      if (ambientGain && ctx) {
        try {
          ambientGain.gain.cancelScheduledValues(ctx.currentTime);
          ambientGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.18);
        } catch {}
      }
      const node = ambientNode;
      ambientNode = null;
      ambientGain = null;
      ambientFilter = null;
      currentBed = null;
      if (node) {
        setTimeout(() => { try { node.stop(); node.disconnect(); } catch {} }, 450);
      }
    }

    function sync(cfg) {
      const active = cfg.enabled && cfg.sound && cfg.primary !== 'none';
      if (!active || document.hidden) {
        stopBed();
        return;
      }
      let bed = null;
      if (['rain', 'heavy-rain', 'thunderstorm'].includes(cfg.primary)) bed = cfg.primary;
      else if (cfg.primary === 'wind' || cfg.secondaries.includes('wind')) bed = 'wind';
      else if (cfg.primary === 'droplets' || cfg.secondaries.includes('droplets')) bed = 'droplets';
      else if (['snow', 'heavy-snow', 'fog', 'mist', 'aurora'].includes(cfg.primary)) bed = 'soft-air';

      if (!bed) { stopBed(); return; }

      const c = ensureCtx();
      if (!c) return;

      if (currentBed !== bed) {
        stopBed();
        const src = c.createBufferSource();
        src.buffer = getPinkNoise(c);
        src.loop = true;

        const filter = c.createBiquadFilter();
        const gain = c.createGain();
        gain.gain.value = 0.0001;

        if (bed === 'rain') { filter.type = 'bandpass'; filter.frequency.value = 1150; filter.Q.value = 0.55; }
        else if (bed === 'heavy-rain' || bed === 'thunderstorm') { filter.type = 'lowpass'; filter.frequency.value = 1650; }
        else if (bed === 'wind') { filter.type = 'bandpass'; filter.frequency.value = 340; filter.Q.value = 1.9; }
        else if (bed === 'droplets') { filter.type = 'bandpass'; filter.frequency.value = 680; filter.Q.value = 0.7; }
        else { filter.type = 'lowpass'; filter.frequency.value = 420; }

        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start();

        ambientNode = src;
        ambientFilter = filter;
        ambientGain = gain;
        currentBed = bed;
      }

      const targetVol = (() => {
        const s = clamp(cfg.intensity, 0.15, 1.5);
        if (bed === 'heavy-rain' || bed === 'thunderstorm') return 0.34 * s;
        if (bed === 'rain') return 0.22 * s;
        if (bed === 'wind') return 0.24 * clamp(cfg.wind + 0.3, 0.2, 1.4);
        if (bed === 'droplets') return 0.09 * s;
        return 0.06 * s;
      })();

      try {
        ambientGain.gain.setTargetAtTime(targetVol, c.currentTime, 0.35);
      } catch {}
    }

    function playThunder(strength = 1) {
      const c = ensureCtx();
      if (!c || c.state !== 'running') return;
      const now = c.currentTime + rand(0.08, 0.45);
      const src = c.createBufferSource();
      src.buffer = getPinkNoise(c);
      src.loop = true;

      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, now);
      filter.frequency.exponentialRampToValueAtTime(48, now + 3.4);

      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(clamp(0.95 * strength, 0.25, 1.2), now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.32 * strength, now + 0.9);
      g.gain.exponentialRampToValueAtTime(0.45 * strength, now + 1.35);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.4);

      src.connect(filter);
      filter.connect(g);
      g.connect(c.destination);
      src.start(now);
      src.stop(now + 4.6);
    }

    function playDropPlink() {
      const c = ensureCtx();
      if (!c || c.state !== 'running') return;
      const now = c.currentTime;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'sine';
      const f = rand(650, 1280);
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.65, now + 0.06);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.025, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    }

    function modulateWind(t, cfg) {
      if (!ambientFilter || currentBed !== 'wind' || !ctx) return;
      const freq = 260 + Math.sin(t * 0.43) * 90 + Math.sin(t * 0.91) * 55 + cfg.wind * 110;
      ambientFilter.frequency.setTargetAtTime(Math.max(120, freq), ctx.currentTime, 0.2);
    }

    return { sync, stopBed, playThunder, playDropPlink, modulateWind, ensureCtx };
  })();

  /* ═══════════════════════════════════════════════════════
     Shared Utilities for Individual Effect Modules
     ═══════════════════════════════════════════════════════ */
  function windVector(cfg, t, baseFactor = 1) {
    const dir = cfg.windDir === 0 ? Math.sin(t * 0.18) : cfg.windDir;
    const gust = 0.72 + 0.28 * Math.sin(t * 0.47) + 0.14 * Math.sin(t * 1.31);
    return dir * cfg.wind * gust * 110 * baseFactor;
  }

  function applyCursorField(p, env, opts) {
    /* opts: { radius, mode: 'repel'|'attract'|'orbit'|'swirl', force, dt, vxAdd, vyAdd } */
    if (!env.cfg.cursorInteract) return 0;
    const cs = env.cfg.cursorStrength;
    if (cs <= 0.01) return 0;

    const dx = p.x - env.ptr.x;
    const dy = p.y - env.ptr.y;
    const distSq = dx * dx + dy * dy;
    const r = opts.radius;
    if (distSq >= r * r || distSq < 0.001) return 0;

    const dist = Math.sqrt(distSq);
    const falloff = Math.pow(1 - dist / r, 1.5);
    const nx = dx / dist;
    const ny = dy / dist;
    const str = opts.force * cs * falloff * opts.dt;

    if (opts.mode === 'repel') {
      p.vx += nx * str + env.ptr.vx * falloff * 0.12 * cs * opts.dt;
      p.vy += ny * str + env.ptr.vy * falloff * 0.08 * cs * opts.dt;
    } else if (opts.mode === 'attract') {
      p.vx -= nx * str;
      p.vy -= ny * str;
    } else if (opts.mode === 'orbit') {
      /* Smooth inward pull toward ring + tangential swirl */
      const radialPull = (dist - r * 0.42) * 0.018;
      p.vx += (-nx * radialPull - ny * 0.9) * str;
      p.vy += (-ny * radialPull + nx * 0.9) * str;
    } else if (opts.mode === 'swirl') {
      p.vx += (-ny * 0.6 + nx * 0.55) * str + env.ptr.vx * falloff * 0.22 * cs * opts.dt;
      p.vy += (nx * 0.6 + ny * 0.35) * str + env.ptr.vy * falloff * 0.16 * cs * opts.dt;
    }
    return falloff;
  }

  function applyRipples(p, env, strength, dt) {
    for (const rip of env.ripples) {
      const age = env.t - rip.t;
      if (age < 0 || age > rip.life) continue;
      const dx = p.x - rip.x;
      const dy = p.y - rip.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ringR = (age / rip.life) * rip.maxR;
      const band = Math.exp(-Math.pow((dist - ringR) / 48, 2));
      if (band < 0.04) continue;
      const envFade = 1 - age / rip.life;
      const push = band * envFade * strength * dt;
      p.vx += (dx / dist) * push;
      p.vy += (dy / dist) * push;
    }
  }

  /* ═══════════════════════════════════════════════════════
     18 DISTINCT WEATHER EFFECT MODULES
     ═══════════════════════════════════════════════════════ */

  /* ── 1 & 2. Snowfall / Heavy Snowfall ── */
  class SnowModule {
    constructor(heavy = false) {
      this.heavy = heavy;
      this.flakes = [];
      this.sprite = this._makeFlakeSprite();
    }
    _makeFlakeSprite() {
      const s = 48;
      const cv = document.createElement('canvas');
      cv.width = cv.height = s;
      const g = cv.getContext('2d');
      const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.35, 'rgba(240,247,255,0.85)');
      grad.addColorStop(0.7, 'rgba(220,235,255,0.22)');
      grad.addColorStop(1, 'rgba(220,235,255,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
      g.fill();
      return cv;
    }
    _spawn(w, h, anyY = false) {
      const z = Math.random(); /* 0 far .. 1 close */
      const baseR = this.heavy ? 1.4 + z * 5.2 : 1.1 + z * 3.8;
      return {
        x: rand(-40, w + 40),
        y: anyY ? rand(-20, h + 20) : rand(-60, -8),
        z,
        r: baseR,
        vy: (this.heavy ? 58 : 30) + z * (this.heavy ? 130 : 72),
        vx: 0,
        phase: rand(0, Math.PI * 2),
        freq: rand(0.6, 1.8),
        drift: rand(12, 34) * (0.45 + z * 0.7),
        rot: rand(0, Math.PI * 2),
        rotSpd: rand(-1.4, 1.4),
        crystal: z > 0.72 && Math.random() > 0.42,
        alpha: 0.25 + z * 0.62,
      };
    }
    reset(env) {
      const base = this.heavy ? 185 : 95;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 18, this.heavy ? 280 : 180));
      this.flakes = Array.from({ length: target }, () => this._spawn(env.w, env.h, true));
    }
    _syncCount(env) {
      const base = this.heavy ? 185 : 95;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 18, this.heavy ? 280 : 180));
      while (this.flakes.length < target) this.flakes.push(this._spawn(env.w, env.h, true));
      if (this.flakes.length > target) this.flakes.length = target;
    }
    update(dt, env) {
      this._syncCount(env);
      const { w, h, t, cfg } = env;
      const wind = windVector(cfg, t, this.heavy ? 1.55 : 0.9);
      const spd = cfg.speed;

      for (const f of this.flakes) {
        const sway = Math.sin(t * f.freq + f.phase) * f.drift;
        const targetVx = wind * (0.35 + f.z * 0.75) + sway;
        f.vx = damp(f.vx, targetVx, 1.8, dt);

        applyCursorField(f, env, { radius: 175, mode: 'repel', force: 440 * (0.45 + f.z * 0.65), dt });
        applyRipples(f, env, 560, dt);

        f.x += f.vx * spd * dt;
        f.y += f.vy * spd * dt;
        f.rot += f.rotSpd * spd * dt;

        if (f.y > h + 28) { Object.assign(f, this._spawn(w, h, false)); }
        if (f.x < -60) f.x = w + 50;
        else if (f.x > w + 60) f.x = -50;
      }
    }
    draw(g, env) {
      const szMul = env.cfg.size;
      const isLight = env.isLight;
      for (const f of this.flakes) {
        const r = f.r * szMul;
        const x = f.x + env.par.x * (6 + f.z * 26);
        const y = f.y + env.par.y * (4 + f.z * 14);
        const nearLight = env.cursorGlowAt(x, y, 220);
        g.globalAlpha = clamp(f.alpha + nearLight * 0.2, 0.08, 0.96);

        if (f.crystal && r > 3.2) {
          g.save();
          g.translate(x, y);
          g.rotate(f.rot);
          g.strokeStyle = isLight ? 'rgba(130,150,178,0.8)' : 'rgba(240,247,255,0.85)';
          g.lineWidth = Math.max(0.7, r * 0.16);
          for (let i = 0; i < 3; i++) {
            g.beginPath();
            g.moveTo(-r, 0);
            g.lineTo(r, 0);
            g.stroke();
            g.rotate(Math.PI / 3);
          }
          g.restore();
        } else {
          const d = r * 3.1;
          g.drawImage(this.sprite, x - d / 2, y - d / 2, d, d);
        }
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 3 & 4. Rain / Heavy Rain ── */
  class RainModule {
    constructor(heavy = false) {
      this.heavy = heavy;
      this.drops = [];
      this.splashes = [];
    }
    _spawn(w, h, anyY = false) {
      const z = Math.random();
      return {
        x: rand(-120, w + 120),
        y: anyY ? rand(-100, h) : rand(-140, -20),
        z,
        len: (this.heavy ? 24 : 16) + z * (this.heavy ? 46 : 30),
        speed: (this.heavy ? 760 : 540) + z * (this.heavy ? 520 : 380),
        vx: 0,
        alpha: (this.heavy ? 0.14 : 0.1) + z * (this.heavy ? 0.36 : 0.28),
        width: 0.65 + z * (this.heavy ? 1.55 : 1.1),
      };
    }
    reset(env) {
      const base = this.heavy ? 240 : 120;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 24, this.heavy ? 360 : 210));
      this.drops = Array.from({ length: target }, () => this._spawn(env.w, env.h, true));
      this.splashes = [];
    }
    _syncCount(env) {
      const base = this.heavy ? 240 : 120;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 24, this.heavy ? 360 : 210));
      while (this.drops.length < target) this.drops.push(this._spawn(env.w, env.h, true));
      if (this.drops.length > target) this.drops.length = target;
    }
    update(dt, env) {
      this._syncCount(env);
      const { w, h, t, cfg } = env;
      const wind = windVector(cfg, t, 1.35) + (cfg.windDir >= 0 ? 45 : -45);
      const spd = cfg.speed;

      for (const d of this.drops) {
        const targetVx = wind * (0.65 + d.z * 0.55);
        d.vx = damp(d.vx, targetVx, 3.0, dt);

        /* Subtle aerodynamic deflection near cursor */
        if (cfg.cursorInteract && cfg.cursorStrength > 0.01) {
          const dx = d.x - env.ptr.x;
          const dy = d.y - env.ptr.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 130 && dist > 1) {
            const push = (1 - dist / 130) * 190 * cfg.cursorStrength * dt;
            d.vx += (dx / dist) * push;
          }
        }

        d.x += d.vx * spd * dt;
        d.y += d.speed * spd * dt;

        if (d.y > h) {
          if (d.z > 0.62 && Math.random() < (this.heavy ? 0.42 : 0.24) && this.splashes.length < 48) {
            this.splashes.push({
              x: d.x,
              y: h - rand(1, 14),
              r: rand(2, 5),
              maxR: rand(12, 26) * cfg.size,
              life: rand(0.28, 0.5),
              age: 0,
            });
          }
          Object.assign(d, this._spawn(w, h, false));
        }
        if (d.x < -160) d.x = w + 120;
        else if (d.x > w + 160) d.x = -120;
      }

      for (let i = this.splashes.length - 1; i >= 0; i--) {
        const s = this.splashes[i];
        s.age += dt;
        if (s.age >= s.life) this.splashes.splice(i, 1);
      }
    }
    draw(g, env) {
      const sz = env.cfg.size;
      const isLight = env.isLight;
      const flashBoost = env.flashGlow * 0.45;
      const rgb = isLight ? '78,102,130' : '198,220,248';
      g.lineCap = 'round';

      for (const d of this.drops) {
        const x = d.x + env.par.x * (4 + d.z * 16);
        const y = d.y;
        const dx = (d.vx / d.speed) * d.len * sz;
        const dy = d.len * sz;
        const glow = env.cursorGlowAt(x, y, 220) * 0.25;
        const a = clamp(d.alpha + glow + flashBoost * d.z, 0.05, 0.92);

        const grad = g.createLinearGradient(x - dx, y - dy, x, y);
        grad.addColorStop(0, `rgba(${rgb},0)`);
        grad.addColorStop(0.65, `rgba(${rgb},${a * 0.55})`);
        grad.addColorStop(1, `rgba(${isLight ? '45,65,92' : '240,249,255'},${a})`);
        g.strokeStyle = grad;
        g.lineWidth = d.width * sz;
        g.beginPath();
        g.moveTo(x - dx, y - dy);
        g.lineTo(x, y);
        g.stroke();
      }

      /* Surface splash rings near bottom */
      for (const s of this.splashes) {
        const k = s.age / s.life;
        const rr = s.r + (s.maxR - s.r) * k;
        g.strokeStyle = `rgba(${rgb},${(1 - k) * 0.34})`;
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(s.x, s.y, rr, rr * 0.28, 0, 0, Math.PI * 2);
        g.stroke();
      }

      /* Subtle rolling spray mist along the bottom in heavy rain */
      if (this.heavy) {
        const mistGrad = g.createLinearGradient(0, env.h - 140, 0, env.h);
        mistGrad.addColorStop(0, `rgba(${rgb},0)`);
        mistGrad.addColorStop(1, `rgba(${rgb},${0.065 + flashBoost * 0.08})`);
        g.fillStyle = mistGrad;
        g.fillRect(0, env.h - 140, env.w, 140);
      }
    }
  }

  /* ── 5. Realistic Liquid Water Droplets on Glass (Hero Physics!) ── */
  class WaterDropletsModule {
    constructor() {
      this.beads = [];     /* tiny static condensation beads */
      this.sliders = [];   /* larger sliding drops with trails & surface tension */
      this.trails = [];    /* glistening residual micro-drops behind sliders */
      this.dripTimer = 0;
    }
    _makeBead(w, h) {
      return {
        x: rand(0, w),
        y: rand(0, h),
        r: rand(1.4, 3.6),
        vx: 0,
        vy: 0,
        alpha: rand(0.32, 0.72),
      };
    }
    _makeSlider(w, h, anyY = false) {
      const r = rand(4.5, 11.5);
      return {
        x: rand(24, w - 24),
        y: anyY ? rand(0, h) : rand(-30, h * 0.25),
        r,
        vx: 0,
        vy: rand(12, 48),
        targetVy: rand(45, 145),
        stickTimer: rand(0, 1.4),
        wobblePhase: rand(0, Math.PI * 2),
        wobbleAmp: 0,
        trailDist: 0,
      };
    }
    reset(env) {
      const beadCount = Math.round(clamp(120 * env.cfg.intensity * env.perfBudget, 30, 210));
      const slideCount = Math.round(clamp(22 * env.cfg.intensity * env.perfBudget, 6, 42));
      this.beads = Array.from({ length: beadCount }, () => this._makeBead(env.w, env.h));
      this.sliders = Array.from({ length: slideCount }, () => this._makeSlider(env.w, env.h, true));
      this.trails = [];
    }
    _drawLiquidDrop(g, x, y, r, aspectY, env, alpha = 1) {
      if (r < 0.8) return;
      const rx = r * (2 - clamp(aspectY, 0.86, 1.24));
      const ry = r * clamp(aspectY, 0.88, 1.32);
      const isLight = env.isLight;

      g.save();
      g.translate(x, y);
      g.globalAlpha = clamp(alpha, 0.1, 1);

      /* 1. Soft contact drop shadow below meniscus */
      const sh = g.createRadialGradient(0, ry * 0.34, rx * 0.15, 0, ry * 0.34, ry * 1.25);
      sh.addColorStop(0, isLight ? 'rgba(18,28,42,0.34)' : 'rgba(0,0,0,0.52)');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = sh;
      g.beginPath();
      g.ellipse(0, ry * 0.28, rx * 1.12, ry * 1.05, 0, 0, Math.PI * 2);
      g.fill();

      /* 2. Translucent liquid body (teardrop silhouette when sliding) */
      g.beginPath();
      if (aspectY > 1.04) {
        g.moveTo(0, -ry * 1.18);
        g.bezierCurveTo(rx * 0.82, -ry * 0.55, rx * 1.08, ry * 0.35, 0, ry);
        g.bezierCurveTo(-rx * 1.08, ry * 0.35, -rx * 0.82, -ry * 0.55, 0, -ry * 1.18);
      } else {
        g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      }

      /* Surface-tension refraction gradient (dark upper edge, luminous caustic lower lens!) */
      const body = g.createRadialGradient(-rx * 0.12, -ry * 0.35, r * 0.08, 0, ry * 0.22, Math.max(rx, ry) * 1.05);
      body.addColorStop(0, isLight ? 'rgba(20,30,45,0.22)' : 'rgba(10,16,24,0.36)');
      body.addColorStop(0.55, isLight ? 'rgba(120,145,175,0.12)' : 'rgba(165,200,235,0.14)');
      body.addColorStop(0.86, isLight ? 'rgba(255,255,255,0.48)' : 'rgba(220,240,255,0.38)');
      body.addColorStop(1, isLight ? 'rgba(28,42,60,0.42)' : 'rgba(255,255,255,0.22)');
      g.fillStyle = body;
      g.fill();

      /* 3. Crisp rim highlight mimicking glass surface tension */
      g.lineWidth = Math.max(0.6, r * 0.09);
      g.strokeStyle = isLight ? 'rgba(255,255,255,0.55)' : 'rgba(215,235,255,0.28)';
      g.stroke();

      /* 4. Focused caustic crescent near bottom */
      const caust = g.createRadialGradient(rx * 0.14, ry * 0.44, 0, rx * 0.1, ry * 0.44, r * 0.62);
      caust.addColorStop(0, 'rgba(255,255,255,0.55)');
      caust.addColorStop(0.55, 'rgba(200,230,255,0.18)');
      caust.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = caust;
      g.beginPath();
      g.ellipse(rx * 0.1, ry * 0.44, rx * 0.52, ry * 0.28, -0.2, 0, Math.PI * 2);
      g.fill();

      /* 5. Sharp specular top-left window highlight */
      g.fillStyle = 'rgba(255,255,255,0.88)';
      g.beginPath();
      g.ellipse(-rx * 0.34, -ry * 0.32, Math.max(0.7, rx * 0.2), Math.max(0.5, ry * 0.12), -0.6, 0, Math.PI * 2);
      g.fill();

      g.restore();
    }
    update(dt, env) {
      const { w, h, cfg, t } = env;
      const sz = cfg.size;
      const spd = cfg.speed;

      const targetBeads = Math.round(clamp(120 * cfg.intensity * env.perfBudget, 30, 210));
      const targetSliders = Math.round(clamp(22 * cfg.intensity * env.perfBudget, 6, 42));
      while (this.beads.length < targetBeads) this.beads.push(this._makeBead(w, h));
      if (this.beads.length > targetBeads) this.beads.length = targetBeads;
      while (this.sliders.length < targetSliders) this.sliders.push(this._makeSlider(w, h, false));

      /* Subtle cursor wiping / displacement on beads */
      for (const b of this.beads) {
        if (cfg.cursorInteract && cfg.cursorStrength > 0.01) {
          const dx = b.x - env.ptr.x;
          const dy = b.y - env.ptr.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 62 && dist > 0.5) {
            const f = (1 - dist / 62) * 140 * cfg.cursorStrength * dt;
            b.vx += (dx / dist) * f;
            b.vy += (dy / dist) * f;
          }
        }
        applyRipples(b, env, 320, dt);
        b.vx = damp(b.vx, 0, 5, dt);
        b.vy = damp(b.vy, 0, 5, dt);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }

      /* Sliding drops with stick-slip physics, trail shedding & merging */
      for (let i = 0; i < this.sliders.length; i++) {
        const d = this.sliders[i];
        d.wobblePhase += dt * 7;
        d.wobbleAmp = damp(d.wobbleAmp, 0, 4, dt);

        if (d.stickTimer > 0) {
          d.stickTimer -= dt * spd;
          d.vy = damp(d.vy, 4, 6, dt);
        } else {
          const massBoost = clamp(d.r / 7, 0.7, 2.2);
          d.vy = damp(d.vy, d.targetVy * massBoost * spd, 2.2, dt);
          /* Occasional stick-slip pause for natural glass friction */
          if (Math.random() < 0.008 && d.r < 11) {
            d.stickTimer = rand(0.18, 0.9);
            d.targetVy = rand(50, 165);
          }
        }

        /* Wind & meandering horizontal micro-slip */
        const driftX = (Math.sin(t * 2.1 + d.wobblePhase * 0.25) * 14 + cfg.wind * cfg.windDir * 22) * spd;
        d.vx = damp(d.vx, driftX, 2.5, dt);

        /* Cursor displacement */
        if (cfg.cursorInteract && cfg.cursorStrength > 0.01) {
          const dx = d.x - env.ptr.x;
          const dy = d.y - env.ptr.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 110 && dist > 1) {
            const f = (1 - dist / 110) * 260 * cfg.cursorStrength * dt;
            d.vx += (dx / dist) * f;
            d.vy += (dy / dist) * f * 0.35;
            d.wobbleAmp = clamp(d.wobbleAmp + (1 - dist / 110) * 0.12, 0, 0.22);
          }
        }
        applyRipples(d, env, 420, dt);

        const prevY = d.y;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.trailDist += Math.abs(d.y - prevY);

        /* Leave glistening micro-bead trail behind moving drops */
        if (d.trailDist > rand(7, 13)) {
          d.trailDist = 0;
          if (this.trails.length < 220) {
            this.trails.push({
              x: d.x + rand(-1.5, 1.5),
              y: d.y - d.r * sz * 0.85,
              r: rand(0.9, clamp(d.r * 0.28, 1.2, 2.6)),
              life: rand(6, 13),
              age: 0,
            });
          }
        }

        /* Merge with stationary beads along its path (conserving area!) */
        for (let j = this.beads.length - 1; j >= 0; j--) {
          const b = this.beads[j];
          const reach = (d.r + b.r) * sz * 0.85;
          if (Math.abs(d.x - b.x) < reach && Math.abs(d.y - b.y) < reach) {
            d.r = Math.min(18, Math.sqrt(d.r * d.r + b.r * b.r * 0.65));
            d.vy += 12;
            d.wobbleAmp = 0.22;
            this.beads[j] = this._makeBead(w, h);
          }
        }

        /* Merge with other nearby sliders */
        for (let j = i + 1; j < this.sliders.length; j++) {
          const o = this.sliders[j];
          const dist = Math.hypot(d.x - o.x, d.y - o.y);
          if (dist < (d.r + o.r) * sz * 0.8) {
            d.r = Math.min(19, Math.sqrt(d.r * d.r + o.r * o.r * 0.8));
            d.x = (d.x + o.x) * 0.5;
            d.y = Math.max(d.y, o.y);
            d.vy = Math.max(d.vy, o.vy) + 18;
            d.stickTimer = 0;
            d.wobbleAmp = 0.25;
            this.sliders.splice(j, 1);
            j--;
          }
        }

        if (d.y > h + 40) {
          this.sliders[i] = this._makeSlider(w, h, false);
        }
        if (d.x < -30) d.x = w + 20;
        else if (d.x > w + 30) d.x = -20;
      }

      /* Fade glistening wet trails gently */
      for (let i = this.trails.length - 1; i >= 0; i--) {
        const tr = this.trails[i];
        tr.age += dt;
        if (tr.age >= tr.life) this.trails.splice(i, 1);
      }

      /* Occasional gentle glass drip sound */
      if (cfg.sound && cfg.primary === 'droplets') {
        this.dripTimer -= dt;
        if (this.dripTimer <= 0) {
          WeatherAudio.playDropPlink();
          this.dripTimer = rand(1.4, 3.8);
        }
      }
    }
    draw(g, env) {
      const sz = env.cfg.size;

      /* Tiny condensation beads */
      for (const b of this.beads) {
        this._drawLiquidDrop(g, b.x, b.y, b.r * sz, 1.0, env, b.alpha);
      }

      /* Tapered residual wet trail drops */
      for (const tr of this.trails) {
        const fade = 1 - tr.age / tr.life;
        this._drawLiquidDrop(g, tr.x, tr.y, tr.r * sz, 1.08, env, fade * 0.65);
      }

      /* Large sliding teardrops with dynamic surface tension wobble */
      for (const d of this.sliders) {
        const wob = Math.sin(d.wobblePhase) * d.wobbleAmp;
        const speedStretch = clamp(d.vy / 150, 0, 0.22);
        this._drawLiquidDrop(g, d.x, d.y, d.r * sz, 1.06 + speedStretch + wob, env, 0.94);
      }

      /* Liquid surface-tension ripple rings on click/tap */
      for (const rip of env.ripples) {
        const age = env.t - rip.t;
        if (age < 0 || age > rip.life) continue;
        const k = age / rip.life;
        const r = k * rip.maxR;
        g.strokeStyle = env.isLight
          ? `rgba(255,255,255,${(1 - k) * 0.5})`
          : `rgba(210,235,255,${(1 - k) * 0.34})`;
        g.lineWidth = 2 * (1 - k * 0.6);
        g.beginPath();
        g.arc(rip.x, rip.y, r, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }

  /* ── 6 & 7. Lightning (Standalone or inside Thunderstorm) ── */
  class LightningModule {
    constructor() {
      this.timer = rand(2.5, 6);
      this.bolts = [];
    }
    _generateBolt(w, h) {
      const x0 = rand(w * 0.14, w * 0.86);
      const segments = [];
      const recurse = (ax, ay, bx, by, disp, depth) => {
        if (depth <= 0) {
          segments.push([ax, ay, bx, by, depth]);
          return;
        }
        const mx = (ax + bx) * 0.5 + rand(-disp, disp);
        const my = (ay + by) * 0.5 + rand(-disp * 0.35, disp * 0.35);
        recurse(ax, ay, mx, my, disp * 0.52, depth - 1);
        recurse(mx, my, bx, by, disp * 0.52, depth - 1);
        if (depth >= 2 && Math.random() < 0.42) {
          recurse(mx, my, mx + rand(-140, 140), my + rand(60, 170), disp * 0.38, depth - 2);
        }
      };
      recurse(x0, 0, x0 + rand(-180, 180), h * rand(0.45, 0.78), 85, 5);
      return { segments, life: 0.34, age: 0, flashX: x0 / w };
    }
    reset(env) {
      this.bolts = [];
      this.timer = rand(1.4, 4.2) / Math.max(0.25, env.cfg.lightningFreq);
    }
    update(dt, env) {
      this.timer -= dt;
      if (this.timer <= 0) {
        const bolt = this._generateBolt(env.w, env.h);
        this.bolts.push(bolt);
        env.triggerFlash(env.cfg.flashStrength * rand(0.75, 1.0));
        if (env.cfg.sound) {
          setTimeout(() => WeatherAudio.playThunder(env.cfg.intensity), rand(180, 950));
        }
        const baseWait = rand(3.5, 10.5);
        this.timer = baseWait / Math.max(0.2, env.cfg.lightningFreq);
      }

      for (let i = this.bolts.length - 1; i >= 0; i--) {
        const b = this.bolts[i];
        b.age += dt;
        if (b.age >= b.life) this.bolts.splice(i, 1);
      }
    }
    draw(g, env) {
      for (const b of this.bolts) {
        const k = 1 - b.age / b.life;
        /* Subtle cloud sheet glow around strike origin */
        const cg = g.createRadialGradient(b.flashX * env.w, env.h * 0.12, 0, b.flashX * env.w, env.h * 0.18, env.w * 0.55);
        cg.addColorStop(0, `rgba(210,228,255,${k * 0.24 * env.cfg.flashStrength})`);
        cg.addColorStop(1, 'rgba(210,228,255,0)');
        g.fillStyle = cg;
        g.fillRect(0, 0, env.w, env.h);

        /* Soft blue-white bolt glow + crisp core */
        g.save();
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.strokeStyle = `rgba(170,210,255,${k * 0.52})`;
        g.lineWidth = 6 * env.cfg.size;
        g.beginPath();
        for (const [ax, ay, bx, by] of b.segments) {
          g.moveTo(ax, ay);
          g.lineTo(bx, by);
        }
        g.stroke();

        g.strokeStyle = `rgba(255,255,255,${k * 0.92})`;
        g.lineWidth = 1.9 * env.cfg.size;
        g.stroke();
        g.restore();
      }
    }
  }

  /* ── 8 & 9. Fog / Mist (Pre-rendered Multi-Depth Cloud Layers) ── */
  class FogModule {
    constructor(isMist = false) {
      this.isMist = isMist;
      this.layers = [];
      this.spriteDark = createCloudSprite(256, '196,210,232');
      this.spriteLight = createCloudSprite(256, '255,252,246');
    }
    reset(env) {
      const count = this.isMist ? 11 : 14;
      this.layers = Array.from({ length: count }, (_, i) => {
        const z = i / count;
        return {
          x: rand(-200, env.w + 200),
          y: this.isMist ? env.h * rand(0.56, 0.98) : env.h * rand(0.08, 0.96),
          z,
          scale: this.isMist ? rand(1.9, 3.8) : rand(2.4, 4.8),
          vx: rand(12, 34) * (0.4 + z * 0.8),
          vy: rand(-4, 4),
          alpha: this.isMist ? rand(0.14, 0.34) : rand(0.18, 0.42),
          phase: rand(0, Math.PI * 2),
        };
      });
    }
    update(dt, env) {
      const wind = (env.cfg.windDir === 0 ? 0.5 : env.cfg.windDir) * (0.55 + env.cfg.wind * 1.15);
      const spd = env.cfg.speed;
      for (const l of this.layers) {
        const targetX = l.vx * wind;
        l.x += targetX * spd * dt;
        l.y += Math.sin(env.t * 0.25 + l.phase) * 5 * dt;

        const pad = 256 * l.scale * 0.55;
        if (l.x > env.w + pad) l.x = -pad;
        else if (l.x < -pad) l.x = env.w + pad;
      }
    }
    draw(g, env) {
      const sprite = env.isLight ? this.spriteLight : this.spriteDark;
      const density = clamp(env.cfg.intensity, 0.15, 1.5);
      const sz = clamp(env.cfg.size, 0.6, 1.6);

      for (const l of this.layers) {
        const size = 256 * l.scale * sz;
        let x = l.x + env.par.x * (18 + l.z * 48);
        let y = l.y + env.par.y * (10 + l.z * 26);

        /* Soft cursor parting */
        if (env.cfg.cursorInteract && env.cfg.cursorStrength > 0.01) {
          const dx = x - env.ptr.x;
          const dy = y - env.ptr.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 280 && dist > 1) {
            const push = (1 - dist / 280) * 52 * env.cfg.cursorStrength;
            x += (dx / dist) * push;
            y += (dy / dist) * push * 0.5;
          }
        }

        const glow = env.cursorGlowAt(x, y, 360) * 0.12;
        g.globalAlpha = clamp(l.alpha * density + glow, 0.04, 0.68);
        g.drawImage(sprite, x - size * 0.5, y - size * 0.4, size, size * 0.72);
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 10. Wind (Silky Streamlines + Debris Flecks) ── */
  class WindModule {
    constructor() {
      this.ribbons = [];
      this.specks = [];
    }
    _spawnRibbon(w, h, anyX = false) {
      return {
        x: anyX ? rand(0, w) : -rand(160, 380),
        y: rand(h * 0.08, h * 0.92),
        len: rand(120, 290),
        speed: rand(260, 520),
        amp: rand(10, 34),
        freq: rand(0.008, 0.018),
        phase: rand(0, Math.PI * 2),
        alpha: rand(0.07, 0.2),
        width: rand(0.9, 2.1),
      };
    }
    reset(env) {
      const n = Math.round(clamp(22 * env.cfg.intensity * env.perfBudget, 6, 36));
      this.ribbons = Array.from({ length: n }, () => this._spawnRibbon(env.w, env.h, true));
      this.specks = Array.from({ length: Math.round(n * 2.2) }, () => ({
        x: rand(0, env.w),
        y: rand(0, env.h),
        vx: rand(160, 340),
        vy: rand(-20, 20),
        r: rand(0.8, 2.1),
        alpha: rand(0.18, 0.55),
      }));
    }
    update(dt, env) {
      const dir = env.cfg.windDir === 0 ? 1 : env.cfg.windDir;
      const mul = (0.75 + env.cfg.wind * 1.1) * env.cfg.speed;
      for (const r of this.ribbons) {
        r.x += dir * r.speed * mul * dt;
        r.phase += dt * 1.4;
        if (dir > 0 && r.x - r.len > env.w + 80) Object.assign(r, this._spawnRibbon(env.w, env.h, false));
        if (dir < 0 && r.x + r.len < -80) {
          Object.assign(r, this._spawnRibbon(env.w, env.h, false));
          r.x = env.w + rand(120, 340);
        }
      }
      for (const s of this.specks) {
        applyCursorField(s, env, { radius: 150, mode: 'swirl', force: 260, dt });
        s.x += dir * s.vx * mul * dt;
        s.y += (s.vy + Math.sin(env.t * 2 + s.x * 0.01) * 18) * dt;
        if (s.x > env.w + 20) s.x = -16;
        if (s.x < -20) s.x = env.w + 16;
        if (s.y < -20) s.y = env.h + 16;
        if (s.y > env.h + 20) s.y = -16;
      }
    }
    draw(g, env) {
      const rgb = env.isLight ? '80,95,112' : '220,235,250';
      g.lineCap = 'round';
      for (const r of this.ribbons) {
        const pts = 12;
        const grad = g.createLinearGradient(r.x - r.len, r.y, r.x, r.y);
        grad.addColorStop(0, `rgba(${rgb},0)`);
        grad.addColorStop(0.5, `rgba(${rgb},${r.alpha * clamp(env.cfg.intensity, 0.25, 1.4)})`);
        grad.addColorStop(1, `rgba(${rgb},0)`);
        g.strokeStyle = grad;
        g.lineWidth = r.width * env.cfg.size;
        g.beginPath();
        for (let i = 0; i <= pts; i++) {
          const k = i / pts;
          const px = r.x - r.len * (1 - k);
          let py = r.y + Math.sin(px * r.freq + r.phase) * r.amp;
          /* Fluid bend around cursor obstacle */
          if (env.cfg.cursorInteract && env.cfg.cursorStrength > 0.01) {
            const dx = px - env.ptr.x;
            const dy = py - env.ptr.y;
            const d = Math.hypot(dx, dy);
            if (d < 160 && d > 1) {
              py += (dy / d) * (1 - d / 160) * 44 * env.cfg.cursorStrength;
            }
          }
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.stroke();
      }
      g.fillStyle = `rgba(${rgb},1)`;
      for (const s of this.specks) {
        g.globalAlpha = s.alpha * clamp(env.cfg.intensity, 0.3, 1.2);
        g.beginPath();
        g.arc(s.x, s.y, s.r * env.cfg.size, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 11 & 12. Falling Leaves / Cherry Blossom (3D Tumbling Organic Petals) ── */
  class FoliageModule {
    constructor(mode = 'leaves') {
      this.mode = mode; /* 'leaves' | 'sakura' */
      this.items = [];
    }
    _palette() {
      if (this.mode === 'sakura') {
        return ['#ffdce8', '#ffc4d6', '#ffadc8', '#fff0f5', '#f6b6cb'];
      }
      return ['#c85a2e', '#d97a30', '#a93f22', '#e0a043', '#8b321d', '#bd6828'];
    }
    _spawn(w, h, anyY = false) {
      const z = Math.random();
      const colors = this._palette();
      return {
        x: rand(-60, w + 60),
        y: anyY ? rand(-20, h + 20) : rand(-60, -14),
        z,
        size: this.mode === 'sakura' ? rand(6, 13) * (0.65 + z * 0.6) : rand(10, 22) * (0.6 + z * 0.7),
        vy: (this.mode === 'sakura' ? 28 : 42) + z * (this.mode === 'sakura' ? 48 : 66),
        vx: 0,
        rot: rand(0, Math.PI * 2),
        rotSpd: rand(-1.8, 1.8),
        tilt: rand(0, Math.PI * 2),
        tiltSpd: rand(1.4, 3.6),
        swayPhase: rand(0, Math.PI * 2),
        swayFreq: rand(0.8, 1.8),
        color: colors[Math.floor(Math.random() * colors.length)],
        alpha: 0.45 + z * 0.48,
      };
    }
    reset(env) {
      const base = this.mode === 'sakura' ? 58 : 34;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 10, 110));
      this.items = Array.from({ length: target }, () => this._spawn(env.w, env.h, true));
    }
    update(dt, env) {
      const base = this.mode === 'sakura' ? 58 : 34;
      const target = Math.round(clamp(base * env.cfg.intensity * env.perfBudget, 10, 110));
      while (this.items.length < target) this.items.push(this._spawn(env.w, env.h, false));
      if (this.items.length > target) this.items.length = target;

      const wind = windVector(env.cfg, env.t, 1.15);
      const spd = env.cfg.speed;

      for (const p of this.items) {
        const flutter = Math.sin(env.t * p.swayFreq + p.swayPhase) * (this.mode === 'sakura' ? 44 : 52);
        p.vx = damp(p.vx, wind * (0.4 + p.z * 0.65) + flutter, 1.6, dt);

        applyCursorField(p, env, { radius: 185, mode: 'swirl', force: 480, dt });
        applyRipples(p, env, 620, dt);

        p.x += p.vx * spd * dt;
        p.y += (p.vy + Math.sin(p.tilt) * 14) * spd * dt;
        p.rot += p.rotSpd * spd * dt;
        p.tilt += p.tiltSpd * spd * dt;

        if (p.y > env.h + 40) Object.assign(p, this._spawn(env.w, env.h, false));
        if (p.x < -80) p.x = env.w + 60;
        else if (p.x > env.w + 80) p.x = -60;
      }
    }
    draw(g, env) {
      const szMul = env.cfg.size;
      for (const p of this.items) {
        const x = p.x + env.par.x * (10 + p.z * 28);
        const y = p.y + env.par.y * (6 + p.z * 16);
        const s = p.size * szMul;
        const flip = Math.cos(p.tilt);

        g.save();
        g.translate(x, y);
        g.rotate(p.rot);
        g.scale(1, Math.max(0.18, Math.abs(flip)));
        g.globalAlpha = p.alpha * (flip < 0 ? 0.78 : 1);
        g.fillStyle = p.color;

        if (this.mode === 'sakura') {
          /* Delicate notched sakura petal */
          g.beginPath();
          g.moveTo(0, s * 0.6);
          g.bezierCurveTo(-s * 0.65, s * 0.2, -s * 0.52, -s * 0.55, -s * 0.14, -s * 0.6);
          g.lineTo(0, -s * 0.36);
          g.lineTo(s * 0.14, -s * 0.6);
          g.bezierCurveTo(s * 0.52, -s * 0.55, s * 0.65, s * 0.2, 0, s * 0.6);
          g.fill();
        } else {
          /* Tapered autumn leaf silhouette with center midrib vein */
          g.beginPath();
          g.moveTo(0, -s * 0.85);
          g.bezierCurveTo(s * 0.62, -s * 0.4, s * 0.56, s * 0.45, 0, s * 0.85);
          g.bezierCurveTo(-s * 0.56, s * 0.45, -s * 0.62, -s * 0.4, 0, -s * 0.85);
          g.fill();
          g.strokeStyle = 'rgba(0,0,0,0.22)';
          g.lineWidth = Math.max(0.7, s * 0.05);
          g.beginPath();
          g.moveTo(0, -s * 0.65);
          g.lineTo(0, s * 0.98);
          g.stroke();
        }
        g.restore();
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 13. Fireflies (Organic Wandering & Bioluminescent Pulse) ── */
  class FirefliesModule {
    constructor() {
      this.bugs = [];
    }
    _spawn(w, h) {
      const z = Math.random();
      const warm = Math.random() > 0.35;
      return {
        x: rand(0, w),
        y: rand(h * 0.15, h * 0.95),
        z,
        vx: rand(-18, 18),
        vy: rand(-18, 18),
        angle: rand(0, Math.PI * 2),
        turnRate: rand(-1.2, 1.2),
        r: rand(2.2, 4.4) * (0.65 + z * 0.6),
        pulsePhase: rand(0, Math.PI * 2),
        pulseFreq: rand(0.9, 2.5),
        rgb: warm ? '255,214,102' : '190,245,120',
      };
    }
    reset(env) {
      const target = Math.round(clamp(38 * env.cfg.intensity * env.perfBudget, 10, 75));
      this.bugs = Array.from({ length: target }, () => this._spawn(env.w, env.h));
    }
    update(dt, env) {
      const target = Math.round(clamp(38 * env.cfg.intensity * env.perfBudget, 10, 75));
      while (this.bugs.length < target) this.bugs.push(this._spawn(env.w, env.h));
      if (this.bugs.length > target) this.bugs.length = target;

      const spd = env.cfg.speed;
      for (const b of this.bugs) {
        /* Organic wandering steering */
        b.turnRate += rand(-2.4, 2.4) * dt;
        b.turnRate = clamp(b.turnRate, -2.0, 2.0);
        b.angle += b.turnRate * dt;
        const cruise = (22 + b.z * 26) * spd;
        b.vx = damp(b.vx, Math.cos(b.angle) * cruise, 1.8, dt);
        b.vy = damp(b.vy, Math.sin(b.angle) * cruise, 1.8, dt);

        /* Curious gentle orbit at outer radius, shy dart if cursor rushes close! */
        if (env.cfg.cursorInteract && env.cfg.cursorStrength > 0.01) {
          const dist = Math.hypot(b.x - env.ptr.x, b.y - env.ptr.y);
          if (dist < 75) {
            applyCursorField(b, env, { radius: 80, mode: 'repel', force: 420, dt });
          } else if (dist < 260) {
            applyCursorField(b, env, { radius: 260, mode: 'orbit', force: 165, dt });
          }
        }
        applyRipples(b, env, 380, dt);

        b.x += b.vx * dt;
        b.y += b.vy * dt;

        if (b.x < -30) b.x = env.w + 25;
        if (b.x > env.w + 30) b.x = -25;
        if (b.y < -30) b.y = env.h + 25;
        if (b.y > env.h + 30) b.y = -25;
      }
    }
    draw(g, env) {
      const sz = env.cfg.size;
      g.save();
      g.globalCompositeOperation = env.isLight ? 'source-over' : 'lighter';
      for (const b of this.bugs) {
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(env.t * b.pulseFreq + b.pulsePhase), 1.8);
        const r = b.r * sz * (0.75 + pulse * 0.45);
        const haloR = r * (4.8 + pulse * 3.5);
        const x = b.x + env.par.x * (8 + b.z * 22);
        const y = b.y + env.par.y * (6 + b.z * 16);
        const a = 0.22 + pulse * 0.72;

        const grad = g.createRadialGradient(x, y, 0, x, y, haloR);
        grad.addColorStop(0, `rgba(255,252,220,${a})`);
        grad.addColorStop(0.22, `rgba(${b.rgb},${a * 0.78})`);
        grad.addColorStop(0.55, `rgba(${b.rgb},${a * 0.18})`);
        grad.addColorStop(1, `rgba(${b.rgb},0)`);
        g.fillStyle = grad;
        g.beginPath();
        g.arc(x, y, haloR, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
  }

  /* ── 14. Floating Particles (Cursor Orbit + Subtle Filaments) ── */
  class FloatingParticlesModule {
    constructor() {
      this.pts = [];
    }
    _spawn(w, h) {
      const z = Math.random();
      return {
        x: rand(0, w),
        y: rand(0, h),
        z,
        vx: rand(-14, 14),
        vy: rand(-14, 14),
        r: (1.2 + z * 2.8),
        twinkle: rand(0, Math.PI * 2),
        alpha: 0.24 + z * 0.52,
      };
    }
    reset(env) {
      const target = Math.round(clamp(76 * env.cfg.intensity * env.perfBudget, 20, 125));
      this.pts = Array.from({ length: target }, () => this._spawn(env.w, env.h));
    }
    update(dt, env) {
      const target = Math.round(clamp(76 * env.cfg.intensity * env.perfBudget, 20, 125));
      while (this.pts.length < target) this.pts.push(this._spawn(env.w, env.h));
      if (this.pts.length > target) this.pts.length = target;

      const spd = env.cfg.speed;
      for (const p of this.pts) {
        const driftX = Math.sin(env.t * 0.32 + p.twinkle) * 14 * spd;
        const driftY = Math.cos(env.t * 0.27 + p.twinkle) * 12 * spd - 4 * spd;
        p.vx = damp(p.vx, driftX, 1.1, dt);
        p.vy = damp(p.vy, driftY, 1.1, dt);

        applyCursorField(p, env, { radius: 260, mode: 'orbit', force: 190, dt });
        applyRipples(p, env, 480, dt);

        p.x += p.vx * dt;
        p.y += p.vy * dt;

        if (p.x < -20) p.x = env.w + 18;
        if (p.x > env.w + 20) p.x = -18;
        if (p.y < -20) p.y = env.h + 18;
        if (p.y > env.h + 20) p.y = -18;
      }
    }
    draw(g, env) {
      const sz = env.cfg.size;
      const rgb = env.isLight ? '82,94,114' : '212,226,255';
      const maxLink = 108;

      /* Subtle luminous filaments between close particles near cursor */
      g.lineWidth = 0.7;
      for (let i = 0; i < this.pts.length; i++) {
        const a = this.pts[i];
        const glowA = env.cursorGlowAt(a.x, a.y, 290);
        if (glowA < 0.08) continue;
        for (let j = i + 1; j < this.pts.length; j++) {
          const b = this.pts[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < maxLink) {
            const k = (1 - dist / maxLink) * glowA * 0.22;
            g.strokeStyle = `rgba(${rgb},${k})`;
            g.beginPath();
            g.moveTo(a.x, a.y);
            g.lineTo(b.x, b.y);
            g.stroke();
          }
        }
      }

      for (const p of this.pts) {
        const tw = 0.6 + 0.4 * Math.sin(env.t * 1.4 + p.twinkle);
        const near = env.cursorGlowAt(p.x, p.y, 250);
        const r = p.r * sz * (1 + near * 0.35);
        g.globalAlpha = clamp(p.alpha * tw + near * 0.35, 0.06, 0.96);
        g.fillStyle = `rgb(${rgb})`;
        g.beginPath();
        g.arc(p.x + env.par.x * (6 + p.z * 20), p.y + env.par.y * (4 + p.z * 14), r, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 15. Dust Particles + Diagonal Volumetric Light Beam (from reference app.js!) ── */
  class DustBeamModule {
    constructor() {
      this.motes = [];
    }
    _spawn(w, h) {
      const z = Math.random();
      return {
        x: rand(0, w),
        y: rand(0, h),
        z,
        vx: rand(5, 18) * (0.4 + z * 0.6),
        vy: rand(-8, 6),
        r: rand(0.9, 3.0) * (0.55 + z * 0.7),
        phase: rand(0, Math.PI * 2),
        twFreq: rand(1.1, 3.2),
      };
    }
    reset(env) {
      const target = Math.round(clamp(100 * env.cfg.intensity * env.perfBudget, 25, 175));
      this.motes = Array.from({ length: target }, () => this._spawn(env.w, env.h));
    }
    update(dt, env) {
      const target = Math.round(clamp(100 * env.cfg.intensity * env.perfBudget, 25, 175));
      while (this.motes.length < target) this.motes.push(this._spawn(env.w, env.h));
      if (this.motes.length > target) this.motes.length = target;

      const spd = env.cfg.speed;
      for (const m of this.motes) {
        const wobbleY = Math.cos(env.t * 0.4 + m.phase) * 8;
        m.vx = damp(m.vx, 10 + env.cfg.wind * env.cfg.windDir * 24, 1.4, dt);
        applyCursorField(m, env, { radius: 170, mode: 'swirl', force: 130, dt });
        applyRipples(m, env, 300, dt);
        m.x += m.vx * spd * dt;
        m.y += (m.vy + wobbleY) * spd * dt;
        if (m.x > env.w + 20) m.x = -16;
        if (m.x < -20) m.x = env.w + 16;
        if (m.y < -20) m.y = env.h + 16;
        if (m.y > env.h + 20) m.y = -16;
      }
    }
    draw(g, env) {
      const { w, h, t } = env;
      /* Soft diagonal light beam from upper-left matching reference shader */
      const rgb = env.isLight ? '255,244,220' : '212,226,255';
      g.save();
      const beamGrad = g.createLinearGradient(0, 0, w * 0.85, h * 0.92);
      const beamAlpha = (env.isLight ? 0.1 : 0.085) * clamp(env.cfg.intensity, 0.2, 1.3);
      beamGrad.addColorStop(0, `rgba(${rgb},${beamAlpha})`);
      beamGrad.addColorStop(0.55, `rgba(${rgb},${beamAlpha * 0.35})`);
      beamGrad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = beamGrad;
      g.beginPath();
      g.moveTo(-w * 0.08, 0);
      g.lineTo(w * 0.32, 0);
      g.lineTo(w * 0.95, h);
      g.lineTo(w * 0.22, h);
      g.closePath();
      g.fill();

      /* Dust motes illuminated inside the beam & near the cursor light! */
      for (const m of this.motes) {
        const x = m.x + env.par.x * (8 + m.z * 26);
        const y = m.y + env.par.y * (5 + m.z * 16);
        /* Distance to beam centerline */
        const beamDist = Math.abs((x / w - 0.12) * 0.85 - (y / h) * 0.56);
        const inBeam = clamp(1 - beamDist * 2.6, 0, 1);
        const nearPtr = env.cursorGlowAt(x, y, 270);
        const tw = 0.55 + 0.45 * Math.sin(t * m.twFreq + m.phase);
        const alpha = (inBeam * 0.62 + nearPtr * 0.52 + 0.08) * tw;
        const r = m.r * env.cfg.size;

        g.fillStyle = `rgba(${rgb},${clamp(alpha, 0.04, 0.88)})`;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
  }

  /* ── 16. Iridescent Bubbles (Buoyant Rise, Cursor Squash, Click Pop!) ── */
  class BubblesModule {
    constructor() {
      this.bubbles = [];
      this.pops = [];
    }
    _spawn(w, h, anyY = false) {
      const r = rand(10, 38);
      return {
        x: rand(0, w),
        y: anyY ? rand(0, h) : h + r + rand(10, 120),
        r,
        vy: rand(22, 62),
        vx: 0,
        swayPhase: rand(0, Math.PI * 2),
        swayFreq: rand(0.6, 1.4),
        hue: rand(170, 320),
        squash: 0,
        alpha: rand(0.32, 0.68),
      };
    }
    reset(env) {
      const target = Math.round(clamp(28 * env.cfg.intensity * env.perfBudget, 8, 52));
      this.bubbles = Array.from({ length: target }, () => this._spawn(env.w, env.h, true));
      this.pops = [];
    }
    onClick(x, y) {
      for (let i = this.bubbles.length - 1; i >= 0; i--) {
        const b = this.bubbles[i];
        if (Math.hypot(b.x - x, b.y - y) < b.r + 16) {
          this.pops.push({ x: b.x, y: b.y, r: b.r, hue: b.hue, age: 0, life: 0.34 });
          this.bubbles.splice(i, 1);
          break;
        }
      }
    }
    update(dt, env) {
      const target = Math.round(clamp(28 * env.cfg.intensity * env.perfBudget, 8, 52));
      while (this.bubbles.length < target) this.bubbles.push(this._spawn(env.w, env.h, false));
      const spd = env.cfg.speed;

      for (const b of this.bubbles) {
        const sway = Math.sin(env.t * b.swayFreq + b.swayPhase) * 24 + env.cfg.wind * env.cfg.windDir * 24;
        b.vx = damp(b.vx, sway, 2.0, dt);
        b.squash = damp(b.squash, 0, 5, dt);

        const push = applyCursorField(b, env, { radius: 150 + b.r, mode: 'repel', force: 320, dt });
        if (push > 0.05) b.squash = clamp(b.squash + push * 0.25, 0, 0.2);

        b.x += b.vx * spd * dt;
        b.y -= b.vy * spd * dt;
        b.hue = (b.hue + dt * 12) % 360;

        if (b.y < -b.r - 40) Object.assign(b, this._spawn(env.w, env.h, false));
        if (b.x < -60) b.x = env.w + 50;
        if (b.x > env.w + 60) b.x = -50;
      }

      for (let i = this.pops.length - 1; i >= 0; i--) {
        const p = this.pops[i];
        p.age += dt;
        if (p.age >= p.life) this.pops.splice(i, 1);
      }
    }
    draw(g, env) {
      const sz = env.cfg.size;
      for (const b of this.bubbles) {
        const r = b.r * sz;
        const wob = Math.sin(env.t * 4 + b.swayPhase) * 0.03 + b.squash;
        g.save();
        g.translate(b.x, b.y);
        g.scale(1 + wob, 1 - wob);
        g.globalAlpha = b.alpha;

        /* Thin-film iridescent rim body */
        const body = g.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
        body.addColorStop(0, 'rgba(255,255,255,0.03)');
        body.addColorStop(0.72, `hsla(${b.hue},75%,75%,0.05)`);
        body.addColorStop(0.92, `hsla(${(b.hue + 60) % 360},85%,80%,0.28)`);
        body.addColorStop(1, `hsla(${(b.hue + 140) % 360},90%,84%,0.48)`);
        g.fillStyle = body;
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.fill();

        g.strokeStyle = `hsla(${b.hue},80%,85%,0.38)`;
        g.lineWidth = 1.1;
        g.stroke();

        /* Crisp window reflection highlights */
        g.fillStyle = 'rgba(255,255,255,0.72)';
        g.beginPath();
        g.ellipse(-r * 0.34, -r * 0.34, r * 0.2, r * 0.1, -0.7, 0, Math.PI * 2);
        g.fill();

        g.fillStyle = 'rgba(255,255,255,0.34)';
        g.beginPath();
        g.arc(r * 0.3, r * 0.36, Math.max(1.2, r * 0.065), 0, Math.PI * 2);
        g.fill();
        g.restore();
      }

      /* Delicate pop burst droplets */
      for (const p of this.pops) {
        const k = p.age / p.life;
        const rr = p.r * sz * (1 + k * 0.55);
        g.globalAlpha = (1 - k) * 0.7;
        g.strokeStyle = `hsla(${p.hue},85%,85%,0.8)`;
        g.lineWidth = 1.2;
        g.setLineDash([3, 7]);
        g.beginPath();
        g.arc(p.x, p.y, rr, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
      }
      g.globalAlpha = 1;
    }
  }

  /* ── 17. Aurora / Northern Lights (Flowing Silk Curtains) ── */
  class AuroraModule {
    constructor() {
      this.curtains = [
        { hue: 158, amp: 58, freq: 0.0024, yFrac: 0.26, hFrac: 0.34, spd: 0.38, alpha: 0.24 },
        { hue: 178, amp: 46, freq: 0.0031, yFrac: 0.22, hFrac: 0.28, spd: -0.28, alpha: 0.2 },
        { hue: 266, amp: 64, freq: 0.002,  yFrac: 0.18, hFrac: 0.3,  spd: 0.22, alpha: 0.15 },
      ];
    }
    reset() {}
    update() {}
    draw(g, env) {
      const { w, h, t, cfg } = env;
      const density = clamp(cfg.intensity, 0.2, 1.5);
      const speed = cfg.speed;
      const px = env.par.x * 32;
      const py = env.par.y * 14;

      g.save();
      g.globalCompositeOperation = env.isLight ? 'source-over' : 'screen';
      const cols = Math.max(24, Math.floor(w / 28));
      const colW = w / cols + 1;

      for (const c of this.curtains) {
        const bandH = h * c.hFrac * clamp(cfg.size, 0.6, 1.5);
        for (let i = 0; i <= cols; i++) {
          const x = i * (w / cols);
          const wave = Math.sin(x * c.freq + t * c.spd * speed) * c.amp
                     + Math.sin(x * c.freq * 2.1 - t * c.spd * 0.6 * speed) * (c.amp * 0.42);
          const shimmer = 0.52 + 0.48 * Math.sin(i * 0.55 + t * 1.15 * speed);
          const yBot = h * c.yFrac + bandH + wave + py;
          const yTop = yBot - bandH * (0.7 + shimmer * 0.48);
          const a = c.alpha * density * shimmer * (0.85 + Math.sin(i / cols * Math.PI) * 0.35);

          const grad = g.createLinearGradient(x, yTop, x, yBot);
          grad.addColorStop(0, `hsla(${c.hue + 24},80%,62%,0)`);
          grad.addColorStop(0.6, `hsla(${c.hue},85%,56%,${a * 0.72})`);
          grad.addColorStop(0.88, `hsla(${c.hue - 10},92%,66%,${a})`);
          grad.addColorStop(1, `hsla(${c.hue},90%,70%,0)`);
          g.fillStyle = grad;
          g.fillRect(x + px * 0.35, yTop, colW + 2, yBot - yTop);
        }
      }
      g.restore();
    }
  }

  /* ─── Module Factory ─── */
  function createModule(id) {
    switch (id) {
      case 'snow':         return new SnowModule(false);
      case 'heavy-snow':   return new SnowModule(true);
      case 'rain':         return new RainModule(false);
      case 'heavy-rain':   return new RainModule(true);
      case 'droplets':     return new WaterDropletsModule();
      case 'lightning':    return new LightningModule();
      case 'thunderstorm': return [new RainModule(true), new LightningModule()];
      case 'fog':          return new FogModule(false);
      case 'mist':         return new FogModule(true);
      case 'wind':         return new WindModule();
      case 'leaves':       return new FoliageModule('leaves');
      case 'sakura':       return new FoliageModule('sakura');
      case 'fireflies':    return new FirefliesModule();
      case 'particles':    return new FloatingParticlesModule();
      case 'dust':         return new DustBeamModule();
      case 'bubbles':      return new BubblesModule();
      case 'aurora':       return new AuroraModule();
      case 'none':
      default:             return null;
    }
  }

  /* ═══════════════════════════════════════════════════════
     Reusable Canvas Atmosphere Engine (Main + Live Preview!)
     ═══════════════════════════════════════════════════════ */
  class AtmosphereRunner {
    constructor(canvas, getCfg, isPreview = false) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: true });
      this.getCfg = getCfg;
      this.isPreview = isPreview;
      this.modules = [];
      this.activeKey = '';
      this.rafId = null;
      this.lastTime = 0;
      this.t = 0;
      this.w = 1;
      this.h = 1;
      this.dpr = 1;
      this.perfBudget = isPreview ? 0.55 : 1.0;
      this.emaDt = 1 / 60;
      this.lastPerfAdjust = 0;

      /* Pointer & inertia state (exact reference wallpaper architecture!) */
      this.rawPtr = { x: 0.5, y: 0.5 };
      this.ptr = { x: 0, y: 0, vx: 0, vy: 0, lastX: 0, lastY: 0 };
      this.lastMoveT = -99;
      this.par = { x: 0, y: 0 };
      this.ripples = [];
      this.flashGlow = 0;

      this.resize();
    }

    resize() {
      const rect = this.isPreview
        ? this.canvas.getBoundingClientRect()
        : { width: window.innerWidth, height: window.innerHeight };
      this.w = Math.max(2, Math.round(rect.width || 320));
      this.h = Math.max(2, Math.round(rect.height || 180));
      this.dpr = Math.min(window.devicePixelRatio || 1, this.isPreview ? 1.5 : 2);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ptr.x = this.ptr.lastX = this.w * this.rawPtr.x;
      this.ptr.y = this.ptr.lastY = this.h * this.rawPtr.y;
      for (const m of this.modules) m.reset?.(this._makeEnv(0));
    }

    rebuildModules() {
      const cfg = this.getCfg();
      const ids = [];
      if (cfg.enabled && cfg.primary !== 'none') {
        ids.push(cfg.primary);
        for (const sec of cfg.secondaries) {
          if (sec === cfg.primary) continue;
          if (cfg.primary === 'thunderstorm' && (sec === 'lightning' || sec === 'heavy-rain')) continue;
          if (!ids.includes(sec)) ids.push(sec);
        }
      }
      const nextKey = ids.join('|');
      if (nextKey === this.activeKey) return;
      this.activeKey = nextKey;
      this.modules = [];
      const env = this._makeEnv(0);
      for (const id of ids) {
        const mod = createModule(id);
        if (!mod) continue;
        if (Array.isArray(mod)) mod.forEach((m) => { m.reset?.(env); this.modules.push(m); });
        else { mod.reset?.(env); this.modules.push(mod); }
      }
      if (!this.modules.length) {
        this.ctx.clearRect(0, 0, this.w, this.h);
        this.flashGlow = 0;
        if (!this.isPreview) updateFlashOverlay(0);
      }
    }

    onPointerMove(clientX, clientY) {
      if (this.isPreview) {
        const r = this.canvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        this.rawPtr.x = clamp((clientX - r.left) / r.width, 0, 1);
        this.rawPtr.y = clamp((clientY - r.top) / r.height, 0, 1);
      } else {
        this.rawPtr.x = clamp(clientX / Math.max(1, window.innerWidth), 0, 1);
        this.rawPtr.y = clamp(clientY / Math.max(1, window.innerHeight), 0, 1);
      }
      this.lastMoveT = this.t;
    }

    onPointerDown(clientX, clientY) {
      const cfg = this.getCfg();
      if (!cfg.enabled || !cfg.cursorInteract || !this.modules.length) return;
      let x = clientX, y = clientY;
      if (this.isPreview) {
        const r = this.canvas.getBoundingClientRect();
        x -= r.left; y -= r.top;
      }
      this.ripples.push({ x, y, t: this.t, life: 1.45, maxR: this.isPreview ? 150 : 340 });
      if (this.ripples.length > 4) this.ripples.shift();
      for (const m of this.modules) m.onClick?.(x, y);
    }

    _makeEnv(dt) {
      const cfg = this.getCfg();
      const isLight = document.documentElement.dataset.theme === 'light';
      return {
        w: this.w,
        h: this.h,
        t: this.t,
        dt,
        cfg,
        isLight,
        perfBudget: this.perfBudget,
        ptr: this.ptr,
        par: this.par,
        ripples: this.ripples,
        flashGlow: this.flashGlow,
        triggerFlash: (str) => {
          this.flashGlow = Math.max(this.flashGlow, clamp(str, 0.1, 1));
        },
        cursorGlowAt: (x, y, radius) => {
          if (!cfg.cursorInteract || !cfg.wpCursorLight) return 0;
          const d = Math.hypot(x - this.ptr.x, y - this.ptr.y);
          return d < radius ? Math.pow(1 - d / radius, 1.8) : 0;
        },
      };
    }

    start() {
      if (this._frameRegistered) return;
      this._frameRegistered = true;
      this.taskId = this.isPreview ? 'weather-preview' : 'weather-main';
      this.lastTime = 0;
      window.SplitFrame.add(this.taskId, (now) => this._tick(now), () => {
        if (document.hidden) return false;
        if (!this.isPreview) return true;
        const view = this.canvas && this.canvas.closest ? this.canvas.closest('.view') : null;
        return Boolean(view && view.classList.contains('is-active'));
      });
    }

    stop() {
      if (!this._frameRegistered) return;
      this._frameRegistered = false;
      window.SplitFrame.remove(this.taskId);
      this.lastTime = 0;
    }

    _tick(now) {
        const cfg = this.getCfg();

        /* Respect reduced motion unless user explicitly overrides */
        const sysReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const perfRoot = document.documentElement;
        if ((sysReduced && !cfg.reducedMotionOverride) || !cfg.enabled || !this.modules.length || perfRoot.dataset.perf === 'lite' || perfRoot.classList.contains('perf-lite')) {
          this.ctx.clearRect(0, 0, this.w, this.h);
          if (!this.isPreview) updateFlashOverlay(0);
          this.lastTime = now;
          return;
        }

        if (!this.lastTime || now - this.lastTime > 250) this.lastTime = now;
        const dt = Math.min((now - this.lastTime) / 1000, 0.05);
        this.lastTime = now;
        this.t += dt;

        /* Adaptive performance scaling matching reference autoQuality */
        this.emaDt = this.emaDt * 0.94 + dt * 0.06;
        if (!this.isPreview && this.t - this.lastPerfAdjust > 3) {
          if (this.emaDt > 0.028 && this.perfBudget > 0.55) {
            this.perfBudget = Math.max(0.55, this.perfBudget * 0.85);
            this.lastPerfAdjust = this.t;
          } else if (this.emaDt < 0.019 && this.perfBudget < 1.0) {
            this.perfBudget = Math.min(1.0, this.perfBudget + 0.08);
            this.lastPerfAdjust = this.t;
          }
        }

        /* Exponential cursor damping + autonomous gentle drift when idle (reference app.js!) */
        const idle = clamp((this.t - this.lastMoveT - 4.0) / 3.0, 0, 1);
        const ax = 0.5 + 0.28 * Math.sin(this.t * 0.14);
        const ay = 0.45 + 0.14 * Math.sin(this.t * 0.21 + 1.2);
        const tx = (this.rawPtr.x + (ax - this.rawPtr.x) * idle) * this.w;
        const ty = (this.rawPtr.y + (ay - this.rawPtr.y) * idle) * this.h;
        this.ptr.lastX = this.ptr.x;
        this.ptr.lastY = this.ptr.y;
        this.ptr.x = damp(this.ptr.x, tx, 5.5, dt);
        this.ptr.y = damp(this.ptr.y, ty, 5.5, dt);
        this.ptr.vx = (this.ptr.x - this.ptr.lastX) / Math.max(0.008, dt);
        this.ptr.vy = (this.ptr.y - this.ptr.lastY) / Math.max(0.008, dt);

        this.par.x = damp(this.par.x, (this.ptr.x / this.w - 0.5) * -1.4, 3.0, dt);
        this.par.y = damp(this.par.y, (this.ptr.y / this.h - 0.5) * -1.4, 3.0, dt);

        this.flashGlow = Math.max(0, this.flashGlow - dt * 2.4);
        if (!this.isPreview) {
          WeatherAudio.modulateWind(this.t, cfg);
          updateFlashOverlay(this.flashGlow);
          updateCursorLightOverlay(this.ptr.x, this.ptr.y, this.par.x, this.par.y, cfg);
        }

        const env = this._makeEnv(dt);
        this.ctx.clearRect(0, 0, this.w, this.h);
        this.canvas.style.opacity = String(cfg.opacity);
        this.canvas.style.filter = cfg.blur > 0.1 ? `blur(${cfg.blur}px)` : 'none';

        for (const m of this.modules) {
          m.update(dt, env);
          m.draw(this.ctx, env);
        }

        /* Cleanup expired ripples */
        for (let i = this.ripples.length - 1; i >= 0; i--) {
          if (this.t - this.ripples[i].t > this.ripples[i].life) this.ripples.splice(i, 1);
        }
    }
  }

  /* ═══════════════════════════════════════════════════════
     DOM Integration, Wallpaper Layer & Settings UI Wiring
     ═══════════════════════════════════════════════════════ */
  let cfg = readCfg();
  let wpLayer, wpOverlay, weatherCanvas, flashEl, previewCanvas;
  let mainRunner = null;
  let previewRunner = null;
  let currentWpUrl = null;

  function updateFlashOverlay(amount) {
    if (!flashEl) return;
    flashEl.style.opacity = String(clamp(amount * 0.42, 0, 0.45));
  }

  function updateCursorLightOverlay(px, py, parX, parY, currentCfg) {
    if (wpLayer && currentCfg.wpEnabled && currentWpUrl) {
      const tx = currentCfg.wpParallax ? parX * 14 : 0;
      const ty = currentCfg.wpParallax ? parY * 10 : 0;
      const scale = currentCfg.wpParallax ? 1.05 : 1.0;
      wpLayer.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    }
    if (wpOverlay) {
      wpOverlay.style.setProperty('--ptr-x', `${Math.round(px)}px`);
      wpOverlay.style.setProperty('--ptr-y', `${Math.round(py)}px`);
      wpOverlay.classList.toggle('has-cursor-light', Boolean(currentCfg.wpCursorLight && currentCfg.cursorInteract));
    }
  }

  function applyWallpaperVisuals() {
    if (!wpLayer || !wpOverlay) return;
    const hasWp = Boolean(cfg.wpEnabled && currentWpUrl);
    wpLayer.style.backgroundImage = hasWp ? `url("${currentWpUrl}")` : 'none';
    wpLayer.style.opacity = hasWp ? '1' : '0';
    wpLayer.style.filter = cfg.wpBlur > 0 ? `blur(${cfg.wpBlur}px)` : 'none';
    if (!hasWp) wpLayer.style.transform = 'none';
    document.body.classList.toggle('has-wallpaper', hasWp);

    const isLight = document.documentElement.dataset.theme === 'light';
    const overlayColor = isLight
      ? `rgba(238, 234, 226, ${cfg.wpOpacity})`
      : `rgba(8, 10, 14, ${cfg.wpOpacity})`;
    wpOverlay.style.setProperty('--wp-tint', hasWp ? overlayColor : 'transparent');
    wpOverlay.classList.toggle('has-wallpaper', hasWp);
    wpOverlay.classList.toggle('has-cursor-light', Boolean(cfg.wpCursorLight && cfg.cursorInteract));

    const wpRemoveBtn = document.getElementById('btn-wp-remove');
    const wpStatus = document.getElementById('wp-status-text');
    if (wpRemoveBtn) wpRemoveBtn.hidden = !currentWpUrl;
    if (wpStatus) {
      wpStatus.textContent = currentWpUrl
        ? (cfg.wpEnabled ? 'Custom wallpaper active' : 'Wallpaper uploaded (hidden)')
        : 'Upload a mountain, city, forest, or night-sky image';
    }
    window.SplitFrame?.wake();
  }

  function syncWeatherUI() {
    const enabledToggle = document.getElementById('wx-enabled');
    if (enabledToggle) enabledToggle.checked = cfg.enabled;

    document.querySelectorAll('[data-wx-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.wxPreset === cfg.primary);
    });
    document.querySelectorAll('[data-wx-secondary]').forEach((btn) => {
      const id = btn.dataset.wxSecondary;
      btn.classList.toggle('is-active', cfg.secondaries.includes(id));
      btn.disabled = id === cfg.primary || (cfg.primary === 'thunderstorm' && id === 'lightning');
    });

    const setRange = (id, valId, val, fmt) => {
      const el = document.getElementById(id);
      const out = document.getElementById(valId);
      if (el) el.value = String(val);
      if (out) out.textContent = fmt(val);
    };
    setRange('wx-intensity', 'val-wx-intensity', cfg.intensity, (v) => `${Math.round(v * 100)}%`);
    setRange('wx-speed', 'val-wx-speed', cfg.speed, (v) => `${v.toFixed(1)}×`);
    setRange('wx-size', 'val-wx-size', cfg.size, (v) => `${v.toFixed(1)}×`);
    setRange('wx-wind', 'val-wx-wind', cfg.wind, (v) => `${Math.round(v * 100)}%`);
    setRange('wx-cursor-strength', 'val-wx-cursor-strength', cfg.cursorStrength, (v) => `${Math.round(v * 100)}%`);
    setRange('wx-blur', 'val-wx-blur', cfg.blur, (v) => `${v}px`);
    setRange('wx-opacity', 'val-wx-opacity', cfg.opacity, (v) => `${Math.round(v * 100)}%`);
    setRange('wx-lightning-freq', 'val-wx-lightning-freq', cfg.lightningFreq, (v) => `${v.toFixed(2)}×`);
    setRange('wx-flash', 'val-wx-flash', cfg.flashStrength, (v) => `${Math.round(v * 100)}%`);
    setRange('wp-opacity', 'val-wp-opacity', cfg.wpOpacity, (v) => `${Math.round(v * 100)}%`);
    setRange('wp-blur', 'val-wp-blur', cfg.wpBlur, (v) => `${v}px`);

    document.querySelectorAll('[data-wx-wind-dir]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.dataset.wxWindDir) === cfg.windDir);
    });

    const cursorToggle = document.getElementById('wx-cursor-interact');
    if (cursorToggle) cursorToggle.checked = cfg.cursorInteract;
    const soundToggle = document.getElementById('wx-sound');
    if (soundToggle) soundToggle.checked = cfg.sound;
    const wpEnableToggle = document.getElementById('wp-enabled');
    if (wpEnableToggle) wpEnableToggle.checked = cfg.wpEnabled;
    const wpParToggle = document.getElementById('wp-parallax');
    if (wpParToggle) wpParToggle.checked = cfg.wpParallax;
    const wpLightToggle = document.getElementById('wp-cursor-light');
    if (wpLightToggle) wpLightToggle.checked = cfg.wpCursorLight;
    const rmToggle = document.getElementById('wx-force-motion');
    if (rmToggle) rmToggle.checked = cfg.reducedMotionOverride;

    const previewLabel = document.getElementById('wx-preview-label');
    if (previewLabel) {
      const info = EFFECT_CATALOG.find((e) => e.id === cfg.primary);
      previewLabel.textContent = cfg.enabled && cfg.primary !== 'none'
        ? `Live Preview · ${info?.label || cfg.primary} (move cursor here)`
        : 'Live Preview · Effects Disabled';
    }

    const stormRow = document.getElementById('wx-storm-controls');
    if (stormRow) {
      const hasStorm = cfg.primary === 'thunderstorm' || cfg.primary === 'lightning' || cfg.secondaries.includes('lightning');
      stormRow.hidden = !hasStorm;
    }

    mainRunner?.rebuildModules();
    previewRunner?.rebuildModules();
    applyWallpaperVisuals();
    WeatherAudio.sync(cfg);
    writeCfg(cfg);
    window.SplitFrame.wake();
  }

  function buildWeatherSettingsUI() {
    const presetGrid = document.getElementById('wx-preset-grid');
    if (presetGrid) {
      presetGrid.innerHTML = EFFECT_CATALOG.map((e) => `
        <button type="button" class="wx-preset-btn${e.id === 'none' ? ' is-off' : ''}" data-wx-preset="${e.id}">
          <span class="wx-preset-icon" aria-hidden="true">${e.icon}</span>
          <span class="wx-preset-label">${e.label}</span>
        </button>
      `).join('');

      presetGrid.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-wx-preset]');
        if (!btn) return;
        const next = btn.dataset.wxPreset;
        cfg.primary = next;
        if (next === 'none') {
          cfg.secondaries = [];
        } else {
          cfg.enabled = true;
          cfg.secondaries = cfg.secondaries.filter((s) => s !== next);
        }
        WeatherAudio.ensureCtx();
        syncWeatherUI();
      });
    }

    const secRow = document.getElementById('wx-secondary-row');
    if (secRow) {
      secRow.innerHTML = SECONDARY_OPTIONS.map((s) => `
        <button type="button" class="preset-chip" data-wx-secondary="${s.id}">${s.label}</button>
      `).join('');

      secRow.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-wx-secondary]');
        if (!btn || btn.disabled) return;
        const id = btn.dataset.wxSecondary;
        const i = cfg.secondaries.indexOf(id);
        if (i === -1) cfg.secondaries.push(id);
        else cfg.secondaries.splice(i, 1);
        WeatherAudio.ensureCtx();
        syncWeatherUI();
      });
    }

    /* Bind sliders & toggles */
    const bindChk = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        cfg[key] = el.checked;
        if (key === 'sound' && el.checked) WeatherAudio.ensureCtx();
        syncWeatherUI();
      });
    };
    const bindRng = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        cfg[key] = Number(el.value);
        syncWeatherUI();
      });
    };

    bindChk('wx-enabled', 'enabled');
    bindChk('wx-cursor-interact', 'cursorInteract');
    bindChk('wx-sound', 'sound');
    bindChk('wp-enabled', 'wpEnabled');
    bindChk('wp-parallax', 'wpParallax');
    bindChk('wp-cursor-light', 'wpCursorLight');
    bindChk('wx-force-motion', 'reducedMotionOverride');

    bindRng('wx-intensity', 'intensity');
    bindRng('wx-speed', 'speed');
    bindRng('wx-size', 'size');
    bindRng('wx-wind', 'wind');
    bindRng('wx-cursor-strength', 'cursorStrength');
    bindRng('wx-blur', 'blur');
    bindRng('wx-opacity', 'opacity');
    bindRng('wx-lightning-freq', 'lightningFreq');
    bindRng('wx-flash', 'flashStrength');
    bindRng('wp-opacity', 'wpOpacity');
    bindRng('wp-blur', 'wpBlur');

    document.querySelectorAll('[data-wx-wind-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cfg.windDir = Number(btn.dataset.wxWindDir);
        syncWeatherUI();
      });
    });

    document.getElementById('btn-wx-reset')?.addEventListener('click', () => {
      const keepWp = cfg.wpEnabled;
      cfg = { ...DEFAULT_WEATHER, wpEnabled: keepWp };
      syncWeatherUI();
    });

    /* Wallpaper Upload (File Picker + Drag & Drop!) */
    const fileInput = document.getElementById('wp-file-input');
    const handleImageFile = (file) => {
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result);
        currentWpUrl = dataUrl;
        cfg.wpEnabled = true;
        await saveWallpaperData(dataUrl);
        syncWeatherUI();
      };
      reader.readAsDataURL(file);
    };

    fileInput?.addEventListener('change', () => {
      if (fileInput.files?.[0]) handleImageFile(fileInput.files[0]);
      fileInput.value = '';
    });

    document.getElementById('btn-wp-upload')?.addEventListener('click', () => fileInput?.click());
    document.getElementById('btn-wp-remove')?.addEventListener('click', async () => {
      currentWpUrl = null;
      cfg.wpEnabled = false;
      await clearWallpaperData();
      syncWeatherUI();
    });

    /* Drag & drop wallpaper directly onto window */
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        e.preventDefault();
        handleImageFile(file);
      }
    });
  }

  function initWeather() {
    wpLayer = document.getElementById('wallpaper-layer');
    wpOverlay = document.getElementById('wallpaper-overlay');
    weatherCanvas = document.getElementById('weather-canvas');
    flashEl = document.getElementById('weather-flash');
    previewCanvas = document.getElementById('wx-preview-canvas');
    if (!weatherCanvas) return;

    mainRunner = new AtmosphereRunner(weatherCanvas, () => cfg, false);
    if (previewCanvas) {
      previewRunner = new AtmosphereRunner(previewCanvas, () => cfg, true);
    }

    buildWeatherSettingsUI();

    /* Load persisted wallpaper from IndexedDB */
    loadWallpaperData().then((url) => {
      if (url) {
        currentWpUrl = url;
        applyWallpaperVisuals();
      }
    });

    /* Pointer & touch tracking (non-blocking, passive!) */
    window.addEventListener('pointermove', (e) => {
      mainRunner?.onPointerMove(e.clientX, e.clientY);
      if (previewCanvas) previewRunner?.onPointerMove(e.clientX, e.clientY);
    }, { passive: true });

    window.addEventListener('pointerdown', (e) => {
      /* Emit subtle ripples on background clicks (never blocks buttons/inputs) */
      if (e.target.closest('button, input, select, textarea, a, .modal, .settings-card')) return;
      mainRunner?.onPointerDown(e.clientX, e.clientY);
    }, { passive: true });

    previewCanvas?.addEventListener('pointerdown', (e) => {
      previewRunner?.onPointerDown(e.clientX, e.clientY);
    }, { passive: true });

    /* Resize handling (including when Settings tab becomes visible) */
    window.addEventListener('resize', () => {
      mainRunner?.resize();
      previewRunner?.resize();
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      WeatherAudio.sync(cfg);
    });

    /* Re-sync preview canvas dimensions whenever Settings opens */
    document.querySelectorAll('[data-nav="settings"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setTimeout(() => previewRunner?.resize(), 60);
      });
    });

    /* Re-apply overlay tint when main theme toggles Dark/Light */
    const observer = new MutationObserver(() => applyWallpaperVisuals());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    syncWeatherUI();
    mainRunner.start();
    previewRunner?.start();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWeather);
  } else {
    initWeather();
  }

  /* Expose tiny read-only API for debugging / quick preset switching */
  window.SplitWeather = {
    setEffect(id) {
      cfg.primary = id;
      cfg.enabled = id !== 'none';
      if (id === 'none') cfg.secondaries = [];
      syncWeatherUI();
    },
    getConfig: () => ({ ...cfg }),
    EFFECT_CATALOG,
  };
})();
