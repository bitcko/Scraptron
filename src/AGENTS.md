# Server and worker (`src/`)

## Routes (`src/routes/`, all under `/api`)

| File | What |
| --- | --- |
| `mod.rs` | Builds the router; each file adds its routes (`.merge(x::router())` or `.route(...)`). |
| `access_tokens.rs` | Personal access tokens (`/access-tokens`): made, listed, revoked in a signed-in browser; the guard (`auth::access_token_actor`) lets one act as its person within its scope. |
| `mcp_servers.rs`, `skills.rs` | A person's MCP servers and skills: CRUD, `/uses` (agents, teams, projects), and `for_chat` (what one chat gets: the person's own, given to its agent, one of its teams, or its project). |
| `mcp_http.rs` | `POST /api/mcp`: the person tools over HTTP for apps that connect to an address; calls this server back over loopback with the caller's token. |
| `account.rs` | Sign-in and accounts: `/auth/*` (status, setup, login with a 2FA step, logout, me), people, invites, password resets. |
| `security.rs` | 2FA (TOTP set-up, recovery codes), password reset requests and links, `create_reset_link` for `scraptron reset-link`. |
| `projects.rs` | Projects CRUD, teams and agents on a project, members and roles. `create_project` is shared with the manager's tool. |
| `teams.rs` | Teams, members, team people roles. |
| `agents.rs` | Agents CRUD, import from `~/.claude/agents` / `~/.codex/agents` on one of the person's own workers (`ReadAgents`). Managers (`kind = 'manager'`, one per person) are not listed here. |
| `tasks.rs` | Tasks, assignment, start a task on a chosen worker. |
| `sessions.rs` | Chats: start (`start_chat`, `start_task`), continue (`continue_inner`), queue (`send_or_queue`, `flush_queue`), stop, diff, merge and pull request (`branch_target`, `ServerMsg::Branch` → `worker/git.rs` `merge_branch` / `open_pull_request`), `specs` (what a worker needs to run an agent), task and memory briefs. |
| `chats.rs` | What people do with their chats: `/sessions/history` (pages, filters, search), `/sessions/{id}/mark` (your own pin and archive, `session_marks`), `PATCH /sessions/{id}` (name, model; `model_lock` says why not), `/sessions/options` (where a new chat can start: it asks `sessions::could_start`, the start's own rules, so a new rule goes in `pick_worker` or there, never in the list alone). |
| `workers.rs` | Workers CRUD, shares, the network listener, the worker WebSocket (`run_socket`, heartbeat, self-update: `offer_update`, `watch_binaries`), the SSE stream `/events` (with its per-person filter), `check_repo_on`, folder browsing. |
| `manager.rs` | CEO Manager: chat, plans (propose, decide), `/pm/company`, `/pm/plans`, `/pm/tasks`, `/pm/projects`, settings, `on_session_settled` (what happens when any turn ends). |
| `team.rs` | Agents messaging agents: `/pm/team`, `/pm/ask`, delivery, the inbox, `after_turn`. |
| `machine.rs` | What agents do on the machine through Scraptron: `/pm/machine` (commands, a browser, phones), the chat's running apps (stop) and pictures, and the brief agents get about it (`for_chat`). |
| `memory.rs` | Notes: `/memory` (people) and `/pm/memory` (agent tools). |
| `product_owner.rs` | The Product Owner: `/product-owner`, its instructions, and its tools `/pm/po/context`, `/pm/po/backlog`, `/pm/po/stories` (a plan of kind `stories`, decided in `manager::decide_stories`). |
| `issues.rs` | GitHub issues: `/projects/{id}/issues` (GET: a worker lists them, `ServerMsg::ListIssues`; POST: opens one) and `/projects/{id}/issues/import` (as they are, or to the Product Owner). |
| `accounts.rs` | More than one account per tool on a worker (`/workers/{id}/accounts`, `/accounts/*`), and which one a project uses. |
| `pm_board.rs` | The board and GitHub issues for the CEO Manager, the Product Owner and the Scrum Master (`/pm/board/*`) |
| `permissions.rs` | What each agent may do in the app and on machines: the Permissions page, and `gate`, which every `/pm` call passes. A new `/pm` route that changes something goes into `needed`. |
| `pm_app.rs` | The rest of the app for the CEO Manager (`/pm/app/*`): skills, MCP servers, cards, chats, sprints, schedules. What deletes, merges, publishes or repeats waits as a `manager_changes` row. |
| `manager_org.rs`, `manager_work.rs`, `manager_watch.rs` | The CEO Manager's other tools: teams, agents and what is linked to them (`/pm/org/*`, and `/manager/changes`, what waits for the CEO), projects, plans and tasks (`/pm/work/*`), seeing results (`/pm/watch/*`). |
| `backups.rs`, `health.rs` | For admins: daily backups (`/backups`), recent errors (`/admin/health`); `/health` for a monitor. |
| `contact.rs`, `demo_requests.rs` | The website's contact form (`/contact`), and demo accounts made from it (`/users/demo-requests`). |
| `speech.rs` | Voice in chats: a recording becomes text on one of the person's own workers. |
| `usage.rs` | `/usage`: turns, hours and reported cost from the `turns` log; shares' use against their caps (`sessions::within_caps` refuses past them). |
| `uploads.rs` | Files attached in a chat: `/uploads` (people), `/worker/uploads/{id}` (the chat's worker), `/pm/attachments` and `/pm/attachments/read` (the chat's own Scraptron tools; text from `crate::extract`, in parts of 40 000 characters). Assistants' prompts name the files and the tool; agents' prompts name the paths. |
| `files.rs` | A project's Files tab: `/projects/{id}/files` (a worker lists or reads, `ServerMsg::ProjectFiles`, `worker/project_files.rs`). |
| `scrum.rs` | The Scrum Master (`/scrum-master`, tools `/pm/sm/*`), sprints (`/projects/{id}/sprints`, `/sprints/{id}/decide`, `/close`), schedules and `run_due` (called by the scheduler each minute), stand-ups. |
| `retro.rs` | Sprint retrospectives: started in the Scrum Master's chat when a sprint closes (`begin`; `tick` from the scheduler closes ended sprints and retries waiting ones), `/sprints/{id}/retro`, tools `/pm/sm/retro` (GET the facts and the discussion so far, POST the outcome, new stories through `product_owner::save_stories`, the next sprint). |
| `review.rs` | The review step: `/tasks/{id}/accept`, `/tasks/{id}/changes`, `/tasks/{id}/review` (ask again), the reviewer agent (`start_review`, after a task's turn ends in review) and its tool `/pm/review`. |
| `workspace.rs` | Your workspace's people (`/workspace`, invites, roles, removing, leaving): one role over all the owner's projects. |
| `notifications.rs` | `/notifications` list and mark read. |
| `../scheduler.rs` | Not a route: starts queued tasks when a turn ends, a worker connects, or a minute passes. |
| `dashboard.rs`, `activity.rs` | Overview counts and the activity log. |

## How a request is checked

1. `auth::guard` (middleware) runs first:
   - It checks Host and Origin (blocks other websites and cross-site writes).
   - It identifies the caller: the `scraptron_session` cookie, the local token (`x-scraptron-token`, loopback only when hosted; everyday work only, see `token_may`), a personal access token (`Authorization: Bearer scr_…`), or a pm token (`x-scraptron-pm-token` + `x-scraptron-pm-session`, `/api/pm/*` only).
2. The handler takes `actor: Actor` (a person) or `Extension(pm): Extension<PmSession>` (an agent's tool call).
3. The handler checks access:
   - `access::require_project(&db, &actor, project, Role::Editor)`;
   - `visible_projects` / `visible_agents` / `visible_teams`;
   - `worker_access` (`Owner` or `Shared(share)`).

   Missing access answers `AppError::not_found(..)`.
4. Tool calls (`PmSession`) find their person through the session's `user_id`: `pm_actor` in `manager.rs` (manager chats only; every manager tool uses it) or `caller` in `team.rs` / `memory.rs` (any chat).

Errors: `AppError` (`src/error.rs`) maps to the status and a JSON `{error}` body. `AppError::bad(..)` is 400, `Conflict` is 409 (busy, offline), `Forbidden` is 403, and `not_found` is 404. The message reaches people and agents as it is, so say what to do.

## Agent tools (`src/tools.rs`)

`Tool` (`Claude`, `Codex`, `Gemini`, `Antigravity`) is the one list of tools an agent runs on: ids (`agents.provider`, share tools, a worker's tool keys), names, the missing-tool message, the import source. Wherever tools differ, `match` on it with no catch-all arm, so a new tool won't compile until each place handles it (`worker::find`, `Sessions::start`, `import::agents_dir`). `validate::PROVIDERS`, `access::PROVIDERS` and `import::TOOLS` are `Tool::IDS`. A worker's `Tools` keeps each tool's version in a flattened map, so the message looks as it always did.

## The worker (`src/worker/`)

- **`mod.rs`:** the connection: connect, `Hello` (with the sessions in a turn), reconnect with backoff, stop everything when refused or away too long. Handles `ServerMsg`.
- **`sessions.rs`:** the agents. One Claude process, or one Codex app-server, per session (Gemini CLI and Antigravity CLI: one process per turn); setting up, stopping, restarting under other settings, and how an end is reported. Closes processes idle longer than the worker's `idle_minutes` (`sleep_idle`, `WorkerMsg::Asleep`); a closed one is `replaced`, so its end is no news and the next prompt resumes it. Writes the MCP config files under `~/.scraptron/mcp/`.
- **`outbox.rs`:** what the server hasn't confirmed yet.
- **`guard.rs`:** the macOS sandbox and the environment agents get. A new rule needs a test that shows the way is open without it, and the folders of a guarded path pinned (`pinned`).
- **`left.rs`:** agents, commands and simulators a killed worker left behind.
- **`machine/`:** what agents do on the machine through Scraptron: `commands.rs` (`run`; apps on ports 5200 to 5439), `browser.rs` (headless Chrome over a DevTools pipe, never a port other chats could open), `phones.rs` (fresh iOS Simulators and read-only Android emulators), `detect.rs` (what the machine has, `Tools.dev`). Everything it starts goes through `guard::work_command` and carries the chat's mark (`os::CHAT_MARK`), so it can be ended. `real_iphone` and `real_android` in `phones.rs` run on real simulators: `cargo test --lib real_iphone -- --ignored`.
- **`claude.rs`:**
  - `claude -p --output-format stream-json`, with `--session-id` for a new chat and `--resume` after that.
  - Builds the arguments (`args`), including `--append-system-prompt` for the instructions.
  - Maps stream events to `SessionEvent` (`tool_event`: TodoWrite / `mcp__scraptron__update_plan` → Todos, AskUserQuestion / `mcp__scraptron__ask_user` → Question).
- **`gemini.rs`:** Gemini CLI, one `gemini -o stream-json` per turn: the prompt on stdin (the instructions open a chat's first one), `--session-id` then `--resume`, a lost chat started again once. Scraptron's MCP server goes into the chat folder's `.gemini/settings.json` for the turn (`Workspace::enter` / `leave`: a project's own file is kept and put back; hidden from git through `info/exclude`), with its secrets as `$VAR`s from the process environment. A Gemini process runs one turn, so its `Running.stdin` is `None` and the next message starts a new one.
- **`mcp_servers.rs`, `skills.rs`:** a person's own MCP servers (`AgentSpec::mcp`) and skills (`AgentSpec::skills`) in each tool's shape: Claude Code in the `--mcp-config` file and a `--plugin-dir` (under `<home>/skills/`, write-denied by the guard), Codex in the thread's `mcp_servers` and `skills/extraRoots/set`, Gemini in the workspace settings (secrets as `$VAR`s) and `.agents/skills/scraptron-<name>/` for the turn. Both are in `Launch`.
- **`codex.rs`:** `codex app-server` JSON-RPC (`thread/start`, `thread/resume`, `turn/start`), with approvals `never` and the sandbox chosen from the permission mode. MCP tool calls are mapped to events. Thread ids are kept in `~/.scraptron/codex-threads/<session>`.
- **`git.rs`:** workspaces (clones and worktrees under `~/.scraptron/workspaces/<slug>/`, with a per-repo lock and clone-to-temp-then-rename; or, with `WorkspaceSpec.worktrees_in_folder`, worktrees in the project's own folder at `.claude/worktrees/scraptron-<id>`. `clone_of` tells the two layouts apart by the path and returns a `Home`: `base_ref`, `refresh` and `scratch` differ), `clean_worktree` / `restore_worktree`, `check_repo`, `guide` (git instructions for agents with git access), `link_repo`, and `gh` helpers (`SCRAPTRON_GH` overrides the binary).
- **`repo_guard.rs`:** on every system, a turn's `Watch` of the project folder's `.git/config`, `hooks` and `info` (`git::protected`): what the turn changed is put back when its status ends (`Sessions::put_back_git`, from `status_at`) and the chat gets a Tool line. On macOS `guard::profile` (`repo`) refuses those writes too; Claude Code gets `Edit` deny rules for them.
- **`files.rs`:** `list_dir` for the folder picker.
- **`antigravity.rs`:** Antigravity CLI, one `agy` run per turn; its conversation ids are kept in `~/.scraptron/antigravity-conversations`.
- **`accounts.rs`:** signing a tool in to more accounts, each in its own config folder. **`models.rs`:** the models each tool offers. **`speech.rs`:** voice to text. **`uploads.rs`:** a chat's files into its folder. **`project_files.rs`:** the Files tab.
- **`local.rs`:** local models (Ollama, LM Studio): `detect` (tool-capable models only, reported in `Tools.local`), `claude_env` (Claude Code at the server's Anthropic-compatible API) and `codex_args` (`-c model_provider=…`). An agent's `local` is in `Launch`.
- **`notifier.rs`:** shows `ServerMsg::Notify` as the system's notification (osascript with the text as arguments, `notify-send --`, a PowerShell toast reading the environment; `SCRAPTRON_NOTIFIER` for tests). Sent by `notify::to_devices` to the person's own online workers with `notify` on, for the kinds in `users.device_kinds`.
- **`folder.rs`:** projects without git (`WorkspaceSpec.kind` `folder` / `scratch`): the folder, one editing turn at a time (`lock`), snapshots before each turn in `<workspaces>/<slug>/snapshots.git` (outside the folder), `diff` and `undo` of the last turn.
- **Tools:** `detect_tools` (`mod.rs`) runs `--version` at connect (`Hello`) and every minute after (`watch_tools`, `SCRAPTRON_TOOLS_SECS`), sending `WorkerMsg::Tools` when the answer changed. The server saves them and notifies the owner of tools newly missing (`newly_missing` / `tell_missing` in `routes/workers.rs`, kind `worker_tools`).
- **`update.rs`:** self-update. It downloads `/download/scraptron`, checks the SHA-256, waits for a moment between turns (`Sessions::close_between_turns`, `sleep_all`, `WorkerMsg::Restarting`: the server holds its messages meanwhile, `Hub::hold`) and re-executes itself with `SCRAPTRON_WORKER_TOKEN` in the environment. Work a restart would cut short (merge, sign-in, cleaning worktrees) takes a `Sessions::job()`. Windows can't replace a running program: the old one moves to `.old`, and the worker exits with 75 for the installer's `start-worker.ps1` to start the new one.
- **`../os.rs`:** what differs between macOS, Linux and Windows (home folder, owner-only files, ending a process tree, finding `claude` / `codex`). Use it instead of `std::os::unix` or `HOME`; `cargo check --target x86_64-pc-windows-gnu` shows what breaks on Windows. `tests/worker.rs` runs on macOS and Linux only (shell-script stand-ins).

## Scraptron's tools (`src/mcp.rs`)

A third list is for a person's own apps (`SCRAPTRON_MCP_MODE=person`, `src/person_mcp.rs`): list_projects, list_agents, list_tasks, get_task, add_task, move_task, list_chats, read_chat, start_chat, message_chat, ask_manager, list_plans, decide_plan. They call the ordinary `/api` with the person's access token (`SCRAPTRON_ACCESS_TOKEN`, or the file in `SCRAPTRON_ACCESS_TOKEN_FILE`), so access is checked as for the browser. `scraptron connect` (`src/connect.rs`) puts them, and the skill in `src/skills/scraptron/SKILL.md`, into an app.


`scraptron mcp` serves one of five tool lists, by `SCRAPTRON_MCP_MODE`: manager (default), `agent`, `product_owner`, `scrum_master`, `person`.
- **Manager** (`tools()` / `call()`; `tools()` joins `base_tools` with `org_tools`, `work_tools` and `watch_tools`): get_company, propose_plan, get_plan, get_session, get_tasks, remember, recall, forget, create_project, ask_agent.
- **Agents** (`SCRAPTRON_MCP_MODE=agent`; `agent_tools()` + `team_tools()` / `agent_call()`): update_plan, ask_user, remember, recall, forget, list_teammates, ask_agent, review_task.
- **The CEO Manager, the Product Owner and the Scrum Master** also get `ask_user` (`with_ask_user`, the same `ask_user_tool()` agents have; answered by `ask_user_call` in `answer` before any list's own call, offline). The worker turns the call into a `Question` event for every chat kind.
- **Everyone with a chat token** also gets `attachment_tools()` (`with_attachments`, answered by `attachment_call` before the list's own call): list_attachments and read_attachment, over `/api/pm/attachments` (`routes/uploads.rs`), the text of the chat's own files read by `crate::extract` (PDF, Word, Excel, PowerPoint, OpenDocument, text) and kept in `chat_uploads.text`. They are not named `read_file`, which Gemini CLI has already.

The manager's and the agents' lists both have an `ask_agent`. When you edit by search-and-replace, anchor on text unique to the list you mean. The unit test `mcp::tool_lists` checks which side has which tool. The `agent-tool` skill has the full recipe.

## Gotchas learned the hard way

- **Ending a turn** writes its status, answers (`team::answer`) and note in one transaction, then `manager::settle_turn` runs. Anything that can fail after that commit must be something a resend or `settle_leftovers` can make up for.
- **Deleting or cutting off** goes through `sessions::delete_sessions` / `workers::cut_off`: settling starts what waits, so first make sure it can't start there.
- **A worker message** is confirmed once it is saved. What the database will never take is given up (`hopeless`); everything else comes again, so applying it twice must do no harm.
- **Old names** (from before the rename: `HQ_*`, `~/.hq`, `x-hq-*`, `/download/hq`, `hq/` branches) are understood in `src/compat.rs` and the places it names. Use only the new ones; read headers of agents and scripts with `compat::header`.
- **Claude headless (`-p`):**
  - TodoWrite and AskUserQuestion don't work, which is why Scraptron has `update_plan` and `ask_user`.
  - Every `mcp__scraptron__*` tool must be in the worker's `--allowedTools` list (`run_claude` in `worker/sessions.rs`). Nobody can answer a permission prompt, so a tool missing from the list is refused.
  - The "Plan only" mode blocks MCP tools.
- **Codex** asks before any MCP tool, and approvals are off, which means "no". The `scraptron` server is passed with `default_tools_approval_mode: "approve"`.
- **A resumed chat keeps its last model** in Claude Code and Codex when none is named, so the worker always names one on resume, the default too (`claude::default_model`, `Codex::default_model`).
- **What an older worker can't do** is told by `workers.can` (`WorkerMsg::Hello.can`, `protocol::CHANGE_MODEL`): every build calls itself 0.1.0.
- **Where a chat came from** is `sessions.origin` (`person`, `task`, `agent`, `auto`), set in `start_chat`. A chat Scraptron starts by itself passes `NewChat.auto`, so it stays out of people's own lists.
- **A running agent process is reused between turns,** so changed instructions don't reach it. To tell an agent something changed (tasks, notes), prefix its next prompt. See `sessions.task_digest` / `memory_digest` in `continue_inner`.
- **Every new `UiEvent` variant** needs a line in the SSE filter in `routes/workers.rs` (`events`): either map it to a session (then visibility is checked) or to a person. Otherwise it may reach everyone.
- **New `Hub` fields** must be initialised in `impl Default for Hub` (`hub.rs`).
- **`hub` state is in memory and lost on restart:** live text, connections, reply channels. Anything that must survive goes in Postgres, as the person's queue (`session_queue`), agents' messages and the manager's updates (`agent_inbox`, `agent_messages.awaiting`) and a chat's hops, asks and digests (columns of `sessions`) do.
- **Never set a session's status to `stopped` yourself.** `sessions::interrupt` does it and settles the turn, so its task, its person and waiting teammates hear of it.
- **A turn starts only through `continue_inner` or `start_chat`.** They claim it (and a task) in one SQL step before the worker hears of it. A new way to start a turn goes through them.
- **Running agents and managing workers are different rights.** `access::run_access` (whose machine it is, or a share) for anything that runs on or reads a machine; `access::worker_access` (admins too) for managing it.
- **Turns are numbered** (`sessions.turn`, in `Run` and `Status`): a status about an earlier turn is ignored. Stopping goes through `sessions::stop_sessions`, which keeps the wish for a worker that is away; deleting what chats belong to goes through `end_sessions` first.
- **The worker's own git** runs through `guard::git`, and only in a worktree that is `genuine`: its settings and hooks are the agent's to write.
- **Worker messages:** `Status` and `Event` are checked against the session's worker in `workers::handle`. A new message about a session needs that check too. They arrive as `Seq` and are confirmed with `Ack`; the worker keeps and resends the rest.
- **What a process was started with** (mode, git access, model, token) can't change while it runs: `Launch` in `worker/sessions.rs`. Add to it whatever else ends up on the command line and may change between turns.
- **Agents must not read the server's files:** a new secret in `SCRAPTRON_HOME` goes into `worker/guard.rs`.
- **When any turn ends,** `manager::on_session_settled` runs: first `team::after_turn` (replies to waiting agents, then the person's queued messages, then the inbox), then updates waiting for the manager (`team::deliver_notes`), then the task status (idle: `review`, failed: `failed`, stopped: back to `approved`) and its notification, and last `scheduler::poke` starts queued tasks. `notify::turn_ended` is called from the worker status handler.
- **`sqlx::query_as` SQL is not checked at compile time** (no `query!` macros). An API test is the only check of your SQL.
- **Local folders as repositories:** `~/…` paths are expanded on the worker, not on the server.

## Tests (`tests/api.rs`, `tests/worker.rs`)

`tests/worker.rs` runs the real worker against the real server, with a stand-in for `claude` and a proxy whose connections can be cut. Use it for anything about processes or the connection. For the server alone, `world(db)` in `tests/api.rs` sets up an owner, a project, people, agents and fake workers.

- `#[sqlx::test(migrator = "scraptron::MIGRATOR")] async fn name(db: PgPool)` gets a fresh database.
- Build the app with `scraptron::app(AppState { … })`, then `setup(&app)` creates the owner account (test password `a long password`).
- `Call::new("POST", "/api/...").json(json!({...})).send(&app).await` returns `(StatusCode, Value)`. It sends the local token by default; use `.as_user(cookie)` for a signed-in browser.
- **Agent tool calls:** build the request with the headers `x-scraptron-pm-session` and `x-scraptron-pm-token: security.pm_token_for(sid)`. See `agents_find_and_message_teammates` and `agents_remember_between_chats`.
- **Fake worker:** insert a `workers` row, create `tokio::sync::mpsc::unbounded_channel()`, then `state.hub.connect(wid, tx)`. Read the `ServerMsg`s from `rx`, or answer them (`fake_worker` answers `ListDir` / `CheckRepo` with the real functions).
- To run a whole turn end without a worker, update the session status yourself, then call `scraptron::routes::manager::on_session_settled(&state, sid, "idle")`.
