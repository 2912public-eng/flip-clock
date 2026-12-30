# SPLIT Flip Clock - Android

Native WebView shell around the flip clock web app plus a native live wallpaper
service and native Clock/Calendar home-screen widgets, built **without Gradle**
using only the Android SDK command line tools (`aapt2`, `javac`, `d8`,
`zipalign`, `apksigner`).

## Contents

| Path | Purpose |
| --- | --- |
| `AndroidManifest.xml` | Package `com.split.flipclock`, v1.0.0 (code 1), minSdk 24, targetSdk 35. Declares `MainActivity`, `LiveWallpaperService` and the `ClockWidgetProvider`/`CalendarWidgetProvider` receivers (`APPWIDGET_UPDATE` + widget metadata). Permissions: `INTERNET` (optional weather widget), `SET_WALLPAPER`, `WRITE_EXTERNAL_STORAGE` (`maxSdkVersion=28`, snapshots on Android 7-9). |
| `java/com/split/flipclock/MainActivity.java` | WebView host (settings, insets, fullscreen, file picker, lifecycle) + `AndroidBridge` JS interface (`applyLiveWallpaper`, `setStaticWallpaper`, `savePng`, `isWidgetPinSupported`, `requestPinWidget`, `syncWidgetData`) + pending widget-view navigation (`EXTRA_VIEW`). |
| `java/com/split/flipclock/LiveWallpaperService.java` | Native Canvas live wallpaper: flip/digital/analog clocks, scene or custom-image background, 16 atmosphere effects, 9 positions plus custom anchor (`showClock`, `posX`, `posY`), size, plate opacity, colours, date/seconds/24h. |
| `java/com/split/flipclock/WidgetSupport.java` | Shared native widget storage/formatting and `RemoteViews` builders: reads the synced `split_widgets` (`data`) JSON, formats date/time, builds the 4-row agenda. |
| `java/com/split/flipclock/ClockWidgetProvider.java` | Android app widget provider for the native clock widget. |
| `java/com/split/flipclock/CalendarWidgetProvider.java` | Android app widget provider for the native calendar/agenda widget. |
| `res/xml/wallpaper.xml` | Live wallpaper metadata/description/thumbnail. |
| `res/xml/widget_clock_info.xml`, `res/xml/widget_calendar_info.xml` | App widget metadata: min sizes, resize mode (horizontal\|vertical), target cells, 30-minute update period, initial layout. |
| `res/layout/widget_clock.xml`, `res/layout/widget_calendar.xml` | Native app widget layouts (clock uses `TextClock` + date/design labels; calendar uses day/date header + 4 agenda rows). |
| `res/drawable/widget_bg.xml`, `widget_row_bg.xml`, `widget_day_bg.xml` | Widget glass-style backgrounds. |
| `res/values/*.xml` | App name, widget labels/descriptions, wallpaper description, colours, dark `AppTheme`. |
| `res/drawable/ic_launcher_bg.xml` | Adaptive icon gradient background. |
| `res/mipmap-anydpi-v26/ic_launcher*.xml` | Adaptive icon definitions. |
| `res/mipmap-{m,h,xh,xxh,xxxh}dpi/` | Generated legacy, round and adaptive-foreground PNGs. |
| `make-icons.js` | Renders `../logo.svg` into the mipmap PNGs (uses sharp from `../desktop/node_modules`). |
| `assets/` | Synced copy of the 15 shared web app files (see `APP_FILES` in `build.py`): `index.html`, `style.css`, `script.js`, `weather.js`, `widgets.css`, `widgets.js`, `liquid-glass.js`, `logo.svg`, `calendar.css`, `calendar.js`, `clock-studio.css`, `clock-studio.js`, `extra-widgets.js`, `native-widgets.js`, `engine-wasm.js` - packaged into the APK. Refresh by running `build.py`. |
| `keystore/flipclock-release.jks` | Release signing key - **keep this file** to sign future updates with the same identity. |
| `build.py` | One-shot build + verify + copy to `../SPLIT-Flip-Clock-1.0.0.apk`. |
| `build/` | Intermediate outputs (`gen/`, `classes/`, `dex/`, `aligned.apk`, `dist/`). |

## Requirements

- **JDK 17 or newer** (`JAVA_HOME`) - provides `javac`, `java` (d8, apksigner).
- **Android SDK** (`ANDROID_SDK_ROOT` or `ANDROID_HOME`):
  - `platforms/android-35/android.jar`
  - `build-tools/35.0.0/` with `aapt2`, `zipalign`, `lib/d8.jar`, `lib/apksigner.jar`
  - Install via Android Studio SDK Manager or `sdkmanager "platforms;android-35" "build-tools;35.0.0"`.
