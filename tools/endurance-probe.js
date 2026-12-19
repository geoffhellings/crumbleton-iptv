// Loaded into the proxy with `node --expose-gc --require tools/endurance-probe.js server.js` by tools/endurance.js
// (RELIABILITY.md stage 6). Every 2 s it appends one JSON line to ENDURANCE_STATS: memory after a garbage collection,
// the proxy's open resources by kind (sockets, timers, file requests…) and, on Linux, its open file descriptors.
// The proxy itself is not changed. Its own timer is unref'd and shows as one Timeout.
'use strict';
const fs = require('fs');
const out = process.env.ENDURANCE_STATS;
if (out) {
  setInterval(() => {
    if (global.gc) global.gc();
    const m = process.memoryUsage();
    const res = {};
    for (const kind of process.getActiveResourcesInfo()) res[kind] = (res[kind] || 0) + 1;
    let fds = null;
    try { fds = fs.readdirSync('/proc/self/fd').length; } catch (e) { /* not Linux: no count */ }
    fs.appendFileSync(out, JSON.stringify({ t: Date.now(), rss: m.rss, heap: m.heapUsed, ext: m.external, res, fds }) + '\n');
  }, 2000).unref();
}
