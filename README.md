# Scraptron

**Website: [scraptron.com](https://scraptron.com)** · [Docs](https://scraptron.com/docs) · [Install](https://scraptron.com/install) · [How it works](https://scraptron.com/how-it-works) · [Self-hosted](https://scraptron.com/self-hosted)

Scraptron is open-source, self-hosted software for running AI coding agents (Claude Code, Codex, Gemini CLI, Antigravity CLI and local models) on your own machines, with a CEO Manager that plans the work, a Kanban board and a 3D office.

You are the CEO: you create projects, group agents into teams, give them tasks, chat with any of them, watch them work in a 3D office, and let an AI project manager plan the work for you to approve. The agents are real Claude Code, Codex, Gemini CLI or Antigravity CLI sessions, each in its own git worktree (or, in a project without git, in its folder).

![A new chat in Scraptron, with your chats in the sidebar](landing/public/docs/shots/chat-home.webp)

**Help on (almost) every page:** the ? beside each page's title shows what the page is for when you point at it, and opens a short quick guide (the steps for that page and a link to its docs) when you press it.

Everything runs on your machines. A hosted server is supported too: one server, with workers on any machine connecting over `wss://` ([docs/HOSTING.md](docs/HOSTING.md)).

**Contents:** [Run it](#run-it) · [Updating from an older install](#updating-from-an-older-install) · [CEO Manager](#ceo-manager) · [Codex agents](#codex-agents) · [More machines](#more-machines-workers) · [People and sharing](#people-and-sharing) · [Hosting](#hosting-it-one-server-workers-anywhere) · [Account security](#account-security) · [Repositories](#repositories-git-and-github) · [Memory](#memory-what-agents-keep-between-chats) · [Chat](#chat-with-agents) · [Search and status](#finding-things-long-lists-and-who-is-working) · [Office](#the-office-and-chat) · [Tests](#tests) · [Security](#security) · [Configuration](#configuration) · [Known limits](#known-limits)

## Status

| Step | What | State |
| --- | --- | --- |
| 1 | Projects, teams, agents, tasks, overview, import from `~/.claude/agents` | **done** |
| 2 | Local worker + direct chat with agents (Claude Code sessions in git worktrees) | **done** |
| 3 | 3D office view (rooms = teams, desks = agents, click a robot to chat) | **done** (built with step 2) |
| 4 | CEO Manager: plans tasks, you approve, it runs and reports | **done** |
| 5 | Codex agents (`codex app-server`) | **done** |
| 6 | Many workers (more machines, joined with a token) | **done** |
| 7 | Users and sharing: project members with roles, workers shared with permissions | **done** |
| 8 | Hosted server (e.g. one Lightsail instance) with workers connecting over `wss://` | **done** |

How it works now is in [docs/CODEMAP.md](docs/CODEMAP.md), what was built and checked in [HANDOFF.md](HANDOFF.md), and the original design in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install (one step)

On macOS or Linux:

```bash
curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh
```

On Windows (PowerShell):

```powershell
irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex
```

Then open <http://localhost:4780> and create your account.
- **What it does:** downloads one `scraptron` file (server, web app and this machine's worker) to `~/.scraptron/bin`, installs Postgres with Homebrew, apt, dnf, apk, pacman or winget when the machine has none, and starts `scraptron serve`.
- **Its own database:** with no `DATABASE_URL`, `scraptron serve` makes a Postgres database of its own in `~/.scraptron/postgres` (on `127.0.0.1` only, with a password only you can read, agents kept away from it) and starts and stops it with the server. Set `DATABASE_URL` to use another one.
- **Options:** set them just before `sh` (`… | SCRAPTRON_NO_START=1 sh`; in PowerShell, `$env:SCRAPTRON_NO_START='1'` first): `SCRAPTRON_NO_START=1` installs only; `SCRAPTRON_VERSION=v1.2.3` picks a release; `SCRAPTRON_DOWNLOAD` points at another place for the files (the release links work once a release is published on GitHub).
- **Making the files:** `make release` builds one file with the web app inside; for a release, build it on each platform, name the files as the installers expect (`scraptron-Darwin-arm64`, `scraptron-Darwin-x86_64`, `scraptron-Linux-x86_64`, `scraptron-Linux-aarch64`, `scraptron-Windows-x86_64.exe`) and attach them with `scripts/install.sh` and `scripts/install.ps1` to a GitHub release (`gh release create v1.2.3 <files>`). Nothing builds them on GitHub: the repository has no workflows. `make one-step-test` checks the whole install in a clean container.

## Run it from the source

Needs Docker, Rust (stable) and Node 22, and for the agents Claude Code and/or Codex and git, installed and signed in.

```bash
cp .env.example .env     # the first time
(cd web && npm ci)       # the first time
make dev
```

Then open <http://localhost:5173>. This starts Postgres in Docker (`127.0.0.1:5445`), the API on `127.0.0.1:4780` and the Vite dev server on `:5173`.

To run it as a single process with the built UI on <http://localhost:4780>:

```bash
make serve
```

The first time, the app asks you to create the owner account. Then the **First steps** under the new chat box walk you through the rest ([first steps](#the-office-and-chat)).

## Updating from an older install

Scraptron was called Scrapyard, and Agent HQ before that; its command was `hq`. What you have keeps working where it is:
- `HQ_*` settings are read under their new names (`HQ_PORT` as `SCRAPTRON_PORT`).
- An existing `~/.hq` is used in place. Don't move it: chats know their worktrees by that path. Where this page says `~/.scraptron`, yours is `~/.hq`.
- An existing database keeps its name and user; they are in your `.env`.
- Workers from before the rename can still connect and update themselves, and scripts can still send `X-HQ-Token`.

To update:
1. Let running agents finish, stop the server, and back up the database. Migrations run at the next start and can't be undone:
   ```bash
   docker compose exec -T db pg_dump -U hq agent_hq > ~/scraptron-backup.sql
   ```
   (`-U scraptron scraptron` on an install made after the rename.)
2. `git pull`, then `make db`. The container may be made again under its new name, on the same data.
3. Build and start it as above. Everyone signs in once more.

What changed for people on the way: those you share a worker with have no git there until you turn it on, a second admin needs a share to run agents on your machine, and the local token no longer manages accounts, sharing, machines or the network.

## CEO Manager

**What it runs on:** Claude Code, Codex or Gemini CLI, whichever you pick in its settings (by default the first of these its machine has). The agents it directs can run on any of the four tools.

**Its chats:** **CEO Manager** in the sidebar opens the chat with something waiting for you, or the latest. A plan or a company change shows in the chat where it was asked and folds once decided. **Plans**, at the top, lists all that waits from every chat, and the past ones a page at a time.

![The CEO Manager's plan waiting for approval inside its chat](landing/public/docs/shots/manager-plan.webp)

**Settings** (at the top of its chats): its name, the **Worker** and **Tool** it runs on, its **Model**, and your own instructions, added to its built-in ones in every new chat.
- **Worker:** *Automatic* (the default) is this Mac, or on a hosted server the least busy of your own workers. Or pick one of your own machines: new manager chats start there when it is online and has the tool, and otherwise where Automatic would start them. Someone else's or a shared machine can't be picked, since the manager acts as you.
- **Tool:** *Automatic* (the default) uses Claude Code when the machine has it, then Codex, then Gemini CLI. Or pick one; the dialog says which tool new chats start on, or that the chosen one isn't installed. On every tool the manager has Scraptron's tools only (its commands go through them too): not the tool's own files or shell, none of your own MCP servers or the tool's own extras. Antigravity CLI can't be held to that, so it never runs the manager, the Product Owner or the Scrum Master. A chat keeps the tool it started on.
- **Model:** a list of the models the tool offers on your machines (Codex and Gemini CLI are asked; Claude Code's are `fable`, `opus`, `sonnet`, `haiku`), **Other model…** to type one, or empty for the tool's default. On Claude Code or Codex, **Model runs on** can be Ollama or LM Studio on the worker, with the local models it has.
- The Product Owner and Scrum Master have the same settings of their own (no worker): **Settings** on their cards on a project's page. On each project they start on the project's **preferred worker** when it is yours, online and has the tool, and otherwise where they did before.

**Which model an agent works on** shows on its card (**Settings → Agents**) and on its page, beside its tool. An agent without a model of its own shows its tool's default by its real name, like `claude-opus-5-5 (default)`, once a chat ran on it (Antigravity CLI doesn't say which one it is). Its owner picks another model right there; open chats change from their next message.

The model fields of agents work the same way: a list for the agent's tool (or its local model server), plus **Other model…**. Everyone has their own manager: its settings, chats and notes are yours alone, and nobody else (admins included) sees or changes them. The same dialog shows what the manager remembers about you.

Open **CEO Manager** and tell the AI project manager what you want, e.g. "Start working on the authentication system for MyApp".

**Plans** (at the top of its chats) opens a panel beside the chat, over it on a phone, that scrolls by itself. **Search plans** finds a plan by its summary, request, project, who asked, or any task's title, brief or agent. **Waiting for you**, **Earlier plans** and **Earlier changes** each fold away; the first waiting plan is open and the others show how many tasks are picked; an earlier plan shows how many of its tasks are done, and opens on a click. Earlier ones load a page at a time (**Show more**).

**Plain words:** the CEO Manager, the Product Owner and the Scrum Master are told that many people are new to software: they write short, everyday sentences, explain a technical word the first time, and end with the one thing to do next. The task briefs and stories they write for agents stay exact.

- **The manager:** a session on this Mac, or on another of your own workers, that can use only these Scraptron tools, served by `scraptron mcp`:
  - `get_company`: projects, teams and agents;
  - `propose_plan`;
  - `get_plan`;
  - `get_session`;
  - `get_tasks`: every task of a project (or all), with its status and agent;
  - `ask_agent`: message an agent (on any tool) to follow up, unblock or check status. Name a project, or leave it out for a general question ("are you set up for Flutter?"): it goes to the agent's latest chat. The reply comes back to the manager's chat;
  - `create_project`: a project for a folder on your worker (e.g. "make a project for ~/Documents/projects/shop with Sara on it") or a git URL. The repository is checked first; nothing is created if it isn't there. A missing `main` uses the repository's own branch. You get a notification with a link.

  - `create_team`, `update_team`: make a team (with agents on it right away) or rename one;
  - `assign_agents`, `unassign_agents`: put agents on a team, a project, or both, or take them off (refused while the agent runs a task on that project);
  - `update_agent`: change an agent's role, when to use it, person name, tool or model (a new model counts from an open chat's next message, a new tool for new chats). New instructions **wait for you**, shown beside the old ones;
  - `create_agent`, `delete_agent`, `delete_team` (and `create_mcp_server`, below): hire an agent, remove one, delete a team. **These wait for you** in the chat and under **Plans**, like a plan: **Approve** applies it (after checking again), **Reject** changes nothing, and the manager hears which;
  - `list_workers`: the machines agents run on, online or not;
  - `list_skills`, `create_skill`, `update_skill`, `link_skill`, `unlink_skill`: write skills and give them to agents, teams or projects (or take them back);
  - `list_mcp_servers`, `link_mcp_server`, `unlink_mcp_server`: your MCP servers (their keys by name only) and who gets them. `create_mcp_server` adds one **after you approve it**, since it runs a program on your machines; it never takes keys: add those in **Settings → Tools**.

  - `update_project`: change a project's name, description, branch or status (active, paused, done) at once. A new repository (or one for a project that has none) is checked first, then **waits for you**;
  - `archive_project`: **waits for you**, and is refused while tasks run there. An archived project keeps its history, leaves the manager's list (`get_company` with `include_archived` shows it) and takes no new plans until you set it active again;
  - `add_to_project`, `remove_from_project`: put agents and whole teams on a project, or take them off;
  - `list_plans`: find plans again by project and state (proposed, approved, running, done, failed, rejected), with task counts, so a plan from an earlier chat isn't lost;
  - `create_task`: one task without a plan; it waits for your approval, or starts, like a plan;
  - `create_issue`: write a GitHub issue on a project's repository (title, Markdown text, labels that already exist there). It **waits for you**, showing the whole text and labels, since it goes out under your own GitHub name and can't be taken back. **Approve** opens it with `gh` on one of your own machines; the manager hears its number and link;
  - `list_issues`, `import_issues`: a repository's GitHub issues, filtered by state, label, milestone, assignee or words, and bringing chosen ones into the backlog (as they are, or refined by the Product Owner). The Product Owner has both on its project;
  - `add_card`, `update_card`, `move_card`: the board, for the CEO Manager on your projects and for the Product Owner and the Scrum Master on theirs. They don't approve proposed cards or accept finished ones, and start work only with **Start work** on and when your **Plan approval** setting lets work start without you;
  - `reassign_task`: hand a task to another agent, with a note for them. A running task only with `force`: its chat stops and the new agent starts on it;
  - `cancel_task`: with a reason (a running chat stops). `retry_task`: run a failed, cancelled or finished task again in a new chat, with a note on what to do differently; the earlier chats stay linked to the task;
  - `request_changes`: send a finished task (in **Review**) back to the chat that did it, with what to fix. The agent keeps its context and branch, and the task comes back to Review when it is done. It needs no approval (the work was approved already); together with the project's reviewer agent it sends a task back at most 3 times, then it's your call;
  - `add_to_plan`: one more task in an existing plan (a fix elsewhere, tests, the next step a result showed), so it stays with the work it follows. It waits for you or starts by your **Plan approval** setting, like a new plan; a rejected plan takes nothing more;
  - `get_session_artifacts`, `read_session_file`: the files a chat created or changed (size, type, time) and their text (PDF, Word, Excel, PowerPoint, Markdown, text), read on its machine and only inside that chat's folder;
  - `get_repo_status`: a project's branch, uncommitted changes, commits ahead and behind, recent commits and open pull requests (GitHub). A project without git says so;
  - `get_usage`: turns, hours and the cost Claude Code reports, by project and agent (Scraptron doesn't count tokens);
  - `notify_ceo`: a short note in your notifications between chats (a task failed, a plan has waited a day). At most 5 an hour, and never the same note twice in a day; turn on **A note from your manager** under Notifications → On your machines to get them there too.

  Names work in any case, and the person name of an agent works too. When two things share a name, the answer lists their ids; when a name is close ("Dev Ops" for "DevOps"), it suggests it. A call with several names changes nothing if one is wrong. Every change to teams, projects, who works where and who has a task is in **Activity**, with what it was before and after.

  - `delete_skill`, `update_mcp_server`, `delete_mcp_server`, `delete_card`, `merge_chat` (merge an agent's work), `open_pull_request`, `close_sprint` and `add_schedule`: each **waits for you**;
  - `stop_chat`: stops an agent's turn at once. `get_rhythm`: a project's sprints and schedules. `change_schedule`: pauses one at once; resuming or deleting waits for you;
  - `run`, `browser_*`, `phone_*`: commands, a browser and phones on your own machines, in a folder of its own for each chat, with git and `gh` as you;
  - `get_permissions`, `change_permissions`: what each agent may do. A change always **waits for you**.

- **Permissions** (**Settings → Permissions**): a switch per agent for the board, GitHub issues, the company (projects, teams, agents, skills, MCP servers; the CEO Manager's alone), starting work, commands (a team agent's permission mode), a browser, phones, and git and GitHub. The CEO Manager starts with all of them, the Product Owner with the board and issues, the Scrum Master with the board. Only you change them, signed in to the browser: neither the local token nor an access token can, and no agent reaches your account, passwords, tokens or sharing. The three assistants never use a machine shared with you.
- **Planning by feature:** the manager plans around what a person can do (sign up, add to cart, pay), not layers of code: each task builds one feature end to end (data, API, screens, tests) so it can be tried when it's done, shared groundwork comes first, and for a new app it lists the features (must have, should have, later), plans the groundwork and the core feature, and says what comes in the next plans. Add **plan-by-feature** from the Tools library and the manager gives it to agents that plan an app themselves.
- **Plans:** a plan is a set of proposed tasks, each with an agent. It waits in the chat where you asked, and under **Plans** at the top. Untick tasks, change agents (any agent can take any task), then **Approve and start**, or **Reject plan**. The manager can mark a task **Optional** (nice to have, not needed for what you asked); optional tasks come unticked.
- **Plan approval** (the settings at the top of the CEO Manager's chats): **Ask me before anything starts** (the default), **Start the recommended tasks, ask me about optional ones**, or **Start the whole plan at once**. What the setting approves starts as soon as the manager plans it, as if you had pressed Approve: you get a notification saying what started and what waits, and can cancel any task. It acts only on projects you manage; elsewhere the plan waits for a manager of the project. Finished work still goes to Review, and nothing is merged without you.
- **Running:** each approved task starts as a session of its agent in its own worktree, and the task moves to *running*. When every worker is busy or offline, the rest wait as *queued* and start on their own when there is room. A plan stays open until each of its tasks is approved or rejected.
- **The Scrum Master and sprints** (on each project's page, **Planning**): **Plan a sprint** opens a chat with your Scrum Master (another agent of yours with Scraptron's tools only). It reads the board (open work, points, what waits on what) and the team (each agent's open work, how many sessions your machines have room for) and proposes a sprint: a name, a goal, its days, the backlog items it takes and who does each (shown next to each item). Untick what you don't want and **Start the sprint** (a project manager's call): its items and their subtasks move to To do, and items nobody had go to the agents it suggested. The running sprint shows points done against the total; **Close sprint** takes unfinished items out of it. The board can show only what is in the sprint, or what isn't. One sprint runs at a time.
- **Retrospectives** (same card): when a sprint closes, by hand or on its own the day after its last day, the Scrum Master runs its retrospective in its chat. It asks each agent who worked on the sprint what went well, what got in the way and what to change; when they have answered it writes the report: a summary, what went well, what to improve, actions with who does them, and what each agent said. New work the team found comes as stories (waiting for approval like the Product Owner's), and when work is left over or new stories are urgent it proposes the next sprint with the unfinished items carried over and the new stories in it: starting that sprint approves the stories it takes. The card shows the last retrospective and **Read the report**; when no machine had room for the Scrum Master, **Start the retrospective** (it is also tried again every 10 minutes).
- **Schedules** (same card): **A task, queued each time** (a title, a brief and the agent who does it) or **A stand-up summary for you** (a notification: done in the last day, running, in review, failed, blocked, and the sprint's points), every day, Monday to Friday or once a week, at an hour of the server's clock. Pause or remove them any time. A queued task starts when a worker has room, as you.
- **The Product Owner** (on each project's page, **Planning**): **Describe a feature** opens a chat with your Product Owner, an agent of yours like the CEO Manager (on the tool you pick in its **Settings**, with Scraptron's tools only; commands, a browser and phones are off until you turn them on). It reads the project, its agents and its backlog, asks up to three questions if it must (a question card with options to pick, or your own words), and proposes user stories with "done when" criteria, points and subtasks with a suggested agent each. The proposal waits on the project page: untick stories or steps you don't want, then **Add … to the backlog** (a project manager's call). Nothing starts; leaving out a story leaves out its steps.
- **Import GitHub issues** (a project with a GitHub repository → **Import from GitHub**): a machine of yours lists the issues with its own `gh` sign-in (nothing goes through a service of ours). Filter by state, label, milestone or assignee and tick the ones you want; issues already in the project are marked **Imported** and can't be picked again. Then either **As they are** (one backlog task per issue, its labels kept, a link back) or **Let the Product Owner refine them**: it turns them into stories, which you see next to the issues they came from and approve into the backlog. A story you leave out frees its issue to be imported again.
- **Write GitHub issues** (a project with a GitHub repository → **Write an issue**, editors and managers): a title, a Markdown description and labels (comma-separated; they must already exist in the repository). It opens with `gh issue create` on one of **your own** online machines, so it goes out under your GitHub sign-in, never someone else's (a machine shared with you doesn't count); the dialog then links to the new issue, and the project's activity notes it. The CEO Manager can write one too (`create_issue`), but only after you approve it.
- **Update GitHub issues** (Projects → Edit, git projects, off by default): a chat's pull request for a task imported from an issue ends with "Closes owner/name#N" (also for a step of a story that came from one), and accepting that task, or finishing its story, leaves one comment on the issue with the pull request's link. It goes through `gh` on one of your machines; when it can't, the project's activity says why and the next acceptance tries again.
- **Backlog, stories and subtasks:** a task has a **Kind**: *Task*, *Epic* (a group of stories and tasks), *Story* (a user story) or *Subtask* (a step of a story or task, which it **Belongs to**). Give it **Done when** criteria (one per line) and **Points** if you like. New ideas can wait in the **Backlog** column until you schedule them. Open a story to see its subtasks, how many are finished, and add one by name. A story (and its epic) is done once everything under it is finished; it opens again when something under it does. Epics and stories with subtasks aren't started themselves: their steps are. An agent sees a step's story and every "done when" in its task and its instructions.
- **Every dropdown can be searched:** open it and type (or start typing on it while it is closed) to narrow the list; arrows and Enter pick, Escape closes.
- **The board (Tasks, and each project's page) is a Kanban board.** Drag a card with the mouse or a finger to another column or another place in its column, or from the keyboard: Tab to its handle, Space to pick it up, the arrows to move it (left and right change columns), Space to drop, Escape to cancel. Cards carry no status select: to move several at once (or without dragging), tick them and use the bar's **Move to…**. A move does what its column means, and is refused with the reason when it can't: onto **Running** starts the task (or queues it when no worker has room), **Review → Done** accepts it, **Review → Running** asks what should change and sends it back, a card whose agent is working stays until its chat is stopped, and taking work out of the **Backlog** needs the manager role. The top card of a column is the next to start.
- **On a phone** the board shows one column at a time: pick it with the tabs above, or swipe left and right. Press and hold a card to drag it, and drop it on a column's tab. The list view becomes a list, dialogs open as sheets from the bottom, chats keep the box you type in above the keyboard, and every screen fits 375 px. The 3D office works but is made for a bigger screen; it says so and links to the agents list.
  - **Column limits** (Projects → Edit → *Most cards in Running / Review*): a full column shows its count in red and refuses more; tasks wait in the queue while Running is full.
  - **Rows** by story, agent or priority; **filters** (title search, agent, kind, priority, label, only blocked) are kept in the address, so a filtered board can be bookmarked; **Board / List** shows the same cards as a sortable table.
  - **Cards** show the agent, labels, the due date (red when overdue), what a task waits for (it starts with that work merged into its branch, even what was left uncommitted), its subtasks' progress, the chat's state while it runs, and the GitHub issue it came from. **+** on a column adds a card by title (Enter adds the next one). Tick cards to move, assign, label or delete several at once. Done, Rejected and Failed start folded; fold any column with its arrow button.
  - **A task opens** with its texts on the left and its facts (status, priority, assignee, due, kind, points, labels) on the right. **Description** and **Done when** read as formatted text; click one (or its pencil) to edit it in place with bold, italic, headings, lists, checklists, quotes, code and links, then **Save** that text by itself (Ctrl or ⌘ + Enter), or **Cancel**. Typing `- `, `1. `, `[] `, `# ` or `> ` at the start of a line formats it. It is kept as Markdown, which is what agents read. A long text is cut short with **Show more**. The same editor is in **Send back**, **Assign work**, **Write an issue** and a schedule's brief.
  - **Due** is picked from a calendar, with a time if you want one ("any time that day" otherwise). Arrows move by day, Page Up / Down by month.
![A project's board](landing/public/docs/shots/board.webp)

- **A project's page has tabs:** **Chats** (first: every chat there you may see, from everyone, with agent, person, worker and status filters, a search and **New chat**), **Board**, **Planning** (Product Owner, Scrum Master, schedules), **People** (teams, agents, members), **Notes and files**, and **Activity**. The open tab is in the address, so it can be linked.
- **Review:** a finished task waits in *review*. Open it (Tasks or the project page): **Accept** makes it done (tick **Also merge its branch into main** for code; what the agent left uncommitted is committed first, with you as the author), or write what should change and **Send back** (whoever may drive that chat: its starter, or the owner of the machine it runs on): it goes into the same chat, the task is *running* again, and it comes back to review when the agent is done.
- **A reviewer agent** (Projects → Edit → **Reviewer**) looks at each finished task first, in a chat of its own on the machine that did the work (it compares the branch, or looks at the folder). It answers with its `review_task` tool: *accept* (the card shows "Rita approved it"; you still accept) or *changes* with a comment, which goes back to the agent's chat. After it sends a task back 3 times (the CEO Manager's send-backs count too), it's your call. It never reviews its own work. If its turn fails (its tool isn't signed in, it ran out of quota) or ends without a verdict, the card says "Rita couldn't review it" with why, and **Ask Rita again** tries once more. When its machine is full, the review waits and starts when there is room. It is sent each task's changes with the request, so it needs neither git nor the agent's folder; picked while tasks already wait in Review, it looks at those too. After a send-back (yours or its own), it's told what was asked, so it judges the new work.
- **Order:** the manager can make a task wait for others of the plan ("review after the build"). The plan card shows **After …**, a waiting task shows **Waits for …** on the board, and it starts on its own when those are finished. A task's dialog lists its chats (each opens on its own page), and a chat shows its task.
- **Review:** when a task's chat finishes, its worker says what the work left in git. A task in review warns **Changes not committed** or **N commits not pushed**, and the CEO Manager is told the task isn't done yet. (A task that changed nothing, like a review, just says **Nothing changed on its branch**.) Work left uncommitted gets a **Commit changes** button, there and in the chat's **Changes**: it commits everything on the chat's branch with you as its author, so it can be merged.
- **A turn that ends in an error fails:** when the agent's tool answers with an error (not signed in, out of quota), the chat says why and is *failed*, and its task is *failed* too, not sent to review.
- **Reports:** when a session finishes, the task moves to *review* and the manager gets an update. It reads the result, checks it against the task's brief, sends it back with `request_changes` or adds a follow-up with `add_to_plan` when something is wrong or missing, and reports in the chat. If it is busy, the update waits until it is free. A task whose agent is stopped, or whose worker goes away, is not finished: it goes back to *approved*, ready to start again, and you are told.
- **Watching:** follow the work in the project's office.

The manager's tools use a separate random token that opens only `/api/pm/*`. It is written to an owner-only MCP config file for the manager's session and is never put on a command line.

## Codex agents

Set an agent's **Runs on** to Codex.
- **Install:** the worker needs the Codex CLI: `npm i -g @openai/codex`, or `npm i -g --prefix ~/.local @openai/codex` without admin rights. Sign in with `codex login`. The Workers page shows whether it is installed.
- **How it runs:** each Codex session is one long-lived `codex app-server` process (JSON-RPC over stdio) in the session's worktree. Follow-up messages are new turns on the same thread, and after Stop or a restart the thread is resumed by its id (kept in `~/.scraptron/codex-threads/`).
- **Permissions:** permission modes map to Codex sandboxes, and approvals are off (anything the sandbox doesn't allow fails instead of asking):
  - Ask and Plan only → `read-only`;
  - Accept edits and Auto → `workspace-write`. Its own commands get the network only in Auto, on a Linux or Windows worker that isn't the server's machine: Codex opens all of it or none, Docker and Scraptron's database too. Everywhere else it installs packages and starts apps with Scraptron's tools (below).
- **Not available yet:** Codex reports no cost, so none is shown.

## Agents build, run and look at your app

Every project agent, on Claude Code, Codex, Gemini CLI or Antigravity CLI, has the same tools for its machine. There is nothing to set up per agent.
- **Commands (Auto):** install packages, build, test, and start the app. The app gets a free port and stays up after the agent's turn. The chat shows what runs above the message box, with its address and **Stop app**.
- **A browser (Accept edits and Auto):** open pages, click, type, read the console and take pictures, in a Chrome without a window that starts signed out. It needs Google Chrome or another Chromium browser on the machine.
- **Phones (Accept edits and Auto):** a fresh iOS Simulator or Android emulator for the chat: open pages and apps, tap, type, swipe, take pictures. Installing an app needs **Auto**. iOS needs Xcode; tapping and typing there also need `idb`. Android needs Android Studio with a virtual device. Real phones aren't used.
- **Pictures** the agent takes show in the chat.
- **What a machine has,** and how to install what is missing, is on its card in **Settings → Workers**.
- **What ends it:** **Stop app**, the agent, deleting the chat, the worker stopping, or two hours unused. At most 3 commands and 2 phones a chat. **Stop** on a chat also ends what the agent started in its own shell.
- **Switches** (Workers → **Edit**, the machine's owner only): **Let agents use this machine to build and try apps** (on), and **Let my agents install their own apps on iOS Simulators** (off). A machine you share stays closed to the other person's agents until you tick **Let their agents use this machine to build and try apps** in the share.
- **iOS Simulators are closed until you turn them on, also in the agent's own shell:** an app in a simulator runs outside Scraptron's sandbox and can read all your files, Scraptron's secrets too. Agents that ran `simctl` or `flutter run` on a simulator themselves need the switch. Without it they can still build for the simulator, and open web pages on one. Android tools in their shell then reach emulators only, not a phone on a cable. Turning the switch off stops your agents' chats on that machine.
- **Safety:** on a Mac these commands can't read Scraptron's secrets and write only in the project, temporary folders and package caches. Without the agent's **Git and GitHub** they can't commit or use your sign-ins for it. **Linux and Windows have no such limits**, so a command there can do anything you can. A page can hold text meant to mislead an agent: send agents only to sites you trust.

## Tools: MCP servers and skills for every agent

**Tools** (**Settings**) keeps your MCP servers and skills once; give each to agents, teams or projects and it goes with **your own** chats there, whether the agent runs on Claude Code, Codex or Gemini CLI (on Antigravity CLI, skills and the MCP servers that need no key). Teammates' chats on the same project use their own.
- **MCP servers:** a program (`npx -y @modelcontextprotocol/server-github`) or a remote `https://` address, with environment variables or headers kept encrypted and never shown again. Agents use their tools without asking in **Accept edits** and **Auto**; in **Ask** and **Plan only** they can't (nobody could approve). On a machine someone shared with you, they run only when its owner ticked **Let their agents use their own MCP servers**. The agent can read its own server settings, so give it only keys you'd give it anyway.
- **Skills:** write one (a name, when to use it, the instructions) or **Bring in a SKILL.md**. Each save is a new version. Claude Code gets them as a plugin for the chat, Codex as an extra skills folder, Gemini CLI and Antigravity CLI in the chat folder's `.agents/skills/` for the message (hidden from git).
- **Another browser:** agents have a browser already (above). For more, give an agent Playwright or Chrome DevTools from the library, in **Accept edits** or **Auto**. Its machine needs Node.js and Chrome. A window opens unless the server has `--headless` in its arguments. On a Mac, agents run inside the worker's guard, where Chrome can't start its own sandbox, so the worker adds `--no-sandbox` there (not for Codex, whose servers run outside the guard): the guard still keeps Scraptron's secrets closed, but a harmful page is less contained, so send agents only to sites you trust.
- A change reaches an agent at its next message.
- **Add from library:** a starter library of well-known MCP servers (54: browsers and phones like Playwright, Chrome DevTools and Mobile; docs like Context7, AWS, Microsoft, OpenAI, Claude, LangChain, Svelte, Nuxt, Astro and Angular; web search; databases like Postgres, Supabase, MongoDB, Redis and ClickHouse; GitHub, Linear, Jira, Notion, Figma, Sentry, Grafana, Stripe, Cloudflare and more) and 41 skills (planning, agreeing on a design, checking before saying done, user stories, design, code review, testing, debugging, security, privacy, databases, Docker, CI, incidents, research, data analysis and more). A skill is added at once; a server opens its dialog filled in, for you to type its key (if it needs one) and pick who gets it. Servers that run on the worker need Node.js (`npx`) or uv (`uvx`) there. Once added, each is yours to edit or delete.

## Use Scraptron from your own agent apps

Your own Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code can use Scraptron as you: see your projects, board and agents, add and move tasks, start or read chats, ask the CEO Manager, and approve its plans.
1. **Settings → Security → Access tokens → Make token.** "Read only" can only look; "Read and write" can also add and move work. The token is shown once.
2. **On the machine with the app:** `scraptron connect claude` (or `codex`, `gemini`, `claude-desktop`, `cursor`, `vscode`). It asks for the token once, keeps it in `~/.scraptron/access-token` (only you can read it, and agents Scraptron runs can't), shows what it will change, and adds Scraptron's tools to the app (through `claude mcp add`, `codex mcp add`, `gemini mcp add`, or the app's JSON settings, keeping a `.scraptron-backup`). Claude Code, Codex and Gemini CLI also get a Scraptron skill that explains the tools. `--server http://other-machine:4780` uses another Scraptron.
3. Restart the app and ask it about your projects.
- **Safe by design:** the app's settings name only the token file; the token never goes on a command line. Tokens can't change accounts, sign-in, sharing, machines, the network or tokens, and don't work over the plain network address (use this machine or HTTPS). Revoke one in Security and its apps stop at once.
- **Apps that connect to an address** (instead of starting a program) use `http://127.0.0.1:4780/api/mcp` (or your server's HTTPS address) with the header `Authorization: Bearer <token>`.

## Gemini CLI agents

An agent can also run on Google's Gemini CLI: edit it and set **Runs on** to **Gemini CLI** (a model like `gemini-2.5-pro`, or empty for Gemini's default).
- **Set up a machine:** `npm install -g @google/gemini-cli` (needs Node.js), then give it a `GEMINI_API_KEY` (or sign in with a Gemini Code Assist licence). Since 2026-06-18 Google serves personal Google sign-ins in Antigravity CLI instead (below). The worker finds it within a minute; it is an extra, so a machine without it isn't flagged. A machine shared with someone runs Gemini agents only when the share ticks **Gemini CLI** (existing shares don't).
- **How it runs:** one `gemini` run per message, the message on its input, resumed by the chat's id. Scraptron's chat tools (plan, ask, teammates, notes) come from the chat folder's `.gemini/settings.json`, which Scraptron writes for the message and puts back after it (a project's own file is kept; in a git project it is hidden from commits). The file names no secrets: they come from the environment. The agent's instructions open the first message of each chat. Antigravity calls every MCP tool through its own `call_mcp_tool`; the chat shows the tool really called, so a plan shows as a checklist and a question as a question.
- **Permissions:** Ask → `default`, Plan only → `plan` (read-only), Accept edits → `auto_edit`. **Auto works as Accept edits** in Gemini's own shell: its sandbox can't start inside the worker's guard, and running every command unchecked isn't offered. In Auto it runs commands through Scraptron's tools instead (above).
- **Not available yet:** importing Gemini's own agent files, local models, cost (Gemini reports none). A real Gemini chat hasn't been tried on this machine (no Gemini sign-in here); it was checked with a stand-in.

## Antigravity CLI agents

Antigravity CLI (`agy`) is Google's command-line agent for a Google sign-in (personal Google accounts and Google AI Pro or Ultra moved to it from Gemini CLI). An agent can run on it: edit it and set **Runs on** to **Antigravity CLI** (a model like `gemini-4-neon-high` from `agy models`, or empty for its default).
- **Set up a machine:** `curl -fsSL https://antigravity.google/cli/install.sh | bash` (Windows: `irm https://antigravity.google/cli/install.ps1 | iex`), then run `agy` once and sign in with Google. The worker finds it within a minute and lists its models; it is an extra, so a machine without it isn't flagged. A machine shared with someone runs Antigravity agents only when the share ticks **Antigravity CLI**.
- **How it runs:** one `agy --input-format stream-json --output-format stream-json` per message, the message on its input (never the command line), resumed with `--conversation` by the id its first message gave (kept in `~/.scraptron/antigravity-conversations/`, closed to agents). Scraptron's chat tools come from the chat folder's `.agents/mcp_config.json`, written for the message and put back after it (a project's own file is kept; hidden from commits). That file takes no variables, so it holds the chat's own token while the message runs: owner-only, never committed, gone after. The agent's instructions open the first message of each chat.
- **Your Antigravity settings:** Antigravity asks before any MCP tool, and a headless run refuses whatever would ask. So the worker adds one rule, `mcp(scraptron/*)`, to `permissions.allow` in `~/.gemini/antigravity-cli/settings.json` (nothing else there changes; a deny rule of yours still wins). Your own MCP servers without keys go along in Accept edits and Auto, each allowed for that run only.
- **Permissions:** Ask → its default mode, Plan only → `plan`, Accept edits → `accept-edits` (file edits, no shell commands). **Auto** runs as `accept-edits` with every shell command allowed for that run only (`--settings` with `command(*)`, never saved): its own `auto` needs a sandbox that can't start inside the worker's guard, and skipping every permission isn't offered. In Accept edits a headless run refuses its first command and ends with no reply, so outside Auto the agent is told in its first message not to run commands (file edits only; it says which commands you should run). If it still ends a turn that way, the turn fails with what Antigravity CLI said, and its task goes to Failed, not Review. With the agent's **Git and GitHub** on, `git` and `gh` run in every mode (`command(git)`, `command(gh)`), as on Claude Code.
- **More accounts:** like Claude Code's: **Sign in with another account** → Antigravity CLI, open the Google page, paste the code it shows. Each account runs `agy` with its own folder as its home, so its login (a file there, not the system's keychain) and its settings stay apart from the usual one.
- **Not available:** the CEO Manager, the Product Owner and the Scrum Master (they must be held to Scraptron's tools only, and Antigravity has no way to do that per run), your own MCP servers that need a key (it would have to be written into the chat folder; the agent is told which ones are missing), importing its agent files, local models, cost (it reports tokens only).

## Local models (nothing leaves the machine)

An agent on Claude Code or Codex can run on a model on its worker instead of the account: edit it and set **Model runs on** to **Ollama on the worker** or **LM Studio on the worker**, then pick the **Local model**.
- **Get a model:** it must be able to use tools (agents read and change files with them). With Ollama: `ollama pull qwen3:8b` (or `gpt-oss:20b`, `qwen3-coder`), with Ollama running. With LM Studio: download a model and start its server. The worker finds it within a minute; each worker card lists its **Local models**.
- **How it runs:** Claude Code talks to the model server's Anthropic-compatible API; Codex uses its own Ollama or LM Studio provider. Chats with such an agent start only on a worker that has the model.
- **Good to know:** small models follow instructions less well than Claude or GPT; use them for work that must stay on your machines. The CEO Manager, Product Owner and Scrum Master can too: pick Claude Code or Codex and a local model in their **Settings**.

## More machines (workers)

Every machine that runs agents is a **worker**. This Mac's worker starts with `scraptron serve`. To add another computer:
1. **Settings → Workers → Other machines → Turn on.** A second listener starts (default `0.0.0.0:4781`; set a VPN address such as Tailscale's `100.x.y.z:4781` to limit it). It serves only the worker connection, `/install.sh`, `/install.ps1` and the `scraptron` binary. The app and API stay on 127.0.0.1.
2. **Add a machine** (name, sessions at once). The token is shown once, with an install line to paste on the other machine. Pick its system in the dialog:
   - **macOS or Linux** (Terminal):
     ```bash
     curl -fsSL http://<this-mac>:4781/install.sh | SCRAPTRON_SERVER=http://<this-mac>:4781 SCRAPTRON_WORKER_TOKEN=<token> bash
     ```
     It downloads `scraptron` into `~/.scraptron/bin`, writes `~/.scraptron/worker.env` (mode 0600) and starts `scraptron worker`. Put `SCRAPTRON_SERVICE=1` before `bash` to start it at login instead (a LaunchAgent on macOS, a systemd user service `scraptron-worker` on Linux; `loginctl enable-linger $USER` keeps it running while you're signed out); `SCRAPTRON_NO_START=1` installs only.
   - **Windows** (PowerShell):
     ```powershell
     $env:SCRAPTRON_SERVER='http://<this-mac>:4781'; $env:SCRAPTRON_WORKER_TOKEN='<token>'; irm http://<this-mac>:4781/install.ps1 | iex
     ```
     It downloads `scraptron.exe` into `%USERPROFILE%\.scraptron\bin`, limits that folder to you, writes `worker.env` and a `start-worker.ps1` that starts the worker (again after an update or a crash). Add `$env:SCRAPTRON_SERVICE='1';` to start it at sign-in in the background instead (log: `.scraptron\worker.log`); `$env:SCRAPTRON_NO_START='1';` installs only. Install Claude Code with its own installer (`irm https://claude.ai/install.ps1 | iex`): npm's `claude.cmd` can't take an agent's instructions on Windows. A Windows PC can also run the Linux worker inside WSL.
   - The server hands out a build for the other machine's system and CPU. This Mac's own build is always there; `make worker-binaries` adds Intel Macs, Linux (x86_64 and ARM, static, built in Docker) and Windows (x86_64, needs `brew install mingw-w64` and `rustup target add x86_64-pc-windows-gnu`) into `dist/workers/`. The dialog lists the builds the server has and warns when the chosen system has none.
3. The other machine needs git and at least one of Claude Code, Codex, Gemini CLI or Antigravity CLI, signed in there. What's missing is listed three ways, each with the install command for that machine's system:
   - the install line prints it (`missing codex: install with  npm install -g @openai/codex`);
   - when the worker connects, its owner (the admins, for this Mac's own worker) gets a notification such as "Linux box is missing Claude Code and Codex", linking to Workers;
   - the worker's card shows a **To install** box with a copyable command per tool (Claude Code's own installer, `npm install -g @openai/codex`, and git through `xcode-select`, `apt` or `winget`). Only the owner sees it.

   The worker looks again every minute, so a tool installed afterwards shows up (and can be used) without a restart. A tool that goes missing later is told again; the same list on every reconnect isn't.

**Which worker runs a session:**
- It must be online and have the agent's tool.
- It must have room: fewer running sessions than its **sessions at once**.
- Among those, the project's **preferred worker** (Projects → Edit) comes first, then this Mac, then the least busy.
- The CEO Manager runs on this Mac, or on the worker picked in its settings when that one is online and has the tool. The Product Owner and the Scrum Master prefer the project's preferred worker (one of your own).
- The chat footer shows where a session runs.

**Tokens:**
- A worker that loses its connection has 2 minutes to come back (`SCRAPTRON_RECONNECT_GRACE_SECS`). Its agents go on meanwhile, and what they said arrives afterwards. After that their turns end, and the machine stops them: nothing runs that nobody can see or stop. Ending a worker or the server ends its agents, and a worker that starts ends what a killed one left. A machine whose token no longer works stops its agents at once.
- **New token** stops the old one and disconnects the machine.
- **Remove** revokes the machine and stops its sessions (its files stay on that machine).
- Turning the network off disconnects every other machine.

**Idle agents:** each open chat keeps a Claude Code or Codex process alive on its machine. After **Close idle agents after** minutes without a turn (Workers → Edit, default 30, `0` keeps them open) the worker closes it to free the machine. The chat stays and shows *asleep*; your next message picks the same conversation up again (it takes a few seconds longer to start).

**More accounts for a tool (work and personal):** each tool on a worker uses its usual login (`claude`, `codex login`, Gemini's own sign-in, `agy`). On one of your own workers you can add more for Claude Code, Codex, Gemini CLI and Antigravity CLI:
- **Settings → Workers → your machine → Sign in with another account:** pick the tool and a name (Work, Personal). The tool's own sign-in starts on that machine, in a folder of its own (`~/.scraptron/accounts/<id>`, `CLAUDE_CONFIG_DIR` / `CODEX_HOME` / `GEMINI_CLI_HOME`; Antigravity CLI has no such setting, so that folder is its home). **Open sign-in page** opens the tool's page in a new tab (use a private window if this browser is signed in to the other account). Claude Code and Antigravity CLI then show a code to paste back; Codex shows a device code to enter on its page; Gemini CLI takes an API key from Google AI Studio, kept on that machine only.
- The card lists each account as *name · email*, with **Sign out**, **Sign in again** and **Remove**. The worker checks them every minute, so an expired login shows as *Signed out*.
- **Project → Accounts:** for each tool, **Default** (the usual login, on any worker) or one of your accounts. With one picked, that project's agents run only on its machine and on that account. The project's Product Owner and Scrum Master chats use it too.
- **CEO Manager → Settings → Account:** the manager isn't on one project, so it picks its own: **Default** or one of your signed-in accounts of a tool that can run it. The account sets its tool and machine, and its chats are refused with the reason when that machine is offline or the account signed out. If the machine is offline or the account signed out, a chat is refused with the reason, never run on another account; queued tasks wait for the machine. A chat shows its account in the line under its top bar and stays on it: when the project picks another account (or Default), an older chat asks you to start a new one, since its history is in the old login.
- **When a login is missing or expired**, the chat says so in plain words (*Codex isn't signed in*) and what to do: the command to run on that machine, or which account to sign in again, with the tool's own error after it. Once signed in, send the message again: it starts with the new login.
- Only the machine's owner sees, adds or picks its accounts (admins don't). People you share a worker with, or who are in a project that picked one of your accounts, can't run on it; they pick Default. An account in use by a project can't be removed until the project picks another. On macOS, agents can't read other accounts' folders (Claude Code, Gemini CLI and Antigravity CLI in the guard, Codex's commands in its own sandbox), and the sign-in itself runs under the guard (it may look up the accounts folder's details, which Codex needs to find its own folder, but not list it). A Codex sign-in that ended at once with *The sign-in didn't finish* on a Mac (a worker from before 2026-12-11): remove that account and sign in again once the machine has the new build. Keys in the worker's own environment (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `OPENAI_API_KEY`, …) don't reach chats on an account. A worker with an account in use by a project can't be removed until the project picks another.

Each worker keeps its own clones and worktrees under its `SCRAPTRON_WORKSPACES` (`~/.scraptron/workspaces`), so the repository URL must work on that machine (a local folder path only works on this Mac).

**Worktrees in the project folder** (Projects → Edit, for a git project whose repository is a folder on your machine, such as `~/code/app`; off by default): each chat gets its worktree in `<folder>/.claude/worktrees/scraptron-<id>`, on a branch of that folder's own repository, instead of in a clone under `~/.scraptron/workspaces`. You see its branch and files right there and can open them in your editor; Merge moves your branch forward in the same repository, and Pull request pushes to the folder's `origin`. The worker adds `/.claude/worktrees/` to the repository's `.git/info/exclude`, so they don't show in your `git status`. Chats from before keep their worktrees where they are. Only the project's owner turns it on. The agents then share that repository's `.git`, so they may not change its settings or hooks (those would run as you the next time you use git there): on macOS the sandbox refuses writes to `.git/config`, `.git/hooks` and `.git/info`; Claude Code agents are denied edits there on every system; and on every system (macOS, Linux, Windows) the worker notes those files when a turn begins and puts back whatever the turn changed when it ends, telling the chat. A change you make to them yourself during an agent's turn is put back too: make it again afterwards. Agents push without `-u`, since that writes the settings.

Claude Code agents may also read, never change, what sits beside their worktree: the project's workspace (the clone and the other chats' worktrees) and, for a project in a folder on this machine, that folder, except its `.env`, `.env.*`, `*.pem` and `*.key` files. Without this a chat, which nobody can answer a permission prompt for, was refused every look at the project's own checkout. Your own `~/.claude/settings.json` doesn't change what agents may read.

A chat's worktree that nobody used for 14 days (`SCRAPTRON_CLEAN_DAYS`, 0 to keep them all) is removed if nothing in it would be lost: no uncommitted, new or ignored files (a local `.env` keeps it; build output such as `node_modules` doesn't), and every commit merged into the project's branch. Its branch stays, and the worktree comes back when you go on with the chat.

## People and sharing

**First start:** open Scraptron on the Mac that runs it and create the **owner account** (email, name, password of 10+ characters). You become the first admin, and everything made before accounts existed becomes yours. The owner account can't be created from another computer.

**Inviting people:** invites are links (valid for 7 days, used once, only the invited email can accept). The person opening the link makes their account there, or signs in if they already have one.
- **Settings → People** (admins): accounts, admin/member roles, removing someone (what they owned passes to you), account invites.

  Admins manage accounts, not what is in them: they don't see other people's projects, chats, agents or teams unless they are invited, like anyone else.
- **Settings → Account → People in my workspace:** invite someone into your whole workspace with one role (viewer, editor or manager). It counts on every project you have, now and later, and they see your agents and teams (not your CEO Manager). To run agents on your machines they still need a worker share. You change their role or remove them there; they see "Workspaces you're in" on their own Account page and can leave. On their Projects page and each project's page, your projects carry a "<your name>'s project" badge, and project pickers show it too (type your name to find yours). Removing or leaving stops their running chats on projects they no longer see.
- **Project → People:** invite with a role:
  - **viewer:** sees the office, tasks and chats;
  - **editor:** also chats with agents and adds or assigns tasks;
  - **manager:** also approves plans, changes the project and invites people.

  Managers change roles or remove people; members can leave.
- **Settings → Workers → Share:** let someone run agents on your machine, with limits:
  - which tools they may use (Claude Code, Codex, Gemini CLI, Antigravity CLI; the last two only when you tick them);
  - the most an agent may do there (the stricter of the agent's mode and this wins);
  - which projects;
  - how many of their sessions may run at once.

  - whether their agents may use **Git and GitHub** there (off unless you turn it on: git can start other programs, and it uses your sign-ins). Off, their agents can't run git there. (Codex agents never commit or push from their sandbox, which keeps git's data read-only: their changes wait in the chat for a **Commit changes**.) Agents are told which.

  - whether their agents may **build and try apps** there: commands, a browser and phones (off unless you turn it on).

  The invite page tells them what the share allows before they accept, and you get a notification when they do. In a chat someone else started on a machine that isn't yours, you see their messages and can start your own chat instead.

  Their agents use your logins on that machine. A project's Files tab shows a machine's files only to its owner and to those it is shared with to run that project. A repository given as a folder path (`~/…`) is the project owner's: only they set it, on one of their own machines, and its agents run only on their machines. Revoking a share, or taking something away from it, stops their sessions there. The limits hold for every new message, also in chats started before.

  **Admins** can rename and remove every worker, and take a share away, but only a machine's owner shares it or changes a share, and admins run agents only on their own and on those shared with them, like anyone else. On someone else's machine, an admin's Workers card says whose it is.

**Other computers:** Settings → People → **Open to other computers** starts a second listener (default `0.0.0.0:4782`) that serves the built app. Everyone there must sign in, and invite links use that address. It is plain HTTP, so use it on your own network or over a VPN such as Tailscale.

**What each person sees** (admins too): only their projects, the agents and teams on them (plus their own), their tasks, sessions, activity and dashboard counts. Live updates are filtered the same way. The CEO Manager acts as the person chatting with it: it sees and plans only their projects, and approving a plan needs the manager role there.

**Local tools:** `~/.scraptron/token` still works with `X-Scraptron-Token` on this Mac (it acts as the first admin), but not on the network listener.

## Hosting it (one server, workers anywhere)

Run the server in the cloud and let every worker connect out to it over `wss://`, like Hive. The step-by-step guide for one server (Docker: Postgres, `scraptron`, Caddy with automatic HTTPS) is [docs/HOSTING.md](docs/HOSTING.md).
To do the same in one step on AWS, [deploy/terraform](deploy/terraform/README.md) creates a Lightsail `micro_3_0` (about $7 a month with its static IP and disk) with only 80 and 443 open, Session Manager access and daily snapshots; it joins Session Manager as a hybrid node, so it stores no AWS key, and `scripts/deploy.sh app` builds the image on your machine and starts it there.
- **Hosted mode** (`SCRAPTRON_PUBLIC_URL`):
  - no local worker;
  - the first account needs a setup code from the server log;
  - cookies are Secure;
  - the local token works only from the server itself;
  - projects need a git URL, or a folder on the project owner's own machine (its agents run only there);
  - the CEO Manager runs on one of your own workers.
- **Workers in both modes** ping every 20 s, are dropped after 60 s of silence, and reconnect by themselves.
- **Self-update:** they update themselves when the server has a newer `scraptron` for their platform (`make worker-binaries`, `scripts/deploy.sh workers-all`). Connected workers hear of new files within 30 seconds, with no server restart, and install them between turns: a turn under way finishes first, open chats go on after the restart (the next message resumes them), and a message sent during the restart waits for it. The Workers page shows **Update ready** and **Updating**.

## Account security

- **Two-factor sign-in:** Settings → Security → Turn on.
  - Scan the QR code with an authenticator app (1Password, Google Authenticator, Authy…) and enter its code. You get 10 recovery codes, each usable once, for when the phone is lost.
  - Signing in then takes your password and a 6-digit code (or a recovery code).
  - Codes are standard TOTP (RFC 6238, 30 s). Each code works once. The secret is stored encrypted with `SCRAPTRON_HOME/secret.key`, which is created on first start; keep it with your backups.
- **Forgot password:** "Forgot your password?" on the sign-in page. A hosted server with email on (Amazon SES, `SCRAPTRON_MAIL_FROM`) mails a one-hour reset link, and invites go by email too. Without email, the request waits on the People page, where admins make the link to send yourself. Using the link signs that person out everywhere.
- **Contact form:** a hosted server with email on and `SCRAPTRON_CONTACT_TO` (e.g. info@example.com) mails the website's contact form there, with the visitor as Reply-To (`POST /api/contact`). Terraform's `mail_inbox` and `mail_forward_to` receive that address through SES and forward it to your own inbox. Optional reCAPTCHA v3 keeps bots out (`SCRAPTRON_RECAPTCHA_SECRET` on the server, `SCRAPTRON_RECAPTCHA_SITE_KEY` on the landing page). The landing page is static, so the visitor's browser posts the form; the server accepts that only from its website (`SCRAPTRON_SITE_URL` and its `www.`). See [docs/HOSTING.md](docs/HOSTING.md).
- **Demo accounts:** with `SCRAPTRON_DEMO_DAYS` (hosted, with email and the contact form on), every contact form message is kept on the server (90 days), and admins open **Demo requests** to make a demo account from a request with one click, or decline it. The account lives on the same server as everyone else's and lasts that many days (3 on app.scraptron.com); a day before the end it gets a reminder, then it closes and is deleted with everything it made. Only demo accounts close: invited people's never do. A demo account can't invite anyone or share a machine. There is no public sign-up. The visitor gets an email with a link to choose their password and sign in; it works once, as long as the account is open. The admin sees whether that email went out, and the account's first random password once, with a ready message to copy in case it doesn't arrive; no password is emailed, and only its hash is kept. See [docs/HOSTING.md](docs/HOSTING.md).
- **Locked out:** the owner can run `scraptron reset-link you@example.com`, which needs the database.
- Admins can also turn off someone's two-factor sign-in when they lost both phone and codes.
- **Teams and roles:** Settings → Teams → People and roles.
  - People in a team get their team role (viewer, editor, manager) on every project the team works on, or their own role there if it is higher.
  - Agents can have a role in a team (e.g. "Lead"); it shows on the team card.
- **An agent's role is beside its name** ("Sara · Frontend dev") on the board, in task lists, plans, sprints, chats, the sidebar, the office and the lists you pick an agent from. Set it in the agent's **Edit**.

## Project templates and files

**New project → Start from:** *Software* (a git repository, a developer and a code reviewer), *Design* (a new folder, a designer and a copywriter), *Writing* (a writer and an editor), *Research* (a researcher and an analyst), *Marketing* (a marketer and a content writer) or *Blank*. A template sets where the agents work, a limit on Running, and the agents it suggests: untick the ones you don't want; the rest are made with instructions for that kind of work (or your agents of the same name are used) and put on the project. New ones may edit files on their own (Accept edits), the Software developer also commits with git, and the code reviewer asks before each change; each agent's line says so. Its task form offers the template's labels, and the Product Owner writes stories to fit the kind of project (design steps for a design project, not code).

**Files** (on each project's page, **Notes and files**): browse the project's files on the machine they are on (its folder, or its repository) and preview them: pictures, Markdown (rendered safely: nothing in a file runs), text, PDFs in a new tab, anything else to download. Up to 5 MB a file. You need to see the project and be able to use that machine.

## Projects without git (designs, documents, anything)

Git is optional. In **New project**, **Use git?** offers:
- **Yes: a git repository**: for code, as below.
- **No: a folder on my machine**: **Browse** any folder on one of your own machines (a designs folder, a docs folder, a Dropbox or iCloud folder), or type its path. Agents work right in it: their files show up in Finder or Explorer as they make them. A folder that happens to be a repository is used as plain files (no clone, no branches).
- **No: a new folder**: Scraptron makes an empty folder for the project on the machine you pick (`~/.scraptron/workspaces/<project>/files`).

Such a project lives on one machine (**Runs on**), so its chats run there and only there; if it is offline, they wait for it. **Runs on** lists only machines you may run agents on (yours, and those shared with you to run); with none, it points you to connecting a worker.

- **One chat edits a folder at a time.** Another chat that may change files waits ("Waiting for another chat to finish in this folder") and starts when the first one's turn ends. Chats in Plan-only mode don't wait.
- **Every turn can be undone.** Before a turn that may change files, Scraptron saves the folder in a repository of its own, kept outside the folder (`~/.scraptron/workspaces/<project>/snapshots.git`). **Changes** in the chat shows what changed since the last turn began, and **Undo the last turn** puts the folder back: changed and deleted files come back, new ones go. It is refused when another chat has worked in the folder since, so nobody's later work is lost. Files over 20 MB and folders tools make again (`node_modules`, `.venv`, …) aren't saved and are left as they are.
- Merge and pull request don't apply. To move to git later, edit the project, choose **Yes: a git repository** and give the folder (after `git init` there) or a URL; the chats stay.

## Repositories, git and GitHub

**Pick the folder:** in New project, **Browse** shows the folders of your own worker (this Mac, or another of yours). Click folders to open them, Up/Home, or type a path. Git repositories are marked **git** with **Choose**; **Use this folder** takes the one you're in. Files are listed but can't be picked. Choosing fills the repository, the project name (if empty) and the preferred worker (the folder is on it), then checks it. Only a worker's own person can browse it (an admin can't browse someone else's machine); everyone else types the path.

**The check:** when you add or edit a project, its repository is checked on the worker that will run its agents. That is the project's preferred worker, or else this Mac, or else another online worker you may use. The check tells you:
- whether the repository is there (a folder must be a git repository; a URL must answer `git ls-remote` with that machine's credentials);
- whether the branch exists;
- for a local folder, where its `origin` points ("linked to GitHub owner/repo", or "local only");
- whether the GitHub CLI is signed in there. The worker looks for `gh` in `/usr/local/bin` and `/opt/homebrew/bin` as well as on its PATH, so one from Homebrew is found also when the worker started at login.

If the repository isn't found, Scraptron warns you before saving. The project page shows the same check.

**What agents can do:**
- Every session works in its own worktree on its own branch, and agents commit there.
- For a local folder linked to a remote (GitHub or other), `origin` in the workspace is that remote, as for a URL: `git push origin <branch>` and pull requests go there. The folder itself is the `folder` remote; **Merge** still merges into it. A folder with no remote stays `origin` (`git push origin <branch>` puts the branch there).
- A chat's branch starts from the remote's base branch (`origin/main`), not from your folder's: commits you haven't pushed stay out of agents' branches and pull requests. Push them first if agents should build on them. Work you bring home with **Merge into main** is the exception: later chats start from that merge even before you push it, so the next task builds on the last one. (That merge sits on your folder's branch as it was, so unpushed commits already under it come along, also in a later pull request, until you push. What you commit afterwards stays out.) With **Worktrees in the project folder**, the worker fetches the remote's branch into the folder first. A folder with no remote (or a branch the remote hasn't got) starts from the folder's branch.
- Workspaces made before this change are renamed in place (`origin` → `folder`, `upstream` → `origin`) the next time any chat of the project starts its agent or opens a pull request; their worktrees and branches stay as they are.
- Every chat of a project shares one repository, and git won't check out one branch in two worktrees. Agents are told to stay on their own `scraptron/<agent>/<n>` branch (Merge and Pull request use it) and to name any other branch after it (`scraptron/<agent>/<n>-<what>`).
- Agents with **Git and GitHub** turned on (Settings → Agents → Edit) may run `git` and `gh` without asking: pull, merge, push their branch, and `gh pr create`. They never force-push or push to the base branch.
- Codex agents can read the history but can't commit, pull or push: their sandbox keeps git's data read-only and has no network. Their changes wait in the chat for **Commit changes** (or a merge, which commits them first).
- **For now projects use the local folder**, and agents with git access use `git` and `gh` themselves (push their branch, `gh pr create`). The **Link to GitHub** flow below is built but hidden in the app until you want it.
- **Link a local-only folder to GitHub (hidden for now):** on the project page, "Local only" would have a **Link to GitHub** button. You choose:
  - the owner (your GitHub account or one of its organizations, as `gh` on that worker sees them);
  - the repository name;
  - private or public.

  The worker runs `gh repo create <owner>/<name> --source <folder> --remote origin --push` with its own GitHub sign-in.
  - Only project managers can do this, from a worker they own, and only for a folder with commits and no remote yet.
  - After that, agents with git access can push their branches and open pull requests.

  What comes next is in "Linking repositories to a remote" in docs/ARCHITECTURE.md.

**Bring a chat's work home:** in a chat, **Changes** shows what the agent did; below it:
- **Merge into main** (the project's base branch), after you confirm. What the agent left uncommitted is committed first, with you as the author, and a chat whose task waits in review accepts that task too (it moves to Done, and its story and issues follow). The worker merges the chat's branch in a scratch worktree of its own: a fast-forward when it can, else a merge commit. Then it pushes the result to the project's remote, or, for a local folder, moves that folder's branch forward (only fast-forward, and never over uncommitted changes there). A conflict changes nothing in main and lists the files; the worker then merges main into the chat's own worktree and leaves the conflicts marked there, so the agent only has to edit those files (Codex can't run git in its sandbox, and copying main's files by hand conflicts again). Send the task back to have them resolved; **Commit changes** (or Accept) makes the merge commit, and refuses while conflict markers are left. Afterwards the chat's worktree is removed if nothing in it would be lost; you can keep chatting (it comes back on its branch). The chat shows "Merged into main".
- **Open pull request** pushes the branch to the project's GitHub repository (its URL, or a local folder's `origin` remote) and runs `gh pr create` on the chat's worker, titled after the task or chat. The chat links to it. Only for agents with git access.
- Both need the editor role on the project, a chat between turns (a pull request also needs everything committed), and git on that machine: your own worker, or a share with **Git and GitHub** allowed.

## Memory (what agents keep between chats)

A chat keeps its full context (Claude Code and Codex resume their own sessions). A **new** chat starts with the agent's notes:
- **Its own notes** for that project, and the **team notes** every agent on the project shares.
- Agents keep them with `remember` (`shared` for the team), `recall` and `forget`. Their instructions ask them to note decisions, where things are, gotchas and what's next.
- The **CEO Manager** keeps notes per person (your preferences and decisions), and can write team notes for a project.
- If someone else changes the notes during a chat, the next message tells the agent.
- **See and edit them:** the agent's page (Memory, per project), the project's page (Project memory, every agent's notes), and the manager's settings. Add, fix or delete any note.
- At most 200 notes per place; the newest 40 (up to 6000 characters) go into a chat.

## Chat with agents

**Reading a chat:** each reply shows who wrote it and when; the agent's steps and to-do list sit under its name. The line at the top says whether it is ready or working, where it runs, its branch and cost, with **Changes** for the diff. Scroll up to read and new messages wait below a **Jump to latest** button. The box grows as you type: **Enter** sends, **Shift Enter** adds a line.

**Which model a chat runs on:** its agent's, unless the chat was given its own. A chat whose agent has no model set goes on with the tool's default from its next message, also when it ran on another one before. A chat started from a task is named after the task.

**Chats over the API** (the server part of the coming chat-first app; no screen uses these yet):
- `POST /api/sessions` takes a `model` beside `worker_id`, and `POST /api/manager/chat` takes both for a new conversation with your CEO Manager. A picked worker is binding: if the chat can't start there, it says why.
- `GET /api/sessions/options` lists the workers a chat could start on, why not on the others, and the models there.
- `PATCH /api/sessions/{id}` renames a chat or changes its `model` (`null` for the agent's own) from the next message. A chat stays on its tool, and on its local model server. A Codex chat needs an updated worker.
- `GET /api/sessions/history` pages, filters and searches your chats; `PUT /api/sessions/{id}/mark` pins or archives one, for you alone.
- `GET /api/plans` and `GET /api/manager/changes` take `session_id` and `before`; everything still waiting for you is always listed.

**Window size** (every chat: CEO Manager, agents, the office, Product Owner, Scrum Master): the buttons at the right of the chat's top bar **Minimize** it to that bar (click the line under it, or **Show chat**, to bring it back) or make it **Full screen** (**Exit full screen** or **Esc** to go back). What you typed stays.

**Talk instead of typing, and hear replies** (agents and the CEO Manager alike):
- **Speak:** the mic button left of the hints in the message box. Click it, talk, click the square to stop. Your words land in the box, where you edit them before **Send**; nothing is sent on its own. A recording stops itself after 5 minutes.
- **Where your voice goes:** to one of your own machines when it has speech to text (the line under the box names it): the chat's own machine first, else another of yours. Never to someone else's machine that the chat doesn't already run on. With none, your browser's speech service is used, and the line says so (Chrome sends audio to Google, Safari to Apple). The mic is off when there is neither.
- **Speech to text on a machine:** install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (`brew install whisper-cpp` gives `whisper-cli`) and put a ggml model in `~/.scraptron/speech/` (for example `ggml-base.en.bin` for English, `ggml-base.bin` for any language), or install OpenAI's `whisper` (`pip install openai-whisper`). The worker finds it within a minute; the Workers page lists it under **Speech to text**. `SCRAPTRON_WHISPER_MODEL` names another model file, and `SCRAPTRON_WHISPER` another `whisper-cli`.
- **Hear replies:** the speaker button in the chat's top line turns on **Read replies aloud**. Each new reply is read by your browser's voice: its words only, without code blocks, link addresses or images. It is remembered per chat in this browser.
- Agents still only get and give text.

**Send files in a chat** (agents, and the CEO Manager, Product Owner and Scrum Master too):
- The paperclip in the message box, dropping files on the box, or pasting a picture. Each file shows above the box while it uploads; × takes it back. **Send** sends them with your message (words are optional).
- Up to 20 MB a file and 10 a message. Your message in the chat shows them: pictures as a small preview, other files as a download.
- The agent finds them in its working folder, under `.scraptron/uploads/`, and its message names each path. In a git project that folder is hidden from git, so files are never committed or shown in Changes. In a folder project they land in the folder itself.
- **Plan from a document:** give the CEO Manager, the Product Owner or the Scrum Master a brief, a spec or notes (PDF, Word `.docx`, Excel `.xlsx`, PowerPoint `.pptx`, OpenDocument, Markdown, CSV, JSON or plain text) and ask them to plan from it. They have no files of their own, so Scraptron reads the text out of the file and they read it with the `read_attachment` tool, long files in parts. Agents can use the same tool for Word, Excel or PowerPoint files their own tools can't open. Pictures, scanned PDFs (no text in them) and old `.doc` / `.xls` / `.ppt` files can't be read this way; they say so and ask for another copy.
- Files are kept in the database (backups carry them) and go away with the chat. A file waits up to a day to be sent. Only people who may write in the chat can attach; viewers can open the files.

**An agent's avatar:** in the agent form, click the avatar next to the name. **Robots** has twenty little robots in the style of the office's agents, drawn on the agent's colour; **Emoji** has emoji by group, a search by word ("fox", "security"), and a box for any other emoji. **Use initials** goes back to the person name's initials. With a robot avatar, the agent's robot in the office gets the same kind of head (a TV head becomes a cube, a capsule a sphere, a hexagon a cube: the hexagon is the manager's).

**Picking from long lists:** dropdowns of projects, agents, workers and chats can be searched: open one and type (or start typing on it), then use the arrows and Enter.

**Send several messages, even while the agent works** (agents and the CEO Manager alike):
- While it works, the box says "Add another message…" and **Queue** adds yours to a waiting list above the box. **Stop** stays next to it.
- When the agent finishes its turn, everything waiting goes together as its next turn, in order. The chat shows each one as its own message.
- Remove a waiting message with its ×. After a Stop or a failure nothing goes on its own: **Send now** sends them.
- Your messages go before teammates' messages that are waiting for the same agent. At most 20 can wait.

Replies render like Claude's and Codex's own apps:
- **Formatting:** headings, lists, tables, quotes, links, and code blocks with Copy. Images: `data:` images inline; web images only after you click "Show image", so nothing loads from other sites unasked.
- **Checklists** (`- [ ] option`) in a reply can be ticked and sent back as your answer.
- **Steps:** each tool call shows as a step (command, file read or edited, search…); click it to see the command, the file, or the edit as -/+ lines. A tool from an MCP server (Scraptron's own, like proposing a plan, or yours) shows what it was called with, without values named like a secret (a password, token or key).
- **To-do list:** the agent's plan with progress (done, in progress, pending). It comes from Scraptron's `update_plan` tool for Claude Code agents (or `TodoWrite` where available) and from Codex's plan updates.
- **Questions:** when an agent, the CEO Manager, the Product Owner or the Scrum Master calls `ask_user`, you get a card: pick one option (radio buttons), several (checkboxes), or write your own answer (for a one-choice question it replaces the option you picked). **Send answers** sends them as your next message; a card you already answered shows as sent, also after a reload.
- **Copy:** every reply has a copy button under it that copies the reply as written (Markdown).
- **Tools behind it:** every agent, whatever it runs on, gets these two Scraptron tools (`scraptron mcp` in agent mode; they show in the chat and send nothing anywhere). A Claude Code agent in "Plan only" mode can't call them, so it answers in text.

**Agents talk to each other**, whatever tool they run on:
- Every agent gets `list_teammates` (the other agents on its project, their roles and tools) and `ask_agent`.
- A message goes into the teammate's chat for that project: their latest one, or a new one titled "From Sara: …". If they're busy, it waits until they finish their turn.
- When the teammate finishes, their answer goes back to the sender as a message. Both chats show the exchange as teal cards ("To Kai", "From Sara", "Reply from Kai"), and the activity log records it.
- **Limits:** only agents on the same project; at most 3 hand-offs in a chain a person started; 5 asks per turn. A message starts the teammate's next turn only after a normal finish, not after Stop.
- It all runs through Scraptron (`/api/pm/team`, `/api/pm/ask`, with each session's own token), so it works across machines and tools. For Codex, the same `scraptron` tools are passed in the thread config and approved up front, because Codex asks before any MCP tool and approvals are off.

**Agents know their tasks.** Each session starts with the agent's open tasks in that project (status, priority, short description). When the list changes between messages, the next message carries a short update the chat doesn't show. Ask "what are your tasks?" or discuss one.

**Edit an agent's tasks** from its office panel (Tasks tab) or its page: **Edit** (title, description, status, priority, assignee), **Unassign** (the task stays in the project), **Delete**, **Start**.

## Notifications

You hear about what your agents do, wherever you are in the app:
- **What:** an agent replied, asked you to choose, finished a task (ready for review) or couldn't finish it, stopped with an error, messaged a teammate, the manager proposed a plan, or one of your workers is missing Claude Code, Codex or git.
- **Bell:** in the sidebar (and the mobile header), with the unread count. It opens the **Notifications** page (`/settings/notifications`), where you also choose what your machines show.
- **Notifications page:** every notification, newest first, 30 at a time (**Show older** for more). **All** or **Unread**; click one to open the chat, project or plan and mark it read, the check mark to mark one read without opening it, or **Mark all read**.
- **Pop-ups:** each new one shows as a toast with **Open**. None shows for the chat you're already looking at (except questions).
- **Desktop alerts:** **Turn on** on the Notifications page asks the browser for permission; then alerts show while Scraptron is in a background tab. On a Mac they carry the browser's icon (the Scraptron logo shows small at the side, and not at all in Safari). To have them come from Scraptron, with its logo, install it as an app: **Install Scraptron** in Chrome's or Edge's address bar (or menu → Cast, save and share → Install page as app), or **File → Add to Dock** in Safari.
- **On your machines:** your own workers show notifications as the system's own (macOS Notification Center, `notify-send` on Linux, a toast on Windows), even with Scraptron closed. Choose which kinds on **Settings → Notifications → On your machines** (by default: questions, finished or failed tasks, plans waiting, cards past their due date, caps reached); turn one machine off in its **Edit** dialog on Workers. `SCRAPTRON_NOTIFIER` on a worker names your own program instead (called with the title and the text).
- **Also told:** a card past its due date (its project's owner, once; a new date tells again), and a share's monthly cap reached (its person and the machine's owner, once a month).
- Opening a chat marks its notifications read.
- Each person gets only their own (the person who started that chat or task), pushed live over the event stream; `GET /api/notifications`, `POST /api/notifications/read` (`ids`, `all` or `session_id`).

## Landing page

A public page that shows what Scraptron does: a Next.js app in `landing/`, exported as a static site, apart from the app (`make landing`, or `cd landing && npm ci && npm run dev`, then <http://localhost:3000>; `npm run build` writes the site to `landing/out`, which any static host serves; scraptron.com is a private S3 bucket behind CloudFront, published with `scripts/deploy.sh landing`). Its settings are read when it is built. It has no link into the app itself: visitors ask for a demo or a private install instead. `SCRAPTRON_SITE_URL` is where the page itself is published, for its canonical link, share cards, `robots.txt` and `sitemap.xml` (default `http://localhost:3000`). For AI assistants and agent search it also serves `/llms.txt` (what Scraptron is and one line for every page and docs page, from the same list as the sitemap) and `/llms-full.txt` (every docs page as Markdown in one file), as described at llmstxt.org. Every public page has its own title, description, canonical address, share card and structured data (JSON-LD: the organization, the site and the software on the home page, breadcrumbs everywhere else, an article on docs pages), all from one list in `landing/lib/seo.ts`; the sitemap lists that list with when each page last changed. Google Analytics (`G-3LQ39JH28V`) loads only when that address is `https://scraptron.com`, or with `SCRAPTRON_GA_ID=G-…` set; anywhere else the page sends nothing. The app does the same: `web/public/analytics.js` loads the tag on `*.scraptron.com` only, and only a hosted server (`SCRAPTRON_PUBLIC_URL`) lets the page reach Google in its Content-Security-Policy, so a Scraptron you install and run yourself never talks to Google. Scrolling moves through the workflow in the app's own 3D workshop: the machines join, the crew takes its desks, the CEO Manager's plan goes on its board, task cards fly to the desks and the robots work, and branches rise into main. On the page you can:
- point at a robot to see who it is, and click it (or its name in the crew list) to make it wave;
- give the manager a goal (or pick one), untick tasks, and **Approve and start**: the plan goes on the board, its cards fly to those agents' desks, only they start working, and the sessions list shows it;
- review each approved task's diff: **Accept** (main flashes as it merges, the task shows Done) or **Send back** with a note (it shows Running again);
- try the board: **Import GitHub issues** (each once), **Ask the Product Owner** to turn them into stories with acceptance criteria, and drag cards between columns (or pick one and press a column's name); Running has a limit of two, and only reviewed work goes to Done;
- pick where a model runs (an account or Ollama on the worker) and what a project holds (git, a folder, no files) to see what each means, and preview a notification on your own machine;
- copy the one-line install for macOS and Linux, Windows, or the steps from the source.

With reduced motion the camera jumps from chapter to chapter and nothing animates. Without WebGL the page shows the orbital workshop illustration.

The home page also has a **Your tools** chapter (pick an app to see what `scraptron connect` changes in it), a note that the project is in early access, and, after the install, **Inside the app**: Scraptron in a browser window with tabs for running agents, approving plans, reviewing changes and your machines. The header and the footer link the other pages, each in one simple layout. On a phone, **Menu** opens a full-height sheet with the pages in two groups and an Install button; Escape or a link closes it.
- **How it works** (`/how-it-works`): the delivery flow (goal → plan → approval → queue → worker → agent session → review → merge) and the planning flow (issues → Product Owner → stories → backlog → Scrum Master → sprint → work → retrospective) as diagrams, coloured by who does each step (you, the agents, Scraptron and your machines). Click a step for what happens there, or **Play**; on a phone the steps are a list. A chart shows how the queue drains (under **When your machines are busy**): change the machines, sessions at once and approved tasks. The same page covers **Board and planning** and **Your tools** as short cards with copyable commands (`/board` and `/tools` lead there).
- **Security** and **Install** (`/security`, `/install`): what each part does, as a short manual with an index on the side and copyable commands.
- **Enterprise** (`/enterprise`): for organizations: what exists today (self-hosted server and workers, roles, review before merge, local models, security, backups), the services (private and air-gapped installs, support, custom adapters, training), what is on the roadmap (SSO, audit export, worker-enforced policies, an air-gapped bundle, LTS releases) and the licences. It ends with **Plan a private install**.
- **Self-hosted** (`/self-hosted`): the direction in [docs/APPROACH.md](docs/APPROACH.md): why run it inside your own network, the plan (an open core, marked as not a promise yet), and what organizations can ask for (private install, support, custom work, a commercial licence).
- The status page was taken down (old `/status` links go to the home page).
- **GitHub in the header** on every page: a link to the repository with its contributor count, read from GitHub's API when the site is built (the plain link when GitHub can't be reached then). On phones it shows the mark and the count beside Menu.
- **Docs** (`/docs`): the manual, with a sidebar by section, a search box, an index of each page's sections and previous/next links. Pages are Markdown files in `landing/content/docs/` (listed in `landing/lib/docs/pages.ts`), shown by the site's own renderer as React nodes, never HTML. The pages' screenshots come from real runs with real agents on a throwaway server and are made again with `make docs-shots` and `make docs-flows` ([scripts/docs-media/README.md](scripts/docs-media/README.md)); a missing file shows a labelled placeholder, and a test fails until every file a page names exists. Get started (what it is, install, first project, a second machine, more accounts), planning and review (CEO Manager, sprints, board, review), working with agents (chats, the office with importing agents, agent notes, notifications), agents' tools (skills and MCP servers, local models, using Scraptron from your own apps), running it for a team (hosting, people and roles, backups) and security (what runs where, signing in safely) so far; [docs/DOCS-SITE-PLAN.md](docs/DOCS-SITE-PLAN.md) has the rest.
- **Contact** (`/contact`, `?reason=install`, `demo` or `other` picks the reason; a demo when there is none, and older `support`, `licence` and `collaborate` links land on the nearest one): name, email, organization (optional), one of three reasons (private install or support, a demo, something else) and a message. The visitor's browser sends the form to the Scraptron server in `SCRAPTRON_CONTACT_API`, which emails it. Without that address, or when sending fails, the form opens the visitor's own email app with the message filled in, to `SCRAPTRON_CONTACT_EMAIL`. Without either, it still checks the message and shows it ready to copy.

## Finding things, long lists and who is working

- **Search** boxes (agents, projects, teams, people, the board, every dropdown, the office) filter as you type. Case and accents don't matter, and every word counts in any order: "fix login" finds "Login page fix". **Escape** or the **×** clears the box; when nothing matches, the page says so and offers **Clear search**.
- **Long lists** show a page at a time with **Show more** and "Showing X of Y"; activity loads older lines from the server.
- **Agent status:** each agent is **Working** (a chat is running), **Active** (a chat is open, waiting for your message) or **Inactive**. The Agents page shows it on every card, with what it works on, and filters by it; it changes live as chats start and end.
- **The floating agent:** a small 3D robot in the bottom-right corner of Projects, each project's page and Tasks. It shows whoever is working now, else an agent with a chat open, else the CEO Manager, and switches by itself. It types while working, looks around while waiting and dozes when idle; hover and it looks at you and waves. Click it for what it is doing, **Open chat**, **Keep showing** (pin it), or any other agent at work or with a chat open (all of them, with how many). It steps aside while you type, and **×** shrinks it to a small button. When more than one agent works, **everyone else at work** stands in a row beside it at the bottom of the page: click one to open its chat. Shrunk, the button says how many work.

## The office and chat

**Tasks in the office:**
- Name tags show each agent's open tasks, with a count and sticky notes on the desk. Screens scroll code while the agent works.
- Click a robot: its panel opens on **Tasks** (status, project, worker, **Start**), next to **Chat**.
- **Tasks** on the tool rail lists everyone's open work in this office, plus tasks with no agent.

**Laid out like a studio app:** the 3D view sits in the middle; around it:
- a slim top bar with the project and **Find an agent**;
- a **tool rail** on the left (hover a tool for its name): **Navigator**, **Tasks**, **Find an agent**, **Assign work**, and at the bottom the view switches **Show everyone else** (on a project) and **Sci-fi**;
- one **docked panel** beside the rail: **Navigator** lists every place (Solar system, Command deck with the manager, each team's room with its agents and their state, Lounge); click a place to fly there, a person to open them. **Tasks** shows the board. The office remembers which panel was open (on a phone it starts closed and floats over the view);
- the agent's panel (Tasks and Chat) docked on the right, so it no longer covers the view;
- a **status bar**: how many agents work, where you are looking, and how to move around.

**Assign work** (office tool rail, or a project page) goes step by step:
1. **Project.**
2. **Worker:** a machine you may use, or "let Scraptron pick".
3. **Tool:** Claude Code, Codex, Gemini CLI or Antigravity CLI; only those that worker has (and its share allows).
4. **Agent:** only agents on that tool; this project's first.
5. **Task:** a new one or an open one (the backlog too, for the project's managers; a story with subtasks isn't offered, start its subtasks). Then assign, or assign and start now. Starting a backlog task takes the manager role, as moving it out of the backlog on the board does.

The task remembers its worker. Starting it there fails with a clear reason (offline, full, no such tool, not allowed) instead of quietly using another machine.


- **New chat** is where the app opens: write what you need and pick, under the box, the **agent** (the CEO Manager first), the **project**, the **worker** (any that can run it, or one you choose; one that can't says why) and the **model** (the agent's own, one from the list, or any by name). The app remembers the agent and project you used last; worker and model start afresh each time.
- **One chat** has a page of its own (`/chat/<id>`), with its messages, queue, changes and merge. Its worker stays, because the agent's files are there; its model can change, from your next message. Links from notifications, tasks and the office open it, and old links to a chat on its agent's page still work.
- **Your chats** (sidebar): by project or by agent, with search in names, agents and projects. A green dot means working, a hollow one waiting for you, red failed. A chat's menu pins, renames or archives it: pins and the archive are yours alone, a name is everyone's. Reviews and chats agents start among themselves aren't listed.
![A project's Chats tab with its filters](landing/public/docs/shots/project-chats.webp)

![Settings, opened from the gear next to your name](landing/public/docs/shots/settings.webp)

- **Settings** (the gear next to your name, `/settings/…`): **You** (Account, Security, Notifications, Appearance), **Company** (Overview, Agents, Teams, Tools, Usage, People for admins) and **Machines** (Workers), with a menu of its own and **Back to chats**. Old addresses (`/agents`, `/workers`, `/account`, …) lead there. An agent's page has a **Chat** button and lists its chats.
- **On a phone:** the top bar has the menu, the page's or chat's name and **New chat**; the pickers and filters open as a sheet from the bottom.
- **Office** (sidebar, or **Enter office** on a project): an open orbital workshop, like the one on the landing page. Every team has a rug in its colour on the open deck, every agent a desk with a robot (its head shape comes from the agent's name). In front, the manager stands on a raised hexagon with a mint rim, before a board that lists what is being worked on now and by whom, then what is next. While an agent has a running session its eyes, screen, desk strip and floor ring glow mint, with a speech bubble when you look from close by; idle robots stay dim. Name tags show each agent's role under its name. Click a robot or its name tag to open that agent.
  - **Lounge:** agents that aren't working go to the lounge at the end of the row (a mint-edged rug with a coffee bar, a sofa, a café table and a ping pong table): two play ping pong, the rest have a coffee on the sofa or at the café table. When a chat starts they beam back to their desk. When the lounge is full, the rest rest at their desks.
  - **Find an agent** (top bar, or the rail's search tool): type a name, person name or role; Enter or a click flies to that agent and opens it. The manager can be found too. Each one shows Working, Active (a chat open and waiting) or Inactive, as on the Agents page.
  - **Moving around:** drag to turn, scroll to zoom, hold **Space** and drag to move the view like a hand, or glide with the arrow keys or WASD.
  - **Solar system:** every project is a planet; the home planet is everyone's office. **Solar system** in the Navigator zooms out to all of them: click a planet to travel there (the sky turns until that planet is behind the station, and the office shows that project's teams). Picking a project in the toolbar travels too.
  - **Sci-fi** (tool rail, on by default): Scraptron fighters chase each other around the station in pairs, one weaving and rolling to get away and the other on its tail, nose first with mint engine trails; a big Scraptron mothership (a warship with a command tower, wing engines and three engines at the stern) passes in front of the planet now and then, and rocks tumble past. Turn it off for a calm sky; the choice is remembered in this browser.
  - Click a robot to open its panel. Click the manager to chat with it right there; the panel shows how many plans wait for you and opens its chat, where you approve them.
- **Chat** (from the new chat, the office or an agent's **Chat** button): each new chat is a real Claude Code session on a worker, in its own git worktree of the project on branch `scraptron/<agent>/<id>`. Replies stream in. Follow-up messages go to the same live process (the session resumes after a restart, and the agent goes on through a short loss of connection). **Stop** ends the run; **Changes** shows the diff against where the session started.
- **Person names**: give each agent a name (Settings → Agents → Edit → Person name, or **Suggest**). Desks and chats show it, and the agent is told its name.
- **Workers**: this machine's worker (`scraptron worker`) starts with the server and reports whether Claude Code, Codex and git are installed.

Sessions run with the agent's permission mode. The default is **Accept edits**: chats run headless, so nobody can answer a permission prompt, and in **Ask** anything that would ask is refused (Claude Code can't write a file, Codex is read-only, Gemini CLI stalls, Antigravity CLI is refused what would ask). Agents made before this that were still on Ask moved to Accept edits, except the template's code reviewer, which asks on purpose. Clones and worktrees live in `~/.scraptron/workspaces/` (with **Worktrees in the project folder**, in the project's own `.claude/worktrees/`).

First steps in the app: under the new chat box, a new account sees a **First steps** checklist that ticks itself: connect a machine, install Claude Code, Codex, Gemini CLI or Antigravity CLI there, create or import agents, create a project (a git repository, a folder, or no files), start your first chat. It goes away once all five are done.

**Overview** (**Settings**) shows, for the projects you can see: cards for your projects (and how many are active), teams, agents and the agents working now, each opening its page; a bar of tasks by status (waiting, running, in review, done); and two charts of the last 14 days, agents' turns and tasks finished per day (hover a bar for its day, or read the table a screen reader gets).
1. **First steps → Import**, or **Settings → Agents → Import agents**: pick one of your own machines (a connected worker) and Claude Code or Codex. Scraptron reads that machine's `~/.claude/agents/*.md`, or Codex's custom agents (`~/.codex/agents/*.toml`, or `$CODEX_HOME/agents`) as agents that run on Codex (`description` becomes the role and "when to use", `developer_instructions` the instructions, `model` the model). They become your agents. Your own agent of the same name made in the app or imported from the other tool is left alone. Names are unique per person: friends may each have a `backend-dev`. When an agent or the manager names one that several share, the person's own wins; otherwise they're told the ids and ask again by id. Only your own machines are offered: a machine shared with you, or someone else's that you manage as an admin, isn't read. Without a machine of your own, the dialog says to connect a worker first.
2. **Settings → Teams → New team**: pick its members.
3. **Projects → New project**: set the repository (a git URL or a folder like `~/Documents/projects/myapp`) and add teams.
4. Add tasks on the project page or the **Tasks** board.

## Usage and caps

**Overview**'s header says how many tasks wait for you and how many agents are working right now; under it, your projects, teams and agents, each a link to its page.

**Usage** (**Settings**) opens with one sentence of totals, then shows your agents' turns and hours of agent time over the last 30 days, per day and by project, agent and machine (machines shared with you are marked), with the cost Claude Code reports for information (on a subscription it isn't a bill, and Codex reports none). Every turn is logged when it starts and when it ends, and the log stays when a chat is deleted.

**Caps on a share** (Settings → Workers → Share → change what someone may do): **Most turns a month** and **Most hours a month** (empty: no cap). When their turns or hours on your machine this calendar month reach a cap, a new turn (or chat) there is refused with how much they used and when it starts again; your own turns never count. A new share starts its caps afresh: turns under an earlier share that was taken away don't count. The share list and the Usage page show each share's use against its caps ("Others on your machines", and "Machines shared with you" for yours).

## Tests

```bash
make test
```

This runs the Rust unit tests, the API tests against a real Postgres (`sqlx::test` creates a fresh database per test), the worker tests (the real worker against the real server, with a stand-in for `claude` and connections that are cut), and the web tests (vitest + Testing Library on in-memory repositories). They run three at a time: `sqlx` gives all parallel tests 20 database connections together, and the worker tests would wait for one until they time out. The web app can also be typechecked on its own:

```bash
make check
```

For a full pass by hand through every action in the app, in a real browser with real agents and the test repository `bitcko/scraptron-e2e-demo`, follow [docs/E2E.md](docs/E2E.md).

## How it is built

**Server**: Rust, Axum and sqlx, in one binary `scraptron`: `scraptron serve` (API, UI and this Mac's worker), `scraptron worker` (runs agents on a machine), `scraptron mcp` (Scraptron's tools, for the agents and for your own apps), `scraptron connect` (puts them into your own apps), `scraptron backup` / `scraptron restore`, `scraptron reset-link`.

For coding agents working on Scraptron itself: start with [AGENTS.md](AGENTS.md) (Claude Code reads it through [CLAUDE.md](CLAUDE.md)), then [docs/CODEMAP.md](docs/CODEMAP.md). Step-by-step recipes are project skills in [.claude/skills/](.claude/skills/).
- `src/routes/`: the API, one file per resource.
- `src/models.rs`: rows and request bodies.
- `src/validate.rs`: input rules.
- `src/auth.rs`: the request guard.
- `src/import.rs`: the `~/.claude/agents` and `~/.codex/agents` readers (run on the worker, through `ReadAgents`).
- `src/access.rs`: who may see and do what.
- `src/scheduler.rs`: starts queued tasks.
- `src/worker/`: the worker (connection, agents, git, sandbox, self-update).
- `src/compat.rs`: the names from before the rename.
- `migrations/`: SQL migrations, applied on start.

**Web**: React, Vite and TypeScript in Clean Architecture + MVVM, the same layout as Hive's web app:

```
src/app/            routes: thin pages that render one feature screen
src/features/       one view-model hook per feature (use-*-view-model.ts) + presentational components
  shared/           useCommand (idle/running/success/error), useAction (toast + refresh), status badges, QueryState
  shell/            app shell (sidebar, Settings' menu, you)
  settings/         Appearance (the other pages of Settings are features of their own)
  chat-home/        a new chat (`/`) and one chat (`/chat/<id>`)
  history/          your chats in the sidebar: search, pin, rename, archive
src/composition/    container.remote.ts (the server's repositories), container.ts (in-memory ones, for tests and the demo), providers.tsx (DI, TanStack Query, i18n, toasts, confirm)
src/domain/         plain TypeScript: zod models, Result, AppError, repository interfaces, pure services (+ tests)
src/data/           http client, remote services (raw JSON), repositories (*.impl.ts remote, *.local.ts in-memory)
src/ui/             design system: atoms, molecules, organisms, theme, formatters, error-message bridge
src/i18n/messages/  en.json: every user-facing string (use-intl)
src/lib/routes.ts   route constants
```

The data flow is RemoteService → Repository (parses with zod, returns `Result`, never throws) → view-model (TanStack Query reads, `useCommand` writes) → component. `VITE_DATA_MODE=local npm run dev` runs the UI on the in-memory repositories, with no API.

Every screen but the new chat is lazy-loaded (`src/app/app.tsx`), so the first page loads only its code; while a screen's code or data loads it shows a skeleton in the shape of that page (`LoadingSkeleton` in `src/ui/molecules/skeleton.tsx`, through `QueryState`'s `skeleton`). On the landing page, the demo panels hold their space with a skeleton until their script fills them. When the app first opens, one loading screen (the mark with three moons around it, `src/ui/molecules/space-loader.tsx`) covers the sign-in check and the first page until it is ready, four seconds at most after the check (`FirstLoad` in `src/features/shared/first-load.tsx`); it stands still with reduced motion, and a fast load never shows it.

## Security

- **Local only:** the API and UI listen on `127.0.0.1` only, and Postgres on `127.0.0.1:5445`.
- **Sign-in:** passwords are hashed with Argon2id. A sign-in is an HttpOnly, SameSite=Strict cookie (30 days); only its SHA-256 is stored. Changing your password signs out your other browsers. Ten failed sign-ins per email or address within 15 minutes are refused for a while.
- **Access:** every API call checks the person's role on the project (viewer < editor < manager) or their worker share. Things they may not see answer "not found".
- **Agents and this machine's secrets:** agents run as you, so they could read any file you can. On macOS, Claude Code agents run in a system sandbox that keeps them (and the git the worker runs for them) from the local token, the server's key, the setup code, the worker's token and other chats' tokens. It can't be combined with Claude Code's own sandbox: when a project turns that on, set `SCRAPTRON_AGENT_SANDBOX=off`. Your own `~/.claude` settings (hooks, plugins, skills, instructions, sandbox) don't reach agents: Claude Code agents load only the project's settings and its CLAUDE.md, and get their MCP servers and skills from Scraptron's Tools page. Outside their worktree they may read only their project's workspace and its folder on this machine, never its `.env`, `.env.*`, `*.pem` or `*.key` files. It also keeps them from this server's `.env`, the port of a database on this machine and Docker, which could start programs outside it (`SCRAPTRON_AGENT_DOCKER=on` allows Docker). Scraptron's own programs don't keep secrets in the environment they were started with, which other programs could read. Codex can't run in that one (its own sandbox can't start inside another), so the worker gives Codex's sandbox the same rules: its commands can't read those files or the tools' extra accounts either (Codex with permission profiles; an older Codex is told nothing and the worker says so in its log). **On Linux and Windows there is no such guard: run the worker as a user of its own.** On Windows Scraptron's programs also can't hide what they were started with; the worker's settings stay in a folder only you can open.
- **Local token:** a random token is created at every start and written to `~/.scraptron/token` (mode 0600), for scripts on this Mac. It acts as the first admin for everyday work, but can't change accounts, sign-in, invites, roles, sharing, machines or the network: those need a signed-in browser.
- **Agents' tools:** each chat gets its own token (derived from a per-start secret and the chat's id), so its tools can only act as that chat's person. It works only during the chat's turns, and while that person may run agents on that machine.
- **Other websites:** on this Mac's listener, requests are refused when their `Host` is not `localhost:4780` / `127.0.0.1:4780` or their `Origin` is not the app's own. On the network listener, the `Origin` must match the `Host`. Cross-site writes are refused on both.
- **Page:** the built page has a strict Content-Security-Policy (scripts and connections to its own address only; a hosted server also allows Google Analytics' hosts) and cannot be framed.
- **Other machines:** off by default. The worker listener has no UI or API, only the worker socket (a worker token is required), the tools of agents running on those machines (`/api/pm/*`, with their chat's own token), the installer script and the `scraptron` binary (worker token required). It is plain HTTP, so use it on your own network or a VPN. Tokens are random, stored as SHA-256 hashes, shown once, and can be replaced or revoked. The installer passes the token to curl on stdin, not on its command line.
- **Input checks:** agent names cannot start with `-`; repositories must be `https://`, `ssh://`, `git@` or a folder path. Permission modes come from a fixed list, and `bypassPermissions` is not offered.

## Health

- **For a monitor:** `GET /api/health` (no sign-in) answers 200 with `database`, `workers_online` and `version` while the database answers, 503 when it doesn't.
- **For admins:** **Settings → People → Server health** shows the database, which machines are online and the latest server errors (when, the request's method and path, what failed). Secrets in paths (invite and reset links, long tokens) and query strings are taken out; bodies and headers are never kept. The newest 500 are kept; **Clear errors** forgets them.

## Backups

Nothing lives in a cloud, so keep your own copies:

- **In the app** (People, admins only): **Back up every day** into a folder on the server's machine (another disk, or a folder another machine of yours syncs), keeping the newest N; **Back up now** any time. The card shows the backups in the folder and how the last one went.
- **From the command line:** `scraptron backup --out FILE` writes one file with every table (no `pg_dump` needed) and the server's key files (`secret.key`, which opens the two-factor secrets, and the local `token`). It is written owner-only; keep it somewhere only you can read.
- **Restore:** stop the server, then `scraptron restore FILE --replace`. The database must be at the backup's version (start the same Scraptron once so its migrations run) and its user a superuser (the Docker one is). Without `--replace` it refuses a database that already has accounts.
- Not in a backup: the workers' clones, worktrees and folder snapshots (your code is in git; a project's folder is on its machine).

## Configuration

| Variable | Default |
| --- | --- |
| `DATABASE_URL` | unset: Scraptron's own Postgres in `~/.scraptron/postgres` (`.env.example` sets `postgres://scraptron:scraptron@127.0.0.1:5445/scraptron` for running from source) |
| `SCRAPTRON_PORT` | `4780` |
| `SCRAPTRON_HOME` | `~/.scraptron`, or an existing `~/.hq` (token, key, MCP configs) |
| `SCRAPTRON_WORKSPACES` | `~/.scraptron/workspaces`, or in an existing `~/.hq` (clones and worktrees of this machine's worker) |
| `SCRAPTRON_WEB_DIR` | `web/dist` when built |
| `SCRAPTRON_PUBLIC_URL` | unset; set it to run hosted (e.g. `https://scraptron.example.com`) |
| `SCRAPTRON_BIND` | `127.0.0.1` (`0.0.0.0` only with `SCRAPTRON_PUBLIC_URL`, behind a proxy) |
| `SCRAPTRON_WORKER_BINARIES` | `dist/workers` (`scraptron-<uname -s>-<uname -m>` files for workers) |
| `SCRAPTRON_RECONNECT_GRACE_SECS` | `120` (how long a worker may be away before its turns end; set it on the server and the workers alike) |
| `SCRAPTRON_CLEAN_DAYS` | `14` (days before an unused, merged worktree is removed; `0` keeps all) |
| `SCRAPTRON_AGENT_SANDBOX` | unset; `off` runs agents without the system sandbox (macOS workers) |
| `SCRAPTRON_AGENT_DOCKER` | unset; `on` lets agents use Docker (macOS workers) |
| `SCRAPTRON_HEARTBEAT_SECS` | `20` (worker ping interval; silent for 3× means gone) |
| `SCRAPTRON_OLLAMA_URL` | `http://127.0.0.1:11434`, or Ollama's own `OLLAMA_HOST` (where a worker finds Ollama) |
| `SCRAPTRON_LMSTUDIO_URL` | `http://127.0.0.1:1234` (where a worker finds LM Studio's server) |
| `SCRAPTRON_PG_BIN` | unset; the folder with `initdb`, `pg_ctl` and `postgres` for Scraptron's own database (found on the PATH and in the usual places otherwise) |
| `SCRAPTRON_NOTIFIER` | unset; on a worker, a program that shows notifications instead of the system's (called with the title and the text) |
| `SCRAPTRON_IDLE_SECS` | unset; on a worker, overrides its **Close idle agents after** setting in seconds (`0` keeps agents open) |

## Known limits

- **Linux and Windows have no sandbox** for agents: run the worker as a user of its own.
- **Codex** runs outside the macOS sandbox (it brings its own; network only in Auto, on Linux and Windows workers other than the server's machine).
- **Agents' tools for apps and phones** were tried on a Mac only, not on Linux or Windows, and Gemini CLI only with a stand-in. Installing an app on an Android emulator wasn't tried.
- **Tool accounts:** a sign-in cut short by a worker restart stays *Signing in* until you press **Sign in again**. On Linux and Windows agents aren't kept out of other accounts' folders (run the worker as a user of its own there).
- The macOS sandbox keeps agents from what it names: this server's secrets, program, settings and database, and Docker. It doesn't keep them from your other files and programs.
- A step too big to send (over 12 MB) is left out of the chat.
- An agent's child that puts itself into a session of its own can outlive it.
- Worktrees of squash-merged branches count as unmerged, so they stay.

Not tried yet: a real Windows PC, a Linux machine outside Docker, and a second physical machine since the latest changes.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how a change gets in (fork, pull request, a one-time [CLA](CLA.md), the checks run on your machine, review by a maintainer), [SECURITY.md](SECURITY.md) how to report a vulnerability privately, and [AGENTS.md](AGENTS.md) the project's rules, for people and coding agents alike.

## Licence

The server and web app are under [AGPL-3.0-only](LICENSE); the worker, the agent tools, the protocol, the installers and the landing page under [Apache-2.0](LICENSE-APACHE). [LICENSING.md](LICENSING.md) lists which files are under which licence and what that means, and how to ask for a commercial licence.
