# Worker accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A worker's owner signs in to extra Claude Code / Codex / Gemini CLI accounts from the Workers page, and each project picks which account its chats run on, never falling back to another.

**Architecture:** Accounts are rows on the server (`worker_accounts`, no secrets) and folders on the worker (`<home>/accounts/<id>/`), handed to the tool through its config-folder variable. Sign-in runs the tool's own login on the worker over new worker messages; the app shows the link and passes Claude's code back. `pick_worker` pins a project's chats to the account's worker, and `AgentSpec.account` tells the worker which folder to use.

**Tech Stack:** Rust (Axum 0.8, sqlx/Postgres, tokio), React 19 + TanStack Query + zod 4 + use-intl, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-worker-accounts-design.md`

## Global Constraints

- Tools and their folder variables: `claude` → `CLAUDE_CONFIG_DIR`, `codex` → `CODEX_HOME`, `gemini` → `GEMINI_CLI_HOME` (+ `GEMINI_API_KEY` read from `<folder>/api-key`).
- Account folder: `<home>/accounts/<account uuid>/`, owner-only (`crate::os` helpers), `<home>` = the worker's Scraptron folder (`home_of(workspaces)` in `worker/mod.rs`).
- Statuses: `signing_in`, `ready`, `signed_out`, `removing`.
- Only the worker's owner (`Actor::is(owner_id)`), never admins, may add / sign in / sign out / remove accounts or see a sign-in link. Anyone else: 404 "not found".
- The local token and personal access tokens may not change accounts: add `"accounts"` to `auth::token_may`'s refused list (like `"workers"`).
- Codes, API keys and sign-in links are never logged, never stored in Postgres, never on a command line (stdin or a file only).
- A login left waiting 10 minutes is ended by the worker (status `signed_out`).
- No fallback: a project whose account can't be used gets a 409 with the exact messages below; never another worker, never the default login.
- Labels go through `validate.rs` like agent names (1–40 chars, no leading `-`).
- New migration `migrations/0053_worker_accounts.sql`; never edit shipped ones.
- User-facing text in `web/src/i18n/messages/en.json`, plain sentence case.
- No new dependencies.

## Review Focus

1. **Removing an account a project uses.** Expected: refused with 409 "Work is used by PickyPark. Pick another account there first." — never a silent switch to Default. (`project_accounts.account_id` is `ON DELETE RESTRICT`; test in Task 1.)
2. **The local token, an access token or an admin trying account routes.** Expected: refused (token) / 404 (admin, other people). Tests in Task 1.
3. **A code sent when no login is waiting, or twice.** Expected: 409 "No sign-in is waiting for Work. Press Sign in again." Test in Task 2.
4. **Setting a project to another person's account, or a `signed_out` one.** Expected: 404 / 400 "Work is signed out. Sign in again on the Workers page." Test in Task 1.
5. **The account's worker offline or the account signed out when a chat or queued task starts.** Expected: 409 with the spec's messages; a queued task stays queued while offline. Tests in Task 3.

---

### Task 1: Accounts and project accounts on the server (no worker yet)

**Files:**
- Create: `migrations/0053_worker_accounts.sql`
- Create: `src/routes/accounts.rs`
- Modify: `src/routes/mod.rs` (merge `accounts::router()`), `src/models.rs` (rows and bodies), `src/validate.rs` (`account_label`), `src/auth.rs` (`token_may`), `src/routes/projects.rs` (`remove` unaffected; project form reads accounts)
- Test: `tests/api.rs`

**Interfaces:**
- Produces (SQL):
  - `worker_accounts(id uuid pk, worker_id uuid not null references workers on delete cascade, tool text not null check (tool in ('claude','codex','gemini')), label text not null, email text not null default '', status text not null default 'signing_in' check (status in ('signing_in','ready','signed_out','removing')), created_at timestamptz not null default now(), unique (worker_id, tool, label))`
  - `project_accounts(project_id uuid references projects on delete cascade, tool text not null, account_id uuid not null references worker_accounts on delete restrict, primary key (project_id, tool))`
- Produces (Rust, `src/models.rs`): `WorkerAccount { id: Uuid, worker_id: Uuid, worker_name: String, tool: String, label: String, email: String, status: String }`, `NewAccount { tool: String, label: String, #[serde(default)] api_key: Option<String> }`, `ProjectAccountInput { tool: String, account_id: Option<Uuid> }`.
- Produces (HTTP):
  - `GET /api/workers/{id}/accounts` → `[WorkerAccount]` (owner only)
  - `GET /api/accounts` → every account on the caller's own workers (for the project form)
  - `POST /api/workers/{id}/accounts` (`NewAccount`) → 201 `WorkerAccount` (Task 2 adds the worker call; here it inserts `signing_in`)
  - `DELETE /api/accounts/{id}` → 202, status `removing` (Task 2 completes it); 409 when a project uses it
  - `GET /api/projects/{id}/accounts` → `{ "claude": WorkerAccount|null, "codex": …, "gemini": … }` (viewer)
  - `PUT /api/projects/{id}/accounts` (`ProjectAccountInput`) → same shape (manager role and owner of the account's worker)
- Produces (helper): `pub async fn project_account(db: &PgPool, project: Uuid, tool: &str) -> sqlx::Result<Option<WorkerAccount>>` in `accounts.rs`, used by Task 3.

- [ ] **Step 1: Write the failing API tests** in `tests/api.rs`:
  - `accounts_owner_adds_lists_and_removes`: owner POSTs `{tool:"claude", label:"Work"}` on their worker → 201, `status == "signing_in"`; GET lists it; DELETE → 202 and status `removing`.
  - `accounts_hidden_from_others_and_admins`: another person and an admin get 404 on GET/POST/DELETE; the local token's POST is refused (403 or the guard's refusal status `token_may` gives).
  - `accounts_label_rules`: `""`, `"-x"`, 41 chars → 400; same label twice for one tool → 409 "There is already a Claude Code account named Work on this machine."
  - `project_account_rules`: PUT with someone else's account → 404; with a `signed_out` account → 400 "Work is signed out. Sign in again on the Workers page."; with a `ready` one → 200 and GET shows it; `account_id: null` → Default.
  - `account_in_use_cannot_be_removed`: project uses it → DELETE 409 "Work is used by PickyPark. Pick another account there first."
- [ ] **Step 2: Run** `cargo test --test api accounts_ project_account` — expect FAIL (routes 404).
- [ ] **Step 3: Write the migration, models, `validate::account_label(&str) -> Result<String, AppError>`, `token_may` entry, and the routes.** Access: `access::is_own_worker(&db, &actor, worker)` (new, `owner_id = actor.id`, no admin shortcut) for account routes; `access::require_project(.., Role::Manager)` for the PUT.
- [ ] **Step 4: Run** the same tests — expect PASS. Then `cargo clippy --all-targets -- -D warnings`.
- [ ] **Step 5: Commit** `feat: worker accounts and project accounts on the server`.

### Task 2: Signing in, signing out and removing on the worker

**Files:**
- Create: `src/worker/accounts.rs`
- Modify: `src/protocol.rs`, `src/hub.rs`, `src/routes/workers.rs` (`handle`, and Hello/`watch_tools` status), `src/routes/accounts.rs`, `src/worker/mod.rs` (ServerMsg match, status check every few minutes), `src/hub.rs` `UiEvent` + the SSE filter in `routes/workers.rs` `events`
- Test: `src/worker/accounts.rs` (unit), `tests/api.rs` (fake worker), `tests/worker.rs` (stand-in `claude`)

**Interfaces:**
- Consumes: Task 1 tables and routes.
- Produces (protocol):
  - `ServerMsg::AccountLogin { account: Uuid, tool: String, #[serde(default)] api_key: Option<String> }`
  - `ServerMsg::AccountCode { account: Uuid, code: String }`
  - `ServerMsg::AccountLogout { account: Uuid, tool: String, remove: bool }`
  - `WorkerMsg::AccountPrompt { account: Uuid, url: String, #[serde(default)] code: String }`
  - `WorkerMsg::AccountStatus { account: Uuid, ok: bool, #[serde(default)] email: String, #[serde(default)] error: String, #[serde(default)] removed: bool }`
  - `Hello` gains `#[serde(default)] accounts: Vec<(Uuid, bool, String)>` (id, signed in, email).
- Produces (worker, `src/worker/accounts.rs`):
  - `pub fn folder(home: &Path, account: Uuid) -> PathBuf`
  - `pub fn env_for(tool: Tool, folder: &Path) -> Vec<(String, String)>` (gemini adds `GEMINI_API_KEY` from `folder/api-key` when present)
  - `pub fn login_command(tool: Tool) -> Vec<&'static str>`: claude `["auth","login"]`, codex `["login","--device-auth"]`
  - `pub fn parse_prompt(tool: Tool, line: &str) -> Option<(String, String)>` (url, device code)
  - `pub async fn status(tool: Tool, folder: &Path) -> (bool, String)` (runs `claude auth status` / `codex login status` and reads `loggedIn` / email)
  - `pub struct Logins` holding waiting login processes by account (stdin kept for Claude's code), each ended after 600 s.
- Produces (HTTP): `POST /api/accounts/{id}/sign-in` (again, for `signed_out`), `POST /api/accounts/{id}/code` `{code}` → 204, `POST /api/accounts/{id}/sign-out` → 202, `GET /api/accounts/{id}/prompt` → `{url, code}` from the hub (owner only, 404 when none).
- Produces (event): `UiEvent::AccountChanged { worker_id: Uuid, account: Uuid }`, routed to the worker's owner in the SSE filter.

- [ ] **Step 1: Unit tests** in `worker/accounts.rs`: `parse_prompt` finds the URL in Claude's "If the browser didn't open, visit: https://…" line and Codex's URL + code lines; `env_for(Claude, f)` is `[("CLAUDE_CONFIG_DIR", f)]`, Codex `CODEX_HOME`, Gemini `GEMINI_CLI_HOME` plus the key from the file; `folder` is under `<home>/accounts/<id>`.
- [ ] **Step 2: API tests with a fake worker:** `account_sign_in_flow` (POST account → worker gets `AccountLogin`; fake answers `AccountPrompt` → `GET …/prompt` shows the URL; POST code → worker gets `AccountCode` with that code; fake answers `AccountStatus{ok:true,email}` → row `ready` with the email); `account_code_without_login` → 409 "No sign-in is waiting for Work. Press Sign in again."; `account_remove_waits_for_worker` (DELETE → `AccountLogout{remove:true}`; row gone only after `AccountStatus{removed:true}`); offline worker on POST → 409 "Baqer's Mac is offline. Start its worker, then sign in."
- [ ] **Step 3: Worker test** in `tests/worker.rs`: a stand-in `claude` script that, for `auth login`, prints the visit line, reads one line from stdin and writes `$CLAUDE_CONFIG_DIR/ok`; for `auth status` prints `{"loggedIn":true,"email":"w@example.com"}` when that file exists. Assert the server row ends `ready` with that email.
- [ ] **Step 4: Run** `cargo test --lib accounts` and `cargo test --test api account_` and `cargo test --test worker account` — expect FAIL.
- [ ] **Step 5: Implement** protocol, hub (`account_prompts: Mutex<HashMap<Uuid, (String, String)>>`, init in `Default`), server handlers (update row, store/clear prompt, send `AccountChanged`), worker handling in `tokio::spawn` (login via `guard::scrub`-ed `Command` with `env_for`, never the sandbox's agent profile), Gemini key written to `folder/api-key` owner-only, status check at Hello and every 5 minutes with the tool check.
- [ ] **Step 6: Run** the tests — expect PASS; clippy clean.
- [ ] **Step 7: Commit** `feat: sign in to more tool accounts on a worker from the app`.

### Task 3: Chats run on the project's account

**Files:**
- Modify: `src/protocol.rs` (`AgentSpec`), `src/routes/sessions.rs` (`pick_worker`, `specs`), `src/worker/sessions.rs` (`Launch`, spawns), `src/worker/claude.rs`, `src/worker/codex.rs`, `src/worker/gemini.rs` (env), `src/worker/guard.rs` (profile), `src/scheduler.rs` (queued task keeps waiting while the account's worker is offline)
- Test: `tests/api.rs`, `src/worker/guard.rs` (unit), `tests/worker.rs`

**Interfaces:**
- Consumes: `accounts::project_account(db, project, tool)` (Task 1), `accounts::folder` / `env_for` (Task 2).
- Produces: `AgentSpec.account: Option<Uuid>` (`#[serde(default, skip_serializing_if = "Option::is_none")]`); `Launch.account: Option<Uuid>`; `guard::command(bin, root, own, account: Option<&Path>)`.

- [ ] **Step 1: API tests:** `project_account_pins_worker` (two online workers; project uses an account on B → chat starts on B with `agent.account == Some(id)`); `project_account_offline` → 409 "Work (Claude Code) is on Baqer's Mac, which is offline. Start its worker, then try again."; `project_account_signed_out` → 409 "The Work Claude Code account on Baqer's Mac is signed out. Sign in again on the Workers page."; `no_project_account_uses_default` (`agent.account == None`); `chat_outside_project_uses_default`; `queued_task_waits_for_account_worker` (offline → stays `queued`); `project_account_not_for_shares` (a project member who runs on the owner's worker only through a share → 409 "This project's Work account runs only for Baqer. Ask them to start it, or pick Default."; never the default login instead).
- [ ] **Step 2: Guard unit test** `profile_denies_other_accounts`: profile for `account = Some(a)` denies `<home>/accounts` and allows `<home>/accounts/a`; with `None`, all of `<home>/accounts` is denied.
- [ ] **Step 3: Worker test:** a session for an agent with `account` set starts the stand-in `claude` with `CLAUDE_CONFIG_DIR` = that account's folder (stand-in echoes it into its output).
- [ ] **Step 4: Run** — expect FAIL.
- [ ] **Step 5: Implement.** `pick_worker` reads the project's account for `runs_on` before choosing: sets `wanted` to its worker, errors as above, filters candidates to that worker. `Launch::of` copies `account`, so a changed account restarts the process at the next turn. Each spawn adds `env_for(tool, folder)` when `account` is set.
- [ ] **Step 6: Run** — expect PASS; then the full `cargo test -- --test-threads=3` and clippy.
- [ ] **Step 7: Commit** `feat: a project's chats run on the account it picks`.

### Task 4: Web: accounts on the Workers page, the project setting, the chat label

**Files:**
- Modify: `web/src/domain/models/index.ts` (`WorkerAccountSchema`, `ProjectAccountsSchema`, `AccountPromptSchema`), `web/src/domain/repositories/index.ts` (`AccountRepository`), `web/src/data/repositories/scraptron-repositories.impl.ts` and `.local.ts`, the container wiring, `web/src/features/workers/use-workers-view-model.ts`, `web/src/features/workers/workers-screen.tsx` (accounts list + sign-in dialog), new `web/src/features/workers/account-sign-in-dialog.tsx`, `web/src/features/projects/components/project-form.tsx` (Accounts part), the chat header component (label "Claude Code · Work"), `web/src/i18n/messages/en.json`, the live-event handler for `account_changed`
- Test: `web/src/features/shared/__tests__/worker-accounts.test.tsx`

**Interfaces:**
- Consumes: Task 1–2 HTTP routes and `account_changed` event.
- Produces: `AccountRepository { list(worker: string): Promise<Result<WorkerAccount[]>>; mine(): Promise<Result<WorkerAccount[]>>; add(worker: string, i: { tool: ToolId; label: string; apiKey?: string }): Promise<Result<WorkerAccount>>; signIn(id: string); sendCode(id: string, code: string); prompt(id: string): Promise<Result<{ url: string; code: string }>>; signOut(id: string); remove(id: string); project(projectId: string): Promise<Result<ProjectAccounts>>; setProject(projectId: string, tool: ToolId, accountId: string | null): Promise<Result<ProjectAccounts>> }`

- [ ] **Step 1: Write the failing vitest** (`renderApp` with in-memory repositories): worker card lists "Work · rawan…@whitestork.me" under Claude Code with **Sign out**; **Sign in with another account** → name → shows **Open sign-in page** and a code box (Claude) → after the local repo marks it `ready`, the card shows the email; Codex shows the device code and no box; Gemini asks for an API key; project form shows **Accounts** with Default and "Work · Baqer's Mac" and saves the choice; removing an account in use shows the server's message.
- [ ] **Step 2: Run** `cd web && npx vitest run src/features/shared/__tests__/worker-accounts.test.tsx` — expect FAIL.
- [ ] **Step 3: Implement** model → repository (impl + local) → view model → components → `en.json` strings, following `web-feature`. The sign-in link opens in a new tab with a hint to use a private window.
- [ ] **Step 4: Run** the test, then `npx tsc -b --noEmit`, `npm run lint`, `npx vitest run`, `npx vite build` — expect all PASS.
- [ ] **Step 5: Commit** `feat(web): sign in to more accounts and pick one per project`.

### Task 5: Live check, docs and pull request

**Files:**
- Modify: `README.md` (More machines → Accounts), `HANDOFF.md`, `docs/CODEMAP.md` (sign-in flow)

- [ ] **Step 1: Live check** with the `live-check` skill (throwaway server, database and home, never the owner's real Scraptron): add a Claude account on the local worker, sign in through the app with a real second account (the person signs in in the browser), set a project to it, start a chat, and confirm with the agent's `/status`-style answer or the worker log that `CLAUDE_CONFIG_DIR` is the account folder. Screenshots of the worker card, the sign-in dialog and the project setting.
- [ ] **Step 2: Docs:** README (what people can do), HANDOFF (built, where, how checked, what not), CODEMAP (the sign-in messages).
- [ ] **Step 3: Full checks** (`finish-change`): `cargo build`, clippy, `cargo test -- --test-threads=3`, `npx tsc -b --noEmit`, `npm run lint`, `npx vitest run`, `npx vite build`.
- [ ] **Step 4: Commit, push, open the PR** against `main` on `origin` with a full description.
