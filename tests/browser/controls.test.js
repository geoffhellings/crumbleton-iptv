// Clicks through the player's controls one by one and checks each does what it should. Written
// before the inline handlers (onclick=…) were replaced, so it guards that change and later ones.
// Same fake provider and temp proxy as the smoke test. Run: npm run test:browser
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { saveAs: 'Test playlist' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await page.waitForTimeout(100); }
  return false;
}
const js = (fn, arg) => page.evaluate(fn, arg);
const bodyHas = cls => js(c => document.body.classList.contains(c), cls);
const current = () => js(() => state.current && state.current.name);
const names = () => page.locator('.channel-item .channel-name').allTextContents();
const toastSays = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent), re.source);
const modalOpen = () => js(() => document.getElementById('modal-back').classList.contains('open'));
const streamsInUse = () => js(async () => (await (await fetch('/streams?url=' + encodeURIComponent(state.channels[0].url))).json()).inUse);

test('nothing plays by itself when the player opens (it would take one of the streams)', async () => {
  await page.locator('.channel-item:has-text("KMGH ABC")').first().click();
  assert.ok(await until(() => js(() => !!state.current)));
  await js(() => saveLast());
  assert.ok(await js(() => getLast() && getLast().url), 'the last channel is remembered');
  // stop first and let the server hear it, so no stream is left held for the later tests
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
  assert.ok(await until(async () => (await js(() => fetch('/streams', { cache: 'no-store' }).then(r => r.json()))).inUse === 0, 6000), 'the stream is freed');
  await page.reload();
  await page.locator('.channel-item').first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  assert.equal(await js(() => state.current), null, 'it is not started again');
  assert.equal(await js(() => !!(state.mpegts || state.hls)), false);
  assert.ok(await page.locator('#idle-home .ih-hint').isVisible(), 'the screen asks for a pick (the Home in the empty player)');
});

test('a logo that fails to load falls back to a tile', async () => {
  const box = page.locator('.channel-item:has-text("BBC News") .channel-logo');
  await js(() => selectCategory('all'));
  await page.waitForFunction(() => document.querySelector('.channel-item[data-idx="2"] .channel-logo.tile'));
  assert.equal(await box.locator('img').count(), 0);
});

test('logos load through the proxy, never straight from the logo host', async () => {
  const img = page.locator('.channel-item:has-text("KMGH ABC") .channel-logo img');
  await page.waitForFunction(() => { const i = document.querySelector('.channel-item[data-idx="0"] .channel-logo img'); return i && i.complete && i.naturalWidth === 1; });
  assert.match(await img.getAttribute('src'), /^\/logo\?url=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Flogo-real\.png$/);
  // https:// logos go through the proxy too; data: images (no outside request) stay as they are
  assert.equal(await js(() => logoSrc('https://img.example/a.png')), '/logo?url=https%3A%2F%2Fimg.example%2Fa.png');
  assert.equal(await js(() => logoSrc('data:image/png;base64,AAAA')), 'data:image/png;base64,AAAA');
});

test('text size: Auto scales with the window, the menu picks a size, the page still fits', async () => {
  const zoom = () => js(() => Number(document.documentElement.style.zoom));
  assert.equal(await zoom(), 1);                          // 1280 px wide: laid out 1:1
  await page.setViewportSize({ width: 2000, height: 1000 });
  await page.waitForFunction(() => document.documentElement.style.zoom === '1.39');
  // zoomed, the app still fills the window exactly (no scrolling page)
  assert.ok(await js(() => Math.abs(document.getElementById('app').getBoundingClientRect().bottom * Number(document.documentElement.style.zoom) - innerHeight) < 2
    || Math.abs(document.getElementById('app').getBoundingClientRect().bottom - innerHeight) < 2));
  assert.equal(await js(() => document.documentElement.scrollHeight <= innerHeight + 1), true);
  await page.click('#acct-btn');
  // the four sizes side by side, the one in use pressed
  const pressed = () => js(() => [...document.querySelectorAll('#acct-menu .ts-btns button[aria-pressed="true"]')].map(b => b.dataset.size));
  assert.deepEqual(await pressed(), ['auto']);
  await page.click('#acct-menu .ts-btns button[data-size="larger"]');   // and the menu stays open
  assert.deepEqual(await pressed(), ['larger']);
  assert.ok(await page.locator('#acct-menu').isVisible());
  assert.equal(await zoom(), 1.6);
  assert.equal(await js(() => localStorage.getItem('crumbelton_text_size')), '"larger"');
  await page.click('#acct-menu .ts-btns button[data-size="auto"]');     // back in one click
  assert.deepEqual(await pressed(), ['auto']);
  await page.keyboard.press('Escape'); await page.mouse.click(5, 500);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.documentElement.style.zoom === '1');
});

test('rows: what is on now with a progress bar; category prefixes are set apart', async () => {
  await page.click('.category-item[data-cat="all"]');
  const row = page.locator('.channel-item:has-text("KMGH ABC")');
  assert.equal(await row.locator('.ep-t').textContent(), 'News & Weather');
  const w = await row.locator('.ep-bar i').evaluate(el => parseFloat(el.style.width));
  assert.ok(w > 40 && w < 60, `half-way through the show: ${w}%`);   // the fake guide runs it from -30 to +30 min
  assert.equal(await page.locator('.category-item[data-cat="UK | News"] .cat-pre').textContent(), 'UK');
  assert.equal(await page.locator('.category-item[data-cat="UK | News"] .cat-name').textContent(), 'UKNews');
  assert.equal(await page.locator('.cat-divider').count(), 1);
});

test('categories: pick one, hide one (without opening it), show hidden, filter with Escape', async () => {
  await page.click('.category-item[data-cat="US Locals"]');
  assert.deepEqual(await names(), ['KMGH ABC', 'KUSA NBC']);
  // The hide button sits inside the category row: it must not also select the row
  await page.click('.category-item[data-cat="all"]');
  await page.hover('.category-item[data-cat="UK | News"]');
  await page.click('.category-item[data-cat="UK | News"] .cat-hide');
  assert.equal(await js(() => state.currentCat), 'all');
  assert.equal(await page.locator('.category-item[data-cat="UK | News"]').count(), 0);
  assert.equal(await page.textContent('#hidden-count'), '1 category hidden');
  assert.ok(await page.isVisible('#sidebar-footer'), 'the bar shows once something is hidden');
  assert.equal(await page.textContent('#hidden-toggle'), 'Show them');
  await page.click('#hidden-toggle');
  assert.equal(await page.textContent('#hidden-count'), 'Showing 1 hidden');
  assert.equal(await page.textContent('#hidden-toggle'), 'Hide them');
  assert.equal(await page.locator('.category-item[data-cat="UK | News"]').count(), 1);
  await page.hover('.category-item[data-cat="UK | News"]');
  await page.click('.category-item[data-cat="UK | News"] .cat-hide');   // show it again
  assert.equal(await js(() => getHidden().size), 0);
  // the last one back ends Show them by itself (its bar is gone, so nothing else could)
  assert.equal(await js(() => state.showHidden), false);
  assert.ok(!(await page.isVisible('#hidden-toggle')) && !(await page.isVisible('#hidden-count')), 'no hidden count once nothing is hidden');
  assert.ok(await page.isVisible('#manage-cats'), 'Manage categories stays (UI-ROADMAP stage 4)');
  await page.fill('#cat-filter', 'news');
  assert.equal(await page.locator('.category-item[data-cat="US Locals"]').count(), 0);
  await page.press('#cat-filter', 'Escape');
  assert.equal(await page.inputValue('#cat-filter'), '');
  assert.equal(await page.locator('.category-item[data-cat="US Locals"]').count(), 1);
  // the × clears it with the mouse
  assert.equal(await page.isVisible('#cat-clear'), false);
  await page.fill('#cat-filter', 'uk');
  assert.equal(await page.isVisible('#cat-clear'), true);
  await page.click('#cat-clear');
  assert.equal(await page.inputValue('#cat-filter'), '');
  assert.equal(await page.isVisible('#cat-clear'), false);
  assert.equal(await page.locator('.category-item[data-cat="US Locals"]').count(), 1);
});

test('categories: yours on top, the provider\'s behind More categories; the list starts on your channels, not All Channels', async () => {
  await js(() => { localStorage.setItem('crumbelton_more_cats', 'false'); selectCategory('recent'); });
  assert.equal(await page.isVisible('.cat-more'), true);
  assert.equal(await page.getAttribute('.cat-more', 'aria-expanded'), 'false');
  assert.equal(await page.locator('.category-item[data-cat="all"]').count(), 0, 'All Channels is inside More categories');
  assert.equal(await page.locator('.category-item[data-cat="US Locals"]').count(), 0);
  await page.click('.cat-more');
  assert.equal(await page.getAttribute('.cat-more', 'aria-expanded'), 'true');
  await page.click('.category-item[data-cat="US Locals"]');
  assert.equal(await js(() => state.currentCat), 'US Locals');
  // folding it away while one of its categories is open goes back to your own channels
  await page.click('.cat-more');
  assert.equal(await js(() => state.currentCat), await js(() => startCat()));
  assert.notEqual(await js(() => state.currentCat), 'all');
  // start: home city, else favourites, else recent; All Channels only when there is nothing of yours
  assert.equal(await js(() => { const h = getHome, f = getFavs, r = getRecentChannels;
    getHome = () => ''; getFavs = () => new Set(); getRecentChannels = () => [];
    const none = startCat(); getRecentChannels = r; getFavs = f; getHome = h; return none; }), 'all');
  assert.equal(await js(() => { const h = getHome, f = getFavs; getHome = () => '';
    getFavs = () => new Set([chKey(state.channels[0])]); const v = startCat(); getHome = h; getFavs = f; return v; }), 'favs');
  await js(() => localStorage.setItem('crumbelton_more_cats', 'true'));
  await js(() => { selectCategory('all'); renderCategories(); });
});

