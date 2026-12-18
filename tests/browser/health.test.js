// Channel health (player/js/15-channel-health.js + health.js): a sitting is noted after normal viewing only (no link
// sent: these test links aren't host + stream id, so they go as a hash); a copy that fails is noted as failed; the
// statistics overlay, the copies dialog and Settings → Channel health show it; Pick copies by re-orders copies; reset.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const sent = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
  page.on('request', r => { if (r.url().endsWith('/channel-health') && r.method() === 'POST') sent.push(r.postData()); });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const health = () => js(async () => (await (await fetch('/channel-health')).json()).channels);
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await page.waitForTimeout(250); }
}
const plays = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime > 1 && v.videoWidth === 160; }, null, { timeout: 30000 });

test('nothing is noted at load; a channel flicked past before its picture is not noted', async () => {
  await page.waitForTimeout(1500);
  assert.deepEqual(await health(), {});
  await js(() => { playChannel(state.channels.find(c => c.name === 'Test pattern TS').idx); stopStream(); });
  await page.waitForTimeout(800);
  assert.equal(sent.length, 0);
});

test('a sitting watched and stopped is noted, by a hash of the link (never the link); the overlay shows it', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await plays();
  await js(() => stopStream());
  const h = await until(async () => { const all = await health(); return Object.keys(all).length && all; });
  const [key] = Object.keys(h);
  assert.match(key, /^h:[0-9a-f]{32}$/);
  assert.equal(h[key].sittings, 1);
  assert.equal(h[key].score, 100);
  assert.equal(h[key].fails, 0);
  assert.ok(h[key].startMs > 0);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /http|vid\/|127\.0\.0\.1|localhost/, 'no link in the report');
  const body = JSON.parse(sent[0]);
  assert.equal(body.failed, false);
  assert.ok(body.watchedSecs >= 1);
  // played again: the statistics overlay shows its health
  await page.click('.channel-item:has-text("Test pattern TS")');
  await plays();
  await js(() => toggleStatsOverlay(true));
  await page.waitForFunction(() => /Good 100\/100 · 1 sitting/.test(document.getElementById('so-body').textContent), null, { timeout: 5000 });
  await js(() => { toggleStatsOverlay(false); stopStream(); });
  await until(async () => (await health())[key].sittings === 2);
});

test('a copy that fails is noted as failed; Pick copies by puts the reliable copy first; the copies dialog and Settings show it', async () => {
  // a better-looking copy that is off (404): tried first, fails, the player switches to the working copy
  await js(() => {
    window._raw = state.channels.flatMap(c => c.copies || [c]);
    const ts = window._raw.find(c => c.name === 'Test pattern TS');
    const off = Object.assign({}, ts, { name: 'Test pattern TS HD', url: ts.url.replace(/live\.ts$/, 'missing.ts'), num: '90', _key: undefined });
    setChannels(window._raw.concat(off)); buildCategories(); renderCategories(); applyFilter();
  });
  assert.equal(await js(() => state.channels.find(c => c.copies).copies[0].name), 'Test pattern TS HD', 'best picture first');
  await page.click('.channel-item:has-text("Test pattern TS")');
  await page.waitForFunction(() => state.current && /live\.ts$/.test(state.current.url), null, { timeout: 20000 });
  await plays();
  const failed = await until(async () => Object.entries(await health()).find(([, x]) => x.fails === 1));
  assert.equal(failed[1].score, 0);
  // the copies dialog marks the failed copy
  await js(() => openCopies());
  const tags = await js(() => [...document.querySelectorAll('#modal .copy-opt')].map(b => [b.querySelector('.copy-n').textContent, (b.querySelector('.copy-h') || {}).textContent || '']));
  assert.deepEqual(tags, [['Test pattern TS HD', 'Unreliable'], ['Test pattern TS', 'Good']]);
  await js(() => { closeModal(); stopStream(); });
  // Settings → Channel health: Most reliable puts the working copy first; Best picture puts HD back
  await js(() => openSettings('health'));
  await page.waitForSelector('#set-health-body .hl-row');
  const rows = await page.locator('#set-health-body .hl-row .hl-name').allTextContents();
  assert.equal(rows.length, 2);
  assert.match(rows[0], /Test pattern TS.*HD copy/, 'worst first');
  await page.click('#set-health-body [data-by="reliable"]');
  assert.equal(await page.getAttribute('#set-health-body [data-by="reliable"]', 'aria-pressed'), 'true');
  assert.deepEqual(await js(() => { const r = state.channels.find(c => c.copies); return [r.copies[0].name, r.name]; }), ['Test pattern TS', 'Test pattern TS']);
  await page.click('#set-health-body [data-by="balanced"]');
  assert.equal(await js(() => state.channels.find(c => c.copies).copies[0].name), 'Test pattern TS', 'a failing copy loses its picture advantage');
  await page.click('#set-health-body [data-by="picture"]');
  assert.equal(await js(() => state.channels.find(c => c.copies).copies[0].name), 'Test pattern TS HD');
  assert.equal(await js(() => lsGet('crumbelton_copy_by')), 'picture');
  // Reset one channel's history
  await page.click('#set-health-body .hl-row:has-text("HD copy") button');
  await until(async () => Object.keys(await health()).length === 1);
  assert.equal(await page.locator('#set-health-body .hl-row').count(), 1);
  await js(() => { closeSettings(); setChannels(window._raw); buildCategories(); renderCategories(); applyFilter(); });
});

test('the stream limit, waiting for a free stream and an admin Stop are not the channel’s fault', async () => {
  assert.deepEqual(await js(() => ['Stream limit: all 2 streams are in use on other screens', 'No data from the provider (is another screen using your last stream?)', 'Provider returned HTTP 404']
    .map(notChannelsFault)), [true, true, false]);
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
