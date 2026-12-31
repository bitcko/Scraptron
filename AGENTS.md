# Scraptron: guide for coding agents

Scraptron is a web app where one person (the "CEO") runs a company of AI coding agents. Agents are Claude Code, Codex, Gemini CLI or Antigravity CLI sessions running on **workers** (machines running `scraptron worker`). People manage projects, teams, agents and tasks, chat with agents, watch them in a 3D office, and talk to a **CEO Manager** agent that plans work and assigns it.

Read this file first. Folder guides add detail: [src/AGENTS.md](src/AGENTS.md) (server and worker), [web/AGENTS.md](web/AGENTS.md) (web app). [docs/CODEMAP.md](docs/CODEMAP.md) explains how the main flows work end to end. [HANDOFF.md](HANDOFF.md) records what was built, what was checked live, and what is next.

## Stack

- **Server and worker:** Rust (edition 2021), Axum 0.8, sqlx with Postgres, tokio, tokio-tungstenite. One binary, `scraptron`, with these subcommands:
  - `scraptron serve`: API, web UI and this machine's worker.
  - `scraptron worker`: runs agent sessions on a machine.
  - `scraptron mcp`: Scraptron's tools over stdio: for the agents it runs, and (`SCRAPTRON_MCP_MODE=person`) for a person's own apps.
  - `scraptron connect <app>`: puts Scraptron's tools and skill into Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code (`src/connect.rs`).
  - `scraptron reset-link`: a password reset link for a locked-out owner.
  - `scraptron backup` / `scraptron restore`: everything in one file, and back (`src/backup.rs`).
  - With no `DATABASE_URL`, these and `serve` use Scraptron's own Postgres in `<home>/postgres` (`src/pg.rs`). Release builds carry the web app (`SCRAPTRON_EMBED_WEB=1`, `build.rs`); `scripts/install.sh` / `install.ps1` install in one step.
- **Database:** Postgres 17 in Docker on `127.0.0.1:5445` (`docker-compose.yml`). Migrations live in `migrations/NNNN_name.sql` and are applied at start.
- **Web:** React 19, Vite, TypeScript, Tailwind 4, TanStack Query, react-hook-form, zod 4, use-intl, Radix Dialog, sonner, three.js. The code follows Clean Architecture + MVVM.
- **Landing page:** its own Next.js app in `landing/` (App Router, exported as a static site). It reuses the web app's 3D office modules (`web/src/features/office/scene`, alias `@office`).
- **Agents:** Claude Code (`claude -p`, stream-json), Codex (`codex app-server`, JSON-RPC) Gemini CLI (`gemini -o stream-json`) and Antigravity CLI (`agy`, stream-json), both one run per turn, run on the workers. Scraptron's own tools reach them as an MCP server (`scraptron mcp`).

## Commands

```bash
make db        # Postgres in Docker (127.0.0.1:5445)
make dev       # API on :4780 + Vite on :5173 (open http://localhost:5173)
make test      # cargo test (unit + API tests on real Postgres), web and landing tests (vitest)
make check     # clippy, web typecheck and lint (no warnings allowed)
make landing   # the landing page (Next.js) on :3000
cargo build    # server; the dev server runs target/debug/scraptron
cd web && npx tsc -b --noEmit && npx vitest run && npx vite build
```

- `cargo test -- --test-threads=3` runs them all; more at once can run out of `sqlx`'s 20 test connections (`PoolTimedOut`).
- `cargo test --test api <name>` runs one API test, and `cargo test --lib <name>` runs one unit test.
- `cd web && npx vitest run src/features/shared/__tests__/<file>` runs one web test file.
- `scraptron serve --dev` serves the built UI from `web/dist` on :4780, so rebuild the web (`npx vite build`) for it to show UI changes.
- Restart the server after adding a migration or changing worker code. The local worker is a child of `scraptron serve` and restarts with it.

## Rules

