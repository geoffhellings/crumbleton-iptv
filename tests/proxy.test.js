// Core proxy behaviour, no PIN. Fake provider only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeProvider, loadProxy, playerScript, USER, PASS, q, waitFor } = require('./helpers');

let prov, px;
test.before(async () => { prov = await fakeProvider(); px = await loadProxy({ PIN: '' }); });
test.after(() => { px.server.close(); px.server.closeAllConnections(); prov.close(); prov.closeAllConnections(); });

test('health and player page', async () => {
  const h = await (await fetch(`${px.base}/health`)).json();
  assert.equal(h.status, 'ok');
  assert.equal(h.pin, false);
  const p = await fetch(`${px.base}/player`);
  assert.equal(p.status, 200);
  assert.equal(p.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(p.headers.get('x-frame-options'), 'DENY');
  assert.match(p.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  // The player page has an enforced policy: no CDN, no plugins, no <base>, not framed
  const csp = p.headers.get('content-security-policy');
  assert.equal(p.headers.get('content-security-policy-report-only'), null);
  for (const part of ["connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"])
    assert.ok(csp.includes(part), 'player CSP has ' + part);
  assert.doesNotMatch(csp, /cdnjs|jsdelivr|unpkg|googleapis|gstatic/);
  assert.ok(csp.includes("font-src 'self';"), 'fonts only from the proxy');
  assert.ok(csp.includes("img-src 'self' data: blob:;"), 'images only from the proxy (logos through /logo)');
  // nothing in the policy names an outside host or a wildcard
  assert.doesNotMatch(csp, /https?:|\s\*/);
  const html = await p.text();
  assert.doesNotMatch(html, /cdnjs|jsdelivr|unpkg|googleapis|gstatic|document\.write/, 'player loads nothing from a CDN or Google Fonts');
  assert.match(html, /<script[ >]/);
});

test('player scripts: no unsafe-inline, only the page\'s own scripts (inline ones by hash), no inline handlers', async () => {
  const p = await fetch(`${px.base}/player`);
  const csp = p.headers.get('content-security-policy');
  const html = await p.text();
  const scriptSrc = csp.split(';').map(x => x.trim()).find(x => x.startsWith('script-src '));
  assert.doesNotMatch(scriptSrc, /unsafe-inline|unsafe-eval/);
  // the player's script: files from player/js (served by the proxy itself) and what is still inline (by its hash)
  const { code, files, inline } = playerScript(html);
  assert.equal(inline.length, 0, 'the player\'s script is all in player/js files');
  assert.ok(files.length > 0);
  const hashes = inline.map(t => ` 'sha256-${require('crypto').createHash('sha256').update(t, 'utf8').digest('base64')}'`).join('');
  assert.equal(scriptSrc, `script-src 'self'${hashes}`);
  for (const f of files) {
    const r = await fetch(`${px.base}/${f}`);
    assert.equal(r.status, 200, f);
    assert.equal(r.headers.get('content-type'), 'text/javascript; charset=utf-8', f);
    assert.equal(await r.text(), require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8'), f);
  }
  // Inline handlers would be blocked: the page must use data-<event>="…" actions instead
  assert.deepEqual(html.match(/\son[a-z]+\s*=\s*["']/gi), null);
  assert.doesNotMatch(html, /javascript:/i);
  // Every action the markup names is in the allowlist and is a function the script defines
  const allowed = new Set(/const ACTIONS = new Set\('([^']*)'\.split/.exec(code)[1].split(' '));
  const used = new Set();
  for (const m of html.matchAll(/ data-(?:click|change|input|keydown|submit|mouseenter|error|dragstart|dragover|drop|dragend)="([^"]*)"/g)) {
    const body = m[1].replace(/^(?:\w+:)+/, '');
    if (!body) continue;
    const mm = /^(\w+)\((.*)\)$/.exec(body);
    assert.ok(mm, 'action looks like name(args): ' + m[1]);
    used.add(mm[1]);
    for (const arg of mm[2].split(',').map(x => x.trim()))
      if (/^[A-Za-z_]\w*$/.test(arg) && !['this', 'event', 'true', 'false'].includes(arg)) used.add(arg);
  }
  for (const name of used) assert.ok(allowed.has(name), `${name} is used but not in ACTIONS`);
  for (const name of allowed) assert.match(code, new RegExp(`(^|\\n)(async )?function ${name}\\(`), `ACTIONS names ${name} but no function ${name}() is defined`);
  // an inline script runs only by its own hash: one added to the page changes the policy to name it exactly
  const extra = '\n// added\n';
  const withInline = px.cspFor(html.replace('</body>', `<script>${extra}</script>\n</body>`));
  const h = require('crypto').createHash('sha256').update(extra, 'utf8').digest('base64');
  assert.match(withInline, new RegExp(`script-src 'self' 'sha256-${h.replace(/[+/]/g, '\\$&')}';`));
});

test('fonts are served from vendor/fonts without the PIN, with font types', async () => {
  const css = await fetch(`${px.base}/vendor/fonts/fonts.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);
  const text = await css.text();
  const files = [...text.matchAll(/url\(([a-z0-9.-]+\.woff2)\)/g)].map(m => m[1]);
  assert.equal(files.length, 10);   // Syne 2, DM Sans 2, DM Mono 6
  for (const f of files) {
    const r = await fetch(`${px.base}/vendor/fonts/${f}`);
    assert.equal(r.status, 200, f);
    assert.equal(r.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), 'wOF2', f + ' is a WOFF2 file');
  }
  // only fonts and the stylesheet: nothing else in vendor/fonts, and no way out of it
  assert.notEqual((await fetch(`${px.base}/vendor/fonts/LICENSE-Syne.txt`)).status, 200);
  assert.notEqual((await fetch(`${px.base}/vendor/fonts/..%2f..%2fserver.js`)).status, 200);
});

test('the reminder notification worker is served fresh, and handles no requests', async () => {
  const r = await fetch(`${px.base}/notify-sw.js`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  const js = await r.text();
  assert.match(js, /notificationclick/);
  assert.doesNotMatch(js, /addEventListener\(\s*['"]fetch['"]|onfetch|caches\./, 'no fetch handler or cache: it never touches the page\'s requests');
});

test('player libraries are served from vendor/', async () => {
  for (const [f, sig] of [['hls-1.7.5.min.js', /function/], ['mpegts-1.8.2.js', /mpegts/]]) {
    const r = await fetch(`${px.base}/vendor/${f}`);
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.match((await r.text()).slice(0, 5000), sig);
  }
  assert.equal((await fetch(`${px.base}/vendor/missing.js`)).status, 404);
  for (const p of ['/vendor/..%2fserver.js', '/vendor/..%5cserver.js', '/vendor/../server.js']) {
    const r = await fetch(px.base + p);
    assert.ok(!(await r.text()).includes('createServer'), p);
  }
  const page = await (await fetch(`${px.base}/player`)).text();
  assert.match(page, /src="\/vendor\/hls-1\.7\.5\.min\.js"/);
  assert.match(page, /src="\/vendor\/mpegts-1\.8\.2\.js"/);
});

test('playlist relay, including a redirect', async () => {
  for (const path of ['/get.php', '/redirect']) {
    const r = await fetch(`${px.base}/playlist?url=${q(prov.base + path)}`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /KMGH ABC/);
  }
});

test('fetch relay returns provider JSON', async () => {
  const r = await fetch(`${px.base}/fetch?url=${q(prov.base + '/player_api.php')}`);
  assert.deepEqual(await r.json(), { user_info: { auth: 1 } });
});

test('cross-site requests are refused', async () => {
  const r = await fetch(`${px.base}/fetch?url=${q(prov.base + '/player_api.php')}`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  const r2 = await fetch(`${px.base}/fetch?url=${q(prov.base + '/player_api.php')}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r2.status, 403);
});

test('only GET/HEAD (and POST /settings) are allowed', async () => {
  const r = await fetch(`${px.base}/fetch?url=x`, { method: 'PUT' });
  assert.equal(r.status, 405);
});

test('EPG: keeps the window, decodes entities and CDATA', async () => {
  const r = await fetch(`${px.base}/epg?url=${q(prov.base + '/xmltv.php')}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  const titles = j.ch['kmgh.us'].map(x => x[2]);
  assert.deepEqual(titles, ['News & Weather', 'Later Show']);
});

test('EPG descriptions: one channel at a time, decoded, from the guide already loaded', async () => {
  const later = (await (await fetch(`${px.base}/epg?url=${q(prov.base + '/xmltv.php')}`)).json()).ch['kmgh.us'][1];
  const d = await (await fetch(`${px.base}/epg/desc?url=${q(prov.base + '/xmltv.php')}&id=kmgh.us`)).json();
  assert.deepEqual(d, [[later[0], 'Tonight: the & sign, and a new line.']]);
  assert.deepEqual(await (await fetch(`${px.base}/epg/desc?url=${q(prov.base + '/xmltv.php')}&id=nobody`)).json(), []);
  assert.equal((await fetch(`${px.base}/epg/desc?url=${q(prov.base + '/xmltv.php')}`)).status, 400);
});

test('MPEG-TS stream relays bytes and closes upstream when the viewer leaves', async () => {
  const ac = new AbortController();
  const r = await fetch(`${px.base}/stream?url=${q(`${prov.base}/live/${USER}/${PASS}/1.ts`)}&max=2`, { signal: ac.signal });
  assert.equal(r.status, 200);
  const reader = r.body.getReader();
  const { value } = await reader.read();
  assert.ok(value.length > 0);
  assert.equal(prov.open.size, 1);
  ac.abort();
  await waitFor(() => prov.open.size === 0);
  assert.equal(prov.open.size, 0);
});

test('stream limit: a third stream is refused while two play', async () => {
  const url = `${px.base}/stream?url=${q(`${prov.base}/live/${USER}/${PASS}/1.ts`)}&max=2`;
  const acs = [new AbortController(), new AbortController()];
  const rs = await Promise.all(acs.map(ac => fetch(url, { signal: ac.signal })));
  rs.forEach(r => assert.equal(r.status, 200));
  const inUse = await (await fetch(`${px.base}/streams?url=${q(`${prov.base}/live/${USER}/${PASS}/1.ts`)}`)).json();
  assert.equal(inUse.inUse, 2);
  const third = await fetch(url);
  assert.equal(third.status, 429);
  acs.forEach(ac => ac.abort());
  await waitFor(() => prov.open.size === 0);
});

test('HLS manifest is rewritten through the proxy (segments and keys)', async () => {
  // a link the proxy didn't hand out isn't fetched without max= (the channel request)
  assert.equal((await fetch(`${px.base}/stream?url=${q(prov.base + '/hls/index.m3u8')}`)).status, 403);
  const r = await fetch(`${px.base}/stream?url=${q(prov.base + '/hls/index.m3u8')}&max=`);
  const body = await r.text();
  assert.match(body, /URI="\/stream\?url=/);
  assert.match(body, /^\/stream\?url=.*seg1\.ts/m);
  const seg = decodeURIComponent(body.match(/^\/stream\?url=(.*)$/m)[1]);
  const s = await fetch(`${px.base}/stream?url=${q(seg)}`);
  assert.equal(s.status, 200);
  assert.equal((await s.arrayBuffer()).byteLength, 188);
  // another playback's id doesn't open it
  assert.equal((await fetch(`${px.base}/stream?url=${q(seg)}&sid=someoneElse1`)).status, 403);
});

test('settings: newer timestamp wins, profiles are not stored without a PIN', async () => {
  const post = body => fetch(`${px.base}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  let s = await post({ crumbelton_home: { v: 'Denver', t: 1000 }, crumbelton_profiles: { v: [{ pass: PASS }], t: 1000 } });
  assert.equal(s.crumbelton_home.v, 'Denver');
  assert.equal(s.crumbelton_profiles, undefined);
  s = await post({ crumbelton_home: { v: 'Older', t: 500 } });
  assert.equal(s.crumbelton_home.v, 'Denver');
  s = await post({ crumbelton_home: { v: 'Houston', t: 2000 } });
  assert.equal(s.crumbelton_home.v, 'Houston');
  // reminders are shared too, so one set on the phone pops up on the TV
  const rem = [{ k: 'h.example/12345', n: 'KMGH ABC', s: 2000000000, e: 2000001800, t: 'News at 6' }];
  s = await post({ crumbelton_reminders: { v: rem, t: 3000 } });
  assert.deepEqual(s.crumbelton_reminders.v, rem);
  // the Smart category order's pins and play counts are shared, so screens learn together
  s = await post({ crumbelton_cat_pins: { v: ['US | Locals'], t: 3000 }, crumbelton_cat_plays: { v: { 'US | Locals': { n: 3, t: 3000 } }, t: 3000 } });
  assert.deepEqual(s.crumbelton_cat_pins.v, ['US | Locals']);
  assert.equal(s.crumbelton_cat_plays.v['US | Locals'].n, 3);
  // hidden channels and channel play counts ("Most watched") are shared too; the channel order choice is per screen
  s = await post({ crumbelton_hidden_ch: { v: ['h.example/live/7'], t: 3000 }, crumbelton_ch_plays: { v: { 'h.example/live/1': { n: 2, t: 3000 } }, t: 3000 } });
  assert.deepEqual(s.crumbelton_hidden_ch.v, ['h.example/live/7']);
  assert.equal(s.crumbelton_ch_plays.v['h.example/live/1'].n, 2);
  s = await post({ crumbelton_lists: { v: [{ id: 'abc123', name: 'Sports', keys: ['h.example/live/1'] }], t: 3000 } });
  assert.equal(s.crumbelton_lists.v[0].name, 'Sports', 'your own lists are shared too');
  s = await post({ crumbelton_ch_sort: { v: 'watched', t: 3000 } });
  assert.equal(s.crumbelton_ch_sort, undefined);
  // which region headings are folded stays on each screen
  s = await post({ crumbelton_cat_folded: { v: ['UK'], t: 3000 } });
  assert.equal(s.crumbelton_cat_folded, undefined);
});

test('unit: private address detection', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0',
    '::ffff:7f00:1', '::7f00:1', '::127.0.0.1', '::', '64:ff9b::a00:1', '64:ff9b::10.0.0.1', '64:ff9b:1::1', '2002:c0a8:101::1', '2002:7f00:1::',
    '2001:db8::1', 'fec0::1', 'ff02::1', '198.18.0.1', '192.0.2.10', '203.0.113.9', '::ffff:192.168.0.1', 'fe80::1%eth0', '1::2::3'])
    assert.equal(px.isPrivateIP(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1', '2001:4860:4860::8888', '198.20.0.1'])
    assert.equal(px.isPrivateIP(ip), false, ip);
  assert.deepEqual(px.ipv6Groups('::ffff:1.2.3.4'), [0, 0, 0, 0, 0, 0xffff, 0x102, 0x304]);
});

test('unit: logins are masked in logs', () => {
  const line = px.redact(`http://h:80/live/${USER}/${PASS}/1.ts and http://h/get.php?username=${USER}&password=${PASS}`);
  assert.ok(!line.includes(USER) && !line.includes(PASS), line);
});
