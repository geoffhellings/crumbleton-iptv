// Shared settings (synced between screens) and the provider login's stand-ins.
// Stored in DATA_DIR/settings.json as { key: { v: value, t: last-changed ms } }; on a save the newer t wins per key.
// The saved logins (crumbelton_profiles) are sealed with the vault; screens only ever see stand-ins for them.
//
// createSettings({ pin, file, vault, people, personOf, canManage, log, logErr, writePrivate, lockDown }) →
//   { settings, SYNC_KEYS, PERSON_KEYS, savedLogins, realLinks, standInText, seesLogins, bucketFor,
//     adoptSharedSettings, saveSettings, settingsForClient, handleSettings }
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { uploadIdOf, accountsIn, linkLoginIn } = require('./uploads');

// Kept per person once there are profiles (before that, one shared copy as always). Saved logins stay shared.
const PERSON_KEYS = ['crumbelton_favs', 'crumbelton_home', 'crumbelton_hidden', 'crumbelton_recent', 'crumbelton_sort',
  'crumbelton_reminders', 'crumbelton_cat_plays', 'crumbelton_cat_pins', 'crumbelton_hidden_ch', 'crumbelton_ch_plays', 'crumbelton_lists',
  'crumbelton_simple', 'crumbelton_group_order', 'crumbelton_rec_view', 'crumbelton_home_view'];

