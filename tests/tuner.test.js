// The Plex tuner (tuner.js, docs/design/plex-tuner.md): CRUMBELTON as an HDHomeRun on its own port.
// Plex's requests are faked here; the provider is the fake one. Never the real account.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { fakeProvider, loadProxy, USER, PASS, HOSTILE, q, waitFor } = require('./helpers');

const PIN = 'family-pin-1';
let prov, px, tunerBase, cookie, loginUrl;
const form = body => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
const get = p => fetch(px.base + p, { headers: { Cookie: cookie } });
const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const tuner = (p, init) => fetch(tunerBase + p, init);
const setTuner = body => post('/tuner/settings', Object.assign({ enabled: true, login: '', profile: '', categories: ['US Locals'] }, body));

test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN, ADMIN_PIN: '' });   // a PIN and no admin set up: anyone signed in may manage
  await new Promise(r => px.tunerServer.listen(0, '127.0.0.1', r));
  tunerBase = `http://127.0.0.1:${px.tunerServer.address().port}`;
  const r = await fetch(`${px.base}/login`, form('pin=' + PIN));
  cookie = r.headers.getSetCookie()[0].split(';')[0];
  loginUrl = `${prov.base}/tuner`;
  const login = { mode: 'xtream', name: 'Home', url: loginUrl, user: USER, pass: PASS };
  const host = new URL(prov.base).host;
  assert.equal((await post('/settings', {
    crumbelton_profiles: { v: [login], t: Date.now() },
    crumbelton_favs: { v: [`${host}/live/7`], t: Date.now() },   // Sky Sports, in another category
  })).status, 200);
  // the account allows 2 streams
  assert.equal((await fetch(`${px.base}/streams/limit?url=${q(`${prov.base}/live/${USER}/${PASS}/1.ts`)}&max=2`, { method: 'POST', headers: { Cookie: cookie } })).status, 200);
});
test.after(() => {
  for (const s of [px.server, px.tunerServer, prov]) { s.close(); s.closeAllConnections(); }
});

test('off until an admin turns it on', async () => {
  for (const p of ['/discover.json', '/lineup.json', '/lineup_status.json', '/guide.xml', '/auto/v12']) {
    const r = await tuner(p);
    await r.arrayBuffer();
    assert.equal(r.status, 503, p);
  }
});

test('an admin sets it up; the settings say what Plex gets', async () => {
  const r = await setTuner({});
  assert.equal(r.status, 200);
  const v = await r.json();
  assert.equal(v.enabled, true);
  assert.equal(v.offered, 4, 'KMGH, KUSA, the hostile one, and the favourite Sky Sports');
  assert.equal(v.leftOut.hls, 1);
  assert.ok(v.groups.includes('UK| Sports'));
  assert.equal(v.logins.length, 1);
  assert.ok(!JSON.stringify(v).includes(PASS) && !JSON.stringify(v).includes(USER), 'no login in the settings answer');
  // bad settings are refused
  assert.equal((await setTuner({ login: 'nobody|u1' })).status, 400);
  assert.equal((await setTuner({ profile: 'abcdefabcd' })).status, 400);
  assert.equal((await setTuner({ enabled: 'yes' })).status, 400);
  assert.equal((await setTuner({ categories: 'US Locals' })).status, 400);
});

