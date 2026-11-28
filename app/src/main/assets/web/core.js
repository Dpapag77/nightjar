'use strict';
/* Nightjar core: native bridge, hashing, storage, small helpers. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const BG = new URLSearchParams(location.search).has('bg');
const IS_WEB = !!(window.NativeHost && window.NativeHost.web);

/* ---------- native bridge ---------- */
const N = {
  seq: 0, pend: {}, subs: {},
  call(method, args = {}) {
    return new Promise((res, rej) => {
      if (!window.NativeHost) return rej(new Error('Native layer missing'));
      const id = 'c' + (++N.seq);
      N.pend[id] = { res, rej };
      try { window.NativeHost.call(method, JSON.stringify(args), id); }
      catch (e) { delete N.pend[id]; rej(e); }
    });
  },
  on(evt, fn) { (N.subs[evt] ||= new Set()).add(fn); return () => N.subs[evt].delete(fn); }
};
window.__nj_cb = (id, s) => {
  const p = N.pend[id]; if (!p) return; delete N.pend[id];
  let r; try { r = JSON.parse(s); } catch (e) { return p.rej(new Error('Bad reply from phone')); }
  r.ok ? p.res(r.data) : p.rej(new Error(r.error || 'Failed'));
};
window.__nj_evt = (evt, s) => {
  let d; try { d = JSON.parse(s); } catch (e) { return; }
  N.subs[evt]?.forEach(f => { try { f(d); } catch (e) { console.error(e); } });
};

/** Fetch through the phone (no CORS limits). Returns {status, url, headers, body, cert, chain, ms}. */
const http = (url, opts = {}) => N.call('http', { url, ...opts });

/* ---------- SHA-256 (pure JS so it works in any context) ---------- */
const sha256 = (() => {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  return str => {
    const msg = new TextEncoder().encode(String(str));
    const l = msg.length, nBlocks = ((l + 9 + 63) >> 6);
    const w8 = new Uint8Array(nBlocks * 64); w8.set(msg); w8[l] = 0x80;
    const dv = new DataView(w8.buffer);
    dv.setUint32(w8.length - 4, (l * 8) >>> 0); dv.setUint32(w8.length - 8, Math.floor(l / 0x20000000));
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    for (let b = 0; b < nBlocks; b++) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(b * 64 + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, bb, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
  };
})();

/* ---------- storage ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('nj.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) {
    try { localStorage.setItem('nj.' + k, JSON.stringify(v)); return true; }
    catch (e) {
      // Storage full: drop the oldest cases and try once more.
      const cs = store.get('cases', []);
      if (k !== 'cases' && cs.length > 3) { localStorage.setItem('nj.cases', JSON.stringify(cs.slice(0, Math.ceil(cs.length / 2)))); }
      else if (k === 'cases' && Array.isArray(v) && v.length > 3) v.length = Math.ceil(v.length / 2);
      try { localStorage.setItem('nj.' + k, JSON.stringify(v)); toast('Storage was full, removed oldest cases'); return true; }
      catch (e2) { toast('Phone storage for Nightjar is full'); return false; }
    }
  }
};

/* ---------- formatting ---------- */
const fmtDate = t => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? String(t) : d.toISOString().slice(0, 10); };
const fmtTime = t => { const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const ago = t => {
  const s = Math.round((Date.now() - new Date(t).getTime()) / 1000);
  if (!isFinite(s)) return '—';
  if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' d ago';
};
const daysBetween = (a, b = Date.now()) => Math.floor((new Date(b) - new Date(a)) / 86400000);
const plural = (n, w, p = w + 's') => n + ' ' + (n === 1 ? w : p);
const hostOf = u => { try { return new URL(u).hostname; } catch (e) { return u; } };
const short = (s, n = 26) => (s = String(s ?? '')).length > n ? s.slice(0, n - 1) + '…' : s;

/** Run fn over items with at most n at a time. */
async function pool(items, n, fn, onTick) {
  let i = 0, done = 0; const out = new Array(items.length);
  const worker = async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: e.message }; }
      done++; onTick && onTick(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/* ---------- ui helpers (no-ops in background mode) ---------- */
let toastT;
function toast(msg) {
  if (BG) return; const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
function openSheet(html, onMount) {
  // Fresh element every time so click handlers from an earlier sheet can never fire again.
  const old = $('#sheet'), sh = old.cloneNode(false); old.replaceWith(sh);
  sh.innerHTML = '<div class="grab"></div>' + html;
  sh.classList.remove('hidden'); $('#scrim').classList.remove('hidden');
  onMount && onMount(sh);
}
function closeSheet() { const old = $('#sheet'), sh = old.cloneNode(false); old.replaceWith(sh); sh.classList.add('hidden'); $('#scrim').classList.add('hidden'); }
const sheetOpen = () => !$('#sheet').classList.contains('hidden');
function copy(text) {
  const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Copied'); } catch (e) { toast('Could not copy'); }
  ta.remove();
}
function confirmSheet(title, body, okLabel = 'Delete') {
  return new Promise(res => {
    openSheet(`<h3>${esc(title)}</h3><p class="mute">${esc(body)}</p>
      <div class="row end"><button class="btn ghost" data-a="no">Cancel</button><button class="btn danger" data-a="yes">${esc(okLabel)}</button></div>`,
    sh => sh.addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; closeSheet(); res(a === 'yes'); }));
  });
}
const ICON = {
  empty: '<svg viewBox="0 0 24 24" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
  ext: '↗'
};

/** Friendly text for the native layer's error codes, plus a settings shortcut. */
const NATIVE_ERRORS = {
  needs_location: ['Nightjar needs location permission to see Wi-Fi networks (Android rule).', null],
  location_off: ['Turn on Location — Android hides Wi-Fi and Bluetooth scans while it is off.', 'location'],
  wifi_off: ['Wi-Fi is off. Turn it on to scan.', 'wifi'],
  bluetooth_off: ['Bluetooth is off. Turn it on to scan.', 'bluetooth'],
  needs_bluetooth: ['Nightjar needs the Nearby devices permission to scan Bluetooth.', null],
  not_on_wifi: ['Connect to the Wi-Fi network you want to check (for example the rental’s Wi-Fi).', 'wifi'],
  web_unsupported: ['Browsers can’t reach phone hardware for this — it needs the Nightjar Android app.', null],
  needs_relay: ['This site doesn’t let browsers look at it directly. Turn on the Nightjar relay in Settings (⚙) to check it.', null]
};
function nativeErrorHtml(err) {
  const m = NATIVE_ERRORS[err.message];
  if (!m) return `<div class="flag high"><b>ERROR</b><span>${esc(err.message)}</span></div>`;
  return `<div class="flag med"><b>NEEDS</b><span>${esc(m[0])}${m[1] ? ` <button class="btn sm" data-open="${m[1]}">Open settings</button>` : ''}</span></div>`;
}
document.addEventListener('click', e => {
  const o = e.target.closest('[data-open]'); if (o) N.call('open', { target: o.dataset.open, pkg: o.dataset.pkg || '' }).catch(() => {});
});

async function ensurePerm(group) {
  let s = await N.call('perm', { group });
  if (!s.granted) s = await N.call('requestPerm', { group });
  return s;
}
