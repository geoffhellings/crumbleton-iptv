// Sound on channels with Dolby Digital (docs/design/nbc-sound.md). Chrome and Edge can't play AC-3 sound in a web
// page, and most US NBC locals send it. For a stream whose first audio is AC-3 or E-AC-3, the provider's bytes go
// through ffmpeg, which copies the picture and converts only the sound to stereo AAC. Every other stream passes
// through untouched, with no ffmpeg started.
//
// wrap(remote, wanted) takes the provider's response (any readable byte stream) and gives back a readable stream
// with the same events (data, end, close, error) and pause/resume/pipe/destroy, so a reader swaps one for the other.
// It looks at the stream's tables first (PAT, then PMT), holding at most LOOK_LIMIT bytes, then decides.
//
// ffmpeg reads the stream from a pipe only: it is never given a link (it can't fetch anything or see a login), the
// input format is fixed to MPEG-TS, and it runs as whatever user the proxy runs as (the container's node user).
// Off unless SOUND_FIX=auto. If ffmpeg is missing or fails to start, streams pass through as before.

const { spawn: realSpawn } = require('child_process');
const { PassThrough } = require('stream');

const TS = 188;
const LOOK_LIMIT = 2 * 1024 * 1024;   // no PMT in this much: pass through (not a normal TV stream)
const STDERR_KEEP = 2048;             // ffmpeg's last error lines kept for the log

const AUDIO_TYPES = new Set([0x03, 0x04, 0x0f, 0x11, 0x81, 0x87]);   // MPEG audio, AAC (ADTS, LATM), AC-3, E-AC-3
const DOLBY_TYPES = new Set([0x81, 0x87]);                          // ATSC AC-3, E-AC-3
const DOLBY_DESCRIPTORS = new Set([0x6a, 0x7a, 0xcc]);              // DVB AC-3, DVB E-AC-3, ATSC E-AC-3

// The ffmpeg command: picture copied, sound to stereo AAC, provider's timestamps kept (rewind pieces and the
// reconnect handling see the same clock). The short look (0.5 s) keeps a channel change ~0.2 s slower instead of
// ~4.6 s with ffmpeg's defaults (measured on the server, 2026-12-16).
const FFMPEG_ARGS = [
  '-hide_banner', '-loglevel', 'error', '-nostdin',
  '-protocol_whitelist', 'pipe',
  '-f', 'mpegts', '-probesize', '500000', '-analyzeduration', '500000',
  '-copyts', '-i', 'pipe:0',
  '-map', '0:v?', '-map', '0:a',
  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
  '-f', 'mpegts', '-muxdelay', '0', 'pipe:1',
];

/**
 * Reads the PAT and PMT in the start of an MPEG-TS stream.
 * @param {Buffer} buf  the bytes seen so far (from the start of the stream)
 * @returns {{ done: boolean, dolby: boolean, audio: number|null }}  done: the PMT was found (dolby says whether
 *   the first audio stream is AC-3/E-AC-3, audio is its stream type); not done: look at more bytes
 */
function readTables(buf) {
  const start = syncOffset(buf);
  if (start < 0) return { done: false, dolby: false, audio: null };
  let pmtPid = -1;
  for (let off = start; off + TS <= buf.length; off += TS) {
    if (buf[off] !== 0x47) continue;
    const pid = ((buf[off + 1] & 0x1f) << 8) | buf[off + 2];
    const payloadStart = (buf[off + 1] & 0x40) !== 0;
    if (!payloadStart) continue;
    const section = sectionOf(buf, off);
    if (!section) continue;
    if (pid === 0 && pmtPid < 0 && section.table === 0x00) pmtPid = firstProgramPid(section);
    else if (pid === pmtPid && section.table === 0x02) {
      const audio = firstAudio(section);
      return { done: true, dolby: !!audio && audio.dolby, audio: audio ? audio.type : null };
    }
  }
  return { done: false, dolby: false, audio: null };
}

