// ═════════ REMINDERS (shows still to come) ═════════
// Saved as { k: channel key, n: channel name, s: start (s), e: end (s), t: title }. They are shared settings,
// so a reminder set on the phone also pops up on the TV. Which ones this browser has already shown
// is kept here only (crumbelton_remind_seen). A reminder is dropped once its show has ended.
const REMIND_LEAD = 60;   // pop up this many seconds before the start
function getReminders() {
  const now = Date.now() / 1000;
  const list = lsGet(K.reminders, []);
  return Array.isArray(list) ? list.filter(r => r && typeof r.k === 'string' && r.e > now) : [];
}
function remId(r) { return r.k + '|' + r.s; }
function hasReminder(ch, s) { return getReminders().some(r => r.k === chKey(ch) && r.s === s); }
function toggleReminder(ch, s, e, title) {
  const k = chKey(ch), list = getReminders();
  const i = list.findIndex(r => r.k === k && r.s === s);
  if (i >= 0) {
    list.splice(i, 1);
    toast(`Reminder cancelled: ${title}`, 2500);
  } else {
    list.push({ k, n: ch.name, s, e, t: title });
    askNotify();   // still inside the click, which browsers require before they ask
    list.sort((a, b) => a.s - b.s);
    toast(`Reminder set: ${title} · ${fmtDay(s * 1000)} on ${ch.name}`, 3500);
  }
  lsSet(K.reminders, list);
  refreshReminderViews();
}
function remindBtn(ch, s) {
  const on = hasReminder(ch, s);
  return `<button class="remind-btn${on ? ' on' : ''}" data-click="remindNext()" title="${on ? 'Cancel the reminder' : 'Remind me when it starts'}" aria-pressed="${on}">${ic('bell')}<span class="simple-only nx-lbl">${on ? 'Reminder set' : 'Remind me'}</span></button>`;
}
function remindNext() {
  const ch = state.current;
  if (!ch) return;
  const t = Date.now() / 1000;
  const p = (epgList(ch) || []).find(x => x[0] > t);
  if (p) toggleReminder(ch, p[0], p[1], p[2]);
}
function refreshReminderViews() {
  const n = getReminders().length;
  const v = document.getElementById('acct-remind-val');
  if (v) v.textContent = n ? String(n) : '';
  updateBell();
  if (state.current) renderGuide(state.current);
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false, true);
  if (document.getElementById('modal-back').classList.contains('open') && document.getElementById('rem-list')) openReminders();
}
function openReminders() {
  const list = getReminders();
  const rows = list.map(r => `<div class="rem-row"><div><b>${esc(r.t)}</b><span>${esc(fmtDay(r.s * 1000))} · ${esc(r.n)}</span></div>
    <button data-id="${esc(remId(r))}" data-click="cancelReminder(this.dataset.id)">Cancel</button></div>`).join('');
  openModal(`<h3>Reminders</h3>
    <p>${list.length ? 'A reminder pops up on every screen a minute before the show starts.' : 'No reminders. In the Guide, click a show that is still to come, or use the bell next to “Next” under the player.'}</p>
    <div class="rem-list" id="rem-list">${rows}</div>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Close</button></div>`);
}
function cancelReminder(id) {
  const r = getReminders().find(x => remId(x) === id);
  if (!r) return;
  lsSet(K.reminders, getReminders().filter(x => remId(x) !== id));
  toast(`Reminder cancelled: ${r.t}`, 2500);
  refreshReminderViews();
}
// Every 15 s: pop up the next reminder that is due and not yet shown on this screen
let remindHideTimer = null;
function checkReminders() {
  const v = document.getElementById('acct-remind-val');
  const list = getReminders();
  if (v) v.textContent = list.length ? String(list.length) : '';
  updateBell();
  if (document.getElementById('app').style.display !== 'flex') return;
  if (document.getElementById('remind-pop').classList.contains('show')) return;
  const now = Date.now() / 1000;
  const seenList = lsGet(K.remindSeen, []);
  const seen = new Set(Array.isArray(seenList) ? seenList : []);
  const r = list.find(x => x.s - REMIND_LEAD <= now && !seen.has(remId(x)));
  if (!r) return;
  // Remember it here (keeping only ids that still matter) so a reload doesn't show it again
  const live = new Set(list.map(remId));
  try { localStorage.setItem(K.remindSeen, JSON.stringify([...seen].filter(id => live.has(id)).concat(remId(r)))); } catch {}
  const ch = state.channels.find(c => chKey(c) === r.k);
  if (ch && state.current === ch) { toast(`Starting now: ${r.t}`, 4000); setTimeout(checkReminders, 4500); return; }
  showReminderPop(r, ch);
  notifyReminder(r, ch);
}
// System notifications for reminders, for when the player is in a background tab, minimized or behind
// another window. Shown through a tiny service worker (notify-sw.js, no fetch handler), because Android
// Chrome allows notifications only that way. If they are refused or not supported, the pop-up above is all.
function notifySupported() { return window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator; }
function askNotify() {
  if (!notifySupported() || Notification.permission !== 'default') return;
  try { Notification.requestPermission().catch(() => {}); } catch {}
}
async function notifyReminder(r, ch) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;   // in view: the pop-up is enough
  try {
    const reg = await navigator.serviceWorker.register('/notify-sw.js');
    await navigator.serviceWorker.ready;
    const startMs = r.s * 1000;
    await reg.showNotification((startMs > Date.now() ? `Starts ${fmtTime(startMs)}: ` : 'Starting now: ') + r.t, {
      body: ch ? ch.name : r.n, tag: 'crumbelton-' + remId(r), icon: '/icons/icon-192.png?v=20', badge: '/icons/icon-192.png?v=20',
    });
  } catch (e) { console.warn('[remind] notification failed', e); }
}
function showReminderPop(r, ch) {
  const pop = document.getElementById('remind-pop');
  const startMs = r.s * 1000;
  const when = startMs > Date.now() ? `Starts ${fmtTime(startMs)}` : `Started ${fmtTime(startMs)}`;
  pop.innerHTML = `${ic('bell')}<div class="rp-text"><b>${esc(r.t)}</b><span>${when} · ${esc(ch ? ch.name : r.n)}</span></div>
    ${ch ? `<button class="primary" data-click="remindWatch(${ch.idx})">Watch</button>` : ''}<button data-click="hideReminderPop()">Dismiss</button>`;
  // In fullscreen only the player is visible: show the pop-up inside it
  (document.fullscreenElement || document.body).appendChild(pop);
  pop.classList.add('show');
  const a = document.activeElement;
  if (!a || !/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) pop.querySelector('button').focus({ preventScroll: true });
  clearTimeout(remindHideTimer);
  remindHideTimer = setTimeout(hideReminderPop, Math.max(60e3, Math.min(r.e * 1000 - Date.now(), 30 * 60e3)));
}
function hideReminderPop() {
  const pop = document.getElementById('remind-pop');
  clearTimeout(remindHideTimer);
  const hadFocus = pop.contains(document.activeElement);
  pop.classList.remove('show');
  pop.innerHTML = '';
  if (pop.parentNode !== document.body) document.body.appendChild(pop);
  if (hadFocus) document.getElementById('player-main').focus({ preventScroll: true });
  setTimeout(checkReminders, 500);   // another one may be due
}
function remindWatch(idx) {
  hideReminderPop();
  closeGuide(); closeModal();
  playChannel(idx);
}
setInterval(checkReminders, 15000);

