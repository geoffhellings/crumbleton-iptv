// Security review 2026-12-18, F2: a saved M3U link whose login isn't in the username=/password= or Xtream-id form
// (…/playlist/<u>/<p>/m3u_plus, http://<u>:<p>@host/…, a token link whose channels carry the login) must still
// reach screens that aren't admin with stand-ins only, in Settings and in the channel list, and still play.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadProxy, q } = require('./helpers');

const PIN = 'family-pin-1', ADMIN_PIN = 'admin-pin-99';
const U1 = 'pathuser77', P1 = 'pathpass77', U2 = 'infouser88', P2 = 'infopass88', U3 = 'tokenuser99', P3 = 'tokenpass99';
let prov, px, admin, viewer;
const login = async () => (await fetch(`${px.base}/login`, { method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + PIN })).headers.getSetCookie()[0].split(';')[0];
const list = (b, u, p) => `#EXTM3U\n#EXTINF:-1 group-title="US Locals",KMGH ABC\n${b}/live/${u}/${p}/1.ts\n` +
  `#EXTINF:-1 group-title="US Locals",KUSA NBC\n${b}/live/${u}/${p}/2.ts\n#EXTINF:-1 group-title="US Locals",KCNC\n${b}/live/${u}/${p}/3.ts\n`;

test.before(async () => {
  prov = await new Promise(r => { const s = http.createServer((req, res) => {
    const b = `http://${req.headers.host}`, path = req.url.split('?')[0];
    if (path === `/playlist/${U1}/${P1}/m3u_plus`) { res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' }); return res.end(list(b, U1, P1)); }
    // (the proxy asks by path; it doesn't send user:pass@ as Basic auth)
    if (path === '/info.m3u') { res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' }); return res.end(list(b, U2, P2)); }
    if (path === '/get' && req.url.includes('token=tk123')) { res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' }); return res.end(list(b, U3, P3)); }
    if (path.startsWith('/live/')) { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); return res.end(Buffer.alloc(188 * 20, 0x47)); }
    res.writeHead(404); res.end();
  }).listen(0, '127.0.0.1', () => r(s)); });
  prov.base = `http://127.0.0.1:${prov.address().port}`;
  px = await loadProxy({ PIN, ADMIN_PIN });
  admin = await login(); viewer = await login();
  const u = await fetch(px.base + '/admin/unlock', { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'pin=' + ADMIN_PIN });
  const s2 = u.headers.getSetCookie().find(x => /crumbelton_auth=[^;]/.test(x)); if (s2) admin = s2.split(';')[0];
});
test.after(() => { for (const s of [px.server, px.tunerServer, prov]) { try { s.close(); s.closeAllConnections(); } catch (e) {} } });

test('a saved M3U link in any login form reaches other screens with stand-ins only, and still plays', async () => {
  const pathUrl = `${prov.base}/playlist/${U1}/${P1}/m3u_plus`;
  const infoUrl = prov.base.replace('//', `//${U2}:${P2}@`) + '/info.m3u';
  const tokenUrl = `${prov.base}/get?token=tk123&type=m3u`;
  const r = await fetch(px.base + '/settings', { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ crumbelton_profiles: { v: [{ mode: 'm3u', name: 'Path', url: pathUrl }, { mode: 'm3u', name: 'Info', url: infoUrl },
      { mode: 'm3u', name: 'Token', url: tokenUrl }], t: Date.now() } }) });
  assert.equal(r.status, 200);

  const st = await (await fetch(px.base + '/settings', { headers: { Cookie: viewer } })).json();
  const shown = JSON.stringify(st);
  for (const secret of [U1, P1, U2, P2]) assert.ok(!shown.includes(secret), 'Settings never show a login');
  assert.ok(!/_learned/.test(shown), 'learned accounts stay on the server');
  const [sPath, sInfo, sToken] = st.crumbelton_profiles.v.map(p => p.url);
  assert.match(sPath, /\/playlist\/cbu[0-9a-f]{12}\/cbp[0-9a-f]{12}\/m3u_plus$/);
  assert.match(sInfo, /\/\/cbu[0-9a-f]{12}:cbp[0-9a-f]{12}@/);

  // the screen asks for its lists by the links it was given: the real ones are fetched, the logins never come back
  for (const [url, u, p] of [[sPath, U1, P1], [sInfo, U2, P2], [sToken, U3, P3]]) {
    const res = await fetch(`${px.base}/playlist?url=${q(url)}`, { headers: { Cookie: viewer } });
    const text = await res.text();
    assert.equal(res.status, 200, url.replace(/cb[up][0-9a-f]{12}/g, '…'));
    assert.match(text, /KMGH ABC/);
    assert.ok(!text.includes(u) && !text.includes(p), 'the channel list carries stand-ins only');
    // a channel link from that list still plays
    const ch = text.split('\n').find(l => /\/live\/.*\/1\.ts$/.test(l));
    assert.match(ch, /\/live\/cbu[0-9a-f]{12}\/cbp[0-9a-f]{12}\/1\.ts$/);
    const sres = await fetch(`${px.base}/stream?url=${q(ch)}&sid=m3ustandin${u}&max=2`, { headers: { Cookie: viewer } });
    assert.equal(sres.status, 200, await sres.clone().text());
    await sres.arrayBuffer();
    await fetch(`${px.base}/streams/release?sid=m3ustandin${u}`, { method: 'POST', headers: { Cookie: viewer } });
  }
  // the accounts learned from the token link's list are kept sealed on disk
  await new Promise(r => setTimeout(r, 2300));
  const saved = fs.readFileSync(path.join(process.env.DATA_DIR, 'settings.json'), 'utf8');
  assert.match(saved, /"_learned"/);
  assert.ok(!saved.includes(P3), 'learned logins are sealed');
});
