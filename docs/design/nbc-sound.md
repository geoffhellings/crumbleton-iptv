# Design: sound on channels with Dolby Digital (the NBC locals)

Status: **built** (2026-12-16; owner approved all four decisions). On the server with `SOUND_FIX=auto` in the override.

## The problem

Most US NBC locals, including the owner's home NBC (Denver KUSA) and Los Angeles KNBC, send their sound
as Dolby Digital (AC-3). Chrome and Edge can't play AC-3 in a web page, so today these channels play without
sound: a notice says so, and the channel list marks them "no sound" (since 2026-12-16). Safari can play AC-3;
the owner uses Chrome.

Checked on the live service, 2026-12-16 (as the Claude profile): KNBC have no sound track in Chrome;
Chicago's WMAQ and the ABC locals (KMGH, KABC, WLS) play AAC sound normally. WMAQ's "no sound" notice was a
false alarm, fixed in the surfing fixes. The provider has no other copy of KUSA or KNBC (`copies` is empty).

## Goal

The NBC locals (and any other AC-3 channel) play with sound in Chrome and Edge, everywhere the page plays them:
live, the second picture, rewind, and recordings. Nothing changes for channels that already have AAC sound.

## Not in scope

- Plex. Plex plays AC-3 itself (and keeps 5.1), so the Plex tuner keeps sending the provider's stream untouched.
- Re-encoding the picture. Only the sound is converted; the video is copied byte for byte.
- Surround sound in the browser. Converted sound is stereo AAC (what Chrome plays in a web page anyway).
- HLS channels (`.m3u8`). The locals are MPEG-TS; HLS channels keep today's behaviour.

## How it would work

A new module, **`soundfix.js`** (`createSoundFix`), sits between the provider's stream and whatever reads it.

1. **Look first.** It reads the first part of the stream (the PAT and PMT tables, which come in the first few
   hundred kilobytes) and checks the audio stream types: AC-3 is stream type `0x81` (US broadcast), E-AC-3 is
   `0x87`, or type `0x06` with an AC-3 or E-AC-3 descriptor (`0x6A`, `0x7A`). The recorder's indexer already
   splits 188-byte packets, notes the PAT and finds the video from its packet headers; reading the PMT is a small new
   function beside it, with its own tests (a bounded look: give up and pass through after 2 MB without a PMT).
2. **No Dolby: pass through.** The buffered start is sent on and the rest is piped as today. No ffmpeg is
   started. That's every ABC, CBS and FOX channel and most of the provider's list.
3. **Dolby: convert the sound.** It starts one ffmpeg process for that stream and pipes the provider's bytes in
   and the converted bytes out:
   `ffmpeg -hide_banner -loglevel error -protocol_whitelist pipe -f mpegts -probesize 500000 -analyzeduration 500000
   -copyts -i pipe:0 -map 0:v -map 0:a -c:v copy -c:a aac -b:a 192k -ac 2 -f mpegts -muxdelay 0 pipe:1`
   The picture (and the captions inside it) is copied; only the sound becomes stereo AAC.
4. **The reader doesn't know.** It returns a stream with the same `data`/`end`/`close`/`error` events and
   `pipe`/`destroy` as the provider's response, so the three readers change by one line each.

Where it is used:

| Reader | Today | With this |
|---|---|---|
| Rewind session (`timeshift.js` `open`): the main picture, rewind, casting | provider → pieces + live viewer | provider → soundfix → pieces + live viewer (the kept pieces have sound too) |
| `startStream` raw MPEG-TS (the second picture, channels without rewind) | provider → viewer | provider → soundfix → viewer |
| Recordings (`recorder.js` `connect`) | provider → file | provider → soundfix → file (recordings play with sound in Chrome) |
| Plex tuner | provider → Plex | unchanged |

Only screens that need it get it: the player adds `&aac=1` to its stream requests when
`MediaSource.isTypeSupported('audio/mp4; codecs="ac-3"')` is false (Chrome, Edge). Safari keeps the original
5.1 sound. Recordings convert whenever the feature is on, because they are watched in Chrome.

## Measured on the server (2026-12-16)

