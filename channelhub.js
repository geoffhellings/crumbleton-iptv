// Stream sharing (ROADMAP stage 4): one provider connection per channel link, shared by everything on this proxy that
// wants that channel at the same time: each screen's rewind session (timeshift.js, which feeds the screen's live
// picture) and recordings (recorder.js). The provider sees one stream; the account's stream count goes up by one.
//
// A hub opens the link on the first request. If the provider answers with MPEG-TS, every subscriber gets its own
// copy of the bytes. One that joins later first gets about BACKLOG seconds of the newest pieces, from a piece start
// (a PAT and a keyframe, found by recorder.js createIndexer): its player has at once the start-up buffer it would
// otherwise wait for (the player's target is 2-25 s), and is as far behind live as it would be on its own connection.
// Anything else (an error, an HLS playlist) is not shared: the first request gets the provider's answer as it is, and
// any other request waiting with it opens its own connection, exactly as before sharing.
//
// Sound: subscribers that need Dolby Digital converted to AAC (soundfix.js) share a second hub fed from the first, so
// ffmpeg runs once per channel and no second provider connection is opened.
//
// A subscriber that falls too far behind is cut off (it reconnects, as after any drop). When the provider ends the
// stream every subscriber sees the end and reconnects; when the last subscriber leaves, the hub closes the connection.
'use strict';
const { PassThrough } = require('stream');
const { createIndexer } = require('./recorder');

const SLOW_SUB = 32 * 1024 * 1024;   // bytes a subscriber may fall behind before it is cut off
const MAX_RECENT = 32 * 1024 * 1024; // the start-up copy kept for late joiners, at most
const ALONE_RECENT = 2 * 1024 * 1024; // no picture to cut at (radio): late joiners just start at the newest bytes
const BACKLOG = 15;                   // seconds of the newest pieces a late joiner starts with
const PACE_BYTES = 64 * 1024;          // a late joiner's backlog goes out in pieces this size…
const PACE_MS = 5;                    // …this far apart (mpegts.js mishandles the whole backlog arriving in one instant)
const QUIET_MS = 3000;                // a connection that has sent nothing for this long is not joined: a new reader opens its own

/**
 * @param {{ fetchRemote: Function, wrap?: (s: import('stream').Readable, aac: boolean) => import('stream').Readable,
 *   converts?: () => boolean, log?: Function, logErr?: Function }} o
 */