**Security** (never weaken these; [src/AGENTS.md](src/AGENTS.md) explains each):
- Every API handler checks access with `crate::access`: the project role (viewer < editor < manager), worker access, or "is it yours". Anything the person may not see answers 404 "not found", not 403.
- Tokens and passwords never go on a command line, in a URL or in a log. Workers get `SCRAPTRON_WORKER_TOKEN` through the environment; the installer passes it to curl on stdin. Store only hashes (SHA-256 for tokens, Argon2id for passwords).
- Values that reach a command line (agent names, models, branches, repository URLs, permission modes) go through `src/validate.rs`. None may start with `-`. Permission modes come from a fixed list; `bypassPermissions` is never offered.
- Agent tools (`/api/pm/*`) authenticate with a per-session token (`Security::pm_token_for(session)`) and act as that session's person. Check the session kind (manager or agent) and the project.
- Hosted mode (`SCRAPTRON_PUBLIC_URL`) has extra rules: Secure cookies, a setup code for the first account, the local token accepted only from loopback, and no local worker. A folder path as a git repository is allowed only as everywhere else: the project owner's, on one of their own machines (`check_local_repo`), with its agents run only there.
- Agent output is untrusted. The web renders it with `ui/markdown.tsx`, which builds React nodes and never HTML strings. Images from the web load only after a click.
- Admins manage accounts and workers, not their contents: no project, chat, agent or team of someone else's without an invite (`access.rs` has no admin shortcut; `Actor::is` for owning, `manages_worker` for workers).
- A worker's folders are browsable only by its own person, and agents run on it only for its person and those it is shared with. An admin manages every worker, but neither browses nor runs on someone else's.
- The local token can't change accounts, sign-in, invites, roles, sharing, machines, the network or access tokens (`auth::token_may`).
- A person's MCP servers and skills (`routes/mcp_servers.rs`, `routes/skills.rs`) go only with that person's own chats (`for_chat`), never a teammate's; secrets are sealed with `secret.key`, returned by name only, and run on someone else's machine only with the share's `allow_mcp`.
- Personal access tokens (`Authorization: Bearer scr_…`, `routes/access_tokens.rs`) act as their person: `read` only looks, `write` may what the local token may; never on the plain network listener, never for tokens. Stored hashed, made only in a signed-in browser. `scraptron connect` keeps one in `<home>/access-token` (owner-only, guarded from agents) and app configs name the file, never the token.
- What agents do on a machine through Scraptron (`/api/pm/machine`: commands, a browser, phones) is decided by the server: the permission mode (`MachineAsk::needs`), the owner's `workers.allow_machine` and the share's `allow_machine`. Programs in an iOS Simulator run outside the macOS guard, so simulators, `idb`'s sockets and the person's own adb server stay closed to agents (`guard::Phones`) unless the owner turned on `allow_simulator_apps`, and never through a share.
- What an agent may do in the app and on machines (`agents.app_access`, `worker_access`, `git_access`, `permission_mode`) is checked for every call of its tools (`permissions::gate`, `machine::act`). Only its owner changes it, signed in to the browser: not the local token, not an access token (`auth::WithToken`). The manager may ask (`change_permissions`); it always waits. A new `/api/pm` route that changes something needs its permission in `permissions::needed`. The manager, Product Owner and Scrum Master use only their person's own machines.
- A worker speaks only for the sessions it runs; agents never inherit the server's environment and (macOS) can't read its secrets (`worker/guard.rs`).

**Code:**
- Keep the layers. Server: `routes/` (HTTP), `access.rs` (who may), `validate.rs` (input), `models.rs` (rows and bodies). Web: domain → data → feature view-model → component (see [web/AGENTS.md](web/AGENTS.md)).
- Every feature gets tests:
  - **Server:** an API test in `tests/api.rs` (`#[sqlx::test(migrator = "scraptron::MIGRATOR")]`, a fresh database per test).
  - **Web:** a vitest test on the in-memory repositories (`renderApp`).
  - **Pure logic:** unit tests next to the code.
- User-facing text goes in `web/src/i18n/messages/en.json`. Write plain, sentence-case words that say what happens ("Send now", not "Submit"). Server error messages are shown to people as they are, so write them the same way: say what is wrong and what to do.
- Never edit a migration that has shipped; add a new one. Number them in order (`0067_…` is next).
- Doc comments (`///`, `/** */`) say why or what for, in plain words.
- No new dependency without a clear need. Ask before adding one.

**Workflow:**
- Before you commit, run `cargo build` (no warnings), `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npx tsc -b --noEmit`, `npm run lint` (oxlint, no warnings), `npx vitest run` and `npx vite build` (`make check` runs clippy, the typecheck and lint; there is no CI, so nothing runs them for you). When `landing/` changed, also `npm run typecheck`, `npm test` and `npm run build` there.
- Update [README.md](README.md) (what people can do), the landing docs (`landing/content/docs/`), the page's in-app quick guide (`Guides.pages` in `web/src/i18n/messages/en.json`) and [HANDOFF.md](HANDOFF.md) (what was built, where, how it was checked, what wasn't) with every change people can notice. The `finish-change` skill has the list.
- Commit messages follow Conventional Commits (`feat: …`, `fix: …`): the subject at most 72 characters, and a body that says what changed and why.
- Never deploy, create cloud resources or create GitHub repositories without the owner's explicit go-ahead.

