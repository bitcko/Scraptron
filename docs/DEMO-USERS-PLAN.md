# Demo accounts that delete themselves after 3 days

Status: plan only, 2026-12-06. Nothing is built.

## Goal

On a public Scraptron server (the hosted demo), a visitor clicks **Try it**, gets an account at once, and can use the whole app with real agents for a little while. After **3 days** the account and **everything it made** are gone: projects, tasks, chats, agents, teams, notes, uploads, worktrees on the worker, notifications, sign-ins. Nothing of it stays in the database or on disk, except what the owner chooses to keep for counting (anonymous usage numbers).

## What exists today that this builds on

- **Hosted mode** (`SCRAPTRON_PUBLIC_URL`): Secure cookies, a setup code for the first account, no local worker, git URLs only.
- **Removing an account** (`account::remove_user`): stops its sessions and sign-ins, but **hands its projects, teams, agents and workers to the admin** and sets `user_id` to NULL elsewhere (`ON DELETE SET NULL`). Good for a colleague who leaves; wrong for a demo, which must delete everything.
- **Deleting a project** (`sessions::delete_sessions(Deleted::Project)`): ends its chats and asks the worker to remove their worktrees. The purge reuses it.
- **Worker shares** with limits: tools, permission modes, projects, MCP (`allow_mcp`), and caps on turns or hours per month (`cap_turns`, `cap_hours`, checked by `sessions::within_caps`).
- **The scheduler** runs every minute (`scheduler.rs`); the purge hangs off it like `retro::tick`.

## The design

### 1. A demo account is a kind of account

Migration `00NN_demo_accounts.sql`:

```sql
ALTER TABLE users ADD COLUMN demo_expires_at TIMESTAMPTZ;   -- NULL: a real account
CREATE INDEX users_demo_idx ON users (demo_expires_at) WHERE demo_expires_at IS NOT NULL;
```

Server settings (environment, off unless set):

| Setting | Meaning | Suggested |
| --- | --- | --- |
| `SCRAPTRON_DEMO` | Turns **Try it** on (hosted mode only). | `1` on the demo server |
| `SCRAPTRON_DEMO_DAYS` | Life of an account. | `3` |
| `SCRAPTRON_DEMO_MAX` | Demo accounts alive at once; past it, "Come back later". | `50` |
| `SCRAPTRON_DEMO_WORKER` | The worker demo accounts run on (a share is made for each). | the demo machine's id |
| `SCRAPTRON_DEMO_PER_IP` | New demo accounts per address per day. | `3` |

### 2. Getting one

- `POST /api/demo` (no sign-in; only when `SCRAPTRON_DEMO` is set and the server is hosted):
  - checks the per-address limit (the address from `auth::forwarded_ip`, behind Caddy) and the total limit;
  - optional: a CAPTCHA token (Cloudflare Turnstile) when abuse shows up; not in the first version;
  - makes a user with a made-up name ("Visitor 4821"), **no email and no password** (a random, never-shown Argon2 hash), role `member`, `demo_expires_at = now() + 3 days`;
  - makes a `run` share of the demo worker for it: Claude Code only, permission modes "Ask" and "Accept edits", no MCP, `cap_turns` (e.g. 40) and `cap_hours` (e.g. 2);
  - copies a **starter project**: a small public git repository (e.g. a to-do web app), a team with three agents (frontend, backend, designer), a Product Owner and Scrum Master, so the visitor sees a full company at once;
  - signs the visitor in (the normal session cookie) and answers with the account.
- The landing page and the sign-in page get **Try it for 3 days** (`/demo`), with what happens to the data said plainly before the click.

### 3. What a demo account may not do

Checked on the server (`auth::Actor` gets `demo: bool`; a helper `actor.require_real()` answers 403 with a plain message):

- invite people, change roles, share or add workers, change the network;
- make access tokens, connect apps (`scraptron connect`), add MCP servers or skills with secrets;
- change email or password, or set up 2FA (there is nothing to protect);
- create projects from local folders (already refused in hosted mode) or use a worker other than the demo one;
- see other demo accounts (they are separate people, as today: no shared workspace).

The web app hides these controls for a demo account and shows a strip at the top: **"Demo account: everything here is deleted on 9 December at 14:00. Install Scraptron to keep your work."** with a link to the install page.

### 4. The purge

`demo::purge(s)`, called from the scheduler every minute (cheap: one indexed query when nothing has expired). For each `users` row with `demo_expires_at < now()`, in this order:

1. **Stop and sign out:** delete `auth_sessions`, `sessions::stop_user_sessions`, so nothing runs while data is removed.
2. **Chats and worktrees:** for each project it owns, `sessions::delete_sessions(Deleted::Project(id))` (the worker removes the worktrees and the clone). Then its other chats (manager, Product Owner, Scrum Master, chats without a project) through `end_sessions` / `delete_sessions`.
3. **Uploads:** the files of its chats' uploads (`.scraptron/uploads/…` in the worktrees go with step 2; anything kept on the server is deleted by id).
4. **Rows, in one transaction:** projects it owns (tasks, plans, sprints, retrospectives, schedules, project notes and members go with them by `ON DELETE CASCADE`; check each table's foreign key, see below), teams, agents (including its manager, Product Owner and Scrum Master), memory notes, notifications, `session_queue`, `agent_inbox` rows of its sessions, `worker_shares` to it, `workspace_members` rows, invites it made, access tokens, MCP servers and skills, activity rows with its `user_id`.
5. **Usage numbers:** `turns` rows keep their counts but lose the person (`user_id`, `session_id`, `project_id`, `agent_id` set to NULL), so the owner still sees how much the demo cost. Or delete them; a setting decides.
6. **The account:** `DELETE FROM users WHERE id = $1 AND demo_expires_at IS NOT NULL` (the second condition makes deleting a real account through this path impossible).
7. **Log** one line: "demo account removed" with counts, no names.

If a worker is away, step 2 can't remove the worktrees: the account is deleted anyway, and the worktrees are removed when the worker comes back (the same mechanism project deletion uses, `stop_sessions` keeps the wish). A nightly sweep on the demo machine removes workspaces whose project no longer exists.

**Foreign keys to check first.** Several tables point at `users`, `projects`, `agents` or `sessions` with `ON DELETE SET NULL` (`projects.owner_id`, `sessions.user_id`, `plans.user_id`, `activity.user_id`, `turns.*`). The purge deletes those rows explicitly instead of relying on the cascade. A test lists every table with a column that references `users` (from `information_schema`) and fails when a new one appears without a line in the purge, so a future migration can't leave demo data behind.

### 5. Cost and abuse limits

Real agents cost real money, so the demo needs hard limits besides the per-account caps:

- **Its own machine:** the demo worker runs on a separate small Linux VM or container, not the owner's Mac: no personal files, no personal git credentials, no other projects. Agents there work only on the starter repositories (public, read-only clone; nothing is pushed).
- **Its own model account:** Claude Code on the demo machine signs in with an **Anthropic API key with a monthly spend limit** set in the Anthropic Console, not a personal subscription (a subscription is for one person's own use).
- **A daily budget:** a setting `SCRAPTRON_DEMO_BUDGET_USD`; when the day's `turns.cost_usd` for demo accounts passes it, new turns for demo accounts are refused with "The demo is resting until tomorrow".
- **No network surprises:** the demo machine's firewall allows only the server, GitHub (read) and the model API.
- **A kill switch:** unsetting `SCRAPTRON_DEMO` stops new demo accounts; a button for the admin purges all demo accounts now.

### 6. Privacy

- No email, so no personal data is collected by default. The cookie is the only key; losing it ends the visit (that is fine for a 3-day demo).
- What visitors type is deleted with the account, and the landing page says so. The privacy note on the site names the 3 days and the API provider the agents use.

## Tests

- **API tests (`tests/api.rs`):**
  - `POST /api/demo` makes an account with a share, a starter project and a cookie; refused without `SCRAPTRON_DEMO`, outside hosted mode, past the per-address and total limits.
  - A demo account gets 403 on each forbidden route (invites, tokens, workers, network, MCP secrets, password).
  - The purge: build a demo account with a project, tasks, a plan, a sprint, chats, notes, uploads, notifications, an MCP server; expire it; run `demo::purge`; assert every table has no row of it, the worker got the delete messages, and a real account with the same data is untouched.
  - The foreign-key guard test described above.
  - The daily budget refuses a turn once it is spent.
- **Worker test (`tests/worker.rs`):** the worktrees of a purged demo project are removed, also when the worker was away during the purge.
- **Web test:** the demo strip shows the end time, and the forbidden controls are hidden.

## Steps

1. Migration, settings, `Actor.demo`, `require_real` on the forbidden routes (with tests).
2. `demo::purge` and the scheduler hook, with the purge and foreign-key tests.
3. `POST /api/demo`, the starter project, the share with caps, the per-address and total limits.
4. Web: **Try it**, the demo strip, hidden controls.
5. The demo machine (worker with an API key and spend limit, firewall), the daily budget and the kill switch.
6. A live check on a throwaway hosted server with `SCRAPTRON_DEMO_DAYS` set to minutes, then on the demo server.

## Open questions for the owner

- Should a visitor be able to **keep** their work (sign up with an email before the 3 days end, turning the demo account into a real one)? Simple to add later: clear `demo_expires_at`, ask for email and password.
- Keep anonymous usage numbers (`turns`) after the purge, or delete them too?
- Which starter project: a to-do app, the tip calculator from the sprint test, or a choice of two?
