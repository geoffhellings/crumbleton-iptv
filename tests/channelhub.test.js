// Stream sharing (channelhub.js, ROADMAP stage 4): screens and recordings on the same channel read one provider
// connection. First the module on its own with a stand-in provider, then through the proxy with the fake provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const { createChannelHub } = require('../channelhub');
const { fakeProvider, loadProxy, q, waitFor, sleep } = require('./helpers');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));

// A stand-in provider: every fetch is recorded; the test pushes bytes into the stream it answered with
function standIn(status = 200, ct = 'video/mp2t') {
  const calls = [];
  const fetchRemote = (url, onRes) => {
    const r = new PassThrough();
    r.statusCode = status; r.headers = { 'content-type': ct };
    const c = { url, r, cancelled: false };
    calls.push(c);
    setImmediate(() => onRes(r, url));
    return { cancel: () => { c.cancelled = true; r.destroy(); } };
  };
  return { calls, fetchRemote };
}
function sub(hub, url, aac, tag) {
  return new Promise((resolve, reject) => {
    const got = { bytes: [] };
    got.ctl = hub.open(url, aac, s => { got.stream = s; s.on('data', b => got.bytes.push(b)); resolve(got); }, reject, tag);
  });
}
const total = g => g.bytes.reduce((a, b) => a + b.length, 0);

test('two readers of one channel: one provider connection, both get every byte; the last to leave closes it', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote });
  const a = await sub(hub, 'http://p/live/1.ts', false, 'ts-a');
  assert.equal(p.calls.length, 1);
  p.calls[0].r.write(FIXTURE.subarray(0, 188 * 100));
  await sleep(20);
  const b = await sub(hub, 'http://p/live/1.ts', false, 'ts-b');
  assert.equal(p.calls.length, 1, 'the second reader joins the same connection');
  p.calls[0].r.write(FIXTURE.subarray(188 * 100, 188 * 200));
  await sleep(20);
  assert.equal(total(a), 188 * 200);
  assert.ok(total(b) >= 188 * 100, 'the late reader gets everything after it joined');
  assert.equal(hub.connOf('ts-a'), hub.connOf('ts-b'), 'the stream count sees one connection');
  assert.deepEqual(Object.values(hub.readers()), [2]);
  assert.equal(hub.count(), 1);
  assert.equal(hub.live('http://p/live/1.ts'), true);

  a.stream.destroy();
  await sleep(10);
  assert.equal(p.calls[0].r.destroyed, false, 'still one reader');
  b.ctl.cancel();
  await sleep(10);
  assert.equal(p.calls[0].r.destroyed, true, 'nobody left: the provider connection is closed');
  assert.equal(hub.count(), 0);
  assert.equal(hub.connOf('ts-a'), null);
});

test('a late reader gets about 15 s of the newest pieces at once (the 16 s test pattern: all of it)', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote });
  const a = await sub(hub, 'http://p/live/2b.ts', false, 'ts-a');
  p.calls[0].r.write(FIXTURE);
  await sleep(30);
  const b = await sub(hub, 'http://p/live/2b.ts', false, 'ts-b');
  assert.ok(total(b) < FIXTURE.length, 'paced: not all in one instant');
  // live bytes arriving while the backlog goes out queue behind it: the late reader's bytes stay in order
  p.calls[0].r.write(FIXTURE.subarray(0, 188 * 10));
  await waitFor(() => total(b) === FIXTURE.length + 188 * 10);
  assert.ok(Buffer.concat(b.bytes).equals(Buffer.concat(a.bytes)), 'the same bytes in the same order as the first reader');
  a.ctl.cancel(); b.ctl.cancel();
});

test('with a shorter backlog, a late reader starts at the newest piece: whole packets, a PAT and a keyframe first', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote, backlogSecs: 1 });
  const a = await sub(hub, 'http://p/live/2.ts', false, 'ts-a');
  p.calls[0].r.write(FIXTURE);
  await sleep(30);
  const b = await sub(hub, 'http://p/live/2.ts', false, 'ts-b');
  await sleep(100);
  const first = Buffer.concat(b.bytes);
  assert.ok(first.length > 0, 'the late reader gets the newest piece at once');
  assert.ok(first.length < FIXTURE.length, 'not the whole history');
  assert.equal(first.length % 188, 0);
  assert.equal(first[0], 0x47);
  // the bytes end where the stream is now, and contain a PAT (PID 0)
  assert.ok(FIXTURE.subarray(0, total(a)).toString('hex').endsWith(first.toString('hex').slice(-376 * 2)));
  let pat = false;
  for (let i = 0; i < first.length; i += 188) if (((first[i + 1] & 0x1f) << 8 | first[i + 2]) === 0) { pat = true; break; }
  assert.ok(pat, 'a PAT for the decoder to start from');
  a.ctl.cancel(); b.ctl.cancel();
});

