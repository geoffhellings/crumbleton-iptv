// Plays real video through both player libraries, relayed by the proxy: a 160x90 H.264 + AAC test pattern
// as HLS (hls.js, tests/fixtures/hls, 4 s) and as a live MPEG-TS stream (mpegts.js, tests/fixtures/ts, 16 s).
// Guards library upgrades: the stream loads through /stream, frames decode, the info panel gets its numbers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { playlist: 'browser-hls.m3u', first: 'Test pattern HLS' }));
});
const playsVideo = () => page.waitForFunction(() => {
  const v = document.querySelector('video');
  return v && v.currentTime > 1 && v.videoWidth === 160 && v.videoHeight === 90;
}, null, { timeout: 30000 });
const framesDecoded = () => page.evaluate(() => document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames);
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

test('HLS channel plays real video with hls.js', async () => {
  await page.click('.channel-item:has-text("Test pattern HLS")');
  await playsVideo();   // frames are decoded and time moves on
  const info = await page.evaluate(() => ({ engine: state.stats && state.stats.engine, version: Hls.version, hls: !!state.hls }));
  assert.ok(info.hls, 'played with hls.js, not mpegts.js');
  assert.equal(info.engine, 'hls.js ' + info.version);
  const frames = await framesDecoded();
  assert.ok(frames > 10, `decoded ${frames} frames`);
  // the stream info panel's numbers come from hls.js events
  const st = await page.evaluate(() => ({ bytes: state.stats.bytes, fragDur: state.stats.fragDur, net: state.stats.netBps }));
  assert.ok(st.bytes >= 13000, `counted ${st.bytes} bytes`);
  assert.equal(st.fragDur, 2);
  assert.ok(st.net > 0);
  console.log(`  hls.js ${info.version}: ${frames} frames decoded`);
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.equal(await page.evaluate(() => state.hls), null);
});

test('MPEG-TS channel plays real video with mpegts.js (default buffer)', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  const info = await page.evaluate(() => ({ engine: state.stats && state.stats.engine, version: mpegts.version, ts: !!state.mpegts, hls: !!state.hls,
    vcodec: state.stats.mi && state.stats.mi.videoCodec, acodec: state.stats.mi && state.stats.mi.audioCodec, status: document.getElementById('playing-meta').textContent }));
  assert.ok(info.ts && !info.hls, 'played with mpegts.js, not the hls.js fallback');
  assert.equal(info.engine, 'mpegts.js ' + info.version);
  assert.match(info.vcodec || '', /^avc1/);   // stream info gets the codecs from mpegts.js
  assert.match(info.acodec || '', /^mp4a/);
  const frames = await framesDecoded();
  assert.ok(frames > 10, `decoded ${frames} frames`);
  console.log(`  mpegts.js ${info.version}: ${frames} frames decoded`);
  // Over the picture: channel name and the LIVE pill; under it: quality badges and the show's description
  assert.equal(await page.textContent('.player-top #playing-name'), 'Test pattern TS');
  await page.waitForFunction(() => document.getElementById('player-main').classList.contains('is-live'));
  assert.equal(await page.isVisible('.live-pill'), true);
  await page.waitForFunction(() => document.querySelector('#q-badges .q-b'));
  assert.equal(await page.textContent('#status-text-sm'), 'Streaming');
  assert.equal(await page.evaluate(() => {
    const ch = state.current, t = Date.now();
    ch.sid = ch.sid || 'test-desc';
    guideCache.set(ch.sid, { at: t, list: [{ title: 'Pattern Hour', desc: 'Colour bars and a tone.', start: t - 60000, end: t + 3600000 }] });
    return showDesc(ch, t - 60000 + 5000);   // matched by start time, within a minute
  }), 'Colour bars and a tone.');
  // Descriptions from the full guide are kept per guide: another login's guide with the same tvg-id isn't used
  assert.deepEqual(await page.evaluate(() => {
    const ch = Object.assign({}, state.current, { sid: 'no-short-guide', tvgId: 'shared.id' });
    const s = Math.round(Date.now() / 1000);
    descCache.set('http://other-provider.test/xmltv.php\nshared.id', { at: Date.now(), map: new Map([[s, 'From the other provider']]) });
    const before = showDesc(ch, s * 1000);
    descCache.set(descKey(ch), { at: Date.now(), map: new Map([[s, 'From this guide']]) });
    return [before, showDesc(ch, s * 1000)];
  }), ['', 'From this guide']);
  // Stream details: a short summary by default, the full table behind Details (remembered)
  await page.waitForFunction(() => /fps/.test(document.getElementById('tech-sum').textContent));
  assert.match(await page.textContent('#tech-sum .ts-main'), /H\.264/);
  assert.equal(await page.isVisible('#tech-grid'), false);
  await page.click('#tech-toggle');
  assert.equal(await page.isVisible('#tech-grid'), true);
  assert.equal(await page.isVisible('#tech-sum'), false);
  assert.ok(await page.locator('#tech-grid .tr').count() >= 8, 'full table shown');
  assert.equal(await page.evaluate(() => localStorage.getItem('crumbelton_tech_details')), 'true');
  await page.click('#tech-toggle');
  assert.equal(await page.isVisible('#tech-grid'), false);
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.equal(await page.evaluate(() => state.mpegts), null);
});

