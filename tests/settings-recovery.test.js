// A damaged settings.json is kept aside and the backup is loaded instead of silently starting empty.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadProxy, tempDataDir } = require('./helpers');

test('damaged settings.json: restored from backup, damaged copy kept', async () => {
  const dir = tempDataDir();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"crumbelton_home":{"v":"San Ant');   // cut off mid-write
  fs.writeFileSync(path.join(dir, 'settings.json.bak'), JSON.stringify({ crumbelton_home: { v: 'Denver', t: 5 } }));
  const px = await loadProxy({ PIN: '', DATA_DIR: dir });
  try {
    const s = await (await fetch(`${px.base}/settings`)).json();
    assert.equal(s.crumbelton_home.v, 'Denver');
    assert.ok(fs.readdirSync(dir).some(f => f.startsWith('settings.json.damaged-')));
  } finally { px.server.close(); }
});
