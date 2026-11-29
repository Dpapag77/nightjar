'use strict';
/* Nightjar Shadow Clock: estimate when a photo was taken from its shadows (chronolocation).
   Everything runs on the phone: sun position from the NOAA solar equations, photo date/GPS
   from the file's own EXIF block. Works in the Android app and the web app. */

/* ---------- sun position (NOAA, good to about 0.01° for 1800–2100) ---------- */
const RAD = Math.PI / 180, DEG = 180 / Math.PI;
function sunAt(ms, lat, lon) {
  const jd = ms / 864e5 + 2440587.5, T = (jd - 2451545) / 36525;
  const L0 = ((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  const om = 125.04 - 1934.136 * T;
  const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(om * RAD);
  const dec = Math.asin(Math.sin(eps * RAD) * Math.sin(lam * RAD));
  const y = Math.tan(eps * RAD / 2) ** 2;
  const eot = 4 * DEG * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD)
    - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  const utcMin = ((ms % 864e5) + 864e5) % 864e5 / 6e4;
  let ha = (((utcMin + eot + 4 * lon) % 1440 + 1440) % 1440) / 4 - 180;
  const la = lat * RAD, h = ha * RAD;
  const cosZ = Math.min(1, Math.max(-1, Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(h)));
  const el = 90 - Math.acos(cosZ) * DEG;
  const az = ((Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(la) - Math.tan(dec) * Math.cos(la)) * DEG + 180) % 360 + 360) % 360;
  return { el: el + refraction(el), az };
}
/** Atmospheric refraction in degrees (NOAA). Shadows follow the sun we see, not the geometric one. */
function refraction(el) {
  if (el > 85) return 0;
  const t = Math.tan(el * RAD);
  const s = el > 5 ? 58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5
    : el > -0.575 ? 1735 + el * (-518.2 + el * (103.4 + el * (-12.79 + el * 0.711))) : -20.774 / t;
  return s / 3600;
}

/** Times (ms) in [from, to) when the sun crosses elevation `el`, each tagged rising or setting. */
function crossings(el, lat, lon, from, to) {
  const out = [], step = 120000;
  let pt = from, pv = sunAt(pt, lat, lon).el - el;
  for (let t = from + step; t <= to; t += step) {
    const v = sunAt(t, lat, lon).el - el;
    if ((pv < 0) !== (v < 0)) {
      let a = pt, b = t, av = pv;
      for (let i = 0; i < 22; i++) { const m = (a + b) / 2, mv = sunAt(m, lat, lon).el - el; if ((av < 0) === (mv < 0)) { a = m; av = mv; } else b = m; }
      out.push({ t: (a + b) / 2, rising: pv < 0 });
    }
    pt = t; pv = v;
  }
  return out;
}
function dayPeak(lat, lon, from) {
  let best = { t: from, el: -90 };
  for (let t = from; t < from + 864e5; t += 300000) { const s = sunAt(t, lat, lon); if (s.el > best.el) best = { t, el: s.el }; }
  return best;
}

