// Viewing profiles (people.js + server.js + recorder.js): the first profile is the owner's and admin, and takes
// over everything kept so far; each person has their own favourites and recordings; PINs; deleting a profile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, tempDataDir, waitFor, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px, recDir;
test.before(async () => {
  prov = await fakeProvider();
  recDir = tempDataDir();
  px = await loadProxy({ PIN, ADMIN_PIN, RECORD_DIR: recDir, RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

async function signIn() {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = async (c, p) => (await fetch(px.base + p, { headers: { Cookie: c } })).json();
const post = (c, p, body, headers = {}) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c, ...headers }, body: body ? JSON.stringify(body) : undefined });
const unlock = c => fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: c }, body: 'pin=' + ADMIN_PIN });
const favs = (list, t = Date.now()) => ({ crumbelton_favs: { v: list, t } });
const LIVE = () => prov.base + '/vid/live.ts';

let alex, robin, sam, ids = {};
test('the first profile: admin only, needs a PIN, and takes over what was shared', async () => {
  alex = await signIn();
  await post(alex, '/settings', favs(['abc|1']));   // before profiles: the shared copy
  const p0 = await get(alex, '/people');
  assert.deepEqual([p0.list, p0.me, p0.manage], [[], null, false], 'with ADMIN_PIN set, managing needs the admin unlock first');
  const other = await signIn();
  alex = follow(await unlock(alex), alex);
  assert.equal((await post(alex, '/people/save', { name: 'Alex' })).status, 400, 'an admin profile needs a PIN');
  assert.equal((await post(alex, '/people/save', { name: 'Alex', pin: '4321' })).status, 400, 'of 6 or more characters');
  const r = await post(alex, '/people/save', { name: 'Alex', pin: '432100' });
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.first, true);
  assert.equal(d.person.admin, true);
  ids.alex = d.person.id;
  const me = await get(alex, '/me');
  assert.equal(me.person.name, 'Alex');
  assert.equal(me.admin, true);
  assert.equal(me.canUnlock, false, 'an admin profile replaces the admin PIN unlock');
  const s = await get(alex, '/settings');
  assert.deepEqual(s.crumbelton_favs.v, ['abc|1'], 'Alex now has what was shared');
  assert.equal(s._person, ids.alex);
  // a browser that hasn't picked gets no favourites, can't change anything, and can't manage
  const o = await get(other, '/settings');
  assert.equal(o.crumbelton_favs, undefined);
  assert.equal(o._person, null);
  assert.equal((await post(other, '/people/save', { name: 'Sneaky' })).status, 403);
  assert.equal((await get(other, '/me')).manage, false);
});

test('Alex adds Robin (no PIN) and Sam (PIN); picking checks the PIN; ADMIN_PIN opens an admin profile', async () => {
  ids.robin = (await (await post(alex, '/people/save', { name: 'Robin' })).json()).person.id;
  ids.sam = (await (await post(alex, '/people/save', { name: 'Sam', pin: '1234', color: '#e5484d' })).json()).person.id;
  assert.equal((await post(alex, '/people/save', { name: 'robin' })).status, 400, 'names are unique');
  const list = (await get(alex, '/people')).list;
  assert.deepEqual(list.map(p => [p.name, p.admin, p.hasPin]), [['Alex', true, true], ['Robin', false, false], ['Sam', false, true]]);
  assert.ok(!JSON.stringify(list).includes('salt'), 'no PIN hashes handed out');
  assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'people.json'), 'utf8').includes('1234'), 'PINs are kept only as hashes');

  robin = await signIn(); sam = await signIn();
  let r1 = await post(robin, `/people/pick?id=${ids.robin}`, {});
  assert.equal(r1.status, 200); robin = follow(r1, robin);
  assert.equal((await post(sam, `/people/pick?id=${ids.sam}`, { pin: '9999' })).status, 401);
  r1 = await post(sam, `/people/pick?id=${ids.sam}`, { pin: '1234' });
  assert.equal(r1.status, 200); assert.notEqual(follow(r1, sam), sam, 'a new cookie with the profile'); sam = follow(r1, sam);
  assert.equal((await post(sam, `/people/pick?id=${ids.sam}`, {})).status, 200, 'the screen remembers Sam: no PIN to open her again');
  assert.equal((await post(robin, `/people/pick?id=${ids.sam}`, {})).status, 401, 'but another screen needs it');
  let g2 = await signIn();
  assert.equal((await post(g2, `/people/pick?id=${ids.alex}`, {})).status, 401);
  r1 = await post(g2, `/people/pick?id=${ids.alex}`, { pin: ADMIN_PIN });
  assert.equal(r1.status, 200, 'the admin PIN is a way back in'); g2 = follow(r1, g2);
  assert.equal((await get(g2, '/me')).admin, true);
  // Robin is not an admin
  assert.equal((await get(robin, '/me')).admin, false);
  assert.equal((await post(robin, '/people/save', { name: 'Greg' })).status, 403);
  assert.equal((await post(robin, `/streams/limit?url=${encodeURIComponent(LIVE())}&max=5`)).status, 403);
});

