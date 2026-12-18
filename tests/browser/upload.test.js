// Upload a playlist file (Settings → TV service → Add a login → M3U): the file goes to the proxy, the login is
// saved for every screen, the channels play through stand-ins; ✎ uploads a newer file; removing the login removes it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { start } = require('./setup');
const { USER, PASS, waitFor } = require('../helpers');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1280, height: 800 } }, { saveAs: 'Home' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });
const js = (f, a) => page.evaluate(f, a);
const dir = () => path.join(process.env.DATA_DIR, 'playlists');
const kept = () => fs.existsSync(dir()) ? fs.readdirSync(dir()).filter(f => f.endsWith('.m3u')).length : 0;
const file = (name, chans) => ({ name, mimeType: 'audio/x-mpegurl', buffer: Buffer.from(['#EXTM3U',
  ...chans.flatMap(([id, ch]) => [`#EXTINF:-1 tvg-id="${id}" group-title="Uploads",${ch}`, `${env.prov.base}/live/${USER}/${PASS}/${id}.ts`])].join('\n') + '\n') });

test('an admin uploads a playlist file; it is saved for every screen and its channels list and play', async () => {
  await js(() => openSettings('tv'));
  await js(() => { document.getElementById('add-login').open = true; });
  await page.click('.login-tab:has-text("M3U URL")');
  assert.equal(await page.isVisible('.m3u-file-btn'), true, 'the Choose a file button shows for an admin');
  await page.fill('#profile-name-m3u', '');
  await page.setInputFiles('#m3u-file', file('Living room.m3u', [[1, 'Upload One'], [2, 'Upload Two']]));
  assert.match(await page.textContent('#m3u-file-name'), /^Living room\.m3u \([\d.]+ (kB|MB)\)$/);
  assert.equal(await page.inputValue('#profile-name-m3u'), 'Living room', 'the name comes from the file');
  await page.click('#connect-btn');
  await page.waitForSelector('.channel-item .channel-name:has-text("Upload One")', { timeout: 15000 });
  assert.equal(kept(), 1);
  const saved = await js(() => getProfiles().find(p => p.name === 'Living room'));
  assert.match(saved.url, /^upload:[0-9a-f]{32}$/, 'saved without ticking Save: an upload is always saved');
  // the page never holds the real login: its channel links carry stand-ins
  const urls = await js(() => state.channels.map(c => c.url).join(' '));
  assert.ok(!urls.includes(USER) && !urls.includes(PASS), urls);
  assert.match(urls, /cbu[0-9a-f]{12}/);
  await js(() => openSettings('tv'));
  assert.match(await page.textContent('#profiles-list'), /Uploaded playlist/);
  // it plays
  await js(() => closeSettings());
  // the proxy takes the stand-in link and opens the channel (the fake provider's /live/ links aren't real video)
  const [res] = await Promise.all([page.waitForResponse(r => r.url().includes('/stream?'), { timeout: 15000 }),
    page.click('.channel-item:has-text("Upload One")')]);
  assert.equal(res.status(), 200);
  assert.ok(!res.url().includes(USER) && !res.url().includes(PASS), 'the page asks with stand-ins');
  await js(() => stopStream());
});

test('✎ uploads a newer file in its place, and the channels change', async () => {
  await js(() => openSettings('tv'));
  const i = await js(() => getProfiles().findIndex(p => p.name === 'Living room'));
  await js(n => editProfile(n), i);
  await page.waitForSelector('.ep-upload');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.ep-upload')]);
  await chooser.setFiles(file('newer.m3u', [[1, 'Upload One'], [3, 'Upload Three']]));
  await waitFor(() => js(() => state.channels.map(c => c.name).join() === 'Upload One,Upload Three'), 15000);
  assert.match(await js(() => [...document.querySelectorAll('.toast, #toast')].map(t => t.textContent).join()), /Living room: 2 channels/);
  await waitFor(() => kept() === 1, 5000);   // the old file is gone
  assert.equal(await js(() => getProfiles().filter(p => p.name === 'Living room').length), 1, 'the same saved login');
});

test('removing the login removes the file; a viewer doesn’t see the upload button', async () => {
  await js(() => openSettings('tv'));
  const i = await js(() => getProfiles().findIndex(p => p.name === 'Living room'));
  await js(n => deleteProfile(n), i);
  await waitFor(() => kept() === 0, 5000);
  await js(() => fetch('/admin/lock', { method: 'POST' }).then(loadMe));
  await js(() => { document.getElementById('add-login').open = true; });
  assert.equal(await page.isVisible('.m3u-file-btn'), false);
  assert.deepEqual(env.problems, []);
});
