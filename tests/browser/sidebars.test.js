// UI-ROADMAP stage 4: categories under Personal / My lists / Browse, friendly place names ("Denver, CO"), Manage
// categories, resizable columns (drag, keys, double-click reset, kept per computer), optional channel numbers, quieter
// rows, and the channel menu (right-click, Menu key or Shift+F10) built from the existing actions.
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

test('place names, category sections, Manage categories', async () => {
  assert.deepEqual(await js(() => [placeLabel('CO | Denver'), placeLabel('US | CO | DENVER'), placeLabel('CA | News', true),
    placeLabel('CA | Los Angeles'), placeLabel('UK | News'), placeLabel('Sports')]),
    ['Denver, CO', 'Denver, CO', null, 'Los Angeles, CA', null, null]);
  await js(() => {
    const b = state.channels[0];
    setChannels([{ ...b, name: 'CO | Denver | KMGH ABC 7', group: 'CO | Denver', num: '12' },
      { ...state.channels[1], name: 'IL | Chicago | WMAQ NBC 5', group: 'IL | Chicago', num: '5' },
      { ...state.channels[2], name: 'BBC News', group: 'UK | News', num: '7' }]);
    buildCategories(); lsSet(K.home, 'CO | Denver');
    lsSet('crumbelton_lists', [{ id: 'a1', name: 'Mine', keys: [chKey(state.channels[2])] }]);
    selectCategory('all'); renderCategories();
  });
  const heads = await page.locator('#category-list .cat-sec-h').allTextContents();
  assert.deepEqual(heads.map(s => s.trim()), ['Personal', 'My lists', 'Browse']);
  assert.match(await page.textContent('.category-item.home'), /Denver, CO/);
  assert.ok(await page.locator('.category-item[data-cat="CO | Denver"]').count() + await page.locator('.cat-group').count() > 0);
  // a row shows the name without its place; the place shows on hover
  const row = page.locator('.channel-item:has-text("WMAQ NBC 5")');
  assert.equal((await row.locator('.channel-name').textContent()).trim(), 'WMAQ NBC 5');
  assert.equal(await row.locator('.channel-where').isVisible(), false);
  await row.hover();
  assert.equal(await row.locator('.channel-where').textContent(), 'Chicago, IL');
  // Manage categories opens Choose categories
  assert.equal(await page.isVisible('#manage-cats'), true);
  await page.click('#manage-cats');
  assert.equal(await js(() => document.getElementById('modal-back').classList.contains('open')), true);
  await js(() => closeModal());
});

test('columns resize by drag and keys, within limits, kept per computer, reset', async () => {
  const width = sel => js(s => Math.round(document.querySelector(s).getBoundingClientRect().width), sel);
  assert.equal(await width('.sidebar'), 250);
  const h = await page.locator('.col-resize[data-panel="cats"]').boundingBox();
  await page.mouse.move(h.x + 3, h.y + 200); await page.mouse.down(); await page.mouse.move(h.x + 63, h.y + 200, { steps: 4 }); await page.mouse.up();
  assert.equal(await width('.sidebar'), 310);
  assert.deepEqual(await js(() => lsGet('crumbelton_panel_w')), { cats: 310 });
  await page.mouse.move(h.x + 63, h.y + 200); await page.mouse.down(); await page.mouse.move(h.x + 900, h.y + 200, { steps: 4 }); await page.mouse.up();
  assert.equal(await width('.sidebar'), 420, 'the most');
  await page.focus('.col-resize[data-panel="chans"]');
  const before = await width('.channel-panel'), cur = await js(() => state.current);
  await page.keyboard.press('ArrowRight');
  assert.equal(await width('.channel-panel'), before + 16);
  assert.equal(await js(() => state.current), cur, 'arrow keys on the edge did not change channel');
  await page.keyboard.press('Home');
  assert.equal(await width('.channel-panel'), 340);
  await page.dblclick('.col-resize[data-panel="cats"]');
  assert.equal(await width('.sidebar'), 250);
  assert.deepEqual(await js(() => lsGet('crumbelton_panel_w')), {});
});

test('channel numbers are optional; the playing row is marked', async () => {
  const op = () => js(() => getComputedStyle(document.querySelector('.channel-item .ch-no')).opacity);
  assert.equal(await op(), '0');
  await js(() => toggleChNums());
  await page.waitForTimeout(300);   // it fades in
  assert.equal(await op(), '0.45');
  assert.equal(await js(() => lsGet('crumbelton_ch_nums')), true);
  await js(() => toggleChNums());
});

test('the channel menu: right-click, keys, actions, no link shown', async () => {
  const row = page.locator('.channel-item:has-text("BBC News")');
  await row.click({ button: 'right' });
  assert.equal(await page.isVisible('#ch-menu'), true);
  const items = await page.locator('#ch-menu button').allTextContents();
  for (const t of ['Watch', 'Watch as second channel', 'Add to favourites', 'Add to a list…', 'Record what’s on', 'View schedule', 'Channel information', 'Hide channel'])
    assert.ok(items.includes(t), `${t} in ${items.join(' | ')}`);
  assert.equal(await js(() => document.activeElement.closest('#ch-menu') !== null), true, 'focus moves into the menu');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#ch-menu'), false);
  assert.equal(await js(() => document.activeElement.classList.contains('channel-item')), true, 'focus back on the row');
  // keyboard: Shift+F10 opens it; Add to favourites works like the star
  await page.keyboard.press('Shift+F10');
  assert.equal(await page.isVisible('#ch-menu'), true);
  await page.click('#ch-menu button:has-text("Add to favourites")');
  assert.equal(await js(() => getFavs().has(chKey(state.channels.find(c => c.name === 'BBC News')))), true);
  // Channel information: names and guide, never the stream link
  await row.click({ button: 'right' });
  await page.click('#ch-menu button:has-text("Channel information")');
  const info = await page.textContent('#modal');
  assert.match(info, /BBC News/);
  assert.ok(!/https?:|\/live\//.test(info), 'no link in the information');
  await js(() => closeModal());
  // Watch plays it; a click elsewhere closes an open menu
  await row.click({ button: 'right' });
  await page.click('#ch-menu button:has-text("Watch")');
  await page.waitForFunction(() => state.current && state.current.name === 'BBC News');
  await row.click({ button: 'right' });
  await page.mouse.click(700, 400);
  assert.equal(await page.isVisible('#ch-menu'), false);
  assert.ok(await js(() => getComputedStyle(document.querySelector('.channel-item.active .channel-name'), '::before').content !== 'none'), 'the playing mark');
  await js(() => stopStream());
  assert.deepEqual(errors, []);
});
