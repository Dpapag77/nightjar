const { chromium } = require('/opt/npm-tools/node_modules/playwright');
(async () => { const px = process.env.HTTPS_PROXY; const b = await chromium.launch({ proxy: { server: px, bypass: 'localhost' } }); const c = await b.newContext({ ignoreHTTPSErrors: true }); const p = await c.newPage();
 await p.goto('http://localhost:8790/index.html'); await p.waitForSelector('#pin');
 console.log(await p.evaluate(async () => { try { const r = await http('https://unshorten.me/json/https://bit.ly/3x', { accept: 'application/json' }); return r.status + ' ' + r.body.slice(0, 150); } catch (e) { return 'ERR ' + e.message; } }));
 console.log(await p.evaluate(async () => { try { const r = await fetch('https://unshorten.me/json/https://bit.ly/3x'); return r.status + ' ' + (await r.text()).slice(0, 100); } catch (e) { return 'RAW ERR ' + e.message; } }));
 await b.close(); })();