## Where things are

```
src/main.rs            CLI (serve / worker / mcp / reset-link), starting the local worker
src/lib.rs             app(): /api router + guard + web UI; MIGRATOR
src/state.rs           AppState (db, security, hub, network listeners), Security (local token, pm tokens)
src/auth.rs            the request guard (cookie, local token, pm token, Host/Origin checks), Actor
src/access.rs          roles: project_role, visible_*, worker_access, strictest permission mode
src/hub.rs             in-memory live state: worker connections, UiEvent broadcast (SSE), reply channels, queues
src/protocol.rs        worker <-> server WebSocket messages (ServerMsg, WorkerMsg, SessionEvent)
src/routes/            one file per resource (see src/AGENTS.md)
src/worker/            the worker: mod.rs (connection), sessions.rs, outbox.rs, guard.rs, claude.rs, codex.rs, gemini.rs, antigravity.rs, accounts.rs, mcp_servers.rs, skills.rs, git.rs, files.rs, update.rs
src/mcp.rs             `scraptron mcp`: a tool list each for the manager, agents, Product Owner, Scrum Master and a person's own apps
src/notify.rs          in-app notifications
src/scheduler.rs       starts queued tasks when a worker has room
src/memory.rs          agent memory (notes put into chats)
migrations/            SQL, applied in order at start
tests/api.rs           API tests (real Postgres, fake workers via mpsc channels)
tests/worker.rs        the real worker against the real server (stand-in claude, cut connections)
web/src/               the web app (see web/AGENTS.md)
landing/               the public landing page (Next.js, static export; app/ markup, lib/ scene and demos)
deploy/, Dockerfile     hosted deployment (docs/HOSTING.md): terraform/ (Lightsail, website, email), ec2/ (the server's compose file)
docs/                  ARCHITECTURE.md (original design and plans), CODEMAP.md (how it works now), HOSTING.md
scripts/               deploy.sh, install.sh / install.ps1, docs-media/ (docs screenshots), throwaway-server.sh and shot.mjs for live checks
```

## Words used in the code

- **Worker:** a machine running `scraptron worker`. The **local worker** is the one `scraptron serve` starts. Workers can be shared with other people (`worker_shares`: `run` or `view`, limits on tools and modes).
- **Session:** one chat with an agent, which is a real process of the agent's tool in a git worktree on branch `scraptron/<agent>/<n>`. Statuses: `starting`, `running`, `idle`, `stopped`, `failed`.
- **CEO Manager:** the agent with `kind = 'manager'`, one per person (`owner_id`; `manager::manager_for` finds it, or makes it for a new account). It runs on the tool its person picks (`agents.auto_tool`: by default Claude Code when the machine has it, then Codex, then Gemini CLI), on every tool with the Scraptron tools only (commands go through `/api/pm/machine`, when its permissions allow them), in the `_manager` workspace. Its built-in instructions are reset at every start (`MANAGER_INSTRUCTIONS`); people's extra instructions live in `agents.custom_instructions`.
- **Plan:** tasks the manager proposes; they wait for the CEO's approval. A plan of kind `stories` is the Product Owner's: approved, its stories go to the backlog instead of starting.
- **Scrum Master:** the agent with `kind = 'scrum_master'`, one per person (`scrum::scrum_master_for`), like the Product Owner; it proposes sprints (`/api/pm/sm/*`, `SCRAPTRON_MCP_MODE=scrum_master`).
- **Product Owner:** the agent with `kind = 'product_owner'`, one per person (`product_owner::product_owner_for`). Like the manager it runs on the tool its person picks, with Scraptron's tools only, in its own folder; it works in a project's chat and proposes stories (`/api/pm/po/*`, `SCRAPTRON_MCP_MODE=product_owner`).
- **pm token / PmSession:** how Scraptron's tools inside a session call `/api/pm/*` as that session.
- **Notes (memory):** what agents keep between chats: their own per project, team notes per project, and the manager's per person.
- **Queue:** messages a person sends while the agent works (`session_queue`); they go together at the end of the turn.
- **Inbox:** messages from other agents (and updates for the manager) waiting for a busy chat (`agent_inbox`).
- **Workspace member:** someone an owner let into their whole workspace (`workspace_members`): their role counts on every project the owner has (`access::project_role` / `project_roles`), and they see the owner's agents and teams. Running on the owner's workers still needs a share.
- **Queued task:** approved, waiting for a worker with room (`tasks.queued_by` says for whom it starts). With no `queued_by`, a person put it there by hand and starts it.
