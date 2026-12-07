# How Scraptron works (code map)

This is how the main flows work in the code as it is now. `ARCHITECTURE.md` holds the original design and the plans made along the way; where they differ, this file and the code win.

## Processes

```
browser ──HTTP + SSE──▶ scraptron serve (Axum, :4780) ──sqlx──▶ Postgres (:5445)
                           ▲  │
             WebSocket     │  │ ServerMsg (Run, Stop, CheckRepo, ListDir, …)
     (worker token)        │  ▼
                        scraptron worker (this Mac: started by scraptron serve; others: install.sh on macOS/Linux, install.ps1 on Windows)
                           │ spawns per chat
                           ├─ claude -p … --mcp-config ~/.scraptron/mcp/agent-<session>.json
                           └─ codex app-server (thread config: mcp_servers.scraptron)
                                  │ both start
                                  ▼
                               scraptron mcp (stdio MCP server) ──HTTP /api/pm/* with the chat's token──▶ scraptron serve
```

## A request

`auth::guard` (`src/auth.rs`) checks every request before any handler runs:
1. The Host and Origin must be the app's own, so other websites and cross-site writes are refused.
2. It identifies the caller:
   - the `scraptron_session` cookie (a person);
   - the local token `x-scraptron-token` from `~/.scraptron/token` (the first admin, on this machine only, for everyday work);
   - a worker token (the worker socket and downloads only);
   - a pm token (`x-scraptron-pm-token` + `x-scraptron-pm-session`, for `/api/pm/*` only).
3. The handler then checks access through `src/access.rs` and answers 404 for anything the caller may not see.

## A chat (session) from start to finish

1. **Start.** `POST /api/sessions` (or a task start, or the manager) calls `sessions::start_chat` (a task: `start_task`):
   - `pick_worker` picks an online worker the person may use that has the agent's tool (Claude Code or Codex) and room. It prefers the project's preferred worker, then this Mac's.
   - `specs` builds the `AgentSpec`: the instructions, plus the person's custom instructions for the manager, the model, the permission mode (capped by a worker share) and git access. Then `task_brief` (open tasks) and `memory_brief` (notes) are appended.
   - It inserts the `sessions` row (and claims its task) in one transaction, adds the first user message, then sends `ServerMsg::Run { new: true }`.
2. **Worker** (`src/worker/mod.rs`):
   - It prepares the workspace: a clone or folder under `~/.scraptron/workspaces/<slug>`, then a worktree on branch `scraptron/<agent>/<n>`. A local folder's origin becomes `upstream`.
   - It writes the MCP config and starts Claude Code (`claude.rs`) or Codex (`codex.rs`).
   - It reports `Status` (`starting` → `running`) and streams `Event`s: TextDelta, TextDone, Tool, Todos, Question, Result.
3. **Server** (`routes/workers.rs` `handle`):
   - Saves messages in `session_messages`, with roles `user`, `assistant`, `tool`, `todos`, `question`, `agent`, `meta` and `error`.
   - Keeps streaming text in `hub.live`.
   - Emits `UiEvent`s. The SSE `/api/events` sends each person only the events of sessions they can see, and their own notifications.
4. **Browser:** `LiveEventsProvider` gets the events. The chat reduces `delta` / `message` / `queue` events into the open session (`reduceSession`), and lists refresh by query key.
5. **Turn ends.** The worker's `Status idle` (or `failed` / `stopped`) leads to:
   - `notify::turn_ended`: "Sara replied", or an error notification. Task sessions get "finished" from step 3 below instead.
   - `manager::on_session_settled`, which does, in order:
     1. `team::after_turn`:
        - replies go to agents that asked this one something;
        - on `idle`, the person's queued messages are sent (`sessions::flush_queue`), or else the next message in the agent inbox is delivered.
     2. Updates waiting for the manager are delivered (`team::deliver_notes`).
     3. A task session moves its task to `review` / `failed` (stopped: back to `approved`), notifies the person, and tells the plan's manager chat.
     4. Queued tasks start in the room it left (`scheduler`).
   - A session its worker can't report on (gone, removed, never told) goes the same way through `sessions::interrupt`.
