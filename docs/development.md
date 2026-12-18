# Development

## Tests (for changes to the code)

- `npm test`: the proxy's tests. They start a fake IPTV provider and a proxy on random ports with a temporary data folder, so they never touch your account, a running proxy or `data/`. No packages needed.
- `npm run test:browser`: a smoke test of the player page in a real browser (Edge on Windows, Chrome elsewhere) against the same fake provider: PIN sign-in, an M3U playlist, the guide and a reminder, playing a channel, Admin…, Who's watching and Stop, the phone layout, every control in the player, real video playing through hls.js and mpegts.js (a small test pattern in `tests/fixtures/`), and no page errors or content-policy violations. Run `npm install` once first: it adds `playwright-core` (development only, about 14 MB, no browser download; the proxy and the Docker image don't use it).
- `npm run test:endurance`: runs the real proxy for 10 minutes (`ENDURANCE_MINUTES` to change it; 1440 is 24 hours) against a local stand-in provider with temporary data: two screens switching channels, a screen that stops reading, overlapping and extended recordings, the provider dropping every connection, the proxy killed and started again halfway, and requests over the stream limit. Then it checks that nothing is left open or counted, every finished recording is whole and playable, storage used matches the files, and memory and open resources don't grow. It prints a report and keeps it, with the proxy's log, in a temp folder it names. It never touches `data/` or the real provider.
- GitHub runs both on every push.

## Set up

```bash
git clone <this repository> && cd <folder>
npm install          # dev only: playwright-core for the browser tests (it uses your installed Edge or Chrome)
npm test
npm run test:browser
```

The proxy itself needs no `npm install`. Node.js 22 or newer.

## Before you commit

- `node --check server.js` (and any module you changed).
- After changing `player.html` or `player/js/*.js`, check that every script compiles:

  ```bash
  node -e "const fs=require('fs'); const h=fs.readFileSync('player.html','utf8'); for (const m of h.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]); for (const f of fs.readdirSync('player/js')) new Function(fs.readFileSync('player/js/' + f, 'utf8')); console.log('player ok')"
  ```

- `npm test` and `npm run test:browser` pass. CI (GitHub Actions) runs the syntax check, both test suites (with ffmpeg)
  and a Docker build on every push.
- Add a test with every server change, and a security regression test with every change to sign-in, roles, ownership
  or the proxying of links.

## How the code is changed

Read [engineering-standards.md](engineering-standards.md) first. In short:

- **Keep the shape.** One process, built-in modules only, a module per concern (see [Architecture](architecture.md)).
  No new run-time dependencies and no broad rewrites.
- **Every address is a line in `ROUTES`** in `server.js` with its access level and owner check. Never add a path with
  an `if` inside a handler.
- **No inline scripts or handlers in the page.** Use `data-click="fn(args)"` with `fn` listed in `ACTIONS`. Pass only
  numbers and constants inline; put text in a `data-*` attribute through `esc()`. Every provider text goes through
  `esc()`, and every logo through `logoSrc`.
- **Load order matters** in `player/js/`: code that runs while the page loads may only call functions from its own
  file or an earlier one. A new file needs a `<script src>` tag in `player.html` (and a restart).
- **Fail closed** when a security check can't be completed. Never log or return provider logins.
- Document behaviour changes in the docs pages and add a line to `CHANGELOG.md` under "Unreleased".

## Contributing

Bug reports and small, focused pull requests are welcome. Describe the problem or change, keep each pull request to one
change with its tests, and make sure CI passes. Please open an issue to discuss bigger changes first. Report security
problems privately to the repository owner, not in a public issue.
