'use strict';
/* Nightjar tools: haptics, radar, QR scanner, tracker tailing, leaked-password check. */

const buzz = kind => N.call('buzz', { kind }).catch(() => {});

/* ---------- animated count-up ---------- */
function countUp(el, to, ms = 900) {
  if (!el) return; const t0 = performance.now();
  const f = t => { const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3); el.textContent = Math.round(to * e); if (p < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}

/* ---------- risk gauge ---------- */
const TONE_COLOR = { ok: '#a3d67f', info: '#8cc3e6', med: '#ff8a3d', high: '#ff5a4e' };
function gaugeHtml(r, size = 150) {
  const R = 60, C = Math.PI * R; // half circle
  return `<svg class="gauge" viewBox="0 0 150 92" width="${size}" style="--len:${C};--off:${C * (1 - r.score / 100)}">
    <path d="M15 80 A60 60 0 0 1 135 80" fill="none" stroke="#2b2f23" stroke-width="11" stroke-linecap="butt"/>
    <path class="arc" d="M15 80 A60 60 0 0 1 135 80" fill="none" stroke="${TONE_COLOR[r.tone]}" stroke-width="11" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>
    ${[0, 25, 50, 75, 100].map(v => { const a = Math.PI * (1 - v / 100); return `<line x1="${75 + Math.cos(a) * 49}" y1="${80 - Math.sin(a) * 49}" x2="${75 + Math.cos(a) * 44}" y2="${80 - Math.sin(a) * 44}" stroke="#6c6857" stroke-width="1.5"/>`; }).join('')}
    <text x="75" y="76" text-anchor="middle" class="gnum" fill="${TONE_COLOR[r.tone]}" data-count="${r.score}">0</text>
  </svg>`;
}

/* ---------- radar ---------- */
let radarRAF = null;
function startRadar(canvas, blips) {
  cancelAnimationFrame(radarRAF);
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const size = () => { canvas.width = canvas.clientWidth * dpr; canvas.height = canvas.clientHeight * dpr; };
  size();
  const t0 = performance.now();
  const pts = blips.map((b, i) => {
    let h = 0; for (const ch of b.key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { ...b, a: (h % 360) * Math.PI / 180, r: 0.25 + (b.dist ?? ((h >> 8) % 70) / 100) * 0.7, lit: 0 };
  });
  const frame = now => {
    if (!canvas.isConnected) return;
    if (canvas.width !== canvas.clientWidth * dpr) size();
    const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 6 * dpr;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,179,71,.16)'; ctx.lineWidth = dpr;
    for (let i = 1; i <= 4; i++) { ctx.beginPath(); ctx.arc(cx, cy, R * i / 4, 0, 7); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    const ang = ((now - t0) / 3200 * Math.PI * 2) % (Math.PI * 2);
    // beam: fading wedge behind the leading edge
    for (let i = 0; i < 40; i++) {
      const a0 = ang - i * 0.018;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, a0 - 0.018, a0); ctx.closePath();
      ctx.fillStyle = `rgba(255,179,71,${0.22 * (1 - i / 40)})`; ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,208,138,.9)'; ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R); ctx.stroke();
    pts.forEach(p => {
      const d = ((ang - p.a) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      if (d < 0.08) p.lit = 1; else p.lit *= 0.985;
      const x = cx + Math.cos(p.a) * p.r * R, y = cy + Math.sin(p.a) * p.r * R;
      const col = TONE_COLOR[p.tone] || '#ffb347';
      ctx.globalAlpha = 0.25 + 0.75 * p.lit;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, (2.5 + 2.5 * p.lit) * dpr, 0, 7); ctx.fill();
      if (p.lit > 0.3) { ctx.strokeStyle = col; ctx.lineWidth = dpr; ctx.beginPath(); ctx.arc(x, y, (6 + 10 * (1 - p.lit)) * dpr, 0, 7); ctx.stroke(); }
      ctx.globalAlpha = 1;
    });
    ctx.fillStyle = '#ffb347'; ctx.beginPath(); ctx.arc(cx, cy, 3 * dpr, 0, 7); ctx.fill();
    radarRAF = requestAnimationFrame(frame);
  };
  radarRAF = requestAnimationFrame(frame);
}

/* ---------- QR scanner ---------- */
let jsqrLoading = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve();
  return jsqrLoading ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jsqr.js'; s.onload = res; s.onerror = () => rej(new Error('QR reader missing')); document.head.appendChild(s); });
}
let qrStream = null, qrTimer = null;
function closeScanner() { clearInterval(qrTimer); qrTimer = null; if (qrStream) qrStream.getTracks().forEach(t => t.stop()); qrStream = null; $('#scanner')?.remove(); }
const scannerOpen = () => !!$('#scanner');

