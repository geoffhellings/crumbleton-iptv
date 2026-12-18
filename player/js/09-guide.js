// ═════════ FULL TV GUIDE (XMLTV, trimmed by the proxy) ═════════
const epg = { ch: null, at: 0, loading: false };
function xmltvUrl() {
  if (state.mode === 'xtream' && state.server)
    return `${state.server}/xmltv.php?username=${encodeURIComponent(state.user)}&password=${encodeURIComponent(state.pass)}`;
  return state.tvgUrl || '';
}
function inFullGuide(ch) { return !!(epg.ch && ch && ch.tvgId && epg.ch[ch.tvgId]); }
// Programmes for a channel as [startSec, endSec, title]: full guide first, else the per-channel short guide
function epgList(ch) {
  if (inFullGuide(ch)) return epg.ch[ch.tvgId];
  const hit = ch && ch.sid && guideCache.get(ch.sid);
  return hit && hit.list.length ? hit.list.map(p => [p.start / 1000, p.end / 1000, p.title, p.tags]) : null;
}
async function loadEpg(force) {
  const url = xmltvUrl();
  if (!url || epg.loading) return;
  const key = 'epg|' + state.profileKey;
  if (!epg.ch) {
    try { const c = await idbGet(key); if (c && c.ch && key === 'epg|' + state.profileKey) useEpg(c); } catch {}
  }
  if (!force && epg.at && Date.now() / 1000 - epg.at < 2 * 3600) return;
  epg.loading = true; refreshGuideNote();
  try {
    const res = await pfetch(`${PROXY}/epg?url=${encodeURIComponent(url)}`);
    if (res.ok) {
      const d = await res.json();
      if (key === 'epg|' + state.profileKey && d.ch && Object.keys(d.ch).length) { useEpg(d); idbSet(key, d).catch(() => {}); }
    }
  } catch (e) { console.warn('[epg]', e.message); }
  epg.loading = false; refreshGuideNote();
}
function useEpg(d) {
  cleanEpgTitles(d.ch);
  epg.ch = d.ch; epg.at = d.at;
  state.channels.forEach(c => { c._showAt = -1; c._laterAt = -1; c._gtAt = -1; });
  if (document.getElementById('app').style.display !== 'flex') return;
  applyFilter(true);
  if (state.current) { renderGuide(state.current); if (state.retry === 0 && document.getElementById('status-text-sm').textContent.startsWith('Streaming')) document.getElementById('playing-meta').textContent = metaLine(state.current); }
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false);
  renderIdleHome();
}
setInterval(() => { if (state.profileKey) loadEpg(); }, 30 * 60 * 1000);

// What's on now and next, for search by show
function nowNext(ch) {
  const list = epgList(ch);
  if (!list) return null;
  const t = Date.now() / 1000;
  const i = list.findIndex(p => p[1] > t);
  if (i < 0) return null;
  const cur = list[i][0] <= t ? list[i] : null;
  return { now: cur, next: cur ? list[i + 1] : list[i] };
}
function showText(c) {
  const bucket = Math.floor(Date.now() / 300000);
  if (c._showAt === bucket) return c._show;
  const nn = nowNext(c);
  c._show = nn ? normalize((nn.now ? nn.now[2] : '') + ' | ' + (nn.next ? nn.next[2] : '')) : '';
  c._showAt = bucket;
  return c._show;
}
// Shows not over yet, as far as the guide goes, as [normalized title, programme] (kept 5 minutes)
function guideTitles(c) {
  const bucket = Math.floor(Date.now() / 300000);
  if (c._gtAt === bucket) return c._gt;
  const list = epgList(c), t = Date.now() / 1000, out = [];
  if (list) for (const p of list) if (p[1] > t) out.push([normalize(p[2]), p]);
  c._gt = out; c._gtAt = bucket;
  return out;
}
// Titles of the shows after on-now and next (search by show)
function laterTitles(c) {
  const bucket = Math.floor(Date.now() / 300000);
  if (c._laterAt === bucket) return c._later;
  c._later = guideTitles(c).slice(2).map(x => x[0]); c._laterAt = bucket;
  return c._later;
}

