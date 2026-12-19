// Same-channel recordings overlap instead of being moved (RELIABILITY.md stages 2 and 4). A recording's times are
// only ever changed by its own owner: back-to-back shows keep their padding, extra time never moves the next
// recording, and taking the extra time away leaves nothing to put back. Both read one provider connection
// (channelhub.js); where that can't happen (HLS, SHARE_STREAMS=off) and no second stream is free, the later one waits
// for the earlier one to end and says it started late.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { tempDataDir, waitFor } = require('./helpers');
const { createRecorder, PAD_BEFORE, PAD_AFTER } = require('../recorder');

const FIX = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));
const URL1 = 'http://provider.test/live/u/p/1.ts', URL2 = 'http://provider.test/live/u/p/2.ts';
const MIN = 60000, H = 3600e3;

const made = [];
test.after(() => { for (const r of made) r.shutdown(); });

// A recorder over temp folders. opts: limit (streams allowed), shares (o.sharesLink), people (profiles on: req.who is
// the person, admins listed), dataDir (to reopen after a "restart"), answer (fake provider: holds a TS stream open)
function setup(opts = {}) {
  const dataDir = opts.dataDir || tempDataDir(), recordDir = opts.recordDir || tempDataDir();
  const plays = new Map(), calls = [];
  const rec = createRecorder({
    dataDir, recordDir, minFree: 0, accountKey: () => 'k', plays, log: () => {}, logErr: () => {},
    inUse: () => [...plays.values()].length,
    limitFor: () => (opts.limit != null ? opts.limit : null),
    sharesLink: () => !!opts.shares,
    peopleOn: () => !!opts.people, personOf: req => req.who || '', isAdmin: req => !!(opts.admins || []).includes(req.who),
    fetchRemote: (url, onRes) => {
      calls.push(url);
      const ctl = { cancel() { if (ctl.remote) ctl.remote.destroy(); } };
      if (opts.answer) setImmediate(() => {
        const remote = ctl.remote = new PassThrough();
        Object.assign(remote, { statusCode: 200, headers: { 'content-type': 'video/mp2t' } });
        onRes(remote, url);
        remote.write(FIX);
      });
      return ctl;
    },
  });
  made.push(rec);
  return { rec, plays, calls, dataDir, recordDir };
}
// POST through the recorder's own HTTP handler (as the router hands it on)
async function call(rec, pathname, query, body, who) {
  const req = new PassThrough();
  Object.assign(req, { method: 'POST', who, headers: {} });
  let code = 0, text = '';
  const res = { writeHead(c) { code = c; }, end(s) { text = s || ''; }, writableEnded: false };
  rec.handle(req, res, pathname, query, {});
  req.end(JSON.stringify(body || {}));
  assert.ok(await waitFor(() => code > 0));
  return { code, body: text ? JSON.parse(text) : null };
}
const at = (base, mins) => (base + mins * MIN) / 1000;   // seconds, as the guide gives them
const show = (rec, title, s, e, url = URL1, pid = '', extra = {}) =>
  rec.add(Object.assign({ url, ch: 'KMGH ABC', title, s, e }, extra), 'test', null, pid);

test('back-to-back shows on one channel keep their padding and overlap', () => {
  const { rec } = setup();
  const t = Date.now() + 2 * H;
  const a = show(rec, 'First', at(t, 0), at(t, 30)).job;
  const b = show(rec, 'Second', at(t, 30), at(t, 60)).job;
  const c = show(rec, 'Before', at(t, -30), at(t, 0)).job;
  assert.equal(a.end, t + 30 * MIN + PAD_AFTER);
  assert.equal(b.start, t + 30 * MIN - PAD_BEFORE, 'the second keeps its minute early');
  assert.equal(c.end, t + PAD_AFTER, 'one added before keeps its minutes late');
  assert.equal(show(rec, 'First', at(t, 0), at(t, 30)).existed, true, 'the same show is still one recording');
});

test('extra time never moves the next recording; reducing or removing it leaves nothing to put back', async () => {
  const { rec } = setup({ limit: 1 });
  const t = Date.now() + 2 * H;
  const a = show(rec, 'Game', at(t, 0), at(t, 60)).job;
  const b = show(rec, 'News', at(t, 60), at(t, 90)).job;
  const c = show(rec, 'Late', at(t, 90), at(t, 120)).job;
  const before = [b, c].map(j => [j.start, j.end]);
  const aEnd = a.end;
  for (const mins of [30, 90, 10, 0, 240, 0]) {
    const r = await call(rec, '/recordings/extend', { id: a.id }, { mins });
    assert.equal(r.code, 200, `extend ${mins}: ${r.body && r.body.error}`);
    assert.equal(r.body.job.end, aEnd + mins * MIN);
    assert.deepEqual(r.body.moved, [], 'nothing else moved');
    assert.deepEqual([b, c].map(j => [j.start, j.end]), before, `after ${mins} min the others are as scheduled`);
  }
  // Covering the whole next show on the same channel is fine: one connection records both
  assert.equal((await call(rec, '/recordings/extend', { id: a.id }, { mins: 120 })).code, 200);
  assert.deepEqual([b, c].map(j => [j.start, j.end]), before);
});

