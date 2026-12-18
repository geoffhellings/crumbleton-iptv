# Design: CRUMBELTON as a Plex tuner

Status: **approved by the owner and built** (2026-12-15): `tuner.js`, `GET/POST /tuner/settings`, Settings → Plex tuner; tests `tests/tuner.test.js`, `tests/tuner-unit.test.js`, `tests/browser/tuner.test.js`. On the server since 2026-12-15. Built as designed, except: the channel list is read from the login's M3U playlist (Xtream logins use their `get.php`), which already carries group, number, guide id and logo, instead of Xtream's `player_api.php` lists.

## Goal

Plex on the server (Plex Pass, native install) shows CRUMBELTON's live channels in its Live TV guide and can play
and record them, through Plex's own apps on every screen. CRUMBELTON pretends to be an HDHomeRun network tuner,
the only kind of IPTV source Plex accepts.

Every Plex stream still goes through CRUMBELTON: counted against the account's 2-stream limit, listed in Who's
watching, stoppable by an admin, and the provider login never leaves the proxy.

## Not in scope

- An M3U or XMLTV feed for other apps, Jellyfin or Emby (the owner keeps CRUMBELTON web-only; this is for Plex on
  the server only). The design leaves room for it, but builds nothing for it.
- Rewind (timeshift) for Plex streams. Plex has its own pause buffer.
- Converting HLS-only channels to MPEG-TS. They are left out of Plex's channel list (the US locals are MPEG-TS).
- Changes to CRUMBELTON's own recordings, player or look, beyond one Settings section.

## How Plex sees it

Plex's "add a tuner" asks for an address (`host:port`) and reads these, all plain HTTP:

| Address | Answer |
|---|---|
| `GET /discover.json` | `FriendlyName` "CRUMBELTON", `ModelNumber` "HDTC-2US", `FirmwareName`, `FirmwareVersion`, `DeviceID` (8 hex, stable, kept in `tuner.json`), `DeviceAuth` (random, not a secret), `BaseURL`, `LineupURL`, `TunerCount` |
| `GET /lineup_status.json` | `{ ScanInProgress: 0, ScanPossible: 1, Source: "Cable", SourceList: ["Cable"] }` |
| `GET /lineup.json` | `[{ GuideNumber, GuideName, URL }]`, one per chosen channel; `URL` = `BaseURL/auto/v<GuideNumber>` |
| `POST /lineup.post?scan=start\|abort` | 200, nothing to do (the list is always current) |
| `GET /device.xml` | the small UPnP description some Plex versions read |
| `GET /auto/v<GuideNumber>` | the channel's live MPEG-TS stream |
| `GET /guide.xml` | XMLTV for the chosen channels (entered in Plex as "use an XMLTV guide") |

No discovery broadcast (SSDP): the owner types `127.0.0.1:5004` into Plex once.

## Architecture

### Modules

- **`tuner.js` (new)**: `createTuner({ ... })`. Holds the tuner settings, builds the channel list, answers the
  addresses above, and starts streams through functions server.js passes in. Its own route table, enforced by the
  same `router.js` (every route `public` on that listener, see Security).
- **`server.js`**:
  - starts a second `http` listener on `TUNER_PORT` when it is set (off when unset);
  - passes the tuner what it needs: `savedLogins`, `fetchRemote`, `getGuide`, `holdPlay`/`waitForSlot`/`inUse`,
    `streamsAllowed`, `accountKey`, `startStream`, `kidGuard`, `people`, settings buckets, `log`;
  - adds the admin routes `GET/POST /tuner/settings` (access `manage`) to the main route table.
- **`player.html`**: a "Plex tuner" section in Settings (admin only).
- **`config.js`**: `TUNER_PORT`, `TUNER_HOST` (default `0.0.0.0` in Docker, `127.0.0.1` on the PC).

### Data

`DATA_DIR/tuner.json` (private, 0600, written with `writePrivate`):

```json
{
  "enabled": false,
  "login": "<which saved login: host|account tag, never the password>",
  "profile": "<person id whose favourites are offered, or empty>",
  "categories": ["US| LOCALS", "..."],
  "deviceId": "1a2b3c4d",
  "numbers": { "<host|account|type|stream id>": 101 }
}
```

