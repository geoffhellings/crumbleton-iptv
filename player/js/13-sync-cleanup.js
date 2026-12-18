// ═════════ SHARED SETTINGS (synced through the proxy) ═════════
// Favourites, home city, hidden categories, recent channels, sort order; saved profiles too
// when the proxy has a PIN. Each key carries a "last changed" time; the newer copy wins.
function syncKeyList() {
  return ['crumbelton_favs', 'crumbelton_home', 'crumbelton_hidden', 'crumbelton_recent', 'crumbelton_sort', 'crumbelton_profiles',
    'crumbelton_reminders', 'crumbelton_cat_plays', 'crumbelton_cat_pins', 'crumbelton_hidden_ch', 'crumbelton_ch_plays', 'crumbelton_lists',
    'crumbelton_simple', 'crumbelton_group_order', 'crumbelton_rec_view', 'crumbelton_home_view'];
}
function syncMeta() { try { return JSON.parse(localStorage.getItem('crumbelton_sync_meta')) || {}; } catch { return {}; } }
function setSyncMeta(m) { try { localStorage.setItem('crumbelton_sync_meta', JSON.stringify(m)); } catch {} }
var syncOn = false, pushTimer = null;   // var: lsSet can run (migrations) before this line
function schedulePush() {
  if (!syncOn) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushSettings, 1500);
}
function startSync() {
  if (syncOn) return Promise.resolve();
  syncOn = true;
  // First run on this browser: anything already saved here counts as "very old",
  // so the proxy's copy wins where it has one and ours fills the gaps.
  const m = syncMeta();
  syncKeyList().forEach(k => {
    if (m[k] === undefined) { const v = localStorage.getItem(k); if (v && v !== '[]' && v !== '""' && v !== 'null') m[k] = 1; }
  });
  setSyncMeta(m);
  const first = pullSettings();
  setInterval(pullSettings, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullSettings(); });
  return first;
}
function applyServerSettings(server, quiet) {
  // Profiles: this browser is someone else now (another tab switched, or the profile was deleted): start again
  if ('_person' in server && server._person !== localStorage.getItem('crumbelton_person')) { location.reload(); return false; }
  const m = syncMeta();
  const changed = [];
  // Not an admin: the proxy sends stand-ins for the provider login. Replace a real one kept from before,
  // and the channel lists saved with it.
  if (server._standIns && server.crumbelton_profiles) {
    const mine = localStorage.getItem('crumbelton_profiles');
    if (mine !== JSON.stringify(server.crumbelton_profiles.v)) {
      m.crumbelton_profiles = 0;
      idbTx('readwrite', st => st.clear()).catch(() => {});
    }
  }
  for (const k of syncKeyList()) {
    const e = server[k];
    if (e && e.t > (m[k] || 0)) {
      try { localStorage.setItem(k, JSON.stringify(e.v)); } catch {}
      m[k] = e.t;
      changed.push(k);
    }
  }
  setSyncMeta(m);
  // v11: convert anything that arrived in the old form, and if the proxy's copy still holds full
  // channel links (with the login), send ours to replace it
  migrateKeysV11();
  for (const k of ['crumbelton_favs', 'crumbelton_recent']) {
    const sv = server[k] && server[k].v;
    if (Array.isArray(sv) && sv.some(x => typeof x === 'string' && /^https?:\/\//i.test(unwrapOld(x)))) noteChange(k);
  }
  // Ours is newer somewhere (or the proxy doesn't have it yet): send it
  const needPush = syncKeyList().some(k => (m[k] || 0) > ((server[k] && server[k].t) || 0) &&
    (k !== 'crumbelton_profiles' || window.proxyPin));
  if (changed.length) {
    if (document.getElementById('app').style.display === 'flex') {
      renderCategories(); applyFilter(true); updateFavButtons();
      if (changed.includes('crumbelton_reminders')) { refreshReminderViews(); checkReminders(); }
      if (changed.includes('crumbelton_simple')) applySimple();
      if (!quiet) toast('Updated from another screen', 2000);
    } else if (changed.includes('crumbelton_profiles')) renderProfiles();
  }
  return needPush;
}
async function pullSettings() {
  try {
    const r = await pfetch(`${PROXY}/settings`);
    if (!r.ok) return;
    if (applyServerSettings(await r.json(), false)) schedulePush();
  } catch {}
}
async function pushSettings() {
  const m = syncMeta();
  const body = {};
  for (const k of syncKeyList()) {
    if (!m[k]) continue;
    if (k === 'crumbelton_profiles' && !window.proxyPin) continue;   // passwords only to a PIN-protected proxy
    try { body[k] = { v: JSON.parse(localStorage.getItem(k)), t: m[k] }; } catch {}
  }
  if (!Object.keys(body).length) return;
  try {
    const r = await pfetch(`${PROXY}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Crumbelton-Person': localStorage.getItem('crumbelton_person') || '' }, body: JSON.stringify(body) });
    if (r.ok) applyServerSettings(await r.json(), true);
  } catch {}
}

// ═════════ CATEGORY CLEAN-UP (hide whole groups at once) ═════════
function groupOf(name) {
  if (name.includes('|')) return name.split('|')[0].trim();
  if (/^24\/7\b/i.test(name)) return '24/7';
  return name;
}
const FOREIGN_GROUP = /^(UK|CA|IE|AU|NZ|CAR|OnePlay|Latino|Mexico|Peru|Greece|Spain|Dominican Republic|Colombia|Costa Rica|Puerto Rico|Netherlands|Brazil|Albania|Turkey|Arabic|India|Portugal|Italy|France|Germany|Poland|Africa|Asia|Philippines|Pakistan)$/i;
const FOREIGN_SPORT = /^Sports \| (AstroSports|Coupang|DAZN (CA|UK)|DE Sports|HBO Max UK|Kayo|MonoMAX|NowHK|Rogers|Sportsnet|Stan\b|StarHub|TSN|TV2|ViaPlay|Setanta|SPFL|CHL|SuperLeague|Optus|beIN)/i;
function isForeign(cat) {
  const g = groupOf(cat);
  if (FOREIGN_GROUP.test(g)) return true;
  if (/^[A-Z]{2,3}$/.test(g) && g !== 'US' && g !== 'USA' && g !== 'PPV') return true;   // other country codes
  return FOREIGN_SPORT.test(cat);
}
let cuDraft = null, cuOpen = new Set();
function openCleanup() {
  cuDraft = new Set(getHidden());
  cuOpen = new Set();
  renderCleanup();
}
function renderCleanup() {
  const groups = new Map();
  getSortedCategories().forEach(c => { const g = groupOf(c.name); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); });
  const total = (list) => list.reduce((a, c) => a + c.count, 0);
  const sorted = [...groups].sort((a, b) => total(b[1]) - total(a[1]));
  const allCats = state.categories.length, shownCats = state.categories.filter(c => !cuDraft.has(c.name)).length;
  const allCh = total(state.categories), shownCh = total(state.categories.filter(c => !cuDraft.has(c.name)));
  const box = document.querySelector('#modal .cu-list');
  const keepScroll = box ? box.scrollTop : 0;
  let rows = '';
  sorted.forEach(([g, cats], gi) => {
    const shown = cats.filter(c => !cuDraft.has(c.name)).length;
    const open = cuOpen.has(g);
    rows += `<div class="cu-group">
      <div class="cu-row ${shown ? '' : 'off'}">
        <label><input type="checkbox" data-gi="${gi}" ${shown === cats.length ? 'checked' : ''} data-change="cuToggleGroup(${gi}, this.checked)">
          <b>${esc(regionName(g))}</b></label>
        <span class="cu-meta">${cats.length > 1 ? `${shown} of ${cats.length} shown · ` : ''}${total(cats).toLocaleString()} ch</span>
        ${cats.length > 1 ? `<button class="cu-exp" data-click="cuExpand(${gi})">${open ? '▾' : '▸'}</button>` : '<span style="width:26px"></span>'}
      </div>
      ${open ? `<div class="cu-cats">${cats.map((c, ci) => `
        <div class="cu-row ${cuDraft.has(c.name) ? 'off' : ''}"><label><input type="checkbox" ${cuDraft.has(c.name) ? '' : 'checked'}
          data-change="cuToggleCat(${gi}, ${ci}, this.checked)"> ${esc(catPrefix(c.name)?.rest || c.name)}</label><span class="cu-meta">${c.count} ch</span></div>`).join('')}</div>` : ''}
    </div>`;
  });
  window.cuGroups = sorted;
  openModal(`<h3>${ic('sliders')} Choose categories</h3>
    <p>Untick what you never watch. Hidden categories also drop out of All Channels, Live now and search.
       ▸ opens a group to pick single categories.</p>
    <div class="cu-summary">Showing ${shownCats} of ${allCats} categories · ${shownCh.toLocaleString()} of ${allCh.toLocaleString()} channels</div>
    <div class="cu-list">${rows}</div>
    <div class="modal-actions">
      <button class="left" data-click="cuPreset()" title="Hides other countries' groups and foreign sports services">US focus (suggested)</button>
      <button data-click="cuShowAll()">Show all</button>
      <button data-click="closeModal()">Cancel</button>
      <button class="primary" data-click="cuSave()">Save</button>
    </div>`, true);
  // part-shown groups: indeterminate tick
  sorted.forEach(([g, cats], gi) => {
    const shown = cats.filter(c => !cuDraft.has(c.name)).length;
    const cb = document.querySelector(`#modal input[data-gi="${gi}"]`);
    if (cb) cb.indeterminate = shown > 0 && shown < cats.length;
  });
  const nb = document.querySelector('#modal .cu-list');
  if (nb) nb.scrollTop = keepScroll;
}
function cuToggleGroup(gi, on) {
  window.cuGroups[gi][1].forEach(c => on ? cuDraft.delete(c.name) : cuDraft.add(c.name));
  renderCleanup();
}
function cuToggleCat(gi, ci, on) {
  const c = window.cuGroups[gi][1][ci];
  if (on) cuDraft.delete(c.name); else cuDraft.add(c.name);
  renderCleanup();
}
function cuExpand(gi) {
  const g = window.cuGroups[gi][0];
  if (cuOpen.has(g)) cuOpen.delete(g); else cuOpen.add(g);
  renderCleanup();
}
function cuPreset() {
  state.categories.forEach(c => { if (isForeign(c.name)) cuDraft.add(c.name); });
  renderCleanup();
  toast('Suggested: other countries and foreign sports services hidden. Untick or re-tick anything, then Save.', 4500);
}
function cuSave() {
  const before = getHidden().size;
  lsSet(K.hidden, [...cuDraft]);
  closeModal();
  if (cuDraft.has(state.currentCat)) selectCategory(startCat());
  else { renderCategories(); applyFilter(true); }
  toast(`${cuDraft.size} categories hidden${cuDraft.size !== before ? '' : ' (no change)'} · "Show them" under the categories brings any back`, 3500);
}

// ═════════ DISCONNECT ═════════
// "Lock this browser": end this browser's PIN session on the proxy, then show the PIN page
async function lockBrowser() {
  try { sessionStorage.removeItem('crumbelton_picked'); } catch {}
  try { await fetch('/logout', { method: 'POST' }); } catch {}
  location.href = '/login';
}
// What signing out really does (UI-ROADMAP stage 7). Signed in by Google in front: a new session comes at once, so it only
// leaves the profile (back to Who's watching; a profile PIN is asked again). House PIN: the browser is locked until the PIN.
// No PIN: nothing to sign out of.
function lockWording() {
  const how = me.signIn || (window.proxyPin ? 'pin' : 'open');
  if (how === 'proxy') return ppl.list.length ? { label: 'Sign out of this profile', note: 'back to Who’s watching',
    title: 'Back to Who’s watching: pick a profile again (one with a PIN asks for it). Your Google sign-in stays.' } : null;
  if (how === 'pin') return { label: 'Lock this browser', note: 'asks for the house PIN again',
    title: 'Sign this browser out of CRUMBELTON: it asks for the house PIN again' };
  return null;
}
function updateLockUi() {
  const w = lockWording();
  const b = document.getElementById('lock-btn');
  if (b) { b.style.display = w ? '' : 'none'; if (w) { b.title = w.title; document.getElementById('lock-lbl').textContent = w.label; } }
  const s = document.getElementById('set-lock');
  if (s) { s.hidden = !w; if (w) { s.title = w.title; document.getElementById('set-lock-lbl').textContent = w.label; document.getElementById('set-lock-val').textContent = w.note; } }
}
function logout() {
  stopStream();
  toggleFillWindow(false);
  closeGuide(); closeModal();
  epg.ch = null; epg.at = 0;
  guideCache.clear(); descCache.clear();
  state = freshState();
  document.getElementById('search-input').value = '';
  document.getElementById('cat-filter').value = '';
  document.getElementById('app').style.display = 'none';
  document.title = 'CRUMBELTON';
  document.getElementById('connect-btn').disabled = false;
  document.getElementById('connect-btn').textContent = 'Connect';
  document.getElementById('login-error').style.display = 'none';
  openSettings('tv');
}
