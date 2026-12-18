// Data files written before sealing: the proxy seals the login on start (settings, its backup, recordings,
// stream limits). Each test file runs in its own process, so this one starts its own proxy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadProxy, tempDataDir, USER, PASS } = require('./helpers');

const dir = tempDataDir();
const link = `http://provider.example/live/${USER}/${PASS}/1.ts`;
let px;
test.before(async () => {
  const profiles = { v: [{ mode: 'xtream', name: 'Home', url: 'http://provider.example', user: USER, pass: PASS }], t: 1 };
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ crumbelton_profiles: profiles }));
  fs.writeFileSync(path.join(dir, 'settings.json.bak'), JSON.stringify({ crumbelton_profiles: profiles }));
  fs.writeFileSync(path.join(dir, 'limits.json'), JSON.stringify({ [`provider.example|${USER}`]: 2 }));
  const s = Date.now() + 86400e3;
  fs.writeFileSync(path.join(dir, 'recordings.json'), JSON.stringify({
    jobs: [{ id: 'aaaaaaaaaa', url: link, key: `provider.example|${USER}`, ch: 'KMGH', title: 'Later', status: 'scheduled', start: s, end: s + 1800e3, owners: [] }],
    series: [{ id: 'bbbbbbbbbb', url: link, key: `provider.example|${USER}`, ch: 'KMGH', title: 'News', match: 'news', guide: { short: `http://provider.example/player_api.php?username=${USER}&password=${PASS}` }, seen: [] }],
  }));
  px = await loadProxy({ DATA_DIR: dir, RECORD_DIR: tempDataDir(), PIN: 'family-pin-1' });
  px.getRecorder();   // start() does this in real use
  await new Promise(r => setTimeout(r, 300));   // its save runs a moment after it starts
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); });

test('files from before sealing: the login is sealed on start, and still works', () => {
  for (const f of ['settings.json', 'settings.json.bak', 'recordings.json', 'limits.json']) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!text.includes(USER) && !text.includes(PASS), f + ' still holds the login');
  }
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'recordings.json'), 'utf8'));
  assert.match(rec.jobs[0].url, /^enc1:/);
  assert.match(rec.series[0].guide, /^enc1:/);
  // the stream limit kept its number under the hashed account key
  assert.deepEqual(Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'limits.json'), 'utf8'))), [2]);
  assert.equal(px.accountKey(link), Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'limits.json'), 'utf8')))[0]);
});
