package com.split.flipclock;

import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;

import android.graphics.Typeface;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.service.wallpaper.WallpaperService;
import android.util.Base64;
import android.view.SurfaceHolder;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * SPLIT Flip Clock - native Android live wallpaper.
 *
 * Draws the flip-card / digital / analog clock wallpaper with gradient or
 * uploaded-image backgrounds, atmosphere effects and nine anchor positions.
 * Configuration is supplied by the web UI through MainActivity's
 * AndroidBridge and persisted in SharedPreferences.
 */
public class LiveWallpaperService extends WallpaperService {

    static final String PREFS = "split_live_wallpaper";
    static final String KEY_CONFIG = "config";

    private static volatile Engine activeEngine = null;

    static void refreshActive() {
        Engine e = activeEngine;
        if (e != null) e.postReload();
    }

    @Override
    public Engine onCreateEngine() {
        return new Engine();
    }

    /* ── Configuration ─────────────────────────────────────────── */
    private static final class Config {
        String style = "flip";
        String bgType = "scene";
        String bg = "aurora";
        String effect = "snow";
        float density = 60f;
        String pos = "center";
        float size = 100f;
        float plateOpacity = 0.18f;
        boolean showDate = true;
        boolean showSeconds = true;
        boolean showClock = true;
        boolean use24 = true;
        float posX = -1f;
        float posY = -1f;
        int accent = 0xFFE5A95C;
        int clockColor = 0xFFF5F2EA;
        String imageDataUrl = "";

        static Config fromJson(String raw) {
            Config c = new Config();
            if (raw == null || raw.length() == 0) return c;
            try {
                JSONObject o = new JSONObject(raw);
                String st = o.optString("style", "flip");
                if ("flip".equals(st) || "digital".equals(st) || "analog".equals(st)) c.style = st;
                c.bgType = o.optString("bgType", "scene");
                c.bg = o.optString("bg", "aurora");
                c.effect = o.optString("effect", "snow");
                c.density = clampf((float) o.optDouble("density", 60), 10f, 150f);
                c.pos = o.optString("pos", "center");
                c.size = clampf((float) o.optDouble("size", 100), 45f, 160f);
                c.plateOpacity = clampf((float) o.optDouble("plateOpacity", 0.18), 0f, 1f);
                c.showDate = o.optBoolean("showDate", true);
                c.showSeconds = o.optBoolean("showSeconds", true);
                c.showClock = o.optBoolean("showClock", true);
                c.use24 = o.optBoolean("use24", true);
                double px = o.optDouble("posX", Double.NaN);
                double py = o.optDouble("posY", Double.NaN);
                if (o.has("posX") && o.has("posY") && !o.isNull("posX") && !o.isNull("posY")
                        && !Double.isNaN(px) && !Double.isNaN(py)) {
                    c.posX = clampf((float) px, 0f, 1f);
                    c.posY = clampf((float) py, 0f, 1f);
                }
                c.accent = parseHex(o.optString("accent", "#e5a95c"), 0xFFE5A95C);
                c.clockColor = parseHex(o.optString("clockColor", "#f5f2ea"), 0xFFF5F2EA);
                c.imageDataUrl = o.optString("imageDataUrl", "");
                if ("image".equals(c.bgType) && (c.imageDataUrl == null || c.imageDataUrl.length() < 32)) {
                    c.bgType = "scene";
                }
            } catch (Exception e) {
                /* keep defaults */
            }
            return c;
        }
    }

    /* ── Engine ────────────────────────────────────────────────── */
    private final class Engine extends WallpaperService.Engine {
        private static final long FRAME_INTERVAL_MS = 33L;

        private HandlerThread thread;
        private Handler handler;
        private boolean visible = false;
        private Config cfg = new Config();
        private Bitmap bgBitmap = null;
        private float frameScale = 1f;
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final RectF rect = new RectF();
        private final Path path = new Path();
        private final Calendar cal = Calendar.getInstance();

        private long nextFrameAt = 0L;
        private long cacheGeneration = 1L;
        private Bitmap baseCache = null;
        private Canvas baseCanvas = null;
        private int baseCacheW = 0;
        private int baseCacheH = 0;
        private String baseCacheKey = "";
        private Bitmap clockCache = null;
        private Canvas clockCanvas = null;
        private int clockCacheW = 0;
        private int clockCacheH = 0;
        private long clockCacheSecond = -1L;
        private Shader vignetteShader = null;
        private int vignetteW = 0;
        private int vignetteH = 0;

        private final Runnable frame = new Runnable() {
            @Override
            public void run() {
                if (!visible || handler == null) return;
                drawFrame();
                long now = SystemClock.uptimeMillis();
                nextFrameAt = Math.max(nextFrameAt + FRAME_INTERVAL_MS, now);
                handler.postAtTime(this, nextFrameAt);
            }
        };

        @Override
        public void onCreate(SurfaceHolder surfaceHolder) {
            super.onCreate(surfaceHolder);
            thread = new HandlerThread("split-live-wallpaper");
            thread.start();
            handler = new Handler(thread.getLooper());
            loadConfig();
        }

        void postReload() {
            final Handler h = handler;
            if (h != null) {
                h.post(new Runnable() {
                    @Override
                    public void run() {
                        loadConfig();
                    }
                });
            }
        }

        private void loadConfig() {
            SharedPreferences prefs = LiveWallpaperService.this.getSharedPreferences(PREFS, MODE_PRIVATE);
            cfg = Config.fromJson(prefs.getString(KEY_CONFIG, ""));
            if (bgBitmap != null) {
                try { bgBitmap.recycle(); } catch (Exception ignored) { }
                bgBitmap = null;
            }
            if ("image".equals(cfg.bgType) && cfg.imageDataUrl.length() > 64) {
                try {
                    String b64 = cfg.imageDataUrl;
                    int comma = b64.indexOf(',');
                    if (comma >= 0) b64 = b64.substring(comma + 1);
                    byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                    bgBitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                } catch (Exception e) {
                    bgBitmap = null;
                }
            }
            invalidateCaches();
        }

        private void invalidateCaches() {
            cacheGeneration += 1L;
            baseCacheKey = "";
            clockCacheSecond = -1L;
            clockCacheW = 0;
            clockCacheH = 0;
            vignetteShader = null;
        }

        private void recycleCaches() {
            if (baseCache != null) {
                try { baseCache.recycle(); } catch (Exception ignored) { }
                baseCache = null;
            }
            baseCanvas = null;
            baseCacheKey = "";
            if (clockCache != null) {
                try { clockCache.recycle(); } catch (Exception ignored) { }
                clockCache = null;
            }
            clockCanvas = null;
            clockCacheSecond = -1L;
            clockCacheW = 0;
            clockCacheH = 0;
            vignetteShader = null;
        }

