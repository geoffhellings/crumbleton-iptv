// Admins and "Who's watching": ADMIN_PIN unlocks a signed-in browser; only admins see the list,
// which holds channel, device and address but never the link or the login.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, USER, PASS, q, waitFor, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN, ADMIN_PIN }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const form = body => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
async function signIn() {
  const r = await fetch(`${px.base}/login`, form('pin=' + encodeURIComponent(PIN)));
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = (cookie, p, headers = {}) => fetch(px.base + p, { headers: { Cookie: cookie, ...headers } });
const post = (cookie, p, body = '') => fetch(px.base + p, { ...form(body), headers: { ...form().headers, Cookie: cookie } });

test('a signed-in browser is not an admin until it enters the admin PIN', async () => {
  let c = await signIn();
  assert.deepEqual(await (await get(c, '/me')).json(), { admin: false, adminFor: 0, adminLapsed: false, canUnlock: true, manage: false, people: false, person: null, kids: false, limited: false, signIn: 'pin' });
  assert.equal((await get(c, '/watching')).status, 403);
  // wrong PIN, and the sign-in PIN, are refused
  assert.equal((await post(c, '/admin/unlock', 'pin=nope')).status, 401);
  assert.equal((await post(c, '/admin/unlock', 'pin=' + PIN)).status, 401);
  const ok = await post(c, '/admin/unlock', 'pin=' + ADMIN_PIN);
  assert.equal(ok.status, 200);
  assert.notEqual(follow(ok, c), c, 'a new cookie after the unlock');
  assert.equal((await get(c, '/me')).status, 401, 'the old one is gone');
  c = follow(ok, c);
  assert.equal((await (await get(c, '/me')).json()).admin, true);
  assert.equal((await get(c, '/watching')).status, 200);
  // another browser signed in with the normal PIN is still not an admin
  const other = await signIn();
  assert.equal((await get(other, '/watching')).status, 403);
  // Leave admin
  assert.equal((await post(c, '/admin/lock')).status, 200);
  assert.equal((await get(c, '/watching')).status, 403);
});

test('admin routes need sign-in, POST, and the same site', async () => {
  assert.equal((await fetch(`${px.base}/me`)).status, 401);
  assert.equal((await fetch(`${px.base}/admin/unlock`, form('pin=' + ADMIN_PIN))).status, 401);
  let c = await signIn();
  assert.equal((await get(c, '/admin/unlock')).status, 405);
  const cross = await fetch(`${px.base}/admin/unlock`, { ...form('pin=' + ADMIN_PIN),
    headers: { ...form().headers, Cookie: c, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(cross.status, 403);
  assert.equal((await get(c, '/me')).status, 200);
  assert.equal((await (await get(c, '/me')).json()).admin, false);
});

test('the list shows channel, device and address, marks this screen, and never the login', async () => {
  let c = await signIn();
  c = follow(await post(c, '/admin/unlock', 'pin=' + ADMIN_PIN), c);
  const ts = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  const ac = new AbortController();
  const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
  const r = await fetch(`${px.base}/stream?url=${q(ts)}&max=2&sid=playbackWWWW&ch=${q('KMGH ABC')}`,
    { signal: ac.signal, headers: { Cookie: c, 'User-Agent': ua } });
  await r.body.getReader().read();
  const res = await get(c, '/watching?sid=playbackWWWW');
  const text = await res.text();
  assert.ok(!text.includes(USER) && !text.includes(PASS) && !text.includes('playbackWWWW'), text);
  const { list } = JSON.parse(text);
  assert.equal(list.length, 1);
  assert.equal(list[0].ch, 'KMGH ABC');
  assert.equal(list[0].device, 'Chrome on Android phone');
  assert.equal(list[0].you, true);
  assert.ok(list[0].ip);
  ac.abort();
  assert.ok(await waitFor(async () => (await (await get(c, '/watching')).json()).list.length === 0), 'still listed after stop');
});

test('device names', () => {
  const d = px.deviceName;
  assert.equal(d('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge on Windows');
  assert.equal(d('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
  assert.equal(d('Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/5.0 Chrome/94.0 TV Safari/537.36'), 'Samsung Internet on TV');
  assert.equal(d(''), 'Unknown device');
});

test('an admin can stop a stream: its slot frees, it is refused after, and the player can ask why', async () => {
  let admin = await signIn(); const viewer = await signIn();
  admin = follow(await post(admin, '/admin/unlock', 'pin=' + ADMIN_PIN), admin);
  const ts = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  const r = await fetch(`${px.base}/stream?url=${q(ts)}&max=1&sid=playbackSSSS&ch=${q('KUSA NBC')}`, { headers: { Cookie: viewer } });
  const reader = r.body.getReader();
  await reader.read();
  const { list } = await (await get(admin, '/watching')).json();
  const row = list.find(w => w.ch === 'KUSA NBC');
  assert.match(row.id, /^[0-9a-f]{12}$/);

  // only admins, only POST, only a real id
  assert.equal((await post(viewer, `/admin/stop?id=${row.id}`)).status, 403);
  assert.equal((await get(admin, `/admin/stop?id=${row.id}`)).status, 405);
  assert.equal((await post(admin, '/admin/stop?id=000000000000')).status, 404);
  assert.deepEqual(await (await get(viewer, '/streams/stopped?sid=playbackSSSS')).json(), { stopped: false });

  assert.equal((await post(admin, `/admin/stop?id=${row.id}`)).status, 200);
  // the viewer's connection ends
  let ended = false;
  try { for (let i = 0; i < 200; i++) { const c = await reader.read(); if (c.done) { ended = true; break; } } } catch { ended = true; }
  assert.ok(ended, 'stream still open after stop');
  assert.equal((await get(admin, '/watching')).status, 200);
  assert.ok(!(await (await get(admin, '/watching')).json()).list.some(w => w.ch === 'KUSA NBC'));
  assert.deepEqual(await (await get(viewer, '/streams/stopped?sid=playbackSSSS')).json(), { stopped: true });
  const again = await get(viewer, `/stream?url=${q(ts)}&sid=playbackSSSS`);
  assert.equal(again.status, 410);
  assert.equal(again.headers.get('x-crumbelton-stopped'), '1');
  // the slot is free: a new playback on the 1-stream account starts
  const fresh = await fetch(`${px.base}/stream?url=${q(ts)}&max=1&sid=playbackNNNN`, { headers: { Cookie: viewer } });
  assert.equal(fresh.status, 200);
  await fresh.body.cancel();
});

test('recordings storage limit: only an admin can set it; everyone sees it', async () => {
  let c = await signIn();
  const json = { 'Content-Type': 'application/json' };
  const set = cookie => fetch(px.base + '/recordings/settings', { method: 'POST', headers: { ...json, Cookie: cookie }, body: JSON.stringify({ limitGB: 500 }) });
  const r = await set(c);
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /Only an admin/);
  let g = await (await get(c, '/recordings')).json();
  assert.equal(g.canSetLimit, false);
  assert.equal(g.limit, 0);
  c = follow(await post(c, '/admin/unlock', 'pin=' + ADMIN_PIN), c);
  assert.equal((await set(c)).status, 200);
  g = await (await get(c, '/recordings')).json();
  assert.equal(g.canSetLimit, true);
  assert.equal(g.limit, 500e9);
  const other = await signIn();
  assert.equal((await (await get(other, '/recordings')).json()).limit, 500e9, 'everyone sees the limit');
  await post(c, '/admin/lock');
});

test('streams allowed and saved logins: only an admin changes them; the proxy keeps the number', async () => {
  let c = await signIn();
  const acct = `${prov.base}/live/${USER}/${PASS}/77.ts`;
  // a non-admin can't set it, and its own max= doesn't raise it
  assert.equal((await post(c, `/streams/limit?url=${q(acct)}&max=5`)).status, 403);
  let s = await (await get(c, `/streams?url=${q(acct)}`)).json();
  assert.notEqual(s.max, 5);   // (an earlier admin playback on this account already set it)
  assert.equal(s.canSet, false);
  c = follow(await post(c, '/admin/unlock', 'pin=' + ADMIN_PIN), c);
  assert.equal((await post(c, `/streams/limit?url=${q(acct)}&max=1`)).status, 200);
  await post(c, '/admin/lock');
  s = await (await get(c, `/streams?url=${q(acct)}`)).json();
  assert.equal(s.max, 1);
  // a viewer asking for 5 still gets 1: the second playback is refused
  const viewer = await signIn();
  const one = await fetch(`${px.base}/stream?url=${q(acct)}&max=5&sid=playbackAAAA`, { headers: { Cookie: viewer } });
  assert.equal(one.status, 200);
  const two = await fetch(`${px.base}/stream?url=${q(acct)}&max=5&sid=playbackBBBB`, { headers: { Cookie: viewer } });
  assert.equal(two.status, 429);
  await one.body.cancel(); await two.body.cancel().catch(() => {});
  await fetch(`${px.base}/streams/release?sid=playbackAAAA`, { method: 'POST', headers: { Cookie: viewer } });

  // saved logins sent by a non-admin are ignored; an admin's are kept
  const json = { 'Content-Type': 'application/json' };
  const send = (cookie, name, t) => fetch(px.base + '/settings', { method: 'POST', headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ crumbelton_profiles: { v: [{ mode: 'm3u', name, url: 'http://x.example/p.m3u' }], t } }) });
  const before = (await (await get(viewer, '/settings')).json()).crumbelton_profiles;
  await send(viewer, 'Sneaky', Date.now());
  assert.deepEqual((await (await get(viewer, '/settings')).json()).crumbelton_profiles, before);
  c = follow(await post(c, '/admin/unlock', 'pin=' + ADMIN_PIN), c);
  await send(c, 'Family', Date.now() + 1000);
  assert.equal((await (await get(viewer, '/settings')).json()).crumbelton_profiles.v[0].name, 'Family');
  await post(c, '/admin/lock');
});
