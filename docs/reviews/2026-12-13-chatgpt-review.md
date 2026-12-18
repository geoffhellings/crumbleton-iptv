# CRUMBELTON v10 — Independent technical review and Claude implementation handover

## 1. Instructions to Claude

Act as a senior full-stack engineer, security engineer and SRE working under the direction of the project owner. Treat this document as an independent review and proposed backlog, not authorization to implement everything. Read the existing `CLAUDE.md`, README and current source first. The existing owner instructions take precedence. Verify each finding against the current branch, classify it as confirmed, resolved or not applicable, and propose a small, reversible implementation plan. Do not overwrite existing working features or undertake a wholesale rewrite. Ask for approval before destructive migrations, new dependencies, public exposure, or restarting the owner's running proxy. Use approximately 80% technical engineering English and 20% plain-language explanation in progress reports. Explain tradeoffs, test evidence and remaining risks. Do not claim a test passed unless executed.

### Owner constraints (from existing CLAUDE.md)
- Personal IPTV application, developed by the owner with Claude; Windows launcher now, Docker server deployment planned.
- Provider account permits two concurrent streams. Owner may be using one. Only test live playback on local ABC KMGH and NBC KUSA, never ESPN or event slots. Stop test streams promptly and allow provider slot release. Prefer synthetic fixtures for all automated tests.
- Ask before restarting the running proxy; HTML-only changes need a refresh, backend changes need restart. Never interrupt the owner's viewing without approval.
- Preserve saved player state. Use isolated browser/storage and test data directories; follow existing syncOn=false, in-memory lsSet/lsGet and autoplay suppression instructions when using owner's browser. Never type, print, repeat or commit provider credentials or stream URLs.
- Keep data/ private. Check git status before committing; no logs, backups or node_modules. Commit completed changes with descriptive messages. Update README and existing CLAUDE.md at session end.
- Pause/rewind is explicitly parked by the owner. Reminders and who's-watching are ideas, not approved requirements. Do not silently expand scope.

## 2. Executive assessment

The product has a strong personal-use foundation: a lightweight browser IPTV player plus centralized proxy, guide and synchronization service. Continue development rather than rewrite. Preserve low operational overhead, direct playback without mandatory transcoding, Windows and Docker support, and the current visual identity. The owner acts as product owner and technical decision maker; AI is an implementation aid. The most valuable next release is security and reliability, followed by modularity and automated tests, then differentiated features.

Previous qualitative review scores (subjective, not benchmarks): overall 7.8/10; features 9; technology 8.5; UX 8.5; Docker 9; performance design 7.5; documentation 9; security 5.5; maintainability 5.5; production readiness 6. These are directional judgments, not an audit certification.

## 3. Source baseline and architecture

Reviewed archive: crumbleton.zip, December 13 2026 local date. Product spelling in source is CRUMBELTON. `server.js` 661 lines / 29,329 bytes; `player.html` 3,948 lines / 200,907 bytes. Runtime VERSION=10; package.json=1.0.0; historical header version should be reconciled if stale. Existing CLAUDE.md already exists and should be extended, not replaced. Docker uses node:22-alpine, non-root node user, named data volume, healthcheck, restart unless-stopped. Backend uses Node built-ins only. Frontend loads HLS.js 1.4.12, MPEGTS.js 1.7.3 and Google Fonts externally. Manifest and icons are present; installation metadata does not establish full offline PWA support.

