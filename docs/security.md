# Security
- Only the player page served by the proxy can use it; other websites are refused.
- It won't fetch private / local network addresses unless `ALLOW_PRIVATE=1`.
- Usernames, passwords and CDN tokens are masked in the log and the crash log.
- No Referer is sent, and other sites can't frame the player.
- Channel logos come through the proxy (`/logo`), so screens never contact the logo hosts, and `http://` logos also work on the HTTPS address (browsers block plain-http images on secure pages). Each browser keeps a logo for a day. It passes on images only (PNG, JPEG, GIF, WebP, AVIF, ICO, BMP, SVG up to 1 MB), only to signed-in browsers, and SVG logos can't run script.
- The player page has a content security policy: its code and libraries come only from the proxy (nothing from a CDN), and it may only talk to the proxy. Its fonts come from the proxy too (`vendor/fonts/`), and so do logos, so opening the player contacts nobody but the proxy. The policy names no outside host at all. Only the page's own script may run (the proxy allows it by its SHA-256 fingerprint); any other inline script or `onclick=` handler is blocked, so a stray piece of HTML can't run code. Buttons use `data-click="…"` actions instead.
- Without a PIN it only answers to `localhost` / `127.0.0.1`, so a website can't reach it by pointing its own name at your PC ("DNS rebinding").
- PIN (`PIN=...`): each browser gets its own random sign-in (cookie HttpOnly, SameSite=Strict, and behind HTTPS Secure with a `__Host-` name, so no other site under the same domain can set it). It gets a new one when it picks a profile, unlocks admin or opens a kid's screen. Only hashes are kept, in `data/sessions.json`. Wrong PINs: 5 from one address → a 10-minute wait, 30 the next time that day, then 90… (up to a day); profile PINs the same per profile (from 5 minutes). A browser stays signed in for 90 days, but **admin rights last an hour** after a PIN (the admin PIN, or an admin profile's own PIN when it's picked): then **Settings → Unlock admin settings** asks for that PIN again. Admin rights (`ADMIN_PIN`) are a flag on that browser's sign-in; only admins can open Who's watching. Requests from other sites, including other apps on the same domain, are refused.
- **The provider login is sealed on disk**: in `settings.json` (and its backup) and in `recordings.json` (each recording's and series' channel and guide links) it's encrypted with the data key (see `KEY_FILE`); stream limits keep a hash of the username. Files from before are sealed on the first start. Every file in `data/` is owner-only (0600).
- **The provider login stays on the proxy**: every screen, admins too, gets stand-ins (`cbu…`/`cbp…`) in its saved logins, channel links and account info (also for an M3U link or uploaded playlist whose links carry a username and password), so no browser keeps the real login (Settings shows a hint like `se•••r`). An admin's changes to a saved login (name, streams allowed) keep the real login; a new login is typed in once and then replaced by stand-ins. The proxy puts the real username and password back only in links to that login's own provider host (a link to any other server keeps the stand-ins; HLS pieces a provider playlist put on another host, such as a CDN, are looked up exactly as they were handed out). A screen that kept the real one from before replaces it (and its saved channel lists) the next time it loads.
- **Only what the proxy handed out is relayed**: a stream request that isn't a channel (`max=` missing) must be a piece of an HLS playlist the proxy served, for the same playback. So nothing can be fetched past the stream count, and a kid's allowed channel can't open another. A relayed file is always sent as video (never as a page or script), and every answer except the player and sign-in pages carries `Content-Security-Policy: sandbox`.
- **Each playback and rewind copy belongs to the browser that started it** (with a PIN): another signed-in browser that learns its id can't join, read, release or end it.
- **Memory**: channel lists pass through line by line (never held whole), also the one a kid's profile is checked against; account info and other outside fetches go 4 at a time per screen and 8 in all (more wait their turn), and text held whole has a 64 MB budget. Profile PINs are checked off the main thread, two at a time, so a burst of tries doesn't stall what's playing.
- **Logs** keep only the last part of a link's path (`http://host/…/123.ts`), whatever form the provider's links take.
- Shared settings are saved safely: a damaged `settings.json` is kept aside and `settings.json.bak` is used.
- With a `PIN`, browsers keep saved logins only as stand-ins. Without a PIN (this PC only), saved logins aren't shared through the proxy and stay in this browser's storage as typed (plain text, like most IPTV apps): don't run it without a PIN on a computer others use.

## Exposing it safely

- **On this PC only** (no PIN) it answers just to `localhost`. That is the safest setup.
- **On your network**, the house PIN protects it. Use HTTPS (a reverse proxy) so that the PIN and the sign-in cookie
  don't cross the network in plain text, and set `TRUST_PROXY=1` with an exact `TRUSTED_PROXIES`, so lockouts count
  each visitor rather than the reverse proxy. See [Installation](installation.md#behind-an-https-reverse-proxy).
- **From the internet**, prefer a VPN to your home network. If you publish it, put a real sign-in (for example Google
  through oauth2-proxy) in front of **every** route, and use `SIGNIN_HEADER` only when no route can bypass that sign-in.
- Keep `ALLOW_PRIVATE=0` unless your provider is on your own network.
- The Plex tuner has no sign-in of its own: publish its port on `127.0.0.1` only.
- The data folder holds sessions and the sealed login. Keep it private, and keep the data key apart from its backups
  ([Backup and restore](backup-and-restore.md)).

## Reporting a problem

Please report security problems privately to the repository owner, not in a public issue.
