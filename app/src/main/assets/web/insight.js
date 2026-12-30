'use strict';
/* Nightjar insight: risk score, plain-English summary and suggested next moves for a case. */

function riskOf(c) {
  const w = { critical: 45, high: 22, med: 9, info: 1.5, ok: -10 };
  let s = c.kind === 'hunt' ? 4 : 8;
  c.flags.forEach(f => { s += w[f.level] || 0; });
  if (c.flags.some(f => f.level === 'critical')) s = Math.max(s, 80);
  else if (c.flags.some(f => f.level === 'high')) s = Math.max(s, 50);
  s = Math.max(0, Math.min(100, Math.round(s)));
  const v = s < 20 ? ['Looks legitimate', 'ok'] : s < 45 ? ['Minor concerns', 'info'] : s < 70 ? ['Be careful', 'med'] : ['High risk', 'high'];
  if (c.kind === 'hunt') v[0] = s < 20 ? 'Brand looks safe' : s < 45 ? 'Some copycats' : s < 70 ? 'Copycats active' : 'Under attack';
  if (c.kind === 'message') v[0] = s < 20 ? 'Probably fine' : s < 45 ? 'Suspicious' : s < 70 ? 'Likely a scam' : 'Scam';
  if (c.kind === 'wifi') v[0] = s < 20 ? 'Safe to use' : s < 45 ? 'Mostly fine' : s < 70 ? 'Use a VPN here' : 'Don’t trust this network';
  if (c.kind === 'phone') v[0] = s < 20 ? 'Looks normal' : s < 45 ? 'Be cautious' : s < 70 ? 'Suspicious number' : 'Likely scam number';
  return { score: s, verdict: v[0], tone: v[1] };
}

/** First finding value with this label (optionally for a subject). */
function fv(c, label, subject) {
  const f = c.findings.find(x => x.label === label && (!subject || x.subject === subject));
  return f ? f.value : null;
}

