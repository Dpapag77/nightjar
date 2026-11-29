package com.dpapag77.nightjar;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The single door between the web UI and Android. JS calls NativeHost.call(method, argsJson, callbackId);
 * the answer comes back through window.__nj_cb(callbackId, resultJson). Live readings (magnetometer,
 * scan progress) are pushed through window.__nj_evt(name, json).
 */
final class NativeBridge {
    interface BgListener { void done(JSONObject data); }
    interface Work { Object run() throws Exception; }

    private final Context ctx;
    private final WebView web;
    private final Activity act; // null when running headless in the background job
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<Integer, String[]> permCbs = new HashMap<>(); // code -> {callbackId, group}
    private int permSeq = 1000;
    private volatile boolean alive = true;
    BgListener bgListener;

    private SensorManager sensors;
    private SensorEventListener magListener;
    private WebView printView;

    NativeBridge(Context ctx, WebView web, Activity act) {
        this.ctx = ctx.getApplicationContext();
        this.web = web;
        this.act = act;
    }

    @JavascriptInterface
    public void call(String method, String argsJson, String cb) {
        JSONObject a;
        try { a = new JSONObject(argsJson == null || argsJson.isEmpty() ? "{}" : argsJson); }
        catch (JSONException e) { a = new JSONObject(); }
        final JSONObject A = a;
        switch (method) {
            case "http":
                pool.execute(() -> reply(cb, () -> Net.http(A)));
                break;
            case "perm":
                reply(cb, () -> permState(A.optString("group")));
                break;
            case "requestPerm":
                requestPerm(A.optString("group"), cb);
                break;
            case "wifiScan":
                pool.execute(() -> reply(cb, () -> Radio.wifiScan(ctx)));
                break;
            case "lanScan":
                pool.execute(() -> reply(cb, () -> Lan.scan(ctx, this)));
                break;
            case "bleScan":
                Radio.bleScan(ctx, A.optInt("seconds", 12), new Radio.Done() {
                    @Override public void ok(Object data) { reply(cb, () -> data); }
                    @Override public void fail(String err) { replyErr(cb, err); }
                });
                break;
            case "magStart":
                reply(cb, () -> { startMag(); return true; });
                break;
            case "magStop":
                reply(cb, () -> { stopMag(); return true; });
                break;
            case "audit":
                pool.execute(() -> reply(cb, () -> Audit.run(ctx)));
                break;
            case "open":
                reply(cb, () -> openSettings(A.optString("target"), A.optString("pkg")));
                break;
            case "notify":
                reply(cb, () -> { Notify.post(ctx, A.optString("title"), A.optString("body")); return true; });
                break;
            case "print":
                reply(cb, () -> { printHtml(A.optString("html"), A.optString("title", "Nightjar report")); return true; });
                break;
            case "share":
                reply(cb, () -> share(A.optString("text"), A.optString("subject")));
                break;
            case "schedule":
                reply(cb, () -> WatchJob.schedule(ctx, A.optBoolean("enabled"), A.optInt("hours", 6)));
                break;
            case "bgDone":
                reply(cb, () -> true);
                if (bgListener != null) bgListener.done(A);
                break;
            case "buzz":
                reply(cb, () -> { buzz(A.optString("kind", "tick")); return true; });
                break;
            case "location":
                reply(cb, () -> lastLocation());
                break;
            case "keepAwake":
                reply(cb, () -> { keepAwake(A.optBoolean("on")); return true; });
                break;
            case "shareImage":
                reply(cb, () -> shareImage(A.optString("png"), A.optString("text")));
                break;
            case "resolve":
                pool.execute(() -> reply(cb, () -> NetCheck.resolve(A.optJSONArray("names"))));
                break;
            case "netInfo":
                pool.execute(() -> reply(cb, () -> NetCheck.info(ctx)));
                break;
            case "ports":
                pool.execute(() -> reply(cb, () -> NetCheck.ports(A.optString("host"), A.optJSONArray("ports"), A.optInt("timeout", 600))));
                break;
            case "guardStart":
                reply(cb, () -> { TrackerGuard.start(ctx, A.optInt("hours", 4)); return TrackerGuard.state(ctx); });
                break;
            case "guardStop":
                reply(cb, () -> { TrackerGuard.stop(ctx); return TrackerGuard.state(ctx); });
                break;
            case "guardState":
                reply(cb, () -> TrackerGuard.state(ctx));
                break;
            case "widget":
                reply(cb, () -> { NjWidget.save(ctx, A); return true; });
                break;
            case "info":
                reply(cb, this::info);
                break;
            default:
                replyErr(cb, "Unknown method: " + method);
        }
    }

