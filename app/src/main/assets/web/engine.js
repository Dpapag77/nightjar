'use strict';
/* Nightjar engine: target parsing, sources, pivot pipelines, link graph, lookalikes, watch checks. */

/* ---------- target parsing ---------- */
const MULTI_SUFFIX = new Set(('co.uk org.uk ac.uk gov.uk me.uk net.uk ltd.uk plc.uk com.au net.au org.au edu.au gov.au co.nz org.nz ' +
  'co.jp ne.jp or.jp co.in net.in org.in com.br net.br org.br com.mx org.mx co.za org.za com.cn net.cn org.cn com.tr ' +
  'co.kr or.kr com.sg com.hk com.tw com.my com.ph com.pk com.ar com.co com.pe com.ve com.ua co.il co.id co.th com.vn com.ng com.eg com.sa').split(' '));

function toAsciiHost(h) {
  h = String(h).trim().toLowerCase().replace(/\.$/, '');
  try { return new URL('http://' + h).hostname; } catch (e) { return h; }
}
function regDomain(host) {
  const p = host.split('.');
  if (p.length <= 2) return host;
  const last2 = p.slice(-2).join('.');
  return MULTI_SUFFIX.has(last2) ? p.slice(-3).join('.') : last2;
}
const isIPv4 = s => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s);
const isIPv6 = s => s.includes(':') && /^[0-9a-f:.]+$/i.test(s) && (s.match(/::/g) || []).length <= 1;
const isDomain = s => /^(?=.{1,253}$)((?!-)[a-z0-9-]{1,63}(?<!-)\.)+(xn--[a-z0-9-]{2,59}|[a-z]{2,63})$/i.test(s);

function parseTarget(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (!isIPv4(s) && /^(tel:)?\+?[\d\s().\-]{7,22}$/i.test(s) && (s.match(/\d/g) || []).length >= 7 && (s.match(/\d/g) || []).length <= 15) return { kind: 'phone', value: s.replace(/^tel:/i, '') };
  // Several words = a message to scan (a link or address on its own is still a single target).
  if (s.split(/\s+/).length >= 4) return { kind: 'message', value: s };
  const urlMatch = s.match(/\bhttps?:\/\/[^\s<>"']+/i);
  if (urlMatch && urlMatch[0] !== s && s.length > urlMatch[0].length) s = urlMatch[0]; // pasted text with a link inside
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
    const [user, dom] = s.split('@'); const d = toAsciiHost(dom);
    return isDomain(d) ? { kind: 'email', value: user + '@' + d, host: d } : null;
  }
  if (isIPv4(s)) return { kind: 'ip', value: s };
  if (isIPv6(s.replace(/^\[|\]$/g, ''))) return { kind: 'ip', value: s.replace(/^\[|\]$/g, '').toLowerCase() };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^[^\s/]+\.[^\s/]+\/./.test(s)) {
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s);
      if (!/^https?:$/.test(u.protocol)) return null;
      return { kind: 'url', value: u.href, host: u.hostname };
    } catch (e) { return null; }
  }
  const h = toAsciiHost(s.replace(/\/$/, ''));
  if (isDomain(h)) return { kind: 'domain', value: h, host: h };
  return null;
}
const KIND_LABEL = { domain: 'Domain', ip: 'IP address', email: 'Email address', url: 'Link', hunt: 'Lookalike hunt', phone: 'Phone number', message: 'Message check', wifi: 'Wi-Fi safety' };

/* ---------- DNS over HTTPS ---------- */
const RT = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28 };
async function dnsRaw(name, type, fetcher) {
  const url = `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`;
  const j = fetcher ? await fetcher('DNS ' + type, url) : JSON.parse((await http(url, { accept: 'application/dns-json', timeout: 10000 })).body);
  const ans = (j.Answer || []).filter(a => a.type === RT[type]).map(a => {
    let d = String(a.data);
    if (type === 'TXT') return d.replace(/^"|"$/g, '').replace(/"\s*"/g, '');
    return d.replace(/\.$/, '');
  });
  return { status: j.Status, answers: ans };
}
function reverseName(ip) {
  if (isIPv4(ip)) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
  // expand IPv6
  let [head, tail] = ip.includes('::') ? ip.split('::') : [ip, ''];
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const full = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t].map(x => x.padStart(4, '0')).join('');
  return full.split('').reverse().join('.') + '.ip6.arpa';
}

/* ---------- link graph ---------- */
const NODE_STYLE = {
  domain: ['#ffb347', 'Domain'], sub: ['#ffd08a', 'Subdomain'], ip: ['#8cc3e6', 'IP'], asn: ['#c7a6ff', 'Network'],
  ns: ['#a3d67f', 'Nameserver'], mx: ['#7fd6c2', 'Mail server'], org: ['#e8a0c0', 'Registrar/Org'],
  clue: ['#ff8a3d', 'Clue'], email: ['#ffffff', 'Email'], url: ['#d9d2bd', 'Link'], phone: ['#f2a6ff', 'Phone'], msg: ['#ff5a4e', 'Message']
};
class Graph {
  constructor(j) {
    this.nodes = new Map(); this.edges = []; this.ek = new Set();
    if (j) { j.nodes.forEach(n => this.nodes.set(n.id, n)); j.edges.forEach(e => this.link(e.a, e.b, e.label)); }
  }
  add(type, label, data = {}) {
    const id = type + ':' + String(label).toLowerCase();
    const n = this.nodes.get(id);
    if (n) Object.assign(n.data, data); else this.nodes.set(id, { id, type, label: String(label), data });
    return id;
  }
  link(a, b, label) {
    const k = a + '>' + b + '>' + label;
    if (a === b || this.ek.has(k)) return; this.ek.add(k); this.edges.push({ a, b, label });
  }
  toJSON() { return { nodes: [...this.nodes.values()], edges: this.edges }; }
}

