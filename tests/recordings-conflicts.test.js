// Recording conflicts (recorder.js + recplan.js overloads): scheduling a recording that, with the others, needs more
// streams than the account has is refused with what's in the way and a shorter time that fits, unless forced; the list
// carries the clashes (someone else's only by its time) and a warning when people watching would leave one of yours
// without a stream (nobody is cut off); priorities: a normal recording gives way to a high-priority one, running ones
// are never stopped; series recordings and a changed limit show at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, follow } = require('./helpers');
const { overloads, needAt } = require('../recplan');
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
const port = () => new URL(prov.base).port;
const CH = n => `http://127.0.0.1:${port()}/live/${USER}/${PASS}/${n}.ts`;   // channels of one account
const H = 3600;
const clearAll = async c => { for (const j of (await get(c, '/recordings')).list) await post(c, `/recordings/delete?id=${j.id}`); };

let alex, robin, sam;
const ids = {};
test('setup: Alex (admin), Robin and Sam', async () => {
  alex = await signIn();
  alex = follow(await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: alex }, body: 'pin=' + ADMIN_PIN }), alex);
  ids.alex = (await (await post(alex, '/people/save', { name: 'Alex', pin: '432100' })).json()).person.id;
  ids.robin = (await (await post(alex, '/people/save', { name: 'Robin' })).json()).person.id;
  ids.sam = (await (await post(alex, '/people/save', { name: 'Sam' })).json()).person.id;
  robin = await signIn(); robin = follow(await post(robin, `/people/pick?id=${ids.robin}`, {}), robin);
  sam = await signIn(); sam = follow(await post(sam, `/people/pick?id=${ids.sam}`, {}), sam);
});

test('overloads and needAt: stretches over the limit, merged; the same channel once', () => {
  const j = (id, url, start, end, status = 'scheduled') => ({ id, url, key: 'k', start, end, status });
  const jobs = [j('a', 'u1', 0, 100), j('b', 'u2', 50, 150), j('c', 'u3', 90, 120), j('d', 'u1', 100, 200), j('e', 'u4', 300, 400), j('f', 'u5', 0, 999, 'done')];
  assert.deepEqual(overloads(jobs, 'k', 1), [{ start: 50, end: 150, need: 3, ids: ['a', 'b', 'c', 'd'] }]);
  assert.deepEqual(overloads(jobs, 'k', 2), [{ start: 90, end: 120, need: 3, ids: ['a', 'b', 'c', 'd'] }]);
  assert.deepEqual(overloads(jobs, 'k', 3), []);
  assert.deepEqual(overloads(jobs, 'k', 0), [], 'no limit');
  assert.deepEqual(overloads(jobs, 'k', 1, 130), [{ start: 130, end: 150, need: 2, ids: ['b', 'd'] }], 'from a time on');
  assert.equal(needAt(jobs, 'k', 95), 3);
  assert.equal(needAt(jobs, 'k', 310), 1);
  assert.equal(needAt(jobs, 'other', 95), 0);
});

