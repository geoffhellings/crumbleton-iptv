// Home (player/js/16-home.js): off at start unless chosen; O or the top-bar button opens it; built from data the
// player already has (nothing plays, no stream is requested); a channel card plays in the corner at the top right
// and Home stays; the playing card again closes it; Customize hides, reorders and sets the start view (per person).
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const streams = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1400, height: 860 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
  page.on('request', r => { if (/\/stream\?/.test(r.url())) streams.push(r.url()); });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const sections = () => page.locator('#home .hm-sec h2').allTextContents();

test('closed at start by default; O opens it with every section; nothing plays or is requested', async () => {
  assert.equal(await page.isHidden('#home'), true);
  // a favourite, a recent channel, a guide for one of them (what the player would already have)
  await js(() => {
    const ts = state.channels.find(c => c.name === 'Test pattern TS'), hls = state.channels.find(c => c.name === 'Test pattern HLS');
    lsSet(K.favs, [chKey(ts)]); lsSet(K.recent, [chKey(hls)]);
    ts.sid = ts.sid || '9001';
    const now = Date.now(), midnight = new Date().setHours(24, 0, 0, 0);
    const evening = Math.max(now + 10 * 60e3, new Date().setHours(18, 0, 0, 0));
    const list = [{ start: now - 10 * 60e3, end: now + 20 * 60e3, title: 'Morning Show' }];
    if (evening + 3600e3 < midnight) list.push({ start: now + 20 * 60e3, end: evening, title: 'Filler' }, { start: evening, end: evening + 3600e3, title: 'Late Film' });
    guideCache.set(ts.sid, { at: now, list });
    window._tonight = list.length > 1;
  });
  await page.keyboard.press('o');
  assert.equal(await page.isVisible('#home'), true);
  assert.equal(await page.getAttribute('#home-btn', 'aria-pressed'), 'true');
  // only sections with something in them (UI-ROADMAP stage 3): nothing watched often, recorded or reminded yet
  assert.deepEqual(await sections(), ['On now on your channels', 'Favourites', 'Recently watched'].concat(await js(() => window._tonight) ? ['Tonight on your channels'] : []));
  const now = await page.locator('#home .hm-sec[data-sec="now"] .hm-card').allTextContents();
  assert.equal(now.length, 1);
  assert.match(now[0], /Test pattern TS.*Morning Show/s);
  assert.match(await page.textContent('#home .hm-sec[data-sec="favs"]'), /Test pattern TS/);
  assert.match(await page.textContent('#home .hm-sec[data-sec="recent"]'), /Test pattern HLS/);
  if (await js(() => window._tonight)) assert.match(await page.textContent('#home .hm-sec[data-sec="tonight"]'), /Late Film.*Test pattern TS/s);
  assert.equal(await page.locator('#home .hm-sec[data-sec="recorded"]').count(), 0, 'an empty section is left out');
  assert.equal(await js(() => state.current), null);
  assert.equal(streams.length, 0, 'no stream requested');
  // keys: arrows move between cards and sections
  await page.focus('#home .hm-sec[data-sec="now"] .hm-card');
  await page.keyboard.press('ArrowDown');
  assert.match(await js(() => document.activeElement.closest('.hm-sec').dataset.sec), /favs/);
  // Esc closes it
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#home'), true);
});

test('a channel card plays in the corner at the top right and Home stays; the playing card again watches it big', async () => {
  await page.click('#home-btn');
  await page.click('#home .hm-sec[data-sec="favs"] .hm-card');
  await page.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime > 1 && v.videoWidth === 160; }, null, { timeout: 30000 });
  assert.equal(await page.isVisible('#home'), true, 'Home stays');
  assert.equal(await js(() => document.body.classList.contains('hp')), true);
  const box = await page.locator('.player-area').boundingBox(), main = await page.locator('.main-layout').boundingBox();
  assert.ok(Math.abs(box.x + box.width - (main.x + main.width)) < 2 && Math.abs(box.y - main.y) < 2, 'top right');
  assert.ok(box.width < main.width * 0.4, `small: ${box.width} of ${main.width}`);
  assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.05);
  // the cards don't sit under the picture
  const card = await page.locator('#home .hm-card').first().boundingBox();
  assert.ok(card.x + card.width <= box.x + 1);
  assert.match(await page.textContent('#home .hm-sec[data-sec="favs"] .hm-card'), /Playing/);
  assert.match(await page.textContent('#home-side-name'), /^Test pattern TSMorning Show · until /);
  await page.click('#home .hm-sec[data-sec="favs"] .hm-card');
  assert.equal(await page.isHidden('#home'), true);
  assert.equal(await js(() => document.body.classList.contains('hp')), false);
  assert.equal(await js(() => state.current.name), 'Test pattern TS', 'still playing');
  // the guide and Home don't stack
  await page.keyboard.press('o');
  await page.keyboard.press('g');
  assert.equal(await page.isHidden('#home'), true);
  await page.keyboard.press('Escape');
  await js(() => stopStream());
});

