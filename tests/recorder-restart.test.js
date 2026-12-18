// Recordings across a server restart (recorder.js): a recording still due carries on with one provider
// connection however long its file takes to read, and one whose end passed while the server was off keeps
// what's on disk (size, length, index) instead of showing as an empty "done". Also: a recording whose
// provider stops sending reconnects and says a part is missing; an unreadable recordings.json is kept aside;
// a file that can't be deleted is logged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDataDir, waitFor } = require('./helpers');
const { PassThrough } = require('stream');
const { createRecorder, indexFile, mediaList } = require('../recorder');

const FIX = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));
const WHOLE = FIX.length - FIX.length % 188;

// Every recorder made here is shut down at the end, even after a failed test (its timers would keep node running)
const made = [];
test.after(() => { for (const r of made) r.shutdown(); });

// A recorder over a recordings.json written as if the server stopped mid-recording.
// The provider never answers: each call is one connection attempt.
function setup(jobs, { slowIndex, answer, stallMs, listText } = {}) {
  const dataDir = tempDataDir(), recordDir = tempDataDir();
  fs.writeFileSync(path.join(dataDir, 'recordings.json'), listText != null ? listText : JSON.stringify({ jobs, series: [] }));
  for (const j of jobs) if (j._data) { fs.writeFileSync(path.join(recordDir, j.file), j._data); delete j._data; }
  const calls = [], reads = [], logs = [], errs = [];
  const rec = createRecorder({
    dataDir, recordDir, minFree: 0, accountKey: () => 'k', plays: new Map(), inUse: () => 0, stallMs,
    log: (...x) => logs.push(x.join(' ')), logErr: (...x) => errs.push(x.join(' ')),
    // answer(url) → { type, body, hold, status, cut }: a fake provider response (hold: stays open after the body;
    // cut: part of the body, then the connection breaks)
    fetchRemote: (url, onResponse) => {
      calls.push(url);
      const ctl = { cancelled: false, cancel() { ctl.cancelled = true; if (ctl.remote) ctl.remote.destroy(); } };
      const r = answer && answer(url);
      if (r) setImmediate(() => {
        if (ctl.cancelled) return;
        const remote = ctl.remote = new PassThrough();
        Object.assign(remote, { statusCode: r.status || 200, headers: { 'content-type': r.type || 'video/mp2t' } });
        onResponse(remote, url);
        if (r.cut) { remote.write(r.body.subarray(0, 50000)); setTimeout(() => remote.destroy(new Error('aborted')), 20); }
        else if (r.hold) remote.write(r.body); else remote.end(r.body);
      });
      return ctl;
    },
    // the file read waits until the test lets it finish (a big recording takes many seconds)
    indexFile: slowIndex ? (file, cb) => reads.push(() => indexFile(file, cb)) : indexFile,
  });
  made.push(rec);
  return { rec, calls, reads, logs, errs, dataDir, recordDir };
}
const job = (id, over) => Object.assign({ id, url: 'http://provider.test/live/u/p/1.ts', ch: 'KMGH ABC', title: 'News ' + id,
  status: 'recording', file: id + '.ts', key: 'k', start: Date.now() - 3600e3, startedAt: Date.now() - 3600e3, created: Date.now() - 7200e3 }, over);

test('resume after a restart: ticks while the file is read start no second connection', async () => {
  const { rec, calls, reads } = setup([
    job('a', { end: Date.now() + 3600e3, _data: FIX }),
    job('b', { end: Date.now() + 3600e3, _data: FIX }),   // deleted while its file is read
    job('c', { end: Date.now() + 3600e3, _data: FIX }),   // stopped while its file is read
  ], { slowIndex: true });
  rec.tick(); rec.tick(); rec.tick();
  assert.equal(reads.length, 3, 'each file is read once');
  assert.equal(calls.length, 0, 'no connection before the file is read');
  rec.remove('b');
  rec.stop('c', 'done', 'Stopped');
  for (const go of reads.splice(0)) go();
  assert.ok(await waitFor(() => calls.length >= 1));
  rec.tick(); rec.tick();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(calls.length, 1, 'one connection, for the one still recording');
  assert.equal(reads.length, 0, 'not read again once running');
  const a = rec.list().find(j => j.id === 'a');
  assert.equal(a.status, 'recording');
  assert.equal(a.bytes, WHOLE, 'carries on after what was saved');
  assert.equal(rec.list().some(j => j.id === 'b'), false);
  rec.shutdown();
});