test('pause, back 10 s, forward to live, keys', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  // Within what the browser keeps (the server's copy: the next test). The page forgets its copy for this test; ending
  // it instead would also cut this screen's live stream (the copy carries it) and start a reconnect mid-test.
  await page.evaluate(() => { window.__keptTs = state.tsid; state.tsid = null; state.tsSecs = 0; });
  const ui = () => page.evaluate(() => {
    const v = document.querySelector('video'), pm = document.getElementById('player-main');
    return { paused: v.paused, t: v.currentTime, off: pm.classList.contains('off-live'), pill: document.getElementById('live-pill').textContent,
      btn: document.getElementById('ctrl-pause').title, status: document.getElementById('status-text-sm').textContent,
      goLive: getComputedStyle(document.getElementById('ctrl-live')).display !== 'none' };
  });
  let u = await ui();
  assert.deepEqual([u.paused, u.off, u.pill, u.btn, u.goLive], [false, false, 'LIVE', 'Pause (Space)', false]);
  // Pause: the picture holds, the pill shows how far behind, Go live appears
  await page.click('#ctrl-pause');
  u = await ui();
  assert.deepEqual([u.paused, u.off, u.btn, u.status, u.goLive], [true, true, 'Play (Space)', 'Paused', true]);
  assert.match(u.pill, /^−\d+:\d\d$/);
  await page.waitForTimeout(1200);
  assert.equal((await ui()).t, u.t, 'time stands still while paused');
  // K plays on from where it paused (still behind live)
  await page.locator('#player-main').focus();
  await page.keyboard.press('k');
  await page.waitForFunction(t => document.querySelector('video').currentTime > t + 0.3, u.t);
  u = await ui();
  assert.deepEqual([u.paused, u.off, u.status], [false, true, 'Streaming']);
  // Back 10 s (as far as this screen kept)
  await page.click('#ctrl-back');
  const back = await ui();
  assert.ok(back.t < u.t, `went back: ${back.t} < ${u.t}`);
  // Forward with less than 10 s to catch up: straight back to live
  await page.keyboard.press('l');
  u = await ui();
  assert.deepEqual([u.off, u.pill, u.goLive], [false, 'LIVE', false]);
  assert.ok(u.t > back.t);
  // J goes back, End returns to live
  await page.keyboard.press('j');
  assert.equal((await ui()).off, true);
  await page.keyboard.press('End');
  assert.equal((await ui()).off, false);
  await page.evaluate(() => { state.tsid = window.__keptTs; });   // so Stop ends the server's copy, as usual
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.equal((await ui()).off, false);
});

test('pausing while it reconnects: the picture holds, no reconnect until you play', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  const token = await page.evaluate(() => state.playToken);
  // The server ends this screen's stream (its rewind copy carries it): the player counts down to reconnect
  await page.evaluate(() => endTs(true));
  await page.waitForFunction(() => /^Reconnecting in 2s/.test(document.getElementById('status-text-sm').textContent), null, { timeout: 15000 });
  // pause at once, as Space/K does (a click waits for the controls to show, which can outlast the countdown)
  const t = await page.evaluate(() => { togglePause(); return document.querySelector('video').currentTime; });
  assert.equal(await page.evaluate(() => state.userPaused), true);
  await page.waitForTimeout(3000);   // past the 2 s countdown
  const u = await page.evaluate(() => ({ paused: document.querySelector('video').paused, t: document.querySelector('video').currentTime,
    same: state.playToken, status: document.getElementById('status-text-sm').textContent }));
  assert.equal(u.paused, true, 'still paused');
  assert.equal(u.t, t, 'the same picture: no new connection started over');
  assert.equal(u.same, token, 'no reconnect while paused');
  assert.match(u.status, /provider ended the stream/);
  await page.click('button[data-tip="Stop (Esc)"]');
});

