<p align="center">
  <img src="icons/mark.svg" alt="CRUMBELTON logo: a pixel TV" width="96">
</p>

<h1 align="center">CRUMBELTON IPTV</h1>

<p align="center"><b>Your IPTV subscription in every browser in the house: a TV guide, recordings, rewind and a profile for each person.</b></p>

<p align="center">
  <a href="https://github.com/geoffhellings/crumbleton-iptv/actions/workflows/test.yml"><img src="https://github.com/geoffhellings/crumbleton-iptv/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/node-22%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22 or newer">
  <img src="https://img.shields.io/badge/npm%20dependencies-0-brightgreen" alt="No npm dependencies at run time">
  <img src="https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker image included">
</p>

![Watching a channel: categories, channels, the picture with its controls and the info panel](docs/screenshots/live-tv-player.png)

CRUMBELTON IPTV is a self-hosted web player for an IPTV service you already pay for. A small Node.js proxy runs on
your PC or a home server. It keeps the provider login on the server, relays the streams and the guide, records shows
and counts streams. Every screen in the house just opens a web page, with nothing to install on it.

> **CRUMBELTON supplies no channels, playlists or subscriptions.** You need your own IPTV service (an Xtream Codes
> login or an M3U playlist) and the right to watch what it carries.

## Features

**Watching**
- Live channels from **Xtream Codes** logins, **M3U links** or an uploaded **M3U file**, played in the browser
  (MPEG-TS through mpegts.js, HLS through hls.js).
- **Pause, rewind up to 30 minutes** (kept on the server) and **Start over** for the show on now.
- **Two channels at once**: an inset picture or side by side.
- **One row per channel**: when a provider lists HD, SD and backup copies, they become one row that switches to
  another copy by itself if one fails.
- **Simple view** with fewer buttons and bigger text, adjustable text size, full keyboard control and an installable app.

