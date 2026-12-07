# Plan: local-first Scraptron for any kind of project

Written 2026-12-02. It replaces the order in [MVP-PLAN.md](MVP-PLAN.md) from step 8 on (steps 1–7 are done; step 7 is on branch `feat/task-order`). Background: [research/scraptron-vs-paperclip.md](research/scraptron-vs-paperclip.md).

Sizes: **S** about a day, **M** a few days, **L** a week or more. Steps are in the order to build them. Each step lists what it needs first.

## Goal and rules

- **Everything stays on your own devices.** The server, database, files, chats and notes run on your machines and workers. No cloud services are needed: no hosted server, no Amazon SES, no telemetry. Other machines connect over your network or a VPN such as Tailscale (the worker and app listeners already exist).
- **Agents use the logins of the machine they run on** (Claude Code, Codex). A local model is an option (step 14) for work that must not leave the network at all.
- **Any kind of project, not only code.** Design, writing, research, marketing and so on. **Git is an option**, not a requirement: a project without git still works in a local folder you pick on your machine (or a new one).
- **When a project is linked to git**, its issues can come into the board through an import wizard, where a **Product Owner** agent turns them into user stories and subtasks for you to approve.
- **The board is a real Kanban board:** drag and drop, ordering, swimlanes, filters and limits.
- **Nothing ships without you.** Plans, imported stories and finished work all wait for a person.

## How things stand

- A project has `repo_url` and `default_branch`. The worker always clones it and gives every chat its own git worktree (`src/worker/git.rs` `create_worktree`). A project without a repository can't run a chat.
- Tasks have a status (`proposed` … `review`, `done`), a priority, an assignee and `depends_on`. They have no type, no parent, no order within a column and no acceptance criteria.
- The board (`web/src/features/tasks/components/task-board.tsx`) shows one column per status; a card moves only through a select on the card. No drag and drop, no ordering, no filters.
- Agents have `kind = 'agent' | 'manager'`. The manager plans with `propose_plan`.
- The GitHub CLI (`gh`) is already used on workers for pull requests.

---

## Priority 0: the foundation (start here)

### 1. Close idle agent processes (S) — done
- **Why:** each open chat keeps a Claude or Codex process alive on your machine; a few chats fill a laptop's memory.
- **What:** the worker ends a process idle longer than a setting (default 30 minutes, per worker). The next message resumes the same conversation (`--resume`, `thread/resume`). The chat shows "asleep" instead of "idle".
- **Needs:** nothing.
- **Done when:** a worker test ends an idle stand-in and resumes it on the next message.