        @Override
        public void onSurfaceChanged(SurfaceHolder holder, int format, int width, int height) {
            super.onSurfaceChanged(holder, format, width, height);
            frameScale = clampf(Math.max(width, height) / 1920f, 0.55f, 2.4f);
            if (handler != null) {
                handler.post(new Runnable() {
                    @Override
                    public void run() {
                        invalidateCaches();
                        if (visible) drawFrame();
                    }
                });
            }
        }

        @Override
        public void onVisibilityChanged(boolean isVisible) {
            visible = isVisible;
            if (handler == null) return;
            handler.removeCallbacks(frame);
            if (isVisible) {
                activeEngine = this;
                nextFrameAt = SystemClock.uptimeMillis();
                handler.post(frame);
            } else if (activeEngine == this) {
                activeEngine = null;
            }
        }

        @Override
        public void onSurfaceDestroyed(SurfaceHolder holder) {
            visible = false;
            if (activeEngine == this) activeEngine = null;
            if (handler != null) handler.removeCallbacks(frame);
            super.onSurfaceDestroyed(holder);
        }

        @Override
        public void onDestroy() {
            visible = false;
            if (activeEngine == this) activeEngine = null;
            if (handler != null) handler.removeCallbacksAndMessages(null);
            if (thread != null) thread.quitSafely();
            recycleCaches();
            if (bgBitmap != null) {
                try { bgBitmap.recycle(); } catch (Exception ignored) { }
                bgBitmap = null;
            }
            super.onDestroy();
        }

        private void drawFrame() {
            SurfaceHolder holder = getSurfaceHolder();
            Canvas canvas = null;
            try {
                canvas = holder.lockCanvas();
                if (canvas != null) {
                    render(canvas, canvas.getWidth(), canvas.getHeight(), System.currentTimeMillis());
                }
            } catch (Exception e) {
                /* skip this frame */
            } finally {
                if (canvas != null) {
                    try {
                        holder.unlockCanvasAndPost(canvas);
                    } catch (Exception ignored) { }
                }
            }
        }

        /* ── Frame composer ───────────────────────────────────── */
        private void drawClockLayer(Canvas c, int w, int h, long nowMs) {
            if (!cfg.showClock) return;
            float[] a = anchor(cfg.pos, cfg.posX, cfg.posY);
            float cx = w * a[0];
            float cy = h * a[1];
            if ("digital".equals(cfg.style)) drawDigital(c, w, h, cx, cy, nowMs);
            else if ("analog".equals(cfg.style)) drawAnalog(c, w, h, cx, cy, nowMs);
            else drawFlip(c, w, h, cx, cy, nowMs);
        }

        private Shader vignette(int w, int h) {
            if (vignetteShader == null || vignetteW != w || vignetteH != h) {
                float vr = Math.max(w, h) * 0.78f;
                vignetteShader = new RadialGradient(w / 2f, h * 0.46f, vr,
                        new int[]{Color.TRANSPARENT, Color.argb(112, 0, 0, 0)},
                        new float[]{0.36f, 1f}, Shader.TileMode.CLAMP);
                vignetteW = w;
                vignetteH = h;
            }
            return vignetteShader;
        }

        private void render(Canvas c, int w, int h, long nowMs) {
            float t = (nowMs % 100000000L) / 1000f;
            drawBackground(c, w, h, t);
            drawEffects(c, w, h, t);
            if (cfg.showClock) {
                if (!"analog".equals(cfg.style)) {
                    /* Flip/digital clock changes once per second: keep a cached
                       layer and blit it on intermediate frames. */
                    long sec = nowMs / 1000L;
                    if (clockCache == null || clockCacheW != w || clockCacheH != h || clockCacheSecond != sec) {
                        if (clockCache == null || clockCacheW != w || clockCacheH != h) {
                            if (clockCache != null) {
                                try { clockCache.recycle(); } catch (Exception ignored) { }
                            }
                            clockCache = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                            clockCanvas = new Canvas(clockCache);
                            clockCacheW = w;
                            clockCacheH = h;
                        }
                        clockCache.eraseColor(Color.TRANSPARENT);
                        drawClockLayer(clockCanvas, w, h, nowMs);
                        clockCacheSecond = sec;
                    }
                    p.setShader(null);
                    p.setStyle(Paint.Style.FILL);
                    p.setAlpha(255);
                    c.drawBitmap(clockCache, 0, 0, p);
                } else {
                    drawClockLayer(c, w, h, nowMs);
                }
            }

            if ("lightning".equals(cfg.effect) || "thunderstorm".equals(cfg.effect)) {
                float flash = flashAt(t);
                if (flash > 0f) {
                    p.setShader(null);
                    p.setStyle(Paint.Style.FILL);
                    p.setColor(Color.argb((int) (flash * 0.28f * 255), 225, 238, 255));
                    c.drawRect(0, 0, w, h, p);
                }
            }

            p.setShader(vignette(w, h));
            p.setStyle(Paint.Style.FILL);
            p.setAlpha(255);
            c.drawRect(0, 0, w, h, p);
            p.setShader(null);
        }

