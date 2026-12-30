// ═════════ PLEX TUNER (Settings, admins: tuner.js on the server) ═════════
let tunerView = null;
async function renderSetTuner() {
  const sec = document.getElementById('set-plex'), box = document.getElementById('set-plex-body');
  if (!sec || !box) return;
  sec.hidden = !me.manage;
  if (!me.manage) return;
  box.innerHTML = '<p class="set-hint">Loading the channel list…</p>';
  try {
    const r = await pfetch(`${PROXY}/tuner/settings`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
    tunerView = await r.json();
  } catch (e) {
    box.innerHTML = `<p class="tn-err">${esc('Could not load the Plex tuner settings: ' + e.message)}</p>`;
    return;
  }
  box.innerHTML = tunerHtml(tunerView);
  countTunerCats();
}
function tunerHtml(v) {
  if (!v.logins.length) return '<p class="set-p">Add your provider’s login under TV service first.</p>';
  const people = (ppl.list || []).filter(p => p && p.id);
  const chosen = new Set(v.categories);
  const groups = [...new Set([...v.groups, ...v.categories])];
  const left = [v.leftOut.hls ? `${v.leftOut.hls} HLS-only` : '', v.leftOut.kids ? `${v.leftOut.kids} not allowed for the profile` : '',
    v.leftOut.cap ? `${v.leftOut.cap} over the limit of ${v.max}` : ''].filter(Boolean).join(', ');
  const addr = `127.0.0.1:${v.port}`;
  return `<div class="tn-grid">
      <label for="tn-on">Tuner</label>
      <label class="set-p"><input type="checkbox" id="tn-on"${v.enabled ? ' checked' : ''}> On</label>
      <label for="tn-login"${v.logins.length > 1 ? '' : ' hidden'}>Login</label>
      <select id="tn-login"${v.logins.length > 1 ? '' : ' hidden'}>${v.logins.map(l => `<option value="${esc(l.id)}"${l.id === v.login ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
      <label for="tn-profile">Favourites of</label>
      <select id="tn-profile"><option value="">${people.length ? 'No one (categories only)' : 'This house'}</option>
        ${people.map(p => `<option value="${esc(p.id)}"${p.id === v.profile ? ' selected' : ''}>${esc(p.name)}${p.kids ? ' (kid: only allowed channels)' : ''}</option>`).join('')}</select>
    </div>
    <div class="al-box">
      <div class="al-tools"><input id="tn-filter" placeholder="Add whole categories: find one" autocomplete="off" data-input="filterTunerCats(this.value)">
        <button type="button" data-click="tunerTickShown(true)">Tick shown</button><button type="button" data-click="tunerTickShown(false)">Untick shown</button>
        <span class="al-n" id="tn-n"></span></div>
      <div class="al-list" id="tn-cats" data-change="countTunerCats()">${groups.map(g => `<label class="al-row" data-name="${esc(g.toLowerCase())}">
        <input type="checkbox" value="${esc(g)}"${chosen.has(g) ? ' checked' : ''}><span>${esc(g)}</span></label>`).join('')}</div>
    </div>
    <p class="tn-sum">Plex gets ${v.offered} channel${v.offered === 1 ? '' : 's'}${left ? `<small>left out: ${esc(left)}</small>` : ''}</p>
    ${v.error ? `<p class="tn-err">${esc(v.error)}</p>` : ''}
    <button class="set-btn primary" data-click="saveTuner()">Save</button>
    ${v.port ? `<ol class="tn-steps">
      <li>In Plex: Settings → Live TV &amp; DVR → Set up Plex DVR.</li>
      <li>If it doesn’t find CRUMBELTON, enter its address: <code>${esc(addr)}</code></li>
      <li>For the guide, choose “Have an XMLTV guide on your server?” and enter <code>${esc('http://' + addr + '/guide.xml')}</code></li>
    </ol>
    <p class="set-hint">Only Plex on the same server can reach the tuner. A channel keeps its number in Plex even when the provider reorders its list.</p>`
    : '<p class="set-hint">The tuner port isn’t set on this proxy (TUNER_PORT), so Plex can’t reach it yet.</p>'}`;
}
function filterTunerCats(q) {
  q = String(q || '').trim().toLowerCase();
  document.querySelectorAll('#tn-cats .al-row').forEach(r => { r.hidden = !!q && !r.dataset.name.includes(q); });
}
function tunerTickShown(on) {
  document.querySelectorAll('#tn-cats .al-row').forEach(r => { if (!r.hidden) r.querySelector('input').checked = on; });
  countTunerCats();
}
function countTunerCats() {
  const el = document.getElementById('tn-n');
  const n = document.querySelectorAll('#tn-cats input:checked').length;
  if (el) el.textContent = `${n} categor${n === 1 ? 'y' : 'ies'}`;
}
async function saveTuner() {
  if (!tunerView) return;
  const body = {
    enabled: document.getElementById('tn-on').checked,
    login: document.getElementById('tn-login').value || tunerView.login,
    profile: document.getElementById('tn-profile').value,
    categories: [...document.querySelectorAll('#tn-cats input:checked')].map(i => i.value),
  };
  try {
    const r = await pfetch(`${PROXY}/tuner/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
    tunerView = d;
    document.getElementById('set-plex-body').innerHTML = tunerHtml(d);
    countTunerCats();
    toast(d.enabled ? `Plex tuner on: ${d.offered} channels` : 'Plex tuner off');
  } catch (e) {
    toast('Could not save the Plex tuner: ' + e.message, 4000);
  }
}
function renderSetRec() {
  const box = document.getElementById('set-rec-body');
  if (!box) return;
  box.innerHTML = appOn() ? `<button class="set-btn" data-click="openRecordings()">${ic('rec')} Open recordings</button>` : '<p class="set-hint">Connect to the TV service first.</p>';
  const st = document.getElementById('set-storage-body');   // Storage has its own section (UI-ROADMAP stage 8)
  if (st) st.innerHTML = `<div id="set-rec-store">${storageLine() || '<p class="set-hint">Nothing to show.</p>'}</div>`;
}
function renderSetPeople() {
  const sec = document.getElementById('set-people'), box = document.getElementById('set-people-body');
  if (!box) return;
  const L = ppl.list, mine = pplMe();
  sec.hidden = false;
  const ownedOnly = id => (state.recsAll || []).filter(j => (j.owners || []).length === 1 && j.owners[0] === id).length;
  if (!L.length) {
    box.innerHTML = `<p class="set-p">Give each person in the house a profile with their own favourites, recent channels, reminders, categories and recordings.
      The first one is yours: you’ll be the admin, and everything saved so far becomes yours.</p>
      ${ppl.manage ? '<button class="set-btn primary" data-click="editPerson(\'\')">Set up profiles</button>'
        : me.canUnlock ? '<p class="set-hint">An admin sets them up. Unlock this screen with the admin PIN first.</p><button class="set-btn primary" data-click="openAdminUnlock()">Unlock with the admin PIN</button>'
        : '<p class="set-hint">Only an admin can set them up.</p>'}`;
    return;
  }
  box.innerHTML = (mine && !ppl.manage ? `<div class="set-me">${avatarHtml(mine)}<div class="pp-main"><b>${esc(mine.name)}</b><span>You${mine.admin ? ' · admin' : ''}</span></div>
      <button class="set-btn" data-click="showWho()">Switch profile</button></div>` : '') +
    (ppl.manage ? `<div class="pp-list">${L.map(p => `<div class="pp-row">${avatarHtml(p)}
      <div class="pp-main"><b>${esc(p.name)}${p.id === ppl.me ? '<span class="pp-you">You</span>' : ''}</b>
        <span>${[p.admin ? 'Admin' : '', p.kids ? `Kid · ${(p.allow || []).length} categor${(p.allow || []).length === 1 ? 'y' : 'ies'}` : '', p.hasPin ? 'PIN' : 'No PIN'].filter(Boolean).join(' · ')}</span></div>
      <div class="rr-btns"><button data-id="${esc(p.id)}" data-click="editPerson(this.dataset.id)">Edit</button>${p.id !== ppl.me
        ? `<button data-id="${esc(p.id)}" data-name="${esc(p.name)}" data-n="${ownedOnly(p.id)}" data-click="armDeletePerson(this)">Delete</button>` : ''}</div></div>`).join('')}</div>
      <div class="set-btns set-body"><button class="set-btn" data-click="editPerson('')">Add profile</button>${mine ? '<button class="set-btn" data-click="showWho()">Switch profile</button>' : ''}</div>` : '');
}

// ═════════ PARENTAL CONTROLS (a kid's profile sees only the categories an admin allowed) ═════════
// The proxy refuses the rest too (kids.js), so this is what the kid sees, not the lock itself.
// An adult's PIN opens everything until this page is closed (sessionStorage: a reload keeps it, a new visit doesn't).
const KID_OPEN = 'crumbelton_kid_open';
const ADULT_RE = /(^|[^a-z0-9])(xxx|adults?|porn\w*|18\s*\+|\+\s*18|for adults)([^a-z0-9]|$)/i;   // same as kids.js
const isAdultText = t => ADULT_RE.test(String(t || ''));
function kidOpen() { try { return sessionStorage.getItem(KID_OPEN) === '1'; } catch { return false; } }
function kidLimited() { const p = pplMe(); return !!(p && p.kids) && !kidOpen(); }
function kidMayWatch(c) { const p = pplMe(); return (p.allow || []).includes(c.group) && !isAdultText(c.group) && !isAdultText(c.name) && !(p.block || []).includes(keyOfUrl(unwrapOld(c.url))); }
function updateKidUi() {
  const p = pplMe(), kid = !!(p && p.kids);
  const b = document.getElementById('kid-btn');
  b.style.display = kid ? '' : 'none';
  document.body.classList.toggle('kid-screen', kid);
  if (kid) b.querySelector('span').textContent = kidOpen() ? `Back to ${p.name}’s channels` : 'Show all channels…';
  document.body.classList.toggle('kid-open', kid && kidOpen());
}
function kidButton() { if (kidOpen()) endKidOpen(); else openKidPin(); }
function openKidPin() {
  openModal(`<h3>Show all channels</h3>
    <p>${esc(pplMe().name)}’s profile shows only the channels an admin picked. A grown-up’s PIN shows everything until this page is closed.</p>
    <form data-submit="prevent:submitKidPin()">
      <label for="kid-pin">Grown-up’s PIN</label>
      <input id="kid-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="100">
      <div class="admin-err" id="kid-err" role="alert"></div>
      <div class="modal-actions"><button type="button" data-click="closeModal()">Cancel</button><button class="primary" type="submit">Show all</button></div>
    </form>`);
  document.getElementById('kid-pin').focus();
}
async function submitKidPin() {
  const err = document.getElementById('kid-err');
  try {
    const r = await pfetch(`${PROXY}/people/override`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: document.getElementById('kid-pin').value }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = d.error || `Couldn’t check the PIN (HTTP ${r.status})`; document.getElementById('kid-pin').select(); return; }
  } catch { err.textContent = 'Can’t reach the proxy'; return; }
  try { sessionStorage.setItem(KID_OPEN, '1'); } catch {}
  location.reload();   // the channel list again, unfiltered
}
async function endKidOpen() {
  try { await pfetch(`${PROXY}/people/override/end`, { method: 'POST' }); } catch {}
  try { sessionStorage.removeItem(KID_OPEN); } catch {}
  location.reload();
}