test('smart order: pinned on top, regions ranked by use, region headings that fold', async () => {
  assert.equal(await js(() => getSort()), 'smart');   // the default
  const names = () => page.$$eval('#category-list > *', els => els.map(e =>
    e.classList.contains('cat-group') ? '# ' + e.dataset.g : e.classList.contains('cat-sec') ? '= ' + e.textContent
      : e.classList.contains('folded-out') ? '(' + e.dataset.cat + ')' : e.dataset.cat).filter(Boolean));
  const saved = await js(() => {
    const keep = window.__realCats = state.categories;
    state.categories = ['US | Entertainment', 'US | News', 'US | Sports', 'UK | Entertainment', 'UK | News', 'CA | News', 'Kids', 'Movies']
      .map((name, order) => ({ name, order, count: 3 }));
    renderCategories();
    return keep.length;
  });
  assert.ok(saved > 0);
  const fixed = n => n.filter(x => !['home', 'live', 'favs', 'recent', 'all', undefined].includes(x));
  // No plays yet: regions in the provider's order, a lone CA category joins Other
  assert.deepEqual(fixed(await names()), ['# US', 'US | Entertainment', 'US | News', 'US | Sports', '# UK', 'UK | Entertainment', 'UK | News',
    '# ~other', 'CA | News', 'Kids', 'Movies']);
  // Inside a region the prefix is dropped (the heading says it)
  assert.equal(await page.textContent('.category-item[data-cat="US | News"] .cat-name'), 'News');
  // Watching UK News twice: the UK region ranks first (no "Watched most" list in the sidebar: the regions are ranked by use)
  await js(() => { bumpCatPlay('UK | News'); bumpCatPlay('UK | News'); renderCategories(); });
  assert.deepEqual(fixed(await names()), ['# UK', 'UK | Entertainment', 'UK | News', '# US', 'US | Entertainment', 'US | News', 'US | Sports',
    '# ~other', 'CA | News', 'Kids', 'Movies']);
  // Old plays fade: 2 plays 30 days ago count as 1
  assert.ok(Math.abs(await js(() => catScore({ n: 2, t: Date.now() - 30 * 864e5 })) - 1) < 0.01);
  // Pin Movies: it goes to the very top, above "More categories" (so it stays in sight when that is folded), and the pin is shared
  await page.click('.category-item[data-cat="Movies"] .cat-pin');
  assert.deepEqual(fixed(await names()).slice(0, 1), ['Movies']);
  assert.equal(await page.locator('.category-item[data-cat="Movies"]').count(), 1, 'listed once');
  assert.equal(await js(() => document.querySelector('.category-item[data-cat="Movies"]').compareDocumentPosition(document.querySelector('.cat-more')) & Node.DOCUMENT_POSITION_FOLLOWING), 4);
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_cat_pins'))), ['Movies']);
  assert.ok(await js(() => syncKeyList().includes('crumbelton_cat_pins') && syncKeyList().includes('crumbelton_cat_plays')));
  // Fold US with the keyboard: its categories hide and leave the Tab order
  await page.focus('.cat-group[data-g="US"]');
  await page.keyboard.press('Enter');
  assert.equal(await page.getAttribute('.cat-group[data-g="US"]', 'aria-expanded'), 'false');
  assert.equal(await page.isVisible('.category-item[data-cat="US | News"]'), false);
  assert.equal(await page.getAttribute('.category-item[data-cat="US | News"]', 'tabindex'), null);
  assert.equal(await js(() => document.activeElement.dataset.g), 'US');
  await page.click('.cat-group[data-g="US"]');
  assert.equal(await page.isVisible('.category-item[data-cat="US | News"]'), true);
  // Full names, not the provider's codes
  assert.deepEqual(await js(() => [...document.querySelectorAll('.cat-group .cg-name')].map(x => x.textContent)), ['United Kingdom', 'United States', 'Everything else']);
  // Your own order: move "Everything else" up to the top with its arrow; it is kept (and synced) for the profile
  const groups = () => js(() => shownGroups());
  await page.hover('.cat-group[data-g="~other"]');
  await page.click('.cat-group[data-g="~other"] .cg-move[data-d="-1"]');
  assert.deepEqual(await groups(), ['UK', '~other', 'US']);
  await page.hover('.cat-group[data-g="~other"]');
  await page.click('.cat-group[data-g="~other"] .cg-move[data-d="-1"]');
  assert.deepEqual(await groups(), ['~other', 'UK', 'US']);
  assert.equal(await page.getAttribute('.cat-group[data-g="~other"]', 'aria-expanded'), 'true', 'the arrows don’t fold the group');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_group_order'))), ['~other', 'UK', 'US']);
  assert.ok(await js(() => syncKeyList().includes('crumbelton_group_order')));
  // dragging a heading works too: US to the top
  await page.dragAndDrop('.cat-group[data-g="US"]', '.cat-group[data-g="~other"]', { targetPosition: { x: 20, y: 2 } });
  assert.deepEqual(await groups(), ['US', '~other', 'UK']);
  // the guide's category list follows the same order: pinned first, then the named groups (short names inside)
  const guideCats = await js(() => { fillGuideCats(); const sel = document.getElementById('g-cat');
    return { groups: [...sel.querySelectorAll('optgroup')].map(g => g.label),
      pinnedBeforeGroups: [...sel.children].findIndex(x => x.value === 'Movies') < [...sel.children].findIndex(x => x.tagName === 'OPTGROUP'),
      shortInGroup: [...sel.querySelectorAll('optgroup[label="United States"] option')].every(o => !o.textContent.includes('|')) }; });
  assert.deepEqual(guideCats.groups, ['More categories', 'United States', 'Everything else', 'United Kingdom']);
  assert.ok(guideCats.pinnedBeforeGroups, 'the pinned category comes before the groups');
  assert.ok(guideCats.shortInGroup, 'names inside a region drop the region');
  await js(() => localStorage.removeItem('crumbelton_group_order'));
  // Unpin, forget, put the real categories back
  await page.click('.category-item[data-cat="Movies"] .cat-pin');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_cat_pins'))), []);
  await js(() => { localStorage.removeItem('crumbelton_cat_plays'); state.categories = window.__realCats; renderCategories(); });
  assert.equal(await page.locator('.category-item[data-cat="US Locals"]').count(), 1);
});

test('sort menu opens and a choice is saved', async () => {
  await page.click('.sort-btn');
  assert.ok(await js(() => document.getElementById('sort-dropdown').classList.contains('open')));
  await page.click('.sort-option[data-sort="az"]');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_sort'))), 'az');
  assert.ok(!(await js(() => document.getElementById('sort-dropdown').classList.contains('open'))));
});

test('search: every category by default, Category narrows it, "search all" widens it again, Escape clears', async () => {
  await page.click('.category-item[data-cat="UK | News"]');
  await page.fill('#search-input', 'KMGH');
  assert.equal(await js(() => state.searchAll), true);
  await page.locator('.channel-item:has-text("KMGH ABC")').waitFor();
  await page.click('#scope-cat');
  const link = page.locator('a:has-text("search all")');
  await link.waitFor();
  await link.click();
  assert.equal(await js(() => state.searchAll), true);
  assert.deepEqual(await names(), ['KMGH ABC']);
  await page.click('#scope-cat');
  assert.equal(await js(() => state.searchAll), false);
  await page.click('#scope-all');
  await page.press('#search-input', 'Escape');
  assert.equal(await page.inputValue('#search-input'), '');
  await page.click('.category-item[data-cat="all"]');
});

test('favourites: the star adds without playing, Favourites lists them, drag reorders', async () => {
  await page.click('.channel-item:has-text("KUSA NBC") .fav-btn');
  await page.click('.channel-item:has-text("KMGH ABC") .fav-btn');
  assert.equal(await current(), null);   // the star sits in the row: it must not play the channel
  await page.click('.category-item[data-cat="favs"]');
  assert.deepEqual(await names(), ['KUSA NBC', 'KMGH ABC']);
  await page.dragAndDrop('.channel-item:has-text("KMGH ABC")', '.channel-item:has-text("KUSA NBC")', { targetPosition: { x: 20, y: 3 } });
  assert.deepEqual(await names(), ['KMGH ABC', 'KUSA NBC']);
  await page.click('.category-item[data-cat="all"]');
});

test('home city: pick with Enter, edit button opens the picker without selecting, Clear', async () => {
  await page.click('.category-item.home-set');
  await page.fill('#home-input', 'KMGH');
  await page.press('#home-input', 'Enter');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_home'))), 'KMGH');
  assert.equal(await js(() => state.currentCat), 'home');
  await page.click('.category-item[data-cat="all"]');
  await page.hover('.category-item[data-cat="home"]');
  await page.click('.category-item[data-cat="home"] .cat-hide');
  assert.ok(await modalOpen());
  assert.equal(await js(() => state.currentCat), 'all');
  await page.click('#modal button:has-text("Clear")');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_home'))), '');
});

test('playback controls: play, next, previous, last, mute, volume, stop', async () => {
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  await page.click('.ctrl-btn.ch[data-tip^="Next"]');
  assert.equal(await current(), 'KUSA NBC');
  await page.click('.ctrl-btn.ch[data-tip^="Previous"]');
  assert.equal(await current(), 'KMGH ABC');
  await page.click('#ctrl-more'); await page.click('#more-pop button:has-text("Last channel")');   // Last moved into More (UI-ROADMAP stage 6)
  assert.equal(await current(), 'KUSA NBC');
  // one mute control on big screens: the speaker by the slider (phones show a separate button)
  assert.equal(await page.isVisible('#ctrl-mute'), false);
  await page.click('#vol-icon');
  assert.equal(await js(() => document.getElementById('video-el').muted), true);
  await page.click('#vol-icon');
  assert.equal(await js(() => document.getElementById('video-el').muted), false);
  await page.locator('#vol-slider').fill('30');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_volume'))), 30);
  await page.click('#ctrl-fav');
  assert.ok(await js(() => [...getFavs()].length === 1));
  await page.click('#now-fav');
  assert.ok(await js(() => [...getFavs()].length === 2));
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
  assert.equal(await current(), null);
});

// The buffer setting, the info panel's tools and the layout menu sit in the info panel and the controls, which show only
// while something plays (UI-ROADMAP stage 3): play a channel for these three, stop it after.
test('buffer setting is saved', async () => {
  await page.locator('.channel-item:has-text("KMGH ABC")').first().click();
  assert.ok(await until(() => js(() => !!state.current)));
  await page.selectOption('#buf-select', 'low');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_buffer'))), 'low');
  await page.selectOption('#buf-select', 'high');
});

test('panels: collapse and reopen categories, channels and info; info auto-hide', async () => {
  for (const [which, cls, title] of [['cats', 'hide-cats', 'Collapse categories'], ['chans', 'hide-chans', 'Collapse channel list']]) {
    await page.click(`button[title="${title}"]`);
    assert.ok(await bodyHas(cls), `${which} did not collapse`);
    await page.click(`.rail-${which}`);
    assert.ok(!(await bodyHas(cls)), `${which} did not reopen`);
  }
  await page.click('button[title="Hide this panel"]');
  assert.ok(await bodyHas('hide-info'));
  await page.click('.info-tab');
  assert.ok(!(await bodyHas('hide-info')));
  await page.click('#info-auto-btn');
  assert.ok(await bodyHas('info-auto'));
  await page.click('#info-auto-btn');
  assert.ok(!(await bodyHas('info-auto')));
});

test('layout menu: opens, a click inside keeps it open, Theater and Browse switch', async () => {
  await page.click('#ctrl-layout');
  assert.ok(await js(() => document.getElementById('layout-pop').classList.contains('open')));
  await page.click('#layout-pop', { position: { x: 3, y: 3 } });
  assert.ok(await js(() => document.getElementById('layout-pop').classList.contains('open')), 'a click inside closed it');
  await page.click('#layout-pop button[data-mode="theater"]');
  assert.ok(await bodyHas('fill-window'));
  assert.ok(!(await js(() => document.getElementById('layout-pop').classList.contains('open'))));
  await page.evaluate(() => setViewMode('browse'));
  await page.click('#ctrl-layout');
  await page.click('#layout-pop button[data-mode="watch"]');
  assert.ok(await bodyHas('hide-cats') && await bodyHas('hide-chans'));
  await page.click('#ctrl-layout');
  await page.click('#layout-pop button[data-mode="browse"]');
  assert.ok(!(await bodyHas('hide-cats')) && !(await bodyHas('fill-window')));
  await js(() => stopStream());
  assert.ok(await until(async () => (await js(() => fetch('/streams', { cache: 'no-store' }).then(r => r.json()))).inUse === 0, 6000), 'the stream is freed');
});

