package com.dpapag77.nightjar;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Collects the on-device facts the spyware check scores. Nothing leaves the phone. */
final class Audit {
    static final Set<String> SENSITIVE = new HashSet<>(Arrays.asList(
            "android.permission.RECORD_AUDIO", "android.permission.CAMERA",
            "android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_BACKGROUND_LOCATION",
            "android.permission.READ_SMS", "android.permission.RECEIVE_SMS", "android.permission.SEND_SMS",
            "android.permission.READ_CALL_LOG", "android.permission.READ_CONTACTS",
            "android.permission.READ_PHONE_STATE", "android.permission.PROCESS_OUTGOING_CALLS",
            "android.permission.READ_MEDIA_IMAGES", "android.permission.READ_EXTERNAL_STORAGE",
            "android.permission.BODY_SENSORS"));
    static final Set<String> SPECIAL = new HashSet<>(Arrays.asList(
            "android.permission.SYSTEM_ALERT_WINDOW", "android.permission.PACKAGE_USAGE_STATS",
            "android.permission.REQUEST_INSTALL_PACKAGES", "android.permission.QUERY_ALL_PACKAGES",
            "android.permission.RECEIVE_BOOT_COMPLETED", "android.permission.BIND_DEVICE_ADMIN",
            "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", "android.permission.READ_LOGS"));

    private Audit() {}

    @SuppressWarnings("deprecation")
    static JSONObject run(Context c) throws Exception {
        PackageManager pm = c.getPackageManager();
        ContentResolver cr = c.getContentResolver();

        Set<String> access = pkgsFrom(Settings.Secure.getString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES));
        Set<String> notif = pkgsFrom(Settings.Secure.getString(cr, "enabled_notification_listeners"));
        Set<String> admins = new HashSet<>();
        DevicePolicyManager dpm = (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
        List<ComponentName> active = dpm == null ? null : dpm.getActiveAdmins();
        if (active != null) for (ComponentName cn : active) admins.add(cn.getPackageName());

        Set<String> launchable = new HashSet<>();
        Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo ri : pm.queryIntentActivities(main, 0)) launchable.add(ri.activityInfo.packageName);

        int flags = PackageManager.GET_PERMISSIONS
                | (Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES);
        List<PackageInfo> pkgs = pm.getInstalledPackages(flags);
        JSONArray apps = new JSONArray();
        String self = c.getPackageName();
        for (PackageInfo pi : pkgs) {
            String pkg = pi.packageName;
            if (pkg.equals(self) || pi.applicationInfo == null) continue;
            ApplicationInfo ai = pi.applicationInfo;
            boolean system = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
            boolean special = access.contains(pkg) || notif.contains(pkg) || admins.contains(pkg);
            if (system && !special) continue;

            JSONArray granted = new JSONArray();
            JSONArray req = new JSONArray();
            if (pi.requestedPermissions != null) {
                for (int i = 0; i < pi.requestedPermissions.length; i++) {
                    String p = pi.requestedPermissions[i];
                    boolean g = pi.requestedPermissionsFlags != null
                            && (pi.requestedPermissionsFlags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0;
                    if (SENSITIVE.contains(p) && g) granted.put(short_(p));
                    if (SPECIAL.contains(p)) req.put(short_(p));
                }
            }
            String installer = null;
            try {
                installer = Build.VERSION.SDK_INT >= 30
                        ? pm.getInstallSourceInfo(pkg).getInstallingPackageName()
                        : pm.getInstallerPackageName(pkg);
            } catch (Exception ignored) { }

            apps.put(new JSONObject()
                    .put("pkg", pkg)
                    .put("label", String.valueOf(pm.getApplicationLabel(ai)))
                    .put("system", system)
                    .put("installer", installer == null ? JSONObject.NULL : installer)
                    .put("launcher", launchable.contains(pkg))
                    .put("accessibility", access.contains(pkg))
                    .put("notifListener", notif.contains(pkg))
                    .put("deviceAdmin", admins.contains(pkg))
                    .put("granted", granted)
                    .put("special", req)
                    .put("cert", certSha1(pi))
                    .put("installed", pi.firstInstallTime)
                    .put("updated", pi.lastUpdateTime)
                    .put("targetSdk", ai.targetSdkVersion));
        }

        JSONObject dev = new JSONObject()
                .put("model", Build.MANUFACTURER + " " + Build.MODEL)
                .put("android", Build.VERSION.RELEASE)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("patch", Build.VERSION.SECURITY_PATCH)
                .put("adb", Settings.Global.getInt(cr, Settings.Global.ADB_ENABLED, 0) == 1)
                .put("devOptions", Settings.Global.getInt(cr, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1)
                .put("vpn", vpnActive(c))
                .put("userCAs", userCAs());
        return new JSONObject().put("device", dev).put("apps", apps);
    }

    private static Set<String> pkgsFrom(String list) {
        Set<String> out = new HashSet<>();
        if (list == null) return out;
        for (String s : list.split(":")) {
            ComponentName cn = ComponentName.unflattenFromString(s);
            if (cn != null) out.add(cn.getPackageName());
        }
        return out;
    }

    private static String short_(String p) { return p.substring(p.lastIndexOf('.') + 1); }

    @SuppressWarnings("deprecation")
    private static String certSha1(PackageInfo pi) {
        try {
            Signature[] sigs;
            if (Build.VERSION.SDK_INT >= 28) {
                if (pi.signingInfo == null) return "";
                sigs = pi.signingInfo.hasMultipleSigners()
                        ? pi.signingInfo.getApkContentsSigners() : pi.signingInfo.getSigningCertificateHistory();
            } else sigs = pi.signatures;
            if (sigs == null || sigs.length == 0) return "";
            return Net.hex(MessageDigest.getInstance("SHA-1").digest(sigs[0].toByteArray()));
        } catch (Exception e) { return ""; }
    }

    private static boolean vpnActive(Context c) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return true;
        }
        return false;
    }

    /** Certificates a person added by hand. One of these lets someone read your encrypted traffic. */
    private static JSONArray userCAs() {
        JSONArray out = new JSONArray();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidCAStore");
            ks.load(null);
            Enumeration<String> al = ks.aliases();
            while (al.hasMoreElements()) {
                String a = al.nextElement();
                if (!a.startsWith("user:")) continue;
                X509Certificate x = (X509Certificate) ks.getCertificate(a);
                out.put(x == null ? a : x.getSubjectX500Principal().getName());
            }
        } catch (Exception ignored) { }
        return out;
    }
}
