package com.dpapag77.nightjar;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.Collection;
import java.util.Date;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

/** Plain HTTP(S) client used for every lookup. Runs outside the WebView so CORS never blocks a source. */
final class Net {
    static final String UA = "Nightjar/1.0 (Android; OSINT research)";
    private static final Pattern CHARSET = Pattern.compile("charset=([\\w-]+)", Pattern.CASE_INSENSITIVE);

    private Net() {}

    static JSONObject http(JSONObject a) throws Exception {
        String url = a.getString("url");
        String method = a.optString("method", "GET").toUpperCase(Locale.ROOT);
        int max = a.optInt("maxBytes", 400_000);
        int timeout = a.optInt("timeout", 15000);
        boolean follow = a.optBoolean("follow", false);
        JSONObject extraHeaders = a.optJSONObject("headers");
        JSONArray chain = new JSONArray();
        long t0 = System.currentTimeMillis();

        for (int hop = 0; hop < 10; hop++) {
            URL u = new URL(url);
            String proto = u.getProtocol();
            if (!"http".equals(proto) && !"https".equals(proto)) throw new Exception("Only http and https links can be opened");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(timeout);
            c.setReadTimeout(timeout);
            c.setRequestMethod(method);
            c.setRequestProperty("User-Agent", a.optString("ua", UA));
            c.setRequestProperty("Accept", a.optString("accept", "*/*"));
            if (extraHeaders != null) {
                for (Iterator<String> it = extraHeaders.keys(); it.hasNext(); ) {
                    String k = it.next();
                    c.setRequestProperty(k, extraHeaders.optString(k));
                }
            }
            int code;
            try {
                code = c.getResponseCode();
            } catch (javax.net.ssl.SSLException e) {
                throw new Exception("TLS problem: " + e.getMessage());
            } catch (java.net.UnknownHostException e) {
                throw new Exception("Host not found");
            } catch (java.net.SocketTimeoutException e) {
                throw new Exception("Timed out");
            }

            JSONObject cert = null;
            if (c instanceof HttpsURLConnection) {
                try {
                    Certificate[] cs = ((HttpsURLConnection) c).getServerCertificates();
                    if (cs.length > 0 && cs[0] instanceof X509Certificate) cert = certJson((X509Certificate) cs[0], cs.length);
                } catch (Exception ignored) { }
            }

            JSONObject headers = new JSONObject();
            for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                if (e.getKey() != null) headers.put(e.getKey().toLowerCase(Locale.ROOT), String.join(", ", e.getValue()));
            }

            String loc = c.getHeaderField("Location");
            boolean redirect = code >= 300 && code < 400 && loc != null;
            JSONObject hopJ = new JSONObject().put("url", url).put("status", code);
            String next = redirect ? new URL(u, loc).toString() : null;
            if (next != null) hopJ.put("location", next);
            chain.put(hopJ);

            if (redirect && follow) {
                c.disconnect();
                url = next;
                continue;
            }

            String body = "";
            boolean truncated = false;
            if (!"HEAD".equals(method)) {
                InputStream in;
                try { in = code >= 400 ? c.getErrorStream() : c.getInputStream(); }
                catch (IOException e) { in = c.getErrorStream(); }
                if (in != null) {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int n;
                    try {
                        while ((n = in.read(buf)) != -1) {
                            bo.write(buf, 0, Math.min(n, max + 1 - bo.size()));
                            if (bo.size() > max) { truncated = true; break; }
                        }
                    } finally { in.close(); }
                    Charset cs = StandardCharsets.UTF_8;
                    String ct = c.getContentType();
                    if (ct != null) {
                        Matcher m = CHARSET.matcher(ct);
                        if (m.find()) { try { cs = Charset.forName(m.group(1)); } catch (Exception ignored) { } }
                    }
                    byte[] bytes = bo.toByteArray();
                    if (a.optBoolean("binary", false)) {
                        body = android.util.Base64.encodeToString(bytes, 0, Math.min(bytes.length, max), android.util.Base64.NO_WRAP);
                    } else {
                        body = new String(bytes, 0, Math.min(bytes.length, max), cs);
                    }
                }
            }
            String ctype = c.getContentType();
            c.disconnect();
            return new JSONObject().put("status", code).put("url", url).put("headers", headers)
                    .put("contentType", ctype == null ? "" : ctype)
                    .put("body", body).put("truncated", truncated)
                    .put("cert", cert == null ? JSONObject.NULL : cert)
                    .put("chain", chain).put("ms", System.currentTimeMillis() - t0);
        }
        throw new Exception("Too many redirects");
    }

    static JSONObject certJson(X509Certificate x, int chainLen) throws Exception {
        JSONArray sans = new JSONArray();
        Collection<List<?>> alt = x.getSubjectAlternativeNames();
        if (alt != null) {
            for (List<?> e : alt) {
                if (e.size() >= 2 && Integer.valueOf(2).equals(e.get(0))) sans.put(String.valueOf(e.get(1)));
            }
        }
        return new JSONObject()
                .put("sha256", hex(MessageDigest.getInstance("SHA-256").digest(x.getEncoded())))
                .put("subject", x.getSubjectX500Principal().getName())
                .put("issuer", x.getIssuerX500Principal().getName())
                .put("notBefore", iso(x.getNotBefore()))
                .put("notAfter", iso(x.getNotAfter()))
                .put("sans", sans)
                .put("chainLength", chainLen);
    }

    static String iso(Date d) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(d);
    }

    static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte v : b) sb.append(String.format(Locale.ROOT, "%02X", v));
        return sb.toString();
    }
}