function summarize(c) {
  const out = [];
  const t = c.target;
  if (c.kind === 'hunt') {
    const hits = c.findings.filter(f => f.group === 'Registered lookalikes');
    const mail = hits.filter(f => /CAN SEND EMAIL/.test(f.value)).length;
    out.push(hits.length
      ? `${plural(hits.length, 'copycat domain')} of ${t} ${hits.length === 1 ? 'is' : 'are'} registered${mail ? `, and ${mail} can send email` : ''}.`
      : `No copycat versions of ${t} are registered right now.`);
    if (mail) out.push('Copycats with mail servers are the ones used to phish customers and staff — watch them closely.');
    return out.join(' ');
  }
  if (c.kind === 'phone' && c.phone) {
    const p = c.phone;
    out.push(`${p.intl} is ${p.valid ? 'a valid' : 'NOT a valid'} ${(PHONE_TYPE[p.type] || 'phone').toLowerCase()} number from ${p.countryName}.`);
    if (p.type === 'VOIP') out.push('Internet numbers are cheap and anonymous, so scammers burn through them.');
    if (p.area && ONE_RING.has(p.area)) out.push('Don’t call it back — it bills as an international call.');
    return out.join(' ');
  }
  if (c.kind === 'message') {
    const bad = c.flags.filter(f => f.level === 'high' || f.level === 'med').length;
    const links = c.findings.filter(f => f.group === 'Links');
    out.push(bad ? `This message has ${plural(bad, 'red flag')}.` : 'Nothing in this message looks like a known scam pattern.');
    if (links.length) out.push(`It contains ${plural(links.length, 'link')}${links[0].value && links[0].value !== 'checked' ? ` — the first ${links[0].value.replace(/ · /g, ', ')}` : ''}.`);
    if (bad >= 2) out.push('Don’t tap the links or reply. If it claims to be a company, contact them using their official app or website.');
    return out.join(' ');
  }
  if (c.kind === 'wifi') {
    const n = c.net || {}, probs = (c.checks || []).filter(x => x.level === 'high' || x.level === 'med');
    out.push(`${n.ssid ? `“${n.ssid}”` : 'This network'}${n.security ? ` (${n.security})` : ''}: ${probs.length ? plural(probs.length, 'problem') + ' found' : 'no tampering found'}.`);
    if (probs.length) out.push(probs.map(p => p.title).join(', ') + '.');
    if (c.publicIp?.org) out.push(`You appear online as ${c.publicIp.ip} via ${c.publicIp.org.replace(/^AS\d+\s*/, '')}.`);
    return out.join(' ');
  }
  const dom = c.kind === 'domain' ? t : c.kind === 'email' ? t.split('@')[1] : c.kind === 'url' ? (fv(c, 'Lands on') ? hostOf(fv(c, 'Lands on')) : hostOf(t)) : null;
  if (c.kind === 'url') {
    const hops = (fv(c, 'Hops') || '').split('→').length - 1;
    out.push(hops > 0 ? `This link bounces ${plural(hops, 'time')} and lands on ${dom}.` : `This link goes straight to ${dom}.`);
  }
  if (c.kind === 'email') {
    const n = (c.breaches || []).length;
    out.push(`${t} ${n ? `has shown up in ${plural(n, 'data breach', 'data breaches')}` : 'is not in any known data breach'}.`);
  }
  if (c.kind === 'ip') {
    const net = fv(c, 'Network'), where = fv(c, 'Location (approx.)'), ptr = fv(c, 'Reverse name');
    out.push(`${t} belongs to ${net || 'an unknown network'}${where ? `, located around ${where}` : ''}.`);
    if (ptr) out.push(`It goes by the name ${ptr}.`);
  }
  if (dom && c.findings.some(f => f.subject === dom || f.subject === regDomain(dom))) {
    const S = dom;
    const age = fv(c, 'Age', S), reg = fv(c, 'Registrar', S);
    if (c.flags.some(f => /does not exist in DNS/.test(f.text))) out.push(`${dom} isn’t a working website name right now.`);
    else {
      if (age) out.push(`${dom} was registered ${humanAge(parseInt(age))} ago${reg ? ` through ${reg}` : ''}.`);
      const host = c.findings.find(f => f.group === 'Hosting' && f.subject === S);
      if (host) out.push(`It runs on computers from ${host.value.split(' · ')[0].replace(/^AS\d+ — /, '')}.`);
      const subs = fv(c, 'Subdomains found', S);
      const n = subs && subs !== 'none' ? subs.split(', ').length : 0;
      if (n) out.push(`It has ${plural(n, 'other address', 'other addresses')} under the same name.`);
      const first = fv(c, 'First archived', S);
      if (first) out.push(`The web archive first saw it in ${first.slice(0, 4)}.`);
      const dmarc = fv(c, 'DMARC', S);
      if (dmarc === 'missing') out.push('Nothing stops other people sending email that claims to come from it.');
      else if (dmarc && /p=none/i.test(dmarc)) out.push('It watches for fake email using its name but doesn’t block it.');
    }
  }
  return out.join(' ');
}
function humanAge(days) {
  if (!isFinite(days)) return 'some time';
  if (days < 60) return plural(days, 'day');
  if (days < 730) return plural(Math.round(days / 30), 'month');
  return plural(Math.floor(days / 365.25), 'year');
}