        /* ── Background ───────────────────────────────────────── */
        private Bitmap ensureBaseCache(int w, int h) {
            String key = cacheGeneration + ":" + w + "x" + h + ":" + cfg.bgType + ":" + cfg.bg;
            if (baseCache != null && baseCacheW == w && baseCacheH == h && key.equals(baseCacheKey)) {
                return baseCache;
            }
            if (baseCache == null || baseCacheW != w || baseCacheH != h) {
                if (baseCache != null) {
                    try { baseCache.recycle(); } catch (Exception ignored) { }
                }
                baseCache = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                baseCanvas = new Canvas(baseCache);
                baseCacheW = w;
                baseCacheH = h;
            }
            baseCacheKey = key;
            baseCanvas.save();
            baseCanvas.clipRect(0, 0, w, h);
            p.setShader(null);
            p.setStyle(Paint.Style.FILL);
            p.setAlpha(255);
            if ("image".equals(cfg.bgType) && bgBitmap != null) {
                float iw = bgBitmap.getWidth();
                float ih = bgBitmap.getHeight();
                if (iw > 0 && ih > 0) {
                    float scale = Math.max(w / iw, h / ih) * 1.05f;
                    float dw = iw * scale;
                    float dh = ih * scale;
                    rect.set((w - dw) / 2f, (h - dh) / 2f, (w + dw) / 2f, (h + dh) / 2f);
                    baseCanvas.drawBitmap(bgBitmap, null, rect, p);
                    p.setShader(new LinearGradient(0, 0, 0, h,
                            new int[]{0x5704070E, 0x3304070E, 0x94020409},
                            new float[]{0f, 0.5f, 1f}, Shader.TileMode.CLAMP));
                    baseCanvas.drawRect(0, 0, w, h, p);
                    p.setShader(null);
                    baseCanvas.restore();
                    return baseCache;
                }
            }
            int[] cols = sceneColors(cfg.bg);
            p.setShader(new LinearGradient(0, 0, w * 0.35f, h,
                    new int[]{cols[0], cols[1], cols[2]},
                    new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
            baseCanvas.drawRect(0, 0, w, h, p);
            p.setShader(null);
            baseCanvas.restore();
            return baseCache;
        }

        private void drawBackground(Canvas c, int w, int h, float t) {
            Bitmap base = ensureBaseCache(w, h);
            p.setShader(null);
            p.setStyle(Paint.Style.FILL);
            p.setAlpha(255);
            c.drawBitmap(base, 0, 0, p);
            if ("image".equals(cfg.bgType) && bgBitmap != null && bgBitmap.getWidth() > 0 && bgBitmap.getHeight() > 0) {
                return;
            }
            int[] cols = sceneColors(cfg.bg);

            int glow = cols[3];
            int gr = Color.red(glow), gg = Color.green(glow), gb = Color.blue(glow);
            for (int i = 0; i < 3; i++) {
                float px = w * (0.25f + i * 0.28f) + (float) Math.sin(t * 0.08f + i * 2.1f) * w * 0.12f;
                float py = h * (0.32f + (i % 2) * 0.3f) + (float) Math.cos(t * 0.07f + i * 1.5f) * h * 0.14f;
                float rad = Math.max(1f, Math.max(w, h) * (0.34f + i * 0.07f));
                p.setShader(new RadialGradient(px, py, rad,
                        new int[]{
                                Color.argb((int) ((0.26f - i * 0.05f) * 255), gr, gg, gb),
                                Color.argb(15, gr, gg, gb),
                                Color.argb(0, gr, gg, gb)
                        }, new float[]{0f, 0.5f, 1f}, Shader.TileMode.CLAMP));
                c.drawRect(0, 0, w, h, p);
            }
            p.setShader(null);

            for (int i = 0; i < 42; i++) {
                float x = hash(i * 4.3f + 1f) * w;
                float y = hash(i * 9.7f + 2f) * h * 0.7f;
                float al = 0.05f + 0.1f * Math.abs((float) Math.sin(t * 0.4f + i));
                p.setColor(Color.argb((int) (al * 255), 255, 255, 255));
                float sz = Math.max(1.2f, 1.4f * frameScale);
                c.drawRect(x, y, x + sz, y + sz, p);
            }
        }

        /* ── Atmosphere effects ───────────────────────────────── */
        private void drawEffects(Canvas c, int w, int h, float t) {
            String kind = cfg.effect;
            if (kind == null || kind.length() == 0 || "none".equals(kind)) return;
            int base = Math.round(cfg.density * 1.25f);
            int count = clampInt(base, 12, 190);
            if ("snow".equals(kind) || "heavy-snow".equals(kind)) {
                drawSnow(c, w, h, t, count, "heavy-snow".equals(kind));
                return;
            }
            if ("rain".equals(kind) || "heavy-rain".equals(kind) || "thunderstorm".equals(kind)) {
                boolean heavy = "heavy-rain".equals(kind);
                boolean storm = "thunderstorm".equals(kind);
                drawRain(c, w, h, t, Math.round(count * (heavy ? 1.6f : 1f)), heavy || storm);
                if (storm || "lightning".equals(kind)) {
                    float flash = flashAt(t);
                    if (flash > 0f) drawBolt(c, w, h, t, flash);
                }
                return;
            }
            if ("lightning".equals(kind)) {
                float flash = flashAt(t);
                if (flash > 0f) drawBolt(c, w, h, t, flash);
                return;
            }
            if ("fog".equals(kind)) { drawFog(c, w, h, t); return; }
            if ("stars".equals(kind)) { drawStars(c, w, h, t, count); return; }
            if ("aurora".equals(kind)) { drawAurora(c, w, h, t); return; }
            if ("sakura".equals(kind)) { drawPetals(c, w, h, t, count, true); return; }
            if ("leaves".equals(kind)) { drawPetals(c, w, h, t, count, false); return; }
            if ("bubbles".equals(kind)) { drawBubbles(c, w, h, t, count); return; }
            if ("fireflies".equals(kind)) { drawOrbs(c, w, h, t, count, 0); return; }
            if ("dust".equals(kind)) { drawOrbs(c, w, h, t, count, 1); return; }
            if ("embers".equals(kind)) { drawOrbs(c, w, h, t, count, 2); return; }
        }

        private void drawSnow(Canvas c, int w, int h, float t, int count, boolean heavy) {
            int n = heavy ? Math.round(count * 1.7f) : count;
            float u = Math.max(0.7f, frameScale);
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            float spanY = h + 30f * u;
            float spanX = w + 20f * u;
            for (int i = 0; i < n; i++) {
                float r = ((heavy ? 1.4f : 1f) + hash(i * 9.3f) * (heavy ? 5.2f : 3.6f)) * u;
                float speed = ((heavy ? 55f : 22f) + hash(i * 4.1f) * (heavy ? 95f : 48f)) * u;
                float y = mod(hash(i * 6.7f + 3f) * spanY + t * speed, spanY) - 15f * u;
                float x = mod(hash(i * 2.3f + 7f) * w + (float) Math.sin(t * 0.5f + i * 1.7f) * 28f * u + t * 14f * u, spanX) - 10f * u;
                int al = (int) ((0.32f + hash(i * 12.9f) * 0.55f) * 255f);
                p.setColor(Color.argb(al, 255, 255, 255));
                c.drawCircle(x, y, Math.max(1.1f, r), p);
            }
        }

        private void drawRain(Canvas c, int w, int h, float t, int count, boolean heavy) {
            float u = Math.max(0.7f, frameScale);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setShader(null);
            float spanY = h + 80f * u;
            for (int i = 0; i < count; i++) {
                float speed = ((heavy ? 780f : 520f) + hash(i * 3.1f) * 520f) * u;
                float len = ((heavy ? 20f : 12f) + hash(i * 7.7f) * (heavy ? 26f : 16f)) * u;
                float x0 = hash(i * 11.3f + 2f) * (w + 160f * u) - 80f * u;
                float y = mod(hash(i * 5.9f + 1f) * h + t * speed, spanY) - 40f * u;
                float x = x0 - y * 0.16f;
                int al = (int) ((0.16f + hash(i * 13.1f) * 0.28f) * 255f);
                p.setStrokeWidth((heavy ? 1.5f : 1.1f) * u);
                p.setColor(Color.argb(al, 188, 218, 255));
                c.drawLine(x, y, x - len * 0.16f, y + len, p);
            }
            p.setStyle(Paint.Style.FILL);
        }

        private void drawBolt(Canvas c, int w, int h, float t, float flash) {
            int seg = (int) Math.floor(t / 7.2f);
            float u = Math.max(0.7f, frameScale);
            p.setShader(null);
            p.setStyle(Paint.Style.FILL);
            p.setColor(Color.argb((int) (flash * 0.26f * 255), 215, 232, 255));
            c.drawRect(0, 0, w, h, p);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setStrokeJoin(Paint.Join.ROUND);
            p.setStrokeWidth(Math.max(1.6f, 4f * u));
            p.setColor(Color.argb((int) ((0.55f + flash * 0.45f) * 255), 245, 250, 255));
            float bx = w * (0.2f + hash(seg * 3.7f + 1f) * 0.6f);
            float by = 0f;
            path.reset();
            path.moveTo(bx, by);
            for (int s = 0; s < 9; s++) {
                bx += (hash(seg * 9.1f + s * 4.3f) - 0.5f) * w * 0.08f;
                by += h * 0.075f;
                path.lineTo(bx, by);
            }
            c.drawPath(path, p);
            p.setStyle(Paint.Style.FILL);
        }

        private void drawFog(Canvas c, int w, int h, float t) {
            p.setStyle(Paint.Style.FILL);
            for (int k = 0; k < 6; k++) {
                float y = h * (0.2f + k * 0.12f) + (float) Math.sin(t * 0.16f + k) * h * 0.025f;
                int a = (int) (0.085f * 255);
                p.setShader(new LinearGradient(0, y - h * 0.1f, 0, y + h * 0.1f,
                        new int[]{Color.argb(0, 226, 234, 246), Color.argb(a, 226, 234, 246), Color.argb(0, 226, 234, 246)},
                        new float[]{0f, 0.5f, 1f}, Shader.TileMode.CLAMP));
                float dx = (float) Math.sin(t * 0.075f + k * 1.7f) * w * 0.06f;
                c.save();
                c.translate(dx, 0f);
                c.drawRect(-w * 0.1f, y - h * 0.1f, w * 1.1f, y + h * 0.1f, p);
                c.restore();
            }
            p.setShader(null);
        }

        private void drawStars(Canvas c, int w, int h, float t, int count) {
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            float u = Math.max(0.7f, frameScale);
            int n = Math.round(count * 1.6f);
            for (int i = 0; i < n; i++) {
                float x = hash(i * 3.7f) * w;
                float y = hash(i * 8.3f) * h * 0.78f;
                float tw = 0.45f + 0.55f * (float) Math.sin(t * (0.8f + hash(i) * 1.6f) + i * 2.1f);
                float r = (0.55f + hash(i * 5.1f) * 1.4f) * u;
                int al = (int) ((0.18f + Math.abs(tw) * 0.62f) * 255f);
                p.setColor(Color.argb(al, 235, 242, 255));
                c.drawCircle(x, y, Math.max(0.9f, r), p);
            }
            float sh = mod(t, 11f);
            if (sh < 0.9f) {
                float pr = sh / 0.9f;
                float sx = w * 0.2f + pr * w * 0.5f;
                float sy = h * 0.12f + pr * h * 0.22f;
                p.setStyle(Paint.Style.STROKE);
                p.setStrokeWidth(Math.max(1.2f, 1.8f * frameScale));
                p.setColor(Color.argb((int) ((1f - pr) * 210), 255, 255, 255));
                c.drawLine(sx, sy, sx - w * 0.09f, sy - h * 0.04f, p);
                p.setStyle(Paint.Style.FILL);
            }
        }

        private void drawAurora(Canvas c, int w, int h, float t) {
            int[] cols = new int[]{0xFF5CF2C4, 0xFF6A8DFF, 0xFFC084FC, 0xFF50DCFF};
            p.setStyle(Paint.Style.FILL);
            int steps = 40;
            for (int k = 0; k < 4; k++) {
                float topY = h * (0.08f + k * 0.055f);
                int col = cols[k];
                p.setShader(new LinearGradient(0, topY, 0, h * 0.62f,
                        new int[]{Color.argb(0, Color.red(col), Color.green(col), Color.blue(col)),
                                Color.argb(38, Color.red(col), Color.green(col), Color.blue(col)),
                                Color.argb(0, Color.red(col), Color.green(col), Color.blue(col))},
                        new float[]{0f, 0.35f, 1f}, Shader.TileMode.CLAMP));
                path.reset();
                path.moveTo(0f, topY);
                for (int s = 0; s <= steps; s++) {
                    float uu = (float) s / steps;
                    float x = w * uu;
                    float yy = topY + (float) Math.sin(uu * 7f + t * 0.22f + k * 1.8f) * h * 0.055f
                            + (float) Math.sin(uu * 13f - t * 0.16f + k) * h * 0.025f;
                    path.lineTo(x, yy);
                }
                for (int s = steps; s >= 0; s--) {
                    float uu = (float) s / steps;
                    float x = w * uu;
                    float yy = h * (0.36f + k * 0.04f)
                            + (float) Math.sin(uu * 5.2f - t * 0.19f + k * 2.2f) * h * 0.07f;
                    path.lineTo(x, yy);
                }
                path.close();
                c.drawPath(path, p);
            }
            p.setShader(null);
        }

        private void drawPetals(Canvas c, int w, int h, float t, int count, boolean sakura) {
            float u = Math.max(0.7f, frameScale);
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            int n = Math.min(count, 150);
            for (int i = 0; i < n; i++) {
                float speed = (26f + hash(i * 4.2f) * 42f) * u;
                float y = mod(hash(i * 7.1f) * (h + 40f * u) + t * speed, h + 40f * u) - 20f * u;
                float x = mod(hash(i * 2.7f) * w + t * 22f * u + (float) Math.sin(t * 0.6f + i * 1.3f) * 42f * u, w + 40f * u) - 20f * u;
                float rot = (float) Math.toDegrees(t * (0.8f + hash(i * 3.1f) * 1.4f) + i);
                float size = ((sakura ? 3.2f : 4.2f) + hash(i * 5.5f) * (sakura ? 3.4f : 3.8f)) * u * 1.6f;
                if (sakura) {
                    p.setColor(Color.argb((int) ((0.4f + hash(i * 9.2f) * 0.45f) * 255),
                            255, Math.round(170 + hash(i) * 45), 206));
                } else {
                    p.setColor(Color.argb((int) ((0.45f + hash(i * 9.2f) * 0.4f) * 255),
                            Math.round(200 + hash(i) * 45), Math.round(105 + hash(i * 2f) * 55), 44));
                }
                c.save();
                c.translate(x, y);
                c.rotate(rot);
                rect.set(-size, -size * (sakura ? 0.62f : 0.45f), size, size * (sakura ? 0.62f : 0.45f));
                c.drawOval(rect, p);
                c.restore();
            }
        }

        private void drawBubbles(Canvas c, int w, int h, float t, int count) {
            float u = Math.max(0.7f, frameScale);
            p.setStyle(Paint.Style.STROKE);
            p.setShader(null);
            for (int i = 0; i < count; i++) {
                float speed = (18f + hash(i * 5.8f) * 50f) * u;
                float y = h - mod(hash(i * 3.9f) * h + t * speed, h + 60f * u) + 20f * u;
                float x = hash(i * 8.4f) * w + (float) Math.sin(t * 0.7f + i * 1.4f) * 26f * u;
                float r = (3f + hash(i * 4.9f) * 11f) * u;
                p.setStrokeWidth(Math.max(1f, 1.2f * u));
                p.setColor(Color.argb((int) ((0.15f + hash(i * 2.2f) * 0.28f) * 255), 190, 228, 255));
                c.drawCircle(x, y, r, p);
                p.setStyle(Paint.Style.FILL);
                p.setColor(Color.argb(46, 255, 255, 255));
                c.drawCircle(x - r * 0.32f, y - r * 0.32f, Math.max(0.8f, r * 0.2f), p);
                p.setStyle(Paint.Style.STROKE);
            }
            p.setStyle(Paint.Style.FILL);
        }

        private void drawOrbs(Canvas c, int w, int h, float t, int count, int mode) {
            float u = Math.max(0.7f, frameScale);
            boolean isFire = mode == 0;
            boolean isEmber = mode == 2;
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            for (int i = 0; i < count; i++) {
                float x, y, r;
                int cr, cg, cb;
                if (isEmber) {
                    float speed = (28f + hash(i * 3.3f) * 70f) * u;
                    x = hash(i * 2.9f) * w + (float) Math.sin(t * 0.8f + i) * w * 0.03f;
                    y = h - mod(hash(i * 6.1f) * h + t * speed, h + 30f * u);
                    r = (1f + hash(i * 8.8f) * 2.4f) * u;
                    cr = 255;
                    cg = Math.round(130 + hash(i * 4.7f) * 90);
                    cb = 60;
                } else if (isFire) {
                    x = hash(i * 2.1f) * w + (float) Math.sin(t * 0.42f + i * 1.9f) * w * 0.09f;
                    y = h * (0.25f + hash(i * 6.4f) * 0.65f) + (float) Math.cos(t * 0.37f + i * 1.2f) * h * 0.07f;
                    r = (1.2f + hash(i * 5.3f) * 2.1f) * u;
                    cr = 198;
                    cg = 255;
                    cb = 126;
                } else {
                    x = mod(hash(i * 2.6f) * w + t * (4f + hash(i) * 8f) * u, w + 20f * u) - 10f * u;
                    y = hash(i * 7.2f) * h + (float) Math.sin(t * 0.3f + i) * 20f * u;
                    r = (0.75f + hash(i * 4.4f) * 1.6f) * u;
                    cr = 255;
                    cg = 220;
                    cb = 160;
                }
                float pulse = 0.45f + 0.55f * (0.5f + 0.5f * (float) Math.sin(t * (isFire ? 1.8f : 1.1f) + i * 2.7f));
                if (isFire || isEmber) {
                    p.setColor(Color.argb((int) (pulse * 0.22f * 255), cr, cg, cb));
                    c.drawCircle(x, y, r * 3.2f, p);
                }
                p.setColor(Color.argb((int) (pulse * (isFire ? 0.85f : 0.55f) * 255), cr, cg, cb));
                c.drawCircle(x, y, Math.max(1f, r), p);
            }
        }

        /* ── Clock rendering ──────────────────────────────────── */
        private void drawPlate(Canvas c, float x, float y, float w, float h, float radius) {
            if (cfg.plateOpacity <= 0.005f) return;
            float a = clampf(0.14f + cfg.plateOpacity * 0.62f, 0f, 0.82f);
            rect.set(x, y, x + w, y + h);
            p.setStyle(Paint.Style.FILL);
            p.setShader(new LinearGradient(x, y, x + w * 0.4f, y + h,
                    new int[]{
                            Color.argb((int) (a * 0.16f * 255), 255, 255, 255),
                            Color.argb((int) (a * 0.86f * 255), 12, 15, 24),
                            Color.argb((int) (a * 255), 6, 8, 14)
                    }, new float[]{0f, 0.4f, 1f}, Shader.TileMode.CLAMP));
            c.drawRoundRect(rect, radius, radius, p);
            p.setShader(null);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(Math.max(1f, Math.min(w, h) * 0.004f));
            p.setColor(Color.argb((int) ((0.08f + cfg.plateOpacity * 0.22f) * 255), 255, 255, 255));
            c.drawRoundRect(rect, radius, radius, p);
            p.setStyle(Paint.Style.FILL);
        }

        private void drawDateText(Canvas c, int w, float cx, float baseline, float maxW, int color, String pattern) {
            if (!cfg.showDate) return;
            String dateStr;
            try {
                dateStr = new SimpleDateFormat(pattern, Locale.getDefault()).format(new Date());
            } catch (Exception e) {
                return;
            }
            float fs = clampf(w * 0.023f, 12f, 34f);
            p.setShader(null);
            p.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            p.setTextAlign(Paint.Align.CENTER);
            p.setTextSize(fs);
            while (fs > 9f && p.measureText(dateStr) > maxW * 0.92f) {
                fs -= 1f;
                p.setTextSize(fs);
            }
            p.setStyle(Paint.Style.FILL);
            p.setColor(withAlpha(color, 0.86f));
            c.drawText(dateStr, cx, baseline, p);
        }

        private void drawFlipCard(Canvas c, float x, float y, float w, float h, String ch, int digitColor) {
            float rad = Math.max(4f, h * 0.11f);
            rect.set(x, y, x + w, y + h);
            p.setStyle(Paint.Style.FILL);
            p.setShader(new LinearGradient(x, y, x, y + h,
                    new int[]{0xFF343846, 0xFF1E212A, 0xFF0F1117, 0xFF181B23},
                    new float[]{0f, 0.49f, 0.5f, 1f}, Shader.TileMode.CLAMP));
            c.drawRoundRect(rect, rad, rad, p);
            p.setShader(new LinearGradient(x, y, x + w * 0.7f, y + h * 0.55f,
                    new int[]{Color.argb(30, 255, 255, 255), Color.argb(5, 255, 255, 255), Color.argb(30, 0, 0, 0)},
                    new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP));
            c.drawRoundRect(rect, rad, rad, p);
            p.setShader(null);
            float fs = h * 0.76f;
            p.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            p.setTextAlign(Paint.Align.CENTER);
            p.setTextSize(fs);
            p.setColor(digitColor);
            Paint.FontMetrics fm = p.getFontMetrics();
            float baseY = y + h / 2f - (fm.ascent + fm.descent) / 2f + fs * 0.045f;
            c.drawText(ch, x + w / 2f, baseY, p);
            float splitH = Math.max(0.7f, h * 0.012f);
            p.setColor(Color.argb(178, 0, 0, 0));
            c.drawRect(x, y + h / 2f - splitH, x + w, y + h / 2f + splitH, p);
            p.setColor(Color.argb(30, 255, 255, 255));
            float hiTop = y + h / 2f + Math.max(1f, h * 0.018f);
            c.drawRect(x, hiTop, x + w, hiTop + Math.max(0.8f, h * 0.008f), p);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(Math.max(1f, h * 0.012f));
            p.setColor(Color.argb(30, 255, 255, 255));
            c.drawRoundRect(rect, rad, rad, p);
            p.setStyle(Paint.Style.FILL);
            float pinR = Math.max(1.2f, h * 0.022f);
            p.setColor(cfg.accent);
            c.drawCircle(x + w * 0.12f, y + h / 2f, pinR, p);
            c.drawCircle(x + w * 0.88f, y + h / 2f, pinR, p);
        }

        private void drawFlip(Canvas c, int w, int h, float cx, float cy, long nowMs) {
            cal.setTimeInMillis(nowMs);
            int h24 = cal.get(Calendar.HOUR_OF_DAY);
            int mm = cal.get(Calendar.MINUTE);
            int ss = cal.get(Calendar.SECOND);
            int hh = cfg.use24 ? h24 : (h24 % 12 == 0 ? 12 : (h24 % 12));
            String hhS = two(hh);
            String mmS = two(mm);
            String ssS = two(ss);
            float sizeF = clampf(cfg.size, 45f, 160f) / 100f;
            float fscale = Math.max(0.6f, frameScale);
            int digitCount = cfg.showSeconds ? 6 : 4;
            int colons = cfg.showSeconds ? 2 : 1;
            float lo = 26f * fscale;
            float hi = Math.max(lo, h * 0.58f);
            float digitH = clampf(Math.min(h * 0.24f, w * 0.155f) * sizeF, lo, hi);
            float cardW = digitH * 0.72f;
            float colonW = digitH * 0.34f;
            float gap = digitH * 0.055f;
            float totalW = digitCount * cardW + gap * (digitCount - 1) + colons * colonW;
            float maxW = Math.max(80f * fscale, w * 0.88f);
            if (totalW > maxW) {
                digitH *= maxW / totalW;
                cardW = digitH * 0.72f;
                colonW = digitH * 0.34f;
                gap = digitH * 0.055f;
                totalW = digitCount * cardW + gap * (digitCount - 1) + colons * colonW;
            }
            float secH = cfg.showSeconds ? digitH * 0.78f : digitH;
            float startX = cx - totalW / 2f;
            float topY = cy - digitH / 2f;
            float padX = Math.max(14f, totalW * 0.055f);
            float padY = Math.max(12f, digitH * 0.16f);
            float dateBlock = cfg.showDate ? Math.max(22f * fscale, digitH * 0.34f) : 0f;
            float plateH = digitH + padY * 2f + dateBlock;
            drawPlate(c, startX - padX, topY - padY, totalW + padX * 2f, plateH, Math.max(14f, digitH * 0.24f));

            String[] glyphs;
            if (cfg.showSeconds) {
                glyphs = new String[]{hhS.substring(0, 1), hhS.substring(1), mmS.substring(0, 1), mmS.substring(1), ssS.substring(0, 1), ssS.substring(1)};
            } else {
                glyphs = new String[]{hhS.substring(0, 1), hhS.substring(1), mmS.substring(0, 1), mmS.substring(1)};
            }
            float x = startX;
            for (int gi = 0; gi < glyphs.length; gi++) {
                if (gi == 2 || gi == 4) {
                    boolean secColon = gi == 4;
                    float ch = secColon ? secH : digitH;
                    float cardTop = topY + (secColon ? digitH - secH : 0f);
                    float ccx = x + colonW / 2f;
                    float ccy = cardTop + ch / 2f;
                    float rr = Math.max(2f, ch * 0.055f);
                    p.setStyle(Paint.Style.FILL);
                    p.setShader(null);
                    p.setColor(withAlpha(cfg.accent, 0.95f));
                    c.drawCircle(ccx, ccy - ch * 0.17f, rr, p);
                    c.drawCircle(ccx, ccy + ch * 0.17f, rr, p);
                    x += colonW;
                }
                boolean sec = gi >= 4;
                float cw = cardW * (sec ? 0.84f : 1f);
                float ch = sec ? secH : digitH;
                float cardTop = topY + (sec ? digitH - secH : 0f);
                float cxCard = x + (cardW - cw) / 2f;
                drawFlipCard(c, cxCard, cardTop, cw, ch, glyphs[gi], sec ? withAlpha(cfg.clockColor, 0.82f) : cfg.clockColor);
                x += cardW + gap;
            }
            if (!cfg.use24) {
                p.setShader(null);
                p.setStyle(Paint.Style.FILL);
                p.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
                p.setTextAlign(Paint.Align.LEFT);
                p.setTextSize(Math.max(10f, digitH * 0.17f));
                p.setColor(withAlpha(cfg.accent, 0.95f));
                c.drawText(h24 >= 12 ? "PM" : "AM", startX + totalW + 7f, topY + digitH * 0.22f, p);
            }
            if (cfg.showDate) {
                drawDateText(c, w, cx, topY + digitH + padY + dateBlock * 0.68f, totalW, cfg.clockColor, "EEEE, MMMM d");
            }
        }

        private void drawDigital(Canvas c, int w, int h, float cx, float cy, long nowMs) {
            cal.setTimeInMillis(nowMs);
            int h24 = cal.get(Calendar.HOUR_OF_DAY);
            int mm = cal.get(Calendar.MINUTE);
            int ss = cal.get(Calendar.SECOND);
            int hh = cfg.use24 ? h24 : (h24 % 12 == 0 ? 12 : (h24 % 12));
            String main = two(hh) + ":" + two(mm);
            String sec = cfg.showSeconds ? ":" + two(ss) : "";
            float sizeF = clampf(cfg.size, 45f, 160f) / 100f;
            float fscale = Math.max(0.6f, frameScale);
            float minFs = 18f * fscale;
            float fs = clampf(Math.min(h * 0.27f, w * 0.2f) * sizeF, minFs, Math.max(minFs, h * 0.6f));
            p.setShader(null);
            p.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            float mainW = 0f;
            float secW = 0f;
            float sfs = fs * 0.56f;
            for (int guard = 0; guard < 8; guard++) {
                p.setTextSize(fs);
                mainW = p.measureText(main);
                sfs = fs * 0.56f;
                p.setTextSize(sfs);
                secW = sec.length() > 0 ? p.measureText(sec) : 0f;
                float total = mainW + secW + (sec.length() > 0 ? fs * 0.06f : 0f);
                if (total <= w * 0.86f || fs <= minFs) break;
                fs = Math.max(minFs, fs * (w * 0.86f) / total);
            }
            p.setTextSize(fs);
            mainW = p.measureText(main);
            sfs = fs * 0.56f;
            p.setTextSize(sfs);
            secW = sec.length() > 0 ? p.measureText(sec) : 0f;
            float totalW = mainW + secW + (sec.length() > 0 ? fs * 0.06f : 0f);
            float platePadX = Math.max(16f, totalW * 0.06f);
            float dateBlock = cfg.showDate ? fs * 0.42f : 0f;
            float plateTop = cy - fs * 0.66f;
            float plateH = fs * 1.24f + dateBlock;
            drawPlate(c, cx - totalW / 2f - platePadX, plateTop, totalW + platePadX * 2f, plateH, Math.max(14f, fs * 0.28f));

            float startX = cx - totalW / 2f;
            p.setStyle(Paint.Style.FILL);
            p.setTextAlign(Paint.Align.LEFT);
            p.setTextSize(fs);
            Paint.FontMetrics fm = p.getFontMetrics();
            float baseY = cy - (fm.ascent + fm.descent) / 2f + fs * 0.02f;
            float off = Math.max(2f, fs * 0.03f);
            p.setColor(withAlpha(cfg.accent, 0.35f));
            c.drawText(main, startX + off, baseY + off, p);
            p.setColor(cfg.clockColor);
            c.drawText(main, startX, baseY, p);
            if (sec.length() > 0) {
                p.setTextSize(sfs);
                Paint.FontMetrics sfm = p.getFontMetrics();
                float sBaseY = cy - (sfm.ascent + sfm.descent) / 2f + sfs * 0.28f;
                float sx = startX + mainW + fs * 0.06f;
                p.setColor(withAlpha(cfg.accent, 0.35f));
                c.drawText(sec, sx + off * 0.7f, sBaseY + off * 0.7f, p);
                p.setColor(cfg.accent);
                c.drawText(sec, sx, sBaseY, p);
            }
            if (!cfg.use24) {
                p.setTextSize(Math.max(10f, fs * 0.17f));
                p.setColor(withAlpha(cfg.accent, 0.95f));
                p.setTextAlign(Paint.Align.LEFT);
                c.drawText(h24 >= 12 ? "PM" : "AM", startX + totalW + 6f, plateTop + fs * 0.3f, p);
            }
            if (cfg.showDate) {
                drawDateText(c, w, cx, cy + fs * 0.5f + dateBlock * 0.68f, totalW, cfg.clockColor, "EEEE, MMMM d, yyyy");
            }
        }

        private void drawHand(Canvas c, float cx, float cy, float angleDeg, float len, float width, int color, float tail, float offX, float offY) {
            double a = Math.toRadians(angleDeg - 90);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeCap(Paint.Cap.ROUND);
            p.setColor(color);
            p.setStrokeWidth(width);
            float px = cx + offX;
            float py = cy + offY;
            c.drawLine(px - (float) Math.cos(a) * tail, py - (float) Math.sin(a) * tail,
                    px + (float) Math.cos(a) * len, py + (float) Math.sin(a) * len, p);
        }

        private void drawAnalog(Canvas c, int w, int h, float cx, float cy, long nowMs) {
            Calendar cal = Calendar.getInstance();
            cal.setTimeInMillis(nowMs);
            float sizeF = clampf(cfg.size, 45f, 160f) / 100f;
            float fscale = Math.max(0.6f, frameScale);
            float minR = 42f * fscale;
            float R = clampf(Math.min(w, h) * 0.235f * sizeF, minR, Math.max(minR, Math.min(w, h) * 0.42f));
            float dateBlock = cfg.showDate ? R * 0.44f : 0f;
            float pad = Math.max(10f, R * 0.16f);
            drawPlate(c, cx - R - pad, cy - R - pad, R * 2f + pad * 2f, R * 2f + pad * 2f + dateBlock, R + pad * 0.85f);

            p.setShader(new LinearGradient(cx - R, cy - R, cx + R, cy + R,
                    new int[]{Color.argb(110, 255, 255, 255), Color.argb(20, 255, 255, 255), Color.argb(115, 0, 0, 0)},
                    new float[]{0f, 0.5f, 1f}, Shader.TileMode.CLAMP));
            p.setStyle(Paint.Style.FILL);
            c.drawCircle(cx, cy, R, p);
            p.setShader(null);
            float Ri = R * 0.93f;
            p.setShader(new RadialGradient(cx - Ri * 0.3f, cy - Ri * 0.35f, Math.max(1f, Ri * 0.1f),
                    new int[]{Color.argb(184, 44, 49, 62), Color.argb(194, 9, 11, 17)},
                    new float[]{0f, 1f}, Shader.TileMode.CLAMP));
            c.drawCircle(cx, cy, Ri, p);
            p.setShader(null);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(1f);
            p.setColor(Color.argb(30, 255, 255, 255));
            c.drawCircle(cx, cy, Ri - 0.5f, p);

            p.setStrokeCap(Paint.Cap.ROUND);
            for (int i = 0; i < 60; i++) {
                boolean major = (i % 5 == 0);
                double a = Math.toRadians(i * 6 - 90);
                float r1 = Ri - (major ? Math.max(12f, Ri * 0.14f) : Math.max(5f, Ri * 0.065f));
                float r2 = Ri - Math.max(4f, Ri * 0.04f);
                p.setColor(Color.argb(major ? 217 : 71, Color.red(cfg.clockColor), Color.green(cfg.clockColor), Color.blue(cfg.clockColor)));
                p.setStrokeWidth(major ? Math.max(1.8f, R * 0.028f) : Math.max(0.9f, R * 0.011f));
                c.drawLine(cx + (float) Math.cos(a) * r1, cy + (float) Math.sin(a) * r1,
                        cx + (float) Math.cos(a) * r2, cy + (float) Math.sin(a) * r2, p);
            }
            if (R > 54f * fscale) {
                p.setStyle(Paint.Style.FILL);
                p.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
                p.setTextAlign(Paint.Align.CENTER);
                p.setTextSize(R * 0.17f);
                p.setColor(withAlpha(cfg.clockColor, 0.82f));
                int[] nums = new int[]{12, 3, 6, 9};
                for (int ni = 0; ni < nums.length; ni++) {
                    int n = nums[ni];
                    double a = Math.toRadians(n * 30 - 90);
                    float rr2 = Ri * 0.74f;
                    float tx = cx + (float) Math.cos(a) * rr2;
                    float ty = cy + (float) Math.sin(a) * rr2;
                    Paint.FontMetrics nfm = p.getFontMetrics();
                    c.drawText(String.valueOf(n), tx, ty - (nfm.ascent + nfm.descent) / 2f + 1f, p);
                }
            }

            int secI = cal.get(Calendar.SECOND);
            int msI = cal.get(Calendar.MILLISECOND);
            float sec = secI + msI / 1000f;
            float min = cal.get(Calendar.MINUTE) + sec / 60f;
            float hr = (cal.get(Calendar.HOUR_OF_DAY) % 12) + min / 60f;
            float shOff = Math.max(1.5f, 2f * fscale);
            drawHand(c, cx, cy, hr * 30f, Ri * 0.5f, Math.max(4f, R * 0.065f), Color.argb(90, 0, 0, 0), Ri * 0.08f, shOff, shOff);
            drawHand(c, cx, cy, min * 6f, Ri * 0.73f, Math.max(2.6f, R * 0.042f), Color.argb(90, 0, 0, 0), Ri * 0.1f, shOff, shOff);
            drawHand(c, cx, cy, hr * 30f, Ri * 0.5f, Math.max(4f, R * 0.065f), cfg.clockColor, Ri * 0.08f, 0f, 0f);
            drawHand(c, cx, cy, min * 6f, Ri * 0.73f, Math.max(2.6f, R * 0.042f), cfg.clockColor, Ri * 0.1f, 0f, 0f);
            if (cfg.showSeconds) {
                drawHand(c, cx, cy, sec * 6f, Ri * 0.79f, Math.max(1.3f, R * 0.017f), cfg.accent, Ri * 0.18f, 0f, 0f);
            }
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            p.setColor(cfg.accent);
            c.drawCircle(cx, cy, Math.max(3f, R * 0.05f), p);
            p.setColor(Color.argb(217, 255, 255, 255));
            c.drawCircle(cx, cy, Math.max(1.1f, R * 0.018f), p);
            if (cfg.showDate) {
                drawDateText(c, w, cx, cy + R + pad + dateBlock * 0.68f, R * 2.4f, cfg.clockColor, "EEE, MMM d");
            }
        }
    }

    /* ── Static helpers ───────────────────────────────────────── */
    private static float[] anchor(String pos, float posX, float posY) {
        if ("custom".equals(pos) && posX >= 0f && posY >= 0f) {
            return new float[]{clampf(posX, 0f, 1f), clampf(posY, 0f, 1f)};
        }
        float fx = 0.5f;
        float fy = 0.5f;
        if ("top-left".equals(pos)) { fx = 0.27f; fy = 0.24f; }
        else if ("top".equals(pos)) { fx = 0.5f; fy = 0.24f; }
        else if ("top-right".equals(pos)) { fx = 0.73f; fy = 0.24f; }
        else if ("left".equals(pos)) { fx = 0.27f; fy = 0.5f; }
        else if ("right".equals(pos)) { fx = 0.73f; fy = 0.5f; }
        else if ("bottom-left".equals(pos)) { fx = 0.27f; fy = 0.73f; }
        else if ("bottom".equals(pos)) { fx = 0.5f; fy = 0.73f; }
        else if ("bottom-right".equals(pos)) { fx = 0.73f; fy = 0.73f; }
        return new float[]{fx, fy};
    }

    private static int[] sceneColors(String id) {
        if ("midnight".equals(id)) return new int[]{0xFF04060E, 0xFF0C1730, 0xFF1C2A54, 0xFF4F7CFF};
        if ("ember".equals(id)) return new int[]{0xFF140605, 0xFF34120E, 0xFF632714, 0xFFFF8A4C};
        if ("ocean".equals(id)) return new int[]{0xFF020E1B, 0xFF07233E, 0xFF104468, 0xFF4BB8FF};
        if ("forest".equals(id)) return new int[]{0xFF050F0A, 0xFF0D2216, 0xFF1C3928, 0xFF6FD08C};
        if ("dusk".equals(id)) return new int[]{0xFF170A20, 0xFF371642, 0xFF742C50, 0xFFE07CFF};
        if ("mono".equals(id)) return new int[]{0xFF07080A, 0xFF191B20, 0xFF31353D, 0xFFAAB4C8};
        return new int[]{0xFF031013, 0xFF0B2B32, 0xFF1C1A45, 0xFF4FE0C0};
    }

    private static float flashAt(float t) {
        float local = mod(t, 7.2f);
        if (local > 1.05f) return 0f;
        if (local < 0.12f) return 1f;
        if (local < 0.22f) return 0.12f;
        if (local < 0.42f) return 0.82f;
        if (local < 0.55f) return 0.08f;
        if (local < 0.82f) return 0.48f * (1f - (local - 0.55f) / 0.27f);
        return 0f;
    }

    private static float hash(float i) {
        double x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
        return (float) (x - Math.floor(x));
    }

    private static float mod(float v, float m) {
        return ((v % m) + m) % m;
    }

    private static float clampf(float v, float lo, float hi) {
        if (hi < lo) hi = lo;
        if (v < lo) return lo;
        if (v > hi) return hi;
        return v;
    }

    private static int clampInt(int v, int lo, int hi) {
        if (v < lo) return lo;
        if (v > hi) return hi;
        return v;
    }

    private static int withAlpha(int color, float alpha) {
        int a = (int) (clampf(alpha, 0f, 1f) * 255f);
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color));
    }

    private static int parseHex(String s, int fallback) {
        if (s == null) return fallback;
        try {
            return Color.parseColor(s.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String two(int v) {
        return v < 10 ? "0" + v : String.valueOf(v);
    }
}
