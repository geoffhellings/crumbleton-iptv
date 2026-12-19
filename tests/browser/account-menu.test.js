// UI-ROADMAP stage 7: the account menu in groups (profile, Your viewing, Display, then Streams / Settings / sign-out) and
// sign-out wording that says what really happens: Lock this browser (house PIN), Sign out of this profile (Google in front).
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
const errors = [];
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 768 } }));
  page.on('pageerror', e => errors.push(String(e)));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);

test('the menu reads in groups, sign-out last', async () => {
  await js(() => toggleAcctMenu(true));
  const order = await js(() => [...document.querySelectorAll('#acct-menu > *')].filter(e => e.offsetParent)
    .map(e => e.classList.contains('acct-grp') ? '#' + e.textContent : e.classList.contains('acct-sep') ? '—' : (e.querySelector('span') || e).textContent.trim()).filter(Boolean));
  const g1 = order.indexOf('#Your viewing'), g2 = order.indexOf('#Display');
  assert.ok(g1 > 0 && g2 > g1, order.join(' | '));
  assert.ok(order.indexOf('Reminders') > g1 && order.indexOf('Reminders') < g2);
  assert.ok(order.indexOf('Text size') > g2);
  assert.equal(order[order.length - 1], 'Lock this browser', order.join(' | '));
  assert.ok(order.indexOf('Settings') > order.indexOf('Keyboard shortcuts'));
  await js(() => toggleAcctMenu(false));
});

// The guide and Home cover the page area (z-index 30): the top bar's menus must still be drawn on top of them
// (they opened underneath the guide before v48; the class said open, nothing showed).
test('the account menu and the bell show on top of the guide and Home', async () => {
  const onTop = sel => js(s => {
    const m = document.querySelector(s), r = m.getBoundingClientRect();
    const at = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(30, r.height / 2));
    return !!(at && at.closest(s));
  }, sel);
  await page.click('.channel-item:has-text("KMGH ABC")');   // with a channel playing, as the owner had it
  for (const [where, open, close] of [
    ['guide', () => { if (!document.getElementById('guide').classList.contains('open')) toggleGuide(); }, () => toggleGuide()],
    ['Home', () => openHome(), () => goHome()],
  ]) {
    await js(open);
    await page.waitForTimeout(300);
    await page.click('#acct-btn');
    assert.ok(await onTop('#acct-menu'), `account menu covered on ${where}`);
    await page.keyboard.press('Escape');
    await page.click('#bell-btn');
    assert.ok(await onTop('#bell-pop'), `bell covered on ${where}`);
    await js(() => toggleBell(false));
    await js(close);
  }
  await js(() => stopStream());
});

test('sign-out says what it does: the house PIN here, the profile behind Google', async () => {
  assert.equal(await js(() => me.signIn), 'pin', 'the proxy says how this browser got in');
  assert.match(await js(() => document.getElementById('lock-btn').title), /house PIN again/);
  const proxy = await js(() => {
    const keep = ppl.list, how = me.signIn;
    me.signIn = 'proxy'; ppl.list = [{ id: 'a', name: 'A', color: '#4f8ff7' }]; updateLockUi();
    const r = { label: document.getElementById('lock-lbl').textContent, title: document.getElementById('lock-btn').title, set: document.getElementById('set-lock-val').textContent };
    ppl.list = []; updateLockUi(); r.noProfiles = document.getElementById('lock-btn').style.display;
    me.signIn = 'open'; ppl.list = keep; updateLockUi(); r.open = document.getElementById('lock-btn').style.display;
    me.signIn = how; updateLockUi();
    return r;
  });
  assert.equal(proxy.label, 'Sign out of this profile');
  assert.match(proxy.title, /Who’s watching.*Google sign-in stays/);
  assert.equal(proxy.set, 'back to Who’s watching');
  assert.equal(proxy.noProfiles, 'none', 'behind Google with no profiles there is nothing to sign out of');
  assert.equal(proxy.open, 'none', 'no PIN: nothing to sign out of');
  assert.equal(await js(() => document.getElementById('lock-lbl').textContent), 'Lock this browser');
  assert.deepEqual(errors, []);
});
