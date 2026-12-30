'use strict';
/* Nightjar home lockdown: what's on your Wi-Fi, what's risky, and what to do when something goes wrong.
   Everything is stored on this device and works with no internet. */

const LK = { sub: 'devices', scan: null };
const LK_TYPES = { router: 'Wi-Fi router', camera: 'Camera or doorbell', lock: 'Smart lock or alarm', tv: 'TV or streaming box', phone: 'Phone or tablet', computer: 'Computer', plug: 'Plug, light or thermostat', printer: 'Printer', game: 'Game console', other: 'Something else' };
const LK_ASK = {
  unknown: ['I don’t know what this is', 3, 'Change your Wi-Fi password. That kicks everything off, and only the things you reconnect get back on.'],
  defpw: ['Still has the password it came with', 3, 'Open its app or settings page and set a new password you don’t use anywhere else.'],
  old: ['Old, or doesn’t get updates', 2, 'Look for an update in its app. If the maker has stopped making them, move it to your router’s guest Wi-Fi or unplug it.']
};
const LK_KEY = new Set(['router', 'camera', 'lock']);
const lkGet = () => ({ devices: [], done: {}, contacts: {}, ...store.get('lockdown', {}) });
const lkSet = patch => store.set('lockdown', { ...lkGet(), ...patch });
function lkRisk(d) {
  const n = Object.keys(LK_ASK).reduce((s, k) => s + (d[k] ? LK_ASK[k][1] : 0), 0);
  return !n ? 0 : n >= 3 || LK_KEY.has(d.type) ? 2 : 1;
}

const LK_STEPS = {
  hack: ['Something’s acting hacked', [
    ['Unplug the thing that’s acting up', 'Pull its power cord. For a phone or laptop, turn off Wi-Fi.'],
    ['Not sure which one? Unplug the router', 'That’s the box that makes your Wi-Fi. It cuts the whole house off from the internet. Leave it off for now.'],
    ['Use your phone on mobile data', 'Turn Wi-Fi off on your phone so you’re not using the home network.'],
    ['Don’t pay, and don’t call a number on the screen', 'Pop-ups with phone numbers are scams. Never let a caller control your phone or computer.'],
    ['Change your email password first', 'Do it from a device you trust. Whoever has your email can reset everything else. Turn on two-step login too.'],
    ['Call your bank', 'Use the number on the back of your card, not one from a text or pop-up.'],
    ['Take photos of what you saw', 'Screens, messages, times. You’ll need them to report it.'],
    ['Report it', 'In the US: ic3.gov for hacking, identitytheft.gov if someone used your details.'],
    ['Fix the router before reconnecting', 'Set a new router password and Wi-Fi password, and install any update. If you’re stuck, your internet company can walk you through it.'],
    ['Reconnect one thing at a time', 'Start with what you trust. If the trouble comes back, the last thing you plugged in is the likely cause.']
  ]],
  outage: ['Power, water or internet is out', [
    ['Check if it’s just you', 'Look at your breakers, then ask a neighbor. Most outages are storms or broken equipment, not attacks.'],
    ['Call the company', 'Use the numbers you saved under Contacts.'],
    ['Save your phone battery', 'Turn on battery saver and dim the screen.'],
    ['Leave the fridge shut', 'Closed, it keeps food safe for about 4 hours.'],
    ['Use stored water if you’re told the tap isn’t safe', 'Plan on 1 gallon for each person each day. That’s one big milk jug.'],
    ['Keep generators and grills outside', 'At least 20 feet from the house, which is longer than a car. The fumes can kill you and have no smell.'],
    ['Unplug electronics', 'Power can surge when it comes back. Leave one lamp on so you know.'],
    ['Get news from official places', 'Your city, county or utility. Rumors spread fast in an outage.']
  ]]
};
const LK_CONTACTS = [['person', 'Someone you trust'], ['power', 'Power company'], ['water', 'Water company'], ['isp', 'Internet company'], ['bank', 'Bank (number on your card)'], ['medical', 'Doctor or medical equipment']];

