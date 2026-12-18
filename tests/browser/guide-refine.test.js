// UI-ROADMAP stage 5: the guide's View options menu, Back to TV, the thinner now-line drawn under the titles, the details
// strip under the grid (hover or focus; nothing plays or is requested), Record / Record series labels, and progress and
// what's next in the guide with video.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const errors = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 768 } }));
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|not allowed/.test(m.text())) errors.push(m.text()); });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);
const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await page.waitForTimeout(100); } return false; };

test('View options holds hours, order, rows and with video; Esc and an outside click close it', async () => {
  assert.ok(await until(() => js(() => !!epg.ch)));
  await js(() => { selectCategory('all'); });
  await page.click('.guide-btn');
  assert.equal(await page.isVisible('#g-hours'), false, 'tucked away');
  await page.click('#g-opts-btn');
  assert.equal(await page.getAttribute('#g-opts-btn', 'aria-expanded'), 'true');
  for (const id of ['#g-hours', '#g-sort', '#g-rows', '#g-view']) assert.equal(await page.isVisible(id), true, id);
  await page.selectOption('#g-hours', '3');
  assert.equal(await page.isVisible('#g-vpop'), true, 'a choice keeps it open');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#g-vpop'), false);
  assert.equal(await js(() => document.getElementById('guide').classList.contains('open')), true, 'Esc closed the menu, not the guide');
  await page.click('#g-opts-btn');
  await page.mouse.click(700, 500);
  assert.equal(await page.isVisible('#g-vpop'), false);
  await js(() => setGuideHours('4'));
  assert.equal((await page.textContent('#guide .g-back')).trim(), 'Back to TV');
  assert.doesNotMatch(await page.textContent('#g-note'), /Click a channel/, 'the how-to moved to the strip');
});

test('the now line is thin and sits under the titles', async () => {
  const r = await js(() => {
    const line = document.querySelector('.g-nowline'), lr = line.getBoundingClientRect();
    const cell = [...document.querySelectorAll('.g-prog.now .g-t')].find(t => { const b = t.getBoundingClientRect(); return b.left < lr.left && b.right > lr.left + 1; });
    if (!cell) return { w: getComputedStyle(line).width, hit: 'none' };
    const b = cell.getBoundingClientRect(), hit = document.elementFromPoint(lr.left + 0.5, b.top + b.height / 2);
    return { w: getComputedStyle(line).width, hit: hit === line ? 'line' : 'title' };
  });
  assert.equal(r.w, '1.5px', 'thinner than the old 2px');
  assert.equal(r.hit, 'title', 'a title crossing the line is drawn over it');
  // and the line doesn't show through between the letters: the text block has a solid background
  const bg = await js(() => { const g = document.querySelector('.g-prog.now .g-in'); const cs = g && getComputedStyle(g); return cs ? cs.backgroundColor + '|' + cs.backgroundImage : ''; });
  if (bg) assert.ok(/^rgb\(/.test(bg), 'solid background behind a show on now: ' + bg);
});

test('an empty category says so where you can see it (the grid opens scrolled to now)', async () => {
  const r = await js(() => {
    const keep = lsGet('crumbelton_lists', []);
    lsSet('crumbelton_lists', keep.concat([{ id: 'empty1', name: 'Empty list', keys: [] }]));
    selectCategory('list:empty1'); renderGuideGrid(true);
    const sc = document.getElementById('g-scroll'), e = sc.querySelector('.g-body > .empty-state');
    const out = e && { text: e.textContent.trim(), scrolled: sc.scrollLeft > 0, inView: e.getBoundingClientRect().left >= sc.getBoundingClientRect().left - 1 && e.getBoundingClientRect().left < sc.getBoundingClientRect().right - 100 };
    lsSet('crumbelton_lists', keep); selectCategory(startCat()); renderGuideGrid(true);
    return out;
  });
  assert.ok(r, 'an empty-state message');
  assert.match(r.text, /No channels/);
  assert.equal(r.scrolled, true, 'the grid is scrolled to now');
  assert.equal(r.inView, true, 'the message is in view');
});

test('the details strip: hover a show, focus a channel; nothing plays or is requested', async () => {
  const before = await js(() => state.current), reqs = [];
  const onReq = q => { if (/\/stream|\/live\//.test(q.url())) reqs.push(q.url()); };
  page.on('request', onReq);
  assert.match(await page.textContent('#g-peek'), /Point at a show/);
  const cell = page.locator('#g-scroll .g-prog:not(.past)').nth(1);
  const title = await cell.getAttribute('title');
  await cell.hover();
  assert.equal(await js(() => document.getElementById('g-peek').classList.contains('has')), true);
  const peek = await page.textContent('#g-peek');
  assert.ok(peek.includes(title.split(' · ')[0]), `${peek} has ${title}`);
  assert.match(peek, /min left|starts in|ended/);
  await page.focus('#g-scroll .g-ch');
  assert.match(await page.textContent('#g-peek'), /\S/);
  await page.waitForTimeout(400);
  page.off('request', onReq);
  assert.deepEqual(reqs, [], 'no stream requested');
  assert.equal(await js(() => state.current), before);
});

test('show card labels: Record and Record series', async () => {
  await page.click('#g-scroll .g-prog.now');
  const t = await page.textContent('#modal');
  assert.match(t, /\bRecord\b(?! series)/);
  assert.match(t, /Record series/);
  assert.doesNotMatch(t, /Record from now|Every episode/);
  await js(() => closeModal());
  await page.click('#guide .g-back');
});

test('guide with video: progress and what is next', async () => {
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  await js(() => { lsSet(K.guideView, 'preview'); });
  await page.click('.guide-btn');
  assert.equal(await js(() => document.body.classList.contains('gp')), true);
  assert.equal(await page.isVisible('#g-peek'), false, 'the panel replaces the strip');
  const nowS = Date.now() / 1000;
  const want = await js(n => { const l = epgList(state.current) || []; return { on: l.some(p => p[0] <= n && p[1] > n), next: l.some(p => p[0] > n) }; }, nowS);
  if (want.on) assert.equal(await page.isVisible('#gp-detail .sc-prog'), true);
  if (want.on && want.next) assert.match(await page.textContent('#gp-detail .sc-next'), /^Next: /);
  // one Back to TV: the guide bar's (the panel's own copy is hidden)
  assert.equal(await js(() => [...document.querySelectorAll('#gp-detail .sc-watch')].some(b => b.offsetParent)), false, 'no second Back to TV in the panel');
  assert.equal(await page.isVisible('#guide .g-back'), true);
  await page.click('#guide .g-back');
  await js(() => { lsSet(K.guideView, 'full'); stopStream(); });
  assert.deepEqual(errors, []);
});
