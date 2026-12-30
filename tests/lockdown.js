// Plain English + Home lockdown checks. Usage: node tests/lockdown.js (needs devserver on 8765 and web/dev-server on 8790)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const assert = require('assert');
const SHOTS = '/home/claude/shots/';
(async () => {
  const px = process.env.HTTPS_PROXY;
  const browser = await chromium.launch({ proxy: px ? { server: px, bypass: 'localhost,127.0.0.1' } : undefined });
  const errors = [];
  for (const [mode, url] of [['app', 'http://localhost:8765/assets/web/index.html'], ['web', 'http://localhost:8790/index.html']]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(mode + ' ' + e.message));
    const shot = n => page.screenshot({ path: `${SHOTS}${mode}-${n}.png`, fullPage: true });
    await page.goto(url); await page.waitForSelector('#pin'); await page.waitForTimeout(900); await shot('home');
    // guide: every Open button leads somewhere without errors
    await page.click('[data-quick="guide"]'); await page.waitForTimeout(900); await shot('guide');
    const acts = await page.$$eval('[data-guide]', b => b.map(x => x.dataset.guide)); assert.equal(acts.length, 10);
    for (const a of acts) { await page.evaluate(() => { closeScanner && scannerOpen() && closeScanner(); closeSheet(); openGuide(); }); await page.click(`[data-guide="${a}"]`); await page.waitForTimeout(250); }
    await page.waitForFunction(() => !S.pivot.run, null, { timeout: 120000 });
    // lockdown devices
    await page.evaluate(() => openLockdown('devices'));
    if (mode === 'app') { await page.click('#lkScan'); await page.waitForSelector('#lkScanOut .flag'); assert.equal(await page.locator('[data-dev]').count(), 5); assert.equal(await page.locator('[data-dev] .chip.ok').count(), 0); await page.click('#lkScan'); await page.waitForFunction(() => /Nothing new/.test(document.querySelector('#lkScanOut').textContent)); }
    else assert.equal(await page.locator('#lkScan').count(), 0);
    await page.click('#lkAdd'); await page.fill('#lkName', '<b>Baby cam</b>'); await page.selectOption('#lkType', 'camera'); await page.check('[data-ask="defpw"]'); await page.check('[data-ask="old"]'); await page.click('#lkSave');
    assert.equal((await page.textContent('[data-dev] .t')).includes('<b>Baby cam</b>') || mode === 'app', true);
    await page.waitForTimeout(400); await shot('devices');
    const n = await page.locator('[data-dev]').count(); await page.locator('[data-dev]').first().click(); await page.click('#lkDel'); assert.equal(await page.locator('[data-dev]').count(), n - 1);
    // steps persist, offline text
    await page.click('[data-lk="help"]'); await page.click('[data-list="hack"] summary'); await page.check('[data-step="hack0"]'); await page.waitForTimeout(300); await shot('help');
    assert.match(await page.textContent('[data-list="hack"] summary'), /1 of 10 done/);
    await page.click('[data-lk="contacts"]'); await page.fill('[data-contact="power"]', '(800) 555-0100'); assert.equal(await page.getAttribute('[data-call="power"]', 'href'), 'tel:8005550100'); await shot('contacts');
    await page.reload(); await page.waitForSelector('#pin'); await page.evaluate(() => openLockdown('help'));
    assert.ok(await page.evaluate(() => lkGet().done.hack0 && /Power company: \(800\) 555-0100/.test(lkText())));
    await page.evaluate(() => window.njBack()); await page.waitForSelector('#pin');
    // a real lookup with explanations, and the switch
    await page.fill('#pin', 'eff.org'); await page.click('#prun'); await page.waitForTimeout(1200); await shot('running');
    await page.waitForFunction(() => !S.pivot.run, null, { timeout: 200000 }); await page.waitForSelector('#sub'); await page.waitForTimeout(900); await shot('brief');
    console.log(mode, 'rows', await page.locator('.kv dt').count(), 'explained', await page.locator('.kv .plain').count(), 'unexplained:', await page.evaluate(() => { const c = store.get('cases', [])[0]; return c.findings.filter(f => !plainFinding(f.group, f.label, f.value) && !PLAIN_GROUPS[f.group]).map(f => f.group + '/' + f.label).join(', ') || 'none'; }), 'steps w/o text:', await page.evaluate(() => store.get('cases', [])[0].steps.filter(s => s.status !== 'head' && !plainStep(s.name)).map(s => s.name).join(', ') || 'none'));
    await page.locator('.plainSwitch').click(); assert.equal(await page.locator('.kv .plain').first().isVisible(), false); await page.locator('.plainSwitch').click(); assert.equal(await page.locator('.kv .plain').first().isVisible(), true);
    // offline + narrow
    if (mode === 'web') { await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(1500); await ctx.setOffline(true); await page.reload(); await page.waitForSelector('#pin'); await page.click('[data-quick="lockdown"]'); await page.waitForSelector('#lkBody'); console.log('offline lockdown ok'); await ctx.setOffline(false); }
    await page.setViewportSize({ width: 320, height: 640 });
    for (const s of ['devices', 'help', 'contacts']) { await page.evaluate(x => openLockdown(x), s); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), mode + ' overflow ' + s); }
    await page.evaluate(() => openGuide()); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), 'guide overflow');
    await ctx.close();
  }
  console.log('ERRORS:', errors.join('\n') || 'none'); await browser.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
