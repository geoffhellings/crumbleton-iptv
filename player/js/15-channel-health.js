// ═════════ CHANNEL HEALTH ═════════
// (ROADMAP stage 5) A sitting is one copy of a channel, from pressing play until you leave it, it fails for good, or
// another copy takes over. When it ends the player sends the proxy a short summary: time to picture, stalls,
// reconnects, whether it failed, picture height, average bitrate, how long it played. Only the channel key goes with
// it (host + stream id; for any other link a hash of it): never a link. The proxy keeps the household's history
// (health.js, shared by every profile) and gives back a score per copy. Here it orders a merged channel's copies
// (Settings → Channel health → Pick copies by), shows in the statistics overlay, the copies dialog and Settings.
// Nothing here opens a stream: only what someone watches is measured. A stream-limit refusal, a screen still waiting
// for a free stream, or a kid profile's refusal says nothing about the channel and isn't sent.
const COPY_BY_KEY = 'crumbelton_copy_by';   // per browser: picture | reliable | balanced
const HEALTH_NEUTRAL = 75;                  // a copy nobody has watched yet: between a clean and a troubled one
let sitting = null;
const healthHashes = new Map();             // link → 'h:' + hash, for links that aren't host + stream id

/** The key a copy's health is kept under: its channel key, or a hash of a whole link (null until the hash is ready). */
function healthKeyOf(c) {
  const k = c && (c._key || chKey(c));
  if (!k) return null;
  if (!/^https?:\/\//i.test(k)) return k;
  if (healthHashes.has(k)) return healthHashes.get(k);
  healthHashes.set(k, null);
  if (window.crypto && crypto.subtle) {
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)).then(b => {
      healthHashes.set(k, 'h:' + [...new Uint8Array(b)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join(''));
    }).catch(() => {});
  }
  return null;
}
/** Plain M3U links are kept under a hash: have them all ready before the list is ordered by load time (3 s at most) */
async function hashesReady() {
  if (!Object.keys(state.health || {}).some(k => k.startsWith('h:'))) return;
  for (const row of state.channels || []) for (const c of row.copies || [row]) healthKeyOf(c);
  for (let i = 0; i < 30 && [...healthHashes.values()].includes(null); i++) await new Promise(r => setTimeout(r, 100));
}
function healthOf(c) { const k = healthKeyOf(c); return (k && state.health && state.health[k]) || null; }
function healthWord(h) { return !h ? '' : h.score >= 85 ? 'Good' : h.score >= 60 ? 'Some trouble' : 'Unreliable'; }
/** Where the trouble seems to come from, by how many screens saw it */
function healthWhere(h) {
  if (!h || !h.troubledScreens) return '';
  if (h.troubledScreens >= 2) return 'trouble seen on several screens: likely the provider';
  return h.screens >= 2 ? 'trouble seen on one screen only: maybe that screen or its network' : 'seen on one screen so far';
}
/** One line for the statistics overlay: the copy playing now */
function channelHealthLine(row) {
  const copy = row && row.copies ? (row.copies.find(v => v._key === row._copy) || row) : row;
  const h = healthOf(copy);
  if (!h) return '';
  const parts = [`<b>${healthWord(h)}</b> ${h.score}/100`, `${h.sittings} sitting${h.sittings === 1 ? '' : 's'}`];
  if (h.fails) parts.push(`${h.fails} failed`);
  if (h.troublePerHour) parts.push(`${h.troublePerHour} stalls or reconnects an hour`);
  const where = healthWhere(h);
  return parts.join(' · ') + (where ? ` <em>${esc(where)}</em>` : '');
}

/** A copy's health for the copies dialog */
function copyHealthTag(c) {
  const h = healthOf(c);
  return h ? `<span class="copy-h s-${h.score >= 85 ? 'good' : h.score >= 60 ? 'some' : 'bad'}" title="${esc(h.sittings + ' sittings' + (h.fails ? ', ' + h.fails + ' failed' : ''))}">${healthWord(h)}</span>` : '';
}

