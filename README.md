# Crumbleton IPTV (v23)

A web-based IPTV player for the household: it plays your provider's live channels in the browser, with a TV guide,
recordings, rewind, a profile for each person and parental controls. A small Node.js proxy runs beside it, on your PC or
a home server, and keeps the provider login on the server; every browser in the house just opens a web page.
It is made for desktops, laptops and tablets.

![Watching a channel: categories, channels, the picture with its controls and the info panel](docs/screenshots/watching.png)

**Contents:** [Getting started](#getting-started) · [A quick tour](#a-quick-tour) · [Server settings](#server-settings) ·
[Using the player](#using-the-player) · [Recordings](#recordings) · [Security](#security) · [Troubleshooting](#troubleshooting) ·
[What's in the folder](#whats-in-the-folder)

## Getting started

### What you need

- **An IPTV subscription**: either an **Xtream Codes** login (server address, username and password, which also gives the TV
  guide), an **M3U playlist** link, or an **M3U playlist file** your provider gave you.
- **Node.js 22** or newer (to run it on a Windows PC), **or Docker** (to run it on a home server). Nothing else to install: the
  proxy uses no npm packages.
- A recent **Chrome, Edge, Firefox or Safari** on each screen.
- Optional: **ffmpeg** for channels with Dolby Digital sound (the Docker image includes it).

### Option A: try it on a Windows PC

1. Download the folder (or `git clone` it).
2. Double-click **START.bat**. It checks that Node.js is there and starts the proxy.
3. Open **http://localhost:3000/player**.

Only this PC can reach it: without a PIN the proxy listens on 127.0.0.1 and answers only to `localhost`. To use it from other
devices, run it on a server (Option B) or set a `PIN` (see [Server settings](#server-settings)).

### Option B: run it on a home server with Docker

1. Copy the folder to the server.
2. Copy `.env.example` to `.env` and set a **`PIN`**: at least 8 letters or digits. It's the house PIN every new browser asks for once.
   Optionally set an **`ADMIN_PIN`** too (unlocks the admin tools on a screen).
3. Start it:
   ```
   docker compose up -d --build
   ```
4. Open `http://<server>:3000/player` (change the port line in `docker-compose.yml` to `"3000:3000"` to reach it from the
   network), or put it behind your HTTPS reverse proxy (Caddy, Traefik, …) and set `TRUST_PROXY=1` and `TRUSTED_PROXIES`.

The container runs locked down: not as root, no extra Linux privileges, read-only except its data volumes, 512 MB memory cap.
Your settings live in the `crumbelton-data` volume, recordings in `crumbelton-recordings`, and the key that encrypts the
provider login on disk in `crumbelton-keys` (back that one up separately: without it the login has to be added again).

### Your first visit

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

![Settings → TV service with a saved login](docs/screenshots/settings-tv-service.png)

### Everyday basics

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

![Live TV with nothing playing: your channels on now, favourites and reminders](docs/screenshots/live-tv-idle.png)
![The channel menu: watch, second channel, favourites, lists, record, schedule, hide](docs/screenshots/channel-menu.png)

**Home** (O): what's on now on your channels, favourites, recently and most watched, tonight, recordings and reminders.
Customize hides and orders the sections, and you can choose to start on Home.

![Home](docs/screenshots/home.png)

**TV guide** (G): 26 hours across, for any category, with favourites, quality badges and New / Live tags. Point at a show
for its details; click it to watch, record, record every episode or set a reminder.

![The TV guide grid](docs/screenshots/guide.png)

**Guide with video:** keeps the channel playing above the guide while you browse, with the picked show's details and buttons.

![The guide with video](docs/screenshots/guide-with-video.png)

**Simple view:** fewer buttons and bigger text, for anyone who just wants to watch.

![Simple view](docs/screenshots/simple-view.png)

**The account menu** (top right): reminders, recordings, text size, Simple view, keyboard shortcuts, streams in use,
Settings and Lock this browser.

![The account menu](docs/screenshots/account-menu.png)

## Server settings

Set these in `docker-compose.yml` (the PINs in `.env`), or as environment variables before `node server.js`.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Port inside the container |
| `HOST` | 0.0.0.0 in Docker, 127.0.0.1 otherwise | Which network it listens on |
| `ALLOW_PRIVATE` | 0 | 1 lets it fetch addresses on your own network (only if your provider is local) |
| `PIN` | (none) | **Required on a server**: at least 8 characters, letters and/or digits. The proxy won't start on a network address without one, or with `change-me`. Each browser asks for it once and gets its own sign-in, remembered 90 days. "Lock this browser" in the account menu (top right) ends that browser's sign-in for good. Changing the PIN signs everyone out. 5 wrong tries locks that address out for 10 minutes; 50 wrong tries from anywhere pause new sign-ins for a few minutes (screens already signed in keep working). |
| `TRUST_PROXY` | 0 | 1 when Caddy or a Cloudflare Tunnel is in front. Lockouts then count each visitor's own address (not the tunnel's), and the sign-in cookie is marked HTTPS-only. |
| `TRUSTED_PROXIES` | (none) | Required with `TRUST_PROXY=1` (on the network the proxy won't start without it): the reverse proxy's address or container name (e.g. `traefik`, looked up every minute), comma-separated. Only it may say who the visitor is, so another container can't fake an address to dodge the wrong-PIN lockout. |
| `SIGNIN_HEADER` | (none) | When a sign-in sits in front of the proxy (e.g. Google through oauth2-proxy with Traefik forwardAuth): the header it fills with the signed-in account, e.g. `X-Auth-Request-Email`. A new device that arrives with it from a `TRUSTED_PROXIES` address skips the house PIN and goes straight to **Who's watching?**. Needs `TRUST_PROXY=1`, `TRUSTED_PROXIES` and a PIN (the PIN page stays as the fallback). **Every** route to the proxy must pass that sign-in, which replaces any copy of the header the visitor sent; a route without it would let anyone send the header. |
| `PROVIDER_HOSTS` | `auto` on a server, `*` with `HOST=127.0.0.1` | Where the proxy may fetch from. **`auto`**: the saved logins' hosts, plus the hosts those providers point to (redirects, links in their channel lists and HLS playlists, guide links), each only on the port it was seen with; learned hosts are kept in `data/provider-hosts.json`. Admins can still try a new provider while adding a login, and channel logos may come from any public host on ports 80/443 (images only). **A list** (`provider.example,cdn.example`; a name covers its subdomains): only those. **`*`**: any public address. Private addresses stay blocked in every mode (`ALLOW_PRIVATE`). |
| `ALLOWED_HOSTS` | (none) | Without a PIN the proxy only answers to `localhost` and `127.0.0.1`. List other names for this PC here, comma separated. |
| `ADMIN_PIN` | (none) | Optional second PIN (at least 8 characters, different from `PIN`). A signed-in browser enters it under **Settings → Admin** to become an admin and see **Who's watching**. The browser stays an admin (across restarts) until it chooses Leave admin or `ADMIN_PIN` changes. Wrong admin PINs count toward the same lockout as wrong sign-in PINs. Without a `PIN` (this PC only) every browser is the admin. |
| `ADMIN_MINUTES` | 60 | How long admin rights last after a PIN proves them. Then the screen stays signed in (and on its profile) but asks for a PIN again to manage anything. |
| `MAX_STREAMS` | 0 (no limit) | Default streams per provider account. Each saved profile's own "Streams allowed" wins over this. |
| `RECORD_DIR` | `data/recordings` (Docker: `/app/recordings`, its own `crumbelton-recordings` volume) | Where recordings are saved. Kept apart from `data/` so backups of the settings stay small. |
| `RECORD_MIN_FREE_GB` | 2 | A recording won't start with less free space than this, and stops if the disk gets close to full. |
| `KEY_FILE` | `data/.data.key` (Docker: `/app/keys/data.key`, its own volume) | The key that seals the provider login in the data files (AES-256-GCM). Made on first start. Keep it apart from the data: a copy of the data alone doesn't open the login. Lost: the proxy keeps the sealed file aside (`settings.json.locked-…`) and starts without saved logins; add the login again. |
| `DATA_KEY` | (none) | Instead of a key file: the key itself, 64 hex characters (`openssl rand -hex 32`). |
| `SOUND_FIX` | `off` | `auto`: channels with Dolby Digital sound (most NBC locals) get their sound converted to stereo AAC with ffmpeg, so Chrome and Edge play it. Only the sound is converted (the picture is copied), only for those channels, and only for browsers that can't play Dolby Digital themselves (Safari keeps it). Needs `ffmpeg` (the Docker image has it); without it those channels play as with `off`. Each converted stream uses about 2 % of one core and 55 MB, and the channel takes about 0.2 s longer to start. Settings → Admin says whether it is working. |
| `SHARE_STREAMS` | `on` | Screens and recordings on the same channel (MPEG-TS) read one connection to the provider, counted as one stream. `off`: each opens its own, as before. |

Without a PIN the proxy only works on this PC (`HOST=127.0.0.1`, the default for START.bat).
In Docker it listens on the network, so it needs a PIN, and `docker-compose.yml` only opens the
port to the server itself. Put HTTPS in front (Caddy or a Cloudflare Tunnel) and set `TRUST_PROXY=1`,
since the PIN travels in plain HTTP otherwise.

Favourites, home city, hidden categories, recent channels and category order are shared through
the proxy (see *Shared settings* below). Saved profiles and the cached channel list are kept in each
browser; saved profiles are shared too, but only when a `PIN` is set.

## Starting up and Settings

- **A new device** (signed out) asks for the **house PIN** once (it's remembered for 90 days), then shows **Who's watching?**. Nobody gets in by picking a profile without a PIN.
  With `SIGNIN_HEADER` set (a Google sign-in in front, as on the server) there is no house PIN page: signing in with an allowed Google account goes straight to **Who's watching?**.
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
- **Streams allowed**: set per saved profile (✎ on the login in Settings → TV service). Counted across every screen using this proxy; when all are in use, a new channel says so instead of stalling. A channel asked for just as another screen stops waits up to 3 seconds for the freed stream, first come first served: a screen that started waiting earlier gets it first. Set 0 for no limit.
- **Sharing a channel**: when two screens, or a screen and a recording, are on the same channel, the proxy opens it once and both read it, so it counts as one stream and a second screen on that channel gets in even when every stream is in use. A screen that joins starts at the newest keyframe, so it shows a picture at once. Rewind and Stop stay per screen. Who's watching marks such screens "shares a stream with N more". The second picture of Two channels, and channels the provider sends as HLS, are not shared. `SHARE_STREAMS=off` turns it off.
- **TV guide** (G): channels down the side (with logos), 26 hours across, for any category. Its category list is laid out like the sidebar: yours first, then pinned categories, All Channels and the named groups in your own order. The show on now is filled up to the current time and says how long is left; past shows are faded; the time is marked at the top. Titles stay readable at the left edge when you scroll (a long title of a show that began earlier wraps rather than losing its start). Each row has a star to add or remove the channel from favourites, a crossed-out eye (on hover) to hide it, and quality badges (4K, FHD, HD, SD, 50FPS, HEVC) taken from the provider's tags in the channel name (the tags are then left out of the name; hover for the full one). Names like "CO | Denver | ABC KMGH" show as "ABC KMGH" (here and in the info panel). The guide opens at the start of the current half hour. **Show** picks how many hours fit across the screen (2, 3, 4 or 6), and **Rows** how tall the rows are: *Roomy*, *Compact* (more channels on the screen) or *Compact, names only* (no logos); both are saved per screen. Shows your provider marks as new get a **New** pill, live ones a **Live** pill (it marks them with small raised letters in the title, such as ᴺᵉʷ; the provider gives no original air dates). The time is shown in the top bar (and over the video in full screen, where the top bar is out of sight); the guide's now marker shows it too. **Order** sorts the rows like the ⇅ button over the channel list (see below). Click a channel name to watch it at once. Click any show to open its card with the description: a show **on now** offers **Watch** (Enter plays it), **Record from now** and **Every episode**; a show **still to come** offers **Record**, **Every episode** and **Remind me** (a bell marks a reminder); a show that has **ended** shows its details only (the provider keeps no catch-up). **With video** (in the guide's bar; on unless you turn it off, saved per screen, wide windows only) keeps the channel playing while you browse: categories down the left, the show's details and the video across the top, the timeline below. Clicking a channel name plays it up there without closing the guide (clicking the playing one again, the corner button on the video, G or Esc closes the guide); clicking a show puts its details and buttons in the top left instead of a pop-up, and a show on now also starts its channel. Flipping through channels quickly uses a provider connection each time, so with your stream limit nearly used you may briefly see "all streams in use". The proxy downloads the provider's full guide, keeps the next day, and refreshes it every 2 hours. It keeps each show's description too and sends a channel's descriptions only when one is needed (a show you open, the Now panel, Later today). The page keeps them per guide for half an hour and forgets them on **Disconnect**, so another login's guide never shows them.
  - **View options** in the guide bar holds Hours shown, Channel order, Rows and With video (Esc or a click elsewhere closes it). **Back to TV** closes the guide (G or Esc too).
  - The red now-line is thin and drawn under the show titles, so it never covers a name.
  - **Details strip**: point at a show (or Tab to a channel) and the strip under the grid shows its title, times, minutes left or when it starts, the channel and the start of its description. It only reads the guide: nothing plays and no stream is opened.
  - Show cards say **Record** (a show on now records from now to its end; the tooltip says so) and **Record series**; the guide with video also shows how far through the show is and what's next.
- **Who's watching** (admins only; listed in **Settings → Admin**, and in a window from its button): every stream playing through the proxy right now, with the channel, the device ("Chrome on Android phone", "Samsung Internet on TV"), its home network address and how long it has been playing; your own screen is marked. It refreshes every 5 seconds. **Stop** (click twice: Stop, then Sure?) ends a stream and frees its slot at once; that screen shows "Stopped by an admin" and doesn't reconnect until someone picks a channel again. No links or logins are shown. To become an admin, open **Settings → Admin** and enter `ADMIN_PIN`; **Leave admin** is at the bottom of the list.
- **Reminders**: set one from the Guide, or with the bell next to "Next" under the player. A minute before the show starts, every open screen shows a pop-up with **Watch** and **Dismiss** (inside the player when it is fullscreen); if you're already on that channel it's just a short message. A screen opened later, while the show is still on, still shows it once. The account menu's **Reminders** lists them, with Cancel. Reminders are shared settings, and each one is dropped when its show ends.
- **Account menu** (your name, top right): your profile and **Switch profile** first; then **Your viewing** (Reminders, Recordings, Choose categories), **Display** (Text size, Simple view, Keyboard shortcuts), and last Streams, **Settings** and signing out. Signing out says what it does: with the house PIN it is **Lock this browser** (the PIN is asked again); behind Google sign-in (tv.example.com) it is **Sign out of this profile** (back to Who's watching, where a profile with a PIN asks for it; Google keeps you signed in); with no PIN it isn't shown.
- **Profile colours**: a new profile starts with a colour no other profile has (you can still pick any).
- **Text size**: the player scales with the screen, so on a big monitor or TV everything is larger and readable from a distance (a 2000-px-wide screen shows it about 40% bigger than a laptop; phones stay as they are). The account menu's **Text size** shows four A's, small to large (Smaller, Normal, Larger, Largest): click one. It's saved per screen.
- **Keyboard and motion**: Tab moves through every button, field and row, each showing a light blue ring when reached from the keyboard. If the computer is set to reduce motion (Windows: Settings → Accessibility → Visual effects → Animation effects off), the player's fades are switched off too.
- **Simple view** (account menu or Settings → This screen, per profile): for someone who wants plain TV. It's on for every profile added from now on (not the first, admin profile); each person can switch it on their own screen.
  - Fewer buttons: Pause, Stop, back and forward 10 s, Rec, channel up and down (marked CH), volume, the star and Fullscreen. **•••** (More) opens a small menu with words: Last channel, Two channels at once, Pop out into a small window, Change the layout.
  - Plainer list: your home city's channels are named without the state and city ("ABC WLS"), no provider channel numbers, no hide and list buttons, no Live now (sports events), no Category/All switch or sort buttons; the stream details (resolution, frame rate, buffer) are hidden.
  - Search shows **your channels** first (home city, favourites, recent and your lists), with "show them" for the rest; the guide's Find a show lists your channels' airings first.
  - The guide bar keeps Find a show, Earlier, Now, Later and Back to TV; **View options** holds which channels, hours shown, order, rows and With video.
  - Switching it on with no home city set asks for the city at once.
  - For a viewer who doesn't manage the service, the account menu is the whole of Settings (profile, recordings, text size, Simple view, sign out): the Settings item and page are left out.
  - Settings leaves out the TV service login, Your channels, keyboard shortcuts and the recordings storage numbers for a viewer who doesn't manage the service; the info panel's "Streaming" light shows only when something is wrong; "Remind me" and "Record" are spelled out next to the next show; the rewind time reads "1:31 behind".
  - Text starts one size larger, the "Where do you live?" question comes back each visit until a city is set, and the menu leaves out its group headings, Keyboard shortcuts and Choose categories.
- **Reminder notifications**: the first time you set a reminder on a screen, the browser asks whether CRUMBELTON may show notifications. If you allow it, a reminder also comes as a system notification when the player is in a background tab, minimized or behind another window; clicking it brings the player forward, where the pop-up is waiting. While the player is in view you get only the pop-up. It needs the player open somewhere (it can't wake a closed browser), may come up to a minute late in a background tab (browsers slow those down), and on an iPhone works only from the Home Screen app. If you say no, nothing else changes. To change your answer later, use the site settings (the icon left of the address).
- **Category order** (⇅ over the categories; Smart is the default): *Smart* puts pinned categories first (hover a category and click the pin; click again to unpin), then the ones you watch most (a play counts after 2 minutes; older plays count for less, halving every 30 days), then the rest under region headings taken from the names ("US | News" goes under US), your home city's region first, then the regions you watch most, each in the provider's order. Click a heading, or press Enter on it, to fold that region away. Pins and plays are shared between screens; folded regions are per screen. A region with only one category, and categories with no region, go under Other. If the names carry no regions, Smart is simply pinned, watched most, then the provider's order. The menu also has Most / Least channels, A → Z, Z → A and Playlist order.
- **Heading rows** in the provider's list ("▼•●• Kids Channels •●• ▼", "##### USA #####") are left out: they aren't channels.
- **Search** finds channel names, and with 3+ letters also shows in the guide: on now, next, or later (shown in yellow with the day and time). Each word you type must start a word ("ncis" finds NCIS, not San Francisco). Typing searches every category; the **Category** button narrows it to the one open. The × clears it; picking a category ends a search of every category, while a search narrowed to a category carries over. Searching every category lists favourites first, then your home city, then recent channels, and channel names before shows that only match by title.
- **Find a show** (in the TV guide bar): type 3+ letters to list every show on any channel that matches, soonest first, as far ahead as the guide goes (about a day). The same show at the same time on many channels (NCIS on every CBS station) is one row, on your favourite or home channel. Click one (or ↓ then Enter) for its card: Watch, Record, Remind me. Esc closes the list. Event slots with no guide, whose time is only in the channel name ("BYU at UCF (12.19 7:00 PM ET)"), are listed too. With nothing playing, the guide opens full size (the video on top comes in once a channel plays).
- **Sound a browser can't play**: some channels send Dolby Digital (AC-3) sound, which Chrome and Edge can't play in a web page (most NBC locals, such as KNBC). With `SOUND_FIX=auto` (see the settings above) the proxy converts that sound, so these channels play with sound everywhere: live, the second picture, rewind and recordings (Plex gets the original, which it plays itself). Without it, the picture still plays, and a notice says there is no sound; it goes away when you change channel. That browser then marks the channel **no sound** in the channel list. (Chicago's WMAQ sends an older kind of AAC, which plays normally.)
- **Event channels** (ESPN+, NCAA, DAZN…): the time in the name is read and shown as LIVE, "in 2h" or Ended, in your time zone. Live events sort to the top (latest start first; an event counts as live for 3 hours from its start); empty "no event" slots go to the bottom. Categories show how many are live.
- **Offline channels**: a channel that fails to play is greyed out for an hour and skipped by ▲▼.
- **Home stations**: "🏠 Set home city…" at the top of the categories (a profile without one is asked once, on its first visit). Your city's locals get their own group and come first when you search. Part of a name that fits only one city ("San Ant") is saved as that city ("CO | Denver").
- **Favourites**: in ⭐ Favourites, drag to reorder; the first nine play with Alt+1…9. While you watch a favourite, the strip under the video shows your next favourites.
- **Last channel**: "⇄ Last" or Backspace flips between the two most recent channels you stayed on; channels flicked past while surfing (under 5 seconds) don't count.
- **Your own lists**: hover a channel (in the list or the guide) and click the list button next to its star: tick the lists it belongs to, or type a name to make a new one (Sports, News, Kids…). Each list shows under Favourites and in the guide's picker, in the order you drag channels into. Lists are kept per profile and the same on every screen. **Settings → Your channels** renames and deletes them (deleting a list leaves its channels alone).
- **Hide a channel**: hover it (in the channel list or the guide) and click the crossed-out eye. It leaves every list and the guide, on every screen of your profile; a search still finds it, marked *hidden*, with an eye to show it again. **Settings → Your channels** lists the hidden ones with **Show again**.
- **Channel order**: the ⇅ button over the channel list (or **Order** in the guide) sorts channels by **Provider order** (the default), **Most watched** (channels you watched for 2 minutes or more, recent viewing counting most, the same on every screen of your profile) or **A → Z**. The choice is kept per screen and applies to categories, Home, All and searches. Favourites keep the order you drag them into, Recent stays newest first, and event categories stay live → upcoming → ended.
- **Categories**: your own groups sit on top: home city, Live now, Favourites, your lists, Recent, Recordings and any category you pinned. **More categories** folds away All Channels and every category from the provider; click it to open or close (it stays open while you're in one of them). The channel list starts on your home city (else Favourites, else Recent), never on All Channels unless you have nothing of your own yet.
  - Inside More categories the provider's categories are grouped by the word before "|" in their names, shown in full (United States, United Kingdom, Ireland, Caribbean, Australia…); categories without one are under **Everything else**. Click a group to fold or open it.
  - **Find a category** (the box over the list) also knows the full names, so "ireland" finds the IE categories; the × clears it.
  - **Your own order**: point at a group and use its ↑ ↓ arrows, or drag the group's name. The order is kept for your profile on every screen.
- **TV Guide**: the blue button next to the CRUMBELTON logo.
- **Hide a category**: hover it and click ⊘. Hidden categories also drop out of All Channels and search. "Show them" under the list lists every hidden one (opening More categories and any folded group) so you can bring it back with ↺.
- **Sections**: the category list reads **Personal** (home city, Live now, Favourites, Recent, Recordings), **My lists** and **Browse** (pinned categories, More categories). Places read the friendly way: "CO | Denver" shows as **Denver, CO** (a state code that is also a region, like CA for Canada, is left alone in category names).
- **Manage categories** at the bottom of the category list opens Choose categories; when categories are hidden it also shows how many, with **Show them**.
- **Column widths**: drag the right edge of the category list or the channel list to make it wider or narrower (180–420 and 260–640 px). With the edge focused (Tab), the arrow keys change it (Shift for bigger steps); double-click it, or press Home on it, to reset. Kept on this computer.
- **Channel rows** show the name (without its place, which shows when you point at the row, while it plays and in search results), what's on with a progress bar and the minutes left, and a small blue mark on the one playing. **Provider channel numbers** show when you point at a row; **Show channel numbers** in the channel list's ⇅ menu shows them always (this computer). Typing a number jumps either way.
- **Channel menu**: right-click a channel (or press the Menu key or Shift+F10 on it) for Watch, Watch as second channel, Add to or remove from favourites, Add to a list, Record what's on, View schedule, Channel information (name, place, category, number, quality, on now and next, copies, your lists; never the stream link) and Hide channel. Everything in it is also on the row's buttons, the guide or the info panel. Simple view leaves out the second channel, lists and hiding; a kid's profile has no Record.
- **Buffer size**: how many seconds load before a channel starts. Bigger means fewer pauses but a slower start.
- **Phones and TVs**: on a narrow screen the video sits on top, categories become a swipe row and channels list below. Touch screens get bigger buttons. TV remotes work with the arrow keys and OK.
- The player reopens the last channel and category when you sign in, and remembers the channel list so sign-in is instant (it refreshes it in the background).
- If a stream drops or freezes it reconnects up to 3 times.
- **As an app**: use the browser's *Install* or *Add to Home Screen* to get a CRUMBELTON icon that opens the player full screen.

### Recordings

Recordings are made by the proxy itself, so the screen that set one up can be closed or turned off.

- **Record what's on**: **● Rec** in the player bar (or R). It records until the show ends, plus 2 minutes (an hour if the guide doesn't say), and the button becomes a red **Recording** pill with a pulsing dot. Pressing it again asks before stopping; what was recorded is kept.
- **Record a show still to come**: in the Guide, click the show and choose **Record** (or **Remind me**). It starts a minute early and stops 2 minutes late. The dot next to "Next" under the player does the same for the next show. Shows that will be recorded have a red dot in the Guide.
- **Record series**: in the Guide, click a show and choose **Record series**, or press **Every episode** on a recording in the list. The proxy reads that channel's guide itself every 30 minutes and schedules each airing of that title on that channel (titles match loosely: "NEW: Title" and "Title (New)" count). **Keep** the newest 3, 5 (the default), 10 or all; older ones are deleted when a new one finishes. **Skip repeats** (on by default) leaves out an episode already recorded, when the guide gives a description (Xtream's guide does; an M3U playlist's XMLTV guide here has titles only). The series shows at the top of Recordings with **Settings** and **Stop series** (scheduled episodes are cancelled; recorded ones stay). Its recordings are tagged *Series*.
- **Extra time** (for a show that runs late, like a game): keep recording 5, 15, 30, 60 or 90 minutes past the normal end, or any number of minutes up to 240. Choose it on the show card before pressing **Record** (the box says **Ends on time** until you change it), for every episode in the series settings, or later with **Extra time** on a recording that is coming up or running (in the Recordings list, on the show card, or in the **Stop recording?** dialog). The new end shows at once. If the extra time would overlap other recordings on other channels and need more streams than the account has, it says which ones (another profile's recording only by its time) and you choose: without extra time, or go ahead anyway (then whichever recording is due when no stream is free is skipped). A recording of the same channel straight after starts when the extended one ends instead, since one stream records both. Someone else who records the same show can make it longer but not shorter (an admin can).
- **Clashing recordings**: when a recording you schedule would overlap others so that more streams are needed than the account has (counting the minute early, the 2 minutes late, extra time, series recordings and other profiles' recordings; recordings of the same channel count once), it asks first and says what's in the way (another profile's recording only by its time). You choose: a shorter time that fits (start once the other recording is over, or stop before it starts, with how many minutes that misses), a later airing of the same show from the guide, cancelling one of your recordings that's in the way, **Record anyway**, or **Record anyway, high priority**. In Recordings, a clash still standing shows in orange under both recordings, and changes as soon as recordings or Streams allowed change.
- **Priority**: **Priority** on a recording coming up (or **High priority** for a series) marks it high priority. When streams run short, a normal recording that would leave a high-priority one without a stream doesn't start (it shows as skipped, with the reason), and when several are due at once the high-priority ones start first. Nothing that's running, recording or watching, is ever stopped for it.
- **People watching**: if one of your recordings is due within 30 minutes and the streams people are watching would leave it none, Recordings says so under it and a notice appears once. Nobody watching is cut off; the recording is skipped unless a stream is free when it's due.
- **Storage limit** (admins): the top of Recordings shows how much they use. An admin can set a limit in GB (**Storage limit**; the form says what a new limit would delete right away). When recordings go over it, the oldest finished ones are deleted to make room, and screens say so once. **Keep** on a recording means it is never deleted to make room. If everything left is marked Keep, new recordings are skipped with a notice.
- Two shows back to back on one channel don't overlap: the second recording starts where the first one's extra 2 minutes end, so they never need two streams.
- **Recordings** (under Recent in the categories, once there is one, and in the account menu) lists what's recording now, coming up, recorded, and missed or failed: **Play** (or **Watch from the start** while it's still recording), **Download** (an MPEG-TS video file VLC and most players open), **Stop**, **Cancel**, **Delete** (asks once more on the same button).
- **Folders, order and search in Recordings**: finished recordings of the same show sit in one folder (a series' recordings together, others by title; the files themselves don't move), showing how many there are, the space they use and the newest. Click a folder to open or close it. Order by **Newest first**, **Title A–Z** or **Largest first**; **Folders** or **List** (every recording on its own); the search box finds recordings by title, channel or description and opens the folders that match. Recording now and Coming up stay at the top. Your choice of view, order and open folders is kept with your profile.
- **Delete several at once**: **Select** in Recordings, tick recordings (or a show's box for all its episodes), then **Delete…** and confirm. Ones marked **Keep** can't be ticked and stay; one you share with someone else only leaves your list; recordings still to come or running aren't in the selection.
- **Playing a recording** shows a seek bar; pause, back / forward 10 s, Space, J and L work as usual. It uses none of your provider streams. Changing channel or Stop leaves it.
- **A recording uses one of your streams** while it runs, and shows in Who's watching (an admin can stop it there). If a scheduled recording is due while every stream is in use, it is **skipped** rather than cutting off someone watching, and open screens show a notice (and a notification, if allowed). If the provider drops the connection, or sends no new video for a minute, it reconnects and carries on; a gap is marked in the recording, and the finished recording says a short part is missing. For a channel the provider sends as HLS (.m3u8), each piece is downloaded once (told apart by its number in the playlist, so a login token that changes in the links doesn't matter); a piece that fails is tried once more, then skipped, and the finished recording says about how much is missing. If the server restarts during a recording, it carries on afterwards with one connection; if the recording's end passed while the server was off, what was saved is kept and plays, marked **Cut short: the server restarted**. If the list of recordings (`recordings.json`) can't be read at startup, it is kept as `recordings.json.bad-<time>` for recovery and the list starts empty.
- About 2–4 GB per hour in HD. The list shows how much space is free.

### Plex tuner (watch and record in Plex)

CRUMBELTON can show up in Plex's **Live TV & DVR** as a network tuner (it answers like an HDHomeRun), so your channels play and record in Plex apps too: Plex's own guide, DVR and players on TVs and phones. It's off until an admin turns it on.

- **What Plex gets**: Settings → **Plex tuner** (admins). Pick whose **favourites** Plex gets, and tick whole **categories** to add (for example *US Locals*). The section says how many channels Plex gets and what was left out: channels that only come as HLS (Plex wants MPEG-TS), channels a kid's profile isn't allowed, and anything over 500 (favourites go in first; it's category channels that are left out). Event slots (NBA 05 and the like) change what they show and are usually off, so they're better left out of Plex. If you pick a kid's profile, Plex gets only that profile's allowed channels, checked again every time Plex plays one.
- **Channel logos** in Plex's guide are the provider's own logo pictures, which Plex Media Server downloads itself. A logo whose link holds your provider username or password, or points at a private address, is left out, so Plex never gets the login. After a change, Plex shows new logos at its next guide refresh.
- **Channel numbers** come from the provider when it has them, otherwise they're given out from 10000 up, and a channel **keeps its number** in Plex even when the provider reorders its list.
- **Set it up in Plex** (once): Settings → Live TV & DVR → Set up Plex DVR. If Plex doesn't find CRUMBELTON, enter the address the Settings section shows (`127.0.0.1:5004`). For the guide, choose *Have an XMLTV guide on your server?* and enter `http://127.0.0.1:5004/guide.xml`. Plex then matches the channels by number.
- **Streams**: each channel Plex plays (or records) uses one of your provider streams, like any screen, and shows in **Who's watching** as *Plex* (an admin can stop it there). With both streams in use, Plex is told *all tuners in use*. Turning the tuner off ends what Plex is playing.
- **Only Plex on the same server** can reach the tuner: its port (`TUNER_PORT`, 5004) is published on the server's own address only, it refuses requests from web pages, and it never hands Plex the provider login (Plex gets channel numbers, not stream links). It's off on a proxy without `TUNER_PORT`.

### One row per channel

Some providers list a channel several times ("Sky One UHD", "Sky One HD", "Sky One", "Sky One SD"). In one category, channels whose names are the same apart from the quality tags (4K/UHD, FHD, HD, SD, HEVC, 50FPS, RAW, Backup, and the small-capital ᴴᴰ style) become one row marked **N copies**. It plays the best copy: 4K, then FHD, HD, untagged, SD; HEVC and backup copies come lower because not every browser plays H.265. While it plays, the **4K · 4 copies** button over the video lists the copies; pick one to play it instead. The choice is remembered on that screen only, so the TV can keep 4K and a phone SD. Picking the first copy again forgets the choice.

When a copy fails, the player moves on to the next one by itself and says so ("Sky One HD: Provider returned HTTP 404. Switched to Sky One."). It switches when a copy won't start (after one retry), when it still fails after three reconnects, or when it freezes three times within 5 minutes. Each copy is tried once; if all of them fail, you get the usual error. The stream limit never causes a switch, because every copy uses the same account. An automatic switch lasts only until you pick a channel again; the copy you chose yourself stays as it was. Favourites, recent channels and channel numbers of any copy lead to the merged row. Event categories (ESPN+ 01, 02…) are never merged.

### Home

**Home** (the button by the logo, or O) is an overview in the main area: what's on now on your channels (favourites,
home city, recent and your own lists), favourites, recently watched, watched most, tonight on your channels,
recordings coming up or running, recently recorded, and reminders. It uses only what the player already has (the
channel list, the guide already loaded, the recordings list, your reminders): no extra requests to the provider, no
previews, and nothing plays until you pick something. A kid's profile sees only its allowed channels.

- Click a channel and it plays small at the top right while Home stays open; the playing one again, **Watch big**,
  **Back to TV**, Esc or O goes back to the TV. A show opens its card (Record, Remind me, Watch); a recording plays.
- Arrow keys move between cards (left and right) and sections (up and down).
- **Customize** hides or reorders sections and sets what opens when CRUMBELTON starts: the TV (as before, the
  default) or Home. It goes with your profile on every screen.
- Sections with nothing in them are left out. Channel cards show what's on, how far along it is and the minutes left.
- **While nothing plays**, the player area shows a short Home instead of a black screen: a greeting, the date, and the
  same sections (your order, at most six cards each). Click a channel there and it plays in its place. The controls and
  the info panel appear once something plays (so the buffer size, the info panel's tools and the layout menu are there
  only while watching).

### Channel health

After you watch a channel, the player tells the proxy how it went: how long the picture took, stalls, reconnects,
whether it failed, the picture size and bitrate, and how long it played. Only the channel's id goes with it (the
provider's host and stream number, or a scrambled form of any other link), never a link or a login. Nothing is
tested in the background: only what people actually watch counts. A full stream limit, a screen waiting for a free
stream, an admin Stop or a kid profile's refusal don't count against a channel.

- **Settings → Channel health** lists the channels that have been watched, worst first: *Good*, *Some trouble* or
  *Unreliable* with a score out of 100, how many times it was watched and failed, and the usual time to picture.
  When trouble was seen on several screens it says it's likely the provider; on one screen only, maybe that screen
  or its network. **Reset** forgets one channel; an admin can reset every channel.
- **Pick copies by** (same place, for this screen): *Best picture* (as before), *Most reliable* (the copy that has
  played best here first) or *Balanced* (best picture, unless that copy keeps failing). A copy you picked yourself
  still wins. A copy that failed gets tried again as time passes, because older sittings count for less.
- The copies dialog marks each copy Good, Some trouble or Unreliable, and the statistics overlay (D) shows the
  playing copy's health.
- Shared by everyone in the household and kept on the server (`channel-health.json` in the data folder), at most
  2,000 channels × 20 sittings, each forgotten after 30 days.

### Live now, clean-up and shared settings

- **🔴 Live now** (top of the categories) lists every live event from all sports categories, newest start first. Counts refresh every minute.
- **Choose categories** (the last item in the ⇅ menu at the top of the categories, or the account menu; full view) hides whole groups at once, such as everything UK or OnePlay. ▸ opens a group to pick single categories. "US focus" suggests hiding other countries and foreign sports services; nothing changes until you Save.
- **Shared settings**: favourites, your lists, home city, hidden categories and channels, recent channels, category order, what you watch most, and reminders are saved on the proxy (`data/settings.json`, or the `crumbelton-data` volume in Docker), so every screen matches. Changes show up on other screens within a minute. Saved logins sync only when a `PIN` is set, so provider passwords are never handed out by an open proxy.

### Info panel (bottom)

- **Now**: the show on now in large type with its times, minutes left, progress bar and description (Xtream providers; hover for the whole text), what's next (with a bell and a record button), **Later today** (a list of the rest of today's shows on the channel, each with its own bell and record button; the same button sits next to the channel name over the top of the video, so it works with this panel hidden), and above it the channel with quality badges (4K / HD / 720p / SD, and 50FPS or 60FPS when the stream has it), category, stream status and favourite star.
- **Subtitles** (CC in the player bar, or C): shown only when the stream carries captions or subtitles, which some HLS channels do; the usual TS channels have none, so the button stays hidden. On or off is remembered per screen.
- **Stream**: a short summary (picture size, frame rate, codec, current bitrate, and whether it has stalled). **Details** opens the full list, and the page remembers the choice: video size and frame rate, codec and profile, audio format, bitrate (last few seconds and 2-minute average, with a 2-minute graph), frames shown and dropped, the size it's drawn at on screen, data received and time on air, time to first picture, stalls and reconnects, format and player library, and the provider server and stream id (never your login). The buffer meter and buffer size are at the bottom.
- **Playback statistics** (the bars button in the player controls, or D): a small panel over the picture with the resolution and frame rate, video and audio codecs, bitrate, seconds buffered, dropped frames, time to picture, reconnects and stalls, the kind of stream, which copy of the channel is playing, sound conversion and channel health. Each value says whether it was *measured* by this browser, *estimated* over time (bitrate) or is *n/a*. It shows no links or addresses, costs nothing while closed, and stays open on this screen until you close it.

## Security
- Only the player page served by the proxy can use it; other websites are refused.
- It won't fetch private / local network addresses unless `ALLOW_PRIVATE=1`.
- Usernames, passwords and CDN tokens are masked in the log and the crash log.
- No Referer is sent, and other sites can't frame the player.
- Channel logos come through the proxy (`/logo`), so screens never contact the logo hosts, and `http://` logos also work on the HTTPS address (browsers block plain-http images on secure pages). Each browser keeps a logo for a day. It passes on images only (PNG, JPEG, GIF, WebP, AVIF, ICO, BMP, SVG up to 1 MB), only to signed-in browsers, and SVG logos can't run script.
- The player page has a content security policy: its code and libraries come only from the proxy (nothing from a CDN), and it may only talk to the proxy. Its fonts come from the proxy too (`vendor/fonts/`), and so do logos, so opening the player contacts nobody but the proxy. The policy names no outside host at all. Only the page's own script may run (the proxy allows it by its SHA-256 fingerprint); any other inline script or `onclick=` handler is blocked, so a stray piece of HTML can't run code. Buttons use `data-click="…"` actions instead.
- Without a PIN it only answers to `localhost` / `127.0.0.1`, so a website can't reach it by pointing its own name at your PC ("DNS rebinding").
- PIN (`PIN=...`): each browser gets its own random sign-in (cookie HttpOnly, SameSite=Strict, and behind HTTPS Secure with a `__Host-` name, so no other `*.example.com` site can set it). It gets a new one when it picks a profile, unlocks admin or opens a kid's screen. Only hashes are kept, in `data/sessions.json`. Wrong PINs: 5 from one address → a 10-minute wait, 30 the next time that day, then 90… (up to a day); profile PINs the same per profile (from 5 minutes). A browser stays signed in for 90 days, but **admin rights last an hour** after a PIN (the admin PIN, or an admin profile's own PIN when it's picked): then **Settings → Unlock admin settings** asks for that PIN again. Admin rights (`ADMIN_PIN`) are a flag on that browser's sign-in; only admins can open Who's watching. Requests from other sites, including other `*.example.com` apps, are refused.
- **The provider login is sealed on disk**: in `settings.json` (and its backup) and in `recordings.json` (each recording's and series' channel and guide links) it's encrypted with the data key (see `KEY_FILE`); stream limits keep a hash of the username. Files from before are sealed on the first start. Every file in `data/` is owner-only (0600).
- **The provider login stays on the proxy**: every screen, admins too, gets stand-ins (`cbu…`/`cbp…`) in its saved logins, channel links and account info (also for an M3U link or uploaded playlist whose links carry a username and password), so no browser keeps the real login (Settings shows a hint like `se•••r`). An admin's changes to a saved login (name, streams allowed) keep the real login; a new login is typed in once and then replaced by stand-ins. The proxy puts the real username and password back only in links to that login's own provider host (a link to any other server keeps the stand-ins; HLS pieces a provider playlist put on another host, such as a CDN, are looked up exactly as they were handed out). A screen that kept the real one from before replaces it (and its saved channel lists) the next time it loads.
- **Only what the proxy handed out is relayed**: a stream request that isn't a channel (`max=` missing) must be a piece of an HLS playlist the proxy served, for the same playback. So nothing can be fetched past the stream count, and a kid's allowed channel can't open another. A relayed file is always sent as video (never as a page or script), and every answer except the player and sign-in pages carries `Content-Security-Policy: sandbox`.
- **Each playback and rewind copy belongs to the browser that started it** (with a PIN): another signed-in browser that learns its id can't join, read, release or end it.
- **Memory**: channel lists pass through line by line (never held whole), also the one a kid's profile is checked against; account info and other outside fetches go 4 at a time per screen and 8 in all (more wait their turn), and text held whole has a 64 MB budget. Profile PINs are checked off the main thread, two at a time, so a burst of tries doesn't stall what's playing.
- **Logs** keep only the last part of a link's path (`http://host/…/123.ts`), whatever form the provider's links take.
- Shared settings are saved safely: a damaged `settings.json` is kept aside and `settings.json.bak` is used.
- Saved profiles keep the provider password in the browser's storage (plain text, like most IPTV apps). Don't save a profile on a shared computer.

## What's in the folder
- `server.js` — the proxy (Node.js, no packages needed). Its parts: `config.js` (settings from the environment, start-up checks), `router.js` (every address the proxy answers, with who may use it), `auth.js` and `sessions.js` (PIN sign-in), `settings.js` (shared settings; the provider login stays on the proxy), `upstream.js` and `providers.js` (requests to the provider: only its own hosts, never a local address), `epg.js` (the TV guide), `log.js` (logins masked in the log), `files.js` (private files), `vault.js` (the login encrypted on disk), `soundfix.js` (Dolby Digital sound converted with ffmpeg), `channelhub.js` (one provider connection shared by everyone watching the same channel), `timeshift.js` (the longer rewind kept on disk), `health.js` (channel health), `cast.js` (cast links)
- `recorder.js` — recordings: records channels to files on the server and plays them back (used by `server.js`); `recplan.js` works out recording clashes
- `tuner.js` — the Plex tuner: lets Plex's Live TV use your channels as if CRUMBELTON were an HDHomeRun
- `people.js` — viewing profiles; `kids.js` — parental controls (which category a channel is in, for kids' profiles)
- `player.html` — the player page, served by the proxy; `player/player.css` — its stylesheet; `player/js/` — its script, in 16 files loaded in order (01-core … 16-home). The stylesheet and script go only to signed-in browsers, and are checked again on every page load so an update is never half-cached
- `manifest.webmanifest`, `icons/` — the app name and icons, so the player can be added to a phone's or PC's home screen. `icons/mark.svg` is the logo (a TV whose corner breaks into pixel crumbs), shown beside the name in the top bar, Settings and the sign-in page; `icons/icon.svg` puts it on the app icon
- `tools/make-icons.js` — remakes the PNG app icons from the SVGs (`node tools/make-icons.js`, needs `npm install`)
- `notify-sw.js` — a tiny service worker that shows reminder notifications (registered only once you allow them; it never handles the page's requests)
- `docs/` — design notes, reviews, the engineering standards and the screenshots in this README
- `START.bat` — double-click to run it on this PC
- `vendor/` — the player libraries (hls.js, mpegts.js), its fonts (`vendor/fonts/`: Syne and DM Mono) and their licenses, served by the proxy
- `Dockerfile`, `docker-compose.yml` — to run it on a server
- `data/` — made by the proxy: shared settings, uploaded playlists (`data/playlists/`, sealed) and logs. Private: it holds channel links with your login, so never share or commit it.

## Tests (for changes to the code)

- `npm test`: the proxy's tests. They start a fake IPTV provider and a proxy on random ports with a temporary data folder, so they never touch your account, a running proxy or `data/`. No packages needed.
- `npm run test:browser`: a smoke test of the player page in a real browser (Edge on Windows, Chrome elsewhere) against the same fake provider: PIN sign-in, an M3U playlist, the guide and a reminder, playing a channel, Admin…, Who's watching and Stop, the phone layout, every control in the player, real video playing through hls.js and mpegts.js (a small test pattern in `tests/fixtures/`), and no page errors or content-policy violations. Run `npm install` once first: it adds `playwright-core` (development only, about 14 MB, no browser download; the proxy and the Docker image don't use it).
- GitHub runs both on every push.

## If the proxy stops

START.bat restarts the proxy by itself if it ever exits with an error, and notes it in `data\restarts.log`. Unexpected errors are written to `data\crash.log` while the proxy keeps running.

## Troubleshooting
- **Proxy offline on the login screen**: START.bat (or the container) isn't running, or a firewall blocks the port.
- **Port already in use**: set another port, e.g. `set PORT=3001` before `node server.js`, or change the left side of `ports:` in docker-compose.yml.
- **"Provider returned HTTP 500 / 404"**: that channel isn't live right now (common for event channels).
- **"NOT STARTED: … no PIN is set"** (or "change-me", or "shorter than 8 characters"): set a real `PIN` in `docker-compose.yml`, or use `HOST=127.0.0.1` for this PC only.
- **"This proxy has no PIN, so it only answers on localhost"**: open it as http://localhost:3000/player, or set a `PIN` to use it from other devices.
- **"Stream limit: all N streams are in use"**: another screen is watching. Stop one, or raise "Streams allowed" if your plan changed.
- **Guide grid says "No guide info"**: the provider has no guide for that channel. Event channels show their event from the name instead.
- **Opening player.html directly from disk doesn't work**: always use the `/player` address.

## Viewing profiles (who's watching)

Give each person in the house a profile: Alex, Robin, Dee… An admin sets them up under **Settings → Profiles**.

- **The first profile is the admin's** (it needs a PIN when the proxy has one). Everything saved so far (favourites, recent channels, reminders, categories, recordings and series) becomes theirs. Profiles replace the separate admin PIN unlock; the admin PIN still opens an admin profile if its own PIN is forgotten.
- After that, every screen starts with **Who's watching?** and remembers who picked it. A profile can have its own PIN (optional, 4 or more characters; an admin's needs 6 or more, also when an existing profile is made an admin: give it a new PIN then if its own is shorter or was set before PIN lengths were kept); without one anyone signed in can pick it. An admin profile without a PIN (made before the proxy had one) isn't treated as admin until it gets one. Change with **Switch profile** in the account menu or in Settings.
- **Kept per person:** favourites, your lists, recent channels, reminders, category order, pinned and hidden categories, hidden channels, most-watched counts, home city, and recordings and series.
- **Shared:** the saved logins, the streams allowed and the recordings storage limit (all set by an admin).
- **Recordings:** each person sees their own. If two people record the same show it is recorded once (one stream) and both have it; **Delete** takes it off your list, and the file goes when nobody has it. An admin sees everyone's, with the owner's name and a **Show** filter, and can delete any of them.
- **Kids' profiles** (parental controls): in **Settings → Profiles → Edit**, tick **Kid's profile** and tick the categories that person may see (find a category by typing, then **Tick shown**). The provider's guide has no ratings (G, PG, TV-MA), so this goes by category. A kid sees only those channels: in the channel list, categories, search, guide and Live now. The proxy itself refuses to play or record anything else for that profile, so it can't be got round from the page. Categories or channel names that look adult (XXX, Adult, 18+, porn) are never shown to a kid, even inside a ticked category. A kid's profile can't be an admin.
  - **Blocked channels**: a ticked category can still hold a show that isn't for kids (24/7 Documentary has *1000 Ways To Die*). Under the categories, **Find a channel to block** lists matching channels in the ticked categories; **Block** takes one off the kid's profile (every copy of it), **Unblock** gives it back. The proxy refuses blocked channels too, and one already playing stops. Hiding a category from the list is not a lock (anyone can show it again): untick it instead.
  - **On a kid's screen**: typing letters searches (the one-key shortcuts like G for the guide are off, so a child at the keyboard doesn't start things); an empty search says it's not on this profile and points to **Show all channels…** for a grown-up; Settings has no **Add a login** or **Disconnect**, and the tab's title and Settings don't show the provider's address (only those who manage logins see it).
  - **Show all channels…** in the account menu takes any grown-up's profile PIN (or the admin PIN) and shows everything until that page is closed; **Back to <name>'s channels** ends it sooner. Five wrong PINs lock it for a while, like sign-in.
  - **A kid's screen stays a kid's**: leaving the profile doesn't lift the limits, and opening a grown-up's profile there needs that profile's PIN or, for one without a PIN, any grown-up's PIN (or the admin PIN). Other screens pick grown-ups' profiles as usual. If the kid's profile is deleted, that screen plays nothing until a grown-up's PIN opens another profile.
  - A channel is known by its provider, account, stream type and number, so a movie or another account's channel with the same number as an allowed one isn't allowed. When a kid's categories change, an adult's "show all" ends, or the screen switches profile, anything still playing there that's no longer allowed stops at once.
  - The first time a kid plays a channel the proxy reads the provider's channel list (a few seconds), then keeps it for 6 hours. Only a saved login's list counts, never one from the link's own host.
- **Admins** (a profile marked Admin) manage profiles, the streams allowed, saved logins and the storage limit. Deleting a profile deletes its recordings (except ones someone else also has) and its series. The only admin can't be deleted or un-made admin.

## License

MIT: see [LICENSE](LICENSE). The bundled players in `vendor/` (hls.js, mpegts.js) and fonts keep their own licenses; see `vendor/README.md`.
