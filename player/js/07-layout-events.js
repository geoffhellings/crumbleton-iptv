// ═════════ LAYOUT MODES: Browse / Watch / Theater ═════════
function setViewMode(mode) {
  if (mode === 'theater') { toggleFillWindow(true); return; }
  if (document.body.classList.contains('fill-window')) toggleFillWindow(false);
  const watch = mode === 'watch';
  togglePanel('cats', watch);
  togglePanel('chans', watch);
  togglePanel('info', false);
  setInfoAuto(watch);
  if (watch) toast('Watch · bigger picture; the lists slide away (the Categories and Channels strips on the left bring them back)', 4000);
}
function currentViewMode() {
  const b = document.body.classList;
  if (b.contains('fill-window')) return 'theater';
  const cats = b.contains('hide-cats'), chans = b.contains('hide-chans'), info = b.contains('hide-info'), auto = b.contains('info-auto');
  if (!cats && !chans && !info && !auto) return 'browse';
  if (cats && chans && !info && auto) return 'watch';
  return 'custom';
}
function updateModeButtons() {
  const m = currentViewMode();
  if (typeof renderSetPlayback === 'function' && settingsOpen()) renderSetPlayback();
  document.querySelectorAll('#layout-pop button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  const btn = document.getElementById('ctrl-layout');
  if (btn) {
    btn.classList.toggle('on', m === 'theater');
  }
}
// ── Layout pop-up (player controls) and account menu (top bar) ──
function toggleLayoutPop(force) {
  const pop = document.getElementById('layout-pop');
  const open = typeof force === 'boolean' ? force : !pop.classList.contains('open');
  closeAcctMenu();
  pop.classList.toggle('open', open);
  if (open) { updateModeButtons(); showUi(); (pop.querySelector('.on') || pop.querySelector('button')).focus(); }
}
function closeLayoutPop() { document.getElementById('layout-pop').classList.remove('open'); }
function toggleAcctMenu(force) {
  const m = document.getElementById('acct-menu'), b = document.getElementById('acct-btn');
  const open = typeof force === 'boolean' ? force : !m.classList.contains('open');
  closeLayoutPop();
  m.classList.toggle('open', open);
  b.setAttribute('aria-expanded', open);
  if (open) { renderAcctTv(); refreshStreams(); m.querySelector('button').focus(); }
}
// TV service in the account menu: with two or more saved logins, one click switches this screen to another
// (the same as Watch in Settings → TV service). Only this screen changes; each login counts its own streams.
function renderAcctTv() {
  const box = document.getElementById('acct-tv');
  const profiles = getProfiles();
  box.hidden = profiles.length < 2;
  if (box.hidden) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="acct-sep"></div><div class="acct-grp" role="presentation">TV service</div>' + profiles.map((p, i) => {
    const cur = appOn() && profileKeyOf(p) === state.profileKey;
    return `<button role="menuitemradio" aria-checked="${cur}" class="acct-login${cur ? ' cur' : ''}" data-click="stop:switchLogin(${i})"
      title="${cur ? 'Watching this TV service' : 'Switch this screen to ' + esc(p.name)}"><svg class="ic" aria-hidden="true"><use href="#i-tv"/></svg><span class="acct-login-name">${esc(p.name)}</span><span class="acct-val">${cur ? '✓' : esc(streamsShort(p))}</span></button>`;
  }).join('');
}
function streamsShort(p) { const n = Math.max(0, Math.round(Number(p.maxStreams ?? 2) || 0)); return n ? `${n} stream${n === 1 ? '' : 's'}` : ''; }
function switchLogin(i) {
  closeAcctMenu();
  const p = getProfiles()[i];
  if (!p) return;
  if (appOn() && profileKeyOf(p) === state.profileKey) return;
  toast('Switching to ' + p.name + '…', 2500);
  loadProfile(i);
}
function closeAcctMenu() {
  document.getElementById('acct-menu').classList.remove('open');
  document.getElementById('acct-btn').setAttribute('aria-expanded', 'false');
}
function acctDo(fn) { closeAcctMenu(); fn(); }
// The small pop-ups (both sort menus, the list menu, Later today): Esc closes them before it can stop the channel
function closeSmallPops() {
  const open = id => { const el = document.getElementById(id); return el && el.classList.contains('open') ? el : null; };
  let any = false;
  if (open('sort-dropdown')) { open('sort-dropdown').classList.remove('open'); any = true; }
  if (open('ch-sort-dd')) { open('ch-sort-dd').classList.remove('open'); document.getElementById('ch-sort-btn').setAttribute('aria-expanded', 'false'); any = true; }
  if (open('list-pop')) { closeListPop(); any = true; }
  if (open('today-pop')) { toggleToday(false); any = true; }
  if (open('g-found')) { closeGuideFind(); any = true; }
  if (open('more-pop')) { toggleCtrlMore(false); any = true; }
  if (open('bell-pop')) { toggleBell(false); document.getElementById('bell-btn').focus(); any = true; }
  if (open('ch-menu')) { closeChMenu(true); any = true; }
  if (document.getElementById('guide').classList.contains('opts')) { toggleGuideOpts(false); document.getElementById('g-opts-btn').focus(); any = true; }
  return any;
}
function menusOpen() {
  return document.getElementById('acct-menu').classList.contains('open') || document.getElementById('layout-pop').classList.contains('open');
}
document.addEventListener('click', e => {
  if (!e.target.closest('#acct')) closeAcctMenu();
  if (!e.target.closest('.more-wrap')) toggleCtrlMore(false);
  if (!e.target.closest('.layout-wrap')) closeLayoutPop();
  if (!e.target.closest('#bell-pop, #bell-btn')) toggleBell(false);
});
// Arrow keys move through an open menu
document.addEventListener('keydown', e => {
  const menu = e.target.closest && e.target.closest('#acct-menu, #layout-pop');
  if (!menu || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
  e.preventDefault(); e.stopPropagation();
  const items = [...menu.querySelectorAll('button')].filter(b => b.offsetParent);
  const i = items.indexOf(e.target);
  items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
}, true);
function cycleViewMode() {
  const order = ['browse', 'watch', 'theater'];
  const i = order.indexOf(currentViewMode());
  setViewMode(order[(i + 1) % order.length]);
}

// ═════════ LAST CHANNEL, PICTURE-IN-PICTURE, MOUSE WHEEL ═════════
function lastChannel() {
  if (state.prev && state.channels[state.prev.idx] === state.prev) playChannel(state.prev.idx);
  else toast('No previous channel yet');
}
async function togglePip() {
  const v = document.getElementById('video-el');
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (state.current) await v.requestPictureInPicture();
    else toast('Play a channel first');
  } catch (e) { toast('Picture-in-picture not available here'); }
}
let wheelAt = 0;
function onVideoWheel(e) {
  const d = e.deltaY || e.deltaX;   // Shift+wheel arrives as deltaX in Chrome
  if (!d) return;
  e.preventDefault();
  showUi();
  if (e.shiftKey) {
    if (Date.now() - wheelAt < 450) return;
    wheelAt = Date.now();
    channelStep(d > 0 ? 1 : -1);
    return;
  }
  const v = Math.max(0, Math.min(100, lsGet(K.volume, 80) + (d > 0 ? -5 : 5)));
  document.getElementById('vol-slider').value = v;
  setVolume(v);
  toast(`Volume ${v}%`, 700);
}

