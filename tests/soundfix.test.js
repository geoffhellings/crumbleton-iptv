// soundfix.js (docs/design/nbc-sound.md): which streams get their Dolby Digital sound converted, and that the
// wrapper behaves like the provider's stream (data, end, close, destroy) whether it passes through or converts.
// These use a stand-in for ffmpeg, so they run anywhere; tests/soundfix-ffmpeg.test.js uses the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('stream');
const { EventEmitter } = require('events');
const { createSoundFix, readTables, FFMPEG_ARGS } = require('../soundfix');

// ── MPEG-TS packets ──
function packet(pid, payload, { start = true } = {}) {
  const p = Buffer.alloc(188, 0xff);
  p[0] = 0x47; p[1] = (start ? 0x40 : 0) | ((pid >> 8) & 0x1f); p[2] = pid & 0xff; p[3] = 0x10;
  payload.copy(p, 4);
  return p;
}
function section(table, body) {
  const len = body.length + 4;   // + CRC (not checked)
  return Buffer.concat([Buffer.from([0, table, 0xb0 | (len >> 8), len & 0xff]), body, Buffer.alloc(4)]);
}
const pat = pmtPid => packet(0, section(0x00, Buffer.from([0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (pmtPid >> 8), pmtPid & 0xff])));
function pmt(pid, streams) {
  const es = streams.map(s => {
    const desc = s.desc ? Buffer.from(s.desc) : Buffer.alloc(0);
    return Buffer.concat([Buffer.from([s.type, 0xe0 | (s.pid >> 8), s.pid & 0xff, 0xf0 | (desc.length >> 8), desc.length & 0xff]), desc]);
  });
  return packet(pid, section(0x02, Buffer.concat([Buffer.from([0, 1, 0xc1, 0, 0, 0xe1, 0x00, 0xf0, 0x00]), ...es])));
}
const video = n => Buffer.concat(Array.from({ length: n }, () => packet(0x100, Buffer.from([0, 0, 1, 0xe0]))));
const stream = (streams, n = 20) => Buffer.concat([video(2), pat(0x1000), video(3), pmt(0x1000, streams), video(n)]);
const H264 = { type: 0x1b, pid: 0x100 };

test('readTables: AC-3 and E-AC-3 (ATSC types and DVB descriptors) are Dolby; AAC and MPEG audio are not', () => {
  assert.deepEqual(readTables(stream([H264, { type: 0x81, pid: 0x101 }])), { done: true, dolby: true, audio: 0x81 });
  assert.equal(readTables(stream([H264, { type: 0x87, pid: 0x101 }])).dolby, true);
  assert.equal(readTables(stream([H264, { type: 0x06, pid: 0x101, desc: [0x6a, 1, 0] }])).dolby, true);
  assert.equal(readTables(stream([H264, { type: 0x06, pid: 0x101, desc: [0x0a, 4, 0x65, 0x6e, 0x67, 0], }, { type: 0x0f, pid: 0x102 }])).dolby, false, 'a subtitle-like 0x06 without a Dolby descriptor is skipped');
  assert.deepEqual(readTables(stream([H264, { type: 0x0f, pid: 0x101 }])), { done: true, dolby: false, audio: 0x0f });
  assert.equal(readTables(stream([H264, { type: 0x03, pid: 0x101 }])).dolby, false);
  // the FIRST audio decides: AAC first, then AC-3 → not converted (mpegts.js plays the first)
  assert.equal(readTables(stream([H264, { type: 0x0f, pid: 0x101 }, { type: 0x81, pid: 0x102 }])).dolby, false);
  assert.deepEqual(readTables(stream([H264])), { done: true, dolby: false, audio: null }, 'no audio at all');
});

test('readTables: not done before the PMT; garbage and an offset start are handled', () => {
  assert.equal(readTables(Buffer.concat([video(2), pat(0x1000), video(3)])).done, false);
  assert.equal(readTables(Buffer.from('not a stream at all, just text '.repeat(40))).done, false);
  const s = stream([H264, { type: 0x81, pid: 0x101 }]);
  assert.equal(readTables(Buffer.concat([Buffer.from([1, 2, 3]), s])).dolby, true, 'starts mid-packet');
  assert.equal(readTables(Buffer.alloc(0)).done, false);
});

test('the ffmpeg command reads a pipe only, as MPEG-TS, copies the picture and converts only the sound', () => {
  const args = FFMPEG_ARGS.join(' ');
  assert.match(args, /-protocol_whitelist pipe/);
  assert.match(args, /-f mpegts .*-i pipe:0/);
  assert.match(args, /-c:v copy/);
  assert.match(args, /-c:a aac/);
  assert.match(args, /pipe:1$/);
  assert.ok(!/https?:/.test(args), 'never a link');
});

// ── A stand-in for ffmpeg: version check answers; a conversion copies stdin to stdout with a marker ──
function fakeSpawn({ missing = false, failAfter = 0 } = {}) {
  const runs = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => { child.killed = true; child.stdout.end(); setImmediate(() => child.emit('close', null)); };
    if (missing) { setImmediate(() => child.emit('error', Object.assign(new Error('spawn ffmpeg ENOENT'), { code: 'ENOENT' }))); return child; }
    if (args.includes('-version')) { setImmediate(() => { child.stdout.end('ffmpeg version 9.1 test\n'); child.emit('close', 0); }); return child; }
    runs.push(child);
    let n = 0;
    child.stdin.on('data', d => {
      n += d.length;
      if (failAfter && n > failAfter) { child.stderr.write('boom\n'); child.stdout.end(); setImmediate(() => child.emit('close', 1)); return; }
      child.stdout.write(Buffer.concat([Buffer.from('AAC:'), d]));
    });
    child.stdin.on('end', () => { child.stdout.end(); setImmediate(() => child.emit('close', 0)); });
    return child;
  };
  return { spawn, runs };
}
const collect = s => new Promise(resolve => { const parts = []; s.on('data', d => parts.push(d)); s.on('end', () => resolve(Buffer.concat(parts))); s.on('close', () => resolve(Buffer.concat(parts))); });

