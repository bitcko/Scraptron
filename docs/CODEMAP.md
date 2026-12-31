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
                           ├─ codex app-server (thread config: mcp_servers.scraptron)
                           └─ gemini / agy, stream-json, one run per turn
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
   - a personal access token (`Authorization: Bearer scr_…`; `read` or `write`);
   - a worker token (the worker socket and downloads only);
   - a pm token (`x-scraptron-pm-token` + `x-scraptron-pm-session`, for `/api/pm/*` only).
3. The handler then checks access through `src/access.rs` and answers 404 for anything the caller may not see.

## A chat (session) from start to finish

1. **Start.** `POST /api/sessions` (or a task start, or the manager) calls `sessions::start_chat` (a task: `start_task`):
   - `pick_worker` picks an online worker the person may use that has the agent's tool and room. It prefers the project's preferred worker, then this Mac's. A worker the person picked is binding, for the manager too.
   - `specs` builds the `AgentSpec`: the instructions, plus the person's custom instructions for the manager, the model, the permission mode (capped by a worker share) and git access. A model picked for the chat (`sessions.model`, with its `local_server`) comes before the agent's (`use_model`). Then `task_brief` (open tasks) and `memory_brief` (notes) are appended.
   - It inserts the `sessions` row (and claims its task) in one transaction, adds the first user message, then sends `ServerMsg::Run { new: true }`.
2. **Worker** (`src/worker/sessions.rs`):
   - It prepares the workspace: a clone or folder under `~/.scraptron/workspaces/<slug>`, then a worktree on branch `scraptron/<agent>/<n>`. For a local folder linked to a remote, the clone's `origin` is that remote and the folder is `folder` (`git::settle_remotes`); the worktree starts from `origin/<branch>`, or from work merged into the folder with Scraptron that the remote hasn't got yet (`git::start_point`, `merged_start`).
   - It writes the MCP config and starts the agent's tool (`claude.rs`, `codex.rs`, `gemini.rs`, `antigravity.rs`).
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

`scraptron mcp` (`src/mcp.rs`) serves one of five tool lists:
- **CEO Manager:** company, plans, tasks, sessions, memory, create_project, ask_agent, and the tools for the company's structure, for tasks and plans, and for seeing results (`org_tools`, `work_tools`, `watch_tools`).
- **Agents** (`SCRAPTRON_MCP_MODE=agent`): update_plan, ask_user, memory, list_teammates, ask_agent, review_task, list_attachments, read_attachment, and the machine tools (`MACHINE_TOOLS`).
- **Product Owner, Scrum Master, a person's own apps** (`product_owner`, `scrum_master`, `person`): a list each.

Every call is an HTTP request to `/api/pm/...` with the chat's own token (`Security::pm_token_for(session)`), so it can only act as that chat's person.

- `update_plan` and `ask_user` answer locally. The worker turns them into Todos and Question events (`claude.rs` `tool_event`, `codex.rs` `mcp_event`), which the chat shows as cards.
- **Agents messaging agents** (`routes/team.rs`):
  - `ask_agent` puts the message into the teammate's chat for that project, or starts one. If the teammate is busy, the message waits in `agent_inbox`.
  - The teammate's answer goes back to the asker when their turn ends.
  - Limits: 3 hand-offs per chain a person started, and 5 asks per turn.
