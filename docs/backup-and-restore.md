# Backup and restore

CRUMBELTON keeps everything in three places. Back up the first two, and keep them **apart**.

| What | Docker | On a PC | Holds | Back up? |
|---|---|---|---|---|
| **Data** | volume `crumbelton-data` (`/app/data`) | `data/` | Settings, saved logins (sealed), profiles, sessions, the recordings list, uploaded playlists (sealed), streams allowed, channel health, the Plex tuner's settings, logs | **Yes**, regularly |
| **Data key** | volume `crumbelton-keys` (`/app/keys/data.key`) | `data/.data.key` (or `DATA_KEY`) | The AES-256-GCM key that seals the provider login in the data files | **Yes, once and separately** |
| **Recordings** | volume `crumbelton-recordings` (`/app/recordings`) | `data/recordings/` (`RECORD_DIR`) | The video files (`.ts` and an index each) and the rewind copies | Only if you want to keep the videos |

## Why the key is kept apart

The provider login (username and password) is encrypted in `settings.json`, in each recording's channel link in
`recordings.json` and in uploaded playlists. A copy of the data **without the key** doesn't reveal the login, so
it is safe to keep data backups on a NAS or in the cloud. Keep the key somewhere else, such as a password manager or
an offline copy.

- **On a PC the key file is inside `data/` by default.** A copy of `data/` then includes the key. To keep them apart,
  set `KEY_FILE` to a path outside `data/`, or set `DATA_KEY` (64 hex characters, `openssl rand -hex 32`) and store it
  in your password manager.
- **The data is private either way**: it also holds sessions, the household's profiles and viewing history. Never put
  it in a public place or a git repository.

## Back up (Docker)

Volume names start with the Compose project name, usually the folder name (for example `crumbelton_crumbelton-data`;
`docker volume ls` lists them). The files are written whole (a new file swapped in), so copying while CRUMBELTON runs
is safe.

```bash
# the data, as often as you like
docker run --rm -v crumbelton_crumbelton-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/crumbelton-data-$(date +%F).tgz -C /data .

# the key, once (it never changes unless you delete it)
docker run --rm -v crumbelton_crumbelton-keys:/keys:ro -v "$PWD":/backup alpine \
  tar czf /backup/crumbelton-keys.tgz -C /keys .
```

Recordings: the same with `crumbelton_crumbelton-recordings`, if you want them. They are large (2–4 GB an hour).

## Back up (PC)

Stop the proxy, or just copy: the files are written whole. Copy the `data/` folder (leave out `data/recordings/` if
you don't want the videos). If the key is in `data/.data.key`, the copy includes it, so keep that copy private.

## Restore

1. Stop CRUMBELTON (`docker compose down`, or close START.bat).
2. Put the files back. In Docker, into the (new or emptied) volumes:

   ```bash
   docker compose create   # makes the volumes if they don't exist yet
   docker run --rm -v crumbelton_crumbelton-data:/data -v "$PWD":/backup alpine \
     sh -c 'tar xzf /backup/crumbelton-data-2026-12-18.tgz -C /data && chown -R 1000:1000 /data'
   docker run --rm -v crumbelton_crumbelton-keys:/keys -v "$PWD":/backup alpine \
     sh -c 'tar xzf /backup/crumbelton-keys.tgz -C /keys && chown -R 1000:1000 /keys'
   ```

   (`1000` is the container's `node` user.) On a PC, copy the `data/` folder back.
3. Start it again (`docker compose up -d`) and sign in. Screens that were signed in stay signed in: their sessions are
   in the data.

## If the key is lost or doesn't match

The proxy still starts. It can't open the sealed parts, and it loses nothing it can't recover:

- **Saved logins:** `settings.json` is kept aside as `settings.json.locked-<time>`, and the proxy starts without saved
  logins. An admin adds the login again in **Settings → TV service**. Everything else (profiles, favourites, lists,
  reminders) is unaffected.
- **Recordings:** finished recordings still play (the video files aren't encrypted). Scheduled recordings and series
  rules lose their channel link and can't record. Set them up again.
- **Uploaded playlists** can't be opened. Upload the file again.

If you find the old key later, put it back, then rename `settings.json.locked-<time>` to `settings.json` while the
proxy is stopped.

A `DATA_KEY` that isn't 64 hex or 44 base64 characters stops the proxy at start with
`NOT STARTED: the data key can’t be used`.

## Damaged files

- `settings.json`: the proxy keeps the last good copy as `settings.json.bak` and uses it if the main file is damaged.
- `recordings.json` or `channel-health.json` that can't be read is kept aside as `<file>.bad-<time>`, and the proxy
  starts with an empty list. Restore the file from a backup if you need it.
