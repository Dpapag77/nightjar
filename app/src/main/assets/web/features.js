'use strict';
/* Nightjar 1.2: phone intel, message check, Wi-Fi safety, share card, widget. */

/* ---------- lazy script loader ---------- */
const scriptCache = {};
function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return scriptCache[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src;
    s.onload = () => res(window[globalName]); s.onerror = () => { delete scriptCache[src]; rej(new Error('Could not load ' + src)); };
    document.head.appendChild(s);
  });
}

/* ================= PHONE NUMBERS ================= */
const libphone = () => loadScript('vendor/libphonenumber.js', 'libphonenumber');
function defaultRegion() { const m = (navigator.language || 'en-US').match(/[-_]([A-Z]{2})\b/); return m ? m[1] : 'US'; }
const regionName = cc => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(cc); } catch (e) { return cc; } };
const PHONE_TYPE = {
  MOBILE: 'Mobile', FIXED_LINE: 'Landline', FIXED_LINE_OR_MOBILE: 'Mobile or landline', TOLL_FREE: 'Toll-free',
  PREMIUM_RATE: 'Premium-rate (calling it costs you money)', SHARED_COST: 'Shared-cost', VOIP: 'Internet (VoIP) number',
  PERSONAL_NUMBER: 'Personal / forwarding number', PAGER: 'Pager', UAN: 'Company switchboard', VOICEMAIL: 'Voicemail access'
};
// Caribbean area codes inside +1 that look domestic but bill as international — used in "one-ring" callback scams.
const ONE_RING = new Set('268 284 345 441 473 649 664 721 758 767 784 809 829 849 868 869 876'.split(' '));

async function phoneInfo(raw) {
  const L = await libphone();
  const p = L.parsePhoneNumberFromString(String(raw), defaultRegion());
  if (!p) return null;
  return {
    e164: p.number, intl: p.formatInternational(), national: p.formatNational(), country: p.country || '',
    countryName: p.country ? regionName(p.country) : 'unknown country', valid: p.isValid(), type: p.getType() || null,
    cc: p.countryCallingCode, area: p.countryCallingCode === '1' ? String(p.nationalNumber).slice(0, 3) : null
  };
}
function phoneFlags(info, say) {
  if (!info.valid) say('high', `${info.intl} is not a valid number for ${info.countryName} — likely spoofed or made up.`);
  if (info.type === 'PREMIUM_RATE') say('high', 'Premium-rate number: calling or texting it charges your phone bill.');
  if (info.type === 'VOIP') say('med', 'Internet (VoIP) number — anyone can get one anonymously in minutes; common in scams.');
  if (info.area && ONE_RING.has(info.area)) say('high', `Area code ${info.area} is in the Caribbean (${info.countryName}) and bills as international — the classic “one-ring” call-back scam.`);
  if (info.country && info.country !== defaultRegion() && !(info.area && ONE_RING.has(info.area))) say('info', `International number from ${info.countryName}.`);
  if (info.type === 'TOLL_FREE') say('info', 'Toll-free number. Caller ID for these is easy to fake, so call back using the number on the company’s own website.');
}

async function pivotPhone(run, raw) {
  const g = run.g; run.subject = raw;
  let info;
  await run.step('Number analysis (offline)', async () => {
    info = await phoneInfo(raw);
    if (!info) throw new Error('Could not read that as a phone number');
    run.c.phone = info;
    const P = g.add('phone', info.intl); if (!run.c.root) run.c.root = P;
    if (info.country) g.link(P, g.add('org', info.countryName), 'registered in');
    run.find('Number', 'International', info.intl);
    run.find('Number', 'National', info.national);
    run.find('Number', 'Country', `${info.countryName}${info.country ? ` (${info.country})` : ''}`);
    run.find('Number', 'Line type', PHONE_TYPE[info.type] || 'Unknown');
    run.find('Number', 'Valid number', info.valid ? 'yes' : 'no');
    phoneFlags(info, (l, t) => run.flag(l, t));
    if (info.valid && !['VOIP', 'PREMIUM_RATE'].includes(info.type) && !(info.area && ONE_RING.has(info.area))) run.flag('ok', `Valid ${(PHONE_TYPE[info.type] || 'phone').toLowerCase()} number.`);
    return `${PHONE_TYPE[info.type] || 'Unknown type'} · ${info.countryName}`;
  });
  if (!info) return;
  run.find('Look it up', 'Scam reports', `https://www.google.com/search?q=${encodeURIComponent(`"${info.national}" OR "${info.e164}" scam`)}`, { link: true });
  run.find('Look it up', 'Who owns it', `https://www.google.com/search?q=${encodeURIComponent(`"${info.national}" OR "${info.intl}"`)}`, { link: true });
}

