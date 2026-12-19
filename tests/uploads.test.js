// Uploaded M3U playlists (uploads.js) and M3U link logins: only an admin uploads, the file is kept sealed, every
// screen gets stand-ins for the login in its links (and in an M3U link), and parental controls and the Plex tuner
// read the stored file. The provider is the fake one; never the real account.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, follow, waitFor } = require('./helpers');
const { createUploads, loginIn, uploadIdOf } = require('../uploads');
const { createVault } = require('../vault');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px, dataDir, admin, viewer, link, tunerBase;
const form = (body, headers = {}) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body });
async function signIn() { return (await fetch(`${px.base}/login`, form('pin=' + PIN))).headers.getSetCookie()[0].split(';')[0]; }
const get = (c, p, headers = {}) => fetch(px.base + p, { headers: { Cookie: c, ...headers } });
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: body ? JSON.stringify(body) : undefined });
const upload = (c, body, headers = {}) => fetch(`${px.base}/playlists/upload?name=${q('My list.m3u')}`,
  { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: c, ...headers }, body });
const live = n => `${prov.base}/live/${USER}/${PASS}/${n}.ts`;
const fileText = () => [
  `#EXTM3U url-tvg="${prov.base}/tuner/xmltv.php"`,
  '#EXTINF:-1 tvg-id="kmgh.us" group-title="US Locals",KMGH ABC', live(1),
  '#EXTINF:-1 tvg-id="kusa.us" group-title="US Locals",KUSA NBC', live(2),
  '#EXTINF:-1 tvg-id="bbc.uk" group-title="UK | News",BBC News', live(3),
].join('\n') + '\n';
async function playStatus(c, url, sid) {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(url)}&max=2&sid=${sid}`, { headers: { Cookie: c }, signal: ac.signal });
  ac.abort();
  await fetch(`${px.base}/streams/release?sid=${sid}`, { method: 'POST', headers: { Cookie: c } });
  return r.status;
}

test.before(async () => {
  prov = await fakeProvider();
  dataDir = tempDataDir();
  px = await loadProxy({ PIN, ADMIN_PIN, DATA_DIR: dataDir, RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0', TUNER_PORT: '0' });
  await new Promise(r => px.tunerServer.listen(0, '127.0.0.1', r));
  tunerBase = `http://127.0.0.1:${px.tunerServer.address().port}`;
  admin = await signIn();
  admin = follow(await fetch(`${px.base}/admin/unlock`, form('pin=' + ADMIN_PIN, { Cookie: admin })), admin);
  viewer = await signIn();
});
test.after(() => {
  px.getRecorder().shutdown();
  for (const s of [px.server, px.tunerServer, prov]) { s.close(); s.closeAllConnections(); }
});

test('finding the login in a playlist’s links', () => {
  assert.deepEqual(loginIn(`#EXTM3U\n#EXTINF:-1,A\nhttp://h.tv:8080/live/u%40x/p%2F1/12.ts\n#EXTINF:-1,B\nhttp://h.tv:8080/u%40x/p%2F1/13\n`),
    { host: 'h.tv:8080', user: 'u@x', pass: 'p/1' });
  assert.deepEqual(loginIn('http://h/get.php?username=a&password=b&type=m3u_plus'), { host: 'h', user: 'a', pass: 'b' });
  assert.equal(loginIn('#EXTM3U\n#EXTINF:-1,A\nhttps://cdn.example/hls/stream.m3u8?token=abc\n'), null);
  assert.equal(uploadIdOf('upload:' + 'a'.repeat(32)), 'a'.repeat(32));
  for (const bad of ['upload:abc', 'upload:' + 'A'.repeat(32), 'upload:../' + 'a'.repeat(29), ' upload:' + 'a'.repeat(32)]) assert.equal(uploadIdOf(bad), null, bad);
});

test('only an admin, from this website, may upload; a file must be a playlist and not too big', async () => {
  assert.equal((await upload(viewer, fileText())).status, 403, 'not an admin');
  assert.equal((await upload(admin, fileText(), { 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'another website');
  assert.equal((await fetch(`${px.base}/playlists/upload`, { method: 'POST', body: fileText() })).status, 401, 'not signed in');
  assert.equal((await fetch(`${px.base}/playlists/upload`, { headers: { Cookie: admin } })).status, 405, 'GET');
  for (const [body, why] of [['<html>hello</html>', 'not a playlist'], ['#EXTM3U\n', 'no channels'], ['#EXTM3U\n#EXTINF:-1,A\nrtmp://x/y\n', 'no http links'], ['', 'empty']]) {
    const r = await upload(admin, body);
    assert.equal(r.status, 400, why);
    assert.match((await r.json()).error, /playlist|channel/i, why);
  }
  const big = Buffer.alloc(require('../uploads').MAX_BYTES + 10, 0x20);
  const r = await upload(admin, big).catch(e => ({ status: 'reset', e }));
  assert.ok(r.status === 413 || r.status === 'reset', String(r.status));
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'playlists')), [], 'nothing kept from refused uploads');
});

