// Fake NativeHost for desktop testing. Network calls are real (via devserver); radios/apps are fixtures.
(function () {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const emit = (e, d) => window.__nj_evt && window.__nj_evt(e, JSON.stringify(d));
  window.__calls = [];
  let magT = null;
  const FIX = {
    wifi: { fresh: true, connected: { ssid: '"Airbnb Guest"', bssid: '00:11:22:33:44:55', rssi: -48 }, networks: [
      { ssid: 'Airbnb Guest', bssid: '00:11:22:33:44:55', level: -45, freq: 2437, caps: '[WPA2-PSK-CCMP]' },
      { ssid: 'HDcam_7F21A0', bssid: 'a0:9f:10:7f:21:a0', level: -41, freq: 2412, caps: '[ESS]' },
      { ssid: '', bssid: 'de:ad:be:ef:00:01', level: -52, freq: 2462, caps: '[WPA2-PSK]' },
      { ssid: 'NETGEAR42', bssid: '10:da:43:aa:bb:cc', level: -71, freq: 5180, caps: '[WPA2-PSK]' },
      { ssid: 'xfinitywifi', bssid: '22:da:43:aa:bb:cd', level: -80, freq: 2437, caps: '[ESS]' }] },
    lan: { self: '192.168.1.23', gateway: '192.168.1.1', prefix: 24, scanned: 253, hosts: [
      { ip: '192.168.1.1', ports: [80, 443], name: 'router.lan', http: { port: 80, status: 200, title: 'NETGEAR Router' } },
      { ip: '192.168.1.37', ports: [80, 554, 8899], http: { port: 80, status: 401, server: 'uc-httpd 1.0.0', realm: 'Basic realm="IPCamera"' } },
      { ip: '192.168.1.40', ports: [8000], name: 'android-7f2a.lan' },
      { ip: '192.168.1.52', ports: [6668], name: 'ESP_3A9C1D.lan' },
      { ip: '192.168.1.60', ports: [8080], http: { port: 8080, status: 200, title: 'Kodi' } }] },
    ble: { seconds: 15, devices: [
      { addr: '5E:11:22:33:44:55', rssi: -58, hits: 14, mfg: { '004C': '1219003A8B' } },
      { addr: '6A:11:22:33:44:56', rssi: -66, hits: 9, serviceData: { FD5A: '0101' }, services: ['FD5A'] },
      { addr: '7B:11:22:33:44:57', rssi: -80, hits: 3, name: 'JBL Flip 5' },
      { addr: '7C:11:22:33:44:58', rssi: -49, hits: 21, name: 'MiniCam-A9' },
      { addr: '7D:11:22:33:44:59', rssi: -90, hits: 1, mfg: { '0006': '0109' } }] },
    audit: { device: { model: 'Google Pixel 11', android: '17', sdk: 37, patch: '2026-04-05', adb: true, devOptions: true, vpn: false, userCAs: ['CN=Corp Proxy Root, O=Unknown'] }, apps: [
      { pkg: 'com.thetruth', label: 'System Service', system: false, installer: null, launcher: false, accessibility: true, notifListener: true, deviceAdmin: true, granted: ['RECORD_AUDIO', 'READ_SMS', 'ACCESS_FINE_LOCATION'], special: ['SYSTEM_ALERT_WINDOW', 'RECEIVE_BOOT_COMPLETED'], cert: 'AAAA', installed: Date.now() - 9 * 864e5, updated: Date.now(), targetSdk: 28 },
      { pkg: 'com.lastpass.lpandroid', label: 'LastPass', system: false, installer: 'com.android.vending', launcher: true, accessibility: true, notifListener: false, deviceAdmin: false, granted: ['CAMERA'], special: [], cert: 'BBBB', installed: Date.now() - 400 * 864e5, updated: Date.now(), targetSdk: 35 },
      { pkg: 'com.whatsapp', label: 'WhatsApp', system: false, installer: 'com.android.vending', launcher: true, accessibility: false, notifListener: false, deviceAdmin: false, granted: ['CAMERA', 'RECORD_AUDIO', 'READ_CONTACTS'], special: ['RECEIVE_BOOT_COMPLETED'], cert: 'CCCC', installed: Date.now() - 900 * 864e5, updated: Date.now(), targetSdk: 35 },
      { pkg: 'com.example.sideloadrec', label: 'Call Recorder Pro', system: false, installer: 'com.google.android.packageinstaller', launcher: true, accessibility: false, notifListener: false, deviceAdmin: false, granted: ['RECORD_AUDIO', 'READ_CALL_LOG'], special: [], cert: 'DDDD', installed: Date.now() - 30 * 864e5, updated: Date.now(), targetSdk: 30 },
      { pkg: 'com.pushbullet.android', label: 'Pushbullet', system: false, installer: 'com.android.vending', launcher: true, accessibility: false, notifListener: true, deviceAdmin: false, granted: [], special: [], cert: 'EEEE', installed: Date.now() - 50 * 864e5, updated: Date.now(), targetSdk: 34 }] }
  };
  async function handle(m, a) {
    switch (m) {
      case 'http': {
        const r = await fetch('/proxy', { method: 'POST', body: JSON.stringify(a) }); const j = await r.json();
        if (j.error) throw new Error(j.error); return j;
      }
      case 'perm': case 'requestPerm': return { granted: true, locationOn: true, hasBluetooth: true, bluetoothOn: true };
      case 'wifiScan': await sleep(600); if (window.__wifiErr) throw new Error(window.__wifiErr); return FIX.wifi;
      case 'lanScan': for (let d = 16; d <= 254; d += 16) { emit('lan', { done: Math.min(d, 253), total: 253 }); await sleep(60); } return FIX.lan;
      case 'bleScan': await sleep(a.seconds * 120); return FIX.ble;
      case 'magStart': { let t = 0; clearInterval(magT); magT = setInterval(() => { t++; const spike = (t > 30 && t < 45) ? 55 : 0; const m = 48 + Math.sin(t / 5) * 1.5 + spike; emit('mag', { x: m * .6, y: m * .5, z: m * .62, m }); }, 80); return true; }
      case 'magStop': clearInterval(magT); return true;
      case 'audit': await sleep(400); return FIX.audit;
      case 'print': window.__lastReport = a.html; window.__calls.push([m, a.title]); return true;
      case 'location': window.__locN = (window.__locN || 0) + 1; return { lat: 38.8913 + window.__locN * 0.004, lon: -121.2930, acc: 20, at: Date.now() };
      case 'buzz': window.__buzz = (window.__buzz || []).concat(a.kind); return true;
      case 'netInfo': return { connected: true, transport: 'wifi', validated: true, captive: false, vpn: false, dns: ['192.168.1.1'], gateway: '192.168.1.1', ip: '192.168.1.23', privateDnsActive: false, privateDnsMode: 'opportunistic', ssid: 'Starbucks WiFi', security: 'open', rssi: -55 };
      case 'resolve': { const out = {}; for (const n of a.names) { if (/^nj-/.test(n)) { out[n] = window.__nxHijack ? ['198.105.244.130'] : null; continue; } const r = await fetch('/proxy', { method: 'POST', body: JSON.stringify({ url: 'https://dns.google/resolve?name=' + n + '&type=A' }) }).then(r => r.json()); out[n] = (JSON.parse(r.body).Answer || []).filter(x => x.type === 1).map(x => x.data); } return out; }
      case 'ports': return { host: a.host, open: [23, 53, 80] };
      case 'shareImage': window.__card = a.png.length; window.__calls.push([m, a.text]); return true;
      case 'widget': window.__widget = a; return true;
      case 'info': return { version: '1.0', sdk: 35, model: 'dev', native: false };
      case 'guardState': return window.__guard || { on: false, scans: 0, trackers: [] };
      case 'guardStart': window.__calls.push([m, a]); window.__guard = { on: true, started: Date.now(), until: Date.now() + a.hours * 3600e3, scans: 7, lastScan: Date.now() - 50e3, hasFix: true, error: '', trackers: [
        { addr: '5E:11:22:33:44:55', label: 'Apple Find My tag (AirTag or Find My accessory)', first: Date.now() - 16 * 6e4, last: Date.now() - 50e3, sightings: 6, moved: 2300, rssi: -61, state: 'following' },
        { addr: '6A:11:22:33:44:56', label: 'Samsung SmartTag', first: Date.now() - 4 * 6e4, last: Date.now() - 50e3, sightings: 2, moved: 0, rssi: -80, state: 'seen' }] }; return window.__guard;
      case 'guardStop': window.__calls.push([m, a]); window.__guard = { ...(window.__guard || {}), on: false }; return window.__guard;
      default: window.__calls.push([m, a]); return true;
    }
  }
  window.NativeHost = {
    call(m, args, id) {
      handle(m, JSON.parse(args)).then(d => window.__nj_cb(id, JSON.stringify({ ok: true, data: d })), e => window.__nj_cb(id, JSON.stringify({ ok: false, error: e.message })));
    }
  };
})();
