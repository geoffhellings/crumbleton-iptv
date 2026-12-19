// Recording extensions (recorder.js extendJob, recplan.js peakNeed): extra time when scheduling, on a scheduled or
// running recording and per series; the end moves at once; an extension that needs more streams than the account has
// is refused with the recordings in the way (someone else's without its title) unless forced; the same channel's next
// recording keeps its times (RELIABILITY.md stage 2); only the owner or an admin, and a shared recording can only be made longer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, follow, waitFor } = require('./helpers');
const { peakNeed } = require('../recplan');
const { PAD_BEFORE, PAD_AFTER } = require('../recorder');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px;
test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN, ADMIN_PIN, RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

async function signIn() {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = async (c, p) => (await fetch(px.base + p, { headers: { Cookie: c } })).json();
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: body ? JSON.stringify(body) : undefined });
const LIVE = () => prov.base + '/vid/live.ts';
const OTHER = () => prov.base + '/vid/ac3.ts';
const MIN = 60000;
const H = 3600;

let alex, robin, dee;
const ids = {};
test('setup: Alex (admin), Robin and Dee', async () => {
  alex = await signIn();
  alex = follow(await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: alex }, body: 'pin=' + ADMIN_PIN }), alex);
  ids.alex = (await (await post(alex, '/people/save', { name: 'Alex', pin: '432100' })).json()).person.id;
  ids.robin = (await (await post(alex, '/people/save', { name: 'Robin' })).json()).person.id;
  ids.dee = (await (await post(alex, '/people/save', { name: 'Dee' })).json()).person.id;
  robin = await signIn();
  robin = follow(await post(robin, `/people/pick?id=${ids.robin}`, {}), robin);
  dee = await signIn();
  dee = follow(await post(dee, `/people/pick?id=${ids.dee}`, {}), dee);
});

test('peakNeed: counts each channel once at a time, only within the window', () => {
  const j = (id, url, start, end, status = 'scheduled') => ({ id, url, key: 'k', start, end, status });
  const jobs = [j('a', 'u1', 0, 100), j('b', 'u2', 50, 150), j('c', 'u1', 100, 200), j('d', 'u3', 300, 400), j('e', 'u4', 0, 500, 'done')];
  assert.equal(peakNeed(jobs, j('x', 'u5', 60, 90), 60, 90).peak, 3, 'a, b and x at once');
  assert.equal(peakNeed(jobs, j('x', 'u1', 60, 90), 60, 90).peak, 2, 'x on a’s channel counts once');
  assert.equal(peakNeed(jobs, j('x', 'u5', 200, 300), 200, 300).peak, 1, 'touching ends do not overlap; a done one is not counted');
  assert.deepEqual(peakNeed(jobs, j('x', 'u5', 120, 160), 120, 160).others.map(o => o.id).sort(), ['b', 'c']);
  assert.equal(peakNeed([j('y', 'u9', 0, 10)].map(o => ({ ...o, key: 'other' })), j('x', 'u5', 0, 10), 0, 10).peak, 1, 'another account is not counted');
});

test('when scheduling: extra time moves the end; a bad amount is refused', async () => {
  const t = Math.floor(Date.now() / 1000);
  const show = { url: LIVE(), ch: 'Test pattern TS', title: 'Big Match', s: t + 10 * H, e: t + 11 * H, max: 2 };
  const r = await post(alex, '/recordings', { ...show, extend: 30 });
  assert.equal(r.status, 201);
  const { job } = await r.json();
  assert.equal(job.extend, 30);
  assert.equal(job.end, show.e * 1000 + PAD_AFTER + 30 * MIN, 'the show’s end, the usual 2 minutes, then 30 more');
  assert.equal(job.start, show.s * 1000 - PAD_BEFORE, 'the start is as before');
  for (const extend of [241, 2.5, -5, 'lots']) {
    assert.equal((await post(alex, '/recordings', { ...show, s: t + 20 * H, e: t + 21 * H, extend })).status, 400, `extend ${extend}`);
  }
  ids.match = job.id;
});

