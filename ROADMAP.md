# CRUMBELTON feature roadmap (2026-12-17)

Branch `feature-roadmap`, from `798afa5` (v22 + player split + paused-reconnect fix, deployed). Desktop and laptop only.
The owner's brief: 8 stages, one at a time, each tested and committed; no deploy without the owner's say-so.
Out of scope: continue watching, sleep timers, mobile remote, mobile/TV redesigns.

## Status

| Stage | What | State | Commit |
|---|---|---|---|
| 0 | Analysis and plan | done; approved by the owner 2026-12-17 | 324f1ce |
| 1 | Recording extensions | done 2026-12-17: npm test 187 pass (2 skipped), browser 93/93 | see git log |
| 2 | Recording folders | done 2026-12-17: npm test 188 pass (2 skipped), browser 94/94 | see git log |
| 3 | Recording conflict detection | done 2026-12-17: npm test 196 pass (2 skipped), browser 99/99 (run with stage 6 in the tree); the conflict warning now waits for any notice already showing | see git log |
| 4 | Smart stream management (sharing) | done 2026-12-18: npm test 214 pass (2 skipped), browser 108/108; one earlier full run had tests/recordings-folders.test.js fail once at load (passed alone and in the next full run) | see git log |
| 5 | Channel health | done 2026-12-17: npm test 201 pass (2 skipped), browser 104/104 | see git log |
| 6 | Playback statistics overlay | done 2026-12-17: npm test 196 pass (2 skipped), browser 99/99 | see git log |
| 7 | Home screen | done 2026-12-17: npm test 201 pass (2 skipped); browser 101 pass + surfing.test.js failed in its setup once (passed 4 of 4 runs alone) | see git log |
| 8 | Start Over | done 2026-12-18: npm test 214 pass (2 skipped), browser 109/109 | see git log |

## Baseline

`cb5a2ca` (code identical to `798afa5`): `npm test` 178 pass, 2 skipped (real-ffmpeg tests, run on the server); `npm run test:browser`
92/92. Known intermittent CI failures (docs in CLAUDE.md "Waiting"): kid block search (BLOCK-SEARCH DIAG), two channels
(TWO-CHANNEL DIAG). A failure of one of these is pre-existing unless its DIAG shows otherwise.

## What already exists (reused, not rebuilt)

- Recorder (`recorder.js`): jobs with `start`/`end` (padding `PAD_BEFORE` 1 min, `PAD_AFTER` 2 min), shared jobs
  (`owners`, `addOwner`/`dropOwner`), series rules (`checkSeries` every 30 min, 26 h ahead, `keep`), back-to-back jobs on
  one channel cut to meet (one stream), "skip if every stream is in use" at start (`begin` → missed), `limitOf` (admin's
  Streams allowed per account), storage limit and Keep. Player: "RECORDINGS" in `player/js/10-recordings.js`, a flat
  list (`renderRecList`).
- Stream accounting (`server.js`): `plays` (sid → key, conns), `inUse(key)`, `waitForSlot`, Who's watching (`/watching`).
- Rewind (`timeshift.js`): one session per screen sitting already owns the upstream and fans it out to that screen's
  live viewer (`subs`) while keeping pieces (`createIndexer`): the base for sharing (stage 4) and Start Over (stage 8).
- Copies (`03-channels.js`): merged rows, `copyRank` (by name tags), per-browser choice `crumbelton_copy`, automatic
  `switchCopy` after failed retries or 3 freezes in 5 min (`noteFreeze`).
- Statistics (`04-playback.js`): `state.stats` (startup `firstFrameAt`, bytes/bitrate, reconnects, stalls, media info),
  the Stream details panel (`updateTechPanel`, every second): most of stage 6's data.
- Viewing history: `crumbelton_ch_plays` (most watched, decayed), recent, favourites, reminders, Later today, Live now.

## Plan and design (proposed)

