// Deleting several recordings at once (recorder.js POST /recordings/delete-many): the same rules as one at a time.
// Only your own (an admin: anyone's); Keep is respected; recordings still to come or running are left alone; one
// shared with another profile only leaves your list; the video files go.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fakeProvider, loadProxy, tempDataDir, follow } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
let prov, px, recDir;
test.before(async () => {
  prov = await fakeProvider();
  recDir = tempDataDir();
  px = await loadProxy({ PIN, ADMIN_PIN, RECORD_DIR: recDir, RECORD_MIN_FREE_GB: '0' });
});
test.after(() => { px.getRecorder().shutdown(); px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

async function signIn() {
  const r = await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN });
  return r.headers.getSetCookie()[0].split(';')[0];
}
const get = async (c, p) => (await fetch(px.base + p, { headers: { Cookie: c } })).json();
const post = (c, p, body) => fetch(px.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c }, body: body === undefined ? undefined : JSON.stringify(body) });

test('delete several at once: own only, Keep respected, running left, shared leaves your list, files go', async () => {
  let alex = await signIn();
  alex = follow(await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: alex }, body: 'pin=' + ADMIN_PIN }), alex);
  await post(alex, '/people/save', { name: 'Alex', pin: '432100' });
  const kimId = (await (await post(alex, '/people/save', { name: 'Robin' })).json()).person.id;
  const samId = (await (await post(alex, '/people/save', { name: 'Sam' })).json()).person.id;
  let robin = await signIn();
  robin = follow(await post(robin, `/people/pick?id=${kimId}`, {}), robin);

  const jobs = px.getRecorder()._jobs();
  const now = Date.now();
  const job = (id, owners, extra = {}) => jobs.push(Object.assign({ id, owners, status: 'done', title: 'Show ' + id, ch: 'Test', url: 'x', key: 'x',
    start: now - 86400e3, end: now - 86000e3, showStart: now - 86400e3, file: '', bytes: 1000 }, extra));
  fs.writeFileSync(path.join(recDir, 'a.ts'), 'video');
  fs.writeFileSync(path.join(recDir, 'a.ts.idx.json'), '[]');
  job('aaaaaaaaa1', [kimId], { file: 'a.ts' });
  job('aaaaaaaaa2', [kimId], { status: 'missed' });
  job('aaaaaaaaa3', [kimId], { kept: true });
  job('aaaaaaaaa4', [kimId, samId]);
  job('aaaaaaaaa5', [kimId], { status: 'scheduled', start: now + 86400e3, end: now + 90000e3 });
  job('aaaaaaaaa6', [samId]);

  const r = await post(robin, '/recordings/delete-many', { ids: ['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa3', 'aaaaaaaaa4', 'aaaaaaaaa5', 'aaaaaaaaa6', 'bbbbbbbbbb', 'aaaaaaaaa1'] });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { deleted: 2, mineOnly: 1, kept: 1, running: 1, notFound: 2 });
  const jobsNow = () => px.getRecorder()._jobs();   // remove() replaces the array
  const left = jobsNow().map(j => j.id);
  assert.ok(!left.includes('aaaaaaaaa1') && !left.includes('aaaaaaaaa2'), 'deleted');
  assert.ok(left.includes('aaaaaaaaa3'), 'Keep');
  assert.deepEqual(jobsNow().find(j => j.id === 'aaaaaaaaa4').owners, [samId], 'still Sam’s');
  assert.ok(left.includes('aaaaaaaaa5') && left.includes('aaaaaaaaa6'), 'coming up; Sam’s own');
  await new Promise(res => setTimeout(res, 100));
  assert.ok(!fs.existsSync(path.join(recDir, 'a.ts')) && !fs.existsSync(path.join(recDir, 'a.ts.idx.json')), 'the video and its index are gone');
  assert.deepEqual((await get(robin, '/recordings')).list.map(j => j.id).sort(), ['aaaaaaaaa3', 'aaaaaaaaa5']);

  // Bad requests
  for (const body of [undefined, {}, { ids: 'aaaaaaaaa3' }, { ids: ['../etc/passwd'] }, { ids: Array(501).fill('aaaaaaaaa3') }]) {
    assert.equal((await post(robin, '/recordings/delete-many', body)).status, 400, JSON.stringify(body || null).slice(0, 40));
  }
  assert.equal((await fetch(px.base + '/recordings/delete-many', { headers: { Cookie: robin } })).status, 405);
  const anon = await signIn();
  assert.equal((await post(anon, '/recordings/delete-many', { ids: ['aaaaaaaaa6'] })).status, 200);
  assert.ok(jobsNow().some(j => j.id === 'aaaaaaaaa6'), 'a screen with no profile picked deletes nothing of anyone’s');
  // The admin can delete anyone's
  assert.deepEqual(await (await post(alex, '/recordings/delete-many', { ids: ['aaaaaaaaa6'] })).json(), { deleted: 1, mineOnly: 0, kept: 0, running: 0, notFound: 0 });
});