/* ---------- a pivot run = one case ---------- */
class Run {
  constructor(target, existing) {
    this.c = existing || { id: uid(), target: target.value, kind: target.kind, created: Date.now(), findings: [], flags: [], evidence: [], steps: [], graph: null, root: null };
    this.g = new Graph(this.c.graph);
    this.onUpdate = () => {};
    this.subject = target.value;
  }
  async step(name, fn) {
    const s = { name: `${name}`, subject: this.subject, status: 'run' };
    this.c.steps.push(s); this.onUpdate();
    try { const note = await fn(); s.status = 'ok'; if (note) s.note = note; }
    catch (e) {
      s.status = 'fail';
      s.note = e.message === 'needs_relay' ? 'Skipped in the browser — needs the relay (⚙ Settings) or the Android app' : e.message;
      if (e.message === 'needs_relay') this.c.relaySkipped = true;
    }
    this.onUpdate();
  }
  async fetch(tool, url, o = {}) {
    const at = new Date().toISOString();
    try {
      const r = await http(url, o);
      this.c.evidence.push({ tool, url, at, status: r.status, ms: r.ms, bytes: (r.body || '').length, sha256: sha256(r.body || '') });
      return r;
    } catch (e) {
      this.c.evidence.push({ tool, url, at, status: 'error', error: e.message });
      throw e;
    }
  }
  async json(tool, url, o = {}) {
    let r = await this.fetch(tool, url, { accept: 'application/json', ...o });
    // Free sources rate-limit or hiccup; wait and retry twice before giving up.
    for (let i = 1; i <= 2 && (r.status === 429 || r.status >= 500); i++) {
      await sleep(1500 * i * (r.status === 429 ? 2 : 1));
      r = await this.fetch(tool + ' (retry)', url, { accept: 'application/json', ...o });
    }
    if (r.status === 404) { const e = new Error('Not found at ' + hostOf(url)); e.code = 404; throw e; }
    if (r.status >= 400) throw new Error(`${hostOf(r.url || url)} answered ${r.status}`);
    try { return JSON.parse(r.body); } catch (e) { throw new Error(`${hostOf(url)} sent unreadable data`); }
  }
  dns(name, type) { return dnsRaw(name, type, (tool, url) => this.json(tool, url, { timeout: 10000 })); }
  find(group, label, value, extra = {}) {
    if (value == null || value === '') return;
    this.c.findings.push({ subject: this.subject, group, label, value: String(value), ...extra });
  }
  flag(level, text) {
    if (!this.c.flags.some(f => f.text === text)) this.c.flags.push({ level, text, subject: this.subject });
  }
  save() {
    this.c.graph = this.g.toJSON(); this.c.updated = Date.now();
    const cs = store.get('cases', []).filter(x => x.id !== this.c.id);
    cs.unshift(this.c); store.set('cases', cs.slice(0, 60));
  }
}

/* ---------- pipelines ---------- */
const DISPOSABLE = new Set(('mailinator.com guerrillamail.com guerrillamail.net sharklasers.com 10minutemail.com temp-mail.org yopmail.com ' +
  'trashmail.com getnada.com dispostable.com maildrop.cc tempmailo.com throwawaymail.com fakeinbox.com mintemail.com emailondeck.com ' +
  'mohmal.com spamgourmet.com mailnesia.com mytemp.email tempail.com tempr.email discard.email moakt.com tempmail.dev ' +
  'emailfake.com burnermail.io 1secmail.com mailpoof.com').split(' '));
const FREEMAIL = new Set('gmail.com googlemail.com yahoo.com outlook.com hotmail.com live.com msn.com icloud.com me.com aol.com proton.me protonmail.com gmx.com gmx.net mail.com zoho.com yandex.com yandex.ru mail.ru'.split(' '));
const CDN_RE = /cloudflare|akamai|fastly|amazon cloudfront|incapsula|imperva|sucuri|stackpath|cdn77|bunny|edgecast|google llc|microsoft|amazon/i;
const RISKY_TLD = new Set('zip mov top xyz click link rest gq tk ml cf ga work support cam country kim loan men date racing win bid review stream download'.split(' '));
const BRAND_WORDS = /(paypal|apple|icloud|microsoft|office365|outlook|amazon|netflix|google|gmail|facebook|instagram|whatsapp|wells-?fargo|chase|bankofamerica|coinbase|binance|metamask|usps|fedex|dhl|irs|venmo|zelle|cashapp|login|signin|verify|secure|account|wallet|support)/i;

function rdapSummary(j) {
  const ev = {}; (j.events || []).forEach(e => { ev[e.eventAction] = e.eventDate; });
  const vcardName = ent => {
    const v = ent?.vcardArray?.[1] || [];
    const fn = v.find(x => x[0] === 'fn'); const org = v.find(x => x[0] === 'org');
    return (fn && fn[3]) || (org && org[3]) || ent?.handle || null;
  };
  const vcardEmail = ent => { const v = ent?.vcardArray?.[1] || []; const e = v.find(x => x[0] === 'email'); return e && e[3]; };
  const all = []; const walk = es => (es || []).forEach(e => { all.push(e); walk(e.entities); }); walk(j.entities);
  const registrar = all.find(e => (e.roles || []).includes('registrar'));
  const abuse = all.find(e => (e.roles || []).includes('abuse'));
  const registrant = all.find(e => (e.roles || []).includes('registrant'));
  return {
    created: ev.registration, expires: ev.expiration, changed: ev['last changed'],
    registrar: vcardName(registrar), abuse: vcardEmail(abuse), registrant: vcardName(registrant),
    status: j.status || [], ns: (j.nameservers || []).map(n => (n.ldhName || '').toLowerCase()).filter(Boolean),
    name: j.name, country: j.country, handle: j.handle, start: j.startAddress, end: j.endAddress
  };
}

async function ipIntel(run, ip, node) {
  const g = run.g;
  const [info, ripe] = await Promise.allSettled([
    run.json('IP info', `https://ipinfo.io/${ip}/json`),
    run.json('Routing (RIPEstat)', `https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(ip)}`)
  ]);
  const out = {};
  if (info.status === 'fulfilled' && !info.value.bogon) {
    const i = info.value; out.org = i.org; out.where = [i.city, i.region, i.country].filter(Boolean).join(', ');
    g.nodes.get(node).data.where = out.where; g.nodes.get(node).data.org = i.org;
    if (i.hostname) out.hostname = i.hostname;
  } else if (info.status === 'fulfilled' && info.value.bogon) out.bogon = true;
  if (ripe.status === 'fulfilled') {
    const d = ripe.value.data || {};
    const a = (d.asns || [])[0];
    if (a) {
      const asn = g.add('asn', `AS${a.asn} ${short(a.holder, 30)}`, { asn: a.asn, holder: a.holder, prefix: d.resource });
      g.link(node, asn, 'announced by'); out.asn = `AS${a.asn} — ${a.holder}`; out.prefix = d.resource;
    }
  }
  return out;
}

/* ---------- open ports (Shodan InternetDB, no key) ---------- */
// InternetDB: GET https://internetdb.shodan.io/{ip} -> { ip, ports[], hostnames[], cpes[], tags[], vulns[] }.
// No API key. Shodan refreshes it about weekly and allows non-commercial use. It reports what Shodan's
// own scanners saw, so Nightjar never touches the target itself.
const RISKY_PORTS = {
  21: ['med', 'FTP (unencrypted file sharing)'], 23: ['high', 'Telnet (unencrypted remote login)'],
  445: ['high', 'SMB Windows file sharing'], 1433: ['med', 'Microsoft SQL Server'], 2375: ['high', 'Docker API without TLS'],
  3306: ['med', 'MySQL database'], 3389: ['med', 'Remote Desktop (RDP)'], 5432: ['med', 'PostgreSQL database'],
  5900: ['med', 'VNC remote screen'], 6379: ['high', 'Redis database'], 7547: ['med', 'TR-069 router management'],
  9200: ['high', 'Elasticsearch'], 11211: ['med', 'Memcached'], 27017: ['high', 'MongoDB database']
};
const PORT_NAME = { 22: 'SSH', 25: 'SMTP mail', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 143: 'IMAP', 443: 'HTTPS', 465: 'SMTPS', 587: 'mail submission', 993: 'IMAPS', 995: 'POP3S', 8080: 'HTTP alt', 8443: 'HTTPS alt' };
const BAD_TAGS = { malware: 'high', c2: 'high', compromised: 'high', honeypot: 'med', scanner: 'med', proxy: 'info', vpn: 'info', tor: 'info', 'self-signed': 'info', 'eol-product': 'med', 'eol-os': 'med', cdn: 'info', cloud: 'info' };
const isPrivateV4 = ip => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);

