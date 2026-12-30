package com.split.flipclock;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;

/**
 * Shared data + RemoteViews builder for the native Android home screen
 * widgets. Data is pushed from the web UI through AndroidBridge.syncWidgetData
 * and stored in SharedPreferences so widgets can repaint on their own.
 */
final class WidgetSupport {

    static final String PREFS = "split_widgets";
    static final String KEY_DATA = "data";
    static final String EXTRA_VIEW = "split_view";

    private static final int REQ_CLICK_CLOCK = 7301;
    private static final int REQ_CLICK_CALENDAR = 7302;

    private WidgetSupport() { }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void saveData(Context c, String raw) {
        prefs(c).edit().putString(KEY_DATA, raw == null || raw.trim().isEmpty() ? "{}" : raw).apply();
    }

    static JSONObject loadData(Context c) {
        String raw = prefs(c).getString(KEY_DATA, "");
        if (raw == null || raw.trim().isEmpty()) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static void refreshAll(Context c) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(c);
        try {
            ComponentName clockComp = new ComponentName(c, ClockWidgetProvider.class);
            int[] ids = mgr.getAppWidgetIds(clockComp);
            for (int id : ids) {
                try {
                    mgr.updateAppWidget(id, buildClockViews(c));
                } catch (Exception ignored) { }
            }
            ComponentName calComp = new ComponentName(c, CalendarWidgetProvider.class);
            int[] calIds = mgr.getAppWidgetIds(calComp);
            for (int id : calIds) {
                try {
                    mgr.updateAppWidget(id, buildCalendarViews(c));
                } catch (Exception ignored) { }
            }
        } catch (Exception ignored) { }
    }

    private static PendingIntent clickIntent(Context c, String view, int reqCode) {
        Intent i = new Intent(c, MainActivity.class);
        i.setAction(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        i.putExtra(EXTRA_VIEW, view);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(c, reqCode, i, flags);
    }

    private static int parseColor(String hex, int fallback) {
        if (hex == null) return fallback;
        String s = hex.trim();
        if (!s.startsWith("#")) return fallback;
        try {
            return Color.parseColor(s);
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String colorString(JSONObject o, String key, String fallback) {
        if (o == null) return fallback;
        String v = o.optString(key, "");
        return v != null && v.startsWith("#") && (v.length() == 7 || v.length() == 9) ? v : fallback;
    }

    /** Keep text readable on the fixed dark glass widget backdrop. */
    private static int readableOnDark(int color, int fallback) {
        double r = Color.red(color) / 255.0;
        double g = Color.green(color) / 255.0;
        double b = Color.blue(color) / 255.0;
        double lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum < 0.42) return fallback;
        return color;
    }

    static RemoteViews buildClockViews(Context c) {
        Locale loc = Locale.getDefault();
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_clock);
        JSONObject data = loadData(c);
        JSONObject clock = data.optJSONObject("clock");

        boolean use24 = clock == null || clock.optBoolean("use24", true);
        boolean showSeconds = clock == null || clock.optBoolean("showSeconds", true);
        boolean showDate = clock == null || clock.optBoolean("showDate", true);

        int digitColor = readableOnDark(
                parseColor(colorString(clock, "digitColor", "#F2F1ED"), 0xFFF2F1ED),
                0xFFF2F1ED);
        int accent = parseColor(colorString(clock, "accent", "#E5A95C"), 0xFFE5A95C);
        int accentText = readableOnDark(accent, 0xFFE5A95C);
        String name = clock == null ? "Flip Clock" : clock.optString("name", "Flip Clock");
        if (name == null || name.trim().isEmpty()) name = "Flip Clock";

        String fmt;
        if (use24) {
            fmt = showSeconds ? "HH:mm:ss" : "HH:mm";
        } else {
            fmt = showSeconds ? "h:mm:ss a" : "h:mm a";
        }
        // Apply the same pattern to 12h and 24h modes so the in-app 24-hour
        // toggle wins over the system setting.
        v.setCharSequence(R.id.widget_clock_time, "setFormat24Hour", fmt);
        v.setCharSequence(R.id.widget_clock_time, "setFormat12Hour", fmt);
        float size = showSeconds ? (use24 ? 40f : 34f) : (use24 ? 48f : 42f);
        v.setTextViewTextSize(R.id.widget_clock_time, TypedValue.COMPLEX_UNIT_SP, size);
        v.setTextColor(R.id.widget_clock_time, digitColor);
        v.setTextColor(R.id.widget_clock_brand, accentText);
        v.setTextColor(R.id.widget_clock_design, 0xFF9AA3B6);
        v.setTextViewText(R.id.widget_clock_design, name);

        if (showDate) {
            v.setViewVisibility(R.id.widget_clock_date, View.VISIBLE);
            v.setTextColor(R.id.widget_clock_date, digitColor);
            v.setTextViewText(R.id.widget_clock_date,
                    new SimpleDateFormat("EEEE, MMMM d", loc).format(new Date()));
        } else {
            v.setViewVisibility(R.id.widget_clock_date, View.GONE);
        }
        v.setOnClickPendingIntent(R.id.widget_clock_root, clickIntent(c, "clock", REQ_CLICK_CLOCK));
        return v;
    }

    private static void collectEvents(JSONArray arr, List<JSONObject> out) {
        if (arr == null) return;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject ev = arr.optJSONObject(i);
            if (ev != null) out.add(ev);
        }
    }