test('discover, lineup status and lineup look like an HDHomeRun', async () => {
  await setTuner({});
  const d = await (await tuner('/discover.json')).json();
  assert.equal(d.FriendlyName, 'CRUMBELTON');
  assert.match(d.DeviceID, /^[0-9A-F]{8}$/);
  assert.equal(d.BaseURL, tunerBase);
  assert.equal(d.LineupURL, tunerBase + '/lineup.json');
  assert.equal(d.TunerCount, 2, 'the account’s stream limit');
  assert.deepEqual(await (await tuner('/lineup_status.json')).json(), { ScanInProgress: 0, ScanPossible: 1, Source: 'Cable', SourceList: ['Cable'] });
  assert.equal((await tuner('/lineup.post?scan=start', { method: 'POST' })).status, 200);
  const lineup = await (await tuner('/lineup.json')).json();
  const byName = Object.fromEntries(lineup.map(c => [c.GuideName, c]));
  assert.ok(byName['KMGH ABC'], 'quality tags taken off');
  assert.equal(byName['KMGH ABC'].GuideNumber, '12', 'the provider’s own number');
  assert.ok(byName['KUSA NBC'] && byName['Sky Sports']);
  assert.ok(!lineup.some(c => /HLS|BT Sport/.test(c.GuideName)), 'no HLS-only channel, nothing not chosen');
  for (const c of lineup) assert.equal(c.URL, `${tunerBase}/auto/v${c.GuideNumber}`);
  const text = JSON.stringify(lineup) + JSON.stringify(d);
  assert.ok(!text.includes(USER) && !text.includes(PASS), 'the login never reaches Plex');
  // the same numbers the next time
  const again = await (await tuner('/lineup.json')).json();
  assert.deepEqual(again, lineup);
});

test('streams: counted against the account, and "all tuners in use" when both are busy', async () => {
  await setTuner({});
  const lineup = await (await tuner('/lineup.json')).json();
  const inUse = async () => (await (await get(`/streams?url=${q(`${prov.base}/live/${USER}/${PASS}/1.ts`)}`)).json()).inUse;
  const open = [];
  const play = n => new Promise((resolve, reject) => {
    const req = http.get(`${tunerBase}/auto/v${n}`, res => { open.push(res); resolve(res); });
    req.on('error', reject);
  });
  const a = await play(lineup[0].GuideNumber);
  assert.equal(a.statusCode, 200);
  assert.equal(a.headers['content-type'], 'video/mp2t');
  await new Promise(r => a.once('data', r));
  assert.equal(await waitFor(async () => (await inUse()) === 1), true);
  const b = await play(lineup[1].GuideNumber);
  assert.equal(b.statusCode, 200);
  const c = await play(lineup[2].GuideNumber);
  assert.equal(c.statusCode, 503);
  assert.equal(c.headers['x-hdhomerun-error'], '805 All Tuners In Use');
  c.resume();
  // Plex hangs up: the slots are free again
  a.destroy(); b.destroy();
  assert.equal(await waitFor(async () => (await inUse()) === 0), true);
  // a number that isn't on the tuner
  assert.equal((await tuner('/auto/v9999')).status, 404);
  assert.equal((await tuner('/auto/vabc')).status, 404);
  assert.equal((await tuner('/auto')).status, 404);
});

test('turning the tuner off ends Plex streams and closes every address', async () => {
  await setTuner({});
  const lineup = await (await tuner('/lineup.json')).json();
  const res = await new Promise(r => http.get(`${tunerBase}/auto/v${lineup[0].GuideNumber}`, r));
  assert.equal(res.statusCode, 200);
  const closed = new Promise(r => res.on('close', r));
  res.resume();
  assert.equal((await setTuner({ enabled: false })).status, 200);
  await closed;
  assert.equal((await tuner('/lineup.json')).status, 503);
  await setTuner({});
});

