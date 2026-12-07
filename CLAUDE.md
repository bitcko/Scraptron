@AGENTS.md

## For Claude Code

- Project skills in `.claude/skills/` hold the step-by-step recipes. Use them:
  - `run-scraptron`: start, restart and sign in to the dev server.
  - `live-check`: a throwaway server and database, real agents, screenshots.
  - `backend-feature`: migration, route, access, API test.
  - `agent-tool`: a new Scraptron tool for agents or the manager.
  - `worker-message`: a new worker ⇄ server message.
  - `web-feature`: model → repository → view model → component → strings → test.
  - `finish-change`: checks, docs and commit.
- A Scraptron you use for real may be running on this machine (`scraptron serve` on :4780, data in `~/.scraptron`, database `scraptron`; an install from before the rename uses `~/.hq` and `agent_hq`). Don't create accounts in it, don't drop it, and don't touch its data. Use `live-check` (a throwaway server and database) to try things.
- Never type the owner's password. Test passwords are fine on throwaway servers.
- Read the local token from `~/.scraptron/token` (or `~/.hq/token`) inside a script (Python `urllib` with the `x-scraptron-token` header), never on a command line.
