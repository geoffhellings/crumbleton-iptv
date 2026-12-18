// PROVIDER_HOSTS=auto (the default on a server): screens reach only the saved logins' hosts and the hosts
// those providers point to; admins may try a new provider; logos come from any public host on web ports.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, q, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px, admin, viewer, dir;
test.before(async () => {
  prov = await fakeProvider();
  dir = tempDataDir();
  px = await loadProxy({ PIN, ADMIN_PIN, PROVIDER_HOSTS: 'auto', DATA_DIR: dir, RECORD_DIR: tempDataDir() });
});
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const form = (body, c) => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: c || '' }, body });
const signIn = async () => (await fetch(`${px.base}/login`, form('pin=' + PIN))).headers.getSetCookie()[0].split(';')[0];
const get = (c, p) => fetch(px.base + p, { headers: { Cookie: c } });
const other = () => `http://localhost:${prov.address().port}`;
async function play(c, link, sid) {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(link)}&max=&sid=${sid}`, { headers: { Cookie: c }, signal: ac.signal });
  const s = r.status;
  ac.abort();
  await fetch(`${px.base}/streams/release?sid=${sid}`, { method: 'POST', headers: { Cookie: c } });
  return s;
}

test('setup: an admin saves a login', async () => {
  admin = await signIn();
  admin = follow(await fetch(`${px.base}/admin/unlock`, form('pin=' + ADMIN_PIN, admin)), admin);
  // an admin may try a provider before saving it
  assert.equal((await get(admin, `/fetch?url=${q(prov.base + '/player_api.php')}`)).status, 200);
  const r = await fetch(`${px.base}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin },
    body: JSON.stringify({ crumbelton_profiles: { v: [{ mode: 'm3u', name: 'Home', url: prov.base + '/elsewhere.m3u' }], t: Date.now() } }) });
  assert.equal(r.status, 200);
  viewer = await signIn();
});

test('a screen that isn’t admin reaches only the provider’s hosts', async () => {
  assert.equal((await get(viewer, `/fetch?url=${q(prov.base + '/player_api.php')}`)).status, 200, 'the saved login’s host');
  const away = await get(viewer, `/fetch?url=${q(other() + '/player_api.php')}`);
  assert.equal(away.status, 502);
  assert.match(await away.text(), /not one of the provider's hosts/);
  assert.equal(await play(viewer, `${other()}/live/${USER}/${PASS}/1.ts`, 'autoplay0001'), 502, 'not yet known');
});

test('a host the provider’s own list points to is allowed from then on, and kept', async () => {
  const list = await (await get(viewer, `/playlist?url=${q(prov.base + '/elsewhere.m3u')}`)).text();
  assert.match(list, /localhost/);
  assert.equal(await play(viewer, `${other()}/live/${USER}/${PASS}/1.ts`, 'autoplay0002'), 200);
  await new Promise(r => setTimeout(r, 2300));
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'provider-hosts.json'), 'utf8')).hosts;
  assert.deepEqual(kept, [`localhost:${prov.address().port}`]);
});

test('logos: any public host, but only on the usual web ports', async () => {
  const r = await get(viewer, `/logo?url=${q('http://127.0.0.2:' + prov.address().port + '/logo.png')}`);
  assert.equal(r.status, 502, 'an odd port on an unknown host');
  assert.equal((await get(viewer, `/logo?url=${q(prov.base + '/logo.png')}`)).status, 200, 'the provider’s own host, any port');
});