test('guide: scroll buttons, category picker, Now panel bell, reminders list, close', async () => {
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-prog').first().waitFor({ timeout: 15000 });
  // Rows carry the logo; the show on now is filled up to now and says how long is left; the time is marked in the header
  const g = await js(() => {
    const row = [...document.querySelectorAll('#g-scroll .g-row')].find(r => r.querySelector('.g-name').textContent === 'KMGH ABC');
    const now = row.querySelector('.g-prog.now');
    return { logo: !!row.querySelector('.g-ch .g-logo'), playing: row.classList.contains('playing'), fill: now && parseFloat(now.querySelector('.g-fill').style.width),
      width: now && now.offsetWidth, left: now && now.querySelector('.g-tm').textContent, tag: document.querySelector('#g-scroll .g-nowtag').textContent,
      sticky: getComputedStyle(row.querySelector('.g-in')).position };
  });
  assert.ok(g.logo && g.playing, 'logo shown, playing row marked');
  assert.ok(g.fill > 0 && g.fill < g.width, `fill ${g.fill} of ${g.width}px`);
  assert.match(g.left, /min left$/);
  assert.match(g.tag, /\d:\d\d/);
  assert.equal(g.sticky, 'sticky');   // titles stay in view when a show started off to the left
  const left0 = await js(() => document.getElementById('g-scroll').scrollLeft);
  await page.click('#guide button:has-text("Later")');
  await page.waitForFunction(l => document.getElementById('g-scroll').scrollLeft > l, left0);
  await page.click('#guide button:has-text("Now")');
  await page.selectOption('#g-cat', 'US Locals');
  assert.equal(await js(() => state.currentCat), 'US Locals');
  // Hours shown: 2 hours makes each minute wider than 4 hours, and it is kept for this screen
  const px4 = await js(() => pxMin());
  await js(() => toggleGuideOpts(true));   // these sit in View options (UI-ROADMAP stage 5)
  await page.selectOption('#g-hours', '2');
  const px2 = await js(() => pxMin());
  assert.ok(Math.abs(px2 / px4 - 2) < 0.05, `2 h is twice as wide per minute: ${px4} → ${px2}`);
  assert.equal(await js(() => localStorage.getItem('crumbelton_guide_hours')), '2');
  await page.selectOption('#g-hours', '4');
  // Quality badges come from the name's tags
  assert.deepEqual(await js(() => [nameBadges('Sky Sports 4K 50FPS'), nameBadges('US: ABC FHD'), nameBadges('KMGH ABC'), nameBadges('BBC One HD HEVC')]),
    [['4K', '50FPS'], ['FHD'], [], ['HD', 'HEVC']]);
  assert.deepEqual(await js(() => ['Sky Sports 4K 50FPS', 'US: ABC FHD', 'BBC One HD (HEVC)', 'HD Movies', 'KMGH ABC'].map(nameWithoutTags)),
    ['Sky Sports', 'US: ABC', 'BBC One', 'Movies', 'KMGH ABC']);
  // The star on a guide row: a favourite (and does not start playing the channel)
  const star = page.locator('#g-scroll .g-row:has(.g-name:text-is("KUSA NBC")) .g-fav');
  const wasFav = await star.evaluate(b => b.classList.contains('active'));
  await star.click();
  assert.ok(await js(() => document.getElementById('guide').classList.contains('open')), 'still in the guide');
  assert.equal(await js(() => state.current.name), 'KMGH ABC', 'still playing KMGH');
  assert.equal(await page.locator('#g-scroll .g-row:has(.g-name:text-is("KUSA NBC")) .g-fav').evaluate(b => b.classList.contains('active')), !wasFav);
  await page.locator('#g-scroll .g-row:has(.g-name:text-is("KUSA NBC")) .g-fav').click();
  assert.equal(await page.locator('#g-scroll .g-row:has(.g-name:text-is("KUSA NBC")) .g-fav').evaluate(b => b.classList.contains('active')), wasFav);
  await page.click('#guide .g-back');
  assert.ok(!(await js(() => document.getElementById('guide').classList.contains('open'))));
  // the bell next to "Next" in the Now panel
  // the record dot next to "Next": records the show to come, again cancels
  const recNext = page.locator('#guide-next .rec-btn');
  await recNext.waitFor();
  await recNext.click();
  await toastSays(/^Will record Later Show/);
  await page.waitForSelector('#guide-next .rec-btn.on');
  await page.click('#guide-next .rec-btn');
  await toastSays(/^Recording cancelled: Later Show/);
  await page.waitForSelector('#guide-next .rec-btn:not(.on)');
  const bell = page.locator('#guide-next .remind-btn:not(.rec-btn)');
  await bell.waitFor();
  await bell.click();
  await toastSays(/^Reminder set/);
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Reminders")');
  await page.click('#rem-list button:has-text("Cancel")');
  await toastSays(/^Reminder cancelled/);
  assert.equal(await page.locator('#rem-list .rem-row').count(), 0);
  await page.click('#modal button:has-text("Close")');
  assert.ok(!(await modalOpen()));
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
});

test('your channels: hide one from the list and the guide; search still finds it; Settings shows it again', async () => {
  await page.click('.category-item[data-cat="all"]');
  assert.ok((await names()).includes('KUSA NBC'));
  await page.hover('.channel-item:has-text("KUSA NBC")');
  await page.click('.channel-item:has-text("KUSA NBC") .hide-btn');
  assert.equal(await current(), null, 'the eye does not play the channel');
  await toastSays(/KUSA NBC hidden/);
  assert.ok(!(await names()).includes('KUSA NBC'), 'gone from All');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_hidden_ch')).length), 1);
  // a search still finds it, marked hidden
  await page.fill('#search-input', 'KUSA');
  await page.waitForSelector('.channel-item:has-text("KUSA NBC") .badge.b-hidden');
  await page.press('#search-input', 'Escape');
  // the guide leaves it out too, and its own eye hides a channel there
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-row').first().waitFor();
  assert.equal(await page.locator('#g-scroll .g-row:has(.g-name:text-is("KUSA NBC"))').count(), 0);
  await page.hover('#g-scroll .g-row:has(.g-name:text-is("KMGH ABC")) .g-ch');
  await page.click('#g-scroll .g-row:has(.g-name:text-is("KMGH ABC")) .g-hide');
  assert.ok(await js(() => document.getElementById('guide').classList.contains('open')), 'still in the guide');
  assert.equal(await page.locator('#g-scroll .g-row:has(.g-name:text-is("KMGH ABC"))').count(), 0);
  await page.click('#guide .g-back');
  // Settings → Your channels lists both; "Show again" brings each back
  await js(() => openSettings('mine'));
  await page.waitForSelector('#set-mine-body .hid-row');
  assert.equal(await page.locator('#set-mine-body .hid-row').count(), 2);
  await page.click('#set-mine-body .hid-row:has-text("KUSA NBC") button');
  await page.click('#set-mine-body .hid-row:has-text("KMGH ABC") button');
  assert.equal(await page.locator('#set-mine-body .hid-row').count(), 0);
  await js(() => closeSettings());
  const back = await names();
  assert.ok(back.includes('KUSA NBC') && back.includes('KMGH ABC'), 'both back in All');
});

test('channel order: Most watched puts the channel you watch first; A → Z; Favourites keep your own order', async () => {
  await page.click('.category-item[data-cat="all"]');
  const provider = await names();
  const last = provider[provider.length - 1];
  await js(n => { const ch = state.channels.find(c => c.name === n); bumpChPlay(chKey(ch)); bumpChPlay(chKey(ch)); }, last);
  await page.click('#ch-sort-btn');
  await page.click('#ch-sort-dd .sort-option[data-chsort="watched"]');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_ch_sort'))), 'watched');
  const watched = await names();
  assert.equal(watched[0], last, 'the watched channel comes first');
  assert.deepEqual(watched.slice(1), provider.filter(n => n !== last), 'the rest keep the provider order');
  await page.click('#ch-sort-btn');
  await page.click('#ch-sort-dd .sort-option[data-chsort="az"]');
  const az = await names();
  const expect = await js(list => [...list].sort((a, b) => normalize(nameWithoutTags(a)).localeCompare(normalize(nameWithoutTags(b)))), provider);
  assert.deepEqual(az, expect);
  // Favourites: the order you dragged them into stays, whatever the sort
  await page.click('.category-item[data-cat="favs"]');
  const favOrder = await js(() => favChannels().map(c => c.name));
  assert.deepEqual(await names(), favOrder);
  // the guide's Order picker is the same setting
  await page.click('.category-item[data-cat="all"]');
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-row').first().waitFor();
  assert.equal(await page.inputValue('#g-sort'), 'az');
  await js(() => toggleGuideOpts(true));   // these sit in View options (UI-ROADMAP stage 5)
  await page.selectOption('#g-sort', 'provider');
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_ch_sort'))), 'provider');
  await page.click('#guide .g-back');
  assert.deepEqual(await names(), provider);
});

test('show card: a show on now offers Watch (Enter plays); a past one only its details; the channel name still plays at once', async () => {
  await page.click('.category-item[data-cat="all"]');
  await page.click('.guide-btn');
  const nowShow = page.locator('#g-scroll .g-row:has(.g-name:text-is("KMGH ABC")) .g-prog.now');
  await nowShow.waitFor({ timeout: 15000 });
  await nowShow.click();
  await page.waitForSelector('#modal .sc-watch');
  assert.equal(await current(), null, 'clicking the show opens its card, it does not play yet');
  const card = await js(() => ({ text: document.getElementById('modal').textContent, focus: document.activeElement.classList.contains('sc-watch') }));
  assert.match(card.text, /On now/);
  assert.match(card.text, /min left/);
  assert.match(card.text, /\bRecord\b(?! series)/);
  assert.ok(card.focus, 'Watch has the focus');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  assert.ok(!(await js(() => document.getElementById('guide').classList.contains('open'))), 'Watch closes the guide');
  // a show that has ended (the test guide keeps none in view, so open its card directly)
  await js(() => { const ch = state.channels.find(c => c.name === 'KUSA NBC'), t = Date.now() / 1000; openShowCard(ch, [t - 7200, t - 3600, 'Earlier Show'], t); });
  const past = await js(() => document.getElementById('modal').textContent);
  assert.match(past, /ended/);
  assert.doesNotMatch(past, /\bRecord\b(?! series)|Remind me/);
  await page.click('#modal button:has-text("Close")');
  // the channel name in the guide still plays straight away
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch:has(.g-name:text-is("KUSA NBC"))').click();
  await page.waitForFunction(() => state.current && state.current.name === 'KUSA NBC');
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
});

