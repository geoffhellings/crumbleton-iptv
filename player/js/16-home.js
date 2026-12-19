// ═════════ HOME ═════════
// (ROADMAP stage 7) An optional overview in the main area: what's on now on your channels, favourites, recent and
// most watched channels, tonight on your channels, recordings coming up or running, recently recorded, reminders.
// Built only from what the player already has: the channel list (already filtered for a kid's profile), the guide
// data already loaded, the recordings list it polls and the reminders. No extra provider requests, no previews,
// nothing plays until you pick something. Picking a channel plays it in the corner (top right, as in the guide with
// video) and Home stays; the playing one again, Back to TV, Esc or O closes Home.
// Per person (synced, crumbelton_home_view): { order: [section ids], hidden: [section ids], start: 'home' | 'player' }.
// The default start is the player, so nothing changes until someone chooses Home.
const HOME_KEY = 'crumbelton_home_view';
const HOME_SECTIONS = [
  ['now', 'On now on your channels'], ['favs', 'Favourites'], ['recent', 'Recently watched'], ['watched', 'Watched most'],
  ['tonight', 'Tonight on your channels'], ['recs', 'Recordings coming up'], ['recorded', 'Recently recorded'], ['reminders', 'Reminders'],
];
const HOME_MAX = 12;   // cards a section shows

function homePrefs() {
  const p = lsGet(HOME_KEY, {}) || {};
  const ids = HOME_SECTIONS.map(s => s[0]);
  const order = (Array.isArray(p.order) ? p.order : []).filter(id => ids.includes(id));
  for (const id of ids) if (!order.includes(id)) order.push(id);   // a section added later shows at the end
  return { order, hidden: (Array.isArray(p.hidden) ? p.hidden : []).filter(id => ids.includes(id)), start: p.start === 'home' ? 'home' : 'player' };
}
function saveHomePrefs(p) { lsSet(HOME_KEY, { order: p.order, hidden: p.hidden, start: p.start }); }
function homeOpen() { return document.getElementById('home').classList.contains('open'); }

function openHome() {
  if (document.getElementById('guide').classList.contains('open')) closeGuide();
  if (typeof appOn === 'function' && appOn()) closeSettings();
  closeSmallPops();
  document.getElementById('home').classList.add('open');
  markHomeBtn(true);
  applyHomeView();
  renderHome();
  clearInterval(openHome._t);
  openHome._t = setInterval(() => { if (homeOpen()) renderHome(); else clearInterval(openHome._t); }, 60000);   // on-now titles move on
  const first = document.querySelector('#home .hm-card');
  if (first) first.focus({ preventScroll: true });
}
function closeHome() {
  clearInterval(openHome._t);
  document.getElementById('home').classList.remove('open');
  document.body.classList.remove('hp');
  markHomeBtn(false);
}
function toggleHome() { if (homeOpen()) closeHome(); else openHome(); }
function markHomeBtn(on) { const b = document.getElementById('home-btn'); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } markNav(); }
/** Something playing while Home is open: the picture goes small at the top right */
function applyHomeView() { document.body.classList.toggle('hp', homeOpen() && !!(state.current || state.rec)); }

// ── Picking things ──
function homePlay(idx) {
  const ch = state.channels[idx];
  if (!ch) return;
  if (state.current === ch) { closeHome(); return; }   // the one already playing: watch it big
  playChannel(idx);
  applyHomeView();
  renderHome();
}
function homeShow(idx, s) { const ch = state.channels[idx]; if (ch) openShowCard(ch, showAt(ch, s) || [s, s, ''], Date.now() / 1000); }
function homeRecording(id) { const j = recById(id); if (j && j.playable) { playRecording(id); applyHomeView(); renderHome(); } else openRecordings(); }

