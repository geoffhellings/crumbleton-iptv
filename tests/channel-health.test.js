// Channel health (health.js, ROADMAP stage 5): sitting summaries from the player, kept per channel copy in
// DATA_DIR/channel-health.json, shared by the household. Only valid keys (never a link), bounded, aged out,
// older sittings count less; signed-in screens only; reset one (anyone) or all (managers only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createHealth, validKey, MAX_KEYS, MAX_SITTINGS } = require('../health');
const { loadProxy, tempDataDir, follow } = require('./helpers');

const KEY = 'tv.example.com:8080/live/101', KEY2 = 'tv.example.com:8080/live/102';
const good = { startMs: 1800, watchedSecs: 1200, stalls: 0, reconnects: 0, failed: false, height: 1080, kbps: 6000 };

function unit(opts = {}) {
  const dir = tempDataDir();
  let t = opts.t || Date.UTC(2026, 11, 17);
  const writes = [];
  const h = createHealth({ dataDir: dir, now: () => t, writePrivate: (f, s) => { writes.push(f); fs.writeFileSync(f, s); } });
  return { h, dir, writes, at: v => { t = v; }, now: () => t };
}

test('keys: host + stream id or a hash; never a link or a login', () => {
  for (const k of ['tv.example.com/101', 'tv.example.com:8080/live/101', '[::1]:80/live/7', 'h:' + 'a'.repeat(32)]) assert.ok(validKey(k), k);
  for (const k of ['http://tv.example.com/live/u/p/101.ts', 'tv.example.com/live/user/pass/101', 'h:abc', '', 'tv.example.com/', 'a b/1', 'x'.repeat(120) + '/1', null, 5])
    assert.ok(!validKey(k), String(k));
  const { h } = unit();
  assert.equal(h.note('http://x/live/u/p/1.ts', good, 's').code, 400);
  assert.equal(h.note(KEY, { watchedSecs: 30 }, 's').code, 400, 'no picture and no failure: nothing to note');
});

test('a clean copy scores 100; failures and trouble lower it; recent sittings count more; screens told apart', () => {
  const { h, at, now } = unit();
  const t0 = now();
  for (let i = 0; i < 3; i++) h.note(KEY, good, 'screen-a');
  let s = h.summary(KEY);
  assert.equal(s.sittings, 3);
  assert.equal(s.score, 100);
  assert.equal(s.startMs, 1800);
  assert.equal(s.height, 1080);
  assert.equal(s.screens, 1);
  assert.equal(s.troubledScreens, 0);
  // Two failures on two screens: the score drops, both screens had trouble
  h.note(KEY, { failed: true, watchedSecs: 20, reconnects: 3 }, 'screen-a');
  h.note(KEY, { failed: true, watchedSecs: 20, reconnects: 3 }, 'screen-b');
  s = h.summary(KEY);
  assert.equal(s.fails, 2);
  assert.ok(s.score < 50, `score ${s.score}`);
  assert.equal(s.troubledScreens, 2);
  assert.equal(s.lastFail, t0);
  // Three weeks on, three clean sittings: the old failures count for much less
  at(t0 + 21 * 864e5);
  for (let i = 0; i < 3; i++) h.note(KEY, good, 'screen-a');
  const later = h.summary(KEY);
  assert.ok(later.score > 80, `recovered to ${later.score}`);
  // Stalls during a sitting lower it a little (per hour watched)
  h.note(KEY2, Object.assign({}, good, { stalls: 4, watchedSecs: 3600 }), 'screen-a');
  assert.equal(h.summary(KEY2).score, 50);
});