test('CRUMBELTON restarting: the player says so, waits for it, and reconnects with all its retries', async () => {
  // a dropped connection with no answer is code -1 in the player libraries, not the provider's answer
  assert.deepEqual(await page.evaluate(() => [failWhy(-1, 'x'), failWhy(0, 'x'), failWhy(404, 'x'), failWhy(undefined, 'x')]),
    ['Lost the connection to CRUMBELTON', 'x', 'Provider returned HTTP 404', 'x']);
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  // the server goes away (as during an update): every request fails
  await page.evaluate(() => {
    window.__down = true;
    const real = window.__realFetch = window.fetch;
    window.fetch = (u, o) => window.__down && /\/(streams\/stopped|health)/.test(String(u)) ? Promise.reject(new TypeError('Failed to fetch')) : real.call(window, u, o);
  });
  // the connection drops (the player is torn down, as on a real error) with two retries already used
  const token = await page.evaluate(async () => {
    const t = state.playToken; teardownPlayers();
    // a restarted server has no rewind copy left: the reconnect starts the channel fresh (the 16 s test clip can't be joined halfway)
    await window.__realFetch(`${PROXY}/timeshift/end?ts=${state.tsid}`, { method: 'POST' });
    state.retry = 2; scheduleRetry(state.current, LOST); return t;
  });
  await page.waitForFunction(() => /waiting for it to come back/.test(document.getElementById('playing-meta').textContent), null, { timeout: 5000 });
  await page.waitForTimeout(7000);   // two checks of /health
  const w = await page.evaluate(() => ({ token: state.playToken, meta: document.getElementById('playing-meta').textContent,
    status: document.getElementById('status-text-sm').textContent }));
  assert.equal(w.token, token, 'no retries used up while the server is away');
  assert.match(w.meta, /^Lost the connection to CRUMBELTON · waiting/);
  assert.match(w.status, /Waiting for the server/);
  // back: it starts again, with all three retries, and plays
  await page.evaluate(() => { window.__down = false; });
  await page.waitForFunction(t => state.playToken !== t, token, { timeout: 10000 });
  await playsVideo();
  await page.evaluate(() => { window.fetch = window.__realFetch; });
  assert.notEqual(await page.evaluate(() => document.getElementById('playing-meta').textContent), w.meta);
  await page.click('button[data-tip="Stop (Esc)"]');
});

test('longer rewind: the server keeps the channel; going back plays its copy; Go live returns to the live stream', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  const tsid = await page.evaluate(() => state.tsid);
  assert.match(tsid || '', /^p[0-9a-f]{24}$/, 'an MPEG-TS channel starts a sitting');
  // the server keeps the 16 s test pattern in pieces; the page learns how much (every 5 s)
  await page.waitForFunction(() => state.tsSecs >= 10, null, { timeout: 15000 });
  // the bar shows from 30 s kept: pretend, to see it drawn
  await page.evaluate(() => { state.tsSecs = 40; updateTsSeek(); });
  assert.equal(await page.isVisible('#ts-seek'), true);
  assert.match(await page.textContent('#ts-len'), /^(Rewind 0:40|\d+:\d\d behind · \d+:\d\d kept)$/, 'how far back you can go, or how far behind you are');
  await page.evaluate(() => { state.tsSecs = 12; updateTsSeek(); });
  assert.equal(await page.isVisible('#ts-seek'), false);
  // further back than the browser keeps: the server's copy, through hls.js
  await page.evaluate(() => serverRewind(8));
  await page.waitForFunction(() => state.tsServer && state.hls && !state.mpegts && document.getElementById('status-text-sm').textContent === 'Rewound', null, { timeout: 20000 });
  await page.waitForFunction(t => document.querySelector('video').currentTime > t, await page.evaluate(() => document.querySelector('video').currentTime), { timeout: 10000 });
  const r = await page.evaluate(() => ({ off: state.offLive, pill: document.getElementById('live-pill').textContent, behind: behindLive(), w: document.querySelector('video').videoWidth }));
  assert.equal(r.off, true);
  assert.equal(r.w, 160, 'the kept pieces decode');
  assert.match(r.pill, /^−0:\d\d$/);
  assert.ok(r.behind > 0, 'behind live: ' + r.behind);
  // Go live: the live stream again, same sitting
  await page.click('#live-pill');
  await page.waitForFunction(() => !state.tsServer && state.mpegts && !state.offLive);
  assert.equal(await page.evaluate(() => state.tsid), tsid, 'the same sitting');
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.equal(await page.evaluate(() => state.tsid), null, 'stopping ends it');
  // (told 1.5 s later, once the player has let go of the stream)
  await page.waitForFunction(async t => (await (await fetch('/timeshift/info?ts=' + t)).json()).gone, tsid, { timeout: 5000 }).catch(() => {});
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) { gone = await page.evaluate(async t => (await (await fetch('/timeshift/info?ts=' + t)).json()).gone === true, tsid); if (!gone) await page.waitForTimeout(100); }
  assert.equal(gone, true, 'the server dropped its copy');
});

