/* SPLIT native desktop widget renderer (runs inside its own WebView window). */
(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const KIND = params.get('kind') === 'calendar' ? 'calendar' : 'clock';
  document.documentElement.dataset.kind = KIND;
  document.body.classList.add('kind-' + KIND);

  const bridge = window.splitDesktop || null;
  const el = {
    card: document.getElementById('w-card'),
    drag: document.getElementById('w-drag'),
    brand: document.getElementById('w-brand'),
    clockWrap: document.getElementById('w-clock-wrap'),
    clock: document.getElementById('w-clock'),
    date: document.getElementById('w-date'),
    foot: document.getElementById('w-foot'),
    design: document.getElementById('w-design'),
    dot: document.getElementById('w-dot'),
    calWrap: document.getElementById('w-cal-wrap'),
    calDay: document.getElementById('w-cal-day'),
    calMonth: document.getElementById('w-cal-month'),
    calWeekday: document.getElementById('w-cal-weekday'),
    calList: document.getElementById('w-cal-list'),
    calFoot: document.getElementById('w-cal-foot'),
    calOpen: document.getElementById('w-cal-open'),
    resize: document.getElementById('w-resize'),
    empty: document.getElementById('w-empty'),
  };

  const FALLBACK = {
    clock: {
      style: 'classic', theme: 'dark', name: 'Flip Clock',
      bgColor: '#0a0c12', cardColor: '#1c202b', digitColor: '#f2f1ed', accent: '#e5a95c',
      font: '"Segoe UI", sans-serif', weight: '700', radius: 16,
      use24: true, showSeconds: true, showDate: true,
    },
    calendar: { upcoming: [], today: [] },
  };
  let data = FALLBACK;
  let clockTimer = 0;
  let lastClockKey = '';

  function pad2(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function hexOk(v) { return /^#[0-9a-f]{6}$/i.test(String(v || '')); }
  function call(method, args) {
    if (!bridge || typeof bridge[method] !== 'function') return Promise.resolve(null);
    try { return Promise.resolve(bridge[method].apply(bridge, args || [])); }
    catch (e) { return Promise.resolve(null); }
  }

  /* ---------- Appearance ---------- */
  function applyClockTheme() {
    const c = data.clock || FALLBACK.clock;
    const s = el.card.style;
    s.setProperty('--accent', hexOk(c.accent) ? c.accent : '#e5a95c');
    s.setProperty('--w-font', c.font || '"Segoe UI", sans-serif');
    s.setProperty('--w-weight', /^[1-9]00$/.test(String(c.weight)) ? String(c.weight) : '700');
    s.setProperty('--w-radius', Math.max(2, Math.min(34, Number(c.radius) || 14)) + 'px');
    s.setProperty('--w-card', hexOk(c.cardColor) ? c.cardColor : '#1c202b');
    s.setProperty('--w-digit', hexOk(c.digitColor) ? c.digitColor : '#f2f1ed');
    const glow = c.theme === 'light' ? '0 1px 1px rgba(0,0,0,0.28)' : '0 2px 8px rgba(0,0,0,0.42)';
    s.setProperty('--w-glow', glow);
    if (hexOk(c.bgColor)) {
      s.background = 'radial-gradient(130% 150% at 12% 0%, rgba(255,255,255,0.11), transparent 56%), linear-gradient(160deg, color-mix(in srgb, ' + c.bgColor + ' 82%, #232b3d) 0%, ' + c.bgColor + ' 100%)';
      try { document.body.style.background = c.bgColor; } catch (e) { /* ignore */ }
    }
    el.design.textContent = c.name || 'Flip Clock';
    el.dot.style.background = hexOk(c.accent) ? c.accent : '#e5a95c';
  }

  /* ---------- Clock widget ---------- */
  function buildClockHtml(now) {
    const c = data.clock || FALLBACK.clock;
    const h24 = now.getHours();
    const use24 = c.use24 !== false;
    const hh = use24 ? h24 : (h24 % 12 || 12);
    const mm = now.getMinutes();
    const ss = now.getSeconds();
    const showSec = c.showSeconds !== false;
    const parts = [];
    const hhS = pad2(hh), mmS = pad2(mm), ssS = pad2(ss);
    const digit = (ch) => '<span class="w-digit">' + ch + '</span>';
    parts.push(digit(hhS[0]), digit(hhS[1]), '<span class="w-colon">:</span>', digit(mmS[0]), digit(mmS[1]));
    if (showSec) parts.push('<span class="w-colon">:</span>', digit(ssS[0]), digit(ssS[1]));
    if (!use24) parts.push('<span class="w-ampm">' + (h24 >= 12 ? 'PM' : 'AM') + '</span>');
    const dateStr = c.showDate !== false
      ? now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
      : '';
    return { html: parts.join(''), date: dateStr };
  }

  function fitClock() {
    if (!el.clock || !el.clockWrap || el.clockWrap.hidden) return;
    const availW = Math.max(80, el.clockWrap.clientWidth - 4);
    const availH = Math.max(40, el.clockWrap.clientHeight - 38);
    el.clock.style.fontSize = '100px';
    const kids = Array.from(el.clock.children);
    const cs = getComputedStyle(el.clock);
    const gap = parseFloat(cs.columnGap || cs.gap) || 0;
    let natural = gap * Math.max(0, kids.length - 1);
    for (let i = 0; i < kids.length; i++) natural += kids[i].getBoundingClientRect().width;
    if (!isFinite(natural) || natural <= 10) natural = 600;
    const fs = Math.max(22, Math.min(96, Math.floor(Math.min((availW - 4) * 100 / natural, availH / 1.18))));
    el.clock.style.fontSize = fs + 'px';
  }

  let fitRaf = 0;
  function scheduleFit() {
    if (fitRaf) return;
    fitRaf = requestAnimationFrame(() => {
      fitRaf = 0;
      try { fitClock(); } catch (e) { /* ignore */ }
    });
  }

  function tickClock(force) {
    const now = new Date();
    const built = buildClockHtml(now);
    const key = built.html + '|' + built.date + '|' + (now.getSeconds() === 0 ? now.getMinutes() : '');
    if (force || key !== lastClockKey) {
      lastClockKey = key;
      el.clock.innerHTML = built.html;
      el.date.textContent = built.date;
      el.date.hidden = !built.date;
      if (force) scheduleFit();
    }
  }

  /* ---------- Calendar widget ---------- */
  function fmtWhen(ev, now) {
    const d = new Date(ev.start);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const evDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diff = Math.round((evDay - today) / 86400000);
    let dayTxt;
    if (diff === 0) dayTxt = 'Today';
    else if (diff === 1) dayTxt = 'Tomorrow';
    else if (diff > 1 && diff < 7) dayTxt = d.toLocaleDateString(undefined, { weekday: 'short' });
    else dayTxt = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (ev.allDay) return dayTxt + ' - All day';
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return dayTxt + ' - ' + time;
  }

  function renderCalendar() {
    const cal = data.calendar || FALLBACK.calendar;
    const now = new Date();
    el.calDay.textContent = String(now.getDate());
    el.calMonth.textContent = now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    el.calWeekday.textContent = now.toLocaleDateString(undefined, { weekday: 'long' });
    const items = [];
    const seen = {};
    const add = (list) => (list || []).forEach((ev) => {
      const key = String(ev.id) + '|' + Number(ev.start);
      if (seen[key] || !ev || !ev.title) return;
      if (Number(ev.end || ev.start) < now.getTime() - 60000 && !(ev.allDay && new Date(ev.start).toDateString() === now.toDateString())) return;
      seen[key] = true;
      items.push(ev);
    });
    add(cal.today);
    add(cal.upcoming);
    items.sort((a, b) => Number(a.start) - Number(b.start));
    const shown = items.slice(0, 5);
    if (!shown.length) {
      el.calList.innerHTML = '<div class="w-cal-empty">No upcoming events.<br/>Add events in SPLIT Calendar and they appear here.</div>';
    } else {
      el.calList.innerHTML = shown.map((ev) => {
        const color = hexOk(ev.color) ? ev.color : '#e5a95c';
        return '<div class="w-cal-row" style="--ev:' + esc(color) + '">' +
          '<span class="w-cal-row-dot"></span>' +
          '<span class="w-cal-row-main"><span class="w-cal-row-title">' + esc(ev.title) + '</span>' +
          '<span class="w-cal-row-when">' + esc(fmtWhen(ev, now) + (ev.calendar ? ' - ' + ev.calendar : '')) + '</span></span></div>';
      }).join('');
    }
    const total = items.length;
    el.calFoot.textContent = total ? total + ' upcoming event' + (total === 1 ? '' : 's') : 'SPLIT Calendar';
  }

  /* ---------- Data updates ---------- */
  function applyData(payload) {
    if (!payload || typeof payload !== 'object') return;
    data = {
      clock: Object.assign({}, FALLBACK.clock, payload.clock || {}),
      calendar: Object.assign({}, FALLBACK.calendar, payload.calendar || {}),
    };
    if (KIND === 'clock') {
      el.clockWrap.hidden = false;
      el.calWrap.hidden = true;
      el.empty.hidden = true;
      el.brand.textContent = 'SPLIT';
      applyClockTheme();
      tickClock(true);
      scheduleFit();
      if (window.ResizeObserver) {
        try {
          if (!fitClock._ro) {
            fitClock._ro = new ResizeObserver(scheduleFit);
            fitClock._ro.observe(el.clockWrap);
          }
        } catch (e) { /* ignore */ }
      }
      if (!clockTimer) clockTimer = setInterval(() => { try { tickClock(false); } catch (e) { /* ignore */ } }, 250);
    } else {
      el.calWrap.hidden = false;
      el.clockWrap.hidden = true;
      el.empty.hidden = true;
      el.brand.textContent = 'SPLIT Calendar';
      el.calFoot.style.color = '';
      renderCalendar();
      if (!clockTimer) clockTimer = setInterval(() => { try { renderCalendar(); } catch (e) { /* ignore */ } }, 60000);
    }
  }

  /* ---------- Interaction ---------- */
  function wireDrag() {
    if (!el.drag) return;
    el.drag.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      call('widgetDrag', [KIND]);
    });
    el.drag.addEventListener('dblclick', () => { call('openMainView', [KIND === 'calendar' ? 'calendar' : 'clock']); });
  }

  function wireResize() {
    if (!el.resize) return;
    let resizing = false;
    let lastX = 0, lastY = 0;
    let pendingDx = 0, pendingDy = 0, raf = 0;
    const flush = () => {
      raf = 0;
      if (!pendingDx && !pendingDy) return;
      const dx = pendingDx, dy = pendingDy;
      pendingDx = 0; pendingDy = 0;
      call('widgetResize', [KIND, 'move', dx, dy]);
    };
    el.resize.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      resizing = true;
      lastX = e.screenX; lastY = e.screenY;
      try { el.resize.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      document.body.style.cursor = 'nwse-resize';
    });
    el.resize.addEventListener('pointermove', (e) => {
      if (!resizing) return;
      const dx = e.screenX - lastX, dy = e.screenY - lastY;
      lastX = e.screenX; lastY = e.screenY;
      if (!dx && !dy) return;
      pendingDx += dx; pendingDy += dy;
      if (!raf) raf = requestAnimationFrame(flush);
    });
    const end = (e) => {
      if (!resizing) return;
      resizing = false;
      try { el.resize.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      document.body.style.cursor = '';
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      const dx = pendingDx, dy = pendingDy;
      pendingDx = 0; pendingDy = 0;
      call('widgetResize', [KIND, 'end', dx, dy]);
    };
    el.resize.addEventListener('pointerup', end);
    el.resize.addEventListener('pointercancel', end);
  }

  function wireCalendar() {
    el.calOpen.addEventListener('click', () => { call('openMainView', ['calendar']); });
    el.card.addEventListener('dblclick', (e) => {
      if (e.target.closest && e.target.closest('.w-resize')) return;
      call('openMainView', [KIND === 'calendar' ? 'calendar' : 'clock']);
    });
  }

  async function boot() {
    wireDrag();
    wireResize();
    if (KIND === 'calendar') wireCalendar();
    if (bridge && typeof bridge.onWidgetData === 'function') {
      try { bridge.onWidgetData((payload) => { try { applyData(payload); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
    }
    const res = await call('getWidgetData', []);
    if (res && typeof res === 'object' && (res.clock || res.calendar)) applyData(res);
    else if (res && typeof res === 'object' && res.data && typeof res.data === 'object') applyData(res.data);
    else applyData({});
    call('widgetReady', [KIND]);
  }
  /* Initial paint before the async data round-trip resolves. */
  if (KIND === 'clock') {
    applyData({});
  } else {
    el.calWrap.hidden = false;
    el.clockWrap.hidden = true;
    el.empty.hidden = true;
    el.brand.textContent = 'SPLIT Calendar';
    renderCalendar();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
