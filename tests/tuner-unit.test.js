// tuner.js on its own, with stand-ins for the proxy: channel numbers that never move, the 500 cap, kids' rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('stream');
const fs = require('fs');
const path = require('path');
const { createTuner, plainName } = require('../tuner');
const { tempDataDir } = require('./helpers');

function make({ text, people = {}, allowed = () => true, dataDir = tempDataDir(), favourites = [] }) {
  const state = { text };
  const tuner = createTuner({
    dataDir,
    savedLogins: () => [{ mode: 'm3u', name: 'Test', url: 'http://p.example/list.m3u' }],
    loginId: () => 'p.example|',
    playlistUrlOf: l => l.url,
    guideUrlOf: () => '',
    fetchRemote: (url, onResponse) => {
      const r = Readable.from([state.text]);
      r.statusCode = 200;
      setImmediate(() => onResponse(r));
      return { cancel() {} };
    },
    getGuide: async () => ({ channel: () => [], descs: () => [] }),
    favouritesOf: () => favourites,
    personOf: id => people[id] || null,
    kidGuard: { allowed: async (person, link) => allowed(link) },
    streams: {},
    endStreams: () => 0,
    writePrivate: (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); },
    log() {}, logErr() {},
  });
  return { tuner, state, dataDir };
}
const list = names => '#EXTM3U\n' + names.map(([name, id, chno]) =>
  `#EXTINF:-1 group-title="Locals"${chno ? ` tvg-chno="${chno}"` : ''},${name}\nhttp://p.example/live/u/p/${id}.ts`).join('\n') + '\n';

test('a channel keeps its number when the provider reorders, adds or drops channels', async () => {
  const dataDir = tempDataDir();
  let { tuner } = make({ text: list([['A', 1], ['B', 2], ['C', 3, '5']]), dataDir });
  tuner.update({ enabled: true, login: '', profile: '', categories: ['Locals'] }, () => false);
  const first = Object.fromEntries((await tuner.lineup()).lineup.map(c => [c.name, c.number]));
  assert.deepEqual(first, { A: 10000, B: 10001, C: 5 });
  // a new list (a fresh tuner, as after a restart): reordered, B gone, D new
  ({ tuner } = make({ text: list([['D', 4], ['C', 3, '5'], ['A', 1]]), dataDir }));
  const second = Object.fromEntries((await tuner.lineup()).lineup.map(c => [c.name, c.number]));
  assert.deepEqual(second, { A: 10000, C: 5, D: 10002 }, 'A and C keep theirs; D takes the next free number (B’s 10001 stays reserved for B)');
});

test('at most 500 channels; the rest are counted as left out', async () => {
  const many = Array.from({ length: 520 }, (_, i) => [`Ch ${i}`, i + 1]);
  const { tuner } = make({ text: list(many) });
  tuner.update({ enabled: true, login: '', profile: '', categories: ['Locals'] }, () => false);
  const v = await tuner.lineup();
  assert.equal(v.lineup.length, 500);
  assert.equal(v.leftOut.cap, 20);
});

test('favourites go in first when the categories fill the cap', async () => {
  const many = Array.from({ length: 520 }, (_, i) => [`Ch ${i}`, i + 1]);
  const text = list(many) + '#EXTINF:-1 group-title="US Locals",KMGH ABC\nhttp://p.example/live/u/p/9001.ts\n';
  const { tuner } = make({ text, favourites: ['p.example/live/9001'] });
  tuner.update({ enabled: true, login: '', profile: '', categories: ['Locals'] }, () => false);
  const v = await tuner.lineup();
  assert.equal(v.lineup.length, 500);
  assert.ok(v.lineup.some(c => c.name === 'KMGH ABC'), 'the favourite is in, though it comes last in the provider’s list');
  assert.equal(v.leftOut.cap, 21);
});

test('a kid’s profile as the source: only channels its rules allow', async () => {
  const { tuner } = make({
    text: list([['Cartoons', 1], ['Late Movie', 2]]),
    people: { kid0000001: { id: 'kid0000001', name: 'Kid', kids: true, allow: ['Locals'] } },
    allowed: link => link.endsWith('/1.ts'),
  });
  tuner.update({ enabled: true, login: '', profile: 'kid0000001', categories: ['Locals'] }, id => id === 'kid0000001');
  const v = await tuner.lineup();
  assert.deepEqual(v.lineup.map(c => c.name), ['Cartoons']);
  assert.equal(v.leftOut.kids, 1);
});

test('channel names lose their quality tags the way the player shows them', () => {
  assert.equal(plainName('KMGH ABC ᴴᴰ'), 'KMGH ABC');
  assert.equal(plainName('US: KUSA NBC (1080p)'), 'US: KUSA NBC');
  assert.equal(plainName('Sky Sports Main Event FHD 50FPS'), 'Sky Sports Main Event');
  assert.equal(plainName('HD'), 'HD', 'a name that is only a tag stays');
});

test('logo links for Plex: never one holding a login, user:pass@, this machine or a private address', () => {
  const { plexLogoLink } = require('../tuner');
  const logins = [{ user: 'alice99', pass: 's3cr/et' }];
  const ok = link => plexLogoLink(link, { logins });
  assert.equal(ok('https://logos.example/kmgh.png'), 'https://logos.example/kmgh.png');
  assert.equal(ok('http://p.example:8080/images/abc.png?w=1'), 'http://p.example:8080/images/abc.png?w=1');
  for (const bad of [
    'http://p.example/images/alice99/kmgh.png',
    'http://p.example/logo.png?password=s3cr%2Fet',
    'http://p.example/s3cr/et/logo.png',
    'http://bob:pw@p.example/logo.png',
    'http://127.0.0.1:5004/logo/1', 'http://localhost/logo.png', 'http://tv.localhost/a.png',
    'http://192.168.1.5/a.png', 'http://[::1]/a.png', 'http://10.0.0.2/a.png',
    'javascript:alert(1)', 'data:image/png;base64,AAAA', 'not a link', '',
  ]) assert.equal(ok(bad), '', bad);
  assert.equal(plexLogoLink('http://192.168.1.5/a.png', { logins, allowPrivate: true }), 'http://192.168.1.5/a.png');
});