// ═════════ VIEWING PROFILES (who's watching) ═════════
// Alex, Robin, Sam… The proxy keeps the list (people.js) and which person this browser is (its session).
// Favourites, recent, reminders, categories and recordings are kept per person on the proxy; this browser
// keeps a copy of the current person's, so it forgets them when the person changes (forgetPersonData).
const PERSON_LOCAL = ['crumbelton_favs', 'crumbelton_home', 'crumbelton_hidden', 'crumbelton_recent', 'crumbelton_sort',
  'crumbelton_reminders', 'crumbelton_cat_plays', 'crumbelton_cat_pins', 'crumbelton_hidden_ch', 'crumbelton_ch_plays', 'crumbelton_lists', 'crumbelton_simple', 'crumbelton_group_order', 'crumbelton_rec_view', 'crumbelton_home_view', 'crumbelton_last', 'crumbelton_remind_seen',
  'crumbelton_rec_seen', 'crumbelton_rec_del_seen'];
let ppl = { list: [], colors: [], me: null, manage: false };
const pplMe = () => ppl.list.find(p => p.id === ppl.me) || null;
const avatarHtml = (p, cls = '') => `<span class="pp-av ${cls}" style="--pc:${esc(p.color)}" aria-hidden="true">${esc((String(p.name).trim()[0] || '?').toUpperCase())}</span>`;
async function loadPeople() {
  try { const r = await pfetch(`${PROXY}/people`, { cache: 'no-store' }); if (r.ok) ppl = await r.json(); } catch {}
  updatePersonUi();
  return ppl;
}
// Runs first on page load, before anything reads favourites: with profiles, a person must be picked,
// and this browser's copies must be that person's. false: the picker is showing.
async function whoGate() {
  await loadPeople();
  if (!ppl.list.length) return true;
  // Picked on the sign-in page: that was this visit's pick
  if (location.hash === '#picked') { try { sessionStorage.setItem('crumbelton_picked', '1'); } catch {} history.replaceState(null, '', location.pathname); }
  // A new visit (not a reload after picking) starts at the picker
  if (!ppl.me || !sessionStorage.getItem('crumbelton_picked')) { showWho(); return false; }
  if (localStorage.getItem('crumbelton_person') !== ppl.me) {
    forgetPersonData();
    try { localStorage.setItem('crumbelton_person', ppl.me); } catch {}
  }
  return true;
}
function forgetPersonData() {
  for (const k of PERSON_LOCAL) { try { localStorage.removeItem(k); } catch {} }
  const m = syncMeta(); for (const k of PERSON_LOCAL) delete m[k]; setSyncMeta(m);
}
function updatePersonUi() {
  applySimple();
  const p = pplMe();
  const av = document.getElementById('acct-av');
  if (av) { av.hidden = !p; if (p) { av.style.setProperty('--pc', p.color); av.textContent = (p.name.trim()[0] || '?').toUpperCase(); av.title = p.name; } }
  const who = document.getElementById('acct-person');
  if (who) { who.hidden = !p; who.textContent = p ? p.name + (p.admin ? ' · admin' : '') : ''; }
  if (p) document.getElementById('status-server').textContent = p.name;
  const sw = document.getElementById('who-btn'); if (sw) sw.style.display = ppl.list.length ? '' : 'none';
  const lp = document.getElementById('login-person');
  if (lp) { lp.hidden = !p; if (p) lp.innerHTML = `${avatarHtml(p, 'sm')}<span>${esc(p.name)}</span><button type="button" data-click="showWho()">Switch</button>`; }
  if (settingsOpen()) { renderSetPeople(); renderSettings(); }
  if (document.getElementById('kid-btn')) updateKidUi();
  updateLockUi();
}

