# Using CRUMBELTON

## Your first visit

1. **Sign in.** A new browser asks for the house PIN once (remembered for 90 days). On your own PC without a PIN there is no sign-in.
2. **Add your TV service.** With no login saved yet, the player opens **Settings → TV service**. Pick **Xtream Codes** (server
   address, username, password) or **M3U URL** (paste the playlist link, or **Choose a file…** to upload the playlist file),
   give it a name and **Connect**. The channel list loads; the login stays on the proxy, and browsers only ever see stand-ins for it.
3. **Set the streams allowed.** In the same place (✎ on the login), set how many streams your plan allows at once. CRUMBELTON
   counts every screen against it and says "all streams in use" instead of letting a channel stall.
4. **Set up profiles** (optional but worth it): **Settings → Profiles → Set up profiles**. The first profile is the admin and
   takes over everything saved so far. Each person gets their own favourites, recent channels, lists, reminders and
   recordings, with an optional PIN; a kid's profile only sees the categories you allow. From then on each new visit starts at
   **Who's watching?**.
5. **Make it yours.** Pick your **home city** at the top of Categories (your local channels first), star a few **favourites**
   (☆ on a channel), and turn on **Simple view** in the account menu for anyone who wants fewer buttons.
6. **Watch.** Click a channel. Nothing ever starts by itself, so opening the page never takes one of your streams.

![Settings → TV service with a saved login](screenshots/settings-tv-service.png)

## Everyday basics

| To… | Do this |
|---|---|
| Change channel | ↑ ↓, or type its number |
| Pause, go back 10 s, back to live | Space, J, End |
| Open the TV guide | G (or **TV Guide** in the top bar) |
| Open Home | O (or **Home**) |
| Search channels and shows | / |
| Record what's on | R, or **Rec** in the controls |
| Watch two channels at once | Shift + click a second channel |
| See every key | ? |

## A quick tour

**Live TV.** Categories on the left (your home city, favourites, recent and your own lists first, then the provider's
groups), channels in the middle with what's on and how long is left, and the player. While nothing plays, the player area
shows a short version of Home. Right-click a channel for everything you can do with it.

![Live TV with nothing playing: your channels on now, favourites and reminders](screenshots/live-tv-idle.png)
![The channel menu: watch, second channel, favourites, lists, record, schedule, hide](screenshots/channel-menu.png)

**Home** (O): what's on now on your channels, favourites, recently and most watched, tonight, recordings and reminders.
Customize hides and orders the sections, and you can choose to start on Home.

![Home](screenshots/home.png)

