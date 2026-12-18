# Updating and rolling back

Each release has a version number, shown in the start-up line `Proxy v<N> running` and in the
[changelog](../CHANGELOG.md). Where releases are tagged, the tag is `v<N>`. Your data (settings, profiles, recordings) stays in the volumes or in `data/` across updates.

## Before you update

1. Read the changelog entries since your version. Lines marked **(Restart)** change the proxy itself. Look for
   anything about data or settings.
2. [Back up the data](backup-and-restore.md). Updating cuts off anyone watching while the proxy restarts (a few seconds).

## Update with Docker

```bash
cd crumbelton
git pull                      # or download and unpack the new release over the folder
docker compose up -d --build
docker compose ps             # wait for "healthy"
```

Your `.env` and `docker-compose.override.yml` aren't part of the repository, so an update leaves them alone.
Old images pile up: `docker image prune` removes unused ones.

## Update on a PC

Stop the proxy (close the START.bat window), get the new version (`git pull`, or unpack the release over the folder,
keeping `data/`), and start it again. Browsers pick up the new page by themselves: the player is served with
`no-cache`.

## Roll back

```bash
git log --oneline             # find the release (tag v<N>) or commit you want
git checkout <tag-or-commit>
docker compose up -d --build  # or restart START.bat / node server.js
```

`git checkout main`, then `git pull`, brings you forward again.

**Data written by a newer version stays.** An older version may not understand, or may drop, what a newer one
saved. If the changelog mentions a data change between the two versions, restore the
data backup you made before updating, too. Restore the data key only if you replaced it (see
[Backup and restore](backup-and-restore.md)).

## After updating

- `docker logs crumbelton` (or the START.bat window) shows the new version in the start-up line. A `NOT STARTED`
  line means a new start-up check fails: see [Troubleshooting](troubleshooting.md).
- Reload any open player page if it misbehaves.
