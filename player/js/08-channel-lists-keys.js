// ═════════ FAVOURITES: order, Alt+1…9, drag to reorder ═════════
function favChannels() {
  const byUrl = state.byUrl || new Map();
  return [...getFavs()].map(u => byUrl.get(u)).filter(Boolean);
}
function playFav(n) {
  const ch = favChannels()[n - 1];
  if (ch) playChannel(ch.idx); else toast(`No favourite #${n} yet`);
}
let dragKey = null;
function favDragStart(e, row) { dragKey = row.dataset.key; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; }
function favDragOver(e, row) {
  if (!dragKey) return;
  e.preventDefault();
  const below = e.offsetY > row.offsetHeight / 2;
  document.querySelectorAll('.drop-above, .drop-below').forEach(x => x.classList.remove('drop-above', 'drop-below'));
  row.classList.add(below ? 'drop-below' : 'drop-above');
}
function favDrop(e, row) {
  e.preventDefault();
  const to = row.dataset.key, from = dragKey;
  const below = e.offsetY > row.offsetHeight / 2;
  favDragEnd();
  if (!from || from === to) return;
  const inList = isListCat(state.currentCat) && getList(state.currentCat.slice(5));
  const list = (inList ? inList.keys : [...getFavs()]).filter(k => k !== from);
  const at = list.indexOf(to);
  if (at < 0) return;
  list.splice(at + (below ? 1 : 0), 0, from);
  if (inList) setListKeys(inList.id, list); else lsSet(K.favs, list);
  applyFilter(true);
}
function favDragEnd() {
  dragKey = null;
  document.querySelectorAll('.dragging, .drop-above, .drop-below').forEach(x => x.classList.remove('dragging', 'drop-above', 'drop-below'));
}

