/* =====================================================================
   SPLIT - Native Widgets panel
   Renders the native widget controls inside the Widgets view:
   - Windows: real always-on-top desktop widget windows owned by the Rust
     host (clock + calendar), synced with this UI.
   - Android: native AppWidgetProvider widgets pinned through the system
     launcher, with their data synced from this UI.
   - Web: informational note only (no fake buttons).
   ===================================================================== */
(function () {
  'use strict';

  const KINDS = ['clock', 'calendar'];
  const LABELS = { clock: 'Clock', calendar: 'Calendar' };

  let panel = null;
  let initialized = false;
  let desktopInfo = { supported: false, widgets: [] };
  let androidPinSupported = null;
  let syncTimer = 0;
  let refreshTimer = 0;
  let lastSyncAt = 0;
  let lastMessage = '';
  let busy = false;

  function has(v) { return typeof v === 'function'; }
  function desktop() { return window.splitDesktop && window.splitDesktop.isDesktop ? window.splitDesktop : null; }
  function android() { return window.AndroidBridge || null; }
  function desktopWidgetsSupported() {
    const d = desktop();
    return !!(d && has(d.getWidgets) && has(d.openWidget) && has(d.closeWidget));
  }
  function androidWidgetsSupported() {
    const a = android();
    return !!(a && (has(a.requestPinWidget) || has(a.syncWidgetData)));
  }
  function hostKind() {
    if (desktopWidgetsSupported()) return 'windows';
    if (desktop()) return 'desktop-old';
    if (androidWidgetsSupported()) return 'android';
    return 'web';
  }
  function toast(msg) {
    const SC = window.SplitClock;
    if (SC && has(SC.showToast)) { try { SC.showToast(msg); return; } catch (e) { /* ignore */ } }
  }
  function parseJson(res) {
    if (!res) return { ok: false, message: '' };
    if (typeof res === 'object') return res;
    try { return JSON.parse(String(res)); } catch (e) { return { ok: false, message: String(res) }; }
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function ico(name) {
    return '<svg class="icon icon-xs"><use href="#i-' + name + '"/></svg>';
  }

  /* Build the payload consumed by desktop widgets and Android AppWidgets. */
  function buildPayload() {
    const SC = window.SplitClock || {};
    const st = SC.settings || {};
    const design = has(SC.getClockDesign) ? SC.getClockDesign() : {};
    const cal = window.SplitClockCalendar;
    let upcoming = [];
    let calendars = [];
    let today = [];
    try {
      if (cal && has(cal.getUpcoming)) upcoming = cal.getUpcoming(14, 8) || [];
      if (cal && has(cal.getCalendars)) calendars = cal.getCalendars() || [];
      if (cal && has(cal.getAgenda)) today = cal.getAgenda(ymd(new Date())) || [];
    } catch (e) { /* keep empty */ }
    const compact = (ev) => ({
      id: String(ev.id || ''), title: String(ev.title || ''), start: Number(ev.start) || 0,
      end: Number(ev.end) || 0, allDay: !!ev.allDay, color: String(ev.color || '#e5a95c'),
      calendar: String(ev.calendar || ''), location: String(ev.location || ''),
    });
    return {
      version: 1,
      updatedAt: Date.now(),
      clock: {
        style: String(design.style || st.style || 'classic'),
        theme: String(design.theme || st.theme || 'dark'),
        name: String(design.name || st.designName || 'Default Studio'),
        bgColor: String(design.bgColor || st.bgColor || '#0a0c12'),
        cardColor: String(design.cardColor || st.cardColor || '#1c202b'),
        digitColor: String(design.digitColor || st.digitColor || '#f2f1ed'),
        accent: String(design.accent || st.designAccent || '#e5a95c'),
        font: String(design.font || st.designFont || '"Segoe UI", sans-serif'),
        weight: String(design.weight || st.designWeight || '700'),
        radius: design.radius != null && design.radius !== '' ? Number(design.radius) : (st.designRadius != null ? Number(st.designRadius) : 16),
        use24: !!st.format24,
        showSeconds: !!st.showSeconds,
        showDate: st.showDate !== false,
      },
      calendar: {
        today: today.slice(0, 8).map(compact),
        upcoming: upcoming.slice(0, 8).map(compact),
        calendars: calendars.map((c) => ({ id: c.id, name: c.name, color: c.color, hidden: !!c.hidden })),
      },
    };
  }

  function scheduleSync(delay) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncNow(true); }, typeof delay === 'number' ? delay : 220);
  }

  async function syncNow(silent) {
    const kind = hostKind();
    const payload = buildPayload();
    try {
      if (kind === 'windows') {
        const res = await desktop().syncWidgetData(payload);
        if (res && res.ok) { lastSyncAt = Date.now(); if (!silent) lastMessage = 'Widget data synced.'; }
        else if (!silent) lastMessage = (res && res.message) || 'Desktop widget sync failed.';
      } else if (kind === 'android') {
        const a = android();
        if (has(a.syncWidgetData)) {
          const res = parseJson(a.syncWidgetData(JSON.stringify(payload)));
          if (res.ok) { lastSyncAt = Date.now(); if (!silent) lastMessage = 'Home screen widget data synced.'; }
          else if (!silent) lastMessage = res.message || 'Widget sync failed.';
        }
      }
    } catch (e) {
      if (!silent) lastMessage = 'Widget sync failed: ' + String((e && e.message) || e);
    }
    if (!silent) { render(); toast(lastMessage || 'Widget data synced.'); }
  }

  function desktopWidgetMap() {
    const map = {};
    (desktopInfo.widgets || []).forEach((w) => { if (w && w.kind) map[w.kind] = w; });
    return map;
  }

  function renderDesktopPanel() {
    const map = desktopWidgetMap();
    const openCount = KINDS.filter((k) => map[k] && map[k].open).length;
    const allOnTop = openCount > 0 && KINDS.filter((k) => map[k] && map[k].open).every((k) => map[k].alwaysOnTop !== false);
    const statusTxt = lastMessage || (openCount
      ? openCount + ' native desktop widget' + (openCount === 1 ? '' : 's') + ' open outside SPLIT. Drag by the widget header, resize from the corner grip, and click Close here or Alt+F4 on the widget.'
      : 'No desktop widgets are open. Turn on Clock or Calendar to place a real window on your desktop.');
    const syncTxt = lastSyncAt ? 'Last synced ' + new Date(lastSyncAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : 'Waiting for first sync';
    return '' +
      '<div class="nw-head"><div><h2>' + ico('monitor') + ' Native Desktop Widgets</h2>' +
      '<p>Real always-on-top widget windows outside SPLIT, rendered by the Windows host and synced with your clock design and calendar.</p></div>' +
      '<div class="nw-row"><span class="nw-chip ' + (openCount ? 'is-on' : 'is-off') + '">' + (openCount ? openCount + ' open' : 'All closed') + '</span>' +
      '<span class="nw-chip">' + esc(syncTxt) + '</span></div></div>' +
      '<div class="nw-row">' +
      KINDS.map((k) => {
        const on = !!(map[k] && map[k].open);
        return '<button type="button" class="nw-btn' + (on ? ' is-on' : ' is-primary') + '" data-nw-act="toggle-desktop" data-nw-kind="' + k + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          ico(k === 'clock' ? 'clock' : 'calendar') + '<span>' + LABELS[k] + ' Widget: ' + (on ? 'On' : 'Off') + '</span></button>';
      }).join('') +
      '<span class="nw-divider"></span>' +
      '<button type="button" class="nw-btn' + (allOnTop ? ' is-on' : '') + '" data-nw-act="always-on-top" aria-pressed="' + (allOnTop ? 'true' : 'false') + '"' + (openCount ? '' : ' disabled title="Open a widget first"') + '>' + ico('lock') + '<span>Always on Top: ' + (allOnTop ? 'On' : 'Off') + '</span></button>' +
      '<button type="button" class="nw-btn" data-nw-act="sync">' + ico('refresh') + '<span>Sync Now</span></button>' +
      '</div>' +
      '<div class="nw-status">' + esc(statusTxt) + '</div>' +
      '<div class="nw-status">Widgets stay on your desktop while SPLIT is running. If left on, SPLIT reopens them next launch. Clicking a calendar widget opens SPLIT on the Calendar view.</div>';
  }

  function renderAndroidPanel() {
    const canPin = !!androidPinSupported;
    const statusTxt = lastMessage || (canPin
      ? 'Use Add Clock Widget or Add Calendar Widget to open the launcher pin prompt.'
      : 'This device/launcher does not expose an in-app pin prompt. Long-press the home screen, open Widgets, choose SPLIT Flip Clock, then drag Clock or Calendar onto the home screen.');
    const syncTxt = lastSyncAt ? 'Last synced ' + new Date(lastSyncAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : 'Waiting for first sync';
    return '' +
      '<div class="nw-head"><div><h2>' + ico('phone') + ' Home Screen Widgets</h2>' +
      '<p>Native Android AppWidgets that use your clock design, date, and upcoming calendar events.</p></div>' +
      '<div class="nw-row"><span class="nw-chip is-on">Android AppWidget</span><span class="nw-chip">' + esc(syncTxt) + '</span></div></div>' +
      '<div class="nw-row">' +
      (canPin ? KINDS.map((k) => '<button type="button" class="nw-btn is-primary" data-nw-act="pin-android" data-nw-kind="' + k + '">' + ico(k === 'clock' ? 'clock' : 'calendar') + '<span>Add ' + LABELS[k] + ' Widget</span></button>').join('') : '') +
      '<button type="button" class="nw-btn" data-nw-act="sync">' + ico('refresh') + '<span>Sync Now</span></button>' +
      '</div>' +
      '<div class="nw-status">' + esc(statusTxt) + '</div>' +
      '<div class="nw-status">The Clock widget ticks natively using Android TextClock with your design colours. The Calendar widget refreshes its agenda automatically and opens SPLIT on the Calendar view when tapped.</div>';
  }

  function renderOldDesktopPanel() {
    return '' +
      '<div class="nw-head"><div><h2>' + ico('monitor') + ' Native Desktop Widgets</h2>' +
      '<p>This desktop shell is running without native widget-window support.</p></div><div class="nw-row"><span class="nw-chip is-off">Unavailable in this host</span></div></div>' +
      '<div class="nw-status">Reinstall SPLIT using the current Windows installer (SPLIT-Flip-Clock-Setup-1.0.0.exe) to get real always-on-top desktop widget windows. The in-app Widget Board below still works here.</div>';
  }

  function renderWebPanel() {
    return '' +
      '<div class="nw-head"><div><h2>' + ico('grid') + ' Native Widgets</h2>' +
      '<p>Native home screen / desktop widgets are created by the Windows and Android apps.</p></div><div class="nw-row"><span class="nw-chip">Browser preview</span></div></div>' +
      '<div class="nw-status">In this browser preview, use the glass Widget Board below. Open the Windows app to place real always-on-top desktop clock and calendar windows, or the Android app to pin native Clock and Calendar widgets to your home screen.</div>';
  }

  function render() {
    if (!panel) return;
    const kind = hostKind();
    if (kind === 'windows') panel.innerHTML = renderDesktopPanel();
    else if (kind === 'android') panel.innerHTML = renderAndroidPanel();
    else if (kind === 'desktop-old') panel.innerHTML = renderOldDesktopPanel();
    else panel.innerHTML = renderWebPanel();
    panel.hidden = false;
  }

  async function refreshDesktop() {
    if (!desktopWidgetsSupported()) return;
    try {
      const res = await desktop().getWidgets();
      if (res && res.ok) {
        desktopInfo = { supported: true, widgets: Array.isArray(res.widgets) ? res.widgets : [] };
      }
    } catch (e) { /* keep previous */ }
    render();
  }

  async function refreshAndroid() {
    const a = android();
    if (!a) { androidPinSupported = false; return; }
    if (has(a.isWidgetPinSupported)) {
      try { androidPinSupported = !!parseJson(a.isWidgetPinSupported()).supported; } catch (e) { androidPinSupported = false; }
    } else {
      androidPinSupported = false;
    }
    render();
  }

  async function refresh() {
    const kind = hostKind();
    if (kind === 'windows') await refreshDesktop();
    else if (kind === 'android') await refreshAndroid();
    else render();
  }

  async function onAction(act, kind, btn) {
    if (busy) return;
    const d = desktop();
    const a = android();
    if (act === 'toggle-desktop' && d && desktopWidgetsSupported()) {
      const map = desktopWidgetMap();
      const isOpen = !!(map[kind] && map[kind].open);
      busy = true;
      try {
        if (isOpen) {
          const res = await d.closeWidget(kind);
          if (res && res.ok) lastMessage = LABELS[kind] + ' widget closed.';
          else lastMessage = (res && res.message) || 'Could not close widget.';
        } else {
          await syncNow(true);
          const res = await d.openWidget(kind);
          if (res && res.ok) lastMessage = LABELS[kind] + ' widget opened on your desktop.';
          else lastMessage = (res && res.message) || 'Could not open widget.';
          await syncNow(true);
        }
      } catch (e) { lastMessage = 'Widget action failed: ' + String((e && e.message) || e); }
      busy = false;
      await refreshDesktop();
      toast(lastMessage);
      return;
    }
    if (act === 'always-on-top' && d && desktopWidgetsSupported()) {
      const map = desktopWidgetMap();
      const open = KINDS.filter((k) => map[k] && map[k].open);
      if (!open.length) return;
      const allOnTop = open.every((k) => map[k].alwaysOnTop !== false);
      const next = !allOnTop;
      busy = true;
      try {
        for (const k of open) await d.updateWidget(k, { alwaysOnTop: next });
        lastMessage = next ? 'Widgets set to always stay on top.' : 'Widgets no longer forced on top.';
      } catch (e) { lastMessage = 'Could not update widgets.'; }
      busy = false;
      await refreshDesktop();
      toast(lastMessage);
      return;
    }
    if (act === 'pin-android' && a && has(a.requestPinWidget)) {
      busy = true;
      try {
        const res = parseJson(a.requestPinWidget(kind));
        lastMessage = res.message || (res.ok ? 'Widget pin prompt opened.' : 'Could not open the pin prompt.');
        toast(lastMessage);
      } catch (e) { lastMessage = 'Could not request the widget.'; }
      busy = false;
      render();
      return;
    }
    if (act === 'sync') {
      await syncNow(false);
      await refresh();
    }
  }

  function wire() {
    if (!panel || panel.dataset.nwWired) return;
    panel.dataset.nwWired = '1';
    panel.addEventListener('click', (e) => {
      const btn = e.target.closest ? e.target.closest('[data-nw-act]') : null;
      if (!btn || !panel.contains(btn)) return;
      onAction(btn.dataset.nwAct, btn.dataset.nwKind, btn);
    });
  }

  function init() {
    panel = document.getElementById('native-widgets-panel');
    if (!panel) return;
    if (!initialized) {
      initialized = true;
      wire();
      window.addEventListener('split-calendar-changed', () => scheduleSync(320));
      window.addEventListener('split-design-applied', () => scheduleSync(180));
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleSync(300); refresh(); } });
      if (desktopWidgetsSupported() && has(desktop().onNavigate)) {
        try {
          desktop().onNavigate((msg) => {
            if (msg && msg.view && window.SplitClock && has(window.SplitClock.switchView)) {
              window.SplitClock.switchView(String(msg.view));
            }
          });
        } catch (e) { /* ignore */ }
      }
      setInterval(() => { scheduleSync(0); }, 45000);
    }
    refresh().then(() => { scheduleSync(50); });
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => { if (!document.hidden && hostKind() === 'windows') refreshDesktop(); }, 5000);
  }

  window.SplitClockNativeWidgets = {
    init: init,
    sync: function () { scheduleSync(40); },
    syncNow: function () { return syncNow(false); },
    buildPayload: buildPayload,
    refresh: refresh,
    host: hostKind,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