- **Python 3.8+** (no extra packages) to run `build.py`.
- **Node.js + sharp** only when regenerating icons (skipped with `python build.py --skip-icons`).

`build.py` auto-detects a JDK under `JAVA_HOME` (falling back to the local
build tools directory) and the SDK under `ANDROID_SDK_ROOT` / `ANDROID_HOME`.

## Build

```
cd android
python build.py
```

Steps performed:

1. Copies the 15 shared web app files from `APP_FILES` in `build.py` from `..`
   into `assets/`.
2. Runs `node make-icons.js` (unless `--skip-icons`) to render launcher icons.
3. `aapt2 compile` -> `aapt2 link` with `-A assets` -> base APK + `R.java`.
4. `javac -source 8 -target 8 -bootclasspath android.jar` over all sources under
   `java/` (`MainActivity`, `LiveWallpaperService`, `WidgetSupport`,
   `ClockWidgetProvider`, `CalendarWidgetProvider`) -> `d8 --release --min-api 24`.
5. Adds `classes.dex` to the APK, `zipalign -f -p 4`.
6. `apksigner sign` with `keystore/flipclock-release.jks` (v1 + v2 + v3 flags;
   verification reports v2 + v3 schemes as verified for this APK).
7. `apksigner verify` + `aapt2 dump badging`, then copies the APK to
   `../SPLIT-Flip-Clock-1.0.0.apk`.

### Signing key

| Field | Value |
| --- | --- |
| Keystore | `keystore/flipclock-release.jks` (PKCS12) |
| Alias | `flipclock` |
| Certificate | `CN=SPLIT Flip Clock, OU=SPLIT, O=SPLIT, L=Local, ST=Local, C=US` (RSA 2048, 10 000 days) |

The APK is self-signed (no Play Store upload / no Google signing). Keep the
keystore and its password private: Android only allows an update to be installed
over an existing copy when both are signed with the same key. Set the
`SPLIT_ANDROID_KEYSTORE_PASSWORD` environment variable before running the build;
the signing password is not stored in this repository.

## Install

- Sideload: copy `SPLIT-Flip-Clock-1.0.0.apk` to the device, open it, allow
  "Install unknown apps" for the opening app when prompted.
- Or via adb: `adb install -r SPLIT-Flip-Clock-1.0.0.apk`

Minimum device: Android 7.0 (API 24) with a WebView that supports WebGL
(Android System WebView, updatable through Play Store).

## Shell behaviour

- Loads `file:///android_asset/index.html`; JavaScript, DOM storage, Database
  storage and WebGL are enabled; zoom and text-zoom overrides are disabled so
  the layout stays exactly as designed.
- **Network**: the app works offline. The manifest requests `INTERNET` only for
  the optional weather widget, which queries Open-Meteo (no API key) when a city
  is entered and caches the last result. No geolocation permission is requested.
- **Widgets view**: the full 51-widget glass board works inside the app (drag,
  resize, edit, saved layout in `localStorage`). The performance widget only
  reports real browser-exposed metrics and shows "Unavailable" for
  CPU/RAM/temperature data Android WebView does not expose. The Native Widgets
  panel lets you sync data and request home-screen widget pinning.
- **Native home-screen widgets**
  - Two app widgets are registered in the launcher widget picker: **SPLIT
    Clock** (`ClockWidgetProvider`, 4x2 target cells, resizable 250-520 dp wide
    / 110-300 dp tall) and **SPLIT Calendar** (`CalendarWidgetProvider`, 4x3
    target cells, resizable 250-520 dp wide / 200-560 dp tall).
  - The shared web UI (`native-widgets.js`) builds the widget payload from the
    app's current clock design/preferences and calendar agenda and calls
    `AndroidBridge.syncWidgetData(jsonString)`. `WidgetSupport` stores it in
    `SharedPreferences` (`split_widgets`, key `data`) and providers refresh the
    `RemoteViews` from that payload.
  - Clock widget: native `TextClock` set to the synced 24-hour/seconds format,
    plus date, design and brand labels. The `TextClock` ticks natively while the
    launcher is running.
  - Calendar widget: day-number badge, month/year/weekday header, brand and up
    to 4 agenda rows/times from the last synced calendar data.
  - Tapping either widget launches `MainActivity` with a view extra; the web UI
    switches to `calendar` or `clock` on page load/new intent (`switchView`).
  - Pinning: on Android 8.0+ (API 26+) the app calls
    `AppWidgetManager.requestPinAppWidget` via `AndroidBridge.requestPinWidget`.
    If the launcher does not support pinning, the app shows manual instructions
    (long-press the home screen > Widgets > SPLIT Flip Clock). Widgets can also
    always be added from the launcher's widget picker.
  - Refresh: providers read the last synced payload on `APPWIDGET_UPDATE`
    (declared `updatePeriodMillis` is 1800000 ms = 30 minutes; Android may
    batch/defer updates) and whenever the app syncs. Calendar widget content is
    not pushed live while the app is closed beyond those refreshes; the clock
    `TextClock` continues ticking natively.
  - Data stays local in SharedPreferences/WebView storage; nothing is uploaded.
