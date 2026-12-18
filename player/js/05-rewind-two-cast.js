// ═════════ PAUSE AND SKIP ═════════
// Works inside what the browser holds: up to TS_KEEP seconds behind the picture, and while paused the
// stream keeps loading ahead until the browser's buffer is full (a few minutes in HD). The player keeps
// itself near live only while you are watching live (state.offLive false); pause or skip and it stays
// where you put it until Go live. If the provider drops the connection during a pause, playing carries
// on with what was loaded, then goes back to live.
const TS_KEEP = 180;
function tsVideo() { return document.getElementById('video-el'); }
function tsRange(v) { const b = v.buffered; return b.length ? { start: b.start(0), end: b.end(b.length - 1) } : null; }
function tsReady() { return !!state.rec || !!(state.current && (state.mpegts || state.hls) && state.stats && state.stats.firstFrameAt); }
function resetTs() { state.userPaused = false; state.offLive = false; state.tsDropped = false; state.tsBase = 0; state.tsEdgeEst = null; updateTsUi(); }
// Where live is, in the video's time. The provider sends the stream in bursts (~7 s on the locals), so the end of
// what's loaded jumps; counting from it made "behind" saw up and down while playing (0:27 … 0:22, 0:29). Live moves
// on at real time: carry the estimate forward by the clock, take a newer buffer end when one arrives, and never run
// more than 12 s past what has loaded (a stalled or dropped feed).
function tsEdge(v) {
  const r = tsRange(v); if (!r) return null;
  const now = performance.now(), e = state.tsEdgeEst;
  let est = e ? e.val + (now - e.at) / 1000 : r.end;
  if (est < r.end) est = r.end;
  if (est > r.end + 12) est = r.end + 12;
  state.tsEdgeEst = { val: est, at: now };
  return est;
}
function leaveLive() {
  if (state.offLive) return;
  const v = tsVideo(), edge = tsEdge(v);
  state.offLive = true;
  state.tsBase = edge != null ? Math.max(0, edge - v.currentTime) : 0;   // the normal cushion, not counted as "behind"
}
// Seconds behind where live playback would be
function behindLive() {
  if (!state.offLive) return 0;
  const v = tsVideo();
  if (state.tsServer) { const k = v.seekable; return k.length ? Math.max(0, k.end(k.length - 1) - v.currentTime) : 0; }
  if (state.hls && typeof state.hls.latency === 'number') return Math.max(0, state.hls.latency - (state.hls.targetLatency || 0));
  const edge = tsEdge(v);
  return edge != null ? Math.max(0, edge - v.currentTime - state.tsBase) : 0;
}
function togglePause() {
  if (!tsReady()) return;
  const v = tsVideo();
  if (v.paused) {
    // The stream ended during a long pause: carry on from the server's copy where you paused
    if (state.tsDropped && !state.tsServer && state.tsSecs > 10) {
      const r = tsRange(v);
      serverRewind((r ? r.end - v.currentTime : 0) + (Date.now() - (state.tsDropAt || Date.now())) / 1000);
      return;
    }
    state.userPaused = false;
    setStreamStatus('live', state.rec ? 'Playing recording' : 'Streaming');
    safePlay(v, () => v.play());
  } else {
    if (!state.rec) leaveLive();
    state.userPaused = true;
    v.pause();
    setStreamStatus('paused', 'Paused');
  }
  updateTsUi(); showUi();
}
function skipBy(sec) {
  if (!tsReady()) return;
  const v = tsVideo(), r = tsRange(v);
  if (state.rec) {
    const len = recSpan(v);
    v.currentTime = Math.max(0, Math.min(len - 0.3, v.currentTime + sec));
    updateRecSeek(); showUi();
    return;
  }
  if (state.tsServer) {
    const k = v.seekable;
    if (!k.length) return;
    if (sec > 0 && behindLive() <= sec + 1) { goLive(); return; }
    if (sec < 0 && v.currentTime - k.start(0) < 1) toast('That’s as far back as the server has kept (30 minutes)', 2500);
    v.currentTime = Math.min(k.end(k.length - 1) - 1, Math.max(k.start(0) + 0.5, v.currentTime + sec));
    updateTsUi(); showUi();
    return;
  }
  if (!r) return;
  if (sec > 0 && behindLive() <= sec + 1) { goLive(); return; }
  // Further back than this screen holds: play the server's copy
  if (sec < 0 && v.currentTime + sec < r.start + 0.3 && state.tsSecs > 10) { leaveLive(); serverRewind(behindLive() - sec); return; }
  leaveLive();
  const to = Math.min(r.end - 0.5, Math.max(r.start + 0.3, v.currentTime + sec));
  if (sec < 0 && v.currentTime - r.start < 1) toast('That’s as far back as this screen has kept', 2000);
  v.currentTime = to;
  updateTsUi(); showUi();
}
function goLive() {
  if (!state.current || !state.offLive) return;
  if (state.tsServer) {   // back to the live stream (the same sitting: the server joins it to the same connection)
    state.userPaused = false; state.offLive = false; state.tsServer = false;
    playChannel(state.current.idx, { keepTs: true });
    return;
  }
  const v = tsVideo();
  const wasDropped = state.tsDropped;
  state.userPaused = false; state.offLive = false; state.tsDropped = false;
  if (wasDropped) { updateTsUi(); retryNow(state.current, 'Going back to live'); return; }
  if (state.hls && typeof state.hls.liveSyncPosition === 'number') v.currentTime = state.hls.liveSyncPosition;
  else { const r = tsRange(v); if (r) v.currentTime = Math.max(v.currentTime, r.end - getBufferProfile().minRemain); }
  if (v.paused) safePlay(v, () => v.play());
  setStreamStatus('live', 'Streaming');
  updateTsUi(); showUi();
}
// The provider dropped the stream while paused: keep the picture and what's loaded; no reconnect yet
function holdWhilePaused() {
  state.tsDropped = true;
  state.tsDropAt = Date.now();
  setStreamStatus('paused', 'Paused · the provider ended the stream; play continues, then goes live');
  updateTsUi();
}
// ── LONGER REWIND: the server's copy of the last 30 minutes (timeshift.js) ──
// While a screen watches an MPEG-TS channel, the proxy keeps the last 30 minutes of it (state.tsid names the
// sitting). Going back further than the browser holds plays that copy through hls.js (state.tsServer);
// Go live returns to the live stream on the same provider connection. The bar under the controls shows
// how much is kept.
// Told a moment later, so the player library has let go of the stream before the server cuts it
// (mpegts.js's worker throws if its connection is reset while it is being destroyed)
function endTs(now = false) {
  if (!state.tsid) return;
  const u = `${PROXY}/timeshift/end?ts=${state.tsid}`;
  state.tsid = null;
  forgetCastLink();   // the link dies with the copy (while casting, the next channel's link replaces it)
  const send = () => { tsEndsWaiting.delete(send); try { if (!navigator.sendBeacon(u)) fetch(u, { method: 'POST', keepalive: true }).catch(() => {}); } catch {} };
  if (now) send(); else { tsEndsWaiting.add(send); setTimeout(send, 1500); }
}
// A page closed or reloaded within that moment still tells the server (it would hold the stream ~2 minutes otherwise)
var tsEndsWaiting = new Set();
window.addEventListener('pagehide', () => { endTs(true); for (const send of [...tsEndsWaiting]) send(); });
function serverRewind(B) {
  const ch = state.current, v = tsVideo();
  if (!ch || !state.tsid || !window.Hls || !Hls.isSupported() || state.tsSecs < 10) { toast('That’s as far back as this screen has kept', 2000); return false; }
  B = Math.max(1, Math.min(B, state.tsSecs - 1));
  const token = state.playToken = (state.playToken || 0) + 1;
  teardownPlayers();   // only the live stream: the server keeps the channel coming in, and the stream slot
  state.tsServer = true; state.offLive = true; state.tsBase = 0; state.tsDropped = false; state.userPaused = false;
  showSpinner(true);
  setStreamStatus('warn', 'Going back');
  document.getElementById('playing-meta').textContent = 'Going back ' + fmtBehind(B).slice(1) + '…';
  const hls = new Hls({ startPosition: Math.max(0, state.tsSecs - B), backBufferLength: TS_KEEP, maxBufferLength: 30 });
  state.hls = hls;
  hls.loadSource(`${PROXY}/timeshift/play.m3u8?ts=${state.tsid}`);
  hls.attachMedia(v);
  hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay(v, () => v.play()));
  v.addEventListener('playing', function once() {
    v.removeEventListener('playing', once);
    if (token !== state.playToken || state.hls !== hls) return;
    const k = v.seekable;
    if (k.length && Math.abs((k.end(k.length - 1) - v.currentTime) - B) > 12) v.currentTime = Math.max(k.start(0) + 0.5, k.end(k.length - 1) - B);
    showSpinner(false);
    setStreamStatus('live', 'Rewound');
    if (state.stats && !state.stats.firstFrameAt) state.stats.firstFrameAt = Date.now();
    document.getElementById('playing-meta').textContent = metaLine(ch);
    updateTsUi(); updateTsSeek();
  });
  hls.on(Hls.Events.ERROR, (_, d) => {
    if (!d.fatal || state.hls !== hls) return;
    toast('The server’s copy couldn’t play. Back to live.', 4000);
    goLive();
  });
  updateTsUi(); showUi();
  return true;
}
// The bar: 0 = the oldest kept, 1000 = live
function seekBehind(B) {
  const v = tsVideo();
  if (B < 6) { goLive(); return; }
  if (state.tsServer) {
    const k = v.seekable;
    if (k.length) v.currentTime = Math.max(k.start(0) + 0.5, k.end(k.length - 1) - B);
    updateTsUi(); updateTsSeek();
    return;
  }
  const r = tsRange(v);
  leaveLive();
  const edge = tsEdge(v);
  if (r && edge - state.tsBase - B >= r.start + 0.3) { v.currentTime = Math.min(r.end - 0.3, edge - state.tsBase - B); if (v.paused && !state.userPaused) safePlay(v, () => v.play()); updateTsUi(); return; }
  serverRewind(B);
}
function tsSeek(val) { if (state.tsSecs) seekBehind(state.tsSecs * (1 - Number(val) / 1000)); }
function updateTsSeek() {
  const pm = document.getElementById('player-main');
  const on = !!(state.current && state.tsid && state.tsSecs >= 30 && !state.rec);
  pm.classList.toggle('has-rewind', on);
  updateStartOver();
  if (!on) return;
  const range = document.getElementById('ts-range');
  if (document.activeElement !== range) range.value = String(Math.round(1000 * Math.max(0, 1 - behindLive() / state.tsSecs)));
  const behind = behindLive();
  // live: how far back you can go; delayed: how far behind, and how much is kept (UI-ROADMAP stage 6)
  document.getElementById('ts-len').textContent = behind > 5 ? `${fmtBehind(behind).slice(1)} behind · ${fmtBehind(state.tsSecs).slice(1)} kept` : 'Rewind ' + fmtBehind(state.tsSecs).slice(1);
}
// ── START OVER (ROADMAP stage 8): the current show from its start, when the server's copy reaches back that far ──
// The show's start comes from the guide (the full guide, else the short one already fetched for the info panel).
// Shown only when the copy holds it; plays the copy from there (seekBehind → serverRewind). Go live is unchanged.
const START_OVER_LEAD = 10;     // seconds before the listed start (shows rarely begin on the second)
const START_OVER_MIN = 60;      // a show that began under a minute ago: nothing worth starting over
function showOnNow(ch) {
  const p = guideNow(ch);
  if (p) return p;
  const hit = ch && ch.sid && guideCache.get(ch.sid), t = Date.now();
  const q = hit && hit.list && hit.list.find(x => x.start <= t && x.end > t);
  return q ? { start: q.start, end: q.end, title: q.title } : null;
}
// How far back the start is (seconds behind live, with the lead), or null when the copy doesn't reach it
function startOverBack() {
  const ch = state.current;
  if (!ch || !state.tsid || state.rec || !(state.tsSecs >= 30)) return null;
  const p = showOnNow(ch);
  if (!p) return null;
  const back = (Date.now() - p.start) / 1000;
  if (back < START_OVER_MIN || back + START_OVER_LEAD > state.tsSecs - 1) return null;
  return { secs: back + START_OVER_LEAD, title: p.title };
}
function startOver() {
  const s = startOverBack();
  if (!s) { toast('This show started before the server began keeping the channel', 3000); return; }
  toast(`From the start: ${s.title}`, 2500);
  seekBehind(s.secs);
}
function updateStartOver() {
  const b = document.getElementById('ctrl-startover');
  if (!b) return;
  const s = startOverBack();
  b.hidden = !s;
  if (s) b.title = `Start over: ${s.title}, from its start (Home)`;
}
setInterval(() => {
  if (!state.current || !state.tsid || state.rec) return;
  const t = state.tsid;
  fetch(`${PROXY}/timeshift/info?ts=${t}`, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    if (!d || state.tsid !== t) return;
    state.tsSecs = d.gone ? 0 : d.secs;
    updateTsSeek();
    if (!d.gone && d.secs > 0 && cast.tsid !== t) prepareCast(t);
  }).catch(() => {});
}, 5000);
function fmtBehind(s) { s = Math.round(s); return `−${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function updateTsUi() {
  const pm = document.getElementById('player-main');
  if (!pm) return;
  const v = tsVideo(), off = !!state.offLive;
  pm.classList.toggle('off-live', off);
  const pill = document.getElementById('live-pill');
  if (pill) {
    const t = off ? fmtBehind(behindLive()) : 'LIVE';
    if (pill.textContent !== t) pill.textContent = t;
    pill.title = off ? 'Behind live · click to go live (End)' : 'Live';
    if (off) { pill.setAttribute('role', 'button'); pill.tabIndex = 0; pill.setAttribute('aria-label', `${t.slice(1)} behind live. Go live`); }
    else { pill.removeAttribute('role'); pill.removeAttribute('tabindex'); pill.removeAttribute('aria-label'); }
  }
  const paused = !!((state.current || state.rec) && v.paused && state.userPaused);
  const b = document.getElementById('ctrl-pause');
  if (b && b.dataset.state !== String(paused)) {
    b.dataset.state = String(paused);
    b.innerHTML = ic(paused ? 'play' : 'pause');
    b.title = paused ? 'Play (Space)' : 'Pause (Space)';
    b.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }
}
setInterval(() => {
  if (state.offLive) updateTsUi();
  if (state.tsSecs) updateTsSeek();
  // Keep live playback near live (replaces mpegts.js latency chasing, which can't be paused)
  const v = tsVideo();
  if (!state.mpegts || state.offLive || v.paused || !tsReady()) return;
  const r = tsRange(v), buf = getBufferProfile();
  if (r && r.end - v.currentTime > buf.maxLatency) v.currentTime = r.end - buf.minRemain;
}, 1000);

function stopStream() {
  sittingEnd('left');
  if (cast.on) stopCast();
  closeSecond(true);
  state.playToken = (state.playToken || 0) + 1;
  teardownPlayers();
  endTs(); state.tsServer = false; state.tsSecs = 0; updateTsSeek();
  setTimeout(updateCaptions, 0);   // the old stream's tracks are gone
  const v = document.getElementById('video-el');
  v.pause(); v.removeAttribute('src'); v.load();
  if (state.current) state.prev = state.current;
  state.current = null;
  setIdle(true);
  document.getElementById('playing-name').textContent = '—';
  updateCopyBtn(null);
  document.getElementById('player-main').classList.remove('playing', 'is-live');
  resetTs();
  document.getElementById('playing-meta').textContent = '';
  document.getElementById('prev-name').textContent = 'Nothing playing';
  document.getElementById('prev-logo').outerHTML = '<div id="prev-logo" style="display:none"></div>';
  document.getElementById('prev-cat').textContent = 'Pick a channel';
  setStreamStatus('idle', 'Idle');
  showSpinner(false);
  updateFavButtons();
  markActiveRow();
  updateNextStrip();
  renderGuide(null);
  saveLast();
  showUi();
  if (homeOpen()) { applyHomeView(); renderHome(); }
}

function showSpinner(show) { document.getElementById('player-spinner').style.display = show ? 'flex' : 'none'; }
function setStreamStatus(s, text) {
  document.getElementById('player-main').classList.toggle('is-live', s === 'live' || s === 'paused');
  const dot = document.getElementById('status-dot-sm');
  dot.className = 'status-dot-sm' + (s === 'error' ? ' err' : (s === 'warn' || s === 'idle' || s === 'paused') ? ' warn' : '');
  document.getElementById('status-text-sm').textContent =
    text || { live: 'Streaming', idle: 'Idle', error: 'Error', warn: 'Buffering' }[s] || s;
}

// ═════════ TWO CHANNELS AT ONCE ═════════
// A second channel in a small picture over the first (drag it to any corner), or side by side. It uses the
// account's other stream, so it only opens when one is free (the proxy says 429 otherwise). Sound plays from
// one picture at a time. The second is plain live TV: no rewind, no recording, one reconnect.
const TWO_CORNER = 'crumbelton_two_corner', TWO_SPLIT = 'crumbelton_two_split';
function rowPlay(idx, e) {
  if ((e && e.shiftKey) || state.pickSecond) { cancelPickSecond(); openSecond(idx); return; }
  playChannel(idx);
}
function twoButton() {
  if (state.two) { closeSecond(); return; }
  if (state.pickSecond) { cancelPickSecond(); return; }
  if (!state.current) { toast('Play a channel first, then pick a second one', 3000); return; }
  state.pickSecond = true;
  document.body.classList.add('picking-second');
  document.getElementById('ctrl-two').setAttribute('aria-pressed', 'true');
  // a search that only lists the channel already playing leaves nothing to pick: clear it, and offer the box
  const si = document.getElementById('search-input');
  if (si.value.trim() && !state.filtered.some(c => c !== state.current)) { si.value = ''; applyFilter(); si.focus(); }
  toast('Pick the second channel from the list, or search for it (Esc to cancel)', 5000);
}
function cancelPickSecond() {
  state.pickSecond = false;
  document.body.classList.remove('picking-second');
  document.getElementById('ctrl-two').setAttribute('aria-pressed', state.two ? 'true' : 'false');
}
function openSecond(idx) {
  const ch = state.channels[idx];
  if (!ch) return;
  if (!state.current) { playChannel(idx); return; }
  if (ch === state.current) { toast('That channel is already playing', 2500); return; }
  closeSecond(true);
  const token = state.twoToken = (state.twoToken || 0) + 1;
  state.two = { ch, sid: newPlaySid(), token, retried: false };
  const box = document.getElementById('pip2');
  box.hidden = false;
  box.dataset.corner = lsGet(TWO_CORNER, 'br');
  document.getElementById('pip2-name').textContent = ch.name;
  document.getElementById('player-main').classList.add('two-on');
  document.getElementById('player-main').classList.toggle('two-split', !!lsGet(TWO_SPLIT, false));
  document.getElementById('ctrl-two').setAttribute('aria-pressed', 'true');
  updateSplitBtn();
  startSecond();
  applySound();
}
function startSecond() {
  const t = state.two;
  if (!t) return;
  const v = document.getElementById('video2'), ch = t.ch, token = t.token;
  stopSecondPlayer();
  setTwoMsg('Starting…');
  const url = `${PROXY}/stream?url=${encodeURIComponent(ch.url)}&max=${state.maxStreams ?? ''}&sid=${t.sid}${AAC_PARAM}&ch=${encodeURIComponent(ch.name || '')}`;
  const fail = (code, why) => {
    if (!state.two || state.two.token !== token) return;
    if (code === 429) { closeSecond(true); toast('Both of your streams are in use, so the second channel can’t open. Stop one, then try again.', 6000); refreshStreams(); return; }
    if (code === 403) { closeSecond(true); toast(`${ch.name} isn’t on this profile`, 4000); return; }
    // a retry or two; a stream that keeps failing soon after it starts closes (it used to reconnect every few seconds forever)
    const steady = t.playingAt && Date.now() - t.playingAt > 60000;
    t.fails = steady ? 1 : (t.fails || 0) + 1;
    if (t.fails <= 2) { setTwoMsg('Reconnecting…'); setTimeout(() => { if (state.two && state.two.token === token) startSecond(); }, 3000); return; }
    closeSecond(true);
    toast(`${ch.name}: ${why}. The second picture closed.`, 5000);
  };
  const playing = () => { if (state.two && state.two.token === token) { setTwoMsg(''); t.playingAt = Date.now(); } };
  v.addEventListener('playing', playing, { once: true });
  if (/\.m3u8(\?|$)/i.test(ch.url) && window.Hls && Hls.isSupported()) {
    const hls = new Hls({ liveSyncDurationCount: 3 });
    t.hls = hls;
    hls.loadSource(url); hls.attachMedia(v);
    hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay(v, () => v.play()));
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal && t.hls === hls) fail(d.response && d.response.code, d.details || 'stream error'); });
  } else if (window.mpegts && mpegts.getFeatureList().mseLivePlayback) {
    const p = mpegts.createPlayer({ type: 'mpegts', isLive: true, url }, { enableWorker: true, enableStashBuffer: true, stashInitialSize: 384 * 1024,
      liveBufferLatencyChasing: true, liveBufferLatencyMaxLatency: 20, liveBufferLatencyMinRemain: 4, autoCleanupSourceBuffer: true });
    t.mpegts = p;
    p.on(mpegts.Events.MEDIA_INFO, mi => {
      const sc = t.mpegts === p && silentCodec(mi);
      if (t.mpegts === p) noteSilent(ch, sc, mi);
      if (!sc || t.toldSilent) return;
      t.toldSilent = true;
      toast(`No sound on ${shortName(nameWithoutTags(ch.name))}: it sends ${soundName(sc)} sound, which web browsers can't play. The picture still works.`, 8000);
    });
    p.attachMediaElement(v); p.load();
    safePlay(v, () => p.play());
    p.on(mpegts.Events.ERROR, (type, detail, info) => { if (t.mpegts === p) fail(info && info.code, info && info.code ? `Provider returned HTTP ${info.code}` : (detail || type)); });
  } else { closeSecond(true); toast('This browser can’t play a second channel', 4000); }
}
function stopSecondPlayer() {
  const t = state.two;
  if (!t) return;
  if (t.hls) { try { t.hls.destroy(); } catch {} t.hls = null; }
  if (t.mpegts) { const p = t.mpegts; t.mpegts = null; try { p.pause(); p.unload(); p.detachMediaElement(); p.destroy(); } catch {} }
}
function closeSecond(quiet) {
  const t = state.two;
  if (!t) return;
  stopSecondPlayer();
  state.two = null;
  const u = `${PROXY}/streams/release?sid=${t.sid}`;
  try { if (!navigator.sendBeacon(u)) fetch(u, { method: 'POST', keepalive: true }).catch(() => {}); } catch {}
  const v = document.getElementById('video2');
  v.pause(); v.removeAttribute('src'); v.load();
  document.getElementById('pip2').hidden = true;
  document.getElementById('player-main').classList.remove('two-on', 'two-split');
  document.getElementById('ctrl-two').setAttribute('aria-pressed', 'false');
  state.sound2 = false;
  applySound();
  setTimeout(refreshStreams, 800);   // the count drops as soon as the proxy has let the slot go
  if (!quiet) toast('Second channel closed', 1500);
}
window.addEventListener('pagehide', () => closeSecond(true));
// Shift+click on a channel would also select text in the list
document.addEventListener('mousedown', e => { if (e.shiftKey && e.target.closest && e.target.closest('.channel-item')) e.preventDefault(); });
// The main channel becomes the second and the other way round (both reconnect)
function swapSecond() {
  const t = state.two, a = state.current;
  if (!t || !a) return;
  const b = t.ch, sound2 = state.sound2;
  closeSecond(true);
  playChannel(b.idx);
  setTimeout(() => { if (state.current === b) { openSecond(a.idx); state.sound2 = !sound2; applySound(); } }, 600);
}
function toggleSplit() {
  const on = !document.getElementById('player-main').classList.contains('two-split');
  lsSet(TWO_SPLIT, on);
  document.getElementById('player-main').classList.toggle('two-split', on);
  updateSplitBtn();
}
function updateSplitBtn() {
  const on = document.getElementById('player-main').classList.contains('two-split');
  const b = document.getElementById('pip2-split');
  b.title = on ? 'Small picture in a corner' : 'Side by side';
  b.innerHTML = ic(on ? 'pip' : 'two');
}
function soundToggle() { if (!state.two) return; state.sound2 = !state.sound2; applySound(); toast(state.sound2 ? `Sound: ${state.two.ch.name}` : `Sound: ${state.current ? state.current.name : 'main picture'}`, 1500); }
// Sound from one picture: the main one, or the second when state.sound2
function applySound() {
  const vol = lsGet(K.volume, 80) / 100, two = !!state.two;
  const v1 = document.getElementById('video-el'), v2 = document.getElementById('video2');
  v1.muted = !!state.muted || (two && !!state.sound2) || !!(cast && cast.on);   // casting: the TV has the sound
  v2.muted = !two || !!state.muted || !state.sound2;
  v1.volume = vol; v2.volume = vol;
  const b = document.getElementById('pip2-sound');
  if (b) b.setAttribute('aria-pressed', String(two && !!state.sound2));
  document.getElementById('pip2').classList.toggle('sound', two && !!state.sound2);
}
// ═════════ CASTING (AirPlay, Chromecast) ═════════
// A TV fetches the stream itself and can't sign in, so for the channel playing (its rewind copy, state.tsid) the proxy
// gives a cast link (POST /cast/link → /c/play.m3u8?t=…, cast.js), about 20–30 s behind live. It sits on a hidden
// <video id="cast-video"> that the browser hands to the TV: Safari's AirPlay picker, Chrome's Remote Playback (no
// Google script, the CSP stays as it is). A new channel gets a new link on the same element, so the TV follows.
// The buttons show only when the browser finds a TV and a link is ready; m3u8 channels and recordings get none.
var cast = { tsid: null, path: '', on: false, kind: '', airplay: false, chrome: false };   // var: applySound may run before this line
function castEl() { return document.getElementById('cast-video'); }
async function prepareCast(tsid) {
  cast.tsid = tsid;
  try {
    const r = await fetch(`${PROXY}/cast/link?ts=${tsid}`, { method: 'POST' });
    const d = r.ok ? await r.json() : null;
    if (!d || !d.path || cast.tsid !== tsid) return;
    const prevPath = cast.path;
    cast.path = d.path;
    const v = castEl();
    if (prevPath !== d.path) { v.src = location.origin + d.path; if (cast.on) v.play().catch(() => {}); }
    castButtons();
  } catch (e) { if (cast.tsid === tsid) cast.tsid = null; }   // the next info poll tries again
}
function forgetCastLink() {
  if (cast.on) return;
  cast.tsid = null; cast.path = '';
  const v = castEl();
  if (v.getAttribute('src')) { v.removeAttribute('src'); try { v.load(); } catch {} }
  castButtons();
}
function castButtons() {
  const ready = !!(cast.path && state.current && state.tsid && cast.tsid === state.tsid && !state.rec);
  const a = document.getElementById('ctrl-airplay'), c = document.getElementById('ctrl-cast');
  a.hidden = !(cast.airplay && (ready || cast.kind === 'airplay'));
  c.hidden = !(cast.chrome && (ready || cast.kind === 'chrome'));
  a.classList.toggle('on', cast.on && cast.kind === 'airplay');
  c.classList.toggle('on', cast.on && cast.kind === 'chrome');
  const note = document.getElementById('cast-note');
  note.hidden = !cast.on;
  document.getElementById('cast-where').textContent = cast.kind === 'airplay' ? 'Playing on your Apple TV (AirPlay)' : 'Playing on your TV';
}
function castAirPlay() {
  const v = castEl();
  if (v.webkitShowPlaybackTargetPicker) v.webkitShowPlaybackTargetPicker();
}
function castChrome() {
  const v = castEl();
  if (!v.remote) return;
  v.remote.prompt().catch(e => { if (e && e.name !== 'AbortError' && e.name !== 'NotAllowedError') toast('Couldn’t cast: ' + (e.message || e.name), 4000); });
}
function castStarted(kind) {
  cast.on = true; cast.kind = kind;
  castEl().play().catch(() => {});
  applySound();
  castButtons();
  toast(kind === 'airplay' ? 'Playing on your Apple TV · about 20–30 s behind live' : 'Playing on your TV · about 20–30 s behind live', 4000);
}
function castStopped() {
  if (!cast.on) return;
  cast.on = false; cast.kind = '';
  try { castEl().pause(); } catch {}
  applySound();
  castButtons();
}
// Stop: no browser has a "disconnect" call, so the TV's element lets go of its source (the TV stops), the link is
// ended, and a fresh one is made for next time
function stopCast() {
  const v = castEl(), path = cast.path;
  cast.on = false; cast.kind = ''; cast.path = ''; cast.tsid = null;
  try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
  if (path) { const t = path.split('t=')[1]; fetch(`${PROXY}/cast/end?t=${encodeURIComponent(t)}`, { method: 'POST' }).catch(() => {}); }
  applySound();
  castButtons();
}
(function () {
  const v = castEl();
  if (window.WebKitPlaybackTargetAvailabilityEvent) {
    v.addEventListener('webkitplaybacktargetavailabilitychanged', e => { cast.airplay = e.availability === 'available'; castButtons(); });
    v.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => { if (v.webkitCurrentPlaybackTargetIsWireless) castStarted('airplay'); else castStopped(); });
  }
  if (v.remote && v.remote.watchAvailability) {
    v.remote.watchAvailability(a => { cast.chrome = !!a; castButtons(); }).catch(() => {});   // not offered here: no Cast button
    v.remote.addEventListener('connect', () => castStarted('chrome'));
    v.remote.addEventListener('disconnect', () => castStopped());
  }
})();
function setTwoMsg(t) { const m = document.getElementById('pip2-msg'); m.textContent = t; m.hidden = !t; }
// Drag the small picture to a corner; a click (no drag) gives it the sound
(function () {
  const box = document.getElementById('pip2'), pm = document.getElementById('player-main');
  let start = null;
  box.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || pm.classList.contains('two-split')) return;
    start = { x: e.clientX, y: e.clientY, moved: false, r: box.getBoundingClientRect() };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', e => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 6) return;
    start.moved = true;
    box.classList.add('dragging');
    box.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const done = e => {
    if (!start) return;
    const s = start; start = null;
    box.classList.remove('dragging'); box.style.transform = '';
    if (!s.moved) { if (state.two) soundToggle(); return; }
    const pr = pm.getBoundingClientRect();
    const cx = s.r.left + s.r.width / 2 + (e.clientX - s.x), cy = s.r.top + s.r.height / 2 + (e.clientY - s.y);
    const corner = (cy < pr.top + pr.height / 2 ? 't' : 'b') + (cx < pr.left + pr.width / 2 ? 'l' : 'r');
    box.dataset.corner = corner;
    lsSet(TWO_CORNER, corner);
  };
  box.addEventListener('pointerup', done);
  box.addEventListener('pointercancel', done);
  box.addEventListener('dblclick', e => e.stopPropagation());
})();

