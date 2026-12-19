// ═════════ RECORDINGS (the proxy records; see recorder.js) ═════════
// The list comes from the proxy (GET /recordings) every 30 s and after each change. Record what's on (player
// bar or R), record a show still to come (Guide, or the dot next to "Next"), and the Recordings list in the
// account menu: play here with a seek bar (uses no provider stream), stop, cancel, download, delete.
// A recording that was skipped or failed is announced once per browser (crumbelton_rec_seen).
// state.recs, state.rec, state.recHls start in freshState()
let recSig = null;
async function refreshRecs() {
  try {
    const r = await fetch(`${PROXY}/recordings`, { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    // An admin gets everyone's (recsAll, for the list); recs and series are always this person's own,
    // for the record buttons, counts and notices
    const list = Array.isArray(d.list) ? d.list : [], srs = Array.isArray(d.series) ? d.series : [];
    state.recsAll = list; state.seriesAll = srs; state.recMe = d.me || null; state.recEveryone = !!d.everyone;
    state.recs = d.everyone && d.me ? list.filter(j => (j.owners || []).includes(d.me)) : list;
    state.series = d.everyone && d.me ? srs.filter(r => r.person === d.me) : srs;
    state.recLimit = d.limit || 0; state.recUsed = d.used || 0; state.canSetLimit = !!d.canSetLimit;
    if (Array.isArray(d.autoDeleted)) noticeAutoDeleted(d.autoDeleted);
    state.recFree = d.free;
    state.recConflicts = Array.isArray(d.conflicts) ? d.conflicts : [];
    state.recWarnings = Array.isArray(d.warnings) ? d.warnings : [];
  } catch { return; }
  updateBell();
  updateRecViews();
  noticeBadRecs();
  noticeRecWarnings();
}
setInterval(() => { if (document.getElementById('app').style.display === 'flex' && !document.hidden) refreshRecs(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && document.getElementById('app').style.display === 'flex') refreshRecs(); });
const recLive = j => j.status === 'recording' || j.status === 'scheduled';
// The server keeps names and titles without | : * ? " < > / \ (recorder.js clean), so compare through the same cleaning
const recName = s => String(s || '').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
const sameRecCh = (j, ch) => !!ch && recName(j.ch) === recName(ch.name);
const recById = id => (state.recsAll || state.recs).find(x => x.id === id);
function setRecWho(v) { state.recWho = v; renderRecList(); }
// This channel's running recording (no s), or the one of the show starting at s (seconds)
function recFor(ch, s) {
  if (!ch) return null;
  return state.recs.find(j => sameRecCh(j, ch) && (s == null ? j.status === 'recording' : recLive(j) && j.showStart === s * 1000)) || null;
}
function updateRecViews() {
  const act = state.recs.filter(recLive);
  const v = document.getElementById('acct-rec-val');
  if (v) v.textContent = act.length ? String(act.length) : '';
  const b = document.getElementById('ctrl-rec');
  if (b) {
    const on = !!recFor(state.current);
    b.classList.toggle('on', on);
    const lb = b.querySelector('.rec-lbl'); if (lb) lb.textContent = on ? 'Recording' : 'Rec';
    b.title = on ? 'Recording this channel · click to stop (R)' : 'Record what’s on (R)';
    b.setAttribute('aria-pressed', String(on));
  }
  if (document.getElementById('rec-list')) renderRecList();
  const sig = act.map(j => j.id + j.status).join() + '|' + state.recs.filter(j => j.status === 'done').length;
  if (sig === recSig) return;
  recSig = sig;
  renderCategories();
  if (state.current) renderGuide(state.current);
  if (document.getElementById('guide').classList.contains('open')) renderGuideGrid(false, true);
}
function noticeBadRecs() {
  const bad = state.recs.filter(j => j.status === 'missed' || j.status === 'failed');
  const seenList = lsGet(K.recSeen, null);
  const keep = ids => { try { localStorage.setItem(K.recSeen, JSON.stringify(ids)); } catch {} };
  if (!Array.isArray(seenList)) { keep(bad.map(j => j.id)); return; }   // first time on this screen: no old news
  const seen = new Set(seenList);
  const fresh = bad.filter(j => !seen.has(j.id) && j.endedAt && Date.now() - j.endedAt < 12 * 3600e3);
  keep(bad.map(j => j.id));
  for (const j of fresh) {
    const what = j.status === 'missed' ? 'Recording skipped' : 'Recording failed';
    toast(`${what}: ${j.title} on ${j.ch}. ${j.error || ''}`, 9000);
    notifyRec(what, j);
  }
}
async function notifyRec(what, j) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;
  try {
    const reg = await navigator.serviceWorker.register('/notify-sw.js');
    await navigator.serviceWorker.ready;
    await reg.showNotification(`${what}: ${j.title}`, { body: `${j.ch} · ${j.error || ''}`, tag: 'crumbelton-rec-' + j.id, icon: '/icons/icon-192.png?v=20', badge: '/icons/icon-192.png?v=20' });
  } catch (e) { console.warn('[rec] notification failed', e); }
}
async function addRec(body, okMsg) {
  try {
    const r = await fetch(`${PROXY}/recordings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 409 && (d.conflicts || []).length) { askRecConflict(body, okMsg, d); return null; }
    if (!r.ok) { toast(d.error ? `Can’t record: ${d.error}` : `Can’t record (HTTP ${r.status})`, 6000); return null; }
    toast(d.existed ? `Already recording: ${d.job.title}` : okMsg(d.job), 4000);
    await refreshRecs();
    return d.job;
  } catch { toast('Can’t reach the proxy to record', 4000); return null; }
}
async function recPost(path, id) {
  try { const r = await fetch(`${PROXY}/recordings/${path}?id=${encodeURIComponent(id)}`, { method: 'POST' }); return r.ok; }
  catch { return false; }
}
function showAt(ch, s) {
  return (epgList(ch) || []).find(x => x[0] === s) || (ch._ev ? [s, s + 3 * 3600, eventTitle(ch)] : null);
}
function recBody(ch, p) {
  const b = { url: ch.url, ch: ch.name, title: p ? p[2] : ch.name, max: state.maxStreams ?? '' };
  if (p) { b.s = p[0]; b.e = p[1]; b.desc = showDesc(ch, p[0] * 1000) || ''; }
  return b;
}
// Player bar ⏺ / R: record what's on until the show ends (an hour if the guide doesn't say), or stop
function toggleRecordNow() {
  const ch = state.current;
  if (!ch) { toast('Pick a channel to record', 2500); return; }
  const running = recFor(ch);
  if (running) { askStopRec(running.id); return; }
  const t = Date.now() / 1000;
  const p = (epgList(ch) || []).find(x => x[0] <= t && x[1] > t) || null;
  addRec(Object.assign(recBody(ch, p), { now: true }), j => `Recording ${j.title} until ${fmtTime(j.end)}`);
}
// A show still to come: record it, or cancel that
async function toggleRecordShow(idx, s, extend) {
  const ch = state.channels[idx];
  const p = ch && showAt(ch, s);
  if (!p) return;
  const j = recFor(ch, s);
  if (j) {
    if (j.status === 'recording') { askStopRec(j.id); return; }
    if (await recPost('stop', j.id)) toast(`Recording cancelled: ${j.title}`, 3000);
    refreshRecs();
    return;
  }
  const body = recBody(ch, p);
  if (extend) body.extend = extend;
  addRec(body, j => `Will record ${p[2]} · ${fmtDay(p[0] * 1000)} on ${ch.name}` + (j.extend ? ` · until ${fmtTime(j.end)}` : ''));
}
function recNextBtn(ch, s) {
  const on = !!recFor(ch, s);
  return `<button class="remind-btn rec-btn${on ? ' on' : ''}" data-click="recordNext()" title="${on ? 'Cancel the recording' : 'Record it'}" aria-pressed="${on}">${ic('rec')}<span class="simple-only nx-lbl">${on ? 'Recording' : 'Record'}</span></button>`;
}
function recordNext() {
  const ch = state.current;
  if (!ch) return;
  const t = Date.now() / 1000;
  const p = (epgList(ch) || []).find(x => x[0] > t);
  if (p) toggleRecordShow(ch.idx, p[0]);
}
// Guide: a show's details card. Still to come: record it, every episode, or a reminder. On now: watch it
// (first, so Enter plays), record from now, every episode. Already over: its description (no catch-up).
function openShowChoice(idx, s) {
  const ch = state.channels[idx];
  const p = ch && showAt(ch, s);
  if (!p) return;
  if (gpOn()) { state.gpShow = { idx, s: p[0] }; renderGpDetail(); return; }
  openShowCard(ch, p, Date.now() / 1000);
}
// The card's contents: title, time, description, buttons. In the pop-up (with Close) or in the guide's details panel.
// Still to come: Record, Record series, Remind me. On now: Watch, Record (from now), Record series. Over: Watch the channel.
function showCardHtml(ch, p, nowS, panel) {
  const s = p[0], idx = ch.idx, later = s > nowS, on = !later && p[1] > nowS;
  const desc = showDesc(ch, s * 1000), series = seriesFor(ch, p[2]);
  const seriesBtn = `<button data-click="showChoice('series', ${idx}, ${s})">${ic('rec')} ${series ? 'Series settings' : 'Record series'}</button>`;
  let when, buttons;
  if (later) {
    const rec = recFor(ch, s), rem = hasReminder(ch, s);
    when = `${esc(fmtDay(s * 1000))} – ${esc(fmtTime(p[1] * 1000))}`;
    buttons = `<button class="${rec ? '' : 'primary '}sc-rec" data-click="showChoice('rec', ${idx}, ${s}, this)">${ic('rec')} ${rec ? 'Cancel recording' : 'Record'}</button>
      ${rec ? `<button data-click="showChoice('extend', ${idx}, ${s})">Extra time${rec.extend ? ` (+${rec.extend})` : ''}</button>`
        : `<select class="sc-ext" aria-label="Extra time at the end" title="Keep recording after the show’s end, for one that runs late">${extendOptions(0)}</select>`}
      ${seriesBtn}
      <button data-click="showChoice('remind', ${idx}, ${s})">${ic('bell')} ${rem ? 'Cancel reminder' : 'Remind me'}</button>`;
  } else {
    const running = on ? (recFor(ch, s) || recFor(ch)) : null;
    when = (on ? '<span class="sc-live">On now</span> ' : '') + esc(on
      ? `${fmtTime(s * 1000)} – ${fmtTime(p[1] * 1000)} · ${Math.max(1, Math.round((p[1] - nowS) / 60))} min left`
      : `${fmtDay(s * 1000)} – ${fmtTime(p[1] * 1000)} · ended`);
    const watching = panel && state.current === ch;
    const watch = watching ? '<button class="sc-watch" data-click="closeGuide()">' + ic('fs') + ' Back to TV</button>'
      : on ? `<button class="primary sc-watch" data-click="showChoice('watch', ${idx}, ${s})">${ic('play')} Watch</button>`
      : `<button class="sc-watch" data-click="showChoice('watch', ${idx}, ${s})">${ic('play')} Watch the channel</button>`;
    buttons = on ? `${watch}
      <button data-click="showChoice('recnow', ${idx}, ${s})" title="${running ? 'Stop this recording' : 'Records from now to the end of the show'}">${ic('rec')} ${running ? 'Stop recording' : 'Record'}</button>
      ${running ? `<button data-click="showChoice('extend', ${idx}, ${s})">Extra time${running.extend ? ` (+${running.extend})` : ''}</button>` : ''}
      ${seriesBtn}` : `${watch}
      ${seriesBtn}`;
  }
  let extra = '';
  if (panel) {   // the guide with video: how far through, and what's next
    if (on) extra += `<div class="sc-prog" title="${Math.round((nowS - s) / (p[1] - s) * 100)}% through"><i style="width:${Math.max(0, Math.min(100, (nowS - s) / (p[1] - s) * 100))}%"></i></div>`;
    const nx = p[1] > nowS ? (epgList(ch) || []).find(x => x[0] >= p[1]) : null;
    if (nx) extra += `<p class="sc-next">Next: <b>${titleHtml(nx[2], nx[3])}</b> · ${esc(fmtTime(nx[0] * 1000))}</p>`;
  }
  return `<h3>${titleHtml(p[2], p[3])}</h3>
    <p>${when}${panel ? '' : ' · ' + esc(ch.name)}</p>${extra}
    <p class="sc-desc"${panel ? '' : ' id="sc-desc"'}${desc ? '' : ' hidden'}>${esc(desc)}</p>
    ${!later && !on ? '<p class="sc-series">This show has ended; your provider keeps no catch-up for it.</p>' : ''}
    ${series ? '<p class="sc-series">Every episode of this show is being recorded.</p>' : ''}
    <div class="modal-actions sc-actions">${buttons}${panel ? '' : `
      <button data-click="closeModal()">Close</button>`}
    </div>`;
}
// The full guide's description arrives a moment later
function fillShowDesc(root, ch, s) {
  if (showDesc(ch, s * 1000)) return;
  descsFor(ch).then(() => { const el = root.querySelector('.sc-desc'), d = showDesc(ch, s * 1000); if (el && d && root.isConnected) { el.textContent = d; el.hidden = false; } });
}
// The pop-up card (any show; the guide's details panel is renderGpDetail)
function openShowCard(ch, p, nowS) {
  openModal(showCardHtml(ch, p, nowS, false));
  const later = p[0] > nowS, on = !later && p[1] > nowS;
  const first = document.querySelector(later ? '#modal .sc-rec' : '#modal .sc-watch');
  if (first && (later || on)) first.focus();
  else { const close = document.querySelector('#modal .sc-actions button:last-child'); if (close) close.focus(); }
  fillShowDesc(document.getElementById('modal'), ch, p[0]);
}
// Record what's on now on a channel (not necessarily the one playing), or stop that recording
function toggleRecordOn(ch, p) {
  const running = recFor(ch, p[0]) || recFor(ch);
  if (running) { askStopRec(running.id); return; }
  addRec(Object.assign(recBody(ch, p), { now: true }), j => `Recording ${j.title} until ${fmtTime(j.end)}`);
}
function showChoice(what, idx, s, el) {
  // The card's extra-time choice (a show still to come, not yet recorded), read before the card closes
  const extSel = el && el.closest('.sc-actions') ? el.closest('.sc-actions').querySelector('.sc-ext') : null;
  const extend = extSel ? Number(extSel.value) || 0 : 0;
  closeModal();
  const ch = state.channels[idx];
  if (what === 'watch' && ch) {
    if (gpOn()) { playChannel(idx); renderGuideGridSoon(); return; }
    closeGuide(); playChannel(idx); return;
  }
  const p = ch && showAt(ch, s);
  if (!p) return;
  if (what === 'recnow') toggleRecordOn(ch, p);
  else if (what === 'rec') toggleRecordShow(idx, s, extend);
  else if (what === 'extend') {
    const j = recFor(ch, s) || (p[0] <= Date.now() / 1000 ? recFor(ch) : null);
    if (j) openExtend(j.id, 0);
  }
  else if (what === 'series') openSeriesForm(idx, p[2]);
  else toggleReminder(ch, p[0], p[1], p[2]);
  if (gpOn()) { renderGpDetail(); setTimeout(renderGpDetail, 1200); }   // recordings come back from the proxy
}
function askStopRec(id) {
  const j = recById(id);
  if (!j) return;
  openModal(`<h3>Stop recording?</h3>
    <p><b>${esc(j.title)}</b> on ${esc(j.ch)}. What’s recorded so far is kept.</p>
    <div class="modal-actions"><button class="danger-btn" data-id="${esc(id)}" data-click="confirmStopRec(this.dataset.id)">Stop recording</button>
    <button data-id="${esc(id)}" data-click="openExtend(this.dataset.id, 0)">Add extra time</button>
    <button class="primary" data-click="closeModal()">Keep recording</button></div>`);
}
async function confirmStopRec(id) {
  closeModal();
  const j = recById(id);
  if (await recPost('stop', id)) toast(`Recording stopped${j ? ': ' + j.title : ''}`, 3000);
  refreshRecs();
}
async function cancelRec(id) {
  const j = recById(id);
  if (await recPost('stop', id)) toast(`Recording cancelled${j ? ': ' + j.title : ''}`, 3000);
  refreshRecs();
}
// Delete asks once more on the same button (4 s)
async function armDeleteRec(btn) {
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1'; btn.textContent = 'Delete?'; btn.classList.add('armed');
    setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = 'Delete'; btn.classList.remove('armed'); } }, 4000);
    return;
  }
  if (state.rec && state.rec.id === btn.dataset.id) stopStream();
  if (await recPost('delete', btn.dataset.id)) toast('Recording deleted', 2500);
  refreshRecs();
}
function fmtSize(b) { return b >= 1e12 ? (b / 1e12).toFixed(1) + ' TB' : b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB'; }
function fmtLen(s) {
  s = Math.round(s || 0);
  if (s < 60) return s + ' s';
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
function fmtClock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
function openRecordings() {
  state.recFind = '';
  state.recSelecting = false;
  state.recSel = new Set();
  state.recBulkArmed = false;
  const v = recView();
  openModal(`<h3>Recordings</h3><p id="rec-sub"></p><div id="rec-store"></div>
    <div class="rec-tools" id="rec-tools" hidden>
      <span class="rec-find">${ic('search')}<input type="search" id="rec-find" placeholder="Search recordings" aria-label="Search recordings" data-input="recFindInput(this.value)"></span>
      <select id="rec-sort" aria-label="Order" data-change="setRecView('sort', this.value)">
        <option value="date"${v.sort === 'date' ? ' selected' : ''}>Newest first</option>
        <option value="title"${v.sort === 'title' ? ' selected' : ''}>Title A–Z</option>
        <option value="size"${v.sort === 'size' ? ' selected' : ''}>Largest first</option></select>
      <span class="rec-seg" role="group" aria-label="View">
        <button id="rec-v-folders" aria-pressed="${v.mode === 'folders'}" data-click="setRecView('mode', 'folders')" title="Episodes of a show together">Folders</button>
        <button id="rec-v-list" aria-pressed="${v.mode === 'list'}" data-click="setRecView('mode', 'list')" title="Every recording on its own">List</button></span>
      <button id="rec-select" aria-pressed="false" data-click="recSelectToggle()">Select</button>
    </div>
    <div class="rec-bulk" id="rec-bulk" hidden></div>
    <div class="rec-list" id="rec-list"></div>
    <div class="modal-actions"><button class="primary" data-click="closeModal()">Close</button></div>`, true);
  renderRecList();
  refreshRecs();
}
function renderRecList() {
  const box = document.getElementById('rec-list');
  if (!box) return;
  // An admin sees everyone's, and can show one person's
  const who = state.recEveryone ? (state.recWho || '') : '';
  const L = (state.recsAll || state.recs).filter(j => !who || (j.owners || []).includes(who));
  const sub = document.getElementById('rec-sub');
  const store = document.getElementById('rec-store');
  if (store) store.innerHTML = storageLine();
  sub.textContent = L.length || (state.series || []).length ? `Recorded on the server, so this screen can be off. Each recording uses one of your streams while it runs.`
    : 'Nothing recorded yet. Press ⏺ in the player bar (R) to record what’s on, or pick a show still to come in the Guide.';
  const when = j => fmtDay(j.showStart || j.start);
  const row = j => {
    const id = esc(j.id);
    let meta = '', btns = '';
    if (j.status === 'recording') {
      meta = ` · ${fmtLen(j.dur)} so far · until ${fmtTime(j.end)}${extNote(j)}`;
      btns = `${j.playable ? `<button data-id="${id}" data-click="playRecording(this.dataset.id)">${ic('play')} Watch from the start</button>` : ''}
        <button data-id="${id}" data-click="openExtend(this.dataset.id, 1)">Extra time</button>
        <button class="danger-btn" data-id="${id}" data-click="askStopRec(this.dataset.id)">Stop</button>`;
    } else if (j.status === 'scheduled') {
      meta = ` · starts ${fmtTime(j.start)} · ends ${fmtTime(j.end)}${extNote(j)}`;
      btns = `<button class="prio-btn${j.priority === 'high' ? ' on' : ''}" data-id="${id}" aria-pressed="${j.priority === 'high'}" data-click="togglePriority(this)"
          title="High priority: if streams run short, recordings that would leave this one without a stream don’t start (nothing running is stopped)">Priority</button>
        <button data-id="${id}" data-click="openExtend(this.dataset.id, 1)">Extra time</button>
        <button data-id="${id}" data-click="cancelRec(this.dataset.id)">Cancel</button>`;
    } else {
      if (j.status === 'done') meta = ` · ${fmtLen(j.dur)} · ${fmtSize(j.bytes)}`;
      btns = (j.playable ? `<button class="primary" data-id="${id}" data-click="playRecording(this.dataset.id)">${ic('play')} Play</button>
        <a class="btn-link" href="${PROXY}/recordings/file?id=${esc(encodeURIComponent(j.id))}&dl=1" download title="Save the video file (MPEG-TS)">Download</a>` : '') +
        (j.playable ? `<button class="keep-btn${j.kept ? ' on' : ''}" data-id="${id}" aria-pressed="${j.kept}" data-click="toggleKeepRec(this)" title="${j.kept ? 'Kept: never deleted to make room. Click to allow it.' : 'Keep: never delete this one to make room'}">${j.kept ? 'Kept' : 'Keep'}</button>` : '') +
        `<button data-id="${id}" data-click="armDeleteRec(this)">Delete</button>`;
    }
    const err = j.status === 'missed' || j.status === 'failed' ? `<span class="rr-err">${j.status === 'missed' ? 'Skipped' : 'Failed'}: ${esc(j.error)}</span>`
      : recLive(j) ? recClashHtml(j) : j.note && j.note !== 'Stopped early' ? `<span class="rr-note">${esc(j.note)}</span>` : '';
    const mine = !state.recMe || (j.owners || []).includes(state.recMe);
    if (state.recEveryone && (j.ownerNames || []).length) meta += ` · ${esc(j.ownerNames.join(', '))}`;
    if (mine && !j.series && j.status !== 'missed' && j.status !== 'failed' && state.channels.some(c => sameRecCh(j, c))) {
      btns = `<button data-id="${id}" data-click="seriesFromRec(this.dataset.id)" title="Record every episode of this show on ${esc(j.ch)}">Every episode</button>` + btns;
    }
    const tag = j.series ? '<span class="rr-tag">Series</span>' : '';
    const sel = state.recSelecting && recDeletable(j) ? `<input type="checkbox" class="rr-sel" data-id="${id}" aria-label="Select ${esc(j.title)}"${j.kept ? ' disabled title="Marked Keep: it stays"' : ''}${state.recSel.has(j.id) ? ' checked' : ''} data-change="recSelOne(this)">` : '';
    return `<div class="rec-row ${esc(j.status)}${sel ? ' selecting' : ''}">${sel}<div class="rr-main"><b>${j.status === 'recording' ? '<i class="rec-dot"></i>' : ''}${esc(j.title)}${tag}</b>
      <span>${esc(when(j))} · ${esc(j.ch)}${meta}</span>${err}</div><div class="rr-btns">${btns}</div></div>`;
  };
  const by = st => L.filter(j => st.includes(j.status));
  const sec = (label, list) => list.length ? `<div class="rec-sec">${label}</div>` + list.map(row).join('') : '';
  const S = (state.seriesAll || state.series || []).filter(r => !who || r.person === who);
  const srow = r => `<div class="rec-row series"><div class="rr-main"><b>Every “${esc(r.title)}”</b>
      <span>${state.recEveryone && r.personName ? esc(r.personName) + ' · ' : ''}${esc(r.ch)} · ${r.keep ? 'keeps the newest ' + r.keep : 'keeps all'} · ${r.recorded} recorded${r.next ? ' · next ' + esc(fmtDay(r.next)) : ''}</span>
      ${r.error ? `<span class="rr-err">${esc(r.error)}</span>` : ''}</div>
      <div class="rr-btns">${state.channels.some(c => c.name === r.ch) ? `<button data-ch="${esc(r.ch)}" data-title="${esc(r.title)}" data-click="seriesSettings(this)">Settings</button>` : ''}
      <button data-id="${esc(r.id)}" data-click="armDeleteSeries(this)">Stop series</button></div></div>`;
  const whoPick = state.recEveryone && ppl.list.length > 1 ? `<label class="rec-who">Show <select data-change="setRecWho(this.value)" aria-label="Whose recordings">
      <option value="">Everyone’s</option>${ppl.list.map(p => `<option value="${esc(p.id)}"${p.id === who ? ' selected' : ''}>${esc(p.name)}’s${p.id === state.recMe ? ' (yours)' : ''}</option>`).join('')}</select></label>` : '';
  // Search, order, folders (see RECORDING FOLDERS)
  const q = state.recFind || '', hit = j => recMatches(j, q), view = recView();
  const tools = document.getElementById('rec-tools');
  if (tools) tools.hidden = !L.some(recDeletable) && !q;
  const finished = by(['done']).filter(hit);
  const recorded = view.mode === 'list' ? sec('Recorded', recSorted(finished, view.sort)) : recFoldersHtml(finished, view, row, !!q);
  const shown = by(['recording', 'scheduled', 'done', 'missed', 'failed']).filter(hit);
  box.innerHTML = whoPick + (S.length && !q ? '<div class="rec-sec">Series</div>' + S.map(srow).join('') : '') +
    sec('Recording now', by(['recording']).filter(hit)) +
    sec('Coming up', by(['scheduled']).filter(hit).sort((a, b) => a.start - b.start)) +
    recorded +
    sec('Missed or failed', by(['missed', 'failed']).filter(hit)) +
    (q && !shown.length ? `<p class="rec-none">No recordings match “${esc(q)}”.</p>` : '');
  recBulkBar();
}
// ── Series: every airing of a show on a channel (the proxy reads the guide itself; see recorder.js) ──
// Where this channel's guide comes from, for the proxy: the full guide (by tvg-id) or Xtream's short guide
function guideSource(ch) {
  if (inFullGuide(ch) && xmltvUrl()) return { xmltv: xmltvUrl(), id: ch.tvgId };
  if (state.mode === 'xtream' && state.server && ch.sid) {
    return { short: `${state.server}/player_api.php?username=${encodeURIComponent(state.user)}&password=${encodeURIComponent(state.pass)}&action=get_short_epg&stream_id=${ch.sid}&limit=30` };
  }
  return null;
}
const seriesFor = (ch, title) => (state.series || []).find(r => sameRecCh(r, ch) && recName(r.title).toLowerCase() === recName(title).toLowerCase()) || null;
function openSeriesForm(idx, title) {
  const ch = state.channels[idx];
  if (!ch) return;
  if (!guideSource(ch)) { toast('This channel has no guide, so its shows can’t be found for a series', 5000); return; }
  const r = seriesFor(ch, title);
  const keep = r ? r.keep : 5;
  const opt = (v, l) => `<option value="${v}"${v === keep ? ' selected' : ''}>${l}</option>`;
  openModal(`<h3>${r ? 'Series settings' : 'Record every episode'}</h3>
    <p>Every “${esc(title)}” on ${esc(ch.name)}, whenever the guide lists it. Each one starts a minute early and ends 2 minutes late, and uses one of your streams while it records.</p>
    <div class="sr-form">
      <label for="sr-keep">Keep</label>
      <select id="sr-keep">${opt(3, 'The newest 3')}${opt(5, 'The newest 5')}${opt(10, 'The newest 10')}${opt(0, 'All of them')}</select>
      <label for="sr-ext">Extra time</label>
      <select id="sr-ext" title="Keep recording after each episode’s end, for a show that runs late">${extendOptions(r ? r.extend || 0 : 0)}</select>
      <label class="sr-check"><input type="checkbox" id="sr-prio"${r && r.priority === 'high' ? ' checked' : ''}> High priority (if streams run short, others give way to it)</label>
      <label class="sr-check"><input type="checkbox" id="sr-rep"${!r || r.skipRepeats ? ' checked' : ''}> Skip repeats${guideSource(ch).xmltv ? ' (when the guide describes the episode)' : ''}</label>
    </div>
    <div class="modal-actions">
      <button class="primary sc-rec" data-idx="${idx}" data-title="${esc(title)}" data-click="saveSeries(this)">${ic('rec')} ${r ? 'Save' : 'Record series'}</button>
      <button data-click="closeModal()">Cancel</button>
    </div>`);
  document.getElementById('sr-keep').focus();
}
async function saveSeries(btn) {
  const ch = state.channels[Number(btn.dataset.idx)], title = btn.dataset.title;
  const keep = Number(document.getElementById('sr-keep').value), skipRepeats = document.getElementById('sr-rep').checked;
  const extend = Number(document.getElementById('sr-ext').value) || 0;
  const priority = document.getElementById('sr-prio').checked ? 'high' : 'normal';
  closeModal();
  if (!ch) return;
  try {
    const r = await fetch(`${PROXY}/recordings/series`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: ch.url, ch: ch.name, title, guide: guideSource(ch), keep, skipRepeats, extend, priority, max: state.maxStreams ?? '' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error ? `Can’t record the series: ${d.error}` : `Can’t record the series (HTTP ${r.status})`, 6000); return; }
    const n = (d.list || []).filter(recLive).length;
    toast(d.series.error ? `Series saved, but ${d.series.error.toLowerCase()}`
      : `Recording every ${title} on ${ch.name}` + (n ? ` · ${n} coming up` : ' · none in the guide yet; it checks every 30 minutes'), 6000);
    refreshRecs();
  } catch { toast('Can’t reach the proxy to record', 4000); }
}
// From a recording in the list: every episode of that show on that channel
function seriesFromRec(id) {
  const j = recById(id);
  const ch = j && state.channels.find(c => sameRecCh(j, c));
  if (!ch) { toast('That channel isn’t in this playlist', 4000); return; }
  openSeriesForm(ch.idx, j.title);
}
async function armDeleteSeries(btn) {
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1'; btn.textContent = 'Stop series?'; btn.classList.add('armed');
    setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = 'Stop series'; btn.classList.remove('armed'); } }, 4000);
    return;
  }
  const r = (state.seriesAll || state.series || []).find(x => x.id === btn.dataset.id);
  if (await recPost('series/delete', btn.dataset.id)) toast(`Series stopped${r ? ': ' + r.title : ''}. Recorded episodes are kept.`, 4000);
  refreshRecs();
}
function seriesSettings(btn) {
  const ch = state.channels.find(c => c.name === btn.dataset.ch);
  if (ch) openSeriesForm(ch.idx, btn.dataset.title);
}
// ── Storage limit (set by an admin) and Keep ──
function storageLine() {
  const used = state.recUsed || 0, lim = state.recLimit || 0;
  const pct = lim ? Math.min(100, used / lim * 100) : 0;
  const txt = lim ? `Using ${fmtSize(used)} of ${fmtSize(lim)}` : `Using ${fmtSize(used)} · no limit`;
  if (isSimple()) return '';   // storage numbers mean nothing to a viewer; the admin sees them
  const free = state.recFree ? ` · ${fmtSize(state.recFree)} free on the server` : '';
  return `<div class="rec-storage${lim && pct >= 90 ? ' near' : ''}">
      ${lim ? `<div class="rs-bar" role="meter" aria-label="Recordings storage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
      <span class="rs-text">${txt}${free}${lim ? '. When full, the oldest are deleted to make room (not ones marked Keep).' : ''}</span>
      ${state.canSetLimit ? `<button data-click="openLimitForm()">Storage limit</button>` : ''}
    </div>`;
}
function openLimitForm() {
  const gb = state.recLimit ? Math.round(state.recLimit / 1e9) : '';
  openModal(`<h3>Recordings storage limit</h3>
    <p>The most all recordings together may use. When they go over it, the oldest finished recordings are deleted to make room; ones marked <b>Keep</b> and ones still recording never are. Leave it empty for no limit.</p>
    <div class="sr-form">
      <label for="lim-gb">Limit</label>
      <span class="lim-in"><input type="number" id="lim-gb" min="0" step="50" value="${gb}" placeholder="No limit" data-input="limitPreview()"> GB</span>
    </div>
    <p class="lim-preview" id="lim-preview"></p>
    <div class="modal-actions"><button class="primary" data-click="saveLimit()">Save</button><button data-click="limitDone()">Cancel</button></div>`);
  limitPreview();
  document.getElementById('lim-gb').focus();
}
// What a new limit would delete right now
function limitPreview() {
  const el = document.getElementById('lim-preview');
  if (!el) return;
  const gb = Number(document.getElementById('lim-gb').value) || 0;
  const lim = gb * 1e9;
  let used = state.recUsed || 0;
  if (!lim || used <= lim) { el.textContent = lim ? `Recordings use ${fmtSize(used)} now: nothing is deleted.` : ''; el.classList.remove('warn'); return; }
  const cand = (state.recsAll || state.recs).filter(j => (j.status === 'done' || j.status === 'failed') && j.bytes && !j.kept).sort((a, b) => (a.endedAt || a.start) - (b.endedAt || b.start));
  let n = 0, freed = 0;
  for (const j of cand) { if (used <= lim) break; used -= j.bytes; freed += j.bytes; n++; }
  el.textContent = `Saving this deletes ${n} recording${n === 1 ? '' : 's'} now (${fmtSize(freed)}), oldest first.` + (used > lim ? ' Even then it’s over: the rest are marked Keep or still recording.' : '');
  el.classList.add('warn');
}
async function saveLimit() {
  const v = document.getElementById('lim-gb').value.trim();
  const gb = v === '' ? 0 : Number(v);
  try {
    const r = await fetch(`${PROXY}/recordings/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limitGB: gb }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error || `Can’t save the limit (HTTP ${r.status})`, 5000); return; }
    toast(gb ? `Recordings storage limit: ${fmtSize(gb * 1e9)}` : 'No storage limit for recordings', 3000);
  } catch { toast('Can’t reach the proxy', 4000); return; }
  await refreshRecs();
  limitDone();
}
// The limit form came from Settings or from the Recordings list: go back there
function limitDone() { if (settingsOpen()) { closeModal(); renderSetRec(); } else openRecordings(); }
async function toggleKeepRec(btn) {
  const id = btn.dataset.id, on = btn.getAttribute('aria-pressed') !== 'true';
  let r;
  try { r = await fetch(`${PROXY}/recordings/keep?id=${encodeURIComponent(id)}&on=${on ? 1 : 0}`, { method: 'POST' }); } catch {}
  if (!r) { toast('Can’t reach the proxy', 3000); return; }
  // (refused, e.g. taking Keep off a recording another profile has too: the server says why)
  if (!r.ok) { const d = await r.json().catch(() => ({})); toast(d.error || `Can’t change it (HTTP ${r.status})`, 4000); return; }
  toast(on ? 'Kept: never deleted to make room' : 'No longer kept: may be deleted when storage is full', 3000);
  refreshRecs();
}
function noticeAutoDeleted(list) {
  const seenList = lsGet(K.recDelSeen, null);
  const keep = ids => { try { localStorage.setItem(K.recDelSeen, JSON.stringify(ids)); } catch {} };
  const ids = list.map(d => d.id + d.at);
  if (!Array.isArray(seenList)) { keep(ids); return; }
  const seen = new Set(seenList);
  const fresh = list.filter(d => !seen.has(d.id + d.at) && Date.now() - d.at < 12 * 3600e3);
  keep(ids);
  if (fresh.length === 1) toast(`Deleted to make room (storage limit): ${fresh[0].title} on ${fresh[0].ch}`, 8000);
  else if (fresh.length > 1) toast(`Deleted ${fresh.length} old recordings to make room (storage limit)`, 8000);
}
// ── Watching a recording (here, through hls.js; seekable, also while it's still recording) ──
function recSpan(v) { const s = v.seekable; return s.length ? s.end(s.length - 1) : (isFinite(v.duration) ? v.duration : 0); }
function playRecording(id) {
  const j = recById(id);
  if (!j || !j.playable) return;
  closeModal();
  stopStream();
  const v = tsVideo();
  state.rec = { id, title: j.title, ch: j.ch };
  state.userPaused = false;
  const pm = document.getElementById('player-main');
  pm.classList.add('playing', 'rec-mode');
  setIdle(false);
  document.getElementById('playing-name').textContent = j.title;
  document.getElementById('playing-meta').textContent = `Recording · ${j.ch} · ${fmtDay(j.showStart || j.start)}`;
  document.getElementById('prev-name').textContent = j.title;
  document.getElementById('prev-cat').textContent = `Recording · ${j.ch}`;
  document.getElementById('guide-now').textContent = j.title;
  document.getElementById('guide-now-time').textContent = `Recorded ${fmtDay(j.showStart || j.start)}${j.dur ? ' · ' + fmtLen(j.dur) : ''}`;
  document.getElementById('guide-fill').style.width = '0';
  document.getElementById('guide-next').textContent = '';
  const de = document.getElementById('guide-desc'); de.textContent = j.desc || ''; de.title = j.desc || '';
  setStreamStatus('idle', 'Loading recording');
  showSpinner(true);
  const hls = new Hls({ enableWorker: true, startPosition: 0, backBufferLength: 120, maxBufferLength: 30 });
  state.recHls = hls;
  hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay(v, () => v.play()));
  hls.on(Hls.Events.ERROR, (_, d) => {
    if (!d.fatal || state.recHls !== hls) return;
    console.warn('[rec] playback error', d.details);
    toast('This recording can’t be played here. Try Download.', 6000);
    stopStream();
  });
  hls.loadSource(`${PROXY}/recordings/play.m3u8?id=${encodeURIComponent(id)}`);
  hls.attachMedia(v);
  v.muted = state.muted;
  v.volume = lsGet(K.volume, 80) / 100;
  updateTsUi(); updateRecSeek(); showUi();
}
function updateRecSeek() {
  if (!state.rec) return;
  const v = tsVideo(), len = recSpan(v);
  document.getElementById('guide-fill').style.width = len ? Math.min(100, v.currentTime / len * 100) + '%' : '0';
  const r = document.getElementById('rec-range');
  if (r && document.activeElement !== r) r.value = len ? String(Math.round(v.currentTime / len * 1000)) : '0';
  document.getElementById('rec-pos').textContent = fmtClock(v.currentTime);
  document.getElementById('rec-len').textContent = fmtClock(len);
}
function recSeek(val) {
  const v = tsVideo(), len = recSpan(v);
  if (len) v.currentTime = Math.min(len - 0.3, Number(val) / 1000 * len);
  updateRecSeek();
}
(function () {
  const v = document.getElementById('video-el');
  v.addEventListener('timeupdate', updateRecSeek);
  v.addEventListener('playing', () => { if (state.rec) { showSpinner(false); setStreamStatus('live', 'Playing recording'); updateTsUi(); } });
  v.addEventListener('ended', () => { if (state.rec) { setStreamStatus('idle', 'End of the recording'); updateTsUi(); } });
})();

// ═════════ RECORDING EXTRA TIME ═════════
// Extra minutes past a recording's normal end (the show's end + 2 min), for a show that runs late: when scheduling
// (the show card, a series), or on one scheduled or running (the list, the card, the Stop dialog). The proxy moves the
// end at once and refuses an amount that would need more streams than the account has, naming what's in the way
// (someone else's only by its time), unless you choose to go ahead (recorder.js extendJob).
const EXTEND_CHOICES = [0, 5, 15, 30, 60, 90];
function extNote(j) { return j.extend ? ` (+${j.extend}\u00a0min)` : ''; }
function extendOptions(sel) {
  const list = EXTEND_CHOICES.includes(sel) ? EXTEND_CHOICES : [...EXTEND_CHOICES, sel].sort((a, b) => a - b);
  return list.map(m => `<option value="${m}"${m === sel ? ' selected' : ''}>${m ? `${m} min more` : 'Ends on time'}</option>`).join('');
}
function conflictLine(c) {
  const what = c.other ? 'Another profile’s recording' : `<b>${esc(c.title)}</b> on ${esc(c.ch)}`;
  return `<li>${what} · ${esc(fmtDay(c.start))} – ${esc(fmtTime(c.end))}</li>`;
}
function openExtend(id, fromList) {
  const j = recById(id);
  if (!j) return;
  state.extId = id;
  state.extFrom = fromList ? 'list' : '';
  const now = j.extend || 0, normal = j.end - now * 60000;
  const opt = m => `<button class="ext-opt${m === now ? ' on' : ''}" aria-pressed="${m === now}" data-click="setExtend(${m}, 0)">
      <b>${m ? `+${m} min` : 'On time'}</b><small>ends ${esc(fmtTime(normal + m * 60000))}</small></button>`;
  openModal(`<h3>Extra time</h3>
    <p><b>${esc(j.title)}</b> on ${esc(j.ch)} normally ends at ${esc(fmtTime(normal))}. Extra time keeps it recording after that, for a show that runs late.</p>
    <div class="ext-grid">${EXTEND_CHOICES.map(opt).join('')}</div>
    <div class="sr-form"><label for="ext-mins">Other</label>
      <span class="lim-in"><input type="number" id="ext-mins" min="1" max="240" step="1" placeholder="1 – 240" data-keydown="enter:setExtendCustom()"> min
      <button data-click="setExtendCustom()">Set</button></span></div>
    <div class="ext-msg" id="ext-msg" role="alert" hidden></div>
    <div class="modal-actions"><button data-click="extendDone()">Close</button></div>`);
  const cur = document.querySelector('#modal .ext-opt.on');
  if (cur) cur.focus();
}
function setExtendCustom() {
  const v = Number(document.getElementById('ext-mins').value);
  if (!Number.isInteger(v) || v < 1 || v > 240) { toast('Give a whole number of minutes, 1 to 240', 3500); return; }
  setExtend(v, 0);
}
async function setExtend(mins, force) {
  const id = state.extId;
  let r, d;
  try {
    r = await fetch(`${PROXY}/recordings/extend?id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mins, force: !!force }) });
    d = await r.json().catch(() => ({}));
  } catch { toast('Can’t reach the proxy', 4000); return; }
  if (r.ok) {
    // (other recordings never move: one of the same channel overlaps it on a shared connection)
    toast(`${d.job.title} now ends ${fmtTime(d.job.end)}`, 5000);
    const i = (state.recs || []).findIndex(x => x.id === id);
    if (i >= 0) state.recs[i] = Object.assign({}, state.recs[i], d.job);   // the new end at once; refreshRecs brings the rest
    extendDone();
    refreshRecs();
    return;
  }
  const box = document.getElementById('ext-msg');
  if (!box) { toast(d.error || `Can’t add extra time (HTTP ${r.status})`, 5000); return; }
  const list = (d.conflicts || []).map(conflictLine).join('');
  const canForce = r.status === 409 && /more streams/.test(d.error || '');
  box.innerHTML = `<p>${esc(d.error || `Can’t add extra time (HTTP ${r.status})`)}</p>${list ? `<ul>${list}</ul>` : ''}` +
    (canForce ? `<p>Go ahead anyway and whichever recording is due when no stream is free is skipped.</p>
      <button class="danger-btn" data-click="setExtend(${mins}, 1)">Add it anyway</button>` : '');
  box.hidden = false;
}
function extendDone() {
  if (state.extFrom === 'list') openRecordings(); else closeModal();
  if (gpOn()) renderGpDetail();
}
// ═════════ RECORDING CONFLICTS ═════════
// Scheduling (or extra time) that, with the other recordings, would need more streams than the account has: the proxy
// refuses it (409) naming what's in the way (someone else's only by its time) and, when one fits, a shorter time (start
// once the clash is over, or stop before it). Here you choose: that shorter time, without extra time, a later airing
// from the guide, cancelling one of yours that's in the way, recording anyway (normal or high priority), or nothing.
// The list shows clashes still standing and warns when people watching would leave one due soon without a stream.
function askRecConflict(body, okMsg, d) {
  const ch = state.channels.find(c => c.url === body.url) || null;
  const later = ch && body.s ? laterAirings(ch, body.title, body.s) : [];
  const mine = (d.conflicts || []).filter(c => c.id && recById(c.id) && (state.recs || []).some(j => j.id === c.id));
  state.recPending = { body, okMsg, adjust: d.adjust || null, later, mine };
  const a = d.adjust;
  const adjustBtn = a ? (a.start > (body.s * 1000 || 0)
    ? `Record from ${fmtTime(a.start)} (misses ${Math.max(1, Math.round((a.start - body.s * 1000) / 60000))} min)`
    : `Record until ${fmtTime(a.end)} (misses ${Math.max(1, Math.round((body.e * 1000 + (body.extend || 0) * 60000 - a.end) / 60000))} min)`) : '';
  openModal(`<h3>Not enough streams</h3>
    <p><b>${esc(body.title)}</b>${body.extend ? ` with ${body.extend} minutes of extra time` : ''} overlaps:</p>
    <ul class="ext-list">${d.conflicts.map(conflictLine).join('')}</ul>
    <p>Each recording of another channel uses one of the account’s streams, and there aren’t enough at that time.</p>
    <div class="rc-ways">
      ${a ? `<button class="primary" data-click="recPendingGo('trim')">${esc(adjustBtn)}</button>` : ''}
      ${body.extend ? `<button${a ? '' : ' class="primary"'} data-click="recPendingGo('noext')">Record without extra time</button>` : ''}
      ${later.map((x, i) => `<button data-click="recPendingLater(${i})">Record ${esc(fmtDay(x.p[0] * 1000))} on ${esc(x.ch.name)} instead</button>`).join('')}
      ${mine.map((c, i) => `<button data-click="recPendingCancel(${i})">Cancel ${esc(c.title)}, record this</button>`).join('')}
      <button data-click="recPendingGo('force')">Record anyway</button>
      <button data-click="recPendingGo('high')" title="If streams run short, recordings that would leave this one without a stream don’t start. Nothing running is stopped.">Record anyway, high priority</button>
    </div>
    <div class="modal-actions"><button data-click="closeModal()">Cancel</button></div>`);
  const first = document.querySelector('#modal .rc-ways button');
  if (first) first.focus();
}
// The same show later: on this channel first, else on another channel (from the guide this screen has)
function laterAirings(ch, title, s) {
  const want = normalize(titleAndTags(title).title);
  const same = p => p[0] > s && normalize(titleAndTags(p[2]).title) === want;
  const here = (epgList(ch) || []).filter(same).slice(0, 3).map(p => ({ ch, p }));
  if (here.length) return here;
  return findShows(want).filter(x => same(x.p)).slice(0, 3).map(x => ({ ch: x.ch, p: x.p }));
}
function recPendingGo(how) {
  const p = state.recPending;
  closeModal();
  if (!p) return;
  state.recPending = null;
  const body = Object.assign({}, p.body);
  if (how === 'trim' && p.adjust) body.trim = p.adjust;
  else if (how === 'noext') delete body.extend;
  else if (how === 'force') body.force = true;
  else if (how === 'high') { body.force = true; body.priority = 'high'; }
  addRec(body, p.okMsg);
}
function recPendingLater(i) {
  const p = state.recPending, x = p && p.later[i];
  closeModal();
  state.recPending = null;
  if (!x) return;
  const body = recBody(x.ch, x.p);
  if (p.body.extend) body.extend = p.body.extend;
  addRec(body, j => `Will record ${x.p[2]} · ${fmtDay(x.p[0] * 1000)} on ${x.ch.name}`);
}
async function recPendingCancel(i) {
  const p = state.recPending, c = p && p.mine[i];
  closeModal();
  state.recPending = null;
  if (!c) return;
  if (!(await recPost('stop', c.id))) { toast(`Couldn’t cancel ${c.title}`, 4000); return; }
  toast(`Recording cancelled: ${c.title}`, 3000);
  addRec(p.body, p.okMsg);
}
// Under a recording in the list: what it clashes with, or that people watching would leave it without a stream
function recClashHtml(j) {
  const out = [];
  const w = (state.recWarnings || []).find(x => x.id === j.id);
  if (w) out.push(`<span class="rr-err">${w.viewers === 1 ? 'Someone is' : `${w.viewers} people are`} watching, so no stream may be free at ${esc(fmtTime(j.start))}: it’s skipped unless one is (nobody is cut off)</span>`);
  const c = (state.recConflicts || []).find(x => x.jobs.some(y => y.id === j.id));
  if (c) {
    const others = c.jobs.filter(y => y.id !== j.id).map(y => y.other ? 'another profile’s recording' : y.title);
    out.push(`<span class="rr-err">Clashes with ${esc(others.join(', '))} ${esc(fmtTime(c.start))}–${esc(fmtTime(c.end))}: needs ${c.need} streams, the account has ${c.max}${j.priority === 'high' ? '' : '. Mark one Priority, change a time, or cancel one'}</span>`);
  }
  return out.join('');
}
// Once per recording per screen: a toast when people watching may leave one of yours due soon without a stream
// Shown once per recording, after any notice already on screen (such as "Will record …") has gone, and only if the
// recording is still scheduled and still warned about by then
function noticeRecWarnings() {
  const seen = state.recWarnSeen || (state.recWarnSeen = new Set());
  const w = (state.recWarnings || []).find(x => !seen.has(x.id) && recById(x.id));
  if (!w) return;
  if (document.getElementById('toast').classList.contains('show')) {
    clearTimeout(noticeRecWarnings._t);
    noticeRecWarnings._t = setTimeout(noticeRecWarnings, 1000);
    return;
  }
  seen.add(w.id);
  const j = recById(w.id);
  toast(`${j.title} is due at ${fmtTime(j.start)}, and all streams are in use: it’s skipped unless one is free by then`, 8000);
}
async function togglePriority(btn) {
  const on = btn.getAttribute('aria-pressed') !== 'true';
  try {
    const r = await fetch(`${PROXY}/recordings/priority?id=${encodeURIComponent(btn.dataset.id)}&on=${on ? 1 : 0}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error || `Can’t change it (HTTP ${r.status})`, 4000); return; }
    toast(on ? `${d.job.title}: high priority` : `${d.job.title}: normal priority`, 3000);
  } catch { toast('Can’t reach the proxy', 4000); return; }
  refreshRecs();
}

// ═════════ RECORDING FOLDERS ═════════
// Finished recordings grouped by show: a series rule's recordings together, others by title (the files stay where
// they are; this is only how the list shows them). Order by date, title or size; search; folders or one list.
// The view and which folders are open are kept per profile (synced key crumbelton_rec_view); the search is not.
// Select picks finished or missed ones to delete at once (POST /recordings/delete-many: Keep ones stay, shared
// ones only leave your list, as when deleting one).
const REC_VIEW_KEY = 'crumbelton_rec_view';
function recView() {
  const v = lsGet(REC_VIEW_KEY, {}) || {};
  return { mode: v.mode === 'list' ? 'list' : 'folders', sort: ['date', 'title', 'size'].includes(v.sort) ? v.sort : 'date',
    open: Array.isArray(v.open) ? v.open.filter(x => typeof x === 'string').slice(-60) : [] };
}
function setRecView(what, val) {
  const v = recView();
  if (what === 'mode' && (val === 'folders' || val === 'list')) v.mode = val;
  else if (what === 'sort' && ['date', 'title', 'size'].includes(val)) v.sort = val;
  else return;
  lsSet(REC_VIEW_KEY, v);
  for (const m of ['folders', 'list']) { const b = document.getElementById('rec-v-' + m); if (b) b.setAttribute('aria-pressed', String(v.mode === m)); }
  renderRecList();
}
function toggleRecFolder(key) {
  const v = recView();
  v.open = v.open.includes(key) ? v.open.filter(x => x !== key) : [...v.open, key].slice(-60);
  lsSet(REC_VIEW_KEY, v);
  renderRecList();
}
const recDeletable = j => j.status === 'done' || j.status === 'missed' || j.status === 'failed';
const recWhen = j => j.showStart || j.start;
function recFolderKey(j) {
  return j.series ? 's:' + j.series : 't:' + titleAndTags(j.title).title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function recMatches(j, q) {
  if (!q) return true;
  const hay = `${j.title} ${j.ch} ${j.desc || ''}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}
function recSorted(list, sort) {
  const byDate = (a, b) => recWhen(b) - recWhen(a);
  if (sort === 'title') return list.slice().sort((a, b) => titleAndTags(a.title).title.localeCompare(titleAndTags(b.title).title) || byDate(a, b));
  if (sort === 'size') return list.slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0) || byDate(a, b));
  return list.slice().sort(byDate);
}
function recFoldersHtml(list, view, row, searching) {
  if (!list.length) return '';
  const groups = new Map();
  for (const j of list) {
    const k = recFolderKey(j);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(j);
  }
  const rules = state.seriesAll || state.series || [];
  const folders = [...groups].map(([key, items]) => {
    const rule = key.startsWith('s:') ? rules.find(r => r.id === key.slice(2)) : null;
    return { key, items: recSorted(items, view.sort === 'size' ? 'size' : 'date'), title: rule ? rule.title : titleAndTags(items[0].title).title,
      bytes: items.reduce((n, j) => n + (j.bytes || 0), 0), newest: Math.max(...items.map(recWhen)) };
  });
  if (view.sort === 'title') folders.sort((a, b) => a.title.localeCompare(b.title));
  else if (view.sort === 'size') folders.sort((a, b) => b.bytes - a.bytes);
  else folders.sort((a, b) => b.newest - a.newest);
  const html = folders.map(f => {
    if (f.items.length === 1) return row(f.items[0]);
    const open = searching || view.open.includes(f.key);
    const pickable = f.items.filter(j => !j.kept);
    const all = pickable.length && pickable.every(j => state.recSel.has(j.id));
    const sel = state.recSelecting ? `<input type="checkbox" class="rf-sel" data-key="${esc(f.key)}" aria-label="Select every ${esc(f.title)}"${all ? ' checked' : ''}${pickable.length ? '' : ' disabled'} data-change="recSelFolder(this)">` : '';
    return `<div class="rec-folder${open ? ' open' : ''}"><div class="rf-top">${sel}
      <button class="rf-head" aria-expanded="${open}" data-key="${esc(f.key)}" data-click="toggleRecFolder(this.dataset.key)">${ic('right', 'rf-caret')}
        <span class="rf-main"><b>${esc(f.title)}</b><span>${f.items.length} recordings · ${esc(fmtSize(f.bytes))} · newest ${esc(fmtDay(f.newest))}</span></span></button></div>
      ${open ? `<div class="rf-items">${f.items.map(row).join('')}</div>` : ''}</div>`;
  }).join('');
  return `<div class="rec-sec">Recorded</div>${html}`;
}
function recFindInput(v) { state.recFind = String(v || '').trim().slice(0, 100); renderRecList(); }

// ── Select and delete several ──
function recSelectToggle() {
  state.recSelecting = !state.recSelecting;
  state.recSel = new Set();
  state.recBulkArmed = false;
  const b = document.getElementById('rec-select');
  if (b) { b.setAttribute('aria-pressed', String(state.recSelecting)); b.textContent = state.recSelecting ? 'Done' : 'Select'; }
  renderRecList();
}
function recSelOne(el) {
  if (el.checked) state.recSel.add(el.dataset.id); else state.recSel.delete(el.dataset.id);
  state.recBulkArmed = false;
  renderRecList();
}
function recSelFolder(el) {
  const L = state.recsAll || state.recs;
  for (const j of L) {
    if (recFolderKey(j) !== el.dataset.key || !recDeletable(j) || j.kept) continue;
    if (el.checked) state.recSel.add(j.id); else state.recSel.delete(j.id);
  }
  state.recBulkArmed = false;
  renderRecList();
}
function recBulkBar() {
  const bar = document.getElementById('rec-bulk');
  if (!bar) return;
  const L = state.recsAll || state.recs;
  const picked = L.filter(j => state.recSel.has(j.id) && recDeletable(j) && !j.kept);
  for (const id of [...state.recSel]) if (!picked.some(j => j.id === id)) state.recSel.delete(id);   // gone meanwhile
  bar.hidden = !state.recSelecting;
  if (bar.hidden) { bar.innerHTML = ''; return; }
  const n = picked.length, size = picked.reduce((t, j) => t + (j.bytes || 0), 0);
  const shared = picked.filter(j => state.recMe && (j.owners || []).length > 1 && (j.owners || []).includes(state.recMe) && !state.recEveryone).length;
  const what = `${n} recording${n === 1 ? '' : 's'}${size ? ` (${fmtSize(size)})` : ''}`;
  bar.innerHTML = !n ? '<span>Tick recordings to delete, or a show’s box for all of its episodes. Ones marked Keep stay.</span>'
    : state.recBulkArmed ? `<span class="rb-ask">Delete ${what}? This can’t be undone.${shared ? ` ${shared} shared with someone else only ${shared === 1 ? 'leaves' : 'leave'} your list.` : ''}</span>
      <button class="danger-btn" data-click="recBulkDelete()">Delete</button><button data-click="recBulkCancel()">Cancel</button>`
    : `<span>${what} selected</span><button class="danger-btn" data-click="recBulkAsk()">Delete…</button>`;
}
function recBulkAsk() { state.recBulkArmed = true; recBulkBar(); const b = document.querySelector('#rec-bulk .danger-btn'); if (b) b.focus(); }
function recBulkCancel() { state.recBulkArmed = false; recBulkBar(); }
async function recBulkDelete() {
  const ids = [...state.recSel];
  if (!ids.length) return;
  let d;
  try {
    const r = await fetch(`${PROXY}/recordings/delete-many`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
    d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.error ? `Can’t delete: ${d.error}` : `Can’t delete (HTTP ${r.status})`, 5000); return; }
  } catch { toast('Can’t reach the proxy to delete', 4000); return; }
  if (state.rec && ids.includes(state.rec.id)) stopStream();
  const parts = [`Deleted ${d.deleted}`];
  if (d.mineOnly) parts.push(`${d.mineOnly} shared taken off your list`);
  if (d.kept) parts.push(`${d.kept} marked Keep left`);
  toast(parts.join(' · '), 5000);
  state.recSel = new Set();
  state.recBulkArmed = false;
  await refreshRecs();
}
