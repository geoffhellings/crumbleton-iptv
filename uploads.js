// Uploaded M3U playlists (Settings → TV service → Add a login → M3U → Upload a file).
//
// An admin can give the proxy a playlist file instead of a link. The file is kept on the proxy, in
// DATA_DIR/playlists, sealed with the data key (vault.js): its channel links usually hold the provider login.
// The saved login then has the link "upload:<id>" (an opaque, random id), and everything that reads a channel
// list (the player through /playlist, parental controls, the Plex tuner) gets the file through server.js's
// fetchRemote, which hands the stored text out as if a provider had sent it.
//
// The login inside the links is found once, when the file comes in (`loginIn`): links of the Xtream form
// (…/live/<user>/<pass>/<id>.ts) or with username= and password=. settings.js then gives browsers stand-ins for
// it, as for an Xtream login. Other kinds of tokens can't be recognised and stay as they are.
//
// Files: <id>.m3u (the sealed text) and <id>.json (sealed { at, name, channels, login: { host, user, pass } | null,
// logins: every account found }).
// Bounded: 32 MB a file, 20 files. A file no saved login points to any more is removed by `sweep`.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REF_RE = /^upload:([0-9a-f]{32})$/;
const MAX_BYTES = 32 * 1024 * 1024;   // a 13,500-channel list is a few MB; the text, its sealed copy and the buffers are held at once
const MAX_FILES = 20;

/** The id in "upload:<id>", or null */
function uploadIdOf(link) {
  const m = REF_RE.exec(String(link || ''));
  return m ? m[1] : null;
}

/**
 * The provider accounts the channel links carry: every distinct { host, user, pass } among links of the Xtream
 * form (…/[live/]<user>/<pass>/<id>) or with username= and password=, most used first (at most 100), and the
 * main one: the account of a clear share of the links (2 or more links and 30% or more of all links; a list of one
 * link: that link's). A free public list whose few Xtream-looking paths are each a different "account" has no main
 * one (security review 2026-12-18, F6). Every account found still gets stand-ins (settings.js); only the main one is
 * treated as the list's login.
 * @param {string} text
 * @returns {{ accounts: { host: string, user: string, pass: string, n: number }[], main: { host: string, user: string, pass: string } | null }}
 */
