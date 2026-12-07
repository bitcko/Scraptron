---
name: run-scraptron
description: Start, restart or stop Scraptron for development (Postgres, the API and worker, the web UI), apply new migrations, and call the API as the owner. Use before trying a change in the running app or after changing migrations, worker code or the web build.
---

# Run Scraptron

## Start

```bash
make db                         # Postgres in Docker on 127.0.0.1:5445 (container scraptron-db)
cargo build && (cd web && npx vite build)
target/debug/scraptron serve --dev     # API + built UI on http://localhost:4780, plus this Mac's worker
```

- `make dev` runs the API and Vite (:5173, hot reload) together. Use it while working on the UI.
- Run the server as a background task (it never exits). Wait for the `Scraptron on http://localhost:4780` line and, for the local worker, `worker: connected` in the log.
- `--dev` also accepts the Vite origin. `--no-local-worker` skips this Mac's worker.

## Restart (after a migration, worker code, or a server change)

Migrations run at start, and the local worker is a child process, so a restart picks up both:
1. Stop the running server (stop its background task, or `pkill -TERM -f "target/debug/scraptron serve --dev"`).
2. `cargo build`.
3. Start it again.

The browser needs a hard refresh (Cmd+Shift+R) after `npx vite build`.

## The owner's real server

The owner usually keeps their own server running on :4780 with `~/.hq` and the `agent_hq` database (from before the rename, and still the real ones; a newer install has `~/.scraptron` and `scraptron`). It holds their account and agents.
- Don't sign up, reset or drop anything there.
- Don't type their password.
- To try a feature end to end, use the `live-check` skill (a throwaway server on another port).

## Call the API as the owner (read-only checks)

The local token in `~/.scraptron/token` acts as the first admin, from this machine only, for everyday work (accounts, sharing, machines and the network need a signed-in browser). Read it inside a script so it never appears on a command line:

```bash
python3 -I - <<'PY'
import json, os, urllib.request
home = next(h for h in map(os.path.expanduser, ('~/.scraptron', '~/.hq')) if os.path.isdir(h))
tok = open(home + '/token').read().strip()
req = urllib.request.Request('http://127.0.0.1:4780/api/workers', headers={'x-scraptron-token': tok})
print(json.dumps(json.load(urllib.request.urlopen(req)), indent=1)[:2000])
PY
```

An unauthenticated `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4780/api/<route>` tells you whether a route exists: 401 means it exists, 404 means it doesn't.

## Logs

The server logs to stdout (tracing). Worker lines are prefixed `scraptron::worker`. Errors to look for: `notification not saved`, `queued messages not sent`, `chat tools not available`.
