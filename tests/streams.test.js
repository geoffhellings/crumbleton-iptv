// Stream lifecycle and counting: upstream cancelled when the viewer leaves, bounded HLS playlists,
// HLS playbacks hold a slot, reconnects with the same playback id, release on stop.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, USER, PASS, q, waitFor } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const inUse = async u => (await (await fetch(`${px.base}/streams?url=${q(u)}`)).json()).inUse;
const release = sid => fetch(`${px.base}/streams/release?sid=${sid}`, { method: 'POST' });

test('viewer leaves before the provider answers: the upstream request is cancelled', async () => {
  for (const route of ['/stream', '/fetch']) {
    const ac = new AbortController();
    const p = fetch(`${px.base}${route}?url=${q(prov.base + '/slow')}${route === '/stream' ? '&max=' : ''}`, { signal: ac.signal }).catch(() => {});
    await waitFor(() => prov.open.size === 1);
    assert.equal(prov.open.size, 1, route);
    ac.abort(); await p;
    await waitFor(() => prov.open.size === 0);
    assert.equal(prov.open.size, 0, route);
  }
});

test('an absurdly large HLS playlist is refused', async () => {
  const r = await fetch(`${px.base}/stream?url=${q(prov.base + '/hls/huge.m3u8')}&max=&sid=hugeplaylist1`);
  assert.equal(r.status, 502);
  assert.match(await r.text(), /too large/i);
  await release('hugeplaylist1');
});

test('HLS: the playback holds its slot after the playlist request ends, until released', async () => {
  const hls = prov.base + '/hls/index.m3u8';
  const a = await fetch(`${px.base}/stream?url=${q(hls)}&max=1&sid=playbackAAAA`);
  const body = await a.text();
  assert.match(body, /seg1\.ts[^\n]*&sid=playbackAAAA/);   // segments carry the playback id
  assert.match(body, /URI="[^"]*&sid=playbackAAAA"/);
  assert.equal(await waitFor(async () => (await inUse(hls)) === 1 && 1), 1);
  // the same playback reconnecting is not blocked by itself
  assert.equal((await fetch(`${px.base}/stream?url=${q(hls)}&max=1&sid=playbackAAAA`)).status, 200);
  // another playback is refused while the first holds the only slot
  assert.equal((await fetch(`${px.base}/stream?url=${q(hls)}&max=1&sid=playbackBBBB`)).status, 429);
  // once released, the other one plays
  assert.equal((await release('playbackAAAA')).status, 204);
  assert.equal(await inUse(hls), 0);
  assert.equal((await fetch(`${px.base}/stream?url=${q(hls)}&max=1&sid=playbackBBBB`)).status, 200);
  await release('playbackBBBB');
});