function openLockdown(sub) { S.pivot.view = 'lockdown'; if (sub) LK.sub = sub; if (S.tab !== 'pivot') go('pivot'); else { enterAnim(); render(); window.scrollTo(0, 0); } }

function renderLockdown() {
  const seg = [['devices', 'Devices'], ['help', 'Help now'], ['contacts', 'Contacts']];
  view().innerHTML = `
    <button class="btn ghost sm" id="lkBack">← Home</button>
    <div class="kicker" style="margin-top:14px">Home lockdown</div>
    <h1>${LK.sub === 'help' ? 'One step at a time.' : LK.sub === 'contacts' ? 'Who to call.' : 'Know what’s on your Wi-Fi.'}</h1>
    <div class="seg" id="lkSeg">${seg.map(([k, t]) => `<button data-lk="${k}" class="${LK.sub === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div id="lkBody"></div>`;
  $('#lkBack').onclick = () => { S.pivot.view = 'home'; render(); window.scrollTo(0, 0); };
  $$('#lkSeg button').forEach(b => b.onclick = () => { LK.sub = b.dataset.lk; renderLockdown(); });
  ({ devices: lkDevices, help: lkHelp, contacts: lkContacts })[LK.sub]();
}

/* --- devices --- */
function lkDevices() {
  const ds = lkGet().devices.slice().sort((a, b) => lkRisk(b) - lkRisk(a));
  const bad = ds.filter(d => lkRisk(d)).length, todo = ds.filter(d => !d.checked && !lkRisk(d)).length;
  $('#lkBody').innerHTML = `
    <p class="mute">Walk through your home and add everything that uses Wi-Fi. Tap one to answer three quick questions about it.</p>
    ${ds.length ? `<div class="flag ${bad ? 'med' : todo ? 'info' : 'ok'}"><b>${bad ? 'FIX' : todo ? 'TO DO' : 'GOOD'}</b><span>${[bad && `${plural(bad, 'thing')} to fix out of ${ds.length}.`, todo && `${plural(todo, 'device')} still ${todo === 1 ? 'needs' : 'need'} the three questions answered.`].filter(Boolean).join(' ') || `${plural(ds.length, 'device')} listed and nothing marked risky.`}</span></div>` : ''}
    <div class="row" style="margin:12px 0"><button class="btn primary grow" id="lkAdd">Add a device</button>
      ${IS_WEB ? '' : `<button class="btn grow" id="lkScan" ${LK.scan === 'run' ? 'disabled' : ''}>${LK.scan === 'run' ? 'Scanning…' : 'Scan my Wi-Fi'}</button>`}</div>
    <div id="lkScanOut">${LK.scan && LK.scan !== 'run' ? LK.scan : ''}</div>
    ${ds.length ? `<ul class="list">${ds.map(d => { const r = lkRisk(d); return `<li class="tap" data-dev="${esc(d.id)}" role="button" tabindex="0"><div class="main"><div class="t">${esc(d.name)}</div>
      <div class="s">${esc(LK_TYPES[d.type] || 'Something else')}${d.ip ? ' · ' + esc(d.ip) : ''}</div>
      ${Object.keys(LK_ASK).filter(k => d[k]).map(k => `<div class="lkFix">${esc(LK_ASK[k][2])}</div>`).join('')}</div>
      <span class="chip ${r === 2 ? 'hi' : r ? 'med' : d.checked ? 'ok' : ''}">${r === 2 ? 'fix first' : r ? 'fix' : d.checked ? 'ok' : 'tap to check'}</span></li>`; }).join('')}</ul>`
      : `<div class="empty">${ICON.empty}Nothing listed yet. Start with your router, the box that makes your Wi-Fi.</div>`}
    <p class="note">${IS_WEB ? 'Browsers can’t scan your Wi-Fi, so add things by hand here. The Android app can help find them. ' : 'The scan only finds things that answer it, so phones and many smart gadgets won’t show up. Add those by hand. '}“OK” means you didn’t mark a problem. It isn’t a guarantee.</p>
    <p class="note">This list stays on this ${IS_WEB ? 'browser' : 'phone'}. Never type passwords into it.</p>`;
  $('#lkAdd').onclick = () => lkEdit(null);
  if ($('#lkScan')) $('#lkScan').onclick = lkScan;
  $$('[data-dev]').forEach(li => {
    const open = () => lkEdit(lkGet().devices.find(d => d.id === li.dataset.dev));
    li.onclick = open; li.onkeydown = e => { if (e.key === 'Enter') open(); };
  });
}
function lkEdit(d) {
  const x = d || { name: '', type: 'other' };
  openSheet(`<div class="kicker">${d ? 'Edit device' : 'Add a device'}</div>
    <label class="field"><span>What do you call it?</span><input id="lkName" value="${esc(x.name)}" placeholder="Living room TV" maxlength="60"></label>
    <label class="field"><span>What kind of thing is it?</span><select id="lkType">${Object.entries(LK_TYPES).map(([k, t]) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <p class="small mute" style="margin-bottom:0">Check any that are true. If you never changed the password, check that one.</p>
    ${Object.entries(LK_ASK).map(([k, [q]]) => `<label class="check"><input type="checkbox" data-ask="${k}" ${x[k] ? 'checked' : ''}> ${q}</label>`).join('')}
    <div class="row" style="margin-top:12px"><button class="btn primary grow" id="lkSave">Save</button>${d ? '<button class="btn danger ghost" id="lkDel">Remove</button>' : ''}</div>`, sh => {
    $('#lkSave').onclick = () => {
      const type = $('#lkType').value, name = $('#lkName').value.trim() || LK_TYPES[type];
      const n = { ...x, id: x.id || uid(), name, type, checked: true };
      sh.querySelectorAll('[data-ask]').forEach(c => { n[c.dataset.ask] = c.checked; });
      const all = lkGet().devices;
      if (lkSet({ devices: d ? all.map(o => o.id === d.id ? n : o) : [...all, n] })) toast('Saved');
      closeSheet(); renderLockdown();
    };
    if (d) $('#lkDel').onclick = () => { lkSet({ devices: lkGet().devices.filter(o => o.id !== d.id) }); closeSheet(); renderLockdown(); };
  });
}
async function lkScan() {
  LK.scan = 'run'; renderLockdown();
  try {
    const r = await N.call('lanScan'), all = lkGet().devices, seen = new Set(all.map(d => d.ip).filter(Boolean));
    const fresh = r.hosts.filter(h => !seen.has(h.ip)).map(h => {
      const gw = h.ip === r.gateway, video = h.ports.some(p => [554, 8554, 34567, 37777].includes(p));
      const known = (h.http && h.http.title) || (h.name || '').replace(/\.(lan|local|home)$/i, '');
      return { id: uid(), ip: h.ip, name: short(gw ? 'My router' : known || (video ? 'Possible camera' : 'Unnamed device'), 60), type: gw ? 'router' : video ? 'camera' : 'other', unknown: !gw && !known };
    });
    if (fresh.length) lkSet({ devices: [...all, ...fresh] });
    LK.scan = `<div class="flag info"><b>SCAN</b><span>${fresh.length ? `Added ${plural(fresh.length, 'device')}. Tap each one to name it and answer the questions.` : 'Nothing new answered.'}</span></div>`;
  } catch (e) { LK.scan = nativeErrorHtml(e); }
  if (S.tab === 'pivot' && S.pivot.view === 'lockdown' && !sheetOpen()) renderLockdown();
}

