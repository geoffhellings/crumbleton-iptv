# CRUMBELTON v10: assessment of the independent review

Lead engineer's response to `CRUMBELTON_Claude_Technical_Handover.md`. 2026-12-13, against `main` @ `72271e3`.
This was a static review: I read `server.js` in full, did a targeted read of `player.html`, and read the config files.
Nothing in the app was changed. The proxy was not restarted, no streams were played, and no secrets were printed.

**Owner decisions (2026-12-13).** Plan approved, including restarts for steps 4 and 5. The zip has been
deleted. The provider password will not be rotated for now, so step 3 (P0-A) is deferred; P1-H remains the
long-term fix. A `CHANGELOG.md` is kept from now on. The disagreements below are accepted for the project
as it stands today.

**Plain-English summary.** The review is accurate and well grounded. Nearly every finding is real.
Where I disagree, it is about *how much* machinery to build: several proposals are right for a public
multi-user product but are overkill for a household app. I found eight issues the review missed. Two of
them matter today, on this PC, not just after Docker.

---

## 1. Urgent: issues outside the code

| # | Finding | Status |
|---|---|---|
| **X-1** | `crumbleton.zip` (in this folder, untracked) contains `data/settings.json`. Its *Recent* list has 25 channel URLs in the shape `/<prefix>/<user>/<pass>/<id>`, and the same login pair appears in every one. **This archive was uploaded to ChatGPT, so your provider login has left your machine.** | Confirmed (checked by counting URL segments; no values printed) |
| **X-2** | `.gitignore` does not exclude `*.zip`. A `git add -A` would commit the zip, and with it your credentials, to GitHub. | Confirmed |
| **X-3** | Favourites and Recent are keyed by the full channel URL (`chKey(ch) { return ch.url; }`). **If you change your provider password, every favourite and recent entry is orphaned.** | Confirmed. This changes how a password rotation must be done (see roadmap item P0-A). |

Recommendation: rotate the provider password (only you can do this). Then delete the zip or move it out
of the repo, and add `*.zip` to `.gitignore`. Do the rotation *together with* the favourites re-key
migration (P0-A), or your favourites disappear. When you send code for review next time, use
`git archive HEAD -o crumbelton-src.zip`. It contains only committed files, never `data/`.

---

## 2. Finding-by-finding validation

Legend: ✅ agree · ◐ partially agree · ✖ disagree. Line numbers refer to the current `server.js`.

### Security

