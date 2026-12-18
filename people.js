// Viewing profiles ("people"): Alex, Robin, Dee… Each has a name, a colour, an optional PIN and may be an
// admin. Kept in DATA_DIR/people.json; a PIN is kept only as a scrypt hash with its own salt.
// Which person a browser is (its session's `person`) and what is kept per person (favourites, recordings…)
// are handled by server.js and recorder.js; this file only keeps the list and checks PINs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLORS = ['#4f8ff7', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#e93d82', '#7c8a9e'];
const MAX_PEOPLE = 12;
// 5 wrong PINs for one person → 5 minutes' wait; each time again within a day the wait is 3× longer (up to a day)
const FAIL_LIMIT = 5, FAIL_LOCK_MS = 5 * 60 * 1000, FAIL_MEMORY = 24 * 3600 * 1000;
const ADMIN_PIN_MIN = 6;   // an admin's profile PIN: 6 or more characters

function createPeople({ dataDir, logErr = () => {} }) {
  const FILE = path.join(dataDir, 'people.json');
  let list = [];
  try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (d && Array.isArray(d.list)) list = d.list; } catch (e) {}
  // a new profile's colour: the first nobody has yet, so each face on Who's watching looks different (UI-ROADMAP stage 7)
  const freeColor = () => COLORS.find(c => !list.some(p => p.color === c)) || COLORS[list.length % COLORS.length];
  const fails = new Map();   // id → { n, until, level, last }
  const sameText = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

  function save() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(FILE + '.tmp', JSON.stringify({ list }), { mode: 0o600 });
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { logErr('[PEOPLE] could not save:', e.message); }
  }
  // scrypt runs off the main thread (a PIN check doesn't stall what's playing), two at a time at most so a burst
  // of tries can't tie up the thread pool that file reads also use
  let hashing = 0;
  const waiting = [];
  function hashPin(pin, salt) {
    return new Promise((resolve, reject) => {
      const run = () => {
        hashing++;
        crypto.scrypt(String(pin), salt, 32, (err, key) => {
          hashing--;
          if (waiting.length) waiting.shift()();
          if (err) reject(err); else resolve(key.toString('hex'));
        });
      };
      if (hashing < 2) run(); else waiting.push(run);
    });
  }
  const pinMatches = async (p, pin) => {
    const a = Buffer.from(await hashPin(pin || '', p.pin.salt), 'hex'), b = Buffer.from(p.pin.hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const get = id => list.find(p => p.id === id) || null;
  const view = p => ({ id: p.id, name: p.name, color: p.color, admin: !!p.admin, hasPin: !!p.pin, kids: !!p.kids, simple: !!p.simple, allow: p.kids ? (p.allow || []) : [], block: p.kids ? (p.block || []) : [] });
  const admins = () => list.filter(p => p.admin);

  // Check a PIN. extra: another PIN that also opens this person (ADMIN_PIN for an admin: a way back in)
  async function checkPin(id, pin, extra) {
    const p = get(id);
    if (!p) return { ok: false, code: 404, error: 'No such profile' };
    if (!p.pin) return { ok: true };
    const f = fails.get(id);
    if (f && f.until > Date.now()) return { ok: false, code: 429, error: 'Too many wrong PINs. Try again in a few minutes.' };
    const ok = (await pinMatches(p, pin)) || (!!extra && !!pin && sameText(pin, extra));
    const now = Date.now();
    let g = f && now - f.last < FAIL_MEMORY ? f : { n: 0, until: 0, level: 0, last: now };
    if (ok) {
      if (g.level) fails.set(id, Object.assign(g, { n: 0 })); else fails.delete(id);
      await noteLen(p, pin);
      return { ok: true };
    }
    g.n++; g.last = now;
    if (g.n >= FAIL_LIMIT) { g.until = now + FAIL_LOCK_MS * 3 ** Math.min(g.level, 5); g.level++; g.n = 0; }
    fails.set(id, g);
    return { ok: false, code: 401, error: 'Wrong PIN' };
  }

  // How long a profile's PIN is (kept beside the hash, so making someone an admin can check it): set with the
  // PIN, and learned the next time a PIN made before this was kept is entered right
  async function noteLen(p, pin) {
    if (!p.pin || p.pin.len || !pin) return;
    if (await pinMatches(p, pin)) { p.pin.len = String(pin).length; save(); }
  }
  // Add (no id) or change a person. body: { name, color, admin, pin, kids, allow } ; pin: '' = keep, null = remove.
  // kids: a kid's profile sees only the categories in allow (a list of the playlist's group names),
  // less the single channels in block (the player's channel keys: host/[type/]id).
  // needPinForAdmin: the proxy has a PIN, so an admin's profile must have one too.
  async function saveOne(body, id, needPinForAdmin) {
    const old = id ? get(id) : null;
    if (id && !old) return { code: 404, error: 'No such profile' };
    const name = String(body.name == null ? (old && old.name) || '' : body.name).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 30);
    if (!name) return { code: 400, error: 'Give the profile a name' };
    if (list.some(p => p !== old && p.name.toLowerCase() === name.toLowerCase())) return { code: 400, error: `There is already a profile called ${name}` };
    if (!old && list.length >= MAX_PEOPLE) return { code: 400, error: `Up to ${MAX_PEOPLE} profiles` };
    const color = COLORS.includes(body.color) ? body.color : (old ? old.color : freeColor());
    let admin = body.admin === undefined ? !!(old && old.admin) : !!body.admin;
    if (!list.length) admin = true;   // the first profile is the admin
    if (old && old.admin && !admin && admins().length === 1) return { code: 400, error: 'There must be at least one admin' };
    let pin = old ? old.pin : null;
    if (body.pin === null) pin = null;
    else if (typeof body.pin === 'string' && body.pin !== '') {
      if (!/^\S{4,20}$/.test(body.pin)) return { code: 400, error: 'A PIN is 4 to 20 characters, no spaces' };
      if (admin && body.pin.length < ADMIN_PIN_MIN) return { code: 400, error: `An admin’s PIN needs ${ADMIN_PIN_MIN} or more characters` };
      const salt = crypto.randomBytes(16).toString('hex');
      pin = { salt, hash: await hashPin(body.pin, salt), len: body.pin.length };
    }
    // Becoming an admin (or staying one) with a PIN kept from before: it must meet the admin rule too. A PIN
    // whose length isn't known yet (set before lengths were kept) needs a new one.
    if (admin && pin && pin === (old && old.pin) && !(old && old.admin && !(pin.len < ADMIN_PIN_MIN)) && !(pin.len >= ADMIN_PIN_MIN))
      return { code: 400, error: `To make ${name} an admin, give them a new PIN of ${ADMIN_PIN_MIN} or more characters` };
    if (admin && !pin && needPinForAdmin) return { code: 400, error: 'An admin’s profile needs a PIN, so nobody else can open it' };
    const kids = body.kids === undefined ? !!(old && old.kids) : !!body.kids;
    if (kids && admin) return { code: 400, error: 'A kid’s profile can’t be an admin' };
    let allow = old && Array.isArray(old.allow) ? old.allow : [];
    if (Array.isArray(body.allow)) allow = [...new Set(body.allow.filter(x => typeof x === 'string').map(x => x.replace(/[\u0000-\u001f]/g, '').slice(0, 120)).filter(Boolean))].slice(0, 1000);
    let block = old && Array.isArray(old.block) ? old.block : [];
    if (Array.isArray(body.block)) block = [...new Set(body.block.filter(x => typeof x === 'string').map(x => x.replace(/[\u0000-\u001f]/g, '').slice(0, 300)).filter(Boolean))].slice(0, 2000);
    const p = old || { id: crypto.randomBytes(5).toString('hex'), created: Date.now() };
    Object.assign(p, { name, color, admin, pin, kids, allow: kids ? allow : [], block: kids ? block : [] });
    // Simple view (fewer buttons, plainer words) starts on for a new profile, except the first (the admin's own)
    // and admins; each person can switch it on their own screen (the synced key crumbelton_simple wins)
    if (!old) p.simple = !admin && list.length > 0;
    if (!old) list.push(p);
    fails.delete(p.id);
    save();
    return { code: old ? 200 : 201, person: p, first: !old && list.length === 1 };
  }

  function removeOne(id) {
    const p = get(id);
    if (!p) return { code: 404, error: 'No such profile' };
    if (p.admin && admins().length === 1) return { code: 400, error: 'This is the only admin. Make someone else an admin first.' };
    list = list.filter(x => x !== p);
    save();
    return { code: 200, person: p };
  }

  // An adult's PIN (any profile that is not a kid's and has a PIN): which adult, or null. Doesn't count wrong
  // tries per profile (the caller counts them for the device).
  async function adultByPin(pin) {
    if (!pin) return null;
    for (const p of list) {
      if (p.kids || !p.pin) continue;
      if (await pinMatches(p, pin)) { await noteLen(p, pin); return p; }
    }
    return null;
  }

  return {
    COLORS, get, view, checkPin, saveOne, removeOne, adultByPin,
    any: () => list.length > 0,
    hasAdmin: () => admins().length > 0,
    list: () => list.map(view),
    nameOf: id => { const p = get(id); return p ? p.name : ''; },
  };
}

module.exports = { createPeople, COLORS };