test('end passed while the server was off: the saved part is kept, measured and playable', async () => {
  const { rec, calls, recordDir } = setup([
    job('d', { end: Date.now() - 60e3, _data: FIX }),
    job('e', { end: Date.now() - 60e3 }),                           // its file never got written
    job('f', { end: Date.now() - 60e3, _data: Buffer.alloc(0) }),   // empty file
  ]);
  rec.tick();
  assert.ok(await waitFor(() => rec.list().every(j => j.status !== 'recording')));
  const [d, e, f] = ['d', 'e', 'f'].map(id => rec.list().find(j => j.id === id));
  assert.equal(d.status, 'done');
  assert.equal(d.note, 'Cut short: the server restarted');
  assert.equal(d.bytes, WHOLE);
  assert.ok(d.dur >= 15 && d.dur <= 17, `about 16 s: ${d.dur}`);
  assert.equal(d.playable, true);
  assert.equal(rec.usedBytes(), WHOLE, 'counted in the storage used');
  assert.ok(await waitFor(() => fs.existsSync(path.join(recordDir, 'd.ts.idx.json'))));
  assert.equal(e.status, 'failed');
  assert.match(e.error, /nothing was saved/);
  assert.equal(f.status, 'failed');
  assert.equal(fs.existsSync(path.join(recordDir, 'f.ts')), false, 'the empty file is removed');
  assert.equal(calls.length, 0, 'nothing reconnects');
  rec.shutdown();
});

test('end passes while the file is read: finished from disk, no connection', async () => {
  const { rec, calls, reads } = setup([job('g', { end: Date.now() + 300, _data: FIX })], { slowIndex: true });
  rec.tick();
  assert.equal(reads.length, 1);
  await new Promise(r => setTimeout(r, 400));
  rec.tick();
  assert.equal(reads.length, 1, 'not read twice');
  reads.shift()();
  assert.ok(await waitFor(() => rec.list()[0].status === 'done'));
  assert.equal(rec.list()[0].bytes, WHOLE);
  assert.equal(calls.length, 0);
  rec.shutdown();
});

test('a TS channel that goes quiet reconnects, and the recording says a part is missing', async () => {
  const { rec, calls, logs } = setup([job('h', { end: Date.now() + 3600e3, file: '' })],
    { stallMs: 300, answer: () => ({ body: FIX, hold: true }) });
  rec.tick();
  assert.ok(await waitFor(() => rec.list()[0].bytes === WHOLE));
  await new Promise(r => setTimeout(r, 400));
  rec.tick();
  assert.ok(logs.some(l => /no new video/.test(l)), 'the watchdog noticed');
  assert.match(rec.list()[0].error, /No new video from the provider/);
  assert.ok(await waitFor(() => calls.length === 2, 6000));
  assert.ok(await waitFor(() => rec.list()[0].bytes === 2 * WHOLE));
  rec.stop('h', 'done');
  const h = rec.list()[0];
  assert.equal(h.status, 'done');
  assert.equal(h.note, 'The provider dropped it once: a short part is missing');
  rec.shutdown();
});

test('an HLS channel whose playlist stops moving reconnects', async () => {
  const pl = '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:5\n#EXTINF:1,\nseg5.ts\n';
  const { rec, calls, logs } = setup([job('i', { end: Date.now() + 3600e3, file: '', url: 'http://provider.test/live/u/p/2.m3u8' })],
    { stallMs: 1500, answer: u => /\.m3u8$/.test(u) ? { type: 'application/vnd.apple.mpegurl', body: pl } : { body: FIX } });
  rec.tick();
  assert.ok(await waitFor(() => rec.list()[0].bytes === WHOLE));
  const firstPolls = calls.filter(u => /\.m3u8$/.test(u)).length;
  assert.ok(firstPolls >= 2, 'it reads the playlist again');
  assert.equal(calls.filter(u => /seg5/.test(u)).length, 1, 'the same piece is not taken twice');
  await new Promise(r => setTimeout(r, 1700));
  rec.tick();
  assert.ok(logs.some(l => /no new video/.test(l)), 'no new piece for the stall time: reconnect');
  rec.stop('i', 'done', 'Stopped');
  rec.shutdown();
});

test('an unreadable recordings.json is kept aside, not overwritten', () => {
  const { rec, errs, dataDir } = setup([], { listText: '{"jobs": [ {"id": "x", "tit' });
  assert.equal(rec.list().length, 0);
  assert.equal(fs.existsSync(path.join(dataDir, 'recordings.json')), false);
  const bad = fs.readdirSync(dataDir).filter(f => f.startsWith('recordings.json.bad-'));
  assert.equal(bad.length, 1);
  assert.equal(fs.readFileSync(path.join(dataDir, bad[0]), 'utf8'), '{"jobs": [ {"id": "x", "tit', 'kept as it was');
  assert.ok(errs.some(e => /could not be read/.test(e)));
  rec.shutdown();
});

