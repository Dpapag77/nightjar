'use strict';
/* Nightjar UI. */

const S = {
  tab: 'pivot',
  pivot: { view: 'home', caseId: null, sub: 'brief', run: null, draft: '' },
  hunt: { domain: '', running: false, done: 0, total: 0, results: null, caseId: null },
  sweep: { mode: 'room', wifi: null, lan: null, lanProg: null, ble: null, bleLeft: 0, audit: null, auditing: false, camOn: false, magOn: false },
};
const view = () => $('#view');
const LEVEL_ORDER = { critical: 0, high: 1, med: 2, info: 3, ok: 4 };
const LEVEL_TAG = { critical: 'CRIT', high: 'HIGH', med: 'WARN', info: 'NOTE', ok: 'GOOD' };

/* ================= router ================= */
function go(tab) {
  if (S.tab === 'sweep' && tab !== 'sweep') stopSensors();
  S.tab = tab;
  enterAnim();
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  if (location.hash.slice(1) !== tab) history.replaceState(null, '', '#' + tab);
  render();
  window.scrollTo(0, 0);
}
function enterAnim() { const v = view(); v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); clearTimeout(enterAnim.t); enterAnim.t = setTimeout(() => v.classList.remove('enter'), 900); }
function render() {
  closeSheet();
  ({ pivot: renderPivot, hunt: renderHunt, watch: renderWatch, sweep: renderSweep, cases: renderCases })[S.tab]();
  updateBadge();
}
function updateBadge() {
  const n = store.get('alerts', []).filter(a => !a.read).length;
  const b = $('#watchBadge'); b.textContent = n > 9 ? '9+' : n; b.classList.toggle('hidden', !n);
  updateWidget();
}
window.njBack = () => {
  if (scannerOpen()) { closeScanner(); return true; }
  if (sheetOpen()) { closeSheet(); return true; }
  if (S.tab === 'pivot' && S.pivot.run) { toast('Pivot still running'); return true; }
  if (S.tab === 'pivot' && S.pivot.view !== 'home' && !S.pivot.run) { S.pivot.view = 'home'; render(); return true; }
  if (S.tab !== 'pivot') { go('pivot'); return true; }
  return false;
};
window.njShared = text => {
  if (String(text).trim().split(/\s+/).length >= 4) { go('pivot'); return startPivot({ kind: 'message', value: String(text).trim() }); }
  const t = parseTarget(text) || parseTarget((String(text).match(/\S+@\S+\.\S+|https?:\/\/\S+|\b[\w-]+(\.[\w-]+)+\b/) || [])[0]);
  go('pivot');
  if (t) startPivot(t); else { S.pivot.draft = text; renderPivot(); toast('Nothing to pivot on in that text'); }
};

/* ================= PIVOT ================= */
function renderPivot() {
  const P = S.pivot;
  if (P.run) return renderRunning();
  if (P.view === 'shadow') return renderShadow();
  if (P.view === 'lockdown') return renderLockdown();
  if (P.view === 'guide') return renderGuide();
  if (P.view === 'case' && P.caseId) {
    const c = store.get('cases', []).find(x => x.id === P.caseId);
    if (c) return renderCase(c);
  }
  P.view = 'home';
  const cases = store.get('cases', []), recent = cases.slice(0, 4);
  const watches = store.get('watches', []), unread = store.get('alerts', []).filter(a => !a.read).length;
  const trk = trackerHistory().filter(t => Date.now() - t.last < 864e5);
  const blips = [
    ...cases.slice(0, 14).map(c => ({ key: c.id, tone: riskOf(c).tone, dist: 1 - riskOf(c).score / 100 })),
    ...watches.map(w => ({ key: w.target, tone: 'info' })),
    ...trk.map(t => ({ key: t.addr, tone: t.state === 'following' ? 'high' : 'med' }))];
  view().innerHTML = `
    <div class="radarWrap"><canvas id="radar"></canvas>
      <div class="radarStats">
        <button data-goto="cases"><b>${cases.length}</b><span>cases</span></button>
        <button data-goto="watch"><b>${watches.length}</b><span>watching</span></button>
        <button data-goto="watch" class="${unread ? 'hot' : ''}"><b>${unread}</b><span>alerts</span></button>
        <button data-goto="sweep" class="${trk.some(t => t.state === 'following') ? 'hot' : ''}"><b>${trk.length}</b><span>trackers</span></button>
      </div></div>
    <div class="kicker">Auto-pivot</div>
    <h1>One clue in.<br>Every connection out.</h1>
    <form class="sight" id="pf" autocomplete="off">
      <svg viewBox="0 0 24 24" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="1.5" fill="#ffb347"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/></svg>
      <input id="pin" placeholder="domain · IP · email · link" value="${esc(P.draft)}" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
      <button type="button" class="qrbtn" id="pqr" aria-label="Scan QR code"><svg viewBox="0 0 24 24" stroke-width="1.6"><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><rect x="7" y="7" width="4" height="4"/><rect x="13" y="13" width="4" height="4"/><path d="M13 7h4v3M7 13v4h3"/></svg></button>
    </form>
    <div class="typeHint" id="ptype"></div>
    <button class="btn primary block" id="prun">Run pivot</button>
    <div class="quick">
      <button data-quick="qr"><svg viewBox="0 0 24 24"><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><rect x="8" y="8" width="8" height="8"/></svg>Scan QR</button>
      <button data-quick="msg"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>Message</button>
      <button data-quick="wifi"><svg viewBox="0 0 24 24"><path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/></svg>Wi-Fi safe?</button>
      <button data-quick="hunt"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/></svg>Copycats</button>
      <button data-quick="room"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 12L18 6"/></svg>Sweep room</button>
      <button data-quick="phone"><svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>Spyware</button>
      <button data-quick="shadow"><svg viewBox="0 0 24 24"><circle cx="17" cy="6" r="3"/><path d="M8 20V9M8 20l9-3"/><path d="M3 20h18"/></svg>Shadow clock</button>
      <button data-quick="lockdown"><svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8M5 9.5V21h14V9.5"/><rect x="9" y="13" width="6" height="5"/><path d="M10 13v-1.5a2 2 0 0 1 4 0V13"/></svg>Home lockdown</button>
      <button data-quick="guide"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.5v.5"/></svg>What’s all this?</button>
    </div>
    <h2>Recent cases</h2>
    ${recent.length ? `<ul class="list">${recent.map(caseRow).join('')}</ul>` : `<div class="empty">${ICON.empty}No cases yet. Your first pivot will appear here.</div>`}
  `;
  startRadar($('#radar'), blips);
  $$('[data-goto]').forEach(b => b.onclick = () => go(b.dataset.goto));
  $('#pqr').onclick = openScanner;
  $$('[data-quick]').forEach(b => b.onclick = () => quickAction(b.dataset.quick));
  const inp = $('#pin');
  const hint = () => {
    P.draft = inp.value; const t = parseTarget(inp.value);
    $('#ptype').textContent = inp.value.trim() ? (t ? `▸ ${KIND_LABEL[t.kind]} detected` : '▸ Not a domain, IP, email or link yet') : '';
  };
  inp.addEventListener('input', hint); hint();
  const submit = e => { e && e.preventDefault(); const t = parseTarget(inp.value); if (!t) return toast('Enter a domain, IP, email or link'); inp.blur(); startPivot(t); };
  $('#pf').addEventListener('submit', submit); $('#prun').addEventListener('click', submit);
  $$('[data-try]').forEach(b => b.addEventListener('click', () => { inp.value = b.dataset.try; hint(); }));
  bindCaseRows();
}

function quickAction(q) {
  if (q === 'qr') openScanner();
  else if (q === 'msg') openMessageSheet();
  else if (q === 'wifi') startWifiCheck();
  else if (q === 'shadow') openShadowClock();
  else if (q === 'lockdown') openLockdown();
  else if (q === 'guide') openGuide();
  else if (q === 'room' || q === 'phone') { S.sweep.mode = q; go('sweep'); }
  else go(q);
}

function caseRow(c) {
  const r = riskOf(c);
  return `<li class="tap" data-case="${c.id}"><span class="riskdot" style="--c:${TONE_COLOR[r.tone]}">${r.score}</span>
    <div class="main"><div class="t mono" style="font-size:14px">${esc(short(c.target, 40))}</div>
    <div class="s">${KIND_LABEL[c.kind] || c.kind} · ${ago(c.updated || c.created)} · ${plural(c.evidence.length, 'source')}</div></div>
    <span class="dim">›</span></li>`;
}
function bindCaseRows() {
  $$('[data-case]').forEach(li => li.addEventListener('click', () => openCase(li.dataset.case)));
}
function openCase(id) {
  S.pivot.view = 'case'; S.pivot.caseId = id; S.pivot.sub = 'brief';
  if (S.tab !== 'pivot') go('pivot'); else render();
}

async function startPivot(target, existingCase, note) {
  if (S.pivot.run) return toast('A pivot is already running');
  const run = new Run(target, existingCase);
  S.pivot.run = run; S.pivot.caseId = run.c.id; S.pivot.view = 'case'; S.pivot.sub = 'brief';
  run.c.steps.push({ name: target.kind === 'message' ? 'Message check' : target.kind === 'wifi' ? 'Wi-Fi safety check' : `Pivot on ${target.value}`, subject: target.kind === 'message' ? 'Message' : target.value, status: 'head' });
  if (note) run.flag('info', note);
  let seenHigh = run.c.flags.filter(f => f.level === 'high').length;
  S.pivot.seen = new Set((run.c.graph?.nodes || []).map(n => n.id));
  run.onUpdate = () => {
    const hi = run.c.flags.filter(f => f.level === 'high').length;
    const last = run.c.steps[run.c.steps.length - 1];
    if (hi > seenHigh) { seenHigh = hi; buzz('alert'); } else if (last && last.status === 'ok') buzz('tick');
    if (S.tab === 'pivot' && S.pivot.run === run) renderRunning();
  };
  enterAnim(); renderRunning();
  try { await runPivot(target, run); }
  catch (e) { run.flag('high', 'Pivot stopped: ' + e.message); run.save(); }
  S.pivot.run = null;
  buzz('done');
  if (S.tab === 'pivot') { enterAnim(); render(); } else toast(`Pivot on ${short(target.value, 24)} finished`);
}

function stepsHtml(steps) {
  return `<ul class="steps">${steps.map(s => s.status === 'head'
    ? `<li style="border:0;padding-top:14px"><span class="kicker">${esc(s.name)}</span></li>`
    : `<li class="${s.status}"><i></i><div>${esc(s.name)}${s.note ? `<small>${esc(s.note)}</small>` : ''}${plainStep(s.name) ? `<small class="plain">${esc(plainStep(s.name))}</small>` : ''}</div></li>`).join('')}</ul>`;
}
function renderRunning() {
  const run = S.pivot.run, c = run.c;
  const g = run.g.toJSON();
  const live = Object.assign({}, c, { graph: g });
  view().innerHTML = `
    <div class="kicker">${KIND_LABEL[c.kind]} · running<span class="dots"></span></div>
    <h1 class="${c.kind === 'message' ? 'msgTitle' : 'mono'}" style="font-size:22px;font-style:normal;${c.kind === 'message' ? '' : 'word-break:break-all'}">${esc(c.kind === 'message' ? short(c.target, 60) : c.target)}</h1>
    <div class="liveGraph">${miniGraph(live)}<div class="liveCount"><b>${g.nodes.length}</b> nodes · <b>${g.edges.length}</b> links · <b>${c.evidence.length}</b> sources</div></div>
    <div class="card">${stepsHtml(c.steps)}</div>
    ${c.flags.length ? `<h2>Spotted so far</h2>${flagsHtml(c.flags)}` : ''}`;
}

