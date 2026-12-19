// Parental controls (kids.js + server.js): a kid's profile plays and records only channels in its allowed
// categories, whatever the page asks for; an adult's PIN opens everything for a sitting.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, follow } = require('./helpers');
const { isAdult, chanKey, parsePlaylist, playerKey } = require('../kids');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px;
test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN, ADMIN_PIN, RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

async function signIn() {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = async (c, p) => (await fetch(px.base + p, { headers: { Cookie: c } })).json();
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: body ? JSON.stringify(body) : undefined });
const link = n => `${prov.base}/live/${USER}/${PASS}/${n}.ts`;
// Ask for a channel; close it at once (the fake provider keeps live channels open)
async function play(c, n, sid = 'kidtest' + n + Math.random().toString(36).slice(2, 8)) {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(link(n))}&max=2&sid=${sid}`, { headers: { Cookie: c }, signal: ac.signal });
  ac.abort();
  return r.status;
}

test('helpers: adult names, channel keys, the playlist', () => {
  for (const s of ['XXX Hot', 'Adult | Movies', 'US: Adults', '18+ Channel', 'For Adults', 'PORN']) assert.ok(isAdult(s), s);
  for (const s of ['Kids', 'US Locals', 'XXL Sports', 'Middlesex']) assert.ok(!isAdult(s), s);
  assert.equal(chanKey('http://h:80/live/u/p/123.ts'), chanKey('http://h:80/live/u/p/123.m3u8'));
  const m = parsePlaylist('#EXTM3U\n#EXTINF:-1 tvg-id="a" group-title="Kids",Cartoons, Ltd\nhttp://h/live/u/p/7.ts\n');
  assert.deepEqual(m.get(chanKey('http://h/live/u/p/7.ts')), { group: 'Kids', name: 'Ltd' });
  // a channel's identity: provider, account, stream type and id
  assert.equal(chanKey('http://h/u/p/7.ts'), chanKey('http://h/live/u/p/7.ts'), 'no type: live');
  assert.notEqual(chanKey('http://h/movie/u/p/7.mkv'), chanKey('http://h/live/u/p/7.ts'), 'a movie isn’t live channel 7');
  assert.notEqual(chanKey('http://h/live/v/q/7.ts'), chanKey('http://h/live/u/p/7.ts'), 'another account');
  assert.notEqual(chanKey('http://g/live/u/p/7.ts'), chanKey('http://h/live/u/p/7.ts'), 'another provider');
  assert.notEqual(chanKey('http://h/live/u/p/7.ts?x=1'), chanKey('http://h/live/u/p/7.ts'));
});

let alex, robin, ids = {};
test('setup: Alex (admin), Dee (adult, PIN), Robin (kid: US Locals only); a saved login', async () => {
  alex = await signIn();
  alex = follow(await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: alex }, body: 'pin=' + ADMIN_PIN }), alex);
  assert.equal((await post(alex, '/people/save', { name: 'Alex', pin: '4321' })).status, 400, 'an admin’s PIN: 6 or more');
  ids.alex = (await (await post(alex, '/people/save', { name: 'Alex', pin: '432100' })).json()).person.id;
  ids.dee = (await (await post(alex, '/people/save', { name: 'Dee', pin: '1234' })).json()).person.id;
  assert.equal((await post(alex, '/people/save', { name: 'Bad', kids: true, admin: true })).status, 400, 'a kid can’t be an admin');
  const k = await (await post(alex, '/people/save', { name: 'Robin', kids: true, allow: ['US Locals', 'US Locals', 7] })).json();
  ids.robin = k.person.id;
  assert.equal(k.person.kids, true);
  assert.deepEqual(k.person.allow, ['US Locals']);
  const r = await post(alex, '/settings', { crumbelton_profiles: { v: [{ mode: 'm3u', name: 'Home', url: prov.base + '/browser.m3u' }], t: Date.now() } });
  assert.equal(r.status, 200);
  ids.ann = (await (await post(alex, '/people/save', { name: 'Ann' })).json()).person.id;   // a grown-up without a PIN
  robin = await signIn();
  const pk = await post(robin, `/people/pick?id=${ids.robin}`, {});
  assert.equal(pk.status, 200);
  robin = follow(pk, robin);
  const me = await get(robin, '/me');
  assert.deepEqual([me.kids, me.limited], [true, true]);
});

test('a kid plays only allowed channels; HLS pieces only for an allowed playback', async () => {
  assert.equal(await play(robin, 1), 200, 'KMGH: US Locals');
  assert.equal(await play(robin, 3), 403, 'BBC News: UK | News');
  assert.equal(await play(robin, 99), 403, 'not in any list');
  const raw = await fetch(`${px.base}/stream?url=${q(link(3))}`, { headers: { Cookie: robin } });
  assert.equal(raw.status, 403, 'no sid, no max: not a way round');
  // an allowed playback's id doesn't open another channel's link
  const sid = 'kidreuse' + Math.random().toString(36).slice(2, 8);
  assert.equal(await play(robin, 1, sid), 200);
  const reuse = await fetch(`${px.base}/stream?url=${q(link(3))}&sid=${sid}`, { headers: { Cookie: robin } });
  assert.equal(reuse.status, 403, 'not a piece of a playlist the proxy served');
  assert.equal(await play(alex, 3), 200, 'adults are not limited');
});

test('an allowed channel’s number under another type or account isn’t allowed', async () => {
  const ask = async u => { const ac = new AbortController(); const r = await fetch(`${px.base}/stream?url=${q(u)}&max=2&sid=kidtype${Math.random().toString(36).slice(2, 8)}`, { headers: { Cookie: robin }, signal: ac.signal }); ac.abort(); return r.status; };
  assert.equal(await ask(`${prov.base}/movie/${USER}/${PASS}/1.mp4`), 403, 'movie 1');
  assert.equal(await ask(`${prov.base}/series/${USER}/${PASS}/1.mp4`), 403, 'series 1');
  assert.equal(await ask(`${prov.base}/live/someoneelse/theirpass/1.ts`), 403, 'another account’s 1');
});

test('when a kid’s categories change, a channel no longer allowed stops at once', async () => {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(link(1))}&max=2&sid=kidrecheck01`, { headers: { Cookie: robin }, signal: ac.signal });
  assert.equal(r.status, 200);
  const reader = r.body.getReader();
  await reader.read();
  const ended = (async () => { try { while (!(await reader.read()).done); } catch (e) {} return true; })();
  assert.equal((await post(alex, `/people/save?id=${ids.robin}`, { name: 'Robin', kids: true, allow: ['UK | News'] })).status, 200);
  assert.equal(await Promise.race([ended, new Promise(res => setTimeout(() => res(false), 3000))]), true, 'the stream was cut');
  assert.equal(await play(robin, 1), 403);
  assert.equal((await post(alex, `/people/save?id=${ids.robin}`, { name: 'Robin', kids: true, allow: ['US Locals'] })).status, 200);
  assert.equal(await play(robin, 1), 200);
  ac.abort();
});