// ═════════ HIDDEN CHANNELS & CHANNEL ORDER ═════════
// Hidden channels (crumbelton_hidden_ch): channel keys, kept per person and synced. They leave every list and the
// guide; a search still finds them, marked "hidden". Settings → Your channels lists them to show again.
// Channel order (crumbelton_ch_sort, this browser): provider order, most watched, fastest to load, or A → Z. It applies to Home,
// All, categories and searches; Favourites keep the order you drag them into, Recent stays newest first, and
// event categories keep live → upcoming → ended.
// Most watched (crumbelton_ch_plays, per person, synced): { channel key: { n, t } }, bumped after 2 minutes of
// play with the category count (countCatPlayLater), halving every 30 days like the category scores.
const CH_SORTS = { provider: 'Provider order', watched: 'Most watched', fastest: 'Fastest to load', az: 'A → Z' };
const CH_PLAYS_KEEP = 300;
function getHiddenCh() {
  const v = lsGet(K.hiddenCh, []);
  return new Set(Array.isArray(v) ? v.filter(k => typeof k === 'string').map(normKey) : []);
}
function toggleHideChannel(key, e) {
  if (e) e.stopPropagation();
  const hidden = getHiddenCh();
  const ch = state.byUrl && state.byUrl.get(key);
  const name = ch ? nameWithoutTags(ch.name) : 'That channel';
  if (hidden.has(key)) {
    hidden.delete(key);
    toast(`${name} is back in your lists`, 2500);
  } else {
    hidden.add(key);
    toast(`${name} hidden. Search still finds it; Settings → Your channels shows it again.`, 4000);
  }
  lsSet(K.hiddenCh, [...hidden]);
  applyFilter(true);
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false, true);
  if (settingsOpen()) renderSetMine();
}
function chPlays() {
  const p = lsGet(K.chPlays, {});
  return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
}
function bumpChPlay(key) {
  if (!key) return;
  const all = chPlays(), now = Date.now();
  all[key] = { n: Math.round((catScore(all[key], now) + 1) * 100) / 100, t: now };
  const keys = Object.keys(all);
  if (keys.length > CH_PLAYS_KEEP) {
    keys.sort((a, b) => catScore(all[b], now) - catScore(all[a], now)).slice(CH_PLAYS_KEEP).forEach(k => delete all[k]);
  }
  lsSet(K.chPlays, all);   // no re-render: the list doesn't jump under the mouse
}
function getChSort() {
  const v = lsGet(K.chSort, 'provider');
  return Object.prototype.hasOwnProperty.call(CH_SORTS, v) ? v : 'provider';
}
// The order a list is shown in: Favourites, Recent and Live now keep their own
function chSortFor(cat) {
  if (cat === 'favs' || cat === 'recent' || cat === 'live' || isListCat(cat)) return 'provider';
  return getChSort();
}
function sortChannelList(list, how) {
  if (how === 'az') {
    const label = new Map(list.map(c => [c, normalize(nameWithoutTags(c.name))]));
    return [...list].sort((a, b) => label.get(a).localeCompare(label.get(b)));
  }
  if (how === 'watched') {
    const plays = chPlays(), now = Date.now();
    const score = new Map(list.map(c => [c, catScore(plays[chKey(c)], now)]));
    return [...list].sort((a, b) => score.get(b) - score.get(a));   // stable: provider order among equals
  }
  if (how === 'fastest') {
    const rank = new Map(list.map(c => [c, loadRank(c)]));
    return [...list].sort((a, b) => rank.get(a) - rank.get(b));   // stable, as above
  }
  return list;
}
function toggleChSort() {
  const dd = document.getElementById('ch-sort-dd');
  const open = !dd.classList.contains('open');
  dd.classList.toggle('open', open);
  document.getElementById('ch-sort-btn').setAttribute('aria-expanded', String(open));
  updateChSortUi();
}
function setChSort(v) {
  if (!Object.prototype.hasOwnProperty.call(CH_SORTS, v)) return;
  lsSet(K.chSort, v);
  document.getElementById('ch-sort-dd').classList.remove('open');
  document.getElementById('ch-sort-btn').setAttribute('aria-expanded', 'false');
  updateChSortUi();
  applyFilter();
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(true, true);
}
function updateChSortUi() {
  updateHideFailingUi();
  const v = getChSort();
  document.querySelectorAll('#ch-sort-dd .sort-option').forEach(o => o.classList.toggle('active', o.dataset.chsort === v));
  const g = document.getElementById('g-sort');
  if (g) g.value = v;
  const b = document.getElementById('ch-sort-btn');
  if (b) { b.classList.toggle('on', v !== 'provider'); b.title = `Channel order: ${CH_SORTS[v]}`; }
}
document.addEventListener('click', e => {
  const dd = document.getElementById('ch-sort-dd');
  if (dd && dd.classList.contains('open') && !e.target.closest('#ch-sort-dd, #ch-sort-btn')) {
    dd.classList.remove('open');
    document.getElementById('ch-sort-btn').setAttribute('aria-expanded', 'false');
  }
});
// Settings → Your channels
function renderSetMine() {
  const box = document.getElementById('set-mine-body');
  if (!box) return;
  const keys = [...getHiddenCh()];
  const byUrl = state.byUrl || new Map();
  const rows = keys.map(k => {
    const ch = byUrl.get(k);
    const name = ch ? ch.name : 'A channel not in the current list';
    const group = ch && ch.group ? `<span class="hid-grp">${esc(ch.group)}</span>` : '';
    return `<div class="hid-row"><span class="hid-name">${esc(name)}${group}</span>
      <button class="secondary" data-key="${esc(k)}" data-click="toggleHideChannel(this.dataset.key, event)">${ic('eye', 'sm')} Show again</button></div>`;
  }).join('');
  box.innerHTML = listsSettingsHtml() + `<h4 class="set-h4">Hidden channels</h4>` + (keys.length
    ? `<p class="set-p">${keys.length === 1 ? '1 hidden channel' : keys.length + ' hidden channels'}. They don’t appear in lists or the guide; search still finds them.</p><div class="hid-list">${rows}</div>`
    : `<p class="set-p">No hidden channels. Point at a channel in the list or the guide and click the crossed-out eye to hide it.</p>`) +
    `<p class="set-hint">Channel order: the ⇅ button over the channel list (or Order in the guide) sorts by provider order, most watched, or A → Z on this screen. Favourites keep the order you drag them into.</p>`;
}

