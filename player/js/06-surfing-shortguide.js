// ═════════ CHANNEL UP / DOWN, NUMBERS, OSD ═════════
function channelStep(dir) {
  const list = state.filtered.length ? state.filtered : state.channels;
  if (!list.length) return;
  let pos = state.current ? list.indexOf(state.current) : -1;
  if (pos < 0) pos = dir > 0 ? -1 : 0;
  let next = null;
  for (let i = 1; i <= list.length; i++) {
    const c = list[((pos + dir * i) % list.length + list.length) % list.length];
    if (!isDead(c) && !isEmptySlot(c) && !(c._ev && eventStatus(c).k === 'ended') && !(state.two && state.two.ch === c)) { next = c; break; }
  }
  if (!next) next = list[(pos + dir + list.length) % list.length];
  playChannel(next.idx);
}

let numBuf = '', numTimer = null;
function typeDigit(d) {
  numBuf = (numBuf + d).slice(-5);
  const ch = state.byNum && state.byNum.get(numBuf);
  showOsdText(numBuf, ch ? ch.name : '…', ch ? ch.group : '');
  clearTimeout(numTimer);
  numTimer = setTimeout(() => {
    const target = state.byNum && state.byNum.get(numBuf);
    if (target) playChannel(target.idx); else toast(`No channel #${numBuf}`);
    numBuf = '';
  }, 1500);
}

function showOsd(ch) { showOsdText('#' + ch.num, ch.name, guideNowText(ch) || ch.group); }
function showOsdText(num, name, sub) {
  document.getElementById('osd-num').textContent = num;
  document.getElementById('osd-name').textContent = name;
  document.getElementById('osd-sub').textContent = sub || '';
  const osd = document.getElementById('osd');
  osd.classList.add('show');
  clearTimeout(showOsdText._t);
  showOsdText._t = setTimeout(() => osd.classList.remove('show'), 3000);
}

// Controls: show on mouse move, hide after 3s while playing
function setUiInert(on) {   // faded-out controls take no clicks, no Tab stops and nothing for screen readers (UI-ROADMAP stage 6)
  for (const el of document.querySelectorAll('#player-main .player-controls, #player-main .player-top')) el.inert = on;
}
function showUi() {
  const pm = document.getElementById('player-main');
  pm.classList.add('show-ui');
  setUiInert(false);
  clearTimeout(showUi._t);
  showUi._t = setTimeout(() => {
    const v = document.getElementById('video-el');
    if (!state.current || v.paused) return;               // keep controls up when idle/paused
    if (document.querySelector('.player-controls:hover, .player-controls:focus-within, .player-top:focus-within')) showUi();   // mouse or focus on the controls
    else { pm.classList.remove('show-ui'); setUiInert(true); hideCtrlTip(); }
  }, 3000);
}
document.addEventListener('DOMContentLoaded', () => {
  const pm = document.getElementById('player-main');
  pm.addEventListener('mousemove', showUi);
  document.addEventListener('mousemove', wakeInfo);
  pm.addEventListener('dblclick', goFullscreen);
  pm.addEventListener('focusin', showUi);
  // Tab while the controls are faded: bring them back first, so the next stop can land on them
  document.addEventListener('keydown', e => { if (e.key === 'Tab' && !pm.classList.contains('show-ui') && state.current) showUi(); }, true);
  pm.addEventListener('touchstart', showUi, { passive: true });
  pm.addEventListener('wheel', onVideoWheel, { passive: false });
});

