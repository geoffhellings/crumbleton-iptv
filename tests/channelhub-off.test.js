// Stream sharing switched off (SHARE_STREAMS=off): every screen opens its own provider connection, as before stage 4.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfig, configProblem } = require('../config');
const { fakeProvider, loadProxy, q, waitFor } = require('./helpers');

test('SHARE_STREAMS: on by default, off or on accepted, anything else refused at start', () => {
  assert.equal(readConfig({}, __dirname).SHARE_STREAMS, 'on');
  assert.equal(readConfig({ SHARE_STREAMS: ' OFF ' }, __dirname).SHARE_STREAMS, 'off');
  assert.equal(configProblem(readConfig({ SHARE_STREAMS: 'off' }, __dirname)), '');
  assert.match(configProblem(readConfig({ SHARE_STREAMS: 'yes' }, __dirname)), /SHARE_STREAMS must be on or off/);
});

test('switched off: two screens on one channel open two connections and count as two streams', async (t) => {
  const prov = await fakeProvider(), px = await loadProxy({ SHARE_STREAMS: 'off' });
  t.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });
  const live = `${prov.base}/vid/live.ts`;
  const inUse = async () => (await (await fetch(`${px.base}/streams?url=${q(live)}`)).json()).inUse;
  const ac = new AbortController();
  const open = (sid, ts, max) => fetch(`${px.base}/stream?url=${q(live)}&max=${max}&sid=${sid}&ts=${ts}&ch=Test`, { signal: ac.signal });
  assert.equal((await open('sidoffAAAAAAAAAAAAAA', 'tsoffAAAAAAAAAAAAAAA', 1)).status, 200);
  assert.equal((await open('sidoffBBBBBBBBBBBBBB', 'tsoffBBBBBBBBBBBBBBB', 1)).status, 429, 'the limit counts each screen');
  // with two allowed (the stored limit wins over max=), the second screen gets its own connection
  assert.equal((await fetch(`${px.base}/streams/limit?url=${q(live)}&max=2`, { method: 'POST' })).status, 200);
  assert.equal((await open('sidoffCCCCCCCCCCCCCC', 'tsoffCCCCCCCCCCCCCCC', 2)).status, 200);
  await waitFor(() => prov.open.size === 2);
  assert.equal(await inUse(), 2);
  ac.abort();
  for (const ts of ['tsoffAAAAAAAAAAAAAAA', 'tsoffCCCCCCCCCCCCCCC']) await fetch(`${px.base}/timeshift/end?ts=${ts}`, { method: 'POST' });
  await waitFor(() => prov.open.size === 0);
});

// RELIABILITY.md stage 4 fallback: without sharing, a second recording of the same channel can't join the first. At a
// limit of 1 it waits for the first to end (no second connection, no skipped recording), then starts and says so.
test('switched off: an overlapping recording of the same channel waits for the first, never a second connection', async (t) => {
  const prov = await fakeProvider(), px = await loadProxy({ SHARE_STREAMS: 'off', RECORD_DIR: require('./helpers').tempDataDir(), RECORD_MIN_FREE_GB: '0' });
  t.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });
  const live = `${prov.base}/vid/live.ts`;
  await fetch(`${px.base}/streams/limit?url=${q(live)}&max=1`, { method: 'POST' });
  const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const jobOf = async id => (await (await fetch(px.base + '/recordings')).json()).list.find(j => j.id === id);
  const now = Math.floor(Date.now() / 1000);
  const a = (await (await post('/recordings', { url: live, ch: 'Test', title: 'First', now: true, e: now + 600, max: 1 })).json()).job;
  await waitFor(async () => (await jobOf(a.id)).bytes > 0);
  const b = (await (await post('/recordings', { url: live, ch: 'Test', title: 'Second', s: now, e: now + 1200, max: 1 })).json()).job;
  px.getRecorder().tick(); px.getRecorder().tick();
  assert.equal((await jobOf(b.id)).status, 'scheduled', 'waits, not missed');
  assert.equal(prov.open.size, 1, 'no second connection over the limit');
  await post(`/recordings/stop?id=${a.id}`);
  px.getRecorder().tick();
  await waitFor(async () => (await jobOf(b.id)).status === 'recording');
  await waitFor(() => prov.open.size === 1);
  await post(`/recordings/stop?id=${b.id}`);
  await waitFor(() => prov.open.size === 0);
});
