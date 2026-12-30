// Viewing profiles in the page: the admin creates the first profile (theirs: it keeps what was saved),
// adds Robin, switches with the "Who's watching?" screen (a PIN for Alex), each sees their own favourites,
// and the admin deletes Robin again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, PIN } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { saveAs: 'Home' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const toastSays = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent), re.source);
const favNames = () => js(() => [...getFavs()]);
// (waitForFunction can't wait for an async check: it takes the promise as true)
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  // a check that runs into a page reload (after a pick or a PIN) just tries again
  while (Date.now() < end) { if (await check().catch(() => false)) return true; await page.waitForTimeout(100); }
  return false;
}
const serverFavs = () => js(async () => ((await (await fetch('/settings')).json()).crumbelton_favs || { v: [] }).v);
// After picking someone the page starts again and goes straight to TV with the saved login
const onTv = () => page.waitForSelector('.channel-item .channel-name:has-text("KMGH ABC")', { timeout: 15000 });
async function menu(item) {
  await page.click('#acct-btn');
  await page.click(`#acct-menu button:has-text("${item}")`);
}
const people = () => page.locator('#set-people .pp-row');

test('no profiles yet: the admin creates theirs, and keeps the favourites saved so far', async () => {
  assert.ok(await page.locator('#who-screen').isHidden());
  await page.click('.channel-item:has-text("KMGH ABC") .fav-btn');
  assert.ok(await until(async () => (await serverFavs()).length === 1), 'the favourite reached the proxy');
  await menu('Settings');
  await page.click('#set-people button:has-text("Set up profiles")');
  await page.fill('#pp-name', 'Alex');
  await page.click('#modal button:has-text("Create")');
  await page.waitForFunction(() => /needs a PIN/.test(document.getElementById('pp-err').textContent));
  await page.fill('#pp-pin', '432100');
  await page.click('#modal button:has-text("Create")');
  await toastSays(/Profiles are on\. You’re Alex\./);
  await page.waitForURL(/\/player$/);
  await onTv();
  assert.ok(await page.locator('#who-screen').isHidden(), 'a reload after picking goes straight in');
  assert.ok(await until(() => js(() => getFavs().size === 1)), 'the favourite is now Alex’s');
  assert.equal((await serverFavs()).length, 1);
  assert.ok(await until(async () => (await page.textContent('#acct-av')) === 'A'));
});

test('Alex adds Robin; Robin has her own favourites and no admin settings', async () => {
  await menu('Settings');
  await page.click('#set-people button:has-text("Add profile")');
  await page.fill('#pp-name', 'Robin');
  await page.click('#modal .pp-c >> nth=3');
  await page.click('#modal button:has-text("Add profile")');
  await toastSays(/^Added Robin$/);
  assert.ok(await until(async () => (await people().count()) === 2));
  await page.click('#set-back');

  await menu('Switch profile');
  assert.ok(await page.locator('#who-screen').isVisible());
  assert.deepEqual(await page.locator('.who-name').allTextContents(), ['Alex', 'Robin']);
  await page.click('.who-p:has-text("Robin")');
  await onTv();
  assert.ok(await until(async () => (await page.textContent('#acct-av')) === 'R'));
  assert.deepEqual(await favNames(), [], 'Robin starts with no favourites');
  await page.click('.channel-item:has-text("KUSA NBC") .fav-btn');
  assert.ok(await until(async () => (await serverFavs()).length === 1), 'the favourite reached the proxy');
  await page.click('#acct-btn');
  assert.ok(await page.locator('#who-btn').isVisible());
  // a profile added later starts in Simple view; Settings is still in the menu
  assert.equal(await js(() => document.body.classList.contains('simple')), true, 'Simple view is on for Robin');
  assert.equal(await page.isVisible('#settings-btn'), true, 'Settings is there in Simple view too');
  await page.click('#acct-menu button:has-text("Simple view")');      // off: the full view
  await page.keyboard.press('Escape');
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Settings")');
  assert.equal(await people().count(), 0, 'Robin sees only herself');
  assert.match(await page.textContent('#set-people .set-me'), /Robin/);
  assert.ok(!(await page.locator('.profile-item .profile-edit').isVisible()), 'Streams allowed is for admins');
  assert.ok(await page.locator('#set-admin').isHidden());
  await page.click('#set-back');
});