test('guide.xml: only the offered channels, matched by number, escaped', async () => {
  await setTuner({});
  const r = await tuner('/guide.xml');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /xml/);
  const xml = await r.text();
  assert.ok(xml.startsWith('<?xml'));
  assert.match(xml, /<channel id="12"><display-name>12 KMGH ABC<\/display-name>/);
  assert.match(xml, /channel="12"><title>KMGH News<\/title><desc>Storms &amp; &lt;floods&gt;<\/desc>/);
  assert.ok(!xml.includes('Not offered'), 'shows of channels Plex doesn’t get are left out');
  // the provider's raised-letter tags: ᴺᵉʷ becomes <new/> (Plex shows New), others stay readable
  assert.match(xml, /channel="12"><title>Late News<\/title><new\/><\/programme>/);
  assert.match(xml, /channel="12"><title>Big Game \(Live\)<\/title><\/programme>/);
  assert.ok(!xml.includes('<b data-pwn') && !xml.includes('<img'), 'a hostile title stays text');
  assert.ok(xml.includes('&lt;b data-pwn=1&gt;'));
  assert.ok(!xml.includes(USER) && !xml.includes(PASS), 'no login in the guide');
  // logos: the provider's own link, which Plex fetches itself (it refuses the tuner's 127.0.0.1)
  assert.ok(xml.includes(`<channel id="12">`) && xml.includes(`<icon src="${prov.base}/logo-real.png"/>`));
  assert.match(xml, /<display-name>KUSA NBC<\/display-name><display-name>\d+<\/display-name><\/channel>/,
    'a logo link holding the login gets no icon');
  assert.equal((await tuner('/logo/12')).status, 404, 'the tuner relays no logos');
});

test('only Plex on this machine: wrong Host, other websites and the main proxy’s addresses are refused', async () => {
  await setTuner({});
  const raw = headers => new Promise(resolve => {
    http.get({ host: '127.0.0.1', port: px.tunerServer.address().port, path: '/lineup.json', headers }, res => { res.resume(); resolve(res.statusCode); });
  });
  assert.equal(await raw({ Host: 'evil.example' }), 403, 'DNS rebinding: another name');
  assert.equal(await raw({ Host: `127.0.0.1:${px.tunerServer.address().port}`, Origin: 'http://evil.example' }), 403);
  assert.equal(await raw({ Host: `127.0.0.1:${px.tunerServer.address().port}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal(await raw({ Host: `localhost:${px.tunerServer.address().port}` }), 200);
  for (const p of ['/player', '/stream?url=x', '/settings', '/fetch?url=x', '/tuner/settings', '/health']) {
    assert.equal((await tuner(p)).status, 404, `${p} isn’t on the tuner port`);
  }
  for (const p of ['/discover.json', '/lineup.json', '/guide.xml']) {
    assert.equal((await fetch(px.base + p)).status, 401, `${p} isn’t on the main port`);
  }
});

test('the tuner’s settings are for admins (and screens without the PIN get nothing)', async () => {
  assert.equal((await fetch(`${px.base}/tuner/settings`)).status, 401);
  assert.equal((await fetch(`${px.base}/tuner/settings`, { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
});

// Security review 2026-12-18, F7: the Host header was the only lock, and anything that could reach the port
// (another container on a shared Docker network) could send Host: 127.0.0.1
test('the tuner answers only this machine: loopback, the Docker gateway or TUNER_CLIENTS, whatever Host is sent', async () => {
  const { createTuner } = require('../tuner');
  const t = createTuner({
    dataDir: require('./helpers').tempDataDir(), savedLogins: () => [], loginId: () => '', playlistUrlOf: () => '', guideUrlOf: () => '',
    fetchRemote: () => ({ cancel() {} }), getGuide: () => Promise.reject(new Error('none')),
    log() {}, logErr() {}, clients: ['192.0.2.50'], gateways: () => new Set(['172.18.0.1']),
  });
  const ask = from => new Promise(resolve => {
    const req = { method: 'GET', url: '/discover.json', headers: { host: '127.0.0.1:5004' }, socket: { localPort: 5004, remoteAddress: from }, on() {} };
    const res = { setHeader() {}, writeHead(code) { this.code = code; return this; }, end() { resolve(this.code); }, on() {}, headersSent: false };
    t.handle(req, res);
  });
  assert.equal(await ask('172.18.0.7'), 403, 'another container on the network');
  assert.equal(await ask('192.168.1.20'), 403, 'another machine');
  assert.equal(await ask('::ffff:10.0.0.9'), 403);
  for (const from of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '172.18.0.1', '192.0.2.50']) assert.notEqual(await ask(from), 403, from);   // past the gate (the tuner itself is off here)
});