In a throwaway `node:22-alpine` container (the image's own base), with a made-up 720p60 H.264 stream at 6 Mbit/s
with 5.1 AC-3 at 384 kbit/s, like a US local:

| | Result |
|---|---|
| ffmpeg added to the image (`apk add ffmpeg`, version 9.1) | about **+130 MB** (image ~176 → ~307 MB) |
| CPU to convert 60 s of stream | 1.1 CPU-seconds: about **2 % of one core** while watching (the server: i9-13900H, 20 threads) |
| Memory per conversion | about **54 MB** (a separate process; Node's own memory limit is untouched) |
| Delay before the first picture, ffmpeg's default stream analysis | **+4.6 s**: too slow for surfing |
| Delay with the short analysis above (0.5 s, 500 kB) | about **+0.2 s** to the first megabyte (1.0 s against 0.8 s) |

At most one conversion per provider stream (the account allows 2) plus recordings, so at most 2 to 3 at a time:
under 200 MB and a few percent of one core in all.

## What can go wrong, and what happens then

- **ffmpeg missing or won't start** (a PC without ffmpeg, a broken image): the stream passes through unchanged,
  exactly as today (picture, no sound, the notice), and the log says why once.
- **ffmpeg stops mid-stream**: the stream ends; the player reconnects as it does after any provider drop.
- **The viewer leaves**: ffmpeg is killed with the provider connection (`destroy` closes both). No orphan processes:
  a test checks.
- **Slow viewer**: `pipe` back-pressure pauses the provider read, as now.
- **Timestamps**: `-copyts` keeps the provider's own times, so rewind pieces, seeking and the reconnect handling in
  the indexer see the same clock as before.
- **Untrusted input**: ffmpeg parses the provider's stream, which is more parser code exposed to provider data
  than today (Node only splits TS packets now). Limits: ffmpeg reads stdin only (`-protocol_whitelist pipe`, no
  URL is ever given to it, so it can't fetch anything), the input format is forced to MPEG-TS, it runs as the
  container's `node` user, and only for streams whose tables say AC-3/E-AC-3. ffmpeg updates arrive with image
  rebuilds (each deploy rebuilds; Watchtower stays off).
- **Provider login**: ffmpeg never sees a link, only bytes, and its error lines are capped and go through `redact`.

## Switch

- Environment variable **`SOUND_FIX`**: `off` (default) or `auto`. The the server override sets `auto`. With `off`,
  nothing changes and ffmpeg is never started, so the PC and any other install behave as today.
- Settings → Admin shows one line: "Dolby Digital sound: converted for Chrome and Edge (ffmpeg 9.1)" or why not.

## Changes, step by step (each tested on its own)

1. `soundfix.js`: table check and the ffmpeg wrapper. Server tests: the AC-3 check on fixture packets (runs
   anywhere), passthrough for AAC, conversion of a small AC-3 fixture, ffmpeg missing, ffmpeg killed when the viewer
   leaves, ffmpeg exiting mid-stream. Tests that need ffmpeg skip when it isn't installed (the PC has none; CI
   installs it, so the runner runs them; tests/soundfix-ffmpeg.test.js).
2. `config.js` `SOUND_FIX`; wire into `timeshift.js`, `startStream` (raw TS only) and `recorder.js`. The route table
   doesn't change (no new paths).
3. Player: `&aac=1` when the browser can't play AC-3. No other page change: the existing notice and "no sound"
   mark clear themselves once the sound arrives as AAC.
4. `Dockerfile`: `RUN apk add --no-cache ffmpeg`. `tests/routes.test.js` already checks the COPY list; a test checks
   the Dockerfile installs ffmpeg.
5. A test fixture `tests/fixtures/ts/ac3.ts` (a few seconds, made with ffmpeg on the server like the other fixtures).
6. README, CHANGELOG (Restart), CLAUDE.md. Live check on KUSA as the Claude profile: picture, sound level measured
   in the page, start-up time, Who's watching, Stop, rewind.

## Other ways, and why not

- **Decode AC-3 in the browser** (a WebAssembly decoder): a large new library in the page, the CSP would need
  `wasm-unsafe-eval`, and the sound would have to be kept in step with the picture by hand. More risk for the same
  result.
- **A different copy of the channel**: the provider has none for KUSA or KNBC.
- **The provider's HLS version of the channel**: not checked; it normally carries the same AC-3 sound.
- **Leave it**: today's notice and "no sound" mark. Costs nothing; the home NBC stays silent in Chrome.

## Decisions for the owner

1. ffmpeg in the image (+130 MB), as a new dependency? **Recommended: yes.**
2. Recordings converted too, so they play with sound in Chrome? **Recommended: yes.**
3. Plex left as it is (it plays AC-3 and keeps 5.1)? **Recommended: yes.**
4. On for the server (`SOUND_FIX=auto` in the override), off everywhere else by default? **Recommended: yes.**