function miniGraph(c) {
  const g = c.graph; if (!g || !g.nodes.length) return '<svg viewBox="-100 -60 200 120"></svg>';
  const P = layoutGraph(g.nodes, g.edges, c.root, 140);
  const idx = new Map(g.nodes.map((d, i) => [d.id, i]));
  const xs = P.map(p => p.x), ys = P.map(p => p.y);
  const pad = 30, minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad, w = Math.max(...xs) - minX + pad, h = Math.max(...ys) - minY + pad;
  const seen = S.pivot.seen || new Set();
  const out = `<svg viewBox="${minX} ${minY} ${Math.max(w, 200)} ${Math.max(h, 120)}" preserveAspectRatio="xMidYMid meet">
    ${g.edges.map(e => { const a = P[idx.get(e.a)], b = P[idx.get(e.b)]; return a && b ? `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#4a4f3e" stroke-width="1"/>` : ''; }).join('')}
    ${g.nodes.map((n, i) => `<circle class="${seen.has(n.id) ? '' : 'pop'}" cx="${P[i].x}" cy="${P[i].y}" r="${n.id === c.root ? 9 : 5}" fill="${NODE_STYLE[n.type]?.[0] || '#999'}" ${n.id === c.root ? 'stroke="#ffb347" stroke-width="3" stroke-opacity=".4"' : ''}/>`).join('')}
  </svg>`;
  g.nodes.forEach(n => seen.add(n.id)); S.pivot.seen = seen;
  return out;
}

function flagsHtml(flags) {
  return [...flags].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
    .map(f => `<div class="flag ${f.level === 'critical' ? 'high' : f.level}"><b>${LEVEL_TAG[f.level]}</b><span>${esc(f.text)}</span></div>`).join('');
}

function renderCase(c) {
  const P = S.pivot;
  const domainForWatch = c.kind === 'domain' ? c.target : c.kind === 'email' ? c.target : c.kind === 'url' ? hostOf(c.target) : c.kind === 'hunt' ? c.target : null;
  view().innerHTML = `
    <button class="btn ghost sm" id="back">← New pivot</button>
    <div class="kicker" style="margin-top:14px">${KIND_LABEL[c.kind] || c.kind} · ${fmtTime(c.created)}</div>
    <h1 class="${c.kind === 'message' ? 'msgTitle' : 'mono'}" style="font-size:22px;font-style:normal;${c.kind === 'message' ? '' : 'word-break:break-all'}">${esc(c.kind === 'message' ? short(c.target, 60) : c.target)}</h1>
    <div class="seg" id="sub">
      <button data-sub="brief" class="${P.sub === 'brief' ? 'on' : ''}">Brief</button>
      <button data-sub="graph" class="${P.sub === 'graph' ? 'on' : ''}">Graph</button>
      <button data-sub="evidence" class="${P.sub === 'evidence' ? 'on' : ''}">Evidence</button>
    </div>
    <div id="subview"></div>
    <div class="hr"></div>
    <div class="row">
      ${domainForWatch ? `<button class="btn" id="cWatch">Watch ${esc(short(domainForWatch, 18))}</button>` : ''}
      <button class="btn primary" id="cCard">Share card</button>
      <button class="btn" id="cPdf">PDF report</button>
      <button class="btn" id="cShare">Share data</button>
      <button class="btn danger ghost" id="cDel">Delete</button>
    </div>`;
  $('#back').onclick = () => { P.view = 'home'; render(); };
  $$('#sub button').forEach(b => b.onclick = () => { P.sub = b.dataset.sub; renderCase(c); });
  $('#cPdf').onclick = () => printReport(c);
  $('#cCard').onclick = () => shareCard(c);
  $('#cShare').onclick = () => N.call('share', { subject: `Nightjar case: ${c.target}`, text: JSON.stringify(c, null, 1).slice(0, 400000) }).catch(e => toast(e.message));
  $('#cDel').onclick = async () => {
    if (!await confirmSheet('Delete this case?', 'Its findings and evidence log will be removed from this phone.')) return;
    store.set('cases', store.get('cases', []).filter(x => x.id !== c.id)); P.view = 'home'; render();
  };
  if (domainForWatch) $('#cWatch').onclick = () => addWatch(domainForWatch, { look: c.kind === 'hunt' });
  const sv = $('#subview');
  if (P.sub === 'brief') sv.innerHTML = briefHtml(c);
  if (P.sub === 'evidence') sv.innerHTML = evidenceHtml(c);
  if (P.sub === 'graph') drawGraph(sv, c);
  sv.querySelectorAll('[data-search]').forEach(b => b.onclick = () => searchWeb(b.dataset.search));
  sv.querySelectorAll('[data-pivot]').forEach(b => b.onclick = () => { const t = parseTarget(b.dataset.pivot); if (t) startPivot(t, c); });
  sv.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copy(b.dataset.copy));
  const moves = P.sub === 'brief' ? nextMoves(c) : [];
  sv.querySelectorAll('[data-move]').forEach(b => b.onclick = () => {
    const m = moves[+b.dataset.move]; if (!m) return;
    if (m.act.type === 'pivot') { const t = parseTarget(m.act.value); if (t) startPivot(t, c); }
    if (m.act.type === 'hunt') { go('hunt'); huntStart(m.act.value); }
    if (m.act.type === 'watch') addWatch(m.act.value);
    if (m.act.type === 'link') { if (m.act.value === 'nj-open:privateDns') N.call('open', { target: 'privateDns' }).catch(() => {}); else location.href = m.act.value; }
  });
  sv.querySelectorAll('[data-count]').forEach(el => { countUp(el, +el.dataset.count); });
  requestAnimationFrame(() => sv.querySelectorAll('.gauge').forEach(gz => gz.classList.add('on')));
}

function briefHtml(c) {
  const bySubject = new Map();
  c.findings.forEach(f => {
    if (!bySubject.has(f.subject)) bySubject.set(f.subject, new Map());
    const g = bySubject.get(f.subject); if (!g.has(f.group)) g.set(f.group, []); g.get(f.group).push(f);
  });
  const r = riskOf(c), sum = summarize(c), moves = nextMoves(c);
  let html = `<div class="card verdict" style="--tone:${TONE_COLOR[r.tone]}">
      <div class="vrow">${gaugeHtml(r)}<div><div class="kicker" style="color:var(--tone)">${c.kind === 'hunt' ? 'Exposure' : 'Risk'} ${r.score}/100</div><div class="vtitle">${esc(r.verdict)}</div></div></div>
      ${sum ? `<p class="vsum">${esc(sum)}</p>` : ''}
      ${c.favicon?.img ? `<div class="fav"><img src="${c.favicon.img}" alt=""><span class="small mute">favicon · hash <span class="mono">${c.favicon.hash}</span></span></div>` : ''}
    </div>
    ${plainSwitchHtml()}
    ${c.message ? `<div class="kicker" style="margin:18px 0 6px">The message</div><div class="msgBox">${highlightMessage(c.message, c.hits || [])}</div>` : ''}
    ${c.checks ? `<div class="kicker" style="margin:18px 0 6px">Checklist</div><ul class="checks">${c.checks.map(k => `<li class="${k.level || 'info'}"><i></i><div><b>${esc(k.title)}</b><small>${esc(k.text)}</small></div></li>`).join('')}</ul>` : ''}
    ${moves.length ? `<div class="kicker" style="margin:18px 0 6px">Next moves</div><div class="moves">${moves.map((m, i) => `<button class="move" data-move="${i}"><span><b>${esc(m.label)}</b><small>${esc(m.why)}</small></span><i>${m.act.type === 'link' ? '↗' : '→'}</i></button>`).join('')}</div>` : ''}`;
  if (c.relaySkipped) html += `<div class="note" style="margin-top:14px">Some checks (live website, certificate, redirects, favicon) were skipped because browsers can’t open other sites directly. Turn on the relay in <a href="#" data-settings>Settings</a>, or use the Android app.</div>`;
  html += c.flags.length ? `<h2>What stands out</h2>${flagsHtml(c.flags)}` : '<div class="note">Nothing unusual flagged.</div>';
  for (const [subj, groups] of bySubject) {
    if (bySubject.size > 1 || subj !== c.target) html += `<h2 class="mono" style="font-size:15px;font-family:var(--mono)">▸ ${esc(subj)}</h2>`;
    for (const [group, items] of groups) {
      const row = f => {
        let v = esc(f.value);
        if (f.link) v = `<a href="${esc(f.value)}" target="_blank">${esc(short(f.value, 60))} ↗</a>`;
        if (f.long && f.value.length > 300) v = `<details><summary>${esc(f.value.split(/,|→/).length)} items</summary><div class="mono">${v}</div></details>`;
        if (f.pivot) v += ` <button class="btn sm ghost" data-search="${esc(f.pivot)}">Search ↗</button>`;
        if (f.links) v += ' ' + f.links.map(([l, u]) => `<a class="btn sm ghost" href="${esc(u)}" target="_blank">${esc(l)} ↗</a>`).join(' ');
        const why = plainFinding(group, f.label, f.value);
        return `<dt>${esc(f.label)}</dt><dd class="${f.mono || f.long ? 'mono' : ''}">${v}</dd>${why ? `<dd class="plain">${esc(why)}</dd>` : ''}`;
      };
      const shown = items.length > 10 ? items.slice(0, 8) : items, rest = items.length > 10 ? items.slice(8) : [];
      html += `<div class="card"><div class="kicker" style="margin-bottom:10px">${esc(group)}${items.length > 10 ? ` · ${items.length}` : ''}</div>${plainP(PLAIN_GROUPS[group])}<dl class="kv">${shown.map(row).join('')}</dl>
        ${rest.length ? `<details><summary>${rest.length} more</summary><dl class="kv">${rest.map(row).join('')}</dl></details>` : ''}</div>`;
    }
  }
  const failed = c.steps.filter(s => s.status === 'fail');
  html += `<details><summary>Lookup log (${c.steps.filter(s => s.status !== 'head').length} steps${failed.length ? `, ${failed.length} failed` : ''})</summary>${stepsHtml(c.steps)}</details>`;
  return html;
}

function evidenceHtml(c) {
  if (!c.evidence.length) return '<div class="empty">No sources recorded.</div>';
  const fp = sha256(JSON.stringify(c.evidence));
  return `<p class="small mute">Every response Nightjar received is listed with the time it arrived and the SHA-256 of the exact bytes. Re-run the lookup later: a different hash means the source changed.</p>
    <div class="card flat"><dl class="kv"><dt>Case fingerprint</dt><dd class="mono">${fp}</dd><dt>Sources</dt><dd>${c.evidence.length}</dd></dl></div>
    <table class="tbl"><thead><tr><th>#</th><th>Source</th><th>Result</th></tr></thead><tbody>
    ${c.evidence.map((e, i) => `<tr><td class="dim">${i + 1}</td>
      <td><b style="font-size:12px">${esc(e.tool)}</b><div class="mono dim" style="font-size:11px">${esc(e.url)}</div><div class="dim" style="font-size:11px">${esc(e.at)}</div></td>
      <td class="mono" style="font-size:11px">${e.status === 'error' ? `<span style="color:var(--red)">${esc(e.error)}</span>` : `${e.status} · ${e.bytes}B<br><span class="dim" data-copy="${e.sha256}">${e.sha256.slice(0, 16)}…</span>`}</td></tr>`).join('')}
    </tbody></table>`;
}

function searchWeb(q) { location.href = 'https://www.google.com/search?q=' + encodeURIComponent('"' + q + '"'); }

/* ---------- graph ---------- */
function layoutGraph(nodes, edges, rootId, iters = 320) {
  const n = nodes.length, idx = new Map(nodes.map((d, i) => [d.id, i]));
  const P = nodes.map((d, i) => d.id === rootId ? { x: 0, y: 0 } : { x: Math.cos(i * 2.39) * (60 + i * 7), y: Math.sin(i * 2.39) * (60 + i * 7) });
  const E = edges.map(e => [idx.get(e.a), idx.get(e.b)]).filter(([a, b]) => a != null && b != null);
  const deg = new Array(n).fill(0); E.forEach(([a, b]) => { deg[a]++; deg[b]++; });
  const ITER = iters;
  for (let it = 0; it < ITER; it++) {
    const cool = 1 - it / ITER, F = P.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
      let dx = P[i].x - P[j].x, dy = P[i].y - P[j].y; const d2 = Math.max(dx * dx + dy * dy, 30);
      const f = 4200 / d2, d = Math.sqrt(d2);
      F[i].x += f * dx / d; F[i].y += f * dy / d; F[j].x -= f * dx / d; F[j].y -= f * dy / d;
    }
    for (const [a, b] of E) {
      const dx = P[b].x - P[a].x, dy = P[b].y - P[a].y, d = Math.max(Math.hypot(dx, dy), 1);
      const f = (d - 95) * 0.05;
      F[a].x += f * dx / d; F[a].y += f * dy / d; F[b].x -= f * dx / d; F[b].y -= f * dy / d;
    }
    for (let i = 0; i < n; i++) {
      if (nodes[i].id === rootId) continue;
      F[i].x -= P[i].x * 0.012; F[i].y -= P[i].y * 0.012;
      const m = Math.hypot(F[i].x, F[i].y), cap = 18 * cool + 1;
      const s = m > cap ? cap / m : 1;
      P[i].x += F[i].x * s; P[i].y += F[i].y * s;
    }
  }
  return P;
}

function drawGraph(host, c) {
  const g = c.graph || { nodes: [], edges: [] };
  if (g.nodes.length < 2) { host.innerHTML = '<div class="empty">Not enough connections to draw yet.</div>'; return; }
  const P = layoutGraph(g.nodes, g.edges, c.root);
  const idx = new Map(g.nodes.map((d, i) => [d.id, i]));
  const xs = P.map(p => p.x), ys = P.map(p => p.y);
  const minX = Math.min(...xs) - 70, maxX = Math.max(...xs) + 70, minY = Math.min(...ys) - 50, maxY = Math.max(...ys) + 50;
  const types = [...new Set(g.nodes.map(n => n.type))];
  const busy = g.nodes.length > 28;
  const showLabel = n => !busy || n.id === c.root || !['sub'].includes(n.type);
  host.innerHTML = `
    <div class="legend">${types.map(t => `<span><i style="background:${NODE_STYLE[t]?.[0] || '#999'}"></i>${NODE_STYLE[t]?.[1] || t}</span>`).join('')}</div>
    <div class="graphBox" id="gbox">
      <svg id="gsvg" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}" preserveAspectRatio="xMidYMid meet"><g id="world">
        ${g.edges.map(e => { const a = P[idx.get(e.a)], b = P[idx.get(e.b)]; return a && b ? `<line class="edge" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><title>${esc(e.label)}</title></line>` : ''; }).join('')}
        ${g.nodes.map((n, i) => {
          const r = n.id === c.root ? 13 : n.type === 'domain' ? 9 : 7;
          return `<g class="node ${n.id === c.root ? 'root' : ''}" data-node="${esc(n.id)}" transform="translate(${P[i].x},${P[i].y})">
            <circle r="${r + 10}" fill="transparent" stroke="none"></circle>
            <circle r="${r}" fill="${NODE_STYLE[n.type]?.[0] || '#999'}"></circle>
            ${showLabel(n) ? `<text y="${r + 12}" text-anchor="middle">${esc(short(n.label, 22))}</text>` : ''}</g>`;
        }).join('')}
      </g></svg>
      <div class="zoomBtns"><button data-z="1.3">+</button><button data-z="0.77">−</button><button data-z="0">⌂</button></div>
    </div>
    <p class="small dim">Drag to move · pinch or +/− to zoom · tap a dot for details and to pivot from it.${busy ? ' Subdomain names are hidden to keep it readable — tap a dot to see one.' : ''}</p>`;
  const box = $('#gbox'), world = $('#world');
  let k = 1, tx = 0, ty = 0;
  const apply = () => world.setAttribute('transform', `translate(${tx},${ty}) scale(${k})`);
  const svg = $('#gsvg'); const vb = svg.viewBox.baseVal;
  const unit = () => vb.width / box.clientWidth; // svg units per css px (approx.)
  $$('.zoomBtns button', box).forEach(b => b.onclick = e => {
    e.stopPropagation(); const z = +b.dataset.z;
    if (!z) { k = 1; tx = 0; ty = 0; } else {
      const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
      tx = cx - (cx - tx) * z; ty = cy - (cy - ty) * z; k *= z;
    }
    apply();
  });
  const pts = new Map(); let moved = 0, pinch0 = null;
  box.addEventListener('pointerdown', e => { if (e.target.closest('.zoomBtns')) return; box.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), k }; } });
  box.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved += Math.abs(dx) + Math.abs(dy); tx += dx * unit(); ty += dy * unit(); apply(); }
    else if (pts.size === 2 && pinch0) {
      moved = 99; const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      const nk = Math.min(6, Math.max(0.3, pinch0.k * d / pinch0.d)); const z = nk / k;
      const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2; tx = cx - (cx - tx) * z; ty = cy - (cy - ty) * z; k = nk; apply();
    }
  });
  const up = e => {
    const wasTap = pts.size === 1 && moved < 8; pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null;
    if (!wasTap) return;
    const hit = document.elementsFromPoint(e.clientX, e.clientY).map(el => el.closest && el.closest('[data-node]')).find(Boolean);
    if (hit) nodeSheet(c, hit.dataset.node);
  };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch0 = null; });
  box.addEventListener('wheel', e => { e.preventDefault(); const z = e.deltaY < 0 ? 1.15 : 0.87; const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2; tx = cx - (cx - tx) * z; ty = cy - (cy - ty) * z; k *= z; apply(); }, { passive: false });
}

function nodeSheet(c, id) {
  const n = (c.graph.nodes || []).find(x => x.id === id); if (!n) return;
  const allLinks = c.graph.edges.filter(e => e.a === id || e.b === id).map(e => {
    const other = c.graph.nodes.find(x => x.id === (e.a === id ? e.b : e.a));
    if (!other) return '';
    return e.a === id ? `${e.label} → ${other.label}` : `${other.label} · ${e.label} this`;
  }).filter(Boolean);
  const links = allLinks.length > 14 ? [...allLinks.slice(0, 14), `+ ${allLinks.length - 14} more`] : allLinks;
  const value = n.data.full || n.data.token || n.label;
  const pivotable = ['domain', 'sub', 'ip', 'mx', 'ns', 'email', 'url'].includes(n.type) ? parseTarget(n.data.full || n.label) : null;
  const d = n.data;
  openSheet(`
    <div class="kicker" style="color:${NODE_STYLE[n.type]?.[0]}">${NODE_STYLE[n.type]?.[1] || n.type}</div>
    <h3 class="mono" style="font-size:16px;margin:6px 0 10px;word-break:break-all">${esc(value)}</h3>
    ${plainP(PLAIN_NODES[n.type])}
    <dl class="kv">
      ${d.org ? `<dt>Org</dt><dd>${esc(d.org)}</dd>` : ''}${d.where ? `<dt>Location</dt><dd>${esc(d.where)}</dd>` : ''}
      ${d.holder ? `<dt>Holder</dt><dd>${esc(d.holder)}</dd>` : ''}${d.prefix ? `<dt>Prefix</dt><dd class="mono">${esc(d.prefix)}</dd>` : ''}
      ${d.hint ? `<dt>Why it matters</dt><dd>${esc(d.hint)}</dd>` : ''}
      <dt>Connections</dt><dd class="small">${links.map(esc).join('<br>') || '—'}</dd>
    </dl>
    <div class="row" style="margin-top:16px">
      ${pivotable && !S.pivot.run ? `<button class="btn primary" data-a="pivot">Pivot on this</button>` : ''}
      ${['domain', 'sub'].includes(n.type) ? `<button class="btn" data-a="watch">Watch</button>` : ''}
      <button class="btn" data-a="search">Search web ↗</button>
      <button class="btn ghost" data-a="copy">Copy</button>
    </div>`, sh => sh.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'pivot') { closeSheet(); startPivot(pivotable, c); }
    if (a === 'watch') { closeSheet(); addWatch(n.label); }
    if (a === 'search') searchWeb(value);
    if (a === 'copy') copy(value);
  }));
}

/* ================= HUNT ================= */
function renderHunt() {
  const H = S.hunt;
  const reg = H.results ? H.results.filter(r => r && r.registered) : [];
  reg.sort((a, b) => (b.mail - a.mail) || a.domain.localeCompare(b.domain));
  const free = H.results ? H.results.filter(r => r && r.registered === false).length : 0;
  view().innerHTML = `
    <div class="kicker">Lookalike hunter</div>
    <h1>Who’s dressed up<br>as this domain?</h1>
    <p class="mute">Generates hundreds of typo, look-alike-letter and fake-ending versions of a domain, then checks which ones someone has already registered — and which can send email.</p>
    <form class="sight" id="hf" autocomplete="off">
      <svg viewBox="0 0 24 24" stroke-width="1.6"><circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/></svg>
      <input id="hin" placeholder="yourbrand.com" value="${esc(H.domain)}" autocapitalize="off" autocorrect="off" spellcheck="false" ${H.running ? 'disabled' : ''}>
    </form>
    <button class="btn primary block" id="hgo" ${H.running ? 'disabled' : ''}>${H.running ? 'Hunting…' : 'Hunt lookalikes'}</button>
    ${H.running || H.results ? `<div class="progress"><i style="width:${H.total ? (H.done / H.total * 100).toFixed(1) : 0}%"></i></div>
      <div class="row small mute"><span>${H.done}/${H.total} checked</span><span class="grow"></span>${H.running ? '<span class="dots">checking</span>' : ''}</div>` : ''}
    ${H.results ? `
      <div class="chips">
        <span class="chip ${reg.length ? 'med' : 'ok'}">${reg.length} registered</span>
        <span class="chip ${reg.some(r => r.mail) ? 'hi' : 'ok'}">${reg.filter(r => r.mail).length} can send email</span>
        <span class="chip">${free} still free</span>
      </div>
      ${reg.length ? `<ul class="list">${reg.map(r => `
        <li class="tap" data-dom="${esc(r.domain)}"><div class="main"><div class="t mono" style="font-size:14px">${esc(r.domain)}</div>
        <div class="s">${esc(r.tech)}${r.ips && r.ips.length ? ' · ' + esc(r.ips.slice(0, 2).join(', ')) : ' · no website'}</div></div>
        ${r.mail ? '<span class="chip hi">mail</span>' : ''}<span class="dim">›</span></li>`).join('')}</ul>`
      : H.running ? '' : `<div class="empty">${ICON.empty}None of the ${H.total} variations are registered. Clean.</div>`}
      ${!H.running && H.results ? `<div class="row" style="margin-top:12px">
        <button class="btn" id="hWatch">Alert me on new lookalikes</button>
        ${H.caseId ? `<button class="btn" id="hCase">Open as case</button>` : ''}</div>
        <p class="note">“Can send email” means the lookalike has mail servers — the setup phishers need to email your customers or staff. ${free ? `${free} variations are unregistered; you could register the riskiest ones yourself.` : ''}</p>` : ''}
    ` : ''}`;
  const inp = $('#hin');
  const go_ = e => { e && e.preventDefault(); huntStart(inp.value); };
  $('#hf').addEventListener('submit', go_); $('#hgo').addEventListener('click', go_);
  $$('[data-dom]').forEach(li => li.onclick = () => {
    const r = reg.find(x => x.domain === li.dataset.dom);
    openSheet(`<div class="kicker">${esc(r.tech)}</div><h3 class="mono" style="margin:6px 0 10px">${esc(r.domain)}</h3>
      <dl class="kv"><dt>Website IPs</dt><dd class="mono">${esc((r.ips || []).join(', ') || 'none')}</dd><dt>Can send email</dt><dd>${r.mail ? '<b style="color:var(--red)">Yes — has mail servers</b>' : 'No'}</dd></dl>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-a="pivot">Pivot on it</button><button class="btn" data-a="copy">Copy</button></div>`,
    sh => sh.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'pivot') { closeSheet(); go('pivot'); startPivot({ kind: 'domain', value: r.domain, host: r.domain }); }
      if (a === 'copy') copy(r.domain);
    }));
  });
  if ($('#hWatch')) $('#hWatch').onclick = () => addWatch(H.domain, { look: true });
  if ($('#hCase')) $('#hCase').onclick = () => openCase(H.caseId);
}

async function huntStart(raw) {
  const H = S.hunt;
  const t = parseTarget(raw);
  const host = t && (t.host || (t.kind === 'domain' && t.value));
  if (!host) return toast('Enter a domain like yourbrand.com');
  const { reg, list } = lookalikes(host, 400);
  Object.assign(H, { domain: reg, running: true, done: 0, total: list.length, results: [], caseId: null });
  renderHunt();
  let last = 0;
  const res = await pool(list, 10, async item => { const r = await checkLookalike(item); H.results.push(r); return r; }, d => {
    H.done = d;
    if (S.tab === 'hunt' && Date.now() - last > 300) { last = Date.now(); renderHunt(); }
  });
  H.results = res; H.running = false;
  H.caseId = saveHuntCase(reg, res);
  buzz(res.some(r => r && r.mail) ? 'alert' : 'done');
  if (S.tab === 'hunt') renderHunt(); else toast(`Lookalike hunt for ${reg} finished`);
}

function saveHuntCase(reg, res) {
  const run = new Run({ kind: 'hunt', value: reg });
  const R = run.g.add('domain', reg); run.c.root = R;
  run.c.steps.push({ name: `Checked ${res.length} variations of ${reg}`, subject: reg, status: 'ok' });
  const hits = res.filter(r => r && r.registered);
  hits.forEach(r => {
    const n = run.g.add('domain', r.domain); run.g.link(n, R, 'imitates');
    run.find('Registered lookalikes', r.domain, `${r.tech} · ${r.mail ? 'CAN SEND EMAIL' : 'no mail'} · ${(r.ips || []).join(', ') || 'no website'}`);
    run.c.evidence.push({ tool: 'DNS A', url: `https://dns.google/resolve?name=${r.domain}&type=A`, at: new Date().toISOString(), status: 200, bytes: 0, sha256: sha256(JSON.stringify(r.ips || [])) });
    if (r.mail) run.flag('high', `${r.domain} is registered and can send email (${r.tech}).`);
  });
  if (!hits.length) run.flag('ok', `None of ${res.length} variations are registered.`);
  else run.flag('med', `${hits.length} of ${res.length} variations are registered by someone.`);
  run.save();
  return run.c.id;
}

