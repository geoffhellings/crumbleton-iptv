// Security review 2026-12-18, the Low items (F8, F9, F10, F12, F15, F16): regression tests
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { fakeProvider, loadProxy, USER, PASS, q } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
const MU = 'm3uuser55', MP = 'm3upass55';
let prov, px, admin, other, got = [];
const post = (p, body, c = admin) => fetch(px.base + p, { method: 'POST', headers: { Cookie: c, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const getJson = async (p, c = admin) => (await fetch(px.base + p, { headers: { Cookie: c } })).json();

test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN, ADMIN_PIN, TUNER_PORT: '1' });
  await new Promise(r => px.tunerServer.listen(0, '127.0.0.1', r));
  other = await new Promise(r => { const s = http.createServer((req, res) => {
    got.push(req.url);
    const b = `http://${req.headers.host}`;
    if (req.url === `/playlist/${MU}/${MP}/m3u_plus`) {   // an M3U login: its channel logos carry the login too
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      return res.end(`#EXTM3U\n#EXTINF:-1 tvg-chno="21" tvg-logo="${b}/images/${MU}/${MP}/kmgh.png" group-title="Locals",KMGH ABC\n${b}/live/${MU}/${MP}/21.ts\n` +
        `#EXTINF:-1 tvg-chno="22" tvg-logo="${b}/images/kusa.png" group-title="Locals",KUSA NBC\n${b}/live/${MU}/${MP}/22.ts\n`);
    }
    res.end('{}');
  }).listen(0, '127.0.0.1', () => r(s)); });
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  admin = r.headers.getSetCookie()[0].split(';')[0];
  const u = await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + ADMIN_PIN });
  assert.equal(u.status, 200);
  const s2 = u.headers.getSetCookie().find(x => /crumbelton_auth=[^;]/.test(x)); if (s2) admin = s2.split(';')[0];
});
test.after(() => { for (const s of [px.server, px.tunerServer, prov, other]) { try { s.close(); s.closeAllConnections(); } catch (e) {} } });

test('F8: a saved login moved to another server is not sent there; it has to be typed again', async () => {
  assert.equal((await post('/settings', { crumbelton_profiles: { v: [{ mode: 'xtream', name: 'Home', url: prov.base, user: USER, pass: PASS }], t: Date.now() } })).status, 200);
  const p = (await getJson('/settings')).crumbelton_profiles.v[0];
  assert.match(p.user, /^cbu/);
  // the same login saved again on its own host keeps working
  assert.equal((await post('/settings', { crumbelton_profiles: { v: [Object.assign({}, p, { name: 'Home TV' })], t: Date.now() + 1000 } })).status, 200);
  const same = (await getJson('/settings')).crumbelton_profiles.v[0];
  assert.equal(same.name, 'Home TV');
  assert.match(same.user, /^cbu/);
  // moved to another server: the stand-ins don't turn into the real login there
  const otherBase = `http://127.0.0.1:${other.address().port}`;
  assert.equal((await post('/settings', { crumbelton_profiles: { v: [Object.assign({}, same, { url: otherBase })], t: Date.now() + 2000 } })).status, 200);
  const moved = (await getJson('/settings')).crumbelton_profiles.v[0];
  assert.equal(moved.url, otherBase);
  await (await fetch(`${px.base}/fetch?url=${q(`${otherBase}/player_api.php?username=${moved.user}&password=${moved.pass}`)}`, { headers: { Cookie: admin } })).text();
  assert.ok(!got.some(u => u.includes(USER) || u.includes(PASS)), 'the real login never reaches the new server');
});

test('F12: Plex never gets a logo link holding an M3U login', async () => {
  const otherBase = `http://127.0.0.1:${other.address().port}`;
  assert.equal((await post('/settings', { crumbelton_profiles: { v: [{ mode: 'm3u', name: 'List', url: `${otherBase}/playlist/${MU}/${MP}/m3u_plus` }], t: Date.now() + 10000 } })).status, 200);
  assert.equal((await post('/tuner/settings', { enabled: true, login: '', profile: '', categories: ['Locals'] })).status, 200);
  const xml = await (await fetch(`http://127.0.0.1:${px.tunerServer.address().port}/guide.xml`)).text();
  assert.match(xml, /KUSA NBC/);
  assert.ok(xml.includes(`<icon src="${otherBase}/images/kusa.png"/>`), 'a plain logo still goes to Plex');
  assert.ok(!xml.includes(MU) && !xml.includes(MP), 'no M3U login in the guide');
});

test('F15: the same user and password on two servers: each login keeps its own stand-ins and still works', async () => {
  const otherBase = `http://127.0.0.1:${other.address().port}`;
  assert.equal((await post('/settings', { crumbelton_profiles: { v: [
    { mode: 'xtream', name: 'First', url: prov.base, user: USER, pass: PASS },
    { mode: 'xtream', name: 'Second', url: otherBase, user: USER, pass: PASS }], t: Date.now() + 20000 } })).status, 200);
  const [a, b] = (await getJson('/settings')).crumbelton_profiles.v;
  assert.match(b.user, /^cbu/);
  assert.notEqual(a.user, b.user, 'each login its own stand-ins');
  got.length = 0;
  await (await fetch(`${px.base}/fetch?url=${q(`${otherBase}/player_api.php?username=${b.user}&password=${b.pass}`)}`, { headers: { Cookie: admin } })).text();
  assert.ok(got.some(u => u.includes(`username=${USER}&password=${PASS}`)), 'the second login works on its own server');
});
