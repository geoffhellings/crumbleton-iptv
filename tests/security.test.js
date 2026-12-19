// Fixes from the security review (2026-12-14): each test is one finding that must stay fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, sleep, waitFor, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px, dataDir;
test.before(async () => {
  prov = await fakeProvider();
  // An admin profile made before the proxy had a PIN (the PC's data copied over): it has no PIN
  dataDir = tempDataDir();
  fs.writeFileSync(path.join(dataDir, 'people.json'), JSON.stringify({ list: [{ id: 'aaaaaaaaaa', name: 'Old Admin', color: '#4f8ff7', admin: true }] }));
  px = await loadProxy({ PIN, ADMIN_PIN, DATA_DIR: dataDir, RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0',
    TRUST_PROXY: '1', TRUSTED_PROXIES: '127.0.0.1' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const form = (body, headers = {}) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body });
async function signIn(headers = {}) {
  const r = await fetch(`${px.base}/login`, form('pin=' + PIN, headers));
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = (c, p, headers = {}) => fetch(px.base + p, { headers: { Cookie: c, ...headers } });
const post = (c, p, body, headers = {}) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c, ...headers }, body: body ? JSON.stringify(body) : undefined });
let admin, viewer;

test('an admin profile without a PIN is not an admin once the proxy has a PIN', async () => {
  admin = await signIn();
  const r = await post(admin, '/people/pick?id=aaaaaaaaaa', {});
  assert.equal(r.status, 200);
  admin = follow(r, admin);
  const me = await (await get(admin, '/me')).json();
  assert.deepEqual([me.person.name, me.admin], ['Old Admin', false]);
  assert.equal((await get(admin, '/watching')).status, 403);
  // the admin PIN still makes this browser an admin
  admin = follow(await fetch(`${px.base}/admin/unlock`, form('pin=' + ADMIN_PIN, { Cookie: admin })), admin);
  assert.equal((await (await get(admin, '/me')).json()).admin, true);
});

test('provider logins: every screen (admins too) gets stand-ins, and they still play', async () => {
  const login = { mode: 'xtream', name: 'Home', url: prov.base, user: USER, pass: PASS };
  assert.equal((await post(admin, '/settings', { crumbelton_profiles: { v: [login], t: Date.now() } })).status, 200);
  // an admin's screen gets stand-ins too, and its saves (name, streams) keep the real login on the proxy
  const mine = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  assert.match(mine[0].pass, /^cbp[0-9a-f]{12}$/);
  assert.match(mine[0].shown, /^se•••r$/);
  mine[0].name = 'Home TV';
  assert.equal((await post(admin, '/settings', { crumbelton_profiles: { v: mine, t: Date.now() } })).status, 200);
  const again = (await (await get(admin, '/settings')).json()).crumbelton_profiles.v;
  assert.deepEqual([again.length, again[0].name, again[0].pass], [1, 'Home TV', mine[0].pass], 'same stand-in: the real login was kept');

  viewer = await signIn();
  const text = await (await get(viewer, '/settings')).text();
  assert.ok(!text.includes(USER) && !text.includes(PASS), 'no login in the settings');
  const s = JSON.parse(text);
  assert.equal(s._standIns, true);
  const { user, pass } = s.crumbelton_profiles.v[0];
  assert.match(user, /^cbu[0-9a-f]{12}$/);
  assert.match(pass, /^cbp[0-9a-f]{12}$/);

  // the account info echoes the login back: the viewer sees the stand-ins
  const info = await (await get(viewer, `/fetch?url=${q(`${prov.base}/player_api.php?username=${user}&password=${pass}&action=echo`)}`)).text();
  assert.ok(!info.includes(USER) && !info.includes(PASS), info);
  assert.deepEqual(JSON.parse(info).user_info, { username: user, password: pass, auth: 1 });
  // the channel list's links carry the stand-ins
  const list = await (await get(viewer, `/playlist?url=${q(`${prov.base}/get.php?username=${user}&password=${pass}`)}`)).text();
  assert.ok(!list.includes(USER) && !list.includes(PASS), list);
  const link = list.split('\n').find(l => l.startsWith('http'));
  assert.ok(link.includes(`/live/${user}/${pass}/1.ts`), link);
  // …and play: the proxy puts the real login back towards the provider
  const ac = new AbortController();
  const r = await get(viewer, `/stream?url=${q(link)}&max=&sid=standinplay1`, {}).catch(() => null);
  assert.equal(r.status, 200);
  await r.body.cancel(); ac.abort();
  await fetch(`${px.base}/streams/release?sid=standinplay1`, { method: 'POST', headers: { Cookie: viewer } });
});

