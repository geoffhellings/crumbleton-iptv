// ═════════ PROFILES ═════════
function getProfiles() { return lsGet(K.profiles, []); }
function saveProfiles(p) { lsSet(K.profiles, p); }
function addProfile(profile) {
  if (!me.manage) return;   // saved logins are shared: admins only (the proxy refuses the rest)
  const profiles = getProfiles();
  const i = profiles.findIndex(p => p.url === profile.url && p.user === profile.user && p.mode === profile.mode);
  if (i >= 0) profiles.splice(i, 1);
  profiles.unshift(profile);
  saveProfiles(profiles.slice(0, 10));
}
function deleteProfile(idx) {
  if (!me.manage) { toast('Only an admin can delete saved logins', 3500); return; }
  const profiles = getProfiles();
  const [p] = profiles.splice(idx, 1);
  saveProfiles(profiles);
  if (p) idbDel(profileKeyOf(p)).catch(() => {});
  if (p && isUpload(p) && !profiles.some(o => o.url === p.url)) dropUpload(p.url);
  renderProfiles();
}

// ═════════ UPLOADED PLAYLISTS ═════════
// An admin can give the proxy an M3U file instead of a link (server uploads.js). The proxy keeps it encrypted and
// answers with a link "upload:<id>", which the saved login keeps as its url; /playlist reads it like any other.
// An uploaded login is always saved for every screen: the proxy removes files no saved login points to.
const isUpload = p => !!p && p.mode === 'm3u' && /^upload:[0-9a-f]{32}$/.test(p.url || '');
function loginKind(p) { return isUpload(p) ? 'Uploaded playlist' : p.mode === 'm3u' ? 'M3U playlist' : esc(p.host) + ' · ' + esc(p.shown || p.user); }
function m3uFilePicked(input) {
  const f = input.files && input.files[0];
  document.getElementById('m3u-file-name').textContent = f ? `${f.name} (${fmtBytes(Math.max(f.size, 1000))})` : '';
  if (!f) return;
  document.getElementById('m3u-url').value = '';
  const name = document.getElementById('profile-name-m3u');
  if (!name.value.trim()) name.value = f.name.replace(/\.m3u8?$/i, '').slice(0, 60);
}
function m3uUrlTyped() {
  const file = document.getElementById('m3u-file');
  if (file.value && document.getElementById('m3u-url').value.trim()) { file.value = ''; document.getElementById('m3u-file-name').textContent = ''; }
}
// Sends the file; resolves the link to save. Throws with the proxy's own message.
async function uploadPlaylist(file) {
  if (!me.manage) throw new Error('Only an admin can upload a playlist.');
  if (file.size > 32 * 1024 * 1024) throw new Error('That file is too big (32 MB at most).');
  const r = await pfetch(`${PROXY}/playlists/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file,
    headers: { 'Content-Type': 'application/octet-stream' } });
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok || !d.link) throw new Error(d.error || `The proxy didn’t take the file (HTTP ${r.status}).`);
  return d;
}
function dropUpload(link) {
  pfetch(`${PROXY}/playlists/delete?link=${encodeURIComponent(link)}`, { method: 'POST' }).catch(() => {});
}
// ✎ on an uploaded login → Upload a newer file: the new file replaces the old under the same saved login
function replaceUpload(i) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = document.getElementById('m3u-file').accept;
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    const ps = getProfiles(), p = ps[i];
    if (!isUpload(p)) return;
    try {
      toast('Uploading ' + f.name + '…', 2500);
      const d = await uploadPlaylist(f);
      const old = p.url, wasCurrent = profileKeyOf(p) === state.profileKey;
      idbDel(profileKeyOf(p)).catch(() => {});
      p.url = d.link;
      saveProfiles(ps);
      if (!ps.some(o => o.url === old)) dropUpload(old);
      closeModal();
      renderProfiles();
      toast(`${p.name}: ${d.channels} channels`, 3500);
      if (wasCurrent) connect(p);
    } catch (e) { toast(e.message, 5000); }
  });
  input.click();
}
function profileKeyOf(p) { return `${p.mode}|${p.url}|${p.user || ''}`; }

function renderProfiles() {
  const profiles = getProfiles();
  const section = document.getElementById('profiles-section');
  const list = document.getElementById('profiles-list');
  if (!profiles.length) { section.style.display = 'none'; const add = document.getElementById('add-login'); if (add) add.open = true; return; }
  section.style.display = 'block';
  const on = appOn();
  list.innerHTML = profiles.map((p, i) => { const cur = on && profileKeyOf(p) === state.profileKey; return `
    <div class="profile-item${cur ? ' cur' : ''}" data-click="loadProfile(${i})">
      <div class="profile-item-info">
        <div class="profile-item-name">${esc(p.name)}${cur ? '<span class="pp-you">In use</span>' : ''}</div>
        <div class="profile-item-sub">${!me.manage ? '' : loginKind(p) + ' · '}${streamsText(p)}</div>
      </div>
      <div class="profile-item-actions">
        <button class="profile-edit" data-click="stop:editProfile(${i})" title="Rename / change streams allowed">${ic('edit', 'sm')}</button>
        <button class="profile-del" data-click="stop:deleteProfile(${i})" title="Delete this login">✕</button>
      </div>
      ${cur ? '' : `<button class="profile-watch primary" data-click="stop:loadProfile(${i})">Watch</button>`}
    </div>`; }).join('');
  const add = document.getElementById('add-login'); if (add && !profiles.length) add.open = true;
}

function loadProfile(idx) {
  const p = getProfiles()[idx];
  if (!p) return;
  if (appOn() && profileKeyOf(p) === state.profileKey) { closeSettings(); return; }   // the one already on
  if (appOn()) stopStream();
  connect(p).catch(showLoginError);
}

function toggleSaveName() {
  const on = document.getElementById('save-creds').checked;
  const el = document.getElementById('profile-name');
  el.style.display = on ? 'block' : 'none'; if (on) el.focus();
}
function toggleSaveNameM3U() {
  const on = document.getElementById('save-creds-m3u').checked;
  const el = document.getElementById('profile-name-m3u');
  el.style.display = on ? 'block' : 'none'; if (on) el.focus();
}

// v7: channel links are no longer rewritten by the proxy. Convert saved favourites /
// recents / last channel from the old wrapped form (http://localhost:3000/stream?url=...).
function unwrapOld(u) {
  try {
    const x = new URL(u, location.origin);
    if (x.pathname === '/stream' && x.searchParams.get('url')) return x.searchParams.get('url');
  } catch {}
  return u;
}
(function migrateV8() {
  const ps = lsGet(K.profiles, []);
  if (ps.some(p => p.maxStreams === undefined)) { ps.forEach(p => { if (p.maxStreams === undefined) p.maxStreams = 2; }); lsSet(K.profiles, ps); }
})();
(function migrateV7() {
  if (localStorage.getItem('crumbelton_v7')) return;
  lsSet(K.favs, [...new Set(lsGet(K.favs, []).map(unwrapOld))]);
  lsSet(K.recent, [...new Set(lsGet(K.recent, []).map(unwrapOld))]);
  const last = lsGet(K.last, {});
  Object.values(last).forEach(v => { if (v && v.url) v.url = unwrapOld(v.url); });
  lsSet(K.last, last);
  localStorage.setItem('crumbelton_v7', '1');
})();

// v11: convert saved favourites / recent / last channel to keys without the login.
// Returns true if anything changed. Runs at start-up and whenever the shared copy arrives.
function migrateKeysV11() {
  let changed = false;
  for (const k of [K.favs, K.recent]) {
    const list = lsGet(k, []);
    if (!Array.isArray(list)) continue;
    const norm = [...new Set(list.map(normKey))];
    if (norm.length !== list.length || norm.some((x, i) => x !== list[i])) { lsSet(k, norm); changed = true; }
  }
  const last = lsGet(K.last, {});
  let lastChanged = false;
  Object.values(last).forEach(v => { if (v && v.url && normKey(v.url) !== v.url) { v.url = normKey(v.url); lastChanged = true; } });
  if (lastChanged) lsSet(K.last, last);
  return changed || lastChanged;
}
migrateKeysV11();

window.addEventListener('DOMContentLoaded', async () => {
  // With profiles: "Who's watching?" first (and only then this person's favourites and settings)
  if (!(await whoGate())) return;   // (the page stays hidden behind the picker; picking reloads it)
  document.body.dataset.started = '1';
  // A kid's profile on a new visit: whatever a grown-up opened before is over
  if (pplMe() && pplMe().kids && !kidOpen()) { try { await pfetch(`${PROXY}/people/override/end`, { method: 'POST' }); } catch {} }
  updateKidUi();
  renderProfiles();
  loadMe();
  await checkProxy();   // waits for the first sync: the saved logins and this person's lists
  autoStart();
  // Clear anything the browser autofilled into the Xtream fields
  setTimeout(() => {
    ['server-url', 'username', 'password'].forEach(id => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = '';
    });
  }, 300);
});

// ═════════ PROXY STATUS ═════════
let proxyOnline = false;
async function checkProxy() {
  try {
    const res = await fetch(`${PROXY}/health`, { signal: AbortSignal.timeout(2000) });
    const h = await res.json();
    proxyOnline = h.status === 'ok';
    window.proxyPin = !!h.pin;
    if (proxyOnline && h.version >= 9) await startSync();
  } catch { proxyOnline = false; }
  renderProxyStatus();
}
function renderProxyStatus() {
  let el = document.getElementById('proxy-status');
  if (!el) {
    el = document.createElement('div');
    el.id = 'proxy-status';
    el.style.cssText = `margin-top:14px; padding:10px 14px; border-radius:2px;
      font-family:var(--font-ui); font-size:12px; display:flex; align-items:center; gap:8px; border:1px solid;`;
    document.getElementById('set-status').appendChild(el);
  }
  el.classList.toggle('ok', !!proxyOnline);
  const c = proxyOnline ? '#4ff7a0' : '#f7c94f';
  el.style.background = proxyOnline ? 'rgba(79,247,160,0.06)' : 'rgba(247,201,79,0.06)';
  el.style.borderColor = proxyOnline ? 'rgba(79,247,160,0.2)' : 'rgba(247,201,79,0.2)';
  el.style.color = c;
  el.innerHTML = `<span style="width:6px;height:6px;border-radius:50%;background:${c};display:inline-block;box-shadow:0 0 6px ${c}"></span> ` +
    (proxyOnline ? 'Proxy online' : 'Proxy offline · start it (START.bat or the Docker container)');
}

// ═════════ LOGIN ═════════
function switchTab(tab) {
  state.mode = tab;
  document.querySelectorAll('.login-tab').forEach((t, i) =>
    t.classList.toggle('active', (i === 0 && tab === 'xtream') || (i === 1 && tab === 'm3u')));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.getElementById('tab-' + tab).classList.add('active');
}

function showLoginError(e) {
  openSettings('tv');
  const err = document.getElementById('login-error');
  err.textContent = (e && e.message) || 'Connection failed.';
  err.style.display = 'block';
  const btn = document.getElementById('connect-btn');
  btn.disabled = false; btn.textContent = 'Connect';
}

async function handleConnect() {
  document.getElementById('login-error').style.display = 'none';
  if (appOn()) stopStream();
  try {
    let p;
    if (state.mode === 'xtream') {
      let url = document.getElementById('server-url').value.trim();
      const user = document.getElementById('username').value.trim();
      const pass = document.getElementById('password').value.trim();
      if (!url || !user || !pass) throw new Error('All fields required.');
      if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
      url = url.replace(/\/+$/, '');
      const host = new URL(url).hostname;
      p = { mode: 'xtream', name: document.getElementById('profile-name').value.trim() || host, url, host, user, pass,
            maxStreams: Math.max(0, Number(document.getElementById('max-streams').value) || 0) };
      if (document.getElementById('save-creds').checked) addProfile(p);
    } else {
      let url = document.getElementById('m3u-url').value.trim();
      const fileInput = document.getElementById('m3u-file'), file = fileInput.files && fileInput.files[0];
      if (!url && !file) throw new Error('Paste an M3U URL or choose a playlist file.');
      if (!url) {
        const btn = document.getElementById('connect-btn');
        btn.disabled = true; btn.textContent = 'Uploading…';
        url = (await uploadPlaylist(file)).link;
        fileInput.value = '';
        document.getElementById('m3u-file-name').textContent = '';
      }
      p = { mode: 'm3u', name: document.getElementById('profile-name-m3u').value.trim() || (file ? file.name.replace(/\.m3u8?$/i, '') : 'M3U Playlist'), url,
            maxStreams: Math.max(0, Number(document.getElementById('max-streams-m3u').value) || 0) };
      if (isUpload(p) || document.getElementById('save-creds-m3u').checked) addProfile(p);
    }
    await connect(p);
  } catch (e) { showLoginError(e); }
}

function playlistUrlOf(p) {
  return p.mode === 'xtream'
    ? `${p.url}/get.php?username=${encodeURIComponent(p.user)}&password=${encodeURIComponent(p.pass)}&type=m3u_plus&output=ts`
    : p.url;
}

// Sign in: use the saved channel list right away if there is one, refresh it in the background
async function connect(p) {
  const btn = document.getElementById('connect-btn');
  btn.disabled = true; btn.textContent = 'Connecting...';
  state.mode = p.mode;
  state.server = p.mode === 'xtream' ? p.url : '';
  state.user = p.user || ''; state.pass = p.pass || '';
  state.profileKey = profileKeyOf(p);
  state.profileName = p.name;
  state.maxStreams = p.maxStreams ?? 2;

  let cached = null;
  try { cached = await idbGet(state.profileKey); } catch {}

  if (cached && cached.channels && cached.channels.length) {
    state.tvgUrl = cached.tvgUrl || '';
    setChannels(cached.channels);
    launchApp();
    refreshPlaylistInBackground(p, cached);
    return;
  }

  showLoading('Fetching channel list...');
  setLoadProgress(15);
  const text = await fetchPlaylist(p);
  setLoadProgress(60, 'Reading channels...');
  const channels = parseM3U(text);
  if (!channels.length) throw new Error('No channels found in playlist.');
  setChannels(channels);
  state.tvgUrl = parseM3U.tvgUrl;
  idbSet(state.profileKey, { channels, tvgUrl: state.tvgUrl, savedAt: Date.now() }).catch(() => {});
  setLoadProgress(100, `Loaded ${channels.length.toLocaleString()} channels`);
  setTimeout(launchApp, 300);
}

async function fetchPlaylist(p) {
  let res;
  try {
    res = await pfetch(`${PROXY}/playlist?url=${encodeURIComponent(playlistUrlOf(p))}`);
  } catch (e) {
    if (/PIN/.test(e.message)) throw e;
    throw new Error('Could not reach the proxy. Make sure it is running, then try again.');
  }
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new Error(res.status === 401 || res.status === 403 || /HTTP 40[13]/.test(msg)
      ? 'The provider refused the login. Check username and password.'
      : `Could not fetch the channel list (${msg || 'HTTP ' + res.status}).`);
  }
  return res.text();
}

async function refreshPlaylistInBackground(p, cached) {
  const key = state.profileKey;
  try {
    const text = await fetchPlaylist(p);
    const channels = parseM3U(text);
    if (state.profileKey !== key || !channels.length) return;
    state.tvgUrl = parseM3U.tvgUrl;
    idbSet(key, { channels, tvgUrl: state.tvgUrl, savedAt: Date.now() }).catch(() => {});
    const changed = channels.length !== cached.channels.length ||
      channels.some((c, i) => c.url !== cached.channels[i].url || c.name !== cached.channels[i].name);
    if (!changed) return;
    const curUrl = state.current && state.current.url;
    setChannels(channels);
    if (curUrl) state.current = state.channels.find(c => c.url === curUrl) || state.current;
    // The stats and the second picture still hold the old list's objects: point them at the new ones
    if (state.stats && state.stats.ch && state.stats.ch.url === curUrl) state.stats.ch = state.current;
    if (state.two && state.two.ch) state.two.ch = state.channels.find(c => c.url === state.two.ch.url) || state.two.ch;
    buildCategories();
    renderCategories();
    applyFilter();
    updateTopbar();
    toast(`Channel list updated · ${channels.length.toLocaleString()} channels`);
  } catch (e) {
    if (state.profileKey === key) toast('Using saved channel list (could not refresh it)');
  }
}

// ═════════ SAVED CHANNEL LISTS (IndexedDB) ═════════
function idbOpen() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('crumbelton', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('playlists');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbTx(mode, fn) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('playlists', mode);
    const req = fn(tx.objectStore('playlists'));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
  });
}
const idbGet = key => idbTx('readonly', s => s.get(key));
const idbSet = (key, val) => idbTx('readwrite', s => s.put(val, key));
const idbDel = key => idbTx('readwrite', s => s.delete(key));

