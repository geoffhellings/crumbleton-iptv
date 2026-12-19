#!/usr/bin/env node
// Endurance test (RELIABILITY.md stage 6). Runs the real proxy as a child process against a local stand-in provider
// with temporary data, and keeps it busy for ENDURANCE_MINUTES (default 10):
//   - two screens watching, switching channel every few seconds (rapid switching), each with its own rewind copy;
//   - a slow screen that stops reading (the proxy must cut it off or hold a bounded amount, never buffer without end);
//   - recordings every 30 s on the same channel, overlapping, with extra time added and taken away, some stopped early;
//   - the provider dropping every connection every 90 s;
//   - the proxy killed and started again halfway (recordings must carry on in their files);
//   - stream requests beyond the limit of 2 (refused quickly, never hung).
// At the end everything is stopped and checked: no provider connection or counted stream left, no screen in Who's
// watching, no rewind folders, every finished recording whole (188-byte packets, playable pieces, size as listed),
// storage used equal to the files on disk, and the proxy's memory and open resources not growing.
//
//   npm run test:endurance                         10 minutes
//   ENDURANCE_MINUTES=2 npm run test:endurance     a quick check
//   ENDURANCE_MINUTES=1440 npm run test:endurance  24 hours (only when asked)
//
// Nothing here touches data/, the running proxy or the real provider: it uses free local ports and a temp folder,
// which is kept (with the proxy's log, the resource samples and report.json) and named at the end.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MINUTES = Number(process.env.ENDURANCE_MINUTES || 10);
const RUN_MS = Math.max(1, MINUTES) * 60000;
const FIX = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'ts', 'live.ts'));
const PKT = FIX.subarray(0, FIX.length - FIX.length % 188);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const sum = { viewers: { opened: 0, ok: 0, refused: 0, failed: 0, slowHeaders: 0, bytes: 0 }, slow: { opened: 0, cut: 0 },
  recordings: { made: 0, scheduled: 0, extended: 0, stoppedEarly: 0, checked: 0, deleted: 0 }, drops: 0, restarts: 0, overLimit: { asked: 0, refused: 0, hung: 0 } };
const problems = [];
const note = (...x) => console.log(new Date().toISOString().slice(11, 19), ...x);

// ── Stand-in provider: /live/u/p/<n>.ts sends the test pattern again and again at about 640 KB/s ──
const provOpen = new Set();
const provider = http.createServer((req, res) => {
  const m = /^\/live\/u\/p\/(\d+)\.ts$/.exec(req.url.split('?')[0]);
  if (!m) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': 'video/mp2t' });
  provOpen.add(res);
  let at = 0;
  const t = setInterval(() => {
    const chunk = Buffer.allocUnsafe(64 * 1024 - (64 * 1024) % 188);
    for (let i = 0; i < chunk.length; i++) { chunk[i] = PKT[at]; at = (at + 1) % PKT.length; }
    res.write(chunk);
  }, 100);
  res.on('close', () => { clearInterval(t); provOpen.delete(res); });
});
const dropProvider = () => { for (const r of provOpen) r.destroy(); };

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

