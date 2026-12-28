# Install on your machine

One line installs Scraptron and starts it: the server, the web app and this machine's worker, with a database of its own.

## Before you start

- **An agent tool, signed in:** [Claude Code](https://docs.anthropic.com/en/docs/claude-code), Codex, Gemini CLI (with an API key) or Antigravity CLI (`agy`, with a Google sign-in). Agents use the tool's own sign-in on each machine.
- **git**, signed in to where your repositories are (an SSH key or a credential helper).

## macOS and Linux

In Terminal:

```bash
curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh
```

## Windows

In PowerShell:

```powershell
irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex
```

Install Claude Code with its own installer on Windows (`irm https://claude.ai/install.ps1 | iex`): npm's `claude.cmd` can't take an agent's instructions.

## What the installer does

- Downloads one `scraptron` file to `~/.scraptron/bin`.
- Installs Postgres when the machine has none (Homebrew, apt, dnf, apk, pacman or winget). With no `DATABASE_URL`, Scraptron keeps its own database in `~/.scraptron/postgres`, on `127.0.0.1` only.
- Starts `scraptron serve` on <http://localhost:4780>.

Options go just before `sh`: `… | SCRAPTRON_NO_START=1 sh` installs only, and `… | SCRAPTRON_VERSION=v1.2.3 sh` picks a release. On Windows, run `$env:SCRAPTRON_NO_START='1'` or `$env:SCRAPTRON_VERSION='v1.2.3'` first.

## Create your account

Open <http://localhost:4780>. The first account is the owner (an admin). The app opens on a new chat, with **First steps** under the box to walk you through the rest. Later, **Settings → Overview** shows cards for your projects, teams, agents and the agents working now, your tasks by status, and charts of the last 14 days: agents' turns and tasks finished per day.

::shot first-steps | A new chat with the First steps checklist under it

The gear next to your name opens **Settings**: your account, security, notifications and appearance; the company's overview, agents, teams, tools, usage and (for admins) people; and your workers. **Back to chats** leaves it. When these docs name one of those pages, it is there.

## Run it from the source

For contributors: needs Docker, Rust (stable) and Node 22.

```bash
cp .env.example .env && (cd web && npm ci) && make dev
```

Open <http://localhost:5173>. This starts Postgres in Docker on `127.0.0.1:5445`, the API on `127.0.0.1:4780` and the web app on `:5173`. `make serve` runs one process with the built web app on `:4780`.

## What can go wrong

- **Claude Code "not installed"** on the Workers page: install the tool on that machine and sign in; the worker looks again every minute, no restart needed.
- **Port 4780 is busy:** set `SCRAPTRON_PORT` before starting.
- **An agent can't clone:** run `git clone <the repository>` yourself on that machine first, so its sign-in works.

Next: [your first project and agent](/docs/get-started/first-project).