test('a recording file that can\'t be deleted is logged', async () => {
  const { rec, errs, recordDir } = setup([job('j', { status: 'done', end: Date.now() - 60e3, bytes: 1880, file: 'j.ts' })]);
  fs.mkdirSync(path.join(recordDir, 'j.ts'));   // a folder: unlink refuses it
  rec.remove('j');
  assert.ok(await waitFor(() => errs.some(e => /could not delete j\.ts/.test(e))));
  assert.ok(!errs.some(e => /idx\.json/.test(e)), 'a file already gone is not an error');
  rec.shutdown();
});

// ── HLS pieces ──
const MPEGURL = 'application/vnd.apple.mpegurl';
const listOf = (seq, ids) => '#EXTM3U\n#EXT-X-TARGETDURATION:1\n' + (seq == null ? '' : `#EXT-X-MEDIA-SEQUENCE:${seq}\n`) +
  ids.map(id => `#EXTINF:2,\nseg.ts?id=${id}&token=${Math.random().toString(36).slice(2)}`).join('\n') + '\n';
const pieceId = u => Number(new URL(u).searchParams.get('id'));
const hlsJob = id => job(id, { end: Date.now() + 3600e3, file: '', url: 'http://provider.test/live/u/p/9.m3u8' });

test('HLS playlist pieces: by sequence number, else by link (whole link when only the query differs)', () => {
  const withSeq = mediaList(listOf(7, [1, 2]), 'http://p.test/a/x.m3u8');
  assert.equal(withSeq.hasSeq, true);
  assert.deepEqual(withSeq.segs.map(x => [x.seq, x.dur]), [[7, 2], [8, 2]]);
  const byQuery = mediaList(listOf(null, [1, 2]), 'http://p.test/a/x.m3u8');
  assert.equal(byQuery.hasSeq, false);
  assert.notEqual(byQuery.segs[0].id, byQuery.segs[1].id, 'seg.ts?id=1 and seg.ts?id=2 are different pieces');
  const byPath = mediaList('#EXTM3U\n#EXTINF:6,\n/a/1.ts?token=x\n#EXTINF:6,\n/a/2.ts?token=y\n', 'http://p.test/a/x.m3u8');
  assert.deepEqual(byPath.segs.map(x => x.id), ['http://p.test/a/1.ts', 'http://p.test/a/2.ts'], 'a token alone doesn\'t make a new piece');
});

test('HLS recording: pieces that differ only in a changing token are each taken once; a failed one is tried once more, then counted as missing', async () => {
  let refresh = 0;
  const got = [], failsLeft = { 3: 1, 5: 9 };   // 3 fails once, 5 always
  const { rec } = setup([hlsJob('k')], { answer: u => {
    if (/\.m3u8$/.test(u)) { const s0 = Math.min(Math.max(refresh++ - 1, 0), 4); /* (the first fetch is the connect itself) */ return { type: MPEGURL, body: listOf(s0, [s0, s0 + 1, s0 + 2]) }; }
    const id = pieceId(u); got.push(id);
    if (failsLeft[id]) { failsLeft[id]--; return { status: 500, body: Buffer.alloc(0) }; }
    return { body: FIX };
  } });
  rec.tick();
  assert.ok(await waitFor(() => got.includes(6), 15000), 'reaches the last piece');
  await new Promise(r => setTimeout(r, 300));
  const count = id => got.filter(x => x === id).length;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(count), [1, 1, 1, 2, 1, 2, 1], 'each once; the failed ones twice');
  assert.equal(rec.list()[0].bytes, 6 * WHOLE, 'six pieces recorded (5 is missing)');
  rec.stop('k', 'done');
  assert.equal(rec.list()[0].note, 'About 2 seconds couldn’t be downloaded from the provider and are missing');
  rec.shutdown();
});

test('HLS recording: a piece cut off part way isn\'t taken again; a playlist that counts from the start again is followed', async () => {
  let refresh = 0;
  const got = [];
  const { rec } = setup([hlsJob('l')], { answer: u => {
    if (/\.m3u8$/.test(u)) { const r = refresh++; return { type: MPEGURL, body: r < 3 ? listOf(100, [100, 101]) : listOf(0, [0, 1, 2]) }; }
    const id = pieceId(u); got.push(id);
    return id === 1 ? { body: FIX, cut: true } : { body: FIX };
  } });
  rec.tick();
  assert.ok(await waitFor(() => got.includes(2), 15000), 'takes the pieces after the restart of the count');
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(got.slice().sort((x, y) => x - y), [0, 1, 2, 100, 101], 'each once, the cut one too');
  rec.stop('l', 'done');
  assert.match(rec.list()[0].note, /^About 2 seconds couldn’t be downloaded/);
  rec.shutdown();
});