Architecture: browser (desktop/mobile/TV) -> HTML/CSS/vanilla JS player -> Node HTTP proxy -> Xtream/M3U/XMLTV provider. Browser handles demux/playback where codecs are supported; proxy relays MPEG-TS and HLS, rewrites HLS URIs, fetches playlists/JSON, caches EPG, manages PIN and settings. Shared JSON persists favourites, home, hidden categories, recent channels, sort and profiles (profiles sync only with PIN). Local browser storage and IndexedDB complement server state. Key routes: /player, /login, /logout, /health, /playlist, /fetch, /epg, /settings, /streams, /stream, /manifest.webmanifest, /icons/*.

Preserve strengths: advanced playback telemetry (resolution, FPS, codec, audio, bitrate, dropped frames, buffering, startup, reconnects); sports event parsing/live-now/category cleanup; cross-device favourites/history; freeze detection and recovery; keyboard/remote navigation, channel numbers, PiP, last-channel and layout modes; Docker/Windows deployment; guide grid and Now + Stream info panel. Do not regress these during refactoring. The existing notes report a mid-stream close fix awaiting restart; validate in isolation before deploying.

## 4. Security backlog (P0 before internet exposure)

### SEC-01: Credentials and trust boundaries — confirmed design issue
`settingsForClient` (server.js ~399) suppresses profiles when PIN absent but not favourites/recent entries containing credential-bearing URLs. Archive includes data/settings.json despite git/docker exclusions. /stream, /playlist, /fetch, /epg and /streams currently accept URL parameters; HLS rewrites expose upstream URLs in browser-visible paths. This risks leakage through browser history, developer tools, access logs, reverse proxies and settings synchronization. Redaction currently covers selected query keys and path patterns only, not every format. Crash logger writes raw stack/error data.
- Immediate containment: keep service local/private until fixed; require strong authentication for remote binding; exclude data and logs from release archives; do not distribute the uploaded ZIP publicly. Rotate provider credentials if exposed to unauthorized parties. Audit git history and deployment logs without printing secrets.
- Introduce server-side provider registry and stable opaque provider/channel IDs. Store credentials server-side with restrictive permissions, optional secret manager/encryption with separately managed key. Never return credentials in API payloads, HLS manifests, logs, errors or URLs. Use authenticated opaque resource references for segments/keys/maps and validate ownership/expiry. Migrate existing favourites/recent/profile references without losing data; backup privately and support rollback. Avoid raw URL cache keys in exported diagnostics.
- Acceptance: synthetic sentinel credentials absent from browser-visible responses, rewritten manifests, logs and release archives; unauthenticated sensitive routes reject access; migration preserves favourites/history.

### SEC-02: Authentication and sessions — confirmed
`authToken` (~197) is deterministic HMAC keyed by PIN, shared by all browsers. Cookie expiry is client-side; logout clears cookie but does not revoke copied token. Compose uses change-me and MAX_STREAMS=0; non-loopback without PIN only warns. Failure tracking is socket-IP based and unbounded across distinct IPs. `getCookie` decodeURIComponent can throw on malformed input.
- Require non-default strong password for non-loopback deployment; retain explicit loopback-only development mode. Use password hashing (scrypt with salt or reviewed Argon2 implementation), random high-entropy session tokens, server-side expiry/revocation, rotation on login and configurable idle/absolute TTL. Store token hashes. HttpOnly, SameSite and Secure under HTTPS; validate trusted reverse proxy configuration rather than trusting arbitrary forwarding headers. POST logout with CSRF protection; protect mutations with origin/CSRF checks. Bound and expire rate-limit state, handle malformed cookies safely, apply login request limits. Add session/device revocation UI later.
- Acceptance: replay after logout/expiry fails; separate clients receive separate sessions; default credentials rejected for exposed deployment; forged forwarding headers cannot bypass controls; malformed cookies return controlled errors.

### SEC-03: SSRF and open relay — confirmed partial mitigation
`isPrivateIP`, `safeLookup`, `fetchRemote` (~57–132) already check protocols, direct IPs, actual DNS lookup and redirect destinations. Preserve those protections. Arbitrary external URLs and ports remain accepted; special-purpose IP coverage and IPv6 normalization need improvement. Same-origin browser checks are not authentication. ALLOW_PRIVATE=1 broadens access substantially.
- Restrict outbound destinations to configured provider/CDN hosts and explicit allowed ports, including redirect and HLS resource validation. Normalize IPv4/IPv6 and mapped addresses; use reviewed IP classification and deny non-global destinations by default. Pin validated resolution to actual connection, retain TLS verification. Support private provider only with explicit narrow allowlist, not unrestricted bypass. Reject unsupported schemes and URL userinfo; bound redirects, timeouts, request rates and concurrent fetches. Add egress firewall defense in depth. Do not expose arbitrary fetch APIs to untrusted clients.
- Acceptance: fixture tests cover private/reserved/link-local/mapped addresses, mixed DNS results, redirects and allowed providers; no real internal services contacted by tests.

### SEC-04: Browser supply chain and XSS
Vendor pinned playback libraries locally after compatibility and advisory review; retain license notices. Consider self-hosting fonts. Introduce CSP incrementally (report-only first), remove inline script/event handlers as modularization proceeds, frame-ancestors, Referrer-Policy and HTTPS/HSTS at appropriate edge. Audit all innerHTML/template interpolation of provider names, logos, guide and event data; use DOM textContent or robust context-specific escaping. Treat remote playlist/EPG data as untrusted. Verify XSS rather than assume every interpolation is exploitable. No dependency upgrades without playback regression tests.

## 5. Reliability and resource management (P0/P1)

### REL-01: Server-owned stream accounting
`/stream` (~539) trusts client max parameter and only counts requests carrying max. HLS manifest HTTP responses end quickly while playback continues; segment requests bypass accounting. Thus activeStreams is not a reliable viewer count or authoritative limit. Account identity inferred from URL is brittle.
- Provider registry owns configured limit (two for owner's account). Use atomic slot reservation, explicit playback session ID, heartbeat/lease TTL, release on stop/disconnect, bounded wait queue and reconnect grace period. Bind every HLS resource to authorized session. Separate logical viewers, active upstream connections and provider-reported connections; do not assume provider releases instantly. Do not implement as a way to circumvent provider restrictions. Define channel switching semantics and prevent races/leaked slots.
- Acceptance: fixture tests for third viewer rejection, simultaneous starts, rapid switching, HLS refresh/segments, disconnect before upstream response, timeout and stale lease cleanup. No live tests exceeding two streams.

### REL-02: Stream lifecycle and backpressure
`startStream` (~563) closes remote response on client close, but pending upstream requests/redirect chains require cancellation too. HLS body accumulation has no explicit size cap or dedicated error/aborted completion path. `fetchRemote` timeout/error paths may invoke callback multiple times. Review mid-stream error fix already present in archive.
- Propagate cancellation from downstream to all upstream requests, including redirects; finalize exactly once. Use pipeline or equivalent lifecycle handling with backpressure, distinguish abort/error/end, enforce bounded HLS manifest bytes, total deadlines for finite resources and idle timeout for live streams. Preserve appropriate status/content headers; evaluate Range/206, HLS master/variant, keys, maps, byte ranges, discontinuities and signed URLs. Do not buffer indefinite media. Return sanitized errors. Test slow consumers, partial responses, redirects, disconnects and provider errors.

### REL-03: EPG and cache
`buildEpg` (~301) streams XML using regex, retains 2h past/26h future, caps input at 600 MiB and trims unmatched buffer; `serveEpg` caches JSON and gzip for two hours and deduplicates in-flight requests. No global cache size/entry bound or proactive expiry. Plain object keyed by remote channel ID warrants prototype-key tests. Large retained data and concurrent builds can consume memory.
- Use maintained streaming XML parser (dependency exception justified by correctness), disable external entities/DTD resolution, bound compressed/decompressed bytes, entries, title length and parse time. Handle entities, namespaces, attribute order/quoting, timezones/DST and malformed XML. Use Map or null-prototype dictionary. Add LRU/TTL with global byte budget, concurrent build limit, stale-on-error and refresh coalescing. Preserve current guide window unless owner requests change. Test gzip, invalid XML, huge input, duplicate IDs and cache eviction.

### REL-04: Settings persistence and sync
`saveSettings` (~408) synchronously overwrites JSON in place (comment notes OneDrive compatibility). Client timestamp last-write-wins can lose concurrent changes or accept far-future timestamps; weak schema validation and silent load failure. A 5 MiB request cap exists but is not a complete validation strategy.
- Short term: validate allowed keys/types/lengths, finite timestamps, HTTP methods, content type; serialize writes and use atomic replace or journal/backup compatible with Windows/OneDrive, surface persistence failure. Long term: SQLite transactions, schema migrations and server-issued revisions; optimistic concurrency and explicit conflict semantics for favourites/categories/profiles. Preserve local fallback and offline behavior. Avoid unnecessary polling or full settings transfer. Never silently reset corrupted data.
- Acceptance: interrupted write recovery, simultaneous edits, clock skew, malformed JSON, migration/rollback and restart persistence.

### REL-05: Process resilience
Current global uncaughtException/unhandledRejection handlers log and keep serving. This can leave corrupted state. Catch expected failures at request boundaries; on fatal unknown errors log sanitized diagnostics, stop accepting work, close resources within deadline and exit nonzero for supervisor restart. Handle SIGTERM/SIGINT gracefully. Preserve START.bat and Docker restart behavior. Bound/rotate logs. Separate liveness from readiness; readiness should reflect local initialization, not make container restart repeatedly on provider outage.

## 6. Maintainability and architecture (P1)

Keep vanilla JS and Node unless concrete requirements justify a framework. Avoid Kubernetes, microservices, separate database server, mandatory FFmpeg/GPU or heavyweight build tooling for personal deployment. Introduce modules incrementally, preserving behavior and public routes during transition. Existing CSS has versioned override blocks; consolidate carefully after visual regression baselines.

Suggested structure (proposal, not mandatory):
```
server/index.js
server/config.js
server/auth.js
server/security.js
server/proxy.js
server/streams.js
server/epg.js
server/settings.js
server/providers.js
server/metrics.js
public/index.html
public/css/app.css
public/css/responsive.css
public/js/app.js
public/js/player.js
public/js/playlist.js
public/js/guide.js
public/js/channels.js
public/js/profiles.js
public/js/settings.js
public/js/navigation.js
public/js/diagnostics.js
public/vendor/
public/icons/
tests/{auth,proxy,playlist,epg,streams,settings}.test.js
tests/fixtures/
data/ (private)
```
Use ES modules or consistent CommonJS on backend; do not mix without reason. Extract pure functions first, then network/storage services, then UI state and rendering. Keep one authoritative application state and explicit lifecycle cleanup for timers/listeners/player instances. Preserve keyboard/remote focus. Add JSDoc/types where useful; TypeScript optional, not required. Use consistent error handling, configuration validation and version source (package/release metadata -> health/UI/README). Avoid broad CSS rewrites and feature changes in same commit. Channel list currently caps rendering at 500; implement virtualization with search, focus and accessibility rather than render all rows. Measure before optimizing.

## 7. Testing and CI (P0/P1)

Use built-in node:test and assert for backend/pure logic; local synthetic HTTP provider with M3U, XMLTV, HLS and MPEG-TS fixtures. Browser automation (e.g. Playwright) is an optional dev dependency; test desktop/mobile viewport, keyboard/remote focus, layout modes and settings without real credentials. Add lint/format checks with minimal tooling. CI on private GitHub repo: syntax, unit/integration, Docker build/health, secret scanning, dependency/container scanning and release archive validation. No live provider in CI. Test Windows and Linux paths. Pin CI actions appropriately; least privilege.

Regression matrix: authentication and logout; SSRF; stream limits; HLS URI rewriting; abort/retry; EPG parsing/cache; settings concurrency; playlist malformed/large data; favourites/history; sports date parsing/DST; category cleanup; playback state transitions; no duplicate timers/listeners; mobile/TV focus; codec fallback; PWA install metadata. Establish baseline startup latency, reconnect rate, memory and CPU with synthetic fixtures; compare before/after. Use actual TV/phone only with owner approval. Test supported browser codecs, especially HEVC/AC3 and native HLS differences; never promise universal playback without evidence.

Existing syntax checks: `node --check server.js` and frontend script compilation command in CLAUDE.md. Prior review reported 11 basic smoke checks (syntax, startup, health 200, redirect 303, settings 401, PIN login, player 200, private IP blocking, cross-origin 403, manifest 200). These results are historical claims, not independently verified execution in this export; rerun and record actual output. No live provider, Docker build, sustained throughput or TV compatibility verification is established by this handover.

## 8. Performance and scalability

Direct relay avoids mandatory transcoding; bandwidth is generally dominant for supported streams, but EPG parsing, TLS, buffering and browser decoding can be CPU/memory bottlenecks. Measure RSS/heap, event-loop lag, upstream/downstream throughput, cache bytes and startup/recovery latency. For N independent streams at B Mbps, ingress=N*B, egress=N*B, aggregate interface traffic=2*N*B; provider data/hour=0.45*N*B decimal GB. Example four 10 Mbps streams: 40 Mbps each direction, 80 aggregate, 18 GB/hour upstream data. This is a sizing example, not authorization for four provider connections.

Optional shared upstream relay: if provider terms explicitly permit, one upstream MPEG-TS feed may fan out to multiple authorized viewers. Three viewers of 10 Mbps channel could reduce ingress from 30 to 10 Mbps while egress remains 30. Implement only after owner approval and correct stream accounting. Use bounded per-client buffers, slow-client eviction, startup keyframe/initialization handling, reference counts, cancellation and failure recovery. HLS requires different design (shared bounded segment cache, signed URL expiry, live window). Do not bypass contractual limits. No mandatory transcoding; consider optional remux/transcode only for unsupported codecs after measuring demand.

## 9. Product roadmap and UX (proposals)

Position between a lightweight TV client and centralized IPTV manager, conceptually TiviMate/IPTV Smarters and Dispatcharr. Previous comparison was architectural, not a verified current competitor feature matrix; do not make unsupported superiority claims. Differentiators: diagnostics, sports organization, synchronized settings, easy self-hosting, direct playback. Maintain fast channel switching and remote-friendly UI. Improve accessible contrast, focus indicators, semantic controls, touch targets, responsive guide, empty/loading/error states and reduced motion. Validate on real TV/phone before marketing compatibility.

- Multiview: 2/4 tiles, active audio selection, keyboard/remote focus, per-tile diagnostics, independent recovery and cleanup. Respect server limits; owner's account currently permits only two streams, so four tiles must be disabled unless legitimately supported. Test browser decoder limits.
- Administration dashboard: active sessions/viewers vs upstream connections, provider status, throughput, memory, uptime, error/reconnect history, safe session revocation. Avoid secrets and sensitive URL labels.
- Enhanced guide: programme descriptions, search, configurable window, independent XMLTV sources, explicit channel mapping, timezone/DST correctness. Reminders only if approved.
- Household profiles: separate user preferences from provider accounts, individual favourites/history/hidden categories, optional parental controls with actual server enforcement if implemented. Avoid scope creep into multi-tenant SaaS.
- Multiple provider aggregation: stable channel identity, duplicate resolution, priority mapping, health-aware failover with cooldown, explicit provider limits and authorization. Preserve user overrides and prevent retry storms.
- DVR/timeshift: parked by owner. Future only if requested and permitted; consider storage quota, NAS paths, retention, recording conflicts, disk-full handling, scheduling and legal/provider restrictions. No implementation now.
- PWA: verify installability, icons, HTTPS and browser behavior; optional service worker should cache only static assets, never credentials, authenticated API or live media by default.
- Backup/restore: versioned schema, encrypted/private export, dry-run validation and rollback. Never include secrets in public diagnostics.

## 10. Observability and deployment

Expose authenticated or private-network Prometheus-compatible metrics, optionally consumed by Grafana/Datadog; no mandatory external stack. Suggested names: crumbelton_active_streams, crumbelton_active_viewers, crumbelton_stream_bytes_total, crumbelton_stream_errors_total, crumbelton_reconnects_total, crumbelton_epg_cache_bytes, crumbelton_epg_refresh_seconds, crumbelton_provider_up, crumbelton_stream_start_seconds. Define units and histogram/counter/gauge semantics. Keep labels low cardinality; never use raw channel URLs, usernames or passwords. Client telemetry is optional and untrusted; distinguish server metrics from browser-reported metrics. Structured logs with request/session correlation, severity, error category and sanitized fields. Health endpoint minimal; readiness local; provider status separate.

Docker: retain non-root, named volume, healthcheck and restart policy. Pin tested base image/version (digest for reproducibility if desired), add .env.example without secrets, use secret injection, read-only root filesystem where feasible, drop capabilities, no-new-privileges, resource limits and graceful stop. Bind host port to loopback/private interface behind trusted reverse proxy, or internal Docker network. HTTPS via Caddy or Cloudflare Tunnel as existing notes propose; tunnel alone does not replace app authentication. Configure streaming timeouts/no unwanted buffering and avoid logging sensitive paths. Validate volume ownership and backup/restore. Keep Windows launcher functional. Do not publish port 3000 broadly until security gate passes.

## 11. Proposed release sequence

v11 — security/stability: credential containment and migration, sessions, server-side stream limits, SSRF, local libraries, regression tests, cancellation and bounded manifests. Release gate: no secret leakage in fixtures, auth and stream tests pass, no owner data loss, documented rollback.

v12 — architecture: modular frontend/backend, validated persistence/SQLite if approved, bounded EPG cache, structured logging, consistent versioning, CI and release packaging. Gate: behavior parity and regression tests.

v13 — advanced playback: multiview, optional shared relay subject to terms, multiple provider aggregation/failover, channel virtualization. Gate: provider limits enforced and measured resource use.

v14 — management: admin dashboard, household profiles, metrics, independent XMLTV, backup/restore. Gate: access control and data isolation tested.

v15 — potential stable public release: TV/mobile compatibility, PWA improvements, documentation, license file and third-party notices, security policy, reproducible release artifacts. DVR/timeshift and reminders remain optional/parked; do not make them release blockers. Public release itself requires owner approval. Version numbers are suggested milestones, not commitments.

## 12. AI-assisted development governance

Existing CLAUDE.md is a strong start. Keep it concise and authoritative; add ARCHITECTURE.md (component boundaries and data flows), ROADMAP.md (priorities), CHANGELOG.md, SECURITY.md (threat model/reporting), TESTING.md, KNOWN_ISSUES.md and CONTRIBUTING.md only as useful; avoid duplicative documentation. Record significant architecture decisions in short ADRs. Use Git history, small commits, feature branches for risky changes, review diffs and maintain rollback. Owner directs requirements; Claude implements; independent ChatGPT/Codex review and automated CI can identify missed assumptions. AI-generated code is not inherently defective, but rapid feature accumulation, regressions, inconsistent patterns, security blind spots and context limits warrant disciplined review. Do not introduce dependencies/frameworks merely because AI suggests them.

## 13. First task for Claude (planning only)

1. Read current source and CLAUDE.md; compare with this snapshot and mark findings confirmed/resolved/uncertain. Identify any owner constraints that conflict with proposals.
2. Produce a prioritized P0/P1/P2 backlog with file/function references, severity, impact, effort, dependencies and acceptance tests. Distinguish observed defects from proposed features.
3. Propose the smallest v11 security containment patch and a separate credential migration design. Explain how existing profiles/favourites/history are preserved and how rollback works. Do not expose secrets in the response.
4. Propose synthetic tests and run safe syntax/fixture checks only if permitted by existing instructions. Do not use live provider, restart active proxy, change saved state, push commits or deploy without applicable owner approval.
5. Present a concise implementation sequence and request approval for the first change. After approval, implement one coherent change at a time, report files changed, actual test commands/results, known limitations, security implications and rollback. Update documentation.

## 14. Product positioning (optional copy)

CRUMBELTON — Your TV. Your Server. Your Control.

A lightweight, self-hosted IPTV player and streaming proxy for modern browsers and home servers, with live television, electronic programme guides, sports event organization, synchronized favourites, automatic stream recovery and advanced playback diagnostics in a Docker-deployable application.

## 15. Review scope and limitations

This handover consolidates the prior review and adds concrete engineering requirements based on reopening the exact archive. It is a static source review, not a penetration test, formal audit or performance benchmark. No files in the original archive were modified; no provider credentials were reproduced, no live provider contacted, no Docker image built and no running service restarted during this export. Proposed versions, module boundaries, dependencies, feature priorities and public release strategy are reviewer decisions for owner validation. Verify against current repository before implementing. Do not treat subjective scores or competitor comparisons as measured facts.
