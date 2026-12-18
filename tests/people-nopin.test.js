// No PIN (this PC only): picking a profile gives the browser a session just to remember the person.
// (After the move to sessions.js this path once called a helper that was no longer in reach.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadProxy } = require('./helpers');

let px;
test.before(async () => { px = await loadProxy({ PIN: '', ADMIN_PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); });

const post = (p, body, cookie) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

test('without a PIN, a browser can add a profile, pick it and be remembered', async () => {
  const made = await post('/people/save', { name: 'Alex', admin: true, pin: '432100' });
  assert.equal(made.status, 201);
  // the first profile is this browser's: it gets a session to remember that
  const first = made.headers.getSetCookie().find(c => /crumbelton_auth=[^;]/.test(c));
  assert.ok(first, 'a session cookie with the first profile');
  const { person } = await made.json();
  // another browser picks the profile with its PIN
  const picked = await post('/people/pick?id=' + person.id, { pin: '432100' });
  assert.equal(picked.status, 200);
  const cookie = picked.headers.getSetCookie().find(c => /crumbelton_auth=[^;]/.test(c));
  assert.ok(cookie, 'a session cookie to remember the pick');
  const me = await (await fetch(px.base + '/me', { headers: { Cookie: cookie.split(';')[0] } })).json();
  assert.equal(me.person && me.person.name, 'Alex');
});