test('a reader that stops reading is cut off; the others carry on', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote });
  const fast = await sub(hub, 'http://p/live/3.ts', false, 'ts-fast');
  const slow = await sub(hub, 'http://p/live/3.ts', false, 'ts-slow');
  slow.stream.removeAllListeners('data'); slow.stream.pause();
  let closed = false; slow.stream.on('close', () => { closed = true; });
  const chunk = Buffer.concat(Array(2000).fill(FIXTURE.subarray(0, 188)));   // 376 KB of packets
  for (let i = 0; i < 100 && !closed; i++) { p.calls[0].r.write(chunk); await sleep(1); }
  await waitFor(() => closed);
  assert.equal(fast.stream.destroyed, false, 'the reader keeping up stays');
  assert.equal(p.calls[0].r.destroyed, false, 'the provider connection stays');
  assert.deepEqual(Object.values(hub.readers()), [1]);
  fast.ctl.cancel();
});

test('the provider ends the stream: every reader sees the end; the next request opens a new connection', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote });
  const a = await sub(hub, 'http://p/live/4.ts', false, 'ts-a');
  const b = await sub(hub, 'http://p/live/4.ts', false, 'ts-b');
  const ends = [a, b].map(g => new Promise(r => g.stream.on('end', r)));
  p.calls[0].r.end();
  await Promise.all(ends);
  await sub(hub, 'http://p/live/4.ts', false, 'ts-a');
  assert.equal(p.calls.length, 2);
});

test('a connection that has gone quiet is not joined: a new reader opens its own; the quiet one keeps its reader', async () => {
  const p = standIn();
  const hub = createChannelHub({ fetchRemote: p.fetchRemote, quietMs: 100 });
  const a = await sub(hub, 'http://p/live/q.ts', false, 'ts-a');
  p.calls[0].r.write(FIXTURE.subarray(0, 188 * 50));
  await sleep(20);
  assert.equal(hub.live('http://p/live/q.ts'), true, 'sending: shared');
  await sleep(150);
  assert.equal(hub.live('http://p/live/q.ts'), false, 'quiet: not offered for sharing');
  const b = await sub(hub, 'http://p/live/q.ts', false, 'ts-b');
  assert.equal(p.calls.length, 2, 'the new reader has its own connection');
  assert.notEqual(hub.connOf('ts-a'), hub.connOf('ts-b'), 'and counts as its own stream');
  assert.equal(hub.count(), 2);
  p.calls[0].r.write(FIXTURE.subarray(0, 188));
  await sleep(10);
  assert.equal(total(a), 188 * 51, 'the quiet connection still feeds its reader');
  a.ctl.cancel(); b.ctl.cancel();
  await sleep(10);
  assert.ok(p.calls.every(c => c.r.destroyed));
  assert.equal(hub.count(), 0);
});

test('a connection that fails part way (a timeout after the answer): every reader hears the error, as from its own', async () => {
  let failLater;
  const hub = createChannelHub({ fetchRemote: (u, ok, fail) => {
    const r = new PassThrough(); r.statusCode = 200; r.headers = { 'content-type': 'video/mp2t' };
    failLater = () => { fail(new Error('Request timed out')); r.destroy(); };
    setImmediate(() => ok(r, u));
    return { cancel() {} };
  } });
  const heard = [];
  const open = tag => new Promise(r => hub.open('http://p/z', false, s => r(s), e => heard.push(tag + ': ' + e.message), tag));
  const a = await open('ts-a'), b = await open('ts-b');
  failLater();
  await sleep(10);
  assert.deepEqual(heard.sort(), ['ts-a: Request timed out', 'ts-b: Request timed out']);
  assert.ok(a.destroyed && b.destroyed);
  assert.equal(hub.count(), 0);
});

test('not MPEG-TS (an error, an HLS playlist): the first gets the answer as it is, the others their own connection', async () => {
  for (const [status, ct] of [[404, 'text/plain'], [200, 'application/x-mpegurl']]) {
    const p = standIn(status, ct);
    const hub = createChannelHub({ fetchRemote: p.fetchRemote });
    const got = [];
    const both = Promise.all(['ts-a', 'ts-b'].map(tag => new Promise(r => hub.open('http://p/x', false, s => { got.push(s); r(); }, r, tag))));
    await both;
    assert.equal(p.calls.length, 2, 'the second request opened its own connection');
    assert.ok(got.every(s => s.statusCode === status && !s.shared));
    assert.equal(hub.count(), 0, 'nothing shared');
    got.forEach(s => s.destroy());
  }
});

test('a request that fails to connect fails every reader waiting on it', async () => {
  const hub = createChannelHub({ fetchRemote: (u, ok, fail) => { setImmediate(() => fail(new Error('refused'))); return { cancel() {} }; } });
  const errs = await Promise.all([1, 2].map(() => new Promise(r => hub.open('http://p/y', false, () => r('ok'), e => r(e.message)))));
  assert.deepEqual(errs, ['refused', 'refused']);
});