test('extend a scheduled recording: set, change, take off; the new end shows at once', async () => {
  const ext = mins => post(alex, `/recordings/extend?id=${ids.match}`, mins == null ? {} : { mins });
  const normal = (await get(alex, '/recordings')).list.find(j => j.id === ids.match).end - 30 * MIN;
  let r = await ext(15);
  assert.equal(r.status, 200);
  let d = await r.json();
  assert.equal(d.job.end, normal + 15 * MIN, 'set to 15, not 30 + 15');
  assert.equal(d.job.extend, 15);
  assert.equal((await get(alex, '/recordings')).list.find(j => j.id === ids.match).end, normal + 15 * MIN, 'the list has it');
  d = await (await ext(0)).json();
  assert.equal(d.job.end, normal);
  assert.equal(d.job.extend, 0);
  assert.equal((await ext(null)).status, 400, 'no amount');
  assert.equal((await ext(500)).status, 400);
  assert.equal((await post(alex, '/recordings/extend?id=0123456789', { mins: 5 })).status, 404);
  assert.equal((await fetch(`${px.base}/recordings/extend?id=${ids.match}`, { headers: { Cookie: alex } })).status, 405);
  assert.equal((await post(alex, '/recordings/extend?id=x', { mins: 5 })).status, 404, 'a bad id');
  await post(alex, `/recordings/stop?id=${ids.match}`);   // cancel
});

test('conflicts: the extra time needing a second stream is refused with what is in the way, unless forced', async () => {
  const t = Math.floor(Date.now() / 1000);
  const a = (await (await post(alex, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title: 'Overtime Game', s: t + 30 * H, e: t + 31 * H, max: 1 })).json()).job;
  const b = (await (await post(alex, '/recordings', { url: OTHER(), ch: 'Other channel', title: 'Late News', s: t + 31 * H + 300, e: t + 32 * H, max: 1 })).json()).job;
  assert.ok(a && b);
  // The game ends 31:02 and the news starts 31:04 (a minute early): 1 minute more fits, 15 doesn't
  assert.equal((await post(alex, `/recordings/extend?id=${a.id}`, { mins: 1 })).status, 200, 'ends 31:03, the news starts 31:04');
  const r = await post(alex, `/recordings/extend?id=${a.id}`, { mins: 15 });
  assert.equal(r.status, 409);
  const d = await r.json();
  assert.match(d.error, /more streams than the account has/);
  assert.deepEqual(d.conflicts.map(c => c.title), ['Late News']);
  assert.ok(!JSON.stringify(d).includes('/vid/') && !JSON.stringify(d).includes(USER), 'no links');
  assert.equal((await get(alex, '/recordings')).list.find(j => j.id === a.id).extend, 1, 'unchanged');
  const f = await (await post(alex, `/recordings/extend?id=${a.id}`, { mins: 15, force: true })).json();
  assert.equal(f.job.extend, 15, 'forced: you chose to');
  // The same at scheduling time
  const c = await post(alex, '/recordings', { url: OTHER(), ch: 'Other channel', title: 'Long Film', s: t + 29 * H, e: t + 30 * H - 600, max: 1, extend: 30 });
  assert.equal(c.status, 409);
  assert.deepEqual((await c.json()).conflicts.map(x => x.title), ['Overtime Game']);
  assert.equal((await post(alex, '/recordings', { url: OTHER(), ch: 'Other channel', title: 'Long Film', s: t + 29 * H, e: t + 30 * H - 600, max: 1 })).status, 201,
    'without the extension it fits (as before: no check)');
  for (const j of (await get(alex, '/recordings')).list) await post(alex, `/recordings/stop?id=${j.id}`);
});

test('the same channel’s next recording keeps its times, also when the extra time covers all of it', async () => {
  const t = Math.floor(Date.now() / 1000);
  const show = (title, s, e) => post(alex, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title, s, e, max: 1 });
  const c = (await (await show('First Show', t + 40 * H, t + 41 * H)).json()).job;
  const d = (await (await show('Second Show', t + 41 * H, t + 42 * H)).json()).job;
  assert.equal(d.start, (t + 41 * H) * 1000 - PAD_BEFORE, 'back to back: each keeps its padding');
  const r = await (await post(alex, `/recordings/extend?id=${c.id}`, { mins: 30 })).json();
  assert.equal(r.job.end, c.end + 30 * MIN);
  assert.deepEqual(r.moved, [], 'nothing else moves: one shared stream records both');
  const dNow = () => get(alex, '/recordings').then(g => g.list.find(j => j.id === d.id));
  assert.equal((await dNow()).start, d.start);
  const all = await post(alex, `/recordings/extend?id=${c.id}`, { mins: 120 });
  assert.equal(all.status, 200, 'covering all of it is fine at a limit of 1: the same channel');
  assert.deepEqual([(await dNow()).start, (await dNow()).end], [d.start, d.end]);
  assert.equal((await post(alex, `/recordings/extend?id=${c.id}`, { mins: 0 })).status, 200);
  assert.equal((await dNow()).start, d.start, 'nothing to put back');
  for (const j of [c, d]) await post(alex, `/recordings/stop?id=${j.id}`);
});

