// PIN sign-in: per-browser sessions, sign-out, lockouts, reverse-proxy headers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadProxy } = require('./helpers');

const PIN = 'testpin-1234';
let px;
test.before(async () => { px = await loadProxy({ PIN, TRUST_PROXY: '1', TRUSTED_PROXIES: '127.0.0.1' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); });

const login = (pin, headers = {}) => fetch(`${px.base}/login`, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
  body: 'pin=' + encodeURIComponent(pin),
});
const cookieOf = r => (r.headers.getSetCookie()[0] || '').split(';')[0];
const withCookie = (c, p = '/settings', opts = {}) => fetch(px.base + p, { redirect: 'manual', ...opts, headers: { Cookie: c, ...(opts.headers || {}) } });

test('locked without a PIN session', async () => {
  const r = await fetch(`${px.base}/player`, { redirect: 'manual' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login');
  assert.equal((await fetch(`${px.base}/settings`)).status, 401);
  assert.equal((await fetch(`${px.base}/logo?url=x`)).status, 401);
  assert.equal((await fetch(`${px.base}/health`)).status, 200);   // stays open for Docker
});

test('the PIN page uses the player fonts and icon, which load before sign-in', async () => {
  const html = await (await fetch(`${px.base}/login`)).text();
  for (const p of ['/vendor/fonts/fonts.css', '/icons/icon.svg?v=20', '/icons/mark.svg?v=20']) {
    assert.ok(html.includes(`"${p}"`), p);
    assert.equal((await fetch(px.base + p)).status, 200, p);
  }
  assert.match(html, /<label for="pin">PIN<\/label>/);
});

test('each sign-in gets its own random session; sign-out ends only that one', async () => {
  const a = cookieOf(await login(PIN)), b = cookieOf(await login(PIN));
  assert.ok(a && b && a !== b);
  assert.equal((await withCookie(a)).status, 200);
  assert.equal((await withCookie(b)).status, 200);
  // GET /logout does nothing (a link on another site can't sign you out)
  await withCookie(a, '/logout');
  assert.equal((await withCookie(a)).status, 200);
  // cross-site POST is refused
  assert.equal((await withCookie(a, '/logout', { method: 'POST', headers: { Origin: 'https://evil.example' } })).status, 403);
  // POST /logout ends the session for good, even if the cookie was copied
  const out = await withCookie(a, '/logout', { method: 'POST' });
  assert.equal(out.status, 303);
  assert.equal((await withCookie(a)).status, 401);
  assert.equal((await withCookie(b)).status, 200);
});

test('old-style and malformed cookies are refused cleanly', async () => {
  const oldStyle = crypto.createHmac('sha256', PIN).update('crumbelton-auth-v1').digest('hex');
  assert.equal((await withCookie(`crumbelton_auth=${oldStyle}`)).status, 401);
  const r = await withCookie('crumbelton_auth=%E0%A4%A', '/settings', { signal: AbortSignal.timeout(3000) });
  assert.equal(r.status, 401);
});

test('sessions file holds hashes only, never the token or the PIN', async () => {
  const c = cookieOf(await login(PIN));
  const token = decodeURIComponent(c.split('=')[1]);
  const text = fs.readFileSync(path.join(process.env.DATA_DIR, 'sessions.json'), 'utf8');
  assert.ok(!text.includes(token));
  assert.ok(!text.includes(PIN));
  assert.ok(text.includes(crypto.createHash('sha256').update(token).digest('hex')));
});

test('cookie is Secure behind an HTTPS reverse proxy', async () => {
  const plain = (await login(PIN)).headers.getSetCookie()[0];
  assert.ok(!/;\s*Secure/i.test(plain));
  const viaHttps = (await login(PIN, { 'X-Forwarded-Proto': 'https' })).headers.getSetCookie()[0];
  assert.match(viaHttps, /;\s*Secure/i);
});

test('5 wrong PINs lock out that address only (X-Forwarded-For from a local proxy)', async () => {
  const ip = { 'X-Forwarded-For': '203.0.113.5' };
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong', ip)).status, 401);
  assert.equal((await login(PIN, ip)).status, 429);
  assert.equal((await login(PIN, { 'X-Forwarded-For': '203.0.113.6' })).status, 303);
});

test('50 wrong PINs from many addresses pause sign-in for everyone; signed-in browsers keep working', async () => {
  const c = cookieOf(await login(PIN, { 'X-Forwarded-For': '198.51.100.1' }));
  for (let i = 0; i < 45; i++) await login('wrong', { 'X-Forwarded-For': `198.51.100.${10 + i}` });
  assert.equal((await login(PIN, { 'X-Forwarded-For': '198.51.100.250' })).status, 429);
  assert.equal((await withCookie(c)).status, 200);
});
