// ═════════ PLAYLIST PARSING ═════════
function parseM3U(text) {
  parseM3U.tvgUrl = '';
  const lines = text.split('\n');
  const channels = [];
  let cur = null;
  for (let raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const tvg = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/);
      parseM3U.tvgUrl = tvg ? tvg[1].split(',')[0].trim() : '';
      continue;
    }
    if (line.startsWith('#EXTINF')) {
      cur = { name: '', logo: '', group: 'Uncategorized', num: '', url: '', tvgId: '' };
      const name = line.match(/,([^,]*)$/) || line.match(/,(.+)$/);
      if (name) cur.name = name[1].trim();
      const logo = line.match(/tvg-logo="([^"]*)"/); if (logo) cur.logo = logo[1];
      const group = line.match(/group-title="([^"]*)"/); if (group && group[1]) cur.group = group[1];
      const id = line.match(/tvg-id="([^"]*)"/); if (id) cur.tvgId = id[1];
      const chno = line.match(/tvg-chno="([^"]*)"/); if (chno) cur.num = chno[1];
    } else if (!line.startsWith('#') && cur) {
      if (/^(https?|rtsp):\/\//i.test(line) || line.startsWith('/')) {
        cur.url = line;
        channels.push(cur);
      }
      cur = null;
    }
  }
  // Channel numbers: tvg-chno if the playlist has them, otherwise position
  channels.forEach((c, i) => { if (!c.num) c.num = String(i + 1); });
  return channels;
}

