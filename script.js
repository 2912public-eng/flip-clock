/* ═══════════════════════════════════════════════════════
   SPLIT — Shared animation frame scheduler
   One rAF loop for every long-running canvas/WebGL ticker.
   Tasks carry an active predicate so hidden views stop work and
   the loop sleeps completely when nothing needs a frame.
   ═══════════════════════════════════════════════════════ */
(() => {
  'use strict';
  if (window.SplitFrame) return;

  const tasks = new Map();
  let rafId = 0;
  let lastNow = 0;

  function canRun() {
    return !document.hidden && tasks.size > 0;
  }

  function schedule() {
    if (rafId || !canRun()) return;
    rafId = requestAnimationFrame(frame);
  }

  function frame(now) {
    rafId = 0;
    if (!canRun()) {
      lastNow = 0;
      return;
    }
    const dt = lastNow ? Math.min(0.05, Math.max(0, (now - lastNow) / 1000)) : 0;
    lastNow = now;
    let activeCount = 0;
    for (const task of tasks.values()) {
      let active = true;
      if (task.isActive) {
        try {
          active = Boolean(task.isActive(now));
        } catch (err) {
          active = false;
        }
      }
      if (!active) continue;
      activeCount += 1;
      try {
        task.fn(now, dt);
      } catch (err) {
        if (!task.warned) {
          task.warned = true;
          console.error('[SplitFrame] task failed: ' + task.id, err);
        }
      }
    }
    if (activeCount > 0) schedule();
    else lastNow = 0;
  }

  function add(id, fn, isActive) {
    const existing = tasks.get(id);
    if (existing) {
      existing.fn = fn;
      existing.isActive = typeof isActive === 'function' ? isActive : null;
      existing.warned = false;
    } else {
      tasks.set(id, {
        id,
        fn,
        isActive: typeof isActive === 'function' ? isActive : null,
        warned: false,
      });
    }
    wake();
  }

  function remove(id) {
    if (!tasks.delete(id)) return;
    if (!tasks.size && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      lastNow = 0;
    }
  }

  function wake() {
    if (!rafId) lastNow = 0;
    schedule();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastNow = 0;
    } else {
      wake();
    }
  });

  window.SplitFrame = {
    add,
    remove,
    wake,
    stats: () => ({
      tasks: Array.from(tasks.keys()),
      running: Boolean(rafId),
    }),
  };
})();

/* ═══════════════════════════════════════════════════════
   SPLIT — Premium Physical Flip Clock
   Vanilla JavaScript Application Engine
   ═══════════════════════════════════════════════════════ */