test('start over: shown only when the server’s copy reaches the show’s start; plays the copy from there; Go live returns', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  const tsid = await page.evaluate(() => state.tsid);
  await page.waitForFunction(() => state.tsSecs >= 10, null, { timeout: 15000 });
  const kept = await page.evaluate(() => state.tsSecs);   // the real copy: the 16 s test pattern
  // the show on now, from the short guide the info panel fetched (the test channel has no full guide)
  const look = (startAgo, kept) => page.evaluate(([a, k]) => {
    const ch = state.current, t = Date.now();
    ch.sid = ch.sid || 'test-startover';
    guideCache.set(ch.sid, { at: t, list: [{ title: 'Pattern Hour', desc: '', start: t - a * 1000, end: t + 3600000 }] });
    state.tsSecs = k; updateTsSeek();
    const b = document.getElementById('ctrl-startover');
    return { shown: !b.hidden && b.offsetParent !== null, title: b.title };
  }, [startAgo, kept]);
  assert.equal((await look(300, 12)).shown, false, 'the copy is shorter than the show so far');
  assert.equal((await look(900, 600)).shown, false, 'the show began before the copy did');
  assert.equal((await look(30, 600)).shown, false, 'under a minute in: nothing to start over');
  const on = await look(300, 600);
  assert.equal(on.shown, true);
  assert.equal(on.title, 'Start over: Pattern Hour, from its start (Home)');
  // Home (the key) or the button: plays the server's copy from the start (with 10 s lead), through the usual rewind.
  // (The 600 s copy above is pretend: the rewind itself gets the real copy, from as far back as it goes.)
  await page.evaluate(k => { const real = seekBehind; window.__back = null;
    seekBehind = B => { window.__back = B; seekBehind = real; state.tsSecs = k; real(Math.min(B, k - 2)); }; }, kept);
  await page.keyboard.press('Home');
  const back = await page.evaluate(() => window.__back);
  assert.ok(Math.abs(back - 310) < 3, 'from the show’s start, 10 s early: ' + back);
  await page.waitForFunction(() => state.tsServer && state.hls && state.offLive && document.getElementById('status-text-sm').textContent === 'Rewound', null, { timeout: 20000 });
  assert.match(await page.textContent('#toast'), /^From the start: Pattern Hour/);
  // Go live: unchanged, the same sitting
  await page.click('#ctrl-live');
  await page.waitForFunction(() => !state.tsServer && state.mpegts && !state.offLive);
  assert.equal(await page.evaluate(() => state.tsid), tsid);
  // no guide for what's on: no button, and Home does nothing
  await page.evaluate(() => { guideCache.set(state.current.sid, { at: Date.now(), list: [] }); state.tsSecs = 600; updateTsSeek(); });
  assert.equal(await page.isVisible('#ctrl-startover'), false);
  await page.click('button[data-tip="Stop (Esc)"]');
});

