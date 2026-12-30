(function () {
  if (window.splitDesktop && window.splitDesktop.isDesktop) return;
  var pending = new Map();
  var seq = 1;
  var listeners = { update: [], hotkey: [], command: [], widgetData: [], navigate: [] };

  window.__splitHost = {
    resolve: function (id, payload) {
      var p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      try { p.resolve(payload); } catch (e) { /* ignore */ }
    },
    reject: function (id, message) {
      var p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      try { p.resolve({ ok: false, message: String(message || 'Desktop host request failed.') }); } catch (e) { /* ignore */ }
    },
    emit: function (kind, payload) {
      var list = listeners[kind];
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        try { list[i](payload); } catch (e) { /* keep host bridge alive */ }
      }
    }
  };

  function call(method, args) {
    return new Promise(function (resolve) {
      var id = 'r' + (seq++) + '_' + Date.now().toString(36);
      var settled = false;
      pending.set(id, {
        resolve: function (v) { if (settled) return; settled = true; resolve(v); }
      });
      try {
        window.ipc.postMessage(JSON.stringify({ id: id, method: method, args: args || [] }));
      } catch (e) {
        pending.delete(id);
        resolve({ ok: false, message: 'Desktop bridge unavailable: ' + String((e && e.message) || e) });
        return;
      }
      setTimeout(function () {
        if (!pending.has(id)) return;
        pending.delete(id);
        if (!settled) { settled = true; resolve({ ok: false, message: 'Desktop host timed out handling ' + method + '.' }); }
      }, 180000);
    });
  }

  function subscribe(kind) {
    return function (cb) {
      if (typeof cb !== 'function') return function () {};
      listeners[kind].push(cb);
      return function () {
        var i = listeners[kind].indexOf(cb);
        if (i >= 0) listeners[kind].splice(i, 1);
      };
    };
  }

  window.splitDesktop = {
    isDesktop: true,
    platform: 'win32',
    host: 'rust-wry',
    version: '1.0.0',
    applyWallpaper: function (payload) { return call('applyWallpaper', [payload || {}]); },
    applyWallpaperMulti: function (payload) { return call('applyWallpaperMulti', [payload || {}]); },
    getWallpaperConfig: function () { return call('getWallpaperConfig'); },
    getWallpaperState: function () { return call('getWallpaperState'); },
    restoreWallpaper: function () { return call('restoreWallpaper'); },
    setLiveWindow: function (enabled, payload) { return call('setLiveWindow', [!!enabled, payload || null]); },
    getScreenSize: function () { return call('getScreenSize'); },
    getDisplays: function () { return call('getDisplays'); },
    getTelemetry: function () { return call('getTelemetry'); },
    getForegroundApp: function () { return call('getForegroundApp'); },
    setDesktopTools: function (cfg) { return call('setDesktopTools', [cfg || null]); },
    optimizeVideo: function (payload) { return call('optimizeVideo', [payload || {}]); },
    openTarget: function (id) { return call('openTarget', [String(id || '')]); },
    setHotkeys: function (enabled) { return call('setHotkeys', [!!enabled]); },
    savePng: function (dataBase64, filename) { return call('savePng', [String(dataBase64 || ''), String(filename || 'split-wallpaper.png')]); },
    setLoginItem: function (enabled) { return call('setLoginItem', [!!enabled]); },
    toggleWifi: function () { return call('toggleWifi'); },
    toggleMic: function () { return call('toggleMic'); },
    sleep: function () { return call('sleep'); },
    lockWorkstation: function () { return call('lockWorkstation'); },
    getWidgets: function () { return call('getWidgets'); },
    openWidget: function (kind, options) { return call('openWidget', [String(kind || 'clock'), options || null]); },
    closeWidget: function (kind) { return call('closeWidget', [String(kind || 'clock')]); },
    updateWidget: function (kind, patch) { return call('updateWidget', [String(kind || 'clock'), patch || {}]); },
    syncWidgetData: function (payload) { return call('syncWidgetData', [payload || {}]); },
    getWidgetData: function () { return call('getWidgetData'); },
    widgetReady: function (kind) { return call('widgetReady', [String(kind || 'clock')]); },
    widgetDrag: function (kind) { return call('widgetDrag', [String(kind || 'clock')]); },
    widgetResize: function (kind, phase, dx, dy) { return call('widgetResize', [String(kind || 'clock'), String(phase || 'move'), Number(dx) || 0, Number(dy) || 0]); },
    openMainView: function (view) { return call('openMainView', [String(view || 'clock')]); },
    onWallpaperUpdate: subscribe('update'),
    onHotkeyCommand: subscribe('hotkey'),
    onWallpaperCommand: subscribe('command'),
    onWidgetData: subscribe('widgetData'),
    onNavigate: subscribe('navigate')
  };
})();
