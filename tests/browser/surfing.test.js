// Channel surfing (the 2026-12-16 walk-through): Up/Down skip the channel already in the small picture and picking
// it swaps the two; the "No sound" notice goes with its channel; Backspace goes to a channel you stayed on, not one
// flicked past; channels whose sound the browser can't play are marked in the list; AAC Main (WMAQ) isn't "no sound";
// "behind" doesn't saw up and down while the provider sends the stream in bursts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { saveAs: 'Test playlist' }));
  await page.evaluate(() => selectCategory('all'));
});
test.after(async () => {
  if (page) await page.evaluate(() => { closeSecond(true); stopStream(); }).catch(() => {});
  if (ctx) await ctx.close(); if (env) await env.stop();
});
const js = (fn, arg) => page.evaluate(fn, arg);

test('AAC Main counts as the plain AAC mpegts.js hands the browser; Dolby Digital is "no sound" in this browser', async () => {
  assert.equal(await js(() => silentCodec({ audioCodec: 'mp4a.40.1' })), null);
  assert.equal(await js(() => silentCodec({ audioCodec: 'mp4a.40.2' })), null);
  assert.equal(await js(() => silentCodec({ audioCodec: 'ac-3' })), 'ac-3');
});

test('the show line over the picture moves on to the next show (only while it plays normally)', async () => {
  const r = await js(() => {
    const realEpg = epgList, realCur = state.current, realRetry = state.retry;
    const st = document.getElementById('status-text-sm'), meta = document.getElementById('playing-meta');
    const realSt = st.textContent, realMeta = meta.textContent;
    const now = Date.now() / 1000;
    state.current = state.channels[0]; state.retry = 0;
    epgList = () => [[now - 1800, now - 60, 'Old News'], [now - 60, now + 1800, 'Family Feud']];
    st.textContent = 'Streaming'; meta.textContent = 'Old News';
    refreshMetaLine();
    const moved = meta.textContent;
    st.textContent = 'Buffering'; meta.textContent = 'Reconnecting (1/3)...';
    refreshMetaLine();
    const kept = meta.textContent;
    epgList = realEpg; state.current = realCur; state.retry = realRetry; st.textContent = realSt; meta.textContent = realMeta;
    return { moved, kept };
  });
  assert.equal(r.moved, 'Family Feud');
  assert.equal(r.kept, 'Reconnecting (1/3)...', 'a connecting or reconnecting line is left alone');
});

test('Up/Down skip the channel in the small picture; picking it swaps the two', async () => {
  const r = await js(() => {
    const list = state.filtered, [a, b, c] = list;
    state.current = a; state.two = { ch: b, sid: 'pfake', token: 1 };      // stand-in second picture, nothing loads
    const realPlay = playChannel; let played = null;
    playChannel = (idx, opts) => { if (state.two && state.two.ch === state.channels[idx]) return realPlay(idx, opts); played = state.channels[idx]; };
    channelStep(1);
    playChannel = realPlay;
    return { skippedTo: played && played.name, expected: c.name, b: b.name, bIdx: b.idx, aName: a.name };
  });
  assert.equal(r.skippedTo, r.expected, 'Down skipped the corner channel');
  await js(idx => { playChannel(idx); }, r.bIdx);
  assert.equal(await js(() => state.current.name), r.b, 'the corner channel is now the big one');
  assert.equal(await js(() => state.two), null, 'the corner closed for the swap (it reopens with the other channel)');
});

test('the "No sound" notice goes away on a channel change; other notices stay', async () => {
  const [x, y] = await js(() => [state.channels[2].idx, state.channels[0].idx]);   // the test list has three
  await js(() => toast('No sound on KUSA NBC: it sends Dolby Digital sound, which web browsers can\'t play. The picture still works.', 8000));
  await js(idx => playChannel(idx), x);
  assert.equal(await js(() => document.getElementById('toast').classList.contains('show')), false);
  await js(() => toast('Something else', 8000));
  await js(idx => playChannel(idx), y);
  assert.equal(await js(() => document.getElementById('toast').classList.contains('show')), true);
});

