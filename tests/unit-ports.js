// Unit test for the Port Peek lookup (Shodan InternetDB). No network: http() is stubbed with fixtures.
// Run: node tests/unit-ports.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const WEB = path.join(__dirname, '../app/src/main/assets/web');
// A tiny fake phone: the app's http() goes through NativeHost.call, so tests answer it from fixtures.
let onHttp = async () => { throw new Error('no fixture'); };
const mem = new Map();
const ctx = { console, setTimeout, clearTimeout, URL, URLSearchParams, TextEncoder, TextDecoder, location: { search: '' },
  localStorage: { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) },
  document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] } };
ctx.window = ctx;
ctx.NativeHost = { call(m, args, id) {
  Promise.resolve().then(() => { if (m !== 'http') throw new Error('unexpected native call ' + m); return onHttp(JSON.parse(args)); })
    .then(d => ctx.__nj_cb(id, JSON.stringify({ ok: true, data: d })), e => ctx.__nj_cb(id, JSON.stringify({ ok: false, error: e.message })));
} };
vm.createContext(ctx);
// core.js + engine.js are plain browser scripts; expose their top-level names for the test.
const src = ['core.js', 'engine.js'].map(f => fs.readFileSync(path.join(WEB, f), 'utf8')).join('\n;\n') +
  '\n;globalThis.__t = { portSummary, openPorts, reportPorts, Run, parseTarget };';
vm.runInContext(src, ctx, { filename: 'core+engine.js' });
const T = ctx.__t;

// Fixture 1: the sample answer from Shodan's InternetDB announcement (a CDN address).
const CDN = { cpes: ['cpe:/a:varnish-cache:varnish'], hostnames: [], ip: '151.101.41.140', ports: [80, 443], tags: ['cdn'], vulns: [] };
// Fixture 2: an exposed box, made up for the test.
const BAD = { cpes: ['cpe:/a:redis:redis:4.0.9'], hostnames: ['db.example.net'], ip: '203.0.113.7', ports: [6379, 22, 3389, 22], tags: ['eol-product'],
  vulns: ['CVE-2021-32675', 'CVE-2021-32626', 'CVE-2022-0543', 'CVE-2021-41099'] };

let passed = 0; const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log('ok  ', name); }, e => { console.error('FAIL', name, '\n', e); process.exitCode = 1; });

(async () => {
  await ok('summary of a quiet CDN address raises no flags', () => {
    const s = T.portSummary(CDN);
    assert.deepStrictEqual([...s.ports], [80, 443]);
    assert.deepStrictEqual([...s.list], ['80 HTTP', '443 HTTPS']);
    assert.strictEqual(s.flags.length, 0);
  });
  await ok('summary of an exposed box flags risky ports, CVEs and tags', () => {
    const s = T.portSummary(BAD);
    assert.deepStrictEqual([...s.ports], [22, 3389, 6379]); // sorted, de-duplicated
    const levels = [...s.flags.map(f => f[0]).sort()];
    assert.deepStrictEqual(levels, ['high', 'med', 'med', 'med']); // Redis high; RDP, 4 CVEs, eol-product med
    assert.ok(s.flags.some(f => /6379/.test(f[1]) && /Redis/.test(f[1])));
  });
  await ok('empty or odd answers do not throw', () => {
    assert.strictEqual(T.portSummary(null).ports.length, 0);
    assert.strictEqual(T.portSummary({ ports: ['x', 80.5] }).ports.length, 0);
  });

  // End to end through a Run, with http() answering from fixtures.
  const calls = [];
  const answers = { '203.0.113.7': { status: 200, body: JSON.stringify(BAD) }, '198.51.100.9': { status: 404, body: '{"detail":"No information available"}' } };
  onHttp = async a => {
    calls.push(a.url);
    const ip = a.url.split('/').pop(); const r = answers[ip];
    if (!r) throw new Error('unexpected fetch ' + a.url);
    return { ...r, url: a.url, ms: 5 };
  };
  const newRun = ip => new T.Run({ kind: 'ip', value: ip });

  await ok('openPorts asks InternetDB with no key and records evidence', async () => {
    const run = newRun('203.0.113.7'); const node = run.g.add('ip', '203.0.113.7');
    const s = await T.openPorts(run, '203.0.113.7', node);
    assert.strictEqual(calls.pop(), 'https://internetdb.shodan.io/203.0.113.7');
    assert.strictEqual(run.c.evidence[0].tool, 'Open ports (InternetDB)');
    assert.ok(run.c.evidence[0].sha256);
    assert.strictEqual(T.reportPorts(run, '203.0.113.7', s), '3 open ports');
    assert.ok(run.c.findings.some(f => f.group === 'Open ports' && /6379 Redis/.test(f.value)));
    assert.ok(run.g.nodes.has('sub:db.example.net'), 'Shodan hostname added to the graph');
    assert.strictEqual(run.c.flags.length, 4);
  });
  await ok('a 404 from InternetDB reads as "no record", not an error', async () => {
    const run = newRun('198.51.100.9');
    const s = await T.openPorts(run, '198.51.100.9', run.g.add('ip', '198.51.100.9'));
    assert.strictEqual(T.reportPorts(run, '198.51.100.9', s), 'No record');
  });
  await ok('private and IPv6 addresses are skipped without a lookup', async () => {
    const before = calls.length; const run = newRun('192.168.1.1');
    assert.match((await T.openPorts(run, '192.168.1.1', 'ip:x')).note, /Private/);
    assert.match((await T.openPorts(run, '2606:4700::1111', 'ip:y')).note, /IPv4/);
    assert.strictEqual(calls.length, before);
  });
  console.log(`\n${passed} passed`);
})();
