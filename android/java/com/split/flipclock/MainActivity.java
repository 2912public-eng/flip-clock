package com.split.flipclock;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.WallpaperManager;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebChromeClient.CustomViewCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * SPLIT Flip Clock - Android WebView shell.
 *
 * Wraps the self-contained web app (assets/index.html) in a full-screen,
 * hardware accelerated WebView with persistent storage, audio playback,
 * in-app fullscreen support and edge-to-edge system bar handling.
 */
public class MainActivity extends Activity {

    private static final String START_URL = "file:///android_asset/index.html";
    /** Window / chrome colour (#050d14) - matches the app backdrop. */
    private static final int APP_BG = Color.rgb(5, 13, 20);

    private static final int REQ_FILE_CHOOSER = 4201;
    private static final int REQ_STORAGE_PERMISSION = 4202;

    private FrameLayout root;
    private WebView webView;
    /* Snapshot bytes waiting for the legacy storage permission (Android 7-9). */
    private byte[] pendingPngBytes;
    private String pendingPngName;
    /* Non-null while the page is in HTML5 fullscreen. */
    View customView;
    private CustomViewCallback customViewCallback;
    /* Pending <input type="file"> callback while the system picker is open. */
    private ValueCallback<Uri[]> filePathCallback;
    /* Home screen widget tap: open Calendar/Clock once the page is ready. */
    private String pendingWidgetView;
    private boolean pageLoaded;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        pendingWidgetView = widgetViewFromIntent(getIntent());

        setupWindow();

