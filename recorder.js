'use strict';
const { titleTags } = require('./epg');   // "Show ᴺᵉʷ" and "Show" are the same series
// ═════════ RECORDINGS (server side) ═════════
// The server records a channel to a file in RECORD_DIR, exactly as the provider sends it (MPEG-TS),
// so the browser can be closed. A recording takes one of the account's streams for as long as it runs
// (it shows in Who's watching, and an admin can stop it there). A scheduled recording that is due while
// every stream is in use is skipped ("missed"); nothing being watched is cut off.
//
// While writing, a small index notes where each ~6 s piece starts (a keyframe) and how long it is. From
// it the server builds an HLS playlist with byte ranges into the one .ts file, so hls.js can play and
// seek a recording, also while it is still being recorded. Index: <file>.idx.json, rebuilt from the
// file if missing.
//
// The list of recordings is DATA_DIR/recordings.json (it holds the channel link, so it is private like
// the rest of DATA_DIR). The video files are in RECORD_DIR, which should be its own volume.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PAD_BEFORE = 60 * 1000;          // scheduled from the guide: start 1 min early…
const PAD_AFTER = 2 * 60 * 1000;       // …and stop 2 min late
const MAX_LEN = 8 * 3600 * 1000;       // longest single recording
const MAX_AHEAD = 15 * 24 * 3600 * 1000;
const MAX_JOBS = 400;
const MAX_EXTEND = 240;                // minutes a recording can be extended past its normal end (PAD_AFTER stays as it is)
const { peakNeed, overloads, needAt } = require('./recplan');
const SEG_TARGET = 6;                  // seconds per piece in the playlist
const SEG_MAX = 12;                    // cut here even without a keyframe

// ── MPEG-TS index: whole packets in, segment list out ──
// Keeps alignment to 188-byte packets (only whole packets are written to the file, so offsets stay
// exact after a reconnect), finds the video PID from its PES stream id, reads PTS and spots keyframes
// (random-access flag, or an H.264/HEVC/MPEG-2 sequence start in the first packet of a frame).
function createIndexer(startOffset = 0) {
  const ix = {
    offset: startOffset,          // bytes of whole packets passed so far (= file size)
    segs: [],                     // closed: [offset, durationSec, discontinuity(0/1)]
    cur: null,                    // open: { off, pts, disc }
    videoPid: -1, lastPts: null, lastPat: -1, pendingDisc: true, rest: null, synced: false,
  };
  const closeCur = endPts => {
    if (!ix.cur) return;
    let d = endPts == null ? 0 : (endPts - ix.cur.pts) / 90000;
    if (d < 0) d += 2 ** 33 / 90000;
    if (!(d > 0) || d > 60) d = ((ix.lastPts == null ? ix.cur.pts : ix.lastPts) - ix.cur.pts) / 90000 + 0.04;
    if (!(d > 0) || d > 60) d = SEG_TARGET;
    ix.segs.push([ix.cur.off, Math.round(d * 1000) / 1000, ix.cur.disc ? 1 : 0]);
    ix.cur = null;
  };
  const isKeyStart = (pkt, p) => {
    // p: start of the ES bytes after the PES header
    for (let i = p; i + 3 < 188; i++) {
      if (pkt[i] !== 0 || pkt[i + 1] !== 0 || pkt[i + 2] !== 1) continue;
      const b = pkt[i + 3];
      if (b === 0xB3) return true;                                     // MPEG-2 sequence header
      if (!(b & 0x80)) {
        const h264 = b & 0x1f, hevc = (b >> 1) & 0x3f;
        if (h264 === 7 || h264 === 5) return true;                     // SPS / IDR
        if (hevc >= 32 && hevc <= 34 || hevc >= 19 && hevc <= 21) return true;
      }
    }
    return false;
  };
  const onPacket = (pkt, off) => {
    const pid = ((pkt[1] & 0x1f) << 8) | pkt[2];
    if (pid === 0) { ix.lastPat = off; return; }
    const pusi = pkt[1] & 0x40, afc = (pkt[3] >> 4) & 3;
    if (!pusi || !(afc & 1)) return;
    let p = 4;
    let rai = false;
    if (afc & 2) { const al = pkt[4]; rai = al > 0 && !!(pkt[5] & 0x40); p = 5 + al; }
    if (p + 14 > 188 || pkt[p] !== 0 || pkt[p + 1] !== 0 || pkt[p + 2] !== 1) return;
    const sid = pkt[p + 3];
    if (ix.videoPid < 0 && sid >= 0xE0 && sid <= 0xEF) ix.videoPid = pid;
    if (pid !== ix.videoPid || !(pkt[p + 7] & 0x80)) return;
    const b = pkt.subarray(p + 9, p + 14);
    const pts = ((b[0] >> 1) & 7) * 1073741824 + b[1] * 4194304 + (b[2] >> 1) * 32768 + b[3] * 128 + (b[4] >> 1);
    const key = rai || isKeyStart(pkt, p + 9 + pkt[p + 8]);
    let since = ix.cur ? (pts - ix.cur.pts) / 90000 : 0;
    if (since < 0) since += 2 ** 33 / 90000;
    let gap = ix.lastPts == null ? 0 : (pts - ix.lastPts) / 90000;
    if (gap < -1) gap += 2 ** 33 / 90000;
    const jumped = !!ix.cur && (gap < -1 || gap > 10);
    if (!ix.cur || jumped || ix.pendingDisc || (key && since >= SEG_TARGET) || since >= SEG_MAX) {
      const disc = (ix.segs.length > 0 || !!ix.cur) && (ix.pendingDisc || jumped);
      if (ix.cur) closeCur(disc ? null : pts);
      let at = off;
      if (!ix.segs.length) at = ix.firstOff == null ? off : ix.firstOff;   // the first piece starts where the file does
      else {
        // Start at the PAT just before (the decoder wants it first), if it's close
        const prev = ix.segs[ix.segs.length - 1][0];
        if (ix.lastPat > prev && off - ix.lastPat < 256 * 1024) at = ix.lastPat;
      }
      ix.cur = { off: at, pts, disc };
      ix.pendingDisc = false;
    }
    ix.lastPts = pts;
  };
  // Feed raw bytes; returns the whole, aligned packets to write (or null)
  ix.push = chunk => {
    let buf = ix.rest ? Buffer.concat([ix.rest, chunk]) : chunk;
    ix.rest = null;
    if (!ix.synced) {
      let s = -1;
      for (let i = 0; i + 188 * 2 < buf.length; i++) if (buf[i] === 0x47 && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) { s = i; break; }
      if (s < 0) { ix.rest = buf.length > 4096 ? buf.subarray(buf.length - 600) : buf; return null; }
      buf = buf.subarray(s); ix.synced = true;
      if (ix.firstOff == null) ix.firstOff = ix.offset;
    }
    const whole = buf.length - (buf.length % 188);
    if (whole < buf.length) ix.rest = Buffer.from(buf.subarray(whole));
    if (!whole) return null;
    const out = buf.subarray(0, whole);
    for (let i = 0; i < whole; i += 188) {
      if (out[i] !== 0x47) {   // lost sync: keep what's good, find the packets again in what follows
        ix.synced = false; ix.rest = Buffer.from(buf.subarray(i));
        return i ? ix._commit(out.subarray(0, i)) : null;
      }
      onPacket(out.subarray(i, i + 188), ix.offset + i);
    }
    return ix._commit(out);
  };
  ix._commit = b => { ix.offset += b.length; return b; };
  // The connection dropped: forget the partial packet; the next piece is marked as a jump
  ix.reconnect = () => { ix.rest = null; ix.synced = false; ix.pendingDisc = true; };
  // Pieces ready to play: closed ones, plus the open one when finished
  ix.list = finished => {
    const segs = ix.segs.slice();
    if (finished && ix.cur) {
      let d = ((ix.lastPts == null ? ix.cur.pts : ix.lastPts) - ix.cur.pts) / 90000 + 0.04;
      if (d < 0) d += 2 ** 33 / 90000;
      if (!(d > 0) || d > 60) d = SEG_TARGET;
      segs.push([ix.cur.off, Math.round(d * 1000) / 1000, ix.cur.disc ? 1 : 0]);
    }
    return segs;
  };
  return ix;
}

// HLS playlist over byte ranges of one file
function playlistFor(segs, size, fileUrl, finished) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:4'];
  const target = Math.max(1, Math.ceil(segs.reduce((m, s) => Math.max(m, s[1]), 0)));
  lines.push(`#EXT-X-TARGETDURATION:${target}`, '#EXT-X-MEDIA-SEQUENCE:0', `#EXT-X-PLAYLIST-TYPE:${finished ? 'VOD' : 'EVENT'}`);
  for (let i = 0; i < segs.length; i++) {
    const [off, dur, disc] = segs[i];
    const end = i + 1 < segs.length ? segs[i + 1][0] : size;
    if (end <= off) continue;
    if (disc) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXTINF:${dur.toFixed(3)},`, `#EXT-X-BYTERANGE:${end - off}@${off}`, fileUrl);
  }
  if (finished) lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

