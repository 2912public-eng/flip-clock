/* SPLIT Flip Clock — Electron preload bridge.
   Exposes a narrow, validated desktop API to the sandboxed renderer.
   Only ipcRenderer / contextBridge are used so sandbox: true stays enabled. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('splitDesktop', {
  isDesktop: true,
  platform: process.platform,

  /* Render and apply the static Windows desktop wallpaper (and optionally
     the live desktop window) from a payload produced in the renderer. */
  applyWallpaper: (payload) => ipcRenderer.invoke('wallpaper:apply', payload),

  /* Used by the standalone live desktop window (live.html). */
  getWallpaperConfig: () => ipcRenderer.invoke('wallpaper:get-config'),
  onWallpaperUpdate: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => {
      try { callback(data); } catch (e) { /* ignore renderer callback errors */ }
    };
    ipcRenderer.on('wallpaper:update', listener);
    return () => {
      try { ipcRenderer.removeListener('wallpaper:update', listener); } catch (e) { /* ignore */ }
    };
  },

  /* Toggle or update the live desktop window behind desktop icons. */
  setLiveWindow: (enabled, payload) => ipcRenderer.invoke('wallpaper:live-window', {
    enabled: Boolean(enabled),
    payload: payload || null,
  }),

  getScreenSize: () => ipcRenderer.invoke('wallpaper:screen-size'),
  setLoginItem: (enabled) => ipcRenderer.invoke('app:login-item', Boolean(enabled)),
});
