// UI-ROADMAP stage 2: the top bar's Home · Live TV · TV Guide · Recordings mark the section in front, Live TV closes what
// covers the player without stopping it, the bell lists reminders and recordings from what the page already has (no
// extra requests), Simple view keeps only Home, Live TV and TV Guide, and the bar folds by its width (text size too).
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const errors = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 768 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
  page.on('pageerror', e => errors.push(String(e)));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);
const active = () => js(() => [...document.querySelectorAll('.topnav .nav-item.on')].map(b => b.dataset.nav));
const current = () => js(() => { const b = document.querySelector('.topnav [aria-current="page"]'); return b && b.dataset.nav; });

test('one section is marked; Live TV closes Home, the guide and Recordings and keeps playing', async () => {
  assert.deepEqual(await active(), ['live']);
  assert.equal(await current(), 'live');
  await page.click('.channel-item:has-text("Test pattern HLS")');
  await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.currentTime > 1; }, null, { timeout: 30000 });

  await page.click('#guide-btn');
  assert.deepEqual(await active(), ['guide']);
  assert.equal(await page.getAttribute('#guide-btn', 'aria-pressed'), 'true');
  await page.click('#live-btn');
  assert.equal(await js(() => document.getElementById('guide').classList.contains('open')), false);
  assert.deepEqual(await active(), ['live']);

  await page.click('#home-btn');
  assert.deepEqual(await active(), ['home']);
  await page.click('#recs-btn');
  assert.ok(await js(() => document.getElementById('modal-back').classList.contains('open') && !!document.getElementById('rec-list')), 'Recordings opened');
  assert.deepEqual(await active(), ['recs']);
  await page.keyboard.press('Escape');   // the dialog covers the bar; closing it shows Home again
  assert.deepEqual(await active(), ['home']);
  await page.click('#live-btn');
  assert.equal(await js(() => homeOpen() || document.getElementById('modal-back').classList.contains('open')), false);
  assert.deepEqual(await active(), ['live']);

  // playback carried on through all of it
  const t0 = await js(() => document.querySelector('video').currentTime);
  await page.waitForTimeout(800);
  assert.ok(await js(t => !document.querySelector('video').paused && document.querySelector('video').currentTime > t, t0), 'still playing');

  // the old solid blue TV Guide button is gone: the guide button looks like the others when not in front
  const look = await js(() => [getComputedStyle(document.getElementById('guide-btn')).backgroundColor, getComputedStyle(document.getElementById('recs-btn')).backgroundColor]);
  assert.equal(look[0], look[1]);
});

test('the bell: count, list from what the page has, no requests, Esc and outside click close it', async () => {
  await js(() => { const now = Date.now() / 1000; lsSet(K.reminders, [{ k: state.channels[0].url, s: now + 3600, e: now + 5400, t: 'Evening <News>', n: 'Test pattern HLS' }]); refreshReminderViews(); });
  assert.equal(await page.textContent('#bell-n'), '1');
  assert.equal(await page.isVisible('#bell-n'), true);
  const reqs = []; const onReq = r => reqs.push(r.url()); page.on('request', onReq);
  await page.click('#bell-btn');
  assert.equal(await page.getAttribute('#bell-btn', 'aria-expanded'), 'true');
  assert.ok((await page.textContent('#bell-pop')).includes('Evening <News>'), 'the title, as text');
  await page.waitForTimeout(300);
  page.off('request', onReq);
  assert.deepEqual(reqs, [], 'opening the bell asks the server for nothing');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#bell-pop'), false);
  await page.click('#bell-btn');
  await page.click('.channel-list', { position: { x: 10, y: 10 } });
  assert.equal(await page.isVisible('#bell-pop'), false);
  // All reminders from the bell opens the reminders list
  await page.click('#bell-btn');
  await page.click('#bell-pop .bell-foot button:has-text("All reminders")');
  assert.ok(await js(() => document.getElementById('modal-back').classList.contains('open') && !!document.getElementById('rem-list')));
  await js(() => { closeModal(); lsSet(K.reminders, []); refreshReminderViews(); });
  assert.equal(await page.isVisible('#bell-n'), false);
});

test('Simple view shows Home, Live TV and TV Guide only; the bar folds at the largest text', async () => {
  await js(() => { lsSet('crumbelton_simple', true); applySimple(); });
  const shown = await js(() => ['home-btn', 'live-btn', 'guide-btn', 'recs-btn', 'bell-btn'].filter(id => document.getElementById(id).offsetParent));
  assert.deepEqual(shown, ['home-btn', 'live-btn', 'guide-btn']);
  await js(() => { lsSet('crumbelton_simple', false); applySimple(); setTextSize('largest'); });
  await page.waitForTimeout(200);
  const fit = await js(() => {
    const bar = document.querySelector('.topbar'), r = bar.getBoundingClientRect();
    const items = [...bar.querySelectorAll('.nav-item, .bell-btn, .acct-btn')].filter(e => e.offsetParent);
    return { overflow: bar.scrollWidth > bar.clientWidth + 1, outside: items.filter(e => e.getBoundingClientRect().right > r.right + 1).map(e => e.id) };
  });
  assert.deepEqual(fit, { overflow: false, outside: [] });
  await js(() => setTextSize('auto'));
  assert.deepEqual(errors, []);
});
