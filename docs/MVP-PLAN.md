# MVP plan: Scraptron for friends

Written 2026-12-01. The goal: friends get their own accounts on one hosted Scraptron, each with a private workspace, their own agents and their own usage (their own machine and their own Claude Code or Codex login). Nobody spends the owner's usage unless the owner shares a worker.

Work goes in the order below. Each phase makes the next one possible: privacy before anyone joins, a working loop before people rely on it, launch pieces last.

Size: **S** about a day, **M** a few days, **L** a week or more.

## Decisions

- **One workspace per account.** Every account is its own workspace: its projects, agents, teams, workers, manager, notes and usage. No company switcher and no `workspace_id` on every table; the existing `owner_id` model carries it.
- **Workspace members.** An owner can add people to their workspace with a role (viewer, editor, manager). That role applies to all the owner's projects, now and later. Members see the owner's agents and teams, and run only on workers the owner shares with them. Each member still has their own account and workspace.
- **Sharing stays as it is.** Inviting someone into one project, putting people in a team, and sharing a worker with limits all keep working.
- **Usage follows the worker.** An agent uses the Claude Code or Codex login of the machine it runs on, whoever owns the agent.
- **An admin manages accounts, not their contents.** Admins create and remove accounts, reset passwords and turn off two-factor. They don't see inside other people's projects, chats, agents or code unless invited, the same rule workers already follow.

## Phase 1: a private workspace for each account

Done on branch `feat/private-workspaces` (2026-12-01), with agent names made unique per person; see HANDOFF.md.

Must be done before the first friend signs in.

### 1. Admins stop seeing everything (M) — done
- **Why:** today `access.rs` gives admins every project, agent, team and chat. Friends' code and chats must stay private.
- **What:** admins keep the People page (accounts, invites, resets, 2FA off), and lose the "see everything" shortcut in `project_role`, `project_roles`, `visible_agents`, `visible_teams`, session listing, the SSE filter, the dashboard and activity. `Actor::owns` no longer means "or admin" for agents, teams and projects.
- **Done when:** an API test shows an admin gets 404 on another person's project, chat, agent and team, and still manages their account.

### 2. A manager for each person (M) — done
- **Why:** there is one manager row (`agents_one_manager`) whose name, model and instructions only admins change.
- **What:** a migration drops the single-manager index and gives every account its own `kind = 'manager'` agent (created with the account, and for existing accounts). `manager_id` looks up the actor's manager everywhere (`manager.rs`, `memory.rs`, `sessions.rs`). Each person edits their own manager's settings. Existing manager chats and notes move to their person's manager.
- **Done when:** two accounts each rename their manager and set a model without seeing the other's; API test plus a web test of the settings dialog.

### 3. Workspace members (M) — done
- **Why:** friends want to bring a helper with one role over everything, without inviting them project by project.
- **What:** a `workspace_members (owner_id, user_id, role)` table; `project_role` and `project_roles` count it for every project the owner has; `visible_agents` / `visible_teams` include the owner's. An invite of kind `workspace` (it creates the account when the email has none, as project invites do). A "People in my workspace" card on the account page.
- **Done when:** an API test shows a member gets their role on an existing and a new project of the owner, can't run on the owner's workers without a share, and loses everything when removed.

### 4. Import agents from your own machine (M) — done
- **Why:** import reads `~/.claude/agents` and `~/.codex/agents` on the server, so it is admin-only and imports the owner's agents.
- **What:** a new worker ⇄ server request (`worker-message` skill) that reads those folders on one of the person's own workers; imported agents belong to that person. The dashboard step and Agents page offer "Import from <worker>".
- **Done when:** a fake-worker API test imports from the person's worker; a person without a worker sees what to do.

### 5. Usage page, demo only (S) — done
- **Why:** to show what a usage page would look like, without real numbers or limits for now.
- **What:** a Usage screen (cost per day, project, agent and worker; "on my workers" and "on shared workers" apart) that runs only in demo mode (`VITE_DATA_MODE=local VITE_DEMO=1`) on made-up data in `local-demo.ts`. No server endpoint, no cost limits, and it is hidden in the real app. Real usage and limits are under Later.
- **Done when:** a web test renders the page on the demo data, and a test shows it is absent outside demo mode.

