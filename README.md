# SPLIT - Flip Clock

![SPLIT Flip Clock logo](desktop/assets/icon-256.png)

![SPLIT Flip Clock preview](previews/flip-clock.png)

A premium Liquid Glass flip clock and productivity suite for Windows, Android
and the web. All three targets run the same offline, dependency-free web UI,
backed by a rewritten Rust core: a compact native Windows host (Rust + WebView2
through `wry`/`tao`) and a shared pure-Rust optimization core compiled natively
and to WebAssembly.

The app has 11 views: Clock, World Clock, Alarms, Stopwatch, Timer, Focus,
Settings, Widgets, Live Wallpaper, Calendar and Clock Designs. There are no API
keys, no external font CDNs and no remote assets. The only optional network call
is Open-Meteo (keyless) when you enter a city in the weather widget/settings.

## Ready-to-install builds

| Platform | File | Size | Notes |
| --- | --- | --- | --- |
| Windows 10/11 (x64) | `SPLIT-Flip-Clock-Setup-1.0.0.exe` | 0.95 MB (991,574 B) | NSIS setup wizard for the native Rust host. Per-user install, optional folder, Desktop + Start Menu shortcuts, uninstaller, silent `/S` install. Installs one 2.7 MB `SPLIT Flip Clock.exe` (2,839,040 B; statically linked C runtime; requires Microsoft Edge WebView2 Runtime, preinstalled on Windows 11 and current Windows 10). |
| Android 7.0+ (API 24+) | `SPLIT-Flip-Clock-1.0.0.apk` | 0.46 MB (486,981 B) | Self-signed universal release APK signed with APK Signature Scheme v2 + v3. Native WebView shell + native `LiveWallpaperService` + native Clock and Calendar home-screen widgets. |

SHA-256:

- `SPLIT-Flip-Clock-Setup-1.0.0.exe` - `838F6C63ED2FEF9D959C86BE41D19F664590C6E88E837CA85490CA12BD1C706E`
- `SPLIT-Flip-Clock-1.0.0.apk` - `93267AC4A1849D5E7336E86428F070E524051B546D5F9F62CDCF47188C8E4FAF`

### Windows setup

Double-click `SPLIT-Flip-Clock-Setup-1.0.0.exe` and follow the wizard. The
build is not code-signed, so Windows SmartScreen may show a "Windows protected
your PC" prompt the first time - choose **More info > Run anyway**. The app is
installed per-user (no admin rights required) into
`%LOCALAPPDATA%\Programs\SPLIT Flip Clock` and can be removed from
*Settings > Apps* like any other program. The installer also supports silent
install (`/S`) and the uninstaller supports `/S`.

Window size/position and app state are remembered. Runtime data lives under
`%APPDATA%\SPLIT Flip Clock` (WebView2 profile, wallpaper state, native widget
bounds/data in `desktop-widgets.json`). Uninstalling removes the program,
shortcuts and registry entries; local app data under `%APPDATA%` is kept.

If the app window is blank or does not open, install the Microsoft Edge
WebView2 Evergreen Runtime (Windows 11 and current Windows 10 ship it).

### Android APK

Copy `SPLIT-Flip-Clock-1.0.0.apk` to the device (or run `adb install -r
"SPLIT-Flip-Clock-1.0.0.apk"`). When opening the file on the device, allow
"Install unknown apps" for the file manager / browser you use. The APK is
self-signed, so the first install needs that one-time permission.

The Android build is a native WebView shell around the same shared web app plus
native Android components:

- **Clock and Calendar home-screen widgets** (`ClockWidgetProvider` and
  `CalendarWidgetProvider`): native `RemoteViews` widgets with resizable
  metadata. The clock uses a native `TextClock` (formatted per synced
  24-hour/seconds settings); the calendar shows today's date and a 4-row agenda
  from synced calendar data. Tap a widget (or its Open button) to launch the app
  on the relevant view. In the app's Widgets view you can sync widget data and
  request pinning on Android 8.0+ (API 26+); if the launcher does not support
  pinning, the app shows manual instructions (long-press the home screen >
  Widgets > SPLIT Flip Clock).