// ── The proxy, as a child process ──
let child = null, base = '', provBase = '';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crumbelton-endurance-'));
const DATA = path.join(tmp, 'data'), REC = path.join(tmp, 'rec'), STATS = path.join(tmp, 'stats.jsonl'), LOG = path.join(tmp, 'proxy.log');
fs.mkdirSync(DATA); fs.mkdirSync(REC);
async function startProxy(port) {
  const log = fs.openSync(LOG, 'a');
  child = spawn(process.execPath, ['--expose-gc', '--require', path.join(__dirname, 'endurance-probe.js'), path.join(ROOT, 'server.js')], {
    cwd: ROOT, stdio: ['ignore', log, log],
    env: Object.assign({}, process.env, { PORT: String(port), HOST: '127.0.0.1', DATA_DIR: DATA, RECORD_DIR: REC, RECORD_MIN_FREE_GB: '0',
      ALLOW_PRIVATE: '1', PIN: '', ADMIN_PIN: '', ENDURANCE_STATS: STATS, SOUND_FIX: 'off' }),
  });
  base = `http://127.0.0.1:${port}`;
  const me = child;
  me.on('exit', (code, signal) => {
    if (me.expectedExit) return;
    problems.push(`the proxy exited by itself (code ${code}, signal ${signal}); see ${LOG}`);
    note(`the proxy exited by itself: code ${code}, signal ${signal}`);
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/health')).ok) return; } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('the proxy did not start; see ' + LOG);
}
function killProxy() {
  return new Promise(r => { if (!child || child.exitCode != null) return r(); child.expectedExit = true; child.once('exit', r); child.kill('SIGKILL'); });
}
const q = encodeURIComponent;
// status 0 = no answer (the proxy is down for its restart): callers just carry on
const api = async (p, body) => {
  try {
    const r = await fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  } catch (e) {
    return { status: 0, body: null };
  }
};
const CH = n => `${provBase}/live/u/p/${n}.ts`;
const id = n => (Math.random().toString(36) + 'xxxxxxxxxxxxxxxxxxxxxxx').slice(2, 2 + n).replace(/[^a-z0-9]/g, 'x');

// ── Screens ──
// One sitting: open the channel (with a rewind id, as the player does), read for `ms`, leave, end the rewind copy
function sitting(ch, ms, { slow = false } = {}) {
  const sid = 'endu' + id(16), ts = 'ends' + id(16);
  sum.viewers.opened++;
  return new Promise(resolve => {
    const asked = Date.now();
    const headerTimer = setTimeout(() => { sum.viewers.slowHeaders++; }, 10000);
    const req = http.get(`${base}/stream?url=${q(CH(ch))}&max=2&sid=${sid}&ts=${ts}&ch=Endurance`, res => {
      clearTimeout(headerTimer);
      if (res.statusCode === 429) { sum.viewers.refused++; res.resume(); return done(); }
      if (res.statusCode !== 200) { sum.viewers.failed++; res.resume(); return done(); }
      sum.viewers.ok++;
      // (a paused response may never emit 'close': the socket's own close says when the proxy cut it off)
      if (slow) { sum.slow.opened++; res.pause(); res.socket.once('close', () => { if (Date.now() - asked < ms - 500) { sum.slow.cut++; sum.slow.cutAfterS = Math.round((Date.now() - asked) / 1000); } }); }
      else res.on('data', c => { sum.viewers.bytes += c.length; });
      res.on('error', () => {});
      setTimeout(() => { req.destroy(); done(); }, ms);
    });
    req.on('error', () => { clearTimeout(headerTimer); sum.viewers.failed++; done(); });
    let finished = false;
    function done() {
      if (finished) return;
      finished = true;
      setTimeout(() => fetch(`${base}/timeshift/end?ts=${ts}`, { method: 'POST' }).catch(() => {}).finally(resolve), 300);
    }
  });
}
async function screen(until) {
  while (Date.now() < until) await sitting(Math.random() < 0.75 ? 1 : 2, rnd(2000, 8000));
}
async function slowScreen(until) {
  // 75 s without reading at ~640 KB/s is about 48 MB: past the hub's 32 MB, so it must be cut off before then
  while (Date.now() < until) { await sitting(1, 75000, { slow: true }); await sleep(15000); }
}
// More screens than streams allowed, all at once on channel 3: refused (429) quickly, never left hanging
async function overLimit() {
  const t0 = Date.now();
  // Each answer is held open until all three have one: leaving at once would free its slot for the next in line
  const acs = [];
  const tries = await Promise.all([3, 3, 3].map(ch => new Promise(resolve => {
    sum.overLimit.asked++;
    const ac = new AbortController();
    acs.push(ac);
    const hung = setTimeout(() => { sum.overLimit.hung++; ac.abort(); }, 10000);
    fetch(`${base}/stream?url=${q(CH(ch))}&max=2&sid=endo${id(16)}&ch=Over`, { signal: ac.signal })
      .then(r => { clearTimeout(hung); if (r.status === 429) sum.overLimit.refused++; resolve(r.status); })
      .catch(() => { clearTimeout(hung); resolve(0); });
  })));
  for (const ac of acs) ac.abort();
  const inUseThen = tries.filter(x => x === 200).length;
  if (inUseThen > 2) problems.push(`${inUseThen} streams of channel 3 were let in at once with 2 allowed`);
  return { tries, ms: Date.now() - t0 };
}

// ── Recordings ──
const seen = new Set();
async function recordings(until) {
  while (Date.now() < until) {
    const now = Math.floor(Date.now() / 1000);
    const a = await api('/recordings', { url: CH(1), ch: 'Endurance 1', title: 'Now ' + now, now: true, e: now + 20, max: 2 });
    if (a.status === 201) sum.recordings.made++;
    await sleep(5000);
    const b = await api('/recordings', { url: CH(1), ch: 'Endurance 1', title: 'Overlap ' + now, s: now + 5, e: now + 40, max: 2 });
    if (b.status === 201) sum.recordings.scheduled++;
    if (a.body && a.body.job) {
      for (const mins of [1, 0]) if ((await api(`/recordings/extend?id=${a.body.job.id}`, { mins })).status === 200) sum.recordings.extended++;
    }
    await sleep(10000);
    if (b.body && b.body.job && Math.random() < 0.4) { await api(`/recordings/stop?id=${b.body.job.id}`, {}); sum.recordings.stoppedEarly++; }
    await checkFinished(false).catch(() => {});   // (the proxy may be restarting)
    await sleep(15000);
  }
}
// Every finished recording once: whole packets, size as listed, pieces in its playlist. Older checked ones are deleted
// (the newest few are kept for the final check), so the disk stays bounded on a long run.
async function checkFinished(final) {
  const r = await api('/recordings').catch(() => null);
  if (!r || !r.body) return;
  const done = r.body.list.filter(j => j.status === 'done' || j.status === 'failed');
  for (const j of done) {
    if (seen.has(j.id) && !final) continue;
    seen.add(j.id);
    sum.recordings.checked++;
    if (j.status === 'failed') { if (!/nothing/i.test(j.error)) problems.push(`recording "${j.title}" failed: ${j.error}`); continue; }
    // (the file route is GET only: ask for one byte and read the whole size from Content-Range)
    const one = await fetch(`${base}/recordings/file?id=${j.id}`, { headers: { Range: 'bytes=0-0' } });
    await one.arrayBuffer().catch(() => null);
    const len = Number(((one.headers.get('content-range') || '').split('/')[1]) || -1);
    if (len !== j.bytes) problems.push(`recording "${j.title}": file ${len} bytes, listed ${j.bytes}`);
    if (j.bytes % 188) problems.push(`recording "${j.title}": ${j.bytes} bytes is not whole packets`);
    const pl = await (await fetch(`${base}/recordings/play.m3u8?id=${j.id}`)).text();
    if (!/#EXTINF/.test(pl)) problems.push(`recording "${j.title}": no playable pieces`);
    const ranges = [...pl.matchAll(/#EXT-X-BYTERANGE:(\d+)@(\d+)/g)].map(m => Number(m[1]) + Number(m[2]));
    if (ranges.some(end => end > j.bytes)) problems.push(`recording "${j.title}": playlist points past the end of the file`);
  }
  if (!final) {
    const old = done.sort((x, y) => (x.endedAt || 0) - (y.endedAt || 0)).slice(0, -5);
    for (const j of old) { await api(`/recordings/delete?id=${j.id}`, {}); sum.recordings.deleted++; }
  }
}

// ── Run ──
// Any way this process ends by itself is said (a silent stop means it was killed from outside)
process.on('exit', code => { if (code) console.error(`endurance: exiting with code ${code}`); });
process.on('uncaughtException', e => { console.error('endurance: uncaught', e && e.stack || e); killProxy().finally(() => process.exit(3)); });
(async () => {
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  provBase = `http://127.0.0.1:${provider.address().port}`;
  const port = await freePort();
  note(`endurance: ${MINUTES} min, temp folder ${tmp}`);
  await startProxy(port);
  await api(`/streams/limit?url=${q(CH(1))}&max=2`, {});
  const t0 = Date.now(), until = t0 + RUN_MS;
  const drops = setInterval(() => { sum.drops++; note('provider drops every connection'); dropProvider(); }, 90000);
  const status = setInterval(() => note(`provider connections ${provOpen.size}, screens ${sum.viewers.ok}/${sum.viewers.opened}, recordings ${sum.recordings.made}+${sum.recordings.scheduled}`), 60000);
  const restart = (async () => {
    await sleep(RUN_MS / 2);
    note('killing the proxy and starting it again');
    await killProxy();
    sum.restarts++;
    await startProxy(port);
  })();
  const overs = (async () => { const out = []; while (Date.now() < until) { await sleep(45000); if (child.exitCode == null) out.push(await overLimit().catch(() => null)); } return out; })();
  await Promise.all([screen(until), screen(until), slowScreen(until), recordings(until), restart, overs]);
  clearInterval(drops); clearInterval(status);

  // ── Wind down and check ──
  note('stopping everything');
  const list = (await api('/recordings')).body.list;
  for (const j of list.filter(x => x.status === 'recording' || x.status === 'scheduled')) await api(`/recordings/stop?id=${j.id}`, {});
  const end = Date.now() + 120000;
  while (Date.now() < end && provOpen.size) await sleep(500);
  await sleep(5000);
  const inUse = (await api(`/streams?url=${q(CH(1))}`)).body.inUse;
  const watching = (await api('/watching')).body.list;
  if (provOpen.size) problems.push(`${provOpen.size} provider connection(s) still open after everything stopped`);
  if (inUse) problems.push(`${inUse} stream(s) still counted after everything stopped`);
  if (watching.length) problems.push(`Who's watching still lists ${watching.length}: ${watching.map(w => w.ch).join(', ')}`);
  const tsDir = path.join(REC, '.timeshift');
  const leftTs = fs.existsSync(tsDir) ? fs.readdirSync(tsDir) : [];
  if (leftTs.length) problems.push(`${leftTs.length} rewind folder(s) left in .timeshift`);
  await checkFinished(true);
  const after = (await api('/recordings')).body;
  const onDisk = fs.readdirSync(REC).filter(f => f.endsWith('.ts')).reduce((t, f) => t + fs.statSync(path.join(REC, f)).size, 0);
  if (after.used !== onDisk) problems.push(`storage used says ${after.used} bytes, the files hold ${onDisk}`);
  if (sum.viewers.slowHeaders) problems.push(`${sum.viewers.slowHeaders} screen request(s) waited over 10 s for an answer`);
  if (sum.overLimit.hung) problems.push(`${sum.overLimit.hung} request(s) over the limit hung`);
  // A paused screen's backlog sits in the OS socket buffers first; the proxy cuts it off only past 16 MB of its own
  // (timeshift SLOW_CLIENT) or 32 MB (channelhub SLOW_SUB). Either way the proxy's buffers must stay bounded:

  // Resources: the second half (after the restart) compared with itself, so the restart doesn't look like a leak
  const samples = fs.existsSync(STATS) ? fs.readFileSync(STATS, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
  const late = samples.filter(s => s.t > t0 + RUN_MS / 2 + 30000);
  const med = arr => { const a = arr.slice().sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };
  const third = Math.max(1, Math.floor(late.length / 3));
  const heapEarly = med(late.slice(0, third).map(s => s.heap)), heapLate = med(late.slice(-third).map(s => s.heap));
  const last = samples[samples.length - 1] || { res: {} };
  const growth = heapEarly ? (heapLate - heapEarly) / heapEarly : 0;
  if (late.length >= 9 && growth > 0.5 && heapLate - heapEarly > 20 * 1048576) problems.push(`heap grew from ${(heapEarly / 1048576).toFixed(0)} to ${(heapLate / 1048576).toFixed(0)} MB`);
  const peakExt = samples.reduce((m, x) => Math.max(m, x.ext || 0), 0), peakRss = samples.reduce((m, x) => Math.max(m, x.rss || 0), 0);
  if (peakExt > 64 * 1048576) problems.push(`the proxy held ${(peakExt / 1048576).toFixed(0)} MB of buffers at once (more than 64 MB)`);
  const sockets = (last.res.TCPSocketWrap || 0) + (last.res.TCPWRAP || 0);
  if (sockets > 6) problems.push(`${sockets} sockets still open in the proxy at the end`);
  const report = { minutes: MINUTES, ...sum, heapMB: { early: +(heapEarly / 1048576).toFixed(1), late: +(heapLate / 1048576).toFixed(1) },
    rssMB: +((last.rss || 0) / 1048576).toFixed(1), peakRssMB: +(peakRss / 1048576).toFixed(1), peakBuffersMB: +(peakExt / 1048576).toFixed(1), resourcesAtEnd: last.res, fdsAtEnd: last.fds, overLimitRuns: await overs,
    recordingsLeft: after.list.length, storage: { listed: after.used, onDisk }, problems, folder: tmp };
  fs.writeFileSync(path.join(tmp, 'report.json'), JSON.stringify(report, null, 2));
  await killProxy();
  provider.close(); provider.closeAllConnections();
  console.log(JSON.stringify(report, null, 2));
  note(problems.length ? `${problems.length} problem(s) found` : 'no problems found');
  process.exit(problems.length ? 1 : 0);
})().catch(async e => {
  console.error('endurance run failed:', e && e.stack || e);
  await killProxy();
  process.exit(2);
});