**Finding something to watch**
- **TV guide** for a day ahead (as far as your provider's guide goes), with favourites, quality badges taken from
  channel names (HD, 4K…), New and Live tags where the provider marks them, and a **guide with video** that keeps
  the channel playing while you browse.
- **Home**: what's on now on your channels, favourites, tonight, recordings and reminders.
- **Search** over channel names and what's on, plus **Find a show** across the whole guide.
- **Home city** (your locals first), favourites, your own lists, hidden channels, and categories in a smart order.
- **Reminders** with optional browser notifications.

**Recording**
- **Record now**, **schedule from the guide** or **record every episode** of a series. Recordings run on the
  server, so the screen can be closed.
- **Extra time** for shows that run late, **clash warnings** with suggested fixes, **high priority** recordings,
  folders, search and a storage limit.
- Playback and download of finished recordings from any screen.

**The household**
- **Viewing profiles** ("Who's watching?") with their own favourites, lists, reminders and recordings, and an
  optional PIN each.
- **Kids' profiles** that only see the categories you allow, enforced on the server.
- **Stream limits**: CRUMBELTON counts every screen and recording against your plan's streams, and **shares one
  provider connection** when several screens watch the same channel.
- **Who's watching** for admins, with a Stop button, and **channel health** from what people actually watched.
- **Plex tuner**: Plex's Live TV & DVR can use your channels as if CRUMBELTON were an HDHomeRun.

**Security**
- The provider login stays on the server, **encrypted at rest**. Browsers only ever see stand-ins.
- House PIN with lockouts, an optional admin PIN, owner-bound playback sessions and a strict Content Security
  Policy. Nothing is loaded from a CDN.

## Gallery

| | |
|---|---|
| ![Home: what's on now on your channels, favourites, recently watched, tonight and reminders](docs/screenshots/home.png) | ![The guide with video: the channel keeps playing above the guide and the picked show's details](docs/screenshots/guide-with-video.png) |
| **Home** | **Guide with video** |
| ![Recordings: a series rule, a recording in progress with extra time, one coming up and folders of finished shows](docs/screenshots/recordings.png) | ![Simple view: fewer buttons and bigger text](docs/screenshots/simple-view.png) |
| **Recordings** | **Simple view** |

More pictures are in the [user guide](docs/user-guide.md#a-quick-tour).

## Requirements

- An **IPTV subscription**: an Xtream Codes login (server, username and password, which also gives the guide), an
  M3U playlist link, or an M3U file.
- **Node.js 22 or newer** (on a Windows, macOS or Linux PC), **or Docker** (on a home server). The proxy uses only
  Node's built-in modules.
- A recent desktop browser on each screen: **Chrome or Edge** (tested), **Firefox or Safari** (expected to work).
  Laptops and tablets work too.
- Optional: **ffmpeg** for channels with Dolby Digital sound, which Chrome and Edge can't play (the Docker image
  includes it).
- Disk space for recordings: about 2–4 GB per hour in HD.

## Quick start

### Windows: try it on this PC

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Download this repository (Code → Download ZIP) or `git clone https://github.com/geoffhellings/crumbleton-iptv.git`.
3. Double-click **`START.bat`** and open **http://localhost:3000/player**.
4. In **Settings → TV service**, add your Xtream Codes login or M3U playlist and click **Connect**.

Without a PIN, the proxy listens on `127.0.0.1` and answers only to `localhost`, so only this PC can use it. On
macOS or Linux, run `node server.js` instead of `START.bat`.

### Docker: run it on a home server

```bash
git clone https://github.com/geoffhellings/crumbleton-iptv.git
cd crumbleton-iptv
cp .env.example .env        # then set PIN (8+ letters or digits) and, if you like, ADMIN_PIN
docker compose up -d --build
```

The container publishes port 3000 on `127.0.0.1` only, ready for an HTTPS reverse proxy such as Caddy or Traefik
(set `TRUST_PROXY=1` and `TRUSTED_PROXIES`). To open it to your home network without one, change the ports line in
`docker-compose.yml` to `"3000:3000"`; the PIN is then the only lock. The container runs as a non-root user with a
read-only filesystem, no Linux capabilities and a 512 MB memory cap. Settings, recordings and the encryption key are
kept in three separate volumes.

See [Installation](docs/installation.md) and [Configuration](docs/configuration.md) for the details, including
every environment variable.

## How it works

```mermaid
flowchart LR
  subgraph Home["Your home"]
    B1["Browser<br/>(laptop)"]
    B2["Browser<br/>(desktop / tablet)"]
    PX["Plex<br/>(optional)"]
    subgraph Server["CRUMBELTON proxy (Node.js)"]
      R["Router<br/>sign-in, roles, owners"]
      S["Streams<br/>relay, sharing, limits"]
      G["Guide<br/>XMLTV cache"]
      REC["Recorder<br/>and 30-min rewind"]
      T["Plex tuner"]
      D[("data volume<br/>sealed settings")]
      V[("recordings<br/>volume")]
    end
  end
  P["Your IPTV provider<br/>(Xtream Codes / M3U)"]
  B1 & B2 -->|"player page, API<br/>(PIN or SSO)"| R
  PX -->|"HDHomeRun API<br/>(localhost)"| T
  R --> S & G & REC
  T --> S
  S & G & REC -->|"login stays here"| P
  R --- D
  REC --- V
```

The browser only talks to the proxy. The proxy reads the provider's channel list and guide, relays the
streams (counting them against your plan), and records to its own disk. More in
[Architecture](docs/architecture.md).

## Documentation

| Using it | Running it |
|---|---|
| [User guide](docs/user-guide.md): first visit, the player, keys, Settings | [Installation](docs/installation.md): Windows and Docker |
| [Channels, guide and Home](docs/channels-and-guide.md) | [Configuration](docs/configuration.md): every setting |
| [Recordings](docs/recordings.md) | [Security](docs/security.md) |
| [Viewing profiles and kids' profiles](docs/profiles.md) | [Troubleshooting](docs/troubleshooting.md) |
| [Streams and channel health](docs/stream-management.md) | [Architecture](docs/architecture.md) |
| [Plex tuner](docs/plex.md) | [Development and tests](docs/development.md) |
| [Compatibility](docs/compatibility.md) | [All docs](docs/README.md) · [Changelog](CHANGELOG.md) |

## Limitations

- **Live TV only.** There is no movie or series catalogue (VOD) and no catch-up. Recordings and the 30-minute rewind
  cover most of that.
- **One server, one household.** It is a single-instance app with its data in files, not a multi-tenant service.
- **Desktop, laptop and tablet browsers.** It works on a phone's browser, but phones and TV boxes are better served by
  a dedicated IPTV app.
- **Streams used outside CRUMBELTON aren't counted.** If other apps use the same login, set the streams allowed to
  match.
- **Recordings are MPEG-TS.** Channels that only send fragmented MP4 over HLS can be watched but not recorded.
- **Dolby Digital sound** needs ffmpeg on the server (`SOUND_FIX=auto`) for Chrome and Edge. Without it, those
  channels play without sound.
- **Providers vary.** Guide coverage, channel names and stream formats depend on your provider.

## Contributing

Bug reports and small, focused pull requests are welcome. Please read [Development](docs/development.md) and the
[engineering standards](docs/engineering-standards.md) first. The proxy has no run-time dependencies, every
security-related change comes with a regression test, and `npm test` and `npm run test:browser` must pass. The
tests use a fake provider, so you don't need a subscription to run them.

## License

[MIT](LICENSE). The bundled hls.js and mpegts.js are Apache-2.0, and the Syne, DM Sans and DM Mono fonts are under the
SIL Open Font License 1.1: see [Third-party licenses](docs/third-party.md).

## Disclaimer

CRUMBELTON is a player and a proxy. It does not provide, sell or link to any TV channels, playlists or
subscriptions, and it isn't affiliated with any IPTV provider, Plex or SiliconDust (HDHomeRun). Use it only with
services and content you have the right to access. It is provided as is, without warranty: see the license.