- **Native live wallpaper** (`LiveWallpaperService`): flip, digital and analog
  clocks, scene/custom-image/media backgrounds, 16 atmosphere effects, 9
  positions plus custom drag position (`posX`/`posY`), clock size, plate
  opacity, colours, date/seconds/24-hour toggles and a show-clock switch. Apply
  opens Android's system live wallpaper picker pre-targeted at SPLIT Flip
  Clock; Android requires the user to confirm. **Set Static Wallpaper** renders
  a 1080x1920 image and sets it directly through `WallpaperManager`.
- Full screen, hardware accelerated (WebGL liquid glass active), keeps the
  screen awake, dark system bars, edge-to-edge inset handling, HTML5 fullscreen
  (header expand button), back button, external links, file picker for
  wallpaper uploads, audio playback and persistent `localStorage` / `IndexedDB`.
- Permissions: `INTERNET` (only for the optional Open-Meteo weather call),
  `SET_WALLPAPER` (static wallpaper + live wallpaper engine) and
  `WRITE_EXTERNAL_STORAGE` with `maxSdkVersion=28` (PNG snapshots on Android
  7-9; requested at runtime when needed).

## Feature overview

### Clock, layout and design library

- 3D split-flap clock, world clocks, alarms, stopwatch, timer, Pomodoro focus,
  Liquid Glass WebGL refraction layer, 18 weather/atmosphere presets and the
  existing glassmorphism styling, branding and colours.
- **Draggable/resizable main clock**: drag the clock with a pointer to reposition
  it, drag any of the 8 edge/corner handles to scale it, double-click the clock
  or use **Settings > Reset Layout** to reset. The transform is stored in
  `flipclock.clocklayout.v1`; Settings shows a layout summary.
- **Clock design library** (`designs` view): 26,880 genuine generated variations
  from 40 palettes x 6 templates x 8 surfaces x 14 local font stacks, with
  deterministic ids (`g:<index>`). Includes search, categories, favorites,
  paginated previews (60 per page), apply/active preview, customizer, Surprise
  Me, and JSON export/import.
  - Favorites: `flipclock.designs.favs.v1`; custom/imported designs:
    `flipclock.designs.saved.v1`.
  - Applied through CSS variables (`--digit-font`, `--digit-weight`,
    `--card-radius`, `--digit-glow`, `--digit-tracking`, `--accent`) and
    persisted in `flipclock.settings.v1`; API: `window.SplitClockDesigns` and
    `SplitClock.applyClockDesign`.
  - No font downloads: all 14 stacks are local system fonts, so exact glyphs
    depend on fonts installed on the device.

### Calendar

Full calendar section (`calendar` view) for Windows and Android:

- Month, week, day and year views (Monday-first), with previous/next/today
  navigation.
- Event create/view/edit/delete modal with title, date/time, calendar,
  category, location, notes, repeat (`none`, daily, weekly, monthly, yearly,
  optional repeat-until date) and reminder (at start, 5/10/15/30 minutes,
  1 hour or 1 day before).
- Search across events and notes, category filter (Work, Personal, Family,
  Health, Study, Other), multiple calendars with visibility/colour controls
  (defaults: Personal, Work, Family), per-month notes, and ICS import/export
  (including weekly RRULE round-trip).
- Local storage keys: `flipclock.calendar.events.v1`,
  `flipclock.calendar.calendars.v1`, `flipclock.calendar.notes.v1` and fired
  reminder state in `flipclock.calendar.fired.v1`.
- Reminders show an in-app banner and toast while SPLIT is running, with
  optional Web Notifications if permission is granted. There is no background
  alarm service: reminders only fire while the app process is open.