// ═════════ YOUR OWN LISTS ═════════
// crumbelton_lists (per person, synced): [{ id, name, keys: [channel keys] }]. Each list is a category under
// Favourites ("list:<id>"), in the order you drag channels into, and in the guide's picker. The list button on
// a channel (list or guide) opens #list-pop: tick the lists it belongs to, or make a new one. Settings → Your
// channels renames and deletes them.
const LISTS_MAX = 30, LIST_KEYS_MAX = 500;
function isListCat(cat) { return typeof cat === 'string' && cat.startsWith('list:'); }
function getLists() {
  const v = lsGet(K.lists, []);
  if (!Array.isArray(v)) return [];
  return v.filter(l => l && typeof l.id === 'string' && /^[a-z0-9]{1,16}$/.test(l.id) && typeof l.name === 'string')
    .slice(0, LISTS_MAX)
    .map(l => ({ id: l.id, name: l.name.slice(0, 40), keys: Array.isArray(l.keys) ? [...new Set(l.keys.filter(k => typeof k === 'string').map(normKey))].slice(0, LIST_KEYS_MAX) : [] }));
}
function getList(id) { return getLists().find(l => l.id === id) || null; }
function saveLists(lists) {
  lsSet(K.lists, lists);
  renderCategories();
  if (isListCat(state.currentCat)) applyFilter(true);
  else markListButtons();
  if (document.getElementById('guide').classList.contains('open')) { fillGuideCats(); renderGuideGrid(false, true); }
  if (settingsOpen()) renderSetMine();
}
function setListKeys(id, keys) {
  const lists = getLists(), l = lists.find(x => x.id === id);
  if (!l) return;
  l.keys = keys.slice(0, LIST_KEYS_MAX);
  saveLists(lists);
}
function listChannels(id) {
  const l = getList(id), byUrl = state.byUrl || new Map();
  if (!l) return [];
  const seen = new Set();
  return l.keys.map(k => byUrl.get(k)).filter(c => c && !seen.has(c) && seen.add(c));
}
function inAnyList(key) { return getLists().some(l => l.keys.includes(key)); }
function markListButtons() {
  document.querySelectorAll('.list-btn, .g-list').forEach(b => b.classList.toggle('on', inAnyList(b.dataset.key)));
}
function newListId() { return Math.random().toString(36).slice(2, 10) || 'l' + Date.now().toString(36); }
function cleanListName(v) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40); }
let listPopKey = null;
function openListPop(key, btn, e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById('list-pop');
  if (pop.classList.contains('open') && listPopKey === key) { closeListPop(); return; }
  listPopKey = key;
  renderListPop();
  pop.classList.add('open');
  const r = btn.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.right / z - w, window.innerWidth / z - w - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(r.bottom / z + 6, window.innerHeight / z - h - 8)) + 'px';
  const first = pop.querySelector('input'); if (first) first.focus();
}
function closeListPop() { document.getElementById('list-pop').classList.remove('open'); listPopKey = null; }
function renderListPop() {
  const pop = document.getElementById('list-pop');
  const ch = state.byUrl && state.byUrl.get(listPopKey);
  const lists = getLists();
  pop.innerHTML = `<div class="lp-head">Add <b>${esc(ch ? nameWithoutTags(ch.name) : 'this channel')}</b> to</div>` +
    (lists.length ? lists.map(l => `<label class="lp-row"><input type="checkbox" data-list="${esc(l.id)}" ${l.keys.includes(listPopKey) ? 'checked' : ''}
        data-change="toggleInList(this.dataset.list, this.checked)"><span>${esc(l.name)}</span><small>${l.keys.length}</small></label>`).join('')
      : '<p class="lp-none">No lists yet. Name one below, for example Sports, News or Kids.</p>') +
    `<form class="lp-new" data-submit="prevent:newListSubmit(this)"><input name="n" maxlength="40" placeholder="New list…" aria-label="Name of a new list" autocomplete="off">
      <button type="submit" class="primary">Add</button></form>`;
}
function toggleInList(id, on) {
  const lists = getLists(), l = lists.find(x => x.id === id);
  if (!l || !listPopKey) return;
  l.keys = l.keys.filter(k => k !== listPopKey);
  if (on) {
    if (l.keys.length >= LIST_KEYS_MAX) { toast(`${l.name} is full (${LIST_KEYS_MAX} channels)`, 3000); renderListPop(); return; }
    l.keys.push(listPopKey);
  }
  saveLists(lists);
  renderListPop();
}
function newListSubmit(form) {
  const name = cleanListName(form.n.value);
  if (!name) { form.n.focus(); return; }
  const lists = getLists();
  if (lists.length >= LISTS_MAX) { toast(`You can have up to ${LISTS_MAX} lists`, 3000); return; }
  const key = form.closest('#list-pop') ? listPopKey : null;   // from Settings: an empty list
  lists.push({ id: newListId(), name, keys: key ? [key] : [] });
  saveLists(lists);
  if (key) { renderListPop(); toast(`New list ${name}`, 2500); }
  else if (form.n) form.n.value = '';
}
function renameList(id, v) {
  const name = cleanListName(v);
  const lists = getLists(), l = lists.find(x => x.id === id);
  if (!l || !name || name === l.name) { if (settingsOpen()) renderSetMine(); return; }
  l.name = name;
  saveLists(lists);
}
// Delete asks once more on the same button (4 s); the channels themselves stay where they are
function armDeleteList(btn) {
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1'; btn.textContent = 'Delete?'; btn.classList.add('armed');
    setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = 'Delete'; btn.classList.remove('armed'); } }, 4000);
    return;
  }
  const id = btn.dataset.list, l = getList(id);
  saveLists(getLists().filter(x => x.id !== id));
  if (state.currentCat === 'list:' + id) selectCategory(startCat());
  if (l) toast(`List ${l.name} deleted`, 2500);
}
function listsSettingsHtml() {
  const lists = getLists();
  const rows = lists.map(l => `<div class="hid-row list-row"><input class="list-name" value="${esc(l.name)}" maxlength="40" aria-label="List name"
      data-list="${esc(l.id)}" data-change="renameList(this.dataset.list, this.value)"><span class="hid-grp">${l.keys.length === 1 ? '1 channel' : l.keys.length + ' channels'}</span>
      <button class="secondary" data-list="${esc(l.id)}" data-click="armDeleteList(this)">Delete</button></div>`).join('');
  return `<h4 class="set-h4">Your lists</h4>
    <p class="set-p">Your own groups of channels, such as Sports, News or Kids. Each shows under Favourites and in the guide, in the order you drag channels into. Add a channel with the list button next to its star.</p>
    ${rows ? `<div class="hid-list">${rows}</div>` : ''}
    <form class="lp-new set-newlist" data-submit="prevent:newListSubmit(this)"><input name="n" maxlength="40" placeholder="New list…" aria-label="Name of a new list" autocomplete="off">
      <button type="submit" class="primary">Add list</button></form>`;
}
document.addEventListener('click', e => {
  const pop = document.getElementById('list-pop');
  if (pop && pop.classList.contains('open') && !e.target.closest('#list-pop, .list-btn, .g-list')) closeListPop();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const pop = document.getElementById('list-pop');
  if (pop && pop.classList.contains('open')) { e.preventDefault(); e.stopImmediatePropagation(); closeListPop(); }
}, true);