// ── The picker ──
let whoPicking = '';
function showWho() {
  closeModal();
  const el = document.getElementById('who-screen');
  el.hidden = false;
  document.body.classList.add('who-open');
  document.getElementById('who-list').innerHTML = ppl.list.map(p => `
    <button class="who-p${p.id === ppl.me ? ' cur' : ''}" data-id="${esc(p.id)}" data-click="pickPerson(this.dataset.id)">
      ${avatarHtml(p, 'big')}<span class="who-name">${esc(p.name)}</span>
      <span class="who-tag">${p.hasPin ? ic('lock', 'sm') + ' PIN' : ''}${p.id === ppl.me ? (p.hasPin ? ' · ' : '') + 'Now' : ''}</span>
    </button>`).join('');
  whoPicking = '';
  document.getElementById('who-pin').hidden = true;
  document.getElementById('who-err').textContent = '';
  document.getElementById('who-back').hidden = !(ppl.me && document.body.dataset.started);
  setTimeout(() => {
    if (!document.getElementById('who-pin').hidden) return;   // already typing a PIN: Enter must not press a face
    const b = el.querySelector('.who-p.cur') || el.querySelector('.who-p'); if (b) b.focus();
  }, 30);
}
function hideWho() {
  if (!ppl.me) return;
  document.getElementById('who-screen').hidden = true;
  document.body.classList.remove('who-open');
}
function pickPerson(id) {
  const p = ppl.list.find(x => x.id === id);
  if (!p) return;
  document.querySelectorAll('.who-p').forEach(b => b.classList.toggle('picking', b.dataset.id === id));
  // No PIN, or the person this screen already is (the proxy remembers it): straight in
  if (!p.hasPin || id === ppl.me) { doPick(id, ''); return; }
  whoPicking = id;
  document.getElementById('who-pin').hidden = false;
  document.getElementById('who-pin-lbl').textContent = `PIN for ${p.name}`;
  document.getElementById('who-err').textContent = '';
  const inp = document.getElementById('who-pin-in');
  inp.value = ''; inp.focus();
}
function submitWhoPin() { if (whoPicking) doPick(whoPicking, document.getElementById('who-pin-in').value); }
async function doPick(id, pin) {
  const err = document.getElementById('who-err');
  try {
    const r = await pfetch(`${PROXY}/people/pick?id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      // A kid's screen: a grown-up's profile without a PIN still needs a grown-up's PIN
      if (d.adultPin && document.getElementById('who-pin').hidden) {
        whoPicking = id;
        document.getElementById('who-pin').hidden = false;
        document.getElementById('who-pin-lbl').textContent = 'A grown-up’s PIN';
        const inp = document.getElementById('who-pin-in'); inp.value = ''; inp.focus();
      }
      err.textContent = d.error || 'Couldn’t open that profile';
      const inp = document.getElementById('who-pin-in'); if (!document.getElementById('who-pin').hidden) inp.select();
      return;
    }
  } catch { err.textContent = 'Can’t reach the proxy'; return; }
  // A fresh start as this person (their favourites, recordings…); the page forgets the last person's copies
  try { sessionStorage.setItem('crumbelton_picked', '1'); } catch {}
  location.reload();
}

// ── Profiles (admins): add, edit, delete ──
// Profiles live on the Settings page (admins add, edit and delete them there)
function openPeople() { openSettings('people'); }
function editPerson(id) {
  const p = ppl.list.find(x => x.id === id) || null;
  const first = !ppl.list.length;
  const color = p ? p.color : (ppl.colors.find(c => !ppl.list.some(x => x.color === c)) || ppl.colors[ppl.list.length % ppl.colors.length]);   // a colour nobody has yet
  openModal(`<h3>${p ? 'Edit ' + esc(p.name) : first ? 'Your profile' : 'Add a profile'}</h3>
    ${first ? `<p>You’ll be the admin${window.proxyPin ? ', so it needs a PIN: nobody else can open it' : ''}. Your favourites, recent channels, reminders, categories and recordings so far become yours.</p>` : ''}
    <div class="pp-form">
      <label for="pp-name">Name</label>
      <input id="pp-name" maxlength="30" value="${p ? esc(p.name) : ''}" autocomplete="off" data-id="${esc(id)}" data-keydown="enter:savePerson(this.dataset.id)">
      <span class="pp-lbl" id="pp-color-lbl">Colour</span>
      <div class="pp-colors" role="radiogroup" aria-labelledby="pp-color-lbl">${ppl.colors.map((c, i) =>
        `<button type="button" role="radio" aria-checked="${c === color}" aria-label="Colour ${i + 1}" class="pp-c${c === color ? ' on' : ''}" style="--pc:${c}" data-c="${c}" data-click="pickPersonColor(this)"></button>`).join('')}</div>
      <label for="pp-pin">PIN</label>
      <div class="pp-pinbox"><input id="pp-pin" type="password" inputmode="numeric" maxlength="20" autocomplete="new-password"
          placeholder="${p && p.hasPin ? 'Leave empty to keep it' : first && window.proxyPin ? '6 or more characters' : p && p.admin ? '6 or more characters' : 'Optional · 4 or more digits (an admin: 6 or more)'}" data-id="${esc(id)}" data-keydown="enter:savePerson(this.dataset.id)">
        ${p && p.hasPin ? '<label class="sr-check"><input type="checkbox" id="pp-nopin"> Remove the PIN</label>' : ''}</div>
      ${first ? '' : `<label class="sr-check pp-admin"${p && p.kids ? ' hidden' : ''}><input type="checkbox" id="pp-admin"${p && p.admin ? ' checked' : ''}>
        <span>Admin: manages profiles, streams allowed, saved logins and the storage limit, and sees everyone’s recordings</span></label>
      <label class="sr-check pp-kids"${p && p.admin ? ' hidden' : ''}><input type="checkbox" id="pp-kids" data-change="toggleKidForm()"${p && p.kids ? ' checked' : ''}>
        <span>Kid’s profile: sees only the categories ticked below. A grown-up’s PIN shows everything for a sitting.</span></label>
      ${allowPicker(p)}${blockPicker(p)}`}
    </div>
    <p class="pp-err" id="pp-err" role="alert"></p>
    <div class="modal-actions"><button class="primary" data-id="${esc(id)}" data-click="savePerson(this.dataset.id)">${p ? 'Save' : first ? 'Create' : 'Add profile'}</button>
      <button data-click="closeModal()">Cancel</button></div>`);
  // Name first, unless a field in the form already has focus (a quick click or typing there would lose its letters)
  setTimeout(() => {
    const a = document.activeElement, box = document.getElementById('modal');
    if (a && a !== box && box.contains(a) && a.matches('input, textarea, select')) return;
    const n = document.getElementById('pp-name'); if (n) n.focus();
  }, 30);
  if (document.getElementById('al-list')) toggleAllowCat();
  renderBlockList();
}
// The categories a kid's profile may see: every category of the channel list on this screen, plus any
// saved earlier that this list doesn't have. Adult-looking ones are always hidden from kids.
function allowPicker(p) {
  const saved = new Set((p && p.allow) || []);
  const names = [...new Set([...(state.categories || []).map(c => c.name), ...saved])];
  const counts = new Map((state.categories || []).map(c => [c.name, c.count]));
  const rows = names.map(n => {
    const adult = isAdultText(n);
    return `<label class="al-row${adult ? ' adult' : ''}" data-name="${esc(n.toLowerCase())}"><input type="checkbox" value="${esc(n)}"${saved.has(n) && !adult ? ' checked' : ''}${adult ? ' disabled' : ''}>
      <span>${esc(n)}</span><small>${adult ? 'always hidden' : counts.has(n) ? counts.get(n) : 'not in this list'}</small></label>`;
  }).join('');
  return `<div class="al-box" id="pp-allow"${p && p.kids ? '' : ' hidden'}>
    ${names.length ? `<div class="al-tools"><input id="al-filter" placeholder="Find a category" autocomplete="off" data-input="filterAllow(this.value)">
      <button type="button" data-click="allowAll(true)">Tick shown</button><button type="button" data-click="allowAll(false)">Untick shown</button>
      <span class="al-n" id="al-n"></span></div>
    <div class="al-list" id="al-list" data-change="toggleAllowCat()">${rows}</div>`
    : '<p class="set-hint">Connect to your TV service on this screen to pick categories.</p>'}
  </div>`;
}
// Single channels blocked on a kid's profile (inside categories it may watch): found by name, kept by channel key
function blockPicker(p) {
  if (!(state.channels || []).length) return '';
  state.blockEdit = new Set((p && p.block) || []);
  return `<div class="bl-box" id="pp-block"${p && p.kids ? '' : ' hidden'}>
    <span class="pp-lbl">Blocked channels</span>
    <p class="set-hint">Channels this profile never sees, even inside a ticked category (a show that isn’t for kids).</p>
    <div class="bl-list" id="bl-list"></div>
    <input id="bl-find" placeholder="Find a channel to block" autocomplete="off" data-input="findBlock(this.value)">
    <div class="bl-found" id="bl-found"></div>
  </div>`;
}
function blockKeys(c) { return (c.copies || [c]).map(x => keyOfUrl(x.url)); }
function renderBlockList() {
  const el = document.getElementById('bl-list'); if (!el) return;
  const byKey = new Map(); state.channels.forEach(c => blockKeys(c).forEach(k => byKey.set(k, c)));
  const seen = new Set(), rows = [];
  for (const k of state.blockEdit) {
    const c = byKey.get(k);
    if (c && seen.has(c)) continue;
    if (c) seen.add(c);
    rows.push(`<div class="bl-row"><span>${c ? esc(nameWithoutTags(c.name)) : 'A channel not in this list'}</span><small>${c ? esc(c.group) : ''}</small>
      <button type="button" data-k="${esc(k)}" data-click="unblockChannel(this.dataset.k)">Unblock</button></div>`);
  }
  el.innerHTML = rows.join('') || '<p class="set-hint">None.</p>';
}
function findBlock(q) {
  const el = document.getElementById('bl-found'); if (!el) return;
  q = normalize(q.trim());
  if (q.length < 2) { el.innerHTML = ''; return; }
  const ticked = new Set([...document.querySelectorAll('#al-list input:checked')].map(i => i.value));
  const hits = state.channels.filter(c => ticked.has(c.group) && !blockKeys(c).some(k => state.blockEdit.has(k)) && matchesAll(normalize(c.name), q)).slice(0, 12);
  el.innerHTML = hits.map(c => `<div class="bl-row"><span>${esc(nameWithoutTags(c.name))}</span><small>${esc(c.group)}</small>
    <button type="button" data-idx="${c.idx}" data-click="blockChannel(this.dataset.idx)">Block</button></div>`).join('')
    || '<p class="set-hint">No channel in the ticked categories matches.</p>';
}
function blockChannel(idx) {
  const c = state.channels[Number(idx)]; if (!c) return;
  blockKeys(c).forEach(k => state.blockEdit.add(k));
  renderBlockList(); findBlock(document.getElementById('bl-find').value);
}
function unblockChannel(k) {
  const byKey = new Map(); state.channels.forEach(c => blockKeys(c).forEach(x => byKey.set(x, c)));
  const c = byKey.get(k);
  (c ? blockKeys(c) : [k]).forEach(x => state.blockEdit.delete(x));
  renderBlockList(); findBlock(document.getElementById('bl-find').value);
}
function toggleKidForm() {
  const on = document.getElementById('pp-kids').checked;
  document.getElementById('pp-allow').hidden = !on;
  const bl = document.getElementById('pp-block'); if (bl) bl.hidden = !on;
  const a = document.querySelector('.pp-admin'); if (a) a.hidden = on;
  if (on) { const ad = document.getElementById('pp-admin'); if (ad) ad.checked = false; }
  toggleAllowCat();
}
function toggleAllowCat() {
  const n = document.querySelectorAll('#al-list input:checked').length, el = document.getElementById('al-n');
  if (el) el.textContent = `${n} ticked`;
}
function filterAllow(q) {
  q = q.trim().toLowerCase();
  document.querySelectorAll('#al-list .al-row').forEach(r => { r.hidden = !!q && !r.dataset.name.includes(q); });
}
function allowAll(on) {
  document.querySelectorAll('#al-list .al-row:not([hidden]) input:not(:disabled)').forEach(i => { i.checked = on; });
  toggleAllowCat();
}
function pickPersonColor(btn) {
  document.querySelectorAll('.pp-c').forEach(b => { b.classList.toggle('on', b === btn); b.setAttribute('aria-checked', String(b === btn)); });
}
async function savePerson(id) {
  const body = { name: document.getElementById('pp-name').value.trim() };
  const on = document.querySelector('.pp-c.on'); if (on) body.color = on.dataset.c;
  const pin = document.getElementById('pp-pin').value;
  const nopin = document.getElementById('pp-nopin');
  if (pin) body.pin = pin; else if (nopin && nopin.checked) body.pin = null;
  const adm = document.getElementById('pp-admin'); if (adm) body.admin = adm.checked;
  const kids = document.getElementById('pp-kids');
  if (kids) {
    body.kids = kids.checked;
    if (kids.checked) {
      body.admin = false;
      const list = document.getElementById('al-list');
      if (list) body.allow = [...list.querySelectorAll('input:checked')].map(i => i.value);
      if (list && !body.allow.length) { document.getElementById('pp-err').textContent = 'Tick at least one category for a kid’s profile'; return; }
      if (document.getElementById('pp-block')) body.block = [...state.blockEdit];
    }
  }
  const err = document.getElementById('pp-err');
  let d = {};
  try {
    const r = await pfetch(`${PROXY}/people/save${id ? '?id=' + encodeURIComponent(id) : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    d = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = d.error || `Couldn’t save (HTTP ${r.status})`; return; }
  } catch { err.textContent = 'Can’t reach the proxy'; return; }
  if (d.first) {
    // This browser is now the first person (the admin): start again as them
    try { localStorage.setItem('crumbelton_person', d.person.id); sessionStorage.setItem('crumbelton_picked', '1'); } catch {}
    toast(`Profiles are on. You’re ${d.person.name}.`, 3000);
    setTimeout(() => location.reload(), 700);
    return;
  }
  toast(id ? `Saved ${d.person.name}` : `Added ${d.person.name}`, 2500);
  closeModal();
  if (id && id === ppl.me) await loadMe(); else await loadPeople();
}
async function armDeletePerson(btn) {
  const n = Number(btn.dataset.n) || 0, name = btn.dataset.name;
  if (!btn.classList.contains('armed')) {
    btn.classList.add('armed', 'danger-btn');
    btn.textContent = n ? `Delete ${name} and ${n} recording${n === 1 ? '' : 's'}?` : `Delete ${name}?`;
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove('armed', 'danger-btn'); btn.textContent = 'Delete'; } }, 5000);
    return;
  }
  try {
    const r = await pfetch(`${PROXY}/people/delete?id=${encodeURIComponent(btn.dataset.id)}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error || 'Couldn’t delete that profile', 4000); return; }
    toast(`Deleted ${name}${d.recordings ? ` and ${d.recordings} recording${d.recordings === 1 ? '' : 's'}` : ''}`, 3500);
  } catch { toast('Can’t reach the proxy', 3000); return; }
  refreshRecs();
  loadPeople();
}

