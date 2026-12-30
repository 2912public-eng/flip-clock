const { app, BrowserWindow, shell, Menu, session, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const APP_ID = 'com.split.flipclock';
const APP_NAME = 'SPLIT Flip Clock';
const DRY_RUN = process.env.SPLIT_TEST_DRY_RUN === '1';

app.setAppUserModelId(APP_ID);
app.setName(APP_NAME);

let win = null;
let liveWin = null;
let liveAttached = false;

/* ── Window state persistence ── */
const statePath = () => path.join(app.getPath('userData'), 'window-state.json');

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch (e) {
    return {};
  }
}

function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(
      statePath(),
      JSON.stringify({
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        maximized: win.isMaximized(),
      })
    );
  } catch (e) {
    /* non-fatal */
  }
}

/* ── Wallpaper storage + Windows integration ── */
const wallpaperDir = () => path.join(app.getPath('userData'), 'wallpaper');
const wallpaperStatePath = () => path.join(wallpaperDir(), 'state.json');
const wallpaperJpgPath = () => path.join(wallpaperDir(), 'wallpaper.jpg');
const wallpaperBmpPath = () => path.join(wallpaperDir(), 'wallpaper.bmp');

function ensureWallpaperDir() {
  const dir = wallpaperDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readWallpaperState() {
  try {
    const s = JSON.parse(fs.readFileSync(wallpaperStatePath(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch (e) {
    return {};
  }
}

function writeWallpaperState(state) {
  try {
    ensureWallpaperDir();
    fs.writeFileSync(wallpaperStatePath(), JSON.stringify(state));
    return true;
  } catch (e) {
    return false;
  }
}

function decodeImageDataUrl(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:image\/(png|jpe?g|webp);base64,([\s\S]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch (e) { return null; }
  if (!buf || !buf.length) return null;
  if (maxBytes && buf.length > maxBytes) return null;
  return { buf: buf, mime: m[1].toLowerCase() };
}

function saveDesktopFrame(dataUrl) {
  const decoded = decodeImageDataUrl(dataUrl, 40 * 1024 * 1024);
  if (!decoded) return false;
  try {
    ensureWallpaperDir();
    fs.writeFileSync(wallpaperJpgPath(), decoded.buf);
    return true;
  } catch (e) {
    return false;
  }
}

function psQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

function runPowerShell(script, timeoutMs) {
  return new Promise((resolve) => {
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { timeout: timeoutMs || 20000, windowsHide: true, maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          resolve({
            ok: !err,
            stdout: String(stdout || '').trim(),
            stderr: String(stderr || '').trim(),
            error: err ? String(err.message || err) : '',
          });
        }
      );
    } catch (e) {
      resolve({ ok: false, stdout: '', stderr: '', error: String(e && e.message || e) });
    }
  });
}

const PS_NATIVE_TYPE = [
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class SplitDesktopNative {',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
  '  public static extern bool SystemParametersInfo(uint uAction, uint uParam, string lpvParam, uint fuWinIni);',
  '  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string win);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string cls, string win);',
  '  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);',
  '  [DllImport("user32.dll")] public static extern IntPtr SetParent(IntPtr child, IntPtr parent);',
  '  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr child);',
  '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);',
  '  public static IntPtr FindWorkerW() {',
  '    IntPtr found = IntPtr.Zero;',
  '    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {',
  '      IntPtr defView = FindWindowEx(hWnd, IntPtr.Zero, "SHELLDLL_DefView", null);',
  '      if (defView != IntPtr.Zero) {',
  '        IntPtr w = FindWindowEx(IntPtr.Zero, hWnd, "WorkerW", null);',
  '        if (w != IntPtr.Zero) { found = w; return false; }',
  '      }',
  '      return true;',
  '    }, IntPtr.Zero);',
  '    return found;',
  '  }',
  '  public static bool AttachWallpaper(IntPtr child, int w, int h) {',
  '    IntPtr progman = FindWindow("Progman", null);',
  '    IntPtr result;',
  '    if (progman != IntPtr.Zero) {',
  '      SendMessageTimeout(progman, 0x052C, new IntPtr(0), IntPtr.Zero, 2, 1000, out result);',
  '      SendMessageTimeout(progman, 0x052C, new IntPtr(0x0D), new IntPtr(1), 2, 1000, out result);',
  '    }',
  '    IntPtr worker = FindWorkerW();',
  '    IntPtr parent = worker != IntPtr.Zero ? worker : progman;',
  '    if (parent == IntPtr.Zero) return false;',
  '    SetParent(child, parent);',
  '    if (GetParent(child) != parent) return false;',
  '    SetWindowPos(child, new IntPtr(1), 0, 0, w, h, 0x70);',
  '    return true;',
  '  }',
  '}',
  '"@',
].join('\n');

async function setWindowsWallpaper(imagePath) {
  ensureWallpaperDir();
  const bmpPath = wallpaperBmpPath();
  const script = [
    "$ErrorActionPreference = 'Stop'",
    PS_NATIVE_TYPE,
    'Add-Type -AssemblyName System.Drawing',
    '$src = ' + psQuote(imagePath),
    '$dst = ' + psQuote(bmpPath),
    '$img = [System.Drawing.Image]::FromFile($src)',
    'try { $img.Save($dst, [System.Drawing.Imaging.ImageFormat]::Bmp) } finally { $img.Dispose() }',
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'WallpaperStyle' -Value '10' -Type String",
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name 'TileWallpaper' -Value '0' -Type String",
    '$ok = [SplitDesktopNative]::SystemParametersInfo(20, 0, $dst, 3)',
    "if (-not $ok) { throw 'SystemParametersInfo failed' }",
    "Write-Output 'OK'",
  ].join('\n');
  const res = await runPowerShell(script, 25000);
  return res.ok && res.stdout.indexOf('OK') >= 0;
}

function nativeHandleNumber(bw) {
  try {
    const buf = bw.getNativeWindowHandle();
    if (buf.length >= 8) return Number(buf.readBigUInt64LE(0));
    return buf.readUInt32LE(0);
  } catch (e) {
    return 0;
  }
}

async function attachLiveWindowToDesktop(bw) {
  const hwnd = nativeHandleNumber(bw);
  if (!hwnd) return false;
  const display = screen.getPrimaryDisplay();
  const pxW = Math.round(display.bounds.width * (display.scaleFactor || 1));
  const pxH = Math.round(display.bounds.height * (display.scaleFactor || 1));
  const script = [
    "$ErrorActionPreference = 'Stop'",
    PS_NATIVE_TYPE,
    '$h = [IntPtr]' + hwnd,
    '$ok = [SplitDesktopNative]::AttachWallpaper($h, ' + pxW + ', ' + pxH + ')',
    "if ($ok) { Write-Output 'ATTACHED' } else { Write-Output 'FAILED' }",
  ].join('\n');
  const res = await runPowerShell(script, 15000);
  return res.ok && res.stdout.indexOf('ATTACHED') >= 0;
}

function sendLiveUpdate(payload) {
  if (!liveWin || liveWin.isDestroyed()) return;
  try {
    liveWin.webContents.send('wallpaper:update', {
      config: payload.config || null,
      bgImageDataUrl: payload.bgImageDataUrl || null,
    });
  } catch (e) { /* ignore */ }
}

function closeLiveWindow() {
  liveAttached = false;
  if (liveWin && !liveWin.isDestroyed()) {
    try { liveWin.destroy(); } catch (e) { /* ignore */ }
  }
  liveWin = null;
}

async function openLiveWindow(payload) {
  if (liveWin && !liveWin.isDestroyed()) {
    if (liveAttached && payload) sendLiveUpdate(payload);
    return { ok: true, attached: liveAttached };
  }
  const display = screen.getPrimaryDisplay();
  const b = display.bounds;
  liveWin = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    show: false,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    backgroundColor: '#03050a',
    title: 'SPLIT Live Wallpaper',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const current = liveWin;
  current.setIgnoreMouseEvents(true);
  current.on('closed', () => {
    if (liveWin === current) {
      liveWin = null;
      liveAttached = false;
    }
  });
  await new Promise((resolve) => {
    current.once('ready-to-show', resolve);
    current.loadFile(path.join(__dirname, 'live.html')).catch(() => resolve());
    setTimeout(resolve, 6000);
  });
  if (current.isDestroyed()) return { ok: false, attached: false };
  if (payload) sendLiveUpdate(payload);
  current.showInactive();
  let attached = false;
  try { attached = await attachLiveWindowToDesktop(current); } catch (e) { attached = false; }
  if (!attached) {
    closeLiveWindow();
    return { ok: false, attached: false };
  }
  liveAttached = true;
  return { ok: true, attached: true };
}

function createWindow() {
  const st = loadState();
  const opts = {
    width: Math.max(760, st.width || 1040),
    height: Math.max(660, st.height || 960),
    minWidth: 720,
    minHeight: 640,
    show: false,
    backgroundColor: '#050d14',
    autoHideMenuBar: true,
    title: 'SPLIT — Flip Clock',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  };
  if (typeof st.x === 'number' && typeof st.y === 'number') {
    opts.x = st.x;
    opts.y = st.y;
  }

  win = new BrowserWindow(opts);
  win.setMenuBarVisibility(false);

  const indexFile = path.join(__dirname, 'app', 'index.html');
  win.loadFile(indexFile);

  win.once('ready-to-show', () => {
    if (st.maximized) win.maximize();
    win.show();
  });

  let saveTimer = 0;
  const queueSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 400);
  };
  win.on('resize', queueSave);
  win.on('move', queueSave);
  win.on('maximize', queueSave);
  win.on('unmaximize', queueSave);
  win.on('close', () => {
    clearTimeout(saveTimer);
    saveState();
  });
  win.on('closed', () => {
    win = null;
    closeLiveWindow();
  });

  /* Keep the app self-contained: external links open in the default browser */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  /* F11 fullscreen, Ctrl+Shift+I devtools only when unpackaged debug run */
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12' && !app.isPackaged) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

/* ── IPC bridge (wallpaper + app helpers) ── */
function sanitizeWallpaperPayload(p) {
  const src = (p && typeof p === 'object') ? p : {};
  const config = (src.config && typeof src.config === 'object') ? src.config : null;
  const bgOk = typeof src.bgImageDataUrl === 'string' && src.bgImageDataUrl.startsWith('data:image/');
  return {
    config: config,
    bgImageDataUrl: bgOk ? src.bgImageDataUrl : null,
    imageName: typeof src.imageName === 'string' ? src.imageName.slice(0, 120) : '',
  };
}

function registerWallpaperIpc() {
  ipcMain.handle('wallpaper:apply', async (_event, rawPayload) => {
    const p = sanitizeWallpaperPayload(rawPayload);
    const wantLive = Boolean(rawPayload && rawPayload.liveWindow);
    if (!p.config) return { ok: false, live: false, message: 'Wallpaper configuration was missing.' };
    if (!saveDesktopFrame(rawPayload && rawPayload.imageDataUrl)) {
      return { ok: false, live: false, message: 'The rendered wallpaper image could not be processed.' };
    }
    const state = {
      config: p.config,
      bgImageDataUrl: p.bgImageDataUrl,
      imageName: p.imageName,
      liveWindow: wantLive,
      updatedAt: Date.now(),
    };
    writeWallpaperState(state);

    if (DRY_RUN) {
      return {
        ok: true,
        live: wantLive,
        message: wantLive
          ? '[dry-run] Desktop wallpaper + live window request accepted (no OS changes).'
          : '[dry-run] Desktop wallpaper request accepted (no OS changes).',
      };
    }

    const applied = await setWindowsWallpaper(wallpaperJpgPath());
    if (!applied) {
      return {
        ok: false,
        live: false,
        message: 'Windows did not accept the wallpaper update (SystemParametersInfo failed).',
      };
    }
    if (!wantLive) {
      closeLiveWindow();
      return { ok: true, live: false, message: 'Desktop wallpaper applied.' };
    }
    const live = await openLiveWindow(state);
    if (live.attached) {
      return {
        ok: true,
        live: true,
        message: 'Desktop wallpaper applied. Live desktop layer is running behind your icons.',
      };
    }
    return {
      ok: true,
      live: false,
      message: 'Desktop wallpaper applied. Windows blocked the live desktop layer on this build, so the rendered wallpaper remains active.',
    };
  });

  ipcMain.handle('wallpaper:live-window', async (_event, req) => {
    const enabled = Boolean(req && req.enabled);
    const state = readWallpaperState();
    if (req && req.payload) {
      const p = sanitizeWallpaperPayload(req.payload);
      if (p.config) {
        state.config = p.config;
        state.bgImageDataUrl = p.bgImageDataUrl;
        state.imageName = p.imageName;
      }
    }
    state.liveWindow = enabled;
    state.updatedAt = Date.now();
    writeWallpaperState(state);

    if (DRY_RUN) {
      return {
        ok: true,
        attached: enabled,
        message: enabled ? '[dry-run] Live desktop window enabled (no OS changes).' : '[dry-run] Live desktop window disabled (no OS changes).',
      };
    }
    if (!enabled) {
      closeLiveWindow();
      return { ok: true, attached: false, message: 'Live desktop window closed.' };
    }
    if (!state.config) {
      return { ok: false, attached: false, message: 'Apply a wallpaper first before enabling the live desktop window.' };
    }
    const live = await openLiveWindow({
      config: state.config,
      bgImageDataUrl: state.bgImageDataUrl || null,
    });
    if (live.attached) {
      return { ok: true, attached: true, message: 'Live desktop window enabled behind your desktop icons.' };
    }
    return {
      ok: false,
      attached: false,
      message: 'Windows did not allow embedding the live layer (WorkerW unavailable). The static wallpaper stays active.',
    };
  });

  ipcMain.handle('wallpaper:get-config', async () => {
    const state = readWallpaperState();
    return {
      config: state.config || null,
      bgImageDataUrl: state.bgImageDataUrl || null,
    };
  });

  ipcMain.handle('wallpaper:screen-size', async () => {
    try {
      const d = screen.getPrimaryDisplay();
      const sf = d.scaleFactor || 1;
      return {
        width: Math.round(d.bounds.width * sf),
        height: Math.round(d.bounds.height * sf),
        scaleFactor: sf,
      };
    } catch (e) {
      return { width: 1920, height: 1080, scaleFactor: 1 };
    }
  });

  ipcMain.handle('app:login-item', async (_event, enabled) => {
    const on = Boolean(enabled);
    if (DRY_RUN) {
      return { ok: true, enabled: on, message: on ? '[dry-run] Launch at login enabled.' : '[dry-run] Launch at login disabled.' };
    }
    try {
      app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: [] });
      return { ok: true, enabled: app.getLoginItemSettings().openAtLogin, message: on ? 'Launch at login enabled.' : 'Launch at login disabled.' };
    } catch (e) {
      return { ok: false, enabled: false, message: 'Could not update launch-at-login: ' + String(e && e.message || e) };
    }
  });

  app.on('before-quit', () => closeLiveWindow());
}

/* ── Single instance ── */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    /* Allow only local app assets, inline data/blob URLs and the keyless
       Open-Meteo weather endpoints used by the Weather widget. */
    try {
      const ALLOWED_NET = [
        'https://api.open-meteo.com/',
        'https://geocoding-api.open-meteo.com/',
      ];
      session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
        const u = details.url || '';
        const ok =
          u.startsWith('file://') ||
          u.startsWith('data:') ||
          u.startsWith('blob:') ||
          u.startsWith('devtools://') ||
          u.startsWith('chrome-extension://') ||
          ALLOWED_NET.some((prefix) => u.startsWith(prefix));
        cb({ cancel: !ok });
      });
    } catch (e) {
      /* non-fatal */
    }

    registerWallpaperIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
