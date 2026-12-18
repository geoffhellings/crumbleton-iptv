// Every text the provider sends (channel names, categories, guide titles and descriptions, logo links) tries to
// become markup, break out of an attribute or call another action (HOSTILE in ../helpers). The page must
// show it as plain text everywhere: no injected element, no action it didn't mean, no blocked script.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');
const { HOSTILE } = require('../helpers');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1400, height: 900 } }, { playlist: 'hostile.m3u', first: 'Evil One' }));
  // pickCopy(9) in the hostile text: noticed if anything ever calls it that way
  await page.evaluate(() => {
    window.__calls = [];
    const real = window.pickCopy;
    window.pickCopy = (...a) => { window.__calls.push(['pickCopy', ...a]); return real(...a); };
  });
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
async function clean(where) {
  const r = await js(() => ({
    pwn: document.querySelectorAll('[data-pwn]').length,
    img: document.querySelectorAll('img[src="x"]').length,
    js: [...document.querySelectorAll('[src],[href]')].filter(e => /^\s*javascript:/i.test(e.getAttribute('src') || e.getAttribute('href') || '')).length,
    calls: window.__calls.filter(c => c[1] === 9).length,
  }));
  assert.deepEqual(r, { pwn: 0, img: 0, js: 0, calls: 0 }, where);
}
const shown = () => js(x => document.body.innerText.includes(x.slice(0, 20)), HOSTILE);

test('the channel list and categories show the names as text', async () => {
  await clean('list');
  assert.ok(await shown(), 'the hostile name is shown as text');
});

test('playing it: the info panel, its copies and Later today', async () => {
  await page.click('.channel-item:has-text("Evil One") .channel-name');
  await page.waitForFunction(() => state.current && /Evil One/.test(state.current.name));
  await page.waitForTimeout(800);
  await clean('playing');
  await js(() => { try { openCopies(); } catch (e) {} });
  await page.waitForTimeout(200);
  await clean('copies');
  // pick the other copy through the page's own button (its argument must stay its own)
  const btn = page.locator('[data-click^="pickCopy("]').last();
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(300); }
  await clean('copy picked');
  await js(() => { try { toggleToday(); } catch (e) {} });
  await page.waitForTimeout(800);
  await clean('later today');
});

test('the guide', async () => {
  await js(() => openGuide());
  await page.waitForTimeout(1500);
  await clean('guide');
  await page.mouse.move(700, 400);
  await page.waitForTimeout(300);
  await clean('guide hover');
  await js(() => closeGuide());
});

test('settings, categories clean-up, reminders, recordings', async () => {
  for (const [name, fn] of [['settings', 'openSettings'], ['cleanup', 'openCleanup'], ['reminders', 'openReminders'], ['recordings', 'openRecordings']]) {
    await js(f => { try { window[f](); } catch (e) {} }, fn);
    await page.waitForTimeout(400);
    await clean(name);
    await js(() => { try { closeModal(); } catch (e) {} try { closeSettings(); } catch (e) {} });
  }
});

test('search finds it and shows it as text', async () => {
  await page.fill('#search-input', 'Evil');
  await page.waitForTimeout(400);
  await clean('search');
});

test('no page errors, blocked scripts or failed actions', () => {
  assert.deepEqual(env.problems, []);
});
