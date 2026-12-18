# UI refinement roadmap

Owner's brief (2026-12-18): a staged refinement of the player's look and feel, keeping CRUMBELTON's identity (logo,
dark navy, blue accent, Syne / DM Sans / DM Mono), Simple view, every feature, shortcut and preference, and adding
no provider connections, autoplay or dependencies. Branch `ui-refinement`. One stage at a time, each tested
(`npm test`, `npm run test:browser`), screenshotted before/after and committed separately. No deploy without the
owner saying so.

## Progress

| Stage | What | State | Commit |
|---|---|---|---|
| 0 | Analysis and baseline | done 2026-12-18; waiting for approval | see git log |
| 1 | Design system (variables, components, focus, motion) | done 2026-12-18; npm 214 pass (2 skipped), browser 110/110 | see git log |
| 2 | Primary navigation (top bar) | done 2026-12-18; npm 214 pass (2 skipped), browser 113/113 | see git log |
| 3 | Home in the idle player area | done 2026-12-18; npm 214 pass (2 skipped), browser 114/114 | see git log |
| 4 | Category sidebar and channel list | done 2026-12-18; npm 214 pass (2 skipped), browser 118/118 | see git log |
| 5 | TV guide | done 2026-12-18; npm 214 pass (2 skipped), browser 123/123 | see git log |
| 6 | Player controls | done 2026-12-18; npm 214 pass (2 skipped), browser 127/127 | see git log |
| 7 | Profile menu and profile picker | done 2026-12-18; npm 215 pass (2 skipped), browser 129/129 | see git log |
| 8 | Settings with a sidebar | done 2026-12-18; npm 215 pass (2 skipped), browser 130/130 (smoke.test opens Administration first) | see git log |
| 9 | Final polish and validation | done 2026-12-18; npm 215 pass (2 skipped), browser 131/131 | see git log |
| 9b | Second pass against the brief | done 2026-12-18; see "Second pass" below | see git log |

## Baseline (stage 0)

Screenshots: `node ui-shots/baseline.js ui-shots/<dir> <W>x<H>` (one size per process; a throwaway proxy and the
fake provider, ~40 made-up channels, the real test pattern playing). Sizes 1366×768, 1920×1080, 2560×1440,
3440×1440; screens: idle, Home, playing, account menu, guide grid, guide with video, Settings (top, Admin), Simple
view playing, largest text (≤ 1920). PNGs in `ui-shots/baseline/` (not committed: `.gitignore`).

Tests on the branch start (839a1b1), run 2026-12-18: npm test 214 pass (2 skipped), browser 109/109.

CSS today: `player/player.css` 2,225 lines, 23 custom properties, blocks v1…v33 appended over time. Radii in use:
8 px ×48, 2 px ×43, 10 px ×15, 6 px ×13, 3 px ×12, 999 px ×10, 4 px ×9, 12 px ×8. 41 transitions, 2
reduced-motion rules.

### What the screenshots show

- **Idle:** the player column is a black box with a play icon and a hint, with the controls bar and an empty
  "Nothing playing" info panel still showing (controls greyed).
- **Top bar:** Home (outlined) and TV Guide (solid blue, always) side by side; no Recordings or reminders; the clock
  in the top bar and again over the video (twice on the playing screen, three times in the guide).
- **Channel rows:** every row repeats its provider group ("US| Denver") under the name; channel numbers sit
  faint at the right edge; the playing row is marked only by its background.
- **Categories:** provider names shown as they come ("UK  News" with a doubled gap from the quiet prefix).
- **Guide:** the toolbar wraps: a four-line help paragraph sits in the middle and Earlier / Now / Later / Close drop
  to a second row; the red now-line runs over programme text. With video at 1366×768 the toolbar takes two rows and
  only ~4 channel rows fit.
- **Home (roadmap stage 7):** a separate full-width view; with no history every section shows with a filler
  sentence.
- **Settings:** one long page, eight pill buttons as the section bar, a paragraph on both sides of every section.
- **Account menu:** clean; Settings, Streams, Reminders, Recordings, Choose categories, Text size, Simple view,
  Keyboard shortcuts, Lock this browser.
