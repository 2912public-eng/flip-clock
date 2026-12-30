package com.split.flipclock;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/**
 * Native Android calendar agenda home screen widget. Shows today's date and
 * the next four upcoming events synced from SPLIT Calendar.
 */
public class CalendarWidgetProvider extends AppWidgetProvider {

    static void refreshAll(Context context) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            int[] ids = mgr.getAppWidgetIds(new android.content.ComponentName(context, CalendarWidgetProvider.class));
            for (int id : ids) {
                mgr.updateAppWidget(id, WidgetSupport.buildCalendarViews(context));
            }
        } catch (Exception ignored) { }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null) return;
        for (int id : appWidgetIds) {
            appWidgetManager.updateAppWidget(id, WidgetSupport.buildCalendarViews(context));
        }
    }
}