## Phase 2: the main loop works end to end

### 6. Merge or PR for a chat's branch (M) — done
- **Why:** agents' work stays on `scraptron/<agent>/<n>` in a worktree; nothing brings it home.
- **What:** on a chat, after **Changes**: **Merge into <default branch>** (fast-forward or merge commit, refused with a clear message on conflicts) and **Open PR** (with `gh`, for agents with git access). The worktree is cleaned up after a merge. Project editors only.
- **Done when:** worker tests merge a branch and refuse a conflict; the PR path is tested with the `SCRAPTRON_GH` stand-in.

### 7. Chats linked to tasks, and tasks that wait (M) — done
- **Why:** the manager's plans should run in order ("review after the build").
- **What:** a task shows its chats, and a chat shows its task. `tasks.depends_on` (a list of task ids in the same plan); the scheduler starts a task only when those it depends on are done. `propose_plan` accepts dependencies, and the plan card shows them.
- **Done when:** an API test approves a two-step plan and sees the second start only after the first is done.

### 8. Close idle agent processes (S)
- **Why:** every open chat keeps a Claude or Codex process alive; a shared machine fills up.
- **What:** the worker ends a process idle longer than a setting (default 30 minutes); the next message resumes the same conversation (`--resume`, `thread/resume`).
- **Done when:** a worker test ends an idle stand-in and resumes it on the next message.

## Phase 3: ready to launch

### 9. Finish the new look (S)
- **Why:** the brand theme and orbital office are merged into `main`, but only some screens were looked at in the new theme, and the office has open points ([handoff-theme-office.md](handoff-theme-office.md), HANDOFF "Open").
- **What:** go through every screen in light and dark; settle the office's open points; fix what looks unfinished. Do this before step 11 so the phone pass checks the final look.
- **Done when:** screenshots of every screen in both themes, and no open points left in the handoff.

### 10. First steps for a new account (S)
- **Why:** a new account is an empty screen.
- **What:** a checklist on the dashboard: connect a worker (the installer is already there), install and sign in to Claude Code or Codex (the missing-tool notices exist), create or import agents, create a project, start the first chat. Each step ticks itself.
- **Done when:** a web test walks the checklist on the in-memory repositories.

### 11. Phone layout (M)
- **Why:** friends will check on their agents from their phones.
- **What:** every screen at 375 px: the sidebar as a drawer, chat full width with the composer above the keyboard, tables as lists, dialogs as sheets. The 3D office may stay desktop-only with a clear note.
- **Done when:** headless screenshots of every screen at phone width.

### 12. Email (M)
- **Why:** invites are links copied by hand and "forgot password" waits for an admin.
- **What:** SMTP settings (works with Amazon SES); invites and reset links by email; optional email for a finished task or an agent's question. Without SMTP settings it works as today.
- **Done when:** API tests with a stand-in mail sender; one real email on the throwaway server.

### 13. Error reports and a health page (S)
- **Why:** the owner should learn about a friend's problem before the friend says so.
- **What:** `/api/health` (database, workers online, version) for a monitor; server errors kept in a table and shown to admins with time, route and message (never tokens or bodies).
- **Done when:** API tests for both.

### 14. Deploy (M, needs the owner's go-ahead: it costs money)
- **What:** docs/HOSTING.md on one EC2 instance in the project's Region: domain and HTTPS, the setup code for the first account, daily database backups with one restore tried, the update steps written down.
- **Done when:** the owner signs in on the hosted server, a friend connects their own worker and runs a chat, and a backup was restored once.

## Later

- Real usage: the Usage page on `sessions.cost_usd`, totals per account for admins, and a monthly cost limit on a worker share.
- Approving Codex commands from the UI (approvals are off for now).
- A sandbox for agents on Linux and Windows.
- Open sign-up, plans and billing, only if it grows beyond friends.
- HTTPS for the worker listener, and Windows on ARM builds.
- Companies with several owners (`workspace_id` on every table), only if workspace members aren't enough.
