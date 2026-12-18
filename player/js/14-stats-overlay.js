// ═════════ PLAYBACK STATISTICS OVERLAY ═════════
// A small panel over the picture (the controls bar's statistics button, or D) with what this browser knows about the
// stream playing: picture, codecs, bitrate, buffer, frames, start-up time, reconnects and stalls, the kind of stream,
// the channel copy, sound conversion and channel health. Each value says where it comes from:
//   measured  - seen by this browser (decoder, video element, its own clocks and counters)
//   estimated - worked out from samples over time (bitrate)
//   n/a       - not known for this stream or browser
// It never shows a link, the provider's address or a login. It is drawn once a second only while open; closed, it costs
// nothing (no timer). Open or closed is remembered per browser. The figures come from state.stats (04-playback.js).
const STATS_OV_KEY = 'crumbelton_stats_ov';
let statsOvTimer = null;
let statsOvFrames = null;   // { t, n }: the frame counter a second ago, for the measured frame rate

function statsOvOpen() { const el = document.getElementById('stats-ov'); return !!el && !el.hidden; }
function toggleStatsOverlay(on) {
  const el = document.getElementById('stats-ov');
  if (!el) return;
  const show = typeof on === 'boolean' ? on : el.hidden;
  el.hidden = !show;
  lsSet(STATS_OV_KEY, show);
  const b = document.getElementById('ctrl-stats');
  if (b) b.setAttribute('aria-pressed', String(show));
  clearInterval(statsOvTimer);
  statsOvTimer = null;
  statsOvFrames = null;
  if (!show) return;
  renderStatsOverlay();
  statsOvTimer = setInterval(renderStatsOverlay, 1000);
}

/** One row: label, value (HTML, already escaped; empty shows —), and where it comes from: 'm' measured, 'e' estimated, '' n/a */
function statsRow(label, value, how, title) {
  const tag = how === 'm' ? '<i class="so-how m">measured</i>' : how === 'e' ? '<i class="so-how e">estimated</i>' : '<i class="so-how n">n/a</i>';
  return `<div class="so-r"${title ? ` title="${esc(title)}"` : ''}><span class="so-k">${label}</span><span class="so-v">${value || '—'}</span>${tag}</div>`;
}

