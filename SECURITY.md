# Security

Scraptron runs coding agents on people's machines and keeps their tokens, so security reports matter a lot to us.

## Reporting a vulnerability

**Don't open a public issue.** Report it privately on GitHub: the repository's **Security** tab → **Report a vulnerability**. Only the maintainers see it.

Please include:
- what an attacker can do, and what they need first (an account, a worker, an agent's output, network access);
- the steps or a small proof of concept;
- the version (`scraptron --version`) or commit, and whether the server runs locally or hosted (`SCRAPTRON_PUBLIC_URL`).

We answer within 7 days, keep you posted while we fix it, and credit you in the release notes unless you'd rather not be named. Please give us 90 days, or until a fix is released, before you publish.

## What counts

In scope: the server and web app, the worker and its sandbox (`src/worker/guard.rs`), `scraptron mcp` and `scraptron connect`, the installers, the Docker image and the files in `deploy/`.

Especially:
- one person seeing or changing another's projects, chats, agents, workers or secrets;
- a worker, an agent or agent output acting beyond its session (prompt injection that crosses an access check, reading the server's secrets);
- tokens or passwords ending up on a command line, in a URL or in a log;
- getting around sign-in, 2FA, invites, or hosted mode's rules.

Out of scope: what an agent does inside its own worktree with the permissions its person gave it, problems in Claude Code, Codex, Gemini CLI or Antigravity CLI themselves, and denial of service by someone who already has an account.

## Supported versions

Only the latest release gets security fixes. Workers update themselves from their server when idle.

How Scraptron protects things is described in [AGENTS.md](AGENTS.md) (Rules → Security) and [src/AGENTS.md](src/AGENTS.md).