// Turn an InternetDB answer into findings + flags. Pure, so tests can feed it fixtures.
function portSummary(j) {
  const ports = [...new Set((j && j.ports) || [])].filter(Number.isInteger).sort((a, b) => a - b);
  const label = p => `${p}${RISKY_PORTS[p] ? ' ' + RISKY_PORTS[p][1] : PORT_NAME[p] ? ' ' + PORT_NAME[p] : ''}`;
  const flags = [];
  ports.forEach(p => { const r = RISKY_PORTS[p]; if (r) flags.push([r[0], `Port ${p} is open to the internet: ${r[1]}. These are often attacked or left open by mistake.`]); });
  const vulns = (j && j.vulns) || [];
  if (vulns.length) flags.push([vulns.length >= 10 ? 'high' : 'med', `Shodan lists ${plural(vulns.length, 'known vulnerability', 'known vulnerabilities')} for software on this address (${vulns.slice(0, 3).join(', ')}${vulns.length > 3 ? '…' : ''}). Matched by version, so some may already be patched.`]);
  const tags = (j && j.tags) || [];
  tags.forEach(t => { const lvl = BAD_TAGS[t]; if (lvl && lvl !== 'info') flags.push([lvl, `Shodan tags this address “${t}”.`]); });
  return { ports, list: ports.map(label), tags, vulns, cpes: (j && j.cpes) || [], hostnames: (j && j.hostnames) || [], flags };
}

async function openPorts(run, ip, node) {
  if (!isIPv4(ip)) return { note: 'IPv4 only' };
  if (isPrivateV4(ip)) return { note: 'Private address — not on the internet' };
  let j;
  try { j = await run.json('Open ports (InternetDB)', `https://internetdb.shodan.io/${ip}`, { timeout: 12000 }); }
  catch (e) { if (e.code === 404) return { none: true }; throw e; }
  if (!j || j.detail || !Array.isArray(j.ports)) return { none: true };
  const s = portSummary(j);
  s.hostnames.slice(0, 5).forEach(h => run.g.link(node, run.g.add(regDomain(h) === h ? 'domain' : 'sub', h), 'seen as (Shodan)'));
  return s;
}
function reportPorts(run, ip, s, prefix = '') {
  if (s.note) return s.note;
  if (s.none) { run.find('Open ports', prefix + 'Shodan', 'No record — Shodan has not seen anything open here lately'); return 'No record'; }
  run.find('Open ports', prefix + 'Ports', s.list.join(' · ') || 'none seen');
  if (s.tags.length) run.find('Open ports', prefix + 'Shodan tags', s.tags.join(', '));
  if (s.cpes.length) run.find('Open ports', prefix + 'Software', s.cpes.slice(0, 6).join(', '));
  if (s.vulns.length) run.find('Open ports', prefix + 'Known CVEs', s.vulns.slice(0, 12).join(', ') + (s.vulns.length > 12 ? ` (+${s.vulns.length - 12} more)` : ''));
  s.flags.forEach(([lvl, text]) => run.flag(lvl, prefix ? `${ip}: ${text}` : text));
  return s.ports.length ? plural(s.ports.length, 'open port') : 'none seen';
}

async function pivotIP(run, ip) {
  const g = run.g; run.subject = ip;
  const node = g.add('ip', ip); if (!run.c.root) run.c.root = node;
  await run.step('Reverse DNS', async () => {
    const r = await run.dns(reverseName(ip), 'PTR');
    if (!r.answers.length) return 'No reverse name';
    r.answers.forEach(h => { const d = g.add('domain', h); g.link(node, d, 'reverse DNS'); run.find('Network', 'Reverse name', h); });
    return r.answers[0];
  });
  await run.step('Owner & location', async () => {
    const o = await ipIntel(run, ip, node);
    if (o.bogon) { run.flag('info', 'Private or reserved address — it is not on the public internet.'); return 'Private address'; }
    run.find('Network', 'Network', o.asn); run.find('Network', 'Prefix', o.prefix);
    run.find('Network', 'Organisation', o.org); run.find('Network', 'Location (approx.)', o.where);
    if (o.org && CDN_RE.test(o.org)) run.flag('info', `Hosted by ${o.org} — this may be a cloud/CDN address shared by many sites.`);
    return o.asn || o.org;
  });
  await run.step('Registry record (RDAP)', async () => {
    const j = await run.json('RDAP IP', `https://rdap.org/ip/${encodeURIComponent(ip)}`, { follow: true });
    const s = rdapSummary(j);
    run.find('Registry', 'Network name', s.name); run.find('Registry', 'Range', s.start && `${s.start} – ${s.end}`);
    run.find('Registry', 'Country', s.country); run.find('Registry', 'Abuse contact', s.abuse);
    if (s.registrant) { const o = g.add('org', s.registrant); g.link(node, o, 'allocated to'); run.find('Registry', 'Holder', s.registrant); }
    return s.name;
  });
  await run.step('Open ports (Shodan InternetDB)', async () => reportPorts(run, ip, await openPorts(run, ip, node)));
}

