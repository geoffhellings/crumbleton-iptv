// Requests to the provider: never to a private or local address (checked on the address actually connected
// to, so DNS tricks don't work either), only to the provider's hosts (providers.js), redirects followed and
// cancellable. createUpstream({ allowPrivate, providers, log, logErr }) → { fetchRemote }.
'use strict';
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');

function isPrivateIP(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||   // carrier-grade NAT / Tailscale
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||   // IETF protocol / documentation
      (a === 198 && (b === 18 || b === 19)) ||             // benchmarking
      (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) ||   // documentation
      a >= 224;                               // multicast / reserved
  }
  if (net.isIPv6(ip)) {
    const g = ipv6Groups(ip);
    if (!g) return true;
    const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    const zero = n => g.slice(0, n).every(x => x === 0);
    if (zero(5) && g[5] === 0xffff) return isPrivateIP(v4(g[6], g[7]));   // ::ffff:a.b.c.d (mapped)
    if (zero(6)) return true;                                             // ::, ::1, ::a.b.c.d (old "compatible")
    if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 1 || isPrivateIP(v4(g[6], g[7]));   // NAT64
    if (g[0] === 0x2002) return isPrivateIP(v4(g[1], g[2]));             // 6to4
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;                  // documentation
    if (g[0] === 0x0100 && zero(4)) return true;                          // discard
    return (g[0] & 0xfe00) === 0xfc00 ||    // fc00::/7 unique local
      (g[0] & 0xffc0) === 0xfe80 ||         // link local
      (g[0] & 0xffc0) === 0xfec0 ||         // old site local
      (g[0] & 0xff00) === 0xff00;           // multicast
  }
  return true;
}
// "2001:db8::1" or "::ffff:1.2.3.4" → 8 numbers, or null
function ipv6Groups(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) { const p = m[2].split('.').map(Number); s = m[1] + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16); }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = x => x ? x.split(':').map(h => parseInt(h, 16)) : [];
  const head = part(halves[0]), tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const g = [...head, ...Array(Math.max(0, fill)).fill(0), ...tail];
  return g.length === 8 && g.every(x => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : null;
}


function createUpstream({ allowPrivate, providers, log, logErr }) {
  const ALLOW_PRIVATE = !!allowPrivate;
  const { providerAllowed, knownProviderLink, learnHost } = providers;
  // Custom DNS lookup: checks the address actually connected to (also stops DNS tricks)
  function safeLookup(hostname, options, callback) {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return callback(err);
      const list = Array.isArray(address) ? address : [{ address, family }];
      if (!ALLOW_PRIVATE && list.some(a => isPrivateIP(a.address))) {
        return callback(new Error(`Blocked private address for ${hostname}`));
      }
      callback(null, address, family);
    });
  }

  // Returns a handle: handle.cancel() stops the request, including any redirect still to come.
  // onError is called at most once, and never after cancel().
  function fetchRemote(targetUrl, onResponse, onError, redirectCount = 0, ctl = null, how = {}) {
    if (!ctl) {
      ctl = { req: null, cancelled: false, failed: false, how };
      ctl.cancel = () => { ctl.cancelled = true; if (ctl.req) ctl.req.destroy(); };
      ctl.fail = err => { if (ctl.failed || ctl.cancelled) return; ctl.failed = true; onError(err); };
    }
    const fail = ctl.fail;
    if (ctl.cancelled) return ctl;
    if (redirectCount > 8) { fail(new Error('Too many redirects')); return ctl; }
    let parsed;
    try { parsed = new URL(targetUrl); }
    catch (e) { fail(new Error('Invalid URL')); return ctl; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      fail(new Error('Only http/https allowed')); return ctl;
    }
    if (!providerAllowed(parsed, ctl.how)) {
      fail(new Error(`${parsed.hostname}${parsed.port ? ':' + parsed.port : ''} is not one of the provider's hosts (PROVIDER_HOSTS)`)); return ctl;
    }
    if (!ALLOW_PRIVATE && net.isIP(parsed.hostname.replace(/^\[|\]$/g, '')) &&
        isPrivateIP(parsed.hostname.replace(/^\[|\]$/g, ''))) {
      fail(new Error('Blocked private address')); return ctl;
    }

    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'GET',
      lookup: safeLookup,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Accept': '*/*',
        'Connection': 'keep-alive',
      },
      timeout: 20000,
    }, (remote) => {
      // A provider connection that drops must never take the whole proxy down
      remote.on('error', err => logErr('[UPSTREAM]', err.message));
      if ([301, 302, 303, 307, 308].includes(remote.statusCode) && remote.headers.location) {
        let loc;
        try { loc = new URL(remote.headers.location, parsed).href; }
        catch (e) { remote.resume(); fail(new Error('Bad redirect from provider')); return; }
        log(`[REDIRECT ${remote.statusCode}]`, loc);
        if (knownProviderLink(parsed)) learnHost(loc);   // a provider's own redirect (often to its CDN)
        remote.resume();
        fetchRemote(loc, onResponse, onError, redirectCount + 1, ctl);
        return;
      }
      if (ctl.cancelled) { remote.destroy(); return; }
      onResponse(remote, parsed.href);
    });
    ctl.req = req;
    req.on('error', fail);
    req.on('timeout', () => { fail(new Error('Request timed out')); req.destroy(); });
    req.end();
    return ctl;
  }


  return { fetchRemote, safeLookup };
}

/**
 * Does the start of a provider answer look like text (JSON, a channel list, a page) rather than a stream?
 * MPEG-TS starts with the sync byte 0x47; other media (fMP4, AAC, encrypted pieces) have control bytes early on.
 * Text has none in its first 512 bytes except tab, line feed and carriage return. Used where a body is relayed
 * byte for byte, so a text answer (which may echo the provider login) gets stand-ins instead.
 * @param {Buffer} chunk
 */
function looksLikeText(chunk) {
  if (!chunk || !chunk.length || chunk[0] === 0x47) return false;
  const n = Math.min(chunk.length, 512);
  for (let i = 0; i < n; i++) {
    const b = chunk[i];
    if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) return false;
  }
  return true;
}

module.exports = { createUpstream, isPrivateIP, ipv6Groups, looksLikeText };
