FROM node:22-alpine

# ffmpeg converts Dolby Digital sound to AAC for Chrome and Edge (soundfix.js, docs/design/nbc-sound.md; on with SOUND_FIX=auto)
RUN apk add --no-cache ffmpeg

WORKDIR /app
# No npm packages needed: the proxy only uses Node's built-in modules
COPY server.js config.js router.js log.js files.js upstream.js providers.js epg.js sessions.js auth.js settings.js tuner.js recorder.js recplan.js health.js channelhub.js people.js kids.js timeshift.js cast.js vault.js uploads.js soundfix.js player.html manifest.webmanifest notify-sw.js ./
COPY icons ./icons
COPY vendor ./vendor
COPY player ./player
# Shared settings live here: mount a volume so they survive rebuilds
# Recordings (video files) get their own volume, so the data volume and its backups stay small
# The data key (vault.js) has its own volume, apart from the data and its backups
RUN mkdir -p /app/data /app/recordings /app/keys && chown node:node /app/data /app/recordings /app/keys \
    && chmod 700 /app/data /app/keys

ENV HOST=0.0.0.0 \
    PORT=3000 \
    ALLOW_PRIVATE=0 \
    RECORD_DIR=/app/recordings \
    KEY_FILE=/app/keys/data.key \
    NODE_OPTIONS=--max-old-space-size=320

EXPOSE 3000
# The Plex tuner, only when TUNER_PORT is set (publish it on 127.0.0.1 only: see docs/design/plex-tuner.md)
EXPOSE 5004
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "server.js"]