async function openScanner() {
  closeScanner();
  const el = document.createElement('div'); el.id = 'scanner'; el.className = 'scanner';
  el.innerHTML = `<video playsinline muted autoplay></video><div class="qrframe"><i></i><i></i><i></i><i></i><b></b></div>
    <div class="qrtop"><span class="kicker">Scan a QR code</span><button class="btn sm" id="qrClose">Close</button></div>
    <div class="qrbot"><p class="small" id="qrMsg">Point at a QR code — on a parking meter, flyer, menu or letter.</p>
    <label class="btn block">From a screenshot or photo<input type="file" accept="image/*" id="qrFile" hidden></label></div>`;
  document.body.appendChild(el);
  $('#qrClose').onclick = closeScanner;
  $('#qrFile').onchange = e => { const f = e.target.files[0]; if (f) decodeImageFile(f); };
  try {
    await loadJsQR();
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    const v = el.querySelector('video'); v.srcObject = qrStream; await v.play().catch(() => {});
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    qrTimer = setInterval(() => {
      if (!v.videoWidth) return;
      const s = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
      cv.width = v.videoWidth * s; cv.height = v.videoHeight * s; cx.drawImage(v, 0, 0, cv.width, cv.height);
      const r = window.jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'attemptBoth' });
      if (r && r.data) { buzz('done'); closeScanner(); handleQR(r.data); }
    }, 220);
  } catch (e) {
    const m = $('#qrMsg'); if (m) m.textContent = (e.name === 'NotAllowedError' ? 'Camera permission denied.' : e.message) + ' You can still pick a screenshot below.';
  }
}
async function decodeImageFile(file) {
  try {
    await loadJsQR();
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not open that image')); i.src = url; });
    const s = Math.min(1, 1600 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas'); cv.width = img.width * s; cv.height = img.height * s;
    const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
    const r = window.jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'attemptBoth' });
    if (!r) { const m = $('#qrMsg'); if (m) m.textContent = 'No QR code found in that image. Try cropping closer to the code.'; else toast('No QR code found in that image'); return; }
    buzz('done'); closeScanner(); handleQR(r.data);
  } catch (e) { toast(e.message); }
}