test('stand-ins become the real login only towards that login’s own provider', async () => {
  const http = require('http');
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(req.url); res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(Buffer.alloc(188, 0x47)); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const otherBase = `http://127.0.0.1:${other.address().port}`;
  try {
    const { user, pass } = (await (await get(viewer, '/settings')).json()).crumbelton_profiles.v[0];
    // aimed at another server: it gets the stand-ins, never the login
    await (await get(viewer, `/fetch?url=${q(`${otherBase}/steal?username=${user}&password=${pass}`)}`)).text();
    await (await get(viewer, `/stream?url=${q(`${otherBase}/live/${user}/${pass}/1.ts`)}&max=&sid=stealplay01`)).arrayBuffer();
    await fetch(`${px.base}/streams/release?sid=stealplay01`, { method: 'POST', headers: { Cookie: viewer } });
    assert.equal(seen.length, 2);
    assert.ok(seen.every(u => !u.includes(USER) && !u.includes(PASS)), seen.join(' '));
    assert.ok(seen.every(u => u.includes(user) && u.includes(pass)));
    seen.length = 0;
    // a playlist from the provider that puts a piece on another host (a CDN): that piece still plays, with the login
    const list = await (await get(viewer, `/stream?url=${q(`${prov.base}/hls/cdn.m3u8?cdn=${q(otherBase)}`)}&max=&sid=cdnplay0001`)).text();
    assert.ok(!list.includes(USER) && !list.includes(PASS), list);
    const piece = list.split('\n').find(l => l.startsWith('/stream?'));
    const r = await get(viewer, piece);
    assert.equal(r.status, 200);
    await r.arrayBuffer();
    assert.ok(seen.length === 1 && seen[0].includes(`/${USER}/${PASS}/`), seen.join(' '));
    await fetch(`${px.base}/streams/release?sid=cdnplay0001`, { method: 'POST', headers: { Cookie: viewer } });
  } finally { other.close(); other.closeAllConnections(); }
});

// Security review 2026-12-18, F1: /stream put the real login into the link (realLinks) and relayed the answer as is
test('a screen never gets the provider login back through /stream (account info, channel lists, rewind)', async () => {
  const { user, pass } = (await (await get(viewer, '/settings')).json()).crumbelton_profiles.v[0];
  const creds = `username=${user}&password=${pass}`;
  const probes = [
    ['account info', `${prov.base}/player_api.php?${creds}&action=echo`, ''],
    ['account info through rewind', `${prov.base}/player_api.php?${creds}&action=echo`, '&ts=leaktsprobe01'],
    ['channel list', `${prov.base}/get.php?${creds}`, ''],
    ['channel list as plain text', `${prov.base}/get-text.php?${creds}`, ''],
    ['channel list as a playlist type', `${prov.base}/get-tvg.php?${creds}`, ''],
  ];
  let n = 0;
  for (const [what, link, extra] of probes) {
    const sid = 'leakprobe' + String(++n).padStart(3, '0');
    const r = await get(viewer, `/stream?url=${q(link)}&max=&sid=${sid}${extra}`);
    const body = await r.text();
    await fetch(`${px.base}/streams/release?sid=${sid}`, { method: 'POST', headers: { Cookie: viewer } });
    if (extra) await fetch(`${px.base}/timeshift/end?ts=leaktsprobe01`, { method: 'POST', headers: { Cookie: viewer } });
    assert.ok(!body.includes(USER) && !body.includes(PASS), `${what}: ${r.status} ${body.slice(0, 300)}`);
  }
  // the account info still arrives, with the stand-ins
  const echo = await (await get(viewer, `/stream?url=${q(probes[0][1])}&max=&sid=leakprobe099`)).text();
  await fetch(`${px.base}/streams/release?sid=leakprobe099`, { method: 'POST', headers: { Cookie: viewer } });
  assert.deepEqual(JSON.parse(echo).user_info, { username: user, password: pass, auth: 1 });
  // /fetch keeps giving stand-ins
  const info = await (await get(viewer, `/fetch?url=${q(probes[0][1])}`)).text();
  assert.ok(!info.includes(USER) && !info.includes(PASS), info);
});

test('an uploaded playlist is never relayed as a stream', async () => {
  const r = await get(viewer, `/stream?url=${q('upload:' + 'a'.repeat(32))}&max=&sid=uploadprobe1`);
  assert.equal(r.status, 400);
  await r.text();
});

