// The Plex tuner section in Settings: admins only; pick categories, save, see what Plex gets.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, PIN } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 900 } }, { saveAs: 'Home' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

test('an admin turns the tuner on with a category and sees what Plex gets', async () => {
  // the page syncs the saved login to the server a moment after connecting (waitForFunction can't wait on fetch)
  for (let i = 0; i < 50; i++) {
    const saved = await page.evaluate(async () => ((await (await fetch('/settings')).json()).crumbelton_profiles || { v: [] }).v.length);
    if (saved) break;
    await page.waitForTimeout(200);
  }
  await page.evaluate(() => openSettings('plex'));
  await page.waitForSelector('#set-plex:not([hidden]) #tn-cats');
  assert.equal(await page.isVisible('.set-nav .manage-only'), true);
  assert.match(await page.textContent('#set-plex-body'), /Plex gets 0 channels/);
  assert.match(await page.textContent('#set-plex-body'), /TUNER_PORT/, 'this proxy has no tuner port');
  await page.fill('#tn-filter', 'locals');
  assert.equal(await page.locator('#tn-cats .al-row:not([hidden])').count(), 1);
  await page.click('button:has-text("Tick shown")');
  assert.match(await page.textContent('#tn-n'), /^1 category$/);
  await page.check('#tn-on');
  await page.click('#set-plex-body button.primary');
  await page.waitForFunction(() => /Plex tuner on: 3 channels/.test(document.getElementById('toast').textContent));
  assert.match(await page.textContent('#set-plex-body'), /Plex gets 3 channels/);
  const saved = await page.evaluate(async () => (await fetch('/tuner/settings')).json());
  assert.equal(saved.enabled, true);
  assert.deepEqual(saved.categories, ['US Locals']);
  assert.deepEqual(env.problems, []);
});

test('a screen that can’t manage doesn’t see it', async () => {
  // another browser with the house PIN only: it connects to the saved login by itself
  const other = { ctx: await env.browser.newContext({ viewport: { width: 1280, height: 900 } }) };
  other.page = await other.ctx.newPage();
  other.page.on('pageerror', e => env.problems.push(`page error: ${e.message}`));
  await other.page.goto(`${env.px.base}/player`);
  await other.page.fill('input[type=password]', PIN);
  await other.page.press('input[type=password]', 'Enter');
  await other.page.waitForSelector('.channel-item .channel-name:has-text("KMGH ABC")', { timeout: 15000 });
  assert.equal(await other.page.evaluate(() => me.manage), false);
  await other.page.evaluate(() => openSettings('screen'));
  await other.page.waitForSelector('#set-screen');
  assert.equal(await other.page.evaluate(async () => (await fetch('/tuner/settings')).status), 403);
  assert.equal(await other.page.isHidden('#set-plex'), true);
  assert.equal(await other.page.isHidden('.set-nav .manage-only'), true);
  await other.ctx.close();
  assert.deepEqual(env.problems, []);
});
