// Channel health (ROADMAP stage 5): how each channel copy has played in this household, built from the short summary
// the player sends after each sitting (start-up time, stalls, reconnects, whether it failed, picture height, average
// bitrate, minutes watched). Nothing here opens a stream: the figures come only from normal viewing.
//
// Kept in DATA_DIR/channel-health.json, shared by the household, keyed by the player's channel key: host + stream id
// for Xtream links, or "h:" + a hash of any other link. Never a link, a login or an address. Bounded: MAX_KEYS
// channels × MAX_SITTINGS sittings, each aged out after MAX_AGE; older sittings count for less (HALF_LIFE), so a copy
// that failed once gets another chance as time passes.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_KEYS = 2000, MAX_SITTINGS = 20, MAX_AGE = 30 * 864e5, HALF_LIFE = 7 * 864e5;
const NEUTRAL = 75;               // no score yet (the player's HEALTH_NEUTRAL)
const GAVE_UP_MS = 8000;          // leaving sooner without a picture says nothing about the channel
const NO_LOAD_MS = 20000;         // no picture for this long: it didn't load
const PER_SCREEN = 60, PER_SCREEN_MS = 10 * 60e3;   // reports one screen may send in 10 minutes
// host[:port]/[type/]id, as keyOfUrl makes it; or h:<32 hex>
const KEY_RE = /^(h:[0-9a-f]{32}|(\[[0-9a-f:.]{2,60}\]|[a-z0-9.-]{1,100})(:\d{1,5})?\/([a-z]{1,12}\/)?\d{1,12})$/i;

function validKey(k) { return typeof k === 'string' && KEY_RE.test(k); }
function num(v, max) { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0; }

/**
 * @param {{ dataDir: string, writePrivate: (file: string, text: string) => void, logErr?: Function, now?: () => number }} o
 */