    // ---------- replies ----------

    void reply(String cb, Work w) {
        try {
            Object d = w.run();
            JSONObject o = new JSONObject().put("ok", true).put("data", d == null ? JSONObject.NULL : d);
            send("__nj_cb", cb, o.toString());
        } catch (Throwable t) {
            replyErr(cb, t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName());
        }
    }

    void replyErr(String cb, String msg) {
        try {
            send("__nj_cb", cb, new JSONObject().put("ok", false).put("error", msg).toString());
        } catch (JSONException ignored) { }
    }

    void emit(String evt, JSONObject data) {
        send("__nj_evt", evt, data.toString());
    }

    private void send(String fn, String first, String json) {
        String js = "window." + fn + "&&window." + fn + "(" + JSONObject.quote(first) + "," + JSONObject.quote(json) + ")";
        main.post(() -> { if (alive) web.evaluateJavascript(js, null); });
    }

    // ---------- permissions ----------

    private String[] permsFor(String group) {
        switch (group) {
            case "location":
                return new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
            case "bluetooth":
                return Build.VERSION.SDK_INT >= 31
                        ? new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.ACCESS_FINE_LOCATION}
                        : new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
            case "notifications":
                return Build.VERSION.SDK_INT >= 33 ? new String[]{Manifest.permission.POST_NOTIFICATIONS} : new String[0];
            case "camera":
                return new String[]{Manifest.permission.CAMERA};
            default:
                return new String[0];
        }
    }

    private JSONObject permState(String group) throws JSONException {
        boolean granted = true;
        for (String p : permsFor(group)) {
            if (ctx.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) granted = false;
        }
        JSONObject o = new JSONObject().put("granted", granted);
        if ("location".equals(group) || "bluetooth".equals(group)) o.put("locationOn", Radio.locationOn(ctx));
        if ("bluetooth".equals(group)) {
            BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
            o.put("hasBluetooth", ad != null).put("bluetoothOn", ad != null && ad.isEnabled());
        }
        return o;
    }

    private void requestPerm(String group, String cb) {
        if (act == null) { replyErr(cb, "No screen to ask from"); return; }
        String[] perms = permsFor(group);
        if (perms.length == 0) { reply(cb, () -> permState(group)); return; }
        int code;
        synchronized (permCbs) { code = ++permSeq; permCbs.put(code, new String[]{cb, group}); }
        main.post(() -> act.requestPermissions(perms, code));
    }

    void onPermResult(int code) {
        String[] entry;
        synchronized (permCbs) { entry = permCbs.remove(code); }
        if (entry != null) reply(entry[0], () -> permState(entry[1]));
    }

    // ---------- magnetometer ----------

    private void startMag() throws Exception {
        if (sensors == null) sensors = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        Sensor mag = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);
        if (mag == null) throw new Exception("This phone has no magnetometer");
        stopMag();
        magListener = new SensorEventListener() {
            long last;
            @Override public void onSensorChanged(SensorEvent e) {
                long now = System.currentTimeMillis();
                if (now - last < 80) return;
                last = now;
                float x = e.values[0], y = e.values[1], z = e.values[2];
                try {
                    emit("mag", new JSONObject().put("x", x).put("y", y).put("z", z)
                            .put("m", Math.sqrt(x * x + y * y + z * z)));
                } catch (JSONException ignored) { }
            }
            @Override public void onAccuracyChanged(Sensor s, int a) { }
        };
        sensors.registerListener(magListener, mag, SensorManager.SENSOR_DELAY_UI);
    }

    void stopMag() {
        if (sensors != null && magListener != null) sensors.unregisterListener(magListener);
        magListener = null;
    }

    // ---------- system screens, print, share ----------

    private boolean openSettings(String target, String pkg) {
        Intent i;
        switch (target) {
            case "app":
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)); break;
            case "accessibility":
                i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS); break;
            case "notifListeners":
                i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"); break;
            case "privacy":
                i = new Intent("android.intent.action.REVIEW_PERMISSION_USAGE"); break;
            case "location":
                i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS); break;
            case "bluetooth":
                i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS); break;
            case "wifi":
                i = new Intent(Settings.ACTION_WIFI_SETTINGS); break;
            case "dev":
                i = new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS); break;
            case "privateDns":
                i = new Intent("android.settings.WIRELESS_SETTINGS"); break;
            case "appNotif":
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName()); break;
            default:
                i = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(i);
        } catch (Exception e) {
            Intent fb = new Intent("privacy".equals(target) ? Settings.ACTION_PRIVACY_SETTINGS : Settings.ACTION_SETTINGS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(fb);
        }
        return true;
    }

    private void printHtml(String html, String title) throws Exception {
        if (act == null) throw new Exception("Printing needs the app open");
        main.post(() -> {
            WebView pv = new WebView(act);
            pv.setWebViewClient(new WebViewClient() {
                boolean done;
                @Override public void onPageFinished(WebView v, String url) {
                    if (done) return;
                    done = true;
                    PrintManager pm = (PrintManager) act.getSystemService(Context.PRINT_SERVICE);
                    pm.print(title, v.createPrintDocumentAdapter(title), new PrintAttributes.Builder().build());
                }
            });
            printView = pv; // keep a reference until the next print
            pv.loadDataWithBaseURL("https://" + Web.HOST + "/", html, "text/html", "UTF-8", null);
        });
    }

    private boolean share(String text, String subject) {
        Intent s = new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, text)
                .putExtra(Intent.EXTRA_SUBJECT, subject);
        Intent chooser = Intent.createChooser(s, "Share").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(chooser);
        return true;
    }

    private boolean shareImage(String b64, String text) throws Exception {
        byte[] png = android.util.Base64.decode(b64.replaceFirst("^data:image/png;base64,", ""), android.util.Base64.DEFAULT);
        java.io.File dir = new java.io.File(ctx.getCacheDir(), "share");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("Could not prepare the image");
        java.io.File f = new java.io.File(dir, "nightjar-check.png");
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(f)) { o.write(png); }
        Uri u = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".files", f);
        Intent s = new Intent(Intent.ACTION_SEND).setType("image/png")
                .putExtra(Intent.EXTRA_STREAM, u).putExtra(Intent.EXTRA_TEXT, text)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        s.setClipData(android.content.ClipData.newRawUri("", u));
        ctx.startActivity(Intent.createChooser(s, "Share check").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION));
        return true;
    }

    private JSONObject info() throws Exception {
        String ver = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        return new JSONObject().put("version", ver).put("sdk", Build.VERSION.SDK_INT)
                .put("model", Build.MANUFACTURER + " " + Build.MODEL).put("native", true);
    }

    @SuppressWarnings("deprecation")
    private void buzz(String kind) {
        android.os.Vibrator v = (android.os.Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        long[] pattern;
        switch (kind) {
            case "alert": pattern = new long[]{0, 60, 70, 60, 70, 140}; break;
            case "done": pattern = new long[]{0, 30, 60, 50}; break;
            default: pattern = new long[]{0, 12};
        }
        v.vibrate(android.os.VibrationEffect.createWaveform(pattern, -1));
    }

    private Object lastLocation() {
        if (ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return JSONObject.NULL;
        android.location.LocationManager lm = (android.location.LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return JSONObject.NULL;
        android.location.Location best = null;
        for (String p : lm.getProviders(true)) {
            try {
                android.location.Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            } catch (SecurityException ignored) { }
        }
        if (best == null) return JSONObject.NULL;
        try {
            return new JSONObject().put("lat", best.getLatitude()).put("lon", best.getLongitude())
                    .put("acc", best.getAccuracy()).put("at", best.getTime());
        } catch (JSONException e) { return JSONObject.NULL; }
    }

    private void keepAwake(boolean on) {
        if (act == null) return;
        main.post(() -> {
            if (on) act.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else act.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    void shutdown() {
        alive = false;
        stopMag();
        pool.shutdownNow();
    }
}