`numbers` keeps each channel's GuideNumber for good: Plex remembers channels, favourites and DVR schedules by
number, so a channel must never be renumbered when the provider reorders its list.

## Channels offered

1. **Which login**: one saved login (the first by default, an admin can pick another).
2. **The full list** comes from the provider, server-side, never from a browser:
   Xtream logins use `player_api.php?action=get_live_streams` and `get_live_categories` (name, stream id,
   provider number, category, tvg/epg id, logo); M3U logins use the streaming M3U parser kids.js already has,
   extended with the same fields. Cached 6 hours, like the kids' list.
3. **Which channels**: the chosen profile's favourites (stored as host + stream id, as the player keeps them) plus
   any chosen categories. **At most 500**: past that the settings page says how many were left out.
4. **Kids**: when the chosen profile is a kid's, only channels its allowed categories permit (the same check as
   `kidGuard`), and the check runs again on every stream.
5. **MPEG-TS only**: channels whose links are HLS are left out and listed as "not offered to Plex".
6. **GuideNumber**: the provider's own number if it has one and it's free, else the next free number from 10000;
   then kept in `numbers`.
7. **GuideName**: the channel name without quality tags (the player's `nameWithoutTags` rules, moved to a shared
   helper).

## Streams and the 2-stream limit

- `GET /auto/v<n>` looks the number up in the current lineup (unknown or no longer offered: 404), takes the real
  link from the saved login on the server, and plays it like a CRUMBELTON screen does:
  - `waitForSlot(accountKey, streamsAllowed)`, then `holdPlay` with a play id `plex-<random>`, shown in Who's
    watching as device "Plex", person "Plex tuner", channel name;
  - `startStream` relays the MPEG-TS; the slot is freed when Plex closes the connection.
- **Both slots busy**: HTTP 503 with `X-HDHomeRun-Error: 805 All Tuners In Use`, what a real HDHomeRun sends. Plex
  shows "tuner unavailable" and its DVR retries.
- `TunerCount` reports the account's stream limit (2). Plex will sometimes think a tuner is free while a CRUMBELTON
  screen holds it: that's what the 503 is for.
- **Admin Stop** in Who's watching works on Plex streams like any other.
- **Plex DVR recordings** use the same slots. CRUMBELTON's own recordings already skip (with a notice) when no slot
  is free; that stays as it is.

## Guide

- `GET /guide.xml` writes XMLTV for the offered channels only, from the guide CRUMBELTON already caches (the same
  XMLTV source the player uses, `getGuide`): each show's start, stop, title and description (`descs`).
- `<channel id="<GuideNumber>">` with `<display-name>` the number and the name, and `<icon>` the provider's own
  logo link (`plexLogoLink`). Built first as a `/logo/<GuideNumber>` relay on the tuner, but Plex Media Server
  fetches guide icons itself and refuses its own machine's addresses ("aborted by pre-request callback"), so the
  relay was dropped (2026-12-15). A link holding a saved login's username or password (plain or %-encoded),
  `user:pass@`, `localhost` or a private IP (unless `ALLOW_PRIVATE`) gets no icon. Programmes use the same id, so Plex matches them to the lineup by number.
- Written out channel by channel (never one big string); kept 30 minutes. The cached guide covers 2 hours back to
  26 hours ahead, which is enough for Plex's DVR to schedule a day ahead; Plex re-reads the file on its own schedule.
- Channels with no guide id get a plain entry so they still show in Plex's guide ("No information").

## Security boundaries