/* ---------- EXIF: date, time-zone offset and GPS from a JPEG ---------- */
function readExif(buf) {
  const v = new DataView(buf), out = {};
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return out;
  let p = 2;
  while (p + 4 < v.byteLength) {
    if (v.getUint8(p) !== 0xFF) break;
    const marker = v.getUint8(p + 1), len = v.getUint16(p + 2);
    if (marker === 0xE1 && v.getUint32(p + 4) === 0x45786966) { parseTiff(v, p + 10, out); break; }
    if (marker === 0xDA) break;
    p += 2 + len;
  }
  return out;
}
function parseTiff(v, base, out) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = o => v.getUint16(base + o, le), u32 = o => v.getUint32(base + o, le);
  const ascii = (off, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(base + off + i); if (!c) break; s += String.fromCharCode(c); } return s.trim(); };
  const ifd = off => {
    const tags = {}; if (off <= 0 || base + off + 2 > v.byteLength) return tags;
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12; if (base + e + 12 > v.byteLength) break;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] || 1) * count;
      const at = size > 4 ? u32(e + 8) : e + 8;
      try {
        if (type === 2) tags[tag] = ascii(at, count);
        else if (type === 3) tags[tag] = u16(at);
        else if (type === 4) tags[tag] = u32(at);
        else if (type === 5) tags[tag] = Array.from({ length: count }, (_, k) => u32(at + k * 8) / (u32(at + k * 8 + 4) || 1));
      } catch (err) { /* truncated file: skip this tag */ }
    }
    return tags;
  };
  const ifd0 = ifd(u32(4));
  const ex = ifd0[0x8769] ? ifd(ifd0[0x8769]) : {};
  const gps = ifd0[0x8825] ? ifd(ifd0[0x8825]) : {};
  const when = ex[0x9003] || ex[0x9004] || ifd0[0x0132];
  const m = when && when.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)(?::(\d\d))?/);
  if (m) out.local = { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
  const off = ex[0x9011] || ex[0x9012] || ex[0x9010];
  if (off && /^[+-]\d\d:\d\d$/.test(off)) out.offset = off;
  const dms = a => Array.isArray(a) && a.length >= 3 ? a[0] + a[1] / 60 + a[2] / 3600 : null;
  const lat = dms(gps[2]), lon = dms(gps[4]);
  if (lat != null && lon != null && (lat || lon)) out.gps = { lat: gps[1] === 'S' ? -lat : lat, lon: gps[3] === 'W' ? -lon : lon };
  if (ifd0[0x0110]) out.camera = [ifd0[0x010F], ifd0[0x0110]].filter(Boolean).join(' ');
  return out;
}

