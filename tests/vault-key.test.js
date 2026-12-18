// A data key that doesn't open the saved logins (KEY_FILE or DATA_KEY changed): the file is kept aside as it
// was, and the proxy starts without saved logins instead of losing or overwriting them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createVault } = require('../vault');
const { loadProxy, tempDataDir } = require('./helpers');

test('a wrong data key: the sealed logins are kept aside, nothing is lost', async () => {
  const dir = tempDataDir();
  const sealed = createVault(crypto.randomBytes(32)).sealJson([{ mode: 'xtream', name: 'Home', url: 'http://p.example', user: 'u', pass: 'p' }], 'settings.profiles');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ crumbelton_profiles: { v: sealed, t: 1 } }));
  const px = await loadProxy({ DATA_DIR: dir, RECORD_DIR: tempDataDir(), DATA_KEY: crypto.randomBytes(32).toString('hex') });
  try {
    const aside = fs.readdirSync(dir).find(f => f.startsWith('settings.json.locked-'));
    assert.ok(aside, 'kept aside');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, aside), 'utf8')).crumbelton_profiles.v, sealed);
    assert.ok(!fs.existsSync(path.join(dir, '.data.key')), 'DATA_KEY given: no key file made');
  } finally { px.server.close(); }
});