test('a kid can’t record a channel outside the list', async () => {
  const s = Math.floor(Date.now() / 1000) + 7200;
  const r = await post(robin, '/recordings', { url: link(3), ch: 'BBC News', title: 'Later', s, e: s + 1800 });
  assert.equal(r.status, 403);
  const ok = await post(robin, '/recordings', { url: link(1), ch: 'KMGH ABC', title: 'Later', s, e: s + 1800 });
  assert.ok(ok.status === 200 || ok.status === 201, String(ok.status));
  assert.equal((await post(robin, '/recordings/series', { url: link(3), ch: 'BBC News', title: 'X', guide: { xmltv: prov.base + '/xmltv.php', id: 'bbc.uk' } })).status, 403);
});

test('a channel blocked on a kid’s profile is refused inside an allowed category, and a playing one stops', async () => {
  const key = playerKey(link(1));
  assert.equal(key, new URL(prov.base).host + '/live/1', 'the player’s key: host/type/id');
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(link(1))}&max=2&sid=kidblock0001`, { headers: { Cookie: robin }, signal: ac.signal });
  assert.equal(r.status, 200);
  const reader = r.body.getReader();
  await reader.read();
  const ended = (async () => { try { while (!(await reader.read()).done); } catch (e) {} return true; })();
  const saved = await (await post(alex, `/people/save?id=${ids.robin}`, { name: 'Robin', kids: true, allow: ['US Locals'], block: [key, key, 5, 'x'.repeat(400)] })).json();
  assert.deepEqual(saved.person.block, [key, 'x'.repeat(300)], 'strings only, no repeats, cut to 300');
  assert.equal(await Promise.race([ended, new Promise(res => setTimeout(() => res(false), 3000))]), true, 'the playing channel was cut');
  assert.equal(await play(robin, 1), 403, 'blocked');
  assert.equal(await play(robin, 2), 200, 'the rest of the category still plays');
  const s = Math.floor(Date.now() / 1000) + 9000;
  assert.equal((await post(robin, '/recordings', { url: link(1), ch: 'KMGH ABC', title: 'Blocked', s, e: s + 1800 })).status, 403, 'can’t record it either');
  const me = (await get(robin, '/people')).list.find(p => p.id === ids.robin);
  assert.deepEqual(me.block, [key, 'x'.repeat(300)], 'the page gets the list to hide it');
  assert.equal(await play(alex, 1), 200, 'only the kid’s profile');
  await post(alex, `/people/save?id=${ids.robin}`, { name: 'Robin', kids: true, allow: ['US Locals'], block: [] });
  assert.equal(await play(robin, 1), 200, 'unblocked');
  ac.abort();
});

test('an adult’s PIN opens everything for the sitting; ending it limits again', async () => {
  assert.equal((await post(robin, '/people/override', { pin: '0000' })).status, 401);
  assert.equal((await post(robin, '/people/override', { pin: PIN })).status, 401, 'the house PIN is not a grown-up’s PIN');
  const ov = await post(robin, '/people/override', { pin: '1234' });
  assert.equal(ov.status, 200, 'Dee’s PIN');
  robin = follow(ov, robin);
  assert.equal((await get(robin, '/me')).limited, false);
  assert.equal(await play(robin, 3), 200);
  await post(robin, '/people/override/end');
  assert.equal((await get(robin, '/me')).limited, true);
  assert.equal(await play(robin, 3), 403);
  const ov2 = await post(robin, '/people/override', { pin: ADMIN_PIN });
  assert.equal(ov2.status, 200, 'the admin PIN works too');
  robin = follow(ov2, robin);
  await post(robin, '/people/override/end');
  assert.equal((await post(alex, '/people/override', { pin: '1234' })).status, 400, 'only on a kid’s profile');
});

test('a kid’s screen stays limited: leaving, or a grown-up’s profile without a PIN, needs a grown-up’s PIN', async () => {
  assert.equal((await post(robin, '/people/leave')).status, 200);
  assert.deepEqual([(await get(robin, '/me')).person, (await get(robin, '/me')).limited], [null, true], 'left, still limited');
  assert.equal(await play(robin, 3), 403);
  const noPin = await post(robin, `/people/pick?id=${ids.ann}`, {});
  assert.equal(noPin.status, 401);
  assert.equal((await noPin.json()).adultPin, true);
  assert.equal((await post(robin, `/people/pick?id=${ids.ann}`, { pin: '0000' })).status, 401);
  assert.equal(await play(robin, 3), 403);
  const ok = await post(robin, `/people/pick?id=${ids.ann}`, { pin: '1234' });   // Dee's PIN: a grown-up's
  assert.equal(ok.status, 200);
  robin = follow(ok, robin);
  assert.equal((await get(robin, '/me')).limited, false);
  assert.equal(await play(robin, 3), 200, 'now Ann: not limited');
  // another screen picking Ann (never a kid's) needs no PIN
  const other = await signIn();
  assert.equal((await post(other, `/people/pick?id=${ids.ann}`, {})).status, 200);
});

// Security review 2026-12-18, F5: a blocked channel played through another form of its link (no live/, LIVE/)
test('a blocked channel stays blocked in every form of its link; its neighbours still play', async () => {
  const { PassThrough } = require('stream');
  const { createKidGuard, blockId } = require('../kids');
  const H = 'prov.example:8080';
  const list = `#EXTM3U\n#EXTINF:-1 group-title="Kids",Cartoons\nhttp://${H}/live/realu/realp/1.ts\n` +
    `#EXTINF:-1 group-title="Kids",Scary Show\nhttp://${H}/live/realu/realp/2.ts\n`;
  const guard = createKidGuard({
    savedLogins: () => [{ mode: 'xtream', url: 'http://' + H, user: 'realu', pass: 'realp' }],
    fetchRemote: (url, ok) => { const r = new PassThrough(); r.statusCode = 200; setImmediate(() => { ok(r); r.end(list); }); return { cancel() {} }; },
    log() {}, logErr() {},
  });
  const kid = { kids: true, allow: ['Kids'], block: [`${H}/live/2`] };   // the player's key for "Scary Show"
  for (const form of ['live/realu/realp/2.ts', 'realu/realp/2.ts', 'LIVE/realu/realp/2.ts', 'Live/realu/realp/2.m3u8', 'live/realu/realp/2'])
    assert.equal(await guard.allowed(kid, `http://${H}/${form}`), false, form);
  for (const form of ['live/realu/realp/1.ts', 'realu/realp/1.ts'])
    assert.equal(await guard.allowed(kid, `http://${H}/${form}`), true, form);
  assert.equal(blockId('PROV.example:8080/2'), blockId(`http://${H}/live/realu/realp/2.ts`));
  assert.notEqual(blockId(`${H}/movie/2`), blockId(`${H}/live/2`), 'a movie with the same number is another channel');
});
