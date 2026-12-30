(function () {
  if (window.__splitSelftest) return;
  window.__splitSelftest = true;
  var out = __SPLIT_OUT__;
  window.__splitErrors = [];
  window.addEventListener('error', function (e) {
    try {
      window.__splitErrors.push(String((e && e.message) || 'error') + ' @ ' + String((e && e.filename) || '') + ':' + String((e && e.lineno) || 0));
    } catch (_) {}
  });
  window.addEventListener('unhandledrejection', function (e) {
    try {
      var r = e && e.reason;
      window.__splitErrors.push('rejection: ' + String((r && (r.stack || r.message)) || r));
    } catch (_) {}
  });

  function clickNav(name) {
    try {
      var el = document.querySelector('[data-nav="' + name + '"]');
      if (el) el.click();
    } catch (_) {}
  }

  setTimeout(function () { clickNav('wallpaper'); }, 1500);

  setTimeout(function () {
    (async function () {
      var r = { href: location.href, ua: navigator.userAgent };
      try { r.hasDesktop = !!(window.splitDesktop && window.splitDesktop.isDesktop); r.host = window.splitDesktop && window.splitDesktop.host; } catch (e) { r.err1 = String(e); }
      try { r.engine = window.SplitEngine ? window.SplitEngine.backend : null; r.hasWasm = window.SplitEngine ? window.SplitEngine.hasWasm : null; } catch (e) { r.err2 = String(e); }
      try {
        var sc = window.SplitClock;
        r.sc = !!sc;
        r.scKeys = sc ? Object.keys(sc) : [];
        r.widgetTypes = sc && sc.Widgets && typeof sc.Widgets.types === 'function' ? sc.Widgets.types().length : null;
        r.widgetSample = sc && sc.Widgets && typeof sc.Widgets.types === 'function' ? sc.Widgets.types().slice(0, 6) : null;
        r.wpHost = sc && sc.Wallpaper && typeof sc.Wallpaper.host === 'function' ? sc.Wallpaper.host() : null;
        r.wpConfigStyle = sc && sc.Wallpaper && typeof sc.Wallpaper.getConfig === 'function' ? sc.Wallpaper.getConfig().style : null;
      } catch (e) { r.err3 = String(e); }
      try {
        var active = document.querySelector('.view.is-active');
        var hostChip = document.getElementById('wp-host-chip');
        var pill = document.getElementById('wp-version-pill');
        var controls = document.getElementById('wp-controls');
        r.dom = {
          title: document.title,
          activeView: active ? active.id : null,
          hasPreview: !!document.getElementById('wp-preview'),
          hasCanvas: !!document.getElementById('wp-canvas'),
          hasTabs: document.querySelectorAll('#wp-tabs .wp-tab').length,
          hostChip: hostChip ? hostChip.textContent : null,
          versionPill: pill ? pill.textContent : null,
          controlsLen: controls ? controls.innerHTML.length : 0,
          drawer: !!document.getElementById('wg-drawer'),
          bodyLen: document.body.innerHTML.length
        };
      } catch (e) { r.errDom = String(e); }
      try {
        var t = await window.splitDesktop.getTelemetry();
        r.telemetry = {
          cpuPct: t.cpuPct, ramPct: t.ramPct, gpuPct: t.gpuPct, gpuName: t.gpuName,
          ramTotalMb: t.ramTotalMb, drives: (t.drives || []).length, displays: (t.displays || []).length,
          hw: t.hw, battery: t.battery, netDownMbps: t.netDownMbps, pingMs: t.pingMs,
          hasFps: Object.prototype.hasOwnProperty.call(t, 'fps')
        };
      } catch (e) { r.errT = String(e); }
      try { r.displays = await window.splitDesktop.getDisplays(); } catch (e) { r.errD = String(e); }
      try { r.screen = await window.splitDesktop.getScreenSize(); } catch (e) { r.errS = String(e); }
      try { r.fg = await window.splitDesktop.getForegroundApp(); } catch (e) { r.errF = String(e); }
      try {
        var st = await window.splitDesktop.getWallpaperState();
        r.wpState = {
          liveWindow: st && st.liveWindow,
          hasConfig: !!(st && st.config && typeof st.config === 'object'),
          hasPrevious: !!(st && st.previous && typeof st.previous === 'object'),
          hasApplied: !!(st && st.applied)
        };
      } catch (e) { r.errSt = String(e); }
      function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
      try {
        var D = window.SplitClockDesigns;
        var C = window.SplitClockCalendar;
        var sc2 = window.SplitClock;
        var views = {};
        if (D) {
          var origDesign = sc2.getClockDesign();
          sc2.switchView('designs');
          await sleep(350);
          D.init();
          var grid = document.getElementById('ds-grid');
          views.designs = {
            total: D.stats().total,
            generated: D.stats().generated,
            initialCards: grid ? grid.querySelectorAll('.ds-card').length : -1,
            searchNeon: D.search('neon', 'all', false, 12).length,
            apply5: D.applyDesignById('g:5'),
            activeId: sc2.getClockDesign().id,
            appliedVisible: grid ? grid.querySelectorAll('.ds-card.is-applied').length : -1,
            activeBar: (document.getElementById('ds-active-bar') || {}).textContent || ''
          };
          sc2.applyClockDesign(origDesign);
          D.init();
        }
        if (C) {
          sc2.switchView('calendar');
          await sleep(250);
          C.init();
          var surface = document.getElementById('cal-surface');
          var added = C.addEvent({
            title: '__SPLIT_SELFTEST__', start: Date.now() + 86400000, end: Date.now() + 86400000 + 3600000,
            calendarId: 'personal', category: 'personal', reminderMin: 10, recurrence: 'none'
          });
          var addedId = added && added.id;
          var calGrid = document.getElementById('cal-surface');
          var counts = {
            monthCells: calGrid ? calGrid.querySelectorAll('.cal-cell').length : -1,
            upcomingHasTest: C.getUpcoming(30, 60).some(function (e) { return e.id === addedId || e.title === '__SPLIT_SELFTEST__'; }),
            eventsAfterAdd: C.getEvents().length
          };
          if (addedId) views.calendarDeleted = C.deleteEvent(addedId);
          views.calendar = {
            monthCells: counts.monthCells,
            upcomingHasTest: counts.upcomingHasTest,
            eventsAfterAdd: counts.eventsAfterAdd,
            eventsAfterCleanup: C.getEvents().length,
            icsRoundTrip: (function () {
              var ics = C.buildICS();
              var parsed = C._debug.parseIcsDateTime('20261225T103000', false);
              return typeof ics === 'string' && ics.indexOf('BEGIN:VCALENDAR') >= 0 && typeof parsed === 'number';
            })()
          };
        }
        sc2.switchView('clock');
        await sleep(120);
        views.clockLayout = {
          handles: document.querySelectorAll('#main-clock-shell .cl-handle').length,
          perf: sc2.getPerf ? sc2.getPerf() : null,
          wallConfig: (function () {
            var cfg = sc2.Wallpaper.getConfig();
            return { hasShowClock: Object.prototype.hasOwnProperty.call(cfg, 'showClock'), hasPosX: Object.prototype.hasOwnProperty.call(cfg, 'posX'), hasPosY: Object.prototype.hasOwnProperty.call(cfg, 'posY') };
          })()
        };
        r.views = views;
      } catch (e) { r.errViews = String(e && e.stack || e); }

      try {
        var sd = window.splitDesktop;
        var w0 = await sd.getWidgets();
        var preOpen = (w0 && w0.widgets || []).filter(function (w) { return w.open; }).map(function (w) { return w.kind; });
        for (var i = 0; i < preOpen.length; i++) await sd.closeWidget(preOpen[i]);
        var payload = {
          version: 1, updatedAt: Date.now(),
          clock: { style: 'glass', theme: 'dark', name: 'Selftest Studio', bgColor: '#0a0c12', cardColor: '#1c202b', digitColor: '#f2f1ed', accent: '#e5a95c', font: '"Segoe UI", sans-serif', weight: '700', radius: 16, use24: true, showSeconds: true, showDate: true },
          calendar: { today: [], upcoming: [{ id: 'selftest-ev', title: 'Selftest Event', start: Date.now() + 3600000, end: Date.now() + 7200000, allDay: false, color: '#e5a95c', calendar: 'Personal', location: '' }], calendars: [{ id: 'personal', name: 'Personal', color: '#e5a95c', hidden: false }] }
        };
        var synced = await sd.syncWidgetData(payload);
        var dataBack = await sd.getWidgetData();
        var openC = await sd.openWidget('clock');
        var openCal = await sd.openWidget('calendar');
        var ready = { clock: false, calendar: false };
        for (var t = 0; t < 36; t++) {
          await sleep(160);
          var stNow = await sd.getWidgets();
          var ws = stNow.widgets || [];
          ready.clock = !!(ws.find(function (w) { return w.kind === 'clock'; }) || {}).ready;
          ready.calendar = !!(ws.find(function (w) { return w.kind === 'calendar'; }) || {}).ready;
          if (ready.clock && ready.calendar) break;
        }
        var opened = await sd.getWidgets();
        var topOff = await sd.updateWidget('clock', { alwaysOnTop: false });
        var afterTopOff = await sd.getWidgets();
        var topOn = await sd.updateWidget('clock', { alwaysOnTop: true });
        var afterTopOn = await sd.getWidgets();
        var resized = await sd.widgetResize('clock', 'end', 18, 9);
        var afterResize = await sd.getWidgets();
        // Panel UI in windows mode
        window.SplitClockNativeWidgets.init();
        await sleep(300);
        var nwPanel = document.getElementById('native-widgets-panel');
        var nwHost = window.SplitClockNativeWidgets.host();
        await sleep(1400);
        var navRes = await sd.openMainView('calendar');
        await sleep(260);
        var navActive = (document.querySelector('.view.is-active') || {}).id || '';
        if (sc2 && sc2.switchView) sc2.switchView('clock');
        await sleep(120);
        // Close both widgets and verify
        var closeC = await sd.closeWidget('clock');
        var closeCal = await sd.closeWidget('calendar');
        var closedState = await sd.getWidgets();
        try { await window.SplitClockNativeWidgets.syncNow(); } catch (e2) {}
        function wOf(state, kind) { return (state.widgets || []).find(function (w) { return w.kind === kind; }) || {}; }
        r.widgets = {
          preOpen: preOpen,
          syncOk: !!(synced && synced.ok), syncCount: synced && synced.synced,
          dataName: dataBack && dataBack.clock && dataBack.clock.name,
          dataEvent: dataBack && dataBack.calendar && (dataBack.calendar.upcoming || []).length,
          openClock: !!(openC && openC.ok), openCalendar: !!(openCal && openCal.ok),
          ready: ready,
          opened: { clock: { open: wOf(opened, 'clock').open, ready: wOf(opened, 'clock').ready, w: wOf(opened, 'clock').width, h: wOf(opened, 'clock').height }, calendar: { open: wOf(opened, 'calendar').open, ready: wOf(opened, 'calendar').ready, w: wOf(opened, 'calendar').width, h: wOf(opened, 'calendar').height } },
          alwaysOnTopOff: { ok: !!(topOff && topOff.ok), value: wOf(afterTopOff, 'clock').alwaysOnTop },
          alwaysOnTopOn: { ok: !!(topOn && topOn.ok), value: wOf(afterTopOn, 'clock').alwaysOnTop },
          resize: { ok: !!(resized && resized.ok), w: wOf(afterResize, 'clock').width, h: wOf(afterResize, 'clock').height, beforeW: wOf(opened, 'clock').width, beforeH: wOf(opened, 'clock').height },
          panelHost: nwHost, panelLen: nwPanel ? nwPanel.innerHTML.length : -1, panelHasDesktopBtn: !!(nwPanel && nwPanel.querySelector('[data-nw-act="toggle-desktop"]')),
          openMainView: { ok: !!(navRes && navRes.ok), view: navRes && navRes.view, active: navActive },
          closeClock: !!(closeC && closeC.ok), closeCalendar: !!(closeCal && closeCal.ok),
          closed: { clock: wOf(closedState, 'clock').open, calendar: wOf(closedState, 'calendar').open }
        };
      } catch (e) { r.errWidgets = String(e && e.stack || e); }
      try { r.errors = window.__splitErrors.slice(0, 12); } catch (e) {}
      try {
        window.ipc.postMessage(JSON.stringify({ id: 'selftest', method: '__selftest', args: [r, out] }));
      } catch (e) {}
    })();
  }, 4200);
})();
