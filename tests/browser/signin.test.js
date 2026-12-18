// Sign-in by the proxy in front (SIGNIN_HEADER, Google through oauth2-proxy on the server): arriving from another site
// (Google's sign-in) must end on the player, not loop. The sign-in cookie is SameSite=Strict, so the browser leaves it
// off every redirect in a chain another site started.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { loadProxy } = require('../helpers');

const CHANNEL = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome');
const HEADER = 'X-Auth-Request-Email';
let px, browser;
test.before(async () => {
  px = await loadProxy({ PIN: 'family-pin-1', TRUST_PROXY: '1', TRUSTED_PROXIES: '127.0.0.1', SIGNIN_HEADER: HEADER });
  browser = await chromium.launch({ channel: CHANNEL, headless: true });
});
test.after(async () => { await browser.close(); px.server.close(); px.server.closeAllConnections(); });

test('arriving from another site with the sign-in header ends on the player, once', async () => {
  const ctx = await browser.newContext({ extraHTTPHeaders: { [HEADER]: 'someone@example.com' } });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  let logins = 0;
  page.on('request', r => { if (new URL(r.url()).pathname === '/login') logins++; });
  // localhost and 127.0.0.1 are different sites: this is the browser coming back from Google
  const other = px.base.replace('127.0.0.1', 'localhost');
  await page.goto(`${other}/health`);
  await page.evaluate(to => { location.href = to; }, `${px.base}/player`);
  await page.waitForURL(`${px.base}/player`, { timeout: 10000 });
  await page.waitForFunction(() => typeof loadProfile === 'function' && document.querySelector('#player-main'), null, { timeout: 10000 });
  assert.ok(logins <= 3, `went through /login ${logins} times`);
  // the same browser, coming back from Google again later: no new loop, still the player
  logins = 0;
  await page.goto(`${other}/health`);
  await page.evaluate(to => { location.href = to; }, `${px.base}/player`);
  await page.waitForURL(`${px.base}/player`, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('#player-main'), null, { timeout: 10000 });
  assert.ok(logins <= 3, `went through /login ${logins} times`);
  assert.deepEqual(problems, []);
  await ctx.close();
});