**Stage 1, extensions.** Job fields `extendMins` (on top of `PAD_AFTER`, unchanged). POST `/recordings/extend?id=` {mins}
(owner or admin; 5/15/30/60/90 or custom 1–240) works for scheduled and running jobs: tick already stops at `j.end`.
Series rule `extendMins` default, applied to the jobs it schedules. Before applying, the conflict check (a small first
version of stage 3's calculator, in a new `recplan.js`) refuses or warns. Player: Extend menu on scheduled/running rows,
in the show card's Record and in the series form; the new finish time shows at once.

**Stage 2, folders.** Player only, from the job list: group by series rule, else by normalized title (`recName`);
folders show count and size, expand/collapse; sort date/title/size; search; grouped vs list view. Preferences in a
per-person synced key (`crumbelton_rec_view`, settings.js `PERSON_KEYS`). Bulk delete: POST `/recordings/delete-many`
{ids} running the existing per-id rules (Keep refused, shared recordings drop only your ownership). Running and
upcoming stay at the top, outside folders.

**Stage 3, conflicts.** `recplan.js`: for an account, a timeline of upstream needs (scheduled + running jobs with their
padding and extensions, series matches already in the guide, the same channel at the same time counted once) against
`limitOf`. Server answers `/recordings/plan` and every create/extend returns `conflicts`. The player warns before
confirming and offers: shorten/adjust, cancel one, a later airing (from the guide when present), or record anyway.
Priorities: a job field `priority` (normal/high); when recordings are due together and slots are short, higher
priority starts first. **A running recording or a live viewer is never stopped** (as today). Other profiles' jobs
appear as "another profile's recording, 8:00–9:00" (no title or channel) unless you're an admin. A warning when live
viewing may block an upcoming recording (Who's watching data, at the time it's due). Recalculated on every change and
when Streams allowed changes.

**Stage 4, stream sharing (architectural).** A new `channelhub.js`: one provider connection per (account, channel link,
sound mode) for MPEG-TS channels, fanned out to every authorized subscriber: live viewers on any screen, each screen's
rewind session (which stops owning a connection and reads from the hub) and recordings. A new subscriber starts at the
hub's last keyframe piece (the indexer already finds them), so mpegts.js gets a clean start. Each viewer keeps its own
sid/ts ownership, rewind, kid rules and slow-client drop; the hub ends when its last subscriber leaves. Accounting:
`inUse` counts hubs (real upstream connections); Who's watching shows each connection with its viewers. HLS channels,
or anything the hub can't parse, keep today's path. The Dolby fix runs per sound mode from the hub's bytes (local
ffmpeg, no extra provider connection). Conflicts (stage 3) then count a shared channel once.

