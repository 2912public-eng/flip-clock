/* =====================================================================
   SPLIT - Calendar
   Month / week / day / year views, events CRUD, recurring events,
   in-app reminders + Web Notifications, categories, multiple calendars,
   notes, search, and iCalendar (.ics) import / export.
   All data is stored locally on this device in localStorage.
   ===================================================================== */
(function () {
  'use strict';

  const K = {
    events: 'flipclock.calendar.events.v1',
    calendars: 'flipclock.calendar.calendars.v1',
    notes: 'flipclock.calendar.notes.v1',
    fired: 'flipclock.calendar.fired.v1',
  };

  const CATEGORIES = [
    { id: 'work', label: 'Work', color: '#6ea8ff' },
    { id: 'personal', label: 'Personal', color: '#e5a95c' },
    { id: 'family', label: 'Family', color: '#7ed9a5' },
    { id: 'health', label: 'Health', color: '#ff8bb3' },
    { id: 'study', label: 'Study', color: '#b48cff' },
    { id: 'other', label: 'Other', color: '#9aa7bd' },
  ];
  const CAL_COLORS = ['#6ea8ff', '#e5a95c', '#7ed9a5', '#ff8bb3', '#b48cff', '#4fd6c8', '#ff8a5c', '#9aa7bd'];
  const REPEATS = [
    ['none', 'Does not repeat'], ['daily', 'Every day'], ['weekly', 'Every week'],
    ['monthly', 'Every month'], ['yearly', 'Every year'],
  ];
  const REMINDERS = [
    [-1, 'No reminder'], [0, 'At start time'], [5, '5 minutes before'], [10, '10 minutes before'],
    [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before'],
  ];
  const DAY_MS = 86400000;

  function defaultCalendars() {
    return [
      { id: 'personal', name: 'Personal', color: '#6ea8ff', hidden: false },
      { id: 'work', name: 'Work', color: '#e5a95c', hidden: false },
      { id: 'family', name: 'Family', color: '#7ed9a5', hidden: false },
    ];
  }

  let events = [];
  let calendars = [];
  let notes = {};
  let fired = {};
  let booted = false;
  let initialized = false;
  let editingEventId = null;
  let editingCalId = null;
  let notesMonthShown = '';
  let notesSaveTimer = 0;
  let searchTimer = 0;
  let reminderTimer = 0;
  let lastReminderCheck = 0;

  let state = {
    view: 'month',
    cursor: startOfDay(new Date()),
    selected: startOfDay(new Date()),
    search: '',
    cat: 'all',
  };
  const activeReminders = [];

  const els = {};

  /* ---------- Small utilities ---------- */
  function pad2(n) { return String(n).padStart(2, '0'); }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function uid(prefix) { return prefix + ':' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function addMonths(d, n) { return new Date(d.getFullYear(), d.getMonth() + n, 1); }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }
  function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function ym(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    d.setHours(0, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  function parseTime(s) {
    const m = /^(\d{2}):(\d{2})/.exec(String(s || ''));
    if (!m) return null;
    return { h: Number(m[1]), m: Number(m[2]) };
  }
  function mondayIndex(d) { return (d.getDay() + 6) % 7; }
  function startOfWeek(d) { const x = startOfDay(d); return addDays(x, -mondayIndex(x)); }
  function endOfDayMs(d) { const x = startOfDay(d); return x.getTime() + DAY_MS - 1; }

  function fmtTime(ms, allDay) {
    if (allDay) return 'All day';
    const d = new Date(ms);
    try { return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  }
  function fmtDateShort(ms) {
    const d = new Date(ms);
    try { return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
    catch (e) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  }
  function fmtDateLong(d) {
    try { return d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); }
    catch (e) { return ymd(d); }
  }
  function fmtMonth(d, opts) {
    try { return d.toLocaleDateString(undefined, opts || { month: 'long', year: 'numeric' }); }
    catch (e) { return (d.getMonth() + 1) + '/' + d.getFullYear(); }
  }
  function fmtDow(i) {
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return names[i] || '';
  }
  function dateInputValue(ms) { const d = new Date(ms); return ymd(d); }
  function timeInputValue(ms) { const d = new Date(ms); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  function getCalendar(id) {
    return calendars.find((c) => c.id === id) || calendars[0] || { id: 'personal', name: 'Personal', color: '#6ea8ff', hidden: false };
  }
  function categoryInfo(id) {
    return CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];
  }
  function eventColor(ev) {
    const cal = getCalendar(ev.calendarId);
    return (cal && cal.color) || categoryInfo(ev.category).color;
  }
  function eventVisibleCalendar(ev) {
    const cal = getCalendar(ev.calendarId);
    return !cal.hidden;
  }
  function eventMatchesText(ev, q) {
    if (!q) return true;
    const hay = [ev.title, ev.location, ev.notes, categoryInfo(ev.category).label, getCalendar(ev.calendarId).name].join(' ').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((t) => hay.indexOf(t) >= 0);
  }
  function severityLabel(ri) {
    const hit = REMINDERS.find((r) => r[0] === Number(ri));
    return hit ? hit[1] : (Number(ri) < 0 ? 'No reminder' : Number(ri) + ' minutes before');
  }

  /* ---------- Storage ---------- */
  function loadAll() {
    try {
      const raw = JSON.parse(localStorage.getItem(K.events) || '[]');
      events = Array.isArray(raw) ? raw.map(normalizeEvent).filter(Boolean) : [];
    } catch (e) { events = []; }
    try {
      const rawC = JSON.parse(localStorage.getItem(K.calendars) || 'null');
      calendars = Array.isArray(rawC) && rawC.length
        ? rawC.filter((c) => c && typeof c === 'object' && c.id).map((c) => ({
          id: String(c.id),
          name: String(c.name || 'Calendar').slice(0, 40),
          color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#6ea8ff',
          hidden: !!c.hidden,
        }))
        : defaultCalendars();
    } catch (e) { calendars = defaultCalendars(); }
    if (!calendars.length) calendars = defaultCalendars();
    try {
      const rawN = JSON.parse(localStorage.getItem(K.notes) || '{}');
      notes = rawN && typeof rawN === 'object' && !Array.isArray(rawN) ? rawN : {};
    } catch (e) { notes = {}; }
    try {
      const rawF = JSON.parse(localStorage.getItem(K.fired) || '{}');
      fired = rawF && typeof rawF === 'object' && !Array.isArray(rawF) ? rawF : {};
    } catch (e) { fired = {}; }
  }
  function normalizeEvent(e) {
    if (!e || typeof e !== 'object') return null;
    const start = Number(e.start);
    if (!isFinite(start)) return null;
    let end = Number(e.end);
    if (!isFinite(end) || end < start) end = start + 3600000;
    const allDay = !!e.allDay;
    const rec = ['none', 'daily', 'weekly', 'monthly', 'yearly'].indexOf(e.recurrence) >= 0 ? e.recurrence : 'none';
    const until = rec === 'none' ? null : (Number.isFinite(Number(e.recurrenceUntil)) && Number(e.recurrenceUntil) > 0 ? Number(e.recurrenceUntil) : null);
    const ri = Number(e.reminderMin);
    return {
      id: String(e.id || uid('ev')),
      title: String(e.title || 'Untitled event').slice(0, 160),
      start: start,
      end: allDay ? Math.max(end, start + DAY_MS) : end,
      allDay: allDay,
      calendarId: String(e.calendarId || (calendars[0] && calendars[0].id) || 'personal'),
      category: CATEGORIES.some((c) => c.id === e.category) ? e.category : 'other',
      location: String(e.location || '').slice(0, 200),
      notes: String(e.notes || '').slice(0, 2000),
      recurrence: rec,
      recurrenceUntil: until,
      reminderMin: REMINDERS.some((r) => r[0] === ri) ? ri : -1,
      createdAt: Number(e.createdAt) || Date.now(),
      updatedAt: Number(e.updatedAt) || Number(e.createdAt) || Date.now(),
    };
  }
  function saveEvents() { try { localStorage.setItem(K.events, JSON.stringify(events)); } catch (e) { /* ignore */ } }
  function saveCalendars() { try { localStorage.setItem(K.calendars, JSON.stringify(calendars)); } catch (e) { /* ignore */ } }
  function saveNotes() { try { localStorage.setItem(K.notes, JSON.stringify(notes)); } catch (e) { /* ignore */ } }
  function saveFired() {
    try {
      const cutoff = Date.now() - 14 * DAY_MS;
      Object.keys(fired).forEach((k) => {
        const rec = fired[k];
        if (!rec || (!rec.snoozeUntil && rec.at < cutoff)) delete fired[k];
      });
      localStorage.setItem(K.fired, JSON.stringify(fired));
    } catch (e) { /* ignore */ }
  }

  function notifyChanged(extra) {
    try {
      window.dispatchEvent(new CustomEvent('split-calendar-changed', { detail: Object.assign({ events: events.length, calendars: calendars.length }, extra || {}) }));
    } catch (e) { /* ignore */ }
    if (window.SplitClockNativeWidgets && typeof window.SplitClockNativeWidgets.sync === 'function') {
      try { window.SplitClockNativeWidgets.sync(); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- Recurrence expansion ---------- */
  function occurrenceStart(ev, i) {
    const base = new Date(ev.start);
    if (ev.recurrence === 'daily') {
      return new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds()).getTime();
    }
    if (ev.recurrence === 'weekly') {
      return new Date(base.getFullYear(), base.getMonth(), base.getDate() + i * 7, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds()).getTime();
    }
    if (ev.recurrence === 'monthly') {
      const total = base.getMonth() + i;
      const y = base.getFullYear() + Math.floor(total / 12);
      const m = ((total % 12) + 12) % 12;
      const day = Math.min(base.getDate(), daysInMonth(y, m));
      return new Date(y, m, day, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds()).getTime();
    }
    if (ev.recurrence === 'yearly') {
      const y = base.getFullYear() + i;
      const m = base.getMonth();
      const day = Math.min(base.getDate(), daysInMonth(y, m));
      return new Date(y, m, day, base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds()).getTime();
    }
    return ev.start;
  }

  function occurrencesOfEvent(ev, rangeStart, rangeEnd) {
    const out = [];
    const dur = Math.max(0, ev.end - ev.start);
    if (!ev.recurrence || ev.recurrence === 'none') {
      if (ev.start < rangeEnd && ev.end > rangeStart) out.push({ ev: ev, start: ev.start, end: ev.end });
      return out;
    }
    const until = ev.recurrenceUntil;
    const hardEnd = until ? Math.min(rangeEnd, until + dur + 1) : rangeEnd;
    if (ev.start >= hardEnd) return out;
    for (let i = 0; i < 12000; i++) {
      const occ = occurrenceStart(ev, i);
      if (until && occ > until) break;
      if (occ >= hardEnd) break;
      if (occ + dur > rangeStart) out.push({ ev: ev, start: occ, end: occ + dur });
    }
    return out;
  }

  function instancesInRange(rangeStart, rangeEnd, opts) {
    opts = opts || {};
    const q = opts.search !== undefined ? String(opts.search || '') : state.search;
    const ql = q.trim().toLowerCase();
    const cat = opts.cat !== undefined ? opts.cat : state.cat;
    const respectFilters = opts.filters !== false;
    const out = [];
    events.forEach((ev) => {
      if (respectFilters && !eventVisibleCalendar(ev)) return;
      if (respectFilters && cat !== 'all' && ev.category !== cat) return;
      if (ql && !eventMatchesText(ev, ql)) return;
      occurrencesOfEvent(ev, rangeStart, rangeEnd).forEach((o) => out.push(o));
    });
    out.sort((a, b) => a.start - b.start || a.end - b.end || a.ev.title.localeCompare(b.ev.title));
    return out;
  }

  function dayKey(ms) { return ymd(new Date(ms)); }

  /* ---------- Rendering: surface ---------- */
  function renderPeriodTitle() {
    const el = document.getElementById('cal-period-title');
    if (!el) return;
    const c = state.cursor;
    if (state.view === 'month') el.textContent = fmtMonth(c, { month: 'long', year: 'numeric' });
    else if (state.view === 'year') el.textContent = String(c.getFullYear());
    else if (state.view === 'week') {
      const ws = startOfWeek(c);
      const we = addDays(ws, 6);
      const left = ws.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const right = we.toLocaleDateString(undefined, { month: ws.getMonth() === we.getMonth() ? undefined : 'short', day: 'numeric', year: 'numeric' });
      el.textContent = left + ' - ' + right;
    } else {
      el.textContent = fmtDateLong(c);
    }
  }

  function chipHtml(o) {
    const ev = o.ev;
    const color = eventColor(ev);
    const timeTxt = ev.allDay ? '' : '<span class="cal-chip-time">' + esc(fmtTime(o.start, false)) + '</span>';
    return '<button type="button" class="cal-chip-event' + (isInstanceDone(o) ? ' is-done' : '') + '" data-cal-edit="' + esc(ev.id) + '" style="--ev:' + esc(color) + '" title="' + esc(ev.title + ' - ' + fmtTime(o.start, ev.allDay)) + '">' +
      timeTxt + '<span class="cal-chip-title">' + esc(ev.title) + '</span></button>';
  }

  function renderMonthHtml() {
    const cur = state.cursor;
    const first = new Date(cur.getFullYear(), cur.getMonth(), 1);
    const gridStart = addDays(first, -mondayIndex(first));
    const gridEnd = addDays(gridStart, 42);
    const list = instancesInRange(gridStart.getTime(), gridEnd.getTime());
    const byDay = {};
    list.forEach((o) => {
      const k = dayKey(o.start);
      (byDay[k] = byDay[k] || []).push(o);
    });
    const today = new Date();
    const html = ['<div class="cal-month">'];
    html.push('<div class="cal-weekdays">');
    for (let i = 0; i < 7; i++) html.push('<div class="cal-weekday">' + esc(fmtDow(i)) + '</div>');
    html.push('</div><div class="cal-grid">');
    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      const k = ymd(d);
      const other = d.getMonth() !== cur.getMonth();
      const isToday = sameDay(d, today);
      const isSel = sameDay(d, state.selected);
      const weekend = d.getDay() === 0 || d.getDay() === 6;
      const items = byDay[k] || [];
      const cls = 'cal-cell' + (other ? ' is-other' : '') + (isToday ? ' is-today' : '') + (isSel ? ' is-selected' : '') + (weekend ? ' is-weekend' : '');
      html.push('<div class="' + cls + '" data-cal-cell="' + k + '">');
      html.push('<div class="cal-cell-head"><button type="button" class="cal-daynum" data-cal-act="day-view" data-date="' + k + '" title="Open ' + k + ' in day view">' + d.getDate() + '</button>' +
        '<button type="button" class="cal-cell-add" data-cal-new="' + k + '" title="Add event on ' + k + '" aria-label="Add event on ' + k + '"><svg class="icon icon-xs"><use href="#i-plus"/></svg></button></div>');
      html.push('<div class="cal-cell-events">');
      const shown = items.slice(0, 3);
      shown.forEach((o) => html.push(chipHtml(o)));
      if (items.length > 3) html.push('<button type="button" class="cal-chip-more" data-cal-act="day-view" data-date="' + k + '">+' + (items.length - 3) + ' more</button>');
      html.push('</div></div>');
    }
    html.push('</div></div>');
    return html.join('');
  }

  function renderWeekHtml() {
    const ws = startOfWeek(state.cursor);
    const we = addDays(ws, 7);
    const list = instancesInRange(ws.getTime(), we.getTime());
    const byDay = {};
    list.forEach((o) => {
      const k = dayKey(o.start);
      (byDay[k] = byDay[k] || []).push(o);
    });
    const today = new Date();
    const html = ['<div class="cal-week">'];
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const k = ymd(d);
      const items = byDay[k] || [];
      const isToday = sameDay(d, today);
      html.push('<div class="cal-week-col' + (isToday ? ' is-today' : '') + '">');
      html.push('<button type="button" class="cal-week-head" data-cal-act="day-view" data-date="' + k + '" title="Open day view">' +
        '<span class="cal-week-dow">' + fmtDow(mondayIndex(d)) + '</span>' +
        '<span class="cal-week-date">' + d.getDate() + (d.getDate() === 1 || i === 0 ? ' ' + d.toLocaleDateString(undefined, { month: 'short' }) : '') + '</span></button>');
      html.push('<div class="cal-week-body">');
      if (!items.length) html.push('<div class="cal-empty-hint" style="padding:14px 2px;font-size:11px">No events</div>');
      items.forEach((o) => {
        const ev = o.ev;
        html.push('<button type="button" class="cal-event-row' + (isInstanceDone(o) ? ' is-done' : '') + '" data-cal-edit="' + esc(ev.id) + '" style="--ev:' + esc(eventColor(ev)) + '">' +
          '<span class="cal-event-time">' + esc(ev.allDay ? 'All day' : fmtTime(o.start, false)) + '</span>' +
          '<span class="cal-event-title">' + esc(ev.title) + '</span></button>');
      });
      html.push('<button type="button" class="cal-week-add" data-cal-new="' + k + '">+ Add</button>');
      html.push('</div></div>');
    }
    html.push('</div>');
    return html.join('');
  }

  function isInstanceDone(o) {
    return o.end < Date.now() && false; /* past events stay readable - no strike-through */
  }

  function renderDayHtml() {
    const d = state.cursor;
    const ds = startOfDay(d).getTime();
    const de = ds + DAY_MS;
    const list = instancesInRange(ds, de);
    const allDay = list.filter((o) => o.ev.allDay);
    const timed = list.filter((o) => !o.ev.allDay);
    const html = ['<div class="cal-day">'];
    html.push('<div class="cal-day-head"><div class="cal-day-summary">' + list.length + ' event' + (list.length === 1 ? '' : 's') + ' on ' + esc(fmtDateLong(d)) + '</div>' +
      '<button type="button" class="cal-btn is-primary" data-cal-new="' + ymd(d) + '">+ New event on this day</button></div>');
    if (!list.length) {
      html.push('<div class="cal-empty-hint"><strong>No events scheduled.</strong><br/>Click "New event on this day" or press New Event to add one. Events, reminders and notes are stored locally on this device.</div>');
    }
    const card = (o) => {
      const ev = o.ev;
      const cal = getCalendar(ev.calendarId);
      const cat = categoryInfo(ev.category);
      const timeRange = ev.allDay ? 'All day' : fmtTime(o.start, false) + ' - ' + fmtTime(o.end, false);
      const durMin = Math.max(1, Math.round((o.end - o.start) / 60000));
      const durTxt = ev.allDay ? '' : (durMin >= 60 ? Math.floor(durMin / 60) + 'h ' + (durMin % 60 ? (durMin % 60) + 'm' : '') : durMin + 'm');
      return '<div class="cal-day-event" style="--ev:' + esc(eventColor(ev)) + '">' +
        '<div class="cal-day-event-time"><strong>' + esc(ev.allDay ? 'All day' : fmtTime(o.start, false)) + '</strong><span>' + esc(ev.allDay ? fmtDateShort(o.start) : (durTxt ? durTxt + ' - ends ' + fmtTime(o.end, false) : '')) + '</span></div>' +
        '<div class="cal-day-event-main">' +
        '<div class="cal-day-event-title">' + esc(ev.title) + '</div>' +
        '<div class="cal-day-event-meta">' +
        '<span class="cal-tag">' + esc(cat.label) + '</span>' +
        '<span>' + esc(cal.name) + '</span>' +
        (ev.location ? '<span>Location: ' + esc(ev.location) + '</span>' : '') +
        (ev.recurrence !== 'none' ? '<span>Repeats ' + esc(ev.recurrence) + '</span>' : '') +
        (ev.reminderMin >= 0 ? '<span>Reminder: ' + esc(severityLabel(ev.reminderMin)) + '</span>' : '') +
        '</div>' +
        (ev.notes ? '<div class="cal-day-event-note">' + esc(ev.notes) + '</div>' : '') +
        '</div>' +
        '<div class="cal-day-event-actions">' +
        '<button type="button" class="cal-icon-btn" data-cal-edit="' + esc(ev.id) + '" title="Edit event" aria-label="Edit event"><svg class="icon icon-xs"><use href="#i-edit"/></svg></button>' +
        '<button type="button" class="cal-icon-btn is-danger" data-cal-delete="' + esc(ev.id) + '" title="Delete event" aria-label="Delete event"><svg class="icon icon-xs"><use href="#i-trash"/></svg></button>' +
        '</div></div>';
    };
    if (allDay.length) {
      html.push('<div class="cal-day-section-title">All day</div><div class="cal-day-list">' + allDay.map(card).join('') + '</div>');
    }
    if (timed.length) {
      html.push('<div class="cal-day-section-title">Scheduled (' + timed.length + ')</div><div class="cal-day-list">' + timed.map(card).join('') + '</div>');
    }
    html.push('</div>');
    return html.join('');
  }

  function renderYearHtml() {
    const year = state.cursor.getFullYear();
    const rangeStart = new Date(year, 0, 1).getTime();
    const rangeEnd = new Date(year + 1, 0, 1).getTime();
    const list = instancesInRange(rangeStart, rangeEnd);
    const marks = {};
    list.forEach((o) => {
      const k = dayKey(o.start);
      if (!marks[k]) marks[k] = { count: 0, color: eventColor(o.ev) };
      marks[k].count += 1;
    });
    const today = new Date();
    const html = ['<div class="cal-year">'];
    for (let m = 0; m < 12; m++) {
      const first = new Date(year, m, 1);
      const dim = daysInMonth(year, m);
      const pad = mondayIndex(first);
      const monthLabel = first.toLocaleDateString(undefined, { month: 'long' });
      html.push('<div class="cal-year-month' + (m === today.getMonth() && year === today.getFullYear() ? ' is-current' : '') + '">');
      html.push('<button type="button" class="cal-year-title" data-cal-act="month-view" data-month="' + year + '-' + pad2(m + 1) + '">' + esc(monthLabel) + '</button>');
      html.push('<div class="cal-mini-weekdays">' + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => '<span>' + x + '</span>').join('') + '</div>');
      html.push('<div class="cal-mini-grid">');
      for (let i = 0; i < pad; i++) html.push('<span class="cal-mini-cell is-other" aria-hidden="true"></span>');
      for (let day = 1; day <= dim; day++) {
        const d = new Date(year, m, day);
        const k = ymd(d);
        const mk = marks[k];
        const isToday = sameDay(d, today);
        const cls = 'cal-mini-cell' + (isToday ? ' is-today' : '') + (mk ? ' has-events' : '');
        html.push('<button type="button" class="' + cls + '" data-cal-act="day-view" data-date="' + k + '"' +
          (mk ? ' style="--ev:' + esc(mk.color) + '" title="' + mk.count + ' event' + (mk.count === 1 ? '' : 's') + ' on ' + k + '"' : ' title="' + k + '"') + '>' + day + '</button>');
      }
      html.push('</div></div>');
    }
    html.push('</div>');
    return html.join('');
  }

  function renderSearchHtml() {
    const q = state.search.trim().toLowerCase();
    const cat = state.cat;
    const matches = events.filter((ev) => {
      if (!eventVisibleCalendar(ev)) return false;
      if (cat !== 'all' && ev.category !== cat) return false;
      return eventMatchesText(ev, q);
    }).sort((a, b) => a.start - b.start);
    const html = ['<div class="cal-results">'];
    html.push('<div class="cal-results-head"><span><strong>' + matches.length + '</strong> event' + (matches.length === 1 ? '' : 's') + ' matching "' + esc(state.search.trim()) + '"' + (cat !== 'all' ? ' in ' + esc(categoryInfo(cat).label) : '') + '</span>' +
      '<button type="button" class="cal-btn" data-cal-act="clear-search">Clear search</button></div>');
    if (!matches.length) {
      html.push('<div class="cal-empty-hint">No events match your search. Try another keyword or set the category filter to All categories.</div>');
    } else {
      matches.slice(0, 80).forEach((ev) => {
        const cal = getCalendar(ev.calendarId);
        const d = new Date(ev.start);
        const when = ev.allDay ? fmtDateShort(ev.start) + ' - All day' : fmtDateShort(ev.start) + ' - ' + fmtTime(ev.start, false);
        const rep = ev.recurrence !== 'none' ? ' - repeats ' + ev.recurrence : '';
        html.push('<button type="button" class="cal-result-row" data-cal-result="' + esc(ev.id) + '" style="--ev:' + esc(eventColor(ev)) + '">' +
          '<span class="cal-result-date">' + esc(when) + '</span>' +
          '<span class="cal-result-main"><span class="cal-result-title">' + esc(ev.title) + '</span>' +
          '<span class="cal-result-sub">' + esc(cal.name + ' - ' + categoryInfo(ev.category).label + rep + (ev.location ? ' - ' + ev.location : '')) + '</span></span>' +
          '<span class="cal-day-event-meta">' + esc(ymd(d)) + '</span></button>');
      });
      if (matches.length > 80) html.push('<div class="cal-results-head">Showing first 80 of ' + matches.length + ' matches - refine your search to narrow the list.</div>');
    }
    html.push('</div>');
    return html.join('');
  }

  function renderSurface() {
    if (!els.surface) return;
    if (state.search.trim()) els.surface.innerHTML = renderSearchHtml();
    else if (state.view === 'week') els.surface.innerHTML = renderWeekHtml();
    else if (state.view === 'day') els.surface.innerHTML = renderDayHtml();
    else if (state.view === 'year') els.surface.innerHTML = renderYearHtml();
    else els.surface.innerHTML = renderMonthHtml();
  }

  /* ---------- Rendering: side panel ---------- */
  function renderSide() {
    renderCalendarsList();
    renderUpcoming();
    renderNotes(true);
  }

  function renderCalendarsList() {
    if (!els.calList) return;
    const html = calendars.map((c) => {
      const count = events.filter((e) => e.calendarId === c.id).length;
      return '<div class="cal-cal-row" data-cal-row="' + esc(c.id) + '">' +
        '<button type="button" class="cal-cal-toggle' + (c.hidden ? '' : ' is-on') + '" data-cal-toggle-cal="' + esc(c.id) + '" role="checkbox" aria-checked="' + (c.hidden ? 'false' : 'true') + '" aria-label="Show ' + esc(c.name) + '" style="--cal-color:' + esc(c.color) + '"><svg class="icon icon-xs"><use href="#i-check"/></svg></button>' +
        '<span class="cal-cal-name" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' +
        '<span class="cal-cal-count">' + count + '</span>' +
        '<button type="button" class="cal-cal-edit" data-cal-edit-cal="' + esc(c.id) + '" title="Edit calendar" aria-label="Edit calendar ' + esc(c.name) + '"><svg class="icon icon-xs"><use href="#i-edit"/></svg></button>' +
        '</div>';
    }).join('');
    els.calList.innerHTML = html;
  }

  function upcomingData(days, limit) {
    const now = Date.now();
    const list = instancesInRange(now - 60000, now + (days || 30) * DAY_MS);
    return list.slice(0, limit || 10).map((o) => ({
      id: o.ev.id, title: o.ev.title, start: o.start, end: o.end, allDay: o.ev.allDay,
      color: eventColor(o.ev), calendar: getCalendar(o.ev.calendarId).name,
      category: o.ev.category, location: o.ev.location,
    }));
  }

  function renderUpcoming() {
    if (!els.upcoming) return;
    const open = upcomingData(30, 50);
    const next7 = open.filter((o) => o.start <= Date.now() + 7 * DAY_MS);
    if (els.upCount) els.upCount.textContent = String(next7.length);
    if (!open.length) {
      els.upcoming.innerHTML = '<div class="cal-up-empty">No upcoming events in the next 30 days. Add an event to see it here.</div>';
      return;
    }
    const today = startOfDay(new Date());
    els.upcoming.innerHTML = open.slice(0, 12).map((o) => {
      const d = new Date(o.start);
      let dayTxt = fmtDateShort(o.start);
      if (sameDay(d, today)) dayTxt = 'Today';
      else if (sameDay(d, addDays(today, 1))) dayTxt = 'Tomorrow';
      const when = dayTxt + (o.allDay ? ' - All day' : ' - ' + fmtTime(o.start, false));
      return '<button type="button" class="cal-up-item" data-cal-edit="' + esc(o.id) + '" style="--ev:' + esc(o.color) + '">' +
        '<span class="cal-up-dot"></span>' +
        '<span class="cal-up-main"><span class="cal-up-title">' + esc(o.title) + '</span>' +
        '<span class="cal-up-when">' + esc(when + ' - ' + o.calendar) + '</span></span></button>';
    }).join('');
  }

  function currentNotesKey() { return ym(state.cursor); }
  function renderNotes(force) {
    if (!els.notes) return;
    const key = currentNotesKey();
    if (!force && notesMonthShown === key) return;
    notesMonthShown = key;
    els.notes.value = notes[key] || '';
    const monthName = state.cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    els.notes.placeholder = 'Notes for ' + monthName + ' - reminders, ideas, meeting notes...';
    if (els.notesState) els.notesState.textContent = 'Saved';
  }

  function flushNotes() {
    clearTimeout(notesSaveTimer);
    notesSaveTimer = 0;
    const key = currentNotesKey();
    if (!els.notes) return;
    const val = els.notes.value;
    if (val) notes[key] = val; else delete notes[key];
    saveNotes();
    if (els.notesState) els.notesState.textContent = 'Saved';
    notifyChanged({ notes: true });
  }

  function syncControls() {
    const seg = els.root ? els.root.querySelectorAll('[data-cal-view]') : [];
    Array.prototype.forEach.call(seg, (b) => {
      const on = b.dataset.calView === state.view && !state.search.trim();
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (els.search && els.search.value !== state.search) els.search.value = state.search;
    if (els.catFilter && els.catFilter.value !== state.cat) els.catFilter.value = state.cat;
  }

  function renderAll() {
    if (!els.root) return;
    syncControls();
    renderPeriodTitle();
    renderSurface();
    renderSide();
  }

  /* ---------- Date navigation ---------- */
  function navigate(dir) {
    const c = state.cursor;
    if (state.search.trim()) {
      /* Navigate calendar period while keeping search active is confusing; clear search instead. */
      state.search = '';
      if (els.search) els.search.value = '';
    }
    if (state.view === 'month') { state.cursor = new Date(c.getFullYear(), c.getMonth() + dir, 1); }
    else if (state.view === 'week') { state.cursor = addDays(c, dir * 7); }
    else if (state.view === 'day') { state.cursor = addDays(c, dir); state.selected = startOfDay(state.cursor); }
    else { state.cursor = new Date(c.getFullYear() + dir, c.getMonth(), 1); }
    if (state.view !== 'day') state.selected = startOfDay(state.cursor);
    renderAll();
  }

  function goToday() {
    const t = startOfDay(new Date());
    state.cursor = t;
    state.selected = t;
    state.search = '';
    if (els.search) els.search.value = '';
    renderAll();
  }

  function openDay(dateStr) {
    const d = parseYmd(dateStr);
    if (!d) return;
    state.cursor = d;
    state.selected = d;
    state.view = 'day';
    state.search = '';
    if (els.search) els.search.value = '';
    renderAll();
  }

  function openMonth(monthStr) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(monthStr || ''));
    if (!m) return;
    state.cursor = startOfDay(new Date(Number(m[1]), Number(m[2]) - 1, 1));
    state.selected = startOfDay(new Date(state.cursor));
    state.view = 'month';
    state.search = '';
    if (els.search) els.search.value = '';
    renderAll();
  }

  /* ---------- Event CRUD ---------- */
  function getEvent(id) { return events.find((e) => e.id === id) || null; }

  function addEvent(raw) {
    const ev = normalizeEvent(Object.assign({ id: uid('ev'), createdAt: Date.now() }, raw || {}));
    if (!ev) return null;
    events.push(ev);
    saveEvents();
    notifyChanged({ action: 'add', id: ev.id });
    return ev;
  }

  function updateEvent(id, patch) {
    const idx = events.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const merged = normalizeEvent(Object.assign({}, events[idx], patch, { id: id, updatedAt: Date.now() }));
    if (!merged) return null;
    events[idx] = merged;
    saveEvents();
    notifyChanged({ action: 'update', id: id });
    return merged;
  }

  function deleteEvent(id) {
    const idx = events.findIndex((e) => e.id === id);
    if (idx < 0) return false;
    events.splice(idx, 1);
    saveEvents();
    notifyChanged({ action: 'delete', id: id });
    return true;
  }

  /* ---------- Modals ---------- */
  function ensureModals() {
    if (document.getElementById('cal-event-modal')) return;
    const wrap = document.createElement('div');
    wrap.className = 'cal-modal-backdrop';
    wrap.id = 'cal-event-modal';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="cal-modal" role="dialog" aria-modal="true" aria-labelledby="cal-event-modal-title">' +
      '<div class="cal-modal-head"><h2 id="cal-event-modal-title">New Event</h2>' +
      '<button type="button" class="cal-icon-btn" data-cal-modal-close aria-label="Close"><svg class="icon icon-xs"><use href="#i-close"/></svg></button></div>' +
      '<form class="cal-form" id="cal-event-form" novalidate>' +
      '<label class="cal-form-field"><span>Title</span><input id="cal-ev-title" type="text" maxlength="160" placeholder="Event title" autocomplete="off" /></label>' +
      '<label class="cal-form-check"><input id="cal-ev-allday" type="checkbox" /><span>All-day event</span></label>' +
      '<div class="cal-form-grid2">' +
      '<label class="cal-form-field"><span>Start date</span><input id="cal-ev-start-date" type="date" /></label>' +
      '<label class="cal-form-field" id="cal-ev-start-time-wrap"><span>Start time</span><input id="cal-ev-start-time" type="time" /></label>' +
      '</div>' +
      '<div class="cal-form-grid2">' +
      '<label class="cal-form-field"><span>End date</span><input id="cal-ev-end-date" type="date" /></label>' +
      '<label class="cal-form-field" id="cal-ev-end-time-wrap"><span>End time</span><input id="cal-ev-end-time" type="time" /></label>' +
      '</div>' +
      '<div class="cal-form-grid2">' +
      '<label class="cal-form-field"><span>Calendar</span><select id="cal-ev-calendar"></select></label>' +
      '<label class="cal-form-field"><span>Category</span><select id="cal-ev-category"></select></label>' +
      '</div>' +
      '<label class="cal-form-field"><span>Location</span><input id="cal-ev-location" type="text" maxlength="200" placeholder="Optional location" autocomplete="off" /></label>' +
      '<label class="cal-form-field"><span>Notes</span><textarea id="cal-ev-notes" maxlength="2000" placeholder="Optional description"></textarea></label>' +
      '<div class="cal-form-grid2">' +
      '<label class="cal-form-field"><span>Repeat</span><select id="cal-ev-repeat"></select></label>' +
      '<label class="cal-form-field" id="cal-ev-until-wrap"><span>Repeat until (optional)</span><input id="cal-ev-until" type="date" /></label>' +
      '</div>' +
      '<label class="cal-form-field"><span>Reminder</span><select id="cal-ev-reminder"></select></label>' +
      '<div class="cal-notify-row"><span id="cal-notify-status">Reminders show an in-app banner and toast while SPLIT is running.</span>' +
      '<button type="button" class="cal-btn" id="cal-notify-enable">Enable system notifications</button></div>' +
      '<div class="cal-form-note" id="cal-repeat-note" hidden>Recurring series - edits and deletion apply to the whole series.</div>' +
      '<div class="cal-form-error" id="cal-ev-error" role="alert"></div>' +
      '<div class="cal-form-actions">' +
      '<button type="button" class="cal-btn is-danger cal-btn-delete" id="cal-ev-delete" hidden>Delete</button>' +
      '<button type="button" class="cal-btn" data-cal-modal-close>Cancel</button>' +
      '<button type="submit" class="cal-btn is-primary" id="cal-ev-save">Save Event</button>' +
      '</div>' +
      '</form></div>';
    document.body.appendChild(wrap);

    const calWrap = document.createElement('div');
    calWrap.className = 'cal-modal-backdrop';
    calWrap.id = 'cal-cal-modal';
    calWrap.hidden = true;
    calWrap.innerHTML =
      '<div class="cal-modal" role="dialog" aria-modal="true" aria-labelledby="cal-cal-modal-title" style="width:min(420px,100%)">' +
      '<div class="cal-modal-head"><h2 id="cal-cal-modal-title">New Calendar</h2>' +
      '<button type="button" class="cal-icon-btn" data-cal-modal-close aria-label="Close"><svg class="icon icon-xs"><use href="#i-close"/></svg></button></div>' +
      '<form class="cal-form" id="cal-cal-form" novalidate>' +
      '<label class="cal-form-field"><span>Calendar name</span><input id="cal-cal-name" type="text" maxlength="40" placeholder="e.g. University, Clients, Gym" autocomplete="off" /></label>' +
      '<div class="cal-form-field"><span>Colour</span><div class="cal-form-color-row"><input id="cal-cal-color" type="color" value="#6ea8ff" />' +
      '<div class="cal-form-swatches" id="cal-cal-swatches">' + CAL_COLORS.map((c) => '<button type="button" class="cal-swatch-dot" data-cal-swatch="' + c + '" style="background:' + c + '"></button>').join('') + '</div></div></div>' +
      '<div class="cal-form-error" id="cal-cal-error" role="alert"></div>' +
      '<div class="cal-form-actions">' +
      '<button type="button" class="cal-btn is-danger cal-btn-delete" id="cal-cal-delete" hidden>Delete calendar</button>' +
      '<button type="button" class="cal-btn" data-cal-modal-close>Cancel</button>' +
      '<button type="submit" class="cal-btn is-primary">Save Calendar</button>' +
      '</div>' +
      '<div class="cal-form-note" id="cal-cal-note"></div>' +
      '</form></div>';
    document.body.appendChild(calWrap);

    const evModal = document.getElementById('cal-event-modal');
    evModal.addEventListener('click', (e) => {
      if (e.target === evModal || e.target.closest('[data-cal-modal-close]')) { evModal.hidden = true; return; }
      if (e.target.closest('#cal-ev-delete')) { onEventDeleteClick(); return; }
      if (e.target.closest('#cal-notify-enable')) { requestNotifyPermission(); return; }
    });
    const calModal = document.getElementById('cal-cal-modal');
    calModal.addEventListener('click', (e) => {
      if (e.target === calModal || e.target.closest('[data-cal-modal-close]')) { calModal.hidden = true; return; }
      if (e.target.closest('#cal-cal-delete')) { onCalendarDelete(); return; }
      if (e.target.closest('[data-cal-swatch]')) {
        const c = e.target.closest('[data-cal-swatch]').dataset.calSwatch;
        const inp = document.getElementById('cal-cal-color');
        if (inp) inp.value = c;
        return;
      }
    });
    document.getElementById('cal-event-form').addEventListener('submit', onEventSubmit);
    document.getElementById('cal-event-form').addEventListener('change', (e) => {
      if (e.target.id === 'cal-ev-allday') syncEventModalFields();
      if (e.target.id === 'cal-ev-repeat') syncEventModalFields();
    });
    document.getElementById('cal-cal-form').addEventListener('submit', onCalendarSubmit);
    document.getElementById('cal-cal-name').addEventListener('input', () => { const err = document.getElementById('cal-cal-error'); if (err) err.textContent = ''; });
  }

  function fillSelect(el, items) {
    if (!el) return;
    el.innerHTML = items.map((it) => '<option value="' + esc(it[0]) + '">' + esc(it[1]) + '</option>').join('');
  }

  function syncEventModalFields() {
    const allDay = document.getElementById('cal-ev-allday').checked;
    const st = document.getElementById('cal-ev-start-time-wrap');
    const et = document.getElementById('cal-ev-end-time-wrap');
    if (st) st.style.display = allDay ? 'none' : '';
    if (et) et.style.display = allDay ? 'none' : '';
    const rep = document.getElementById('cal-ev-repeat').value;
    const untilWrap = document.getElementById('cal-ev-until-wrap');
    if (untilWrap) untilWrap.style.display = rep === 'none' ? 'none' : '';
    const note = document.getElementById('cal-repeat-note');
    if (note) note.hidden = !(editingEventId && rep !== 'none');
    updateNotifyUi();
  }

  function updateNotifyUi() {
    const status = document.getElementById('cal-notify-status');
    const btn = document.getElementById('cal-notify-enable');
    if (!status || !btn) return;
    if (typeof window.Notification === 'undefined') {
      status.textContent = 'System notifications are not available in this host; in-app banner and toast reminders still work while SPLIT is running.';
      btn.disabled = true;
      btn.style.display = 'none';
      return;
    }
    const perm = window.Notification.permission;
    if (perm === 'granted') {
      status.textContent = 'System notifications are enabled for this device. Reminders also show an in-app banner while SPLIT is open.';
      btn.textContent = 'Notifications on';
      btn.disabled = true;
    } else if (perm === 'denied') {
      status.textContent = 'System notifications are blocked in this browser/WebView. In-app banner and toast reminders still work while SPLIT is running.';
      btn.textContent = 'Blocked';
      btn.disabled = true;
    } else {
      status.textContent = 'Allow system notifications to see reminders outside the app (only works while SPLIT is open in the background). In-app reminders work regardless.';
      btn.textContent = 'Enable system notifications';
      btn.disabled = false;
    }
  }

  function requestNotifyPermission() {
    if (typeof window.Notification === 'undefined') return;
    try {
      const res = window.Notification.requestPermission();
      if (res && typeof res.then === 'function') res.then(() => updateNotifyUi()).catch(() => updateNotifyUi());
      else setTimeout(updateNotifyUi, 400);
    } catch (e) { updateNotifyUi(); }
  }

  function openEventModal(eventId, dateStr) {
    ensureModals();
    const modal = document.getElementById('cal-event-modal');
    if (!modal) return;
    editingEventId = eventId || null;
    const titleEl = document.getElementById('cal-event-modal-title');
    fillSelect(document.getElementById('cal-ev-calendar'), calendars.map((c) => [c.id, c.name]));
    fillSelect(document.getElementById('cal-ev-category'), CATEGORIES.map((c) => [c.id, c.label]));
    fillSelect(document.getElementById('cal-ev-repeat'), REPEATS);
    fillSelect(document.getElementById('cal-ev-reminder'), REMINDERS);
    document.getElementById('cal-ev-error').textContent = '';
    const delBtn = document.getElementById('cal-ev-delete');
    const existing = eventId ? getEvent(eventId) : null;
    if (existing) {
      document.getElementById('cal-ev-title').value = existing.title;
      document.getElementById('cal-ev-allday').checked = existing.allDay;
      document.getElementById('cal-ev-start-date').value = dateInputValue(existing.start);
      document.getElementById('cal-ev-start-time').value = timeInputValue(existing.start);
      const endShown = existing.allDay ? existing.end - DAY_MS : existing.end;
      document.getElementById('cal-ev-end-date').value = dateInputValue(endShown);
      document.getElementById('cal-ev-end-time').value = timeInputValue(endShown);
      document.getElementById('cal-ev-calendar').value = calendars.some((c) => c.id === existing.calendarId) ? existing.calendarId : calendars[0].id;
      document.getElementById('cal-ev-category').value = existing.category;
      document.getElementById('cal-ev-location').value = existing.location;
      document.getElementById('cal-ev-notes').value = existing.notes;
      document.getElementById('cal-ev-repeat').value = existing.recurrence;
      document.getElementById('cal-ev-until').value = existing.recurrenceUntil ? dateInputValue(existing.recurrenceUntil) : '';
      document.getElementById('cal-ev-reminder').value = String(existing.reminderMin);
      titleEl.textContent = 'Edit Event';
      delBtn.hidden = false;
      delBtn.dataset.armed = '0';
      delBtn.textContent = 'Delete';
    } else {
      const base = dateStr ? (parseYmd(dateStr) || new Date()) : new Date(state.selected || new Date());
      let startMs;
      const now = new Date();
      if (!dateStr && sameDay(base, now)) {
        startMs = now.getTime();
        startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), Math.ceil(now.getMinutes() / 15) * 15, 0, 0).getTime();
        if (startMs < now.getTime()) startMs += 15 * 60000;
      } else {
        startMs = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 9, 0, 0, 0).getTime();
      }
      const endMs = startMs + 3600000;
      document.getElementById('cal-ev-title').value = '';
      document.getElementById('cal-ev-allday').checked = false;
      document.getElementById('cal-ev-start-date').value = dateInputValue(startMs);
      document.getElementById('cal-ev-start-time').value = timeInputValue(startMs);
      document.getElementById('cal-ev-end-date').value = dateInputValue(endMs);
      document.getElementById('cal-ev-end-time').value = timeInputValue(endMs);
      document.getElementById('cal-ev-calendar').value = calendars[0].id;
      document.getElementById('cal-ev-category').value = 'personal';
      document.getElementById('cal-ev-location').value = '';
      document.getElementById('cal-ev-notes').value = '';
      document.getElementById('cal-ev-repeat').value = 'none';
      document.getElementById('cal-ev-until').value = '';
      document.getElementById('cal-ev-reminder').value = '15';
      titleEl.textContent = 'New Event';
      delBtn.hidden = true;
    }
    syncEventModalFields();
    modal.hidden = false;
    setTimeout(() => { try { document.getElementById('cal-ev-title').focus(); } catch (e) { /* ignore */ } }, 30);
  }

  function combineDateTime(dateStr, timeStr, defaultHour) {
    const d = parseYmd(dateStr);
    if (!d) return null;
    const t = parseTime(timeStr) || { h: defaultHour || 0, m: 0 };
    d.setHours(t.h, t.m, 0, 0);
    return d.getTime();
  }

  function onEventSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('cal-ev-error');
    const setErr = (m) => { if (errEl) errEl.textContent = m; };
    const title = document.getElementById('cal-ev-title').value.trim();
    if (!title) { setErr('Enter a title for the event.'); return; }
    const allDay = document.getElementById('cal-ev-allday').checked;
    const sd = document.getElementById('cal-ev-start-date').value;
    const ed = document.getElementById('cal-ev-end-date').value;
    if (!sd || !ed) { setErr('Choose a start date and an end date.'); return; }
    const startDay = parseYmd(sd), endDay = parseYmd(ed);
    if (!startDay || !endDay) { setErr('That date is not valid.'); return; }
    let start, end;
    if (allDay) {
      if (endDay.getTime() < startDay.getTime()) { setErr('The end date must be on or after the start date.'); return; }
      start = startDay.getTime();
      end = endDay.getTime() + DAY_MS;
    } else {
      start = combineDateTime(sd, document.getElementById('cal-ev-start-time').value, 0);
      end = combineDateTime(ed, document.getElementById('cal-ev-end-time').value, 0);
      if (start == null || end == null) { setErr('Choose valid start and end times.'); return; }
      if (end <= start) { setErr('The end time must be after the start time.'); return; }
    }
    const repeat = document.getElementById('cal-ev-repeat').value;
    let until = null;
    if (repeat !== 'none') {
      const uv = document.getElementById('cal-ev-until').value;
      if (uv) {
        const ud = parseYmd(uv);
        if (!ud) { setErr('The repeat-until date is not valid.'); return; }
        if (ud.getTime() < startOfDay(new Date(start)).getTime()) { setErr('Repeat-until must be on or after the start date.'); return; }
        until = endOfDayMs(ud);
      }
    }
    const payload = {
      title: title.slice(0, 160),
      allDay: allDay,
      start: start,
      end: end,
      calendarId: document.getElementById('cal-ev-calendar').value || calendars[0].id,
      category: document.getElementById('cal-ev-category').value,
      location: document.getElementById('cal-ev-location').value.trim().slice(0, 200),
      notes: document.getElementById('cal-ev-notes').value.trim().slice(0, 2000),
      recurrence: repeat,
      recurrenceUntil: until,
      reminderMin: Number(document.getElementById('cal-ev-reminder').value),
    };
    if (editingEventId) {
      const updated = updateEvent(editingEventId, payload);
      if (!updated) { setErr('That event no longer exists.'); return; }
      toastMsg('Event updated');
    } else {
      const ev = addEvent(payload);
      if (!ev) { setErr('Could not save that event.'); return; }
      toastMsg('Event added');
    }
    editingEventId = null;
    document.getElementById('cal-event-modal').hidden = true;
    renderAll();
  }

  function onEventDeleteClick() {
    const btn = document.getElementById('cal-ev-delete');
    if (!editingEventId || !btn) return;
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Click again to delete series';
      return;
    }
    deleteEvent(editingEventId);
    editingEventId = null;
    document.getElementById('cal-event-modal').hidden = true;
    renderAll();
    toastMsg('Event deleted');
  }

  function openCalendarModal(calId) {
    ensureModals();
    const modal = document.getElementById('cal-cal-modal');
    if (!modal) return;
    editingCalId = calId || null;
    const existing = calId ? calendars.find((c) => c.id === calId) : null;
    document.getElementById('cal-cal-modal-title').textContent = existing ? 'Edit Calendar' : 'New Calendar';
    document.getElementById('cal-cal-name').value = existing ? existing.name : '';
    document.getElementById('cal-cal-color').value = existing ? existing.color : CAL_COLORS[(calendars.length + 2) % CAL_COLORS.length];
    document.getElementById('cal-cal-error').textContent = '';
    const del = document.getElementById('cal-cal-delete');
    del.hidden = !existing;
    del.textContent = 'Delete calendar';
    const note = document.getElementById('cal-cal-note');
    if (note) note.textContent = existing ? 'Deleting a calendar moves its events to the first remaining calendar. Hiding a calendar keeps its events but removes them from the calendar views and reminders.' : 'Calendars group events with their own colour and visibility. Everything stays local on this device.';
    modal.hidden = false;
    setTimeout(() => { try { document.getElementById('cal-cal-name').focus(); } catch (e) { /* ignore */ } }, 30);
  }

  function onCalendarSubmit(e) {
    e.preventDefault();
    const errEl = document.getElementById('cal-cal-error');
    const name = document.getElementById('cal-cal-name').value.trim();
    const color = document.getElementById('cal-cal-color').value;
    if (!name) { if (errEl) errEl.textContent = 'Enter a calendar name.'; return; }
    if (!/^#[0-9a-f]{6}$/i.test(color)) { if (errEl) errEl.textContent = 'Pick a valid colour.'; return; }
    if (editingCalId) {
      const cal = calendars.find((c) => c.id === editingCalId);
      if (cal) { cal.name = name.slice(0, 40); cal.color = color; }
      toastMsg('Calendar updated');
    } else {
      calendars.push({ id: uid('cal'), name: name.slice(0, 40), color: color, hidden: false });
      toastMsg('Calendar added');
    }
    editingCalId = null;
    saveCalendars();
    document.getElementById('cal-cal-modal').hidden = true;
    notifyChanged({ action: 'calendars' });
    renderAll();
  }

  function onCalendarDelete() {
    if (!editingCalId) return;
    if (calendars.length <= 1) {
      const err = document.getElementById('cal-cal-error');
      if (err) err.textContent = 'Keep at least one calendar.';
      return;
    }
    const id = editingCalId;
    const fallback = calendars.find((c) => c.id !== id);
    calendars = calendars.filter((c) => c.id !== id);
    events.forEach((ev) => { if (ev.calendarId === id) ev.calendarId = fallback.id; });
    editingCalId = null;
    saveCalendars();
    saveEvents();
    document.getElementById('cal-cal-modal').hidden = true;
    notifyChanged({ action: 'calendars' });
    renderAll();
    toastMsg('Calendar deleted - its events moved to ' + fallback.name);
  }

  /* ---------- Reminders ---------- */
  function toastMsg(msg) {
    const SC = window.SplitClock;
    if (SC && typeof SC.showToast === 'function') { try { SC.showToast(msg); return; } catch (e) { /* ignore */ } }
    if (els.reminderBanner) {
      els.reminderBanner.hidden = false;
      const t = document.getElementById('cal-reminder-title');
      const x = document.getElementById('cal-reminder-text');
      if (t) t.textContent = msg;
      if (x) x.textContent = '';
    }
  }

  function reminderText(ev, occStart) {
    const cal = getCalendar(ev.calendarId);
    const when = ev.allDay ? 'All day ' + fmtDateShort(occStart) : fmtTime(occStart, false) + ' on ' + fmtDateShort(occStart);
    let lead = '';
    if (ev.reminderMin > 0) {
      if (ev.reminderMin === 1440) lead = 'Tomorrow - ';
      else if (ev.reminderMin === 60) lead = 'In 1 hour - ';
      else lead = 'In ' + ev.reminderMin + ' minutes - ';
    }
    return lead + ev.title + ' (' + when + ')' + (cal ? ' - ' + cal.name : '') + (ev.location ? ' - ' + ev.location : '');
  }

  function queueReminder(ev, occStart, key) {
    if (activeReminders.some((r) => r.key === key)) return;
    const text = reminderText(ev, occStart);
    activeReminders.push({ key: key, title: ev.title, text: text });
    renderReminderBanner();
    toastMsg('Reminder: ' + ev.title);
    if (typeof window.Notification !== 'undefined' && window.Notification.permission === 'granted') {
      try {
        const n = new window.Notification('SPLIT Calendar: ' + ev.title, { body: text, tag: key });
        setTimeout(() => { try { n.close(); } catch (e) { /* ignore */ } }, 20000);
      } catch (e) { /* ignore */ }
    }
  }

  function renderReminderBanner() {
    const banner = document.getElementById('cal-reminder-banner');
    if (!banner) return;
    if (!activeReminders.length) { banner.hidden = true; return; }
    const cur = activeReminders[0];
    const t = document.getElementById('cal-reminder-title');
    const x = document.getElementById('cal-reminder-text');
    if (t) t.textContent = 'Reminder: ' + cur.title;
    if (x) x.textContent = (activeReminders.length > 1 ? '(1 of ' + activeReminders.length + ') ' : '') + cur.text;
    banner.hidden = false;
  }

  function snoozeReminder() {
    if (!activeReminders.length) return;
    const cur = activeReminders.shift();
    if (cur && fired[cur.key]) {
      fired[cur.key].snoozeUntil = Date.now() + 5 * 60000;
      saveFired();
    }
    renderReminderBanner();
    toastMsg('Snoozed for 5 minutes');
  }

  function dismissReminder() {
    if (!activeReminders.length) return;
    activeReminders.shift();
    renderReminderBanner();
  }

  function checkReminders() {
    const now = Date.now();
    lastReminderCheck = now;
    /* Re-fire snoozed reminders when their snooze window ends. */
    Object.keys(fired).forEach((key) => {
      const rec = fired[key];
      if (!rec || !rec.snoozeUntil || now < rec.snoozeUntil) return;
      delete rec.snoozeUntil;
      rec.at = now;
      const parts = key.split('|');
      if (parts.length === 3) {
        const ev = getEvent(parts[0]);
        const occ = Number(parts[1]);
        if (ev && isFinite(occ) && !getCalendar(ev.calendarId).hidden) queueReminder(ev, occ, key);
      }
    });
    if (!events.length) { saveFired(); return; }
    const rangeStart = now - 10 * 60000;
    const rangeEnd = now + 25 * 3600000;
    const list = instancesInRange(rangeStart, rangeEnd, { filters: false });
    let changed = false;
    list.forEach((o) => {
      const ev = o.ev;
      if (ev.reminderMin < 0) return;
      if (getCalendar(ev.calendarId).hidden) return;
      const due = o.start - ev.reminderMin * 60000;
      if (due > now + 15000) return;
      if (due < now - 10 * 60000) return;
      const key = ev.id + '|' + o.start + '|' + ev.reminderMin;
      const rec = fired[key];
      if (rec) return;
      fired[key] = { at: now };
      changed = true;
      queueReminder(ev, o.start, key);
    });
    if (changed) saveFired();
    else {
      /* prune occasional stale entries */
      if (Math.random() < 0.1) saveFired();
    }
  }

  function startReminderEngine() {
    if (reminderTimer) return;
    reminderTimer = setInterval(() => { try { checkReminders(); } catch (e) { /* ignore */ } }, 20000);
    setTimeout(() => { try { checkReminders(); } catch (e) { /* ignore */ } }, 2500);
  }

  /* ---------- ICS import / export ---------- */
  function icsEscape(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }
  function icsUnescape(s) {
    return String(s || '').replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\');
  }
  function icsDate(ms) {
    const d = new Date(ms);
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function icsDateOnly(ms) {
    const d = new Date(ms);
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }
  function icsUtcStamp(ms) {
    const d = new Date(ms);
    return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) + 'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + 'Z';
  }

  function buildICS() {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SPLIT Flip Clock//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    const freq = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
    events.forEach((ev) => {
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + icsEscape(ev.id) + '@split-flip-clock');
      lines.push('DTSTAMP:' + icsUtcStamp(ev.updatedAt || Date.now()));
      if (ev.allDay) {
        lines.push('DTSTART;VALUE=DATE:' + icsDateOnly(ev.start));
        lines.push('DTEND;VALUE=DATE:' + icsDateOnly(ev.end));
      } else {
        lines.push('DTSTART:' + icsDate(ev.start));
        lines.push('DTEND:' + icsDate(ev.end));
      }
      lines.push('SUMMARY:' + icsEscape(ev.title));
      if (ev.location) lines.push('LOCATION:' + icsEscape(ev.location));
      if (ev.notes) lines.push('DESCRIPTION:' + icsEscape(ev.notes));
      lines.push('CATEGORIES:' + icsEscape(categoryInfo(ev.category).label));
      if (ev.recurrence !== 'none' && freq[ev.recurrence]) {
        let rule = 'RRULE:FREQ=' + freq[ev.recurrence];
        if (ev.recurrenceUntil) {
          rule += ev.allDay ? ';UNTIL=' + icsDateOnly(ev.recurrenceUntil) : ';UNTIL=' + icsDate(ev.recurrenceUntil);
        }
        lines.push(rule);
      }
      if (ev.reminderMin >= 0) {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push('DESCRIPTION:' + icsEscape(ev.title));
        lines.push('TRIGGER:-PT' + Number(ev.reminderMin) + 'M');
        lines.push('END:VALARM');
      }
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  function exportICS() {
    const ics = buildICS();
    const filename = 'split-calendar.ics';
    try {
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } }, 4000);
      toastMsg('Exported ' + events.length + ' event' + (events.length === 1 ? '' : 's') + ' to ' + filename);
    } catch (e) {
      toastMsg('Could not export calendar in this browser');
    }
  }

  function parseIcsDateTime(value, isDateOnly) {
    const v = String(value || '').trim();
    if (isDateOnly || /^\d{8}$/.test(v)) {
      const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
      if (!m) return null;
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    }
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
    if (!m) return null;
    if (m[7] === 'Z') return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)).getTime();
  }

  function importICSText(text) {
    if (!text || typeof text !== 'string') return 0;
    const unfolded = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
    const lines = unfolded.split('\n');
    const blocks = [];
    let cur = null;
    lines.forEach((line) => {
      const up = line.trim().toUpperCase();
      if (up === 'BEGIN:VEVENT') { cur = []; return; }
      if (up === 'END:VEVENT') { if (cur) blocks.push(cur); cur = null; return; }
      if (cur) cur.push(line);
    });
    if (!blocks.length) return 0;
    let importedCal = calendars.find((c) => c.id === 'imported');
    if (!importedCal) {
      importedCal = { id: 'imported', name: 'Imported', color: '#9aa7bd', hidden: false };
      calendars.push(importedCal);
      saveCalendars();
    }
    let count = 0;
    blocks.forEach((block) => {
      const field = (name) => {
        for (let i = 0; i < block.length; i++) {
          const line = block[i];
          const idx = line.indexOf(':');
          if (idx < 0) continue;
          const keyPart = line.slice(0, idx);
          const key = keyPart.split(';')[0].toUpperCase();
          if (key === name) {
            const val = line.slice(idx + 1);
            return { value: val, params: keyPart.toUpperCase(), raw: line };
          }
        }
        return null;
      };
      const ds = field('DTSTART');
      if (!ds) return;
      const allDay = /VALUE=DATE(?![-A-Z])/i.test(ds.params) || /^\d{8}$/.test(ds.value.trim());
      const start = parseIcsDateTime(ds.value, allDay);
      if (start == null) return;
      const de = field('DTEND');
      let end = de ? parseIcsDateTime(de.value, allDay) : null;
      if (end == null || end <= start) end = allDay ? start + DAY_MS : start + 3600000;
      if (allDay && end < start + DAY_MS) end = start + DAY_MS;
      const sum = field('SUMMARY');
      const title = sum ? icsUnescape(sum.value).trim() : '';
      if (!title) return;
      const loc = field('LOCATION');
      const desc = field('DESCRIPTION');
      const rrule = field('RRULE');
      let recurrence = 'none', until = null;
      if (rrule) {
        const freq = /FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/i.exec(rrule.value);
        if (freq) recurrence = freq[1].toLowerCase();
        const un = /UNTIL=([^;]+)/i.exec(rrule.value);
        if (un) {
          const uv = parseIcsDateTime(un[1], /^\d{8}$/.test(un[1].trim()));
          if (uv != null) until = endOfDayMs(new Date(uv));
        }
      }
      let reminderMin = -1;
      for (let i = 0; i < block.length; i++) {
        const m = /^TRIGGER[^:]*:-?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/i.exec(block[i].trim());
        if (m) {
          const mins = (Number(m[1] || 0) * 1440) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
          if (REMINDERS.some((r) => r[0] === mins)) reminderMin = mins;
          break;
        }
      }
      const connected = field('X-SPLIT-CALENDAR');
      const ev = addEvent({
        title: title,
        allDay: allDay,
        start: start,
        end: end,
        calendarId: importedCal.id,
        category: 'other',
        location: loc ? icsUnescape(loc.value).slice(0, 200) : '',
        notes: desc ? icsUnescape(desc.value).slice(0, 2000) : '',
        recurrence: recurrence,
        recurrenceUntil: until,
        reminderMin: reminderMin,
      });
      if (ev) count += 1;
    });
    return count;
  }

  function onImportFile(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toastMsg('That .ics file is larger than 2 MB'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const n = importICSText(String(reader.result || ''));
        renderAll();
        if (n) {
          notifyChanged({ action: 'import', count: n });
          toastMsg('Imported ' + n + ' event' + (n === 1 ? '' : 's') + ' from ' + file.name);
        } else toastMsg('No events with a title and start date were found in that file');
      } catch (e) {
        toastMsg('Could not read that .ics file');
      }
    };
    reader.onerror = () => toastMsg('Could not read that file');
    reader.readAsText(file);
  }

  /* ---------- Wiring ---------- */
  function wire() {
    if (!els.root || els.root.dataset.calWired) return;
    els.root.dataset.calWired = '1';

    const today = document.getElementById('cal-today');
    if (today) today.addEventListener('click', goToday);
    const prev = document.getElementById('cal-prev');
    if (prev) prev.addEventListener('click', () => navigate(-1));
    const next = document.getElementById('cal-next');
    if (next) next.addEventListener('click', () => navigate(1));
    const newBtn = document.getElementById('cal-new-event');
    if (newBtn) newBtn.addEventListener('click', () => openEventModal(null, state.view === 'day' || state.view === 'day' ? ymd(state.cursor) : null));

    Array.prototype.forEach.call(els.root.querySelectorAll('[data-cal-view]'), (b) => {
      b.addEventListener('click', () => {
        state.view = b.dataset.calView;
        if ((state.view === 'day' || state.view === 'week') && state.search.trim()) {
          state.search = '';
          if (els.search) els.search.value = '';
        }
        renderAll();
      });
    });

    if (els.search) {
      els.search.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.search = els.search.value || '';
          renderAll();
        }, 120);
      });
    }
    if (els.catFilter) {
      els.catFilter.addEventListener('change', () => {
        state.cat = els.catFilter.value || 'all';
        renderAll();
      });
    }
    const exportBtn = document.getElementById('cal-export-ics');
    if (exportBtn) exportBtn.addEventListener('click', exportICS);
    const importInput = document.getElementById('cal-import-ics');
    if (importInput) {
      importInput.addEventListener('change', () => {
        const f = importInput.files && importInput.files[0];
        importInput.value = '';
        onImportFile(f);
      });
    }
    const addCal = document.getElementById('cal-add-calendar');
    if (addCal) addCal.addEventListener('click', () => openCalendarModal(null));

    els.root.addEventListener('click', (e) => {
      const edit = e.target.closest('[data-cal-edit]');
      if (edit) { openEventModal(edit.dataset.calEdit); return; }
      const del = e.target.closest('[data-cal-delete]');
      if (del) {
        const id = del.dataset.calDelete;
        if (del.dataset.armed !== '1') {
          del.dataset.armed = '1';
          del.title = 'Click again to delete';
          del.style.color = '#ffb3ab';
          setTimeout(() => { try { del.dataset.armed = '0'; del.style.color = ''; } catch (err) { /* ignore */ } }, 3200);
          return;
        }
        if (deleteEvent(id)) { renderAll(); toastMsg('Event deleted'); }
        return;
      }
      const add = e.target.closest('[data-cal-new]');
      if (add) { openEventModal(null, add.dataset.calNew); return; }
      const toggleCal = e.target.closest('[data-cal-toggle-cal]');
      if (toggleCal) {
        const cal = calendars.find((c) => c.id === toggleCal.dataset.calToggleCal);
        if (cal) {
          cal.hidden = !cal.hidden;
          saveCalendars();
          notifyChanged({ action: 'calendar-visibility' });
          renderAll();
        }
        return;
      }
      const editCal = e.target.closest('[data-cal-edit-cal]');
      if (editCal) { openCalendarModal(editCal.dataset.calEditCal); return; }
      const result = e.target.closest('[data-cal-result]');
      if (result) {
        const ev = getEvent(result.dataset.calResult);
        if (ev) {
          const d = startOfDay(new Date(ev.start));
          state.search = '';
          if (els.search) els.search.value = '';
          state.cursor = d; state.selected = d; state.view = 'day';
          renderAll();
        }
        return;
      }
      const act = e.target.closest('[data-cal-act]');
      if (act) {
        const kind = act.dataset.calAct;
        if (kind === 'day-view') { openDay(act.dataset.date); return; }
        if (kind === 'month-view') { openMonth(act.dataset.month); return; }
        if (kind === 'clear-search') {
          state.search = '';
          if (els.search) els.search.value = '';
          renderAll();
          return;
        }
      }
      const cell = e.target.closest('[data-cal-cell]');
      if (cell) {
        const d = parseYmd(cell.dataset.calCell);
        if (d) {
          state.selected = d;
          Array.prototype.forEach.call(els.root.querySelectorAll('.cal-cell.is-selected'), (c) => c.classList.remove('is-selected'));
          cell.classList.add('is-selected');
        }
      }
    });

    els.root.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      const cell = e.target.closest('[data-cal-cell]');
      if (cell) openEventModal(null, cell.dataset.calCell);
    });

    if (els.notes) {
      els.notes.addEventListener('input', () => {
        if (els.notesState) els.notesState.textContent = 'Saving...';
        clearTimeout(notesSaveTimer);
        notesSaveTimer = setTimeout(flushNotes, 380);
      });
      els.notes.addEventListener('blur', () => { if (notesSaveTimer) flushNotes(); });
    }

    const banner = document.getElementById('cal-reminder-banner');
    if (banner) {
      const sn = document.getElementById('cal-reminder-snooze');
      if (sn) sn.addEventListener('click', snoozeReminder);
      const dm = document.getElementById('cal-reminder-dismiss');
      if (dm) dm.addEventListener('click', dismissReminder);
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const evM = document.getElementById('cal-event-modal');
      const calM = document.getElementById('cal-cal-modal');
      if (evM && !evM.hidden) { evM.hidden = true; editingEventId = null; e.stopPropagation(); }
      else if (calM && !calM.hidden) { calM.hidden = true; editingCalId = null; e.stopPropagation(); }
    }, true);
  }

  function flushPendingNotes() {
    if (notesSaveTimer && els.notes) flushNotes();
  }

  function boot() {
    if (booted) return;
    booted = true;
    loadAll();
    els.root = document.getElementById('view-calendar');
    els.surface = document.getElementById('cal-surface');
    els.calList = document.getElementById('cal-calendars-list');
    els.upcoming = document.getElementById('cal-upcoming');
    els.upCount = document.getElementById('cal-upcoming-count');
    els.notes = document.getElementById('cal-notes');
    els.notesState = document.getElementById('cal-notes-state');
    els.search = document.getElementById('cal-search');
    els.catFilter = document.getElementById('cal-cat-filter');
    const banner = document.getElementById('cal-reminder-banner');
    if (banner && banner.parentNode !== document.body) {
      try { document.body.appendChild(banner); } catch (e) { /* ignore */ }
    }
    els.reminderBanner = banner;
    if (els.catFilter) {
      fillSelect(els.catFilter, [['all', 'All categories']].concat(CATEGORIES.map((c) => [c.id, c.label])));
    }
    ensureModals();
    wire();
    startReminderEngine();
  }

  function onInit() {
    boot();
    if (!els.root) return;
    initialized = true;
    renderAll();
  }

  const origSetTab = function () { /* placeholder for future tab hooks */ };
  void origSetTab;

  window.SplitClockCalendar = {
    init: onInit,
    getEvents: function () { return events.map((e) => Object.assign({}, e)); },
    getCalendars: function () { return calendars.map((c) => Object.assign({}, c)); },
    getUpcoming: function (days, limit) { return upcomingData(days || 30, limit || 10); },
    getAgenda: function (dateStr) {
      const d = parseYmd(dateStr) || startOfDay(new Date());
      const list = instancesInRange(d.getTime(), d.getTime() + DAY_MS, { filters: false });
      return list.map((o) => ({
        id: o.ev.id, title: o.ev.title, start: o.start, end: o.end, allDay: o.ev.allDay,
        color: eventColor(o.ev), calendar: getCalendar(o.ev.calendarId).name, location: o.ev.location,
      }));
    },
    addEvent: function (raw) { const ev = addEvent(raw); if (ev) { onInit(); } return ev; },
    updateEvent: function (id, patch) { const ev = updateEvent(id, patch); if (ev) onInit(); return ev; },
    deleteEvent: function (id) { const ok = deleteEvent(id); if (ok) onInit(); return ok; },
    exportICS: exportICS,
    importICSText: function (text) { const n = importICSText(text); if (n) notifyChanged({ action: 'import', count: n }); if (initialized) renderAll(); return n; },
    buildICS: buildICS,
    checkReminders: checkReminders,
    requestNotifyPermission: requestNotifyPermission,
    openEvent: function (id) { openEventModal(id || null, ymd(state.selected)); },
    getState: function () { return { view: state.view, cursor: ymd(state.cursor), selected: ymd(state.selected), search: state.search, category: state.cat, searchActive: !!state.search.trim(), initialized: initialized, events: events.length, calendars: calendars.length }; },
    _debug: { parseIcsDateTime: parseIcsDateTime, occurrencesOfEvent: occurrencesOfEvent, getEvent: getEvent, flushNotes: flushPendingNotes },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
