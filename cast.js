// Casting (AirPlay, Chromecast): a TV fetches the stream itself and can't sign in, so a screen that watches an MPEG-TS
// channel can ask for a cast link: an unguessable token bound to that screen's rewind copy (timeshift.js). The link
// serves only that copy, as a short live HLS playlist and its pieces, and dies with the copy (channel change, stop,
// page closed), when the screen ends it, or after MAX_AGE. Traefik lets /c/ through without Google sign-in; the token
// is the only key, so it is never logged.
// createCast({ timeshift: () => ts }) → { link, get, endToken, endFor, count }
'use strict';
const crypto = require('crypto');

const MAX_AGE = 6 * 3600 * 1000;
const MAX_LINKS = 50;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function createCast({ timeshift }) {
  const links = new Map();   // token → { tsid, owner, until }
  function prune() {
    const now = Date.now(), ts = timeshift();
    for (const [t, l] of links) if (now > l.until || !ts.info(l.tsid)) links.delete(t);
    while (links.size > MAX_LINKS) links.delete(links.keys().next().value);
  }
  return {
    // The link for this rewind copy (the same one while it lasts), for the sign-in that owns the copy
    link(tsid, owner) {
      prune();
      for (const [t, l] of links) if (l.tsid === tsid && l.owner === owner) return t;
      const token = crypto.randomBytes(32).toString('base64url');
      links.set(token, { tsid, owner, until: Date.now() + MAX_AGE });
      return token;
    },
    // The copy a token opens, or null (unknown, expired, or the copy has ended)
    get(token) {
      if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
      const l = links.get(token);
      if (!l) return null;
      if (Date.now() > l.until || !timeshift().info(l.tsid)) { links.delete(token); return null; }
      return l;
    },
    endToken(token, owner) {
      const l = typeof token === 'string' && links.get(token);
      if (l && l.owner === owner) links.delete(token);
    },
    endFor(tsid) { for (const [t, l] of links) if (l.tsid === tsid) links.delete(t); },
    count: () => links.size,
  };
}

module.exports = { createCast, TOKEN_RE };