test('guide with video: categories left, details and video on top, the timeline below; a channel plays without closing the guide', async () => {
  await js(() => { setViewMode('browse'); selectCategory('all'); localStorage.removeItem('crumbelton_guide_view'); });   // earlier tests may leave Theater or Watch on
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch').first().waitFor({ timeout: 15000 });
  // nothing playing: the full guide (an empty video and details panel would only take room); the button looks pressed
  assert.ok(!(await bodyHas('gp')), 'nothing playing: the full guide');
  assert.equal(await page.getAttribute('#guide-btn', 'aria-pressed'), 'true');
  // the Guide button closes it again
  await page.click('.guide-btn');
  assert.equal(await js(() => document.getElementById('guide').classList.contains('open')), false);
  assert.equal(await page.getAttribute('#guide-btn', 'aria-pressed'), 'false');
  await js(() => playChannel(state.channels.find(c => c.name === 'KUSA NBC').idx));
  await page.waitForFunction(() => state.current && state.current.name === 'KUSA NBC');
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch').first().waitFor({ timeout: 15000 });
  assert.ok(await bodyHas('gp'), 'something playing: the guide opens with video by default');
  assert.ok(await js(() => document.getElementById('g-view').classList.contains('on')));
  const box = sel => page.locator(sel).boundingBox();
  const [side, detail, video, grid] = [await box('.sidebar'), await box('#gp-detail'), await box('#player-main'), await box('#guide')];
  assert.ok(side && side.width > 150, 'categories show on the left');
  assert.equal(await page.locator('.channel-panel').isVisible(), false, 'the channel list makes way for the guide');
  assert.ok(detail.x >= side.x + side.width - 1 && video.x > detail.x, 'details left of the video');
  assert.ok(grid.y >= video.y + video.height - 2, 'the timeline sits below the video');
  assert.ok(Math.abs(video.width / video.height - 16 / 9) < 0.05, 'the video keeps its shape');

  await page.locator('#g-scroll .g-ch:has(.g-name:text-is("KMGH ABC"))').click();
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  assert.ok(await js(() => document.getElementById('guide').classList.contains('open')), 'the guide stays open');
  await page.waitForFunction(() => /KMGH ABC/.test(document.getElementById('gp-detail').textContent) && /Playing/.test(document.getElementById('gp-detail').textContent));
  await page.waitForSelector('#g-scroll .g-row.playing .g-name:text-is("KMGH ABC")');

  // a show still to come: its details in the panel (no pop-up), nothing else starts playing
  const later = page.locator('#g-scroll .g-prog', { hasText: 'Later Show' }).first();
  await later.click();
  await page.waitForFunction(() => /Later Show/.test(document.getElementById('gp-detail').textContent));
  assert.ok(!(await modalOpen()), 'no pop-up');
  assert.match(await page.locator('#gp-detail').textContent(), /Remind me/);
  assert.equal(await current(), 'KMGH ABC');
  await page.click('#gp-detail .gp-back');
  await page.waitForFunction(() => /Playing/.test(document.getElementById('gp-detail').textContent));

  // the playing channel again: the guide closes and it keeps playing
  await page.locator('#g-scroll .g-ch:has(.g-name:text-is("KMGH ABC"))').click();
  assert.ok(!(await js(() => document.getElementById('guide').classList.contains('open'))));
  assert.ok(!(await bodyHas('gp')));
  assert.equal(await current(), 'KMGH ABC');
  assert.ok(!(await js(() => document.body.classList.contains('gp'))), 'the usual layout is back');

  // remembered on this screen; off again goes back to the full guide
  await page.click('.guide-btn');
  assert.ok(await bodyHas('gp'));
  await js(() => toggleGuideOpts(true));   // these sit in View options (UI-ROADMAP stage 5)
  await page.click('#g-view');
  assert.ok(!(await bodyHas('gp')));
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_guide_view'))), 'full');
  await page.click('#guide .g-back');
  await page.click('.guide-btn');
  assert.ok(!(await bodyHas('gp')), 'the full guide is remembered too');
  await page.click('#guide .g-back');
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
});

test('third walk-through: recordings match names the server cleaned, Esc closes a menu before it stops, Space on the playing row pauses', async () => {
  // the server keeps "CO Denver CBS KCNC" / "NCIS New York" (no | or :); the player must still find them
  const match = await js(() => {
    const saved = state.recs, savedSeries = state.series;
    const s = 1797386400;
    state.recs = [{ id: 'bbbbbbbbbb', ch: 'CO Denver CBS KCNC', title: 'NCIS New York', status: 'scheduled', showStart: s * 1000, start: s * 1000 - 60000 }];
    state.series = [{ id: 'cccccccccc', ch: 'CO Denver CBS KCNC', title: 'NCIS New York' }];
    const ch = { name: 'CO | Denver | CBS KCNC' };
    const r = { rec: !!recFor(ch, s), other: !!recFor({ name: 'CO | Denver | ABC KMGH' }, s), series: !!seriesFor(ch, 'NCIS: New York') };
    state.recs = saved; state.series = savedSeries;
    return r;
  });
  assert.deepEqual(match, { rec: true, other: false, series: true });
  // a partial home city that fits one city is saved as that city; one that fits several stays as typed
  const homes = await js(() => {
    const before = getHome(), real = homeCandidates, out = [];
    window.homeCandidates = () => ['CO | Denver', 'CA | San Diego', 'CA | San Jose', 'TX | Austin'];
    for (const v of ['Denv', 'san', 'TX | Austin', 'Nowhere']) { saveHome(v); out.push(getHome()); }
    window.homeCandidates = real; saveHome(before || '');
    return out;
  });
  assert.deepEqual(homes, ['CO | Denver', 'san', 'TX | Austin', 'Nowhere']);
  // "SD |" before a city is South Dakota, not standard definition
  assert.deepEqual(await js(() => [nameBadges('SD | Rapid City | ABC KOTA'), shortName(nameWithoutTags('SD | Rapid City | ABC KOTA')),
    nameBadges('SD | Rapid City | NBC KNBN HD'), shortName(nameWithoutTags('SD | Rapid City | NBC KNBN HD')), nameBadges('Sky Sports SD'), nameWithoutTags('UK | Sky Sports FHD')]),
    [[], 'ABC KOTA', ['HD'], 'NBC KNBN', ['SD'], 'UK | Sky Sports']);

  await page.locator('.channel-item:has-text("KMGH ABC")').first().click();
  assert.ok(await until(() => js(() => !!state.current && !!state.tsid)), 'plays');
  // the click leaves the focus on the playing row: Space pauses it rather than starting the channel again
  assert.ok(await js(() => document.activeElement && document.activeElement.classList.contains('channel-item')));
  const tsid = await js(() => { window._pauses = 0; window._realPause = togglePause; window.togglePause = () => { window._pauses++; }; return state.tsid; });
  await page.keyboard.press(' ');
  const after = await js(() => { const r = { pauses: window._pauses, tsid: state.tsid }; window.togglePause = window._realPause; return r; });
  assert.deepEqual(after, { pauses: 1, tsid }, 'Space paused, the channel was not started again');

  // Esc with the sort menu open closes the menu and leaves the channel playing
  await page.click('#ch-sort-btn');
  assert.ok(await js(() => document.getElementById('ch-sort-dd').classList.contains('open')));
  await page.keyboard.press('Escape');
  assert.equal(await js(() => document.getElementById('ch-sort-dd').classList.contains('open')), false, 'menu closed');
  assert.ok(await js(() => !!state.current), 'still playing');
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.ok(await until(async () => (await js(() => fetch('/streams', { cache: 'no-store' }).then(r => r.json()))).inUse === 0, 6000), 'the stream is freed');
});

test('newcomer fixes: search matches word starts and later shows, a category click ends a search of all, a clear button, the first-visit city question', async () => {
  // a word typed must start a word: "ncis" is not inside "Francisco", "ice" not inside "Nice"
  assert.deepEqual(await js(() => [matchesAll('ca | san francisco | abc kgo', 'ncis'), matchesAll('ncis: new york', 'ncis'),
    matchesAll('monaco vs nice', 'ice'), matchesAll('figure skating: ice dance', 'ice'), matchesAll('kmgh abc', 'km ab')]),
    [false, true, false, true, true]);
  // a show further ahead in the guide is found and shown with its day and time
  const later = await js(() => {
    const ch = state.channels.find(c => c.name === 'KMGH ABC'), t = Date.now() / 1000, real = epgList;
    const list = [[t - 600, t + 600, 'News'], [t + 600, t + 1800, 'Weather'], [t + 86400, t + 90000, 'Figure Skating: Grand Prix']];
    window.epgList = c => c === ch ? list : null;
    state.channels.forEach(c => { c._showAt = -1; c._laterAt = -1; c._gtAt = -1; });
    selectCategory('all');
    const el = document.getElementById('search-input'); el.value = 'skating'; applyFilter();
    const out = { names: state.filtered.map(c => c.name), line: showHitLine(ch), hint: document.querySelector('.search-hint') && document.querySelector('.search-hint').textContent };
    window.epgList = real;
    state.channels.forEach(c => { c._showAt = -1; c._laterAt = -1; c._gtAt = -1; });
    return out;
  });
  assert.deepEqual(later.names, ['KMGH ABC']);
  assert.match(later.line, /^Tomorrow .*: Figure Skating: Grand Prix$/);
  assert.match(later.hint || '', /found by shows in the guide/);
  // the clear button shows while there is a search, and clears it
  assert.equal(await page.locator('#search-clear').isVisible(), true);
  await page.click('#search-clear');
  assert.equal(await page.inputValue('#search-input'), '');
  assert.equal(await page.locator('#search-clear').isVisible(), false);
  // a search of every category ends when a category is picked; a search narrowed to a category stays
  await page.fill('#search-input', 'KMGH');
  await page.click('.category-item[data-cat="UK | News"]');
  assert.equal(await page.inputValue('#search-input'), '');
  await page.click('#scope-cat');
  await page.fill('#search-input', 'zzzz');
  await page.locator('.empty-state:has-text("Nothing here matches")').waitFor();
  await page.click('.category-item[data-cat="all"]');
  assert.equal(await page.inputValue('#search-input'), 'zzzz');
  await page.click('.empty-btn:has-text("Clear search")');
  assert.equal(await page.inputValue('#search-input'), '');
  // first visit: a profile with no home city is asked once; "Not now" leaves a hint
  const ask = await js(() => {
    const real = homeCandidates, home = getHome();
    window.homeCandidates = () => ['IL | Chicago', 'TX | Austin'];
    lsSet(K.home, ''); lsSet('crumbelton_home_asked', []);
    const first = askHomeOnce();
    const title = document.querySelector('#modal h3').textContent, btn = [...document.querySelectorAll('#modal button')].map(b => b.textContent);
    firstHomeLater();
    const again = askHomeOnce();
    window.homeCandidates = real; lsSet(K.home, home);
    return { first, title, btn, again };
  });
  assert.equal(ask.first, true);
  assert.match(ask.title, /Where do you live/);
  assert.deepEqual(ask.btn, ['Not now', 'Save']);
  assert.equal(ask.again, false, 'asked only once');
  await toastSays(/Set home city/);
  assert.equal(await modalOpen(), false);
});

