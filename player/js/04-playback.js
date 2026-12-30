// ═════════ LAUNCH ═════════
function showLoading(msg) {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('loading-overlay').style.display = 'flex';
  document.getElementById('load-msg').textContent = msg;
}
function setLoadProgress(pct, msg) {
  document.getElementById('load-bar').style.width = pct + '%';
  if (msg) document.getElementById('load-msg').textContent = msg;
}
// "CO | Denver | ABC KMGH" -> "ABC KMGH": names with two or more "|" lose the region and city
// (the full name stays in the tooltip). Two-part names ("US | ESPN") are kept whole.
function shortName(name) {
  const parts = String(name || '').split('|').map(x => x.trim()).filter(Boolean);
  return parts.length >= 3 ? parts.slice(2).join(' | ') : String(name || '');
}
function updateTopbar() {
  let host = 'M3U playlist';
  try { if (state.server) host = new URL(state.server).hostname; } catch {}
  const name = state.profileName || host;
  let person = null; try { person = pplMe(); } catch {}
  document.getElementById('status-server').textContent = person ? person.name : name;
  document.getElementById('acct-title').textContent = name;
  document.getElementById('acct-host').textContent = host;
  const hiddenCats = getHidden();
  document.getElementById('channel-count-top').textContent = state.channels.filter(c => !hiddenCats.has(c.group)).length.toLocaleString() + ' channels';
}

function launchApp() {
  recSig = null; setTimeout(refreshRecs, 1500);   // fresh list after (re)connecting: redraws the Recordings entry
  setTimeout(loadHealth, 1200);   // channel health: orders copies, fills the statistics overlay
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('loading-overlay').style.display = 'none';
  document.getElementById('app').style.display = 'flex';
  try { localStorage.setItem('crumbelton_login', state.profileKey); } catch {}   // this screen starts with it next time
  const btn = document.getElementById('connect-btn');
  btn.disabled = false; btn.textContent = 'Connect';

  updateTopbar();
  setTitle();
  document.getElementById('buf-select').value = getBufferMode();
  const vol = lsGet(K.volume, 80);
  document.getElementById('vol-slider').value = vol;
  document.getElementById('video-el').volume = vol / 100;

  restorePanels();
  restorePanelWidths(); applyChNums();
  buildCategories();
  const last = getLast();
  // the last category comes back, except All Channels: that starts on your own channels again
  const catOk = last && (['favs', 'recent', 'home', 'live'].includes(last.cat) || state.categories.some(c => c.name === last.cat) || /^list:/.test(last.cat || ''));
  state.currentCat = catOk ? last.cat : startCat();
  renderCategories();
  applyFilter();
  updateFavButtons();
  showUi();
  if (homePrefs().start === 'home' && !homeOpen()) openHome();   // per person; nothing plays
  setIdle(!state.current && !state.rec);

  document.getElementById('ctrl-pip').style.display = document.pictureInPictureEnabled ? '' : 'none';
  updateLockUi();
  loadMe();
  updateModeButtons();
  loadEpg();
  setTimeout(refreshStreams, 1500);
  setTimeout(askHomeOnce, 1200);

  // Nothing starts by itself (owner, 2026-12-15): opening the site would take one of the account's streams.
  // The last category is back; the screen waits for a pick.
}

// ═════════ BUFFER ═════════
// Provider sends at about real-time speed in bursts, so the cushion builds while playback waits.
const BUFFER_PROFILES = {
  low:    { target: 2,  minRemain: 1,  maxLatency: 10, hlsSync: 3,  hlsMax: 20 },
  normal: { target: 6,  minRemain: 4,  maxLatency: 20, hlsSync: 4,  hlsMax: 30 },
  high:   { target: 12, minRemain: 8,  maxLatency: 35, hlsSync: 6,  hlsMax: 45 },
  max:    { target: 25, minRemain: 18, maxLatency: 70, hlsSync: 10, hlsMax: 90 },
};
function getBufferMode() { const m = lsGet(K.buffer, 'high'); return BUFFER_PROFILES[m] ? m : 'high'; }
function getBufferProfile() { return BUFFER_PROFILES[getBufferMode()]; }
function setBufferMode(mode) {
  if (!BUFFER_PROFILES[mode]) return;
  lsSet(K.buffer, mode);
  for (const id of ['buf-select', 'set-buf']) { const el = document.getElementById(id); if (el) el.value = mode; }   // the info panel and Settings → Playback
  if (state.current) playChannel(state.current.idx);
}
function totalBuffered(video) {
  const b = video.buffered;
  if (!b.length) return 0;
  return Math.max(0, b.end(b.length - 1) - Math.max(video.currentTime, b.start(0)));
}
function updateBufferMeter() {
  const val = document.getElementById('buf-value'), fill = document.getElementById('buf-fill');
  const video = document.getElementById('video-el');
  if (!state.current || !(state.mpegts || state.hls)) {
    val.textContent = '—'; val.className = 'preview-value buf-value'; fill.style.width = '0'; return;
  }
  const secs = totalBuffered(video);
  const target = getBufferProfile().target;
  const ratio = secs / target;
  const cls = secs < 1.5 ? 'bad' : ratio < 0.5 ? 'warn' : 'good';
  val.textContent = `${secs.toFixed(1)}s / ${target}s`;
  val.className = 'preview-value buf-value ' + cls;
  fill.style.width = Math.min(100, ratio * 100) + '%';
  fill.style.background = cls === 'bad' ? 'var(--live)' : cls === 'warn' ? 'var(--warn)' : 'var(--success)';
}
setInterval(updateBufferMeter, 500);