- **The machine** (`run`, `browser_*`, `phone_*`; `routes/machine.rs`, `src/worker/machine/`):
  - Each call is a `MachineAsk`. The server decides (`may`: the person's access, `workers.allow_machine`, the share, the permission mode against `MachineAsk::needs`), sends `ServerMsg::Machine` to the chat's worker and waits for `WorkerMsg::MachineDone`.
  - The worker runs it outside the agent's own process, under `guard::work_command`, so it is the same for every tool and outlives the turn. `Machine` keeps each chat's commands, browser and phones, and ends them (`end_chat`, `end_all`, `watch`).
  - A picture goes to the agent as an MCP image and into the chat (`session_pictures`, a `tool` message with `data.picture`). What runs is told with `WorkerMsg::Apps` and kept in the hub (`UiEvent::Apps`, `SessionDetail.apps`).
- **Memory** (`routes/memory.rs`, `src/memory.rs`): notes per agent and project, team notes per project, and the manager's notes per person. The newest go into new chats.

### Permissions (`routes/permissions.rs`)

- `agents.app_access` (`board`, `issues`, `company`, `start`) and `worker_access` (`commands`, `browser`, `phones`), beside `git_access` and `permission_mode`. A team agent's commands go by its mode; the three assistants have the `commands` switch.
- `gate` runs where a chat's token is accepted (`auth::guard`, `auth::worker_tools`): `needed` maps a path to its permission. `machine::act` checks the worker's part. `scraptron mcp` asks `/api/pm/access` to offer only what is on.
- `GET/PATCH /api/permissions` is the page. A change ends what runs where less is allowed (`ServerMsg::MachineEnd`). `in_person` refuses requests with a token.
- An assistant's commands run in `<root>/_assistants/<chat>` (`worker/machine/mod.rs`), not the folder its tool starts in. Only workers that say `assistant_machine` get them.
- `routes/pm_app.rs` (`/api/pm/app/*`) is the rest of the app for the manager; its `apply` does what the person approved, through the app's own handlers.

## The CEO Manager and plans

Each person has their own manager: the `agents` row with `kind = 'manager'` and `owner_id` = them (unique, `agents_manager_per_person`). `manager_for` finds it, and makes it the first time a new account needs it. Its built-in instructions are rewritten at every start (`ensure_manager`, which also makes one for any account without). It runs in the `_manager` workspace on the tool its person picks (`/api/manager/settings`; the Product Owner and Scrum Master have `/api/product-owner/settings` and `/api/scrum-master/settings`). With `auto_tool`, `pick_worker` takes the first of Claude Code, Codex and Gemini CLI the machine has; the session keeps that tool. On every tool it has only Scraptron's tools: Claude Code `--strict-mcp-config --allowedTools mcp__scraptron`; Codex with its own tool features and the person's MCP servers off and a read-only sandbox (`codex::assistant_args`, `others_off`); Gemini CLI under an admin policy that allows only `scraptron` (`gemini::ASSISTANT_POLICY`).

1. `propose_plan` creates a `plans` row with tasks in `proposed`, and notifies the person.
2. The CEO approves the plan or picks tasks (`/plans/{id}/decide`), or the manager's **Plan approval** setting (`agents.plan_approval`) starts them at once. Approved tasks start sessions on their agents, or wait as `queued` until a worker has room.
3. When each task session ends, the task moves to review and an update goes to the manager's chat. The manager reads it with get_plan / get_session and reports.

### The company's structure (`routes/manager_org.rs`, `/api/pm/org/*`)

The manager builds teams and puts agents on them with the same functions the Teams, Agents and Projects pages use (`teams::create_team` / `update_team` / `delete_team` / `add_member` / `remove_member`, `agents::create_agent` / `update_agent` / `delete_agent`, `projects::add_project_agent` / `remove_project_agent` / `add_project_team` / `remove_project_team`), so both follow one set of rules. Names go through one resolver per kind (`agents::named_agent`, `teams::named_team`, `projects::named_project`): the caller's own wins when two share a name; otherwise the answer lists the ids. A call with several names resolves them all first and writes in one transaction. Each write logs to `activity` with `detail = {before, after}`. Team names are unique per person (`teams_name_per_owner`, migration 0050).

Skills and MCP servers: `create_skill` / `update_skill` call `skills::create_skill` / `update_skill` (the Skills page's own checks), `list_*` use `skills::summaries` / `mcp_servers::summaries` (keys by name only), and `link_*` / `unlink_*` add or remove single rows in `{agent,team,project}_{skills,mcp_servers}` (the pages' `set_uses` replaces the whole set instead), logged as `uses.given` / `uses.taken`. Both still go with their owner's own chats only (`for_chat`).

**Approval-gated:** `create_agent`, `delete_agent` and `delete_team` change who the company is, and `create_mcp_server` runs a program (or reaches an address) on the person's machines, so they are the CEO's call, not the manager's. `create_mcp_server` takes no secrets: keys never pass through a model's chat; the person adds them on the MCP servers page. They save a `manager_changes` row (`pending`) and notify the person; the CEO Manager page lists them with the plans (`GET /api/manager/changes`), and `POST /api/manager/changes/{id}/decide` applies one as the person deciding, after the same checks again (a team deleted meanwhile, new work on the agent), or rejects it. The manager hears the outcome in its chat (`team::tell_manager`). Only the person whose manager asked may decide. Everything else (`create_team`, `update_team`, `assign_agents`, `unassign_agents`, `update_agent`, `list_workers`) takes effect at once: it shapes the company without hiring, removing or losing anything.

### The board and GitHub issues (`routes/pm_board.rs`, `/api/pm/board/*`)

Shared by the CEO Manager (any project its person may change), the Product Owner and the Scrum Master (their chat's project), and team agents whose owner turned it on: `add_card`, `update_card`, `move_card`, `list_issues` and `import_issues`, each by its permission. They call `tasks::move_card`, `tasks::update` and `issues::list_for` / `import_for` as the chat's person. Approving, accepting, and starting work under the "ask" setting stay the person's.

### Projects, plans and tasks (`routes/manager_work.rs`, `/api/pm/work/*`)

`update_project` calls `projects::update_project` (the Projects page's own update, which now logs changed fields with `detail = {before, after}`). A new repository is checked on the project's machine first (`workers::check_repo_on`, as `create_project` does) and then waits as a `manager_changes` row of kind `update_project`; the other fields change at once. `archive_project` (kind `archive_project`) is refused while tasks run; approved, it sets `status = 'archived'`: `get_company` leaves it out unless `include_archived`, and `pm_propose` / `create_task` refuse it (`manager::open_for_plans`). `add_to_project` / `remove_from_project` use the same `projects::add_project_agent` / `add_project_team` functions as `assign_agents`, which only takes agents. `list_plans` works out a plan's state from its tasks (proposed, approved, running, done, failed, rejected). `create_task` is a plan of one through `manager::save_plan`, the same insert as `propose_plan`.

Tasks: `reassign_task` changes `assignee_id` and keeps a `handover` note that `sessions::start_task` puts into the next brief; a running task only with `force`, which queues it again, stops the old chat (`settle` then leaves it alone, since it is no longer `running`) and starts it for the new agent. `cancel_task` sets `status = 'rejected'` with a `cancel_reason` (so everything that treats rejected tasks as closed keeps working; the tools show it as `cancelled`) and stops a running chat. `retry_task` takes a failed, cancelled or finished task, appends its old `session_id` to `tasks.previous_sessions`, queues it and starts it (`start_task`, or the scheduler later). `get_plan` shows `task_id`, `previous_sessions` and `cancel_reason`. Migration 0051.

### Seeing the work (`routes/manager_watch.rs`, `/api/pm/watch/*`)

`get_session_artifacts` takes the chat's diff (`sessions::diff_of`, the worker's `GetDiff`) for the paths and what happened to them, then lists their folders on the chat's machine for size and time (`ProjectFiles` with the chat's worktree as a `folder` workspace, so `project_files::inside` keeps every read in that folder and refuses `..`, absolute paths and links out). `read_session_file` reads one file the same way and turns it into text with `extract::text_of`, in parts like `read_attachment`. `get_repo_status` sends the new `ServerMsg::RepoStatus` to the project's machine (`files::files_machine`), which answers with `git::repo_status` (branch, `status --porcelain`, ahead/behind its upstream without fetching, the last 10 commits, open pull requests through `gh`); projects without git or a repository get a plain answer and never reach the worker. `get_usage` sums the person's own `turns` by project and agent. `notify_ceo` is a notification of kind `manager_note` (a device kind people can turn on), at most 5 an hour and never the same text twice in a day. `ask_agent` from the manager may leave out the project: it goes to the agent's latest chat, or a new one on the only project it works on.

**Approval-gated, Phase 2:** `archive_project` and a repository change in `update_project` join the list above: one hides a project and stops its planning, the other changes where every new chat on it works. `create_task` waits for approval, or starts at once, as a plan does.

## Workers

- **Connecting:**
  - Each worker has a token; only its SHA-256 is stored.
  - The worker connects over WebSocket (`ws://…/api/worker/connect`, or `wss` when hosted) and says `Hello` with its tools, platform and binary hash.
  - If the server has a different `scraptron` for that platform (`SCRAPTRON_WORKER_BINARIES`), it sends `Update` and the worker replaces itself. `workers::watch_binaries` looks at that folder every `SCRAPTRON_BINARIES_SECS` (30) and offers new builds to connected workers (`offer_update`, once per build: `Hub::offer`).
- **Updating between turns** (`worker/update.rs`): the worker downloads the build, then waits for a moment with no turn, no job (merge, sign-in) and nothing unconfirmed (`Sessions::close_between_turns`; from then on a turn that comes waits). It closes every agent's process (`sleep_all`, as `idle_minutes` does: the next message resumes the chat) and says `Restarting { now: true }`. From then the server holds what it would send that worker (`Hub::hold`) and counts it as online; the new copy's connection gets it first (`Hub::connect`, marked `sent_on` so `reconcile` doesn't end those turns). Once the server confirmed it and the processes are gone, the worker replaces itself and restarts in place. If a turn came before the server knew, the worker says `Restarting { now: false }` (`Hub::release` sends what was held) and waits for the next moment. A worker not back within the reconnect grace (a minute at least) is lost as any other.
- **Heartbeat:** a ping every `SCRAPTRON_HEARTBEAT_SECS` (20 s by default). A worker silent for three intervals is dropped.
- **Lost connections:** the worker numbers what it says about sessions (`Seq`), keeps it until the server confirms it (`Ack`), and sends the rest again on the next connection; `Hub::first_time` drops what came twice. `Hello` names the worker process and its busy sessions, and `workers::reconcile` compares: turns the worker doesn't know of end, and those ended here are stopped there. After `SCRAPTRON_RECONNECT_GRACE_SECS` without it, the server ends its turns (`await_return`) and the worker stops its agents. A server restart is the same thing seen from the other side.
- **Old worktrees:** on connecting and daily, the server names those unused for `SCRAPTRON_CLEAN_DAYS`; the worker removes what is clean and merged, and makes one again when its chat goes on.
- **Sharing:** a worker can be shared with another person (`worker_shares`) to `run` or `view`, with limits on the tools, the most-allowed permission mode, git access, projects and the number of sessions. They are applied at every turn (`sessions::limits`).
- **Other machines on your network:** off by default. The network listener (`src/network.rs`, :4781) serves only the worker socket, `install.sh`, `install.ps1`, `/download/scraptron`, and `/api/pm/*` for sessions that run on other machines (`auth::worker_tools`).
- **Hosted** (`SCRAPTRON_PUBLIC_URL`, `docs/HOSTING.md`): workers connect to the public address, and the server runs no local worker.
- **More tool accounts** (`routes/accounts.rs`, `worker/accounts.rs`, tables `worker_accounts` and `project_accounts`):
  - The owner adds one on their worker (`POST /api/workers/{id}/accounts`). The server sends `ServerMsg::AccountLogin`; the worker runs the tool's own sign-in (`claude auth login`, `codex login --device-auth`; Gemini writes its key; Antigravity CLI gets the folder as its `HOME`) with `CLAUDE_CONFIG_DIR` / `CODEX_HOME` / `GEMINI_CLI_HOME` set to `<home>/accounts/<id>/`, and answers `WorkerMsg::AccountPrompt` (the link, Codex's code), kept in `Hub::account_prompts` for `GET /api/accounts/{id}/prompt`. Claude's code goes back as `AccountCode` to the waiting process's stdin. `AccountStatus` (at the end, and at every tool check) sets `ready` with the email, or `signed_out`. Codes and keys travel as `protocol::Secret`, which never prints.
  - A project picks one per tool (`PUT /api/projects/{id}/accounts`, manager role). `sessions::pick_worker` asks `accounts::for_chat`: the account's worker must be online (409, so queued tasks wait), the account `ready` and the chat's person its machine's owner (400 otherwise); the chat is pinned there and `AgentSpec.account` names it. Later turns check the same in `continue_inner`. The worker starts the tool with the account's variable (`Sessions::account`, `Launch.account`), and `guard::command` denies `<home>/accounts/` except that one.
  - Removing waits for the worker (`removing` → `AccountLogout { remove }` → `AccountStatus { removed }`); a project's account can't be removed (`ON DELETE RESTRICT`, 409). Only the owner sees accounts; the local token can't touch them (`token_may`).

## Tables (migrations 0001–0066)

| Area | Tables |
| --- | --- |
| Projects | `projects`, `project_teams`, `project_agents` |
| Teams and agents | `teams`, `team_members`, `agents` (with `kind`, `git_access`, `custom_instructions`), `skills` and `mcp_servers` with their `agent_`, `team_` and `project_` links |
| Work | `tasks`, `plans`, `manager_changes`, `sprints`, `schedules`, `retrospectives`, `turns`, `activity` |
| Chats | `sessions`, `session_pictures` (what agents photographed), `session_marks` (each person's pins and archive), `session_messages` (`data` JSONB for cards), `session_queue`, `agent_messages`, `agent_inbox`, `memories`, `chat_uploads` |
| People and access | `users`, `auth_sessions`, `invites`, `password_resets`, `project_members`, `team_people`, `workspace_members`, `access_tokens` |
| Workers | `workers`, `worker_shares`, `worker_accounts`, `project_accounts` |
| Other | `notifications`, `settings`, `contact_requests`, `server_errors` |

## Files in `SCRAPTRON_HOME` (`~/.scraptron`)

| File or folder | What |
| --- | --- |
| `token` | The local token (mode 0600). Created at every start. |
| `secret.key` | Encrypts 2FA secrets and the keys of people's MCP servers. |
| `setup-code` | Hosted mode only: the code for the first account. |
| `workspaces/` | Clones and worktrees; the assistants' own folders are `_manager`, `_product_owner` and `_scrum_master`. |
| `mcp/` | The MCP config per chat (owner-only). |
| `codex-threads/` | Codex thread ids per session (`antigravity-conversations/` for Antigravity CLI). |
| `postgres/` | Scraptron's own database, when no `DATABASE_URL` is set. |
| `skills/` | People's skills, as Claude Code plugins for a chat. |
| `speech/` | The model for voice to text. |
| `access-token` | The token `scraptron connect` keeps for your own apps (owner-only). |
| `accounts/<id>/` | A worker's extra tool account: the tool's own config folder (owner-only; agents may use only theirs). |
