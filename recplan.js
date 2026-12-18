'use strict';
// Recording plan: how many provider streams scheduled and running recordings need at once.
//
// Pure functions over plain job objects, so they can be tested alone and used by recorder.js for extensions now
// and for full conflict warnings later (ROADMAP.md stage 3). Each recording of a channel needs one stream while it
// runs; two recordings of the same channel link at the same moment are counted once (recorder.js cuts such pairs so
// they meet, and a shared connection would serve both).

/**
 * @typedef {object} PlanJob
 * @property {string} id
 * @property {string} url     channel link (only compared, never returned)
 * @property {string} key     provider account (recorder accountKey)
 * @property {number} start   ms
 * @property {number} end     ms
 * @property {string} status  'scheduled' | 'recording' | others (ignored)
 */

const LIVE = new Set(['scheduled', 'recording']);

/**
 * The most streams the account needs at any moment of [from, to), counting `extra` as if it were already planned,
 * and the other recordings that overlap that window.
 * @param {PlanJob[]} jobs
 * @param {PlanJob} extra   the recording being made or changed (with its proposed start and end)
 * @param {number} from
 * @param {number} to
 * @returns {{ peak: number, others: PlanJob[] }}
 */
function peakNeed(jobs, extra, from, to) {
  const others = jobs.filter(j => j !== extra && j.id !== extra.id && LIVE.has(j.status) && j.key === extra.key
    && j.start < to && from < j.end);
  const all = [...others, extra].filter(j => j.start < to && from < j.end);
  // Sweep the moments where something starts (or the window opens): the need only rises there
  const moments = [from, ...all.map(j => j.start).filter(t => t > from && t < to)];
  let peak = 0;
  for (const t of moments) {
    const links = new Set(all.filter(j => j.start <= t && t < j.end).map(j => j.url));
    peak = Math.max(peak, links.size);
  }
  return { peak, others };
}

/**
 * The stretches of time when an account's recordings need more streams than it has (scheduled and running only;
 * the same link counted once), from `from` on. Consecutive overloaded moments are merged.
 * @param {PlanJob[]} jobs
 * @param {string} key
 * @param {number} max      streams allowed (0 = no limit: never overloaded)
 * @param {number} [from]
 * @returns {{ start: number, end: number, need: number, ids: string[] }[]}
 */
function overloads(jobs, key, max, from = -Infinity) {
  if (!max) return [];
  const live = jobs.filter(j => LIVE.has(j.status) && j.key === key && j.end > from);
  const marks = [...new Set(live.flatMap(j => [Math.max(j.start, from), j.end]))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < marks.length - 1; i++) {
    const t = marks[i];
    const on = live.filter(j => j.start <= t && t < j.end);
    const need = new Set(on.map(j => j.url)).size;
    if (need <= max) continue;
    const last = out[out.length - 1];
    if (last && last.end === t) {
      last.end = marks[i + 1];
      last.need = Math.max(last.need, need);
      for (const j of on) last.ids.add(j.id);
    } else {
      out.push({ start: t, end: marks[i + 1], need, ids: new Set(on.map(j => j.id)) });
    }
  }
  return out.map(w => ({ start: w.start, end: w.end, need: w.need, ids: [...w.ids] }));
}

/**
 * How many distinct channels the account's recordings need at the moment t.
 * @param {PlanJob[]} jobs
 * @param {string} key
 * @param {number} t
 */
function needAt(jobs, key, t) {
  return new Set(jobs.filter(j => LIVE.has(j.status) && j.key === key && j.start <= t && t < j.end).map(j => j.url)).size;
}

module.exports = { peakNeed, overloads, needAt };
