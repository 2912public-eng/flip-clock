package com.split.flipclock;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/**
 * Native Android clock home screen widget. The time itself ticks inside the
 * launcher using TextClock; this provider repaints colors, format and date
 * whenever SPLIT syncs widget data or Android requests an update.
 */
public class ClockWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context context) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            int[] ids = mgr.getAppWidgetIds(new android.content.ComponentName(context, ClockWidgetProvider.class));
            for (int id : ids) {
                mgr.updateAppWidget(id, WidgetSupport.buildClockViews(context));
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int id : appWidgetIds) {
            appWidgetManager.updateAppWidget(id, WidgetSupport.buildClockViews(context));
        }
    }
}
