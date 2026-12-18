# Installation

CRUMBELTON is one Node.js process (the proxy) that serves the player page to every browser. Choose where it runs:

| Setup | Who can use it | Sign-in | Best for |
|---|---|---|---|
| [This PC only](#this-pc-only-windows-macos-linux) | The PC it runs on | None | Trying it out |
| [Your home network](#your-home-network) | Any device on your network | House PIN | A home server, plain HTTP |
| [HTTPS reverse proxy](#behind-an-https-reverse-proxy) | Your network, or further through your reverse proxy | House PIN (or your own single sign-on) | Everyday use |

## What you need

- **An IPTV subscription**: either an **Xtream Codes** login (server address, username and password, which also gives the TV
  guide), an **M3U playlist** link, or an **M3U playlist file** your provider gave you. CRUMBELTON supplies no channels.
- **Node.js 22** or newer (to run it on a PC), **or Docker** with Compose (to run it on a home server). Nothing else to install: the
  proxy uses no npm packages.
- A recent **Chrome, Edge, Firefox or Safari** on each screen (see [Compatibility](compatibility.md)).
- Optional: **ffmpeg** for channels with Dolby Digital sound (the Docker image includes it). See [ffmpeg](#ffmpeg-dolby-digital-sound).
- Disk space for recordings and the 30-minute rewind: about 2–4 GB per hour of HD.

## This PC only (Windows, macOS, Linux)

1. Download the folder (or `git clone` it).
2. **Windows:** double-click **START.bat**. It checks that Node.js is there, starts the proxy, and starts it again
   if it ever exits with an error (noted in `data\restarts.log`). **macOS / Linux:** run `node server.js` in the folder.
3. Open **http://localhost:3000/player**.
4. With no login saved yet, the player opens **Settings → TV service**: add your Xtream Codes login or M3U playlist
   and click **Connect**. The [user guide](user-guide.md#your-first-visit) continues from there.

Only this PC can reach it: without a `PIN` the proxy listens on `127.0.0.1` and answers only to `localhost` (other
names for this PC can be listed in `ALLOWED_HOSTS`). Every browser on this PC is an admin, and there is no sign-in.

To use another port, set it before starting: `set PORT=3001` (Windows `cmd`), `$env:PORT=3001` (PowerShell) or
`PORT=3001 node server.js`.

## Your home network

### With Docker (recommended on a server)

```bash
git clone <this repository> crumbelton
cd crumbelton
cp .env.example .env          # set PIN (8+ characters) and, if you like, ADMIN_PIN (8+, different)
docker compose up -d --build
```

`docker-compose.yml` publishes the port on `127.0.0.1` only, so at first only the server itself can reach it. To open it
to your network, publish `"3000:3000"` instead (below), run `docker compose up -d` again and open
`http://<server>:3000/player`. The house PIN is then the only lock, and it travels in plain HTTP, so prefer HTTPS
(next section) if anyone else uses your network.

- The container runs locked down: not as root, no Linux capabilities, read-only except its volumes, at most 200
  processes, a 512 MB memory cap (Node keeps 320 MB for itself).
- Three volumes: `crumbelton-data` (settings, sessions, profiles, uploaded playlists: back it up),
  `crumbelton-recordings` (video, kept apart so backups of the data stay small) and `crumbelton-keys` (the key that
  encrypts the provider login on disk: back it up **separately**). See [Backup and restore](backup-and-restore.md).
- A health check calls `/health` every 30 seconds; `docker ps` shows `healthy`.
- Put settings other than the PINs in a `docker-compose.override.yml` next to `docker-compose.yml`. Compose reads it by
  itself, and your changes survive updates:

  ```yaml
  services:
    crumbelton:
      ports: !override
        - "3000:3000"
      environment:
        SOUND_FIX: auto
        MAX_STREAMS: 2
  ```

  `!override` replaces the ports list instead of adding to it (Docker Compose 2.24 or newer).

### Without Docker

Set a PIN and listen on every address. For example, in PowerShell:

```powershell
$env:PIN = 'a-long-house-pin'
$env:HOST = '0.0.0.0'
node server.js
```

Setting `PIN` alone is not enough: `HOST` stays `127.0.0.1`, and other devices can't connect. Allow the port through
the PC's firewall. START.bat uses whatever `PIN` and `HOST` are set where it starts.

### The proxy refuses to start on the network when…

On any `HOST` other than `127.0.0.1`, `localhost` or `::1`, it stops with `NOT STARTED: HOST is … but …` if:

- there is no `PIN`, the PIN is still `change-me`, or it is shorter than 8 characters;
- `ADMIN_PIN` is set but shorter than 8 characters, or the same as `PIN`;
- `TRUST_PROXY=1` is set without `TRUSTED_PROXIES`.

On any `HOST` it also refuses `SOUND_FIX` other than `off`/`auto`, `SHARE_STREAMS` other than `on`/`off`, and a
`SIGNIN_HEADER` without `TRUST_PROXY=1`, `TRUSTED_PROXIES` and a `PIN`. It also stops if the data key can't be used
(see [Backup and restore](backup-and-restore.md)).

## Behind an HTTPS reverse proxy

Put a reverse proxy (Traefik, Caddy, nginx…) in front for HTTPS. Then:

1. Keep the proxy's port closed to everything but the reverse proxy (the default `127.0.0.1:3000` publish, or a
   shared Docker network with no published port).
2. Set `TRUST_PROXY=1` and **`TRUSTED_PROXIES`** to the reverse proxy's address **as CRUMBELTON sees it**, or its
   container name (looked up every minute). These are exact addresses, not ranges. Only that address may tell
   CRUMBELTON who the visitor is (`X-Forwarded-For`) and that the connection is HTTPS (`X-Forwarded-Proto`). The
   sign-in cookie is then `Secure`, with a `__Host-` name.
3. Keep the `PIN`: the reverse proxy adds HTTPS, not a sign-in.

**Traefik on the same Docker network** (the setup in everyday use). In `docker-compose.override.yml`:

```yaml
services:
  crumbelton:
    ports: !reset []
    networks: [proxy]
    environment:
      TRUST_PROXY: 1
      TRUSTED_PROXIES: traefik        # Traefik's container name
networks:
  proxy:
    external: true
```

Then route your host name to the `crumbelton` service on port 3000 in Traefik.

**Caddy on the same host, CRUMBELTON in Docker** (expected to work, not tested). Caddy reaches the published
`127.0.0.1:3000`, but the container sees the Docker network's gateway address, not `127.0.0.1`. Find it with
`docker network inspect <folder>_default` (`Gateway`, often `172.x.0.1`) and put that in `TRUSTED_PROXIES`.
A Caddyfile:

```
tv.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**Caddy or nginx with CRUMBELTON running directly on the same host** (no Docker): keep `HOST=127.0.0.1`, and set a `PIN`,
`TRUST_PROXY=1` and `TRUSTED_PROXIES=127.0.0.1`.

**Don't use a Cloudflare Tunnel.** Its terms bar mostly-video traffic.

**Reaching it from outside your home.** A VPN (WireGuard, Tailscale) to your home network is the simplest safe choice.
If you open it to the internet instead, put a real sign-in in front (for example Google through oauth2-proxy) on
**every** route to CRUMBELTON. With `SIGNIN_HEADER` (see [Configuration](configuration.md)), people signed in there skip
the house PIN page. A route without that sign-in would let anyone send the header.

### Recordings, rewind and the Plex tuner

- Recordings and the 30-minute rewind go to `RECORD_DIR`. A recording won't start with less than
  `RECORD_MIN_FREE_GB` (2) free, and stops if the disk gets close to full.
- The Plex tuner is off until `TUNER_PORT` is set. In Docker, also uncomment the `127.0.0.1:5004:5004` ports line.
  It is only for Plex on the same server. See [Plex tuner](plex.md).

## ffmpeg (Dolby Digital sound)

Some channels (most US NBC locals) send Dolby Digital (AC-3) sound, which Chrome and Edge can't play in a web page.
With `SOUND_FIX=auto` the proxy converts just the sound to stereo AAC with ffmpeg, for browsers that need it.

- **Docker:** the image includes ffmpeg. Set `SOUND_FIX: auto` in the override.
- **PC:** install ffmpeg so that `ffmpeg` runs from a terminal (it must be on the `PATH`), then set `SOUND_FIX=auto`.
- Without ffmpeg (or with `SOUND_FIX=off`, the default), those channels play their picture without sound, with a notice.
  **Settings → Admin** says whether the conversion is working.

## Updating

See [Updating](updating.md). In short: get the new version, then `docker compose up -d --build` (Docker) or restart
`START.bat` / `node server.js`. Your data stays in the volumes or in `data/`.