// ── Sittings ──
function sittingStart(ch) {
  sittingEnd('left');
  const copy = ch.copies ? (ch.copies.find(v => v._key === ch._copy) || ch) : ch;
  healthKeyOf(copy);   // a link's hash is ready long before the sitting ends
  sitting = { row: ch, copy, t0: Date.now(), firstAt: 0, stalls: 0, reconnects: 0, height: 0, kbps: 0 };
}
function sittingPicture() { if (sitting && !sitting.firstAt) sitting.firstAt = Date.now(); }
function sittingNote(what) { if (sitting && sitting.firstAt && !state.tsServer) sitting[what]++; }   // rewound: the server's copy, not the channel
/** how: 'left' (stopped, changed channel, closed the page), 'failed' (gave up or switched copy), 'skip' (send nothing) */
function sittingEnd(how) {
  const s = sitting;
  sitting = null;
  if (!s || how === 'skip') return;
  // Left while the stream limit or the server itself held it up: says nothing about the channel
  if (!s.firstAt && s.heldUp) return;
  const st = state.stats, video = document.getElementById('video-el');
  if (st && st.ch === s.row) {
    const mi = st.mi || {}, lv = st.level || {};
    s.height = mi.height || lv.height || (video && video.videoHeight) || 0;
    s.kbps = Math.round((avgRate() || (st.rates.length ? st.rates[st.rates.length - 1].bps : 0)) / 1000);
  }
  const waited = Date.now() - s.t0;
  // 'nodata': the provider answered but sent nothing. It can be the account's limit, so it counts as a wait, not a failure
  const failed = how === 'failed' || (how !== 'nodata' && !s.firstAt && waited >= 20000);
  if (!failed && !s.firstAt && waited < 8000) return;   // flicked past before the picture came: nothing learned
  const key = healthKeyOf(s.copy);
  if (!key) return;
  const body = { key, failed, startMs: s.firstAt ? s.firstAt - s.t0 : null, watchedSecs: s.firstAt ? Math.round((Date.now() - s.firstAt) / 1000) : 0,
                 stalls: s.stalls, reconnects: s.reconnects, height: s.height, kbps: s.kbps };
  if (!failed && !s.firstAt) body.gaveUpMs = waited;
  fetch(`${PROXY}/channel-health`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.ok ? r.json() : null)
    .then(d => { if (d && d.health) (state.health || (state.health = {}))[d.key] = d.health; refreshSpeedRow(s.row); })
    .catch(() => {});
}
/** A reason for giving up that says nothing about the channel */
function notChannelsFault(why) {
  return /limit|another screen|connection to CRUMBELTON/i.test(why || '') || (/HTTP 403/.test(why || '') && typeof kidLimited === 'function' && kidLimited());
}
function sittingHeldUp(why) { if (sitting && !sitting.firstAt && notChannelsFault(why) && !NO_DATA.test(why)) sitting.heldUp = true; }
const NO_DATA = /^No data from the provider/;
window.addEventListener('pagehide', () => sittingEnd('left'));

// ── Copy order ──
function copyBy() { const v = lsGet(COPY_BY_KEY, 'picture'); return ['picture', 'reliable', 'balanced'].includes(v) ? v : 'picture'; }
function copyReliability(c) { const h = healthOf(c); return h ? h.score : HEALTH_NEUTRAL; }
/** A merged channel's copies in the order they're tried: best picture (as before), most reliable, or both weighed */
function orderCopies(copies) {
  const by = copyBy(), list = copies.slice();
  if (by === 'reliable') return list.sort((a, b) => copyReliability(b) - copyReliability(a) || copyRank(b) - copyRank(a));
  if (by === 'balanced') {
    // 25 points of reliability weigh as much as one step of picture (HD → Full HD)
    const w = c => copyRank(c) + (copyReliability(c) - HEALTH_NEUTRAL) / 25;
    return list.sort((a, b) => w(b) - w(a));
  }
  return list.sort((a, b) => copyRank(b) - copyRank(a));
}
/** After new health figures or a new choice: re-order every merged channel; a copy picked on this screen still wins */
function reorderAllCopies() {
  const prefs = lsGet(COPY_PREF, {});
  let changed = false;
  for (const row of state.channels || []) {
    if (!row.copies) continue;
    const before = row.copies.map(v => v._key).join('\n');
    row.copies = orderCopies(row.copies);
    if (row.copies.map(v => v._key).join('\n') !== before) changed = true;
    if (row !== state.current && !prefs[chKey(row)] && row._copy !== row.copies[0]._key) { applyCopy(row, row.copies[0]); changed = true; }
  }
  if (changed) applyFilter(true);
}
function setCopyBy(v) {
  lsSet(COPY_BY_KEY, v);
  reorderAllCopies();
  renderSetHealth();
}
/** The household's figures: once when the channels load, and when Settings opens */
async function loadHealth() {
  try {
    const r = await fetch(`${PROXY}/channel-health`);
    if (!r.ok) return;
    const d = await r.json();
    state.health = d.channels || {};
    state.healthCanResetAll = !!d.canResetAll;
    if (copyBy() !== 'picture') reorderAllCopies();
    await hashesReady();
    speedSnap = null;
    if (state.channels && state.channels.length) applyFilter(true);   // load times on the rows
  } catch {}
}

