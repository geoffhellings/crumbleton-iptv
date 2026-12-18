// Playback statistics overlay (player/js/14-stats-overlay.js): D or the controls bar opens it over the picture with
// measured / estimated / n/a values for the real MPEG-TS and HLS test patterns; no links or addresses; closed, no timer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const row = label => js(l => {
  const r = [...document.querySelectorAll('#so-body .so-r')].find(x => x.querySelector('.so-k').textContent === l);
  return r ? { v: r.querySelector('.so-v').textContent, how: r.querySelector('.so-how').textContent } : null;
}, label);
const plays = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime > 1 && v.videoWidth === 160; }, null, { timeout: 30000 });

test('closed: nothing playing says so; no timer while closed', async () => {
  assert.equal(await page.isHidden('#stats-ov'), true);
  await page.keyboard.press('d');
  assert.equal(await page.isVisible('#stats-ov'), true);
  assert.equal(await page.getAttribute('#ctrl-stats', 'aria-pressed'), 'true');
  assert.match(await page.textContent('#so-body'), /Play a channel to see its statistics/);
  await page.keyboard.press('d');
  assert.equal(await page.isHidden('#stats-ov'), true);
  assert.equal(await js(() => statsOvTimer), null, 'closed: no timer');
});

test('an MPEG-TS channel: measured, estimated and n/a values; no links; D closes it', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await plays();
  await page.click('#ctrl-more');   // statistics moved into More (UI-ROADMAP stage 6)
  await page.click('#more-stats');
  assert.equal(await page.isVisible('#stats-ov'), true);
  assert.deepEqual(await row('Resolution'), { v: '160×90 90p', how: 'measured' });
  await page.waitForFunction(() => { const r = [...document.querySelectorAll('#so-body .so-r')].find(x => x.querySelector('.so-k').textContent === 'Frame rate');
    return r && /^\d+\.\d fps/.test(r.querySelector('.so-v').textContent); }, null, { timeout: 5000 });
  const fr = await row('Frame rate');
  assert.equal(fr.how, 'measured');
  assert.match(fr.v, /^\d+\.\d fps/, 'counted from frames shown');
  const vc = await row('Video codec');
  assert.match(vc.v, /^H\.264 Baseline @ L1\.\d$/);
  assert.equal(vc.how, 'measured');
  assert.match((await row('Audio codec')).v, /^AAC/);
  assert.match((await row('Buffered')).v, /^\d+\.\d s ahead$/);
  assert.equal((await row('Buffered')).how, 'measured');
  assert.match((await row('Dropped frames')).v, /^\d+ of [\d,]+/);
  assert.match((await row('Start-up')).v, /^\d+\.\d s to picture$/);
  assert.deepEqual(await row('Reconnects'), { v: '0', how: 'measured' });
  assert.deepEqual(await row('Buffering'), { v: '0 stalls', how: 'measured' });
  assert.match((await row('Stream')).v, /^MPEG-TS mpegts\.js [\d.]+ · live, kept for rewind$/);
  assert.deepEqual(await row('Channel copy'), { v: 'the only one', how: 'measured' });
  assert.ok(await row('Sound conversion'));
  assert.deepEqual(await row('Channel health'), { v: '—', how: 'n/a' });
  // Bitrate is worked out over a few seconds: estimated
  await page.waitForFunction(() => { const r = [...document.querySelectorAll('#so-body .so-r')].find(x => x.querySelector('.so-k').textContent === 'Bitrate');
    return r && r.querySelector('.so-how').textContent === 'estimated'; }, null, { timeout: 15000 });
  assert.match((await row('Bitrate')).v, /[kM]b\/s/);
  // No links, hosts or logins anywhere in it
  const text = await page.textContent('#stats-ov');
  assert.doesNotMatch(text, /https?:|127\.0\.0\.1|localhost|\/live\/|\.ts\b/);
  // It stays on while the controls fade, and updates each second
  const a = await page.textContent('#so-body');
  await page.waitForTimeout(1500);
  assert.notEqual(await page.textContent('#so-body'), a, 'updated');
  // Remembered per browser: a reload opens it again
  assert.equal(await js(() => localStorage.getItem('crumbelton_stats_ov')), 'true');
  await page.keyboard.press('d');
  assert.equal(await page.isHidden('#stats-ov'), true);
  assert.equal(await js(() => statsOvTimer), null);
  assert.equal(await js(() => localStorage.getItem('crumbelton_stats_ov')), 'false');
});

test('an HLS channel: HLS, no sound conversion; the × closes it', async () => {
  await page.click('.channel-item:has-text("Test pattern HLS")');
  await plays();
  await js(() => toggleStatsOverlay(true));
  assert.match((await row('Stream')).v, /^HLS hls\.js/);
  assert.deepEqual(await row('Sound conversion'), { v: 'Not used for HLS channels', how: 'measured' });
  await page.click('#stats-ov .so-x');
  assert.equal(await page.isHidden('#stats-ov'), true);
  await js(() => stopStream());
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
