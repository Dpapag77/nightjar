// Web build tests in a real browser (direct mode = no relay unless RELAY=1).
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8790/index.html';
const SHOTS = '/home/claude/shots/web-';
(async () => {
  const which = process.argv.slice(2);
  const px = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({ proxy: px ? { server: px, bypass: 'localhost,127.0.0.1' } : undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true, permissions: ['camera', 'notifications'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|CORS|ERR_FAILED|net::/.test(m.text())) errors.push('console: ' + m.text()); });
  const shot = async (n, full = true) => { await page.screenshot({ path: SHOTS + n + '.png', fullPage: full }); };
  const waitIdle = async () => { await page.waitForFunction(() => !document.querySelector('.steps li.run') && !S.pivot.run, null, { timeout: 200000 }); await page.waitForSelector('#sub'); };
  await page.goto(BASE); await page.waitForSelector('#pin');
  const steps = () => page.evaluate(() => { const c = store.get('cases', [])[0]; return { risk: riskOf(c).score + ' ' + riskOf(c).verdict, steps: c.steps.filter(s => s.status !== 'head').map(s => s.name + ':' + s.status + (s.note ? ' (' + s.note + ')' : '')) }; });
  const target = async (v, n) => { await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); }); await page.fill('#pin', v); await page.click('#prun'); await page.waitForTimeout(500); await waitIdle(); await page.waitForTimeout(1200); await shot(n); console.log(v, JSON.stringify(await steps(), null, 1)); };
  const T = {
    async home() { await page.waitForTimeout(1500); await shot('home', false); console.log('isWeb', await page.evaluate(() => IS_WEB), 'sw', await page.evaluate(async () => { const r = await Promise.race([navigator.serviceWorker.ready, new Promise(x => setTimeout(() => x(null), 8000))]); return !!(r && r.active); })); },
    async domain() { await target('eff.org', 'domain'); },
    async ip() { await target('1.1.1.1', 'ip'); },
    async email() { await target('test@example.com', 'email'); },
    async phone() { await target('+1 876 555 0142', 'phone'); },
    async url() { await target('https://bit.ly/3x', 'url'); },
    async message() { await target('USPS: Your package is on hold. Update within 24 hours: https://usps-redeliver.top/track or call +1 876-555-0142', 'message'); },
    async hunt() {
      await page.evaluate(() => go('hunt')); await page.fill('#hin', 'eff.org'); await page.click('#hgo');
      await page.waitForFunction(() => !S.hunt.running, null, { timeout: 240000 }); await shot('hunt', false);
      console.log('hunt', await page.evaluate(() => JSON.stringify({ total: S.hunt.total, reg: S.hunt.results.filter(r => r && r.registered).length, err: S.hunt.results.filter(r => r && r.error).length })));
    },
    async sweep() {
      await page.evaluate(() => { S.sweep.mode = 'room'; go('sweep'); }); await page.waitForTimeout(400); await shot('room');
      await page.evaluate(() => { S.sweep.mode = 'phone'; go('sweep'); });
      await page.fill('#pwIn', 'password123'); await page.click('#pwGo'); await page.waitForSelector('#pwOut .flag', { timeout: 30000 });
      console.log('pw', (await page.textContent('#pwOut')).trim().slice(0, 60)); await shot('phone');
      await page.evaluate(() => { S.sweep.mode = 'wifi'; go('sweep'); }); await shot('wifi', false);
    },
    async watch() {
      await page.evaluate(() => { store.set('watches', []); go('watch'); }); await page.fill('#wIn', 'eff.org'); await page.click('#wAdd');
      await page.waitForFunction(() => store.get('watches', [])[0]?.last, null, { timeout: 120000 }); await page.waitForTimeout(300); await shot('watch');
      console.log('watch errors', await page.evaluate(() => JSON.stringify(store.get('watches', [])[0].errors)));
    },
    async settings() { await page.click('.gear'); await page.waitForTimeout(1500); await shot('settings', false); console.log('relay status:', await page.textContent('#relayStatus')); await page.evaluate(() => closeSheet()); },
    async qr() {
      await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); }); await page.click('#pqr'); await page.waitForSelector('#scanner');
      await page.setInputFiles('#qrFile', '/home/claude/nightjar/tests/qr-wifi.png'); await page.waitForSelector('#sheet:not(.hidden)');
      console.log('qr:', (await page.textContent('#sheet')).slice(0, 80)); await page.evaluate(() => closeSheet());
    },
    async card() {
      await page.evaluate(() => go('cases')); await page.click('[data-case]'); await page.click('#cCard'); await page.waitForSelector('.cardPreview');
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('[data-a="share"]')]);
      console.log('card share → download:', dl ? dl.suggestedFilename() : 'none (used Web Share)');
    },
    async offline() {
      await page.reload(); await page.waitForTimeout(1500);
      await ctx.setOffline(true); await page.reload(); await page.waitForSelector('#pin', { timeout: 10000 });
      await page.fill('#pin', '+44 7911 123456'); await page.click('#prun'); await page.waitForTimeout(500); await waitIdle();
      console.log('offline phone pivot:', JSON.stringify((await steps()).steps)); await ctx.setOffline(false);
    },
    async relayshots() { await page.evaluate(() => { S.pivot.sub = 'brief'; }); await shot('relay-brief'); },
    async small() { await page.setViewportSize({ width: 320, height: 640 }); await page.evaluate(() => { S.pivot.view = 'home'; go('pivot'); }); await page.waitForTimeout(900); await shot('small', false); }
  };
  for (const w of which) { console.log('== ' + w); try { await T[w](); } catch (e) { errors.push(w + ': ' + e.message.split('\n')[0]); } }
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
})();
