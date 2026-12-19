// Configuration: every environment variable the proxy reads, in one place, and the start-up gate.
// readConfig(env) is called once per load of server.js (tests load it again with new values), so nothing
// here is read at require time.
'use strict';
const path = require('path');

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const list = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

/**
 * @typedef {object} Config
 * @property {number} PORT
 * @property {string} HOST               where to listen; 127.0.0.1 = this PC only
 * @property {boolean} ALLOW_PRIVATE     fetch from private/local addresses too
 * @property {string} PIN                the house PIN ('' = none, this PC only)
 * @property {string} ADMIN_PIN          optional admin PIN
 * @property {number} ADMIN_MS           how long admin rights last after a PIN (ADMIN_MINUTES, default 60)
 * @property {number} MAX_STREAMS        default streams per account (0 = no limit)
 * @property {string} DATA_DIR
 * @property {string} SETTINGS_FILE
 * @property {string} SESSIONS_FILE
 * @property {string} KEY_FILE           the data key (KEY_FILE, default DATA_DIR/.data.key)
 * @property {string} DATA_KEY           the data key itself, instead of the file
 * @property {string} RECORD_DIR
 * @property {number} RECORD_MIN_FREE_GB
 * @property {boolean} TRUST_PROXY       believe X-Forwarded-For / -Proto…
 * @property {string[]} TRUSTED_PROXIES  …only from these addresses or names
 * @property {string|undefined} PROVIDER_HOSTS  raw setting; providers.js works out the mode
 * @property {string[]} ALLOWED_HOSTS    extra host names answered without a PIN
 * @property {string} SIGNIN_HEADER      header a trusted proxy's sign-in (oauth2-proxy) fills with the account; '' = off
 * @property {number} TUNER_PORT         the Plex tuner's port (0 = no tuner)
 * @property {string} TUNER_HOST         where the tuner listens (default: HOST)
 * @property {string[]} TUNER_CLIENTS    more addresses that may use the tuner (default: only this machine)
 * @property {string} SOUND_FIX          'auto': convert Dolby Digital sound with ffmpeg for browsers that can't play it; 'off'
 * @property {string} SHARE_STREAMS      'on' (default): screens and recordings on the same channel share one provider connection; 'off'
 */

/** @param {NodeJS.ProcessEnv} env @param {string} appDir @returns {Config} */
function readConfig(env, appDir) {
  const DATA_DIR = env.DATA_DIR || path.join(appDir, 'data');
  const adminMinutes = Number(env.ADMIN_MINUTES);
  return {
    PORT: Number(env.PORT) || 3000,
    HOST: env.HOST || '127.0.0.1',
    ALLOW_PRIVATE: env.ALLOW_PRIVATE === '1',
    PIN: (env.PIN || '').trim(),
    // Optional second PIN: a signed-in browser that enters it (account menu → Admin…) becomes an admin
    ADMIN_PIN: (env.ADMIN_PIN || '').trim(),
    ADMIN_MS: (adminMinutes > 0 ? adminMinutes : 60) * 60 * 1000,
    MAX_STREAMS: Number(env.MAX_STREAMS) || 0,
    DATA_DIR,
    SETTINGS_FILE: path.join(DATA_DIR, 'settings.json'),
    SESSIONS_FILE: path.join(DATA_DIR, 'sessions.json'),
    KEY_FILE: env.KEY_FILE || path.join(DATA_DIR, '.data.key'),
    DATA_KEY: (env.DATA_KEY || '').trim(),
    // Recordings (video files): their own folder, so backups of DATA_DIR stay small. Docker: its own volume.
    RECORD_DIR: env.RECORD_DIR || path.join(DATA_DIR, 'recordings'),
    RECORD_MIN_FREE_GB: env.RECORD_MIN_FREE_GB === undefined ? 2 : Number(env.RECORD_MIN_FREE_GB),
    TRUST_PROXY: env.TRUST_PROXY === '1',
    TRUSTED_PROXIES: list(env.TRUSTED_PROXIES),
    PROVIDER_HOSTS: env.PROVIDER_HOSTS,
    ALLOWED_HOSTS: list(env.ALLOWED_HOSTS).map(host => host.toLowerCase()),
    // Sign-in in front of the proxy (Google through oauth2-proxy): a page visit from a TRUSTED_PROXIES address carrying
    // this header is signed in without the house PIN. Every route to the proxy must pass that sign-in (it sets the header).
    SIGNIN_HEADER: (env.SIGNIN_HEADER || '').trim().toLowerCase(),
    // The Plex tuner (tuner.js): its own port; the server publishes it on 127.0.0.1 only
    TUNER_PORT: Number(env.TUNER_PORT) || 0,
    TUNER_HOST: env.TUNER_HOST || env.HOST || '127.0.0.1',
    // Extra addresses allowed to use the tuner besides this machine (loopback and Docker's gateway), comma separated
    TUNER_CLIENTS: list(env.TUNER_CLIENTS),
    // Dolby Digital sound (soundfix.js, docs/design/nbc-sound.md): off unless set to auto
    SOUND_FIX: (env.SOUND_FIX || 'off').trim().toLowerCase(),
    // Stream sharing (channelhub.js): on unless set to off
    SHARE_STREAMS: (env.SHARE_STREAMS || 'on').trim().toLowerCase(),
  };
}

/**
 * Why the proxy must not start on the network with this configuration ('' = fine). Fails closed: a server
 * without a strong PIN, or believing forwarded addresses from anyone, doesn't start.
 * @param {Config} config
 */
function configProblem(config) {
  const { HOST, PIN, ADMIN_PIN, TRUST_PROXY, TRUSTED_PROXIES, SIGNIN_HEADER, SOUND_FIX, SHARE_STREAMS } = config;
  if (SOUND_FIX && !['off', 'auto'].includes(SOUND_FIX)) return 'SOUND_FIX must be off or auto';
  if (SHARE_STREAMS && !['on', 'off'].includes(SHARE_STREAMS)) return 'SHARE_STREAMS must be on or off';
  // The sign-in header is believed only from the named proxies, and only stands in for the PIN page
  if (SIGNIN_HEADER && !(TRUST_PROXY && TRUSTED_PROXIES.length)) return 'SIGNIN_HEADER needs TRUST_PROXY=1 and TRUSTED_PROXIES';
  if (SIGNIN_HEADER && !PIN) return 'SIGNIN_HEADER needs a PIN (without one there is no sign-in to stand in for)';
  if (LOCAL_HOSTS.includes(HOST)) return '';
  if (!PIN) return 'no PIN is set';
  if (PIN === 'change-me') return 'the PIN is still "change-me"';
  if (PIN.length < 8) return 'the PIN is shorter than 8 characters';
  if (ADMIN_PIN && ADMIN_PIN.length < 8) return 'ADMIN_PIN is shorter than 8 characters';
  if (ADMIN_PIN && ADMIN_PIN === PIN) return 'ADMIN_PIN is the same as PIN';
  if (TRUST_PROXY && !TRUSTED_PROXIES.length) return 'TRUST_PROXY=1 needs TRUSTED_PROXIES (the reverse proxy’s address or container name)';
  return '';
}

module.exports = { readConfig, configProblem, LOCAL_HOSTS };
