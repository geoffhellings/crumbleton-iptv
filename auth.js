// Sign-in: who the visitor is (behind a trusted reverse proxy), the house PIN page, wrong-PIN lockout.
// createAuth({ pin, trustProxy, trustedProxies, signinHeader, sessions, isCrossSite, log, logErr }).
'use strict';
const dns = require('dns');
const crypto = require('crypto');

// The same PIN? (compared without leaking how much of it matched)
function samePin(given, real) {
  const a = Buffer.from(crypto.createHash('sha256').update(given).digest('hex'));
  const b = Buffer.from(crypto.createHash('sha256').update(real).digest('hex'));
  return crypto.timingSafeEqual(a, b);
}

function createAuth({ pin: PIN, trustProxy: TRUST_PROXY, trustedProxies: TRUSTED_PROXIES, signinHeader: SIGNIN_HEADER = '', sessions, isCrossSite, log, logErr }) {
  const { sessionOf, newSession, getCookie, AUTH_COOKIE, HOST_COOKIE, SESSION_MAX_AGE } = sessions;
  let trustedAddrs = new Set(TRUSTED_PROXIES.filter(x => /^[\d.]+$|:/.test(x)));
  function refreshTrusted() {
    const names = TRUSTED_PROXIES.filter(x => !/^[\d.]+$|:/.test(x));
    if (!names.length) return;
    Promise.all(names.map(n => dns.promises.lookup(n, { all: true }).then(l => l.map(a => a.address), () => [])))
      .then(lists => { trustedAddrs = new Set([...TRUSTED_PROXIES.filter(x => /^[\d.]+$|:/.test(x)), ...lists.flat()]); });
  }
  if (TRUSTED_PROXIES.length) { refreshTrusted(); setInterval(refreshTrusted, 60 * 1000).unref(); }
  function fromTrustedProxy(req) {
    if (!TRUST_PROXY) return false;
    const a = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    return trustedAddrs.has(a);   // only the proxies named in TRUSTED_PROXIES (start() refuses TRUST_PROXY without them)
  }

  // Signed in by the proxy in front (Google through oauth2-proxy)? Only a TRUSTED_PROXIES address is believed, and only
  // a header that looks like an account. Traefik's forwardAuth replaces any copy the visitor sent (authResponseHeaders).
  function proxySignedIn(req) {
    if (!SIGNIN_HEADER || !fromTrustedProxy(req)) return false;
    const v = req.headers[SIGNIN_HEADER];
    return typeof v === 'string' && v.length <= 320 && /^[^\s@,]+@[^\s@,]+$/.test(v.trim());
  }

  function isHttps(req) {
    return !!req.socket.encrypted ||
      (fromTrustedProxy(req) && req.headers['x-forwarded-proto'] === 'https');
  }
  function authCookie(req, value, maxAgeSec) {
    return isHttps(req) ? `${HOST_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}; Secure`
      : `${AUTH_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
  }
  // The cookie to set, and over HTTPS the old name cleared (browsers signed in before the rename)
  function authCookies(req, value, maxAgeSec) {
    const out = [authCookie(req, value, maxAgeSec)];
    if (isHttps(req) && getCookie(req, AUTH_COOKIE)) out.push(`${AUTH_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure`);
    return out;
  }


  // Wrong PINs: 5 from one address → that address waits 10 minutes, then 30, 90… (up to a day) each time it
  // happens again within a day. 50 from anywhere in 10 minutes → the sign-in page pauses for a few minutes
  // (screens already signed in can still pick profiles and unlock: their own address limit applies).
  const FAIL_WINDOW = 10 * 60 * 1000, FAIL_MEMORY = 24 * 3600 * 1000;
  const failures = new Map();   // ip → { count, until, level, last }
  let recentFailures = [];      // times of all wrong PINs in the window
  function clientIp(req) {
    const sock = req.socket.remoteAddress || '?';
    // Behind a trusted reverse proxy every request comes from the proxy: use the address it reports
    if (fromTrustedProxy(req)) {
      const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
      if (xff.length) return xff[xff.length - 1];
    }
    return sock;
  }
  function pruneFailures() {
    const now = Date.now();
    recentFailures = recentFailures.filter(t => now - t < FAIL_WINDOW);
    for (const [ip, f] of failures) if (now - f.last > FAIL_MEMORY && f.until <= now) failures.delete(ip);
    while (failures.size > 5000) failures.delete(failures.keys().next().value);
  }
  function lockoutReason(req) {
    pruneFailures();
    if (!sessionOf(req) && recentFailures.length >= 50) return 'Too many wrong PINs. Sign-in is paused for a few minutes.';
    const f = failures.get(clientIp(req));
    if (f && f.until > Date.now()) return `Too many wrong PINs. Try again in ${Math.ceil((f.until - Date.now()) / 60000)} minutes.`;
    return '';
  }
  function noteFailure(req) {
    const ip = clientIp(req), now = Date.now();
    recentFailures.push(now);
    let f = failures.get(ip);
    if (!f) failures.set(ip, f = { count: 0, until: 0, level: 0, last: now });
    f.last = now; f.count++;
    if (f.count >= 5) { f.until = now + FAIL_WINDOW * 3 ** Math.min(f.level, 4); f.level++; f.count = 0; }
    pruneFailures();
  }
  // A right PIN: the count starts again (the waits stay longer for a day: guessing between right PINs doesn't pay)
  function pinOk(req) { const f = failures.get(clientIp(req)); if (f) f.count = 0; }
  const htmlEsc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // The sign-in page: the house PIN, once per browser. Profiles are picked in the player after that
  // ("Who's watching?"), so nobody on the network gets in by picking a profile without a PIN.
  function loginPage(msg) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>CRUMBELTON · Sign in</title>
  <link rel="stylesheet" href="/vendor/fonts/fonts.css">
  <link rel="icon" href="/icons/icon.svg?v=20" type="image/svg+xml">
  <style>
    * { box-sizing:border-box; }
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px 16px;
           background:#080a0e radial-gradient(ellipse 60% 45% at 50% -5%, rgba(79,142,247,0.16), transparent 70%) no-repeat;
           color:#e8eaf0; font-family:'DM Sans', system-ui, sans-serif; -webkit-font-smoothing:antialiased; }
    form { width:min(380px, 100%); padding:36px 32px 28px; border-radius:20px; background:rgba(18,22,31,0.88);
           border:1px solid rgba(255,255,255,0.07); box-shadow:0 30px 80px rgba(0,0,0,0.55); }
    h1 { font-family:'Syne', 'DM Sans', sans-serif; font-size:24px; font-weight:800; letter-spacing:-0.02em; margin:0 0 6px; white-space:nowrap; }
    h1 span { color:#4f8ef7; }
    h1 { display:flex; align-items:center; } h1 .logo-mark { height:1.3em; width:auto; margin-right:.4em; }
    p { color:#a3abc0; font-size:14px; margin:0 0 22px; }
    label { display:block; font-size:12.5px; font-weight:500; color:#a3abc0; margin-bottom:7px; }
    input { width:100%; font:inherit; font-size:22px; letter-spacing:6px; text-align:center; padding:12px;
            background:#0d1018; color:#fff; border:1px solid #2a3347; border-radius:12px; outline:none; }
    input:focus { border-color:#4f8ef7; box-shadow:0 0 0 3px rgba(79,142,247,0.18); }
    button { width:100%; margin-top:16px; padding:14px; font:inherit; font-size:15px; font-weight:700; background:#4f8ef7;
             color:#fff; border:0; border-radius:12px; cursor:pointer; }
    button:hover { filter:brightness(1.08); box-shadow:0 8px 24px rgba(79,142,247,0.3); }
    .err { color:#f7687a; font-size:13.5px; margin-top:14px; min-height:18px; text-align:center; }
  </style></head><body>
  <form method="POST" action="/login">
    <h1><img class="logo-mark" src="/icons/mark.svg?v=20" alt="">CRUMBE<span>LTON</span></h1>
    <p>Enter the house PIN to watch on this screen.</p>
    <label for="pin">PIN</label>
    <input id="pin" name="pin" type="password" autocomplete="current-password" autofocus required>
    <button type="submit">Unlock</button>
    <div class="err" role="alert">${msg || ''}</div>
  </form></body></html>`;
  }
  const LOGIN_CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
  function handleLogin(req, res) {
    res.setHeader('Content-Security-Policy', LOGIN_CSP);
    const page = (code, msg, view) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(loginPage(msg, view)); };
    if (req.method === 'GET') {
      if (sessionOf(req)) { res.writeHead(303, { Location: '/player' }); res.end(); return; }   // already in
      if (proxySignedIn(req)) {   // signed in with Google already: no house PIN, straight to "Who's watching?"
        // Back from Google's sign-in the whole redirect chain counts as another site's, so the browser leaves the
        // SameSite=Strict cookie off (a session it has looks missing, a new one wouldn't stick: an endless loop).
        // One hop started by this page itself makes it a same-site visit again; then look for a session as usual.
        const site = req.headers['sec-fetch-site'];
        if (site !== 'same-origin' && site !== 'none') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('<!DOCTYPE html><meta charset="utf-8"><meta name="color-scheme" content="dark"><meta http-equiv="refresh" content="0;url=/login"><title>CRUMBELTON</title>');
          return;
        }
        // which account the proxy in front signed in, for an audit of who came in (security review 2026-12-18, F16;
        // proxySignedIn checked it is one plain address)
        log('[LOGIN] signed in by the proxy in front as', String(req.headers[SIGNIN_HEADER]).trim(), 'from', clientIp(req));
        res.writeHead(303, { Location: '/player', 'Cache-Control': 'no-store', 'Set-Cookie': authCookies(req, newSession(), SESSION_MAX_AGE / 1000) });
        res.end();
        return;
      }
      return page(200, '');
    }
    if (isCrossSite(req)) { res.writeHead(403); res.end('Forbidden'); return; }
    const locked = lockoutReason(req);
    if (locked) {
      res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginPage(locked));
      return;
    }
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      const form = new URLSearchParams(body), pin = form.get('pin') || '';
      if (samePin(pin, PIN)) {
        pinOk(req);
        log('[LOGIN] PIN accepted from', clientIp(req));
        res.writeHead(303, {
          Location: '/player',
          'Set-Cookie': authCookies(req, newSession(), SESSION_MAX_AGE / 1000),
        });
        res.end();
      } else {
        noteFailure(req);
        logErr('[LOGIN] wrong PIN from', clientIp(req));
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(loginPage('Wrong PIN.'));
      }
    });
  }

  return { fromTrustedProxy, proxySignedIn, isHttps, authCookie, authCookies, clientIp, lockoutReason, noteFailure, pinOk, loginPage, handleLogin, LOGIN_CSP };
}

module.exports = { createAuth, samePin };