function setVolume(v) {
  lsSet(K.volume, Number(v));
  state.muted = false;
  setBtn('ctrl-mute', 'mute', 'Mute'); syncVolIcon(false);
  const vid = document.getElementById('video-el');
  vid.muted = false;
  vid.volume = v / 100;
  applySound();
}
function toggleMute() {
  state.muted = !state.muted;
  const v = document.getElementById('video-el');
  v.muted = state.muted;
  v.volume = lsGet(K.volume, 80) / 100;
  applySound();
  setBtn('ctrl-mute', state.muted ? 'vol' : 'mute', state.muted ? 'Unmute' : 'Mute'); syncVolIcon(state.muted);
  toast(state.muted ? 'Muted' : 'Sound on', 1200);
}
// Windows fullscreen (whole screen) vs. fill window (whole browser window, menus hidden)
function goFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.getElementById('player-main').requestFullscreen().catch(() => {});
}
function toggleFillWindow(force) {
  const on = typeof force === 'boolean' ? force : !document.body.classList.contains('fill-window');
  document.body.classList.toggle('fill-window', on);
  if (on) toast('Theater · W or Esc to exit', 2500);
  updateModeButtons();
  showUi();
}
// Collapse / expand the category and channel panels (remembered)
const PANEL = { cats: 'hide-cats', chans: 'hide-chans', info: 'hide-info' };
function togglePanel(which, force) {
  const cls = PANEL[which];
  const hide = typeof force === 'boolean' ? force : !document.body.classList.contains(cls);
  document.body.classList.toggle(cls, hide);
  updateModeButtons();
  const panels = lsGet('crumbelton_panels', {});
  panels[which] = hide;
  lsSet('crumbelton_panels', panels);
}
function restorePanels() {
  const panels = lsGet('crumbelton_panels', {});
  togglePanel('cats', !!panels.cats);
  togglePanel('chans', !!panels.chans);
  togglePanel('info', !!panels.info);
  setInfoAuto(!!panels.infoAuto);
}

// Info panel auto-hide: fades out after 5s without mouse movement while a channel plays
function setInfoAuto(on) {
  document.body.classList.toggle('info-auto', on);
  document.getElementById('info-auto-btn').classList.toggle('on', on);
  document.getElementById('info-auto-btn').innerHTML = 'Fade<span class="it-long"> while watching</span>' + (on ? ' ✓' : '');
  document.getElementById('info-auto-btn').setAttribute('aria-pressed', String(on));
  const panels = lsGet('crumbelton_panels', {});
  panels.infoAuto = on;
  lsSet('crumbelton_panels', panels);
  updateModeButtons();
  wakeInfo();
}
function toggleInfoAuto() {
  const on = !document.body.classList.contains('info-auto');
  setInfoAuto(on);
  if (on) toast('Info panel fades away while watching · move the mouse to bring it back', 3500);
}
function wakeInfo() {
  document.body.classList.remove('info-idle');
  clearTimeout(wakeInfo._t);
  wakeInfo._t = setTimeout(() => {
    const v = document.getElementById('video-el');
    if (!state.current || v.paused) return;
    if (document.querySelector('.preview-panel:hover')) { wakeInfo(); return; }
    document.body.classList.add('info-idle');
  }, 5000);
}

document.addEventListener('fullscreenchange', () => {
  const fs = !!document.fullscreenElement;
  setBtn('ctrl-fs', fs ? 'fsx' : 'fs', fs ? 'Exit fullscreen' : 'Fullscreen');
  document.getElementById('ctrl-fs').classList.toggle('on', fs);
  showUi();
});

