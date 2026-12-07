# Plan: Gemini CLI, and MCP servers and skills for every agent

Written 2026-12-03. Sizes: **S** about a day, **M** a few days, **L** a week or more. Steps are in the order to build them; each says what it needs first.

## Goal

1. **Gemini CLI as a third tool**, next to Claude Code and Codex: an agent can run on any of the three, on any worker that has it.
2. **One library of MCP servers and skills**, kept in Scraptron. You add an MCP server or a skill once, give it to agents, teams or projects, and it works the same whatever the agent runs on (Claude Code, Codex or Gemini CLI). Scraptron writes each tool's own config for the session; nothing is set up by hand on each machine.
3. **Scraptron for other agent apps:** your own Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code can use Scraptron (see your projects and tasks, add tasks, ask the CEO Manager, start a chat) through Scraptron's MCP server and a set of Scraptron skills, installed with one command.

The rules don't change: everything stays on your machines, agents use the logins of the machine they run on, nothing reaches a command line or a log that shouldn't, and running anything on someone else's machine needs their share.

## What the tools support today (checked 2026-12-03)

| | Claude Code | Codex | Gemini CLI |
| --- | --- | --- | --- |
| Run without a person | `claude -p`, stream-json | `codex app-server` (JSON-RPC) | `gemini -p`, `--output-format stream-json` (events `init`, `message`, `tool_use`, `tool_result`, `error`, `result`); or ACP (`--acp`, JSON-RPC like Codex's) |
| Resume a chat | `--resume <id>` | `thread/resume` | `--resume`; ACP `session/load` support unclear |
| MCP servers | `--mcp-config <file>` (`mcpServers`), `--strict-mcp-config` | `mcp_servers` in the thread's config (we already pass it) | `mcpServers` in `settings.json` (user `~/.gemini`, project `.gemini/`); `--allowed-mcp-server-names` |
| Skills (`SKILL.md`, the Agent Skills standard) | `.claude/skills/<name>/` (project), `~/.claude/skills/` (user) | `.agents/skills/` (repo, searched up to the root), `~/.agents/skills/` (user) | `.gemini/skills/` or `.agents/skills/` (workspace), `~/.gemini/skills/` or `~/.agents/skills/` (user); experimental, turned on in settings |
| Permission | `--permission-mode`, `--allowedTools` | sandbox + approvals `never` | `--approval-mode`; `--sandbox` |

All three read the same `SKILL.md` format (a folder with a `SKILL.md` that has `name` and `description` in its front matter, plus any files it needs). All three speak MCP over stdio, and over HTTP for remote servers. So one copy of a skill or a server description can serve all three: only where it is written differs.

---

## Step 0. Check the unknowns (S) — done

Answers in [research/agent-tools-spike.md](research/agent-tools-spike.md). In short: Claude Code takes skills for one session with `--plugin-dir`, Codex's app-server with `skills/extraRoots/set`; Gemini CLI has no per-session skills folder and uses the worktree's `.agents/skills/` (hidden through `info/exclude`, in a trusted workspace); Gemini's MCP servers go in the worktree's `.gemini/settings.json`; Gemini resumes by id like Claude (`--session-id`, `--resume <uuid>`). Still open, for a machine with a Gemini sign-in: a real turn's events, adding instructions, and secrets in settings.


- **Why:** a few things are not documented well enough to build on.
- **What:** a throwaway script on one Mac, recorded in `docs/research/agent-tools-spike.md`:
  - Gemini CLI: the exact `stream-json` events of a turn with a tool call; resuming a headless chat by id (`--resume <id>` with `-p`, or ACP `session/load`); which is the better fit, `-p` per turn (like Claude) or one ACP process (like Codex); how to add instructions without replacing the system prompt (a context file outside the worktree, or `GEMINI_SYSTEM_MD`); the `--approval-mode` values and what each allows with `-p`; how to point it at a settings file for one session only (a system settings path in the environment, or a project `.gemini/settings.json`).
  - Skills for one session only, without touching the person's own `~/.claude`, `~/.agents` or `~/.gemini`: Claude Code `--plugin-dir` or `--add-dir`; Codex and Gemini an extra skills path in config. Fallback for all three: the skill folders written into the session's worktree (`.claude/skills/`, `.agents/skills/`) and hidden from git through `.git/info/exclude`.
  - Gemini's login: what an agent process needs from `~/.gemini` with a Google sign-in or `GEMINI_API_KEY`, and that `worker/guard.rs` leaves it readable.
- **Needs:** nothing.
- **Done when:** each question has an answer and a command that shows it.

## Step 1. One list of tools in the code (M) — done

Built as a `Tool` enum (`src/tools.rs`) with an exhaustive `match` wherever tools differ, instead of a `Runtime` trait: Claude Code restarts per message and Codex keeps one process, so a shared trait would have been a rewrite; a `match` gives the same guarantee (a new tool won't compile until every place handles it). The web has `PROVIDERS` and `Record<Provider, …>` maps for the same reason. Worker tools stay on the wire as before (a flattened map).


- **Why:** "claude" and "codex" are spelled out in about ten places (`validate.rs`, `access.rs`, `import.rs`, `protocol.rs` `Tools`, `routes/sessions.rs`, `routes/workers.rs`, `routes/team.rs`, `routes/agents.rs`, `worker/sessions.rs`, and the web). Adding a third means finding them all; a fourth would mean doing it again.
- **What:**
  - A `Tool` enum (`Claude`, `Codex`, later `Gemini`) in one module with its id, display name, program name and what it supports (resume, local models, skills, MCP). `validate::PROVIDERS`, `access::PROVIDERS` and `import::TOOLS` come from it.
  - In the worker, a `Runtime` trait that `claude.rs` and `codex.rs` implement: start or resume, send a turn, map its events to `SessionEvent`, stop. `sessions.rs` asks the trait instead of branching on `provider == "codex"`.
  - Workers report tools as a map by id instead of fixed `claude` / `codex` fields (`WorkerMsg::Tools`), read both ways for older workers.
  - The web gets the tool list from one place (`domain/models` `PROVIDERS` + names in `en.json`).
- **Needs:** nothing. No behaviour changes.
- **Done when:** all tests pass unchanged and `grep '"codex"'` finds only the Codex runtime and the tool list.

## Step 2. Gemini CLI as a third tool (L) — done (without a live Gemini sign-in)

Built as planned, with these choices: instructions open a chat's first prompt (Gemini can only replace its system prompt); Full auto works as Accept edits until Gemini's sandbox can run inside the worker's guard, so Gemini agents don't run shell commands or git; Gemini is an extra a worker isn't flagged for, and shares don't get it unless ticked; no import of Gemini agent files and no local models. Checked with a stand-in `gemini` in `tests/worker.rs`; a real chat still needs a machine signed in to Gemini.


- **Why:** some people have a Google account and not an Anthropic or OpenAI one; Gemini models are strong at some work.
- **What:**
  - `worker/gemini.rs`: finds `gemini`, runs one `gemini -p … -o stream-json` per turn like Claude Code (`--session-id <uuid>` on the first, `--resume <uuid>` after; `GEMINI_CLI_TRUST_WORKSPACE=true`), maps its events to `SessionEvent` (text, tool use, tool result, todos, questions, usage), and adds the agent's instructions without replacing Gemini's own.
  - Permission modes map to Gemini's `--approval-mode`: **Ask first** → `default` (with `-p`, anything needing approval is refused); **Plan only** → `plan` (read-only); **Accept edits** → `auto_edit`; **Full auto** → edits and commands inside Gemini's sandbox (`--sandbox`), with tool rules in a per-session `--policy` file. `yolo` without a sandbox is never offered, as `bypassPermissions` isn't for Claude.
  - Scraptron's own tools (`scraptron mcp`) reach Gemini through the worktree's `.gemini/settings.json` (`mcpServers.scraptron`, hidden from git; a settings file elsewhere is refused unless root owns its folder), and only them (`--allowed-mcp-server-names`) for the manager-like agents. The manager, Product Owner and Scrum Master stay on Claude Code.
  - Worker detection: `gemini --version` every minute like the others; the worker card lists it; a missing Gemini notifies the owner.
  - Shares: `gemini` joins the tools a share may allow (`worker_shares.providers`); existing shares don't get it unless the owner ticks it.
  - Agents: **Runs on** offers Gemini CLI; models are free text checked by `validate.rs` (for example `gemini-2.5-pro`); local models stay Claude Code and Codex only.
  - Import: Gemini's own agent files, if step 0 finds a stable format; otherwise later.
  - Usage: turns and hours from `result` stats; cost shown when Gemini reports it.
- **Needs:** steps 0 and 1.
- **Done when:** an API test runs a Gemini agent only on a worker that has Gemini; `tests/worker.rs` runs a stand-in `gemini` script through a turn, a resume and a stop; a live check (`live-check`) does a real Gemini chat that edits a file and uses `update_plan`.

## Step 3. A library of MCP servers (M) — done (without import and Test)

Built: migration 0040, `routes/mcp_servers.rs`, delivery to Claude Code, Codex and Gemini CLI (`worker/mcp_servers.rs`), the share's `allow_mcp`, and the Tools page. One rule added: a server goes only with its owner's own chats (`for_chat`), so giving one to a project never sends its keys to a teammate's machine. Not built yet: importing servers from a machine's configs, and the **Test** button.


- **Why:** agents need tools beyond files and the shell (a browser, a database, Figma, Sentry, Linear…). Today the only MCP server they get is Scraptron's own.
- **What:**
  - Migration: `mcp_servers` (owner, name, `transport` `stdio` or `http`, `command`, `args`, `url`, `env` names, `headers` names, notes) and `mcp_server_secrets` (the values of `env` and `headers`, encrypted with a key in `SCRAPTRON_HOME`, never sent to the web). Given to agents, teams or projects through `agent_mcp_servers`, `team_mcp_servers`, `project_mcp_servers`; an agent gets the union.
  - `validate.rs`: names `[a-z0-9-]`, not starting with `-`, not `scraptron`; commands and arguments checked like other command-line values; URLs `https` (or `http` on loopback).
  - At the start of each session, the server sends the agent's servers in the session's spec (`ServerMsg::Run`), and the runtime writes them where its tool reads them: Claude Code's `--mcp-config` file next to `scraptron` (and `mcp__<name>` in `--allowedTools` when the agent's mode allows it), Codex's thread `mcp_servers`, Gemini's worktree `.gemini/settings.json` (secrets through the process environment, not the file). Files with secrets are owner-only (`os.rs`) and removed when the session ends.
  - A changed server restarts the agent's process at its next turn (it goes into `Launch`).
  - **Someone else's machine:** a share gets `allow_mcp` (off by default), like `allow_git`. Without it, agents of the person it is shared with run there with Scraptron's tools only, and the chat says why.
  - Import: read the servers already set up on one of your own machines (`~/.claude.json` and `.mcp.json`, `~/.codex/config.toml`, `~/.gemini/settings.json`), shown for you to pick; secrets are asked for again, not copied.
  - **Test** button: the worker starts the server, lists its tools and stops it.
- **Needs:** step 1 (step 2 for Gemini).
- **Done when:** API tests cover access (yours only; 404 otherwise), validation, the share flag and that secrets never come back; a worker test shows each runtime gets the server; a live check has an agent on each tool call a stand-in MCP server.

## Step 4. A library of skills (M) — done (without import from a folder, git or zip)

Built: migration 0041, `routes/skills.rs` (text skills in the database, versioned, SKILL.md brought in from a file), delivery as step 0 found (`worker/skills.rs`), and the Skills card. Not built yet: importing from a folder on a machine, a git URL or a `.zip`; skills with binary files.


- **Why:** a skill teaches an agent how to do one kind of work (your release steps, your review checklist, your brand's voice). Written once, it should work whatever the agent runs on.
- **What:**
  - Migration: `skills` (owner, name, description, a version, the files as a bundle stored in `SCRAPTRON_HOME/skills/<id>/<version>/`, at most a few MB) and `agent_skills`, `team_skills`, `project_skills`.
  - Add a skill by: writing one in the app (a `SKILL.md` editor with a preview), importing from a folder on one of your own machines (`~/.claude/skills`, `~/.agents/skills`, `~/.gemini/skills`, or any folder you pick), from a git URL, or from a `.zip`. The `SKILL.md` front matter is checked (`name`, `description`); file names are checked (no `..`, no absolute paths, no links).
  - At the start of each session the worker gets the agent's skills (by id and version, fetched once and cached) and puts them where its tool looks: Claude Code a per-session plugin folder (`--plugin-dir`), Codex `skills/extraRoots/set` on its app-server, Gemini the worktree's `.agents/skills/scraptron-<name>/` hidden from git. The cache folder on the worker gets a write deny in `worker/guard.rs`. Gemini on a folder project (no git) has no way to hide them: remove them after each turn, or allow Gemini on git projects only at first. A skill never overwrites one of the project's own.
  - The agent's page and the chat list which skills it has; the agent's instructions name them, so a tool without automatic discovery still finds them.
  - Skills with scripts run them as the agent, under the agent's permission mode; a share's `allow_mcp` also covers skills with scripts.
- **Needs:** step 1.
- **Done when:** API tests cover access, validation and versions; a worker test shows a skill reaches each runtime and is gone after the session; a live check has an agent on each tool use a skill.

## Step 5. Scraptron in your other agent apps (M) — done

The HTTP address is `POST /api/mcp` (plain JSON answers, Bearer access token).

Built: access tokens (`read` / `write`, hashed, made in the browser only), the `person` tool list in `scraptron mcp` (13 tools over the ordinary `/api`), `scraptron connect` for all six apps with a Scraptron skill, and the Access tokens card on the Security page. One change from the plan: the token lives in one owner-only file (`<home>/access-token`) and app configs name the file (`SCRAPTRON_ACCESS_TOKEN_FILE`), so no app config holds the token and none reaches a command line. Not built yet: the HTTP `/mcp` address for apps that connect to a URL.


- **Why:** you work in Claude Code, Codex, Gemini CLI, Claude Desktop or Cursor all day. From there you should be able to ask "what is my team doing?", add a task, ask the CEO Manager to plan, or start a chat, without opening Scraptron.
- **What:**
  - **Personal access tokens:** made in Settings, named, with a scope (`read`, or `read and write`), shown once, stored hashed, revocable; they act as you, like the session cookie, and can't change accounts, sign-in, sharing or machines (as `auth::token_may` limits the local token).
  - **`scraptron mcp --mode person`:** a third tool list for people's own apps: list projects, tasks and agents; read a task or chat; add or move a task; message the CEO Manager and read its plan; start a chat with an agent; approve or decline a plan (write scope only). The token comes from the environment, never the command line.
  - **HTTP:** the same tools at `/mcp` on the server (Streamable HTTP), for apps that connect to a URL; the token in a header. On the network listener only with HTTPS or from loopback.
  - **`scraptron connect <app>`** (`claude`, `codex`, `gemini`, `claude-desktop`, `cursor`, `vscode`): makes a token if asked, and writes Scraptron into that app's MCP config (`claude mcp add`, `~/.codex/config.toml`, `~/.gemini/settings.json`, Claude Desktop's config, `.cursor/mcp.json`, VS Code's `mcp.json`) with the token in its `env`. It shows what it will change first and keeps a backup.
  - **Scraptron's skills:** a few `SKILL.md` skills that teach any agent how to use those tools well ("plan work with the CEO Manager", "file a bug as a task", "check on the team"), installed by `scraptron connect` into `~/.claude/skills` and `~/.agents/skills` (which Codex and Gemini read), or by `scraptron skills install`.
- **Needs:** nothing from steps 2–4; can be built in parallel with them.
- **Done when:** API tests cover tokens (scopes, revoking, what they may not do); `scraptron connect` is tested on a temporary home for each app; a live check uses Scraptron from Claude Code, Codex and Gemini CLI.

## Step 6. Screens (M, alongside steps 2–5) — done

The Tools page (MCP servers and skills, each with where it is used), the share's MCP setting, Gemini in Runs on, and Access tokens on the Security page. Team and project pages don't have their own Tools tabs: where a tool is used is picked on the Tools page.


- **Agents form:** Runs on: Claude Code, Codex or Gemini CLI; MCP servers and skills pickers (searchable), with what comes from its teams and projects shown greyed.
- **Teams and projects:** MCP servers and skills tabs.
- **A new Tools page:** the library: MCP servers (add, import, test, who uses each) and skills (write, import, versions, who uses each).
- **Workers:** Gemini in the tools list; shares get "Extra MCP servers and skills".
- **Settings:** personal access tokens; "Use Scraptron from…" with the `scraptron connect` command for each app.
- Strings in `en.json`; vitest tests on the in-memory repositories for each screen.

## Security, in one place

- MCP servers and skills with scripts run programs on a machine. Only the machine's owner, or someone whose share allows it, may run them there; admins get no shortcut.
- Secrets for MCP servers are encrypted at rest, sent only to the worker that runs the session, written to owner-only files, never logged, never returned by the API, and never on a command line.
- The agent can read its own MCP config (it runs as the same user). Say so on the form: give an agent only keys you would give it anyway.
- Names, commands, arguments, URLs and skill file paths go through `validate.rs`; none may start with `-`.
- A skill or MCP server is someone's instructions to an agent: treat imported ones like code from the internet (shown before saving, and the source kept).
- Personal access tokens are hashed, scoped, revocable, and can't manage accounts, sign-in, sharing or machines.

## Not in this plan

- A public marketplace of MCP servers or skills.
- Remote MCP servers that need an OAuth sign-in (only token headers for now).
- Other agent tools (Cursor's agent, Aider, OpenCode…): step 1 makes each one a new `Runtime`, decided later.
- Local models on Gemini CLI.

## Order and size

| Step | Size | Needs |
| --- | --- | --- |
| 0. Check the unknowns (done) | S | — |
| 1. One list of tools | M | — |
| 2. Gemini CLI | L | 0, 1 |
| 3. MCP server library | M | 1 |
| 4. Skills library | M | 1 |
| 5. Scraptron in other apps | M | — |
| 6. Screens | M | alongside 2–5 |

Steps 0, 1 and 5 can start at once; 3 and 4 can run side by side after 1.