### 2. Projects without git (L) — done
- **Why:** a design, writing or research project has no repository. Today it can't run at all.
- **What:**
  - A project gets a **workspace kind**: `git` (today's behaviour), `folder` (a local folder you pick on a worker, used without git) or `scratch` (a new empty folder that Scraptron makes on the worker). Migration: `projects.workspace_kind`, `projects.folder` (a worker path), and `projects.worker_id` for `folder` and `scratch` (a plain folder lives on one machine).
  - **Pick a local folder without git:** the new-project form asks "Use git?". With **No**, you still choose where the work lives: **Choose a folder** opens the existing folder browser on one of your workers (any folder you may browse there: a design folder, a docs folder, a Dropbox or iCloud folder), or **Make a new folder** (scratch). Agents work right in that folder, so you see their files in Finder or Explorer as they appear.
  - A folder that happens to be a git repository can still be used **without git**: Scraptron then neither clones it nor makes branches, and says so on the form. **Use git** stays one click away (today's flow: worktree per chat, merge, PR).
  - Changing a project's folder later is allowed while no chat is running; its old snapshots stay with the old folder.
  - Without git there are no worktrees, so chats share the folder. **One writer at a time:** a second chat that can edit waits in the queue or runs read-only (Ask / Plan modes). Agents get a short note in their instructions: "No git here; your changes are saved in place."
  - **Snapshots instead of branches:** before each turn the worker copies the files the agent may touch into `<root>/<project>/snapshots/<session>/<turn>` (only files below a size limit; large binaries are listed, not copied). **Changes** shows added, changed and removed files since the turn began; **Undo this turn** restores the snapshot. Old snapshots are pruned (keep the last N per chat, setting).
  - Merge and Open PR are hidden for these projects.
  - **Link git later:** a folder project can be turned into a git project (`git init`, or point it at a repository) without losing its chats.
  - Every path goes through `validate.rs`; a folder must be inside the worker's allowed folders, as folder browsing already requires.
- **Needs:** nothing (step 1 helps, since shared folders make queues longer).
- **Done when:** API tests make all three kinds and refuse a folder outside what the person may browse on that worker; worker tests run a chat in a picked folder and in a scratch folder, show its changes, undo a turn, and queue a second writer; web tests create a project without git by picking a folder in the folder browser, and by making a new one.

### 3. Review step for finished work (S–M) — done
- **Why:** the manager's tasks end in *review* and stop there. Every project type needs "accept or send back".
- **What:** a task in *review* shows **Accept** (→ done; on a git project, optionally merge the chat's branch) and **Request changes** (a comment goes back into the same chat as the next message, and the task returns to *running*). A project setting lets a reviewer agent do the first review; after 3 rounds between agents it goes to a person.
- **Needs:** nothing; uses the merge from MVP step 6.
- **Done when:** an API test accepts one task and sends another back; a web test on the task card.

---

## Priority 1: backlog, Kanban board, issue import and the Product Owner

### 4. Backlog: epics, stories and subtasks (M) — done
- **Why:** the board holds flat tasks. Imported issues and planned features need "story → subtasks" with acceptance criteria.
- **What:**
  - Migration: `tasks.kind` (`task`, `epic`, `story`, `subtask`; default `task`), `tasks.parent_id` (same project), `tasks.acceptance` (a list of criteria), `tasks.points` (optional estimate), `tasks.source` and `tasks.source_ref` (for imports, e.g. `github` and `owner/repo#42`).
  - A new **Backlog** status before `approved`: stories wait there until someone schedules them.
  - A story is done when all its subtasks are done; subtasks keep `depends_on`.
  - Agents see the story and its acceptance criteria in their task brief (`task_brief` in `sessions.rs`).
  - Manual use works without any agent: **New story**, add subtasks by hand.
- **Needs:** nothing; step 3 decides when a subtask counts as done.
- **Done when:** API tests for parent rules (same project, no cycles, a subtask can't have children) and the story rollup.

### 5. Kanban board (M–L) — done
- **Why:** the board is where people spend their day. Moving a card through a select is slow, and a busy project needs order, focus and limits.
- **What:**
  - **Drag and drop:** move cards between columns and reorder them within a column, with the mouse and on touch screens. **Keyboard too:** pick up a card with Space, move it with the arrow keys, drop with Space, cancel with Escape; screen readers hear where it is. The select on the card stays as a fallback.
  - **Order:** migration `tasks.position` (a sortable rank per column, so moving one card never rewrites the others). Within a column, the top card is the next to start; the scheduler uses this order for queued tasks.
  - **Moves mean actions,** checked by the server, not just a column change:
    - Backlog → Approved needs the manager role (like approving a plan).
    - Onto **Running** starts the task (needs an agent and a worker with room; otherwise it goes to Queued, and the card says why).
    - Review → Done is **Accept**; Review → Running is **Request changes** and asks for a comment (step 3).
    - Off **Running** asks to stop the chat first.
    - A move that isn't allowed snaps back with a message saying why.
  - **WIP limits:** a limit per column per project (e.g. Running ≤ 3). A full column shows its count in red and refuses drops; the scheduler respects it.
  - **Swimlanes:** group rows by story or epic, agent, priority, or none.
  - **Filters and search:** by agent, kind, label, priority, sprint, "blocked" and "mine"; search by title. Saved in the URL so a filtered board can be bookmarked.
  - **Cards show more:** the agent's avatar, labels, due date, subtask progress (3/5), a **blocked** badge when it waits on `depends_on`, the live chat state (working, asking a question, asleep), and a link to the GitHub issue when it came from one. A card in a design project can show a small preview of its latest image (after a click, like other images).
  - **Labels and due dates:** migrations `tasks.labels` (text list, per project colours) and `tasks.due_at`; overdue cards are marked.
  - **Quick actions:** **+ Add** at the top of a column (title only, Enter to add another); select several cards and move, assign, label or delete them together; **Collapse** a column (Done and Rejected collapsed by default, with counts).
  - **Live:** when an agent or another person moves a card, it moves on everyone's board (the existing live events), without jumping the card someone is dragging.
  - **Board or list:** a toggle between the board and a sortable list of the same tasks.
  - **Library:** drag and drop needs either a small library (`@dnd-kit/core` and `@dnd-kit/sortable`: touch, keyboard and screen readers built in) or the browser's own drag and drop (no new dependency, but weak on touch and keyboard, which would be built by hand). AGENTS.md asks for the owner's yes before a new dependency: see the open questions.
- **Needs:** step 4 (the Backlog column, kinds, story swimlanes); step 3 for the Review moves.
- **Done when:** API tests for every move rule (allowed, refused, WIP limit, position order kept after moves); web tests move cards with the keyboard and check the order, the snap-back message, filters and swimlanes on the in-memory repositories; headless screenshots of the board at desktop and phone widths.

### 6. Product Owner agent (M) — done
- **Why:** turning a feature idea or an issue into a good story with acceptance criteria and subtasks is work an agent can draft and a person can approve.
- **What:**
  - A new agent kind `product_owner`: one per person, made like the manager (`manager::manager_for` as the model), running on Claude Code with Scraptron's tools only (no files, no shell), its own built-in instructions reset at each start, and the person's extra instructions in `custom_instructions`.
  - New tools in `src/mcp.rs` (Product Owner list): `get_backlog`, `get_project_context` (description, notes, recent tasks), `propose_stories` (stories with description, acceptance criteria, estimate and subtasks, each subtask with a suggested agent and dependencies). Proposals wait for approval like a plan.
  - **Add a feature:** a "Describe a feature" box on the project's backlog; the Product Owner asks questions if it needs to, then proposes stories. You edit, untick or approve them; they land in **Backlog** on the board.
  - Works for any project type: for a design project the "subtasks" are design steps, not code.
- **Needs:** step 4 (step 5 to see the result on the board).
- **Done when:** an API test approves a proposal and finds the stories and subtasks in the backlog; a PM-token test shows the tools refuse other projects; a web test of the proposal card.

### 7. Git issue import wizard (M–L) — done
- **Why:** a project linked to GitHub already has its work in issues; it should come onto the board without copying by hand.
- **What:**
  - Only for `git` projects whose repository is on GitHub. The worker reads issues with `gh issue list` / `gh issue view` (its own sign-in; nothing goes through a cloud service of ours). A new worker ⇄ server request (`worker-message` skill).
  - **Wizard, step by step:**
    1. **Pick issues:** filter by label, milestone, assignee or state; tick the ones to bring in. Issues already imported are marked.
    2. **Choose how:** "As they are" (one task per issue) or "Let the Product Owner refine them".
    3. **Refine:** the Product Owner turns each issue (or a group of related issues) into a user story ("As a … I want … so that …"), acceptance criteria and subtasks, and suggests agents. You see the issue and its draft side by side.
    4. **Review and approve:** edit, merge or drop drafts; approve. Stories land in **Backlog** with `source_ref` linking back to the issue, and the issue's labels become card labels.
  - Re-running the wizard never duplicates an issue (`source_ref` is unique per project).
  - GitLab and plain-git projects come later, if asked for.
- **Needs:** steps 4 and 6 (the "as they are" path needs only step 4).
- **Done when:** a fake-worker API test imports two issues as they are and one through a refined proposal, then re-imports without duplicates; a worker test with a `SCRAPTRON_GH` stand-in; web tests walk the wizard on the in-memory repositories.

### 8. Write back to the issue (S) — done
- **Why:** the issue should show that work happened.
- **What:** optional per project: when a story's chat opens a pull request, the PR mentions `Closes #42`; when the story is accepted, a comment goes on the issue. Off by default; always through `gh` on the worker.
- **Needs:** step 7.
- **Done when:** a worker test with the `gh` stand-in checks the comment and the PR body.

### 9. Usage caps per worker share (M) — done
- **Why:** sharing a machine with a friend means sharing your Claude or Codex subscription. Without a cap, one friend can use it all.
- **What:** on a share, a monthly cap in **turns** or **hours of agent time** (works for Codex and subscriptions; dollars are shown only as information from Claude Code's figure). When reached, new turns are refused with a clear message; the owner sees use per share. The Usage page moves from demo data to real data.
- **Needs:** nothing.
- **Done when:** an API test reaches a cap and is refused; a web test of the Usage page on real numbers.

### 10. Project types and templates (M) — done
- **Why:** a design or writing project should start with the right agents and instructions, and its results should be easy to look at.
- **What:**
  - Templates when creating a project: **Software** (git), **Design**, **Writing / docs**, **Research**, **Marketing**, **Blank**. A template sets the workspace kind, suggests agents (with instructions) and a team, board columns' WIP limits, starter labels, and the Product Owner's style ("design step" instead of "code change").
  - A **Files** tab on the project: browse the workspace on its worker and preview images, PDFs, Markdown and text (through the worker, the same way folder browsing works). Agent output stays untrusted: previews are rendered safely, never as HTML.
- **Needs:** step 2.
- **Done when:** web tests create each template; an API test for the file preview access rules (project role, worker access).

---

## Priority 2: keeps working on its own, and safe to keep

### 11. Scrum Master agent and sprints (M) — done
- **Why:** with a backlog, someone should keep it moving: plan the next batch, notice what is stuck, and say what happened.
- **What:** an agent kind `scrum_master` (one per person, Scraptron tools only), with tools to read the board, propose a **sprint** (a set of backlog stories for the next days, given workers' room and WIP limits), flag blocked or failed tasks, and write a daily **summary** to you (notification). It proposes; you approve. Migration: `sprints (project_id, name, starts, ends)` and `tasks.sprint_id`. The board can filter by sprint, and a small burndown shows on the sprint.
- **Needs:** steps 4, 5 and 12 (for the daily run).
- **Done when:** an API test approves a proposed sprint; the summary appears as a notification in a test.

### 12. Scheduled tasks (M) — done (with step 11)
- **Why:** "every night run the tests and fix what fails", "every Monday write the status report".
- **What:** a task can repeat on a schedule (daily, weekly, cron-like). The scheduler adds a copy to the queue at that time; it runs on your workers when there is room. No webhooks (they need a public address); a schedule can instead check something on a worker (e.g. new issues with a label, through `gh`).
- **Needs:** nothing; step 11 uses it.
- **Done when:** an API test with a fake clock queues a repeating task once per period.

### 13. Backup and restore (S–M) — done
- **Why:** nothing lives in a cloud, so you keep the only copy.
- **What:** `scraptron backup` and `scraptron restore`: the database (`pg_dump`), notes, settings and the worker's snapshots index, into one file. A daily backup setting, kept N days, to a folder you choose (another disk, or another of your workers).
- **Needs:** nothing.
- **Done when:** a test backs up, wipes a throwaway database, restores, and finds projects, chats and notes.

### 14. Local model option (M) — done
- **Why:** for work that must not leave your network at all, and with no API bill.
- **What:** an agent can run on a local model on its worker (Ollama or LM Studio): Codex with a local provider, and Claude Code pointed at a local endpoint. The worker reports which local models it has. The agent card shows a "local model" badge. Check first which runtimes behave well with tools; offer only what works.
- **Needs:** nothing. **Move it to the top** if fully offline work matters more than sharing.
- **Done when:** a worker test with a stand-in local endpoint; one real chat on a local model in a live check.

### 15. Notifications on your own devices (S–M) — done
- **Why:** replaces MVP step 12 (email through Amazon SES, a cloud service).
- **What:** the worker shows an operating-system notification on its machine (macOS, Linux, Windows) for an agent's question, a finished task, a plan waiting, a card past its due date or a cap reached; a setting per person and per machine. The web app's notifications stay as they are. Invites and password resets keep using copied links.
- **Needs:** nothing.
- **Done when:** a worker test with a stand-in notifier.

---

## Priority 3: polish and easy setup

### 16. One-step install (M–L) — done
- **Why:** local-first means each person runs their own copy; Docker, Rust and Node are too much to ask.
- **What:** release builds of `scraptron` with the web app inside, and a built-in Postgres (or a managed one started by `scraptron serve`), so `scraptron serve` is all it takes. Installers for macOS, Linux and Windows, like the worker's.
- **Needs:** nothing; best after the features settle.
- **Done when:** a clean machine (container) goes from download to sign-in with one command.

### 17. Finish the new look (S), first steps (S), phone layout (M), health page (S) — done
- MVP steps 9, 10, 11 and 13, unchanged except: the first-steps checklist offers "a project without git" as well; the phone layout covers the Kanban board (one column at a time, swipe between columns, long-press to drag); it is for use over your own network or Tailscale; the health page is local only.

### Changed or dropped from the MVP plan
- **Email through Amazon SES (step 12):** replaced by step 15.
- **Deploy (step 14):** optional, not part of this plan. Hosted mode stays in the code.
- **Not planned:** org charts, agents hiring agents, marketplaces, business connectors (Slack, Notion, Google), webhooks that need a public address.

---

## Order at a glance

| # | Step | Size | Needs |
| --- | --- | --- | --- |
| 1 | Close idle agent processes | S | — |
| 2 | Projects without git: pick a local folder or make one, snapshots | L | — |
| 3 | Review step (accept / request changes) | S–M | — |
| 4 | Backlog: epics, stories, subtasks | M | — |
| 5 | Kanban board: drag and drop, order, WIP limits, swimlanes, filters | M–L | 4 (3 for review moves) |
| 6 | Product Owner agent | M | 4 |
| 7 | Git issue import wizard | M–L | 4, 6 |
| 8 | Write back to the issue | S | 7 |
| 9 | Usage caps per worker share | M | — |
| 10 | Project types and templates, Files tab | M | 2 |
| 11 | Scrum Master agent and sprints | M | 4, 5, 12 |
| 12 | Scheduled tasks | M | — |
| 13 | Backup and restore | S–M | — |
| 14 | Local model option | M | — |
| 15 | Notifications on your own devices | S–M | — |
| 16 | One-step install | M–L | — |
| 17 | New look, first steps, phone, health page | S–M each | — |

Steps with no dependency between them (for example 1, 2, 3 and 9) can be built in parallel by different agents, each in its own worktree.

## Open questions for the owner

1. **Drag-and-drop library:** add `@dnd-kit/core` and `@dnd-kit/sortable` (touch, keyboard and screen readers built in), or use the browser's own drag and drop with no new dependency? (Suggested: dnd-kit.)
2. **Snapshots for folder projects:** what size limit per file, and how many turns to keep? (Suggested: 20 MB per file, the last 20 turns per chat.)
3. **Product Owner and Scrum Master:** one each per person (like the manager), or per project? (Suggested: per person, like the manager.)
4. **Issue sources beyond GitHub:** is GitLab or a local issue file needed soon? (Suggested: GitHub only for now.)
5. **Local models:** is fully offline work a must-have now (then step 14 moves to Priority 0), or later?
