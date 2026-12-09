# More than one tool account on a worker

Date: 2026-12-09. Status: design, waiting for approval.

## Why

One person often has two subscriptions for the same tool: a **personal** Claude account and a **work** one (for example, Whitestork's). Today a worker runs every agent under the tool's one login on that machine (`~/.claude`, `~/.codex`, `~/.gemini`). Using a second account means a second worker process with its own config folder, started by hand, with its own token. We tried that on 2026-12-09: it works, but it is fiddly (env files, tokens, terminal commands) and easy to get wrong.

What people want: **some projects run on the personal account and others on the work account, on the same machine**, chosen in the app.

## Goals

- A worker keeps using each tool's own default login, as today. Nothing changes for anyone who doesn't add an account.
- On the Workers page, the worker's owner can **sign in with another account** for Claude Code, Codex or Gemini CLI, from the browser, without a terminal. Each account has a name ("Work") and shows the email it is signed in as.
- A **project chooses which account** each tool uses (one choice per tool). Every chat in that project (its agents, the Product Owner and the Scrum Master working in it, reviewers) runs on that account.
- Accounts can be signed out and removed from the app.

## Non-goals

- Automatic switching to another account when one hits its usage limit.
- An account per agent or per chat.
- Using someone else's accounts through a worker share. A share keeps running on the machine's default login, as today.
- Moving accounts between machines. An account lives on the machine where it was signed in.

## Anti-goals (it fails even if it "works")

- **Running a work project on the personal account, or the other way round, without anyone noticing.** When the chosen account can't be used, the chat does not start and the app says why. It never falls back to another account.
- Tokens or sign-in codes on a command line, in a URL, in a log, or stored on the server.
- An agent able to read another account's credentials folder.

## Constraints from the code as it is

- The worker passes its own environment to the tools it starts, minus Scraptron's own variables (`worker/guard.rs`, `SERVER_ENV`). Each tool reads its login from a folder an environment variable can move:
  - Claude Code: `CLAUDE_CONFIG_DIR`. On macOS the login itself is in the Keychain, under an entry tied to that folder; on Linux and Windows it is in the folder.
  - Codex: `CODEX_HOME` (the worker already reads it for thread files, `worker/codex.rs`).
  - Gemini CLI: `GEMINI_CLI_HOME` (found in the installed CLI; check on Linux and Windows before relying on it).
- A process's settings can't change while it runs (`Launch` in `worker/sessions.rs`). The account goes into `Launch`, so a changed account restarts the chat's process at its next turn, as a changed model does.
- The worker chooser is `pick_worker` in `routes/sessions.rs`. Projects already have `preferred_worker_id`; folder projects are already pinned to one machine.
- Hosted mode: workers connect from anywhere over `wss://`. Sign-in must work when the browser and the worker are on different machines.
- Every new worker ⇄ server request follows the `worker-message` recipe (protocol enums, hub reply channel, fake-worker test).

## Approaches considered

**A. The project picks the account (chosen).** Each project has one account setting per tool. Choosing an account also fixes the worker that holds it. Matches how people think about it ("this is a work project"), keeps machines and accounts separate in the UI, and gives one clear place to look when something runs on the wrong account.

**B. Accounts as extra entries in the worker picker** ("Baqer's Mac · Work"). Less new UI, but it blurs machines and accounts: session limits, online state and the Workers page would all have to pretend one machine is two.

**C. An account per agent.** Doesn't fit: the same agent works on several projects, so its account would be wrong for some of them.

The person picked **A** on 2026-12-09.

## The design

### Accounts on a worker

- New table `worker_accounts`: `id`, `worker_id` (cascade on delete), `tool` (`claude` / `codex` / `gemini`), `label` (the name people give it, validated like other names), `email` (what the tool reports, may be empty), `status` (`signing_in`, `ready`, `signed_out`), `created_at`. No secrets. One `(worker_id, tool, label)` is unique.
- On the worker, each account is a folder: `<home>/accounts/<account id>/` (owner-only), passed as the tool's variable above. `<home>` is the worker's Scraptron folder.
- The default login is not a row: it is "no account" and uses the tool's usual folder.

### Signing in from the app

On the worker card, under each installed tool: its accounts (label, email, status), **Sign out**, **Remove**, and **Sign in with another account**.

1. The person gives a name and presses **Sign in**. The server creates the row (`signing_in`) and sends the worker a new message, `ServerMsg::AccountLogin { account, tool }`.
2. The worker creates the folder and starts the tool's own login with the folder's variable set:
   - Claude Code: `claude auth login`. It prints a link and waits for a code on stdin.
   - Codex: `codex login --device-auth`. It prints a link and a short code; the person approves in any browser and nothing is pasted back.
   - Gemini CLI: Google's sign-in has to finish in a browser on the worker machine. From the app, an account is added with an API key instead: the key is sent once to the worker over its connection, which writes it into the account's folder (owner-only) and passes it to Gemini as `GEMINI_API_KEY` from there. The server doesn't keep it.
3. The worker sends back the link (and Codex's code): `WorkerMsg::AccountPrompt { account, url, code }`. The app shows **Open sign-in page** and, for Claude, a box for the code. Opening it in a private window is suggested, so it doesn't reuse a browser already signed in to another account.
4. For Claude, the code goes to the server, then to the worker (`ServerMsg::AccountCode`), which writes it to the waiting process's stdin. The code is never logged and never stored.
5. When the login process ends, the worker runs the tool's status command (`claude auth status`, `codex login status`) and reports `WorkerMsg::AccountStatus { account, ok, email }`. The row becomes `ready` with its email, or the app shows what went wrong.
6. A login left waiting for 10 minutes is ended by the worker; the row goes back to `signed_out`.

Only the worker's owner can add, sign out or remove accounts (`access::worker_access` is not enough: admins manage workers but must not sign in to accounts on someone else's machine, so this uses "is it yours").

**Sign out** runs the tool's own logout with the folder set (`claude auth logout`, `codex logout`, deleting the Gemini key file), then marks the row `signed_out`. **Remove** signs out, deletes the folder on the worker and deletes the row. A worker that is offline gets these when it reconnects. The row only goes away once the worker confirms.

The worker also checks each account's status at connect and every few minutes (with the tool check it already runs, `watch_tools`), so an account whose login expired shows `signed_out`.

### A project's accounts

- New table `project_accounts`: `project_id` (cascade), `tool`, `account_id` (references `worker_accounts`, cascade). One row per project and tool, at most.
- Project settings (Projects → Edit) get an **Accounts** part: per tool, **Default** or one of the project owner's `ready` accounts on their own workers, shown as "Work · Baqer's Mac".
- Only the project's owner (or a manager of the project who also owns that worker) may set it, and only to an account on a worker they own.

### Running a chat

- `pick_worker` reads the project's account for the agent's tool. With one:
  - only that account's worker is a candidate (like a folder project's machine);
  - offline worker: `409` "Work (Claude Code) is on Baqer's Mac, which is offline. Start its worker, then try again.";
  - account not `ready`: `409` "The Work Claude Code account on Baqer's Mac is signed out. Sign in again on the Workers page.";
  - never another worker, never the default login.
