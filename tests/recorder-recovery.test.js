// Recording recovery never loses a file it could not measure (RELIABILITY.md stage 1). A recording's size is read
// with fs.statSync after a restart; a failure that isn't "no such file" (EIO, EACCES, an unmounted recordings disk)
// leaves the recording, its file and its file reference alone and is tried again on the next tick. After
// `recoverTries` tries it is marked failed, and the file is still kept. Missing and empty files are told apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDataDir, waitFor } = require('./helpers');
const { createRecorder, indexFile } = require('../recorder');

const FIX = fs.readFileSync(path.join(__dirname, 'fixtures', 'ts', 'live.ts'));
const WHOLE = FIX.length - FIX.length % 188;

const made = [];
test.after(() => { for (const r of made) r.shutdown(); });

// Makes fs.statSync (and, with `read`, the index read) fail for files whose name ends with `suffix` until undone
function breakFs(suffix, { code = 'EIO', read = false } = {}) {
  const realStat = fs.statSync;
  fs.statSync = (p, ...rest) => {
    if (String(p).endsWith(suffix)) { const e = new Error(code + ': simulated'); e.code = code; throw e; }
    return realStat(p, ...rest);
  };
  return () => { fs.statSync = realStat; };
}

function setup(jobs, { recoverTries, readFails } = {}) {
  const dataDir = tempDataDir(), recordDir = tempDataDir();
  fs.writeFileSync(path.join(dataDir, 'recordings.json'), JSON.stringify({ jobs, series: [] }));
  for (const j of jobs) if (j._data) { fs.writeFileSync(path.join(recordDir, j.file), j._data); delete j._data; }
  const calls = [], errs = [];
  const fails = { left: readFails || 0 };
  const rec = createRecorder({
    dataDir, recordDir, minFree: 0, accountKey: () => 'k', plays: new Map(), inUse: () => 0, recoverTries,
    log: () => {}, logErr: (...x) => errs.push(x.join(' ')),
    fetchRemote: url => { calls.push(url); return { cancel() {} }; },   // the provider never answers
    indexFile: (file, cb) => {
      if (fails.left > 0) { fails.left--; const e = new Error('EIO: simulated read'); e.code = 'EIO'; return setImmediate(() => cb(e)); }
      indexFile(file, cb);
    },
  });
  made.push(rec);
  return { rec, calls, errs, recordDir, fails };
}
const job = (id, over) => Object.assign({ id, url: 'http://provider.test/live/u/p/1.ts', ch: 'KMGH ABC', title: 'News ' + id,
  status: 'recording', file: id + '.ts', key: 'k', start: Date.now() - 7200e3, startedAt: Date.now() - 7200e3, created: Date.now() - 7300e3 }, over);
const settle = () => new Promise(r => setTimeout(r, 100));

test('ended while off, size unreadable: kept as it is, then recovered once the size can be read', async () => {
  const undo = breakFs('a.ts');
  const { rec, recordDir, errs } = setup([job('a', { end: Date.now() - 60e3, _data: FIX })]);
  try {
    rec.tick(); await settle(); rec.tick(); await settle();
    const a = rec._jobs()[0];
    assert.equal(a.status, 'recording', 'left for the next try');
    assert.equal(a.file, 'a.ts', 'file reference kept');
    assert.equal(fs.readFileSync(path.join(recordDir, 'a.ts')).length, FIX.length, 'file untouched');
    assert.ok(errs.some(l => /could not be read/.test(l)), 'logged');
  } finally { undo(); }
  rec.tick();
  assert.ok(await waitFor(() => rec._jobs()[0].status === 'done'));
  const a = rec.list()[0];
  assert.equal(a.bytes, WHOLE);
  assert.equal(a.playable, true);
});

test('size stays unreadable: failed after the set number of tries, the file and its reference kept', async () => {
  const undo = breakFs('b.ts', { code: 'EACCES' });
  try {
    const { rec, recordDir } = setup([job('b', { end: Date.now() - 60e3, _data: FIX })], { recoverTries: 3 });
    for (let i = 0; i < 5; i++) { rec.tick(); await settle(); }
    const b = rec._jobs()[0];
    assert.equal(b.status, 'failed');
    assert.equal(b.file, 'b.ts', 'file reference kept');
    assert.match(b.error, /kept/);
    assert.equal(fs.readFileSync(path.join(recordDir, 'b.ts')).length, FIX.length, 'file not deleted or cut');
    assert.equal(rec.usedBytes(), 0, 'unknown size is not counted as known');
  } finally { undo(); }
});

test('recordings folder unavailable (an unmounted disk): not taken for a missing file', async () => {
  const { rec, recordDir } = setup([job('c', { end: Date.now() - 60e3, _data: FIX })]);
  const aside = recordDir + '-away';
  fs.renameSync(recordDir, aside);
  rec.tick(); await settle(); rec.tick(); await settle();
  assert.equal(rec._jobs()[0].status, 'recording', 'waits for the folder');
  assert.equal(rec._jobs()[0].file, 'c.ts');
  fs.renameSync(aside, recordDir);
  rec.tick();
  assert.ok(await waitFor(() => rec._jobs()[0].status === 'done'));
  assert.equal(rec.list()[0].bytes, WHOLE);
});

test('genuinely missing file: failed, nothing deleted; empty file: failed and removed', async () => {
  const { rec, recordDir } = setup([job('d', { end: Date.now() - 60e3 }), job('e', { end: Date.now() - 60e3, _data: Buffer.alloc(0) })]);
  rec.tick();
  assert.ok(await waitFor(() => rec._jobs().every(j => j.status === 'failed')));
  const [d, e] = rec.list();
  assert.match(d.error, /nothing was saved/);
  assert.match(e.error, /nothing was saved/);
  assert.equal(fs.existsSync(path.join(recordDir, 'e.ts')), false);
});

test('index read fails once: tried again, not finished as unplayable', async () => {
  const { rec } = setup([job('f', { end: Date.now() - 60e3, _data: FIX })], { readFails: 1 });
  rec.tick(); await settle();
  assert.equal(rec._jobs()[0].status, 'recording', 'waits for a good read');
  rec.tick();
  assert.ok(await waitFor(() => rec._jobs()[0].status === 'done'));
  assert.equal(rec.list()[0].playable, true);
});

test('resume with an unreadable size: no connection and no append until the size is known', async () => {
  const undo = breakFs('g.ts');
  const { rec, calls, recordDir } = setup([job('g', { end: Date.now() + 3600e3, _data: FIX })]);
  try {
    rec.tick(); await settle(); rec.tick(); await settle();
    assert.equal(calls.length, 0, 'not resumed blind');
    assert.equal(rec._jobs()[0].status, 'recording');
  } finally { undo(); }
  rec.tick();
  assert.ok(await waitFor(() => calls.length === 1));
  assert.equal(rec.list()[0].bytes, WHOLE, 'carries on after what was saved');
  // Stopped before the provider sent anything new: the earlier part stays
  rec.stop('g', 'done');
  const g = rec.list()[0];
  assert.equal(g.status, 'done');
  assert.equal(g.bytes, WHOLE);
  assert.equal(fs.statSync(path.join(recordDir, 'g.ts')).size, FIX.length);
});

test('resume when the index read fails: tried again before carrying on', async () => {
  const { rec, calls } = setup([job('h', { end: Date.now() + 3600e3, _data: FIX })], { readFails: 1 });
  rec.tick(); await settle();
  assert.equal(calls.length, 0);
  rec.tick();
  assert.ok(await waitFor(() => calls.length === 1));
  assert.ok(rec.list()[0].dur >= 15, 'the earlier part is still in the index');
});