// A provider's heading row ("▼•●• Kids Channels •●• ▼", "##### USA #####"): decoration at both ends, nothing to play
const DIVIDER_RE = /^\s*(?:[▼▲►◄▶◀•●○◆◇★☆✦=#*~_\-–—|]\s*){2,}\S.*?(?:\s*[▼▲►◄▶◀•●○◆◇★☆✦=#*~_\-–—|]){2,}\s*$/;
function isDivider(name) { return DIVIDER_RE.test(String(name || '')); }
function setChannels(channels) {
  channels = channels.filter(c => !isDivider(c.name));
  if (kidLimited()) channels = channels.filter(kidMayWatch);   // a kid's profile: only the allowed categories
  channels.forEach(c => { c.url = unwrapOld(c.url); c.sid = streamIdOf(c.url); c._key = keyOfUrl(c.url); });
  detectEvents(channels);
  channels = mergeCopies(channels);
  channels.forEach((c, i) => { c.idx = i; c._search = undefined; });
  state.channels = channels;
  state.byNum = new Map(channels.map(c => [String(c.num), c]));
  state.byUrl = new Map(channels.map(c => [chKey(c), c]));
  // Another copy's number or link finds the merged row too
  for (const c of channels) for (const v of c.copies || []) {
    if (!state.byNum.has(String(v.num))) state.byNum.set(String(v.num), c);
    if (!state.byUrl.has(v._key)) state.byUrl.set(v._key, c);
  }
  foldCopyKeys();
}

// ═════════ ONE ROW PER CHANNEL (SD / HD / 4K copies merged) ═════════
// Providers list some channels several times: "Sky One HD", "Sky One", "Sky One SD". In one category,
// names that are the same without the quality tags become one row; it plays the best copy, or the one
// picked on this screen (Copies over the video, kept per browser: a phone may want SD, the TV 4K).
// The row keeps the best copy's key, so favourites and recent channels don't move when you switch.
// Event categories (ESPN+ 01, 02…) are never merged.
const COPY_PREF = 'crumbelton_copy';
const SUP = { 'ᴬ': 'A', 'ᴮ': 'B', 'ᴰ': 'D', 'ᴱ': 'E', 'ᴳ': 'G', 'ᴴ': 'H', 'ᴵ': 'I', 'ᴶ': 'J', 'ᴷ': 'K', 'ᴸ': 'L', 'ᴹ': 'M', 'ᴺ': 'N',
  'ᴼ': 'O', 'ᴾ': 'P', 'ᴿ': 'R', 'ᵀ': 'T', 'ᵁ': 'U', 'ⱽ': 'V', 'ᵂ': 'W', 'ᶠ': 'F', 'ˢ': 'S', 'ᶜ': 'C', 'ʰ': 'H', 'ᵉ': 'E', 'ᵛ': 'V',
  'ʳ': 'R', 'ᵃ': 'A', 'ʷ': 'W', 'ᵈ': 'D', 'ᵏ': 'K', '⁴': '4' };
const SUP_RE = new RegExp('[' + Object.keys(SUP).join('') + ']+', 'g');
// "ESPN ᴴᴰ" → "ESPN HD": the small capitals some providers use for tags
function plainTags(name) { return String(name || '').replace(SUP_RE, m => ' ' + [...m].map(x => SUP[x]).join('') + ' ').replace(/\s{2,}/g, ' ').trim(); }
function copyBase(name) {
  return nameWithoutTags(name).replace(/(^|[\s|:\-–(\[])(RAW|BACKUP|ALT)(?=$|[\s|)\]])/gi, '$1').replace(/[\s\-–|:(\[\]]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function copyRank(c) {
  const b = nameBadges(c.name);
  let r = b.includes('4K') ? 4 : b.includes('FHD') ? 3 : b.includes('HD') ? 2 : b.includes('SD') ? 0.5 : 1.5;
  if (b.includes('HEVC')) r -= 0.6;   // not every browser plays H.265
  if (/(^|[^a-z])(backup|alt)([^a-z]|$)/i.test(c.name)) r -= 0.3;
  return r;
}
function copyLabel(c) { const q = nameBadges(c.name).filter(x => x !== 'HEVC' && !/FPS$/.test(x)); return q[0] || 'Standard'; }
function mergeCopies(channels) {
  const groups = new Map();
  for (const c of channels) {
    if (state.eventGroups && state.eventGroups.has(c.group)) continue;
    const k = c.group + '\n' + copyBase(c.name);
    (groups.get(k) || groups.set(k, []).get(k)).push(c);
  }
  const prefs = lsGet(COPY_PREF, {});
  const lead = new Map();   // first copy in the list → merged row
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const copies = list.slice().sort((a, b) => copyRank(b) - copyRank(a));
    // a new object: the list kept for next time (and its copies) stays as the provider sent it
    // the row keeps the best picture's key whatever the play order (favourites and lists point at it)
    const row = Object.assign({}, copies[0], { copies: orderCopies(copies), num: list[0].num, _tvgAny: (copies.find(c => c.tvgId) || {}).tvgId || '',
      _logoAny: (copies.find(c => c.logo) || {}).logo || '' });
    applyCopy(row, copies.find(c => c._key === prefs[row._key]) || row.copies[0]);
    lead.set(list[0], row);
    for (const c of list.slice(1)) lead.set(c, null);
  }
  if (!lead.size) return channels;
  return channels.map(c => lead.has(c) ? lead.get(c) : c).filter(Boolean);
}
function applyCopy(row, v) {
  Object.assign(row, { url: v.url, name: v.name, sid: v.sid, tvgId: v.tvgId || row._tvgAny, logo: v.logo || row._logoAny, _copy: v._key, _search: undefined });
}
// Favourites and recent channels saved under another copy's key move to the row's key
function foldCopyKeys() {
  const fold = list => { let changed = false; const out = list.map(k => { const c = state.byUrl.get(normKey(k)); if (c && chKey(c) !== normKey(k)) { changed = true; return chKey(c); } return k; }); return changed ? [...new Set(out)] : null; };
  for (const key of [K.favs, K.recent, K.hiddenCh]) { const v = lsGet(key, []); if (Array.isArray(v)) { const f = fold(v); if (f) lsSet(key, f); } }
  const lists = getLists(); let listsChanged = false;
  lists.forEach(l => { const f = fold(l.keys); if (f) { l.keys = f; listsChanged = true; } });
  if (listsChanged) lsSet(K.lists, lists);
}
function updateCopyBtn(ch) {
  const b = document.getElementById('pt-copy');
  if (!b) return;
  b.hidden = !(ch && ch.copies);
  if (ch && ch.copies) b.textContent = `${copyLabel(ch.copies.find(v => v._key === ch._copy) || ch)} · ${ch.copies.length} copies`;
}
function openCopies() {
  const ch = state.current;
  if (!ch || !ch.copies) return;
  openModal(`<h3>Copies of ${esc(nameWithoutTags(ch.name))}</h3>
    <p>Your provider lists this channel ${ch.copies.length} times. Pick the copy to play on this screen; it’s remembered here.</p>
    <div class="copy-list">${ch.copies.map((v, i) => `<button class="copy-opt${v._key === ch._copy ? ' on' : ''}" data-click="pickCopy(${i})">
      <span class="copy-q">${esc(copyLabel(v))}</span><span class="copy-n">${esc(v.name)}</span>${copyHealthTag(v)}${v._key === ch._copy ? '<span class="copy-now">Playing</span>' : ''}</button>`).join('')}</div>
    <div class="modal-actions"><button data-click="closeModal()">Close</button></div>`);
  const on = document.querySelector('#modal .copy-opt.on'); if (on) on.focus();
}
function pickCopy(i) {
  closeModal();
  const ch = state.current, v = ch && ch.copies && ch.copies[i];
  if (!v) return;
  const prefs = lsGet(COPY_PREF, {});
  if (i === 0) delete prefs[chKey(ch)]; else prefs[chKey(ch)] = v._key;
  lsSet(COPY_PREF, prefs);
  applyCopy(ch, v);
  applyFilter(true);
  playChannel(ch.idx);
}

// Xtream stream id from the channel link (…/user/pass/12345.ts)

// ═════════ CATEGORIES ═════════
function getHidden() { return new Set(lsGet(K.hidden, [])); }
function isHiddenGroup(g, hidden) { return hidden.has(g); }

function buildCategories() {
  const cats = new Map();
  state.channels.forEach(ch => cats.set(ch.group, (cats.get(ch.group) || 0) + 1));
  let order = 0;
  state.categories = [...cats].map(([name, count]) => ({ name, count, order: order++ }));
}

function sortChoose() { document.getElementById('sort-dropdown').classList.remove('open'); openCleanup(); }
function toggleSortDropdown() { document.getElementById('sort-dropdown').classList.toggle('open'); }
function setSort(sort) {
  lsSet(K.sort, sort);
  document.getElementById('sort-dropdown').classList.remove('open');
  renderCategories();
}
function getSort() { return lsGet(K.sort, 'smart'); }
// Smart became the default: "Most channels" (the old default) moves over, once per browser; other choices stay
if (!lsGet('crumbelton_sort_smart', false)) { if (lsGet(K.sort, null) === 'count-desc') lsSet(K.sort, 'smart'); lsSet('crumbelton_sort_smart', true); }
function getSortedCategories() {
  const cats = [...state.categories];
  switch (getSort()) {
    case 'az': return cats.sort((a, b) => a.name.localeCompare(b.name));
    case 'za': return cats.sort((a, b) => b.name.localeCompare(a.name));
    case 'count-asc': return cats.sort((a, b) => a.count - b.count);
    case 'playlist': return cats.sort((a, b) => a.order - b.order);
    case 'smart': { const l = smartLayout(cats); return [...l.pinned, ...l.top, ...l.groups.flatMap(x => x.items)]; }
    default: return cats.sort((a, b) => b.count - a.count);
  }
}
document.addEventListener('click', e => {
  const dd = document.getElementById('sort-dropdown');
  if (dd && !dd.closest('.sidebar-header').contains(e.target)) dd.classList.remove('open');
});

function visibleChannels() {
  const hidden = getHidden();
  if (!hidden.size) return state.channels;
  return state.channels.filter(c => !hidden.has(c.group));
}

// "US | Local ABC" → a quiet "US" and a clear "Local ABC", so long lists scan by the part that differs
function catPrefix(name) {
  const m = /^([^|│]{1,14}?)\s*[|│]\s*(.+)$/.exec(name || '');
  return m ? { pre: m[1].trim(), rest: m[2] } : null;
}
function catNameHtml(name) {
  const p = catPrefix(name);
  const pl = placeLabel(name, true);
  if (pl) return esc(pl);
  return p ? `<span class="cat-pre">${esc(p.pre)}</span>${esc(p.rest)}` : esc(name);
}

// ═════════ SMART CATEGORY ORDER ═════════
// Pinned categories first (in the order pinned), then the ones you watch most, then the rest under
// region headings ("US | …" → US) in the provider's order: home city's region first, then by use.
// Use = plays of 2+ minutes per category, halving every 30 days, shared between screens.
const CAT_PLAYS_KEY = 'crumbelton_cat_plays', CAT_PINS_KEY = 'crumbelton_cat_pins', CAT_FOLD_KEY = 'crumbelton_cat_folded';
const CAT_HALF_LIFE = 30 * 864e5, CAT_TOP = 6, CAT_COUNT_AFTER = 120000;
function catScore(e, now = Date.now()) { return e && e.n > 0 && e.t > 0 ? e.n * Math.pow(0.5, Math.max(0, now - e.t) / CAT_HALF_LIFE) : 0; }
function catPlays() { const p = lsGet(CAT_PLAYS_KEY, {}); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; }
function bumpCatPlay(cat) {
  if (!cat) return;
  const all = catPlays(), now = Date.now();
  all[cat] = { n: Math.round((catScore(all[cat], now) + 1) * 100) / 100, t: now };
  const ks = Object.keys(all);
  if (ks.length > 200) ks.sort((a, b) => catScore(all[b], now) - catScore(all[a], now)).slice(200).forEach(k => delete all[k]);
  lsSet(CAT_PLAYS_KEY, all);   // no re-render: the list doesn't jump under the mouse; it shows next time
}
let catPlayTimer = null;
function countCatPlayLater(ch) {
  clearTimeout(catPlayTimer);
  const token = state.playToken;
  catPlayTimer = setTimeout(() => {
    if (state.current !== ch || state.playToken !== token) return;
    bumpCatPlay(ch.group);
    bumpChPlay(chKey(ch));   // the "Most watched" channel order
  }, CAT_COUNT_AFTER);
}
function getPins() { const p = lsGet(CAT_PINS_KEY, []); return Array.isArray(p) ? p : []; }
function togglePinCategory(cat) {
  const p = getPins(), i = p.indexOf(cat);
  if (i >= 0) p.splice(i, 1); else p.push(cat);
  lsSet(CAT_PINS_KEY, p);
  renderCategories();
}
// Region codes the provider puts before "|" (checked against its list 2026-12-15: CAR holds Caribbean channels)
const REGION_NAMES = { US: 'United States', UK: 'United Kingdom', CA: 'Canada', IE: 'Ireland', AU: 'Australia', NZ: 'New Zealand', CAR: 'Caribbean' };
function regionName(code) { const c = String(code).toUpperCase(); return REGION_NAMES[c] || US_STATES[c] || code; }
// Friendly place names (UI-ROADMAP stage 4): "CO | Denver" → "Denver, CO". `strict` (category names) leaves a
// code that is also a region (CA = Canada) alone; a channel name's place (two "|", placeSplit) is always a state.
const US_STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'Washington DC', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' };
// A channel's name without its place, and the place ("CO | Denver | KMGH ABC" → "KMGH ABC", "Denver, CO")
function chParts(ch) {
  const [raw, rest] = placeSplit(displayName(ch)), place = raw ? placeLabel(raw) : null;
  return { name: place ? rest.trim() || displayName(ch) : displayName(ch), place };
}
function tidyCase(s) { s = String(s || '').trim(); return /[a-z]/.test(s) || s.length < 4 ? s : s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()); }
function placeLabel(text, strict) {
  const parts = String(text || '').split(/\s*[|│]\s*/).map(x => x.trim()).filter(Boolean);
  if (parts[0] && parts[0].toUpperCase() === 'US' && parts.length > 2 && US_STATES[parts[1].toUpperCase()]) parts.shift();
  const st = (parts[0] || '').toUpperCase();
  if (parts.length < 2 || !US_STATES[st] || (strict && REGION_NAMES[st])) return null;
  return `${tidyCase(parts[1])}, ${st}`;
}
// Each profile's own order of the groups under More categories (synced per person)
const GROUP_ORDER_KEY = 'crumbelton_group_order';
function groupOrder() { const o = lsGet(GROUP_ORDER_KEY, []); return Array.isArray(o) ? o.filter(x => typeof x === 'string') : []; }
function shownGroups() { return [...document.querySelectorAll('#category-list .cat-group')].map(x => x.dataset.g); }
function saveGroupOrder(list) { lsSet(GROUP_ORDER_KEY, list); renderCategories(); }
function moveGroup(g, d) {
  const list = shownGroups(), i = list.indexOf(g), j = i + Number(d);
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  saveGroupOrder(list);
  const h = [...document.querySelectorAll('#category-list .cat-group')].find(x => x.dataset.g === g);
  if (h) h.querySelector(`.cg-move[data-d="${d}"]`)?.focus();
}
let dragGroup = null;
function grpDragStart(e, el) { dragGroup = el.dataset.g; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; }
function grpDragOver(e, el) {
  if (!dragGroup) return;
  e.preventDefault();
  document.querySelectorAll('.drop-above, .drop-below').forEach(x => x.classList.remove('drop-above', 'drop-below'));
  el.classList.add(e.offsetY > el.offsetHeight / 2 ? 'drop-below' : 'drop-above');
}
function grpDrop(e, el) {
  e.preventDefault();
  const from = dragGroup, to = el.dataset.g, below = e.offsetY > el.offsetHeight / 2;
  grpDragEnd();
  if (!from || from === to) return;
  const list = shownGroups().filter(g => g !== from);
  list.splice(list.indexOf(to) + (below ? 1 : 0), 0, from);
  saveGroupOrder(list);
}
function grpDragEnd() {
  dragGroup = null;
  document.querySelectorAll('.dragging, .drop-above, .drop-below').forEach(x => x.classList.remove('dragging', 'drop-above', 'drop-below'));
}
function foldedGroups() { const f = lsGet(CAT_FOLD_KEY, []); return new Set(Array.isArray(f) ? f : []); }
function toggleCatGroup(g) {
  const f = foldedGroups();
  if (f.has(g)) f.delete(g); else f.add(g);
  lsSet(CAT_FOLD_KEY, [...f]);
  renderCategories();
  const h = [...document.querySelectorAll('#category-list .cat-group')].find(x => x.dataset.g === g);
  if (h) h.focus({ preventScroll: true });
}
function homeRegion() {
  if (!getHome()) return '';
  const n = new Map();
  homeChannels().forEach(ch => { const p = catPrefix(ch.group); if (p) { const g = p.pre.toUpperCase(); n.set(g, (n.get(g) || 0) + 1); } });
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
// → { pinned: [cats], top: [cats], groups: [{ g, label, items }] }; g '' = no heading
function smartLayout(cats, opts = {}) {
  const now = Date.now(), plays = catPlays(), score = c => catScore(plays[c.name], now);
  const byName = new Map(cats.map(c => [c.name, c])), used = new Set();
  const pinned = getPins().map(n => byName.get(n)).filter(Boolean);
  pinned.forEach(c => used.add(c.name));
  // (the sidebar leaves "Watched most" out: what you use sits on top already, and the regions are ranked by use)
  const top = opts.noTop ? [] : cats.filter(c => !used.has(c.name) && score(c) >= 1)
    .sort((a, b) => score(b) - score(a) || a.order - b.order).slice(0, CAT_TOP);
  top.forEach(c => used.add(c.name));
  const rest = cats.filter(c => !used.has(c.name)).sort((a, b) => a.order - b.order);
  // Regions, scored by use across all their categories (including those shown above)
  const regionOf = c => { const p = catPrefix(c.name); return p ? p.pre.toUpperCase() : ''; };
  const regionScore = new Map(), regionFirst = new Map(), regionLabel = new Map(), regionSize = new Map();
  cats.forEach(c => {
    const g = regionOf(c);
    if (!g) return;
    regionScore.set(g, (regionScore.get(g) || 0) + score(c));
    regionSize.set(g, (regionSize.get(g) || 0) + 1);
    if (!regionFirst.has(g) || c.order < regionFirst.get(g)) regionFirst.set(g, c.order);
    if (!regionLabel.has(g)) regionLabel.set(g, catPrefix(c.name).pre);
  });
  const groups = new Map();
  rest.forEach(c => { const g = regionOf(c); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); });
  // A region with a single category in all isn't worth a heading: it joins "Other"
  const other = groups.get('') || [];
  for (const [g, items] of [...groups]) if (g && regionSize.get(g) < 2) { other.push(...items); groups.delete(g); }
  groups.delete('');
  other.sort((a, b) => a.order - b.order);
  if ([...regionSize.values()].filter(n => n >= 2).length < 2) return { pinned, top, groups: [{ g: '', label: '', items: rest }] };   // no regions to speak of
  const home = homeRegion();
  const list = [...groups].map(([g, items]) => ({ g, label: regionName(regionLabel.get(g) || g), items }))
    .sort((a, b) => (b.g === home) - (a.g === home) || (regionScore.get(b.g) || 0) - (regionScore.get(a.g) || 0)
      || regionFirst.get(a.g) - regionFirst.get(b.g));
  if (other.length) list.push({ g: '~other', label: 'Everything else', items: other });
  // the profile's own order of groups (dragged, or moved with the arrows) wins; groups it hasn't placed keep theirs, after
  const own = groupOrder();
  if (own.length) {
    const at = g => { const i = own.indexOf(g); return i < 0 ? own.length : i; };
    list.forEach((x, i) => { x._i = i; });
    list.sort((a, b) => at(a.g) - at(b.g) || a._i - b._i);
  }
  return { pinned, top, groups: list };
}
function renderCategories() {
  const el = document.getElementById('category-list');
  const hidden = getHidden();
  if (!hidden.size) state.showHidden = false;   // nothing left to show: Show them ends (its bar is gone too)
  const favs = getFavs();
  const favCount = state.channels.filter(ch => favs.has(chKey(ch))).length;
  const recentCount = getRecentChannels().length;
  const catQ = normalize(document.getElementById('cat-filter').value);
  document.getElementById('cat-clear').hidden = !document.getElementById('cat-filter').value;
  const cur = state.currentCat;

  document.querySelectorAll('#sort-dropdown .sort-option').forEach(o => o.classList.toggle('active', o.dataset.sort === getSort()));

  const sorted = getSortedCategories()
    .filter(c => state.showHidden || !hidden.has(c.name))
    .filter(c => { const p = catPrefix(c.name); return matchesAll(normalize(c.name + (p ? ' ' + regionName(p.pre) : '') + ' ' + (placeLabel(c.name, true) || '')), catQ); });

  const liveBy = new Map();
  state.eventGroups.forEach(g => liveBy.set(g, 0));
  state.channels.forEach(c => { if (c._ev && eventStatus(c).k === 'live') liveBy.set(c.group, (liveBy.get(c.group) || 0) + 1); });

  let html = '', listsHtml = '';
  const secHead = t => `<div class="cat-sec-h" role="presentation">${t}</div>`;
  if (!catQ) {
    const home = getHome();
    if (home) {
      html += `<div class="category-item home ${cur === 'home' ? 'active' : ''}" data-cat="home" tabindex="0" data-click="selectCategory(this.dataset.cat)" title="Your local stations">
        <span class="cat-name">${ic('home')}${esc(placeLabel(home) || home)}</span>
        <button class="cat-hide" data-click="stop:openHomePicker()" title="Change home city">${ic('edit', 'sm')}</button>
        <span class="category-count">${homeChannels().length}</span></div>`;
    } else {
      html += `<div class="category-item home-set" tabindex="0" data-click="openHomePicker()" title="Group your local ABC, NBC, CBS, FOX at the top">
        <span class="cat-name">${ic('home')}Set home city…</span></div>`;
    }
    if (state.eventGroups.size) {
      const liveN = liveChannels().length;
      html += `<div class="category-item livenow ${cur === 'live' ? 'active' : ''}" data-cat="live" tabindex="0" data-click="selectCategory(this.dataset.cat)" title="Every live event from all sports categories">
        <span class="cat-name">${ic('live')}Live now</span><span class="category-count">${liveN}</span></div>`;
    }
    if (favCount > 0 || cur === 'favs') {
      html += `<div class="category-item favs ${cur === 'favs' ? 'active' : ''}" data-cat="favs" tabindex="0" data-click="selectCategory(this.dataset.cat)">
        <span class="cat-name cat-fav">${ic('star')}Favourites</span><span class="category-count">${favCount}</span></div>`;
    }
    for (const l of getLists()) {
      const cat = 'list:' + l.id;
      listsHtml += `<div class="category-item mylist ${cur === cat ? 'active' : ''}" data-cat="${esc(cat)}" tabindex="0" data-click="selectCategory(this.dataset.cat)" title="Your list: ${esc(l.name)}">
        <span class="cat-name">${ic('list')}${esc(l.name)}</span>
        <button class="cat-hide" data-click="stop:openSettings('mine')" title="Rename or delete your lists">${ic('edit', 'sm')}</button>
        <span class="category-count">${listChannels(l.id).length}</span></div>`;
    }
    if (recentCount > 0 || cur === 'recent') {
      html += `<div class="category-item recent ${cur === 'recent' ? 'active' : ''}" data-cat="recent" tabindex="0" data-click="selectCategory(this.dataset.cat)">
        <span class="cat-name">${ic('recent')}Recent</span><span class="category-count">${recentCount}</span></div>`;
    }
    const recN = state.recs.filter(j => j.status !== 'missed' && j.status !== 'failed').length;
    if (recN) {
      html += `<div class="category-item recordings" tabindex="0" data-click="openRecordings()" title="Recordings: play, download, stop or cancel">
        <span class="cat-name">${ic('rec')}Recordings</span><span class="category-count">${recN}</span></div>`;
    }
    html = (html ? secHead('Personal') + html : '') + (listsHtml ? secHead('My lists') + listsHtml : '');
  }
  const smart = getSort() === 'smart';
  const pins = new Set(getPins());
  const providerCur = cur === 'all' || state.categories.some(c => c.name === cur);
  const moreOpen = !!catQ || moreCatsOpen() || providerCur || state.showHidden;   // Show them must have somewhere to show them
  const row = (c, opts = {}) => {
    const isH = hidden.has(c.name), isP = pins.has(c.name), act = cur === c.name;
    const live = liveBy.get(c.name);
    const out = opts.folded && !act;
    const label = opts.short ? esc(catPrefix(c.name).rest) : catNameHtml(c.name);
    return `<div class="category-item ${act ? 'active' : ''} ${isH ? 'is-hidden' : ''} ${isP ? 'pinned' : ''} ${out ? 'folded-out' : ''} ${opts.nested ? 'nested' : ''}" data-cat="${esc(c.name)}" ${out ? '' : 'tabindex="0"'}
        data-click="selectCategory(this.dataset.cat)" title="${esc(c.name)}">
      <span class="cat-name">${label}</span>
      ${live ? `<span class="cat-live" title="Events on now">${live} live</span>` : ''}
      <button class="cat-pin" data-click="stop:togglePinCategory(this.parentNode.dataset.cat)" aria-pressed="${isP}"
        title="${isP ? 'Unpin' : 'Pin to the top'}">${ic('pin', 'sm')}</button>
      <button class="cat-hide" data-click="stop:toggleHideCategory(this.parentNode.dataset.cat)"
        title="${isH ? 'Show this category again' : 'Hide this category (also from All Channels and search)'}">${isH ? '↺' : '⊘'}</button>
      <span class="category-count">${c.count}</span></div>`;
  };
  const pinnedRows = smart && !catQ ? smartLayout(sorted).pinned : [];
  if (!catQ) html += `<div class="cat-divider" aria-hidden="true"></div>${secHead('Browse')}`;
  if (pinnedRows.length) html += pinnedRows.map(c => row(c)).join('');
  if (!catQ) {
    html += `<div class="category-item cat-more${moreOpen ? ' open' : ''}" tabindex="0" role="button" aria-expanded="${moreOpen}" data-click="toggleMoreCats()"
        title="${moreOpen ? 'Fold away' : 'Show'} All Channels and the provider’s categories">
        <span class="cat-name">${ic('all')}More categories</span><span class="category-count">${sorted.length.toLocaleString()}</span>${ic('down', 'sm')}</div>`;
    if (moreOpen) html += `<div class="category-item cat-in-more ${cur === 'all' ? 'active' : ''}" data-cat="all" tabindex="0" data-click="selectCategory(this.dataset.cat)">
      <span class="cat-name">All Channels</span><span class="category-count">${visibleChannels().length.toLocaleString()}</span></div>`;
  }
  if (!moreOpen) {
    // folded: nothing more to list
  } else if (smart && !catQ) {
    const l = smartLayout(sorted, { noTop: true }), folded = state.showHidden ? new Set() : foldedGroups();
    l.groups.forEach(x => {
      if (!x.g) { html += x.items.map(c => row(c)).join(''); return; }
      const f = folded.has(x.g);
      html += `<div class="cat-group${f ? ' folded' : ''}" data-g="${esc(x.g)}" tabindex="0" role="button" aria-expanded="${!f}"
          data-click="toggleCatGroup(this.dataset.g)" title="${f ? 'Show' : 'Fold away'} ${esc(x.label)} · drag to move it"
          draggable="true" data-dragstart="grpDragStart(event,this)" data-dragover="grpDragOver(event,this)" data-drop="grpDrop(event,this)" data-dragend="grpDragEnd()">
        ${ic('down', 'sm')}<span class="cg-name">${esc(x.label)}</span>
        <button class="cg-move" data-d="-1" data-click="stop:moveGroup(this.parentNode.dataset.g, -1)" title="Move ${esc(x.label)} up" aria-label="Move ${esc(x.label)} up">${ic('up', 'sm')}</button>
        <button class="cg-move" data-d="1" data-click="stop:moveGroup(this.parentNode.dataset.g, 1)" title="Move ${esc(x.label)} down" aria-label="Move ${esc(x.label)} down">${ic('down', 'sm')}</button></div>`;
      html += x.items.map(c => row(c, { folded: f, short: x.g !== '~other', nested: true })).join('');
    });
  } else html += sorted.map(c => row(c)).join('');
  if (catQ && !sorted.length) html += `<div class="empty-state"><div class="empty-text">No categories match</div></div>`;
  el.innerHTML = html;

  // "3 categories hidden · Show them" / "Showing 3 hidden · Hide them"; nothing when none are hidden
  const n = hidden.size, cats = n === 1 ? 'category' : 'categories';
  document.getElementById('hidden-count').textContent = !n ? '' : state.showHidden ? `Showing ${n} hidden` : `${n} ${cats} hidden`;
  document.getElementById('hidden-toggle').style.display = n ? '' : 'none';
  document.getElementById('hidden-count').style.display = n ? '' : 'none';   // Manage categories always; the count only when something is hidden
  document.getElementById('hidden-toggle').textContent = state.showHidden ? 'Hide them' : 'Show them';
}

// "More categories" in the sidebar: folded unless opened (per browser) or the category in use is one of them
function moreCatsOpen() { return lsGet('crumbelton_more_cats', false) === true; }
function toggleMoreCats() {
  if (state.showHidden) { toast('Showing hidden categories · "Hide them" under the list first', 3000); return; }
  const providerCur = state.currentCat === 'all' || state.categories.some(c => c.name === state.currentCat);
  const open = !(moreCatsOpen() || providerCur);
  if (!open && providerCur && startCat() === 'all') { toast('Nothing of your own yet to go back to: add a favourite or set your home city', 3500); return; }
  lsSet('crumbelton_more_cats', open);
  if (!open && providerCur) { selectCategory(startCat()); return; }   // folding away the one in use goes back to yours
  renderCategories();
}
// Where the channel list starts: your home city, else Favourites, else Recent; All Channels only when there is nothing of yours yet
function startCat() {
  if (getHome() && homeChannels().length) return 'home';
  if (state.channels.some(c => getFavs().has(chKey(c)))) return 'favs';
  if (getRecentChannels().length) return 'recent';
  return 'all';
}
function toggleHideCategory(name) {
  const hidden = getHidden();
  if (hidden.has(name)) { hidden.delete(name); toast(`Showing "${name}" again`); }
  else { hidden.add(name); toast(`Hid "${name}" · "Show them" under the categories brings it back`); }
  lsSet(K.hidden, [...hidden]);
  if (!hidden.has(name) || state.currentCat !== name) { renderCategories(); applyFilter(); return; }
  selectCategory(startCat());
}
function toggleShowHidden() {
  state.showHidden = !state.showHidden;
  renderCategories();
  if (state.showHidden) document.querySelector('#category-list .category-item.is-hidden')?.scrollIntoView({ block: 'center' });
}

function selectCategory(cat) {
  const hadFocus = document.activeElement && document.activeElement.closest && document.activeElement.closest('#category-list');
  // A search over every category ends when you pick a category (else the new one opens empty);
  // a search inside one category stays, to narrow the next one the same way
  const si = document.getElementById('search-input');
  if (si.value.trim() && (state.searchAll || state.currentCat === 'all') && cat !== state.currentCat) si.value = '';
  state.currentCat = cat;
  state.showFailing = false;
  state.searchAll = true;   // typing searches every category; the Category button narrows it to this one
  saveLast();
  renderCategories();
  applyFilter();
  if (hadFocus) { const a = document.querySelector('#category-list .category-item.active'); if (a) a.focus({ preventScroll: true }); }
  if (gpOn()) { fillGuideCats(); renderGuideGrid(true); }
}

// ═════════ FAVOURITES & RECENT ═════════
function getFavs() { return new Set(lsGet(K.favs, []).map(normKey)); }
function toggleFav(key, e) {
  if (e) e.stopPropagation();
  const favs = getFavs();
  if (favs.has(key)) favs.delete(key); else favs.add(key);
  lsSet(K.favs, [...favs]);
  renderCategories();
  applyFilter(true);
  updateFavButtons();
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false, true);
}
function toggleCurrentFav() { if (state.current) toggleFav(chKey(state.current)); }
function updateFavButtons() {
  updateTopNow();
  const ch = state.current;
  const isFav = !!ch && getFavs().has(chKey(ch));
  const b = document.getElementById('now-fav'), c = document.getElementById('ctrl-fav');
  b.disabled = !ch;
  b.classList.toggle('active', isFav);
  b.innerHTML = ic(isFav ? 'starf' : 'star', 'sm');
  b.title = isFav ? 'In favourites · click to remove (S)' : 'Save to favourites (S)';
  c.innerHTML = ic(isFav ? 'starf' : 'star');
  c.classList.toggle('is-fav', isFav);
  c.title = (isFav ? 'Remove from favourites' : 'Save to favourites') + ' (S)';
  if (typeof renderIdleHome === 'function') renderIdleHome();   // the idle Home's Favourites
}

function addRecent(ch) {
  const list = [...new Set(lsGet(K.recent, []).map(normKey))].filter(u => u !== chKey(ch));
  list.unshift(chKey(ch));
  lsSet(K.recent, list.slice(0, 25));
}
function getRecentChannels() {
  const byUrl = state.byUrl || new Map();
  return [...new Set(lsGet(K.recent, []).map(normKey))].map(u => byUrl.get(u)).filter(Boolean);
}

// ═════════ LAST CHANNEL ═════════
function saveLast() {
  if (!state.profileKey) return;
  const all = lsGet(K.last, {});
  all[state.profileKey] = { cat: state.currentCat, url: state.current ? chKey(state.current) : (all[state.profileKey] || {}).url };
  lsSet(K.last, all);
}
function getLast() {
  const l = (lsGet(K.last, {}))[state.profileKey] || null;
  if (l && l.url) l.url = normKey(l.url);
  return l;
}

// ═════════ SEARCH ═════════
function normalize(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}
// Each word typed must start a word in the text ("ncis" finds "NCIS: New York", not "San Francisco")
function startsWord(text, w) {
  for (let i = text.indexOf(w); i !== -1; i = text.indexOf(w, i + 1)) {
    if (i === 0 || !/[a-z0-9]/.test(text[i - 1])) return true;
  }
  return false;
}
function matchesAll(text, q) {
  if (!q) return true;
  return q.split(/\s+/).every(w => startsWord(text, w));
}
function catLabel(cat) {
  if (cat === 'home') return getHome() || 'Home';
  if (cat === 'live') return 'Live now';
  if (isListCat(cat)) { const l = getList(cat.slice(5)); return l ? l.name : 'Your list'; }
  return cat === 'favs' ? 'Favourites' : cat === 'recent' ? 'Recent' : cat === 'all' ? 'All Channels' : cat;
}
function catIcon(cat) {
  if (isListCat(cat)) return 'list';
  return { home: 'home', live: 'live', favs: 'star', recent: 'recent', all: 'all' }[cat] || '';
}

function updateScopeToggle() {
  const inAll = state.currentCat === 'all';
  const bCat = document.getElementById('scope-cat'), bAll = document.getElementById('scope-all');
  bCat.textContent = 'Category';
  bCat.disabled = inAll;
  bCat.classList.toggle('on', !inAll && !state.searchAll);
  bAll.classList.toggle('on', inAll || state.searchAll);
  bAll.disabled = inAll;
  bAll.textContent = 'All';
  bCat.title = inAll ? 'You are in All Channels: search already covers everything' : `Search only in ${catLabel(state.currentCat)}`;
  bAll.title = 'Search every category';
}
function setSearchScope(all) {
  state.searchAll = all;
  applyFilter();
  document.getElementById('search-input').focus();
}

let searchTimer = null;
function onSearchInput(now) {
  clearTimeout(searchTimer);
  state.searchWide = false;
  searchTimer = setTimeout(applyFilter, now ? 0 : 150);
}

function applyFilter(keepScroll) {
  if (!keepScroll) speedSnap = null;   // a list just opened: order it by the newest load times
  const q = normalize(document.getElementById('search-input').value);
  document.getElementById('search-clear').hidden = !q;
  const cat = state.currentCat;
  const global = q && (state.searchAll || cat === 'all');
  const favs = getFavs();
  const hidden = getHidden();

  let base;
  if (global || cat === 'all') base = state.channels.filter(c => !hidden.has(c.group));
  else if (cat === 'favs') base = favChannels();
  else if (cat === 'recent') base = getRecentChannels();
  else if (cat === 'home') base = homeChannels();
  else if (cat === 'live') base = liveChannels();
  else if (isListCat(cat)) base = listChannels(cat.slice(5));
  else base = state.channels.filter(c => c.group === cat);

  // Matches the channel name, or (3+ letters) the show on now / next
  const showQ = q.length >= 3;
  const hits = new Set();
  const match = c => {
    if (c._search === undefined) c._search = normalize(c.name);
    if (matchesAll(c._search, q)) return true;
    if (showQ) {
      const t = showText(c); if (t && matchesAll(t, q)) { hits.add(c); return true; }
      // a show further ahead in the guide, matched one title at a time
      if (laterTitles(c).some(x => matchesAll(x, q))) { hits.add(c); return true; }
    }
    return false;
  };
  if (q) base = base.filter(match);
  state.showHits = hits;
  // Hidden channels leave every list; a search still finds them (marked "hidden"), so none is lost
  const hiddenCh = getHiddenCh();
  if (hiddenCh.size && !q) base = base.filter(c => !hiddenCh.has(chKey(c)));
  // Channels that didn't load twice in a row, when this screen hides them (the footer brings them back)
  state.failHidden = 0;
  if (!q && mayHideFailing(cat)) {
    const works = base.filter(c => c === state.current || !keepsFailing(c));
    state.failHidden = base.length - works.length;
    if (!state.showFailing) base = works;
  }
  const sortedBy = chSortFor(global ? 'all' : cat);
  if (!global && state.eventGroups.has(cat)) base = sortEvents(base);
  else if (sortedBy !== 'provider') base = sortChannelList(base, sortedBy);
  if (global) base = searchOrder(base, favs, hits);
  let wideHint = '';
  if (global && isSimple() && !state.searchWide) {
    const mine = myChannelSet();
    const narrowed = base.filter(c => mine.has(c));
    if (narrowed.length && narrowed.length < base.length) {
      wideHint = `Your channels · ${(base.length - narrowed.length).toLocaleString()} more on other channels · <a data-click="widenSearch()">show them</a>`;
      base = narrowed;
    }
  }

  state.filtered = base;
  state.showGroups = !!global || ['all', 'favs', 'recent', 'home', 'live'].includes(cat);

  const pt = document.getElementById('panel-title');
  if (global) pt.innerHTML = `<span class="panel-title-ic">${ic('search', 'sm')}Search · all categories</span>`;
  else if (catIcon(cat)) pt.innerHTML = `<span class="panel-title-ic">${ic(catIcon(cat), 'sm')}${esc(catLabel(cat))}</span>`;
  else pt.textContent = catLabel(cat);
  document.getElementById('panel-count').textContent = base.length === 1 ? '1 channel' : base.length.toLocaleString() + ' channels';
  updateScopeToggle();

  let hint = '';
  if (q && !global) {
    const elsewhere = state.channels.filter(c => !hidden.has(c.group) && match(c)).length -
      base.filter(c => !hidden.has(c.group)).length;
    if (elsewhere > 0) hint = `${elsewhere.toLocaleString()} more in other categories · <a data-click="setSearchScope(true)">search all</a>`;
  } else if (base.length > 500) {
    hint = `Showing first 500 of ${base.length.toLocaleString()} · search to narrow it down`;
  }
  // count only the shown ones (the count of matches elsewhere above runs the same matcher over every channel)
  const shownHits = hits.size ? base.filter(c => hits.has(c)).length : 0;
  if (shownHits) hint = `${shownHits.toLocaleString()} found by shows in the guide` + (hint ? ' · ' + hint : '');
  if (!q && !global && state.eventGroups.has(cat)) hint = hint || 'Events: live first, then upcoming, ended last';
  if (!q && cat === 'live') hint = hint || 'Every live event from all sports categories · latest start first';
  if (!q && sortedBy !== 'provider' && !isSimple()) hint = hint || ({ watched: 'Most watched first', fastest: 'Fastest to load first' }[sortedBy] || 'A → Z') + ' · <a data-click="toggleChSort()">change</a>';
  if (!q && base.length > 500 && isSimple()) hint = `Showing 500 of ${base.length.toLocaleString()} channels · type in Search to find one`;
  if (wideHint) hint = wideHint;
  const list = document.getElementById('channel-list');
  const top = list.scrollTop;
  renderChannels(base, hint);
  if (keepScroll) list.scrollTop = top; else list.scrollTop = 0;
  updateNextStrip();
}

function updateTopNow() {
  const el = document.getElementById('top-now');
  if (!el) return;
  const ch = state.current;
  if (!ch) { el.innerHTML = ''; el.classList.remove('on'); return; }
  const p = guideNow(ch);
  const show = p ? p.title : (ch._ev ? eventTitle(ch) : '');
  el.classList.add('on');
  el.innerHTML = logoBox(ch, 'top-now-logo') +
    `<span class="top-now-text"><b>${esc(ch.name.split('|').pop().trim())}</b>${show ? `<span class="top-now-sep">·</span><span class="top-now-show">${esc(show)}</span>` : ''}</span>`;
  el.title = `Now playing: ${ch.name}${show ? ' · ' + show : ''}`;
}
setInterval(updateTopNow, 30000);
// Keep each row's "on now" line and progress bar current (shows change, bars move)
setInterval(() => {
  if (document.hidden) return;
  document.querySelectorAll('#channel-list .channel-epg:not(.hit)').forEach(el => {
    const ch = state.channels[Number(el.closest('.channel-item').dataset.idx)];
    if (ch) { const h = rowEpgHtml(ch); if (el.innerHTML !== h) el.innerHTML = h; }
  });
}, 60000);
function syncVolIcon(muted) {
  const v = document.getElementById('vol-icon');
  if (v) v.innerHTML = ic(muted ? 'mute' : 'vol');
}

// ═════════ CHANNEL LIST ═════════
function abbr(name) {
  return esc(String(name).trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase().slice(0, 3));
}
function renderChannels(channels, hint) {
  const el = document.getElementById('channel-list');
  const favs = getFavs();
  const hiddenCh = getHiddenCh(), silentKeys = lsGet(K.silent, {});
  const hintHtml = hint ? `<div class="search-hint">${hint}</div>` : '';
  const searching = document.getElementById('search-input').value.trim();
  const simple = isSimple();
  if (!channels.length) {
    let icon = 'search', text = 'No channels found';
    if (searching) text = `Nothing here matches “${esc(searching)}”.<br><button class="empty-btn" data-click="clearSearch()">Clear search</button>`;
    if (searching && kidLimited()) text = `Nothing on ${esc(pplMe().name)}’s channels matches “${esc(searching)}”.<br>A grown-up can show every channel from the menu (Show all channels…).<br><button class="empty-btn" data-click="clearSearch()">Clear search</button>`;
    if (!searching && state.currentCat === 'favs') { icon = 'star'; text = 'No favourites yet.<br>Click the star on any channel, or press S while watching.'; }
    if (!searching && state.currentCat === 'recent') { icon = 'recent'; text = 'Channels you watch show up here.'; }
    if (!searching && state.currentCat === 'live') { icon = 'live'; text = 'No live events right now.'; }
    if (!searching && isListCat(state.currentCat)) { icon = 'list'; text = 'This list is empty.<br>Point at a channel and click the list button to add it.'; }
    el.innerHTML = hintHtml + `<div class="empty-state"><div class="empty-icon">${ic(icon)}</div><div class="empty-text">${text}</div></div>` + failFootHtml();
    return;
  }
  const favMode = state.currentCat === 'favs' && !searching;
  const ownOrder = (favMode || isListCat(state.currentCat)) && !searching;   // drag to reorder
  el.innerHTML = hintHtml + channels.slice(0, 500).map((ch, i) => {
    const isFav = favs.has(chKey(ch));
    const hit = state.showHits && state.showHits.has(ch);
    const guide = hit ? esc(showHitLine(ch)) : rowEpgHtml(ch);
    const ev = ch._ev ? eventStatus(ch) : null;
    const empty = !ch._ev && isEmptySlot(ch);
    const dead = isDead(ch);
    const cls = [state.current === ch ? 'active' : '', dead ? 'dead' : '', ev && ev.k === 'ended' ? 'ended' : '', empty ? 'emptyslot' : ''].join(' ');
    // Second line: only what helps choose (category when mixed, status badges). The channel
    // number sits quietly on the right instead, for typing a number to jump.
    const meta = [];
    const [placeRaw, nameRest] = placeSplit(displayName(ch));
    const place = placeRaw ? placeLabel(placeRaw) : null;
    // the category (mixed lists) or the channel's place: shown on hover or focus (UI-ROADMAP stage 4)
    let where = '';
    if (state.showGroups && ch.group && !(simple && !searching)) where = placeLabel(ch.group, true) || ch.group;
    else if (place && !simple) where = place;
    if (favMode && i < 9) meta.push(`<span class="fav-num" title="Alt+${i + 1} plays it">Alt+${i + 1}</span>`);
    if (ev) meta.push(`<span class="badge b-${ev.k}">${esc(ev.label)}</span>`);
    if (empty) meta.push(`<span class="badge b-empty">no event</span>`);
    if (ch.copies) meta.push(`<span class="badge b-copies" title="${esc(ch.copies.map(v => v.name).join(' · '))}">${ch.copies.length} copies</span>`);
    if (dead) meta.push(`<span class="badge b-off" title="Failed to play recently; skipped by ▲▼ for an hour">offline</span>`);
    if (silentKeys[chKey(ch)]) meta.push(`<span class="badge b-silent" title="This browser can't play this channel's sound (${esc(soundName(silentKeys[chKey(ch)]))}). The picture works.">no sound</span>`);
    const isHid = hiddenCh.has(chKey(ch));
    if (isHid) meta.push(`<span class="badge b-hidden" title="You hid this channel; it shows only in searches">hidden</span>`);
    const drag = ownOrder ? `draggable="true" data-dragstart="favDragStart(event,this)" data-dragover="favDragOver(event,this)" data-drop="favDrop(event,this)" data-dragend="favDragEnd()"` : '';
    return `
    <div class="channel-item ${cls}" data-idx="${ch.idx}" data-key="${esc(chKey(ch))}" tabindex="0" ${drag}
         data-click="rowPlay(${ch.idx}, event)" data-mouseenter="hoverGuide(this)" title="${esc(ch.name)} · channel ${esc(ch.num)}${ownOrder ? ' · drag to reorder' : ''}">
      ${logoBox(ch, 'channel-logo')}
      <div class="channel-info">
        <div class="channel-name">${esc(place ? nameRest.trim() || displayName(ch) : displayName(ch))}</div>
        ${where ? `<div class="channel-where${searching ? ' keep' : ''}"><span class="channel-cat">${esc(where)}</span></div>` : ''}
        ${meta.length ? `<div class="channel-num">${meta.join(' · ')}</div>` : ''}
        <div class="channel-epg${hit ? ' hit' : ''}">${guide}</div>
      </div>
      <div class="ch-side">
        <span class="ch-no" title="Channel number: type it to jump here">${esc(ch.num)}</span>
        <span class="ch-btns">
          <button class="hide-btn${isHid ? ' on' : ''}" data-key="${esc(chKey(ch))}" data-click="toggleHideChannel(this.dataset.key, event)"
                  title="${isHid ? 'Show this channel again' : 'Hide this channel'}" aria-label="${isHid ? 'Show ' + esc(ch.name) + ' again' : 'Hide ' + esc(ch.name)}">${ic(isHid ? 'eye' : 'eyeoff', 'sm')}</button>
          <button class="hide-btn list-btn${inAnyList(chKey(ch)) ? ' on' : ''}" data-key="${esc(chKey(ch))}" data-click="openListPop(this.dataset.key, this, event)"
                  title="Add to one of your lists" aria-label="Add ${esc(ch.name)} to a list">${ic('listadd', 'sm')}</button>
          <button class="fav-btn ${isFav ? 'active' : ''}" data-key="${esc(chKey(ch))}"
                  data-click="toggleFav(this.dataset.key, event)"
                  title="${isFav ? 'Remove from favourites' : 'Add to favourites'}">${ic(isFav ? 'starf' : 'star')}</button>
        </span>
      </div>
    </div>`;
  }).join('') + failFootHtml();
}

function markActiveRow() {
  document.querySelectorAll('.channel-item.active').forEach(el => el.classList.remove('active'));
  if (!state.current) return;
  const row = document.querySelector(`.channel-item[data-idx="${state.current.idx}"]`);
  if (row) {
    row.classList.add('active');
    row.scrollIntoView({ block: 'nearest' });
  }
}

// Up-next strip follows the list you're browsing; recent channels when nothing is playing
// Up-next strip: next favourites while watching one, else the list you're browsing,
// recent channels when nothing is playing
function updateNextStrip() {
  const panel = document.getElementById('next-channels');
  const label = document.getElementById('next-label');
  if (!panel || !label) return;
  let items = [];
  const cur = state.current;
  const favs = favChannels();
  const fpos = cur ? favs.indexOf(cur) : -1;
  const list = state.filtered;
  const pos = cur ? list.indexOf(cur) : -1;
  const take = (arr, p) => { for (let i = 1; items.length < 6 && i < arr.length; i++) { const c = arr[(p + i) % arr.length]; if (!isDead(c) && !isEmptySlot(c)) items.push(c); } };
  if (cur && fpos >= 0 && favs.length > 1) { label.textContent = 'Next favourites'; take(favs, fpos); }
  else if (cur && pos >= 0) { label.textContent = 'Up next'; take(list, pos); }
  else { label.textContent = 'Recent'; items = getRecentChannels().filter(c => c !== cur).slice(0, 6); }
  panel.innerHTML = items.map(ch => `
    <div class="next-ch ${isDead(ch) ? 'dead' : ''}" data-idx="${ch.idx}" tabindex="0" data-click="playChannel(${ch.idx})" title="${esc(ch.name)} · channel ${esc(ch.num)}">
      <div class="next-ch-top">
        ${logoBox(ch, 'next-ch-logo')}
      </div>
      <div class="next-play-hint">${ic('play')}</div>
      <div>
        <div class="next-ch-name">${esc(ch.name)}</div>
        <div class="next-ch-epg">${esc(tileLine(ch))}</div>
        <div class="next-ch-cat">${esc(ch.group)}</div>
      </div>
    </div>`).join('') || '<div class="empty-state"><div class="empty-text">—</div></div>';
  // Fill in "on now" for tiles the full guide doesn't cover
  items.forEach(async ch => {
    if (tileLine(ch) || !ch.sid || state.mode !== 'xtream') return;
    await fetchGuide(ch);
    const el = panel.querySelector(`.next-ch[data-idx="${ch.idx}"] .next-ch-epg`);
    if (el) el.textContent = tileLine(ch);
  });
}
function tileLine(ch) {
  const p = guideNow(ch);
  if (p) return p.title;
  if (ch._ev) return eventStatus(ch).label;
  return '';
}