// ── Load times in the channel list ──
// From the same history: how long the last few openings took. One slow start often isn't repeated (the provider may only
// start a channel once someone opens it), so the words say what happened, a single opening moves a channel only a
// little in "Fastest first", and only channels that didn't load twice in a row can be hidden (never deleted).
const HIDE_FAIL_KEY = 'crumbelton_hide_failing';   // per browser
const FAIL_FORGET = 7 * 864e5;                     // then it gets another chance
const LOAD_GUESS = 4000;                           // a channel nobody has opened yet
let speedSnap = null;   // the figures the list was last ordered by: rows don't jump while you surf, only when a list opens
function speedFigures() { return speedSnap || (speedSnap = Object.assign({}, state.health || {})); }
function playingCopyOf(ch) { return ch.copies ? ch.copies.find(v => v._key === ch._copy) || ch.copies[0] : ch; }
function secs(ms) { return Math.max(1, Math.round(ms / 1000)); }
/** { text, tip, kind: quick | slow | none } or null when nobody has opened it */
function loadTimeOf(ch) {
  const h = healthOf(playingCopyOf(ch));
  if (!h) return null;
  if (h.noLoadRow) return { kind: 'none', text: 'didn’t load', tip: h.noLoadRow > 1 ? `No picture the last ${h.noLoadRow} times` : 'No picture last time; it may work now' };
  if (!h.loads) return null;
  const a = secs(h.loadMin), b = secs(h.loadMax), kind = h.loadMs >= 10000 ? 'slow' : 'quick';
  if (h.loads === 1) return h.gaveUp ? { kind, text: `${b}+ s`, tip: `Still loading after ${b} seconds last time` }
    : { kind, text: `${b} s`, tip: `Took ${b} seconds to load the one time it was opened` };
  return { kind, text: `${b - a <= 1 ? '~' + b : a + '–' + b} s`, tip: `The last ${h.loads} times it took ${a === b ? b : a + ' to ' + b} seconds to load` };
}
function rowEpgHtml(ch) {
  const h = epgHtml(ch), s = loadTimeOf(ch);
  if (!s) return h;
  const tag = `<span class="ch-load l-${s.kind}" title="${esc(s.tip)}">${s.kind === 'none' ? '' : ic('recent')}${s.text}</span>`;
  return h ? h.replace(/<\/span>$/, tag + '</span>') : `<span class="ep-prog">${tag}</span>`;
}
function refreshSpeedRow(ch) {
  const el = ch && document.querySelector(`#channel-list .channel-item[data-idx="${ch.idx}"] .channel-epg:not(.hit)`);
  if (el) el.innerHTML = rowEpgHtml(ch);
}
/** For "Fastest first": the usual load time, leaning on a middling guess until it has been opened a few times */
function loadRank(ch) {
  const h = speedFigures()[healthKeyOf(playingCopyOf(ch))];
  if (h && h.noLoadRow) return 1e6 * h.noLoadRow;
  if (!h || !h.loads) return LOAD_GUESS;
  return (h.loadMs * h.loads + LOAD_GUESS * 2) / (h.loads + 2);
}
/** Didn't load twice in a row, every copy of it, within the last week */
function keepsFailing(ch) {
  const f = speedFigures();
  return (ch.copies || [ch]).every(c => { const h = f[healthKeyOf(c)]; return !!h && h.noLoadRow >= 2 && Date.now() - h.last < FAIL_FORGET; });
}
function hideFailing() { return lsGet(HIDE_FAIL_KEY, false) === true; }
/** Your own lists always show everything; so do searches and event categories */
function mayHideFailing(cat) { return hideFailing() && !['favs', 'recent', 'live', 'home'].includes(cat) && !isListCat(cat) && !state.eventGroups.has(cat); }
function redrawLists() {
  applyFilter(true);
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false, true);
}
function updateHideFailingUi() {
  const o = document.getElementById('hide-failing-opt'), on = hideFailing();
  if (o) { o.classList.toggle('active', on); o.setAttribute('aria-checked', String(on)); }
}
function toggleHideFailing() {
  lsSet(HIDE_FAIL_KEY, !hideFailing());
  state.showFailing = false;
  speedSnap = null;
  updateHideFailingUi();
  redrawLists();
}
function toggleShowFailing() { state.showFailing = !state.showFailing; redrawLists(); }
function failFootHtml() {
  const n = state.failHidden || 0;
  if (!n) return '';
  const w = `${n} channel${n === 1 ? '' : 's'}`;
  return `<div class="search-hint fail-foot">${state.showFailing ? `Showing ${w} that didn’t load` : `${w} that didn’t load ${n === 1 ? 'is' : 'are'} hidden`} · <a data-click="toggleShowFailing()">${state.showFailing ? 'hide' : 'show'} ${n === 1 ? 'it' : 'them'}</a></div>`;
}
/** While a channel loads: the seconds so far, and what to expect */
function loadingLine() {
  const el = document.getElementById('playing-meta');
  if (!sitting || sitting.firstAt || !state.current || state.retry || !/^Connecting/.test(el.textContent)) return;
  const n = Math.floor((Date.now() - sitting.t0) / 1000), h = healthOf(sitting.copy);
  let expect = '';
  if (h && h.noLoadRow) expect = 'didn’t load last time';
  else if (h && h.loads === 1) expect = `${h.gaveUp ? 'over ' : ''}${secs(h.loadMax)} s last time`;
  else if (h && h.loads) { const a = secs(h.loadMin), b = secs(h.loadMax); expect = `usually ${b - a <= 1 ? 'about ' + b : a + '–' + b} s`; }
  el.textContent = `Connecting…${n ? ` ${n} s` : ''}${expect ? ` (${expect})` : ''}`;
}
setInterval(loadingLine, 1000);