function createChannelHub(o) {
  const log = o.log || (() => {}), logErr = o.logErr || (() => {});
  const backlog = o.backlogSecs != null ? o.backlogSecs : BACKLOG;
  const quietMs = o.quietMs || QUIET_MS;
  // live and still sending (a stalled connection keeps its readers, but nobody new joins it)
  const flowing = h => h.live && Date.now() - h.lastData < quietMs;
  const hubs = new Map();   // 'raw|<link>' or 'aac|<link>' → the hub new readers join
  const all = new Set();    // every open hub, including quiet ones left to their readers
  let nextId = 1;

  /**
   * Like fetchRemote: onRes(stream, finalUrl) with stream.statusCode and stream.headers, or onErr(err).
   * tag: the play this is for ('ts-<id>', 'rec-<id>'), so the stream count can tell who shares a connection.
   * @returns {{ cancel: () => void }}
   */
  function open(url, aac, onRes, onErr, tag) {
    const mode = aac && (!o.converts || o.converts()) && o.wrap ? 'aac' : 'raw';
    const k = mode + '|' + url;
    let h = hubs.get(k);
    if (h && h.live && !flowing(h)) { hubs.delete(k); h = null; }   // gone quiet: left to its readers, a fresh one for this
    if (!h || h.closing) h = newHub(k, url, mode);
    const sub = { tag: tag || '', onRes, onErr, stream: null, done: false };
    if (h.live) attach(h, sub); else h.waiting.push(sub);
    return { cancel: () => leave(h, sub) };
  }

  function newHub(k, url, mode) {
    const h = { id: nextId++, k, url, mode, live: false, closing: false, waiting: [], subs: new Set(), remote: null, handle: null,
      statusCode: 200, headers: {}, finalUrl: url, ix: createIndexer(0), recent: [], recentBytes: 0, conn: 0 };
    h.conn = h.id;
    hubs.set(k, h); all.add(h);
    if (mode === 'raw') connectRaw(h); else connectAac(h);
    return h;
  }

  // ── The provider connection ──
  function connectRaw(h) {
    h.handle = o.fetchRemote(h.url, (remote, finalUrl) => {
      h.handle = null;
      if (h.closing) { remote.destroy(); return; }
      const ct = String(remote.headers['content-type'] || '');
      let list = ct.includes('mpegurl');
      try { list = list || /\.m3u8$/i.test(new URL(finalUrl).pathname); } catch (e) { /* not a URL: not a playlist */ }
      if (remote.statusCode >= 400 || list) return notShared(h, remote, finalUrl);
      h.remote = remote; h.statusCode = remote.statusCode || 200; h.headers = remote.headers; h.finalUrl = finalUrl;
      goLive(h);
      remote.on('data', c => onData(h, c));
      remote.on('error', err => logErr('[SHARE] provider stream error:', err.message));
      remote.on('close', () => upstreamEnded(h));
      remote.on('end', () => upstreamEnded(h));
    }, err => {
      failed(h, err);
    });
  }
  // Converted sound: fed by a subscription to the same link's raw hub (one provider connection, one ffmpeg)
  function connectAac(h) {
    h.handle = open(h.url, false, (raw, finalUrl) => {
      h.handle = null;
      if (h.closing) { raw.destroy(); return; }
      if (raw.statusCode >= 400 || !raw.shared) return notShared(h, raw, finalUrl);
      h.statusCode = raw.statusCode; h.headers = raw.headers; h.finalUrl = finalUrl;
      h.conn = raw.conn;
      const out = o.wrap(raw, true);
      h.remote = out; h.rawSub = raw;
      goLive(h);
      out.on('data', c => onData(h, c));
      out.on('error', err => logErr('[SHARE] sound conversion error:', err.message));
      out.on('close', () => upstreamEnded(h));
      out.on('end', () => upstreamEnded(h));
    }, err => {
      failed(h, err);
    }, 'hub-' + h.id);
  }
  // The connection failed: before the answer, or part way (fetchRemote also reports a timeout after answering). Every
  // reader hears it as it would from its own connection: the error, then its stream closes.
  function failed(h, err) {
    h.handle = null;
    const told = [...h.waiting.filter(s => !s.done), ...h.subs];
    h.waiting = []; h.subs.clear();
    close(h);
    for (const s of told) {
      s.done = true;
      s.onErr(err);
      if (s.stream && !s.stream.destroyed) s.stream.destroy();
    }
  }
  // Not MPEG-TS (an error, an HLS playlist): the first request gets the answer itself, the others their own connection.
  function notShared(h, remote, finalUrl) {
    const waiting = h.waiting.filter(s => !s.done); h.waiting = [];
    close(h);
    waiting.forEach((s, i) => {
      s.done = true;
      if (i === 0) { s.onRes(remote, finalUrl); return; }
      const ctl = o.fetchRemote(h.url, (r, f) => s.onRes(r, f), err => s.onErr(err));
      s.cancelOwn = () => ctl.cancel();
    });
    if (!waiting.length) remote.destroy();
  }
  function goLive(h) {
    h.live = true; h.lastData = Date.now();
    log('[SHARE] one provider connection for', h.mode === 'aac' ? 'a channel (sound converted)' : 'a channel', '· hub', h.id);
    const waiting = h.waiting; h.waiting = [];
    for (const s of waiting) if (!s.done) attach(h, s);
  }

  // ── Subscribers ──
  function attach(h, sub) {
    sub.done = true;
    const stream = new PassThrough({ highWaterMark: 256 * 1024 });
    stream.statusCode = h.statusCode; stream.headers = h.headers; stream.shared = true; stream.conn = h.conn;
    sub.stream = stream;
    h.subs.add(sub);
    stream.on('close', () => leave(h, sub));
    sub.onRes(stream, h.finalUrl);
    // A late joiner starts at a piece start (PAT + keyframe) about `backlog` seconds back, so its player starts at once.
    // Sent paced, like bytes off a network; live bytes arriving meanwhile queue behind it, in order.
    sub.queue = []; sub.queued = 0;
    for (const c of h.recent) for (let i = 0; i < c.b.length; i += PACE_BYTES) { const b = c.b.subarray(i, i + PACE_BYTES); sub.queue.push(b); sub.queued += b.length; }
    if (sub.queue.length) pace(sub); else sub.queue = null;
  }
  function pace(sub) {
    const s = sub.stream;
    if (!sub.queue || s.destroyed) { sub.queue = null; return; }
    const b = sub.queue.shift();
    sub.queued -= b.length;
    s.write(b);
    if (sub.queue.length) setTimeout(() => pace(sub), PACE_MS).unref();
    else { sub.queue = null; if (sub.endAfter) s.end(); }
  }
  function leave(h, sub) {
    if (sub.cancelOwn) { sub.cancelOwn(); sub.cancelOwn = null; }
    h.waiting = h.waiting.filter(s => s !== sub);
    if (sub.stream && h.subs.delete(sub) && !sub.stream.destroyed) sub.stream.destroy();
    sub.done = true;
    if (!h.subs.size && !h.waiting.length) close(h);
  }

  function onData(h, c) {
    h.lastData = Date.now();
    const out = h.ix.push(c);
    if (!out) return;
    // keep the bytes from the start of the newest piece, for the next one to join
    const at = h.ix.offset - out.length;
    h.recent.push({ at, b: out }); h.recentBytes += out.length;
    // from the start of the piece that puts about `backlog` seconds behind the newest bytes (whole pieces only)
    const segs = h.ix.segs;
    let start = h.ix.cur ? h.ix.cur.off : segs.length ? segs[segs.length - 1][0] : null;
    let secs = h.ix.cur && h.ix.lastPts != null ? Math.max(0, (h.ix.lastPts - h.ix.cur.pts) / 90000) : 0;
    for (let i = segs.length - 1; i >= 0 && secs < backlog; i--) { start = segs[i][0]; secs += segs[i][1]; }
    const keepFrom = start == null ? h.ix.offset - ALONE_RECENT : start;
    while (h.recent.length > 1 && (h.recent[0].at + h.recent[0].b.length <= keepFrom || h.recentBytes > MAX_RECENT)) h.recentBytes -= h.recent.shift().b.length;
    // the oldest chunk kept may start before the piece: cut it there (both are whole packets)
    const r0 = h.recent[0];
    if (r0 && keepFrom > r0.at && keepFrom < r0.at + r0.b.length) { h.recentBytes -= keepFrom - r0.at; r0.b = r0.b.subarray(keepFrom - r0.at); r0.at = keepFrom; }
    while (h.recent.length > 1 && h.recentBytes > MAX_RECENT) h.recentBytes -= h.recent.shift().b.length;
    if (h.ix.segs.length > 64) h.ix.segs.splice(0, h.ix.segs.length - 32);   // (pieces are ≥ ~6 s: 32 is far more than the backlog)
    for (const sub of h.subs) {
      const s = sub.stream;
      if (s.destroyed) continue;
      if (s.readableLength + s.writableLength + (sub.queued || 0) > SLOW_SUB) { logErr('[SHARE] a viewer fell too far behind: cut off, it reconnects'); s.destroy(); continue; }
      if (sub.queue) { sub.queue.push(out); sub.queued += out.length; } else s.write(out);
    }
  }
  // The provider (or ffmpeg) ended the stream: every subscriber sees the end and reconnects as it always has
  function upstreamEnded(h) {
    if (h.closing) return;
    const subs = [...h.subs];
    h.subs.clear();   // (ended below, not destroyed by close)
    close(h);
    for (const sub of subs) if (!sub.stream.destroyed) { if (sub.queue) sub.endAfter = true; else sub.stream.end(); }
  }
  function close(h) {
    if (h.closing) return;
    const was = h.live;
    h.closing = true; h.live = false;
    if (hubs.get(h.k) === h) hubs.delete(h.k);
    all.delete(h);
    if (h.handle) { try { h.handle.cancel(); } catch (e) { /* already gone */ } h.handle = null; }
    if (h.remote && !h.remote.destroyed) h.remote.destroy();
    if (h.rawSub && !h.rawSub.destroyed) h.rawSub.destroy();
    h.recent = []; h.recentBytes = 0;
    for (const sub of h.subs) if (!sub.stream.destroyed) sub.stream.destroy();
    h.subs.clear();
    if (was) log('[SHARE] hub', h.id, 'closed');
  }

  return {
    open,
    /** Is the provider already sending this link to a hub (so another reader needs no new stream)? */
    live: url => { const h = hubs.get('raw|' + url); return !!(h && flowing(h)); },
    /** The provider connection a play reads from (its tag), or null: plays with the same one count as one stream */
    connOf(tag) {
      if (!tag) return null;
      for (const h of all) if (h.live) for (const s of h.subs) if (s.tag === tag) return h.conn;
      return null;
    },
    /** How many plays read from each connection: { conn: count } (hub-internal readers left out) */
    readers() {
      const n = {};
      for (const h of all) if (h.live) for (const s of h.subs) if (s.tag && !s.tag.startsWith('hub-')) n[h.conn] = (n[h.conn] || 0) + 1;
      return n;
    },
    count: () => [...all].filter(h => h.live && h.mode === 'raw').length,
    endAll() { for (const h of [...all]) close(h); },
  };
}

module.exports = { createChannelHub, SLOW_SUB };
