// TV service in the account menu (2026-12-18, owner asked): with two or more saved logins, the menu lists them with the one
// in use ticked, and one click switches this screen to another. One login: the group isn't shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 720 } }, { saveAs: 'Home' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);
const items = () => js(() => [...document.querySelectorAll('#acct-tv .acct-login')].map(b => ({
  name: b.querySelector('.acct-login-name').textContent, on: b.getAttribute('aria-checked') === 'true', val: b.querySelector('.acct-val').textContent })));

test('one saved login: no TV service group', async () => {
  await page.click('#acct-btn');
  assert.equal(await page.isVisible('#acct-tv'), false);
  await page.keyboard.press('Escape');
  await js(() => closeAcctMenu());
});

test('two saved logins: listed, the one in use ticked; a click switches this screen', async () => {
  await js(base => addProfile({ mode: 'm3u', name: 'Sports <b>IPTV</b>', url: base + '/browser-hls.m3u', maxStreams: 1 }), env.prov.base);
  await page.click('#acct-btn');
  assert.equal(await page.isVisible('#acct-tv'), true);
  let list = await items();
  assert.deepEqual(list.map(i => [i.name, i.on]).sort(), [['Home', true], ['Sports <b>IPTV</b>', false]], 'names shown as text');
  assert.equal(list.find(i => !i.on).val, '1 stream');
  await page.click('#acct-tv .acct-login:not(.cur)');
  assert.equal(await page.isVisible('#acct-menu'), false, 'the menu closes');
  await page.waitForSelector('.channel-item .channel-name:has-text("Test pattern HLS")', { timeout: 15000 });
  await page.click('#acct-btn');
  list = await items();
  assert.equal(list.find(i => i.on).name, 'Sports <b>IPTV</b>');
  // the keyboard reaches them
  await page.focus('#acct-tv .acct-login.cur');
  await page.keyboard.press('ArrowDown');   // the newer login is listed first: Home is next
  assert.equal(await js(() => document.activeElement.querySelector('.acct-login-name')?.textContent), 'Home');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.channel-item .channel-name:has-text("KMGH ABC")', { timeout: 15000 });
  assert.deepEqual(env.problems, []);
});