| Boundary | How it is held |
|---|---|
| Who can reach the tuner | the server publishes the port on `127.0.0.1` only (`127.0.0.1:5004:5004`). Nothing on the LAN or internet can connect. Plex, running natively on the server, can |
| Host-network containers | `homeassistant` and `frigate` share the server's network and could reach it too. They are the owner's own services; the worst they could do is use a stream slot. Written down here, not hidden |
| Browsers on the server (DNS rebinding) | the tuner answers only when `Host` is `127.0.0.1:<port>` or `localhost:<port>`, and refuses any request with `Origin` or `Sec-Fetch-Site: cross-site` |
| The main proxy | the tuner listener serves only the addresses above: no player page, no settings, no `/stream`, no `/fetch`. The main listener doesn't serve tuner addresses |
| The provider login | never in any tuner answer: lineup links are tuner addresses with numbers, the guide's only links are logo links, and one holding the login is left out. A test searches every answer for the login |
| Turning it off | `enabled: false` (the default) or no `TUNER_PORT`: every tuner address answers 404/503, open streams are ended |
| Kids | a kid's profile as the source: the lineup is filtered and every stream checked again; a check that can't be made refuses (fail closed) |
| Changing settings | `POST /tuner/settings` needs `manage` (admin), like saved logins and stream limits |
| Limits | at most 500 channels; the stream limit is the account's; at most 2 open guide builds; requests time out like the rest of the proxy |

## Admin settings (player)

Settings → TV service → **Plex tuner** (admins only):

- On/off.
- Which saved login, and which profile's favourites; categories to add (the same picker as the kids' allow-list).
- What Plex will get: "212 channels (8 left out: HLS only)".
- The address to type into Plex: `127.0.0.1:5004`, and the guide address `http://127.0.0.1:5004/guide.xml`, with
  the steps to add the tuner in Plex.

## Configuration and deployment

- `TUNER_PORT` (unset = no tuner). Docker image: `EXPOSE 5004`.
- the server `docker-compose.override.yml`: `ports: ["127.0.0.1:5004:5004"]` and `TUNER_PORT: 5004`. Back up the
  override first, as before. Traefik and DNS: no change.
- Plex: Settings → Live TV & DVR → Set up → "enter its network address manually" `127.0.0.1:5004` → pick
  channels → "Have an XMLTV guide on your server?" → `http://127.0.0.1:5004/guide.xml`.

## Tests (regression, per the standards)

Server (`tests/tuner.test.js`, fake provider, fake Plex requests):

- Off by default; no `TUNER_PORT` → no listener; `enabled: false` → refusals.
- `discover.json`, `lineup_status.json`, `lineup.json` match what Plex expects; `DeviceID` stable across restarts.
- Lineup: favourites + categories, cap 500, HLS left out, numbers stable when the provider reorders, kids filtered.
- Streams: plays through, counted, shown in Who's watching, freed on close; both slots busy → 503 + 805; admin
  Stop ends it; unknown number → 404; a channel dropped from the lineup → 404.
- Guide: valid XMLTV, only offered channels, ids match lineup numbers, descriptions escaped, a hostile provider
  title can't break the XML.
- Security: wrong `Host` → refused; `Origin`/cross-site → refused; no player/settings/`/stream` on the tuner port;
  no tuner addresses on the main port; the provider username and password appear in no tuner answer;
  no logo link holding the login or a private address; `POST /tuner/settings` refused to non-admins (also covered by the
  route-walk test).
- Restart: settings and numbers survive.

Browser: the Settings section shows for admins only and saves.

Real check on the server (owner): add the tuner in Plex, open KMGH or KUSA in Plex, see it in Who's watching, stop it.
That uses one of the 2 streams.

## Possible regressions

- **Stream slots**: Plex can now take slots CRUMBELTON screens expected. Mitigated by the shared counting and 503;
  noted in the README.
- **Memory**: the full channel list (13,503 entries) is parsed server-side; kept as small records, not the
  download. The guide is already cached; guide.xml is streamed.
- **CRUMBELTON recordings** may be skipped more often when Plex holds slots (existing behaviour, now more likely).
- **Second listener**: crash handling and shutdown must cover it; a test starts and stops both.

## Phases (each its own commit, tested)

1. `tuner.js` with discover, lineup status, lineup and streams; the listener; `tuner.json`; server tests.
2. `guide.xml` (logos: the provider's links); tests.
3. Admin routes and the Settings section; browser test.
4. Docs (README, CHANGELOG, CLAUDE.md); the server override and redeploy (asked first); the owner adds the tuner in Plex.

## Questions for the owner

1. Which channels should Plex get: **your profile's favourites** (suggested), certain categories, or both?
2. Port **5004** on the server (free today) is fine?
3. Should Plex streams show in Who's watching as "Plex" (suggested), or under a profile's name?
