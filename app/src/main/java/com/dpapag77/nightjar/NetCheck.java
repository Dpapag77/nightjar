package com.dpapag77.nightjar;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Facts for the "Is this Wi-Fi safe?" check. */
final class NetCheck {
    private NetCheck() {}

    /** Resolve names with the phone's own resolver (the one the network controls). */
    static JSONObject resolve(JSONArray names) throws Exception {
        JSONObject out = new JSONObject();
        if (names == null) return out;
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(8, Math.max(1, names.length())));
        try {
            List<Future<JSONArray>> fs = new ArrayList<>();
            for (int i = 0; i < names.length(); i++) {
                final String n = names.getString(i);
                fs.add(pool.submit(() -> {
                    JSONArray a = new JSONArray();
                    for (InetAddress ia : InetAddress.getAllByName(n)) a.put(ia.getHostAddress());
                    return a;
                }));
            }
            for (int i = 0; i < names.length(); i++) {
                try { out.put(names.getString(i), fs.get(i).get(8, TimeUnit.SECONDS)); }
                catch (Exception e) { out.put(names.getString(i), JSONObject.NULL); }
            }
        } finally { pool.shutdownNow(); }
        return out;
    }

    @SuppressWarnings("deprecation")
    static JSONObject info(Context c) throws Exception {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        Network n = cm.getActiveNetwork();
        JSONObject o = new JSONObject();
        if (n == null) return o.put("connected", false);
        NetworkCapabilities nc = cm.getNetworkCapabilities(n);
        LinkProperties lp = cm.getLinkProperties(n);
        o.put("connected", true);
        String transport = nc == null ? "unknown" : nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "wifi"
                : nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "cellular"
                : nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "ethernet" : "other";
        o.put("transport", transport);
        if (nc != null) {
            o.put("validated", nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
            o.put("captive", nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL));
            o.put("metered", !nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED));
        }
        boolean vpn = false;
        for (Network x : cm.getAllNetworks()) {
            NetworkCapabilities xc = cm.getNetworkCapabilities(x);
            if (xc != null && xc.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) vpn = true;
        }
        o.put("vpn", vpn);
        JSONArray dns = new JSONArray();
        if (lp != null) {
            for (InetAddress d : lp.getDnsServers()) dns.put(d.getHostAddress());
            for (RouteInfo r : lp.getRoutes()) {
                if (r.isDefaultRoute() && r.getGateway() instanceof Inet4Address) o.put("gateway", r.getGateway().getHostAddress());
            }
            for (LinkAddress la : lp.getLinkAddresses()) {
                if (la.getAddress() instanceof Inet4Address) o.put("ip", la.getAddress().getHostAddress());
            }
            if (Build.VERSION.SDK_INT >= 28) {
                o.put("privateDnsActive", lp.isPrivateDnsActive());
                if (lp.getPrivateDnsServerName() != null) o.put("privateDnsName", lp.getPrivateDnsServerName());
            }
        }
        o.put("dns", dns);
        o.put("privateDnsMode", String.valueOf(Settings.Global.getString(c.getContentResolver(), "private_dns_mode")));

        if ("wifi".equals(transport)) {
            WifiManager wm = (WifiManager) c.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            WifiInfo wi = wm == null ? null : wm.getConnectionInfo();
            boolean loc = c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (wi != null) {
                o.put("rssi", wi.getRssi()).put("linkMbps", wi.getLinkSpeed()).put("freq", wi.getFrequency());
                if (loc) {
                    String ssid = wi.getSSID();
                    if (ssid != null && !"<unknown ssid>".equals(ssid)) o.put("ssid", ssid.replaceAll("^\"|\"$", ""));
                }
                if (Build.VERSION.SDK_INT >= 31) {
                    int st = wi.getCurrentSecurityType();
                    o.put("security", secName(st));
                } else if (loc && wm != null && wi.getBSSID() != null) {
                    for (ScanResult s : wm.getScanResults()) {
                        if (wi.getBSSID().equalsIgnoreCase(s.BSSID)) { o.put("security", capsName(s.capabilities)); break; }
                    }
                }
            }
        }
        return o;
    }

    private static String secName(int t) {
        switch (t) {
            case 0: return "open";       // SECURITY_TYPE_OPEN
            case 1: return "WEP";
            case 2: return "WPA2";        // PSK
            case 3: return "WPA2-Enterprise";
            case 4: return "WPA3";        // SAE
            case 6: return "OWE";         // enhanced open (encrypted, no password)
            case 9: case 5: return "WPA3-Enterprise";
            default: return t < 0 ? "unknown" : "type " + t;
        }
    }

    private static String capsName(String caps) {
        if (caps == null) return "unknown";
        if (caps.contains("WEP")) return "WEP";
        if (caps.contains("SAE")) return "WPA3";
        if (caps.contains("OWE")) return "OWE";
        if (caps.contains("EAP")) return "WPA2-Enterprise";
        if (caps.contains("WPA")) return "WPA2";
        return "open";
    }

    static JSONObject ports(String host, JSONArray ports, int timeout) throws Exception {
        JSONArray open = new JSONArray();
        if (ports == null) return new JSONObject().put("open", open);
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(12, Math.max(1, ports.length())));
        try {
            List<Future<Integer>> fs = new ArrayList<>();
            for (int i = 0; i < ports.length(); i++) {
                final int p = ports.getInt(i);
                fs.add(pool.submit(() -> {
                    try (Socket s = new Socket()) { s.connect(new InetSocketAddress(host, p), timeout); return p; }
                    catch (Exception e) { return -1; }
                }));
            }
            for (Future<Integer> f : fs) {
                try { int p = f.get(timeout + 2000L, TimeUnit.MILLISECONDS); if (p > 0) open.put(p); } catch (Exception ignored) { }
            }
        } finally { pool.shutdownNow(); }
        return new JSONObject().put("host", host).put("open", open);
    }
}