**Stage 5, channel health.** The player sends a small summary after each sitting (startup ms, stalls, freezes,
reconnects, failure, resolution, bitrate, ended normally) to POST `/health` (app access); the server keeps
`DATA_DIR/channel-health.json`, keyed by channel key (no login), bounded (2,000 channels × last 20 sittings), aged out
after 30 days. Copy choice: Settings → "Pick copies by": Best picture (today's `copyRank`), Most reliable, or Balanced;
a manual pick still wins; a copy that failed gets a retry after its score decays. Local vs provider: failures seen on
several browsers/IPs → provider; only on one → "this screen". Settings → Channel health: list, per channel reset
(admins reset all). No background test streams.

**Stage 6, statistics overlay.** A small panel over the video (button in the controls bar, key `D`), built from
`state.stats`, `getVideoPlaybackQuality()` (dropped frames), the buffer, the copy and stage 5's health. Values marked
measured / estimated / not available. Drawn only while open. No links or hosts shown.

**Stage 7, home screen.** A Home view in the main area (sections: favourites, recent, most watched, on now, tonight,
recently recorded, upcoming and running recordings, reminders) from data the player already has; "on now"/"tonight"
from the guide data already loaded (no extra provider requests beyond today's guide fetches, no previews, nothing
plays). Sections can be hidden and reordered (per person). Startup view: Home or the player (per person, default the
player, so nothing changes until chosen). Kids see only allowed channels (the same filters).

**Stage 8, Start Over.** When the server's rewind copy reaches back to the current show's start (guide start vs
`/timeshift/info`), a Start over button plays the copy from that point (`serverRewind`); Go live unchanged. Hidden
otherwise; no buffer or connection changes.

## Recommended order

1 → 2 → 3 (recordings, one area, conflict engine before sharing) → 6 → 5 (overlay first, health builds on the same
stats) → 7 → 4 → 8. Sharing (4) is the riskiest change to streaming; doing it after the low-risk stages keeps them
shippable on their own, and 3's calculator is updated once for shared connections.

## Risks

- Stage 4 touches every stream path (live, rewind, recorder, Dolby fix, stream counting, admin Stop, kids recheck).
  Mitigation: TS only, a fallback to today's path, a `SHARE_STREAMS` switch (default on only after tests), fake-provider
  tests with 2–3 viewers, slow-viewer, switch-away and restart cases.
- Stage 3 priority: never stopping a running recording or viewer keeps today's promise; priority only orders starts.
- Stage 5 storage: bounded, no login in keys, decays; only the summary is sent, never links.
- Stage 7: must not slow start-up; Home renders from cached data.

## Stage notes

- **1 (done):** job/rule `extend` minutes (0–240, `j.end` includes it); POST `/recordings/extend?id=` {mins, force};
  `recplan.js` `peakNeed` checks the extra time only (or the whole recording when scheduled with extra time) against
  `limitOf`; 409 lists what's in the way (someone else's only by its time); the same channel's next recording starts at
  the new end; shared recordings: only longer unless admin; series-made jobs are always scheduled (force), as before.
  Recordings without extra time are not checked (unchanged; stage 3 adds that). Tests: tests/recordings-extend.test.js
  (9), tests/browser/recordings.test.js "extra time…". Screens checked at 1280×800: show card, Extra time dialog,
  conflict dialog, list.

- **2 (done):** player-only folders from the job list (`recFolderKey`: series id, else the title without tags); a
  folder of one shows as a plain row; view/order/open folders in the per-person synced key `crumbelton_rec_view`;
  search (title, channel, description) is not saved. Bulk delete POST `/recordings/delete-many` reuses the one-at-a-time
  rules and leaves kept ones (a single recording's own Delete button still deletes a kept one when you click it, as
  before). Found by the test: `display: flex` overrode `[hidden]` on the new bars (fixed with `[hidden]` rules).
  Tests: tests/recordings-folders.test.js, browser recordings "folders…".

- **3 (done):** every scheduled recording is now checked (before stage 3 only extensions were): 409 with the
  recordings in the way and `adjust` (a shorter stretch that fits) unless forced; series-made recordings are still
  always scheduled (force) and then show as clashes. Priority: `yieldsTo` in begin() — a normal recording doesn't
  start when an overloaded stretch holds it and a scheduled high-priority one; due ones start high first. Nothing
  running (recording or viewer) is stopped: the same promise as before. Live-viewing warnings: GET /recordings
  `warnings` for your recordings due within 30 min (viewers = inUse − running recordings). Recalculated on every
  GET, so schedules, series and Streams allowed changes show at once. Later airings come from the guide the screen
  has (same channel first, then `findShows`). Dropping padding alone can't fix back-to-back clashes (the other
  recording's padding still overlaps), so the "adjust times" way is start-after / end-before the clash instead.
  Tests: tests/recordings-conflicts.test.js (8), browser recordings "conflicts…".

- **6 (done):** player only, new file `player/js/14-stats-overlay.js` (`#stats-ov` over the video, `#ctrl-stats`, key
  D, per-browser `crumbelton_stats_ov`). Values from `state.stats` and the video element; frame rate is counted from
  `getVideoPlaybackQuality()` frames shown each second (measured), falling back to the stream's declared rate; bitrate
  is the rolling estimate (estimated). Sound conversion: the page knows only that it asked (`AAC_PARAM`), not whether
  the proxy converted, so that case is n/a. Channel health reads stage 5's figures (`channelHealthLine`) once they
  exist. Its own 1 s timer runs only while open. No link, host or stream id is shown (the info panel's Details still
  shows the host and id, as before). Tests: tests/browser/stats.test.js (4), screenshot at 1280×800.