// ═════════ OFFLINE CHANNELS (failed recently, skipped for an hour) ═════════
let deadMap = lsGet(K.dead, {});
function isDead(ch) {
  const t = deadMap[chKey(ch)];
  if (!t) return false;
  if (Date.now() - t > 3600e3) { delete deadMap[chKey(ch)]; lsSet(K.dead, deadMap); return false; }
  return true;
}
function markDead(ch) { deadMap[chKey(ch)] = Date.now(); lsSet(K.dead, deadMap); }
function clearDead(ch) { delete deadMap[chKey(ch)]; lsSet(K.dead, deadMap); }
function markRow() { applyFilter(true); }

// ═════════ EVENT CHANNELS ("PSV vs. Telstar @ Dec 13 6:10AM ET") ═════════
const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
const TM = '(\\d{1,2}):(\\d{2})(?:\\s*([ap])\\.?m\\b\\.?)?';
const TZW = '(?:\\s*([a-z]{2,7})\\b)?';
const EV_PATTERNS = [
  { re: new RegExp(`\\b(${MON})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(?:at\\s+)?${TM}${TZW}`, 'i'), f: m => [null, MONTHS(m[1]), +m[2], m[3], m[4], m[5], m[6]] },
  { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MON})[a-z]*\\.?,?\\s+${TM}${TZW}`, 'i'), f: m => [null, MONTHS(m[2]), +m[1], m[3], m[4], m[5], m[6]] },
  { re: new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})[ T]${TM}${TZW}`, 'i'), f: m => [+m[1], +m[2] - 1, +m[3], m[4], m[5], m[6], m[7]] },
  { re: new RegExp(`\\b(\\d{1,2})[./](\\d{1,2})(?:[./]\\d{2,4})?\\s+${TM}${TZW}`, 'i'), f: m => {
      let mo = +m[1], d = +m[2]; if (mo > 12) [mo, d] = [d, mo];
      return [null, mo - 1, d, m[3], m[4], m[5], m[6]]; } },
];
function MONTHS(s) { return MON.split('|').indexOf(s.slice(0, 3).toLowerCase()); }
const TZMAP = {
  ET: 'America/New_York', EST: 'America/New_York', EDT: 'America/New_York',
  CT: 'America/Chicago', CST: 'America/Chicago', CDT: 'America/Chicago',
  MT: 'America/Denver', MST: 'America/Denver', MDT: 'America/Denver',
  PT: 'America/Los_Angeles', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
  UTC: 'UTC', GMT: 'UTC', UK: 'Europe/London', BST: 'Europe/London', LONDON: 'Europe/London',
  CET: 'Europe/Paris', CEST: 'Europe/Paris', AEST: 'Australia/Sydney', AEDT: 'Australia/Sydney', AET: 'Australia/Sydney',
};
const tzFmt = {};
function tzOffset(t, tz) {
  const f = tzFmt[tz] || (tzFmt[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(t / 60000) * 60000;
}
function zonedTime(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo, d, h, mi);
  let t = guess - tzOffset(guess, tz);
  const o2 = tzOffset(t, tz);
  if (guess - o2 !== t) t = guess - o2;
  return t;
}
function parseEventTime(name) {
  for (const { re, f } of EV_PATTERNS) {
    const m = re.exec(name);
    if (!m) continue;
    const [y, mo, d, hs, mins, ap, z] = f(m);
    if (mo < 0 || mo > 11 || d < 1 || d > 31) continue;
    let h = +hs;
    if (ap) h = (h % 12) + (ap.toLowerCase() === 'p' ? 12 : 0);
    if (h > 23 || +mins > 59) continue;
    const tz = TZMAP[(z || '').toUpperCase()] || 'America/New_York';
    const now = Date.now();
    const years = y ? [y] : [new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1];
    let best = null;
    for (const yy of years) {
      const t = zonedTime(yy, mo, d, h, +mins, tz);
      if (best === null || Math.abs(t - now) < Math.abs(best - now)) best = t;
    }
    return { start: best, match: m[0] };
  }
  return null;
}
const EMPTY_RE = /^[^:|]*?\d+\s*:?\s*(no event|no events|tba|tbd|off ?air|offline|-+)?\s*$/i;
function detectEvents(channels) {
  const per = new Map();
  channels.forEach(c => {
    c._ev = parseEventTime(c.name);
    const g = per.get(c.group) || { n: 0, timed: 0, empty: 0 };
    g.n++;
    if (c._ev) g.timed++; else if (EMPTY_RE.test(c.name.trim())) g.empty++;
    per.set(c.group, g);
  });
  // Event category: at least a fifth of its non-empty slots have a time in the name
  state.eventGroups = new Set([...per].filter(([, g]) => {
    const real = Math.max(1, g.n - g.empty);
    return g.timed && g.timed / real >= 0.2 && (g.timed >= 3 || g.n <= 3);
  }).map(([name]) => name));
  channels.forEach(c => {
    const isEv = state.eventGroups.has(c.group);
    if (!isEv) c._ev = null;
    c._empty = isEv && !c._ev && EMPTY_RE.test(c.name.trim());
  });
}
function isEmptySlot(ch) { return !!ch._empty; }
function eventStatus(ch) {
  const s = ch._ev.start, now = Date.now();
  if (now < s - 15 * 60e3) {
    const mins = Math.round((s - now) / 60e3);
    const label = mins < 60 ? `in ${mins}m` : sameDay(s, now) ? `${fmtTime(s)} · in ${Math.round(mins / 60)}h` : fmtDay(s);
    return { k: 'soon', label };
  }
  if (now < s + 3 * 3600e3) return { k: 'live', label: 'LIVE' };
  return { k: 'ended', label: 'Ended' };
}
function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }
function fmtDay(ms) {
  const now = Date.now();
  if (sameDay(ms, now)) return fmtTime(ms);
  if (sameDay(ms, now + 86400e3)) return 'Tomorrow ' + fmtTime(ms);
  if (sameDay(ms, now - 86400e3)) return 'Yesterday ' + fmtTime(ms);
  const d = new Date(ms);
  const day = Math.abs(ms - now) < 6 * 86400e3 ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${day} ${fmtTime(ms)}`;
}
function eventTitle(ch) {
  let t = ch._ev ? ch.name.replace(ch._ev.match, ' ') : ch.name;
  t = t.replace(/^[^:]*?\d+\s*:\s*/, '')          // "ESPN+ 01:"
       .replace(/\(\s*(\/[^)]*)?\)/g, '')            // leftover "( / 23:00 UTC)"
       .replace(/[\s@|(\-–]+$/, '').replace(/^[\s@|)\-–]+/, '').replace(/\s{2,}/g, ' ').trim();
  return t || ch.name;
}
// Live first (latest start first: most likely still on), then upcoming, then untimed, ended (latest first), empty slots last
function sortEvents(list) {
  const rank = c => {
    if (c._empty) return [4, 0];
    if (!c._ev) return [2, 0];
    const k = eventStatus(c).k;
    return k === 'live' ? [0, -c._ev.start] : k === 'soon' ? [1, c._ev.start] : [3, -c._ev.start];
  };
  return list.map((c, i) => ({ c, r: rank(c), i }))
    .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i).map(x => x.c);
}

// ═════════ TOP BAR NAVIGATION ═════════
// Home · Live TV · TV Guide · Recordings in one style; the one in front is marked (.on, aria-current). Live TV is the channel
// list and the player: it closes what covers them (Home, the guide, Settings, a dialog) and leaves playback alone.
// The bell lists reminders and recordings from what the page already has (getReminders, state.recs): no extra requests.
function navSection() {
  if (document.getElementById('modal-back').classList.contains('open') && document.getElementById('rec-list')) return 'recs';   // a dialog over the rest
  if (homeOpen()) return 'home';
  if (document.getElementById('guide').classList.contains('open')) return 'guide';
  return 'live';
}
function markNav() {
  const cur = navSection();
  document.querySelectorAll('.topnav .nav-item').forEach(b => {
    const on = b.dataset.nav === cur;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}
function showLiveTv() {
  closeModal(); closeSmallPops(); closeAcctMenu(); closeLayoutPop();
  if (document.getElementById('guide').classList.contains('open')) closeGuide();
  if (homeOpen()) closeHome();
  if (typeof appOn === 'function' && appOn()) closeSettings();
  markNav();
}
function navRecordings() {
  closeSmallPops(); closeAcctMenu();
  if (navSection() === 'recs') { closeModal(); return; }
  openRecordings();
  markNav();
}
const BELL_SOON = 24 * 3600 * 1000;   // recordings coming up and recorded within a day (recording times are ms, reminders s)
function bellItems() {
  const ms = Date.now(), recs = state.recs || [];
  return {
    now: recs.filter(j => j.status === 'recording'),
    reminders: getReminders().filter(r => r.e * 1000 > ms).sort((a, b) => a.s - b.s),
    coming: recs.filter(j => j.status === 'scheduled' && j.start - ms < BELL_SOON).sort((a, b) => a.start - b.start),
    done: recs.filter(j => j.status === 'done' && j.playable && ms - j.end < BELL_SOON).sort((a, b) => b.end - a.end),
    trouble: recs.filter(j => (j.status === 'missed' || j.status === 'failed') && ms - (j.end || j.start) < BELL_SOON),
  };
}
function updateBell() {
  const b = document.getElementById('bell-btn'); if (!b) return;
  const it = bellItems(), n = it.reminders.length;
  const c = document.getElementById('bell-n'); c.textContent = n > 9 ? '9+' : String(n); c.hidden = !n;
  document.getElementById('bell-rec').hidden = !it.now.length;
  document.getElementById('bell-sr').textContent = [n ? `${n} reminder${n === 1 ? '' : 's'}` : '', it.now.length ? 'recording now' : ''].filter(Boolean).join(', ');
  if (document.getElementById('bell-pop').classList.contains('open')) renderBell();
  renderIdleHome();   // reminders and recordings changed
}
function toggleBell(force) {
  const pop = document.getElementById('bell-pop'), b = document.getElementById('bell-btn');
  if (!pop || !b) return;
  const open = typeof force === 'boolean' ? force : !pop.classList.contains('open');
  if (!open && !pop.classList.contains('open')) return;
  pop.classList.toggle('open', open);
  b.setAttribute('aria-expanded', String(open));
  if (!open) return;
  closeAcctMenu();
  renderBell();
  const r = b.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  pop.style.top = (r.bottom / z + 8) + 'px';
  pop.style.left = Math.max(8, Math.min(r.right / z - pop.offsetWidth, window.innerWidth / z - pop.offsetWidth - 8)) + 'px';
  const f = pop.querySelector('button'); if (f) f.focus();
}
function bellDo(fn) { toggleBell(false); fn(); markNav(); }
function bellRec(id) { toggleBell(false); homeRecording(id); markNav(); }
function renderBell() {
  const it = bellItems();
  const row = (cls, title, sub, click, id) => `<button class="bell-row ${cls}"${id ? ` data-id="${esc(id)}"` : ''} data-click="${click}">
    <span class="bell-t">${esc(title)}</span><span class="bell-s">${sub}</span></button>`;
  const sec = (h, rows) => rows.length ? `<div class="bell-sec"><h4>${h}</h4>${rows.join('')}</div>` : '';
  const ch = j => esc(j.ch || '');
  const html = sec('Recording now', it.now.map(j => row('is-rec', j.title, `<i class="bell-dot" aria-hidden="true"></i>until ${esc(fmtTime(j.end))} · ${ch(j)}`, 'bellDo(openRecordings)')))
    + sec('Reminders', it.reminders.slice(0, 5).map(r => row('is-rem', r.t, `${esc(fmtDay(r.s * 1000))} · ${esc(r.n || '')}`, 'bellDo(openReminders)')))
    + sec('Needs a look', it.trouble.map(j => row('is-bad', j.title, `${j.status === 'missed' ? 'Skipped: no stream was free' : 'Failed'} · ${ch(j)}`, 'bellDo(openRecordings)')))
    + sec('Recordings coming up', it.coming.slice(0, 4).map(j => row('', j.title, `${esc(fmtDay(j.start))} · ${ch(j)}`, 'bellDo(openRecordings)')))
    + sec('Recorded today', it.done.slice(0, 4).map(j => row('', j.title, `Play · ${ch(j)}`, 'bellRec(this.dataset.id)', j.id)));
  document.getElementById('bell-pop').innerHTML = `<div class="bell-head">Coming up</div>`
    + (html || `<p class="bell-empty">Nothing coming up. Set a reminder with the bell on a show still to come, or record one from the guide.</p>`)
    + `<div class="bell-foot"><button data-click="bellDo(openReminders)">All reminders</button><button data-click="bellDo(openRecordings)">All recordings</button></div>`;
}