function accountsIn(text) {
  const counts = new Map();
  let links = 0;
  for (const m of String(text).matchAll(/^\s*(https?:\/\/[^\s"'<>]+)/gim)) {
    links++;
    let u;
    try { u = new URL(m[1]); } catch (e) { continue; }
    let user = u.searchParams.get('username'), pass = u.searchParams.get('password');
    if (!user || !pass) {
      const p = u.pathname.match(/^\/(?:live\/|movie\/|series\/)?([^/]+)\/([^/]+)\/\d+(?:\.[a-z0-9]+)?$/i);
      if (!p) continue;
      try { user = decodeURIComponent(p[1]); pass = decodeURIComponent(p[2]); } catch (e) { continue; }
    }
    const key = JSON.stringify([u.host.toLowerCase(), user, pass]);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const accounts = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 100)
    .map(([key, n]) => { const [host, user, pass] = JSON.parse(key); return { host, user, pass, n }; });
  const top = accounts[0];
  const clear = top && (links === 1 ? top.n === 1 : top.n >= 2 && top.n >= 0.3 * links);
  return { accounts, main: clear ? { host: top.host, user: top.user, pass: top.pass } : null };
}

/**
 * The provider login the channel links carry, if they clearly carry one (accountsIn's main one), else null.
 * @param {string} text
 * @returns {{ host: string, user: string, pass: string } | null}
 */
function loginIn(text) { return accountsIn(text).main; }

/**
 * The login in one saved M3U link (security review 2026-12-18, F2), in any of the usual forms:
 * username=/password=, user:pass@host, …/[live/]<user>/<pass>/<id>, or …/<word>/<user>/<pass>/<word>
 * (e.g. /playlist/<user>/<pass>/m3u_plus). Null when none of them fits.
 * @param {string} link
 * @returns {{ host: string, user: string, pass: string } | null}
 */
function linkLoginIn(link) {
  const found = loginIn(link);
  if (found) return found;
  let u;
  try { u = new URL(String(link).trim()); } catch (e) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.host.toLowerCase();
  const dec = x => { try { return decodeURIComponent(x); } catch (e) { return null; } };
  if (u.username && u.password) {
    const user = dec(u.username), pass = dec(u.password);
    if (user && pass) return { host, user, pass };
  }
  const p = u.pathname.match(/^\/[^/]+\/([^/]+)\/([^/]+)\/[^/]*[a-z_][^/]*$/i);
  if (p) {
    const user = dec(p[1]), pass = dec(p[2]);
    if (user && pass) return { host, user, pass };
  }
  return null;
}

/**
 * Checks a file is a playlist and counts its channels. Throws with a plain message when it isn't one.
 * @param {string} text
 * @returns {number} channels
 */
function checkPlaylist(text) {
  if (!/^\s*#EXTM3U/i.test(text) && !/^#EXTINF/im.test(text)) throw new Error('That file isn’t an M3U playlist (it should start with #EXTM3U)');
  const channels = (text.match(/^#EXTINF/gim) || []).length;
  if (!channels) throw new Error('That playlist has no channels (#EXTINF lines)');
  if (!/^\s*https?:\/\//im.test(text)) throw new Error('That playlist has no channel links (http:// or https://)');
  return channels;
}

/**
 * @param {object} o
 * @param {string} o.dir   where the files go (DATA_DIR/playlists)
 * @param {{ seal: Function, open: Function }} o.vault
 * @param {(file: string, text: string) => void} o.writePrivate
 * @param {Function} o.log
 * @param {Function} o.logErr
 */
function createUploads({ dir, vault, writePrivate, log, logErr }) {
  const textLabel = id => 'playlist|' + id;
  const metaLabel = id => 'playlist-meta|' + id;
  const textFile = id => path.join(dir, id + '.m3u');
  const metaFile = id => path.join(dir, id + '.json');
  /** @type {Map<string, { at: number, name: string, channels: number, login: { host: string, user: string, pass: string } | null }>} */
  const metas = new Map();

  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700); } catch (e) {}
  // At start: what's there (small files, read once)
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = /^([0-9a-f]{32})\.json$/.exec(f);
      if (!m) continue;
      try {
        const meta = JSON.parse(vault.open(fs.readFileSync(path.join(dir, f), 'utf8'), metaLabel(m[1])));
        // Kept before every account was recorded (and before the main login needed a clear share): look again
        if (!Array.isArray(meta.logins)) {
          const found = accountsIn(vault.open(fs.readFileSync(textFile(m[1]), 'utf8'), textLabel(m[1])));
          meta.login = found.main;
          meta.logins = found.accounts.map(({ host, user, pass }) => ({ host, user, pass }));
          writePrivate(path.join(dir, f), vault.seal(JSON.stringify(meta), metaLabel(m[1])));
        }
        metas.set(m[1], meta);
      }
      catch (e) { logErr('[UPLOAD] could not open', f + ':', e.message); }
    }
  } catch (e) {}

  /**
   * Keeps a playlist. Resolves { id, channels, login } (login: is there one browsers get stand-ins for).
   * @param {Buffer} body
   * @param {string} name   the file's name, for the saved-login list
   */
  async function save(body, name) {
    if (body.length > MAX_BYTES) throw Object.assign(new Error('That file is too big (32 MB at most)'), { status: 413 });
    if (metas.size >= MAX_FILES) throw Object.assign(new Error(`The proxy already keeps ${MAX_FILES} uploaded playlists: remove a saved login first`), { status: 409 });
    const text = body.toString('utf8').replace(/^\uFEFF/, '');
    const channels = checkPlaylist(text);
    const id = crypto.randomBytes(16).toString('hex');
    const found = accountsIn(text);
    const meta = { at: Date.now(), name: String(name || '').replace(/[^\w .()-]/g, '').slice(0, 80) || 'playlist.m3u', channels,
      login: found.main, logins: found.accounts.map(({ host, user, pass }) => ({ host, user, pass })) };
    await fs.promises.writeFile(textFile(id), vault.seal(text, textLabel(id)), { mode: 0o600 });
    writePrivate(metaFile(id), vault.seal(JSON.stringify(meta), metaLabel(id)));
    metas.set(id, meta);
    log('[UPLOAD] kept a playlist:', channels, 'channels' + (meta.login ? ', login found in its links' : '') +
      (meta.logins.length > (meta.login ? 1 : 0) ? `, ${meta.logins.length} account(s) masked` : ''));
    return { id, channels, login: !!meta.login };
  }
  /** The playlist's text; rejects with code ENOENT when it isn't kept (any more) */
  async function read(link) {
    const id = uploadIdOf(link);
    if (!id || !metas.has(id)) throw Object.assign(new Error('That uploaded playlist is gone: upload it again'), { code: 'ENOENT' });
    return vault.open(await fs.promises.readFile(textFile(id), 'utf8'), textLabel(id));
  }
  async function remove(id) {
    if (!metas.has(id)) return false;
    metas.delete(id);
    for (const f of [textFile(id), metaFile(id)]) {
      try { await fs.promises.unlink(f); } catch (e) { if (e.code !== 'ENOENT') logErr('[UPLOAD] could not remove', path.basename(f) + ':', e.message); }
    }
    log('[UPLOAD] removed a playlist');
    return true;
  }
  /** The login found in an uploaded playlist's links, or null */
  function loginOf(link) {
    const id = uploadIdOf(link), m = id && metas.get(id);
    return m && m.login ? m.login : null;
  }
  function info(link) {
    const id = uploadIdOf(link), m = id && metas.get(id);
    return m ? { name: m.name, channels: m.channels, at: m.at } : null;
  }
  /**
   * Removes playlists no saved login points to, once they're older than minAgeMs (a new one is saved as a login
   * a moment after its upload).
   * @param {Set<string>} keep   the ids saved logins point to
   */
  async function sweep(keep, minAgeMs) {
    let n = 0;
    for (const [id, m] of [...metas]) if (!keep.has(id) && Date.now() - m.at > minAgeMs && await remove(id)) n++;
    return n;
  }
  /**
   * Every account in every kept playlist's links, saved as a login yet or not. main: the list's own login; the
   * others (a second account, or a chance match in a public list) get stand-ins only in links to their own host.
   */
  function logins() {
    const out = [];
    for (const [id, m] of metas) {
      const same = (a, b) => !!(a && b && a.host === b.host && a.user === b.user && a.pass === b.pass);
      if (m.login) out.push({ link: 'upload:' + id, login: m.login, main: true });
      for (const l of m.logins || []) if (!same(l, m.login)) out.push({ link: 'upload:' + id, login: l, main: false });
    }
    return out;
  }
  return { save, read, remove, loginOf, info, sweep, logins, has: link => metas.has(uploadIdOf(link) || '') };
}

module.exports = { createUploads, uploadIdOf, loginIn, accountsIn, linkLoginIn, checkPlaylist, MAX_BYTES, MAX_FILES };
