// Startup gate and session persistence across restarts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');
const { tempDataDir } = require('./helpers');

const SERVER = path.join(__dirname, '..', 'server.js');
function run(env) {
  // These all refuse before listening, so nothing is opened on the network
  return spawnSync(process.execPath, [SERVER], { env: { ...process.env, PORT: '0', DATA_DIR: tempDataDir(), ...env }, encoding: 'utf8', timeout: 10000 });
}

test('refuses to start on the network without a real PIN', () => {
  for (const [PIN, why] of [['', 'no PIN'], ['change-me', 'change-me'], ['1234', 'shorter than 8']]) {
    const r = run({ HOST: '0.0.0.0', PIN });
    assert.equal(r.status, 1, PIN);
    assert.match(r.stderr, /NOT STARTED/);
    assert.match(r.stderr, new RegExp(why));
  }
});

test('refuses TRUST_PROXY=1 without TRUSTED_PROXIES on the network', () => {
  const r = run({ HOST: '0.0.0.0', PIN: 'good-pin-123', TRUST_PROXY: '1', TRUSTED_PROXIES: '' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /TRUST_PROXY=1 needs TRUSTED_PROXIES/);
});

test('refuses a short ADMIN_PIN or one that equals the PIN', () => {
  for (const [ADMIN_PIN, why] of [['short', 'ADMIN_PIN is shorter'], ['good-pin-123', 'ADMIN_PIN is the same as PIN']]) {
    const r = run({ HOST: '0.0.0.0', PIN: 'good-pin-123', ADMIN_PIN });
    assert.equal(r.status, 1, ADMIN_PIN);
    assert.match(r.stderr, new RegExp(why));
  }
});

test('sessions survive a restart, and end when the PIN changes', async () => {
  const dir = tempDataDir();
  const fresh = async (PIN) => {
    for (const k of Object.keys(require.cache)) if (k.endsWith('server.js')) delete require.cache[k];
    Object.assign(process.env, { PIN, DATA_DIR: dir, ALLOW_PRIVATE: '1', HOST: '127.0.0.1' });
    const m = require(SERVER);
    await new Promise(r => m.server.listen(0, '127.0.0.1', r));
    m.base = `http://127.0.0.1:${m.server.address().port}`;
    return m;
  };
  let px = await fresh('first-pin-123');
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=first-pin-123' });
  const cookie = r.headers.getSetCookie()[0].split(';')[0];
  px.server.close();

  px = await fresh('first-pin-123');
  assert.equal((await fetch(`${px.base}/settings`, { headers: { Cookie: cookie } })).status, 200);
  px.server.close();

  px = await fresh('second-pin-456');
  assert.equal((await fetch(`${px.base}/settings`, { headers: { Cookie: cookie } })).status, 401);
  px.server.close();
});

test('admin rights survive a restart, and end when ADMIN_PIN changes', async () => {
  const dir = tempDataDir();
  const fresh = async (ADMIN_PIN) => {
    for (const k of Object.keys(require.cache)) if (k.endsWith('server.js')) delete require.cache[k];
    Object.assign(process.env, { PIN: 'family-pin-1', ADMIN_PIN, DATA_DIR: dir, ALLOW_PRIVATE: '1', HOST: '127.0.0.1' });
    const m = require(SERVER);
    await new Promise(r => m.server.listen(0, '127.0.0.1', r));
    m.base = `http://127.0.0.1:${m.server.address().port}`;
    return m;
  };
  const form = (body, cookie) => ({ method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body });
  let px = await fresh('admin-pin-99');
  let cookie = (await fetch(`${px.base}/login`, form('pin=family-pin-1'))).headers.getSetCookie()[0].split(';')[0];
  const un = await fetch(`${px.base}/admin/unlock`, form('pin=admin-pin-99', cookie));
  assert.equal(un.status, 200);
  cookie = un.headers.getSetCookie()[0].split(';')[0];   // a new cookie with the admin rights
  px.server.close();

  px = await fresh('admin-pin-99');
  assert.equal((await fetch(`${px.base}/watching`, { headers: { Cookie: cookie } })).status, 200);
  px.server.close();

  px = await fresh('new-admin-77');
  assert.equal((await fetch(`${px.base}/settings`, { headers: { Cookie: cookie } })).status, 200);   // still signed in
  assert.equal((await fetch(`${px.base}/watching`, { headers: { Cookie: cookie } })).status, 403);  // no longer admin
  px.server.close(); px.server.closeAllConnections();
  delete process.env.ADMIN_PIN;
});
