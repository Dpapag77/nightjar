package com.dpapag77.nightjar;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.provider.Settings;
import android.util.SparseArray;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Wi-Fi and Bluetooth LE scanning. */
final class Radio {
    interface Done { void ok(Object data); void fail(String err); }

    private Radio() {}

    @SuppressWarnings("deprecation")
    static boolean locationOn(Context c) {
        LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        if (Build.VERSION.SDK_INT >= 28) return lm.isLocationEnabled();
        return Settings.Secure.getInt(c.getContentResolver(), Settings.Secure.LOCATION_MODE, 0) != 0;
    }

    @SuppressWarnings("deprecation")
    static JSONObject wifiScan(Context c) throws Exception {
        if (c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED)
            throw new Exception("needs_location");
        if (!locationOn(c)) throw new Exception("location_off");
        WifiManager wm = (WifiManager) c.getSystemService(Context.WIFI_SERVICE);
        if (wm == null) throw new Exception("This phone has no Wi-Fi");
        if (!wm.isWifiEnabled()) throw new Exception("wifi_off");

        CountDownLatch latch = new CountDownLatch(1);
        BroadcastReceiver r = new BroadcastReceiver() {
            @Override public void onReceive(Context ctx, Intent i) { latch.countDown(); }
        };
        IntentFilter f = new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION);
        if (Build.VERSION.SDK_INT >= 33) c.registerReceiver(r, f, Context.RECEIVER_NOT_EXPORTED);
        else c.registerReceiver(r, f);
        boolean fresh;
        try {
            boolean started = wm.startScan(); // Android throttles this; cached results are still useful
            fresh = started && latch.await(10, TimeUnit.SECONDS);
        } finally {
            try { c.unregisterReceiver(r); } catch (Exception ignored) { }
        }

        JSONArray nets = new JSONArray();
        List<android.net.wifi.ScanResult> results = wm.getScanResults();
        long nowMs = android.os.SystemClock.elapsedRealtime();
        for (android.net.wifi.ScanResult s : results) {
            nets.put(new JSONObject()
                    .put("ssid", s.SSID == null ? "" : s.SSID)
                    .put("bssid", s.BSSID)
                    .put("level", s.level)
                    .put("freq", s.frequency)
                    .put("caps", s.capabilities)
                    .put("ageSec", Math.max(0, (nowMs - s.timestamp / 1000) / 1000)));
        }
        WifiInfo wi = wm.getConnectionInfo();
        JSONObject cur = new JSONObject();
        if (wi != null) cur.put("bssid", wi.getBSSID()).put("ssid", wi.getSSID()).put("rssi", wi.getRssi());
        return new JSONObject().put("fresh", fresh).put("networks", nets).put("connected", cur);
    }

    static void bleScan(Context c, int seconds, Done done) {
        BluetoothManager bm = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter ad = bm == null ? null : bm.getAdapter();
        if (ad == null) { done.fail("This phone has no Bluetooth"); return; }
        if (!ad.isEnabled()) { done.fail("bluetooth_off"); return; }
        String need = Build.VERSION.SDK_INT >= 31 ? Manifest.permission.BLUETOOTH_SCAN : Manifest.permission.ACCESS_FINE_LOCATION;
        if (c.checkSelfPermission(need) != PackageManager.PERMISSION_GRANTED) { done.fail("needs_bluetooth"); return; }
        if (Build.VERSION.SDK_INT < 31 && !locationOn(c)) { done.fail("location_off"); return; }
        BluetoothLeScanner sc = ad.getBluetoothLeScanner();
        if (sc == null) { done.fail("bluetooth_off"); return; }

        Map<String, JSONObject> seen = new LinkedHashMap<>();
        Handler h = new Handler(Looper.getMainLooper());
        final boolean[] finished = {false};
        ScanCallback cb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) { record(seen, r); }
            @Override public void onBatchScanResults(List<ScanResult> rs) { for (ScanResult r : rs) record(seen, r); }
            @Override public void onScanFailed(int code) {
                synchronized (finished) { if (finished[0]) return; finished[0] = true; }
                done.fail("Bluetooth scan failed (code " + code + ")");
            }
        };
        try {
            ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
            sc.startScan(null, st, cb);
        } catch (SecurityException e) {
            done.fail("needs_bluetooth");
            return;
        }
        h.postDelayed(() -> {
            try { sc.stopScan(cb); } catch (Exception ignored) { }
            synchronized (finished) { if (finished[0]) return; finished[0] = true; }
            JSONArray arr = new JSONArray();
            synchronized (seen) { for (JSONObject o : seen.values()) arr.put(o); }
            try {
                done.ok(new JSONObject().put("seconds", seconds).put("devices", arr));
            } catch (Exception e) { done.fail(e.getMessage()); }
        }, Math.max(3, Math.min(seconds, 60)) * 1000L);
    }

    private static void record(Map<String, JSONObject> seen, ScanResult r) {
        try {
            String addr = r.getDevice().getAddress();
            synchronized (seen) {
                JSONObject o = seen.get(addr);
                if (o == null) {
                    o = new JSONObject().put("addr", addr).put("rssi", r.getRssi()).put("hits", 0)
                            .put("connectable", r.isConnectable());
                    seen.put(addr, o);
                }
                o.put("hits", o.getInt("hits") + 1);
                o.put("rssi", Math.max(o.getInt("rssi"), r.getRssi()));
                ScanRecord rec = r.getScanRecord();
                if (rec == null) return;
                if (rec.getDeviceName() != null) o.put("name", rec.getDeviceName());
                SparseArray<byte[]> mfg = rec.getManufacturerSpecificData();
                if (mfg != null && mfg.size() > 0) {
                    JSONObject m = new JSONObject();
                    for (int i = 0; i < mfg.size(); i++) {
                        m.put(String.format(Locale.ROOT, "%04X", mfg.keyAt(i)), Net.hex(mfg.valueAt(i)));
                    }
                    o.put("mfg", m);
                }
                List<ParcelUuid> uu = rec.getServiceUuids();
                if (uu != null) {
                    JSONArray a = new JSONArray();
                    for (ParcelUuid p : uu) a.put(shortUuid(p));
                    o.put("services", a);
                }
                Map<ParcelUuid, byte[]> sd = rec.getServiceData();
                if (sd != null && !sd.isEmpty()) {
                    JSONObject s = new JSONObject();
                    for (Map.Entry<ParcelUuid, byte[]> e : sd.entrySet()) s.put(shortUuid(e.getKey()), Net.hex(e.getValue()));
                    o.put("serviceData", s);
                }
            }
        } catch (Exception ignored) { }
    }

    private static String shortUuid(ParcelUuid p) {
        String s = p.getUuid().toString().toUpperCase(Locale.ROOT);
        if (s.startsWith("0000") && s.endsWith("-0000-1000-8000-00805F9B34FB")) return s.substring(4, 8);
        return s;
    }
}
