# Scraptron: architecture proposal

> The original design and the plans made step by step. For how the code works now, read [CODEMAP.md](CODEMAP.md); where they differ, CODEMAP and the code win.

Draft for approval. Named **Scraptron** (earlier on 2026-11-30: Scrapyard, and before that Agent HQ), a new repo at `~/Documents/projects/agent-hq`. It reuses Agent Office (3D office, hooks, chat streaming) and Hive's worker pattern and Claude Code launcher.

You are the CEO. The app manages projects, teams, AI agents and tasks. Real Claude Code and Codex runs happen on **workers**: this Mac by default, plus any machines you add.

## Decisions so far

| Topic | Choice |
| --- | --- |
| Frontend | React + Vite + TypeScript in Clean Architecture + MVVM (Hive's web layout): zod models, repositories returning `Result`, one view-model hook per feature; Tailwind, Radix, TanStack Query, React Router, react-hook-form, use-intl; 3D office with three.js (react-three-fiber) |
| Backend | Rust + Axum, one binary `scraptron` with modes `serve`, `worker`, `mcp` (like Hive's `hive` / `hive agent`) |
| Database | PostgreSQL 17 in Docker Compose (Docker 29 is installed); sqlx with versioned migrations |
| Agent runtimes | Real Claude Code and Codex CLIs on workers: one long-lived process per open session |
| Workers | This Mac is the built-in local worker; more machines join with a token (Hive-style dial-out WebSocket) |
| Workspaces | A project is a git repo; each worker keeps a clone; every session gets its own git worktree and branch |
| CEO Manager | A Claude Code session on the local worker with app tools over MCP; it only proposes, you approve |
| Office view | Kept: rooms = teams, desks = agents, a lobby joining them, live status, click to chat |
| MVP | Core management, direct agent chat, CEO Manager with approvals, remote workers |

## Pieces

```
                 ┌──────────────── browser (React) ────────────────┐
                 │ Dashboard · Projects · Teams · Agents · Tasks   │
                 │ CEO Manager · Office (3D) · Workers             │
                 └───────────────┬─────────────────────────────────┘
                     HTTP + WS (127.0.0.1, token)
┌────────────────────────────────▼───────────────────────────────────┐
│ scraptron serve (Axum)                                                    │
│  REST API · UI event stream · worker hub · session dispatcher       │
│  plan/approval engine · activity log · hook intake (optional)      │
└──────┬───────────────────────────────┬────────────────────┬────────┘
   sqlx│                       WS (Bearer worker token)      │stdio MCP
┌──────▼──────┐        ┌───────────────▼───────────┐  ┌──────▼──────────┐
│ PostgreSQL  │        │ scraptron worker (this Mac, more) │  │ scraptron mcp (PM tools)│
│ (Docker)    │        │ git clone + worktrees      │  │ used by the PM's │
└─────────────┘        │ claude -p (stream-json)    │  │ Claude Code run  │
                       │ codex app-server (JSON-RPC)│  └──────────────────┘
                       └────────────────────────────┘
```

- **`scraptron serve`:** API, a UI event stream (server-sent events or WebSocket), the worker hub, the dispatcher (which worker runs which session), the plan/approval flow and the activity log. It serves the built React app. It starts the local worker by itself.
- **`scraptron worker`:** dials `wss://<server>/api/worker/connect` with `Authorization: Bearer scraptron_wkr_…`. It reports its OS, the `claude` / `codex` / `git` versions and whether each is signed in (rechecked every 10 min). It manages workspaces and runs sessions, and sends back events, status, approval requests and diffs.
- **`scraptron mcp`:** a stdio MCP server that gives the CEO Manager's Claude Code session tools to read the app and propose plans. It uses a narrow token: it can't approve its own plans.

## Data model (Postgres)

| Table | Key fields |
| --- | --- |
| `projects` | name, description, status (`active`, `paused`, `done`), repo_url, default_branch, created_at |
| `teams` | name, description, color (room colour in the office) |
| `agents` | name, avatar, role, instructions, provider (`claude` \| `codex`), model, permission_mode, preferred_worker_id |
| `team_members` | team_id, agent_id |
| `project_teams`, `project_agents` | assignments |
| `tasks` | project_id, title, description, status (`proposed`, `approved`, `queued`, `running`, `review`, `done`, `rejected`, `failed`), assignee agent_id, plan_id, session_id |
| `plans` | project_id, request (your words), summary, status (`pending`, `approved`, `partly_approved`, `rejected`), pm_session_id |
| `workers` | name, token_hash, hostname, os, tools (jsonb), is_local, last_seen, status |
| `sessions` | agent_id, project_id, task_id?, worker_id, provider, provider_session_id (Claude session id / Codex thread id), worktree_path, branch, base_commit, status, cost_usd, started_at, ended_at |
| `messages` | session_id, seq, role (`user`, `assistant`, `tool`, `approval`, `error`, `meta`), content (jsonb), ts |
| `activity` | project_id?, agent_id?, kind, payload (jsonb), ts |

Agents are defined in the app, not in `~/.claude/agents`. There is an "Import from ~/.claude/agents" button to bring your 17 existing agents in.

## Worker protocol (WebSocket, JSON text frames, Hive-style `{type, …}`)

Worker → server:
- `hello`: `name, version, os, tools{claude, codex, git}`.
- `tools`: a refresh of the same tool list.
- `session_event`: `session_id, seq, event`. Events are streamed text, tool use, results and cost.
- `session_status`: `starting`, `running`, `idle`, `stopped`, `failed`, plus an error message.
- `approval_request`: `session_id, request_id, kind, detail` (Codex command or file approvals).
- `diff`: `session_id, files[], patch`.

Server → worker:
- `start_session`: `session_id, provider, agent{instructions, model, permission_mode}, project{repo_url, branch}, prompt, resume_id?`.
- `send`: `session_id, prompt`.
- `stop`: `session_id`.
- `approval_reply`: `request_id, decision`.
- `get_diff`: `session_id`.
- `close`: `session_id` (ends the process and keeps the worktree).
- `remove_worktree`: `session_id`.

## Workspaces on a worker

- **Repo clone:** `~/.scraptron/workspaces/<project-slug>/repo`, a bare clone kept up to date with `git fetch`.
- **Per-session worktree:** `~/.scraptron/workspaces/<project-slug>/wt/<session-id>` on branch `scraptron/<agent>/<short-id>`, cut from `default_branch`.
- **Diff review:** the session view shows `git diff <base_commit>...HEAD` from the worker. From there you can merge it into the default branch locally, push it, or open a PR with `gh`. Each of those is a button you click; none happens automatically.
- **Open in a tool:** an "Open in Claude Code / Codex / Finder / VS Code" button on a worker that is this Mac.

## Running the agents (on the worker)

**Claude Code:** one process per open session:

```
claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
       --session-id <uuid> | --resume <uuid>
       --append-system-prompt <agent instructions + project context>
       --permission-mode <manual|plan|acceptEdits|auto> --permission-prompts none
```

- The process runs in the worktree.
- Each prompt goes in as one stdin JSON line. Output events are parsed as in Hive's `ai/claude.rs`, which can be reused.
- Stop kills the process group. The next message resumes the session.

**Codex:** `codex app-server` over stdio (OpenAI's official JSON-RPC interface):
- one thread per session with the worktree as its folder; turns with streamed events; `interrupt` for Stop;
- Codex's approval requests show up in the app as Approve / Decline buttons.

Codex isn't installed on this Mac yet (`npm i -g @openai/codex`, then `codex login`). The Workers page shows install steps for anything missing.

Both runtimes:
- run with an argument array and no shell;
- read prompts from stdin or JSON-RPC, never from the command line;
- never use `bypassPermissions` by default.

## CEO Manager

1. You write, for example, "Start working on the authentication system for MyApp".
2. The PM is a long-lived Claude Code session on the local worker with `scraptron mcp` tools:
   - `list_projects`, `get_project`, `list_teams`, `list_agents`, `list_tasks`;
   - `propose_plan(project, summary, tasks[{title, description, agent, depends_on?}])`;
   - `get_session(session_id)`, `get_session_result(session_id)`, `post_report(text)`.
3. The plan shows as a card in the chat. You approve, edit (agent, wording) or reject each task, then click **Start approved**.
4. The server creates the sessions on suitable workers, one worktree each, and runs the first prompt.
5. When a session finishes, fails or waits for an approval, the server sends the PM a short message. The PM reads the result and reports to you in the chat.
6. Tasks move to `review` with a diff. You mark them done, or send the agent back with feedback.

The PM never starts work itself: `propose_plan` is its only write tool.

## Office view (kept from Agent Office)

- **Layout:** rooms = teams (wood or carpet floors, windows, door, plants, whiteboard, meeting table), a lobby joining them, and a desk per agent with the human figures.
- **Project tabs** filter what lights up.
- **Live status:** a desk glows while the agent has a running session, and the speech bubble shows the task and current tool.
- **Click:** clicking a person opens their chat panel.
- **Navigation:** the top bar and keys 1–n move between rooms; orbit, WASD and click-to-zoom stay.
- **Hooks (optional, later):** Claude Code sessions you run outside the app can still show up, with your own sessions as the "you" desk.

## Web app layout (Clean Architecture + MVVM)

Same structure as Hive's web app (`hive/web/README.md`), with Vite in place of Next.js:

| Folder | Holds |
| --- | --- |
| `src/app/` | routes: thin pages rendering one feature screen |
| `src/features/<name>/` | `use-<name>-view-model.ts` (TanStack Query reads, `useCommand` / `useAction` writes) + presentational components |
| `src/composition/` | `container.ts` (the only place data classes are built), `providers.tsx` (DI, query client, i18n, toasts, confirm) |
| `src/domain/` | zod models, `Result`, `AppError`, repository interfaces, pure services (board grouping, form checks) |
| `src/data/` | http client, remote services (raw JSON), repositories: `*.impl.ts` (API) and `*.local.ts` (in-memory, tests and `VITE_DATA_MODE=local`) |
| `src/ui/` | atoms, molecules, organisms, theme, formatters, `errorMessage` (API's own 400/404/409 text, else a translated fallback) |
| `src/i18n/messages/en.json` | every user-facing string |

The data flow is RemoteService → Repository (zod parse, `Result`, never throws) → view-model → component. Tests render screens with `renderApp()` on the in-memory repositories.

## UI navigation

| Page | What it shows |
| --- | --- |
| Dashboard | counts, active sessions, pending and completed tasks, recent activity |
| Projects | list → project page (description, status, repo, teams, agents, tasks board, sessions, activity) |
| Teams | members, projects |
| Agents | agent page (role, instructions, provider, model, permissions, projects, sessions, chat) |
| Tasks | board by status, filter by project or agent |
| CEO Manager | PM chat with plan cards |
| Office | the 3D view |
| Workers | machines, tools status, add worker |

Chat panel:
- streamed output, tool lines, Stop, and continuing a session;
- the session list per agent and project;
- approval buttons (Codex) and the diff tab.

## Security (local first)

- **UI:** the server listens on `127.0.0.1` with a random token per start put into the page, plus `Host` and `Origin` checks and a CSP, as in Agent Office.
- **Worker listener:** remote workers need the server reachable on your network. That's a second listener (`--worker-listen 0.0.0.0:4781`) that only serves `/api/worker/*`. It is off until you add a remote worker. Worker tokens are shown once, stored hashed and can be revoked.
- **Commands and paths:** every process is started from an argument array. Agent names, providers and permission modes are checked against fixed lists. Worktree paths are built by the worker, never taken from the client.

## Build order

1. **Foundation:** Cargo workspace, `web/` app, Postgres compose and migrations, CRUD for projects, teams, agents and tasks, the dashboard, and the import of `~/.claude/agents`.
2. **Local worker + Claude sessions:** worker protocol, git worktrees, the chat panel with streaming, Stop, resume, session history and diff review.
3. **Office view:** port the 3D office (rooms = teams) into React, with live desks and click-to-chat.
4. **CEO Manager:** `scraptron mcp`, plans, approvals, dispatch, monitoring and reports.
5. **Codex runtime:** `codex app-server`, approvals in the UI (needs Codex installed and signed in).
6. **Many workers:** add machines with a token and installer, a network listener for workers, worker choice and capacity.
7. **Users and sharing:** accounts, project members with roles, workers shared with permissions (see "Steps 6–7" below).

Each step ends with a working app, tests and a commit.

## Open points (sensible defaults unless you say otherwise)

- Ports: UI/API 4780, worker listener 4781 (off by default), Postgres 5445 (5432–5434 are used by other projects here), so they don't clash with Hive or Agent Office.
- Agent Office keeps running until Scraptron's office view replaces it.

## Steps 6–8: many workers (done), users and sharing (done), hosted server (done, running)

Based on Hive (`hive/docs/WORKER_GUIDE.md`, migrations `0020_worker_sharing`, `0021_project_sharing`). Scraptron adds per-share permissions, which Hive does not have (a Hive share covers the whole worker).

### Step 6: many workers
- **Add a worker:** Workers → **Add a machine** (name; you become its owner). It shows a one-line installer with a one-time token (`curl …/install.sh | SCRAPTRON_SERVER=… SCRAPTRON_WORKER_TOKEN=… bash`). That downloads `scraptron`, saves `~/.scraptron/worker.env` (owner-only) and starts `scraptron worker`, optionally as a LaunchAgent or systemd service. Tokens are stored hashed and can be revoked.
- **Network listener:** the server keeps the UI on 127.0.0.1. A second listener (Workers → Other machines; saved in `settings.worker_listen`, off by default) serves only the worker socket, `/install.sh` and `/download/scraptron`; use a private network such as Tailscale (HTTPS is not built in yet).
- **Choosing a worker:**
  - Each project has a preferred worker (or "any of mine"), and each session or chat shows which worker runs it.
  - Workers have a capacity (max concurrent sessions); when the preferred one is full, the session goes to another allowed worker.
- **Workers page:** online/offline, tools (Claude/Codex installed and signed in), running sessions, capacity, revoke.

### Step 7: users and sharing (done; as built: invites are links, no email sending yet; two-factor sign-in not yet)
- **Accounts:**
  - `users` table (email, name, argon2 password hash, role `admin` | `member`). The first start creates the owner account; there is a login page.
  - An HttpOnly, SameSite=Strict session cookie replaces the per-start page token. The Origin and Host checks stay. Logins are rate-limited; two-factor sign-in comes later.
- **Ownership:** projects, teams, agents and workers get an `owner_id`. The activity log records which user did what.
- **Projects:** private by default.
  - Members have a role:
    - `viewer`: see the office, tasks and chats;
    - `editor`: chat with agents and add or assign tasks;
    - `manager`: also approve plans, change settings and share.
  - Invites go by email (or a copyable link): only a hash is stored, they expire after 7 days, and only the account with that email can accept. Members can be removed or leave.
- **Workers:** private to their owner. **Share with permissions**, per person:
  - `access`: `view` (see status and sessions) or `run` (start sessions on it).
  - `providers`: which tools they may use there (Claude Code, Codex), always with the owner's logins on that machine, as the UI states.
  - `max_permission_mode`: the most an agent may do there (`manual` < `plan` < `acceptEdits` < `auto`).
  - `projects`: any project, or a list.
  - `max_sessions`: how many of their sessions may run there at once.
  - Shares use invites like projects; you can cancel, revoke or leave. Revoking stops that person's running sessions on the worker.
- **Agents and teams:** visible to members of the projects they work on. Only the owner or an admin edits an agent's instructions.
- **Server-side checks on every session start:**
  - the user's project role allows it (`editor`+);
  - the worker share allows the provider, the project and the session count;
  - the effective permission mode is the strictest of the agent's mode and the share's maximum.

  The UI shows why a disabled button is disabled.
- **Manager:** the CEO Manager acts as the user who chats with it. It proposes plans only for projects that user may edit, and approving needs the `manager` role on the project.

### Step 8: hosted server, workers connect remotely (built as described; deployment guide in docs/HOSTING.md. Changed from this plan: TLS is at Caddy on the instance; the setup code is in the log and `SCRAPTRON_HOME/setup-code`, with no `scraptron setup-code` command)

Like Hive (`hive/docs/AWS_SETUP.md`, `AGENT_PROTOCOL.md`): the server runs in the cloud and every worker **dials out** to it over a WebSocket (`wss://`), so offices and laptops need no inbound ports and no VPN. Scraptron's worker protocol is already outbound (`scraptron worker` → `/api/worker/connect`, Bearer token, JSON frames), so the protocol stays. What changes:

- **Server on EC2** (one instance, in the project's selected Region):
  - Docker compose: Postgres, `scraptron serve`, and Caddy (or an ALB) in front.
  - TLS at Caddy, or at Cloudflare like Hive ("Full (strict)" with an origin certificate, not Flexible).
  - Security group: 443 only (and 22 from your IP, or SSM instead).
  - Backups of the Postgres volume, or RDS later.
- **One public listener, `SCRAPTRON_PUBLIC_URL`** (e.g. `https://scraptron.example.com`): app, API, worker socket, installer and binaries on one origin behind the proxy.
  - The "this Mac" listener rules (Host allow-list, local token, setup only from this Mac) become `--hosted` rules: Host = `SCRAPTRON_PUBLIC_URL`'s host, the cookie gets `Secure`, and there is no local token over the network.
  - First-time setup uses a one-time setup code printed in the server log (`scraptron setup-code`) instead of "from this Mac".
- **No local worker on the server:** the EC2 box has no Claude Code or Codex logins, so `scraptron serve --hosted` never starts one. Every agent runs on people's own machines (workers), with their own logins, exactly as with step 6–7 shares.
- **Worker changes (`scraptron worker`):**
  - `wss://` and `https://` support (today `tokio-tungstenite` and `ureq` are built without TLS): add rustls with the system roots.
  - Ping and pong every 20 s, and treat a silent socket as gone after 60 s. Proxies such as ALB and Cloudflare close idle connections, and a sleeping Mac must show as offline.
  - Reconnect with backoff (already there). Sessions that were running are reported stopped, then resume with `--resume` / `thread/resume` on the next message (already there).
  - Self-update like Hive: the server announces its `scraptron` version; the worker waits until idle, downloads, checks and restarts.
- **Installer and binaries:** the server can no longer hand out "its own binary" (EC2 is Linux; workers are Macs). Build `scraptron` per platform (`aarch64-apple-darwin`, `x86_64-apple-darwin`, `x86_64/aarch64-linux`) into `dist/workers/`, and serve the one matching `uname -s`-`uname -m`.
- **The CEO Manager:** it can't run "on this Mac" any more.
  - It runs on the requester's own worker, like any agent.
  - Its MCP tools call `SCRAPTRON_PUBLIC_URL/api/pm/*` over HTTPS, with the per-conversation manager token (step 7 already scopes it to one conversation and person). That needs ureq with TLS.
  - `pick_worker` for the manager: the person's own online worker with Claude Code, instead of the local one.
- **Repositories:** a folder path (`~/Documents/projects/app`) only means something on one machine. Hosted projects need a git URL (`git@…` / `https://…`) that each worker can clone with its own git credentials. The project form says so, and a worker without access reports the clone error.
- **Live updates:** SSE (`/api/events`) through the proxy needs buffering off and long timeouts (Caddy: `flush_interval -1`); the worker socket needs WebSocket upgrade allowed.
- **Costs and limits** (new AWS experience): one small instance (e.g. t4g.small) plus an EBS volume and data transfer; it counts against the project's spend limit, if one is set. Lambda, App Runner and the like are not needed.
- **Unchanged:** the 3D office, chat, plans, roles and shares; workers still need Claude Code / Codex and git signed in on that machine.

## Linking repositories to a remote (plan)

**Today:**
- A project's repository is a git URL or a folder. Workers check it (`/api/repos/check`) and report whether a folder is linked to a remote (GitHub or other).
- Each workspace is a clone with worktrees: a folder's own remote becomes `origin` and the folder itself `folder`, new branches start from the remote's base branch, and agents with git access can pull, merge, push their branch and open PRs with `gh`.
- A local-only folder works for agents on that one machine, but nothing can be pushed.

**Next steps, in order:**

1. **Link a local-only repository from the app.** (built: `LinkRepo` → `Linked` worker messages, `POST /api/projects/{id}/link-repo`, the project page dialog; the remote is read back from the folder rather than stored in a `projects.remote_url` column yet) The project page shows "Local only" with a **Link to GitHub** button. The worker that has the folder then:
   - checks `gh auth status` (if it isn't signed in, it shows the `gh auth login` line to run there);
   - asks for the owner (user or org), the repository name and private/public;
   - runs `gh repo create <owner>/<name> --private --source <folder> --remote origin --push` (or `git remote add origin <url> && git push -u origin <branch>` for an existing empty repository);
   - stores the remote URL on the project (`projects.remote_url`) and re-runs the check.

   A worker message `LinkRepo { folder, owner, name, visibility }` returns the URL or the error. Admins and project managers only.
2. **Prefer the remote in workspaces.** Once a project has a remote URL, workers clone from it instead of from the folder. That makes the project work on every worker, not just the one with the folder, and it is required on a hosted server. The folder stays as an optional "local checkout" for that machine.
3. **Credentials per worker.** Pushing uses that worker's own credentials (SSH key, credential helper, or `gh auth setup-git`); Scraptron never stores them.
   - The Workers page shows, per worker, whether git can push to GitHub and whether `gh` is signed in.
   - Shared workers keep using their owner's credentials, and the share setting says so (as it does for Claude and Codex logins).
4. **Pull requests as a first-class step.**
   - When a task's session finishes with commits, offer **Push and open PR** on the task. The agent, or Scraptron directly with `git push` + `gh pr create`, opens it, and the PR link is stored on the task (`tasks.pr_url`).
   - Show PR status (open, checks, review, merged) by asking the worker to run `gh pr view --json`, and move the task to done when the PR is merged.
   - Buttons: **Merge** (`gh pr merge --squash`, project managers only), **Close**, **Update from base** (pull base, then push).
5. **Codex pushes.** Run git push and gh for Codex sessions through Scraptron after the turn (the worker pushes the branch), because Codex's sandbox has no network.
6. **Other hosts.** GitLab and Bitbucket the same way with `glab`, or plain git with an HTTPS token from a credential helper.