test('back to Alex needs his PIN; his favourites are his', async () => {
  await menu('Switch profile');
  // picked in the same instant the screen opens: its late focus on a face must leave the PIN field alone
  await js(() => { document.querySelector('#who-back').click(); });
  await js(() => { [...document.querySelectorAll('#acct-menu button')].find(b => /Switch profile/.test(b.textContent)).click();
    pickPerson(ppl.list.find(p => p.name === 'Alex').id); });
  await page.waitForTimeout(150);
  assert.equal(await js(() => document.activeElement.id), 'who-pin-in');
  await page.fill('#who-pin-in', '0000');
  await page.press('#who-pin-in', 'Enter');
  await page.waitForFunction(() => /Wrong PIN/.test(document.getElementById('who-err').textContent));
  await page.fill('#who-pin-in', '432100');
  await page.press('#who-pin-in', 'Enter');
  await onTv();
  assert.ok(await until(async () => (await page.textContent('#acct-av')) === 'A'));
  // (the first sync after the switch brings Alex's copy)
  assert.ok(await until(() => js(() => getFavs().size === 1)));
  const f = await favNames(), kimFav = await js(() => normKey(state.channels.find(c => c.name === 'KUSA NBC').url));
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.ok(!f.includes(kimFav), 'not Robin’s');
  assert.deepEqual(await serverFavs(), f);
});

