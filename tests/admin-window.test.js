// Admin rights end a while after the PIN (ADMIN_MINUTES; an hour by default): the screen stays signed in and
// on its profile, and a PIN (the admin's own, or the admin PIN) opens them again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProxy, tempDataDir, sleep, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let px;
test.before(async () => { px = await loadProxy({ PIN, ADMIN_PIN, ADMIN_MINUTES: '0.02', RECORD_DIR: tempDataDir() }); });   // 1.2 s
test.after(() => { px.server.close(); px.server.closeAllConnections(); });

const form = (body, cookie) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie || '' }, body });
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: JSON.stringify(body || {}) });
const me = async c => (await fetch(px.base + '/me', { headers: { Cookie: c } })).json();

test('admin rights lapse after the window; the profile’s own PIN or the admin PIN opens them again', async () => {
  let c = (await fetch(`${px.base}/login`, form('pin=' + PIN))).headers.getSetCookie()[0].split(';')[0];
  c = follow(await fetch(`${px.base}/admin/unlock`, form('pin=' + ADMIN_PIN, c)), c);
  const r = await post(c, '/people/save', { name: 'Alex', pin: '432100' });
  assert.equal(r.status, 201);
  const id = (await r.json()).person.id;
  let m = await me(c);
  assert.equal(m.admin, true);
  assert.ok(m.adminFor > 0 && m.adminFor <= 1200);
  await sleep(1400);
  m = await me(c);
  assert.deepEqual([m.admin, m.adminLapsed, m.canUnlock, m.person && m.person.id], [false, true, true, id], 'still Alex, not admin');
  assert.equal((await fetch(px.base + '/watching', { headers: { Cookie: c } })).status, 403);
  assert.equal((await post(c, '/people/save', { name: 'Robin' })).status, 403, 'can’t manage');
  // picking himself again on this screen (remembered, no PIN) doesn't bring them back
  c = follow(await post(c, `/people/pick?id=${id}`), c);
  assert.equal((await me(c)).admin, false);
  // his own PIN does
  assert.equal((await fetch(`${px.base}/admin/unlock`, form('pin=0000', c))).status, 401);
  const u = await fetch(`${px.base}/admin/unlock`, form('pin=432100', c));
  assert.equal(u.status, 200);
  c = follow(u, c);
  assert.equal((await me(c)).admin, true);
  assert.equal((await post(c, '/people/save', { name: 'Robin' })).status, 201);
});
