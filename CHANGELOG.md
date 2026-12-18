# Changelog

Every committed change gets a line here, newest first. "Restart" marks changes to `server.js`
that only take effect after the proxy is restarted; page changes need only a browser refresh.

## Unreleased

- Docs: the TV guide description no longer promises what depends on the provider: the guide fills only as far ahead as the provider's guide goes, New and Live tags appear only where the provider marks titles, and quality badges come from channel names. The docs sync tool writes LF line endings from a Windows checkout too.
- Docs: the README is now a short landing page, and the detail lives in `docs/`, one page per topic (installation for this PC, the home network and an HTTPS reverse proxy; configuration; the user guide; channels and guide; recordings; profiles; streams; Plex; security; compatibility; troubleshooting; architecture; development; backup and restore; updating; third-party licenses). The installation and configuration pages were checked against the code: a PIN alone doesn't open the proxy to other devices (`HOST=0.0.0.0` too), and the PIN needs 8 characters of any kind. New screenshots come from the test provider. No change to the app.
- `npm run test:endurance` (`tools/endurance.js`, `tools/endurance-probe.js`): a repeatable endurance test of the real proxy against a local stand-in provider, 10 minutes by default and up to 24 hours. It covers rapid channel switching, a stalled screen, overlapping and extended recordings, provider drops, a restart halfway and requests over the limit, then checks for leftover connections and streams, recording integrity, storage accounting, and memory and resource growth (RELIABILITY.md stage 6).
- Home keeps your place: the once-a-minute refresh of Home (and of Home in the empty player) used to drop keyboard focus to the page, so the arrow keys stopped working. Now the card you were on keeps focus, also when it moved, and if it went, the card that took its place does. Scroll position stays, and focus elsewhere (the top bar, a menu, a dialog) is left alone (RELIABILITY.md stage 5).
- Tests: two overlapping recordings of one channel share one provider connection and one counted stream, and each makes its own playable file. Stopping or deleting one leaves the other recording, both carry on after a restart still on one connection, and with `SHARE_STREAMS=off` the second waits for the first instead of opening a second connection (RELIABILITY.md stage 4).
- Recordings and other profiles (Restart): a recording skipped for a high-priority one names it only if everyone who has the skipped one has that one too (otherwise "another recording"); a show you schedule inside someone else's longer recording of the same channel is now your own recording, not added to theirs under their title; on a recording shared with another profile, Priority can be raised and Keep turned on, but only an admin can lower or remove them (taking Keep off could let the storage limit delete the other person's copy). Keep now shows the reason when a change is refused (RELIABILITY.md stage 3).
- Recordings of the same channel overlap instead of being moved (Restart): back-to-back shows each keep their minute early and two minutes late, and **Extra time** never moves the next recording on that channel any more (before, it was pushed later and stayed there when the extra time was taken away; another profile's recording could be pushed too). The two read one shared connection, so they need one stream. If that channel can't be shared (HLS, or `SHARE_STREAMS=off`) and no second stream is free, the later recording waits for the earlier one to end and says how late it started, instead of being skipped (RELIABILITY.md stage 2).
- Recordings are never deleted because their size couldn't be read (Restart): after a restart, a file whose size or index can't be read (a disk error, no permission, the recordings disk not mounted yet) is left as it is and tried again every 5 seconds. After 5 minutes it is marked failed and the file is kept. Before, such a recording was taken for empty and its file deleted. A recording carried on after a restart also waits for its size instead of starting its index from zero, and only a file measured as empty is removed (RELIABILITY.md stage 1).
- Switch TV service from the account menu: with two or more saved logins, the menu lists them under **TV service** (the one in use ticked, the others with their streams allowed); a click switches this screen, as Watch in Settings does.
- Categories footer tidied: **Manage categories** on top and "94 categories hidden · Show them" on one line under it, lined up with each other, with no boxes around the buttons; while hidden ones show it reads "Showing 94 hidden · Hide them" (it used to wrap over three lines).
- Upload a playlist file (Restart): Settings → TV service → Add a login → M3U URL → **Choose a file…** (admins). The proxy keeps the file sealed in `data/playlists/` (`uploads.js`, routes POST `/playlists/upload` and `/playlists/delete`), saves the login for every screen, and gives browsers stand-ins for any login in its channel links; parental controls and the Plex tuner read it too. ✎ on the login uploads a newer file; removing the login removes the file. Also: an **M3U link** with a username and password in it now reaches browsers with stand-ins, as Xtream logins already did (before, the real link and channel links were sent to every screen).
- Docs: the README starts with what CRUMBELTON is, a step-by-step Getting started (PC or Docker, first visit, everyday keys) and a tour with screenshots (`docs/screenshots/`, made with the test provider's made-up channels); `docs/README.md` lists the other documents; the file list is up to date.
- Scrollbars you can grab: the category and channel lists had 3 px scrollbars with the column-resize handle on top of them, so dragging one usually resized the panel instead. Every scrollbar in the player is now 12 px (a 6 px thumb that widens under the pointer and turns blue while dragged), and the resize handle sits on the panel's edge, clear of it.
- Second pass over the screens (UI brief): the guide's red now line no longer shows through the show titles it crosses; one clock on screen (the top bar's; the one over the picture shows only in full screen, and the guide's title no longer repeats it); the guide with video has one Back to TV (in the guide bar); with the largest text the info panel's buttons read Fade / Close and no longer cover the star, and the buffer size gets its own line; channels show without their region and city (AL | Montgomery | …) over the picture, on Home's show cards, in the channel menu, the schedule and the guide with video, also without a home city; an empty category in the guide says so where you can see it.
- Streams in use: when every stream is taken, channels waiting for one get the next free stream in the order they asked (Restart). Before, a request that arrived just as a stream freed could take it from one that had been waiting, and the waiting one was told all streams were in use.
- Tests: the "two channels at once" browser test no longer fails now and then on GitHub. The test before it switched copies just before Stop; on a slow runner that last request reached the proxy after the stop and held a stream for a moment, so the next test started with one stream fewer. That test now waits until nothing holds a stream, and the two-channel test waits until its main channel holds one.

## v23 (2026-12-18)

- The show line over the picture (under the channel name) moves on to the next show while you watch; it kept the show the channel started in until you changed channel.
- Fixes from a regression run in Chrome: on the Home shown while nothing plays (and Home itself), real channel logos now fit their small box instead of showing at full size over the cards; Settings no longer scrolls sideways (the line under the Settings bar ran past both edges).
- Final polish (UI refinement stage 9): the controls bar and the info panel fit their own width, so with the largest text on a 1366 px screen Full screen and More stay in reach (the volume slider and labels give way first) and the stream details no longer run off the edge or sit under Fade while watching / Close; the buffer reading is never cut.
- Settings (UI refinement stage 8): a sidebar in three groups (Personal, DVR, System) and one section at a time; new Playback (buffer size, layout, guide with video, channel numbers), Keyboard shortcuts, Storage and Streams sections; Appearance and Diagnostics replace This screen and Channel health; each setting is tagged This computer, Your profile or All users.
- Account menu (UI refinement stage 7): grouped into your profile, Your viewing, Display, then Streams, Settings and signing out; signing out is worded by what it does (Lock this browser with the house PIN, Sign out of this profile behind Google sign-in); new profiles start with a colour nobody has. /me now says how the browser signed in (Restart).
- Player controls (UI refinement stage 6): buttons in groups; last channel, two channels, pop out and statistics moved into More (now in both views, with their keys and ticks); styled tips with the shortcut shown as a key; the LIVE pill turns into a Go live button while you're behind (also by keyboard); the rewind bar shows how far behind and how much is kept; faded controls take no clicks or Tab stops until they show again.
- TV guide (UI refinement stage 5): View options menu (hours, order, rows, with video), Back to TV instead of Close, a thinner now-line under the titles, a details strip under the grid for the show you point at (nothing plays), "Record" and "Record series" on show cards, and progress plus what's next in the guide with video.
- Category and channel lists (UI refinement stage 4): categories under Personal, My lists and Browse; places read "Denver, CO"; Manage categories at the bottom of the list; both columns resize by dragging their edge (or arrow keys, double-click resets, kept per computer); channel rows drop the place and provider number until you point at them (Show channel numbers in the ⇅ menu keeps numbers), show the minutes left and mark the one playing; right-click a channel (or Menu key / Shift+F10) for Watch, second channel, favourite, list, record, schedule, information and hide.
- Home in the empty player (UI refinement stage 3): while nothing plays, the player area greets you with the date and your Home sections (on now with minutes left, favourites, recent, tonight, recordings, reminders) instead of a black screen; a card plays right there. The controls and the info panel show only while something plays. Home leaves out empty sections.
- Top bar (UI refinement stage 2): Home, Live TV, TV Guide and Recordings side by side in one style, the one in front in a quiet blue (TV Guide is no longer a solid blue button); Live TV closes what covers the player and keeps it playing; a bell lists reminders and recordings (recording now, coming up, recorded today, skipped); the bar folds by its width, so the largest text fits on a laptop; Simple view shows Home, Live TV and TV Guide only.
- One look throughout (UI refinement stage 1): grey secondary text is easier to read, buttons and fields share 8 px corners and one hover, cards and menus 12 px, status badges are pills, icons come in three sizes with one line weight, every button, field and row shows the same clear ring when reached with the keyboard, and the system's "reduce motion" setting turns fades off.
- Start over (Home, or the button beside Rec): the show on now from its start, from the server's rewind copy, when the copy reaches back that far (the guide gives the start; more than a minute in); Go live as before
- Stream sharing (Restart): screens and recordings on the same channel now read one connection to the provider and count as one stream, so a second screen (or a record-now) on a channel already playing gets in even when every stream is in use; a screen that joins starts at the newest keyframe; a screen that falls far behind is cut off and reconnects without affecting the others; Who's watching marks shared screens. MPEG-TS only (HLS channels and the second picture of Two channels as before); Dolby sound is converted once per channel; `SHARE_STREAMS=off` turns it off
- Home (Restart: its settings sync per profile) (O, or the button by the logo): on now on your channels, favourites, recent, watched most, tonight, recordings coming up, recently recorded, reminders; built from data the player already has, nothing plays until picked; a picked channel plays small at the top right; Customize hides and reorders sections and can make Home the start view (per profile).
- Channel health (Restart): after each sitting the player sends how the channel played (time to picture, stalls, reconnects, failure, picture size, bitrate; the channel's id only, never a link); kept on the server for the household, bounded, forgotten after 30 days. Settings → Channel health lists it with Reset, and Pick copies by: Best picture, Most reliable or Balanced. The copies dialog and the statistics overlay show it. No test streams.
- Playback statistics over the picture (D, or the bars button in the controls): resolution, frame rate, codecs, bitrate, buffer, dropped frames, start-up time, reconnects, stalls, stream type, channel copy, sound conversion; each marked measured, estimated or n/a; no links shown; nothing runs while it is closed.
- Recording conflicts: scheduling a recording that needs more streams than the account has at that time asks first, naming what's in the way (other profiles' only by time), with ways out: a shorter time that fits, a later airing, cancelling one of yours, or record anyway (optionally high priority). Priority on recordings and series: a normal recording doesn't start if it would leave a high-priority one without a stream; nothing running is stopped. The Recordings list shows clashes and warns when people watching would leave one due within 30 minutes without a stream (Restart).
- Recordings: folders by show (series or title) with count and space used, open and close; order by date, title or size; search; Folders or List; kept per profile (synced). Select several and delete them at once (POST `/recordings/delete-many`, Keep and shared recordings respected) (Restart).
- Recordings can have extra time at the end (5–90 minutes or your own, up to 240): when scheduling from the show card, per series, or on a recording coming up or running (Recordings list, show card, Stop dialog). It's checked first: if it needs more streams than the account has, you see what's in the way and choose. New `recplan.js` counts the streams recordings need (Restart).
- Pausing during a "Reconnecting in…" countdown now holds the picture, as a drop while paused already did; before, the reconnect started the stream over and played. Tests: a test for it; the pause test no longer cuts its own stream (it failed on GitHub in 33 runs); the kid-profile test prints what the channel search had when it fails, and closes its form so the next test doesn't fail behind it.

- The player's stylesheet moved out of player.html into `player/player.css`, unchanged; the proxy serves it to signed-in browsers only, and browsers check it again on every load, so an update never mixes old and new files. Nothing looks or works differently. (Restart)
- The first parts of the player's script (storage, helpers, profiles and sign-in) moved into `player/js/`, unchanged; a new browser test checks older saved favourites and settings still convert when the page loads.
- The channel list, playback, rewind, two channels and casting parts of the player's script moved into `player/js/` too, unchanged; then channel up/down and the short guide, layout modes and events, favourites, hidden channels, own lists and keyboard navigation; then the full guide, recordings, reminders, Who's watching and Live now.
- The rest of the player's script (Plex tuner and Settings, profiles, sync, category clean-up) moved into `player/js/`: player.html is now just the page, and its security policy allows only the proxy's own script files. (Restart)

- Tests: the two-channels browser test now prints what the second picture asked for and got, the streams in use and every notice if its stream-limit check ever fails again (it failed once in an outside review run; 13 runs here passed).

- Show descriptions from the full guide are kept per guide and forgotten on Disconnect (another login's guide with the same channel ids could have shown the old ones). Tests: a browser test run whose browser can't start now stops at once instead of leaving the fake provider and proxy running; the server tests' wait helper fails when its condition never comes true (it used to let the test carry on).

- Recording HLS channels: pieces are told apart by their number in the playlist (before, pieces whose links differed only after the "?" counted as one, so later ones were skipped); a piece is marked done only once it has downloaded, a failed one is tried once more, then skipped and counted, and the finished recording says about how much is missing; a playlist that starts counting again is followed. (Restart)

- Recordings: one whose provider stops sending new video for a minute (an HLS playlist that stops moving) reconnects instead of quietly recording nothing; a finished recording that lost the stream along the way says a short part is missing; an unreadable `recordings.json` is kept aside as `recordings.json.bad-<time>` instead of being overwritten by an empty list; a recording file that can't be deleted is logged. (Restart)

- Recordings across a server restart: a recording still due no longer opens two or more provider connections while its file is read again (a long recording could use up both streams and keep reconnecting after its end); one whose end passed while the server was off now keeps what was saved, with its size and length, plays, and counts toward the storage limit, instead of showing as an empty "done". (Restart)

## v22 (2026-12-17)

- Sound on Dolby Digital channels (most NBC locals, e.g. KUSA, KNBC) in Chrome and Edge: with `SOUND_FIX=auto` the proxy converts only their sound to AAC with ffmpeg (now in the Docker image), for live, the second picture, rewind and recordings; other channels and Plex are untouched. Settings → Admin shows whether it works. (Restart)

- Design note: sound on Dolby Digital channels (the NBC locals) by converting only the sound with ffmpeg on the server (docs/design/nbc-sound.md). Nothing built yet.

- Channel surfing (walk-through): Chicago's NBC WMAQ no longer says "No sound" (it has sound: an older kind of AAC); channels whose sound the browser can't play are marked "no sound" in the list; the notice goes away when you change channel; Up/Down skip the channel in the small picture and picking it swaps the two; Backspace goes to the last channel you stayed on (5 s), not one flicked past; "behind" stays steady instead of jumping with the provider's bursts; the stream count drops at once when the second picture closes.

- The layout menu's Browse, Watch and Theater pictures are line icons like the rest, instead of grey filled boxes.

- Settings: the logo, Back to TV and the section buttons stay at the top while you scroll, and the section you are in is filled.

- Tests: the recordings storage test no longer assumes three recordings are exactly the same size (it failed on GitHub when one got an extra chunk).

## v21 (2026-12-16)

- Review fixes: bringing back the last hidden category ends "Show them" (the sidebar no longer stays stuck open); a stream stopped in Settings → Admin leaves the list at once; More categories says why it won't fold while hidden ones are shown or when there is nothing of yours to go back to; the hide message names "Show them".
- Full-view walk-through fixes: home-city channels show their short name ("ABC KMGH") in every view; the account menu has its own Streams line and a Simple view switch with its own icon; the info panel says "Fade while watching" and "Close"; the rewind bar reads "Rewind 1:49" or "0:30 behind"; Watch's note matches the menu and its side strips are wider with icons; the login in use says "In use", "2 streams at a time", without a second Back to TV; Settings → Admin lists who's watching right there.
## v20 (2026-12-15)

- Fix: "Show them" now shows every hidden category; with More categories or a group folded away they stayed out of sight (Radio, for one).
- Choose categories names groups in full (Caribbean, Australia, New Zealand…), and the categories inside a group drop the repeated code.
- Icon links carry ?v=20, so browsers fetch the new logo at once instead of keeping the old one for a day (Restart: the sign-in page is in auth.js).
- Choose categories moved into the ⇅ menu at the top of the categories; the bar under them only shows when categories are hidden.
- The bar under the categories says what it means: "3 categories hidden · Show them", and Clean up is now "Choose categories" (also in the account menu).
- The guide's category list follows the sidebar: your own categories first, then pinned ones, All Channels, and the named groups (United States, United Kingdom…) in your profile's own order, with short names inside each group.
- New logo: a TV whose corner breaks away into pixel crumbs, on the app icon, the browser tab, and beside the name in the top bar, Settings, the loading screen and the sign-in page (Restart: the sign-in page is in auth.js).
- New icons: two channels at once is two screens (it looked like Pause), the layout button keeps one icon, and the layout menu's Watch and Theater pictures differ clearly; plainer menu wording.
- Category search: an × clears it, and it finds groups by their full names too ("united" finds US and UK categories).
- Categories: the groups under More categories use full names (United States, Ireland, Caribbean…; "Other" is now "Everything else"), read like the categories they hold, and can be put in your own order (arrows or drag), kept per profile. "Watched most" is gone from the sidebar. (Restart)
- The TV Guide button moved next to the logo and is filled blue.
- Categories: your own groups (home city, Live now, Favourites, your lists, Recent, Recordings and pinned categories) stay on top; All Channels and the provider's categories fold away behind "More categories" (opens by itself while one of them is in use). The channel list starts on your home city, else Favourites, else Recent, and comes back there instead of All Channels.
- Simple view: a viewer who doesn't manage the service no longer gets the Settings item; the account menu has everything they need.
- Simple view, after a second walk-through: switching it on asks for your city when none is set; home-city names stay short over the video and in the guide; More is a small menu with words; Settings drops the login, storage and shortcut details for viewers; "Remind me"/"Record" and "1:31 behind" spelled out; the guide card's "Full view" is now "Close the guide"; "1 channel".
- New: Simple view, per profile (account menu or Settings): fewer buttons (the rest behind •••), home-city channels without the state and city, no provider numbers or stream details, search shows your own channels first, a quieter guide bar (Options), text one size larger. On for profiles added from now on. (Restart)
- Text size: the four sizes side by side in the menu and Settings, instead of one button that steps round.
- Settings: Disconnect this screen, and Add a login once a login exists, only for those who manage logins.
- New: block single channels on a kid's profile (Settings → Profiles → Edit → Blocked channels), for a show that isn't for kids inside an allowed category. The proxy refuses them too, and stops one already playing. (Restart)
- Kids: on a kid's screen, typing letters searches instead of firing one-key shortcuts; an empty search says the channel isn't on this profile and how a grown-up shows everything; no Add a login or Disconnect in Settings.
- The provider's address no longer shows in the tab's title or Settings → TV service for people who don't manage logins.
- The provider's heading rows ("▼•●• Kids Channels •●• ▼") no longer show as channels.
## v19 (2026-12-15)

- Fix: channels with Dolby Digital (AC-3) sound (Chicago NBC WMAQ) never played in Chrome: the main picture sat on "Connecting…" holding a stream, and as the second picture it reconnected every 4 s for good. The picture now plays without sound, with a notice; a second picture that keeps failing closes after two retries; a TS stream that falls back to hls.js gives up after 20 s instead of hanging.
- Search covers every category by default; the Category button narrows it.
- The Guide button opens and closes the guide (blue while open); the CRUMBELTON logo goes home.
- Two channels: clicking the small picture switches the sound either way (with a hint); picking a second channel clears a search that only lists the playing one; the small picture says "Starting…".
- Find a show also lists event slots whose time is only in the channel name.
- With nothing playing, the guide opens full size instead of the empty video layout. The account menu shows the provider's address only to those who manage logins.
- Guide: "Find a show" box in the guide bar lists matching shows on every channel, soonest first (as far ahead as the guide goes, about a day). The same show at the same time on many channels is one row, on your favourite or home copy, "+N channels". A pick opens the show's card: Watch, Record, Remind me.
- Search: a word you type must start a word ("NCIS" no longer finds San Francisco stations, "ice" no longer finds Nice), and with 3+ letters it also finds shows later in the guide, shown with their day and time ("Tomorrow 7:00 PM: Figure Skating").
- Search: a × clears it; picking a category ends a search of every category (the new category no longer opens empty); a search with no results in a category says so and offers Clear search.
- First visit: a profile with no home city is asked once "Where do you live?" (Not now leaves a pointer to Set home city…).
- A channel starting up shows "Starting… 50%" instead of "Buffering 6 / 12s".
- Home city: part of a name that fits only one city ("San Ant") is saved as that city, so the group and the guide show its full name.
- Fix: searching inside a category said e.g. "178 found by what's on now or next" when one was shown (it counted the matches in other categories too).
- Fix: Settings → Your channels' "Show again" button was drawn as a plain browser button; it now matches the others.
- Fix: channels named "SD | City | …" (South Dakota) got a false SD quality badge and showed as "| Rapid City | NBC KNBN" in the guide; the region and city before the second "|" are no longer read as quality tags.
- Fix: the guide's title fitting measured the wrong edge when the text size zooms the page (big screens), so some titles still lost their start.
- Fix: recordings on channels with "|" in the name (every local channel) weren't recognised: no red dot in the guide, the Record button didn't change to Cancel, and the Recordings page had no "Every episode" button. The server keeps names without "|" and ":", and the player now compares them the same way.
- Fix: Esc with a sort menu, the list menu or Later today open closes it instead of stopping the channel.
- Fix: right after clicking a channel in the list, Space pauses it (it started the channel again).
- Guide: a show that began before the left edge keeps the start of its title (it wraps or ends in …); scrollbars in the guide are dark.
- Wording: the home city box no longer says home channels play first when you sign in (nothing starts by itself); Settings' "Your channels" mentions your lists.
- Fix: closing or reloading the page within a second and a half of pressing Stop left the server holding the stream for about two minutes (the player waits that long before telling the server, and the close missed it). The page now tells the server as it closes.
- The player no longer starts a channel by itself when you pick a profile or open the site; it opens on your last category and waits for you to pick one, so opening it doesn't use up a stream.
- Second walk-through: the guide opens on the half hour before when the current one is less than 15 minutes old (the time pill on the now line was cut off at the edge); on mid-size windows the info panel gives the show more room (the channel name was cut to a few letters) and the Stream column drops the buffer bar; narrow windows hide the guide's hint text.
- Fixes from a walk-through in Chrome: the Stream panel said "Nothing playing" for the channel that started on its own once the channel list refreshed; shows behind the guide's channel column showed through on the playing row; the guide opened a few minutes before the hour (a sliver of the show before), and now opens on the half hour; the guide and the info panel show short names ("ABC KMGH" for "CO | Denver | ABC KMGH", hover for the whole name); a search of every category lists favourites, then your home city, then recent channels first, and channel-name matches before show matches; the clock over the video no longer sits under the Info button; the Next line wraps on mid-size windows; the New list box in Settings and the list pop-up are styled; the account button shows who is watching, and its menu counts channels like All Channels (without hidden categories).
- New: **AirPlay** (Safari) and **Cast** (Chrome, mostly Android) buttons play the channel on a TV through a one-off cast link, about 20–30 s behind live. (Restart)
- The guide now opens **With video** unless you turned it off on that screen.
- Fix: channel names in the guide were cut to a letter or two; the hide and list buttons now show over the row only while you point at it.
- New: the guide **With video**: categories on the left, the show's details and the playing channel on top, the timeline below. Click a channel to watch it without leaving the guide; click a show for its details in the top left.
- No house PIN behind Google sign-in: with `SIGNIN_HEADER` set, a device already signed in with an allowed Google account goes straight to Who's watching? (Restart) Coming back from Google takes one quick same-site hop, because the sign-in cookie is SameSite=Strict (it looped before).
- New: your own lists of channels (Sports, News, Kids…): the list button next to a channel's star adds it to one or makes a new one. Each list shows under Favourites and in the guide, in your own order; Settings → Your channels renames and deletes them. Kept per profile. (Restart)
- New: a clock in the top bar, over the video and in the guide.
- Guide: Rows: Roomy, Compact or Compact with names only (no logos), saved per screen.
- Guide: shows the provider marks as new or live (ᴺᵉʷ, ᴸᶦᵛᵉ in the title) show the plain title with a New or Live pill, in the guide, the Now panel, Later today and the show card. The Plex tuner's guide marks them New for Plex. (Restart)
- Fix: an every-episode recording now matches a show whether or not the guide marks that airing ᴺᵉʷ; before, a series set up from a repeat skipped the new episodes. (Restart)
- New: hide single channels (the crossed-out eye on a channel in the list or the guide); they leave every list and the guide on every screen of your profile, search still finds them, and Settings → Your channels shows them again. (Restart)
- New: channel order: the ⇅ button over the channel list (and Order in the guide) sorts by provider order, **Most watched** (counted per profile, after 2 minutes of watching) or A → Z. Favourites keep the order you drag them into. (Restart)
- Guide: clicking any show opens its card with the description. A show on now offers Watch (Enter plays), Record from now and Every episode; a show that has ended shows its details. Clicking a channel name still plays it at once.
## v18 (2026-12-15)

- Fix: Plex tuner: channel logos were blank in Plex's guide, because Plex won't download pictures from the server's own address. The guide now gives Plex the provider's own logo links (never one holding the login or pointing at a private address). (Restart)
- Fix: Plex tuner: when the ticked categories passed 500 channels, favourites could be left out; favourites now always go in first. (Restart)
- New: Plex tuner. CRUMBELTON can appear in Plex's Live TV & DVR as a network tuner (like an HDHomeRun), so Plex can play and record your channels with its own guide. An admin picks whose favourites and which categories Plex gets (Settings → Plex tuner). Each Plex stream counts against your stream limit and shows in Who's watching as Plex. Off unless `TUNER_PORT` is set and an admin turns it on; only Plex on the same server can reach it, and Plex never gets the provider login. Design: docs/design/plex-tuner.md. (Restart)

## v17 (2026-12-15)

- Code: server.js split into modules (config, router, sign-in, sessions, settings, provider requests, guide, logging), and every address the proxy answers is now one line in a route table that says who may use it; one place enforces sign-in, other-website, admin and owner checks. A test tries every route as a stranger, another website and a non-admin, and checks the Docker image copies every module. Also: a kid's channel check that can't be made now refuses the channel, and "was my stream stopped?" answers only about the screen's own playback. No change to what you see. (Restart)
- Fix: building a big guide (the provider's is 135 MB) ran the proxy out of memory: each kept title held its whole download chunk in memory (V8 string slices). Kept guide text and the kids' channel map are now copies; Node in Docker gets a 320 MB heap. (Restart)
- Player: provider logos that aren't web links (or inline pictures) are ignored; the stream count from saved logins is always shown as a number; profile and recording ids are passed safely; a new browser test feeds hostile channel names, categories and guide text through the whole page (found in a code review).
- On a server the proxy now fetches only from the providers' own hosts by default (`PROVIDER_HOSTS=auto`): the saved logins' hosts and the hosts they point to, each on its own port, learned as they come; admins can still try a new provider, logos come from any public host on web ports (found in a code review). (Restart)
- Admin rights last an hour after a PIN (`ADMIN_MINUTES`); the screen stays signed in and on its profile, and **Unlock admin settings** takes the admin's own PIN or the admin PIN (found in a code review). (Restart)
- Memory and stalls: channel lists stream through line by line (the proxy's and the kids' check), outside fetches go 4 at a time per screen and 8 in all with a 64 MB budget for text held whole, and profile PIN checks run off the main thread (found in a code review). (Restart)
- `TRUST_PROXY=1` now needs `TRUSTED_PROXIES`: only the named reverse proxy may say who the visitor is (before, any private address could); on the network the proxy won't start without it (found in a code review). the server already sets it. (Restart)
- Making an existing profile an admin now needs a PIN of 6 or more characters (a new one if its PIN is shorter or older than this check); PIN lengths are kept beside the hash (found in a code review). (Restart)
- The provider login is sealed on disk (AES-256-GCM, key in `KEY_FILE`/`DATA_KEY`, its own Docker volume): saved logins in settings.json and its backup, recording and series links in recordings.json; stream limits keep a hash of the username; data files are owner-only. Admins' screens get stand-ins too, so no browser keeps the real login (found in a code review). (Restart)
- Parental controls: a channel is known by provider, account, stream type and number (a movie or another account's channel with an allowed number isn't allowed); an allowed HLS playback is tied to the kid's profile and current rules; when the rules or the screen's profile change, a channel no longer allowed stops at once (found in a code review). (Restart)
- A playback and its rewind copy now belong to the browser that started them: another signed-in screen that learns the id can't join, read, release or end them (found in a code review). (Restart)
- The real provider login now goes only to that login's own provider host: a stand-in aimed at any other server stays a stand-in (found in a code review). HLS pieces on a CDN still play. (Restart)
- Security fixes from a full review (docs/reviews/2026-12-14-security-review.md): a kid's screen stays limited (leaving the profile or opening a grown-up's needs a grown-up's PIN); the house PIN comes before Who's watching?; only links the proxy handed out are relayed, always as video; the provider login stays on the proxy for screens that aren't admin; longer rewind can't fill memory or the disk; the guide reader can't freeze the proxy; a broken playlist can't crash recordings; recordings follow Streams allowed; logins never reach the logs; longer PIN lockouts, admin profile PINs 6+, a new cookie on each profile pick or unlock, `__Host-` cookie over HTTPS, `TRUSTED_PROXIES`. (Restart)
- Two channels at once: Shift+click a channel (or the Two button) to open it in a small picture over the first; drag it to a corner, swap the two, or switch to side by side. Sound from one at a time (click it or press A). Uses the account's second stream.
- Rewind live TV up to 30 minutes: the proxy keeps the last 30 minutes of the channel you watch on disk; going back further than the screen holds plays that copy, with a bar to jump anywhere in it. No second stream is used. Shift+J / Shift+L skip a minute. (Restart)
- When a channel's copy won't start, keeps failing or freezes three times in 5 minutes, the player switches to the next copy and says so.
- One row per channel: SD, HD and 4K copies of a channel in the same category are merged into one row that plays the best copy; a Copies button over the video picks another, remembered per screen. The loading spinner no longer blocks the controls while a channel connects.
- Parental controls: a profile can be a kid's profile, which sees only the categories an admin ticked (adult-looking categories and channels never); the proxy refuses to play or record anything else for it. A grown-up's PIN shows everything until the page is closed. (Restart)
- Show descriptions from the full guide: the proxy now keeps them and sends one channel's when needed, so the guide's show window, the Now panel and Later today describe shows on any channel, and series recordings from the full guide can skip repeats. (Restart)
- Fixed: Later today over the video opened nothing while the info panel was hidden (the list lived inside that panel). (Page refresh)
- Later today is also over the top of the video, next to the channel name, so it works with the info panel hidden. Channels outside the full guide now ask the provider for 12 shows instead of 4, so their Later today list isn't cut to two. (Page refresh)
- Now panel: **Later today** next to the Next line lists the rest of today's shows on the channel, each with a reminder bell and a record button. A long Next title now shortens instead of pushing its buttons out of view. (Page refresh)
- Subtitles: a CC button in the player bar (and the C key) when the stream carries captions; hidden otherwise. (Page refresh)

## v16 (2026-12-14)

New: a family TV setup. Viewing profiles with Who's watching? as the way in, recording (now, from the guide, and whole series) with a storage limit, pause and skip, a Settings page for the admin tools, and a redesigned player, channel list and guide.

- Guide: a favourite star on each row, quality badges from the channel name's tags (4K, FHD, HD, 50FPS…), and a Show picker for how many hours fit across the screen (2–6, per screen). (Page refresh)
- Sign-in is now "Who's watching?": a new device picks a profile, and only a profile with a PIN asks for one; "Use the house PIN" is still there. Settings always lists Profiles, with an admin-PIN unlock to set them up. (Restart)
- Start-up and Settings: the player now opens on "Who's watching?" and then goes straight to TV with the screen's last saved login. The old connect screen is a Settings page (account menu) with Profiles, TV service (logins, streams allowed, add a login, disconnect), Recordings (storage limit), Admin (Who's watching, admin PIN) and This screen (text size, shortcuts, lock). The person a screen already is opens without their PIN. (Restart)
- Viewing profiles: "Who's watching?" on each screen, optional PIN per profile, an admin manages them (Profiles… in the account menu). Favourites, recent, reminders, categories, home city, recordings and series are kept per person; logins, streams allowed and the storage limit stay shared. The first profile is the admin's and takes over everything saved so far. The same show recorded by two people is one recording. Who's watching shows the person. (Restart)
- Recordings storage limit, set by an admin: over it, the oldest finished recordings are deleted (never one marked Keep); a usage bar in Recordings. (Restart)
- Admins only: the streams allowed (now kept by the proxy, so a screen can't raise it) and saved logins (add, edit, delete). Other screens still sign in with a saved login. With a PIN but no ADMIN_PIN, everyone signed in counts as an admin for these. (Restart)
- Series recording: "Every episode" in the Guide (a later show) or on a recording. The proxy reads the channel's guide every 30 min and schedules each airing of the title; keeps the newest 3/5/10/all; skips repeats when the guide describes episodes. Series listed in Recordings (Settings, Stop series). Back-to-back recordings on one channel now meet instead of overlapping. (Restart)
- Fixed: after Disconnect and connecting again without reloading, the guide could fail until recordings were refreshed.
- Player bar: Stop is a plain square next to Pause (it ends watching and frees a stream); Record is a red dot with "Rec", which becomes a red "Recording" pill while recording. Recordings is also listed under Recent in the categories. (Page refresh)
- Recordings: record what's on (⏺ in the player bar, or R) or a show still to come (Guide: Record or Remind me; the dot next to "Next"). The proxy records, so screens can be off. Recordings list in the account menu: play with a seek bar (also while still recording), download, stop, cancel, delete. A recording uses one of the account's streams; a scheduled one is skipped (with a notice) if every stream is in use. Saved in RECORD_DIR, a new `crumbelton-recordings` volume in Docker. New file `recorder.js`. (Restart)
- Pause and skip: pause, back 10 s and forward 10 s in the player bar (Space / K, J, L, End, and a remote's media keys), a "behind live" time on the pill and a Go live button. Works within what the browser has loaded (about 3 minutes back). (Page refresh)
- UI polish, phase 5: the player shows the channel, a LIVE pill and the show across the top of the picture, with one translucent bar of icon buttons at the bottom. The Now panel gains quality badges (4K, HD, 50FPS…) and the show's description (from the provider's short guide). The status just says Streaming. The PIN page and the connect screen have the player's fonts, rounded cards and fields, and fit their window. (Restart)
- UI polish, phase 4: the guide has taller rows with channel logos, two-line titles that stay in view at the left edge, the show on now filled up to the current time with minutes left, faded past shows, and the time marked in the header. (Page refresh)
- Smart category order, now the default: pinned categories, then the ones you watch most, then the rest under foldable region headings (US, UK…) with your home region first. Pins and watch counts are shared between screens. A saved "Most channels" order switches to Smart once. (Restart)
- UI polish, phase 3: the info panel leads with the show on now in large type; the stream details are a two-line summary, with the full list behind a Details button (remembered per browser). (Page refresh)
- UI polish, phase 2: channel rows show what's on now with a thin bar of how far into it you are (hover for the times and minutes left), on even logo plates; they update every minute. Categories show the provider's prefix (e.g. "US |") quietly so the part that differs stands out, the shortcuts (home city, Live now, Favourites, Recent, All Channels) sit above a divider, counts are plain, and live events show as a red dot. (Page refresh)
- UI polish, phase 1: text is now in DM Sans (a proper reading font, self-hosted) instead of the typewriter-style DM Mono, which is kept only for technical figures; Syne stays for the wordmark and headings. Labels are in sentence case, the smallest text is a size larger, and the whole player scales with the screen (bigger on a TV or large monitor). New **Text size** item in the account menu (Auto, Larger, Largest, Smaller), saved per screen. (Page refresh)

## v15 (2026-12-14)

New: reminder notifications. Otherwise the player looks the same, but now contacts only the proxy (fonts and logos included) and plays through current libraries.

- Reminder notifications: setting a reminder asks once for permission; then a reminder also comes as a system notification when the player is not in view (background tab, minimized, behind another window). Shown through a tiny service worker (`notify-sw.js`) that never handles the page's requests. (Restart + page refresh)
- All channel logos now come through the proxy, not only `http://` ones on the HTTPS address, so screens never contact the logo hosts. The content security policy allows images only from the proxy, and names no outside host at all. (Restart + page refresh)
- The player's fonts (Syne and DM Mono) now come from the proxy instead of Google Fonts, so opening the player contacts no outside service except for channel logos. The content security policy no longer allows Google. Looks the same. (Restart + page refresh)
- Browser tests now fail if the page requests anything outside the proxy, and check both fonts load.
- Updated mpegts.js from 1.7.3 to 1.8.2, the library most channels play through (MPEG-TS). (Page refresh)
- The browser video test now also plays a live MPEG-TS stream with real video through mpegts.js.
- Updated hls.js from 1.4.12 to 1.7.5 (fixes for playback stalls and recovery in HLS streams). Used for channels that come as HLS, and when MPEG-TS playback fails. (Page refresh)
- New browser test plays real video through hls.js, so a library update that breaks playback is caught.
- Version is now 15. (Restart)

## v14 (2026-12-14)

- Stricter content security policy for the player: inline scripts and `onclick=` handlers are no longer allowed (no `'unsafe-inline'` for scripts). The page's own script is allowed by its fingerprint, and its 110 inline handlers became `data-click="…"` actions run by one listener that can only call a fixed list of the page's functions. Nothing changes on screen. (Restart + page refresh)
- The browser test now clicks through every control (`tests/browser/controls.test.js`) and fails on a blocked script or a broken action.
- Version is now 14. (Restart)
- New browser smoke test of the player page (`npm run test:browser`), also run on GitHub. It uses `playwright-core` as a development-only package with the browser already installed; nothing changes for the proxy or the Docker image.
- Fixed the proxy log: every line was cut short (often to one letter) since v10, so it was no use for finding problems. Logins are still masked. (Restart)

## v13 (2026-12-14)

- Admins can stop any stream from Who's watching (Stop, then Sure?). Its slot frees at once, and that screen shows "Stopped by an admin" instead of reconnecting. (Restart + page refresh)
- Version is now 13. (Restart)
- Who's watching, for admins only: the account menu lists every stream playing through the proxy (channel, device, address, how long). A signed-in browser becomes an admin by entering the new optional `ADMIN_PIN` under Admin… in the account menu; without a PIN (this PC) it is always on. Set `ADMIN_PIN` in `.env` on the server to use it. (Restart + page refresh)
- Reminders for upcoming shows: click a later show in the Guide, or the bell next to "Next" under the player. A minute before it starts, every open screen pops up Watch / Dismiss. Listed (and cancelled) under Reminders in the account menu, and shared between screens. (Restart + page refresh)
- Tests wait for streams to close instead of sleeping a fixed time, so they no longer fail now and then when all test files run at once. (Tests only)

## v12 (2026-12-14)

- On an HTTPS address (such as tv.example.com), channel logos that are only on `http://` now come through the proxy instead of being blocked by the browser. Images only, up to 1 MB, cached for a day. (Restart + page refresh)
- Version is now 12. (Restart)
- The player loads its libraries only from the proxy (`vendor/`); the fallback to public CDNs is gone.
- The player page's content security policy is now enforced instead of report-only, without the CDN hosts, and adds no plugins (`object-src 'none'`), no `<base>` tag and same-site forms only. (Restart)
- Deployed with Docker on the media server at https://crumbelton.example.com, home network only, through Traefik with the existing `*.example.com` certificate. PIN required; no host port published.
- tv.example.com now redirects to it at home (IPTVnator, which had that name, was retired), and the Uptime Kuma monitor that watched IPTVnator now watches CRUMBELTON.

## v11 (2026-12-13, running since the 21:29 restart)

- The player libraries (hls.js 1.4.12, mpegts.js 1.7.3) are served by the proxy from `vendor/` instead of public CDNs, with their licenses; checked against independent copies and published hashes. If they are ever missing, the player falls back to the CDN copies. (Restart + page refresh)

- Version is now 11 (`/health` reports it after the restart); `package.json` matches and a test keeps them in step. (Restart)
- Docker: the PIN goes in a `.env` file (see `.env.example`, never committed); the container runs read-only with no extra privileges and a 512 MB memory cap.
- GitHub runs the syntax checks, the tests and a Docker build on every push (no real provider involved).
- Favourites, recent channels and the last channel are saved as host + stream id (e.g. `host/stream/12345`) instead of the full link with your login. Existing lists convert automatically when a screen loads the new page, and the proxy's shared copy is replaced on the next sync. Favourites now survive a provider password change. Refresh every open screen: a page still running the old version shows empty favourites until it is refreshed. (Page refresh)
- Security headers: no Referer sent to logo hosts or anyone else, pages can't be framed by other sites, and a report-only content policy lists in the browser console anything the player loads from elsewhere (nothing is blocked). (Restart)
- Private-address blocking covers more disguises: IPv6 forms that hide a local IPv4 address (`::7f00:1`, NAT64, 6to4), and reserved IPv4 ranges. (Restart)
- New optional `PROVIDER_HOSTS`: limit the proxy to your provider's host names. (Restart)
- HLS channels now count toward "Streams allowed". Before, an HLS channel only counted for the moment its playlist loaded. Each playback has an id; the player frees its slot the moment it stops, switches or closes, and a reconnect of the same playback is never blocked by itself. (Restart + page refresh)
- When you leave a channel before the provider has answered, the proxy now cancels that provider request (including redirects) instead of letting it run for up to 20 s. This frees provider slots faster during quick channel switching. (Restart)
- HLS playlists over 2 MB, or cut off mid-download, get a clear error instead of hanging. (Restart)
- The crash log masks logins and CDN tokens, rolls over at 1 MB, and more than 5 errors in 10 minutes restart the proxy (START.bat / Docker bring it back). (Restart)
- Ctrl+C or `docker stop` now closes the proxy cleanly. (Restart)
- Logs also mask Xtream links without a /live/ prefix and `token=`-style query values. (Restart)

### Earlier in v11 (running since the 21:10 restart)

- PIN sign-in: each browser now gets its own random sign-in instead of one shared code. "Lock this browser" really ends that browser's sign-in, even if the cookie was copied. Browsers signed in with a PIN before this change sign in once more. (Restart + page refresh)
- Sign-ins are kept in `data/sessions.json` (hashes only) and survive restarts; changing the PIN still signs everyone out. (Restart)
- The proxy refuses to start on a network address without a PIN of at least 8 characters, or with `change-me`. This PC (START.bat) is unaffected. (Restart)
- Wrong-PIN lockouts: new `TRUST_PROXY=1` counts each visitor's real address behind Caddy or a Cloudflare Tunnel, and 50 wrong PINs from anywhere pause new sign-ins for a few minutes. (Restart)
- Sign-out is a POST, so a link on another site can't sign you out. (Restart + page refresh)
- `docker-compose.yml` opens port 3000 only to the server itself, ready for HTTPS in front.
- Without a PIN the proxy only answers on `localhost` / `127.0.0.1` / `[::1]` (or names in the new `ALLOWED_HOSTS`). This blocks "DNS rebinding", where a website could have read your recent channels through the proxy. (Restart)
- A malformed cookie, or any unexpected error in a request, now gets an error reply instead of leaving the request hanging. (Restart)
- Guide: a strange channel id or a cut-off download no longer leaves the guide stuck until a restart; at most 4 guides are cached. (Restart)
- Shared settings are saved safely: written to a new file then swapped in, the previous copy kept as `settings.json.bak`. A damaged `settings.json` is kept aside and the backup loaded, instead of everything resetting. (Restart)
- Shared settings ignore invalid "last changed" times, and a device whose clock runs ahead can no longer win every later change. (Restart)
- Automated tests (`npm test`) against a fake provider: playlist, fetch, guide, streams, stream limit, HLS rewriting, settings, private-address blocking, log masking. No real provider is contacted.
- `server.js` can be loaded by the tests without starting the proxy. No change in behaviour.
- Added `CHANGELOG.md`, and review documents under `docs/reviews/`.
- `.gitignore` now excludes `*.zip`, since an archive of this folder can contain `data/` with the provider login.

## v10 (2026-12-13)

- README brought up to date for v10: corrected which settings are shared, listed the icons, manifest and `data/` folder, and described installing the player as an app.
- Baseline as first committed: top bar with logo, now playing, Guide and account menu; column headers with a search box under each; Live now; shared settings; category clean-up; PIN sign-in; stream limits; full guide grid; Now and Stream info panel; crash protection; app icon and manifest.
- A `server.js` fix that closes a stream failing partway is in the code but only becomes active at the next proxy restart (Restart).
