package com.dpapag77.nightjar;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Background watchlist run. It loads the same app page without showing it, so the checks
 * the user sees in the Watch tab are exactly the ones that run here.
 */
public class WatchJob extends JobService {
    static final int JOB_ID = 1;

    private final Handler h = new Handler(Looper.getMainLooper());
    private WebView w;
    private NativeBridge b;
    private JobParameters params;
    private boolean finished;

    @Override
    public boolean onStartJob(JobParameters p) {
        params = p;
        finished = false;
        try {
            w = new WebView(this);
            Web.configure(w, Web.loader(this));
            b = new NativeBridge(this, w, null);
            b.bgListener = data -> h.post(() -> finish(data));
            w.addJavascriptInterface(b, "NativeHost");
            w.loadUrl(Web.START_URL + "?bg=1");
            h.postDelayed(() -> finish(null), 150_000);
            return true;
        } catch (Throwable t) {
            cleanup();
            return false;
        }
    }

    private void finish(JSONObject data) {
        if (finished) return;
        finished = true;
        if (data != null) {
            JSONArray alerts = data.optJSONArray("alerts");
            if (alerts != null && alerts.length() > 0) {
                JSONObject first = alerts.optJSONObject(0);
                String body = first == null ? "" : first.optString("text");
                if (alerts.length() > 1) body += "  (+" + (alerts.length() - 1) + " more)";
                Notify.post(this, alerts.length() == 1 ? "Nightjar: 1 change spotted" : "Nightjar: " + alerts.length() + " changes spotted", body);
            }
        }
        cleanup();
        jobFinished(params, false);
    }

    private void cleanup() {
        h.removeCallbacksAndMessages(null);
        if (b != null) b.shutdown();
        if (w != null) w.destroy();
        b = null;
        w = null;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        finished = true;
        cleanup();
        return true;
    }

    static boolean schedule(Context c, boolean enabled, int hours) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return false;
        if (!enabled) { js.cancel(JOB_ID); return false; }
        JobInfo ji = new JobInfo.Builder(JOB_ID, new ComponentName(c, WatchJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(Math.max(1, hours) * 3_600_000L)
                .setPersisted(true)
                .build();
        return js.schedule(ji) == JobScheduler.RESULT_SUCCESS;
    }
}
