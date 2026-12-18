// Browser smoke test for player.html: a real browser (Edge on Windows, Chrome elsewhere, via
// playwright-core: no browser download) against a proxy with a temp DATA_DIR and the fake provider.
// Never touches the real account, the running proxy or data/. Run: npm run test:browser
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, ADMIN_PIN } = require('./setup');

let env;
test.before(async () => { env = await start(); });
test.after(async () => { if (env) await env.stop(); });
const openPlayer = (...a) => env.openPlayer(...a);

test('desktop: sign in, channels, guide reminder, admin Who\'s watching and Stop', async () => {
  const { ctx, page } = await openPlayer({ viewport: { width: 1280, height: 800 } });
  assert.equal(await page.locator('.channel-item').count(), 3);

  // Guide: a later show asks Record or Remind me; both are marked on the show and counted in the menu
  const toast = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent), re.source);
  await page.click('.guide-btn');
  const later = page.locator('#g-scroll .g-prog', { hasText: 'Later Show' }).first();
  await later.waitFor({ timeout: 15000 });   // the full guide loads through /epg
  await later.click();
  assert.equal(await page.textContent('#modal h3'), 'Later Show');
  assert.match(await page.textContent('#modal p'), / · KMGH ABC$/);
  await page.click('#modal button:has-text("Remind me")');
  await toast(/^Reminder set/);
  assert.equal(await page.locator('#g-scroll .g-prog.remind').count(), 1);
  await later.click();
  await page.click('#modal button:has-text("Record")');
  await toast(/^Will record Later Show · .* on KMGH ABC$/);
  await page.waitForSelector('#g-scroll .g-prog.rec .g-recdot');
  const job = await page.evaluate(async () => (await (await fetch('/recordings')).json()).list[0]);
  assert.equal(job.status, 'scheduled');
  assert.equal(job.title, 'Later Show');
  assert.equal(job.start, job.showStart - 60000, 'starts a minute early');
  await later.click();
  assert.ok(await page.isVisible('#modal button:has-text("Cancel recording")'));
  assert.ok(await page.isVisible('#modal button:has-text("Cancel reminder")'));
  await page.keyboard.press('Escape');   // closes the question, not the guide
  assert.ok(await page.evaluate(() => document.getElementById('guide').classList.contains('open')));
  await page.keyboard.press('Escape');
  await page.click('#acct-btn');
  assert.equal(await page.locator('#acct-remind-val').textContent(), '1');
  assert.equal(await page.locator('#acct-rec-val').textContent(), '1');
  await page.click('#acct-menu button:has-text("Recordings")');
  await page.click('#rec-list .rec-row.scheduled button:has-text("Cancel")');
  await toast(/^Recording cancelled: Later Show/);
  await page.keyboard.press('Escape');

  // Play a channel: the proxy holds a stream for it
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');

  // Admin: unlock from the account menu, then Who's watching lists this screen
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Settings")');
  await page.click('#set-nav button[data-sec="admin"]');   // one section at a time (UI-ROADMAP stage 8)
  await page.click('#admin-btn');
  await page.fill('#admin-pin', 'wrong-pin-0');
  await page.click('#modal button.primary');
  await page.waitForFunction(() => document.getElementById('admin-err').textContent.includes('Wrong'));
  await page.fill('#admin-pin', ADMIN_PIN);
  await page.click('#modal button.primary');
  await page.click('#watching-btn');
  const row = page.locator('#watch-list .rem-row', { hasText: 'KMGH ABC' });
  await row.waitFor({ timeout: 10000 });
  assert.equal(await row.locator('.watch-you').count(), 1);

  // Stop needs two clicks; then this screen shows it was stopped and does not reconnect
  await row.locator('button').click();
  assert.equal(await row.locator('button').textContent(), 'Sure?');
  await row.locator('button').click();
  await page.waitForFunction(() => document.getElementById('status-text-sm').textContent === 'Stopped by an admin', null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => state.current), null);
  await ctx.close();
});

test('phone: layout fits the screen, the menu opens, Lock this browser signs out', async () => {
  const { ctx, page } = await openPlayer({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `page is ${overflow}px wider than the screen`);
  assert.ok(await page.locator('.channel-item').first().isVisible());
  await page.click('#acct-btn');
  assert.ok(await page.locator('#acct-menu').isVisible());
  // Lock this browser: signs it out of the proxy, back to the PIN page
  await page.click('#lock-btn');
  await page.waitForURL(/\/login$/);
  assert.equal((await page.request.get(`${env.px.base}/settings`)).status(), 401);
  await ctx.close();
});

test('fonts: Syne, DM Sans and DM Mono load from the proxy, in the weights the page uses', async () => {
  const { ctx, page } = await openPlayer({ viewport: { width: 1280, height: 800 } });
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    // ask for each face the page uses, then list what is loaded
    await Promise.all(['400 16px Syne', '800 16px Syne', '400 16px "DM Sans"', '700 16px "DM Sans"', '400 16px "DM Mono"'].map(f => document.fonts.load(f, 'Aé')));
    return [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family.replace(/"/g, '')} ${f.weight}`).sort();
  });
  for (const face of ['Syne 400 800', 'DM Sans 100 1000', 'DM Mono 400']) assert.ok(loaded.includes(face), `${face} loaded (got: ${loaded.join(', ')})`);
  // text is DM Sans, the heading really renders in Syne, not a fallback
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.channel-name')).fontFamily), /^"DM Sans"/);
  assert.equal(await page.evaluate(() => document.fonts.check('800 16px Syne', 'CRUMBELTON')), true);
  const urls = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name).filter(u => /woff2|fonts/.test(u)));
  assert.ok(urls.length > 0 && urls.every(u => u.startsWith(env.px.base + '/vendor/fonts/')), urls.join(' '));
  await ctx.close();
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