// ═════════ WHO'S WATCHING (admins only) ═════════
// The proxy decides who is an admin: every browser on a proxy without a PIN, otherwise a browser
// that entered ADMIN_PIN (account menu → Admin…). The list shows channel, device and address only.
const me = { admin: false, canUnlock: false, manage: false };
// The tab's title names the provider only for those who manage the logins
function setTitle() { let h = 'M3U'; try { if (state.server) h = new URL(state.server).hostname; } catch {} document.title = me.manage ? 'CRUMBELTON · ' + h : 'CRUMBELTON'; }
async function loadMe() {
  try { const r = await pfetch(`${PROXY}/me`); if (r.ok) Object.assign(me, await r.json()); } catch {}
  document.getElementById('watching-btn').style.display = me.admin ? '' : 'none';
  updateLockUi();
  if (settingsOpen()) renderSetWatching();
  // admin rights end an hour after the PIN: look again then, so the admin parts hide and Unlock shows
  clearTimeout(loadMe.timer);
  if (me.adminFor > 0) loadMe.timer = setTimeout(loadMe, Math.min(me.adminFor + 1000, 2 ** 31 - 1));
  document.getElementById('admin-btn').style.display = !me.admin && me.canUnlock ? '' : 'none';
  document.getElementById('admin-btn').textContent = me.adminLapsed && me.person && me.person.admin ? 'Unlock admin settings (your PIN)' : 'Unlock with the admin PIN';
  document.body.classList.toggle('no-manage', !me.manage);
  if (appOn()) setTitle();
  loadPeople();
  if (settingsOpen()) renderSettings();
  if (typeof renderProfiles === 'function') renderProfiles();
}
function openAdminUnlock() {
  const own = me.adminLapsed && me.person && me.person.admin;
  openModal(`<h3>Admin</h3>
    <p>${own ? 'Admin settings need your PIN again: they stay open for an hour after it.'
      : 'Enter the admin PIN to manage this proxy and see who’s watching. It stays open on this browser for an hour.'}</p>
    <form data-submit="adminUnlock(event)">
      <label for="admin-pin">${own ? 'Your PIN' : 'Admin PIN'}</label>
      <input id="admin-pin" type="password" autocomplete="off" maxlength="100">
      <div class="admin-err" id="admin-err" role="alert"></div>
      <div class="modal-actions"><button type="button" data-click="closeModal()">Cancel</button><button class="primary" type="submit">Unlock</button></div>
    </form>`);
  document.getElementById('admin-pin').focus();
}
async function adminUnlock(e) {
  e.preventDefault();
  const input = document.getElementById('admin-pin'), err = document.getElementById('admin-err');
  err.textContent = '';
  try {
    const r = await pfetch(`${PROXY}/admin/unlock`, { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ pin: input.value }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.admin) { await loadMe(); if (settingsOpen()) { closeModal(); renderSettings(); toast('This browser is an admin now', 2500); } else openWatching(); return; }
    err.textContent = d.error || `Could not unlock (HTTP ${r.status})`;
  } catch { err.textContent = 'The proxy did not answer.'; }
  input.value = ''; input.focus();
}
async function adminLock() {
  try { await pfetch(`${PROXY}/admin/lock`, { method: 'POST' }); } catch {}
  closeModal(); await loadMe();
  toast('This browser is no longer an admin', 2500);
}
function fmtFor(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'just started';
  return m < 60 ? `for ${m} min` : `for ${Math.floor(m / 60)} h ${m % 60} min`;
}
// Stop needs two clicks (Stop → Sure?) so a stray click or remote press can't end someone's show
async function adminStop(btn) {
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1'; btn.textContent = 'Sure?';
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Stop'; } }, 4000);
    return;
  }
  btn.disabled = true;
  try {
    const r = await pfetch(`${PROXY}/admin/stop?id=${encodeURIComponent(btn.dataset.id)}`, { method: 'POST' });
    toast(r.ok ? `Stopped ${btn.dataset.what}` : r.status === 404 ? 'That stream had already ended' : `Could not stop it (HTTP ${r.status})`, 3500);
  } catch { toast('The proxy did not answer', 3000); }
  delete btn.dataset.armed;   // else renderSetWatching takes it for a "Sure?" still waiting and keeps the old list
  if (document.getElementById('watch-list')) openWatching();
  renderSetWatching();
}
let watchTimer = null;
async function openWatching(auto) {
  clearTimeout(watchTimer);
  let d = null;
  try { const r = await pfetch(`${PROXY}/watching?sid=${state.playSid || ''}${state.tsid ? '&ts=' + state.tsid : ''}`); if (r.ok) d = await r.json(); else if (r.status === 403) { await loadMe(); toast('Admins only', 2500); closeModal(); return; } } catch {}
  // A timed refresh never re-opens the window once it has been closed (or replaced by another one)
  const watchOpen = () => !!document.getElementById('watch-list') && document.getElementById('modal-back').classList.contains('open');
  if (auto && !watchOpen()) return;
  const list = d ? d.list : null;
  const n = list ? list.length : 0;
  const rows = !list || n ? watchRows(d) : '';
  openModal(`<h3>Who's watching</h3>
    <p>${!list ? '' : n ? `${n} stream${n === 1 ? '' : 's'} playing through this proxy.` : 'Nobody is watching right now.'}</p>
    <div class="rem-list" id="watch-list">${rows}</div>
    <div class="modal-actions">${me.canUnlock ? '<button class="left" data-click="adminLock()">Leave admin</button>' : ''}
      <button data-click="openWatching()">Refresh</button><button class="primary" data-click="closeModal()">Close</button></div>`);
  watchTimer = setTimeout(() => { if (watchOpen()) openWatching(true); }, 5000);
}
function watchRows(d) {
  const list = d ? d.list : null;
  return !list ? '<p>Could not load the list.</p>'
    : list.map(w => `<div class="rem-row"><div><b>${esc(w.ch)}${w.you ? '<span class="watch-you">this screen</span>' : ''}</b>
        <span>${w.person ? esc(w.person) + ' · ' : ''}${esc(w.device)}${w.ip ? ' · ' + esc(w.ip) : ''} · ${fmtFor(d.at - w.since)}${w.shared ? ` · <b class="w-shared" title="One connection to the provider, counted as one stream">shares a stream with ${w.shared} more</b>` : ''}</span></div>
        <button data-id="${esc(w.id)}" data-what="${esc(w.ch + ' on ' + w.device)}" data-click="adminStop(this)" title="End this stream and free its slot">Stop</button></div>`).join('')
      || '<p class="set-hint">Nobody is watching right now.</p>';
}
// The same list inside Settings → Admin, kept fresh while Settings is open
let setWatchTimer = 0;
async function renderSetWatching() {
  clearTimeout(setWatchTimer);
  const box = document.getElementById('set-watch');
  if (!box) return;
  if (!me.admin || !settingsOpen()) { box.hidden = true; box.innerHTML = ''; return; }
  let d = null;
  try { const r = await pfetch(`${PROXY}/watching?sid=${state.playSid || ''}${state.tsid ? '&ts=' + state.tsid : ''}`); if (r.ok) d = await r.json(); } catch {}
  if (!me.admin || !settingsOpen()) return;
  if (!box.querySelector('[data-armed]')) box.innerHTML = watchRows(d);   // don't redraw under a "Sure?"
  box.hidden = false;
  const snd = document.getElementById('set-sound'), line = soundFixLine(d && d.sound);
  snd.textContent = line; snd.hidden = !line;
  setWatchTimer = setTimeout(renderSetWatching, 10000);
}

