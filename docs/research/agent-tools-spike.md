# Spike: skills, MCP servers and Gemini CLI for one session

Step 0 of [AGENT-TOOLS-PLAN.md](../AGENT-TOOLS-PLAN.md), done 2026-12-03 on macOS with Claude Code 2.1.268, Codex 0.172.0 and Gemini CLI 0.72.0 (installed into a throwaway folder; no Gemini sign-in on this machine).

The test skill was a folder `spike-word/SKILL.md` (front matter `name`, `description`; the body: "answer with SPIKE PINEAPPLE-42"). A tool "used the skill" when its answer was that word to "What is the spike word? Use a skill if you have one; if you have none, answer NO SKILL."

## Answers

| Question | Claude Code | Codex | Gemini CLI |
| --- | --- | --- | --- |
| Skills for one session, nothing written to the person's home or the project | **Yes:** `--plugin-dir <dir>` (a folder with `.claude-plugin/plugin.json` and `skills/<name>/SKILL.md`). Used it; the skill is named `<plugin>:<skill>`. | **Yes, app-server only:** `skills/extraRoots/set {"extraRoots": ["<abs dir>"]}` after `initialize`. Listed and used. `codex exec -c 'skills.config=[{path=…}]'` does **not** add a skill (that list only turns found skills on or off). | **No** per-session folder: it reads `~/.gemini/skills`, `~/.agents/skills`, the workspace's `.gemini/skills` or `.agents/skills`, and extensions. Moving its home (`GEMINI_CLI_HOME`) would also move its sign-in. |
| Fallback: skills in the worktree, hidden from git | not needed | **Yes:** `.agents/skills/<name>/` + `.agents/skills/` in `.git/info/exclude`: `git status` stays clean, `codex exec` used it. | **Yes, in a trusted folder only:** `GEMINI_CLI_TRUST_WORKSPACE=true` (or `--skip-trust`); untrusted, it finds "No skills". `gemini skills list` showed `.agents/skills/spike-word` with the git status clean. |
| MCP servers for one session | `--mcp-config <file>` (today) | thread `config.mcp_servers` (today) | **Workspace** `.gemini/settings.json` with `mcpServers`, hidden from git like the skills: `gemini mcp list` showed it. `GEMINI_CLI_SYSTEM_SETTINGS_PATH` is **refused** unless the file's folder is owned by root ("Parent directory … is insecure"). `--allowed-mcp-server-names` limits which run. |
| Resume a chat by id | `--session-id` / `--resume` (today) | `thread/resume` (today) | **Yes:** `--session-id <uuid>` starts a session with our id; `--resume <uuid>` finds it again (`findSession` matches the UUID, sessions are kept per project folder). Same model as Claude. |
| Headless output | stream-json (today) | JSON-RPC (today) | `-p … -o stream-json`: one JSON object per line. `init` {`session_id`, `model`}; `message` {`role`, `content`, `delta`}; `tool_use` {`tool_name`, `tool_id`, `parameters`}; `tool_result` {`tool_id`, `status`, `output`, `error`}; `error`; `result` {`status`, `error`, `stats`}. Also `--acp` (Agent Client Protocol), not needed given resume by id. |
| Permission modes | (today) | (today) | `--approval-mode default \| auto_edit \| yolo \| plan` (`plan` is read-only); `--sandbox`; tool rules through `--policy <file>` (the policy engine; `--allowed-tools` is deprecated). |
| Sign-in | machine's login | machine's login | the machine's `~/.gemini` (Google sign-in) or `GEMINI_API_KEY` / Vertex variables. Without one, `-p` stops at once with "Please set an Auth method…". |

## What this means for the plan

- **Gemini runs like Claude Code**, one `gemini -p … -o stream-json` per turn, `--session-id` on the first and `--resume <id>` after. ACP isn't needed.
- **Skills:** Claude Code gets a per-session plugin folder (`--plugin-dir`); Codex gets `skills/extraRoots/set` on its app-server. Gemini is the one that needs the worktree: `.agents/skills/scraptron-<name>/` (so a project's own skills are never overwritten) plus an `info/exclude` line, and `GEMINI_CLI_TRUST_WORKSPACE=true`. In a worktree `info/exclude` lives in the shared git folder, so one line covers every chat.
- **Folder projects (no git)** have no `info/exclude`: a Gemini agent's skills and settings would appear in the person's folder while it runs. Either remove them at the end of each turn, or keep Gemini to git projects at first.
- **MCP for Gemini** goes in the worktree's `.gemini/settings.json`. Secrets must not be written there: pass them in the process's environment and refer to them from the file (Gemini expands `$VAR` in settings; to be checked with a real server).
- **Skills cache on the worker:** `<SCRAPTRON_HOME>/skills/<id>/<version>/` is readable by agents today (`worker/guard.rs` denies only `token`, `secret.key`, `mcp/`, `agents/`, `codex-threads/`, `postgres/`). Add a write deny for `skills/` so one agent can't change another's skill.
- The person's own skills (`~/.claude/skills`, `~/.agents/skills`) are also seen by agents (40 skills listed by Codex here). That is today's behaviour too; worth saying on the agent form.

## Still open (needs a Gemini sign-in)

- A real Gemini turn: the event order with a tool call, how `update_plan` / `ask_user` show up, and the `stats` fields for usage.
- Adding Scraptron's instructions without replacing Gemini's system prompt (`GEMINI_SYSTEM_MD` replaces it). Candidate: the instructions as `GEMINI.md` in a per-session folder passed with `--include-directories`, and `context.loadMemoryFromIncludeDirectories: true` in the workspace settings.
- `$VAR` expansion of MCP secrets in workspace settings, with a real MCP server.
- What `plan` and `default` approval modes do with `-p` when a tool needs approval (expected: refused, like Claude).

## How to repeat it

```bash
# Claude Code: a skill for this run only
claude -p --model haiku --output-format stream-json --verbose --plugin-dir ./plugin "What is the spike word? Use your skills."
# Codex: the worktree fallback
codex exec --sandbox read-only --json "What is the spike word? …"     # with .agents/skills/spike-word in the repo
# Codex app-server: initialize → skills/extraRoots/set {"extraRoots": ["/abs/skills"]} → thread/start → turn/start
# Gemini: discovery without signing in
GEMINI_CLI_TRUST_WORKSPACE=true gemini skills list
GEMINI_CLI_TRUST_WORKSPACE=true gemini mcp list                        # with .gemini/settings.json in the repo
```
