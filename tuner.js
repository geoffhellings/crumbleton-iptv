// CRUMBELTON as a Plex tuner (docs/design/plex-tuner.md): pretends to be an HDHomeRun network tuner so Plex's
// Live TV can show, play and record the channels an admin chose. It runs on its own port (TUNER_PORT), which
// the server publishes on 127.0.0.1 only: Plex, installed on the server itself, is the only thing meant to reach it.
// Every stream is counted against the account's limit and shown in Who's watching; the provider login never
// leaves the proxy (Plex gets tuner addresses with channel numbers, and logo links that hold no login).
'use strict';
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const fs = require('fs');
const net = require('net');
const { isPrivateIP } = require('./upstream');
const { titleTags } = require('./epg');

const MAX_CHANNELS = 500;
const LIST_KEEP_MS = 6 * 3600 * 1000;      // the provider's full channel list, kept 6 hours
const GUIDE_KEEP_MS = 30 * 60 * 1000;      // guide.xml, kept 30 minutes
const MAX_LIST_BYTES = 200 * 1024 * 1024;  // a channel list larger than this is refused

/**
 * One channel of the provider's list, as the tuner keeps it (copies, never slices of the download).
 * @typedef {object} Channel
 * @property {string} key      host + stream id, the same key the player uses for favourites
 * @property {string} name
 * @property {string} group
 * @property {string} tvgId    the guide's channel id ('' if none)
 * @property {string} logo     the logo link ('' if none)
 * @property {string} chno     the provider's channel number ('' if none)
 * @property {string} link     the real stream link (holds the login: stays on the proxy)
 */

/**
 * The tuner's settings (DATA_DIR/tuner.json).
 * @typedef {object} TunerSettings
 * @property {boolean} enabled
 * @property {string} login         which saved login: host|account tag (no password)
 * @property {string} profile       whose favourites Plex gets (a person id, or '' = the shared ones)
 * @property {string[]} categories  categories (group names) added to the favourites
 * @property {string} deviceId      8 hex digits, stable
 * @property {Object<string, number>} numbers  channel key → GuideNumber, kept for good
 */

const own = s => Buffer.from(String(s), 'utf8').toString('utf8');

// The same key the player keeps favourites by (player.html keyOfUrl): host/[live/]<stream id>
function keyOfLink(link) {
  try {
    const u = new URL(link);
    const parts = u.pathname.split('/').filter(Boolean);
    const m = /\/(\d+)(?:\.\w{2,4})?$/.exec(u.pathname);
    if (m && (parts.length === 3 || parts.length === 4)) return `${u.host}/${parts.length === 4 ? parts[0] + '/' : ''}${m[1]}`;
  } catch (e) {
    return '';   // not a link: no key, the channel is skipped
  }
  return link;
}

// The channel name without quality tags (the player's nameWithoutTags rules): Plex shows it as the channel name
const SUP = { 'ᴴ': 'H', 'ᴰ': 'D', 'ᵁ': 'U', 'ᴿ': 'R', 'ᴬ': 'A', 'ᵂ': 'W', 'ᶠ': 'F', 'ˢ': 'S', 'ᵖ': 'P', '⁴': '4', 'ᴷ': 'K' };
function plainName(name) {
  const plain = String(name || '').replace(/[ᴴᴰᵁᴿᴬᵂᶠˢᵖ⁴ᴷ]+/g, m => ' ' + [...m].map(c => SUP[c] || '').join('') + ' ');
  const cleaned = plain
    .replace(/(^|[\s|:\-–(\[])(4K|UHD|2160P?|FHD|1080[PI]?|HD|720P?|SD|(25|30|50|60) ?FPS|HEVC|H\.? ?265)(?=$|[\s|)\]])/gi, '$1')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/[\s\-–|:(\[\]]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || String(name || '').trim();
}

const xmlEsc = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c])
  // characters XML 1.0 doesn't allow
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

/**
 * The logo link Plex may fetch for a channel, or '' for none. Plex's own image fetcher loads it (it refuses this
 * machine's own addresses, so a relay on 127.0.0.1 can't be used). A link that holds a saved login's username or
 * password, carries user:pass@, or names this machine or a private address (unless allowPrivate) gets no logo.
 * @param {string} link
 * @param {{ logins: object[], allowPrivate?: boolean }} o
 */
