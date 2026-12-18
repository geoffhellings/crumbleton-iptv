# Third-party licenses

CRUMBELTON's own code is under the MIT license (`"license": "MIT"` in `package.json`; the public repository has the
full text in `LICENSE`). It ships a few third-party files unchanged, each under its own license. The license texts are
in the repository next to the files. This page lists them and changes none of their terms.

## Shipped with the proxy (served to browsers)

| File | Component | Version | License | License text |
|---|---|---|---|---|
| `vendor/hls-1.7.5.min.js` | [hls.js](https://github.com/video-dev/hls.js) | 1.7.5 | Apache License 2.0 (copyright Dailymotion) | `vendor/LICENSE-hls.js.txt` |
| `vendor/mpegts-1.8.2.js` | [mpegts.js](https://github.com/xqq/mpegts.js) | 1.8.2 | Apache License 2.0 | `vendor/LICENSE-mpegts.js.txt` |
| `vendor/fonts/syne-*.woff2` | Syne (Fontsource) | 5.3.1 | SIL Open Font License 1.1 | `vendor/fonts/LICENSE-Syne.txt` |
| `vendor/fonts/dm-sans-*.woff2` | DM Sans (Fontsource) | 5.3.1 | SIL Open Font License 1.1 | `vendor/fonts/LICENSE-DM-Sans.txt` |
| `vendor/fonts/dm-mono-*.woff2` | DM Mono (Fontsource) | 5.3.1 | SIL Open Font License 1.1 | `vendor/fonts/LICENSE-DM-Mono.txt` |

Where each file came from, and how it was checked against the published packages, is in `vendor/README.md`.

## Used but not shipped in the repository

| Component | Where | License |
|---|---|---|
| Node.js | Runs the proxy; the Docker image is based on `node:22-alpine` | MIT (Node.js), with its bundled libraries' own licenses |
| Alpine Linux packages, including **ffmpeg** | Installed into the Docker image at build time (`apk add ffmpeg`) | Each package's own license. Alpine's ffmpeg build includes GPL components. If you **distribute** a built image, those terms apply to it |
| playwright-core | Development only (`devDependencies`, for the browser tests); never part of the proxy or the image | Apache License 2.0 |

The icons and the logo (`icons/`, `tools/*.svg`) were made for CRUMBELTON and are covered by its own license.

## Trademarks

Plex, HDHomeRun (SiliconDust), Chrome, Edge, Firefox, Safari, Docker and other names belong to their owners. They are
mentioned only to describe compatibility. CRUMBELTON isn't affiliated with any of them, or with any IPTV provider.
