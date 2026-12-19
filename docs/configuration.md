# Configuration

## Server settings

Set these as environment variables: in Docker, the PINs in `.env` and the rest in a `docker-compose.override.yml`
(see [Installation](installation.md#with-docker-recommended-on-a-server)); on a PC, before `node server.js` or `START.bat`.
Everything else (logins, streams allowed, profiles, the storage limit, the Plex tuner's channels) is set in the player
under **Settings**.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Port to listen on (in Docker: inside the container; change the published port in the ports line) |
| `HOST` | 0.0.0.0 in Docker, 127.0.0.1 otherwise | Which address it listens on. `127.0.0.1` (or `localhost`, `::1`) = this PC only, and then no PIN is needed |
| `ALLOW_PRIVATE` | 0 | 1 lets it fetch addresses on your own network (only if your provider is local) |
| `PIN` | (none) | **Required on a server**: at least 8 characters. The proxy won't start on a network address without one, or with `change-me`. Each browser asks for it once and gets its own sign-in, remembered 90 days. "Lock this browser" in the account menu (top right) ends that browser's sign-in for good. Changing the PIN signs everyone out. 5 wrong tries locks that address out for 10 minutes; 50 wrong tries from anywhere pause new sign-ins for a few minutes (screens already signed in keep working). |
| `TRUST_PROXY` | 0 | 1 when an HTTPS reverse proxy (Caddy, Traefik, nginx…) is in front. Lockouts then count each visitor's own address (not the reverse proxy's), and the sign-in cookie is marked HTTPS-only. |
| `TRUSTED_PROXIES` | (none) | Required with `TRUST_PROXY=1` (on the network the proxy won't start without it): the reverse proxy's address as the proxy sees it, or its container name (e.g. `traefik`, looked up every minute), comma-separated. Exact addresses only, no ranges. Only it may say who the visitor is, so another container can't fake an address to dodge the wrong-PIN lockout. |
| `SIGNIN_HEADER` | (none) | When a sign-in sits in front of the proxy (e.g. Google through oauth2-proxy with Traefik forwardAuth): the header it fills with the signed-in account, e.g. `X-Auth-Request-Email`. A new device that arrives with it from a `TRUSTED_PROXIES` address skips the house PIN and goes straight to **Who's watching?**. Needs `TRUST_PROXY=1`, `TRUSTED_PROXIES` and a PIN (the PIN page stays as the fallback). **Every** route to the proxy must pass that sign-in, which replaces any copy of the header the visitor sent; a route without it would let anyone send the header. |
| `PROVIDER_HOSTS` | `auto` on a server, `*` with `HOST=127.0.0.1` | Where the proxy may fetch from. **`auto`**: the saved logins' hosts, plus the hosts those providers point to (redirects, links in their channel lists and HLS playlists, guide links), each only on the port it was seen with; learned hosts are kept in `data/provider-hosts.json`. Admins can still try a new provider while adding a login, and channel logos may come from any public host on ports 80/443 (images only). **A list** (`provider.example,cdn.example`; a name covers its subdomains): only those. **`*`**: any public address. Private addresses stay blocked in every mode (`ALLOW_PRIVATE`). |
| `ALLOWED_HOSTS` | (none) | Without a PIN the proxy only answers to `localhost` and `127.0.0.1`. List other names for this PC here, comma separated. |
| `ADMIN_PIN` | (none) | Optional second PIN (at least 8 characters, different from `PIN`). A signed-in browser enters it under **Settings → Admin** to become an admin and see **Who's watching**. The browser stays an admin (across restarts) until it chooses Leave admin or `ADMIN_PIN` changes. Wrong admin PINs count toward the same lockout as wrong sign-in PINs. Without a `PIN` (this PC only) every browser is the admin. |
| `ADMIN_MINUTES` | 60 | How long admin rights last after a PIN proves them. Then the screen stays signed in (and on its profile) but asks for a PIN again to manage anything. |
| `MAX_STREAMS` | 0 (no limit) | Default streams per provider account. Each saved profile's own "Streams allowed" wins over this. |
| `DATA_DIR` | `data` next to `server.js` (Docker: `/app/data`, the `crumbelton-data` volume) | Where settings, sessions, profiles, uploaded playlists and logs are kept. Private: back it up, never share it. |
| `RECORD_DIR` | `data/recordings` (Docker: `/app/recordings`, its own `crumbelton-recordings` volume) | Where recordings are saved. Kept apart from `data/` so backups of the settings stay small. |
| `RECORD_MIN_FREE_GB` | 2 | A recording won't start with less free space than this, and stops if the disk gets close to full. |
| `KEY_FILE` | `data/.data.key` (Docker: `/app/keys/data.key`, its own volume) | The key that seals the provider login in the data files (AES-256-GCM). Made on first start. Keep it apart from the data: a copy of the data alone doesn't open the login. Lost: the proxy keeps the sealed file aside (`settings.json.locked-…`) and starts without saved logins; add the login again. |
| `DATA_KEY` | (none) | Instead of a key file: the key itself, 64 hex characters (`openssl rand -hex 32`). |
| `SOUND_FIX` | `off` | `auto`: channels with Dolby Digital sound (most NBC locals) get their sound converted to stereo AAC with ffmpeg, so Chrome and Edge play it. Only the sound is converted (the picture is copied), only for those channels, and only for browsers that can't play Dolby Digital themselves (Safari keeps it). Needs `ffmpeg` (the Docker image has it); without it those channels play as with `off`. Each converted stream uses about 2 % of one core and 55 MB, and the channel takes about 0.2 s longer to start. Settings → Admin says whether it is working. |
| `TUNER_PORT` | (none) | Turns on the [Plex tuner](plex.md) on this port (5004 is usual). Empty: no tuner. In Docker, also uncomment the `127.0.0.1:5004:5004` ports line. |
| `TUNER_HOST` | same as `HOST` | Where the Plex tuner listens. It only answers requests addressed to `127.0.0.1`, `localhost` or `[::1]`, and only from this machine: loopback, or in Docker the host through the published port. |
| `TUNER_CLIENTS` | empty | More addresses allowed to use the Plex tuner, comma separated. Needed only if Plex reaches the tuner from another address (the refused address is in the log). |
| `SHARE_STREAMS` | `on` | Screens and recordings on the same channel (MPEG-TS) read one connection to the provider, counted as one stream. `off`: each opens its own, as before. |

Without a PIN the proxy only works on this PC (`HOST=127.0.0.1`, the default for START.bat).
In Docker it listens on the network, so it needs a PIN, and `docker-compose.yml` only opens the
port to the server itself. Put HTTPS in front (a reverse proxy such as Caddy or Traefik) and set `TRUST_PROXY=1`,
since the PIN travels in plain HTTP otherwise.

Favourites, home city, hidden categories, recent channels and category order are shared through
the proxy (see [Shared settings](channels-and-guide.md#live-now-clean-up-and-shared-settings)). Saved profiles and the cached channel list are kept in each
browser; saved profiles are shared too, but only when a `PIN` is set, and then every browser gets stand-ins for the username and password (see [Security](security.md)).

## PIN and admin access

| Situation | Who gets in | Who is an admin |
|---|---|---|
| No `PIN` (`HOST=127.0.0.1`) | Only this PC | Every browser |
| `PIN`, no `ADMIN_PIN` | Browsers that entered the house PIN | Every signed-in browser |
| `PIN` and `ADMIN_PIN` | Browsers that entered the house PIN | A browser that entered `ADMIN_PIN` (Settings → Administration), or picked a profile marked Admin with its PIN, for `ADMIN_MINUTES` (60) |
| `SIGNIN_HEADER` behind your sign-in | People your sign-in lets through (no house PIN page) | As above |

- Admins manage the saved logins, streams allowed, profiles, the recordings storage limit, the Plex tuner and uploads,
  and see **Who's watching**. Everyone else gets the same player without those parts.
- Wrong PINs (house, admin or profile) count toward a lockout per address: 5 wrong → 10 minutes, longer each time
  that day. See [Security](security.md).
- Profiles can have their own PINs (4 to 20 characters with no spaces; 6 or more for an admin profile): see [Viewing profiles](profiles.md).
- The PINs live in `.env` (Docker) or the environment. Never commit `.env`.

## Limits worth knowing

- **Streams:** set **Streams allowed** per login in Settings → TV service to your plan's number. `MAX_STREAMS` is
  only the default for logins without one. See [Streams](stream-management.md).
- **Memory:** in Docker, Node gets 320 MB (`NODE_OPTIONS` in the Dockerfile) inside a 512 MB container. A large XMLTV
  guide (100+ MB) fits.
- **Disk:** recordings and the rewind copy use `RECORD_DIR`, about 2–4 GB per hour of HD. The rewind keeps at most
  30 minutes (8 GB) per channel being watched.
- **Browsers:** see [Compatibility](compatibility.md) for what each browser can play.
