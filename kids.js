// Parental controls on the proxy: which category a channel link belongs to, so a kid's profile can only
// play (or record) channels in the categories an admin allowed. The page hides the rest; this refuses them,
// so a kid can't get round the page.
//
// The provider's guide has no ratings, so this goes by category (the playlist's group-title). A channel is
// known by its full identity: provider host, account, stream type and stream id (…/live/u/p/123.ts and
// …/live/u/p/123.m3u8 are one channel; /movie/u/p/123 is not live channel 123, and another account's 123 is
// not this one's). Other links by the whole address. The playlist comes from a saved login on the same host, else (an Xtream-style link
// …/live/<user>/<pass>/<id>) from that account's get.php. Each playlist is read at most every 6 hours.

const ADULT = /(^|[^a-z0-9])(xxx|adults?|porn\w*|18\s*\+|\+\s*18|for adults)([^a-z0-9]|$)/i;
const isAdult = s => ADULT.test(String(s || ''));

function chanKey(link) {
  try {
    const u = new URL(link);
    const host = u.host.toLowerCase();
    // Xtream: /[live|movie|series/]<user>/<pass>/<id>[.ext] (no type: live)
    const m = u.pathname.match(/^\/(?:(live|movie|series)\/)?([^/]+)\/[^/]+\/(\d+)(?:\.[a-z0-9]+)?$/i);
    if (m && !u.search) return ['x', host, decodeURIComponent(m[2]), (m[1] || 'live').toLowerCase(), m[3]].join('|');
    return 'a|' + host + u.pathname + u.search;
  } catch (e) { return ''; }
}

// The player's key for a channel (its keyOfUrl): host + [type/] + stream id, else the whole link. A kid's
// blocked channels are kept in this form, so the page and the proxy agree on which channel is meant.
function playerKey(link) {
  try {
    const u = new URL(link);
    const parts = u.pathname.split('/').filter(Boolean);
    const m = String(link).match(/\/(\d+)(?:\.\w{2,4})?(?:\?.*)?$/);
    if (m && (parts.length === 3 || parts.length === 4)) return `${u.host}/${parts.length === 4 ? parts[0] + '/' : ''}${m[1]}`;
  } catch (e) {}
  return String(link);
}

// A blocked channel's identity: host|type|id, from a player key (host/[type/]id) or a link. Any form of the same
// channel's link (with or without live/, any letter case, any extension) gives the same identity, so another form
// can't get past a block (security review 2026-12-18, F5). Anything else stays as it is.
function blockId(k) {
  const s = String(k || '');
  const m = /^([^/:]+(?::\d+)?)\/(?:(live|movie|series)\/)?(\d+)$/i.exec(s);
  if (m) return [m[1].toLowerCase(), (m[2] || 'live').toLowerCase(), m[3]].join('|');
  const c = chanKey(s);
  if (c.startsWith('x|')) { const [, host, , type, id] = c.split('|'); return [host, type, id].join('|'); }
  return s;
}
function isBlocked(person, link) {
  const block = person.block || [];
  if (!block.length) return false;
  const id = blockId(link), key = playerKey(link);
  return block.some(b => b === key || blockId(b) === id);
}