// ═════════ STREAM DETAILS ═════════
function newStats(ch) {
  return { ch, t0: Date.now(), attemptAt: Date.now(), firstFrameAt: 0, liveSince: 0, bytes: 0, rates: [],
           lastSpeedAt: 0, reconnects: 0, stalls: 0, engine: '', kind: '', mi: null, si: null, level: null, netBps: 0 };
}
// mpegts reports download speed (bytes/s) about every 0.6 s: integrate it into bytes and a bitrate history
function noteSpeed(bytesPerSec, si) {
  const st = state.stats; if (!st) return;
  const now = Date.now();
  if (st.lastSpeedAt) st.bytes += bytesPerSec * (now - st.lastSpeedAt) / 1000;
  st.lastSpeedAt = now;
  st.si = si;
}
// Bitrate = bytes that arrived over a rolling window (providers send in bursts, so
// instant readings swing wildly). Sampled once a second; history kept 2 minutes.
function sampleRate() {
  const st = state.stats; if (!st || !st.firstFrameAt) return;
  const now = Date.now();
  (st.samples = st.samples || []).push({ t: now, b: st.bytes });
  while (st.samples.length && st.samples[0].t < now - 125000) st.samples.shift();
  const win = Math.max(6000, (st.fragDur || 0) * 2000);
  const old = [...st.samples].reverse().find(x => x.t <= now - win) || st.samples[0];
  if (old && now - old.t >= 2000) st.rates.push({ t: now, bps: (st.bytes - old.b) * 8 / ((now - old.t) / 1000) });
  while (st.rates.length && st.rates[0].t < now - 120000) st.rates.shift();
  if (!st.liveBytes) st.liveBytes = st.bytes;   // bytes already buffered when the picture started
}
function fmtRate(bps) { return bps >= 1e6 ? (bps / 1e6).toFixed(2) + ' Mb/s' : bps > 0 ? Math.round(bps / 1e3) + ' kb/s' : '—'; }
function fmtBytes(b) { return b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b > 0 ? Math.round(b / 1e3) + ' kB' : '—'; }
function fmtDur(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}
function codecName(c, mi) {
  if (!c) return '';
  const v = String(c);
  if (/^avc1|^avc3/i.test(v)) {
    const hex = v.split('.')[1] || '';
    const prof = { 42: 'Baseline', '4d': 'Main', 58: 'Extended', 64: 'High', '6e': 'High 10', '7a': 'High 4:2:2' }[hex.slice(0, 2).toLowerCase()] || (mi && mi.profile) || '';
    const lvl = hex.length >= 6 ? (parseInt(hex.slice(4, 6), 16) / 10).toFixed(1) : (mi && mi.level) || '';
    return `H.264${prof ? ' ' + prof : ''}${lvl ? ' @ L' + lvl : ''}`;
  }
  if (/^hvc1|^hev1/i.test(v)) return 'HEVC (H.265)' + (/\.2\./.test(v) ? ' Main 10' : '');
  if (/^av01/i.test(v)) return 'AV1';
  if (/^vp09/i.test(v)) return 'VP9';
  if (/^mp4a\.40\.2$/i.test(v)) return 'AAC-LC';
  if (/^mp4a\.40\.1$/i.test(v)) return 'AAC Main';
  if (/^mp4a\.40\.5$/i.test(v)) return 'HE-AAC';
  if (/^mp4a\.40\.29$/i.test(v)) return 'HE-AAC v2';
  if (/^mp4a\.(69|6b)|^mp3/i.test(v)) return 'MP3';
  if (/^ac-3/i.test(v)) return 'Dolby Digital (AC-3)';
  if (/^ec-3/i.test(v)) return 'Dolby Digital+ (E-AC-3)';
  if (/^opus/i.test(v)) return 'Opus';
  return esc(v);   // the provider's own text: it ends up in HTML
}
function chanLayout(n) { return { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' }[n] || (n ? n + ' ch' : ''); }
function resName(h) { return h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? '1080' : h >= 700 ? '720' : h >= 560 ? '576' : h >= 400 ? '480' : h ? h + 'p' : ''; }
function avgRate() {
  // average of the last 2 minutes, skipping the first 20 s after start (the provider
  // sends a burst of backlog first, which would inflate it)
  const st = state.stats; if (!st || !st.liveSince) return 0;
  const r = st.rates.filter(x => x.t > st.liveSince + 20000);
  return r.length >= 3 ? r.reduce((a, x) => a + x.bps, 0) / r.length : 0;
}
function updateTechPanel() {
  const grid = document.getElementById('tech-grid');
  if (!grid) return;
  sampleRate();
  const st = state.stats, video = document.getElementById('video-el');
  const playing = state.current && (state.mpegts || state.hls) && st && st.ch && (st.ch === state.current || st.ch.url === state.current.url);
  const rows = [];
  const add = (k, v, title) => rows.push(`<div class="tr"${title ? ` title="${esc(title)}"` : ''}><span class="tk">${k}</span><span class="tv">${v || '—'}</span></div>`);
  const sum = document.getElementById('tech-sum');
  const qb = document.getElementById('q-badges');
  if (!playing) {
    if (qb && qb.textContent) qb.textContent = '';
    if (sum) sum.innerHTML = '<span class="ts-main">Nothing playing</span><span class="ts-sub">Stream details appear here</span>';
    grid.innerHTML = '<div class="tech-empty">Play a channel to see its video, audio, bitrate and connection details.</div>';
    drawSpark();
    return;
  }
  const mi = st.mi || {}, lv = st.level || {};
  const w = mi.width || lv.width || video.videoWidth, h = mi.height || lv.height || video.videoHeight;
  const fps = mi.fps || lv.frameRate;
  const vcodec = codecName(mi.videoCodec || lv.videoCodec, mi);
  const acodec = codecName(mi.audioCodec || lv.audioCodec, mi);
  const sar = mi.sarNum && mi.sarDen && (mi.sarNum !== mi.sarDen) ? ` · SAR ${mi.sarNum}:${mi.sarDen}` : '';
  add('Video', w ? `${w}×${h} <em>${resName(h)}</em>${fps ? ' · ' + (+fps).toFixed(fps % 1 ? 2 : 0) + ' fps' : ''}` : 'waiting…',
      mi.chromaFormat ? `Chroma ${mi.chromaFormat}${mi.refFrames ? ' · ' + mi.refFrames + ' ref frames' : ''}` : '');
  add('Codec', [vcodec, mi.chromaFormat ? esc(String(mi.chromaFormat)) : ''].filter(Boolean).join(' · ') + sar, mi.videoCodec || lv.videoCodec || '');
  add('Audio', [acodec, mi.audioSampleRate ? (mi.audioSampleRate / 1000).toFixed(1) + ' kHz' : '', chanLayout(mi.audioChannelCount)].filter(Boolean).join(' · ') || (mi.hasAudio === false ? 'none' : ''),
      mi.audioCodec || lv.audioCodec || '');
  const now = st.rates.length ? st.rates[st.rates.length - 1].bps : 0;
  const avg = avgRate();
  add('Bitrate', `${fmtRate(now)} <em>${avg ? 'avg ' + fmtRate(avg) : 'avg settling…'}</em>`, 'Data arriving from the provider: last few seconds, and the average since the picture started');
  if (lv.bitrate) add('Variant', fmtRate(lv.bitrate) + (state.hls && state.hls.levels ? ` · ${state.hls.levels.length} available` : ''), 'HLS quality level being played');
  const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
  if (q) {
    const pct = q.totalVideoFrames ? (q.droppedVideoFrames / q.totalVideoFrames * 100) : 0;
    add('Frames', `${q.totalVideoFrames.toLocaleString()} <em>${q.droppedVideoFrames.toLocaleString()} dropped${pct ? ' (' + pct.toFixed(2) + '%)' : ''}</em>`, 'Frames shown by the browser, and frames it had to skip');
  }
  add('Display', video.clientWidth ? `${Math.round(video.clientWidth * devicePixelRatio)}×${Math.round(video.clientHeight * devicePixelRatio)} px` +
      (w && video.clientWidth * devicePixelRatio < w * 0.95 ? ' <em>scaled down</em>' : w && video.clientWidth * devicePixelRatio > w * 1.05 ? ' <em>upscaled</em>' : '') : '', 'Size the picture is drawn at on your screen');
  add('Received', `${fmtBytes(st.bytes)}${st.liveSince ? ' <em>' + fmtDur(Date.now() - st.liveSince) + ' on air</em>' : ''}`);
  add('Start', st.firstFrameAt ? `${((st.firstFrameAt - st.attemptAt) / 1000).toFixed(1)} s to picture` : 'connecting…', 'Time from pressing play to the first moving picture, including the buffer wait');
  add('Health', `${st.stalls} stall${st.stalls === 1 ? '' : 's'} · ${st.reconnects} reconnect${st.reconnects === 1 ? '' : 's'}`, 'Stalls: picture froze for 4 s or more. Reconnects: the proxy had to reopen the stream.');
  if (st.netBps) add('Network', fmtRate(st.netBps) + ' <em>download speed</em>', 'How fast the last segment downloaded');
  add('Format', `${esc(st.kind || (state.hls ? 'HLS' : 'MPEG-TS'))} · ${esc(st.engine)}`, 'Container and the player library decoding it');
  let host = '', id = '';
  try { const u = new URL(state.current.url); host = u.hostname; id = u.pathname.split('/').pop().replace(/\.\w+$/, ''); } catch {}
  add('Source', `${esc(host)}${id ? ' <em>stream ' + esc(id) + '</em>' : ''} · ch ${esc(state.current.num)}`, 'Provider server and stream id (your login is never shown)');
  grid.innerHTML = rows.join('');
  if (qb) {
    const q = [h >= 2000 ? '4K' : h >= 1400 ? '1440p' : h >= 1000 ? 'HD' : h >= 700 ? '720p' : h ? 'SD' : '', fps >= 48 ? Math.round(fps) + 'FPS' : '']
      .filter(Boolean).map(x => `<span class="q-b">${x}</span>`).join('');
    if (qb.innerHTML !== q) qb.innerHTML = q;
  }
  // The short version, shown while Details is closed
  if (sum) {
    const rn = resName(h), res = rn ? rn + (/^\d+$/.test(rn) ? 'p' : '') : '';
    const vshort = vcodec ? vcodec.replace(/ @ L[\d.]+$/, '').replace(/^HEVC \(H\.265\)/, 'HEVC') : '';
    const main = [res, fps ? (+fps).toFixed(fps % 1 ? 2 : 0) + ' fps' : '', vshort].filter(Boolean).join(' · ') || 'Waiting for the picture…';
    const ok = !st.stalls && !st.reconnects;
    const health = ok ? 'no stalls' : `${st.stalls} stall${st.stalls === 1 ? '' : 's'}${st.reconnects ? ` · ${st.reconnects} reconnect${st.reconnects === 1 ? '' : 's'}` : ''}`;
    sum.innerHTML = `<span class="ts-main">${main}</span><span class="ts-sub"><span>${now ? fmtRate(now) : 'measuring…'}</span> · <span class="${ok ? 'ts-ok' : 'ts-warn'}">${health}</span></span>`;
  }
  drawSpark();
}
// Stream details: two summary lines by default, the full table on request (remembered per screen)
const TECH_KEY = 'crumbelton_tech_details';
function applyTechDetails() {
  const on = lsGet(TECH_KEY, false) === true;
  const panel = document.getElementById('preview-panel'), btn = document.getElementById('tech-toggle');
  if (panel) panel.classList.toggle('details', on);
  if (btn) { btn.setAttribute('aria-expanded', String(on)); btn.textContent = on ? 'Less' : 'Details'; btn.title = on ? 'Show the short summary' : 'Show every stream detail'; }
}
function toggleTechDetails() { lsSet(TECH_KEY, !(lsGet(TECH_KEY, false) === true)); applyTechDetails(); updateTechPanel(); }
applyTechDetails();
function drawSpark() {
  const c = document.getElementById('tech-spark'); if (!c) return;
  const g = c.getContext('2d'), W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  const st = state.stats;
  const rates = st ? st.rates.filter(x => x.t > (st.liveSince || 0) + 20000) : [];
  if (!state.current || rates.length < 2) return;
  const now = Date.now(), span = 120000;
  const max = Math.max(...rates.map(r => r.bps)) * 1.15 || 1;
  g.beginPath();
  rates.forEach((r, i) => {
    const x = W - (now - r.t) / span * W, y = H - 2 - (r.bps / max) * (H - 4);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.strokeStyle = '#4f8ef7'; g.lineWidth = 1.5; g.stroke();
  g.lineTo(W, H); g.lineTo(W - (now - rates[0].t) / span * W, H); g.closePath();
  g.fillStyle = 'rgba(79,142,247,0.15)'; g.fill();
}
setInterval(updateTechPanel, 1000);

// ═════════ PLAYBACK ═════════
function playChannel(idx, opts = {}) {
  const ch = state.channels[idx];
  if (!ch) return;
  const isRetry = !!opts.retry;
  const before = state.current;
  // Picking the channel that's already the small picture swaps the two instead of playing it twice (two streams)
  if (!isRetry && !opts.autoCopy && !opts.keepTs && state.two && state.two.ch === ch && before && before !== ch) { swapSecond(); return; }
  // A new choice of channel (not a reconnect or an automatic switch of copy): every copy may be tried again
  if (!isRetry && !opts.autoCopy && !opts.keepTs) { state.copyTried = new Set(); state.freezes = []; }
  // Longer rewind: a new sitting (the server keeps this channel from now on); a reconnect or coming back to live keeps it
  if (!isRetry && !opts.keepTs) { endTs(); state.tsid = /\.m3u8(\?|$)/i.test(ch.url) ? null : newPlaySid(); state.tsSecs = 0; }
  state.tsServer = false;
  // Previous channel (Backspace): one you stayed on for 5 s, not one flicked past while surfing; going back to the
  // previous one always makes the one you left the new previous, so Backspace keeps switching between the two
  if (!isRetry && before && before !== ch && (Date.now() - (state.currentSince || 0) >= 5000 || !state.prev || state.prev === ch)) state.prev = before;
  if (!isRetry && before !== ch) { state.currentSince = Date.now(); clearSoundNotice(); }
  state.retry = opts.retry || 0;
  state.current = ch;
  state.playToken = (state.playToken || 0) + 1;
  resetTs();
  // Channel health: a new sitting for a new channel or copy (a reconnect or coming back to live is the same one)
  if (!isRetry && !opts.keepTs) sittingStart(ch);
  else if (isRetry) sittingNote('reconnects');
  if (!isRetry || !state.stats || state.stats.ch !== ch) state.stats = newStats(ch);
  else { state.stats.reconnects++; state.stats.attemptAt = Date.now(); state.stats.firstFrameAt = 0; }

  if (!isRetry && !opts.autoCopy && !opts.keepTs) {
    addRecent(ch);
    countCatPlayLater(ch);
    saveLast();
    showOsd(ch);
    if (state.currentCat === 'recent') applyFilter(true); else renderCategories();
  }
  updateFavButtons();
  markActiveRow();
  updateNextStrip();
  if (homeOpen()) applyHomeView();

  showSpinner(true);
  setIdle(false);
  document.getElementById('playing-name').textContent = chParts(ch).name;
  updateCopyBtn(ch);
  document.getElementById('player-main').classList.add('playing');
  document.getElementById('playing-meta').textContent = isRetry ? `Reconnecting (${state.retry}/3)...` : 'Connecting…';
  if (!isRetry) loadingLine();
  document.getElementById('prev-name').textContent = shortName(ch.name);
  document.getElementById('prev-name').title = ch.name;
  const pl = document.getElementById('prev-logo');
  pl.outerHTML = logoBox(ch, 'preview-logo').replace('<div ', '<div id="prev-logo" ');
  document.getElementById('prev-cat').textContent = placeLabel(ch.group, true) || ch.group;
  setStreamStatus(isRetry ? 'warn' : 'idle', isRetry ? `Reconnecting (${state.retry}/3)` : 'Connecting');

  teardownPlayers();
  const video = document.getElementById('video-el');
  video.pause();
  video.removeAttribute('src');
  video.load();

  state.playSid = newPlaySid();   // this playback's id: the proxy counts streams per playback
  const url = `${PROXY}/stream?url=${encodeURIComponent(ch.url)}&max=${state.maxStreams ?? ''}&sid=${state.playSid}${state.tsid ? '&ts=' + state.tsid : ''}${AAC_PARAM}&ch=${encodeURIComponent(ch.name || '')}`;
  if (/\.m3u8(\?|$)/i.test(ch.url)) playViaHLS(video, url, ch);
  else playViaMpegts(video, url, ch);

  video.muted = state.muted;
  video.volume = lsGet(K.volume, 80) / 100;
  applySound();
  loadGuide(ch);
  showUi();
  wakeInfo();
}

// Each playback gets an id so the proxy can count it (HLS too) and free its slot the moment it stops
function newPlaySid() {
  return 'p' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
}
function releasePlay() {
  if (!state.playSid) return;
  const u = `${PROXY}/streams/release?sid=${state.playSid}`;
  state.playSid = null;
  try { if (!navigator.sendBeacon(u)) fetch(u, { method: 'POST', keepalive: true }).catch(() => {}); } catch {}
}
window.addEventListener('pagehide', releasePlay);

function teardownPlayers() {
  releasePlay();
  if (state.recHls) { try { state.recHls.destroy(); } catch {} state.recHls = null; }
  if (state.rec) { state.rec = null; document.getElementById('player-main').classList.remove('rec-mode'); }
  if (state.hls) { try { state.hls.destroy(); } catch {} state.hls = null; }
  if (state.mpegts) {
    try { state.mpegts.pause(); state.mpegts.unload(); state.mpegts.detachMediaElement(); state.mpegts.destroy(); } catch {}
    state.mpegts = null;
  }
  clearInterval(state.watchdog);
}

// Mark live once the picture moves; reconnect if it freezes or the connection drops
function onStarted(ch, kind) {
  setTimeout(refreshStreams, 500);
  sittingPicture();
  if (state.stats && state.stats.ch && (state.stats.ch === ch || state.stats.ch.url === ch.url)) { state.stats.firstFrameAt = Date.now(); state.stats.kind = kind; if (!state.stats.liveSince) state.stats.liveSince = Date.now(); }
  state.retry = 0;
  if (isDead(ch)) { clearDead(ch); markRow(ch); }
  showSpinner(false);
  setStreamStatus('live', 'Streaming');
  document.getElementById('playing-meta').textContent = metaLine(ch);
  startWatchdog(ch);
}
function startWatchdog(ch) {
  const video = document.getElementById('video-el');
  const token = state.playToken;
  let lastT = video.currentTime, stuckFor = 0;
  clearInterval(state.watchdog);
  state.watchdog = setInterval(() => {
    if (token !== state.playToken) { clearInterval(state.watchdog); return; }
    if (video.paused) { stuckFor = 0; return; }
    if (video.currentTime === lastT) stuckFor += 2; else { stuckFor = 0; lastT = video.currentTime; }
    if (stuckFor === 4) { setStreamStatus('warn', 'Buffering'); if (state.stats) state.stats.stalls++; sittingNote('stalls'); }
    if (stuckFor === 0) setStreamStatus('live', 'Streaming');
    if (stuckFor >= 15) { clearInterval(state.watchdog); scheduleRetry(ch, 'Picture froze'); }
  }, 2000);
}

// Before reconnecting, ask the proxy whether an admin stopped this playback (Who's watching → Stop)
// Why a stream request failed, in words. Only a real HTTP status (100-599) is the provider's answer: the player
// libraries give -1 or 0 when the connection dropped with no answer at all (CRUMBELTON restarting, the network)
const LOST = 'Lost the connection to CRUMBELTON';
function failWhy(code, other) {
  if (code >= 100 && code < 600) return `Provider returned HTTP ${code}`;
  return code ? LOST : other;
}
function scheduleRetry(ch, why) {
  if (state.current !== ch) return;
  const sid = state.playSid, token = state.playToken;
  fetch(`${PROXY}/streams/stopped?sid=${encodeURIComponent(sid || '')}${state.tsid ? '&ts=' + state.tsid : ''}`)
    .then(r => r.ok ? r.json() : (r.status >= 502 && r.status <= 504 ? { down: true } : {})).catch(() => ({ down: true }))
    .then(d => {
      if (token !== state.playToken || state.current !== ch) return;
      // CRUMBELTON itself can't be reached (restarting for an update, the network): wait for it instead of using
      // up the retries in a few seconds, then start again with all three
      if (d && d.down) waitForServer(ch, why === LOST || /HTTP 50[234]/.test(why) ? LOST : why);
      else if (d && d.stopped) stoppedByAdmin(ch);
      else if (state.userPaused) holdWhilePaused();
      else retryNow(ch, why);
    });
}
const SERVER_WAIT_MS = 5 * 60e3;
function waitForServer(ch, why, since = Date.now()) {
  sittingHeldUp(LOST);
  const token = state.playToken;
  setStreamStatus('warn', 'Waiting for the server');
  document.getElementById('playing-meta').textContent = `${why} · waiting for it to come back…`;
  setTimeout(() => {
    if (token !== state.playToken || state.current !== ch) return;
    fetch(`${PROXY}/health`, { cache: 'no-store' }).then(r => r.ok).catch(() => false).then(up => {
      if (token !== state.playToken || state.current !== ch) return;
      if (up) { state.retry = 0; retryNow(ch, why); return; }
      if (Date.now() - since < SERVER_WAIT_MS) { waitForServer(ch, why, since); return; }
      state.retry = 3; retryNow(ch, why);   // still away after 5 minutes: say so
    });
  }, 3000);
}
function stoppedByAdmin(ch) {
  sittingEnd('skip');   // says nothing about the channel
  stopStream();
  setStreamStatus('idle', 'Stopped by an admin');
  document.getElementById('prev-cat').textContent = 'Stopped by an admin';
  toast(`${ch.name} was stopped by an admin. Pick it again to keep watching.`, 7000);
}
function retryNow(ch, why) {
  sittingHeldUp(why);
  const n = state.retry + 1;
  // A merged channel (ONE ROW PER CHANNEL): when this copy has failed for good, or keeps freezing,
  // play the next copy instead. Never for the stream limit: every copy uses the same account.
  if (ch.copies && !/limit|another screen/i.test(why)) {
    const freezes = why === 'Picture froze' ? noteFreeze() : 0;
    if ((n > 3 || freezes >= 3) && switchCopy(ch, why)) return;
  }
  if (n > 3) {
    sittingEnd(NO_DATA.test(why) ? 'nodata' : notChannelsFault(why) ? 'skip' : 'failed');
    teardownPlayers();
    showSpinner(false);
    setStreamStatus('error', 'Error');
    if (!/limit|connection to CRUMBELTON/i.test(why)) { markDead(ch); markRow(ch); }
    document.getElementById('playing-meta').textContent = `Stream error · ${why}`;
    toast(`${ch.name}: ${why}. Try again or pick another channel.`, 5000);
    return;
  }
  const delay = [0, 2, 4, 8][n] * 1000;
  setStreamStatus('warn', `Reconnecting in ${delay / 1000}s`);
  document.getElementById('playing-meta').textContent = `${why} · reconnecting (${n}/3)...`;
  const token = state.playToken;
  setTimeout(() => {
    if (token !== state.playToken || state.current !== ch) return;
    // Paused during the countdown: keep the picture and what's loaded, as for a drop while paused (play goes on, then live)
    if (state.userPaused) { holdWhilePaused(); return; }
    playChannel(ch.idx, { retry: n });
  }, delay);
}

// Freezes of the copy playing now, in the last 5 minutes
function noteFreeze() {
  const now = Date.now();
  state.freezes = (state.freezes || []).filter(t => now - t < 5 * 60e3);
  state.freezes.push(now);
  return state.freezes.length;
}
// The next copy not yet tried this time (best first). Only for now: the copy picked on this screen stays as it was.
function switchCopy(ch, why) {
  const tried = state.copyTried || (state.copyTried = new Set());
  tried.add(ch._copy);
  const next = ch.copies.find(v => !tried.has(v._key));
  if (!next) return false;
  sittingEnd('failed');   // this copy gave up: the next one starts its own sitting
  const from = ch.name;
  applyCopy(ch, next);
  state.freezes = [];
  applyFilter(true);
  toast(`${from}: ${why}. Switched to ${next.name}.`, 6000);
  playChannel(ch.idx, { autoCopy: true });
  return true;
}

function playViaMpegts(video, url, ch) {
  if (!window.mpegts || !mpegts.getFeatureList().mseLivePlayback) {
    showSpinner(false); setStreamStatus('error', 'Error');
    document.getElementById('playing-meta').textContent = 'Player library failed to load (no internet?)';
    return;
  }
  const buf = getBufferProfile();
  const player = mpegts.createPlayer(
    { type: 'mpegts', isLive: true, url },
    {
      enableWorker: true,
      enableStashBuffer: true,
      stashInitialSize: 1024 * 1024,
      liveBufferLatencyChasing: false,   // done by the player itself, only while watching live (PAUSE AND SKIP)
      liveBufferLatencyMaxLatency: buf.maxLatency,
      liveBufferLatencyMinRemain: buf.minRemain,
      lazyLoad: false,
      autoCleanupSourceBuffer: true,
      autoCleanupMaxBackwardDuration: TS_KEEP,   // kept behind the picture for going back
      autoCleanupMinBackwardDuration: TS_KEEP - 30,
    }
  );
  state.mpegts = player;
  if (state.stats) state.stats.engine = 'mpegts.js ' + (mpegts.version || '');
  player.on(mpegts.Events.MEDIA_INFO, mi => {
    if (state.mpegts !== player) return;
    if (state.stats) state.stats.mi = mi;
    const sc = silentCodec(mi);
    noteSilent(ch, sc, mi);
    if (sc && !player._toldSilent) { player._toldSilent = true; toast(`No sound on ${shortName(nameWithoutTags(ch.name))}: it sends ${soundName(sc)} sound, which web browsers can't play. The picture still works.`, 8000); }
  });
  player.on(mpegts.Events.STATISTICS_INFO, si => { if (state.mpegts === player) noteSpeed(si.speed * 1024, si); });
  player.attachMediaElement(video);
  player.load();

  // Hold playback until the chosen cushion has loaded, then play
  let started = false, playCalled = false;
  const t0 = Date.now();
  const meta = document.getElementById('playing-meta');
  const tick = setInterval(() => {
    if (state.mpegts !== player) { clearInterval(tick); return; }
    if (!playCalled) {
      const loaded = totalBuffered(video);
      const waited = (Date.now() - t0) / 1000;
      if (loaded === 0 && waited > 20) {
        // Provider accepted the request but sent nothing (often: account at its stream limit)
        clearInterval(tick);
        teardownPlayers();
        scheduleRetry(ch, 'No data from the provider (is another screen using your last stream?)');
        return;
      }
      if (loaded >= buf.target || (waited > buf.target + 15 && loaded > 0.5)) {
        playCalled = true;
        safePlay(video, () => player.play());
      } else if (loaded > 0) {
        const pct = Math.min(99, Math.round(loaded / buf.target * 100));
        meta.textContent = `Starting… ${pct}%`;
        setStreamStatus('idle', `Starting ${pct}%`);
      }
      return;
    }
    if (!started && !video.paused && video.currentTime > 0 && video.readyState >= 3) {
      started = true;
      clearInterval(tick);
      onStarted(ch, 'MPEG-TS');
    }
  }, 250);

  player.on(mpegts.Events.ERROR, (type, detail, info) => {
    if (state.mpegts !== player) return;
    console.error('[mpegts]', type, detail, info);
    // Not a TS stream after all → try hls.js once
    if (!started && type === mpegts.ErrorTypes.MEDIA_ERROR) {
      teardownPlayers();
      playViaHLS(video, url, ch);
      const hls = state.hls;
      setTimeout(() => {
        if (state.hls !== hls || !hls || video.currentTime > 0) return;
        teardownPlayers();
        state.retry = 3;   // the same stream won't play any better on a retry
        scheduleRetry(ch, 'This browser can’t play this channel’s stream');
      }, 20000);
      return;
    }
    clearInterval(tick);
    const code = info && info.code;
    if (code === 429) {
      state.retry = 3;
      scheduleRetry(ch, state.maxStreams === 1 ? 'Stream limit: your 1 stream is in use on another screen' : `Stream limit: all ${state.maxStreams} streams are in use on other screens`);
      refreshStreams();
      return;
    }
    const why = failWhy(code, detail || type);
    // A channel that isn't on (404 / 5xx before it ever played) gets one retry, drops get three; a lost connection
    // (no HTTP status at all) is not the channel's answer
    if (!started && code >= 100 && state.retry >= 1) { state.retry = 3; }
    scheduleRetry(ch, why);
  });
}

function playViaHLS(video, url, ch) {
  const buf = getBufferProfile();
  const hls = new Hls({
    enableWorker: true, lowLatencyMode: false,
    liveSyncDurationCount: buf.hlsSync, maxBufferLength: buf.hlsMax, backBufferLength: TS_KEEP,
  });
  state.hls = hls;
  if (state.stats) state.stats.engine = 'hls.js ' + (Hls.version || '');
  hls.on(Hls.Events.FRAG_LOADED, (_, d) => {
    if (state.hls !== hls || !state.stats) return;
    const st = d.frag.stats || d.stats || {};
    const bytes = st.loaded || st.total || 0;
    const ms = st.loading ? (st.loading.end - st.loading.start) : 0;
    state.stats.bytes += bytes;
    if (ms > 0) state.stats.netBps = bytes * 8 / (ms / 1000);
    state.stats.fragDur = d.frag.duration;
  });
  hls.on(Hls.Events.LEVEL_SWITCHED, (_, d) => { if (state.hls === hls && state.stats) state.stats.level = hls.levels[d.level]; });
  hls.loadSource(url);
  hls.attachMedia(video);
  let started = false;
  hls.on(Hls.Events.MANIFEST_PARSED, () => { safePlay(video, () => video.play()); });
  video.addEventListener('playing', function once() {
    video.removeEventListener('playing', once);
    if (state.hls === hls && !started) { started = true; onStarted(ch, 'HLS'); }
  });
  let mediaRecoveries = 0;
  hls.on(Hls.Events.ERROR, (_, data) => {
    if (!data.fatal || state.hls !== hls) return;
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 2) { hls.recoverMediaError(); return; }
    const code = data.response && data.response.code;
    scheduleRetry(ch, failWhy(code, data.details || 'Network error'));
  });
}

// Chrome refuses to start video with sound in a tab you haven't clicked yet
// (e.g. resuming the last channel at sign-in). Then start muted and offer Unmute.
function safePlay(video, start) {
  const p = start();
  if (!p || !p.catch) return;
  p.catch(e => {
    if (e.name !== 'NotAllowedError') { console.warn('[play]', e.message); return; }
    state.muted = true;
    video.muted = true;
    setBtn('ctrl-mute', 'mute', 'Unmute'); syncVolIcon(true);
    const p2 = start();
    if (p2 && p2.catch) p2.catch(() => {});
    toast('Started muted: the browser blocks sound until you click. Press M or Unmute.', 6000);
  });
}