test('profiles: only the owner or an admin; someone else’s recording in the way has no title; shared → only longer', async () => {
  const t = Math.floor(Date.now() / 1000);
  const k = (await (await post(robin, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title: 'Robin Show', s: t + 50 * H, e: t + 51 * H, max: 1 })).json()).job;
  await post(dee, '/recordings', { url: OTHER(), ch: 'Other channel', title: 'Dee Secret', s: t + 51 * H + 600, e: t + 52 * H, max: 1 });
  const r = await post(robin, `/recordings/extend?id=${k.id}`, { mins: 30 });
  assert.equal(r.status, 409);
  const body = await r.text();
  assert.ok(!body.includes('Dee Secret') && !body.includes('Other channel'), 'nothing of Dee’s but the time');
  const c = JSON.parse(body).conflicts;
  assert.equal(c.length, 1);
  assert.equal(c[0].other, true);
  assert.ok(c[0].start > 0 && c[0].end > c[0].start);
  // Alex (admin) sees what it is
  assert.equal((await (await post(alex, `/recordings/extend?id=${k.id}`, { mins: 30 })).json()).conflicts[0].title, 'Dee Secret');
  assert.equal((await post(dee, `/recordings/extend?id=${k.id}`, { mins: 5 })).status, 404, 'Dee can’t see Robin’s');
  // Dee records Robin's show too: one recording, both own it
  const shared = (await (await post(dee, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title: 'Robin Show', s: t + 50 * H, e: t + 51 * H, max: 1 })).json());
  assert.equal(shared.job.id, k.id);
  assert.equal((await post(dee, `/recordings/extend?id=${k.id}`, { mins: 5 })).status, 200, 'longer for everyone: fine');
  const shorter = await post(robin, `/recordings/extend?id=${k.id}`, { mins: 0 });
  assert.equal(shorter.status, 403, 'Dee records it too');
  assert.match((await shorter.json()).error, /only be made longer/);
  assert.equal((await post(alex, `/recordings/extend?id=${k.id}`, { mins: 0 })).status, 200, 'an admin can');
  // Asking for the same show with more extra time gives it the extra time
  const more = await (await post(robin, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title: 'Robin Show', s: t + 50 * H, e: t + 51 * H, max: 2, extend: 5 })).json();
  assert.equal(more.existed, true);
  assert.equal(more.job.extend, 5);
  for (const j of (await get(alex, '/recordings')).list) await post(alex, `/recordings/stop?id=${j.id}`);
});

test('a running recording: extend it and it records on; no time already past', async () => {
  const t = Date.now() / 1000;
  const r = await (await post(alex, '/recordings', { url: LIVE(), ch: 'Test pattern TS', title: 'Live Event', now: true, e: t + 600, max: 2 })).json();
  assert.equal(r.job.status, 'recording');
  const e = await (await post(alex, `/recordings/extend?id=${r.job.id}`, { mins: 60 })).json();
  assert.equal(e.job.end, r.job.end + 60 * MIN);
  assert.equal(e.job.status, 'recording');
  // Shortening it to before now is refused (Stop does that): as if only 10 s were left of its normal end
  const j = px.getRecorder()._jobs().find(x => x.id === r.job.id);
  j.end = Date.now() + 10000 + 60 * MIN;
  const past = await post(alex, `/recordings/extend?id=${r.job.id}`, { mins: 0 });
  assert.equal(past.status, 400);
  assert.match((await past.json()).error, /already passed/);
  await post(alex, `/recordings/stop?id=${r.job.id}`);
  await waitFor(async () => (await get(alex, '/recordings')).list.find(x => x.id === r.job.id).status === 'done');
});

test('a series rule’s extra time goes on every recording it makes; a bad amount is refused', async () => {
  const guide = { short: `${prov.base}/player_api.php?username=${USER}&password=${PASS}&action=get_short_epg&stream_id=7&limit=30` };
  const bad = await post(alex, '/recordings/series', { url: LIVE(), ch: 'Test pattern TS', title: 'Daily Pattern', guide, extend: 999, max: 2 });
  assert.equal(bad.status, 400);
  const d = await (await post(alex, '/recordings/series', { url: LIVE(), ch: 'Test pattern TS', title: 'Daily Pattern', guide, extend: 20, max: 2 })).json();
  assert.equal(d.series.extend, 20);
  assert.ok(d.list.length >= 2);
  for (const j of d.list) {
    assert.equal(j.extend, 20);
    assert.equal(j.end, j.showEnd + PAD_AFTER + 20 * MIN);
  }
  assert.equal((await get(alex, '/recordings')).series[0].extend, 20);
  await post(alex, `/recordings/series/delete?id=${d.series.id}`);
  for (const j of (await get(alex, '/recordings')).list) if (j.status === 'recording' || j.status === 'scheduled') await post(alex, `/recordings/stop?id=${j.id}`);
});
