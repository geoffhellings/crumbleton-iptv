# Compatibility

"Tested" means used every day or covered by the automated tests. "Expected" means it should work, but nobody has
checked it.

## Server

| | Status |
|---|---|
| Node.js 22 (Windows 11, and Linux in CI) | Tested |
| Node.js 23 or newer | Expected |
| Docker, `node:22-alpine` image, Linux x86-64 | Tested (everyday use, and the CI image build) |
| Docker on ARM (e.g. Raspberry Pi 4/5) | Expected: the base image and ffmpeg exist for ARM; not tried |
| macOS | Expected (`node server.js`) |
| Behind Traefik with Google sign-in (oauth2-proxy) | Tested (everyday use) |
| Behind Caddy or nginx | Expected: see [Installation](installation.md#behind-an-https-reverse-proxy) |

## Browsers

| | Status |
|---|---|
| Chrome and Edge on Windows | Tested (everyday use; the browser tests run in Edge here and Chrome on CI) |
| Firefox, Safari on macOS / iPad | Expected. Safari plays Dolby Digital sound itself |
| Phone browsers | They work, but desktop, laptop and tablet screens are the target. On phones and TV boxes, a dedicated IPTV app serves better |
| Opening `player.html` from disk | Doesn't work: always use the `/player` address |

The player needs Media Source Extensions (every current desktop browser has them) and JavaScript. It loads nothing
from outside the proxy, so it also works on networks that block CDNs.

## Providers and streams

| | Status |
|---|---|
| Xtream Codes logins (live channels, XMLTV guide, short guide with descriptions) | Tested (everyday use) |
| M3U links, and uploaded M3U files (up to 32 MB) | Tested. The guide comes from the playlist's `url-tvg` / `x-tvg-url` when it has one |
| MPEG-TS live streams | Tested (mpegts.js). Recorded, rewound and shared between screens |
| HLS live streams | Tested (hls.js). Watched; recordings need MPEG-TS pieces |
| HLS with fragmented MP4 pieces | Plays where the browser can, but can't be recorded |
| Movies and series (VOD), catch-up | Not supported |
| DRM-protected streams | Not supported |

**Codecs** (what the browser has to decode; the proxy passes the picture through as it is):

- **H.264 video with AAC sound**: plays everywhere. Most channels send this.
- **H.265 / HEVC video**: only where the browser and the graphics hardware support it. When a channel has several
  copies, CRUMBELTON prefers a non-HEVC one ([one row per channel](channels-and-guide.md#one-row-per-channel)).
- **Dolby Digital (AC-3 / E-AC-3) sound**: see below.

**Provider limits:** most plans allow a fixed number of streams at once. CRUMBELTON counts its own screens,
recordings, rewind copies and Plex against the number you set, and shares one connection between screens on the same
channel. It can't see streams that other apps use on the same login. See [Streams](stream-management.md).

## Sound a browser can't play

- **Sound a browser can't play**: some channels send Dolby Digital (AC-3) sound, which Chrome and Edge can't play in a web page (most NBC locals, such as KNBC). With `SOUND_FIX=auto` (see [Configuration](configuration.md)) the proxy converts that sound, so these channels play with sound everywhere: live, the second picture, rewind and recordings (Plex gets the original, which it plays itself). Without it, the picture still plays, and a notice says there is no sound; it goes away when you change channel. That browser then marks the channel **no sound** in the channel list. (Chicago's WMAQ sends an older kind of AAC, which plays normally.)
