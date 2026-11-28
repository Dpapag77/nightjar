// Nightjar relay — fetches a public URL for the web app and reports status, headers, body,
// redirect chain and TLS certificate (same shape as the Android app's native HTTP call).
// Safety: GET/HEAD only, public addresses only (blocks private/loopback/link-local, re-checked on
// every redirect and pinned against DNS rebinding), ports 80/443/8080/8443, size and time caps.
// Optional env: NJ_RELAY_TOKEN (require x-nightjar-token header), NJ_ALLOWED_ORIGINS (comma list).
'use strict';
const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');

const VERSION = '1.3';
const UA = 'Nightjar/1.3 (web relay; OSINT research)';
const PORTS = new Set([80, 443, 8080, 8443]);
const MAX_BYTES = 4 * 1024 * 1024;

function privateIP(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const x = ip.toLowerCase();
  // IPv4 hidden inside IPv6 (::ffff:a.b.c.d, ::ffff:7f00:1, ::a.b.c.d): unwrap and check the IPv4.
  const mapped = x.match(/^::(?:ffff:)?(?:0:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/) ;
  if (mapped) { const h = parseInt(mapped[1], 16), l = parseInt(mapped[2], 16); return privateIP(`${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`); }
  const dotted = x.match(/^::(?:ffff:)?(?:0:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return privateIP(dotted[1]);
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff') ||
    x.startsWith('64:ff9b') || x.startsWith('2002:') || /^2001:0?:/.test(x) || x.startsWith('100::');
}

async function resolveSafe(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch (e) { throw new Error('Not a valid link'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https links can be opened');
  if (url.username || url.password) throw new Error('Links with embedded logins are not opened');
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (!PORTS.has(port)) throw new Error(`Port ${port} is not allowed by the relay`);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host, family: net.isIP(host) }];
  else { try { addrs = await dns.lookup(host, { all: true }); } catch (e) { throw new Error('Host not found'); } }
  if (!addrs.length) throw new Error('Host not found');
  if (!process.env.NJ_ALLOW_PRIVATE && addrs.some(a => privateIP(a.address))) throw new Error('Private and local addresses are blocked by the relay');
  return { url, address: addrs[0].address, family: addrs[0].family };
}

const dn = o => (o ? Object.entries(o).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : v}`).join(',') : '');

function once(t, a) {
  return new Promise((resolve, reject) => {
    const mod = t.url.protocol === 'https:' ? https : http;
    let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };
    const fail = e => { if (!settled) { settled = true; reject(e); } };
    const headers = { 'user-agent': UA, accept: a.accept || '*/*', 'accept-encoding': 'identity' };
    for (const [k, v] of Object.entries(a.headers || {})) if (/^[a-z0-9-]{1,40}$/i.test(k) && !/^(host|cookie|authorization|proxy-)/i.test(k)) headers[k.toLowerCase()] = String(v).slice(0, 200);
    const req = mod.request(t.url, {
      method: a.method, headers, timeout: a.timeout, servername: net.isIP(t.url.hostname) ? undefined : t.url.hostname,
      // Pin the connection to the address we already checked (no DNS rebinding).
      lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: t.address, family: t.family }]) : cb(null, t.address, t.family))
    }, res => {
      let cert = null;
      try {
        const c = res.socket.getPeerCertificate && res.socket.getPeerCertificate(true);
        if (c && c.fingerprint256) {
          let len = 1, p = c; while (p.issuerCertificate && p.issuerCertificate !== p && len < 10) { len++; p = p.issuerCertificate; }
          cert = {
            sha256: c.fingerprint256.replace(/:/g, ''), subject: dn(c.subject), issuer: dn(c.issuer),
            notBefore: new Date(c.valid_from).toISOString().replace(/\.\d+Z$/, 'Z'), notAfter: new Date(c.valid_to).toISOString().replace(/\.\d+Z$/, 'Z'),
            sans: (c.subjectaltname || '').split(', ').filter(s => s.startsWith('DNS:')).map(s => s.slice(4)), chainLength: len
          };
        }
      } catch (e) { }
      const chunks = []; let size = 0, truncated = false;
      const finish = () => done({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks).subarray(0, a.maxBytes), cert, truncated });
      res.on('data', d => { size += d.length; if (size > a.maxBytes) { truncated = true; chunks.push(d); res.destroy(); } else chunks.push(d); });
      res.on('end', finish); res.on('close', finish); res.on('error', finish);
    });
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', e => fail(new Error(/CERT|SSL|TLS|self.signed|unable to verify/i.test((e.code || '') + e.message) ? 'TLS problem: ' + e.message
      : e.code === 'ENOTFOUND' ? 'Host not found' : e.code === 'ECONNREFUSED' ? 'Connection refused' : e.message)));
    req.end();
  });
}

async function relay(a) {
  a.method = String(a.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(a.method)) throw new Error('Only GET and HEAD are allowed');
  a.maxBytes = Math.min(Math.max(1, Number(a.maxBytes) || 400000), MAX_BYTES);
  a.timeout = Math.min(Math.max(1000, Number(a.timeout) || 15000), 25000);
  let url = String(a.url || ''); const chain = []; const t0 = Date.now();
  for (let hop = 0; hop < 10; hop++) {
    const t = await resolveSafe(url);
    const r = await once(t, a);
    const loc = r.headers.location;
    const redirect = r.status >= 300 && r.status < 400 && loc;
    const next = redirect ? new URL(loc, t.url).toString() : null;
    chain.push(next ? { url, status: r.status, location: next } : { url, status: r.status });
    if (redirect && a.follow) { url = next; continue; }
    const headers = {};
    for (const [k, v] of Object.entries(r.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
    return {
      status: r.status, url, headers, contentType: headers['content-type'] || '',
      body: a.method === 'HEAD' ? '' : a.binary ? r.buf.toString('base64') : r.buf.toString('utf8'),
      truncated: r.truncated, cert: r.cert, chain, ms: Date.now() - t0
    };
  }
  throw new Error('Too many redirects');
}

function allowOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null; // same-origin GETs and server-to-server
  const self = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const allowed = (process.env.NJ_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (origin === self || origin === `http://${req.headers.host}` || allowed.includes(origin) || allowed.includes('*')) return origin;
  return false;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = []; for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString('utf8'); return s ? JSON.parse(s) : {};
}

module.exports = async (req, res) => {
  const send = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(obj)); };
  const origin = allowOrigin(req);
  if (origin === false) return send(403, { error: 'This relay only serves its own Nightjar app' });
  if (origin) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin'); res.setHeader('access-control-allow-headers', 'content-type, x-nightjar-token'); res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS'); }
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const token = process.env.NJ_RELAY_TOKEN;
  if (token && req.headers['x-nightjar-token'] !== token) return send(401, { error: 'Relay token missing or wrong (set it in Nightjar settings)' });
  if (req.method === 'GET') return send(200, { nightjarRelay: true, version: VERSION, token: !!token });
  if (req.method !== 'POST') return send(405, { error: 'Use POST' });
  try { send(200, await relay(await readBody(req))); }
  catch (e) { send(200, { error: e.message || 'Relay failed' }); }
};
module.exports.relay = relay;
module.exports.privateIP = privateIP;