6. **Next message.** `POST /sessions/{id}/messages` calls `send_or_queue`:
   - While the agent works, the message waits in `session_queue`.
   - Otherwise `continue_inner` sends `Run { new: false }`. The worker reuses the live process or resumes it (`--resume` / `thread/resume`).
   - If the tasks or notes changed since the chat last heard, the prompt is prefixed with an "[Scraptron update …]" block. The running process doesn't reload its instructions, so this is how the agent finds out.

## Scraptron's tools (MCP)

`scraptron mcp` (`src/mcp.rs`) serves one of two tool lists:
- **CEO Manager:** company, plans, tasks, sessions, memory, create_project, ask_agent.
- **Agents** (`SCRAPTRON_MCP_MODE=agent`): update_plan, ask_user, memory, list_teammates, ask_agent.

Every call is an HTTP request to `/api/pm/...` with the chat's own token (`Security::pm_token_for(session)`), so it can only act as that chat's person.

- `update_plan` and `ask_user` answer locally. The worker turns them into Todos and Question events (`claude.rs` `tool_event`, `codex.rs` `mcp_event`), which the chat shows as cards.
- **Agents messaging agents** (`routes/team.rs`):
  - `ask_agent` puts the message into the teammate's chat for that project, or starts one. If the teammate is busy, the message waits in `agent_inbox`.
  - The teammate's answer goes back to the asker when their turn ends.
  - Limits: 3 hand-offs per chain a person started, and 5 asks per turn.
- **Memory** (`routes/memory.rs`, `src/memory.rs`): notes per agent and project, team notes per project, and the manager's notes per person. The newest go into new chats.

## The CEO Manager and plans

Each person has their own manager: the `agents` row with `kind = 'manager'` and `owner_id` = them (unique, `agents_manager_per_person`). `manager_for` finds it, and makes it the first time a new account needs it. Its built-in instructions are rewritten at every start (`ensure_manager`, which also makes one for any account without). It runs in the `_manager` workspace on the tool its person picks (`/api/manager/settings`; the Product Owner and Scrum Master have `/api/product-owner/settings` and `/api/scrum-master/settings`). With `auto_tool`, `pick_worker` takes the first of Claude Code, Codex and Gemini CLI the machine has; the session keeps that tool. On every tool it has only Scraptron's tools: Claude Code `--strict-mcp-config --allowedTools mcp__scraptron`; Codex with its own tool features and the person's MCP servers off and a read-only sandbox (`codex::assistant_args`, `others_off`); Gemini CLI under an admin policy that allows only `scraptron` (`gemini::ASSISTANT_POLICY`).

1. `propose_plan` creates a `plans` row with tasks in `proposed`, and notifies the person.
2. The CEO approves the plan or picks tasks (`/plans/{id}/decide`). Approved tasks start sessions on their agents, or wait as `queued` until a worker has room.
3. When each task session ends, the task moves to review and an update goes to the manager's chat. The manager reads it with get_plan / get_session and reports.

### The company's structure (`routes/manager_org.rs`, `/api/pm/org/*`)

The manager builds teams and puts agents on them with the same functions the Teams, Agents and Projects pages use (`teams::create_team` / `update_team` / `delete_team` / `add_member` / `remove_member`, `agents::create_agent` / `update_agent` / `delete_agent`, `projects::add_project_agent` / `remove_project_agent` / `add_project_team` / `remove_project_team`), so both follow one set of rules. Names go through one resolver per kind (`agents::named_agent`, `teams::named_team`, `projects::named_project`): the caller's own wins when two share a name; otherwise the answer lists the ids. A call with several names resolves them all first and writes in one transaction. Each write logs to `activity` with `detail = {before, after}`. Team names are unique per person (`teams_name_per_owner`, migration 0050).

Skills and MCP servers: `create_skill` / `update_skill` call `skills::create_skill` / `update_skill` (the Skills page's own checks), `list_*` use `skills::summaries` / `mcp_servers::summaries` (keys by name only), and `link_*` / `unlink_*` add or remove single rows in `{agent,team,project}_{skills,mcp_servers}` (the pages' `set_uses` replaces the whole set instead), logged as `uses.given` / `uses.taken`. Both still go with their owner's own chats only (`for_chat`).

