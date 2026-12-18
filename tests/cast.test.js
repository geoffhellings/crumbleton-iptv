// Casting (cast.js): a signed-in screen gets a link to its own rewind copy; a TV opens it with no sign-in,
// and it serves only that copy, until the copy ends or the screen ends the link.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, q, waitFor } = require('./helpers');

const PIN = 'house-pin-123';
let prov, px, cookie, other;
const signIn = async () => {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
};
test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN });
  cookie = await signIn();
  other = await signIn();
});
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const TS = 'casttest0123456789ab', SID = 'castsid0123456789abc';
const live = () => `${prov.base}/vid/live.ts`;
const as = (c, p, opts = {}) => fetch(px.base + p, { ...opts, headers: { Cookie: c, ...(opts.headers || {}) } });

test('a cast link plays the screen\'s channel without signing in, only for that screen, until it ends', async () => {
  const ac = new AbortController();
  const w = await as(cookie, `/stream?url=${q(live())}&max=2&sid=${SID}&ts=${TS}&ch=Test`, { signal: ac.signal });
  assert.equal(w.status, 200);
  await w.body.getReader().read();
  assert.ok(await waitFor(async () => (await (await as(cookie, `/timeshift/info?ts=${TS}`)).json()).secs >= 6), 'pieces kept');

  // only the screen that owns the copy gets a link; the same link while it lasts
  assert.equal((await as(other, `/cast/link?ts=${TS}`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${px.base}/cast/link?ts=${TS}`, { method: 'POST' })).status, 401);
  const r = await as(cookie, `/cast/link?ts=${TS}`, { method: 'POST' });
  assert.equal(r.status, 200);
  const { path } = await r.json();
  assert.match(path, /^\/c\/play\.m3u8\?t=[A-Za-z0-9_-]{43}$/);
  assert.equal((await (await as(cookie, `/cast/link?ts=${TS}`, { method: 'POST' })).json()).path, path);
  const token = path.split('t=')[1];

  // the TV: no cookie, another origin
  const list = await fetch(px.base + path, { headers: { Origin: 'https://www.gstatic.com', 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('access-control-allow-origin'), '*');
  assert.match(list.headers.get('content-type'), /mpegurl/);
  const text = await list.text();
  assert.match(text, /^#EXTM3U/);
  assert.ok(!/ENDLIST/.test(text), 'live');
  assert.ok(!text.includes('/timeshift/'), 'pieces through the cast link only');
  const seg = text.split('\n').find(l => l.startsWith('/c/piece?'));
  assert.equal(seg, `/c/piece?t=${token}&n=0`);
  const piece = await fetch(px.base + seg);
  assert.equal(piece.status, 200);
  assert.equal(Buffer.from(await piece.arrayBuffer())[0], 0x47);

  // a wrong, malformed or missing token opens nothing; neither does the token on the screen's own routes
  for (const t of ['A'.repeat(43), 'short', '', token + 'x']) {
    assert.equal((await fetch(`${px.base}/c/play.m3u8?t=${encodeURIComponent(t)}`)).status, 404, t.slice(0, 8));
    assert.equal((await fetch(`${px.base}/c/piece?t=${encodeURIComponent(t)}&n=0`)).status, 404);
  }
  assert.equal((await fetch(`${px.base}/timeshift/play.m3u8?ts=${TS}&t=${token}`)).status, 401);

  // another screen can't end it; the owner can
  await as(other, `/cast/end?t=${token}`, { method: 'POST' });
  assert.equal((await fetch(px.base + path)).status, 200);
  await as(cookie, `/cast/end?t=${token}`, { method: 'POST' });
  assert.equal((await fetch(px.base + path)).status, 404);

  // a new link dies with the copy (channel change, stop, page closed)
  const again = (await (await as(cookie, `/cast/link?ts=${TS}`, { method: 'POST' })).json()).path;
  assert.notEqual(again, path);
  assert.equal((await fetch(px.base + again)).status, 200);
  ac.abort();
  await as(cookie, `/timeshift/end?ts=${TS}`, { method: 'POST' });
  assert.equal((await fetch(px.base + again)).status, 404);
  assert.equal((await as(cookie, `/cast/link?ts=${TS}`, { method: 'POST' })).status, 409, 'no copy, no link');
});
