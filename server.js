/**
 * CRUMBELTON - Local Proxy Server (version: see VERSION below)
 * Relays IPTV playlists and streams for the player (the browser can't fetch most
 * providers directly because of CORS). The player demuxes MPEG-TS with mpegts.js.
 *
 * Security:
 *  - Only the player page served by this proxy may use it (cross-site requests are
 *    refused, and no CORS headers are sent), so other websites can't use it.
 *  - It refuses to fetch private / local network addresses (router, NAS, etc).
 *    Set ALLOW_PRIVATE=1 to allow them (e.g. a provider on your own LAN).
 *  - Provider usernames/passwords are masked in the log.
 *
 * Settings (environment variables):
 *  PORT           default 3000
 *  HOST           default 127.0.0.1 (this PC only). Use 0.0.0.0 in Docker / on a server.
 *  ALLOW_PRIVATE  default 0
 *  PIN            optional. When set, the player asks for this PIN once per browser
 *                 (remembered 90 days). Strongly recommended on a server / in Docker.
 *  MAX_STREAMS    optional default for how many streams one provider account may play at
 *                 once (0 = no limit). Each saved profile in the player sets its own number,
 *                 which wins over this. Counted across every browser/TV using this proxy.
 *  DATA_DIR       where shared settings are saved (default ./data). Favourites, home city,
 *                 hidden categories, recent channels and sort order sync between screens.
 *                 Saved profiles (with provider passwords) sync only when PIN is set.
 */

const http = require('http');
const https = require('https');
const path = require('path');
const fs = require('fs');
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');
const zlib = require('zlib');
const { PassThrough } = require('stream');
const { uploadIdOf } = require('./uploads');

const config = require('./config').readConfig(process.env, __dirname);
const { PORT, HOST, ALLOW_PRIVATE, PIN, ADMIN_PIN, MAX_STREAMS, DATA_DIR, SETTINGS_FILE, SESSIONS_FILE, KEY_FILE,
  RECORD_DIR, RECORD_MIN_FREE_GB, TRUST_PROXY, TRUSTED_PROXIES, ALLOWED_HOSTS, ADMIN_MS, TUNER_PORT, TUNER_HOST, TUNER_CLIENTS } = config;
const PLAYER_FILE = path.join(__dirname, 'player.html');
const VERSION = 25;   // keep package.json "version" in step (a test checks)
const providers = require('./providers').createProviders({ setting: config.PROVIDER_HOSTS, host: HOST, dataDir: DATA_DIR,
  savedLogins: () => savedLogins(), log: (...a) => log(...a), logErr: (...a) => logErr(...a), writePrivate: (...a) => writePrivate(...a) });
const { knownProviderLink, learnHost, learnFromText } = providers;


const { redact, log, logErr } = require('./log');
// Dolby Digital sound (soundfix.js, docs/design/nbc-sound.md): with SOUND_FIX=auto, ffmpeg converts it to AAC for
// screens that can't play it (the player asks with aac=1) and for recordings. Off: streams pass through as always.
const soundFix = require('./soundfix').createSoundFix({ mode: config.SOUND_FIX, log: (...a) => log(...a), logErr: (...a) => logErr(...a) });
// Stream sharing (channelhub.js, ROADMAP stage 4): screens' rewind sessions and recordings on the same channel read
// one provider connection, which counts as one stream. SHARE_STREAMS=off: each opens its own, as before.
const hub = config.SHARE_STREAMS === 'off' ? null : require('./channelhub').createChannelHub({
  fetchRemote: (...a) => fetchRemote(...a), wrap: (r, aac) => soundFix.wrap(r, aac), converts: () => soundFix.status().mode === 'auto',
  log: (...a) => log(...a), logErr: (...a) => logErr(...a) });
const openShared = hub ? (url, aac, onRes, onErr, tag) => hub.open(url, aac, onRes, onErr, tag) : null;

// ── Private files: owner-only, and the provider login sealed (vault.js, AES-256-GCM) ──
// The key: DATA_KEY, or the key file (KEY_FILE; default next to the data, Docker keeps it in its own volume)
let vault;
try {
  const k = require('./vault').loadKey({ env: config.DATA_KEY, file: KEY_FILE, log });
  vault = require('./vault').createVault(k.key);
} catch (e) {
  console.error('\n  NOT STARTED: the data key can’t be used: ' + e.message + '\n');
  process.exit(1);
}
try { fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 }); fs.chmodSync(DATA_DIR, 0o700); } catch (e) {}
const { lockDown, writePrivate } = require('./files');
const lockDownAll = () => require('./files').lockDownAll(DATA_DIR);

const { isPrivateIP, ipv6Groups, looksLikeText } = require('./upstream');
const upstream = require('./upstream').createUpstream({ allowPrivate: ALLOW_PRIVATE, providers, log, logErr });
// Uploaded M3U playlists (uploads.js): kept sealed in DATA_DIR/playlists; a saved login's link "upload:<id>" names one
const uploads = require('./uploads').createUploads({ dir: path.join(DATA_DIR, 'playlists'), vault, writePrivate, log, logErr });
/**
 * Every request to the provider goes through here (upstream.js checks the host, the address and redirects). An
 * uploaded playlist's link "upload:<id>" is answered from the file instead, as if a provider had sent it, so
 * /playlist, parental controls and the Plex tuner read it like any channel list. Same interface as upstream's.
 */
function fetchRemote(targetUrl, onResponse, onError, ...rest) {
  if (!uploadIdOf(targetUrl)) return upstream.fetchRemote(targetUrl, onResponse, onError, ...rest);
  const ctl = { cancelled: false, body: null, cancel() { ctl.cancelled = true; if (ctl.body) ctl.body.destroy(); } };
  uploads.read(targetUrl).then(text => {
    if (ctl.cancelled) return;
    const body = ctl.body = new PassThrough();
    body.statusCode = 200;
    body.headers = { 'content-type': 'audio/x-mpegurl' };
    const buf = Buffer.from(text, 'utf8');
    for (let i = 0; i < buf.length; i += 64 * 1024) body.write(buf.subarray(i, i + 64 * 1024));
    body.end();
    onResponse(body, targetUrl);
  }, err => { if (!ctl.cancelled) onError(err); });
  return ctl;
}

function parseQS(reqUrl) {
  const u = new URL(reqUrl, 'http://x');
  const query = Object.fromEntries(u.searchParams);
  if (typeof query.url === 'string') query.url = realLinks(query.url);   // stand-ins → the real login
  return { pathname: u.pathname, query };
}

// Older cached playlists may hold links already wrapped by this proxy
function unwrapProxy(url) {
  for (let i = 0; i < 3 && url; i++) {
    try {
      const u = new URL(url, 'http://x');
      if (u.pathname === '/stream' && u.searchParams.get('url') &&
          (url.startsWith('/') || ['localhost', '127.0.0.1'].includes(u.hostname))) {
        url = u.searchParams.get('url');
        continue;
      }
    } catch (e) {}
    break;
  }
  return url;
}

// Without a PIN only this PC may use the proxy, so the Host header must be a local name.
// This also stops "DNS rebinding": a website pointing its own name at 127.0.0.1 so that,
// from your browser, it looks like the same site as the proxy.
function hostAllowed(req) {
  if (PIN) return true;   // with a PIN a rebinding site never has the sign-in cookie
  let h = String(req.headers.host || '').toLowerCase();
  h = h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0];
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || ALLOWED_HOSTS.includes(h);
}

// Refuse requests made by other websites
function isCrossSite(req) {
  const site = req.headers['sec-fetch-site'];
  // same-site: another *.example.com app. It shares the cookie, so it gets nothing either
  if (site === 'cross-site' || site === 'same-site') return true;
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    try { if (new URL(origin).host !== req.headers.host) return true; }
    catch (e) { return true; }
  }
  return false;
}