/* ---------- small parsers and formatting ---------- */
const offMin = s => { const m = String(s || '').trim().match(/^(?:UTC|GMT)?\s*([+-−])?\s*(\d{1,2})(?::?(\d\d))?$/i); if (!m) return null; const v = (+m[2]) * 60 + (+(m[3] || 0)); return m[1] === '-' || m[1] === '−' ? -v : v; };
const offStr = min => (min < 0 ? '-' : '+') + String(Math.floor(Math.abs(min) / 60)).padStart(2, '0') + ':' + String(Math.abs(min) % 60).padStart(2, '0');
const hhmm = (ms, off) => new Date(ms + off * 6e4).toISOString().slice(11, 16);
const parseLatLon = s => { const m = String(s || '').match(/(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)/); if (!m) return null; const lat = +m[1], lon = +m[2]; return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null; };
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const COMPASS_NAME = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
const toCompass = deg => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const angDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; };
const durTxt = min => { min = Math.round(Math.abs(min)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ' ' + (min % 60) + ' min' : ''}`; };

/* ---------- the calculation ---------- */
/**
 * in: { lat, lon, date 'YYYY-MM-DD', off (minutes east of UTC), height, shadow, tol (0..1),
 *       dir ('' or compass point the shadow points to), claim ('HH:MM' local, optional) }
 */
function shadowSolve(i) {
  const [Y, Mo, D] = i.date.split('-').map(Number);
  const from = Date.UTC(Y, Mo - 1, D) - i.off * 6e4, to = from + 864e5;
  const ratio = i.shadow / i.height;
  const el = Math.atan(1 / ratio) * DEG;
  const elHi = Math.atan(1 / (ratio * (1 - i.tol))) * DEG, elLo = Math.atan(1 / (ratio * (1 + i.tol))) * DEG;
  const peak = dayPeak(i.lat, i.lon, from);
  const r = { ratio, el, elLo, elHi, peak, from, off: i.off, cands: [], lat: i.lat, lon: i.lon };
  if (elLo > peak.el) { r.tooHigh = true; return r; }
  const mid = crossings(el, i.lat, i.lon, from, to);
  const lo = crossings(elLo, i.lat, i.lon, from, to), hi = crossings(Math.min(elHi, peak.el - 0.01), i.lat, i.lon, from, to);
  const near = (list, t, rising) => list.filter(c => c.rising === rising).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  for (const c of (mid.length ? mid : crossings(peak.el - 0.05, i.lat, i.lon, from, to))) {
    const a = near(lo, c.t, c.rising), b = near(hi, c.t, c.rising) || { t: peak.t };
    const t0 = Math.min(a ? a.t : c.t, b.t), t1 = Math.max(a ? a.t : c.t, b.t);
    const sun = sunAt(c.t, i.lat, i.lon);
    r.cands.push({ t: c.t, t0, t1, rising: c.rising, sunAz: sun.az, shadowAz: (sun.az + 180) % 360 });
  }
  if (i.dir) {
    const want = COMPASS.indexOf(i.dir) * 45;
    r.cands.forEach(c => { c.dirOff = angDiff(c.shadowAz, want); });
    const best = r.cands.slice().sort((a, b) => a.dirOff - b.dirOff)[0];
    if (best) { best.best = true; r.dirMismatch = best.dirOff > 60; }
  }
  if (i.claim && /^\d\d:\d\d$/.test(i.claim)) {
    const [hh, mm] = i.claim.split(':').map(Number);
    const t = from + (hh * 60 + mm) * 6e4, s = sunAt(t, i.lat, i.lon);
    const cl = { t, el: s.el, shadowAz: (s.az + 180) % 360, ratio: s.el > 0 ? 1 / Math.tan(s.el * RAD) : Infinity };
    cl.fits = s.el >= elLo - 0.5 && s.el <= elHi + 0.5;
    const cand = r.cands.slice().sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    if (cand) { cl.nearest = cand; cl.gapMin = (t < cand.t0 ? cand.t0 - t : t > cand.t1 ? t - cand.t1 : 0) / 6e4; }
    if (i.dir) cl.dirOff = angDiff(cl.shadowAz, COMPASS.indexOf(i.dir) * 45);
    r.claim = cl;
  }
  return r;
}

/* ---------- screen ---------- */
const SH = { img: null, url: '', w: 0, h: 0, pts: [], exif: null, place: '', date: '', off: '', dir: '', claim: '', height: '', shadow: '', typed: false, result: null, name: '' };

function openShadowClock() { S.pivot.view = 'shadow'; if (S.tab !== 'pivot') go('pivot'); else { enterAnim(); render(); window.scrollTo(0, 0); } }

function renderShadow() {
  if (!SH.date) SH.date = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  if (!SH.off) SH.off = offStr(-new Date(SH.date + 'T12:00:00').getTimezoneOffset());
  const x = SH.exif;
  view().innerHTML = `
    <div class="kicker">Chronolocation</div>
    <h1>Shadow clock.</h1>
    <p class="mute">Work out what time a photo was taken from the length of its shadows, or check a time someone claims. Needs the place and the date.</p>

    <div class="card"><div class="head"><h3>1 · Photo</h3><label class="btn sm">${SH.url ? 'Change' : 'Choose photo'}<input type="file" accept="image/*" id="shFile" hidden></label></div>
      ${SH.url ? `<p class="small mute">Tap the <b>foot</b> of something standing straight up, then its <b>top</b>, then the <b>tip of its shadow</b>.</p>
        <div class="shWrap"><canvas id="shCan"></canvas></div>
        <div class="row" style="margin-top:8px"><span class="small mono" id="shStep">${['Tap the foot of the object', 'Tap the top of the object', 'Tap the tip of its shadow', 'Measured from your taps'][Math.min(SH.pts.length, 3)]}</span>
          <span style="flex:1"></span><button class="btn sm ghost" id="shUndo" ${SH.pts.length ? '' : 'disabled'}>Undo</button></div>
        ${x ? exifHtml(x) : ''}`
      : '<p class="small mute">Optional. A photo lets you measure by tapping, and its file may carry the date, time and place it was taken. You can also skip it and type the lengths.</p>'}
    </div>

    <div class="card"><h3>2 · Shadow</h3>
      <div class="row2"><label class="field"><span>Object height</span><input id="shH" inputmode="decimal" placeholder="e.g. 1.8" value="${esc(SH.height)}"></label>
        <label class="field"><span>Shadow length</span><input id="shS" inputmode="decimal" placeholder="e.g. 2.4" value="${esc(SH.shadow)}"></label></div>
      <p class="small dim" style="margin-top:-4px">Any unit, as long as both match. ${SH.typed ? 'You typed these, so Nightjar allows ±5%.' : SH.pts.length === 3 ? 'Filled from your taps (in pixels), so Nightjar allows ±15%. Type real lengths if you know them.' : 'Taps on the photo fill these in.'}</p>
      <label class="field"><span>Shadow points towards (optional)</span><select id="shDir"><option value="">Don’t know</option>${COMPASS.map(c => `<option value="${c}" ${SH.dir === c ? 'selected' : ''}>${COMPASS_NAME[c]}</option>`).join('')}</select></label>
      <p class="small dim" style="margin-top:-4px">From a map or a known landmark. It tells morning from afternoon.</p></div>

    <div class="card"><h3>3 · Where and when</h3>
      <label class="field"><span>Place (latitude, longitude)</span><input id="shPlace" placeholder="e.g. 38.8977, -77.0365" value="${esc(SH.place)}" autocapitalize="off" spellcheck="false"></label>
      <div class="row" style="margin:-4px 0 10px">${x && x.gps ? '<button class="btn sm" id="shGps">Use photo’s GPS</button>' : ''}<button class="btn sm ghost" id="shHere">Use my location</button></div>
      <div class="row2"><label class="field"><span>Date</span><input id="shDate" type="date" value="${esc(SH.date)}"></label>
        <label class="field"><span>Time zone (UTC±)</span><input id="shOff" placeholder="+00:00" value="${esc(SH.off)}" autocapitalize="off"></label></div>
      <div id="shTzHint"></div>
      <label class="field"><span>Claimed time to check (optional)</span><input id="shClaim" type="time" value="${esc(SH.claim)}"></label></div>

    <button class="btn primary block" id="shGo">Work out the time</button>
    <div id="shOut">${SH.result ? resultHtml(SH.result) : ''}</div>
    <p class="note">Works best when the object stands straight up, the shadow falls on flat, level ground, and the photo looks at both from the side. Slopes, steps and tilted camera angles throw it off. Treat the answer as a range, not a timestamp.</p>`;
  bindShadow();
  if (SH.url) drawShadowCanvas();
  tzHint();
}

function exifHtml(x) {
  const bits = [];
  if (x.local) bits.push(`taken ${x.local.date} ${x.local.time}${x.offset ? ' (UTC' + x.offset + ')' : ' (time zone not recorded)'}`);
  if (x.gps) bits.push(`at ${x.gps.lat.toFixed(5)}, ${x.gps.lon.toFixed(5)}`);
  if (x.camera) bits.push(`on ${x.camera}`);
  if (!bits.length) return '<div class="flag info" style="margin-top:10px"><b>FILE</b><span>No date or location inside the file. Messaging apps and screenshots usually strip it, so enter the place and date yourself.</span></div>';
  return `<div class="flag info" style="margin-top:10px"><b>FILE</b><span>The file says it was ${esc(bits.join(' '))}. Anyone can edit this, so let the shadows check it.</span></div>`;
}

function bindShadow() {
  const sync = () => {
    SH.height = $('#shH').value.trim(); SH.shadow = $('#shS').value.trim(); SH.dir = $('#shDir').value;
    SH.place = $('#shPlace').value.trim(); SH.date = $('#shDate').value; SH.off = $('#shOff').value.trim(); SH.claim = $('#shClaim').value;
  };
  $$('#view input:not([type=file]), #view select').forEach(el => el.addEventListener('change', () => { sync(); if (el.id === 'shDate' || el.id === 'shPlace' || el.id === 'shOff') tzHint(); }));
  ['#shH', '#shS'].forEach(s => $(s).addEventListener('input', () => { SH.typed = true; sync(); }));
  $('#shFile').onchange = e => { const f = e.target.files && e.target.files[0]; if (f) loadShadowPhoto(f); };
  $('#shUndo') && ($('#shUndo').onclick = () => { SH.pts.pop(); renderShadow(); });
  $('#shGps') && ($('#shGps').onclick = () => { const g = SH.exif.gps; SH.place = `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}`; $('#shPlace').value = SH.place; tzHint(); });
  $('#shHere').onclick = async () => {
    await ensurePerm('location').catch(() => {});
    const l = await N.call('location').catch(() => null);
    if (!l) return toast('No location fix. Turn on Location, or type the place');
    SH.place = `${l.lat.toFixed(6)}, ${l.lon.toFixed(6)}`; $('#shPlace').value = SH.place; tzHint();
  };
  $('#shGo').onclick = () => { sync(); runShadow(); };
}

async function loadShadowPhoto(file) {
  try {
    const buf = await file.arrayBuffer();
    SH.exif = readExif(buf);
  } catch (e) { SH.exif = {}; }
  if (SH.url) URL.revokeObjectURL(SH.url);
  SH.url = URL.createObjectURL(file); SH.name = file.name || 'photo';
  const img = new Image();
  img.onload = () => {
    SH.img = img; SH.w = img.naturalWidth; SH.h = img.naturalHeight; SH.pts = []; SH.result = null;
    const x = SH.exif || {};
    if (x.gps) SH.place = `${x.gps.lat.toFixed(6)}, ${x.gps.lon.toFixed(6)}`;
    if (x.local) { SH.date = x.local.date; SH.claim = x.local.time; }
    if (x.offset) SH.off = x.offset;
    else if (x.local) SH.off = offStr(-new Date(SH.date + 'T12:00:00').getTimezoneOffset());
    renderShadow();
  };
  img.onerror = () => toast('Could not open that image');
  img.src = SH.url;
}

function drawShadowCanvas() {
  const c = $('#shCan'); if (!c || !SH.img) return;
  const cssW = c.parentElement.clientWidth || 340, scale = cssW / SH.w, cssH = Math.round(SH.h * scale);
  const dpr = window.devicePixelRatio || 1;
  c.style.width = cssW + 'px'; c.style.height = cssH + 'px'; c.width = Math.round(cssW * dpr); c.height = Math.round(cssH * dpr);
  const g = c.getContext('2d'); g.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
  g.drawImage(SH.img, 0, 0);
  const lw = 2.5 / scale, rr = 7 / scale;
  const P = SH.pts;
  g.lineWidth = lw; g.lineCap = 'round';
  if (P.length >= 2) { g.strokeStyle = '#8cc3e6'; g.beginPath(); g.moveTo(P[0].x, P[0].y); g.lineTo(P[1].x, P[1].y); g.stroke(); }
  if (P.length >= 3) { g.strokeStyle = '#ffb347'; g.setLineDash([8 / scale, 6 / scale]); g.beginPath(); g.moveTo(P[0].x, P[0].y); g.lineTo(P[2].x, P[2].y); g.stroke(); g.setLineDash([]); }
  P.forEach((p, k) => {
    g.fillStyle = 'rgba(11,12,10,.7)'; g.beginPath(); g.arc(p.x, p.y, rr * 1.5, 0, 7); g.fill();
    g.strokeStyle = ['#ece6d6', '#8cc3e6', '#ffb347'][k]; g.beginPath(); g.arc(p.x, p.y, rr, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(p.x - rr * 1.8, p.y); g.lineTo(p.x + rr * 1.8, p.y); g.moveTo(p.x, p.y - rr * 1.8); g.lineTo(p.x, p.y + rr * 1.8); g.stroke();
  });
  c.onclick = e => {
    if (SH.pts.length >= 3) SH.pts = [];
    const b = c.getBoundingClientRect();
    SH.pts.push({ x: (e.clientX - b.left) / scale, y: (e.clientY - b.top) / scale });
    buzz('tick');
    if (SH.pts.length === 3) {
      const d = (a, b2) => Math.hypot(a.x - b2.x, a.y - b2.y);
      const hpx = d(SH.pts[0], SH.pts[1]), spx = d(SH.pts[0], SH.pts[2]);
      if (hpx < 4) { toast('The object looks too small. Tap its foot and top again'); SH.pts = []; }
      else { SH.height = String(Math.round(hpx)); SH.shadow = String(Math.round(spx)); SH.typed = false; }
    }
    renderShadow();
  };
}

function tzHint() {
  const el = $('#shTzHint'); if (!el) return;
  const p = parseLatLon($('#shPlace')?.value), off = offMin($('#shOff')?.value);
  if (!p || off == null) { el.innerHTML = ''; return; }
  const guess = Math.round(p.lon / 15) * 60;
  el.innerHTML = Math.abs(guess - off) > 120
    ? `<p class="note" style="margin-top:-4px">That place’s sun clock is near UTC${offStr(guess)}, but the time zone is set to UTC${offStr(off)}. Use the zone the place keeps (with daylight saving), or the answer will be off by hours.</p>` : '';
}

function runShadow() {
  const p = parseLatLon(SH.place), off = offMin(SH.off), hgt = parseFloat(String(SH.height).replace(',', '.')), shd = parseFloat(String(SH.shadow).replace(',', '.'));
  const bad = !p ? 'Enter the place as latitude, longitude (e.g. 38.8977, -77.0365).'
    : !/^\d{4}-\d\d-\d\d$/.test(SH.date) ? 'Enter the date.'
    : off == null || Math.abs(off) > 14 * 60 ? 'Enter the time zone, e.g. +02:00 or -08:00.'
    : !(hgt > 0) || !(shd > 0) ? 'Enter the object height and shadow length, or tap them on the photo.' : '';
  if (bad) { toast(bad); return; }
  SH.result = shadowSolve({ lat: p.lat, lon: p.lon, date: SH.date, off, height: hgt, shadow: shd, tol: SH.typed ? 0.05 : 0.15, dir: SH.dir, claim: SH.claim });
  SH.result.dir = SH.dir;
  $('#shOut').innerHTML = resultHtml(SH.result);
  $('#shCopy') && ($('#shCopy').onclick = () => copy(shadowText(SH.result)));
  buzz('done');
  $('#shOut').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resultHtml(r) {
  const z = 'UTC' + offStr(r.off), f = t => hhmm(t, r.off);
  const head = `<div class="kv small" style="margin:8px 0"><span class="dim">Shadow is ${r.ratio.toFixed(2)}× the object’s height → sun ${r.el.toFixed(1)}° above the horizon (${r.elLo.toFixed(1)}°–${r.elHi.toFixed(1)}°).</span></div>`;
  if (r.tooHigh) return `<div class="card"><h3>Result</h3>${head}<div class="flag high"><b>NO MATCH</b><span>On ${esc(SH.date)} the sun never climbs above ${r.peak.el.toFixed(1)}° here (highest at ${f(r.peak.t)} ${z}), so a shadow this short can’t happen. Check the date, the place, or the measurement.</span></div>${chartSvg(r)}</div>`;
  const cands = r.cands.filter(c => !r.dir || c.best || !r.cands.some(x => x.best));
  const lines = (r.dir ? cands : r.cands).map(c => `<li><div class="main"><div class="t">${f(c.t)} <span class="dim small">${z}</span></div>
      <div class="s">${c.rising ? 'Morning' : 'Afternoon'} · likely ${f(c.t0)}–${f(c.t1)} · shadows point ${COMPASS_NAME[toCompass(c.shadowAz)]} (${Math.round(c.shadowAz)}°)</div></div>
      ${c.best ? '<span class="chip ok">best fit</span>' : ''}</li>`).join('');
  let verdict;
  if (r.dir && r.dirMismatch) verdict = `<div class="flag med"><b>CHECK</b><span>At both matching times the shadows would point another way than ${COMPASS_NAME[r.dir]}. The direction, the place or the date may be wrong.</span></div>`;
  else if (r.dir) verdict = `<div class="flag ok"><b>TIME</b><span>About ${f(cands[0].t)} ${z}, between ${f(cands[0].t0)} and ${f(cands[0].t1)}.</span></div>`;
  else if (r.cands.length === 2) verdict = `<div class="flag info"><b>TWO FITS</b><span>About ${f(r.cands[0].t)} or ${f(r.cands[1].t)} ${z}. Set which way the shadow points to tell morning from afternoon.</span></div>`;
  else verdict = `<div class="flag ok"><b>TIME</b><span>About ${f(r.cands[0].t)} ${z}.</span></div>`;
  let claim = '';
  if (r.claim) {
    const c = r.claim;
    const dirBad = c.dirOff != null && c.dirOff > 60;
    claim = c.el <= 0 ? `<div class="flag high"><b>CLAIM</b><span>At ${f(c.t)} the sun is below the horizon here, so there would be no sun shadows at all.</span></div>`
      : c.fits && !dirBad ? `<div class="flag ok"><b>CLAIM FITS</b><span>At ${f(c.t)} shadows would be ${c.ratio.toFixed(2)}× the height${c.dirOff != null ? ' and point the way you set' : ''}. The photo is consistent with that time.</span></div>`
      : `<div class="flag high"><b>CLAIM OFF</b><span>At ${f(c.t)} shadows would be ${c.ratio > 50 ? 'very long' : c.ratio.toFixed(2) + '× the height'}${dirBad ? ' and point ' + COMPASS_NAME[toCompass(c.shadowAz)] : ''}, not ${r.ratio.toFixed(2)}×.${c.nearest && c.gapMin ? ` The nearest fit is around ${f(c.nearest.t)} (${f(c.nearest.t0)}–${f(c.nearest.t1)}), so the claim is at least ${durTxt(c.gapMin)} out.` : ''}</span></div>`;
  }
  return `<div class="card"><div class="head"><h3>Result</h3><button class="btn sm ghost" id="shCopy">Copy</button></div>${head}${verdict}${claim}
    <ul class="list">${lines}</ul>${chartSvg(r)}</div>`;
}

function chartSvg(r) {
  const W = 320, H = 130, top = Math.max(20, Math.ceil((r.peak.el + 8) / 10) * 10), bot = -10;
  const X = t => ((t - r.from) / 864e5) * W, Yp = el => H - ((Math.max(bot, Math.min(top, el)) - bot) / (top - bot)) * H;
  let d = '';
  for (let k = 0; k <= 144; k++) { const t = r.from + k * 6e5; d += (k ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Yp(sunAt(t, r.lat, r.lon).el).toFixed(1); }
  const band = `<rect x="0" y="${Yp(r.elHi).toFixed(1)}" width="${W}" height="${Math.max(1, Yp(r.elLo) - Yp(r.elHi)).toFixed(1)}" fill="rgba(255,179,71,.16)"/>`;
  const marks = r.cands.map(c => `<line x1="${X(c.t).toFixed(1)}" x2="${X(c.t).toFixed(1)}" y1="0" y2="${H}" stroke="#ffb347" stroke-width="1.5" stroke-dasharray="${c.best || !r.dir ? '' : '3 3'}"/>`).join('');
  const cl = r.claim ? `<line x1="${X(r.claim.t).toFixed(1)}" x2="${X(r.claim.t).toFixed(1)}" y1="0" y2="${H}" stroke="${r.claim.fits ? '#a3d67f' : '#ff5a4e'}" stroke-width="1.5"/>` : '';
  const ticks = [0, 6, 12, 18, 24].map(hh => `<text x="${Math.min(W - 12, Math.max(0, hh / 24 * W - 6))}" y="${H + 13}" fill="#6c6857" font-size="10" font-family="monospace">${String(hh).padStart(2, '0')}</text>`).join('');
  return `<svg class="shChart" viewBox="0 -2 ${W} ${H + 18}" role="img" aria-label="Sun height through the day">
    <line x1="0" x2="${W}" y1="${Yp(0)}" y2="${Yp(0)}" stroke="#3a3f30"/>${band}
    <path d="${d}" fill="none" stroke="#ece6d6" stroke-width="1.6"/>${marks}${cl}${ticks}</svg>
    <p class="small dim">Sun height over the day (local). The shaded band is the height your shadow points to${r.claim ? '; the green or red line is the claimed time' : ''}.</p>`;
}

function shadowText(r) {
  const z = 'UTC' + offStr(r.off), f = t => hhmm(t, r.off);
  const lines = [`Nightjar Shadow Clock — ${SH.place}, ${SH.date}`, `Shadow/height ${r.ratio.toFixed(2)} → sun elevation ${r.el.toFixed(1)}° (${r.elLo.toFixed(1)}–${r.elHi.toFixed(1)}°)`];
  if (r.tooHigh) lines.push(`No match: the sun peaks at ${r.peak.el.toFixed(1)}° that day.`);
  r.cands.forEach(c => lines.push(`${c.rising ? 'Morning' : 'Afternoon'} fit: ${f(c.t)} ${z} (${f(c.t0)}–${f(c.t1)}), shadows toward ${Math.round(c.shadowAz)}°${c.best ? ' — best fit for the direction given' : ''}`));
  if (r.claim) lines.push(`Claimed ${f(r.claim.t)}: ${r.claim.fits ? 'consistent' : 'does not fit'} (expected ratio ${isFinite(r.claim.ratio) ? r.claim.ratio.toFixed(2) : 'none, sun down'})`);
  return lines.join('\n');
}