test('guide: Find a show lists matching shows on every channel, soonest first; a pick opens its card; Esc closes the list before the guide', async () => {
  await js(() => { closeModal(); selectCategory('UK | News'); openGuide(); });   // a category without KMGH: the search still covers every channel
  assert.ok(await until(() => js(() => !!epg.ch)));
  await page.fill('#g-find', 'news');
  await page.locator('#g-found.open .gf-row').first().waitFor();
  const rows = await page.locator('#g-found .gf-row').evaluateAll(els => els.map(e => [e.querySelector('.gf-when').textContent.trim(), e.querySelector('.gf-title').textContent.trim(), e.querySelector('.gf-ch').textContent.trim()]));
  assert.deepEqual(rows, [['On now', 'News & Weather', 'KMGH ABC']]);
  assert.match(await page.textContent('#g-found .gf-head'), /^1 show /);
  // two letters: nothing yet; letters inside a word ("ews" in News) don't count
  await page.fill('#g-find', 'ne');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#g-found.open').count(), 0);
  await page.fill('#g-find', 'ews');
  await page.locator('#g-found .gf-head:has-text("No show in the guide matches")').waitFor();
  // Esc closes the list, a second Esc the guide
  await page.press('#g-find', 'Escape');
  assert.equal(await page.locator('#g-found.open').count(), 0);
  assert.equal(await js(() => document.getElementById('guide').classList.contains('open')), true);
  // a pick opens the show's card (Remind me for a later show)
  await page.fill('#g-find', 'later show');
  await page.locator('#g-found .gf-row').first().waitFor();
  await page.press('#g-find', 'ArrowDown');
  assert.equal(await js(() => document.activeElement.classList.contains('gf-row')), true);
  await page.keyboard.press('Enter');
  await page.locator('#modal:has-text("Later Show")').waitFor();
  assert.equal(await page.locator('#modal button:has-text("Remind me")').count(), 1);
  assert.equal(await page.locator('#g-found.open').count(), 0);
  // the same show at the same time on several channels is one row, on your favourite copy, with "+N channels"
  const merged = await js(() => {
    const real = epgList, t = Math.floor(Date.now() / 1000) + 7200, chs = state.channels.slice(0, 3), favs = lsGet(K.favs, []);
    window.epgList = c => chs.includes(c) ? [[t, t + 3600, 'NCIS: New York']] : null;
    state.channels.forEach(c => { c._gtAt = -1; });
    lsSet(K.favs, [chKey(chs[2])]);
    const f = findShows('ncis');
    window.epgList = real; lsSet(K.favs, favs); state.channels.forEach(c => { c._gtAt = -1; });
    return f.map(x => [x.ch === chs[2], x.more]);
  });
  assert.deepEqual(merged, [[true, 2]]);
  await js(() => { closeModal(); closeGuide(); selectCategory('all'); });
});

test('BYU walk-through: the logo goes home; Find a show lists events known only by their channel name; the provider address is for managers', async () => {
  // the logo: guide, menu and search closed, back to All Channels (no home city here)
  await js(() => selectCategory('UK | News'));
  await page.fill('#search-input', 'bbc');
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch').first().waitFor();
  await page.click('.topbar-logo');
  assert.deepEqual(await js(() => [document.getElementById('guide').classList.contains('open'), document.getElementById('search-input').value, state.currentCat,
    document.getElementById('guide-btn').getAttribute('aria-pressed')]), [false, '', await js(() => startCat()), 'false']);
  // an event slot with no guide, its time only in the name: Find a show lists it, and a pick opens its card
  await js(() => { const c = state.channels.find(x => x.name === 'BBC News'); c._ev = { start: Date.now() + 26 * 3600e3, match: '' }; });
  await page.click('.guide-btn');
  await page.fill('#g-find', 'bbc news');
  await page.locator('#g-found .gf-row').first().waitFor();
  assert.match(await page.textContent('#g-found .gf-when'), /^(Tomorrow|[A-Z][a-z]{2}) /);
  await page.click('#g-found .gf-row');
  await page.locator('#modal:has-text("BBC News") button:has-text("Remind me")').waitFor();
  await js(() => { closeModal(); closeGuide(); state.channels.find(x => x.name === 'BBC News')._ev = null; });
  // the account menu shows the provider's address only to someone who manages the logins
  await js(() => document.body.classList.add('no-manage'));
  await page.click('#acct-btn');
  assert.equal(await page.isVisible('#acct-host'), false);
  assert.equal(await page.isVisible('#channel-count-top'), true);
  await page.click('#acct-btn');
  await js(() => document.body.classList.remove('no-manage'));  // a provider's heading rows aren't channels
  assert.deepEqual(await js(() => ['▼•●• Kids Channels OnePlay •●• ▼', '##### USA #####', '== UK ==', 'KMGH ABC', 'A-Team', '★★ Stars', 'UK | Sky ★'].map(isDivider)),
    [true, true, true, false, false, false, false]);
});

test('Simple view: the menu switch; fewer buttons (More shows the rest); plainer names; search shows your channels first; guide Options', async () => {
  await js(() => { stopStream(); selectCategory('all'); localStorage.removeItem('crumbelton_simple'); });
  assert.equal(await js(() => document.body.classList.contains('simple')), false, 'off unless the profile or this switch says so');
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Simple view")');
  assert.equal(await page.textContent('#acct-simple-val'), 'On');
  assert.equal(await js(() => [document.body.classList.contains('simple'), JSON.parse(localStorage.getItem('crumbelton_simple'))].join()), 'true,true');
  assert.equal(await page.isVisible('#acct-menu button:has-text("Keyboard shortcuts")'), false);
  assert.equal(await page.isVisible('#settings-btn'), true, 'whoever manages the service still has Settings');
  await js(() => document.body.classList.add('no-manage'));
  assert.equal(await page.isVisible('#settings-btn'), false, 'a viewer has everything in this menu');
  await js(() => document.body.classList.remove('no-manage'));
  await page.keyboard.press('Escape'); await page.mouse.click(900, 300);
  // a plain hint on the empty picture; fewer buttons, the rest behind More
  assert.match(await page.textContent('#player-idle'), /Click a channel on the left to watch it/);
  await page.click('.channel-item:has-text("KUSA NBC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KUSA NBC');
  await js(() => showUi());
  for (const id of ['#ctrl-two', '#ctrl-pip', '#ctrl-last', '#ctrl-layout']) assert.equal(await page.isVisible(id), false, id);
  assert.equal(await page.isVisible('#ctrl-more'), true);
  assert.equal(await page.isVisible('.ch-lbl'), true, 'CH between the channel arrows');
  await page.click('#ctrl-more');
  assert.deepEqual(await js(() => [...document.querySelectorAll('#more-pop button')].filter(b => b.offsetParent).map(b => b.querySelector('span').textContent.trim())),
    ['Last channel', 'Two channels at once', 'Pop out into a small window', 'Change the layout'], 'a menu with words');
  await page.mouse.click(900, 200);                         // a click elsewhere closes it
  assert.equal(await page.isVisible('#more-pop'), false);
  await page.click('#ctrl-more');
  await page.click('#more-pop button:has-text("Two channels at once")');
  assert.equal(await js(() => !!state.pickSecond && !document.getElementById('more-pop').classList.contains('open')), true, 'the item runs and the menu closes');
  await js(() => cancelPickSecond());
  assert.equal(await page.isVisible('#tech-sum'), false, 'no stream details');
  await js(() => stopStream());
  assert.equal(await page.isVisible('#scope-toggle'), false);
  assert.equal(await page.isVisible('.category-item[data-cat="live"]'), false);
  assert.equal(await page.isVisible('.channel-item .ch-no'), false, 'no provider numbers');
  // a home-city channel loses its state and city; others keep their full name
  assert.deepEqual(await js(() => { const real = getHome; getHome = () => 'CO | Denver';
    const r = [displayName({ name: 'CO | Denver | ABC KMGH' }), displayName({ name: 'IL | Chicago | NBC WMAQ' })]; getHome = real; return r; }),
    ['ABC KMGH', 'IL | Chicago | NBC WMAQ']);
  // search: your channels first (KMGH is a favourite); the rest one click away
  await js(() => { lsSet('crumbelton_favs', [chKey(state.channels.find(c => c.name === 'KMGH ABC'))]); });
  await page.fill('#search-input', 'news');
  await page.waitForFunction(() => /1 more on other channels/.test(document.getElementById('channel-list').textContent));
  assert.deepEqual(await js(() => state.filtered.map(c => c.name)), ['KMGH ABC']);
  assert.equal(await page.textContent('#panel-count'), '1 channel');
  await page.click('#channel-list a:has-text("show them")');
  assert.ok((await js(() => state.filtered.map(c => c.name))).includes('BBC News'));
  await page.click('#search-clear');
  await js(() => lsSet('crumbelton_favs', []));
  // Settings: no shop talk for a viewer who doesn't manage the service
  assert.deepEqual(await js(() => { openSettings(); const v = id => !!document.getElementById(id).offsetParent;
    const r = [v('set-mine'), document.getElementById('set-lock-lbl').textContent]; closeSettings(); return r; }), [false, 'Lock this browser']);   // worded by the sign-in, not the view (UI-ROADMAP stage 7)
  // the guide bar: Find a show, Earlier/Now/Later and Close; the rest behind Options
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch').first().waitFor();
  assert.equal(await page.isVisible('#g-hours'), false);
  assert.equal(await page.isVisible('#g-note'), false);
  await page.click('#g-opts-btn');
  assert.equal(await page.isVisible('#g-hours'), true);
  await page.click('#g-opts-btn');
  await page.click('.guide-btn');
  // and back to the full view
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Simple view")');
  await page.keyboard.press('Escape'); await page.mouse.click(900, 300);
  assert.equal(await js(() => document.body.classList.contains('simple')), false);
  assert.equal(await page.isVisible('#scope-toggle'), true);
  await js(() => localStorage.removeItem('crumbelton_simple'));
});

