// Profile privacy and ownership in recordings (RELIABILITY.md stage 3). Another profile's recording is shown only by
// its time in every message; one profile can't shorten, displace or unprotect another's recording (an admin can).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { tempDataDir, waitFor } = require('./helpers');
const { createRecorder } = require('../recorder');

const URL1 = 'http://provider.test/live/u/p/1.ts', URL2 = 'http://provider.test/live/u/p/2.ts';
const MIN = 60000, H = 3600e3;
const made = [];
test.after(() => { for (const r of made) r.shutdown(); });

function setup(limit) {
  const plays = new Map();
  const rec = createRecorder({
    dataDir: tempDataDir(), recordDir: tempDataDir(), minFree: 0, accountKey: () => 'k', plays, log: () => {}, logErr: () => {},
    inUse: () => plays.size, limitFor: () => limit != null ? limit : null, sharesLink: () => false,
    peopleOn: () => true, personOf: req => req.who || '', isAdmin: req => req.who === 'admin', personName: p => 'Name-' + p,
    fetchRemote: () => ({ cancel() {} }),
  });
  made.push(rec);
  return { rec, plays };
}
async function call(rec, pathname, query, body, who, method = 'POST') {
  const req = new PassThrough();
  Object.assign(req, { method, who, headers: {} });
  let code = 0, text = '';
  const res = { writeHead(c) { code = c; }, end(s) { text = s || ''; }, writableEnded: false };
  rec.handle(req, res, pathname, query, {});
  req.end(method === 'POST' ? JSON.stringify(body || {}) : undefined);
  assert.ok(await waitFor(() => code > 0));
  return { code, body: text ? JSON.parse(text) : null };
}
const at = (base, mins) => (base + mins * MIN) / 1000;
const add = (rec, pid, title, s, e, url = URL1, extra = {}) => rec.add(Object.assign({ url, ch: 'KMGH ABC', title, s, e }, extra), pid, null, pid);
const everyText = obj => JSON.stringify(obj);

test('a recording skipped for a high-priority one names it only to someone who may see it', () => {
  const { rec } = setup(1);
  const t = Date.now();
  const hi = add(rec, 'pb', 'B Secret Film', at(t, 5), at(t, 90), URL2, { priority: 'high', force: true }).job;
  const lo = add(rec, 'pa', 'A Show', at(t, 0), at(t, 60), URL1, { force: true }).job;
  lo.start = Date.now() - 1000;   // due now; the high one is due in 5 minutes and needs the only stream
  rec.tick();
  assert.equal(lo.status, 'missed');
  assert.doesNotMatch(lo.error, /B Secret Film/);
  assert.match(lo.error, /high priority/);
  // The same owner sees the title
  const { rec: rec2 } = setup(1);
  const hi2 = add(rec2, 'pa', 'A Film', at(t, 5), at(t, 90), URL2, { priority: 'high', force: true }).job;
  const lo2 = add(rec2, 'pa', 'A Show', at(t, 0), at(t, 60), URL1, { force: true }).job;
  lo2.start = Date.now() - 1000;
  rec2.tick();
  assert.match(lo2.error, /A Film/);
  assert.ok(hi && hi2);
});

test('a show inside someone else\'s longer recording of that channel becomes your own recording', async () => {
  const { rec } = setup();
  const t = Date.now() + 2 * H;
  const long = add(rec, 'pb', 'B Marathon', at(t, 0), at(t, 240)).job;
  const r = add(rec, 'pa', 'A Show', at(t, 60), at(t, 90));
  assert.notEqual(r.job.id, long.id, 'not joined to the other profile\'s recording');
  assert.deepEqual(long.owners, ['pb']);
  const list = await call(rec, '/recordings', {}, null, 'pa', 'GET');
  assert.doesNotMatch(everyText(list.body.list), /B Marathon/);
  // Your own covering recording is still joined (no second copy of the same time)
  const mine = add(rec, 'pb', 'B Part', at(t, 60), at(t, 90));
  assert.equal(mine.job.id, long.id);
  // The same show is shared, as before (owner decision)
  const same = add(rec, 'pa', 'B Marathon', at(t, 0), at(t, 240));
  assert.equal(same.job.id, long.id);
});

