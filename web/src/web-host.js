/* Nightjar for the web: a browser stand-in for the Android NativeHost.
   Network lookups go straight to sources that allow browsers (CORS), or through the
   optional Nightjar relay for everything else. Phone hardware features answer "web_unsupported". */
(function () {
  'use strict';
  const RELAY_KEY = 'nj.relay', TOKEN_KEY = 'nj.relayToken';
  const sameOriginRelay = new URL('api/fetch', location.href).href;
  const ls = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || '""'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return ''; } };
  let probe = null;
  async function relayUrl() {
    const custom = ls(RELAY_KEY); if (custom) return custom;
    if (probe === null) {
      probe = fetch(sameOriginRelay + '?ping=1', { cache: 'no-store' })
        .then(r => r.ok ? r.json() : null).then(j => (j && j.nightjarRelay ? sameOriginRelay : '')).catch(() => '');
    }
    return probe;
  }
  window.__njRelay = {
    url: relayUrl, sameOrigin: sameOriginRelay,
    get custom() { return ls(RELAY_KEY); }, get token() { return ls(TOKEN_KEY); },
    set(url, token) { ls(RELAY_KEY, (url || '').trim()); ls(TOKEN_KEY, (token || '').trim()); probe = null; },
    async test() { const u = await relayUrl(); if (!u) return null; const r = await fetch(u + '?ping=1', { cache: 'no-store', headers: tokenHeader() }); const j = await r.json(); if (!j.nightjarRelay) throw new Error('Not a Nightjar relay'); return j; }
  };
  const tokenHeader = () => { const t = ls(TOKEN_KEY); return t ? { 'x-nightjar-token': t } : {}; };
  const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unsupported = () => { throw new Error('web_unsupported'); };
  const CORS_OK = /(^|\.)(dns\.google|rdap\.org|ipinfo\.io|stat\.ripe\.net|archive\.org|api\.xposedornot\.com|api\.pwnedpasswords\.com|raw\.githubusercontent\.com|api\.certspotter\.com|unshorten\.me)$/;

  async function viaRelay(relay, a) {
    const res = await fetch(relay, { method: 'POST', headers: { 'content-type': 'application/json', ...tokenHeader() }, body: JSON.stringify(a) });
    let j; try { j = await res.json(); } catch (e) { throw new Error('Relay answered ' + res.status); }
    if (j.error) throw new Error(j.error);
    return j;
  }
  async function httpCall(a) {
    const relay = await relayUrl();
    let host = ''; try { host = new URL(a.url).hostname; } catch (e) { }
    // Sources that allow browsers go direct (faster, no relay load); everything else uses the relay.
    if (relay && CORS_OK.test(host) && !a.binary) {
      try { return await direct(a); } catch (e) { return viaRelay(relay, a); }
    }
    if (relay) return viaRelay(relay, a);
    return direct(a);
  }
  async function direct(a) {
    // Direct from the browser. Works for sources that send CORS headers; anything else needs the relay.
    if (location.protocol === 'https:' && /^http:/i.test(a.url)) throw new Error('needs_relay');
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), a.timeout || 15000), t0 = performance.now();
    let res;
    try {
      res = await fetch(a.url, { method: a.method || 'GET', headers: { Accept: a.accept || '*/*', ...(a.headers || {}) }, signal: ctl.signal,
        redirect: 'follow', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch (e) {
      clearTimeout(t);
      if (e.name === 'AbortError') throw new Error('Timed out');
      // These sources allow browsers, so a failure means they're busy, rate-limiting or offline — not blocked.
      if (CORS_OK.test(new URL(a.url).hostname)) throw new Error(`${new URL(a.url).hostname} didn’t answer (busy, rate-limited or you’re offline) — try again shortly`);
      throw new Error('needs_relay');
    }
    const buf = await res.arrayBuffer(); clearTimeout(t);
    const max = a.maxBytes || 400000, slice = buf.slice(0, max), headers = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return {
      status: res.status, url: res.url || a.url, headers, contentType: headers['content-type'] || '',
      body: a.binary ? b64(slice) : new TextDecoder().decode(slice), truncated: buf.byteLength > max, cert: null,
      chain: res.redirected ? [{ url: a.url, status: 302, location: res.url }, { url: res.url, status: res.status }] : [{ url: a.url, status: res.status }],
      ms: Math.round(performance.now() - t0), direct: true
    };
  }

  let mag = null, wake = null, printFrame = null;
  const emit = (e, d) => window.__nj_evt && window.__nj_evt(e, JSON.stringify(d));
  const H = {
    http: httpCall,
    perm: async a => {
      if (a.group === 'notifications') return { granted: 'Notification' in window && Notification.permission === 'granted' };
      return { granted: true, locationOn: true, hasBluetooth: false, bluetoothOn: true };
    },
    requestPerm: async a => {
      if (a.group === 'notifications') { if (!('Notification' in window)) return { granted: false }; return { granted: (await Notification.requestPermission()) === 'granted' }; }
      return H.perm(a);
    },
    wifiScan: unsupported, lanScan: unsupported, bleScan: unsupported, audit: unsupported, netInfo: unsupported, resolve: unsupported, ports: unsupported,
    magStart: async () => {
      if (!('Magnetometer' in window)) unsupported();
      mag = new window.Magnetometer({ frequency: 12 });
      mag.addEventListener('reading', () => { const { x, y, z } = mag; emit('mag', { x, y, z, m: Math.hypot(x, y, z) }); });
      mag.addEventListener('error', e => { emit('magError', { error: e.error && e.error.name }); });
      mag.start(); return true;
    },
    magStop: async () => { if (mag) { mag.stop(); mag = null; } return true; },
    location: () => new Promise(res => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: p.timestamp }), () => res(null), { timeout: 8000, maximumAge: 60000 });
    }),
    keepAwake: async a => { try { if (a.on && navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); else if (wake) { await wake.release(); wake = null; } } catch (e) { } return true; },
    buzz: async a => { try { navigator.vibrate && navigator.vibrate({ alert: [60, 70, 60, 70, 140], done: [30, 60, 50] }[a.kind] || 12); } catch (e) { } return true; },
    notify: async a => {
      if ('Notification' in window && Notification.permission === 'granted') {
        try { const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (reg) reg.showNotification(a.title, { body: a.body, icon: 'icon-192.png', badge: 'icon-192.png' }); else new Notification(a.title, { body: a.body, icon: 'icon-192.png' }); } catch (e) { }
      }
      return true;
    },
    print: async a => {
      printFrame && printFrame.remove();
      printFrame = document.createElement('iframe');
      Object.assign(printFrame.style, { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' });
      printFrame.srcdoc = a.html; document.body.appendChild(printFrame);
      await new Promise(r => { printFrame.onload = r; });
      printFrame.contentWindow.focus(); printFrame.contentWindow.print(); return true;
    },
    share: async a => {
      if (navigator.share) { try { await navigator.share({ title: a.subject, text: a.text }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
      const blob = new Blob([a.text], { type: 'application/json' }); download(blob, 'nightjar-case.json'); return true;
    },
    shareImage: async a => {
      const blob = await (await fetch(a.png)).blob(), file = new File([blob], 'nightjar-check.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: a.text }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
      download(blob, 'nightjar-check.png'); return true;
    },
    open: async () => false,
    schedule: async () => false,
    widget: async () => true,
    bgDone: async () => true,
    info: async () => ({ version: '1.3', sdk: 0, model: navigator.userAgent, native: false, web: true })
  };
  function download(blob, name) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }

  window.NativeHost = {
    web: true,
    call(m, args, id) {
      let a = {}; try { a = JSON.parse(args || '{}'); } catch (e) { }
      const f = H[m];
      Promise.resolve().then(() => (f ? f(a) : Promise.reject(new Error('Unknown method: ' + m))))
        .then(d => window.__nj_cb(id, JSON.stringify({ ok: true, data: d === undefined ? null : d })),
          e => window.__nj_cb(id, JSON.stringify({ ok: false, error: (e && e.message) || 'Failed' })));
    }
  };
})();
