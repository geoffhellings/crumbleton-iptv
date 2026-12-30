// Load times in the channel list (player/js/15-channel-health.js "Load times in the channel list"): labels, Fastest to
// load, hiding channels that didn't load twice in a row, the estimate while loading, and noting a wait you gave up on.
// Every figure here is made up; the one real report comes from a stream that never answers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1440, height: 900 } }));
  await page.waitForTimeout(1500);   // the page's own loadHealth is over
  await page.evaluate(() => {
    const H = o => Object.assign({ sittings: 1, fails: 0, score: 100, troublePerHour: 0, startMs: null, height: 0, screens: 1, troubledScreens: 0,
      lastFail: null, last: Date.now(), loads: 0, loadMs: null, loadMin: null, loadMax: null, gaveUp: false, noLoadRow: 0 }, o);
    const t = (loads, loadMin, loadMs, loadMax, more) => H(Object.assign({ loads, loadMin, loadMs, loadMax }, more));
    const F = {
      'Slow Always': t(5, 12000, 14000, 16000), 'Slow Once': t(1, 14000, 14000, 14000), 'Never Opened': null,
      'Quick': t(4, 2000, 2200, 2600), 'Varies': t(3, 2000, 3000, 14000), 'Gave Up': t(1, 9000, 9000, 9000, { gaveUp: true }),
      'Failed Once': H({ fails: 1, noLoadRow: 1 }), 'Failed Twice': H({ fails: 2, noLoadRow: 2 }),
      'Failed Long Ago': H({ fails: 3, noLoadRow: 3, last: Date.now() - 8 * 864e5 }),
    };
    state.health = {};
    setChannels(Object.keys(F).map((name, i) => ({ name, group: 'Classics', logo: '', num: String(i + 1), url: `http://tv.example/live/u/p/${900 + i}.ts` })));
    for (const c of state.channels) if (F[c.name]) state.health[healthKeyOf(c)] = F[c.name];
    buildCategories(); renderCategories(); selectCategory('Classics');
  });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (fn, arg) => page.evaluate(fn, arg);
const names = () => page.locator('#channel-list .channel-name').allTextContents();
const label = n => js(n => { const r = [...document.querySelectorAll('#channel-list .channel-item')].find(x => x.querySelector('.channel-name').textContent === n);
  const l = r.querySelector('.ch-load'); return l && l.textContent; }, n);

test('each row says how long it took; nothing for a channel nobody opened', async () => {
  const want = { 'Slow Always': '12–16 s', 'Slow Once': '14 s', 'Never Opened': null, 'Quick': '~3 s', 'Varies': '2–14 s',
    'Gave Up': '9+ s', 'Failed Once': 'didn’t load' };
  for (const [n, t] of Object.entries(want)) assert.equal(await label(n), t, n);
  // with a show on (bar and minutes left) nothing is cut off, in a normal and a narrow column
  await js(() => { window._gn = guideNow; guideNow = () => ({ title: 'A Show', start: Date.now() - 20 * 6e4, end: Date.now() + 237 * 6e4 }); applyFilter(true); });
  for (const w of ['', '230px']) {
    const cut = await js(w => { const l = document.getElementById('channel-list'); l.style.width = w;
      return [...l.querySelectorAll('.ch-load')].filter(e => e.getBoundingClientRect().right > e.closest('.channel-epg').getBoundingClientRect().right + 1).map(e => e.textContent); }, w);
    assert.deepEqual(cut, [], w || 'normal width');
  }
  await js(() => { document.getElementById('channel-list').style.width = ''; guideNow = window._gn; applyFilter(true); });
});

