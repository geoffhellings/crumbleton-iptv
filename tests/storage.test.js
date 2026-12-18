// Recordings storage limit (recorder.js): when recordings use more than the limit, the oldest finished ones
// are deleted (never one marked Keep, never one still recording); with nothing left to delete, new
// recordings are refused or skipped. Uses three real recordings of the 16 s test pattern (about 1.2 MB each).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { fakeProvider, loadProxy, tempDataDir, waitFor } = require('./helpers');

let prov, px, recDir;
test.before(async () => {
  prov = await fakeProvider();
  recDir = tempDataDir();
  px = await loadProxy({ PIN: '', RECORD_DIR: recDir, RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const all = async () => (await (await fetch(px.base + '/recordings')).json());
async function recordOne(title) {
  const r = await post('/recordings', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title, now: true });
  const { job } = await r.json();
  await waitFor(async () => (await all()).list.find(j => j.id === job.id).bytes > 1100000);
  await post(`/recordings/stop?id=${job.id}`);
  await waitFor(async () => (await all()).list.find(j => j.id === job.id).status === 'done');
  return job.id;
}

test('over the limit: oldest finished first, Keep is never deleted, then no room for more', async () => {
  const first = await recordOne('First');
  const second = await recordOne('Second');
  const third = await recordOne('Third');
  let g = await all();
  assert.equal(g.limit, 0);
  // Stop lands a chunk earlier or later, so the three sizes can differ by a few packets: use each one's own size
  const size = Object.fromEntries(g.list.map(j => [j.id, j.bytes]));
  const least = Math.min(size[first], size[second], size[third]);
  assert.equal(g.used, size[first] + size[second] + size[third]);
  assert.equal(g.canSetLimit, true, 'no PIN: this PC is the admin');

  // Keep the middle one
  assert.deepEqual(await (await post(`/recordings/keep?id=${second}&on=1`)).json(), { kept: true });
  assert.equal((await all()).list.find(j => j.id === second).kept, true);

  // Room for two: the oldest (First) goes, and is reported
  assert.equal((await post('/recordings/settings', { limitGB: (size[second] + size[third] + least / 2) / 1e9 })).status, 200);
  g = await all();
  assert.deepEqual(g.list.map(j => j.title).sort(), ['Second', 'Third']);
  assert.equal(g.used, size[second] + size[third]);
  assert.deepEqual(g.autoDeleted.map(d => d.title), ['First']);
  await waitFor(() => fs.readdirSync(recDir).filter(f => f.includes(first)).length === 0);

  // Room for one: Third goes (Second is kept), still over: nothing more can go
  await post('/recordings/settings', { limitGB: (least / 2) / 1e9 });
  g = await all();
  assert.deepEqual(g.list.map(j => j.title), ['Second']);
  const r = await post('/recordings', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title: 'Fourth', now: true });
  assert.equal(r.status, 507);
  assert.match((await r.json()).error, /storage limit is full, and everything in it is marked Keep/);
  // a scheduled one due now is skipped for the same reason
  const t = Date.now() / 1000;
  const { job } = await (await post('/recordings', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title: 'Fifth', s: t + 1, e: t + 1800 })).json();
  await waitFor(async () => (await all()).list.find(j => j.id === job.id).status === 'missed', 8000);
  assert.match((await all()).list.find(j => j.id === job.id).error, /storage limit is full/);

  // Unkeep: it goes at once; no limit: recording works again
  await post(`/recordings/keep?id=${second}&on=0`);
  await waitFor(async () => !(await all()).list.some(j => j.id === second), 8000);
  await post('/recordings/settings', { limitGB: 0 });
  assert.equal((await post('/recordings', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title: 'Sixth', now: true })).status, 201);
});

test('limit: bad values refused', async () => {
  for (const v of [-1, 'lots', 2e6]) assert.equal((await post('/recordings/settings', { limitGB: v })).status, 400, String(v));
});
