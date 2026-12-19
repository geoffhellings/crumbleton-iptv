// Series recordings (recorder.js): a rule finds every airing of a title on a channel in the guide (Xtream short
// guide with descriptions, or the full XMLTV guide by tvg-id) and schedules each as a recording. Repeats are
// skipped, "keep" deletes older ones, removing the rule cancels what's still to come. Also: back-to-back shows
// on one channel overlap by their padding (one shared stream, RELIABILITY.md stage 2), and the guide slice reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { fakeProvider, loadProxy, tempDataDir, USER, PASS, waitFor } = require('./helpers');

let prov, px;
test.before(async () => {
  prov = await fakeProvider();
  px = await loadProxy({ PIN: '', RECORD_DIR: tempDataDir(), RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

const post = (p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const all = async () => (await (await fetch(px.base + '/recordings')).json());
const shortGuide = () => `${prov.base}/player_api.php?username=${USER}&password=${PASS}&action=get_short_epg&stream_id=7&limit=30`;

test('series from the short guide: on now, new episodes, repeats skipped, (New) and ᴺᵉʷ match', async () => {
  const r = await post('/recordings/series', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title: 'Daily Pattern', guide: { short: shortGuide() }, keep: 1, max: 2 });
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.series.title, 'Daily Pattern');
  assert.equal(d.series.keep, 1);
  assert.ok(!JSON.stringify(d).includes(USER), 'no links or logins sent back');
  const titles = d.list.map(j => j.desc).sort();
  assert.deepEqual(titles, ['Episode one', 'Episode three', 'Episode two'], 'the repeat of episode one, other shows and far-off ones are left out');
  assert.ok(d.list.every(j => j.series === d.series.id));
  // the one on now starts at once
  await waitFor(async () => (await all()).list.some(j => j.desc === 'Episode one' && j.status === 'recording'), 8000);
  const g = await all();
  assert.equal(g.series.length, 1);
  assert.equal(g.series[0].recorded, 0);
  assert.ok(g.series[0].next);

  // Making it again updates the rule (no second one, no duplicate recordings)
  const again = await (await post('/recordings/series', { url: prov.base + '/vid/live.ts', ch: 'Test pattern TS', title: 'daily pattern', guide: { short: shortGuide() }, keep: 1, max: 2 })).json();
  assert.equal(again.series.id, d.series.id);
  assert.equal((await all()).list.filter(j => j.series === d.series.id).length, 3);

  // keep 1: when the new one finishes, older recordings of the series are deleted
  const jobs = px.getRecorder()._jobs();
  for (const n of [1, 2]) jobs.push({ id: 'old000000' + n, series: d.series.id, status: 'done', title: 'Daily Pattern', ch: 'Test pattern TS',
    url: 'x', key: 'x', start: Date.now() - n * 86400e3, end: Date.now() - n * 86400e3 + 60e3, showStart: Date.now() - n * 86400e3, desc: 'Old ' + n, file: '' });
  const now = (await all()).list.find(j => j.desc === 'Episode one');
  await waitFor(async () => (await all()).list.find(j => j.id === now.id).bytes > 0);
  await post(`/recordings/stop?id=${now.id}`);
  await waitFor(async () => !(await all()).list.some(j => j.id.startsWith('old')));
  const after = await all();
  assert.equal(after.list.find(j => j.id === now.id).status, 'done');
  assert.equal(after.list.filter(j => j.series === d.series.id && j.status === 'done').length, 1);
  assert.equal(after.series[0].recorded, 1);

  // Removing the series cancels what's still to come and keeps what's recorded
  assert.equal((await post(`/recordings/series/delete?id=${d.series.id}`)).status, 200);
  const gone = await all();
  assert.equal(gone.series.length, 0);
  assert.deepEqual(gone.list.filter(j => j.series === d.series.id).map(j => j.status), ['done']);
  await post(`/recordings/delete?id=${now.id}`);
});

test('series from the full guide (XMLTV, by tvg-id)', async () => {
  const url = `${prov.base}/live/${USER}/${PASS}/1.ts`;
  const r = await (await post('/recordings/series', { url, ch: 'KMGH ABC', title: 'Later Show', guide: { xmltv: prov.base + '/xmltv.php', id: 'kmgh.us' }, keep: 0 })).json();
  assert.equal(r.series.fullGuide, true);
  assert.equal(r.list.length, 1);
  assert.equal(r.list[0].title, 'Later Show');
  assert.equal(r.list[0].status, 'scheduled');
  assert.equal(r.list[0].start, r.list[0].showStart - 60000);
  await post(`/recordings/series/delete?id=${r.series.id}`);
  assert.equal((await all()).list.length, 0);
});

test('series: refused without a guide or title; a guide that fails is reported', async () => {
  const url = prov.base + '/vid/live.ts';
  assert.equal((await post('/recordings/series', { url, title: 'X' })).status, 400);
  assert.equal((await post('/recordings/series', { url, title: '', guide: { short: shortGuide() } })).status, 400);
  assert.equal((await post('/recordings/series', { url, title: 'X', guide: { xmltv: 'file:///etc/passwd', id: 'a' } })).status, 400);
  const r = await (await post('/recordings/series', { url, ch: 'C', title: 'Nothing', guide: { short: prov.base + '/no-such-guide' } })).json();
  assert.match(r.series.error, /^Couldn’t read the guide/);
  assert.equal((await post(`/recordings/series/delete?id=${r.series.id}`)).status, 200);
  assert.equal((await post(`/recordings/series/delete?id=${r.series.id}`)).status, 404);
});

test('back-to-back shows on one channel keep their padding (they overlap; one shared stream records both)', async () => {
  const url = `${prov.base}/live/${USER}/${PASS}/2.ts`;
  const t = Math.floor(Date.now() / 1000) + 86400;
  const a = (await (await post('/recordings', { url, ch: 'KUSA', title: 'First', s: t, e: t + 1800 })).json()).job;
  const b = (await (await post('/recordings', { url, ch: 'KUSA', title: 'Second', s: t + 1800, e: t + 3600 })).json()).job;
  const c = (await (await post('/recordings', { url, ch: 'KUSA', title: 'Before', s: t - 1800, e: t })).json()).job;
  assert.notEqual(a.id, b.id);
  assert.equal(a.end, (t + 1800) * 1000 + 120000, 'the first keeps its 2 extra minutes');
  assert.equal(b.start, (t + 1800) * 1000 - 60000, 'the second keeps its minute early');
  assert.equal(c.end, t * 1000 + 120000, 'one added before keeps its 2 minutes late');
  const same = await (await post('/recordings', { url, ch: 'KUSA', title: 'First', s: t, e: t + 1800 })).json();
  assert.equal(same.existed, true);
  for (const j of [a, b, c]) await post(`/recordings/stop?id=${j.id}`);
});

test('guide slice: one channel out of the guide text', () => {
  const json = JSON.stringify({ at: 1, ch: { 'a.us': [[1, 2, 'x ]] "q" \\']], 'kmgh.us': [[7, 8, 'News']] } });
  assert.deepEqual(px.guideSlice(json, 'a.us'), [[1, 2, 'x ]] "q" \\']]);
  assert.deepEqual(px.guideSlice(json, 'kmgh.us'), [[7, 8, 'News']]);
  assert.deepEqual(px.guideSlice(json, 'none'), []);
});
