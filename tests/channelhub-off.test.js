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
