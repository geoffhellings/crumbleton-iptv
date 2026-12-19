// Screenshots for the docs (docs/screenshots/), made only from the fake test provider: a throwaway proxy with a temp
// data folder (tests/browser/setup.js), made-up channels and made-up recordings. Never the real account.
// Run: node ui-shots/docs-shots.js [outdir]   (default docs/screenshots; then tools/optimize-png.py shrinks them)
// Names in the pictures are neutral (Denver, Chicago, Los Angeles stations; made-up household names), so the same
// files serve the private and the public repository.
'use strict';
const path = require('path');
const fs = require('fs');
const { start } = require(path.join(__dirname, '..', 'tests', 'browser', 'setup.js'));
const OUT = process.argv[2] || path.join(__dirname, '..', 'docs', 'screenshots');
const [W, H] = (process.env.SHOT_SIZE || '1440x900').split('x').map(Number);
fs.mkdirSync(OUT, { recursive: true });

// The fake provider's guide is named after other stations; show neutral names in the pictures.
const RENAME = [[/KMGH/g, 'KMGH'], [/KUSA/g, 'KUSA']];

(async () => {
  const env = await start();
  const base = env.prov.base;
  const { ctx, page } = await env.openPlayer({ viewport: { width: W, height: H } }, { saveAs: 'Living room' });
  await page.route(/\/(epg|fetch)\b/, async route => {
    const res = await route.fetch();
    let body = await res.text();
    for (const [re, to] of RENAME) body = body.replace(re, to);
    await route.fulfill({ response: res, body });
  });
  const shot = async name => {
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    console.log('saved', name);
  };
  const js = (fn, a) => page.evaluate(fn, a);

  await js(b => {
    const ids = ['kmgh.us', 'kusa.us', 'bbc.uk'];
    const groups = [
      ['CO | Denver', ['CO | Denver | KMGH ABC 7', 'CO | Denver | KUSA NBC 9', 'CO | Denver | KCNC CBS 4', 'CO | Denver | KDVR FOX 31', 'CO | Denver | KRMA PBS 6']],
      ['IL | Chicago', ['IL | Chicago | WLS ABC 7', 'IL | Chicago | WMAQ NBC 5', 'IL | Chicago | WBBM CBS 2', 'IL | Chicago | WFLD FOX 32']],
      ['CA | Los Angeles', ['CA | Los Angeles | KABC ABC 7', 'CA | Los Angeles | KNBC NBC 4', 'CA | Los Angeles | KCBS CBS 2', 'CA | Los Angeles | KTTV FOX 11', 'CA | Los Angeles | KCET PBS']],
      ['UK | News', ['BBC News', 'Sky News', 'GB News', 'Al Jazeera English']],
      ['UK | Entertainment', ['BBC One HD', 'BBC Two HD', 'ITV1 HD', 'Channel 4 HD', 'Sky One ᴴᴰ']],
      ['Sports', ['ESPN', 'ESPN2', 'Fox Sports 1', 'NBC Sports Network', 'Sky Sports Main Event UHD 4K', 'beIN Sports']],
      ['Movies', ['HBO East', 'Cinemax', 'Showtime', 'AMC', 'Turner Classic Movies']],
      ['Kids', ['Cartoon Network', 'Disney Channel', 'Nickelodeon']]];
    const list = [{ name: 'Test pattern TS', url: b + '/vid/live.ts', group: 'CO | Denver', num: '', logo: '', tvgId: 'kmgh.us' }];
    let n = 0;
    for (const [g, names] of groups) for (const name of names) { n++; list.push({ name, url: `${b}/live/u/p/${100 + n}.ts`, group: g, num: String(n), logo: '', tvgId: ids[n % 3] }); }
    setChannels(list);
    renderCategories(); selectCategory('all');
  }, base);
  await page.waitForTimeout(800);
  await js(() => {
    const by = n => state.channels.find(c => c.name === n);
    lsSet(K.favs, ['CO | Denver | KMGH ABC 7', 'CO | Denver | KUSA NBC 9', 'BBC News', 'IL | Chicago | WMAQ NBC 5'].map(n => chKey(by(n))));
    lsSet(K.recent, ['IL | Chicago | WLS ABC 7', 'Sky News', 'CO | Denver | KMGH ABC 7'].map(n => chKey(by(n))));
    lsSet(K.reminders, [{ k: by('CO | Denver | KCNC CBS 4').url, s: Date.now() / 1000 + 5400, e: Date.now() / 1000 + 7200, t: 'Evening News', n: 'KCNC CBS 4' }]);
    lsSet(K.home, 'CO | Denver');
    lsSet('crumbelton_lists', [{ id: 'l1', name: 'Sports night', keys: [chKey(by('ESPN')), chKey(by('Fox Sports 1'))] }]);
    renderCategories(); applyFilter(); updateFavButtons(); updateBell();
  });
  await shot('live-tv-idle');
  await page.click('.channel-item[data-idx]:nth-child(3)', { button: 'right' });
  await shot('channel-menu');
  await page.keyboard.press('Escape');
  await js(() => openHome());
  await shot('home');
  await js(() => closeHome());

  // Playing the fake provider's test pattern, controls shown
  await js(() => { selectCategory('all'); playChannel(state.channels.findIndex(c => c.name === 'Test pattern TS')); });
  await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.currentTime > 1; }, null, { timeout: 30000 });
  await page.hover('#player-main');
  await js(() => showUi());
  await shot('live-tv-player');
  await js(() => toggleAcctMenu(true));
  await shot('account-menu');
  await js(() => toggleAcctMenu(false));
  await js(() => { lsSet(K.guideView, 'full'); openGuide(); });
  await shot('guide');
  await js(() => closeGuide());
  await js(() => { lsSet(K.guideView, 'preview'); openGuide(); });
  await shot('guide-with-video');
  await js(() => closeGuide());
  await js(() => openSettings('tv'));
  await shot('settings-tv-service');
  await js(() => closeSettings());
  await js(() => { lsSet(K.simple || 'crumbelton_simple', true); applySimple(); });
  await page.hover('#player-main');
  await js(() => showUi());
  await shot('simple-view');
  await js(() => { lsSet(K.simple || 'crumbelton_simple', false); applySimple(); });
  await js(() => stopStream());

  // Recordings: a made-up list (finished recordings can't be made quickly), as in tests/browser/recordings.test.js
  const day = 86400e3;
  const now = Date.now();
  const R = (id, title, ch, ago, mb, extra = {}) => Object.assign({ id, title, ch, desc: '', status: 'done', start: now - ago * day,
    end: now - ago * day + 3600e3, showStart: now - ago * day, bytes: mb * 1e6, dur: 3600, owners: [], ownerNames: [], playable: true,
    kept: false, series: null, extend: 0 }, extra);
  const list = [
    R('aaaaaaaaa0', 'Big Game', 'KUSA NBC 9', -0.01, 1400, { status: 'recording', start: now - 1800e3, end: now + 5400e3, showStart: now - 1800e3, extend: 30 }),
    R('aaaaaaaaa9', 'Late Film', 'HBO East', -1, 0, { status: 'scheduled', start: now + day, end: now + day + 7200e3, showStart: now + day, playable: false }),
    R('aaaaaaaaa1', 'Evening News', 'KMGH ABC 7', 1, 900, { series: 'ssssssssss', desc: 'Storm coverage and the weekend forecast' }),
    R('aaaaaaaaa2', 'Evening News', 'KMGH ABC 7', 2, 800, { series: 'ssssssssss' }),
    R('aaaaaaaaa3', 'Evening News', 'KMGH ABC 7', 3, 700, { series: 'ssssssssss', kept: true }),
    R('aaaaaaaaa6', 'Zoo Life', 'KRMA PBS 6', 4, 1100),
    R('aaaaaaaaa4', 'Big Match ᴺᵉʷ', 'ESPN', 5, 3000),
    R('aaaaaaaaa5', 'Big Match', 'ESPN', 9, 2500),
  ];
  await page.route('**/recordings', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { list, series: [{ id: 'ssssssssss', title: 'Evening News', ch: 'KMGH ABC 7', keep: 0, recorded: 3, extend: 0 }],
      me: null, everyone: false, limit: 0, used: list.reduce((s, j) => s + j.bytes, 0) } })
    : route.continue());
  await js(() => { localStorage.removeItem('crumbelton_rec_view'); refreshRecs && refreshRecs(); openRecordings(); });
  await page.waitForSelector('#rec-list .rec-folder');
  await shot('recordings');

  await ctx.close();
  await env.stop();
})().catch(e => { console.error(e); process.exit(1); });
