// The categories footer (regression 2026-12-18, owner: "weird and unpolished"): one quiet column, "Manage categories"
// above "94 categories hidden · Show them" on one line, lined up on the left, no boxed buttons, no wrapping, at every text size.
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
const layout = () => js(() => {
  const r = id => document.getElementById(id).getBoundingClientRect();
  const m = r('manage-cats'), c = r('hidden-count'), t = r('hidden-toggle');
  const line = parseFloat(getComputedStyle(document.getElementById('hidden-toggle')).lineHeight) || 18;
  return { manageLeft: m.left, countLeft: c.left, countTop: c.top, countBottom: c.bottom, toggleTop: t.top, toggleH: t.height,
    toggleLeft: t.left, countRight: c.right, manageBottom: m.bottom, line, zoom: parseFloat(getComputedStyle(document.documentElement).zoom) || 1,
    border: getComputedStyle(document.getElementById('hidden-toggle')).borderTopColor, footerH: r('sidebar-footer').height };
});

test('Manage categories above "N hidden · Show them", lined up, one line each, at every text size', async () => {
  await js(() => { lsSet(K.hidden, Array.from({ length: 94 }, (_, i) => 'Hidden ' + i)); renderCategories(); });
  for (const size of ['auto', 'largest']) {
    await js(s => setTextSize(s), size);
    for (const showing of [false, true]) {
      if (showing !== await js(() => !!state.showHidden)) await js(() => toggleShowHidden());
      const want = showing ? ['Showing 94 hidden', 'Hide them'] : ['94 categories hidden', 'Show them'];
      assert.deepEqual([await page.textContent('#hidden-count'), await page.textContent('#hidden-toggle')], want);
      const l = await layout();
      const at = `${size}, ${showing ? 'showing' : 'hidden'}`;
      assert.ok(l.countTop >= l.manageBottom - 1, `the count is under Manage categories (${at})`);
      assert.ok(Math.abs(l.countTop - l.toggleTop) < 6 * l.zoom, `count and button on one line (${at})`);
      assert.ok(l.toggleLeft >= l.countRight - 1, `the button follows the count (${at})`);
      assert.ok(l.toggleH < l.line * 1.9 * l.zoom, `the button doesn't wrap (${at}): ${l.toggleH}`);
      assert.ok(Math.abs(l.countLeft - l.manageLeft) < 14 * l.zoom, `lined up on the left (${at}): ${l.countLeft} vs ${l.manageLeft}`);
      assert.equal(l.border, 'rgba(0, 0, 0, 0)', `no box around the button (${at})`);
    }
  }
  await js(() => { if (state.showHidden) toggleShowHidden(); setTextSize('auto'); });
});

test('nothing hidden: only Manage categories', async () => {
  await js(() => { lsSet(K.hidden, []); renderCategories(); });
  assert.equal(await page.isVisible('#hidden-count'), false);
  assert.equal(await page.isVisible('#hidden-toggle'), false);
  assert.equal(await page.isVisible('#manage-cats'), true);
  assert.deepEqual(env.problems, []);
});