- **Largest text at 1366:** the controls bar is cut off (volume clipped; favourite, two channels, PiP, layout,
  fullscreen gone); "Fade while watching / Close" overlap the Stream heading; stream details clipped.
- **3440×1440:** the picture is pillarboxed in a very wide column; the volume slider's track is invisible (only
  the knob); sidebars stay narrow and fixed.
- **Simple view:** clean (fewer controls, More menu); keep it that way.

### Already built (not to be duplicated)

Home view with sections and Customize (roadmap stage 7), statistics overlay (D), channel health, Start over,
recording folders/conflicts/extra time, the guide with video, hidden channels and channel order, own lists, show
tags, Find a show, More categories, region names (`regionName`), Settings bar with section buttons, text sizes,
Simple view, keyboard shortcuts dialog.

## Plan and design decisions

1. **Design system.** One `:root` token block (surfaces, borders, text levels, accent, semantic colours green /
   yellow / red / orange / grey, radii 8 / 12 / pill, spacing 4 / 8 / 12 / 16 / 24, icon sizes 16 / 20 / 24,
   stroke 1.75, motion 150 ms) and shared component classes (`.btn`, `.btn-primary`, `.btn-quiet`, `.field`,
   `.card`, `.badge`, `.nav-item.is-active`). Existing selectors are mapped onto them, not renamed, so the 33
   version blocks shrink gradually and the tests' selectors keep working. Muted text raised to ≥ 4.5:1. A
   reduced-motion rule for all transitions. `:focus-visible` ring everywhere.
2. **Top bar.** Logo · Home · Live TV · TV Guide · Recordings · (now playing) · Reminders bell · clock · profile.
   Same style for all items, the active one in subtle blue; solid blue no longer on TV Guide. "Live TV" = the
   channel view (closes Home, guide, Settings; playback continues). The bell opens a small list built from data
   already loaded (reminders coming up, recordings running/coming/just finished, skipped recordings); no new
   server feature. Labels fold to icons as the window narrows or text grows. Simple view: Home, Live TV, TV Guide,
   profile only.
3. **Home** (builds on roadmap stage 7, no second Home): when nothing plays, Home fills the player column (the
   sidebars stay) instead of the black box; controls and the empty info panel are hidden. Greeting and date;
   empty sections are hidden (one short line when everything is empty). The existing full Home (O) and the startup
   choice stay. Picking a channel plays it in place.
4. **Sidebars.** Groups Personal / My lists / Browse; friendly place names ("Denver, CO") from the
   provider's "CO | Denver"; "Manage categories" replaces the hidden-categories footer; both panels
   resizable by dragging (limits, double-click resets, per computer). Channel rows: name, what's on with progress
   and time left, a playing marker; the group line and provider number only on hover/focus (numbers optional, a
   setting). Right-click menu (Watch, Watch as second channel, Favourite, Add to list, Record, Schedule, Channel
   info, Hide) reusing existing actions; every item also reachable without right-clicking.
5. **Guide.** Toolbar: search, Earlier / Now / Later, View options (hours, order, rows, with video), Close; the
   help paragraph goes (a tooltip instead). Now-line thinner and behind text (the earlier "keep it on top" note
   followed the reference app; the brief now asks otherwise). Small groups: rows grow and spare space shows the
   focused show's details. Hover/focus previews details without changing channel. Guide with video: progress,
   next show, Back to TV / Record / Record series; no duplicate overlays on the preview.
6. **Player controls.** Groups: transport | record | channel | volume | view | fullscreen, spaced consistently;
   styled tooltips with the shortcut (`data-tip` + `aria-label`; native `title` removed only where the styled one
   replaces it; test selectors updated where they used `title`); less used actions into More when space is short
   (fixes the largest-text overflow); LIVE vs "−1:20 behind" clearly; the pill returns to live; "Rewind 30:00
   kept" vs "1:20 behind"; volume track visible on all sizes.
7. **Profile menu and picker.** Menu groups: profile (switch), preferences (text size, Simple view, shortcuts),
   streams, security ("Lock this browser" / "Sign out" with accurate wording); Recordings/Reminders move to the
   top bar. Default profile colours distinct (only when the person never chose one). Avatars: not included
   unless the owner approves them separately.