async function pivotDomain(run, host) {
  const g = run.g; run.subject = host;
  const reg = regDomain(host);
  const D = g.add(host === reg ? 'domain' : 'sub', host); if (!run.c.root) run.c.root = D;
  const R = g.add('domain', reg); g.link(D, R, 'part of');
  if (host.startsWith('xn--') || host.includes('.xn--')) run.flag('med', `Uses an international (punycode) name — it may imitate another domain visually: ${host}`);
  const tld = reg.split('.').pop(); if (RISKY_TLD.has(tld)) run.flag('med', `.${tld} is a domain ending heavily used for scams.`);

  let ips = [], hasMX = false, nxd = false;
  await run.step('DNS records', async () => {
    const types = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT'];
    const res = await Promise.allSettled(types.map(t => run.dns(['NS', 'MX', 'TXT'].includes(t) ? reg : host, t)));
    const by = {}; types.forEach((t, i) => by[t] = res[i].status === 'fulfilled' ? res[i].value : { answers: [], status: -1 });
    if (by.A.status === 3) { nxd = true; run.flag('high', `${host} does not exist in DNS (NXDOMAIN) — unregistered, expired or taken down.`); }
    by.A.answers.concat(by.AAAA.answers).slice(0, 8).forEach(ip => { ips.push(ip); g.link(D, g.add('ip', ip), 'resolves to'); });
    by.CNAME.answers.forEach(c => { g.link(D, g.add('domain', c), 'alias of'); run.find('DNS', 'Alias (CNAME)', c); });
    by.MX.answers.forEach(m => { const h = m.split(' ').pop(); hasMX = true; g.link(R, g.add('mx', h), 'mail via'); });
    by.NS.answers.forEach(n => g.link(R, g.add('ns', n), 'nameserver'));
    run.find('DNS', 'IP addresses', ips.join(', ') || 'none');
    run.find('DNS', 'Mail servers', by.MX.answers.map(m => m.split(' ').pop()).join(', ') || 'none');
    run.find('DNS', 'Nameservers', by.NS.answers.join(', ') || 'none');
    const txt = by.TXT.answers;
    const spf = txt.find(t => /^v=spf1/i.test(t));
    run.find('Mail security', 'SPF', spf || 'missing');
    txt.forEach(t => {
      const m = t.match(/^([a-z0-9._-]+?)[-_](site|domain)[-_]verification[=:]\s*(.+)$/i) || t.match(/^(MS|ZOOM_verify|atlassian|stripe|docusign|globalsign)[-_=:]\s*(.+)$/i);
      if (m) {
        const svc = m[1].replace(/[-_.]+$/, '');
        const c = g.add('clue', `${svc} verification`, { token: t, hint: 'The same token on another domain usually means the same owner.' });
        g.link(R, c, 'verified with'); run.find('Clues', `${svc} verification token`, t, { pivot: t });
      }
    });
    return `${plural(ips.length, 'address', 'addresses')}, ${plural(by.MX.answers.length, 'mail server')}`;
  });
  if (nxd) return;

  await run.step('Email spoofing protection', async () => {
    const r = await run.dns('_dmarc.' + reg, 'TXT');
    const d = r.answers.find(t => /^v=DMARC1/i.test(t));
    run.find('Mail security', 'DMARC', d || 'missing');
    const p = d && (d.match(/;\s*p=(\w+)/i) || [])[1];
    if (!d) run.flag(hasMX ? 'med' : 'info', `No DMARC record — mail pretending to be from ${reg} is not blocked by receivers.`);
    else if (p && p.toLowerCase() === 'none') run.flag('info', `DMARC is in monitor-only mode (p=none) — spoofed mail still gets delivered.`);
    return d ? `DMARC policy: ${p || '?'}` : 'No DMARC';
  });

  await run.step('Registration (RDAP)', async () => {
    let j;
    try { j = await run.json('RDAP domain', `https://rdap.org/domain/${reg}`, { follow: true }); }
    catch (e) { if (e.code === 404) return 'This registry does not publish RDAP'; throw e; }
    const s = rdapSummary(j);
    if (s.registrar) { g.link(R, g.add('org', s.registrar), 'registered with'); }
    run.find('Registration', 'Registrar', s.registrar);
    run.find('Registration', 'Created', fmtDate(s.created)); run.find('Registration', 'Expires', fmtDate(s.expires));
    run.find('Registration', 'Last changed', fmtDate(s.changed));
    run.find('Registration', 'Status', s.status.join(', '));
    if (s.created) {
      const age = daysBetween(s.created);
      run.find('Registration', 'Age', `${age} days`);
      run.c.regCreated = s.created;
      if (age < 30) run.flag('high', `Registered only ${age} days ago — brand-new domains are a classic scam sign.`);
      else if (age < 180) run.flag('med', `Registered ${age} days ago (under 6 months).`);
      else run.flag('ok', `Established domain — registered ${Math.floor(age / 365.25) || '<1'} year(s) ago.`);
    }
    if (s.expires && daysBetween(Date.now(), s.expires) < 30) run.flag('med', `Registration expires ${fmtDate(s.expires)} — could lapse and be grabbed by someone else.`);
    return s.registrar || 'Found';
  });

  await run.step('Certificate history (CT logs)', async () => {
    const ct = await ctLookup(reg, (tool, url, o) => run.json(tool, url, o));
    const names = new Set(ct.names), issuers = ct.issuers, first = ct.first;
    if (ct.source !== 'crt.sh') run.find('Certificates', 'Source', 'CertSpotter (crt.sh was unavailable; current certificates only)');
    names.delete(reg);
    const subs = [...names].sort();
    run.c.subdomains = subs;
    subs.slice(0, 14).forEach(s => g.link(g.add('sub', s), R, 'subdomain of'));
    if (subs.length > 14) g.link(g.add('clue', `+${subs.length - 14} more subdomains`, { hint: 'The full list is in the Brief tab.' }), R, 'subdomain of');
    run.find('Certificates', 'Certificates logged', ct.count);
    run.find('Certificates', 'First certificate', fmtDate(first));
    run.find('Certificates', 'Issuers seen', [...issuers].slice(0, 6).join(', '));
    run.find('Certificates', 'Subdomains found', subs.length ? subs.join(', ') : 'none', { long: true });
    const juicy = subs.filter(s => /(^|[.-])(dev|stage|staging|test|uat|admin|vpn|internal|intranet|jenkins|git|gitlab|old|backup|beta|mail|webmail|remote|portal|api)([.-]|$)/.test(s));
    if (juicy.length) run.flag('info', `Interesting subdomains: ${juicy.slice(0, 8).join(', ')}${juicy.length > 8 ? '…' : ''}`);
    return plural(subs.length, 'subdomain');
  });

  await run.step('Website & live certificate', async () => {
    let r;
    try { r = await run.fetch('Website', `https://${host}/`, { follow: true, maxBytes: 700000, timeout: 15000 }); }
    catch (e) {
      if (e.message === 'needs_relay') throw e;
      run.flag('info', `HTTPS failed (${e.message}) — tried plain HTTP.`);
      r = await run.fetch('Website', `http://${host}/`, { follow: true, maxBytes: 700000, timeout: 15000 });
    }
    const h = r.headers || {};
    const hops = r.chain || [];
    if (hops.length > 1) {
      const hopsTxt = hops.map(x => `${x.status} ${x.url}`).join(' → ');
      run.find('Web', 'Redirects', hopsTxt, { long: true });
      const finalHost = hostOf(r.url);
      if (finalHost && regDomain(finalHost) !== reg) {
        g.link(D, g.add('domain', finalHost), 'redirects to');
        run.flag('med', `The site sends visitors to a different domain: ${finalHost}`);
      }
    }
    run.find('Web', 'Status', r.status); run.find('Web', 'Final URL', r.url);
    run.find('Web', 'Server', [h.server, h['x-powered-by']].filter(Boolean).join(' · '));
    const title = (r.body.match(/<title[^>]*>([^<]{0,200})/i) || [])[1];
    run.find('Web', 'Page title', title && title.trim());
    const iconTag = (r.body.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/i) || [])[0];
    const iconHref = iconTag && (iconTag.match(/href=["']([^"']+)/i) || [])[1];
    try { run.c.iconUrl = new URL(iconHref || '/favicon.ico', r.url).href; } catch (e) { run.c.iconUrl = `https://${host}/favicon.ico`; }
    const gen = (r.body.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i) || [])[1];
    run.find('Web', 'Built with', gen);
    const sec = ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'];
    const have = sec.filter(k => h[k]), miss = sec.filter(k => !h[k]);
    run.find('Web', 'Security headers', `${have.length}/6 — missing: ${miss.join(', ') || 'none'}`);
    // Tracking IDs: the same ID on two sites usually means one owner.
    const ids = new Set();
    for (const re of [/\bUA-\d{4,10}-\d{1,4}\b/g, /\bG-[A-Z0-9]{8,12}\b/g, /\bGTM-[A-Z0-9]{4,9}\b/g, /\bca-pub-\d{10,20}\b/g, /\bAW-\d{8,12}\b/g]) (r.body.match(re) || []).forEach(x => ids.add(x));
    const fbq = [...r.body.matchAll(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{10,20})/g)].map(m => 'FB pixel ' + m[1]); fbq.forEach(x => ids.add(x));
    [...ids].slice(0, 10).forEach(id => { g.link(R, g.add('clue', id, { token: id, hint: 'Search this ID to find other sites run by the same owner.' }), 'tracking ID'); run.find('Clues', 'Tracking / ad ID', id, { pivot: id }); });
    const c = r.cert;
    if (c) {
      const left = daysBetween(Date.now(), c.notAfter);
      const issuer = (c.issuer.match(/O=([^,]+)/) || c.issuer.match(/CN=([^,]+)/) || [])[1] || c.issuer;
      run.find('Live certificate', 'Issuer', issuer); run.find('Live certificate', 'Valid', `${fmtDate(c.notBefore)} → ${fmtDate(c.notAfter)} (${left} days left)`);
      run.find('Live certificate', 'Fingerprint (SHA-256)', c.sha256, { mono: true });
      run.c.cert = c;
      if (left < 14) run.flag('med', `Certificate expires in ${left} days.`);
      if (daysBetween(c.notBefore) < 3) run.flag('info', 'Certificate was issued in the last 3 days.');
      const others = [...new Set((c.sans || []).map(s => s.replace(/^\*\./, '').toLowerCase()).filter(s => regDomain(s) !== reg))];
      if (others.length) {
        run.find('Live certificate', 'Other domains on this certificate', others.join(', '), { long: true });
        others.slice(0, 15).forEach(o => g.link(R, g.add('domain', o), 'shares certificate'));
        if (others.length <= 15) run.flag('info', `This certificate also covers ${plural(others.length, 'other domain')} — often the same owner.`);
      }
    }
    return `${r.status} · ${title ? short(title.trim(), 40) : 'no title'}`;
  });

  await run.step('Favicon fingerprint', async () => {
    const tryIcon = async u => {
      const r = await run.fetch('Favicon', u, { follow: true, binary: true, maxBytes: 300000, timeout: 12000 });
      return r.status < 400 && isImageB64(r.body, r.contentType) ? r : null;
    };
    const soft = e => { if (e.message === 'needs_relay') throw e; return null; };
    let r = run.c.iconUrl ? await tryIcon(run.c.iconUrl).catch(soft) : null;
    if (!r && !/\/favicon\.ico$/.test(run.c.iconUrl || '')) r = await tryIcon(`https://${host}/favicon.ico`).catch(soft);
    if (!r) return 'No favicon';
    const hash = faviconHash(r.body);
    const type = (r.contentType || 'image/x-icon').split(';')[0];
    run.c.favicon = { url: r.url, hash, img: r.body.length < 60000 ? `data:${type};base64,${r.body}` : null };
    g.link(R, g.add('clue', `favicon ${hash}`, { token: String(hash), hint: 'Servers showing the same icon are often run by the same people — search this hash on Shodan or FOFA.' }), 'favicon');
    run.find('Clues', 'Favicon hash (Shodan/FOFA)', hash, { links: faviconLinks(hash) });
    return `hash ${hash}`;
  });

  await run.step('Archive history (Wayback)', async () => {
    // The availability API returns the capture closest to a timestamp: ask for 1990 to get the first, no date for the latest.
    const [first, last] = await Promise.all([
      run.json('Wayback first', `https://archive.org/wayback/available?url=${reg}&timestamp=19900101`, { timeout: 20000 }),
      run.json('Wayback latest', `https://archive.org/wayback/available?url=${reg}`, { timeout: 20000 })
    ]);
    const ts = j => { const t = j?.archived_snapshots?.closest?.timestamp; return t ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : null; };
    const f = ts(first), l = ts(last);
    if (!f) return 'Never archived';
    run.find('History', 'First archived', f); run.find('History', 'Last archived', l);
    run.find('History', 'Archive', `https://web.archive.org/web/*/${reg}`, { link: true });
    if (run.c.regCreated && new Date(f) < new Date(run.c.regCreated) && daysBetween(f, run.c.regCreated) > 60)
      run.flag('med', `Archived in ${f.slice(0, 4)}, before its current registration (${fmtDate(run.c.regCreated)}) — the domain likely expired and was re-registered by a new owner.`);
    return l && l !== f ? `${f} → ${l}` : f;
  });

  await run.step('Hosting', async () => {
    const v4 = ips.filter(isIPv4).slice(0, 3);
    if (!v4.length) return 'No IPv4 address';
    const outs = await Promise.all(v4.map(ip => ipIntel(run, ip, g.add('ip', ip)).catch(() => ({}))));
    outs.forEach((o, i) => { run.find('Hosting', v4[i], [o.asn, o.where].filter(Boolean).join(' · ')); });
    const cdn = outs.find(o => o.org && CDN_RE.test(o.org));
    if (cdn) run.flag('info', `Served through ${cdn.org.replace(/^AS\d+\s*/, '')} — the real server is hidden behind it.`);
    return outs[0].asn || '';
  });

  await run.step('Open ports (Shodan InternetDB)', async () => {
    const v4 = ips.filter(isIPv4).slice(0, 3);
    if (!v4.length) return 'No IPv4 address';
    const outs = await Promise.all(v4.map(ip => openPorts(run, ip, g.add('ip', ip)).catch(e => ({ note: e.message }))));
    const notes = outs.map((o, i) => reportPorts(run, v4[i], o, v4.length > 1 ? v4[i] + ' · ' : ''));
    return notes[0];
  });
}