test('a kid\'s profile: only the ticked categories; a grown-up\'s PIN shows everything, then back', async () => {
  const names = () => js(() => state.channels.map(c => c.name));
  await menu('Settings');
  await page.click('#set-people button:has-text("Add profile")');
  await page.fill('#pp-name', 'Sam');
  await page.check('#pp-kids');
  assert.ok(await page.locator('.pp-admin').isHidden(), 'a kid can’t be an admin');
  await page.click('#modal button:has-text("Add profile")');
  assert.match(await page.textContent('#pp-err'), /at least one category/);
  await page.fill('#al-filter', 'locals');
  assert.equal(await page.locator('#al-list .al-row:visible').count(), 1);
  await page.click('#modal button:has-text("Tick shown")');
  assert.match(await page.textContent('#al-n'), /^1 ticked$/);
  await page.click('#modal button:has-text("Add profile")');
  await toastSays(/^Added Sam$/);
  assert.ok(await until(async () => /Kid · 1 category/.test(await page.textContent('#set-people .pp-row:has-text("Sam")'))));
  // block one channel inside the ticked category: found by name among the ticked categories only
  await page.click('#set-people .pp-row:has-text("Sam") button:has-text("Edit")');
  // the form puts the cursor in Name 30 ms after it opens, but not once a field in it has focus: typing straight
  // into the block search used to lose its letters to Name (the "BLOCK-SEARCH DIAG" failures on GitHub)
  assert.equal(await js(() => {
    editPerson(ppl.list.find(x => x.name === 'Sam').id);
    document.getElementById('bl-find').focus();
    return new Promise(r => setTimeout(() => r(document.activeElement.id), 120));
  }), 'bl-find', 'the block search keeps the cursor');
  await page.fill('#bl-find', 'news');
  assert.match(await page.textContent('#bl-found'), /No channel in the ticked categories/);
  await page.fill('#bl-find', 'kusa');
  try {
    await page.locator('#bl-found button:has-text("Block")').waitFor({ timeout: 15000 });
  } catch (e) {
    // Fails now and then on GitHub's runners only: say what the search had to work with, and close the form and Settings
    // so the tests after this one don't fail behind them
    console.log('BLOCK-SEARCH DIAG', JSON.stringify(await js(() => ({
      channels: state.channels.length, categories: (state.categories || []).length,
      ticked: [...document.querySelectorAll('#al-list input:checked')].map(i => i.value),
      kusa: state.channels.filter(c => /kusa/i.test(c.name)).map(c => ({ name: c.name, group: c.group })),
      find: document.getElementById('bl-find').value, found: document.getElementById('bl-found').textContent.slice(0, 200),
      blockEdit: [...(state.blockEdit || [])].length,
    }))));
    await js(() => { closeModal(); closeSettings(); });
    throw e;
  }
  await page.click('#bl-found button:has-text("Block")');
  assert.match(await page.textContent('#bl-list'), /KUSA NBC/);
  await page.click('#modal button:has-text("Save")');
  assert.ok(await until(async () => js(async () => ((await (await fetch('/people')).json()).list.find(p => p.name === 'Sam').block || []).length === 1)));
  await page.click('#set-back');

  await menu('Switch profile');
  await page.click('.who-p:has-text("Sam")');
  await page.waitForFunction(() => document.getElementById('acct-av').title === 'Sam');
  await onTv();
  assert.ok(await until(async () => JSON.stringify(await names()) === JSON.stringify(['KMGH ABC'])), 'UK | News is not on Sam’s profile, KUSA is blocked: ' + (await names()));
  const kusa = await js(async () => (await fetch('/stream?url=' + encodeURIComponent(state.channels[0].url.replace(/1\.ts$/, '2.ts')) + '&max=2&sid=kidtestblk123')).status);
  assert.equal(kusa, 403, 'the proxy refuses the blocked channel');
  // on a kid's screen: no provider address in the tab title or Settings, no login tools; letters search instead of shortcuts
  assert.equal(await page.title(), 'CRUMBELTON');
  await page.locator('body').click({ position: { x: 5, y: 400 } }).catch(() => {});
  await js(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.type('gzz');
  assert.equal(await js(() => document.getElementById('guide').classList.contains('open')), false, 'G didn’t open the guide');
  assert.equal(await page.inputValue('#search-input'), 'gzz');
  assert.match(await page.textContent('#channel-list .empty-text'), /Nothing on Sam’s channels matches “gzz”.*Show all channels/);
  await page.click('#search-clear');
  assert.equal(await js(() => document.body.classList.contains('simple')), true, 'Simple view is on for Sam');
  await js(() => toggleSimple());                                  // off, to check the Settings page itself
  await menu('Settings');
  assert.equal(await page.isVisible('#add-login'), false);
  assert.equal(await page.isVisible('#set-disconnect'), false);
  assert.doesNotMatch(await page.textContent('#profiles-list'), /127\.0\.0\.1|localhost/);
  await page.click('#set-back');
  // the proxy refuses it too, whatever the page asks
  const refused = await js(async () => (await fetch('/stream?url=' + encodeURIComponent(state.channels[0].url.replace(/1\.ts$/, '3.ts')) + '&max=2&sid=kidtestxyz123')).status);
  assert.equal(refused, 403);
  await menu('Show all channels…');
  await page.fill('#kid-pin', '0000');
  await page.press('#kid-pin', 'Enter');
  await page.waitForFunction(() => /grown-up/.test(document.getElementById('kid-err').textContent));
  await page.fill('#kid-pin', '432100');   // Alex's PIN
  await page.press('#kid-pin', 'Enter');
  await onTv();
  assert.ok(await until(async () => (await names()).includes('BBC News')), 'everything for this sitting');
  await page.click('#acct-btn');
  assert.match(await page.textContent('#kid-btn'), /Back to Sam’s channels/);
  await page.click('#kid-btn');
  await onTv();
  assert.ok(await until(async () => !(await names()).includes('BBC News')));

  // a kid's screen: Robin (a grown-up, no PIN of her own) needs a grown-up's PIN here
  await menu('Switch profile');
  await page.click('.who-p:has-text("Robin")');
  await page.waitForFunction(() => !document.getElementById('who-pin').hidden && /grown-up/.test(document.getElementById('who-pin-lbl').textContent));
  assert.match(await page.textContent('#who-err'), /kid’s profile/);
  // back to Alex for the next tests
  await page.click('.who-p:has-text("Alex")');
  await page.fill('#who-pin-in', '432100');
  await page.press('#who-pin-in', 'Enter');
  await onTv();
  assert.ok(await until(async () => (await names()).includes('BBC News')));
});

test('a new visit lands on Who\'s watching; this screen\'s own person opens without the PIN', async () => {
  const tab = await ctx.newPage();
  await tab.goto(`${env.px.base}/player`);
  await tab.locator('#who-screen').waitFor();
  assert.ok(await tab.locator('#who-back').isHidden(), 'nothing behind it yet');
  assert.ok(await tab.locator('#login-screen').isHidden());
  await tab.click('.who-p:has-text("Alex")');
  await tab.waitForSelector('.channel-item .channel-name:has-text("KMGH ABC")', { timeout: 15000 });
  await tab.close();
});

test('a new device: the house PIN first, then Who\'s watching?; Robin (no PIN) goes straight to TV', async () => {
  const c2 = await env.browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p2 = await c2.newPage();
  p2.on('pageerror', e => env.problems.push(`page error: ${e.message}`));
  p2.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) env.problems.push(`CSP: ${m.text()}`); });
  await p2.goto(`${env.px.base}/player`);
  await p2.waitForURL(/\/login$/);
  assert.match(await p2.textContent('form p'), /house PIN/);
  assert.equal(await p2.locator('text=Robin').count(), 0, 'no profiles before the house PIN');
  await p2.fill('input[type=password]', PIN);
  await p2.click('button[type=submit]');
  await p2.locator('#who-screen').waitFor();
  await p2.click('.who-p:has-text("Robin")');
  // the list opens on Robin's own channels (her favourite), not All Channels
  await p2.waitForSelector('.channel-item .channel-name:has-text("KUSA NBC")', { timeout: 15000 });
  assert.equal(await p2.evaluate(() => state.currentCat), 'favs');
  assert.equal(await p2.textContent('#acct-av'), 'R');
  await c2.close();
});

test('Alex deletes Robin (asks first); the Back button leaves the picker', async () => {
  await menu('Settings');
  const del = page.locator('#set-people .pp-row:has-text("Robin") button:has-text("Delete")');
  await del.click();
  assert.match(await page.textContent('#set-people .pp-row:has-text("Robin")'), /Delete Robin\?/);
  await page.click('#set-people .pp-row:has-text("Robin") button.armed');
  await toastSays(/^Deleted Robin$/);
  assert.ok(await until(async () => (await people().count()) === 2), "Alex and Sam are left");
  await page.click('#set-back');
  await menu('Switch profile');
  await page.click('#who-back');
  assert.ok(await page.locator('#who-screen').isHidden());
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