8. **Settings.** A left sidebar (Personal: Profiles, Appearance, My channels, Playback, Keyboard shortcuts · DVR:
   Recordings, Storage · System: TV service, Streams, Administration, Diagnostics (channel health, sound
   conversion, Plex tuner)), one section at a time, `#settings/<section>` links kept working, each setting tagged
   This computer / Your profile / All users. This replaces the sticky section bar from 2026-12-16 (the owner liked
   it); the sidebar does the same job and nothing hides under a sticky header. Admin-only sections stay hidden for
   others, as now.
9. **Final pass** at all four sizes, every text size, Simple and full view, keyboard only, long names, empty
   states, small and large lists, profile switching and kids; screenshots compared with the baseline.

Tests: existing tests keep their intent; selectors change only where a stage changes the markup on purpose. New
browser tests per stage (navigation, idle Home, resizing, context menu, guide options, tooltips, settings
sidebar). Screenshot script reused for before/after.

## Stage 1 notes

- Tokens in `:root` (player.css): spacing `--sp-1…6` (4–32 px), corners `--r-sm/--r/--r-lg/--r-pill` (4/8/12/pill),
  icons `--ic-xs/sm/md` (14/16/20) + `--ic-stroke` 1.8, `--t` 150 ms, `--focus`, `--sel-bg/--sel-border`, colour meanings
  `--ok/--fav/--rec/--caution/--quiet`, `--field-bg/--field-border`. The rules using them are the v34 block at the end
  of player.css (maps existing classes; nothing renamed). New code should use the tokens.
- `--text-muted` #6f7894 → #8590ab (4.86:1 on the lightest panel, was 3.54). Placeholders use it at full opacity.
- One focus ring (`--focus`, 2 px, `!important` because older rules set `outline: none` on focus); rows and menu items
  keep it inside (offset −2 px).
- Reduced motion: transitions ~0 (spinner animations untouched so loading still shows).
- The player controls keep their own transitions: a shared colour fade made the Rec button read white for 150 ms after
  recording started (tests/browser/recordings.test.js checks the colour at once).
- Category highlight (blue gradient) kept as it is: already a subtle blue wash.
- Test: tests/browser/design-system.test.js (tokens, contrast ≥ 4.5 on every panel, corners, focus ring from Tab,
  reduced motion). Screenshots: `ui-shots/stage1/` (1366, 2560): differences are lighter grey text and corners only.

## Stage 2 notes

- Markup: `nav.topnav` with `.nav-item[data-nav]` home · live · guide · recs (ids `home-btn`, `live-btn`, `guide-btn`,
  `recs-btn`; `.home-btn`/`.guide-btn` classes kept for tests); `#bell-btn` (count `#bell-n`, red dot `#bell-rec`) before the
  clock; `#bell-pop` at body level. Code: 07-layout-events.js "TOP BAR NAVIGATION" (`navSection`, `markNav`, `showLiveTv`,
  `navRecordings`, `bellItems`/`updateBell`/`toggleBell`/`renderBell`, `bellDo`, `bellRec`). `markNav` runs from
  markHomeBtn, markGuideBtn, openModal and closeModal; `updateBell` from checkReminders (15 s), refreshReminderViews and the
  recordings poll. The bell makes no requests (test checks).
- Recordings is marked while its dialog is open (it sits over Home or the guide); the dialog covers the bar like any
  dialog: Esc or Close, then the bar.
- Folding uses container queries on `.topbar` (`container: topbar`), so the text-size zoom counts: ≤1400 px no show
  title, ≤1180 no now-playing, ≤980 icons only, ≤760 no clock. `.topbar-right` is pinned to the last grid column.
- Recordings and Reminders are still in the account menu too; stage 7 tidies that menu.
- Test: tests/browser/topnav.test.js. Screenshots `ui-shots/stage2/` (1366, 1920) and `ui-shots/s2b/` (bell).

## Stage 3 notes

- Built on roadmap stage 7's Home (16-home.js), not a second one: `homeSectionsHtml(max)` (non-empty sections in the
  person's order) is shared by `renderHome` and the new `renderIdleHome` ("HOME IN THE EMPTY PLAYER"); `homeGreeting`,
  `homeDate`; channel cards show minutes left (`.hm-prog`). Full Home now leaves out empty sections too (owner's brief;
  tests/browser/home.test.js expectations changed accordingly).