test('an uploaded playlist is kept sealed; screens get stand-ins for the login in its links, and channels play', async () => {
  const r = await upload(admin, '\uFEFF' + fileText());
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.match(d.link, /^upload:[0-9a-f]{32}$/);
  assert.deepEqual([d.channels, d.login], [3, true]);
  link = d.link;
  // on disk: owner-only, and neither the login nor the channel list can be read
  const files = fs.readdirSync(path.join(dataDir, 'playlists')).sort();
  assert.equal(files.length, 2, files.join());
  for (const f of files) {
    const text = fs.readFileSync(path.join(dataDir, 'playlists', f), 'utf8');
    assert.ok(!text.includes(USER) && !text.includes(PASS) && !text.includes('KMGH'), f);
    assert.match(text, /^enc1:/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dataDir, 'playlists', f)).mode & 0o077, 0, f);
  }

  const login = { mode: 'm3u', name: 'Uploaded', url: link, maxStreams: 2 };
  assert.equal((await post(admin, '/settings', { crumbelton_profiles: { v: [login], t: Date.now() } })).status, 200);
  const s = await (await get(viewer, '/settings')).json();
  assert.equal(s.crumbelton_profiles.v[0].url, link, 'the link itself holds nothing secret');

  for (const who of [viewer, admin]) {
    const list = await (await get(who, `/playlist?url=${q(link)}`)).text();
    assert.ok(list.includes('KMGH ABC') && list.includes('url-tvg'), list);
    assert.ok(!list.includes(USER) && !list.includes(PASS), 'stand-ins in the links: ' + list);
    const ch = list.split('\n').find(l => l.startsWith('http'));
    assert.match(ch, /\/live\/cbu[0-9a-f]{12}\/cbp[0-9a-f]{12}\/1\.ts$/);
    assert.equal(await playStatus(who, ch, 'upl' + Math.random().toString(36).slice(2, 8)), 200, 'plays: the proxy puts the login back');
  }
  // an admin's save comes back with the same link
  const mine = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  mine[0].name = 'Uploaded list';
  await post(admin, '/settings', { crumbelton_profiles: { v: mine, t: Date.now() } });
  const again = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  assert.deepEqual([again.length, again[0].name, again[0].url], [1, 'Uploaded list', link]);
  // a made-up upload id reads nothing
  const gone = await get(viewer, `/playlist?url=${q('upload:' + '0'.repeat(32))}`);
  assert.equal(gone.status, 502);
  assert.match(await gone.text(), /upload it again/);
});

test('parental controls read the uploaded list', async () => {
  const save = (body, id) => post(admin, '/people/save' + (id ? '?id=' + id : ''), body);
  assert.ok((await save({ name: 'Alex', pin: '432100' })).ok);
  const kidId = (await (await save({ name: 'Robin', kids: true, allow: ['US Locals'] })).json()).person.id;
  let robin = await signIn();
  robin = follow(await post(robin, `/people/pick?id=${kidId}`, {}), robin);
  assert.equal(await playStatus(robin, live(1), 'kidup1'), 200, 'KMGH: US Locals');
  assert.equal(await playStatus(robin, live(3), 'kidup3'), 403, 'BBC News: UK | News');
});

test('the Plex tuner reads the uploaded list', async () => {
  // the tuner's own id for the login is the upload link (two uploads never share one)
  const set = await post(admin, '/tuner/settings', { enabled: true, login: link, profile: '', categories: ['US Locals'] });
  assert.equal(set.status, 200, await set.text());
  const lineup = await waitFor(async () => {
    const r = await fetch(tunerBase + '/lineup.json');
    const l = r.status === 200 ? await r.json() : [];
    return l.length ? l : null;
  });
  assert.deepEqual(lineup.map(c => c.GuideName).sort(), ['KMGH ABC', 'KUSA NBC']);
  assert.equal((await post(admin, '/tuner/settings', { enabled: false, login: '', profile: '', categories: [] })).status, 200);
});