/* --- help now --- */
function lkHelp() {
  const done = lkGet().done;
  $('#lkBody').innerHTML = `
    <div class="warnbox"><b>Someone in danger? Call 911 first.</b> If medical equipment, an alarm or your home phone runs on the internet, don’t unplug the router until you have another way to call for help.</div>
    ${Object.entries(LK_STEPS).map(([k, [title, steps]]) => { const n = steps.filter((_, i) => done[k + i]).length; return `<details class="card lkList" data-list="${k}" ${LK.open === k ? 'open' : ''}><summary>${title}<small>${n ? `${n} of ${steps.length} done` : plural(steps.length, 'step')}</small></summary>
      <ol>${steps.map(([t, how], i) => `<li><label><input type="checkbox" data-step="${k + i}" ${done[k + i] ? 'checked' : ''}><span><b>${i + 1}. ${t}</b><small>${how}</small></span></label></li>`).join('')}</ol>
      <button class="btn sm ghost" data-reset="${k}">Start over</button></details>`; }).join('')}
    <button class="btn block" id="lkShare">Send or save these steps</button>
    <p class="note">This works with no internet, but not with a dead phone. Keep a paper copy on the fridge.</p>
    <p class="note">Nightjar can’t block an attack or shut devices off for you. Your router and your hands do that part.</p>`;
  $$('[data-list]').forEach(d => d.addEventListener('toggle', () => { if (d.open) LK.open = d.dataset.list; else if (LK.open === d.dataset.list) LK.open = null; }));
  $$('[data-step]').forEach(c => c.onchange = () => {
    lkSet({ done: { ...lkGet().done, [c.dataset.step]: c.checked } });
    const list = c.closest('[data-list]'), n = list.querySelectorAll('[data-step]:checked').length, t = list.querySelectorAll('[data-step]').length;
    list.querySelector('summary small').textContent = n ? `${n} of ${t} done` : plural(t, 'step');
  });
  $$('[data-reset]').forEach(b => b.onclick = () => { const keep = Object.fromEntries(Object.entries(lkGet().done).filter(([k]) => !k.startsWith(b.dataset.reset))); lkSet({ done: keep }); renderLockdown(); });
  $('#lkShare').onclick = () => N.call('share', { subject: 'Home emergency steps', text: lkText() }).catch(e => toast(e.message));
}
function lkText() {
  const c = lkGet().contacts;
  const people = LK_CONTACTS.filter(([k]) => c[k]).map(([k, t]) => `${t}: ${c[k]}`);
  return ['HOME EMERGENCY STEPS', 'Someone in danger? Call 911 first.', 'If medical equipment, an alarm or the home phone runs on the internet, don’t unplug the router until you have another way to call for help.',
    ...Object.values(LK_STEPS).map(([t, s]) => `\n${t.toUpperCase()}\n` + s.map(([a, b], i) => `${i + 1}. ${a}. ${b}`).join('\n')),
    ...(people.length ? ['\nWHO TO CALL\n' + people.join('\n')] : [])].join('\n');
}

