const { chromium } = require('/opt/npm-tools/node_modules/playwright');
(async () => { const b = await chromium.launch(); const c = await b.newContext(); const p = await c.newPage();
 p.on('console', m => console.log('console:', m.text()));
 await p.goto('http://localhost:8790/index.html'); await p.waitForTimeout(2500);
 console.log(await p.evaluate(async () => { try { const r = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; return 'ok ' + r.scope + ' active=' + !!r.active; } catch (e) { return 'ERR ' + e.message; } }));
 await b.close(); })();