// ── Building it ──
function homeChannelCard(ch) {
  const p = guideNow(ch);
  const pct = p ? Math.max(2, Math.min(100, Math.round((Date.now() - p.start) / (p.end - p.start) * 100))) : 0;
  const on = state.current === ch;
  return `<button class="hm-card hm-ch${on ? ' on' : ''}" data-click="homePlay(${ch.idx})" title="${esc(on ? 'Playing: watch it big' : 'Play ' + displayName(ch))}">
    ${logoBox(ch, 'hm-logo')}<span class="hm-txt"><span class="hm-name">${esc(chParts(ch).name)}${on ? ' <i class="hm-now">Playing</i>' : ''}</span>
    <span class="hm-sub">${p ? titleHtml(p.title, p.tags) : '<span class="hm-dim">No guide</span>'}</span>
    ${p ? `<span class="hm-prog"><span class="ep-bar"><i style="width:${pct}%"></i></span><span class="hm-left">${Math.max(1, Math.round((p.end - Date.now()) / 60000))} min left</span></span>` : ''}</span></button>`;
}
function homeShowCard(ch, p) {
  return `<button class="hm-card hm-show" data-click="homeShow(${ch.idx}, ${p[0]})" title="${esc(p[2] + ' · ' + displayName(ch))}">
    <span class="hm-when">${esc(fmtDay(p[0] * 1000))}</span><span class="hm-name">${titleHtml(p[2], p[3])}</span>
    <span class="hm-sub">${esc(chParts(ch).name)}</span></button>`;
}
function homeRecCard(j) {
  const live = j.status === 'recording';
  return `<button class="hm-card hm-rec" data-id="${esc(j.id)}" data-click="homeRecording(this.dataset.id)" title="${esc(j.title)}">
    <span class="hm-when">${live ? '<i class="hm-live">● Recording</i>' : esc(fmtDay(j.status === 'scheduled' ? j.start : (j.showStart || j.start)))}</span>
    <span class="hm-name">${esc(j.title)}</span><span class="hm-sub">${esc(j.ch || '')}</span></button>`;
}
function homeSection(id) {
  const now = Date.now(), nowS = now / 1000, byUrl = state.byUrl || new Map();
  const mine = () => [...myChannelSet()];
  switch (id) {
    case 'now': return mine().filter(c => guideNow(c)).slice(0, HOME_MAX).map(homeChannelCard);
    case 'favs': return favChannels().slice(0, HOME_MAX).map(homeChannelCard);
    case 'recent': return getRecentChannels().slice(0, HOME_MAX).map(homeChannelCard);
    case 'watched': {
      const plays = chPlays();
      return Object.keys(plays).map(k => [byUrl.get(normKey(k)), catScore(plays[k], now)]).filter(x => x[0] && x[1] > 0)
        .sort((a, b) => b[1] - a[1]).filter((x, i, a) => a.findIndex(y => y[0] === x[0]) === i).slice(0, HOME_MAX).map(x => homeChannelCard(x[0]));
    }
    case 'tonight': {
      const end = new Date(); end.setHours(23, 59, 59, 999);
      const from = Math.max(nowS, new Date().setHours(17, 0, 0, 0) / 1000), to = end / 1000;
      const out = [];
      for (const c of mine()) for (const p of epgList(c) || []) if (p[0] >= from && p[0] < to) out.push([c, p]);
      return out.sort((a, b) => a[1][0] - b[1][0]).slice(0, HOME_MAX).map(([c, p]) => homeShowCard(c, p));
    }
    case 'recs': return (state.recs || []).filter(j => j.status === 'recording' || j.status === 'scheduled')
      .sort((a, b) => (a.status === 'recording' ? 0 : 1) - (b.status === 'recording' ? 0 : 1) || a.start - b.start).slice(0, HOME_MAX).map(homeRecCard);
    case 'recorded': return (state.recs || []).filter(j => j.status === 'done' && j.playable)
      .sort((a, b) => b.end - a.end).slice(0, HOME_MAX).map(homeRecCard);
    case 'reminders': return getReminders().map(r => [byUrl.get(normKey(r.k)), r]).filter(x => x[0])
      .slice(0, HOME_MAX).map(([c, r]) => homeShowCard(c, [r.s, r.e, r.t]));
  }
  return [];
}
// Sections with something in them, in the person's order (UI-ROADMAP stage 3: empty ones are left out)
function homeSectionsHtml(max) {
  const p = homePrefs(), names = new Map(HOME_SECTIONS);
  return p.order.filter(id => !p.hidden.includes(id)).map(id => {
    const cards = homeSection(id).slice(0, max || HOME_MAX);
    return cards.length ? `<section class="hm-sec" data-sec="${id}"><h2>${names.get(id)}</h2><div class="hm-row">${cards.join('')}</div></section>` : '';
  }).join('');
}
const HOME_NOTHING = 'Your favourites, recent channels, what’s on, recordings and reminders show here as you use CRUMBELTON.';
function homeGreeting() {
  const h = new Date().getHours(), me = pplMe();
  const part = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return me ? `${part}, ${esc(me.name)}` : part;
}
function homeDate() { return new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); }
// ── Redrawing without losing your place (RELIABILITY.md stage 5) ──
// Both Homes redraw every minute (titles and minutes left move on). homeKeep notes what had focus inside box, by what it
// does (its data-click: the channel, show start or recording, plus data-id), the section it is in and its place there,
// and the scroll position; homeRestore puts focus back on that card wherever it moved in its section, else on the card
// now in its place (or the section's last), else on the same card in another section, else on the first card. Focus that was outside box (the top bar, a menu, a dialog)
// is never touched, and nothing is moved when something else took focus meanwhile.
function homeKeep(box) {
  const el = document.activeElement;
  const keep = { top: box.scrollTop, focus: null };
  if (!el || el === document.body || !box.contains(el)) return keep;
  const sec = el.closest('.hm-sec');
  keep.focus = { act: el.getAttribute('data-click') || '', id: el.dataset.id || '', sec: sec ? sec.dataset.sec : '',
    at: sec ? [...sec.querySelectorAll('.hm-card')].indexOf(el) : -1 };
  return keep;
}
function homeRestore(box, keep) {
  box.scrollTop = keep.top;
  const k = keep.focus, now = document.activeElement;
  if (!k || (now && now !== document.body && !box.contains(now))) return;
  // the same card in its section; else the card now in its place there; else the same card in another section
  // (a channel is often in Favourites and Recent alike); else the first card
  const sameIn = root => [...root.querySelectorAll('[data-click]')].find(e => k.act && e.getAttribute('data-click') === k.act && (e.dataset.id || '') === k.id);
  const sec = k.sec ? [...box.querySelectorAll('.hm-sec')].find(x => x.dataset.sec === k.sec) : null;
  let el = sec ? sameIn(sec) : null;
  if (!el && sec) {
    const cards = sec.querySelectorAll('.hm-card');
    if (cards.length) el = cards[Math.min(Math.max(k.at, 0), cards.length - 1)];
  }
  if (!el) el = sameIn(box) || box.querySelector('.hm-card') || box.querySelector('button');
  if (el) el.focus({ preventScroll: true });
}
function renderHome() {
  const box = document.getElementById('home-main');
  if (!box || !homeOpen()) return;
  const keep = homeKeep(box);
  const secs = homeSectionsHtml();
  const hello = homeGreeting();
  box.innerHTML = `<div class="hm-head"><h1>${hello}</h1><span class="hm-date">${esc(homeDate())}</span>
      <button class="secondary hm-btn" data-click="openHomeCustomize()">${ic('sliders', 'sm')} Customize</button>
      <button class="primary hm-btn" data-click="closeHome()" title="Close Home (O or Esc)">Back to TV</button></div>
    ${secs || `<p class="hm-empty">${homePrefs().hidden.length === HOME_SECTIONS.length ? 'Every section is hidden. Customize brings them back.' : HOME_NOTHING}</p>`}`;
  homeRestore(box, keep);
  if (typeof tickClock === 'function') tickClock();
  const side = document.getElementById('home-side-name');
  if (side) {
    const p = state.current && guideNow(state.current);
    side.innerHTML = state.rec ? `<b>${esc(state.rec.title)}</b><span>Recording</span>` : state.current
      ? `<b>${esc(chParts(state.current).name)}</b>${p ? `<span>${titleHtml(p.title, p.tags)} · until ${fmtTime(p.end)}</span>` : ''}` : '';
  }
}