test('MPEG-TS: the slot frees as soon as the stream closes', async () => {
  const ts = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(ts)}&max=1&sid=playbackCCCC`, { signal: ac.signal });
  await r.body.getReader().read();
  assert.equal(await inUse(ts), 1);
  ac.abort();
  assert.ok(await waitFor(async () => (await inUse(ts)) === 0), 'slot still held');
});

// waitForSlot: one waiting for a slot is first in line; one arriving just as the slot frees waits behind it
// (it used to take the slot, and the one that had waited was refused: CI run #191)
test('waiting for a slot: first come, first served; a reconnect never waits in line', async () => {
  const ch = n => `${prov.base}/live/${USER}/${PASS}/${n}.ts`;
  const open = (n, sid, signal) => fetch(`${px.base}/stream?url=${q(ch(n))}&max=1&sid=${sid}`, { signal });
  const acA = new AbortController(), acB = new AbortController(), acC = new AbortController();
  const a = await open(1, 'queueAAAA01', acA.signal);
  await a.body.getReader().read();
  // B asks while A holds the only slot: it waits
  let bAt = 0;
  const b = open(2, 'queueBBBB01', acB.signal).then(r => { bAt = Date.now(); return r; });
  await new Promise(r => setTimeout(r, 300));
  assert.equal(bAt, 0, 'B waits');
  // A reconnects (its play still holds the slot): straight through, not behind B
  const a2 = await open(1, 'queueAAAA01', acA.signal);
  assert.equal(a2.status, 200, 'a reconnect takes no new slot');
  assert.equal(bAt, 0, 'B still waits');
  // A stops; C asks the moment the slot is free: B, who waited, gets it
  acA.abort();
  await waitFor(async () => (await inUse(ch(1))) === 0 || bAt > 0);
  const c = open(3, 'queueCCCC01', acC.signal);
  const rb = await b;
  assert.equal(rb.status, 200, 'B gets the slot');
  const rc = await c;
  assert.equal(rc.status, 429, 'C, who came later, is refused after its wait');
  acB.abort(); acC.abort();
  assert.ok(await waitFor(async () => (await inUse(ch(1))) === 0));
});

// Security review 2026-12-18, F4: one playback id held several channels while the count said one
test('one playback id is one channel: another channel under it ends the first, and the proxy’s own ids are refused', async () => {
  const ch = n => `${prov.base}/live/${USER}/${PASS}/${n}.ts`;
  const acs = [];
  const open = async (n, sid) => {
    const ac = new AbortController(); acs.push(ac);
    const r = await fetch(`${px.base}/stream?url=${q(ch(n))}&max=1&sid=${sid}`, { signal: ac.signal });
    if (r.status === 200) await r.body.getReader().read();
    else await r.text();
    return r;
  };
  try {
    assert.equal((await open(1, 'reusedSid001')).status, 200);
    assert.equal((await open(2, 'reusedSid001')).status, 200);
    assert.equal((await open(3, 'reusedSid001')).status, 200);
    assert.ok(await waitFor(() => prov.open.size === 1), `provider connections: ${prov.open.size}, counted: ${await inUse(ch(1))}`);
    assert.equal(await inUse(ch(1)), 1);
    // ids of the proxy's own plays (a recording, a rewind copy, the tuner…) are never a screen's
    for (const sid of ['rec-0123456789', 'ts-abcdefgh12', 'plex-abcdefgh', 'hub-12345678', 'anon-12345678']) {
      const r = await open(4, sid);
      assert.equal(r.status, 429, `${sid} rode the slot`);
    }
  } finally {
    for (const ac of acs) ac.abort();
    await release('reusedSid001');
  }
  assert.ok(await waitFor(async () => (await inUse(ch(1))) === 0), 'slot still held');
});

test('release needs POST and ignores bad ids', async () => {
  assert.equal((await fetch(`${px.base}/streams/release?sid=playbackAAAA`)).status, 405);
  assert.equal((await release('x')).status, 204);
});

test('crash log masks logins', () => {
  px.logCrash('test', new Error(`failed http://h.example/${USER}/${PASS}/123.ts?token=secret`));
  const log = fs.readFileSync(path.join(process.env.DATA_DIR, 'crash.log'), 'utf8');
  assert.ok(!log.includes(USER) && !log.includes(PASS) && !log.includes('secret'), log);
  assert.match(log, /h\.example\/…\/123\.ts/);
});

test('log lines keep every part, with logins masked', () => {
  const lines = [];
  const orig = { log: console.log, error: console.error };
  console.log = console.error = (...a) => lines.push(a.slice(1).join(' '));
  try {
    px.log('[STREAM]', `http://h.example/live/${USER}/${PASS}/123.ts`);
    px.log('[STREAM]', `http://h.example/hlsr/tok123/${USER}/${PASS}/77/8/9.ts`);
    px.logErr('[ADMIN] stopped', 'KMGH ABC', 'on', 'Chrome on Android phone');
  } finally { Object.assign(console, orig); }
  assert.equal(lines[0], '[STREAM] http://h.example/…/123.ts');
  assert.equal(lines[1], '[STREAM] http://h.example/…/9.ts', 'every link form: only the last part');
  assert.equal(lines[2], '[ADMIN] stopped KMGH ABC on Chrome on Android phone');
});
