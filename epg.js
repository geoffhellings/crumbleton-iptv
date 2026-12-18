// The TV guide (XMLTV): read as it downloads, only the shows from 2 h ago to 26 h ahead kept, cached 2 h.
// createGuides({ fetchRemote, log, logErr }) → { getGuide, serveEpg, serveEpgDesc }.
'use strict';
const zlib = require('zlib');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function xmlText(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
      ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, ''), e[1].toLowerCase() === 'x' ? 16 : 10) || 32)
      : (ENT[e] ?? m))
    .trim();
}
// Tags some providers put into show titles as small raised letters: "Jeopardy! ᴺᵉʷ", "News at 11 ᴸᶦᵛᵉ".
// A tag starts with a raised capital (so "4ᵗʰ" stays as it is). titleTags → { title without them, tags: ['NEW', 'LIVE'] }.
// The player has the same rule (showTags in player.html).
const TAG_RE = /[\u1d2c-\u1d42\u2c7d][\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d9b-\u1dbf\u2071\u207f\u2090-\u209c\u2c7d]+/g;
const SMALL_CAPS = { 'ɪ': 'I', 'ʟ': 'L', 'ɴ': 'N', 'ʀ': 'R', 'ʏ': 'Y', 'ʙ': 'B', 'ɢ': 'G', 'ʜ': 'H' };
function titleTags(title) {
  const tags = [];
  const s = String(title == null ? '' : title);
  const t = s.replace(TAG_RE, m => {
    const w = m.normalize('NFKD').replace(/[ɪʟɴʀʏʙɢʜ]/g, c => SMALL_CAPS[c]).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (w && !tags.includes(w)) tags.push(w);
    return ' ';
  }).replace(/\s{2,}/g, ' ').trim();
  return { title: t || s.trim(), tags };
}
function xmltvTime(t) {   // 20261213190000 +0000
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(t || '');
  if (!m) return 0;
  let ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) { const sign = m[7][0] === '-' ? -1 : 1; ms -= sign * (+m[7].slice(1, 3) * 60 + +m[7].slice(3)) * 60000; }
  return Math.round(ms / 1000);
}
// One channel's shows [[start, stop, title]…] from the cached guide, for series recordings. Cuts that
// channel's array out of the guide's JSON text instead of parsing all of it (a big guide stays small in memory).
function guideSlice(json, id) {
  const at = json.indexOf(JSON.stringify(String(id)) + ':[');
  if (at < 0) return [];
  let i = json.indexOf(':[', at) + 1, depth = 0, inStr = false;
  const from = i;
  for (; i < json.length; i++) {
    const c = json[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) break;
  }
  try { return JSON.parse(json.slice(from, i + 1)); } catch (e) { return []; }
}