- `setIdle(on)` replaces the three `player-idle` display switches (playChannel, stopStream, playRecording) and toggles
  `body.nothing-playing`, which hides `.player-controls`, `.player-top`, `.player-overlay` and `.preview-panel`.
  `#idle-home` sits in `#player-idle`; the old icon + hint stay for the guide with video (`body.gp`).
- Redrawn by: launchApp, useEpg, updateBell (reminders, recordings poll), updateFavButtons, each minute while idle.
  No requests (test checks). Focus kept on the same card across redraws.
- Startup view: already in Home → Customize ("When CRUMBELTON opens"); stage 8 should also show it in Settings.
- **Stage 8 must add the buffer size** (and the layout choice) to Settings → Playback: they are now reachable only while
  something plays. tests/browser/controls.test.js plays KMGH for the buffer, panels and layout tests.
- Screenshots `ui-shots/stage3/` (1366 with data `01b-idle-with-data`, 2560).

## Stage 4 notes

- 03-channels.js: `US_STATES`, `tidyCase`, `placeLabel(text, strict)` (strict = category names: a code that is also a region,
  CA, is left alone), `chParts(ch)` {name, place}; `regionName` also names states (group headings "Texas").
  renderCategories: `.cat-sec-h` headings Personal / My lists (lists moved after Recent, Recordings) / Browse (before pinned and
  More categories; `.cat-divider` kept). Rows: `.channel-where` (category in mixed lists, else the place) shown on hover,
  focus, the playing row and in searches (`.keep`); the name drops its place. `epgHtml` adds `.ep-left` "N min left".
- Footer: `#manage-cats` (openCleanup) always; `#hidden-count`/`#hidden-toggle` only when something is hidden (two
  controls.test.js checks changed from "no bar" to "no count").