test('converted sound: readers that need AAC share one conversion, fed from the same provider connection', async () => {
  const p = standIn();
  let wraps = 0;
  const wrap = (r, aac) => { assert.equal(aac, true); wraps++; const out = new PassThrough(); r.pipe(out); out._destroy = (e, cb) => { r.destroy(); cb(e); }; return out; };
  const hub = createChannelHub({ fetchRemote: p.fetchRemote, wrap, converts: () => true });
  const raw = await sub(hub, 'http://p/live/5.ts', false, 'ts-raw');
  const a = await sub(hub, 'http://p/live/5.ts', true, 'ts-aac1');
  const b = await sub(hub, 'http://p/live/5.ts', true, 'rec-1');
  assert.equal(p.calls.length, 1, 'one provider connection for all three');
  assert.equal(wraps, 1, 'one conversion');
  assert.equal(hub.connOf('ts-raw'), hub.connOf('rec-1'), 'counted as one stream');
  assert.equal(hub.readers()[hub.connOf('ts-raw')], 3, 'the conversion itself is not a reader');
  p.calls[0].r.write(FIXTURE.subarray(0, 188 * 50));
  await sleep(30);
  assert.equal(total(raw), 188 * 50);
  assert.equal(total(a), 188 * 50);
  assert.equal(total(b), 188 * 50);
  a.ctl.cancel(); b.ctl.cancel();
  await sleep(10);
  assert.equal(p.calls[0].r.destroyed, false, 'the plain reader still has it');
  raw.ctl.cancel();
  await sleep(10);
  assert.equal(p.calls[0].r.destroyed, true);
  // with the conversion off, an AAC reader just shares the plain stream
  const p2 = standIn();
  const off = createChannelHub({ fetchRemote: p2.fetchRemote, wrap, converts: () => false });
  const c = await sub(off, 'http://p/live/6.ts', true, 'ts-c');
  assert.equal(wraps, 1);
  c.ctl.cancel();
});

// ── Through the proxy ──
let prov, px;
test('through the proxy: two screens on one channel use one stream, even with a limit of 1', async (t) => {
  prov = await fakeProvider(); px = await loadProxy();
  t.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });
  const live = `${prov.base}/vid/live.ts`;
  const inUse = async () => (await (await fetch(`${px.base}/streams?url=${q(live)}`)).json()).inUse;
  const watch = async (sid, ts) => {
    const ac = new AbortController();
    const r = await fetch(`${px.base}/stream?url=${q(live)}&max=1&sid=${sid}&ts=${ts}&ch=Test`, { signal: ac.signal });
    const { value } = r.status === 200 ? await r.body.getReader().read() : {};
    return { status: r.status, bytes: value ? value.length : 0, stop: () => ac.abort() };
  };
  const a = await watch('sidshareAAAAAAAAAAAA', 'tsshareAAAAAAAAAAAAA');
  assert.equal(a.status, 200);
  assert.ok(a.bytes > 0);
  const b = await watch('sidshareBBBBBBBBBBBB', 'tsshareBBBBBBBBBBBBB');
  assert.equal(b.status, 200, 'the second screen is let in: the channel is already open');
  assert.ok(b.bytes > 0, 'and gets video at once');
  assert.equal(prov.open.size, 1, 'one connection to the provider');
  assert.equal(await inUse(), 1, 'counted as one stream');

  // Who's watching lists both screens, each saying it shares
  const w = await (await fetch(`${px.base}/watching`)).json();
  const mine = w.list.filter(x => x.ch === 'Test');
  assert.equal(mine.length, 2);
  assert.ok(mine.every(x => x.shared === 1));

  // a recording of the same channel joins it too
  const rec = await fetch(px.base + '/recordings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: live, ch: 'Test pattern TS', title: 'Shared', now: true, max: 1 }) });
  assert.equal(rec.status, 201, 'record-now of a watched channel needs no new stream');
  const { job } = await rec.json();
  await waitFor(async () => (await (await fetch(px.base + '/recordings')).json()).list.find(x => x.id === job.id && x.status === 'recording'));
  assert.equal(prov.open.size, 1, 'still one connection');
  assert.equal(await inUse(), 1);

  // another channel on the same account is still refused: the limit holds
  const other = await fetch(`${px.base}/stream?url=${q(prov.base + '/vid/ac3.ts')}&max=1&sid=sidshareCCCCCCCCCCCC&ts=tsshareCCCCCCCCCCCCC&ch=Other`);
  assert.equal(other.status, 429);

  // screens leave; the recording keeps the connection; then it stops too
  a.stop(); b.stop();
  for (const ts of ['tsshareAAAAAAAAAAAAA', 'tsshareBBBBBBBBBBBBB']) await fetch(`${px.base}/timeshift/end?ts=${ts}`, { method: 'POST' });
  await sleep(200);
  assert.equal(prov.open.size, 1, 'the recording still reads it');
  await fetch(`${px.base}/recordings/stop?id=${job.id}`, { method: 'POST' });
  await waitFor(() => prov.open.size === 0);
  assert.equal(await inUse(), 0);
});