document.addEventListener('keydown', e => {
  if (document.getElementById('app').style.display !== 'flex') return;
  const k = e.key;
  const modalOpen = document.getElementById('modal-back').classList.contains('open');
  const guideOpen = document.getElementById('guide').classList.contains('open');
  const back = k === 'Escape' || k === 'GoBack' || k === 'BrowserBack';
  if (back && closeSmallPops()) { e.preventDefault(); return; }
  if (back && menusOpen()) { e.preventDefault(); const wasAcct = document.getElementById('acct-menu').classList.contains('open'); closeAcctMenu(); closeLayoutPop(); (wasAcct ? document.getElementById('acct-btn') : document.getElementById('ctrl-layout')).focus(); return; }
  if (back && modalOpen) { e.preventDefault(); closeModal(); return; }
  if (back && guideOpen) { e.preventDefault(); closeGuide(); return; }
  if (back && homeOpen()) { e.preventDefault(); closeHome(); return; }
  if (modalOpen) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.altKey && /^[1-9]$/.test(k)) { e.preventDefault(); playFav(Number(k)); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // A kid's profile: typing letters searches (a child at the keyboard shouldn't start channels or open menus)
  if (/^[a-z]$/i.test(k) && kidLimited()) {
    e.preventDefault(); e.stopImmediatePropagation();
    const box = document.getElementById(guideOpen ? 'g-find' : 'search-input');
    box.focus(); box.value += k; box.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  if (guideOpen && gpOn() && e.target.closest && e.target.closest('#category-list')) {
    const item = e.target.closest('.category-item, .cat-group');
    if (item && handleListKey(e, item)) return;
  }
  if (guideOpen) {
    if (k === 'g' || k === 'G') closeGuide();
    else if (k === 'Enter' && e.target.classList.contains('g-ch')) e.target.click();
    else if (k === 'ArrowRight' && !e.target.closest('.g-ch')) { e.preventDefault(); guideScroll(1); }
    else if (k === 'ArrowLeft' && !e.target.closest('.g-ch')) { e.preventDefault(); guideScroll(-1); }
    else if ((k === 'ArrowDown' || k === 'ArrowUp') && e.target.classList.contains('g-ch')) {
      e.preventDefault();
      const row = e.target.parentNode[k === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling'];
      const cell = row && row.querySelector('.g-ch'); if (cell) cell.focus();
    }
    return;
  }

  if (homeOpen() && homeKey(e)) return;
  // Moving around the lists with arrow keys (keyboard, TV remote)
  const item = e.target.closest ? e.target.closest('.channel-item, .category-item, .cat-group, .next-ch') : null;
  if (item && handleListKey(e, item)) return;

  if (k === 'ArrowUp' || k === 'PageUp')     { e.preventDefault(); channelStep(-1); }
  else if (k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); channelStep(1); }
  else if (k === 'ArrowLeft') { if (focusList('channel')) e.preventDefault(); }
  else if (k === 'ArrowRight') { const t = document.querySelector('.next-ch[tabindex]'); if (t) { e.preventDefault(); t.focus(); } }
  else if (k === 'Backspace' || k === 'GoBack' || k === 'BrowserBack') { e.preventDefault(); lastChannel(); }
  else if (/^[0-9]$/.test(k)) typeDigit(k);
  else if (k === '/') { e.preventDefault(); document.getElementById('search-input').focus(); }
  else if (k === '?') openKeys();
  else if (k === 'g' || k === 'G') openGuide();
  else if (k === 'o' || k === 'O') toggleHome();
  else if (k === 'p' || k === 'P') togglePip();
  else if (k === 'v' || k === 'V') cycleViewMode();
  else if (k === 'h' || k === 'H') { if (getHome()) selectCategory('home'); else openHomePicker(); }
  else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 'c' || k === 'C') toggleCaptions();
  else if ((k === ' ' && tag !== 'BUTTON') || k === 'k' || k === 'K' || k === 'MediaPlayPause') { e.preventDefault(); togglePause(); }
  else if (k === 'J') skipBy(-60);
  else if (k === 'L') skipBy(60);
  else if (k === 'j' || k === 'MediaRewind') skipBy(-10);
  else if (k === 'l' || k === 'MediaFastForward') skipBy(10);
  else if (k === 'End') { e.preventDefault(); goLive(); }
  else if (k === 'Home' && startOverBack()) { e.preventDefault(); startOver(); }
  else if ((k === 'r' || k === 'R') && !state.rec) toggleRecordNow();
  else if (k === 'f' || k === 'F') goFullscreen();
  else if (k === 'w' || k === 'W') toggleFillWindow();
  else if (k === '[') togglePanel('cats');
  else if (k === ']') togglePanel('chans');
  else if (k === '\\') togglePanel('info');
  else if (k === 's' || k === 'S') toggleCurrentFav();
  else if (k === 'i' || k === 'I') { if (state.current) showOsd(state.current); }
  else if (k === 'd' || k === 'D') toggleStatsOverlay();
  else if ((k === 'a' || k === 'A') && state.two) soundToggle();
  else if (k === 'Escape') {
    if (state.pickSecond) { cancelPickSecond(); return; }
    if (document.fullscreenElement) return;                       // browser exits fullscreen itself
    if (document.body.classList.contains('fill-window')) { toggleFillWindow(false); return; }
    stopStream();
  }
});