// ═════════ LIVE NOW (every live event, all sports categories) ═════════
function liveChannels() {
  const hidden = getHidden();
  return state.channels
    .filter(c => c._ev && !hidden.has(c.group) && eventStatus(c).k === 'live')
    .sort((a, b) => b._ev.start - a._ev.start);
}
// Events go live / end as time passes: refresh counts every minute (only re-draw if they changed)
let liveSig = '';
setInterval(() => {
  if (document.getElementById('app').style.display !== 'flex' || !state.eventGroups.size) return;
  const sig = state.channels.filter(c => c._ev && eventStatus(c).k === 'live').length + '|' + Math.floor(Date.now() / 900000);
  if (sig === liveSig) return;
  liveSig = sig;
  const hadFocus = document.activeElement && document.activeElement.closest && document.activeElement.closest('#category-list, #channel-list');
  renderCategories();
  if (!hadFocus && (state.currentCat === 'live' || state.eventGroups.has(state.currentCat))) applyFilter(true);
}, 60000);

// ═════════ SETTINGS PAGE (and the start: who's watching → straight to TV) ═════════
const appOn = () => document.getElementById('app').style.display === 'flex';
function settingsOpen() { return document.getElementById('login-screen').style.display === 'flex'; }
// After "Who's watching?": connect with this screen's last saved login (or the first one) without asking.
// No saved login, the proxy offline, or the connection failing: the Settings page instead.
async function autoStart() {
  document.body.classList.remove('booting');
  const ps = getProfiles();
  const p = ps.find(x => profileKeyOf(x) === localStorage.getItem('crumbelton_login')) || ps[0];
  if (!p || !proxyOnline) { openSettings(p ? '' : 'tv'); return; }
  showLoading(`Connecting to ${p.name}…`);
  try { await connect(p); } catch (e) { showLoginError(e); }
}
function openSettings(section) {
  closeModal();
  const m = document.getElementById('acct-menu'); if (m && m.classList.contains('open')) toggleAcctMenu();
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('loading-overlay').style.display = 'none';
  document.getElementById('add-login').open = !getProfiles().length;   // open only when there's none yet
  renderSettings();
  refreshRecs().then(renderSetRec);
  // one section at a time (UI-ROADMAP stage 8): the one asked for, else the last one shown, else Profiles (TV service before connecting)
  showSetSec(typeof section === 'string' && section ? section : appOn() ? setSecPicked || 'people' : 'tv');
  setTimeout(setBarSize, 0);
}
function closeSettings() {
  if (!appOn()) return;
  document.getElementById('login-screen').style.display = 'none';
}
// The sidebar (Personal / DVR / System) picks the section on the right. A section that isn't offered to this viewer
// (its button or the section hidden) falls back to the first one that is.
let setSec = '', setSecPicked = '';   // shown now; last picked in the sidebar (opening Settings again comes back to it)
const setNavBtns = () => [...document.querySelectorAll('#set-nav button[data-sec]')];
const setSecOk = b => !!(b && b.offsetParent && document.getElementById('set-' + b.dataset.sec) && !document.getElementById('set-' + b.dataset.sec).hidden);
function showSetSec(s) {
  const btns = setNavBtns();
  let b = btns.find(x => x.dataset.sec === s);
  if (!setSecOk(b)) b = btns.find(setSecOk);
  if (!b) return;
  setSec = b.dataset.sec;
  document.querySelectorAll('#set-main > .set-sec').forEach(x => x.classList.toggle('cur', x.id === 'set-' + setSec));
  btns.forEach(x => { const on = x === b; x.classList.toggle('on', on); if (on) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
  document.getElementById('login-screen').scrollTop = 0;
}
function settingsGo(s) { showSetSec(s); setSecPicked = setSec; }
// kept for callers: re-marks the current section once what's offered has changed (renderSettings, admin unlock)
function markSetNav() { if (settingsOpen()) showSetSec(setSec); }
function setBarSize() {
  const bar = document.getElementById('set-bar');
  if (bar && bar.offsetHeight) document.getElementById('login-screen').style.setProperty('--set-bar-h', bar.offsetHeight + 'px');
}
// ↑ ↓ (and Home/End) move through the sidebar, as in a list
document.addEventListener('keydown', e => {
  const b = e.target.closest && e.target.closest('#set-nav button[data-sec]');
  if (!b || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const list = setNavBtns().filter(x => x.offsetParent), i = list.indexOf(b);
  const n = e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length];
  n.focus(); settingsGo(n.dataset.sec);
}, true);
window.addEventListener('resize', setBarSize);
// Playback: buffer, layout, guide with video, channel numbers (all kept on this computer)
function renderSetPlayback() {
  const sel = document.getElementById('set-buf'); if (sel) sel.value = getBufferMode();
  const m = typeof currentViewMode === 'function' ? currentViewMode() : '';
  document.querySelectorAll('#set-playback .set-seg button').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const gv = document.getElementById('set-gv-val'); if (gv) gv.textContent = gpWanted() ? 'On' : 'Off';
  const nums = document.getElementById('set-nums-val'); if (nums) nums.textContent = lsGet(CH_NUMS_KEY, false) ? 'On' : 'Off';
  document.querySelectorAll('#set-playback .sw-wrap').forEach(w => { const v = w.querySelector('span'); w.classList.toggle('on', !!v && v.textContent === 'On'); });
}
function toggleGuideViewPref() { lsSet(K.guideView, gpWanted() ? 'full' : 'preview'); applyGuideView(); renderSetPlayback(); }
function renderSetKeys() {
  const box = document.getElementById('set-keys-body');
  if (box && !box.childElementCount) box.innerHTML = `<table class="keys-table">${KEYS.map(([k, d]) => `<tr><td>${esc(k)}</td><td>${esc(d)}</td></tr>`).join('')}</table>`;
}
// Streams: in use now, and what each saved login allows (managers change it with Edit)
function renderSetStreams() {
  const box = document.getElementById('set-streams-body');
  if (!box) return;
  const ps = getProfiles(), use = document.getElementById('acct-streams-val');
  const now = use && use.textContent.trim();
  box.innerHTML = (now ? `<p class="set-p"><b>Now:</b> ${esc(now)}</p>` : '') +
    (ps.length ? `<div class="set-lines">${ps.map((p, i) => `<div class="set-line"><span>${esc(p.name)}</span><span class="set-val">${esc(streamsText(p))}${me.manage
      ? ` <button class="set-mini" data-click="editProfile(${i})">Change</button>` : ''}</span></div>`).join('')}</div>` : '<p class="set-hint">No TV service saved yet.</p>') +
    (me.admin ? '<p class="set-hint">Who is using them, with Stop: Administration.</p>' : '');
}
function renderSettings() {
  setTimeout(renderSetWatching, 0);
  const on = appOn();
  document.getElementById('set-back').hidden = !on;
  document.getElementById('set-disconnect').hidden = !on || !me.manage;
  document.getElementById('add-login').hidden = !me.manage && getProfiles().length > 0;
  applySimple();
  renderProfiles();
  renderSetPeople();
  renderSetRec();
  document.getElementById('set-admin').hidden = !(me.admin || me.canUnlock);
  document.querySelectorAll('.set-nav .manage-only').forEach(b => { b.hidden = !me.manage; });
  renderSetTuner();
  renderSetMine();
  renderSetPlayback(); renderSetKeys(); renderSetStreams();
  openSetHealth();
  document.querySelectorAll('.set-nav .admin-only').forEach(b => { b.hidden = !(me.admin || me.canUnlock); });
  applyTextSize();
  updateLockUi();
  setTimeout(() => { setBarSize(); markSetNav(); }, 0);
  const none = document.getElementById('tv-none');
  none.hidden = getProfiles().length > 0;
  none.textContent = me.manage ? 'No login saved yet. Add your provider’s login below.' : 'No TV service yet. Ask an admin to add the login.';
}
