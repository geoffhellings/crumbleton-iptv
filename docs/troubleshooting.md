# Troubleshooting
- **Proxy offline on the login screen**: START.bat (or the container) isn't running, or a firewall blocks the port.
- **Port already in use**: set another port, e.g. `set PORT=3001` before `node server.js`, or change the left side of `ports:` in docker-compose.yml.
- **"Provider returned HTTP 500 / 404"**: that channel isn't live right now (common for event channels).
- **"NOT STARTED: … no PIN is set"** (or "change-me", or "shorter than 8 characters"): set a real `PIN` in `docker-compose.yml`, or use `HOST=127.0.0.1` for this PC only.
- **"This proxy has no PIN, so it only answers on localhost"**: open it as http://localhost:3000/player, or set a `PIN` to use it from other devices.
- **"Stream limit: all N streams are in use"**: another screen is watching. Stop one, or raise "Streams allowed" if your plan changed.
- **Guide grid says "No guide info"**: the provider has no guide for that channel. Event channels show their event from the name instead.
- **Opening player.html directly from disk doesn't work**: always use the `/player` address.

## Installation and network

- **Other devices can't connect**: without Docker, a PIN alone isn't enough: also set `HOST=0.0.0.0` and allow the
  port through the firewall. In Docker, the default ports line publishes on `127.0.0.1` only: see
  [Installation](installation.md#your-home-network).
- **"NOT STARTED: HOST is … but …"**: the message says which setting is missing or too weak. The full list is in
  [Installation](installation.md#the-proxy-refuses-to-start-on-the-network-when).
- **"NOT STARTED: the data key can’t be used"**: `DATA_KEY` is malformed, or the key file can't be read. See
  [Backup and restore](backup-and-restore.md).
- **Behind a reverse proxy, everyone is locked out after a few wrong PINs**, or the sign-in cookie isn't kept over
  HTTPS: `TRUST_PROXY=1` is missing, or `TRUSTED_PROXIES` doesn't match the address CRUMBELTON sees the reverse proxy
  at. All visitors then look like one address. Check [Installation](installation.md#behind-an-https-reverse-proxy).
- **The container isn't `healthy`**: `docker logs crumbelton` shows why. A `NOT STARTED` line means a setting
  above.
- **A channel plays without sound** and the player says the browser can't play its sound: it's Dolby Digital. Set
  `SOUND_FIX=auto` with ffmpeg installed ([Installation](installation.md#ffmpeg-dolby-digital-sound)), or watch it in Safari.

## If the proxy stops

START.bat restarts the proxy by itself if it ever exits with an error, and notes it in `data\restarts.log`. Unexpected errors are written to `data\crash.log` while the proxy keeps running.