// ═════════ TV GUIDE (Xtream "short EPG") ═════════
const guideCache = new Map();   // stream id → { at, list }
function b64(s) {
  try { return decodeURIComponent(escape(atob(s))); } catch { return s || ''; }
}
async function fetchGuide(ch) {
  if (state.mode !== 'xtream' || !state.server || !ch.sid) return null;
  const hit = guideCache.get(ch.sid);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.list;
  const api = `${state.server}/player_api.php?username=${encodeURIComponent(state.user)}&password=${encodeURIComponent(state.pass)}` +
    `&action=get_short_epg&stream_id=${ch.sid}&limit=12`;   // Now, Next and Later today
  try {
    const res = await pfetch(`${PROXY}/fetch?url=${encodeURIComponent(api)}`);
    if (!res.ok) throw 0;
    const data = await res.json();
    const list = (data.epg_listings || []).map(p => ({
      ...titleAndTags(b64(p.title).trim()),
      desc: b64(p.description || '').trim().slice(0, 600),
      start: Number(p.start_timestamp) * 1000,
      end: Number(p.stop_timestamp) * 1000,
    })).filter(p => p.title && p.end > Date.now()).sort((a, b) => a.start - b.start);
    guideCache.set(ch.sid, { at: Date.now(), list });
    return list;
  } catch {
    guideCache.set(ch.sid, { at: Date.now(), list: [] });
    return [];
  }
}
function guideNow(ch) {
  const list = ch && epgList(ch);
  if (!list) return null;
  const t = Date.now() / 1000;
  const p = list.find(x => x[0] <= t && x[1] > t);
  return p ? { start: p[0] * 1000, end: p[1] * 1000, title: p[2], tags: p[3] } : null;
}
function guideNowText(ch) { const p = guideNow(ch); return p ? `On now: ${p.title}` : ''; }
// Under a channel name: what's on, and a thin bar showing how far into it we are
function epgHtml(ch) {
  const p = guideNow(ch);
  if (!p) return '';
  const pct = Math.max(2, Math.min(100, Math.round((Date.now() - p.start) / (p.end - p.start) * 100)));
  const left = Math.max(1, Math.round((p.end - Date.now()) / 60e3));
  return `<span class="ep-t" title="On now: ${esc(p.title)} · ${fmtTime(p.start)}–${fmtTime(p.end)} · ${left} min left">${titleHtml(p.title, p.tags)}</span>` +
    `<span class="ep-prog"><span class="ep-bar" title="${left} min left"><i style="width:${pct}%"></i></span><span class="ep-left">${left} min left</span></span>`;
}
function fmtTime(ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function metaLine(ch) { const p = guideNow(ch); return p ? p.title : ch.group || ''; }   // the LIVE pill says live
// The show line over the picture moves on to the next show, as the top bar does (it kept the show the channel started
// in; regression run 2026-12-18). Only while it plays normally: connecting, reconnecting and error lines stay.
function refreshMetaLine() {
  const ch = state.current;
  if (!ch || state.rec || state.retry !== 0 || !document.getElementById('status-text-sm').textContent.startsWith('Streaming')) return;
  const el = document.getElementById('playing-meta'), t = metaLine(ch);
  if (el.textContent !== t) el.textContent = t;
}
setInterval(refreshMetaLine, 30000);

async function loadGuide(ch) {
  if (!inFullGuide(ch)) { renderGuide(ch, true); await fetchGuide(ch); }
  else if (state.mode === 'xtream') fetchGuide(ch).then(() => { if (state.current === ch) renderGuide(ch); });   // for the description
  if (state.current === ch) {
    renderGuide(ch);
    updateTopNow();
    if (state.retry === 0 && document.getElementById('status-text-sm').textContent.startsWith('Streaming'))
      document.getElementById('playing-meta').textContent = metaLine(ch);
  }
}
// The show's description: from the provider's short guide, or from the full guide (the proxy keeps
// them and sends one channel's at a time: descsFor)
function showDesc(ch, startMs) {
  const hit = ch && ch.sid && guideCache.get(ch.sid);
  const p = hit && hit.list.find(x => Math.abs(x.start - startMs) < 60000);
  if (p && p.desc) return p.desc;
  const d = descCache.get(descKey(ch));
  return (d && d.map && d.map.get(Math.round(startMs / 1000))) || '';   // (still loading: no map yet)
}
const descCache = new Map();   // guide + tvg-id → { at, map: start (s) → text } or { pending }
// Keyed by the guide too: another login's guide can use the same tvg-ids (and an answer still on its way
// for the old one lands under the old key). Cleared on Disconnect.
const descKey = ch => ch && ch.tvgId ? xmltvUrl() + '\n' + ch.tvgId : '';
function descsFor(ch) {
  if (!ch || !ch.tvgId || !inFullGuide(ch) || !xmltvUrl()) return Promise.resolve(null);
  const key = descKey(ch);
  const hit = descCache.get(key);
  if (hit && hit.pending) return hit.pending;
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return Promise.resolve(hit);
  const pending = pfetch(`${PROXY}/epg/desc?url=${encodeURIComponent(xmltvUrl())}&id=${encodeURIComponent(ch.tvgId)}`)
    .then(r => r.ok ? r.json() : [])
    .catch(() => [])
    .then(list => { const v = { at: Date.now(), map: new Map((Array.isArray(list) ? list : []).map(x => [x[0], x[1]])) }; descCache.set(key, v); return v; });
  descCache.set(key, { pending });
  while (descCache.size > 200) descCache.delete(descCache.keys().next().value);
  return pending;
}
function renderGuide(ch, loading) {
  const now = document.getElementById('guide-now'), time = document.getElementById('guide-now-time');
  const fill = document.getElementById('guide-fill'), next = document.getElementById('guide-next');
  const descEl = document.getElementById('guide-desc');
  descEl.textContent = ''; descEl.title = '';
  if (ch && ch.tvgId && !descCache.has(descKey(ch)) && inFullGuide(ch)) descsFor(ch).then(() => { if (state.current === ch) renderGuide(ch); });
  document.getElementById('pt-today').hidden = true;   // shown again below when there is a list
  if (!ch) { now.textContent = '—'; time.textContent = ''; fill.style.width = '0'; next.textContent = ''; return; }
  if (state.mode !== 'xtream' && !inFullGuide(ch) && !ch._ev) { now.textContent = 'No guide for this playlist'; time.textContent = ''; fill.style.width = '0'; next.textContent = ''; return; }
  if (loading) { now.textContent = 'Loading guide...'; time.textContent = ''; fill.style.width = '0'; next.textContent = ''; return; }
  const list = (epgList(ch) || []).map(p => ({ start: p[0] * 1000, end: p[1] * 1000, title: p[2], tags: p[3] }));
  const t = Date.now();
  const cur = list.find(p => p.start <= t && p.end > t);
  const upcoming = list.find(p => p.start > t);
  if (!cur && ch._ev) {
    const ev = eventStatus(ch);
    now.textContent = eventTitle(ch);
    time.textContent = `${ev.k === 'live' ? 'Started' : ev.k === 'ended' ? 'Started' : 'Starts'} ${fmtDay(ch._ev.start)} · ${ev.label}`;
    fill.style.width = '0';
  } else if (!cur) {
    now.textContent = 'No guide info for this channel';
    time.textContent = ''; fill.style.width = '0';
  } else {
    now.innerHTML = titleHtml(cur.title, cur.tags);
    const left = Math.max(0, Math.round((cur.end - t) / 60000));
    time.textContent = `${fmtTime(cur.start)} – ${fmtTime(cur.end)} · ${left} min left`;
    fill.style.width = Math.min(100, (t - cur.start) / (cur.end - cur.start) * 100) + '%';
    const d = showDesc(ch, cur.start);
    descEl.textContent = d; descEl.title = d;
  }
  const later = laterToday(ch);
  next.innerHTML = upcoming ? `<span class="gn-t" title="${esc(upcoming.title)}">Next: <b>${titleHtml(upcoming.title, upcoming.tags)}</b> · ${fmtTime(upcoming.start)}</span>` + remindBtn(ch, upcoming.start / 1000) + recNextBtn(ch, upcoming.start / 1000)
    + (later.length ? `<button class="today-btn" data-click="stop:toggleToday()" aria-expanded="${todayOpen()}">Later today <span>${later.length}</span></button>` : '') : '';
  const pt = document.getElementById('pt-today');
  pt.hidden = !later.length;
  document.getElementById('pt-today-n').textContent = later.length || '';
  if (todayOpen()) renderToday();
}

// ── Later today: the rest of today's shows on this channel, each with a bell and a record button ──
function laterToday(ch) {
  const t = Date.now() / 1000, mid = new Date(); mid.setHours(24, 0, 0, 0);
  const end = Math.max(mid.getTime() / 1000, t + 3 * 3600);   // late in the evening: at least the next 3 hours
  return (epgList(ch) || []).filter(p => p[0] > t && p[0] < end).slice(1, 13);   // (the first is the Next line)
}
const todayOpen = () => document.getElementById('today-pop').classList.contains('open');
// From the button over the top of the video: the list opens below it
function toggleTodayTop(btn) { toggleToday(undefined, btn); }
function toggleToday(force, anchor) {
  const pop = document.getElementById('today-pop');
  const open = force === undefined ? !pop.classList.contains('open') : force;
  pop.classList.toggle('open', open);
  document.querySelectorAll('.today-btn').forEach(b => b.setAttribute('aria-expanded', String(open)));
  if (!open) return;
  renderToday();
  const b = anchor || document.querySelector('#guide-next .today-btn') || document.getElementById('guide-next');
  const r = b.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  pop.style.left = Math.max(8, Math.min(r.left / z, window.innerWidth / z - pop.offsetWidth - 8)) + 'px';
  if (anchor) { pop.style.top = (r.bottom / z + 8) + 'px'; pop.style.bottom = ''; }   // below the top button
  else { pop.style.bottom = (window.innerHeight / z - r.top / z + 8) + 'px'; pop.style.top = ''; }   // above the Next line
  const f = pop.querySelector('button'); if (f) f.focus();
}
function renderToday() {
  const ch = state.current, pop = document.getElementById('today-pop');
  const list = ch ? laterToday(ch) : [];
  if (!list.length) { toggleToday(false); return; }
  if (ch.tvgId && !descCache.has(descKey(ch)) && inFullGuide(ch)) descsFor(ch).then(() => { if (todayOpen()) renderToday(); });
  pop.innerHTML = `<div class="tp-head">Later today · ${esc(ch.name)}</div>` + list.map(p => {
    const rem = hasReminder(ch, p[0]), rec = !!recFor(ch, p[0]);
    const d = showDesc(ch, p[0] * 1000);
    return `<div class="tp-row"><span class="tp-time">${fmtTime(p[0] * 1000)}</span><span class="tp-title" title="${esc(d || p[2])}">${titleHtml(p[2], p[3])}${d ? `<small class="tp-desc">${esc(d)}</small>` : ''}</span>
      <button class="remind-btn${rem ? ' on' : ''}" data-s="${p[0]}" data-click="stop:todayRemind(this.dataset.s)" title="${rem ? 'Cancel the reminder' : 'Remind me when it starts'}" aria-pressed="${rem}">${ic('bell')}</button>
      <button class="remind-btn rec-btn${rec ? ' on' : ''}" data-s="${p[0]}" data-click="stop:todayRecord(this.dataset.s)" title="${rec ? 'Cancel the recording' : 'Record it'}" aria-pressed="${rec}">${ic('rec')}</button></div>`;
  }).join('');
}
function todayRemind(s) {
  const ch = state.current, p = ch && (epgList(ch) || []).find(x => x[0] === Number(s));
  if (p) toggleReminder(ch, p[0], p[1], p[2]);
}
async function todayRecord(s) {
  const ch = state.current;
  if (ch) await toggleRecordShow(ch.idx, Number(s));
  if (todayOpen()) renderToday();
}
document.addEventListener('click', e => { if (todayOpen() && !e.target.closest('#today-pop, .today-btn')) toggleToday(false); });

// ── Subtitles: shown when the stream carries them (captions in HLS streams; plain TS streams have none here) ──
const CC_KEY = 'crumbelton_cc';
function ccTracks() { return [...document.getElementById('video-el').textTracks].filter(t => t.kind === 'captions' || t.kind === 'subtitles'); }
function updateCaptions() {
  const tracks = ccTracks(), on = !!lsGet(CC_KEY, false), b = document.getElementById('ctrl-cc');
  b.hidden = !tracks.length;
  tracks.forEach((t, i) => { t.mode = on && i === 0 ? 'showing' : 'hidden'; });
  b.classList.toggle('on', on && tracks.length > 0);
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Subtitles on · click to turn off (C)' : 'Subtitles (C)';
}
function toggleCaptions() {
  if (!ccTracks().length) { toast('No subtitles on this channel', 2000); return; }
  lsSet(CC_KEY, !lsGet(CC_KEY, false));
  updateCaptions();
  toast(lsGet(CC_KEY, false) ? 'Subtitles on' : 'Subtitles off', 1500);
}
{ const tt = document.getElementById('video-el').textTracks; tt.addEventListener('addtrack', updateCaptions); tt.addEventListener('removetrack', updateCaptions); }
// Keep the guide current (progress bar, programme changes)
setInterval(() => {
  const ch = state.current;
  if (!ch) return;
  if (inFullGuide(ch)) { renderGuide(ch); return; }
  const hit = guideCache.get(ch.sid);
  if (hit && hit.list.length && hit.list[0].end < Date.now()) guideCache.delete(ch.sid);
  if (!guideCache.has(ch.sid)) loadGuide(ch); else renderGuide(ch);
}, 30000);

// Show "On now" under a channel when you hover it for a moment
let hoverTimer = null;
function hoverGuide(row) {
  if (state.mode !== 'xtream') return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(async () => {
    const ch = state.channels[Number(row.dataset.idx)];
    if (!ch || !ch.sid || inFullGuide(ch)) return;
    await fetchGuide(ch);
    const el = row.querySelector('.channel-epg');
    if (el && row.isConnected) el.innerHTML = epgHtml(ch);
  }, 500);
}


// ═════════ STREAMS ALLOWED PER SERVICE ═════════
function streamsText(p) {
  const n = Math.max(0, Math.round(Number(p.maxStreams ?? 2) || 0));   // a number, whatever the synced copy holds
  return n ? `${n} stream${n === 1 ? '' : 's'} at a time` : 'no stream limit';
}
function currentProfileIndex() { return getProfiles().findIndex(p => profileKeyOf(p) === state.profileKey); }
function editProfile(i) {
  if (!me.manage) { toast('Only an admin can change the streams allowed or saved logins', 3500); return; }
  const p = getProfiles()[i];
  if (!p) { toast('This connection isn’t a saved profile'); return; }
  openModal(`<h3>${ic('edit')} ${esc(p.name)}</h3>
    <p>${loginKind(p)}</p>
    ${isUpload(p) ? `<button class="ep-upload" data-click="replaceUpload(${i})">Upload a newer file</button>` : ''}
    <label for="ep-name">Name</label>
    <input id="ep-name" value="${esc(p.name)}" autocomplete="off">
    <label for="ep-max">Streams allowed at the same time (0 = no limit)</label>
    <input id="ep-max" type="number" min="0" max="20" value="${Math.max(0, Math.round(Number(p.maxStreams ?? 2) || 0))}"
           data-keydown="enter:saveProfileEdit(${i})">
    <p style="margin-top:10px">Counted across every browser, TV and phone using this proxy. When all are in use,
       a new channel shows a clear message instead of stalling.</p>
    <div class="modal-actions">
      <button data-click="closeModal()">Cancel</button>
      <button class="primary" data-click="saveProfileEdit(${i})">Save</button>
    </div>`);
  setTimeout(() => document.getElementById('ep-max').select(), 30);
}
function saveProfileEdit(i) {
  const ps = getProfiles();
  const p = ps[i];
  if (!p) return closeModal();
  p.name = document.getElementById('ep-name').value.trim() || p.name;
  p.maxStreams = Math.max(0, Math.min(20, Number(document.getElementById('ep-max').value) || 0));
  saveProfiles(ps);
  const acct = profileKeyOf(p) === state.profileKey && (state.current || state.channels[0]) ? (state.current || state.channels[0]).url
             : p.mode === 'xtream' ? `${p.url}/live/${p.user}/x/1.ts` : '';
  if (acct) pfetch(`${PROXY}/streams/limit?url=${encodeURIComponent(acct)}&max=${p.maxStreams}`, { method: 'POST' })
    .then(r => { if (!r.ok) toast('The proxy didn’t accept the new number', 3500); refreshStreams(); }).catch(() => {});
  if (profileKeyOf(p) === state.profileKey) { state.maxStreams = p.maxStreams; state.profileName = p.name; refreshStreams(); }
  closeModal();
  renderProfiles();
  toast(`${p.name}: ${streamsText(p)}`);
}
// "Streams 1 / 2" in the top bar
async function refreshStreams() {
  const pill = document.getElementById('streams-pill');
  const ch = state.current || state.channels[0];
  if (!ch || document.getElementById('app').style.display !== 'flex') return;
  try {
    const r = await pfetch(`${PROXY}/streams?url=${encodeURIComponent(ch.url)}`);
    const d = await r.json(), inUse = d.inUse;
    if (typeof d.max === 'number') state.maxStreams = d.max;   // the proxy keeps it (set by an admin)
    const max = state.maxStreams ?? 2;
    pill.textContent = max ? `${inUse}/${max}` : `${inUse}`;
    pill.title = max ? `${inUse} of ${max} streams in use on this account, across every screen` : `${inUse} streams in use (no limit set)`;
    pill.classList.toggle('full', !!max && inUse >= max);
    const v = document.getElementById('acct-streams-val');
    if (v) v.textContent = max ? `${inUse} of ${max} in use` : `${inUse} in use · no limit`;
  } catch { pill.textContent = '–'; }
}
setInterval(refreshStreams, 10000);

// ═════════ CONTROL TOOLTIPS ═════════
// (UI-ROADMAP stage 6) The player's buttons show a styled tip with the shortcut as a key ("Pause  Space"), on hover after a
// moment or at once on keyboard focus. Each control's `title` property is redirected to data-tip (no title attribute, so the
// browser's own tooltip doesn't show as well); code and tests read and set `.title` as before. A button with no text or
// aria-label gets the tip's words as its name.
const TIP_SEL = '.player-controls [title], .player-top [title]';
let tipTimer = null, tipEl = null;
function tipParts(t) {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(t || '');
  return m ? { label: m[1], keys: m[2] } : { label: t || '', keys: '' };
}
function tipName(el) {
  if (el.dataset.tipName || (!el.textContent.trim() && !el.hasAttribute('aria-label'))) {
    el.dataset.tipName = '1';
    el.setAttribute('aria-label', tipParts(el.dataset.tip).label);
  }
}
function tipify(el) {
  if (el._tip) return;
  el._tip = true;
  el.dataset.tip = el.getAttribute('title') || '';
  el.removeAttribute('title');
  Object.defineProperty(el, 'title', {
    configurable: true,
    get() { return this.dataset.tip || ''; },
    set(v) { this.dataset.tip = String(v); tipName(this); if (tipEl === this) showCtrlTip(this); },
  });
  tipName(el);
}
function tipifyAll() { document.querySelectorAll(TIP_SEL).forEach(tipify); }
tipifyAll();
function showCtrlTip(el) {
  const tip = document.getElementById('ctrl-tip');
  const text = el.dataset.tip;
  if (!tip || !el.isConnected || !text) return;
  const { label, keys } = tipParts(text);
  tip.innerHTML = esc(label) + (keys ? keys.split(/;\s*/).map(k => ` <kbd>${esc(k)}</kbd>`).join('') : '');
  tip.classList.add('open');
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const below = r.top / z < h + 16;
  tip.style.left = Math.max(6, Math.min((r.left + r.width / 2) / z - w / 2, window.innerWidth / z - w - 6)) + 'px';
  tip.style.top = (below ? r.bottom / z + 8 : r.top / z - h - 8) + 'px';
  tipEl = el;
}
function hideCtrlTip() {
  clearTimeout(tipTimer);
  const tip = document.getElementById('ctrl-tip');
  if (tip) tip.classList.remove('open');
  tipEl = null;
}
const tipTarget = t => t.closest && t.closest('.player-controls [data-tip], .player-top [data-tip]');
document.addEventListener('mouseover', e => {
  const el = tipTarget(e.target);
  if (el && el === tipEl) return;
  hideCtrlTip();
  if (!el) return;
  tipEl = el;
  tipTimer = setTimeout(() => { if (tipEl === el) showCtrlTip(el); }, 350);
});
document.addEventListener('focusin', e => {
  const el = tipTarget(e.target);
  hideCtrlTip();
  if (el && el.matches(':focus-visible')) showCtrlTip(el);
});
document.addEventListener('focusout', hideCtrlTip);
document.addEventListener('mousedown', hideCtrlTip, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && tipEl) hideCtrlTip(); }, true);