- Changes dispatch `split-calendar-changed` and call
  `SplitClockNativeWidgets.sync()` so native Windows/Android widgets receive the
  latest agenda. API: `window.SplitClockCalendar`.

### Widgets (glass board + native widgets)

- **Glass widget board**: 51 widget types (20 core widgets plus the 31-widget
  extension pack) including flip/analog/retro/mechanical clocks, world clocks,
  weather, battery, stopwatch, countdown, pomodoro, tasks, habits, system,
  telemetry/performance and more. Free-form drag/resize with optional snap grid,
  lock, duplicate, remove, tidy, per-widget options and board themes; layout is
  saved in `flipclock.widgets.layout.v2`. Data comes from real browser APIs or
  the native bridge; sensors the platform does not expose are shown as
  unavailable rather than fabricated.
- **Windows native desktop widgets**: two real always-on-top windows outside
  the main app (Clock and Calendar), borderless and skipped from the taskbar.
  The Native Desktop Widgets panel in the Widgets view opens/closes each widget,
  toggles always-on-top, and syncs live data. Widget windows persist position,
  size, always-on-top state and synced data in
  `%APPDATA%\SPLIT Flip Clock\desktop-widgets.json`; they can be dragged by
  their header and resized from the corner grip, double-click to open the
  corresponding view in the main app (Calendar's Open button also does this).
  The window bounds are clamped to sensible min/max sizes.
- **Android native home-screen widgets**: Clock and Calendar `AppWidgetProvider`s
  as described above, backed by `SharedPreferences` `split_widgets` (`data`
  JSON) via `AndroidBridge.syncWidgetData`. Pin with
  `AndroidBridge.requestPinWidget` on API 26+ or add manually from the launcher
  widget picker. The Clock widget's `TextClock` ticks natively; Calendar data
  refreshes whenever the app syncs, and both providers refresh from the last
  synced payload on `APPWIDGET_UPDATE` (declared 30-minute update period, which
  Android may batch/defer).
- In a plain web browser the Native Widgets panel states honestly that native
  widgets require the Windows/Android apps and points to the glass board; it
  does not show fake native-widget buttons.

### Live Wallpaper

A full wallpaper studio (`wallpaper` view) with live preview:

- **Clock styles**: flip cards, digital, analog; show-clock ON/OFF toggle.
- **Drag and resize the wallpaper clock in the preview**: drag to set a custom
  normalized position (`pos: 'custom'`, `posX`, `posY`), drag the corner handle
  to resize (45-160), double-click the preview clock to reset. Changes persist
  in `flipclock.wallpaper.v1` and are used by the Windows/Android renderers;
  hiding the clock also hides the preview drag overlay and skips clock drawing.
- **Backgrounds and media**: 7 gradient scenes (Midnight, Aurora, Ember, Ocean,
  Forest, Dusk, Graphite), custom image upload, and a 64-item local media
  library (images/GIFs/videos, stored in IndexedDB `split-wallpaper-db`) with
  speed, framing, brightness/contrast/saturation/hue/sharpness adjustments,
  audio volume/mute/auto-mute options, crossfade, playlists and rotation, plus
  day/night or system-theme auto-switch and smart pause by foreground app.
- **Atmosphere effects**: 16 scene effects (snow, blizzard, rain, heavy rain,
  fog, lightning, thunderstorm, fireflies, sakura, leaves, golden dust,
  starfield, aurora, bubbles, embers) with density control.
- **Clock optimization and adaptive performance**: clock optimizer modes
  off/auto/low/balanced/quality, cached clock layer redrawn only when the
  displayed time changes (1 s cadence with seconds, 60 s without), effect frame
  cap/density reduction, adaptive profiles (auto/eco/quality/always/custom with
  render scale, max width/height, FPS cap, crossfade, HUD refresh), manual FPS
  cap (native/30/60/120), an adaptive governor that steps quality down up to 3
  levels when frames exceed budget and recovers when calm, battery-saver policy
  at <=25% on battery, and live status chips showing Rust WASM vs JS fallback,
  hardware tier, target FPS, dimensions and quality.
- **Positions/appearance**: 9 preset anchor positions plus custom drag, size,
  plate opacity, accent and clock colours, date/seconds/24-hour toggles.
- Presets and config keys: `flipclock.wallpaper.v1`,
  `flipclock.wallpaper.presets.v1`, `flipclock.wallpaper.desktop.v1`. API:
  `window.SplitClock.Wallpaper` (getConfig, addPreset, openPreview, etc.);
  fullscreen in-session preview and full-HD PNG snapshot export.

#### How Apply works on each platform

- **Web browser** - Apply opens the wallpaper as a fullscreen live session in
  the current tab. A web page cannot change OS desktop or phone wallpaper; the
  UI states this explicitly.
- **Windows desktop app (Rust host)** - Apply renders the wallpaper at screen
  resolution, saves it in the app data folder, and sets the Windows desktop
  background directly with `SystemParametersInfoW` (with registry style/tile
  fallback and multi-display support). An optional experimental **Live desktop
  window** opens a frameless, non-focusable, skip-taskbar window and tries to
  embed it under Explorer's `WorkerW`/`Progman` wallpaper layer; if embedding is
  blocked, the static rendered wallpaper remains active and the app reports
  that honestly. Previous wallpaper can be restored from the app.
- **Android APK** - Apply stores the config in SharedPreferences
  (`split_live_wallpaper`) and opens the system live wallpaper picker for
  `com.split.flipclock.LiveWallpaperService`; the user must confirm. The native
  service draws the wallpaper on a Canvas in a background loop (paused when not
  visible), including the show-clock toggle and custom anchor. **Set Static
  Wallpaper** renders a 1080x1920 frame and sets it directly. **Snapshot** saves
  a PNG to `Downloads/SPLIT/` (MediaStore on Android 10+).

### Performance, Rust core and Windows host

- **Shared Rust core** (`rust/core`): pure-Rust hardware tier classifier,
  adaptive profile generator, clock optimizer plan, dimension clamping and
  playlist stepping. Compiled natively into the Windows host and to
  `wasm32-unknown-unknown`, embedded as base64 in `engine-wasm.js`
  (`window.SplitEngine`), with an equivalent pure-JS fallback if WebAssembly is
  unavailable. Wallpaper status chips show "Rust WASM" or "JS fallback".
- **App-level performance governance**: a requestAnimationFrame monitor measures
  real FPS (`SplitClock.getPerf()`, `SplitClock.requestPerfReset()`). Modes are
  Auto, Quality and Lite in Settings. In Auto, if measured FPS stays below 42
  for 2 seconds the app adds `html.perf-lite` (reduced glass effects: removes
  backdrop-filter blur, hides noise overlay, lowers glass opacity/weather
  opacity); it recovers after 15 seconds at >=55 FPS. Explicit Lite mode sets
  `html[data-perf="lite"]`.
- **Lite behavior**: in Lite mode or auto fallback, the WebGL liquid-glass
  refraction canvas is suspended (CSS glass fallback), weather/atmosphere
  particle drawing is paused, and CSS blur/noise passes are disabled. This was
  verified by toggling Lite/Quality/Auto in an Electron probe.
- **WebGL liquid glass**: refraction canvas capped by quality tier (1280 px;
  lower on software GL), rect measurement every other 60 Hz frame with dynamic
  elements per frame, software-rasterizer detection, automatic tier degradation
  and CSS fallback if the renderer stalls.
- **Native Windows host**: a single small executable (release profile: opt-level
  "s", LTO, codegen-units 1, panic=abort, strip, statically linked CRT) with
  embedded web assets served from `http://split.localhost`. The
  `window.splitDesktop` bridge exposes wallpaper apply/restore/multi-display,
  experimental live window, screens and telemetry, global hotkeys, desktop
  tools, login item, power/media helpers, offline video optimizer, PNG save,
  native widget windows and main-view navigation.
- **Measured frame timings** (single Windows test machine, 1440x940 at DPR 1,
  visible Electron window with background throttling disabled, Auto mode):
  148 rAF intervals averaged 17.23 ms (p50 16.7 ms, p95 16.9 ms, max 33.4 ms)
  = 58 FPS independently measured; the app's own governor reported 59 FPS,
  mode Auto, lite off ("59 FPS measured - Auto (full glass)"). The Rust host
  selftest reported 59 FPS, mode Auto, lite off. These are measurements on one
  machine, not a guarantee of 60 FPS on every device; Auto/Lite and the
  wallpaper governor exist to degrade gracefully on slower hardware.

## Source layout

```
index.html, style.css, script.js, weather.js, widgets.css, widgets.js,
liquid-glass.js, calendar.css, calendar.js, clock-studio.css,
clock-studio.js, extra-widgets.js, native-widgets.js, engine-wasm.js,
desktop-widget.html, desktop-widget.css, desktop-widget.js, logo.svg
                                shared web UI (web / Windows / Android)
rust/core/                      pure-Rust optimization core (native + WASM)
rust/desktop/                   native Windows host (wry + tao + WebView2),
                                embedded assets + selftest + installer.nsi
android/                        WebView shell + LiveWallpaperService + native
                                Clock/Calendar widgets + APK build pipeline
desktop/                        legacy Electron wrapper project and build
                                assets (the shipped root setup EXE is built
                                from rust/desktop, not Electron)
```

Key shared files: layout keys (`flipclock.clocklayout.v1`), designs
(`clock-studio.js` + `clock-studio.css`), calendar (`calendar.js` +
`calendar.css`), native widget UI (`native-widgets.js`), desktop widget
renderers (`desktop-widget.*`), wallpaper engine (`widgets.js`).

## Rebuilding

### Shared web app

Serve this folder to run the shared web UI directly:

```
python -m http.server 8080
```

Then open `http://localhost:8080/`. (The Windows host serves the same files
from embedded assets at `http://split.localhost`.)

### Rust core and Windows host

Requirements: Windows x64, Rust stable (MSVC toolchain), Node.js (for
`desktop/sync-app.js`), and NSIS 3 (`makensis`) for the installer.

```
node desktop/sync-app.js
cargo test --workspace --manifest-path rust/Cargo.toml
cargo build --release --manifest-path rust/Cargo.toml
```

- `desktop/sync-app.js` copies the 18 shared web files into `desktop/app/`,
  which `rust/desktop/src/assets.rs` embeds with `include_bytes!`. If Cargo
  does not notice changed embedded files, touch
  `rust/desktop/src/assets.rs` before rebuilding.
- Output: `rust/target/release/split-desktop.exe`.
- `rust/core` is also compiled to `wasm32-unknown-unknown` and embedded as
  base64 inside `engine-wasm.js`; update that embedded module when changing the
  core logic (the JS fallback mirrors the same math).
- Build the installer from the repository root (after the release build):

```
"<path-to-nsis>\Bin\makensis.exe" rust\desktop\installer.nsi
```

Output: `SPLIT-Flip-Clock-Setup-1.0.0.exe` in the repository root. The script
defaults to `..\..` relative to `rust\desktop` as the repo root; override with
`/DROOT=...` and `/DOUT_FILE=...` if needed.

The legacy Electron wrapper in `desktop/` is kept for reference; its old
artifacts under `desktop/dist/` are not the current Windows deliverable.

### Android APK

Requirements: JDK 17+, Android SDK Platform 35 and Build-Tools 35.0.0
(`aapt2`, `d8`, `zipalign`, `apksigner`), Python 3. Node + sharp (from
`desktop/node_modules`) are only needed to regenerate launcher icons.

```
cd android
python build.py
```

Use `python build.py --skip-icons` to reuse the existing launcher icons.
`build.py` copies the 17 shared web files listed in `APP_FILES` into
`android/assets/`, compiles resources, runs `javac` + `d8`, packages
`classes.dex`, zipaligns, signs (v1+v2+v3) with
`keystore/flipclock-release.jks`, verifies with `apksigner`, and copies the APK
to `../SPLIT-Flip-Clock-1.0.0.apk`. See `android/README.md` for details.

## Verification summary

Verified in the current 1.0.0 build (25 Dec 2026):

- **Rust tests**: `cargo test --workspace` - 4 passed, 0 failed
  (`clock_optimizer_low_power`, `eco_profile_is_lightweight`,
  `dimensions_clamp_to_budget`, `tiers_follow_hardware_facts`).
- **Rust host selftest** (run through the final installed EXE from the final
  installer; 0 error entries):
  - Designs: 26,880 catalog count, 60 initial cards, search "Neon" = 12
    results, applying design `g:5` visible, active bar updated.
  - Calendar: month grid 42 cells, add event, upcoming contains test event,
    ICS export/import round-trip true, cleanup back to 0 events.
  - Clock layout and perf: `SplitClock.getPerf()` = 59 FPS, mode Auto,
    lite false.
  - Native Windows widgets: panel host `windows` with desktop toggle buttons,
    open Clock and Calendar widgets -> both `open: true` and `ready: true`,
    resize clock 388x204 -> 406x213, always-on-top off -> true and on -> true,
    `openMainView('calendar')` navigated the main app (`view-calendar`
    active), close both -> both `open: false` persisted, clean state left
    behind.
  - Screenshot of the live desktop showed both native widgets rendering
    cleanly: clock digits and AM/PM fully visible (after the child-width
    `fitClock` fix), calendar date header and agenda rendered.
- **Visible-window Electron smoke test** (shared web UI): perf values above;
  wallpaper drag produced `pos: custom` with stored `posX`/`posY` matching the
  in-memory config under `flipclock.wallpaper.v1`; corner resize changed size
  100 -> 108 and overlay grew 637.2 -> 688.2 px; hiding the clock stored
  `showClock: false` and hid the drag overlay, showing it restored both; web
  mode Native Widgets panel showed the honest browser-preview notice with no
  desktop toggle button; no application console errors (only Electron's
  development CSP warning).
- **Performance-mode probe**: Lite mode set `html[data-perf="lite"]` and
  suspended the WebGL layer (`body.lg-active` false); Quality/Auto restored it;
  adding/removing `perf-lite` in Auto toggled it off/on; weather atmosphere
  drawing pauses in Lite.
- **Installer**: silent `/S` install created `SPLIT Flip Clock.exe` (2,795,520
  B) + `uninstall.exe`, Desktop and Start Menu shortcuts, and
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\com.split.flipclock`
  (DisplayName, 1.0.0, SPLIT, EstimatedSize); silent `/S` uninstall removed the
  install directory, shortcuts and registry keys.
- **APK static verification**: `apksigner verify --verbose --print-certs`
  verifies with v2 + v3 schemes (certificate `CN=SPLIT Flip Clock, OU=SPLIT,
  O=SPLIT, L=Local, ST=Local, C=US`, SHA-256
  `e72e7f07dd30f718e2efbb5a9dfe8b9ce5a699d7144ec6055f091d45d8b4de55`);
  `aapt2 dump badging` shows `com.split.flipclock`, versionCode 1, versionName
  1.0.0, minSdk 24, targetSdk 35, label "SPLIT Flip Clock", launchable
  `MainActivity`; manifest contains `LiveWallpaperService` and
  `ClockWidgetProvider`/`CalendarWidgetProvider` receivers with
  `APPWIDGET_UPDATE` and widget metadata; APK contains the 17 shared assets and
  widget layouts/drawables/metadata.
- **Earlier smoke coverage of shared UI**: calendar month/week/day/year views,
  modal event create, search, ICS export/import; design library search/apply/
  customizer; main clock drag + resize + reset; widget board 51 widget types;
  wallpaper preview/presets/overlay; responsive mobile layout.

## Known limitations

- **Android was built and verified statically only** - no physical Android
  device or emulator was available in this environment. The APK was verified
  with `apksigner`/`aapt2`, and the shared web code was tested in Chromium/
  Electron, but MIUI/HyperOS behavior (live wallpaper picker flow, widget
  pinning, launcher rendering/resizing, WebView performance) has not been
  exercised on-device. Test on the target device before relying on it.
- Android widget pinning depends on launcher support and API 26+; when
  `requestPinAppWidget` is unavailable the app falls back to an instruction
  message and the user must add widgets manually. Widget rendering may vary
  between OEM launchers. Calendar/agenda widget content is only as fresh as the
  last sync payload from the app (provider refreshes on system updates, which
  Android may batch); the clock ticks natively via `TextClock`.
- Android `LiveWallpaperService` is a native Canvas re-creation of the web
  preview, so fonts and subtle gradients are close but not pixel-identical. OEM
  battery savers may throttle live wallpaper frame rates.
- **Reminders only fire while SPLIT is running** (in-app banner/toast, plus
  optional Web Notifications while the app is open in the background with
  permission). There is no background reminder service on web, Windows or
  Android.
- **Windows native widgets**: lifecycle, bounds persistence, always-on-top,
  resize IPC, data sync, ready handshake and main-view navigation were verified
  programmatically through the Rust selftest; physical mouse drag/resize of the
  widget windows was not manually automated in this environment. The Windows
  live desktop layer is experimental: embedding under `WorkerW`/`Progman` can be
  blocked by Explorer configurations or third-party desktop tools, in which case
  the app falls back to the static rendered wallpaper and reports it. Widget
  drag/resize is available through the widget header/corner grip and follows the
  same IPC paths.
- **Performance numbers are machine-specific** and measured on one Windows
  system at 1440x940 DPR 1 with a visible window. Hidden/occluded windows are
  throttled by Chromium/WebView to a few frames per second, which can trigger
  Auto Lite; such hidden-window runs are not representative. Auto mode and the
  wallpaper governor intentionally lower quality/FPS on slower hardware, and
  Lite mode disables the WebGL refraction layer and weather particles.
- The Windows setup EXE is unsigned, so SmartScreen may warn. The Windows host
  requires the Edge WebView2 Runtime (preinstalled on current Windows 10/11).
  The legacy Electron artifacts under `desktop/dist/` are stale reference
  outputs from the prior wrapper and are not the shipped installer.
- **Weather is optional and network-dependent**: Open-Meteo is keyless and
  used only when you enter a city; cached/offline state is shown honestly.
  Sensors not exposed by the browser (CPU/RAM/temperature on some platforms)
  are displayed as unavailable.
- **Everything is local**: no accounts, cloud sync or backup. Clearing
  site/app data resets settings, designs, calendar, widgets and wallpaper
  library; media library video codecs depend on the host WebView engine.
- Design library font stacks use only fonts already installed on the device;
  appearance varies by OS and installed fonts.

## Build/test artifacts

- Windows release host: `rust/target/release/split-desktop.exe` (2,839,040 B).
- Windows installer: `SPLIT-Flip-Clock-Setup-1.0.0.exe` (991,574 B) built from
  `rust/desktop/installer.nsi`.
- Android APK: `SPLIT-Flip-Clock-1.0.0.apk` (486,981 B), copied to root and
  `android/build/dist/`.
- Android signing: `android/keystore/flipclock-release.jks`, alias `flipclock`.
  Set `SPLIT_ANDROID_KEYSTORE_PASSWORD` locally to build a signed APK.

