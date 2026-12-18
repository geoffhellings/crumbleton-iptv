// UI-ROADMAP baseline screenshots: a throwaway proxy + fake provider (tests/browser/setup.js), made-up channels.
// Run: node ui-shots/baseline.js <outdir> <W>x<H>   (one size per process: server.js is cached by require)
const path = require('path');
const { start } = require(path.join(__dirname, '..', 'tests', 'browser', 'setup.js'));
const OUT = process.argv[2] || path.join(__dirname, 'baseline');
const SIZES = [(process.argv[3] || '1366x768').split('x').map(Number)];
const fs = require('fs'); fs.mkdirSync(OUT, { recursive: true });

(async () => {
  for (const [w, h] of SIZES) {
    const env = await start();
    const base = env.prov.base;
    const tag = `${w}x${h}`;
    const { ctx, page } = await env.openPlayer({ viewport: { width: w, height: h } }, { saveAs: process.env.SAVE_AS || 'Baseline' });
    const shot = async name => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(OUT, `${tag}-${name}.png`) }); };
    const js = (fn, a) => page.evaluate(fn, a);
    // ~40 made-up channels in several groups; guide ids reuse the fake guide's channels; one plays the real test pattern
    await js(b => {
      const ids = ['kmgh.us', 'kusa.us', 'bbc.uk'];
      const groups = [['CO | Denver', ['CO | Denver | KMGH ABC 7', 'CO | Denver | KUSA NBC 9', 'CO | Denver | KCNC CBS 4', 'CO | Denver | KDVR FOX 31', 'CO | Denver | KRMA PBS 6']],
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
    await shot('01-idle');
    await js(() => { const by = n => state.channels.find(c => c.name === n);
      lsSet(K.favs, ['CO | Denver | KMGH ABC 7', 'CO | Denver | KUSA NBC 9', 'BBC News', 'IL | Chicago | WMAQ NBC 5'].map(n => chKey(by(n))));
      lsSet(K.recent, ['IL | Chicago | WLS ABC 7', 'Sky News', 'CO | Denver | KMGH ABC 7'].map(n => chKey(by(n))));
      lsSet(K.reminders, [{ k: by('CO | Denver | KCNC CBS 4').url, s: Date.now() / 1000 + 5400, e: Date.now() / 1000 + 7200, t: 'Evening News', n: 'KCNC CBS 4' }]);
      lsSet(K.home, 'CO | Denver'); lsSet('crumbelton_lists', [{ id: 'l1', name: 'Sports night', keys: [chKey(by('ESPN')), chKey(by('Fox Sports 1'))] }]);
      renderCategories(); applyFilter();
      updateFavButtons(); updateBell(); });
    await shot('01b-idle-with-data');
    await page.click('.channel-item[data-idx]:nth-child(3)', { button: 'right' }); await shot('01c-channel-menu'); await page.keyboard.press('Escape');
    await js(() => openHome()); await shot('02-home'); await js(() => closeHome());
    // playing (the real test pattern), controls shown
    await js(() => { selectCategory('all'); playChannel(state.channels.findIndex(c => c.name === 'Test pattern TS')); });
    await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.currentTime > 1; }, null, { timeout: 30000 }).catch(() => {});
    await page.hover('#player-main'); await js(() => showUi());
    await shot('03-playing');
    await js(() => { showUi(); toggleCtrlMore(true); }); await page.hover('#ctrl-pause'); await page.waitForTimeout(500); await shot('03b-controls-more'); await js(() => toggleCtrlMore(false));
    await js(() => toggleAcctMenu(true)); await shot('04-account-menu'); await js(() => toggleAcctMenu(false));
    { await js(() => { lsSet(K.reminders, [{ k: state.channels[1].url, s: Date.now() / 1000 + 3600, e: Date.now() / 1000 + 5400, t: 'Evening News', n: 'KMGH ABC 7' }]); updateBell(); toggleBell(true); }); await shot('04b-bell'); await js(() => { toggleBell(false); lsSet(K.reminders, []); updateBell(); }); }
    await js(() => { lsSet(K.guideView, 'full'); openGuide(); }); await page.waitForTimeout(600); await shot('05-guide-grid');
    await page.hover('#g-scroll .g-prog.now >> nth=2').catch(() => {}); await js(() => toggleGuideOpts(true)); await page.waitForTimeout(200); await shot('05b-guide-peek-options'); await js(() => { toggleGuideOpts(false); closeGuide(); });
    await js(() => { lsSet(K.guideView, 'preview'); openGuide(); }); await page.waitForTimeout(600); await shot('06-guide-video'); await js(() => closeGuide());
    await js(() => openSettings('people')); await shot('07-settings-top');
    await js(() => openSettings('tv')); await shot('07b-settings-tv');
    await js(() => openSettings('admin')); await shot('08-settings-admin');
    await js(() => openSettings('playback')); await shot('08b-settings-playback'); await js(() => closeSettings());
    await js(() => { lsSet(K.simple || 'crumbelton_simple', true); applySimple(); });
    await page.hover('#player-main'); await js(() => showUi()); await shot('09-simple-playing');
    await js(() => { lsSet(K.simple || 'crumbelton_simple', false); applySimple(); });
    if (w <= 1920) { await js(() => setTextSize('largest')); await page.hover('#player-main'); await shot('10-text-largest'); await js(() => setTextSize('auto')); }
    await js(() => stopStream());
    await ctx.close();
    await env.stop();
    console.log('done', tag);
  }
})().catch(e => { console.error(e); process.exit(1); });
