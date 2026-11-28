package com.dpapag77.nightjar;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Sweeps the local /24 for devices that expose ports cameras and recorders commonly use. */
final class Lan {
    static final int[] PORTS = {554, 8554, 80, 81, 88, 443, 8000, 8080, 8899, 1935, 5000, 6668, 9000, 34567, 37777};
    static final int[] HTTP_PORTS = {80, 81, 88, 8000, 8080, 8899};
    private static final Pattern TITLE = Pattern.compile("<title[^>]*>([^<]{0,120})", Pattern.CASE_INSENSITIVE);

    private Lan() {}

    static JSONObject scan(Context c, NativeBridge bridge) throws Exception {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        Network n = cm.getActiveNetwork();
        NetworkCapabilities caps = n == null ? null : cm.getNetworkCapabilities(n);
        if (caps == null || !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) {
            throw new Exception("not_on_wifi");
        }
        LinkProperties lp = cm.getLinkProperties(n);
        Inet4Address self = null;
        int prefix = 24;
        for (LinkAddress la : lp.getLinkAddresses()) {
            if (la.getAddress() instanceof Inet4Address) { self = (Inet4Address) la.getAddress(); prefix = la.getPrefixLength(); }
        }
        if (self == null) throw new Exception("No IPv4 address on this network");
        String gateway = null;
        for (RouteInfo ri : lp.getRoutes()) {
            if (ri.isDefaultRoute() && ri.getGateway() instanceof Inet4Address) gateway = ri.getGateway().getHostAddress();
        }

        byte[] b = self.getAddress();
        String base = (b[0] & 255) + "." + (b[1] & 255) + "." + (b[2] & 255) + ".";
        String selfIp = self.getHostAddress();
        List<String> hosts = new ArrayList<>();
        for (int i = 1; i < 255; i++) {
            String ip = base + i;
            if (!ip.equals(selfIp)) hosts.add(ip);
        }

        Map<String, List<Integer>> open = Collections.synchronizedMap(new TreeMap<>());
        ExecutorService pool = Executors.newFixedThreadPool(64);
        AtomicInteger done = new AtomicInteger();
        int total = hosts.size();
        try {
            List<Future<?>> fs = new ArrayList<>();
            for (String ip : hosts) {
                fs.add(pool.submit(() -> {
                    List<Integer> ports = new ArrayList<>();
                    for (int p : PORTS) {
                        if (Thread.currentThread().isInterrupted()) return;
                        try (Socket s = new Socket()) {
                            s.connect(new InetSocketAddress(ip, p), 250);
                            ports.add(p);
                        } catch (Exception ignored) { }
                    }
                    if (!ports.isEmpty()) open.put(ip, ports);
                    int d = done.incrementAndGet();
                    if (d % 16 == 0 || d == total) {
                        try { bridge.emit("lan", new JSONObject().put("done", d).put("total", total)); } catch (Exception ignored) { }
                    }
                }));
            }
            for (Future<?> f : fs) f.get(60, TimeUnit.SECONDS);

            // Identify what was found: hostname and the web page title/realm, which often names the camera brand.
            JSONArray out = new JSONArray();
            List<Future<JSONObject>> details = new ArrayList<>();
            for (Map.Entry<String, List<Integer>> e : open.entrySet()) {
                details.add(pool.submit(() -> describe(e.getKey(), e.getValue())));
            }
            for (Future<JSONObject> f : details) {
                try { out.put(f.get(8, TimeUnit.SECONDS)); } catch (Exception ignored) { }
            }
            return new JSONObject().put("self", selfIp).put("gateway", gateway == null ? JSONObject.NULL : gateway)
                    .put("prefix", prefix).put("scanned", total).put("hosts", out);
        } finally {
            pool.shutdownNow();
        }
    }

    private static JSONObject describe(String ip, List<Integer> ports) throws Exception {
        JSONObject o = new JSONObject().put("ip", ip).put("ports", new JSONArray(ports));
        try {
            String name = InetAddress.getByName(ip).getCanonicalHostName();
            if (name != null && !name.equals(ip)) o.put("name", name);
        } catch (Exception ignored) { }
        for (int p : HTTP_PORTS) {
            if (!ports.contains(p)) continue;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("http://" + ip + ":" + p + "/").openConnection();
                c.setConnectTimeout(1500);
                c.setReadTimeout(1500);
                c.setInstanceFollowRedirects(true);
                c.setRequestProperty("User-Agent", Net.UA);
                int code = c.getResponseCode();
                JSONObject h = new JSONObject().put("port", p).put("status", code);
                String server = c.getHeaderField("Server");
                if (server != null) h.put("server", server);
                String auth = c.getHeaderField("WWW-Authenticate");
                if (auth != null) h.put("realm", auth);
                InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    byte[] buf = new byte[8192];
                    int n = in.read(buf);
                    in.close();
                    if (n > 0) {
                        Matcher m = TITLE.matcher(new String(buf, 0, n, StandardCharsets.UTF_8));
                        if (m.find()) h.put("title", m.group(1).trim());
                    }
                }
                c.disconnect();
                o.put("http", h);
                break;
            } catch (Exception ignored) { }
        }
        return o;
    }
}
