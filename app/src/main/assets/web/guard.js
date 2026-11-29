'use strict';
/* Nightjar tracker guard: background tracker alerts with the app closed (Android only).
   The scanning itself runs in TrackerGuard.java; this file is the Sweep screen's control box. */

const GUARD = { st: null, busy: false, poll: null };
const GUARD_ERRORS = {
  needs_location: 'Tracker guard needs location permission, so it can tell a tag near you from one travelling with you.',
  location_off: 'Turn on Location: Android hides Bluetooth scans and your position while it is off.',
  bluetooth_off: 'Bluetooth is off. Turn it on to start the guard.',
  needs_bluetooth: 'Tracker guard needs the Nearby devices permission to listen for trackers.'
};

function guardBoxHtml() {
  if (IS_WEB) return '';
  return `<div class="tailbox guardbox ${GUARD.st && GUARD.st.on ? 'on' : ''}" id="oGuard">${guardInner()}</div>`;
}

function guardInner() {
  const g = GUARD.st;
  if (!g) return '<div class="small mute">Checking tracker guard…</div>';
  const hours = store.get('guardHours', 4);
  const head = g.on
    ? `<div class="head"><div><b>Tracker guard is on</b><div class="small mute">Until ${esc(clock(g.until))} · ${plural(g.scans, 'check')}${g.lastScan ? ' · last ' + ago(g.lastScan) : ''}</div></div>
        <button class="btn sm danger" id="gStop" ${GUARD.busy ? 'disabled' : ''}>Stop</button></div>`
    : `<div class="head"><div><b>Tracker guard</b><div class="small mute">Keeps listening with Nightjar closed and the screen off. Checks every 2 minutes and alerts you if a tracker travels with you. Uses some battery while on.</div></div></div>
        <label class="field" style="margin:10px 0 8px"><span>Keep guarding for</span><select id="gHours">${[2, 4, 8, 12].map(h => `<option value="${h}" ${h === hours ? 'selected' : ''}>${h} hours</option>`).join('')}</select></label>
        <button class="btn primary block" id="gStart" ${GUARD.busy ? 'disabled' : ''}>${GUARD.busy ? 'Starting…' : 'Start guard'}</button>`;
  const err = g.error ? `<div class="flag med" style="margin-top:8px"><b>NEEDS</b><span>${esc(GUARD_ERRORS[g.error] || g.error)}</span></div>` : '';
  const fix = g.on && g.scans > 0 && !g.hasFix ? '<p class="note">Waiting for a location fix. Until Nightjar knows where you are, it can count tags but can’t tell if one is moving with you.</p>' : '';
  const list = (g.trackers || []).slice().sort((a, b) => guardRank(a) - guardRank(b) || b.last - a.last);
  const rows = list.length ? `<ul class="list" style="margin-top:6px">${list.slice(0, 8).map(t => `<li><div class="main"><div class="t small">${esc(t.label)}</div>
      <div class="s mono">${esc(t.addr)} · heard ${t.sightings}× over ${Math.max(1, Math.round((t.last - t.first) / 60000))} min${t.moved ? ` · ${t.moved >= 1000 ? (t.moved / 1000).toFixed(1) + ' km' : t.moved + ' m'} travelled` : ''} · last ${ago(t.last)}</div></div>
      <span class="chip ${t.state === 'following' ? 'hi' : t.state === 'lingering' ? 'med' : ''}">${t.state === 'following' ? 'following?' : t.state === 'lingering' ? 'sticking' : 'seen'}</span></li>`).join('')}</ul>`
    : g.on && g.scans ? '<p class="small mute" style="margin-top:6px">No trackers heard yet.</p>' : '';
  const foot = list.length ? '<p class="note">“Following?” = the same tag was heard 3+ times over 10+ minutes while you moved 300 m or more.</p>' : '';
  return head + err + fix + rows + foot;
}
const guardRank = t => ({ following: 0, lingering: 1, seen: 2 }[t.state] ?? 3);
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function paintGuard() {
  const el = $('#oGuard'); if (!el) return false;
  el.innerHTML = guardInner(); el.classList.toggle('on', !!(GUARD.st && GUARD.st.on));
  bindGuard();
  return true;
}

async function refreshGuard() {
  if (IS_WEB) return;
  try { GUARD.st = await N.call('guardState'); } catch (e) { GUARD.st = { on: false, error: e.message, trackers: [] }; }
  if (!paintGuard()) stopGuardPoll();
}

function startGuardPoll() {
  if (GUARD.poll) return;
  GUARD.poll = setInterval(() => { if (!$('#oGuard')) return stopGuardPoll(); refreshGuard(); }, 20000);
}
function stopGuardPoll() { clearInterval(GUARD.poll); GUARD.poll = null; }

/** Called by renderRoom() after it draws the Bluetooth card. */
function bindGuard() {
  if (IS_WEB || !$('#oGuard')) return;
  if (!GUARD.st) { refreshGuard(); }
  startGuardPoll();
  const sel = $('#gHours'); if (sel) sel.onchange = () => store.set('guardHours', +sel.value);
  const start = $('#gStart'); if (start) start.onclick = startGuard;
  const stop = $('#gStop'); if (stop) stop.onclick = stopGuard;
}

async function startGuard() {
  const hours = +($('#gHours')?.value || store.get('guardHours', 4));
  store.set('guardHours', hours);
  GUARD.busy = true; paintGuard();
  try {
    const b = await ensurePerm('bluetooth');
    if (!b.granted) throw new Error('needs_bluetooth');
    if (!b.bluetoothOn) throw new Error('bluetooth_off');
    const l = await ensurePerm('location');
    if (!l.granted) throw new Error('needs_location');
    if (!l.locationOn) throw new Error('location_off');
    const n = await ensurePerm('notifications').catch(() => ({ granted: false }));
    if (!n.granted) toast('Notifications are off, so alerts will only show inside Nightjar');
    GUARD.st = await N.call('guardStart', { hours });
    buzz('done'); toast(`Tracker guard on for ${hours} hours`);
  } catch (e) {
    GUARD.st = { ...(GUARD.st || {}), on: false, error: e.message, trackers: (GUARD.st && GUARD.st.trackers) || [] };
  }
  GUARD.busy = false; paintGuard();
  setTimeout(refreshGuard, 1500);
}

async function stopGuard() {
  GUARD.busy = true; paintGuard();
  try { GUARD.st = await N.call('guardStop'); toast('Tracker guard off'); } catch (e) { toast(e.message); }
  GUARD.busy = false; paintGuard();
}