- 08-channel-lists-keys.js "PANEL WIDTHS, CHANNEL NUMBERS, CHANNEL MENU": `PANEL_W` (cats 180–420/250, chans 260–640/340),
  `crumbelton_panel_w` per browser, CSS vars `--cats-w`/`--chans-w` on .main-layout, `.col-resize` handles (pointer drag,
  arrows ±16/64, Home and double-click reset; capture-phase keydown so arrows don't change channel). `crumbelton_ch_nums`
  → `body.show-ch-nums` (`#ch-nums-opt` in the ⇅ menu). Channel menu `#ch-menu` (`openChMenu`, `chMenuDo`,
  `openChannelSchedule`, `openChannelInfo`): contextmenu, Menu key, Shift+F10; Esc/Tab back to the row.
- Info panel category and Home cards use the friendly names too.
- Narrow windows (≤ 860 px) keep the stacked layout without handles. The guide with video keeps its own 230 px sidebar.
- Test: tests/browser/sidebars.test.js. Screenshots `ui-shots/stage4/` (1366, 1920; `01c-channel-menu`).

## Stage 5 notes

- player.html g-bar: `#g-opts-btn` "View options" (both views; was simple-only "Options") opens `#g-vpop` with `#g-hours`,
  `#g-sort`, `#g-rows`, `#g-view` (ids unchanged). `toggleGuideOpts(force)`; closeSmallPops and an outside click close it.
  The category picker stays in the bar (Simple view still keeps it behind the button). "✕ Close" → `.g-back` "Back to TV".
- `refreshGuideNote` keeps only loading / "first 300" notes; the how-to is the empty state of `#g-peek`.
- 09-guide.js "GUIDE DETAILS STRIP": `guidePeekAt`, `guidePeek(el)` (mouseover / focusin on `.g-prog`, `.g-ch`),
  `renderGuidePeek` (also after each grid render), `fmtIn`; descriptions via `descsFor` only. Hidden in `body.gp`.
- Now-line 1.5 px (was 2), under `.g-in` (z 2), checked with elementFromPoint in the test. 1 px looked washed out at
  fractional zoom.
- Show card: "Record from now" → "Record" (title explains), "Every episode" → "Record series", panel "Close the guide" →
  "Back to TV"; the guide-with-video panel adds `.sc-prog` and `.sc-next`.
- Tests: tests/browser/guide-refine.test.js; controls.test.js opens View options before using its selects, and the label
  checks were updated. Screenshots `ui-shots/stage5/` (`05b-guide-peek-options`).

## Stage 6 notes

- player.html: `.ctrl-sep` between pause/stop, skip (Start over, Go live), Rec and channel groups (Rec moved after Go live).
  `#ctrl-last`, `#ctrl-two`, `#ctrl-pip`, `#ctrl-stats` get `.in-more` (hidden; kept for their state and code); `.more-wrap`
  shows in both views; `#more-pop` adds `#more-two`/`#more-stats` (menuitemcheckbox, ticked from the buttons' aria-pressed in
  `toggleCtrlMore`) and `kbd.mk` keys; Change the layout is `.simple-only` (the full view keeps `#ctrl-layout`).
- 06 "CONTROL TOOLTIPS": `tipify` moves each control's `title` attribute to `data-tip` and redefines `.title` on the element
  (get/set data-tip), so code and tests read and set it as before and the browser shows no second tooltip; `#ctrl-tip`
  (body level) on hover after 350 ms or at once on :focus-visible; `tipName` gives icon-only buttons an aria-label.
  Tests that found controls by `[title…]` now use `[data-tip…]`.
- Hiding: `setUiInert` marks `.player-controls`/`.player-top` inert when showUi's timer fades them (not on first load);
  focus inside keeps them up; Tab (capture) shows them first. CSS `visibility: hidden` was tried and dropped: Playwright
  treats it as not visible, and inert already removes clicks, Tab stops and screen-reader text.
- Live vs delayed: the pill is `role=button` + tabindex + "m:ss behind live. Go live" only while off live (Enter works);
  `::after` "· Go live" on hover/focus. `#ts-len` "m:ss behind · m:ss kept" while behind, "Rewind m:ss" at live.
- Tests: tests/browser/controls-refine.test.js; stats, controls (Last, two channels via More; Simple More reads the item
  text without its key), recordings/video (`.title` via the property, new rewind label).

## Stage 7 notes

- Server (Restart): `/me` adds `signIn` ('proxy' when the SIGNIN_HEADER from a trusted proxy is on the request, 'pin', 'open').
  people.js `freeColor()`: a new profile's default is the first colour nobody has (was list length mod 8, which repeated
  after a delete); a chosen colour is kept. tests/people-colors.test.js, proxy-signin.test.js, admin tests (deepEqual).
- player.html menu order: head, Switch profile, kid button | Your viewing: Reminders, Recordings, Choose categories |
  Display: Text size, Simple view, Keyboard shortcuts | Streams, Settings, sign-out. `.acct-grp` labels (hidden in Simple).
- 13 `lockWording`/`updateLockUi` (from launchApp, loadMe, updatePersonUi): proxy → "Sign out of this profile" (only with
  profiles), pin → "Lock this browser", open → hidden; Settings' `#set-lock` the same. `lockBrowser` clears the picked flag.
  The full/simple label pair ("Lock this browser"/"Sign out") is gone: the wording now follows the sign-in, not the view.
- Avatars: not added (they need separate approval). The picker was left as is: its faces already use each profile's colour.
- Test: tests/browser/account-menu.test.js.

## Stage 8 notes

- player.html: the section buttons left the sticky `#set-bar` for `nav#set-nav.set-nav.set-side` (`.set-grp` Personal /
  DVR / System) in `.set-cols`; sections sit in `#set-main`. New: `#set-playback` (`#set-buf`, `.set-seg` layout buttons →
  `pickViewMode`, `toggleGuideViewPref`, `toggleChNums`), `#set-keys` (KEYS table), `#set-storage` (`#set-rec-store`, the
  storage line moved out of Recordings), `#set-streams`. This screen → Appearance (`#set-screen`, id kept), Channel health →
  Diagnostics (`#set-health`), Admin → Administration. The lock line moved to Profiles; the keys line to its own section.
  `.scope[data-scope=pc|me|all]` chips: This computer / Your profile / All users.