async function pivotEmail(run, email) {
  const g = run.g; run.subject = email;
  const [user, dom] = email.split('@');
  const E = g.add('email', email); if (!run.c.root) run.c.root = E;
  await run.step('Address check', async () => {
    run.find('Email', 'Mailbox name', user); run.find('Email', 'Domain', dom);
    if (DISPOSABLE.has(dom)) run.flag('high', `${dom} is a throwaway email service — anyone can read or create these inboxes.`);
    else if (FREEMAIL.has(dom)) run.flag('info', `${dom} is a free email provider — the address says nothing about a company.`);
    const mx = await run.dns(dom, 'MX');
    if (!mx.answers.length) run.flag('high', `${dom} has no mail servers — this address cannot receive email.`);
    if (/\d{4,}$/.test(user)) run.flag('info', 'Mailbox name ends in a long number, common for auto-generated accounts.');
    return mx.answers.length ? 'Domain accepts mail' : 'No mail servers';
  });
  await run.step('Data breaches', async () => {
    const names = await emailBreaches(email, (tool, url) => run.json(tool, url, { timeout: 20000 }));
    const cat = await breachCatalog();
    run.c.breaches = names;
    if (!names.length) { run.flag('ok', 'Not found in any breach XposedOrNot tracks.'); return 'None found'; }
    let pw = [];
    const pwFirst = n => /password/i.test((cat[n] || [])[2] || '') ? 0 : 1;
    names.sort((a, b) => pwFirst(a) - pwFirst(b) || String((cat[b] || [])[0] || '').localeCompare(String((cat[a] || [])[0] || '')));
    names.forEach(n => {
      const b = cat[n]; const data = b ? b[2] : '';
      if (/password/i.test(data)) pw.push(n);
      run.find('Breaches', n, b ? `${b[0] || '?'} · ${data || 'data types unknown'}${b[1] ? ' · ' + Number(b[1]).toLocaleString() + ' accounts' : ''}` : 'details unknown');
    });
    const B = g.add('clue', `${plural(names.length, 'breach', 'breaches')}`, { hint: names.slice(0, 20).join(', ') }); g.link(E, B, 'exposed in');
    if (pw.length) run.flag('high', `A password for this address leaked in ${pw.slice(0, 3).join(', ')}${pw.length > 3 ? ` and ${pw.length - 3} more` : ''} — change it anywhere it was reused.`);
    run.flag('med', `Found in ${plural(names.length, 'data breach', 'data breaches')}.`);
    return `${names.length} found`;
  });
  const D = g.add(regDomain(dom) === dom ? 'domain' : 'sub', dom); g.link(E, D, 'at');
  if (!FREEMAIL.has(dom) && !DISPOSABLE.has(dom)) { const keep = run.c.root; await pivotDomain(run, dom); run.c.root = keep; }
  else run.subject = email;
}

