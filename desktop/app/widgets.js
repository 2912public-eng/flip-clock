/* =====================================================================
   SPLIT — Widget Board + Live Wallpaper System (widgets.js)
   - Widget library (20 types), drag/resize, options, saved layouts
   - Live wallpaper designer: live preview, presets, snapshots
   - Native bridges: Electron desktop (window.splitDesktop) and
     Android WebView (window.AndroidBridge) with honest web fallbacks
   ===================================================================== */
(function () {
  'use strict';

  const SC = window.SplitClock || (window.SplitClock = {});
  const F_UI = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
  const F_MONO = 'ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace';

  /* ── Tiny helpers ─────────────────────────────────────────── */
  const qs = (sel, root) => (root || document).querySelector(sel);
  const qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, '0');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const nowMs = () => (window.performance && performance.now ? performance.now() : Date.now());
  const ico = (name, cls) => '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';

  const LS = {
    get(key, fallback) {
      try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); }
      catch (e) { return fallback; }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
    },
    del(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } },
  };

  let uidSeq = 0;
  function uid(prefix) {
    uidSeq += 1;
    return (prefix || 'w') + Date.now().toString(36) + uidSeq.toString(36) + Math.floor(Math.random() * 1296).toString(36);
  }

  function toast(msg) {
    try { if (typeof SC.showToast === 'function') { SC.showToast(msg); return; } } catch (e) { /* ignore */ }
    console.log('[SPLIT] ' + msg);
  }

  function getUse24() {
    try { if (SC.settings && typeof SC.settings.format24 === 'boolean') return SC.settings.format24; } catch (e) { /* ignore */ }
    return true;
  }

  function timeParts(date, use24) {
    const h24 = date.getHours();
    const m = date.getMinutes();
    const s = date.getSeconds();
    return {
      h24: h24, h: use24 ? h24 : (h24 % 12 || 12),
      m: m, s: s, ampm: h24 >= 12 ? 'PM' : 'AM',
      hh: pad2(h24), mm: pad2(m), ss: pad2(s),
    };
  }

  function hexToRgb(hex) {
    let h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(h)) return [229, 169, 92];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgba(hex, a) {
    const c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function isLightColor(hex) {
    const c = hexToRgb(hex);
    return (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 > 165;
  }

  /* Read live CSS tokens once per second (theme/accent aware) */
  let palCache = null;
  let viewEl = null;
  function palette(force) {
    const t = nowMs();
    if (!force && palCache && t - palCache.at < 800) return palCache;
    let ink = '#f2f1ed', ink2 = 'rgba(242,241,237,.66)', ink3 = 'rgba(242,241,237,.44)', accent = '#e5a95c', rgb = '229, 169, 92';
    try {
      const cs = getComputedStyle(viewEl || document.documentElement);
      ink = cs.getPropertyValue('--wg-ink').trim() || ink;
      ink2 = cs.getPropertyValue('--wg-ink-2').trim() || ink2;
      ink3 = cs.getPropertyValue('--wg-ink-3').trim() || ink3;
      accent = cs.getPropertyValue('--accent').trim() || cs.getPropertyValue('--wg-accent').trim() || accent;
      rgb = cs.getPropertyValue('--wg-accent-rgb').trim() || rgb;
    } catch (e) { /* ignore */ }
    palCache = {
      ink: ink, ink2: ink2, ink3: ink3, accent: accent, rgb: rgb,
      light: document.documentElement.getAttribute('data-theme') === 'light', at: t,
    };
    return palCache;
  }

  function fitCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(rect.width * dpr);
    const bh = Math.round(rect.height * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: rect.width, h: rect.height, dpr: dpr };
  }

  function formatOffsetMin(mins) {
    const sign = mins >= 0 ? '+' : '-';
    const abs = Math.abs(mins);
    const h = Math.floor(abs / 60), m = abs % 60;
    return 'UTC' + sign + h + (m ? ':' + pad2(m) : '');
  }

  function dayOfYear(d) {
    const start = new Date(d.getFullYear(), 0, 1);
    return Math.floor((d - start) / 86400000) + 1;
  }
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    const y = t.getUTCFullYear();
    const start = new Date(Date.UTC(y, 0, 1));
    return Math.ceil((((t - start) / 86400000) + 1) / 7);
  }
  function isoDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function htmlDateValue(d) {
    return isoDate(d) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ── Widget type registry ─────────────────────────────────── */
  const TYPES = {};
  const CATEGORIES = [
    { id: 'clocks', label: 'Clock Widgets' },
    { id: 'nothing', label: 'Nothing OS' },
    { id: 'glass', label: 'Liquid Glass & System' },
    { id: 'media', label: 'Audio & Media' },
    { id: 'performance', label: 'Performance & Telemetry' },
    { id: 'weather', label: 'Weather & Time' },
    { id: 'productivity', label: 'Productivity' },
  ];
  function defType(def) { TYPES[def.id] = def; return def; }

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  /* ── Clocks: Flip / Retro (real split-flap engine) ────────── */
  function makeFlipType(retro) {
    return defType({
      id: retro ? 'retro' : 'flip',
      name: retro ? 'Retro Flip' : 'Digital Flip',
      desc: retro ? 'Warm vintage split-flap clock' : 'Signature split-flap clock with seconds',
      icon: retro ? 'star' : 'clock',
      cat: 'clocks',
      size: { w: 360, h: 200 }, min: { w: 230, h: 145 },
      defaults: { showSeconds: true, showDate: true, showAmPm: true },
      fields: [
        { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
        { key: 'showDate', label: 'Show date', type: 'toggle' },
        { key: 'showAmPm', label: 'AM/PM badge (12-hour time)', type: 'toggle' },
      ],
      mount(inst) {
        const o = inst.opts;
        inst.body.innerHTML =
          '<div class="wg-clock-col">' +
          '<div class="wg-flip-wrap' + (retro ? ' wg-retro-frame' : '') + '">' +
          '<div class="flip-clock wg-flip-el' + (retro ? ' wg-flip-retro' : '') + '"></div>' +
          '</div>' +
          (o.showDate !== false ? '<div class="wg-clock-date"></div>' : '') +
          '</div>';
        const wrap = inst.q('.wg-flip-wrap');
        const clockEl = inst.q('.wg-flip-el');
        const dateEl = inst.q('.wg-clock-date');
        let fw;
        try {
          if (typeof SC.FlipClockWidget !== 'function') throw new Error('engine missing');
          fw = new SC.FlipClockWidget(clockEl, {
            showHours: true, showMinutes: true,
            showSeconds: o.showSeconds !== false,
            showAmPmBadge: o.showAmPm !== false,
          });
        } catch (e) {
          inst.body.innerHTML = '<div class="wg-state">' + ico('clock') + '<p>Flip-clock engine is unavailable.</p></div>';
          return;
        }
        let lastSec = -1;
        const fit = () => {
          const r = wrap.getBoundingClientRect();
          const nw = clockEl.scrollWidth || clockEl.offsetWidth || 1;
          const nh = clockEl.scrollHeight || clockEl.offsetHeight || 1;
          if (r.width < 8 || r.height < 8) return;
          const pad = retro ? 22 : 8;
          const f = Math.min((r.width - pad) / nw, (r.height - pad) / nh, 1.5);
          clockEl.style.transform = 'scale(' + Math.max(0.22, f).toFixed(4) + ')';
        };
        inst.tick = (ii, now) => {
          const sec = now.getSeconds();
          if (sec === lastSec) return;
          lastSec = sec;
          const use24 = getUse24();
          let parts;
          if (typeof SC.formatClockParts === 'function') {
            parts = SC.formatClockParts(now, use24);
          } else {
            const tp = timeParts(now, use24);
            parts = { hours: pad2(tp.h), minutes: tp.mm, seconds: tp.ss, ampm: use24 ? '' : tp.ampm };
          }
          fw.setTime(parts, ii.state.started === true && !reducedMotion());
          ii.state.started = true;
          if (dateEl) dateEl.textContent = typeof SC.formatDateLine === 'function' ? SC.formatDateLine(now) : now.toDateString();
        };
        inst.fit = fit;
        requestAnimationFrame(() => { fit(); inst.tick(inst, new Date()); });
      },
    });
  }
  makeFlipType(false);
  makeFlipType(true);

  /* ── Shared canvas clock painters ─────────────────────────── */
  function drawAnalogFace(ctx, w, h, now, P, cfg) {
    cfg = cfg || {};
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const R = Math.max(16, Math.min(w, h) / 2 - 7);
    const light = P.light;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    rim.addColorStop(0, light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.34)');
    rim.addColorStop(0.48, light ? 'rgba(160,174,196,0.7)' : 'rgba(255,255,255,0.08)');
    rim.addColorStop(1, light ? 'rgba(70,86,110,0.55)' : 'rgba(0,0,0,0.5)');
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    const Ri = R - Math.max(5, R * 0.07);
    const face = ctx.createRadialGradient(cx - Ri * 0.3, cy - Ri * 0.4, Ri * 0.1, cx, cy, Ri);
    if (light) {
      face.addColorStop(0, 'rgba(255,255,255,0.92)');
      face.addColorStop(1, 'rgba(226,232,242,0.82)');
    } else {
      face.addColorStop(0, 'rgba(52,57,70,0.72)');
      face.addColorStop(1, 'rgba(10,12,17,0.78)');
    }
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(cx, cy, Ri, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = light ? 'rgba(20,32,52,0.16)' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, Ri - 0.5, 0, Math.PI * 2); ctx.stroke();

    /* Minute ticks */
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      const a = (i * 6 - 90) * Math.PI / 180;
      const r1 = Ri - (major ? Math.max(13, Ri * 0.15) : Math.max(6, Ri * 0.075));
      const r2 = Ri - Math.max(4, Ri * 0.045);
      const alpha = major ? (light ? 0.78 : 0.82) : (light ? 0.28 : 0.3);
      ctx.strokeStyle = P.ink;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = major ? Math.max(2, R * 0.032) : Math.max(1, R * 0.012);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (R > 56) {
      ctx.fillStyle = P.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const nums = cfg.numerals === false ? [] : [12, 3, 6, 9];
      ctx.globalAlpha = light ? 0.82 : 0.72;
      ctx.font = '600 ' + Math.round(R * 0.17) + 'px ' + F_UI;
      for (const n of nums) {
        const a = (n * 30 - 90) * Math.PI / 180;
        const rr2 = Ri * 0.76;
        ctx.fillText(String(n), cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 + 1);
      }
      ctx.globalAlpha = 1;
    }

    const ms = reducedMotion() ? 0 : now.getMilliseconds();
    const sec = now.getSeconds() + ms / 1000;
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;
    const hand = (angleDeg, len, width, color, tail) => {
      const a = (angleDeg - 90) * Math.PI / 180;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
    hand(hr * 30, Ri * 0.5, Math.max(4, R * 0.07), P.ink, Ri * 0.08);
    hand(min * 6, Ri * 0.74, Math.max(2.6, R * 0.045), P.ink, Ri * 0.1);
    ctx.restore();
    if (cfg.seconds !== false) hand(sec * 6, Ri * 0.8, Math.max(1.4, R * 0.018), P.accent, Ri * 0.18);
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, R * 0.052), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = light ? '#fff' : '#14161b';
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.2, R * 0.02), 0, Math.PI * 2); ctx.fill();
  }

  defType({
    id: 'analog', name: 'Analog Clock', desc: 'Classic sweeping analog dial',
    icon: 'focus', cat: 'clocks', noScroll: true,
    size: { w: 230, h: 230 }, min: { w: 150, h: 150 },
    defaults: { seconds: true, numerals: true },
    fields: [
      { key: 'seconds', label: 'Show second hand', type: 'toggle' },
      { key: 'numerals', label: 'Show numerals', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      const paint = (now) => {
        const f = fitCanvas(canvas);
        if (!f) return;
        drawAnalogFace(f.ctx, f.w, f.h, now, palette(), { seconds: inst.opts.seconds !== false, numerals: inst.opts.numerals !== false });
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => {
        const step = reducedMotion() ? 1000 : 40;
        if (t - (ii.state.last || 0) < step) return;
        ii.state.last = t;
        paint(now);
      };
      requestAnimationFrame(inst.fit);
    },
  });

  /* ── Vintage wristwatch ───────────────────────────────────── */
  function drawWristwatch(ctx, w, h, now, P, glass) {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const R = Math.max(28, Math.min(w * 0.43, h * 0.37));
    const ms = reducedMotion() ? 0 : now.getMilliseconds();
    const sec = now.getSeconds() + ms / 1000;
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;

    /* Lugs + crown */
    ctx.fillStyle = '#3a3d45';
    for (const sx of [-1, 1]) {
      rr(ctx, cx + sx * R * 0.55 - 6, cy - R - 14, 12, 22, 4); ctx.fill();
      rr(ctx, cx + sx * R * 0.55 - 6, cy + R - 8, 12, 22, 4); ctx.fill();
    }
    const cg = ctx.createLinearGradient(cx + R, cy - 8, cx + R + 10, cy + 8);
    cg.addColorStop(0, '#f4d9a0'); cg.addColorStop(0.5, '#b88d4e'); cg.addColorStop(1, '#6e5228');
    ctx.fillStyle = cg;
    rr(ctx, cx + R - 1, cy - 8, 11, 16, 4); ctx.fill();

    /* Bezel */
    const bezel = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    bezel.addColorStop(0, '#f7e3b8'); bezel.addColorStop(0.3, '#c9a15e');
    bezel.addColorStop(0.62, '#7a5c30'); bezel.addColorStop(0.85, '#d8b676'); bezel.addColorStop(1, '#6b5028');
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 9;
    ctx.fillStyle = bezel;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const Ri = R * 0.86;
    const dial = ctx.createRadialGradient(cx - Ri * 0.3, cy - Ri * 0.35, Ri * 0.1, cx, cy, Ri);
    dial.addColorStop(0, '#fbf3df'); dial.addColorStop(0.65, '#e9dcc0'); dial.addColorStop(1, '#c8b794');
    ctx.fillStyle = dial;
    ctx.beginPath(); ctx.arc(cx, cy, Ri, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(80,58,24,0.55)'; ctx.lineWidth = Math.max(1, R * 0.018);
    ctx.beginPath(); ctx.arc(cx, cy, Ri * 0.995, 0, Math.PI * 2); ctx.stroke();

    /* Minute track + numerals */
    ctx.strokeStyle = '#3b2c18';
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      const a = (i * 6 - 90) * Math.PI / 180;
      const r1 = Ri * (major ? 0.85 : 0.9), r2 = Ri * 0.95;
      ctx.globalAlpha = major ? 0.85 : 0.45;
      ctx.lineWidth = major ? Math.max(1.4, R * 0.02) : Math.max(0.7, R * 0.008);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (R > 46) {
      ctx.fillStyle = '#2d2213';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 ' + Math.round(R * 0.17) + 'px Georgia, "Times New Roman", serif';
      for (const n of [12, 3, 6, 9]) {
        const a = (n * 30 - 90) * Math.PI / 180;
        const rr2 = Ri * 0.68;
        ctx.fillText(String(n), cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 + 1);
      }
      ctx.font = '600 ' + Math.max(6, Math.round(R * 0.075)) + 'px ' + F_UI;
      ctx.globalAlpha = 0.65;
      ctx.fillText('SPLIT', cx, cy - Ri * 0.42);
      ctx.globalAlpha = 1;
      /* tiny date window */
      const dw = R * 0.24, dh = R * 0.16;
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      rr(ctx, cx + Ri * 0.34 - dw / 2, cy - dh / 2, dw, dh, 2); ctx.fill();
      ctx.strokeStyle = 'rgba(90,66,30,0.5)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#2d2213';
      ctx.font = '700 ' + Math.max(6, Math.round(R * 0.095)) + 'px ' + F_MONO;
      ctx.fillText(String(now.getDate()), cx + Ri * 0.34, cy + 1);
    }

    const hand = (angleDeg, len, width, color, tail) => {
      const a = (angleDeg - 90) * Math.PI / 180;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    hand(hr * 30, Ri * 0.46, Math.max(3.4, R * 0.065), '#2a2014', Ri * 0.08);
    hand(min * 6, Ri * 0.7, Math.max(2.2, R * 0.04), '#2a2014', Ri * 0.1);
    ctx.restore();
    hand(sec * 6, Ri * 0.78, Math.max(1.1, R * 0.016), '#b3432d', Ri * 0.2);
    ctx.fillStyle = '#c9a15e';
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, R * 0.055), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5c421d';
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.2, R * 0.022), 0, Math.PI * 2); ctx.fill();

  }

  defType({
    id: 'wristwatch', name: 'Vintage Wristwatch', desc: 'Leather strap heirloom with brass bezel',
    icon: 'star', cat: 'clocks', noScroll: true,
    size: { w: 250, h: 300 }, min: { w: 180, h: 220 },
    defaults: {},
    fields: [],
    mount(inst) {
      inst.body.innerHTML =
        '<div class="wg-watch-stage">' +
        '<div class="wg-watch-strap top"></div>' +
        '<canvas class="wg-watch"></canvas>' +
        '<div class="wg-watch-strap bottom"></div>' +
        '<div class="wg-watch-glass"></div>' +
        '</div>';
      const canvas = inst.q('.wg-watch');
      const stage = inst.q('.wg-watch-stage');
      const glass = inst.q('.wg-watch-glass');
      const paint = (now) => {
        const f = fitCanvas(canvas);
        if (!f) return;
        /* position glass relative to stage */
        const sr = stage.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
        const R = Math.max(28, Math.min(f.w * 0.43, f.h * 0.37));
        glass.style.position = 'absolute';
        glass.style.width = (R * 2) + 'px';
        glass.style.height = (R * 2) + 'px';
        glass.style.left = (cr.left - sr.left + f.w / 2 - R) + 'px';
        glass.style.top = (cr.top - sr.top + f.h / 2 - R) + 'px';
        drawWristwatch(f.ctx, f.w, f.h, now, palette(), glass);
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => {
        const step = reducedMotion() ? 1000 : 50;
        if (t - (ii.state.last || 0) < step) return;
        ii.state.last = t;
        paint(now);
      };
      requestAnimationFrame(inst.fit);
    },
  });

  /* ── Mechanical skeleton clock ────────────────────────────── */
  function drawGear(ctx, cx, cy, r, teeth, angle, color, inner) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    const steps = teeth * 4;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const rad = (i % 4 < 2) ? r : r * 0.85;
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = inner;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.66, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 0.34, Math.sin(a) * r * 0.34, r * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = inner;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawMechanical(ctx, w, h, now, P, t) {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const R = Math.max(34, Math.min(w, h) / 2 - 8);
    const light = P.light;
    const brass = light ? 'rgba(160,116,44,0.85)' : 'rgba(214,168,92,0.72)';
    const steel = light ? 'rgba(96,112,136,0.72)' : 'rgba(156,170,192,0.5)';
    const hole = light ? 'rgba(240,243,249,0.85)' : 'rgba(13,15,20,0.85)';
    const sec = now.getSeconds() + (reducedMotion() ? 0 : now.getMilliseconds() / 1000);
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;

    /* outer ring */
    ctx.strokeStyle = light ? 'rgba(20,32,52,0.2)' : 'rgba(255,255,255,0.14)';
    ctx.lineWidth = Math.max(1.5, R * 0.02);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i * 30 - 90) * Math.PI / 180;
      const r1 = R * 0.9, r2 = R * 0.97;
      ctx.strokeStyle = P.ink; ctx.globalAlpha = i % 3 === 0 ? 0.8 : 0.3;
      ctx.lineWidth = i % 3 === 0 ? Math.max(2, R * 0.03) : Math.max(1, R * 0.012);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const tsec = t / 1000;
    drawGear(ctx, cx - R * 0.31, cy - R * 0.12, R * 0.4, 18, tsec * 0.22, brass, hole);
    drawGear(ctx, cx + R * 0.3, cy + R * 0.08, R * 0.33, 15, -tsec * 0.22 * (0.4 / 0.33) + 0.3, steel, hole);
    drawGear(ctx, cx - R * 0.06, cy + R * 0.42, R * 0.25, 12, tsec * 0.22 * (0.4 / 0.25) + 0.7, brass, hole);

    const hand = (angleDeg, len, width, color, tail) => {
      const a = (angleDeg - 90) * Math.PI / 180;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    };
    const hrCol = light ? '#1c2433' : '#f2f1ed';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
    hand(hr * 30, R * 0.48, Math.max(3.6, R * 0.06), hrCol, R * 0.1);
    hand(min * 6, R * 0.72, Math.max(2.4, R * 0.04), hrCol, R * 0.12);
    ctx.restore();
    hand(sec * 6, R * 0.82, Math.max(1.3, R * 0.018), P.accent, R * 0.2);
    ctx.fillStyle = P.accent;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, R * 0.05), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hole;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.2, R * 0.02), 0, Math.PI * 2); ctx.fill();
  }

  defType({
    id: 'mechanical', name: 'Mechanical Clock', desc: 'Exposed brass gears and skeleton hands',
    icon: 'settings', cat: 'clocks', noScroll: true,
    size: { w: 250, h: 250 }, min: { w: 160, h: 160 },
    defaults: {},
    fields: [],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      inst.fit = () => {
        const f = fitCanvas(canvas);
        if (f) drawMechanical(f.ctx, f.w, f.h, new Date(), palette(), nowMs());
      };
      inst.tick = (ii, now, t) => {
        const step = reducedMotion() ? 500 : 40;
        if (t - (ii.state.last || 0) < step) return;
        ii.state.last = t;
        const f = fitCanvas(canvas);
        if (f) drawMechanical(f.ctx, f.w, f.h, now, palette(), t);
      };
      requestAnimationFrame(inst.fit);
    },
  });

  /* ── Minimal clock ────────────────────────────────────────── */
  defType({
    id: 'minimal', name: 'Minimal Clock', desc: 'Typography-first time and date',
    icon: 'minimal', cat: 'clocks',
    size: { w: 270, h: 165 }, min: { w: 180, h: 110 },
    defaults: { showSeconds: false, showDate: true, showAmPm: true },
    fields: [
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
      { key: 'showDate', label: 'Show date', type: 'toggle' },
      { key: 'showAmPm', label: 'AM/PM indicator (12-hour time)', type: 'toggle' },
    ],
    mount(inst) {
      const o = inst.opts;
      inst.body.innerHTML =
        '<div class="wg-minimal-clock"><div class="wg-minimal-time"></div>' +
        (o.showDate !== false ? '<div class="wg-minimal-date"></div>' : '') +
        '</div>';
      const timeEl = inst.q('.wg-minimal-time');
      const dateEl = inst.q('.wg-minimal-date');
      let lastSec = -1, lastDay = -1;
      const fit = () => {
        const bw = inst.body.clientWidth - 28;
        const use24 = getUse24();
        const chars = (use24 || o.showAmPm === false ? 5 : 8) + (o.showSeconds !== false ? 3 : 0);
        const size = clamp(bw / (chars * 0.6), 20, 150);
        timeEl.style.fontSize = size + 'px';
      };
      inst.tick = (ii, now) => {
        const sec = now.getSeconds();
        if (sec === lastSec) return;
        lastSec = sec;
        const tp = timeParts(now, getUse24());
        let txt = pad2(tp.h) + ':' + tp.mm;
        if (o.showSeconds !== false) txt += ':' + tp.ss;
        if (!getUse24() && o.showAmPm !== false) {
          txt += '<span style="font-size:0.32em;font-weight:650;letter-spacing:0.08em;margin-left:0.3em;vertical-align:0.55em;color:var(--wg-ink-3)">' + tp.ampm + '</span>';
        }
        timeEl.innerHTML = txt;
        if (dateEl) {
          const day = now.toDateString();
          if (day !== lastDay) {
            lastDay = day;
            dateEl.textContent = typeof SC.formatDateLine === 'function' ? SC.formatDateLine(now) : now.toDateString();
          }
        }
      };
      inst.fit = fit;
      requestAnimationFrame(() => { fit(); inst.tick(inst, new Date()); });
    },
  });

  /* ── World clock ──────────────────────────────────────────── */
  defType({
    id: 'world', name: 'World Clock', desc: 'One city, any timezone',
    icon: 'globe', cat: 'clocks',
    size: { w: 290, h: 175 }, min: { w: 200, h: 120 },
    defaults: { zone: 'Europe/London', city: 'London', label: '', showSeconds: true, showOffset: true },
    fields: [
      { key: 'zone', label: 'City / timezone', type: 'zone' },
      { key: 'label', label: 'Custom label (optional)', type: 'text', placeholder: 'e.g. HQ, Home' },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
      { key: 'showOffset', label: 'Show date and UTC offset', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML =
        '<div class="wg-world-widget">' +
        '<div class="wg-kicker wg-world-city"></div>' +
        '<div class="wg-world-time"></div>' +
        (inst.opts.showOffset !== false ? '<div class="wg-sub wg-world-sub"></div>' : '') +
        '</div>';
      const cityEl = inst.q('.wg-world-city');
      const timeEl = inst.q('.wg-world-time');
      const subEl = inst.q('.wg-world-sub');
      const tz = inst.opts.zone || 'UTC';
      cityEl.textContent = (inst.opts.label || inst.opts.city || tz).trim();
      let lastSec = -1;
      inst.tick = (ii, now) => {
        const sec = now.getSeconds();
        if (sec === lastSec) return;
        lastSec = sec;
        const use24 = getUse24();
        let h24, m, s, dateLabel;
        if (typeof SC.getZoneParts === 'function') {
          const zp = SC.getZoneParts(now, tz);
          h24 = zp.h24; m = zp.m; s = zp.s; dateLabel = zp.dateLabel;
        } else {
          h24 = now.getHours(); m = now.getMinutes(); s = now.getSeconds();
          dateLabel = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
        }
        const h = use24 ? h24 : (h24 % 12 || 12);
        let html = pad2(h) + ':' + pad2(m);
        if (inst.opts.showSeconds !== false) html += '<small>:' + pad2(s) + '</small>';
        if (!use24) html += '<small>' + (h24 >= 12 ? 'PM' : 'AM') + '</small>';
        timeEl.innerHTML = html;
        if (subEl) {
          const off = typeof SC.getZoneOffsetMinutes === 'function' ? SC.getZoneOffsetMinutes(now, tz) : -now.getTimezoneOffset();
          subEl.textContent = (dateLabel || '') + '  ·  ' + formatOffsetMin(off);
        }
      };
      requestAnimationFrame(() => inst.tick(inst, new Date()));
    },
  });

  /* ── Multi-timezone board ─────────────────────────────────── */
  defType({
    id: 'multitz', name: 'Multi Timezone', desc: 'Track several cities at a glance',
    icon: 'globe', cat: 'clocks',
    size: { w: 330, h: 270 }, min: { w: 235, h: 150 },
    defaults: {
      zones: [
        { city: 'New York', tz: 'America/New_York' },
        { city: 'London', tz: 'Europe/London' },
        { city: 'Tokyo', tz: 'Asia/Tokyo' },
      ],
    },
    fields: [
      { key: 'zones', label: 'Cities', type: 'zones', hint: 'Add up to 6 cities. Times follow each timezone automatically.' },
    ],
    mount(inst) {
      const zones = Array.isArray(inst.opts.zones) ? inst.opts.zones : [];
      if (!zones.length) {
        inst.body.innerHTML = '<div class="wg-state">' + ico('globe') + '<p>No timezones yet.</p><button type="button" class="wg-btn is-sm" data-open-edit>Add cities</button></div>';
        const b = inst.q('[data-open-edit]');
        if (b) b.addEventListener('click', () => openEditFor(inst.data.uid));
        return;
      }
      inst.body.innerHTML = '<div class="wg-tz-list">' + zones.map((z, i) =>
        '<div class="wg-tz-row"><span class="wg-tz-name">' + esc(z.city || z.tz) + '</span><span class="wg-tz-time" data-tz-idx="' + i + '"></span></div>'
      ).join('') + '</div>';
      const cells = qsa('.wg-tz-time', inst.body);
      let lastSec = -1;
      inst.tick = (ii, now) => {
        const sec = now.getSeconds();
        if (sec === lastSec) return;
        lastSec = sec;
        const use24 = getUse24();
        for (let i = 0; i < cells.length; i++) {
          const z = zones[i]; if (!z) continue;
          let h24, m, s;
          if (typeof SC.getZoneParts === 'function') {
            const zp = SC.getZoneParts(now, z.tz);
            h24 = zp.h24; m = zp.m; s = zp.s;
          } else {
            h24 = now.getHours(); m = now.getMinutes(); s = now.getSeconds();
          }
          const h = use24 ? h24 : (h24 % 12 || 12);
          const off = typeof SC.getZoneOffsetMinutes === 'function' ? SC.getZoneOffsetMinutes(now, z.tz) : -now.getTimezoneOffset();
          cells[i].innerHTML = pad2(h) + ':' + pad2(m) + (use24 ? '' : ' ' + (h24 >= 12 ? 'PM' : 'AM')) + '<small>' + formatOffsetMin(off) + '</small>';
        }
      };
      requestAnimationFrame(() => inst.tick(inst, new Date()));
    },
  });

  /* ── Date & calendar ──────────────────────────────────────── */
  defType({
    id: 'datecal', name: 'Date & Calendar', desc: 'Today at a glance with month grid',
    icon: 'calendar', cat: 'clocks',
    size: { w: 390, h: 275 }, min: { w: 260, h: 210 },
    defaults: { weekStart: 'mon' },
    fields: [
      { key: 'weekStart', label: 'Week starts on', type: 'select', options: [{ value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }] },
    ],
    mount(inst) {
      const o = inst.opts;
      inst.body.innerHTML =
        '<div class="wg-datecal">' +
        '<div class="wg-datecal-main">' +
        '<div class="wg-datecal-day"></div>' +
        '<div class="wg-datecal-sub"></div>' +
        '<div class="wg-datecal-sub2"></div>' +
        '</div>' +
        '<div class="wg-cal-wrap" style="flex:1;min-width:0;min-height:0;display:flex;flex-direction:column">' +
        '<div class="wg-cal-head">' +
        '<button type="button" class="wg-icon-btn" data-cal-prev aria-label="Previous month">' + ico('chevron-left') + '</button>' +
        '<button type="button" class="wg-cal-title" data-cal-today style="border:0;background:transparent;color:inherit;cursor:pointer;padding:4px 6px;border-radius:8px;font-family:inherit"></button>' +
        '<button type="button" class="wg-icon-btn" data-cal-next aria-label="Next month">' + ico('chevron-right') + '</button>' +
        '</div>' +
        '<div class="wg-cal-grid"></div>' +
        '</div></div>';
      const dayEl = inst.q('.wg-datecal-day');
      const subEl = inst.q('.wg-datecal-sub');
      const sub2El = inst.q('.wg-datecal-sub2');
      const titleEl = inst.q('.wg-cal-title');
      const gridEl = inst.q('.wg-cal-grid');
      const now0 = new Date();
      if (!inst.state.view) inst.state.view = { y: now0.getFullYear(), m: now0.getMonth() };
      let lastDayKey = '';
      const sameMonth = (d) => d.getFullYear() === inst.state.view.y && d.getMonth() === inst.state.view.m;
      function renderHead(now) {
        dayEl.textContent = now.getDate();
        subEl.textContent = now.toLocaleDateString(undefined, { weekday: 'short' }) + ' · ' + now.toLocaleDateString(undefined, { month: 'short' });
        sub2El.textContent = String(now.getFullYear());
      }
      function renderGrid(now) {
        const v = inst.state.view;
        const first = new Date(v.y, v.m, 1);
        const ws = o.weekStart === 'sun' ? 0 : 1;
        const offset = (first.getDay() - ws + 7) % 7;
        const start = new Date(v.y, v.m, 1 - offset);
        const dows = o.weekStart === 'sun' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
        let html = dows.map((d) => '<div class="wg-cal-dow">' + d + '</div>').join('');
        const todayKey = isoDate(now);
        for (let i = 0; i < 42; i++) {
          const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          const cls = 'wg-cal-day' + ((d.getMonth() !== v.m) ? ' is-out' : '') + (isoDate(d) === todayKey ? ' is-today' : '');
          html += '<button type="button" class="' + cls + '" tabindex="-1">' + d.getDate() + '</button>';
        }
        gridEl.innerHTML = html;
        titleEl.textContent = new Date(v.y, v.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      }
      function rerender() {
        const now = new Date();
        renderHead(now); renderGrid(now);
      }
      inst.q('[data-cal-prev]').addEventListener('click', () => {
        const v = inst.state.view;
        const d = new Date(v.y, v.m - 1, 1); v.y = d.getFullYear(); v.m = d.getMonth(); rerender();
      });
      inst.q('[data-cal-next]').addEventListener('click', () => {
        const v = inst.state.view;
        const d = new Date(v.y, v.m + 1, 1); v.y = d.getFullYear(); v.m = d.getMonth(); rerender();
      });
      titleEl.addEventListener('click', () => {
        const now = new Date(); inst.state.view = { y: now.getFullYear(), m: now.getMonth() }; rerender();
      });
      rerender();
      lastDayKey = isoDate(now0);
      inst.tick = (ii, now) => {
        const key = isoDate(now);
        if (key === lastDayKey) return;
        lastDayKey = key;
        if (!ii._viewTouched) { /* keep viewed month unless it was today's month */ }
        renderHead(now);
        const v = ii.state.view;
        const cur = new Date();
        if (v.y === cur.getFullYear() && v.m === cur.getMonth()) renderGrid(now);
      };
    },
  });

  /* ── Animated clock ───────────────────────────────────────── */
  const ANIM_THEMES = {
    aurora: ['#5ef2c4', '#6a8dff', '#c084fc'],
    neon: ['#ff4fd8', '#38e8ff', '#8b5cf6'],
    sunset: ['#ffb35c', '#ff6b8b', '#b06bff'],
    mono: ['#ffffff', '#c9ced8', '#8a93a3'],
  };
  function drawAnimatedClock(ctx, w, h, now, P, themeId, showSec, showDate) {
    ctx.clearRect(0, 0, w, h);
    const cols = ANIM_THEMES[themeId] || ANIM_THEMES.aurora;
    const t = reducedMotion() ? 0 : nowMs() / 1000;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const px = w * (0.22 + i * 0.3) + Math.sin(t * 0.35 + i * 2.1) * w * 0.14;
      const py = h * (0.35 + (i % 2) * 0.28) + Math.cos(t * 0.28 + i * 1.4) * h * 0.16;
      const rad = Math.max(w, h) * (0.42 + i * 0.06);
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, rgba(cols[i], P.light ? 0.3 : 0.34));
      g.addColorStop(0.5, rgba(cols[i], 0.09));
      g.addColorStop(1, rgba(cols[i], 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    /* floating sparkles */
    for (let i = 0; i < 22; i++) {
      const seed = i * 137.5;
      const x = ((seed * 7.13 + t * (8 + i % 5) * 1.5) % (w + 20)) - 10;
      const y = (Math.sin(seed + t * 0.6) * 0.5 + 0.5) * h;
      const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.3 + i));
      ctx.fillStyle = rgba(cols[i % 3], a * 0.75);
      ctx.beginPath(); ctx.arc(x, y, 1 + (i % 3) * 0.7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    const use24 = getUse24();
    const tp = timeParts(now, use24);
    const main = pad2(tp.h) + ':' + tp.mm + (showSec ? ':' + tp.ss : '');
    const maxW = w * 0.86;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let size = 64;
    ctx.font = '600 100px ' + F_UI;
    const mw = ctx.measureText(main).width || 1;
    size = Math.min(170, (maxW / mw) * 100, h * 0.44);
    ctx.font = '600 ' + size + 'px ' + F_UI;
    ctx.save();
    ctx.shadowColor = rgba(cols[0], 0.65);
    ctx.shadowBlur = Math.max(10, size * 0.18);
    const grad = ctx.createLinearGradient(w / 2 - maxW / 2, 0, w / 2 + maxW / 2, 0);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, cols[0]);
    grad.addColorStop(1, cols[1]);
    ctx.fillStyle = grad;
    ctx.fillText(main, w / 2, h * (showDate ? 0.44 : 0.5));
    ctx.restore();
    if (!use24) {
      ctx.font = '600 ' + Math.max(10, size * 0.2) + 'px ' + F_UI;
      ctx.fillStyle = rgba(cols[0], 0.9);
      ctx.fillText(tp.ampm, w / 2, h * (showDate ? 0.44 : 0.5) + size * 0.52);
    }
    if (showDate) {
      ctx.font = '600 ' + Math.max(9.5, size * 0.132) + 'px ' + F_UI;
      ctx.fillStyle = P.ink2;
      const line = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      ctx.fillText(line, w / 2, h * 0.81);
    }
  }

  defType({
    id: 'animated', name: 'Animated Clock', desc: 'Glowing ambient light motion clock',
    icon: 'moon', cat: 'clocks', noScroll: true,
    size: { w: 320, h: 195 }, min: { w: 210, h: 130 },
    defaults: { theme: 'aurora', showSeconds: true, showDate: true },
    fields: [
      {
        key: 'theme', label: 'Ambient theme', type: 'select', options: [
          { value: 'aurora', label: 'Aurora' }, { value: 'neon', label: 'Neon' },
          { value: 'sunset', label: 'Sunset' }, { value: 'mono', label: 'Monochrome' },
        ],
      },
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
      { key: 'showDate', label: 'Show date', type: 'toggle' },
    ],
    mount(inst) {
      inst.body.innerHTML = '<canvas class="wg-fill"></canvas>';
      const canvas = inst.q('canvas');
      const paint = (now) => {
        const f = fitCanvas(canvas);
        if (!f) return;
        drawAnimatedClock(f.ctx, f.w, f.h, now, palette(), inst.opts.theme, inst.opts.showSeconds !== false, inst.opts.showDate !== false);
      };
      inst.fit = () => paint(new Date());
      inst.tick = (ii, now, t) => {
        const step = reducedMotion() ? 1000 : 45;
        if (t - (ii.state.last || 0) < step) return;
        ii.state.last = t;
        paint(now);
      };
      requestAnimationFrame(inst.fit);
    },
  });

  /* ── Weather widget ───────────────────────────────────────── */
  const WX_CACHE_KEY = 'flipclock.weather.cache.v1';
  function wxCoordsKey(o) {
    if (!o || o.lat == null || o.lon == null) return '';
    return Number(o.lat).toFixed(2) + ',' + Number(o.lon).toFixed(2);
  }

  function wxMeta(code) {
    const c = Number(code);
    if (c === 0) return { label: 'Clear sky', kind: 'sun' };
    if (c === 1) return { label: 'Mainly clear', kind: 'sun' };
    if (c === 2) return { label: 'Partly cloudy', kind: 'cloud-sun' };
    if (c === 3) return { label: 'Overcast', kind: 'cloud' };
    if (c === 45 || c === 48) return { label: 'Fog', kind: 'fog' };
    if (c >= 51 && c <= 57) return { label: 'Drizzle', kind: 'rain' };
    if (c >= 61 && c <= 67) return { label: 'Rain', kind: 'rain' };
    if (c >= 71 && c <= 77) return { label: 'Snow', kind: 'snow' };
    if (c >= 80 && c <= 82) return { label: 'Rain showers', kind: 'rain' };
    if (c === 85 || c === 86) return { label: 'Snow showers', kind: 'snow' };
    if (c >= 95) return { label: 'Thunderstorm', kind: 'storm' };
    return { label: 'Weather', kind: 'cloud' };
  }

  function wxIconSvg(code, cls) {
    const kind = wxMeta(code).kind;
    const open = '<svg class="wx-icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    const cloud = '<path d="M7 17.5h10a3.8 3.8 0 0 0 .7-7.5A5.6 5.6 0 0 0 6.4 9.3 4.2 4.2 0 0 0 7 17.5z"/>';
    let inner = '';
    if (kind === 'sun') {
      inner = '<circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M18.6 5.4l-1.5 1.5M6.9 17.1l-1.5 1.5"/>';
    } else if (kind === 'cloud-sun') {
      inner = '<circle cx="8.5" cy="8.5" r="3" /><path d="M8.5 2.8v1.5M2.8 8.5h1.5M4.4 4.4l1 1"/><path d="M10 18.5h7.2a3.2 3.2 0 0 0 .6-6.3 4.8 4.8 0 0 0-9.2-1 3.5 3.5 0 0 0 1.4 7.3z"/>';
    } else if (kind === 'cloud') {
      inner = cloud;
    } else if (kind === 'fog') {
      inner = '<path d="M4 9.5h11a3 3 0 0 0 .5-6 4.5 4.5 0 0 0-8.4 1.3A3.4 3.4 0 0 0 4 9.5z"/><path d="M3.5 13.5h17M5.5 17h13M8 20.4h8"/>';
    } else if (kind === 'rain') {
      inner = cloud + '<path d="M8.5 19.4l-1 2.1M12.5 19.4l-1 2.1M16.5 19.4l-1 2.1"/>';
    } else if (kind === 'snow') {
      inner = cloud + '<path d="M8.5 19.2v2.2M7.4 20.3h2.2M12.5 19.2v2.2M11.4 20.3h2.2M16.5 19.2v2.2M15.4 20.3h2.2"/>';
    } else if (kind === 'storm') {
      inner = cloud + '<path d="M12.6 18.4l-2.1 2.7h2.4l-1 2.3" transform="translate(0 -2.2)"/>';
    }
    return open + inner + '</svg>';
  }

  function weatherEffect() {
    try {
      const sw = window.SplitWeather;
      if (!sw) return { id: 'none', label: 'None' };
      const cfg = sw.getConfig ? sw.getConfig() : null;
      if (!cfg || !cfg.enabled || !cfg.primary || cfg.primary === 'none') return { id: 'none', label: 'None' };
      const cat = sw.EFFECT_CATALOG || [];
      const hit = cat.find((e) => e.id === cfg.primary);
      return { id: cfg.primary, label: hit ? hit.label : cfg.primary };
    } catch (e) { return { id: 'none', label: 'None' }; }
  }

  function wxUnits(opts) {
    const f = opts.units === 'f';
    return {
      f: f, temp: (c) => (f ? c * 9 / 5 + 32 : c), unit: f ? 'F' : 'C',
      wind: (k) => (f ? k * 0.621371 : k), windUnit: f ? 'mph' : 'km/h',
    };
  }

  function relUpdated(ts) {
    if (!ts) return '';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 45) return 'Updated just now';
    const min = Math.round(sec / 60);
    if (min < 60) return 'Updated ' + min + 'm ago';
    const hr = Math.round(min / 60);
    return 'Updated ' + hr + 'h ago';
  }

  async function ensureWeather(inst) {
    if (!instances.has(inst.data.uid)) return;
    const o = inst.opts;
    const wx = inst.state.wx || (inst.state.wx = { status: 'empty' });
    if (!o.city || !String(o.city).trim()) {
      if (wx.status !== 'empty') { wx.status = 'empty'; wx.data = null; }
      return;
    }
    if (wx.loading) return;
    const key = wxCoordsKey(o);
    if (wx.coordsKey !== key || !wx.data) {
      const cache = LS.get(WX_CACHE_KEY, {}) || {};
      const hit = key ? cache[key] : null;
      if (hit && hit.data) {
        wx.status = 'ok'; wx.data = hit.data; wx.fetchedAt = hit.fetchedAt; wx.cityLabel = hit.city || o.city;
        wx.error = null; wx.coordsKey = key;
      }
    }
    if (!wx.data) {
      if (wx.error && !wx.force) return;
      const wasLoading = wx.status === 'loading';
      wx.status = 'loading'; wx.error = null; wx.coordsKey = key;
      if (inst.mounted && !wasLoading) remountWidget(inst);
      wx.force = false;
      await fetchWeather(inst, key);
      return;
    }
    const fresh = wx.fetchedAt && (Date.now() - wx.fetchedAt < 10 * 60 * 1000) && navigator.onLine !== false;
    if (fresh && !wx.force) return;
    wx.force = false;
    await fetchWeather(inst, key);
  }

  async function fetchWeather(inst, key) {
    if (!instances.has(inst.data.uid)) return;
    const o = inst.opts;
    const wx = inst.state.wx || (inst.state.wx = {});
    if (!o.city || !String(o.city).trim()) { wx.status = 'empty'; return; }
    const token = (wx.token || 0) + 1;
    wx.token = token;
    const hadData = Boolean(wx.data);
    const showSpinner = !hadData && wx.status !== 'loading';
    wx.loading = true;
    if (!hadData) { wx.status = 'loading'; wx.error = null; }
    if (inst.mounted && showSpinner) remountWidget(inst);
    try {
      let lat = o.lat, lon = o.lon, label = o.city;
      if (lat == null || lon == null) {
        const geoRes = await fetch('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(String(o.city).trim()) + '&count=1&language=en&format=json');
        if (!geoRes.ok) throw new Error('Geocoding failed (HTTP ' + geoRes.status + ')');
        const geo = await geoRes.json();
        const hit = geo && geo.results && geo.results[0];
        if (!hit) throw new Error('City not found');
        lat = hit.latitude; lon = hit.longitude;
        label = hit.name + (hit.country_code ? ', ' + hit.country_code : '');
        o.lat = lat; o.lon = lon;
        if (typeof o.label !== 'string' || !o.label) o.label = hit.name;
        saveLayoutSoon();
      }
      const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(lat) +
        '&longitude=' + encodeURIComponent(lon) +
        '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m' +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=4';
      const res = await fetch(url);
      if (!res.ok) throw new Error('Weather request failed (HTTP ' + res.status + ')');
      const data = await res.json();
      if (!data || !data.current || !data.daily) throw new Error('Incomplete weather response');
      if (!instances.has(inst.data.uid) || wx.token !== token) return;
      const cache = LS.get(WX_CACHE_KEY, {}) || {};
      const newKey = Number(lat).toFixed(2) + ',' + Number(lon).toFixed(2);
      cache[newKey] = { data: data, fetchedAt: Date.now(), city: label };
      const keys = Object.keys(cache);
      if (keys.length > 12) delete cache[keys[0]];
      LS.set(WX_CACHE_KEY, cache);
      wx.status = 'ok'; wx.data = data; wx.fetchedAt = Date.now();
      wx.cityLabel = label; wx.error = null; wx.coordsKey = newKey; wx.loading = false;
      remountWidget(inst);
    } catch (err) {
      if (!instances.has(inst.data.uid) || wx.token !== token) return;
      wx.loading = false;
      wx.error = (err && err.message) ? err.message : 'Network unavailable';
      wx.status = wx.data ? 'ok' : 'error';
      remountWidget(inst);
    }
  }

  defType({
    id: 'weather', name: 'Weather', desc: 'Live conditions via Open-Meteo (no API key)',
    icon: 'sun', cat: 'weather',
    size: { w: 330, h: 285 }, min: { w: 235, h: 185 },
    defaults: { city: '', lat: null, lon: null, units: 'c', showForecast: true, label: '' },
    fields: [
      { key: 'city', label: 'City', type: 'text', placeholder: 'e.g. London, Mumbai, Tokyo' },
      { key: 'units', label: 'Temperature unit', type: 'select', options: [{ value: 'c', label: 'Celsius (°C)' }, { value: 'f', label: 'Fahrenheit (°F)' }] },
      { key: 'showForecast', label: 'Show 3-day forecast', type: 'toggle' },
      { key: 'city', label: 'Live data note', type: 'hint', hint: 'Weather is fetched from Open-Meteo using standard browser networking. It works when internet access is available and falls back to the last cached reading; nothing is estimated.' },
    ],
    onOption(inst, key) {
      if (key === 'city') {
        const o = inst.opts;
        o.lat = null; o.lon = null;
        if (inst.state.wx) { inst.state.wx.data = null; inst.state.wx.status = 'loading'; inst.state.wx.error = null; }
        saveLayoutSoon();
        setTimeout(() => { if (instances.has(inst.data.uid)) fetchWeather(inst, ''); }, 30);
      }
    },
    mount(inst) {
      const o = inst.opts;
      const wx = inst.state.wx || (inst.state.wx = { status: 'empty' });
      const eff = weatherEffect();
      const effectNote = '<div class="wx-offline-note">Atmosphere effect: <strong>' + esc(eff.label) + '</strong></div>';
      const city = String(o.city || '').trim();

      const wireStateButtons = () => {
        const editBtn = inst.q('[data-wx-edit]');
        if (editBtn) editBtn.addEventListener('click', () => openEditFor(inst.data.uid));
        const retry = inst.q('[data-wx-refresh]');
        if (retry) retry.addEventListener('click', () => {
          if (inst.state.wx) { inst.state.wx.force = true; inst.state.wx.error = null; }
          if (inst.state.wx && inst.state.wx.data) remountWidget(inst);
          ensureWeather(inst);
        });
      };

      if (!city) {
        inst.body.innerHTML =
          '<div class="wg-state">' + ico('thermometer') +
          '<p>Choose a city to display live weather from Open-Meteo.</p>' +
          '<button type="button" class="wg-btn is-primary is-sm" data-wx-edit>Choose city</button>' +
          effectNote + '</div>';
        wireStateButtons();
        return;
      }
      if (wx.status === 'loading' && !wx.data) {
        inst.body.innerHTML =
          '<div class="wg-state"><div class="wg-spinner"></div><p>Loading live weather for ' + esc(city) + '…</p>' + effectNote + '</div>';
        setTimeout(() => ensureWeather(inst), 10);
        return;
      }
      if (!wx.data) {
        inst.body.innerHTML =
          '<div class="wg-state">' + ico('refresh') +
          '<p>Live weather could not be loaded for ' + esc(city) + '. Check the connection — the desktop and Android builds need internet access for Open-Meteo.</p>' +
          '<div class="wg-controls"><button type="button" class="wg-btn is-primary is-sm" data-wx-refresh>Retry</button>' +
          '<button type="button" class="wg-btn is-sm" data-wx-edit>Change city</button></div>' +
          effectNote + '</div>';
        wireStateButtons();
        setTimeout(() => { if (!wx.loading && !wx.data) ensureWeather(inst); }, 15);
        return;
      }

      const data = wx.data;
      const cur = data.current || {};
      const u = wxUnits(o);
      const meta = wxMeta(cur.weather_code);
      const stale = !navigator.onLine || (wx.fetchedAt && Date.now() - wx.fetchedAt > 30 * 60 * 1000);
      const temp = u.temp(Number(cur.temperature_2m));
      const feels = u.temp(Number(cur.apparent_temperature));
      const wind = u.wind(Number(cur.wind_speed_10m));
      const cityLabel = wx.cityLabel || city;
      let forecastHtml = '';
      if (o.showForecast !== false && data.daily && Array.isArray(data.daily.time) && data.daily.time.length > 1) {
        const days = [];
        for (let i = 1; i < Math.min(4, data.daily.time.length); i++) {
          days.push({
            label: new Date(data.daily.time[i] + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' }),
            hi: u.temp(Number(data.daily.temperature_2m_max[i])),
            lo: u.temp(Number(data.daily.temperature_2m_min[i])),
          });
        }
        if (days.length) {
          const allHi = Math.max.apply(null, days.map((d) => d.hi));
          const allLo = Math.min.apply(null, days.map((d) => d.lo));
          const span = Math.max(1, allHi - allLo);
          forecastHtml = '<div class="wg-divider"></div><div class="wx-days">' + days.map((d) => {
            const left = clamp(((d.lo - allLo) / span) * 100, 0, 92);
            const width = clamp(((d.hi - d.lo) / span) * 100, 8, 100 - left);
            return '<div class="wx-day"><span class="wx-day-name">' + esc(d.label) + '</span>' +
              '<span class="wx-day-bar"><i style="left:' + left.toFixed(1) + '%;width:' + width.toFixed(1) + '%"></i></span>' +
              '<span class="wx-day-hi">' + Math.round(d.hi) + '°</span><span class="wx-day-lo">' + Math.round(d.lo) + '°</span></div>';
          }).join('') + '</div>';
        }
      }
      inst.body.innerHTML =
        '<div class="wg-row" style="margin-bottom:6px">' +
        '<span class="wg-chip ' + (stale ? '' : 'is-ok') + '"><span class="wg-dot ' + (stale ? 'is-warn' : 'is-ok') + '"></span>' + (stale ? 'Cached' : 'Live') + ' · ' + esc(cityLabel) + '</span>' +
        '<button type="button" class="wg-icon-btn" data-wx-refresh title="Refresh weather">' + ico('refresh') + '</button>' +
        '</div>' +
        '<div class="wx-cond">' + wxIconSvg(cur.weather_code, '') +
        '<div><div class="wx-temp">' + Math.round(temp) + '<small>°' + u.unit + '</small></div>' +
        '<div class="wg-sub">' + esc(meta.label) + ' · Feels ' + Math.round(feels) + '°</div></div></div>' +
        '<div class="wg-row" style="margin-top:9px;flex-wrap:wrap;gap:6px">' +
        '<span class="wg-chip">Wind ' + Math.round(wind) + ' ' + u.windUnit + '</span>' +
        '<span class="wg-chip">Humidity ' + Math.round(Number(cur.relative_humidity_2m) || 0) + '%</span>' +
        '<span class="wg-chip"><span class="wg-dot is-idle"></span>' + esc(eff.label) + '</span>' +
        '</div>' + forecastHtml +
        '<div class="wx-offline-note"><span data-wx-updated>' + esc(relUpdated(wx.fetchedAt)) + '</span> · Open-Meteo' + (wx.error ? ' · refresh failed: ' + esc(wx.error) : '') + '</div>';
      wireStateButtons();
      const upEl = inst.q('[data-wx-updated]');
      inst.tick = (ii, now, t) => {
        if (!upEl) return;
        if (t - (ii.state.lastUpd || 0) < 15000) return;
        ii.state.lastUpd = t;
        upEl.textContent = relUpdated(wx.fetchedAt);
      };
      setTimeout(() => ensureWeather(inst), 20);
    },
  });

  /* ── Battery ──────────────────────────────────────────────── */
  function fmtBatteryTime(sec) {
    if (!isFinite(sec) || sec <= 0) return '—';
    const min = Math.round(sec / 60);
    if (min < 60) return min + ' min';
    return Math.floor(min / 60) + 'h ' + pad2(min % 60) + 'm';
  }

  defType({
    id: 'battery', name: 'Battery', desc: 'Real battery level when the browser exposes it',
    icon: 'battery', cat: 'performance',
    size: { w: 285, h: 180 }, min: { w: 205, h: 130 },
    defaults: {}, fields: [],
    mount(inst) {
      if (typeof navigator.getBattery !== 'function') {
        inst.body.innerHTML = '<div class="wg-state">' + ico('battery') +
          '<p>Battery Status API is not available in this environment. Level and charging state are left unavailable rather than estimated.</p></div>';
        return;
      }
      inst.body.innerHTML = '<div class="wg-state"><div class="wg-spinner"></div><p>Reading battery status…</p></div>';
      let cancelled = false;
      inst.cleanup = () => { cancelled = true; };
      navigator.getBattery().then((batt) => {
        if (cancelled || !instances.has(inst.data.uid)) return;
        inst.state.battery = batt;
        const paint = () => {
          if (!instances.has(inst.data.uid)) return;
          const lvl = Math.round((batt.level || 0) * 100);
          const charging = Boolean(batt.charging);
          const statusTxt = charging ? 'Charging' : 'On battery';
          const timeTxt = charging ? fmtBatteryTime(batt.chargingTime) : fmtBatteryTime(batt.dischargingTime);
          const color = lvl <= 15 ? 'is-bad' : lvl <= 35 ? 'is-warn' : 'is-ok';
          inst.body.innerHTML =
            '<div class="wg-metrics">' +
            '<div class="wg-metric is-wide"><div class="wg-metric-label"><span class="wg-dot ' + color + '"></span>Battery level</div>' +
            '<div class="wg-metric-value">' + lvl + '%<small>' + statusTxt + '</small></div>' +
            '<div class="wg-progress-track" style="margin-top:8px"><div class="wg-progress-fill" style="width:' + lvl + '%;transition:width 300ms ease"></div></div></div>' +
            '<div class="wg-metric"><div class="wg-metric-label">Status</div><div class="wg-metric-value" style="font-size:13px">' + statusTxt + '</div><div class="wg-metric-sub">' + (charging ? 'Plugged in' : 'Unplugged') + '</div></div>' +
            '<div class="wg-metric"><div class="wg-metric-label">' + (charging ? 'To full' : 'Remaining') + '</div><div class="wg-metric-value" style="font-size:13px">' + timeTxt + '</div><div class="wg-metric-sub">' + (timeTxt === '—' ? 'Not reported' : 'Browser estimate') + '</div></div>' +
            '</div>';
        };
        paint();
        batt.addEventListener('levelchange', paint);
        batt.addEventListener('chargingchange', paint);
        inst.cleanup = () => {
          cancelled = true;
          try { batt.removeEventListener('levelchange', paint); batt.removeEventListener('chargingchange', paint); } catch (e) { /* ignore */ }
        };
      }).catch(() => {
        if (!instances.has(inst.data.uid)) return;
        inst.body.innerHTML = '<div class="wg-state">' + ico('battery') +
          '<p>Battery status could not be read in this environment.</p></div>';
      });
    },
  });

  /* ── Stopwatch ────────────────────────────────────────────── */
  function fmtStopwatch(ms) {
    ms = Math.max(0, ms);
    const cs = Math.floor(ms / 10) % 100;
    const s = Math.floor(ms / 1000) % 60;
    const m = Math.floor(ms / 60000) % 60;
    const h = Math.floor(ms / 3600000);
    return (h > 0 ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s) + '.' + pad2(cs);
  }

  defType({
    id: 'stopwatch', name: 'Stopwatch', desc: 'Start, pause, lap and reset',
    icon: 'stopwatch', cat: 'productivity',
    size: { w: 310, h: 235 }, min: { w: 220, h: 175 },
    defaults: {}, fields: [],
    mount(inst) {
      const st = inst.state.sw || (inst.state.sw = { running: false, startedAt: 0, elapsed: 0, laps: [] });
      const nowPerf = () => (window.performance && performance.now ? performance.now() : Date.now());
      const elapsed = () => st.elapsed + (st.running ? Math.max(0, nowPerf() - st.startedAt) : 0);
      inst.body.innerHTML =
        '<div class="wg-center-col">' +
        '<div class="wg-timer-digits" data-sw-time>00:00.00</div>' +
        '<div class="wg-controls">' +
        '<button type="button" class="wg-btn is-primary is-sm" data-sw-toggle></button>' +
        '<button type="button" class="wg-btn is-sm" data-sw-lap>Lap</button>' +
        '<button type="button" class="wg-btn is-sm is-ghost" data-sw-reset>Reset</button>' +
        '</div>' +
        '<div class="wg-laps" data-sw-laps style="width:100%"></div>' +
        '</div>';
      const timeEl = inst.q('[data-sw-time]');
      const toggleBtn = inst.q('[data-sw-toggle]');
      const lapsEl = inst.q('[data-sw-laps]');
      const paintLaps = () => {
        lapsEl.innerHTML = st.laps.slice().reverse().map((l) =>
          '<div class="wg-lap"><span>Lap ' + l.n + '</span><span>' + fmtStopwatch(l.t) + '</span></div>'
        ).join('');
      };
      const syncBtn = () => { toggleBtn.textContent = st.running ? 'Pause' : (elapsed() > 0 ? 'Resume' : 'Start'); };
      toggleBtn.addEventListener('click', () => {
        if (st.running) { st.elapsed = elapsed(); st.running = false; }
        else { st.startedAt = nowPerf(); st.running = true; }
        syncBtn();
        inst.tick(inst, new Date(), nowMs());
      });
      inst.q('[data-sw-lap]').addEventListener('click', () => {
        if (!st.running && elapsed() <= 0) return;
        st.laps.push({ n: st.laps.length + 1, t: elapsed() });
        if (st.laps.length > 30) st.laps.shift();
        paintLaps();
      });
      inst.q('[data-sw-reset]').addEventListener('click', () => {
        st.running = false; st.elapsed = 0; st.laps = []; st.startedAt = 0;
        timeEl.textContent = '00:00.00'; syncBtn(); paintLaps();
      });
      syncBtn(); paintLaps();
      inst.tick = (ii, now, t) => {
        if (t - (ii.state.last || 0) < 30) return;
        ii.state.last = t;
        const ms = elapsed();
        const txt = fmtStopwatch(ms);
        if (timeEl.textContent !== txt) timeEl.textContent = txt;
      };
    },
  });

  /* ── Countdown ────────────────────────────────────────────── */
  function nextNewYearValue() {
    const d = new Date();
    return (d.getFullYear() + 1) + '-01-01T00:00';
  }
  defType({
    id: 'countdown', name: 'Countdown', desc: 'Days, hours, minutes and seconds to an event',
    icon: 'timer', cat: 'productivity',
    size: { w: 300, h: 200 }, min: { w: 215, h: 145 },
    defaults: () => ({ label: 'New Year', target: nextNewYearValue() }),
    fields: [
      { key: 'label', label: 'Event name', type: 'text', placeholder: 'e.g. Launch day' },
      { key: 'target', label: 'Target date & time', type: 'datetime-local' },
    ],
    mount(inst) {
      const o = inst.opts;
      const targetDate = o.target ? new Date(o.target) : null;
      const valid = targetDate && !isNaN(targetDate.getTime());
      if (!valid) {
        inst.body.innerHTML = '<div class="wg-state">' + ico('timer') + '<p>Set a target date and time to start the countdown.</p><button type="button" class="wg-btn is-sm is-primary" data-cd-edit>Set target</button></div>';
        const b = inst.q('[data-cd-edit]');
        if (b) b.addEventListener('click', () => openEditFor(inst.data.uid));
        return;
      }
      inst.body.innerHTML =
        '<div class="wg-center-col">' +
        '<div class="wg-kicker">' + esc(o.label || 'Countdown') + '</div>' +
        '<div class="wg-timer-digits" data-cd-time style="font-size:clamp(22px,13cqw,42px)">00:00:00</div>' +
        '<div class="wg-kicker" style="font-size:8.5px;letter-spacing:0.12em">DAYS · HRS · MIN · SEC</div>' +
        '<div class="wg-sub" data-cd-date></div>' +
        '</div>';
      const timeEl = inst.q('[data-cd-time]');
      const dateEl = inst.q('[data-cd-date]');
      dateEl.textContent = targetDate.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      inst.state.cdDone = false;
      inst.tick = (ii, now, t) => {
        if (t - (ii.state.last || 0) < 200) return;
        ii.state.last = t;
        let diff = targetDate.getTime() - now.getTime();
        if (diff <= 0) {
          timeEl.textContent = '00:00:00:00';
          if (!ii.state.cdDone) {
            ii.state.cdDone = true;
            toast((o.label || 'Countdown') + ' reached!');
            try { if (SC.playSound) SC.playSound('chime'); } catch (e) { /* ignore */ }
          }
          return;
        }
        const days = Math.floor(diff / 86400000);
        const hrs = Math.floor((diff % 86400000) / 3600000);
        const mins = Math.floor((diff % 3600000) / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        timeEl.textContent = String(days).padStart(2, '0') + ':' + pad2(hrs) + ':' + pad2(mins) + ':' + pad2(secs);
      };
      inst.tick(inst, new Date(), nowMs());
    },
  });

  /* ── Pomodoro ─────────────────────────────────────────────── */
  defType({
    id: 'pomodoro', name: 'Pomodoro Timer', desc: 'Focus sessions with break reminders',
    icon: 'focus', cat: 'productivity',
    size: { w: 310, h: 245 }, min: { w: 220, h: 180 },
    defaults: { focus: 25, breakMin: 5 },
    fields: [
      { key: 'focus', label: 'Focus length', type: 'range', min: 5, max: 60, step: 5, unit: ' min' },
      { key: 'breakMin', label: 'Break length', type: 'range', min: 1, max: 30, step: 1, unit: ' min' },
    ],
    onOption(inst, key) {
      const p = inst.state.pomo;
      if (p && (key === 'focus' || key === 'breakMin') && !p.running) {
        p.remainingMs = (p.phase === 'break' ? Number(inst.opts.breakMin) || 5 : Number(inst.opts.focus) || 25) * 60000;
      }
    },
    mount(inst) {
      const opts = inst.opts;
      const p = inst.state.pomo || (inst.state.pomo = {
        phase: 'focus', running: false, endsAt: 0, sessions: 0,
        remainingMs: (Number(opts.focus) || 25) * 60000,
      });
      const duration = () => (p.phase === 'break' ? Number(opts.breakMin) || 5 : Number(opts.focus) || 25) * 60000;
      inst.body.innerHTML =
        '<div class="wg-center-col">' +
        '<div class="wg-controls" style="gap:6px"><span class="wg-chip is-accent" data-pomo-phase>Focus</span><span class="wg-chip" data-pomo-sessions>0 sessions</span></div>' +
        '<div class="wg-timer-digits" data-pomo-time>25:00</div>' +
        '<div class="wg-progress-track" style="width:min(100%,230px)"><div class="wg-progress-fill" data-pomo-bar style="width:0%"></div></div>' +
        '<div class="wg-controls">' +
        '<button type="button" class="wg-btn is-primary is-sm" data-pomo-toggle></button>' +
        '<button type="button" class="wg-btn is-sm" data-pomo-skip>Skip</button>' +
        '<button type="button" class="wg-btn is-sm is-ghost" data-pomo-reset>Reset</button>' +
        '</div></div>';
      const timeEl = inst.q('[data-pomo-time]');
      const barEl = inst.q('[data-pomo-bar]');
      const phaseEl = inst.q('[data-pomo-phase]');
      const sesEl = inst.q('[data-pomo-sessions]');
      const toggleBtn = inst.q('[data-pomo-toggle]');
      const paint = () => {
        const rem = Math.max(0, p.remainingMs);
        const totalMin = Math.floor(rem / 60000);
        const totalSec = Math.floor((rem % 60000) / 1000);
        timeEl.textContent = pad2(totalMin) + ':' + pad2(totalSec);
        const pct = clamp(100 * (1 - rem / Math.max(1, duration())), 0, 100);
        barEl.style.width = pct.toFixed(1) + '%';
        barEl.classList.toggle('is-break', p.phase === 'break');
        phaseEl.textContent = p.phase === 'break' ? 'Break' : 'Focus';
        sesEl.textContent = p.sessions + (p.sessions === 1 ? ' session' : ' sessions');
        toggleBtn.textContent = p.running ? 'Pause' : 'Start';
      };
      const switchPhase = (auto) => {
        if (p.phase === 'focus') {
          if (auto) {
            p.sessions += 1;
            toast('Focus session complete — take a break.');
            try { if (SC.playSound) SC.playSound('chime'); } catch (e) { /* ignore */ }
          }
          p.phase = 'break';
        } else {
          if (auto) toast('Break over — back to focus.');
          p.phase = 'focus';
        }
        p.remainingMs = duration();
        p.endsAt = 0;
        p.running = false;
      };
      toggleBtn.addEventListener('click', () => {
        if (p.running) {
          p.remainingMs = Math.max(0, p.endsAt - Date.now());
          p.running = false;
        } else {
          if (p.remainingMs <= 0) p.remainingMs = duration();
          p.endsAt = Date.now() + p.remainingMs;
          p.running = true;
        }
        paint();
      });
      inst.q('[data-pomo-skip]').addEventListener('click', () => { switchPhase(false); paint(); });
      inst.q('[data-pomo-reset]').addEventListener('click', () => {
        p.phase = 'focus'; p.running = false; p.endsAt = 0; p.sessions = 0;
        p.remainingMs = duration(); paint();
      });
      paint();
      inst.tick = (ii, now, t) => {
        if (t - (ii.state.last || 0) < 200) return;
        ii.state.last = t;
        if (p.running) {
          p.remainingMs = Math.max(0, p.endsAt - Date.now());
          if (p.remainingMs <= 0) switchPhase(true);
          paint();
        }
      };
    },
  });

  /* ── Tasks checklist ──────────────────────────────────────── */
  defType({
    id: 'tasks', name: 'Task List', desc: 'Quick checklist with saved progress',
    icon: 'check', cat: 'productivity',
    size: { w: 310, h: 260 }, min: { w: 220, h: 170 },
    defaults: () => ({ items: [] }),
    fields: [],
    mount(inst) {
      const items = Array.isArray(inst.opts.items) ? inst.opts.items : (inst.opts.items = []);
      inst.body.innerHTML =
        '<div class="wg-list-scroll" data-task-list style="margin-bottom:2px"></div>' +
        '<div class="wg-add-row">' +
        '<input class="wg-input" type="text" maxlength="120" placeholder="Add a task…" data-task-input aria-label="New task" />' +
        '<button type="button" class="wg-btn is-primary is-icon" data-task-add title="Add task">' + ico('plus') + '</button>' +
        '</div>';
      const listEl = inst.q('[data-task-list]');
      const inputEl = inst.q('[data-task-input]');
      const paint = () => {
        if (!items.length) {
          listEl.innerHTML = '<div class="wg-sub" style="padding:8px 2px">No tasks yet. Add your first task below.</div>';
          return;
        }
        listEl.innerHTML = items.map((it) =>
          '<div class="wg-item' + (it.done ? ' is-done' : '') + '">' +
          '<button type="button" class="wg-check' + (it.done ? ' is-on' : '') + '" data-task-toggle="' + esc(it.id) + '" aria-label="Toggle task">' + ico('check') + '</button>' +
          '<span class="wg-item-text">' + esc(it.text) + '</span>' +
          '<button type="button" class="wg-item-del" data-task-del="' + esc(it.id) + '" title="Delete task">' + ico('close') + '</button>' +
          '</div>'
        ).join('');
      };
      const add = () => {
        const text = inputEl.value.trim();
        if (!text) { inputEl.focus(); return; }
        items.push({ id: uid('t'), text: text, done: false });
        inputEl.value = '';
        paint(); saveLayoutSoon(); inputEl.focus();
      };
      listEl.addEventListener('click', (e) => {
        const tg = e.target.closest('[data-task-toggle]');
        if (tg) {
          const it = items.find((x) => x.id === tg.dataset.taskToggle);
          if (it) { it.done = !it.done; paint(); saveLayoutSoon(); }
          return;
        }
        const del = e.target.closest('[data-task-del]');
        if (del) {
          const idx = items.findIndex((x) => x.id === del.dataset.taskDel);
          if (idx >= 0) { items.splice(idx, 1); paint(); saveLayoutSoon(); }
        }
      });
      inst.q('[data-task-add]').addEventListener('click', add);
      inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      paint();
    },
  });

  /* ── Habits tracker ───────────────────────────────────────── */
  defType({
    id: 'habits', name: 'Habit Tracker', desc: 'Seven-day check-ins for daily habits',
    icon: 'flag', cat: 'productivity',
    size: { w: 360, h: 245 }, min: { w: 260, h: 170 },
    defaults: () => ({ habits: [] }),
    fields: [],
    mount(inst) {
      const habits = Array.isArray(inst.opts.habits) ? inst.opts.habits : (inst.opts.habits = []);
      inst.body.innerHTML =
        '<div class="wg-list-scroll" data-habit-list></div>' +
        '<div class="wg-add-row">' +
        '<input class="wg-input" type="text" maxlength="60" placeholder="New habit…" data-habit-input aria-label="New habit" />' +
        '<button type="button" class="wg-btn is-primary is-icon" data-habit-add title="Add habit">' + ico('plus') + '</button>' +
        '</div>';
      const listEl = inst.q('[data-habit-list]');
      const inputEl = inst.q('[data-habit-input]');
      function daysBack() {
        const out = [];
        const base = new Date();
        for (let i = 6; i >= 0; i--) {
          const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
          out.push(d);
        }
        return out;
      }
      const paint = () => {
        if (!habits.length) {
          listEl.innerHTML = '<div class="wg-sub" style="padding:8px 2px">No habits yet — add one to start tracking.</div>';
          return;
        }
        const days = daysBack();
        const todayKey = isoDate(new Date());
        listEl.innerHTML = habits.map((h) => {
          const checks = h.checks || {};
          const btns = days.map((d) => {
            const key = isoDate(d);
            const letter = d.toLocaleDateString(undefined, { weekday: 'narrow' });
            return '<button type="button" class="wg-habit-day' + (checks[key] ? ' is-on' : '') + (key === todayKey ? ' is-today' : '') +
              '" data-habit-toggle="' + esc(h.id) + '" data-date="' + key + '" title="' + key + '">' + esc(letter) + '</button>';
          }).join('');
          return '<div class="wg-habit-row">' +
            '<span class="wg-habit-name">' + esc(h.name) + '</span>' +
            '<div class="wg-habit-days">' + btns + '</div>' +
            '<button type="button" class="wg-item-del" data-habit-del="' + esc(h.id) + '" title="Remove habit" style="opacity:.65">' + ico('close') + '</button>' +
            '</div>';
        }).join('');
      };
      const add = () => {
        const text = inputEl.value.trim();
        if (!text) { inputEl.focus(); return; }
        habits.push({ id: uid('h'), name: text, checks: {} });
        inputEl.value = '';
        paint(); saveLayoutSoon(); inputEl.focus();
      };
      listEl.addEventListener('click', (e) => {
        const tg = e.target.closest('[data-habit-toggle]');
        if (tg) {
          const h = habits.find((x) => x.id === tg.dataset.habitToggle);
          if (h) {
            if (!h.checks) h.checks = {};
            const dk = tg.dataset.date;
            if (h.checks[dk]) delete h.checks[dk]; else h.checks[dk] = true;
            paint(); saveLayoutSoon();
          }
          return;
        }
        const del = e.target.closest('[data-habit-del]');
        if (del) {
          const idx = habits.findIndex((x) => x.id === del.dataset.habitDel);
          if (idx >= 0) { habits.splice(idx, 1); paint(); saveLayoutSoon(); }
        }
      });
      inst.q('[data-habit-add]').addEventListener('click', add);
      inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      paint();
    },
  });

  /* ── Date & time card ─────────────────────────────────────── */
  defType({
    id: 'datetime', name: 'Date & Time', desc: 'Full date, week number and day of year',
    icon: 'calendar', cat: 'weather',
    size: { w: 285, h: 175 }, min: { w: 205, h: 130 },
    defaults: { showSeconds: true, showWeek: true },
    fields: [
      { key: 'showSeconds', label: 'Show seconds', type: 'toggle' },
      { key: 'showWeek', label: 'Show week & day of year', type: 'toggle' },
    ],
    mount(inst) {
      const o = inst.opts;
      inst.body.innerHTML =
        '<div class="wg-center-col">' +
        '<div class="wg-kicker">Date &amp; Time</div>' +
        '<div class="wg-big" data-dt-time style="font-family:var(--mono-font);font-size:clamp(26px,15cqw,58px);font-variant-numeric:tabular-nums"></div>' +
        '<div class="wg-sub" data-dt-date style="text-align:center"></div>' +
        (o.showWeek !== false ? '<div class="wg-controls" data-dt-chips></div>' : '') +
        '</div>';
      const timeEl = inst.q('[data-dt-time]');
      const dateEl = inst.q('[data-dt-date]');
      const chipsEl = inst.q('[data-dt-chips]');
      let lastSec = -1, lastDay = -1;
      inst.tick = (ii, now) => {
        const sec = now.getSeconds();
        if (sec === lastSec) return;
        lastSec = sec;
        const use24 = getUse24();
        const tp = timeParts(now, use24);
        let txt = pad2(tp.h) + ':' + tp.mm + (o.showSeconds !== false ? ':' + tp.ss : '');
        if (!use24) txt += ' ' + tp.ampm;
        timeEl.textContent = txt;
        const day = isoDate(now);
        if (day !== lastDay) {
          lastDay = day;
          dateEl.textContent = typeof SC.formatDateLine === 'function' ? SC.formatDateLine(now) : now.toDateString();
          if (chipsEl) {
            chipsEl.innerHTML = '<span class="wg-chip">Week ' + isoWeek(now) + '</span><span class="wg-chip">Day ' + dayOfYear(now) + ' / ' + (new Date(now.getFullYear(), 11, 31) && ((now.getFullYear() % 4 === 0 && now.getFullYear() % 100 !== 0) || now.getFullYear() % 400 === 0 ? 366 : 365)) + '</span>';
          }
        }
      };
      requestAnimationFrame(() => inst.tick(inst, new Date()));
    },
  });

  /* ── System info ──────────────────────────────────────────── */
  defType({
    id: 'system', name: 'System Info', desc: 'Device, display and network capabilities',
    icon: 'monitor', cat: 'performance',
    size: { w: 330, h: 255 }, min: { w: 235, h: 175 },
    defaults: {}, fields: [],
    mount(inst) {
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
      const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || 'Unknown';
      const tz = (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
      const tile = (label, value, sub, cls) =>
        '<div class="wg-metric' + (cls ? ' ' + cls : '') + '"><div class="wg-metric-label">' + esc(label) + '</div>' +
        '<div class="wg-metric-value">' + value + '</div><div class="wg-metric-sub">' + esc(sub || '') + '</div></div>';
      const netText = () => {
        if (navigator.onLine === false) return { value: 'Offline', sub: 'Browser network state' };
        if (conn && conn.effectiveType) {
          const dl = typeof conn.downlink === 'number' ? ' · ' + conn.downlink.toFixed(1) + ' Mbps' : '';
          const rtt = typeof conn.rtt === 'number' ? ' · ' + conn.rtt + ' ms' : '';
          return { value: 'Online', sub: String(conn.effectiveType).toUpperCase() + dl + rtt };
        }
        return { value: 'Online', sub: 'navigator.onLine' };
      };
      const uptimeText = () => {
        const s = Math.floor(nowMs() / 1000);
        const m = Math.floor(s / 60), h = Math.floor(m / 60);
        return (h > 0 ? h + 'h ' : '') + (m % 60) + 'm ' + (s % 60) + 's';
      };
      const paint = () => {
        const net = netText();
        const cpu = navigator.hardwareConcurrency || 0;
        const mem = navigator.deviceMemory || 0;
        inst.body.innerHTML =
          '<div class="wg-metrics">' +
          tile('Screen', esc(screen.width + '×' + screen.height), 'DPR ' + (window.devicePixelRatio || 1).toFixed(1)) +
          tile('Viewport', esc(window.innerWidth + '×' + window.innerHeight), 'CSS pixels') +
          tile('Platform', esc(String(plat).slice(0, 22)), tz) +
          tile('Language', esc(String(navigator.language || '—')), (navigator.languages && navigator.languages.length > 1) ? String(navigator.languages[1]) : 'Primary locale') +
          (cpu ? tile('CPU threads', cpu + '<small>logical</small>', 'Reported by hardwareConcurrency') : tile('CPU threads', 'Unavailable', 'Not exposed by browser', 'is-na')) +
          (mem ? tile('Device memory', '~' + mem + '<small>GB</small>', 'Coarse browser hint') : tile('Device memory', 'Unavailable', 'Not exposed by browser', 'is-na')) +
          tile('Network', esc(net.value), net.sub) +
          tile('Page uptime', '<span data-sys-up>' + esc(uptimeText()) + '</span>', 'Since this page loaded') +
          '</div>' +
          '<div class="perf-note">All values come from standard browser APIs; unavailable hardware details are labelled instead of guessed.</div>';
      };
      paint();
      const onResize = () => paint();
      const onNet = () => paint();
      window.addEventListener('resize', onResize);
      window.addEventListener('online', onNet);
      window.addEventListener('offline', onNet);
      inst.cleanup = () => {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('online', onNet);
        window.removeEventListener('offline', onNet);
      };
      inst.tick = (ii, now, t) => {
        if (t - (ii.state.last || 0) < 1000) return;
        ii.state.last = t;
        const el = inst.q('[data-sys-up]');
        if (el) el.textContent = uptimeText();
      };
    },
  });

  /* ── Performance monitor (genuine browser APIs only) ──────── */
  const perfMeter = { frames: 0, last: 0, fps: 0, frameMs: 0, fpsHist: [], memHist: [], lastSample: 0 };
  function perfFrame(t) {
    perfMeter.frames += 1;
    if (!perfMeter.lastSample) { perfMeter.lastSample = t; perfMeter.last = t; return; }
    const dt = t - perfMeter.lastSample;
    if (dt >= 500) {
      const fps = clamp((perfMeter.frames * 1000) / dt, 0, 240);
      perfMeter.fps = fps;
      perfMeter.frameMs = fps > 0 ? 1000 / fps : 0;
      perfMeter.fpsHist.push(Math.round(fps * 10) / 10);
      if (perfMeter.fpsHist.length > 60) perfMeter.fpsHist.shift();
      try {
        const mem = performance.memory;
        if (mem && mem.jsHeapSizeLimit) {
          perfMeter.memHist.push(Math.round(mem.usedJSHeapSize / 1048576 * 10) / 10);
          if (perfMeter.memHist.length > 60) perfMeter.memHist.shift();
        }
      } catch (e) { /* ignore */ }
      perfMeter.frames = 0;
      perfMeter.lastSample = t;
    }
  }

  defType({
    id: 'performance', name: 'Performance', desc: 'Real FPS, heap, network and uptime metrics',
    icon: 'cpu', cat: 'performance', noScroll: false,
    size: { w: 350, h: 365 }, min: { w: 250, h: 220 },
    defaults: {}, fields: [],
    mount(inst) {
      const memApi = (function () { try { return performance.memory && performance.memory.jsHeapSizeLimit ? performance.memory : null; } catch (e) { return null; } })();
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
      const cpu = navigator.hardwareConcurrency || 0;
      const devMem = navigator.deviceMemory || 0;
      const RING_C = 2 * Math.PI * 20;
      let ringHtml = '';
      if (memApi) {
        ringHtml =
          '<div class="wg-ring" data-perf-heap-ring style="width:52px;height:52px">' +
          '<svg width="52" height="52" viewBox="0 0 52 52"><circle class="wg-ring-track" cx="26" cy="26" r="20" fill="none" stroke-width="5"/>' +
          '<circle class="wg-ring-fill" data-perf-ring cx="26" cy="26" r="20" fill="none" stroke-width="5" stroke-dasharray="' + RING_C.toFixed(2) + '" stroke-dashoffset="' + RING_C.toFixed(2) + '"/></svg>' +
          '<div class="wg-ring-center"><b data-perf-ring-pct style="font-size:12px">0%</b></div></div>';
      }
      const heapCard = memApi
        ? '<div class="perf-card"><div class="perf-label">JS heap memory</div><div class="perf-ring-wrap" style="margin-top:6px">' + ringHtml +
          '<div class="perf-ring-meta"><div class="perf-value" data-perf-heap style="font-size:16px">—<small>MB</small></div><div class="perf-sub" data-perf-heap-sub>of — MB limit</div></div></div></div>'
        : '<div class="perf-card is-na"><div class="perf-label">JS heap memory</div><div class="perf-value">Unavailable</div><div class="perf-sub">performance.memory is not exposed in this browser.</div></div>';
      const netInit = navigator.onLine === false ? 'Offline' : (conn && conn.effectiveType ? String(conn.effectiveType).toUpperCase() : 'Online');
      const netSub = conn && typeof conn.downlink === 'number' ? conn.downlink.toFixed(1) + ' Mbps' : 'navigator.onLine';
      inst.body.innerHTML =
        '<div class="perf-head">' +
        '<span class="wg-chip is-ok"><span class="wg-dot is-ok"></span>Measured live</span>' +
        '<span class="wg-chip">requestAnimationFrame</span>' +
        '</div>' +
        '<div class="perf-grid">' +
        '<div class="perf-card is-wide">' +
        '<div class="perf-label">Frame rate <span data-perf-fps-tag class="wg-chip" style="height:19px;padding:1px 7px;font-size:9px">— fps</span></div>' +
        '<div class="perf-ring-wrap" style="margin-top:5px">' +
        '<div class="perf-ring-meta"><div class="perf-value" data-perf-fps style="font-size:24px">—<small>fps</small></div>' +
        '<div class="perf-sub" data-perf-frame>Frame time — ms</div></div>' +
        '</div>' +
        '<div class="perf-history"><canvas></canvas></div>' +
        '<div class="perf-legend"><span><i style="background:rgb(var(--wg-accent-rgb))"></i>FPS history (last 30s)</span></div>' +
        '</div>' +
        heapCard +
        (cpu
          ? '<div class="perf-card"><div class="perf-label">CPU threads</div><div class="perf-value">' + cpu + '<small>logical</small></div><div class="perf-sub">hardwareConcurrency</div></div>'
          : '<div class="perf-card is-na"><div class="perf-label">CPU threads</div><div class="perf-value">Unavailable</div><div class="perf-sub">hardwareConcurrency is not exposed.</div></div>') +
        '<div class="perf-card"><div class="perf-label">Uptime</div><div class="perf-value" data-perf-up style="font-size:15px">0s</div><div class="perf-sub">Since page load</div></div>' +
        '<div class="perf-card"><div class="perf-label">Network</div><div class="perf-value" data-perf-net style="font-size:15px">' + esc(netInit) + '</div><div class="perf-sub">' + esc(netSub) + '</div></div>' +
        '<div class="perf-card is-na"><div class="perf-label">CPU usage</div><div class="perf-value">Unavailable</div><div class="perf-sub">Web pages cannot read system CPU load.</div></div>' +
        '<div class="perf-card is-na"><div class="perf-label">System RAM</div><div class="perf-value">Unavailable</div><div class="perf-sub">' + (devMem ? 'Live RAM use is not exposed. Browser hint: ~' + devMem + ' GB capacity.' : 'Live system memory use is not exposed by browsers.') + '</div></div>' +
        '<div class="perf-card is-na"><div class="perf-label">Temperature</div><div class="perf-value">Unavailable</div><div class="perf-sub">No hardware temperature sensor API exists in browsers.</div></div>' +
        '</div>' +
        '<div class="perf-note">Only quantities that can be measured with real browser APIs are shown. CPU load, live system RAM and hardware temperatures are intentionally marked Unavailable rather than fabricated.</div>';
      const fpsEl = inst.q('[data-perf-fps]');
      const fpsTag = inst.q('[data-perf-fps-tag]');
      const frameEl = inst.q('[data-perf-frame]');
      const heapEl = inst.q('[data-perf-heap]');
      const heapSubEl = inst.q('[data-perf-heap-sub]');
      const ringEl = inst.q('[data-perf-ring]');
      const pctEl = inst.q('[data-perf-ring-pct]');
      const upEl = inst.q('[data-perf-up]');
      const netEl = inst.q('[data-perf-net]');
      const netSubEl = netEl ? netEl.parentElement.querySelector('.perf-sub') : null;
      const canvas = inst.q('.perf-history canvas');
      const paintSpark = () => {
        if (!canvas) return;
        const f = fitCanvas(canvas);
        if (!f) return;
        const ctx = f.ctx, w = f.w, h = f.h;
        ctx.clearRect(0, 0, w, h);
        const P = palette();
        ctx.strokeStyle = P.light ? 'rgba(20,32,52,0.09)' : 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        for (let i = 1; i <= 2; i++) {
          ctx.beginPath(); ctx.moveTo(0, h * i / 3); ctx.lineTo(w, h * i / 3); ctx.stroke();
        }
        const hist = perfMeter.fpsHist;
        if (hist.length < 2) {
          ctx.fillStyle = P.ink3; ctx.font = '10px ' + F_UI; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('Measuring…', w / 2, h / 2);
          return;
        }
        const maxVal = Math.max(60, Math.max.apply(null, hist) * 1.12);
        const n = hist.length;
        const px = (i) => (i / (n - 1)) * w;
        const py = (v) => h - (clamp(v, 0, maxVal) / maxVal) * (h - 6) - 3;
        ctx.beginPath();
        for (let i = 0; i < n; i++) { const x = px(i), y = py(hist[i]); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.strokeStyle = P.accent;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, rgba(P.accent && P.accent.charAt(0) === '#' ? P.accent : '#e5a95c', 0.24));
        grad.addColorStop(1, rgba(P.accent && P.accent.charAt(0) === '#' ? P.accent : '#e5a95c', 0));
        ctx.fillStyle = grad;
        ctx.fill();
      };
      const paintNet = () => {
        if (!netEl) return;
        if (navigator.onLine === false) { netEl.textContent = 'Offline'; if (netSubEl) netSubEl.textContent = 'Browser network state'; }
        else if (conn && conn.effectiveType) { netEl.textContent = String(conn.effectiveType).toUpperCase(); if (netSubEl) netSubEl.textContent = (typeof conn.downlink === 'number' ? conn.downlink.toFixed(1) + ' Mbps' : 'navigator.onLine'); }
        else { netEl.textContent = 'Online'; if (netSubEl) netSubEl.textContent = 'navigator.onLine'; }
      };
      window.addEventListener('online', paintNet);
      window.addEventListener('offline', paintNet);
      inst.cleanup = () => { window.removeEventListener('online', paintNet); window.removeEventListener('offline', paintNet); };
      inst.fit = paintSpark;
      inst.tick = (ii, now, t) => {
        if (t - (ii.state.last || 0) < 250) return;
        ii.state.last = t;
        const fps = perfMeter.fps;
        if (fpsEl) fpsEl.innerHTML = (Math.round(fps) || 0) + '<small>fps</small>';
        if (fpsTag) fpsTag.textContent = (Math.round(fps) || 0) + ' fps';
        if (frameEl) frameEl.textContent = 'Frame time ' + (perfMeter.frameMs ? perfMeter.frameMs.toFixed(1) : '—') + ' ms';
        if (memApi) {
          const used = memApi.usedJSHeapSize / 1048576;
          const limit = memApi.jsHeapSizeLimit / 1048576;
          const pct = clamp(100 * (used / limit), 0, 100);
          if (heapEl) heapEl.innerHTML = used.toFixed(1) + '<small>MB</small>';
          if (heapSubEl) heapSubEl.textContent = 'of ' + Math.round(limit) + ' MB limit';
          if (ringEl) ringEl.setAttribute('stroke-dashoffset', (RING_C * (1 - pct / 100)).toFixed(2));
          if (pctEl) pctEl.textContent = Math.round(pct) + '%';
        }
        if (upEl) {
          const s = Math.floor(nowMs() / 1000), m = Math.floor(s / 60), hr = Math.floor(m / 60);
          upEl.textContent = (hr > 0 ? hr + 'h ' : '') + (m % 60) + 'm ' + (s % 60) + 's';
        }
        paintNet();
        paintSpark();
      };
      requestAnimationFrame(paintSpark);
      inst.tick(inst, new Date(), nowMs());
    },
  });

  /* =================================================================
     WIDGET BOARD ENGINE
     ================================================================= */
  const LAYOUT_KEY = 'flipclock.widgets.layout.v2';
  const HOME_COLLAPSED_KEY = 'flipclock.widgets.homeCollapsed';
  const instances = new Map();
  const homeInstances = new Map();
  let boardEl = null, spaceEl = null, emptyEl = null, toolbarEl = null, drawerEl = null, scrimEl = null;
  let homeDockEl = null, homeListEl = null, homeCountEl = null, homeFabEl = null, homeFabCountEl = null, homeCollapseEl = null;
  let homeInitialized = false, homeLoopWired = false, homeCollapsed = false;
  let layout = null;
  let widgetsInitialized = false;
  let boardReady = false, needsTidy = false;
  let saveTimer = 0;
  let zTop = 1;
  let lastBoardW = 0, lastBoardH = 0;
  let selectedUid = null;
  let drawerOpen = false;
  let activeTab = 'library';
  let libraryQuery = '';
  let editZoneQuery = '';
  let editZonesQuery = '';
  let tzCatalog = null;
  let openMenuInst = null;

  function defaultStyle() {
    return { theme: 'clear', accent: '#e5a95c', blur: 20, opacity: 1, snap: true, grid: 20, tilt: true };
  }
  function cloneVal(v) {
    if (v == null) return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function makeWidgetData(typeId) {
    const def = TYPES[typeId];
    if (!def) return null;
    const defaults = typeof def.defaults === 'function' ? def.defaults() : cloneVal(def.defaults || {});
    return {
      uid: uid('w'), type: typeId,
      x: 24, y: 120, w: def.size.w, h: def.size.h, z: 1,
      locked: false, home: false, opts: defaults || {},
    };
  }

  function normalizeWidget(raw) {
    if (!raw || !TYPES[raw.type]) return null;
    const def = TYPES[raw.type];
    const defaults = typeof def.defaults === 'function' ? def.defaults() : cloneVal(def.defaults || {});
    const opts = Object.assign({}, defaults || {}, (raw.opts && typeof raw.opts === 'object') ? cloneVal(raw.opts) : {});
    const num = (v, fb) => (typeof v === 'number' && isFinite(v)) ? v : fb;
    return {
      uid: raw.uid || uid('w'), type: raw.type,
      x: num(raw.x, 24), y: num(raw.y, 120),
      w: Math.max(120, num(raw.w, def.size.w)), h: Math.max(90, num(raw.h, def.size.h)),
      z: num(raw.z, 1), locked: Boolean(raw.locked), home: raw.home === true, opts: opts,
    };
  }

  function loadLayout() {
    const raw = LS.get(LAYOUT_KEY, null);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.widgets)) {
      return { widgets: [], style: defaultStyle(), seeded: false };
    }
    const widgets = raw.widgets.map(normalizeWidget).filter(Boolean);
    return { widgets: widgets, style: Object.assign(defaultStyle(), raw.style || {}), seeded: raw.seeded !== false };
  }

  function serializeLayout() {
    return {
      version: 2, seeded: layout.seeded !== false, style: layout.style,
      widgets: layout.widgets.map((d) => ({ uid: d.uid, type: d.type, x: d.x, y: d.y, w: d.w, h: d.h, z: d.z, locked: !!d.locked, home: d.home === true, opts: d.opts })),
    };
  }
  function saveLayoutNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (layout) LS.set(LAYOUT_KEY, serializeLayout());
  }
  function saveLayoutSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = 0; saveLayoutNow(); }, 180);
  }

  function boardBounds() {
    const w = boardEl ? boardEl.clientWidth : 0;
    const h = boardEl ? boardEl.clientHeight : 0;
    let headerH = 72;
    try {
      const hv = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h'));
      if (hv > 0) headerH = hv;
    } catch (e) { /* ignore */ }
    const compact = w < 720;
    const padX = compact ? 8 : 22;
    const padTop = compact ? 10 : 16;
    const padBottom = compact ? 92 : 104;
    return { w: w, h: h, padX: padX, padTop: padTop, padBottom: padBottom, compact: compact };
  }

  function applyGeometry(inst) {
    const d = inst.data;
    const el = inst.el;
    el.style.setProperty('--wg-x', Math.round(d.x) + 'px');
    el.style.setProperty('--wg-y', Math.round(d.y) + 'px');
    el.style.setProperty('--wg-w', Math.round(d.w) + 'px');
    el.style.setProperty('--wg-h', Math.round(d.h) + 'px');
    el.style.zIndex = String(d.z || 1);
  }

  function updateSpaceHeight() {
    if (!spaceEl || !boardEl) return;
    const bh = boardEl.clientHeight;
    if (!bh) return;
    let maxBottom = 0;
    for (const d of layout.widgets) maxBottom = Math.max(maxBottom, d.y + d.h);
    const b = boardBounds();
    const total = Math.max(bh, maxBottom + b.padBottom);
    spaceEl.style.height = Math.round(total) + 'px';
  }

  function fitAll() {
    for (const inst of instances.values()) {
      try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
    }
  }

  function ensureLoopTickOnly() { /* replaced below by ensureLoop (hoisted) */ }

  function clampAllToBoard() {
    const b = boardBounds();
    if (!b.w) return;
    const edge = b.compact ? 8 : 14;
    const maxW = Math.max(160, b.w - edge * 2);
    for (const d of layout.widgets) {
      const def = TYPES[d.type];
      const min = def.min || { w: 150, h: 100 };
      if (d.w > maxW) {
        const scale = maxW / d.w;
        d.w = maxW;
        d.h = Math.max(min.h, Math.round(d.h * scale));
      }
      d.x = clamp(Math.round(d.x), edge, Math.max(edge, b.w - d.w - edge));
      d.y = Math.max(4, Math.round(d.y));
      const inst = instances.get(d.uid);
      if (inst) applyGeometry(inst);
    }
  }

  function tidyWidgets(silent) {
    const b = boardBounds();
    if (!b.w) { needsTidy = true; return; }
    const gap = b.compact ? 12 : 16;
    const edge = b.compact ? 8 : 14;
    const maxW = Math.max(160, b.w - edge * 2);
    const items = layout.widgets.slice().sort((a, c) => (a.y - c.y) || (a.x - c.x) || (a.z - c.z));
    let x = edge, y = b.padTop, rowH = 0;
    for (const d of items) {
      const def = TYPES[d.type];
      const min = def.min || { w: 150, h: 100 };
      if (d.w > maxW) {
        const scale = maxW / d.w;
        d.w = maxW;
        d.h = Math.max(min.h, Math.round(d.h * scale));
      }
      if (x > edge && x + d.w > b.w - edge + 1) {
        x = edge; y += rowH + gap; rowH = 0;
      }
      d.x = Math.round(x); d.y = Math.round(y);
      rowH = Math.max(rowH, d.h);
      x += d.w + gap;
      const inst = instances.get(d.uid);
      if (inst) applyGeometry(inst);
    }
    needsTidy = false; boardReady = true;
    lastBoardW = b.w; lastBoardH = b.h;
    updateSpaceHeight();
    saveLayoutNow();
    requestAnimationFrame(fitAll);
    if (!silent) toast('Layout tidied');
  }

  function widgetTitle(d) {
    const t = d.opts && typeof d.opts.title === 'string' ? d.opts.title.trim() : '';
    return t || (TYPES[d.type] ? TYPES[d.type].name : 'Widget');
  }

  function bringToFront(inst) {
    if (!inst) return;
    zTop += 1;
    if (zTop > 28) {
      const sorted = Array.from(instances.values()).sort((a, b) => (a.data.z || 0) - (b.data.z || 0));
      sorted.forEach((it, i) => { it.data.z = i + 1; it.el.style.zIndex = String(it.data.z); });
      zTop = sorted.length + 1;
    }
    inst.data.z = ++zTop;
    inst.el.style.zIndex = String(inst.data.z);
    inst.el.classList.add('is-front');
  }

  function applyStyle() {
    if (!viewEl || !layout) return;
    const st = layout.style;
    viewEl.setAttribute('data-wg-theme', st.theme || 'clear');
    viewEl.style.setProperty('--wg-blur', Number(st.blur) + 'px');
    viewEl.style.setProperty('--wg-opacity', String(st.opacity != null ? st.opacity : 1));
    viewEl.style.setProperty('--wg-grid', (st.grid || 20) + 'px');
    const accent = /^#[0-9a-f]{6}$/i.test(st.accent) ? st.accent : '#e5a95c';
    const rgb = hexToRgb(accent);
    viewEl.style.setProperty('--wg-accent', accent);
    viewEl.style.setProperty('--wg-accent-rgb', rgb.join(', '));
    viewEl.style.setProperty('--accent', accent);
    viewEl.style.setProperty('--accent-ink', isLightColor(accent) ? '#14161a' : '#ffffff');
    palCache = null;
  }

  /* ── Widget DOM lifecycle ─────────────────────────────────── */
  function mountWidget(inst) {
    if (inst.cleanup) {
      try { inst.cleanup(inst); } catch (e) { /* ignore */ }
      inst.cleanup = null;
    }
    inst.tick = null; inst.fit = null; inst.mounted = false;
    inst.bodyEl.className = 'wg-body' + (inst.def.noScroll ? ' no-scroll' : '');
    inst.bodyEl.innerHTML = '';
    try {
      inst.def.mount(inst);
      inst.mounted = true;
    } catch (e) {
      console.error('[SPLIT widgets] failed to mount ' + inst.data.type, e);
      inst.bodyEl.innerHTML = '<div class="wg-state">' + ico('close') + '<p>This widget could not be rendered.</p></div>';
    }
  }

  function remountWidget(inst, keepPanel) {
    if (!inst || !instances.has(inst.data.uid)) return;
    mountWidget(inst);
    inst.titleEl.textContent = widgetTitle(inst.data);
    requestAnimationFrame(() => {
      if (!instances.has(inst.data.uid)) return;
      try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
      try { if (inst.tick) inst.tick(inst, new Date(), nowMs()); } catch (e) { /* ignore */ }
    });
    if (inst.data && inst.data.home === true) refreshHomeTile(inst.data);
  }

  function destroyWidget(inst) {
    if (!inst) return;
    if (inst.ro) { try { inst.ro.disconnect(); } catch (e) { /* ignore */ } inst.ro = null; }
    if (inst.cleanup) { try { inst.cleanup(inst); } catch (e) { /* ignore */ } inst.cleanup = null; }
    if (inst.el && inst.el.parentNode) inst.el.parentNode.removeChild(inst.el);
    instances.delete(inst.data.uid);
  }

  function renderWidget(data) {
    const def = TYPES[data.type];
    if (!def || !spaceEl) return null;
    const existing = instances.get(data.uid);
    if (existing) destroyWidget(existing);
    const el = document.createElement('article');
    el.className = 'wg-widget' + (data.locked ? ' wg-locked' : '') + (data.home ? ' is-home' : '');
    el.dataset.uid = data.uid;
    el.dataset.type = data.type;
    el.innerHTML =
      '<div class="wg-tilt">' +
      '<div class="wg-glass">' +
      '<div class="wg-sheen"></div>' +
      '<header class="wg-grip">' +
      '<span class="wg-title"></span>' +
      '<div class="wg-actions">' +
      '<button type="button" class="wg-icon-btn wg-home-btn' + (data.home ? ' is-on' : '') + '" data-wg-act="home" title="' + (data.home ? 'Shown on Home Screen' : 'Show on Home Screen') + '" aria-label="' + (data.home ? 'Shown on Home Screen' : 'Show on Home Screen') + '" aria-pressed="' + (data.home ? 'true' : 'false') + '">' + ico('home') + '</button>' +
      '<button type="button" class="wg-icon-btn" data-wg-act="edit" title="Customize widget" aria-label="Customize widget">' + ico('edit') + '</button>' +
      '<button type="button" class="wg-icon-btn" data-wg-act="menu" title="Widget menu" aria-label="Widget menu">' + ico('more') + '</button>' +
      '</div>' +
      '</header>' +
      '<div class="wg-body' + (def.noScroll ? ' no-scroll' : '') + '"></div>' +
      '</div>' +
      '</div>' +
      '<div class="wg-menu" hidden></div>' +
      '<button type="button" class="wg-resize" aria-label="Resize widget"></button>';
    spaceEl.appendChild(el);
    const bodyEl = qs('.wg-body', el);
    const inst = {
      data: data, def: def, el: el,
      opts: data.opts,
      body: bodyEl, bodyEl: bodyEl, titleEl: qs('.wg-title', el), menuEl: qs('.wg-menu', el),
      q: function (sel) { return this.bodyEl.querySelector(sel); },
      state: {}, mounted: false, tick: null, fit: null, cleanup: null, ro: null, removing: false,
    };
    instances.set(data.uid, inst);
    applyGeometry(inst);
    inst.titleEl.textContent = widgetTitle(data);
    bindWidgetEvents(inst);
    mountWidget(inst);
    if (window.ResizeObserver) {
      try {
        inst.ro = new ResizeObserver(() => {
          if (instances.get(data.uid) !== inst || inst.removing) return;
          try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
        });
        inst.ro.observe(inst.bodyEl);
      } catch (e) { inst.ro = null; }
    }
    requestAnimationFrame(() => {
      if (!instances.has(data.uid)) return;
      try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
      try { if (inst.tick) inst.tick(inst, new Date(), nowMs()); } catch (e) { /* ignore */ }
    });
    return inst;
  }

  function resetTilt(inst) {
    inst.el.style.setProperty('--wg-rx', '0deg');
    inst.el.style.setProperty('--wg-ry', '0deg');
  }

  function closeAllMenus() {
    for (const inst of instances.values()) {
      if (inst.menuEl && !inst.menuEl.hidden) { inst.menuEl.hidden = true; inst.el.classList.remove('is-menu-open'); }
    }
    openMenuInst = null;
  }

  function sizePresetsFor(inst) {
    const def = inst.def, d = inst.data;
    return [['S', 0.8], ['M', 1], ['L', 1.28]].map(([label, f]) => {
      const tw = Math.round(def.size.w * f), th = Math.round(def.size.h * f);
      return { label: label, factor: f, active: Math.abs(d.w - tw) <= 6 && Math.abs(d.h - th) <= 6 };
    });
  }

  function menuHtml(inst) {
    const presets = sizePresetsFor(inst);
    return '<div class="wg-menu-label">Widget size</div>' +
      '<div class="wg-seg">' + presets.map((p) =>
        '<button type="button" data-wg-menu-size="' + p.factor + '" class="' + (p.active ? 'is-active' : '') + '">' + p.label + '</button>'
      ).join('') + '</div>' +
      '<button type="button" class="wg-menu-btn' + (inst.data.home ? ' is-on' : '') + '" data-wg-menu-act="home">' + ico('home') + (inst.data.home ? 'Remove from Home Screen' : 'Show on Home Screen') + '</button>' +
      '<button type="button" class="wg-menu-btn" data-wg-menu-act="edit">' + ico('edit') + 'Customize</button>' +
      '<button type="button" class="wg-menu-btn" data-wg-menu-act="duplicate">' + ico('copy') + 'Duplicate</button>' +
      '<button type="button" class="wg-menu-btn" data-wg-menu-act="front">' + ico('star') + 'Bring to front</button>' +
      '<button type="button" class="wg-menu-btn" data-wg-menu-act="lock">' + ico('lock') + (inst.data.locked ? 'Unlock position' : 'Lock position') + '</button>' +
      '<div class="wg-menu-sep"></div>' +
      '<button type="button" class="wg-menu-btn is-danger" data-wg-menu-act="remove">' + ico('trash') + 'Remove widget</button>';
  }

  function toggleMenu(inst) {
    const wasOpen = !inst.menuEl.hidden;
    closeAllMenus();
    if (wasOpen) return;
    inst.menuEl.innerHTML = menuHtml(inst);
    inst.menuEl.hidden = false;
    inst.el.classList.add('is-menu-open');
    openMenuInst = inst;
  }

  function toggleLock(uidv, silent) {
    const inst = instances.get(uidv);
    if (!inst) return;
    inst.data.locked = !inst.data.locked;
    inst.el.classList.toggle('wg-locked', !!inst.data.locked);
    saveLayoutSoon();
    if (!silent) toast(inst.data.locked ? 'Widget locked' : 'Widget unlocked');
  }

  function applyWidgetSize(inst, factor) {
    if (!inst) return;
    const def = inst.def, b = boardBounds();
    const min = def.min || { w: 150, h: 100 };
    const maxW = b.w ? Math.max(min.w, b.w - (b.compact ? 16 : 28)) : 4000;
    let w = Math.round(def.size.w * factor);
    let h = Math.round(def.size.h * factor);
    w = clamp(w, min.w, maxW);
    h = Math.max(min.h, h);
    inst.data.w = w; inst.data.h = h;
    if (b.w) inst.data.x = clamp(inst.data.x, 4, Math.max(4, b.w - w - 4));
    applyGeometry(inst);
    updateSpaceHeight();
    saveLayoutSoon();
    requestAnimationFrame(() => { try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ } });
  }

  function addWidget(typeId, at) {
    const def = TYPES[typeId];
    if (!def) return null;
    const b = boardBounds();
    const data = makeWidgetData(typeId);
    const edge = b.compact ? 8 : 14;
    if (b.w) {
      const maxW = Math.max(def.min.w, b.w - edge * 2);
      if (data.w > maxW) { const sc = maxW / data.w; data.w = maxW; data.h = Math.max(def.min.h, Math.round(data.h * sc)); }
      const spot = findFreeSpot(data.w, data.h);
      data.x = spot.x; data.y = spot.y;
    } else {
      data.x = 24; data.y = 120;
    }
    data.z = ++zTop;
    layout.widgets.push(data);
    renderWidget(data);
    boardReady = true;
    updateSpaceHeight();
    saveLayoutSoon();
    updateChrome();
    if (b.w) scrollWidgetIntoView(data);
    return data;
  }

  function overlapsAny(x, y, w, h, pad) {
    for (const d of layout.widgets) {
      if (x < d.x + d.w + pad && x + w + pad > d.x && y < d.y + d.h + pad && y + h + pad > d.y) return true;
    }
    return false;
  }
  function findFreeSpot(w, h) {
    const b = boardBounds();
    const edge = b.compact ? 8 : 14;
    const maxX = Math.max(edge, b.w - edge - w);
    const step = 16;
    for (let y = b.padTop; y < b.padTop + 6000; y += step) {
      for (let x = edge; x <= maxX + 0.5; x += step) {
        if (!overlapsAny(x, y, w, h, 10)) return { x: x, y: y };
      }
    }
    let maxBottom = b.padTop;
    for (const d of layout.widgets) maxBottom = Math.max(maxBottom, d.y + d.h + 14);
    return { x: edge, y: maxBottom };
  }

  function scrollWidgetIntoView(data) {
    if (!boardEl) return;
    const top = data.y - 110;
    const bottom = data.y + data.h + 110;
    if (top < boardEl.scrollTop) boardEl.scrollTop = Math.max(0, top);
    else if (bottom > boardEl.scrollTop + boardEl.clientHeight) boardEl.scrollTop = Math.max(0, bottom - boardEl.clientHeight);
  }

  function duplicateWidget(uidv) {
    const src = layout.widgets.find((x) => x.uid === uidv);
    if (!src) return;
    const b = boardBounds();
    const data = normalizeWidget({ uid: uid('w'), type: src.type, x: src.x + 24, y: src.y + 24, w: src.w, h: src.h, z: ++zTop, opts: cloneVal(src.opts) });
    if (!data) return;
    if (b.w) {
      data.x = clamp(data.x, 4, Math.max(4, b.w - data.w - 4));
      if (overlapsAny(data.x, data.y, data.w, data.h, 4)) { const sp = findFreeSpot(data.w, data.h); data.x = sp.x; data.y = sp.y; }
    }
    data.opts.title = data.opts.title ? data.opts.title + ' copy' : '';
    layout.widgets.push(data);
    renderWidget(data);
    updateSpaceHeight(); saveLayoutSoon(); updateChrome();
    toast('Widget duplicated');
  }

  function removeWidget(uidv, animate) {
    const idx = layout.widgets.findIndex((x) => x.uid === uidv);
    if (idx < 0) return;
    const inst = instances.get(uidv);
    layout.widgets.splice(idx, 1);
    if (selectedUid === uidv) {
      selectedUid = null;
      if (drawerOpen && activeTab === 'edit') renderEditPanel(null);
    }
    saveLayoutSoon();
    const finish = () => {
      if (inst) destroyWidget(inst);
      destroyHomeTile(uidv);
      updateSpaceHeight();
      updateChrome();
      syncHomeDock();
      if (drawerOpen && activeTab === 'mine') renderMinePanel();
    };
    if (inst && animate !== false && !reducedMotion() && inst.el) {
      inst.removing = true;
      inst.el.style.pointerEvents = 'none';
      const glass = qs('.wg-glass', inst.el);
      if (glass) glass.classList.add('is-removing');
      setTimeout(finish, 230);
    } else {
      finish();
    }
  }

  function starterWidgets() {
    return ['flip', 'analog', 'performance', 'weather'].map((typeId, i) => {
      const d = makeWidgetData(typeId);
      d.z = i + 1;
      return d;
    });
  }

  function restoreStarterWidgets(silent) {
    for (const inst of Array.from(instances.values())) destroyWidget(inst);
    instances.clear();
    layout.widgets = starterWidgets();
    zTop = layout.widgets.length;
    selectedUid = null;
    for (const d of layout.widgets) renderWidget(d);
    needsTidy = boardBounds().w > 0;
    if (needsTidy) tidyWidgets(true);
    else { boardReady = false; }
    updateSpaceHeight(); saveLayoutNow(); updateChrome(); syncHomeDock();
    if (drawerOpen && activeTab === 'edit') renderEditPanel(null);
    if (!silent) toast('Starter widgets restored');
  }

  function clearAllWidgets() {
    closeAllMenus();
    for (const inst of Array.from(instances.values())) destroyWidget(inst);
    instances.clear();
    layout.widgets = [];
    selectedUid = null;
    needsTidy = false;
    updateSpaceHeight(); saveLayoutNow(); updateChrome(); syncHomeDock();
    if (drawerOpen && activeTab === 'edit') renderEditPanel(null);
    if (drawerOpen && activeTab === 'mine') renderMinePanel();
    toast('All widgets removed');
  }

  /* =================================================================
     HOME SCREEN SHELF (pinned widgets on the Home / Clock view)
     ================================================================= */
  function pinnedHomeWidgets() {
    if (!layout || !Array.isArray(layout.widgets)) return [];
    return layout.widgets.filter((d) => d && d.home === true && TYPES[d.type]);
  }

  function updateHomeBadges() {
    for (const inst of instances.values()) {
      const on = !!(inst.data && inst.data.home);
      if (inst.el) inst.el.classList.toggle('is-home', on);
      const btn = inst.el ? inst.el.querySelector('[data-wg-act="home"]') : null;
      if (btn) {
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.title = on ? 'Shown on Home Screen' : 'Show on Home Screen';
        btn.setAttribute('aria-label', btn.title);
      }
    }
  }

  function homeLoopActive() {
    const clockView = document.getElementById('view-clock');
    return Boolean(clockView && clockView.classList.contains('is-active') && !document.hidden && homeInstances.size > 0);
  }

  function homeTickLoop(t) {
    if (!homeLoopActive()) return;
    const now = new Date();
    for (const inst of homeInstances.values()) {
      if (!inst.tick || inst.removing) continue;
      try { inst.tick(inst, now, t); } catch (e) { /* keep other tiles alive */ }
    }
  }

  function ensureHomeLoop() {
    if (!homeLoopActive() || !window.SplitFrame) return;
    if (!homeLoopWired) {
      homeLoopWired = true;
      window.SplitFrame.add('home-widgets', homeTickLoop, homeLoopActive);
      return;
    }
    window.SplitFrame.wake();
  }

  function fitAllHome() {
    for (const inst of homeInstances.values()) {
      try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
    }
  }

  function destroyHomeTile(uidv) {
    const inst = homeInstances.get(uidv);
    if (!inst) return;
    if (inst.ro) { try { inst.ro.disconnect(); } catch (e) { /* ignore */ } inst.ro = null; }
    if (inst.cleanup) { try { inst.cleanup(inst); } catch (e) { /* ignore */ } inst.cleanup = null; }
    if (inst.el && inst.el.parentNode) inst.el.parentNode.removeChild(inst.el);
    homeInstances.delete(uidv);
  }

  function mountHomeTile(data) {
    if (!homeListEl) return null;
    destroyHomeTile(data.uid);
    const def = TYPES[data.type];
    if (!def) return null;
    const el = document.createElement('article');
    el.className = 'home-tile';
    el.dataset.homeUid = data.uid;
    el.dataset.type = data.type;
    const ratio = (def.size && def.size.w > 0 && def.size.h > 0) ? (def.size.w / def.size.h) : 1.5;
    el.style.setProperty('--home-aspect', Math.max(1.05, Math.min(2.35, ratio)).toFixed(3));
    el.innerHTML =
      '<div class="wg-glass">' +
      '<div class="wg-body' + (def.noScroll ? ' no-scroll' : '') + '"></div>' +
      '</div>' +
      '<button type="button" class="home-tile-x" data-home-remove="' + esc(data.uid) + '" title="Remove from Home Screen" aria-label="Remove ' + esc(widgetTitle(data)) + ' from Home Screen">' + ico('close') + '</button>';
    homeListEl.appendChild(el);
    const bodyEl = qs('.wg-body', el);
    const inst = {
      data: data, def: def, el: el, opts: data.opts,
      body: bodyEl, bodyEl: bodyEl, titleEl: null, menuEl: null,
      q: function (sel) { return this.bodyEl.querySelector(sel); },
      state: {}, mounted: false, tick: null, fit: null, cleanup: null, ro: null, removing: false, isHomeTile: true,
    };
    homeInstances.set(data.uid, inst);
    mountWidget(inst);
    if (window.ResizeObserver) {
      try {
        inst.ro = new ResizeObserver(() => {
          if (homeInstances.get(data.uid) !== inst || inst.removing) return;
          try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
        });
        inst.ro.observe(bodyEl);
      } catch (e) { inst.ro = null; }
    }
    requestAnimationFrame(() => {
      if (homeInstances.get(data.uid) !== inst) return;
      try { if (inst.fit) inst.fit(inst); } catch (e) { /* ignore */ }
      try { if (inst.tick) inst.tick(inst, new Date(), nowMs()); } catch (e) { /* ignore */ }
    });
    return inst;
  }

  function refreshHomeTile(data) {
    if (!data) return;
    if (data.home !== true) { destroyHomeTile(data.uid); return; }
    if (homeInstances.has(data.uid)) mountHomeTile(data);
  }

  function syncHomeDock() {
    if (!homeInitialized) return;
    const pinned = pinnedHomeWidgets();
    const keep = new Set(pinned.map((d) => d.uid));
    for (const uidv of Array.from(homeInstances.keys())) {
      if (!keep.has(uidv)) destroyHomeTile(uidv);
    }
    for (const d of pinned) {
      const existing = homeInstances.get(d.uid);
      if (!existing) { mountHomeTile(d); continue; }
      const changed = existing.data !== d || existing.mounted === false;
      existing.data = d;
      existing.opts = d.opts;
      if (changed) mountHomeTile(d);
    }
    const count = pinned.length;
    const shown = count > 0 && !homeCollapsed;
    document.body.classList.toggle('has-home-dock', shown);
    if (homeCountEl) homeCountEl.textContent = String(count);
    if (homeFabCountEl) homeFabCountEl.textContent = String(count);
    const has = count > 0;
    if (homeDockEl) {
      homeDockEl.hidden = !has;
      homeDockEl.classList.toggle('is-collapsed', !!homeCollapsed);
    }
    if (homeFabEl) homeFabEl.hidden = !(has && homeCollapsed);
    ensureHomeLoop();
    if (window.SplitFrame && typeof window.SplitFrame.wake === 'function') window.SplitFrame.wake();
  }

  function setHome(uidv, on, opts) {
    if (!layout || !Array.isArray(layout.widgets)) return false;
    const d = layout.widgets.find((x) => x.uid === uidv);
    if (!d) return false;
    const next = on !== false;
    if (d.home === next) return false;
    d.home = next;
    saveLayoutSoon();
    updateHomeBadges();
    syncHomeDock();
    if (drawerOpen && activeTab === 'mine' && !(opts && opts.skipMine)) { try { renderMinePanel(); } catch (e) { /* ignore */ } }
    if (drawerOpen && activeTab === 'edit' && selectedUid === uidv && !(opts && opts.skipEdit)) { try { renderEditPanel(uidv); } catch (e) { /* ignore */ } }
    if (!(opts && opts.toast === false)) toast(next ? widgetTitle(d) + ' added to Home Screen' : widgetTitle(d) + ' removed from Home Screen');
    return true;
  }

  function addHomeWidget(typeId) {
    if (!TYPES[typeId]) return null;
    if (!widgetsInitialized) initWidgets();
    if (!layout) layout = loadLayout();
    const already = layout.widgets.find((d) => d.type === typeId && d.home === true);
    if (already) return already;
    let data = layout.widgets.find((d) => d.type === typeId);
    if (!data) {
      data = addWidget(typeId);
      if (!data) return null;
    }
    data.home = true;
    saveLayoutSoon();
    updateHomeBadges();
    syncHomeDock();
    if (drawerOpen && activeTab === 'mine') { try { renderMinePanel(); } catch (e) { /* ignore */ } }
    return data;
  }

  function initHomeDock() {
    if (homeInitialized) return;
    homeDockEl = document.getElementById('home-dock');
    homeListEl = document.getElementById('home-dock-list');
    if (!homeDockEl || !homeListEl) return;
    homeCountEl = document.getElementById('home-dock-count');
    homeFabEl = document.getElementById('home-dock-fab');
    homeFabCountEl = document.getElementById('home-dock-fab-count');
    homeCollapseEl = document.getElementById('home-dock-collapse');
    homeCollapsed = LS.get(HOME_COLLAPSED_KEY, false) === true;
    homeInitialized = true;
    if (homeCollapseEl) {
      homeCollapseEl.addEventListener('click', () => {
        homeCollapsed = true;
        LS.set(HOME_COLLAPSED_KEY, true);
        syncHomeDock();
      });
    }
    if (homeFabEl) {
      homeFabEl.addEventListener('click', () => {
        homeCollapsed = false;
        LS.set(HOME_COLLAPSED_KEY, false);
        syncHomeDock();
      });
    }
    homeListEl.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-home-remove]');
      if (!rm) return;
      e.preventDefault();
      e.stopPropagation();
      setHome(rm.dataset.homeRemove, false);
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { fitAllHome(); ensureHomeLoop(); }
    });
    window.addEventListener('resize', () => { fitAllHome(); ensureHomeLoop(); });
    const clockView = document.getElementById('view-clock');
    if (clockView && window.MutationObserver) {
      try {
        const mo = new MutationObserver(() => {
          window.SplitFrame?.wake?.();
          ensureHomeLoop();
          if (clockView.classList.contains('is-active')) requestAnimationFrame(fitAllHome);
        });
        mo.observe(clockView, { attributes: true, attributeFilter: ['class'] });
      } catch (e) { /* ignore */ }
    }
    if (!layout) layout = loadLayout();
    syncHomeDock();
  }

  /* ── Drag / resize / tilt interaction ─────────────────────── */
  function bindWidgetEvents(inst) {
    const el = inst.el;
    const grip = qs('.wg-grip', el);
    const resizeEl = qs('.wg-resize', el);

    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('button')) return;
      if (inst.data.locked) return;
      startDrag(inst, e);
    });
    grip.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      openEditFor(inst.data.uid);
    });
    resizeEl.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (inst.data.locked) return;
      startResize(inst, e);
    });
    el.addEventListener('click', (e) => {
      const actBtn = e.target.closest('[data-wg-act]');
      if (actBtn) {
        e.stopPropagation();
        if (actBtn.dataset.wgAct === 'edit') { closeAllMenus(); openEditFor(inst.data.uid); }
        else if (actBtn.dataset.wgAct === 'menu') toggleMenu(inst);
        else if (actBtn.dataset.wgAct === 'home') setHome(inst.data.uid, !inst.data.home);
        return;
      }
      const menu = e.target.closest('.wg-menu');
      if (menu) {
        const sizeBtn = e.target.closest('[data-wg-menu-size]');
        if (sizeBtn) { applyWidgetSize(inst, Number(sizeBtn.dataset.wgMenuSize)); closeAllMenus(); return; }
        const act = e.target.closest('[data-wg-menu-act]');
        if (act) {
          const what = act.dataset.wgMenuAct;
          closeAllMenus();
          if (what === 'edit') openEditFor(inst.data.uid);
          else if (what === 'duplicate') duplicateWidget(inst.data.uid);
          else if (what === 'front') { bringToFront(inst); saveLayoutSoon(); }
          else if (what === 'lock') toggleLock(inst.data.uid);
          else if (what === 'home') setHome(inst.data.uid, !inst.data.home);
          else if (what === 'remove') removeWidget(inst.data.uid, true);
        }
      }
    });
    el.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input, textarea, .wg-menu')) return;
      e.preventDefault();
      toggleMenu(inst);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || layout.style.tilt === false) return;
      if (el.classList.contains('is-dragging') || el.classList.contains('is-resizing')) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty('--wg-ry', (nx * 3.4).toFixed(2) + 'deg');
      el.style.setProperty('--wg-rx', (-ny * 3.4).toFixed(2) + 'deg');
      el.style.setProperty('--wg-lx', (nx * 100 + 50).toFixed(1) + '%');
      el.style.setProperty('--wg-ly', (ny * 100 + 50).toFixed(1) + '%');
    });
    el.addEventListener('pointerleave', () => resetTilt(inst));
  }

  function startDrag(inst, e) {
    const el = inst.el;
    const d = inst.data;
    closeAllMenus();
    bringToFront(inst);
    resetTilt(inst);
    const startX = e.clientX, startY = e.clientY;
    const origX = d.x, origY = d.y;
    let moved = false;
    el.classList.add('is-dragging');
    if (layout.style.snap) boardEl.classList.add('show-grid');
    try { if (el.setPointerCapture && e.pointerId != null) el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const onMove = (ev) => {
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) moved = true;
      if (!moved) return;
      let nx = origX + dx, ny = origY + dy;
      if (layout.style.snap) {
        const g = layout.style.grid || 20;
        nx = Math.round(nx / g) * g; ny = Math.round(ny / g) * g;
      }
      const maxX = Math.max(4, boardEl.clientWidth - d.w - 4);
      d.x = clamp(nx, 4, maxX);
      d.y = Math.max(4, ny);
      el.style.setProperty('--wg-x', Math.round(d.x) + 'px');
      el.style.setProperty('--wg-y', Math.round(d.y) + 'px');
      updateSpaceHeight();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try { if (el.releasePointerCapture && e.pointerId != null) el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      el.classList.remove('is-dragging');
      boardEl.classList.remove('show-grid');
      if (moved) {
        saveLayoutSoon();
        updateSpaceHeight();
        if (drawerOpen && activeTab === 'mine') renderMinePanel();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    if (e.preventDefault) e.preventDefault();
  }

  function startResize(inst, e) {
    const el = inst.el;
    const d = inst.data;
    const min = inst.def.min || { w: 150, h: 100 };
    closeAllMenus();
    bringToFront(inst);
    resetTilt(inst);
    const startX = e.clientX, startY = e.clientY;
    const origW = d.w, origH = d.h;
    el.classList.add('is-resizing');
    if (layout.style.snap) boardEl.classList.add('show-grid');
    try { if (el.setPointerCapture && e.pointerId != null) el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const onMove = (ev) => {
      let w = origW + (ev.clientX - startX);
      let h = origH + (ev.clientY - startY);
      if (layout.style.snap) {
        const g = layout.style.grid || 20;
        w = Math.round(w / g) * g; h = Math.round(h / g) * g;
      }
      const maxW = Math.max(min.w, boardEl.clientWidth - 12);
      d.w = clamp(w, min.w, maxW);
      d.h = clamp(h, min.h, 2400);
      el.style.setProperty('--wg-w', Math.round(d.w) + 'px');
      el.style.setProperty('--wg-h', Math.round(d.h) + 'px');
      updateSpaceHeight();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try { if (el.releasePointerCapture && e.pointerId != null) el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      el.classList.remove('is-resizing');
      boardEl.classList.remove('show-grid');
      saveLayoutSoon();
      updateSpaceHeight();
      requestAnimationFrame(() => { try { if (inst.fit) inst.fit(inst); } catch (err) { /* ignore */ } });
      if (drawerOpen && activeTab === 'mine') renderMinePanel();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    if (e.preventDefault) e.preventDefault();
  }

  /* =================================================================
     DRAWER UI — Library / My Widgets / Customize / Style
     ================================================================= */
  const THEME_OPTIONS = [
    { id: 'clear', label: 'Crystal' },
    { id: 'tinted', label: 'Tinted' },
    { id: 'dark', label: 'Smoked' },
  ];
  const ACCENT_SWATCHES = ['#e5a95c', '#6fb7ff', '#8a8cff', '#c084fc', '#ff7e9d', '#57c99a', '#ff6b6b', '#f2f1ed'];

  function getCatalog() {
    if (tzCatalog) return tzCatalog;
    try {
      if (typeof SC.buildTimezoneCatalog === 'function') tzCatalog = SC.buildTimezoneCatalog();
    } catch (e) { tzCatalog = null; }
    if (!Array.isArray(tzCatalog) || !tzCatalog.length) {
      tzCatalog = [
        { city: 'London', country: 'United Kingdom', tz: 'Europe/London' },
        { city: 'New York', country: 'United States', tz: 'America/New_York' },
        { city: 'Tokyo', country: 'Japan', tz: 'Asia/Tokyo' },
        { city: 'Paris', country: 'France', tz: 'Europe/Paris' },
        { city: 'Dubai', country: 'UAE', tz: 'Asia/Dubai' },
        { city: 'Mumbai', country: 'India', tz: 'Asia/Kolkata' },
        { city: 'Sydney', country: 'Australia', tz: 'Australia/Sydney' },
        { city: 'Los Angeles', country: 'United States', tz: 'America/Los_Angeles' },
        { city: 'UTC', country: 'Coordinated Universal Time', tz: 'UTC' },
      ];
      tzCatalog = tzCatalog.map((e) => Object.assign({ search: (e.city + ' ' + e.country + ' ' + e.tz).toLowerCase() }, e));
    }
    return tzCatalog;
  }

  function panelEl(name) { return qs('.wg-panel[data-wg-panel="' + name + '"]', drawerEl); }

  function updateChrome() {
    if (!layout) return;
    const count = layout.widgets.length;
    const countEl = qs('#wg-active-count');
    if (countEl) countEl.textContent = String(count);
    if (emptyEl) emptyEl.hidden = count > 0;
    if (boardEl) boardEl.classList.toggle('is-empty', count === 0);
    qsa('[data-wg-open]', toolbarEl || document).forEach((btn) => {
      const t = btn.dataset.wgOpen;
      btn.classList.toggle('is-active', drawerOpen && activeTab === t);
    });
    updateHomeBadges();
  }

  function setTab(tab, opts) {
    if (!drawerEl) return;
    const allowed = ['library', 'mine', 'edit', 'appearance'];
    if (allowed.indexOf(tab) < 0) tab = 'library';
    activeTab = tab;
    qsa('.wg-tab', drawerEl).forEach((b) => {
      const on = b.dataset.wgTab === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    qsa('.wg-panel', drawerEl).forEach((p) => { p.hidden = p.dataset.wgPanel !== tab; });
    const titleEl = qs('#wg-drawer-title');
    if (titleEl) {
      titleEl.textContent = tab === 'library' ? 'Widget Library' : tab === 'mine' ? 'My Widgets' : tab === 'edit' ? 'Customize Widget' : 'Board Style';
    }
    if (tab === 'library') renderLibraryPanel();
    else if (tab === 'mine') renderMinePanel();
    else if (tab === 'edit') renderEditPanel(selectedUid);
    else if (tab === 'appearance') renderAppearancePanel();
    const body = qs('.wg-drawer-body', drawerEl);
    if (body && !(opts && opts.keepScroll)) body.scrollTop = 0;
    updateChrome();
  }

  function openDrawer(tab) {
    if (!drawerEl) return;
    const want = tab || activeTab || 'library';
    if (drawerOpen && activeTab === want) { closeDrawer(); return; }
    drawerOpen = true;
    drawerEl.hidden = false;
    if (scrimEl) scrimEl.hidden = false;
    requestAnimationFrame(() => drawerEl.classList.remove('is-closed'));
    setTab(want);
  }

  function closeDrawer() {
    if (!drawerEl || !drawerOpen) return;
    drawerOpen = false;
    drawerEl.classList.add('is-closed');
    if (scrimEl) scrimEl.hidden = true;
    setTimeout(() => { if (!drawerOpen && drawerEl) drawerEl.hidden = true; }, 330);
    updateChrome();
  }

  function openEditFor(uidv) {
    if (!uidv || !instances.has(uidv)) return;
    selectedUid = uidv;
    bringToFront(instances.get(uidv));
    drawerOpen = true;
    if (drawerEl) {
      drawerEl.hidden = false;
      if (scrimEl) scrimEl.hidden = false;
      requestAnimationFrame(() => drawerEl.classList.remove('is-closed'));
    }
    setTab('edit');
  }

  /* ── Library panel ────────────────────────────────────────── */
  function libCardHtml(def) {
    return '<div class="wg-lib-card">' +
      '<button type="button" class="wg-lib-main" data-wg-add="' + def.id + '" title="Add ' + esc(def.name) + ' to the board">' +
      '<span class="wg-lib-add" aria-hidden="true">+</span>' +
      '<span class="wg-lib-ico">' + ico(def.icon) + '</span>' +
      '<span class="wg-lib-name">' + esc(def.name) + '</span>' +
      '<span class="wg-lib-desc">' + esc(def.desc) + '</span>' +
      '</button>' +
      '<button type="button" class="wg-lib-home" data-wg-add-home="' + def.id + '" title="Add ' + esc(def.name) + ' to Home Screen">' + ico('home') + '<span>Add to Home</span></button>' +
      '</div>';
  }

  function libraryResultsHtml() {
    const q = libraryQuery.trim().toLowerCase();
    let html = '';
    let total = 0;
    for (const cat of CATEGORIES) {
      const defs = Object.keys(TYPES).map((k) => TYPES[k]).filter((d) => {
        if (d.cat !== cat.id) return false;
        if (!q) return true;
        return (d.name + ' ' + d.desc + ' ' + d.id).toLowerCase().indexOf(q) >= 0;
      });
      if (!defs.length) continue;
      total += defs.length;
      html += '<div class="wg-cat">' + esc(cat.label) + '</div><div class="wg-lib-grid">' + defs.map(libCardHtml).join('') + '</div>';
    }
    if (!total) {
      html = '<div class="wg-note">No widgets match &ldquo;' + esc(libraryQuery.trim()) + '&rdquo;. Try a different search.</div>';
    }
    return html;
  }

  function wireLibraryResults(root) {
    const grid = qs('#wg-lib-results', root);
    if (grid) {
      grid.addEventListener('click', (e) => {
        const homeBtn = e.target.closest('[data-wg-add-home]');
        if (homeBtn) {
          const hd = addHomeWidget(homeBtn.dataset.wgAddHome);
          if (hd) toast(widgetTitle(hd) + ' added to Home Screen');
          else toast('Could not add widget to Home Screen');
          return;
        }
        const btn = e.target.closest('[data-wg-add]');
        if (!btn) return;
        const data = addWidget(btn.dataset.wgAdd);
        if (data) toast(widgetTitle(data) + ' added');
      });
    }
  }

  function renderLibraryPanel() {
    const root = panelEl('library');
    if (!root) return;
    root.innerHTML =
      '<div class="wg-search">' + ico('search') +
      '<input type="search" id="wg-lib-search" placeholder="Search widgets…" aria-label="Search widgets" autocomplete="off" value="' + esc(libraryQuery) + '" />' +
      '</div>' +
      '<div id="wg-lib-results">' + libraryResultsHtml() + '</div>';
    const input = qs('#wg-lib-search', root);
    if (input) {
      input.addEventListener('input', () => {
        libraryQuery = input.value;
        const res = qs('#wg-lib-results', root);
        if (res) res.innerHTML = libraryResultsHtml();
      });
    }
    wireLibraryResults(root);
  }

  /* ── My Widgets panel ─────────────────────────────────────── */
  function renderMinePanel() {
    const root = panelEl('mine');
    if (!root) return;
    const list = layout.widgets.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
    let html = '';
    if (!list.length) {
      html += '<div class="wg-note" style="margin-bottom:14px"><strong>No widgets on the board yet.</strong><br>Open the Library tab to add clock, performance, weather and productivity widgets.</div>';
    } else {
      html += '<div class="wg-block"><h3 class="wg-block-title">On this board · ' + list.length + '</h3>' +
        '<p class="wg-block-sub">Tap a widget name to customize it. Use the icons to duplicate, lock or remove it.</p>' +
        '<div class="wg-list">' + list.map((d) => {
          const def = TYPES[d.type];
          const customized = Object.keys(d.opts || {}).length > 0;
          return '<div class="wg-list-row" data-uid="' + esc(d.uid) + '">' +
            '<span class="wg-list-ico">' + ico(def.icon) + '</span>' +
            '<div class="wg-list-main">' +
            '<div class="wg-list-name">' + esc(widgetTitle(d)) + '</div>' +
            '<div class="wg-list-meta">' + Math.round(d.w) + '×' + Math.round(d.h) + ' · ' + esc(def.name) + (d.locked ? ' · Locked' : '') + '</div>' +
            '</div>' +
            '<div class="wg-list-actions">' +
            '<button type="button" class="wg-icon-btn' + (d.home ? ' is-on' : '') + '" data-mine-act="home" title="' + (d.home ? 'Remove from Home Screen' : 'Show on Home Screen') + '" aria-label="' + (d.home ? 'Remove from Home Screen' : 'Show on Home Screen') + '" aria-pressed="' + (d.home ? 'true' : 'false') + '">' + ico('home') + '</button>' +
            '<button type="button" class="wg-icon-btn" data-mine-act="edit" title="Customize">' + ico('edit') + '</button>' +
            '<button type="button" class="wg-icon-btn" data-mine-act="duplicate" title="Duplicate">' + ico('copy') + '</button>' +
            '<button type="button" class="wg-icon-btn" data-mine-act="lock" title="' + (d.locked ? 'Unlock' : 'Lock position') + '">' + ico('lock') + '</button>' +
            '<button type="button" class="wg-icon-btn" data-mine-act="remove" title="Remove">' + ico('trash') + '</button>' +
            '</div></div>';
        }).join('') + '</div></div>';
    }
    html += '<div class="wg-block">' +
      '<h3 class="wg-block-title">Board tools</h3>' +
      '<p class="wg-block-sub">Tidy arranges widgets in rows automatically. Restoring starters replaces this board with the four default widgets.</p>' +
      '<div class="wg-controls" style="justify-content:flex-start">' +
      '<button type="button" class="wg-btn is-sm" data-mine-board="tidy">' + ico('star') + 'Tidy layout</button>' +
      '<button type="button" class="wg-btn is-sm" data-mine-board="restore">' + ico('refresh') + 'Restore starters</button>' +
      (list.length ? '<button type="button" class="wg-btn is-sm is-danger" data-mine-board="clear">' + ico('trash') + 'Remove all</button>' : '') +
      '</div></div>';
    root.innerHTML = html;
    root.onclick = (e) => {
      const row = e.target.closest('.wg-list-row');
      if (row) {
        const actBtn = e.target.closest('[data-mine-act]');
        const uidv = row.dataset.uid;
        if (actBtn) {
          const act = actBtn.dataset.mineAct;
          if (act === 'edit') openEditFor(uidv);
          else if (act === 'duplicate') duplicateWidget(uidv);
          else if (act === 'lock') { toggleLock(uidv); renderMinePanel(); }
          else if (act === 'home') { const w = layout.widgets.find((x) => x.uid === uidv); if (w) setHome(uidv, !w.home); }
          else if (act === 'remove') { removeWidget(uidv, true); renderMinePanel(); }
          return;
        }
        if (e.target.closest('.wg-list-main')) openEditFor(uidv);
        return;
      }
      const boardBtn = e.target.closest('[data-mine-board]');
      if (boardBtn) {
        const act = boardBtn.dataset.mineBoard;
        if (act === 'tidy') { tidyWidgets(); renderMinePanel(); }
        else if (act === 'restore') { restoreStarterWidgets(); renderMinePanel(); }
        else if (act === 'clear') { clearAllWidgets(); renderMinePanel(); }
      }
    };
  }

  /* ── Timezone picker widgets ──────────────────────────────── */
  function zoneResultsHtml(query, excludeZones) {
    const q = String(query || '').trim().toLowerCase();
    const cat = getCatalog();
    const exclude = new Set(excludeZones || []);
    const list = cat.filter((e) => !exclude.has(e.tz) && (!q || e.search.indexOf(q) >= 0)).slice(0, 40);
    if (!list.length) return '<div class="wg-tz-opt" style="cursor:default">No matching city or timezone</div>';
    return list.map((e) =>
      '<button type="button" class="wg-tz-opt" data-zone-pick="' + esc(e.tz) + '" data-zone-city="' + esc(e.city) + '">' +
      esc(e.city) + ' <span style="opacity:.55">· ' + esc(e.country) + '</span></button>'
    ).join('');
  }

  function renderEditPanel(uidv) {
    const root = panelEl('edit');
    if (!root) return;
    const inst = uidv ? instances.get(uidv) : null;
    if (!inst) {
      root.innerHTML = '<div class="wg-note"><strong>No widget selected.</strong><br>Tap the pencil icon on any widget, or pick one from <em>My Widgets</em>, to customize its options, title and size.</div>';
      root.onclick = null;
      return;
    }
    const d = inst.data, def = inst.def;
    const presets = sizePresetsFor(inst);
    let html = '<div class="wg-form" data-edit-uid="' + esc(d.uid) + '">';
    html += '<div class="wg-form-row"><div class="wg-form-label">Widget</div>' +
      '<div class="wg-row" style="justify-content:flex-start"><span class="wg-list-ico">' + ico(def.icon) + '</span>' +
      '<div><div class="wg-list-name">' + esc(def.name) + '</div><div class="wg-list-meta">' + esc(def.desc) + '</div></div></div></div>';
    html += '<div class="wg-form-row is-inline"><span class="wg-form-label" style="letter-spacing:.02em;text-transform:none;font-size:12.5px;color:var(--wg-ink)">Show on Home Screen</span>' +
      '<button type="button" class="wg-switch' + (d.home ? ' is-on' : '') + '" data-edit-home role="switch" aria-label="Show on Home Screen" aria-checked="' + (d.home ? 'true' : 'false') + '"></button></div>';
    html += '<div class="wg-form-row"><label class="wg-form-label" for="wg-edit-title">Custom title</label>' +
      '<input class="wg-input" id="wg-edit-title" type="text" maxlength="42" placeholder="' + esc(def.name) + '" value="' + esc(d.opts.title || '') + '" data-edit-title /></div>';
    html += '<div class="wg-form-row"><div class="wg-form-label">Size preset</div>' +
      '<div class="wg-sizes">' + presets.map((p) =>
        '<button type="button" data-edit-size="' + p.factor + '" class="' + (p.active ? 'is-active' : '') + '">' + p.label + '</button>'
      ).join('') + '</div></div>';
    for (let i = 0; i < (def.fields || []).length; i++) {
      const f = def.fields[i];
      const val = d.opts[f.key];
      if (f.type === 'hint') {
        html += '<div class="wg-note">' + esc(f.hint || f.label || '') + '</div>';
        continue;
      }
      html += '<div class="wg-form-row' + (f.type === 'toggle' ? ' is-inline' : '') + '" data-edit-field="' + esc(f.key) + '">';
      if (f.type === 'toggle') {
        html += '<span class="wg-form-label" style="letter-spacing:.02em;text-transform:none;font-size:12.5px;color:var(--wg-ink)">' + esc(f.label) + '</span>' +
          '<button type="button" class="wg-switch' + (val !== false && val !== undefined ? ' is-on' : '') + '" data-edit-toggle="' + esc(f.key) + '" role="switch" aria-label="' + esc(f.label) + '"></button>';
      } else if (f.type === 'select') {
        html += '<label class="wg-form-label">' + esc(f.label) + '</label><select class="wg-select" data-edit-select="' + esc(f.key) + '">' +
          (f.options || []).map((o) => '<option value="' + esc(o.value) + '"' + (String(val) === String(o.value) ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
      } else if (f.type === 'range') {
        const cur = Number(val != null ? val : f.min);
        html += '<div class="wg-row"><label class="wg-form-label">' + esc(f.label) + '</label><span class="wg-range-val" data-edit-range-val="' + esc(f.key) + '">' + cur + esc(f.unit || '') + '</span></div>' +
          '<div class="wg-range"><input type="range" min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + cur + '" data-edit-range="' + esc(f.key) + '" data-unit="' + esc(f.unit || '') + '" /></div>';
      } else if (f.type === 'datetime-local') {
        html += '<label class="wg-form-label">' + esc(f.label) + '</label><input class="wg-input" type="datetime-local" value="' + esc(val || '') + '" data-edit-text="' + esc(f.key) + '" /></div>';
      } else if (f.type === 'text') {
        html += '<label class="wg-form-label">' + esc(f.label) + '</label><input class="wg-input" type="text" maxlength="80" placeholder="' + esc(f.placeholder || '') + '" value="' + esc(val == null ? '' : val) + '" data-edit-text="' + esc(f.key) + '" />';
        if (f.hint) html += '<div class="wg-form-hint">' + esc(f.hint) + '</div>';
      } else if (f.type === 'zone') {
        const zone = val || (d.opts.zone || 'UTC');
        const label = d.opts.city || (getCatalog().find((e) => e.tz === zone) || {}).city || zone;
        html += '<label class="wg-form-label">' + esc(f.label) + '</label>' +
          '<div class="wg-tz" data-zone-control>' +
          '<div class="wg-tz-chips"><span class="wg-tz-chip">' + esc(label) + '<span style="opacity:.55">· ' + esc(zone) + '</span></span></div>' +
          '<div class="wg-tz-search"><input type="text" placeholder="Search city or timezone…" data-zone-search autocomplete="off" /></div>' +
          '<div class="wg-tz-results" data-zone-results hidden></div>' +
          '</div>';
      } else if (f.type === 'zones') {
        const zones = Array.isArray(val) ? val : [];
        html += '<label class="wg-form-label">' + esc(f.label) + '</label>' +
          '<div class="wg-tz" data-zones-control>' +
          '<div class="wg-tz-chips">' +
          (zones.length ? zones.map((z, idx) =>
            '<span class="wg-tz-chip">' + esc(z.city || z.tz) + '<button type="button" data-zones-remove="' + idx + '" aria-label="Remove city">×</button></span>'
          ).join('') : '<span class="wg-sub" style="padding:2px 0">No cities selected — add up to 6 below.</span>') +
          '</div>' +
          '<div class="wg-tz-search"><input type="text" placeholder="Add a city…" data-zones-search autocomplete="off" /></div>' +
          '<div class="wg-tz-results" data-zones-results hidden></div>' +
          '</div>';
        if (f.hint) html += '<div class="wg-form-hint">' + esc(f.hint) + '</div>';
      } else if (f.type === 'range') {
        /* handled above */
      }
      if (f.type !== 'text' && f.type !== 'zone' && f.type !== 'zones' && f.type !== 'hint') {
        /* row closed here for non-text types */
      }
      if (f.type !== 'hint') html += '</div>';
    }
    html += '<div class="wg-divider"></div>' +
      '<div class="wg-controls" style="justify-content:flex-start;flex-wrap:wrap">' +
      '<button type="button" class="wg-btn is-sm" data-edit-duplicate>' + ico('copy') + 'Duplicate</button>' +
      '<button type="button" class="wg-btn is-sm" data-edit-lock>' + ico('lock') + (d.locked ? 'Unlock' : 'Lock position') + '</button>' +
      '<button type="button" class="wg-btn is-sm is-danger" data-edit-remove>' + ico('trash') + 'Remove</button>' +
      '</div></div>';
    root.innerHTML = html;
    wireEditPanel(root, inst);
  }

  function wireEditPanel(root, inst) {
    const d = inst.data, def = inst.def;
    const rerender = (skipPanel) => {
      remountWidget(inst);
      saveLayoutSoon();
      if (drawerOpen && activeTab === 'mine' && !skipPanel) renderMinePanel();
    };
    const afterOpt = (key) => {
      if (typeof def.onOption === 'function') {
        try { def.onOption(inst, key); } catch (e) { console.error(e); }
      }
    };
    const titleInput = qs('[data-edit-title]', root);
    if (titleInput) {
      titleInput.addEventListener('input', () => {
        const v = titleInput.value.trim();
        if (v) d.opts.title = v; else delete d.opts.title;
        inst.titleEl.textContent = widgetTitle(d);
        saveLayoutSoon();
      });
    }
    root.onclick = (e) => {
      const homeTog = e.target.closest('[data-edit-home]');
      if (homeTog) {
        const next = !(d.home === true);
        setHome(d.uid, next, { skipEdit: true, skipMine: true, toast: false });
        homeTog.classList.toggle('is-on', next);
        homeTog.setAttribute('aria-checked', next ? 'true' : 'false');
        toast(next ? widgetTitle(d) + ' added to Home Screen' : widgetTitle(d) + ' removed from Home Screen');
        return;
      }
      const sizeBtn = e.target.closest('[data-edit-size]');
      if (sizeBtn) {
        applyWidgetSize(inst, Number(sizeBtn.dataset.editSize));
        renderEditPanel(inst.data.uid);
        return;
      }
      const tog = e.target.closest('[data-edit-toggle]');
      if (tog) {
        const key = tog.dataset.editToggle;
        const next = !(d.opts[key] !== false);
        d.opts[key] = next;
        tog.classList.toggle('is-on', next);
        afterOpt(key);
        rerender();
        return;
      }
      if (e.target.closest('[data-edit-duplicate]')) { duplicateWidget(d.uid); return; }
      if (e.target.closest('[data-edit-lock]')) {
        toggleLock(d.uid);
        renderEditPanel(d.uid);
        return;
      }
      if (e.target.closest('[data-edit-remove]')) {
        const uidv = d.uid;
        removeWidget(uidv, true);
        if (drawerOpen) setTab('mine');
        return;
      }
      const zr = e.target.closest('[data-zones-remove]');
      if (zr) {
        const idx = Number(zr.dataset.zonesRemove);
        if (Array.isArray(d.opts.zones) && idx >= 0) {
          d.opts.zones.splice(idx, 1);
          afterOpt('zones');
          renderEditPanel(d.uid);
          remountWidget(inst);
          saveLayoutSoon();
        }
        return;
      }
      const zp = e.target.closest('[data-zone-pick]');
      if (zp) {
        const ctrl = zp.closest('[data-zone-control]');
        if (ctrl) {
          d.opts.zone = zp.dataset.zonePick;
          d.opts.city = zp.dataset.zoneCity;
          afterOpt('zone');
          remountWidget(inst);
          saveLayoutSoon();
          renderEditPanel(d.uid);
        } else {
          const zctrl = zp.closest('[data-zones-control]');
          if (zctrl) {
            const zones = Array.isArray(d.opts.zones) ? d.opts.zones : (d.opts.zones = []);
            if (zones.length >= 6) { toast('Up to 6 cities per Multi Timezone widget'); return; }
            if (!zones.some((z) => z.tz === zp.dataset.zonePick && z.city === zp.dataset.zoneCity)) {
              zones.push({ city: zp.dataset.zoneCity, tz: zp.dataset.zonePick });
            }
            afterOpt('zones');
            remountWidget(inst);
            saveLayoutSoon();
            renderEditPanel(d.uid);
          }
        }
      }
    };
    root.onchange = (e) => {
      const sel = e.target.closest('[data-edit-select]');
      if (sel) {
        const key = sel.dataset.editSelect;
        d.opts[key] = sel.value;
        afterOpt(key);
        rerender();
        return;
      }
      const txt = e.target.closest('[data-edit-text]');
      if (txt) {
        const key = txt.dataset.editText;
        d.opts[key] = txt.value;
        if (key === 'city') { d.opts.lat = null; d.opts.lon = null; if (d.opts.label) d.opts.label = ''; }
        afterOpt(key);
        rerender();
      }
    };
    root.oninput = (e) => {
      const rng = e.target.closest('[data-edit-range]');
      if (rng) {
        const key = rng.dataset.editRange;
        d.opts[key] = Number(rng.value);
        const valEl = qs('[data-edit-range-val="' + key + '"]', root);
        if (valEl) valEl.textContent = rng.value + (rng.dataset.unit || '');
        afterOpt(key);
        saveLayoutSoon();
        if (inst.def.id === 'pomodoro') {
          /* live-remount only changes the display when idle; keep it light */
          remountWidget(inst);
        }
        return;
      }
      const zs = e.target.closest('[data-zone-search]');
      if (zs) {
        const ctrl = zs.closest('[data-zone-control]');
        const res = qs('[data-zone-results]', ctrl);
        if (res) {
          res.hidden = false;
          res.innerHTML = zoneResultsHtml(zs.value, []);
        }
        return;
      }
      const zss = e.target.closest('[data-zones-search]');
      if (zss) {
        const ctrl = zss.closest('[data-zones-control]');
        const res = qs('[data-zones-results]', ctrl);
        if (res) {
          const existing = (Array.isArray(d.opts.zones) ? d.opts.zones : []).map((z) => z.tz);
          res.hidden = false;
          res.innerHTML = zoneResultsHtml(zss.value, existing);
        }
      }
    };
  }

  /* ── Style / appearance panel ─────────────────────────────── */
  function renderAppearancePanel() {
    const root = panelEl('appearance');
    if (!root) return;
    const st = layout.style;
    const accent = /^#[0-9a-f]{6}$/i.test(st.accent) ? st.accent.toLowerCase() : '#e5a95c';
    const themeBtns = THEME_OPTIONS.map((t) =>
      '<button type="button" data-style-theme="' + t.id + '" class="' + (st.theme === t.id ? 'is-active' : '') + '">' + t.label + '</button>'
    ).join('');
    const swatches = ACCENT_SWATCHES.map((c) =>
      '<button type="button" class="wg-color' + (c.toLowerCase() === accent ? ' is-active' : '') + '" data-style-accent="' + c + '" style="background:' + c + '" title="' + c + '" aria-label="Accent ' + c + '"></button>'
    ).join('');
    root.innerHTML =
      '<div class="wg-form">' +
      '<div class="wg-form-row"><div class="wg-form-label">Glass theme</div>' +
      '<div class="wg-sizes" style="gap:6px">' + themeBtns + '</div>' +
      '<div class="wg-form-hint">Crystal keeps the panel fully translucent. Tinted adds a warm accent wash. Smoked deepens contrast for bright scenes.</div></div>' +
      '<div class="wg-form-row"><div class="wg-form-label">Accent colour</div>' +
      '<div class="wg-colors">' + swatches +
      '<input type="color" class="wg-color-native" data-style-accent-native value="' + accent + '" aria-label="Custom accent colour" title="Custom colour" />' +
      '</div></div>' +
      '<div class="wg-form-row"><label class="wg-form-label" for="wg-style-blur">Glass blur</label>' +
      '<div class="wg-range"><input id="wg-style-blur" type="range" min="0" max="40" step="1" value="' + Number(st.blur) + '" data-style-range="blur" /><span class="wg-range-val" data-style-val="blur">' + Number(st.blur) + 'px</span></div></div>' +
      '<div class="wg-form-row"><label class="wg-form-label" for="wg-style-opacity">Panel opacity</label>' +
      '<div class="wg-range"><input id="wg-style-opacity" type="range" min="0.55" max="1" step="0.01" value="' + Number(st.opacity) + '" data-style-range="opacity" /><span class="wg-range-val" data-style-val="opacity">' + Math.round(Number(st.opacity) * 100) + '%</span></div></div>' +
      '<div class="wg-form-row is-inline"><span class="wg-form-label" style="letter-spacing:.02em;text-transform:none;font-size:12.5px;color:var(--wg-ink)">Snap to grid while moving</span>' +
      '<button type="button" class="wg-switch' + (st.snap !== false ? ' is-on' : '') + '" data-style-toggle="snap" role="switch" aria-label="Snap to grid"></button></div>' +
      '<div class="wg-form-row"><label class="wg-form-label" for="wg-style-grid">Grid spacing</label>' +
      '<div class="wg-range"><input id="wg-style-grid" type="range" min="10" max="40" step="2" value="' + Number(st.grid || 20) + '" data-style-range="grid" /><span class="wg-range-val" data-style-val="grid">' + Number(st.grid || 20) + 'px</span></div></div>' +
      '<div class="wg-form-row is-inline"><span class="wg-form-label" style="letter-spacing:.02em;text-transform:none;font-size:12.5px;color:var(--wg-ink)">3D pointer tilt and cursor sheen</span>' +
      '<button type="button" class="wg-switch' + (st.tilt !== false ? ' is-on' : '') + '" data-style-toggle="tilt" role="switch" aria-label="Pointer tilt and sheen"></button></div>' +
      '<div class="wg-note"><strong>Layouts save automatically.</strong> Widget positions, sizes, options and these style choices are stored in this browser via localStorage.</div>' +
      '<div class="wg-controls" style="justify-content:flex-start">' +
      '<button type="button" class="wg-btn is-sm" data-style-reset>' + ico('refresh') + 'Default style</button>' +
      '<button type="button" class="wg-btn is-sm" data-style-tidy>' + ico('star') + 'Tidy layout</button>' +
      '</div></div>';
    const apply = (labelChanged) => { applyStyle(); saveLayoutSoon(); updateChrome(); };
    root.onclick = (e) => {
      const themeBtn = e.target.closest('[data-style-theme]');
      if (themeBtn) {
        layout.style.theme = themeBtn.dataset.styleTheme;
        qsa('[data-style-theme]', root).forEach((b) => b.classList.toggle('is-active', b === themeBtn));
        apply(); return;
      }
      const sw = e.target.closest('[data-style-accent]');
      if (sw) {
        layout.style.accent = sw.dataset.styleAccent;
        qsa('[data-style-accent]', root).forEach((b) => b.classList.toggle('is-active', b === sw));
        const native = qs('[data-style-accent-native]', root);
        if (native) native.value = layout.style.accent;
        apply(); return;
      }
      const tog = e.target.closest('[data-style-toggle]');
      if (tog) {
        const key = tog.dataset.styleToggle;
        const cur = key === 'snap' ? layout.style.snap !== false : layout.style.tilt !== false;
        layout.style[key] = !cur;
        tog.classList.toggle('is-on', !cur);
        apply(); return;
      }
      if (e.target.closest('[data-style-reset]')) {
        layout.style = defaultStyle();
        applyStyle(); saveLayoutNow();
        renderAppearancePanel();
        toast('Board style reset');
        return;
      }
      if (e.target.closest('[data-style-tidy]')) { tidyWidgets(); return; }
    };
    root.oninput = (e) => {
      const rng = e.target.closest('[data-style-range]');
      if (!rng) return;
      const key = rng.dataset.styleRange;
      const v = Number(rng.value);
      layout.style[key] = v;
      const valEl = qs('[data-style-val="' + key + '"]', root);
      if (valEl) {
        if (key === 'blur') valEl.textContent = v + 'px';
        else if (key === 'opacity') valEl.textContent = Math.round(v * 100) + '%';
        else valEl.textContent = v + 'px';
      }
      apply();
    };
    root.onchange = (e) => {
      const native = e.target.closest('[data-style-accent-native]');
      if (native) {
        layout.style.accent = native.value;
        qsa('[data-style-accent]', root).forEach((b) => b.classList.remove('is-active'));
        apply();
      }
    };
  }

  /* =================================================================
     INIT / BOARD RESIZE / SHARED WIDGET TICKER
     ================================================================= */
  let widgetsLoopWired = false;

  function widgetsActive() {
    return Boolean(viewEl && viewEl.classList.contains('is-active') && !document.hidden);
  }

  function widgetsLoop(t) {
    if (!widgetsActive()) return;
    const now = new Date();
    perfFrame(t);
    for (const inst of instances.values()) {
      if (!inst.tick || inst.removing) continue;
      try { inst.tick(inst, now, t); } catch (e) { /* keep other widgets alive */ }
    }
  }

  function ensureWidgetsLoop() {
    if (!widgetsActive()) return;
    if (!widgetsLoopWired) {
      widgetsLoopWired = true;
      window.SplitFrame.add('widget-board', widgetsLoop, widgetsActive);
      return;
    }
    window.SplitFrame.wake();
  }

  function handleBoardResize() {
    if (!boardEl) return;
    const w = boardEl.clientWidth, h = boardEl.clientHeight;
    if (!w || !h) return;
    const widthChanged = Math.abs(w - lastBoardW) > 2;
    const heightChanged = Math.abs(h - lastBoardH) > 2;
    if (!boardReady || needsTidy) {
      boardReady = true; needsTidy = false;
      lastBoardW = w; lastBoardH = h;
      if (layout.widgets.length) tidyWidgets(true);
      else updateSpaceHeight();
      return;
    }
    if (widthChanged) {
      lastBoardW = w; lastBoardH = h;
      clampAllToBoard();
      updateSpaceHeight();
      saveLayoutSoon();
      requestAnimationFrame(fitAll);
    } else if (heightChanged) {
      lastBoardH = h;
      updateSpaceHeight();
    }
  }

  function initWidgets() {
    if (widgetsInitialized) return;
    viewEl = document.getElementById('view-widgets');
    boardEl = document.getElementById('wg-board');
    if (!viewEl || !boardEl) return;
    emptyEl = document.getElementById('wg-empty');
    toolbarEl = document.getElementById('wg-toolbar');
    drawerEl = document.getElementById('wg-drawer');
    scrimEl = document.getElementById('wg-scrim');
    if (!spaceEl) {
      spaceEl = document.createElement('div');
      spaceEl.className = 'wg-space';
      spaceEl.style.cssText = 'position:relative;width:100%;height:100%;min-height:100%;';
      boardEl.appendChild(spaceEl);
    }
    layout = loadLayout();
    if (!layout.seeded && !layout.widgets.length) {
      layout.widgets = starterWidgets();
      layout.seeded = true;
      saveLayoutNow();
    }
    if (homeInitialized) {
      for (const d of pinnedHomeWidgets()) mountHomeTile(d);
      syncHomeDock();
    }
    zTop = layout.widgets.reduce((m, d) => Math.max(m, d.z || 1), 0);
    applyStyle();
    for (const d of layout.widgets) renderWidget(d);
    needsTidy = true; boardReady = false;
    updateSpaceHeight();
    updateChrome();

    /* Toolbar + empty state + drawer wiring */
    document.addEventListener('click', (e) => {
      const openBtn = e.target.closest('[data-wg-open]');
      if (openBtn) { openDrawer(openBtn.dataset.wgOpen); return; }
      const actBtn = e.target.closest('[data-wg-action]');
      if (actBtn) {
        if (actBtn.dataset.wgAction === 'tidy') tidyWidgets();
        return;
      }
      if (drawerEl && drawerOpen && !e.target.closest('#wg-drawer') && !e.target.closest('[data-wg-open]')) {
        /* clicks on the board close the drawer on compact layouts only */
        if (boardEl && boardEl.clientWidth < 720 && e.target.closest('#wg-board')) closeDrawer();
      }
      if (openMenuInst && !openMenuInst.el.contains(e.target)) closeAllMenus();
    });
    if (drawerEl) {
      qs('#wg-drawer-close', drawerEl).addEventListener('click', closeDrawer);
      qsa('.wg-tab', drawerEl).forEach((b) => {
        b.setAttribute('role', 'tab');
        b.addEventListener('click', () => setTab(b.dataset.wgTab));
      });
    }
    if (scrimEl) scrimEl.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (openMenuInst) { closeAllMenus(); return; }
        if (drawerOpen) { closeDrawer(); return; }
      }
    });

    if (window.ResizeObserver) {
      try {
        const ro = new ResizeObserver(() => handleBoardResize());
        ro.observe(boardEl);
      } catch (e) { /* ignore */ }
    }
    window.addEventListener('resize', () => {
      if (boardEl && boardEl.clientWidth) handleBoardResize();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        handleBoardResize();
        fitAll();
      }
      ensureWidgetsLoop();
    });
    if (window.MutationObserver) {
      try {
        const mo = new MutationObserver(() => {
          if (viewEl.classList.contains('is-active')) {
            requestAnimationFrame(() => { handleBoardResize(); fitAll(); });
          }
          ensureWidgetsLoop();
        });
        mo.observe(viewEl, { attributes: true, attributeFilter: ['class'] });
      } catch (e) { /* ignore */ }
    }
    widgetsInitialized = true;
    if (viewEl.classList.contains('is-active')) {
      requestAnimationFrame(() => { handleBoardResize(); fitAll(); });
    }
    ensureWidgetsLoop();
  }

  function resizeWidgets() {
    if (!widgetsInitialized) return;
    handleBoardResize();
    fitAll();
  }

  /* Fix weather onOption so options only clear cached state — the mount pass
     triggers a single request via ensureWeather(). */
  TYPES.weather.onOption = function (inst, key) {
    if (key === 'city') {
      inst.opts.lat = null;
      inst.opts.lon = null;
      inst.state.wx = { status: 'loading' };
      saveLayoutSoon();
    }
  };

  /* =================================================================
     LIVE WALLPAPER — renderer, controls, presets and native bridges
     ================================================================= */
  const WP_CONFIG_KEY = 'flipclock.wallpaper.v1';
  const WP_PRESET_KEY = 'flipclock.wallpaper.presets.v1';
  const WP_DESKTOP_PREF_KEY = 'flipclock.wallpaper.desktop.v1';

  const WP_SCENES = {
    midnight: { label: 'Midnight', colors: ['#04060e', '#0c1730', '#1c2a54'], glow: '#4f7cff' },
    aurora: { label: 'Aurora', colors: ['#031013', '#0b2b32', '#1c1a45'], glow: '#4fe0c0' },
    ember: { label: 'Ember', colors: ['#140605', '#34120e', '#632714'], glow: '#ff8a4c' },
    ocean: { label: 'Ocean', colors: ['#020e1b', '#07233e', '#104468'], glow: '#4bb8ff' },
    forest: { label: 'Forest', colors: ['#050f0a', '#0d2216', '#1c3928'], glow: '#6fd08c' },
    dusk: { label: 'Dusk', colors: ['#170a20', '#371642', '#742c50'], glow: '#e07cff' },
    mono: { label: 'Graphite', colors: ['#07080a', '#191b20', '#31353d'], glow: '#aab4c8' },
  };

  const WP_EFFECTS = [
    { id: 'none', label: 'None — clean scene' },
    { id: 'snow', label: 'Snowfall' },
    { id: 'heavy-snow', label: 'Heavy snow blizzard' },
    { id: 'rain', label: 'Rain' },
    { id: 'heavy-rain', label: 'Heavy rain' },
    { id: 'fog', label: 'Fog banks' },
    { id: 'lightning', label: 'Lightning flashes' },
    { id: 'thunderstorm', label: 'Thunderstorm (rain + lightning)' },
    { id: 'fireflies', label: 'Fireflies' },
    { id: 'sakura', label: 'Sakura petals' },
    { id: 'leaves', label: 'Autumn leaves' },
    { id: 'dust', label: 'Golden dust' },
    { id: 'stars', label: 'Starfield' },
    { id: 'aurora', label: 'Aurora ribbons' },
    { id: 'bubbles', label: 'Floating bubbles' },
    { id: 'embers', label: 'Warm embers' },
  ];

  const WP_POSITIONS = [
    { id: 'top-left', label: 'Top left', fx: 0.27, fy: 0.24 },
    { id: 'top', label: 'Top center', fx: 0.5, fy: 0.24 },
    { id: 'top-right', label: 'Top right', fx: 0.73, fy: 0.24 },
    { id: 'left', label: 'Middle left', fx: 0.27, fy: 0.5 },
    { id: 'center', label: 'Center', fx: 0.5, fy: 0.5 },
    { id: 'right', label: 'Middle right', fx: 0.73, fy: 0.5 },
    { id: 'bottom-left', label: 'Bottom left', fx: 0.27, fy: 0.73 },
    { id: 'bottom', label: 'Bottom center', fx: 0.5, fy: 0.73 },
    { id: 'bottom-right', label: 'Bottom right', fx: 0.73, fy: 0.73 },
  ];

  const WP_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  function defaultWpConfig() {
    return {
      style: 'flip', bgType: 'scene', bg: 'aurora', effect: 'snow', density: 60,
      pos: 'center', size: 100, plateOpacity: 0.18, showClock: true, posX: null, posY: null,
      showDate: true, showSeconds: true, use24: getUse24(),
      accent: '#e5a95c', clockColor: '#f5f2ea', imageName: '',
      /* media library & playback */
      activeMediaId: '',
      speed: 1,
      fpsCap: 0,
      crossfadeMs: 500,
      framing: 'fill',
      adjust: { brightness: 1, contrast: 1, saturation: 1, hue: 0, sharpness: 0 },
      audio: { volume: 0.8, muted: true, autoMuteFullscreen: true, autoMuteOther: true },
      /* clock optimization, adaptive governor & power */
      clockOptimizer: 'auto',
      adaptive: {
        mode: 'auto',
        custom: { renderScalePct: 85, maxWidth: 1920, maxHeight: 1080, fpsCap: 30, crossfade: true, hudRefreshMs: 1000 },
      },
      batterySaver: true,
      hotkeys: true,
      smartPause: { enabled: false, apps: '' },
      /* smart auto-switch (system theme / day-night schedule) */
      autoSwitch: { mode: 'off', dayPresetId: '', nightPresetId: '', dayStart: '07:00', nightStart: '19:00' },
      /* playlists, library filter & desktop tools */
      rotation: { playlistId: '', running: false },
      playlists: [],
      libraryFilter: 'all',
      desktopTools: { taskbar: 'off', startMenu: 'off', liveHud: false, radialWheel: false, multiDisplay: 'per-monitor' },
    };
  }

  function normalizeWpConfig(raw) {
    const def = defaultWpConfig();
    const src = (raw && typeof raw === 'object') ? raw : {};
    const cfg = Object.assign({}, def, src);
    if (['flip', 'digital', 'analog'].indexOf(cfg.style) < 0) cfg.style = 'flip';
    if (['scene', 'image', 'media'].indexOf(cfg.bgType) < 0) cfg.bgType = 'scene';
    if (!WP_SCENES[cfg.bg]) cfg.bg = 'aurora';
    if (!WP_EFFECTS.some((e) => e.id === cfg.effect)) cfg.effect = 'snow';
    if (!WP_POSITIONS.some((p) => p.id === cfg.pos) && cfg.pos !== 'custom') cfg.pos = 'center';
    cfg.showClock = cfg.showClock !== false;
    {
      const px = (cfg.posX === null || cfg.posX === undefined || cfg.posX === '') ? NaN : Number(cfg.posX);
      const py = (cfg.posY === null || cfg.posY === undefined || cfg.posY === '') ? NaN : Number(cfg.posY);
      cfg.posX = isFinite(px) ? clamp(px, 0, 1) : null;
      cfg.posY = isFinite(py) ? clamp(py, 0, 1) : null;
      if (cfg.pos === 'custom' && (cfg.posX === null || cfg.posY === null)) {
        const c0 = WP_POSITIONS.find((p) => p.id === 'center') || WP_POSITIONS[4];
        cfg.posX = c0.fx; cfg.posY = c0.fy; cfg.pos = 'center';
      }
      if (cfg.pos !== 'custom') { cfg.posX = null; cfg.posY = null; }
    }
    cfg.density = clamp(Number(cfg.density) || 60, 10, 150);
    cfg.size = clamp(Number(cfg.size) || 100, 45, 160);
    cfg.plateOpacity = clamp(Number(cfg.plateOpacity), 0, 1);
    if (!isFinite(cfg.plateOpacity)) cfg.plateOpacity = 0.18;
    cfg.showDate = cfg.showDate !== false;
    cfg.showSeconds = cfg.showSeconds !== false;
    cfg.use24 = cfg.use24 !== false;
    if (!/^#[0-9a-f]{6}$/i.test(cfg.accent)) cfg.accent = '#e5a95c';
    if (!/^#[0-9a-f]{6}$/i.test(cfg.clockColor)) cfg.clockColor = '#f5f2ea';
    cfg.imageName = String(cfg.imageName || '');
    cfg.activeMediaId = String(cfg.activeMediaId || '');
    cfg.speed = clamp(Number(cfg.speed) || 1, 0.1, 4);
    cfg.fpsCap = [0, 30, 60, 120].indexOf(Number(cfg.fpsCap)) >= 0 ? Number(cfg.fpsCap) : 0;
    cfg.crossfadeMs = [0, 300, 500, 1000].indexOf(Number(cfg.crossfadeMs)) >= 0 ? Number(cfg.crossfadeMs) : 500;
    if (['fill', 'fit', 'stretch', 'center'].indexOf(cfg.framing) < 0) cfg.framing = 'fill';

    const a = (src.adjust && typeof src.adjust === 'object') ? src.adjust : {};
    const dA = def.adjust;
    const num = (v, fallback, lo, hi) => { const n = Number(v); return isFinite(n) ? clamp(n, lo, hi) : fallback; };
    cfg.adjust = {
      brightness: num(a.brightness, dA.brightness, 0.3, 2.5),
      contrast: num(a.contrast, dA.contrast, 0.3, 2.5),
      saturation: num(a.saturation, dA.saturation, 0, 3),
      hue: num(a.hue, dA.hue, -180, 180),
      sharpness: num(a.sharpness, dA.sharpness, 0, 3),
    };

    const au = (src.audio && typeof src.audio === 'object') ? src.audio : {};
    const dAu = def.audio;
    cfg.audio = {
      volume: num(au.volume, dAu.volume, 0, 1),
      muted: au.muted !== undefined ? !!au.muted : dAu.muted,
      autoMuteFullscreen: au.autoMuteFullscreen !== undefined ? !!au.autoMuteFullscreen : dAu.autoMuteFullscreen,
      autoMuteOther: au.autoMuteOther !== undefined ? !!au.autoMuteOther : dAu.autoMuteOther,
    };

    if (['off', 'auto', 'low', 'balanced', 'quality'].indexOf(cfg.clockOptimizer) < 0) cfg.clockOptimizer = 'auto';

    const ad = (src.adaptive && typeof src.adaptive === 'object') ? src.adaptive : {};
    const dAd = def.adaptive;
    const c = (ad.custom && typeof ad.custom === 'object') ? ad.custom : {};
    const dC = dAd.custom;
    const adaptiveMode = ['auto', 'eco', 'quality', 'always', 'custom'].indexOf(ad.mode) >= 0 ? ad.mode : 'auto';
    cfg.adaptive = {
      mode: adaptiveMode,
      custom: {
        renderScalePct: num(c.renderScalePct, dC.renderScalePct, 40, 100),
        maxWidth: Math.round(num(c.maxWidth, dC.maxWidth, 0, 7680)),
        maxHeight: Math.round(num(c.maxHeight, dC.maxHeight, 0, 4320)),
        fpsCap: Math.round(num(c.fpsCap, dC.fpsCap, 10, 120)),
        crossfade: c.crossfade !== undefined ? !!c.crossfade : dC.crossfade,
        hudRefreshMs: Math.round(num(c.hudRefreshMs, dC.hudRefreshMs, 250, 4000)),
      },
    };
    cfg.batterySaver = cfg.batterySaver !== false;
    cfg.hotkeys = cfg.hotkeys !== false;

    const sp = (src.smartPause && typeof src.smartPause === 'object') ? src.smartPause : {};
    cfg.smartPause = {
      enabled: !!sp.enabled,
      apps: String(sp.apps == null ? '' : sp.apps).slice(0, 400),
    };

    const sw = (src.autoSwitch && typeof src.autoSwitch === 'object') ? src.autoSwitch : {};
    cfg.autoSwitch = {
      mode: ['off', 'system', 'schedule'].indexOf(sw.mode) >= 0 ? sw.mode : 'off',
      dayPresetId: String(sw.dayPresetId || ''),
      nightPresetId: String(sw.nightPresetId || ''),
      dayStart: WP_HHMM_RE.test(String(sw.dayStart || '')) ? String(sw.dayStart) : '07:00',
      nightStart: WP_HHMM_RE.test(String(sw.nightStart || '')) ? String(sw.nightStart) : '19:00',
    };

    const rot = (src.rotation && typeof src.rotation === 'object') ? src.rotation : {};
    cfg.rotation = {
      playlistId: String(rot.playlistId || ''),
      running: !!rot.running,
    };

    const rawPl = Array.isArray(src.playlists) ? src.playlists : [];
    cfg.playlists = rawPl.filter((p) => p && typeof p === 'object').slice(0, 32).map((p, idx) => ({
      id: String(p.id || ('pl' + idx + '_' + String(p.name || '').length)),
      name: String(p.name || ('Playlist ' + (idx + 1))).slice(0, 36),
      filter: ['all', 'favorites', 'pinned'].indexOf(p.filter) >= 0 ? p.filter : 'all',
      intervalSec: Math.round(num(p.intervalSec, 60, 10, 86400)),
    }));
    if (['all', 'favorites', 'pinned'].indexOf(cfg.libraryFilter) < 0) cfg.libraryFilter = 'all';

    const dt = (src.desktopTools && typeof src.desktopTools === 'object') ? src.desktopTools : {};
    const dDt = def.desktopTools;
    cfg.desktopTools = {
      taskbar: ['off', 'clear', 'pill', 'split', 'shelf', 'prism'].indexOf(dt.taskbar) >= 0 ? dt.taskbar : dDt.taskbar,
      startMenu: ['off', 'clear', 'glass', 'prism'].indexOf(dt.startMenu) >= 0 ? dt.startMenu : dDt.startMenu,
      liveHud: dt.liveHud !== undefined ? !!dt.liveHud : dDt.liveHud,
      radialWheel: dt.radialWheel !== undefined ? !!dt.radialWheel : dDt.radialWheel,
      multiDisplay: ['per-monitor', 'duplicate', 'span'].indexOf(dt.multiDisplay) >= 0 ? dt.multiDisplay : dDt.multiDisplay,
    };

    /* Preserve legacy custom-image fallback: media without an active id behaves like a scene. */
    if (cfg.bgType === 'media' && !cfg.activeMediaId) cfg.bgType = 'scene';
    return cfg;
  }

  function cloneConfig(c) { return JSON.parse(JSON.stringify(c)); }

  /* ── Wallpaper background image store (IndexedDB, session fallback) ── */
  let wpImageEl = null;
  let wpImageDataUrl = null;
  let wpImageVersion = 0;

  function wpIdbOpen() {
    return new Promise((resolve, reject) => {
      try {
        if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
        const req = indexedDB.open('split-wallpaper-db', 1);
        req.onupgradeneeded = () => {
          try { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv'); } catch (e) { /* ignore */ }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      } catch (e) { reject(e); }
    });
  }
  async function wpIdbOp(mode, fn) {
    const db = await wpIdbOpen();
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction('kv', mode);
        const store = tx.objectStore('kv');
        const req = fn(store);
        tx.oncomplete = () => { try { db.close(); } catch (e) { /* ignore */ } resolve(req ? req.result : undefined); };
        tx.onerror = () => { try { db.close(); } catch (e) { /* ignore */ } reject(tx.error || new Error('IndexedDB transaction failed')); };
      } catch (e) { try { db.close(); } catch (e2) { /* ignore */ } reject(e); }
    });
  }
  async function wpStoreImage(dataUrl) {
    try { await wpIdbOp('readwrite', (s) => s.put(dataUrl, 'image')); return true; }
    catch (e) { return false; }
  }
  async function wpLoadStoredImage() {
    try {
      const val = await wpIdbOp('readonly', (s) => s.get('image'));
      return typeof val === 'string' && val ? val : null;
    } catch (e) { return null; }
  }
  async function wpDeleteStoredImage() {
    try { await wpIdbOp('readwrite', (s) => s.delete('image')); } catch (e) { /* ignore */ }
  }

  function loadImageElement(dataUrl) {
    return new Promise((resolve, reject) => {
      try {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image could not be decoded'));
        img.src = dataUrl;
      } catch (e) { reject(e); }
    });
  }

  function setWpImage(dataUrl, img) {
    wpImageDataUrl = dataUrl || null;
    wpImageEl = img || null;
    wpImageVersion += 1;
  }

  /* ── Deterministic effect helpers ─────────────────────────── */
  function h01(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  function mod(v, m) { return ((v % m) + m) % m; }

  function wpFlash(t) {
    const cycle = 7.2;
    const local = mod(t, cycle);
    if (local > 1.05) return 0;
    if (local < 0.12) return 1;
    if (local < 0.22) return 0.12;
    if (local < 0.42) return 0.82;
    if (local < 0.55) return 0.08;
    if (local < 0.82) return 0.48 * (1 - (local - 0.55) / 0.27);
    return 0;
  }

  function drawWpRain(ctx, w, h, t, count, heavy) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const speed = (heavy ? 780 : 520) + h01(i * 3.1) * 520;
      const len = (heavy ? 20 : 12) + h01(i * 7.7) * (heavy ? 26 : 16);
      const x0 = h01(i * 11.3 + 2) * (w + 160) - 80;
      const y = mod(h01(i * 5.9 + 1) * h + t * speed, h + 80) - 40;
      const x = x0 - y * 0.16;
      ctx.strokeStyle = 'rgba(188, 218, 255,' + (0.16 + h01(i * 13.1) * 0.28) + ')';
      ctx.lineWidth = heavy ? 1.5 : 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.16, y + len);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawWpEffects(ctx, w, h, t, cfg, P) {
    const kind = cfg.effect;
    if (!kind || kind === 'none') return;
    const base = Math.round(cfg.density * 1.25);
    const count = clamp(base, 12, 190);
    const light = P.light;

    if (kind === 'snow' || kind === 'heavy-snow') {
      const n = kind === 'heavy-snow' ? Math.round(count * 1.7) : count;
      ctx.save();
      for (let i = 0; i < n; i++) {
        const r = (kind === 'heavy-snow' ? 1.4 : 1) + h01(i * 9.3) * (kind === 'heavy-snow' ? 5.2 : 3.6);
        const speed = (kind === 'heavy-snow' ? 55 : 22) + h01(i * 4.1) * (kind === 'heavy-snow' ? 95 : 48);
        const y = mod(h01(i * 6.7 + 3) * (h + 30) + t * speed, h + 30) - 15;
        const x = mod(h01(i * 2.3 + 7) * w + Math.sin(t * 0.5 + i * 1.7) * 28 + t * 14, w + 20) - 10;
        ctx.fillStyle = 'rgba(255,255,255,' + (0.32 + h01(i * 12.9) * 0.55) + ')';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (kind === 'rain' || kind === 'heavy-rain' || kind === 'thunderstorm') {
      const heavy = kind === 'heavy-rain';
      drawWpRain(ctx, w, h, t, Math.round(count * (heavy ? 1.6 : 1)), heavy || kind === 'thunderstorm');
      if (kind === 'thunderstorm') {
        const flash = wpFlash(t);
        if (flash > 0) {
          const seg = Math.floor(t / 7.2);
          ctx.save();
          ctx.fillStyle = 'rgba(215, 232, 255,' + (flash * 0.32) + ')';
          ctx.fillRect(0, 0, w, h);
          /* deterministic bolt */
          ctx.strokeStyle = 'rgba(240, 248, 255,' + (0.5 + flash * 0.5) + ')';
          ctx.lineWidth = Math.max(1.4, Math.min(w, h) * 0.0035);
          ctx.shadowColor = '#bcd8ff';
          ctx.shadowBlur = 18;
          let bx = w * (0.2 + h01(seg * 3.7 + 1) * 0.6);
          let by = 0;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          const steps = 8;
          for (let s = 0; s < steps; s++) {
            bx += (h01(seg * 9.1 + s * 4.3) - 0.5) * w * 0.07;
            by += h * 0.085;
            ctx.lineTo(bx, by);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
      return;
    }
    if (kind === 'fog') {
      ctx.save();
      for (let k = 0; k < 6; k++) {
        const y = h * (0.2 + k * 0.12) + Math.sin(t * 0.16 + k) * h * 0.025;
        const off = Math.sin(t * 0.075 + k * 1.7) * w * 0.22;
        const g = ctx.createLinearGradient(0, y - h * 0.1, 0, y + h * 0.1);
        g.addColorStop(0, 'rgba(226, 234, 246, 0)');
        g.addColorStop(0.5, 'rgba(226, 234, 246,' + (light ? 0.14 : 0.085) + ')');
        g.addColorStop(1, 'rgba(226, 234, 246, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(w * 0.5 + off, y, w * 0.85, h * 0.11, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (kind === 'stars') {
      ctx.save();
      for (let i = 0; i < count * 1.6; i++) {
        const x = h01(i * 3.7) * w;
        const y = h01(i * 8.3) * h * 0.78;
        const tw = 0.45 + 0.55 * Math.sin(t * (0.8 + h01(i) * 1.6) + i * 2.1);
        const r = 0.55 + h01(i * 5.1) * 1.4;
        ctx.fillStyle = 'rgba(235, 242, 255,' + (0.18 + Math.abs(tw) * 0.62) + ')';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      /* occasional shooting star */
      const sh = mod(t, 11);
      if (sh < 0.9) {
        const p = sh / 0.9;
        const sx = w * 0.2 + p * w * 0.5, sy = h * 0.12 + p * h * 0.22;
        const grad = ctx.createLinearGradient(sx, sy, sx - w * 0.09, sy - h * 0.04);
        grad.addColorStop(0, 'rgba(255,255,255,' + (0.85 * (1 - p)) + ')');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - w * 0.09, sy - h * 0.04); ctx.stroke();
      }
      ctx.restore();
      return;
    }
    if (kind === 'aurora') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const cols = ['92, 242, 196', '106, 141, 255', '192, 132, 252', '80, 220, 255'];
      for (let k = 0; k < 4; k++) {
        const topY = h * (0.08 + k * 0.055);
        const g = ctx.createLinearGradient(0, topY, 0, h * 0.62);
        g.addColorStop(0, 'rgba(' + cols[k] + ', 0)');
        g.addColorStop(0.35, 'rgba(' + cols[k] + ', 0.15)');
        g.addColorStop(1, 'rgba(' + cols[k] + ', 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, topY);
        for (let x = 0; x <= w; x += Math.max(24, w / 28)) {
          const u = x / w;
          ctx.lineTo(x, topY + Math.sin(u * 7 + t * 0.22 + k * 1.8) * h * 0.055 + Math.sin(u * 13 - t * 0.16 + k) * h * 0.025);
        }
        for (let x = w; x >= 0; x -= Math.max(24, w / 28)) {
          const u = x / w;
          ctx.lineTo(x, h * (0.36 + k * 0.04) + Math.sin(u * 5.2 - t * 0.19 + k * 2.2) * h * 0.07);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (kind === 'fireflies' || kind === 'dust' || kind === 'embers') {
      ctx.save();
      const isFire = kind === 'fireflies';
      const isEmber = kind === 'embers';
      for (let i = 0; i < count; i++) {
        let x, y, r, col;
        if (isEmber) {
          const speed = 28 + h01(i * 3.3) * 70;
          x = h01(i * 2.9) * w + Math.sin(t * 0.8 + i) * w * 0.03;
          y = h - mod(h01(i * 6.1) * h + t * speed, h + 30);
          r = 1 + h01(i * 8.8) * 2.4;
          col = '255,' + Math.round(130 + h01(i * 4.7) * 90) + ',60';
        } else if (isFire) {
          x = h01(i * 2.1) * w + Math.sin(t * 0.42 + i * 1.9) * w * 0.09;
          y = h * (0.25 + h01(i * 6.4) * 0.65) + Math.cos(t * 0.37 + i * 1.2) * h * 0.07;
          r = 1.2 + h01(i * 5.3) * 2.1;
          col = '198, 255, 126';
        } else {
          x = mod(h01(i * 2.6) * w + t * (4 + h01(i) * 8), w + 20) - 10;
          y = h01(i * 7.2) * h + Math.sin(t * 0.3 + i) * 20;
          r = 0.7 + h01(i * 4.4) * 1.6;
          col = '255, 220, 160';
        }
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * (isFire ? 1.8 : 1.1) + i * 2.7));
        ctx.fillStyle = 'rgba(' + col + ',' + (pulse * (isFire ? 0.85 : 0.5)) + ')';
        if (isFire || isEmber) { ctx.shadowColor = 'rgba(' + col + ',0.9)'; ctx.shadowBlur = isEmber ? 9 : 14; }
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (kind === 'sakura' || kind === 'leaves') {
      const isSakura = kind === 'sakura';
      ctx.save();
      for (let i = 0; i < count; i++) {
        const speed = 26 + h01(i * 4.2) * 42;
        const y = mod(h01(i * 7.1) * (h + 40) + t * speed, h + 40) - 20;
        const x = mod(h01(i * 2.7) * w + t * 22 + Math.sin(t * 0.6 + i * 1.3) * 42, w + 40) - 20;
        const rot = t * (0.8 + h01(i * 3.1) * 1.4) + i;
        const size = (isSakura ? 3.2 : 4.2) + h01(i * 5.5) * (isSakura ? 3.4 : 3.8);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.fillStyle = isSakura
          ? 'rgba(255,' + Math.round(170 + h01(i) * 45) + ',206,' + (0.4 + h01(i * 9.2) * 0.45) + ')'
          : 'rgba(' + Math.round(200 + h01(i) * 45) + ',' + Math.round(105 + h01(i * 2) * 55) + ',44,' + (0.45 + h01(i * 9.2) * 0.4) + ')';
        ctx.beginPath();
        ctx.ellipse(0, 0, size, size * (isSakura ? 0.62 : 0.45), 0, 0, Math.PI * 2);
        ctx.fill();
        if (!isSakura) {
          ctx.strokeStyle = 'rgba(70,38,14,0.45)'; ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.moveTo(-size, 0); ctx.lineTo(size, 0); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
      return;
    }
    if (kind === 'bubbles') {
      ctx.save();
      for (let i = 0; i < count; i++) {
        const speed = 18 + h01(i * 5.8) * 50;
        const y = h - mod(h01(i * 3.9) * h + t * speed, h + 60) + 20;
        const x = h01(i * 8.4) * w + Math.sin(t * 0.7 + i * 1.4) * 26;
        const r = 3 + h01(i * 4.9) * 11;
        ctx.strokeStyle = 'rgba(190, 228, 255,' + (0.15 + h01(i * 2.2) * 0.28) + ')';
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.beginPath(); ctx.arc(x - r * 0.32, y - r * 0.32, Math.max(0.8, r * 0.2), 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      return;
    }
    if (kind === 'lightning') {
      const flash = wpFlash(t);
      if (flash > 0) {
        const seg = Math.floor(t / 7.2);
        ctx.save();
        ctx.fillStyle = 'rgba(215, 232, 255,' + (flash * 0.4) + ')';
        ctx.fillRect(0, 0, w, h);
        let bx = w * (0.2 + h01(seg * 2.3 + 5) * 0.6);
        let by = 0;
        ctx.strokeStyle = 'rgba(245, 250, 255,' + (0.55 + flash * 0.45) + ')';
        ctx.lineWidth = Math.max(1.6, Math.min(w, h) * 0.004);
        ctx.shadowColor = '#cfe4ff'; ctx.shadowBlur = 22;
        ctx.beginPath(); ctx.moveTo(bx, by);
        for (let s = 0; s < 9; s++) {
          bx += (h01(seg * 8.7 + s * 5.1) - 0.5) * w * 0.08;
          by += h * 0.075;
          ctx.lineTo(bx, by);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /* ── Wallpaper canvas painter ─────────────────────────────── */
  function wpImageCover(ctx, img, w, h, zoom) {
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;
    const scale = Math.max(w / iw, h / ih) * zoom;
    const dw = iw * scale, dh = ih * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  function drawWpBackground(ctx, w, h, t, cfg, opts) {
    ctx.clearRect(0, 0, w, h);
    const img = opts && opts.imageEl;
    if (cfg.bgType === 'image' && img) {
      const zoom = opts.snapshot ? 1.03 : 1.05 + Math.sin(t * 0.03) * 0.015;
      wpImageCover(ctx, img, w, h, zoom);
      const shade = ctx.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, 'rgba(4, 7, 14, 0.34)');
      shade.addColorStop(0.5, 'rgba(4, 7, 14, 0.2)');
      shade.addColorStop(1, 'rgba(2, 4, 9, 0.58)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
      return;
    }
    const scene = WP_SCENES[cfg.bg] || WP_SCENES.aurora;
    const g = ctx.createLinearGradient(0, 0, w * 0.35, h);
    g.addColorStop(0, scene.colors[0]);
    g.addColorStop(0.55, scene.colors[1]);
    g.addColorStop(1, scene.colors[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    /* ambient moving glows */
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const c = hexToRgb(scene.glow);
    for (let i = 0; i < 3; i++) {
      const px = w * (0.25 + i * 0.28) + Math.sin(t * 0.08 + i * 2.1) * w * 0.12;
      const py = h * (0.32 + (i % 2) * 0.3) + Math.cos(t * 0.07 + i * 1.5) * h * 0.14;
      const rad = Math.max(w, h) * (0.34 + i * 0.07);
      const rg = ctx.createRadialGradient(px, py, 0, px, py, rad);
      rg.addColorStop(0, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (0.26 - i * 0.05) + ')');
      rg.addColorStop(0.5, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.06)');
      rg.addColorStop(1, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    /* fine grain / stars in scene */
    ctx.save();
    for (let i = 0; i < 42; i++) {
      const x = h01(i * 4.3) * w, y = h01(i * 9.7) * h * 0.7;
      const a = 0.05 + 0.1 * Math.abs(Math.sin(t * 0.4 + i));
      ctx.fillStyle = 'rgba(255,255,255,' + a + ')';
      ctx.fillRect(x, y, 1.2, 1.2);
    }
    ctx.restore();
  }

  function wpAnchor(pos, w, h, cfg) {
    if (pos === 'custom' && cfg) {
      const x = Number(cfg.posX), y = Number(cfg.posY);
      if (isFinite(x) && isFinite(y)) return { x: w * clamp(x, 0, 1), y: h * clamp(y, 0, 1) };
    }
    const p = WP_POSITIONS.find((x) => x.id === pos) || WP_POSITIONS[4];
    return { x: w * p.fx, y: h * p.fy };
  }

  function roundRectPath(ctx, x, y, w, h, r) { rr(ctx, x, y, w, h, r); }

  function drawWpPlate(ctx, x, y, w, h, cfg, radius) {
    const op = cfg.plateOpacity;
    if (op <= 0.005) return;
    const a = clamp(0.14 + op * 0.62, 0, 0.82);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = Math.min(w, h) * 0.12;
    ctx.shadowOffsetY = Math.min(w, h) * 0.03;
    const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
    g.addColorStop(0, 'rgba(255,255,255,' + (a * 0.16) + ')');
    g.addColorStop(0.4, 'rgba(12,15,24,' + (a * 0.86) + ')');
    g.addColorStop(1, 'rgba(6,8,14,' + a + ')');
    ctx.fillStyle = g;
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.004);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.08 + op * 0.22) + ')';
    roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(2, radius - 0.5));
    ctx.stroke();
    ctx.restore();
  }

  function drawWpFlipCard(ctx, x, y, w, h, ch, cfg, digitColor, accent) {
    const rad = Math.max(4, h * 0.11);
    const top = ctx.createLinearGradient(0, y, 0, y + h);
    top.addColorStop(0, 'rgba(48, 52, 64, 0.94)');
    top.addColorStop(0.49, 'rgba(30, 33, 42, 0.96)');
    top.addColorStop(0.5, 'rgba(15, 17, 23, 0.97)');
    top.addColorStop(1, 'rgba(24, 27, 35, 0.96)');
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = h * 0.16;
    ctx.shadowOffsetY = h * 0.07;
    ctx.fillStyle = top;
    roundRectPath(ctx, x, y, w, h, rad);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.save();
    roundRectPath(ctx, x, y, w, h, rad);
    ctx.clip();
    const sheen = ctx.createLinearGradient(x, y, x + w * 0.7, y + h * 0.55);
    sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);
    const fs = h * 0.76;
    ctx.font = '700 ' + fs + 'px ' + F_UI;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = digitColor;
    ctx.fillText(ch, x + w / 2, y + h / 2 + fs * 0.045);
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(x, y + h / 2 - Math.max(0.7, h * 0.012), w, Math.max(1.4, h * 0.024));
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x, y + h / 2 + Math.max(1, h * 0.018), w, Math.max(0.8, h * 0.008));
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = Math.max(1, h * 0.012);
    roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, rad);
    ctx.stroke();
    /* tiny hinge pins */
    const pinR = Math.max(1, h * 0.022);
    ctx.fillStyle = accent;
    for (const sx of [x + w * 0.12, x + w * 0.88]) {
      ctx.beginPath(); ctx.arc(sx, y + h / 2, pinR, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function wpTimeParts(now, use24) {
    const h24 = now.getHours(), m = now.getMinutes(), s = now.getSeconds();
    const h = use24 ? h24 : (h24 % 12 || 12);
    return { hh: pad2(h), mm: pad2(m), ss: pad2(s), ampm: h24 >= 12 ? 'PM' : 'AM', h24: h24, m: m, s: s };
  }

  function drawWpDateText(ctx, text, cx, y, w, cfg, color) {
    if (!cfg.showDate || !text) return;
    const fs = Math.max(10, Math.min(w * 0.022, y > 0 ? 22 : 22));
    ctx.save();
    ctx.font = '600 ' + fs + 'px ' + F_UI;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = rgba(color, 0.82);
    let t = text;
    while (fs > 8 && ctx.measureText(t).width > w * 0.84) {
      fs -= 1;
      ctx.font = '600 ' + fs + 'px ' + F_UI;
    }
    try { ctx.letterSpacing = '1.5px'; } catch (e) { /* older canvas */ }
    ctx.fillText(t, cx, y);
    ctx.restore();
  }

  function drawWpFlip(ctx, cx, cy, w, h, now, cfg, opts) {
    const tp = wpTimeParts(now, cfg.use24);
    const sizeF = clamp(cfg.size, 45, 160) / 100;
    const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const hasSec = cfg.showSeconds;
    const digitCount = hasSec ? 6 : 4;
    const colons = hasSec ? 2 : 1;
    let digitH = clamp(Math.min(h * 0.24, w * 0.155) * sizeF, 26, h * 0.58);
    const calc = (dh) => {
      const cardW = dh * 0.72;
      const colonW = dh * 0.34;
      const gap = dh * 0.055;
      const cardsW = digitCount * cardW + gap * (digitCount - 1);
      return { cardW: cardW, colonW: colonW, gap: gap, totalW: cardsW + colons * colonW };
    };
    let dims = calc(digitH);
    const maxW = Math.max(80, w * 0.88);
    if (dims.totalW > maxW) {
      digitH *= maxW / dims.totalW;
      dims = calc(digitH);
    }
    const secH = hasSec ? digitH * 0.78 : digitH;
    const totalW = dims.totalW;
    const startX = cx - totalW / 2;
    const topY = cy - digitH / 2;
    const daylight = isLightColor(cfg.clockColor);
    const platePadX = Math.max(14, totalW * 0.055);
    const platePadY = Math.max(12, digitH * 0.16);
    const plateH = digitH + platePadY * 2 + (cfg.showDate ? digitH * 0.3 : 0);
    drawWpPlate(ctx, startX - platePadX, topY - platePadY, totalW + platePadX * 2, plateH, cfg, Math.max(14, digitH * 0.24));

    const glyphs = [tp.hh.charAt(0), tp.hh.charAt(1), tp.mm.charAt(0), tp.mm.charAt(1)];
    if (hasSec) glyphs.push(tp.ss.charAt(0), tp.ss.charAt(1));
    let x = startX;
    const cardTop = (idx) => topY + (idx >= 4 ? digitH - secH : 0);
    for (let i = 0; i < glyphs.length; i++) {
      if (i === 2 || i === 4) {
        /* colon */
        const colCx = x + dims.colonW / 2;
        const colCy = cardTop(i) + (i >= 4 ? secH : digitH) / 2;
        const rr2 = Math.max(2, (i >= 4 ? secH : digitH) * 0.055);
        ctx.fillStyle = rgba(cfg.accent, 0.95);
        ctx.beginPath(); ctx.arc(colCx, colCy - (i >= 4 ? secH : digitH) * 0.17, rr2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(colCx, colCy + (i >= 4 ? secH : digitH) * 0.17, rr2, 0, Math.PI * 2); ctx.fill();
        x += dims.colonW;
      }
      const isSec = i >= 4;
      const cw = dims.cardW * (isSec ? 0.84 : 1);
      const ch = isSec ? secH : digitH;
      const cxCard = x + (dims.cardW - cw) / 2;
      drawWpFlipCard(ctx, cxCard, cardTop(i), cw, ch, glyphs[i], cfg, isSec ? rgba(cfg.clockColor, 0.82) : cfg.clockColor, cfg.accent);
      x += dims.cardW + dims.gap;
    }
    if (!cfg.use24) {
      ctx.save();
      ctx.font = '700 ' + Math.max(10, digitH * 0.17) + 'px ' + F_UI;
      ctx.fillStyle = rgba(cfg.accent, 0.95);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6;
      ctx.fillText(tp.ampm, startX + totalW + 7, topY + digitH * 0.04);
      ctx.restore();
    }
    if (cfg.showDate) {
      drawWpDateText(ctx, dateStr, cx, topY + digitH + platePadY + digitH * 0.12, totalW, cfg, cfg.clockColor);
    }
  }

  function drawWpDigital(ctx, cx, cy, w, h, now, cfg) {
    const tp = wpTimeParts(now, cfg.use24);
    const sizeF = clamp(cfg.size, 45, 160) / 100;
    const main = tp.hh + ':' + tp.mm;
    const secStr = cfg.showSeconds ? ':' + tp.ss : '';
    let fs = clamp(Math.min(h * 0.27, w * 0.2) * sizeF, 30, h * 0.6);
    const maxW = Math.max(80, w * 0.86);
    const measure = (f) => {
      ctx.font = '600 ' + f + 'px ' + F_UI;
      const mw = ctx.measureText(main).width;
      ctx.font = '600 ' + (f * 0.56) + 'px ' + F_UI;
      const sw = secStr ? ctx.measureText(secStr).width : 0;
      return { mw: mw, sw: sw, total: mw + sw + (secStr ? f * 0.06 : 0) };
    };
    let m = measure(fs);
    if (m.total > maxW) { fs *= maxW / m.total; m = measure(fs); }
    const totalW = m.total;
    const topY = cy - fs * 0.52;
    const bottomY = cy + fs * 0.5;
    const platePadX = Math.max(16, totalW * 0.06);
    const plateTop = topY - fs * 0.14;
    const plateH = fs * 1.24 + (cfg.showDate ? fs * 0.42 : 0);
    drawWpPlate(ctx, cx - totalW / 2 - platePadX, plateTop, totalW + platePadX * 2, plateH, cfg, Math.max(14, fs * 0.28));

    const daylight = isLightColor(cfg.clockColor);
    const startX = cx - totalW / 2;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.shadowColor = rgba(cfg.accent, 0.45);
    ctx.shadowBlur = Math.max(10, fs * 0.22);
    ctx.fillStyle = cfg.clockColor;
    ctx.font = '600 ' + fs + 'px ' + F_UI;
    ctx.fillText(main, startX, cy + fs * 0.02);
    if (secStr) {
      ctx.shadowColor = rgba(cfg.accent, 0.6);
      ctx.shadowBlur = Math.max(8, fs * 0.16);
      ctx.fillStyle = rgba(cfg.accent, 0.95);
      ctx.font = '600 ' + (fs * 0.56) + 'px ' + F_UI;
      ctx.fillText(secStr, startX + m.mw + fs * 0.06, cy + fs * 0.12);
    }
    ctx.restore();
    let badgeX = startX + totalW + 6;
    if (!cfg.use24) {
      ctx.save();
      ctx.font = '700 ' + Math.max(10, fs * 0.17) + 'px ' + F_UI;
      ctx.fillStyle = rgba(cfg.accent, 0.95);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6;
      ctx.fillText(tp.ampm, badgeX, topY);
      ctx.restore();
    }
    if (cfg.showDate) {
      const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      drawWpDateText(ctx, dateStr, cx, bottomY + fs * 0.24, totalW, cfg, cfg.clockColor);
    }
  }

  function drawWpAnalog(ctx, cx, cy, w, h, now, cfg) {
    const sizeF = clamp(cfg.size, 45, 160) / 100;
    const R = clamp(Math.min(w, h) * 0.235 * sizeF, 42, Math.min(w, h) * 0.42);
    const platePad = Math.max(10, R * 0.16);
    const plateTop = cy - R - platePad;
    const plateH = R * 2 + platePad * 2 + (cfg.showDate ? R * 0.44 : 0);
    drawWpPlate(ctx, cx - R - platePad, plateTop, R * 2 + platePad * 2, plateH, cfg, R + platePad * 0.85);
    const ms = reducedMotion() ? 0 : now.getMilliseconds();
    const sec = now.getSeconds() + ms / 1000;
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;

    /* outer ring */
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = R * 0.18; ctx.shadowOffsetY = R * 0.06;
    const rim = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    rim.addColorStop(0, 'rgba(255,255,255,0.42)');
    rim.addColorStop(0.5, 'rgba(255,255,255,0.08)');
    rim.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    const Ri = R * 0.93;
    const face = ctx.createRadialGradient(cx - Ri * 0.3, cy - Ri * 0.35, Ri * 0.1, cx, cy, Ri);
    face.addColorStop(0, 'rgba(44, 49, 62, 0.72)');
    face.addColorStop(1, 'rgba(9, 11, 17, 0.76)');
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(cx, cy, Ri, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, Ri - 0.5, 0, Math.PI * 2); ctx.stroke();

    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      const a = (i * 6 - 90) * Math.PI / 180;
      const r1 = Ri - (major ? Math.max(12, Ri * 0.14) : Math.max(5, Ri * 0.065));
      const r2 = Ri - Math.max(4, Ri * 0.04);
      ctx.globalAlpha = major ? 0.85 : 0.28;
      ctx.strokeStyle = cfg.clockColor;
      ctx.lineWidth = major ? Math.max(1.8, R * 0.028) : Math.max(0.9, R * 0.011);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (R > 54) {
      ctx.fillStyle = cfg.clockColor;
      ctx.globalAlpha = 0.82;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 ' + Math.round(R * 0.17) + 'px ' + F_UI;
      for (const n of [12, 3, 6, 9]) {
        const a = (n * 30 - 90) * Math.PI / 180;
        const rr2 = Ri * 0.74;
        ctx.fillText(String(n), cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 + 1);
      }
      ctx.globalAlpha = 1;
    }
    const hand = (angleDeg, len, width, color, tail) => {
      const a = (angleDeg - 90) * Math.PI / 180;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * (tail || 0), cy - Math.sin(a) * (tail || 0));
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.4)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
    hand(hr * 30, Ri * 0.5, Math.max(4, R * 0.065), cfg.clockColor, Ri * 0.08);
    hand(min * 6, Ri * 0.73, Math.max(2.6, R * 0.042), cfg.clockColor, Ri * 0.1);
    ctx.restore();
    if (cfg.showSeconds) hand(sec * 6, Ri * 0.79, Math.max(1.3, R * 0.017), cfg.accent, Ri * 0.18);
    ctx.fillStyle = cfg.accent;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(3, R * 0.05), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.1, R * 0.018), 0, Math.PI * 2); ctx.fill();
    if (cfg.showDate) {
      const dateStr = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      drawWpDateText(ctx, dateStr, cx, cy + R + Math.max(16, R * 0.24), R * 2.4, cfg, cfg.clockColor);
    }
  }

  /* =================================================================
     LIVE WALLPAPER ENGINE v2
     - Layered cached renderer (background / effects / clock layers)
     - Media library (images, GIFs, videos) in IndexedDB + playlists
     - Rust clock optimizer, adaptive governor, battery policy
     - Desktop tools previews (Taskbar / Start / HUD / Radial wheel)
     - Honest platform fallbacks for Web / Windows / Android
     ================================================================= */

  const WP_LIBRARY_KEY = 'flipclock.wallpaper.library.v1';
  const WP_LIB_MAX = 64;
  const WP_IMG_MAX_BYTES = 30 * 1024 * 1024;
  const WP_VID_MAX_BYTES = 400 * 1024 * 1024;
  const WP_MEDIA_ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/bmp,image/gif,video/mp4,video/webm,video/quicktime,video/x-matroska,video/x-msvideo,video/x-ms-wmv,.gif,.mp4,.m4v,.mov,.webm,.mkv,.avi,.wmv';
  const WP_STARTER_WIDGETS = ['mond_clock', 'glass_pill_clock', 'nothing_weather', 'battery_ring', 'orbital_telemetry', 'media_pill', 'net_speed_ping', 'spotlight_pill', 'app_dock', 'month_calendar'];
  const WP_WHEEL_TARGETS = [
    { id: 'this-pc', label: 'This PC', icon: 'monitor' },
    { id: 'browser', label: 'Browser', icon: 'globe' },
    { id: 'task-manager', label: 'Task Manager', icon: 'cpu' },
    { id: 'drive-d', label: 'Drive D:', icon: 'grid' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];

  /* ── Path / format helpers ────────────────────────────────── */
  function wpGetPath(obj, path) {
    const parts = String(path || '').split('.');
    let cur = obj;
    for (const p of parts) {
      if (cur == null) return undefined;
      cur = cur[p];
    }
    return cur;
  }
  function wpSetPath(obj, path, val) {
    const parts = String(path || '').split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
    return obj;
  }
  function fmtWpBytes(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return Math.round(n) + ' B';
  }
  function fmtWpDur(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60), r = s % 60;
    return m + ':' + pad2(r);
  }
  function fmtWpInterval(sec) {
    sec = Math.max(10, Math.round(Number(sec) || 60));
    if (sec < 60) return sec + ' s';
    if (sec % 3600 === 0) return (sec / 3600) + ' h';
    if (sec >= 3600) return Math.floor(sec / 3600) + ' h ' + Math.floor((sec % 3600) / 60) + ' min';
    return sec % 60 === 0 ? (sec / 60) + ' min' : Math.floor(sec / 60) + ' min ' + (sec % 60) + ' s';
  }
  function fmtWpRange(fmt, v) {
    const n = Number(v);
    switch (fmt) {
      case 'pct': return Math.round(n) + '%';
      case 'pct01': return Math.round(n * 100) + '%';
      case 'mult': return n.toFixed(2) + '×';
      case 'deg': return Math.round(n) + '°';
      case 'sec': return fmtWpInterval(n);
      case 'ms': return n <= 0 ? 'Off' : n + ' ms';
      case 'int': return String(Math.round(n));
      case 'ratio': return n.toFixed(2);
      default: return String(v);
    }
  }

  /* ── Rust engine accessors (with safe JS fallbacks) ───────── */
  function wpEngine() { try { return window.SplitEngine || null; } catch (e) { return null; } }
  function wpEngineBackend() {
    const e = wpEngine();
    return e && e.backend ? e.backend : 'js-fallback';
  }
  function wpTier() {
    const e = wpEngine();
    try { return e && typeof e.getTier === 'function' ? e.getTier() : 2; } catch (err) { return 2; }
  }
  function wpTierName() {
    const e = wpEngine();
    try { return e && typeof e.getTierName === 'function' ? e.getTierName() : 'Standard'; } catch (err) { return 'Standard'; }
  }
  function wpEngineFacts() {
    const e = wpEngine();
    try { return e && typeof e.getFacts === 'function' ? e.getFacts() : null; } catch (err) { return null; }
  }
  function wpEngineProfile(o) {
    const e = wpEngine();
    try { if (e && typeof e.profile === 'function') return e.profile(o); } catch (err) { /* fall through */ }
    const req = o && o.requestedFps ? Number(o.requestedFps) : 0;
    const fps = req ? Math.min(req, 60) : 60;
    return {
      renderScalePct: 100, maxWidth: 0, maxHeight: 0, adaptiveFpsCap: fps,
      allowCrossfade: true, partialOcclusionPct: 85, hudMinRefreshMs: 1000,
      mediaEcoQos: false, effectiveFps: fps, mode: (o && o.mode) || 'auto',
    };
  }
  function wpEngineClockPlan(o) {
    const e = wpEngine();
    try { if (e && typeof e.clockPlan === 'function') return e.clockPlan(o); } catch (err) { /* fall through */ }
    const showSeconds = !!(o && o.showSeconds);
    return {
      clockRefreshMs: showSeconds ? 1000 : 60000,
      effectFps: o && o.requestedFps ? o.requestedFps : 24,
      effectDensityPct: 75,
      cacheClockLayer: true,
      pauseWhenHidden: true,
      reduceEffects: true,
      mode: (o && o.mode) || 'auto',
    };
  }
  function wpStepPlaylist(cur, count, dir) {
    const e = wpEngine();
    try { if (e && typeof e.stepPlaylist === 'function') return e.stepPlaylist(cur, count, dir); } catch (err) { /* fall through */ }
    if (!count) return 0;
    const c = ((cur % count) + count) % count;
    return dir >= 0 ? (c + 1) % count : (c + count - 1) % count;
  }

  /* ── Wallpaper UI / state ─────────────────────────────────── */
  let wpView = null, wpPreview = null, wpCanvas = null;
  let wpControlsEl = null, wpPresetsEl = null, wpNativeRow = null, wpHostChip = null;
  let wpCfg = null;
  let wpPresets = [];
  let wpActivePresetId = null;
  let wallpaperInitialized = false;
  let wpLoopWired = false;
  let wpUiTimer = 0;
  let wpSaveTimer = 0;
  let wpOverlay = null, wpOverlayCanvas = null, wpOverlayOpen = false;
  let wpDesktopPref = { liveWindow: false };
  let wpApplyBusy = false;
  let wpSnapshotBusy = false;
  let wpTab = 'wallpaper';
  let wpPaused = false;
  let wpSmartPaused = false;
  let wpSmartPauseApp = '';
  let wpDirty = true;
  let wpSinglePaintQueued = false;
  let wpPreviewVisible = true;
  let wpLastPaintAt = 0;
  let wpFramesPainted = 0;
  let wpFpsMark = 0;
  let wpMeasuredFps = 0;
  let wpLastPaintW = 0, wpLastPaintH = 0;
  let wpAppliedMode = '';
  let wpLibrary = [];
  let wpThumbs = new Map();
  let wpActiveMedia = { id: '', kind: '', item: null, el: null, url: '', ready: false, loading: false, error: '', token: 0 };
  let wpCrossfadePending = false;
  let wpAutoMuteFlags = { fullscreen: false, other: false };
  let wpBattery = null;
  let wpBatteryKnown = false;
  let wpStartMenuOpen = false;
  let wpToolsHostMsg = '';
  let wpToolsSyncTimer = 0;
  let wpHotkeysBound = false;
  let wpRotationNextAt = 0;
  let wpLastAutoKey = '';
  let wpSmartPauseBusy = false;
  let wpDesktopFactsLoaded = false;
  let wpLastConfigSig = '';

  /* Governor: automatic quality step-down when frames run over budget. */
  const wpGovernor = { level: 0, overloadMs: 0, calmMs: 0, costEma: 8, targetFps: 60 };
  let wpRuntimeCache = null;
  let wpPlanCache = { key: '', plan: null };

  const wpRenderer = createLiveRenderer();

  function wpConserving() {
    return Boolean(wpCfg && wpCfg.batterySaver && wpBatteryKnown && wpBattery && !wpBattery.charging && wpBattery.level <= 0.25);
  }

  function wpGetPlan(tier) {
    if (!wpCfg) return null;
    const key = [wpCfg.clockOptimizer, wpCfg.showSeconds ? 1 : 0, wpCfg.effect !== 'none' ? 1 : 0, Number(wpCfg.fpsCap) || 0, tier].join('|');
    if (wpPlanCache.key !== key || !wpPlanCache.plan) {
      wpPlanCache = {
        key: key,
        plan: wpEngineClockPlan({
          mode: wpCfg.clockOptimizer, tier: tier,
          showSeconds: !!wpCfg.showSeconds, hasEffects: wpCfg.effect !== 'none',
          requestedFps: Number(wpCfg.fpsCap) || 0,
        }),
      };
    }
    return wpPlanCache.plan;
  }

  function wpComputeRuntime(physW, physH) {
    if (!wpCfg) return null;
    const tier = wpTier();
    const conserving = wpConserving();
    const opts = {
      mode: wpCfg.adaptive.mode,
      custom: wpCfg.adaptive.custom,
      governorLevel: wpGovernor.level,
      requestedFps: Number(wpCfg.fpsCap) || 0,
      conserving: conserving,
      tier: tier,
    };
    if (physW && physH) { opts.width = Math.max(2, Math.round(physW)); opts.height = Math.max(2, Math.round(physH)); }
    const profile = wpEngineProfile(opts);
    const plan = wpGetPlan(tier);
    wpRuntimeCache = {
      profile: profile, plan: plan, tier: tier, tierName: wpTierName(),
      conserving: conserving, governorLevel: wpGovernor.level, backend: wpEngineBackend(),
      at: Date.now(),
    };
    return wpRuntimeCache;
  }

  function wpCurrentRuntime() {
    if (!wpRuntimeCache || Date.now() - wpRuntimeCache.at > 900) wpComputeRuntime(0, 0);
    if (wpCfg) wpRuntimeCache.plan = wpGetPlan(wpTier());
    return wpRuntimeCache;
  }

  /* ── Library metadata (localStorage) + media blobs (IndexedDB) ── */
  function wpLoadLibrary() {
    const raw = LS.get(WP_LIBRARY_KEY, []);
    const arr = Array.isArray(raw) ? raw : [];
    wpLibrary = arr.filter((x) => x && typeof x === 'object' && x.id).slice(0, WP_LIB_MAX).map((x) => ({
      id: String(x.id),
      name: String(x.name || 'Wallpaper').slice(0, 80),
      kind: ['image', 'gif', 'video'].indexOf(x.kind) >= 0 ? x.kind : 'image',
      type: String(x.type || ''),
      size: Math.max(0, Number(x.size) || 0),
      width: Math.max(0, Number(x.width) || 0),
      height: Math.max(0, Number(x.height) || 0),
      duration: Math.max(0, Number(x.duration) || 0),
      createdAt: Number(x.createdAt) || Date.now(),
      favorite: !!x.favorite,
      pinned: !!x.pinned,
    }));
  }
  function wpSaveLibrary() {
    LS.set(WP_LIBRARY_KEY, wpLibrary);
  }
  function wpMediaKindOf(file) {
    const type = String((file && file.type) || '').toLowerCase();
    const name = String((file && file.name) || '').toLowerCase();
    if (type === 'image/gif' || /\.gif$/.test(name)) return 'gif';
    if (type.indexOf('video/') === 0 || /\.(mp4|m4v|mov|webm|mkv|avi|wmv)$/.test(name)) return 'video';
    if (type.indexOf('image/') === 0 || /\.(png|jpe?g|webp|avif|bmp)$/.test(name)) return 'image';
    return '';
  }
  async function wpMediaPut(id, blob) {
    try { await wpIdbOp('readwrite', (s) => s.put(blob, 'media:' + id)); return true; }
    catch (e) { return false; }
  }
  async function wpMediaGet(id) {
    try {
      const val = await wpIdbOp('readonly', (s) => s.get('media:' + id));
      return val || null;
    } catch (e) { return null; }
  }
  async function wpMediaDelete(id) {
    try { await wpIdbOp('readwrite', (s) => { s.delete('media:' + id); s.delete('thumb:' + id); }); } catch (e) { /* ignore */ }
  }
  async function wpThumbPut(id, dataUrl) {
    if (!dataUrl) return;
    try { await wpIdbOp('readwrite', (s) => s.put(dataUrl, 'thumb:' + id)); } catch (e) { /* ignore */ }
  }
  async function wpThumbGet(id) {
    if (wpThumbs.has(id)) return wpThumbs.get(id);
    try {
      const val = await wpIdbOp('readonly', (s) => s.get('thumb:' + id));
      if (typeof val === 'string' && val) { wpThumbs.set(id, val); return val; }
    } catch (e) { /* ignore */ }
    return null;
  }

  function wpFitThumb(img, tw, th) {
    try {
      const c = document.createElement('canvas');
      c.width = tw; c.height = th;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      ctx.fillStyle = '#05070d';
      ctx.fillRect(0, 0, tw, th);
      wpImageCover(ctx, img, tw, th, 1);
      return c.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }

  function wpReadFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read the file'));
        reader.readAsDataURL(file);
      } catch (e) { reject(e); }
    });
  }

  function wpVideoProbe(url) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      const done = (fn, arg) => { if (settled) return; settled = true; try { v.removeAttribute('src'); v.load(); } catch (e) { /* ignore */ } fn(arg); };
      const timer = setTimeout(() => done(reject, new Error('Timed out reading video metadata')), 6000);
      v.onerror = () => { clearTimeout(timer); done(reject, new Error('This video codec is not supported by the platform decoder')); };
      v.onloadeddata = () => {
        const w = v.videoWidth || 0, h = v.videoHeight || 0, dur = isFinite(v.duration) ? v.duration : 0;
        const finish = () => {
          const c = document.createElement('canvas');
          c.width = 320; c.height = 180;
          let thumb = '';
          try {
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, 320, 180);
            wpImageCover(ctx, v, 320, 180, 1);
            thumb = c.toDataURL('image/jpeg', 0.72);
          } catch (e) { thumb = ''; }
          clearTimeout(timer);
          done(resolve, { width: w, height: h, duration: dur, thumb: thumb });
        };
        try {
          const seekTo = Math.min(Math.max(0.05, dur ? dur * 0.08 : 0.05), dur || 0.05);
          if (w && h && Math.abs(v.currentTime - seekTo) > 0.01) {
            v.onseeked = finish;
            v.currentTime = seekTo;
            setTimeout(() => { if (!settled) finish(); }, 1200);
          } else finish();
        } catch (e) { finish(); }
      };
      v.src = url;
    });
  }

  async function handleWpLibraryUpload(file) {
    if (!file) return;
    const kind = wpMediaKindOf(file);
    if (!kind) { setWpMessage('Unsupported file. Add PNG, JPEG, WebP, GIF, MP4, WebM, MOV, MKV, AVI or WMV.', 'is-bad'); return; }
    if (wpLibrary.length >= WP_LIB_MAX) { setWpMessage('Library is full (' + WP_LIB_MAX + ' items). Remove a wallpaper before adding another.', 'is-warn'); return; }
    const maxBytes = kind === 'video' ? WP_VID_MAX_BYTES : WP_IMG_MAX_BYTES;
    if (file.size > maxBytes) {
      setWpMessage((kind === 'video' ? 'Videos' : 'Images') + ' must be smaller than ' + fmtWpBytes(maxBytes) + ' (this file is ' + fmtWpBytes(file.size) + ').', 'is-bad');
      return;
    }
    setWpMessage('Importing ' + (file.name || 'media') + '…', '');
    const id = uid('m');
    let thumb = '', width = 0, height = 0, duration = 0;
    let blob = file;
    try {
      if (kind === 'video') {
        const url = URL.createObjectURL(file);
        let info = null;
        try { info = await wpVideoProbe(url); }
        finally { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }
        width = info.width; height = info.height; duration = info.duration; thumb = info.thumb;
      } else {
        const dataUrl = await wpReadFileDataUrl(file);
        const img = await loadImageElement(dataUrl);
        width = img.naturalWidth || img.width || 0;
        height = img.naturalHeight || img.height || 0;
        thumb = wpFitThumb(img, 320, 180);
      }
    } catch (err) {
      setWpMessage('Could not import ' + (file.name || 'media') + ': ' + ((err && err.message) || err), 'is-bad');
      return;
    }
    const stored = await wpMediaPut(id, blob);
    if (!stored) { setWpMessage('Media storage is unavailable in this browser session.', 'is-bad'); return; }
    await wpThumbPut(id, thumb);
    if (thumb) wpThumbs.set(id, thumb);
    const item = {
      id: id, name: (file.name || 'Wallpaper').slice(0, 80), kind: kind, type: file.type || '',
      size: file.size || 0, width: width, height: height, duration: duration,
      createdAt: Date.now(), favorite: false, pinned: false,
    };
    wpLibrary.push(item);
    wpSaveLibrary();
    await setActiveMedia(id);
    rerenderWpControlsStable();
    renderWpPresets();
    setWpMessage('Added "' + item.name + '" to the library and set it as active.', 'is-ok');
    toast('Wallpaper added: ' + item.name);
  }

  async function optimizeWpLibraryItem(id) {
    const item = wpLibrary.find((x) => x.id === id);
    if (!item) return;
    if (item.kind === 'gif') {
      setWpMessage('Animated GIF optimization is not available offline — the original animation is kept.', 'is-warn');
      return;
    }
    if (item.kind === 'image') {
      setWpMessage('Optimizing "' + item.name + '"…', '');
      try {
        const blob = await wpMediaGet(id);
        if (!blob) throw new Error('Stored media is missing');
        const url = URL.createObjectURL(blob);
        let img;
        try { img = await loadImageElement(url); } finally { /* revoke after draw */ }
        const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
        const maxDim = 1920;
        const sc = Math.min(1, maxDim / Math.max(iw, ih));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(iw * sc));
        c.height = Math.max(1, Math.round(ih * sc));
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        const outBlob = await new Promise((resolve) => {
          c.toBlob((b) => resolve(b), 'image/webp', 0.84);
        });
        if (!outBlob) throw new Error('Canvas encoder unavailable');
        if (outBlob.size >= blob.size * 0.96) {
          setWpMessage('"' + item.name + '" is already optimized — no smaller copy was needed.', 'is-ok');
          return;
        }
        if (wpLibrary.length >= WP_LIB_MAX) { setWpMessage('Library is full — remove an item before saving an optimized copy.', 'is-warn'); return; }
        const nid = uid('m');
        const okStore = await wpMediaPut(nid, outBlob);
        if (!okStore) throw new Error('Could not store optimized copy');
        const thumb = wpFitThumb(c, 320, 180);
        await wpThumbPut(nid, thumb);
        wpThumbs.set(nid, thumb);
        wpLibrary.push({
          id: nid, name: (item.name.replace(/\.[^.]+$/, '') + ' (optimized)').slice(0, 80), kind: 'image', type: 'image/webp',
          size: outBlob.size, width: c.width, height: c.height, duration: 0, createdAt: Date.now(), favorite: false, pinned: false,
        });
        wpSaveLibrary();
        rerenderWpControlsStable();
        setWpMessage('Optimized copy added: ' + fmtWpBytes(blob.size) + ' → ' + fmtWpBytes(outBlob.size) + ' (original kept).', 'is-ok');
      } catch (err) {
        setWpMessage('Optimization failed: ' + ((err && err.message) || err), 'is-bad');
      }
      return;
    }
    /* video */
    if (item.kind === 'video') {
      if (wpActiveMedia.id === id && !(wpPaused || wpSmartPaused)) {
        setWpMessage('Pause wallpaper playback before running the offline optimizer.', 'is-warn');
        return;
      }
      if (!window.splitDesktop || typeof window.splitDesktop.optimizeVideo !== 'function') {
        setWpMessage('Video transcoding needs the Windows Media Foundation host (desktop app). It is not available in this build — the original video is kept.', 'is-warn');
        return;
      }
      try {
        const blob = await wpMediaGet(id);
        if (!blob) throw new Error('Stored media is missing');
        if (blob.size > 60 * 1024 * 1024) {
          setWpMessage('This video is larger than 60 MB — too large to hand to the optimizer over the bridge.', 'is-warn');
          return;
        }
        setWpMessage('Optimizing video with the Windows Media Foundation host…', '');
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || '').split(',').pop());
          r.onerror = () => reject(new Error('read failed'));
          r.readAsDataURL(blob);
        });
        const res = await window.splitDesktop.optimizeVideo({ name: item.name, type: item.type, dataBase64: b64 });
        if (!res || res.ok === false || !res.dataBase64) {
          setWpMessage((res && res.message) || 'The host could not optimize this video.', 'is-warn');
          return;
        }
        const bin = atob(res.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const outBlob = new Blob([bytes], { type: res.mime || 'video/mp4' });
        if (wpLibrary.length >= WP_LIB_MAX) { setWpMessage('Library is full — remove an item before saving an optimized copy.', 'is-warn'); return; }
        const nid = uid('m');
        if (!(await wpMediaPut(nid, outBlob))) throw new Error('Could not store optimized video');
        let thumb = null, width = item.width, height = item.height, duration = item.duration;
        try {
          const u = URL.createObjectURL(outBlob);
          const info = await wpVideoProbe(u);
          try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ }
          thumb = info.thumb; width = info.width; height = info.height; duration = info.duration;
        } catch (e) { /* keep metadata */ }
        if (thumb) { await wpThumbPut(nid, thumb); wpThumbs.set(nid, thumb); }
        wpLibrary.push({
          id: nid, name: (item.name.replace(/\.[^.]+$/, '') + ' (optimized)').slice(0, 80), kind: 'video', type: res.mime || 'video/mp4',
          size: outBlob.size, width: width, height: height, duration: duration, createdAt: Date.now(), favorite: false, pinned: false,
        });
        wpSaveLibrary();
        rerenderWpControlsStable();
        setWpMessage('Optimized copy added: ' + fmtWpBytes(blob.size) + ' → ' + fmtWpBytes(outBlob.size) + ' (original kept).', 'is-ok');
      } catch (err) {
        setWpMessage('Video optimization failed: ' + ((err && err.message) || err), 'is-bad');
      }
    }
  }

  function wpUnloadMedia() {
    const prev = wpActiveMedia;
    wpActiveMedia = { id: '', kind: '', item: null, el: null, url: '', ready: false, loading: false, error: '', token: (prev.token || 0) + 1 };
    if (prev.el) {
      try {
        if (prev.kind === 'video') { prev.el.pause(); prev.el.removeAttribute('src'); try { prev.el.load(); } catch (e) { /* ignore */ } }
        else prev.el.onload = null;
      } catch (e) { /* ignore */ }
    }
    if (prev.url) { try { URL.revokeObjectURL(prev.url); } catch (e) { /* ignore */ } }
  }

  async function loadActiveMedia() {
    if (!wpCfg) return;
    const id = wpCfg.activeMediaId;
    const item = id ? wpLibrary.find((x) => x.id === id) : null;
    if (!item) {
      if (wpCfg.bgType === 'media') {
        wpCfg.bgType = 'scene';
        wpCfg.activeMediaId = '';
        if (wallpaperInitialized) { setWpMessage('The selected media is no longer in the library — scene background restored.', 'is-warn'); saveWpSoon(); }
      }
      wpUnloadMedia();
      wpDirty = true;
      return;
    }
    const token = (wpActiveMedia.token || 0) + 1;
    wpUnloadMedia();
    wpActiveMedia = { id: id, kind: item.kind, item: item, el: null, url: '', ready: false, loading: true, error: '', token: token };
    wpDirty = true;
    triggerWpSinglePaint();
    try {
      const blob = await wpMediaGet(id);
      if (wpActiveMedia.token !== token) return;
      if (!blob) throw new Error('Stored media is missing from IndexedDB');
      const url = URL.createObjectURL(blob);
      const cur = wpActiveMedia;
      cur.url = url;
      if (item.kind === 'video') {
        const v = document.createElement('video');
        v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
        v.setAttribute('playsinline', ''); v.disablePictureInPicture = true;
        v.src = url;
        await new Promise((resolve, reject) => {
          let ok = false;
          const t = setTimeout(() => { if (!ok) reject(new Error('Video decode timed out')); }, 7000);
          v.onloadeddata = () => { ok = true; clearTimeout(t); resolve(); };
          v.onerror = () => { ok = true; clearTimeout(t); reject(new Error('This video codec is not supported by the platform decoder')); };
        });
        if (wpActiveMedia.token !== token) return;
        cur.el = v;
        cur.ready = true; cur.loading = false;
        syncWpMediaPlayback();
        applyWpAudioState();
        wpCrossfadePending = true;
        wpDirty = true;
      } else {
        const img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('Image could not be decoded'));
          im.src = url;
        });
        if (wpActiveMedia.token !== token) return;
        cur.el = img;
        cur.ready = true; cur.loading = false;
        wpCrossfadePending = true;
        wpDirty = true;
      }
      ensureWallpaperLoop();
    } catch (err) {
      if (wpActiveMedia.token !== token) return;
      wpActiveMedia.loading = false;
      wpActiveMedia.error = (err && err.message) || 'Media could not be loaded';
      wpActiveMedia.ready = false;
      setWpMessage('Media could not be loaded: ' + wpActiveMedia.error + ' — scene background shown.', 'is-bad');
      wpDirty = true;
      triggerWpSinglePaint();
    }
  }

  function syncWpMediaPlayback() {
    const v = wpActiveMedia.el;
    if (!v || wpActiveMedia.kind !== 'video') return;
    try { v.playbackRate = clamp(Number(wpCfg && wpCfg.speed) || 1, 0.1, 4); } catch (e) { /* ignore */ }
    const shouldPlay = wpCfg && wpCfg.bgType === 'media' && !wpPaused && !wpSmartPaused && !document.hidden;
    try {
      if (shouldPlay) {
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => { /* autoplay blocked — stays on first frame */ });
      } else if (!v.paused) v.pause();
    } catch (e) { /* ignore */ }
  }

  function applyWpAudioState() {
    const v = wpActiveMedia.el;
    if (!v || wpActiveMedia.kind !== 'video' || !wpCfg) { updateWpStageButtons(); return; }
    const effectiveMuted = !!(wpCfg.audio.muted || wpAutoMuteFlags.fullscreen || wpAutoMuteFlags.other);
    try {
      v.volume = clamp(Number(wpCfg.audio.volume) || 0, 0, 1);
      v.muted = effectiveMuted;
    } catch (e) { /* ignore */ }
    updateWpStageButtons();
  }

  function wpRefreshAutoMute() {
    if (!wpCfg) return;
    const nextFull = wpOverlayOpen && !!wpCfg.audio.autoMuteFullscreen;
    let nextOther = false;
    if (wpCfg.audio.autoMuteOther) {
      try {
        const els = qsa('audio, video', document);
        nextOther = els.some((m) => m !== wpActiveMedia.el && !m.paused && !m.ended && !m.muted && m.volume > 0);
      } catch (e) { nextOther = false; }
    }
    if (nextFull !== wpAutoMuteFlags.fullscreen || nextOther !== wpAutoMuteFlags.other) {
      wpAutoMuteFlags = { fullscreen: nextFull, other: nextOther };
      applyWpAudioState();
    }
  }

  async function setActiveMedia(id, opts) {
    opts = opts || {};
    if (!wpCfg) return false;
    const item = wpLibrary.find((x) => x.id === id);
    if (!item) return false;
    const prevId = wpCfg.activeMediaId;
    wpCfg.activeMediaId = item.id;
    wpCfg.bgType = 'media';
    if (prevId && prevId !== item.id && !opts.noCrossfade) wpCrossfadePending = true;
    renderWpPresets();
    if (wallpaperInitialized) {
      await loadActiveMedia();
      saveWpSoon();
      updateWpStatChips();
    }
    return true;
  }

  function wpClearActiveMedia() {
    if (!wpCfg) return;
    wpCfg.bgType = 'scene';
    wpCfg.activeMediaId = '';
    wpUnloadMedia();
    wpDirty = true;
    saveWpSoon();
    triggerWpSinglePaint();
  }

  /* ── Library actions ──────────────────────────────────────── */
  async function deleteWpLibraryItem(id) {
    const idx = wpLibrary.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const item = wpLibrary[idx];
    wpLibrary.splice(idx, 1);
    wpSaveLibrary();
    wpThumbs.delete(id);
    await wpMediaDelete(id);
    if (wpCfg && wpCfg.activeMediaId === id) {
      wpCfg.activeMediaId = '';
      if (wpCfg.bgType === 'media') wpCfg.bgType = 'scene';
      wpUnloadMedia();
      wpDirty = true;
      saveWpSoon();
    }
    if (wpCfg && wpCfg.rotation.playlistId) {
      const pl = wpCfg.playlists.find((p) => p.id === wpCfg.rotation.playlistId);
      if (pl && !wpPlaylistItems(pl).length) { wpCfg.rotation.running = false; }
    }
    rerenderWpControlsStable();
    renderWpPresets();
    setWpMessage('Removed "' + item.name + '" from the library.', '');
  }
  function toggleWpLibraryFlag(id, key) {
    const item = wpLibrary.find((x) => x.id === id);
    if (!item) return;
    item[key] = !item[key];
    wpSaveLibrary();
    rerenderWpControlsStable();
  }
  function wpLibraryFiltered(filter) {
    const f = filter || 'all';
    return wpLibrary.filter((it) => f === 'all' ? true : f === 'favorites' ? it.favorite : it.pinned);
  }

  /* ── Playlists & rotation ─────────────────────────────────── */
  function wpPlaylistItems(pl) {
    if (!pl) return [];
    return wpLibraryFiltered(pl.filter || 'all');
  }
  function addWpPlaylist() {
    if (!wpCfg) return;
    const nameEl = document.getElementById('wp-pl-name');
    const filterEl = document.getElementById('wp-pl-filter');
    const intEl = document.getElementById('wp-pl-interval');
    const name = (nameEl && nameEl.value.trim()) || ('Playlist ' + (wpCfg.playlists.length + 1));
    const filter = filterEl && ['all', 'favorites', 'pinned'].indexOf(filterEl.value) >= 0 ? filterEl.value : 'all';
    const intervalSec = clamp(Math.round(Number(intEl && intEl.value) || 60), 10, 86400);
    if (wpCfg.playlists.length >= 32) { setWpMessage('Playlist limit reached (32).', 'is-warn'); return; }
    const pl = { id: uid('pl'), name: name.slice(0, 36), filter: filter, intervalSec: intervalSec };
    wpCfg.playlists.push(pl);
    if (nameEl) nameEl.value = '';
    saveWpSoon();
    rerenderWpControlsStable();
    toast('Playlist "' + pl.name + '" created');
  }
  function deleteWpPlaylist(id) {
    if (!wpCfg) return;
    const idx = wpCfg.playlists.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const name = wpCfg.playlists[idx].name;
    wpCfg.playlists.splice(idx, 1);
    if (wpCfg.rotation.playlistId === id) { wpCfg.rotation.running = false; wpCfg.rotation.playlistId = ''; }
    saveWpSoon();
    rerenderWpControlsStable();
    toast('Deleted playlist "' + name + '"');
  }
  async function startWpPlaylist(id) {
    if (!wpCfg) return;
    const pl = wpCfg.playlists.find((p) => p.id === id);
    if (!pl) return;
    const items = wpPlaylistItems(pl);
    if (!items.length) { setWpMessage('This playlist has no matching wallpapers yet — add media or change its filter.', 'is-warn'); return; }
    wpCfg.rotation.playlistId = id;
    wpCfg.rotation.running = true;
    wpRotationNextAt = Date.now() + pl.intervalSec * 1000;
    saveWpSoon();
    if (items.every((it) => it.id !== wpCfg.activeMediaId)) await setActiveMedia(items[0].id);
    ensureWallpaperLoop();
    rerenderWpControlsStable();
    const secs = Math.max(0, Math.round((wpRotationNextAt - Date.now()) / 1000));
    setWpMessage('Playlist "' + pl.name + '" started — first switch in ' + secs + ' s.', 'is-ok');
  }
  function stopWpPlaylist(silent) {
    if (!wpCfg) return;
    wpCfg.rotation.running = false;
    wpRotationNextAt = 0;
    saveWpSoon();
    if (!silent) { rerenderWpControlsStable(); setWpMessage('Playlist rotation stopped.', ''); }
  }
  function wpRotationTick() {
    if (!wpCfg || !wpCfg.rotation.running) return;
    const pl = wpCfg.playlists.find((p) => p.id === wpCfg.rotation.playlistId);
    if (!pl) { wpCfg.rotation.running = false; return; }
    const now = Date.now();
    if (!wpRotationNextAt) { wpRotationNextAt = now + pl.intervalSec * 1000; return; }
    if (now < wpRotationNextAt) return;
    wpRotationNextAt = now + pl.intervalSec * 1000;
    const items = wpPlaylistItems(pl);
    if (!items.length) return;
    let cur = items.findIndex((x) => x.id === wpCfg.activeMediaId);
    if (cur < 0) cur = items.length - 1;
    const next = wpStepPlaylist(cur, items.length, 1);
    setActiveMedia(items[next].id, { fromRotation: true });
  }
  async function stepActiveWallpaper(dir) {
    if (!wpCfg) return;
    if (!wpLibrary.length && !(wallpaperInitialized && wpLibraryLoaded)) { wpLoadLibrary(); wpLibraryLoaded = true; }
    let items = [];
    if (wpCfg.rotation.playlistId) {
      const pl = wpCfg.playlists.find((p) => p.id === wpCfg.rotation.playlistId);
      if (pl) items = wpPlaylistItems(pl);
    }
    if (!items.length) items = wpLibraryFiltered(wpCfg.libraryFilter || 'all');
    if (!items.length) items = wpLibrary.slice();
    if (!items.length) { toast('Library is empty — add wallpapers in Library & Playlists.'); return; }
    const cur = items.findIndex((x) => x.id === wpCfg.activeMediaId);
    const next = cur < 0
      ? (dir >= 0 ? 0 : items.length - 1)
      : wpStepPlaylist(cur, items.length, dir >= 0 ? 1 : -1);
    const pl = wpCfg.rotation.playlistId ? wpCfg.playlists.find((p) => p.id === wpCfg.rotation.playlistId) : null;
    if (wpCfg.rotation.running && pl) wpRotationNextAt = Date.now() + pl.intervalSec * 1000;
    await setActiveMedia(items[next].id);
    toast('Wallpaper: ' + items[next].name);
  }
  let wpLibraryLoaded = false;

  /* ── Smart auto-switch (system theme / schedule) ──────────── */
  function wpVisualPatchFromPreset(preset) {
    if (!preset || !preset.config) return null;
    const c = normalizeWpConfig(preset.config);
    const visual = {};
    ['style', 'bgType', 'bg', 'effect', 'density', 'pos', 'size', 'plateOpacity', 'showDate', 'showSeconds', 'use24', 'accent', 'clockColor', 'activeMediaId', 'speed', 'framing', 'adjust', 'imageName', 'crossfadeMs'].forEach((k) => { visual[k] = c[k]; });
    return visual;
  }
  function wpApplyAutoPreset(preset) {
    if (!wpCfg || !preset) return;
    const patch = wpVisualPatchFromPreset(preset);
    if (!patch) return;
    if (patch.bgType === 'media') {
      const item = wpLibrary.find((x) => x.id === patch.activeMediaId);
      if (!item) { patch.bgType = 'scene'; patch.activeMediaId = ''; }
    } else if (patch.bgType === 'image' && !wpImageEl) {
      patch.bgType = 'scene';
    }
    Object.assign(wpCfg, patch);
    wpCfg = normalizeWpConfig(wpCfg);
    if (wpCfg.bgType === 'media') loadActiveMedia();
    saveWpSoon();
    if (wallpaperInitialized) { rerenderWpControlsStable(); renderWpPresets(); }
    toast('Auto-switch: ' + preset.name);
  }
  function checkWpAutoSwitch() {
    if (!wpCfg) return;
    const sw = wpCfg.autoSwitch;
    if (!sw || sw.mode === 'off') { wpLastAutoKey = ''; return; }
    let key = '';
    if (sw.mode === 'system') {
      let dark = false;
      try { dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { dark = false; }
      key = dark ? 'night' : 'day';
    } else {
      const now = new Date();
      const mins = now.getHours() * 60 + now.getMinutes();
      const parse = (s) => { const m = WP_HHMM_RE.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
      const ds = parse(sw.dayStart), ns = parse(sw.nightStart);
      const isDay = ds <= ns ? (mins >= ds && mins < ns) : (mins >= ds || mins < ns);
      key = isDay ? 'day' : 'night';
    }
    if (key === wpLastAutoKey) return;
    const presetId = key === 'day' ? sw.dayPresetId : sw.nightPresetId;
    if (!presetId) { wpLastAutoKey = key; return; }
    const preset = wpPresets.find((p) => p.id === presetId);
    if (!preset) { wpLastAutoKey = key; return; }
    wpLastAutoKey = key;
    wpApplyAutoPreset(preset);
  }

  /* ── Smart pause (desktop foreground app) ─────────────────── */
  function wpSmartPausedBy(appName) {
    const next = appName || '';
    if (wpSmartPaused === !!next && (wpSmartPauseApp || '') === next) return;
    wpSmartPaused = !!next;
    wpSmartPauseApp = next;
    syncWpMediaPlayback();
    updateWpStageButtons();
    updateWpStatChips();
    ensureWallpaperLoop();
    if (!wpSmartPaused) triggerWpSinglePaint();
  }
  function checkWpSmartPause() {
    if (!wpCfg) return;
    if (!wpCfg.smartPause.enabled) { if (wpSmartPaused) wpSmartPausedBy(''); return; }
    if (!window.splitDesktop || typeof window.splitDesktop.getForegroundApp !== 'function') {
      if (wpSmartPaused) wpSmartPausedBy('');
      return;
    }
    const tokens = String(wpCfg.smartPause.apps || '').split(/[\n,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!tokens.length) { if (wpSmartPaused) wpSmartPausedBy(''); return; }
    if (wpSmartPauseBusy) return;
    wpSmartPauseBusy = true;
    Promise.resolve(window.splitDesktop.getForegroundApp()).then((res) => {
      wpSmartPauseBusy = false;
      let name = '', title = '';
      if (typeof res === 'string') name = res;
      else if (res && typeof res === 'object') { name = String(res.name || res.process || res.exe || ''); title = String(res.title || ''); }
      const hay = (name + ' ' + title).toLowerCase();
      const hit = tokens.find((tok) => hay.indexOf(tok) >= 0);
      wpSmartPausedBy(hit ? (name || hit) : '');
    }).catch(() => { wpSmartPauseBusy = false; });
  }

  /* ── Desktop engine facts & bridge commands ───────────────── */
  async function loadWpDesktopFacts() {
    if (wpDesktopFactsLoaded) return;
    wpDesktopFactsLoaded = true;
    const eng = wpEngine();
    if (!eng) return;
    try {
      if (window.splitDesktop && typeof window.splitDesktop.getTelemetry === 'function') {
        const t = await window.splitDesktop.getTelemetry().catch(() => null);
        if (t && t.hw) {
          const cpus = Number(t.hw.cpus || 0);
          const ramMb = Number(t.hw.ramMb || 0);
          const gpu = String(t.hw.gpu || '');
          const patch = { source: 'desktop-host' };
          if (cpus > 0) patch.logicalCpus = cpus;
          if (ramMb > 0) patch.totalRamMb = ramMb;
          if (gpu) patch.gpuRenderer = gpu;
          patch.isWarp = /warp|basic render|microsoft basic/i.test(gpu);
          patch.hwH264_1080p = !patch.isWarp;
          if (ramMb > 0) {
            patch.dedicatedVramMb = /intel|uhd|iris/i.test(gpu) ? 128 : 2048;
            patch.sharedMemMb = Math.round(ramMb / 2);
          }
          patch.featureLevelMajor = 12;
          if (typeof eng.setFacts === 'function') eng.setFacts(patch);
        }
      } else if (typeof window.splitDesktop.getEngineFacts === 'function') {
        const f = await window.splitDesktop.getEngineFacts().catch(() => null);
        if (f && typeof f === 'object' && typeof eng.setFacts === 'function') eng.setFacts(f);
      }
    } catch (e) { /* keep browser heuristic */ }
    wpPlanCache = { key: '', plan: null };
    wpRuntimeCache = null;
    updateWpStatChips();
    if (wallpaperInitialized && wpTab === 'preferences') rerenderWpControlsStable();
  }

  function bindWpDesktopEvents() {
    if (!window.splitDesktop) return;
    if (bindWpDesktopEvents._bound) return;
    bindWpDesktopEvents._bound = true;
    const handleCmd = (cmd) => {
      let c = typeof cmd === 'string' ? cmd : (cmd && (cmd.action || cmd.command || cmd.name || cmd.id)) || '';
      c = String(c).toLowerCase();
      if (c === 'pause' || c === 'toggle' || c === 'toggle-pause') setWpPaused(!wpPaused);
      else if (c === 'play' || c === 'resume') setWpPaused(false);
      else if (c === 'next') stepActiveWallpaper(1);
      else if (c === 'prev' || c === 'previous') stepActiveWallpaper(-1);
      else if (c === 'mute' || c === 'toggle-mute') toggleWpMuted();
    };
    if (typeof window.splitDesktop.onHotkeyCommand === 'function') {
      try { window.splitDesktop.onHotkeyCommand(handleCmd); } catch (e) { /* ignore */ }
    }
    if (typeof window.splitDesktop.onWallpaperCommand === 'function') {
      try { window.splitDesktop.onWallpaperCommand(handleCmd); } catch (e) { /* ignore */ }
    }
  }

  function toggleWpMuted() {
    if (!wpCfg) wpCfg = loadWpConfigLite();
    wpCfg.audio.muted = !wpCfg.audio.muted;
    if (!wpCfg.audio.muted) {
      /* Best-effort audio unlock on a user gesture: cancel other auto-mutes once. */
      wpAutoMuteFlags = { fullscreen: false, other: false };
    }
    saveWpSoon();
    applyWpAudioState();
    updateWpStageButtons();
    if (wallpaperInitialized) rerenderWpControlsStable();
    toast(wpCfg.audio.muted ? 'Wallpaper audio muted' : 'Wallpaper audio on');
  }
  function loadWpConfigLite() {
    return normalizeWpConfig(LS.get(WP_CONFIG_KEY, null));
  }

  function bindWpHotkeys() {
    if (wpHotkeysBound) return;
    wpHotkeysBound = true;
    window.addEventListener('keydown', (e) => {
      if (!wpCfg || wpCfg.hotkeys === false) return;
      if (!(e.ctrlKey && e.altKey) || e.shiftKey || e.metaKey) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key;
      if (k === 'p' || k === 'P') { e.preventDefault(); e.stopPropagation(); setWpPaused(!wpPaused); }
      else if (k === 'm' || k === 'M') { e.preventDefault(); e.stopPropagation(); toggleWpMuted(); }
      else if (k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepActiveWallpaper(-1); }
      else if (k === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepActiveWallpaper(1); }
    }, true);
  }

  /* ── Picture adjustments (canvas filters + SVG sharpen) ───── */
  let wpCanvasFilterSupport = null;
  let wpSharpenSvg = null, wpSharpenFe = null, wpSharpenAmount = -1;
  function wpCanvasFilterOk() {
    if (wpCanvasFilterSupport == null) {
      try {
        const c = document.createElement('canvas').getContext('2d');
        wpCanvasFilterSupport = !!(c && 'filter' in c);
      } catch (e) { wpCanvasFilterSupport = false; }
    }
    return wpCanvasFilterSupport;
  }
  function wpEnsureSharpenFilter(amount) {
    if (wpSharpenAmount === amount && wpSharpenFe) return true;
    try {
      if (!wpSharpenSvg) {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
        const filter = document.createElementNS(NS, 'filter');
        filter.setAttribute('id', 'wp-sharpen-filter');
        filter.setAttribute('color-interpolation-filters', 'sRGB');
        const fe = document.createElementNS(NS, 'feConvolveMatrix');
        fe.setAttribute('order', '3');
        fe.setAttribute('divisor', '1');
        fe.setAttribute('bias', '0');
        fe.setAttribute('preserveAlpha', 'true');
        filter.appendChild(fe);
        svg.appendChild(filter);
        (document.body || document.documentElement).appendChild(svg);
        wpSharpenSvg = svg; wpSharpenFe = fe;
      }
      const a = clamp(amount, 0.02, 2.5) * 0.55;
      const k = [0, -a, 0, -a, 1 + 4 * a, -a, 0, -a, 0].map((v) => v.toFixed(3)).join(' ');
      wpSharpenFe.setAttribute('kernelMatrix', k);
      wpSharpenAmount = amount;
      return true;
    } catch (e) { wpSharpenAmount = -1; return false; }
  }
  function wpFilterString(adj) {
    if (!adj) return 'none';
    if (!wpCanvasFilterOk()) return 'none';
    const parts = [];
    if (Math.abs((Number(adj.brightness) || 1) - 1) > 0.005) parts.push('brightness(' + (Number(adj.brightness) || 1).toFixed(2) + ')');
    if (Math.abs((Number(adj.contrast) || 1) - 1) > 0.005) parts.push('contrast(' + (Number(adj.contrast) || 1).toFixed(2) + ')');
    if (Math.abs((Number(adj.saturation) || 1) - 1) > 0.005) parts.push('saturate(' + (Number(adj.saturation) || 1).toFixed(2) + ')');
    if (Math.abs(Number(adj.hue) || 0) > 0.5) parts.push('hue-rotate(' + Math.round(Number(adj.hue) || 0) + 'deg)');
    if ((Number(adj.sharpness) || 0) > 0.02 && wpEnsureSharpenFilter(Number(adj.sharpness))) {
      parts.push('url(#wp-sharpen-filter)');
    }
    return parts.length ? parts.join(' ') : 'none';
  }
  function wpApplyCtxFilter(ctx, adj) {
    const f = wpFilterString(adj);
    try { ctx.filter = f === 'none' ? 'none' : f; } catch (e) { /* ignore */ }
    return f !== 'none';
  }

  /* ── Framing helpers ──────────────────────────────────────── */
  function wpDrawFramed(ctx, el, w, h, framing, zoom) {
    const iw = el.videoWidth || el.naturalWidth || el.width || 1;
    const ih = el.videoHeight || el.naturalHeight || el.height || 1;
    ctx.save();
    if (framing === 'stretch') {
      ctx.drawImage(el, 0, 0, w, h);
    } else if (framing === 'center') {
      const dw = iw, dh = ih;
      ctx.drawImage(el, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else if (framing === 'fit') {
      const s = Math.min(w / iw, h / ih);
      const dw = iw * s, dh = ih * s;
      ctx.drawImage(el, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else {
      wpImageCover(ctx, el, w, h, zoom || 1);
    }
    ctx.restore();
  }
  function drawWpShade(ctx, w, h) {
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(4, 7, 14, 0.34)');
    shade.addColorStop(0.5, 'rgba(4, 7, 14, 0.2)');
    shade.addColorStop(1, 'rgba(2, 4, 9, 0.58)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  }
  function wpDrawMediaLayer(ctx, w, h, el, cfg, zoom) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#04060c';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    wpApplyCtxFilter(ctx, cfg.adjust);
    wpDrawFramed(ctx, el, w, h, cfg.framing, zoom);
    ctx.restore();
    drawWpShade(ctx, w, h);
  }

  /* ── Static single-frame painter (snapshots, thumbnails, offscreen) ── */
  function wpStaticBackground(ctx, w, h, t, cfg, opts) {
    opts = opts || {};
    const mediaEl = opts.mediaEl;
    const imageEl = opts.imageEl;
    const useMedia = cfg.bgType === 'media' && mediaEl;
    const useLegacy = cfg.bgType === 'image' && imageEl;
    if (useMedia || useLegacy) {
      wpDrawMediaLayer(ctx, w, h, useMedia ? mediaEl : imageEl, cfg, opts.snapshot ? 1.02 : 1.04);
      return;
    }
    drawWpBackground(ctx, w, h, t, cfg, { imageEl: null });
  }

  function paintWallpaper(ctx, w, h, t, cfg, opts) {
    opts = opts || {};
    const now = opts.now || new Date();
    wpStaticBackground(ctx, w, h, t, cfg, opts);
    if (cfg.effect && cfg.effect !== 'none') {
      const pct = opts.effectDensityPct != null ? opts.effectDensityPct : (opts.snapshot ? 100 : 85);
      const fxCfg = Object.assign({}, cfg, { density: clamp(cfg.density * (pct / 100), 10, 220) });
      drawWpEffects(ctx, w, h, t, fxCfg, { light: false });
    }
    const a = wpAnchor(cfg.pos, w, h, cfg);
    ctx.save();
    if (cfg.showClock !== false) {
      if (cfg.style === 'digital') drawWpDigital(ctx, a.x, a.y, w, h, now, cfg);
      else if (cfg.style === 'analog') drawWpAnalog(ctx, a.x, a.y, w, h, now, cfg);
      else drawWpFlip(ctx, a.x, a.y, w, h, now, cfg, opts);
    }
    ctx.restore();
    if (cfg.effect === 'lightning' || cfg.effect === 'thunderstorm') {
      const flash = wpFlash(t);
      if (flash > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(225, 238, 255,' + (flash * 0.28) + ')';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }
    const vg = ctx.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  /* ── Layered live renderer ────────────────────────────────── */
  function makeWpLayer() {
    const c = document.createElement('canvas');
    return { c: c, ctx: c.getContext('2d'), w: 0, h: 0 };
  }
  function ensureWpLayer(layer, w, h) {
    if (layer.w !== w || layer.h !== h) {
      layer.c.width = w; layer.c.height = h; layer.w = w; layer.h = h;
      return true;
    }
    return false;
  }
  function createLiveRenderer() {
    return {
      bg: makeWpLayer(), fx: makeWpLayer(), clock: makeWpLayer(), prev: makeWpLayer(), vignette: makeWpLayer(),
      w: 0, h: 0, hasBg: false, bgKey: '', bgHoldKey: '',
      lastBgAt: -1e9, lastFxAt: -1e9, lastFxKey: '', clockKey: '', vigKey: '',
      fade: null, lastInfo: null,
    };
  }

  function renderWpWallpaperFrame(r, canvas, cssW, cssH, dpr, t, now, cfg, runtime) {
    const t0 = nowMs();
    const profile = runtime.profile;
    const plan = runtime.plan;
    let bw = Number(profile.clampedWidth) || 0;
    let bh = Number(profile.clampedHeight) || 0;
    if (!bw || !bh) {
      const sc = clamp(Number(profile.renderScalePct) || 100, 20, 100) / 100;
      bw = Math.round(cssW * dpr * sc);
      bh = Math.round(cssH * dpr * sc);
      if (profile.maxWidth > 0 && bw > profile.maxWidth) { const k = profile.maxWidth / bw; bw = profile.maxWidth; bh = Math.round(bh * k); }
      if (profile.maxHeight > 0 && bh > profile.maxHeight) { const k = profile.maxHeight / bh; bh = profile.maxHeight; bw = Math.round(bw * k); }
    }
    bw = Math.max(2, Math.round(bw));
    bh = Math.max(2, Math.round(bh));
    if (bw > 4096 || bh > 4096) {
      const k = Math.min(4096 / bw, 4096 / bh);
      bw = Math.max(2, Math.floor(bw * k)); bh = Math.max(2, Math.floor(bh * k));
    }
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (!r.bg.ctx || !r.fx.ctx || !r.clock.ctx || !r.prev.ctx || !r.vignette.ctx) return null;

    const dimsChanged = r.w !== bw || r.h !== bh;
    if (dimsChanged) {
      r.w = bw; r.h = bh;
      ensureWpLayer(r.bg, bw, bh); ensureWpLayer(r.fx, bw, bh); ensureWpLayer(r.clock, bw, bh);
      ensureWpLayer(r.prev, bw, bh); ensureWpLayer(r.vignette, bw, bh);
      r.bgKey = ''; r.clockKey = ''; r.lastFxKey = ''; r.vigKey = ''; r.lastBgAt = -1e9; r.lastFxAt = -1e9;
      r.hasBg = false;
      r.fade = null;
    }

    const perfNow = nowMs();
    const allowCross = profile.allowCrossfade !== false && Number(cfg.crossfadeMs) > 0;
    if (!allowCross) { r.fade = null; wpCrossfadePending = false; }
    if (wpCrossfadePending) {
      wpCrossfadePending = false;
      if (allowCross && r.hasBg && !dimsChanged) {
        try {
          ensureWpLayer(r.prev, bw, bh);
          r.prev.ctx.setTransform(1, 0, 0, 1, 0, 0);
          r.prev.ctx.clearRect(0, 0, bw, bh);
          r.prev.ctx.drawImage(r.bg.c, 0, 0);
          r.fade = { start: perfNow, dur: Math.max(120, Number(cfg.crossfadeMs) || 500) };
          r.bgKey = '';
        } catch (e) { r.fade = null; }
      }
    }

    const effectInterval = 1000 / Math.max(1, Number(plan.effectFps) || 15);
    const useMedia = cfg.bgType === 'media';
    const media = wpActiveMedia;
    const mediaReady = useMedia && media.ready && !!media.el;
    const mediaKind = mediaReady ? media.kind : '';
    let bgMode = 'scene';
    if (mediaReady) bgMode = 'media';
    else if (useMedia && media.loading && r.hasBg) bgMode = 'hold';
    else if (cfg.bgType === 'image' && wpImageEl) bgMode = 'legacy';

    /* ── Background layer ── */
    if (bgMode === 'hold') {
      /* Keep showing the previous frame while the new media decodes. */
    } else if (bgMode === 'scene') {
      const sceneKey = 'scene|' + cfg.bg + '|' + bw + 'x' + bh;
      const due = perfNow - r.lastBgAt >= effectInterval - 6;
      if (r.bgKey !== sceneKey || due || dimsChanged || !r.hasBg) {
        drawWpBackground(r.bg.ctx, bw, bh, t, cfg, { imageEl: null });
        r.bgKey = sceneKey; r.lastBgAt = perfNow; r.hasBg = true;
      }
    } else if (bgMode === 'legacy') {
      const key = 'legacy|' + wpImageVersion + '|' + cfg.framing + '|' + JSON.stringify(cfg.adjust) + '|' + bw + 'x' + bh;
      if (r.bgKey !== key || dimsChanged || !r.hasBg) {
        wpDrawMediaLayer(r.bg.ctx, bw, bh, wpImageEl, cfg, 1.035);
        r.bgKey = key; r.lastBgAt = perfNow; r.hasBg = true;
      }
    } else if (bgMode === 'media') {
      const el = media.el;
      if (mediaKind === 'image') {
        const key = 'media|' + media.id + '|' + cfg.framing + '|' + JSON.stringify(cfg.adjust) + '|' + bw + 'x' + bh;
        if (r.bgKey !== key || dimsChanged || !r.hasBg) {
          wpDrawMediaLayer(r.bg.ctx, bw, bh, el, cfg, 1.035);
          r.bgKey = key; r.lastBgAt = perfNow; r.hasBg = true;
        }
      } else {
        const ready = mediaKind === 'video' ? (el.readyState >= 2 && el.videoWidth > 0) : (el.naturalWidth > 0);
        if (ready) {
          wpDrawMediaLayer(r.bg.ctx, bw, bh, el, cfg, 1.03);
          r.bgKey = 'media|' + media.id + '|' + bw + 'x' + bh;
          r.lastBgAt = perfNow; r.hasBg = true;
        } else if (!r.hasBg) {
          r.bg.ctx.setTransform(1, 0, 0, 1, 0, 0);
          r.bg.ctx.fillStyle = '#04060c';
          r.bg.ctx.fillRect(0, 0, bw, bh);
          r.hasBg = true;
        }
      }
    } else {
      if (!r.hasBg) {
        drawWpBackground(r.bg.ctx, bw, bh, t, cfg, { imageEl: null });
        r.bgKey = 'scene|' + cfg.bg + '|' + bw + 'x' + bh;
        r.lastBgAt = perfNow; r.hasBg = true;
      }
    }

    /* ── Effects layer (throttled + density scaled by the Rust clock plan) ── */
    const hasFx = !!(cfg.effect && cfg.effect !== 'none');
    if (hasFx) {
      const fxKey = 'fx|' + cfg.effect + '|' + cfg.density + '|' + plan.effectDensityPct + '|' + bw + 'x' + bh;
      const fxDue = perfNow - r.lastFxAt >= effectInterval - 6;
      if (r.lastFxKey !== fxKey || fxDue || dimsChanged) {
        r.fx.ctx.setTransform(1, 0, 0, 1, 0, 0);
        r.fx.ctx.clearRect(0, 0, bw, bh);
        const densityPct = clamp(Number(plan.effectDensityPct) || 100, 10, 150);
        const fxCfg = Object.assign({}, cfg, { density: clamp(cfg.density * densityPct / 100, 10, 220) });
        drawWpEffects(r.fx.ctx, bw, bh, t, fxCfg, { light: false });
        r.lastFxKey = fxKey; r.lastFxAt = perfNow;
      }
    } else if (r.lastFxKey !== 'none') {
      r.fx.ctx.setTransform(1, 0, 0, 1, 0, 0);
      r.fx.ctx.clearRect(0, 0, bw, bh);
      r.lastFxKey = 'none';
    }

    /* ── Clock layer (cached; repainted only when time fields change) ── */
    const showClock = cfg.showClock !== false;
    const a = wpAnchor(cfg.pos, bw, bh, cfg);
    const refreshMs = Math.max(250, Number(plan.clockRefreshMs) || 1000);
    const bucket = Math.floor(now.getTime() / refreshMs);
    const cachedClock = plan.cacheClockLayer !== false;
    const clockPosKey = cfg.pos === 'custom'
      ? ('custom:' + Number(cfg.posX || 0).toFixed(4) + ',' + Number(cfg.posY || 0).toFixed(4))
      : cfg.pos;
    const clockKey = (cachedClock ? bucket : 'live') + '|' + cfg.style + '|' + cfg.size + '|' + clockPosKey + '|' +
      (cfg.showDate ? 1 : 0) + (cfg.showSeconds ? 1 : 0) + (cfg.use24 ? 1 : 0) + '|' +
      cfg.accent + '|' + cfg.clockColor + '|' + Math.round(cfg.plateOpacity * 100) + '|' + bw + 'x' + bh;
    let drewClock = false;
    if (!showClock) {
      if (r.clockKey !== 'off') {
        const cc = r.clock.ctx;
        cc.setTransform(1, 0, 0, 1, 0, 0);
        cc.clearRect(0, 0, bw, bh);
        r.clockKey = 'off';
      }
    } else if (!cachedClock || r.clockKey !== clockKey || dimsChanged) {
      const cc = r.clock.ctx;
      cc.setTransform(1, 0, 0, 1, 0, 0);
      cc.clearRect(0, 0, bw, bh);
      const clockNow = cachedClock ? new Date(bucket * refreshMs) : now;
      if (cfg.style === 'digital') drawWpDigital(cc, a.x, a.y, bw, bh, clockNow, cfg);
      else if (cfg.style === 'analog') drawWpAnalog(cc, a.x, a.y, bw, bh, clockNow, cfg);
      else drawWpFlip(cc, a.x, a.y, bw, bh, clockNow, cfg, {});
      r.clockKey = clockKey;
      drewClock = true;
    }

    /* ── Cached vignette layer ── */
    if (r.vigKey !== bw + 'x' + bh || dimsChanged) {
      const vc = r.vignette.ctx;
      vc.setTransform(1, 0, 0, 1, 0, 0);
      vc.clearRect(0, 0, bw, bh);
      const vg = vc.createRadialGradient(bw / 2, bh * 0.46, Math.min(bw, bh) * 0.28, bw / 2, bh / 2, Math.max(bw, bh) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.42)');
      vc.fillStyle = vg;
      vc.fillRect(0, 0, bw, bh);
      r.vigKey = bw + 'x' + bh;
    }

    /* ── Composite to target ── */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, bw, bh);
    let fadeAlpha = 0;
    if (r.fade) {
      const p = clamp((perfNow - r.fade.start) / r.fade.dur, 0, 1);
      if (p >= 1) r.fade = null; else fadeAlpha = p;
    }
    if (r.hasBg) {
      if (fadeAlpha > 0) {
        ctx.drawImage(r.prev.c, 0, 0);
        ctx.globalAlpha = fadeAlpha;
        ctx.drawImage(r.bg.c, 0, 0);
        ctx.globalAlpha = 1;
      } else {
        ctx.drawImage(r.bg.c, 0, 0);
      }
    } else {
      ctx.fillStyle = '#04060c';
      ctx.fillRect(0, 0, bw, bh);
    }
    if (hasFx) ctx.drawImage(r.fx.c, 0, 0);
    if (showClock) ctx.drawImage(r.clock.c, 0, 0);
    if (cfg.effect === 'lightning' || cfg.effect === 'thunderstorm') {
      const flash = wpFlash(t);
      if (flash > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(225, 238, 255,' + (flash * 0.28) + ')';
        ctx.fillRect(0, 0, bw, bh);
        ctx.restore();
      }
    }
    ctx.drawImage(r.vignette.c, 0, 0);

    const costMs = nowMs() - t0;
    const info = {
      w: bw, h: bh, costMs: costMs, drewClock: drewClock, hasFx: hasFx,
      fpsTarget: profile.effectiveFps, fading: !!r.fade,
      cachedClock: cachedClock, refreshMs: refreshMs,
    };
    r.lastInfo = info;
    if (r.fade && r.fade.start === perfNow) { /* fade just started */ }
    return info;
  }

  /* ── Studio tab helpers / HTML builders ───────────────────── */
  function wpSwitchHtml(key, label, on) {
    return '<div class="wp-form-row is-inline"><span class="wp-form-label">' + label + '</span>' +
      '<button type="button" class="wg-switch' + (on ? ' is-on' : '') + '" data-wp-toggle="' + key + '" role="switch" aria-label="' + esc(label) + '"></button></div>';
  }
  function wpRangeHtml(key, label, min, max, step, value, fmt, extraAttrs) {
    return '<div class="wp-form-row"><label class="wp-form-label" for="wp-r-' + key.replace(/\./g, '-') + '">' + label + '</label>' +
      '<div class="wg-range"><input id="wp-r-' + key.replace(/\./g, '-') + '" type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" data-wp-range="' + key + '" data-wp-fmt="' + (fmt || '') + '" ' + (extraAttrs || '') + ' />' +
      '<span class="wg-range-val" data-wp-val="' + key + '">' + fmtWpRange(fmt, value) + '</span></div></div>';
  }
  function wpSelectHtml(key, label, options, value, attrs) {
    const opts = options.map((o) => '<option value="' + esc(o[0]) + '"' + (String(value) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('');
    const id = 'wp-s-' + key.replace(/\./g, '-');
    return '<div class="wp-form-row"><label class="wp-form-label" for="' + id + '">' + label + '</label>' +
      '<select class="wg-select" id="' + id + '" data-wp-set="' + key + '" ' + (attrs || '') + '>' + opts + '</select></div>';
  }
  function wpSegHtml(key, options, value) {
    const segs = options.map((o) => {
      const active = JSON.stringify(value) === JSON.stringify(o[0]) || String(value) === String(o[0]);
      return '<button type="button" class="wp-seg-btn' + (active ? ' is-active' : '') + '" data-wp-seg="' + key + '" data-wp-seg-val="' + esc(String(o[0])) + '">' + esc(o[1]) + '</button>';
    }).join('');
    return '<div class="wp-seg" role="group">' + segs + '</div>';
  }
  function wpOptGridHtml(key, options, value, rerender) {
    const cards = options.map((o) => {
      const active = String(value) === String(o[0]);
      return '<button type="button" class="wp-opt-card' + (active ? ' is-active' : '') + '" data-wp-seg="' + key + '" data-wp-seg-val="' + esc(String(o[0])) + '"' + (rerender ? ' data-wp-seg-rerender="1"' : '') + '>' +
        '<span class="wp-opt-title">' + esc(o[1]) + '</span>' +
        (o[2] ? '<span class="wp-opt-desc">' + esc(o[2]) + '</span>' : '') + '</button>';
    }).join('');
    return '<div class="wp-opt-grid">' + cards + '</div>';
  }
  function wpMetricLine(label, value) {
    return '<div class="wp-metric"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
  }

  function wpAudioStateText() {
    if (!wpCfg) return '';
    const a = wpCfg.audio;
    const activeVideo = wpActiveMedia.ready && wpActiveMedia.kind === 'video' && wpCfg.bgType === 'media';
    let mode;
    if (a.muted) mode = 'Muted (manual)';
    else if (wpAutoMuteFlags.fullscreen) mode = 'Muted (fullscreen auto-mute)';
    else if (wpAutoMuteFlags.other) mode = 'Muted (another audio source is playing)';
    else mode = 'On · volume ' + Math.round(a.volume * 100) + '%';
    return mode + (activeVideo ? '' : ' · no audio track on the current background');
  }

  function wpOptimizerSummary() {
    if (!wpCfg) return '';
    const rt = wpCurrentRuntime();
    const plan = rt ? rt.plan : wpEngineClockPlan({ mode: wpCfg.clockOptimizer, showSeconds: wpCfg.showSeconds, hasEffects: wpCfg.effect !== 'none', requestedFps: wpCfg.fpsCap });
    const tier = wpTierName();
    return 'Plan · ' + plan.mode + ' · tier ' + tier + ' · clock ' + (plan.cacheClockLayer ? 'cached layer, refresh ' + (plan.clockRefreshMs >= 60000 ? '60 s' : (plan.clockRefreshMs / 1000) + ' s') : 'live repaint') +
      ' · effects ' + (wpCfg.effect === 'none' ? 'off' : plan.effectFps + ' fps @ ' + plan.effectDensityPct + '% density');
  }

  function wpGovernorSummary() {
    if (!wpCfg) return '';
    const rt = wpCurrentRuntime();
    const p = rt ? rt.profile : wpEngineProfile({ mode: wpCfg.adaptive.mode, custom: wpCfg.adaptive.custom });
    const cons = wpConserving();
    return 'Active profile · scale ' + p.renderScalePct + '%' + (p.maxWidth ? ' · max ' + p.maxWidth + '×' + p.maxHeight : ' · no size cap') +
      ' · target ' + p.effectiveFps + ' fps' + (p.adaptiveFpsCap !== p.effectiveFps ? ' (requested ' + wpCfg.fpsCap + ')' : '') +
      ' · crossfade ' + (p.allowCrossfade ? 'on' : 'off') + ' · HUD ≥ ' + p.hudMinRefreshMs + ' ms' +
      (cons ? ' · BATTERY SAVER ACTIVE' : '') +
      ' · governor step ' + wpGovernor.level + '/3';
  }

  function wpBatterySummary() {
    if (!wpCfg) return '';
    if (!wpBatteryKnown || !wpBattery) return 'Battery API is unavailable in this environment — battery saver stays idle (no fabricated reading).';
    const pct = Math.round(wpBattery.level * 100);
    return 'Battery ' + pct + '% · ' + (wpBattery.charging ? 'charging' : 'on battery') + ' · saver ' + (wpCfg.batterySaver ? 'enabled (kicks in ≤ 25% on battery)' : 'disabled') + (wpConserving() ? ' · ACTIVE now' : '');
  }

  function wpFactsHtml() {
    const f = wpEngineFacts() || {};
    const eng = wpEngine();
    const cpus = f.logicalCpus || (navigator.hardwareConcurrency || 0);
    const ram = f.totalRamMb ? (Math.round(f.totalRamMb / 102.4) / 10) + ' GB' : ((navigator.deviceMemory ? navigator.deviceMemory + ' GB (approx.)' : '—'));
    const gpu = f.gpuRenderer || '—';
    return '<div class="wp-facts-grid">' +
      '<div class="wp-fact"><span>Hardware tier</span><strong>' + esc(wpTierName()) + '</strong></div>' +
      '<div class="wp-fact"><span>Engine backend</span><strong>' + esc(wpEngineBackend() === 'rust-wasm' ? 'Rust · WebAssembly' : 'JavaScript fallback') + '</strong></div>' +
      '<div class="wp-fact"><span>Logical CPUs</span><strong>' + esc(cpus ? String(cpus) : '—') + '</strong></div>' +
      '<div class="wp-fact"><span>Memory</span><strong>' + esc(ram) + '</strong></div>' +
      '<div class="wp-fact wp-fact-wide"><span>GPU</span><strong title="' + esc(gpu) + '">' + esc(gpu) + '</strong></div>' +
      '<div class="wp-fact"><span>Fact source</span><strong>' + esc(f.source || 'browser-heuristic') + '</strong></div>' +
      '<div class="wp-fact"><span>Core version</span><strong>' + esc((eng && eng.version) || '1.0.0') + '</strong></div>' +
      '</div>';
  }

  function wpTelemetrySnapshotHtml() {
    let s = null;
    try { if (window.SplitTelemetry && typeof window.SplitTelemetry.get === 'function') s = window.SplitTelemetry.get(); } catch (e) { s = null; }
    if (!s) return '<div class="wp-form-hint">Telemetry hub is not loaded yet — open the Widgets board once, then refresh.</div>';
    const pct = (v) => (v == null || !isFinite(v)) ? 'unavailable' : Math.round(v) + '%';
    const mb = (v) => (v == null || !isFinite(v)) ? 'unavailable' : fmtWpBytes(v * 1048576);
    const net = s.netDownMbps != null ? (s.netDownMbps + ' Mbps down' + (s.netRttMs != null ? ' · ' + s.netRttMs + ' ms RTT' : '')) : 'unavailable';
    const bat = s.battery ? (s.battery.levelPct + '% · ' + (s.battery.charging ? 'charging' : 'on battery')) : 'unavailable';
    return '<div class="wp-metrics">' +
      wpMetricLine('Source', s.source === 'desktop' ? 'Rust desktop bridge (real system values)' : 'Browser APIs (real values, limited sensors)') +
      wpMetricLine('CPU', pct(s.cpuPct)) +
      wpMetricLine(s.ramLabel || 'RAM', s.ramPct != null ? pct(s.ramPct) + ' · ' + mb(s.ramUsedMb) + ' / ' + mb(s.ramTotalMb) : mb(s.ramTotalMb)) +
      wpMetricLine('GPU', (s.gpuPct != null ? pct(s.gpuPct) + ' · ' : '') + (s.gpuName || 'unavailable')) +
      wpMetricLine('Network', net) +
      wpMetricLine('Drives / SSD', (s.drives && s.drives.length) ? s.drives.map((d) => d.name + ' ' + (d.usedPct != null ? Math.round(d.usedPct) + '%' : '')).join(' · ') : ((s.storage && s.storage.length) ? s.storage.map((d) => d.name + ' ' + Math.round(d.usedMb) + '/' + Math.round(d.totalMb) + ' MB').join(' · ') : 'unavailable')) +
      wpMetricLine('Temperatures / watts', (s.cpuTempC != null || s.gpuTempC != null) ? ((s.cpuTempC != null ? 'CPU ' + Math.round(s.cpuTempC) + '°C ' : '') + (s.gpuTempC != null ? 'GPU ' + Math.round(s.gpuTempC) + '°C' : '') + (s.watts != null ? ' · ' + Math.round(s.watts) + ' W' : '')) : 'unavailable in this environment') +
      wpMetricLine('Battery', bat) +
      '</div>';
  }

  function wpDesktopToolsNote() {
    const host = wpHostKind();
    if (host === 'desktop') {
      return 'Windows desktop host connected. Taskbar, Start Menu, Live Stats HUD and the Radial App Wheel render inside fullscreen preview and the optional live desktop window. Explorer’s own taskbar is not replaced; Windows 10 uses acrylic-style previews, the Start Menu preview follows Windows 11 layout. Wallpaper application uses native Win32 APIs.';
    }
    if (host === 'android') {
      return 'Android native build: Desktop Tools are visual previews inside fullscreen mode. Android’s home screen uses the native SPLIT Live Wallpaper service instead of Windows desktop tools.';
    }
    return 'Web preview: Desktop Tools render as glass overlays inside the fullscreen session preview. A browser tab cannot style the Windows taskbar or open desktop apps — native integration requires the Windows desktop app.';
  }

  function wpDisplaysText() {
    if (wpDesktopDisplays && wpDesktopDisplays.length) {
      return wpDesktopDisplays.map((d) => (d.name || (d.primary ? 'Primary' : 'Display')) + ' · ' + d.width + '×' + d.height + (d.primary ? ' · primary' : '')).join('  |  ');
    }
    const w = window.screen ? Math.round(window.screen.width * (window.devicePixelRatio || 1)) : 0;
    const h = window.screen ? Math.round(window.screen.height * (window.devicePixelRatio || 1)) : 0;
    return 'Current display ' + (w && h ? w + '×' + h : 'unknown') + ' (browser view — the Windows host reports every physical monitor).';
  }
  let wpDesktopDisplays = null;
  async function loadWpDisplaysInfo() {
    if (!window.splitDesktop || typeof window.splitDesktop.getDisplays !== 'function') return;
    try {
      const list = await window.splitDesktop.getDisplays();
      if (Array.isArray(list) && list.length) {
        wpDesktopDisplays = list;
        const el = document.getElementById('wp-displays-info');
        if (el) el.textContent = wpDisplaysText();
      }
    } catch (e) { /* ignore */ }
  }

  function wpRotationStatusText() {
    if (!wpCfg) return '';
    const rot = wpCfg.rotation;
    if (!rot.running || !rot.playlistId) return 'No playlist rotating. Start one below or step manually with Previous / Next.';
    const pl = wpCfg.playlists.find((p) => p.id === rot.playlistId);
    if (!pl) return 'No playlist rotating.';
    const secs = Math.max(0, Math.ceil((wpRotationNextAt - Date.now()) / 1000));
    return 'Rotating "' + pl.name + '" (' + wpLibraryFiltered(pl.filter).length + ' items, every ' + fmtWpInterval(pl.intervalSec) + ') · next in ' + secs + ' s';
  }

  /* ── Tab 1: Wallpaper ─────────────────────────────────────── */
  function wpTabWallpaperHtml() {
    const cfg = wpCfg;
    const styleBtn = (id, label, iconName) =>
      '<button type="button" class="wp-style-btn' + (cfg.style === id ? ' is-active' : '') + '" data-wp-style="' + id + '">' + ico(iconName) + '<span>' + label + '</span></button>';
    const swatches = Object.keys(WP_SCENES).map((id) => {
      const s = WP_SCENES[id];
      const grad = 'linear-gradient(135deg,' + s.colors[0] + ' 0%,' + s.colors[1] + ' 55%,' + s.colors[2] + ' 100%)';
      return '<button type="button" class="wp-bg-swatch' + (cfg.bgType === 'scene' && cfg.bg === id ? ' is-active' : '') + '" data-wp-bg="' + id + '" style="background:' + grad + '" title="' + esc(s.label) + '"><span>' + esc(s.label) + '</span></button>';
    }).join('');
    const effOpts = WP_EFFECTS.map((e) => '<option value="' + e.id + '"' + (cfg.effect === e.id ? ' selected' : '') + '>' + esc(e.label) + '</option>').join('');
    const posBtns = WP_POSITIONS.map((p) =>
      '<button type="button" class="wp-pos-btn' + (cfg.pos === p.id ? ' is-active' : '') + '" data-wp-pos="' + p.id + '" title="' + esc(p.label) + '" aria-label="' + esc(p.label) + '"><span></span></button>'
    ).join('');
    const hasImage = Boolean(wpImageEl);
    const activeItem = cfg.bgType === 'media' && cfg.activeMediaId ? wpLibrary.find((x) => x.id === cfg.activeMediaId) : null;
    const mediaBanner = activeItem
      ? '<div class="wp-active-media">' +
        '<div class="wp-active-media-thumb"><img data-lib-thumb="' + esc(activeItem.id) + '" alt="" hidden /><span class="wp-lib-thumb-fallback">' + ico(activeItem.kind === 'video' ? 'play' : activeItem.kind === 'gif' ? 'refresh' : 'wallpaper') + '</span></div>' +
        '<div class="wp-active-media-info"><div class="wp-active-media-name">' + esc(activeItem.name) + '</div>' +
        '<div class="wp-lib-meta">' + activeItem.kind.toUpperCase() + (activeItem.width ? ' · ' + activeItem.width + '×' + activeItem.height : '') + ' · ' + fmtWpBytes(activeItem.size) + '</div></div>' +
        '<div class="wp-active-media-actions"><button type="button" class="wg-btn is-sm" data-wp-tab-link="playlists">' + ico('grid') + 'Library</button>' +
        '<button type="button" class="wg-btn is-sm is-danger" data-wp-bg-clear>' + ico('close') + 'Stop</button></div></div>'
      : (cfg.bgType === 'media' && cfg.activeMediaId ? '<div class="wp-form-hint" style="color:#ffd479">The selected library item is missing — pick another wallpaper in Library &amp; Playlists.</div>' : '');
    const bgTools =
      '<div class="wp-btn-row">' +
      '<input type="file" accept="image/*" data-wp-file hidden />' +
      '<button type="button" class="wg-btn is-sm" data-wp-upload>' + ico('upload') + (hasImage ? 'Replace image' : 'Quick image') + '</button>' +
      (hasImage ? '<button type="button" class="wg-btn is-sm' + (cfg.bgType === 'image' ? ' is-primary' : '') + '" data-wp-use-image>' + ico('eye') + 'Use image</button>' : '') +
      (hasImage ? '<button type="button" class="wg-btn is-sm is-danger" data-wp-remove-image>' + ico('trash') + 'Remove</button>' : '') +
      '</div>' +
      (cfg.bgType === 'image' && cfg.imageName ? '<div class="wp-form-hint">Quick background image: ' + esc(cfg.imageName) + '</div>' : '') +
      (cfg.bgType === 'image' && !hasImage ? '<div class="wp-form-hint" style="color:#ffd479">The stored background image is missing — upload one or choose a scene above.</div>' : '');
    const libTools =
      '<div class="wp-btn-row">' +
      '<input type="file" accept="' + WP_MEDIA_ACCEPT + '" data-wp-lib-file hidden />' +
      '<button type="button" class="wg-btn is-sm is-primary" data-wp-lib-upload>' + ico('plus') + 'Add image / GIF / video</button>' +
      '<button type="button" class="wg-btn is-sm" data-wp-tab-link="playlists">' + ico('grid') + 'Library (' + wpLibrary.length + '/' + WP_LIB_MAX + ')</button>' +
      '</div>' +
      '<div class="wp-form-hint">Adds the file to your 64-item media library and sets it as the background. Video playback depends on the platform decoder (H.264 / VP9 / AV1 where available).</div>';
    const playOpts = [['fill', 'Fill — crop to cover'], ['fit', 'Fit — letterbox'], ['stretch', 'Stretch — fill frame'], ['center', 'Center — original pixel size']];
    const fpsOpts = [['0', 'Native (no extra cap)'], ['30', '30 FPS'], ['60', '60 FPS'], ['120', '120 FPS']];
    const fadeOpts = [['0', 'Off'], ['300', '300 ms'], ['500', '500 ms'], ['1000', '1 s']];
    const filtersOk = wpCanvasFilterOk();
    const filterHint = filtersOk ? '' : '<div class="wp-form-hint" style="color:#ffd479">Canvas picture filters are unavailable in this browser engine — adjustments stay at default.</div>';

    return '' +
      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Clock Style</h2>' +
      '<div class="wp-style-row">' + styleBtn('flip', 'Flip Cards', 'clock') + styleBtn('digital', 'Digital', 'monitor') + styleBtn('analog', 'Analog', 'focus') + '</div>' +
      '<div class="wp-form-hint">Flip cards recreate the signature split-flap look. Digital and Analog repaint the clock live on its cached layer.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Background &amp; Media</h2>' +
      '<div class="wp-bg-swatches">' + swatches + '</div>' +
      mediaBanner +
      bgTools +
      '<div class="wp-divider"></div>' +
      libTools +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Atmosphere</h2>' +
      '<div class="wp-form-row"><label class="wp-form-label" for="wp-effect-select">Weather &amp; ambience effect</label>' +
      '<select class="wg-select" id="wp-effect-select" data-wp-select="effect">' + effOpts + '</select></div>' +
      '<div class="wp-form-row" id="wp-density-row"' + (cfg.effect === 'none' ? ' style="opacity:.45"' : '') + '><label class="wp-form-label" for="wp-density-range">Effect density</label>' +
      '<div class="wg-range"><input id="wp-density-range" type="range" min="10" max="150" step="5" value="' + cfg.density + '" data-wp-range="density" data-wp-fmt="pct"' + (cfg.effect === 'none' ? ' disabled' : '') + ' /><span class="wg-range-val" data-wp-val="density">' + cfg.density + '%</span></div></div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Position &amp; Size</h2>' +
      wpSwitchHtml('showClock', 'Show clock on wallpaper', cfg.showClock !== false) +
      '<div class="wp-form-row"><span class="wp-form-label">Clock position</span>' +
      '<div class="wp-pos-grid">' + posBtns + '</div>' +
      '<div class="wp-btn-row" style="margin-top:8px;align-items:center">' +
      '<span class="wp-form-hint" style="flex:1;min-width:180px">' + (cfg.pos === 'custom'
        ? 'Custom position (' + Math.round(cfg.posX * 100) + '%, ' + Math.round(cfg.posY * 100) + '%) - drag in the preview to move, corner handle to resize.'
        : 'Drag the clock directly inside the preview to place it anywhere; use the corner handle to resize.') + '</span>' +
      '<button type="button" class="wg-btn is-sm" data-wp-act="reset-clock-pos">' + ico('reset') + 'Center</button></div></div>' +
      wpRangeHtml('size', 'Clock size', 45, 160, 1, cfg.size, 'pct') +
      wpRangeHtml('plateOpacity', 'Backing plate opacity', 0, 1, 0.02, cfg.plateOpacity, 'pct01') +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Media Playback &amp; Framing</h2>' +
      wpSelectHtml('framing', 'Framing', playOpts, cfg.framing) +
      wpRangeHtml('speed', 'Playback speed', 0.1, 4, 0.05, cfg.speed, 'mult') +
      wpSelectHtml('fpsCap', 'Frame-rate cap', fpsOpts, cfg.fpsCap) +
      wpSelectHtml('crossfadeMs', 'Crossfade between wallpapers', fadeOpts, cfg.crossfadeMs) +
      '<div class="wp-form-hint">Speed applies to video playback; animated GIFs follow their own frame timing. The adaptive profile can lower FPS / disable crossfade on slower hardware.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Picture Adjust</h2>' +
      wpRangeHtml('adjust.brightness', 'Brightness', 0.3, 2.5, 0.01, cfg.adjust.brightness, 'ratio') +
      wpRangeHtml('adjust.contrast', 'Contrast', 0.3, 2.5, 0.01, cfg.adjust.contrast, 'ratio') +
      wpRangeHtml('adjust.saturation', 'Saturation', 0, 3, 0.01, cfg.adjust.saturation, 'ratio') +
      wpRangeHtml('adjust.hue', 'Hue shift', -180, 180, 1, cfg.adjust.hue, 'deg') +
      wpRangeHtml('adjust.sharpness', 'Sharpness', 0, 3, 0.05, cfg.adjust.sharpness, 'ratio') +
      filterHint +
      '<div class="wp-btn-row"><button type="button" class="wg-btn is-sm" data-wp-act="reset-adjust">' + ico('reset') + 'Reset picture</button></div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Audio</h2>' +
      wpSwitchHtml('audio.muted', 'Mute wallpaper audio', cfg.audio.muted) +
      wpRangeHtml('audio.volume', 'Wallpaper volume', 0, 1, 0.01, cfg.audio.volume, 'pct01') +
      wpSwitchHtml('audio.autoMuteFullscreen', 'Auto-mute in fullscreen preview', cfg.audio.autoMuteFullscreen) +
      wpSwitchHtml('audio.autoMuteOther', 'Auto-mute while other app audio plays', cfg.audio.autoMuteOther) +
      '<div class="wp-form-hint" id="wp-audio-state">' + esc(wpAudioStateText()) + '</div>' +
      '<div class="wp-form-hint">Best-effort in a browser: auto-mute watches other playing media elements on this page. Native WASAPI/system audio ducking is not exposed to web content.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Details &amp; Colours</h2>' +
      wpSwitchHtml('showDate', 'Show date', cfg.showDate) +
      wpSwitchHtml('showSeconds', 'Show seconds', cfg.showSeconds) +
      wpSwitchHtml('use24', '24-hour clock', cfg.use24) +
      '<div class="wp-form-row"><span class="wp-form-label">Accent &amp; clock colour</span>' +
      '<div class="wg-colors">' +
      '<label class="wp-form-label" style="display:inline-flex;align-items:center;gap:6px;text-transform:none;letter-spacing:.02em">Accent <input type="color" class="wg-color-native" data-wp-color="accent" value="' + cfg.accent + '" aria-label="Accent colour" /></label>' +
      '<label class="wp-form-label" style="display:inline-flex;align-items:center;gap:6px;text-transform:none;letter-spacing:.02em">Clock <input type="color" class="wg-color-native" data-wp-color="clockColor" value="' + cfg.clockColor + '" aria-label="Clock colour" /></label>' +
      '</div></div>' +
      '</section>';
  }

  /* ── Tab 2: Library & Playlists ───────────────────────────── */
  function wpLibraryCardHtml(it) {
    const active = wpCfg && wpCfg.bgType === 'media' && wpCfg.activeMediaId === it.id;
    const dims = (it.width && it.height) ? it.width + '×' + it.height : 'size unknown';
    const kindIcon = it.kind === 'video' ? 'play' : it.kind === 'gif' ? 'refresh' : 'wallpaper';
    return '<div class="wp-lib-card' + (active ? ' is-active' : '') + '" data-lib-card="' + esc(it.id) + '">' +
      '<div class="wp-lib-thumb">' +
      '<img data-lib-thumb="' + esc(it.id) + '" alt="" hidden />' +
      '<span class="wp-lib-thumb-fallback">' + ico(kindIcon) + '</span>' +
      '<span class="wp-lib-kind">' + esc(it.kind === 'gif' ? 'GIF' : it.kind.toUpperCase()) + '</span>' +
      (it.duration ? '<span class="wp-lib-dur">' + fmtWpDur(it.duration) + '</span>' : '') +
      '</div>' +
      '<div class="wp-lib-info">' +
      '<div class="wp-lib-name" title="' + esc(it.name) + '">' + esc(it.name) + '</div>' +
      '<div class="wp-lib-meta">' + esc(dims) + ' · ' + fmtWpBytes(it.size) + '</div>' +
      '</div>' +
      '<div class="wp-lib-actions">' +
      '<button type="button" class="wp-icon-btn' + (active ? ' is-on' : '') + '" data-lib-act="activate" data-media-id="' + esc(it.id) + '" title="Set as wallpaper" aria-label="Set as wallpaper">' + ico(active ? 'check' : 'play') + '</button>' +
      '<button type="button" class="wp-icon-btn' + (it.favorite ? ' is-on' : '') + '" data-lib-act="favorite" data-media-id="' + esc(it.id) + '" title="Favorite" aria-label="Favorite">' + ico('star') + '</button>' +
      '<button type="button" class="wp-icon-btn' + (it.pinned ? ' is-on' : '') + '" data-lib-act="pin" data-media-id="' + esc(it.id) + '" title="Pin" aria-label="Pin">' + ico('flag') + '</button>' +
      '<button type="button" class="wp-icon-btn" data-lib-act="optimize" data-media-id="' + esc(it.id) + '" title="Offline optimizer — add smaller copy" aria-label="Optimize">' + ico('refresh') + '</button>' +
      '<button type="button" class="wp-icon-btn is-danger" data-lib-act="delete" data-media-id="' + esc(it.id) + '" title="Delete from library" aria-label="Delete">' + ico('trash') + '</button>' +
      '</div></div>';
  }

  function wpTabPlaylistsHtml() {
    const cfg = wpCfg;
    const filter = cfg.libraryFilter || 'all';
    const filtered = wpLibraryFiltered(filter);
    const filterBtns = [['all', 'All', wpLibrary.length], ['favorites', 'Favorites', wpLibrary.filter((x) => x.favorite).length], ['pinned', 'Pinned', wpLibrary.filter((x) => x.pinned).length]]
      .map((o) => '<button type="button" class="wp-seg-btn' + (filter === o[0] ? ' is-active' : '') + '" data-wp-lib-filter="' + o[0] + '">' + o[1] + ' <em>' + o[2] + '</em></button>').join('');
    let grid;
    if (!wpLibrary.length) {
      grid = '<div class="wp-lib-empty">' + ico('wallpaper') + '<strong>Your media library is empty</strong><span>Add images, animated GIFs or videos (up to 64 items). Files stay on this device in IndexedDB and travel with your saved presets.</span>' +
        '<button type="button" class="wg-btn is-primary is-sm" data-wp-lib-upload>' + ico('plus') + 'Add Media</button></div>';
    } else if (!filtered.length) {
      grid = '<div class="wp-lib-empty"><strong>No ' + esc(filter) + ' wallpapers yet</strong><span>Mark items with the star or pin buttons, or switch the filter back to All.</span></div>';
    } else {
      grid = filtered.map(wpLibraryCardHtml).join('');
    }
    let plHtml;
    if (!cfg.playlists.length) {
      plHtml = '<div class="wp-lib-empty"><strong>No playlists yet</strong><span>Create one above to rotate your library wallpapers automatically.</span></div>';
    } else {
      plHtml = cfg.playlists.map((pl) => {
        const count = wpPlaylistItems(pl).length;
        const running = cfg.rotation.running && cfg.rotation.playlistId === pl.id;
        const filterLabel = pl.filter === 'all' ? 'All wallpapers' : pl.filter === 'favorites' ? 'Favorites only' : 'Pinned only';
        return '<div class="wp-pl-card' + (running ? ' is-running' : '') + '" data-pl-id="' + esc(pl.id) + '">' +
          '<div class="wp-pl-icon">' + ico('play') + '</div>' +
          '<div class="wp-pl-body"><div class="wp-pl-name">' + esc(pl.name) + (running ? ' <span class="wg-chip is-accent">Rotating</span>' : '') + '</div>' +
          '<div class="wp-lib-meta">' + filterLabel + ' · ' + count + ' item' + (count === 1 ? '' : 's') + ' · every ' + fmtWpInterval(pl.intervalSec) + '</div></div>' +
          '<div class="wp-pl-actions">' +
          (running
            ? '<button type="button" class="wg-btn is-sm" data-pl-act="stop" data-pl-id="' + esc(pl.id) + '">' + ico('pause') + 'Stop</button>'
            : '<button type="button" class="wg-btn is-sm is-primary" data-pl-act="start" data-pl-id="' + esc(pl.id) + '">' + ico('play') + 'Start</button>') +
          '<button type="button" class="wp-icon-btn is-danger" data-pl-act="delete" data-pl-id="' + esc(pl.id) + '" title="Delete playlist" aria-label="Delete playlist">' + ico('trash') + '</button>' +
          '</div></div>';
      }).join('');
    }
    const filterOpts = [['all', 'All wallpapers'], ['favorites', 'Favorites only'], ['pinned', 'Pinned only']];
    return '' +
      '<section class="wp-card">' +
      '<div class="wp-card-head"><h2 class="wp-card-title">Media Library</h2><span class="wg-chip">' + wpLibrary.length + ' / ' + WP_LIB_MAX + '</span></div>' +
      '<div class="wp-btn-row">' +
      '<input type="file" accept="' + WP_MEDIA_ACCEPT + '" data-wp-lib-file hidden />' +
      '<button type="button" class="wg-btn is-sm is-primary" data-wp-lib-upload>' + ico('plus') + 'Add Media</button>' +
      '</div>' +
      '<div class="wp-seg wp-lib-filter" role="group" aria-label="Library filter">' + filterBtns + '</div>' +
      '<div class="wp-lib-grid">' + grid + '</div>' +
      '<div class="wp-form-hint">Supported: PNG, JPEG, WebP, AVIF, BMP, GIF, MP4, WebM, MOV, MKV, AVI, WMV (decoder support depends on the platform). Up to 64 items; max 30 MB images/GIFs and 400 MB videos. <strong>Optimize</strong> adds a smaller non-destructive copy — images are re-encoded offline up to 1920 px, GIFs are kept as-is, videos use the Windows Media Foundation host when available.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Playlists</h2>' +
      '<div class="wp-pl-form">' +
      '<input type="text" id="wp-pl-name" class="wg-input" maxlength="24" placeholder="Playlist name" aria-label="Playlist name" />' +
      '<select id="wp-pl-filter" class="wg-select" aria-label="Playlist filter">' + filterOpts.map((o) => '<option value="' + o[0] + '">' + o[1] + '</option>').join('') + '</select>' +
      '<div class="wp-pl-interval"><input type="number" id="wp-pl-interval" class="wg-input" min="10" max="86400" step="1" value="60" aria-label="Interval in seconds" /><span>sec</span></div>' +
      '<button type="button" class="wg-btn is-primary is-sm" data-pl-add>' + ico('plus') + 'Create</button>' +
      '</div>' +
      '<div class="wp-form-hint">Interval 10 seconds – 24 hours (86400 s).</div>' +
      '<div class="wp-pl-status" id="wp-rotation-status">' + esc(wpRotationStatusText()) + '</div>' +
      '<div class="wp-pl-list">' + plHtml + '</div>' +
      '<div class="wp-form-hint">Use the stage Previous / Next buttons, the shortcut Ctrl+Alt+Left / Right, or the control-center widget to step manually.</div>' +
      '</section>';
  }

  /* ── Tab 3: Preferences ───────────────────────────────────── */
  function wpTabPreferencesHtml() {
    const cfg = wpCfg;
    const optOpts = [
      ['off', 'Off', 'Live repaint every frame — smooth analog seconds, no clock cache'],
      ['auto', 'Auto', 'Rust governor picks the plan from hardware tier (recommended)'],
      ['low', 'Low Power', '10 FPS effects at 35–45% density, 1 s clock refresh'],
      ['balanced', 'Balanced', '85% effect density, 24–30 FPS, cached clock layer'],
      ['quality', 'Quality', 'Full requested FPS and 100% effect density'],
    ];
    const adOpts = [
      ['auto', 'Auto', 'Step quality down automatically if frames run over budget'],
      ['eco', 'Eco', 'Lower resolution / FPS to save battery and heat'],
      ['quality', 'Quality', 'Full resolution and effects'],
      ['always', 'Always', 'Balanced adaptive cap on every machine (never Legacy)'],
      ['custom', 'Custom', 'Set your own scale, size limits, FPS and HUD cadence'],
    ];
    const presetOpts = [['', '(None)']].concat(wpPresets.map((p) => [p.id, p.name]));
    const sw = cfg.autoSwitch;
    const customFields = cfg.adaptive.mode === 'custom'
      ? '<div class="wp-custom-fields">' +
        wpRangeHtml('adaptive.custom.renderScalePct', 'Render scale', 40, 100, 1, cfg.adaptive.custom.renderScalePct, 'pct') +
        '<div class="wp-form-grid2">' +
        '<div class="wp-form-row"><label class="wp-form-label" for="wp-ad-maxw">Max width (px, 0 = none)</label><input type="number" class="wg-input" id="wp-ad-maxw" min="0" max="7680" step="1" value="' + cfg.adaptive.custom.maxWidth + '" data-wp-text="adaptive.custom.maxWidth" data-wp-num="1" /></div>' +
        '<div class="wp-form-row"><label class="wp-form-label" for="wp-ad-maxh">Max height (px, 0 = none)</label><input type="number" class="wg-input" id="wp-ad-maxh" min="0" max="4320" step="1" value="' + cfg.adaptive.custom.maxHeight + '" data-wp-text="adaptive.custom.maxHeight" data-wp-num="1" /></div>' +
        '</div>' +
        wpRangeHtml('adaptive.custom.fpsCap', 'Adaptive FPS cap', 10, 120, 1, cfg.adaptive.custom.fpsCap, 'int') +
        wpRangeHtml('adaptive.custom.hudRefreshMs', 'HUD refresh floor', 250, 4000, 50, cfg.adaptive.custom.hudRefreshMs, 'ms') +
        wpSwitchHtml('adaptive.custom.crossfade', 'Allow crossfade in custom profile', cfg.adaptive.custom.crossfade) +
        '</div>'
      : '';
    const asModeOpts = [['off', 'Off'], ['system', 'Follow system theme'], ['schedule', 'Day / night schedule']];
    const sp = cfg.smartPause;
    const hasFg = !!(window.splitDesktop && typeof window.splitDesktop.getForegroundApp === 'function');
    return '' +
      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Wallpaper Clock Optimization</h2>' +
      wpOptGridHtml('clockOptimizer', optOpts, cfg.clockOptimizer, true) +
      '<div class="wp-opt-summary" id="wp-opt-summary">' + esc(wpOptimizerSummary()) + '</div>' +
      '<div class="wp-form-hint">The clock is painted on a cached layer and redrawn only when the displayed time changes (once per second with seconds, once per minute without). Static clocks repaint once per second (or once per minute when seconds are hidden).</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Adaptive Governor</h2>' +
      wpOptGridHtml('adaptive.mode', adOpts, cfg.adaptive.mode, true) +
      customFields +
      '<div class="wp-fact-label">Detected hardware</div>' +
      wpFactsHtml() +
      '<div class="wp-opt-summary" id="wp-gov-summary">' + esc(wpGovernorSummary()) + '</div>' +
      wpSwitchHtml('batterySaver', 'Battery saver policy (≤ 25% on battery steps down quality)', cfg.batterySaver) +
      '<div class="wp-form-hint" id="wp-battery-state">' + esc(wpBatterySummary()) + '</div>' +
      '<div class="wp-btn-row"><button type="button" class="wg-btn is-sm" data-wp-act="reclassify">' + ico('refresh') + 'Re-detect hardware</button>' +
      '<button type="button" class="wg-btn is-sm" data-wp-act="reset-adaptive">' + ico('reset') + 'Reset governor</button></div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Playback Behavior</h2>' +
      wpSwitchHtml('smartPause.enabled', 'Smart pause when another app is in front', sp.enabled) +
      '<div class="wp-form-row"><label class="wp-form-label" for="wp-smart-apps">Pause for these apps (comma separated)</label>' +
      '<input type="text" class="wg-input" id="wp-smart-apps" maxlength="400" placeholder="chrome.exe, msedge.exe, Zoom.exe" value="' + esc(sp.apps) + '" data-wp-text="smartPause.apps" /></div>' +
      '<div class="wp-form-hint">' + (hasFg ? 'Uses the Windows desktop bridge to read the foreground window — the wallpaper pauses while a matching app is focused.' : 'Requires the Windows desktop host (foreground-app bridge). In a browser tab or Android the wallpaper simply keeps playing.') + '</div>' +
      '<div class="wp-divider"></div>' +
      wpSwitchHtml('hotkeys', 'Global / in-app hotkeys (Ctrl+Alt+P · M · ← · →)', cfg.hotkeys) +
      '<div class="wp-form-hint">P = pause/resume · M = mute · ←/→ = previous/next wallpaper. In the desktop app the host forwards global shortcuts as wallpaper commands; in a browser they work while the page has focus (browser/OS shortcuts may take precedence).</div>' +
      '<div class="wp-divider"></div>' +
      '<div class="wp-form-row"><span class="wp-form-label">Smart auto-switch</span>' + wpSegHtml('autoSwitch.mode', asModeOpts, sw.mode) + '</div>' +
      (sw.mode === 'off' ? '' :
        '<div class="wp-form-grid2">' +
        wpSelectHtml('autoSwitch.dayPresetId', 'Day preset', presetOpts, sw.dayPresetId, 'data-wp-rerender="0"') +
        wpSelectHtml('autoSwitch.nightPresetId', 'Night preset', presetOpts, sw.nightPresetId, 'data-wp-rerender="0"') +
        '</div>' +
        (sw.mode === 'schedule'
          ? '<div class="wp-form-grid2">' +
            '<div class="wp-form-row"><label class="wp-form-label" for="wp-as-day">Day starts</label><input type="time" class="wg-input" id="wp-as-day" value="' + esc(sw.dayStart) + '" data-wp-text="autoSwitch.dayStart" /></div>' +
            '<div class="wp-form-row"><label class="wp-form-label" for="wp-as-night">Night starts</label><input type="time" class="wg-input" id="wp-as-night" value="' + esc(sw.nightStart) + '" data-wp-text="autoSwitch.nightStart" /></div>' +
            '</div>'
          : '') +
        '<div class="wp-form-hint">Switching applies the visual look of the chosen preset (style, background, effect, colours) and keeps your optimizer, audio and tool preferences. ' + (sw.mode === 'system' ? 'Follows the OS light/dark theme.' : 'Uses local time between the two start times.') + ' Save presets in the section below.</div>') +
      '</section>';
  }

  /* ── Tab 4: Desktop Tools ─────────────────────────────────── */
  function wpTabDesktopHtml() {
    const cfg = wpCfg;
    const dt = cfg.desktopTools;
    const taskbarOpts = [
      ['off', 'Off', 'No taskbar overlay'],
      ['clear', 'Clear', 'Full-width transparent glass bar'],
      ['pill', 'Pill', 'Floating capsule bar'],
      ['split', 'Split', 'Detached left / centre / tray capsules'],
      ['shelf', 'Shelf', 'Compact bottom-left dock'],
      ['prism', 'Prism HUD', 'Iridescent glass edge lighting'],
    ];
    const startOpts = [
      ['off', 'Off', 'No Start Menu preview'],
      ['clear', 'Clear', 'Light frosted panel'],
      ['glass', 'Glass', 'Deep blur with glass highlights'],
      ['prism', 'Prism', 'Gradient prism frame'],
    ];
    const multiOpts = [
      ['per-monitor', 'Per-Monitor', 'Separate rendering for each display'],
      ['duplicate', 'Duplicate', 'Same wallpaper on every display'],
      ['span', 'Span', 'One wallpaper across the virtual desktop'],
    ];
    const rt = wpCurrentRuntime();
    const hudMs = rt ? rt.profile.hudMinRefreshMs : 1000;
    const wheelTargets = WP_WHEEL_TARGETS.map((t) => '<span class="wg-chip">' + ico(t.icon) + t.label + '</span>').join('');
    const dtHostInfo = window.splitDesktop && typeof window.splitDesktop.setDesktopTools === 'function'
      ? 'Host bridge connected — settings sync to the desktop host.'
      : 'Preview-only in this host — settings are saved with your wallpaper config.';
    return '' +
      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Desktop Tools</h2>' +
      '<div class="wp-dt-note">' + esc(wpDesktopToolsNote()) + '</div>' +
      '<div class="wp-form-hint">' + esc(dtHostInfo) + (wpToolsHostMsg ? ' · Host: ' + esc(wpToolsHostMsg) : '') + '</div>' +
      '<div class="wp-btn-row"><button type="button" class="wg-btn is-sm is-primary" data-wp-act="preview-tools">' + ico('expand') + 'Open Fullscreen Tools Preview</button></div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Taskbar Styler</h2>' +
      wpOptGridHtml('desktopTools.taskbar', taskbarOpts, dt.taskbar, true) +
      '<div class="wp-form-hint">Rendered inside the fullscreen / live session. On Windows the preview follows Windows 11 taskbar geometry with acrylic-style glass (Windows 10 uses a clear acrylic approximation); Explorer’s real taskbar is not replaced.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Start Menu</h2>' +
      wpOptGridHtml('desktopTools.startMenu', startOpts, dt.startMenu, true) +
      '<div class="wp-form-hint">Opens from the Start button in the taskbar preview (or a floating launcher when the taskbar is off). Pinned tiles launch desktop targets through the host bridge. Start Menu styling is a Windows 11-style preview.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Live Stats HUD</h2>' +
      wpSwitchHtml('desktopTools.liveHud', 'Show live CPU / RAM / GPU / NET / SSD HUD', dt.liveHud) +
      '<div id="wp-hud-preview">' + wpTelemetrySnapshotHtml() + '</div>' +
      '<div class="wp-form-hint">Refresh is clamped by the adaptive profile (currently ≥ ' + hudMs + ' ms). In a browser only real browser-accessible values are shown (JS heap, network info, WebGL renderer); CPU/GPU load, temperatures and drive SMART data require the Windows desktop host. Unavailable values are labelled “unavailable” — never fabricated.</div>' +
      '<div class="wp-btn-row"><button type="button" class="wg-btn is-sm" data-wp-act="refresh-hud">' + ico('refresh') + 'Refresh reading</button></div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Liquid-Glass Radial App Wheel</h2>' +
      wpSwitchHtml('desktopTools.radialWheel', 'Show radial app wheel in fullscreen / live session', dt.radialWheel) +
      '<div class="wp-chip-row">' + wheelTargets + '</div>' +
      '<div class="wp-form-hint">Five universal defaults: This PC, Browser, Task Manager, Drive D:, Settings. On Windows the host opens the real target; in a browser tab a toast explains that desktop launching needs the desktop app.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Multi-Display Wallpaper</h2>' +
      wpOptGridHtml('desktopTools.multiDisplay', multiOpts, dt.multiDisplay, true) +
      '<div class="wp-form-hint" id="wp-displays-info">' + esc(wpDisplaysText()) + '</div>' +
      '<div class="wp-form-hint">Windows host renders each display (max 2 SDR displays up to 4K verified; beyond that images are downscaled to the profile limit). Per-monitor uses IDesktopWallpaper; Span sets one image across the virtual desktop.</div>' +
      '<div class="wp-btn-row"><button type="button" class="wg-btn is-sm is-primary" data-wp-act="apply-displays">' + ico('monitor') + 'Apply to Displays</button></div>' +
      '</section>';
  }

  /* ── Tab 5: Widgets ───────────────────────────────────────── */
  function wpTabWidgetsHtml() {
    const pack = window.SplitWidgetPack || null;
    const catalog = pack && Array.isArray(pack.catalog) ? pack.catalog : [];
    const cats = [
      ['clocks', 'Clocks'], ['nothing', 'Nothing OS'], ['glass', 'Liquid Glass & System'],
      ['media', 'Audio & Media'], ['performance', 'Performance & Telemetry'],
      ['weather', 'Weather & Time'], ['productivity', 'Productivity'],
    ];
    const canWidgets = Boolean(SC.Widgets && typeof SC.Widgets.has === 'function');
    const starter = WP_STARTER_WIDGETS.filter((id) => canWidgets && SC.Widgets.has(id));
    let catalogHtml = '';
    if (!catalog.length) {
      catalogHtml = '<div class="wp-lib-empty"><strong>Widget pack not loaded</strong><span>Make sure extra-widgets.js and widgets.css are included next to widgets.js.</span></div>';
    } else {
      catalogHtml = cats.map((c) => {
        const items = catalog.filter((w) => w.cat === c[0]);
        if (!items.length) return '';
        return '<div class="wp-wg-cat"><h3 class="wp-fact-label">' + esc(c[1]) + ' <em>' + items.length + '</em></h3><div class="wp-wg-grid">' +
          items.map((w) => {
            const supported = canWidgets && SC.Widgets.has(w.id);
            const onHome = supported && typeof SC.Widgets.isTypeOnHome === 'function' && SC.Widgets.isTypeOnHome(w.id);
            return '<div class="wp-wg-card"><div class="wp-wg-info"><div class="wp-wg-name">' + ico(w.icon || 'grid') + esc(w.name) + '</div><div class="wp-wg-desc">' + esc(w.desc || '') + '</div></div>' +
              '<div class="wp-wg-actions">' +
              '<button type="button" class="wg-btn is-sm" data-wp-act="add-widget" data-widget-id="' + esc(w.id) + '"' + (supported ? '' : ' disabled') + ' title="Add to Widget Board">' + ico('plus') + 'Add</button>' +
              '<button type="button" class="wg-btn is-sm' + (onHome ? ' is-on' : '') + '" data-wp-act="home-widget" data-widget-id="' + esc(w.id) + '"' + (supported ? '' : ' disabled') + ' title="' + (onHome ? 'Shown on Home Screen' : 'Show on Home Screen') + '" aria-pressed="' + (onHome ? 'true' : 'false') + '">' + ico('home') + (onHome ? 'On Home' : 'Home') + '</button>' +
              '</div></div>';
          }).join('') +
          '</div></div>';
      }).join('');
    }
    return '' +
      '<section class="wp-card">' +
      '<div class="wp-card-head"><h2 class="wp-card-title">Lite-Wallpaper Widget Pack</h2><span class="wg-chip is-accent">' + (pack ? pack.count + ' widgets' : 'loading') + '</span></div>' +
      '<div class="wp-form-hint">' + (pack ? esc(pack.source || 'lite-wallpaper') + ' · ' + esc(pack.version || '1.0.0') + ' — all 31 widgets registered into the SPLIT glass board.' : 'Waiting for the widget pack…') + '</div>' +
      '<div class="wp-btn-row">' +
      '<button type="button" class="wg-btn is-sm is-primary" data-wp-act="add-starter"' + (starter.length ? '' : ' disabled') + '>' + ico('plus') + 'Add Starter Pack (' + starter.length + ')</button>' +
      '<button type="button" class="wg-btn is-sm" data-wp-act="open-widget-board">' + ico('grid') + 'Open Widget Board</button>' +
      '</div>' +
      '<div class="wp-form-hint">The starter pack adds ' + starter.length + ' glass widgets (clocks, weather, battery ring, telemetry, media pill, network ping, spotlight, app dock, calendar). Drag, resize and style them on the Widgets board.</div>' +
      '<div class="wp-form-hint">Every widget below has a <strong>Home</strong> button. Home widgets appear on the SPLIT Clock home screen shelf, and can be removed from there or from My Widgets any time. Native Android Clock/Calendar AppWidgets are handled in the Native Widgets panel on the Widgets view.</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<div class="wp-card-head"><h2 class="wp-card-title">Live Telemetry Snapshot</h2><button type="button" class="wg-btn is-sm" data-wp-act="refresh-hud">' + ico('refresh') + 'Refresh</button></div>' +
      '<div id="wp-wg-telemetry">' + wpTelemetrySnapshotHtml() + '</div>' +
      '</section>' +

      '<section class="wp-card">' +
      '<h2 class="wp-card-title">Widget Catalog</h2>' +
      catalogHtml +
      '</section>';
  }

  /* ── Controls render + hydration ──────────────────────────── */
  function wpControlCardsHtml() {
    if (!wpCfg) return '';
    if (wpTab === 'playlists') return wpTabPlaylistsHtml();
    if (wpTab === 'preferences') return wpTabPreferencesHtml();
    if (wpTab === 'desktop') return wpTabDesktopHtml();
    if (wpTab === 'widgets') return wpTabWidgetsHtml();
    return wpTabWallpaperHtml();
  }

  function hydrateWpThumbs(root) {
    qsa('img[data-lib-thumb]', root || document).forEach((img) => {
      const id = img.dataset.libThumb;
      if (!id) return;
      const apply = (url) => {
        if (!url) return;
        if (!img.isConnected || img.dataset.libThumb !== id) return;
        img.src = url;
        img.hidden = false;
        const parent = img.parentElement;
        if (parent) {
          const se = parent.querySelector('.wp-lib-thumb-fallback');
          if (se) se.style.display = 'none';
        }
      };
      if (wpThumbs.has(id)) { apply(wpThumbs.get(id)); return; }
      wpThumbGet(id).then(apply).catch(() => { /* ignore */ });
    });
  }

  /* Draggable / resizable wallpaper clock overlay */
  function wpClockBoxCss(cfg, W, H) {
    if (!cfg || cfg.showClock === false || W <= 0 || H <= 0) return null;
    const a = wpAnchor(cfg.pos, W, H, cfg);
    const cx = a.x, cy = a.y;
    const sizeF = clamp(Number(cfg.size) || 100, 45, 160) / 100;
    if (cfg.style === 'analog') {
      const R = clamp(Math.min(W, H) * 0.235 * sizeF, 42, Math.min(W, H) * 0.42);
      const pad = Math.max(10, R * 0.16);
      const bw = (R + pad) * 2;
      const bh = R * 2 + pad * 2 + (cfg.showDate ? R * 0.44 : 0);
      return { x: cx - bw / 2, y: cy - R - pad, w: bw, h: bh };
    }
    if (cfg.style === 'digital') {
      const fs = clamp(Math.min(H * 0.27, W * 0.2) * sizeF, 30, H * 0.6);
      const bw = Math.min(fs * (cfg.use24 ? 2.75 : 3.5) * (cfg.showSeconds ? 1.24 : 1), W * 0.94);
      const bh = fs * 1.28 + (cfg.showDate ? fs * 0.44 : 0);
      return { x: cx - bw / 2, y: cy - fs * 0.64, w: bw, h: bh };
    }
    let dh = clamp(Math.min(H * 0.24, W * 0.155) * sizeF, 26, H * 0.58);
    const digitCount = cfg.showSeconds ? 6 : 4;
    const colons = cfg.showSeconds ? 2 : 1;
    const calcW = (d) => digitCount * (d * 0.72) + (d * 0.055) * (digitCount - 1) + colons * (d * 0.34);
    let totalW = calcW(dh);
    const maxW = Math.max(80, W * 0.88);
    if (totalW > maxW) { dh *= maxW / totalW; totalW = maxW; }
    const padX = Math.max(14, totalW * 0.055);
    const padY = Math.max(12, dh * 0.16);
    const bw = totalW + padX * 2;
    const bh = dh + padY * 2 + (cfg.showDate ? dh * 0.3 + padY : 0);
    return { x: cx - bw / 2, y: cy - dh / 2 - padY, w: bw, h: bh };
  }

  function updateWpClockDragOverlay() {
    const el = document.getElementById('wp-clock-drag');
    if (!el) return;
    if (!wpCfg || wpCfg.showClock === false || !wpPreview) { el.hidden = true; return; }
    const pr = wpPreview.getBoundingClientRect();
    if (pr.width < 20 || pr.height < 20) { el.hidden = true; return; }
    const box = wpClockBoxCss(wpCfg, pr.width, pr.height);
    if (!box) { el.hidden = true; return; }
    const left = Math.max(0, Math.min(pr.width - 42, box.x));
    const top = Math.max(0, Math.min(pr.height - 34, box.y));
    const width = Math.max(46, Math.min(pr.width - left, box.w));
    const height = Math.max(34, Math.min(pr.height - top, box.h));
    el.hidden = false;
    el.style.left = left.toFixed(1) + 'px';
    el.style.top = top.toFixed(1) + 'px';
    el.style.width = width.toFixed(1) + 'px';
    el.style.height = height.toFixed(1) + 'px';
  }

  function syncWpClockSizeControls() {
    if (!wpControlsEl || !wpCfg) return;
    const rng = qs('[data-wp-range="size"]', wpControlsEl);
    if (rng) rng.value = String(Math.round(wpCfg.size));
    const valEl = qs('[data-wp-val="size"]', wpControlsEl);
    if (valEl) valEl.textContent = fmtWpRange('pct', Math.round(wpCfg.size));
  }

  function wireWpClockDrag() {
    const el = document.getElementById('wp-clock-drag');
    if (!el || el.dataset.wpWired || !wpPreview) return;
    el.dataset.wpWired = '1';
    el.addEventListener('pointerdown', (e) => {
      if (!wpCfg || wpCfg.showClock === false) return;
      if (e.button !== undefined && e.button !== 0) return;
      const resize = !!(e.target.closest && e.target.closest('[data-wp-clock-resize]'));
      const pr = wpPreview.getBoundingClientRect();
      if (pr.width < 10 || pr.height < 10) return;
      const a = wpAnchor(wpCfg.pos, pr.width, pr.height, wpCfg);
      const start = { px: e.clientX, py: e.clientY, fx: a.x / pr.width, fy: a.y / pr.height, size: Number(wpCfg.size) || 100, moved: false };
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      el.classList.add(resize ? 'is-resizing' : 'is-dragging');
      document.body.classList.add('wp-clock-arranging');
      const move = (ev) => {
        const dx = ev.clientX - start.px, dy = ev.clientY - start.py;
        if (Math.abs(dx) + Math.abs(dy) > 1) start.moved = true;
        if (resize) {
          const base = Math.max(140, Math.min(pr.width, pr.height));
          wpCfg.size = Math.round(clamp(start.size + ((dx + dy) * 0.5 / base) * 100, 45, 160));
          syncWpClockSizeControls();
        } else {
          wpCfg.pos = 'custom';
          wpCfg.posX = clamp(start.fx + dx / pr.width, 0.02, 0.98);
          wpCfg.posY = clamp(start.fy + dy / pr.height, 0.02, 0.98);
        }
        wpDirty = true;
        updateWpClockDragOverlay();
      };
      const end = () => {
        try { el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', end);
        el.removeEventListener('pointercancel', end);
        el.classList.remove('is-dragging', 'is-resizing');
        document.body.classList.remove('wp-clock-arranging');
        if (start.moved) {
          saveWpSoon();
          rerenderWpControlsStable();
          updateWpClockDragOverlay();
        }
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    });
    el.addEventListener('dblclick', (e) => {
      if (!wpCfg) return;
      if (e.target.closest && e.target.closest('[data-wp-clock-resize]')) return;
      wpCfg.pos = 'center'; wpCfg.posX = null; wpCfg.posY = null;
      saveWpSoon(); rerenderWpControlsStable(); updateWpClockDragOverlay();
    });
  }

  function renderWpControls() {
    if (!wpControlsEl || !wpCfg) return;
    wpControlsEl.innerHTML = wpControlCardsHtml();
    hydrateWpThumbs(wpControlsEl);
    if (wpTab === 'desktop') loadWpDisplaysInfo();
    updateWpClockDragOverlay();
  }

  function rerenderWpControlsStable() {
    if (!wpControlsEl) return;
    const active = document.activeElement;
    const focusKey = active && active.dataset ? (active.dataset.wpRange || active.dataset.wpSelect || active.dataset.wpToggle || active.dataset.wpColor || active.dataset.wpText || active.dataset.wpSet || '') : '';
    renderWpControls();
    if (focusKey) {
      try {
        const el = qsa('[data-wp-range], [data-wp-select], [data-wp-toggle], [data-wp-color], [data-wp-text], [data-wp-set]', wpControlsEl)
          .find((x) => (x.dataset.wpRange || x.dataset.wpSelect || x.dataset.wpToggle || x.dataset.wpColor || x.dataset.wpText || x.dataset.wpSet) === focusKey);
        if (el) el.focus();
      } catch (e) { /* ignore */ }
    }
  }

  function setWpTab(tab) {
    if (['wallpaper', 'playlists', 'preferences', 'desktop', 'widgets'].indexOf(tab) < 0) tab = 'wallpaper';
    wpTab = tab;
    syncWpTabsUI();
    renderWpControls();
  }
  function syncWpTabsUI() {
    const tabsEl = document.getElementById('wp-tabs');
    if (!tabsEl) return;
    qsa('[data-wp-tab]', tabsEl).forEach((btn) => {
      const on = btn.dataset.wpTab === wpTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  /* ── Live labels / chips / stage buttons ──────────────────── */
  function updateWpStageButtons() {
    if (!wpCfg) return;
    const pauseBtn = document.getElementById('wp-btn-pause');
    if (pauseBtn) {
      const use = pauseBtn.querySelector('use');
      if (use) use.setAttribute('href', (wpPaused || wpSmartPaused) ? '#i-play' : '#i-pause');
      pauseBtn.title = (wpPaused || wpSmartPaused) ? 'Resume wallpaper (Ctrl+Alt+P)' : 'Pause wallpaper (Ctrl+Alt+P)';
      pauseBtn.classList.toggle('is-on', wpPaused || wpSmartPaused);
    }
    const muteBtn = document.getElementById('wp-btn-mute');
    if (muteBtn) {
      const a = wpCfg.audio;
      const muted = !!(a.muted || wpAutoMuteFlags.fullscreen || wpAutoMuteFlags.other);
      const use = muteBtn.querySelector('use');
      if (use) use.setAttribute('href', muted ? '#i-volume-off' : '#i-volume');
      const label = muteBtn.querySelector('span');
      if (label) label.textContent = muted ? 'Unmute Audio' : 'Mute Audio';
      muteBtn.title = (a.muted ? 'Wallpaper audio is muted (Ctrl+Alt+M)' : wpAutoMuteFlags.fullscreen ? 'Auto-muted in fullscreen' : wpAutoMuteFlags.other ? 'Auto-muted while other audio plays' : 'Mute wallpaper audio (Ctrl+Alt+M)');
      muteBtn.classList.toggle('is-on', muted);
    }
    const stopBtn = document.getElementById('wp-btn-stop');
    if (stopBtn) stopBtn.hidden = !wpAppliedMode;
  }

  function wpPreviewStateText() {
    if (!wpCfg) return 'Live Preview';
    if (wpSmartPaused) return 'Smart paused' + (wpSmartPauseApp ? ' · ' + wpSmartPauseApp : '');
    if (wpPaused) return 'Paused';
    if (wpOverlayOpen) return 'Fullscreen Live';
    if (wpActiveMedia.loading) return 'Loading media…';
    if (wpConserving()) return 'Live · Battery saver';
    return 'Live Preview';
  }

  let wpLastHudDomAt = 0;
  function updateWpStatChips() {
    if (!wpCfg) return;
    const rt = wpCurrentRuntime();
    if (!rt) return;
    const p = rt.profile, plan = rt.plan;
    const backend = rt.backend;
    const backendShort = backend === 'rust-wasm' ? 'Rust' : 'JS';
    const tierChip = document.getElementById('wp-chip-tier');
    if (tierChip) {
      tierChip.textContent = rt.tierName + ' · ' + backendShort;
      const f = wpEngineFacts();
      tierChip.title = 'Hardware tier ' + rt.tierName + ' · engine ' + backend +
        (f ? ' · ' + (f.logicalCpus || '?') + ' CPUs · ' + (f.totalRamMb ? Math.round(f.totalRamMb / 1024) + ' GB RAM' : 'RAM unknown') + ' · ' + (f.gpuRenderer || 'GPU unknown') : '');
    }
    const fpsChip = document.getElementById('wp-chip-fps');
    if (fpsChip) {
      const pausedNow = wpPaused || wpSmartPaused || document.hidden;
      fpsChip.textContent = pausedNow ? 'Paused' : (wpMeasuredFps ? wpMeasuredFps + ' FPS' : '-- FPS');
      fpsChip.title = 'Measured paint rate / target ' + p.effectiveFps + ' FPS (' + (wpCfg.fpsCap ? wpCfg.fpsCap + ' cap' : 'Native cap') + ')';
    }
    const statsEl = document.getElementById('wp-stats');
    if (statsEl) {
      const dims = wpLastPaintW && wpLastPaintH ? wpLastPaintW + '×' + wpLastPaintH : '—';
      const clockTxt = plan.cacheClockLayer ? 'cached ' + (plan.clockRefreshMs >= 60000 ? '60s' : (plan.clockRefreshMs / 1000) + 's') : 'live';
      const fxTxt = wpCfg.effect === 'none' ? 'off' : plan.effectFps + 'fps@' + plan.effectDensityPct + '%';
      statsEl.textContent = (backend === 'rust-wasm' ? 'Rust WASM' : 'JS fallback') + ' · ' + rt.tierName + ' · ' + p.effectiveFps + ' fps target · ' + dims + ' · clock ' + clockTxt + ' · fx ' + fxTxt + (rt.conserving ? ' · battery saver' : '') + (wpActiveMedia.kind === 'video' && wpCfg.bgType === 'media' ? ' · video ' + (wpCfg.audio.muted ? 'muted' : 'sound') : '');
      statsEl.title = 'Shared Rust core: profile scale ' + p.renderScalePct + '%' + (p.maxWidth ? ', max ' + p.maxWidth + '×' + p.maxHeight : '') + ' · governor step ' + wpGovernor.level + '/3' + (wpRenderer.lastInfo ? ' · last frame ' + wpRenderer.lastInfo.costMs.toFixed(2) + ' ms' : '');
    }
    const stateEl = document.getElementById('wp-preview-state');
    if (stateEl) stateEl.textContent = wpPreviewStateText();
    const audioEl = document.getElementById('wp-audio-state');
    if (audioEl) audioEl.textContent = wpAudioStateText();
    const optEl = document.getElementById('wp-opt-summary');
    if (optEl) optEl.textContent = wpOptimizerSummary();
    const govEl = document.getElementById('wp-gov-summary');
    if (govEl) govEl.textContent = wpGovernorSummary();
    const batEl = document.getElementById('wp-battery-state');
    if (batEl) batEl.textContent = wpBatterySummary();
    const rotEl = document.getElementById('wp-rotation-status');
    if (rotEl) rotEl.textContent = wpRotationStatusText();
    const dispEl = document.getElementById('wp-displays-info');
    if (dispEl && wpDesktopDisplays) dispEl.textContent = wpDisplaysText();
    const now = Date.now();
    const hudEvery = Math.max(500, p.hudMinRefreshMs || 1000);
    if (now - wpLastHudDomAt >= hudEvery) {
      const hud = document.getElementById('wp-hud-preview');
      if (hud && wpTab === 'desktop') { hud.innerHTML = wpTelemetrySnapshotHtml(); wpLastHudDomAt = now; }
    }
    updateWpStageButtons();
  }

  /* ── Presets ──────────────────────────────────────────────── */
  function seedWpPresets() {
    const base = defaultWpConfig();
    const p1 = {
      id: uid('wp'), name: 'Midnight Flip', createdAt: Date.now(),
      config: normalizeWpConfig(Object.assign({}, base, {
        style: 'flip', bgType: 'scene', bg: 'midnight', effect: 'snow', density: 55,
        pos: 'center', size: 100, plateOpacity: 0.22, accent: '#7fb2ff', clockColor: '#f4f6ff',
        showDate: true, showSeconds: true, use24: true,
      })),
    };
    const p2 = {
      id: uid('wp'), name: 'Aurora Glass', createdAt: Date.now() + 1,
      config: normalizeWpConfig(Object.assign({}, base, {
        style: 'digital', bgType: 'scene', bg: 'aurora', effect: 'aurora', density: 60,
        pos: 'center', size: 98, plateOpacity: 0.12, accent: '#5ef2c4', clockColor: '#f2fffb',
        showDate: true, showSeconds: true, use24: true,
      })),
    };
    wpPresets = [p1, p2];
    LS.set(WP_PRESET_KEY, wpPresets);
  }
  function loadWpPresets() {
    let raw = null;
    try { raw = localStorage.getItem(WP_PRESET_KEY); } catch (e) { raw = null; }
    if (raw == null) { seedWpPresets(); return; }
    const parsed = LS.get(WP_PRESET_KEY, null);
    if (!Array.isArray(parsed)) { seedWpPresets(); return; }
    wpPresets = parsed.filter((p) => p && typeof p === 'object' && p.name).map((p) => ({
      id: p.id || uid('wp'),
      name: String(p.name).slice(0, 40),
      createdAt: Number(p.createdAt) || Date.now(),
      config: normalizeWpConfig(p.config),
    }));
  }
  function saveWpPresets() { LS.set(WP_PRESET_KEY, wpPresets); }

  function renderWpPresets() {
    if (!wpPresetsEl || !wpCfg) return;
    if (!wpPresets.length) {
      wpPresetsEl.innerHTML = '<div class="wp-empty-presets">No saved presets yet. Tune the controls above and press <strong>Save Current</strong> to keep a look.</div>';
      return;
    }
    const cur = JSON.stringify(wpCfg);
    wpPresetsEl.innerHTML = wpPresets.map((p) => {
      const c = normalizeWpConfig(p.config);
      const effLabel = (WP_EFFECTS.find((e) => e.id === c.effect) || {}).label || c.effect;
      const styleLabel = c.style === 'flip' ? 'Flip' : c.style === 'digital' ? 'Digital' : 'Analog';
      let bgLabel;
      if (c.bgType === 'media') {
        const it = wpLibrary.find((x) => x.id === c.activeMediaId);
        bgLabel = it ? it.name : 'Missing media';
      } else if (c.bgType === 'image') bgLabel = c.imageName || 'Custom image';
      else bgLabel = (WP_SCENES[c.bg] || {}).label || c.bg;
      const timeTxt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !c.use24 });
      return '<div class="wp-preset-card' + (JSON.stringify(normalizeWpConfig(c)) === cur ? ' is-active' : '') + '" data-preset-id="' + esc(p.id) + '">' +
        '<div class="wp-preset-thumb"><canvas></canvas><span>' + esc(timeTxt) + '</span></div>' +
        '<div><div class="wp-preset-name">' + esc(p.name) + '</div>' +
        '<div class="wp-preset-meta">' + esc(styleLabel) + ' · ' + esc(bgLabel) + ' · ' + esc(String(effLabel).split(' — ')[0]) + '</div></div>' +
        '<div class="wp-preset-actions">' +
        '<button type="button" class="wg-btn is-primary" data-preset-act="load">Load</button>' +
        '<button type="button" class="wg-btn is-danger" data-preset-act="delete">Delete</button>' +
        '</div></div>';
    }).join('');
    requestAnimationFrame(() => {
      qsa('.wp-preset-card', wpPresetsEl).forEach((card) => {
        const p = wpPresets.find((x) => x.id === card.dataset.presetId);
        const canvas = qs('canvas', card);
        if (!p || !canvas) return;
        const f = fitCanvas(canvas);
        if (!f) return;
        const c = normalizeWpConfig(p.config);
        const mediaMatch = c.bgType === 'media' && wpActiveMedia.ready && c.activeMediaId === wpActiveMedia.id;
        try {
          paintWallpaper(f.ctx, f.w, f.h, 0, c, {
            snapshot: true, imageEl: wpImageEl, now: new Date(),
            mediaEl: mediaMatch ? wpActiveMedia.el : null, mediaKind: mediaMatch ? wpActiveMedia.kind : '',
          });
        } catch (e) { /* ignore thumbnail errors */ }
      });
    });
  }

  function addWpPreset() {
    if (!wpCfg) return;
    const input = document.getElementById('wp-preset-name');
    const name = (input && input.value.trim()) || ('Preset ' + (wpPresets.length + 1));
    if (wpPresets.length >= 24) { setWpMessage('Preset limit reached (24). Delete one before saving another.', 'is-warn'); return; }
    const preset = { id: uid('wp'), name: name.slice(0, 28), createdAt: Date.now(), config: cloneConfig(wpCfg) };
    wpPresets.push(preset);
    saveWpPresets();
    if (input) input.value = '';
    wpActivePresetId = preset.id;
    renderWpPresets();
    if (wpTab === 'preferences') rerenderWpControlsStable();
    toast('Preset "' + preset.name + '" saved');
  }

  function loadWpPreset(id) {
    const p = wpPresets.find((x) => x.id === id);
    if (!p) return;
    wpCfg = normalizeWpConfig(cloneConfig(p.config));
    if (wpCfg.bgType === 'image' && !wpImageEl) {
      wpCfg.bgType = 'scene';
      setWpMessage('This preset used a quick background image that is no longer stored — scene background restored.', 'is-warn');
    }
    if (wpCfg.bgType === 'media') {
      const item = wpLibrary.find((x) => x.id === wpCfg.activeMediaId);
      if (!item) {
        wpCfg.bgType = 'scene';
        setWpMessage('This preset used a library wallpaper that is no longer stored — scene background restored.', 'is-warn');
      } else {
        wpCrossfadePending = true;
      }
    }
    wpPlanCache = { key: '', plan: null };
    wpActivePresetId = p.id;
    saveWpNow();
    if (wpCfg.bgType === 'media') loadActiveMedia();
    else { wpUnloadMedia(); }
    rerenderWpControlsStable();
    renderWpPresets();
    if (wpOverlayOpen) setLiveBadge('Live Wallpaper · ' + p.name);
    toast('Loaded preset "' + p.name + '"');
  }

  function deleteWpPreset(id) {
    const idx = wpPresets.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const name = wpPresets[idx].name;
    wpPresets.splice(idx, 1);
    saveWpPresets();
    if (wpCfg) {
      let changed = false;
      if (wpCfg.autoSwitch.dayPresetId === id) { wpCfg.autoSwitch.dayPresetId = ''; changed = true; }
      if (wpCfg.autoSwitch.nightPresetId === id) { wpCfg.autoSwitch.nightPresetId = ''; changed = true; }
      if (changed) saveWpSoon();
    }
    renderWpPresets();
    if (wpTab === 'preferences') rerenderWpControlsStable();
    toast('Deleted preset "' + name + '"');
  }

  /* ── Config save / side-effects ───────────────────────────── */
  function setWpSaveState(text) {
    const el = document.getElementById('wp-save-state');
    if (el) el.textContent = text;
  }
  function setWpMessage(text, cls) {
    const el = document.getElementById('wp-apply-msg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.remove('is-ok', 'is-warn', 'is-bad');
    if (cls) el.classList.add(cls);
  }
  function setApplyLabel() {
    const el = document.getElementById('wp-apply-label');
    if (!el) return;
    const host = wpHostKind();
    el.textContent = host === 'desktop' ? 'Set Desktop Wallpaper' : host === 'android' ? 'Apply Live Wallpaper' : 'Apply Wallpaper';
  }

  function wpAfterConfigChange() {
    if (!wpCfg) return;
    wpPlanCache = { key: '', plan: null };
    syncWpMediaPlayback();
    applyWpAudioState();
    wpDirty = true;
    scheduleWpDesktopToolsSync();
    if (wallpaperInitialized) {
      updateWpStatChips();
      if (wpOverlayOpen) scheduleWpToolsRefresh();
      if (wpPaused || wpSmartPaused) triggerWpSinglePaint();
      else ensureWallpaperLoop();
    }
  }
  function scheduleWpDesktopToolsSync() {
    if (!wpCfg || !window.splitDesktop || typeof window.splitDesktop.setDesktopTools !== 'function') return;
    clearTimeout(wpToolsSyncTimer);
    wpToolsSyncTimer = setTimeout(async () => {
      wpToolsSyncTimer = 0;
      if (!wpCfg || !window.splitDesktop || typeof window.splitDesktop.setDesktopTools !== 'function') return;
      try {
        const res = await window.splitDesktop.setDesktopTools(cloneConfig(wpCfg.desktopTools));
        const out = parseBridgeResult(res, '');
        if (out.message) {
          wpToolsHostMsg = out.message;
          const el = wpToolsHostMsg && wpTab === 'desktop' ? null : null;
          if (el) el.textContent = out.message;
        }
      } catch (e) { /* ignore */ }
    }, 450);
  }

  function saveWpSoon() {
    if (!wpCfg) return;
    setWpSaveState('Saving…');
    clearTimeout(wpSaveTimer);
    wpSaveTimer = setTimeout(() => {
      wpSaveTimer = 0;
      LS.set(WP_CONFIG_KEY, wpCfg);
      setWpSaveState('Saved');
      syncPresetActive();
    }, 220);
    wpAfterConfigChange();
  }
  function saveWpNow() {
    if (!wpCfg) return;
    clearTimeout(wpSaveTimer); wpSaveTimer = 0;
    LS.set(WP_CONFIG_KEY, wpCfg);
    setWpSaveState('Saved');
    syncPresetActive();
    wpAfterConfigChange();
  }
  function syncPresetActive() {
    if (!wpPresetsEl || !wpCfg) return;
    const cur = JSON.stringify(wpCfg);
    qsa('.wp-preset-card', wpPresetsEl).forEach((card) => {
      const p = wpPresets.find((x) => x.id === card.dataset.presetId);
      card.classList.toggle('is-active', Boolean(p && JSON.stringify(normalizeWpConfig(p.config)) === cur));
    });
  }

  /* ── Controls event wiring ────────────────────────────────── */
  function wpApplySeg(key, val, segEl) {
    if (!wpCfg) return;
    wpSetPath(wpCfg, key, val);
    saveWpSoon();
    const needsRerender = key === 'adaptive.mode' || key === 'autoSwitch.mode' || key === 'clockOptimizer' ||
      key.indexOf('desktopTools.') === 0;
    if (needsRerender) {
      renderWpControls();
    } else if (segEl && segEl.parentElement) {
      qsa('[data-wp-seg]', segEl.parentElement).forEach((b) => b.classList.toggle('is-active', b === segEl));
    }
    if (key.indexOf('desktopTools.') === 0) { if (wpOverlayOpen) renderWpLiveTools(); syncWpToolsHost(); }
  }

  function wireWpControls() {
    if (!wpControlsEl) return;
    const getFileInput = (sel) => qs(sel || '[data-wp-file]', wpControlsEl);

    wpControlsEl.addEventListener('click', async (e) => {
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      const tabLink = t.closest('[data-wp-tab-link]');
      if (tabLink) { setWpTab(tabLink.dataset.wpTabLink); return; }

      const styleBtn = t.closest('[data-wp-style]');
      if (styleBtn) {
        wpCfg.style = styleBtn.dataset.wpStyle;
        saveWpSoon(); rerenderWpControlsStable(); return;
      }
      const bgBtn = t.closest('[data-wp-bg]');
      if (bgBtn) {
        wpCfg.bgType = 'scene';
        wpCfg.bg = bgBtn.dataset.wpBg;
        saveWpSoon(); rerenderWpControlsStable(); return;
      }
      if (t.closest('[data-wp-bg-clear]')) {
        wpClearActiveMedia();
        rerenderWpControlsStable();
        setWpMessage('Media background stopped — scene background active.', '');
        return;
      }
      const posBtn = t.closest('[data-wp-pos]');
      if (posBtn) {
        wpCfg.pos = posBtn.dataset.wpPos;
        wpCfg.posX = null; wpCfg.posY = null;
        saveWpSoon(); rerenderWpControlsStable();
        updateWpClockDragOverlay();
        return;
      }
      const tog = t.closest('[data-wp-toggle]');
      if (tog) {
        const key = tog.dataset.wpToggle;
        const next = !wpGetPath(wpCfg, key);
        wpSetPath(wpCfg, key, next);
        tog.classList.toggle('is-on', next);
        saveWpSoon();
        if (key === 'showClock') updateWpClockDragOverlay();
        if (key === 'audio.muted' || key === 'audio.autoMuteFullscreen' || key === 'audio.autoMuteOther') applyWpAudioState();
        if (key === 'smartPause.enabled' && !next && wpSmartPaused) wpSmartPausedBy('');
        if (key === 'smartPause.enabled' && next) checkWpSmartPause();
        if (key.indexOf('desktopTools.') === 0) { if (wpOverlayOpen) renderWpLiveTools(); syncWpToolsHost(); }
        return;
      }
      if (t.closest('[data-wp-upload]')) {
        const input = getFileInput('[data-wp-file]');
        if (input) input.click();
        return;
      }
      if (t.closest('[data-wp-lib-upload]')) {
        const input = getFileInput('[data-wp-lib-file]');
        if (input) input.click();
        return;
      }
      if (t.closest('[data-wp-use-image]')) {
        if (wpImageEl) {
          wpCfg.bgType = 'image';
          saveWpSoon(); rerenderWpControlsStable();
        } else {
          const input = getFileInput('[data-wp-file]');
          if (input) input.click();
        }
        return;
      }
      if (t.closest('[data-wp-remove-image]')) {
        wpDeleteStoredImage();
        setWpImage(null, null);
        if (wpCfg.bgType === 'image') wpCfg.bgType = 'scene';
        wpCfg.imageName = '';
        saveWpNow(); rerenderWpControlsStable(); renderWpPresets();
        setWpMessage('Quick background image removed. Scene gradient restored.', '');
        return;
      }
      const libFilter = t.closest('[data-wp-lib-filter]');
      if (libFilter) {
        wpCfg.libraryFilter = libFilter.dataset.wpLibFilter;
        saveWpSoon();
        renderWpControls();
        return;
      }
      const libAct = t.closest('[data-lib-act]');
      if (libAct) {
        const id = libAct.dataset.mediaId;
        const act = libAct.dataset.libAct;
        if (act === 'activate') {
          await setActiveMedia(id);
          rerenderWpControlsStable();
          setWpMessage('Active wallpaper: ' + ((wpLibrary.find((x) => x.id === id) || {}).name || 'media'), 'is-ok');
        } else if (act === 'favorite') {
          toggleWpLibraryFlag(id, 'favorite');
          setWpMessage('Favorites updated.', '');
        } else if (act === 'pin') {
          toggleWpLibraryFlag(id, 'pinned');
          setWpMessage('Pinned items updated.', '');
        } else if (act === 'optimize') {
          await optimizeWpLibraryItem(id);
        } else if (act === 'delete') {
          await deleteWpLibraryItem(id);
        }
        return;
      }
      if (t.closest('[data-pl-add]')) { addWpPlaylist(); return; }
      const plAct = t.closest('[data-pl-act]');
      if (plAct) {
        const id = plAct.dataset.plId;
        const act = plAct.dataset.plAct;
        if (act === 'start') await startWpPlaylist(id);
        else if (act === 'stop') stopWpPlaylist(false);
        else if (act === 'delete') deleteWpPlaylist(id);
        return;
      }
      const seg = t.closest('[data-wp-seg]');
      if (seg) {
        wpApplySeg(seg.dataset.wpSeg, seg.dataset.wpSegVal, seg);
        return;
      }
      const actBtn = t.closest('[data-wp-act]');
      if (actBtn) {
        const act = actBtn.dataset.wpAct;
        if (act === 'reset-adjust') {
          wpCfg.adjust = defaultWpConfig().adjust;
          saveWpSoon(); renderWpControls();
          setWpMessage('Picture adjustments reset.', '');
        } else if (act === 'reset-clock-pos') {
          wpCfg.pos = 'center'; wpCfg.posX = null; wpCfg.posY = null;
          saveWpNow(); renderWpControls();
          updateWpClockDragOverlay();
          setWpMessage('Wallpaper clock centered.', '');
        } else if (act === 'reset-adaptive') {
          wpCfg.adaptive = defaultWpConfig().adaptive;
          wpGovernor.level = 0; wpGovernor.overloadMs = 0; wpGovernor.calmMs = 0;
          saveWpSoon(); renderWpControls();
          setWpMessage('Adaptive governor reset.', '');
        } else if (act === 'reclassify') {
          wpDesktopFactsLoaded = false;
          await loadWpDesktopFacts();
          const eng = wpEngine();
          if (eng && typeof eng.setFacts === 'function' && !(window.splitDesktop && window.splitDesktop.isDesktop)) {
            try { eng.classifyTier({}); } catch (err) { /* ignore */ }
          }
          wpPlanCache = { key: '', plan: null };
          updateWpStatChips();
          renderWpControls();
          toast('Hardware re-detected: ' + wpTierName() + ' tier');
        } else if (act === 'preview-tools') {
          openWpOverlay('preview');
        } else if (act === 'apply-displays') {
          applyWallpaper();
        } else if (act === 'add-starter') {
          if (SC.Widgets && typeof SC.Widgets.addMany === 'function') {
            const ids = WP_STARTER_WIDGETS.filter((id) => SC.Widgets.has(id));
            const added = SC.Widgets.addMany(ids);
            toast('Added ' + (added ? added.length : ids.length) + ' starter widgets to the board');
          } else toast('Widget system is not available');
        } else if (act === 'add-widget') {
          const id = actBtn.dataset.widgetId;
          if (id && SC.Widgets && typeof SC.Widgets.add === 'function' && SC.Widgets.has(id)) {
            const w = SC.Widgets.add(id);
            toast(w ? 'Added widget to the board' : 'Could not add widget');
          }
        } else if (act === 'home-widget') {
          const id = actBtn.dataset.widgetId;
          if (id && SC.Widgets && typeof SC.Widgets.has === 'function' && SC.Widgets.has(id)) {
            const typesHome = typeof SC.Widgets.isTypeOnHome === 'function' && SC.Widgets.isTypeOnHome(id);
            if (typesHome) {
              const list = typeof SC.Widgets.homeWidgets === 'function' ? SC.Widgets.homeWidgets() : [];
              const entry = list.find((x) => x.type === id);
              if (entry && typeof SC.Widgets.home === 'function') SC.Widgets.home(entry.uid, false);
              toast('Removed from Home Screen');
            } else {
              const w = typeof SC.Widgets.addHome === 'function' ? SC.Widgets.addHome(id) : null;
              toast(w ? 'Added to Home Screen' : 'Could not add widget to Home Screen');
            }
            try { rerenderWpControlsStable(); } catch (err) { /* ignore */ }
          }
        } else if (act === 'open-widget-board') {
          const nav = document.querySelector('.nav-btn[data-nav="widgets"]');
          if (nav) nav.click();
        } else if (act === 'refresh-hud') {
          if (window.SplitTelemetry && typeof window.SplitTelemetry.refresh === 'function') window.SplitTelemetry.refresh();
          wpLastHudDomAt = 0;
          updateWpStatChips();
          const hud = document.getElementById('wp-hud-preview');
          if (hud) hud.innerHTML = wpTelemetrySnapshotHtml();
          const wgT = document.getElementById('wp-wg-telemetry');
          if (wgT) wgT.innerHTML = wpTelemetrySnapshotHtml();
          if (wpOverlayOpen) refreshWpLiveHud();
        }
        return;
      }
    });

    wpControlsEl.addEventListener('input', (e) => {
      const rng = e.target.closest('[data-wp-range]');
      if (rng) {
        const key = rng.dataset.wpRange;
        const v = Number(rng.value);
        if (!isFinite(v)) return;
        wpSetPath(wpCfg, key, v);
        const valEl = qs('[data-wp-val="' + key + '"]', wpControlsEl);
        if (valEl) {
          const fmt = rng.dataset.wpFmt || (key === 'plateOpacity' ? 'pct01' : (key === 'size' || key === 'density' ? 'pct' : ''));
          valEl.textContent = fmtWpRange(fmt, v);
        }
        saveWpSoon();
        if (key === 'size') updateWpClockDragOverlay();
        return;
      }
      const col = e.target.closest('[data-wp-color]');
      if (col) {
        wpCfg[col.dataset.wpColor] = col.value;
        saveWpSoon();
        return;
      }
      const txt = e.target.closest('[data-wp-text]');
      if (txt) {
        const key = txt.dataset.wpText;
        let val = txt.value;
        if (txt.dataset.wpNum === '1') val = Math.max(0, Math.round(Number(val) || 0));
        wpSetPath(wpCfg, key, val);
        wpDirty = true;
        saveWpSoon();
        return;
      }
    });

    wpControlsEl.addEventListener('change', async (e) => {
      const fileInput = e.target.closest('[data-wp-file]');
      if (fileInput) {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) await handleWpUpload(file);
        return;
      }
      const libInput = e.target.closest('[data-wp-lib-file]');
      if (libInput) {
        const file = libInput.files && libInput.files[0];
        libInput.value = '';
        if (file) await handleWpLibraryUpload(file);
        return;
      }
      const sel = e.target.closest('[data-wp-select]');
      if (sel) {
        wpCfg.effect = sel.value;
        saveWpSoon();
        rerenderWpControlsStable();
        return;
      }
      const setSel = e.target.closest('[data-wp-set]');
      if (setSel) {
        const key = setSel.dataset.wpSet;
        let val = setSel.value;
        if (key === 'fpsCap' || key === 'crossfadeMs') val = Number(val);
        wpSetPath(wpCfg, key, val);
        saveWpSoon();
        if (setSel.dataset.wpRerender === '1' || key === 'adaptive.mode' || key === 'autoSwitch.mode' || key.indexOf('desktopTools.') === 0) {
          renderWpControls();
          if (wpOverlayOpen) renderWpLiveTools();
        }
        return;
      }
      const col = e.target.closest('[data-wp-color]');
      if (col) { wpCfg[col.dataset.wpColor] = col.value; saveWpSoon(); }
    });
  }

  async function handleWpUpload(file) {
    if (!file || (file.type && file.type.indexOf('image/') !== 0)) {
      setWpMessage('Please choose an image file (PNG, JPEG, WebP or GIF).', 'is-bad');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setWpMessage('That image is larger than 30 MB. Choose a smaller image.', 'is-bad');
      return;
    }
    setWpMessage('Processing background image…', '');
    try {
      const raw = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read the image file'));
        reader.readAsDataURL(file);
      });
      const dataUrl = await downscaleWpDataUrl(raw, 2560, 0.9, 'image/jpeg');
      const img = await loadImageElement(dataUrl);
      const stored = await wpStoreImage(dataUrl);
      setWpImage(dataUrl, img);
      wpCfg.bgType = 'image';
      wpCfg.imageName = file.name || 'custom image';
      saveWpNow();
      rerenderWpControlsStable();
      renderWpPresets();
      setWpMessage('Background image ready' + (stored ? ' and saved for future sessions.' : ' for this session (persistent storage is unavailable in this browser).'), stored ? 'is-ok' : 'is-warn');
    } catch (err) {
      setWpMessage('Image could not be used: ' + ((err && err.message) || err), 'is-bad');
    }
  }

  function downscaleWpDataUrl(dataUrl, maxDim, quality, mime) {
    return loadImageElement(dataUrl).then((img) => {
      const iw = img.naturalWidth || img.width || 1;
      const ih = img.naturalHeight || img.height || 1;
      const sc = Math.min(1, maxDim / Math.max(iw, ih));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(iw * sc));
      c.height = Math.max(1, Math.round(ih * sc));
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable');
      if (mime === 'image/jpeg') { ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL(mime || 'image/jpeg', quality || 0.9);
    });
  }

  /* ── Host bridge helpers & native rows ────────────────────── */
  function parseBridgeResult(res, fallback) {
    if (res && typeof res === 'object') return { ok: res.ok !== false, message: res.message || fallback || '', live: res.live };
    if (typeof res === 'string') {
      const s = res.trim();
      if (s.charAt(0) === '{') {
        try {
          const o = JSON.parse(s);
          if (o && typeof o === 'object') return { ok: o.ok !== false, message: o.message || fallback || '', live: o.live };
        } catch (e) { /* plain text */ }
      }
      return { ok: true, message: s || fallback || '' };
    }
    return { ok: true, message: fallback || '' };
  }

  function wpHostKind() {
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.applyLiveWallpaper === 'function') return 'android';
      if (window.splitDesktop && window.splitDesktop.isDesktop) return 'desktop';
    } catch (e) { /* ignore */ }
    return 'web';
  }

  function renderNativeRow() {
    if (!wpNativeRow || !wpCfg) return;
    const host = wpHostKind();
    if (host === 'desktop') {
      const live = wpDesktopPref.liveWindow === true;
      wpNativeRow.innerHTML =
        '<span class="wg-chip is-accent">Windows Desktop</span>' +
        '<span class="wg-switch-wrap"><button type="button" class="wg-switch' + (live ? ' is-on' : '') + '" data-wp-desktop-live role="switch" aria-label="Live desktop window"></button>Live desktop window (experimental)</span>' +
        '<p class="wp-native-note">Apply renders the live wallpaper at your display resolution(s) and sets it as your Windows desktop background. The optional live desktop window animates the clock behind your icons; if Windows blocks embedding, the static rendered wallpaper stays active.</p>';
      return;
    }
    if (host === 'android') {
      wpNativeRow.innerHTML =
        '<span class="wg-chip is-accent">Android Live Wallpaper</span>' +
        '<button type="button" class="wg-btn is-sm" data-wp-android-static>Set Static Wallpaper</button>' +
        '<p class="wp-native-note">Apply opens Android&rsquo;s live wallpaper picker — choose <strong>SPLIT Flip Clock</strong> and confirm. This runs as a native Android live wallpaper service, so it keeps animating on your home screen even when the app is closed.</p>';
      return;
    }
    wpNativeRow.innerHTML = '';
  }

  function updateHostUI() {
    const host = wpHostKind();
    if (wpHostChip) wpHostChip.textContent = host === 'desktop' ? 'Windows Desktop' : host === 'android' ? 'Android Native' : 'Web Session';
    setApplyLabel();
    renderNativeRow();
    updateWpStageButtons();
  }

  /* ── Fullscreen live overlay ──────────────────────────────── */
  let wpWheelOpen = false;
  let wpToolsSig = '';
  let wpLiveHudAt = 0, wpTelemetryPullAt = 0;

  function setLiveBadge(text) {
    const b = wpOverlay ? qs('#wp-live-badge', wpOverlay) : null;
    if (b) b.textContent = text;
  }
  function ensureWpOverlay() {
    if (wpOverlay) return;
    wpOverlay = document.createElement('div');
    wpOverlay.className = 'wp-live';
    wpOverlay.id = 'wp-live';
    wpOverlay.hidden = true;
    wpOverlay.innerHTML =
      '<canvas class="wp-live-canvas" aria-label="Live wallpaper fullscreen"></canvas>' +
      '<div class="wp-live-ui">' +
      '<span class="wp-live-badge" id="wp-live-badge">Live Wallpaper</span>' +
      '<button type="button" class="wg-btn is-sm" data-wp-live-close>Exit (Esc)</button>' +
      '</div>' +
      '<div class="wp-dt-layer wp-live-tools" data-wp-tools></div>';
    document.body.appendChild(wpOverlay);
    wpOverlayCanvas = qs('canvas', wpOverlay);
    wpOverlay.addEventListener('click', (e) => {
      if (e.target.closest('[data-wp-live-close]')) { closeWpOverlay(); return; }
      wpToolsClickHandler(e);
    });
  }
  function openWpOverlay(mode) {
    ensureWpOverlay();
    wpOverlayOpen = true;
    wpOverlay.hidden = false;
    document.body.classList.add('wp-live-active');
    wpStartMenuOpen = false; wpWheelOpen = false;
    wpToolsSig = '';
    if (mode === 'applied') wpAppliedMode = 'overlay';
    setLiveBadge(mode === 'applied' ? 'Live Wallpaper · Running in this session' : 'Live Preview');
    renderWpLiveTools();
    refreshWpLiveHud(true);
    refreshWpLiveClock();
    wpRefreshAutoMute();
    updateWpStageButtons();
    updateWpStatChips();
    wpDirty = true;
    wpFpsMark = 0; wpFramesPainted = 0;
    ensureWallpaperLoop();
  }
  function closeWpOverlay() {
    if (!wpOverlayOpen) return;
    wpOverlayOpen = false;
    wpStartMenuOpen = false; wpWheelOpen = false;
    if (wpOverlay) wpOverlay.hidden = true;
    document.body.classList.remove('wp-live-active');
    if (wpAppliedMode === 'overlay') wpAppliedMode = '';
    wpRefreshAutoMute();
    updateWpStageButtons();
    updateWpStatChips();
    wpDirty = true;
    ensureWallpaperLoop();
  }

  /* ── Desktop Tools layer (Taskbar / Start / HUD / Wheel) ──── */
  function wpLiveToolsEnabled() {
    if (!wpCfg) return false;
    const dt = wpCfg.desktopTools;
    return dt.taskbar !== 'off' || dt.startMenu !== 'off' || dt.liveHud || dt.radialWheel;
  }
  function wpToolsLayer() {
    if (wpOverlay && wpOverlayOpen) return qs('.wp-live-tools', wpOverlay);
    if (wpStandalone && wpStandaloneToolsRoot) return wpStandaloneToolsRoot;
    return null;
  }
  function wpTrayClockText() {
    const now = new Date();
    const use24 = wpCfg ? wpCfg.use24 !== false : getUse24();
    const h24 = now.getHours(), m = pad2(now.getMinutes());
    if (use24) return pad2(h24) + ':' + m;
    return ((h24 % 12) || 12) + ':' + m + ' ' + (h24 >= 12 ? 'PM' : 'AM');
  }
  function wpTrayDateText() {
    try { return new Date().toLocaleDateString([], { month: 'short', day: 'numeric' }); } catch (e) { return ''; }
  }
  function refreshWpLiveClock() {
    qsa('[data-wp-tray-clock]').forEach((el) => { const t = wpTrayClockText(); if (el.textContent !== t) el.textContent = t; });
    qsa('[data-wp-tray-date]').forEach((el) => { const t = wpTrayDateText(); if (el.textContent !== t) el.textContent = t; });
  }

  function wpHudValues() {
    let s = null;
    try { if (window.SplitTelemetry && typeof window.SplitTelemetry.get === 'function') s = window.SplitTelemetry.get(); } catch (e) { s = null; }
    const fmtPct = (v) => (v == null || !isFinite(v)) ? '—' : Math.round(v) + '%';
    const cpu = fmtPct(s && s.cpuPct);
    const ram = s && s.ramPct != null ? Math.round(s.ramPct) + '%' : '—';
    const ramSub = s && s.ramUsedMb != null && s.ramTotalMb != null ? fmtWpBytes(s.ramUsedMb * 1048576) + ' / ' + fmtWpBytes(s.ramTotalMb * 1048576) : ((s && (s.ramLabel || 'RAM')) || 'RAM');
    const gpu = fmtPct(s && s.gpuPct);
    let gpuSub = 'unavailable';
    if (s && s.gpuName) {
      const rawGpu = String(s.gpuName);
      const ang = rawGpu.match(/ANGLE \(([^,)]+)/i);
      if (ang) gpuSub = ang[1].trim().slice(0, 26);
      else if (/direct3d|swiftshader|vs_5_0/i.test(rawGpu)) gpuSub = 'WebGL adapter';
      else gpuSub = rawGpu.replace(/^ANGLE\s*/i, '').split(/,|\(/)[0].slice(0, 26);
    }
    const net = (s && s.netDownMbps != null && isFinite(s.netDownMbps)) ? Number(s.netDownMbps).toFixed(1) + ' Mb' : '—';
    const netSub = (s && s.netRttMs != null) ? Math.round(s.netRttMs) + ' ms RTT' : ((s && s.netLabel) || 'unavailable');
    const d0 = (s && s.drives && s.drives.length) ? s.drives[0] : null;
    const ssd = d0 && d0.usedPct != null ? Math.round(d0.usedPct) + '%' : '—';
    const ssdSub = d0 ? (String(d0.name || 'Drive') + (d0.freeMb != null ? ' · ' + fmtWpBytes(d0.freeMb * 1048576) + ' free' : '')) : 'unavailable';
    const src = s && s.source === 'desktop' ? 'Rust desktop host' : 'browser APIs (limited)';
    return { cpu, ram, ramSub, gpu, gpuSub, net, netSub, ssd, ssdSub, src, snapshot: s };
  }
  function wpLiveHudHtml() {
    const v = wpHudValues();
    const cell = (label, big, sub, title) =>
      '<div class="wp-hud-cell" title="' + esc(title || '') + '"><span class="wp-hud-label">' + label + '</span><strong class="wp-hud-value">' + esc(big) + '</strong><span class="wp-hud-sub">' + esc(sub) + '</span></div>';
    return '<div class="wp-hud-head"><span class="wg-dot is-ok"></span><span>Live Stats</span><em>' + esc(v.src) + '</em></div>' +
      '<div class="wp-hud-grid">' +
      cell('CPU', v.cpu, (v.snapshot && v.snapshot.cpuPct == null) ? 'unavailable' : 'load', 'CPU load') +
      cell('RAM', v.ram, v.ramSub, 'Memory usage') +
      cell('GPU', v.gpu, v.gpuSub, 'GPU load') +
      cell('NET', v.net, v.netSub, 'Network downlink / latency') +
      cell('SSD', v.ssd, v.ssdSub, 'Primary drive usage') +
      '</div>' +
      '<div class="wp-hud-note">Values unavailable in this host are shown as — (never fabricated).</div>';
  }
  function refreshWpLiveHud(force) {
    const roots = qsa('[data-wp-hud]');
    if (!roots.length || !wpCfg) return;
    const rt = wpCurrentRuntime();
    const floor = rt ? Math.max(250, rt.profile.hudMinRefreshMs || 1000) : 1000;
    const now = Date.now();
    if (!force && now - wpLiveHudAt < floor) return;
    wpLiveHudAt = now;
    try {
      if (window.SplitTelemetry && typeof window.SplitTelemetry.refresh === 'function' && (force || now - wpTelemetryPullAt >= Math.max(900, floor))) {
        wpTelemetryPullAt = now;
        window.SplitTelemetry.refresh();
      }
    } catch (e) { /* ignore */ }
    const html = wpLiveHudHtml();
    roots.forEach((el) => { el.innerHTML = html; });
  }

  function wpToolButtonHtml(target, extraCls) {
    return '<button type="button" class="wp-dt-app' + (extraCls ? ' ' + extraCls : '') + '" data-wp-target="' + target.id + '" title="' + esc(target.label) + '" aria-label="' + esc(target.label) + '">' + ico(target.icon) + '</button>';
  }
  function wpTaskbarHtml(dt) {
    const apps = WP_WHEEL_TARGETS.map((t) => wpToolButtonHtml(t)).join('');
    return '<div class="wp-dt-taskbar is-' + dt.taskbar + '" role="presentation">' +
      '<div class="wp-dt-tb-group wp-dt-tb-left">' +
      '<button type="button" class="wp-dt-startbtn" data-wp-dt="start" title="Start (preview)" aria-label="Start menu preview">' + ico('grid') + '</button>' +
      '<span class="wp-dt-search">' + ico('search') + '<span>Search</span></span>' +
      '</div>' +
      '<div class="wp-dt-tb-group wp-dt-tb-center">' + apps + '</div>' +
      '<div class="wp-dt-tb-group wp-dt-tb-right">' +
      '<span class="wp-dt-tray-ico">' + ico('globe') + '</span>' +
      '<span class="wp-dt-tray-ico">' + ico('volume') + '</span>' +
      '<span class="wp-dt-tray-ico">' + ico('battery') + '</span>' +
      '<span class="wp-dt-tray-clock"><strong data-wp-tray-clock>' + esc(wpTrayClockText()) + '</strong><em data-wp-tray-date>' + esc(wpTrayDateText()) + '</em></span>' +
      '</div>' +
      '</div>';
  }
  function wpStartMenuHtml(dt) {
    if (dt.startMenu === 'off') return '';
    const tiles = WP_WHEEL_TARGETS.map((t) =>
      '<button type="button" class="wp-dt-start-tile" data-wp-target="' + t.id + '">' + ico(t.icon) + '<span>' + esc(t.label) + '</span></button>'
    ).join('');
    return '<div class="wp-dt-start is-' + dt.startMenu + (wpStartMenuOpen ? ' is-open' : '') + '" aria-hidden="' + (wpStartMenuOpen ? 'false' : 'true') + '">' +
      '<div class="wp-dt-start-head"><strong>SPLIT Start</strong><span>Windows 11-style preview</span></div>' +
      '<div class="wp-dt-start-grid">' + tiles + '</div>' +
      '<div class="wp-dt-start-foot">Explorer&rsquo;s Start Menu is not replaced — tiles launch desktop apps through the host.</div>' +
      '</div>';
  }
  function wpRadialWheelHtml(dt) {
    if (!dt.radialWheel) return '';
    const items = WP_WHEEL_TARGETS.map((t, i) =>
      '<button type="button" class="wp-dt-wheel-item" style="--i:' + i + '" data-wp-target="' + t.id + '" title="' + esc(t.label) + '" aria-label="' + esc(t.label) + '">' + ico(t.icon) + '<span>' + esc(t.label) + '</span></button>'
    ).join('');
    return '<div class="wp-dt-wheel' + (wpWheelOpen ? ' is-open' : '') + '">' +
      '<div class="wp-dt-wheel-items">' + items + '</div>' +
      '<button type="button" class="wp-dt-wheel-orb" data-wp-dt="wheel" title="Liquid-Glass Radial App Wheel" aria-label="Radial app wheel">' + ico('grid') + '</button>' +
      '</div>';
  }
  function wpToolsLayerHtml() {
    if (!wpCfg || !wpLiveToolsEnabled()) return '';
    const dt = wpCfg.desktopTools;
    let html = '';
    if (dt.taskbar !== 'off') html += wpTaskbarHtml(dt);
    else if (dt.startMenu !== 'off') html += '<button type="button" class="wp-dt-start-orb" data-wp-dt="start" title="Start (preview)" aria-label="Start menu preview">' + ico('grid') + '</button>';
    html += wpStartMenuHtml(dt);
    if (dt.liveHud) html += '<div class="wp-dt-hud" data-wp-hud></div>';
    html += wpRadialWheelHtml(dt);
    html += '<div class="wp-dt-disclaimer">Desktop Tools preview · Explorer taskbar &amp; Start are not replaced</div>';
    return html;
  }
  function renderWpLiveTools() {
    const layer = wpToolsLayer();
    if (!layer || !wpCfg) return;
    wpToolsSig = JSON.stringify(wpCfg.desktopTools);
    if (!wpLiveToolsEnabled()) {
      layer.innerHTML = '';
      layer.classList.add('is-off');
      return;
    }
    layer.classList.remove('is-off');
    layer.innerHTML = wpToolsLayerHtml();
    refreshWpLiveHud(true);
    refreshWpLiveClock();
  }
  function wpToolsClickHandler(e) {
    if (!wpCfg) return;
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const dtBtn = t.closest('[data-wp-dt]');
    if (dtBtn) {
      const act = dtBtn.dataset.wpDt;
      if (act === 'start') {
        if (wpCfg.desktopTools.startMenu === 'off') { toast('Choose a Start Menu style in Desktop Tools first.'); return; }
        wpStartMenuOpen = !wpStartMenuOpen;
        renderWpLiveTools();
        return;
      }
      if (act === 'wheel') {
        wpWheelOpen = !wpWheelOpen;
        renderWpLiveTools();
        return;
      }
    }
    const tgt = t.closest('[data-wp-target]');
    if (tgt) {
      const insideStart = Boolean(tgt.closest('.wp-dt-start'));
      openWpTarget(tgt.dataset.wpTarget);
      if (insideStart) { wpStartMenuOpen = false; renderWpLiveTools(); }
      return;
    }
    if (wpStartMenuOpen && !t.closest('.wp-dt-start') && !t.closest('[data-wp-start-orb], [data-wp-dt="start"]')) {
      wpStartMenuOpen = false;
      renderWpLiveTools();
    } else if (wpWheelOpen && !t.closest('.wp-dt-wheel')) {
      wpWheelOpen = false;
      renderWpLiveTools();
    }
  }
  async function openWpTarget(id) {
    const target = WP_WHEEL_TARGETS.find((x) => x.id === id);
    if (!target) return;
    if (window.splitDesktop && typeof window.splitDesktop.openTarget === 'function') {
      try {
        const res = parseBridgeResult(await window.splitDesktop.openTarget(id), 'Opening ' + target.label + '…');
        if (!res.ok) { toast(res.message || ('Could not open ' + target.label)); setWpMessage(res.message || ('Could not open ' + target.label), 'is-bad'); }
        else toast(res.message || ('Opening ' + target.label));
      } catch (err) {
        toast('Could not open ' + target.label + ': ' + ((err && err.message) || err));
      }
      return;
    }
    const msg = target.label + ' — desktop app launching needs the Windows desktop app; this is a preview.';
    toast(msg);
    setWpMessage(msg, 'is-warn');
  }
  function syncWpToolsHost() { scheduleWpDesktopToolsSync(); }
  function scheduleWpToolsRefresh() {
    if (!(wpOverlayOpen || wpStandalone) || !wpCfg) return;
    if (wpToolsSignature() !== wpToolsSig) renderWpLiveTools();
    refreshWpLiveHud(false);
    refreshWpLiveClock();
  }
  function wpToolsSignature() { return wpCfg ? JSON.stringify(wpCfg.desktopTools) : ''; }

  /* ── Snapshot / native apply ──────────────────────────────── */
  function renderWpOffscreen(w, h, cfg, when) {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(w));
    c.height = Math.max(2, Math.round(h));
    const ctx = c.getContext('2d');
    const mediaOk = cfg.bgType === 'media' && wpActiveMedia.ready && !!wpActiveMedia.el && cfg.activeMediaId === wpActiveMedia.id;
    paintWallpaper(ctx, c.width, c.height, nowMs() / 1000, cfg, {
      imageEl: wpImageEl, now: when || new Date(),
      mediaEl: mediaOk ? wpActiveMedia.el : null, mediaKind: mediaOk ? wpActiveMedia.kind : '',
    });
    return c;
  }

  async function wpLivePayload() {
    let bgData = null;
    if (wpImageDataUrl) {
      try {
        bgData = wpImageDataUrl.length > 2600000
          ? await downscaleWpDataUrl(wpImageDataUrl, 1920, 0.84, 'image/jpeg')
          : wpImageDataUrl;
      } catch (e) { bgData = null; }
    }
    return { config: cloneConfig(wpCfg), bgImageDataUrl: bgData, imageName: wpCfg.imageName || '' };
  }

  function setApplyBusy(busy) {
    wpApplyBusy = busy;
    const btn = document.getElementById('wp-btn-apply');
    if (btn) btn.disabled = busy;
    const lbl = document.getElementById('wp-apply-label');
    if (lbl) {
      if (busy) lbl.textContent = 'Applying…';
      else setApplyLabel();
    }
  }

  async function applyDesktopWallpaper() {
    const cfg = cloneConfig(wpCfg);
    const payload = await wpLivePayload();
    const multi = cfg.desktopTools.multiDisplay;
    let displays = null;
    if (window.splitDesktop && typeof window.splitDesktop.getDisplays === 'function') {
      try { displays = await window.splitDesktop.getDisplays(); } catch (e) { displays = null; }
      if (!Array.isArray(displays)) displays = null;
    }
    const useMulti = Boolean(window.splitDesktop && typeof window.splitDesktop.applyWallpaperMulti === 'function' && displays && displays.length);
    if (useMulti) {
      const maxDim = (v) => clamp(Math.round(v), 640, 7680);
      const images = [];
      let primaryUrl = '';
      if (multi === 'span') {
        const hasPos = displays.every((d) => Number.isFinite(Number(d.x)) && Number.isFinite(Number(d.y)));
        let spanW = 0, spanH = 0;
        if (hasPos) {
          const xs = displays.map((d) => Number(d.x)), ys = displays.map((d) => Number(d.y));
          const minX = Math.min.apply(null, xs), minY = Math.min.apply(null, ys);
          const maxX = Math.max.apply(null, displays.map((d, i) => xs[i] + Number(d.width || 1920)));
          const maxY = Math.max.apply(null, displays.map((d, i) => ys[i] + Number(d.height || 1080)));
          spanW = maxX - minX; spanH = maxY - minY;
        } else {
          spanW = displays.reduce((s, d) => s + Number(d.width || 1920), 0);
          spanH = Math.max.apply(null, displays.map((d) => Number(d.height || 1080)));
        }
        const sw = Math.min(7680, Math.max(640, Math.round(spanW)));
        const sh = Math.min(4320, Math.max(480, Math.round(spanH)));
        setWpMessage('Rendering spanned wallpaper ' + sw + '×' + sh + ' across ' + displays.length + ' displays…', '');
        primaryUrl = renderWpOffscreen(sw, sh, cfg, new Date()).toDataURL('image/jpeg', 0.92);
        displays.forEach((d) => images.push({ index: d.index, primary: !!d.primary, name: d.name || '', x: d.x, y: d.y, width: d.width, height: d.height, imageDataUrl: primaryUrl }));
      } else if (multi === 'duplicate') {
        const prim = displays.find((d) => d.primary) || displays[0];
        const w = maxDim(Number(prim.width) || 1920), h = maxDim(Number(prim.height) || 1080);
        setWpMessage('Rendering duplicate wallpaper ' + w + '×' + h + ' for ' + displays.length + ' displays…', '');
        primaryUrl = renderWpOffscreen(w, h, cfg, new Date()).toDataURL('image/jpeg', 0.92);
        displays.forEach((d) => images.push({ index: d.index, primary: !!d.primary, name: d.name || '', width: d.width, height: d.height, imageDataUrl: primaryUrl }));
      } else {
        setWpMessage('Rendering per-monitor wallpapers for ' + displays.length + ' display' + (displays.length === 1 ? '' : 's') + '…', '');
        for (const d of displays) {
          const w = maxDim(Number(d.width) || 1920), h = maxDim(Number(d.height) || 1080);
          const url = renderWpOffscreen(w, h, cfg, new Date()).toDataURL('image/jpeg', 0.92);
          if (!primaryUrl || d.primary) primaryUrl = url;
          images.push({ index: d.index, primary: !!d.primary, name: d.name || '', width: d.width, height: d.height, imageDataUrl: url });
        }
      }
      const res = await window.splitDesktop.applyWallpaperMulti(Object.assign({}, payload, {
        config: cfg, mode: multi, displays: displays, images: images,
        imageDataUrl: primaryUrl || (images[0] && images[0].imageDataUrl) || '',
        liveWindow: wpDesktopPref.liveWindow === true,
      }));
      const out = parseBridgeResult(res, 'Desktop wallpaper applied.');
      if (out.ok) {
        wpAppliedMode = 'desktop';
        setWpMessage(out.message || 'Desktop wallpaper applied.', res && res.live === false ? 'is-warn' : 'is-ok');
      } else {
        setWpMessage(out.message || 'Windows did not accept the wallpaper.', 'is-bad');
      }
      updateWpStageButtons();
      return;
    }
    /* Legacy single-image bridge */
    const size = (window.splitDesktop && typeof window.splitDesktop.getScreenSize === 'function')
      ? await window.splitDesktop.getScreenSize().catch(() => null) : null;
    const sw = clamp(Math.round((size && size.width) || 1920), 640, 7680);
    const sh = clamp(Math.round((size && size.height) || 1080), 480, 4320);
    setWpMessage('Rendering wallpaper at ' + sw + '×' + sh + ' and applying to Windows…', '');
    const frame = renderWpOffscreen(sw, sh, cfg, new Date());
    const jpeg = frame.toDataURL('image/jpeg', 0.92);
    const res = await window.splitDesktop.applyWallpaper(Object.assign({}, payload, {
      imageDataUrl: jpeg,
      liveWindow: wpDesktopPref.liveWindow === true,
    }));
    const out = parseBridgeResult(res, 'Desktop wallpaper applied.');
    if (out.ok) {
      wpAppliedMode = 'desktop';
      setWpMessage(out.message || 'Desktop wallpaper applied.', res && res.live === false ? 'is-warn' : 'is-ok');
    } else {
      setWpMessage(out.message || 'Windows did not accept the wallpaper.', 'is-bad');
    }
    updateWpStageButtons();
  }

  async function applyAndroidLiveWallpaper() {
    const cfg = cloneConfig(wpCfg);
    if (cfg.bgType === 'media' && wpActiveMedia.ready && wpActiveMedia.id === cfg.activeMediaId) {
      /* Native service receives the active library item encoded as data URL when small enough. */
      try {
        const blob = await wpMediaGet(cfg.activeMediaId);
        if (blob && wpActiveMedia.kind !== 'video' && blob.size <= 18 * 1024 * 1024) {
          const dataUrl = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result || ''));
            r.onerror = () => reject(new Error('read failed'));
            r.readAsDataURL(blob);
          });
          cfg.imageDataUrl = dataUrl;
        } else if (wpImageDataUrl) {
          cfg.imageDataUrl = await downscaleWpDataUrl(wpImageDataUrl, 1600, 0.85, 'image/jpeg');
        } else {
          cfg.imageDataUrl = null;
        }
      } catch (e) { cfg.imageDataUrl = null; }
    } else if (wpImageDataUrl) {
      try { cfg.imageDataUrl = await downscaleWpDataUrl(wpImageDataUrl, 1600, 0.85, 'image/jpeg'); }
      catch (e) { cfg.imageDataUrl = null; }
    } else {
      cfg.imageDataUrl = null;
    }
    setWpMessage('Opening Android live wallpaper picker…', '');
    const res = parseBridgeResult(window.AndroidBridge.applyLiveWallpaper(JSON.stringify(cfg)), 'Android live wallpaper picker opened. Choose SPLIT Flip Clock and confirm.');
    setWpMessage(res.message || 'Android live wallpaper picker opened.', res.ok ? 'is-ok' : 'is-bad');
  }

  async function applyAndroidStaticWallpaper() {
    if (typeof window.AndroidBridge.setStaticWallpaper !== 'function') {
      setWpMessage('Static wallpaper bridge is not available in this build.', 'is-bad');
      return;
    }
    setWpMessage('Rendering static wallpaper for Android…', '');
    const frame = renderWpOffscreen(1080, 1920, wpCfg, new Date());
    const b64 = frame.toDataURL('image/jpeg', 0.93).split(',')[1];
    const res = parseBridgeResult(window.AndroidBridge.setStaticWallpaper(b64), 'Static wallpaper applied.');
    setWpMessage(res.message || 'Static wallpaper applied.', res.ok ? 'is-ok' : 'is-bad');
  }

  async function applyWallpaper() {
    if (wpApplyBusy) return;
    const host = wpHostKind();
    if (host === 'web') {
      openWpOverlay('applied');
      setWpMessage('Live wallpaper started fullscreen in this browser session. A web page cannot change your OS desktop or phone wallpaper — use the Windows app or Android APK for native application.', 'is-ok');
      return;
    }
    setApplyBusy(true);
    try {
      if (host === 'desktop') await applyDesktopWallpaper();
      else if (host === 'android') await applyAndroidLiveWallpaper();
    } catch (err) {
      setWpMessage('Wallpaper could not be applied: ' + ((err && err.message) || err), 'is-bad');
    } finally {
      setApplyBusy(false);
    }
  }

  async function restoreAppliedWallpaper() {
    if (!wpAppliedMode) return;
    const mode = wpAppliedMode;
    try {
      if (mode === 'overlay') {
        closeWpOverlay();
        setWpMessage('Fullscreen live session stopped.', '');
        return;
      }
      if (mode === 'desktop') {
        if (window.splitDesktop && typeof window.splitDesktop.restoreWallpaper === 'function') {
          const res = parseBridgeResult(await window.splitDesktop.restoreWallpaper(), 'Previous desktop wallpaper restored.');
          setWpMessage(res.message || (res.ok ? 'Previous desktop wallpaper restored.' : 'Could not restore wallpaper.'), res.ok ? 'is-ok' : 'is-bad');
        } else {
          if (window.splitDesktop && typeof window.splitDesktop.setLiveWindow === 'function') {
            try { await window.splitDesktop.setLiveWindow(false, null); } catch (e) { /* ignore */ }
          }
          wpDesktopPref.liveWindow = false;
          LS.set(WP_DESKTOP_PREF_KEY, wpDesktopPref);
          renderNativeRow();
          setWpMessage('Live desktop window stopped. The static rendered wallpaper remains — restore your previous background in Windows Settings if needed.', 'is-warn');
        }
      }
    } catch (err) {
      setWpMessage('Restore failed: ' + ((err && err.message) || err), 'is-bad');
    }
    wpAppliedMode = '';
    updateWpStageButtons();
    updateWpStatChips();
  }

  async function toggleDesktopLiveWindow(next) {
    wpDesktopPref.liveWindow = next;
    LS.set(WP_DESKTOP_PREF_KEY, wpDesktopPref);
    renderNativeRow();
    if (!window.splitDesktop || typeof window.splitDesktop.setLiveWindow !== 'function') return;
    try {
      const payload = await wpLivePayload();
      const res = parseBridgeResult(await window.splitDesktop.setLiveWindow(next, payload), next ? 'Live desktop window enabled.' : 'Live desktop window disabled.');
      if (next && res.ok) wpAppliedMode = 'desktop';
      setWpMessage(res.message || (next ? 'Live desktop window enabled.' : 'Live desktop window closed.'), res.ok ? 'is-ok' : 'is-warn');
    } catch (err) {
      setWpMessage('Live desktop window failed: ' + ((err && err.message) || err), 'is-warn');
    }
    updateWpStageButtons();
  }

  async function saveWpSnapshot() {
    if (wpSnapshotBusy) return;
    wpSnapshotBusy = true;
    const btn = document.getElementById('wp-btn-snapshot');
    if (btn) btn.disabled = true;
    setWpMessage('Rendering full-HD PNG snapshot…', '');
    try {
      const frame = renderWpOffscreen(1920, 1080, wpCfg, new Date());
      const filename = 'split-wallpaper-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
      if (wpHostKind() === 'android' && window.AndroidBridge && typeof window.AndroidBridge.savePng === 'function') {
        const b64 = frame.toDataURL('image/png').split(',')[1];
        const res = parseBridgeResult(window.AndroidBridge.savePng(b64, filename), 'Snapshot saved to Downloads.');
        setWpMessage(res.message || 'Snapshot saved.', res.ok ? 'is-ok' : 'is-bad');
      } else if (window.splitDesktop && typeof window.splitDesktop.savePng === 'function') {
        const b64 = frame.toDataURL('image/png').split(',')[1];
        const res = parseBridgeResult(await window.splitDesktop.savePng(b64, filename), 'Snapshot saved.');
        setWpMessage(res.message || 'Snapshot saved.', res.ok ? 'is-ok' : 'is-bad');
      } else {
        const blob = await new Promise((resolve) => frame.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Canvas could not be encoded as PNG');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 4000);
        setWpMessage('Snapshot PNG exported as ' + filename + '.', 'is-ok');
      }
    } catch (err) {
      setWpMessage('Snapshot failed: ' + ((err && err.message) || err), 'is-bad');
    } finally {
      wpSnapshotBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  /* ── Live render loop + adaptive governor ─────────────────── */
  let wpStandalone = false, wpStandaloneCanvas = null, wpStandaloneToolsRoot = null;
  let wpStandaloneToolsBound = false;
  let wpFrozenT = 0;
  let wpLastGovAt = 0, wpLastTickCheck = 0, wpLastChipsAt = 0;

  function wpCurrentTarget() {
    if (wpOverlayOpen && wpOverlayCanvas) return { canvas: wpOverlayCanvas, full: true };
    if (wpStandalone && wpStandaloneCanvas) return { canvas: wpStandaloneCanvas, full: true };
    if (wpView && wpView.classList.contains('is-active') && wpCanvas) return { canvas: wpCanvas, full: false };
    return null;
  }
  function wallpaperLoopNeeded() {
    if (wpStandalone) return !document.hidden;
    if (document.hidden) return false;
    if (wpOverlayOpen) return true;
    return Boolean(wpView && wpView.classList.contains('is-active'));
  }
  function setWpPaused(next) {
    wpPaused = !!next;
    syncWpMediaPlayback();
    wpDirty = true;
    updateWpStageButtons();
    updateWpStatChips();
    ensureWallpaperLoop();
  }
  function triggerWpSinglePaint() {
    wpDirty = true;
    if (wallpaperLoopNeeded()) {
      ensureWallpaperLoop();
    } else {
      /* Paint once synchronously on the preview if possible so static changes are visible. */
      const target = wpCurrentTarget();
      if (target && wpCfg && !document.hidden && wpPreviewVisible !== false) {
        try {
          const rect = target.canvas.getBoundingClientRect();
          if (rect.width > 1 && rect.height > 1) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const rt = wpComputeRuntime(rect.width * dpr, rect.height * dpr);
            wpRuntimeCache.physW = rect.width * dpr; wpRuntimeCache.physH = rect.height * dpr;
            const pausedBy = wpPaused || wpSmartPaused;
            renderWpWallpaperFrame(wpRenderer, target.canvas, rect.width, rect.height, dpr, (pausedBy ? (wpFrozenT || nowMs()) : nowMs()) / 1000, new Date(), wpCfg, wpRuntimeCache);
          }
        } catch (e) { /* ignore */ }
      }
    }
  }

  function wpUpdateGovernor(info, rt, perfNow) {
    if (!wpCfg) return;
    const mode = wpCfg.adaptive.mode;
    if (mode !== 'auto' && mode !== 'always') return;
    if (wpPaused || wpSmartPaused) return;
    const targetFps = Math.max(1, Number(rt.profile.effectiveFps) || 60);
    const budget = 1000 / targetFps;
    const cost = Number(info.costMs) || 0;
    wpGovernor.costEma = wpGovernor.costEma * 0.85 + cost * 0.15;
    const dt = 500;
    if (wpGovernor.costEma > budget * 0.88 && wpGovernor.level < 3) {
      wpGovernor.overloadMs += dt;
      wpGovernor.calmMs = 0;
      if (wpGovernor.overloadMs >= 1600) {
        wpGovernor.overloadMs = 0;
        wpGovernor.level = Math.min(3, wpGovernor.level + 1);
        wpRuntimeCache = wpComputeRuntime(rt.physW || 0, rt.physH || 0);
        if (wpRuntimeCache) { wpRuntimeCache.physW = rt.physW; wpRuntimeCache.physH = rt.physH; }
        updateWpStatChips();
        toast('Adaptive governor: quality step ' + wpGovernor.level + '/3');
      }
    } else {
      wpGovernor.overloadMs = Math.max(0, wpGovernor.overloadMs - dt / 2);
      if (wpGovernor.costEma < budget * 0.42) {
        wpGovernor.calmMs += dt;
        if (wpGovernor.calmMs >= 12000 && wpGovernor.level > 0) {
          wpGovernor.calmMs = 0;
          wpGovernor.level -= 1;
          wpRuntimeCache = wpComputeRuntime(rt.physW || 0, rt.physH || 0);
          if (wpRuntimeCache) { wpRuntimeCache.physW = rt.physW; wpRuntimeCache.physH = rt.physH; }
          updateWpStatChips();
        }
      } else {
        wpGovernor.calmMs = 0;
      }
    }
  }

  function wallpaperLoop(t) {
    if (!wpCfg || !wallpaperLoopNeeded()) return;
    const now = new Date();
    const target = wpCurrentTarget();
    if (target && target.canvas && (target.full || wpPreviewVisible !== false)) {
      try {
        const rect = target.canvas.getBoundingClientRect();
        if (rect.width > 1 && rect.height > 1) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const physW = rect.width * dpr, physH = rect.height * dpr;
          let rt = wpRuntimeCache;
          if (!rt || Math.abs((rt.physW || 0) - physW) > 2 || Math.abs((rt.physH || 0) - physH) > 2 || Date.now() - rt.at > 1500) {
            rt = wpComputeRuntime(physW, physH);
            if (rt) { rt.physW = physW; rt.physH = physH; }
          }
          if (rt) {
            const pausedBy = wpPaused || wpSmartPaused;
            if (!pausedBy) wpFrozenT = t;
            const animT = pausedBy ? (wpFrozenT || t) : t;
            const targetFps = pausedBy ? Math.min(4, Math.max(1, 1000 / Math.max(250, Number(rt.plan.clockRefreshMs) || 1000))) : Math.max(1, Number(rt.profile.effectiveFps) || 60);
            const minGap = 1000 / targetFps - 1;
            const due = wpDirty || (t - wpLastPaintAt >= minGap);
            if (due) {
              const info = renderWpWallpaperFrame(wpRenderer, target.canvas, rect.width, rect.height, dpr, animT / 1000, now, wpCfg, rt);
              if (info) {
                wpDirty = false;
                wpLastPaintAt = t;
                wpLastPaintW = info.w;
                wpLastPaintH = info.h;
                wpFramesPainted += 1;
                if (!wpFpsMark) { wpFpsMark = t; wpMeasuredFps = 0; }
                else if (t - wpFpsMark >= 1000) {
                  wpMeasuredFps = Math.round(wpFramesPainted * 1000 / (t - wpFpsMark));
                  wpFramesPainted = 0;
                  wpFpsMark = t;
                }
                const perfNow = nowMs();
                if (perfNow - wpLastGovAt >= 500) {
                  wpLastGovAt = perfNow;
                  wpUpdateGovernor(info, rt, perfNow);
                }
              }
            }
          }
        }
      } catch (e) { /* keep loop resilient */ }
    }
  }
  function ensureWallpaperLoop() {
    if (!wpCfg || !wallpaperLoopNeeded()) return;
    if (!wpLoopWired) {
      wpLoopWired = true;
      window.SplitFrame.add('wallpaper-preview', wallpaperLoop, () => Boolean(wpCfg) && wallpaperLoopNeeded());
      return;
    }
    window.SplitFrame.wake();
  }

  /* ── Periodic background tick (rotation, auto-switch, HUD) ── */
  function wpInitBattery() {
    if (!navigator.getBattery) { wpBatteryKnown = false; wpBattery = null; return; }
    try {
      navigator.getBattery().then((b) => {
        wpBattery = b; wpBatteryKnown = true;
        const upd = () => {
          wpRuntimeCache = null;
          updateWpStatChips();
          wpDirty = true;
          ensureWallpaperLoop();
        };
        try {
          b.addEventListener('levelchange', upd);
          b.addEventListener('chargingchange', upd);
        } catch (e) { /* ignore */ }
        upd();
      }).catch(() => { wpBatteryKnown = false; });
    } catch (e) { wpBatteryKnown = false; }
  }

  function wpTick() {
    if (!wpCfg) return;
    const now = Date.now();
    try { wpRotationTick(); } catch (e) { /* ignore */ }
    try { checkWpAutoSwitch(); } catch (e) { /* ignore */ }
    try { checkWpSmartPause(); } catch (e) { /* ignore */ }
    if (now - wpLastChipsAt >= 900) {
      wpLastChipsAt = now;
      updateWpStatChips();
      updateWpBatterySummaryOnly();
      updateWpClockDragOverlay();
    }
    if (wpOverlayOpen || wpStandalone) {
      refreshWpLiveHud(false);
      refreshWpLiveClock();
      scheduleWpToolsRefresh();
    }
    if (wallpaperLoopNeeded()) ensureWallpaperLoop();
  }
  function updateWpBatterySummaryOnly() {
    const batEl = document.getElementById('wp-battery-state');
    if (batEl && wpCfg) {
      const txt = wpBatterySummary();
      if (batEl.textContent !== txt) batEl.textContent = txt;
    }
  }

  /* ── Wallpaper init ───────────────────────────────────────── */
  function wireWpChrome() {
    const tabsEl = document.getElementById('wp-tabs');
    if (tabsEl && !tabsEl.dataset.wpWired) {
      tabsEl.dataset.wpWired = '1';
      tabsEl.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-wp-tab]');
        if (tab) setWpTab(tab.dataset.wpTab);
      });
    }
    const btnPreview = document.getElementById('wp-btn-preview');
    if (btnPreview) btnPreview.addEventListener('click', () => openWpOverlay('preview'));
    const btnApply = document.getElementById('wp-btn-apply');
    if (btnApply) btnApply.addEventListener('click', applyWallpaper);
    const btnSnap = document.getElementById('wp-btn-snapshot');
    if (btnSnap) btnSnap.addEventListener('click', saveWpSnapshot);
    const btnStop = document.getElementById('wp-btn-stop');
    if (btnStop) btnStop.addEventListener('click', restoreAppliedWallpaper);
    const btnMute = document.getElementById('wp-btn-mute');
    if (btnMute) btnMute.addEventListener('click', toggleWpMuted);
    const btnPrev = document.getElementById('wp-btn-prev');
    if (btnPrev) btnPrev.addEventListener('click', () => stepActiveWallpaper(-1));
    const btnNext = document.getElementById('wp-btn-next');
    if (btnNext) btnNext.addEventListener('click', () => stepActiveWallpaper(1));
    const btnPause = document.getElementById('wp-btn-pause');
    if (btnPause) btnPause.addEventListener('click', () => setWpPaused(!wpPaused));
    const btnAdd = document.getElementById('wp-add-preset');
    if (btnAdd) btnAdd.addEventListener('click', addWpPreset);
    const nameInput = document.getElementById('wp-preset-name');
    if (nameInput && !nameInput.dataset.wpWired) {
      nameInput.dataset.wpWired = '1';
      nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addWpPreset(); } });
    }
    const pill = document.getElementById('wp-version-pill');
    if (pill && !pill.dataset.wpWired) {
      pill.dataset.wpWired = '1';
      pill.addEventListener('click', () => {
        const m = document.getElementById('modal-changelog');
        if (m) m.hidden = false;
      });
    }
  }

  function initWallpaper() {
    const view = document.getElementById('view-wallpaper');
    if (!view) return;
    if (wallpaperInitialized) {
      ensureWallpaperLoop();
      renderWpPresets();
      updateHostUI();
      syncWpTabsUI();
      updateWpStatChips();
      return;
    }
    wpView = view;
    wpPreview = document.getElementById('wp-preview');
    wpCanvas = document.getElementById('wp-canvas');
    wpControlsEl = document.getElementById('wp-controls');
    wpPresetsEl = document.getElementById('wp-presets');
    wpNativeRow = document.getElementById('wp-native-row');
    wpHostChip = document.getElementById('wp-host-chip');
    if (!wpCanvas || !wpControlsEl || !wpPresetsEl) return;

    const savedRaw = LS.get(WP_CONFIG_KEY, null);
    wpCfg = normalizeWpConfig(savedRaw);
    wpDesktopPref = Object.assign({ liveWindow: false }, LS.get(WP_DESKTOP_PREF_KEY, {}));
    loadWpPresets();
    wpLoadLibrary();
    loadWpDisplaysInfo();
    wpInitBattery();
    loadWpDesktopFacts();
    if (savedRaw == null) saveWpNow(); else setWpSaveState('Saved');

    /* Re-arm a persisted playlist rotation if it is still valid. */
    if (wpCfg.rotation.running) {
      const pl = wpCfg.playlists.find((p) => p.id === wpCfg.rotation.playlistId);
      if (pl && wpPlaylistItems(pl).length) wpRotationNextAt = Date.now() + pl.intervalSec * 1000;
      else { wpCfg.rotation.running = false; wpRotationNextAt = 0; }
    }

    ensureWpOverlay();
    bindWpHotkeys();
    bindWpDesktopEvents();
    wireWpControls();
    wireWpChrome();
    wireWpClockDrag();

    if (wpPresetsEl && !wpPresetsEl.dataset.wpWired) {
      wpPresetsEl.dataset.wpWired = '1';
      wpPresetsEl.addEventListener('click', (e) => {
        const act = e.target.closest('[data-preset-act]');
        if (!act) return;
        const card = act.closest('.wp-preset-card');
        if (!card) return;
        if (act.dataset.presetAct === 'load') loadWpPreset(card.dataset.presetId);
        else if (act.dataset.presetAct === 'delete') deleteWpPreset(card.dataset.presetId);
      });
    }

    if (wpNativeRow && !wpNativeRow.dataset.wpWired) {
      wpNativeRow.dataset.wpWired = '1';
      wpNativeRow.addEventListener('click', (e) => {
        const liveBtn = e.target.closest('[data-wp-desktop-live]');
        if (liveBtn) { toggleDesktopLiveWindow(!liveBtn.classList.contains('is-on')); return; }
        if (e.target.closest('[data-wp-android-static]')) applyAndroidStaticWallpaper();
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && wpOverlayOpen) {
        e.stopPropagation();
        e.preventDefault();
        closeWpOverlay();
      }
    }, true);
    document.addEventListener('visibilitychange', () => {
      wpDirty = true;
      syncWpMediaPlayback();
      checkWpSmartPause();
      ensureWallpaperLoop();
    });
    window.addEventListener('resize', () => {
      wpRuntimeCache = null;
      wpDirty = true;
      updateWpClockDragOverlay();
      if (wpOverlayOpen || wpStandalone || (wpView && wpView.classList.contains('is-active'))) ensureWallpaperLoop();
    });

    if (window.IntersectionObserver && wpPreview) {
      try {
        const io = new IntersectionObserver((ents) => {
          const en = ents[0];
          wpPreviewVisible = !en || en.isIntersecting || en.intersectionRatio > 0.01;
          if (wpPreviewVisible) { wpDirty = true; ensureWallpaperLoop(); }
        }, { threshold: 0.01 });
        io.observe(wpPreview);
      } catch (e) { /* ignore */ }
    }

    if (window.MutationObserver && wpView) {
      try {
        const mo = new MutationObserver(() => {
          if (wpView.classList.contains('is-active')) {
            wpDirty = true;
            requestAnimationFrame(() => {
              if (!wpView.classList.contains('is-active')) return;
              renderWpPresets();
              updateHostUI();
              updateWpStatChips();
              ensureWallpaperLoop();
            });
          } else if (!wpOverlayOpen) {
            ensureWallpaperLoop();
          }
        });
        mo.observe(wpView, { attributes: true, attributeFilter: ['class'] });
      } catch (e) { /* ignore */ }
    }

    wallpaperInitialized = true;
    syncWpTabsUI();
    updateHostUI();
    renderWpControls();
    renderWpPresets();
    updateWpStatChips();
    if (wpCfg.bgType === 'media' && wpCfg.activeMediaId) loadActiveMedia();
    else wpUnloadMedia();
    ensureWallpaperLoop();
    if (!wpUiTimer) wpUiTimer = setInterval(wpTick, 500);

    /* Restore persisted quick background image asynchronously */
    wpLoadStoredImage().then(async (dataUrl) => {
      if (!dataUrl) return;
      try {
        const img = await loadImageElement(dataUrl);
        setWpImage(dataUrl, img);
        if (wpCfg.bgType === 'image') wpDirty = true;
        rerenderWpControlsStable();
        renderWpPresets();
      } catch (e) { /* corrupt stored image — ignore */ }
    }).catch(() => { /* IndexedDB unavailable */ });
  }

  /* ── Standalone desktop live window ───────────────────────── */
  async function bootStandaloneWallpaper() {
    document.documentElement.classList.add('wp-standalone');
    wpStandalone = true;
    let canvas = document.getElementById('wp-standalone-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'wp-standalone-canvas';
      document.body.appendChild(canvas);
    }
    wpStandaloneCanvas = canvas;
    if (!wpStandaloneToolsRoot) {
      const layer = document.createElement('div');
      layer.className = 'wp-dt-layer wp-standalone-tools';
      layer.setAttribute('data-wp-tools', '');
      document.body.appendChild(layer);
      wpStandaloneToolsRoot = layer;
    }
    if (!wpStandaloneToolsBound) {
      wpStandaloneToolsBound = true;
      wpStandaloneToolsRoot.addEventListener('click', wpToolsClickHandler);
    }
    wpCfg = defaultWpConfig();
    wpLoadLibrary();
    bindWpHotkeys();
    bindWpDesktopEvents();
    try {
      if (window.splitDesktop && typeof window.splitDesktop.getWallpaperConfig === 'function') {
        const data = await window.splitDesktop.getWallpaperConfig();
        if (data) {
          if (data.config) wpCfg = normalizeWpConfig(data.config);
          else if (data.style) wpCfg = normalizeWpConfig(data);
          if (data.bgImageDataUrl) {
            try {
              const img = await loadImageElement(data.bgImageDataUrl);
              setWpImage(data.bgImageDataUrl, img);
            } catch (e) { /* ignore */ }
          }
        }
      }
    } catch (e) { /* fall back to defaults */ }
    wpRuntimeCache = null;
    renderWpLiveTools();
    ensureWallpaperLoop();
    if (!wpUiTimer) wpUiTimer = setInterval(wpTick, 500);
    if (wpCfg.bgType === 'media' && wpCfg.activeMediaId) loadActiveMedia();
    try {
      if (window.splitDesktop && typeof window.splitDesktop.onWallpaperUpdate === 'function') {
        window.splitDesktop.onWallpaperUpdate(async (data) => {
          if (!data) return;
          if (data.config) wpCfg = normalizeWpConfig(data.config);
          else if (data.style) wpCfg = normalizeWpConfig(data);
          if (data.bgImageDataUrl) {
            try {
              const img = await loadImageElement(data.bgImageDataUrl);
              setWpImage(data.bgImageDataUrl, img);
            } catch (e) { /* ignore */ }
          } else if (wpCfg.bgType !== 'image') {
            setWpImage(null, null);
          }
          wpRuntimeCache = null;
          wpDirty = true;
          if (wpCfg.bgType === 'media' && wpCfg.activeMediaId) loadActiveMedia();
          else wpUnloadMedia();
          applyWpAudioState();
          syncWpMediaPlayback();
          renderWpLiveTools();
          ensureWallpaperLoop();
        });
      }
    } catch (e) { /* ignore */ }
  }

  /* =================================================================
     PUBLIC API + BOOT
     ================================================================= */
  SC.Widgets = {
    init: initWidgets,
    resize: resizeWidgets,
    refresh: fitAll,
    tidy: function () { tidyWidgets(); },
    openLibrary: function () { openDrawer('library'); },
    openStyle: function () { openDrawer('appearance'); },
    types: function () { return Object.keys(TYPES); },
    registerType: function (def) {
      if (!def || !def.id || typeof def.mount !== 'function') return null;
      defType(def);
      if (widgetsInitialized) {
        try { updateChrome(); } catch (e) { /* ignore */ }
        if (drawerOpen) { try { renderLibraryPanel(); } catch (e) { /* ignore */ } }
      }
      return def;
    },
    add: function (typeId) {
      if (!TYPES[typeId]) return null;
      if (!widgetsInitialized) initWidgets();
      if (!layout) layout = loadLayout();
      const data = addWidget(typeId);
      return data;
    },
    addMany: function (ids) {
      const added = [];
      for (const id of (ids || [])) {
        if (!TYPES[id]) continue;
        if (!widgetsInitialized) initWidgets();
        if (!layout) layout = loadLayout();
        const data = addWidget(id);
        if (data) added.push(data);
      }
      if (widgetsInitialized) { try { tidyWidgets(true); } catch (e) { /* ignore */ } }
      return added;
    },
    has: function (typeId) { return Boolean(TYPES[typeId]); },
    save: function () { saveLayoutSoon(); },
    getLayout: function () { return layout ? cloneVal(serializeLayout()) : null; },
    resetStarters: function () { restoreStarterWidgets(); },
    home: function (uidv, on) { return setHome(uidv, on); },
    addHome: function (typeId) { return addHomeWidget(typeId); },
    homeWidgets: function () { return pinnedHomeWidgets().map((d) => ({ uid: d.uid, type: d.type, title: widgetTitle(d) })); },
    isTypeOnHome: function (typeId) { return !!(layout && layout.widgets.some((d) => d.type === typeId && d.home === true)); },
    refreshHome: function () { syncHomeDock(); fitAllHome(); },
  };
  SC.Wallpaper = {
    init: initWallpaper,
    getConfig: function () { return cloneConfig(wpCfg || defaultWpConfig()); },
    addPreset: addWpPreset,
    openPreview: function () { openWpOverlay('preview'); },
    closePreview: closeWpOverlay,
    host: wpHostKind,
    setMuted: function (flag) {
      if (!wpCfg) wpCfg = loadWpConfigLite();
      wpCfg.audio.muted = !!flag;
      if (!wpCfg.audio.muted) wpAutoMuteFlags = { fullscreen: false, other: false };
      saveWpSoon();
      applyWpAudioState();
      updateWpStageButtons();
      if (wallpaperInitialized) rerenderWpControlsStable();
    },
    setVolume: function (v) {
      if (!wpCfg) wpCfg = loadWpConfigLite();
      wpCfg.audio.volume = clamp(Number(v) || 0, 0, 1);
      saveWpSoon();
      applyWpAudioState();
      if (wallpaperInitialized) rerenderWpControlsStable();
    },
    togglePause: function () { setWpPaused(!wpPaused); return wpPaused; },
    next: function () { return stepActiveWallpaper(1); },
    prev: function () { return stepActiveWallpaper(-1); },
  };
  window.SplitClock = SC;

  function bootWidgetsSystem() {
    if (document.documentElement.classList.contains('wp-standalone')) {
      bootStandaloneWallpaper();
      return;
    }
    try { initHomeDock(); } catch (e) { console.error('[SPLIT widgets] home dock init failed', e); }
    const wv = document.getElementById('view-widgets');
    const pv = document.getElementById('view-wallpaper');
    if (wv && wv.classList.contains('is-active')) initWidgets();
    if (pv && pv.classList.contains('is-active')) initWallpaper();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootWidgetsSystem);
  else bootWidgetsSystem();

})();