test('walk-through fixes: short guide names, the guide starts on the half hour, search order, stream details after a list reload', async () => {
  // Names with region and city lose them where room is tight; the tooltip keeps the whole name
  assert.equal(await js(() => shortName('CO | Denver | ABC KMGH')), 'ABC KMGH');
  assert.equal(await js(() => shortName('US | ESPN')), 'US | ESPN');
  assert.equal(await js(() => shortName('KMGH ABC')), 'KMGH ABC');

  // The guide opens at the start of the current half hour, so no sliver of the show before
  await js(() => { setViewMode('browse'); selectCategory('all'); });
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-ch').first().waitFor({ timeout: 15000 });
  const off = await js(() => { const sc = document.getElementById('g-scroll'); const t = Math.floor(Date.now() / 1000 / 1800) * 1800;
    const ticks = [...sc.querySelectorAll('.g-tick')]; const first = ticks.map(e => parseFloat(e.style.left)).find(l => l >= sc.scrollLeft - 1);
    return Math.abs(first - sc.scrollLeft); });
  assert.ok(off < 2, 'a time mark sits at the left edge of the timeline, ' + off);
  assert.match(await js(() => getComputedStyle(document.querySelector('.g-row .g-ch')).backgroundColor), /^rgb\(/, 'the channel column is solid');
  await page.click('#guide .g-back');

  // Searching every category: the home city before others; a name match before a show match
  const order = await js(() => {
    const sky = state.channels.find(c => !/KMGH/.test(c.name)), kmgh = state.channels.find(c => /KMGH/.test(c.name));
    const realHome = getHome; getHome = () => 'kmgh';
    try { return searchOrder([sky, kmgh], new Set(), new Set()).map(c => c.name); } finally { getHome = realHome; }
  });
  assert.match(order[0], /KMGH/, 'the home city comes first');
  const byName = await js(() => { const [a, b] = state.channels.slice(0, 2); return searchOrder([a, b], new Set(), new Set([a]))[0] === b; });
  assert.ok(byName, 'a name match comes before a show-only match');

  // The stream details keep working when the channel list is replaced while a channel plays
  await page.locator('.channel-item:has-text("KMGH ABC")').first().click();
  assert.ok(await until(() => js(() => !/Nothing playing/.test(document.getElementById('tech-sum').textContent))), 'details while playing');
  const after = await js(() => { const old = state.current, keep = state.channels;
    state.current = { ...old }; updateTechPanel();   // a new object for the same channel, as a list reload makes
    const t = document.getElementById('tech-sum').textContent; state.current = old; state.channels = keep; return t; });
  assert.ok(!/Nothing playing/.test(after), 'details after the list is replaced');
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');

  // The top bar names the person watching when there are profiles
  assert.equal(await js(() => { ppl.list = [{ id: 'p1', name: 'Tester', color: '#4f8ef7' }]; ppl.me = 'p1'; updateTopbar(); const t = document.getElementById('status-server').textContent; ppl.list = []; ppl.me = null; updateTopbar(); return t; }), 'Tester');
});

test('your lists: make one from a channel, add another, your own order, in the guide picker; rename and delete in Settings', async () => {
  await page.click('.category-item[data-cat="all"]');
  await page.hover('.channel-item:has-text("KMGH ABC")');
  await page.click('.channel-item:has-text("KMGH ABC") .list-btn');
  assert.equal(await current(), null, 'the list button does not play the channel');
  await page.waitForSelector('#list-pop.open');
  await page.fill('#list-pop input[name="n"]', 'Sports');
  await page.press('#list-pop input[name="n"]', 'Enter');
  await page.waitForSelector('.category-item.mylist:has-text("Sports")');
  assert.equal(await page.textContent('.category-item.mylist .category-count'), '1');
  assert.ok(await page.locator('#list-pop .lp-row:has-text("Sports") input').isChecked(), 'the new list holds the channel');
  await page.keyboard.press('Escape');
  assert.ok(!(await js(() => document.getElementById('list-pop').classList.contains('open'))), 'Escape closes it');
  assert.ok(await js(() => !!document.querySelector('.channel-item[data-key] .list-btn.on')), 'the button shows the channel is in a list');
  // a second channel: tick the list
  await page.hover('.channel-item:has-text("KUSA NBC")');
  await page.click('.channel-item:has-text("KUSA NBC") .list-btn');
  await page.check('#list-pop .lp-row:has-text("Sports") input');
  await page.mouse.click(5, 5);   // a click elsewhere closes it
  assert.ok(!(await js(() => document.getElementById('list-pop').classList.contains('open'))));
  await page.click('.category-item.mylist');
  assert.deepEqual(await names(), ['KMGH ABC', 'KUSA NBC'], 'in the order added');
  await page.dragAndDrop('.channel-item:has-text("KUSA NBC")', '.channel-item:has-text("KMGH ABC")', { targetPosition: { x: 20, y: 3 } });
  assert.deepEqual(await names(), ['KUSA NBC', 'KMGH ABC'], 'drag reorders the list');
  const stored = await js(() => JSON.parse(localStorage.getItem('crumbelton_lists')));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].keys.length, 2);
  // the guide's picker offers it, and shows its channels
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-row').first().waitFor();
  assert.equal(await page.inputValue('#g-cat'), 'list:' + stored[0].id);
  assert.deepEqual(await page.locator('#g-scroll .g-name').allTextContents(), ['KUSA NBC', 'KMGH ABC']);
  await page.click('#guide .g-back');
  // Settings → Your channels: rename, then delete (asks once more)
  await js(() => openSettings('mine'));
  await page.fill('#set-mine-body .list-name', 'Locals');
  await page.press('#set-mine-body .list-name', 'Tab');
  await page.waitForSelector('.category-item.mylist:has-text("Locals")');
  await page.click('#set-mine-body .list-row button:has-text("Delete")');
  await page.click('#set-mine-body .list-row button:has-text("Delete?")');
  await page.waitForFunction(() => !document.querySelector('.category-item.mylist'));
  // a list made in Settings starts empty
  await page.fill('#set-mine-body .set-newlist input', 'News');
  await page.press('#set-mine-body .set-newlist input', 'Enter');
  await page.waitForSelector('.category-item.mylist:has-text("News")');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_lists')).map(l => l.keys.length)), [0]);
  await page.click('#set-mine-body .list-row button:has-text("Delete")');
  await page.click('#set-mine-body .list-row button:has-text("Delete?")');
  await js(() => closeSettings());
  assert.equal(await js(() => state.currentCat), await js(() => startCat()), 'deleting the list you were in goes back to your own channels');
});

test('clock: the time in the top bar, over the video and in the guide', async () => {
  const want = await js(() => { tickClock(); return fmtTime(Date.now()); });
  assert.match(want, /\d:\d\d/);
  const shown = await js(() => [...document.querySelectorAll('[data-clock]')].map(el => el.closest('.topbar') ? 'top' : el.closest('.player-top') ? 'video' : el.closest('#guide') ? 'guide' : '?') + '|' +
    [...new Set([...document.querySelectorAll('[data-clock]')].map(el => el.textContent))].join());
  assert.equal(shown, `top,video,guide|${want}`);
  assert.ok(await page.isVisible('.topbar [data-clock]'), 'the top bar clock is on screen');
  // one clock on screen: the one over the picture is for full screen only, the guide's title doesn't repeat it
  assert.deepEqual(await js(() => ['.player-top [data-clock]', '#guide [data-clock]'].map(s => getComputedStyle(document.querySelector(s)).display)), ['none', 'none']);
});

test('guide rows: compact fits more rows, names only drops the logos, kept for this screen', async () => {
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-row').first().waitFor();
  const h = () => js(() => document.querySelector('#g-scroll .g-row').offsetHeight);
  const roomy = await h();
  await js(() => toggleGuideOpts(true));   // these sit in View options (UI-ROADMAP stage 5)
  await page.selectOption('#g-rows', 'compact');
  const compact = await h();
  assert.ok(compact < roomy * 0.75, `rows ${roomy} → ${compact}px`);
  assert.ok(await page.locator('#g-scroll .g-logo').first().isVisible());
  await page.selectOption('#g-rows', 'names');
  assert.equal(await page.locator('#g-scroll .g-logo').first().isVisible(), false, 'no logos');
  assert.equal(await h(), compact);
  assert.equal(await js(() => JSON.parse(localStorage.getItem('crumbelton_guide_rows'))), 'names');
  await page.selectOption('#g-rows', 'roomy');
  assert.equal(await h(), roomy);
  await page.click('#guide .g-back');
});

test('show tags: a title marked ᴺᵉʷ shows as the title with a New pill, in the guide and its card', async () => {
  await page.click('.category-item[data-cat="all"]');
  await page.click('.guide-btn');
  await page.locator('#g-scroll .g-prog').first().waitFor({ timeout: 15000 });
  await js(() => {
    const ch = state.channels.find(c => c.name === 'KMGH ABC'), t = Math.floor(Date.now() / 1000);
    epg.ch[ch.tvgId].push([t + 7200, t + 9000, 'Late News ᴺᵉʷ'], [t + 9000, t + 10800, 'Big Game ᴸᶦᵛᵉ']);
    cleanEpgTitles(epg.ch);
    renderGuideGrid(false, true);
  });
  const late = page.locator('#g-scroll .g-prog', { hasText: 'Late News' });
  assert.equal(await late.locator('.g-t').evaluate(el => el.firstChild.textContent), 'Late News');
  assert.equal(await late.locator('.st-tag.st-new').textContent(), 'New');
  assert.equal(await page.locator('#g-scroll .g-prog', { hasText: 'Big Game' }).locator('.st-tag.st-live').textContent(), 'Live');
  assert.equal(await js(() => document.getElementById('g-scroll').textContent.includes('ᴺᵉʷ')), false, 'no raised letters left');
  await late.click();
  await page.waitForSelector('#modal h3 .st-tag.st-new');
  assert.match(await page.textContent('#modal h3'), /^Late News/);
  await page.click('#modal button:has-text("Close")');
  await page.click('#guide .g-back');
  await js(() => { const l = epg.ch[state.channels.find(c => c.name === 'KMGH ABC').tvgId]; l.splice(l.length - 2, 2); });   // as it was
});

test('Later today: the rest of today in a list, each with a bell and a record button', async () => {
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.name === 'KMGH ABC');
  // (the fake guide has one show after Next: add two more for this test)
  await js(() => {
    const l = epg.ch['kmgh.us'], end = l[l.length - 1][1] > Date.now() / 1000 ? Math.max(...l.map(p => p[1])) : Date.now() / 1000 + 3600;
    l.push([end, end + 1800, 'Evening Movie'], [end + 1800, end + 3600, 'Late News']);
    renderGuide(state.current);
  });
  const btn = page.locator('#guide-next .today-btn');
  await btn.waitFor();
  assert.match(await btn.textContent(), /Later today\s*2/);
  await btn.click();
  assert.ok(await page.locator('#today-pop').isVisible());
  assert.deepEqual(await page.locator('#today-pop .tp-title').allTextContents(), ['Evening Movie', 'Late News']);
  // the bell on Evening Movie sets a reminder for it (the list stays open)
  await page.click('#today-pop .tp-row:has-text("Evening Movie") .remind-btn:not(.rec-btn)');
  assert.ok(await until(() => js(() => getReminders().some(r => r.t === 'Evening Movie'))));
  assert.ok(await page.locator('#today-pop').isVisible());
  assert.ok(await until(async () => (await page.locator('#today-pop .tp-row:has-text("Evening Movie") .remind-btn:not(.rec-btn)').getAttribute('aria-pressed')) === 'true'));
  await page.click('#today-pop .tp-row:has-text("Evening Movie") .remind-btn:not(.rec-btn)');
  assert.ok(await until(() => js(() => !getReminders().some(r => r.t === 'Evening Movie'))));
  // a click elsewhere closes it
  await page.click('#prev-name');
  assert.ok(await page.locator('#today-pop').isHidden());
  // the same list from the button over the top of the video (works with the info panel hidden), opening below it
  await js(() => showUi());
  const top = page.locator('#pt-today');
  assert.match(await top.textContent(), /Later today\s*2/);
  await top.click();
  assert.ok(await page.locator('#today-pop').isVisible());
  const pos = await js(() => ({ pop: document.getElementById('today-pop').getBoundingClientRect().top, btn: document.getElementById('pt-today').getBoundingClientRect().bottom }));
  assert.ok(pos.pop > pos.btn, `below the button: ${JSON.stringify(pos)}`);
  await top.click();
  assert.ok(await page.locator('#today-pop').isHidden());
  // ...also with the info panel hidden (the list must not be inside it)
  await js(() => togglePanel('info', true));
  await js(() => showUi());
  await page.locator('#pt-today').click();
  assert.ok(await until(() => js(() => { const p = document.getElementById('today-pop'), r = p.getBoundingClientRect();
    return p.classList.contains('open') && r.height > 50 && Number(getComputedStyle(p).opacity) === 1 && !p.closest('.preview-panel'); })), 'visible with the panel hidden');
  assert.ok(await page.locator('#today-pop .tp-row').first().isVisible());
  await page.locator('#pt-today').click();
  await js(() => togglePanel('info', false));
});

