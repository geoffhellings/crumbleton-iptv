// The category and channel lists' scrollbars can be grabbed and dragged (owner, 2026-12-18: "almost impossible"):
// they were 3 px wide and the column-resize handle sat on top of them. Headless browsers hide scrollbars, so this
// file asks setup.js to show them.
process.env.SHOW_SCROLLBARS = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 520 } }, { saveAs: 'Scroll' }));
  await page.evaluate(() => {
    const l = [];
    for (let i = 0; i < 80; i++) l.push({ name: 'Chan ' + i, url: location.origin + '/x/' + i + '.ts', group: 'Group ' + (i % 20), num: String(i), logo: '', tvgId: '' });
    setChannels(l); buildCategories(); renderCategories(); selectCategory('all');   // All Channels: More categories is open
  });
  await page.waitForTimeout(400);
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

for (const [list, panel] of [['.channel-list', '.channel-panel'], ['.category-list', '.sidebar']]) {
  test(`${list}: a scrollbar wide enough to grab, clear of the resize handle, and dragging it scrolls`, async () => {
    const r = await page.evaluate(s => {
      const el = document.querySelector(s), b = el.getBoundingClientRect(), y = b.top + 40;
      const at = dx => { const h = document.elementFromPoint(b.right - dx, y); return h.closest('.col-resize') ? 'handle' : h === el ? 'bar' : 'other'; };
      return { scrollable: el.scrollHeight > el.clientHeight, bar: el.offsetWidth - el.clientWidth, at: [3, 6, 9].map(at), edge: at(0.5) };
    }, list);
    assert.equal(r.scrollable, true, 'the list scrolls');
    assert.ok(r.bar >= 10, `scrollbar ${r.bar} px wide`);
    assert.deepEqual(r.at, ['bar', 'bar', 'bar'], 'the scrollbar, not the resize handle, is under the pointer');
    assert.equal(r.edge, 'handle', 'the panel edge still resizes');
    const before = await page.evaluate(p => document.querySelector(p).offsetWidth, panel);
    const box = await page.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.right - 6, y: b.top + 15 }; }, list);
    await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x, box.y + 150, { steps: 5 }); await page.mouse.up();
    assert.ok(await page.evaluate(s => document.querySelector(s).scrollTop, list) > 0, 'dragging the thumb scrolls the list');
    assert.equal(await page.evaluate(p => document.querySelector(p).offsetWidth, panel), before, 'and does not resize the panel');
    await page.evaluate(s => { document.querySelector(s).scrollTop = 0; }, list);
  });
}

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