/* ================= WATCH ================= */
function addWatch(domain, opts = {}) {
  const t = parseTarget(domain);
  if (t && t.kind === 'email') {
    const ws = store.get('watches', []);
    if (ws.some(x => x.target === t.value)) { toast('Already watching'); return go('watch'); }
    const w = { id: uid(), kind: 'email', target: t.value, checks: { breach: true }, base: null, last: null, added: Date.now() };
    ws.unshift(w); store.set('watches', ws); toast(`Watching ${t.value} for new breaches`); checkWatch(w.id); return go('watch');
  }
  const host = toAsciiHost(domain);
  if (!isDomain(host)) return toast('Not a valid domain');
  const ws = store.get('watches', []);
  let w = ws.find(x => x.target === host);
  if (w) { if (opts.look) { w.checks.look = true; store.set('watches', ws); toast('Lookalike alerts added'); } else toast('Already watching'); }
  else {
    w = { id: uid(), target: host, checks: { ...defaultChecks(), ...opts }, base: null, last: null, added: Date.now() };
    ws.unshift(w); store.set('watches', ws); toast(`Watching ${host} — saving a baseline`);
    checkWatch(w.id);
  }
  go('watch');
}

const watchBusy = new Set();
async function checkWatch(id) {
  if (watchBusy.has(id)) return;
  watchBusy.add(id); if (S.tab === 'watch') renderWatch();
  try {
    const ws = store.get('watches', []); const w = ws.find(x => x.id === id); if (!w) return;
    const fresh = await runWatch(w);
    const now = store.get('watches', []); const i = now.findIndex(x => x.id === id);
    if (i >= 0) { now[i] = w; store.set('watches', now); }
    if (fresh.length) { store.set('alerts', [...fresh, ...store.get('alerts', [])].slice(0, 200)); toast(plural(fresh.length, 'change') + ' spotted'); buzz('alert'); }
  } finally { watchBusy.delete(id); if (S.tab === 'watch') renderWatch(); updateBadge(); }
}