// ── Outside fetches for the page (channel lists, account info): a few at a time, within a memory budget ──
// Each sign-in gets up to 4 at once and the proxy 8 in all; more wait their turn (up to 50 waiting, then 429).
// Text held whole (account info, up to 10 MB each) counts against 64 MB in all; past that the request is refused.
const FETCH_EACH = 4, FETCH_ALL = 8, FETCH_QUEUE = 50, TEXT_BUDGET = 64 * 1024 * 1024;
let fetchesAll = 0, textHeld = 0;
const fetchesBy = new Map(), fetchQueue = [];
function withFetchSlot(req, res, run) {
  const who = ownerOf(req) || clientIp(req);
  const free = () => fetchesAll < FETCH_ALL && (fetchesBy.get(who) || 0) < FETCH_EACH;
  const start = () => {
    fetchesAll++; fetchesBy.set(who, (fetchesBy.get(who) || 0) + 1);
    let done = false;
    res.on('close', () => {
      if (done) return;
      done = true; fetchesAll--;
      const n = fetchesBy.get(who) - 1;
      if (n > 0) fetchesBy.set(who, n); else fetchesBy.delete(who);
      const i = fetchQueue.findIndex(q => q.free());
      if (i >= 0) fetchQueue.splice(i, 1)[0].start();
    });
    run();
  };
  if (free()) return start();
  if (fetchQueue.length >= FETCH_QUEUE) { res.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': '5' }); res.end('The proxy is busy: try again in a moment'); return; }
  const entry = { free, start };
  fetchQueue.push(entry);
  res.on('close', () => { const i = fetchQueue.indexOf(entry); if (i >= 0) fetchQueue.splice(i, 1); });
}

// A channel list, passed on line by line as it arrives (never held whole): each line's login becomes its
// stand-ins on the way. maxBytes still ends one that goes on and on.
function relayLines(res, targetUrl, contentType, maxBytes, standIns, how = {}) {
  // a list from a provider's own host (or one an admin chose): the hosts its links point to become known
  let learn = !!how.admin || !!uploadIdOf(targetUrl);   // an uploaded list came from an admin
  try { learn = learn || knownProviderLink(new URL(targetUrl)); } catch (e) {}
  const h = fetchRemote(targetUrl, (remote) => {
    if (remote.statusCode >= 400) {
      remote.resume();
      res.writeHead(remote.statusCode, { 'Content-Type': 'text/plain' });
      res.end(`Provider returned HTTP ${remote.statusCode}`);
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    let size = 0, rest = '';
    remote.setEncoding('utf8');
    remote.on('data', c => {
      size += Buffer.byteLength(c);
      if (size > maxBytes) { remote.destroy(); res.destroy(); return; }
      const text = rest + c, cut = text.lastIndexOf('\n') + 1;
      rest = text.slice(cut);
      if (rest.length > 1024 * 1024) { remote.destroy(); res.destroy(); return; }   // a "line" of a megabyte isn't a playlist
      if (cut && learn) learnFromText(text.slice(0, cut));
      if (cut) learnFrom(targetUrl, text.slice(0, cut));   // accounts in a saved M3U link's channels get stand-ins first (F2)
      if (cut && !res.write(standIns ? standInText(text.slice(0, cut)) : text.slice(0, cut))) { remote.pause(); res.once('drain', () => remote.resume()); }
    });
    remote.on('end', () => { if (rest && learn) learnFromText(rest); if (rest) learnFrom(targetUrl, rest); res.end(rest ? (standIns ? standInText(rest) : rest) : undefined); });
    remote.on('error', () => res.destroy());
  }, (err) => {
    logErr('[FETCH ERROR]', err.message);
    if (!res.headersSent) { res.writeHead(502); res.end(err.message); }
  }, 0, null, how);
  res.on('close', () => { if (!res.writableFinished) h.cancel(); });
}

// Fetch a text resource fully (account info): counted against TEXT_BUDGET while it's held
function relayText(res, targetUrl, contentType, maxBytes, standIns, how = {}) {
  let held = 0;
  const hold = n => { held += n; textHeld += n; };
  res.on('close', () => { textHeld -= held; held = 0; });
  const h = fetchRemote(targetUrl, (remote) => {
    if (remote.statusCode >= 400) {
      remote.resume();
      res.writeHead(remote.statusCode, { 'Content-Type': 'text/plain' });
      res.end(`Provider returned HTTP ${remote.statusCode}`);
      return;
    }
    const chunks = []; let size = 0;
    remote.on('data', c => {
      size += c.length;
      if (size > maxBytes) { remote.destroy(); if (!res.headersSent) { res.writeHead(413); res.end('Too large'); } return; }
      if (textHeld + c.length > TEXT_BUDGET) { remote.destroy(); logErr('[FETCH] memory budget reached: refused one'); if (!res.headersSent) { res.writeHead(503, { 'Retry-After': '5' }); res.end('The proxy is busy: try again in a moment'); } return; }
      hold(c.length);
      chunks.push(c);
    });
    remote.on('end', () => {
      if (res.headersSent) return;
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
      res.end(standIns ? standInText(Buffer.concat(chunks).toString('utf8')) : Buffer.concat(chunks));
    });
    remote.on('error', err => { if (!res.headersSent) { res.writeHead(502); res.end(err.message); } });
  }, (err) => {
    logErr('[FETCH ERROR]', err.message);
    if (!res.headersSent) { res.writeHead(502); res.end(err.message); }
  }, 0, null, how);
  res.on('close', () => { if (!res.writableFinished) h.cancel(); });
}

// ── Optional PIN sign-in ──
// Each browser that enters the PIN gets its own random session token (cookie). Only a hash of
// each token is kept (data/sessions.json), so the file can't be used to sign in. "Lock this
// browser" ends that browser's session. Changing the PIN ends every session.
const sessionStore = require('./sessions').createSessions({ pin: PIN, adminPin: ADMIN_PIN, file: SESSIONS_FILE, log, logErr,
  authCookies: (...a) => auth.authCookies(...a) });
const { sessions, AUTH_COOKIE, HOST_COOKIE, SESSION_MAX_AGE, tokenOf, getCookie, sessionOf, newSession, endSession,
  rotateSession, isSignedIn, ownerOf, ownsPlay, saveSessions, hashToken } = sessionStore;
const { samePin } = require('./auth');
const auth = require('./auth').createAuth({ pin: PIN, trustProxy: TRUST_PROXY, trustedProxies: TRUSTED_PROXIES, signinHeader: config.SIGNIN_HEADER, sessions: sessionStore,
  isCrossSite: (...a) => isCrossSite(...a), log, logErr });
const { fromTrustedProxy, isHttps, authCookie, authCookies, clientIp, lockoutReason, noteFailure, pinOk, handleLogin } = auth;

// May change what every screen shares: stream limits, saved logins, the recordings storage limit.
// An admin; or, when there is a PIN but no ADMIN_PIN and no admin profile, anyone signed in (there is no admin to ask).
function canManage(req) { return isAdmin(req) || !!(PIN && !ADMIN_PIN && !people.hasAdmin()); }

// ── Viewing profiles (people.js): which person this browser is, kept in its session ──
const people = require('./people').createPeople({ dataDir: DATA_DIR, logErr: (...a) => logErr(...a) });
function personOf(req) {
  if (!people.any()) return '';
  const sess = sessionOf(req);
  return sess && sess.person && people.get(sess.person) ? sess.person : '';
}
// Kept per person once there are profiles (before that, one shared copy as always). Saved logins stay shared.
// ── Parental controls (kids.js): a kid's profile plays only channels in its allowed categories ──
const kidGuard = require('./kids').createKidGuard({ fetchRemote: (...a) => fetchRemote(...a), log: (...a) => log(...a), logErr: (...a) => logErr(...a),
  savedLogins: () => savedLogins() });
const KID_OVERRIDE_MS = 4 * 3600 * 1000;   // an adult's PIN opens everything for a sitting; the page ends it when it closes
// The kid's profile this request is limited by, or null (not a kid, or an adult opened everything)
// The kid's profile this screen is held to, override or not: its person if that's a kid, or the kid it last
// was (leaving a kid's profile, or picking a grown-up's without a grown-up's PIN, doesn't lift the limits)
function kidProfileOf(req) { return kidProfileOfSession(sessionOf(req)); }
function kidProfileOfSession(sess) {
  if (!sess) return null;
  const pid = people.any() && sess.person && people.get(sess.person) ? sess.person : '', p = pid && people.get(pid);
  if (p && p.kids) return p;
  if (!sess.kid) return null;
  const k = people.get(sess.kid);
  if (k) return k.kids ? k : null;   // made a grown-up's profile since: no longer held
  return { id: sess.kid, name: 'a removed kid’s profile', kids: true, allow: [] };   // deleted: nothing plays
}
function kidOf(req) { return kidOfSession(sessionOf(req)); }
function kidOfSession(sess) {
  const p = kidProfileOfSession(sess);
  if (!p) return null;
  return sess && sess.override > Date.now() ? null : p;
}
// A kid's rules as one string: a change (categories, kid or not) means every allowed playback is checked again
const kidRules = p => p ? JSON.stringify([p.id, [...(p.allow || [])].sort(), [...(p.block || [])].sort()]) : '';
// sid → { rules, until }: an allowed channel's playback for this kid's profile and these rules (its HLS pieces
// need no new check while both stay the same)
const kidOkSids = new Map();
// Profiles or rules changed, an adult's "show all" ended, a screen switched: playbacks still open on a kid's
// screen are checked against what it may watch now, and stopped if they're no longer allowed
function recheckKidPlays() {
  const byId = new Map();
  for (const sess of sessions.values()) if (sess.id) byId.set(sess.id, sess);
  for (const [sid, p] of plays) {
    if (!p.screen || !p.link) continue;
    const kid = kidOfSession(byId.get(p.screen));
    if (!kid) continue;
    const rules = kidRules(kid);
    if (p.kidRules === rules) continue;
    kidGuard.allowed(kid, p.link).then(ok => {
      if (ok) { p.kidRules = rules; return; }
      log('[KIDS] stopped a channel no longer allowed for', kid.name);
      kidOkSids.delete(sid);
      plays.delete(sid);
      for (const r of p.conns) r.destroy();
    });
  }
}
setInterval(recheckKidPlays, 60 * 1000).unref();   // also catches an adult's "show all" running out
function kidMayPlay(req, link) { const p = kidOf(req); return p ? kidGuard.allowed(p, link) : Promise.resolve(true); }

// ── Streams allowed, per provider account (accountKey), kept by the proxy ──
// The player used to say how many streams it may use (max= on each channel request), so any screen could
// raise it. Now the number is kept here and set by an admin; a request's max= only seeds it the first time
// an admin's screen plays on that account. No stored number: MAX_STREAMS, else what the screen says.
const LIMITS_FILE = path.join(DATA_DIR, 'limits.json');
let streamLimits = {};
try {
  const d = JSON.parse(fs.readFileSync(LIMITS_FILE, 'utf8'));
  // keys written before usernames were hashed (host|username) become host|hash
  if (d && typeof d === 'object') for (const [k, v] of Object.entries(d)) streamLimits[/\|u[0-9a-f]{16}$/.test(k) ? k : k.replace(/\|(.*)$/, (m, u) => '|' + userTag(u))] = v;
  if (JSON.stringify(streamLimits) !== JSON.stringify(d)) setImmediate(saveLimits);   // write the hashed keys
} catch (e) {}
function saveLimits() {
  try { writePrivate(LIMITS_FILE, JSON.stringify(streamLimits)); }
  catch (e) { logErr('[LIMITS] could not save:', e.message); }
}
const cleanMax = n => Math.max(0, Math.min(20, Math.floor(Number(n) || 0)));
function streamsAllowed(req, key, asked) {
  if (Object.prototype.hasOwnProperty.call(streamLimits, key)) return streamLimits[key];
  if (asked === '' || asked === undefined) return MAX_STREAMS;
  if (canManage(req)) { streamLimits[key] = cleanMax(asked); saveLimits(); return streamLimits[key]; }
  return MAX_STREAMS || cleanMax(asked);
}

// Admin rights last an hour after a PIN proves them (the admin PIN, or an admin profile's own PIN when it is
// picked or unlocked); then the screen stays signed in as before, and asks for a PIN again to manage things.
// A screen remembers its person for 90 days, but not its admin rights.
function adminRole(sess) {
  if (!sess) return false;
  if (ADMIN_PIN && sess.admin) return true;
  const p = sess.person && people.get(sess.person);
  return !!(p && p.admin && p.pin);   // an admin profile without a PIN (made before the proxy had one) isn't admin
}
function adminLeft(sess) { return sess && adminRole(sess) && sess.adminAt ? Math.max(0, sess.adminAt + ADMIN_MS - Date.now()) : 0; }
function isAdmin(req) {
  if (!PIN) return true;   // no PIN: only this PC can reach the proxy
  return adminLeft(sessionOf(req)) > 0;
}
// POST /admin/unlock (pin=…) makes this browser an admin; POST /admin/lock undoes it.
// Wrong admin PINs count toward the same lockout as wrong sign-in PINs.
// ── Profiles: list, pick (with its PIN), leave, and (admins) add, change, delete ──
function handlePeople(req, res, pathname, query) {
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (pathname === '/people') {
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    return json(200, { list: people.list(), colors: people.COLORS, me: personOf(req) || null, manage: canManage(req) });
  }
  if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
  res.on('finish', recheckKidPlays);   // a profile, its rules or this screen changed: open playbacks are checked again
  const id = typeof query.id === 'string' && /^[0-9a-f]{10}$/.test(query.id) ? query.id : '';
  // This browser's session; a proxy without a PIN gives one out here, just to remember the person
  const sessionFor = () => {
    let sess = sessionOf(req);
    if (!sess && !PIN) { const t = newSession(); res.setHeader('Set-Cookie', authCookie(req, t, SESSION_MAX_AGE / 1000)); sess = sessions.get(hashToken(t)); }
    return sess;
  };
  if (pathname === '/people/override/end') {
    const sess = sessionOf(req);
    if (sess) delete sess.override;
    return json(200, { limited: !!kidOf(req) });
  }
  if (pathname === '/people/leave') {
    const sess = sessionOf(req);
    if (sess) { delete sess.person; delete sess.admin; delete sess.adminAt; saveSessions(); }
    return json(200, { left: true });
  }
  readBody(req, res, async body => {
    // A kid's screen: an adult's PIN (any grown-up's profile PIN, or the admin PIN) shows everything for this sitting
    if (pathname === '/people/override') {
      const sess = sessionOf(req), p = kidProfileOf(req);
      if (!sess || !p) return json(400, { error: 'This isn’t a kid’s profile' });
      const locked = lockoutReason(req);
      if (locked) return json(429, { error: locked });
      const pin = typeof body.pin === 'string' ? body.pin : '';
      const adult = (await people.adultByPin(pin)) || (ADMIN_PIN && samePin(pin, ADMIN_PIN) ? { name: 'admin PIN' } : null);
      if (!adult) { noteFailure(req); logErr('[KIDS] wrong adult PIN on', p.name + '’s screen from', clientIp(req)); return json(401, { error: 'That isn’t a grown-up’s PIN' }); }
      pinOk(req);
      sess.override = Date.now() + KID_OVERRIDE_MS;
      rotateSession(req, res);
      log('[KIDS]', adult.name, 'opened all channels on', p.name + '’s screen');
      return json(200, { limited: false });
    }
    if (pathname === '/people/pick') {
      const p = people.get(id);
      if (!p) return json(404, { error: 'No such profile' });
      // This screen is already this person (it remembers): no PIN again, just "Who's watching?" → them
      const cur = sessionOf(req), remembered = !!(cur && cur.person === id);
      // A screen held to a kid's profile opens a grown-up's only with a grown-up's PIN
      const held = !p.kids && !remembered && kidProfileOf(req);
      const pin = typeof body.pin === 'string' ? body.pin : '';
      const locked = (p.pin || held) && !remembered && lockoutReason(req);
      if (locked) return json(429, { error: locked });
      let r = remembered ? { ok: true } : await people.checkPin(id, pin, p.admin && ADMIN_PIN ? ADMIN_PIN : '');
      if (r.ok && held && !p.pin) {
        r = (await people.adultByPin(pin)) || (ADMIN_PIN && pin && samePin(pin, ADMIN_PIN)) ? { ok: true }
          : { ok: false, code: 401, error: pin ? 'That isn’t a grown-up’s PIN' : 'This screen is on a kid’s profile: a grown-up’s PIN is needed', adultPin: true };
      }
      if (!r.ok) {
        if (r.code === 401 && pin) { noteFailure(req); logErr('[PEOPLE] wrong PIN for', p.name, 'from', clientIp(req)); }
        return json(r.code, { error: r.error, adultPin: !!r.adultPin });
      }
      if (p.pin || held) pinOk(req);
      const sess = sessionFor();
      if (!sess) return json(401, { error: 'Sign in first' });
      if (!remembered) {
        sess.person = id; delete sess.admin;   // an admin-PIN unlock doesn't carry over to someone else
        if (p.admin && p.pin) sess.adminAt = Date.now(); else delete sess.adminAt;
        if (p.kids) sess.kid = id; else delete sess.kid;
        delete sess.override;
        rotateSession(req, res);
      }
      saveSessions();
      log('[PEOPLE]', p.name, 'on', deviceName(req.headers['user-agent']), clientIp(req));
      return json(200, { person: people.view(p) });
    }
    if (!canManage(req)) return json(403, { error: 'Only an admin can change profiles' });
    if (pathname === '/people/save') {
      const r = await people.saveOne(body || {}, id, !!PIN);
      if (r.error) return json(r.code, { error: r.error });
      if (r.first) {
        // The first profile is the owner's: everything kept so far (favourites, recordings…) becomes theirs,
        // and this browser is now that person
        adoptSharedSettings(r.person.id);
        getRecorder().adoptAll(r.person.id);
        const sess = sessionFor();
        if (sess) { sess.person = r.person.id; sess.adminAt = Date.now(); saveSessions(); }   // they just set their PIN
      }
      log('[PEOPLE]', id ? 'changed' : 'added', r.person.name);
      return json(r.code, { person: people.view(r.person), first: !!r.first });
    }
    if (pathname === '/people/delete') {
      if (id && id === personOf(req)) return json(400, { error: 'Switch to another profile to delete this one' });
      const r = people.removeOne(id);
      if (r.error) return json(r.code, { error: r.error });
      const gone = getRecorder().removePerson(id);
      if (settings.people && settings.people[id]) { delete settings.people[id]; saveSettings(); }
      for (const s of sessions.values()) if (s.person === id) delete s.person;
      saveSessions();
      log('[PEOPLE] deleted', r.person.name, 'and', gone, 'recordings');
      return json(200, { deleted: true, recordings: gone });
    }
    res.writeHead(404); res.end('Not found');
  });
}
function readBody(req, res, cb) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', c => { body += c; if (body.length > 20000) { res.writeHead(413); res.end(); req.destroy(); } });
  req.on('end', () => {
    if (res.writableEnded) return;
    let d = {};
    if (body) { try { d = JSON.parse(body); } catch (e) { res.writeHead(400); res.end('Bad JSON'); return; } }
    const r = cb(d && typeof d === 'object' ? d : {});
    // an async handler (PIN checks run off the main thread): a failure answers 500 instead of going unheard
    if (r && typeof r.catch === 'function') r.catch(err => {
      logErr('[REQUEST ERROR]', err && err.message);
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Internal error'); }
    });
  });
}
function handleAdmin(req, res, pathname) {
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const sess = sessionOf(req);
  const pid = sess && sess.person, me = pid && people.get(pid), myAdmin = !!(me && me.admin && me.pin);
  if (!PIN || !sess || !(ADMIN_PIN || myAdmin)) return json(404, { error: 'Admin is not set up on this proxy (ADMIN_PIN).' });
  if (pathname === '/admin/lock') { delete sess.admin; delete sess.adminAt; saveSessions(); return json(200, { admin: false }); }
  const locked = lockoutReason(req);
  if (locked) return json(429, { error: locked });
  let body = '';
  req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
  req.on('end', async () => {
    const pin = new URLSearchParams(body).get('pin') || '';
    // the admin PIN, or (an admin's profile on this screen) that profile's own PIN
    const viaAdminPin = !!ADMIN_PIN && samePin(pin, ADMIN_PIN);
    const viaOwn = !viaAdminPin && myAdmin && pin && (await people.checkPin(pid, pin, '')).ok;
    if (res.writableEnded) return;
    if (viaAdminPin || viaOwn) {
      pinOk(req);
      if (viaAdminPin) sess.admin = true;
      sess.adminAt = Date.now(); rotateSession(req, res); saveSessions();
      log('[ADMIN]', viaAdminPin ? 'admin PIN' : people.nameOf(pid) + '’s PIN', 'accepted from', clientIp(req));
      json(200, { admin: true });
    } else {
      noteFailure(req);
      logErr('[ADMIN] wrong admin PIN from', clientIp(req));
      json(401, { error: myAdmin && ADMIN_PIN ? 'That’s not your PIN or the admin PIN.' : myAdmin ? 'Wrong PIN.' : 'Wrong admin PIN.' });
    }
  });
}

// ── Full TV guide (XMLTV) ──
// Provider files are huge (100+ MB). Parse as it downloads, keep only shows from 2 hours
// ago to 26 hours ahead, and send the player compact gzipped JSON. Cached for 2 hours.
const { guideSlice, xmlText, xmltvTime } = require('./epg');
const { getGuide, serveEpg, serveEpgDesc } = require('./epg').createGuides({ fetchRemote, log, logErr });

// ── Streams per provider account ──
// Key: host + username from the channel link (…/live/<user>/<pass>/123.ts), else the host.
// Which provider account a link plays on: host + a hash of the username (the username itself isn't kept in
// limits.json, recordings.json or memory)
function accountKey(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/^\/(?:live\/|movie\/|series\/|timeshift\/|stream\/)?([^/]+)\/[^/]+\/\d+/);
    return u.host + '|' + userTag(m ? decodeURIComponent(m[1]) : (u.searchParams.get('username') || ''));
  } catch (e) { return '?'; }
}
function userTag(user) { return user ? 'u' + crypto.createHash('sha256').update('crumbelton-account|' + user).digest('hex').slice(0, 16) : ''; }
//
// Each playback has an id (sid) from the player. It holds a slot while its MPEG-TS connection is
// open. An HLS playback's connections are short (playlist, then segments), so it holds the slot
// for 30 s after each request and the player keeps it alive by playing. The player releases its
// slot when it stops or switches (POST /streams/release). A reconnect with the same sid doesn't
// count against itself.
const HLS_LEASE_MS = 30 * 1000;
const plays = new Map();   // sid → { key, open, until }
// A playback id a screen sends. The proxy's own ids (recordings rec-, rewind copies ts-, the Plex tuner plex-, shared
// connections hub-, old pages anon-) are never a screen's: a screen naming one could ride its slot (security review
// 2026-12-18, F4)
const validSid = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(s) && !/^(rec|ts|plex|hub|anon)-/i.test(s);
// Plays reading one shared provider connection (channelhub.js) count once
function inUse(key, exceptSid) {
  const now = Date.now(), conns = new Set(); let n = 0;
  for (const [sid, p] of plays) {
    if (p.open <= 0 && p.until <= now) { plays.delete(sid); continue; }
    if (p.key !== key || sid === exceptSid) continue;
    const c = hub && hub.connOf(sid);
    if (c) { if (conns.has(c)) continue; conns.add(c); }
    n++;
  }
  return n;
}
function holdPlay(sid, key, res, who = {}) {
  let p = plays.get(sid);
  if (!p) plays.set(sid, p = { key, open: 0, until: 0, since: Date.now(), id: crypto.randomBytes(6).toString('hex'), conns: new Set() });
  p.key = key; p.open++;
  p.conns.add(res);
  res.on('close', () => p.conns.delete(res));
  // For "Who's watching" (admins only): channel name, device and address. Never the link or login.
  if (who.ch) p.ch = who.ch;
  if (who.device) p.device = who.device;
  if (who.ip) p.ip = who.ip;
  if (who.person !== undefined) p.person = who.person;
  if (who.screen) p.screen = who.screen;   // the sign-in, and the real link (kept on the proxy): for recheckKidPlays
  if (who.link) p.link = who.link;
  if (who.kidRules !== undefined) p.kidRules = who.kidRules;
  res.on('close', () => {
    p.open--;
    if (res.crumbelHls) p.until = Date.now() + HLS_LEASE_MS;   // HLS: keep the slot while it plays
  });
}
// "Chrome on Android", "Safari on iPhone", "Samsung Internet on TV"…
function deviceName(ua) {
  ua = String(ua || '');
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
    : /Tizen|SMART-TV|SmartTV|Web0S|webOS|BRAVIA|GoogleTV|Android TV|AFT[A-Z]|CrKey/i.test(ua) ? 'TV'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android')
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox'
    : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' on ') || 'Unknown device';
}
// An admin stopped these playbacks (sid → when). Their requests are refused, and the player asks
// (/streams/stopped) before it reconnects, so it shows "Stopped by an admin" instead of retrying.
const stoppedPlays = new Map();
function stopPlay(id) {
  const now = Date.now();
  for (const [sid, t] of stoppedPlays) if (now - t > 3600e3) stoppedPlays.delete(sid);
  for (const [sid, p] of plays) {
    if (p.id !== id) continue;
    stoppedPlays.set(sid, now);
    plays.delete(sid);
    for (const r of p.conns) r.destroy();
    return p;
  }
  return null;
}
function watching(mySid, myTs = '') {
  const now = Date.now(), out = [], readers = hub ? hub.readers() : {};
  for (const [sid, p] of plays) {
    if (p.open <= 0 && p.until <= now) continue;
    const c = hub && hub.connOf(sid);
    out.push({ id: p.id, ch: p.ch || 'Unknown channel', device: p.device || 'Unknown device', ip: p.ip || '', person: p.person || '', since: p.since, you: sid === mySid || (!!myTs && sid === myTs),
      shared: c ? Math.max(0, (readers[c] || 1) - 1) : 0 });
  }
  return out.sort((a, b) => a.since - b.since);
}
function touchPlay(sid) { const p = plays.get(sid); if (p) p.until = Math.max(p.until, Date.now() + HLS_LEASE_MS); }
function releasePlay(sid) { const p = plays.get(sid); if (p) { p.until = 0; if (p.open <= 0) plays.delete(sid); } }
// Wait up to 3 s for a free slot: switching channels closes the old stream a moment after
// the new one is requested. A link the proxy already has open (shared, url given) needs no new slot.
// A request that needs a slot gets the next free one, first come first served per account: one waiting for a
// slot to free (a channel change, another screen stopping) is first in line, and a request arriving just as
// the slot frees waits behind it. Up to 3 s, as before. Requests that take no new slot never wait: a play
// that already holds its slot (a reconnect), or a channel already shared on one connection (channelhub.js).
const slotQueues = new Map();   // account key → the requests waiting for a slot, oldest first
function waitForSlot(key, max, sid, cb, url) {
  const t0 = Date.now();
  const free = () => inUse(key, sid) < max;
  const noNewSlot = () => { const p = plays.get(sid); return !!(p && p.key === key && (p.open > 0 || p.until > Date.now())) || !!(url && hub && hub.live(url)); };
  if (!max || noNewSlot() || (!slotQueues.has(key) && free())) return cb(true);
  const q = slotQueues.get(key) || slotQueues.set(key, []).get(key);
  const w = {};
  q.push(w);
  const finish = ok => {
    w.done = true;
    q.splice(q.indexOf(w), 1);
    if (!q.length) slotQueues.delete(key);
    else setImmediate(q[0].check);   // the next in line: a limit above one may fit it too
    cb(ok);
  };
  w.check = () => {
    if (w.done) return;
    clearTimeout(w.timer);
    if (noNewSlot() || (q[0] === w && free())) return finish(true);
    if (Date.now() - t0 > 3000) return finish(false);
    w.timer = setTimeout(w.check, 200);
  };
  w.check();
}