test('an M3U link with the login in it: screens get stand-ins, and it still plays', async () => {
  const m3u = { mode: 'm3u', name: 'Link', url: `${prov.base}/get.php?username=${USER}&password=${PASS}&type=m3u_plus`, maxStreams: 2 };
  const current = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  assert.equal((await post(admin, '/settings', { crumbelton_profiles: { v: [...current, m3u], t: Date.now() } })).status, 200);
  const text = await (await get(viewer, '/settings')).text();
  assert.ok(!text.includes(USER) && !text.includes(PASS), 'no login in the settings: ' + text);
  const shown = JSON.parse(text).crumbelton_profiles.v.find(p => p.name === 'Link');
  assert.match(shown.url, /username=cbu[0-9a-f]{12}&password=cbp[0-9a-f]{12}/);
  const list = await (await get(viewer, `/playlist?url=${q(shown.url)}`)).text();
  assert.ok(list.includes('KMGH') && !list.includes(USER) && !list.includes(PASS), list);
  const ch = list.split('\n').find(l => l.startsWith('http'));
  assert.equal(await playStatus(viewer, ch, 'm3ulink1'), 200);
  // an admin's save of the stand-in copy keeps the real link on the proxy (the same stand-ins come back)
  const mine = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  mine.find(p => p.name === 'Link').maxStreams = 1;
  await post(admin, '/settings', { crumbelton_profiles: { v: mine, t: Date.now() } });
  const after = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v.find(p => p.name === 'Link');
  assert.deepEqual([after.url, after.maxStreams], [shown.url, 1]);
  // and a stand-in link never goes to another host with the real login
  const elsewhere = shown.url.replace(new URL(prov.base).host, 'example.invalid');
  assert.ok(!(await (await get(admin, `/fetch?url=${q(elsewhere)}`)).text()).includes(PASS));
});

test('removing an uploaded playlist: admins only; then it is gone', async () => {
  assert.equal((await post(viewer, `/playlists/delete?link=${q(link)}`)).status, 403);
  assert.equal((await post(admin, `/playlists/delete?link=${q('https://example.com/x.m3u')}`)).status, 400);
  const r = await post(admin, `/playlists/delete?link=${q(link)}`);
  assert.deepEqual(await r.json(), { removed: true });
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'playlists')), []);
  assert.equal((await get(viewer, `/playlist?url=${q(link)}`)).status, 502);
  assert.deepEqual(await (await post(admin, `/playlists/delete?link=${q(link)}`)).json(), { removed: false });
});

test('the store: kept across a restart, sealed to its own key, bounded, swept when no login uses it', async () => {
  const dir = path.join(tempDataDir(), 'playlists');
  const vault = createVault(Buffer.alloc(32, 7));
  const quiet = { log() {}, logErr() {} };
  const writePrivate = (f, t) => fs.writeFileSync(f, t, { mode: 0o600 });
  const a = createUploads({ dir, vault, writePrivate, ...quiet });
  const one = await a.save(Buffer.from(fileText()), 'one.m3u');
  const two = await a.save(Buffer.from(fileText()), '../../etc/passwd');
  const b = createUploads({ dir, vault, writePrivate, ...quiet });   // the proxy started again
  assert.equal((await b.read('upload:' + one.id)).split('\n')[2], live(1));
  assert.deepEqual(b.loginOf('upload:' + one.id), { host: new URL(prov.base).host, user: USER, pass: PASS });
  assert.equal(b.info('upload:' + two.id).name, '....etcpasswd', 'a file name is only a label');
  // another key can't open it
  const other = createUploads({ dir, vault: createVault(Buffer.alloc(32, 8)), writePrivate, ...quiet });
  await assert.rejects(other.read('upload:' + one.id));
  // swept: only those no login points to, and only once they're old enough
  assert.equal(await b.sweep(new Set([one.id]), 60 * 60 * 1000), 0, 'too new');
  assert.equal(await b.sweep(new Set([one.id]), 0), 1);
  assert.equal(b.has('upload:' + two.id), false);
  assert.equal(b.has('upload:' + one.id), true);
  // at most 20 kept
  for (let i = 1; i < 20; i++) await b.save(Buffer.from(fileText()), 'n.m3u');
  await assert.rejects(b.save(Buffer.from(fileText()), 'over.m3u'), /already keeps 20/);
});

