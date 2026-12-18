// Recordings in the page: record the real MPEG-TS test pattern from the player bar, stop it (asks first),
// find it in the Recordings list, play it back through hls.js with the seek bar, skip and pause, delete.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, ADMIN_PIN } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

const js = (fn, arg) => page.evaluate(fn, arg);
const toastSays = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent), re.source);
const recs = () => js(async () => (await (await fetch('/recordings')).json()).list);

test('record what’s on, stop it, play it back with seeking, delete it', async () => {
  const playing = () => page.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime > 1 && v.videoWidth === 160; }, null, { timeout: 30000 });
  // With 1 stream allowed, the one being watched leaves none for a recording of a channel that can't be shared (HLS)
  await page.click('.channel-item:has-text("Test pattern HLS")');
  await playing();
  await js(() => { state.maxStreams = 1; });
  await page.click('#ctrl-rec');
  await toastSays(/^Can’t record: Your 1 stream is in use/);

  // An MPEG-TS channel is shared (channelhub.js): recording the one being watched needs no second stream
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playing();
  // ⏺ in the player bar: records on the server, the button turns red, the menu counts it
  assert.equal(await page.getAttribute('#ctrl-rec', 'aria-pressed'), 'false');
  await page.click('#ctrl-rec');
  await toastSays(/^Recording Test pattern TS until/);
  await js(() => { state.maxStreams = 2; });   // like the real account
  await page.waitForSelector('#ctrl-rec.on');
  assert.equal(await page.textContent('#acct-rec-val'), '1');
  // red dot, red "Recording" label; Stop is a plain button next to pause
  const look = await js(() => { const b = document.getElementById('ctrl-rec');
    return { lbl: b.textContent.trim(), color: getComputedStyle(b).color, dot: getComputedStyle(b.querySelector('.rec-ico')).backgroundColor,
      stopNext: document.getElementById('ctrl-pause').nextElementSibling.title }; });
  assert.equal(look.lbl, 'Recording');
  assert.equal(look.color, 'rgb(247, 79, 79)');
  assert.equal(look.dot, 'rgb(247, 79, 79)');
  assert.equal(look.stopNext, 'Stop (Esc)');
  // and it's in the categories, which open the list
  await page.waitForSelector('.category-item.recordings');
  assert.match(await page.textContent('.category-item.recordings'), /Recordings\s*1/);
  // (waitForFunction would take an async check's promise as true: poll instead)
  for (let i = 0; i < 100 && !(await page.evaluate(async () => (await (await fetch('/recordings')).json()).list[0].bytes > 180000)); i++) await page.waitForTimeout(100);

  // In the list under "Recording now"; Stop asks first, Keep recording leaves it running
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  await page.waitForSelector('#rec-list .rec-row.recording');
  assert.match(await page.textContent('#rec-list .rec-sec'), /Recording now/);
  await page.click('#rec-list .rec-row.recording button:has-text("Stop")');
  assert.match(await page.textContent('#modal h3'), /Stop recording\?/);
  await page.click('#modal button:has-text("Keep recording")');
  assert.equal((await recs())[0].status, 'recording');
  // R (and the red button) also ask before stopping
  await page.locator('#player-main').focus();
  await page.keyboard.press('r');
  await page.click('#modal button:has-text("Stop recording")');
  await toastSays(/^Recording stopped/);
  await page.waitForFunction(() => !document.getElementById('ctrl-rec').classList.contains('on'));
  const [done] = await recs();
  assert.equal(done.status, 'done');
  assert.ok(done.dur >= 15, `about 16 s recorded: ${done.dur}`);
  await page.click('button[data-tip="Stop (Esc)"]');

  assert.equal((await page.textContent('#ctrl-rec')).trim(), 'Rec');
  // Play it: hls.js over byte ranges of the file, no provider stream used, seek bar shown
  await page.click('.category-item.recordings');
  await page.waitForSelector('#rec-list .rec-row.done');
  assert.match(await page.textContent('#rec-list .rec-row.done'), /16 s|0 min|1 MB/);
  assert.equal(await page.getAttribute('#rec-list .rec-row.done a.btn-link', 'download'), '');
  await page.click('#rec-list .rec-row.done button:has-text("Play")');
  await page.waitForFunction(() => { const v = document.querySelector('video'); return state.rec && v.currentTime > 1 && v.videoWidth === 160; }, null, { timeout: 30000 });
  const st = await js(() => ({ mode: document.getElementById('player-main').classList.contains('rec-mode'), name: document.getElementById('playing-name').textContent,
    seek: getComputedStyle(document.getElementById('rec-seek')).display, pill: getComputedStyle(document.getElementById('live-pill')).display,
    len: recSpan(document.querySelector('video')), status: document.getElementById('status-text-sm').textContent, sid: state.playSid }));
  assert.ok(st.mode);
  assert.equal(st.name, 'Test pattern TS');
  assert.equal(st.seek, 'flex');
  assert.equal(st.pill, 'none');
  assert.ok(st.len > 15 && st.len < 17, `length ${st.len}`);
  assert.equal(st.status, 'Playing recording');
  assert.equal(st.sid, null, 'no provider stream held');
  assert.match(await page.textContent('#rec-len'), /^0:1[56]$/);

  // Seek bar, then J back 10 s, then pause
  await js(() => { const r = document.getElementById('rec-range'); r.value = '800'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 0.8 * recSpan(document.querySelector('video'))) < 1.5);
  const at = await js(() => document.querySelector('video').currentTime);
  await page.locator('#player-main').focus();
  await page.keyboard.press('j');
  assert.ok((await js(() => document.querySelector('video').currentTime)) < at - 9);
  await page.click('#ctrl-pause');
  assert.equal(await js(() => document.querySelector('video').paused), true);
  assert.equal(await js(() => document.getElementById('ctrl-pause').title), 'Play (Space)');   // styled tip (UI-ROADMAP stage 6)
  // R does nothing while watching a recording
  await page.keyboard.press('r');
  assert.equal((await recs()).length, 1);

  // A channel change leaves the recording
  await page.click('.channel-item:has-text("Test pattern HLS")');
  await page.waitForFunction(() => !state.rec && !document.getElementById('player-main').classList.contains('rec-mode'));
  await page.click('button[data-tip="Stop (Esc)"]');

  // Storage: usage shown to everyone; only an admin gets the limit, with a preview of what it deletes
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  await page.waitForSelector('#rec-list .rec-row.done');
  assert.match(await page.textContent('#rec-store'), /Using 1 MB · no limit · .* free on the server/);
  assert.equal(await page.locator('#rec-store button:has-text("Storage limit")').count(), 0, 'not an admin yet');
  await page.click('#modal button:has-text("Close")');
  assert.equal(await js(async pin => (await fetch('/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + pin })).status, ADMIN_PIN), 200);
  await js(() => refreshRecs());
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  await page.waitForSelector('#rec-store button:has-text("Storage limit")');
  await page.click('#rec-list .rec-row.done .keep-btn');
  await toastSays(/^Kept: never deleted/);
  await page.waitForSelector('#rec-list .rec-row.done .keep-btn.on');
  assert.equal(await page.textContent('#rec-list .rec-row.done .keep-btn'), 'Kept');
  await page.click('#rec-store button:has-text("Storage limit")');
  await page.fill('#lim-gb', '0.0005');
  assert.match(await page.textContent('#lim-preview'), /deletes 0 recordings now .* Even then it’s over: the rest are marked Keep/);
  await page.fill('#lim-gb', '500');
  assert.match(await page.textContent('#lim-preview'), /^Recordings use 1 MB now: nothing is deleted\.$/);
  await page.click('#modal button:has-text("Save")');
  await toastSays(/^Recordings storage limit: 500\.0 GB$/);
  await page.waitForSelector('#rec-store .rs-bar');
  assert.match(await page.textContent('#rec-store'), /Using 1 MB of 500\.0 GB/);
  await page.click('#rec-store button:has-text("Storage limit")');
  await page.fill('#lim-gb', '');
  await page.click('#modal button:has-text("Save")');
  await toastSays(/^No storage limit for recordings$/);
  await page.click('#rec-list .rec-row.done .keep-btn');
  await page.waitForSelector('#rec-list .rec-row.done .keep-btn:not(.on)');
  await page.click('#modal button:has-text("Close")');

  // Delete asks on the same button
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  const del = page.locator('#rec-list .rec-row.done button:has-text("Delete")');
  await del.click();
  assert.equal(await page.textContent('#rec-list .rec-row.done button.armed'), 'Delete?');
  await page.click('#rec-list .rec-row.done button.armed');
  await toastSays(/^Recording deleted/);
  await page.waitForFunction(() => !document.querySelector('#rec-list .rec-row'));
  assert.match(await page.textContent('#rec-sub'), /Nothing recorded yet/);
  await page.click('#modal button:has-text("Close")');
});

test('a skipped recording is announced once', async () => {
  // As if the proxy had skipped one while this screen was open
  await js(() => {
    state.recs = [{ id: 'aaaaaaaaaa', ch: 'KMGH ABC', title: 'Evening News', status: 'missed', error: 'All 2 streams were in use when it was due to start', endedAt: Date.now(), start: Date.now() }];
    localStorage.setItem('crumbelton_rec_seen', '[]');
    noticeBadRecs();
  });
  await toastSays(/^Recording skipped: Evening News on KMGH ABC\. All 2 streams were in use/);
  await js(() => { document.getElementById('toast').textContent = ''; noticeBadRecs(); });
  assert.equal(await page.textContent('#toast'), '');
});

test('a recording deleted to make room is announced once', async () => {
  const at = Date.now();   // as the proxy reports it: the same entry each time
  await js(at => { localStorage.setItem('crumbelton_rec_del_seen', '[]'); noticeAutoDeleted([{ id: 'bbbbbbbbbb', title: 'Old Movie', ch: 'KMGH ABC', at }]); }, at);
  await toastSays(/^Deleted to make room \(storage limit\): Old Movie on KMGH ABC$/);
  await js(at => { document.getElementById('toast').textContent = ''; noticeAutoDeleted([{ id: 'bbbbbbbbbb', title: 'Old Movie', ch: 'KMGH ABC', at }]); }, at);
  assert.equal(await page.textContent('#toast'), '');
});

test('extra time: chosen when scheduling, changed in the list; what is in the way is named, and you choose', async () => {
  // One stream allowed, a guide for the TS channel with a late game, and news on the HLS channel just after it
  const t = Math.floor(Date.now() / 1000);
  await js(async t => {
    state.maxStreams = 1;
    await fetch('/streams/limit?url=' + encodeURIComponent(state.channels[0].url) + '&max=1', { method: 'POST' });
    const ts = state.channels.find(c => c.name === 'Test pattern TS'), hls = state.channels.find(c => c.name === 'Test pattern HLS');
    ts.sid = ts.sid || 'x-ext-test';
    guideCache.set(ts.sid, { at: Date.now(), list: [{ start: (t + 7200) * 1000, end: (t + 10800) * 1000, title: 'Late Game' }] });
    await fetch('/recordings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: hls.url, ch: hls.name, title: 'Night News', s: t + 10800 + 300, e: t + 14400, max: 1 }) });
    openShowCard(ts, [t + 7200, t + 10800, 'Late Game'], t);
  }, t);
  // The card: Record with 30 minutes more → it would need a second stream at 3:04: say so, and choose
  assert.equal(await page.inputValue('#modal .sc-ext'), '0', 'ends on time unless you choose');
  await page.selectOption('#modal .sc-ext', '30');
  await page.click('#modal .sc-rec');
  await page.waitForSelector('#modal h3:has-text("Not enough streams")');
  assert.match(await page.textContent('#modal .ext-list'), /Night News on Test pattern HLS/);
  await page.click('#modal button:has-text("Record without extra time")');
  await toastSays(/^Will record Late Game/);
  let late = (await recs()).find(j => j.title === 'Late Game');
  assert.equal(late.extend, 0);
  assert.equal(late.end, (t + 10800) * 1000 + 120000);

  // The list shows when it ends; Extra time → +15 needs the second stream: refused, with what's in the way
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  const row = '#rec-list .rec-row:has-text("Late Game")';
  await page.waitForSelector(row);
  assert.match(await page.textContent(row), / · ends /);
  await page.click(`${row} button:has-text("Extra time")`);
  assert.equal(await page.getAttribute('#modal .ext-opt.on', 'aria-pressed'), 'true');
  assert.match(await page.textContent('#modal .ext-opt.on'), /On time/);
  await page.click('#modal .ext-opt:has-text("+15 min")');
  await page.waitForSelector('#ext-msg:not([hidden])');
  assert.match(await page.textContent('#ext-msg'), /more streams than the account has[\s\S]*Night News/);
  // 1 minute more still fits (ends 3:03, the news starts 3:04): back to the list with the new end
  await page.fill('#ext-mins', '1');
  await page.press('#ext-mins', 'Enter');
  await toastSays(/^Late Game now ends /);
  await page.waitForSelector(`${row}:has-text("(+1\u00a0min)")`);
  // And 15 after all, going ahead anyway
  await page.click(`${row} button:has-text("Extra time")`);
  await page.click('#modal .ext-opt:has-text("+15 min")');
  await page.click('#ext-msg button:has-text("Add it anyway")');
  await page.waitForSelector(`${row}:has-text("(+15\u00a0min)")`);
  late = (await recs()).find(j => j.title === 'Late Game');
  assert.equal(late.end, (t + 10800) * 1000 + 120000 + 15 * 60000);
  await page.click('#modal button:has-text("Close")');

  // The show card now offers to change it
  await js(t => openShowCard(state.channels.find(c => c.name === 'Test pattern TS'), [t + 7200, t + 10800, 'Late Game'], t), t);
  assert.match(await page.textContent('#modal .sc-actions'), /Extra time \(\+15\)/);
  await page.click('#modal button:has-text("Close")');
  await js(async () => {
    for (const j of (await (await fetch('/recordings')).json()).list) await fetch('/recordings/stop?id=' + j.id, { method: 'POST' });
    state.maxStreams = 2;
    await fetch('/streams/limit?url=' + encodeURIComponent(state.channels[0].url) + '&max=2', { method: 'POST' });
    await refreshRecs();
  });
});

test('folders: episodes of a show together, order, search, one list, kept per profile; select and delete several', async () => {
  // A made-up list from the proxy (finished recordings can't be made quickly): a series of 3, a show recorded twice
  // without a series, one on its own, one marked Keep, one coming up
  const day = 86400e3, now = Date.now();
  const R = (id, title, ago, mb, extra = {}) => Object.assign({ id, title, ch: 'KMGH ABC', desc: '', status: 'done', start: now - ago * day, end: now - ago * day + 3600e3,
    showStart: now - ago * day, bytes: mb * 1e6, dur: 3600, owners: [], ownerNames: [], playable: true, kept: false, series: null, extend: 0 }, extra);
  let list = [
    R('aaaaaaaaa1', 'Evening News', 1, 900, { series: 'ssssssssss', desc: 'Storm coverage' }),
    R('aaaaaaaaa2', 'Evening News', 2, 800, { series: 'ssssssssss' }),
    R('aaaaaaaaa3', 'Evening News', 3, 700, { series: 'ssssssssss', kept: true }),
    R('aaaaaaaaa4', 'Big Match ᴺᵉʷ', 5, 3000),
    R('aaaaaaaaa5', 'Big Match', 9, 2500),
    R('aaaaaaaaa6', 'Zoo Life', 4, 100),
    R('aaaaaaaaa7', 'Late Film', -1, 0, { status: 'scheduled', start: now + day, end: now + day + 7200e3, showStart: now + day, playable: false }),
  ];
  let deleted = null;
  await page.route('**/recordings', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { list, series: [{ id: 'ssssssssss', title: 'Evening News', ch: 'KMGH ABC', keep: 0, recorded: 3, extend: 0 }], me: null, everyone: false, limit: 0, used: 0 } })
    : route.continue());
  await page.route('**/recordings/delete-many', route => {
    deleted = JSON.parse(route.request().postData()).ids;
    list = list.filter(j => !deleted.includes(j.id) || j.kept);
    route.fulfill({ json: { deleted: deleted.length, mineOnly: 0, kept: 0, running: 0, notFound: 0 } });
  });
  await js(() => { localStorage.removeItem('crumbelton_rec_view'); openRecordings(); });
  await page.waitForSelector('#rec-list .rec-folder');
  assert.equal(await page.isVisible('#rec-tools'), true);
  const heads = () => page.$$eval('#rec-list > .rec-folder .rf-main b, #rec-list > .rec-row:not(.scheduled):not(.series) .rr-main b', els => els.map(e => e.textContent.replace(/Series$/, '').trim()));
  // Folders, newest first; a show alone stays a row; Coming up stays on top
  assert.deepEqual(await heads(), ['Evening News', 'Zoo Life', 'Big Match']);
  assert.match(await page.textContent('#rec-list .rec-folder:has-text("Evening News") .rf-main span'), /^3 recordings · 2\.4 GB · newest /);
  assert.match(await page.textContent('#rec-list .rec-folder:has-text("Big Match") .rf-main span'), /^2 recordings · 5\.5 GB/, 'the ᴺᵉʷ tag doesn’t split the show');
  assert.ok(await page.$('#rec-list .rec-sec:has-text("Coming up") + .rec-row:has-text("Late Film")'), 'coming up, outside folders');
  assert.equal(await page.$$eval('#rec-list .rf-items', e => e.length), 0, 'closed');
  // Open one: remembered (per profile, synced)
  await page.click('#rec-list .rf-head:has-text("Evening News")');
  assert.equal(await page.$$eval('#rec-list .rec-folder.open .rf-items .rec-row', e => e.length), 3);
  assert.equal(await page.getAttribute('#rec-list .rec-folder.open .rf-head', 'aria-expanded'), 'true');
  assert.deepEqual(await js(() => JSON.parse(localStorage.getItem('crumbelton_rec_view')).open), ['s:ssssssssss']);
  assert.ok(await js(() => syncKeyList().includes('crumbelton_rec_view') && PERSON_LOCAL.includes('crumbelton_rec_view')));
  // Order: title, size
  await page.selectOption('#rec-sort', 'title');
  assert.deepEqual(await heads(), ['Big Match', 'Evening News', 'Zoo Life']);
  await page.selectOption('#rec-sort', 'size');
  assert.deepEqual(await heads(), ['Big Match', 'Evening News', 'Zoo Life']);
  assert.deepEqual(await page.$$eval('#rec-list .rec-folder.open .rf-items .rr-main b', e => e.map(x => x.textContent.trim())).then(x => x.length), 3);
  // One list, by size
  await page.click('#rec-v-list');
  assert.equal(await page.getAttribute('#rec-v-list', 'aria-pressed'), 'true');
  assert.deepEqual(await page.$$eval('#rec-list .rec-row.done .rr-main b', e => e.map(x => x.textContent.replace('Series', '').trim())),
    ['Big Match ᴺᵉʷ', 'Big Match', 'Evening News', 'Evening News', 'Evening News', 'Zoo Life']);
  await page.selectOption('#rec-sort', 'date');
  await page.click('#rec-v-folders');
  // Search: title, channel or description; matching folders open; nothing → says so
  await page.fill('#rec-find', 'storm');
  assert.deepEqual(await page.$$eval('#rec-list .rec-row .rr-main b', e => e.map(x => x.textContent.replace('Series', '').trim())), ['Evening News']);
  await page.fill('#rec-find', 'nothing like this');
  assert.match(await page.textContent('#rec-list'), /No recordings match “nothing like this”/);
  assert.equal(await js(() => document.activeElement.id), 'rec-find', 'typing isn’t interrupted');
  await page.fill('#rec-find', '');

  // Select: a folder's box picks its episodes but not the one marked Keep; delete asks first
  await page.click('#rec-select');
  assert.match(await page.textContent('#rec-bulk'), /Tick recordings to delete/);
  assert.equal(await page.$$eval('#rec-list .rec-row.scheduled .rr-sel', e => e.length), 0, 'coming up: not here');
  await page.check('#rec-list .rec-folder:has-text("Evening News") .rf-sel');
  assert.equal(await page.isDisabled('#rec-list .rec-row:has(.rr-tag) >> nth=2 >> .rr-sel'), true, 'Keep: can’t be ticked');
  await page.check('#rec-list > .rec-row:has-text("Zoo Life") .rr-sel');
  assert.match(await page.textContent('#rec-bulk'), /^3 recordings \(1\.8 GB\) selected/);
  await page.click('#rec-bulk button:has-text("Delete…")');
  assert.match(await page.textContent('#rec-bulk'), /Delete 3 recordings \(1\.8 GB\)\? This can’t be undone/);
  assert.equal(deleted, null, 'not yet');
  await page.click('#rec-bulk button:has-text("Cancel")');
  await page.click('#rec-bulk button:has-text("Delete…")');
  await page.click('#rec-bulk button.danger-btn:has-text("Delete")');
  await toastSays(/^Deleted 3$/);
  assert.deepEqual(deleted.sort(), ['aaaaaaaaa1', 'aaaaaaaaa2', 'aaaaaaaaa6']);
  await page.waitForFunction(() => !document.querySelector('#rec-list .rr-main b') || ![...document.querySelectorAll('#rec-list .rr-main b')].some(b => /Zoo Life/.test(b.textContent)));
  assert.deepEqual(await heads(), ['Evening News', 'Big Match'], 'the kept one is left (alone now: a row)');
  await page.click('#rec-select');
  assert.equal(await page.isHidden('#rec-bulk'), true);
  await page.click('#modal button:has-text("Close")');
  await page.unroute('**/recordings');
  await page.unroute('**/recordings/delete-many');
  await js(() => { localStorage.removeItem('crumbelton_rec_view'); return refreshRecs(); });
});

test('conflicts: the ways out (shorter time, later airing, cancel one, anyway, priority); the list says what clashes', async () => {
  const t = Math.floor(Date.now() / 1000);
  // One stream; news on the HLS channel until 2:00 (2:02 with padding); a quiz on the TS channel at 2:00, again tomorrow
  await js(async t => {
    state.maxStreams = 1;
    await fetch('/streams/limit?url=' + encodeURIComponent(state.channels[0].url) + '&max=1', { method: 'POST' });
    const ts = state.channels.find(c => c.name === 'Test pattern TS'), hls = state.channels.find(c => c.name === 'Test pattern HLS');
    ts.sid = ts.sid || 'x-ext-test';
    guideCache.set(ts.sid, { at: Date.now(), list: [{ start: (t + 7200) * 1000, end: (t + 10800) * 1000, title: 'Quiz Night' },
      { start: (t + 93600) * 1000, end: (t + 97200) * 1000, title: 'Quiz Night' }] });
    await fetch('/recordings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: hls.url, ch: hls.name, title: 'Evening News', s: t + 3600, e: t + 7200, max: 1 }) });
    await refreshRecs();
  }, t);
  const card = () => js(t => openShowCard(state.channels.find(c => c.name === 'Test pattern TS'), [t + 7200, t + 10800, 'Quiz Night'], t), t);
  await card();
  await page.click('#modal .sc-rec');
  await page.waitForSelector('#modal h3:has-text("Not enough streams")');
  const ways = await page.$$eval('#modal .rc-ways button', b => b.map(x => x.textContent.trim()));
  assert.match(ways[0], /^Record from .+ \(misses 2 min\)$/, 'starts once the news recording is over');
  assert.match(ways[1], /^Record .+ on Test pattern TS instead$/, 'tomorrow’s');
  assert.equal(ways[2], 'Cancel Evening News, record this');
  assert.deepEqual(ways.slice(3), ['Record anyway', 'Record anyway, high priority']);
  assert.equal(await js(() => document.activeElement.textContent.trim().startsWith('Record from')), true);
  // A later airing
  await page.click('#modal .rc-ways button:has-text("instead")');
  await toastSays(/^Will record Quiz Night · /);
  let L = await recs();
  assert.equal(L.find(j => j.title === 'Quiz Night').start, (t + 93600) * 1000 - 60000);
  // Tonight's anyway, at high priority: the list says what clashes
  await card();
  await page.click('#modal .sc-rec');
  await page.click('#modal .rc-ways button:has-text("high priority")');
  await toastSays(/^Will record Quiz Night · /);
  L = await recs();
  assert.equal(L.find(j => j.title === 'Quiz Night' && j.showStart === (t + 7200) * 1000).priority, 'high');
  await page.click('#acct-btn');
  await page.click('#acct-menu button:has-text("Recordings")');
  const news = '#rec-list .rec-row:has-text("Evening News")';
  await page.waitForSelector(`${news} .rr-err`);
  assert.match(await page.textContent(`${news} .rr-err`), /^Clashes with Quiz Night .+: needs 2 streams, the account has 1\. Mark one Priority, change a time, or cancel one$/);
  assert.equal(await page.getAttribute(`#rec-list .rec-row:has(.rr-main b:text-is("Quiz Night")):has(.rr-err) .prio-btn`, 'aria-pressed'), 'true');
  // Priority on the news too
  await page.click(`${news} .prio-btn`);
  await toastSays(/^Evening News: high priority$/);
  await page.waitForSelector(`${news} .prio-btn[aria-pressed="true"]`);
  await page.click('#modal button:has-text("Close")');
  // Cancel one of yours that's in the way: the new one is recorded instead
  await js(async t => { for (const j of state.recs) if (j.title === 'Quiz Night') await fetch('/recordings/stop?id=' + j.id, { method: 'POST' }); await refreshRecs(); }, t);
  await card();
  await page.click('#modal .sc-rec');
  await page.click('#modal .rc-ways button:has-text("Cancel Evening News")');
  await toastSays(/^Will record Quiz Night · /);
  L = await recs();
  assert.deepEqual(L.filter(j => j.status === 'scheduled').map(j => j.title), ['Quiz Night']);
  // Someone watching would leave one due soon without a stream: said once
  await js(() => { const j = state.recs.find(x => x.status === 'scheduled'); state.recWarnings = [{ id: j.id, start: j.start, viewers: 1, max: 1 }];
    document.getElementById('toast').textContent = ''; noticeRecWarnings(); });
  await toastSays(/^Quiz Night is due at .+, and all streams are in use: it’s skipped unless one is free by then$/);
  await js(() => { document.getElementById('toast').textContent = ''; noticeRecWarnings(); });
  assert.equal(await page.textContent('#toast'), '');
  await js(async () => {
    for (const j of (await (await fetch('/recordings')).json()).list) await fetch('/recordings/stop?id=' + j.id, { method: 'POST' });
    state.maxStreams = 2;
    await fetch('/streams/limit?url=' + encodeURIComponent(state.channels[0].url) + '&max=2', { method: 'POST' });
    state.recWarnings = [];
    await refreshRecs();
  });
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});