// #EXTINF:-1 tvg-id="…" group-title="US Locals",KMGH ABC  +  the link on the next line
// Line by line, so a big list is never held whole: only the map (group and name per channel) is kept
function playlistParser(maxChannels = 300000) {
  const map = new Map();
  let group = '', name = '', rest = '';
  function line(raw) {
    const l = raw.trim();
    if (!l) return;
    if (l.startsWith('#EXTINF')) {
      // copies (not slices): a slice would keep its whole download chunk in memory
      group = Buffer.from(((/group-title="([^"]*)"/i.exec(l) || [])[1] || '').slice(0, 200)).toString();
      name = Buffer.from(l.slice(l.lastIndexOf(',') + 1).trim().slice(0, 200)).toString();
    } else if (!l.startsWith('#')) {
      const k = chanKey(l);
      if (k && map.size < maxChannels) map.set(Buffer.from(k).toString(), { group, name });
      group = ''; name = '';
    }
  }
  return {
    map,
    push(text) {
      const t = rest + text, cut = t.lastIndexOf('\n') + 1;
      rest = t.slice(cut);
      if (rest.length > 64 * 1024) rest = '';   // no line is this long: skip it
      if (cut) for (const l of t.slice(0, cut).split('\n')) line(l);
    },
    end() { line(rest); rest = ''; return map; },
  };
}
function parsePlaylist(text) { const p = playlistParser(); p.push(text); return p.end(); }

function createKidGuard({ fetchRemote, savedLogins, log, logErr }) {
  const lists = new Map();   // playlist address → { at, map } or { pending }
  const MAX = 200 * 1024 * 1024;   // read as it arrives: only the channel map is kept

  function load(url) {
    const hit = lists.get(url);
    if (hit && hit.pending) return hit.pending;
    if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return Promise.resolve(hit.map);
    const pending = new Promise(resolve => {
      fetchRemote(url, remote => {
        if (remote.statusCode >= 400) { remote.resume(); resolve(null); return; }
        const parser = playlistParser();
        let size = 0;
        remote.setEncoding('utf8');
        remote.on('data', c => { size += c.length; if (size > MAX) { remote.destroy(); resolve(null); return; } parser.push(c); });
        remote.on('end', () => resolve(parser.end()));
        remote.on('error', () => resolve(null));
      }, () => resolve(null));
    }).then(map => {
      if (map) { lists.set(url, { at: Date.now(), map }); log('[KIDS] channel list read:', map.size, 'channels'); }
      else { lists.delete(url); logErr('[KIDS] could not read the channel list'); }
      while (lists.size > 6) lists.delete(lists.keys().next().value);
      return map;
    });
    lists.set(url, { pending });
    return pending;
  }

  // Where the channel list for this link may come from: saved logins on the same host first
  function sources(link) {
    let u; try { u = new URL(link); } catch (e) { return []; }
    const out = [];
    for (const p of savedLogins()) {
      try {
        if (p.mode === 'xtream' && new URL(p.url).host === u.host)
          out.push(`${p.url}/get.php?username=${encodeURIComponent(p.user)}&password=${encodeURIComponent(p.pass)}&type=m3u_plus&output=ts`);
        else if (p.mode === 'm3u' && p.url) out.push(p.url);
      } catch (e) {}
    }
    // No saved login at all (the PC without a PIN): the account's own list, from the link. Never when there are
    // saved logins: a link to some other host could bring a list that says whatever it likes
    const m = u.pathname.match(/^\/(?:live\/)?([^/]+)\/([^/]+)\/\d+(?:\.[a-z0-9]+)?$/i);
    if (m && !savedLogins().length) out.push(`${u.protocol}//${u.host}/get.php?username=${m[1]}&password=${m[2]}&type=m3u_plus&output=ts`);
    return [...new Set(out)];
  }

  // The channel's { group, name }, or null when no list knows it
  async function channelOf(link) {
    const k = chanKey(link);
    if (!k) return null;
    for (const src of sources(link)) {
      const map = await load(src);
      if (map && map.has(k)) return map.get(k);
    }
    return null;
  }

  // May this person (a kid's profile) watch this link? Unknown channels and adult-looking ones: no.
  async function allowed(person, link) {
    if (!person || !person.kids) return true;
    const c = await channelOf(link);
    if (!c) return false;
    if (isAdult(c.group) || isAdult(c.name)) return false;
    if (isBlocked(person, link)) return false;   // a single channel an admin blocked, in any form of its link
    return (person.allow || []).includes(c.group);
  }

  return { allowed, channelOf };
}

module.exports = { createKidGuard, isAdult, chanKey, parsePlaylist, playerKey, blockId };