/* ================= MESSAGE CHECK ================= */
const SCAM_RULES = [
  [/\b(unpaid|outstanding|overdue)\s+tolls?\b|\btoll\s+(balance|violation|service|charges?|payment)|\be-?z\s?pass\b|\bfastrak\b|\bsunpass\b|\btxtag\b/i, 'high', 'Unpaid-toll message — one of the most common text scams right now.'],
  [/\b(package|parcel|shipment|delivery|order)\b[^.!?\n]{0,70}\b(held|on hold|suspended|failed|pending|unable|incomplete|address|redeliver\w*|customs|fee)\b|\bredeliver/i, 'high', 'Fake delivery problem — real carriers don’t text links asking for a fee or address fix.'],
  [/reply\s+["“']?y(es)?["”']?[^.!?\n]{0,80}(link|activate|exit)|copy (the|this) link (in|into|to)|re-?open (this|the) (message|text|sms)/i, 'high', 'Asks you to reply so the link becomes clickable — a trick to get past phone spam filters.'],
  [/verify your (account|identity|details)|unusual (activity|sign[- ]?in|login)|(account|card)( has been| is| was)? (locked|suspended|limited|on hold|restricted|disabled)|confirm your (details|information|identity|payment)|security alert/i, 'high', 'Claims a problem with your account and pushes you to “verify” — classic credential phishing.'],
  [/(verification|security|one[- ]time|login|6[- ]digit|confirmation) code|send (me )?(the|that|your) code|code (you|we) (just )?(sent|received|got)/i, 'high', 'Mentions a verification code. Never share one — that code is the key to your account.'],
  [/guaranteed (returns?|profits?|income)|double your|investment (opportunity|platform)|trading (platform|app|signals?)|\d{1,3}\s?% (return|profit|daily|weekly)|crypto (mining|investment)/i, 'high', 'Investment pitch with promised returns — the core of “pig-butchering” scams.'],
  [/\bwithin (\d+|twenty[- ]four|forty[- ]eight) (hours?|hrs?|minutes)|act now|immediately|urgent|final (notice|warning|reminder)|last chance|expires? (today|tonight|soon)|will be (suspended|closed|locked|deactivated|cancell?ed)|avoid (a )?(late )?(fee|penalt)/i, 'med', 'Pressure tactics: a deadline or threat to stop you thinking it through.'],
  [/gift ?cards?|itunes card|google play card|steam card|apple card|\bbitcoin\b|\bcrypto(currency)?\b|\busdt\b|wire transfer|western union|moneygram|\bzelle\b|cash ?app|\bvenmo\b|paypal friends/i, 'med', 'Asks for a payment method that can’t be reversed (gift cards, crypto, Zelle, wires).'],
  [/you('ve| have)? (won|been selected|been chosen)|claim (your )?(prize|reward|gift|refund)|congratulations|lottery|sweepstakes|free (gift|iphone|reward|prize)/i, 'med', 'Prize or reward you didn’t enter for.'],
  [/\b(IRS|social security|SSN|medicare|DMV|warrant|court date|tax refund|stimulus|customs and border|homeland security)\b/i, 'med', 'Invokes a government agency — they don’t open contact by text with links.'],
  [/work from home|part[- ]?time (job|work)|daily pay|earn \$?\d+[^.\n]{0,25}(per|a|each) (day|hour)|tasks? (for|and|with) commission|remote (job|position) offer|our recruiter/i, 'med', 'Too-good job offer — usually a “task scam” that ends with you paying in.'],
  [/^\s*(hi|hello|hey)[,!. ]+(is this|are you|it's me)\b|sorry,? (wrong number|i think i have the wrong)|we met (at|on|last)|my (assistant|secretary) (gave|saved)/im, 'med', 'Friendly “wrong number” opener — how romance and investment scams start a conversation.'],
  [/click (the )?(link|here) (below|now|to)|tap (the )?link|log ?in (here|below|now)/i, 'info', 'Pushes you to tap a link rather than go to the website yourself.']
];
const BARE_DOMAIN = /\b((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|info|biz|co|io|me|us|uk|ca|de|top|xyz|club|online|site|shop|store|live|link|click|vip|icu|cc|ru|cn|in|app|dev|page|support|help|services?|delivery|cam|buzz|work|zip|mov|gq|tk|ml|cf|ga|sbs|cfd|bond|rest|lol|win|men|life|world|today|pro|ai)(?:\/[^\s<>"'”)]*)?)/gi;
const CRYPTO_RE = [[/\bbc1[ac-hj-np-z02-9]{25,59}\b/g, 'Bitcoin'], [/\b[13][a-km-zA-HJ-NP-Z1-9]{25,34}\b/g, 'Bitcoin'], [/\b0x[a-fA-F0-9]{40}\b/g, 'Ethereum / USDT (ERC-20)'], [/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g, 'TRON / USDT (TRC-20)']];

async function extractFromMessage(text) {
  const urls = new Set(), emails = new Set(), crypto = [], phones = [];
  (text.match(/\bhttps?:\/\/[^\s<>"'”)]+/gi) || []).forEach(u => urls.add(u.replace(/[.,;:!?]+$/, '')));
  const noUrls = text.replace(/\bhttps?:\/\/[^\s<>"'”)]+/gi, ' ');
  (noUrls.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).forEach(e => emails.add(e.toLowerCase()));
  const noMail = noUrls.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ' ');
  (noMail.match(BARE_DOMAIN) || []).forEach(d => { d = d.replace(/[.,;:!?]+$/, ''); if (!/^(e\.g|i\.e|a\.m|p\.m)\b/i.test(d) && d.includes('.')) urls.add('https://' + d); });
  CRYPTO_RE.forEach(([re, name]) => (text.match(re) || []).forEach(a => { if (!crypto.some(c => c.addr === a)) crypto.push({ addr: a, chain: name }); }));
  try {
    const L = await libphone();
    L.findNumbers(text, { defaultCountry: defaultRegion(), v2: true }).forEach(f => { if (!phones.some(p => p.number === f.number.number)) phones.push({ number: f.number.number, raw: text.slice(f.startsAt, f.endsAt) }); });
  } catch (e) { }
  return { urls: [...urls].slice(0, 8), emails: [...emails], crypto, phones: phones.slice(0, 5) };
}

function scanWording(text) {
  const hits = [], cats = [];
  SCAM_RULES.forEach(([re, level, why]) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m, found = false;
    while ((m = g.exec(text)) && hits.length < 60) { if (!m[0]) { g.lastIndex++; continue; } hits.push({ start: m.index, end: m.index + m[0].length, level }); found = true; }
    if (found) cats.push({ level, why });
  });
  return { hits, cats };
}
function highlightMessage(text, hits) {
  const sorted = [...hits].sort((a, b) => a.start - b.start); let out = '', i = 0;
  sorted.forEach(h => { if (h.start < i) return; out += esc(text.slice(i, h.start)) + `<mark class="${h.level}">${esc(text.slice(h.start, h.end))}</mark>`; i = h.end; });
  return out + esc(text.slice(i));
}

async function quickLink(run, url) {
  const g = run.g;
  let host = hostOf(url);
  const L = g.add('url', short(url, 60), { full: url }); g.link(run.c.root, L, 'contains link');
  const notes = [];
  try {
    const r = await run.fetch('Link ' + host, url, { follow: true, maxBytes: 60000, timeout: 12000 });
    const hops = r.chain || [];
    const finalHost = hostOf(r.url);
    if (hops.length > 1) notes.push(`${hops.length - 1} redirect${hops.length > 2 ? 's' : ''} → ${finalHost}`);
    if (finalHost !== host) { g.link(L, g.add(regDomain(finalHost) === finalHost ? 'domain' : 'sub', finalHost), 'lands on'); }
    host = finalHost;
  } catch (e) {
    if (e.message === 'needs_relay') {
      const to = /^(bit\.ly|tinyurl\.com|t\.co|is\.gd|rebrand\.ly|cutt\.ly|shorturl\.at|rb\.gy|t\.ly|ow\.ly|buff\.ly|tiny\.cc|s\.id|lnkd\.in)$/i.test(host) ? await unshortenVia(run, url) : null;
      if (to) { notes.push(`expands to ${hostOf(to)}`); const fh = hostOf(to); g.link(L, g.add(regDomain(fh) === fh ? 'domain' : 'sub', fh), 'lands on'); host = fh; }
      else notes.push('not opened (browser mode)');
    } else notes.push(`didn’t load (${e.message})`);
  }
  const reg = regDomain(host);
  const D = g.add('domain', reg); g.link(L, D, 'on domain');
  const tld = reg.split('.').pop();
  if (RISKY_TLD.has(tld)) { notes.push(`.${tld} ending`); run.flag('med', `${reg} uses .${tld}, an ending heavily used by scam sites.`); }
  if (host.includes('xn--')) run.flag('high', `${host} uses look-alike foreign letters (punycode).`);
  const brand = host.slice(0, -reg.length).match(BRAND_WORDS) || reg.split('.')[0].match(BRAND_WORDS);
  if (brand && !new RegExp('^' + brand[1].replace('-', '') + '\\.', 'i').test(reg)) run.flag('high', `Link mentions “${brand[1]}” but really goes to ${reg}.`);
  if (isIPv4(host)) run.flag('high', 'A link points at a raw IP address.');
  try {
    const a = await run.dns(host, 'A');
    if (a.status === 3) { notes.push('domain no longer exists'); run.flag('med', `${host} no longer exists — scam sites are often taken down within days.`); }
  } catch (e) { }
  try {
    const j = await run.json('RDAP ' + reg, `https://rdap.org/domain/${reg}`, { follow: true, timeout: 12000 });
    const s = rdapSummary(j);
    if (s.created) {
      const age = daysBetween(s.created); notes.push(`registered ${humanAge(age)} ago`);
      if (age < 30) run.flag('high', `${reg} was registered only ${age} days ago.`);
      else if (age < 180) run.flag('med', `${reg} is under 6 months old.`);
    }
  } catch (e) { }
  run.find('Links', url, notes.join(' · ') || 'checked', { long: true });
  return notes;
}

async function checkMessage(run, text) {
  const g = run.g; run.subject = 'Message';
  run.c.message = text;
  const M = g.add('msg', 'Message'); run.c.root = M;
  let ex;
  await run.step('Scan the wording', async () => {
    const { hits, cats } = scanWording(text);
    run.c.hits = hits;
    cats.forEach(c => run.flag(c.level, c.why));
    return cats.length ? plural(cats.length, 'red flag') : 'Nothing suspicious in the wording';
  });
  await run.step('Pull out links, numbers and wallets', async () => {
    ex = await extractFromMessage(text);
    run.find('Contents', 'Links', ex.urls.length); run.find('Contents', 'Phone numbers', ex.phones.length);
    run.find('Contents', 'Email addresses', ex.emails.join(', ') || 'none');
    ex.crypto.forEach(c => {
      run.find('Crypto wallets', c.chain, c.addr, { mono: true, pivot: c.addr });
      g.link(M, g.add('clue', short(c.addr, 18), { token: c.addr, hint: c.chain + ' wallet' }), 'asks for payment to');
      run.flag('high', `Contains a ${c.chain} wallet address — crypto payments can’t be reversed.`);
    });
    if (ex.urls.some(u => /bit\.ly|tinyurl|t\.co|is\.gd|rebrand\.ly|cutt\.ly|shorturl|rb\.gy|t\.ly/i.test(u))) run.flag('med', 'Uses a link shortener to hide where the link goes.');
    return `${plural(ex.urls.length, 'link')}, ${plural(ex.phones.length, 'number')}${ex.crypto.length ? `, ${plural(ex.crypto.length, 'wallet')}` : ''}`;
  });
  for (const u of ex.urls.slice(0, 5)) {
    await run.step(`Check link ${short(hostOf(u), 28)}`, async () => (await quickLink(run, u)).join(' · ') || 'ok');
  }
  if (ex.phones.length) await run.step('Check phone numbers', async () => {
    for (const p of ex.phones) {
      const i = await phoneInfo(p.number); if (!i) continue;
      g.link(M, g.add('phone', i.intl), 'mentions number');
      run.find('Numbers', i.intl, `${PHONE_TYPE[i.type] || 'Unknown type'} · ${i.countryName}${i.valid ? '' : ' · INVALID'}`, { pivot: i.e164 });
      phoneFlags(i, (l, t) => { if (l !== 'info') run.flag(l, t); });
    }
    return plural(ex.phones.length, 'number');
  });
  ex.emails.forEach(e => {
    const d = e.split('@')[1];
    if (DISPOSABLE.has(d)) run.flag('high', `Reply address ${e} is a throwaway inbox.`);
    g.link(M, g.add('email', e), 'mentions');
  });
  if (!run.c.flags.length) run.flag('ok', 'No scam wording, risky links or payment requests found.');
}

/* ================= WI-FI SAFETY ================= */
const isPrivateIP = ip => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) || /^(::1|f[cd]|fe80)/i.test(ip);
const TLS_EXPECT = [['https://www.google.com/generate_204', /Google Trust Services/i, 'Google'], ['https://github.com/', /Sectigo|DigiCert|USERTrust/i, 'GitHub']];
const ROUTER_PORTS = { 21: ['med', 'FTP file sharing (unencrypted)'], 22: ['info', 'SSH admin'], 23: ['high', 'Telnet — old, unencrypted admin access'], 53: ['', 'DNS'], 80: ['', 'Admin page (http)'], 443: ['', 'Admin page (https)'], 7547: ['med', 'TR-069 remote management'], 8080: ['', 'Admin page'], 8443: ['', 'Admin page'], 5000: ['info', 'UPnP / NAS service'] };

async function wifiSafety(run) {
  const g = run.g; run.subject = 'This network';
  let net = {};
  const item = (id, level, title, text) => { (run.c.checks ||= []).push({ id, level, title, text }); if (level !== 'ok' && level !== '') run.flag(level, text); };
  await run.step('Connection details', async () => {
    net = await N.call('netInfo');
    run.c.net = net;
    const W = g.add('domain', net.ssid || (net.transport === 'wifi' ? 'Wi-Fi network' : net.transport || 'network')); run.c.root = W;
    if (net.gateway) g.link(W, g.add('ip', net.gateway, { org: 'Router' }), 'router');
    run.find('Connection', 'Type', net.transport); run.find('Connection', 'Network', net.ssid || '(name hidden — allow Location to show it)');
    run.find('Connection', 'Security', net.security || 'unknown'); run.find('Connection', 'Your local IP', net.ip); run.find('Connection', 'Router', net.gateway);
    run.find('Connection', 'DNS servers', (net.dns || []).join(', ')); run.find('Connection', 'VPN', net.vpn ? 'on' : 'off');
    if (!net.connected) throw new Error('Not connected to any network');
    if (net.transport !== 'wifi') item('sec', 'info', 'Not on Wi-Fi', `You’re on ${net.transport}, not Wi-Fi — the checks below test that connection instead.`);
    else if (net.security === 'open') item('sec', net.vpn ? 'info' : 'med', 'Open network', `No Wi-Fi password${net.ssid ? ` on “${net.ssid}”` : ''}: anyone nearby can watch unencrypted traffic${net.vpn ? ' (your VPN protects you)' : ' — use a VPN here'}.`);
    else if (net.security === 'WEP') item('sec', 'high', 'Broken encryption', 'This network uses WEP, which can be cracked in minutes. Treat it as open.');
    else if (net.security === 'OWE') item('sec', 'ok', 'Encrypted open network', 'Enhanced Open: encrypted even without a password.');
    else if (net.security && net.security !== 'unknown') item('sec', 'ok', 'Encrypted Wi-Fi', `Protected with ${net.security}.`);
    return [net.ssid, net.security].filter(Boolean).join(' · ') || net.transport;
  });
  await run.step('Login page / traffic redirection', async () => {
    const r = await run.fetch('Captive check', 'http://connectivitycheck.gstatic.com/generate_204', { follow: false, timeout: 8000, maxBytes: 20000 });
    if (r.status === 204 && !net.captive) { item('cap', 'ok', 'Direct internet', 'Traffic reaches the internet without being redirected.'); return 'Clean (204)'; }
    const to = r.chain?.[0]?.location;
    item('cap', 'med', 'Traffic redirected', `This network redirects web requests${to ? ` to ${hostOf(to)}` : ''} (a sign-in page or something rewriting traffic). Only sign in on pages you expect.`);
    return `Got ${r.status}${to ? ' → ' + hostOf(to) : ''}`;
  });
  await run.step('Encrypted connections (TLS)', async () => {
    let bad = 0, ok = 0;
    for (const [url, re, name] of TLS_EXPECT) {
      try {
        const r = await run.fetch('TLS ' + name, url, { timeout: 10000, maxBytes: 2000 });
        const iss = r.cert ? ((r.cert.issuer.match(/O=([^,]+)/) || [])[1] || r.cert.issuer) : 'no certificate';
        if (r.cert && re.test(r.cert.issuer)) ok++;
        else { bad++; item('tls', 'high', 'Certificate swapped', `${name}’s certificate was issued by “${iss}”, not its real authority — something on this network may be intercepting encrypted traffic.`); }
        run.find('Encryption', name + ' certificate', iss);
      } catch (e) {
        if (/TLS|SSL|certificate|handshake/i.test(e.message)) { bad++; item('tls', 'high', 'Encryption blocked', `Secure connection to ${name} failed (${e.message}) — a sign of interception.`); }
        else run.find('Encryption', name, 'unreachable: ' + e.message);
      }
    }
    if (!bad && ok) item('tls', 'ok', 'Encryption intact', 'Secure connections reach the real sites with their genuine certificates.');
    return bad ? `${bad} problem(s)` : `${ok}/${TLS_EXPECT.length} genuine`;
  });
  await run.step('DNS (website address lookups)', async () => {
    const bogus = `nj-${uid()}-check.com`;
    const names = ['www.paypal.com', 'www.wikipedia.org', bogus];
    const sys = await N.call('resolve', { names });
    if (sys[bogus] && sys[bogus].length) item('dns', 'high', 'DNS lies about missing sites', `Asked for a website that doesn’t exist and this network’s DNS still answered (${sys[bogus][0]}). It can redirect you anywhere — ad injection or hijacking.`);
    const hijacked = names.slice(0, 2).filter(n => (sys[n] || []).some(isPrivateIP));
    hijacked.forEach(n => item('dns', 'high', 'DNS hijack', `${n} resolves to a private address (${sys[n].join(', ')}) — the network is redirecting it.`));
    // Compare who owns the answers: this network's DNS vs Google's encrypted DNS.
    for (const n of names.slice(0, 2)) {
      const mine = (sys[n] || []).find(isIPv4); if (!mine) continue;
      const doh = (await run.dns(n, 'A')).answers.find(isIPv4); if (!doh || mine === doh) continue;
      const [a, b] = await Promise.all([mine, doh].map(ip => run.json('IP owner', `https://ipinfo.io/${ip}/json`, { timeout: 8000 }).then(j => j.org || '').catch(() => '')));
      const strip = o => o.replace(/^AS\d+\s*/, '').split(/[ ,]/)[0].toLowerCase();
      run.find('DNS', n, `this network → ${mine} (${a.replace(/^AS\d+\s*/, '') || '?'}); encrypted DNS → ${doh} (${b.replace(/^AS\d+\s*/, '') || '?'})`);
      if (a && b && strip(a) !== strip(b)) item('dns', 'med', 'DNS answers differ', `${n} points to ${a.replace(/^AS\d+\s*/, '')} on this network but ${b.replace(/^AS\d+\s*/, '')} elsewhere. Could be a CDN quirk; could be redirection.`);
    }
    if (!run.c.checks.some(c => c.id === 'dns')) item('dns', 'ok', 'DNS honest', 'Website lookups match trusted encrypted DNS.');
    if (net.privateDnsActive) item('pdns', 'ok', 'Private DNS on', `Lookups are encrypted${net.privateDnsName ? ` via ${net.privateDnsName}` : ''}.`);
    else item('pdns', 'info', 'Lookups visible', 'Your website lookups are unencrypted, so this network can see every site you visit. Turn on Private DNS (Settings → Network → Private DNS → dns.google or 1dot1dot1dot1.cloudflare-dns.com).');
    return hijacked.length || (sys[bogus] && sys[bogus].length) ? 'Tampering found' : 'Honest';
  });
  await run.step('Your public address', async () => {
    const j = await run.json('Public IP', 'https://ipinfo.io/json', { timeout: 10000 });
    run.c.publicIp = j;
    run.find('Public address', 'IP', j.ip); run.find('Public address', 'Provider', j.org); run.find('Public address', 'Location (approx.)', [j.city, j.region, j.country].filter(Boolean).join(', '));
    g.link(run.c.root, g.add('ip', j.ip, { org: j.org, where: [j.city, j.country].filter(Boolean).join(', ') }), 'internet address');
    return `${j.ip} · ${(j.org || '').replace(/^AS\d+\s*/, '')}`;
  });
  if (net.gateway) await run.step('Router exposure', async () => {
    const r = await N.call('ports', { host: net.gateway, ports: Object.keys(ROUTER_PORTS).map(Number), timeout: 700 });
    run.find('Router', 'Open ports', r.open.map(p => `${p} ${ROUTER_PORTS[p]?.[1] || ''}`).join(' · ') || 'none answered');
    r.open.forEach(p => { const [lvl, what] = ROUTER_PORTS[p] || []; if (lvl === 'high' || lvl === 'med') item('rtr' + p, lvl, what, `The router answers on port ${p}: ${what}. Anyone on this Wi-Fi can try to log in.`); });
    const web = r.open.find(p => [80, 8080].includes(p));
    if (web) {
      try {
        const h = await run.fetch('Router page', `http://${net.gateway}:${web}/`, { follow: true, timeout: 5000, maxBytes: 30000 });
        const t = (h.body.match(/<title[^>]*>([^<]{0,80})/i) || [])[1]; const realm = h.headers['www-authenticate'];
        run.find('Router', 'Admin page', [t, realm, h.headers.server].filter(Boolean).join(' · ') || `status ${h.status}`);
        item('rtrweb', 'info', 'Router admin page reachable', `The router’s admin page${t ? ` (“${t.trim()}”)` : ''} is open to everyone on this network. If it still has the default password, anyone here can take it over.`);
      } catch (e) { }
    }
    if (!r.open.some(p => ['high', 'med'].includes(ROUTER_PORTS[p]?.[0]))) item('rtr', 'ok', 'No risky router ports', 'No Telnet, FTP or remote-management ports answered.');
    return r.open.length ? r.open.join(', ') : 'none';
  });
}

/* ================= SCAM CHECK CARD ================= */
function wrapLines(ctx, text, maxW, maxLines) {
  const words = String(text).split(/\s+/), lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; if (lines.length === maxLines) break; } else cur = t;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 1) lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '…';
  return lines;
}
function cardTitle(c) {
  if (c.kind === 'message') return ['Text message', `“${short(c.message || c.target, 110)}”`];
  if (c.kind === 'wifi') return ['Wi-Fi network', c.target];
  return [KIND_LABEL[c.kind] || c.kind, c.target];
}
function drawCard(c) {
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'), r = riskOf(c), col = TONE_COLOR[r.tone];
  const SERIF = '"Noto Serif", Georgia, serif', MONO = '"Roboto Mono", "Droid Sans Mono", monospace', SANS = 'Roboto, system-ui, sans-serif';
  x.fillStyle = '#0b0c0a'; x.fillRect(0, 0, W, H);
  const grd = x.createRadialGradient(W * .8, 0, 50, W * .8, 0, 900); grd.addColorStop(0, col + '33'); grd.addColorStop(1, '#0b0c0a00'); x.fillStyle = grd; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#2b2f23'; x.lineWidth = 2; x.strokeRect(40, 40, W - 80, H - 80);
  x.strokeStyle = col; x.lineWidth = 5;
  [[40, 40, 1, 1], [W - 40, 40, -1, 1], [40, H - 40, 1, -1], [W - 40, H - 40, -1, -1]].forEach(([a, b, dx, dy]) => { x.beginPath(); x.moveTo(a + 60 * dx, b); x.lineTo(a, b); x.lineTo(a, b + 60 * dy); x.stroke(); });
  // brand
  x.fillStyle = '#ffb347'; x.beginPath(); x.ellipse(118, 128, 30, 18, 0, 0, 7); x.fill(); x.fillStyle = '#0b0c0a'; x.beginPath(); x.arc(118, 128, 9, 0, 7); x.fill();
  x.fillStyle = '#ece6d6'; x.font = `italic 600 46px ${SERIF}`; x.fillText('Nightjar', 166, 144);
  x.fillStyle = '#9a947f'; x.font = `600 24px ${MONO}`; x.fillText(c.kind === 'wifi' ? 'NETWORK CHECK' : 'SCAM CHECK', W - 300, 140);
  // subject
  const [kind, subj] = cardTitle(c);
  x.fillStyle = '#ffb347'; x.font = `600 26px ${MONO}`; x.fillText(kind.toUpperCase(), 100, 250);
  x.fillStyle = '#ece6d6'; x.font = `500 ${subj.length > 40 ? 38 : 52}px ${c.kind === 'message' ? SANS : MONO}`;
  wrapLines(x, subj, W - 200, 3).forEach((l, i) => x.fillText(l, 100, 318 + i * (subj.length > 40 ? 50 : 64)));
  // gauge
  const gx = 290, gy = 700, R = 170;
  x.lineWidth = 34; x.strokeStyle = '#2b2f23'; x.beginPath(); x.arc(gx, gy, R, Math.PI, 2 * Math.PI); x.stroke();
  x.strokeStyle = col; x.beginPath(); x.arc(gx, gy, R, Math.PI, Math.PI + Math.PI * Math.max(.02, r.score / 100)); x.stroke();
  x.fillStyle = col; x.font = `700 120px ${MONO}`; x.textAlign = 'center'; x.fillText(String(r.score), gx, gy - 10);
  x.fillStyle = '#9a947f'; x.font = `600 24px ${MONO}`; x.fillText('RISK / 100', gx, gy + 40); x.textAlign = 'left';
  x.fillStyle = col; x.font = `italic 600 68px ${SERIF}`;
  wrapLines(x, r.verdict, 470, 2).forEach((l, i) => x.fillText(l, 520, 600 + i * 78));
  // flags
  const flags = [...c.flags].filter(f => f.level !== 'ok').sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]).slice(0, 3);
  let y = 820;
  x.font = `500 32px ${SANS}`;
  (flags.length ? flags : c.flags.slice(0, 2)).forEach(f => {
    const lines = wrapLines(x, f.text, W - 250, 2);
    x.fillStyle = TONE_COLOR[f.level === 'critical' ? 'high' : f.level] || '#8cc3e6'; x.fillRect(100, y - 30, 8, lines.length * 44 - 4);
    x.fillStyle = '#ece6d6'; lines.forEach((l, i) => x.fillText(l, 130, y + i * 44)); y += lines.length * 44 + 28;
  });
  // summary
  const sum = summarize(c);
  if (sum && y < 1120) { x.fillStyle = '#9a947f'; x.font = `400 28px ${SANS}`; wrapLines(x, sum, W - 200, Math.max(1, Math.floor((1170 - y) / 40))).forEach((l, i) => x.fillText(l, 100, y + 10 + i * 40)); }
  // footer
  x.fillStyle = '#6c6857'; x.font = `500 22px ${MONO}`;
  x.fillText(`Checked ${new Date(c.done || c.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${c.evidence.length} sources`, 100, H - 90);
  x.textAlign = 'right'; x.fillStyle = '#ffb347'; x.fillText('NIGHTJAR FIELD KIT', W - 100, H - 90); x.textAlign = 'left';
  return cv.toDataURL('image/png');
}
function shareCard(c) {
  let png;
  try { png = drawCard(c); } catch (e) { return toast('Could not draw the card: ' + e.message); }
  const r = riskOf(c), [, subj] = cardTitle(c);
  const text = `Nightjar check — ${short(subj, 80)}: ${r.verdict} (${r.score}/100). ${summarize(c)}`.trim();
  openSheet(`<div class="kicker">Share card</div><img src="${png}" class="cardPreview" alt="Scam check card">
    <div class="row" style="margin-top:12px"><button class="btn primary" data-a="share">Share image</button><button class="btn ghost" data-a="text">Copy text</button></div>`,
  sh => sh.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'share') N.call('shareImage', { png, text }).catch(err => toast(err.message));
    if (a === 'text') copy(text);
  }));
}

/* ================= WIDGET ================= */
function widgetData() {
  const alerts = store.get('alerts', []), unread = alerts.filter(a => !a.read);
  const ws = store.get('watches', []), trk = trackerHistory().filter(t => Date.now() - t.last < 864e5);
  const following = trk.filter(t => t.state === 'following').length;
  const last = Math.max(0, ...ws.map(w => w.last || 0));
  return {
    alerts: unread.length, watching: ws.length, trackers: trk.length, following,
    top: following ? `⚠ ${following} tracker${following > 1 ? 's' : ''} may be following you`
      : unread.length ? unread[0].text : ws.length ? `All quiet across ${plural(ws.length, 'watch', 'watches')}.` : 'Tap to start a pivot.',
    when: last ? new Date(last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
  };
}
let widgetLast = '';
function updateWidget() {
  const d = JSON.stringify(widgetData());
  if (d === widgetLast) return; widgetLast = d;
  N.call('widget', JSON.parse(d)).catch(() => {});
}
