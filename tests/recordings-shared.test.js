// Overlapping recordings of one channel share one provider connection (RELIABILITY.md stage 4): two recordings, one
// connection and one counted stream, two files that each play on their own; stopping or deleting one leaves the
// other recording; both carry on, still on one connection, after a restart. The fallbacks (sharing off, HLS) are in
// tests/channelhub-off.test.js and tests/recordings-overlap.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { fakeProvider, loadProxy, tempDataDir, q, waitFor, sleep } = require('./helpers');
const { createRecorder, indexFile } = require('../recorder');
const { createChannelHub } = require('../channelhub');

const FIX = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));

let prov, px;
test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const list = async () => (await (await fetch(px.base + '/recordings')).json()).list;
const jobOf = async id => (await list()).find(j => j.id === id);
const segCount = async id => ((await (await fetch(`${px.base}/recordings/play.m3u8?id=${id}`)).text()).match(/#EXTINF/g) || []).length;

test('two overlapping recordings of one channel: one connection, one stream, two playable files', async () => {
  const live = `${prov.base}/vid/live.ts`;
  const inUse = async () => (await (await fetch(`${px.base}/streams?url=${q(live)}`)).json()).inUse;
  const now = Math.floor(Date.now() / 1000);
  const a = (await (await post('/recordings', { url: live, ch: 'Test pattern TS', title: 'First', now: true, e: now + 600, max: 1 })).json()).job;
  await waitFor(async () => (await jobOf(a.id)).bytes > 0);
  // Due now on the same channel, overlapping the first, at a limit of 1
  const r = await post('/recordings', { url: live, ch: 'Test pattern TS', title: 'Second', s: now, e: now + 1200, max: 1 });
  assert.equal(r.status, 201, 'no conflict: the same channel needs one stream');
  const b = (await r.json()).job;
  assert.notEqual(b.id, a.id, 'its own recording');
  px.getRecorder().tick();
  await waitFor(async () => (await jobOf(b.id)).status === 'recording');
  await waitFor(async () => (await jobOf(b.id)).bytes > 0);
  assert.equal(prov.open.size, 1, 'one connection to the provider');
  assert.equal(await inUse(), 1, 'counted as one stream');
  // Each has its own file and plays on its own
  const [ja, jb] = [await jobOf(a.id), await jobOf(b.id)];
  assert.ok(ja.playable && jb.playable);
  assert.ok(await segCount(a.id) >= 1);
  assert.ok(await segCount(b.id) >= 1, 'the later one starts with the shared start-up copy (whole pieces)');
  // Stopping the first leaves the second recording, on the same connection
  await post(`/recordings/stop?id=${a.id}`);
  await waitFor(async () => (await jobOf(a.id)).status === 'done');
  await sleep(200);
  assert.equal((await jobOf(b.id)).status, 'recording');
  assert.equal(prov.open.size, 1);
  assert.equal(await inUse(), 1);
  // Deleting the first's file doesn't touch the second
  await post(`/recordings/delete?id=${a.id}`);
  assert.equal(await jobOf(a.id), undefined);
  assert.equal((await jobOf(b.id)).status, 'recording');
  assert.ok(await segCount(b.id) >= 1);
  await post(`/recordings/stop?id=${b.id}`);
  await waitFor(() => prov.open.size === 0);
  assert.equal(await inUse(), 0, 'nothing left counted');
  const done = await jobOf(b.id);
  assert.equal(done.status, 'done');
  assert.ok(done.playable);
  await post(`/recordings/delete?id=${b.id}`);
});

// ── A restart while both run (recorder + hub, as server.js wires them) ──
const rigs = [];
test.after(() => { for (const r of rigs) { r.rec.shutdown(); for (const c of r.ctls) c.cancel(); } });
function rig(dataDir, recordDir) {
  const calls = [], ctls = [];
  const fetchRemote = (url, onRes) => {
    calls.push(url);
    const ctl = { cancel() { clearInterval(ctl.t); if (ctl.remote) ctl.remote.destroy(); } };
    ctls.push(ctl);
    setImmediate(() => {
      const remote = ctl.remote = new PassThrough();
      Object.assign(remote, { statusCode: 200, headers: { 'content-type': 'video/mp2t' } });
      onRes(remote, url);
      remote.write(FIX);
      ctl.t = setInterval(() => { if (!remote.destroyed) remote.write(FIX); }, 200);   // a live channel keeps sending
      ctl.t.unref();
    });
    return ctl;
  };
  const hub = createChannelHub({ fetchRemote });
  const plays = new Map();
  const rec = createRecorder({
    dataDir, recordDir, minFree: 0, accountKey: () => 'k', plays, log: () => {}, logErr: () => {}, fetchRemote,
    inUse: () => new Set([...plays.keys()].map(t => hub.connOf(t) || t)).size, limitFor: () => 1,
    openStream: (url, aac, onRes, onErr, tag) => hub.open(url, aac, onRes, onErr, tag), sharesLink: url => hub.live(url),
  });
  const r = { rec, calls, hub, ctls };
  rigs.push(r);
  return r;
}

test('a restart while two overlapping recordings run: both carry on in their own files, on one connection', async () => {
  const dataDir = tempDataDir(), recordDir = tempDataDir();
  const one = rig(dataDir, recordDir);
  const url = 'http://provider.test/live/u/p/7.ts', now = Date.now();
  const a = one.rec.add({ url, ch: 'KMGH ABC', title: 'A', now: true, e: (now + 3600e3) / 1000 }, '', null, '').job;
  await waitFor(() => one.rec.list()[0].bytes > 0);
  const b = one.rec.add({ url, ch: 'KMGH ABC', title: 'B', s: now / 1000, e: (now + 7200e3) / 1000 }, '', null, '').job;
  one.rec.tick();
  await waitFor(() => one.rec.list().every(j => j.status === 'recording' && j.bytes > 0));
  assert.equal(one.calls.length, 1, 'one connection before the restart');
  one.rec.shutdown();
  for (const c of one.ctls) c.cancel();   // the server is gone: so is its connection
  // (the write streams finish opening and flushing after shutdown returns)
  const fileOf = j => path.join(recordDir, j.file);
  await waitFor(() => [a, b].every(j => fs.existsSync(fileOf(j)) && fs.statSync(fileOf(j)).size > 0));
  await sleep(100);
  const sizes = [a, b].map(j => fs.statSync(fileOf(j)).size);

  const two = rig(dataDir, recordDir);
  two.rec.tick();
  await waitFor(() => two.rec.list().every(j => j.status === 'recording'));
  await waitFor(() => [a, b].every((j, i) => fs.statSync(path.join(recordDir, j.file)).size > sizes[i]));
  assert.equal(two.calls.length, 1, 'one connection after the restart');
  for (const j of two.rec.list()) two.rec.stop(j.id, 'done');
  two.rec.shutdown();
  // Each file is whole packets and indexes into playable pieces
  for (const j of [a, b]) {
    const file = path.join(recordDir, j.file);
    assert.equal(fs.statSync(file).size % 188, 0);
    const segs = await new Promise((res, rej) => indexFile(file, (e, s) => e ? rej(e) : res(s)));
    assert.ok(segs.length >= 2, `${j.title}: ${segs.length} pieces`);
  }
});
