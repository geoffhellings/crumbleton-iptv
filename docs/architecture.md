# Architecture

CRUMBELTON is a **modular monolith**: one Node.js process, built-in modules only, with its state in files. The
browser page is plain scripts with no build step. The design rules are in
[engineering-standards.md](engineering-standards.md).

## How a request flows

```mermaid
flowchart TB
  B["Browser: player.html + player/js/*.js"]
  subgraph P["Proxy process (server.js)"]
    RT["router.js<br/>ROUTES table: access, owner, cross-site"]
    AU["auth.js + sessions.js<br/>PIN, sessions, lockout"]
    ST["Streams<br/>startStream, slot queue, channelhub.js"]
    TS["timeshift.js<br/>30-min rewind"]
    RC["recorder.js + recplan.js"]
    EP["epg.js<br/>guide cache"]
    SE["settings.js + vault.js<br/>shared settings, sealed logins"]
    PE["people.js + kids.js<br/>profiles, kids' rules"]
    UP["upstream.js + providers.js<br/>outbound checks"]
    SF["soundfix.js<br/>ffmpeg (optional)"]
    TU["tuner.js<br/>own port, Plex"]
  end
  PR["IPTV provider"]
  B --> RT
  RT --> AU
  RT --> ST & RC & EP & SE & PE
  ST --> TS
  ST & RC & EP & TU --> UP
  ST --> SF
  TU --> ST
  UP --> PR
```

1. Every request goes through **`router.js`**. Each address is one line in `ROUTES` in `server.js` with its methods,
   its **access** level and, for playbacks, rewind copies and recordings, an **owner** check. The router signs the
   request in, refuses other websites and checks the role and owner before the handler runs.
2. Handlers call the modules. Nothing that goes out to the provider bypasses **`upstream.js`**, which allows only the
   provider hosts (`PROVIDER_HOSTS`) and blocks private addresses.
3. Browsers never get the provider login: **`settings.js`** hands out stand-ins, and **`vault.js`** seals the real
   login in the data files.

| Access | Who | Examples |
|---|---|---|
| `public` | Anyone | `/health`, `/login`, `/logout` |
| `page` | Signed in (or sent to `/login`) | `/`, `/player` |
| `app` | Signed in, from the player page | `/epg`, `/playlist`, `/stream`, `/recordings`, `/people/pick`, `/timeshift/*` |
| `admin` | An admin | `/watching`, `/admin/stop`, `/recordings/settings` |
| `manage` | An admin (or anyone with a PIN and no `ADMIN_PIN`) | `/people/save`, `/streams/limit`, `/playlists/upload`, `/tuner/settings` |

`tests/routes.test.js` walks the whole table as a stranger, another website, a non-admin and with the wrong method.

## Server modules

Each module is a factory that takes its dependencies (nothing is read from the environment when it is loaded), so
the tests can start the proxy many times with different settings.

| Module | Job |
|---|---|
| `config.js` | Every environment variable, and the start-up checks (`configProblem`) |
| `router.js` | The route table: sign-in, cross-site, role and owner checks |
| `auth.js`, `sessions.js` | Who the visitor is (and behind which proxy), the PIN page, lockouts, sessions |
| `settings.js`, `vault.js` | Shared and per-person settings, stand-ins for logins, AES-256-GCM sealing |
| `people.js`, `kids.js` | Viewing profiles; which channels a kid's profile may play |
| `upstream.js`, `providers.js` | Outbound requests: allowed hosts, private-address blocking, redirects |
| `epg.js` | XMLTV guide: streaming parse, 2-hour cache, one channel's slice, descriptions |
| `channelhub.js` | One provider connection per channel, shared by screens and recordings |
| `timeshift.js` | The 30-minute rewind copy on disk, per sitting |
| `recorder.js`, `recplan.js` | Recordings and series; clash and priority planning |
| `soundfix.js` | Dolby Digital → AAC with ffmpeg, only for channels and browsers that need it |
| `tuner.js` | The HDHomeRun-style tuner for Plex, on its own port |
| `health.js` | Channel health from real viewing |
| `uploads.js` | Uploaded M3U files, sealed |
| `log.js`, `files.js` | Logs with links and logins masked; private files written whole |

## The player page

`player.html` holds the markup. Its style is `player/player.css` (design tokens in `:root`) and its script is
`player/js/01-core.js` … `16-home.js`: plain scripts that share one global scope, loaded in order (code that runs at
load time may only use earlier files). There are no inline scripts or handlers, because the Content Security Policy is
`script-src 'self'`. Clicks go through `data-click` attributes to functions listed in `ACTIONS`.