// ═════════ SHOW TAGS, CLOCK, GUIDE ROWS ═════════
// Show tags: some providers mark titles with small raised letters ("Jeopardy! ᴺᵉʷ", "News ᴸᶦᵛᵉ"). They are taken
// out of the title as the guide comes in (cleanEpgTitles, fetchGuide) and shown as pills (titleHtml). The
// guide entry keeps them as p[3]. Same rule as titleTags in epg.js (the server: series matching, Plex).
const TAG_RE = /[\u1d2c-\u1d42\u2c7d][\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d9b-\u1dbf\u2071\u207f\u2090-\u209c\u2c7d]+/g;
const SMALL_CAPS = { 'ɪ': 'I', 'ʟ': 'L', 'ɴ': 'N', 'ʀ': 'R', 'ʏ': 'Y', 'ʙ': 'B', 'ɢ': 'G', 'ʜ': 'H' };
const TAG_LABEL = { NEW: 'New', LIVE: 'Live' };
function titleAndTags(title) {
  const tags = [], s = String(title == null ? '' : title);
  const t = s.replace(TAG_RE, m => {
    const w = m.normalize('NFKD').replace(/[ɪʟɴʀʏʙɢʜ]/g, c => SMALL_CAPS[c]).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (w && !tags.includes(w)) tags.push(w);
    return ' ';
  }).replace(/\s{2,}/g, ' ').trim();
  return { title: t || s.trim(), tags };
}
function cleanEpgTitles(chs) {
  if (!chs) return;
  for (const id in chs) {
    const list = chs[id];
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      if (!Array.isArray(p) || p.length > 3 || typeof p[2] !== 'string') continue;   // done already (cached copy)
      const r = titleAndTags(p[2]);
      p[2] = r.title; p[3] = r.tags.length ? r.tags : 0;
    }
  }
}
function tagPills(tags) {
  return Array.isArray(tags) ? tags.map(x => `<b class="st-tag st-${x === 'NEW' ? 'new' : x === 'LIVE' ? 'live' : 'other'}">${esc(TAG_LABEL[x] || x)}</b>`).join('') : '';
}
function titleHtml(title, tags) { return esc(title) + tagPills(tags); }

// The clock (top bar, over the video, guide bar): any element with data-clock
function tickClock() {
  const t = fmtTime(Date.now());
  document.querySelectorAll('[data-clock]').forEach(el => { if (el.textContent !== t) el.textContent = t; });
}
tickClock();
setInterval(tickClock, 1000);   // cheap: it only writes when the minute changes

// Guide rows (this screen): roomy (logos, two lines), compact, or compact with names only
const GUIDE_ROWS = ['roomy', 'compact', 'names'];
function guideRows() { const v = lsGet(K.guideRows, 'roomy'); return GUIDE_ROWS.includes(v) ? v : 'roomy'; }
function applyGuideRows() {
  const v = guideRows(), g = document.getElementById('guide');
  g.classList.toggle('rows-compact', v !== 'roomy');
  g.classList.toggle('rows-names', v === 'names');
  const sel = document.getElementById('g-rows');
  if (sel) sel.value = v;
}
function setGuideRows(v) {
  if (!GUIDE_ROWS.includes(v)) return;
  lsSet(K.guideRows, v);
  renderGuideGrid(false, true);
}