(() => {
  'use strict';

  /* ─── Storage Keys & Safe Helpers ─── */
  const STORE = {
    settings: 'flipclock.settings.v1',
    alarms: 'flipclock.alarms.v1',
    world: 'flipclock.world.v1',
    focus: 'flipclock.focus.v1',
  };

  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota / private mode errors */
    }
  }

  function pad2(n) {
    return String(Math.floor(Math.abs(n))).padStart(2, '0');
  }

  function pad3(n) {
    return String(Math.floor(Math.abs(n))).padStart(3, '0');
  }

  function uid() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  /* ─── Constants & Defaults ─── */
  const DEFAULT_SETTINGS = {
    theme: 'dark',
    style: 'classic',
    bgColor: '#0a0b0d',
    cardColor: '#17181b',
    digitColor: '#f2f1ed',
    clockSize: 100,
    cardSpacing: 20,
    format24: false,
    showSeconds: true,
    showDate: true,
    showAmPm: true,
    showColons: false,
    tickSound: false,
    perfMode: 'auto',
    designId: '',
    designName: '',
    designFont: '',
    designWeight: '',
    designRadius: null,
    designGlow: '',
    designTracking: '',
    designAccent: '',
  };

  const STYLE_PALETTES = {
    dark: {
      classic: { bgColor: '#0a0b0d', cardColor: '#17181b', digitColor: '#f2f1ed' },
      solari:  { bgColor: '#0c0b09', cardColor: '#151412', digitColor: '#f3c46b' },
      minimal: { bgColor: '#0e1014', cardColor: '#1b1d22', digitColor: '#eef0f4' },
      brass:   { bgColor: '#120e0a', cardColor: '#1c1713', digitColor: '#efe2c6' },
      steel:   { bgColor: '#0c1016', cardColor: '#1d232c', digitColor: '#dce9f9' },
      glass:   { bgColor: '#0a0f16', cardColor: '#141a24', digitColor: '#eef4ff' },
    },
    light: {
      classic: { bgColor: '#eae7e0', cardColor: '#18181b', digitColor: '#f2f1ed' },
      solari:  { bgColor: '#e8e2d5', cardColor: '#181612', digitColor: '#f3c46b' },
      minimal: { bgColor: '#f1f2f4', cardColor: '#1f2228', digitColor: '#f5f6f8' },
      brass:   { bgColor: '#ebe4d6', cardColor: '#221a13', digitColor: '#f2e5c9' },
      steel:   { bgColor: '#e4e8ee', cardColor: '#1f2630', digitColor: '#e2ecfa' },
      glass:   { bgColor: '#eef2f8', cardColor: '#ffffff', digitColor: '#f5f8ff' },
    },
  };

  const SOUND_OPTIONS = [
    { id: 'chime', label: 'Soft Chime' },
    { id: 'bell', label: 'Mechanical Bell' },
    { id: 'pulse', label: 'Digital Pulse' },
    { id: 'harp', label: 'Morning Harp' },
    { id: 'buzzer', label: 'Classic Buzzer' },
    { id: 'bowl', label: 'Zen Bowl' },
  ];

  const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const CURATED_CITIES = [
    ['New York', 'United States', 'America/New_York'],
    ['Los Angeles', 'United States', 'America/Los_Angeles'],
    ['Chicago', 'United States', 'America/Chicago'],
    ['Denver', 'United States', 'America/Denver'],
    ['San Francisco', 'United States', 'America/Los_Angeles'],
    ['Seattle', 'United States', 'America/Los_Angeles'],
    ['Miami', 'United States', 'America/New_York'],
    ['Boston', 'United States', 'America/New_York'],
    ['Austin', 'United States', 'America/Chicago'],
    ['Honolulu', 'United States', 'Pacific/Honolulu'],
    ['Anchorage', 'United States', 'America/Anchorage'],
    ['Toronto', 'Canada', 'America/Toronto'],
    ['Vancouver', 'Canada', 'America/Vancouver'],
    ['Montreal', 'Canada', 'America/Toronto'],
    ['Mexico City', 'Mexico', 'America/Mexico_City'],
    ['Bogotá', 'Colombia', 'America/Bogota'],
    ['Lima', 'Peru', 'America/Lima'],
    ['Santiago', 'Chile', 'America/Santiago'],
    ['Buenos Aires', 'Argentina', 'America/Argentina/Buenos_Aires'],
    ['São Paulo', 'Brazil', 'America/Sao_Paulo'],
    ['Rio de Janeiro', 'Brazil', 'America/Sao_Paulo'],
    ['London', 'United Kingdom', 'Europe/London'],
    ['Dublin', 'Ireland', 'Europe/Dublin'],
    ['Lisbon', 'Portugal', 'Europe/Lisbon'],
    ['Reykjavik', 'Iceland', 'Atlantic/Reykjavik'],
    ['Paris', 'France', 'Europe/Paris'],
    ['Madrid', 'Spain', 'Europe/Madrid'],
    ['Barcelona', 'Spain', 'Europe/Madrid'],
    ['Amsterdam', 'Netherlands', 'Europe/Amsterdam'],
    ['Brussels', 'Belgium', 'Europe/Brussels'],
    ['Berlin', 'Germany', 'Europe/Berlin'],
    ['Munich', 'Germany', 'Europe/Berlin'],
    ['Zurich', 'Switzerland', 'Europe/Zurich'],
    ['Geneva', 'Switzerland', 'Europe/Zurich'],
    ['Milan', 'Italy', 'Europe/Rome'],
    ['Rome', 'Italy', 'Europe/Rome'],
    ['Vienna', 'Austria', 'Europe/Vienna'],
    ['Prague', 'Czechia', 'Europe/Prague'],
    ['Warsaw', 'Poland', 'Europe/Warsaw'],
    ['Stockholm', 'Sweden', 'Europe/Stockholm'],
    ['Oslo', 'Norway', 'Europe/Oslo'],
    ['Copenhagen', 'Denmark', 'Europe/Copenhagen'],
    ['Helsinki', 'Finland', 'Europe/Helsinki'],
    ['Athens', 'Greece', 'Europe/Athens'],
    ['Istanbul', 'Turkey', 'Europe/Istanbul'],
    ['Cairo', 'Egypt', 'Africa/Cairo'],
    ['Casablanca', 'Morocco', 'Africa/Casablanca'],
    ['Lagos', 'Nigeria', 'Africa/Lagos'],
    ['Nairobi', 'Kenya', 'Africa/Nairobi'],
    ['Johannesburg', 'South Africa', 'Africa/Johannesburg'],
    ['Cape Town', 'South Africa', 'Africa/Johannesburg'],
    ['Dubai', 'UAE', 'Asia/Dubai'],
    ['Abu Dhabi', 'UAE', 'Asia/Dubai'],
    ['Riyadh', 'Saudi Arabia', 'Asia/Riyadh'],
    ['Doha', 'Qatar', 'Asia/Qatar'],
    ['Tel Aviv', 'Israel', 'Asia/Jerusalem'],
    ['Tehran', 'Iran', 'Asia/Tehran'],
    ['Karachi', 'Pakistan', 'Asia/Karachi'],
    ['Mumbai', 'India', 'Asia/Kolkata'],
    ['New Delhi', 'India', 'Asia/Kolkata'],
    ['Bengaluru', 'India', 'Asia/Kolkata'],
    ['Kolkata', 'India', 'Asia/Kolkata'],
    ['Colombo', 'Sri Lanka', 'Asia/Colombo'],
    ['Kathmandu', 'Nepal', 'Asia/Kathmandu'],
    ['Dhaka', 'Bangladesh', 'Asia/Dhaka'],
    ['Yangon', 'Myanmar', 'Asia/Yangon'],
    ['Bangkok', 'Thailand', 'Asia/Bangkok'],
    ['Ho Chi Minh City', 'Vietnam', 'Asia/Ho_Chi_Minh'],
    ['Hanoi', 'Vietnam', 'Asia/Bangkok'],
    ['Jakarta', 'Indonesia', 'Asia/Jakarta'],
    ['Bali', 'Indonesia', 'Asia/Makassar'],
    ['Kuala Lumpur', 'Malaysia', 'Asia/Kuala_Lumpur'],
    ['Singapore', 'Singapore', 'Asia/Singapore'],
    ['Manila', 'Philippines', 'Asia/Manila'],
    ['Hong Kong', 'Hong Kong', 'Asia/Hong_Kong'],
    ['Taipei', 'Taiwan', 'Asia/Taipei'],
    ['Shanghai', 'China', 'Asia/Shanghai'],
    ['Beijing', 'China', 'Asia/Shanghai'],
    ['Shenzhen', 'China', 'Asia/Shanghai'],
    ['Seoul', 'South Korea', 'Asia/Seoul'],
    ['Tokyo', 'Japan', 'Asia/Tokyo'],
    ['Osaka', 'Japan', 'Asia/Tokyo'],
    ['Kyoto', 'Japan', 'Asia/Tokyo'],
    ['Perth', 'Australia', 'Australia/Perth'],
    ['Adelaide', 'Australia', 'Australia/Adelaide'],
    ['Brisbane', 'Australia', 'Australia/Brisbane'],
    ['Sydney', 'Australia', 'Australia/Sydney'],
    ['Melbourne', 'Australia', 'Australia/Melbourne'],
    ['Auckland', 'New Zealand', 'Pacific/Auckland'],
    ['Wellington', 'New Zealand', 'Pacific/Auckland'],
    ['Fiji', 'Fiji', 'Pacific/Fiji'],
    ['UTC', 'Coordinated Universal Time', 'UTC'],
  ];

  /* Build full searchable city + IANA timezone catalog */
  function buildTimezoneCatalog() {
    const entries = CURATED_CITIES.map(([city, country, tz]) => ({
      city,
      country,
      tz,
      search: `${city} ${country} ${tz}`.toLowerCase(),
    }));
    const seenTz = new Set(entries.map((e) => e.tz));

    try {
      if (typeof Intl.supportedValuesOf === 'function') {
        const allZones = Intl.supportedValuesOf('timeZone');
        for (const tz of allZones) {
          if (seenTz.has(tz)) continue;
          const parts = tz.split('/');
          const city = parts[parts.length - 1].replace(/_/g, ' ');
          const country = parts.length > 1 ? parts[0].replace(/_/g, ' ') : 'Timezone';
          entries.push({
            city,
            country,
            tz,
            search: `${city} ${country} ${tz}`.toLowerCase(),
          });
        }
      }
    } catch {
      /* ignore older browsers */
    }
    return entries;
  }

  const CITY_CATALOG = buildTimezoneCatalog();

  /* ─── Application State ─── */
  let settings = { ...DEFAULT_SETTINGS, ...readStore(STORE.settings, {}) };
  if (!['auto', 'quality', 'lite'].includes(settings.perfMode)) settings.perfMode = 'auto';
  let alarms = Array.isArray(readStore(STORE.alarms, null)) ? readStore(STORE.alarms, []) : [];
  let worldCities = (() => {
    const saved = readStore(STORE.world, null);
    if (Array.isArray(saved) && saved.length) return saved;
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const CITY_ALIASES = {
      Calcutta: 'Kolkata',
      Saigon: 'Ho Chi Minh City',
      Kiev: 'Kyiv',
      Bombay: 'Mumbai',
      Madras: 'Chennai',
    };
    const rawCityName = localTz.split('/').pop().replace(/_/g, ' ');
    const localCityName = CITY_ALIASES[rawCityName] || rawCityName;
    const starter = [
      { id: uid(), city: localCityName, country: 'Local', tz: localTz, favorite: true },
      { id: uid(), city: 'New York', country: 'United States', tz: 'America/New_York', favorite: false },
      { id: uid(), city: 'London', country: 'United Kingdom', tz: 'Europe/London', favorite: false },
      { id: uid(), city: 'Tokyo', country: 'Japan', tz: 'Asia/Tokyo', favorite: true },
    ];
    /* deduplicate if user's local timezone already matches a starter */
    const seen = new Set();
    return starter.filter((c) => {
      if (seen.has(c.tz)) return false;
      seen.add(c.tz);
      return true;
    });
  })();

  let focusData = (() => {
    const saved = readStore(STORE.focus, {});
    const today = todayKey();
    return {
      dateKey: saved.dateKey === today ? today : today,
      completedToday: saved.dateKey === today ? (saved.completedToday || 0) : 0,
      cycleCount: saved.dateKey === today ? (saved.cycleCount || 0) : 0,
      durations: {
        focus: saved.durations?.focus || 25,
        short: saved.durations?.short || 5,
        long: saved.durations?.long || 15,
        rounds: saved.durations?.rounds || 4,
      },
      autoStart: Boolean(saved.autoStart),
    };
  })();

  let activeView = 'clock';
  let worldFilter = 'all';
  let toastTimer = null;
  let idleTimer = null;
  let pointerTimer = null;
  let activeAlarmFiredKeys = new Set();
  let activeRing = null; /* { kind: 'alarm'|'timer'|'focus', alarmId?, label, snoozeMin } */

  /* ─── Toast Helper ─── */
  const toastEl = document.getElementById('toast');
  function showToast(msg, duration = 2600) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), duration);
  }

  /* ─── Web Audio Synthesizer Engine ─── */
  const AudioEngine = (() => {
    let ctx = null;
    let loopTimer = null;

    function ensureContext() {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function unlock() {
      ensureContext();
    }

    function tone(c, freq, start, dur, type = 'sine', peak = 0.22) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(start);
      osc.stop(start + dur + 0.04);
    }

    /* Ultra-subtle physical mechanical card-flap tick */
    function playFlipTick() {
      const c = ensureContext();
      if (!c || c.state !== 'running') return;
      const now = c.currentTime;

      /* Tiny woody knock */
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.022);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.032);

      /* Filtered paper/plastic flap flutter */
      const bufferSize = Math.floor(c.sampleRate * 0.022);
      const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }
      const noise = c.createBufferSource();
      noise.buffer = buffer;
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1850;
      filter.Q.value = 2.4;
      const ng = c.createGain();
      ng.gain.setValueAtTime(0.04, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
      noise.connect(filter);
      filter.connect(ng);
      ng.connect(c.destination);
      noise.start(now);
    }

    function playSound(soundId = 'chime') {
      const c = ensureContext();
      if (!c) return 1500;
      const t = c.currentTime + 0.02;

      switch (soundId) {
        case 'bell': {
          /* Authentic twin-bell mechanical alarm ring */
          for (let i = 0; i < 8; i++) {
            const st = t + i * 0.095;
            tone(c, 1680, st, 0.09, 'triangle', 0.2);
            tone(c, 2240, st, 0.08, 'sine', 0.14);
          }
          return 1200;
        }
        case 'pulse': {
          [0, 0.14, 0.28, 0.56, 0.7, 0.84].forEach((offset, i) => {
            tone(c, i % 3 === 2 ? 1046.5 : 880, t + offset, 0.1, 'sine', 0.22);
          });
          return 1500;
        }
        case 'harp': {
          [523.25, 659.25, 783.99, 987.77, 1046.5].forEach((f, i) => {
            tone(c, f, t + i * 0.11, 0.85, 'triangle', 0.16);
          });
          return 1750;
        }
        case 'buzzer': {
          for (let i = 0; i < 3; i++) {
            const st = t + i * 0.28;
            tone(c, 220, st, 0.18, 'sawtooth', 0.075);
            tone(c, 224, st, 0.18, 'square', 0.045);
          }
          return 1350;
        }
        case 'bowl': {
          tone(c, 396, t, 2.2, 'sine', 0.24);
          tone(c, 792, t, 1.7, 'sine', 0.09);
          tone(c, 1188, t, 1.2, 'sine', 0.045);
          return 2500;
        }
        case 'chime':
        default: {
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
            tone(c, f, t + i * 0.16, 0.95, 'sine', 0.18);
            tone(c, f * 2, t + i * 0.16, 0.5, 'sine', 0.045);
          });
          return 1850;
        }
      }
    }

    function startLoop(soundId) {
      stopLoop();
      const interval = Math.max(1300, playSound(soundId) + 300);
      loopTimer = setInterval(() => playSound(soundId), interval);
    }

    function stopLoop() {
      if (loopTimer) {
        clearInterval(loopTimer);
        loopTimer = null;
      }
    }

    return { unlock, playFlipTick, playSound, startLoop, stopLoop };
  })();

  ['pointerdown', 'keydown'].forEach((evt) => {
    window.addEventListener(evt, () => AudioEngine.unlock(), { once: true, passive: true });
  });

  /* ─── Desktop Notification Helper ─── */
  function sendNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body, silent: true });
    } catch {
      /* ignore */
    }
  }

  /* ═══════════════════════════════════════════════════════
     Reusable 3D Split-Flap Clock Widget
     ═══════════════════════════════════════════════════════ */
  class FlipClockWidget {
    constructor(container, options = {}) {
      this.container = container;
      this.showHours = options.showHours !== false;
      this.showMinutes = options.showMinutes !== false;
      this.showSeconds = options.showSeconds !== false;
      this.showAmPmBadge = Boolean(options.showAmPmBadge);
      this.cards = {};
      this.ampmEl = null;
      this._build();
    }

    _createCard(key, withAmPm = false) {
      const group = document.createElement('div');
      group.className = `flip-group flip-group-${key}`;

      const card = document.createElement('div');
      card.className = 'flip-card';
      card.dataset.value = '00';

      const topStatic = document.createElement('div');
      topStatic.className = 'flap flap-top-static';
      topStatic.innerHTML = '<span class="flap-digit">00</span>';

      const bottomStatic = document.createElement('div');
      bottomStatic.className = 'flap flap-bottom-static';
      bottomStatic.innerHTML = '<span class="flap-digit">00</span>';

      const topFlip = document.createElement('div');
      topFlip.className = 'flap flap-top-flip';
      topFlip.innerHTML = '<span class="flap-digit">00</span>';

      const bottomFlip = document.createElement('div');
      bottomFlip.className = 'flap flap-bottom-flip';
      bottomFlip.innerHTML = '<span class="flap-digit">00</span>';

      const shadowBottom = document.createElement('div');
      shadowBottom.className = 'flap-shadow-bottom';

      const hinge = document.createElement('div');
      hinge.className = 'flap-hinge';
      hinge.innerHTML = '<span class="hinge-pin hinge-pin-left"></span><span class="hinge-pin hinge-pin-right"></span>';

      card.append(topStatic, bottomStatic, topFlip, bottomFlip, shadowBottom, hinge);

      if (withAmPm) {
        const ampm = document.createElement('span');
        ampm.className = 'flap-ampm';
        ampm.textContent = 'AM';
        card.appendChild(ampm);
        this.ampmEl = ampm;
      }

      group.appendChild(card);

      const state = {
        group,
        card,
        topStaticDigit: topStatic.firstChild,
        bottomStaticDigit: bottomStatic.firstChild,
        topFlipDigit: topFlip.firstChild,
        bottomFlipDigit: bottomFlip.firstChild,
        bottomFlipEl: bottomFlip,
        current: '00',
        pending: '00',
        flipping: false,
        finishTimer: null,
      };

      const commit = () => {
        if (!state.flipping) return;
        clearTimeout(state.finishTimer);
        state.finishTimer = null;
        state.current = state.pending;
        state.topStaticDigit.textContent = state.current;
        state.bottomStaticDigit.textContent = state.current;
        state.topFlipDigit.textContent = state.current;
        state.bottomFlipDigit.textContent = state.current;
        state.card.classList.remove('is-flipping');
        state.card.dataset.value = state.current;
        state.flipping = false;
      };

      bottomFlip.addEventListener('animationend', commit);
      state.commit = commit;
      this.cards[key] = state;
      return group;
    }

    _createDivider(key) {
      const div = document.createElement('div');
      div.className = `flip-divider flip-divider-${key}`;
      div.setAttribute('aria-hidden', 'true');
      div.innerHTML = '<span></span><span></span>';
      return div;
    }

    _build() {
      this.container.innerHTML = '';
      if (this.showHours) {
        this.container.appendChild(this._createCard('hours', this.showAmPmBadge));
      }
      if (this.showHours && this.showMinutes) {
        this.container.appendChild(this._createDivider('minutes'));
      }
      if (this.showMinutes) {
        this.container.appendChild(this._createCard('minutes', !this.showHours && this.showAmPmBadge));
      }
      if (this.showSeconds && this.showMinutes) {
        this.container.appendChild(this._createDivider('seconds'));
      }
      if (this.showSeconds) {
        this.container.appendChild(this._createCard('seconds', false));
      }
    }

    setCard(key, rawValue, animate = true) {
      const state = this.cards[key];
      if (!state) return false;
      const val = String(rawValue);
      if (val === state.pending && !state.flipping) return false;
      if (val === state.current && !state.flipping) return false;

      if (!animate || document.hidden) {
        clearTimeout(state.finishTimer);
        state.flipping = false;
        state.current = val;
        state.pending = val;
        state.topStaticDigit.textContent = val;
        state.bottomStaticDigit.textContent = val;
        state.topFlipDigit.textContent = val;
        state.bottomFlipDigit.textContent = val;
        state.card.classList.remove('is-flipping');
        state.card.dataset.value = val;
        return false;
      }

      /* If already mid-flip, finish the previous flip immediately first */
      if (state.flipping) {
        state.commit();
      }

      const oldVal = state.current;
      if (oldVal === val) return false;

      state.pending = val;
      state.topStaticDigit.textContent = val;
      state.bottomStaticDigit.textContent = oldVal;
      state.topFlipDigit.textContent = oldVal;
      state.bottomFlipDigit.textContent = val;

      void state.card.offsetWidth; /* force reflow for clean restart */
      state.flipping = true;
      state.card.classList.add('is-flipping');

      /* Safety fallback in case animationend is skipped */
      state.finishTimer = setTimeout(state.commit, 660);
      return true;
    }

    setTime({ hours, minutes, seconds, ampm }, animate = true) {
      let flipped = false;
      if (hours !== undefined) flipped = this.setCard('hours', hours, animate) || flipped;
      if (minutes !== undefined) flipped = this.setCard('minutes', minutes, animate) || flipped;
      if (seconds !== undefined) flipped = this.setCard('seconds', seconds, animate) || flipped;
      if (this.ampmEl && ampm !== undefined) {
        this.ampmEl.textContent = ampm;
      }
      return flipped;
    }
  }

  /* Format Date object for clock display respecting 12h / 24h */
  function formatClockParts(date, use24 = settings.format24) {
    const h24 = date.getHours();
    const m = date.getMinutes();
    const s = date.getSeconds();
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h = use24 ? h24 : (h24 % 12 || 12);
    return {
      hours: pad2(h),
      minutes: pad2(m),
      seconds: pad2(s),
      ampm: use24 ? '' : ampm,
    };
  }

  function formatDateLine(date) {
    return date.toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  /* ─── Instantiate Primary Clocks ─── */
  const mainClockEl = document.getElementById('main-flip-clock');
  const mainClock = new FlipClockWidget(mainClockEl, {
    showHours: true,
    showMinutes: true,
    showSeconds: true,
    showAmPmBadge: true,
  });

  const previewClockEl = document.getElementById('settings-preview-clock');
  const previewClock = new FlipClockWidget(previewClockEl, {
    showHours: true,
    showMinutes: true,
    showSeconds: true,
    showAmPmBadge: true,
  });

  const stopwatchClock = new FlipClockWidget(document.getElementById('stopwatch-flip-clock'), {
    showHours: true,
    showMinutes: true,
    showSeconds: true,
  });

  const timerClock = new FlipClockWidget(document.getElementById('timer-flip-clock'), {
    showHours: true,
    showMinutes: true,
    showSeconds: true,
  });

  const focusClock = new FlipClockWidget(document.getElementById('focus-flip-clock'), {
    showHours: false,
    showMinutes: true,
    showSeconds: true,
  });

  /* ─── Apply Settings to DOM & CSS Variables ─── */
  const mainClockDateEl = document.getElementById('main-clock-date');

  /* Draggable / resizable main clock layout (persisted) */
  const CLOCK_LAYOUT_KEY = 'flipclock.clocklayout.v1';
  const clockShellEl = document.getElementById('main-clock-shell');
  const clockStageEl = document.querySelector('#view-clock .clock-stage');
  let clockLayout = { x: 0, y: 0, scale: 1 };
  try {
    const lay = readStore(CLOCK_LAYOUT_KEY, null);
    if (lay) {
      clockLayout.x = Number.isFinite(Number(lay.x)) ? Math.max(-1200, Math.min(1200, Number(lay.x))) : 0;
      clockLayout.y = Number.isFinite(Number(lay.y)) ? Math.max(-900, Math.min(900, Number(lay.y))) : 0;
      clockLayout.scale = Number.isFinite(Number(lay.scale)) ? Math.max(0.55, Math.min(2.2, Number(lay.scale))) : 1;
    }
  } catch { /* default layout */ }

  function updateClockLayoutSummary() {
    const el = document.getElementById('clock-layout-summary');
    if (el) {
      const custom = Math.abs(clockLayout.x) > 1 || Math.abs(clockLayout.y) > 1 || Math.abs(clockLayout.scale - 1) > 0.005;
      el.textContent = `Position ${Math.round(clockLayout.x)}, ${Math.round(clockLayout.y)} px - ${Math.round(clockLayout.scale * 100)}% layout scale` + (custom ? ' (custom - saved)' : ' - drag the clock or its 8 handles');
    }
  }

  function clockLayoutLimits() {
    if (!clockShellEl || !clockStageEl) return { maxX: 0, maxY: 0 };
    const sw = clockShellEl.offsetWidth || 400;
    const sh = clockShellEl.offsetHeight || 220;
    const stw = clockStageEl.clientWidth || sw;
    const sth = clockStageEl.clientHeight || sh;
    return {
      maxX: Math.max(0, (stw - sw * clockLayout.scale) / 2 + 24),
      maxY: Math.max(0, (sth - sh * clockLayout.scale) / 2 + 24),
    };
  }

  function clampClockLayout() {
    clockLayout.scale = Math.max(0.55, Math.min(2.2, Number(clockLayout.scale) || 1));
    const lim = clockLayoutLimits();
    clockLayout.x = Math.max(-lim.maxX, Math.min(lim.maxX, Number(clockLayout.x) || 0));
    clockLayout.y = Math.max(-lim.maxY, Math.min(lim.maxY, Number(clockLayout.y) || 0));
  }

  function applyClockLayout() {
    if (!clockShellEl) return;
    clampClockLayout();
    clockShellEl.style.transform = `translate3d(${clockLayout.x.toFixed(1)}px, ${clockLayout.y.toFixed(1)}px, 0) scale(${clockLayout.scale.toFixed(3)})`;
    clockShellEl.classList.toggle('has-custom-layout', Math.abs(clockLayout.x) > 0.5 || Math.abs(clockLayout.y) > 0.5 || Math.abs(clockLayout.scale - 1) > 0.005);
    updateClockLayoutSummary();
  }

  function saveClockLayout() {
    try { localStorage.setItem(CLOCK_LAYOUT_KEY, JSON.stringify(clockLayout)); } catch { /* ignore */ }
  }

  function resetClockLayout(notify) {
    clockLayout.x = 0; clockLayout.y = 0; clockLayout.scale = 1;
    applyClockLayout();
    saveClockLayout();
    if (notify) showToast('Clock position and size reset');
  }

  function installClockLayoutControls() {
    if (!clockShellEl || clockShellEl.dataset.layoutWired) return;
    clockShellEl.dataset.layoutWired = '1';
    ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].forEach((dir) => {
      const h = document.createElement('span');
      h.className = `cl-handle cl-handle-${dir}`;
      h.dataset.clHandle = dir;
      h.setAttribute('aria-hidden', 'true');
      clockShellEl.appendChild(h);
    });
    clockShellEl.addEventListener('pointerdown', (e) => {
      if (document.body.classList.contains('is-minimal')) return;
      if (e.button !== undefined && e.button !== 0) return;
      const handle = e.target.closest ? e.target.closest('[data-cl-handle]') : null;
      if (!handle && e.target.closest && e.target.closest('button, a, input, select, textarea')) return;
      e.preventDefault();
      const dir = handle ? handle.dataset.clHandle : '';
      const start = { px: e.clientX, py: e.clientY, x: clockLayout.x, y: clockLayout.y, scale: clockLayout.scale };
      const sw = clockShellEl.offsetWidth || 400;
      const sh = clockShellEl.offsetHeight || 220;
      clockShellEl.classList.add(dir ? 'is-resizing' : 'is-dragging');
      document.body.classList.add('cl-arranging');
      try { clockShellEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const move = (ev) => {
        const dx = ev.clientX - start.px;
        const dy = ev.clientY - start.py;
        if (dir) {
          const dirX = dir.includes('e') ? 1 : dir.includes('w') ? -1 : 0;
          const dirY = dir.includes('s') ? 1 : dir.includes('n') ? -1 : 0;
          const base = dirY !== 0 && dirX === 0 ? sh : dirX !== 0 && dirY === 0 ? sw : Math.min(sw, sh);
          const eff = dx * dirX + dy * dirY;
          clockLayout.scale = Math.max(0.55, Math.min(2.2, start.scale + (eff * 1.35) / Math.max(80, base)));
        } else {
          clockLayout.x = start.x + dx;
          clockLayout.y = start.y + dy;
        }
        applyClockLayout();
      };
      const end = () => {
        try { clockShellEl.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
        clockShellEl.removeEventListener('pointermove', move);
        clockShellEl.removeEventListener('pointerup', end);
        clockShellEl.removeEventListener('pointercancel', end);
        clockShellEl.classList.remove('is-dragging', 'is-resizing');
        document.body.classList.remove('cl-arranging');
        saveClockLayout();
      };
      clockShellEl.addEventListener('pointermove', move);
      clockShellEl.addEventListener('pointerup', end);
      clockShellEl.addEventListener('pointercancel', end);
    });
    clockShellEl.addEventListener('dblclick', (e) => {
      if (e.target.closest && e.target.closest('[data-cl-handle]')) return;
      resetClockLayout(true);
    });
    window.addEventListener('resize', () => { if (activeView === 'clock') applyClockLayout(); }, { passive: true });
  }

  /* Adaptive rendering performance governor */
  const perfStats = { frames: 0, start: 0, fps: 0, lowSecs: 0, goodSecs: 0 };
  function applyPerfMode() {
    const root = document.documentElement;
    const mode = ['auto', 'quality', 'lite'].includes(settings.perfMode) ? settings.perfMode : 'auto';
    root.dataset.perf = mode;
    if (mode !== 'auto') root.classList.remove('perf-lite');
    try { window.dispatchEvent(new CustomEvent('split-perf-changed', { detail: { mode, lite: mode === 'lite' || root.classList.contains('perf-lite') } })); } catch { /* ignore */ }
    document.querySelectorAll('[data-setting-perf]').forEach((b) => b.classList.toggle('is-active', b.dataset.settingPerf === mode));
  }
  function resetPerfStats() {
    perfStats.frames = 0; perfStats.start = 0; perfStats.lowSecs = 0; perfStats.goodSecs = 0; perfStats.fps = 0;
    document.documentElement.classList.remove('perf-lite');
    applyPerfMode();
    const r = document.getElementById('perf-fps-readout');
    if (r) r.textContent = 'Measuring...';
  }
  function perfLoop(t) {
    if (!perfStats.start) { perfStats.start = t; perfStats.frames = 0; return; }
    perfStats.frames += 1;
    const elapsed = t - perfStats.start;
    if (elapsed < 1000) return;
    const fps = Math.max(0, Math.round((perfStats.frames * 1000) / elapsed));
    perfStats.fps = fps; perfStats.frames = 0; perfStats.start = t;
    const readout = document.getElementById('perf-fps-readout');
    const mode = document.documentElement.dataset.perf || 'auto';
    const lite = document.documentElement.classList.contains('perf-lite') || mode === 'lite';
    if (readout) readout.textContent = `${fps} FPS measured - ${mode === 'auto' ? (lite ? 'Auto (Lite fallback active)' : 'Auto (full glass)') : mode === 'lite' ? 'Lite mode' : 'Quality mode'}`;
    try { window.dispatchEvent(new CustomEvent('split-perf-sample', { detail: { fps, mode, lite } })); } catch { /* ignore */ }
    if (mode !== 'auto') return;
    if (fps > 0 && fps < 42) {
      perfStats.lowSecs += 1; perfStats.goodSecs = 0;
      if (perfStats.lowSecs >= 2 && !document.documentElement.classList.contains('perf-lite')) {
        document.documentElement.classList.add('perf-lite');
        applyPerfMode();
        showToast('Performance mode: glass effects reduced automatically');
      }
    } else if (fps >= 55) {
      perfStats.goodSecs += 1; perfStats.lowSecs = 0;
      if (perfStats.goodSecs >= 15 && document.documentElement.classList.contains('perf-lite')) {
        document.documentElement.classList.remove('perf-lite');
        applyPerfMode();
      }
    } else {
      perfStats.lowSecs = 0;
    }
  }

  function applySettings() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.style = settings.style;
    root.style.setProperty('--stage-bg', settings.bgColor);
    root.style.setProperty('--card-bg', settings.cardColor);
    root.style.setProperty('--digit-color', settings.digitColor);
    root.style.setProperty('--clock-scale', String(settings.clockSize / 100));
    root.style.setProperty('--card-gap', `${settings.cardSpacing}px`);
    const designVars = [
      ['--digit-font', settings.designFont],
      ['--digit-weight', settings.designWeight],
      ['--card-radius', settings.designRadius != null && settings.designRadius !== '' ? `${Number(settings.designRadius)}px` : ''],
      ['--digit-glow', settings.designGlow],
      ['--digit-tracking', settings.designTracking],
      ['--accent', settings.designAccent],
    ];
    for (const [name, val] of designVars) {
      if (val !== undefined && val !== null && val !== '') root.style.setProperty(name, String(val));
      else root.style.removeProperty(name);
    }
    root.dataset.designFont = settings.designFont ? 'custom' : '';
    applyPerfMode();
    applyClockLayout();

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = settings.bgColor;

    /* Apply class flags to main & preview clocks */
    [mainClockEl, previewClockEl].forEach((el) => {
      el.classList.toggle('no-seconds', !settings.showSeconds);
      el.classList.toggle('no-ampm', settings.format24 || !settings.showAmPm);
      el.classList.toggle('hide-dividers', !settings.showColons);
    });

    /* World clock cards respect dividers & AM/PM visibility */
    document.querySelectorAll('.world-card .flip-clock').forEach((el) => {
      el.classList.toggle('no-ampm', settings.format24 || !settings.showAmPm);
      el.classList.toggle('hide-dividers', !settings.showColons);
    });

    /* Timer, stopwatch, focus divider visibility */
    document.querySelectorAll('#stopwatch-flip-clock, #timer-flip-clock, #focus-flip-clock').forEach((el) => {
      el.classList.toggle('hide-dividers', !settings.showColons);
    });

    mainClockDateEl.classList.toggle('is-hidden', !settings.showDate);

    /* Quick bar states */
    const qf = document.getElementById('quick-format');
    qf.textContent = settings.format24 ? '24H' : '12H';
    qf.setAttribute('aria-pressed', String(settings.format24));
    document.getElementById('quick-seconds').setAttribute('aria-pressed', String(settings.showSeconds));
    document.getElementById('quick-date').setAttribute('aria-pressed', String(settings.showDate));
    document.getElementById('quick-ampm').setAttribute('aria-pressed', String(settings.showAmPm));
    document.getElementById('quick-sound').setAttribute('aria-pressed', String(settings.tickSound));

    /* Sync Settings UI controls */
    document.querySelectorAll('[data-setting-theme]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.settingTheme === settings.theme);
    });
    document.querySelectorAll('[data-setting-style]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.settingStyle === settings.style);
    });
    document.querySelectorAll('[data-setting-format]').forEach((btn) => {
      const is24 = btn.dataset.settingFormat === '24';
      btn.classList.toggle('is-active', is24 === settings.format24);
    });

    document.getElementById('setting-bg-color').value = settings.bgColor;
    document.getElementById('setting-card-color').value = settings.cardColor;
    document.getElementById('setting-digit-color').value = settings.digitColor;

    ['bgColor', 'cardColor', 'digitColor'].forEach((target) => {
      document.querySelectorAll(`.swatch-strip[data-color-target="${target}"] .dot-swatch`).forEach((sw) => {
        sw.classList.toggle('is-active', sw.dataset.color.toLowerCase() === settings[target].toLowerCase());
      });
    });

    document.getElementById('setting-clock-size').value = String(settings.clockSize);
    document.getElementById('val-clock-size').textContent = `${settings.clockSize}%`;
    document.getElementById('setting-card-spacing').value = String(settings.cardSpacing);
    document.getElementById('val-card-spacing').textContent = `${settings.cardSpacing}px`;

    document.getElementById('setting-show-seconds').checked = settings.showSeconds;
    document.getElementById('setting-show-date').checked = settings.showDate;
    document.getElementById('setting-show-ampm').checked = settings.showAmPm;
    document.getElementById('setting-show-colons').checked = settings.showColons;
    document.getElementById('setting-tick-sound').checked = settings.tickSound;

    /* Immediately snap clocks to reflect format changes */
    const now = new Date();
    const parts = formatClockParts(now);
    mainClock.setTime(parts, false);
    previewClock.setTime(parts, false);
    updateWorldClocks(now, false);
    renderAlarms();
    updateAlarmIndicators();

    writeStore(STORE.settings, settings);
  }

  /* ─── Navigation ─── */
  function applyClockDesign(design) {
    if (!design || typeof design !== 'object') return false;
    const allowedStyles = ['classic', 'solari', 'minimal', 'brass', 'steel', 'glass'];
    settings.theme = design.theme === 'light' ? 'light' : 'dark';
    if (allowedStyles.includes(design.style)) settings.style = design.style;
    const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);
    settings.bgColor = hex(design.bgColor) || settings.bgColor;
    settings.cardColor = hex(design.cardColor) || settings.cardColor;
    settings.digitColor = hex(design.digitColor) || settings.digitColor;
    settings.designId = String(design.id || '');
    settings.designName = String(design.name || 'Custom design').slice(0, 80);
    settings.designFont = String(design.font || '').slice(0, 200);
    settings.designWeight = design.weight != null ? String(design.weight) : '';
    settings.designRadius = design.radius != null && Number.isFinite(Number(design.radius)) ? Math.max(0, Math.min(48, Number(design.radius))) : null;
    settings.designGlow = String(design.glow || '').slice(0, 160);
    settings.designTracking = String(design.tracking || '').slice(0, 24);
    settings.designAccent = hex(design.accent) || '';
    applySettings();
    try { window.dispatchEvent(new CustomEvent('split-design-applied', { detail: design })); } catch { /* ignore */ }
    return true;
  }

  function getClockDesign() {
    return {
      id: settings.designId || '', name: settings.designName || 'Default Studio',
      theme: settings.theme, style: settings.style,
      bgColor: settings.bgColor, cardColor: settings.cardColor, digitColor: settings.digitColor,
      font: settings.designFont || '', weight: settings.designWeight || '',
      radius: settings.designRadius, glow: settings.designGlow || '', tracking: settings.designTracking || '',
      accent: settings.designAccent || '',
    };
  }

  const VIEW_ORDER = ['clock', 'world', 'alarm', 'stopwatch', 'timer', 'focus', 'settings', 'widgets', 'wallpaper', 'calendar', 'designs'];

  function switchView(viewName) {
    if (!VIEW_ORDER.includes(viewName)) return;
    activeView = viewName;
    document.body.classList.toggle('on-clock', viewName === 'clock');
    document.body.classList.toggle('wg-view-active', viewName === 'widgets');

    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('is-active', v.id === `view-${viewName}`);
    });
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.nav === viewName);
    });

    if (viewName === 'world') updateWorldClocks(new Date(), false);
    if (viewName === 'settings') previewClock.setTime(formatClockParts(new Date()), false);
    if (viewName === 'alarm') renderAlarms();
    if (viewName === 'widgets' && window.SplitClock && window.SplitClock.Widgets) {
      window.SplitClock.Widgets.init();
    }
    if (viewName === 'wallpaper' && window.SplitClock && window.SplitClock.Wallpaper) {
      window.SplitClock.Wallpaper.init();
    }
    if (viewName === 'calendar' && window.SplitClockCalendar) {
      window.SplitClockCalendar.init();
    }
    if (viewName === 'designs' && window.SplitClockDesigns) {
      window.SplitClockDesigns.init();
    }
    window.SplitFrame?.wake();
  }

  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      switchView(el.dataset.nav);
    });
  });

  /* ─── Minimal Mode & Fullscreen ─── */
  function setMinimalMode(on) {
    document.body.classList.toggle('is-minimal', on);
    document.getElementById('btn-minimal-quick').classList.toggle('is-active', on);
    if (on) {
      switchView('clock');
      bumpPointerActivity();
    }
  }

  function toggleMinimalMode() {
    setMinimalMode(!document.body.classList.contains('is-minimal'));
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        showToast('Fullscreen was blocked by the browser.');
      });
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  document.addEventListener('fullscreenchange', () => {
    document.documentElement.classList.toggle('is-fullscreen', Boolean(document.fullscreenElement));
  });

  function bumpPointerActivity() {
    document.body.classList.remove('is-idle');
    document.body.classList.add('is-pointer-active');
    clearTimeout(idleTimer);
    clearTimeout(pointerTimer);
    pointerTimer = setTimeout(() => document.body.classList.remove('is-pointer-active'), 2400);
    idleTimer = setTimeout(() => document.body.classList.add('is-idle'), 3200);
  }

  ['pointermove', 'touchstart', 'keydown'].forEach((evt) => {
    window.addEventListener(evt, bumpPointerActivity, { passive: true });
  });

  document.getElementById('btn-theme-quick').addEventListener('click', () => {
    const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
    const pal = STYLE_PALETTES[nextTheme][settings.style];
    settings.theme = nextTheme;
    settings.bgColor = pal.bgColor;
    settings.cardColor = pal.cardColor;
    settings.digitColor = pal.digitColor;
    applySettings();
  });

  document.getElementById('btn-minimal-quick').addEventListener('click', toggleMinimalMode);
  document.getElementById('btn-minimal-exit').addEventListener('click', () => setMinimalMode(false));
  document.getElementById('btn-fullscreen-quick').addEventListener('click', toggleFullscreen);

  /* Quick Bar on Main Clock */
  document.getElementById('quick-format').addEventListener('click', () => {
    settings.format24 = !settings.format24;
    applySettings();
  });
  document.getElementById('quick-seconds').addEventListener('click', () => {
    settings.showSeconds = !settings.showSeconds;
    applySettings();
  });
  document.getElementById('quick-date').addEventListener('click', () => {
    settings.showDate = !settings.showDate;
    applySettings();
  });
  document.getElementById('quick-ampm').addEventListener('click', () => {
    settings.showAmPm = !settings.showAmPm;
    applySettings();
  });
  document.getElementById('quick-sound').addEventListener('click', () => {
    settings.tickSound = !settings.tickSound;
    if (settings.tickSound) AudioEngine.playFlipTick();
    applySettings();
  });

  /* ═══════════════════════════════════════════════════════
     2. WORLD CLOCK
     ═══════════════════════════════════════════════════════ */
  const worldGridEl = document.getElementById('world-grid');
  const worldEmptyEl = document.getElementById('world-empty');
  const worldWidgets = new Map();

  function getZoneParts(date, tz) {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour12: false,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const map = {};
      for (const p of fmt.formatToParts(date)) map[p.type] = p.value;
      let h24 = parseInt(map.hour, 10);
      if (h24 === 24) h24 = 0;
      return {
        h24,
        m: parseInt(map.minute, 10),
        s: parseInt(map.second, 10),
        dateLabel: `${map.weekday}, ${map.month} ${map.day}`,
      };
    } catch {
      return { h24: date.getHours(), m: date.getMinutes(), s: date.getSeconds(), dateLabel: '' };
    }
  }

  function getZoneOffsetMinutes(date, tz) {
    try {
      const utcStr = date.toLocaleString('en-US', { timeZone: 'UTC' });
      const tzStr = date.toLocaleString('en-US', { timeZone: tz });
      return Math.round((new Date(tzStr) - new Date(utcStr)) / 60000);
    } catch {
      return 0;
    }
  }

  function formatUtcOffset(mins) {
    const sign = mins >= 0 ? '+' : '-';
    const abs = Math.abs(mins);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return m ? `UTC${sign}${h}:${pad2(m)}` : `UTC${sign}${h}`;
  }

  function formatRelativeOffset(date, tz) {
    const targetMins = getZoneOffsetMinutes(date, tz);
    const localMins = -date.getTimezoneOffset();
    const diffMins = targetMins - localMins;
    if (diffMins === 0) return 'Same time';
    const sign = diffMins > 0 ? '+' : '-';
    const abs = Math.abs(diffMins);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const label = m ? `${sign}${h}h ${m}m` : `${sign}${h}h`;

    const localDay = date.toLocaleDateString('en-CA');
    const tzDay = date.toLocaleDateString('en-CA', { timeZone: tz });
    if (tzDay > localDay) return `${label} · Tomorrow`;
    if (tzDay < localDay) return `${label} · Yesterday`;
    return `${label} · Today`;
  }

  function renderWorldClockGrid() {
    worldWidgets.clear();
    worldGridEl.innerHTML = '';

    const list = [...worldCities]
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
      .filter((c) => worldFilter === 'all' || c.favorite);

    worldEmptyEl.hidden = list.length > 0;
    if (!list.length) return;

    const now = new Date();
    for (const entry of list) {
      const card = document.createElement('article');
      card.className = `world-card${entry.favorite ? ' is-favorite' : ''}`;
      card.dataset.id = entry.id;

      const zp = getZoneParts(now, entry.tz);
      const isDay = zp.h24 >= 6 && zp.h24 < 18;
      const offsetStr = formatUtcOffset(getZoneOffsetMinutes(now, entry.tz));
      const relStr = formatRelativeOffset(now, entry.tz);

      card.innerHTML = `
        <div class="world-card-head">
          <div class="world-city-info">
            <div class="world-city-row">
              <h3 class="world-city">${escapeHtml(entry.city)}</h3>
              <span class="day-badge${isDay ? '' : ' is-night'}" title="${isDay ? 'Daytime' : 'Nighttime'}">
                <svg class="icon"><use href="#${isDay ? 'i-sun' : 'i-moon'}"/></svg>
              </span>
            </div>
            <p class="world-region">${escapeHtml(entry.country)} · ${escapeHtml(entry.tz.replace(/_/g, ' '))}</p>
          </div>
          <div class="world-card-actions">
            <button type="button" class="card-icon-btn${entry.favorite ? ' is-fav' : ''}" data-action="fav" title="Toggle favorite" aria-label="Toggle favorite">
              <svg class="icon icon-xs"><use href="#i-star"/></svg>
            </button>
            <button type="button" class="card-icon-btn is-delete" data-action="remove" title="Remove city" aria-label="Remove city">
              <svg class="icon icon-xs"><use href="#i-trash"/></svg>
            </button>
          </div>
        </div>
        <div class="world-clock-wrap">
          <div class="flip-clock flip-clock-sm"></div>
        </div>
        <div class="world-card-foot">
          <span class="world-date">${escapeHtml(zp.dateLabel)}</span>
          <span class="world-offset">${escapeHtml(relStr)} · ${escapeHtml(offsetStr)}</span>
        </div>
      `;

      const clockContainer = card.querySelector('.flip-clock');
      clockContainer.classList.toggle('no-ampm', settings.format24 || !settings.showAmPm);
      clockContainer.classList.toggle('hide-dividers', !settings.showColons);
      const widget = new FlipClockWidget(clockContainer, {
        showHours: true,
        showMinutes: true,
        showSeconds: true,
        showAmPmBadge: true,
      });

      const h = settings.format24 ? zp.h24 : (zp.h24 % 12 || 12);
      widget.setTime({
        hours: pad2(h),
        minutes: pad2(zp.m),
        seconds: pad2(zp.s),
        ampm: zp.h24 >= 12 ? 'PM' : 'AM',
      }, false);

      worldWidgets.set(entry.id, {
        entry,
        widget,
        dateEl: card.querySelector('.world-date'),
        offsetEl: card.querySelector('.world-offset'),
        dayBadgeEl: card.querySelector('.day-badge'),
      });

      worldGridEl.appendChild(card);
    }
  }

  function updateWorldClocks(now, animate = true) {
    if (activeView !== 'world') return;
    for (const item of worldWidgets.values()) {
      const zp = getZoneParts(now, item.entry.tz);
      const h = settings.format24 ? zp.h24 : (zp.h24 % 12 || 12);
      item.widget.setTime({
        hours: pad2(h),
        minutes: pad2(zp.m),
        seconds: pad2(zp.s),
        ampm: zp.h24 >= 12 ? 'PM' : 'AM',
      }, animate);
      item.dateEl.textContent = zp.dateLabel;
      const isDay = zp.h24 >= 6 && zp.h24 < 18;
      item.dayBadgeEl.classList.toggle('is-night', !isDay);
      item.dayBadgeEl.innerHTML = `<svg class="icon"><use href="#${isDay ? 'i-sun' : 'i-moon'}"/></svg>`;
      item.offsetEl.textContent = `${formatRelativeOffset(now, item.entry.tz)} · ${formatUtcOffset(getZoneOffsetMinutes(now, item.entry.tz))}`;
    }
  }

  worldGridEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const card = btn.closest('.world-card');
    if (!card) return;
    const id = card.dataset.id;
    const idx = worldCities.findIndex((c) => c.id === id);
    if (idx === -1) return;

    if (btn.dataset.action === 'fav') {
      worldCities[idx].favorite = !worldCities[idx].favorite;
      writeStore(STORE.world, worldCities);
      renderWorldClockGrid();
      showToast(worldCities[idx].favorite ? `${worldCities[idx].city} pinned to favorites` : `${worldCities[idx].city} removed from favorites`);
    } else if (btn.dataset.action === 'remove') {
      const name = worldCities[idx].city;
      worldCities.splice(idx, 1);
      writeStore(STORE.world, worldCities);
      renderWorldClockGrid();
      showToast(`Removed ${name}`);
    }
  });

  document.querySelectorAll('[data-world-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      worldFilter = btn.dataset.worldFilter;
      document.querySelectorAll('[data-world-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderWorldClockGrid();
    });
  });

  /* Add City Modal & Search */
  const cityModal = document.getElementById('modal-city');
  const citySearchInput = document.getElementById('city-search-input');
  const cityResultsEl = document.getElementById('city-search-results');

  function openCityModal() {
    cityModal.hidden = false;
    citySearchInput.value = '';
    renderCityResults('');
    setTimeout(() => citySearchInput.focus(), 40);
  }

  function renderCityResults(query) {
    const q = query.trim().toLowerCase();
    const existing = new Set(worldCities.map((c) => `${c.city.toLowerCase()}|${c.tz}`));
    const matches = CITY_CATALOG.filter((c) => !q || c.search.includes(q)).slice(0, 40);
    const now = new Date();

    if (!matches.length) {
      cityResultsEl.innerHTML = '<div style="padding:24px;text-align:center;color:var(--ink-muted);font-size:13.5px;">No matching city or timezone found.</div>';
      return;
    }

    cityResultsEl.innerHTML = '';
    for (const c of matches) {
      const already = existing.has(`${c.city.toLowerCase()}|${c.tz}`);
      const zp = getZoneParts(now, c.tz);
      const timeStr = settings.format24
        ? `${pad2(zp.h24)}:${pad2(zp.m)}`
        : `${pad2(zp.h24 % 12 || 12)}:${pad2(zp.m)} ${zp.h24 >= 12 ? 'PM' : 'AM'}`;

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'city-result-row';
      row.disabled = already;
      row.innerHTML = `
        <div class="city-result-main">
          <div class="city-result-name">${escapeHtml(c.city)}</div>
          <div class="city-result-sub">${escapeHtml(c.country)} · ${escapeHtml(c.tz)}</div>
        </div>
        <div class="city-result-meta">
          <span>${escapeHtml(timeStr)}</span>
          <span>${already ? 'Added' : '+ Add'}</span>
        </div>
      `;
      row.addEventListener('click', () => {
        if (already) return;
        worldCities.push({ id: uid(), city: c.city, country: c.country, tz: c.tz, favorite: false });
        writeStore(STORE.world, worldCities);
        renderWorldClockGrid();
        cityModal.hidden = true;
        showToast(`Added ${c.city}`);
      });
      cityResultsEl.appendChild(row);
    }
  }

  document.getElementById('btn-open-city-modal').addEventListener('click', openCityModal);
  document.getElementById('btn-world-empty-add').addEventListener('click', openCityModal);
  citySearchInput.addEventListener('input', () => renderCityResults(citySearchInput.value));

  /* ═══════════════════════════════════════════════════════
     3. ALARMS
     ═══════════════════════════════════════════════════════ */
  const alarmListEl = document.getElementById('alarm-list');
  const alarmEmptyEl = document.getElementById('alarm-empty');
  const alarmSummaryEl = document.getElementById('alarm-summary-text');
  const navAlarmDot = document.getElementById('nav-alarm-dot');
  const mainAlarmPill = document.getElementById('main-clock-alarm-pill');
  const mainAlarmText = document.getElementById('main-clock-alarm-text');

  function populateSoundSelect(selectEl) {
    selectEl.innerHTML = SOUND_OPTIONS.map((s) => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('');
  }
  populateSoundSelect(document.getElementById('alarm-sound-select'));
  populateSoundSelect(document.getElementById('timer-sound-select'));

  function getNextAlarmDate(alarm, fromDate = new Date()) {
    if (!alarm.enabled) return null;
    if (alarm.snoozedUntil && alarm.snoozedUntil > fromDate.getTime()) {
      return new Date(alarm.snoozedUntil);
    }
    const base = new Date(fromDate);
    base.setSeconds(0, 0);

    for (let offset = 0; offset <= 7; offset++) {
      const candidate = new Date(base);
      candidate.setDate(base.getDate() + offset);
      candidate.setHours(alarm.hour, alarm.minute, 0, 0);
      if (candidate.getTime() <= fromDate.getTime()) continue;
      if (!alarm.repeatDays || alarm.repeatDays.length === 0 || alarm.repeatDays.includes(candidate.getDay())) {
        return candidate;
      }
    }
    return null;
  }

  function formatCountdownShort(ms) {
    const totalMin = Math.max(1, Math.ceil(ms / 60000));
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }

  function formatRepeatLabel(days) {
    if (!days || !days.length) return 'Once';
    if (days.length === 7) return 'Every day';
    const sorted = [...days].sort((a, b) => a - b);
    if (sorted.join(',') === '1,2,3,4,5') return 'Weekdays';
    if (sorted.join(',') === '0,6') return 'Weekends';
    return sorted.map((d) => WEEKDAYS_SHORT[d]).join(', ');
  }

  function formatAlarmTimeParts(hour, minute) {
    if (settings.format24) {
      return { text: `${pad2(hour)}:${pad2(minute)}`, ampm: '' };
    }
    return {
      text: `${pad2(hour % 12 || 12)}:${pad2(minute)}`,
      ampm: hour >= 12 ? 'PM' : 'AM',
    };
  }

  function updateAlarmIndicators() {
    const now = new Date();
    const enabled = alarms.filter((a) => a.enabled);
    navAlarmDot.hidden = enabled.length === 0;

    let soonest = null;
    let soonestAlarm = null;
    for (const a of enabled) {
      const d = getNextAlarmDate(a, now);
      if (d && (!soonest || d < soonest)) {
        soonest = d;
        soonestAlarm = a;
      }
    }

    if (soonest && soonestAlarm) {
      const t = formatAlarmTimeParts(soonest.getHours(), soonest.getMinutes());
      const str = `${t.text}${t.ampm ? ' ' + t.ampm : ''}`;
      mainAlarmPill.hidden = false;
      mainAlarmText.textContent = `Next alarm ${str} · in ${formatCountdownShort(soonest - now)}`;
      alarmSummaryEl.textContent = `${enabled.length} active · next alarm in ${formatCountdownShort(soonest - now)}`;
    } else {
      mainAlarmPill.hidden = true;
      alarmSummaryEl.textContent = alarms.length ? 'All alarms are paused.' : 'No active alarms scheduled.';
    }
  }

  function renderAlarms() {
    alarmListEl.innerHTML = '';
    alarmEmptyEl.hidden = alarms.length > 0;
    const now = new Date();

    const sorted = [...alarms].sort((a, b) => (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute));
    for (const alarm of sorted) {
      const tp = formatAlarmTimeParts(alarm.hour, alarm.minute);
      const next = getNextAlarmDate(alarm, now);
      const soundLabel = SOUND_OPTIONS.find((s) => s.id === alarm.sound)?.label || 'Soft Chime';

      const card = document.createElement('article');
      card.className = `alarm-card${alarm.enabled ? '' : ' is-disabled'}`;
      card.dataset.id = alarm.id;
      card.innerHTML = `
        <div class="alarm-left">
          <div class="alarm-time-badge">${escapeHtml(tp.text)}${tp.ampm ? `<small>${tp.ampm}</small>` : ''}</div>
          <div class="alarm-meta">
            <div class="alarm-label">${escapeHtml(alarm.label || 'Alarm')}</div>
            <div class="alarm-sub">
              <span>${escapeHtml(formatRepeatLabel(alarm.repeatDays))}</span>
              <span>· ${escapeHtml(soundLabel)}</span>
              ${next ? `<span class="alarm-countdown">· Rings in ${formatCountdownShort(next - now)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="alarm-right">
          <button type="button" class="card-icon-btn" data-alarm-action="edit" title="Edit alarm" aria-label="Edit alarm">
            <svg class="icon icon-xs"><use href="#i-edit"/></svg>
          </button>
          <button type="button" class="card-icon-btn is-delete" data-alarm-action="delete" title="Delete alarm" aria-label="Delete alarm">
            <svg class="icon icon-xs"><use href="#i-trash"/></svg>
          </button>
          <label class="inline-switch" aria-label="Toggle alarm">
            <input type="checkbox" data-alarm-toggle="${alarm.id}" ${alarm.enabled ? 'checked' : ''} />
            <span class="switch-track"></span>
          </label>
        </div>
      `;
      alarmListEl.appendChild(card);
    }

    updateAlarmIndicators();
  }

  /* Alarm Modal */
  const alarmModal = document.getElementById('modal-alarm');
  const alarmForm = document.getElementById('alarm-form');
  const alarmRepeatHint = document.getElementById('alarm-repeat-hint');
  let modalRepeatDays = [];

  function syncWeekdayButtons() {
    document.querySelectorAll('#alarm-weekday-picker button').forEach((btn) => {
      const d = Number(btn.dataset.day);
      btn.setAttribute('aria-pressed', String(modalRepeatDays.includes(d)));
    });
    alarmRepeatHint.textContent = formatRepeatLabel(modalRepeatDays) === 'Once'
      ? 'Rings once'
      : `Repeats: ${formatRepeatLabel(modalRepeatDays)}`;
  }

  function openAlarmModal(alarm = null) {
    document.getElementById('modal-alarm-title').textContent = alarm ? 'Edit Alarm' : 'New Alarm';
    document.getElementById('alarm-edit-id').value = alarm ? alarm.id : '';
    document.getElementById('alarm-time-input').value = alarm
      ? `${pad2(alarm.hour)}:${pad2(alarm.minute)}`
      : '07:00';
    document.getElementById('alarm-label-input').value = alarm ? alarm.label : '';
    document.getElementById('alarm-sound-select').value = alarm ? alarm.sound : 'chime';
    document.getElementById('alarm-snooze-select').value = String(alarm?.snoozeMin || 10);
    modalRepeatDays = alarm ? [...(alarm.repeatDays || [])] : [];
    syncWeekdayButtons();
    alarmModal.hidden = false;
  }

  document.getElementById('btn-open-alarm-modal').addEventListener('click', () => openAlarmModal());
  document.getElementById('btn-alarm-empty-add').addEventListener('click', () => openAlarmModal());

  document.querySelectorAll('#alarm-weekday-picker button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const day = Number(btn.dataset.day);
      const idx = modalRepeatDays.indexOf(day);
      if (idx === -1) modalRepeatDays.push(day);
      else modalRepeatDays.splice(idx, 1);
      syncWeekdayButtons();
    });
  });

  document.getElementById('btn-preview-alarm-sound').addEventListener('click', () => {
    AudioEngine.playSound(document.getElementById('alarm-sound-select').value);
  });

  alarmForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const editId = document.getElementById('alarm-edit-id').value;
    const [hh, mm] = document.getElementById('alarm-time-input').value.split(':').map(Number);
    const data = {
      hour: Number.isFinite(hh) ? hh : 7,
      minute: Number.isFinite(mm) ? mm : 0,
      label: document.getElementById('alarm-label-input').value.trim() || 'Alarm',
      repeatDays: [...modalRepeatDays].sort((a, b) => a - b),
      sound: document.getElementById('alarm-sound-select').value,
      snoozeMin: Number(document.getElementById('alarm-snooze-select').value) || 10,
      enabled: true,
      snoozedUntil: null,
    };

    if (editId) {
      const idx = alarms.findIndex((a) => a.id === editId);
      if (idx !== -1) alarms[idx] = { ...alarms[idx], ...data };
      showToast('Alarm updated');
    } else {
      alarms.push({ id: uid(), ...data });
      showToast('Alarm created');
    }

    writeStore(STORE.alarms, alarms);
    alarmModal.hidden = true;
    renderAlarms();
  });

  alarmListEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-alarm-action]');
    if (!btn) return;
    const card = btn.closest('.alarm-card');
    const id = card?.dataset.id;
    const alarm = alarms.find((a) => a.id === id);
    if (!alarm) return;

    if (btn.dataset.alarmAction === 'edit') {
      openAlarmModal(alarm);
    } else if (btn.dataset.alarmAction === 'delete') {
      alarms = alarms.filter((a) => a.id !== id);
      writeStore(STORE.alarms, alarms);
      renderAlarms();
      showToast('Alarm deleted');
    }
  });

  alarmListEl.addEventListener('change', (e) => {
    const toggle = e.target.closest('[data-alarm-toggle]');
    if (!toggle) return;
    const alarm = alarms.find((a) => a.id === toggle.dataset.alarmToggle);
    if (!alarm) return;
    alarm.enabled = toggle.checked;
    alarm.snoozedUntil = null;
    writeStore(STORE.alarms, alarms);
    renderAlarms();
  });

  document.getElementById('btn-alarm-notify').addEventListener('click', () => {
    if (!('Notification' in window)) {
      showToast('Browser notifications are not supported.');
      return;
    }
    if (Notification.permission === 'granted') {
      showToast('Desktop alerts are already enabled.');
      return;
    }
    Notification.requestPermission().then((perm) => {
      showToast(perm === 'granted' ? 'Desktop alerts enabled!' : 'Notifications were blocked.');
    });
  });

  function checkAlarms(now) {
    const keyBase = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    const msNow = now.getTime();

    for (const alarm of alarms) {
      if (!alarm.enabled) continue;

      /* Snoozed alarm check */
      if (alarm.snoozedUntil && msNow >= alarm.snoozedUntil) {
        alarm.snoozedUntil = null;
        writeStore(STORE.alarms, alarms);
        triggerRinging({
          kind: 'alarm',
          alarmId: alarm.id,
          label: alarm.label || 'Alarm',
          sound: alarm.sound,
          snoozeMin: alarm.snoozeMin || 10,
          timeText: `${formatAlarmTimeParts(now.getHours(), now.getMinutes()).text}`,
        });
        return;
      }

      /* Regular schedule check */
      const fireKey = `${alarm.id}@${keyBase}`;
      if (
        alarm.hour === now.getHours() &&
        alarm.minute === now.getMinutes() &&
        now.getSeconds() === 0 &&
        !activeAlarmFiredKeys.has(fireKey)
      ) {
        const matchesDay = !alarm.repeatDays || alarm.repeatDays.length === 0 || alarm.repeatDays.includes(now.getDay());
        if (matchesDay) {
          activeAlarmFiredKeys.add(fireKey);
          const tp = formatAlarmTimeParts(alarm.hour, alarm.minute);
          triggerRinging({
            kind: 'alarm',
            alarmId: alarm.id,
            label: alarm.label || 'Alarm',
            sound: alarm.sound,
            snoozeMin: alarm.snoozeMin || 10,
            timeText: `${tp.text}${tp.ampm ? ' ' + tp.ampm : ''}`,
          });
          return;
        }
      }
    }

    if (now.getSeconds() === 0) updateAlarmIndicators();
  }

  /* ─── Fullscreen Ringing Overlay ─── */
  const ringOverlay = document.getElementById('ring-overlay');
  const ringKindLabel = document.getElementById('ring-kind-label');
  const ringTimeDisplay = document.getElementById('ring-time-display');
  const ringTitle = document.getElementById('ring-title');
  const ringSnoozeBtn = document.getElementById('ring-snooze-btn');
  const ringDismissBtn = document.getElementById('ring-dismiss-btn');

  function triggerRinging(info) {
    activeRing = info;
    ringKindLabel.textContent = info.kind === 'alarm' ? 'Alarm' : info.kind === 'timer' ? 'Timer Complete' : 'Session Complete';
    ringTimeDisplay.textContent = info.timeText || '00:00';
    ringTitle.textContent = info.label || 'Time is up';

    if (info.kind === 'alarm') {
      ringSnoozeBtn.hidden = false;
      ringSnoozeBtn.textContent = `Snooze ${info.snoozeMin || 10}m`;
    } else if (info.kind === 'timer') {
      ringSnoozeBtn.hidden = false;
      ringSnoozeBtn.textContent = '+1 min';
    } else {
      ringSnoozeBtn.hidden = true;
    }

    ringOverlay.hidden = false;
    AudioEngine.startLoop(info.sound || 'chime');
    sendNotification(ringKindLabel.textContent, ringTitle.textContent);
  }

  function dismissRinging() {
    AudioEngine.stopLoop();
    ringOverlay.hidden = true;
    if (activeRing?.kind === 'alarm' && activeRing.alarmId) {
      const alarm = alarms.find((a) => a.id === activeRing.alarmId);
      if (alarm && (!alarm.repeatDays || alarm.repeatDays.length === 0)) {
        alarm.enabled = false;
        alarm.snoozedUntil = null;
        writeStore(STORE.alarms, alarms);
      }
      renderAlarms();
    }
    activeRing = null;
  }

  ringDismissBtn.addEventListener('click', dismissRinging);
  ringSnoozeBtn.addEventListener('click', () => {
    if (!activeRing) return;
    AudioEngine.stopLoop();
    ringOverlay.hidden = true;

    if (activeRing.kind === 'alarm' && activeRing.alarmId) {
      const alarm = alarms.find((a) => a.id === activeRing.alarmId);
      if (alarm) {
        const mins = activeRing.snoozeMin || 10;
        alarm.snoozedUntil = Date.now() + mins * 60000;
        writeStore(STORE.alarms, alarms);
        renderAlarms();
        showToast(`Snoozed for ${mins} minutes`);
      }
    } else if (activeRing.kind === 'timer') {
      timerRemainingMs = 60000;
      timerTotalMs = 60000;
      startTimer();
    }
    activeRing = null;
  });

  /* ═══════════════════════════════════════════════════════
     4. STOPWATCH (performance.now() precision)
     ═══════════════════════════════════════════════════════ */
  const swStartBtn = document.getElementById('sw-start-btn');
  const swStartLabel = document.getElementById('sw-start-label');
  const swLapBtn = document.getElementById('sw-lap-btn');
  const swResetBtn = document.getElementById('sw-reset-btn');
  const swMsDigits = document.getElementById('stopwatch-ms-digits');
  const swLapPanel = document.getElementById('sw-lap-panel');
  const swLapList = document.getElementById('sw-lap-list');
  const swLapCount = document.getElementById('sw-lap-count');

  let swRunning = false;
  let swStartPerf = 0;
  let swAccumulated = 0;
  let swRafId = null;
  let swLaps = [];
  let swLastWholeSec = -1;

  function getSwElapsed() {
    return swAccumulated + (swRunning ? performance.now() - swStartPerf : 0);
  }

  function formatDuration(ms, showMs = true) {
    const totalMs = Math.max(0, Math.floor(ms));
    const h = Math.floor(totalMs / 3600000);
    const m = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const rem = totalMs % 1000;
    const base = h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
    return showMs ? `${base}.${pad3(rem)}` : base;
  }

  function updateSwDisplay(animate = true) {
    const elapsed = getSwElapsed();
    const wholeSec = Math.floor(elapsed / 1000);
    const ms = Math.floor(elapsed % 1000);
    swMsDigits.textContent = pad3(ms);

    if (wholeSec !== swLastWholeSec) {
      swLastWholeSec = wholeSec;
      const h = Math.floor(wholeSec / 3600);
      const m = Math.floor((wholeSec % 3600) / 60);
      const s = wholeSec % 60;
      const didFlip = stopwatchClock.setTime({ hours: pad2(h), minutes: pad2(m), seconds: pad2(s) }, animate);
      if (didFlip && settings.tickSound && activeView === 'stopwatch') {
        AudioEngine.playFlipTick();
      }
    }
  }

  function swTick() {
    if (!swRunning) return;
    updateSwDisplay(true);
    swRafId = requestAnimationFrame(swTick);
  }

  function toggleStopwatch() {
    if (swRunning) {
      swAccumulated += performance.now() - swStartPerf;
      swRunning = false;
      cancelAnimationFrame(swRafId);
      swStartBtn.classList.remove('is-running');
      swStartLabel.textContent = 'Resume';
      swLapBtn.disabled = true;
      updateSwDisplay(false);
    } else {
      swStartPerf = performance.now();
      swRunning = true;
      swStartBtn.classList.add('is-running');
      swStartLabel.textContent = 'Pause';
      swLapBtn.disabled = false;
      swResetBtn.disabled = false;
      swTick();
    }
  }

  function resetStopwatch() {
    swRunning = false;
    cancelAnimationFrame(swRafId);
    swAccumulated = 0;
    swLaps = [];
    swLastWholeSec = -1;
    swStartBtn.classList.remove('is-running');
    swStartLabel.textContent = 'Start';
    swLapBtn.disabled = true;
    swResetBtn.disabled = true;
    swMsDigits.textContent = '000';
    stopwatchClock.setTime({ hours: '00', minutes: '00', seconds: '00' }, true);
    renderLaps();
  }

  function recordLap() {
    if (!swRunning) return;
    const total = getSwElapsed();
    const prevTotal = swLaps.length ? swLaps[swLaps.length - 1].total : 0;
    swLaps.push({ num: swLaps.length + 1, split: total - prevTotal, total });
    renderLaps();
  }

  function renderLaps() {
    swLapPanel.hidden = swLaps.length === 0;
    swLapCount.textContent = String(swLaps.length);
    if (!swLaps.length) {
      swLapList.innerHTML = '';
      return;
    }

    let minSplit = Infinity;
    let maxSplit = -Infinity;
    if (swLaps.length >= 2) {
      for (const l of swLaps) {
        if (l.split < minSplit) minSplit = l.split;
        if (l.split > maxSplit) maxSplit = l.split;
      }
    }

    swLapList.innerHTML = [...swLaps].reverse().map((l) => {
      let cls = 'lap-row';
      if (swLaps.length >= 2) {
        if (l.split === minSplit) cls += ' is-fastest';
        else if (l.split === maxSplit) cls += ' is-slowest';
      }
      return `
        <div class="${cls}">
          <span class="lap-num">#${pad2(l.num)}</span>
          <span>${formatDuration(l.split)}</span>
          <span>${formatDuration(l.total)}</span>
        </div>
      `;
    }).join('');
  }

  swStartBtn.addEventListener('click', toggleStopwatch);
  swResetBtn.addEventListener('click', resetStopwatch);
  swLapBtn.addEventListener('click', recordLap);
  document.getElementById('sw-copy-laps').addEventListener('click', () => {
    const text = swLaps.map((l) => `Lap ${pad2(l.num)}  Split ${formatDuration(l.split)}  Total ${formatDuration(l.total)}`).join('\n');
    navigator.clipboard?.writeText(text).then(() => showToast('Laps copied to clipboard')).catch(() => showToast('Could not copy laps'));
  });

  stopwatchClock.setTime({ hours: '00', minutes: '00', seconds: '00' }, false);

  /* ═══════════════════════════════════════════════════════
     5. COUNTDOWN TIMER
     ═══════════════════════════════════════════════════════ */
  const timerInputH = document.getElementById('timer-input-h');
  const timerInputM = document.getElementById('timer-input-m');
  const timerInputS = document.getElementById('timer-input-s');
  const timerSetupEl = document.getElementById('timer-setup');
  const timerStartBtn = document.getElementById('timer-start-btn');
  const timerStartLabel = document.getElementById('timer-start-label');
  const timerResetBtn = document.getElementById('timer-reset-btn');
  const timerAddMinBtn = document.getElementById('timer-add-min-btn');
  const timerProgressFill = document.getElementById('timer-progress-fill');
  const timerStatusLabel = document.getElementById('timer-status-label');
  const timerLabelInput = document.getElementById('timer-label-input');
  const timerSoundSelect = document.getElementById('timer-sound-select');

  let timerTotalMs = 5 * 60 * 1000;
  let timerRemainingMs = timerTotalMs;
  let timerEndTs = 0;
  let timerRunning = false;
  let timerInterval = null;
  let timerLastSec = -1;

  function readTimerInputsMs() {
    const h = Math.max(0, Math.min(99, parseInt(timerInputH.value, 10) || 0));
    const m = Math.max(0, Math.min(59, parseInt(timerInputM.value, 10) || 0));
    const s = Math.max(0, Math.min(59, parseInt(timerInputS.value, 10) || 0));
    timerInputH.value = String(h);
    timerInputM.value = String(m);
    timerInputS.value = String(s);
    return (h * 3600 + m * 60 + s) * 1000;
  }

  function writeTimerInputsFromMs(ms) {
    const sec = Math.round(ms / 1000);
    timerInputH.value = String(Math.floor(sec / 3600));
    timerInputM.value = String(Math.floor((sec % 3600) / 60));
    timerInputS.value = String(sec % 60);
  }

  function updateTimerDisplay(ms, animate = true) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (sec !== timerLastSec || !animate) {
      timerLastSec = sec;
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      const flipped = timerClock.setTime({ hours: pad2(h), minutes: pad2(m), seconds: pad2(s) }, animate);
      if (flipped && settings.tickSound && activeView === 'timer' && timerRunning) {
        AudioEngine.playFlipTick();
      }
    }
    const pct = timerTotalMs > 0 ? Math.max(0, Math.min(1, ms / timerTotalMs)) : 0;
    timerProgressFill.style.transform = `scaleX(${pct})`;
  }

  function syncPresetActive(sec) {
    document.querySelectorAll('.preset-chip').forEach((chip) => {
      chip.classList.toggle('is-active', Number(chip.dataset.preset) === sec);
    });
  }

  function startTimer() {
    if (timerRemainingMs <= 0) {
      timerTotalMs = readTimerInputsMs();
      timerRemainingMs = timerTotalMs;
    }
    if (timerRemainingMs <= 0) {
      showToast('Set a duration greater than 0 seconds.');
      return;
    }
    timerRunning = true;
    timerEndTs = Date.now() + timerRemainingMs;
    timerStartBtn.classList.add('is-running');
    timerStartLabel.textContent = 'Pause';
    timerSetupEl.classList.add('is-running');
    timerAddMinBtn.hidden = false;
    timerStatusLabel.textContent = timerLabelInput.value.trim() || 'Running';

    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const rem = timerEndTs - Date.now();
      if (rem <= 0) {
        clearInterval(timerInterval);
        timerRunning = false;
        timerRemainingMs = 0;
        updateTimerDisplay(0, true);
        timerStartBtn.classList.remove('is-running');
        timerStartLabel.textContent = 'Start';
        timerSetupEl.classList.remove('is-running');
        timerAddMinBtn.hidden = true;
        timerStatusLabel.textContent = 'Countdown Timer';
        triggerRinging({
          kind: 'timer',
          label: timerLabelInput.value.trim() || 'Countdown finished!',
          sound: timerSoundSelect.value || 'chime',
          timeText: '00:00',
        });
        return;
      }
      timerRemainingMs = rem;
      updateTimerDisplay(rem, true);
    }, 100);
  }

  function pauseTimer() {
    clearInterval(timerInterval);
    timerRemainingMs = Math.max(0, timerEndTs - Date.now());
    timerRunning = false;
    timerStartBtn.classList.remove('is-running');
    timerStartLabel.textContent = 'Resume';
    timerStatusLabel.textContent = 'Paused';
    updateTimerDisplay(timerRemainingMs, false);
  }

  function resetTimer() {
    clearInterval(timerInterval);
    timerRunning = false;
    timerTotalMs = readTimerInputsMs();
    timerRemainingMs = timerTotalMs;
    timerLastSec = -1;
    timerStartBtn.classList.remove('is-running');
    timerStartLabel.textContent = 'Start';
    timerSetupEl.classList.remove('is-running');
    timerAddMinBtn.hidden = true;
    timerStatusLabel.textContent = 'Countdown Timer';
    updateTimerDisplay(timerRemainingMs, true);
  }

  timerStartBtn.addEventListener('click', () => (timerRunning ? pauseTimer() : startTimer()));
  timerResetBtn.addEventListener('click', resetTimer);
  timerAddMinBtn.addEventListener('click', () => {
    timerTotalMs += 60000;
    timerRemainingMs += 60000;
    if (timerRunning) timerEndTs += 60000;
    updateTimerDisplay(timerRemainingMs, true);
    showToast('Added 1 minute');
  });

  [timerInputH, timerInputM, timerInputS].forEach((inp) => {
    inp.addEventListener('input', () => {
      if (timerRunning) return;
      timerTotalMs = readTimerInputsMs();
      timerRemainingMs = timerTotalMs;
      syncPresetActive(Math.round(timerTotalMs / 1000));
      updateTimerDisplay(timerRemainingMs, true);
    });
  });

  document.querySelectorAll('[data-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (timerRunning) return;
      const target = btn.dataset.step;
      const dir = Number(btn.dataset.dir);
      const inp = target === 'timer-h' ? timerInputH : target === 'timer-m' ? timerInputM : timerInputS;
      const max = target === 'timer-h' ? 99 : 59;
      let val = (parseInt(inp.value, 10) || 0) + dir;
      if (val < 0) val = max;
      if (val > max) val = 0;
      inp.value = String(val);
      timerTotalMs = readTimerInputsMs();
      timerRemainingMs = timerTotalMs;
      syncPresetActive(Math.round(timerTotalMs / 1000));
      updateTimerDisplay(timerRemainingMs, true);
    });
  });

  document.querySelectorAll('.preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (timerRunning) return;
      const sec = Number(chip.dataset.preset);
      writeTimerInputsFromMs(sec * 1000);
      timerTotalMs = sec * 1000;
      timerRemainingMs = timerTotalMs;
      syncPresetActive(sec);
      updateTimerDisplay(timerRemainingMs, true);
    });
  });

  updateTimerDisplay(timerRemainingMs, false);

  /* ═══════════════════════════════════════════════════════
     6. POMODORO FOCUS
     ═══════════════════════════════════════════════════════ */
  const focusStartBtn = document.getElementById('focus-start-btn');
  const focusStartLabel = document.getElementById('focus-start-label');
  const focusResetBtn = document.getElementById('focus-reset-btn');
  const focusSkipBtn = document.getElementById('focus-skip-btn');
  const focusProgressFill = document.getElementById('focus-progress-fill');
  const focusCycleDots = document.getElementById('focus-cycle-dots');
  const focusCounterLabel = document.getElementById('focus-counter-label');
  const focusAutoStart = document.getElementById('focus-auto-start');
  const focusDurFocus = document.getElementById('focus-dur-focus');
  const focusDurShort = document.getElementById('focus-dur-short');
  const focusDurLong = document.getElementById('focus-dur-long');
  const focusDurRounds = document.getElementById('focus-dur-rounds');

  let focusMode = 'focus'; /* 'focus' | 'short' | 'long' */
  let focusTotalMs = focusData.durations.focus * 60000;
  let focusRemainingMs = focusTotalMs;
  let focusEndTs = 0;
  let focusRunning = false;
  let focusInterval = null;
  let focusLastSec = -1;

  function saveFocusData() {
    focusData.dateKey = todayKey();
    writeStore(STORE.focus, focusData);
  }

  function renderFocusStats() {
    focusDurFocus.value = String(focusData.durations.focus);
    focusDurShort.value = String(focusData.durations.short);
    focusDurLong.value = String(focusData.durations.long);
    focusDurRounds.value = String(focusData.durations.rounds);
    focusAutoStart.checked = focusData.autoStart;

    const rounds = focusData.durations.rounds;
    const filled = focusData.cycleCount % rounds;
    focusCycleDots.innerHTML = Array.from({ length: rounds }, (_, i) =>
      `<span class="cycle-dot${i < filled ? ' is-done' : ''}"></span>`
    ).join('');

    const n = focusData.completedToday;
    focusCounterLabel.textContent = `${n} focus session${n === 1 ? '' : 's'} completed today`;
  }

  function updateFocusDisplay(ms, animate = true) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (sec !== focusLastSec || !animate) {
      focusLastSec = sec;
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      const flipped = focusClock.setTime({ minutes: pad2(m), seconds: pad2(s) }, animate);
      if (flipped && settings.tickSound && activeView === 'focus' && focusRunning) {
        AudioEngine.playFlipTick();
      }
    }
    const pct = focusTotalMs > 0 ? Math.max(0, Math.min(1, ms / focusTotalMs)) : 0;
    focusProgressFill.style.transform = `scaleX(${pct})`;
  }

  function setFocusMode(mode, animate = true) {
    clearInterval(focusInterval);
    focusRunning = false;
    focusMode = mode;
    focusTotalMs = focusData.durations[mode] * 60000;
    focusRemainingMs = focusTotalMs;
    focusLastSec = -1;
    focusStartBtn.classList.remove('is-running');
    focusStartLabel.textContent = mode === 'focus' ? 'Start Focus' : 'Start Break';
    document.querySelectorAll('[data-focus-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.focusMode === mode);
    });
    updateFocusDisplay(focusRemainingMs, animate);
  }

  function completeFocusPhase(autoAdvance = false) {
    const wasFocus = focusMode === 'focus';
    let nextMode = 'focus';
    if (wasFocus) {
      focusData.completedToday += 1;
      focusData.cycleCount += 1;
      saveFocusData();
      renderFocusStats();
      nextMode = (focusData.cycleCount % focusData.durations.rounds === 0) ? 'long' : 'short';
    }

    setFocusMode(nextMode, true);
    if (!autoAdvance) {
      triggerRinging({
        kind: 'focus',
        label: wasFocus
          ? (nextMode === 'long' ? 'Focus done! Time for a long break.' : 'Focus done! Take a short break.')
          : 'Break finished. Ready to focus!',
        sound: 'harp',
        timeText: pad2(focusData.durations[nextMode]) + ':00',
      });
    }
    if (focusData.autoStart && !autoAdvance) {
      startFocus();
    }
  }

  function startFocus() {
    focusRunning = true;
    focusEndTs = Date.now() + focusRemainingMs;
    focusStartBtn.classList.add('is-running');
    focusStartLabel.textContent = 'Pause';
    clearInterval(focusInterval);
    focusInterval = setInterval(() => {
      const rem = focusEndTs - Date.now();
      if (rem <= 0) {
        clearInterval(focusInterval);
        focusRemainingMs = 0;
        updateFocusDisplay(0, true);
        completeFocusPhase(false);
        return;
      }
      focusRemainingMs = rem;
      updateFocusDisplay(rem, true);
    }, 100);
  }

  function pauseFocus() {
    clearInterval(focusInterval);
    focusRemainingMs = Math.max(0, focusEndTs - Date.now());
    focusRunning = false;
    focusStartBtn.classList.remove('is-running');
    focusStartLabel.textContent = 'Resume';
    updateFocusDisplay(focusRemainingMs, false);
  }

  focusStartBtn.addEventListener('click', () => (focusRunning ? pauseFocus() : startFocus()));
  focusResetBtn.addEventListener('click', () => setFocusMode(focusMode, true));
  focusSkipBtn.addEventListener('click', () => completeFocusPhase(true));

  document.querySelectorAll('[data-focus-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setFocusMode(btn.dataset.focusMode, true));
  });

  function bindFocusDur(el, key, min, max) {
    el.addEventListener('change', () => {
      const val = Math.max(min, Math.min(max, parseInt(el.value, 10) || min));
      focusData.durations[key] = val;
      el.value = String(val);
      saveFocusData();
      renderFocusStats();
      if (!focusRunning && key === focusMode) {
        setFocusMode(focusMode, true);
      }
    });
  }

  bindFocusDur(focusDurFocus, 'focus', 1, 120);
  bindFocusDur(focusDurShort, 'short', 1, 60);
  bindFocusDur(focusDurLong, 'long', 1, 90);
  bindFocusDur(focusDurRounds, 'rounds', 2, 12);

  focusAutoStart.addEventListener('change', () => {
    focusData.autoStart = focusAutoStart.checked;
    saveFocusData();
  });

  renderFocusStats();
  setFocusMode('focus', false);

  /* ═══════════════════════════════════════════════════════
     7. SETTINGS CONTROLS
     ═══════════════════════════════════════════════════════ */
  document.querySelectorAll('[data-setting-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTheme = btn.dataset.settingTheme;
      const pal = STYLE_PALETTES[nextTheme][settings.style];
      settings.theme = nextTheme;
      settings.bgColor = pal.bgColor;
      settings.cardColor = pal.cardColor;
      settings.digitColor = pal.digitColor;
      applySettings();
    });
  });

  document.querySelectorAll('[data-setting-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const style = btn.dataset.settingStyle;
      const pal = STYLE_PALETTES[settings.theme][style];
      settings.style = style;
      settings.bgColor = pal.bgColor;
      settings.cardColor = pal.cardColor;
      settings.digitColor = pal.digitColor;
      applySettings();
    });
  });

  document.querySelectorAll('[data-setting-format]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.format24 = btn.dataset.settingFormat === '24';
      applySettings();
    });
  });

  function bindColorInput(id, key) {
    document.getElementById(id).addEventListener('input', (e) => {
      settings[key] = e.target.value;
      applySettings();
    });
  }
  bindColorInput('setting-bg-color', 'bgColor');
  bindColorInput('setting-card-color', 'cardColor');
  bindColorInput('setting-digit-color', 'digitColor');

  document.querySelectorAll('.swatch-strip .dot-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      const key = sw.closest('.swatch-strip').dataset.colorTarget;
      settings[key] = sw.dataset.color;
      applySettings();
    });
  });

  document.getElementById('setting-clock-size').addEventListener('input', (e) => {
    settings.clockSize = Number(e.target.value);
    applySettings();
  });

  document.getElementById('setting-card-spacing').addEventListener('input', (e) => {
    settings.cardSpacing = Number(e.target.value);
    applySettings();
  });

  document.getElementById('setting-show-seconds').addEventListener('change', (e) => {
    settings.showSeconds = e.target.checked;
    applySettings();
  });
  document.getElementById('setting-show-date').addEventListener('change', (e) => {
    settings.showDate = e.target.checked;
    applySettings();
  });
  document.getElementById('setting-show-ampm').addEventListener('change', (e) => {
    settings.showAmPm = e.target.checked;
    applySettings();
  });
  document.getElementById('setting-show-colons').addEventListener('change', (e) => {
    settings.showColons = e.target.checked;
    applySettings();
  });
  document.getElementById('setting-tick-sound').addEventListener('change', (e) => {
    settings.tickSound = e.target.checked;
    if (settings.tickSound) AudioEngine.playFlipTick();
    applySettings();
  });

  document.querySelectorAll('[data-setting-perf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.perfMode = btn.dataset.settingPerf;
      resetPerfStats();
      applySettings();
      writeStore(STORE.settings, settings);
      showToast('Rendering mode: ' + (settings.perfMode === 'auto' ? 'Auto' : settings.perfMode === 'lite' ? 'Lite' : 'Quality'));
    });
  });
  document.querySelectorAll('[data-perf-action="reset"]').forEach((btn) => {
    btn.addEventListener('click', () => { resetPerfStats(); showToast('Performance statistics reset'); });
  });
  const btnResetLayout = document.getElementById('btn-reset-clock-layout');
  if (btnResetLayout) btnResetLayout.addEventListener('click', () => resetClockLayout(true));

  document.getElementById('btn-settings-fullscreen').addEventListener('click', toggleFullscreen);
  document.getElementById('btn-settings-minimal').addEventListener('click', toggleMinimalMode);
  document.getElementById('btn-reset-settings').addEventListener('click', () => {
    settings = { ...DEFAULT_SETTINGS };
    resetClockLayout(false);
    applySettings();
    try { window.dispatchEvent(new CustomEvent('split-design-applied', { detail: null })); } catch { /* ignore */ }
    showToast('Settings reset to defaults');
  });

  /* ─── Modal Closing ─── */
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = document.getElementById(btn.dataset.closeModal);
      if (m) m.hidden = true;
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  /* ─── Keyboard Shortcuts ─── */
  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const k = e.key.toLowerCase();

    if (k === 'escape') {
      if (!ringOverlay.hidden) return; /* require explicit snooze/dismiss */
      if (!cityModal.hidden) { cityModal.hidden = true; return; }
      if (!alarmModal.hidden) { alarmModal.hidden = true; return; }
      if (document.body.classList.contains('is-minimal')) { setMinimalMode(false); return; }
      return;
    }

    if (k >= '1' && k <= '9') {
      switchView(VIEW_ORDER[Number(k) - 1]);
      return;
    }
    if (k === '0') { switchView('calendar'); return; }
    if (k === 'd') { switchView('designs'); return; }

    if (e.code === 'Space') {
      if (activeView === 'stopwatch') { e.preventDefault(); toggleStopwatch(); }
      else if (activeView === 'timer') { e.preventDefault(); timerRunning ? pauseTimer() : startTimer(); }
      else if (activeView === 'focus') { e.preventDefault(); focusRunning ? pauseFocus() : startFocus(); }
      return;
    }

    if (k === 'l' && activeView === 'stopwatch') { recordLap(); return; }
    if (k === 'r') {
      if (activeView === 'stopwatch') resetStopwatch();
      else if (activeView === 'timer') resetTimer();
      else if (activeView === 'focus') setFocusMode(focusMode, true);
      return;
    }
    if (k === 'f') { toggleFullscreen(); return; }
    if (k === 'm') { toggleMinimalMode(); return; }
    if (k === 's') { settings.showSeconds = !settings.showSeconds; applySettings(); return; }
    if (k === 't') {
      const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';
      const pal = STYLE_PALETTES[nextTheme][settings.style];
      settings.theme = nextTheme;
      settings.bgColor = pal.bgColor;
      settings.cardColor = pal.cardColor;
      settings.digitColor = pal.digitColor;
      applySettings();
    }
  });

  /* ═══════════════════════════════════════════════════════
     MASTER REAL-TIME SYNCHRONIZED CLOCK LOOP
     ═══════════════════════════════════════════════════════ */
  let masterTickTimer = null;

  function syncAllClocks(animate = true) {
    const now = new Date();
    const parts = formatClockParts(now);

    const mainFlipped = mainClock.setTime(parts, animate);
    if (activeView === 'settings') {
      previewClock.setTime(parts, animate);
    }

    if (animate && mainFlipped && settings.tickSound && activeView === 'clock') {
      AudioEngine.playFlipTick();
    }

    mainClockDateEl.textContent = formatDateLine(now);
    updateWorldClocks(now, animate);
    checkAlarms(now);

    /* Update document title softly when running timers/focus */
    if (timerRunning) {
      document.title = `${formatDuration(timerRemainingMs, false)} — Timer · SPLIT`;
    } else if (focusRunning) {
      document.title = `${formatDuration(focusRemainingMs, false)} — Focus · SPLIT`;
    } else if (activeView === 'clock') {
      document.title = `${parts.hours}:${parts.minutes}${settings.showSeconds ? ':' + parts.seconds : ''}${parts.ampm ? ' ' + parts.ampm : ''} — SPLIT`;
    } else {
      document.title = 'SPLIT — Flip Clock';
    }
  }

  function scheduleNextTick() {
    clearTimeout(masterTickTimer);
    const msToNextSecond = 1000 - (Date.now() % 1000) + 12;
    masterTickTimer = setTimeout(() => {
      syncAllClocks(true);
      scheduleNextTick();
    }, msToNextSecond);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      perfStats.start = 0;
      perfStats.frames = 0;
      return;
    }
    syncAllClocks(false);
    if (timerRunning) updateTimerDisplay(Math.max(0, timerEndTs - Date.now()), false);
    if (focusRunning) updateFocusDisplay(Math.max(0, focusEndTs - Date.now()), false);
    scheduleNextTick();
  });

  function dismissBootSplash() {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.documentElement.classList.add('app-ready');
    }));
  }

  /* ─── Boot ─── */
  document.body.classList.add('on-clock');
  installClockLayoutControls();
  renderWorldClockGrid();
  applySettings();
  syncAllClocks(false);
  scheduleNextTick();
  window.SplitFrame.add('perf', perfLoop, () => true);
  if (document.readyState === 'complete') dismissBootSplash();
  else window.addEventListener('load', dismissBootSplash, { once: true });

  /* ─── Host API for the widget + wallpaper system (widgets.js) ───
     Shared services only — the flip clock itself stays owned
     by this file so no existing behaviour can change. */
  window.SplitClock = {
    settings,
    FlipClockWidget,
    showToast,
    formatClockParts,
    formatDateLine,
    getZoneParts,
    getZoneOffsetMinutes,
    buildTimezoneCatalog,
    playSound: (id) => AudioEngine.playSound(id),
    switchView,
    applyClockDesign,
    getClockDesign,
    resetClockLayout: () => resetClockLayout(true),
    getPerf: () => ({ fps: perfStats.fps, mode: settings.perfMode, lite: document.documentElement.classList.contains('perf-lite') || settings.perfMode === 'lite' }),
    requestPerfReset: resetPerfStats,
    get activeView() { return activeView; },
  };
})();

/* ═══════════════════════════════════════════════════════
   LIQUID GLASS UI MODULE
   Living fluid backdrop · pointer sheen · stage tilt ·
   dock thumb · ambient swatch bar
   (isolated — no dependencies on the app engine above)
   ═══════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const GLASS_KEY = 'flipclock.glass.v1';
  const root = document.documentElement;
  const body = document.body;
  const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ── Ambient palettes (background stops + fluid blobs) ── */
  const PALETTES = {
    studio: {
      light: true,
      bg: ['#f7f0e5', '#f1e5d4', '#f9f4ec'],
      orb: '255, 252, 244', orbA: 0.4,
      blobs: [
        { c: '255, 205, 150', a: 0.55, r: 0.42, spx: 0.14, spy: 0.12, ox: 0.25, oy: 0.3 },
        { c: '255, 178, 128', a: 0.4,  r: 0.46, spx: 0.11, spy: 0.17, ox: 0.76, oy: 0.38 },
        { c: '255, 240, 218', a: 0.6,  r: 0.36, spx: 0.18, spy: 0.14, ox: 0.52, oy: 0.74 },
        { c: '230, 208, 176', a: 0.5,  r: 0.3,  spx: 0.22, spy: 0.16, ox: 0.3,  oy: 0.68 },
      ],
    },
    aurora: {
      light: false,
      bg: ['#04120f', '#07201b', '#050d14'],
      orb: '200, 255, 240', orbA: 0.16,
      blobs: [
        { c: '58, 255, 188',  a: 0.46, r: 0.42, spx: 0.15, spy: 0.12, ox: 0.24, oy: 0.3 },
        { c: '70, 148, 255',  a: 0.44, r: 0.45, spx: 0.12, spy: 0.19, ox: 0.76, oy: 0.36 },
        { c: '190, 120, 255', a: 0.34, r: 0.36, spx: 0.19, spy: 0.15, ox: 0.54, oy: 0.74 },
        { c: '52, 240, 214',  a: 0.28, r: 0.3,  spx: 0.23, spy: 0.17, ox: 0.3,  oy: 0.68 },
      ],
    },
    prism: {
      light: true,
      bg: ['#e9f1fd', '#f7eef7', '#edf4fe'],
      orb: '255, 255, 255', orbA: 0.5,
      blobs: [
        { c: '126, 178, 255', a: 0.5,  r: 0.44, spx: 0.13, spy: 0.11, ox: 0.24, oy: 0.3 },
        { c: '255, 158, 214', a: 0.45, r: 0.46, spx: 0.11, spy: 0.18, ox: 0.76, oy: 0.38 },
        { c: '176, 232, 255', a: 0.5,  r: 0.38, spx: 0.18, spy: 0.14, ox: 0.52, oy: 0.74 },
        { c: '214, 196, 255', a: 0.4,  r: 0.32, spx: 0.22, spy: 0.16, ox: 0.3,  oy: 0.68 },
      ],
    },
    solar: {
      light: false,
      bg: ['#1c0a10', '#2c1408', '#190a16'],
      orb: '255, 226, 190', orbA: 0.2,
      blobs: [
        { c: '255, 168, 90',  a: 0.5,  r: 0.44, spx: 0.14, spy: 0.12, ox: 0.26, oy: 0.32 },
        { c: '255, 110, 140', a: 0.45, r: 0.46, spx: 0.12, spy: 0.18, ox: 0.76, oy: 0.38 },
        { c: '255, 214, 140', a: 0.4,  r: 0.36, spx: 0.19, spy: 0.14, ox: 0.52, oy: 0.74 },
        { c: '196, 74, 112',  a: 0.36, r: 0.3,  spx: 0.23, spy: 0.16, ox: 0.3,  oy: 0.68 },
      ],
    },
    ocean: {
      light: false,
      bg: ['#03101d', '#05223b', '#031b2b'],
      orb: '192, 248, 255', orbA: 0.18,
      blobs: [
        { c: '38, 206, 255',  a: 0.58, r: 0.44, spx: 0.16, spy: 0.13, ox: 0.24, oy: 0.3 },
        { c: '18, 128, 235',  a: 0.54, r: 0.46, spx: 0.13, spy: 0.2,  ox: 0.76, oy: 0.38 },
        { c: '52, 245, 192',  a: 0.4,  r: 0.36, spx: 0.21, spy: 0.15, ox: 0.54, oy: 0.74 },
        { c: '116, 178, 255', a: 0.36, r: 0.3,  spx: 0.24, spy: 0.17, ox: 0.3,  oy: 0.68 },
      ],
    },
    obsidian: {
      light: false,
      bg: ['#030406', '#0b0f18', '#06080d'],
      orb: '210, 224, 255', orbA: 0.14,
      blobs: [
        { c: '110, 134, 184', a: 0.36, r: 0.44, spx: 0.13, spy: 0.11, ox: 0.26, oy: 0.32 },
        { c: '72, 84, 118',   a: 0.38, r: 0.46, spx: 0.11, spy: 0.16, ox: 0.76, oy: 0.42 },
        { c: '154, 170, 210', a: 0.24, r: 0.36, spx: 0.17, spy: 0.13, ox: 0.5,  oy: 0.76 },
        { c: '92, 112, 152',  a: 0.24, r: 0.3,  spx: 0.2,  spy: 0.15, ox: 0.64, oy: 0.62 },
      ],
    },
  };

  let glassName = 'aurora';
  try {
    const saved = localStorage.getItem(GLASS_KEY);
    if (saved && PALETTES[saved]) glassName = saved;
  } catch (e) { /* private mode */ }

  let pal = PALETTES[glassName];
  let blobs = pal.blobs.map((b, i) => ({ ...b, ph: i * 1.7 }));

  /* ── Backdrop canvas ── */
  const cv = document.getElementById('glass-backdrop');
  const ctx = cv ? cv.getContext('2d') : null;
  const DPR = () => Math.min(window.devicePixelRatio || 1, 1.5);

  /* Backdrop is pure smooth gradients/blobs: rendering it at half CSS
     resolution is visually identical once stretched, but costs 4× fewer
     pixels to rasterize every frame (big win on software renderers). */
  const BACKDROP_SCALE = 0.5;

  function sizeCanvas() {
    if (!cv) return;
    const dpr = DPR() * BACKDROP_SCALE;
    cv.width = Math.max(1, Math.round(window.innerWidth * dpr));
    cv.height = Math.max(1, Math.round(window.innerHeight * dpr));
  }

  function rgba(rgb, a) {
    return `rgba(${rgb}, ${a})`;
  }

  /* Per-frame backdrop drawing is done with cached bitmaps: the static
     gradient + orb are rendered once per (size, palette, theme), and each
     fluid blob is a pre-rendered radial-gradient sprite that is simply
     alpha-blitted at its current position. This replaces four huge radial
     gradient fills (per-pixel gradient evaluation on the CPU every frame)
     with cheap memcpy-style blits, keeping the drift animation at full rAF
     cadence without burning the frame budget. */
  let baseLayer = null;
  let baseKey = '';
  const blobSprites = new Map();

  function buildLayers(w, h, light) {
    const key = `${w}x${h}|${glassName}|${light}`;
    if (key === baseKey && baseLayer) return;
    baseKey = key;

    if (!baseLayer) baseLayer = document.createElement('canvas');
    baseLayer.width = w;
    baseLayer.height = h;
    const bctx = baseLayer.getContext('2d');

    const g = bctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, pal.bg[0]);
    g.addColorStop(0.5, pal.bg[1]);
    g.addColorStop(1, pal.bg[2]);
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, w, h);

    /* Keep text contrast when theme and palette disagree on lightness */
    if (pal.light && !light) {
      bctx.fillStyle = 'rgba(3, 5, 10, 0.58)';
      bctx.fillRect(0, 0, w, h);
    } else if (!pal.light && light) {
      bctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
      bctx.fillRect(0, 0, w, h);
    }

    /* Top orb highlight */
    const og = bctx.createRadialGradient(w * 0.5, h * 0.04, 0, w * 0.5, h * 0.04, Math.max(w, h) * 0.8);
    og.addColorStop(0, rgba(pal.orb, pal.orbA));
    og.addColorStop(1, rgba(pal.orb, 0));
    bctx.fillStyle = og;
    bctx.fillRect(0, 0, w, h);

    blobSprites.clear();
  }

  function blobSprite(i, b, minDim) {
    const r = Math.max(1, Math.ceil(b.r * minDim * 1.2));
    const key = `${i}:${r}:${b.c}:${b.a}`;
    let sp = blobSprites.get(key);
    if (!sp) {
      sp = document.createElement('canvas');
      sp.width = r * 2;
      sp.height = r * 2;
      const sc = sp.getContext('2d');
      const rg = sc.createRadialGradient(r, r, 0, r, r, r);
      rg.addColorStop(0, rgba(b.c, b.a));
      rg.addColorStop(1, rgba(b.c, 0));
      sc.fillStyle = rg;
      sc.fillRect(0, 0, r * 2, r * 2);
      blobSprites.set(key, sp);
    }
    return { sp, r };
  }

  function drawBackdrop(now) {
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const t = now / 1000;
    const light = root.getAttribute('data-theme') === 'light';
    const minDim = Math.min(w, h);

    buildLayers(w, h, light);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(baseLayer, 0, 0);

    /* Fluid blobs (pre-rendered sprites, alpha-blitted) */
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      const x = (b.ox + Math.sin(t * b.spx + b.ph) * 0.06) * w;
      const y = (b.oy + Math.cos(t * b.spy + b.ph) * 0.06) * h;
      const { sp, r } = blobSprite(i, b, minDim);
      ctx.drawImage(sp, x - r, y - r);
    }
  }

  /* ── Pointer sheen + clock-stage tilt (damped) ── */
  let tX = 0.5, tY = 0.22;   // target (normalized)
  let sX = 0.5, sY = 0.22;   // smoothed
  let tiltX = 0, tiltY = 0;  // current degrees
  let stageEls = null;
  function getStages() {
    if (!stageEls || !stageEls.length) stageEls = document.querySelectorAll('.clock-stage');
    return stageEls;
  }

  let lastMx = '50.0', lastMy = '22.0', lastRx = '0.00deg', lastRy = '0.00deg';

  function onPointer(e) {
    tX = e.clientX / Math.max(1, window.innerWidth);
    tY = e.clientY / Math.max(1, window.innerHeight);
  }

  function applySheen(dt) {
    const k = 1 - Math.exp(-dt * 5);
    sX += (tX - sX) * k;
    sY += (tY - sY) * k;
    // Quantize writes: once the pointer settles, no more style recalculations.
    const mx = (sX * 100).toFixed(1);
    const my = (sY * 100).toFixed(1);
    if (mx !== lastMx) { root.style.setProperty('--mx', `${mx}%`); lastMx = mx; }
    if (my !== lastMy) { root.style.setProperty('--my', `${my}%`); lastMy = my; }

    const targetRX = (0.5 - sY) * 4;
    const targetRY = (sX - 0.5) * 6;
    tiltX += (targetRX - tiltX) * k;
    tiltY += (targetRY - tiltY) * k;
    const rx = `${tiltX.toFixed(2)}deg`;
    const ry = `${tiltY.toFixed(2)}deg`;
    if (rx !== lastRx || ry !== lastRy) {
      lastRx = rx;
      lastRy = ry;
      getStages().forEach((el) => {
        el.style.setProperty('--rx', rx);
        el.style.setProperty('--ry', ry);
      });
    }
  }

  function resetSheen() {
    root.style.setProperty('--mx', '50%');
    root.style.setProperty('--my', '22%');
    lastMx = '50.0';
    lastMy = '22.0';
    lastRx = '0.00deg';
    lastRy = '0.00deg';
    getStages().forEach((el) => {
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
    });
  }

  /* ── Animation loop (pauses when hidden / reduced motion / wallpaper) ── */
  let loopStarted = false;

  function frame(now, dt) {
    // Redraw on every rAF frame: rAF already paces the canvas, and ms-based
    // throttles caused uneven stepping against the display cadence.
    if (!body.classList.contains('has-wallpaper')) drawBackdrop(now);
    applySheen(dt);
  }

  function startLoop() {
    if (loopStarted || reduceMQ.matches || !ctx) return;
    loopStarted = true;
    window.SplitFrame.add('backdrop', frame, () => loopStarted && !reduceMQ.matches && Boolean(ctx));
  }

  function stopLoop() {
    if (!loopStarted) return;
    loopStarted = false;
    window.SplitFrame.remove('backdrop');
  }

  function renderStatic() {
    if (ctx) drawBackdrop(12000);
    resetSheen();
  }

  function evaluateMotion() {
    if (reduceMQ.matches) {
      stopLoop();
      renderStatic();
    } else {
      startLoop();
    }
  }

  /* ── Dock thumb ── */
  const dockNav = document.querySelector('.dock-wrap .main-nav');
  const dockThumb = document.getElementById('dock-thumb');

  function syncDockThumb() {
    if (!dockNav || !dockThumb) return;
    const active = dockNav.querySelector('.nav-btn.is-active');
    if (!active) return;
    dockThumb.style.width = `${active.offsetWidth}px`;
    dockThumb.style.transform = `translateX(${active.offsetLeft}px)`;
  }

  /* ── Ambient swatch bar ── */
  function syncSwatches() {
    document.querySelectorAll('[data-glass-set]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.glassSet === glassName));
    });
  }

  function setGlass(name) {
    if (!PALETTES[name]) return;
    glassName = name;
    pal = PALETTES[glassName];
    blobs = pal.blobs.map((b, i) => ({ ...b, ph: i * 1.7 }));
    root.setAttribute('data-glass', name);
    syncSwatches();
    try { localStorage.setItem(GLASS_KEY, name); } catch (e) { /* ignore */ }
    if (!reduceMQ.matches && !loopStarted) startLoop();
    if (reduceMQ.matches) renderStatic();
    /* Prism reads best on the light chrome */
    if (name === 'prism' && root.getAttribute('data-theme') !== 'light') {
      const lightBtn = document.querySelector('[data-setting-theme="light"]');
      if (lightBtn) lightBtn.click();
    }
  }

  document.querySelectorAll('[data-glass-set]').forEach((btn) => {
    btn.addEventListener('click', () => setGlass(btn.dataset.glassSet));
  });

  /* ── Boot ── */
  root.setAttribute('data-glass', glassName);
  syncSwatches();
  sizeCanvas();

  if (reduceMQ.matches) {
    renderStatic();
  } else {
    startLoop();
  }

  window.addEventListener('resize', () => {
    sizeCanvas();
    if (reduceMQ.matches) renderStatic();
    syncDockThumb();
  });

  window.addEventListener('pointermove', (e) => {
    if (!reduceMQ.matches) onPointer(e);
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !reduceMQ.matches) startLoop();
  });

  if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', evaluateMotion);

  /* Dock thumb: click sync (runs after the app's own nav handler) */
  if (dockNav) {
    dockNav.addEventListener('click', () => requestAnimationFrame(syncDockThumb));
    const mo = new MutationObserver(() => syncDockThumb());
    dockNav.querySelectorAll('.nav-btn').forEach((b) => {
      mo.observe(b, { attributes: true, attributeFilter: ['class'] });
    });
  }

  requestAnimationFrame(syncDockThumb);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(syncDockThumb).catch(() => {});
  }
  window.addEventListener('load', syncDockThumb);

})();