| ID | Reviewer claim | Verified? | Verdict and reasoning |
|---|---|---|---|
| SEC-01a | `settingsForClient` (399) hides profiles without a PIN but not favs/recent, which contain credential URLs | ✅ Confirmed. Recent holds full URLs; favs do too once populated (keyed by URL). | ✅ Agree on the *risk*. The fix is containment, not a redesign: with no PIN, only loopback may reach the proxy (enforced, see NEW-1), and a non-loopback bind requires a PIN. Authenticated users already know the credentials. |
| SEC-01b | Archive includes `data/settings.json` | ✅ Confirmed | ✅ See X-1. |
| SEC-01c | Credentials visible in `/stream?url=…`, HLS rewrites, browser history and devtools | ✅ Confirmed | ◐ Real, but by design: the browser holds the Xtream login (it calls `player_api.php` through `/fetch`). Hiding credentials from *your own* browser only matters in a multi-user or public release. These are `fetch()`/media requests, not navigations, so they do not enter browser history. |
| SEC-01d | Full server-side provider registry with opaque channel IDs, encrypted credential store, migration | n/a (proposal) | ◐ The right end state *for a public release*, and the largest change on the list: login, category/API fetches, guide URL and playback all move server-side. **P2, gated on deciding to go public.** A smaller step (P1-H) removes credentials from saved settings without the registry. |
| SEC-01e | Redaction covers only some formats; crash log writes raw stacks | ✅ Confirmed. `redact()` masks `username=/password=` and `/live|stream|movie|series|timeshift/u/p/`. I checked it against your provider's real URL shape: it **does** mask the login. `[REDIRECT]` URLs and `token=`-style CDN URLs are not masked. `logCrash` skips `redact()`. | ✅ Agree, small fix: run crash lines through `redact()` and mask `token|auth|key=` query values. |
| SEC-02a | `authToken` (197) is a deterministic HMAC shared by all browsers; logout doesn't revoke | ✅ Confirmed | ✅ Agree, and it's worse than stated: the token is `HMAC(PIN, constant)`. Anyone who gets one cookie can brute-force a numeric PIN offline in milliseconds. Replace it with random 256-bit session tokens stored server-side (hash only), revoked on logout. |
| SEC-02b | Compose ships `PIN: "change-me"` and `MAX_STREAMS: 0`; a non-loopback bind without a PIN only warns | ✅ Confirmed (640–642) | ✅ Agree: refuse to start on a non-loopback `HOST` with an empty PIN, `change-me`, or a PIN shorter than about 8 characters. Loopback stays as it is. |
| SEC-02c | Failure tracking is per socket IP and unbounded | ✅ Confirmed (209–222) | ✅ Agree, plus a consequence the review missed: **behind Caddy or a Cloudflare Tunnel every client is `127.0.0.1`**, so one attacker locks *you* out. Need: `TRUST_PROXY` to read `X-Forwarded-For` only from a configured upstream, a global attempt ceiling, and a bounded map. |
| SEC-02d | `getCookie` `decodeURIComponent` can throw | ✅ Confirmed (200) | ✅ Agree, with a correction: the throw is caught by the global `uncaughtException` handler, so the request **hangs** (it doesn't crash). Fix with a try/catch, and wrap the request handler so any throw returns a 500. |
| SEC-02e | Hash the PIN with scrypt/Argon2 | — | ✖ Disagree. The PIN comes from an environment variable in plaintext, so hashing it in memory protects nothing. The comparison is already constant-time (263–265). Hash the *session tokens* instead (SEC-02a). |
| SEC-02f | CSRF tokens on mutations; POST logout | ◐ | ◐ Mostly unnecessary: the cookie is `SameSite=Strict` and every POST passes `isCrossSite()`. Changing `/logout` to POST is trivial and worth doing (today a cross-site link can sign you out, which is only a nuisance). Skip CSRF tokens. |
| SEC-03 | SSRF: good DNS-pinned checks, but arbitrary public URLs and ports are accepted; IPv6 gaps | ✅ Confirmed. `safeLookup` is passed as `lookup`, so validation *is* pinned to the address actually connected, and every redirect hop is re-checked. Good. Gaps: IPv4-compatible `::a.b.c.d`, NAT64 `64:ff9b::/96` and `198.18/15` are not blocked. | ◐ Close the classification gaps (S). An outbound host allowlist is valuable for public release but would break first-time sign-in to a new provider unless designed carefully. Make it an **optional `ALLOWED_HOSTS` env var**, off by default. The open relay is reachable only by authenticated users once P0 lands. |
| SEC-04a | Vendor hls.js and mpegts.js locally; self-host fonts | ✅ Loaded from cdnjs/jsdelivr with no SRI (lines 18–19). hls.js 1.4.12 is old. | ✅ Agree: vendor both (pinned, with license files). Fonts: optional (P2). |
| SEC-04b | Audit `innerHTML` with provider data | Spot-checked 22 sites | ◐ The code is already disciplined: channel names, groups, titles, guide text and logos go through `esc()`, and toasts use `textContent`. I found no exploitable path. Logos in `<img src>` cannot run script. A full audit is still worth one pass (S). |
| SEC-04c | CSP, Referrer-Policy | ✅ None set | ◐ The many inline `onclick=` handlers rule out a strict CSP without a refactor. Still useful now: `Referrer-Policy: no-referrer` (stops the proxy origin leaking to logo hosts), `frame-ancestors 'none'`, and a `connect-src 'self'` CSP in report-only mode. |

### Reliability

| ID | Reviewer claim | Verified? | Verdict |
|---|---|---|---|
| REL-01 | The client sends `max`; only requests with `max` are counted; HLS bypasses accounting | ✅ Confirmed. For an `.m3u8` channel the counted response is the *manifest*, which ends in under a second. **HLS channels are effectively never counted.** MPEG-TS (your provider's main format) is counted correctly. | ✅ Agree on the fix direction, but simpler: a lease per playback (a session ID in the URL, refreshed by every manifest/segment request, expiring after about 20 s). Skip queues and "provider-reported connections". Trusting the client's `max` is fine while every client is you. |
| REL-02a | Pending upstream requests aren't cancelled when the client leaves | ✅ Confirmed (567–572). If the viewer leaves before the provider answers, the upstream request runs until response or the 20 s timeout. | ✅ Agree (S). This matters for your 2-stream limit: the leaked connection can briefly hold a provider slot during fast channel switching. |
| REL-02b | HLS manifest body is unbounded with no error path | ✅ Confirmed (585–603) | ✅ Agree (S): cap at 2 MB and answer 502 on error. |
| REL-02c | `fetchRemote` can call `onError` twice | ✅ Confirmed (timeout → `destroy()` → `error`) | ◐ Real but harmless today: every caller checks `headersSent`. Fix in passing with a once-guard. |
| REL-02d | Use `pipeline`, Range/206, keys, byte ranges | — | ◐ `remote.pipe(res)` already applies backpressure, and close/error are handled both ways. Range/206 matters only for VOD, which isn't a feature. Low value. |
| REL-03a | EPG plain object keyed by channel ID; prototype keys | ✅ Confirmed, **and worse than stated**: a channel ID of `__proto__` throws inside the `data` handler. The promise never settles, and `epgCache` keeps the pending entry forever, so `/epg` for that URL **hangs until restart**. | ✅ Agree (S): `Object.create(null)`, a try/catch that rejects, and a timeout on pending entries. |
| REL-03b | Replace the regex parser with a maintained XML library; disable DTD/external entities | — | ✖ Disagree. It breaks the zero-dependency rule. XXE doesn't apply because the regex parser never processes a DTD (it decodes only the five built-in entities and numeric references). The streaming regex has worked on 100 MB+ provider files. |
| REL-03c | LRU/TTL with a global byte budget | ✅ The cache is unbounded by entry count | ◐ In practice there is one provider, so one or two entries. A hard cap of about 4 entries is enough. |
| REL-04 | Settings written in place, last-write-wins on client time, weak validation, silent load failure | ✅ All confirmed (398, 408–413, 432). **Consequence:** an interrupted write leaves truncated JSON; the next start silently loads `{}`, and the next save overwrites the file, so **every synced setting is lost.** | ✅ Short-term fix agreed: write a temp file, rename, fall back to in-place on OneDrive `EPERM`, keep `settings.bak`, quarantine a corrupt file instead of resetting it, clamp `t` to server time, type-check values. ✖ SQLite: not justified for a 2 KB document. |
| REL-05 | Exit on `uncaughtException` instead of continuing | ✅ Behaviour confirmed | ◐ Partly disagree. You asked for crash protection because restarts cut off what you're watching, and state here is small. Better: keep serving, but exit (and let START.bat or Docker restart) if there are more than 5 crashes in 10 minutes. Add SIGTERM handling for a clean Docker stop. |

### Architecture, tests, operations, product

| Area | Verdict |
|---|---|
| Keep vanilla JS and Node, no frameworks | ✅ Strongly agree. |
| Backend split into `server/*.js` (10 modules) | ◐ Split only when tests need it: extract `security`, `epg`, `settings` and `streams` (about 4 files). Ten modules for 660 lines is fragmentation. |
| Frontend split into `public/js/*` (8 modules) | ✖ Not now. High regression risk across 3,900 lines with no test baseline, and little user value. Revisit after a browser smoke test exists. Consolidating the versioned CSS override blocks is a separate, later job. |
| `node:test` and a synthetic provider | ✅ Agree, and it's the key enabler. It needs one tiny change: `server.js` exports its functions and only listens when run directly. |
| Playwright, lint/format, container and secret scanning in CI | ◐ A GitHub Action running syntax checks and `node --test` is cheap (P1). Playwright and scanners: P2. |
| Docker hardening | ✅ Agree, cheap: bind `127.0.0.1:3000:3000` behind Caddy/tunnel, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, `.env.example`. |
| Prometheus metrics, admin dashboard | ◐ P2. The existing Stream panel already covers diagnostics for one household. |
| Shared upstream fan-out relay | ✖ Out of scope. Provider-terms risk, and complex. |
| Multiview, multi-provider failover, household profiles, DVR | P2 or parked. Multiview with a 2-stream account is of limited use. |
| Seven new docs and ADRs | ◐ Mostly unnecessary. Keep `CLAUDE.md` and `README.md`. **Add `CHANGELOG.md` now (owner request):** one entry per committed change, grouped by version, plain language, with a "needs restart" flag. Add `SECURITY.md` at public release. Skip the rest. |
| Version reconciliation | ✅ Agree (trivial): the `server.js` header and a player comment still say v7, and `package.json` says 1.0.0. |

---

## 3. What the review missed

| # | Finding | Why it matters | Priority |
|---|---|---|---|
| **NEW-1** | **DNS rebinding in no-PIN mode.** `isCrossSite()` compares `Origin` with the request's own `Host`. A malicious page whose domain re-resolves to `127.0.0.1` sends `Host: evil.example:3000` and `Origin: evil.example:3000`, so the check passes. The page can then read `GET /settings` (Recent, with full credential URLs) and use `/fetch` as a relay. **This applies to your current PC setup**, which has no PIN. | Attack from any website you visit in Chrome | **P0** (S). With no PIN, accept only `Host` = `localhost`, `127.0.0.1` or `[::1]` (plus an optional `ALLOWED_HOSTS`). With a PIN, rebinding gets no cookie, so nothing changes there. |
| NEW-2 | Session cookie = HMAC(PIN): a stolen cookie reveals the PIN offline | Covered under SEC-02a | P0 |
| NEW-3 | Behind a tunnel, the per-IP lockout locks out every user | Covered under SEC-02c | P0 |
| NEW-4 | EPG `__proto__` or parse throw leaves `/epg` hung until restart | Covered under REL-03a | P1 |
| NEW-5 | A corrupt `settings.json` silently resets, then gets overwritten | Covered under REL-04 | P1 |
| NEW-6 | Favourites and Recent are keyed by credential URL, so a password change orphans them | Blocks a clean password rotation; also why credentials end up in the settings file | P0-A (migration), P1-H (permanent fix) |
| NEW-7 | `*.zip` not in `.gitignore`; the zip with credentials sits in the repo folder | Accidental credential commit | P0 (trivial) |
| NEW-8 | Logos load directly from provider hosts in the browser. Behind HTTPS, `http://` logos become mixed content (auto-upgraded or blocked), and the Referer leaks the proxy origin | Broken logos after the Docker/HTTPS move (the existing fallback tile hides it) | P2. `Referrer-Policy` now; an optional `/logo` proxy later. |

---

## 4. Consolidated roadmap

Effort: **S** = under 2 h, **M** = half a day, **L** = 1–3 days. Risk = regression risk to existing behaviour.
"Restart" = needs a proxy restart (cuts off viewing; I'll ask first).

### P0: do now, or before the proxy is reachable from anything but this PC

| ID | Change | Files | Effort | Risk | Depends on | Restart |
|---|---|---|---|---|---|---|
| P0-0 | Repo hygiene: add `*.zip` to `.gitignore`, move or delete the zip (your call), decide where review docs live. **Start `CHANGELOG.md`** (v10 baseline, the README fix, an "Unreleased" section) and add a `CLAUDE.md` rule: every commit updates it | `.gitignore`, `CHANGELOG.md`, `CLAUDE.md` | S | none | — | no |
| P0-A | **Rotate the provider password** (you), plus a one-off migration that rewrites favourites/recent keys from the old login to the new one | `player.html` (profile edit → migrate keys) | M | low–med | P0-0 | no |
| P0-1 | Host-header allowlist in no-PIN mode (NEW-1) | `server.js` | S | low (LAN-by-IP access already requires a PIN) | — | yes |
| P0-2 | Safe cookie parsing; wrap the request handler so throws return 500 instead of hanging | `server.js` | S | very low | — | yes |
| P0-3 | Startup gate: a non-loopback `HOST` needs a PIN that isn't `change-me` and is ≥ 8 characters; compose binds `127.0.0.1:3000` | `server.js`, `docker-compose.yml`, README | S | low (affects Docker only, not yet deployed) | — | yes |
| P0-4 | Random session tokens (hashed, stored in `data/sessions.json` so restarts don't sign everyone out), revoke on logout, POST logout, `Secure` behind HTTPS | `server.js`, `player.html` (logout button) | M | medium: everyone signs in once more | P0-2 | yes |
| P0-5 | Login throttling: `TRUST_PROXY`, global attempt ceiling, bounded and expiring map | `server.js` | S | low | P0-4 | yes |

**Gate for Docker/HTTPS deployment:** P0-1 to P0-5 done and tested with the synthetic provider (P1-A).

### P1: reliability and the test baseline (next release)

| ID | Change | Effort | Risk | Restart |
|---|---|---|---|---|
| P1-A | Test harness: `server.js` exports internals and listens only when run directly; `tests/` with `node:test` and a fake provider (M3U, XMLTV, HLS, TS bytes); no live provider | M | very low | (on next restart) |
| P1-B | Settings durability: atomic write with OneDrive fallback, `.bak`, corrupt-file quarantine, clamp `t`, type checks | S | low | yes |
| P1-C | EPG: null-prototype map, rejects on throw, pending-entry timeout, cache cap of 4 | S | low | yes |
| P1-D | Stream lifecycle: abort pending upstream on client close, once-guard `onError`, HLS manifest 2 MB cap and error path | S | low–med (touches playback; test on KMGH/KUSA) | yes |
| P1-E | HLS stream accounting with lease IDs | M | medium (playback path) | yes + page |
| P1-F | Vendor hls.js and mpegts.js (same versions first, upgrade later as a separate change); `Referrer-Policy`, `frame-ancestors`, CSP report-only | S | low–med | yes + page |
| P1-G | Redaction: crash log through `redact()`, mask `token/auth/key` query values; crash-loop escalation (exit after 5 crashes in 10 min); SIGTERM | S | low | yes |
| P1-H | Store favourites/recent by `host + stream id`, not full URL, with an automatic one-time migration. Credentials leave `settings.json` (except PIN-synced profiles), and future password changes no longer orphan favourites | M | medium (sync and favourites) | yes + page |
| P1-I | SSRF classification gaps (IPv4-compatible, NAT64, `198.18/15`); optional `ALLOWED_HOSTS` | S | low | yes |
| P1-J | Docker hardening (`read_only`, `cap_drop`, `no-new-privileges`, `.env.example`), single version source | S | low | n/a |
| P1-K | Minimal CI: syntax checks and `node --test` on push | S | none | no |

### P2: only if or when wanted

Server-side provider registry with opaque IDs (only for a public release) · backend split into about 4 modules ·
frontend modularisation after a browser smoke test exists · channel-list virtualisation (measure first) ·
`/logo` proxy · Prometheus metrics and a small admin view · multiview · multi-provider failover · household
profiles · self-hosted fonts · Playwright and container/secret scanning · `SECURITY.md`/`CHANGELOG.md`
at public release. Reminders and "who's watching" remain ideas. Pause/rewind and DVR remain parked.

### Proposed releases

- **v11 (security containment):** P0-0 to P0-5 and P1-A. One restart.
- **v12 (reliability):** P1-B to P1-K. One or two restarts, playback verified on KMGH/KUSA.
- **Then:** Docker + Caddy/Cloudflare Tunnel + a real PIN, and testing on the TV and phone.
- **Public release** is a separate decision, and it would pull in the P2 provider registry.

---

## 5. Recommended first set of changes

In order, one commit each, all on `main` with git history as the rollback:

1. **P0-0, repo hygiene and `CHANGELOG.md`** (no app change, no restart). You rotate the provider password **after** step 3, not before.
2. **P1-A, test harness:** export internals and add `node --test` with the fake provider. This makes every later step verifiable without touching your account.
3. **P0-A, favourites re-key on login change** (page only, refresh): then rotating the password keeps favourites and history.
4. **P0-1 + P0-2 + P1-C + P1-B: "v11a server hardening"**, one batch so there is **one restart**. It also activates the pending mid-stream close fix. Each item has tests from step 2. Rollback: `git revert` and restart.
5. **P0-3 to P0-5, sessions and the startup gate:** the last P0 items, then the Docker/HTTPS work can start.

Each step: syntax check, `node --test`, a `CHANGELOG.md` entry, a short report of the files changed and the actual test output. Steps 4 and 5
need your OK for the restart and one short KMGH/KUSA playback check, stopped afterwards.