| File | Holds |
|---|---|
| 01-core | Storage, keys, actions, Simple view, text size, icons |
| 02-profiles-login | Profiles, start-up, saved logins, connecting |
| 03-channels | Playlist parsing, one row per channel, categories, favourites, search |
| 04-playback | mpegts.js and hls.js playback, stream details |
| 05-rewind-two-cast | Pause and skip, rewind, Start over, two channels |
| 06-surfing-shortguide | Channel up and down, the on-screen display, the short guide |
| 07-layout-events | Layouts, offline channels, event channels, the top bar |
| 08-channel-lists-keys | Lists, hidden channels, home city, keys, the channel menu |
| 09-guide | The TV guide and the guide with video |
| 10-recordings | Recordings |
| 11-reminders-admin | Reminders, Who's watching, Settings |
| 12-settings-people | The Plex tuner, parental controls, profiles |
| 13-sync-cleanup | Shared settings, category clean-up |
| 14-stats-overlay | Playback statistics (D) |
| 15-channel-health | Channel health |
| 16-home | Home |

The libraries (hls.js, mpegts.js) and fonts come from `vendor/`, never a CDN.

## Data

Everything is in `DATA_DIR` (`data/`, or the `crumbelton-data` volume): `settings.json` (+ `.bak`),
`sessions.json`, `people.json`, `recordings.json`, `limits.json`, `provider-hosts.json`, `channel-health.json`,
`tuner.json`, `playlists/`, `crash.log`. Videos are in `RECORD_DIR`. See [Backup and restore](backup-and-restore.md).

Design notes: [the Plex tuner](design/plex-tuner.md), [the Dolby Digital sound fix](design/nbc-sound.md).

## What's in the folder
- `server.js` — the proxy (Node.js, no packages needed). Its parts: `config.js` (settings from the environment, start-up checks), `router.js` (every address the proxy answers, with who may use it), `auth.js` and `sessions.js` (PIN sign-in), `settings.js` (shared settings; the provider login stays on the proxy), `upstream.js` and `providers.js` (requests to the provider: only its own hosts, never a local address), `epg.js` (the TV guide), `log.js` (logins masked in the log), `files.js` (private files), `vault.js` (the login encrypted on disk), `soundfix.js` (Dolby Digital sound converted with ffmpeg), `channelhub.js` (one provider connection shared by everyone watching the same channel), `timeshift.js` (the longer rewind kept on disk), `health.js` (channel health), `cast.js` (cast links)
- `recorder.js` — recordings: records channels to files on the server and plays them back (used by `server.js`); `recplan.js` works out recording clashes
- `tuner.js` — the Plex tuner: lets Plex's Live TV use your channels as if CRUMBELTON were an HDHomeRun
- `people.js` — viewing profiles; `kids.js` — parental controls (which category a channel is in, for kids' profiles)
- `player.html` — the player page, served by the proxy; `player/player.css` — its stylesheet; `player/js/` — its script, in 16 files loaded in order (01-core … 16-home). The stylesheet and script go only to signed-in browsers, and are checked again on every page load so an update is never half-cached
- `manifest.webmanifest`, `icons/` — the app name and icons, so the player can be added to a phone's or PC's home screen. `icons/mark.svg` is the logo (a TV whose corner breaks into pixel crumbs), shown beside the name in the top bar, Settings and the sign-in page; `icons/icon.svg` puts it on the app icon
- `tools/make-icons.js` — remakes the PNG app icons from the SVGs (`node tools/make-icons.js`, needs `npm install`)
- `notify-sw.js` — a tiny service worker that shows reminder notifications (registered only once you allow them; it never handles the page's requests)
- `docs/` — these pages, design notes, the engineering standards and the screenshots (`docs/screenshots/`, made with the fake test provider)
- `tests/` — the automated tests and the fake IPTV provider they use; `ui-shots/` — screenshot scripts
- `START.bat` — double-click to run it on this PC
- `vendor/` — the player libraries (hls.js, mpegts.js), its fonts (`vendor/fonts/`: Syne, DM Sans and DM Mono) and their licenses, served by the proxy
- `Dockerfile`, `docker-compose.yml` — to run it on a server
- `data/` — made by the proxy: shared settings, uploaded playlists (`data/playlists/`, sealed) and logs. Private: it holds channel links with your login, so never share or commit it.
