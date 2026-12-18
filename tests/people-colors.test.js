// A new profile gets a colour nobody has yet (UI-ROADMAP stage 7), so the faces on Who's watching look different even after
// someone was removed; one chosen on purpose is kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPeople, COLORS } = require('../people');
const { tempDataDir } = require('./helpers');

test('new profiles take the first free colour; a chosen one is kept', async () => {
  const pp = createPeople({ dataDir: tempDataDir() });
  const add = async (name, extra = {}) => { const r = await pp.saveOne({ name, ...extra }); assert.ok(!r.error, r.error); return pp.list().find(p => p.name === name); };
  const a = await add('Ann'), b = await add('Bea'), c = await add('Cal');
  assert.deepEqual([a.color, b.color, c.color], COLORS.slice(0, 3));
  pp.removeOne(b.id);
  const d = await add('Dee');
  assert.equal(d.color, COLORS[1], 'the colour Bea left is free again, not a repeat of Ann or Cal');
  const e = await add('Eve', { color: COLORS[0] });
  assert.equal(e.color, COLORS[0], 'chosen on purpose: kept even if taken');
  const f = await add('Fay');
  assert.equal(f.color, COLORS[3]);
});
