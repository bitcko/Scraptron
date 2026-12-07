---
name: live-check
description: Check a change for real on a throwaway Scraptron (own database, own SCRAPTRON_HOME, test owner account), with real Claude Code or Codex agents and headless-Chrome screenshots, then clean up. Use when tests aren't enough (agent tools, worker behaviour, UI look) and never on the owner's real server.
---

# Live check on a throwaway server

## 1. Start one

```bash
cargo build && (cd web && npx vite build)
scripts/throwaway-server.sh start <name> <port>                    # e.g. start memory 4796
scripts/throwaway-server.sh start <name> <port> --no-local-worker  # no agents can run
scripts/throwaway-server.sh start <name> <port> --hosted           # hosted rules (setup code, no local worker)
```

This gives you:
- the database `scraptron_<name>`;
- the data folder `/tmp/scraptron-test/<name>` (`server.log`, `cookie`, workspaces);
- the owner `ceo@example.com` with the password `a long password`. These are test values for this server only.

The local worker runs real `claude` / `codex` on this Mac, so real agent runs cost the owner's usage. Keep prompts short.

## 2. Drive it

Call the API with the cookie file. Keep the cookie off the command line, and send the Origin the server expects:

```bash
python3 -I - <<'PY'
import json, urllib.request
port, name = 4796, 'memory'
cookie = open(f'/tmp/scraptron-test/{name}/cookie').read().strip()
def call(method, path, body=None):
    req = urllib.request.Request(f'http://127.0.0.1:{port}/api{path}', method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={'cookie': f'scraptron_session={cookie}', 'content-type': 'application/json', 'origin': f'http://127.0.0.1:{port}'})
    try:
        r = urllib.request.urlopen(req, timeout=60); t = r.read(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300]
print(call('POST', '/projects', {'name': 'Demo', 'repo_url': '/tmp/scraptron-test/demo-repo'}))
PY
```

Typical flow for an agent feature:
1. Make a small git repo (`git init`, one commit) under `/tmp/scraptron-test/`.
2. Create a project, then an agent (`provider: claude` or `codex`).
3. `POST /sessions` with a short prompt that makes the agent use the feature, e.g. "Call remember with 'X', then reply done".
4. Poll `GET /sessions/{id}` until the status is `idle` or `failed`, then read `messages`.

Look for:
- `tool` messages (the steps it took);
- `error` messages;
- refusals such as "requires approval" (Codex) or a tool missing from `--allowedTools` (Claude).

## 3. Screenshots

Start Chrome once, headless and pointed at a throwaway profile:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/scraptron-test/chrome >/dev/null 2>&1 &
SCRAPTRON_COOKIE_FILE=/tmp/scraptron-test/<name>/cookie node scripts/shot.mjs http://127.0.0.1:<port>/ceo /tmp/scraptron-test/ceo.png
LIGHT=1 SCRAPTRON_COOKIE_FILE=… node scripts/shot.mjs <url> out.png 6000 "document.querySelector('button[aria-label=Notifications]').click()"
```

Read the PNG with the Read tool to look at it. Check both themes and a narrow width (`WIDTH=390 HEIGHT=844`).

## 4. Clean up (always)

```bash
scripts/throwaway-server.sh stop <name>   # stops it, drops scraptron_<name>, removes /tmp/scraptron-test/<name>
pkill -f "remote-debugging-port=9333"     # if you started Chrome
```

Write what you checked live, and what you didn't, in HANDOFF.md.