/* --- contacts --- */
function lkContacts() {
  const c = lkGet().contacts, dial = v => String(v || '').replace(/[^\d+*#]/g, '');
  $('#lkBody').innerHTML = `
    <p class="mute">Fill these in now. You can’t look them up when the internet is down. Your bills have most of them.</p>
    ${LK_CONTACTS.map(([k, t]) => `<div class="lkContact"><label class="field"><span>${t}</span><input type="tel" data-contact="${k}" value="${esc(c[k] || '')}" placeholder="Phone number" maxlength="40" autocomplete="off"></label>
      <a class="btn ${dial(c[k]).length > 2 ? '' : 'hidden'}" data-call="${k}" href="tel:${esc(dial(c[k]))}" aria-label="Call ${esc(t)}">Call</a></div>`).join('')}
    <p class="note">Saved as you type, only on this ${IS_WEB ? 'browser' : 'phone'}. Phone numbers only, no account numbers or passwords.</p>`;
  $$('[data-contact]').forEach(i => i.oninput = () => {
    lkSet({ contacts: { ...lkGet().contacts, [i.dataset.contact]: i.value.trim() } });
    const a = $(`[data-call="${i.dataset.contact}"]`), n = dial(i.value); a.href = 'tel:' + n; a.classList.toggle('hidden', n.length < 3);
  });
}
