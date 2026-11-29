package com.dpapag77.nightjar;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/**
 * Tracker guard: keeps listening for item trackers (AirTag, SmartTag, Tile, Google Find My tags)
 * with the app closed and the screen off, and alerts when one moves with you.
 *
 * Runs as a foreground service for a set number of hours. Every two minutes it makes a short,
 * filtered Bluetooth scan (filtered scans keep working with the screen off), and it follows the
 * phone's location so it can tell "a tag near me" from "a tag travelling with me".
 * The rule matches tail mode: seen 3+ times over 10+ minutes while you moved 300 m or more.
 */
public class TrackerGuard extends Service {
    static final String ACTION_START = "com.dpapag77.nightjar.GUARD_START";
    static final String ACTION_STOP = "com.dpapag77.nightjar.GUARD_STOP";
    static final String EXTRA_HOURS = "hours";

    private static final String PREFS = "tracker_guard";
    private static final String CH_STATUS = "guard_status";
    private static final String CH_ALERT = "tracker_alerts";
    private static final int NOTE_ONGOING = 7001;
    private static final int NOTE_ALERT_BASE = 7100;

    private static final long CYCLE_MS = 120_000;       // one scan every 2 minutes
    private static final long SCAN_MS = 12_000;         // each scan listens for 12 seconds
    private static final long FOLLOW_SPAN_MS = 10 * 60_000L;
    private static final int FOLLOW_SIGHTINGS = 3;
    private static final double FOLLOW_METRES = 300;
    private static final long FORGET_MS = 6 * 3_600_000L; // drop tags not heard for 6 hours
    private static final int MAX_HOURS = 12;

    private final Handler h = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private LocationManager lm;
    private LocationListener locListener;
    private Location lastLoc;
    private BluetoothLeScanner scanner;
    private ScanCallback scanCb;
    private JSONObject live; // addr -> device info for the scan in progress
    private boolean running;

    // ---------- called from the app ----------

    static void start(Context c, int hours) throws Exception {
        if (Build.VERSION.SDK_INT >= 31
                ? c.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED
                : c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            throw new Exception("needs_bluetooth");
        if (c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            throw new Exception("needs_location");
        if (!Radio.locationOn(c)) throw new Exception("location_off");
        BluetoothManager bm = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
        if (ad == null) throw new Exception("This phone has no Bluetooth");
        if (!ad.isEnabled()) throw new Exception("bluetooth_off");
        Intent i = new Intent(c, TrackerGuard.class).setAction(ACTION_START)
                .putExtra(EXTRA_HOURS, Math.max(1, Math.min(MAX_HOURS, hours)));
        c.startForegroundService(i);
    }

    static void stop(Context c) {
        try { JSONObject s = load(c); s.put("on", false); save(c, s); } catch (Exception ignored) { }
        c.stopService(new Intent(c, TrackerGuard.class));
    }

    /** Everything the Sweep screen shows: on/off, when it ends, scan count and the tags heard. */
    static JSONObject state(Context c) throws Exception {
        JSONObject s = load(c);
        long now = System.currentTimeMillis();
        boolean on = s.optBoolean("on") && s.optLong("until") > now;
        JSONArray list = new JSONArray();
        JSONObject trk = s.optJSONObject("trackers");
        if (trk != null) {
            for (Iterator<String> it = trk.keys(); it.hasNext(); ) {
                String addr = it.next();
                JSONObject e = trk.getJSONObject(addr);
                list.put(new JSONObject()
                        .put("addr", addr).put("label", e.optString("label"))
                        .put("first", e.optLong("first")).put("last", e.optLong("last"))
                        .put("sightings", e.optInt("sightings")).put("moved", e.optInt("moved"))
                        .put("rssi", e.optInt("rssi")).put("state", e.optString("state", "seen")));
            }
        }
        return new JSONObject().put("on", on)
                .put("started", s.optLong("started")).put("until", s.optLong("until"))
                .put("scans", s.optInt("scans")).put("lastScan", s.optLong("lastScan"))
                .put("hasFix", s.optBoolean("hasFix")).put("error", s.optString("error", ""))
                .put("trackers", list);
    }

    // ---------- service lifecycle ----------

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            endSession(null);
            return START_NOT_STICKY;
        }
        JSONObject s = load(this);
        long now = System.currentTimeMillis();
        try {
            if (ACTION_START.equals(action)) {
                int hours = intent.getIntExtra(EXTRA_HOURS, 4);
                s = new JSONObject().put("on", true).put("started", now)
                        .put("until", now + hours * 3_600_000L).put("scans", 0)
                        .put("trackers", new JSONObject());
                save(this, s);
            } else if (!(s.optBoolean("on") && s.optLong("until") > now)) {
                // Restarted by Android after the session had already ended.
                stopSelf();
                return START_NOT_STICKY;
            }
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            Notification n = ongoing(s);
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTE_ONGOING, n);
        } catch (Exception e) {
            // Android refused (permission withdrawn, or started from the background).
            endSession("Android stopped the guard from starting: " + e.getClass().getSimpleName());
            return START_NOT_STICKY;
        }

