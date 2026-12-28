# Backups

Nothing of yours lives in a cloud, so keep your own copies: one file holds everything Scraptron keeps.

A backup has every table (projects, tasks, chats, notes, settings, accounts) and the server's key files: `secret.key`, which opens the two-factor secrets, and the local `token`. It is written so only you can read it; keep it somewhere only you can open.

## Every day, from the app

Admins find **Backups** in **Settings → People**.

1. Turn on **Back up every day**.
2. **Folder:** where they go, on the server's machine. Another disk, or a folder another machine of yours syncs.
3. **Keep:** how many of the newest to keep.
4. **Save.**

**Back up now** makes one at once. The card shows the backups in the folder and how the last one went.

## From the command line

```bash
scraptron backup --out ~/Backups/scraptron.backup
```

Without `--out` it writes `scraptron-<date>.backup` in the current folder. It needs no `pg_dump`.

## Restore

1. Stop the server.
2. Make sure the database is at the backup's version: start the same Scraptron once, so its migrations run, then stop it again.
3. Run:

```bash
scraptron restore ~/Backups/scraptron.backup --replace
```

Without `--replace` it refuses a database that already has accounts. The database user must be a superuser (Scraptron's own database and the Docker one are). Then start the server again.

## Not in a backup

The workers' clones, worktrees and folder snapshots. Your code is in git, and a project's folder is on its machine.

On a server that runs in Docker, run the commands inside its container, for example `sudo docker compose -f deploy/ec2/compose.yml --env-file deploy/ec2/.env exec scraptron scraptron backup --out /data/scraptron.backup`. The file is then in `/srv/scraptron/scraptron` on the server. See [one server, workers anywhere](/docs/running/hosting).