/** The first offset where three packets in a row start with the sync byte, or -1. */
function syncOffset(buf) {
  for (let i = 0; i < TS && i + 2 * TS < buf.length; i++) {
    if (buf[i] === 0x47 && buf[i + TS] === 0x47 && buf[i + 2 * TS] === 0x47) return i;
  }
  return -1;
}

/** The PSI section starting in the packet at `off` (one packet is enough for a PAT or PMT), or null. */
function sectionOf(buf, off) {
  const afc = (buf[off + 3] >> 4) & 3;
  if (!(afc & 1)) return null;
  let p = off + 4;
  if (afc & 2) p += 1 + buf[p];
  if (p >= off + TS) return null;
  p += 1 + buf[p];                                   // pointer field
  if (p + 3 > off + TS) return null;
  const table = buf[p];
  const length = ((buf[p + 1] & 0x0f) << 8) | buf[p + 2];
  const end = Math.min(p + 3 + length - 4, off + TS); // without the CRC; cut at the packet's end
  return { table, body: p + 3, end, buf };
}

/** From a PAT: the PMT pid of the first real program (program 0 is the network table). */
function firstProgramPid({ body, end, buf }) {
  for (let p = body + 5; p + 4 <= end; p += 4) {
    const program = (buf[p] << 8) | buf[p + 1];
    if (program !== 0) return ((buf[p + 2] & 0x1f) << 8) | buf[p + 3];
  }
  return -1;
}

/** From a PMT: the first audio stream, { type, dolby }, or null. */
function firstAudio({ body, end, buf }) {
  const infoLength = ((buf[body + 7] & 0x0f) << 8) | buf[body + 8];
  for (let p = body + 9 + infoLength; p + 5 <= end;) {
    const type = buf[p];
    const esInfo = ((buf[p + 3] & 0x0f) << 8) | buf[p + 4];
    const descStart = p + 5, descEnd = Math.min(descStart + esInfo, end);
    if (AUDIO_TYPES.has(type)) return { type, dolby: DOLBY_TYPES.has(type) };
    if (type === 0x06) {
      for (let d = descStart; d + 2 <= descEnd; d += 2 + buf[d + 1]) {
        if (DOLBY_DESCRIPTORS.has(buf[d])) return { type, dolby: true };
      }
    }
    p = descStart + esInfo;
  }
  return null;
}

/**
 * @param {{ mode?: string, log?: Function, logErr?: Function, spawn?: Function, ffmpeg?: string }} o
 *   mode 'auto' turns it on; spawn and ffmpeg are for tests
 */