// ── FIND A SHOW (guide bar) ── every channel's guide, soonest first. The same show at the same time on many
// channels (NCIS on every CBS station) is one row, on your favourite, home or recent copy, with "+N channels".
let gfTimer = null;
function guideFindInput() { clearTimeout(gfTimer); gfTimer = setTimeout(renderGuideFind, 250); }
function guideFindKey(e) {
  const box = document.getElementById('g-found');   // Esc: closeSmallPops closes the list first, then the guide
  if (e.key === 'Enter') { e.preventDefault(); clearTimeout(gfTimer); renderGuideFind(); const b = box.querySelector('.gf-row'); if (b) b.focus(); }
  if (e.key === 'ArrowDown') { const b = box.querySelector('.gf-row'); if (b) { e.preventDefault(); b.focus(); } }
}
function closeGuideFind() { const box = document.getElementById('g-found'); if (box) { box.classList.remove('open'); box.innerHTML = ''; } }
function findShows(q) {
  const hidden = getHidden(), favs = getFavs(), h = normalize(getHome()), recent = new Set(getRecentChannels());
  const rank = c => favs.has(chKey(c)) ? 0 : h && (c._search || (c._search = normalize(c.name))).includes(h) ? 1 : recent.has(c) ? 2 : 3;
  const byKey = new Map(), nowMs = Date.now();
  for (const c of state.channels) {
    if (hidden.has(c.group)) continue;
    // an event slot whose name carries the time ("BYU at UCF (12.19 7:00 PM ET)"), not over yet
    if (c._ev && !guideTitles(c).length && nowMs < c._ev.start + 3 * 3600e3) {
      const title = eventTitle(c), n = normalize(title);
      if (matchesAll(n, q)) {
        const s0 = Math.floor(c._ev.start / 1000), key = n + '|' + s0;
        if (!byKey.has(key)) byKey.set(key, { ch: c, p: [s0, s0 + 3 * 3600, title], more: 0, r: rank(c) });
        else byKey.get(key).more++;
      }
      continue;
    }
    for (const [n, p] of guideTitles(c)) {
      if (!matchesAll(n, q)) continue;
      const key = n + '|' + p[0], had = byKey.get(key);
      if (!had) byKey.set(key, { ch: c, p, more: 0, r: rank(c) });
      else { had.more++; const r = rank(c); if (r < had.r) { had.ch = c; had.p = p; had.r = r; } }
    }
  }
  const mineFirst = isSimple() ? (a, b) => (a.r < 3 ? 0 : 1) - (b.r < 3 ? 0 : 1) : () => 0;
  return [...byKey.values()].sort((a, b) => mineFirst(a, b) || a.p[0] - b.p[0] || a.r - b.r);
}
function renderGuideFind() {
  const box = document.getElementById('g-found');
  const q = normalize(document.getElementById('g-find').value);
  if (q.length < 3) { closeGuideFind(); return; }
  const found = findShows(q), nowS = Date.now() / 1000, MAX = 60;
  const rows = found.slice(0, MAX).map(f => {
    const on = f.p[0] <= nowS;
    return `<button class="gf-row" role="option" data-idx="${f.ch.idx}" data-s="${f.p[0]}" data-click="guideFindPick(this)">
      <span class="gf-when${on ? ' on' : ''}">${on ? 'On now' : esc(fmtDay(f.p[0] * 1000))}</span>
      <span class="gf-title">${titleHtml(f.p[2], f.p[3])}</span>
      <span class="gf-ch">${esc(shortName(nameWithoutTags(f.ch.name)))}${f.more ? ` <span class="gf-more">+${f.more} channel${f.more > 1 ? 's' : ''}</span>` : ''}</span></button>`;
  }).join('');
  const head = !found.length ? `No show in the guide matches “${esc(document.getElementById('g-find').value.trim())}”. The guide covers about the next day.`
    : `${found.length.toLocaleString()} show${found.length > 1 ? 's' : ''}${found.length > MAX ? ` · the first ${MAX}` : ''} · ${isSimple() ? 'your channels first' : 'soonest first'}`;
  box.innerHTML = `<div class="gf-head">${head}</div>${rows}`;
  box.classList.add('open');
}
function guideFindPick(el) {
  const idx = Number(el.dataset.idx), s = Number(el.dataset.s);
  closeGuideFind();
  openShowChoice(idx, s);
}
document.addEventListener('click', e => {
  if (!e.target.closest || e.target.closest('.g-find')) return;
  closeGuideFind();
});
// Up and down move through the shows found (back to the box from the first); Enter opens one (the button's own click)
document.addEventListener('keydown', e => {
  const row = e.target.closest && e.target.closest('#g-found .gf-row');
  if (!row || !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
  e.stopPropagation();
  if (e.key === 'Enter' || e.key === ' ') return;
  e.preventDefault();
  const rows = [...document.querySelectorAll('#g-found .gf-row')], i = rows.indexOf(row);
  const next = e.key === 'ArrowDown' ? rows[i + 1] : rows[i - 1] || document.getElementById('g-find');
  if (next) next.focus();
}, true);
function showHitLine(ch) {
  const q = normalize(document.getElementById('search-input').value);
  const nn = nowNext(ch);
  if (!nn) return '';
  if (nn.now && matchesAll(normalize(nn.now[2]), q)) return `On now: ${nn.now[2]}`;
  if (nn.next && matchesAll(normalize(nn.next[2]), q)) return `Next ${fmtTime(nn.next[0] * 1000)}: ${nn.next[2]}`;
  const t = Date.now() / 1000, later = (epgList(ch) || []).find(p => p[0] > t && matchesAll(normalize(p[2]), q));
  if (later) return `${fmtDay(later[0] * 1000)}: ${later[2]}`;
  if (nn.next) return `Next ${fmtTime(nn.next[0] * 1000)}: ${nn.next[2]}`;
  return '';
}

// Guide grid: channels down the side, time across, for the category you pick
// How many hours fit across the screen (per browser); pixels per minute follow from the window width
const G_HOURS_KEY = 'crumbelton_guide_hours', G_HOURS = [2, 3, 4, 6];
function guideHours() { const h = Number(lsGet(G_HOURS_KEY, 4)); return G_HOURS.includes(h) ? h : 4; }
function guideChw() { return window.innerWidth <= 860 ? 140 : 230; }
function pxMin() {
  const sc = document.getElementById('g-scroll');
  const w = ((sc && sc.clientWidth) || window.innerWidth) - guideChw();
  return Math.max(1.5, w / (guideHours() * 60));
}
function setGuideHours(v) {
  lsSet(G_HOURS_KEY, Number(v));
  // keep the same moment at the left edge
  const sc = document.getElementById('g-scroll'), before = sc.scrollLeft / pxMin.last;
  renderGuideGrid(false, true);
  sc.scrollLeft = before * pxMin.last;
}
// "Region | City | Name": the first two parts are a place ("SD | Rapid City" is South Dakota, not standard definition),
// so quality tags are read from the rest only
function placeSplit(name) {
  const s = String(name || ''), m = s.match(/^([^|]*\|[^|]*\|)(.*)$/);
  return m ? [m[1], m[2]] : ['', s];
}
// Quality from the provider's tags in the channel name ("ABC FHD", "Sky Sports 4K 50FPS")
function nameBadges(name) {
  const n = ' ' + plainTags(placeSplit(name)[1]).toUpperCase().replace(/[^A-Z0-9]+/g, ' ') + ' ', out = [];
  if (/ (4K|UHD|2160P?) /.test(n)) out.push('4K');
  else if (/ (FHD|1080[PI]?) /.test(n)) out.push('FHD');
  else if (/ (HD|720P?) /.test(n)) out.push('HD');
  else if (/ SD /.test(n)) out.push('SD');
  const f = n.match(/ (25|30|50|60) ?FPS /); if (f) out.push(f[1] + 'FPS');
  if (/ (HEVC|H ?265) /.test(n)) out.push('HEVC');
  return out;
}
// The name without those tags (the badges show them); the full name stays in the tooltip
function nameWithoutTags(name) {
  const [place, rest] = placeSplit(name);
  if (place) return place + ' ' + nameWithoutTags(rest);
  const n = plainTags(name).replace(/(^|[\s|:\-–(\[])(4K|UHD|2160P?|FHD|1080[PI]?|HD|720P?|SD|(25|30|50|60) ?FPS|HEVC|H\.? ?265)(?=$|[\s|)\]])/gi, '$1')
    .replace(/\(\s*\)|\[\s*\]/g, '').replace(/[\s\-–|:(\[\]]+$/, '').replace(/\s{2,}/g, ' ').trim();
  return n || String(name || '');
}
function toggleGuide() { if (document.getElementById('guide').classList.contains('open')) closeGuide(); else openGuide(); }
function markGuideBtn(on) { const b = document.getElementById('guide-btn'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); markNav(); }
// The logo: back to the start (home city, or All Channels), with the guide, Settings, menus and search closed
function goHome() {
  closeModal(); closeSmallPops(); closeAcctMenu(); closeLayoutPop();
  if (document.getElementById('guide').classList.contains('open')) closeGuide();
  if (homeOpen()) closeHome();
  if (appOn()) closeSettings();
  const si = document.getElementById('search-input'); si.value = '';
  selectCategory(startCat());
  document.getElementById('channel-list').scrollTop = 0;
}
function openGuide() {
  if (homeOpen()) closeHome();
  document.getElementById('guide').classList.add('open');
  markGuideBtn(true);
  state.gpShow = null;
  applyGuideView();
  fillGuideCats();
  renderGuideGrid(true);
  if (!epg.ch && !epg.loading) loadEpg();
}
function closeGuide() {
  closeGuideFind();
  markGuideBtn(false);
  document.getElementById('guide').classList.remove('open');
  document.body.classList.remove('gp');
  state.gpShow = null;
}
// ── GUIDE WITH VIDEO ── categories on the left, the picked show's details and the playing channel on top, the timeline
// below. Per browser (crumbelton_guide_view: full | preview, default preview); wide windows only (861 px+), narrower ones keep the full guide.
// A channel name plays it up there without closing the guide (the playing one again: close the guide); a show shows
// its details in #gp-detail (state.gpShow {idx, s}), and one on now also plays its channel.
function gpWanted() { return lsGet(K.guideView, 'preview') !== 'full'; }   // the default since 2026-12-15 (owner)
function gpOn() { return document.body.classList.contains('gp') && matchMedia('(min-width: 861px)').matches; }
function applyGuideView() {
  const open = document.getElementById('guide').classList.contains('open');
  document.body.classList.toggle('gp', open && gpWanted() && !!state.current);   // nothing playing: the full guide
  const b = document.getElementById('g-view');
  if (b) { b.classList.toggle('on', gpWanted()); b.setAttribute('aria-pressed', String(gpWanted())); }
}
function toggleGuideView() {
  lsSet(K.guideView, gpWanted() ? 'full' : 'preview');
  state.gpShow = null;
  applyGuideView();
  renderGuideGrid(true);
}
function gpClearShow() { state.gpShow = null; renderGpDetail(); }
function renderGpDetail() {
  const box = document.getElementById('gp-detail');
  if (!box || !gpOn()) return;
  const nowS = Date.now() / 1000;
  let ch = null, p = null, picked = false;
  if (state.gpShow) { ch = state.channels[state.gpShow.idx]; p = ch ? showAt(ch, state.gpShow.s) : null; picked = !!p; }
  if (!picked) { ch = state.current; p = ch ? (epgList(ch) || []).find(x => x[0] <= nowS && x[1] > nowS) || null : null; }
  if (!ch) { box.innerHTML = '<p class="gp-empty">Click a channel’s name to watch it here · click a show for its details</p>'; return; }
  const playingNow = state.current === ch && (!p || (p[0] <= nowS && p[1] > nowS));
  box.innerHTML = `<div class="gp-ch">${logoBox(ch, 'channel-logo gp-logo')}<span>${esc(chParts(ch).name)}</span>${playingNow ? '<span class="gp-now">Playing</span>' : ''}${picked && !playingNow && state.current ? '<button class="gp-back" data-click="gpClearShow()">Back to what’s playing</button>' : ''}</div>`
    + (p ? showCardHtml(ch, p, nowS, true) : '<p class="gp-empty">No guide info for this channel</p>');
  if (p) fillShowDesc(box, ch, p[0]);
}
function fillGuideCats() {
  const sel = document.getElementById('g-cat');
  const hidden = getHidden();
  const opts = [];
  if (getHome()) opts.push(['home', 'Home: ' + getHome()]);
  if (state.eventGroups.size) opts.push(['live', 'Live now']);
  if (getFavs().size) opts.push(['favs', 'Favourites']);
  getLists().forEach(l => opts.push(['list:' + l.id, l.name]));
  if (getRecentChannels().length || state.currentCat === 'recent') opts.push(['recent', 'Recent']);
  // then the same as the sidebar: pinned categories, All Channels, the named groups in the profile's own order
  const cats = getSortedCategories().filter(c => !hidden.has(c.name));
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
  let html = opts.map(([v, l]) => opt(v, l)).join('');
  if (getSort() === 'smart') {
    const l = smartLayout(cats, { noTop: true });
    html += l.pinned.map(c => opt(c.name, c.name)).join('');
    html += `<optgroup label="More categories">${opt('all', 'All Channels (first 300)')}</optgroup>`;
    l.groups.forEach(x => {
      const items = x.items.map(c => opt(c.name, x.g && x.g !== '~other' ? catPrefix(c.name).rest : c.name)).join('');
      html += x.g ? `<optgroup label="${esc(x.label)}">${items}</optgroup>` : items;
    });
  } else html += opt('all', 'All Channels (first 300)') + cats.map(c => opt(c.name, c.name)).join('');
  sel.innerHTML = html;
  sel.value = state.currentCat;
  if (!sel.value && sel.options.length) sel.value = sel.options[0].value;
}
function guideSelectCat(v) {
  document.getElementById('search-input').value = '';
  selectCategory(v);
  renderGuideGrid(true);
}
function refreshGuideNote() {
  const el = document.getElementById('g-note');
  if (!el || !document.getElementById('guide').classList.contains('open')) return;
  const all = state.filtered;
  let note = epg.loading ? 'Loading the full guide…' : (!epg.ch && xmltvUrl() ? 'Full guide not loaded yet' : '');
  if (all.length > 300) note += (note ? ' · ' : '') + `first 300 of ${all.length.toLocaleString()} channels`;
  el.textContent = note;   // the how-to moved to the details strip under the grid (UI-ROADMAP stage 5)
}
function renderGuideGrid(scrollNow, noFill) {
  const scroller = document.getElementById('g-scroll');
  const keepLeft = scroller.scrollLeft, keepTop = scroller.scrollTop;
  const rows = state.filtered.slice(0, 300);
  const nowS = Date.now() / 1000;
  const t0 = Math.floor((nowS - 3600) / 1800) * 1800, t1 = t0 + 26 * 3600;
  const CHW = guideChw(), PX = pxMin.last = pxMin();
  const W = (t1 - t0) / 60 * PX;
  const x = sec => (sec - t0) / 60 * PX;
  document.getElementById('g-hours').value = String(guideHours());
  applyGuideRows();
  updateChSortUi();
  const favs = getFavs();
  let head = '';
  const tickStep = PX * 30 < 72 ? 3600 : 1800;   // hourly labels when half-hours would crowd
  for (let t = t0; t < t1; t += tickStep) head += `<div class="g-tick${Math.abs(x(t) - x(nowS)) < 80 ? ' under-now' : ''}" style="left:${x(t)}px">${t % 86400 === 0 || t === t0 ? fmtDay(t * 1000) : fmtTime(t * 1000)}</div>`;
  let body = '';
  const rem = new Set(getReminders().map(remId));
  const recd = new Set(state.recs.filter(recLive).map(j => recName(j.ch) + '|' + (j.showStart || 0) / 1000));
  for (const ch of rows) {
    let list = epgList(ch);
    if ((!list || !list.length) && ch._ev) list = [[ch._ev.start / 1000, ch._ev.start / 1000 + 3 * 3600, eventTitle(ch)]];
    let cells = '';
    if (list && list.length) {
      for (const p of list) {
        if (p[1] <= t0 || p[0] >= t1) continue;
        const a = Math.max(p[0], t0), b = Math.min(p[1], t1);
        const on = p[0] <= nowS && p[1] > nowS;
        const rm = p[0] > nowS && rem.has(chKey(ch) + '|' + p[0]);
        const rc = p[1] > nowS && recd.has(recName(ch.name) + '|' + p[0]);
        const when = on ? `${fmtTime(p[0] * 1000)} – ${fmtTime(p[1] * 1000)} · ${Math.max(1, Math.round((p[1] - nowS) / 60))} min left` : fmtTime(p[0] * 1000);
        cells += `<div class="g-prog${on ? ' now' : ''}${p[1] <= nowS ? ' past' : ''}${rm ? ' remind' : ''}${rc ? ' rec' : ''}" style="left:${x(a)}px;width:${Math.max(2, x(b) - x(a) - 2)}px"
          data-idx="${ch.idx}" data-s="${p[0]}" title="${esc(p[2])} · ${fmtTime(p[0] * 1000)} – ${fmtTime(p[1] * 1000)}">${on ? `<i class="g-fill" style="width:${Math.max(0, x(nowS) - x(a))}px"></i>` : ''}${rm ? '<svg class="g-bell" aria-hidden="true"><use href="#i-bell"/></svg>' : ''}${rc ? '<i class="g-recdot" title="Will be recorded"></i>' : ''}<div class="g-in"><div class="g-t">${titleHtml(p[2], p[3])}</div><div class="g-tm">${when}</div></div></div>`;
      }
    } else cells = `<div class="g-none">No guide info</div>`;
    const fav = favs.has(chKey(ch)), qb = nameBadges(ch.name);
    body += `<div class="g-row${state.current === ch ? ' playing' : ''}"><div class="g-ch" data-idx="${ch.idx}" tabindex="0" title="${esc(ch.name)}">
      ${logoBox(ch, 'g-logo')}<span class="g-nm"><span class="g-name">${esc(shortName(qb.length ? nameWithoutTags(ch.name) : ch.name))}</span>${qb.length ? `<span class="g-qb">${qb.map(b => `<b class="q-b">${b}</b>`).join('')}</span>` : ''}</span><span class="g-num">${esc(ch.num)}</span>
      <button class="g-hide" data-key="${esc(chKey(ch))}" data-click="toggleHideChannel(this.dataset.key, event)" title="Hide this channel" aria-label="Hide ${esc(ch.name)}">${ic('eyeoff', 'sm')}</button>
      <button class="g-list${inAnyList(chKey(ch)) ? ' on' : ''}" data-key="${esc(chKey(ch))}" data-click="openListPop(this.dataset.key, this, event)" title="Add to one of your lists" aria-label="Add ${esc(ch.name)} to a list">${ic('listadd', 'sm')}</button>
      <button class="g-fav${fav ? ' active' : ''}" data-key="${esc(chKey(ch))}" data-click="toggleFav(this.dataset.key, event)" title="${fav ? 'Remove from favourites' : 'Add to favourites'}" aria-label="${fav ? 'Remove ' + esc(ch.name) + ' from favourites' : 'Add ' + esc(ch.name) + ' to favourites'}">${ic(fav ? 'starf' : 'star', 'sm')}</button></div>
      <div class="g-track" style="width:${W}px">${cells}</div></div>`;
  }
  if (!rows.length) body = `<div class="empty-state"><div class="empty-text">No channels in this list</div></div>`;
  scroller.innerHTML = `<div class="g-head" style="width:${W + CHW}px"><div class="g-corner"></div><div class="g-ticks" style="width:${W}px">${head}<div class="g-nowtag" style="left:${x(nowS)}px">${fmtTime(nowS * 1000)}</div></div></div>
    <div class="g-body" style="width:${W + CHW}px">${body}<div class="g-nowline" style="left:${CHW + x(nowS)}px"></div></div>`;
  scroller.style.setProperty('--chw', CHW + 'px');
  if (scrollNow) {   // open on a half hour; in its first 15 minutes on the one before, so the now line and its time aren't at the edge
    let from = Math.floor(nowS / 1800) * 1800; if (nowS - from < 900) from -= 1800;
    scroller.scrollLeft = Math.max(0, x(from)); scroller.scrollTop = 0;
  }
  else { scroller.scrollLeft = keepLeft; scroller.scrollTop = keepTop; }
  fitGuideTitles();
  if (!scroller._fitOn) { scroller._fitOn = true; scroller.addEventListener('scroll', () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(fitGuideTitles); } }, { passive: true }); }
  refreshGuideNote();
  renderGpDetail();
  renderGuidePeek();
  if (!noFill) fillGridFromShortGuide(rows);
}
// Channels the full guide doesn't cover: ask the provider per channel (first 60 rows, 4 at a time)
let gridFillToken = 0;
async function fillGridFromShortGuide(rows) {
  if (state.mode !== 'xtream') return;
  const need = rows.slice(0, 60).filter(c => c.sid && !inFullGuide(c) && !guideCache.has(c.sid));
  if (!need.length) return;
  const token = ++gridFillToken;
  let i = 0, done = 0;
  const worker = async () => {
    while (i < need.length && token === gridFillToken) {
      const c = need[i++];
      await fetchGuide(c);
      if (++done % 12 === 0 && token === gridFillToken) renderGuideGridSoon();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (token === gridFillToken) renderGuideGridSoon();
}
function renderGuideGridSoon() {
  clearTimeout(renderGuideGridSoon._t);
  renderGuideGridSoon._t = setTimeout(() => {
    if (!document.getElementById('guide').classList.contains('open')) return;
    renderGuideGrid(false, true);   // re-draw only; the fill already running carries on
  }, 150);
}
function guideScroll(dir) {
  const sc = document.getElementById('g-scroll');
  if (!dir) { renderGuideGrid(true); return; }
  sc.scrollBy({ left: dir * guideHours() * 30 * pxMin(), behavior: 'smooth' });   // half a screen
}
document.addEventListener('click', e => {
  const el = e.target.closest && e.target.closest('#g-scroll .g-prog, #g-scroll .g-ch');
  if (!el || e.target.closest('.g-fav, .g-hide, .g-list')) return;   // the star, the eye and the list button only change your lists
  const ch = state.channels[Number(el.dataset.idx)];
  if (!ch) return;
  if (el.classList.contains('g-prog')) {
    // Any show opens its details card (Watch, Record, Remind…); the channel name plays at once.
    // With video: the details go in the panel, and a show on now also plays its channel up there.
    const s = Number(el.dataset.s), p = showAt(ch, s), nowS = Date.now() / 1000;
    openShowChoice(ch.idx, s);
    if (gpOn() && p && p[0] <= nowS && p[1] > nowS && state.current !== ch) { playChannel(ch.idx); renderGuideGridSoon(); }
    return;
  }
  if (gpOn()) {
    if (state.current === ch) { closeGuide(); return; }   // the playing one again: full view
    state.gpShow = null;
    playChannel(ch.idx);
    renderGuideGridSoon();
    return;
  }
  closeGuide();
  playChannel(ch.idx);
});
setInterval(() => { if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false); }, 60000);

// ═════════ GUIDE DETAILS STRIP ═════════
// (UI-ROADMAP stage 5) Pointing at a show, or focusing a channel, fills a strip under the grid with the show's time,
// minutes left or when it starts, the channel and the start of its description. Nothing is fetched but the guide's own
// descriptions; nothing plays. The guide with video has its own panel and hides the strip.
let guidePeekAt = null;   // { idx, s }
function guidePeekHtml(ch, p, nowS) {
  const on = p[0] <= nowS && p[1] > nowS, ended = p[1] <= nowS;
  const when = on ? `${fmtTime(p[0] * 1000)} – ${fmtTime(p[1] * 1000)} · ${Math.max(1, Math.round((p[1] - nowS) / 60))} min left`
    : ended ? `${fmtTime(p[0] * 1000)} – ${fmtTime(p[1] * 1000)} · ended`
    : `${fmtDay(p[0] * 1000)} – ${fmtTime(p[1] * 1000)} · starts in ${fmtIn(p[0] - nowS)}`;
  const desc = showDesc(ch, p[0] * 1000);
  return `<div class="gk-top"><span class="gk-t">${titleHtml(p[2], p[3])}</span>${on ? '<span class="gk-live">On now</span>' : ''}
      <span class="gk-when">${esc(when)}</span><span class="gk-ch">${esc(chParts(ch).name)}</span></div>
    <div class="gk-desc">${desc ? esc(desc) : '<span class="gk-hint">Click the show to watch, record or set a reminder</span>'}</div>`;
}
function fmtIn(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : m % 60 && m < 600 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.round(m / 60)} h`;
}
function renderGuidePeek() {
  const box = document.getElementById('g-peek');
  if (!box) return;
  const nowS = Date.now() / 1000;
  const ch = guidePeekAt && state.channels[guidePeekAt.idx];
  const p = ch && (guidePeekAt.s != null ? showAt(ch, guidePeekAt.s) : (epgList(ch) || []).find(x => x[0] <= nowS && x[1] > nowS));
  if (!ch || !p) {
    box.classList.remove('has');
    box.innerHTML = ch ? `<div class="gk-top"><span class="gk-t">${esc(chParts(ch).name)}</span></div><div class="gk-desc"><span class="gk-hint">No guide info for this channel · click its name to watch</span></div>`
      : '<div class="gk-desc"><span class="gk-hint">Point at a show for its details · click a channel’s name to watch it · click a show to watch, record or set a reminder</span></div>';
    return;
  }
  box.classList.add('has');
  box.innerHTML = guidePeekHtml(ch, p, nowS);
  if (!showDesc(ch, p[0] * 1000)) {
    const at = guidePeekAt;
    descsFor(ch).then(() => { if (guidePeekAt === at && showDesc(ch, p[0] * 1000)) renderGuidePeek(); });
  }
}
function guidePeek(el) {
  const at = el ? { idx: Number(el.dataset.idx), s: el.classList.contains('g-prog') ? Number(el.dataset.s) : null } : null;
  if (at && guidePeekAt && at.idx === guidePeekAt.idx && at.s === guidePeekAt.s) return;
  if (!at && !guidePeekAt) return;
  guidePeekAt = at;
  renderGuidePeek();
}
document.addEventListener('mouseover', e => {
  const sc = e.target.closest && e.target.closest('#g-scroll');
  if (!sc) return;
  guidePeek(e.target.closest('.g-prog, .g-ch'));
});
document.addEventListener('focusin', e => {
  const el = e.target.closest && e.target.closest('#g-scroll .g-ch, #g-scroll .g-prog');
  if (el) guidePeek(el);
});

document.addEventListener('click', e => {
  const g = document.getElementById('guide');
  if (g.classList.contains('opts') && !(e.target.closest && e.target.closest('#g-vpop, #g-opts-btn, .g-opt'))) toggleGuideOpts(false);
});
