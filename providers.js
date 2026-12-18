// Which hosts the proxy may fetch from (PROVIDER_HOSTS). createProviders({ setting, host, dataDir, savedLogins,
// log, logErr, writePrivate }) → { MODE, providerAllowed, knownProviderLink, learnHost, learnFromText }.
'use strict';
const fs = require('fs');
const path = require('path');

function createProviders({ setting, host: HOST, dataDir, savedLogins, log, logErr, writePrivate }) {
  // Where the proxy may fetch from (PROVIDER_HOSTS):
  //  - a list of host names (comma separated; a name also covers its subdomains): only those, any port;
  //  - "auto" (the default on a server, HOST not this PC only): the saved logins' hosts, and the hosts their
  //    answers point to (redirects, links in channel lists and HLS playlists, guide links), each on the port it
  //    was seen with; learned hosts are kept in DATA_DIR/provider-hosts.json. Admins may still try a new
  //    provider (adding a login), and channel logos may come from any public host on the usual web ports;
  //  - "*" (the default on this PC only): any public address.
  const PROVIDER_SETTING = (setting || (['127.0.0.1', 'localhost', '::1'].includes(HOST) ? '*' : 'auto')).trim().toLowerCase();
  const PROVIDER_MODE = PROVIDER_SETTING === 'auto' ? 'auto' : PROVIDER_SETTING === '*' || !PROVIDER_SETTING ? 'any' : 'list';
  const PROVIDER_HOSTS = PROVIDER_MODE === 'list' ? PROVIDER_SETTING.split(',').map(s => s.trim().replace(/^\*?\./, '')).filter(Boolean) : [];
  const LOGO_PORTS = new Set(['80', '443']);
  const LEARNED_FILE = path.join(dataDir, 'provider-hosts.json');
  const learnedHosts = new Set();
  try { for (const h of JSON.parse(fs.readFileSync(LEARNED_FILE, 'utf8')).hosts || []) if (typeof h === 'string') learnedHosts.add(h); } catch (e) {}
  let learnedSaveTimer = null;
  const hostPort = u => u.hostname.toLowerCase().replace(/\.$/, '') + ':' + (u.port || (u.protocol === 'https:' ? '443' : '80'));
  function savedHostPorts() {
    const out = new Set();
    for (const p of savedLogins()) { try { const u = new URL(p.url); if (/^https?:$/.test(u.protocol)) out.add(hostPort(u)); } catch (e) {} }   // not upload: links
    return out;
  }
  // Is this link on a host the providers use (auto mode)? Also true for any link when not in auto mode.
  function knownProviderLink(u) {
    if (PROVIDER_MODE !== 'auto') return true;
    const k = hostPort(u);
    return learnedHosts.has(k) || savedHostPorts().has(k);
  }
  // A provider pointed here (a redirect, a link in its list or playlist): it may be fetched from now on
  function learnHost(link) {
    if (PROVIDER_MODE !== 'auto') return;
    let u; try { u = new URL(link); } catch (e) { return; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    const k = hostPort(u);
    if (learnedHosts.has(k) || savedHostPorts().has(k)) return;
    if (learnedHosts.size >= 2000) return;
    learnedHosts.add(k);
    log('[HOSTS] a provider pointed to', u.hostname + (u.port ? ':' + u.port : ''), '- allowed from now on');
    if (!learnedSaveTimer) learnedSaveTimer = setTimeout(() => {
      learnedSaveTimer = null;
      try { writePrivate(LEARNED_FILE, JSON.stringify({ hosts: [...learnedHosts] })); } catch (e) { logErr('[HOSTS] could not save:', e.message); }
    }, 2000);
  }
  // The links in a text from a provider (a channel list or playlist) become known hosts
  function learnFromText(text) {
    if (PROVIDER_MODE !== 'auto') return;
    const seen = new Set();
    for (const m of String(text).matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
      let k; try { k = hostPort(new URL(m[0])); } catch (e) { continue; }
      if (seen.has(k)) continue;
      seen.add(k);
      learnHost(m[0]);
    }
  }
  // how: { admin } (an admin's screen: may try any public host), { logo } (any public host, web ports only)
  function providerAllowed(u, how = {}) {
    if (PROVIDER_MODE === 'any') return true;
    if (PROVIDER_MODE === 'list') {
      const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
      return PROVIDER_HOSTS.some(p => h === p || h.endsWith('.' + p));
    }
    if (knownProviderLink(u)) return true;
    if (how.admin) return true;
    if (how.logo) return LOGO_PORTS.has(u.port || (u.protocol === 'https:' ? '443' : '80'));
    return false;
  }

  return { MODE: PROVIDER_MODE, providerAllowed, knownProviderLink, learnHost, learnFromText };
}

module.exports = { createProviders };