- `AgentSpec` gets `account: Option<Uuid>`. The worker turns it into the tool's variable pointing at the account's folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_CLI_HOME` and the key). The account is part of `Launch`.
- Chats outside a project (CEO Manager, a person's chat with an agent with no project) use the default login.
- Queued tasks wait, as they do now for a busy worker, when the account's worker is offline. A signed-out account fails the start with the message above and tells the person.

### Keeping accounts apart

- `worker/guard.rs` denies agents reading and writing `<home>/accounts/`, except the one folder their own process was started with. On macOS the Claude logins are in the Keychain, which agents already can't read.
- Agents on a shared worker never get an account: shares run on the default login, as now.

### Web

- Workers page: the accounts list and the sign-in dialog on each worker card (the person's own workers only).
- Project form: the **Accounts** part.
- Chat header: when a chat runs on a named account, its label next to the tool ("Claude Code · Work"), so it is easy to see which subscription is used.
- New text in `en.json`, plain and sentence case.

### Tests

- API tests: creating, listing, removing accounts (owner only, `404` for anyone else, admins included); setting a project's account (only one's own `ready` account); `pick_worker` with an account (only its worker, offline, signed out, never falls back); the sign-in messages with a fake worker.
- Worker test: a stand-in `claude` that prints a link, reads a code and writes a credentials file in `CLAUDE_CONFIG_DIR`; the session starts with the variable set.
- Guard test: an agent can't read another account's folder.
- Web tests on the in-memory repositories: the accounts list, the sign-in dialog steps, the project setting.

## Decided by the builder

- Exact names of tables, messages and routes.
- How the sign-in dialog looks, within the UI kit.
- How often account status is checked (a few minutes).
- Whether `codex login --device-auth` needs a flag to skip opening a browser on the worker; test it.
- Whether Gemini accounts by Google sign-in are worth adding later for a browser on the same machine. Not in this version.
