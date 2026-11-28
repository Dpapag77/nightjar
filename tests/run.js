const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8765/assets/web/index.html';
const SHOTS = '/home/claude/shots/';
(async () => {
  const which = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const shot = async (n, full = true) => { await page.screenshot({ path: SHOTS + n + '.png', fullPage: full }); console.log('shot', n); };
  const waitIdle = async (sel, ms = 150000) => page.waitForFunction(s => !document.querySelector(s), sel, { timeout: ms });
  await page.goto(BASE); await page.waitForSelector('#pin');
  const T = {
    async home() { await shot('01-home', false); },
    async domain() {
      await page.fill('#pin', process.env.DOMAIN || 'eff.org'); await page.click('#prun');
      await page.waitForTimeout(1500); await shot('02-running', false);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub');
      await shot('03-brief');
      await page.click('[data-sub="graph"]'); await page.waitForTimeout(500); await shot('04-graph', false);
      // tap root node
      const n = await page.$('.node.root'); if (n) { const b = await n.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2 - 6); await page.waitForTimeout(300); await shot('05-node-sheet', false); await page.evaluate(() => closeSheet()); }
      await page.click('[data-sub="evidence"]'); await shot('06-evidence');
      const st = await page.evaluate(() => { const c = store.get('cases', [])[0]; return { steps: c.steps.map(s => s.name + ':' + s.status + (s.note ? ' (' + s.note + ')' : '')), flags: c.flags.map(f => f.level + ' ' + f.text), ev: c.evidence.length, nodes: c.graph.nodes.length }; });
      console.log(JSON.stringify(st, null, 1));
    },
    async target(v, name) {
      await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); });
      await page.fill('#pin', v); await page.click('#prun'); await page.waitForTimeout(800);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub'); await shot(name);
      const st = await page.evaluate(() => { const c = store.get('cases', [])[0]; return { steps: c.steps.map(s => s.name + ':' + s.status + (s.note ? ' (' + s.note + ')' : '')), flags: c.flags.map(f => f.level + ' ' + f.text) }; });
      console.log(JSON.stringify(st, null, 1));
    },
    async ip() { await T.target('1.1.1.1', '07-ip'); },
    async email() { await T.target('someone@mailinator.com', '08-email'); },
    async url() { await T.target('http://bit.ly/3x', '09-url'); },
    async hunt() {
      await page.evaluate(() => go('hunt'));
      await page.fill('#hin', 'eff.org'); await page.click('#hgo');
      await page.waitForTimeout(3000); await shot('10-hunt-running', false);
      await page.waitForFunction(() => !S.hunt.running, null, { timeout: 240000 });
      await shot('11-hunt-done');
      console.log(await page.evaluate(() => JSON.stringify({ total: S.hunt.total, reg: S.hunt.results.filter(r => r && r.registered).length, mail: S.hunt.results.filter(r => r && r.mail).length, err: S.hunt.results.filter(r => r && r.error).length, unknown: S.hunt.results.filter(r => r && r.registered === null).length })));
    },
    async watch() {
      await page.evaluate(() => { store.set('watches', []); store.set('alerts', []); go('watch'); });
      await page.fill('#wIn', 'eff.org'); await page.click('#wAdd');
      await page.waitForFunction(() => store.get('watches', [])[0]?.last, null, { timeout: 120000 });
      // simulate history: pretend an old baseline with different IP, fewer subdomains, site that was down
      await page.evaluate(() => { const ws = store.get('watches', []); const b = ws[0].base; b.dns.A = ['10.9.9.9']; b.subs = (b.subs || []).slice(5); b.site = { up: false, error: 'Timed out' }; store.set('watches', ws); renderWatch(); });
      await page.click('[data-chk]');
      await page.waitForFunction(() => store.get('alerts', []).length > 0, null, { timeout: 120000 });
      await page.waitForTimeout(500);
      await page.click('label.switch'); await page.waitForTimeout(300);
      await shot('12-watch');
      console.log(await page.evaluate(() => JSON.stringify({ alerts: store.get('alerts', []).map(a => a.text), calls: window.__calls.filter(c => c[0] === 'schedule') })));
    },
    async bg() {
      const p2 = await ctx.newPage(); p2.on('pageerror', e => errors.push('bg pageerror: ' + e.message));
      await p2.goto(BASE + '?bg=1');
      await p2.waitForFunction(() => window.__calls.some(c => c[0] === 'bgDone'), null, { timeout: 150000 });
      console.log('bgDone:', await p2.evaluate(() => JSON.stringify(window.__calls.find(c => c[0] === 'bgDone')[1]).slice(0, 300)));
      await p2.close();
    },
    async room() {
      await page.evaluate(() => { S.sweep.mode = 'room'; go('sweep'); });
      await page.click('#rWifi'); await page.waitForSelector('#oWifi .flag');
      await page.click('#rLan'); await page.waitForSelector('#oLan .flag', { timeout: 20000 });
      await page.click('#rBle'); await page.waitForSelector('#oBle .flag', { timeout: 20000 });
      await page.click('#rMag'); await page.waitForTimeout(3600);
      await page.click('#rCam'); await page.waitForTimeout(2500);
      await shot('13-room');
      await page.evaluate(() => document.querySelector('#oCam').scrollIntoView()); await shot('14-room-cam', false);
    },
    async phone() {
      await page.evaluate(() => { S.sweep.mode = 'phone'; go('sweep'); });
      await page.click('#aRun'); await page.waitForFunction(() => S.sweep.audit && !S.sweep.auditing, null, { timeout: 60000 });
      await shot('15-phone');
      console.log(await page.evaluate(() => JSON.stringify(S.sweep.audit.ioc)));
    },
    async cases() {
      await page.evaluate(() => go('cases')); await shot('16-cases', false);
      await page.click('[data-case]'); await page.click('#cPdf'); await page.waitForTimeout(300);
      const html = await page.evaluate(() => window.__lastReport);
      require('fs').writeFileSync('/home/claude/shots/report.html', html);
      const p3 = await ctx.newPage(); await p3.setContent(html); await p3.screenshot({ path: SHOTS + '17-report.png', fullPage: true }); await p3.close();
    },
    async small() {
      await page.setViewportSize({ width: 320, height: 600 });
      for (const t of ['pivot', 'hunt', 'watch', 'cases']) { await page.evaluate(t => { S.pivot.view = 'home'; go(t); }, t); await shot('18-small-' + t, false); }
      await page.evaluate(() => { S.sweep.mode = 'phone'; go('sweep'); }); await shot('18-small-phone');
    },
    async empty() {
      await page.evaluate(() => { localStorage.clear(); S.hunt.results = null; S.sweep.audit = null; go('pivot'); }); await shot('19-empty-pivot', false);
      await page.evaluate(() => go('watch')); await shot('19-empty-watch', false);
      await page.evaluate(() => go('cases')); await shot('19-empty-cases', false);
      // bad input + error states
      await page.evaluate(() => go('pivot')); await page.fill('#pin', 'not a thing'); await page.click('#prun'); await page.waitForTimeout(300); await shot('20-bad-input', false);
      await page.fill('#pin', 'this-domain-does-not-exist-zz91.com'); await page.click('#prun'); await page.waitForTimeout(500);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub'); await shot('21-nxdomain', false);
      await page.evaluate(() => { window.__wifiErr = 'location_off'; S.sweep.mode = 'room'; S.sweep.wifi = null; go('sweep'); }); await page.click('#rWifi'); await page.waitForTimeout(900); await shot('22-wifi-error', false);
    },
    async qr() {
      await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); });
      await page.click('#pqr'); await page.waitForSelector('#scanner'); await page.waitForTimeout(1500); await shot('30-scanner', false);
      await page.setInputFiles('#qrFile', __dirname + '/qr-wifi.png'); await page.waitForSelector('#sheet:not(.hidden)'); await page.waitForTimeout(400); await shot('31-qr-wifi', false);
      await page.evaluate(() => closeSheet());
      await page.click('#pqr'); await page.waitForSelector('#scanner');
      await page.setInputFiles('#qrFile', __dirname + '/qr-url.png'); await page.waitForSelector('#sheet:not(.hidden)');
      console.log('qr sheet:', (await page.textContent('#sheet')).slice(0, 120));
      await page.click('[data-a="pivot"]'); await page.waitForTimeout(1500); await shot('32-live-graph', false);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub'); await page.waitForTimeout(1300); await shot('33-verdict', false);
    },
    async email2() { await T.target('test@example.com', '34-email-breach'); await page.waitForTimeout(1200); await shot('34-email-breach'); },
    async tail() {
      await page.evaluate(() => { localStorage.removeItem('nj.trk'); S.sweep.mode = 'room'; go('sweep'); });
      // simulate an earlier sighting 20 minutes ago from another place
      await page.evaluate(() => { const db = {}; db['5E:11:22:33:44:55'] = { label: 'Apple Find My tag', first: Date.now() - 20 * 60000, last: Date.now() - 20 * 60000, scans: [Date.now() - 20 * 60000], places: [{ lat: 38.80, lon: -121.29, t: Date.now() - 20 * 60000 }] }; store.set('trk', db); });
      await page.click('#rTail'); await page.waitForFunction(() => S.sweep.tail && S.sweep.tail.n >= 1 && S.sweep.ble && !S.sweep.bleLeft, null, { timeout: 30000 });
      await page.waitForTimeout(400);
      await page.evaluate(() => document.querySelector('.tailbox').scrollIntoView()); await shot('35-tail', false);
      console.log('tail:', await page.evaluate(() => JSON.stringify({ hist: trackerHistory().map(t => [t.label, t.state, t.moved]), buzz: window.__buzz, notify: window.__calls.filter(c => c[0] === 'notify').length })));
      await page.click('#rTail');
    },
    async pw() {
      await page.evaluate(() => { S.sweep.mode = 'phone'; go('sweep'); });
      await page.fill('#pwIn', 'password123'); await page.click('#pwGo'); await page.waitForSelector('#pwOut .flag', { timeout: 30000 });
      const a = await page.textContent('#pwOut');
      await page.fill('#pwIn', 'Nj-' + Math.random().toString(36).slice(2) + '-zQ!8x'); await page.click('#pwGo'); await page.waitForFunction(() => /CLEAR/.test(document.querySelector('#pwOut').textContent), null, { timeout: 30000 });
      console.log('pw:', a.trim().slice(0, 80), '|', (await page.textContent('#pwOut')).trim().slice(0, 40));
      await page.evaluate(() => document.querySelector('#pwf').scrollIntoView()); await shot('36-pw', false);
    },
    async home2() { await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); }); await page.waitForTimeout(1600); await shot('37-home', false); },
    async watchmail() {
      await page.evaluate(() => { store.set('watches', []); store.set('alerts', []); go('watch'); });
      await page.fill('#wIn', 'test@example.com'); await page.click('#wAdd');
      await page.waitForFunction(() => store.get('watches', [])[0]?.last, null, { timeout: 60000 });
      await page.evaluate(() => { const ws = store.get('watches', []); ws[0].base.breaches = ws[0].base.breaches.slice(3); store.set('watches', ws); renderWatch(); });
      await page.click('[data-chk]'); await page.waitForFunction(() => store.get('alerts', []).length > 0, null, { timeout: 60000 });
      console.log('mail alerts:', await page.evaluate(() => store.get('alerts', []).map(a => a.text).join(' | ')));
    },
    async message() {
      await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); });
      await page.click('[data-quick="msg"]'); await page.waitForSelector('#msgIn');
      await page.fill('#msgIn', "USPS: Your package is on hold due to an incomplete address. Update within 24 hours to avoid return: https://bit.ly/3x \nReply Y and reopen this message to activate the link. Questions? Call +1 876-555-0142 or pay the $1.99 redelivery fee with a gift card.");
      await page.waitForTimeout(300); await shot('40-msg-sheet', false);
      await page.click('#msgGo'); await page.waitForTimeout(1500);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub'); await page.waitForTimeout(1300); await shot('41-msg-brief');
      console.log(await page.evaluate(() => { const c = store.get('cases', [])[0]; return JSON.stringify({ risk: riskOf(c), steps: c.steps.map(s => s.name + ':' + s.status + (s.note ? ' (' + s.note + ')' : '')), flags: c.flags.map(f => f.level + ' ' + f.text) }, null, 1); }));
      await page.click('#cCard'); await page.waitForSelector('.cardPreview'); await page.waitForTimeout(400); await shot('42-card-sheet', false);
      const src = await page.getAttribute('.cardPreview', 'src'); require('fs').writeFileSync(SHOTS + '43-card.png', Buffer.from(src.split(',')[1], 'base64'));
      await page.click('[data-a="share"]'); await page.waitForTimeout(300);
      console.log('share:', await page.evaluate(() => JSON.stringify(window.__calls.filter(c => c[0] === 'shareImage')).slice(0, 200)));
    },
    async phone2() { await T.target('+1 876 555 0142', '44-phone'); await page.waitForTimeout(1200); await shot('44-phone', false); await T.target('(415) 555-2671', '45-phone2'); },
    async wifi() {
      await page.evaluate(() => { window.__nxHijack = true; S.sweep.mode = 'wifi'; go('sweep'); }); await shot('46-wifi-mode', false);
      await page.click('#wRun'); await page.waitForTimeout(1000);
      await waitIdle('.steps li.run'); await page.waitForSelector('#sub'); await page.waitForTimeout(1300); await shot('47-wifi-brief');
      console.log(await page.evaluate(() => { const c = store.get('cases', [])[0]; return JSON.stringify({ risk: riskOf(c), steps: c.steps.map(s => s.name + ':' + s.status + (s.note ? ' (' + s.note + ')' : '')), checks: c.checks.map(k => k.level + ' ' + k.title) }, null, 1); }));
      await page.evaluate(() => { window.__nxHijack = false; });
    },
    async widget() { await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); }); await page.waitForTimeout(300); console.log('widget:', await page.evaluate(() => JSON.stringify(window.__widget))); await shot('48-home', false); },
  };
  for (const w of which) { console.log('== ' + w); await T[w](); }
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
})();