test('extension refusals and answers never carry another profile\'s title', async () => {
  const { rec } = setup(1);
  const t = Date.now() + 2 * H;
  const a = add(rec, 'pa', 'A Game', at(t, 0), at(t, 60)).job;
  add(rec, 'pb', 'B Private', at(t, 60), at(t, 90));                       // same channel, right after
  add(rec, 'pb', 'B Other Secret', at(t, 100), at(t, 130), URL2, { force: true });   // another channel
  for (const mins of [30, 240, 0]) {
    const r = await call(rec, '/recordings/extend', { id: a.id }, { mins }, 'pa');
    assert.doesNotMatch(everyText(r.body), /B Private|B Other Secret/, `extend ${mins}: ${everyText(r.body)}`);
  }
  const plan = await call(rec, '/recordings', {}, null, 'pa', 'GET');
  assert.doesNotMatch(everyText(plan.body), /B Private|B Other Secret/);
});

test('a co-owner can raise Priority and turn Keep on, not take them away; an admin can', async () => {
  const { rec } = setup();
  const t = Date.now() + 2 * H;
  const j = add(rec, 'pa', 'Shared', at(t, 0), at(t, 60)).job;
  add(rec, 'pb', 'Shared', at(t, 0), at(t, 60));
  assert.deepEqual(j.owners, ['pa', 'pb']);
  assert.equal((await call(rec, '/recordings/priority', { id: j.id, on: '1' }, null, 'pb')).code, 200);
  assert.equal((await call(rec, '/recordings/priority', { id: j.id, on: '0' }, null, 'pb')).code, 403);
  assert.equal(j.priority, 'high');
  assert.equal((await call(rec, '/recordings/keep', { id: j.id, on: '1' }, null, 'pa')).code, 200);
  assert.equal((await call(rec, '/recordings/keep', { id: j.id, on: '0' }, null, 'pa')).code, 403);
  assert.equal(j.kept, true);
  assert.equal((await call(rec, '/recordings/keep', { id: j.id, on: '0' }, null, 'admin')).code, 200);
  assert.equal((await call(rec, '/recordings/priority', { id: j.id, on: '0' }, null, 'admin')).code, 200);
  // Alone on it: as before
  const own = add(rec, 'pa', 'Mine', at(t, 120), at(t, 150), URL2).job;
  assert.equal((await call(rec, '/recordings/keep', { id: own.id, on: '1' }, null, 'pa')).code, 200);
  assert.equal((await call(rec, '/recordings/keep', { id: own.id, on: '0' }, null, 'pa')).code, 200);
});

test('someone else\'s recording is out of reach: 404, not 403 with details', async () => {
  const { rec } = setup();
  const t = Date.now() + 2 * H;
  const b = add(rec, 'pb', 'B Private', at(t, 0), at(t, 60)).job;
  for (const p of ['/recordings/extend', '/recordings/priority', '/recordings/keep', '/recordings/stop', '/recordings/delete']) {
    const r = await call(rec, p, { id: b.id, on: '1' }, { mins: 10 }, 'pa');
    assert.equal(r.code, 404, p);
    assert.doesNotMatch(everyText(r.body), /B Private/);
  }
  assert.equal(b.status, 'scheduled');
});