    private static int eventRowId(int index) {
        switch (index) {
            case 0: return R.id.widget_cal_row_1;
            case 1: return R.id.widget_cal_row_2;
            case 2: return R.id.widget_cal_row_3;
            default: return R.id.widget_cal_row_4;
        }
    }

    private static int eventBarId(int index) {
        switch (index) {
            case 0: return R.id.widget_cal_bar_1;
            case 1: return R.id.widget_cal_bar_2;
            case 2: return R.id.widget_cal_bar_3;
            default: return R.id.widget_cal_bar_4;
        }
    }

    private static int eventTitleId(int index) {
        switch (index) {
            case 0: return R.id.widget_cal_title_1;
            case 1: return R.id.widget_cal_title_2;
            case 2: return R.id.widget_cal_title_3;
            default: return R.id.widget_cal_title_4;
        }
    }

    private static int eventWhenId(int index) {
        switch (index) {
            case 0: return R.id.widget_cal_when_1;
            case 1: return R.id.widget_cal_when_2;
            case 2: return R.id.widget_cal_when_3;
            default: return R.id.widget_cal_when_4;
        }
    }

    private static long midnight(long ms) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(ms);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    private static String whenLabel(JSONObject ev, long now, Locale loc) {
        long start = ev.optLong("start", now);
        boolean allDay = ev.optBoolean("allDay", false);
        int diff = (int) Math.round((midnight(start) - midnight(now)) / 86400000.0);
        String day;
        if (diff <= 0) {
            day = "Today";
        } else if (diff == 1) {
            day = "Tomorrow";
        } else if (diff < 7) {
            day = new SimpleDateFormat("EEE", loc).format(new Date(start));
        } else {
            day = new SimpleDateFormat("MMM d", loc).format(new Date(start));
        }
        String label = day + (allDay ? " - All day" : " - " + new SimpleDateFormat("h:mm a", loc).format(new Date(start)));
        String cal = ev.optString("calendar", "");
        if (cal != null && !cal.isEmpty()) label += " - " + cal;
        return label;
    }

    static RemoteViews buildCalendarViews(Context c) {
        Locale loc = Locale.getDefault();
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_calendar);
        JSONObject data = loadData(c);
        JSONObject clock = data.optJSONObject("clock");
        JSONObject cal = data.optJSONObject("calendar");
        long now = System.currentTimeMillis();

        int accent = parseColor(colorString(clock, "accent", "#E5A95C"), 0xFFE5A95C);
        int accentText = readableOnDark(accent, 0xFFE5A95C);

        Date nowDate = new Date(now);
        Calendar nowCal = Calendar.getInstance();
        nowCal.setTimeInMillis(now);
        v.setTextViewText(R.id.widget_cal_day, String.valueOf(nowCal.get(Calendar.DAY_OF_MONTH)));
        v.setTextViewText(R.id.widget_cal_month, new SimpleDateFormat("MMMM yyyy", loc).format(nowDate));
        v.setTextViewText(R.id.widget_cal_weekday, new SimpleDateFormat("EEEE", loc).format(nowDate));
        v.setTextColor(R.id.widget_cal_brand, accentText);
        v.setTextColor(R.id.widget_cal_footer, accentText);

        List<JSONObject> all = new ArrayList<JSONObject>();
        collectEvents(cal == null ? null : cal.optJSONArray("today"), all);
        collectEvents(cal == null ? null : cal.optJSONArray("upcoming"), all);

        List<JSONObject> filtered = new ArrayList<JSONObject>();
        HashSet<String> seen = new HashSet<String>();
        for (JSONObject ev : all) {
            String title = ev.optString("title", "");
            if (title == null || title.trim().isEmpty()) continue;
            long start = ev.optLong("start", 0);
            long end = ev.optLong("end", start);
            if (start <= 0) continue;
            boolean allDay = ev.optBoolean("allDay", false);
            long effectiveEnd = allDay ? start + 86400000L : Math.max(end, start + 60000L);
            if (effectiveEnd < now - 60000L) continue;
            String key = ev.optString("id", "") + "|" + start;
            if (!seen.add(key)) continue;
            filtered.add(ev);
        }
        Collections.sort(filtered, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return Long.compare(a.optLong("start", 0), b.optLong("start", 0));
            }
        });

        int count = Math.min(4, filtered.size());
        for (int i = 0; i < 4; i++) {
            if (i < count) {
                JSONObject ev = filtered.get(i);
                v.setViewVisibility(eventRowId(i), View.VISIBLE);
                v.setTextViewText(eventTitleId(i), ev.optString("title", ""));
                v.setTextViewText(eventWhenId(i), whenLabel(ev, now, loc));
                int evColor = parseColor(colorString(ev, "color", ""), accent);
                v.setInt(eventBarId(i), "setBackgroundColor", evColor);
            } else {
                v.setViewVisibility(eventRowId(i), View.GONE);
            }
        }

        if (filtered.isEmpty()) {
            v.setViewVisibility(R.id.widget_cal_empty, View.VISIBLE);
            v.setTextViewText(R.id.widget_cal_footer, "SPLIT CALENDAR");
        } else {
            v.setViewVisibility(R.id.widget_cal_empty, View.GONE);
            int total = filtered.size();
            v.setTextViewText(R.id.widget_cal_footer,
                    total + " UPCOMING EVENT" + (total == 1 ? "" : "S"));
        }
        v.setOnClickPendingIntent(R.id.widget_calendar_root, clickIntent(c, "calendar", REQ_CLICK_CALENDAR));
        return v;
    }
}