- **5 (done):** `health.js` (`createHealth`): `DATA_DIR/channel-health.json` {channels: {key: [sittings]}}, a sitting
  {t, w secs, s startup ms, st stalls, rc reconnects, f failed, h height, k kbps, by: 8-hex hash of the session id}.
  Keys: the player's channel key (host[:port]/[type/]id) or `h:` + 32 hex of SHA-256 of any other link (`KEY_RE`;
  anything else 400). Bounded 2,000 keys (oldest-updated dropped) × 20 sittings, 30 days, 60 reports per screen per
  10 min (429). Score 0–100 = 100 × (1 − failRate)² / (1 + troublePerHour / 4), weights halving every 7 days (a failed
  copy recovers); trouble counts only sittings that played. Routes: GET/POST `/channel-health` (app),
  POST `/channel-health/reset?key=` (app), POST `/channel-health/reset-all` (manage). **Path changed from the plan's
  `/health`**: that is the public uptime check, and Traefik lets `/health` through without Google sign-in.
  Player `15-channel-health.js`: `sittingStart` in playChannel (not on a reconnect or coming back to live),
  `sittingPicture` in onStarted, stalls/reconnects after the picture and not while rewound, `sittingEnd` on stop,
  channel change, give-up ('failed'), copy switch ('failed') and pagehide (fetch keepalive); 'skip' for the stream
  limit, "another screen", an admin Stop, a kid refusal. Not noted: a channel flicked past before its picture (unless
  it waited 20 s). Copy order: `orderCopies` (per-browser `crumbelton_copy_by` picture | reliable | balanced; balanced =
  copyRank + (score − 75) / 25); a merged row keeps the best picture's `_key` whatever the order, so favourites and
  lists don't move. `loadHealth` once after connecting and when Settings opens. Second picture (two channels) and
  recordings playback aren't noted. Tests: tests/channel-health.test.js (5), tests/browser/health.test.js (5).

