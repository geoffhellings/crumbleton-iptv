# Splitting player.html (done; merged into main and deployed to the server 2026-12-17)

Branch `refactor-player`, from `76fa149` (v22 + the Codex review fixes, deployed). Goal: the same page, in smaller files.
No visual or behaviour change. This file can go once the branch is merged; the tools that did the work
(`tools/refactor/`: index.js, split.js, capture.js, compare.js) are in this branch's history (last in 5e40f05).

## Status

| Stage | What | State | Commit |
|---|---|---|---|
| 0 | Analysis, baseline, tools | done; plan approved by the owner 2026-12-17 | ddcc94a |
| 1 | CSS → `player/player.css`, serving, caching | done: split --check ok, npm test 178 + 2 skipped, browser 90/90, 23/23 screens identical | e77eae8 |
| 2 | `01-core.js`, `02-profiles-login.js` + the hoisting fix; start-up test with old saved data | done: split --check ok, npm test 178 + 2 skipped, browser 91/91, 23/23 screens identical (script tags left out of the compare: they render nothing) | 348c3f7 |
| 3 | `03-channels.js`, `04-playback.js`, `05-rewind-two-cast.js` (no new moves: start-up code there reaches only noteChange, already in 01; line 3911's reach is inside a setInterval) | done: split --check ok, npm test 178 + 2 skipped, browser 91/91, 23/23 screens identical | 5aa76f1 |
| 4 | `06-surfing-shortguide.js`, `07-layout-events.js`, `08-channel-lists-keys.js` (no new moves: what start-up code there reaches runs from keydown/click listeners and a 30 s interval) | done: split --check ok, npm test 178 + 2 skipped, browser 91/91, 23/23 screens identical | e610ae7 |
| 5 | `09-guide.js`, `10-recordings.js`, `11-reminders-admin.js` (no new moves: start-up code there only starts intervals and listeners) | done: split --check ok, npm test 178 + 2 skipped, browser 91/91, 23/23 screens identical | a45b1e7 |
| 6 | `12-settings-people.js`, `13-sync-cleanup.js`; no inline script left; CSP `script-src 'self'` | done: split --check ok, npm test 178 + 2 skipped, browser 91/91, 23/23 screens identical | d2abc87 |
| 7 | Final review, docs, temporary tools removed | done: final split --check ok before removal, npm test 178 + 2 skipped, browser 91/91 | 8f1a260 |

## Baseline (76fa149, 2026-12-17)

- `npm test`: 177 pass, 2 skipped (real-ffmpeg tests, the server only), 0 fail. `npm run test:browser`: 90/90.
- Screens: `tools/refactor/capture.js` (23 screens: main, account menu, guide, shortcuts, settings, simple view at
  1920×1080, 1280×800, 768×1024 touch, 375×812 phone; no guide on the phone). Each is a PNG plus every element's box,
  computed style and text. Page clock fixed, guide answers replayed from `shots/guide.json`, animations off, mouse
  parked, sideways scroll reset, fake provider port masked. Three captures of the same code: identical.
  A one-character CSS change (channel-name letter-spacing) shows on all 23. Limitation: screens not captured (the old
  sign-in card, modals not opened) are covered by the exact text comparison of moved code, not by screenshots.
- Existing failures: none.

## Facts about player.html (76fa149)

- 8,379 lines, 507,629 bytes, UTF-8, LF. Head (1–19), `<style>` 21–2088 (2,068 lines), markup + SVG sprite 2091–2566,
  one inline `<script>` 2568–8376 (5,809 lines). Libraries (`/vendor/hls…`, `/vendor/mpegts…`) load in the head.
- Script: 674 top-level statements (`tools/refactor/index.js`): 535 function declarations, 15 const arrows, 76
  const/let/var, 48 statements that run at load (listeners, timers, IIFEs, migrations).
- The CSP allows the inline script by its SHA-256 (`cspFor` in server.js); `tests/proxy.test.js` checks that hash and
  the ACTIONS names against the inline script; `tests/title-tags.test.js` and the CI syntax step read it too.

## Risks found

1. **Hoisting across files.** One script hoists every function declaration and `var`; separate classic scripts don't.
   Code that runs at load and calls a function declared in a *later* file throws a ReferenceError. Found:
   - start-up migrations (`migrateV8`, `migrateV7`, `migrateKeysV11`, the smart-sort switch) call `lsSet` →
     `noteChange` → `syncKeyList`/`syncMeta`/`setSyncMeta`/`schedulePush`, declared in SHARED SETTINGS at the end;
   - `var syncOn, pushTimer`, `var cast`, `var tsEndsWaiting` are each commented "var: … may run before this line".
     Read before their file loads, an undeclared name throws (with `var` in one script it was just `undefined`).
   These run only with old saved data, so ordinary tests would not catch them.
2. **Listener and timer order.** Many sections add `document` click/keydown listeners at load; their order decides
   which runs first (stopPropagation, menus closing). Sections that run anything at load keep their place.
3. **Stale files after a deploy.** Static files are cached a day; a new page with yesterday's scripts would break.
4. **Who may fetch the code.** The script is only served to signed-in browsers today (inside /player).

## Architecture (as built)

```
player.html              head, markup, SVG sprite, then <link> and 13 <script src> tags (512 lines)
player/player.css        the whole <style> block, verbatim, one file (cascade order kept)
player/js/01-core.js … 13-sync-cleanup.js   the script, each file a run of whole sections, in the original order
```
Ordinary classic scripts (no modules: tests and the ACTIONS dispatcher rely on page-wide names such as `state`,
`toast`), loaded at the end of `<body>` where the inline script was, no `defer`/`async`: they run at the same moment
as before, before DOMContentLoaded. The file list and what is in each: CLAUDE.md, "How the code is laid out".

The only code changes: `01-core.js` starts with a 4-line comment, `var syncOn, pushTimer, cast, tsEndsWaiting;`
(what one script did implicitly; the original `var … = …` lines stay where they are), and `noteChange` and
`streamIdOf`, moved unchanged from later sections. server.js: `playerFileRoutes`/`servePlayerFile` (access `app`,
no-cache + ETag) and `cspFor` (with no inline block the policy is `script-src 'self'`).

## Method

- `tools/refactor/split.js` builds every new file from the baseline `player.html` (`git show 76fa149:…`)
  and a manifest of line ranges named by their unique section headings (checked before cutting; aborts on any
  mismatch). Re-running gives the same files; nothing is typed by hand.
- `split.js --check` (run at every stage) takes the files on disk apart and rebuilds the original byte for byte:
  the CSS back in its `<style>`, the moved functions back in place, the script files and tags back into one
  `<script>`. Any file not from the split fails it. `index.js --reach <line>` lists what code that runs at load can
  reach beyond a cut (over-approximate: listeners and timers included, checked by hand).
- After each stage: `node --check`/`new Function` on every file, `npm test`, `npm run test:browser`, capture +
  compare against the baseline, git diff review.

## Plan (code order, not feature order; followed as written)

Function-only code could go anywhere, but sections that run code at load can't move, so the stages follow the
script from top to bottom: after stage N the first files are external and the rest is still inline (allowed by its
hash), and every stage is a working page.

1. CSS file, serving/caching, Dockerfile, tests for the new routes.
2. 01–02 (core with the hoisting fixes, profiles/login) + a browser test that loads the page with old-format saved
   data (V7/V8/V11 keys, no smart-sort flag) and checks no page errors: the migrations path from risk 1.
3. 03–05 (channels, playback, rewind/two/cast).
4. 06–08 (surfing and short guide, layout and events, channel lists and keys).
5. 09–11 (guide, recordings, reminders/admin).
6. 12–13, no inline script left: CSP without a hash, proxy.test.js/title-tags.test.js/CI read the files.
7. Final review; README, CLAUDE.md (code layout, the "split declined" note), CHANGELOG; tools/refactor removed.

## Decisions

- 2026-12-17: owner asked for the split (CLAUDE.md had "player split declined"; this request replaces that).
- 2026-12-17: owner approved the plan (code-order stages, signed-in only, no-cache + ETag, one CSS file).
- Stage 1: the new files use access `app`, not `page`: the same sign-in, plus the cross-site refusal (`page` skips it
  because it is for navigations). Same-origin `<link>`/`<script>` loads pass. `playerFileRoutes` lists `player/*.css`
  and `player/js/*.js` from disk at start (a new file needs a restart, like /vendor).
- Stage 2: the hoisting fix is `var syncOn, pushTimer, cast, tsEndsWaiting;` plus two functions moved unchanged to the
  top of 01-core.js: `noteChange` (lsSet → noteChange during the migrations) and `streamIdOf` (migrateKeysV11 →
  normKey → keyOfUrl → streamIdOf; keyOfUrl's try/catch would hide its absence and leave old keys unconverted).
  `noteChange` returns at once while `syncOn` is unset, so its own later-file calls (syncKeyList…) don't run at load.
  The plan's other sync functions don't need to move. `index.js --reach <line>` lists what start-up code reaches.
  tests/browser/startup.test.js seeds old-format favourites/recent/last/sort and checks them converted while the page
  loads: it passes on the original page, fails on a split without the `streamIdOf` move, passes on the split.
- Tests that read the player's script now use `playerScript()` (tests/helpers.js): the files the page's
  `<script src>` tags name plus any inline block, in order. The CSP test checks `script-src 'self'` + one hash per
  inline block, and that each file is served as text/javascript with the same bytes as on disk.
- Stage 5: timers between files. Separate files let a timer run while a later file is still loading (slow
  links: outside the house over the internet), which one script never allowed. Every top-level timer was checked
  (14, 500 ms to 30 min): the short ones (buffer meter 500 ms, stream details, rewind catch-up and clock 1 s) do
  nothing but DOM work and earlier-file code while nothing is playing, and nothing can play before every file has
  loaded (start-up runs from DOMContentLoaded, after all scripts). Left as is: a key or click while the files are
  still loading now reaches the keydown/click listeners of 06–09 and may stop at a not-yet-loaded function (a console
  error, nothing saved), where before the listeners didn't exist yet. The page is still `booting` (hidden) then.
