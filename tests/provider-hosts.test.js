// PROVIDER_HOSTS: only listed provider/CDN names (and their subdomains) may be fetched, redirects included.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, q } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '', PROVIDER_HOSTS: 'localhost' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); });

test('listed host is fetched, others are refused', async () => {
  const port = new URL(prov.base).port;
  const ok = await fetch(`${px.base}/fetch?url=${q(`http://localhost:${port}/player_api.php`)}`);
  assert.equal(ok.status, 200);
  const no = await fetch(`${px.base}/fetch?url=${q(`http://127.0.0.1:${port}/player_api.php`)}`);
  assert.equal(no.status, 502);
  assert.match(await no.text(), /not one of the provider's hosts \(PROVIDER_HOSTS\)/);
});
