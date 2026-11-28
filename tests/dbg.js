const { chromium } = require('/opt/npm-tools/node_modules/playwright');
(async () => { const b = await chromium.launch(); const p = await b.newPage(); await p.goto('http://localhost:8765/assets/web/index.html'); await p.waitForSelector('#pin');
 const r = await p.evaluate(async () => { const w = { target: 'eff.org', checks: defaultChecks() }; const t = Date.now(); const s = await snapshotWatch(w); return { ms: Date.now() - t, errors: s.errors, subs: s.snap.subs && s.snap.subs.length, site: s.snap.site, dns: s.snap.dns }; });
 console.log(JSON.stringify(r)); await b.close(); })();
