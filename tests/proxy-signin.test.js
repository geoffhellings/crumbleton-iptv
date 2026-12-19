// Sign-in by the reverse proxy in front (Google through oauth2-proxy, SIGNIN_HEADER): the PIN page is skipped
// only for a page visit from a trusted proxy carrying an account; everything else still needs the house PIN.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempDataDir } = require('./helpers');

const SERVER = path.join(__dirname, '..', 'server.js');
const PIN = 'house-pin-123';
const HEADER = 'X-Auth-Request-Email';

async function fresh(env) {
  for (const k of Object.keys(require.cache)) if (k.endsWith('server.js')) delete require.cache[k];
  Object.assign(process.env, { PIN, DATA_DIR: tempDataDir(), ALLOW_PRIVATE: '1', HOST: '127.0.0.1',
    TRUST_PROXY: '1', SIGNIN_HEADER: HEADER }, env);
  const m = require(SERVER);
  await new Promise(r => m.server.listen(0, '127.0.0.1', r));
  m.base = `http://127.0.0.1:${m.server.address().port}`;
  return m;
}
const stop = px => { px.server.close(); px.server.closeAllConnections(); };
const visit = (px, headers = {}) => fetch(`${px.base}/login`, { redirect: 'manual', headers });
const cookieOf = r => (r.headers.getSetCookie()[0] || '').split(';')[0];

test('a trusted proxy that signed the visitor in skips the PIN page', async () => {
  const px = await fresh({ TRUSTED_PROXIES: '127.0.0.1' });
  try {
    // back from Google (another site's redirect chain): first a same-site hop, no session yet
    for (const site of ['cross-site', undefined]) {
      const hop = await visit(px, site ? { [HEADER]: 'someone@example.com', 'Sec-Fetch-Site': site } : { [HEADER]: 'someone@example.com' });
      assert.equal(hop.status, 200);
      assert.match(await hop.text(), /http-equiv="refresh" content="0;url=\/login"/);
      assert.equal(hop.headers.getSetCookie().length, 0);
    }
    const r = await visit(px, { [HEADER]: 'someone@example.com', 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), '/player');
    const cookie = cookieOf(r);
    assert.match(cookie, /crumbelton_auth=[\w-]{20,}/);
    // /me says how this browser got in, so the menu can say what Sign out really does (UI-ROADMAP stage 7)
    const me = h => fetch(`${px.base}/me`, { headers: { Cookie: cookie, ...h } }).then(x => x.json());
    assert.equal((await me({ [HEADER]: 'someone@example.com' })).signIn, 'proxy');
    assert.equal((await me({})).signIn, 'pin', 'without the header: the house PIN would be asked again');
    assert.equal((await fetch(`${px.base}/settings`, { headers: { Cookie: cookie } })).status, 200);
    // each visit gets its own session, as with the PIN
    assert.notEqual(cookieOf(await visit(px, { [HEADER]: 'someone@example.com', 'Sec-Fetch-Site': 'none' })), cookie);
    // a browser that already has a session keeps it
    const again = await visit(px, { [HEADER]: 'someone@example.com', 'Sec-Fetch-Site': 'same-origin', Cookie: cookie });
    assert.equal(again.status, 303);
    assert.equal(again.headers.getSetCookie().length, 0);
  } finally { stop(px); }
});

test('without a believable header it is the PIN page, and the header opens nothing but the page visit', async () => {
  const px = await fresh({ TRUSTED_PROXIES: '127.0.0.1' });
  try {
    for (const v of [undefined, '', 'nobody', 'a@b.com,c@d.com', 'a b@c.com', 'x'.repeat(320) + '@a.com']) {
      const r = await visit(px, v === undefined ? {} : { [HEADER]: v });
      assert.equal(r.status, 200, String(v).slice(0, 20));
      assert.match(await r.text(), /house PIN/);
      assert.equal(r.headers.getSetCookie().length, 0);
    }
    // API calls and the player still need a session; the header alone is not one
    assert.equal((await fetch(`${px.base}/settings`, { headers: { [HEADER]: 'someone@example.com' } })).status, 401);
    const p = await fetch(`${px.base}/player`, { redirect: 'manual', headers: { [HEADER]: 'someone@example.com' } });
    assert.equal(p.status, 303);
    assert.equal(p.headers.get('location'), '/login');
    // a wrong PIN is still wrong
    const w = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', [HEADER]: 'someone@example.com' }, body: 'pin=wrong-pin-1' });
    assert.equal(w.status, 401);
  } finally { stop(px); }
});

test('the header is not believed from an address outside TRUSTED_PROXIES', async () => {
  const px = await fresh({ TRUSTED_PROXIES: '10.9.9.9' });
  try {
    const r = await visit(px, { [HEADER]: 'someone@example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.getSetCookie().length, 0);
  } finally { stop(px); }
});

test('SIGNIN_HEADER refuses to start without a trusted proxy or a PIN', () => {
  const run = env => spawnSync(process.execPath, [SERVER], { env: { ...process.env, PORT: '0', DATA_DIR: tempDataDir(),
    TRUST_PROXY: '', TRUSTED_PROXIES: '', ...env }, encoding: 'utf8', timeout: 10000 });
  for (const [env, why] of [
    [{ HOST: '127.0.0.1', PIN, SIGNIN_HEADER: HEADER }, /SIGNIN_HEADER needs TRUST_PROXY=1 and TRUSTED_PROXIES/],
    [{ HOST: '0.0.0.0', PIN, SIGNIN_HEADER: HEADER, TRUST_PROXY: '1' }, /SIGNIN_HEADER needs TRUST_PROXY=1 and TRUSTED_PROXIES/],
    [{ HOST: '127.0.0.1', PIN: '', SIGNIN_HEADER: HEADER, TRUST_PROXY: '1', TRUSTED_PROXIES: '127.0.0.1' }, /SIGNIN_HEADER needs a PIN/],
  ]) {
    const r = run(env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stderr, why);
  }
});

test('the server log names the account the proxy in front signed in (security review F16)', async () => {
  const px = await fresh({ TRUSTED_PROXIES: '127.0.0.1' });
  const lines = [], orig = console.log;
  console.log = (...a) => { lines.push(a.join(' ')); };
  try {
    const r = await visit(px, { [HEADER]: 'someone@example.com', 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(r.status, 303);
  } finally { console.log = orig; stop(px); }
  assert.ok(lines.some(l => /\[LOGIN\] signed in by the proxy in front as someone@example\.com from/.test(l)), lines.join('\n'));
  assert.ok(!lines.some(l => l.includes(PIN)), 'never the PIN');
});
