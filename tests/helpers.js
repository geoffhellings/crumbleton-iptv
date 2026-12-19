// Test helpers: a fake IPTV provider and a proxy instance with its own temp data folder.
// No real provider is ever contacted. Each test file runs in its own process (node --test),
// so set process.env before calling loadProxy().
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Fake credentials: tests check these never leak where they shouldn't
const USER = 'sentineluser', PASS = 'sentinelpass';
// Text that tries to become markup, break out of an attribute, or call another action (browser injection test)
const HOSTILE = `"'><b data-pwn=1>B</b><img data-pwn=2 src=x>');pickCopy(9);('\\${'`'}`;

function fakeProvider() {
  const open = new Set();   // live stream responses currently open
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (p === '/get.php') {
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      res.end(`#EXTM3U\n#EXTINF:-1 tvg-id="kmgh.us" group-title="US Locals",KMGH ABC\nhttp://${req.headers.host}/live/${USER}/${PASS}/1.ts\n`);
    } else if (p === '/get-text.php' || p === '/get-tvg.php') {
      // a channel list whose first line names the guide with the login (url-tvg), as many panels send it:
      // as plain text (relayed byte for byte) or as a playlist type (the HLS rewrite) (security review 2026-12-18, F1)
      res.writeHead(200, { 'Content-Type': p === '/get-text.php' ? 'text/plain; charset=utf-8' : 'application/x-mpegurl' });
      res.end(`#EXTM3U url-tvg="http://${req.headers.host}/xmltv.php?username=${USER}&password=${PASS}"\n` +
        `#EXTINF:-1 tvg-logo="http://${req.headers.host}/images/${USER}/${PASS}/kmgh.png" group-title="US Locals",KMGH ABC\n` +
        `http://${req.headers.host}/live/${USER}/${PASS}/1.ts\n`);
    } else if (p === '/tuner/get.php') {
      // the Plex tuner's channel list: locals (one with small-capital tags and a number), a hostile name,
      // an HLS-only channel, a favourite in another category and one that isn't chosen
      const b = `http://${req.headers.host}`, live = id => `${b}/live/${USER}/${PASS}/${id}.ts`;
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      res.end([
        '#EXTM3U',
        `#EXTINF:-1 tvg-id="kmgh.us" tvg-chno="12" tvg-logo="${b}/logo-real.png" group-title="US Locals",KMGH ABC ᴴᴰ`, live(1),
        `#EXTINF:-1 tvg-id="kusa.us" tvg-logo="${b}/images/${USER}/kusa.png" group-title="US Locals",KUSA NBC HD`, live(2),   // a logo link with the login
        `#EXTINF:-1 tvg-id="hostile.us" group-title="US Locals",${HOSTILE.replace(/[",]/g, '')}`, live(3),
        '#EXTINF:-1 tvg-id="hls.us" group-title="US Locals",Only HLS', `${b}/hls/index.m3u8`,
        '#EXTINF:-1 tvg-id="sky.uk" group-title="UK| Sports",Sky Sports FHD', live(7),
        '#EXTINF:-1 tvg-id="bt.uk" group-title="UK| Sports",BT Sport', live(8),
      ].join('\n') + '\n');
    } else if (p === '/tuner/xmltv.php') {
      const now = Date.now();
      const t = ms => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<?xml version="1.0"?><tv>
<programme start="${t(now - 1800e3)}" stop="${t(now + 1800e3)}" channel="kmgh.us"><title>KMGH News</title><desc>Storms &amp; &lt;floods&gt;</desc></programme>
<programme start="${t(now - 1800e3)}" stop="${t(now + 1800e3)}" channel="hostile.us"><title>${HOSTILE.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</title></programme>
<programme start="${t(now - 1800e3)}" stop="${t(now + 1800e3)}" channel="bt.uk"><title>Not offered</title></programme>
<programme start="${t(now + 1800e3)}" stop="${t(now + 3600e3)}" channel="kmgh.us"><title>Late News ᴺᵉʷ</title></programme>
<programme start="${t(now + 3600e3)}" stop="${t(now + 5400e3)}" channel="kmgh.us"><title>Big Game ᴸᶦᵛᵉ</title></programme>
</tv>`);
    } else if (p === '/browser.m3u') {
      // for the browser smoke test: two local channels and the guide address
      const h = req.headers.host;
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      res.end(`#EXTM3U url-tvg="http://${h}/xmltv.php"
#EXTINF:-1 tvg-id="kmgh.us" tvg-logo="http://${h}/logo-real.png" group-title="US Locals",KMGH ABC
http://${h}/live/${USER}/${PASS}/1.ts
#EXTINF:-1 tvg-id="kusa.us" group-title="US Locals",KUSA NBC
http://${h}/live/${USER}/${PASS}/2.ts
#EXTINF:-1 tvg-id="bbc.uk" tvg-logo="http://${h}/no-such-logo.png" group-title="UK | News",BBC News
http://${h}/live/${USER}/${PASS}/3.ts
#EXTINF:-1 group-title="US Locals",KMGH ABC ˢᴰ
http://${h}/live/${USER}/${PASS}/4.ts
`);
    } else if (p === '/hostile.m3u' || p === '/xmltv-hostile.php') {
      // for the browser injection test: every text the provider sends tries to become markup or an action
      const h = req.headers.host, X = HOSTILE;
      if (p === '/hostile.m3u') {
        res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
        res.end(`#EXTM3U url-tvg="http://${h}/xmltv-hostile.php"
#EXTINF:-1 tvg-id="ev1.us" tvg-logo="javascript:alert(1)" group-title="US ${X}|Locals",Evil One ${X}
http://${h}/live/${USER}/${PASS}/1.ts
#EXTINF:-1 tvg-id="ev1.us" group-title="US ${X}|Locals",Evil One ${X} ᴴᴰ
http://${h}/live/${USER}/${PASS}/4.ts
#EXTINF:-1 tvg-id="ev2${X}" tvg-logo="http://${h}/logo.png?${encodeURIComponent(X)}" group-title="Kids ${X}",Evil Two ${X}
http://${h}/live/${USER}/${PASS}/2.ts
`);
      } else {
        const now = Date.now(), t = ms => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
        const x = X.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(`<?xml version="1.0"?><tv>
<programme start="${t(now - 1800e3)}" stop="${t(now + 1800e3)}" channel="ev1.us"><title>Now ${x}</title><desc>About ${x}</desc></programme>
<programme start="${t(now + 1800e3)}" stop="${t(now + 3600e3)}" channel="ev1.us"><title>Next ${x}</title><desc>Later ${x}</desc></programme>
</tv>`);
      }
    } else if (p === '/browser-hls.m3u') {
      // for the browser video test: real video as HLS (tests/fixtures/hls) and as live MPEG-TS (tests/fixtures/ts)
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      res.end(`#EXTM3U\n#EXTINF:-1 group-title="Test",Test pattern HLS\nhttp://${req.headers.host}/vid/index.m3u8\n` +
        `#EXTINF:-1 group-title="Test",Test pattern TS\nhttp://${req.headers.host}/vid/live.ts\n`);
    } else if (p === '/vid/live.ts') {
      // 16 s of the test pattern sent at once, then the connection stays open like a live channel.
      // The player has mpegts.js gather 1 MB before decoding (a real channel fills that in seconds), so pad
      // with 1 MB of MPEG-TS null packets (PID 0x1FFF), which decoders skip.
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      open.add(res);
      const nullPkt = Buffer.alloc(188, 0xff); nullPkt[0] = 0x47; nullPkt[1] = 0x1f; nullPkt[2] = 0xff; nullPkt[3] = 0x10;
      res.write(require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'ts', 'live.ts')));
      res.write(Buffer.concat(Array(5600).fill(nullPkt)));
      res.on('close', () => open.delete(res));
    } else if (p === '/vid/ac3.ts') {
      // a channel with Dolby Digital (AC-3) sound, like the NBC locals: H.264 + AC-3 (tests/fixtures/ts/ac3.ts), held open
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      open.add(res);
      res.write(require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'ts', 'ac3.ts')));
      res.on('close', () => open.delete(res));
    } else if (p === '/vid/index.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.0,\nseg0.ts\n#EXTINF:2.0,\nseg1.ts\n#EXT-X-ENDLIST\n');
    } else if (/^\/vid\/seg[01]\.ts$/.test(p)) {
      // 2 s of a 160x90 test pattern with silent audio, H.264 + AAC (made with ffmpeg testsrc)
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      res.end(require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'hls', p.slice(5))));
    } else if (p === '/player_api.php' && u.searchParams.get('action') === 'get_short_epg') {
      // Xtream short guide (series tests): "Daily Pattern" on now, a repeat, a new episode, one marked ᴺᵉʷ (raised letters) and one (New),
      // and a different show. Titles and descriptions are base64, times in seconds, as providers send them.
      const t = Math.floor(Date.now() / 1000), b = x => Buffer.from(x).toString('base64');
      const show = (title, from, to, desc) => ({ title: b(title), description: b(desc), start_timestamp: String(t + from), stop_timestamp: String(t + to) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ epg_listings: [
        show('Daily Pattern', -600, 1200, 'Episode one'), show('Other Show', 1200, 2400, 'Not this'),
        show('Daily Pattern', 2400, 4200, 'Episode one'), show('Daily Pattern ᴺᵉʷ', 5400, 7200, 'Episode two'),
        show('Daily Pattern (New)', 9000, 10800, 'Episode three'), show('Daily Pattern', 200000, 201800, 'Too far ahead'),
      ] }));
    } else if (p === '/player_api.php' && u.searchParams.get('action') === 'echo') {
      // account info as a real panel sends it: the login comes back in the answer
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ user_info: { username: u.searchParams.get('username'), password: u.searchParams.get('password'), auth: 1 } }));
    } else if (p === '/player_api.php') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ user_info: { auth: 1 } }));
    } else if (p === '/evil.html') {
      // a provider link that answers with a web page (security test: never served as one)
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<script>fetch("/settings")</script>');
    } else if (p === '/xmltv-junk.php') {
      // a guide of unclosed shows (security test: the reader must not freeze)
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end('<tv>' + '<programme>'.repeat(80000));
    } else if (p === '/hls/cdn.m3u8') {
      // a playlist whose piece sits on another host (a CDN), with the login in its path
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end(`#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${u.searchParams.get('cdn')}/hlsr/tok9/${USER}/${PASS}/1/seg.ts\n`);
    } else if (p === '/elsewhere.m3u') {
      // a list whose channel sits on another host name (localhost instead of 127.0.0.1): PROVIDER_HOSTS=auto test
      const port = req.headers.host.split(':')[1];
      res.writeHead(200, { 'Content-Type': 'application/x-mpegurl' });
      res.end(`#EXTM3U\n#EXTINF:-1 group-title="US Locals",KMGH ABC\nhttp://localhost:${port}/live/${USER}/${PASS}/1.ts\n`);
    } else if (p === '/xmltv-big.php') {
      // a big guide (~80 MB, sent in pieces): what's kept must not hold the whole download in memory
      const now = Date.now(), t = ms => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
      const pad = 'Lorem ipsum dolor sit amet. '.repeat(150);
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.write('<?xml version="1.0"?><tv>');
      let i = 0;
      const more = () => {
        let ok = true;
        while (ok && i < 20000) {
          ok = res.write(`<programme start="${t(now + (i % 40) * 1800e3)}" stop="${t(now + (i % 40 + 1) * 1800e3)}" channel="channel-number-${i % 500}.example"><title>The evening show, part ${i}</title><desc>${pad}</desc></programme>\n`);
          i++;
        }
        if (i >= 20000) res.end('</tv>'); else res.once('drain', more);
      };
      more();
    } else if (p === '/hls/bad.m3u8') {
      // a playlist with a link that isn't one (security test: the recorder must not crash)
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://[bad\n');
    } else if (p === '/xmltv.php' || p === '/xmltv-odd.php') {
      const now = Date.now();
      const t = ms => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<?xml version="1.0"?><tv>
<programme start="${t(now - 1800e3)}" stop="${t(now + 1800e3)}" channel="kmgh.us"><title>News &amp; Weather</title></programme>
<programme start="${t(now + 1800e3)}" stop="${t(now + 3600e3)}" channel="kmgh.us"><title><![CDATA[Later Show]]></title><desc lang="en">Tonight: the &amp; sign,
  and a new line.</desc></programme>
<programme start="${t(now - 90 * 3600e3)}" stop="${t(now - 89 * 3600e3)}" channel="kmgh.us"><title>Old</title></programme>
${p === '/xmltv-odd.php' ? `<programme start="${t(now)}" stop="${t(now + 3600e3)}" channel="__proto__"><title>Odd id</title></programme>` : ''}
</tv>`);
    } else if (/^\/live\/.*\/404\.ts$/.test(p)) {
      res.writeHead(404); res.end();   // a channel copy that is off (the player switches to another copy)
    } else if (p.startsWith('/live/')) {
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      open.add(res);
      const iv = setInterval(() => res.write(Buffer.alloc(188 * 7, 0x47)), 20);
      res.on('close', () => { clearInterval(iv); open.delete(res); });
    } else if (p === '/hls/index.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nseg1.ts?token=abc\n');
    } else if (p === '/hls/huge.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n' + '#EXTINF:4,\nseg1.ts\n'.repeat(200000));
    } else if (p === '/hls/seg1.ts') {
      res.writeHead(200, { 'Content-Type': 'video/mp2t' }); res.end(Buffer.alloc(188, 0x47));
    } else if (p === '/xmltv-cut.php') {
      // starts a guide, then the connection drops
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.write('<?xml version="1.0"?><tv><programme start="2026');
      setTimeout(() => res.destroy(), 50);
    } else if (p === '/logo.png' || p === '/logo.bin') {
      // a PNG; /logo.bin sends it with no useful type, as many logo hosts do
      res.writeHead(200, { 'Content-Type': p === '/logo.png' ? 'image/png' : 'application/octet-stream' });
      res.end(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]));
    } else if (p === '/logo-real.png') {
      // a real 1x1 PNG the browser can draw (browser test: KMGH's logo)
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    } else if (p === '/logo.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    } else if (p === '/logo-fake.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' }); res.end('<html><script>alert(1)</script></html>');
    } else if (p === '/logo-huge.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(2 * 1024 * 1024)]));
    } else if (p === '/redirect') {
      res.writeHead(302, { Location: '/get.php' }); res.end();
    } else if (p === '/slow') {
      // never answers: for cancellation tests
      open.add(res); res.on('close', () => open.delete(res));
    } else { res.writeHead(404); res.end(); }
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => {
    srv.base = `http://127.0.0.1:${srv.address().port}`;
    srv.open = open;
    r(srv);
  }));
}

function tempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'crumbelton-test-'));
}

// Start the proxy on a random port. env: extra environment variables (set before require).
async function loadProxy(env = {}) {
  Object.assign(process.env, { ALLOW_PRIVATE: '1', DATA_DIR: tempDataDir() }, env);
  const mod = require('../server.js');
  await new Promise(r => mod.server.listen(0, '127.0.0.1', r));
  mod.base = `http://127.0.0.1:${mod.server.address().port}`;
  return mod;
}

const q = s => encodeURIComponent(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Wait until check() returns something truthy (checked every 20 ms, up to 5 s), then return its last value.
// Use this instead of a fixed sleep: a busy machine (all test files run at once) can be slower than any guess.
// Waits until check() gives something truthy and returns it; fails the test if it doesn't come in time
// (it used to return false, so a bare `await waitFor(...)` passed whatever happened)
async function waitFor(check, ms = 5000) {
  const end = Date.now() + ms;
  let v = await check();
  while (!v && Date.now() < end) { await sleep(20); v = await check(); }
  if (!v) throw new Error(`waitFor: not true after ${ms} ms: ${String(check).slice(0, 160)}`);
  return v;
}

// The player's whole script, in the order the page runs it: the files its <script src="/player/js/…"> tags name
// (read from disk) and any inline <script> block. html: the page as served, or player.html from disk.
function playerScript(html = fs.readFileSync(path.join(__dirname, '..', 'player.html'), 'utf8')) {
  const parts = [], files = [], inline = [];
  for (const m of html.matchAll(/<script src="\/(player\/js\/[a-z0-9.-]+\.js)"><\/script>|<script>([\s\S]*?)<\/script>/g)) {
    if (m[1]) { files.push(m[1]); parts.push(fs.readFileSync(path.join(__dirname, '..', m[1]), 'utf8')); }
    else { inline.push(m[2]); parts.push(m[2]); }
  }
  return { code: parts.join('\n'), files, inline };
}

// The proxy gives a browser a new sign-in cookie when it picks a profile, unlocks admin or opens a kid's
// screen: take it from the answer, the way a browser does (else keep the old one)
function follow(res, cookie) {
  const s = res.headers.getSetCookie().find(x => /crumbelton_auth=[^;]/.test(x));
  return s ? s.split(';')[0] : cookie;
}
module.exports = { follow, fakeProvider, loadProxy, tempDataDir, playerScript, USER, PASS, HOSTILE, q, sleep, waitFor };