test('the times survive a restart as each recording\'s own', async () => {
  const s = setup();
  const t = Date.now() + 2 * H;
  const a = show(s.rec, 'Game', at(t, 0), at(t, 60)).job;
  const b = show(s.rec, 'News', at(t, 60), at(t, 90)).job;
  await call(s.rec, '/recordings/extend', { id: a.id }, { mins: 45 });
  s.rec.shutdown();
  const again = setup({ dataDir: s.dataDir, recordDir: s.recordDir });
  const [a2, b2] = [a.id, b.id].map(id => again.rec._jobs().find(j => j.id === id));
  assert.equal(a2.end, a.end);
  assert.equal(a2.extend, 45);
  assert.equal(b2.start, t + 60 * MIN - PAD_BEFORE);
  await call(again.rec, '/recordings/extend', { id: a.id }, { mins: 0 });
  assert.equal(a2.end, t + 60 * MIN + PAD_AFTER);
  assert.equal(b2.start, t + 60 * MIN - PAD_BEFORE);
});

test('one channel overlapping itself needs one stream: no conflict at the limit', async () => {
  const { rec } = setup({ limit: 1 });
  const t = Date.now() + 2 * H;
  const a = show(rec, 'Game', at(t, 0), at(t, 60)).job;
  show(rec, 'News', at(t, 60), at(t, 90), URL1, '', { max: 1 });
  assert.equal((await call(rec, '/recordings/extend', { id: a.id }, { mins: 60 })).code, 200);
  // Another channel in the extra time is still a conflict
  show(rec, 'Film', at(t, 100), at(t, 130), URL2, '', { force: true });
  const r = await call(rec, '/recordings/extend', { id: a.id }, { mins: 120 });
  assert.equal(r.code, 409);
});

test('a profile\'s extra time never changes another profile\'s recording', async () => {
  const { rec } = setup({ people: true });
  const t = Date.now() + 2 * H;
  const a = show(rec, 'A Game', at(t, 0), at(t, 60), URL1, 'pa').job;
  const b = show(rec, 'B Private', at(t, 60), at(t, 90), URL1, 'pb').job;
  const b0 = [b.start, b.end];
  for (const mins of [30, 0, 120]) {
    const r = await call(rec, '/recordings/extend', { id: a.id }, { mins }, 'pa');
    assert.equal(r.code, 200);
    assert.deepEqual([b.start, b.end], b0);
  }
});

test('no shared connection and no free stream: the later recording waits for the earlier one, then starts late', async () => {
  const { rec, plays, calls } = setup({ limit: 1, shares: false, answer: true });
  const now = Date.now();
  const a = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Running', now: true, e: (now + H) / 1000 }, 'test', null, '').job;
  assert.ok(await waitFor(() => calls.length === 1));
  // Due now on the same channel, while the only stream is taken by that channel's recording
  const b = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Next', s: (now - 30 * MIN) / 1000, e: (now + 2 * H) / 1000, force: true }, 'test', null, '').job;
  b.start = now - 2 * MIN;   // due two minutes ago
  rec.tick(); rec.tick();
  assert.equal(b.status, 'scheduled', 'waits instead of being missed');
  assert.equal(calls.length, 1, 'no second connection over the limit');
  assert.ok(plays.size === 1);
  rec.stop(a.id, 'done');
  rec.tick();
  assert.equal(b.status, 'recording', 'starts once the earlier one ends');
  assert.ok(await waitFor(() => calls.length === 2));
  assert.ok(await waitFor(() => rec.list().find(j => j.id === b.id).bytes > 0));
  rec.stop(b.id, 'done');
  assert.match(rec.list().find(j => j.id === b.id).note, /started .* late/i);
});

test('waiting the whole time for the same channel: missed, with the reason', () => {
  const { rec } = setup({ limit: 1, shares: false, answer: true });
  const now = Date.now();
  const a = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Running', now: true, e: (now + H) / 1000 }, 'test', null, '').job;
  const b = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Short', s: (now + H) / 1000, e: (now + 2 * H) / 1000, force: true }, 'test', null, '').job;
  b.start = now - 60000;
  rec.tick();
  assert.equal(b.status, 'scheduled');
  b.end = now - 1000;   // its time ran out while waiting
  rec.tick();
  assert.equal(b.status, 'missed');
  assert.match(b.error, /same channel/);
  rec.stop(a.id, 'done');
});

test('a series with back-to-back airings records each one whole', async () => {
  const { rec } = setup();
  const t = Date.now() + 2 * H;
  const first = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Ep', s: at(t, 0), e: at(t, 30), force: true }, 'rule', 'r1', '').job;
  const second = rec.add({ url: URL1, ch: 'KMGH ABC', title: 'Ep', s: at(t, 30), e: at(t, 60), force: true }, 'rule', 'r1', '').job;
  assert.notEqual(first.id, second.id);
  assert.equal(second.start, t + 30 * MIN - PAD_BEFORE);
  assert.equal(first.end, t + 30 * MIN + PAD_AFTER);
});
