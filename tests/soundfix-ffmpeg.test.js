// Dolby Digital sound through the proxy (soundfix.js, docs/design/nbc-sound.md), end to end: the fake provider sends
// H.264 + AC-3 (tests/fixtures/ts/ac3.ts, like the NBC locals). With SOUND_FIX=auto and a screen asking for AAC, the
// stream comes out with AAC sound, on the plain stream and through the rewind copy; ffmpeg ends with the viewer.
// The tests that need ffmpeg skip when it isn't installed (the PC); the Docker image and GitHub's runner have it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeProvider, loadProxy, q, waitFor } = require('./helpers');
const { readTables } = require('../soundfix');
const { readConfig, configProblem } = require('../config');

const hasFfmpeg = (() => { try { return spawnSync('ffmpeg', ['-version']).status === 0; } catch (e) { return false; } })();
const needs = hasFfmpeg ? {} : { skip: 'ffmpeg is not installed here' };
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'ac3.ts'));

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ SOUND_FIX: 'auto' }); await px.soundFix.ready(); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const link = () => `${prov.base}/vid/ac3.ts`;
// Read a stream until its tables are known (or `want` bytes arrived), then stop it
async function readStart(url, want = 0) {
  const ac = new AbortController();
  const r = await fetch(url, { signal: ac.signal });
  const reader = r.body.getReader(), parts = [];
  let n = 0, t = { done: false };
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
    t = readTables(Buffer.concat(parts));
    if (t.done && n >= want) break;
  }
  ac.abort();
  return { status: r.status, bytes: Buffer.concat(parts), tables: t };
}
const sound = async () => (await (await fetch(`${px.base}/watching`)).json()).sound;

test('SOUND_FIX is off unless set; any other value stops the start', () => {
  assert.equal(readConfig({}, __dirname).SOUND_FIX, 'off');
  assert.equal(configProblem(readConfig({ SOUND_FIX: 'auto' }, __dirname)), '');
  assert.match(configProblem(readConfig({ SOUND_FIX: 'yes' }, __dirname)), /SOUND_FIX must be off or auto/);
});

test('a screen that can play Dolby Digital (no aac=1) gets the channel untouched', async () => {
  const r = await readStart(`${px.base}/stream?url=${q(link())}&max=2&sid=sfplain0123456789abc&ch=NBC`, 64 * 1024);
  assert.equal(r.status, 200);
  assert.equal(r.tables.audio, 0x81, 'still AC-3');
  assert.ok(r.bytes.equals(FIXTURE.subarray(0, r.bytes.length)), 'byte for byte');
});

test('the Admin status says whether ffmpeg is there', async () => {
  const s = await sound();
  assert.equal(s.mode, 'auto');
  if (hasFfmpeg) assert.match(s.ffmpeg, /^ffmpeg version/);
  else assert.equal(s.problem, 'ffmpeg is not installed');
});

test('without ffmpeg, aac=1 still plays the channel as before (picture, original sound)', { skip: hasFfmpeg ? 'ffmpeg is installed' : false }, async () => {
  const r = await readStart(`${px.base}/stream?url=${q(link())}&max=2&sid=sfnoff0123456789abcd&aac=1&ch=NBC`, 64 * 1024);
  assert.equal(r.status, 200);
  assert.ok(r.bytes.equals(FIXTURE.subarray(0, r.bytes.length)));
});

test('aac=1: the sound arrives as AAC, the picture is still H.264, and ffmpeg ends with the viewer', needs, async () => {
  const r = await readStart(`${px.base}/stream?url=${q(link())}&max=2&sid=sfaac00123456789abcd&aac=1&ch=NBC`, 64 * 1024);
  assert.equal(r.status, 200);
  assert.equal(r.tables.audio, 0x0f, 'AAC (ADTS)');
  assert.ok(r.bytes.includes(Buffer.from([0x1b])), 'H.264 in the tables');
  assert.ok(await waitFor(async () => (await sound()).active === 0), 'no ffmpeg left running');
  assert.ok((await sound()).total >= 1);
});

test('through the rewind copy: the live stream and the kept pieces have AAC sound', needs, async () => {
  const TS = 'sfts0123456789abcdef';
  const live = readStart(`${px.base}/stream?url=${q(link())}&max=2&sid=sfts10123456789abcde&ts=${TS}&aac=1&ch=NBC`, 64 * 1024);
  const piece = await waitFor(async () => {
    const r = await fetch(`${px.base}/timeshift/piece?ts=${TS}&n=0`);
    return r.ok && Buffer.from(await r.arrayBuffer());
  }, 15000);
  const r = await live;
  assert.equal(r.tables.audio, 0x0f);
  assert.ok(piece, 'a piece was kept');
  assert.equal(readTables(piece).audio, 0x0f, 'the kept piece has AAC sound');
  await fetch(`${px.base}/timeshift/end?ts=${TS}`, { method: 'POST' });
  assert.ok(await waitFor(async () => (await sound()).active === 0, 10000), 'no ffmpeg left running');
});
