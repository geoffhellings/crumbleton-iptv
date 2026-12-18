// A big guide: the shows kept must be copies, not slices of the download (V8 keeps a whole text alive for a
// slice of it; a 135 MB guide ran the proxy out of memory on 2026-12-15).
const test = require('node:test');
const assert = require('node:assert/strict');
const v8 = require('v8'), vm = require('vm');
const { fakeProvider, loadProxy, q } = require('./helpers');

v8.setFlagsFromString('--expose_gc');
const gc = vm.runInNewContext('gc');
let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

test('an 80 MB guide: memory while reading it stays far below the download', async () => {
  gc();
  const before = process.memoryUsage().heapUsed;
  let peak = before;
  const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 10);
  const r = await fetch(`${px.base}/epg?url=${q(prov.base + '/xmltv-big.php')}`);
  assert.equal(r.status, 200);
  await r.arrayBuffer();
  clearInterval(iv);
  const grew = (peak - before) / 1048576;
  assert.ok(grew < 120, `the heap grew ${grew.toFixed(0)} MB while reading an 80 MB guide`);
});
