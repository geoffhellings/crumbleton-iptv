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
