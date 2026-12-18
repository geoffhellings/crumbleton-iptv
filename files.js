// Private files: owner-only (0600), written whole (a new file swapped in)
'use strict';
const fs = require('fs');
const path = require('path');
// Every file the proxy keeps in DATA_DIR is for it alone (logins, sessions, recordings list, crash log)
function lockDown(file) { try { fs.chmodSync(file, 0o600); } catch (e) {} }
function lockDownAll(DATA_DIR) {
  try { for (const f of fs.readdirSync(DATA_DIR)) { const p = path.join(DATA_DIR, f); if (fs.statSync(p).isFile()) lockDown(p); } } catch (e) {}
}
// Write a private file safely: a new file swapped in (a crash mid-write can't leave half a file), owner-only.
// OneDrive sometimes locks the swap: then write in place.
function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  try { fs.renameSync(tmp, file); }
  catch (e) { fs.writeFileSync(file, text, { mode: 0o600 }); try { fs.unlinkSync(tmp); } catch (_) {} }
  lockDown(file);
}

module.exports = { lockDown, lockDownAll, writePrivate };