test('Backspace goes to the channel you stayed on, not one flicked past', async () => {
  const names = await js(async () => {
    selectCategory('all');
    const [a, b, c] = state.filtered;
    playChannel(a.idx); state.currentSince = Date.now() - 60000;   // watched a while
    playChannel(b.idx);                                              // flicked past
    playChannel(c.idx);
    const prev1 = state.prev.name;
    lastChannel();                                                   // back to a
    const now1 = state.current.name, prev2 = state.prev.name;
    return { a: a.name, c: c.name, prev1, now1, prev2 };
  });
  assert.equal(names.prev1, names.a);
  assert.equal(names.now1, names.a);
  assert.equal(names.prev2, names.c, 'Backspace again goes back to where you were');
  await js(() => stopStream());
});

test('a channel whose sound this browser can\'t play is marked "no sound" in the list, until it plays with sound', async () => {
  const key = await js(() => { selectCategory('all'); const ch = state.filtered[1]; noteSilent(ch, 'ac-3', { hasAudio: true }); return chKey(ch); });
  const row = page.locator(`.channel-item[data-key="${key}"] .badge.b-silent`);
  assert.equal(await row.count(), 1);
  assert.match(await row.getAttribute('title'), /Dolby Digital/);
  await js(() => noteSilent(state.filtered[1], null, { hasAudio: true }));
  assert.equal(await row.count(), 0);
});

test('"behind" stays steady while the stream arrives in bursts', async () => {
  const steps = await js(() => {
    const realRange = tsRange, realNow = performance.now.bind(performance);
    let now = 0, end = 70, t = 40;
    performance.now = () => now;
    tsRange = () => ({ start: 0, end });
    state.tsEdgeEst = null; state.offLive = false; state.tsServer = false; state.hls = null;
    const v = tsVideo(); const ct = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => t, set: x => { t = x; } });
    leaveLive();
    const out = [];
    for (let s = 1; s <= 21; s++) { now += 1000; t += 1; if (s % 7 === 0) end += 7; out.push(Math.round(behindLive())); }
    delete v.currentTime; performance.now = realNow; tsRange = realRange; state.offLive = false; state.tsEdgeEst = null;
    return out;
  });
  assert.ok(Math.max(...steps) - Math.min(...steps) <= 1, 'steady: ' + steps.join(' '));
});

test('Dolby Digital: a browser that cannot play it asks the proxy for AAC (aac=1); the Admin line reads the status', async () => {
  const r = await js(() => ({
    can: MediaSource.isTypeSupported('audio/mp4; codecs="ac-3"'), param: AAC_PARAM,
    off: soundFixLine({ mode: 'off' }),
    on: soundFixLine({ mode: 'auto', ffmpeg: 'ffmpeg version 9.1 Copyright', problem: '', active: 1 }),
    missing: soundFixLine({ mode: 'auto', ffmpeg: null, problem: 'ffmpeg is not installed' }),
  }));
  assert.equal(r.param, r.can ? '' : '&aac=1');
  assert.equal(r.off, '', 'nothing shown when the server has it off');
  assert.match(r.on, /converted for Chrome and Edge \(ffmpeg 9\.1\) · 1 converting now/);
  assert.match(r.missing, /not converted, ffmpeg is not installed/);
  // the channel request carries it
  const seen = [];
  page.on('request', q => { if (q.url().includes('/stream?')) seen.push(q.url()); });
  await js(() => playChannel(state.filtered[0].idx));
  for (let i = 0; i < 50 && !seen.length; i++) await new Promise(res => setTimeout(res, 100));
  await js(() => stopStream());
  assert.ok(seen.length, 'a stream was asked for');
  assert.equal(seen[0].includes('&aac=1'), !r.can);
});