async function pivotURL(run, url) {
  const g = run.g; run.subject = url;
  const U = g.add('url', short(url, 60), { full: url }); if (!run.c.root) run.c.root = U;
  let finalHost = hostOf(url);
  await run.step('Link anatomy', async () => {
    const u = new URL(url);
    if (isIPv4(u.hostname) || u.hostname.startsWith('[')) run.flag('high', 'The link points at a raw IP address instead of a name — legitimate sites almost never do this.');
    if (url.includes('@') && /^[^/]*\/\/[^/]*@/.test(url)) run.flag('high', 'The link hides its real destination after an “@” sign.');
    if (u.hostname.split('.').length > 4) run.flag('med', `Unusually deep address (${u.hostname}) — often used to bury a fake brand name.`);
    const reg = regDomain(u.hostname);
    const brand = u.hostname.slice(0, -reg.length).match(BRAND_WORDS);
    if (brand && !reg.includes(brand[1].toLowerCase().replace('-', ''))) run.flag('high', `“${brand[1]}” appears in the address but the real domain is ${reg}.`);
    if (url.length > 180) run.flag('info', 'Very long link — often used to hide the destination.');
    run.find('Link', 'Host', u.hostname); run.find('Link', 'Registered domain', reg);
    return u.hostname;
  });
  await run.step('Follow redirects', async () => {
    let r;
    try { r = await run.fetch('Unshorten', url, { follow: true, maxBytes: 200000, timeout: 15000 }); }
    catch (e) {
      if (e.message !== 'needs_relay') throw e;
      // Browser mode: ask unshorten.me where the link ends up (it allows browsers).
      const to = await unshortenVia(run, url);
      if (!to) throw e;
      r = { chain: [{ url, status: 301, location: to }, { url: to, status: 200 }], url: to, body: '' };
      run.find('Link', 'Expanded by', 'unshorten.me (browser mode)');
    }
    const hops = r.chain || [];
    let prev = U;
    hops.forEach((hp, i) => {
      if (i === 0) return;
      const n = g.add('url', short(hp.url, 60), { full: hp.url }); g.link(prev, n, 'redirects to'); prev = n;
    });
    run.find('Link', 'Hops', hops.map(x => `${x.status} ${x.url}`).join(' → '), { long: true });
    run.find('Link', 'Lands on', r.url);
    finalHost = hostOf(r.url);
    if (hops.length > 3) run.flag('med', `Bounces through ${hops.length - 1} redirects before landing.`);
    if (regDomain(finalHost) !== regDomain(hostOf(url))) run.flag('info', `Ends up on a different domain: ${finalHost}`);
    const meta = (r.body.match(/http-equiv=["']refresh["'][^>]*url=([^"'>\s]+)/i) || [])[1];
    if (meta) run.find('Link', 'Page also redirects to', meta);
    return `${plural(hops.length - 1, 'hop')} → ${finalHost}`;
  });
  const keep = run.c.root;
  const D = g.add(regDomain(finalHost) === finalHost ? 'domain' : 'sub', finalHost);
  g.link(U, D, 'lands on');
  await pivotDomain(run, finalHost);
  run.c.root = keep;
}

async function runPivot(target, run) {
  if (target.kind === 'domain') await pivotDomain(run, target.value);
  else if (target.kind === 'ip') await pivotIP(run, target.value);
  else if (target.kind === 'email') await pivotEmail(run, target.value);
  else if (target.kind === 'url') await pivotURL(run, target.value);
  else if (target.kind === 'phone') await pivotPhone(run, target.value);
  else if (target.kind === 'message') { run.c.target = short(target.value.replace(/\s+/g, ' '), 90); await checkMessage(run, target.value); }
  else if (target.kind === 'wifi') await wifiSafety(run);
  run.c.done = Date.now();
  run.save();
  return run.c;
}

/* ---------- lookalike domains ---------- */
const KEYB = {
  q: 'wa', w: 'qase', e: 'wsdr', r: 'edft', t: 'rfgy', y: 'tghu', u: 'yhji', i: 'ujko', o: 'iklp', p: 'ol',
  a: 'qwsz', s: 'awedxz', d: 'serfcx', f: 'drtgvc', g: 'ftyhbv', h: 'gyujnb', j: 'huikmn', k: 'jiolm', l: 'kop',
  z: 'asx', x: 'zsdc', c: 'xdfv', v: 'cfgb', b: 'vghn', n: 'bhjm', m: 'njk',
  1: '2q', 2: '13w', 3: '24e', 4: '35r', 5: '46t', 6: '57y', 7: '68u', 8: '79i', 9: '80o', 0: '9p'
};
const GLYPH = [['o', '0'], ['0', 'o'], ['l', '1'], ['i', '1'], ['i', 'l'], ['l', 'i'], ['m', 'rn'], ['rn', 'm'], ['w', 'vv'], ['vv', 'w'],
  ['d', 'cl'], ['cl', 'd'], ['g', 'q'], ['q', 'g'], ['u', 'v'], ['s', '5'], ['b', '6'], ['e', '3'], ['a', '4'], ['nn', 'm']];
const CYR = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', i: 'і' };
const TLDS = 'com net org co io app info biz online site shop store xyz top us me live cc ai'.split(' ');
const KEYWORDS = 'login secure account verify support help app pay online official my'.split(' ');