function plexLogoLink(link, { logins, allowPrivate = false }) {
  let u;
  try { u = new URL(link); } catch (e) { return ''; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return '';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowPrivate && (host === 'localhost' || host.endsWith('.localhost') || (net.isIP(host) && isPrivateIP(host)))) return '';
  let plain = link;
  try { plain = decodeURIComponent(link); } catch (e) { /* not %-encoded text: check it as it is */ }
  for (const l of logins) {
    for (const secret of [l && l.user, l && l.pass]) {
      if (typeof secret !== 'string' || !secret) continue;
      if (link.includes(secret) || plain.includes(secret) || link.includes(encodeURIComponent(secret))) return '';
    }
  }
  return link;
}

function xmltvTime(seconds) {
  const d = new Date(seconds * 1000);
  const two = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())} +0000`;
}

/**
 * Reads an M3U channel list as it arrives, keeping small records only.
 * @returns {{ push: (text: string) => void, end: () => { channels: Channel[], guideUrl: string } }}
 */
function m3uReader() {
  const channels = [];
  let guideUrl = '', info = null, rest = '';
  function line(raw) {
    const text = raw.trim();
    if (!text) return;
    if (text.startsWith('#EXTM3U')) {
      const m = /(?:x-tvg-url|url-tvg)="([^"]+)"/i.exec(text);
      if (m) guideUrl = own(m[1].split(',')[0].trim());
      return;
    }
    if (text.startsWith('#EXTINF')) {
      const attr = name => own(((new RegExp(name + '="([^"]*)"', 'i').exec(text) || [])[1] || '').slice(0, 300));
      info = {
        name: own(text.slice(text.lastIndexOf(',') + 1).trim().slice(0, 200)),
        group: attr('group-title').slice(0, 200),
        tvgId: attr('tvg-id').slice(0, 200),
        logo: attr('tvg-logo'),
        chno: attr('tvg-chno').slice(0, 10),
      };
      return;
    }
    if (text.startsWith('#') || !info) return;
    const key = keyOfLink(text);
    if (key) channels.push({ key: own(key), link: own(text), ...info });
    info = null;
  }
  return {
    push(chunk) {
      const text = rest + chunk;
      const lines = text.split('\n');
      rest = lines.pop();
      if (rest.length > 1024 * 1024) rest = '';   // a "line" of a megabyte isn't a playlist
      for (const l of lines) line(l);
    },
    end() {
      if (rest) line(rest);
      rest = '';
      return { channels, guideUrl };
    },
  };
}

/**
 * @param {object} o
 * @param {string} o.dataDir
 * @param {() => object[]} o.savedLogins             the real saved logins (server side only)
 * @param {() => object[]} [o.knownLogins]           every login known ({user, pass}), for plexLogoLink
 * @param {(login: object) => string} o.loginId      host|account tag for a saved login
 * @param {(login: object) => string} o.playlistUrlOf
 * @param {(login: object) => string} o.guideUrlOf   the login's XMLTV address ('' if none)
 * @param {Function} o.fetchRemote
 * @param {(url: string) => Promise<{channel: Function, descs: Function}>} o.getGuide
 * @param {(personId: string) => string[]} o.favouritesOf
 * @param {(personId: string) => object|null} o.personOf     a person (null if unknown)
 * @param {{ allowed: (person: object, link: string) => Promise<boolean> }} o.kidGuard
 * @param {object} o.streams   { accountKey, limitOf, inUse, waitForSlot, holdPlay, startStream }
 * @param {boolean} [o.allowPrivate]   logos on private addresses may go to Plex (ALLOW_PRIVATE, tests)
 * @param {() => number} o.endStreams   ends every open Plex stream (the tuner was turned off); returns how many
 * @param {Function} o.writePrivate
 * @param {Function} o.log
 * @param {Function} o.logErr
 */
// The first address of each of this machine's own IPv4 networks. In Docker that is the network's gateway, the
// host itself, and a connection to a port published on the host (127.0.0.1:5004:5004) arrives from it. Other
// containers on a shared network (Traefik's) arrive from their own addresses, so they don't pass.
function ownGateways() {
  const out = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal || !a.netmask) continue;
      const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
      const first = ip.map((b, i) => b & mask[i]);
      first[3] += 1;
      if (first.join('.') !== a.address) out.add(first.join('.'));
    }
  }
  return out;
}
const isLoopback = addr => addr === '::1' || /^127\./.test(addr);

function createTuner(o) {
  const FILE = path.join(o.dataDir, 'tuner.json');
  /** @type {TunerSettings} */
  let settings = { enabled: false, login: '', profile: '', categories: [], deviceId: '', numbers: {} };
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (saved && typeof saved === 'object') settings = Object.assign(settings, saved);
  } catch (e) {
    // no file yet (the tuner was never set up): the defaults above, tuner off
  }
  if (!/^[0-9a-f]{8}$/.test(settings.deviceId)) settings.deviceId = crypto.randomBytes(4).toString('hex');
  if (!settings.numbers || typeof settings.numbers !== 'object') settings.numbers = {};
  if (!Array.isArray(settings.categories)) settings.categories = [];

  function save() {
    try {
      o.writePrivate(FILE, JSON.stringify(settings));
    } catch (e) {
      o.logErr('[TUNER] could not save tuner.json:', e.message);
      throw e;   // the admin's save must not say "saved" when it wasn't
    }
  }

  // ── The provider's full list, one download at a time, kept 6 hours ──
  let list = null;   // { at, login, channels, guideUrl } or { pending: Promise, login }
  function currentLogin() {
    const logins = o.savedLogins();
    return logins.find(l => o.loginId(l) === settings.login) || logins[0] || null;
  }
  function loadList(login) {
    const id = o.loginId(login);
    if (list && list.login === id && (list.pending || Date.now() - list.at < LIST_KEEP_MS)) return list.pending || Promise.resolve(list);
    const pending = new Promise((resolve, reject) => {
      const reader = m3uReader();
      let size = 0;
      o.fetchRemote(o.playlistUrlOf(login), remote => {
        if (remote.statusCode >= 400) {
          remote.resume();
          reject(new Error(`the provider answered HTTP ${remote.statusCode}`));
          return;
        }
        remote.setEncoding('utf8');
        remote.on('data', chunk => {
          size += Buffer.byteLength(chunk);
          if (size > MAX_LIST_BYTES) {
            remote.destroy();
            reject(new Error('the channel list is too large'));
            return;
          }
          reader.push(chunk);
        });
        remote.on('end', () => {
          const { channels, guideUrl } = reader.end();
          resolve({ at: Date.now(), login: id, channels, guideUrl: o.guideUrlOf(login) || guideUrl });
        });
        remote.on('error', reject);
      }, reject);
    });
    list = { pending, login: id };
    pending.then(v => { if (list && list.pending === pending) list = v; },
      () => { if (list && list.pending === pending) list = null; });
    return pending;
  }

  // ── What Plex gets: the profile's favourites plus the chosen categories ──
  let lineupCache = null;   // { at, list, lineup, leftOut }
  /**
   * @returns {Promise<{ lineup: Array<Channel & {number: number, guideName: string}>, leftOut: {hls: number, cap: number, kids: number}, groups: string[], guideUrl: string }>}
   */
  async function lineup() {
    const login = currentLogin();
    if (!login) return { lineup: [], leftOut: { hls: 0, cap: 0, kids: 0 }, groups: [], guideUrl: '' };
    const full = await loadList(login);
    if (lineupCache && lineupCache.list === full && Date.now() - lineupCache.at < 60 * 1000) return lineupCache.value;
    const favs = new Set(o.favouritesOf(settings.profile));
    const cats = new Set(settings.categories);
    const person = settings.profile ? o.personOf(settings.profile) : null;
    const leftOut = { hls: 0, cap: 0, kids: 0 };
    const chosen = [];
    const seen = new Set();
    // Favourites first, then the ticked categories: when the cap is reached, it's category channels that are left out
    const candidates = [...full.channels.filter(ch => favs.has(ch.key)), ...full.channels.filter(ch => !favs.has(ch.key) && cats.has(ch.group))];
    for (const ch of candidates) {
      if (seen.has(ch.key)) continue;
      seen.add(ch.key);
      if (/\.m3u8(\?|$)/i.test(ch.link)) { leftOut.hls++; continue; }
      if (person && person.kids && !(await o.kidGuard.allowed(person, ch.link))) { leftOut.kids++; continue; }
      if (chosen.length >= MAX_CHANNELS) { leftOut.cap++; continue; }
      chosen.push(ch);
    }
    // Numbers: kept for good; a new channel takes the provider's number if it's free, else the next free one from
    // 10000 up (out of the way of numbers the provider may give channels later)
    const used = new Set(Object.values(settings.numbers));
    let changed = false, next = 10000;
    for (const ch of chosen) {
      if (settings.numbers[ch.key]) continue;
      const provided = /^\d{1,5}$/.test(ch.chno) ? Number(ch.chno) : 0;
      let n = provided && !used.has(provided) ? provided : 0;
      if (!n) { while (used.has(next)) next++; n = next; }
      settings.numbers[ch.key] = n;
      used.add(n);
      changed = true;
    }
    if (changed) save();
    const value = {
      lineup: chosen.map(ch => ({ ...ch, number: settings.numbers[ch.key], guideName: plainName(ch.name) }))
        .sort((a, b) => a.number - b.number),
      leftOut,
      groups: [...new Set(full.channels.map(ch => ch.group).filter(Boolean))].sort(),
      guideUrl: full.guideUrl,
    };
    lineupCache = { at: Date.now(), list: full, value };
    return value;
  }

  // ── The HDHomeRun addresses ──
  const json = (res, code, value) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  const off = res => {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('The Plex tuner is turned off in CRUMBELTON (Settings → Plex tuner)');
  };
  const failed = (res, err) => {
    o.logErr('[TUNER]', err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('Could not load the channel list');
    }
  };
  const baseOf = req => `http://${req.headers.host}`;

  function discover({ req, res }) {
    if (!settings.enabled) return off(res);
    const login = currentLogin();
    const base = baseOf(req);
    json(res, 200, {
      FriendlyName: 'CRUMBELTON',
      Manufacturer: 'Silicondust',
      ModelNumber: 'HDTC-2US',
      FirmwareName: 'hdhomeruntc_atsc',
      FirmwareVersion: '20200101',
      DeviceID: settings.deviceId.toUpperCase(),
      DeviceAuth: 'crumbelton',
      BaseURL: base,
      LineupURL: `${base}/lineup.json`,
      TunerCount: login ? (o.streams.limitOf(o.loginId(login)) || 2) : 0,
    });
  }
  function lineupStatus({ res }) {
    if (!settings.enabled) return off(res);
    json(res, 200, { ScanInProgress: 0, ScanPossible: 1, Source: 'Cable', SourceList: ['Cable'] });
  }
  function lineupJson({ req, res }) {
    if (!settings.enabled) return off(res);
    const base = baseOf(req);
    lineup().then(v => json(res, 200, v.lineup.map(ch => ({
      GuideNumber: String(ch.number), GuideName: ch.guideName, URL: `${base}/auto/v${ch.number}`,
    }))), err => failed(res, err));
  }
  function lineupPost({ res }) {
    if (!settings.enabled) return off(res);
    res.writeHead(200);
    res.end();
  }
  function deviceXml({ req, res }) {
    if (!settings.enabled) return off(res);
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    res.end(`<?xml version="1.0" encoding="UTF-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0"><URLBase>${xmlEsc(baseOf(req))}</URLBase>
<specVersion><major>1</major><minor>0</minor></specVersion>
<device><deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType><friendlyName>CRUMBELTON</friendlyName>
<manufacturer>Silicondust</manufacturer><modelName>HDTC-2US</modelName><modelNumber>HDTC-2US</modelNumber>
<serialNumber>${settings.deviceId}</serialNumber><UDN>uuid:${settings.deviceId}-crumbelton</UDN></device></root>`);
  }

  // GET /auto/v<n>: the channel's live MPEG-TS, counted like any screen's stream
  function stream({ req, res, query }) {
    if (!settings.enabled) return off(res);
    const number = Number(query.channel);
    lineup().then(async v => {
      const ch = v.lineup.find(x => x.number === number);
      if (!ch) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('No such channel on this tuner');
        return;
      }
      // a kid's profile as the source: checked again on every stream (fail closed if it can't be checked)
      const person = settings.profile ? o.personOf(settings.profile) : null;
      if (person && person.kids && !(await o.kidGuard.allowed(person, ch.link).catch(() => false))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Not on this profile');
        return;
      }
      if (res.destroyed) return;
      const key = o.streams.accountKey(ch.link);
      const max = o.streams.limitOf(key);
      const playId = 'plex-' + crypto.randomBytes(8).toString('hex');
      o.streams.waitForSlot(key, max, playId, ok => {
        if (res.destroyed) return;
        if (!ok) {
          o.log(`[TUNER] all tuners in use (${o.streams.inUse(key, playId)} of ${max})`);
          res.writeHead(503, { 'Content-Type': 'text/plain', 'X-HDHomeRun-Error': '805 All Tuners In Use' });
          res.end('All tuners in use');
          return;
        }
        o.log('[TUNER] Plex is watching', ch.guideName);
        o.streams.holdPlay(playId, key, res, { ch: ch.guideName, device: 'Plex', person: 'Plex tuner', link: ch.link, screen: 'plex' });
        o.streams.startStream(ch.link, res);
      });
    }, err => failed(res, err));
  }

  // GET /guide.xml: XMLTV for the offered channels only, from the guide the proxy already keeps
  let guideCache = null;   // { at, text, forList }
  function guideXml({ req, res }) {
    if (!settings.enabled) return off(res);
    lineup().then(async v => {
      if (guideCache && guideCache.forList === v && Date.now() - guideCache.at < GUIDE_KEEP_MS) return send(guideCache.text);
      let guide = null;
      if (v.guideUrl) {
        try {
          guide = await o.getGuide(v.guideUrl);
        } catch (err) {
          o.logErr('[TUNER] the guide could not be loaded:', err.message);   // channels still listed, without shows
        }
      }
      // every login the proxy knows of, not only Xtream ones (M3U links, uploaded lists: security review 2026-12-18, F12)
      const logins = o.knownLogins ? o.knownLogins() : o.savedLogins();
      const parts = ['<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="CRUMBELTON">\n'];
      for (const ch of v.lineup) {
        const logoLink = plexLogoLink(ch.logo, { logins, allowPrivate: o.allowPrivate });
        const icon = logoLink ? `<icon src="${xmlEsc(logoLink)}"/>` : '';
        parts.push(`<channel id="${ch.number}"><display-name>${ch.number} ${xmlEsc(ch.guideName)}</display-name>` +
          `<display-name>${xmlEsc(ch.guideName)}</display-name><display-name>${ch.number}</display-name>${icon}</channel>\n`);
      }
      for (const ch of v.lineup) {
        if (!guide || !ch.tvgId) continue;
        const descs = new Map(guide.descs(ch.tvgId).map(([start, text]) => [start, text]));
        for (const [start, stop, title] of guide.channel(ch.tvgId)) {
          const desc = descs.get(start);
          // "Show ᴺᵉʷ" → <title>Show</title> … <new/> (Plex marks it New); other tags stay readable: "News (Live)"
          const tt = titleTags(title), other = tt.tags.filter(x => x !== 'NEW');
          const shown = tt.title + other.map(x => ` (${x[0] + x.slice(1).toLowerCase()})`).join('');
          parts.push(`<programme start="${xmltvTime(start)}" stop="${xmltvTime(stop)}" channel="${ch.number}">` +
            `<title>${xmlEsc(shown)}</title>${desc ? `<desc>${xmlEsc(desc)}</desc>` : ''}${tt.tags.includes('NEW') ? '<new/>' : ''}</programme>\n`);
        }
      }
      parts.push('</tv>\n');
      const text = parts.join('');
      guideCache = { at: Date.now(), text, forList: v };
      send(text);
    }, err => failed(res, err));
    function send(text) {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : text);
    }
  }

  /** @type {import('./router').Route[]} */
  const routes = [
    { path: '/discover.json', methods: ['GET'], access: 'public', handler: discover },
    { path: '/lineup_status.json', methods: ['GET'], access: 'public', handler: lineupStatus },
    { path: '/lineup.json', methods: ['GET'], access: 'public', handler: lineupJson },
    { path: '/lineup.post', methods: ['POST', 'GET'], access: 'public', handler: lineupPost },
    { path: '/device.xml', methods: ['GET'], access: 'public', handler: deviceXml },
    { path: '/auto', methods: ['GET'], access: 'public', handler: stream },   // /auto/v<n>, see handleTunerRequest
    { path: '/guide.xml', methods: ['GET'], access: 'public', handler: guideXml },
  ];
  // The tuner's own listener: only these addresses. The network is the lock (127.0.0.1 on the server), so every
  // route is "public" to the router; what a browser on the server could send is refused before it (see handle).
  const router = require('./router').createRouter({
    routes, isSignedIn: () => true, isCrossSite: () => false, isAdmin: () => false, canManage: () => false,
    ownsPlay: () => true, logErr: o.logErr,
  });

  const clients = new Set((o.clients || []).map(a => String(a).trim()).filter(Boolean));
  let gatewayCache = null, gatewayAt = 0;
  const gateways = o.gateways || (() => {
    if (!gatewayCache || Date.now() - gatewayAt > 60000) { gatewayCache = ownGateways(); gatewayAt = Date.now(); }
    return gatewayCache;
  });

  function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
    // Only Plex, by the loopback address: a web page on the server pointing its own name at 127.0.0.1 (DNS
    // rebinding) has the wrong Host, and a page's request carries Origin / Sec-Fetch-Site
    // and only from this machine: the caller's own address, not just the Host it names, which anything able to reach
    // the port could forge (security review 2026-12-18, F7): loopback, the host through a published port (its gateway
    // address, see ownGateways), or an address in TUNER_CLIENTS
    const port = req.socket.localPort;
    const host = String(req.headers.host || '').toLowerCase();
    const site = req.headers['sec-fetch-site'];
    const from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (!(isLoopback(from) || clients.has(from) || gateways().has(from))) {
      o.logErr('[TUNER] refused a request from', from || '?', '(not this machine; add it to TUNER_CLIENTS if it is Plex)');
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host) ||
        req.headers.origin || (site && site !== 'none')) {
      o.logErr('[TUNER] refused a request that wasn’t from Plex on this machine:', host || '?');
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    let pathname, query = {};
    try {
      const u = new URL(req.url, 'http://x');
      pathname = u.pathname;
      query = Object.fromEntries(u.searchParams);
    } catch (e) {
      res.writeHead(400);
      res.end();
      return;
    }
    // Numbered addresses: /auto/v123 → route /auto (the number as query.channel)
    const numbered = /^\/(auto)\/v(\d{1,6})$/.exec(pathname);
    if (numbered) {
      pathname = '/' + numbered[1];
      query = { channel: numbered[2] };
    } else if (pathname === '/auto') {
      pathname = '/not-found';
    }
    router.dispatch({ req, res, pathname, query });
  }

  // ── Admin settings (main proxy: GET/POST /tuner/settings, admins only) ──
  async function view() {
    const logins = o.savedLogins().map(l => ({ id: o.loginId(l), name: String(l.name || l.host || '') }));
    let info = { lineup: [], leftOut: { hls: 0, cap: 0, kids: 0 }, groups: [] }, error = '';
    if (logins.length) {
      try {
        info = await lineup();
      } catch (err) {
        error = 'Could not load the channel list: ' + err.message;
      }
    }
    return {
      enabled: settings.enabled, login: settings.login || (logins[0] ? logins[0].id : ''), profile: settings.profile,
      categories: settings.categories, logins, groups: info.groups, offered: info.lineup.length, leftOut: info.leftOut,
      max: MAX_CHANNELS, error,
    };
  }
  /** @param {object} body  { enabled, login, profile, categories } */
  function update(body, knownPeople) {
    if (!body || typeof body !== 'object') return 'Bad settings';
    if (typeof body.enabled !== 'boolean') return 'enabled must be true or false';
    const logins = o.savedLogins().map(l => o.loginId(l));
    if (typeof body.login !== 'string' || (body.login && !logins.includes(body.login))) return 'No such saved login';
    if (typeof body.profile !== 'string' || (body.profile && !knownPeople(body.profile))) return 'No such profile';
    if (!Array.isArray(body.categories) || body.categories.length > 200 ||
        !body.categories.every(c => typeof c === 'string' && c.length <= 200)) return 'Bad categories';
    settings.enabled = body.enabled;
    settings.login = body.login;
    settings.profile = body.profile;
    settings.categories = [...new Set(body.categories)];
    save();
    lineupCache = null;
    guideCache = null;
    o.log('[TUNER]', settings.enabled ? 'on' : 'off');
    if (!settings.enabled) {
      const ended = o.endStreams();
      if (ended) o.log('[TUNER] turned off: ended', ended, 'Plex stream(s)');
    }
    return '';
  }

  return { handle, view, update, lineup, routes, isEnabled: () => settings.enabled };
}

module.exports = { createTuner, plainName, plexLogoLink, keyOfLink, m3uReader };