const sharedSettings = require('./settings').createSettings({ pin: PIN, file: SETTINGS_FILE, vault, people,
  personOf: (...a) => personOf(...a), canManage: (...a) => canManage(...a), log, logErr, writePrivate, lockDown, uploads });
const { settings, savedLogins, knownLogins, realLinks, standInText, learnFrom, seesLogins, bucketFor, adoptSharedSettings, saveSettings, handleSettings } = sharedSettings;
lockDownAll();

// ── The Plex tuner (tuner.js): its own listener on TUNER_PORT, off unless set ──
const loginId = login => {
  if (uploadIdOf(login.url)) return login.url;   // an uploaded playlist: its own id
  try {
    return new URL(login.url).host + '|' + userTag(login.mode === 'xtream' ? login.user : '');
  } catch (e) {
    return '?';   // a saved login without a usable address: matches nothing
  }
};
const tuner = require('./tuner').createTuner({
  dataDir: DATA_DIR, savedLogins, knownLogins, loginId, clients: TUNER_CLIENTS,
  playlistUrlOf: l => l.mode === 'xtream'
    ? `${l.url}/get.php?username=${encodeURIComponent(l.user)}&password=${encodeURIComponent(l.pass)}&type=m3u_plus&output=ts` : l.url,
  guideUrlOf: l => l.mode === 'xtream'
    ? `${l.url}/xmltv.php?username=${encodeURIComponent(l.user)}&password=${encodeURIComponent(l.pass)}` : '',
  fetchRemote, getGuide,
  // the favourites the player keeps for that person (no profiles yet: the shared ones)
  favouritesOf: pid => {
    const from = pid && settings.people && settings.people[pid] ? settings.people[pid] : settings;
    const favs = from.crumbelton_favs && Array.isArray(from.crumbelton_favs.v) ? from.crumbelton_favs.v : [];
    return favs.filter(k => typeof k === 'string');
  },
  personOf: pid => people.get(pid) || null,
  kidGuard,
  streams: {
    accountKey, inUse, waitForSlot, holdPlay,
    limitOf: key => (Object.prototype.hasOwnProperty.call(streamLimits, key) ? streamLimits[key] : MAX_STREAMS),
    startStream: (link, res) => startStream(link, res),
  },
  endStreams: () => {
    let ended = 0;
    for (const [sid, p] of plays) {
      if (p.screen !== 'plex') continue;
      plays.delete(sid);
      for (const r of p.conns) r.destroy();
      ended++;
    }
    return ended;
  },
  allowPrivate: ALLOW_PRIVATE, writePrivate, log, logErr,
});
const tunerServer = http.createServer((req, res) => {
  try {
    tuner.handle(req, res);
  } catch (err) {
    logErr('[TUNER ERROR]', err.message);
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Internal error'); }
    else res.destroy();
  }
});
function serveTunerSettings({ res }) {
  tuner.view().then(v => sendJson(res, 200, Object.assign(v, { port: TUNER_PORT })),
    err => { logErr('[TUNER]', err.message); sendJson(res, 500, { error: 'Could not read the tuner settings' }); });
}
function saveTunerSettings({ req, res }) {
  readBody(req, res, body => {
    let problem;
    try {
      problem = tuner.update(body, id => !!people.get(id));
    } catch (err) {
      return sendJson(res, 500, { error: 'Could not save the tuner settings' });
    }
    if (problem) return sendJson(res, 400, { error: problem });
    serveTunerSettings({ res });
  });
}