function lookalikes(domain, cap = 400) {
  const reg = regDomain(toAsciiHost(domain));
  const dot = reg.indexOf('.');
  const label = reg.slice(0, dot), suffix = reg.slice(dot + 1);
  const out = new Map();
  const add = (lbl, tech, suf = suffix) => {
    let full = lbl + '.' + suf;
    if (/[^\x00-\x7f]/.test(lbl)) { try { full = new URL('http://' + full).hostname; } catch (e) { return; } }
    else if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(lbl) || lbl.includes('--')) return;
    if (full !== reg && !out.has(full)) out.set(full, tech);
  };
  const L = label;
  for (const [a, b] of GLYPH) { let i = L.indexOf(a); while (i !== -1) { add(L.slice(0, i) + b + L.slice(i + a.length), 'look-alike letters'); i = L.indexOf(a, i + 1); } }
  for (let i = 0; i < L.length; i++) if (CYR[L[i]]) add(L.slice(0, i) + CYR[L[i]] + L.slice(i + 1), 'foreign alphabet');
  for (let i = 0; i < L.length; i++) for (const k of (KEYB[L[i]] || '')) add(L.slice(0, i) + k + L.slice(i + 1), 'typo (wrong key)');
  for (let i = 0; i < L.length; i++) add(L.slice(0, i) + L.slice(i + 1), 'missing letter');
  for (let i = 0; i < L.length - 1; i++) add(L.slice(0, i) + L[i + 1] + L[i] + L.slice(i + 2), 'swapped letters');
  for (const t of TLDS) if (t !== suffix) add(L, 'other ending', t);
  for (const k of KEYWORDS) { add(L + '-' + k, 'added word'); add(k + '-' + L, 'added word'); add(L + k, 'added word'); }
  for (let i = 0; i < L.length; i++) add(L.slice(0, i + 1) + L[i] + L.slice(i + 1), 'doubled letter');
  for (let i = 1; i < L.length; i++) add(L.slice(0, i) + '-' + L.slice(i), 'hyphen');
  for (let i = 0; i < L.length; i++) if ('aeiou'.includes(L[i])) for (const v of 'aeiou') if (v !== L[i]) add(L.slice(0, i) + v + L.slice(i + 1), 'vowel swap');
  for (let i = 0; i < L.length; i++) for (const k of (KEYB[L[i]] || '')) add(L.slice(0, i + 1) + k + L.slice(i + 1), 'extra key');
  for (const c of 'abcdefghijklmnopqrstuvwxyz') add(L + c, 'added letter');
  return { reg, list: [...out.entries()].slice(0, cap).map(([d, tech]) => ({ domain: d, tech })) };
}

async function checkLookalike(item) {
  const a = await dnsRaw(item.domain, 'A');
  if (a.status === 3) return { ...item, registered: false };
  if (a.status !== 0) return { ...item, registered: null };
  const mx = await dnsRaw(item.domain, 'MX').catch(() => ({ answers: [] }));
  return { ...item, registered: true, ips: a.answers, mail: mx.answers.length > 0 };
}

/* Expand a short link through unshorten.me (used when a browser can't follow redirects itself). */
async function unshortenVia(run, url) {
  try {
    const j = await run.json('unshorten.me', `https://unshorten.me/json/${url.replace(/^https?:\/\//i, "")}`, { timeout: 12000 });
    return j && j.success && j.resolved_url && j.resolved_url !== url ? j.resolved_url : null;
  } catch (e) { return null; }
}

