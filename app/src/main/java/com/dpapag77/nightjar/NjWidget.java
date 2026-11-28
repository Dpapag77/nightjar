package com.dpapag77.nightjar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONObject;

/** Home-screen widget. The app pushes a small summary; the widget only displays it. */
public class NjWidget extends AppWidgetProvider {
    static final String PREFS = "nj_widget";

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, views(c));
    }

    static void save(Context c, JSONObject data) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("data", data.toString()).apply();
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, NjWidget.class));
        for (int id : ids) m.updateAppWidget(id, views(c));
    }

    private static RemoteViews views(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject d;
        try { d = new JSONObject(p.getString("data", "{}")); } catch (Exception e) { d = new JSONObject(); }
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        int alerts = d.optInt("alerts"), trk = d.optInt("trackers"), following = d.optInt("following");
        v.setTextViewText(R.id.w_alerts, String.valueOf(alerts));
        v.setTextColor(R.id.w_alerts, alerts > 0 ? 0xFFFF5A4E : 0xFFFFD08A);
        v.setTextViewText(R.id.w_watch, String.valueOf(d.optInt("watching")));
        v.setTextViewText(R.id.w_trk, String.valueOf(trk));
        v.setTextColor(R.id.w_trk, following > 0 ? 0xFFFF5A4E : 0xFFFFD08A);
        v.setTextViewText(R.id.w_top, d.optString("top", "All quiet."));
        v.setTextViewText(R.id.w_when, d.optString("when", ""));
        Intent open = new Intent(c, MainActivity.class).putExtra("tab", alerts > 0 ? "watch" : "pivot")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(c, 7, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }
}
