// Reminder notifications: asked for when the first reminder is set, shown (through /notify-sw.js) only when
// the player is not in view, never while it is, and the in-page pop-up still appears either way.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env;
test.before(async () => { env = await start(); });
test.after(async () => { if (env) await env.stop(); });

// A reminder for KMGH starting in 30 s (inside the 60 s lead), as if set from the guide
const addReminder = page => page.evaluate(() => {
  const ch = state.channels.find(c => c.name === 'KMGH ABC');
  const s = Math.floor(Date.now() / 1000) + 30;
  lsSet(K.reminders, [{ k: chKey(ch), n: ch.name, s, e: s + 1800, t: 'Later Show' }]);
  try { localStorage.removeItem(K.remindSeen); } catch {}
});
const shown = page => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? (await reg.getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag })) : [];
});
const setInView = (page, inView) => page.evaluate(v => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v });
  document.hasFocus = () => v;
}, inView);

test('setting the first reminder asks once for notifications', async () => {
  const { ctx, page } = await env.openPlayer();
  const asked = await page.evaluate(async () => {
    let n = 0;
    Notification.requestPermission = () => { n++; return Promise.resolve('default'); };
    const ch = state.channels.find(c => c.name === 'KUSA NBC');
    const s = Math.floor(Date.now() / 1000) + 3600;
    toggleReminder(ch, s, s + 1800, 'Show A');
    toggleReminder(ch, s + 1800, s + 3600, 'Show B');
    toggleReminder(ch, s, s + 1800, 'Show A');   // cancelling does not ask
    return n;
  });
  assert.equal(asked, 2, 'asks while the answer is still open (the browser itself only prompts once)');
  // once answered, it no longer asks
  const { ctx: ctx2, page: page2 } = await env.openPlayer({ permissions: ['notifications'] });
  const asked2 = await page2.evaluate(() => {
    let n = 0;
    Notification.requestPermission = () => { n++; return Promise.resolve('granted'); };
    const ch = state.channels[0]; const s = Math.floor(Date.now() / 1000) + 3600;
    toggleReminder(ch, s, s + 1800, 'Show C');
    return n;
  });
  assert.equal(asked2, 0);
  await ctx.close(); await ctx2.close();
});

test('player not in view: a notification, plus the pop-up for when you come back', async () => {
  const { ctx, page } = await env.openPlayer({ permissions: ['notifications'] });
  await setInView(page, false);
  await addReminder(page);
  await page.evaluate(() => checkReminders());
  let list = [];
  for (let i = 0; i < 50 && !list.length; i++) { list = await shown(page); if (!list.length) await page.waitForTimeout(200); }
  assert.equal(list.length, 1, 'one notification shown');
  assert.match(list[0].title, /^Starts \d{1,2}:\d{2}.*: Later Show$/);
  assert.equal(list[0].body, 'KMGH ABC');
  assert.ok(await page.locator('#remind-pop.show').isVisible());
  // the worker only shows notifications: it does not handle the page's requests
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller && 'controlled'), false);
  await ctx.close();
});

test('player in view: only the pop-up, no notification', async () => {
  const { ctx, page } = await env.openPlayer({ permissions: ['notifications'] });
  await setInView(page, true);
  await addReminder(page);
  await page.evaluate(() => checkReminders());
  await page.locator('#remind-pop.show').waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(await shown(page), []);
  await ctx.close();
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