test('the sign-in page asks for the house PIN first: profiles are picked after, in the player', async () => {
  const form = body => fetch(px.base + '/login', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const page = await (await fetch(px.base + '/login')).text();
  assert.match(page, /Enter the house PIN/);
  for (const n of ['Alex', 'Robin', 'Sam']) assert.ok(!page.includes(n), 'no profiles before the house PIN: ' + n);
  assert.ok(!/<script/i.test(page));
  // a profile without a PIN is no way in
  assert.equal((await form('person=' + ids.robin)).status, 401);
  assert.equal((await fetch(px.base + '/me')).status, 401);
  // signed in: the sign-in page goes on to the player
  const kc = (await form('pin=' + PIN)).headers.getSetCookie()[0].split(';')[0];
  const again = await fetch(px.base + '/login', { headers: { Cookie: kc }, redirect: 'manual' });
  assert.deepEqual([again.status, again.headers.get('location')], [303, '/player']);
});

test('favourites are kept per person; a page that thinks it is someone else can’t write', async () => {
  assert.equal((await get(robin, '/settings')).crumbelton_favs, undefined);
  await post(robin, '/settings', favs(['nbc|2']), { 'X-Crumbelton-Person': ids.robin });
  assert.deepEqual((await get(robin, '/settings')).crumbelton_favs.v, ['nbc|2']);
  assert.deepEqual((await get(alex, '/settings')).crumbelton_favs.v, ['abc|1'], 'Alex’s are untouched');
  // a stale tab (says it is Alex) on Robin's browser
  await post(robin, '/settings', favs(['zzz|9'], Date.now() + 1000), { 'X-Crumbelton-Person': ids.alex });
  assert.deepEqual((await get(robin, '/settings')).crumbelton_favs.v, ['nbc|2']);
  assert.deepEqual((await get(alex, '/settings')).crumbelton_favs.v, ['abc|1']);
  // hidden channels and "Most watched" counts are per person as well
  await post(robin, '/settings', { crumbelton_hidden_ch: { v: ['nbc|3'], t: Date.now() }, crumbelton_ch_plays: { v: { 'nbc|2': { n: 1, t: 1 } }, t: Date.now() } },
    { 'X-Crumbelton-Person': ids.robin });
  const k = await get(robin, '/settings'), g = await get(alex, '/settings');
  assert.deepEqual(k.crumbelton_hidden_ch.v, ['nbc|3']);
  assert.equal(k.crumbelton_ch_plays.v['nbc|2'].n, 1);
  assert.equal(g.crumbelton_hidden_ch, undefined, 'Alex hides nothing');
  assert.equal(g.crumbelton_ch_plays, undefined);
  await post(robin, '/settings', { crumbelton_lists: { v: [{ id: 'k1', name: 'Cartoons', keys: ['nbc|2'] }], t: Date.now() } }, { 'X-Crumbelton-Person': ids.robin });
  assert.equal((await get(robin, '/settings')).crumbelton_lists.v[0].name, 'Cartoons');
  assert.equal((await get(alex, '/settings')).crumbelton_lists, undefined, 'lists are per person');
  // Simple view: on for a profile added later, off for the first (the admin's); each person's own switch is theirs
  const list = (await get(alex, '/people')).list;
  assert.equal(list.find(p => p.id === ids.alex).simple, false, 'the first profile (the admin)');
  assert.equal(list.find(p => p.id === ids.robin).simple, true, 'a profile added later');
  await post(robin, '/settings', { crumbelton_simple: { v: false, t: Date.now() } }, { 'X-Crumbelton-Person': ids.robin });
  assert.equal((await get(robin, '/settings')).crumbelton_simple.v, false);
  assert.equal((await get(alex, '/settings')).crumbelton_simple, undefined, 'per person');
  // the order of the groups under More categories is each person's too
  await post(robin, '/settings', { crumbelton_group_order: { v: ['PPV EVENTS', 'US'], t: Date.now() } }, { 'X-Crumbelton-Person': ids.robin });
  assert.deepEqual((await get(robin, '/settings')).crumbelton_group_order.v, ['PPV EVENTS', 'US']);
  assert.equal((await get(alex, '/settings')).crumbelton_group_order, undefined);
});

test('recordings: each sees their own, the same show is shared, the admin sees all; deleting takes it off your list', async () => {
  const anon = await signIn();
  assert.equal((await post(anon, '/recordings', { url: LIVE(), ch: 'Test', title: 'X', now: true })).status, 403, 'pick a profile first');
  const t = Date.now() / 1000;
  const show = { url: LIVE(), ch: 'Test pattern TS', title: 'Late Film', s: t + 3600, e: t + 7200 };
  const k = await (await post(robin, '/recordings', show)).json();
  const d = await (await post(sam, '/recordings', show)).json();
  assert.equal(d.existed, false, 'not told that someone records it already (security review F9)');
  assert.equal(d.job.id, k.job.id, 'one recording, one stream');
  assert.deepEqual(d.job.ownerNames, [], 'nor who');
  const solo = (await (await post(sam, '/recordings', { ...show, title: 'Sam only', s: t + 9000, e: t + 10000 })).json()).job;
  const kimList = (await get(robin, '/recordings')).list;
  assert.deepEqual(kimList.map(j => j.title), ['Late Film']);
  assert.equal((await get(sam, '/recordings')).list.length, 2);
  const all = await get(alex, '/recordings');
  assert.equal(all.everyone, true);
  assert.deepEqual(all.list.find(j => j.id === k.job.id).ownerNames.sort(), ['Robin', 'Sam']);
  // Robin can't touch Sam's own one
  assert.equal((await post(robin, `/recordings/delete?id=${solo.id}`)).status, 404);
  // Robin takes the shared one off her list: Sam keeps it
  const del = await (await post(robin, `/recordings/delete?id=${k.job.id}`)).json();
  assert.equal(del.mineOnly, true);
  assert.equal((await get(robin, '/recordings')).list.length, 0);
  assert.equal((await get(sam, '/recordings')).list.length, 2);
  // a series is per person too
  const sr = await post(robin, '/recordings/series', { url: LIVE() + '?other=1',   // another channel, so it doesn't overlap Sam's
    ch: 'Test pattern TS', title: 'Daily Pattern', guide: { short: prov.base + '/player_api.php?action=get_short_epg' }, keep: 3 });
  assert.equal(sr.status, 201);
  assert.equal((await get(sam, '/recordings')).series.length, 0);
  assert.equal((await get(alex, '/recordings')).series[0].personName, 'Robin');
});

test('deleting a profile deletes its recordings and series, never the only admin or yourself', async () => {
  assert.equal((await post(alex, `/people/delete?id=${ids.alex}`)).status, 400);
  const before = (await get(alex, '/recordings')).list.length;
  const r = await (await post(alex, `/people/delete?id=${ids.sam}`)).json();
  assert.equal(r.deleted, true);
  assert.equal(r.recordings, 2);
  assert.equal((await get(alex, '/recordings')).list.length, before - 2);
  assert.equal((await get(sam, '/me')).person, null, 'Sam’s screens go back to the picker');
  await post(alex, `/people/delete?id=${ids.robin}`);
  assert.equal((await get(alex, '/recordings')).series.length, 0);
  // Alex can't stop being the only admin
  assert.equal((await post(alex, `/people/save?id=${ids.alex}`, { admin: false })).status, 400);
});