- 11: `showSetSec` (`.cur` on the section, `.on` + aria-current="page" on its button; falls back to the first offered one),
  `settingsGo` remembers `setSecPicked` (not the start-up's TV service), `markSetNav` re-checks after renders; ↑ ↓ Home End
  walk the sidebar (capture). Scroll tracking (`setNavHold`) is gone. `renderSetPlayback`/`renderSetKeys`/`renderSetStreams`
  in renderSettings; setBufferMode syncs both buffer selects; updateModeButtons and applyChNums refresh Playback.
- Tests: tests/browser/settings-bar.test.js rewritten for the sidebar (groups, one section, keys, scope chips, Playback);
  controls.test.js `settings(sec)` opens Administration / TV service for the admin and profile tests.

## Stage 9 notes

- Final pass: screenshots at 1366×768, 1920×1080, 2560×1440 and 3440×1440 (`ui-shots/stage9`, Settings → Playback
  added as `08b-settings-playback`), compared with `ui-shots/baseline`; full and Simple view, the largest text size.
- Found (both already in the baseline): at 1366 px with the largest text, Full screen and More fell off the controls
  bar, and the info panel's stream column ran off the right edge under Fade while watching / Close.
- v42 CSS: container queries (`ctrlbar` on `.player-controls`, `infopanel` on `.preview-panel`, above 860 px only).
  The bar's slider narrows, then Rec / CH labels go (≤ 540 px), then the slider (≤ 440 px; the speaker still mutes, the
  keys still change the volume). The panel's stream column shrinks and starts below the tools (≤ 900 px); the buffer
  reading keeps its width and the drop-down takes the rest. Settings line hints are the same grey everywhere.
- Test: controls-refine.test.js "the controls bar fits its width at every text size".
- Not changed: everything else looked as intended at the four sizes; keyboard use is covered by the stage tests
  (Tab brings faded controls back, the Settings sidebar walks with ↑ ↓, the channel menu, guide options).

## Second pass (2026-12-18, owner asked after v23)

- Screenshots at the four sizes again (`ui-shots/pass2`, after the fixes `pass2b`), and a look at tv.example.com as Claude
  (no playback, saving off, Chrome left as it was).
- Fixed (v44 CSS and small script changes):
  - the guide's now line showed through between the letters of titles it crossed: each show's text block has a solid background;
  - three clocks at once: the one over the picture is for full screen only, the guide title's is gone (the now marker says the time);
  - guide with video: Back to TV twice (panel and bar); the panel's is hidden;
  - largest text at 1366 px: Fade while watching / Close covered the now column's star and the buffer drop-down was a few
    pixels wide: the tools say Fade / Close and the drop-down gets its own line;
  - with no home city, region and city stayed in channel names ("AL | Montgomery | ABC 32 WNCF") over the picture, on Home's
    show cards, in the channel menu, the schedule and the guide-with-video panel: `chParts(ch).name` there;
  - an empty category in the guide: its message sat at the far left of the grid, off screen once it scrolls to now (sticky).
- Tests: controls.test.js (one clock), controls-refine.test.js (info panel at each text size), guide-refine.test.js
  (solid title background, one Back to TV, empty category in view), home.test.js (show card names).
- Scrollbars (owner, same day: "almost impossible to click and drag the slider"): the lists' scrollbars were 3 px and the
  column-resize handle (stage 4) covered them. Now 12 px everywhere (thumb 6 px, wider on hover, blue while dragged; standard
  scrollbar-color/-width reset where ::-webkit-scrollbar is used), the handle moved onto the edge (`.sidebar` no longer clips),
  and a row's progress bar shrinks before "30 min left". tests/browser/scrollbars.test.js shows real scrollbars
  (setup.js `SHOW_SCROLLBARS` keeps `--hide-scrollbars` off) and drags each list's thumb.
- Left as is: Home repeats a channel across sections when few are watched (On now, Recently watched, Watched most), which is
  each section doing its job; small categories leave the guide's lower part empty (the details strip covers the brief's ask).

## Risks

- The brief touches nearly every screen; the player's CSS has 33 layered blocks. Mitigation: tokens first (stage
  1), mapped onto existing selectors, screenshots at four sizes after each stage.
- Stage 6's tooltips change many `title` attributes the tests select by: updated in the same commit.
- Stage 8 restructures Settings, which several tests drive: deep links (`openSettings(section)`) stay the API.