function renderWatch() {
  const ws = store.get('watches', []), alerts = store.get('alerts', []), bg = store.get('bg', { on: false, hours: 6 });
  const unread = alerts.filter(a => !a.read).length;
  view().innerHTML = `
    <div class="kicker">Watchlist</div>
    <h1>Changes find you.</h1>
    <p class="mute">Nightjar re-checks each domain and tells you when its DNS, subdomains, certificate or uptime changes — or when someone registers a lookalike.</p>

    <div class="card">
      <div class="head"><h3>Alerts ${unread ? `<span class="chip hi">${unread} new</span>` : ''}</h3>
      ${alerts.length ? `<button class="btn sm ghost" id="aRead">${unread ? 'Mark read' : 'Clear'}</button>` : ''}</div>
      ${alerts.length ? `<ul class="list">${alerts.slice(0, 30).map(a => `<li><div class="main"><div class="small" style="${a.read ? 'color:var(--mute)' : ''}">${esc(a.text)}</div><div class="s">${ago(a.at)}</div></div>
        <span class="chip ${a.level === 'high' ? 'hi' : a.level === 'med' ? 'med' : a.level === 'ok' ? 'ok' : ''}">${LEVEL_TAG[a.level] || ''}</span></li>`).join('')}</ul>`
      : '<p class="mute small">No alerts yet. The first check saves a baseline; alerts start from the second.</p>'}
    </div>

    ${IS_WEB ? `<div class="card"><h3>Checks while Nightjar is open</h3><p class="small mute">Browsers don’t let web apps run in the background, so Nightjar re-checks your watchlist whenever it’s open (every ${store.get('bg', { hours: 6 }).hours || 6} hours at most) and can show a notification. For true background alerts, use the Android app.</p>
      <div class="row"><button class="btn sm" id="webNotif">${'Notification' in window && Notification.permission === 'granted' ? 'Notifications on ✓' : 'Allow notifications'}</button></div></div>` : ''}
    <div class="card ${IS_WEB ? 'hidden' : ''}">
      <div class="toggle"><div><h3>Check automatically</h3><div class="small mute">Runs in the background and sends a notification when something changes.</div></div>
        <label class="switch"><input type="checkbox" id="bgOn" ${bg.on ? 'checked' : ''}><i></i></label></div>
      <label class="field" style="margin-bottom:0"><span>How often</span><select id="bgH">
        ${[3, 6, 12, 24].map(h => `<option value="${h}" ${bg.hours === h ? 'selected' : ''}>Every ${h} hours</option>`).join('')}</select></label>
    </div>

    <div class="card">
      <h3>Add a domain or email</h3>
      <label class="field"><span>Domain or email</span><input id="wIn" placeholder="example.com or you@mail.com" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <p class="small mute" style="margin:-4px 0 6px">For an email address Nightjar watches for new data breaches; the boxes below apply to domains.</p>
      <label class="check"><input type="checkbox" id="cDns" checked> DNS (IPs, nameservers, mail servers)</label>
      <label class="check"><input type="checkbox" id="cSubs" checked> New subdomains (certificate logs)</label>
      <label class="check"><input type="checkbox" id="cSite" checked> Website up/down &amp; certificate</label>
      <label class="check"><input type="checkbox" id="cLook"> New lookalike domains <span class="dim small">(slower)</span></label>
      <button class="btn primary block" id="wAdd">Start watching</button>
    </div>

    <div class="head row"><h2 class="grow">Watching ${ws.length ? `<span class="dim">(${ws.length})</span>` : ''}</h2>
      ${ws.length > 1 ? '<button class="btn sm" id="wAll">Check all</button>' : ''}</div>
    ${ws.length ? `<ul class="list">${ws.map(w => `
      <li><div class="main"><div class="t mono" style="font-size:14px">${esc(w.target)}</div>
        <div class="s">${Object.entries(w.checks).filter(([, v]) => v).map(([k]) => ({ dns: 'DNS', subs: 'Subdomains', site: 'Site', look: 'Lookalikes', breach: 'New breaches' })[k]).join(' · ')}</div>
        <div class="s">${watchBusy.has(w.id) ? '<span class="dots" style="color:var(--amber)">checking</span>' : w.last ? `Checked ${ago(w.last)}${w.base?.subs ? ` · ${w.base.subs.length} subdomains known` : ''}${w.base?.breaches ? ` · in ${plural(w.base.breaches.length, 'breach', 'breaches')}` : ''}` : 'Not checked yet'}</div>
        ${w.errors && w.errors.length ? `<div class="s" style="color:var(--orange)">${esc(w.errors.join(' · '))}</div>` : ''}</div>
        <button class="btn sm" data-chk="${w.id}" ${watchBusy.has(w.id) ? 'disabled' : ''}>Check</button>
        <button class="btn sm ghost danger" data-del="${w.id}">✕</button></li>`).join('')}</ul>`
    : `<div class="empty">${ICON.empty}Nothing on the watchlist yet.</div>`}`;

  $('#aRead') && ($('#aRead').onclick = () => {
    store.set('alerts', unread ? alerts.map(a => ({ ...a, read: true })) : []); renderWatch(); updateBadge();
  });
  $('#wAdd').onclick = () => {
    const v = $('#wIn').value; const t = parseTarget(v); const host = t && (t.host || t.value);
    if (t && t.kind === 'email') return addWatch(t.value);
    if (!host || t.kind === 'ip') return toast('Enter a domain like example.com or an email');
    addWatch(host, { dns: $('#cDns').checked, subs: $('#cSubs').checked, site: $('#cSite').checked, look: $('#cLook').checked });
  };
  $$('[data-chk]').forEach(b => b.onclick = () => checkWatch(b.dataset.chk));
  $$('[data-del]').forEach(b => b.onclick = async () => {
    const w = ws.find(x => x.id === b.dataset.del);
    if (!await confirmSheet(`Stop watching ${w.target}?`, 'Its baseline will be deleted.', 'Remove')) return;
    store.set('watches', store.get('watches', []).filter(x => x.id !== w.id)); renderWatch();
  });
  $('#wAll') && ($('#wAll').onclick = () => ws.forEach(w => checkWatch(w.id)));
  const saveBg = async () => {
    const on = $('#bgOn').checked, hours = +$('#bgH').value;
    if (on) {
      const p = await ensurePerm('notifications').catch(() => ({ granted: false }));
      if (!p.granted) toast('Notifications are off — alerts will only show inside the app');
    }
    try { await N.call('schedule', { enabled: on, hours }); store.set('bg', { on, hours }); toast(on ? `Checking every ${hours} hours` : 'Automatic checks off'); }
    catch (e) { toast(e.message); $('#bgOn').checked = false; }
  };
  if ($('#webNotif')) $('#webNotif').onclick = async () => { const p = await N.call('requestPerm', { group: 'notifications' }); toast(p.granted ? 'Notifications on' : 'Notifications blocked in browser settings'); renderWatch(); };
  $('#bgOn').onchange = saveBg; $('#bgH').onchange = () => { if ($('#bgOn').checked) saveBg(); else store.set('bg', { on: false, hours: +$('#bgH').value }); };
}

/* ================= SWEEP ================= */
const CAM_SSID = /(cam|ipc|hdcam|wyze|ezviz|hikvision|hik-|dahua|imou|reolink|blink|arlo|yi[-_ ]?home|kami|v380|icsee|xmeye|jooan|tapo[_ -]?c|eufy|dvr|nvr|esp_|esp32|espressif|tuya|smart ?life|lifesmart|spy|nanny)/i;
const CAM_HTTP = /(camera|ipcam|ipc|webcam|nvr|dvr|netsurveillance|hikvision|dahua|onvif|surveillance|boa\/|goahead|thttpd|uc-httpd|hipcam|xiongmai|anyka)/i;
const PORT_INFO = {
  554: ['hi', 'RTSP — live video stream'], 8554: ['hi', 'RTSP — live video stream'], 37777: ['hi', 'Dahua camera/recorder protocol'],
  34567: ['hi', 'XMeye DVR/camera protocol'], 8899: ['med', 'ONVIF — common on IP cameras'], 8000: ['med', 'Hikvision SDK port (also other apps)'],
  1935: ['med', 'RTMP — video streaming'], 6668: ['med', 'Tuya smart device'], 80: ['', 'Web page'], 81: ['', 'Web page'], 88: ['', 'Web page'],
  443: ['', 'Secure web page'], 8080: ['', 'Web page'], 5000: ['', 'Web/UPnP'], 9000: ['', 'Web/admin']
};