/** Suggested follow-ups. Each: {label, why, act:{type, value}} where type is pivot | hunt | watch | link. */
function nextMoves(c) {
  const moves = [];
  const pivoted = new Set(c.steps.map(s => s.subject));
  const nodes = (c.graph && c.graph.nodes) || [];
  const watched = new Set(store.get('watches', []).map(w => w.target));
  const add = (label, why, type, value) => { if (!moves.some(m => m.act.type === type && m.act.value === value)) moves.push({ label, why, act: { type, value } }); };
  const domains = [...new Set(c.steps.map(s => s.subject).filter(x => x && isDomain(x)))];
  const main = c.kind === 'hunt' ? c.target : domains[domains.length - 1] || (c.kind === 'email' ? c.target.split('@')[1] : null);

  if (c.kind === 'phone' && c.phone) {
    add('Search scam reports', 'What other people say about this number', 'link', `https://www.google.com/search?q=${encodeURIComponent(`"${c.phone.national}" OR "${c.phone.e164}" scam`)}`);
    add('Search everywhere', 'Every page that mentions this number', 'link', `https://www.google.com/search?q=${encodeURIComponent(`"${c.phone.national}" OR "${c.phone.intl}"`)}`);
    return moves;
  }
  if (c.kind === 'message') {
    nodes.filter(n => n.type === 'domain' && !pivoted.has(n.label)).slice(0, 3).forEach(n => add(`Full pivot on ${n.label}`, 'Everything about the site this link goes to', 'pivot', n.label));
    nodes.filter(n => n.type === 'phone' && !pivoted.has(n.label)).slice(0, 2).forEach(n => add(`Check ${n.label}`, 'Line type, country and scam reports', 'pivot', n.label));
    add('Report it (US)', 'Forward scam texts to 7726 (SPAM); report fraud at reportfraud.ftc.gov', 'link', 'https://reportfraud.ftc.gov/');
    return moves.slice(0, 6);
  }
  if (c.kind === 'wifi') {
    if (!(c.net && c.net.privateDnsActive)) add('Turn on Private DNS', 'Hide the sites you visit from this network', 'link', 'nj-open:privateDns');
    if (c.net?.gateway) add(`Pivot on router ${c.net.gateway}`, 'Not public — but see what answers', 'link', 'nj-open:wifi');
    return moves.filter(m => m.act.value !== 'nj-open:wifi');
  }
  if (c.kind === 'email' && !watched.has(c.target)) add('Watch this inbox', 'Get an alert the day it shows up in a new breach', 'watch', c.target);
  // Infrastructure pivots
  nodes.filter(n => n.type === 'ip' && isIPv4(n.label) && !pivoted.has(n.label)).slice(0, 1)
    .forEach(n => add(`Pivot on ${n.label}`, `See who runs this server${n.data.org ? ` (${n.data.org.replace(/^AS\d+\s*/, '')})` : ''}`, 'pivot', n.label));
  const redirect = c.graph?.edges.find(e => e.label === 'redirects to' && nodes.find(n => n.id === e.b && (n.type === 'domain' || n.type === 'sub') && !pivoted.has(n.label)));
  if (redirect) { const n = nodes.find(x => x.id === redirect.b); add(`Pivot on ${n.label}`, 'Where the site sends visitors', 'pivot', n.label); }
  const shared = c.graph?.edges.filter(e => e.label === 'shares certificate').map(e => nodes.find(n => n.id === e.b)).filter(n => n && !pivoted.has(n.label));
  if (shared && shared.length) add(`Pivot on ${shared[0].label}`, `Shares a certificate with this site${shared.length > 1 ? ` (+${shared.length - 1} more)` : ''} — likely same owner`, 'pivot', shared[0].label);
  const ptr = nodes.find(n => n.type === 'domain' && c.graph.edges.some(e => e.b === n.id && e.label === 'reverse DNS') && !pivoted.has(n.label));
  if (ptr) add(`Pivot on ${ptr.label}`, 'The name this IP points back to', 'pivot', ptr.label);
  // Brand protection
  if (main && c.kind !== 'hunt' && !FREEMAIL.has(main)) add(`Hunt copycats of ${regDomain(main)}`, 'Find lookalike domains someone already registered', 'hunt', regDomain(main));
  if (main && !watched.has(main) && !FREEMAIL.has(main)) add(`Watch ${main}`, c.kind === 'hunt' ? 'Alert me when a new copycat is registered' : 'Alert me if DNS, certificate or uptime changes', 'watch', main);
  // Fingerprints
  if (c.favicon) add('Find servers with the same icon', `Shodan search for favicon hash ${c.favicon.hash}`, 'link', faviconLinks(c.favicon.hash)[0][1]);
  const id = c.findings.find(f => f.label === 'Tracking / ad ID');
  if (id) add(`Search for ${id.value}`, 'Other sites carrying this tracking ID usually share an owner', 'link', 'https://www.google.com/search?q=' + encodeURIComponent('"' + id.value + '"'));
  // Reputation look-ups (open in browser)
  if (c.kind === 'ip') { add('Abuse reports for this IP', 'AbuseIPDB community reports', 'link', `https://www.abuseipdb.com/check/${c.target}`); add('Open ports & services', 'Shodan host view', 'link', `https://www.shodan.io/host/${c.target}`); }
  else if (main) add('Scan history & screenshots', 'urlscan.io results for this domain', 'link', `https://urlscan.io/search/#domain:${encodeURIComponent(regDomain(main))}`);
  return moves.slice(0, 6);
}
