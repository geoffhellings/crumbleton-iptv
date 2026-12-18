// Sign-in sessions: each browser that enters the PIN gets its own random token (cookie); only a hash of it is
// kept (DATA_DIR/sessions.json). Also who owns a playback (a sid or a rewind copy). No PIN: no sessions.
// createSessions({ pin, adminPin, file, log, logErr, authCookies }).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createSessions({ pin: PIN, adminPin: ADMIN_PIN, file: SESSIONS_FILE, log, logErr, authCookies }) {
  const AUTH_COOKIE = 'crumbelton_auth';
  // Over HTTPS the cookie is __Host-crumbelton_auth: only this exact site can set it (not a sibling *.example.com app)
  const HOST_COOKIE = '__Host-' + AUTH_COOKIE;
  const tokenOf = req => getCookie(req, HOST_COOKIE) || getCookie(req, AUTH_COOKIE);
  const SESSION_MAX_AGE = 90 * 24 * 3600 * 1000;   // 90 days
  const MAX_SESSIONS = 200;
  const sessions = new Map();   // sha256(token) → { created }
  let sessionSalt = '', pinCheck = '', adminCheck = '';
  const hashToken = t => crypto.createHash('sha256').update(t).digest('hex');
  function saveSessions() {
    try {
      fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
      const text = JSON.stringify({ salt: sessionSalt, pinCheck, adminCheck, list: Object.fromEntries(sessions) });
      const tmp = SESSIONS_FILE + '.tmp';
      fs.writeFileSync(tmp, text, { mode: 0o600 });
      try { fs.renameSync(tmp, SESSIONS_FILE); }
      catch (e) { fs.writeFileSync(SESSIONS_FILE, text, { mode: 0o600 }); try { fs.unlinkSync(tmp); } catch (_) {} }
    } catch (e) { logErr('[SESSIONS] could not save:', e.message); }
  }
  function loadSessions() {
    if (!PIN) return;
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8')); } catch (e) {}
    sessionSalt = (saved && typeof saved.salt === 'string' && saved.salt) || crypto.randomBytes(16).toString('hex');
    pinCheck = crypto.scryptSync(PIN, sessionSalt, 32).toString('hex');
    adminCheck = ADMIN_PIN ? crypto.scryptSync(ADMIN_PIN, sessionSalt, 32).toString('hex') : '';
    // Admin rights survive a restart only while ADMIN_PIN stays the same
    const adminSame = !!adminCheck && saved && saved.adminCheck === adminCheck;
    if (saved && saved.pinCheck === pinCheck && saved.list && typeof saved.list === 'object') {
      for (const [h, v] of Object.entries(saved.list))
        if (v && Date.now() - v.created < SESSION_MAX_AGE) sessions.set(h, { created: v.created, id: typeof v.id === 'string' && /^[0-9a-f]{16}$/.test(v.id) ? v.id : crypto.randomBytes(8).toString('hex'), ...(adminSame && v.admin ? { admin: true } : {}), ...(Number.isFinite(v.adminAt) ? { adminAt: v.adminAt } : {}), ...(typeof v.person === 'string' ? { person: v.person } : {}), ...(typeof v.kid === 'string' ? { kid: v.kid } : {}) });
    } else if (saved && saved.list && Object.keys(saved.list).length) {
      log('[SESSIONS] PIN changed: every browser must sign in again');
    }
    saveSessions();
  }
  loadSessions();
  function newSession() {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(hashToken(token), { created: Date.now(), id: crypto.randomBytes(8).toString('hex') });   // id: stays the same when the token is renewed
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);   // oldest first
    saveSessions();
    return token;
  }
  function endSession(req) {
    const t = tokenOf(req);
    if (t && sessions.delete(hashToken(t))) saveSessions();
  }
  function getCookie(req, name) {
    const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='));
    if (!m) return '';
    try { return decodeURIComponent(m.slice(name.length + 1)); } catch (e) { return ''; }   // malformed cookie
  }
  function sessionOf(req) {
    const t = tokenOf(req);
    if (!t) return null;
    const h = hashToken(t), sess = sessions.get(h);
    if (!sess) return null;
    if (Date.now() - sess.created > SESSION_MAX_AGE) { sessions.delete(h); saveSessions(); return null; }
    return sess;
  }
  // Playbacks and rewind copies belong to the sign-in that started them: another browser that learns the id
  // can't release, join, read or end them. (No PIN: there are no sign-ins to tell apart, so no check.)
  const playOwners = new Map();   // sid, or 'ts-' + tsid → { owner, t }
  const OWNER_KEEP_MS = 12 * 3600 * 1000;
  function ownerOf(req) {
    if (!PIN) return '';
    const s = sessionOf(req);
    if (s && !s.id) s.id = crypto.randomBytes(8).toString('hex');
    return s ? s.id : '';
  }
  // true if this browser may use the id (claiming it when nobody has); false if it is someone else's
  function ownsPlay(req, id, claim) {
    if (!PIN || !id) return true;
    const me = ownerOf(req), o = playOwners.get(id);
    if (o && Date.now() - o.t < OWNER_KEEP_MS) {
      if (o.owner !== me) return false;
      o.t = Date.now();
      return true;
    }
    if (!claim) return !o;   // unknown (or long gone): nothing of anyone's to reach
    playOwners.delete(id); playOwners.set(id, { owner: me, t: Date.now() });
    while (playOwners.size > 20000) playOwners.delete(playOwners.keys().next().value);
    return true;
  }
  function isSignedIn(req) { return !PIN || !!sessionOf(req); }
  // A new token for this browser's session (after picking a profile, an admin unlock, an override): a token
  // someone planted before can't ride along into the new rights
  function rotateSession(req, res) {
    const t = tokenOf(req);
    const h = t && hashToken(t), sess = h && sessions.get(h);
    if (!sess) return;
    const nt = crypto.randomBytes(32).toString('base64url');
    sessions.delete(h);
    sessions.set(hashToken(nt), sess);
    saveSessions();
    res.setHeader('Set-Cookie', authCookies(req, nt, SESSION_MAX_AGE / 1000));
  }

  return { sessions, AUTH_COOKIE, HOST_COOKIE, SESSION_MAX_AGE, tokenOf, getCookie, sessionOf, newSession, endSession,
    rotateSession, isSignedIn, ownerOf, ownsPlay, saveSessions, hashToken, adminCheck: () => adminCheck };
}

module.exports = { createSessions };
