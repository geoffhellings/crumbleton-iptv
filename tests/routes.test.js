// The route table (router.js): every path declares its methods and who may use it, and the router enforces
// that before any handler runs. These tests walk the whole table, so a new route can't slip in open.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy } = require('./helpers');
const { checkRoutes } = require('../router');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN, ADMIN_PIN }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const form = body => ({ method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
async function signIn() {
  const r = await fetch(`${px.base}/login`, form('pin=' + encodeURIComponent(PIN)));
  return r.headers.getSetCookie()[0].split(';')[0];
}
// One request to a route with its first method; a junk query (no handler should ever see it when refused)
function call(route, headers = {}, method = route.methods[0]) {
  return fetch(`${px.base}${route.path}?url=http%3A%2F%2Fexample.invalid%2Fx&sid=aaaaaaaa1&ts=aaaaaaaa1&id=x`, {
    method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'POST' ? '{}' : undefined,
  });
}

test('the table: every route says its methods and access; sensitive routes say the right thing', () => {
  const byPath = new Map(px.ROUTES.map(r => [r.path, r]));
  for (const r of px.ROUTES) {
    assert.ok(['public', 'page', 'app', 'admin', 'manage'].includes(r.access), `${r.path} access`);
    assert.ok(r.methods.length, `${r.path} methods`);
  }
  // only these are open without the PIN (the two /c/ ones need a cast token: tests/cast.test.js)
  const open = px.ROUTES.filter(r => r.access === 'public').map(r => r.path)
    .filter(p => !p.startsWith('/icons/') && !p.startsWith('/vendor/'));
  assert.deepEqual(open.sort(), ['/c/piece', '/c/play.m3u8', '/health', '/login', '/logout', '/manifest.webmanifest', '/notify-sw.js']);
  for (const p of ['/admin/stop', '/watching', '/recordings/settings']) assert.equal(byPath.get(p).access, 'admin', p);
  for (const p of ['/streams/limit', '/people/save', '/people/delete']) assert.equal(byPath.get(p).access, 'manage', p);
  // anything that reaches a playback, a rewind copy or a recording names who must own it
  for (const r of px.ROUTES) {
    if (/^\/(stream$|streams\/(release|stopped)$|timeshift\/)/.test(r.path)) assert.ok(r.owner, `${r.path} has an owner rule`);
    if (r.path.startsWith('/timeshift/')) assert.equal(r.owner, 'ts', r.path);
    if (r.path.startsWith('/recordings') && r.access !== 'admin') assert.equal(r.owner, 'recording', r.path);
  }
  assert.equal(byPath.get('/streams/release').owner, 'sid');
});

test('a malformed table stops the proxy from starting', () => {
  const h = () => {};
  const ok = { path: '/a', methods: ['GET'], access: 'app', handler: h };
  assert.doesNotThrow(() => checkRoutes([ok]));
  assert.throws(() => checkRoutes([{ ...ok, access: undefined }]), /access/);
  assert.throws(() => checkRoutes([{ ...ok, access: 'everyone' }]), /access/);
  assert.throws(() => checkRoutes([{ ...ok, methods: [] }]), /methods/);
  assert.throws(() => checkRoutes([{ ...ok, methods: ['DELETE'] }]), /methods/);
  assert.throws(() => checkRoutes([ok, { ...ok }]), /twice/);
  assert.throws(() => checkRoutes([{ ...ok, owner: 'nobody' }]), /owner/);
  assert.throws(() => checkRoutes([{ ...ok, handler: undefined }]), /handler/);
});

test('a stranger gets nothing from any route that isn’t public', async () => {
  for (const r of px.ROUTES.filter(x => x.access !== 'public')) {
    for (const m of r.methods) {
      const res = await call(r, {}, m);
      await res.arrayBuffer();
      if (r.access === 'page') {
        assert.equal(res.status, 303, `${m} ${r.path}`);
        assert.equal(res.headers.get('location'), '/login');
      } else {
        assert.equal(res.status, 401, `${m} ${r.path}`);
      }
    }
  }
});

test('another website gets nothing, even with the cookie', async () => {
  const c = await signIn();
  for (const r of px.ROUTES.filter(x => ['app', 'admin', 'manage'].includes(x.access))) {
    for (const site of ['cross-site', 'same-site']) {
      const res = await call(r, { Cookie: c, 'Sec-Fetch-Site': site });
      await res.arrayBuffer();
      assert.equal(res.status, 403, `${site} ${r.path}`);
    }
    const res = await call(r, { Cookie: c, Origin: 'https://evil.example' });
    await res.arrayBuffer();
    assert.equal(res.status, 403, `Origin ${r.path}`);
  }
});

test('a signed-in screen that isn’t an admin can’t use admin or manage routes', async () => {
  const c = await signIn();
  for (const r of px.ROUTES.filter(x => x.access === 'admin' || x.access === 'manage')) {
    const res = await call(r, { Cookie: c });
    assert.equal(res.status, 403, r.path);
    assert.ok((await res.json()).error, r.path);
  }
});

test('wrong method → 405 on every route; unknown paths stay closed', async () => {
  const c = await signIn();
  for (const r of px.ROUTES) {
    if (r.methods.includes('POST') && r.methods.includes('GET')) continue;
    const other = r.methods.includes('POST') ? 'GET' : 'POST';
    const res = await call(r, { Cookie: c }, other);
    await res.arrayBuffer();
    assert.equal(res.status, 405, `${other} ${r.path}`);
  }
  for (const m of ['PUT', 'DELETE', 'PATCH']) {
    const res = await fetch(`${px.base}/settings`, { method: m, headers: { Cookie: c } });
    assert.equal(res.status, 405, m);
  }
  assert.equal((await fetch(`${px.base}/nope`)).status, 401, 'a stranger: no hint what exists');
  assert.equal((await fetch(`${px.base}/nope`, { headers: { Cookie: c } })).status, 404);
  assert.equal((await fetch(`${px.base}/nope`, { method: 'POST', headers: { Cookie: c } })).status, 405);
  // a path that looks like a static file but isn't one on disk
  assert.equal((await fetch(`${px.base}/vendor/not-there.js`)).status, 401);
  assert.equal((await fetch(`${px.base}/icons/..%2Fserver.js`)).status, 401);
});

test('public routes still answer without the PIN', async () => {
  assert.equal((await fetch(`${px.base}/health`)).status, 200);
  assert.equal((await fetch(`${px.base}/manifest.webmanifest`)).status, 200);
  const sw = await fetch(`${px.base}/notify-sw.js`);
  assert.equal(sw.status, 200);
  assert.equal(sw.headers.get('cache-control'), 'no-cache');
  const icon = px.ROUTES.find(r => r.path.startsWith('/icons/'));
  assert.ok(icon, 'icons are listed');
  assert.equal((await fetch(px.base + icon.path)).status, 200);
});

// The player's stylesheet and scripts (player/): the code is for signed-in browsers only (the walkers above also
// try it as a stranger and from another website); checked on every load, so a deploy never leaves old code cached
test('the player\'s own files: signed in only, revalidated on every load, only what is on disk', async () => {
  const fs = require('fs'), path = require('path');
  const css = px.ROUTES.find(r => r.path === '/player/player.css');
  assert.ok(css, 'the stylesheet is listed');
  assert.equal(css.access, 'app');
  const c = await signIn();
  const res = await fetch(px.base + css.path, { headers: { Cookie: c, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.equal(await res.text(), fs.readFileSync(path.join(__dirname, '..', 'player', 'player.css'), 'utf8'));
  const etag = res.headers.get('etag');
  assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
  const again = await fetch(px.base + css.path, { headers: { Cookie: c, 'If-None-Match': etag } });
  assert.equal(again.status, 304, 'unchanged: not sent again');
  assert.equal((await again.arrayBuffer()).byteLength, 0);
  for (const stray of ['/player/nothing.css', '/player/../server.js', '/player/%2e%2e/server.js', '/player/js/../../server.js', '/player/']) {
    const r = await fetch(px.base + stray, { headers: { Cookie: c }, redirect: 'manual' });
    await r.arrayBuffer();
    assert.ok(r.status === 404 || r.status === 303 || r.status === 401, `${stray}: ${r.status}`);
    assert.notEqual(r.status, 200, stray);
  }
  // the page asks for it
  const page = await (await fetch(px.base + '/player', { headers: { Cookie: c } })).text();
  assert.match(page, /<link rel="stylesheet" href="\/player\/player\.css">/);
});

// The Docker image copies files by name: a module server.js needs but the image leaves out would stop the
// container on the server at start, after a test run on the PC had passed.
test('the Docker image copies every module the proxy loads', () => {
  const fs = require('fs'), path = require('path');
  const root = path.join(__dirname, '..');
  const copied = new Set();
  for (const line of fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8').split('\n')) {
    const m = /^COPY\s+(.+)\s+\S+$/.exec(line.trim());
    if (m) for (const name of m[1].split(/\s+/)) copied.add(name);
  }
  const needed = new Set(['server.js']), todo = ['server.js'];
  while (todo.length) {
    const text = fs.readFileSync(path.join(root, todo.pop()), 'utf8');
    for (const m of text.matchAll(/require\('\.\/([a-z0-9-]+)(?:\.js)?'\)/g)) {
      const name = m[1] + '.js';
      if (!needed.has(name)) { needed.add(name); todo.push(name); }
    }
  }
  for (const name of needed) assert.ok(copied.has(name), `Dockerfile COPY is missing ${name}`);
  // the page and every file it loads from player/ (served from disk: missing from the image, the page wouldn't work)
  assert.ok(copied.has('player.html'), 'Dockerfile COPY is missing player.html');
  if (px.ROUTES.some(r => r.path.startsWith('/player/'))) assert.ok(copied.has('player'), 'Dockerfile COPY is missing the player folder');
});

// soundfix.js runs ffmpeg for Dolby Digital channels: without it in the image those channels stay silent on the server
test('the Docker image installs ffmpeg', () => {
  const text = require('fs').readFileSync(require('path').join(__dirname, '..', 'Dockerfile'), 'utf8');
  assert.match(text, /^RUN apk add --no-cache ffmpeg$/m);
});
