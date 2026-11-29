package com.dpapag77.nightjar;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import org.json.JSONObject;

public class MainActivity extends Activity {
    static final int REQ_WEBCAM = 900;
    static final int REQ_FILE = 901;
    private android.webkit.ValueCallback<android.net.Uri[]> fileCb;

    private WebView web;
    private NativeBridge bridge;
    private PermissionRequest pendingWebPerm;
    private String pendingShare;
    private boolean pageReady;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);
        Web.configure(web, Web.loader(this));
        bridge = new NativeBridge(this, web, this);
        web.addJavascriptInterface(bridge, "NativeHost");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                runOnUiThread(() -> handleWebPermission(r));
            }

            @Override
            public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<android.net.Uri[]> cb, FileChooserParams params) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try { startActivityForResult(pick, REQ_FILE); }
                catch (Exception e) { fileCb = null; cb.onReceiveValue(null); return false; }
                return true;
            }

            @Override
            public void onProgressChanged(WebView v, int p) {
                if (p == 100 && !pageReady) {
                    pageReady = true;
                    flushShare();
                }
            }
        });
        String url = Web.START_URL;
        String tab = getIntent() == null ? null : getIntent().getStringExtra("tab");
        if ("watch".equals(tab) || "sweep".equals(tab)) url += "#" + tab;
        captureShare(getIntent());
        web.loadUrl(url);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String tab = intent.getStringExtra("tab");
        if ("watch".equals(tab) || "sweep".equals(tab)) {
            web.evaluateJavascript("location.hash='" + tab + "'", null);
        }
        captureShare(intent);
        flushShare();
    }

    private void captureShare(Intent i) {
        if (i != null && Intent.ACTION_SEND.equals(i.getAction())) {
            String t = i.getStringExtra(Intent.EXTRA_TEXT);
            if (t != null && !t.trim().isEmpty()) pendingShare = t.trim();
        }
    }

    private void flushShare() {
        if (pendingShare == null || !pageReady) return;
        String js = "window.njShared&&window.njShared(" + JSONObject.quote(pendingShare) + ")";
        pendingShare = null;
        web.evaluateJavascript(js, null);
    }

    private void handleWebPermission(PermissionRequest r) {
        boolean wantsCam = false;
        for (String s : r.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(s)) wantsCam = true;
        }
        if (!wantsCam) { r.deny(); return; }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            pendingWebPerm = r;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_WEBCAM);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == REQ_WEBCAM) {
            if (pendingWebPerm != null) {
                boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
                if (ok) pendingWebPerm.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                else pendingWebPerm.deny();
                pendingWebPerm = null;
            }
            return;
        }
        bridge.onPermResult(code);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE && fileCb != null) {
            android.net.Uri u = (res == RESULT_OK && data != null) ? data.getData() : null;
            fileCb.onReceiveValue(u == null ? null : new android.net.Uri[]{u});
            fileCb = null;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.njBack?String(njBack()):'false'", v -> {
            if (!"\"true\"".equals(v)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        bridge.stopMag();
    }

    @Override
    protected void onDestroy() {
        bridge.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