test('Fastest to load: quick, varying, untried, one slow start, always slow, then what failed; rows stay put while you surf', async () => {
  await page.click('#ch-sort-btn');
  await page.click('#ch-sort-dd [data-chsort="fastest"]');
  const order = ['Quick', 'Varies', 'Never Opened', 'Gave Up', 'Slow Once', 'Slow Always', 'Failed Once', 'Failed Twice', 'Failed Long Ago'];
  assert.deepEqual(await names(), order);
  assert.match(await page.textContent('#channel-list .search-hint'), /Fastest to load first/);
  assert.equal(await page.inputValue('#g-sort'), 'fastest', 'the guide has the same choice');
  // new figures arrive while the list is open: the label changes, the row doesn't jump until the list is opened again
  await js(() => { const c = state.channels.find(c => c.name === 'Quick'), k = healthKeyOf(c);
    state.health[k] = Object.assign({}, state.health[k], { loads: 5, loadMin: 30000, loadMs: 30000, loadMax: 30000 }); refreshSpeedRow(c); applyFilter(true); });
  assert.equal(await label('Quick'), '~30 s');
  assert.deepEqual(await names(), order);
  await js(() => selectCategory('Classics'));
  assert.equal((await names())[0], 'Varies');
});

test('Hide channels that don’t load: only after two in a row this week; the last line shows them; your own lists and searches keep them', async () => {
  assert.equal((await names()).length, 9, 'off until you ask for it');
  await page.click('#ch-sort-btn');
  await page.click('#hide-failing-opt');
  assert.equal(await page.getAttribute('#hide-failing-opt', 'aria-checked'), 'true');
  await page.keyboard.press('Escape');
  let n = await names();
  assert.ok(!n.includes('Failed Twice') && n.includes('Failed Once') && n.includes('Failed Long Ago'), n.join());
  assert.match(await page.textContent('.fail-foot'), /1 channel that didn’t load is hidden · show it/);
  await page.click('.fail-foot a');
  assert.ok((await names()).includes('Failed Twice'));
  await page.click('.fail-foot a');
  assert.ok(!(await names()).includes('Failed Twice'));
  await page.fill('#search-input', 'failed');
  await page.waitForFunction(() => document.querySelectorAll('#channel-list .channel-item').length === 3);
  await page.fill('#search-input', '');
  await page.waitForFunction(() => document.querySelectorAll('#channel-list .channel-item').length === 8);
  await js(() => { lsSet(K.favs, [chKey(state.channels.find(c => c.name === 'Failed Twice'))]); selectCategory('favs'); });
  assert.deepEqual(await names(), ['Failed Twice'], 'a favourite is never hidden');
  await js(() => { toggleHideFailing(); selectCategory('Classics'); });
  assert.equal((await names()).length, 9);
});

test('while it loads: the seconds and what to expect; giving up after 8 s is noted as a wait, a busy account isn’t', async () => {
  await page.route(/\/stream\?/, () => {});   // never answers
  const sent = [];
  page.on('request', r => { if (r.url().endsWith('/channel-health') && r.method() === 'POST') sent.push(JSON.parse(r.postData())); });
  await page.click('.channel-item:has-text("Varies")');
  await page.waitForFunction(() => /^Connecting… [1-9] s \(usually 2–14 s\)$/.test(document.getElementById('playing-meta').textContent), null, { timeout: 5000 });
  await js(() => { sitting.t0 -= 7000; stopStream(); });
  for (let i = 0; i < 40 && !sent.length; i++) await page.waitForTimeout(100);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].failed, false);
  assert.ok(sent[0].gaveUpMs >= 8000 && sent[0].gaveUpMs < 20000, String(sent[0].gaveUpMs));
  // the stream limit held it up: nothing is said about the channel
  await page.click('.channel-item:has-text("Slow Once")');
  await page.waitForFunction(() => /14 s last time/.test(document.getElementById('playing-meta').textContent));
  await js(() => { sittingHeldUp('Stream limit: all 2 streams are in use on other screens'); sitting.t0 -= 30000; stopStream(); });
  await page.waitForTimeout(500);
  assert.equal(sent.length, 1);
  // the provider answered but sent nothing: a long wait, not a failure
  await page.click('.channel-item:has-text("Slow Once")');
  await js(() => { sitting.t0 -= 25000; sittingEnd('nodata'); stopStream(); });
  for (let i = 0; i < 40 && sent.length < 2; i++) await page.waitForTimeout(100);
  assert.equal(sent[1].failed, false);
  assert.ok(sent[1].gaveUpMs >= 20000);
  await page.unroute(/\/stream\?/);
});

test('no page errors or content-policy violations', () => { assert.deepEqual(env.problems, []); });