/** Explain what a QR code really contains, then offer the right next step. */
function parseQR(text) {
  const t = text.trim();
  if (/^WIFI:/i.test(t)) {
    const get = k => (t.match(new RegExp('[;:]' + k + ':((?:\\\\.|[^;])*)', 'i')) || [])[1]?.replace(/\\(.)/g, '$1') || '';
    const sec = get('T') || 'nopass';
    return { kind: 'wifi', title: 'Wi-Fi login', rows: [['Network', get('S')], ['Security', sec === 'nopass' ? 'Open — no password' : sec], ['Password', get('P') ? '•'.repeat(Math.min(12, get('P').length)) : '—'], ['Hidden', /H:true/i.test(t) ? 'yes' : 'no']],
      warn: sec === 'nopass' ? 'Open network: anyone nearby can see unencrypted traffic.' : /WEP/i.test(sec) ? 'WEP is broken encryption — treat this network as open.' : null };
  }
  if (/^(mailto:|MATMSG:)/i.test(t)) { const e = (t.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0]; return { kind: 'email', title: 'Email', target: e && parseTarget(e), rows: [['Address', e || t]] }; }
  if (/^(tel:|sms:|smsto:)/i.test(t)) return { kind: 'phone', title: 'Phone number', rows: [['Number', t.replace(/^(tel|sms|smsto):/i, '')]], warn: 'Scam QR codes sometimes dial premium numbers or pre-fill texts. Check the number before calling.' };
  if (/^(bitcoin|ethereum|litecoin|monero|solana|tron):/i.test(t)) return { kind: 'crypto', title: 'Crypto payment request', rows: [['Request', t]], warn: 'A QR code that asks for crypto is a common scam. Real parking, utility and government bills never take crypto.' };
  const target = parseTarget(t);
  if (target) return { kind: target.kind, title: KIND_LABEL[target.kind], target, rows: [['Contains', t]] };
  return { kind: 'text', title: 'Text', rows: [['Contains', t]] };
}
function handleQR(text) {
  const q = parseQR(text);
  openSheet(`<div class="kicker">QR code · ${esc(q.title)}</div>
    <dl class="kv" style="margin-top:10px">${q.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono">${esc(v)}</dd>`).join('')}</dl>
    ${q.warn ? `<div class="flag med" style="margin-top:12px"><b>NOTE</b><span>${esc(q.warn)}</span></div>` : ''}
    <div class="row" style="margin-top:14px">
      ${q.target ? '<button class="btn primary" data-a="pivot">Investigate before opening</button>' : ''}
      <button class="btn" data-a="copy">Copy</button><button class="btn ghost" data-a="again">Scan another</button></div>
    <p class="small dim" style="margin-top:10px">Nothing was opened. Nightjar only read the code.</p>`,
  sh => sh.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'pivot') { closeSheet(); go('pivot'); startPivot(q.target, null, 'Came from a QR code'); }
    if (a === 'copy') copy(text);
    if (a === 'again') { closeSheet(); openScanner(); }
  }));
}

/* ---------- tracker tailing ---------- */
const TAIL_GAP = 10 * 60 * 1000; // seen again 10+ minutes later = sticking around
function metres(a, b) {
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Record trackers from one Bluetooth scan; returns the ones that now look like they follow you. */
function recordTrackers(trackers, loc) {
  const now = Date.now();
  const db = store.get('trk', {});
  for (const k of Object.keys(db)) if (now - db[k].last > 48 * 3600e3) delete db[k];
  const newlyFollowing = [];
  trackers.forEach(t => {
    const e = db[t.addr] || { label: t.cls[1], first: now, last: now, scans: [], places: [] };
    e.label = t.cls[1]; e.last = now; e.rssi = t.rssi;
    if (!e.scans.length || now - e.scans[e.scans.length - 1] > 45000) e.scans.push(now);
    e.scans = e.scans.slice(-60);
    if (loc && (!e.places.length || metres(e.places[e.places.length - 1], loc) > 50)) e.places.push({ lat: loc.lat, lon: loc.lon, t: now });
    e.places = e.places.slice(-30);
    const before = e.state;
    e.state = trackerState(e);
    if (e.state === 'following' && before !== 'following') newlyFollowing.push({ addr: t.addr, ...e });
    db[t.addr] = e;
  });
  store.set('trk', db);
  return newlyFollowing;
}
function trackerState(e) {
  const span = e.last - e.first;
  let moved = 0; for (let i = 1; i < e.places.length; i++) moved = Math.max(moved, metres(e.places[0], e.places[i]));
  e.moved = Math.round(moved);
  if (span >= TAIL_GAP && e.scans.length >= 2 && moved > 300) return 'following';
  if (span >= TAIL_GAP && e.scans.length >= 2) return 'lingering';
  return 'seen';
}
function trackerHistory() {
  const db = store.get('trk', {});
  return Object.entries(db).map(([addr, e]) => ({ addr, ...e })).filter(e => Date.now() - e.last < 48 * 3600e3)
    .sort((a, b) => ({ following: 0, lingering: 1, seen: 2 }[a.state] - { following: 0, lingering: 1, seen: 2 }[b.state]) || b.last - a.last);
}

/* ---------- leaked password check (k-anonymity: only 5 hash characters leave the phone) ---------- */
async function sha1Hex(text) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
async function pwnedCount(password) {
  const h = await sha1Hex(password);
  const r = await http(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, timeout: 15000, maxBytes: 2000000 });
  if (r.status !== 200) throw new Error('Password service answered ' + r.status);
  const line = r.body.split(/\r?\n/).find(l => l.startsWith(h.slice(5) + ':'));
  return line ? parseInt(line.split(':')[1], 10) : 0;
}
