// The player's script, split into player/js/01-… and loaded in that order by player.html as ordinary scripts
// sharing one global scope. One script hoisted every function and var; separate files don't. So what start-up code
// in an earlier file can reach is declared here first: the vars that were commented "may run before this line"
// (their own lines stay where they were), and functions moved here unchanged from later sections.
var syncOn, pushTimer, cast, tsEndsWaiting;

function noteChange(key) {
  // Only changes made after sync has started count. Start-up housekeeping (migrations,
  // a brand-new browser writing empty defaults) must never overwrite the shared copy.
  if (!syncOn || !syncKeyList().includes(key)) return;
  const m = syncMeta(); m[key] = Date.now(); setSyncMeta(m);
  schedulePush();
}

function streamIdOf(url) {
  const m = String(url).match(/\/(\d+)(?:\.\w{2,4})?(?:\?.*)?$/);
  return m ? m[1] : null;
}

// ═════════ SOUND THE BROWSER CAN'T PLAY ═════════
// Some channels send Dolby Digital (AC-3) sound, which Chrome and Edge can't decode in a web page: adding that
// audio to the MediaSource throws, and mpegts.js gives up on the whole channel. A stand-in audio buffer that
// takes the audio and drops it lets the picture play; the players then say there's no sound (silentCodec).
(function () {
  const MS = window.MediaSource;
  if (!MS || !MS.prototype.addSourceBuffer) return;
  class SilentBuffer extends EventTarget {
    constructor(type) { super(); this.type = type; this.updating = false; this.timestampOffset = 0; this.mode = 'segments';
      this.buffered = { length: 0, start() { throw new RangeError('empty'); }, end() { throw new RangeError('empty'); } }; }
    _finish() { this.updating = true; setTimeout(() => { this.updating = false; this.dispatchEvent(new Event('update')); this.dispatchEvent(new Event('updateend')); }, 0); }
    appendBuffer() { this._finish(); }
    remove() { this._finish(); }
    abort() { this.updating = false; }
    changeType() {}
  }
  const add = MS.prototype.addSourceBuffer, del = MS.prototype.removeSourceBuffer;
  MS.prototype.addSourceBuffer = function (type) {
    if (/^audio\//i.test(type) && !MS.isTypeSupported(type)) return new SilentBuffer(type);
    try { return add.call(this, type); }
    catch (e) { if (/^audio\//i.test(type)) return new SilentBuffer(type); throw e; }
  };
  MS.prototype.removeSourceBuffer = function (sb) { if (sb instanceof SilentBuffer) return; return del.call(this, sb); };
})();
// The audio codec a player reported, when this browser can't play it (null when it can, or there's no audio)
function silentCodec(mi) {
  const a = mi && mi.audioCodec;
  if (!a || !window.MediaSource) return null;
  // mpegts.js reports AAC by the stream's own label (mp4a.40.1 = AAC Main on Chicago's WMAQ) but hands the browser
  // plain AAC (mp4a.40.2 or .5), so ask about that: a browser that plays AAC plays these
  const asked = /^mp4a\.40\./i.test(a) ? 'mp4a.40.2' : a;
  return MediaSource.isTypeSupported(`audio/mp4;codecs=${asked}`) ? null : a;
}
// Channels whose sound this browser can't play, kept per browser (another browser may play it: Safari plays
// Dolby Digital): { channel key: codec }. The channel list marks them "no sound"; a channel that later plays with
// sound loses the mark.
function noteSilent(ch, sc, mi) {
  if (!ch || !mi || !mi.hasAudio && !sc) return;
  const all = lsGet(K.silent, {}), key = chKey(ch);
  if (sc ? all[key] === sc : !(key in all)) return;
  if (sc) all[key] = sc; else delete all[key];
  lsSet(K.silent, all);
  applyFilter(true);
}
// This browser can't play Dolby Digital (Chrome, Edge): ask the proxy to convert it (soundfix.js; it does when
// SOUND_FIX=auto and the channel has it). Safari plays it, so it keeps the channel's own sound.
const AAC_PARAM = (() => { try { return window.MediaSource && !MediaSource.isTypeSupported('audio/mp4; codecs="ac-3"') ? '&aac=1' : ''; } catch { return ''; } })();
// Settings → Admin: one line on the Dolby Digital conversion
function soundFixLine(st) {
  if (!st || st.mode !== 'auto') return '';
  if (st.problem) return `Dolby Digital sound (NBC locals): not converted, ${st.problem}. Those channels play without sound in Chrome and Edge.`;
  if (!st.ffmpeg) return 'Dolby Digital sound (NBC locals): checking for ffmpeg…';
  const ver = (st.ffmpeg.match(/version (\S+)/) || [])[1] || '';
  return `Dolby Digital sound (NBC locals): converted for Chrome and Edge (ffmpeg ${ver})${st.active ? ` · ${st.active} converting now` : ''}.`;
}
function soundName(codec) { return /^(ac-3|ec-3)/i.test(codec) ? 'Dolby Digital' : /^mp4a/i.test(codec) ? 'AAC' : codec; }

// ═════════ ACTIONS (instead of inline onclick= handlers) ═════════
// The page's content security policy forbids inline event handlers, so the markup names an action:
//   data-click="setSort('za')"   data-change="setBufferMode(this.value)"   data-keydown="enter:saveHome(this.value)"
// One listener per event type runs it. Only functions in ACTIONS can be called, and arguments are
// plain values: numbers, 'text', true/false, event, this, this.value / this.dataset.x (any this.a.b),
// or another action's name (a function, e.g. acctDo(openKeys)). Nothing is ever evaluated as code.
// Prefixes: stop: (event.stopPropagation, so outer actions and page listeners don't see it),
// prevent: (preventDefault), self: (only when the element itself is the target), enter: (Enter key only).
// The listener is registered before any other page listener, so actions run first, as inline handlers did.
const ACTIONS = new Set('toggleHideFailing toggleShowFailing sortChoose clearCatFilter moveGroup grpDragStart grpDragOver grpDrop grpDragEnd toggleMoreCats moreDo cycleViewMode toggleSimple toggleCtrlMore toggleGuideOpts widenSearch setTextSize findBlock blockChannel unblockChannel toggleGuide goHome guideFindInput guideFindKey guideFindPick clearSearch firstHomeLater saveTuner filterTunerCats tunerTickShown countTunerCats rowPlay twoButton soundToggle swapSecond toggleSplit closeSecond tsSeek openCopies pickCopy kidButton submitKidPin toggleKidForm toggleAllowCat allowAll filterAllow toggleTodayTop toggleToday todayRemind todayRecord toggleCaptions setGuideHours limitDone openSettings closeSettings settingsGo setRecWho showWho hideWho pickPerson submitWhoPin openPeople editPerson pickPersonColor savePerson armDeletePerson openLimitForm limitPreview saveLimit toggleKeepRec seriesSettings saveSeries seriesFromRec armDeleteSeries toggleRecordNow recordNext openRecordings openExtend setExtend setExtendCustom extendDone recPendingGo recPendingLater recPendingCancel togglePriority setRecView toggleRecFolder recFindInput recSelectToggle recSelOne recSelFolder recBulkAsk recBulkCancel recBulkDelete playRecording askStopRec confirmStopRec cancelRec armDeleteRec showChoice recSeek togglePause skipBy goLive startOver togglePinCategory toggleCatGroup toggleTechDetails cycleTextSize acctDo adminLock adminStop adminUnlock cancelReminder catFilterKey channelStep closeGuide closeModal cuExpand cuPreset cuSave cuShowAll cuToggleCat cuToggleGroup deleteProfile editCurrentProfile editProfile favDragEnd favDragOver favDragStart favDrop goFullscreen guideScroll guideSelectCat handleConnect hideReminderPop hoverGuide lastChannel loadProfile lockBrowser logoFail logout onSearchInput openAdminUnlock openCleanup openGuide openHomePicker openKeys openReminders openWatching pickViewMode playChannel remindNext remindWatch renderCategories saveHome saveHomeFromInput saveProfileEdit searchKey selectCategory setBufferMode setSearchScope setSort setVolume stopStream switchTab toggleAcctMenu toggleCurrentFav toggleFav toggleHideCategory toggleInfoAuto toggleLayoutPop toggleMute togglePanel togglePip toggleSaveName toggleSaveNameM3U switchLogin m3uFilePicked m3uUrlTyped replaceUpload toggleShowHidden toggleSortDropdown toggleHideChannel toggleChSort setChSort setGuideRows openListPop toggleInList newListSubmit renameList armDeleteList toggleGuideView gpClearShow castAirPlay castChrome stopCast toggleStatsOverlay setCopyBy resetHealth resetAllHealth toggleHome closeHome homePlay homeShow homeRecording openHomeCustomize homeToggleSec homeMoveSec homeSetStart showLiveTv navRecordings toggleBell bellDo bellRec toggleChNums chMenuDo chScheduleShow toggleGuideViewPref'.split(' '));
const actionCache = new Map();
function parseAction(text) {
  let a = actionCache.get(text);
  if (a) return a;
  const flags = new Set();
  let body = text;
  for (let m; (m = /^(stop|prevent|self|enter):/.exec(body)); body = body.slice(m[0].length)) flags.add(m[1]);
  a = { flags, name: '', args: [] };
  if (body) {
    const m = /^(\w+)\((.*)\)$/.exec(body);
    if (!m || !ACTIONS.has(m[1])) throw new Error(`Unknown action "${text}"`);
    a.name = m[1];
    a.args = m[2].trim() ? m[2].split(',').map(t => parseArg(t.trim(), text)) : [];
  }
  actionCache.set(text, a);
  return a;
}
function parseArg(t, text) {
  if (t === 'event') return { ev: true };
  if (t === 'this') return { path: [] };
  if (/^this(\.\w+)+$/.test(t)) return { path: t.split('.').slice(1) };
  if (/^-?\d+(\.\d+)?$/.test(t)) return { v: Number(t) };
  if (t === 'true' || t === 'false') return { v: t === 'true' };
  if (/^'[^'\\]*'$/.test(t)) return { v: t.slice(1, -1) };
  if (ACTIONS.has(t)) return { fn: t };
  throw new Error(`Bad argument "${t}" in "${text}"`);
}
function runAction(el, e, text) {
  const a = parseAction(text);
  if (a.flags.has('self') && e.target !== el) return;
  if (a.flags.has('enter') && e.key !== 'Enter') return;
  if (a.flags.has('prevent')) e.preventDefault();
  if (a.flags.has('stop')) e.stopPropagation();
  if (!a.name) return;
  const args = a.args.map(x => x.ev ? e : x.path ? x.path.reduce((o, k) => o == null ? o : o[k], el) : x.fn ? window[x.fn] : x.v);
  window[a.name](...args);
}
for (const type of ['click', 'change', 'input', 'keydown', 'submit', 'dragstart', 'dragover', 'drop', 'dragend']) {
  const attr = 'data-' + type;
  document.addEventListener(type, e => {
    // Run the innermost action, then outer ones, like bubbling, until one stops the event
    for (let el = e.target.closest ? e.target.closest(`[${attr}]`) : null; el; el = el.parentElement && el.parentElement.closest(`[${attr}]`)) {
      try { runAction(el, e, el.getAttribute(attr)); } catch (err) { console.error('[action]', err); }
      if (e.cancelBubble) { e.stopImmediatePropagation(); break; }   // page listeners on document don't see it either
    }
  });
}
// mouseenter and an image's error event don't bubble: catch them on the way down
for (const type of ['mouseenter', 'error']) {
  document.addEventListener(type, e => {
    const el = e.target;
    if (el && el.getAttribute && el.hasAttribute('data-' + type)) {
      try { runAction(el, e, el.getAttribute('data-' + type)); } catch (err) { console.error('[action]', err); }
    }
  }, true);
}
// Small actions that used to be several statements in an onclick=
function pickViewMode(mode) { setViewMode(mode); closeLayoutPop(); }
function clearCatFilter() { const el = document.getElementById('cat-filter'); el.value = ''; renderCategories(); el.focus(); }
function catFilterKey(e, el) { if (e.key === 'Escape') { el.value = ''; renderCategories(); el.blur(); } }
function clearSearch() { const el = document.getElementById('search-input'); el.value = ''; state.searchWide = false; applyFilter(); el.focus(); }
function searchKey(e, el) { if (e.key === 'Escape') { el.value = ''; onSearchInput(true); el.blur(); } }
function saveHomeFromInput() { saveHome(document.getElementById('home-input').value); }
function cuShowAll() { cuDraft = new Set(); renderCleanup(); }
function editCurrentProfile() { editProfile(currentProfileIndex()); }

// ═════════ SIMPLE VIEW ═════════
// Per profile (synced key crumbelton_simple; unset: the profile's own default, on for profiles added later).
// body.simple hides what a first-time viewer doesn't need (CSS: .simple-hide, .simple-more behind More,
// .g-opt behind the guide's Options) and shows .simple-only; names drop the home city; search shows your channels first.
const SIMPLE_KEY = 'crumbelton_simple';
function simpleOn() {
  const v = lsGet(SIMPLE_KEY, null);
  if (typeof v === 'boolean') return v;
  try { const p = pplMe(); return !!(p && p.simple); } catch { return false; }
}
function isSimple() { return document.body.classList.contains('simple'); }
function applySimple() {
  const on = simpleOn(), was = isSimple();
  document.body.classList.toggle('simple', on);
  for (const id of ['acct-simple-val', 'set-simple-val']) {
    const el = document.getElementById(id); if (!el) continue;
    el.textContent = on ? 'On' : 'Off';
    el.parentNode.classList.toggle('on', on);
    el.closest('button')?.setAttribute('aria-pressed', String(on));
  }
  if (!on) { toggleCtrlMore(false); document.getElementById('guide').classList.remove('opts'); }
  if (on === was) return;
  applyTextSize();
  if (appOn()) { renderCategories(); applyFilter(true); if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(); }
  // switched on with no home city yet: ask now, or the first list is every channel the provider has
  if (on && appOn() && !getHome()) setTimeout(askHomeOnce, 400);
}
function toggleSimple() {
  lsSet(SIMPLE_KEY, !simpleOn());
  applySimple();
  toast(simpleOn() ? 'Simple view: fewer buttons, plainer words' : 'Simple view off: every button and setting', 3000);
}
function toggleCtrlMore(force) {
  const pop = document.getElementById('more-pop');
  const on = typeof force === 'boolean' ? force : !pop.classList.contains('open');
  pop.classList.toggle('open', on);
  document.getElementById('ctrl-more').setAttribute('aria-expanded', String(on));
  if (on) for (const [m, b] of [['more-two', 'ctrl-two'], ['more-stats', 'ctrl-stats']]) {   // ticks from the buttons that keep the state
    const mi = document.getElementById(m), src = document.getElementById(b);
    if (mi && src) mi.setAttribute('aria-checked', src.getAttribute('aria-pressed') === 'true' ? 'true' : 'false');
  }
}
function moreDo(fn) { toggleCtrlMore(false); fn(); }
function toggleGuideOpts(force) {
  const g = document.getElementById('guide'), on = typeof force === 'boolean' ? force : !g.classList.contains('opts');
  g.classList.toggle('opts', on);
  const b = document.getElementById('g-opts-btn'); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-expanded', String(on));
}
function widenSearch() { state.searchWide = true; applyFilter(); }
// Your channels: home city, favourites, recent and your lists
function myChannelSet() {
  const set = new Set([...homeChannels(), ...favChannels(), ...getRecentChannels()]);
  for (const l of getLists()) listChannels(l.id).forEach(c => set.add(c));
  return set;
}
// In Simple view a home-city channel is named without its state and city ("ABC WLS", not "IL | Chicago | ABC WLS")
function displayName(ch) {
  const h = normalize(getHome());
  if (!h) return ch.name;
  if (ch._search === undefined) ch._search = normalize(ch.name);
  return ch._search.includes(h) ? shortName(ch.name) : ch.name;
}

// ═════════ TEXT SIZE ═════════
// The page is laid out for a 1440-px-wide window. On wider screens (a TV, a big monitor) everything is
// zoomed up to match, so it reads from the sofa; narrower windows and phones stay at 1:1. The account
// menu's Text size steps this up or down. Saved per browser (a TV and a phone want different sizes).
const TEXT_SIZES = [['smaller', 'Smaller', 0.88], ['auto', 'Auto', 1], ['larger', 'Larger', 1.15], ['largest', 'Largest', 1.3]];
const TEXT_SIZE_KEY = 'crumbelton_text_size';
// Simple view starts one size larger (a size picked on this screen wins)
function textSizeNow() { const v = lsGet(TEXT_SIZE_KEY, document.body && document.body.classList.contains('simple') ? 'larger' : 'auto'); return TEXT_SIZES.find(t => t[0] === v) || TEXT_SIZES[1]; }
function applyTextSize() {
  const auto = Math.max(1, Math.min(1.6, window.innerWidth / 1440));
  const z = Math.round(auto * textSizeNow()[2] * 100) / 100;
  document.documentElement.style.zoom = String(z);
  document.documentElement.style.setProperty('--z', String(z));
  const v = document.getElementById('acct-text-val');
  if (v) v.textContent = textSizeNow()[1];
  const sv = document.getElementById('set-text-val');
  if (sv) sv.textContent = textSizeNow()[1];
  document.querySelectorAll('.ts-btns button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size === textSizeNow()[0])));
}
function setTextSize(v) { if (TEXT_SIZES.some(t => t[0] === v)) { lsSet(TEXT_SIZE_KEY, v); applyTextSize(); } }
function cycleTextSize() {
  const i = TEXT_SIZES.indexOf(textSizeNow());
  lsSet(TEXT_SIZE_KEY, TEXT_SIZES[(i + 1) % TEXT_SIZES.length][0]);
  applyTextSize();
}
applyTextSize();
window.addEventListener('resize', () => { clearTimeout(applyTextSize.t); applyTextSize.t = setTimeout(applyTextSize, 150); });

// ═════════ ICONS ═════════
function ic(name, cls) { return `<svg class="ic${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`; }
function setBtn(id, icon, label) {
  const b = document.getElementById(id); if (!b) return;
  b.innerHTML = ic(icon) + (label ? `<span class="lbl">${label}</span>` : '');
}
// Channel type, for the tile shown when a channel has no logo
const TYPE_RULES = [
  ['radio',  /\b(radio|sirius|xm)\b/i],
  ['kids',   /kid|toddler|cartoon|disney|nick|anime|teen|boomerang|baby/i],
  ['news',   /news|cnn|msnbc|cnbc|bloomberg|weather|c-span|newsmax|sky news|bbc world/i],
  ['music',  /music|mtv|vh1|bet jams|ambiance|concert|karaoke/i],
  ['sports', /sport|espn|nfl|nba|nhl|mlb|milb|ncaa|dazn|ufc|f1\b|epl|soccer|football|golf|tennis|fight|ppv|wwe|racing|league|bundes|liga|serie a|ligue|uefa|fifa|darts|snooker|cricket|rugby|kayo|tsn|sportsnet|big ten|sec\+|acc|fanatiz|triller|wnba|mls|chl|baseball|basketball|hockey/i],
  ['movies', /movie|cinema|hbo|showtime|starz|netflix|film|action|sci-fi|crime|cinemax|mgm|tcm|epix|paramount|drama|comedy|classic|reality|documentary|soaps|christmas/i],
  ['adult',  /adult/i],
  ['local',  /\blocal\b|\b(abc|nbc|cbs|fox|pbs|cw|my|telemundo|univision)\b/i],
];
function chType(ch) {
  if (ch._ev) return 'event';
  const g = ch.group || '', n = ch.name || '';
  for (const [t, re] of TYPE_RULES) if (re.test(g)) return t;
  for (const [t, re] of TYPE_RULES) if (re.test(n)) return t;
  return 'tv';
}
function tileAbbr(name) {
  let n = String(name).split('|').pop().replace(/\([^)]*\)|\[[^\]]*\]|\b24\/7\b/g, ' ').replace(/@.*$|:.*$/, '').trim() || String(name);
  const words = n.split(/\s+/).filter(w => /^[A-Za-z0-9]/.test(w));
  if (words[0] && /^[A-Z0-9+&]{2,5}$/.test(words[0])) return esc(words[0]);
  return esc(words.slice(0, 2).map(w => w[0]).join('').toUpperCase());
}
function tileInner(ch) { const t = chType(ch); return ic(t === 'event' ? 'sports' : t) + `<b>${tileAbbr(ch.name)}</b>`; }
// Every web logo comes through the proxy (/logo checks it is an image; the browser keeps it a day), so screens
// never contact logo hosts and http:// logos work on the HTTPS site. data: images need no request. Anything
// else is left as it is, and the content policy (img-src 'self' data: blob:) blocks it: the box shows a tile.
// A logo from the provider: web links go through the proxy's /logo; a picture written into the list (data:image)
// is used as it is; any other scheme (a script link, file:, a bare word) is no logo
function logoSrc(u) {
  u = String(u || '').trim();
  if (/^https?:\/\//i.test(u)) return '/logo?url=' + encodeURIComponent(u);
  return /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+\/=\s]+$/i.test(u) ? u : '';
}
// A logo box: the channel's logo, or a tinted tile with a type icon when it has none (or it fails to load)
function logoBox(ch, cls) {
  if (ch.logo && logoSrc(ch.logo)) return `<div class="${cls}" data-idx="${ch.idx}"><img src="${esc(logoSrc(ch.logo))}" loading="lazy" alt="" data-error="logoFail(this)"></div>`;
  return `<div class="${cls} tile t-${chType(ch)}">${tileInner(ch)}</div>`;
}
function logoFail(img) {
  const box = img.parentNode, ch = state.channels[box.dataset.idx];
  if (!ch) { img.remove(); return; }
  box.classList.add('tile', 't-' + chType(ch));
  box.innerHTML = tileInner(ch);
}
// ═════════════════════════════════════════════════════════════
//  CRUMBELTON player v7
// ═════════════════════════════════════════════════════════════

// Same-origin proxy (works on this PC, or on a server/Docker host).
// Opening player.html straight from disk isn't supported: use http://<host>:3000/player
const PROXY = location.protocol.startsWith('http') ? location.origin : 'http://localhost:3000';

let state = freshState();
function freshState() {
  return {
    mode: 'xtream', server: '', user: '', pass: '', profileKey: '',
    channels: [], categories: [], filtered: [], currentCat: 'all',
    current: null, hls: null, mpegts: null, muted: false,
    searchAll: true, showGroups: false, showHidden: false,
    retry: 0, prev: null, tvgUrl: '',
    recs: [], series: [], recsAll: [], seriesAll: [], rec: null, recHls: null,   // recordings (RECORDINGS)
    byUrl: new Map(), eventGroups: new Set(), showHits: new Set(),
  };
}

// ── Small storage helpers ──
const K = {
  profiles: 'crumbelton_profiles', favs: 'crumbelton_favs', buffer: 'crumbelton_buffer',
  recent: 'crumbelton_recent', hidden: 'crumbelton_hidden', sort: 'crumbelton_sort',
  last: 'crumbelton_last', volume: 'crumbelton_volume', home: 'crumbelton_home', dead: 'crumbelton_dead',
  reminders: 'crumbelton_reminders', remindSeen: 'crumbelton_remind_seen', recSeen: 'crumbelton_rec_seen', recDelSeen: 'crumbelton_rec_del_seen',
  silent: 'crumbelton_silent', hiddenCh: 'crumbelton_hidden_ch', chPlays: 'crumbelton_ch_plays', chSort: 'crumbelton_ch_sort',
  lists: 'crumbelton_lists', guideRows: 'crumbelton_guide_rows', guideView: 'crumbelton_guide_view',
};
function lsGet(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function lsSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} noteChange(key); }

// Channel identity for favourites, recent, last channel. Xtream links (…/<user>/<pass>/<id>) are
// stored as host + stream id, so saved lists hold no login and survive a password change.
// Other links are used as they are.
function keyOfUrl(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const id = streamIdOf(u.pathname);
    if (id && (parts.length === 3 || parts.length === 4))
      return `${u.host}/${parts.length === 4 ? parts[0] + '/' : ''}${id}`;
  } catch {}
  return url;
}
// A saved key in any older form (full link, old /stream?url= wrapper) → current form
function normKey(k) {
  const u = unwrapOld(k);
  return /^https?:\/\//i.test(u) ? keyOfUrl(u) : u;
}
function chKey(ch) { return ch._key || (ch._key = keyOfUrl(ch.url)); }

function toast(msg, ms = 3000) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  t.dataset.kind = /^No sound on /.test(msg) ? 'sound' : '';
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// The "No sound on …" notice belongs to the channel it named: a channel change takes it down
function clearSoundNotice() {
  const t = document.getElementById('toast');
  if (t.dataset.kind === 'sound' && t.classList.contains('show')) { clearTimeout(toast._t); t.classList.remove('show'); t.dataset.kind = ''; }
}

function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// Fetch through the proxy; if it is PIN-locked, go to its sign-in page
async function pfetch(url, opts) {
  const res = await fetch(url, opts);
  if (res.status === 401 && res.headers.get('X-Crumbelton-Auth')) {
    location.href = '/login';
    throw new Error('Proxy is locked: enter the PIN');
  }
  return res;
}