test('subtitles: the CC button shows only when the stream has captions, and C turns them on', async () => {
  assert.ok(await page.locator('#ctrl-cc').isHidden(), 'a TS stream has none');
  await js(() => { const tr = document.getElementById('video-el').addTextTrack('captions', 'English', 'en'); tr.mode = 'hidden'; updateCaptions(); });
  assert.ok(await page.locator('#ctrl-cc').isVisible());
  await page.click('#ctrl-cc');
  assert.equal(await js(() => ccTracks()[0].mode), 'showing');
  assert.equal(await page.getAttribute('#ctrl-cc', 'aria-pressed'), 'true');
  await page.click('#video-el', { position: { x: 20, y: 20 } }).catch(() => {});
  await page.keyboard.press('c');
  assert.equal(await js(() => ccTracks()[0].mode), 'hidden');
  assert.equal(await js(() => localStorage.getItem('crumbelton_cc')), 'false');
});

test('one row per channel: copies merged, the best plays, another copy can be picked and is remembered', async () => {
  const rows = await page.$$eval('.channel-item .channel-name', els => els.map(e => e.textContent));
  assert.equal(rows.filter(n => /KMGH/.test(n)).length, 1, 'KMGH ABC and KMGH ABC SD are one row');
  assert.match(await page.textContent('.channel-item:has-text("KMGH ABC") .b-copies'), /^2 copies$/);
  const info = await js(() => { const c = state.channels.find(c => c.copies); return { url: c.url.split('/').pop(), copies: c.copies.length, viaSd: state.byUrl.get(keyOfUrl(c.copies[1].url)) === c, num: state.byNum.get(c.copies[1].num) === c, label: copyLabel(c.copies[1]) }; });
  assert.deepEqual(info, { url: '1.ts', copies: 2, viaSd: true, num: true, label: 'SD' });
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && /KMGH/.test(state.current.name));
  await page.waitForSelector('#pt-copy:not([hidden])');
  assert.equal(await page.textContent('#pt-copy'), 'Standard · 2 copies');
  await js(() => showUi());
  await page.click('#pt-copy');
  await page.click('#modal .copy-opt:has-text("SD")');
  await page.waitForFunction(() => state.current.url.endsWith('/4.ts') && /SD/.test(document.getElementById('pt-copy').textContent));
  assert.match(await page.textContent('.channel-item.active .channel-name'), /KMGH ABC/);
  assert.equal(await js(() => Object.values(lsGet(COPY_PREF, {}))[0] === state.current._copy), true, 'remembered on this screen');
  // back to the best copy (the choice is forgotten)
  await js(() => showUi());
  await page.click('#pt-copy');
  await page.click('#modal .copy-opt >> nth=0');
  await page.waitForFunction(() => state.current.url.endsWith('/1.ts'));
  assert.deepEqual(await js(() => lsGet(COPY_PREF, {})), {});
  await js(() => stopStream());
});

test('a copy that fails switches to the next copy, and says so', async () => {
  // KMGH's best copy is off (HTTP 404); the plain copy works
  await js(() => {
    window._raw = state.channels.flatMap(c => c.copies || [c]);
    const kmgh = window._raw.find(c => c.name === 'KMGH ABC');
    const off = Object.assign({}, kmgh, { name: 'KMGH ABC HD', url: kmgh.url.replace(/\/\d+\.ts$/, '/404.ts'), num: '90' });
    setChannels(window._raw.concat(off)); buildCategories(); renderCategories(); applyFilter();
  });
  const kmgh = await js(() => { const c = state.channels.find(c => c.copies && /KMGH/.test(c.name)); return { name: c.name, n: c.copies.length }; });
  assert.deepEqual(kmgh, { name: 'KMGH ABC HD', n: 3 }, 'the HD copy is tried first');
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && state.current.url.endsWith('/1.ts'), null, { timeout: 15000 });
  await toastSays(/^KMGH ABC HD: Provider returned HTTP 404\. Switched to KMGH ABC\.$/);
  assert.match(await page.textContent('#pt-copy'), /Standard · 3 copies/);
  assert.deepEqual(await js(() => lsGet(COPY_PREF, {})), {}, 'an automatic switch is not a choice');
  assert.equal(await js(() => isDead(state.current)), false);
  // the stream limit never switches (every copy uses the same account)
  assert.equal(await js(() => { const c = state.current; retryNow(c, 'Stream limit: all 2 streams are in use on other screens'); return c.url.split('/').pop(); }), '1.ts');
  // a copy that keeps freezing: the third freeze in 5 minutes moves on to the next copy not tried yet (SD)
  await js(() => { const c = state.current; state.freezes = []; retryNow(c, 'Picture froze'); retryNow(c, 'Picture froze'); retryNow(c, 'Picture froze'); });
  await page.waitForFunction(() => state.current.url.endsWith('/4.ts'));
  await toastSays(/^KMGH ABC: Picture froze\. Switched to KMGH ABC ˢᴰ\.$/);
  await js(() => { stopStream(); setChannels(window._raw); buildCategories(); renderCategories(); applyFilter(); });
  // The SD copy was asked for a moment before Stop: on a slow machine that request reaches the proxy after the stop and
  // holds a stream until the player's end message (sent 1.5 s late). It used to spill into the next test, which then
  // had one stream fewer (CI run #191, reproduced 2026-12-18).
  await page.waitForFunction(() => tsEndsWaiting.size === 0);   // the end messages have gone out
  assert.ok(await until(async () => (await streamsInUse()) === 0), 'nothing still holds a stream');
});

test('two channels at once: Shift+click opens a second picture; sound, side by side, the stream limit, pick, swap, close', async () => {
  const inUse = () => js(async () => (await (await fetch('/streams?url=' + encodeURIComponent(state.current.url))).json()).inUse);
  // like the real account: 2 streams (the stored limit wins over the player's)
  await js(async () => { state.maxStreams = 2; await fetch('/streams/limit?url=' + encodeURIComponent(state.channels[0].url) + '&max=2', { method: 'POST' }); });
  await page.click('.channel-item:has-text("KMGH ABC")');
  await page.waitForFunction(() => state.current && /KMGH/.test(state.current.name));
  assert.ok(await until(async () => (await inUse()) === 1), 'the main channel holds its stream before the second opens');
  await page.click('.channel-item:has-text("KUSA NBC")', { modifiers: ['Shift'] });
  await page.waitForFunction(() => state.two && state.two.ch.name === 'KUSA NBC');
  assert.equal(await js(() => state.current.name), 'KMGH ABC', 'the main channel stays');
  assert.equal(await page.isVisible('#pip2'), true);
  assert.equal(await page.textContent('#pip2-name'), 'KUSA NBC');
  assert.ok(await until(async () => (await inUse()) === 2), 'both streams in use');
  // a click on the small picture gives it the sound
  await js(() => showUi());
  const box = await page.locator('#pip2').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  assert.deepEqual(await js(() => ({ s: state.sound2, m1: document.getElementById('video-el').muted, cls: document.getElementById('pip2').classList.contains('sound') })), { s: true, m1: true, cls: true });
  await page.keyboard.press('a');
  assert.equal(await js(() => state.sound2), false, 'A gives it back');
  // clicking the picture switches the sound either way
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  assert.equal(await js(() => state.sound2), true);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  assert.equal(await js(() => state.sound2), false, 'a second click gives it back');
  // side by side and back
  await js(() => showUi());
  await page.click('#pip2-split');
  assert.equal(await js(() => document.getElementById('player-main').classList.contains('two-split')), true);
  assert.equal(await page.getAttribute('#pip2-split', 'title'), 'Small picture in a corner');
  await page.click('#pip2-split');
  assert.equal(await js(() => document.getElementById('player-main').classList.contains('two-split')), false);
  // close: the stream is freed
  await page.click('#pip2 button[title="Close the second channel"]');
  assert.equal(await page.isVisible('#pip2'), false);
  assert.ok(await until(async () => (await inUse()) === 1));

  // the other stream is taken (another screen): the second can't open, and says why
  await js(() => { window._other = new AbortController(); fetch('/stream?url=' + encodeURIComponent(state.channels.find(c => c.name === 'BBC News').url) + '&max=2&sid=otherscreen0123456789', { signal: window._other.signal }).catch(() => {}); });
  assert.ok(await until(async () => (await inUse()) === 2));
  // (When this fails, it says what the second picture asked for and got, and every notice shown: it failed once
  // in an outside review run and hasn't been caught since.)
  const seen = [];
  const noteStream = r => { const u = decodeURIComponent(r.url());
    if (/\/stream\?.*KUSA|\/streams\/release/.test(u)) seen.push(`${Date.now() % 100000} ${r.status()} ${u.replace(/^.*?\/(streams?)/, '/$1').replace(/url=[^&]*/, 'url=…')}`); };
  page.on('response', noteStream);
  await js(() => { window._toasts = []; const shown = toast; toast = (m, ms) => { window._toasts.push(`${Date.now() % 100000} ${m}`); return shown(m, ms); }; });
  await page.click('.channel-item:has-text("KUSA NBC")', { modifiers: ['Shift'] });
  try { await toastSays(/Both of your streams are in use/); }
  catch (e) {
    const st = await js(async () => ({ toasts: window._toasts, two: state.two && { ch: state.two.ch.name, fails: state.two.fails, msg: document.getElementById('pip2-msg') && document.getElementById('pip2-msg').textContent },
      inUse: (await (await fetch('/streams?url=' + encodeURIComponent(state.current.url))).json()).inUse, current: state.current && state.current.name }));
    console.log('TWO-CHANNEL DIAG', JSON.stringify({ at: Date.now() % 100000, responses: seen, ...st }, null, 1));
    throw e;
  } finally { page.off('response', noteStream); }
  assert.equal(await page.isVisible('#pip2'), false);
  await js(() => window._other.abort());
  assert.ok(await until(async () => (await inUse()) === 1));

  // a second channel that keeps failing closes after two retries (it used to reconnect every few seconds for good)
  let tries = 0;
  const countTries = r => { if (/\/stream\?.*404\.ts/.test(decodeURIComponent(r.url()))) tries++; };
  page.on('request', countTries);
  await js(() => { const k = state.channels.find(c => c.name === 'KUSA NBC'); const off = { ...k, name: 'Off air', url: k.url.replace(/[^/]+\.ts$/, '404.ts'), idx: state.channels.length, copies: null }; state.channels.push(off); openSecond(off.idx); });
  await toastSays(/Off air: .*The second picture closed\./);
  page.off('request', countTries);
  assert.equal(tries, 3, 'the first try and two retries');
  await js(() => { state.channels.pop(); });
  assert.ok(await until(async () => (await inUse()) === 1));

  // the Two button, then a channel; then swap the two. A search that lists only the playing channel is cleared.
  await page.fill('#search-input', 'KMGH ABC');
  await page.waitForFunction(() => state.filtered.length === 1);
  await js(() => showUi());
  await page.click('#ctrl-more');   // two channels moved into More (UI-ROADMAP stage 6)
  await page.click('#more-two');
  assert.equal(await js(() => document.body.classList.contains('picking-second')), true);
  assert.equal(await page.inputValue('#search-input'), '');
  assert.equal(await js(() => document.activeElement.id), 'search-input');
  await page.click('.channel-item:has-text("KUSA NBC")');
  await page.waitForFunction(() => state.two && state.two.ch.name === 'KUSA NBC' && !document.body.classList.contains('picking-second'));
  await js(() => showUi());
  await page.click('#pip2 button[title="Swap the two channels"]');
  await page.waitForFunction(() => state.current && state.current.name === 'KUSA NBC' && state.two && /KMGH/.test(state.two.ch.name), null, { timeout: 10000 });
  // Stop ends both
  await js(() => stopStream());
  assert.equal(await js(() => state.two), null);
  assert.ok(await until(async () => (await js(async () => (await (await fetch('/streams?url=' + encodeURIComponent(state.channels[0].url))).json()).inUse)) === 0));
});

