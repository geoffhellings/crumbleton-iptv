// Home keeps keyboard focus and scroll position when it redraws itself (RELIABILITY.md stage 5): the minute refresh of
// full Home and of the Home in the empty player. The focused card is found again by what it does (its channel, show or
// recording), not by its position; a card that went leaves focus on its neighbour; focus elsewhere (a menu, a dialog,
// the top bar) is never taken.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1200, height: 520 } }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const focused = () => js(() => {
  const a = document.activeElement;
  return a === document.body || !a ? 'body' : (a.getAttribute('data-click') || a.id || a.tagName) + '|' + (a.dataset.id || '');
});
// Favourites and recent channels in a given order (by name), so cards can be moved and taken away
const setLists = (favs, recent) => js(([f, r]) => {
  const key = n => chKey(state.channels.find(c => c.name === n));
  lsSet(K.favs, f.map(key)); lsSet(K.recent, r.map(key));
}, [favs, recent]);

test('setup: three channels to make cards from, nothing playing', async () => {
  await js(() => { if (state.current) stopStream(); });
  const names = await js(() => state.channels.map(c => c.name));
  assert.ok(names.length >= 3, names.join());
  await setLists(names.slice(0, 3), names.slice(0, 3).reverse());
});

test('full Home: the minute refresh keeps focus on the same card, also after the cards change order', async () => {
  const names = await js(() => state.channels.map(c => c.name).slice(0, 3));
  await js(() => openHome());
  const card = '#home .hm-sec[data-sec="favs"] .hm-card';
  await page.locator(card).nth(2).focus();
  const was = await focused();
  assert.notEqual(was, 'body');
  await js(() => renderHome());
  assert.equal(await focused(), was, 'same card after a refresh');
  // The favourites change order (another screen of this profile, synced): focus follows the card, not the place
  await setLists([names[2], names[0], names[1]], names);
  await js(() => renderHome());
  assert.equal(await focused(), was);
  assert.equal(await page.locator(card).nth(0).evaluate(e => e === document.activeElement), true, 'now first in its row');
  // Keys go on working from there
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator(card).nth(1).evaluate(e => e === document.activeElement), true);
});

test('full Home: a card that goes leaves focus on its neighbour in the same section, never the page', async () => {
  const names = await js(() => state.channels.map(c => c.name).slice(0, 3));
  await setLists(names, names);
  await js(() => renderHome());
  const card = '#home .hm-sec[data-sec="favs"] .hm-card';
  await page.locator(card).nth(2).focus();
  await setLists(names.slice(0, 2), names);
  await js(() => renderHome());
  assert.notEqual(await focused(), 'body');
  assert.equal(await page.locator(card).nth(1).evaluate(e => e === document.activeElement), true, 'the last one left');
  // The whole section goes: focus stays in Home
  await setLists([], names);
  await js(() => renderHome());
  assert.equal(await js(() => document.getElementById('home').contains(document.activeElement)), true);
});

test('full Home: the scroll position is kept', async () => {
  const names = await js(() => state.channels.map(c => c.name).slice(0, 3));
  await setLists(names, names);
  await js(() => renderHome());
  const top = await js(() => { const b = document.getElementById('home-main'); b.scrollTop = 120; return b.scrollTop; });
  assert.ok(top > 0, 'the test needs Home taller than the window');
  await js(() => renderHome());
  assert.equal(await js(() => document.getElementById('home-main').scrollTop), top);
});

test('full Home: focus outside Home (top bar, a dialog) is left alone', async () => {
  await page.focus('#home-btn');
  await js(() => renderHome());
  assert.equal(await js(() => document.activeElement.id), 'home-btn');
  await js(() => openHomeCustomize());
  await page.locator('#modal input[type=checkbox]').first().focus();
  await js(() => renderHome());
  assert.equal(await js(() => document.getElementById('modal').contains(document.activeElement)), true, 'still in the dialog');
  await js(() => { closeModal(); closeHome(); });
});

test('Home in the empty player: the refresh keeps focus by card, not by place', async () => {
  const names = await js(() => state.channels.map(c => c.name).slice(0, 3));
  await setLists(names, names);
  await js(() => renderIdleHome());
  assert.equal(await page.isVisible('#idle-home'), true);
  const card = '#idle-home .hm-sec[data-sec="favs"] .hm-card';
  await page.locator(card).nth(1).focus();
  const was = await focused();
  await setLists([names[1], names[2], names[0]], names);
  await js(() => renderIdleHome());
  assert.equal(await focused(), was, 'the same channel, now in another place');
  assert.equal(await page.locator(card).nth(0).evaluate(e => e === document.activeElement), true);
});

test('no page errors', () => {
  assert.deepEqual(env.problems, []);
});
