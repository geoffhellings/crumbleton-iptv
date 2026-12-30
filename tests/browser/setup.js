// Shared by the browser tests: a fake provider, a proxy with a temp DATA_DIR, and a real browser
// (Edge on Windows, Chrome elsewhere, via playwright-core: no browser download).
const { fakeProvider, loadProxy } = require('../helpers');
const { chromium } = require('playwright-core');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
const CHANNEL = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome');

async function start() {
  const env = { problems: [] };
  // Safe to call more than once, and after a start that failed part way (whatever was opened is closed)
  let stopped = false;
  env.stop = async () => {
    if (stopped) return;
    stopped = true;
    if (env.browser) await env.browser.close().catch(() => {});
    if (env.px) { env.px.server.close(); env.px.server.closeAllConnections(); }
    if (env.prov) { env.prov.close(); env.prov.closeAllConnections(); }
  };
  try {
    env.prov = await fakeProvider();
    env.px = await loadProxy({ PIN, ADMIN_PIN });
    env.browser = await chromium.launch({ channel: CHANNEL, headless: true, timeout: 60000, ignoreDefaultArgs: process.env.SHOW_SCROLLBARS ? ['--hide-scrollbars'] : [] });
  } catch (e) {
    await env.stop();   // else the fake provider and the proxy keep node running
    throw e;
  }
  // Sign in with the PIN form and connect to the fake M3U playlist, like a person would.
  // problems collects uncaught page errors and content-policy violations from every page.
  env.openPlayer = async (contextOpts = {}, { saveAs, saved, playlist = 'browser.m3u', first = 'KMGH ABC' } = {}) => {
    const ctx = await env.browser.newContext(contextOpts);
    const page = await ctx.newPage();
    page.on('pageerror', e => env.problems.push(`page error: ${e.message}`));
    page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) env.problems.push(`CSP: ${m.text()}`);
      if (m.type() === 'error' && m.text().startsWith('[action]')) env.problems.push(`action: ${m.text()}`); });
    // The player loads nothing from outside the proxy (the fake provider is on this machine too)
    page.on('request', r => { const h = new URL(r.url()).hostname;
      if (/^https?:/.test(r.url()) && h !== '127.0.0.1' && h !== 'localhost') env.problems.push(`outside request: ${h}`); });
    await page.goto(`${env.px.base}/player`);
    await page.waitForURL(/\/login$/);
    await page.fill('input[type=password]', PIN);
    await page.press('input[type=password]', 'Enter');
    await page.waitForURL(/\/player$/);
    // The guide opens with video by default; most tests were written for the full guide (the guide-with-video test clears this)
    await page.evaluate(() => { localStorage.setItem('crumbelton_guide_view', '"full"'); localStorage.setItem('crumbelton_more_cats', 'true'); });
    // (and "More categories" open, since the older tests click All Channels and provider categories)
    // saved: an earlier test saved a login, so the page connects by itself; filling in the form would race that
    if (saved) {
      // (the other browser sends the login to the proxy a moment after saving it: wait for it, then load the page)
      let there = false;
      for (let i = 0; i < 100 && !there; i++) {
        there = await page.evaluate(async () => /"crumbelton_profiles"/.test(await (await fetch('/settings')).text()));
        if (!there) await page.waitForTimeout(100);
      }
      if (!there) throw new Error('no saved login reached the proxy');
      await page.goto(`${env.px.base}/player`);
      await page.waitForSelector(`.channel-item .channel-name:has-text("${first}")`, { timeout: 15000 });
      return { ctx, page };
    }
    await page.click('.login-tab:has-text("M3U URL")');
    await page.fill('#m3u-url', `${env.prov.base}/${playlist}`);
    if (saveAs) {
      // Saving a login is for admins: unlock this browser first, as the owner would
      await page.evaluate(async pin => { await fetch('/admin/unlock', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + pin }); await loadMe(); }, ADMIN_PIN);
      await page.check('#save-creds-m3u');
      await page.locator('#profile-name-m3u').waitFor({ state: 'visible' });
      await page.fill('#profile-name-m3u', saveAs);
    }
    await page.click('#connect-btn');
    await page.waitForSelector(`.channel-item .channel-name:has-text("${first}")`, { timeout: 15000 });
    return { ctx, page };
  };
  return env;
}
module.exports = { start, PIN, ADMIN_PIN };