test('load times: the newest five; giving up while it loads counts as a wait, not a failure; no picture times in a row', () => {
  const dir = tempDataDir();
  const h = createHealth({ dataDir: dir, writePrivate: (f, t) => fs.writeFileSync(f, t) });
  const K1 = 'tv.example/1', K2 = 'tv.example/2', K3 = 'tv.example/3';
  const at = ms => ({ startMs: ms, watchedSecs: 60 });
  for (const ms of [19000, 2000, 3000, 14000, 2500, 4000]) h.note(K1, at(ms), 's');
  let x = h.summary(K1);
  assert.deepEqual([x.loads, x.loadMin, x.loadMs, x.loadMax, x.noLoadRow, x.gaveUp], [5, 2000, 3000, 14000, 0, false], 'the oldest (19 s) no longer counts');
  // left too soon: nothing learned; left after 9 s: a wait of at least 9 s that doesn't touch the score
  assert.equal(h.note(K2, { gaveUpMs: 7999 }, 's').code, 400);
  assert.equal(h.note(K2, { gaveUpMs: 'x' }, 's').code, 400);
  x = h.note(K2, { gaveUpMs: 9000 }, 's').health;
  assert.deepEqual([x.loads, x.loadMs, x.gaveUp, x.noLoadRow, x.fails, x.score], [1, 9000, true, 0, 0, 75]);
  x = h.note(K2, at(2000), 's').health;
  assert.deepEqual([x.score, x.gaveUp, x.sittings], [100, false, 2]);
  // no picture: a failure, or 20 s and more of nothing; a picture ends the run; failing after it played isn't "didn't load"
  assert.equal(h.note(K3, { failed: true }, 's').health.noLoadRow, 1);
  assert.equal(h.note(K3, { gaveUpMs: 60000 }, 's').health.noLoadRow, 2);
  assert.equal(h.note(K3, { failed: true, startMs: 3000, watchedSecs: 40 }, 's').health.noLoadRow, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bounded: sittings per channel, channels in all, 30 days; saved privately and read back', () => {
  const { h, dir, at, now, writes } = unit();
  const t0 = now();
  for (let i = 0; i < MAX_SITTINGS + 5; i++) { at(t0 + i * 1000); h.note(KEY, good, 's' + (i % 50)); }
  assert.equal(h.summary(KEY).sittings, MAX_SITTINGS);
  for (let i = 0; i < MAX_KEYS + 3; i++) { at(t0 + 100000 + i * 1000); h.note(`host${i}.example.com/${i}`, good, 'k' + (i % 50)); }
  const all = h.all();
  assert.equal(Object.keys(all).length, MAX_KEYS);
  assert.ok(!all[KEY], 'the oldest-updated channel went first');
  assert.ok(!all['host0.example.com/0'] && all[`host${MAX_KEYS + 2}.example.com/${MAX_KEYS + 2}`]);
  h.flush();
  assert.ok(writes.length >= 1);
  const file = path.join(dir, 'channel-health.json');
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /http|screen|s0|k0/, 'no links, and screens only as hashes');
  const again = createHealth({ dataDir: dir, now: () => t0 + 200000, writePrivate: () => {} });
  assert.equal(Object.keys(again.all()).length, MAX_KEYS);
  // 31 days later everything has aged out
  const aged = createHealth({ dataDir: dir, now: () => t0 + 31 * 864e5 + 3e6, writePrivate: () => {} });
  assert.deepEqual(aged.all(), {});
  // A damaged file is set aside, not fatal
  fs.writeFileSync(file, '{not json');
  const fresh = createHealth({ dataDir: dir, writePrivate: () => {} });
  assert.deepEqual(fresh.all(), {});
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('channel-health.json.bad-')));
});

test('one screen can send only so many reports', () => {
  const { h } = unit();
  for (let i = 0; i < 60; i++) assert.ok(!h.note(KEY, good, 'busy').error);
  assert.equal(h.note(KEY, good, 'busy').code, 429);
  assert.ok(!h.note(KEY, good, 'other').error);
});

// Through the proxy
const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let px;
test.before(async () => { px = await loadProxy({ PIN, ADMIN_PIN }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); });
async function signIn() {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
}
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: body === undefined ? undefined : JSON.stringify(body) });

test('routes: signed-in screens report and read; reset one; only managers reset all; /health stays the uptime check', async () => {
  assert.equal((await fetch(px.base + '/channel-health')).status, 401);
  assert.equal((await fetch(px.base + '/channel-health', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: KEY }) })).status, 401);
  const a = await signIn();
  let r = await post(a, '/channel-health', Object.assign({ key: KEY }, good));
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.key, KEY);
  assert.equal(d.health.score, 100);
  r = await post(a, '/channel-health', Object.assign({ key: 'http://x/live/u/p/1.ts' }, good));
  assert.equal(r.status, 400);
  await post(a, '/channel-health', Object.assign({ key: KEY2 }, good));
  const all = await (await fetch(px.base + '/channel-health', { headers: { Cookie: a } })).json();
  assert.deepEqual(Object.keys(all.channels).sort(), [KEY, KEY2]);
  assert.equal(all.canResetAll, false);
  // anyone signed in resets one channel
  assert.equal((await post(a, '/channel-health/reset?key=' + encodeURIComponent(KEY))).status, 200);
  assert.deepEqual(Object.keys((await (await fetch(px.base + '/channel-health', { headers: { Cookie: a } })).json()).channels), [KEY2]);
  // all of them: managers only
  assert.equal((await post(a, '/channel-health/reset-all')).status, 403);
  const admin = follow(await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: a }, body: 'pin=' + ADMIN_PIN }), a);
  assert.equal((await (await fetch(px.base + '/channel-health', { headers: { Cookie: admin } })).json()).canResetAll, true);
  r = await post(admin, '/channel-health/reset-all');
  assert.equal(r.status, 200);
  assert.deepEqual((await (await fetch(px.base + '/channel-health', { headers: { Cookie: admin } })).json()).channels, {});
  // the public uptime check is unchanged
  const up = await (await fetch(px.base + '/health')).json();
  assert.equal(up.status, 'ok');
});
