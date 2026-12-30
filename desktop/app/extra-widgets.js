/* =====================================================================
   SPLIT - Lite Wallpaper Widget Pack (31 widgets) + Telemetry Hub
   ---------------------------------------------------------------------
   Ports the complete lite-wallpaper 3.x widget catalog into the SPLIT
   glass widget board. Every widget registers through
   SplitClock.Widgets.registerType and therefore supports drag, resize,
   lock, layouts and glass themes. Data comes from real browser APIs
   (timers, canvas, Web Audio, Battery, Storage, performance) or from the
   Rust desktop bridge (window.splitDesktop.getTelemetry). Sensors the
   browser cannot observe are displayed honestly as unavailable - values
   are never fabricated.
   ===================================================================== */
(function () {
  'use strict';

  const SC = window.SplitClock || (window.SplitClock = {});
  if (!SC.Widgets || typeof SC.Widgets.registerType !== 'function') return;

  const F_UI = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
  const F_MONO = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace';
  const F_SERIF = 'Georgia, "Times New Roman", "Noto Serif", serif';
  const pad2 = (n) => String(n).padStart(2, '0');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nowMs = () => (window.performance && performance.now ? performance.now() : Date.now());
  const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const ico = (name, cls) => '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const toast = (msg) => { try { if (typeof SC.showToast === 'function') SC.showToast(msg); } catch (e) { /* ignore */ } };
  const LS = {
    get(key, fb) { try { const raw = localStorage.getItem(key); return raw == null ? fb : JSON.parse(raw); } catch (e) { return fb; } },
    set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } },
  };
  const uid = (p) => (p || 'x') + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  function getUse24() {
    try { if (SC.settings && typeof SC.settings.format24 === 'boolean') return SC.settings.format24; } catch (e) { /* ignore */ }
    return true;
  }
  function locale() {
    try { return navigator.language || undefined; } catch (e) { return undefined; }
  }
  function due(inst, key, ms, t) {
    const last = inst.state[key] || 0;
    if (t - last < ms) return false;
    inst.state[key] = t;
    return true;
  }
  function fitTextClock(now, use24, seconds) {
    const h = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
    const hh = use24 ? pad2(h) : String(h % 12 || 12);
    const ap = use24 ? '' : (h >= 12 ? 'PM' : 'AM');
    return { hh: hh, mm: pad2(m), ss: pad2(s), ap: ap, text: hh + ':' + pad2(m) + (seconds ? ':' + pad2(s) : '') + (ap ? ' ' + ap : '') };
  }
  function fmtUptime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm ' + (sec % 60) + 's';
  }
  function fmtGb(mb) {
    if (mb == null || !isFinite(mb)) return '--';
    if (mb >= 1024) return (mb / 1024).toFixed(mb >= 10240 ? 0 : 1) + ' GB';
    return Math.round(mb) + ' MB';
  }
  function clamp01(v) { return clamp(v, 0, 1); }
  function withAlpha(color, a) {
    const s = String(color || '').trim();
    let r = 229, g = 169, b = 92;
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    } else {
      m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
      if (m) { r = Number(m[1]); g = Number(m[2]); b = Number(m[3]); }
    }
    return 'rgba(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ',' + a + ')';
  }

  /* =================================================================
     TELEMETRY HUB - real browser metrics + optional Rust desktop bridge
     ================================================================= */
  const T = (function () {
    const subs = new Set();
    let timer = 0;
    let lastTick = 0;
    let bridgeBusy = false;
    let bridgeOk = null;
    let batteryInfo = null;
    let storageInfo = null;
    let bridge = null;
    let fps = 0, frameCount = 0, fpsMark = nowMs();
    let refreshHz = 60, hzSamples = 0, hzMark = nowMs(), hzFrames = 0;
    let audioCtx = null, analyser = null, audioEl = null;
    const startAt = Date.now();
    const audioBytes = new Uint8Array(64);

    function webSnapshot() {
      const mem = (performance && performance.memory) ? performance.memory : null;
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
      const b = batteryInfo || null;
      const data = {
        source: 'web',
        app: 'SPLIT',
        cpuPct: null,
        ramPct: mem && mem.jsHeapSizeLimit ? clamp((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100, 0, 100) : null,
        ramUsedMb: mem ? mem.usedJSHeapSize / 1048576 : null,
        ramTotalMb: mem ? mem.jsHeapSizeLimit / 1048576 : ((navigator.deviceMemory || 0) * 1024 || null),
        ramLabel: mem ? 'JS heap' : null,
        gpuPct: null,
        gpuName: SPLIT_GPU_NAME || null,
        vramMb: null,
        netDownMbps: conn && typeof conn.downlink === 'number' ? conn.downlink : null,
        netUpMbps: null,
        netRttMs: conn && typeof conn.rtt === 'number' ? conn.rtt : null,
        pingMs: null,
        netLabel: conn && conn.effectiveType ? String(conn.effectiveType).toUpperCase() : null,
        cpuTempC: null,
        gpuTempC: null,
        watts: (b && b.charging && typeof b.chargingTime === 'number' && isFinite(b.chargingTime) && b.chargingTime > 0) ? null : null,
        battery: b ? { levelPct: Math.round(b.level * 100), charging: !!b.charging } : null,
        storage: (storageInfo && storageInfo.totalMb) ? [{ name: 'Browser storage', totalMb: storageInfo.totalMb, usedMb: storageInfo.usedMb, kind: 'quota' }] : [],
        drives: [],
        uptimeSec: Math.floor((Date.now() - startAt) / 1000),
        uptimeLabel: 'Session uptime',
        hw: {
          cpus: navigator.hardwareConcurrency || null,
          ramMb: (navigator.deviceMemory ? navigator.deviceMemory * 1024 : null),
          gpu: SPLIT_GPU_NAME || null,
          platform: navigator.platform || 'Web',
        },
        displays: [{
          name: 'Current display',
          width: (window.screen && window.screen.width) ? Math.round(window.screen.width * (window.devicePixelRatio || 1)) : null,
          height: (window.screen && window.screen.height) ? Math.round(window.screen.height * (window.devicePixelRatio || 1)) : null,
          refreshHz: refreshHz,
          primary: true,
        }],
        fps: fps,
        receivedAt: Date.now(),
      };
      if (bridge) {
        return Object.assign({}, data, bridge, {
          bridge: bridge,
          source: 'desktop',
          hw: Object.assign({}, data.hw, bridge.hw || {}),
          battery: bridge.battery || data.battery,
          displays: (bridge.displays && bridge.displays.length) ? bridge.displays : data.displays,
          ramLabel: bridge.ramLabel || 'System RAM',
        });
      }
      return data;
    }

    function emit() {
      const snap = webSnapshot();
      for (const fn of Array.from(subs)) {
        try { fn(snap); } catch (e) { /* keep hub alive */ }
      }
    }

    function refreshWeb() {
      const t = nowMs();
      frameCount += 1;
      if (t - fpsMark >= 1000) {
        fps = Math.round((frameCount * 1000) / (t - fpsMark));
        frameCount = 0;
        fpsMark = t;
      }
      if (t - hzMark >= 700) {
        const measured = (hzFrames * 1000) / (t - hzMark);
        hzFrames = 0;
        hzMark = t;
        if (measured >= 20 && measured < 400) {
          hzSamples = Math.min(6, hzSamples + 1);
          const rates = [60, 75, 90, 100, 120, 144, 165, 180, 240];
          let best = 60, diff = 1e9;
          for (const r of rates) { const d = Math.abs(r - measured); if (d < diff) { diff = d; best = r; } }
          refreshHz = diff < 8 ? best : Math.round(measured);
        }
      }
      hzFrames += 1;
    }

    function pollBridge() {
      if (!bridgeBusy && window.splitDesktop && typeof window.splitDesktop.getTelemetry === 'function') {
        bridgeBusy = true;
        Promise.resolve(window.splitDesktop.getTelemetry()).then((res) => {
          bridgeBusy = false;
          if (res && typeof res === 'object') {
            bridge = res;
            bridgeOk = true;
            if (subs.size) emit();
          }
        }).catch(() => { bridgeBusy = false; bridgeOk = false; });
      }
    }

    function tick() {
      lastTick = nowMs();
      refreshWeb();
      pollBridge();
      emit();
    }

    function updateBattery() {
      if (!navigator.getBattery) return;
      navigator.getBattery().then((b) => {
        batteryInfo = b;
        b.addEventListener('levelchange', () => emit());
        b.addEventListener('chargingchange', () => emit());
        emit();
      }).catch(() => { /* unavailable */ });
    }
    function updateStorage() {
      if (!navigator.storage || !navigator.storage.estimate) return;
      navigator.storage.estimate().then((e) => {
        storageInfo = { usedMb: (e.usage || 0) / 1048576, totalMb: (e.quota || 0) / 1048576 };
        emit();
      }).catch(() => { /* unavailable */ });
    }

    function probeGpu() {
      if (SPLIT_GPU_NAME) return;
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        if (name) SPLIT_GPU_NAME = String(name).replace(/\s+/g, ' ').trim();
      } catch (e) { /* ignore */ }
    }

    function ensureStarted() {
      probeGpu();
      if (!timer) {
        updateBattery();
        updateStorage();
        timer = setInterval(tick, 1000);
        lastTick = nowMs();
        emit();
      }
    }
    function subscribe(fn) {
      if (typeof fn !== 'function') return function () {};
      subs.add(fn);
      ensureStarted();
      try { fn(webSnapshot()); } catch (e) { /* ignore */ }
      return function () {
        subs.delete(fn);
        if (!subs.size && timer) { clearInterval(timer); timer = 0; }
      };
    }
    function getAnalyser() {
      if (analyser) return analyser;
      try {
        const media = Array.from(document.querySelectorAll('video, audio')).find((m) => {
          const src = m.currentSrc || m.src || '';
          return src && (m.readyState >= 2) && !m.muted && m.volume > 0 && !m.dataset.splitAnalyser;
        });
        if (!media) return null;
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        if (!audioCtx) audioCtx = new Ctx();
        const src = audioCtx.createMediaElementSource(media);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.82;
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
        media.dataset.splitAnalyser = '1';
        audioEl = media;
        if (audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) { /* ignore */ } }
        return analyser;
      } catch (e) { return null; }
    }
    function audioLevels() {
      const an = getAnalyser();
      if (!an) return null;
      try {
        an.getByteFrequencyData(audioBytes);
        return audioBytes;
      } catch (e) { return null; }
    }

    return {
      subscribe, snapshot: webSnapshot,
      refresh: function () { if (!timer) ensureStarted(); tick(); },
      audioLevels: audioLevels,
      isDesktop: function () { return bridgeOk === true || Boolean(window.splitDesktop && window.splitDesktop.isDesktop); },
      hz: function () { return refreshHz; },
      fps: function () { return fps; },
    };
  })();
  let SPLIT_GPU_NAME = null;
  window.SplitTelemetry = {
    subscribe: T.subscribe,
    get: T.snapshot,
    refresh: T.refresh,
    isDesktop: T.isDesktop,
  };

  /* =================================================================
     SHARED WIDGET UTILITIES
     ================================================================= */
  const DEFS = [];
  function reg(def) {
    def.cat = def.cat || 'glass';
    def.pack = 'lite-wallpaper';
    DEFS.push(def);
    SC.Widgets.registerType(def);
    return def;
  }
  function svgWrap(inner, cls) {
    return '<div class="xw ' + (cls || '') + '">' + inner + '</div>';
  }
  function stateMsg(iconName, text, sub) {
    return '<div class="xw-state">' + ico(iconName) + '<p>' + esc(text) + '</p>' + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</div>';
  }
  function drawAnalog(ctx, w, h, now, opts) {
    opts = opts || {};
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const R = Math.max(12, Math.min(w, h) / 2 - 5);
    const accent = opts.accent || '#e5a95c';
    const light = opts.light;
    const ink = opts.ink || '#f2f1ed';
    ctx.save();
    ctx.strokeStyle = light ? 'rgba(20,30,50,0.16)' : 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      const a = (i * 6 - 90) * Math.PI / 180;
      const r1 = R - (major ? R * 0.13 : R * 0.07);
      const r2 = R - R * 0.03;
      ctx.strokeStyle = ink;
      ctx.globalAlpha = major ? 0.8 : 0.28;
      ctx.lineWidth = major ? Math.max(1.6, R * 0.03) : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (opts.numerals) {
      ctx.fillStyle = ink; ctx.globalAlpha = 0.8;
      ctx.font = '600 ' + Math.round(R * 0.2) + 'px ' + F_UI;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const n of [12, 3, 6, 9]) {
        const a = (n * 30 - 90) * Math.PI / 180;
        ctx.fillText(String(n), cx + Math.cos(a) * R * 0.68, cy + Math.sin(a) * R * 0.68);
      }
      ctx.globalAlpha = 1;
    }
    const ms = reducedMotion() ? 0 : now.getMilliseconds();
    const sec = now.getSeconds() + ms / 1000;
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;
    const hand = (angle, len, width, color, tail) => {
      const a = (angle - 90) * Math.PI / 180;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    };
    hand(hr * 30, R * 0.48, Math.max(3.5, R * 0.07), ink, R * 0.07);
    hand(min * 6, R * 0.72, Math.max(2.4, R * 0.045), ink, R * 0.1);
    if (opts.seconds !== false) hand(sec * 6, R * 0.8, Math.max(1.2, R * 0.018), accent, R * 0.18);
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(2.5, R * 0.05), 0, Math.PI * 2); ctx.fill();
    if (opts.ring) {
      const a0 = -Math.PI / 2;
      const a1 = a0 + Math.PI * 2 * clamp01(opts.ring);
      ctx.strokeStyle = accent; ctx.lineWidth = Math.max(2, R * 0.05); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, cy, R + 0.5, a0, a1); ctx.stroke();
    }
    ctx.restore();
  }
  function pal() {
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    let accent = '#e5a95c', ink = light ? '#17181c' : '#f2f1ed';
    try {
      const cs = getComputedStyle(document.documentElement);
      accent = cs.getPropertyValue('--accent').trim() || accent;
      const v = cs.getPropertyValue('--wg-ink').trim();
      if (v) ink = v;
    } catch (e) { /* ignore */ }
    return { light: light, accent: accent, ink: ink };
  }
  function openExternal(target) {
    const s = String(target || '').trim();
    if (!s) return;
    if (window.splitDesktop && typeof window.splitDesktop.openTarget === 'function') {
      try { Promise.resolve(window.splitDesktop.openTarget(s)).then((r) => { if (r && r.ok === false) toast(r.message || 'Could not open'); }).catch(() => {}); return; } catch (e) { /* ignore */ }
    }
    if (/^https?:\/\//i.test(s)) { try { window.open(s, '_blank', 'noopener'); return; } catch (e) { /* ignore */ } }
    toast('Launching desktop apps is available in the Windows desktop app.');
  }
  function weatherIcon(code) {
    if (code == null) return 'sun';
    if (code === 0) return 'sun';
    if (code <= 3) return 'sun';
    if (code <= 48) return 'eye';
    if (code <= 67 || (code >= 80 && code <= 82)) return 'thermometer';
    if (code <= 77) return 'minimize';
    return 'refresh';
  }
  function weatherLabel(code) {
    if (code == null) return '--';
    if (code === 0) return 'Clear';
    if (code <= 2) return 'Partly cloudy';
    if (code === 3) return 'Overcast';
    if (code <= 48) return 'Fog';
    if (code <= 57) return 'Drizzle';
    if (code <= 67) return 'Rain';
    if (code <= 77) return 'Snow';
    if (code <= 82) return 'Showers';
    if (code <= 86) return 'Snow showers';
    return 'Thunderstorm';
  }

  /* =================================================================
     CLOCK WIDGETS
     ================================================================= */

  /* 1. Mond Giant Serif Day Clock */
  reg({
    id: 'mond_clock', name: 'Mond Giant Serif Day Clock', desc: 'Giant editorial serif weekday & clock',
    icon: 'clock', cat: 'clocks',
    size: { w: 340, h: 116 }, min: { w: 230, h: 84 },
    defaults: { format: '24h', showSeconds: false },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-mond-day"></div><div class="xw-mond-date"></div>' +
        '<div class="xw-mond-time"><span class="xw-mond-hm"></span><span class="xw-mond-sec"></span></div>', 'xw-mond');
      const dayEl = inst.q('.xw-mond-day'), dateEl = inst.q('.xw-mond-date');
      const hmEl = inst.q('.xw-mond-hm'), secEl = inst.q('.xw-mond-sec');
      const paint = (now) => {
        const use24 = inst.opts.format !== '12h';
        const tp = fitTextClock(now, use24, false);
        dayEl.textContent = now.toLocaleDateString(locale(), { weekday: 'long' });
        dateEl.textContent = now.toLocaleDateString(locale(), { day: '2-digit', month: 'short' }) + ' ' + now.getFullYear();
        hmEl.textContent = tp.hh + ':' + tp.mm + (tp.ap ? ' ' + tp.ap : '');
        secEl.textContent = inst.opts.showSeconds === true ? ':' + tp.ss : '';
      };
      inst.tick = (ii, now, t) => { if (due(ii, 't', 1000, t)) paint(now); };
      paint(new Date());
    },
  });

  /* 2. JaxCore Valli Split Clock */
  reg({
    id: 'valli_clock', name: 'JaxCore Valli Split Clock', desc: 'Split-screen vertical time & date',
    icon: 'clock', cat: 'clocks',
    size: { w: 244, h: 104 }, min: { w: 190, h: 84 },
    defaults: { format: '24h', showSeconds: false },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-valli-left"><div class="xw-valli-h"></div><div class="xw-valli-m"></div></div>' +
        '<div class="xw-valli-right"><div class="xw-valli-wd"></div><div class="xw-valli-dt"></div><div class="xw-valli-sec"></div></div>', 'xw-valli');
      const hEl = inst.q('.xw-valli-h'), mEl = inst.q('.xw-valli-m'), secEl = inst.q('.xw-valli-sec');
      const wdEl = inst.q('.xw-valli-wd'), dtEl = inst.q('.xw-valli-dt');
      const paint = (now) => {
        const use24 = inst.opts.format !== '12h';
        const raw = now.getHours();
        const hh = use24 ? pad2(raw) : pad2(raw % 12 || 12);
        hEl.textContent = hh;
        mEl.textContent = pad2(now.getMinutes());
        secEl.textContent = (inst.opts.showSeconds === true ? pad2(now.getSeconds()) + 's ' : '') + (use24 ? '' : (raw >= 12 ? 'PM' : 'AM'));
        wdEl.textContent = now.toLocaleDateString(locale(), { weekday: 'short' }).toUpperCase();
        dtEl.textContent = now.toLocaleDateString(locale(), { day: '2-digit', month: 'short' });
      };
      inst.tick = (ii, now, t) => { if (due(ii, 't', 1000, t)) paint(now); };
      paint(new Date());
    },
  });

  /* 3. ClearGlass Pill Clock + Date */
  reg({
    id: 'glass_pill_clock', name: 'ClearGlass Pill Clock + Date', desc: 'Frosted liquid-glass pill clock',
    icon: 'clock', cat: 'glass',
    size: { w: 274, h: 66 }, min: { w: 200, h: 56 },
    defaults: { format: '24h', showSeconds: false, showDate: true },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
      { key: 'showDate', label: 'Show date', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML =
        '<div class="xw-pill"><span class="xw-pill-dot"></span><span class="xw-pill-time"></span>' +
        '<span class="xw-pill-sep"></span><span class="xw-pill-date"></span></div>';
      const timeEl = inst.q('.xw-pill-time'), dateEl = inst.q('.xw-pill-date'), sep = inst.q('.xw-pill-sep'), dot = inst.q('.xw-pill-dot');
      if (inst.opts.showDate === false) { dateEl.style.display = 'none'; sep.style.display = 'none'; }
      if (inst.opts.showSeconds !== true) dot.style.display = 'none';
      const paint = (now) => {
        const tp = fitTextClock(now, inst.opts.format !== '12h', inst.opts.showSeconds === true);
        timeEl.textContent = tp.text;
        dateEl.textContent = now.toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' });
      };
      inst.tick = (ii, now, t) => { if (due(ii, 't', 1000, t)) paint(now); };
      paint(new Date());
    },
  });

  /* 4. Minimal Flip-Clock Card */
  reg({
    id: 'flip_clock', name: 'Minimal Flip-Clock Card', desc: 'Retro split-flap animated clock',
    icon: 'clock', cat: 'clocks',
    size: { w: 236, h: 122 }, min: { w: 176, h: 96 },
    defaults: { format: '24h', showSeconds: true },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      let lastKey = '';
      let flipStart = 0;
      const paint = (now, t) => {
        const f = (function () {
          const rect = canvas.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return null;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
          if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          return { ctx: ctx, w: rect.width, h: rect.height };
        })();
        if (!f) return;
        const ctx = f.ctx, w = f.w, h = f.h;
        ctx.clearRect(0, 0, w, h);
        const use24 = inst.opts.format !== '12h';
        const tp = fitTextClock(now, use24, false);
        const parts = [tp.hh, tp.mm];
        if (inst.opts.showSeconds === true) parts.push(tp.ss);
        const n = parts.length;
        const gap = Math.max(5, w * 0.022);
        const cw = Math.min((w - gap * (n - 1)) / n, h * 0.95 * 0.72);
        const ch = cw * 1.32;
        const totalW = cw * n + gap * (n - 1);
        const x0 = (w - totalW) / 2, y0 = (h - ch) / 2;
        const light = document.documentElement.getAttribute('data-theme') === 'light';
        const face = light ? '#1d2027' : '#151820';
        const ink = '#f5f2ea';
        parts.forEach((txt, i) => {
          const x = x0 + i * (cw + gap), y = y0;
          const r = cw * 0.14;
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
          ctx.fillStyle = face;
          ctx.beginPath();
          ctx.moveTo(x + r, y); ctx.lineTo(x + cw - r, y); ctx.quadraticCurveTo(x + cw, y, x + cw, y + r);
          ctx.lineTo(x + cw, y + ch - r); ctx.quadraticCurveTo(x + cw, y + ch, x + cw - r, y + ch);
          ctx.lineTo(x + r, y + ch); ctx.quadraticCurveTo(x, y + ch, x, y + ch - r);
          ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
          ctx.closePath(); ctx.fill();
          ctx.restore();
          const showPrev = (i === 1 || (i === 2 && inst.opts.showSeconds === true)) && flipStart && t - flipStart < 380;
          const prog = showPrev ? (t - flipStart) / 380 : 1;
          const squeeze = showPrev ? Math.abs(Math.cos(prog * Math.PI)) : 1;
          ctx.save();
          ctx.translate(x + cw / 2, y + ch / 2);
          ctx.scale(1, Math.max(0.12, squeeze));
          ctx.fillStyle = ink;
          ctx.font = '700 ' + Math.round(cw * 0.68) + 'px ' + F_UI;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(txt, 0, 1);
          ctx.restore();
          ctx.fillStyle = 'rgba(0,0,0,0.42)';
          ctx.fillRect(x, y + ch / 2 - 0.75, cw, 1.5);
          ctx.fillStyle = 'rgba(255,255,255,0.07)';
          ctx.fillRect(x + 1, y + 1, cw - 2, ch / 2 - 2);
          if (!use24) {
            ctx.fillStyle = 'rgba(245,242,234,0.7)';
            ctx.font = '600 ' + Math.max(9, cw * 0.2) + 'px ' + F_MONO;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(tp.ap, x + cw / 2, y + ch * 0.82);
          }
        });
      };
      inst.fit = () => paint(new Date(), nowMs());
      inst.tick = (ii, now, t) => {
        const use24 = inst.opts.format !== '12h';
        const key = pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + (inst.opts.showSeconds === true ? ':' + pad2(now.getSeconds()) : '');
        if (key !== lastKey) {
          const had = lastKey !== '';
          lastKey = key;
          if (had && !reducedMotion()) flipStart = t;
        }
        const animating = flipStart && t - flipStart < 380;
        if (due(ii, 't', animating ? 34 : 500, t) || animating) paint(now, t);
      };
      requestAnimationFrame(() => paint(new Date(), nowMs()));
    },
  });

  /* 5. Swiss Railway Analog Dial */
  reg({
    id: 'swiss_analog', name: 'Swiss Railway Analog Dial', desc: 'Minimalist Swiss railway analog clock',
    icon: 'focus', cat: 'clocks',
    size: { w: 168, h: 168 }, min: { w: 120, h: 120 },
    defaults: { seconds: true, numerals: false },
    fields: [
      { key: 'seconds', label: 'Show red second hand', type: 'toggle' },
      { key: 'numerals', label: 'Show numerals', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      const paint = (now) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 2) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width, h = rect.height;
        const P = pal();
        ctx.clearRect(0, 0, w, h);
        const cx = w / 2, cy = h / 2, R = Math.max(14, Math.min(w, h) / 2 - 4);
        ctx.fillStyle = P.light ? '#f7f4ee' : '#101216';
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = P.light ? 'rgba(20,26,36,0.22)' : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = Math.max(1.5, R * 0.035);
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
        for (let i = 0; i < 60; i++) {
          const major = i % 5 === 0;
          const a = (i * 6 - 90) * Math.PI / 180;
          const r1 = R - (major ? R * 0.16 : R * 0.085);
          const r2 = R - R * 0.035;
          ctx.strokeStyle = '#111318';
          ctx.lineWidth = major ? Math.max(2.6, R * 0.065) : Math.max(1.2, R * 0.02);
          ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
          ctx.stroke();
        }
        const ink = P.light ? '#121419' : '#f4f1ea';
        if (inst.opts.numerals === true) {
          ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = '600 ' + Math.round(R * 0.22) + 'px ' + F_UI;
          for (let n = 1; n <= 12; n++) {
            const a = (n * 30 - 90) * Math.PI / 180;
            ctx.fillText(String(n), cx + Math.cos(a) * R * 0.62, cy + Math.sin(a) * R * 0.62);
          }
        }
        const ms = reducedMotion() ? 0 : now.getMilliseconds();
        const sec = now.getSeconds() + ms / 1000;
        const min = now.getMinutes() + sec / 60;
        const hr = (now.getHours() % 12) + min / 60;
        const hand = (angle, len, width, color, tail) => {
          const a = (angle - 90) * Math.PI / 180;
          ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
          ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
          ctx.stroke();
        };
        hand(hr * 30, R * 0.48, Math.max(4, R * 0.075), ink, R * 0.08);
        hand(min * 6, R * 0.7, Math.max(2.6, R * 0.05), ink, R * 0.12);
        if (inst.opts.seconds !== false) {
          const a = (sec * 6 - 90) * Math.PI / 180;
          ctx.strokeStyle = '#e53935';
          ctx.lineWidth = Math.max(1.6, R * 0.026);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx - Math.cos(a) * R * 0.2, cy - Math.sin(a) * R * 0.2);
          ctx.lineTo(cx + Math.cos(a) * R * 0.76, cy + Math.sin(a) * R * 0.76);
          ctx.stroke();
          ctx.fillStyle = '#e53935';
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * R * 0.76, cy + Math.sin(a) * R * 0.76, Math.max(2.2, R * 0.072), 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(cx, cy, Math.max(2, R * 0.06), 0, Math.PI * 2); ctx.fill();
        }
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => { if (due(ii, 't', reducedMotion() ? 1000 : 50, t)) paint(now); };
      requestAnimationFrame(() => paint(new Date()));
    },
  });

  /* 6. Dual / World Timezone Card */
  const KNOWN_CITIES = {
    london: 'Europe/London', tokyo: 'Asia/Tokyo', 'new york': 'America/New_York', nyc: 'America/New_York',
    paris: 'Europe/Paris', berlin: 'Europe/Berlin', dubai: 'Asia/Dubai', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata',
    'los angeles': 'America/Los_Angeles', chicago: 'America/Chicago', sydney: 'Australia/Sydney', singapore: 'Asia/Singapore',
    toronto: 'America/Toronto', moscow: 'Europe/Moscow', beijing: 'Asia/Shanghai', shanghai: 'Asia/Shanghai',
    seoul: 'Asia/Seoul', hong: 'Asia/Hong_Kong', 'hong kong': 'Asia/Hong_Kong', utc: 'UTC',
  };
  function resolveZone(name) {
    const q = String(name || '').trim();
    if (!q) return { city: 'UTC', tz: 'UTC' };
    try {
      if (typeof SC.buildTimezoneCatalog === 'function') {
        const cat = SC.buildTimezoneCatalog() || [];
        const low = q.toLowerCase();
        const hit = cat.find((e) => e.tz.toLowerCase() === low) || cat.find((e) => e.city.toLowerCase() === low) || cat.find((e) => e.city.toLowerCase().indexOf(low) === 0);
        if (hit) return { city: hit.city, tz: hit.tz };
      }
    } catch (e) { /* ignore */ }
    if (KNOWN_CITIES[q.toLowerCase()]) return { city: q, tz: KNOWN_CITIES[q.toLowerCase()] };
    try { new Intl.DateTimeFormat('en', { timeZone: q }); return { city: q.split('/').pop().replace(/_/g, ' '), tz: q }; } catch (e) { /* ignore */ }
    return { city: q, tz: 'UTC', invalid: true };
  }
  function zoneTime(now, tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short', day: '2-digit', month: 'short' }).formatToParts(now);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
      let hh = get('hour'); if (hh === '24') hh = '00';
      return { time: hh + ':' + get('minute'), day: get('weekday'), date: get('day') + ' ' + get('month'), hh: hh };
    } catch (e) { return { time: '--:--', day: '', date: '', hh: '00' }; }
  }
  reg({
    id: 'world_clock', name: 'Dual / World Timezone Card', desc: 'Dual world city timezones at a glance',
    icon: 'globe', cat: 'clocks',
    size: { w: 332, h: 82 }, min: { w: 240, h: 72 },
    defaults: { cities: 'London,Tokyo', format: '24h' },
    fields: [
      { key: 'cities', label: 'Cities (comma separated)', type: 'text', placeholder: 'London,Tokyo', hint: 'City names or IANA zones. Up to 3 cities.' },
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
    ],
    mount(inst) {
      const list = String(inst.opts.cities || 'London,Tokyo').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3).map(resolveZone);
      inst.body.innerHTML = '<div class="xw-world">' + list.map((z, i) =>
        '<div class="xw-world-col" data-zi="' + i + '"><div class="xw-world-city">' + esc(z.city) + '</div>' +
        '<div class="xw-world-time"></div><div class="xw-world-date"></div></div>'
      ).join('') + '</div>';
      const cols = Array.from(inst.body.querySelectorAll('.xw-world-col'));
      const paint = (now) => {
        const use24 = inst.opts.format !== '12h';
        list.forEach((z, i) => {
          const col = cols[i];
          if (!col) return;
          const zt = zoneTime(now, z.tz);
          let time = zt.time;
          if (!use24) {
            const h = Number(zt.hh);
            time = String(h % 12 || 12) + ':' + zt.time.slice(3) + ' ' + (h >= 12 ? 'PM' : 'AM');
          }
          const tEl = col.querySelector('.xw-world-time');
          const dEl = col.querySelector('.xw-world-date');
          if (tEl) tEl.textContent = time;
          if (dEl) dEl.textContent = zt.day + ' ' + zt.date;
        });
      };
      inst.tick = (ii, now, t) => { if (due(ii, 't', 1000, t) || !ii.state.had) { ii.state.had = true; paint(now); } };
      paint(new Date());
    },
  });

  /* 7. Typographic Word Clock (11x10 English matrix) */
  const WORD_GRID = [
    'ITLISASAMPM', 'ACQUARTERDC', 'TWENTYFIVEX', 'HALFTENURED', 'PASTOCLOCKW',
    'ONETWOTHREE', 'FOURTOSIXAB', 'SEVENEIGHTX', 'NINEELEVENX', 'TWELVEXXXXX',
  ];
  const WORD_POS = {};
  (function () {
    const words = ['IT', 'IS', 'AM', 'PM', 'QUARTER', 'TWENTY', 'FIVE', 'HALF', 'TEN', 'PAST', 'TO', 'OCLOCK',
      'ONE', 'TWO', 'THREE', 'FOUR', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'ELEVEN', 'TWELVE'];
    for (const wd of words) {
      for (let r = 0; r < WORD_GRID.length; r++) {
        const idx = WORD_GRID[r].indexOf(wd);
        if (idx >= 0) { WORD_POS[wd] = { r: r, c: idx, len: wd.length }; break; }
      }
    }
    WORD_POS.OCLOCK = { r: 4, c: 4, len: 6 };
    WORD_POS.QUARTER = { r: 1, c: 2, len: 7 };
    WORD_POS.TO = { r: 6, c: 4, len: 2 };
  })();
  function wordClockState(now, use24) {
    const words = ['IT', 'IS'];
    const m = now.getMinutes();
    let h = now.getHours() % 12;
    if (!use24) words.push(now.getHours() >= 12 ? 'PM' : 'AM');
    const steps = [
      [5, ['OCLOCK']], [10, ['FIVE', 'PAST']], [15, ['TEN', 'PAST']], [20, ['QUARTER', 'PAST']],
      [25, ['TWENTY', 'PAST']], [30, ['TWENTY', 'FIVE', 'PAST']], [35, ['HALF', 'PAST']],
      [40, ['TWENTY', 'FIVE', 'TO']], [45, ['TWENTY', 'TO']], [50, ['QUARTER', 'TO']],
      [55, ['TEN', 'TO']], [60, ['FIVE', 'TO']],
    ];
    const idx = Math.min(11, Math.floor((m + 2.5) / 5));
    const entry = steps[idx];
    const toNext = entry[1].indexOf('TO') >= 0;
    const hour = toNext ? (h + 1) % 12 : h;
    const hourWord = ['TWELVE', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN'][hour];
    words.push.apply(words, entry[1]);
    words.push(hourWord);
    if (entry[1][0] === 'OCLOCK') { /* OCLOCK already added by steps */ }
    const lit = new Set();
    for (const wd of words) {
      const p = WORD_POS[wd];
      if (!p) continue;
      for (let i = 0; i < p.len; i++) lit.add(p.r + ':' + (p.c + i));
    }
    return lit;
  }
  reg({
    id: 'word_clock', name: 'Typographic Word Clock', desc: 'Illuminated 11x10 English word clock',
    icon: 'clock', cat: 'clocks',
    size: { w: 256, h: 224 }, min: { w: 190, h: 170 },
    defaults: { format: '24h', showAmPm: true },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour (no AM/PM)' }, { value: '12h', label: '12-hour (AM/PM lit)' }] },
    ],
    mount(inst) {
      let html = '<div class="xw-word-grid">';
      for (let r = 0; r < WORD_GRID.length; r++) {
        for (let c = 0; c < WORD_GRID[r].length; c++) {
          const ch = WORD_GRID[r][c];
          html += '<span class="xw-word-l" data-pos="' + r + ':' + c + '">' + (ch === 'X' ? '&middot;' : ch) + '</span>';
        }
      }
      html += '</div><div class="xw-word-foot"></div>';
      inst.body.innerHTML = svgWrap(html, 'xw-word');
      const cells = Array.from(inst.body.querySelectorAll('.xw-word-l'));
      const foot = inst.q('.xw-word-foot');
      const grid = inst.q('.xw-word-grid');
      let lastKey = '';
      const paint = (now) => {
        const use24 = inst.opts.format !== '24h';
        const lit = wordClockState(now, !use24);
        cells.forEach((el) => el.classList.toggle('is-on', lit.has(el.dataset.pos)));
        foot.textContent = now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
      };
      inst.fit = () => {
        const r = inst.body.getBoundingClientRect();
        if (r.width < 20 || !grid) return;
        const size = Math.max(7, Math.min((r.width - 24) / 11 * 0.86, (r.height - 34) / 10 * 0.72));
        grid.style.fontSize = size.toFixed(1) + 'px';
      };
      inst.tick = (ii, now, t) => {
        const key = now.getHours() + ':' + now.getMinutes();
        if (key === lastKey) return;
        lastKey = key;
        paint(now);
      };
      paint(new Date());
      requestAnimationFrame(() => { try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ } });
    },
  });

  /* 8. Nothing Dot-Matrix Clock */
  const DOT_FONT = {
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    ':': ['00', '00', '11', '00', '00', '11', '00'],
  };
  function drawDotMatrix(canvas, text, opts) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width, h = rect.height;
    ctx.clearRect(0, 0, w, h);
    const chars = String(text).split('');
    const cols = chars.reduce((a, c) => a + (DOT_FONT[c] ? DOT_FONT[c][0].length : 5) + 1, -1);
    const rows = 7;
    const pad = Math.max(4, Math.min(w, h) * 0.08);
    const cell = Math.min((w - pad * 2) / cols, (h - pad * 2) / rows);
    const dotR = Math.max(0.7, cell * 0.34);
    const ox = (w - cell * cols) / 2, oy = (h - cell * rows) / 2 + cell * 0.02;
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    let ci = 0;
    const P = pal();
    chars.forEach((ch) => {
      const g = DOT_FONT[ch];
      if (!g) { ci += 5; return; }
      const gw = g[0].length;
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < gw; c++) {
          const on = g[r][c] === '1';
          const x = ox + (ci + c + 0.5) * cell, y = oy + (r + 0.5) * cell;
          ctx.beginPath();
          ctx.arc(x, y, on ? dotR : Math.max(0.5, dotR * 0.55), 0, Math.PI * 2);
          ctx.fillStyle = on ? (opts.accent ? P.accent : (light ? '#17181c' : '#f5f4f0')) : (light ? 'rgba(23,24,28,0.13)' : 'rgba(255,255,255,0.11)');
          ctx.fill();
        }
      }
      ci += gw + 1;
    });
  }
  reg({
    id: 'nothing_clock', name: 'Nothing Dot-Matrix Clock', desc: 'Dot-matrix Nothing OS digital clock',
    icon: 'clock', cat: 'nothing',
    size: { w: 242, h: 104 }, min: { w: 180, h: 82 },
    defaults: { format: '24h', showSeconds: true },
    fields: [
      { key: 'format', label: 'Time format', type: 'select', options: [{ value: '24h', label: '24-hour' }, { value: '12h', label: '12-hour' }] },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas><div class="xw-nothing-tag">GLYPH <i></i> CLOCK</div>';
      const canvas = inst.q('canvas');
      let last = '';
      const paint = (now) => {
        const tp = fitTextClock(now, inst.opts.format !== '12h', inst.opts.showSeconds === true);
        last = tp.text.replace(/\s?(AM|PM)$/, '');
        drawDotMatrix(canvas, last, { accent: false });
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => {
        const tp = fitTextClock(now, inst.opts.format !== '12h', inst.opts.showSeconds === true);
        const key = tp.text;
        if (key === last) return;
        paint(now);
      };
      requestAnimationFrame(() => paint(new Date()));
    },
  });

  /* 9. Nothing Dot-Matrix Weather */
  reg({
    id: 'nothing_weather', name: 'Nothing Dot-Matrix Weather', desc: 'Live dot-matrix temperature & forecast',
    icon: 'thermometer', cat: 'nothing',
    size: { w: 246, h: 98 }, min: { w: 190, h: 84 },
    defaults: { city: '', units: 'c' },
    fields: [
      { key: 'city', label: 'City', type: 'text', placeholder: 'e.g. London, Mumbai, Tokyo', hint: 'Live conditions from Open-Meteo (no API key).' },
      { key: 'units', label: 'Temperature unit', type: 'select', options: [{ value: 'c', label: 'Celsius' }, { value: 'f', label: 'Fahrenheit' }] },
    ],
    mount(inst) {
      const o = inst.opts;
      const units = o.units === 'f' ? 'f' : 'c';
      let data = null;
      let unsub = null;
      let timer = 0;
      let cancelled = false;
      const renderPrompt = (msg) => {
        inst.body.innerHTML = svgWrap(
          '<div class="xw-nw-prompt"><div class="xw-nw-city">DOT MATRIX WEATHER</div>' +
          '<p>' + esc(msg || 'Set a city to load live Open-Meteo conditions.') + '</p>' +
          '<div class="xw-nw-form"><input type="text" class="wg-input" placeholder="City name" aria-label="City name" /><button type="button" class="wg-btn is-primary is-sm">Load</button></div></div>', 'xw-nw');
        const input = inst.q('input'), btn = inst.q('button');
        const go = () => {
          const v = (input && input.value || '').trim();
          if (!v) return;
          inst.opts.city = v; o.city = v;
          try { SC.Widgets.save(); } catch (e) { /* ignore */ }
          data = null; load();
        };
        if (btn) btn.addEventListener('click', go);
        if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      };
      const cacheKey = () => 'split.wx.v1:' + String(o.city || '').trim().toLowerCase() + ':' + units;
      const render = () => {
        if (cancelled) return;
        if (!data) { renderPrompt(o.city ? 'Live weather is loading.' : ''); return; }
        const cur = data.cur || {};
        const temp = Math.round(Number(cur.temperature_2m));
        const mx = Math.round(Number((data.daily && data.daily.temperature_2m_max && data.daily.temperature_2m_max[0]) || 0));
        const mn = Math.round(Number((data.daily && data.daily.temperature_2m_min && data.daily.temperature_2m_min[0]) || 0));
        inst.body.innerHTML = svgWrap(
          '<div class="xw-nw-main"><canvas class="xw-nw-canvas"></canvas><div class="xw-nw-side">' +
          '<div class="xw-nw-deg">' + (units === 'f' ? '&deg;F' : '&deg;C') + '</div>' +
          '<div class="xw-nw-city">' + esc(data.label || o.city) + '</div>' +
          '<div class="xw-nw-cond">' + esc(weatherLabel(cur.weather_code)) + '</div>' +
          '<div class="xw-nw-hl">H ' + mx + '&deg; &middot; L ' + mn + '&deg;</div></div></div>' +
          '<div class="xw-nw-note">Open-Meteo &middot; updated ' + new Date(data.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) + '</div>', 'xw-nw');
        const c = inst.q('.xw-nw-canvas');
        try { drawDotMatrix(c, String(temp), { accent: false }); } catch (e) { /* ignore */ }
      };
      const load = () => {
        const city = String(o.city || '').trim();
        if (!city) { renderPrompt(''); return; }
        if (unsub) { unsub(); unsub = null; }
        const cached = LS.get(cacheKey(), null);
        if (cached && cached.data && Date.now() - cached.at < 10 * 60000) { data = cached; render(); }
        else { renderPrompt('Live weather is loading.'); }
        if (cached && Date.now() - cached.at < 10 * 60000) return;
        clearTimeout(timer);
        (async () => {
          try {
            const geoRes = await fetch('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1&language=en&format=json');
            if (!geoRes.ok) throw new Error('Geocoding failed');
            const geo = await geoRes.json();
            const hit = geo && geo.results && geo.results[0];
            if (!hit) throw new Error('City not found');
            const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(hit.latitude) +
              '&longitude=' + encodeURIComponent(hit.longitude) +
              '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto' +
              (units === 'f' ? '&temperature_unit=fahrenheit' : '');
            const res = await fetch(url);
            if (!res.ok) throw new Error('Weather request failed');
            const js = await res.json();
            if (cancelled) return;
            data = {
              at: Date.now(),
              label: hit.name,
              cur: js.current || {},
              daily: js.daily || {},
            };
            LS.set(cacheKey(), { at: data.at, data: data });
            render();
          } catch (err) {
            if (cancelled) return;
            if (cached && cached.data) { data = cached; render(); }
            else renderPrompt('Live weather unavailable - check the connection or city name. (' + ((err && err.message) || 'network error') + ')');
          }
        })();
        timer = setTimeout(() => { if (!cancelled) load(); }, 15 * 60000);
      };
      inst.fit = () => {
        if (!data) return;
        const c = inst.q('.xw-nw-canvas');
        if (!c) return;
        const cur = data.cur || {};
        try { drawDotMatrix(c, String(Math.round(Number(cur.temperature_2m))), { accent: false }); } catch (e) { /* ignore */ }
      };
      inst.tick = (ii, now, t) => { if (due(ii, 'wx', 60000, t) && o.city) { /* periodic refresh handled by timer */ } };
      inst.cleanup = () => { cancelled = true; clearTimeout(timer); if (unsub) unsub(); };
      load();
    },
  });

  /* 10. Nothing Uptime & Focus Dial */
  reg({
    id: 'nothing_uptime', name: 'Nothing Uptime & Focus Dial', desc: 'System uptime & click-to-start focus timer',
    icon: 'focus', cat: 'nothing',
    size: { w: 244, h: 98 }, min: { w: 190, h: 84 },
    defaults: { focusMinutes: 25 },
    fields: [
      { key: 'focusMinutes', label: 'Focus length', type: 'range', min: 5, max: 90, step: 5, unit: ' min' },
    ],
    mount(inst) {
      const totalMs = Math.max(5, Number(inst.opts.focusMinutes) || 25) * 60000;
      inst.body.innerHTML = svgWrap(
        '<div class="xw-nu-top"><canvas class="xw-nu-canvas"></canvas><button type="button" class="xw-nu-dial" aria-label="Start focus timer">' +
        '<span class="xw-nu-focus">25:00</span><small>FOCUS</small></button></div>' +
        '<div class="xw-nu-bottom"><span class="xw-nu-label">UPTIME</span><span class="xw-nu-val">--</span><span class="xw-nu-src"></span></div>', 'xw-nu');
      const canvas = inst.q('.xw-nu-canvas');
      const dial = inst.q('.xw-nu-dial');
      const focusEl = inst.q('.xw-nu-focus');
      const valEl = inst.q('.xw-nu-val');
      const srcEl = inst.q('.xw-nu-src');
      let snap = T.snapshot();
      let focusEnd = 0, focusRunning = false, focusRemain = totalMs;
      const unsub = T.subscribe((s) => {
        snap = s;
        const up = fmtUptime(s.uptimeSec);
        valEl.textContent = up;
        srcEl.textContent = s.uptimeLabel || (s.source === 'desktop' ? 'System uptime' : 'Session uptime');
      });
      const paint = (now, t) => {
        const sec = Math.floor(now.getSeconds());
        const upText = (snap.source === 'desktop' && snap.uptimeSec != null) ? '' : '';
        try { drawDotMatrix(canvas, pad2(now.getHours()) + ':' + pad2(now.getMinutes()), { accent: false }); } catch (e) { /* ignore */ }
        if (focusRunning) {
          focusRemain = Math.max(0, focusEnd - Date.now());
          if (focusRemain <= 0) {
            focusRunning = false; focusRemain = totalMs;
            focusEl.textContent = pad2(Math.floor(totalMs / 60000)) + ':' + pad2(Math.floor((totalMs % 60000) / 1000));
            dial.classList.remove('is-running');
            toast('Focus session complete - take a break.');
            try { if (SC.playSound) SC.playSound('bell'); } catch (e) { /* ignore */ }
          } else {
            focusEl.textContent = pad2(Math.floor(focusRemain / 60000)) + ':' + pad2(Math.floor((focusRemain % 60000) / 1000));
          }
        } else if (!dial.classList.contains('is-running')) {
          const mm = pad2(Math.floor(totalMs / 60000)), ss = pad2(Math.floor((totalMs % 60000) / 1000));
          if (focusEl.textContent !== mm + ':' + ss) focusEl.textContent = mm + ':' + ss;
        }
        dial.style.setProperty('--p', String(focusRunning ? 1 - focusRemain / totalMs : 0));
      };
      dial.addEventListener('click', () => {
        if (focusRunning) { focusRemain = Math.max(0, focusEnd - Date.now()); focusRunning = false; dial.classList.remove('is-running'); }
        else { focusEnd = Date.now() + (focusRemain > 0 ? focusRemain : totalMs); focusRunning = true; dial.classList.add('is-running'); }
      });
      inst.fit = () => paint(new Date(), nowMs());
      inst.tick = (ii, now, t) => { if (due(ii, 't', focusRunning ? 250 : 1000, t)) paint(now, t); };
      inst.cleanup = () => unsub();
      requestAnimationFrame(() => paint(new Date(), nowMs()));
    },
  });

  /* 11. Nothing Twin Analog Dials */
  reg({
    id: 'nothing_twin_dials', name: 'Nothing Twin Analog Dials', desc: 'Twin analog clock + live CPU/GPU/RAM dial',
    icon: 'cpu', cat: 'nothing',
    size: { w: 244, h: 120 }, min: { w: 190, h: 102 },
    defaults: { metric: 'cpu' },
    fields: [
      { key: 'metric', label: 'Second dial metric', type: 'select', options: [
        { value: 'cpu', label: 'CPU load' }, { value: 'gpu', label: 'GPU load' }, { value: 'ram', label: 'RAM usage' }, { value: 'battery', label: 'Battery level' },
      ] },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<canvas class="xw-twin-clock"></canvas><canvas class="xw-twin-gauge"></canvas>' +
        '<div class="xw-twin-cap"><span>TIME</span><span class="xw-twin-metric"></span></div>', 'xw-twin');
      const c1 = inst.q('.xw-twin-clock'), c2 = inst.q('.xw-twin-gauge');
      const cap = inst.q('.xw-twin-metric');
      const metric = inst.opts.metric || 'cpu';
      const labels = { cpu: 'CPU', gpu: 'GPU', ram: 'RAM', battery: 'BATTERY' };
      cap.textContent = labels[metric] || 'CPU';
      let snap = T.snapshot();
      const unsub = T.subscribe((s) => { snap = s; });
      const setup = (cv) => {
        const r = cv.getBoundingClientRect();
        if (r.width < 2) return null;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(r.width * dpr), bh = Math.round(r.height * dpr);
        if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
        const ctx = cv.getContext('2d');
        if (!ctx) return null;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { ctx: ctx, w: r.width, h: r.height };
      };
      const paint = (now) => {
        const P = pal();
        const f1 = setup(c1);
        if (f1) {
          drawAnalog(f1.ctx, f1.w, f1.h, now, { accent: P.accent, ink: P.light ? '#17181c' : '#f2f1ed', light: P.light, seconds: false, numerals: false });
        }
        const f2 = setup(c2);
        if (f2) {
          const ctx = f2.ctx, w = f2.w, h = f2.h;
          ctx.clearRect(0, 0, w, h);
          const cx = w / 2, cy = h / 2, R = Math.max(12, Math.min(w, h) / 2 - 5);
          let pct = null;
          if (metric === 'battery') pct = snap.battery ? snap.battery.levelPct : null;
          else if (metric === 'cpu') pct = snap.cpuPct;
          else if (metric === 'gpu') pct = snap.gpuPct;
          else if (metric === 'ram') pct = snap.ramPct;
          const val = pct == null ? null : clamp(Number(pct), 0, 100);
          ctx.strokeStyle = P.light ? 'rgba(20,30,50,0.14)' : 'rgba(255,255,255,0.13)';
          ctx.lineWidth = Math.max(3, R * 0.1);
          ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, Math.PI * 0.75, Math.PI * 2.25); ctx.stroke();
          ctx.strokeStyle = P.accent;
          ctx.lineWidth = Math.max(3, R * 0.1);
          ctx.lineCap = 'round';
          const frac = val == null ? 0 : val / 100;
          ctx.beginPath(); ctx.arc(cx, cy, R * 0.8, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * frac); ctx.stroke();
          ctx.fillStyle = P.light ? '#17181c' : '#f2f1ed';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = '700 ' + Math.round(R * 0.36) + 'px ' + F_MONO;
          ctx.fillText(val == null ? '--' : Math.round(val) + '%', cx, cy + 1);
          if (val == null) {
            ctx.font = '600 ' + Math.max(8, Math.round(R * 0.2)) + 'px ' + F_UI;
            ctx.fillStyle = P.light ? 'rgba(23,24,28,0.45)' : 'rgba(242,241,237,0.45)';
            ctx.fillText('desktop', cx, cy + R * 0.3);
          }
        }
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => { if (due(ii, 't', reducedMotion() ? 1000 : 500, t)) paint(now); };
      inst.cleanup = () => unsub();
      requestAnimationFrame(() => paint(new Date()));
    },
  });

  /* 12. Nothing Live Stock / Crypto Ticker */
  const COINS = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', DOGE: 'dogecoin', XRP: 'ripple', ADA: 'cardano', BNB: 'binancecoin', LTC: 'litecoin', DOT: 'polkadot', AVAX: 'avalanche-2' };
  reg({
    id: 'nothing_ticker', name: 'Nothing Live Stock / Crypto Ticker', desc: 'Live crypto & stock price ticker',
    icon: 'refresh', cat: 'nothing',
    size: { w: 262, h: 96 }, min: { w: 200, h: 84 },
    defaults: { symbols: 'BTC,NVDA' },
    fields: [
      { key: 'symbols', label: 'Ticker symbols', type: 'text', placeholder: 'BTC,NVDA', hint: 'Crypto pairs supported keylessly via CoinGecko (BTC, ETH, SOL, DOGE, XRP, ADA, BNB). Stock quotes need a market data feed and are shown honestly as unavailable.' },
    ],
    mount(inst) {
      const symbols = String(inst.opts.symbols || 'BTC,NVDA').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 6);
      let quotes = {};
      let status = 'loading';
      let timer = 0, cancelled = false;
      const render = () => {
        if (cancelled) return;
        const rows = symbols.map((sym) => {
          const id = COINS[sym];
          const q = quotes[sym];
          let val = 'unavailable', cls = 'is-muted';
          if (id) {
            if (q && typeof q.usd === 'number') { val = '$' + q.usd.toLocaleString(locale(), { maximumFractionDigits: q.usd < 1 ? 4 : 2 }); cls = ''; }
            else if (status === 'loading') { val = 'loading'; }
            else { val = 'feed offline'; }
          } else { val = 'no stock feed'; }
          return '<div class="xw-tick-row"><span class="xw-tick-sym">' + esc(sym) + '</span>' +
            '<span class="xw-tick-dot"></span><span class="xw-tick-val ' + cls + '">' + esc(val) + '</span></div>';
        }).join('');
        inst.body.innerHTML = svgWrap('<div class="xw-tick-head"><span>LIVE TICKER</span><span>' + (status === 'error' ? 'OFFLINE' : status === 'ok' ? 'COINGECKO' : 'SYNCING') + '</span></div>' +
          '<div class="xw-tick-list">' + rows + '</div>', 'xw-tick');
      };
      const load = async () => {
        const ids = symbols.map((s) => COINS[s]).filter(Boolean);
        if (!ids.length) { status = 'ok'; render(); return; }
        try {
          const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=' + encodeURIComponent(ids.join(',')) + '&vs_currencies=usd');
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const js = await res.json();
          if (cancelled) return;
          const next = {};
          for (const sym of symbols) {
            const id = COINS[sym];
            if (id && js[id] && typeof js[id].usd === 'number') next[sym] = js[id];
          }
          quotes = next; status = 'ok';
        } catch (e) { if (cancelled) return; status = 'error'; }
        render();
        clearTimeout(timer);
        timer = setTimeout(() => { if (!cancelled) load(); }, 120000);
      };
      inst.tick = (ii, now, t) => { if (due(ii, 'tk', 60000, t)) { /* periodic refresh via timer */ } };
      inst.cleanup = () => { cancelled = true; clearTimeout(timer); };
      render();
      load();
    },
  });

  /* 13. Nothing Quick Toggle Bar */
  reg({
    id: 'nothing_toggles', name: 'Nothing Quick Toggle Bar', desc: 'One-click Wi-Fi, Mute, Mic & Sleep bar',
    icon: 'grid', cat: 'nothing',
    size: { w: 266, h: 66 }, min: { w: 200, h: 56 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Availability', type: 'hint', hint: 'Mute controls the wallpaper audio/video in any host. Wi-Fi, microphone and sleep switch require the Windows desktop bridge and report honestly when unavailable.' },
    ],
    mount(inst) {
      const state = { wifi: false, mute: false, mic: false };
      const items = [
        { id: 'wifi', label: 'Wi-Fi', icon: 'globe' },
        { id: 'mute', label: 'Mute', icon: 'volume' },
        { id: 'mic', label: 'Mic', icon: 'focus' },
        { id: 'sleep', label: 'Sleep', icon: 'moon' },
      ];
      inst.body.innerHTML = svgWrap('<div class="xw-toggles">' + items.map((it) =>
        '<button type="button" class="xw-tog" data-tog="' + it.id + '" aria-pressed="false">' + ico(it.icon) + '<span>' + it.label + '</span></button>'
      ).join('') + '</div>', 'xw-toggles-wrap');
      const btns = Array.from(inst.body.querySelectorAll('.xw-tog'));
      const reflect = () => btns.forEach((b) => {
        const id = b.dataset.tog;
        const on = id === 'mute' ? state.mute : state[id] === true;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      const bridgeCall = (fn, arg) => {
        if (window.splitDesktop && typeof window.splitDesktop[fn] === 'function') {
          return Promise.resolve(window.splitDesktop[fn](arg)).catch(() => null);
        }
        return Promise.resolve(null);
      };
      inst.body.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-tog]');
        if (!btn) return;
        const id = btn.dataset.tog;
        if (id === 'mute') {
          state.mute = !state.mute;
          if (SC.Wallpaper && typeof SC.Wallpaper.setMuted === 'function') SC.Wallpaper.setMuted(state.mute);
          else {
            try { document.querySelectorAll('video').forEach((v) => { v.muted = state.mute; }); } catch (err) { /* ignore */ }
          }
          reflect();
          return;
        }
        if (id === 'wifi') {
          const res = await bridgeCall('toggleWifi', !state.wifi);
          if (res && res.ok !== false) { state.wifi = !state.wifi; reflect(); toast('Wi-Fi ' + (state.wifi ? 'on' : 'off')); }
          else toast('Wi-Fi switching is available in the Windows desktop app.');
          return;
        }
        if (id === 'mic') {
          const res = await bridgeCall('toggleMic', !state.mic);
          if (res && res.ok !== false) { state.mic = !state.mic; reflect(); toast('Microphone ' + (state.mic ? 'unmuted' : 'muted')); }
          else toast('Microphone mute is available in the Windows desktop app.');
          return;
        }
        if (id === 'sleep') {
          const res = await bridgeCall('sleep', true);
          if (!res || res.ok === false) toast('Sleep is available in the Windows desktop app.');
        }
      });
      if (SC.Wallpaper && typeof SC.Wallpaper.getConfig === 'function') {
        try { const c = SC.Wallpaper.getConfig(); state.mute = !!(c.audio && c.audio.muted); } catch (e) { /* ignore */ }
      }
      reflect();
    },
  });

  /* 14. Liquid-Glass Battery & BT Ring */
  reg({
    id: 'battery_ring', name: 'Liquid-Glass Battery & BT Ring', desc: 'Battery charge ring & Bluetooth levels',
    icon: 'battery', cat: 'glass',
    size: { w: 264, h: 102 }, min: { w: 200, h: 88 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Data source', type: 'hint', hint: 'Battery level comes from the Battery Status API (or desktop bridge). Bluetooth battery levels are only readable through the Windows desktop bridge.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-bat-ring"><svg viewBox="0 0 100 100" aria-hidden="true">' +
        '<circle class="xw-bat-track" cx="50" cy="50" r="40"></circle>' +
        '<circle class="xw-bat-fill" cx="50" cy="50" r="40" stroke-dasharray="251.3" stroke-dashoffset="251.3"></circle></svg>' +
        '<div class="xw-bat-center"><span class="xw-bat-pct">--%</span><small class="xw-bat-state">BATTERY</small></div></div>' +
        '<div class="xw-bat-side"><div class="xw-bat-title">POWER</div><div class="xw-bat-sub">Battery API</div>' +
        '<div class="xw-bt-list"><div class="xw-bt-empty">Bluetooth levels: desktop bridge only</div></div></div>', 'xw-bat');
      const fill = inst.q('.xw-bat-fill'), pct = inst.q('.xw-bat-pct'), st = inst.q('.xw-bat-state');
      const sub = inst.q('.xw-bat-sub'), btList = inst.q('.xw-bt-list');
      const unsub = T.subscribe((s) => {
        const b = s.battery;
        if (b && b.levelPct != null) {
          const lvl = clamp(Number(b.levelPct), 0, 100);
          pct.textContent = lvl + '%';
          st.textContent = b.charging ? 'CHARGING' : 'ON BATTERY';
          const C = 2 * Math.PI * 40;
          fill.style.strokeDashoffset = String(C * (1 - lvl / 100));
          fill.classList.toggle('is-charging', !!b.charging);
          sub.textContent = s.source === 'desktop' ? 'System battery' : 'Battery Status API';
          if (s.bridge && Array.isArray(s.bridge.bluetooth) && s.bridge.bluetooth.length) {
            btList.innerHTML = s.bridge.bluetooth.map((bt) =>
              '<div class="xw-bt-row"><span>' + esc(bt.name || 'Device') + '</span><b>' + (bt.levelPct != null ? Math.round(bt.levelPct) + '%' : '--') + '</b></div>'
            ).join('');
          }
        } else {
          pct.textContent = '--'; st.textContent = 'NO BATTERY API';
          sub.textContent = 'Unavailable in this browser';
        }
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 15. Sequoia Clean Month Calendar */
  reg({
    id: 'month_calendar', name: 'Sequoia Clean Month Calendar', desc: 'Interactive monthly calendar with arrows',
    icon: 'calendar', cat: 'productivity',
    size: { w: 256, h: 228 }, min: { w: 210, h: 196 },
    defaults: { weekStart: 'mon' },
    fields: [
      { key: 'weekStart', label: 'Week starts on', type: 'select', options: [{ value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }] },
    ],
    mount(inst) {
      const now = new Date();
      let year = now.getFullYear(), month = now.getMonth();
      const selected = { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
      inst.body.innerHTML = svgWrap(
        '<div class="xw-cal-head"><button type="button" data-cal="-1" aria-label="Previous month">' + ico('chevron-left') + '</button>' +
        '<div class="xw-cal-title"></div><button type="button" data-cal="1" aria-label="Next month">' + ico('chevron-right') + '</button></div>' +
        '<div class="xw-cal-grid"></div>', 'xw-cal');
      const title = inst.q('.xw-cal-title'), grid = inst.q('.xw-cal-grid');
      const paint = () => {
        const startMon = inst.opts.weekStart !== 'sun';
        const dayNames = startMon ? ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] : ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
        title.textContent = new Date(year, month, 1).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
        const first = new Date(year, month, 1);
        let lead = first.getDay() - (startMon ? 1 : 0);
        if (lead < 0) lead += 7;
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const today = new Date();
        let html = dayNames.map((d) => '<span class="xw-cal-wd">' + d + '</span>').join('');
        for (let i = 0; i < lead; i++) html += '<span class="xw-cal-day is-empty"></span>';
        for (let d = 1; d <= daysInMonth; d++) {
          const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === d;
          const isSel = selected.y === year && selected.m === month && selected.d === d;
          const isWeekend = ((first.getDay() + d - 1) % 7) === 0 || ((first.getDay() + d - 1) % 7) === 6;
          html += '<button type="button" class="xw-cal-day' + (isToday ? ' is-today' : '') + (isSel ? ' is-sel' : '') + (isWeekend ? ' is-weekend' : '') + '" data-day="' + d + '">' + d + '</button>';
        }
        grid.innerHTML = html;
      };
      inst.body.addEventListener('click', (e) => {
        const nav = e.target.closest('[data-cal]');
        if (nav) {
          month += Number(nav.dataset.cal);
          if (month < 0) { month = 11; year -= 1; }
          if (month > 11) { month = 0; year += 1; }
          paint(); return;
        }
        const day = e.target.closest('[data-day]');
        if (day) {
          selected.y = year; selected.m = month; selected.d = Number(day.dataset.day);
          paint();
        }
      });
      inst.tick = (ii, now2, t) => {
        if (!due(ii, 't', 60000, t)) return;
        const d = new Date();
        if (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) paint();
      };
      paint();
    },
  });

  /* 16. Polaroid Glass Photo Frame */
  reg({
    id: 'photo_frame', name: 'Polaroid Glass Photo Frame', desc: 'Frameless desktop photo & slideshow frame',
    icon: 'wallpaper', cat: 'glass',
    size: { w: 220, h: 222 }, min: { w: 168, h: 168 },
    defaults: { intervalSec: 10 },
    fields: [
      { key: 'intervalSec', label: 'Slideshow interval', type: 'range', min: 3, max: 60, step: 1, unit: ' s' },
      { key: 'note', label: 'Storage', type: 'hint', hint: 'Photos are resized locally and stored in this browser profile; they never leave the device.' },
    ],
    mount(inst) {
      const key = 'flipclock.photo.v1.' + inst.data.uid;
      let photos = LS.get(key, []);
      if (!Array.isArray(photos)) photos = [];
      let idx = 0;
      inst.body.innerHTML = svgWrap(
        '<div class="xw-photo-stage"></div>' +
        '<div class="xw-photo-bar"><input type="file" accept="image/*" hidden /><button type="button" class="wg-btn is-sm" data-photo-add>' + ico('upload') + 'Photo</button>' +
        '<button type="button" class="wg-btn is-sm" data-photo-next style="display:none">Next</button>' +
        '<button type="button" class="wg-btn is-sm is-danger" data-photo-del style="display:none">' + ico('trash') + '</button></div>', 'xw-photo');
      const stage = inst.q('.xw-photo-stage');
      const file = inst.q('input[type=file]');
      const nextBtn = inst.q('[data-photo-next]'), delBtn = inst.q('[data-photo-del]');
      const render = () => {
        if (!photos.length) {
          stage.innerHTML = '<div class="xw-photo-empty">' + ico('wallpaper') + '<span>No photo yet</span><small>Choose a local image for your glass frame</small></div>';
          nextBtn.style.display = 'none'; delBtn.style.display = 'none';
          return;
        }
        idx = ((idx % photos.length) + photos.length) % photos.length;
        const p = photos[idx];
        stage.innerHTML = '<img class="xw-photo-img" alt="Photo frame image" src="' + p.src + '" draggable="false" />' +
          (photos.length > 1 ? '<span class="xw-photo-count">' + (idx + 1) + ' / ' + photos.length + '</span>' : '');
        nextBtn.style.display = photos.length > 1 ? '' : 'none';
        delBtn.style.display = '';
      };
      inst.body.addEventListener('click', (e) => {
        if (e.target.closest('[data-photo-add]')) { file.value = ''; file.click(); }
        else if (e.target.closest('[data-photo-next]')) { idx = (idx + 1) % photos.length; render(); }
        else if (e.target.closest('[data-photo-del]')) {
          if (!photos.length) return;
          photos.splice(idx, 1);
          LS.set(key, photos);
          render();
          toast('Photo removed');
        }
      });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        if (!f) return;
        if (f.size > 25 * 1024 * 1024) { toast('Photo is larger than 25 MB'); return; }
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            try {
              const maxDim = 1000;
              const sc = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
              const c = document.createElement('canvas');
              c.width = Math.max(1, Math.round((img.naturalWidth || 1) * sc));
              c.height = Math.max(1, Math.round((img.naturalHeight || 1) * sc));
              const ctx = c.getContext('2d');
              ctx.drawImage(img, 0, 0, c.width, c.height);
              const src = c.toDataURL('image/jpeg', 0.84);
              photos.push({ src: src, name: f.name || 'Photo', at: Date.now() });
              while (photos.length > 6) photos.shift();
              const ok = LS.set(key, photos);
              if (!ok) { photos.pop(); toast('Could not save photo - browser storage is full.'); return; }
              idx = photos.length - 1;
              render();
              toast('Photo added to frame');
            } catch (err) { toast('Photo could not be processed'); }
          };
          img.onerror = () => toast('Photo could not be decoded');
          img.src = String(reader.result || '');
        };
        reader.onerror = () => toast('Could not read photo file');
        reader.readAsDataURL(f);
      });
      inst.tick = (ii, now, t) => {
        if (photos.length < 2) return;
        const ms = Math.max(3, Number(inst.opts.intervalSec) || 10) * 1000;
        if (due(ii, 'slide', ms, t)) { idx = (idx + 1) % photos.length; render(); }
      };
      render();
    },
  });

  /* 17. VisionOS Smart Summary Header */
  reg({
    id: 'smart_summary', name: 'VisionOS Smart Summary Header', desc: 'Smart daily greeting, clock & status line',
    icon: 'sun', cat: 'glass',
    size: { w: 328, h: 114 }, min: { w: 240, h: 96 },
    defaults: { name: '', showSeconds: false },
    fields: [
      { key: 'name', label: 'Your name (optional)', type: 'text', placeholder: 'e.g. Prayanshu' },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-sum-top"><div><div class="xw-sum-greet"></div><div class="xw-sum-date"></div></div>' +
        '<div class="xw-sum-clock"></div></div>' +
        '<div class="xw-sum-status"><span class="xw-sum-chip" data-sum="battery"></span><span class="xw-sum-chip" data-sum="weather"></span><span class="xw-sum-chip" data-sum="uptime"></span></div>', 'xw-sum');
      const greet = inst.q('.xw-sum-greet'), dateEl = inst.q('.xw-sum-date'), clockEl = inst.q('.xw-sum-clock');
      const batEl = inst.q('[data-sum="battery"]'), wxEl = inst.q('[data-sum="weather"]'), upEl = inst.q('[data-sum="uptime"]');
      let snap = T.snapshot();
      let wx = null;
      try {
        const w = SC.Widgets && typeof SC.Widgets._lastWeather === 'function' ? null : null;
      } catch (e) { /* ignore */ }
      const unsub = T.subscribe((s) => {
        snap = s;
        if (s.battery && s.battery.levelPct != null) {
          batEl.textContent = (s.battery.charging ? 'Charging ' : 'Battery ') + s.battery.levelPct + '%';
          batEl.classList.remove('is-off');
        } else { batEl.textContent = 'Battery n/a'; batEl.classList.add('is-off'); }
        upEl.textContent = s.source === 'desktop' ? 'Up ' + fmtUptime(s.uptimeSec) : 'Session ' + fmtUptime(s.uptimeSec);
      });
      const paint = (now) => {
        const h = now.getHours();
        const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Good night';
        const nm = String(inst.opts.name || '').trim();
        greet.textContent = part + (nm ? ', ' + nm : '');
        dateEl.textContent = now.toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
        clockEl.textContent = fitTextClock(now, getUse24(), inst.opts.showSeconds === true).text;
      };
      const checkWeather = () => {
        const c = LS.get('split.wx.v1:london:c', null);
        if (c && c.data && c.data.cur && c.data.cur.temperature_2m != null) {
          wxEl.textContent = Math.round(c.data.cur.temperature_2m) + '\u00B0C ' + weatherLabel(c.data.cur.weather_code);
          wxEl.classList.remove('is-off');
        } else {
          wxEl.textContent = 'Weather in widget';
          wxEl.classList.add('is-off');
        }
      };
      inst.tick = (ii, now, t) => {
        if (due(ii, 't', 1000, t)) paint(now);
        if (due(ii, 'w', 30000, t)) checkWeather();
      };
      inst.cleanup = () => unsub();
      paint(new Date());
      checkWeather();
    },
  });

  /* 18. Translucent Spotlight Pill */
  function evalMath(expr) {
    const src = String(expr || '').replace(/[×x]/g, '*').replace(/÷/g, '/').replace(/\s+/g, '');
    if (!/^[0-9+\-*/%^().]+$/.test(src) || !/[0-9]/.test(src)) return null;
    let pos = 0;
    function peek() { return src.charAt(pos); }
    function parseExpr() {
      let v = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = src[pos++];
        const r = parseTerm();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function parseTerm() {
      let v = parsePow();
      while (peek() === '*' || peek() === '/' || peek() === '%') {
        const op = src[pos++];
        const r = parsePow();
        v = op === '*' ? v * r : op === '/' ? v / r : v % r;
      }
      return v;
    }
    function parsePow() {
      let v = parseUnary();
      if (peek() === '^') { pos++; const r = parsePow(); v = Math.pow(v, r); }
      return v;
    }
    function parseUnary() {
      if (peek() === '-') { pos++; return -parseUnary(); }
      if (peek() === '+') { pos++; return parseUnary(); }
      return parseAtom();
    }
    function parseAtom() {
      if (peek() === '(') {
        pos++;
        const v = parseExpr();
        if (peek() !== ')') throw new Error('paren');
        pos++;
        return v;
      }
      const start = pos;
      while (pos < src.length && /[0-9.]/.test(peek())) pos++;
      if (pos === start) throw new Error('num');
      const n = parseFloat(src.slice(start, pos));
      if (!isFinite(n)) throw new Error('num');
      return n;
    }
    try {
      const v = parseExpr();
      if (pos !== src.length || !isFinite(v)) return null;
      return Math.abs(v) < 1e12 ? Math.round(v * 1e6) / 1e6 : v;
    } catch (e) { return null; }
  }
  const BUILTIN_APPS = [
    { label: 'Open Clock', hint: 'View', act: () => SC.switchView && SC.switchView('clock') },
    { label: 'Open Live Wallpaper', hint: 'View', act: () => SC.switchView && SC.switchView('wallpaper') },
    { label: 'Open Widgets', hint: 'View', act: () => SC.switchView && SC.switchView('widgets') },
    { label: 'Open Settings', hint: 'View', act: () => SC.switchView && SC.switchView('settings') },
    { label: 'Open World Clock', hint: 'View', act: () => SC.switchView && SC.switchView('world') },
    { label: 'Open Focus Timer', hint: 'View', act: () => SC.switchView && SC.switchView('focus') },
  ];
  reg({
    id: 'spotlight_pill', name: 'Translucent Spotlight Pill', desc: 'Press to search apps & calculate math',
    icon: 'search', cat: 'glass',
    size: { w: 344, h: 52 }, min: { w: 230, h: 48 },
    defaults: {},
    fields: [
      { key: 'note', label: 'What it searches', type: 'hint', hint: 'Search SPLIT views and add widgets directly from the results. Type any arithmetic expression (for example (12+8)*3/4) to calculate it instantly.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-spot">' + ico('search') +
        '<input type="text" class="xw-spot-input" placeholder="Search views, widgets or calculate 12*8." aria-label="Spotlight search" autocomplete="off" spellcheck="false" />' +
        '<kbd>Ctrl K</kbd></div><div class="xw-spot-results" hidden></div>', 'xw-spot-wrap');
      const wrap = inst.q('.xw-spot-wrap');
      const input = inst.q('.xw-spot-input');
      const results = inst.q('.xw-spot-results');
      let open = false, items = [];
      const close = () => { open = false; results.hidden = true; wrap.classList.remove('is-open'); };
      const compute = (q) => {
        const list = [];
        const query = q.trim();
        const m = evalMath(query);
        if (m != null) list.push({ label: String(m), hint: '= ' + query, act: () => { try { navigator.clipboard && navigator.clipboard.writeText(String(m)); } catch (e) { /* ignore */ } toast('Result ' + m + ' copied'); close(); input.value = ''; } });
        if (query) {
          const ql = query.toLowerCase();
          for (const a of BUILTIN_APPS) if (a.label.toLowerCase().indexOf(ql) >= 0) list.push({ label: a.label, hint: a.hint, act: () => { a.act(); close(); input.value = ''; } });
          for (const d of DEFS) {
            if (d.name.toLowerCase().indexOf(ql) >= 0) {
              list.push({ label: 'Add ' + d.name, hint: 'Widget', act: () => { try { SC.Widgets.add(d.id); toast(d.name + ' added to board'); } catch (e) { /* ignore */ } close(); input.value = ''; } });
            }
          }
        } else {
          for (const a of BUILTIN_APPS.slice(0, 4)) list.push({ label: a.label, hint: a.hint, act: () => { a.act(); close(); } });
        }
        return list.slice(0, 7);
      };
      const renderResults = () => {
        items = compute(input.value);
        if (!items.length) { results.innerHTML = '<div class="xw-spot-empty">No matches. Try "wallpaper" or 24*7.</div>'; }
        else {
          results.innerHTML = items.map((it, i) =>
            '<button type="button" class="xw-spot-item' + (i === 0 ? ' is-first' : '') + '" data-spot="' + i + '"><span>' + esc(it.label) + '</span><small>' + esc(it.hint) + '</small></button>'
          ).join('');
        }
        open = true; results.hidden = false; wrap.classList.add('is-open');
      };
      input.addEventListener('focus', renderResults);
      input.addEventListener('input', renderResults);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { close(); input.blur(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (items[0]) items[0].act(); }
      });
      results.addEventListener('mousedown', (e) => {
        const b = e.target.closest('[data-spot]');
        if (!b) return;
        e.preventDefault();
        const it = items[Number(b.dataset.spot)];
        if (it) it.act();
      });
      input.addEventListener('blur', () => setTimeout(close, 140));
      inst.cleanup = () => { close(); };
    },
  });

  /* 19. macOS Control Center Tile */
  reg({
    id: 'control_center', name: 'macOS Control Center Tile', desc: 'Quick volume, brightness & power sliders',
    icon: 'settings', cat: 'glass',
    size: { w: 280, h: 152 }, min: { w: 226, h: 132 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Controls', type: 'hint', hint: 'Volume adjusts media playback in this page. Brightness dims the whole display with a compositor overlay; desktop hosts can route it to the system brightness API instead. Lock and sleep require the desktop bridge.' },
    ],
    mount(inst) {
      let dim = 1;
      const dimEl = document.createElement('div');
      dimEl.className = 'xw-dim-layer';
      dimEl.style.pointerEvents = 'none';
      dimEl.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:60;transition:opacity .15s ease;';
      // Keep the overlay behind the wallpaper overlay only when control center is active:
      // instead of a global layer we apply a CSS filter to the app shell.
      const applyBrightness = (v) => {
        dim = clamp(Number(v) || 1, 0.35, 1);
        try {
          const main = document.querySelector('.app-main');
          if (main) main.style.filter = dim < 0.99 ? 'brightness(' + dim.toFixed(2) + ')' : '';
        } catch (e) { /* ignore */ }
      };
      const applyVolume = (v) => {
        const vol = clamp(Number(v) || 0, 0, 1);
        try { document.querySelectorAll('video, audio').forEach((m) => { m.volume = vol; if (vol === 0) m.muted = true; else if (m.muted && vol > 0) m.muted = false; }); } catch (e) { /* ignore */ }
        if (SC.Wallpaper && typeof SC.Wallpaper.setVolume === 'function') SC.Wallpaper.setVolume(vol);
      };
      inst.body.innerHTML = svgWrap(
        '<div class="xw-cc-row"><span class="xw-cc-ico">' + ico('volume') + '</span><input type="range" min="0" max="1" step="0.01" value="0.8" data-cc="vol" aria-label="Volume" /><span class="xw-cc-val" data-ccv="vol">80%</span></div>' +
        '<div class="xw-cc-row"><span class="xw-cc-ico">' + ico('sun') + '</span><input type="range" min="0.35" max="1" step="0.01" value="1" data-cc="bri" aria-label="Brightness" /><span class="xw-cc-val" data-ccv="bri">100%</span></div>' +
        '<div class="xw-cc-powers"><button type="button" class="xw-cc-btn" data-cc-act="lock">' + ico('lock') + 'Lock</button>' +
        '<button type="button" class="xw-cc-btn" data-cc-act="sleep">' + ico('moon') + 'Sleep</button>' +
        '<button type="button" class="xw-cc-btn" data-cc-act="settings">' + ico('settings') + 'Settings</button></div>', 'xw-cc');
      const volEl = inst.q('[data-cc="vol"]'), briEl = inst.q('[data-cc="bri"]');
      const volV = inst.q('[data-ccv="vol"]'), briV = inst.q('[data-ccv="bri"]');
      volEl.addEventListener('input', () => { volV.textContent = Math.round(volEl.value * 100) + '%'; applyVolume(Number(volEl.value)); });
      briEl.addEventListener('input', () => { briV.textContent = Math.round(briEl.value * 100) + '%'; applyBrightness(Number(briEl.value)); });
      inst.body.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-cc-act]');
        if (!b) return;
        const act = b.dataset.ccAct;
        if (act === 'settings') { if (SC.switchView) SC.switchView('settings'); return; }
        const fn = act === 'lock' ? 'lockWorkstation' : 'sleep';
        if (window.splitDesktop && typeof window.splitDesktop[fn] === 'function') {
          try {
            const r = await window.splitDesktop[fn]();
            if (r && r.ok === false) toast(r.message || 'Action unavailable');
            return;
          } catch (err) { /* fall through */ }
        }
        toast((act === 'lock' ? 'Locking the workstation' : 'Sleep') + ' is available in the Windows desktop app.');
      });
      inst.cleanup = () => { try { const main = document.querySelector('.app-main'); if (main) main.style.filter = ''; } catch (e) { /* ignore */ } };
    },
  });

  /* 20. Liquid-Glass App Dock Card */
  function parseDockApps(raw) {
    return String(raw || '').split('|').map((s) => s.trim()).filter(Boolean).map((entry) => {
      const i = entry.indexOf('=');
      if (i < 0) return { name: entry, target: entry };
      return { name: entry.slice(0, i).trim(), target: entry.slice(i + 1).trim() };
    }).slice(0, 8);
  }
  reg({
    id: 'app_dock', name: 'Liquid-Glass App Dock Card', desc: 'Custom floating glass app launcher dock',
    icon: 'grid', cat: 'glass',
    size: { w: 316, h: 76 }, min: { w: 228, h: 64 },
    defaults: { apps: 'Explorer=explorer.exe|Browser=https://google.com|Terminal=wt.exe|Notepad=notepad.exe|Calc=calc.exe' },
    fields: [
      { key: 'apps', label: 'Apps (Name=target|...)', type: 'text', placeholder: 'Explorer=explorer.exe|Browser=https://google.com', hint: 'Separate apps with | and map each to an executable, shell command or https URL.' },
    ],
    mount(inst) {
      const apps = parseDockApps(inst.opts.apps);
      inst.body.innerHTML = svgWrap('<div class="xw-dock">' + apps.map((a, i) =>
        '<button type="button" class="xw-dock-app" data-dock="' + i + '" title="' + esc(a.name + ' - ' + a.target) + '">' +
        '<span class="xw-dock-ico" style="--hue:' + ((i * 57 + 18) % 360) + '">' + esc((a.name[0] || '?').toUpperCase()) + '</span>' +
        '<small>' + esc(a.name) + '</small></button>'
      ).join('') + '</div>', 'xw-dock-wrap');
      inst.body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-dock]');
        if (!b) return;
        const app = apps[Number(b.dataset.dock)];
        if (app) openExternal(app.target);
      });
    },
  });

  /* 21. VisBubble Radial Spectrum */
  reg({
    id: 'vis_bubble', name: 'VisBubble Radial Spectrum', desc: 'Minimal floating soundwave bubble',
    icon: 'volume', cat: 'media',
    size: { w: 216, h: 216 }, min: { w: 150, h: 150 },
    defaults: { sensitivity: 1.2 },
    fields: [
      { key: 'sensitivity', label: 'Reactivity', type: 'range', min: 0.4, max: 2.4, step: 0.1, unit: 'x' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      const smooth = new Float32Array(48);
      const paint = (now, t) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 2) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width, h = rect.height;
        ctx.clearRect(0, 0, w, h);
        const P = pal();
        const cx = w / 2, cy = h / 2;
        const R = Math.max(16, Math.min(w, h) / 2 - 8);
        const levels = T.audioLevels();
        const sens = clamp(Number(inst.opts.sensitivity) || 1.2, 0.4, 2.4);
        const bars = 48;
        const audio = T.audioLevels();
        const active = levels && levels.length;
        const time = t / 1000;
        ctx.save();
        ctx.strokeStyle = P.accent;
        ctx.lineCap = 'round';
        for (let i = 0; i < bars; i++) {
          let a = 0;
          if (active) {
            const li = Math.floor((i / bars) * (levels.length * 0.75));
            a = (levels[li] / 255) * sens;
          } else {
            a = 0.08 + 0.04 * Math.sin(time * 1.4 + i * 0.5);
          }
          smooth[i] += (a - smooth[i]) * 0.35;
          const ang = (i / bars) * Math.PI * 2 - Math.PI / 2;
          const len = R * (0.13 + smooth[i] * 0.42);
          const r0 = R * 0.62;
          ctx.globalAlpha = active ? 0.82 : 0.35;
          ctx.lineWidth = Math.max(1.6, R * 0.028);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang) * (r0 + len), cy + Math.sin(ang) * (r0 + len));
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        const g = ctx.createRadialGradient(cx - R * 0.15, cy - R * 0.2, R * 0.1, cx, cy, R * 0.64);
        g.addColorStop(0, P.light ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.12)');
        g.addColorStop(1, P.light ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.03)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = P.light ? 'rgba(20,30,50,0.16)' : 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(cx, cy, R * 0.62, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = P.light ? 'rgba(23,24,28,0.42)' : 'rgba(242,241,237,0.42)';
        ctx.font = '600 ' + Math.max(8, Math.round(R * 0.1)) + 'px ' + F_UI;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(active ? 'AUDIO' : 'NO AUDIO', cx, cy);
        if (!active) {
          ctx.font = '500 ' + Math.max(7, Math.round(R * 0.075)) + 'px ' + F_UI;
          ctx.fillText('Play wallpaper with sound', cx, cy + R * 0.14);
        }
        ctx.restore();
      };
      inst.fit = () => paint(new Date(), nowMs());
      inst.tick = (ii, now, t) => {
        if (due(ii, 'f', reducedMotion() ? 150 : 33, t)) paint(now, t);
      };
      requestAnimationFrame(() => paint(new Date(), nowMs()));
    },
  });

  /* 22. Monstercat / Horizon Equalizer */
  reg({
    id: 'monstercat_eq', name: 'Monstercat / Horizon Equalizer', desc: 'Live 32-band desktop audio spectrum',
    icon: 'volume', cat: 'media',
    size: { w: 344, h: 112 }, min: { w: 230, h: 88 },
    defaults: { mode: 'bars' },
    fields: [
      { key: 'mode', label: 'Visual style', type: 'select', options: [{ value: 'bars', label: 'Horizon bars' }, { value: 'mirror', label: 'Mirrored bars' }] },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      const smooth = new Float32Array(32);
      const paint = (now, t) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 2) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width, h = rect.height;
        ctx.clearRect(0, 0, w, h);
        const P = pal();
        const levels = T.audioLevels();
        const active = !!(levels && levels.length);
        const sens = 1.35;
        const time = t / 1000;
        const n = 32;
        const gap = 3;
        const bwid = Math.max(2, (w - 8 - gap * (n - 1)) / n);
        const baseline = inst.opts.mode === 'mirror' ? h / 2 : h - 8;
        const grad = ctx.createLinearGradient(0, 6, 0, h - 4);
        grad.addColorStop(0, P.accent);
        grad.addColorStop(1, withAlpha(P.accent, 0.25));
        for (let i = 0; i < n; i++) {
          let a = 0;
          if (active) {
            const bin = Math.min(levels.length - 1, Math.floor(Math.pow(i / n, 1.35) * levels.length * 0.82));
            a = clamp((levels[bin] / 255) * sens, 0, 1.4);
          } else {
            a = 0.1 + 0.06 * (0.5 + 0.5 * Math.sin(time * 1.6 + i * 0.42));
          }
          smooth[i] += (a - smooth[i]) * 0.32;
          const bh2 = Math.max(2, Math.min(baseline - 6, smooth[i] * (h - 18)));
          const x = 4 + i * (bwid + gap);
          ctx.fillStyle = active ? grad : (P.light ? 'rgba(23,24,28,0.16)' : 'rgba(255,255,255,0.16)');
          if (inst.opts.mode === 'mirror') {
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(x, baseline - bh2 / 2, bwid, bh2, bwid / 2) : ctx.rect(x, baseline - bh2 / 2, bwid, bh2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(x, baseline - bh2, bwid, bh2, bwid / 2) : ctx.rect(x, baseline - bh2, bwid, bh2);
            ctx.fill();
          }
        }
        if (!active) {
          ctx.fillStyle = P.light ? 'rgba(23,24,28,0.42)' : 'rgba(242,241,237,0.42)';
          ctx.font = '600 9.5px ' + F_UI;
          ctx.textAlign = 'right'; ctx.textBaseline = 'top';
          ctx.fillText('IDLE - PLAY WALLPAPER AUDIO', w - 8, 5);
        }
      };
      inst.fit = () => paint(new Date(), nowMs());
      inst.tick = (ii, now, t) => { if (due(ii, 'f', reducedMotion() ? 150 : 33, t)) paint(now, t); };
      requestAnimationFrame(() => paint(new Date(), nowMs()));
    },
  });

  /* 23. Mini Floating Media Pill */
  reg({
    id: 'media_pill', name: 'Mini Floating Media Pill', desc: 'Now-playing track art & media controls',
    icon: 'play', cat: 'media',
    size: { w: 320, h: 68 }, min: { w: 240, h: 58 },
    defaults: { showSource: true },
    fields: [
      { key: 'note', label: 'Source', type: 'hint', hint: 'Reads the browser Media Session (set by this page or companion apps) and controls live wallpaper video/audio playback. Media Session metadata cannot be injected by a webpage without an active player.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-mp-art">' + ico('play') + '</div>' +
        '<div class="xw-mp-info"><div class="xw-mp-title">No media playing</div><div class="xw-mp-sub">Media Session idle</div></div>' +
        '<div class="xw-mp-ctrl"><button type="button" data-mp="prev" aria-label="Previous">' + ico('chevron-left') + '</button>' +
        '<button type="button" class="xw-mp-play" data-mp="play" aria-label="Play or pause">' + ico('play') + '</button>' +
        '<button type="button" data-mp="next" aria-label="Next">' + ico('chevron-right') + '</button></div>', 'xw-mp');
      const art = inst.q('.xw-mp-art'), title = inst.q('.xw-mp-title'), sub = inst.q('.xw-mp-sub');
      const playBtn = inst.q('[data-mp="play"]');
      const paint = () => {
        let meta = null, state = 'none';
        try { if (navigator.mediaSession) { meta = navigator.mediaSession.metadata; state = navigator.mediaSession.playbackState || 'none'; } } catch (e) { /* ignore */ }
        const media = Array.from(document.querySelectorAll('video, audio')).find((m) => (m.currentSrc || m.src) && !m.dataset.splitAnalyser);
        const anyMedia = Array.from(document.querySelectorAll('video, audio')).find((m) => (m.currentSrc || m.src));
        if (meta && meta.title) {
          title.textContent = meta.title;
          sub.textContent = (meta.artist || meta.album || 'Media Session') + (state === 'playing' ? ' - Playing' : state === 'paused' ? ' - Paused' : '');
          const artUrl = meta.artwork && meta.artwork.length ? meta.artwork[meta.artwork.length - 1].src : '';
          if (artUrl) { art.innerHTML = '<img src="' + esc(artUrl) + '" alt="" />'; } else { art.innerHTML = ico('play'); }
          playBtn.innerHTML = ico(state === 'playing' ? 'pause' : 'play');
        } else if (anyMedia) {
          const isVid = anyMedia.tagName === 'VIDEO';
          title.textContent = isVid ? 'SPLIT wallpaper media' : 'Page audio';
          sub.textContent = anyMedia.paused ? 'Paused' : 'Playing' + (isVid && anyMedia.loop ? ' - looping' : '');
          art.innerHTML = ico(isVid ? 'play' : 'volume');
          playBtn.innerHTML = ico(anyMedia.paused ? 'play' : 'pause');
        } else {
          title.textContent = 'No media playing';
          sub.textContent = 'Media Session idle';
          art.innerHTML = ico('play');
          playBtn.innerHTML = ico('play');
        }
      };
      inst.body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mp]');
        if (!b) return;
        const act = b.dataset.mp;
        const media = Array.from(document.querySelectorAll('video, audio')).find((m) => (m.currentSrc || m.src));
        if (act === 'play') {
          if (media) {
            if (media.paused) { Promise.resolve(media.play()).catch(() => toast('Playback was blocked by the browser')); }
            else media.pause();
          } else if (SC.Wallpaper && typeof SC.Wallpaper.togglePause === 'function') SC.Wallpaper.togglePause();
          paint();
        } else if (act === 'next') {
          if (SC.Wallpaper && typeof SC.Wallpaper.next === 'function') SC.Wallpaper.next();
          else toast('Playlist control is available in Live Wallpaper.');
        } else if (act === 'prev') {
          if (SC.Wallpaper && typeof SC.Wallpaper.prev === 'function') SC.Wallpaper.prev();
          else toast('Playlist control is available in Live Wallpaper.');
        }
      });
      inst.tick = (ii, now, t) => { if (due(ii, 'mp', 700, t)) paint(); };
      paint();
    },
  });

  /* 24. Orbital Ring Telemetry Cluster */
  reg({
    id: 'orbital_telemetry', name: 'Orbital Ring Telemetry Cluster', desc: 'CPU, RAM & GPU circular bezel gauges',
    icon: 'cpu', cat: 'performance',
    size: { w: 284, h: 114 }, min: { w: 220, h: 96 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Telemetry source', type: 'hint', hint: 'The Windows desktop host streams live CPU/GPU/RAM counters. In a plain browser, JS heap memory is shown for RAM and CPU/GPU report unavailable.' },
    ],
    mount(inst) {
      const gauges = [
        { key: 'cpu', label: 'CPU', color: '' },
        { key: 'ram', label: 'RAM', color: '' },
        { key: 'gpu', label: 'GPU', color: '' },
      ];
      inst.body.innerHTML = svgWrap('<div class="xw-orb">' + gauges.map((g) =>
        '<div class="xw-orb-g" data-g="' + g.key + '"><svg viewBox="0 0 100 100" aria-hidden="true">' +
        '<circle class="xw-orb-track" cx="50" cy="50" r="40"></circle>' +
        '<circle class="xw-orb-fill" cx="50" cy="50" r="40" stroke-dasharray="251.3" stroke-dashoffset="251.3"></circle></svg>' +
        '<div class="xw-orb-val">--</div><div class="xw-orb-lbl">' + g.label + '</div><small></small></div>'
      ).join('') + '</div>' +
      '<div class="xw-orb-note"></div>', 'xw-orb-wrap');
      const note = inst.q('.xw-orb-note');
      let unsub;
      const apply = (s) => {
        const map = { cpu: s.cpuPct, ram: s.ramPct, gpu: s.gpuPct };
        for (const g of gauges) {
          const el = inst.body.querySelector('[data-g="' + g.key + '"]');
          if (!el) continue;
          const v = map[g.key];
          const fill = el.querySelector('.xw-orb-fill');
          const val = el.querySelector('.xw-orb-val');
          const small = el.querySelector('small');
          if (v == null) {
            val.textContent = '--';
            fill.style.strokeDashoffset = '251.3';
            small.textContent = 'n/a';
            el.classList.add('is-off');
          } else {
            const pct = clamp(Number(v), 0, 100);
            val.textContent = Math.round(pct) + '%';
            fill.style.strokeDashoffset = String(251.3 * (1 - pct / 100));
            small.textContent = g.key === 'ram' ? (s.ramLabel || '') : '';
            el.classList.remove('is-off');
          }
        }
        note.textContent = s.source === 'desktop' ? 'Rust desktop bridge - live system counters' : 'Browser mode: CPU and GPU counters need the Windows desktop app.';
      };
      unsub = T.subscribe(apply);
      inst.cleanup = () => unsub();
      inst.tick = (ii, now, t) => { if (due(ii, 't', 4000, t)) T.refresh(); };
    },
  });

  /* 25. Minimal Sparkline History Graph */
  reg({
    id: 'sparkline_graph', name: 'Minimal Sparkline History Graph', desc: 'Live rolling CPU/RAM/GPU history graph',
    icon: 'cpu', cat: 'performance',
    size: { w: 276, h: 118 }, min: { w: 210, h: 96 },
    defaults: { metric: 'cpu' },
    fields: [
      { key: 'metric', label: 'Metric', type: 'select', options: [
        { value: 'cpu', label: 'CPU load' }, { value: 'gpu', label: 'GPU load' }, { value: 'ram', label: 'RAM usage' },
      ] },
      { key: 'note', label: 'Source', type: 'hint', hint: 'Samples once per second for the last 60 seconds. Browser mode only exposes JS heap memory; CPU and GPU history comes from the desktop bridge.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap('<div class="xw-spark-head"><span class="xw-spark-label"></span><span class="xw-spark-val">--</span></div>' +
        '<canvas class="xw-spark-canvas"></canvas><div class="xw-spark-note"></div>', 'xw-spark');
      const canvas = inst.q('.xw-spark-canvas');
      const labelEl = inst.q('.xw-spark-label'), valEl = inst.q('.xw-spark-val'), noteEl = inst.q('.xw-spark-note');
      const metric = inst.opts.metric || 'cpu';
      const names = { cpu: 'CPU LOAD', gpu: 'GPU LOAD', ram: 'RAM USAGE' };
      labelEl.textContent = names[metric] || 'CPU LOAD';
      const hist = new Array(60).fill(null);
      let snap = T.snapshot();
      const valFor = (s) => metric === 'cpu' ? s.cpuPct : metric === 'gpu' ? s.gpuPct : s.ramPct;
      const draw = () => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 2) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
        if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width, h = rect.height;
        ctx.clearRect(0, 0, w, h);
        const P = pal();
        ctx.strokeStyle = P.light ? 'rgba(20,30,50,0.1)' : 'rgba(255,255,255,0.09)';
        ctx.lineWidth = 1;
        for (let i = 1; i <= 3; i++) {
          const y = (h / 4) * i + 0.5;
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        const valid = hist.some((v) => v != null);
        if (!valid) {
          ctx.fillStyle = P.light ? 'rgba(23,24,28,0.4)' : 'rgba(242,241,237,0.4)';
          ctx.font = '600 10px ' + F_UI;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('No samples available in this browser', w / 2, h / 2);
          return;
        }
        const step = w / (hist.length - 1);
        const pts = [];
        hist.forEach((v, i) => {
          if (v == null) return;
          pts.push({ x: i * step, y: h - (clamp(v, 0, 100) / 100) * (h - 4) - 2 });
        });
        if (pts.length < 2) return;
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, withAlpha(P.accent, 0.34));
        grad.addColorStop(1, withAlpha(P.accent, 0));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = P.accent;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.stroke();
        ctx.lineTo(pts[pts.length - 1].x, h);
        ctx.lineTo(pts[0].x, h);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        const last = pts[pts.length - 1];
        ctx.fillStyle = P.accent;
        ctx.beginPath(); ctx.arc(last.x, last.y, 2.8, 0, Math.PI * 2); ctx.fill();
      };
      const unsub = T.subscribe((s) => {
        snap = s;
        const v = valFor(s);
        hist.push(v == null ? null : clamp(Number(v), 0, 100));
        if (hist.length > 60) hist.shift();
        valEl.textContent = v == null ? '--' : Math.round(v) + '%';
        noteEl.textContent = s.source === 'desktop' ? 'Desktop telemetry - 60 s window' : (metric === 'ram' ? 'JS heap - 60 s window' : 'Needs desktop bridge');
        draw();
      });
      inst.fit = () => draw();
      inst.cleanup = () => unsub();
    },
  });

  /* 26. Glass Drive Storage Vaults */
  reg({
    id: 'drive_vaults', name: 'Glass Drive Storage Vaults', desc: 'Storage drive capacity & free space bars',
    icon: 'grid', cat: 'performance',
    size: { w: 280, h: 126 }, min: { w: 210, h: 104 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Drives', type: 'hint', hint: 'The desktop bridge reports every fixed drive with capacity and free space. In a browser, the origin storage quota is shown instead.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap('<div class="xw-drives"></div>', 'xw-drives-wrap');
      const root = inst.q('.xw-drives');
      const unsub = T.subscribe((s) => {
        const list = (s.source === 'desktop' && s.drives && s.drives.length) ? s.drives : (s.storage || []);
        if (!list.length) {
          root.innerHTML = '<div class="xw-drives-empty">No drive information available.</div>';
          return;
        }
        root.innerHTML = list.map((d) => {
          const total = Number(d.totalMb) || 0;
          const used = d.usedMb != null ? Number(d.usedMb) : Math.max(0, total - (Number(d.freeMb) || 0));
          const pct = total > 0 ? clamp((used / total) * 100, 0, 100) : 0;
          const free = Math.max(0, total - used);
          return '<div class="xw-drive"><div class="xw-drive-top"><span class="xw-drive-name">' + esc(d.name || 'Drive') + '</span>' +
            '<span class="xw-drive-meta">' + fmtGb(free) + ' free of ' + fmtGb(total) + '</span></div>' +
            '<div class="xw-drive-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div></div>';
        }).join('');
        if (s.source !== 'desktop') {
          root.innerHTML += '<div class="xw-drives-note">Browser origin quota - drive letters need the desktop app.</div>';
        }
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 27. Network Speedometer & Ping */
  reg({
    id: 'net_speed_ping', name: 'Network Speedometer & Ping', desc: 'Live download/upload speed & latency ping',
    icon: 'globe', cat: 'performance',
    size: { w: 276, h: 108 }, min: { w: 210, h: 92 },
    defaults: { host: '1.1.1.1' },
    fields: [
      { key: 'host', label: 'Ping host', type: 'text', placeholder: '1.1.1.1', hint: 'Ping and per-second throughput are measured by the Windows desktop bridge. In a browser the Network Information API estimate is shown where available.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-net-rates"><div><small>DOWNLOAD</small><b data-net="down">--</b><span>Mbps</span></div>' +
        '<div><small>UPLOAD</small><b data-net="up">--</b><span>Mbps</span></div>' +
        '<div><small>PING</small><b data-net="ping">--</b><span>ms</span></div></div>' +
        '<div class="xw-net-note"></div>', 'xw-net');
      const downEl = inst.q('[data-net="down"]'), upEl = inst.q('[data-net="up"]'), pingEl = inst.q('[data-net="ping"]'), note = inst.q('.xw-net-note');
      const unsub = T.subscribe((s) => {
        const fmt = (v) => (v == null || !isFinite(v)) ? '--' : (Number(v) >= 100 ? Math.round(v) : Number(v).toFixed(1));
        downEl.textContent = fmt(s.netDownMbps);
        upEl.textContent = fmt(s.netUpMbps);
        pingEl.textContent = s.pingMs != null ? Math.round(s.pingMs) : '--';
        if (s.source === 'desktop') note.textContent = 'Desktop bridge' + (inst.opts.host ? ' - ping ' + inst.opts.host : '');
        else if (s.netLabel) note.textContent = 'Browser estimate: ' + s.netLabel + ' link' + (s.netRttMs != null ? ' - RTT ' + s.netRttMs + ' ms' : '');
        else note.textContent = 'Live throughput and ping need the desktop app';
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 28. Hardware Spec & Uptime Card */
  reg({
    id: 'hw_spec_card', name: 'Hardware Spec & Uptime Card', desc: 'Hardware CPU, GPU & RAM spec sheet',
    icon: 'cpu', cat: 'performance',
    size: { w: 316, h: 112 }, min: { w: 230, h: 94 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Detection', type: 'hint', hint: 'Reads logical CPUs, device memory, WebGL GPU name and uptime. Desktop hosts replace these with full CPU, GPU and RAM details.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-hw-grid">' +
        '<div><small>CPU</small><b data-hw="cpu">--</b></div>' +
        '<div><small>RAM</small><b data-hw="ram">--</b></div>' +
        '<div><small>GPU</small><b data-hw="gpu">--</b></div>' +
        '<div><small>UPTIME</small><b data-hw="up">--</b></div>' +
        '</div><div class="xw-hw-note"></div>', 'xw-hw');
      const set = (k, v) => { const el = inst.q('[data-hw="' + k + '"]'); if (el) el.textContent = v == null || v === '' ? '--' : String(v); };
      const note = inst.q('.xw-hw-note');
      const unsub = T.subscribe((s) => {
        const hw = s.hw || {};
        set('cpu', hw.cpuName || (hw.cpus ? hw.cpus + ' threads' : null));
        set('ram', hw.ramTotalMb ? fmtGb(hw.ramTotalMb) : (s.ramTotalMb ? fmtGb(s.ramTotalMb) : null));
        set('gpu', hw.gpu || s.gpuName || null);
        set('up', fmtUptime(s.uptimeSec));
        note.textContent = s.source === 'desktop' ? 'Desktop bridge - live hardware' : 'Browser APIs' + (hw.platform ? ' - ' + hw.platform : '');
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 29. Thermal & Power Wattage Pill */
  reg({
    id: 'thermal_power_pill', name: 'Thermal & Power Wattage Pill', desc: 'Live battery wattage & power state pill',
    icon: 'thermometer', cat: 'performance',
    size: { w: 280, h: 54 }, min: { w: 210, h: 48 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Sensors', type: 'hint', hint: 'Battery level and charging state come from the Battery Status API. Wattage and temperature require hardware sensors exposed by the desktop bridge.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-th-pill"><span class="xw-th-ico">' + ico('battery') + '</span>' +
        '<span class="xw-th-main" data-th="main">Checking power</span>' +
        '<span class="xw-th-sub" data-th="sub"></span></div>', 'xw-th');
      const main = inst.q('[data-th="main"]'), sub = inst.q('[data-th="sub"]');
      const unsub = T.subscribe((s) => {
        const b = s.battery;
        if (b && b.levelPct != null) {
          main.textContent = b.levelPct + '% ' + (b.charging ? 'charging' : 'on battery');
          const bits = [];
          if (s.watts != null) bits.push(Number(s.watts).toFixed(1) + ' W');
          if (b.tempC != null) bits.push(Math.round(b.tempC) + '\u00B0C');
          else if (s.battery.tempC != null) bits.push(Math.round(s.battery.tempC) + '\u00B0C');
          sub.textContent = bits.length ? bits.join(' - ') : 'Watts/temp: desktop only';
        } else {
          main.textContent = 'Power sensors unavailable';
          sub.textContent = s.source === 'desktop' ? 'No battery detected' : 'Battery API not exposed';
        }
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 30. Display Hz & Wallpaper FPS Badge */
  reg({
    id: 'display_fps_badge', name: 'Display Hz & Wallpaper FPS Badge', desc: 'Monitor resolution, refresh rate & FPS',
    icon: 'monitor', cat: 'performance',
    size: { w: 248, h: 64 }, min: { w: 190, h: 54 },
    defaults: {},
    fields: [
      { key: 'note', label: 'Measurement', type: 'hint', hint: 'Resolution and refresh rate are measured from this display; FPS is the animated frame rate of the SPLIT UI measured in real time.' },
    ],
    mount(inst) {
      inst.body.innerHTML = svgWrap(
        '<div class="xw-disp"><span class="xw-disp-res" data-d="res">--</span>' +
        '<span class="xw-disp-hz" data-d="hz">-- Hz</span><span class="xw-disp-fps" data-d="fps">-- FPS</span></div>', 'xw-disp-wrap');
      const res = inst.q('[data-d="res"]'), hz = inst.q('[data-d="hz"]'), fpsEl = inst.q('[data-d="fps"]');
      const unsub = T.subscribe((s) => {
        const d = (s.displays && s.displays[0]) || {};
        res.textContent = (d.width || '--') + ' x ' + (d.height || '--');
        hz.textContent = (d.refreshHz || T.hz() || '--') + ' Hz';
        fpsEl.textContent = (s.fps || 0) + ' FPS';
      });
      inst.cleanup = () => unsub();
    },
  });

  /* 31. Anime Vertical Kanji Banner */
  const KANJI = {
    tokyo: '東京', osaka: '大阪', kyoto: '京都', sapporo: '札幌', nagoya: '名古屋', fukuoka: '福岡', yokohama: '横浜',
    london: 'ロンドン', paris: 'パリ', 'new york': 'ニューヨーク', mumbai: 'ムンバイ', delhi: 'デリー', berlin: 'ベルリン',
    seoul: 'ソウル', beijing: '北京', shanghai: '上海', singapore: 'シンガポール', sydney: 'シドニー', toronto: 'トロント',
    dubai: 'ドバイ', moscow: 'モスクワ', 'los angeles': 'ロサンゼルス', rome: 'ローマ', madrid: 'マドリード',
  };
  reg({
    id: 'kanji_banner', name: 'Anime Vertical Kanji Banner', desc: 'Vertical Japanese kanji & city banner',
    icon: 'globe', cat: 'glass',
    size: { w: 196, h: 136 }, min: { w: 148, h: 112 },
    defaults: { city: 'TOKYO' },
    fields: [
      { key: 'city', label: 'City', type: 'text', placeholder: 'TOKYO', hint: 'Vertical kanji, local time and date for the city. Unknown cities show a romanized vertical banner.' },
    ],
    mount(inst) {
      const city = String(inst.opts.city || 'TOKYO').trim();
      const kanji = KANJI[city.toLowerCase()] || city.toUpperCase();
      const zone = resolveZone(city);
      inst.body.innerHTML = svgWrap(
        '<div class="xw-kanji-bg"></div>' +
        '<div class="xw-kanji-main">' + esc(kanji) + '</div>' +
        '<div class="xw-kanji-side"><span class="xw-kanji-city">' + esc(city.toUpperCase()) + '</span>' +
        '<span class="xw-kanji-time"></span><span class="xw-kanji-date"></span></div>' +
        '<div class="xw-kanji-seal">' + esc((city[0] || 'S').toUpperCase()) + '</div>', 'xw-kanji');
      const timeEl = inst.q('.xw-kanji-time'), dateEl = inst.q('.xw-kanji-date');
      const paint = (now) => {
        const zt = zoneTime(now, zone.tz);
        timeEl.textContent = zt.time;
        dateEl.textContent = zt.day + ' ' + zt.date;
      };
      inst.tick = (ii, now, t) => { if (due(ii, 't', 1000, t)) paint(now); };
      paint(new Date());
    },
  });

  /* =================================================================
     PACK CATALOG EXPORT
     ================================================================= */
  window.SplitWidgetPack = {
    version: '1.0.0',
    source: 'lite-wallpaper 3.0.3',
    catalog: DEFS.map((d) => ({ id: d.id, name: d.name, desc: d.desc, cat: d.cat, icon: d.icon, size: d.size })),
    count: DEFS.length,
  };
  try { document.documentElement.dataset.splitWidgetPack = String(DEFS.length); } catch (e) { /* ignore */ }
})();