**TV guide** (G): from an hour ago to a day ahead (filled as far as your provider's guide goes), for any category, with favourites, quality badges from the channel names and New / Live tags where the provider marks them. Point at a show
for its details; click it to watch, record, record every episode or set a reminder.

![The TV guide grid](screenshots/guide.png)

**Guide with video:** keeps the channel playing above the guide while you browse, with the picked show's details and buttons.

![The guide with video](screenshots/guide-with-video.png)

**Simple view:** fewer buttons and bigger text, for anyone who just wants to watch.

![Simple view](screenshots/simple-view.png)

**The account menu** (top right): reminders, recordings, text size, Simple view, keyboard shortcuts, streams in use,
Settings and Lock this browser.

![The account menu](screenshots/account-menu.png)

## Starting up and Settings

- **A new device** (signed out) asks for the **house PIN** once (it's remembered for 90 days), then shows **Who's watching?**. Nobody gets in by picking a profile without a PIN.
  With `SIGNIN_HEADER` set (for example a Google sign-in through oauth2-proxy in front) there is no house PIN page: signing in with an allowed Google account goes straight to **Who's watching?**.
- **Opening the player** shows **Who's watching?** (once there are profiles). Pick yourself and it goes straight to TV with this screen's last saved login: no connect screen. It opens on your last category, but nothing plays until you pick a channel (starting one by itself would take one of the account's streams). The person this screen already is opens without their PIN; anyone else's PIN is asked. Reloading the page doesn't ask again; a new tab or a new visit does.
- **Settings** (account menu) shows one section at a time, picked in a sidebar (↑ ↓ move through it):
  - **Personal**: **Profiles** (add, edit, delete; Switch profile; Lock this browser / Sign out of this profile), **Appearance** (text size, Simple view), **My channels** (your lists and hidden channels), **Playback** (buffer size, layout, whether the guide opens with video, channel numbers) and **Keyboard shortcuts**.
  - **DVR**: **Recordings** (open the list) and **Storage** (space used and the storage limit).
  - **System**: **TV service** (saved logins with Watch, ✎ for name and streams allowed, ✕, and Add a login; with two or more saved logins, the account menu also lists them under **TV service**, the one in use ticked: one click switches this screen. Each screen watches one TV service at a time, and each login counts its own streams), **Streams** (in use now, and how many each login allows), **Administration** (Who's watching, or unlock with the admin PIN), **Plex tuner** and **Diagnostics** (channel health).
  - Each setting is tagged **This computer** (only this browser), **Your profile** (follows you to every screen) or **All users** (the whole household).
  - Settings opens at the section you last picked (Profiles the first time; TV service before connecting). The bar with the logo and **Back to TV** stays at the top.
- With no saved login yet, or when the login fails, the player opens Settings at TV service with the reason. Non-admins see the same page without the admin parts. Profiles is always listed; before there are any, it offers **Unlock with the admin PIN** so an admin can set them up.

## Using the player
Press **?** in the player for this list.

| Key | Action |
|---|---|
| ↑ / ↓ · Page Up / Down | Previous / next channel (skips offline channels and empty event slots) |
| Backspace | Last channel: flip back and forth (a channel counts once you've stayed on it 5 seconds) |
| Space · K · Play/Pause key | Pause / play |
| J · L · Rewind / Fast-forward keys | Back / forward 10 seconds |
| Shift + J · Shift + L | Back / forward a minute |
| End | Back to live |
| Shift + click a channel | Open it as a second picture (two channels at once) |
| A | With two channels on: sound from the other picture |
| 0–9 | Type a channel number, it switches after 1.5 s |
| Alt + 1…9 | Favourite 1 to 9 |
| / | Search channel names and what's on now / next |
| G | TV guide grid (open or close) |
| H | Home stations |
| V | Layout: Browse → Watch → Theater |
| W | Theater (video fills the browser window) |
| F or double-click | Windows fullscreen |
| P | Picture-in-picture (floating window) |
| [ / ] / \ | Show / hide categories / channels / info panel |
| ← → on a list, Enter | Move between categories, channels and video; open the highlighted item (TV remotes too) |
| Mouse wheel on video | Volume. Shift + wheel changes channel |
| S | Save / remove favourite |
| M | Mute |
| C | Subtitles on / off (when the channel has them) |
| I | Channel info |
| D | Playback statistics over the picture |
| O | Home: open or close |
| Esc | Close a menu, the guide or a dialog, leave theater / fullscreen, otherwise stop |

- **Top bar**: the CRUMBELTON logo goes home (closes the guide, Settings and menus, clears the search, shows your home city, else Favourites, else Recent), **Home** (O), **Live TV** (the channel list and the player: closes Home, the guide, Settings or a dialog, and whatever is playing carries on), **TV Guide** (G) and **Recordings**; the one in front has a quiet blue background. Then what's playing, the **bell** (a number for reminders still to come, a red dot while something records; it lists recording now, reminders, skipped or failed recordings, recordings coming up and recorded today, with All reminders and All recordings), the clock and the account button (name and streams in use). On a narrow window or with bigger text the bar makes room by itself: first the show title goes, then what's playing, then the button labels (icons stay), then the clock. Simple view shows Home, Live TV and TV Guide only. Its menu has Settings, Switch profile, Reminders, Recordings, Choose categories, Text size, Keyboard shortcuts and Lock. Who's watching, the admin PIN, Streams allowed and Disconnect are in Settings.
- **Searching**: each column has its own box under its header. Over the categories: find a category. Over the channels: search channels and show titles (3+ letters), in this *Category* or *All*. Press / to jump there.
- **Player**: moving the mouse shows the channel name, a LIVE pill and the show across the top of the picture, and a bar of buttons at the bottom in groups: pause and stop; back 10 s, forward 10 s (Start over and Go live when they apply); Rec; channel up / down; then subtitles (when the channel has them), volume (click the speaker to mute), favourite, layout, **More** (•••) and fullscreen. **More** holds last channel, two channels at once, pop out and playback statistics, each with its key (a tick shows the ones that are on); Simple view's More also has the layout. Hover a button, or Tab to it, for a tip with its name and key. The bar fades while you watch; faded, it takes no clicks or Tab stops until you move the mouse or press Tab. When the player is narrow (big text, a small window), the volume slider and the Rec and CH labels give way so every button stays on the bar; the speaker still mutes and the keys still change the volume.
- **Pause and skip**: ⏸ pauses, ⟲10 and ⟳10 go back or forward 10 seconds. While you're behind, the LIVE pill turns grey and shows how far (e.g. −1:20, steady while you watch); pointing at it (or Tab, then Enter) says and does **Go live**, and a red **Go live** button appears too. The rewind bar says how far behind you are and how much the server has kept ("1:20 behind · 12:00 kept"); forward 10 near the end also goes live. The first 3 minutes back come from what this screen has loaded. If the provider drops the stream while you're paused, even during its "Reconnecting in…" countdown, the picture stays where you paused; play goes on from there and then reconnects.
- **AirPlay and Cast**: play the channel on a TV. Safari (iPhone, iPad, Mac) shows an **AirPlay** button when an Apple TV is around; Chrome, mostly on Android, shows a **Cast** button for a Chromecast or Google TV. The buttons appear a few seconds after the channel starts, and only for channels the proxy keeps for rewind (MPEG-TS; not HLS channels or recordings). The TV plays about 20–30 seconds behind live, this screen's sound goes off, and a note over the video has **Stop casting**. Changing channel here changes it on the TV after a few seconds; Stop stops both. Keep CRUMBELTON open on the phone or computer while casting. It uses no extra stream: the TV plays the same copy as this screen. How it works: the TV can't sign in, so the proxy makes a one-off link for that channel (`/c/…?t=<token>`), which only plays that channel and ends when it ends, when you stop casting, or after 6 hours. Behind a sign-in (Google, Traefik) only the `/c/` paths may skip it.
- **Two channels at once**: Shift+click a channel, or press the **Two** button (two screens) and then pick a channel. It plays in a small picture in a corner over the first; drag it to another corner. Its buttons (move the mouse over it) give it the sound, swap the two channels, switch to **side by side** (and back) and close it. Sound plays from one picture at a time: click the small picture (again to give it back) or press A. A second channel that keeps failing closes after two retries. When you start picking, a search that only lists the channel already playing is cleared. It uses both of your account's streams, so it only opens when nobody else is watching (otherwise it says so). The second picture is plain live TV: no rewind or recording. Stop closes both. The corner and the side-by-side choice are kept per browser. Up/Down skip the channel already in the small picture, and picking it any other way swaps the two pictures.
- **Rewind up to 30 minutes**: while you watch a channel, the proxy keeps the last 30 minutes of it on the server's disk (with recordings). Going back further than the screen holds plays the server's copy instead (the status says **Rewound**); once 30 seconds are kept, a bar above the buttons runs from the oldest moment kept (e.g. −28:32) to **Live**: drag it to jump. **Go live** returns to the live picture. It uses the stream you are already watching, so it never takes a second one, and it starts when you pick the channel: you can't go back to before that. Changing channel or Stop deletes the copy (also a minute after a screen goes quiet without saying so). At most 6 channels are kept at once, and none while the recordings disk is below `RECORD_MIN_FREE_GB`; a channel with no picture to cut at (radio) isn't kept. Those still play, with the 3 minutes. A long pause carries on from the server's copy where you paused. Channels the provider sends as HLS (.m3u8) only get the 3 minutes.
- **Start over** (Home, or the ⏮ button beside Rec): plays the show on now from its start (10 seconds early), from the server's copy. It shows only when the guide says when the show began, the show is more than a minute in, and the server has kept the channel since then (it starts keeping when you tune in, up to 30 minutes back). Go live (End) returns to live as usual.
- **Layouts** (Layout button in the player controls, or V): *Browse* shows everything. *Watch* gives a bigger picture and slides the lists away (the Categories and Channels strips on the left bring them back). The info panel's **Fade while watching** fades it while you watch; **Close** hides it (Info, top right of the picture, brings it back). The rewind bar reads *Rewind 1:49* (how far back you can go) or *0:30 behind*. *Theater* fills the window with the picture (not the whole screen: that's Fullscreen). The Layout button has one icon, a screen split into panels; the menu shows a small picture of each layout. The ‹ buttons and the strips on the left still collapse / restore single panels.
- **Uploading a playlist file** (Settings → TV service → Add a login → M3U URL → **Choose a file…**; admins only): for a provider that gives you an `.m3u`/`.m3u8` file instead of a link. The file (32 MB at most) is kept on the proxy in `data/playlists/`, sealed with the data key like the saved logins, and the login is always saved for every screen (it lists as **Uploaded playlist**). If the channel links in it carry a username and password (`…/live/<user>/<pass>/…` or `username=…&password=…`), browsers get stand-ins for them as for an Xtream login. Parental controls and the Plex tuner read the uploaded list too. It doesn't update itself: when the provider changes channels, press ✎ on the login and **Upload a newer file** (the old one is removed). Removing the login removes the file; a file no saved login points to is removed after an hour. The TV guide comes from the playlist's own guide link (`url-tvg`), if it has one. At most 20 uploaded files.
## Your screen

- **Reminders**: set one from the Guide, or with the bell next to "Next" under the player. A minute before the show starts, every open screen shows a pop-up with **Watch** and **Dismiss** (inside the player when it is fullscreen); if you're already on that channel it's just a short message. A screen opened later, while the show is still on, still shows it once. The account menu's **Reminders** lists them, with Cancel. Reminders are shared settings, and each one is dropped when its show ends.
- **Account menu** (your name, top right): your profile and **Switch profile** first; then **Your viewing** (Reminders, Recordings, Choose categories), **Display** (Text size, Simple view, Keyboard shortcuts), and last Streams, **Settings** and signing out. Signing out says what it does: with the house PIN it is **Lock this browser** (the PIN is asked again); behind a Google sign-in (`SIGNIN_HEADER`) it is **Sign out of this profile** (back to Who's watching, where a profile with a PIN asks for it; Google keeps you signed in); with no PIN it isn't shown.
- **Profile colours**: a new profile starts with a colour no other profile has (you can still pick any).
- **Text size**: the player scales with the screen, so on a big monitor or TV everything is larger and readable from a distance (a 2000-px-wide screen shows it about 40% bigger than a laptop; phones stay as they are). The account menu's **Text size** shows four A's, small to large (Smaller, Normal, Larger, Largest): click one. It's saved per screen.
- **Keyboard and motion**: Tab moves through every button, field and row, each showing a light blue ring when reached from the keyboard. If the computer is set to reduce motion (Windows: Settings → Accessibility → Visual effects → Animation effects off), the player's fades are switched off too.
- **Simple view** (account menu or Settings → This screen, per profile): for someone who wants plain TV. It's on for every profile added from now on (not the first, admin profile); each person can switch it on their own screen.
  - Fewer buttons: Pause, Stop, back and forward 10 s, Rec, channel up and down (marked CH), volume, the star and Fullscreen. **•••** (More) opens a small menu with words: Last channel, Two channels at once, Pop out into a small window, Change the layout.
  - Plainer list: your home city's channels are named without the state and city ("ABC WLS"), no provider channel numbers, no hide and list buttons, no Live now (sports events), no Category/All switch or sort buttons; the stream details (resolution, frame rate, buffer) are hidden.
  - Search shows **your channels** first (home city, favourites, recent and your lists), with "show them" for the rest; the guide's Find a show lists your channels' airings first.
  - The guide bar keeps Find a show, Earlier, Now, Later and Back to TV; **View options** holds which channels, hours shown, order, rows and With video.
  - Switching it on with no home city set asks for the city at once.
  - For a viewer who doesn’t manage the service, the account menu has the everyday things (profile, recordings, text size, Simple view, sign out), and **Settings** opens the rest. TV service and the Plex tuner are left out; Administration shows only when an admin PIN is set, to unlock it.
  - Settings leaves out the TV service login, Your channels, keyboard shortcuts and the recordings storage numbers for a viewer who doesn't manage the service; the info panel's "Streaming" light shows only when something is wrong; "Remind me" and "Record" are spelled out next to the next show; the rewind time reads "1:31 behind".
  - Text starts one size larger, the "Where do you live?" question comes back each visit until a city is set, and the menu leaves out its group headings, Keyboard shortcuts and Choose categories.
- **Reminder notifications**: the first time you set a reminder on a screen, the browser asks whether CRUMBELTON may show notifications. If you allow it, a reminder also comes as a system notification when the player is in a background tab, minimized or behind another window; clicking it brings the player forward, where the pop-up is waiting. While the player is in view you get only the pop-up. It needs the player open somewhere (it can't wake a closed browser), may come up to a minute late in a background tab (browsers slow those down), and on an iPhone works only from the Home Screen app. If you say no, nothing else changes. To change your answer later, use the site settings (the icon left of the address).
- **Buffer size**: how many seconds load before a channel starts. Bigger means fewer pauses but a slower start.
- **Phones and TVs**: on a narrow screen the video sits on top, categories become a swipe row and channels list below. Touch screens get bigger buttons. TV remotes work with the arrow keys and OK.
- The player reopens the last channel and category when you sign in, and remembers the channel list so sign-in is instant (it refreshes it in the background).
- If a stream drops or freezes it reconnects up to 3 times.
- **As an app**: use the browser's *Install* or *Add to Home Screen* to get a CRUMBELTON icon that opens the player full screen.

## Info panel (bottom)

- **Now**: the show on now in large type with its times, minutes left, progress bar and description (Xtream providers; hover for the whole text), what's next (with a bell and a record button), **Later today** (a list of the rest of today's shows on the channel, each with its own bell and record button; the same button sits next to the channel name over the top of the video, so it works with this panel hidden), and above it the channel with quality badges (4K / HD / 720p / SD, and 50FPS or 60FPS when the stream has it), category, stream status and favourite star.
- **Subtitles** (CC in the player bar, or C): shown only when the stream carries captions or subtitles, which some HLS channels do; the usual TS channels have none, so the button stays hidden. On or off is remembered per screen.
- **Stream**: a short summary (picture size, frame rate, codec, current bitrate, and whether it has stalled). **Details** opens the full list, and the page remembers the choice: video size and frame rate, codec and profile, audio format, bitrate (last few seconds and 2-minute average, with a 2-minute graph), frames shown and dropped, the size it's drawn at on screen, data received and time on air, time to first picture, stalls and reconnects, format and player library, and the provider server and stream id (never your login). The buffer meter and buffer size are at the bottom.
- **Playback statistics** (the bars button in the player controls, or D): a small panel over the picture with the resolution and frame rate, video and audio codecs, bitrate, seconds buffered, dropped frames, time to picture, reconnects and stalls, the kind of stream, which copy of the channel is playing, sound conversion and channel health. Each value says whether it was *measured* by this browser, *estimated* over time (bitrate) or is *n/a*. It shows no links or addresses, costs nothing while closed, and stays open on this screen until you close it.