// ── Settings → Channel health ──
function renderSetHealth() {
  const box = document.getElementById('set-health-body');
  if (!box) return;
  const by = copyBy();
  const opt = (v, label, hint) => `<button class="set-line" data-by="${v}" data-click="setCopyBy(this.dataset.by)" aria-pressed="${by === v}">
    <span>${label} <small class="set-hint-in">${hint}</small></span><span class="set-val">${by === v ? '✓' : ''}</span></button>`;
  // Channels in the current list with figures: name from the copy itself
  const copies = new Map();
  for (const row of state.channels || []) for (const c of row.copies || [row]) { const k = healthKeyOf(c); if (k) copies.set(k, { c, row }); }
  const rows = Object.entries(state.health || {}).filter(([k, h]) => h && copies.has(k))
    .sort((a, b) => a[1].score - b[1].score || b[1].last - a[1].last).slice(0, 60)
    .map(([k, h]) => {
      const { c, row } = copies.get(k);
      const copyNote = row.copies ? ` <small class="set-hint-in">${esc(copyLabel(c))} copy</small>` : '';
      const where = healthWhere(h);
      return `<div class="hl-row"><span class="hl-name">${esc(displayName(c))}${copyNote}</span>
        <span class="hl-word s-${h.score >= 85 ? 'good' : h.score >= 60 ? 'some' : 'bad'}">${healthWord(h)} · ${h.score}</span>
        <span class="hl-det">${h.sittings} sitting${h.sittings === 1 ? '' : 's'}${h.fails ? ` · ${h.fails} failed` : ''}${h.startMs != null ? ` · ${(h.startMs / 1000).toFixed(1)} s to picture` : ''}${where ? ' · ' + esc(where) : ''}</span>
        <button class="secondary" data-key="${esc(k)}" data-click="resetHealth(this.dataset.key)" title="Forget this channel’s history">Reset</button></div>`;
    }).join('');
  box.innerHTML = `<h4 class="set-h4">Pick copies by</h4>
    <p class="set-p">When your provider lists a channel more than once, which copy plays first on this screen (a copy you picked yourself still wins).</p>
    <div class="set-lines">${opt('picture', 'Best picture', '4K, then Full HD, HD…')}${opt('reliable', 'Most reliable', 'the copy that has played best here')}${opt('balanced', 'Balanced', 'picture, unless that copy keeps failing')}</div>
    <h4 class="set-h4">How channels have played</h4>
    ${rows ? `<div class="hl-list">${rows}</div>` : '<p class="set-p">Nothing yet. Each time someone watches a channel, how it played is noted here (start-up time, stalls, reconnects, failures). No test streams are ever opened.</p>'}
    <p class="set-hint">Shared by everyone in the household; the oldest entries go after 30 days, and older sittings count for less.</p>
    ${state.healthCanResetAll && rows ? '<button class="set-btn" data-click="resetAllHealth()">Reset every channel</button>' : ''}`;
}
async function openSetHealth() { await loadHealth(); renderSetHealth(); }
async function resetHealth(key) {
  try {
    const r = await fetch(`${PROXY}/channel-health/reset?key=${encodeURIComponent(key)}`, { method: 'POST' });
    if (!r.ok) { toast(`Can’t reset it (HTTP ${r.status})`, 4000); return; }
    delete state.health[key];
    toast('Channel history forgotten', 2500);
    reorderAllCopies();
    renderSetHealth();
  } catch { toast('Can’t reach the proxy', 4000); }
}
async function resetAllHealth() {
  try {
    const r = await fetch(`${PROXY}/channel-health/reset-all`, { method: 'POST' });
    if (!r.ok) { toast(r.status === 403 ? 'Only an admin can reset every channel' : `Can’t reset (HTTP ${r.status})`, 4000); return; }
    state.health = {};
    toast('Every channel’s history forgotten', 2500);
    reorderAllCopies();
    renderSetHealth();
  } catch { toast('Can’t reach the proxy', 4000); }
}