// ── Customize: order, hide, start ──
function openHomeCustomize() {
  const p = homePrefs(), names = new Map(HOME_SECTIONS);
  openModal(`<h3>Customize Home</h3>
    <p>Your own: every screen you use with your profile shows Home like this.</p>
    <div class="hm-cust">${p.order.map((id, i) => `<div class="hm-cust-row">
      <label><input type="checkbox" data-sec="${id}" ${p.hidden.includes(id) ? '' : 'checked'} data-change="homeToggleSec(this.dataset.sec, this.checked)"> ${names.get(id)}</label>
      <button class="secondary" data-sec="${id}" data-click="homeMoveSec(this.dataset.sec, -1)" ${i ? '' : 'disabled'} title="Move up" aria-label="Move up">${ic('up', 'sm')}</button>
      <button class="secondary" data-sec="${id}" data-click="homeMoveSec(this.dataset.sec, 1)" ${i < p.order.length - 1 ? '' : 'disabled'} title="Move down" aria-label="Move down">${ic('down', 'sm')}</button></div>`).join('')}</div>
    <h4 class="set-h4">When CRUMBELTON opens</h4>
    <div class="hm-start" role="radiogroup">
      <label><input type="radio" name="hm-start" value="player" ${p.start === 'player' ? 'checked' : ''} data-change="homeSetStart(this.value)"> The TV (channels and player)</label>
      <label><input type="radio" name="hm-start" value="home" ${p.start === 'home' ? 'checked' : ''} data-change="homeSetStart(this.value)"> Home</label>
    </div>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Done</button></div>`);
}
function homeToggleSec(id, on) {
  const p = homePrefs();
  p.hidden = p.hidden.filter(x => x !== id);
  if (!on) p.hidden.push(id);
  saveHomePrefs(p); renderHome();
}
function homeMoveSec(id, dir) {
  const p = homePrefs(), i = p.order.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= p.order.length) return;
  [p.order[i], p.order[j]] = [p.order[j], p.order[i]];
  saveHomePrefs(p); renderHome(); openHomeCustomize();
  const b = document.querySelector(`#modal .hm-cust-row button[data-sec="${id}"][title="${dir < 0 ? 'Move up' : 'Move down'}"]`);
  if (b && !b.disabled) b.focus();
}
function homeSetStart(v) { const p = homePrefs(); p.start = v === 'home' ? 'home' : 'player'; saveHomePrefs(p); }