function createSettings({ pin: PIN, file: SETTINGS_FILE, vault, people, personOf, canManage, log, logErr, writePrivate, lockDown, uploads = null }) {
  const SETTINGS_BAK = SETTINGS_FILE + '.bak';
  // ── Shared settings (sync between screens) ──
  // Stored as { key: { v: value, t: last-changed ms } }; on merge the newer t wins per key.
  const SYNC_KEYS = ['crumbelton_favs', 'crumbelton_home', 'crumbelton_hidden', 'crumbelton_recent',
    'crumbelton_sort', 'crumbelton_profiles', 'crumbelton_reminders', 'crumbelton_cat_plays', 'crumbelton_cat_pins',
    'crumbelton_hidden_ch', 'crumbelton_ch_plays', 'crumbelton_lists', 'crumbelton_simple', 'crumbelton_group_order', 'crumbelton_rec_view', 'crumbelton_home_view'];
  // A damaged settings.json is kept aside (never silently replaced) and the backup is used instead.
  function readSettingsFile(file) {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not a settings object');
    return v;
  }
  // The saved logins are sealed in the file. One that can't be opened (another data key): the file is kept
  // aside as it is, and the proxy starts without saved logins (an admin adds them again) instead of losing them.
  let settingsWerePlain = false;
  function openSettings(v) {
    if (v._learned && vault.isSealed(v._learned)) {
      try { v._learned = vault.openJson(v._learned, 'settings.learned'); } catch (e) { logErr('[VAULT] the learned logins can’t be opened: starting without them'); v._learned = {}; }
    }
    const p = v.crumbelton_profiles;
    if (p && 'v' in p) {
      if (vault.isSealed(p.v)) {
        try { p.v = vault.openJson(p.v, 'settings.profiles'); }
        catch (e) {
          const aside = `${SETTINGS_FILE}.locked-${Date.now()}`;
          try { fs.copyFileSync(SETTINGS_FILE, aside); lockDown(aside); } catch (_) {}
          logErr(`[VAULT] the saved logins can’t be opened with this data key (KEY_FILE or DATA_KEY changed?). Kept the file as ${path.basename(aside)}; starting without saved logins.`);
          delete v.crumbelton_profiles;
        }
      } else if (Array.isArray(p.v) && p.v.length) settingsWerePlain = true;
    }
    return v;
  }
  function sealSettings(v) {
    const out = Object.assign({}, v);
    if (out._learned && typeof out._learned === 'object' && !vault.isSealed(out._learned)) out._learned = vault.sealJson(out._learned, 'settings.learned');
    if (out.crumbelton_profiles && 'v' in out.crumbelton_profiles)
      out.crumbelton_profiles = Object.assign({}, out.crumbelton_profiles, { v: vault.sealJson(out.crumbelton_profiles.v, 'settings.profiles') });
    return out;
  }
  function loadSettings() {
    if (!fs.existsSync(SETTINGS_FILE)) return {};
    try { return openSettings(readSettingsFile(SETTINGS_FILE)); }
    catch (e) {
      const aside = `${SETTINGS_FILE}.damaged-${Date.now()}`;
      try { fs.copyFileSync(SETTINGS_FILE, aside); } catch (_) {}
      logErr(`[SETTINGS] settings.json is damaged (${e.message}); kept a copy as ${path.basename(aside)}`);
      try { const v = openSettings(readSettingsFile(SETTINGS_BAK)); logErr('[SETTINGS] restored from settings.json.bak'); return v; }
      catch (_) { logErr('[SETTINGS] no usable backup; starting empty'); return {}; }
    }
  }
  const settings = loadSettings();
  // Saved before sealing: seal now, twice so the backup copy is sealed too
  if (settingsWerePlain) { saveSettings(); saveSettings(); log('[VAULT] sealed the saved logins in settings.json'); }
  // Where this browser's per-person keys live: the person's own copy, or (no profiles yet) the shared one.
  // null: there are profiles but this browser hasn't picked one, so it gets and keeps none.
  function bucketFor(req, create) {
    if (!people.any()) return settings;
    const pid = personOf(req);
    if (!pid) return null;
    if (!settings.people || typeof settings.people !== 'object') settings.people = {};
    if (!settings.people[pid] && create) settings.people[pid] = {};
    return settings.people[pid] || {};
  }
  // ── The provider login stays on the proxy for screens that aren't admin ──
  // Those screens get stand-ins for each saved login's username and password (cbu… / cbp…, the same every
  // time for that login). Their links, playlists and account info carry the stand-ins; the proxy puts the
  // real ones back (realLinks) only when it talks to the provider.
  function savedLogins() { return settings.crumbelton_profiles && Array.isArray(settings.crumbelton_profiles.v) ? settings.crumbelton_profiles.v : []; }
  /**
   * The provider login a saved login carries, or null: an Xtream login's own fields; an M3U link's
   * username= / password= or Xtream-form path (…/<user>/<pass>/<id>); an uploaded playlist's, found in its
   * channel links when it came in (uploads.js). host: where that login is used (links elsewhere keep stand-ins).
   * @returns {{ user: string, pass: string, host: string } | null}
   */
  function loginOf(p) {
    if (!p || typeof p !== 'object') return null;
    if (typeof p.user === 'string' && typeof p.pass === 'string' && p.user && p.pass) {
      let host = '';
      try { host = new URL(p.url).host.toLowerCase(); } catch (e) {}
      return { user: p.user, pass: p.pass, host };
    }
    if (p.mode !== 'm3u' || typeof p.url !== 'string') return null;
    if (uploadIdOf(p.url)) return uploads ? uploads.loginOf(p.url) : null;
    return linkLoginIn(p.url);
  }
  // Accounts seen in the channel list a saved M3U link returns (security review 2026-12-18, F2): a link whose own form
  // shows no login (a token link, a short link) can still hand out channel links that carry one. They are learned as
  // the list is relayed, before it reaches the screen, and kept sealed in settings.json (_learned) so links already
  // handed out keep playing after a restart. main: the account of a clear share of the links (accountsIn).
  if (!settings._learned || typeof settings._learned !== 'object' || Array.isArray(settings._learned)) settings._learned = {};
  let learnSaveTimer = null;
  function learnFrom(link, text) {
    const p = savedLogins().find(x => x && x.mode === 'm3u' && typeof x.url === 'string' && x.url === link && !uploadIdOf(x.url));
    if (!p) return;
    const found = accountsIn(text);
    if (!found.accounts.length) return;
    const list = Array.isArray(settings._learned[link]) ? settings._learned[link] : [];
    let changed = false;
    for (const a of found.accounts) {
      let k = list.find(x => x.host === a.host && x.user === a.user && x.pass === a.pass);
      if (!k) { if (list.length >= 100) continue; list.push(k = { host: a.host, user: a.user, pass: a.pass, n: 0 }); changed = true; }
      k.n += a.n;
    }
    const total = list.reduce((t, x) => t + x.n, 0);
    for (const x of list) {
      const main = x.n >= 2 && x.n >= 0.3 * total;
      if (!!x.main !== main) { x.main = main; changed = true; }
    }
    settings._learned[link] = list;
    if (changed && !learnSaveTimer) { learnSaveTimer = setTimeout(() => { learnSaveTimer = null; saveSettings(); }, 2000); if (learnSaveTimer.unref) learnSaveTimer.unref(); }
  }
  // bound: a login known only from some links (another account in an uploaded list, or a chance match in a public
  // list): its stand-ins replace it only in links to its own host, so a false match never changes anyone else's links
  function loginStandIns() {
    const out = [];
    const add = (url, l, p, bound) => {
      const id = crypto.createHash('sha256').update(String(url) + '|' + (bound ? l.host + '|' : '') + l.user).digest('hex').slice(0, 12);
      if (out.some(x => x.su === 'cbu' + id)) return;
      out.push({ user: l.user, pass: l.pass, su: 'cbu' + id, sp: 'cbp' + id, host: l.host, login: p, bound: !!bound });
    };
    for (const p of savedLogins()) {
      const l = loginOf(p);
      if (l && l.user && l.pass) add(p.url, l, p, false);
    }
    // Every account in every uploaded playlist, also before a saved login points to it: the player reads the list
    // straight after the upload, while the login it saves is still on its way (security review 2026-12-18, F6)
    if (uploads) for (const u of uploads.logins()) if (u.login && u.login.user && u.login.pass) add(u.link, u.login, null, !u.main);
    // Accounts learned from saved M3U links' channel lists (only while that login is saved)
    for (const p of savedLogins()) {
      const learned = p && typeof p.url === 'string' && settings._learned[p.url];
      if (Array.isArray(learned)) for (const a of learned) if (a.user && a.pass) add(p.url, a, p, !a.main);
    }
    return out;
  }
  const reEsc = t => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  // Only in a link to that login's own provider host: a link to anywhere else keeps the stand-ins, so the
  // real login can never be sent to another server. (Pieces on other hosts that a playlist from the provider
  // pointed to are looked up exactly: see shownLinks.)
  function realLinks(text) {
    if (typeof text !== 'string' || !/cb[up][0-9a-f]{12}/.test(text)) return text;
    let host;
    try { host = new URL(text).host.toLowerCase(); } catch (e) { return text; }
    for (const l of loginStandIns()) {
      if (!l.host || l.host !== host) continue;
      text = text.split(l.su).join(encodeURIComponent(l.user)).split(l.sp).join(encodeURIComponent(l.pass));
    }
    return text;
  }
  // A text the provider sent, with each login put back to its stand-ins (in links, query strings and JSON)
  function standInText(text) {
    const swap = (t, l) => {
      for (const [real, stand] of [[l.user, l.su], [l.pass, l.sp]]) {
        const enc = encodeURIComponent(real), alts = [...new Set([real, enc, real.replace(/\//g, '\\/')])].map(reEsc).join('|');
        t = t
          .replace(new RegExp('(/)(' + alts + ')(?=/)', 'g'), '$1' + stand)
          .replace(new RegExp('((?:username|password)=)(' + alts + ')(?=[&#"\'\\s]|$)', 'gi'), '$1' + stand)
          .replace(new RegExp('("(?:username|password)"\\s*:\\s*")(' + alts + ')(?=")', 'g'), '$1' + stand);
      }
      // user:pass@host in a link (F2)
      const altsOf = real => [...new Set([real, encodeURIComponent(real)])].map(reEsc).join('|');
      t = t.replace(new RegExp('(//)(' + altsOf(l.user) + '):(' + altsOf(l.pass) + ')@', 'g'), '$1' + l.su + ':' + l.sp + '@');
      return t;
    };
    for (const l of loginStandIns()) {
      if (!l.bound) { text = swap(text, l); continue; }
      // only inside links to its own host
      text = text.replace(/https?:\/\/[^\s"'<>]+/gi, link => {
        let host = '';
        try { host = new URL(link).host.toLowerCase(); } catch (e) { return link; }
        return host === l.host ? swap(link, l) : link;
      });
    }
    return text;
  }
  function standInProfiles(v) {
    if (!Array.isArray(v)) return v;
    const ins = loginStandIns();
    return v.map(p => {
      // its own entry first: two logins with the same user/pass on different hosts each keep their own stand-ins
      // (security review 2026-12-18, F15)
      const l = p && (ins.find(x => x.login && x.login === p) || ins.find(x => p.user && x.user === p.user && x.pass === p.pass));
      if (!l) return p;
      // an M3U link or uploaded playlist: the login is only in the link
      if (p.mode === 'm3u' && !p.user) return Object.assign({}, p, { url: typeof p.url === 'string' ? standInText(p.url) : p.url });
      return Object.assign({}, p, { user: l.su, pass: l.sp, url: typeof p.url === 'string' ? standInText(p.url) : p.url,
        shown: l.user.length > 3 ? l.user.slice(0, 2) + '•••' + l.user.slice(-1) : '•••' });   // for the list: a hint, not the name
    });
  }
  // An admin's list of saved logins coming back: stand-ins become the real login again (new ones are real already)
  function realProfiles(v) {
    if (!Array.isArray(v)) return v;
    const ins = loginStandIns(), out = [], seen = new Set();
    for (const p0 of v) {
      if (!p0 || typeof p0 !== 'object') continue;
      const l = ins.find(x => x.su === p0.user && x.sp === p0.pass);
      if (!l && (/^cb[up][0-9a-f]{12}$/.test(p0.user || '') || /^cb[up][0-9a-f]{12}$/.test(p0.pass || ''))) continue;   // a stand-in for a login gone since
      const p = Object.assign({}, p0);
      delete p.shown;
      // the real login goes back only to its own host: a login moved to another server must be typed again, or an
      // admin who sees only stand-ins could send it to a server of their own (security review 2026-12-18, F8)
      let host = '';
      try { host = new URL(p0.url).host.toLowerCase(); } catch (e) {}
      if (l && l.host && host !== l.host) { p.user = ''; p.pass = ''; if (typeof p.url === 'string' && /cb[up][0-9a-f]{12}/.test(p.url)) continue; }
      else if (l) { p.user = l.user; p.pass = l.pass; if (typeof p.url === 'string') p.url = realLinks(p.url); }
      else if (typeof p.url === 'string' && /cb[up][0-9a-f]{12}/.test(p.url)) {   // an M3U link with stand-ins in it
        p.url = realLinks(p.url);
        if (/cb[up][0-9a-f]{12}/.test(p.url)) continue;   // its login is gone since
      }
      const k = [p.mode, p.url, p.user].join('|');
      if (seen.has(k)) continue;
      seen.add(k); out.push(p);
    }
    return out;
  }
  // Does this screen see the real logins? Admins (they edit them), and the PC without a PIN
  // Admins too (since the vault): no browser keeps the real login. An admin's saves come back through realProfiles.
  function seesLogins(req) { return !PIN; }

  function settingsForClient(req) {
    const out = {};
    const bucket = bucketFor(req, false);
    for (const k of SYNC_KEYS) {
      const from = PERSON_KEYS.includes(k) ? bucket : settings;
      if (!from || !from[k]) continue;
      if (k === 'crumbelton_profiles' && !PIN) continue;   // never hand out passwords on an open proxy
      out[k] = k === 'crumbelton_profiles' && !seesLogins(req) ? Object.assign({}, from[k], { v: standInProfiles(from[k].v) }) : from[k];
    }
    if (people.any()) out._person = personOf(req) || null;   // the player checks it is still the person it thinks
    if (PIN && !seesLogins(req)) out._standIns = true;   // the player replaces any real login it kept from before
    return out;
  }
  // The first profile is the owner: the shared copy of the per-person settings becomes theirs
  function adoptSharedSettings(pid) {
    if (!settings.people || typeof settings.people !== 'object') settings.people = {};
    const mine = settings.people[pid] = settings.people[pid] || {};
    for (const k of PERSON_KEYS) if (settings[k]) { mine[k] = settings[k]; delete settings[k]; }
    saveSettings();
  }
  function saveSettings() {
    try {
      const text = JSON.stringify(sealSettings(settings));
      try { fs.copyFileSync(SETTINGS_FILE, SETTINGS_BAK); lockDown(SETTINGS_BAK); } catch (e) {}   // previous good copy
      writePrivate(SETTINGS_FILE, text);
    } catch (e) { logErr('[SETTINGS] could not save:', e.message); }
  }
  function handleSettings(req, res) {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(settingsForClient(req)));
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', c => { body += c; if (body.length > 5 * 1024 * 1024) { res.writeHead(413); res.end(); req.destroy(); } });
    req.on('end', () => {
      if (res.writableEnded) return;
      let incoming;
      try { incoming = JSON.parse(body); } catch (e) { res.writeHead(400); res.end('Bad JSON'); return; }
      let changed = false;
      // A page that thinks it is someone else (another tab switched profile) must not write over this person
      const pid = personOf(req), samePerson = !people.any() || (!!pid && req.headers['x-crumbelton-person'] === pid);
      for (const k of SYNC_KEYS) {
        const e = incoming && incoming[k];
        if (!e || typeof e.t !== 'number' || !Number.isFinite(e.t) || e.t <= 0 || !('v' in e) || e.v === undefined) continue;
        if (k === 'crumbelton_profiles' && !PIN) continue;
        if (k === 'crumbelton_profiles' && !canManage(req)) continue;   // saved logins: admins only
        const target = PERSON_KEYS.includes(k) ? (samePerson ? bucketFor(req, true) : null) : settings;
        if (!target) continue;
        if (JSON.stringify(e.v).length > 1024 * 1024) continue;   // 1 MB per setting is plenty
        // A device whose clock runs far ahead must not win every future change: cap at now + 5 min
        const t = Math.min(e.t, Date.now() + 5 * 60 * 1000);
        const v = k === 'crumbelton_profiles' ? realProfiles(e.v) : e.v;
        if (!target[k] || t > target[k].t) { target[k] = { v, t }; changed = true; }
      }
      if (changed) saveSettings();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(settingsForClient(req)));
    });
  }


  // every login the proxy knows of (saved, in M3U links, in uploaded lists, learned): for checks like plexLogoLink
  const knownLogins = () => loginStandIns().map(l => ({ user: l.user, pass: l.pass }));

  return { settings, SYNC_KEYS, PERSON_KEYS, savedLogins, knownLogins, realLinks, standInText, learnFrom, standInProfiles, realProfiles, seesLogins,
    bucketFor, adoptSharedSettings, saveSettings, settingsForClient, handleSettings };
}

module.exports = { createSettings, PERSON_KEYS };