- **7 (done):** player only, `player/js/16-home.js`, `#home` beside `#guide` (covers the main area the same way),
  `#home-btn` by the logo, key O, Esc closes. Sections from data already in the page: `myChannelSet` + `guideNow`,
  `favChannels`, `getRecentChannels`, `chPlays`/`catScore`, `epgList` (tonight: from 5 pm or now to midnight),
  `state.recs`, `getReminders`; all channels come from `state.byUrl`/`state.channels`, already filtered for a kid.
  No fetch of its own: re-drawn on open and each minute while open. With something playing, `body.hp`: the player
  area is absolutely placed at the top right, `clamp(320px, 34%, 640px)` wide, 16:9, and `#home` gets a matching
  right column (`.hp-spot` keeps the cards clear, then the channel, its show and Watch big). Opening the guide closes
  Home and the reverse. Per-person synced `crumbelton_home_view` {order, hidden, start} (player syncKeyList/PERSON_LOCAL,
  settings.js SYNC_KEYS/PERSON_KEYS); start 'home' opens it at the end of `launchApp` without playing anything.
  Tests: tests/browser/home.test.js (4); screenshots at 1400×860 (closed player, playing, Customize).
  The first full run caught two name clashes, both fixed: `crumbelton_home` is the home city's key (Home's settings
  now use `crumbelton_home_view`; the test checks the home city is untouched), and a CSS `.home` hid the sidebar's
  home-city row (the view's class is `.home-view`).
- **4 (done):** `channelhub.js` (`createChannelHub`): one hub per (channel link, sound mode). It opens the link on the
  first `open(url, aac, onRes, onErr, tag)`; MPEG-TS → shared (each reader a PassThrough with the provider's status and
  headers, `shared: true`, `conn` id); an error or HLS → not shared: the first request gets the answer as it is, the
  others waiting their own `fetchRemote` (today's path, so the rewind session's and recorder's own HLS handling are
  unchanged). A late reader first gets about 15 s of the newest pieces from a piece start (`createIndexer`: PAT +
  keyframe; ≤ 32 MB, 2 MB with no picture): the player's start-up buffer at once, as far behind live as on its own
  connection. It goes out paced (64 KB every 5 ms; live bytes queue behind it, in order). Only a connection that sent data in the last 3 s is joined (`flowing`); a quiet one keeps its readers
  and a new reader opens its own (counted on its own). A reader > 32 MB behind is cut off (it reconnects); the
  provider's end ends every reader; a failure part way (fetchRemote's timeout after the answer) reaches each reader's
  error callback, as from its own connection; the last reader leaving closes the connection. AAC: an `aac|` hub reads the `raw|` hub through `soundFix.wrap` (one
  connection, one ffmpeg). Used by timeshift `open` (tag `ts-<tsid>`, i.e. every screen's TS live stream) and recorder
  `connect` (tag `rec-<id>`); not the second picture (no ts id), plain /stream without ts, or the tuner. server.js:
  `SHARE_STREAMS` (config.js, default on; off → `hub` null, everything as before); `inUse` counts plays reading one
  connection once (`hub.connOf`); `waitForSlot(…, url)` and recorder `begin`/record-now let a link already shared in
  (`hub.live`/`sharesLink`); `/watching` rows carry `shared` (others on that connection), player "shares a stream with
  N more" (`.w-shared`, v32 CSS). Admin Stop, kid recheck, ownership and rewind stay per play/session (each ends its
  own reader). Tests: tests/channelhub.test.js (8: one connection for 2 readers, late reader at the newest piece, slow
  reader cut off, provider end, not-TS fallback, connect failure, shared conversion, and through the proxy: two
  screens + record-now on one channel with a limit of 1 = 1 connection, 1 stream, another channel still 429),
  tests/channelhub-off.test.js (2: config, switched off = 2 connections).
  Found by the browser suite: (1) a timeout after the answer reached readers as a quiet close, not an error, so the
  player took another path (fixed: `failed`); (2) a screen that joined got its backlog in one instant, and mpegts.js
  then sometimes appended only up to a keyframe boundary and stayed at "Starting" with the rest of the data in hand
  (2 of 3 rounds in a probe; the same bytes from a fresh connection always played): fixed by pacing the backlog
  (3 of 3 rounds, joining 1 s after the first screen). Separately, a connection that has sent nothing for
  3 s is not joined (a stalled provider connection shouldn't hold a new screen). The late join is checked byte for
  byte and in a browser with the 16 s test pattern; check two screens on one local channel on the server after deploying.
  tests/browser/recordings.test.js changed with the behaviour: "with 1 stream allowed, recording what you watch is
  refused" is now shown on the HLS test channel (not shared), and on the TS channel recording with 1 stream allowed
  now works (shared).
- **8 (done):** player only, "START OVER" in `player/js/05-rewind-two-cast.js`: `showOnNow(ch)` (`guideNow` from the full
  guide, else the short guide already in `guideCache`), `startOverBack()` = seconds since the show's start + 10 s lead,
  only if the show is ≥ 60 s in and that is ≤ `state.tsSecs` − 1 (the server's copy, polled every 5 s); `startOver()`
  → `seekBehind` (the browser's buffer if it holds it, else `serverRewind`). `#ctrl-startover` (icon `i-restart`, v33
  CSS) beside Rec, hidden otherwise, refreshed by `updateTsSeek`; key Home (only when available); key help. No server
  change, no extra requests, no new connection. Test: tests/browser/video.test.js "start over" (hidden when the copy is
  short, the show began before the copy, or is under a minute in, or there is no guide; Home asks for the start with
  the lead; the copy plays; Go live returns to the same sitting). The test pretends a 600 s copy for the button and
  hands the real rewind the real 16 s copy: asking hls.js for a position past the real copy only hangs because the
  pretend number doesn't match the server (checked: rewinding to 1–2 s from the oldest kept piece plays).

## Decisions

- 2026-12-17 (owner): plan approved; order 1, 2, 3, 6, 5, 7, 4, 8. Sharing: MPEG-TS with fallback and a switch.
  Health history on the server, shared by the household. Home with a channel playing: it keeps playing small at the
  top right (as the guide with video).