function createGuides({ fetchRemote, log, logErr }) {
  const epgCache = new Map();   // url → { at, gz, json }  or { pending: Promise }
  // A string of its own: a slice of a big text (V8 keeps the whole text alive for a slice of it) copied out, so a
  // kept guide title doesn't hold its whole download chunk in memory (a 135 MB guide ran out of memory)
  const ownString = s => Buffer.from(s, 'utf8').toString('utf8');
  function buildEpg(targetUrl) {
    return new Promise((resolve, reject) => {
      fetchRemote(targetUrl, (remote) => {
        if (remote.statusCode >= 400) { remote.resume(); reject(new Error(`Provider returned HTTP ${remote.statusCode}`)); return; }
        const now = Date.now() / 1000, from = now - 2 * 3600, to = now + 26 * 3600;
        const ch = Object.create(null);   // no prototype: a channel id like "__proto__" is just a key
        const descs = Object.create(null);   // id → [[start, description]…], sent one channel at a time (/epg/desc)
        let buf = '', count = 0, kept = 0, size = 0, ended = false;
        remote.setEncoding('utf8');
        remote.on('data', chunk => { try {
          size += chunk.length;
          if (size > 600 * 1024 * 1024) { remote.destroy(new Error('Guide file too large')); return; }
          buf += chunk;
          // Plain searches, each part read once (a regex over the whole buffer, re-run on every chunk,
          // took seconds on a file of unclosed tags)
          let pos = 0;
          for (;;) {
            const open = buf.indexOf('<programme', pos);
            if (open < 0) { pos = Math.max(pos, buf.length - 16); break; }
            if (!/[\s>]/.test(buf[open + 10] || '')) { if (open + 10 >= buf.length) { pos = open; break; } pos = open + 10; continue; }
            const gt = buf.indexOf('>', open);
            if (gt < 0) { pos = open; break; }
            const close = buf.indexOf('</programme>', gt);
            if (close < 0) { pos = open; break; }
            pos = close + 12;
            if (close - gt > 64 * 1024) continue;   // one show this big is junk
            count++;
            const m = [null, buf.slice(open + 10, gt), buf.slice(gt + 1, close)];
            const a = m[1];
            const start = xmltvTime((/start="([^"]*)"/.exec(a) || [])[1]);
            const stop = xmltvTime((/stop="([^"]*)"/.exec(a) || [])[1]);
            if (!start || stop < from || start > to) continue;
            const id = ownString(xmlText((/channel="([^"]*)"/.exec(a) || [])[1] || ''));
            const tm = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2]);
            const title = tm ? ownString(xmlText(tm[1])) : '';
            if (!id || !title) continue;
            (ch[id] || (ch[id] = [])).push([start, stop, title]);
            const dm = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2]);
            const desc = dm ? ownString(xmlText(dm[1]).replace(/\s+/g, ' ').slice(0, 600)) : '';
            if (desc) (descs[id] || (descs[id] = [])).push([start, desc]);
            kept++;
          }
          buf = buf.slice(pos);
          if (buf.length > 1024 * 1024) buf = buf.slice(-64 * 1024);   // no closing tag in sight: drop junk
        } catch (err) { remote.destroy(err); } });
        remote.on('end', () => { try {
          ended = true;
          Object.values(ch).forEach(list => list.sort((x, y) => x[0] - y[0]));
          const json = JSON.stringify({ at: Math.round(now), ch });
          Object.values(descs).forEach(list => list.sort((x, y) => x[0] - y[0]));
          const descJson = JSON.stringify(descs);
          log(`[EPG] ${count} shows read, ${kept} kept for ${Object.keys(ch).length} channels, ${(json.length / 1048576).toFixed(1)} MB (+${(descJson.length / 1048576).toFixed(1)} MB descriptions)`);
          zlib.gzip(json, (err, gz) => err ? reject(err) : resolve({ at: Date.now(), json, gz, kept, descJson }));
        } catch (err) { reject(err); } });
        remote.on('error', reject);
        remote.on('close', () => { if (!ended) reject(new Error('Guide download was cut off')); });
      }, reject);
    });
  }
  // The guide for a provider address: cached 2 h, one download at a time (the player's /epg and series recordings)
  function epgHit(targetUrl) {
    const key = targetUrl;
    let hit = epgCache.get(key);
    if (hit && hit.at && Date.now() - hit.at > 2 * 3600 * 1000) { epgCache.delete(key); hit = null; }
    // A download still "pending" after 10 minutes is stuck: start again
    if (hit && hit.pending && Date.now() - hit.started > 10 * 60 * 1000) { epgCache.delete(key); hit = null; }
    if (!hit) {
      hit = { pending: buildEpg(targetUrl), started: Date.now() };
      epgCache.set(key, hit);
      while (epgCache.size > 4) epgCache.delete(epgCache.keys().next().value);   // keep at most 4 guides
      hit.pending.then(v => { if (v.kept) epgCache.set(key, v); else epgCache.delete(key); }, () => epgCache.delete(key));
    }
    return hit;
  }
  function getGuide(targetUrl) {
    const hit = epgHit(targetUrl);
    return (hit.pending || Promise.resolve(hit)).then(v => ({ channel: id => guideSlice(v.json, id), descs: id => guideSlice(v.descJson || '{}', id) }));
  }
  // One channel's descriptions [[start, text]…] (GET /epg/desc?url=&id=), from the guide /epg already loaded
  function serveEpgDesc(req, res, targetUrl, id) {
    const hit = epgHit(targetUrl);
    const send = v => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(guideSlice(v.descJson || '{}', id))); };
    if (hit.pending) hit.pending.then(send, err => { if (!res.headersSent) { res.writeHead(502); res.end(err.message); } });
    else send(hit);
  }
  function serveEpg(req, res, targetUrl) {
    const hit = epgHit(targetUrl);
    const send = v => {
      const gzipOk = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache',
        ...(gzipOk ? { 'Content-Encoding': 'gzip' } : {}) });
      res.end(gzipOk ? v.gz : v.json);
    };
    if (hit.pending) hit.pending.then(send, err => {
      logErr('[EPG ERROR]', err.message);
      if (!res.headersSent) { res.writeHead(502); res.end(err.message); }
    });
    else send(hit);
  }

  return { getGuide, serveEpg, serveEpgDesc };
}

module.exports = { createGuides, guideSlice, xmlText, xmltvTime, titleTags };