function renderSweep() {
  const W = S.sweep;
  view().innerHTML = `
    <div class="kicker">Counter-surveillance</div>
    <h1>${W.mode === 'room' ? 'Sweep the room.' : W.mode === 'wifi' ? 'Is this Wi-Fi safe?' : 'Check this phone.'}</h1>
    <div class="seg" id="smode"><button data-m="room" class="${W.mode === 'room' ? 'on' : ''}">Room</button><button data-m="wifi" class="${W.mode === 'wifi' ? 'on' : ''}">Wi-Fi</button><button data-m="phone" class="${W.mode === 'phone' ? 'on' : ''}">Spyware</button></div>
    <div id="sbody"></div>`;
  $$('#smode button').forEach(b => b.onclick = () => { stopSensors(); W.mode = b.dataset.m; renderSweep(); });
  W.mode === 'room' ? renderRoom() : W.mode === 'wifi' ? renderWifiMode() : renderPhone();
}

function roomSummary() {
  const W = S.sweep; const parts = [];
  if (W.wifi && !W.wifi.error) parts.push(`${W.wifi.flagged.length} suspicious Wi-Fi`);
  if (W.lan && !W.lan.error) parts.push(`${W.lan.likely.length} likely camera${W.lan.likely.length === 1 ? '' : 's'} on network`);
  if (W.ble && !W.ble.error) parts.push(`${W.ble.trackers.length} tracker${W.ble.trackers.length === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : '';
}

function renderRoom() {
  const W = S.sweep, sum = roomSummary();
  $('#sbody').innerHTML = `
    <p class="mute">For a rental, hotel or meeting room. Run each check; together they catch most hidden cameras, recorders and trackers. No single check is proof.</p>
    ${sum ? `<div class="flag ${/[1-9]/.test(sum) ? 'med' : 'ok'}"><b>SO FAR</b><span>${esc(sum)}</span></div>` : ''}
    ${IS_WEB ? '' : plainSwitchHtml()}
    ${IS_WEB ? '<div class="note">Checks 1–3 need the Android app: browsers can’t scan Wi-Fi, your local network or Bluetooth. The lens finder and magnetic sweep work here.</div>' : ''}
    <div class="card ${IS_WEB ? 'appOnly' : ''}"><div class="head"><h3>1 · Wi-Fi networks nearby</h3>${IS_WEB ? '<span class="chip">Android app</span>' : `<button class="btn sm" id="rWifi">${W.wifi ? 'Rescan' : 'Scan'}</button>`}</div>
      <p class="small mute">Cameras often broadcast their own setup network.</p><div id="oWifi">${wifiHtml()}</div></div>

    <div class="card ${IS_WEB ? 'appOnly' : ''}"><div class="head"><h3>2 · Devices on this Wi-Fi</h3>${IS_WEB ? '<span class="chip">Android app</span>' : `<button class="btn sm" id="rLan" ${W.lanProg ? 'disabled' : ''}>${W.lanProg ? 'Scanning' : W.lan ? 'Rescan' : 'Scan'}</button>`}</div>
      <p class="small mute">Connect to the room’s Wi-Fi first. Looks for video-stream ports and camera web pages.</p><div id="oLan">${lanHtml()}</div></div>

    <div class="card ${IS_WEB ? 'appOnly' : ''}"><div class="head"><h3>3 · Bluetooth trackers</h3>${IS_WEB ? '<span class="chip">Android app</span>' : `<button class="btn sm" id="rBle" ${W.bleLeft || W.tail ? 'disabled' : ''}>${W.bleLeft && !W.tail ? W.bleLeft + 's' : W.ble ? 'Rescan' : 'Scan 15s'}</button>`}</div>
      <p class="small mute">AirTags, SmartTags, Tiles and Google Find My tags — plus devices named like cameras.</p><div id="oBle">${bleHtml()}</div>
      <div class="tailbox ${W.tail ? 'on' : ''} ${IS_WEB ? 'hidden' : ''}">
        <div class="head"><div><b>Tail mode</b><div class="small mute">${W.tail ? `Scan ${W.tail.n} · ${Math.round((Date.now() - W.tail.start) / 60000)} min · next in <span id="tailNext">${W.tail.next}</span>s` : 'Rescans every minute for up to 30 minutes and remembers each tracker. Keep this screen open while you walk or drive.'}</div></div>
        <button class="btn sm ${W.tail ? 'danger' : ''}" id="rTail">${W.tail ? 'Stop' : 'Start'}</button></div>
        ${tailHtml()}
      </div>
      ${guardBoxHtml()}</div>

    <div class="card"><div class="head"><h3>4 · Lens &amp; infrared finder</h3><button class="btn sm" id="rCam">${W.camOn ? 'Stop' : 'Start'}</button></div>
      <p class="small mute">Dim the lights. Use the <b>back</b> camera with the torch and sweep slowly — lenses throw back a tight bright dot (circled). Then try the <b>front</b> camera: it often shows night-vision IR lights as a purple-white glow.</p>
      <div id="oCam">${W.camOn ? camHtml() : ''}</div></div>

    <div class="card"><div class="head"><h3>5 · Magnetic sweep</h3><button class="btn sm" id="rMag">${W.magOn ? 'Stop' : 'Start'}</button></div>
      <p class="small mute">Hold the phone away from everything and tap Calibrate. Then move the top of the phone slowly along smoke alarms, clocks, chargers and vents. Hidden electronics make the number jump.</p>
      <div id="oMag">${W.magOn ? magHtml() : ''}</div></div>`;
  if (!IS_WEB) {
    $('#rWifi').onclick = doWifi; $('#rLan').onclick = doLan; $('#rBle').onclick = () => doBle();
    $('#rTail').onclick = () => S.sweep.tail ? stopTail() : startTail();
    bindGuard();
  }
  $('#rCam').onclick = () => W.camOn ? stopCam() : startCam();
  $('#rMag').onclick = () => W.magOn ? stopMag() : startMag();
  if (W.camOn) bindCam(); if (W.magOn) bindMag();
}

/* --- Wi-Fi --- */
async function doWifi() {
  const W = S.sweep; $('#oWifi').innerHTML = '<p class="dots small mute">Scanning</p>';
  try {
    const p = await ensurePerm('location');
    if (!p.granted) throw new Error('needs_location');
    const r = await N.call('wifiScan');
    const nets = r.networks.sort((a, b) => b.level - a.level);
    const flagged = nets.filter(n => CAM_SSID.test(n.ssid) || (!n.ssid && n.level > -60));
    W.wifi = { nets, flagged, fresh: r.fresh };
  } catch (e) { W.wifi = { error: e }; }
  if (S.tab === 'sweep' && W.mode === 'room') renderRoom();
}
function wifiHtml() {
  const w = S.sweep.wifi; if (!w) return '';
  if (w.error) return nativeErrorHtml(w.error);
  const near = lvl => lvl > -50 ? 'very close' : lvl > -65 ? 'close' : lvl > -75 ? 'nearby' : 'far';
  return `${w.flagged.length ? w.flagged.map(n => `<div class="flag high"><b>CHECK</b><span><span class="mono">${esc(n.ssid || '(hidden network)')}</span> · ${n.level} dBm (${near(n.level)})<br><span class="small mute">${n.ssid ? 'Name matches a camera or smart-device brand/setup pattern.' : 'Hidden network with a strong signal — something close is broadcasting.'}</span></span></div>`).join('')
    : '<div class="flag ok"><b>CLEAR</b><span>No camera-style network names nearby.</span></div>'}
    ${plainP('The number is signal strength. Closer to zero means closer to you, so −45 is in the room and −80 is far away.')}
    <details><summary>All ${w.nets.length} networks${w.fresh ? '' : ' (cached — Android limits scans)'}</summary><ul class="list">${w.nets.map(n => `<li><div class="main"><div class="t mono" style="font-size:13px">${esc(n.ssid || '(hidden)')}</div><div class="s">${esc(n.bssid)} · ${n.freq} MHz</div></div><span class="mono small">${n.level}</span></li>`).join('')}</ul></details>`;
}

/* --- LAN --- */
async function doLan() {
  const W = S.sweep; W.lanProg = { done: 0, total: 254 }; renderRoom();
  const off = N.on('lan', d => { W.lanProg = d; const o = $('#oLan'); if (o) o.innerHTML = lanHtml(); });
  try {
    const r = await N.call('lanScan');
    r.hosts.forEach(h => {
      const sig = [h.http?.title, h.http?.server, h.http?.realm, h.name].filter(Boolean).join(' ');
      h.cam = h.ports.some(p => PORT_INFO[p]?.[0] === 'hi') || CAM_HTTP.test(sig) ? 'likely' : h.ports.some(p => PORT_INFO[p]?.[0] === 'med') ? 'possible' : '';
      h.gw = h.ip === r.gateway;
    });
    if (r.hosts.some(h => h.cam === 'likely' && !h.gw)) buzz('alert');
    W.lan = { ...r, likely: r.hosts.filter(h => h.cam === 'likely' && !h.gw), possible: r.hosts.filter(h => h.cam === 'possible' && !h.gw) };
  } catch (e) { W.lan = { error: e }; }
  off(); W.lanProg = null;
  if (S.tab === 'sweep' && W.mode === 'room') renderRoom();
}
function lanHtml() {
  const W = S.sweep;
  if (W.lanProg) return `<div class="progress"><i style="width:${(W.lanProg.done / W.lanProg.total * 100).toFixed(0)}%"></i></div><p class="small mute">${W.lanProg.done}/${W.lanProg.total} addresses</p>`;
  const l = W.lan; if (!l) return '';
  if (l.error) return nativeErrorHtml(l.error);
  const hostLi = h => `<li><div class="main"><div class="t mono" style="font-size:13px">${esc(h.ip)}${h.gw ? ' · router' : ''}${h.ip === l.self ? ' · you' : ''}</div>
    <div class="s">${esc([h.name, h.http?.title, h.http?.server].filter(Boolean).join(' · ') || 'unnamed device')}</div>
    <div class="s">${h.ports.map(p => `${p}${PORT_INFO[p] ? ' ' + PORT_INFO[p][1] : ''}`).map(esc).join(' · ')}</div></div>
    ${h.cam === 'likely' ? '<span class="chip hi">camera?</span>' : h.cam === 'possible' ? '<span class="chip med">maybe</span>' : ''}</li>`;
  return `${l.likely.length ? `<div class="flag high"><b>FOUND</b><span>${plural(l.likely.length, 'device')} on this network behave${l.likely.length === 1 ? 's' : ''} like a camera or video recorder.</span></div>` : '<div class="flag ok"><b>CLEAR</b><span>No device streaming video or showing a camera web page.</span></div>'}
    ${l.possible.length ? `<div class="flag med"><b>MAYBE</b><span>${plural(l.possible.length, 'device')} with ports cameras sometimes use.</span></div>` : ''}
    ${plainP('Each row is one gadget on this Wi-Fi. The numbers with dots are its address here. The other numbers are “doors” it left open, which hint at what it is.')}
    <ul class="list">${[...l.likely, ...l.possible].map(hostLi).join('')}</ul>
    <details><summary>All ${l.hosts.length} responding devices</summary><ul class="list">${l.hosts.map(hostLi).join('')}</ul></details>
    <p class="note">Scanned ${l.scanned} addresses around ${esc(l.self)}. Some networks hide devices from each other (guest Wi-Fi) — a clean result there proves less.</p>`;
}

/* --- Bluetooth --- */
function classifyBle(d) {
  const mfg = d.mfg || {}, sd = d.serviceData || {}, sv = d.services || [];
  const apple = mfg['004C'];
  if (apple && apple.startsWith('12')) return ['hi', 'Apple Find My tag (AirTag or Find My accessory) — away from its owner'];
  if (apple && apple.startsWith('07')) return ['med', 'Apple Find My device (setup/nearby mode)'];
  if (sd.FD5A || sv.includes('FD5A')) return ['hi', 'Samsung SmartTag'];
  if (sd.FEED || sv.includes('FEED') || sd.FEEC || sv.includes('FEEC')) return ['hi', 'Tile tracker'];
  if (sd.FEAA && /^4[01]/.test(sd.FEAA)) return ['hi', 'Google Find My Device tag'];
  if (d.name && /(cam|camera|ipc|spy|recorder|dvr|mic|bug)/i.test(d.name)) return ['med', 'Name suggests a camera or recorder'];
  return null;
}
async function doBle(seconds = 15) {
  const W = S.sweep;
  try {
    const p = await ensurePerm('bluetooth');
    if (!p.granted) throw new Error('needs_bluetooth');
    if (!p.bluetoothOn) throw new Error('bluetooth_off');
    W.bleLeft = seconds; if (S.tab === 'sweep' && W.mode === 'room') renderRoom();
    const tick = setInterval(() => { W.bleLeft = Math.max(1, W.bleLeft - 1); const b = $('#rBle'); if (b && !W.tail) b.textContent = W.bleLeft + 's'; }, 1000);
    try {
      const [r, loc] = await Promise.all([N.call('bleScan', { seconds }), N.call('location').catch(() => null)]);
      const devs = r.devices.map(d => ({ ...d, cls: classifyBle(d) })).sort((a, b) => b.rssi - a.rssi);
      W.ble = { devs, trackers: devs.filter(d => d.cls && d.cls[0] === 'hi'), odd: devs.filter(d => d.cls && d.cls[0] === 'med'), at: Date.now() };
      const following = recordTrackers(W.ble.trackers, loc);
      if (following.length) { buzz('alert'); toast(`${following[0].label} seems to be moving with you`); N.call('notify', { title: 'Nightjar: a tracker may be following you', body: `${following[0].label} was seen over ${Math.round((following[0].last - following[0].first) / 60000)} minutes and ${following[0].moved} m of travel.` }).catch(() => {}); }
      else if (W.ble.trackers.length) buzz('tick');
    } finally { clearInterval(tick); }
  } catch (e) { W.ble = { error: e }; }
  W.bleLeft = 0;
  if (S.tab === 'sweep' && W.mode === 'room') renderRoom();
}

async function startTail() {
  const W = S.sweep;
  await ensurePerm('location').catch(() => {});
  W.tail = { start: Date.now(), n: 0, next: 0, id: uid() };
  N.call('keepAwake', { on: true }).catch(() => {});
  const myId = W.tail.id;
  const loop = async () => {
    while (W.tail && W.tail.id === myId && Date.now() - W.tail.start < 30 * 60000) {
      W.tail.n++; await doBle(12);
      if (!W.tail || W.tail.id !== myId) return;
      if (W.ble && W.ble.error) { stopTail(); return; }
      for (let n = 48; n > 0; n--) {
        if (!W.tail || W.tail.id !== myId) return;
        W.tail.next = n; const el = $('#tailNext'); if (el) el.textContent = n; await sleep(1000);
      }
    }
    if (W.tail && W.tail.id === myId) { toast('Tail mode finished (30 minutes)'); stopTail(); }
  };
  renderRoom(); loop();
}
function stopTail() {
  if (!S.sweep.tail) return;
  S.sweep.tail = null; N.call('keepAwake', { on: false }).catch(() => {});
  if (S.tab === 'sweep' && S.sweep.mode === 'room') renderRoom();
}
function tailHtml() {
  const h = trackerHistory(); if (!h.length) return '';
  const mins = ms => Math.max(1, Math.round(ms / 60000));
  return `<ul class="list" style="margin-top:6px">${h.slice(0, 8).map(t => `<li><div class="main"><div class="t small">${esc(t.label)}</div>
    <div class="s mono">${esc(t.addr)} · seen ${t.scans.length}× over ${mins(t.last - t.first)} min${t.moved ? ` · ${t.moved >= 1000 ? (t.moved / 1000).toFixed(1) + ' km' : t.moved + ' m'} travelled` : ''} · last ${ago(t.last)}</div></div>
    <span class="chip ${t.state === 'following' ? 'hi' : t.state === 'lingering' ? 'med' : ''}">${t.state === 'following' ? 'following?' : t.state === 'lingering' ? 'sticking' : 'seen'}</span></li>`).join('')}</ul>
    <p class="note">“Following?” = the same tracker stayed with you for 10+ minutes while you moved 300 m+. Apple and Samsung tags change their address about once a day, so check again tomorrow if unsure.</p>`;
}
function bleHtml() {
  const b = S.sweep.ble; if (!b) return '';
  if (b.error) return nativeErrorHtml(b.error);
  const dist = r => r > -55 ? 'within ~1 m' : r > -70 ? 'a few metres' : 'further away';
  const li = d => `<li><div class="main"><div class="t small">${esc(d.cls ? d.cls[1] : d.name || 'Unnamed device')}</div><div class="s mono">${esc(d.addr)}${d.name && d.cls ? ' · ' + esc(d.name) : ''} · ${d.rssi} dBm (${dist(d.rssi)})</div></div>${d.cls ? `<span class="chip ${d.cls[0]}">${d.cls[0] === 'hi' ? 'tracker' : 'check'}</span>` : ''}</li>`;
  return `${b.trackers.length ? `<div class="flag high"><b>FOUND</b><span>${plural(b.trackers.length, 'tracker')} nearby. If one keeps showing up in different places you go, it may be travelling with you.</span></div>` : '<div class="flag ok"><b>CLEAR</b><span>No item trackers heard in 15 seconds.</span></div>'}
    ${plainP('The code with colons is the gadget’s ID. dBm is signal strength: closer to zero means closer to you.')}
    <ul class="list">${[...b.trackers, ...b.odd].map(li).join('')}</ul>
    <details><summary>All ${b.devs.length} Bluetooth devices</summary><ul class="list">${b.devs.map(li).join('')}</ul></details>`;
}

/* --- Lens finder --- */
let camStream = null, camTimer = null, camFacing = 'environment', camBoost = true;
function camHtml() {
  return `<div class="cam ${camBoost ? 'boost' : ''}" id="camBox"><video id="camV" playsinline muted autoplay></video><canvas id="camC"></canvas><div class="hud" id="camHud">starting…</div></div>
    <div class="row" style="margin-top:8px"><button class="btn sm" id="camFlip">${camFacing === 'environment' ? 'Front camera (IR)' : 'Back camera'}</button>
    <button class="btn sm" id="camTorch">Torch</button><button class="btn sm" id="camBoostB">${camBoost ? 'Normal view' : 'Glint boost'}</button></div>`;
}
async function startCam() {
  S.sweep.camOn = true; renderRoom();
}
async function bindCam() {
  const v = $('#camV'), cv = $('#camC'), hud = $('#camHud');
  $('#camFlip').onclick = () => { camFacing = camFacing === 'environment' ? 'user' : 'environment'; killCam(); renderRoom(); };
  $('#camBoostB').onclick = () => { camBoost = !camBoost; $('#camBox').classList.toggle('boost', camBoost); $('#camBoostB').textContent = camBoost ? 'Normal view' : 'Glint boost'; };
  try {
    if (!camStream) camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: camFacing, width: { ideal: 1280 } }, audio: false });
    v.srcObject = camStream; await v.play().catch(() => {});
    const track = camStream.getVideoTracks()[0];
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    let torch = false;
    $('#camTorch').disabled = !caps.torch;
    $('#camTorch').onclick = async () => { torch = !torch; try { await track.applyConstraints({ advanced: [{ torch }] }); } catch (e) { toast('Torch not available on this camera'); } };
    const off = document.createElement('canvas'); off.width = 160; off.height = 120; const ox = off.getContext('2d', { willReadFrequently: true });
    const ctx = cv.getContext('2d');
    clearInterval(camTimer);
    camTimer = setInterval(() => {
      if (!v.videoWidth) return;
      cv.width = cv.clientWidth; cv.height = cv.clientHeight;
      ox.drawImage(v, 0, 0, 160, 120);
      const px = ox.getImageData(0, 0, 160, 120).data;
      // A lens glint is a tiny saturated-bright spot surrounded by darker pixels.
      const hits = [];
      for (let y = 2; y < 118; y += 1) for (let x = 2; x < 158; x += 1) {
        const i = (y * 160 + x) * 4, L = px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11;
        if (L < 240) continue;
        const ring = [[-2, 0], [2, 0], [0, -2], [0, 2]].map(([dx, dy]) => { const j = ((y + dy) * 160 + x + dx) * 4; return px[j] * .3 + px[j + 1] * .59 + px[j + 2] * .11; });
        if (ring.filter(r => r < L - 70).length >= 3 && !hits.some(h => Math.abs(h.x - x) < 5 && Math.abs(h.y - y) < 5)) hits.push({ x, y });
      }
      ctx.clearRect(0, 0, cv.width, cv.height);
      // map 160x120 sample to the cover-fitted video area
      const s = Math.max(cv.width / v.videoWidth, cv.height / v.videoHeight), dw = v.videoWidth * s, dh = v.videoHeight * s;
      const ox0 = (cv.width - dw) / 2, oy0 = (cv.height - dh) / 2;
      ctx.strokeStyle = '#ff5a4e'; ctx.lineWidth = 2;
      hits.slice(0, 12).forEach(h => { ctx.beginPath(); ctx.arc(ox0 + h.x / 160 * dw, oy0 + h.y / 120 * dh, 16, 0, 7); ctx.stroke(); });
      hud.textContent = hits.length ? `${hits.length} bright point${hits.length > 1 ? 's' : ''} — look closer` : 'sweeping…';
    }, 160);
  } catch (e) {
    hud.textContent = 'Camera unavailable: ' + (e.name === 'NotAllowedError' ? 'permission denied' : e.message);
  }
}
function killCam() { clearInterval(camTimer); camTimer = null; if (camStream) camStream.getTracks().forEach(t => t.stop()); camStream = null; }
function stopCam() { killCam(); S.sweep.camOn = false; if (S.tab === 'sweep') renderRoom(); }

/* --- Magnetometer --- */
let magOff = null, magBase = null, magPeak = 0, audioCtx = null, lastBeep = 0;
function magHtml() {
  return `<div class="row"><div class="big" id="magV">--<small> µT</small></div><span class="grow"></span><button class="btn sm" id="magCal">Calibrate</button></div>
    <div class="meter" style="margin-top:10px"><i id="magBar" style="width:0"></i></div>
    <p class="small mute" id="magTxt">${magBase == null ? 'Calibrate in open air first.' : `Baseline ${magBase.toFixed(0)} µT. Sweep slowly; a jump of 20+ is worth a closer look.`}</p>
    ${plainP('This measures magnetism. Metal and electronics make it rise, so a jump is a reason to look, not proof of a bug.')}`;
}
async function startMag() {
  try { await N.call('magStart'); S.sweep.magOn = true; magBase = null; magPeak = 0; renderRoom(); }
  catch (e) { toast(e.message); }
}
function bindMag() {
  magOff && magOff();
  $('#magCal').onclick = () => { magBase = null; magPeak = 0; $('#magTxt').textContent = 'Calibrating…'; };
  let cal = [];
  magOff = N.on('mag', d => {
    const v = $('#magV'); if (!v) return;
    if (magBase == null) {
      cal.push(d.m); if (cal.length >= 12) { magBase = cal.reduce((a, b) => a + b, 0) / cal.length; cal = []; $('#magTxt').textContent = `Baseline ${magBase.toFixed(0)} µT. Sweep slowly; a jump of 20+ is worth a closer look.`; }
      v.innerHTML = d.m.toFixed(0) + '<small> µT</small>'; return;
    }
    const delta = Math.abs(d.m - magBase); magPeak = Math.max(magPeak, delta);
    v.innerHTML = `${delta >= 0 ? '+' : ''}${delta.toFixed(0)}<small> µT · peak +${magPeak.toFixed(0)}</small>`;
    v.style.color = delta > 40 ? 'var(--red)' : delta > 20 ? 'var(--orange)' : '';
    $('#magBar').style.width = Math.min(100, delta / 80 * 100) + '%';
    if (delta > 20 && Date.now() - lastBeep > 300) { lastBeep = Date.now(); beep(400 + Math.min(delta, 120) * 8); }
  });
}
function beep(freq) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; g.gain.value = 0.06; o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.07);
  } catch (e) { }
}
function stopMag() { magOff && magOff(); magOff = null; N.call('magStop').catch(() => {}); S.sweep.magOn = false; if (S.tab === 'sweep') renderRoom(); }
function stopSensors() {
  if (S.sweep.tail) stopTail();
  if (S.sweep.camOn) { killCam(); S.sweep.camOn = false; }
  if (S.sweep.magOn) { magOff && magOff(); magOff = null; N.call('magStop').catch(() => {}); S.sweep.magOn = false; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopSensors(); if (S.tab === 'sweep' && S.sweep.mode === 'room') renderRoom(); } });

/* --- Phone spyware check --- */
const STORES = new Set(['com.android.vending', 'com.google.android.feedback', 'com.amazon.venezia', 'com.sec.android.app.samsungapps',
  'org.fdroid.fdroid', 'com.aurora.store', 'com.huawei.appmarket', 'com.xiaomi.market', 'com.xiaomi.mipicks', 'com.oppo.market', 'com.heytap.market',
  'com.bbk.appstore', 'com.vivo.appstore', 'dev.imranr.obtainium', 'com.looker.droidify', 'com.machiav3lli.fdroid']);
const SPY_PERMS = ['RECORD_AUDIO', 'CAMERA', 'READ_SMS', 'RECEIVE_SMS', 'READ_CALL_LOG', 'ACCESS_BACKGROUND_LOCATION', 'ACCESS_FINE_LOCATION', 'PROCESS_OUTGOING_CALLS', 'READ_CONTACTS'];
const PERM_NAME = { RECORD_AUDIO: 'microphone', CAMERA: 'camera', READ_SMS: 'read texts', RECEIVE_SMS: 'receive texts', SEND_SMS: 'send texts', READ_CALL_LOG: 'call history', ACCESS_BACKGROUND_LOCATION: 'location (always)', ACCESS_FINE_LOCATION: 'precise location', PROCESS_OUTGOING_CALLS: 'outgoing calls', READ_CONTACTS: 'contacts', READ_PHONE_STATE: 'phone status', READ_MEDIA_IMAGES: 'photos', READ_EXTERNAL_STORAGE: 'files', BODY_SENSORS: 'body sensors' };

function parseIOC(yaml) {
  const pk = [], ce = []; let cur = null, key = null;
  for (const raw of yaml.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/\r$/, ''); let m;
    if ((m = line.match(/^- name:\s*(.+)$/))) { cur = m[1].trim().replace(/^['"]|['"]$/g, ''); key = null; continue; }
    if ((m = line.match(/^ {2}(\w+):\s*$/))) { key = m[1]; continue; }
    if (/^ {2}\w+:\s*\S/.test(line)) { key = null; continue; }
    if (cur && key && (m = line.match(/^ {2,4}- (.+)$/))) {
      const v = m[1].trim().replace(/^['"]|['"]$/g, '');
      if (key === 'packages') pk.push([v.toLowerCase(), cur]); else if (key === 'certificates') ce.push([v.toUpperCase(), cur]);
    }
  }
  return { pk, ce };
}
async function loadIOC() {
  const cached = store.get('ioc', null);
  if (cached && Date.now() - cached.at < 86400000) return cached;
  try {
    const r = await http('https://raw.githubusercontent.com/AssoEchap/stalkerware-indicators/master/ioc.yaml', { maxBytes: 3000000, timeout: 20000 });
    if (r.status !== 200) throw new Error('status ' + r.status);
    const p = parseIOC(r.body);
    if (p.pk.length < 50) throw new Error('list looked incomplete');
    const v = { at: Date.now(), ...p }; store.set('ioc', v); return v;
  } catch (e) { return cached ? { ...cached, stale: true } : { pk: [], ce: [], failed: e.message }; }
}

function scoreAudit(a, ioc) {
  const pk = new Map(ioc.pk), ce = new Map(ioc.ce);
  const apps = a.apps.map(app => {
    const why = []; const add = (lvl, txt) => why.push([lvl, txt]);
    const hit = pk.get(app.pkg.toLowerCase()); if (hit) add('critical', `Matches known stalkerware: ${hit}`);
    const chit = app.cert && ce.get(app.cert); if (chit) add('critical', `Signed with a certificate used by stalkerware (${chit})`);
    const side = !app.system && !STORES.has(app.installer);
    const spy = app.granted.filter(p => SPY_PERMS.includes(p));
    if (app.accessibility && !app.system) add(side ? 'high' : 'med', 'Accessibility service is ON — it can read your screen and what you type');
    if (app.deviceAdmin && !app.system) add('high', 'Device administrator — can lock or wipe the phone and resists uninstalling');
    if (!app.launcher && !app.system && spy.length) add('high', `No app icon, yet has: ${spy.map(p => PERM_NAME[p] || p).join(', ')}`);
    if (app.notifListener && !app.system) add('med', 'Reads every notification, including message previews');
    if (side && spy.length) add('med', `Installed outside an app store (${app.installer || 'unknown source'}) and has: ${spy.map(p => PERM_NAME[p] || p).join(', ')}`);
    if (side && app.special.includes('SYSTEM_ALERT_WINDOW') && app.special.includes('RECEIVE_BOOT_COMPLETED') && spy.length) add('info', 'Starts at boot and can draw over other apps');
    why.sort((x, y) => LEVEL_ORDER[x[0]] - LEVEL_ORDER[y[0]]);
    return { ...app, why, level: why.length ? why[0][0] : null, side };
  });
  const dev = a.device, devFlags = [];
  if (dev.userCAs.length) devFlags.push(['high', `${plural(dev.userCAs.length, 'user-added certificate')} installed (${dev.userCAs.map(c => (c.match(/CN=([^,]+)/) || [])[1] || c).join(', ')}). These let whoever installed them read your encrypted traffic — remove them unless you added them for work or school.`]);
  if (dev.adb) devFlags.push(['med', 'USB debugging is ON — anyone with your unlocked phone and a computer can install apps silently.', 'dev']);
  else if (dev.devOptions) devFlags.push(['info', 'Developer options are enabled.', 'dev']);
  if (dev.vpn) devFlags.push(['info', 'A VPN is active. Fine if you set it up yourself; otherwise it can see your traffic.']);
  if (dev.patch) { const age = daysBetween(dev.patch); if (age > 120) devFlags.push(['med', `Security patch is from ${dev.patch} (${age} days old) — update the phone.`]); else devFlags.push(['ok', `Security patch ${dev.patch} is recent.`]); }
  return { apps: apps.sort((x, y) => (LEVEL_ORDER[x.level] ?? 9) - (LEVEL_ORDER[y.level] ?? 9) || x.label.localeCompare(y.label)), devFlags, dev };
}

async function doAudit() {
  const W = S.sweep; W.auditing = true; renderPhone();
  try {
    const [ioc, a] = await Promise.all([loadIOC(), N.call('audit')]);
    W.audit = { ...scoreAudit(a, ioc), ioc: { n: ioc.pk.length, at: ioc.at, stale: ioc.stale, failed: ioc.failed } };
    buzz(W.audit.apps.some(x => x.level === 'critical' || x.level === 'high') ? 'alert' : 'done');
  } catch (e) { W.audit = { error: e }; }
  W.auditing = false;
  if (S.tab === 'sweep' && W.mode === 'phone') renderPhone();
}

function renderPhone() {
  const W = S.sweep, A = W.audit;
  let res = '';
  if (A && A.error) res = nativeErrorHtml(A.error);
  else if (A) {
    const flagged = A.apps.filter(x => x.level && x.level !== 'info');
    const crit = A.apps.filter(x => x.level === 'critical').length;
    res = `
      ${crit ? `<div class="flag high"><b>CRIT</b><span>${plural(crit, 'app')} ${crit === 1 ? 'matches' : 'match'} known stalkerware. Read the safety note above before removing anything.</span></div>`
        : flagged.length ? `<div class="flag med"><b>REVIEW</b><span>${plural(flagged.length, 'app')} ${flagged.length === 1 ? 'has' : 'have'} powers worth a second look. Most will be apps you trust — check each one is yours.</span></div>`
        : '<div class="flag ok"><b>CLEAR</b><span>No known stalkerware and no app with suspicious powers.</span></div>'}
      <div class="card"><div class="kicker" style="margin-bottom:8px">This phone</div>
        <dl class="kv"><dt>Model</dt><dd>${esc(A.dev.model)}</dd><dt>Android</dt><dd>${esc(A.dev.android)} · patch ${esc(A.dev.patch)}</dd></dl>
        ${A.devFlags.map(f => `<div class="flag ${f[0]}"><b>${LEVEL_TAG[f[0]]}</b><span>${esc(f[1])}${f[2] ? ` <button class="btn sm" data-open="${f[2]}">Settings</button>` : ''}</span></div>`).join('')}
      </div>
      <h2>Apps to review</h2>
      ${flagged.length ? `<ul class="list">${flagged.map(appLi).join('')}</ul>` : '<p class="mute small">Nothing to review.</p>'}
      <details><summary>All ${A.apps.length} apps checked</summary><ul class="list">${A.apps.map(appLi).join('')}</ul></details>
      <p class="note">Stalkerware list: ${A.ioc.failed ? `couldn’t download (${esc(A.ioc.failed)}) — used behaviour checks only` : `${A.ioc.n} package names from the Echap stalkerware-indicators project${A.ioc.stale ? ' (cached copy)' : ''}`}. Everything ran on this phone; nothing was uploaded.</p>`;
  }
  $('#sbody').innerHTML = `
    ${IS_WEB ? '<div class="note">The spyware check reads your installed apps, which only the Nightjar Android app can do. The leaked-password check below works in any browser.</div>' : ''}
    <div class="warnbox ${IS_WEB ? 'hidden' : ''}"><b>Safety first.</b> If you think someone is monitoring you, removing their app can alert them. Use a phone they can’t see to plan with a support service first — <a href="https://stopstalkerware.org/" target="_blank">stopstalkerware.org</a> lists help by country.</div>
    <p class="mute">Checks every installed app against a public stalkerware list and looks for the powers spy apps need: reading your screen, reading notifications, hiding their icon, admin control.</p>
    <button class="btn primary block ${IS_WEB ? 'hidden' : ''}" id="aRun" ${W.auditing ? 'disabled' : ''}>${W.auditing ? 'Checking apps…' : A ? 'Check again' : 'Check this phone'}</button>
    <div class="row ${IS_WEB ? 'hidden' : ''}" style="margin-top:8px"><button class="btn sm" data-open="privacy">Mic &amp; camera use ↗</button><button class="btn sm" data-open="accessibility">Accessibility ↗</button><button class="btn sm" data-open="notifListeners">Notification access ↗</button></div>
    ${res}
    <div class="card" style="margin-top:22px"><h3>Has a password leaked?</h3>
      <p class="small mute">Checks against 900M+ leaked passwords. Only the first 5 characters of its SHA-1 hash leave the phone, so the password itself is never sent or saved.</p>
      <form id="pwf" class="row" autocomplete="off"><input type="password" id="pwIn" class="grow pwin" placeholder="Type a password" autocomplete="off"><button class="btn" id="pwGo">Check</button></form>
      <div id="pwOut"></div></div>`;
  $('#aRun').onclick = doAudit;
  $('#pwf').onsubmit = async e => {
    e.preventDefault(); const v = $('#pwIn').value; if (!v) return;
    $('#pwOut').innerHTML = '<p class="small mute dots">Checking</p>';
    try {
      const n = await pwnedCount(v); $('#pwIn').value = '';
      $('#pwOut').innerHTML = n ? `<div class="flag high"><b>LEAKED</b><span>Seen <b>${n.toLocaleString()}</b> times in breach data. Stop using it anywhere — attackers try these first.</span></div>`
        : '<div class="flag ok"><b>CLEAR</b><span>Not in any known leak. (Still use a unique password per site.)</span></div>';
      buzz(n ? 'alert' : 'done');
    } catch (err) { $('#pwOut').innerHTML = nativeErrorHtml(err); }
  };
}
function appLi(x) {
  return `<li><div class="main"><div class="t">${esc(x.label)}</div><div class="s mono">${esc(x.pkg)}</div>
    ${x.why.map(w => `<div class="s" style="color:${w[0] === 'critical' || w[0] === 'high' ? 'var(--red)' : w[0] === 'med' ? 'var(--orange)' : 'var(--mute)'}">• ${esc(w[1])}</div>`).join('')}
    <div class="s">${x.system ? 'System app' : x.side ? 'Sideloaded' : 'From app store'} · installed ${fmtDate(x.installed)}</div></div>
    <button class="btn sm" data-open="app" data-pkg="${esc(x.pkg)}">Open</button></li>`;
}

/* --- Wi-Fi safety & message entry --- */
function renderWifiMode() {
  const past = store.get('cases', []).filter(c => c.kind === 'wifi').slice(0, 5);
  $('#sbody').innerHTML = `
    <p class="mute">For cafés, airports, hotels and anywhere you don’t control the network. Checks whether it tampers with website lookups, intercepts encrypted connections, redirects your traffic, or leaves the router wide open.</p>
    ${IS_WEB ? '<div class="note">This check reads your phone’s network settings and router directly, so it needs the Nightjar Android app. Browsers aren’t allowed to see them.</div>' : '<button class="btn primary block" id="wRun">Check this network</button>'}
    <p class="small dim" style="margin-top:8px">Takes about 15 seconds. Allow Location if you want the network’s name shown (Android rule).</p>
    ${past.length ? `<h2>Earlier checks</h2><ul class="list">${past.map(caseRow).join('')}</ul>` : ''}`;
  if ($('#wRun')) $('#wRun').onclick = startWifiCheck;
  bindCaseRows();
}
async function startWifiCheck() {
  if (IS_WEB) { S.sweep.mode = 'wifi'; return go('sweep'); }
  await N.call('perm', { group: 'location' }).then(s => s.granted ? s : N.call('requestPerm', { group: 'location' })).catch(() => {});
  go('pivot'); startPivot({ kind: 'wifi', value: 'This network' });
}
function openMessageSheet(prefill = '') {
  openSheet(`<div class="kicker">Message check</div><h3 style="margin:6px 0 8px">Paste the text, email or DM</h3>
    <textarea id="msgIn" class="msgIn" placeholder="e.g. USPS: Your package is on hold due to an incomplete address. Update within 24 hours: usps-redeliver.top/track">${esc(prefill)}</textarea>
    <p class="small dim">Tip: in Messages, long-press the text → Share → Nightjar to skip the copy-paste.</p>
    <button class="btn primary block" id="msgGo">Check message</button>`, sh => {
    $('#msgGo').onclick = () => {
      const v = $('#msgIn').value.trim(); if (v.length < 8) return toast('Paste the message first');
      closeSheet(); go('pivot'); startPivot({ kind: 'message', value: v });
    };
    setTimeout(() => $('#msgIn')?.focus(), 250);
  });
}

/* ================= CASES ================= */
function renderCases() {
  const cs = store.get('cases', []);
  view().innerHTML = `
    <div class="kicker">Case file</div>
    <h1>Every pivot, kept.</h1>
    <p class="mute">Each case keeps its findings, link graph and a timestamped SHA-256 of every source. Export a PDF report to share or keep as a record.</p>
    ${cs.length ? `<ul class="list">${cs.map(caseRow).join('')}</ul>
      <div class="row end" style="margin-top:16px"><button class="btn sm danger ghost" id="cClear">Delete all cases</button></div>`
    : `<div class="empty">${ICON.empty}No cases yet. Run a pivot or a lookalike hunt.</div>`}`;
  bindCaseRows();
  $('#cClear') && ($('#cClear').onclick = async () => { if (await confirmSheet('Delete all cases?', `${cs.length} cases will be removed from this phone.`, 'Delete all')) { store.set('cases', []); renderCases(); } });
}

function capList(v) {
  const parts = String(v).split(', ');
  return parts.length > 60 ? parts.slice(0, 60).join(', ') + ` … (+${parts.length - 60} more — full list in the shared data)` : v;
}
function reportHtml(c) {
  const fp = sha256(JSON.stringify(c.evidence));
  const groups = {}; c.findings.forEach(f => { const k = f.subject + ' — ' + f.group; (groups[k] ||= []).push(f); });
  const lvlColor = { critical: '#b3261e', high: '#b3261e', med: '#b35c00', info: '#205e8a', ok: '#2e6b1f' };
  return `<!doctype html><html><head><meta charset="utf-8"><title>Nightjar report — ${esc(c.target)}</title><style>
    body{font:11pt/1.45 Georgia,serif;color:#1b1a17;margin:28px}h1{font-size:20pt;margin:0 0 4px}h2{font-size:13pt;border-bottom:1.5px solid #1b1a17;padding-bottom:3px;margin:22px 0 8px}
    .k{font:9pt monospace;letter-spacing:.12em;text-transform:uppercase;color:#7a5200}.m{font-family:monospace;font-size:9pt;word-break:break-all}
    table{width:100%;border-collapse:collapse;font-size:9.5pt}td,th{border-bottom:1px solid #ccc;padding:4px 5px;text-align:left;vertical-align:top}th{font:8.5pt monospace;text-transform:uppercase;color:#555}
    .f{padding:5px 8px;border-left:3px solid;margin:4px 0;background:#f6f4ee}.meta td{border:0;padding:1px 8px 1px 0}</style></head><body>
    <div class="k">Nightjar case report</div><h1 class="m" style="font-size:16pt">${esc(c.target)}</h1>
    <table class="meta"><tr><td>Type</td><td>${esc(KIND_LABEL[c.kind] || c.kind)}</td></tr><tr><td>Case opened</td><td>${new Date(c.created).toISOString()}</td></tr>
    <tr><td>Report generated</td><td>${new Date().toISOString()}</td></tr><tr><td>Sources</td><td>${c.evidence.length}</td></tr>
    <tr><td>Evidence fingerprint</td><td class="m">${fp}</td></tr></table>
    ${(() => { const r = riskOf(c); return `<h2>Assessment</h2><p><b style="font-size:14pt">${r.score}/100 — ${esc(r.verdict)}</b></p><p>${esc(summarize(c))}</p>`; })()}
    <h2>Key observations</h2>${c.flags.length ? [...c.flags].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]).map(f => `<div class="f" style="border-color:${lvlColor[f.level]}"><b style="font:8.5pt monospace;color:${lvlColor[f.level]}">${LEVEL_TAG[f.level]}</b> ${esc(f.text)}</div>`).join('') : '<p>None.</p>'}
    <h2>Findings</h2>${Object.entries(groups).map(([k, fs]) => `<h3 style="font-size:11pt;margin:14px 0 4px">${esc(k)}</h3><table>${fs.map(f => `<tr><td style="width:32%">${esc(f.label)}</td><td class="${f.mono || f.long ? 'm' : ''}">${esc(capList(f.value))}</td></tr>`).join('')}</table>`).join('')}
    <h2>Link graph</h2><table><tr><th>From</th><th>Relationship</th><th>To</th></tr>${(c.graph?.edges || []).map(e => { const L = id => (c.graph.nodes.find(n => n.id === id) || {}).label || id; return `<tr><td class="m">${esc(L(e.a))}</td><td>${esc(e.label)}</td><td class="m">${esc(L(e.b))}</td></tr>`; }).join('')}</table>
    <h2>Evidence log</h2><p style="font-size:9pt">Each row is one response received by Nightjar. The SHA-256 is computed over the exact response body; re-fetching the URL and hashing it shows whether the source has changed. The evidence fingerprint above is the SHA-256 of this whole log.</p>
    <table><tr><th>#</th><th>Received (UTC)</th><th>Source</th><th>Status</th><th>SHA-256</th></tr>${c.evidence.map((e, i) => `<tr><td>${i + 1}</td><td class="m">${esc(e.at)}</td><td><b>${esc(e.tool)}</b><br><span class="m">${esc(e.url)}</span></td><td class="m">${esc(e.status === 'error' ? 'error: ' + e.error : e.status)}</td><td class="m">${esc(e.sha256 || '')}</td></tr>`).join('')}</table>
    <p style="font:8pt monospace;color:#777;margin-top:24px">Generated by Nightjar ${esc(S.version || '')} from public sources. Findings describe what sources returned at the times shown.</p></body></html>`;
}
function printReport(c) {
  N.call('print', { html: reportHtml(c), title: `Nightjar ${c.target}`.replace(/[^\w .-]/g, '_') }).catch(e => toast(e.message));
}

/* ================= web: settings + foreground watch ================= */
async function openSettings() {
  const R = window.__njRelay; let status = 'checking…';
  openSheet(`<div class="kicker">Settings</div><h3 style="margin:6px 0 4px">Relay</h3>
    <p class="small mute">Browsers can only talk to sources that allow it. The relay is a tiny function you host (free on Vercel) that opens websites for Nightjar, so live-site, certificate, redirect, favicon and link checks work too. If this app is hosted on Vercel with the relay, it’s found automatically.</p>
    <div class="flag info" id="relayStatus"><b>RELAY</b><span>${status}</span></div>
    <label class="field"><span>Relay URL (leave empty for automatic)</span><input id="rUrl" value="${esc(R.custom)}" placeholder="https://your-app.vercel.app/api/fetch" autocapitalize="off" spellcheck="false"></label>
    <label class="field"><span>Relay token (only if you set NJ_RELAY_TOKEN)</span><input id="rTok" value="${esc(R.token)}" type="password" autocomplete="off"></label>
    <div class="row"><button class="btn primary" id="rSave">Save &amp; test</button></div>
    <div class="hr"></div>
    <h3 style="margin:0 0 4px">Install</h3>
    <p class="small mute">Add Nightjar to your home screen (browser menu → Install app / Add to Home screen). It then opens full-screen, works offline for phone-number, QR and message checks, and appears in the share menu.</p>
    <h3 style="margin:14px 0 4px">Web vs Android</h3>
    <p class="small mute">Everything works here except phone-hardware features: Wi-Fi/Bluetooth/network scans, tracker tail mode, the spyware app check, Wi-Fi safety, the home-screen widget and true background alerts. Those need the Android app.</p>
    <p class="small dim">Your cases and watchlist stay in this browser only.</p>`, async sh => {
    const show = async () => {
      const el = $('#relayStatus span'); if (!el) return;
      try { const j = await R.test(); el.textContent = j ? `Connected (relay v${j.version}${j.token ? ', token protected' : ''}) — all web checks available.` : 'Off — direct mode. Sources that block browsers will be skipped.'; $('#relayStatus').className = 'flag ' + (j ? 'ok' : 'med'); }
      catch (e) { el.textContent = 'Could not reach that relay: ' + e.message; $('#relayStatus').className = 'flag high'; }
    };
    $('#rSave').onclick = () => { R.set($('#rUrl').value, $('#rTok').value); show(); toast('Saved'); };
    show();
  });
}
let fgTimer = null;
function startForegroundWatch() {
  const tick = async () => {
    const hours = (store.get('bg', { hours: 6 }).hours) || 6;
    const due = store.get('watches', []).filter(w => !w.last || Date.now() - w.last > hours * 3600e3);
    for (const w of due) await checkWatch(w.id);
    const fresh = store.get('alerts', []).filter(a => !a.read && !a.notified);
    if (fresh.length) {
      N.call('notify', { title: fresh.length === 1 ? 'Nightjar: 1 change spotted' : `Nightjar: ${fresh.length} changes spotted`, body: fresh[0].text }).catch(() => {});
      store.set('alerts', store.get('alerts', []).map(a => ({ ...a, notified: true })));
    }
  };
  setTimeout(tick, 4000); clearInterval(fgTimer); fgTimer = setInterval(tick, 30 * 60000);
}

/* ================= boot ================= */
function boot() {
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });
  $('#scrim').addEventListener('click', closeSheet);
  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (t && t !== S.tab && ['pivot', 'hunt', 'watch', 'sweep', 'cases'].includes(t)) go(t); });
  const t = location.hash.slice(1);
  S.tab = ['pivot', 'hunt', 'watch', 'sweep', 'cases'].includes(t) ? t : 'pivot';
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  if (!window.NativeHost) {
    view().innerHTML = '<div class="empty" style="margin-top:40px">Nightjar runs inside its Android app.</div>'; return;
  }
  N.call('info').then(i => { S.version = 'v' + i.version + (IS_WEB ? ' web' : ''); $('#topStatus').textContent = S.version; }).catch(() => {});
  if (IS_WEB) {
    const b = document.createElement('button'); b.className = 'gear'; b.setAttribute('aria-label', 'Settings'); b.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
    b.onclick = openSettings; $('#topStatus').after(b);
    document.addEventListener('click', e => { if (e.target.closest('[data-settings]')) { e.preventDefault(); openSettings(); } });
    startForegroundWatch();
  }
  applyPlain();
  render();
}
if (!BG) boot();
