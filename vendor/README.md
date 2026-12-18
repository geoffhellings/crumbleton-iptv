# Vendored player libraries

Served by the proxy at `/vendor/…` (fonts at `/vendor/fonts/…`: only `.woff2` and `fonts.css`); the player loads them only from here (no CDN fallback, and the
page's content security policy would block a CDN anyway).

| File | Library | Version | Source | License |
|---|---|---|---|---|
| `hls-1.7.5.min.js` | hls.js | 1.7.5 | npm (`hls.js-1.7.5.tgz`, `dist/hls.min.js`) | Apache 2.0, `LICENSE-hls.js.txt` |
| `mpegts-1.8.2.js` | mpegts.js | 1.8.2 | npm (`mpegts.js-1.8.2.tgz`, `dist/mpegts.js`) | Apache 2.0, `LICENSE-mpegts.js.txt` |
| `fonts/syne-*.woff2` | Syne (variable, 400–800) | 5.3.1 | npm `@fontsource-variable/syne` | SIL OFL 1.1, `fonts/LICENSE-Syne.txt` |
| `fonts/dm-mono-*.woff2` | DM Mono (300, 400, 500) | 5.3.1 | npm `@fontsource/dm-mono` | SIL OFL 1.1, `fonts/LICENSE-DM-Mono.txt` |
| `fonts/dm-sans-*.woff2` | DM Sans (variable, 100–1000) | 5.3.1 | npm `@fontsource-variable/dm-sans` | SIL OFL 1.1, `fonts/LICENSE-DM-Sans.txt` |

Verified: hls.js 1.7.5 (2026-12-14, replaced 1.4.12) comes from the npm tarball, which matches npm's published
sha512, and is byte-identical to the cdnjs and jsDelivr copies; no `eval`/`new Function`, license unchanged.
mpegts.js 1.8.2 (2026-12-14, replaced 1.7.3) comes from the npm tarball, which matches npm's published sha512, and
is byte-identical to the jsDelivr and unpkg copies; license unchanged. Its two `new Function("return this")` are
webpack's global-object fallback, only reached without `globalThis` (1.7.3 had the same); nothing else evaluates code. To upgrade, add the new version under a new file name,
change the `<script>` tag in `player.html` and the file name in `tests/proxy.test.js`, run `npm run test:browser`
(`tests/browser/video.test.js` plays real H.264 video through hls.js and mpegts.js), then delete the old file.

Fonts (2026-12-14, replaced Google Fonts): taken from the Fontsource npm tarballs, which match npm's published
sha512. Latin and Latin Extended subsets only, with the packages' own unicode ranges; `fonts/fonts.css` is written
by hand from them and keeps the family names `Syne` and `DM Mono`, so the page's CSS is unchanged.