function createHealth(o) {
  const file = path.join(o.dataDir, 'channel-health.json');
  const now = o.now || Date.now;
  const logErr = o.logErr || (() => {});
  /** @type {Map<string, Array<{t:number,w:number,s:number|null,st:number,rc:number,f:0|1,h:number,k:number,by:string,g?:number}>>} */
  const byKey = new Map();
  const sent = new Map();   // screen tag → report times
  let saveTimer = null;

  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [k, list] of Object.entries(d && d.channels || {})) if (validKey(k) && Array.isArray(list)) byKey.set(k, list.slice(-MAX_SITTINGS));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      logErr('[HEALTH] channel-health.json unreadable, starting afresh', e.message);
      try { fs.renameSync(file, file + '.bad-' + now()); } catch (_) {}
    }
  }
  prune();

  function prune() {
    const old = now() - MAX_AGE;
    for (const [k, list] of byKey) {
      const keep = list.filter(x => x && x.t > old);
      if (keep.length) byKey.set(k, keep); else byKey.delete(k);
    }
    if (byKey.size > MAX_KEYS) {
      const order = [...byKey].sort((a, b) => a[1][a[1].length - 1].t - b[1][b[1].length - 1].t);
      for (const [k] of order.slice(0, byKey.size - MAX_KEYS)) byKey.delete(k);
    }
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try { o.writePrivate(file, JSON.stringify({ channels: Object.fromEntries(byKey) })); }
    catch (e) { logErr('[HEALTH] save failed', e.message); }
  }
  function saveSoon() { if (!saveTimer) { saveTimer = setTimeout(save, 5000); if (saveTimer.unref) saveTimer.unref(); } }

  /** A sitting's summary from the player. screen: the session's stable id (stored only as a short hash). */
  function note(key, d, screen) {
    if (!validKey(key)) return { error: 'Bad channel key', code: 400 };
    const tag = crypto.createHash('sha256').update('screen:' + String(screen || '')).digest('hex').slice(0, 8);
    const t = now();
    const times = (sent.get(tag) || []).filter(x => x > t - PER_SCREEN_MS);
    if (times.length >= PER_SCREEN) return { error: 'Too many reports', code: 429 };
    times.push(t); sent.set(tag, times);
    if (sent.size > 500) for (const [s, l] of sent) if (!l.some(x => x > t - PER_SCREEN_MS)) sent.delete(s);
    const failed = d.failed === true;
    const startMs = d.startMs == null ? null : num(d.startMs, 120000);
    const watched = num(d.watchedSecs, 86400);
    // Left before any picture came: how long that screen waited (a slow start, not a failure)
    const gaveUp = !failed && startMs == null ? num(d.gaveUpMs, 120000) : 0;
    if (!failed && startMs == null && gaveUp < GAVE_UP_MS) return { error: 'Nothing to note: no picture and no failure', code: 400 };
    const list = byKey.get(key) || [];
    list.push({ t, w: watched, s: startMs, st: num(d.stalls, 999), rc: num(d.reconnects, 99), f: failed ? 1 : 0,
                h: num(d.height, 4320), k: num(d.kbps, 200000), by: tag, ...(gaveUp ? { g: gaveUp } : {}) });
    byKey.delete(key);                       // newest last: the oldest-updated go first when over MAX_KEYS
    byKey.set(key, list.slice(-MAX_SITTINGS));
    prune();
    saveSoon();
    return { key, health: summary(byKey.get(key)) };
  }

  /** What the sittings of one copy add up to, recent ones counting more. score: 0–100 (100: every sitting played cleanly;
   *  1 failure in 10 → 81; 4 stalls or reconnects an hour halves it). */
  function summary(list) {
    if (!list || !list.length) return null;
    const t = now();
    let wAll = 0, wFail = 0, hours = 0, trouble = 0;
    const screens = new Set(), troubled = new Set(), starts = [], heights = [];
    let lastFail = 0;
    for (const x of list) {
      if (x.g) { screens.add(x.by); continue; }   // left while it was still loading: counts for the load time below, not the score
      const w = Math.pow(0.5, Math.max(0, t - x.t) / HALF_LIFE);
      wAll += w;
      if (x.f) { wFail += w; lastFail = Math.max(lastFail, x.t); }
      hours += w * Math.max(x.w, 60) / 3600;
      if (!x.f) trouble += w * (x.st + x.rc);   // a failed sitting already counts as a failure
      screens.add(x.by);
      if (x.f || x.st || x.rc) troubled.add(x.by);
      if (x.s != null) starts.push(x.s);
      if (x.h) heights.push(x.h);
    }
    const failRate = wAll ? wFail / wAll : 0;
    const perHour = hours ? trouble / hours : 0;
    starts.sort((a, b) => a - b);
    // Load time: the newest five waits (a wait someone gave up on counts as at least that long)
    const waits = list.filter(x => x.s != null || x.g).slice(-5).map(x => x.s != null ? x.s : x.g).sort((a, b) => a - b);
    const noLoad = x => x.s == null && (x.f || x.g >= NO_LOAD_MS);
    let noLoadRow = 0;
    for (let i = list.length - 1; i >= 0 && noLoad(list[i]); i--) noLoadRow++;
    const newest = list[list.length - 1];
    return {
      sittings: list.length,
      fails: list.filter(x => x.f).length,
      score: wAll ? Math.round(100 * (1 - failRate) ** 2 / (1 + perHour / 4)) : NEUTRAL,
      troublePerHour: Math.round(perHour * 10) / 10,
      startMs: starts.length ? starts[Math.floor(starts.length / 2)] : null,
      height: heights.length ? Math.max(...heights) : 0,
      screens: screens.size,
      troubledScreens: troubled.size,
      lastFail: lastFail || null,
      last: newest.t,
      loads: waits.length,
      loadMs: waits.length ? waits[Math.floor(waits.length / 2)] : null,
      loadMin: waits.length ? waits[0] : null,
      loadMax: waits.length ? waits[waits.length - 1] : null,
      gaveUp: !!newest.g,          // the last one was left while still loading
      noLoadRow,                   // times in a row, up to now, that no picture came
    };
  }

  function all() {
    prune();
    const out = {};
    for (const [k, list] of byKey) out[k] = summary(list);
    return out;
  }
  function reset(key) { const had = byKey.delete(key); if (had) saveSoon(); return had; }
  function resetAll() { const n = byKey.size; byKey.clear(); save(); return n; }
  function flush() { if (saveTimer) save(); }

  return { note, all, reset, resetAll, flush, validKey, summary: k => summary(byKey.get(k)) };
}

module.exports = { createHealth, validKey, MAX_KEYS, MAX_SITTINGS, MAX_AGE };
