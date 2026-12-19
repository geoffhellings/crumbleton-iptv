// Longer rewind on live TV: while a screen watches an MPEG-TS channel, the proxy keeps the last
// 30 minutes of it on disk, cut into ~6 s pieces at keyframes (recorder.js createIndexer), and serves
// them as a live HLS playlist the player can seek in.
//
// One session per channel sitting (the player's `ts` id, new when you pick a channel, the same across
// reconnects). The session owns the one connection to the provider: the screen's live stream is fed from
// it, and it keeps filling while the screen plays from the kept pieces instead. So rewinding never takes
// a second stream. A session ends when the player says so (channel change, stop, page closed), or after
// a minute with no live viewer and no requests for its pieces. Its folder is deleted then.

const fs = require('fs');
const path = require('path');
const { createIndexer } = require('./recorder');
const { looksLikeText } = require('./upstream');

const IDLE_MS = 60 * 1000;           // no live viewer and nobody asking for pieces: end
const SLOW_CLIENT = 16 * 1024 * 1024; // a live viewer this far behind (paused page) is dropped; it reconnects
const MAX_BYTES = 8 * 1024 ** 3;      // never keep more than this per session, whatever the window
const NO_VIDEO_BYTES = 32 * 1024 * 1024; // this much with no picture to cut at (radio, a bad link): stop keeping
const MAX_HELD = 64 * 1024 * 1024;     // bytes waiting in memory to become a piece, at most
const MAX_SESSIONS = 6;               // copies kept at once; more screens still play, without the longer rewind
const FREE_CHECK_MS = 30 * 1000;