// Security review 2026-12-18, F3: another profile's series "keep N" deleted a recording it had left, even one marked Keep
test('a series rule only keeps, counts and deletes recordings its own profile still has', async () => {
  const recordDir = tempDataDir();
  const rec = createRecorder({
    dataDir: tempDataDir(), recordDir, minFree: 0, accountKey: () => 'k', plays: new Map(), log: () => {}, logErr: () => {},
    inUse: () => 0, limitFor: () => null, sharesLink: () => false,
    peopleOn: () => true, personOf: req => req.who || '', isAdmin: () => false, fetchRemote: () => ({ cancel() {} }),
  });
  made.push(rec);
  const series = rec._series(), t = Date.now();
  series.push({ id: 'bbbbbbbbbb', url: URL1, key: 'k', ch: 'KMGH ABC', title: 'Show', match: 'show', guide: { short: 'http://provider.test/x' }, keep: 1, person: 'pb', seen: [] });
  const episode = (id, owners, start, status) => {
    const file = id + '.ts';
    fs.writeFileSync(path.join(recordDir, file), Buffer.alloc(188 * 10));
    const j = { id, url: URL1, key: 'k', ch: 'KMGH ABC', title: 'Show', start, end: start + 1000, showStart: start, status, owners, series: 'bbbbbbbbbb', file, bytes: 1880 };
    rec._jobs().push(j);
    return j;
  };
  // An episode B's rule recorded and A recorded too; B takes it off their list, A marks it Keep
  episode('a1a1a1a1a1', ['pb', 'pa'], t - 9 * H, 'done');
  assert.equal((await call(rec, '/recordings/delete', { id: 'a1a1a1a1a1' }, {}, 'pb')).code, 200);
  const left = rec._jobs().find(j => j.id === 'a1a1a1a1a1');
  assert.deepEqual(left.owners, ['pa']);
  assert.equal(left.series, null, 'B’s rule lets go of the recording B left');
  assert.equal((await call(rec, '/recordings/keep', { id: 'a1a1a1a1a1', on: '1' }, {}, 'pa')).code, 200);
  // A recording of A's own that B's rule joined, which B then leaves: not B's to delete either
  episode('a2a2a2a2a2', ['pa', 'pb'], t - 8 * H, 'done');
  assert.equal((await call(rec, '/recordings/delete', { id: 'a2a2a2a2a2' }, {}, 'pb')).code, 200);
  // Two more episodes of B's rule finish: keep 1 deletes B's older one, never A's
  episode('b2b2b2b2b2', ['pb'], t - 5 * H, 'done');
  episode('b3b3b3b3b3', ['pb'], t - 1 * H, 'recording');
  rec.stop('b3b3b3b3b3', 'done');
  assert.ok(await waitFor(() => !rec._jobs().some(j => j.id === 'b2b2b2b2b2')), 'B’s own older episode goes (keep 1)');
  for (const id of ['a1a1a1a1a1', 'a2a2a2a2a2']) {
    assert.ok(rec._jobs().some(j => j.id === id), id + ' is still A’s');
    assert.ok(fs.existsSync(path.join(recordDir, id + '.ts')), id + '’s file is still there');
  }
});

test('asking to record an airing someone else records shares it without saying so or naming them', async () => {
  const { rec } = setup(2);
  const t = Date.now() + 2 * H;
  const show = { url: URL1, ch: 'KMGH ABC', title: 'Late Film', s: at(t, 0), e: at(t, 60) };
  const a = await call(rec, '/recordings', {}, show, 'pa');
  assert.equal(a.code, 201);
  const b = await call(rec, '/recordings', {}, show, 'pb');
  assert.equal(b.code, 201, 'the same answer as a new recording');
  assert.equal(b.body.existed, false);
  assert.equal(b.body.job.id, a.body.job.id, 'still one recording, one stream');
  assert.deepEqual(b.body.job.owners, ['pb']);
  assert.deepEqual(b.body.job.ownerNames, []);
  assert.equal(b.body.job.by, '');
  const listB = await call(rec, '/recordings', {}, null, 'pb', 'GET');
  assert.doesNotMatch(everyText(listB.body.list), /Name-pa|"pa"/);
  // asking again: yours already, and it says so
  const again = await call(rec, '/recordings', {}, show, 'pb');
  assert.equal(again.code, 200);
  assert.equal(again.body.existed, true);
  // an admin sees both
  const all = await call(rec, '/recordings', {}, null, 'admin', 'GET');
  assert.deepEqual(all.body.list.find(j => j.id === a.body.job.id).ownerNames.sort(), ['Name-pa', 'Name-pb']);
});

test('a series rule counts only recordings its person still has', async () => {
  const { rec } = setup(2);
  const t = Date.now() + 2 * H;
  rec._series().push({ id: 'srB', person: 'pb', url: URL1, ch: 'KMGH ABC', title: 'Daily Show', keep: 0, guide: { short: 'http://provider.test/epg' }, created: Date.now() });
  // a recording tagged with B's rule that only A has now (B left it before tags were cleaned up)
  const done = add(rec, 'pa', 'Daily Show', at(t, 0), at(t, 30)).job;
  done.series = 'srB'; done.status = 'done';
  const next = add(rec, 'pa', 'Daily Show', at(t, 1440), at(t, 1470), URL1).job;
  next.series = 'srB';
  const b = await call(rec, '/recordings', {}, null, 'pb', 'GET');
  const rule = b.body.series.find(r => r.id === 'srB');
  assert.equal(rule.recorded, 0);
  assert.equal(rule.next, null);
  // B's own one counts
  const mine = add(rec, 'pb', 'Daily Show', at(t, 2880), at(t, 2910)).job;
  mine.series = 'srB';
  const b2 = await call(rec, '/recordings', {}, null, 'pb', 'GET');
  assert.equal(b2.body.series.find(r => r.id === 'srB').next, mine.showStart);
});