// Security review 2026-12-18, F6: only the commonest account in an upload got stand-ins, and in a free public list
// a chance Xtream-looking path counted as "the login"
test('every account in an uploaded list gets stand-ins; a public list has no login, and its links still work', async () => {
  const http = require('http');
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(req.url); res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(Buffer.alloc(188, 0x47)); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const otherBase = `http://127.0.0.1:${other.address().port}`;
  try {
    // a free public list: links on many hosts with tokens, and four Xtream-looking paths, each a different "account"
    const lines = ['#EXTM3U'];
    for (let i = 0; i < 12; i++) lines.push(`#EXTINF:-1 group-title="Free",Free ${i}`, `https://fast${i}.example/channel/${i}/master.m3u8?token=t${i}&ads=1`);
    lines.push('#EXTINF:-1 group-title="Free",Odd 1', 'http://pub1.example/live/aa1/bb1secret/101.ts');
    lines.push('#EXTINF:-1 group-title="Free",Odd 2', 'http://pub2.example/aa2/bb2secret/102');
    lines.push('#EXTINF:-1 group-title="Free",Odd 3', `${otherBase}/live/fu9/fp9secret/7.ts`);
    lines.push('#EXTINF:-1 group-title="Free",Odd 4', 'http://pub4.example/hls/fp9secret/9.ts');
    lines.push('#EXTINF:-1 group-title="Free",Same word elsewhere', 'https://cdn.example/fu9/list/index.m3u8?token=x');
    const up = await (await upload(admin, lines.join('\n') + '\n')).json();
    assert.equal(up.login, false, 'a public list has no login');
    const list = await (await get(viewer, `/playlist?url=${q(up.link)}`)).text();
    for (const secret of ['bb1secret', 'bb2secret', 'fp9secret']) assert.ok(!list.includes(secret), `${secret} reached a screen`);
    assert.ok(list.includes('https://cdn.example/fu9/list/index.m3u8?token=x'), 'a link on another host is left alone');
    assert.ok(list.includes('https://fast3.example/channel/3/master.m3u8?token=t3&ads=1'));
    // a masked link still plays: the proxy puts the real values back for that link's own host
    const masked = list.split('\n').find(l => l.startsWith(otherBase));
    assert.ok(masked && !masked.includes('fu9/'), masked);
    assert.equal(await playStatus(viewer, masked, 'publicodd001'), 200);
    assert.ok(await waitFor(() => seen.length > 0));
    assert.equal(seen[0], '/live/fu9/fp9secret/7.ts');

    // a list with two accounts on one provider: both are masked
    const two = ['#EXTM3U',
      '#EXTINF:-1 group-title="US Locals",KMGH ABC', live(1),
      '#EXTINF:-1 group-title="US Locals",KUSA NBC', live(2),
      '#EXTINF:-1 group-title="US Locals",KCNC CBS', `${prov.base}/live/second-user/second-pass-99/3.ts`].join('\n') + '\n';
    const up2 = await (await upload(admin, two)).json();
    assert.equal(up2.login, true);
    const list2 = await (await get(viewer, `/playlist?url=${q(up2.link)}`)).text();
    for (const secret of [USER, PASS, 'second-user', 'second-pass-99']) assert.ok(!list2.includes(secret), `${secret} reached a screen`);
  } finally { other.close(); other.closeAllConnections(); }
});

test('a playlist kept before every account was recorded is looked at again on start', async () => {
  const dir = path.join(tempDataDir(), 'playlists');
  const vault = createVault(Buffer.alloc(32, 9));
  const quiet = { log() {}, logErr() {} };
  const writePrivate = (f, t) => fs.writeFileSync(f, t, { mode: 0o600 });
  const a = createUploads({ dir, vault, writePrivate, ...quiet });
  const text = '#EXTM3U\n' + ['http://p1.example/live/a1/b1/1.ts', 'http://p2.example/a2/b2/2', 'https://f.example/x.m3u8?token=1', 'https://g.example/y.m3u8']
    .map((l, i) => `#EXTINF:-1,C${i}\n${l}`).join('\n') + '\n';
  const kept = await a.save(Buffer.from(text), 'public.m3u');
  // as an older proxy wrote it: one "login" (a chance match), no list of accounts
  const metaFile = path.join(dir, kept.id + '.json');
  const meta = JSON.parse(vault.open(fs.readFileSync(metaFile, 'utf8'), 'playlist-meta|' + kept.id));
  meta.login = { host: 'p1.example', user: 'a1', pass: 'b1' };
  delete meta.logins;
  fs.writeFileSync(metaFile, vault.seal(JSON.stringify(meta), 'playlist-meta|' + kept.id));
  const b = createUploads({ dir, vault, writePrivate, ...quiet });   // started again
  assert.equal(b.loginOf('upload:' + kept.id), null, 'no clear login');
  assert.deepEqual(b.logins().map(x => [x.login.host, x.main]).sort(), [['p1.example', false], ['p2.example', false]]);
});