test('series: every episode from the guide, shown in Recordings, stopped again', async () => {
  await page.click('.guide-btn');
  const later = page.locator('#g-scroll .g-prog', { hasText: 'Later Show' }).first();
  await later.waitFor({ timeout: 15000 });
  await later.click();
  // the show's description comes from the full guide (the proxy sends this channel's)
  await page.waitForFunction(() => { const e = document.getElementById('sc-desc'); return e && !e.hidden && e.textContent === 'Tonight: the & sign, and a new line.'; });
  await page.click('#modal button:has-text("Record series")');
  assert.equal(await page.textContent('#modal h3'), 'Record every episode');
  assert.match(await page.textContent('#modal p'), /Every “Later Show” on KMGH ABC/);
  assert.equal(await page.inputValue('#sr-keep'), '5');
  assert.equal(await page.isChecked('#sr-rep'), true);
  await page.selectOption('#sr-keep', '3');
  await page.click('#modal button:has-text("Record series")');
  await toastSays(/^Recording every Later Show on KMGH ABC · 1 coming up$/);
  await page.waitForSelector('#g-scroll .g-prog.rec .g-recdot');
  // The guide question now says so
  await later.click();
  assert.match(await page.textContent('#modal .sc-series'), /Every episode of this show is being recorded/);
  assert.ok(await page.isVisible('#modal button:has-text("Series settings")'));
  await page.click('#modal button:has-text("Close")');
  await page.click('#guide .g-back');
  // Recordings: the series on top, its recording tagged
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  await page.waitForSelector('#rec-list .rec-row.series');
  assert.match(await page.textContent('#rec-list .rec-row.series'), /Every “Later Show”\s*KMGH ABC · keeps the newest 3 · 0 recorded · next/);
  assert.match(await page.textContent('#rec-list .rec-row.scheduled'), /Later Show\s*Series/);
  // Stop series asks on the same button; recorded ones would stay, the one to come is cancelled
  await page.click('#rec-list .rec-row.series button:has-text("Stop series")');
  await page.click('#rec-list .rec-row.series button.armed');
  await toastSays(/^Series stopped: Later Show\. Recorded episodes are kept\.$/);
  await page.waitForFunction(() => !document.querySelector('#rec-list .rec-row'));
  await page.click('#modal button:has-text("Close")');
});

test('reminder pop-up: Dismiss, and Watch plays the channel', async () => {
  const pop = idx => js(i => showReminderPop({ k: chKey(state.channels[i]), n: state.channels[i].name, s: Date.now() / 1000 + 30, e: Date.now() / 1000 + 1800, t: 'Pop test' }, state.channels[i]), idx);
  await pop(1);
  await page.click('#remind-pop button:has-text("Dismiss")');
  assert.ok(!(await js(() => document.getElementById('remind-pop').classList.contains('show'))));
  await pop(1);
  await page.click('#remind-pop button:has-text("Watch")');
  assert.equal(await current(), 'KUSA NBC');
  await page.click('.ctrl-btn.danger[data-tip^="Stop"]');
});

test('dialogs: keyboard shortcuts, the backdrop closes, a click inside does not', async () => {
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Keyboard shortcuts")');
  assert.ok(await modalOpen());
  await page.click('#modal h3');
  assert.ok(await modalOpen(), 'a click inside the dialog closed it');
  await page.mouse.click(5, 5);
  assert.ok(!(await modalOpen()), 'the backdrop did not close it');
});

test('clean up: toggle a group, expand, Show all, US focus, Save', async () => {
  assert.equal(await page.isVisible('#hidden-toggle'), false, 'no hidden count while nothing is hidden (Manage categories stays)');
  await page.click('.sort-btn');
  await page.click('#sort-choose');
  assert.ok(!(await js(() => document.getElementById('sort-dropdown').classList.contains('open'))), 'the sort menu closes');
  await page.locator('#modal .cu-row').first().waitFor();
  const ukBox = page.locator('#modal .cu-row:has-text("United Kingdom") input[type=checkbox]').first();
  await ukBox.uncheck();
  await page.click('#modal button:has-text("Show all")');
  assert.ok(await ukBox.isChecked());
  await page.click('#modal button:has-text("US focus")');
  assert.ok(!(await ukBox.isChecked()));
  await page.click('#modal button:has-text("Save")');
  assert.ok(!(await modalOpen()));
  assert.ok((await js(() => JSON.parse(localStorage.getItem('crumbelton_hidden')))).includes('UK | News'));
  // Show them brings every hidden one into view, even with More categories and the groups folded away
  await js(() => { lsSet('crumbelton_more_cats', false); lsSet('crumbelton_cat_folded', ['UK', 'US', '~other']); selectCategory(startCat()); });
  assert.equal(await page.isVisible('.category-item[data-cat="UK | News"]'), false);
  await page.click('#hidden-toggle');
  assert.ok(await page.isVisible('.category-item[data-cat="UK | News"]'), 'a hidden category stayed out of sight');
  await page.click('#hidden-toggle');
  await js(() => { lsSet('crumbelton_more_cats', true); lsSet('crumbelton_cat_folded', []); renderCategories(); });
  // undo through the dialog again
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Choose categories")');
  await page.click('#modal button:has-text("Show all")');
  await page.click('#modal button:has-text("Save")');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_hidden'))), []);
});

async function settings(sec) {
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Settings")');
  await page.locator('#login-screen .set-h').waitFor();
  if (sec) await page.click(`#set-nav button[data-sec="${sec}"]`);   // one section at a time (UI-ROADMAP stage 8)
}

test('admin: Refresh and Leave admin in Who\'s watching; non-admins lose Streams allowed; unlock again', async () => {
  // (the setup unlocked this browser to save the login)
  await settings('admin');
  assert.ok(await page.locator('#set-back').isVisible(), 'Back to TV while connected');
  await page.click('#watching-btn');
  await page.locator('#watch-list').waitFor({ state: 'attached' });
  await page.click('#modal button:has-text("Refresh")');
  await page.locator('#watch-list').waitFor({ state: 'attached' });
  await page.click('#modal button:has-text("Leave admin")');
  await toastSays(/no longer an admin/);
  assert.equal(await js(() => me.admin), false);
  assert.ok(await bodyHas('no-manage'));
  await page.click('#set-nav button[data-sec="tv"]');
  assert.ok(!(await page.locator('.profile-item .profile-edit').isVisible()), 'Streams allowed (✎ on the login) is for admins');
  assert.ok(!(await page.locator('#save-creds-m3u').isVisible()), 'saving a login is for admins');
  await page.click('#set-nav button[data-sec="admin"]');
  await page.click('#admin-btn');
  await page.fill('#admin-pin', require('./setup').ADMIN_PIN);
  await page.press('#admin-pin', 'Enter');
  await toastSays(/an admin now/);
  assert.ok(!(await bodyHas('no-manage')));
  await page.click('#set-nav button[data-sec="tv"]');
  assert.ok(await page.locator('.profile-item .profile-edit').isVisible());
  await page.click('#set-back');
  assert.ok(await page.locator('#login-screen').isHidden());
});

test('profiles: Disconnect, edit (Enter saves, does not connect), delete is separate, then connect', async () => {
  await settings('tv');
  await js(() => descCache.set('http://other.test/xmltv.php\nany.id', { at: Date.now(), map: new Map([[1, 'x']]) }));
  await page.click('#set-disconnect');
  await page.locator('.profile-item').first().waitFor();
  assert.equal(await js(() => descCache.size), 0, 'guide descriptions are forgotten on Disconnect');
  assert.ok(await page.locator('#set-back').isHidden(), 'nothing to go back to');
  await page.click('.profile-item .profile-edit');
  assert.ok(await modalOpen());
  assert.equal(await js(() => document.getElementById('app').style.display), 'none');   // editing did not connect
  await page.fill('#ep-name', 'Renamed playlist');
  await page.fill('#ep-max', '2');
  await page.press('#ep-max', 'Enter');
  await page.locator('.profile-item-name:has-text("Renamed playlist")').waitFor();
  await page.click('.profile-item .profile-watch');
  await page.waitForSelector('.channel-item .channel-name:has-text("KMGH ABC")', { timeout: 15000 });
  await settings('tv');
  assert.match(await page.textContent('.profile-item.cur'), /In use/);
  assert.equal(await page.locator('.profile-item.cur .profile-watch').count(), 0, 'no second Back to TV on the login in use');
  await page.click('#set-disconnect');
  await page.click('.profile-item .profile-del');
  assert.deepEqual(await js(() => getProfiles()), []);
  assert.ok(!(await page.locator('#profiles-section').isVisible()));
  assert.equal(await js(() => document.getElementById('app').style.display), 'none');   // deleting did not connect
});

test('sign-in screen: Xtream tab, its save box shows the name field', async () => {
  await page.click('.login-tab:has-text("Xtream Codes")');
  assert.ok(await page.locator('#tab-xtream').isVisible());
  await page.check('#save-creds');
  assert.ok(await page.locator('#profile-name').isVisible());
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