test('scheduling into a clash: refused with what is in the way and a shorter time that fits; anyway when you say so', async () => {
  const t = Math.floor(Date.now() / 1000);
  const a = (await (await post(alex, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Evening News', s: t + 10 * H, e: t + 11 * H, max: 1 })).json()).job;
  // Starts as the news ends: only the padding clashes (10:59–11:02)
  const show = { url: CH(2), ch: 'KUSA NBC', title: 'Quiz Night', s: t + 11 * H, e: t + 12 * H, max: 1 };
  const r = await post(alex, '/recordings', show);
  assert.equal(r.status, 409);
  const d = await r.json();
  assert.match(d.error, /needs more streams than the account has/);
  assert.deepEqual(d.conflicts.map(c => [c.title, c.ch, c.start, c.end]), [['Evening News', 'KMGH ABC', a.start, a.end]]);
  assert.deepEqual(d.adjust, { start: a.end, end: show.e * 1000 + PAD_AFTER }, 'from when the news recording ends');
  assert.ok(!JSON.stringify(d).includes(USER), 'no links');
  // Take the shorter time
  const short = await post(alex, '/recordings', { ...show, trim: d.adjust });
  assert.equal(short.status, 201);
  assert.equal((await short.json()).job.start, a.end);
  await clearAll(alex);

  // A clash at the end: until the next one starts
  const b = (await (await post(alex, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Late Show', s: t + 20 * H, e: t + 21 * H, max: 1 })).json()).job;
  const early = { url: CH(2), ch: 'KUSA NBC', title: 'Movie', s: t + 18 * H, e: t + 20 * H + 600, max: 1 };
  const r2 = await (await post(alex, '/recordings', early)).json();
  assert.deepEqual(r2.adjust, { start: early.s * 1000 - PAD_BEFORE, end: b.start }, 'until the late show starts');
  // In the middle: no shorter time fits
  const r3 = await (await post(alex, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Short', s: t + 20 * H + 600, e: t + 20 * H + 1200, max: 1 })).json();
  assert.equal(r3.adjust, null);
  // Bad trims
  for (const trim of [{ start: 0, end: 1 }, { start: b.start, end: b.start + 1000 }, { start: 'x', end: 'y' }]) {
    assert.equal((await post(alex, '/recordings', { ...early, trim })).status, 400, JSON.stringify(trim));
  }
  // Anyway: it's scheduled, and the list says what clashes
  assert.equal((await post(alex, '/recordings', { ...early, force: true })).status, 201);
  const g = await get(alex, '/recordings');
  assert.equal(g.conflicts.length, 1);
  assert.equal(g.conflicts[0].need, 2);
  assert.equal(g.conflicts[0].max, 1);
  assert.deepEqual(g.conflicts[0].jobs.map(j => j.title).sort(), ['Late Show', 'Movie']);
  assert.equal(g.conflicts[0].start, b.start);
  // The same channel back to back is one stream: no clash (they overlap by their padding and share one connection)
  assert.equal((await post(alex, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'After Late Show', s: t + 21 * H, e: t + 22 * H, max: 1 })).status, 201);
  // Raising the limit clears it at once
  await fetch(`${px.base}/streams/limit?url=${q(CH(1))}&max=2`, { method: 'POST', headers: { Cookie: alex } });
  assert.deepEqual((await get(alex, '/recordings')).conflicts, []);
  await fetch(`${px.base}/streams/limit?url=${q(CH(1))}&max=1`, { method: 'POST', headers: { Cookie: alex } });
  assert.equal((await get(alex, '/recordings')).conflicts.length, 1);
  await clearAll(alex);
});

test('someone else’s recording in a clash: only its time; their clashes aren’t in your list', async () => {
  const t = Math.floor(Date.now() / 1000);
  await post(sam, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Sam Private', s: t + 30 * H, e: t + 31 * H, max: 1 });
  const r = await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Robin Show', s: t + 30 * H, e: t + 31 * H, max: 1 });
  assert.equal(r.status, 409);
  const body = await r.text();
  assert.ok(!body.includes('Sam Private') && !body.includes('KMGH'), 'nothing of Sam’s but the time');
  assert.equal(JSON.parse(body).conflicts[0].other, true);
  await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Robin Show', s: t + 30 * H, e: t + 31 * H, max: 1, force: true });
  const k = await get(robin, '/recordings');
  assert.equal(k.conflicts.length, 1);
  assert.deepEqual(k.conflicts[0].jobs.map(j => j.title || (j.other && 'other')).sort(), ['Robin Show', 'other']);
  assert.ok(!JSON.stringify(k).includes('Sam Private'));
  // Sam sees it too (hers is in it), Robin's only by its time
  const d = await get(sam, '/recordings');
  assert.deepEqual(d.conflicts[0].jobs.map(j => j.title || (j.other && 'other')).sort(), ['Sam Private', 'other']);
  // Alex sees both
  assert.deepEqual((await get(alex, '/recordings')).conflicts[0].jobs.map(j => j.title).sort(), ['Robin Show', 'Sam Private']);
  await clearAll(alex);
  // A clash between two people neither of whom is you: not in your list
  await post(robin, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'A', s: t + 40 * H, e: t + 41 * H, max: 1 });
  await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'B', s: t + 40 * H, e: t + 41 * H, max: 1, force: true });
  assert.deepEqual((await get(sam, '/recordings')).conflicts, []);
  await clearAll(alex);
});

test('priority: a normal recording gives way to a high-priority one it would leave without a stream; nothing running stops', async () => {
  const t = Math.floor(Date.now() / 1000);
  // Robin's normal recording due now; Alex's high-priority one on another channel in 10 minutes, 1 stream
  const hi = (await (await post(alex, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Big Final', s: t + 600, e: t + 4200, max: 1, priority: 'high' })).json()).job;
  assert.equal(hi.priority, 'high');
  const lo = (await (await post(robin, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Rerun', s: t + 60, e: t + 1800, max: 1, force: true })).json()).job;
  assert.equal(lo.priority, 'normal');
  px.getRecorder()._jobs().find(j => j.id === lo.id).start = Date.now() - 1000;   // due now
  px.getRecorder().tick();
  const l = (await get(robin, '/recordings')).list.find(j => j.id === lo.id);
  assert.equal(l.status, 'missed');
  // Robin doesn't have Alex's recording, so hers doesn't name it (RELIABILITY.md stage 3)
  assert.match(l.error, /^Skipped so another recording, marked high priority, has a stream$/);
  await clearAll(alex);

  // Without the high priority, the earlier one starts, and is not stopped when the other is due
  const hi2 = (await (await post(alex, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Big Final', s: t + 600, e: t + 4200, max: 1 })).json()).job;
  const lo2 = (await (await post(robin, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Rerun', s: t + 60, e: t + 1800, max: 1, force: true })).json()).job;
  px.getRecorder()._jobs().find(j => j.id === lo2.id).start = Date.now() - 1000;
  px.getRecorder().tick();
  assert.equal((await get(robin, '/recordings')).list.find(j => j.id === lo2.id).status, 'recording');
  // Marking the other high now doesn't stop it
  const p = await post(alex, `/recordings/priority?id=${hi2.id}&on=1`);
  assert.equal(p.status, 200);
  assert.equal((await p.json()).job.priority, 'high');
  px.getRecorder().tick();
  assert.equal((await get(robin, '/recordings')).list.find(j => j.id === lo2.id).status, 'recording', 'running: never stopped');
  // Only yours (or an admin)
  assert.equal((await post(sam, `/recordings/priority?id=${hi2.id}&on=0`)).status, 404);
  assert.equal((await post(robin, `/recordings/priority?id=${lo2.id}&on=1`)).status, 200);
  assert.equal((await fetch(`${px.base}/recordings/priority?id=${lo2.id}&on=1`, { headers: { Cookie: robin } })).status, 405);
  await clearAll(alex);
});

test('when both are due at once, the high-priority one starts first', async () => {
  const t = Math.floor(Date.now() / 1000);
  const a = (await (await post(robin, '/recordings', { url: CH(1), ch: 'KMGH ABC', title: 'Normal', s: t + 600, e: t + 1800, max: 1 })).json()).job;
  const b = (await (await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Important', s: t + 600, e: t + 1800, max: 1, priority: 'high', force: true })).json()).job;
  for (const j of px.getRecorder()._jobs()) if (j.id === a.id || j.id === b.id) j.start = Date.now() - 1000;
  px.getRecorder().tick();
  const L = (await get(robin, '/recordings')).list;
  assert.equal(L.find(j => j.id === b.id).status, 'recording');
  assert.equal(L.find(j => j.id === a.id).status, 'missed');
  await clearAll(alex);
});

test('people watching would leave one of yours without a stream: a warning, and nobody is cut off', async () => {
  const t = Math.floor(Date.now() / 1000);
  const r = (await (await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Soon', s: t + 900, e: t + 3600, max: 1 })).json()).job;
  const later = (await (await post(robin, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Tomorrow', s: t + 86400, e: t + 90000, max: 1 })).json()).job;
  assert.deepEqual((await get(robin, '/recordings')).warnings, [], 'nobody watching');
  const ac = new AbortController();
  const viewer = await fetch(`${px.base}/stream?url=${q(CH(1))}&max=1&sid=viewerBBBBBB`, { signal: ac.signal, headers: { Cookie: alex } });
  assert.equal(viewer.status, 200);
  const w = (await get(robin, '/recordings')).warnings;
  assert.deepEqual(w.map(x => [x.id, x.viewers, x.max]), [[r.id, 1, 1]], 'only the one due within 30 minutes');
  assert.ok(!w.some(x => x.id === later.id));
  assert.deepEqual((await get(sam, '/recordings')).warnings, [], 'not Sam’s');
  ac.abort();
  await clearAll(alex);
});

test('series recordings count too', async () => {
  const guide = { short: `${prov.base}/player_api.php?username=${USER}&password=${PASS}&action=get_short_epg&stream_id=7&limit=30` };
  const d = await (await post(alex, '/recordings/series', { url: CH(1), ch: 'KMGH ABC', title: 'Daily Pattern', guide, max: 1, priority: 'high' })).json();
  assert.equal(d.series.priority, 'high');
  assert.ok(d.list.every(j => j.priority === 'high'));
  const later = d.list.filter(j => j.status === 'scheduled').sort((a, b) => a.start - b.start)[0];
  assert.ok(later, 'one still to come');
  const r = await post(alex, '/recordings', { url: CH(2), ch: 'KUSA NBC', title: 'Clashes', s: Math.floor(later.showStart / 1000), e: Math.floor(later.showEnd / 1000), max: 1 });
  assert.equal(r.status, 409);
  assert.ok((await r.json()).conflicts.some(c => c.id === later.id));
  await post(alex, `/recordings/series/delete?id=${d.series.id}`);
  for (const j of (await get(alex, '/recordings')).list) if (j.status === 'recording') await post(alex, `/recordings/stop?id=${j.id}`);
  await clearAll(alex);
});
