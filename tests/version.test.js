// One version: server.js VERSION and package.json agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('server.js VERSION matches package.json', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const v = Number(/const VERSION = (\d+);/.exec(src)[1]);
  const pkg = require('../package.json');
  assert.equal(Number(pkg.version.split('.')[0]), v);
});