// ── Keys inside Home: arrows move between cards (left/right in a row, up/down between sections) ──
function homeKey(e) {
  const k = e.key, card = e.target.closest && e.target.closest('#home .hm-card, #idle-home .hm-card');
  if (!card) return false;
  if (k === 'ArrowRight' || k === 'ArrowLeft') {
    const n = card[k === 'ArrowRight' ? 'nextElementSibling' : 'previousElementSibling'];
    if (n) n.focus();
    e.preventDefault(); return true;
  }
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    let sec = card.closest('.hm-sec');
    do sec = sec[k === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling']; while (sec && !sec.querySelector('.hm-card'));
    if (sec) sec.querySelector('.hm-card').focus();
    e.preventDefault(); return true;
  }
  return false;
}

// ═════════ HOME IN THE EMPTY PLAYER ═════════
// (UI-ROADMAP stage 3) While nothing plays, the player area shows a short Home instead of a black box: greeting and date,
// then the same sections as Home (the person's order and hidden ones; empty ones left out; fewer cards). The controls and
// the empty info panel are hidden (body.nothing-playing). A channel card plays it right there. Built from what the page
// already has: no requests. In the guide with video the small picture keeps the plain hint.
const IDLE_MAX = 6;
function nothingPlaying() { return document.body.classList.contains('nothing-playing'); }
function setIdle(on) {
  document.body.classList.toggle('nothing-playing', !!on);
  document.getElementById('player-idle').style.display = on ? 'flex' : 'none';
  if (on) renderIdleHome();
}
function renderIdleHome() {
  const box = document.getElementById('idle-home');
  if (!box || !nothingPlaying() || document.getElementById('app').style.display !== 'flex') return;
  const keep = homeKeep(box);
  const secs = homeSectionsHtml(IDLE_MAX);
  box.innerHTML = `<div class="ih-head"><h1>${homeGreeting()}</h1><span class="ih-date">${esc(homeDate())}</span></div>
    <p class="ih-hint"><span class="full-only">Pick a channel · ↑ ↓ to change · type a number to jump · O for all of Home</span><span class="simple-only">Click a channel on the left to watch it, or open the TV Guide at the top.</span></p>
    ${secs || `<p class="hm-empty">${HOME_NOTHING}</p>`}`;
  document.getElementById('player-idle').classList.toggle('has-home', true);
  homeRestore(box, keep);
}
setInterval(() => { if (nothingPlaying() && !document.hidden) renderIdleHome(); }, 60000);   // on-now titles and minutes left move on

