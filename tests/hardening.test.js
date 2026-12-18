// v11 hardening: host check without a PIN, guide robustness, settings validation and safe saving.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, q } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

// fetch() can't set Host, so use http.request
function getWithHost(host, p = '/health') {
  const port = px.server.address().port;
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: host } }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => resolve({ status: res.statusCode, body: b }));
    }).on('error', reject);
  });
}

test('no PIN: only local host names are answered (DNS rebinding)', async () => {
  const port = px.server.address().port;
  for (const h of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, 'LOCALHOST'])
    assert.equal((await getWithHost(h)).status, 200, h);
  for (const h of [`evil.example:${port}`, '192.168.1.50:3000', '127.0.0.1.evil.example'])
    assert.equal((await getWithHost(h, '/settings')).status, 403, h);
});

test('guide: an odd channel id like __proto__ no longer hangs the guide', async () => {
  const r = await fetch(`${px.base}/epg?url=${q(prov.base + '/xmltv-odd.php')}`, { signal: AbortSignal.timeout(5000) });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ch['kmgh.us'].length, 2);
  assert.equal(j.ch['__proto__'][0][2], 'Odd id');
});

test('guide: a download that is cut off answers 502, and the next request tries again', async () => {
  const url = `${px.base}/epg?url=${q(prov.base + '/xmltv-cut.php')}`;
  const r1 = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.equal(r1.status, 502);
  const r2 = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.equal(r2.status, 502);
});

const post = body => fetch(`${px.base}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

test('settings: bad timestamps are ignored, far-future ones are capped', async () => {
  let s = await post({ crumbelton_sort: { v: 'az', t: 'yesterday' }, crumbelton_hidden: { v: ['UK'], t: -5 } });
  assert.equal(s.crumbelton_sort, undefined);
  assert.equal(s.crumbelton_hidden, undefined);
  s = await post({ crumbelton_sort: { v: 'az', t: 1e15 } });
  assert.equal(s.crumbelton_sort.v, 'az');
  assert.ok(s.crumbelton_sort.t <= Date.now() + 5 * 60 * 1000 + 1000);
  // a normal later change from another screen still wins
  s = await post({ crumbelton_sort: { v: 'za', t: Date.now() + 6 * 60 * 1000 } });
  assert.equal(s.crumbelton_sort.v, 'za');
});

test('settings: saved file is whole JSON, with a backup of the previous copy', async () => {
  await post({ crumbelton_home: { v: 'A', t: Date.now() } });
  await post({ crumbelton_home: { v: 'B', t: Date.now() + 1 } });
  const dir = process.env.DATA_DIR;
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).crumbelton_home.v, 'B');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json.bak'), 'utf8')).crumbelton_home.v, 'A');
  assert.ok(!fs.existsSync(path.join(dir, 'settings.json.tmp')));
});