- **Live Wallpaper**
  - `Apply` calls `AndroidBridge.applyLiveWallpaper(configJson)`, stores the
    config in `SharedPreferences` (`split_live_wallpaper`) and opens Android's
    system live wallpaper picker for `com.split.flipclock.LiveWallpaperService`.
    Android requires the user to confirm the selection in the picker; an app
    cannot set a live wallpaper silently. If the direct picker action is
    unavailable, it falls back to the generic live wallpaper chooser.
  - `LiveWallpaperService` renders on a background HandlerThread loop (paused
    when not visible) with flip, digital and analog clocks, 7 scene gradients or
    the uploaded image, 16 atmosphere effects, 9 positions plus custom
    normalized `posX`/`posY`, size, plate opacity, accent/clock colours,
    date/seconds/24-hour toggles and the `showClock` visibility switch. Config
    changes are pushed live via `LiveWallpaperService.refreshActive()`.
  - `Set Static Wallpaper` renders a 1080x1920 frame in the WebView and calls
    `AndroidBridge.setStaticWallpaper(base64Jpeg)`, which sets the static home
    screen wallpaper directly via `WallpaperManager` (`SET_WALLPAPER`).
  - `Snapshot` renders a 1920x1080 PNG: on Android 10+ it is saved through
    MediaStore to `Downloads/SPLIT/`; on Android 7-9 the app requests
    `WRITE_EXTERNAL_STORAGE` at runtime and saves to `Downloads/`.
- **System bars / insets**
  - Android 11+ (API 30+): edge-to-edge with transparent bars; the root
    container pads itself using `systemBars | displayCutout | ime` insets
    (so the header sits below the status bar/cutout and the dock above the
    navigation bar; the keyboard pushes the content up).
  - Android 7-10: bars are coloured `#050d14` and the system lays the content
    out below them.
- **Fullscreen button** (header expand icon): HTML5 Fullscreen API is handled
  through `WebChromeClient.onShowCustomView/onHideCustomView` with immersive
  sticky bars; Back exits fullscreen first.
- **File picker**: `<input type="file">` (weather wallpaper / live wallpaper
  background upload) opens the system image picker via `onShowFileChooser` +
  `startActivityForResult`.
- **Long-press** text selection/context menu is disabled (read-only clock
  surface).
- **Keep screen on** while the activity is in the foreground.
- **Back button**: exits HTML5 fullscreen -> WebView history -> finishes the
  activity.
- **Renderer crash** (`onRenderProcessGone`): the activity recreates itself.
- Rotation / resizing are handled in-place (`configChanges`) without
  reloading the page.
- External `http(s)/mailto` links open in the default browser; navigation to
  any other `file://` path is blocked.

## Known platform limits

- **Build-only verification in this release**: the APK was verified with
  `apksigner verify` (v2 + v3), `aapt2 dump badging`, and manifest/asset/APK
  inspection; the shared web UI was tested on desktop Chromium/Electron. No
  physical Android device or emulator was available here, so the live wallpaper
  picker/runtime, widget pinning, RemoteViews rendering and OEM launcher
  behavior (including MIUI/HyperOS on Xiaomi devices) have **not** been tested
  on-device. Add and test on the target device before relying on them.
- Live wallpapers can only be activated through Android's system picker.
- The live wallpaper renderer is a native Canvas re-creation of the web
  preview, not a WebView; visual details (font metrics, subtle gradients) are
  close but not pixel-identical.
- Widget pinning requires a launcher that supports `requestPinAppWidget` (API
  26+); otherwise the app shows manual add instructions. Widget sizes, cell
  layouts and resize behavior vary by launcher. Calendar widget agenda content
  is only as fresh as the last sync payload + provider refresh; there is no
  background service fetching calendar data while the app is closed.
- Calendar reminders fire only while the app is running (in-app banner/toast;
  optional Web Notifications while the app stays open in the background with
  permission). There is no background reminder scheduler.
- Some OEM battery savers may throttle live wallpaper frame rates and widget
  updates.
- Video/media backgrounds in the shared wallpaper studio depend on the device
  WebView codec support; WebGL liquid glass depends on the device WebView/GPU.
- The `INTERNET` permission is present for the weather widget; all other
  features remain fully offline. Data is local to the app (localStorage /
  IndexedDB / SharedPreferences) and is lost when app data is cleared or the app
  is uninstalled.
