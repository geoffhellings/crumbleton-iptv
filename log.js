// Logging with the provider login masked (every log line goes through redact)
'use strict';
function redact(s, max = 140) {
  return String(s)
    .replace(/(username|password)=[^&\s]*/gi, '$1=***')
    // CDN-style secrets in query strings
    .replace(/([?&](?:token|auth|key|sig|signature|hash|pass|pwd|user)=)[^&\s"']*/gi, '$1***')
    // A link's path: only its last part is kept (logins sit in the path in many forms: /live/u/p/1.ts,
    // /hls/u/p/1.m3u8, /hlsr/<token>/u/p/…, /u/p/1.ts)
    .replace(/(https?:\/\/[^/\s?#"']+)\/[^\s?#"']*\/([^/\s?#"']*)/gi, '$1/…/$2')
    .replace(/(https?:\/\/)[^@/\s]*@/gi, '$1***@')
    .slice(0, max);
}
// x => redact(x): a bare .map(redact) would pass each value's position as redact's length limit
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a.map(x => redact(x)));
const logErr = (...a) => console.error(new Date().toLocaleTimeString(), ...a.map(x => redact(x)));

module.exports = { redact, log, logErr };