**Approval-gated:** `create_agent`, `delete_agent` and `delete_team` change who the company is, and `create_mcp_server` runs a program (or reaches an address) on the person's machines, so they are the CEO's call, not the manager's. `create_mcp_server` takes no secrets: keys never pass through a model's chat; the person adds them on the MCP servers page. They save a `manager_changes` row (`pending`) and notify the person; the CEO Manager page lists them with the plans (`GET /api/manager/changes`), and `POST /api/manager/changes/{id}/decide` applies one as the person deciding, after the same checks again (a team deleted meanwhile, new work on the agent), or rejects it. The manager hears the outcome in its chat (`team::tell_manager`). Only the person whose manager asked may decide. Everything else (`create_team`, `update_team`, `assign_agents`, `unassign_agents`, `update_agent`, `list_workers`) takes effect at once: it shapes the company without hiring, removing or losing anything.

## Workers

- **Connecting:**
  - Each worker has a token; only its SHA-256 is stored.
  - The worker connects over WebSocket (`ws://…/api/worker/connect`, or `wss` when hosted) and says `Hello` with its tools, platform and binary hash.
  - If the server has a different `scraptron` for that platform (`SCRAPTRON_WORKER_BINARIES`), it sends `Update` and the worker replaces itself.
- **Heartbeat:** a ping every `SCRAPTRON_HEARTBEAT_SECS` (20 s by default). A worker silent for three intervals is dropped.
- **Lost connections:** the worker numbers what it says about sessions (`Seq`), keeps it until the server confirms it (`Ack`), and sends the rest again on the next connection; `Hub::first_time` drops what came twice. `Hello` names the worker process and its busy sessions, and `workers::reconcile` compares: turns the worker doesn't know of end, and those ended here are stopped there. After `SCRAPTRON_RECONNECT_GRACE_SECS` without it, the server ends its turns (`await_return`) and the worker stops its agents. A server restart is the same thing seen from the other side.
- **Old worktrees:** on connecting and daily, the server names those unused for `SCRAPTRON_CLEAN_DAYS`; the worker removes what is clean and merged, and makes one again when its chat goes on.
- **Sharing:** a worker can be shared with another person (`worker_shares`) to `run` or `view`, with limits on the tools, the most-allowed permission mode, git access, projects and the number of sessions. They are applied at every turn (`sessions::limits`).
- **Other machines on your network:** off by default. The network listener (`src/network.rs`, :4781) serves only the worker socket, `install.sh`, `install.ps1`, `/download/scraptron`, and `/api/pm/*` for sessions that run on other machines (`auth::worker_tools`).
- **Hosted** (`SCRAPTRON_PUBLIC_URL`, `docs/HOSTING.md`): workers connect to the public address, and the server runs no local worker.

## Tables (migrations 0001–0016)

| Area | Tables |
| --- | --- |
| Projects | `projects`, `project_teams`, `project_agents` |
| Teams and agents | `teams`, `team_members`, `agents` (with `kind`, `git_access`, `custom_instructions`) |
| Work | `tasks`, `plans`, `activity` |
| Chats | `sessions`, `session_messages` (`data` JSONB for cards), `session_queue`, `agent_messages`, `agent_inbox`, `memories` |
| People and access | `users`, `auth_sessions`, `invites`, `password_resets`, `project_members`, `team_people`, `workspace_members` |
| Workers | `workers`, `worker_shares` |
| Other | `notifications`, `settings` |

## Files in `SCRAPTRON_HOME` (`~/.scraptron`)

| File or folder | What |
| --- | --- |
| `token` | The local token (mode 0600). Created at every start. |
| `secret.key` | Encrypts 2FA secrets. |
| `setup-code` | Hosted mode only: the code for the first account. |
| `workspaces/` | Clones and worktrees. |
| `mcp/` | The MCP config per chat (owner-only). |
| `codex-threads/` | Codex thread ids per session. |
| `manager/` | The manager's workspace (its MCP configs are in `mcp/`). |
