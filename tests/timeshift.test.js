// Longer rewind (timeshift.js): a screen's MPEG-TS channel is kept on disk in pieces, served as a live
// HLS playlist; the one provider connection carries on while the screen plays the kept pieces, and a
// screen coming back to live joins it instead of opening a second one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, q, waitFor, sleep } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy(); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const TS = 'tstest0123456789abcd', SID = 'sidtest0123456789abc';
const live = () => `${prov.base}/vid/live.ts`;
const info = async () => (await fetch(`${px.base}/timeshift/info?ts=${TS}`)).json();
const inUse = async () => (await (await fetch(`${px.base}/streams?url=${q(live())}`)).json()).inUse;
// (the fake provider sends its 16 s of video once: a viewer joining later gets the answer, then waits)
async function watch(sid = SID, read = true) {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(live())}&max=2&sid=${sid}&ts=${TS}&ch=Test`, { signal: ac.signal });
  let bytes = 0;
  if (read) { const { value } = await r.body.getReader().read(); bytes = value ? value.length : 0; }
  return { status: r.status, bytes, stop: () => ac.abort() };
}

test('keeps the channel in pieces; the playlist and pieces play; one provider connection throughout', async () => {
  const w = await watch();
  assert.equal(w.status, 200);
  assert.ok(w.bytes > 0, 'the live stream still flows');
  const i = await waitFor(async () => { const x = await info(); return x.secs >= 6 && x; });
  assert.ok(i, 'pieces kept');
  assert.equal(i.live, true);
  assert.equal(i.window, 1800);
  const list = await (await fetch(`${px.base}/timeshift/play.m3u8?ts=${TS}`)).text();
  assert.match(list, /^#EXTM3U/);
  assert.match(list, /#EXT-X-MEDIA-SEQUENCE:0/);
  assert.match(list, new RegExp(`/timeshift/piece\\?ts=${TS}&n=0`));
  assert.ok(!/ENDLIST/.test(list), 'a live playlist');
  const piece = Buffer.from(await (await fetch(`${px.base}/timeshift/piece?ts=${TS}&n=0`)).arrayBuffer());
  assert.equal(piece[0], 0x47);
  assert.equal(piece.length % 188, 0);
  assert.equal((await fetch(`${px.base}/timeshift/piece?ts=${TS}&n=999`)).status, 404);
  const dir = path.join(process.env.DATA_DIR, 'recordings', '.timeshift', TS);
  assert.ok(fs.readdirSync(dir).includes('0.ts'));

  // the screen leaves live to play the kept pieces: the provider connection and the stream slot stay
  w.stop();
  await sleep(300);
  assert.equal((await info()).live, true);
  assert.equal(prov.open.size, 1);
  assert.equal(await inUse(), 1, 'still counted as one stream');

  // back to live (a new playback id, same sitting): joins the same connection
  const back = await watch('sidtest0123456789xyz', false);
  assert.equal(back.status, 200);
  assert.equal(prov.open.size, 1, 'no second connection to the provider');
  back.stop();

  // the screen moves on: everything goes
  assert.equal((await fetch(`${px.base}/timeshift/end?ts=${TS}`, { method: 'POST' })).status, 204);
  assert.equal((await info()).gone, true);
  await waitFor(() => prov.open.size === 0);
  assert.equal(await inUse(), 0);
  await waitFor(() => !fs.existsSync(dir));
});

test('bad ids and methods are refused', async () => {
  assert.equal((await fetch(`${px.base}/timeshift/info?ts=x`)).status, 400);
  assert.equal((await fetch(`${px.base}/timeshift/end?ts=${TS}`)).status, 405);
  assert.equal((await fetch(`${px.base}/timeshift/play.m3u8?ts=${TS}`)).status, 404);
});

test('Who\'s watching shows the sitting once; an admin\'s Stop ends it and its reconnects are refused', async () => {
  const T2 = 'tstest0123456789stop';
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(live())}&max=2&sid=sidtest0123456789st1&ts=${T2}&ch=Stop%20me`, { signal: ac.signal });
  assert.equal(r.status, 200);
  const list = (await (await fetch(`${px.base}/watching?ts=${T2}`)).json()).list.filter(p => p.ch === 'Stop me');
  assert.equal(list.length, 1);
  assert.equal(list[0].you, true);
  assert.equal((await fetch(`${px.base}/admin/stop?id=${list[0].id}`, { method: 'POST' })).status, 200);
  assert.equal((await (await fetch(`${px.base}/timeshift/info?ts=${T2}`)).json()).gone, true);
  assert.equal((await (await fetch(`${px.base}/streams/stopped?sid=sidtest0123456789st2&ts=${T2}`)).json()).stopped, true);
  assert.equal((await fetch(`${px.base}/stream?url=${q(live())}&max=2&sid=sidtest0123456789st2&ts=${T2}`)).status, 410);
  ac.abort();
  await waitFor(() => prov.open.size === 0);
});