function createSoundFix(o = {}) {
  const on = o.mode === 'auto';
  const log = o.log || (() => {}), logErr = o.logErr || (() => {});
  const spawn = o.spawn || realSpawn;
  const ffmpegPath = o.ffmpeg || 'ffmpeg';
  let version = null;           // "ffmpeg version 9.1 …", once found
  let missing = '';             // why ffmpeg can't be used ('' = fine, or not checked yet)
  let active = 0;               // conversions running now
  let total = 0;                // conversions since start

  // Is ffmpeg there? Asked once at start; a stream that comes before the answer waits for it.
  const ready = on ? new Promise(resolve => {
    let out = '';
    let child;
    try { child = spawn(ffmpegPath, ['-hide_banner', '-version'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (err) { missing = err.message; resolve(); return; }
    child.stdout.on('data', d => { if (out.length < 400) out += d; });
    child.on('error', err => { missing = err.code === 'ENOENT' ? 'ffmpeg is not installed' : err.message; resolve(); });
    child.on('close', code => {
      if (code === 0 && /^ffmpeg version/.test(out)) version = out.split('\n')[0].trim();
      else if (!missing) missing = `ffmpeg -version failed (exit ${code})`;
      if (missing) logErr('[SOUND] Dolby Digital sound stays silent:', missing);
      else log('[SOUND] Dolby Digital sound is converted for browsers that need it:', version);
      resolve();
    });
  }) : Promise.resolve();

  /**
   * @param {import('stream').Readable} remote  the provider's stream
   * @param {boolean} wanted  this reader needs AAC (Chrome/Edge, recordings); false: always pass through
   * @returns {import('stream').Readable}
   */
  function wrap(remote, wanted) {
    if (!on || !wanted) return remote;
    const out = new PassThrough({ highWaterMark: 1024 * 1024 });
    let held = [], heldBytes = 0, decided = false, ff = null, ended = false;

    const finish = () => { if (!out.destroyed) out.end(); };
    const stopAll = () => {
      if (ff) { killFfmpeg(ff); ff = null; }
      if (!remote.destroyed) remote.destroy();
    };
    // The reader is done (destroy, or it stopped reading): end the provider connection and ffmpeg with it
    out._destroy = (err, cb) => { stopAll(); cb(err); };

    remote.on('error', err => { if (!decided) out.destroy(err); });
    // The provider ended: finish normally; cut off: close at once
    remote.on('end', () => { ended = true; if (!decided) decide(false); });
    remote.on('close', () => {
      if (!remote.readableEnded && !out.destroyed) out.destroy();
      else if (!decided) decide(false);
    });
    remote.on('data', onLook);

    function onLook(chunk) {
      held.push(chunk); heldBytes += chunk.length;
      const all = held.length === 1 ? held[0] : Buffer.concat(held);
      held = [all];
      const t = readTables(all);
      if (t.done) decide(t.dolby);
      else if (heldBytes >= LOOK_LIMIT) decide(false);
    }

    function decide(dolby) {
      if (decided) return;
      decided = true;
      remote.removeListener('data', onLook);
      remote.pause();
      const start = held.length ? held[0] : Buffer.alloc(0);
      held = [];
      if (!dolby) return passThrough(start);
      ready.then(() => {
        if (out.destroyed) return;
        if (!version) return passThrough(start);
        convert(start);
      });
    }

    function passThrough(start) {
      if (out.destroyed) return;
      if (start.length) out.write(start);
      if (ended) { finish(); return; }
      remote.pipe(out);
      remote.resume();
    }

    function convert(start) {
      let child;
      try { child = spawn(ffmpegPath, FFMPEG_ARGS, { stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch (err) { logErr('[SOUND] ffmpeg did not start:', err.message); passThrough(start); return; }
      ff = child;
      active++; total++;
      log('[SOUND] converting Dolby Digital sound to AAC');
      let errText = '', exited = false;
      child.stderr.on('data', d => { errText = (errText + d).slice(-STDERR_KEEP); });
      child.stdin.on('error', () => {});   // ffmpeg gone: its exit handler below ends the stream
      child.on('error', err => { logErr('[SOUND] ffmpeg failed:', err.message); if (!out.destroyed) out.destroy(); });
      child.on('close', code => {
        if (exited) return;
        exited = true;
        active--;
        if (ff === child) ff = null;
        if (code && !out.destroyed) logErr(`[SOUND] ffmpeg stopped (exit ${code}):`, errText.trim().split('\n').slice(-3).join(' · '));
        // The provider is still sending but ffmpeg stopped: close, so the reader reconnects as after any drop
        if (!remote.readableEnded && !out.destroyed) { out.destroy(); return; }
        finish();
      });
      // 'close' comes after ffmpeg's output has all been read, so the handler above ends the stream
      child.stdout.pipe(out, { end: false });
      if (start.length) child.stdin.write(start);
      if (ended) { child.stdin.end(); return; }
      remote.pipe(child.stdin);
      remote.resume();
    }

    return out;
  }

  function killFfmpeg(child) {
    try { child.stdin.destroy(); } catch (e) { /* best effort: already closed */ }
    try { child.kill('SIGKILL'); } catch (e) { /* best effort: already gone */ }
  }

  return {
    wrap,
    ready: () => ready,
    /** For Settings → Admin: is it on, which ffmpeg, how many now */
    status: () => ({ mode: on ? 'auto' : 'off', ffmpeg: version, problem: on ? missing : '', active, total }),
  };
}

module.exports = { createSoundFix, readTables, FFMPEG_ARGS };