test('stop then close at once: the server still drops its copy right away (the stream slot is freed)', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await playsVideo();
  const tsid = await page.evaluate(() => state.tsid);
  assert.ok(tsid);
  await page.click('button[data-tip="Stop (Esc)"]');
  // the page closes within the 1.5 s the player waits before telling the server (after the player has let go:
  // a page that really closes is gone, but this one lives on and mpegts.js throws if cut while it shuts down)
  await page.waitForTimeout(400);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
  let gone = false;
  const t0 = Date.now();   // (a page that really closes never sends the 1.5 s message: so look before it would come)
  while (!gone && Date.now() - t0 < 900) { gone = await page.evaluate(async t => (await (await fetch('/timeshift/info?ts=' + t)).json()).gone === true, tsid); if (!gone) await page.waitForTimeout(50); }
  assert.equal(gone, true, 'told at once, not after the 60 s idle limit');
});

test('sound the browser can’t play (Dolby Digital on some channels): the picture still plays, a notice says so, no reconnecting', async () => {
  // this browser plays the test pattern's AAC; pretend it can't, as Chrome can't play AC-3
  await page.evaluate(() => { const real = MediaSource.isTypeSupported.bind(MediaSource); window.__realITS = real; MediaSource.isTypeSupported = t => /^audio\/.*mp4a/i.test(t) ? false : real(t); });
  let streams = 0;
  const count = r => { if (/\/stream\?/.test(r.url())) streams++; };
  page.on('request', count);
  try {
    await page.click('.channel-item:has-text("Test pattern TS")');
    await playsVideo();
    await page.waitForFunction(() => /No sound on .*Test pattern TS.*web browsers can't play.*picture still works/.test(document.getElementById('toast').textContent));
    const t1 = await page.evaluate(() => document.querySelector('video').currentTime);
    await page.waitForTimeout(3000);
    assert.ok(await page.evaluate(t => document.querySelector('video').currentTime > t + 1, t1), 'keeps playing');
    assert.equal(streams, 1, 'one stream request: no retries');
    assert.equal(await page.evaluate(() => state.retry), 0);
  } finally {
    page.off('request', count);
    await page.evaluate(() => { MediaSource.isTypeSupported = window.__realITS; });
    await page.click('button[data-tip="Stop (Esc)"]');
    await page.waitForTimeout(1800);
  }
});

test('no page errors or content-policy violations', () => {
  assert.deepEqual(env.problems, []);
});

const js = (fn, arg) => page.evaluate(fn, arg);
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await page.waitForTimeout(100); }
  return false;
}

test('casting: the playing channel gets a cast link a TV can open without signing in; casting mutes here; Stop ends the link', async () => {
  await page.click('.channel-item:has-text("Test pattern TS")');
  await page.waitForFunction(() => state.current && state.current.name === 'Test pattern TS');
  // the link arrives with the rewind copy (info poll every 5 s)
  await page.waitForFunction(() => /\/c\/play\.m3u8\?t=[\w-]{43}$/.test(document.getElementById('cast-video').getAttribute('src') || ''), null, { timeout: 25000 });
  const src = await js(() => document.getElementById('cast-video').src);
  assert.ok(src.startsWith(env.px.base), 'an absolute link for the TV');
  // the TV: no cookie
  const list = await fetch(src);   // (from the test, like the TV: no cookie)
  assert.equal(list.status, 200);
  assert.match(await list.text(), /\/c\/piece\?t=/);
  // this browser finds no TV: no buttons
  assert.ok(await page.locator('#ctrl-cast').isHidden());
  assert.ok(await page.locator('#ctrl-airplay').isHidden());
  // as if a TV took it: the note shows, the sound here goes off
  await js(() => castStarted('chrome'));
  assert.ok(await page.locator('#cast-note').isVisible());
  assert.ok(await js(() => document.getElementById('video-el').muted));
  await page.click('#cast-note button');
  assert.ok(await page.locator('#cast-note').isHidden());
  assert.equal(await js(() => document.getElementById('video-el').muted), false);
  assert.equal(await js(() => document.getElementById('cast-video').getAttribute('src')), null);
  assert.ok(await until(async () => (await fetch(src)).status === 404), 'the link ends');
  // a fresh link comes for next time; stopping the channel ends it with the copy
  await page.waitForFunction(() => /\/c\/play\.m3u8/.test(document.getElementById('cast-video').getAttribute('src') || ''), null, { timeout: 25000 });
  const next = await js(() => document.getElementById('cast-video').src);
  assert.notEqual(next, src);
  await page.click('button[data-tip="Stop (Esc)"]');
  assert.ok(await until(async () => (await fetch(next)).status === 404, 8000), 'gone with the channel');
});
