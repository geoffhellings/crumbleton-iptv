// Without a PIN only this PC can reach the proxy, so it is the admin; there is nothing to unlock.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProxy } = require('./helpers');

let px;
test.before(async () => { px = await loadProxy({ PIN: '', ADMIN_PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); });

test('no PIN: admin without unlocking, and the list is open', async () => {
  assert.deepEqual(await (await fetch(`${px.base}/me`)).json(), { admin: true, adminFor: 0, adminLapsed: false, canUnlock: false, manage: true, people: false, person: null, kids: false, limited: false, signIn: 'open' });
  const r = await fetch(`${px.base}/watching`);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).list, []);
  assert.equal((await fetch(`${px.base}/admin/unlock`, { method: 'POST', body: 'pin=x' })).status, 404);
});