test('Customize: hide and reorder sections, start on Home; kept for the profile; at start nothing plays', async () => {
  await js(() => lsSet(K.home, 'Test'));   // the home city has its own key: Home's settings must not touch it
  await page.keyboard.press('o');
  await page.click('#home .hm-head button:has-text("Customize")');
  await page.uncheck('#modal input[data-sec="watched"]');
  await page.click('#modal .hm-cust-row:has(input[data-sec="favs"]) button[title="Move up"]');
  await page.check('#modal input[name="hm-start"][value="home"]');
  await page.click('#modal button:has-text("Done")');
  assert.deepEqual((await sections()).slice(0, 3), ['Favourites', 'On now on your channels', 'Recently watched']);
  assert.ok(!(await sections()).includes('Watched most'));
  const saved = await js(() => lsGet('crumbelton_home_view'));
  assert.equal(saved.start, 'home');
  assert.deepEqual(saved.hidden, ['watched']);
  assert.equal(await js(() => lsGet(K.home)), 'Test', 'the home city is untouched');
  // the next start opens on Home, and nothing plays
  await js(() => { closeHome(); launchApp(); });
  assert.equal(await page.isVisible('#home'), true);
  assert.equal(await js(() => state.current), null);
  await js(() => { lsSet('crumbelton_home_view', {}); closeHome(); });
});

test('nothing playing: the player area is a short Home (greeting, date, sections with something); a card plays there', async () => {
  await js(() => { closeHome(); if (state.current) stopStream(); });
  await page.waitForTimeout(200);
  assert.equal(await js(() => document.body.classList.contains('nothing-playing')), true);
  assert.equal(await page.isVisible('#idle-home'), true);
  assert.match(await page.textContent('#idle-home .ih-head h1'), /^Good (morning|afternoon|evening)/);
  assert.equal(await page.isVisible('.player-controls'), false, 'no controls while nothing plays');
  assert.equal(await page.isVisible('#preview-panel'), false, 'no empty info panel');
  const secs = await page.locator('#idle-home .hm-sec').evaluateAll(n => n.map(x => x.dataset.sec));
  assert.ok(secs.includes('favs') && !secs.includes('recorded'), secs.join());
  const reqs = []; const onReq = r => { if (!/\/(recordings|channel-health|streams|watching)\b/.test(r.url())) reqs.push(r.url()); };
  page.on('request', onReq);
  await js(() => renderIdleHome());
  await page.waitForTimeout(200);
  page.off('request', onReq);
  assert.deepEqual(reqs, [], 'drawing it asks for nothing');
  // a real logo (here a wide one) stays inside its 44 px box (regression 2026-12-18: logos showed at their own size)
  const fit = await js(() => {
    const box = document.querySelector('#idle-home .hm-card .hm-logo');
    box.className = 'hm-logo';
    box.innerHTML = '<img alt="" src="data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="220"><rect width="600" height="220" fill="red"/></svg>') + '">';
    return new Promise(res => { const img = box.querySelector('img'); const done = () => { const b = box.getBoundingClientRect(), r = img.getBoundingClientRect(); res({ bw: b.width, iw: r.width, ih: r.height, bh: b.height }); }; img.complete ? done() : img.onload = done; });
  });
  assert.ok(fit.iw <= fit.bw + 0.5 && fit.ih <= fit.bh + 0.5, JSON.stringify(fit));
  await js(() => renderIdleHome());
  // a favourite plays right there; controls come back; the idle Home goes
  await page.click('#idle-home .hm-sec[data-sec="favs"] .hm-card');
  await page.waitForFunction(() => { const v = document.querySelector('video'); return state.current && v.currentTime > 1; }, null, { timeout: 30000 });
  assert.equal(await js(() => document.body.classList.contains('nothing-playing')), false);
  assert.equal(await page.isVisible('#idle-home'), false);
  assert.equal(await page.isVisible('#preview-panel'), true);
  await js(() => stopStream());
  assert.equal(await page.isVisible('#idle-home'), true, 'back after Stop');
});

// second pass (2026-12-18): with no home city set, a show card named the channel "AL | Montgomery | ABC 32 WNCF"
test('show cards name the channel without its region and city', async () => {
  const r = await js(() => {
    const ch = { name: 'AL | Montgomery | ABC 32 WNCF', idx: 0, url: 'x' };
    const d = document.createElement('div'); d.innerHTML = homeShowCard(ch, [0, 3600, 'Family Feud']);
    return { home: getHome(), sub: d.querySelector('.hm-sub').textContent, name: chParts(ch).name };
  });
  assert.equal(r.sub, 'ABC 32 WNCF', 'home city: ' + r.home);
  assert.equal(r.name, 'ABC 32 WNCF');
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