        if (!running) {
            running = true;
            long until = s.optLong("until");
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Nightjar:trackerGuard");
                wake.setReferenceCounted(false);
                wake.acquire(Math.max(60_000L, until - now + 60_000L));
            }
            startLocation();
            h.post(this::cycle);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        stopScan();
        stopLocation();
        h.removeCallbacksAndMessages(null);
        if (wake != null && wake.isHeld()) wake.release();
        running = false;
        super.onDestroy();
    }

    private void endSession(String error) {
        try {
            JSONObject s = load(this);
            s.put("on", false);
            if (error != null) s.put("error", error);
            save(this, s);
        } catch (Exception ignored) { }
        stopScan();
        stopLocation();
        h.removeCallbacksAndMessages(null);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    // ---------- the loop ----------

    private void cycle() {
        JSONObject s = load(this);
        if (!s.optBoolean("on") || s.optLong("until") <= System.currentTimeMillis()) {
            finishedNote(s);
            endSession(null);
            return;
        }
        startScan();
        h.postDelayed(() -> {
            stopScan();
            digest();
            h.postDelayed(this::cycle, CYCLE_MS - SCAN_MS);
        }, SCAN_MS);
    }

    private void startScan() {
        live = new JSONObject();
        BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
        if (ad == null || !ad.isEnabled()) { live = null; noteError("Bluetooth is off"); return; }
        scanner = ad.getBluetoothLeScanner();
        if (scanner == null) { live = null; return; }
        scanCb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) { seen(r); }
            @Override public void onBatchScanResults(List<ScanResult> rs) { for (ScanResult r : rs) seen(r); }
        };
        try {
            ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
            scanner.startScan(filters(), st, scanCb);
        } catch (SecurityException e) {
            live = null;
            noteError("needs_bluetooth");
        } catch (Exception e) {
            live = null;
        }
    }

    private void stopScan() {
        if (scanner != null && scanCb != null) {
            try { scanner.stopScan(scanCb); } catch (Exception ignored) { }
        }
        scanCb = null;
        scanner = null;
    }

    /**
     * Android pauses unfiltered scans while the screen is off, so the guard asks only for tracker
     * advertisements. These match the same tags the Sweep screen calls trackers.
     */
    private static List<ScanFilter> filters() {
        List<ScanFilter> f = new ArrayList<>();
        // Apple Find My, separated from its owner: manufacturer 0x004C, type byte 0x12.
        f.add(new ScanFilter.Builder().setManufacturerData(0x004C, new byte[]{0x12}, new byte[]{(byte) 0xFF}).build());
        // Samsung SmartTag.
        f.add(new ScanFilter.Builder().setServiceData(uuid16("FD5A"), new byte[0]).build());
        f.add(new ScanFilter.Builder().setServiceUuid(uuid16("FD5A")).build());
        // Tile.
        f.add(new ScanFilter.Builder().setServiceUuid(uuid16("FEED")).build());
        f.add(new ScanFilter.Builder().setServiceUuid(uuid16("FEEC")).build());
        f.add(new ScanFilter.Builder().setServiceData(uuid16("FEED"), new byte[0]).build());
        f.add(new ScanFilter.Builder().setServiceData(uuid16("FEEC"), new byte[0]).build());
        // Google Find My Device network tags: service data FEAA, frame type 0x40 or 0x41.
        f.add(new ScanFilter.Builder().setServiceData(uuid16("FEAA"), new byte[]{0x40}, new byte[]{(byte) 0xFE}).build());
        return f;
    }

    private static ParcelUuid uuid16(String s) {
        return ParcelUuid.fromString("0000" + s + "-0000-1000-8000-00805F9B34FB");
    }

    /** Same rules as classifyBle() in app.js, for the "tracker" level only. */
    static String classify(ScanRecord rec) {
        if (rec == null) return null;
        byte[] apple = rec.getManufacturerSpecificData(0x004C);
        if (apple != null && apple.length > 0 && apple[0] == 0x12) return "Apple Find My tag (AirTag or Find My accessory)";
        if (has(rec, "FD5A")) return "Samsung SmartTag";
        if (has(rec, "FEED") || has(rec, "FEEC")) return "Tile tracker";
        byte[] feaa = rec.getServiceData(uuid16("FEAA"));
        if (feaa != null && feaa.length > 0 && (feaa[0] == 0x40 || feaa[0] == 0x41)) return "Google Find My Device tag";
        return null;
    }

    private static boolean has(ScanRecord rec, String u) {
        ParcelUuid p = uuid16(u);
        if (rec.getServiceData(p) != null) return true;
        List<ParcelUuid> uu = rec.getServiceUuids();
        return uu != null && uu.contains(p);
    }

    private void seen(ScanResult r) {
        JSONObject l = live;
        if (l == null) return;
        String label = classify(r.getScanRecord());
        if (label == null) return;
        try {
            String addr = r.getDevice().getAddress();
            synchronized (l) {
                JSONObject o = l.optJSONObject(addr);
                if (o == null) l.put(addr, new JSONObject().put("label", label).put("rssi", r.getRssi()));
                else o.put("rssi", Math.max(o.optInt("rssi", -127), r.getRssi()));
            }
        } catch (Exception ignored) { }
    }

    /** Fold one scan into the session: count sightings, note places, flag tags that move with you. */
    private void digest() {
        JSONObject l = live;
        live = null;
        try {
            JSONObject s = load(this);
            long now = System.currentTimeMillis();
            JSONObject trk = s.optJSONObject("trackers");
            if (trk == null) trk = new JSONObject();
            for (Iterator<String> it = trk.keys(); it.hasNext(); ) {
                if (now - trk.getJSONObject(it.next()).optLong("last") > FORGET_MS) it.remove();
            }
            List<String[]> fresh = new ArrayList<>();
            if (l != null) {
                synchronized (l) {
                    for (Iterator<String> it = l.keys(); it.hasNext(); ) {
                        String addr = it.next();
                        JSONObject d = l.getJSONObject(addr);
                        JSONObject e = trk.optJSONObject(addr);
                        if (e == null) {
                            e = new JSONObject().put("first", now).put("sightings", 0).put("places", new JSONArray()).put("state", "seen");
                            trk.put(addr, e);
                        }
                        e.put("label", d.optString("label")).put("last", now).put("rssi", d.optInt("rssi"))
                                .put("sightings", e.optInt("sightings") + 1);
                        JSONArray places = e.getJSONArray("places");
                        if (lastLoc != null) {
                            JSONObject prev = places.length() == 0 ? null : places.getJSONObject(places.length() - 1);
                            if (prev == null || metres(prev.getDouble("lat"), prev.getDouble("lon"), lastLoc.getLatitude(), lastLoc.getLongitude()) > 50) {
                                places.put(new JSONObject().put("lat", lastLoc.getLatitude()).put("lon", lastLoc.getLongitude()).put("t", now));
                                while (places.length() > 30) places.remove(1); // keep the first place: distance is measured from it
                            }
                        }
                        double moved = 0;
                        if (places.length() > 1) {
                            JSONObject p0 = places.getJSONObject(0);
                            for (int i = 1; i < places.length(); i++) {
                                JSONObject p = places.getJSONObject(i);
                                moved = Math.max(moved, metres(p0.getDouble("lat"), p0.getDouble("lon"), p.getDouble("lat"), p.getDouble("lon")));
                            }
                        }
                        e.put("moved", (int) Math.round(moved));
                        long span = now - e.optLong("first");
                        String before = e.optString("state", "seen");
                        String st = span >= FOLLOW_SPAN_MS && e.optInt("sightings") >= FOLLOW_SIGHTINGS && moved >= FOLLOW_METRES ? "following"
                                : span >= FOLLOW_SPAN_MS && e.optInt("sightings") >= FOLLOW_SIGHTINGS ? "lingering" : "seen";
                        e.put("state", st);
                        if ("following".equals(st) && !"following".equals(before)) {
                            fresh.add(new String[]{addr, e.optString("label"), String.valueOf(span / 60000), String.valueOf((int) Math.round(moved))});
                        }
                    }
                }
            }
            if (l != null) s.remove("error");
            s.put("trackers", trk).put("scans", s.optInt("scans") + 1).put("lastScan", now).put("hasFix", lastLoc != null);
            save(this, s);
            for (String[] f : fresh) alert(f);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTE_ONGOING, ongoing(s));
        } catch (Exception ignored) { }
    }

    // ---------- location ----------

    private void startLocation() {
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;
        List<String> enabled = lm.getProviders(true);
        String provider = Build.VERSION.SDK_INT >= 31 && enabled.contains(LocationManager.FUSED_PROVIDER) ? LocationManager.FUSED_PROVIDER
                : enabled.contains(LocationManager.GPS_PROVIDER) ? LocationManager.GPS_PROVIDER
                : enabled.contains(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
        try {
            for (String p : enabled) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && System.currentTimeMillis() - l.getTime() < 10 * 60_000L
                        && (lastLoc == null || l.getTime() > lastLoc.getTime())) lastLoc = l;
            }
            if (provider == null) return;
            locListener = new LocationListener() {
                @Override public void onLocationChanged(Location l) { lastLoc = l; }
                @Override public void onStatusChanged(String p, int s, Bundle b) { }
                @Override public void onProviderEnabled(String p) { }
                @Override public void onProviderDisabled(String p) { }
            };
            lm.requestLocationUpdates(provider, 60_000L, 25f, locListener, Looper.getMainLooper());
        } catch (SecurityException ignored) { }
    }

    private void stopLocation() {
        if (lm != null && locListener != null) {
            try { lm.removeUpdates(locListener); } catch (Exception ignored) { }
        }
        locListener = null;
    }

    static double metres(double lat1, double lon1, double lat2, double lon2) {
        double R = 6371000, dLat = Math.toRadians(lat2 - lat1), dLon = Math.toRadians(lon2 - lon1);
        double a = Math.pow(Math.sin(dLat / 2), 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.pow(Math.sin(dLon / 2), 2);
        return 2 * R * Math.asin(Math.sqrt(a));
    }

    // ---------- notifications ----------

    private void channels() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CH_STATUS, "Tracker guard running", NotificationManager.IMPORTANCE_LOW));
        NotificationChannel a = new NotificationChannel(CH_ALERT, "Tracker alerts", NotificationManager.IMPORTANCE_HIGH);
        a.enableVibration(true);
        a.setVibrationPattern(new long[]{0, 60, 70, 60, 70, 140});
        nm.createNotificationChannel(a);
    }

    private PendingIntent openApp(int req) {
        Intent open = new Intent(this, MainActivity.class).putExtra("tab", "sweep")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, req, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification ongoing(JSONObject s) {
        channels();
        int heard = 0, following = 0;
        JSONObject trk = s.optJSONObject("trackers");
        if (trk != null) {
            for (Iterator<String> it = trk.keys(); it.hasNext(); ) {
                JSONObject e = trk.optJSONObject(it.next());
                if (e == null) continue;
                if (System.currentTimeMillis() - e.optLong("last") < 15 * 60_000L) heard++;
                if ("following".equals(e.optString("state"))) following++;
            }
        }
        String until = android.text.format.DateFormat.getTimeFormat(this).format(new java.util.Date(s.optLong("until")));
        String body = following > 0 ? following + " tracker" + (following == 1 ? "" : "s") + " may be following you · open Nightjar"
                : heard > 0 ? heard + " tracker" + (heard == 1 ? "" : "s") + " nearby, none following you so far"
                : "No trackers nearby";
        body += " · until " + until;
        if (!s.optBoolean("hasFix") && s.optInt("scans") > 0) body += " · waiting for a location fix";
        PendingIntent stop = PendingIntent.getService(this, 2, new Intent(this, TrackerGuard.class).setAction(ACTION_STOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, CH_STATUS)
                .setSmallIcon(R.drawable.ic_fg)
                .setContentTitle("Tracker guard is on")
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(openApp(3))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null, "Stop", stop).build())
                .build();
    }

    private void alert(String[] f) {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        channels();
        int metres = Integer.parseInt(f[3]);
        String dist = metres >= 1000 ? String.format(Locale.ROOT, "%.1f km", metres / 1000.0) : metres + " m";
        String body = f[1] + " has stayed with you for " + f[2] + " minutes while you moved " + dist
                + ". Check your bag, pockets, coat and car. Tap for details.";
        Notification n = new Notification.Builder(this, CH_ALERT)
                .setSmallIcon(R.drawable.ic_fg)
                .setContentTitle("A tracker may be following you")
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_ALARM)
                .setContentIntent(openApp(4))
                .setAutoCancel(true)
                .build();
        nm.notify(NOTE_ALERT_BASE + (f[0].hashCode() & 0x3F), n);
    }

    private void finishedNote(JSONObject s) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        channels();
        int following = 0;
        JSONObject trk = s.optJSONObject("trackers");
        if (trk != null) {
            for (Iterator<String> it = trk.keys(); it.hasNext(); ) {
                JSONObject e = trk.optJSONObject(it.next());
                if (e != null && "following".equals(e.optString("state"))) following++;
            }
        }
        String body = following > 0 ? following + " tracker" + (following == 1 ? "" : "s") + " seemed to follow you. Open Nightjar to see which."
                : "No tracker followed you during the " + s.optInt("scans") + " checks.";
        nm.notify(NOTE_ALERT_BASE + 99, new Notification.Builder(this, CH_STATUS)
                .setSmallIcon(R.drawable.ic_fg).setContentTitle("Tracker guard finished").setContentText(body)
                .setContentIntent(openApp(5)).setAutoCancel(true).build());
    }

    private void noteError(String msg) {
        try { JSONObject s = load(this); s.put("error", msg); save(this, s); } catch (Exception ignored) { }
    }

    // ---------- storage ----------

    private static JSONObject load(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try { return new JSONObject(p.getString("s", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    private static void save(Context c, JSONObject s) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("s", s.toString()).apply();
    }
}
