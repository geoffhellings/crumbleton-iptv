// Start-up with data an older version saved: the migrations that run while the page loads (favourites, recent and
// last channel from full links or the old /stream?url= wrapper to keys; the old default category sort) finish without
// a page error. They reach code from several parts of the script at load, so this guards the order the player's
// script files load in (player/js, see REFACTOR.md): one script hoisted every function, separate files don't.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, PIN } = require('./setup');

let env, ctx, page;
test.before(async () => { env = await start(); });
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

test('older saved data is converted at start-up, with no page error', async () => {
  const old = id => `http://old.example/live/u/p/${id}.ts`;
  const wrapped = id => '/stream?url=' + encodeURIComponent(old(id));
  const seed = {
    crumbelton_favs: [wrapped(101), old(102)],
    crumbelton_recent: [wrapped(103)],
    crumbelton_last: { x: { url: wrapped(104) } },
    crumbelton_sort: 'count-desc',
  };
  // Saved before the page first runs (once: the seed would come back on every page otherwise)
  ctx = await env.browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(s => {
    // what the start-up code left, as soon as every script has run (a later re-run would hide a failure: keyOfUrl
    // swallows errors, and the key conversion runs again when the shared settings arrive)
    document.addEventListener('DOMContentLoaded', () => { window.__atLoad = { favs: localStorage.getItem('crumbelton_favs'), sort: localStorage.getItem('crumbelton_sort') }; });
    if (localStorage.getItem('test_seeded')) return;
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
    localStorage.setItem('test_seeded', '1');
  }, seed);
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${env.px.base}/player`);
  await page.waitForURL(/\/login$/);
  await page.fill('input[type=password]', PIN);
  await page.press('input[type=password]', 'Enter');
  await page.waitForURL(/\/player$/);
  await page.waitForFunction(() => typeof state === 'object' && document.readyState === 'complete');
  await page.waitForTimeout(500);
  assert.deepEqual(errors, [], 'no page error while loading');
  const atLoad = await page.evaluate(() => window.__atLoad);
  assert.deepEqual(JSON.parse(atLoad.favs), ['old.example/live/101', 'old.example/live/102'], 'converted while the page loaded');
  assert.equal(JSON.parse(atLoad.sort), 'smart');
  const after = await page.evaluate(() => Object.fromEntries(['crumbelton_favs', 'crumbelton_recent', 'crumbelton_last', 'crumbelton_sort', 'crumbelton_v7', 'crumbelton_sort_smart']
    .map(k => [k, JSON.parse(localStorage.getItem(k))])));
  assert.deepEqual(after.crumbelton_favs, ['old.example/live/101', 'old.example/live/102']);
  assert.deepEqual(after.crumbelton_recent, ['old.example/live/103']);
  assert.equal(after.crumbelton_last.x.url, 'old.example/live/104');
  assert.equal(after.crumbelton_sort, 'smart', 'the old default sort moves to smart');
  assert.equal(after.crumbelton_v7, 1);
  assert.equal(after.crumbelton_sort_smart, true);
  assert.deepEqual(env.problems, []);
});