function createTimeshift(o) {
  const WINDOW = o.window || 30 * 60;
  const root = o.dir;
  const log = o.log || (() => {}), logErr = o.logErr || (() => {});
  const sessions = new Map();
  const minFree = o.minFree != null ? o.minFree : 2 * 1024 ** 3;
  let freeAt = 0, freeOk = true;
  function diskOk() {
    if (Date.now() - freeAt < FREE_CHECK_MS) return freeOk;
    freeAt = Date.now();
    try { let st; try { st = fs.statfsSync(root); } catch (e) { st = fs.statfsSync(path.dirname(root)); } freeOk = st.bavail * st.bsize >= minFree; } catch (e) { freeOk = true; }
    return freeOk;
  }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {}   // nothing survives a restart

  function newSession(tsid, url, hooks) {
    const dir = path.join(root, tsid);
    let disk = true;
    const keeping = [...sessions.values()].filter(x => x.disk).length;
    if (keeping >= MAX_SESSIONS) { disk = false; log('[REWIND] already keeping', keeping, 'channels: this one plays without the longer rewind'); }
    else if (!diskOk()) { disk = false; logErr('[REWIND] not enough free disk space: playing without the longer rewind'); }
    if (disk) try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { disk = false; logErr('[REWIND] no folder for kept pieces:', e.message); }
    const s = { tsid, url, dir, disk, hooks: hooks || {}, subs: new Set(), pieces: [], nextN: 0, discSeq: 0,
      ix: createIndexer(0), chunks: [], held: 0, written: 0, remote: null, handle: null, connecting: false,
      everConnected: false, failures: 0, openedAt: 0, until: Date.now() + IDLE_MS, ended: false, retryTimer: null };
    sessions.set(tsid, s);
    return s;
  }

  // ── The live viewers ──
  function addSub(s, res) {
    s.subs.add(res);
    if (res.socket) res.socket.setTimeout(0);
    res.on('close', () => { s.subs.delete(res); s.until = Date.now() + IDLE_MS; });
    if (s.remote && s.started && !res.headersSent) { res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache' }); res.flushHeaders(); }
  }
  function failSubs(s, code, msg) {
    for (const r of s.subs) {
      if (!r.headersSent) { r.writeHead(code, { 'Content-Type': 'text/plain' }); r.end(msg); }
      else r.destroy();
    }
  }

  // ── The provider connection ──
  function open(s) {
    if (s.ended || s.remote || s.connecting) return;
    s.connecting = true;
    s.openedAt = Date.now();
    // shared (channelhub.js): the same channel on another screen or a recording reads the same provider connection
    const fetchIt = o.openStream ? (cb, eb) => o.openStream(s.url, !!s.hooks.aac, cb, eb, 'ts-' + s.tsid) : (cb, eb) => o.fetchRemote(s.url, cb, eb);
    s.handle = fetchIt((remote, finalUrl) => {
      s.connecting = false;
      if (s.ended) { remote.destroy(); return; }
      const ct = String(remote.headers['content-type'] || '');
      if (remote.statusCode >= 400) {
        remote.resume();
        logErr(`[REWIND] Provider returned HTTP ${remote.statusCode}`);
        failSubs(s, remote.statusCode, `Provider returned HTTP ${remote.statusCode}`);
        dropped(s, true);
        return;
      }
      let isList = ct.includes('mpegurl');
      try { isList = isList || /\.m3u8$/i.test(new URL(finalUrl).pathname); } catch (e) {}
      if (isList) {
        // Not one MPEG-TS stream after all: the viewers get the ordinary relay, nothing is kept
        remote.destroy();
        const subs = [...s.subs];
        end(s.tsid, 'HLS channel');
        for (const r of subs) if (!r.destroyed && s.hooks.fallback) s.hooks.fallback(r);
        return;
      }
      // Dolby Digital sound converted for a screen that can't play it (soundfix.js); otherwise the stream itself
      if (o.wrapStream && !remote.shared) remote = o.wrapStream(remote, !!s.hooks.aac);   // a shared stream comes converted
      s.remote = remote;
      if (s.everConnected) s.ix.reconnect();   // the next piece is marked as a jump
      s.everConnected = true;
      // A text answer (account info, a channel list) isn't a stream, and may echo the provider login: nothing is kept,
      // and the viewers get the ordinary relay, which gives stand-ins (security review 2026-12-18, F1)
      let gotFirst = false;
      remote.once('data', first => {
        gotFirst = true;
        if (s.remote !== remote) return;
        if (looksLikeText(first)) {
          remote.destroy();
          const subs = [...s.subs];
          end(s.tsid, 'not a stream');
          for (const r of subs) {
            if (r.destroyed) continue;
            if (r.headersSent || !s.hooks.fallback) r.destroy(); else s.hooks.fallback(r);
          }
          return;
        }
        for (const r of s.subs) if (!r.headersSent) { r.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache' }); r.flushHeaders(); }
        s.started = true;
        onData(s, first);
        remote.on('data', c => onData(s, c));
      });
      remote.on('error', err => logErr('[REWIND REMOTE ERROR]', err.message));
      remote.on('close', () => {
        if (s.remote !== remote) return;
        if (!gotFirst) failSubs(s, 502, 'The provider sent no stream');   // nothing came: never an empty 200
        dropped(s, false);
      });
    }, err => {
      s.connecting = false;
      logErr('[REWIND ERROR]', err.message);
      failSubs(s, 502, err.message);
      dropped(s, true);
    });
  }
  // The connection ended. Live viewers reconnect themselves (same session); with none, keep filling
  // for a screen that is playing the kept pieces, trying a few times.
  function dropped(s, failedToOpen) {
    s.remote = null; s.handle = null;
    if (s.ended) return;
    for (const r of s.subs) if (r.headersSent) r.end();
    s.failures = failedToOpen || Date.now() - s.openedAt < 10000 ? s.failures + 1 : 0;
    clearTimeout(s.retryTimer);
    if (s.failures >= 5) return;
    s.retryTimer = setTimeout(() => { if (!s.ended && !s.subs.size && Date.now() < s.until) open(s); }, 3000);
  }

  function onData(s, c) {
    for (const r of s.subs) {
      if (!r.headersSent || r.destroyed) continue;
      if (r.writableLength > SLOW_CLIENT) { r.destroy(); continue; }
      r.write(c);
    }
    if (!s.disk) return;
    const out = s.ix.push(c);
    if (out) { s.chunks.push({ at: s.ix.offset - out.length, b: out }); s.held += out.length; flush(s); }
    // Nothing to cut at (no video), or a piece that never ends: don't hold the stream in memory
    if (s.held > (s.ix.segs.length || s.written ? MAX_HELD : NO_VIDEO_BYTES)) stopKeeping(s, 'no picture to cut at');
  }
  function stopKeeping(s, why) {
    if (!s.disk) return;
    s.disk = false; s.chunks = []; s.held = 0;
    logErr('[REWIND] stopped keeping this channel (' + why + '); it still plays');
  }

  // ── Pieces on disk ──
  function take(s, start, end) {
    const parts = [];
    for (const ch of s.chunks) {
      const a = Math.max(start, ch.at), b = Math.min(end, ch.at + ch.b.length);
      if (b > a) parts.push(ch.b.subarray(a - ch.at, b - ch.at));
    }
    s.chunks = s.chunks.filter(ch => { const keep = ch.at + ch.b.length > end; if (!keep) s.held -= ch.b.length; return keep; });
    return Buffer.concat(parts);
  }
  function flush(s) {
    const segs = s.ix.segs;
    while (s.written < segs.length) {
      const i = s.written;
      const end = i + 1 < segs.length ? segs[i + 1][0] : s.ix.cur ? s.ix.cur.off : null;
      if (end == null) break;
      const bytes = take(s, segs[i][0], end);
      s.written++;
      if (bytes.length) savePiece(s, bytes, segs[i][1], !!segs[i][2]);
    }
    // the indexer keeps its list of pieces; this session needs only the ones not yet written
    if (s.written > 64) { segs.splice(0, s.written - 1); s.written = 1; }
  }
  function savePiece(s, bytes, dur, disc) {
    if (!diskOk()) { stopKeeping(s, 'the disk is nearly full'); return; }
    const p = { n: s.nextN++, dur, disc, size: bytes.length, ready: false };
    s.pieces.push(p);
    fs.writeFile(path.join(s.dir, p.n + '.ts'), bytes, err => {
      if (s.ended) return;
      if (err) { logErr('[REWIND] could not keep a piece:', err.message); s.pieces = s.pieces.filter(x => x !== p); return; }
      p.ready = true;
    });
    trim(s);
  }
  function trim(s) {
    let secs = s.pieces.reduce((a, p) => a + p.dur, 0), bytes = s.pieces.reduce((a, p) => a + p.size, 0);
    while (s.pieces.length > 1 && (secs - s.pieces[0].dur >= WINDOW || bytes > MAX_BYTES)) {
      const p = s.pieces.shift();
      secs -= p.dur; bytes -= p.size;
      if (p.disc) s.discSeq++;
      fs.unlink(path.join(s.dir, p.n + '.ts'), () => {});
    }
  }
  // The pieces ready to play, oldest first, without gaps
  function readyPieces(s) {
    const out = [];
    for (const p of s.pieces) { if (!p.ready) break; out.push(p); }
    return out;
  }

  function end(tsid, why) {
    const s = sessions.get(tsid);
    if (!s || s.ended) return;
    s.ended = true;
    sessions.delete(tsid);
    clearTimeout(s.retryTimer);
    if (s.handle) try { s.handle.cancel(); } catch (e) {}
    if (s.remote) s.remote.destroy();
    for (const r of s.subs) r.destroy();
    fs.rm(s.dir, { recursive: true, force: true }, () => {});
    log('[REWIND] ended', why ? `(${why})` : '');
    if (s.hooks.onEnd) s.hooks.onEnd();
  }
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const s of [...sessions.values()]) if (!s.subs.size && now > s.until) end(s.tsid, 'idle');
  }, 10 * 1000);
  reaper.unref();

  return {
    // A screen's live stream for this sitting: join the session if it already has this channel
    has: (tsid, url) => { const s = sessions.get(tsid); return !!(s && s.url === url); },
    join(tsid, url, res) {
      const s = sessions.get(tsid);
      if (!s || s.url !== url) return false;
      s.until = Date.now() + IDLE_MS;
      addSub(s, res);
      if (!s.remote && !s.connecting) { s.failures = 0; open(s); }
      return true;
    },
    start(tsid, url, res, hooks) {
      if (sessions.has(tsid)) end(tsid, 'another channel');
      const s = newSession(tsid, url, hooks);
      addSub(s, res);
      log('[REWIND] keeping the last', Math.round(WINDOW / 60), 'minutes of', hooks && hooks.ch ? hooks.ch : 'a channel');
      open(s);
    },
    touch(tsid) { const s = sessions.get(tsid); if (s) { s.until = Date.now() + IDLE_MS; if (!s.remote && !s.connecting && s.failures < 5) open(s); } return !!s; },
    info(tsid) {
      const s = sessions.get(tsid);
      if (!s) return null;
      const list = readyPieces(s);
      return { secs: Math.round(list.reduce((a, p) => a + p.dur, 0)), live: !!s.remote, window: WINDOW };
    },
    // last: only the newest pieces (a sliding live window, for a TV that should start at live: cast links)
    playlist(tsid, segUrl, last) {
      const s = sessions.get(tsid);
      if (!s) return null;
      const all = readyPieces(s);
      const from = last ? Math.max(0, all.length - last) : 0;
      const list = all.slice(from);
      // the discontinuities left out of the window count in the sequence, as trimmed ones do
      const disc = s.discSeq + all.slice(1, from + 1).filter(p => p.disc).length;
      const target = Math.max(1, Math.ceil(list.reduce((m, p) => Math.max(m, p.dur), 0)));
      const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${target}`,
        `#EXT-X-MEDIA-SEQUENCE:${list.length ? list[0].n : s.nextN}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${disc}`];
      list.forEach((p, i) => {
        if (p.disc && i > 0) lines.push('#EXT-X-DISCONTINUITY');
        lines.push(`#EXTINF:${p.dur.toFixed(3)},`, segUrl(p.n));
      });
      return lines.join('\n') + '\n';
    },
    keeping: tsid => { const s = sessions.get(tsid); return !!(s && s.disk); },
    pieceFile(tsid, n) {
      const s = sessions.get(tsid);
      const p = s && s.pieces.find(x => x.n === n && x.ready);
      return p ? { file: path.join(s.dir, n + '.ts'), size: p.size } : null;
    },
    end,
    endAll() { for (const t of [...sessions.keys()]) end(t, 'shutting down'); clearInterval(reaper); },
    count: () => sessions.size,
  };
}

module.exports = { createTimeshift };
