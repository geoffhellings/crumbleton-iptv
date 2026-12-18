// Recordings (recorder.js): record now and stop, the HLS playlist over byte ranges, Range requests,
// stream counting and Who's watching, a scheduled recording skipped when every stream is in use,
// delete, bad input, and the MPEG-TS indexer itself. Uses the real 16 s test pattern (tests/fixtures/ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, waitFor } = require('./helpers');
const { createIndexer, indexFile } = require('../recorder');

let prov, px, recDir;
test.before(async () => {
  prov = await fakeProvider();
  recDir = tempDataDir();
  px = await loadProxy({ PIN: '', RECORD_DIR: recDir, RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const list = async () => (await (await fetch(px.base + '/recordings')).json()).list;
const inUse = async u => (await (await fetch(`${px.base}/streams?url=${q(u)}`)).json()).inUse;
const FIX = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));

test('record now: counts as a stream, plays while recording, stops cleanly', async () => {
  const url = prov.base + '/vid/live.ts';
  const t = Date.now() / 1000;
  const r = await post('/recordings', { url, ch: 'Test pattern TS', title: 'Pattern Hour', now: true, s: t - 600, e: t + 3000, max: 2 });
  assert.equal(r.status, 201);
  const { job } = await r.json();
  assert.equal(job.status, 'recording');
  assert.ok(!JSON.stringify(job).includes(USER) && !JSON.stringify(job).includes('/vid/'), 'the link is never sent back');
  assert.equal(job.end, (t + 3000) * 1000 + 120000, 'ends 2 min after the show');

  // It holds one of the account's streams, and shows in Who's watching
  assert.equal(await inUse(url), 1);
  const w = await (await fetch(px.base + '/watching')).json();
  assert.ok(w.list.some(p => p.ch === '● Recording: Test pattern TS' && p.device === 'Server (recording)'));

  // The 16 s of video arrive at once: three pieces, the last still open until the end
  await waitFor(async () => (await list())[0].bytes > FIX.length);
  const live = await (await fetch(`${px.base}/recordings/play.m3u8?id=${job.id}`)).text();
  assert.match(live, /#EXT-X-PLAYLIST-TYPE:EVENT/);
  assert.doesNotMatch(live, /ENDLIST/);
  assert.equal((live.match(/#EXT-X-BYTERANGE/g) || []).length, 2);

  // Byte ranges (what hls.js asks for)
  const rr = await fetch(`${px.base}/recordings/file?id=${job.id}`, { headers: { Range: 'bytes=0-187' } });
  assert.equal(rr.status, 206);
  const head = Buffer.from(await rr.arrayBuffer());
  assert.equal(head.length, 188);
  assert.equal(head[0], 0x47);
  assert.deepEqual(head, FIX.subarray(0, 188), 'the file is the stream as sent');

  // A second record-now of the same channel and time returns the same recording
  const again = await (await post('/recordings', { url, ch: 'Test pattern TS', title: 'Pattern Hour', now: true, e: t + 3000, max: 2 })).json();
  assert.equal(again.job.id, job.id);
  assert.equal(again.existed, true);

  // Stop: finished playlist, stream freed, provider connection closed
  assert.equal((await post(`/recordings/stop?id=${job.id}`)).status, 200);
  await waitFor(async () => (await list())[0].status === 'done');
  const done = (await list())[0];
  assert.equal(done.note, 'Stopped early');
  assert.ok(done.dur >= 15 && done.dur <= 17, `about 16 s: ${done.dur}`);
  assert.equal(done.bytes % 188, 0, 'whole packets only');
  assert.equal(await inUse(url), 0);
  await waitFor(() => prov.open.size === 0);
  const vod = await (await fetch(`${px.base}/recordings/play.m3u8?id=${job.id}`)).text();
  assert.match(vod, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.match(vod, /#EXT-X-ENDLIST/);
  const ranges = [...vod.matchAll(/#EXT-X-BYTERANGE:(\d+)@(\d+)/g)].map(m => [Number(m[1]), Number(m[2])]);
  assert.equal(ranges.length, 3);
  assert.equal(ranges[0][1], 0);
  assert.equal(ranges.reduce((n, x) => n + x[0], 0), done.bytes, 'the pieces cover the whole file');

  // Download, and the saved index next to the file
  const dl = await fetch(`${px.base}/recordings/file?id=${job.id}&dl=1`);
  assert.match(dl.headers.get('content-disposition'), /attachment; filename\*=UTF-8''.*Pattern%20Hour/);
  assert.equal(Number(dl.headers.get('content-length')), done.bytes);
  await dl.arrayBuffer();
  const files = fs.readdirSync(recDir);
  assert.ok(files.some(f => f.endsWith('.ts')) && files.some(f => f.endsWith('.idx.json')), files.join(', '));

  // Delete: entry and files gone
  assert.equal((await post(`/recordings/delete?id=${job.id}`)).status, 200);
  assert.equal((await list()).length, 0);
  await waitFor(() => fs.readdirSync(recDir).length === 0);
  assert.deepEqual(fs.readdirSync(recDir), []);
});

test('all streams in use: record now is refused, a scheduled one is skipped as missed', async () => {
  const watched = `http://127.0.0.1:${new URL(prov.base).port}/live/${USER}/${PASS}/1.ts`;
  const other = `http://127.0.0.1:${new URL(prov.base).port}/live/${USER}/${PASS}/2.ts`;
  const ac = new AbortController();
  const viewer = await fetch(`${px.base}/stream?url=${q(watched)}&max=1&sid=viewerAAAAAA`, { signal: ac.signal });
  assert.equal(viewer.status, 200);
  assert.equal(await inUse(other), 1, 'same account');

  const now = await post('/recordings', { url: other, ch: 'KUSA NBC', title: 'News', now: true, max: 1 });
  assert.equal(now.status, 429);
  assert.match((await now.json()).error, /Your 1 stream is in use/);

  const t = Date.now() / 1000;
  const r = await post('/recordings', { url: other, ch: 'KUSA NBC', title: 'Late News', s: t + 1, e: t + 1800, max: 1 });
  assert.equal(r.status, 201);
  const { job } = await r.json();
  assert.equal(job.status, 'scheduled');
  assert.ok(job.start >= t * 1000 - 1000 && job.start <= Date.now(), 'due now: 1 min early, but never in the past');
  await waitFor(async () => (await list()).find(j => j.id === job.id).status === 'missed', 9000);
  const m = (await list()).find(j => j.id === job.id);
  assert.match(m.error, /^Your 1 stream was in use when it was due to start$/);
  assert.equal(await inUse(other), 1, 'the viewer was not cut off');
  ac.abort();
  await post(`/recordings/delete?id=${job.id}`);
});

test('a channel sent as HLS is recorded piece by piece; an admin can stop a recording', async () => {
  const url = prov.base + '/vid/index.m3u8';
  const { job } = await (await post('/recordings', { url, ch: 'Test pattern HLS', title: 'Bars', now: true })).json();
  await waitFor(async () => (await list()).find(j => j.id === job.id).bytes >= 28000, 8000);   // seg0 + seg1
  const w = await (await fetch(px.base + '/watching')).json();
  const mine = w.list.find(p => p.ch === '● Recording: Test pattern HLS');
  assert.ok(mine);
  assert.equal((await post('/admin/stop?id=' + mine.id)).status, 200);
  await waitFor(async () => (await list()).find(j => j.id === job.id).status === 'done');
  const d = (await list()).find(j => j.id === job.id);
  assert.equal(d.note, 'Stopped by an admin');
  assert.ok(d.dur >= 3 && d.dur <= 5, `both 2 s pieces, not twice: ${d.dur}`);
  assert.equal(d.bytes, ['seg0.ts', 'seg1.ts'].reduce((n, x) => n + fs.statSync(path.join(__dirname, 'fixtures', 'hls', x)).size, 0));
  await post(`/recordings/delete?id=${job.id}`);
});

test('scheduled recording can be cancelled; bad requests are refused', async () => {
  const url = prov.base + '/vid/live.ts';
  const t = Date.now() / 1000;
  const { job } = await (await post('/recordings', { url, ch: 'X', title: 'Tomorrow', s: t + 86400, e: t + 90000 })).json();
  assert.equal(job.start, (t + 86400) * 1000 - 60000, 'starts 1 min early');
  assert.equal((await post(`/recordings/stop?id=${job.id}`)).status, 200);
  assert.equal((await list()).length, 0);

  assert.equal((await post('/recordings', { ch: 'X', now: true })).status, 400);
  assert.equal((await post('/recordings', { url: 'file:///etc/passwd', now: true })).status, 400);
  assert.equal((await post('/recordings', { url, s: t - 7200, e: t - 3600 })).status, 400);
  assert.equal((await post('/recordings/stop?id=0123456789')).status, 404);
  assert.equal((await fetch(`${px.base}/recordings/file?id=../../x`)).status, 404);
  assert.equal((await fetch(`${px.base}/recordings`, { method: 'PUT' })).status, 405);
  assert.equal((await fetch(`${px.base}/recordings`, { headers: { Origin: 'http://evil.example' } })).status, 403);
});

test('the list on disk keeps the link private to DATA_DIR; the video stays out of it', async () => {
  const t = Date.now() / 1000;
  const url = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  const { job } = await (await post('/recordings', { url, ch: 'KMGH ABC', title: 'Later', s: t + 86400, e: t + 90000 })).json();
  const body = JSON.stringify(await list());
  assert.ok(!body.includes(USER) && !body.includes(PASS));
  const read = () => { try { return fs.readFileSync(path.join(process.env.DATA_DIR, 'recordings.json'), 'utf8'); } catch (e) { return ''; } };
  await waitFor(() => read().includes(job.id), 5000);
  assert.ok(read().includes(job.id), 'saved (shortly after) in DATA_DIR');
  assert.notEqual(path.resolve(recDir), path.resolve(process.env.DATA_DIR, 'recordings'));
  await post(`/recordings/stop?id=${job.id}`);
});

test('indexer: same pieces whole or in small chunks; recovers after junk and a reconnect', () => {
  const whole = createIndexer(0);
  whole.push(FIX);
  const a = whole.list(true);
  assert.equal(a.length, 3);
  const small = createIndexer(0);
  let written = 0;
  for (let i = 0; i < FIX.length; i += 777) { const o = small.push(FIX.subarray(i, i + 777)); if (o) written += o.length; }
  assert.deepEqual(small.list(true), a);
  assert.equal(written, FIX.length);

  // A connection that ends mid-packet, then a fresh one: only whole packets are kept, the jump is marked
  const ix = createIndexer(0);
  const out = [];
  const keep = b => { if (b) out.push(b); };
  keep(ix.push(FIX.subarray(0, 100000 + 50)));
  ix.reconnect();
  keep(ix.push(Buffer.concat([Buffer.from('junk!'), FIX])));
  const file = Buffer.concat(out);
  assert.equal(file.length % 188, 0);
  for (let i = 0; i < file.length; i += 188) assert.equal(file[i], 0x47, `packet at ${i}`);
  const segs = ix.list(true);
  assert.ok(segs.some(s => s[2] === 1), 'discontinuity after the reconnect');
  for (const s of segs) assert.equal(file[s[0]], 0x47);
});

test('index rebuilt from a file matches the live one', async () => {
  const f = path.join(tempDataDir(), 'x.ts');
  fs.writeFileSync(f, FIX);
  const segs = await new Promise((res, rej) => indexFile(f, (e, s) => e ? rej(e) : res(s)));
  const ix = createIndexer(0); ix.push(FIX);
  assert.deepEqual(segs, ix.list(true));
});