// ═════════ HOME STATIONS ═════════
function getHome() { return lsGet(K.home, ''); }
function searchOrder(list, favs, showHits) {
  const h = normalize(getHome()), recent = new Set(getRecentChannels());
  const rank = c => (favs.has(chKey(c)) ? 0 : h && (c._search || '').includes(h) ? 1 : recent.has(c) ? 2 : 3) * 2 + (showHits.has(c) ? 1 : 0);
  return list.map((c, i) => [rank(c), i, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(r => r[2]);
}
function homeChannels() {
  const h = normalize(getHome());
  if (!h) return [];
  return state.channels.filter(c => {
    if (c._search === undefined) c._search = normalize(c.name);
    return c._search.includes(h);
  });
}
function homeCandidates() {
  const set = new Set();
  state.channels.forEach(c => {
    if (!/local/i.test(c.group)) return;
    const parts = c.name.split('|').map(x => x.trim());
    if (parts.length >= 3 && /^[A-Z]{2}$/.test(parts[0])) set.add(`${parts[0]} | ${parts[1]}`);
  });
  return [...set].sort();
}
// A profile with no home city is asked once on this browser, right after the channels load
const HOME_ASKED = 'crumbelton_home_asked';
function askHomeOnce() {
  const pid = localStorage.getItem('crumbelton_person') || '-';
  const asked = lsGet(HOME_ASKED, []);
  if (getHome() || (asked.includes(pid) && !isSimple()) || !homeCandidates().length) return false;
  if (document.getElementById('modal-back').classList.contains('open')) return false;
  lsSet(HOME_ASKED, asked.concat(pid).slice(-20));
  openHomePicker(true);
  return true;
}
function firstHomeLater() { closeModal(); toast('You can pick your city any time: “Set home city…” at the top of Categories', 5000); }
function openHomePicker(first) {
  const cities = homeCandidates();
  const head = first ? `<h3>${ic('home')} Welcome! Where do you live?</h3>
    <p>Pick your city and its local channels (ABC, NBC, CBS, FOX…) get their own group at the top of the list,
       one click away. Start typing and pick it from the list.</p>` : `<h3>${ic('home')} Home stations</h3>
    <p>Pick your city. Its local channels (ABC, NBC, CBS, FOX…) get their own group at the top of the list
       and come first when you search.<span class="full-only"> Press H to jump there.</span></p>`;
  openModal(`${head}
    <input id="home-input" list="home-list" value="${esc(getHome())}" placeholder="Start typing, e.g. CO | Denver" autocomplete="off"
           data-keydown="enter:saveHome(this.value)">
    <datalist id="home-list">${cities.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <div class="modal-actions">
      ${getHome() ? `<button data-click="saveHome('')">Clear</button>` : ''}
      ${first ? `<button data-click="firstHomeLater()">Not now</button>` : `<button data-click="closeModal()">Cancel</button>`}
      <button class="primary" data-click="saveHomeFromInput()">Save</button>
    </div>`);
  setTimeout(() => document.getElementById('home-input').focus(), 30);
}
function saveHome(v) {
  v = String(v || '').trim();
  // Part of a city name ("San Ant") that fits exactly one city: keep the full one, so the group and guide show its name
  if (v) {
    const lc = v.toLowerCase(), cities = homeCandidates();
    if (!cities.some(c => c.toLowerCase() === lc)) {
      const fits = cities.filter(c => c.toLowerCase().includes(lc));
      if (fits.length === 1) v = fits[0];
    }
  }
  lsSet(K.home, v);
  closeModal();
  if (v && !homeChannels().length) toast(`No channels match "${v}"`, 4000);
  if (v) selectCategory('home');
  else { if (state.currentCat === 'home') selectCategory(startCat()); else renderCategories(); }
}

// ═════════ MODAL + SHORTCUT SHEET ═════════
function openModal(html, wide) {
  document.getElementById('modal').classList.toggle('wide', !!wide);
  document.getElementById('modal').innerHTML = html;
  document.getElementById('modal-back').classList.add('open');
  markNav();
}
function closeModal() { document.getElementById('modal-back').classList.remove('open'); markNav(); }
const KEYS = [
  ['↑ ↓ · Page Up / Down', 'Previous / next channel (skips offline channels)'],
  ['Backspace', 'Last channel: flip back and forth'],
  ['Space · K', 'Pause / play'],
  ['J · L', 'Back / forward 10 seconds'],
  ['End', 'Back to live'],
  ['Home', 'Start over: the show on now from its start (when the server has kept it)'],
  ['R', 'Record what’s on · stop recording'],
  ['0 – 9', 'Type a channel number'],
  ['Alt + 1 … 9', 'Favourite 1 to 9'],
  ['/', 'Search channel names and what’s on'],
  ['G', 'TV guide'],
  ['H', 'Home stations'],
  ['V', 'Layout: Browse → Watch → Theater'],
  ['W', 'Theater (video fills the window)'],
  ['F · double-click', 'Windows fullscreen'],
  ['P', 'Picture-in-picture'],
  ['[  ]  \\', 'Show / hide categories, channels, info panel'],
  ['← → (on a list)', 'Move between categories, channels, video'],
  ['Enter (on a list)', 'Open the highlighted item'],
  ['Mouse wheel on video', 'Volume · Shift + wheel changes channel'],
  ['S', 'Save / remove favourite'],
  ['M', 'Mute'],
  ['C', 'Subtitles on / off (when the channel has them)'],
  ['I', 'Channel info'],
  ['D', 'Playback statistics over the picture'],
  ['O', 'Home: what’s on, your channels, recordings, reminders'],
  ['?', 'This list'],
  ['Esc', 'Close · leave theater / fullscreen · stop'],
];
function openKeys() {
  openModal(`<h3>⌨ Keyboard shortcuts</h3>
    <table class="keys-table">${KEYS.map(([k, d]) => `<tr><td>${esc(k)}</td><td>${esc(d)}</td></tr>`).join('')}</table>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Close</button></div>`);
}

// ═════════ LIST NAVIGATION (keyboard, TV remote) ═════════
function handleListKey(e, item) {
  const k = e.key;
  // Space on the channel that is already playing pauses it, as everywhere else (a click just after picking a channel leaves the focus on its row)
  if (k === ' ' && item.classList.contains('channel-item') && state.current && state.channels[Number(item.dataset.idx)] === state.current) return false;
  if (k === 'Enter' || k === ' ') { e.preventDefault(); item.click(); return true; }
  const tile = item.classList.contains('next-ch');
  const prevK = tile ? 'ArrowLeft' : 'ArrowUp', nextK = tile ? 'ArrowRight' : 'ArrowDown';
  if (k === prevK || k === nextK) {
    e.preventDefault();
    let s = item;
    do { s = k === nextK ? s.nextElementSibling : s.previousElementSibling; } while (s && !s.hasAttribute('tabindex'));
    if (s) s.focus(); else if (tile && k === prevK) focusPlayer();
    return true;
  }
  if (tile) { if (k === 'ArrowUp') { e.preventDefault(); focusPlayer(); return true; } return false; }
  const inCats = item.classList.contains('category-item') || item.classList.contains('cat-group');
  if (k === 'ArrowRight') { e.preventDefault(); if (!(inCats && focusList('channel'))) focusPlayer(); return true; }
  if (k === 'ArrowLeft') { e.preventDefault(); if (!inCats) focusList('category'); return true; }
  return false;
}
function focusList(which) {
  if (which === 'channel' && document.body.classList.contains('hide-chans')) togglePanel('chans', false);
  if (which === 'category' && document.body.classList.contains('hide-cats')) togglePanel('cats', false);
  const box = document.getElementById(which === 'channel' ? 'channel-list' : 'category-list');
  const el = box.querySelector('.active[tabindex]') || box.querySelector('[tabindex]');
  if (el) { el.focus(); return true; }
  return false;
}
function focusPlayer() { document.getElementById('player-main').focus(); showUi(); }

// A show that began before the guide's left edge: its title sticks to the edge, but it can only move as far as its
// own width allows, so a long title would lose its start. Narrow it to the part of the show still in view (it wraps or ends in …).
let fitQueued = false;
function fitGuideTitles() {
  fitQueued = false;
  const sc = document.getElementById('g-scroll');
  if (!sc || !document.getElementById('guide').classList.contains('open')) return;
  // positions come in zoomed pixels (Text size zooms the page), max-width is in CSS pixels
  const col = sc.querySelector('.g-ch'), box = sc.getBoundingClientRect();
  if (!col) return;
  const edge = col.getBoundingClientRect().right, z = (box.width / sc.offsetWidth) || 1;
  sc.querySelectorAll('.g-in').forEach(g => {
    const r = g.parentElement.getBoundingClientRect();
    const w = r.left < edge && r.right > edge ? Math.max(40, (r.right - edge) / z) + 'px' : '';
    if (g.style.maxWidth !== w) g.style.maxWidth = w;
  });
}

// ═════════ PANEL WIDTHS, CHANNEL NUMBERS, CHANNEL MENU ═════════
// (UI-ROADMAP stage 4) The category and channel columns are resized by dragging their right edge (or arrow keys on it),
// within limits; a double-click (or Home) resets. Kept per computer (crumbelton_panel_w), not per person.
const PANEL_W = { cats: { min: 180, max: 420, def: 250, v: '--cats-w' }, chans: { min: 260, max: 640, def: 340, v: '--chans-w' } };
const PANEL_W_KEY = 'crumbelton_panel_w';
function panelWidths() { const o = lsGet(PANEL_W_KEY, {}); return o && typeof o === 'object' ? o : {}; }
function setPanelWidth(which, px, save) {
  const p = PANEL_W[which]; if (!p) return;
  const root = document.querySelector('.main-layout');
  if (px == null) root.style.removeProperty(p.v);
  else root.style.setProperty(p.v, Math.round(Math.max(p.min, Math.min(p.max, px))) + 'px');
  if (save) { const o = panelWidths(); if (px == null) delete o[which]; else o[which] = Math.round(Math.max(p.min, Math.min(p.max, px))); lsSet(PANEL_W_KEY, o); }
  const h = document.querySelector(`.col-resize[data-panel="${which}"]`);
  if (h) { h.setAttribute('aria-valuemin', p.min); h.setAttribute('aria-valuemax', p.max); h.setAttribute('aria-valuenow', Math.round(panelNow(which))); }
}
function panelNow(which) { const el = document.querySelector(which === 'cats' ? '.sidebar' : '.channel-panel'); return el ? el.getBoundingClientRect().width / zoomNow() : PANEL_W[which].def; }
function zoomNow() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1; }
function restorePanelWidths() { const o = panelWidths(); for (const k of Object.keys(PANEL_W)) setPanelWidth(k, typeof o[k] === 'number' ? o[k] : null, false); }
let panelDrag = null;
document.addEventListener('pointerdown', e => {
  const h = e.target.closest && e.target.closest('.col-resize');
  if (!h || e.button !== 0) return;
  e.preventDefault();
  panelDrag = { which: h.dataset.panel, x: e.clientX, w: panelNow(h.dataset.panel), h };
  h.setPointerCapture(e.pointerId);
  document.body.classList.add('resizing');
});
document.addEventListener('pointermove', e => {
  if (!panelDrag) return;
  setPanelWidth(panelDrag.which, panelDrag.w + (e.clientX - panelDrag.x) / zoomNow(), false);
});
document.addEventListener('pointerup', e => {
  if (!panelDrag) return;
  const d = panelDrag; panelDrag = null;
  document.body.classList.remove('resizing');
  if (e.clientX !== d.x) setPanelWidth(d.which, d.w + (e.clientX - d.x) / zoomNow(), true);
});
document.addEventListener('dblclick', e => {
  const h = e.target.closest && e.target.closest('.col-resize');
  if (h) { setPanelWidth(h.dataset.panel, null, true); toast('Width reset', 1200); }
});

// Channel numbers: optional, per computer (they still show on hover; typing a number jumps either way)
const CH_NUMS_KEY = 'crumbelton_ch_nums';
function applyChNums() {
  const on = !!lsGet(CH_NUMS_KEY, false);
  document.body.classList.toggle('show-ch-nums', on);
  const o = document.getElementById('ch-nums-opt');
  if (o) { o.classList.toggle('active', on); o.setAttribute('aria-checked', String(on)); }
  if (typeof renderSetPlayback === 'function') renderSetPlayback();
}
function toggleChNums() { lsSet(CH_NUMS_KEY, !lsGet(CH_NUMS_KEY, false)); applyChNums(); }

// Right-click (or the Menu key / Shift+F10 on a focused row) opens a channel menu built from the same actions as the
// row's buttons and the show card; every item is also reachable without it (row buttons, the guide, the info panel).
function openChMenu(idx, x, y) {
  const ch = state.channels[idx]; if (!ch) return;
  const m = document.getElementById('ch-menu');
  const key = chKey(ch), fav = getFavs().has(key), hid = getHiddenCh().has(key);
  const now = epgList(ch) && (epgList(ch).find(p => p[0] <= Date.now() / 1000 && p[1] > Date.now() / 1000));
  const rec = now && (recFor(ch, now[0]) || null);
  const kid = typeof kidLimited === 'function' && kidLimited();
  const item = (act, icon, label, extra = '') => `<button role="menuitem" data-act="${act}" data-click="chMenuDo(this.dataset.act)" ${extra}>${ic(icon)}<span>${label}</span></button>`;
  m.dataset.idx = String(idx);
  m.innerHTML = `<div class="chm-head">${esc(chParts(ch).name)}</div>`
    + item('watch', 'play', state.current === ch ? 'Watching' : 'Watch', state.current === ch ? 'disabled' : '')
    + (isSimple() ? '' : item('second', 'twoch', 'Watch as second channel', state.current && state.current !== ch ? '' : 'disabled title="Play a channel first; this one goes in the corner"'))
    + '<div class="chm-sep"></div>'
    + item('fav', fav ? 'starf' : 'star', fav ? 'Remove from favourites' : 'Add to favourites')
    + (isSimple() ? '' : item('list', 'listadd', 'Add to a list…'))
    + (kid ? '' : item('record', 'rec', rec ? 'Stop recording' : 'Record what’s on', now ? '' : 'disabled title="No guide for this channel"'))
    + item('schedule', 'guide', 'View schedule', epgList(ch) ? '' : 'disabled title="No guide for this channel"')
    + item('info', 'info', 'Channel information')
    + (isSimple() ? '' : '<div class="chm-sep"></div>' + item('hide', hid ? 'eye' : 'eyeoff', hid ? 'Show this channel again' : 'Hide channel'));
  m.classList.add('open');
  const z = zoomNow(), w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(x / z, window.innerWidth / z - w - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y / z, window.innerHeight / z - h - 8)) + 'px';
  const f = m.querySelector('button:not([disabled])'); if (f) f.focus();
}
function closeChMenu(back) {
  const m = document.getElementById('ch-menu');
  if (!m || !m.classList.contains('open')) return false;
  m.classList.remove('open');
  if (back) { const r = document.querySelector(`.channel-item[data-idx="${m.dataset.idx}"]`); if (r) r.focus(); }
  return true;
}
function chMenuDo(act) {
  const m = document.getElementById('ch-menu'), idx = Number(m.dataset.idx), ch = state.channels[idx];
  const row = document.querySelector(`.channel-item[data-idx="${idx}"]`);
  closeChMenu(false);
  if (!ch) return;
  const key = chKey(ch);
  if (act === 'watch') playChannel(idx);
  else if (act === 'second') openSecond(idx);
  else if (act === 'fav') toggleFav(key);
  else if (act === 'list') { const at = row || document.getElementById('channel-list'); setTimeout(() => openListPop(key, at), 0); }   // after this click has passed
  else if (act === 'record') { const t = Date.now() / 1000, p = (epgList(ch) || []).find(x => x[0] <= t && x[1] > t); if (p) toggleRecordOn(ch, p); }
  else if (act === 'schedule') openChannelSchedule(idx);
  else if (act === 'info') openChannelInfo(idx);
  else if (act === 'hide') toggleHideChannel(key);
}
function openChannelSchedule(idx) {
  const ch = state.channels[idx]; if (!ch) return;
  const t = Date.now() / 1000, list = (epgList(ch) || []).filter(p => p[1] > t).slice(0, 16);
  openModal(`<h3>${esc(chParts(ch).name)}: schedule</h3>
    <div class="chs-list">${list.map(p => `<button class="chs-row${p[0] <= t ? ' on' : ''}" data-click="chScheduleShow(${idx}, ${p[0]})">
      <span class="chs-when">${p[0] <= t ? 'On now' : esc(fmtDay(p[0] * 1000))}</span><span class="chs-t">${titleHtml(p[2], p[3])}</span></button>`).join('')
      || '<p class="hm-empty">Nothing in the guide for this channel.</p>'}</div>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Close</button></div>`);
}
function chScheduleShow(idx, s) { closeModal(); openShowChoice(idx, s); }
function openChannelInfo(idx) {
  const ch = state.channels[idx]; if (!ch) return;
  const t = Date.now() / 1000, list = epgList(ch) || [];
  const now = list.find(p => p[0] <= t && p[1] > t), next = list.find(p => p[0] > t);
  const [placeRaw] = placeSplit(ch.name), place = placeRaw ? placeLabel(placeRaw) : null;
  const badges = typeof nameBadges === 'function' ? nameBadges(ch.name) : '';
  const lists = getLists().filter(l => (l.keys || []).includes(chKey(ch))).map(l => l.name);
  const rows = [
    ['Name', esc(ch.name)], place ? ['Place', esc(place)] : null, ['Category', esc(placeLabel(ch.group, true) || ch.group)],
    ch.num ? ['Channel number', esc(ch.num)] : null, badges ? ['Quality', badges] : null,
    ['On now', now ? `${titleHtml(now[2], now[3])} · until ${esc(fmtTime(now[1] * 1000))}` : 'No guide'],
    next ? ['Next', `${titleHtml(next[2], next[3])} · ${esc(fmtDay(next[0] * 1000))}`] : null,
    ch.copies ? ['Copies', `${ch.copies.length}: ${esc(ch.copies.map(v => v.name).join(' · '))}`] : null,
    lists.length ? ['Your lists', esc(lists.join(', '))] : null,
    isDead(ch) ? ['Status', 'Failed to play recently (skipped by ▲▼ for an hour)'] : null,
  ].filter(Boolean);
  openModal(`<h3>Channel information</h3><dl class="chi-list">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Close</button></div>`);
}
document.addEventListener('contextmenu', e => {
  const row = e.target.closest && e.target.closest('.channel-item[data-idx]');
  if (!row) return;
  e.preventDefault();
  openChMenu(Number(row.dataset.idx), e.clientX, e.clientY);
});
document.addEventListener('keydown', e => {
  const t = e.target;
  // the resize handles take arrow keys before channel surfing sees them
  if (t.classList && t.classList.contains('col-resize')) {
    const w = t.dataset.panel, step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); setPanelWidth(w, panelNow(w) + (e.key === 'ArrowRight' ? step : -step), true); }
    else if (e.key === 'Home') { e.preventDefault(); e.stopImmediatePropagation(); setPanelWidth(w, null, true); }
    return;
  }
  // the Menu key or Shift+F10 on a channel row
  if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && t.closest && t.closest('.channel-item[data-idx]')) {
    e.preventDefault(); e.stopImmediatePropagation();
    const r = t.getBoundingClientRect();
    openChMenu(Number(t.closest('.channel-item').dataset.idx), r.left + 40, r.bottom - 4);
    return;
  }
  // arrows move through the menu; Esc closes it (back to the row)
  if (t.closest && t.closest('#ch-menu')) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopImmediatePropagation();
      const items = [...document.querySelectorAll('#ch-menu button:not([disabled])')], i = items.indexOf(t);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); closeChMenu(true); }
  }
}, true);
document.addEventListener('click', e => { if (!(e.target.closest && e.target.closest('#ch-menu'))) closeChMenu(false); });
window.addEventListener('blur', () => closeChMenu(false));

