// Sealed fields in the data files: the provider login (saved logins in settings.json) and the channel and guide
// links of recordings (recordings.json) are kept encrypted with AES-256-GCM. The key is not in the data
// folder's files: it comes from DATA_KEY (64 hex or 44 base64 characters), or a key file (KEY_FILE; Docker keeps
// it in its own volume, outside the nightly backup of the data). A missing key file is made on first start.
//
// A sealed value is a string "enc1:" + base64url(12-byte IV, 16-byte tag, ciphertext). Each field is sealed
// with a label (what it is), so a sealed value can't be moved into another field and still open.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIX = 'enc1:';

function parseKey(text) {
  const t = String(text || '').trim();
  if (/^[0-9a-f]{64}$/i.test(t)) return Buffer.from(t, 'hex');
  const b = Buffer.from(t, 'base64');
  return b.length === 32 ? b : null;
}

// { key, where } from DATA_KEY or the key file (made when missing); throws with a plain message if unusable
function loadKey({ env, file, log = () => {} }) {
  if (env) {
    const k = parseKey(env);
    if (!k) throw new Error('DATA_KEY must be 32 bytes: 64 hex characters or 44 base64 characters');
    return { key: k, where: 'DATA_KEY' };
  }
  try {
    const k = parseKey(fs.readFileSync(file, 'utf8'));
    if (!k) throw new Error(`the key file ${file} is not a 32-byte key`);
    try { fs.chmodSync(file, 0o600); } catch (e) {}
    return { key: k, where: file };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const k = crypto.randomBytes(32);
  fs.writeFileSync(file, k.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  log('[VAULT] made a new data key in', file);
  return { key: k, where: file };
}

function createVault(key) {
  const isSealed = v => typeof v === 'string' && v.startsWith(PREFIX);
  function seal(text, label) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(String(label)));
    const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
    return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
  }
  // The text; a value that isn't sealed (written before sealing) comes back as it is. Throws if it can't open
  // (another key, or changed).
  function open(v, label) {
    if (!isSealed(v)) return v;
    const b = Buffer.from(v.slice(PREFIX.length), 'base64url');
    if (b.length < 28) throw new Error('sealed value too short');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAAD(Buffer.from(String(label)));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
  const sealJson = (v, label) => seal(JSON.stringify(v), label);
  const openJson = (v, label) => isSealed(v) ? JSON.parse(open(v, label)) : v;
  return { seal, open, sealJson, openJson, isSealed };
}

module.exports = { loadKey, createVault, parseKey, PREFIX };