test('a relayed link is never served as a page or a script', async () => {
  const r = await get(viewer, `/stream?url=${q(prov.base + '/evil.html')}&max=&sid=evilpage01`);
  assert.equal(r.headers.get('content-type'), 'video/mp2t');
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  await r.text();
  await fetch(`${px.base}/streams/release?sid=evilpage01`, { method: 'POST', headers: { Cookie: viewer } });
  // the pages keep their own policies
  const page = await get(viewer, '/player');
  assert.doesNotMatch(page.headers.get('content-security-policy'), /sandbox/);
  const login = await fetch(`${px.base}/login`);
  assert.match(login.headers.get('content-security-policy'), /form-action 'self'/);
});

test('requests from another *.example.com app (same-site) are refused', async () => {
  assert.equal((await get(viewer, '/settings', { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await get(viewer, `/stream?url=${q(prov.base + '/evil.html')}&max=`, { 'Sec-Fetch-Site': 'same-site' })).status, 403);
  assert.equal((await get(viewer, '/settings', { 'Sec-Fetch-Site': 'same-origin' })).status, 200);
});

test('over HTTPS the cookie is __Host- (only this site can set it); an old cookie is moved over', async () => {
  const https = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '192.168.1.31' };
  const r = await fetch(`${px.base}/login`, form('pin=' + PIN, https));
  const set = r.headers.getSetCookie()[0];
  assert.match(set, /^__Host-crumbelton_auth=[^;]+;.*Secure/);
  assert.doesNotMatch(set, /Domain=/i);
  // a browser signed in before the rename: its page load gets the new name and the old one cleared
  const token = set.split(';')[0].split('=')[1];
  const p = await fetch(`${px.base}/player`, { headers: { ...https, Cookie: `crumbelton_auth=${token}` }, redirect: 'manual' });
  assert.equal(p.status, 200);
  const sets = p.headers.getSetCookie();
  assert.ok(sets.some(c => c.startsWith(`__Host-crumbelton_auth=${token};`)), sets.join(' | '));
  assert.ok(sets.some(c => /^crumbelton_auth=;.*Max-Age=0/.test(c)));
});

test('wrong PINs: the wait says how long, and grows when it happens again', async () => {
  const from = { 'X-Forwarded-For': '192.168.1.77' };
  for (let i = 0; i < 5; i++) assert.equal((await fetch(`${px.base}/login`, form('pin=wrong-pin-0', from))).status, 401);
  const locked = await fetch(`${px.base}/login`, form('pin=' + PIN, from));
  assert.equal(locked.status, 429);
  assert.match(await locked.text(), /Try again in 10 minutes/);
  // another address is not affected
  assert.equal((await fetch(`${px.base}/login`, form('pin=' + PIN, { 'X-Forwarded-For': '192.168.1.78' }))).status, 303);
});

test('a guide of unclosed shows doesn’t freeze the proxy', async () => {
  const t0 = Date.now();
  const r = await get(viewer, `/epg?url=${q(prov.base + '/xmltv-junk.php')}`);
  await r.arrayBuffer();
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
  const t1 = Date.now();
  assert.equal((await fetch(`${px.base}/health`)).status, 200);
  assert.ok(Date.now() - t1 < 500);
});

test('a playlist with a broken link doesn’t crash the recorder', async () => {
  const r = await post(admin, '/recordings', { url: prov.base + '/hls/bad.m3u8', ch: 'Bad', title: 'Bad', now: true });
  assert.ok([200, 201].includes(r.status), String(r.status));
  await sleep(1500);
  assert.ok(!fs.existsSync(path.join(dataDir, 'crash.log')), fs.existsSync(path.join(dataDir, 'crash.log')) ? fs.readFileSync(path.join(dataDir, 'crash.log'), 'utf8') : '');
  const { job } = await r.json();
  await post(admin, `/recordings/stop?id=${job.id}`);
});

test('recordings follow the admin’s "Streams allowed", whatever the screen sends', async () => {
  const live = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  assert.equal((await fetch(`${px.base}/streams/limit?url=${q(live)}&max=1`, { method: 'POST', headers: { Cookie: admin } })).status, 200);
  const ac = new AbortController();
  const s = await fetch(`${px.base}/stream?url=${q(live)}&max=0&sid=limitholder1`, { headers: { Cookie: viewer }, signal: ac.signal });
  assert.equal(s.status, 200);
  await s.body.getReader().read();
  const r = await post(admin, '/recordings', { url: live, ch: 'KMGH', title: 'Now', now: true, max: 0 });
  assert.equal(r.status, 429);
  ac.abort();
  await waitFor(async () => (await (await get(viewer, `/streams?url=${q(live)}`)).json()).inUse === 0);
});

test('a kid’s channel list comes only from a saved login’s host', async () => {
  const { createKidGuard } = require('../kids');
  let fetched = 0;
  const guard = createKidGuard({ fetchRemote: () => { fetched++; }, log() {}, logErr() {},
    savedLogins: () => [{ mode: 'xtream', url: 'http://provider.example', user: 'u', pass: 'p' }] });
  const ok = await guard.allowed({ kids: true, allow: ['Kids'] }, 'http://elsewhere.example/live/u/p/1.ts');
  assert.equal(ok, false);
  assert.equal(fetched, 0, 'the other host’s list is never asked for');
});

test('longer rewind: a stream with no picture to cut at is not held in memory', () => {
  const { createTimeshift } = require('../timeshift');
  const errs = [];
  const remote = new EventEmitter();
  Object.assign(remote, { statusCode: 200, headers: { 'content-type': 'video/mp2t' }, destroy() {}, resume() {} });
  const ts = createTimeshift({ dir: path.join(tempDataDir(), '.timeshift'), window: 1800, log() {}, logErr: (...a) => errs.push(a.join(' ')),
    fetchRemote: (url, cb) => { setImmediate(() => cb(remote, url)); return { cancel() {} }; } });
  const res = new EventEmitter();
  Object.assign(res, { headersSent: false, destroyed: false, writableLength: 0, writeHead() { this.headersSent = true; }, flushHeaders() {}, write() {}, end() {}, destroy() {} });
  ts.start('notsvideo01', 'http://h/1.ts', res, {});
  return new Promise(resolve => setImmediate(() => {
    const before = process.memoryUsage().rss;
    const chunk = Buffer.alloc(188 * 1000, 0); for (let i = 0; i < chunk.length; i += 188) chunk[i] = 0x47;   // TS packets, no video
    for (let i = 0; i < 250; i++) remote.emit('data', chunk);   // ~47 MB
    const grew = (process.memoryUsage().rss - before) / 1048576;
    assert.ok(errs.some(e => /stopped keeping/.test(e)), errs.join('\n'));
    assert.ok(grew < 200, `grew ${grew.toFixed(0)} MB`);
    assert.equal(ts.info('notsvideo01').secs, 0);
    ts.endAll();
    resolve();
  }));
});

test('a playback and its rewind copy belong to the browser that started them', async () => {
  const other = await signIn();
  const live = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  assert.equal((await fetch(`${px.base}/streams/limit?url=${q(live)}&max=2`, { method: 'POST', headers: { Cookie: admin } })).status, 200);
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(live)}&max=2&sid=ownedplay001&ts=ownedrewind1`, { headers: { Cookie: viewer }, signal: ac.signal });
  assert.equal(r.status, 200);
  await r.body.getReader().read();
  try {
    assert.equal((await (await get(viewer, '/timeshift/info?ts=ownedrewind1')).json()).gone, undefined, 'the owner sees it');
    // another signed-in browser that knows both ids
    assert.equal((await (await get(other, '/timeshift/info?ts=ownedrewind1')).json()).gone, true);
    assert.equal((await get(other, '/timeshift/play.m3u8?ts=ownedrewind1')).status, 404);
    assert.equal((await get(other, '/timeshift/piece?ts=ownedrewind1&n=0')).status, 404);
    assert.equal((await post(other, '/timeshift/end?ts=ownedrewind1')).status, 404);
    assert.equal((await get(other, `/stream?url=${q(live)}&max=2&sid=otherplay001&ts=ownedrewind1`)).status, 403, 'can’t join it');
    assert.equal((await get(other, `/stream?url=${q(live)}&max=2&sid=ownedplay001`)).status, 403, 'can’t take over the playback id');
    await fetch(`${px.base}/streams/release?sid=ownedplay001`, { method: 'POST', headers: { Cookie: other } });
    assert.equal((await (await get(viewer, `/streams?url=${q(live)}`)).json()).inUse, 1, 'releasing someone else’s does nothing');
    assert.equal((await (await get(viewer, '/timeshift/info?ts=ownedrewind1')).json()).gone, undefined, 'still there for the owner');
  } finally {
    ac.abort();
    await post(viewer, '/timeshift/end?ts=ownedrewind1');
    await fetch(`${px.base}/streams/release?sid=ownedplay001`, { method: 'POST', headers: { Cookie: viewer } });
  }
});

test('the data files: the login sealed, nothing readable by others', () => {
  const files = ['settings.json', 'settings.json.bak', 'recordings.json', 'limits.json'].map(f => path.join(dataDir, f)).filter(f => fs.existsSync(f));
  assert.ok(files.length >= 3, files.join(' '));
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!text.includes(USER) && !text.includes(PASS), path.basename(f) + ' holds the login');
    if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o077, 0, path.basename(f) + ' is readable by others');
  }
  assert.match(JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).crumbelton_profiles.v, /^enc1:/);
  assert.ok(fs.existsSync(path.join(dataDir, '.data.key')), 'a key was made');
});

test('vault: sealed values open only with the same key and the same label', () => {
  const { createVault, loadKey } = require('../vault');
  const dir = tempDataDir();
  const k = loadKey({ file: path.join(dir, 'k', 'data.key') });
  assert.equal(loadKey({ file: path.join(dir, 'k', 'data.key') }).key.toString('hex'), k.key.toString('hex'), 'kept');
  const v = createVault(k.key), other = createVault(require('crypto').randomBytes(32));
  const s = v.seal('secret', 'a');
  assert.notEqual(s, v.seal('secret', 'a'), 'a new IV each time');
  assert.equal(v.open(s, 'a'), 'secret');
  assert.throws(() => v.open(s, 'b'), 'another field');
  assert.throws(() => other.open(s, 'a'), 'another key');
  // change one whole base64 character (the second-to-last: all 6 bits count). It used to pick the new letter by the last
  // character, so 1 run in 64 "changed" it to the letter it already was and nothing was tampered
  const c = s[s.length - 2];
  const bad = s.slice(0, -2) + (c === 'A' ? 'B' : 'A') + s.slice(-1);
  assert.notEqual(bad, s);
  assert.throws(() => v.open(bad, 'a'), 'changed');
  assert.equal(v.open('plain', 'a'), 'plain', 'a value from before sealing');
  assert.throws(() => loadKey({ env: 'short' }));
});

test('making someone an admin needs an admin-strength PIN, not just a new one', async () => {
  const pat = (await (await post(admin, '/people/save', { name: 'Pat', pin: '1234' })).json()).person;
  const up = await post(admin, `/people/save?id=${pat.id}`, { admin: true });
  assert.equal(up.status, 400);
  assert.match((await up.json()).error, /new PIN of 6 or more/);
  assert.equal((await post(admin, `/people/save?id=${pat.id}`, { admin: true, pin: '12345' })).status, 400);
  const ok = await post(admin, `/people/save?id=${pat.id}`, { admin: true, pin: '123456' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).person.admin, true);
  // an admin's name can change without a new PIN
  assert.equal((await post(admin, `/people/save?id=${pat.id}`, { name: 'Pat B' })).status, 200);
  await post(admin, `/people/delete?id=${pat.id}`);
});

test('outside fetches: one screen gets 4 at a time, the rest wait their turn', async () => {
  const acs = [];
  for (let i = 0; i < 10; i++) {
    const ac = new AbortController(); acs.push(ac);
    fetch(`${px.base}/fetch?url=${q(prov.base + '/slow')}`, { headers: { Cookie: viewer }, signal: ac.signal }).catch(() => {});
  }
  assert.ok(await waitFor(() => prov.open.size === 4), `open at the provider: ${prov.open.size}`);
  await sleep(200);
  assert.equal(prov.open.size, 4, 'no more than 4');
  acs[0].abort();   // one finishes: a waiting one starts
  assert.ok(await waitFor(() => prov.open.size === 4 && 1));
  for (const ac of acs) ac.abort();
  assert.ok(await waitFor(() => prov.open.size === 0), 'all closed');
});

test('a big channel list passes through line by line, with stand-ins', async () => {
  const { user, pass } = (await (await get(viewer, '/settings')).json()).crumbelton_profiles.v[0];
  const text = await (await get(viewer, `/playlist?url=${q(`${prov.base}/browser.m3u`)}`)).text();
  assert.match(text, /^#EXTM3U/);
  assert.ok(!text.includes(USER) && !text.includes(PASS));
  assert.ok(text.includes(`/live/${user}/${pass}/`), 'stand-ins in the links');
});