        root = new FrameLayout(this);
        root.setBackgroundColor(APP_BG);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        webView.setBackgroundColor(APP_BG);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        // A clock is a read-only surface: no text selection / context menu on long press.
        webView.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true;
            }
        });
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setGeolocationEnabled(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this,
                            "Could not load SPLIT Flip Clock.", Toast.LENGTH_LONG).show();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageLoaded = true;
                flushPendingWidgetView();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                /* The renderer died (e.g. low memory). The WebView instance is unusable -
                   rebuild the activity so the clock comes straight back. */
                recreate();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                webView.setVisibility(View.GONE);
                applyImmersive(true);
            }

            @Override
            public void onHideCustomView() {
                exitCustomView();
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                /* <input type="file"> (wallpaper picker) - open the system picker. */
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    if (intent == null) {
                        intent = new Intent(Intent.ACTION_GET_CONTENT);
                        intent.setType("image/*");
                    }
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(Intent.createChooser(intent, "Select an image"),
                            REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "No file picker available.",
                            Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        root.addView(webView);
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 30) {
            Api30.install(this, root);
        }

        webView.loadUrl(START_URL);
        webView.requestFocus();
    }

    /* ------------------------------------------------------------------ */
    /* Widget taps -> open the matching SPLIT view                         */
    /* ------------------------------------------------------------------ */

    private static String widgetViewFromIntent(Intent intent) {
        if (intent == null) return null;
        String v = intent.getStringExtra(WidgetSupport.EXTRA_VIEW);
        if ("calendar".equals(v) || "clock".equals(v)) return v;
        return null;
    }

    private void flushPendingWidgetView() {
        if (pendingWidgetView == null || !pageLoaded || webView == null) return;
        String view = pendingWidgetView;
        pendingWidgetView = null;
        String js = "(function(){try{if(window.SplitClock&&typeof window.SplitClock.switchView==='function'){"
                + "window.SplitClock.switchView('" + view + "');}}catch(e){}})();";
        webView.evaluateJavascript(js, null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String v = widgetViewFromIntent(intent);
        if (v != null) {
            pendingWidgetView = v;
            flushPendingWidgetView();
        }
    }

    /* ------------------------------------------------------------------ */
    /* Window chrome                                                       */
    /* ------------------------------------------------------------------ */

    private void setupWindow() {
        Window w = getWindow();
        // A desk clock should stay awake while it is on screen.
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        if (Build.VERSION.SDK_INT >= 30) {
            // Edge-to-edge: transparent bars over the app's own dark backdrop.
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(Color.TRANSPARENT);
        } else {
            // Classic layout (content is laid out below the bars): colour the bars to match.
            w.setStatusBarColor(APP_BG);
            w.setNavigationBarColor(APP_BG);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
    }

    private void applyImmersive(boolean immersive) {
        if (Build.VERSION.SDK_INT >= 30) {
            Api30.setImmersive(this, immersive);
        } else {
            View decor = getWindow().getDecorView();
            if (immersive) {
                decor.setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                | View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            } else {
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* Fullscreen (HTML5 Fullscreen API used by the in-app button)         */
    /* ------------------------------------------------------------------ */

    void exitCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        webView.setVisibility(View.VISIBLE);
        applyImmersive(false);
        if (customViewCallback != null) {
            CustomViewCallback cb = customViewCallback;
            customViewCallback = null;
            try {
                cb.onCustomViewHidden();
            } catch (Exception ignored) {
            }
        }
    }

    /* ------------------------------------------------------------------ */
    /* Navigation                                                          */
    /* ------------------------------------------------------------------ */

    private boolean handleUrl(Uri uri) {
        if (uri == null) return true;
        String scheme = uri.getScheme();
        if ("file".equals(scheme)) {
            // Only the bundled assets are allowed; everything else stays blocked.
            return !uri.toString().startsWith("file:///android_asset/");
        }
        if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException ignored) {
                Toast.makeText(this, "No app available to open that link.", Toast.LENGTH_SHORT).show();
            }
        }
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) {
                super.onActivityResult(requestCode, resultCode, data);
                return;
            }
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            ValueCallback<Uri[]> cb = filePathCallback;
            filePathCallback = null;
            cb.onReceiveValue(results);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_STORAGE_PERMISSION) {
            final byte[] bytes = pendingPngBytes;
            final String name = pendingPngName;
            pendingPngBytes = null;
            pendingPngName = null;
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted && bytes != null) {
                String res = writePngFile(bytes, name == null ? "split-wallpaper.png" : name);
                if (!res.startsWith("{\"ok\":true")) {
                    Toast.makeText(this, "Snapshot could not be saved.", Toast.LENGTH_SHORT).show();
                }
            } else {
                Toast.makeText(this, "Storage permission denied - snapshot was not saved.",
                        Toast.LENGTH_LONG).show();
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitCustomView();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    /* ------------------------------------------------------------------ */
    /* Lifecycle                                                           */
    /* ------------------------------------------------------------------ */

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
            }
            filePathCallback = null;
        }
        if (root != null && webView != null) {
            root.removeView(webView);
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /* ------------------------------------------------------------------ */
    /* Snapshots (shared by the bridge and the permission callback)        */
    /* ------------------------------------------------------------------ */

    private String writePngFile(byte[] bytes, String name) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, "image/png");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SPLIT");
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return jsonMsg(false, "Could not create the download file.");
                OutputStream out = getContentResolver().openOutputStream(uri);
                if (out == null) return jsonMsg(false, "Could not open the download file.");
                try {
                    out.write(bytes);
                    out.flush();
                } finally {
                    out.close();
                }
                toastFromAnyThread("Snapshot saved to Downloads/SPLIT/" + name);
                return jsonMsg(true, "Snapshot saved to Downloads/SPLIT/" + name + ".");
            }
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (!dir.exists()) dir.mkdirs();
            File file = new File(dir, name);
            FileOutputStream fos = new FileOutputStream(file);
            try {
                fos.write(bytes);
                fos.flush();
            } finally {
                fos.close();
            }
            toastFromAnyThread("Snapshot saved to Downloads/" + name);
            return jsonMsg(true, "Snapshot saved to Downloads/" + name + ".");
        } catch (Exception e) {
            return jsonMsg(false, "Snapshot could not be saved: " + String.valueOf(e.getMessage()));
        }
    }

    private void toastFromAnyThread(final String msg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show();
            }
        });
    }

    /* ------------------------------------------------------------------ */
    /* JavaScript bridge (live wallpaper + static wallpaper + snapshots)   */
    /* ------------------------------------------------------------------ */

    private static String jsonMsg(boolean ok, String msg) {
        String safe = msg == null ? "" : msg.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ");
        return "{\"ok\":" + ok + ",\"message\":\"" + safe + "\"}";
    }

    private final class AndroidBridge {

        @JavascriptInterface
        public String applyLiveWallpaper(final String configJson) {
            try {
                SharedPreferences prefs = getSharedPreferences(LiveWallpaperService.PREFS, MODE_PRIVATE);
                prefs.edit().putString(LiveWallpaperService.KEY_CONFIG, configJson == null ? "{}" : configJson).apply();
                LiveWallpaperService.refreshActive();
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent intent = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER);
                            intent.putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
                                    new ComponentName(MainActivity.this, LiveWallpaperService.class));
                            startActivity(intent);
                        } catch (Exception e) {
                            try {
                                startActivity(new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER));
                            } catch (Exception e2) {
                                Toast.makeText(MainActivity.this,
                                        "Live wallpaper picker is not available on this device.",
                                        Toast.LENGTH_LONG).show();
                            }
                        }
                    }
                });
                return jsonMsg(true, "Live wallpaper picker opened. Choose SPLIT Flip Clock and confirm.");
            } catch (Exception e) {
                return jsonMsg(false, "Could not open the live wallpaper picker.");
            }
        }

        @JavascriptInterface
        public String setStaticWallpaper(String base64Jpeg) {
            try {
                byte[] bytes = Base64.decode(base64Jpeg, Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) return jsonMsg(false, "The wallpaper image could not be decoded.");
                try {
                    WallpaperManager wm = WallpaperManager.getInstance(MainActivity.this);
                    wm.setBitmap(bmp, null, true, WallpaperManager.FLAG_SYSTEM);
                } finally {
                    bmp.recycle();
                }
                toastUi("Static wallpaper applied.");
                return jsonMsg(true, "Static wallpaper applied to your home screen.");
            } catch (Exception e) {
                return jsonMsg(false, "Static wallpaper failed: " + String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public String syncWidgetData(final String payloadJson) {
            try {
                WidgetSupport.saveData(MainActivity.this, payloadJson);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        WidgetSupport.refreshAll(MainActivity.this);
                    }
                });
                return jsonMsg(true, "Home screen widget data synced.");
            } catch (Exception e) {
                return jsonMsg(false, "Widget data could not be saved: " + String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public String isWidgetPinSupported() {
            boolean supported = false;
            if (Build.VERSION.SDK_INT >= 26) {
                try {
                    supported = AppWidgetManager.getInstance(MainActivity.this).isRequestPinAppWidgetSupported();
                } catch (Exception ignored) { }
            }
            return "{\"ok\":true,\"supported\":" + supported + ",\"message\":\""
                    + (supported ? "Widget pinning is available." : "This launcher does not support in-app widget pinning.") + "\"}";
        }

        @JavascriptInterface
        public String requestPinWidget(final String kind) {
            final boolean calendar = "calendar".equals(kind);
            final String label = calendar ? "Calendar" : "Clock";
            if (Build.VERSION.SDK_INT < 26) {
                return jsonMsg(false, "Long-press the home screen, open Widgets, choose SPLIT Flip Clock and drag the " + label + " widget out.");
            }
            try {
                AppWidgetManager mgr = AppWidgetManager.getInstance(MainActivity.this);
                if (!mgr.isRequestPinAppWidgetSupported()) {
                    return jsonMsg(false, "This launcher does not support in-app pinning. Long-press the home screen, open Widgets, choose SPLIT Flip Clock and drag the " + label + " widget out.");
                }
                ComponentName provider = new ComponentName(MainActivity.this,
                        calendar ? CalendarWidgetProvider.class : ClockWidgetProvider.class);
                WidgetSupport.refreshAll(MainActivity.this);
                boolean requested = mgr.requestPinAppWidget(provider, null, null);
                if (requested) {
                    return jsonMsg(true, label + " widget pin prompt opened. Confirm to place it on your home screen.");
                }
                return jsonMsg(false, "The launcher did not open a pin prompt. Long-press the home screen, open Widgets and add SPLIT " + label + " manually.");
            } catch (Exception e) {
                return jsonMsg(false, "Widget pin request failed: " + String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public String savePng(String base64Png, String filename) {
            String name = filename == null ? "split-wallpaper.png" : filename.replaceAll("[^A-Za-z0-9._-]", "_");
            if (name.length() == 0) name = "split-wallpaper.png";
            if (!name.toLowerCase().endsWith(".png")) name = name + ".png";
            try {
                final byte[] bytes = Base64.decode(base64Png, Base64.DEFAULT);
                if (Build.VERSION.SDK_INT < 29
                        && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                                != PackageManager.PERMISSION_GRANTED) {
                    pendingPngBytes = bytes;
                    pendingPngName = name;
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            requestPermissions(
                                    new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                                    REQ_STORAGE_PERMISSION);
                        }
                    });
                    return jsonMsg(true, "Allow storage access to save the snapshot to Downloads.");
                }
                return writePngFile(bytes, name);
            } catch (Exception e) {
                return jsonMsg(false, "Snapshot could not be saved: " + String.valueOf(e.getMessage()));
            }
        }

        private void toastUi(final String msg) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    /**
     * Android 11+ runs edge-to-edge: the system bars are transparent and the
     * root container pads itself by the status bar, cutout, navigation bar and
     * keyboard insets so the web content is never covered by system chrome.
     * Isolated in its own class because these APIs only exist on API 30+.
     */
    private static final class Api30 {
        static void install(final MainActivity activity, final FrameLayout root) {
            Window w = activity.getWindow();
            w.setDecorFitsSystemWindows(false);
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);

            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override
                public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                    if (activity.customView != null) {
                        v.setPadding(0, 0, 0, 0);
                    } else {
                        Insets i = insets.getInsets(
                                WindowInsets.Type.systemBars()
                                        | WindowInsets.Type.displayCutout()
                                        | WindowInsets.Type.ime());
                        v.setPadding(i.left, i.top, i.right, i.bottom);
                    }
                    return WindowInsets.CONSUMED;
                }
            });
        }

        static void setImmersive(MainActivity activity, boolean immersive) {
            Window w = activity.getWindow();
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                if (immersive) {
                    c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    c.setSystemBarsBehavior(
                            WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } else {
                    c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    c.setSystemBarsAppearance(0,
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                }
            }
            FrameLayout root = activity.root;
            if (root != null) {
                if (immersive) root.setPadding(0, 0, 0, 0);
                root.requestApplyInsets();
            }
        }
    }
}