test('off (the default) or not wanted: the provider stream itself comes back', () => {
  const remote = new PassThrough();
  assert.equal(createSoundFix({}).wrap(remote, true), remote);
  assert.equal(createSoundFix({ mode: 'auto', spawn: fakeSpawn().spawn }).wrap(remote, false), remote);
  assert.deepEqual(createSoundFix({}).status(), { mode: 'off', ffmpeg: null, problem: '', active: 0, total: 0 });
});

test('AAC sound passes through byte for byte; no ffmpeg runs', async () => {
  const f = fakeSpawn(), fix = createSoundFix({ mode: 'auto', spawn: f.spawn });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  const bytes = stream([H264, { type: 0x0f, pid: 0x101 }], 200);
  const got = collect(out);
  remote.write(bytes.subarray(0, 1000)); remote.write(bytes.subarray(1000)); remote.end();
  assert.ok((await got).equals(bytes));
  assert.equal(f.runs.length, 0);
});

test('Dolby sound goes through ffmpeg, from the first byte; status counts it', async () => {
  const f = fakeSpawn(), fix = createSoundFix({ mode: 'auto', spawn: f.spawn });
  await fix.ready();
  assert.match(fix.status().ffmpeg, /ffmpeg version 9.1/);
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  const bytes = stream([H264, { type: 0x81, pid: 0x101 }], 50);
  const got = collect(out);
  remote.write(bytes);
  await new Promise(r => setImmediate(r));
  assert.equal(fix.status().active, 1);
  remote.end();
  const res = await got;
  assert.equal(f.runs.length, 1);
  assert.ok(res.subarray(0, 4).equals(Buffer.from('AAC:')), 'the held start went to ffmpeg too');
  assert.equal(res.length, bytes.length + 4 * (res.toString('latin1').split('AAC:').length - 1));
  await new Promise(r => setTimeout(r, 10));
  assert.equal(fix.status().active, 0);
  assert.equal(fix.status().total, 1);
});

test('the reader leaving (destroy) ends the provider connection and kills ffmpeg', async () => {
  const f = fakeSpawn(), fix = createSoundFix({ mode: 'auto', spawn: f.spawn });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  out.resume();
  remote.write(stream([H264, { type: 0x81, pid: 0x101 }]));
  await new Promise(r => setImmediate(r));
  out.destroy();
  assert.equal(remote.destroyed, true);
  assert.equal(f.runs[0].killed, true);
});

test('the provider cutting off closes the stream at once (the reader reconnects), and ffmpeg is killed', async () => {
  const f = fakeSpawn(), fix = createSoundFix({ mode: 'auto', spawn: f.spawn });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  out.resume();
  const closed = new Promise(r => out.on('close', r));
  remote.write(stream([H264, { type: 0x81, pid: 0x101 }]));
  await new Promise(r => setImmediate(r));
  remote.destroy();
  await closed;
  assert.equal(f.runs[0].killed, true);
});

test('ffmpeg stopping mid-stream closes the stream (and ends the provider connection); it says why', async () => {
  const errs = [];
  const f = fakeSpawn({ failAfter: 20000 }), fix = createSoundFix({ mode: 'auto', spawn: f.spawn, logErr: (...a) => errs.push(a.join(' ')) });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  out.resume();
  const closed = new Promise(r => out.on('close', r));
  remote.write(stream([H264, { type: 0x81, pid: 0x101 }], 200));
  await closed;
  assert.equal(remote.destroyed, true);
  assert.ok(errs.some(e => /ffmpeg stopped \(exit 1\).*boom/.test(e)), errs.join('\n'));
});

test('ffmpeg not installed: Dolby streams pass through as before, and status says why', async () => {
  const errs = [];
  const fix = createSoundFix({ mode: 'auto', spawn: fakeSpawn({ missing: true }).spawn, logErr: (...a) => errs.push(a.join(' ')) });
  await fix.ready();
  assert.equal(fix.status().problem, 'ffmpeg is not installed');
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  const bytes = stream([H264, { type: 0x81, pid: 0x101 }]);
  const got = collect(out);
  remote.end(bytes);
  assert.ok((await got).equals(bytes));
});

test('no tables in the first 2 MB (not a TV stream): passes through, nothing held beyond that', async () => {
  const f = fakeSpawn(), fix = createSoundFix({ mode: 'auto', spawn: f.spawn });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  const junk = Buffer.alloc(3 * 1024 * 1024, 7);
  const got = collect(out);
  for (let i = 0; i < junk.length; i += 64 * 1024) remote.write(junk.subarray(i, i + 64 * 1024));
  remote.end();
  assert.equal((await got).length, junk.length);
  assert.equal(f.runs.length, 0);
});

test('a short stream that ends before its tables still arrives whole', async () => {
  const fix = createSoundFix({ mode: 'auto', spawn: fakeSpawn().spawn });
  await fix.ready();
  const remote = new PassThrough(), out = fix.wrap(remote, true);
  const got = collect(out);
  remote.end(Buffer.from('short'));
  assert.equal((await got).toString(), 'short');
});
