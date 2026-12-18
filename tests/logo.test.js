// /logo: fetches every channel logo for the player (so screens never contact logo hosts). Images only, 1 MB cap, behind the PIN, SVG sandboxed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, q } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); });

const logo = p => fetch(`${px.base}/logo?url=${q(prov.base + p)}`);

test('a PNG logo is relayed with an image type and a cache header', async () => {
  const r = await logo('/logo.png');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('cache-control'), /max-age=86400/);
  const b = Buffer.from(await r.arrayBuffer());
  assert.equal(b[1], 0x50);
});

test('the type comes from the file, not a missing or wrong header', async () => {
  const r = await logo('/logo.bin');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
});

test('a page that only claims to be an image is refused', async () => {
  const r = await logo('/logo-fake.png');
  assert.equal(r.status, 415);
});

test('SVG logos are sandboxed so they cannot run script on this site', async () => {
  const r = await logo('/logo.svg');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/svg+xml');
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
});

test('logos over 1 MB, missing logos and bad requests fail cleanly', async () => {
  assert.equal((await logo('/logo-huge.png')).status, 413);
  assert.equal((await logo('/nope.png')).status, 502);
  assert.equal((await fetch(`${px.base}/logo`)).status, 400);
  assert.equal((await fetch(`${px.base}/logo?url=${q('file:///etc/passwd')}`)).status, 502);
});

test('other websites cannot use it', async () => {
  const r = await fetch(`${px.base}/logo?url=${q(prov.base + '/logo.png')}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r.status, 403);
});

test('sniffImage recognises common formats', () => {
  const { sniffImage } = px;
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), ''), 'image/jpeg');
  assert.equal(sniffImage(Buffer.from('GIF89a......'), ''), 'image/gif');
  assert.equal(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '), ''), 'image/webp');
  assert.equal(sniffImage(Buffer.from('<?xml version="1.0"?>\n<svg></svg>'), ''), 'image/svg+xml');
  assert.equal(sniffImage(Buffer.from('<html></html>'), 'image/png'), '');
});
