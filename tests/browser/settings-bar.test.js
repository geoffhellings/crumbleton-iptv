// Settings (UI-ROADMAP stage 8): the bar with Back to TV stays at the top; a sidebar groups the sections (Personal, DVR,
// System) and the page shows one section at a time; each setting says who it is for (this computer, your profile, all users);
// Playback has the buffer size, the layout, the guide with video and channel numbers.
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
const on = () => js(() => { const b = document.querySelector('#set-nav button.on'); return b && b.dataset.sec; });
const shown = () => js(() => [...document.querySelectorAll('#set-main > .set-sec')].filter(s => s.offsetParent).map(s => s.id));

test('a sidebar in groups; one section at a time; the bar and Back to TV stay', async () => {
  await js(() => openSettings());
  await page.waitForSelector('#set-bar');
  assert.deepEqual(await js(() => [...document.querySelectorAll('#set-nav .set-grp')].map(g => g.textContent)), ['Personal', 'DVR', 'System']);
  const items = await js(() => [...document.querySelectorAll('#set-nav button')].filter(b => b.offsetParent).map(b => b.textContent));
  for (const t of ['Profiles', 'Appearance', 'My channels', 'Playback', 'Keyboard shortcuts', 'Recordings', 'Storage', 'TV service', 'Streams', 'Administration', 'Diagnostics'])
    assert.ok(items.includes(t), `${t} in ${items.join(' | ')}`);
  assert.equal(await on(), 'people');
  assert.deepEqual(await shown(), ['set-people']);
  await page.click('#set-nav button[data-sec="rec"]');
  assert.equal(await on(), 'rec');
  assert.deepEqual(await shown(), ['set-rec']);
  assert.equal(await page.getAttribute('#set-nav button[data-sec="rec"]', 'aria-current'), 'page');
  // the keyboard walks the sidebar
  await page.focus('#set-nav button[data-sec="rec"]');
  await page.keyboard.press('ArrowDown');
  assert.equal(await on(), 'storage');
  await page.keyboard.press('End');
  assert.equal(await on(), 'health');
  assert.equal(await page.isVisible('#set-back'), true);
  assert.equal(Math.round(await js(() => document.getElementById('set-bar').getBoundingClientRect().top)), 0);
  // no sideways scrollbar (regression 2026-12-18: the line under the bar runs past both edges)
  assert.equal(await js(() => { const ls = document.getElementById('login-screen'); ls.scrollLeft = 300; const x = ls.scrollLeft; ls.scrollLeft = 0; return getComputedStyle(ls).overflowX === 'hidden' ? 0 : x; }), 0);
  await page.click('#set-back');
  assert.equal(await page.isHidden('#login-screen'), true);
  // opening again comes back to the last section; a named one wins
  await js(() => openSettings());
  assert.equal(await on(), 'health');
  await js(() => openSettings('mine'));
  assert.deepEqual(await shown(), ['set-mine']);
  assert.deepEqual(env.problems, []);
});

test('each setting says who it is for', async () => {
  const scope = sec => js(s => { openSettings(s); return [...document.querySelectorAll('#set-' + s + ' .scope')].map(x => x.textContent); }, sec);
  assert.deepEqual(await scope('screen'), ['This computer', 'Your profile'], 'text size here, Simple view with you');
  assert.deepEqual(await scope('playback'), ['This computer']);
  assert.deepEqual(await scope('mine'), ['Your profile']);
  assert.deepEqual(await scope('tv'), ['All users']);
  assert.deepEqual(await scope('streams'), ['All users']);
  assert.deepEqual(await scope('storage'), ['All users']);
});

test('Playback: buffer size, layout, guide with video, channel numbers', async () => {
  await js(() => openSettings('playback'));
  await page.selectOption('#set-buf', 'normal');
  assert.equal(await js(() => lsGet(K.buffer)), 'normal');
  assert.equal(await page.inputValue('#buf-select'), 'normal', 'the info panel’s choice follows');
  await page.selectOption('#set-buf', 'high');
  assert.equal(await page.getAttribute('#set-playback .set-seg button[data-mode="browse"]', 'aria-pressed'), 'true');
  await page.click('#set-playback .set-seg button[data-mode="watch"]');
  assert.equal(await js(() => currentViewMode()), 'watch');
  assert.equal(await page.getAttribute('#set-playback .set-seg button[data-mode="watch"]', 'aria-pressed'), 'true');
  await page.click('#set-playback .set-seg button[data-mode="browse"]');
  assert.equal(await js(() => currentViewMode()), 'browse');
  const gv = await js(() => gpWanted());
  await page.click('#set-playback button:has-text("Guide opens with video")');
  assert.equal(await js(() => gpWanted()), !gv);
  assert.equal(await page.textContent('#set-gv-val'), gv ? 'Off' : 'On');
  await page.click('#set-playback button:has-text("Guide opens with video")');
  await page.click('#set-playback button:has-text("Channel numbers")');
  assert.equal(await js(() => lsGet('crumbelton_ch_nums')), true);
  assert.equal(await page.textContent('#set-nums-val'), 'On');
  await page.click('#set-playback button:has-text("Channel numbers")');
  // Streams and Keyboard shortcuts have their own sections
  await js(() => openSettings('streams'));
  assert.match(await page.textContent('#set-streams-body'), /at a time|no stream limit/);
  await js(() => openSettings('keys'));
  assert.ok(await page.locator('#set-keys-body .keys-table tr').count() > 5);
  await js(() => closeSettings());
  assert.deepEqual(env.problems, []);
});

// A plain viewer (no manage) in Simple view can still reach the Settings page (owner, 2026-12-29); the service-only
// sections (TV service, Administration, Plex tuner) stay out, as they already are for a viewer in the full view.
test('a viewer in Simple view can open Settings, without the service-only sections', async () => {
  const { ctx: vctx, page: vp } = await env.openPlayer({}, { saved: true });   // not unlocked → this browser does not manage the service
  try {
    await vp.evaluate(() => { localStorage.setItem('crumbelton_simple', 'true'); applySimple(); });
    assert.equal(await vp.evaluate(() => document.body.classList.contains('simple') && document.body.classList.contains('no-manage')),
      true, 'a plain viewer in Simple view');
    // the Settings gear in the account menu is no longer hidden by CSS (its own computed display, not the menu's)
    assert.notEqual(await vp.evaluate(() => getComputedStyle(document.getElementById('settings-btn')).display), 'none',
      'the Settings gear is reachable');
    await vp.evaluate(() => openSettings());
    assert.equal(await vp.evaluate(() => { const b = document.querySelector('#set-nav button.on'); return b && b.dataset.sec; }),
      'people', 'lands on a section the viewer is offered');
    const items = await vp.evaluate(() => [...document.querySelectorAll('#set-nav button')].filter(b => b.offsetParent).map(b => b.textContent));
    for (const t of ['Profiles', 'Appearance', 'Playback', 'Recordings', 'Streams', 'Diagnostics'])
      assert.ok(items.includes(t), `${t} offered, in ${items.join(' | ')}`);
    // service-only and full-view-only parts stay out (Administration still shows anyone who can unlock, as it does in the full view)
    for (const t of ['TV service', 'Plex tuner', 'My channels', 'Keyboard shortcuts', 'Storage'])
      assert.ok(!items.includes(t), `${t} should not be offered to a viewer in Simple view, in ${items.join(' | ')}`);
    assert.deepEqual(env.problems, []);
  } finally { await vctx.close(); }
});