function renderStatsOverlay() {
  const box = document.getElementById('so-body');
  if (!box) return;
  const st = state.stats, video = document.getElementById('video-el');
  const playing = state.current && (state.mpegts || state.hls) && st && st.ch && (st.ch === state.current || st.ch.url === state.current.url);
  if (!playing) { box.innerHTML = '<p class="so-empty">Play a channel to see its statistics.</p>'; return; }
  const mi = st.mi || {}, lv = st.level || {};
  const rows = [];

  // Picture: size from the decoder (or the video element); frame rate counted from frames shown, else as the stream declares
  const w = mi.width || lv.width || video.videoWidth, h = mi.height || lv.height || video.videoHeight;
  const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
  let fps = 0;
  if (q && !video.paused) {
    const now = performance.now();
    if (statsOvFrames && now - statsOvFrames.t > 500 && q.totalVideoFrames >= statsOvFrames.n) fps = (q.totalVideoFrames - statsOvFrames.n) / ((now - statsOvFrames.t) / 1000);
    statsOvFrames = { t: now, n: q.totalVideoFrames };
  }
  const declared = mi.fps || lv.frameRate;
  rows.push(statsRow('Resolution', w ? `${w}×${h} <em>${resName(h)}</em>` : '', w ? 'm' : ''));
  rows.push(fps ? statsRow('Frame rate', `${fps.toFixed(1)} fps${declared ? ` <em>stream says ${(+declared).toFixed(declared % 1 ? 2 : 0)}</em>` : ''}`, 'm', 'Frames this browser showed in the last second')
    : statsRow('Frame rate', declared ? `${(+declared).toFixed(declared % 1 ? 2 : 0)} fps <em>as the stream declares</em>` : '', declared ? 'm' : '', 'Counted while playing; as the stream declares while paused'));

  // Codecs: as the demuxer or HLS playlist reports them
  const vc = codecName(mi.videoCodec || lv.videoCodec, mi), ac = codecName(mi.audioCodec || lv.audioCodec, mi);
  rows.push(statsRow('Video codec', vc, vc ? 'm' : ''));
  rows.push(statsRow('Audio codec', ac ? [ac, mi.audioSampleRate ? (mi.audioSampleRate / 1000).toFixed(1) + ' kHz' : '', chanLayout(mi.audioChannelCount)].filter(Boolean).join(' · ') : (mi.hasAudio === false ? 'none' : ''),
    ac || mi.hasAudio === false ? 'm' : ''));

  // Bitrate: bytes arriving over a rolling window (providers send in bursts); the average skips the start-up burst
  const cur = st.rates.length ? st.rates[st.rates.length - 1].bps : 0, avg = avgRate();
  rows.push(statsRow('Bitrate', cur ? `${fmtRate(cur)}${avg ? ` <em>avg ${fmtRate(avg)}</em>` : ''}` : '', cur ? 'e' : '', 'Data arriving from the provider over the last few seconds, and the average since the picture settled'));
  if (st.netBps) rows.push(statsRow('Download speed', fmtRate(st.netBps), 'm', 'How fast the last HLS segment downloaded'));

  // Buffer ahead of what's showing
  let ahead = 0;
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 0.5 && b.end(i) > video.currentTime) ahead = b.end(i) - video.currentTime;
  rows.push(statsRow('Buffered', b.length ? `${ahead.toFixed(1)} s ahead` : '', b.length ? 'm' : ''));

  // Frames the browser couldn't show in time
  rows.push(q ? statsRow('Dropped frames', `${q.droppedVideoFrames.toLocaleString()} of ${q.totalVideoFrames.toLocaleString()}${q.totalVideoFrames ? ` <em>${(q.droppedVideoFrames / q.totalVideoFrames * 100).toFixed(2)}%</em>` : ''}`, 'm')
    : statsRow('Dropped frames', '', ''));

  // Start-up, reconnects, stalls: this screen's own clocks and counters for this sitting
  rows.push(statsRow('Start-up', st.firstFrameAt ? `${((st.firstFrameAt - st.attemptAt) / 1000).toFixed(1)} s to picture` : 'connecting…', 'm', 'From pressing play to the first moving picture'));
  rows.push(statsRow('Reconnects', String(st.reconnects), 'm', 'Times the stream had to be opened again'));
  rows.push(statsRow('Buffering', `${st.stalls} stall${st.stalls === 1 ? '' : 's'}`, 'm', 'The picture froze for 4 seconds or more'));

  // What kind of stream, and where it's played from
  const from = state.rec ? 'a recording' : state.tsServer ? 'the server’s rewind copy' : state.tsid ? 'live, kept for rewind' : 'live';
  rows.push(statsRow('Stream', `${esc(st.kind || (state.hls ? 'HLS' : 'MPEG-TS'))} <em>${esc(st.engine || '')} · ${from}</em>`, 'm'));

  // The channel copy (one row per channel: several copies of it merged)
  const row = state.current, copies = row.copies || null;
  const copy = copies ? (row._copy || copies[0]) : null;
  rows.push(copies ? statsRow('Channel copy', `${esc(copyLabel(copy))} <em>${copies.indexOf(copy) + 1} of ${copies.length}</em>`, 'm')
    : statsRow('Channel copy', 'the only one', 'm'));

  // Sound: this browser can't play Dolby Digital → it asked the proxy to convert it (whether it did isn't sent back)
  const sc = silentCodec(st.mi);
  const sound = sc ? `This browser can’t play ${esc(codecName(sc) || sc)}: picture only` : state.hls ? 'Not used for HLS channels'
    : AAC_PARAM ? 'Asked for: the proxy converts Dolby Digital to AAC when it’s on' : 'Not needed: this browser plays Dolby Digital';
  rows.push(statsRow('Sound conversion', sound, sc || state.hls || !AAC_PARAM ? 'm' : '', 'Whether the proxy converted this channel’s sound isn’t reported back to the page'));

  // Channel health (history of this channel's copies): shown once there is some
  const health = typeof channelHealthLine === 'function' ? channelHealthLine(row) : '';
  rows.push(statsRow('Channel health', health, health ? 'm' : '', 'From earlier viewing of this channel'));

  box.innerHTML = rows.join('');
}

// Open again on load if it was left open
if (lsGet(STATS_OV_KEY, false) === true) toggleStatsOverlay(true);
