// With ALLOW_PRIVATE off, the proxy must refuse private / local addresses.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, q } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '', ALLOW_PRIVATE: '0' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); });

test('private addresses are blocked (direct IP and hostname)', async () => {
  const port = new URL(prov.base).port;
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    const r = await fetch(`${px.base}/fetch?url=${q(`http://${host}:${port}/player_api.php`)}`);
    assert.equal(r.status, 502, host);
    assert.match(await r.text(), /Blocked private address|ECONNREFUSED/, host);
  }
});

test('non-http schemes are refused', async () => {
  const r = await fetch(`${px.base}/fetch?url=${q('file:///etc/passwd')}`);
  assert.equal(r.status, 502);
  assert.match(await r.text(), /Only http\/https/);
});