// The pieces of an HLS media playlist: { u, dur, seq (from EXT-X-MEDIA-SEQUENCE, else null), id (else: the link
// without its query, or the whole link when the query is what tells pieces apart) }
function mediaList(body, base) {
  const m = /#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/.exec(body);
  const segs = [];
  let dur = 0;
  for (const raw of String(body).split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTINF:')) { dur = parseFloat(l.slice(8)) || 0; continue; }
    if (l.startsWith('#')) continue;
    let u;
    try { u = new URL(l, base).href; } catch (e) { continue; }
    segs.push({ u, dur }); dur = 0;
  }
  const plain = segs.map(x => x.u.replace(/[?#].*$/, ''));
  const unique = new Set(plain).size === plain.length;
  segs.forEach((x, i) => { x.seq = m ? Number(m[1]) + i : null; x.id = m ? null : unique ? plain[i] : x.u; });
  return { segs, hasSeq: !!m };
}

function indexFile(file, cb) {
  const ix = createIndexer(0);
  const rs = fs.createReadStream(file, { highWaterMark: 1024 * 1024 });
  rs.on('data', c => ix.push(c));
  rs.on('error', err => cb(err));
  rs.on('end', () => cb(null, ix.list(true)));
}

const streamsWord = (n, past) => n === 1 ? `Your 1 stream ${past ? 'was' : 'is'}` : `All ${n} streams ${past ? 'were' : 'are'}`;

function createRecorder(o) {
  const { dataDir, recordDir, fetchRemote, accountKey, plays, inUse, log, logErr } = o;
  const minFree = o.minFree != null ? o.minFree : 2 * 1024 ** 3;
  const LIST_FILE = path.join(dataDir, 'recordings.json');
  const active = new Map();    // id → { job, ix, ws, ctl, timer, ... }
  // ids whose file is being read after a restart (a big file takes many seconds): no second start meanwhile
  const starting = new Set();
  const readIndex = o.indexFile || indexFile;   // (tests slow it down)
  let closed = false;
  // A running recording with no new video this long reconnects (an HLS playlist that stops moving, say;
  // a TS stream that goes quiet is already cut by the request's own 20 s timeout)
  const STALL_MS = o.stallMs || 60000;
  const idxCache = new Map();  // id → segs (finished recordings)
  let jobs = [], series = [];
  // limit: bytes all recordings may use (0 = no limit); when over, the oldest finished ones not marked Keep go
  let settings = { limit: 0 }, autoDeleted = [];
  try {
    const d = JSON.parse(fs.readFileSync(LIST_FILE, 'utf8'));   // { jobs, series } (an array: before series existed)
    if (Array.isArray(d)) jobs = d;
    else if (d) {
      jobs = Array.isArray(d.jobs) ? d.jobs : []; series = Array.isArray(d.series) ? d.series : [];
      if (d.settings && Number.isFinite(d.settings.limit)) settings.limit = Math.max(0, d.settings.limit);
      if (Array.isArray(d.autoDeleted)) autoDeleted = d.autoDeleted.slice(-30);
    }
  } catch (e) {
    jobs = []; series = [];
    // Unreadable (not just missing): keep it aside, so the next save can't overwrite what could still be recovered
    if (e.code !== 'ENOENT') {
      const bad = `${LIST_FILE}.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try { fs.renameSync(LIST_FILE, bad); logErr('[REC] recordings.json could not be read (' + e.message.slice(0, 80) + '); kept as', path.basename(bad), '— starting with an empty list'); }
      catch (e2) { logErr('[REC] recordings.json could not be read, nor kept aside:', e2.message); }
    }
  }
  // Channel and guide links hold the provider login: sealed in the file (o.vault), open in memory. One that can't
  // be opened (another data key) is dropped: that job or rule says so instead of recording.
  let wasPlain = false;
  const v = o.vault;
  const openField = (x, label, json) => {
    if (!v || !v.isSealed(x)) { if (typeof x === 'string' && x || x && typeof x === 'object') wasPlain = true; return x; }
    try { return json ? v.openJson(x, label) : v.open(x, label); } catch (e) { return undefined; }
  };
  for (const j of jobs) {
    const u = openField(j.url, 'rec.url');
    if (u === undefined) { j.url = ''; if (j.status === 'scheduled') { j.status = 'failed'; j.error = 'Its channel link can’t be read (the data key changed)'; } }
    else j.url = u;
    if (j.url) j.key = accountKey(j.url);   // keys made before usernames were hashed
  }
  for (const r of series) {
    const u = openField(r.url, 'series.url'), g = openField(r.guide, 'series.guide', true);
    if (u === undefined || g === undefined) { r.url = ''; r.guide = {}; r.error = 'Its channel link can’t be read (the data key changed)'; }
    else { r.url = u; r.guide = g || {}; r.key = accountKey(r.url); }
  }
  if (wasPlain && v) setImmediate(() => save(true));
  try { fs.mkdirSync(recordDir, { recursive: true }); } catch (e) { logErr('[REC] cannot create', recordDir, e.message); }

  let saveTimer = null;
  function save(now) {
    if (!now) { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; save(true); }, 2000); return; }
    const tmp = LIST_FILE + '.tmp';
    const sealed = v ? {
      jobs: jobs.map(j => j.url ? Object.assign({}, j, { url: v.seal(j.url, 'rec.url') }) : j),
      series: series.map(r => r.url ? Object.assign({}, r, { url: v.seal(r.url, 'series.url'), guide: v.sealJson(r.guide || {}, 'series.guide') }) : r),
    } : { jobs, series };
    try { fs.writeFileSync(tmp, JSON.stringify({ jobs: sealed.jobs, series: sealed.series, settings, autoDeleted }), { mode: 0o600 }); fs.renameSync(tmp, LIST_FILE); try { fs.chmodSync(LIST_FILE, 0o600); } catch (_) {} }
    catch (e) { logErr('[REC] save failed:', e.message); }
  }
  const byId = id => jobs.find(j => j.id === id);
  // ── Whose recordings (viewing profiles) ──
  // A recording has owners (person ids). Two people recording the same show share one recording (one stream);
  // "delete" takes it off your list, and the file goes when nobody has it. With no profiles, owners stay empty.
  const peopleOn = () => !!(o.peopleOn && o.peopleOn());
  const personOf = req => (o.personOf && o.personOf(req)) || '';
  const isAdmin = req => !!(o.isAdmin && o.isAdmin(req));
  // Parental controls: may this screen record that channel (a kid's profile: allowed categories only)
  const mayRecord = (req, url) => o.mayRecord ? o.mayRecord(req, String(url || '')).catch(() => false) : Promise.resolve(true);
  const ownersOf = j => Array.isArray(j.owners) ? j.owners : [];
  const owns = (j, pid) => !!pid && ownersOf(j).includes(pid);
  const canSee = (j, req) => !peopleOn() || isAdmin(req) || owns(j, personOf(req));
  // Another recording, as a conflict message shows it: someone else's (profiles on, not an admin) without title or channel
  const conflictView = (j, req) => canSee(j, req) ? { id: j.id, title: j.title, ch: j.ch, start: j.start, end: j.end }
    : { start: j.start, end: j.end, other: true };
  const inSeries = (j, sid) => j.series === sid || (Array.isArray(j.seriesAlso) && j.seriesAlso.includes(sid));
  function addOwner(j, pid, seriesId) {
    if (pid && !owns(j, pid)) j.owners = ownersOf(j).concat(pid);
    if (seriesId && !inSeries(j, seriesId)) { if (!j.series) j.series = seriesId; else j.seriesAlso = (j.seriesAlso || []).concat(seriesId); }
  }
  // Take a person (and their series) off a recording; with nobody left it is stopped, cancelled or deleted.
  // keepFile: a recording stopped early by its last owner stays (it's theirs); otherwise it goes.
  function dropOwner(j, pid, seriesId) {
    j.owners = ownersOf(j).filter(x => x !== pid);
    // Their series rules let go of it too: a rule of theirs must never count, keep or delete a recording they left
    // (security review 2026-12-18, F3). A rule without a person (no profiles) goes only when named.
    const tags = [j.series, ...(j.seriesAlso || [])].filter(Boolean);
    const stays = tags.filter(sid => { const r = series.find(x => x.id === sid); return sid !== seriesId && !(pid && r && r.person === pid); });
    if (stays.length !== tags.length) { j.series = stays[0] || null; j.seriesAlso = stays.slice(1); }
    if (j.owners.length) { save(); return false; }
    remove(j.id);
    return true;
  }
  const fileOf = j => path.join(recordDir, j.file);
  // A file's size, telling three cases apart (RELIABILITY.md stage 1):
  //   'ok'      the size is known;
  //   'missing' there is no such file, and the recordings folder itself is there;
  //   'error'   anything else (EIO, EACCES, the folder gone: an unmounted disk must not look like a lost file).
  // Only 'ok' may lead to a file being cut or deleted.
  function sizeOf(file) {
    try {
      return { state: 'ok', size: fs.statSync(file).size };
    } catch (e) {
      if (e.code !== 'ENOENT') return { state: 'error', size: 0, err: e };
      try {
        fs.statSync(recordDir);
        return { state: 'missing', size: 0 };
      } catch (e2) {
        return { state: 'error', size: 0, err: e2 };
      }
    }
  }
  // A file that can't be read is tried again on the next tick (5 s apart), at most RECOVER_TRIES times in all.
  // Returns true while there are tries left; the first failure is logged.
  const RECOVER_TRIES = o.recoverTries || 60;
  const readTries = new Map();   // job id → failed tries so far
  function tryAgainLater(j, what, err) {
    const n = (readTries.get(j.id) || 0) + 1;
    readTries.set(j.id, n);
    if (n === 1) logErr('[REC]', what, 'of', j.file, 'could not be read (' + (err && (err.code || err.message)) + '); trying again');
    if (n < RECOVER_TRIES) return true;
    readTries.delete(j.id);
    logErr('[REC]', what, 'of', j.file, 'still could not be read after', n, 'tries; the file is kept');
    return false;
  }
  // Scheduled recordings waiting for an earlier recording of their channel to end (see begin)
  const waitingSame = new Set();
  const sameChannelRunning = j => [...active.values()].some(a => a.job !== j && a.job.url === j.url && !a.stopped);
  function freeBytes() {
    try { const s = fs.statfsSync(recordDir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; }
    catch (e) { return { free: Infinity, total: 0 }; }
  }
  const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  function fileName(j) {
    const d = new Date(j.start);
    const p = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
    return `${stamp} ${clean(j.ch, 40) || 'Channel'} - ${clean(j.title, 60) || 'Recording'} (${j.id}).ts`;
  }

  // ── Public view of a job (never the link) ──
  function view(j) {
    const a = active.get(j.id);
    let dur = j.dur || 0;
    if (a) dur = a.ix.list(false).reduce((t, s) => t + s[1], 0);
    return { id: j.id, ch: j.ch, title: j.title, desc: j.desc || '', status: j.status, start: j.start, end: j.end,
      showStart: j.showStart || null, showEnd: j.showEnd || null, bytes: a ? a.ix.offset : (j.bytes || 0), dur: Math.round(dur),
      error: j.error || '', note: j.note || '', by: j.by || '', extend: j.extend || 0, priority: j.priority || 'normal', created: j.created, series: j.series || null, seriesAlso: j.seriesAlso || [],
      owners: ownersOf(j), ownerNames: ownersOf(j).map(p => (o.personName && o.personName(p)) || '').filter(Boolean), kept: !!j.kept, endedAt: j.endedAt || null, playable: !!(j.file && (a ? a.ix.segs.length : j.bytes)) };
  }

  // What one screen is shown of a job: someone else's part of a shared recording (who else has it, which device asked
  // for it, their series) only to an admin (security review 2026-12-18, F9)
  function viewFor(req) {
    const pid = personOf(req), all = !peopleOn() || isAdmin(req);
    const myRule = id => { const r = series.find(x => x.id === id); return !!r && (!r.person || r.person === pid); };
    return j => {
      const v = view(j);
      if (all) return v;
      const tags = [v.series, ...v.seriesAlso].filter(t => t && myRule(t));
      const others = ownersOf(j).some(p => p !== pid);
      return Object.assign(v, { owners: v.owners.filter(p => p === pid), ownerNames: others ? [] : v.ownerNames, by: others ? '' : v.by,
        series: tags[0] || null, seriesAlso: tags.slice(1) });
    };
  }

  // ── Create ──
  // body: { url, ch, title, desc, s, e (show start/end, seconds), now (bool), max }
  function add(body, by, seriesId, pid) {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!/^https?:\/\//i.test(url) || url.length > 2000) return { code: 400, error: 'Missing or bad channel link' };
    const now = Date.now();
    const s = Number(body.s) * 1000, e = Number(body.e) * 1000;
    let start, end;
    if (body.now) {
      start = now;
      end = Number.isFinite(e) && e > now ? e + PAD_AFTER : now + 3600e3;
    } else {
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return { code: 400, error: 'Missing start or end time' };
      if (e <= now) return { code: 400, error: 'That show has already ended' };
      start = Math.max(now, s - PAD_BEFORE); end = e + PAD_AFTER;
    }
    const extend = extendMinutes(body.extend);
    if (extend == null) return { code: 400, error: `Give the extra time in minutes, 0 to ${MAX_EXTEND}` };
    end += extend * 60000;
    if (end - start > MAX_LEN) end = start + MAX_LEN;
    // trim: { start, end } a shorter stretch inside it (as a 409's `adjust` offered: start once a clash is over, or
    // stop before one begins)
    if (body.trim != null) {
      const ts = Number(body.trim && body.trim.start), te = Number(body.trim && body.trim.end);
      if (!Number.isFinite(ts) || !Number.isFinite(te) || ts < start || te > end || te - ts < 60000) return { code: 400, error: 'Bad start or end time' };
      start = ts; end = te;
    }
    if (start > now + MAX_AHEAD) return { code: 400, error: 'That is too far ahead' };
    const key = accountKey(url);
    // Another recording of this channel at an overlapping time: the same show (or one already covering all of this
    // time) is returned as it is. Any other overlap is kept as asked (back-to-back shows overlap by their padding):
    // both read one provider connection (channelhub.js), recplan counts one link once, and no recording's times are
    // changed for another's (RELIABILITY.md stage 2). Without a shared connection, begin() has the later one wait.
    const showS = Number.isFinite(s) ? s : null;
    for (const j of jobs) {
      if (j.url !== url || (j.status !== 'scheduled' && j.status !== 'recording') || !(j.start < end && start < j.end)) continue;
      // (a longer recording that covers this time is joined only when it is already this person's: otherwise their
      // show would be listed under someone else's title, and that title shown to them; they get their own instead)
      const covers = j.start <= start && j.end >= end && (!peopleOn() || !ownersOf(j).length || (pid && owns(j, pid)));
      if ((showS != null && j.showStart === showS) || covers) {
        // (the same show someone else records is shared, one recording and one stream, but the answer doesn't say it
        // was there already: that would tell anyone who records what, F9)
        const wasMine = !peopleOn() || !ownersOf(j).length || (pid && owns(j, pid));
        addOwner(j, pid, seriesId);
        // Asked for more extra time than it has: give it, when that fits (best effort; the job exists either way)
        if (extend > (j.extend || 0)) extendJob(j, extend, { force: !!body.force });
        save();
        return wasMine ? { code: 200, job: j, existed: true } : { code: 201, job: j };
      }
    }
    if (jobs.filter(j => j.status === 'scheduled').length >= 100) return { code: 400, error: 'Too many recordings scheduled' };
    // The player sends its profile's "Streams allowed"; empty means the proxy's MAX_STREAMS
    const max = limitOf(key, body.max);
    // Overlapping other recordings so that more streams are needed than the account has: say which, unless told to go
    // ahead (force). Record-now is checked against streams in use at once instead (below), and its extra time here.
    if (max && !body.force && (!body.now || extend)) {
      const { peak, others } = peakNeed(jobs, { id: '', url, key, start, end, status: 'scheduled' }, start, end);
      if (peak > max) {
        return { code: 409, error: extend ? 'With the extra time it overlaps other recordings and needs more streams than the account has'
          : 'It overlaps other recordings and needs more streams than the account has', conflicts: others.filter(x => x.url !== url),
        adjust: body.now ? null : adjustFor({ id: '', url, key, start, end, status: 'scheduled' }, max) };
      }
    }
    const j = { id: crypto.randomBytes(5).toString('hex'), url, key, max, ch: clean(body.ch, 100) || 'Channel', title: clean(body.title, 160) || 'Recording',
      desc: clean(body.desc, 600), showStart: Number.isFinite(s) ? s : null, showEnd: Number.isFinite(e) ? e : null,
      start, end, status: 'scheduled', created: now, by: clean(by, 60) };
    if (seriesId) j.series = seriesId;
    if (extend) j.extend = extend;
    if (body.priority === 'high') j.priority = 'high';
    j.owners = pid ? [pid] : [];
    if (body.now) {
      // (a channel a screen is already watching is shared: channelhub.js, no new stream)
      if (max && inUse(key) >= max && !(o.sharesLink && o.sharesLink(url))) return { code: 429, error: `${streamsWord(max)} in use` };
      const disk = freeBytes();
      if (disk.free < minFree) return { code: 507, error: 'Not enough disk space for recordings' };
      if (!roomForMore()) return { code: 507, error: 'The recordings storage limit is full, and everything in it is marked Keep' };
    }
    jobs.push(j);
    trim();
    if (body.now) begin(j); else save();
    return { code: 201, job: j };
  }
  function trim() {
    // Keep the list bounded: drop the oldest missed/failed entries without a file first
    while (jobs.length > MAX_JOBS) {
      const i = jobs.findIndex(j => (j.status === 'missed' || j.status === 'failed') && !j.bytes);
      if (i < 0) break;
      jobs.splice(i, 1);
    }
  }

  // A shorter stretch of a planned recording that fits: when the clashes are all at its start, from when they're over;
  // all at its end, until they begin. At least 5 minutes, or none.
  function adjustFor(trial, max) {
    const ws = overloads([...jobs, trial], trial.key, max, Date.now()).filter(w => w.ids.includes(trial.id));
    if (!ws.length) return null;
    const first = ws[0], last = ws[ws.length - 1];
    let a = null;
    if (first.start <= trial.start && last.end < trial.end) a = { start: last.end, end: trial.end };
    else if (last.end >= trial.end && first.start > trial.start) a = { start: trial.start, end: first.start };
    if (!a || a.end - a.start < 5 * 60000) return null;
    if (peakNeed(jobs, Object.assign({}, trial, a), a.start, a.end).peak > max) return null;
    return a;
  }

  // ── Extra time at the end ──
  // Minutes past the normal end (the show's end + PAD_AFTER, or what record-now chose). null = not a valid amount.
  function extendMinutes(v) {
    if (v == null || v === '') return 0;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > MAX_EXTEND) return null;
    return n;
  }
  // Sets a scheduled or running recording's extra time to `mins` (not added to what it had). The end moves at once;
  // tick() stops a running one when it gets there. Only this recording changes: one of the same channel that it now
  // overlaps keeps its times (one shared connection records both, RELIABILITY.md stage 2), so taking the extra time
  // away again leaves nothing to put back. Needing more streams than the account has is refused (409, with the
  // recordings in the way) unless opts.force. `moved` stays in the answer, always empty, for older pages.
  function extendJob(j, mins, opts = {}) {
    if (j.status !== 'scheduled' && j.status !== 'recording') return { code: 400, error: 'Only a recording still to come or running can be extended' };
    const now = Date.now();
    const normalEnd = j.end - (j.extend || 0) * 60000;
    let end = normalEnd + mins * 60000;
    if (end - j.start > MAX_LEN) return { code: 400, error: `A recording can last ${MAX_LEN / 3600e3} hours at most` };
    if (j.status === 'recording' && end < now + 30000) return { code: 400, error: 'That time has already passed; use Stop to end it now' };
    const max = limitOf(j.key, j.max);
    if (end > j.end && max && !opts.force) {
      const { peak, others } = peakNeed(jobs, Object.assign({}, j, { end }), j.end, end);
      if (peak > max) return { code: 409, error: 'The extra time overlaps other recordings and needs more streams than the account has', conflicts: others.filter(x => x.url !== j.url) };
    }
    j.end = end;
    if (mins) j.extend = mins; else delete j.extend;
    save();
    log('[REC] extended', j.ch, '·', j.title, `+${mins} min, ends`, new Date(end).toISOString());
    return { code: 200, job: j, moved: [] };
  }

  // The admin's "Streams allowed" for the account wins (o.limitFor); else what the screen sent, else MAX_STREAMS
  function limitOf(key, asked) {
    const set = o.limitFor ? o.limitFor(key) : null;
    if (set != null) return set;
    return asked === '' || asked == null ? (o.defaultMax || 0) : Math.max(0, Number(asked) || 0);
  }
  // A high-priority recording that would be left without a stream during this one: the overloaded stretches of
  // [now, j.end] that hold both. Nothing running is ever stopped for it; a normal one just doesn't start.
  function yieldsTo(j, max) {
    for (const w of overloads(jobs, j.key, max, Date.now())) {
      if (w.start >= j.end || !w.ids.includes(j.id)) continue;
      const h = jobs.find(x => w.ids.includes(x.id) && x !== j && x.priority === 'high' && x.status === 'scheduled' && x.url !== j.url);
      if (h) return h;
    }
    return null;
  }
  // ── Run ──
  function begin(j, resume) {
    if (closed || active.has(j.id) || starting.has(j.id)) return;
    const jmax = limitOf(j.key, j.max);
    if (!resume && jmax && inUse(j.key) >= jmax && !(o.sharesLink && o.sharesLink(j.url))) {
      // The stream is held by this channel's own earlier recording, on a connection that can't be shared (HLS, or
      // SHARE_STREAMS=off): wait for it to end (tick tries every 5 s) rather than miss this one or open a second
      if (sameChannelRunning(j)) {
        if (!waitingSame.has(j.id)) { waitingSame.add(j.id); log('[REC] waiting for the same channel\'s earlier recording:', j.ch, '·', j.title); }
        return;
      }
      return finish(j, 'missed', `${streamsWord(jmax, true)} in use when it was due to start`);
    }
    if (!resume && jmax && j.priority !== 'high' && yieldsTo(j, jmax)) {
      const h = yieldsTo(j, jmax);
      // The note is read by this recording's owners: name the other one only if each of them has it too
      const named = !peopleOn() || ownersOf(j).every(p => owns(h, p));
      return finish(j, 'missed', named ? `Skipped so ${h.title}, marked high priority, has a stream`
        : 'Skipped so another recording, marked high priority, has a stream');
    }
    if (freeBytes().free < minFree) return finish(j, 'failed', 'Not enough disk space');
    if (!resume && !roomForMore()) return finish(j, 'missed', 'The recordings storage limit is full, and everything in it is marked Keep');
    if (!j.file) j.file = fileName(j);
    // The size decides where new video goes and where the index starts: never guessed. Unknown → the next tick
    // tries again (the job keeps its status); after RECOVER_TRIES it fails, and whatever is in the file stays.
    const st = sizeOf(fileOf(j));
    if (st.state === 'error') {
      if (tryAgainLater(j, 'the size', st.err)) return;
      return finish(j, 'failed', 'Its file could not be read, so it was not carried on; anything already saved is kept');
    }
    const size = st.size;
    const a = { job: j, ix: createIndexer(size), ws: null, ctl: null, timer: null, gaps: 0, breaks: 0, gen: 0, lastData: Date.now(), stopped: false };
    a.ix.offset = size - (size % 188);
    if (size % 188) {
      // A partial packet at the end (cut off by a crash) is dropped, so new packets stay aligned
      try {
        fs.truncateSync(fileOf(j), a.ix.offset);
      } catch (e) {
        if (tryAgainLater(j, 'trimming the end', e)) return;
        return finish(j, 'failed', 'Its file could not be trimmed, so it was not carried on; anything already saved is kept');
      }
    }
    if (resume && size) {
      // Carry on after a restart: rebuild the index of what's there, then append. Ticks meanwhile leave it alone,
      // and it starts only if it is still a recording, still on the list and still inside its time.
      starting.add(j.id);
      return readIndex(fileOf(j), (err, segs) => {
        starting.delete(j.id);
        if (closed || byId(j.id) !== j || j.status !== 'recording' || active.has(j.id)) return;
        // A failed read is tried again (next tick) before carrying on without the earlier part in the index
        if (err && tryAgainLater(j, 'the index', err)) return;
        readTries.delete(j.id);
        segs = err ? [] : segs;
        if (Date.now() >= j.end) return endFromDisk(j, a.ix.offset, segs);
        a.ix.segs = segs; a.ix.pendingDisc = true; start2();
      });
    }
    readTries.delete(j.id);
    if (waitingSame.delete(j.id)) j.lateMs = Math.max(0, Date.now() - j.start);
    start2();
    function start2() {
      a.ws = fs.createWriteStream(fileOf(j), { flags: 'a' });
      a.ws.on('error', err => { logErr('[REC] write failed:', err.message); stop(j.id, 'failed', 'Could not write the file: ' + err.message); });
      active.set(j.id, a);
      j.status = 'recording'; j.startedAt = j.startedAt || Date.now(); j.error = '';
      // Counts as a stream: shows in Who's watching; an admin's Stop ends the recording
      plays.set('rec-' + j.id, { key: j.key, open: 1, until: 0, since: Date.now(), id: crypto.randomBytes(6).toString('hex'),
        conns: new Set([{ destroy: () => stop(j.id, 'done', 'Stopped by an admin') }]), ch: '● Recording: ' + j.ch, device: 'Server (recording)', ip: '' });
      save();
      log('[REC] start', j.ch, '·', j.title);
      connect(a);
    }
  }
  function connect(a) {
    if (a.stopped) return;
    const j = a.job;
    a.lastData = Date.now(); a.gotData = false; a.waiting = false;   // (the watchdog counts from each try)
    // shared (channelhub.js): a screen watching this channel and this recording read one provider connection
    const fetchIt = o.openStream ? (cb, eb) => o.openStream(j.url, true, cb, eb, 'rec-' + j.id) : (cb, eb) => fetchRemote(j.url, cb, eb);
    a.ctl = fetchIt((remote, finalUrl) => {
      if (a.stopped) { remote.destroy(); return; }
      if (remote.statusCode >= 400) { remote.resume(); return retry(a, `The provider answered HTTP ${remote.statusCode}`); }
      const ct = String(remote.headers['content-type'] || '');
      if (ct.includes('mpegurl') || /\.m3u8(\?|$)/i.test(new URL(finalUrl).pathname)) { remote.resume(); a.hls = true; return hlsLoop(a, finalUrl); }
      // Dolby Digital sound converted, so the recording plays with sound in Chrome (soundfix.js; off by default)
      if (o.wrapStream && !remote.shared) remote = o.wrapStream(remote, true);   // a shared stream comes converted
      a.remote = remote;
      remote.on('data', c => {
        a.lastData = Date.now(); a.gotData = true;
        const out = a.ix.push(c);
        if (out && !a.ws.write(out)) { remote.pause(); a.ws.once('drain', () => remote.resume()); }
      });
      const ended = () => { if (a.remote === remote) { a.remote = null; retry(a, 'The provider ended the stream'); } };
      remote.on('end', ended); remote.on('close', ended); remote.on('error', ended);
    }, err => retry(a, err.message));
  }
  function retry(a, why) {
    if (a.stopped) return;
    a.ix.reconnect();
    a.gaps++;
    if (a.gotData) { a.breaks++; a.gotData = false; }   // it was recording, then lost the stream
    a.job.error = why;
    const wait = Math.min(30000, 3000 * Math.min(a.gaps, 10));
    clearTimeout(a.timer);
    a.waiting = true;   // (the watchdog leaves a reconnect that is already waiting alone)
    a.timer = setTimeout(() => connect(a), wait);
  }
  // A channel the provider sends as HLS: follow its playlist, append each new piece (MPEG-TS only)
  function hlsLoop(a, playlistUrl, gen = a.gen) {
    const gone = () => a.stopped || a.gen !== gen;   // stopped, or restarted by the watchdog
    if (gone()) return;
    a.seen = a.seen || new Set();
    getText(playlistUrl, (err, body, finalUrl) => {
      if (gone()) return;
      if (err) return retry(a, err.message);
      if (/#EXT-X-STREAM-INF/.test(body)) {
        // Master playlist: take the highest bandwidth
        let best = null, bw = -1;
        const ls = body.split('\n');
        for (let i = 0; i < ls.length; i++) {
          const m = ls[i].match(/#EXT-X-STREAM-INF:.*BANDWIDTH=(\d+)/);
          if (m && ls[i + 1] && Number(m[1]) > bw) { bw = Number(m[1]); best = ls[i + 1].trim(); }
        }
        if (!best) return retry(a, 'Empty playlist');
        let next;
        try { next = new URL(best, finalUrl).href; } catch (e) { return retry(a, 'Bad playlist'); }
        return hlsLoop(a, next, gen);
      }
      if (/#EXT-X-MAP/.test(body)) { return stop(a.job.id, 'failed', 'This channel sends a format that can’t be recorded yet'); }
      const target = Number((body.match(/#EXT-X-TARGETDURATION:(\d+)/) || [])[1]) || 6;
      const { segs, hasSeq } = mediaList(body, finalUrl);
      const ended = /#EXT-X-ENDLIST/.test(body);
      // Which pieces are new: by sequence number (a token in the link may change on every refresh), else by link
      let todo;
      if (hasSeq && segs.length) {
        const first = segs[0].seq, last = segs[segs.length - 1].seq;
        if (a.lastSeq != null && last < a.lastSeq - segs.length) { a.lastSeq = null; a.ix.reconnect(); }   // it counts from the start again
        if (a.lastSeq == null) todo = segs;
        else {
          todo = segs.filter(x => x.seq > a.lastSeq);
          if (first > a.lastSeq + 1) missed(a, (first - a.lastSeq - 1) * target);   // gone from the playlist before we got them
        }
      } else todo = segs.filter(x => !a.seen.has(x.id));
      const done = x => {
        if (x.seq != null) a.lastSeq = Math.max(a.lastSeq == null ? -1 : a.lastSeq, x.seq);
        else { a.seen.add(x.id); if (a.seen.size > 5000) a.seen = new Set([...a.seen].slice(-2000)); }
      };
      const next = () => {
        if (gone()) return;
        const x = todo.shift();
        if (!x) {
          a.timer = setTimeout(() => hlsLoop(a, playlistUrl, gen), ended ? 5000 : Math.max(1000, target * 500));
          return;
        }
        piece(x, 0);
      };
      // One piece; one more try if it failed before any of it was written. A piece that can't be had is skipped and
      // counted as missing (taking it again after part of it was written would put that part in twice).
      const piece = (x, tries) => {
        let wrote = false, settled = false;
        const fail = () => {
          if (settled || gone()) return;
          settled = true;
          if (!wrote && tries < 1) { a.timer = setTimeout(() => { if (!gone()) piece(x, tries + 1); }, 1000); return; }
          missed(a, x.dur || target);
          done(x); next();
        };
        a.ctl = fetchRemote(x.u, remote => {
          if (gone()) { remote.destroy(); return; }
          if (remote.statusCode >= 400) { remote.resume(); return fail(); }
          remote.on('data', c => {
            if (gone() || settled) return;
            wrote = true; a.lastData = Date.now(); a.gotData = true;
            const out = a.ix.push(c);
            if (out && !a.ws.write(out)) { remote.pause(); a.ws.once('drain', () => remote.resume()); }
          });
          remote.on('end', () => { if (settled || gone()) return; settled = true; a.ix.rest = null; done(x); next(); });
          remote.on('error', fail);
        }, fail);
      };
      next();
    });
  }
  // Part of the programme couldn't be had: the next piece is marked as a jump, and the recording says so when it ends
  function missed(a, secs) { a.missedSecs = (a.missedSecs || 0) + secs; a.ix.reconnect(); }
  function restartStalled(a) {
    a.gen++;
    clearTimeout(a.timer);
    if (a.ctl) a.ctl.cancel();
    const r = a.remote; a.remote = null;   // (so its end isn't taken as a second drop)
    if (r) r.destroy();
    log('[REC] no new video for', Math.round(STALL_MS / 1000), 's, reconnecting:', a.job.ch);
    retry(a, `No new video from the provider for ${Math.round(STALL_MS / 1000)} seconds`);
  }
  function getText(url, cb) {
    let done = false;
    const once = (...x) => { if (!done) { done = true; cb(...x); } };
    fetchRemote(url, (remote, finalUrl) => {
      if (remote.statusCode >= 400) { remote.resume(); return once(new Error(`HTTP ${remote.statusCode}`)); }
      let body = '';
      remote.setEncoding('utf8');
      remote.on('data', c => { body += c; if (body.length > 2 * 1024 * 1024) { remote.destroy(); once(new Error('Playlist too large')); } });
      remote.on('end', () => once(null, body, finalUrl));
      remote.on('error', err => once(err));
    }, err => once(err));
  }
  // End a running recording (or a scheduled one that never ran)
  function stop(id, status, note) {
    const a = active.get(id);
    const j = byId(id);
    if (!j) return;
    if (!a) return finish(j, status, note);
    if (a.stopped) return;
    a.stopped = true;
    clearTimeout(a.timer);
    if (a.ctl) a.ctl.cancel();
    if (a.remote) a.remote.destroy();
    active.delete(id);
    plays.delete('rec-' + id);
    const segs = a.ix.list(true);
    j.breaks = a.breaks;
    if (a.breaks && status === 'done' && !note) note = a.breaks === 1 ? 'The provider dropped it once: a short part is missing' : `The provider dropped it ${a.breaks} times: short parts are missing`;
    j.missedSecs = Math.round(a.missedSecs || 0);
    if (j.missedSecs && status === 'done' && !note) note = `About ${j.missedSecs < 90 ? j.missedSecs + ' seconds' : Math.round(j.missedSecs / 60) + ' minutes'} couldn’t be downloaded from the provider and are missing`;
    if (status === 'done' && j.lateMs >= 30000) {
      const late = `Started ${Math.max(1, Math.round(j.lateMs / 60000))} min late: the same channel's earlier recording held the only free stream`;
      note = note ? late + '. ' + note : late;
    }
    j.bytes = a.ix.offset;
    j.dur = Math.round(segs.reduce((t, s) => t + s[1], 0));
    a.ws.end(() => {
      if (j.bytes) {
        idxCache.set(id, segs);
        fs.writeFile(fileOf(j) + '.idx.json', JSON.stringify(segs), () => {});
      }
    });
    if (!j.bytes && status === 'done') {
      status = 'failed';
      note = j.error || 'The provider sent nothing';
      // Removed only when it is really empty (j.bytes is what this run counted, from the size measured at its start)
      const st = sizeOf(fileOf(j));
      if (st.state === 'ok' && st.size < 188) {
        try { fs.unlinkSync(fileOf(j)); } catch (e) { logErr('[REC] could not delete the empty', j.file, '·', e.code || e.message); }
        j.file = '';
      }
    }
    finish(j, status, note);
    log('[REC] end', j.ch, '·', j.title, '·', status, note || '', `${(j.bytes / 1048576).toFixed(0)} MB`);
  }
  function finish(j, status, note) {
    waitingSame.delete(j.id);
    j.status = status;
    j.endedAt = Date.now();
    if (status === 'done') j.error = '';
    if (note) { if (status === 'done') j.note = note; else j.error = note; }
    if (status === 'missed') logErr('[REC] missed', j.ch, '·', j.title, '·', note || '');
    save();
    if (status === 'done') for (const sid of [j.series, ...(j.seriesAlso || [])].filter(Boolean)) afterSeriesDone(j, sid);
  }

  // A recording whose end passed while the server was off: what's on disk is kept, measured and indexed
  // (RELIABILITY.md stage 1) A size that can't be read leaves the job, its file and its file reference as they are:
  // the next tick tries again, and after RECOVER_TRIES it is marked failed with the file kept. Only a file measured
  // as empty is deleted; a missing one keeps its (dangling) reference, which nothing reads without a size.
  function recoverEnded(j) {
    const note = 'Cut short: the server restarted';
    const st = j.file ? sizeOf(fileOf(j)) : { state: 'missing', size: 0 };
    if (st.state === 'error') {
      if (tryAgainLater(j, 'the size', st.err)) return;
      return finish(j, 'failed', note + ', and its file could not be read. The file is kept');
    }
    const size = st.size - st.size % 188;
    if (!size) {
      if (st.state === 'ok') {
        try { fs.unlinkSync(fileOf(j)); j.file = ''; } catch (e) { logErr('[REC] could not delete the empty', j.file, '·', e.code || e.message); }
      }
      readTries.delete(j.id);
      j.bytes = 0; j.dur = 0;
      return finish(j, 'failed', note + ', and nothing was saved');
    }
    // A partial packet at the end goes; if it can't, the playlist simply never points past `size`
    if (size !== st.size) {
      try { fs.truncateSync(fileOf(j), size); } catch (e) { logErr('[REC] could not trim', j.file, '·', e.code || e.message); }
    }
    starting.add(j.id);
    readIndex(fileOf(j), (err, segs) => {
      starting.delete(j.id);
      if (closed || byId(j.id) !== j || j.status !== 'recording' || active.has(j.id)) return;
      if (err && tryAgainLater(j, 'the index', err)) return;
      readTries.delete(j.id);
      endFromDisk(j, size, err ? [] : segs);
    });
  }
  function endFromDisk(j, size, segs) {
    j.bytes = size;
    j.dur = Math.round(segs.reduce((t, s) => t + s[1], 0));
    if (!segs.length) return finish(j, 'failed', 'Cut short: the server restarted, and what was saved can’t be played');
    idxCache.set(j.id, segs);
    fs.writeFile(fileOf(j) + '.idx.json', JSON.stringify(segs), () => {});
    log('[REC] recovered after a restart', j.ch, '·', j.title, `${(size / 1048576).toFixed(0)} MB`);
    finish(j, 'done', 'Cut short: the server restarted');
  }

  // Every 5 s: start what's due, end what's over, watch the disk
  function tick() {
    const now = Date.now();
    for (const j of jobs) if (j.status === 'recording' && active.has(j.id) && now >= j.end) stop(j.id, 'done');
    const order = j => (j.status === 'scheduled' && j.priority === 'high' ? 0 : 1);
    for (const j of jobs.slice().sort((a, b) => order(a) - order(b) || a.start - b.start)) {
      if (j.status === 'scheduled' && now >= j.start) {
        if (now >= j.end) finish(j, 'missed', waitingSame.has(j.id)
          ? 'The same channel was still being recorded by an earlier recording, and no second stream was free'
          : 'The server was off when it was due');
        else begin(j);
      } else if (j.status === 'recording' && !active.has(j.id) && !starting.has(j.id)) {
        if (now >= j.end) recoverEnded(j);
        else begin(j, true);
      }
    }
    for (const a of active.values()) if (!a.stopped && !a.waiting && now - a.lastData > STALL_MS) restartStalled(a);
    if (active.size && freeBytes().free < minFree / 2) for (const id of [...active.keys()]) stop(id, 'failed', 'The disk is full');
    enforceLimit();
  }
  const ticker = setInterval(tick, 5000);
  ticker.unref();
  setTimeout(tick, 500).unref();


  // ── Series: every airing of a title on a channel ──
  // A rule keeps the channel link and where its guide comes from: the provider's full guide (XMLTV, with
  // the channel's tvg-id; titles and, since 2026-12-14, descriptions) or Xtream's short guide for that stream (titles and descriptions).
  // Every 30 min (and when a rule is made) the guide is read and each matching airing in the next day
  // becomes an ordinary scheduled recording, tagged with the rule. Repeats (an episode with a description
  // already recorded by this rule) are skipped when the guide has descriptions. Older recordings beyond
  // the rule's "keep" are deleted after a new one finishes.
  const norm = t => titleTags(t).title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^(new|live|premiere)\s*[:\-–]\s*/, '').replace(/\s*[([]\s*(new|live|hd)\s*[)\]]\s*$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
  const b64 = s => { try { return Buffer.from(String(s || ''), 'base64').toString('utf8'); } catch (e) { return ''; } };
  const byRule = id => series.find(r => r.id === id);
  function viewRule(r) {
    // only recordings the rule's own person still has (security review 2026-12-18, F10)
    const mine = jobs.filter(j => inSeries(j, r.id) && (!peopleOn() || !r.person || owns(j, r.person)));
    const next = mine.filter(j => j.status === 'scheduled' || j.status === 'recording').sort((a, b) => a.start - b.start)[0];
    return { id: r.id, ch: r.ch, title: r.title, keep: r.keep, skipRepeats: r.skipRepeats, extend: r.extend || 0, priority: r.priority || 'normal', error: r.error || '', created: r.created,
      checked: r.checked || null, recorded: mine.filter(j => j.status === 'done').length, next: next ? (next.showStart || next.start) : null,
      fullGuide: !!r.guide.xmltv, person: r.person || '', personName: (r.person && o.personName && o.personName(r.person)) || '' };
  }
  function addSeries(body, by, pid) {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!/^https?:\/\//i.test(url) || url.length > 2000) return { code: 400, error: 'Missing or bad channel link' };
    const g = body.guide || {};
    const okUrl = u => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 2000;
    let guide;
    if (okUrl(g.xmltv) && typeof g.id === 'string' && g.id && g.id.length <= 200) guide = { xmltv: g.xmltv, id: g.id };
    else if (okUrl(g.short)) guide = { short: g.short };
    else return { code: 400, error: 'This channel has no guide, so a series can’t be found' };
    const match = norm(body.title);
    if (!match) return { code: 400, error: 'Missing show title' };
    const keep = Math.max(0, Math.min(100, Math.round(Number(body.keep)) || 0));
    const skipRepeats = body.skipRepeats !== false;
    const extend = extendMinutes(body.extend);
    if (extend == null) return { code: 400, error: `Give the extra time in minutes, 0 to ${MAX_EXTEND}` };
    const max = body.max === '' || body.max == null ? (o.defaultMax || 0) : Math.max(0, Number(body.max) || 0);
    let r = series.find(x => x.url === url && x.match === match && (x.person || '') === (pid || ''));
    const priority = body.priority === 'high' ? 'high' : 'normal';
    if (r) Object.assign(r, { keep, skipRepeats, guide, max, extend, priority });
    else {
      if (series.length >= 50) return { code: 400, error: 'Too many series' };
      r = { id: crypto.randomBytes(5).toString('hex'), url, key: accountKey(url), max, ch: clean(body.ch, 100) || 'Channel',
        title: clean(body.title, 160), match, guide, keep, skipRepeats, extend, priority, seen: [], created: Date.now(), by: clean(by, 60), person: pid || '' };
      series.push(r);
    }
    save();
    return { code: 201, rule: r };
  }
  function removeSeries(id) {
    const r = byRule(id);
    if (!r) return false;
    series = series.filter(x => x !== r);
    // What's still to come is cancelled (or, shared with someone else, left to them); recorded ones stay
    for (const j of jobs.filter(x => inSeries(x, id) && x.status === 'scheduled')) dropOwner(j, r.person, id);
    save();
    return true;
  }
  function readGuide(r) {
    if (r.guide.xmltv) {
      return o.getGuide(r.guide.xmltv).then(g => {
        const d = new Map((g.descs ? g.descs(r.guide.id) : []).map(x => [x[0], x[1]]));   // descriptions: repeats can be skipped
        return g.channel(r.guide.id).map(p => ({ s: p[0], e: p[1], title: p[2], desc: d.get(p[0]) || '' }));
      });
    }
    return new Promise((resolve, reject) => getText(r.guide.short, (err, body) => {
      if (err) return reject(err);
      let d; try { d = JSON.parse(body); } catch (e) { return reject(new Error('The guide answer was not readable')); }
      resolve(((d && d.epg_listings) || []).map(p => ({ s: Number(p.start_timestamp), e: Number(p.stop_timestamp), title: b64(p.title).trim(), desc: b64(p.description).trim() })));
    }));
  }
  async function checkSeries(r) {
    if (!r.url) return;   // its link couldn't be read (the data key changed): it says so in r.error
    let list;
    try { list = await readGuide(r); }
    catch (e) { r.error = 'Couldn’t read the guide: ' + e.message; save(); return; }
    if (!byRule(r.id)) return;   // removed meanwhile
    r.error = ''; r.checked = Date.now();
    const now = Date.now() / 1000;
    const seen = new Set(r.seen || []);
    for (const p of list) {
      if (!(p.e > now) || !(p.s < now + 26 * 3600) || !(p.e > p.s) || norm(p.title) !== r.match) continue;
      if (jobs.some(j => inSeries(j, r.id) && j.showStart === p.s * 1000)) continue;
      if (r.skipRepeats && p.desc) {
        const h = hash(clean(p.desc, 600));
        if (seen.has(h) || jobs.some(j => inSeries(j, r.id) && j.status !== 'missed' && j.status !== 'failed' && j.desc && hash(j.desc) === h)) continue;
      }
      const res = add({ url: r.url, ch: r.ch, title: p.title, desc: p.desc, s: p.s, e: p.e, max: r.max, extend: r.extend || 0, priority: r.priority, force: true }, r.by, r.id, r.person || '');
      if (res.error) logErr('[REC] series', r.title, ':', res.error);
    }
    save();
  }
  function checkAllSeries() { for (const r of series.slice()) checkSeries(r); }
  // After a series recording finishes: remember the episode, keep only the newest "keep"
  function afterSeriesDone(j, sid) {
    const r = byRule(sid);
    if (!r) return;
    if (j.desc) { r.seen = (r.seen || []).concat(hash(j.desc)).slice(-300); }
    if (!r.keep) return;
    // Only recordings the rule's own person still has (security review 2026-12-18, F3); one marked Keep stays
    const mine = x => !peopleOn() || !r.person || owns(x, r.person);
    const done = jobs.filter(x => inSeries(x, r.id) && x.status === 'done' && mine(x)).sort((a, b) => (b.showStart || b.start) - (a.showStart || a.start));
    for (const old of done.slice(r.keep)) {
      if (old.kept) continue;
      log('[REC] series keeps', r.keep, ': deleting', old.title);
      if (r.person && ownersOf(old).some(x => x !== r.person)) dropOwner(old, r.person, r.id); else remove(old.id);
    }
  }
  const seriesTimer = setInterval(checkAllSeries, 30 * 60 * 1000);
  seriesTimer.unref();
  setTimeout(checkAllSeries, 10 * 1000).unref();

  // ── Storage limit ──
  function usedBytes() {
    let n = 0;
    for (const j of jobs) { const a = active.get(j.id); n += a ? a.ix.offset : (j.file ? j.bytes || 0 : 0); }
    return n;
  }
  // Finished recordings that may be deleted to make room, oldest first
  const deletable = () => jobs.filter(j => (j.status === 'done' || j.status === 'failed') && j.file && j.bytes && !j.kept)
    .sort((a, b) => (a.endedAt || a.start) - (b.endedAt || b.start));
  // A new recording may start unless the limit is reached and nothing can be deleted for it
  function roomForMore() { return !settings.limit || usedBytes() < settings.limit || deletable().length > 0; }
  function enforceLimit() {
    if (!settings.limit) return;
    let used = usedBytes();
    if (used <= settings.limit) return;
    for (const j of deletable()) {
      if (used <= settings.limit) break;
      used -= j.bytes;
      autoDeleted = autoDeleted.concat({ id: j.id, title: j.title, ch: j.ch, bytes: j.bytes, at: Date.now(), owners: ownersOf(j) }).slice(-30);
      log('[REC] storage limit: deleting', j.title, `${(j.bytes / 1e9).toFixed(1)} GB`);
      remove(j.id);
    }
    // Still over with nothing left to delete (the rest is marked Keep): end what's recording
    if (used > settings.limit) for (const id of [...active.keys()]) stop(id, 'done', 'Stopped: the recordings storage limit is full');
  }

  // The first profile is the owner's: every recording and series so far becomes theirs
  function adoptAll(pid) {
    for (const j of jobs) if (!ownersOf(j).length) j.owners = [pid];
    for (const r of series) if (!r.person) r.person = pid;
    save();
  }
  // A profile is deleted: its series go, and its recordings unless someone else has them too. Returns how many went.
  function removePerson(pid) {
    for (const r of series.filter(x => x.person === pid)) removeSeries(r.id);
    let n = 0;
    for (const j of jobs.filter(x => owns(x, pid))) if (dropOwner(j, pid)) n++;
    save();
    return n;
  }

  function remove(id) {
    const j = byId(id);
    if (!j) return false;
    if (active.has(id)) stop(id, 'done', 'Stopped');
    if (j.file) for (const f of [fileOf(j), fileOf(j) + '.idx.json']) {
      fs.unlink(f, err => { if (err && err.code !== 'ENOENT') logErr('[REC] could not delete', path.basename(f), '·', err.code || err.message, '(it still uses disk space)'); });
    }
    idxCache.delete(id);
    jobs = jobs.filter(x => x !== j);
    save();
    return true;
  }

  // ── Conflicts, for the list (worked out on every request, so a new schedule or a changed limit shows at once) ──
  // conflicts: stretches when the account's recordings need more streams than it has and one of yours is among them
  // (someone else's shown only by its time); warnings: one of yours due within 30 min that people watching would leave
  // without a stream (they are never cut off for it).
  const WARN_AHEAD = 30 * 60 * 1000;
  function planFor(req) {
    const now = Date.now();
    const mine = jobs.filter(j => (j.status === 'scheduled' || j.status === 'recording') && canSee(j, req));
    const conflicts = [], warnings = [];
    for (const key of new Set(mine.map(j => j.key))) {
      const max = limitOf(key, (mine.find(j => j.key === key) || {}).max);
      for (const w of overloads(jobs, key, max, now)) {
        if (!w.ids.some(id => mine.some(j => j.id === id))) continue;
        conflicts.push({ start: w.start, end: w.end, need: w.need, max, jobs: w.ids.map(id => conflictView(byId(id), req)) });
      }
      if (!max) continue;
      const recsNow = [...active.values()].filter(a => a.job.key === key).length;
      const viewers = Math.max(0, inUse(key) - recsNow);
      if (!viewers) continue;
      for (const j of mine.filter(x => x.key === key && x.status === 'scheduled' && x.start - now < WARN_AHEAD)) {
        if (viewers + needAt(jobs, key, Math.max(now, j.start)) > max) warnings.push({ id: j.id, start: j.start, viewers, max });
      }
    }
    return { conflicts, warnings };
  }

  // ── HTTP ──
  const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  function readJson(req, res, cb) {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', c => { body += c; if (body.length > 64 * 1024) { res.writeHead(413); res.end(); req.destroy(); } });
    req.on('end', () => { if (res.writableEnded) return; let v; try { v = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { error: 'Bad JSON' }); } cb(v || {}); });
  }
  function segsFor(j, cb) {
    const a = active.get(j.id);
    if (a) return cb(a.ix.list(false), a.ix.offset, false);
    if (idxCache.has(j.id)) return cb(idxCache.get(j.id), j.bytes, true);
    fs.readFile(fileOf(j) + '.idx.json', 'utf8', (err, txt) => {
      let segs = null;
      try { segs = JSON.parse(txt); } catch (e) {}
      if (Array.isArray(segs)) { idxCache.set(j.id, segs); return cb(segs, j.bytes, true); }
      indexFile(fileOf(j), (err2, s2) => {
        if (err2) return cb(null);
        idxCache.set(j.id, s2);
        fs.writeFile(fileOf(j) + '.idx.json', JSON.stringify(s2), () => {});
        cb(s2, j.bytes, true);
      });
    });
  }
  function serveFile(req, res, j, download) {
    const a = active.get(j.id);
    const size = a ? a.ix.offset : j.bytes;
    const headers = { 'Content-Type': 'video/mp2t', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(j.file)}`;
    let start = 0, end = size - 1, code = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      if (m[1] === '') { start = Math.max(0, size - Number(m[2])); }
      else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
      code = 206; headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = String(size ? end - start + 1 : 0);
    res.writeHead(code, headers);
    if (req.method === 'HEAD' || !size) { res.end(); return; }
    const rs = fs.createReadStream(fileOf(j), { start, end });
    rs.on('error', () => res.destroy());
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  }
  // Returns true if it handled the request
  function handle(req, res, pathname, query, who) {
    if (!pathname.startsWith('/recordings')) return false;
    const id = typeof query.id === 'string' && /^[0-9a-f]{10}$/.test(query.id) ? query.id : '';
    const found = id ? byId(id) : null;
    const j = found && canSee(found, req) ? found : null;
    // Someone else's on a shared recording: actions take it off your list instead of ending it for everyone
    const sharedWithOthers = x => peopleOn() && owns(x, personOf(req)) && ownersOf(x).length > 1;
    if (pathname === '/recordings') {
      if (req.method === 'GET') {
        const d = freeBytes();
        const pid = personOf(req), admin = isAdmin(req);
        const mineSeries = r => !peopleOn() || admin || (r.person || '') === pid;
        json(res, 200, { list: jobs.filter(x => canSee(x, req)).map(viewFor(req)).sort((x, y) => y.start - x.start), series: series.filter(mineSeries).map(viewRule),
          me: pid || null, everyone: peopleOn() && admin,
          limit: settings.limit, used: usedBytes(), canSetLimit: admin,
          autoDeleted: autoDeleted.filter(d => !peopleOn() || admin || (d.owners || []).includes(pid)), free: Number.isFinite(d.free) ? d.free : null, total: d.total || null,
          ...planFor(req) });
        return true;
      }
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      readJson(req, res, body => {
        if (o.realBody) body = o.realBody(body);   // a screen's login stand-ins → the real login
        if (peopleOn() && !personOf(req)) return json(res, 403, { error: 'Pick your profile first' });
        mayRecord(req, body && body.url).then(ok => {
          if (!ok) return json(res, 403, { error: 'That channel isn’t on this profile' });
          const r = add(body, who, null, personOf(req));
          if (r.error) return json(res, r.code, { error: r.error, conflicts: (r.conflicts || []).map(x => conflictView(x, req)), adjust: r.adjust || null });
          json(res, r.code, { job: viewFor(req)(r.job), existed: !!r.existed });
        });
      });
      return true;
    }
    if (pathname === '/recordings/series') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      readJson(req, res, body => {
        if (o.realBody) body = o.realBody(body);   // a screen's login stand-ins → the real login
        if (peopleOn() && !personOf(req)) return json(res, 403, { error: 'Pick your profile first' });
        mayRecord(req, body && body.url).then(ok => {
          if (!ok) return json(res, 403, { error: 'That channel isn’t on this profile' });
          const r = addSeries(body, who, personOf(req));
          if (r.error) return json(res, r.code, { error: r.error });
          checkSeries(r.rule).then(() => json(res, r.code, { series: viewRule(r.rule), list: jobs.filter(j => j.series === r.rule.id && canSee(j, req)).map(viewFor(req)) }));
        });
      });
      return true;
    }
    if (pathname === '/recordings/settings') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      if (!(o.isAdmin && o.isAdmin(req))) { json(res, 403, { error: 'Only an admin can change the storage limit' }); return true; }
      readJson(req, res, body => {
        const gb = Number(body.limitGB);
        if (!Number.isFinite(gb) || gb < 0 || gb > 1e6) return json(res, 400, { error: 'Give the limit in GB (0 for no limit)' });
        settings.limit = Math.round(gb * 1e9);
        log('[REC] storage limit set to', gb ? gb + ' GB' : 'none', 'by', who || '?');
        save();
        enforceLimit();
        json(res, 200, { limit: settings.limit, used: usedBytes() });
      });
      return true;
    }
    if (pathname === '/recordings/keep') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      if (!j) { json(res, 404, { error: 'No such recording' }); return true; }
      if (peopleOn() && !isAdmin(req) && !owns(j, personOf(req))) { json(res, 403, { error: 'Not your recording' }); return true; }
      // Shared with another profile: taking Keep off could let the storage limit delete their copy too
      if (query.on !== '1' && j.kept && sharedWithOthers(j) && !isAdmin(req)) {
        json(res, 403, { error: 'Someone else has this recording too, so only an admin can take Keep off' });
        return true;
      }
      j.kept = query.on === '1';
      save();
      json(res, 200, { kept: j.kept });
      return true;
    }
    // Several finished (or missed) recordings at once: the same rules as one at a time, and Keep is respected.
    // Body { ids: [...] } (at most 500). Recordings still to come or running, and ones marked Keep, are left alone;
    // one shared with another profile only leaves your list. Unknown or unseen ids count as not found.
    if (pathname === '/recordings/delete-many') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      readJson(req, res, body => {
        const list = body && Array.isArray(body.ids) ? body.ids : null;
        if (!list || list.length > 500 || !list.every(x => typeof x === 'string' && /^[0-9a-f]{10}$/.test(x))) {
          return json(res, 400, { error: 'Give the recordings to delete' });
        }
        const out = { deleted: 0, mineOnly: 0, kept: 0, running: 0, notFound: 0 };
        for (const rid of new Set(list)) {
          const x = byId(rid);
          if (!x || !canSee(x, req)) { out.notFound++; continue; }
          if (x.status === 'recording' || x.status === 'scheduled') { out.running++; continue; }
          if (x.kept) { out.kept++; continue; }
          if (sharedWithOthers(x)) { dropOwner(x, personOf(req)); out.mineOnly++; continue; }
          remove(rid);
          out.deleted++;
        }
        if (out.mineOnly) save();
        log('[REC] deleted', out.deleted, 'at once', out.mineOnly ? `(+${out.mineOnly} off one list)` : '', 'by', who || '?');
        json(res, 200, out);
      });
      return true;
    }
    if (pathname === '/recordings/priority') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      if (!j) { json(res, 404, { error: 'No such recording' }); return true; }
      if (peopleOn() && !isAdmin(req) && !owns(j, personOf(req))) { json(res, 403, { error: 'Not your recording' }); return true; }
      if (j.status !== 'scheduled' && j.status !== 'recording') { json(res, 400, { error: 'Only a recording still to come or running has a priority' }); return true; }
      // Shared with another profile: raising it helps everyone, lowering it could get their recording skipped
      if (query.on !== '1' && j.priority === 'high' && sharedWithOthers(j) && !isAdmin(req)) {
        json(res, 403, { error: 'Someone else records this too, so only an admin can lower its priority' });
        return true;
      }
      if (query.on === '1') j.priority = 'high'; else delete j.priority;
      save();
      json(res, 200, { job: viewFor(req)(j) });
      return true;
    }
    if (pathname === '/recordings/extend') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      if (!j) { json(res, 404, { error: 'No such recording' }); return true; }
      if (peopleOn() && !isAdmin(req) && !owns(j, personOf(req))) { json(res, 403, { error: 'Not your recording' }); return true; }
      readJson(req, res, body => {
        const mins = extendMinutes(body && body.mins);
        if (mins == null || body.mins == null) return json(res, 400, { error: `Give the extra time in minutes, 0 to ${MAX_EXTEND}` });
        // Shared with another profile: it can be made longer for everyone, but only an admin can shorten it
        if (mins < (j.extend || 0) && sharedWithOthers(j) && !isAdmin(req)) return json(res, 403, { error: 'Someone else records this too, so it can only be made longer' });
        const r = extendJob(j, mins, { force: !!body.force });
        if (r.error) return json(res, r.code, { error: r.error, conflicts: (r.conflicts || []).map(x => conflictView(x, req)) });
        json(res, 200, { job: viewFor(req)(r.job), moved: r.moved.map(x => conflictView(x, req)) });
      });
      return true;
    }
    if (pathname === '/recordings/series/delete') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      const r = id && byRule(id);
      if (r && peopleOn() && !isAdmin(req) && (r.person || '') !== personOf(req)) { json(res, 404, { error: 'No such series' }); return true; }
      const ok = !!r && removeSeries(id);
      json(res, ok ? 200 : 404, ok ? { deleted: true } : { error: 'No such series' });
      return true;
    }
    if (pathname === '/recordings/stop' || pathname === '/recordings/delete') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return true; }
      if (!j) { json(res, 404, { error: 'No such recording' }); return true; }
      if (sharedWithOthers(j)) { dropOwner(j, personOf(req)); json(res, 200, { deleted: true, mineOnly: true }); return true; }
      if (pathname === '/recordings/delete') { remove(id); json(res, 200, { deleted: true }); return true; }
      if (j.status === 'recording') stop(id, 'done', 'Stopped early');
      else if (j.status === 'scheduled') { jobs = jobs.filter(x => x !== j); save(); }
      json(res, 200, { ok: true });
      return true;
    }
    if (pathname === '/recordings/play.m3u8') {
      if (!j || !j.file) { res.writeHead(404); res.end('No such recording'); return true; }
      segsFor(j, (segs, size, finished) => {
        if (!segs) { res.writeHead(404); res.end('Recording file missing'); return; }
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
        res.end(playlistFor(segs, size, `/recordings/file?id=${j.id}`, finished && j.status !== 'recording'));
      });
      return true;
    }
    if (pathname === '/recordings/file') {
      if (!j || !j.file) { res.writeHead(404); res.end('No such recording'); return true; }
      serveFile(req, res, j, query.dl === '1');
      return true;
    }
    res.writeHead(404); res.end('Not found');
    return true;
  }

  // Recordings still due carry on after the restart; size and length are saved in case the end passes meanwhile
  function shutdown() {
    closed = true;
    for (const id of [...active.keys()]) {
      const a = active.get(id); a.stopped = true; clearTimeout(a.timer); if (a.ctl) a.ctl.cancel(); if (a.remote) a.remote.destroy(); a.ws.end();
      a.job.bytes = a.ix.offset; a.job.dur = Math.round(a.ix.list(false).reduce((t, s) => t + s[1], 0));
    }
    save(true);
  }
  return { handle, add, stop, remove, tick, enforceLimit, usedBytes, adoptAll, removePerson, shutdown, checkAllSeries, list: () => jobs.map(view), _jobs: () => jobs, _series: () => series };
}

module.exports = { createRecorder, createIndexer, playlistFor, indexFile, mediaList, PAD_BEFORE, PAD_AFTER };