/* ---------- certificate transparency: crt.sh, with CertSpotter as backup ---------- */
async function ctLookup(reg, fetchJson) {
  const get = fetchJson || (async (tool, url, o) => {
    const r = await http(url, { accept: 'application/json', ...o });
    if (r.status >= 400) throw new Error(`${hostOf(url)} answered ${r.status}`);
    return JSON.parse(r.body);
  });
  const names = new Set(), issuers = new Set(); let first = null, count = 0;
  const keep = n => { n = String(n).trim().toLowerCase().replace(/^\*\./, ''); if (n && (n === reg || n.endsWith('.' + reg))) names.add(n); };
  try {
    const j = await get('crt.sh', `https://crt.sh/?q=%25.${encodeURIComponent(reg)}&output=json`, { timeout: 30000, maxBytes: 4000000 });
    (Array.isArray(j) ? j : []).forEach(c => {
      String(c.name_value || '').split('\n').forEach(keep);
      const o = (String(c.issuer_name).match(/O=([^,]+)/) || [])[1]; if (o) issuers.add(o.replace(/"/g, ''));
      if (c.not_before && (!first || c.not_before < first)) first = c.not_before;
    });
    return { names: [...names], issuers, first, count: Array.isArray(j) ? j.length : 0, source: 'crt.sh' };
  } catch (e) {
    let after = '';
    for (let page = 0; page < 4; page++) {
      const j = await get('CertSpotter', `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(reg)}&include_subdomains=true&expand=dns_names&expand=issuer${after}`, { timeout: 25000, maxBytes: 3000000 });
      if (!Array.isArray(j) || !j.length) break;
      j.forEach(c => {
        (c.dns_names || []).forEach(keep); count++;
        const o = c.issuer && (c.issuer.friendly_name || (String(c.issuer.name || '').match(/O=([^,]+)/) || [])[1]); if (o) issuers.add(o);
        if (c.not_before && (!first || c.not_before < first)) first = c.not_before;
      });
      after = '&after=' + j[j.length - 1].id;
      if (j.length < 100) break;
    }
    return { names: [...names], issuers, first, count, source: 'certspotter' };
  }
}

/* ---------- favicon hash (same as Shodan's http.favicon.hash) ---------- */
function mmh3(str) {
  const c1 = 0xcc9e2d51, c2 = 0x1b873593, len = str.length, nb = len >> 2;
  let h = 0, k;
  for (let i = 0; i < nb; i++) {
    k = (str.charCodeAt(i * 4) & 0xff) | ((str.charCodeAt(i * 4 + 1) & 0xff) << 8) | ((str.charCodeAt(i * 4 + 2) & 0xff) << 16) | ((str.charCodeAt(i * 4 + 3) & 0xff) << 24);
    k = Math.imul(k, c1); k = (k << 15) | (k >>> 17); k = Math.imul(k, c2);
    h ^= k; h = (h << 13) | (h >>> 19); h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  k = 0; const t = nb * 4;
  switch (len & 3) {
    case 3: k ^= (str.charCodeAt(t + 2) & 0xff) << 16; // falls through
    case 2: k ^= (str.charCodeAt(t + 1) & 0xff) << 8; // falls through
    case 1: k ^= str.charCodeAt(t) & 0xff; k = Math.imul(k, c1); k = (k << 15) | (k >>> 17); k = Math.imul(k, c2); h ^= k;
  }
  h ^= len; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h | 0;
}
/** Shodan hashes the base64 text with a newline every 76 characters (Python's encodebytes). */
const faviconHash = b64 => mmh3(b64.replace(/.{1,76}/g, '$&\n'));
function isImageB64(b64, ctype) {
  if (!b64) return false;
  if (/^(iVBOR|AAABAA|AAACAA|R0lGOD|\/9j\/|UklGR|PHN2|PD94|Qk)/.test(b64)) return true;
  return /^image\//i.test(ctype || '') && !/^PCFE|^PGh0|^PEhU/.test(b64); // not an HTML page served as an image
}
const faviconLinks = h => [['Shodan', `https://www.shodan.io/search?query=${encodeURIComponent('http.favicon.hash:' + h)}`],
  ['FOFA', `https://en.fofa.info/result?qbase64=${btoa('icon_hash="' + h + '"')}`]];

/* ---------- breaches (XposedOrNot, free, no key) ---------- */
async function emailBreaches(email, fetcher) {
  const url = `https://api.xposedornot.com/v1/check-email/${encodeURIComponent(email)}`;
  let j;
  try { j = fetcher ? await fetcher('Breaches (XposedOrNot)', url) : JSON.parse((await http(url, { accept: 'application/json', timeout: 20000 })).body); }
  catch (e) { if (e.code === 404) return []; throw e; }
  if (j && j.Error) return [];
  const b = j && j.breaches; const list = Array.isArray(b && b[0]) ? b[0] : Array.isArray(b) ? b : [];
  return list.map(String);
}
async function breachCatalog() {
  const c = store.get('breachCat', null);
  if (c && Date.now() - c.at < 7 * 864e5) return c.map;
  try {
    const r = await http('https://api.xposedornot.com/v1/breaches', { maxBytes: 4000000, timeout: 30000, accept: 'application/json' });
    const map = {};
    JSON.parse(r.body).exposedBreaches.forEach(b => { map[b.breachID] = [(b.breachedDate || '').slice(0, 10), b.exposedRecords, (b.exposedData || []).join(', ')]; });
    store.set('breachCat', { at: Date.now(), map });
    return map;
  } catch (e) { return c ? c.map : {}; }
}

/* ---------- watchlist ---------- */
const defaultChecks = () => ({ dns: true, subs: true, site: true, look: false });

async function snapshotWatch(w) {
  const t = w.target, snap = { at: Date.now() }, errors = [];
  if (w.kind === 'email') {
    try { snap.breaches = (await emailBreaches(t)).sort(); } catch (e) { errors.push('Breaches: ' + e.message); }
    return { snap, errors };
  }
  const reg = regDomain(t);
  if (w.checks.dns) {
    try {
      const [a, ns, mx] = await Promise.all([dnsRaw(t, 'A'), dnsRaw(reg, 'NS'), dnsRaw(reg, 'MX')]);
      snap.dns = { A: a.answers.sort(), NS: ns.answers.sort(), MX: mx.answers.map(x => x.split(' ').pop()).sort(), nx: a.status === 3 };
    } catch (e) { errors.push('DNS: ' + e.message); }
  }
  if (w.checks.subs) {
    try {
      const names = new Set((await ctLookup(reg)).names); names.delete(reg);
      snap.subs = [...names].sort();
    } catch (e) { errors.push('Subdomains: ' + e.message); }
  }
  if (w.checks.site) {
    try {
      const r = await http(`https://${t}/`, { follow: true, method: 'GET', maxBytes: 2000, timeout: 15000 });
      snap.site = { up: r.status < 500, status: r.status, cert: r.cert ? { sha: r.cert.sha256, notAfter: r.cert.notAfter, issuer: r.cert.issuer } : null };
    } catch (e) { snap.site = { up: false, error: e.message }; }
  }
  if (w.checks.look) {
    try {
      const { list } = lookalikes(t, 160);
      const res = await pool(list, 8, checkLookalike);
      snap.look = res.filter(x => x && x.registered).map(x => x.domain + (x.mail ? '|mail' : '')).sort();
    } catch (e) { errors.push('Lookalikes: ' + e.message); }
  }
  return { snap, errors };
}

function diffWatch(w, snap) {
  const b = w.base, alerts = [], t = w.target;
  const say = (level, text) => alerts.push({ id: uid(), at: Date.now(), target: t, level, text, read: false });
  if (!b) return alerts;
  const delta = (o, n) => ({ add: n.filter(x => !o.includes(x)), del: o.filter(x => !n.includes(x)) });
  if (snap.dns && b.dns) {
    if (snap.dns.nx && !b.dns.nx) say('high', `${t} stopped resolving (NXDOMAIN).`);
    for (const k of ['A', 'NS', 'MX']) {
      const d = delta(b.dns[k] || [], snap.dns[k] || []);
      if (d.add.length || d.del.length) say(k === 'NS' ? 'high' : 'med', `${t}: ${k === 'A' ? 'IP addresses' : k === 'NS' ? 'nameservers' : 'mail servers'} changed${d.add.length ? ' + ' + d.add.join(', ') : ''}${d.del.length ? ' − ' + d.del.join(', ') : ''}`);
    }
  }
  if (snap.subs && b.subs) {
    const d = delta(b.subs, snap.subs).add;
    if (d.length) say('info', `${t}: ${plural(d.length, 'new subdomain')} — ${d.slice(0, 6).join(', ')}${d.length > 6 ? '…' : ''}`);
  }
  if (snap.site && b.site) {
    if (b.site.up && !snap.site.up) say('high', `${t} looks down: ${snap.site.error || 'status ' + snap.site.status}`);
    else if (!b.site.up && snap.site.up) say('ok', `${t} is back up (status ${snap.site.status}).`);
    else if (b.site.status && snap.site.status && b.site.status !== snap.site.status) say('info', `${t}: status changed ${b.site.status} → ${snap.site.status}`);
    if (snap.site.cert && b.site.cert && snap.site.cert.sha !== b.site.cert.sha) say('info', `${t}: certificate replaced (${(snap.site.cert.issuer.match(/O=([^,]+)/) || [])[1] || 'new issuer'}).`);
  }
  if (snap.site && snap.site.cert) {
    const left = daysBetween(Date.now(), snap.site.cert.notAfter);
    if (left < 14 && w.warnedCert !== snap.site.cert.sha) { say('med', `${t}: certificate expires in ${left} days.`); w.warnedCert = snap.site.cert.sha; }
  }
  if (snap.breaches && b.breaches) {
    delta(b.breaches, snap.breaches).add.forEach(n => say('high', `${t} showed up in a new data breach: ${n}`));
  }
  if (snap.look && b.look) {
    const d = delta(b.look, snap.look).add;
    d.forEach(x => { const [dom, mail] = x.split('|'); say('high', `New lookalike of ${t} registered: ${dom}${mail ? ' — it can send email' : ''}`); });
  }
  return alerts;
}

async function runWatch(w) {
  const { snap, errors } = await snapshotWatch(w);
  const alerts = diffWatch(w, snap);
  // Merge: keep accumulated sets so a flaky source doesn't trigger "new" alerts later.
  const base = w.base || {};
  w.base = {
    at: snap.at,
    dns: snap.dns || base.dns,
    subs: snap.subs ? [...new Set([...(base.subs || []), ...snap.subs])].sort() : base.subs,
    site: snap.site || base.site,
    look: snap.look ? [...new Set([...(base.look || []), ...snap.look])].sort() : base.look,
    breaches: snap.breaches ? [...new Set([...(base.breaches || []), ...snap.breaches])].sort() : base.breaches
  };
  w.last = Date.now(); w.errors = errors; w.runs = (w.runs || 0) + 1;
  return alerts;
}

async function runAllWatches() {
  const ws = store.get('watches', []);
  const fresh = [];
  for (const w of ws) {
    try { fresh.push(...await runWatch(w)); } catch (e) { w.errors = [e.message]; w.last = Date.now(); }
    store.set('watches', ws);
  }
  if (fresh.length) store.set('alerts', [...fresh, ...store.get('alerts', [])].slice(0, 200));
  return fresh;
}

/* Background mode: the phone loads this page invisibly every few hours. */
if (BG) {
  runAllWatches()
    .then(alerts => { try { updateWidget(); } catch (e) { } return N.call('bgDone', { alerts: alerts.map(a => ({ text: a.text, level: a.level })) }); })
    .catch(e => N.call('bgDone', { alerts: [], error: e.message }));
}
