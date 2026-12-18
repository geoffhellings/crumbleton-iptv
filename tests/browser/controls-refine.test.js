// UI-ROADMAP stage 6: the player controls in groups, More in both views (last channel, two channels, pop out, statistics),
// styled tips with the shortcut as a key (no browser tooltip as well), the LIVE pill as a Go live button while behind,
// and faded-out controls that take no clicks or Tab stops (inert) until a mouse move or Tab brings them back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const errors = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 768 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|not allowed/.test(m.text())) errors.push(m.text()); });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);
const plays = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.currentTime > 1; }, null, { timeout: 30000 });

test('More holds the rarer controls in the full view, with ticks and shortcuts', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await plays();
  for (const id of ['#ctrl-last', '#ctrl-two', '#ctrl-pip', '#ctrl-stats']) assert.equal(await page.isVisible(id), false, `${id} is in More`);
  for (const id of ['#ctrl-pause', '#ctrl-rec', '#ctrl-layout', '#ctrl-fs', '#ctrl-more']) assert.equal(await page.isVisible(id), true, id);
  await page.click('#ctrl-more');
  const items = await js(() => [...document.querySelectorAll('#more-pop button')].filter(b => b.offsetParent).map(b => [b.querySelector('span').textContent, (b.querySelector('kbd') || {}).textContent]));
  assert.deepEqual(items, [['Last channel', 'Backspace'], ['Two channels at once', 'Shift+click'], ['Pop out into a small window', 'P'], ['Playback statistics', 'D']]);
  await page.click('#more-stats');
  assert.equal(await page.isVisible('#stats-ov'), true);
  await page.click('#ctrl-more');
  assert.equal(await page.getAttribute('#more-stats', 'aria-checked'), 'true', 'ticked while open');
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  assert.equal(await page.isVisible('#stats-ov'), false);
});

test('styled tips: the shortcut as a key, no browser tooltip as well, names kept', async () => {
  await js(() => showUi());
  assert.equal(await page.getAttribute('#ctrl-pause', 'title'), null, 'no title attribute, so no second tooltip');
  assert.equal(await js(() => document.getElementById('ctrl-pause').title), 'Pause (Space)', 'code still reads .title');
  await page.hover('#ctrl-pause');
  await page.waitForSelector('#ctrl-tip.open');
  assert.equal(await page.textContent('#ctrl-tip'), 'Pause Space');
  assert.equal(await page.textContent('#ctrl-tip kbd'), 'Space');
  const tip = await page.locator('#ctrl-tip').boundingBox(), btn = await page.locator('#ctrl-pause').boundingBox();
  assert.ok(tip.y + tip.height <= btn.y + 1, 'above the button');
  await page.mouse.move(5, 300);
  assert.equal(await page.isVisible('#ctrl-tip'), false);
  // icon-only buttons have a name from their tip
  assert.equal(await page.getAttribute('#ctrl-fav', 'aria-label'), await js(() => tipParts(document.getElementById('ctrl-fav').title).label));
  // a title the code changes shows in the tip
  await js(() => { document.getElementById('ctrl-back').title = 'Back 10 seconds (J)'; });
  await page.hover('#ctrl-back');
  await page.waitForSelector('#ctrl-tip.open');
  assert.equal(await page.textContent('#ctrl-tip'), 'Back 10 seconds J');
  await page.mouse.move(5, 300);
});

test('faded controls take no clicks or Tab stops; Tab brings them back', async () => {
  await page.mouse.move(5, 300);
  await js(() => { document.activeElement.blur(); showUi(); });   // focus on a control keeps them up (by design)
  await page.waitForFunction(() => !document.getElementById('player-main').classList.contains('show-ui'), null, { timeout: 6000 });
  assert.equal(await js(() => document.querySelector('#player-main .player-controls').inert), true);
  assert.equal(await js(() => document.querySelector('#player-main .player-top').inert), true);
  await page.focus('#vol-slider').catch(() => {});
  await page.keyboard.press('Tab');
  assert.equal(await js(() => document.getElementById('player-main').classList.contains('show-ui')), true);
  assert.equal(await js(() => document.querySelector('#player-main .player-controls').inert), false);
});

// UI-ROADMAP stage 9: with the largest text on a 1366 px screen every control stays inside the bar (Full screen and More
// used to fall off the end); the slider and labels give way first, and come back at the normal size
test('the controls bar fits its width at every text size', async () => {
  const fits = () => js(() => { showUi(); const bar = document.querySelector('.player-controls').getBoundingClientRect();
    return ['ctrl-fs', 'ctrl-more', 'ctrl-pause'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 20 && r.left >= bar.left - 1 && r.right <= bar.right + 1; }); });
  for (const size of ['largest', 'larger', 'auto']) {
    await js(s => setTextSize(s), size);
    await page.waitForTimeout(250);
    assert.ok(await fits(), 'every control inside the bar at text size ' + size);
    // the info panel's Fade / Close stay clear of the now column, and the buffer drop-down keeps a usable width
    const panel = await js(() => { const box = el => el.getBoundingClientRect();
      const tools = box(document.querySelector('.info-tools')), now = [...document.querySelectorAll('.now-sec .now-top *')].map(box).filter(r => r.width > 0);
      const hit = now.some(r => r.left < tools.right && r.right > tools.left && r.top < tools.bottom && r.bottom > tools.top);
      return { hit, sel: Math.round(box(document.querySelector('.tech-foot .buf-select')).width) }; });
    assert.equal(panel.hit, false, 'Fade / Close overlap the now column at text size ' + size);
    assert.ok(panel.sel >= 110, `the buffer drop-down is ${panel.sel} px wide at text size ${size}`);
  }
  assert.equal(await js(() => getComputedStyle(document.getElementById('vol-slider')).display), 'block', 'the slider is back at the normal size');
  assert.deepEqual(errors, []);
});

test('behind live: the pill shows the delay and is a Go live button', async () => {
  await js(() => showUi());
  assert.equal(await page.textContent('#live-pill'), 'LIVE');
  assert.equal(await page.getAttribute('#live-pill', 'role'), null);
  await js(() => document.activeElement.blur());
  await page.keyboard.press('Space');   // pause
  await page.waitForFunction(() => state.offLive && /^−\d+:\d\d$/.test(document.getElementById('live-pill').textContent), null, { timeout: 8000 });
  assert.equal(await page.getAttribute('#live-pill', 'role'), 'button');
  assert.match(await page.getAttribute('#live-pill', 'aria-label'), /behind live\. Go live$/);
  await page.hover('#live-pill');
  assert.equal(await js(() => getComputedStyle(document.getElementById('live-pill'), '::after').content), '"· Go live"');
  await page.focus('#live-pill');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !state.offLive, null, { timeout: 10000 });
  assert.equal(await page.textContent('#live-pill'), 'LIVE');
  await page.click('.ctrl-btn[data-tip^="Stop"]');
  assert.deepEqual(errors, []);
});