// Any unexpected error in a request answers 500 instead of leaving the request hanging
const server = http.createServer((req, res) => {
  try { handleRequest(req, res); }
  catch (err) {
    logErr('[REQUEST ERROR]', err.message);
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Internal error'); }
    else res.destroy();
  }
});

// Content Security Policy for the player page (enforced). Everything it loads comes from the proxy
// itself: fonts from /vendor/fonts, channel logos through /logo. Scripts: the libraries from /vendor and the
// page's own script block, allowed by its SHA-256 (no 'unsafe-inline'), so no other inline script or
// onclick= handler can run. The page uses data-click="…" actions instead (see ACTIONS in player.html).
// Styles keep 'unsafe-inline' (style= attributes).
const CSP_PLAYER_REST = [
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",   // channel logos come through /logo
  "media-src 'self' blob:",       // MSE (hls.js / mpegts.js) and native HLS through the proxy
  "connect-src 'self'",
  "worker-src 'self' blob:",      // hls.js and mpegts.js start their workers from blob: URLs
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];
// Hash every inline <script> block; worked out again whenever player.html changes on disk. The player's own script
// is in player/js (covered by 'self'), so today there are none: a block added inline later still runs only by its hash.
function inlineScriptHashes(html) {
  const out = [];
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    out.push(`'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  return out;
}
function cspFor(html) {
  return ["default-src 'self'", ['script-src', "'self'", ...inlineScriptHashes(html)].join(' '), ...CSP_PLAYER_REST].join('; ');
}
let playerCache = null;   // { mtimeMs, size, html, csp }
function loadPlayer(cb) {
  fs.stat(PLAYER_FILE, (err, st) => {
    if (err) return cb(err);
    if (playerCache && playerCache.mtimeMs === st.mtimeMs && playerCache.size === st.size) return cb(null, playerCache);
    fs.readFile(PLAYER_FILE, 'utf8', (err2, html) => {
      if (err2) return cb(err2);
      playerCache = { mtimeMs: st.mtimeMs, size: st.size, html, csp: cspFor(html) };
      cb(null, playerCache);
    });
  });
}

function handleRequest(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Don't tell logo hosts (or anyone) which page or address the player runs on
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  // Anything that isn't one of our pages can never run as one (a relayed file, JSON, a recording)
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  if (!hostAllowed(req)) {
    logErr('[BLOCKED] unknown host name', String(req.headers.host || '?'));
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('This proxy has no PIN, so it only answers on localhost / 127.0.0.1. Set PIN (or ALLOWED_HOSTS) to use another address.');
    return;
  }
  const { pathname, query } = parseQS(req.url);
  router.dispatch({ req, res, pathname, query });
}

// ── Routes ──
// Every path the proxy answers, with its methods and who may use it (router.js enforces both, and a test
// tries each route as a stranger, a non-admin and another screen). Checks a handler still does itself are
// the ones that depend on the request (a profile's PIN, a recording's owner, a kid's channel rules).

function sendJson(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function needUrl(res, query) {
  if (query.url) return true;
  res.writeHead(400);
  res.end('Missing url');
  return false;
}

// App icon, manifest, the reminder notification worker, the player libraries and fonts: open without the PIN
// (browsers fetch icons without cookies, and the libraries and fonts are public). Listed from disk at start.
function staticRoutes() {
  const list = ['/manifest.webmanifest', '/notify-sw.js'];
  const add = (dir, pattern) => {
    let names = [];
    try {
      names = fs.readdirSync(path.join(__dirname, dir));
    } catch (e) {
      return;   // a folder that isn't there (a trimmed copy): nothing to serve from it
    }
    for (const name of names) if (pattern.test(name)) list.push(`/${dir}/${name}`);
  };
  add('icons', /^[a-z0-9-]+\.(png|svg)$/);
  add('vendor', /^[a-z0-9.-]+\.js$/);
  add('vendor/fonts', /^[a-z0-9.-]+\.(woff2|css)$/);
  return list.map(file => ({ path: file, methods: ['GET'], access: 'public', handler: serveStaticFile }));
}
function serveStaticFile({ req, res, pathname }) {
  const file = path.join(__dirname, pathname.slice(1));
  const type = pathname.endsWith('.svg') ? 'image/svg+xml' : pathname.endsWith('.png') ? 'image/png'
    : pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : pathname.endsWith('.woff2') ? 'font/woff2'
    : pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/manifest+json';
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end();
      return;
    }
    // The notification worker runs as a script: it keeps only the frame rule, not the sandbox. It is checked
    // again on every load, so an update reaches browsers at once.
    const worker = pathname === '/notify-sw.js';
    if (worker) res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': worker ? 'no-cache' : 'public, max-age=86400' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// The player's own stylesheet and scripts (player/): signed-in browsers only, asked by our own page, like the data
// the page loads. Checked on every page load (no-cache with an ETag, 304 when unchanged), so after a deploy no
// browser runs yesterday's scripts with today's page. Listed from disk at start: nothing else in player/ is served.
function playerFileRoutes() {
  const list = [];
  const add = (dir, pattern) => {
    let names = [];
    try {
      names = fs.readdirSync(path.join(__dirname, dir));
    } catch (e) {
      return;   // not there (yet): nothing to serve from it
    }
    for (const name of names) if (pattern.test(name)) list.push(`/${dir}/${name}`);
  };
  add('player', /^[a-z0-9.-]+\.css$/);
  add('player/js', /^[a-z0-9.-]+\.js$/);
  return list.map(file => ({ path: file, methods: ['GET'], access: 'app', handler: servePlayerFile }));
}
function servePlayerFile({ req, res, pathname }) {
  const file = path.join(__dirname, pathname.slice(1));
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const headers = { 'Cache-Control': 'no-cache', ETag: etag };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    fs.readFile(file, (err2, data) => {
      if (err2) {
        res.writeHead(404);
        res.end();
        return;
      }
      const type = pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
      res.writeHead(200, { ...headers, 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });
}

function servePlayerPage({ req, res }) {
  // Signed in before the cookie got its __Host- name: move it over
  if (PIN && isHttps(req) && !getCookie(req, HOST_COOKIE) && getCookie(req, AUTH_COOKIE)) {
    res.setHeader('Set-Cookie', authCookies(req, getCookie(req, AUTH_COOKIE), SESSION_MAX_AGE / 1000));
  }
  loadPlayer((err, page) => {
    if (err) {
      res.writeHead(404);
      res.end('player.html not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': page.csp });
    res.end(req.method === 'HEAD' ? undefined : page.html);
  });
}

function handleLogout({ req, res }) {
  if (req.method !== 'POST') {
    res.writeHead(303, { Location: '/player' });
    res.end();
    return;
  }
  if (isCrossSite(req)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  endSession(req);
  const oldCookie = `${AUTH_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isHttps(req) ? '; Secure' : ''}`;
  res.writeHead(303, { Location: PIN ? '/login' : '/player', 'Set-Cookie': [authCookie(req, '', 0), oldCookie] });
  res.end();
}

// Who am I: admin (and for how long), profile, kid limits
function serveMe({ req, res }) {
  const pid = personOf(req);
  const sess = sessionOf(req);
  const left = PIN ? adminLeft(sess) : 0;
  const lapsed = !!(PIN && adminRole(sess) && !left);   // an admin here, but the hour is over: a PIN again to manage
  sendJson(res, 200, {
    admin: isAdmin(req), adminFor: left, adminLapsed: lapsed,
    canUnlock: !!(PIN && ADMIN_PIN && !people.hasAdmin()) || lapsed, manage: canManage(req),
    people: people.any(), person: pid ? people.view(people.get(pid)) : null,
    kids: !!kidProfileOf(req), limited: !!kidOf(req),
    // how this browser got in, for the menu's wording (UI-ROADMAP stage 7): 'proxy' = the sign-in in front (Google) lets it
    // straight back in, so signing out only leaves the profile; 'pin' = the house PIN is asked again; 'open' = no PIN set
    signIn: auth.proxySignedIn(req) ? 'proxy' : PIN ? 'pin' : 'open',
  });
}

function adminStopPlay({ req, res, query }) {
  const play = typeof query.id === 'string' && /^[0-9a-f]{12}$/.test(query.id) ? stopPlay(query.id) : null;
  if (play) log('[ADMIN] stopped', play.ch || 'a stream', 'on', play.device || '?', play.ip || '', 'from', clientIp(req));
  sendJson(res, play ? 200 : 404, { stopped: !!play });
}

// Was this screen's playback stopped by an admin? Only about its own ids.
function serveStopped({ req, res, query }) {
  const mine = id => ownsPlay(req, id, false) && stoppedPlays.has(id);
  const stopped = (validSid(query.sid) && mine(query.sid)) || (validSid(query.ts) && mine('ts-' + query.ts));
  sendJson(res, 200, { stopped: !!stopped });
}

function serveWatching({ res, query }) {
  const mySid = validSid(query.sid) ? query.sid : '';
  const myTs = validSid(query.ts) ? 'ts-' + query.ts : '';
  sendJson(res, 200, { at: Date.now(), list: watching(mySid, myTs), sound: soundFix.status() });
}

function handleRecordings({ req, res, pathname, query }) {
  if (getRecorder().handle(req, res, pathname, query, deviceName(req.headers['user-agent']))) return;
  res.writeHead(404);
  res.end('Not found');
}

function servePlaylist({ req, res, query }) {
  if (!needUrl(res, query)) return;
  log('[PLAYLIST]', query.url);
  withFetchSlot(req, res, () => relayLines(res, query.url, 'application/x-mpegurl', 200 * 1024 * 1024, !seesLogins(req), { admin: canManage(req) }));
}

function serveGuide({ req, res, query }) {
  if (!needUrl(res, query)) return;
  log('[EPG]', query.url);
  serveEpg(req, res, query.url);
}

function serveGuideDescriptions({ req, res, query }) {
  if (!query.url || !query.id) {
    res.writeHead(400);
    res.end('Missing url or id');
    return;
  }
  serveEpgDesc(req, res, query.url, String(query.id).slice(0, 200));
}

// Small text/JSON from the provider (account info)
function serveFetch({ req, res, query }) {
  if (!needUrl(res, query)) return;
  withFetchSlot(req, res, () => relayText(res, query.url, 'application/json; charset=utf-8', 10 * 1024 * 1024, !seesLogins(req), { admin: canManage(req) }));
}

// Channel logo (http:// logos would be blocked as mixed content on an HTTPS page)
function serveLogoRoute({ res, query }) {
  if (!needUrl(res, query)) return;
  serveLogo(res, query.url);
}

// A player stopped or switched channel: free its slot now (the router checked the sid is this screen's)
function releaseStream({ res, query }) {
  if (validSid(query.sid)) releasePlay(query.sid);
  res.writeHead(204);
  res.end();
}

// Streams in use for an account
function serveStreams({ req, res, query }) {
  const key = query.url ? accountKey(query.url) : '';
  const max = key && Object.prototype.hasOwnProperty.call(streamLimits, key) ? streamLimits[key] : null;
  sendJson(res, 200, { inUse: key ? inUse(key) : 0, max, canSet: canManage(req) });
}

// An admin sets how many streams an account allows (0 = no limit)
function setStreamLimit({ res, query }) {
  if (!query.url || !/^\d+$/.test(query.max || '')) {
    res.writeHead(400);
    res.end('Missing url or max');
    return;
  }
  const key = accountKey(query.url);
  streamLimits[key] = cleanMax(query.max);
  saveLimits();
  log('[LIMITS]', key.split('|')[0], 'streams allowed:', streamLimits[key] || 'no limit');
  sendJson(res, 200, { max: streamLimits[key] });
}

// ── Longer rewind: the kept pieces of a screen's channel (the router checked ?ts= is this screen's) ──
const rewindGone = { secs: 0, live: false, gone: true };
function endRewind({ res, query }) {
  getTimeshift().end(query.ts, 'the screen moved on');
  res.writeHead(204);
  res.end();
}
function serveRewindInfo({ res, query }) {
  const ts = getTimeshift();
  ts.touch(query.ts);
  sendJson(res, 200, ts.info(query.ts) || rewindGone);
}
function serveRewindPlaylist({ res, query }) {
  const ts = getTimeshift(), tsid = query.ts;
  ts.touch(tsid);
  const list = ts.playlist(tsid, n => `/timeshift/piece?ts=${tsid}&n=${n}`);
  if (!list) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Nothing kept for this channel');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
  res.end(list);
}
function serveRewindPiece({ res, query }) {
  const ts = getTimeshift();
  ts.touch(query.ts);
  const piece = /^\d{1,9}$/.test(query.n || '') ? ts.pieceFile(query.ts, Number(query.n)) : null;
  if (!piece) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': piece.size, 'Cache-Control': 'private, max-age=3600' });
  const file = fs.createReadStream(piece.file);
  file.on('error', () => res.destroy());
  file.pipe(res);
}

// ── Casting (cast.js): a link a TV (AirPlay, Chromecast) opens without signing in, to this screen's rewind copy ──
// Only GET /c/… is let through Traefik without Google sign-in; the token in ?t= is the key, so it is never logged.
let castMod = null;
function getCast() { if (!castMod) castMod = require('./cast').createCast({ timeshift: getTimeshift }); return castMod; }
const CAST_WINDOW = 8;   // pieces (about 50 s) in a cast playlist, so a TV starts near live
const CAST_HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };   // Chromecast fetches cross-origin
function makeCastLink({ req, res, query }) {
  const ts = getTimeshift(), tsid = query.ts;
  if (!ts.info(tsid) || !ts.keeping(tsid)) return sendJson(res, 409, { error: 'This channel isn’t being kept on the server right now, so it can’t be cast' });
  const sess = sessionOf(req);
  const token = getCast().link(tsid, sess ? sess.id : '');
  sendJson(res, 200, { path: `/c/play.m3u8?t=${token}` });
}
function endCastLink({ req, res, query }) {
  const sess = sessionOf(req);
  getCast().endToken(query.t, sess ? sess.id : '');
  res.writeHead(204);
  res.end();
}
function castGone(res) {
  res.writeHead(404, Object.assign({ 'Content-Type': 'text/plain' }, CAST_HEADERS));
  res.end('This cast has ended');
}
function serveCastPlaylist({ res, query }) {
  const l = getCast().get(query.t), ts = getTimeshift();
  if (!l || !ts.touch(l.tsid)) return castGone(res);
  const list = ts.playlist(l.tsid, n => `/c/piece?t=${query.t}&n=${n}`, CAST_WINDOW);
  if (!list) return castGone(res);
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/vnd.apple.mpegurl' }, CAST_HEADERS));
  res.end(list);
}
function serveCastPiece({ res, query }) {
  const l = getCast().get(query.t), ts = getTimeshift();
  if (!l || !ts.touch(l.tsid)) return castGone(res);
  const piece = /^\d{1,9}$/.test(query.n || '') ? ts.pieceFile(l.tsid, Number(query.n)) : null;
  if (!piece) return castGone(res);
  res.writeHead(200, Object.assign({ 'Content-Type': 'video/mp2t', 'Content-Length': piece.size }, CAST_HEADERS, { 'Cache-Control': 'private, max-age=3600' }));
  const file = fs.createReadStream(piece.file);
  file.on('error', () => res.destroy());
  file.pipe(res);
}

// ── Stream: a channel (counted against the account's limit) or a piece of a playlist this proxy served ──
function handleStream({ req, res, query }) {
  // Only the player's channel request carries max=; HLS segments don't count as streams
  const isChannel = query.max !== undefined;
  let targetUrl = unwrapProxy(query.url);
  if (!targetUrl) { res.writeHead(400); res.end('Missing url'); return; }
  // An uploaded playlist is a channel list, never a stream: it is read through /playlist, which gives stand-ins
  if (uploadIdOf(targetUrl)) { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('Not a stream'); return; }
  if (!isChannel && shownLinks.has(targetUrl)) targetUrl = shownLinks.get(targetUrl);   // a piece shown with stand-ins
  const key = accountKey(targetUrl);
  const max = isChannel ? streamsAllowed(req, key, query.max) : 0;
  const sid = validSid(query.sid) ? query.sid : '';
  // Longer rewind: an MPEG-TS channel's stream goes through this sitting's kept copy (timeshift.js)
  const tsid = isChannel && validSid(query.ts) && !/\.m3u8(\?|$)/i.test(targetUrl) ? query.ts : '';
  // The screen can't play Dolby Digital sound (Chrome, Edge): convert it if this channel has it (soundfix.js)
  const aac = isChannel && query.aac === '1';
  if ((sid && stoppedPlays.has(sid)) || (tsid && stoppedPlays.has('ts-' + tsid))) {
    res.writeHead(410, { 'Content-Type': 'text/plain', 'X-Crumbelton-Stopped': '1' });
    res.end('Stopped by an admin');
    return;
  }
  // Another browser's playback or rewind copy: refused (a channel request claims a new id for this browser)
  if (!ownsPlay(req, sid, isChannel) || (tsid && !ownsPlay(req, 'ts-' + tsid, true))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('That playback belongs to another screen'); return;
  }
  // Not a channel request: only a piece of a playlist this proxy served, for the same playback
  if (!isChannel && !wasHandedOut(targetUrl, sid)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('Not a link from a playlist this proxy served'); return;
  }
  // A kid's profile: only allowed channels; HLS pieces only for an allowed channel's playback
  if (kidOf(req)) {
    if (!isChannel) {
      const ok = sid && kidOkSids.get(sid);
      if (!(ok && ok.until > Date.now() && ok.rules === kidRules(kidOf(req)))) { res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('Not on this profile'); return; }
    } else {
      kidMayPlay(req, targetUrl).then(ok => {
        if (res.destroyed) return;
        if (!ok) { log('[KIDS] refused a channel for', people.nameOf(personOf(req))); res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Crumbelton-Kids': '1' }); res.end('Not on this profile'); return; }
        if (sid) { kidOkSids.set(sid, { rules: kidRules(kidOf(req)), until: Date.now() + 12 * 3600 * 1000 }); while (kidOkSids.size > 500) kidOkSids.delete(kidOkSids.keys().next().value); }
        playChannel();
      }, err => {
        // the check couldn't be made: fail closed
        logErr('[KIDS] could not check a channel:', err && err.message);
        if (!res.headersSent) { res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Crumbelton-Kids': '1' }); res.end('Not on this profile'); }
      });
      return;
    }
  }
  if (isChannel) { playChannel(); return; }
  function playChannel() {
    const who = {
      ch: String(query.ch || '').replace(/[\u0000-\u001f]/g, '').slice(0, 100),
      device: deviceName(req.headers['user-agent']), ip: clientIp(req), person: people.nameOf(personOf(req)),
      screen: ownerOf(req), link: targetUrl, kidRules: kidRules(kidOf(req)),
    };
    if (tsid) {
      const id = 'ts-' + tsid, ts = getTimeshift();
      // A reconnect, or back to live after rewinding: the same connection to the provider, no new slot
      if (ts.join(tsid, targetUrl, res)) { const p = plays.get(id); if (p) { p.conns.add(res); res.on('close', () => p.conns.delete(res)); } return; }
      waitForSlot(key, max, id, ok => {
        if (res.destroyed) return;
        if (!ok) {
          logErr(`[STREAM] limit reached: ${inUse(key, id)} of ${max} in use`);
          res.writeHead(429, { 'Content-Type': 'text/plain', 'X-Streams-In-Use': String(inUse(key, id)) });
          res.end(`Stream limit reached: ${inUse(key, id)} of ${max} in use`);
          return;
        }
        log('[STREAM]', targetUrl);
        ts.start(tsid, targetUrl, res, {
          ch: who.ch, aac,
          onEnd: () => { const p = plays.get(id); if (p && p.tsid === tsid) plays.delete(id); },
          fallback: r => { holdPlay(sid || id, key, r, who); startStream(targetUrl, r, sid, !seesLogins(req), { admin: canManage(req), aac }); },   // an HLS channel after all
        });
        holdSession(id, key, res, Object.assign({ tsid }, who), tsid);
      }, targetUrl);   // already open for another screen or a recording: shared, no new slot
      return;
    }
    // Older player pages send no sid: give the request its own
    const playId = sid || 'anon-' + crypto.randomBytes(8).toString('hex');
    // One playback id is one channel: a request for another link under the same id ends what that id still has
    // open, so the stream count can't hide extra provider connections behind one id (security review 2026-12-18, F4)
    const prev = plays.get(playId);
    if (prev && prev.link && prev.link !== targetUrl && (prev.open > 0 || prev.until > Date.now())) {
      log('[STREAM] the same playback id asked for another channel: ending its old one');
      prev.until = 0;
      for (const r of [...prev.conns]) r.destroy();
    }
    waitForSlot(key, max, playId, ok => {
      if (res.destroyed) return;
      if (!ok) {
        logErr(`[STREAM] limit reached: ${inUse(key, playId)} of ${max} in use`);
        res.writeHead(429, { 'Content-Type': 'text/plain', 'X-Streams-In-Use': String(inUse(key, playId)) });
        res.end(`Stream limit reached: ${inUse(key, playId)} of ${max} in use`);
        return;
      }
      holdPlay(playId, key, res, who);
      startStream(targetUrl, res, sid, !seesLogins(req), { admin: canManage(req), aac });
    });
  }
  if (sid) touchPlay(sid);   // HLS playlist refresh or segment: the playback is still going
  startStream(targetUrl, res, sid, !seesLogins(req), { admin: canManage(req) });
}

const people_ = ({ req, res, pathname, query }) => handlePeople(req, res, pathname, query);

// ── Channel health (health.js): how each channel copy has played, from the player's sitting summaries ──
const health = require('./health').createHealth({ dataDir: DATA_DIR, writePrivate: (...a) => writePrivate(...a), logErr: (...a) => logErr(...a) });
function serveChannelHealth({ req, res }) {
  sendJson(res, 200, { channels: health.all(), canResetAll: canManage(req) });
}
function noteChannelHealth({ req, res }) {
  readBody(req, res, body => {
    const sess = sessionOf(req);
    const r = health.note(body.key, body, sess && (sess.id || sess.token) || '');
    if (r.error) return sendJson(res, r.code, { error: r.error });
    sendJson(res, 200, r);
  });
}
// ── Uploaded M3U playlists (uploads.js): an admin sends the file's bytes; the answer names the link to save ──
const UPLOAD_LIMIT = require('./uploads').MAX_BYTES;
function uploadPlaylist({ req, res, query }) {
  const chunks = [];
  let size = 0, over = false;
  req.on('data', c => {
    if (over) return;
    size += c.length;
    if (size > UPLOAD_LIMIT) {
      over = true;
      sendJson(res, 413, { error: 'That file is too big (32 MB at most)' });
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('end', () => {
    if (over || res.writableEnded) return;
    const body = Buffer.concat(chunks);
    uploads.save(body, query.name).then(r => {
      learnFromText(body.toString('utf8'));   // an admin's list: the hosts its links point to may be fetched from now on
      sendJson(res, 200, { link: 'upload:' + r.id, channels: r.channels, login: r.login });
    }, err => sendJson(res, err.status || 400, { error: err.message }));
  });
}
function removePlaylist({ res, query }) {
  const id = uploadIdOf(query.link);
  if (!id) return sendJson(res, 400, { error: 'Not an uploaded playlist' });
  uploads.remove(id).then(removed => sendJson(res, 200, { removed }), err => sendJson(res, 500, { error: err.message }));
}
// Playlists no saved login points to any more (a login removed, a newer file uploaded) go after an hour. Only
// with a PIN: without one the saved logins stay in the browser, so the proxy can't tell (the player removes them).
function sweepUploads() {
  if (!PIN) return;
  const keep = new Set(savedLogins().map(l => l && uploadIdOf(l.url)).filter(Boolean));
  uploads.sweep(keep, 60 * 60 * 1000).catch(e => logErr('[UPLOAD] sweep:', e.message));
}
setTimeout(sweepUploads, 60 * 1000).unref();
setInterval(sweepUploads, 60 * 60 * 1000).unref();

function resetChannelHealth({ res, query }) {
  if (!health.validKey(query.key)) return sendJson(res, 400, { error: 'Bad channel key' });
  sendJson(res, 200, { reset: health.reset(query.key) });
}
function resetAllChannelHealth({ res }) { sendJson(res, 200, { reset: health.resetAll() }); }
const admin_ = ({ req, res, pathname }) => handleAdmin(req, res, pathname);

/** @type {import('./router').Route[]} */
const ROUTES = [
  // Open to anyone
  ...staticRoutes(),
  ...playerFileRoutes(),
  { path: '/health', methods: ['GET'], access: 'public',
    handler: ({ res }) => sendJson(res, 200, { status: 'ok', name: 'CRUMBELTON Proxy', version: VERSION, pin: !!PIN }) },
  { path: '/login', methods: ['GET', 'POST'], access: 'public', enabled: () => !!PIN, handler: ({ req, res }) => handleLogin(req, res) },
  { path: '/logout', methods: ['GET', 'POST'], access: 'public', handler: handleLogout },

  // The player page
  { path: '/', methods: ['GET'], access: 'page', handler: servePlayerPage },
  { path: '/player', methods: ['GET'], access: 'page', handler: servePlayerPage },

  // Who's here: profiles, admin
  { path: '/me', methods: ['GET'], access: 'app', handler: serveMe },
  { path: '/people', methods: ['GET'], access: 'app', handler: people_ },
  { path: '/people/pick', methods: ['POST'], access: 'app', handler: people_ },
  { path: '/people/leave', methods: ['POST'], access: 'app', handler: people_ },
  { path: '/people/override', methods: ['POST'], access: 'app', handler: people_ },
  { path: '/people/override/end', methods: ['POST'], access: 'app', handler: people_ },
  { path: '/people/save', methods: ['POST'], access: 'manage', refused: 'Only an admin can change profiles', handler: people_ },
  { path: '/people/delete', methods: ['POST'], access: 'manage', refused: 'Only an admin can change profiles', handler: people_ },
  { path: '/admin/unlock', methods: ['POST'], access: 'app', handler: admin_ },
  { path: '/admin/lock', methods: ['POST'], access: 'app', handler: admin_ },
  { path: '/admin/stop', methods: ['POST'], access: 'admin', handler: adminStopPlay },
  { path: '/watching', methods: ['GET'], access: 'admin', handler: serveWatching },

  // Shared settings and the provider's lists
  { path: '/settings', methods: ['GET', 'POST'], access: 'app', handler: ({ req, res }) => handleSettings(req, res) },
  { path: '/playlist', methods: ['GET'], access: 'app', handler: servePlaylist },
  { path: '/playlists/upload', methods: ['POST'], access: 'manage', refused: 'Only an admin can add a login', handler: uploadPlaylist },
  { path: '/playlists/delete', methods: ['POST'], access: 'manage', refused: 'Only an admin can remove a login', handler: removePlaylist },
  { path: '/fetch', methods: ['GET'], access: 'app', handler: serveFetch },
  { path: '/epg', methods: ['GET'], access: 'app', handler: serveGuide },
  { path: '/epg/desc', methods: ['GET'], access: 'app', handler: serveGuideDescriptions },
  { path: '/logo', methods: ['GET'], access: 'app', handler: serveLogoRoute },

  // Playback
  { path: '/stream', methods: ['GET'], access: 'app', owner: 'handler', handler: handleStream },
  { path: '/streams', methods: ['GET'], access: 'app', handler: serveStreams },
  { path: '/streams/stopped', methods: ['GET'], access: 'app', owner: 'handler', handler: serveStopped },
  { path: '/streams/release', methods: ['POST'], access: 'app', owner: 'sid', handler: releaseStream,
    notOwned: ({ res }) => { res.writeHead(204); res.end(); } },   // someone else's: nothing to say
  { path: '/streams/limit', methods: ['POST'], access: 'manage', refused: 'Only an admin can change the streams allowed', handler: setStreamLimit },
  { path: '/timeshift/info', methods: ['GET'], access: 'app', owner: 'ts', handler: serveRewindInfo,
    notOwned: ({ res }) => sendJson(res, 200, rewindGone) },   // someone else's rewind copy: as if it weren't there
  { path: '/timeshift/play.m3u8', methods: ['GET'], access: 'app', owner: 'ts', handler: serveRewindPlaylist },
  { path: '/timeshift/piece', methods: ['GET'], access: 'app', owner: 'ts', handler: serveRewindPiece },
  { path: '/timeshift/end', methods: ['POST'], access: 'app', owner: 'ts', handler: endRewind },
  // Casting: the screen asks for a link to its own rewind copy; the TV opens /c/… with only the token (cast.js)
  { path: '/cast/link', methods: ['POST'], access: 'app', owner: 'ts', handler: makeCastLink },
  { path: '/cast/end', methods: ['POST'], access: 'app', handler: endCastLink },
  { path: '/c/play.m3u8', methods: ['GET'], access: 'public', handler: serveCastPlaylist },
  { path: '/c/piece', methods: ['GET'], access: 'public', handler: serveCastPiece },

  // Recordings (recorder.js checks each recording and series rule against the profile)
  { path: '/channel-health', methods: ['GET', 'POST'], access: 'app',
    handler: a => (a.req.method === 'POST' ? noteChannelHealth : serveChannelHealth)(a) },
  { path: '/channel-health/reset', methods: ['POST'], access: 'app', handler: resetChannelHealth },
  { path: '/channel-health/reset-all', methods: ['POST'], access: 'manage', refused: 'Only an admin can reset every channel', handler: resetAllChannelHealth },
  { path: '/recordings', methods: ['GET', 'POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/series', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/series/delete', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/stop', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/delete', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/keep', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/extend', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/delete-many', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/priority', methods: ['POST'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/play.m3u8', methods: ['GET'], access: 'app', owner: 'recording', handler: handleRecordings },
  { path: '/recordings/file', methods: ['GET'], access: 'app', owner: 'recording', handler: handleRecordings },
  // The Plex tuner's settings (the tuner itself answers on its own port)
  { path: '/tuner/settings', methods: ['GET', 'POST'], access: 'manage', refused: 'Only an admin can set up the Plex tuner',
    handler: ctx => (ctx.req.method === 'POST' ? saveTunerSettings(ctx) : serveTunerSettings(ctx)) },
  { path: '/recordings/settings', methods: ['POST'], access: 'admin', refused: 'Only an admin can change the storage limit', handler: handleRecordings },
];
const router = require('./router').createRouter({
  routes: ROUTES, isSignedIn, isCrossSite, isAdmin, canManage, ownsPlay, logErr,
});

// Channel logos: images only, at most 1 MB, cached by the browser for a day. The type is taken from
// the file's first bytes (many logo hosts send no or a wrong Content-Type). SVG is served with a
// sandboxing policy so it can never run script on the proxy's own origin.
const MAX_LOGO = 1024 * 1024;
function sniffImage(buf, headerType) {
  const b = buf;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && b.toString('latin1', 4, 12) === 'ftypavif') return 'image/avif';
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  const head = b.toString('utf8', 0, Math.min(b.length, 512)).trimStart().toLowerCase();
  if (headerType === 'image/svg+xml' || head.startsWith('<svg') ||
      (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return '';
}
function serveLogo(res, targetUrl) {
  const fail = code => { if (!res.headersSent) { res.writeHead(code, { 'Cache-Control': 'private, max-age=600' }); res.end(); } };
  const h = fetchRemote(targetUrl, (remote) => {
    if (remote.statusCode !== 200) { remote.resume(); fail(502); return; }
    const chunks = []; let size = 0;
    remote.on('data', c => {
      size += c.length;
      if (size > MAX_LOGO) { remote.destroy(); fail(413); return; }
      chunks.push(c);
    });
    remote.on('end', () => {
      if (res.headersSent) return;
      const buf = Buffer.concat(chunks);
      const type = sniffImage(buf, String(remote.headers['content-type'] || '').split(';')[0].trim().toLowerCase());
      if (!type) { fail(415); return; }
      const headers = { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'Content-Length': buf.length };
      if (type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
      res.writeHead(200, headers);
      res.end(buf);
    });
    remote.on('error', () => fail(502));
  }, () => fail(502), 0, null, { logo: true });
  res.on('close', () => { if (!res.writableFinished) h.cancel(); });
}

const MAX_PLAYLIST = 2 * 1024 * 1024;   // an HLS playlist is a few KB; refuse anything absurd
// Links the proxy wrote into an HLS playlist it served (segments, keys, media playlists), with the playback
// they belong to. A /stream request without max= (not a channel) must be one of these: otherwise any link
// could be fetched uncounted, and a kid could reuse an allowed playback for another channel.
const handedOut = new Map();   // absolute link → { sid, until }
const HANDED_MS = 15 * 60 * 1000;
function handOut(link, sid) {
  handedOut.delete(link);
  handedOut.set(link, { sid, until: Date.now() + HANDED_MS });
  while (handedOut.size > 20000) handedOut.delete(handedOut.keys().next().value);
}
// The link a screen was shown (with stand-ins) → the real one, for pieces a provider playlist put on another host
const shownLinks = new Map();
function showLink(real, standIns) {
  if (!standIns) return real;
  const shown = standInText(real);
  if (shown !== real) {
    shownLinks.delete(shown); shownLinks.set(shown, real);
    while (shownLinks.size > 20000) shownLinks.delete(shownLinks.keys().next().value);
  }
  return shown;
}
function wasHandedOut(link, sid) { const h = handedOut.get(link); return !!(h && h.until > Date.now() && h.sid === sid); }
// What a relayed body may be served as: video, audio or a playlist, never a page or a script
function mediaType(ct) {
  ct = String(ct || '').split(';')[0].trim().toLowerCase();
  return /^(video\/[\w.+-]+|audio\/[\w.+-]+|application\/(octet-stream|vnd\.apple\.mpegurl|x-mpegurl|mp4|mp2t))$/.test(ct) ? ct : 'video/mp2t';
}
function startStream(targetUrl, res, sid = '', standIns = false, how = {}) {
  {
    // a playlist from a provider's own host (or an admin's pick): the hosts of its pieces become known
    let learnLinks = !!how.admin;
    try { learnLinks = learnLinks || knownProviderLink(new URL(targetUrl)); } catch (e) {}
    log('[STREAM]', targetUrl);

    let remoteRef = null;
    // Viewer gone: stop the upstream too, even if the provider hasn't answered yet
    res.on('close', () => { if (!res.writableFinished) handle.cancel(); if (remoteRef && !remoteRef.complete) remoteRef.destroy(); });
    const sidParam = sid ? `&sid=${sid}` : '';

    const handle = fetchRemote(targetUrl, (remote, finalUrl) => {
      remoteRef = remote;
      if (res.destroyed) { remote.destroy(); return; }
      const ct = remote.headers['content-type'] || '';
      if (remote.statusCode >= 400) {
        logErr(`[STREAM] Provider returned HTTP ${remote.statusCode}`);
        remote.resume();
        res.writeHead(remote.statusCode, { 'Content-Type': 'text/plain' });
        res.end(`Provider returned HTTP ${remote.statusCode}`);
        return;
      }

      const isM3U8 = ct.includes('mpegurl') || /\.m3u8(\?|$)/i.test(new URL(finalUrl).pathname);
      if (isM3U8) {
        // Rewrite HLS manifests so segments also come through the proxy (relative links)
        res.crumbelHls = true;
        let body = '', done = false;
        const failList = msg => {
          if (done) return; done = true;
          logErr('[STREAM] playlist:', msg);
          if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end(msg); }
        };
        remote.setEncoding('utf8');
        remote.on('data', c => {
          body += c;
          if (body.length > MAX_PLAYLIST) { failList('Playlist too large'); remote.destroy(); }
        });
        remote.on('error', err => failList(err.message));
        remote.on('close', () => { if (!done && !remote.complete) failList('Playlist download was cut off'); });
        remote.on('end', () => {
          if (done) return; done = true;
          const abs = u => { try { return new URL(u, finalUrl).href; } catch (e) { return u; } };
          const lines = body.split('\n').map(line => {
            const t = line.trim();
            if (!t) return line;
            if (t.startsWith('#')) {
              // URIs inside tags (keys, maps, media playlists); the rest of the tag text (url-tvg=, tvg-logo=…) gets stand-ins too
              const tag = line.replace(/URI="([^"]+)"/g, (m, u) => { const a = abs(u); handOut(a, sid); if (learnLinks) learnHost(a); return `URI="/stream?url=${encodeURIComponent(showLink(a, standIns))}${sidParam}"`; });
              return standIns ? standInText(tag) : tag;
            }
            const a = abs(t); handOut(a, sid); if (learnLinks) learnHost(a);
            return `/stream?url=${encodeURIComponent(showLink(a, standIns))}${sidParam}`;
          });
          if (res.destroyed) return;
          res.writeHead(200, { 'Content-Type': 'application/x-mpegurl', 'Cache-Control': 'no-cache' });
          res.end(lines.join('\n'));
        });
        return;
      }

      // Raw passthrough (MPEG-TS, HLS segments). The player demuxes it.
      remote.on('error', (err) => {
        logErr('[STREAM REMOTE ERROR]', err.message);
        if (!res.writableEnded) res.end();
      });
      const relayMedia = () => {
        res.writeHead(remote.statusCode || 200, {
          'Content-Type': mediaType(ct),
          'Cache-Control': 'no-cache',
        });
        if (res.socket) res.socket.setTimeout(0);
        // A channel with Dolby Digital sound for a screen that asked for AAC: through ffmpeg (soundfix.js)
        const media = soundFix.wrap(remote, !!how.aac);
        media.pipe(res);
        if (media !== remote) media.on('close', () => { if (!res.writableEnded) res.end(); });
      };
      if (!standIns) return relayMedia();
      // Screens with stand-ins: a text answer (account info, a channel list, a page) may echo the login, so it goes
      // out with stand-ins (security review 2026-12-18, F1). Bytes are kept as latin1 so nothing else changes.
      let sawData = false;
      remote.once('end', () => {   // an empty answer
        if (sawData || res.headersSent) return;
        res.writeHead(remote.statusCode || 200, { 'Content-Type': mediaType(ct), 'Cache-Control': 'no-cache' });
        res.end();
      });
      remote.once('data', first => {
        sawData = true;
        if (!looksLikeText(first)) {
          remote.pause();
          remote.unshift(first);
          relayMedia();
          return;
        }
        logErr('[STREAM] a text answer, not a stream: relayed with stand-ins');
        res.writeHead(remote.statusCode || 200, { 'Content-Type': mediaType(ct), 'Cache-Control': 'no-cache' });
        let rest = '';
        const push = chunk => {
          const text = rest + chunk.toString('latin1'), cut = text.lastIndexOf('\n') + 1;
          rest = text.slice(cut);
          if (rest.length > 4 * 1024 * 1024) { remote.destroy(); res.destroy(); return; }
          if (cut) res.write(Buffer.from(standInText(text.slice(0, cut)), 'latin1'));
        };
        push(first);
        remote.on('data', push);
        remote.on('end', () => { if (!res.destroyed) res.end(rest ? Buffer.from(standInText(rest), 'latin1') : undefined); });
      });
    }, (err) => {
      logErr('[STREAM ERROR]', err.message);
      if (!res.headersSent) { res.writeHead(502); res.end(err.message); }
      else res.destroy();   // mid-stream failure: close it so the player notices and reconnects
    }, 0, null, how);
  }
}

// Recordings run inside the proxy (started on first use, or at start-up so scheduled ones run)
let recorder = null;

// ── Longer rewind (timeshift.js): the last 30 minutes of what a screen watches, kept on disk ──
let timeshiftMod = null;
function getTimeshift() {
  if (!timeshiftMod) timeshiftMod = require('./timeshift').createTimeshift({
    dir: path.join(RECORD_DIR, '.timeshift'), window: 30 * 60,
    minFree: Math.max(0, RECORD_MIN_FREE_GB || 0) * 1024 ** 3,
    fetchRemote: (...a) => fetchRemote(...a), log: (...a) => log(...a), logErr: (...a) => logErr(...a),
    wrapStream: (remote, aac) => soundFix.wrap(remote, aac), openStream: openShared,
  });
  return timeshiftMod;
}
// The session holds the stream slot (like a recording), whether the screen plays live or from the kept pieces
function holdSession(id, key, res, who, tsid) {
  const p = { key, open: 1, until: 0, since: Date.now(), id: crypto.randomBytes(6).toString('hex'),
    conns: new Set([res, { destroy: () => getTimeshift().end(tsid, 'stopped by an admin') }]), ...who };
  res.on('close', () => p.conns.delete(res));
  plays.set(id, p);
}
function getRecorder() {
  if (!recorder) {
    recorder = require('./recorder').createRecorder({
      vault,
      dataDir: DATA_DIR, recordDir: RECORD_DIR, fetchRemote, accountKey, plays, inUse, log, logErr,
      defaultMax: MAX_STREAMS, getGuide, isAdmin: canManage, mayRecord: kidMayPlay,
      limitFor: key => Object.prototype.hasOwnProperty.call(streamLimits, key) ? streamLimits[key] : null,
      realBody: b => { if (b && typeof b === 'object') { if (typeof b.url === 'string') b.url = realLinks(b.url); if (b.guide && typeof b.guide === 'object') for (const k of ['xmltv', 'short']) if (typeof b.guide[k] === 'string') b.guide[k] = realLinks(b.guide[k]); } return b; },
      personOf, peopleOn: () => people.any(), personName: id => people.nameOf(id),
      minFree: Math.max(0, RECORD_MIN_FREE_GB || 0) * 1024 ** 3,
      wrapStream: remote => soundFix.wrap(remote, true), openStream: openShared,
      sharesLink: url => !!(hub && hub.live(url)),
    });
  }
  return recorder;
}

// Last line of defence: log anything unexpected (to the window and data/crash.log, logins masked)
// and keep serving, so one odd error doesn't cut off what's playing. More than 5 in 10 minutes
// means something is really wrong: exit, and START.bat / Docker start a fresh proxy.
let crashTimes = [];
function logCrash(kind, err) {
  const text = redact((err && err.stack) || err, 4000);
  console.error('\n  [' + kind + ']', text, '\n');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = path.join(DATA_DIR, 'crash.log');
    try { if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.old'); } catch (e) {}   // keep it small
    fs.appendFileSync(file, `${new Date().toISOString()} ${kind}: ${text}\n`, { mode: 0o600 });
    lockDown(file);
  } catch (e) {}
  const now = Date.now();
  crashTimes = crashTimes.filter(t => now - t < 10 * 60 * 1000).concat(now);
  if (crashTimes.length > 5) {
    console.error('  Too many errors in 10 minutes: restarting the proxy.');
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 200);
    return true;
  }
  return false;
}

// On anything but this PC, a real PIN is required: refuse to start otherwise.
function configProblem() {
  return require('./config').configProblem(config);
}

function start() {
  const problem = configProblem();
  if (problem) {
    console.error(`\n  NOT STARTED: HOST is ${HOST} (reachable from other devices) but ${problem}.`);
    console.error('  Set PIN (and ADMIN_PIN, if used, different from PIN) to at least 8 characters, name the reverse proxy in TRUSTED_PROXIES\n  when TRUST_PROXY=1, or use HOST=127.0.0.1 for this PC only.\n');
    process.exit(1);
  }
  getRecorder();   // runs scheduled recordings, and resumes one the restart interrupted
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ██████╗██████╗ ██╗   ██╗███╗   ███╗██████╗ ███████╗██╗  ████████╗ ██████╗ ███╗  ██╗');
    console.log('  ██╔════╝██╔══██╗██║   ██║████╗ ████║██╔══██╗██╔════╝██║  ╚══██╔══╝██╔═══██╗████╗ ██║');
    console.log('  ██║     ██████╔╝██║   ██║██╔████╔██║██████╔╝█████╗  ██║     ██║   ██║   ██║██╔██╗██║');
    console.log('  ██║     ██╔══██╗██║   ██║██║╚██╔╝██║██╔══██╗██╔══╝  ██║     ██║   ██║   ██║██║╚████║');
    console.log('  ╚██████╗██║  ██║╚██████╔╝██║ ╚═╝ ██║██████╔╝███████╗███████╗██║   ╚██████╔╝██║ ╚███║');
    console.log('   ╚═════╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═════╝ ╚══════╝╚══════╝╚═╝    ╚═════╝ ╚═╝  ╚══╝');
    console.log('');
    const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
    console.log(`  Proxy v${VERSION} running → http://${shown}:${PORT}`);
    console.log(`  Open player  → http://${shown}:${PORT}/player`);
    if (HOST === '0.0.0.0') console.log('  Listening on all network interfaces');
    if (ALLOW_PRIVATE) console.log('  WARNING: private/local addresses are allowed (ALLOW_PRIVATE=1)');
    console.log(PIN ? '  PIN sign-in is ON' : '  No PIN: this PC only');
    if (PIN) console.log(ADMIN_PIN ? '  Admin PIN is set (Who\'s watching)' : '  No ADMIN_PIN: Who\'s watching is off');
    if (TRUST_PROXY) console.log('  Trusting X-Forwarded-For / -Proto from a local reverse proxy (TRUST_PROXY=1)');
    if (config.SIGNIN_HEADER) console.log(`  Signed in by the reverse proxy's ${config.SIGNIN_HEADER} header (no house PIN page)`);
    if (config.SOUND_FIX === 'auto') console.log('  Dolby Digital sound: converted to AAC with ffmpeg for browsers that need it (SOUND_FIX=auto)');
    if (TUNER_PORT) console.log(`  Plex tuner port → ${TUNER_HOST}:${TUNER_PORT} (${tuner.isEnabled() ? 'on' : 'off until an admin turns it on'})`);
    console.log('');
    console.log('  Press Ctrl+C to stop');
    console.log('');
  });

  process.on('uncaughtException', err => logCrash('uncaughtException', err));
  process.on('unhandledRejection', err => logCrash('unhandledRejection', err));

  // Ctrl+C or "docker stop": close cleanly (exit code 0, so START.bat doesn't restart it)
  const stop = sig => {
    console.log(`\n  ${sig}: stopping`);
    if (recorder) recorder.shutdown();   // a recording still due carries on after the restart
    health.flush();
    if (timeshiftMod) timeshiftMod.endAll();
    if (hub) hub.endAll();
    if (TUNER_PORT) { tunerServer.close(); tunerServer.closeAllConnections(); }
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} already in use.\n`);
    else console.error('\n  Server error:', err.message);
    process.exit(1);
  });
  if (TUNER_PORT) {
    tunerServer.on('error', err => {
      console.error(`\n  Plex tuner port ${TUNER_PORT}: ${err.code === 'EADDRINUSE' ? 'already in use' : err.message}\n`);
      process.exit(1);
    });
    tunerServer.listen(TUNER_PORT, TUNER_HOST);
  }
}

module.exports = { ROUTES, tunerServer, getRecorder, soundFix, guideSlice, cspFor, inlineScriptHashes, log, logErr, deviceName, sniffImage, ipv6Groups, server, start, configProblem, sessions, logCrash, isPrivateIP, redact, accountKey, xmltvTime, xmlText, unwrapProxy };
if (require.main === module) start();
