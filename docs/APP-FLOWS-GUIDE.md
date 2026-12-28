# Scraptron for beginners: every flow, step by step

This guide explains how Scraptron works in plain words. You don't need to know Rust, React or databases to read it. Each part has a short "in the code" line at the end, so developers know where to look.

For more detail later: [CODEMAP.md](CODEMAP.md) (how the code does it), [../README.md](../README.md) (every feature) and [HOSTING.md](HOSTING.md) (running it in the cloud).

---

## 1. The big idea

Scraptron lets **one person run a small company of AI agents**.

- **You are the CEO.** You make projects, put agents on teams and give them work.
- **The agents are real AI coding tools** (Claude Code, Codex, Gemini CLI, Antigravity CLI, or a local model). Each one works on a real computer, in its own copy of your code.
- **A CEO Manager** (also an AI) can plan the work for you. You approve the plan, the agents do the work, and you check the result before anything is merged.
- **A 3D office** shows your agents as little robots at their desks, so you can see who is working.

### The four main parts

```
 ┌───────────────┐        ┌─────────────────────┐        ┌──────────────┐
 │  Your browser │ ─────▶ │  Scraptron server   │ ─────▶ │  Database    │
 │  (the web app)│ ◀───── │  (scraptron serve)  │ ◀───── │  (Postgres)  │
 └───────────────┘        └─────────────────────┘        └──────────────┘
                                  ▲      │
                                  │      ▼
                          ┌─────────────────────┐
                          │  Worker (a machine) │  runs the AI agents
                          │  (scraptron worker) │  Claude Code / Codex / Gemini …
                          └─────────────────────┘
```

1. **Web app:** the screens you click on, in your browser.
2. **Server:** the brain. It checks who you are, saves everything and sends jobs to workers.
3. **Database:** where everything is stored (projects, chats, tasks, people).
4. **Worker:** a computer that actually runs the AI agents. Your own Mac is the first worker. You can add more machines (Linux, Windows, another Mac).

All four parts are one program called `scraptron`. It has different modes (`serve`, `worker`, `mcp`, …).

---

## 2. Words you will see

| Word | What it means |
| --- | --- |
| **CEO** | You, the person using Scraptron. |
| **Project** | One piece of work: a code repository, or just a folder (designs, documents). |
| **Agent** | An AI helper with a name, a role ("Backend developer") and a tool (Claude Code, Codex…). |
| **Team** | A group of agents. In the office, each team has its own rug. |
| **Worker** | A computer that runs agents. |
| **Chat (session)** | One conversation with an agent. Behind it is a real process of the agent's tool. |
| **Turn** | One round: you send a message, the agent works and answers. |
| **Worktree / branch** | A private copy of the code for one chat, so agents don't step on each other. Branch name: `scraptron/<agent>/<number>`. |
| **Task** | A piece of work on the board, given to one agent. |
| **Plan** | A list of tasks the CEO Manager suggests. It waits for your OK. |
| **CEO Manager** | Your AI project manager. It plans and directs, but cannot touch files. |
| **Product Owner** | An AI that turns your feature ideas into user stories. |
| **Scrum Master** | An AI that plans sprints and runs retrospectives. |
| **Reviewer** | An agent that checks finished work before you do. |
| **MCP** | A standard way to give AI tools extra "buttons". Scraptron gives its agents tools like "propose a plan" or "ask a teammate" this way. |
| **Notes (memory)** | Things agents remember between chats. |

---

## 3. The flows, by group

### Group A: Getting in (accounts and sign-in)

**A1. Installing**
1. You run one install command (`scripts/install.sh` on Mac/Linux, `install.ps1` on Windows).
2. It downloads `scraptron`, and installs Postgres when the machine has none. Scraptron keeps its own database, so you don't need to set one up.
3. It starts Scraptron at `http://localhost:4780`. Later you start it with `scraptron serve`.

**A2. The first account (owner)**
1. The first time you open the app, it asks you to create the **owner account** (email, name, password of 10+ characters).
2. You become the first admin. This can only be done from the same computer, so nobody else can grab it.
3. On a cloud server, you also need a **setup code** printed in the server's log.

**A3. Signing in**
1. You type your email and password.
2. If two-factor sign-in is on, you also type the 6-digit code from your phone app.
3. The server gives your browser a cookie. The cookie proves who you are on every click after that.

**A4. Forgot password**
1. Click "Forgot your password?".
2. On a cloud server with email on, you get a link by email (valid for one hour).
3. Without email, an admin makes the link for you in **Settings → People**.
4. Locked out completely? The owner can run `scraptron reset-link you@example.com` on the server.

**A5. Inviting people**
1. You make an invite link (it works once and lasts 7 days).
2. The other person opens it, makes their account, and gets the role you chose:
   - **viewer:** can look;
   - **editor:** can also chat with agents and add tasks;
   - **manager:** can also approve plans and change the project.
3. You can invite someone to **one project**, to **a machine**, or to **your whole workspace** (all your projects). People who have an account can be added to a team.

**A6. Demo accounts (cloud server only)**
1. A visitor fills the contact form on the website.
2. An admin clicks "make demo account".
3. The visitor gets an email with a link to set their password. The account closes on its own after a few days.

*In the code:* `src/routes/account.rs`, `security.rs`, `workspace.rs`, `demo_requests.rs`, `src/auth.rs`, `src/totp.rs`, `src/mail.rs`.

---

### Group B: Setting up your company (projects, teams, agents)

**B1. Making a project**
1. Click **New project**. Pick a starting template: Software, Design, Writing, Research, Marketing or Blank.
2. Choose **where the work lives**:
   - **A git repository** (for code), with a URL or a folder on your machine;
   - **A folder on my machine** (no git, for designs or documents);
   - **A new empty folder** that Scraptron makes for you.
3. Scraptron checks the repository really exists before saving.
4. The template suggests agents (for example "developer" and "code reviewer"). Keep the ones you want.

**B2. Making agents**
1. Go to **Settings → Agents → New agent**. Give it a name, a role, a tool (Claude Code, Codex, Gemini CLI…) and a model.
2. Or **import** agents you already have in `~/.claude/agents` or `~/.codex/agents`.
3. Give it a person name and an avatar if you like ("Sara").

**B3. Making teams**
1. Go to **Settings → Teams → New team**, name it, add agents.
2. Put the team on a project. Now all its agents can work there.

**B4. Tools for agents (MCP servers and skills)**
1. In **Settings → Tools** you add your own MCP servers (extra tools) and skills (written instructions).
2. You choose who gets them: one agent, a team, or a project.
3. Secret keys are stored locked (encrypted) and never shown again.

*In the code:* `src/routes/projects.rs`, `agents.rs`, `teams.rs`, `mcp_servers.rs`, `skills.rs`, `src/import.rs`.

---

### Group C: Machines that run agents (workers)

**C1. Your own Mac**
- When you run `scraptron serve`, a worker starts on the same Mac. Nothing to set up.

**C2. Adding another machine**
1. **Settings → Workers → Other machines → Turn on.** This opens a second, limited door (port 4781) only for workers.
2. **Add a machine.** You get a one-time token and an install line to paste on the other computer.
3. The other computer downloads `scraptron`, starts `scraptron worker` and connects to your server.
4. The worker tells the server which AI tools it has (Claude Code, Codex, git…). If something is missing, you get a note with the command to install it.

**C3. Staying connected**
1. The worker and server talk over a **WebSocket** (a phone line that stays open).
2. Every 20 seconds they say "still here" (a heartbeat).
3. If the line drops, the worker has 2 minutes to come back. Its agents keep working and what they said is sent again when it reconnects. Nothing is lost.
4. If it doesn't come back, its agents are stopped, so nothing runs that nobody can see.

**C4. Picking which machine runs a chat**
1. It must be online and have the agent's tool installed.
2. It must have room (fewer chats running than its limit).
3. First choice: the project's preferred machine. Then this Mac. Then the least busy one.

**C5. Updating itself**
1. You put a newer `scraptron` on the server.
2. Workers notice within 30 seconds and download it.
3. They wait for a quiet moment (no agent mid-answer), restart, and carry on. Open chats continue on the next message.

**C6. Sharing a machine**
1. **Settings → Workers → Share** lets another person run their agents on your machine.
2. You set limits: which tools, which projects, how many chats at once, whether git is allowed, and monthly caps on turns or hours.

**C7. More than one login for a tool (work and personal)**
1. On a worker, click **Sign in with another account**, pick the tool and a name.
2. The tool's own sign-in runs on that machine.
3. A project can then pick which account its agents use.

**C8. Sleeping agents**
- An open chat keeps a process alive. After 30 idle minutes (you can change it) the worker closes it to free memory. Your next message wakes it up with the same conversation.

*In the code:* `src/worker/` (all of it), `src/routes/workers.rs`, `accounts.rs`, `src/hub.rs`, `src/protocol.rs`, `src/network.rs`.

---

### Group D: Chatting with an agent (the most important flow)

This is what happens when you send a message to an agent.

```
You type ──▶ Server saves it ──▶ picks a worker ──▶ Worker starts the AI tool
                                                          │
 Browser shows text  ◀── Server saves + forwards ◀── AI streams its answer
```

**D1. Starting a chat**
1. The app opens on a new chat. Pick the **agent**, the **project**, the **worker** and the **model** under the box, and type a message. (**Chat** on an agent's page, a project's **Chats** tab and the office start one too.)
2. If you left the worker on **Any worker**, the server picks one (see C4). If you picked one, the chat runs there, or you are told why it can't.
3. The server builds a **brief** for the agent: its instructions, its open tasks, and its notes from earlier chats.
4. The server tells the worker: "run this agent with this message".

**D2. On the worker**
1. It makes a private copy of the code (a **worktree** on its own branch).
2. It starts the AI tool (for example `claude -p …` or `codex app-server`).
3. It hands the tool Scraptron's own tools (through `scraptron mcp`) with a secret key that works only for this chat.

**D3. Watching the answer arrive**
1. The AI tool streams its answer word by word.
2. The worker sends each piece to the server.
3. The server saves it and pushes it to your browser right away (using **SSE**, a one-way live feed).
4. You see the text appear, plus each **step** (file read, command run, edit), a **to-do list**, and **question cards** if the agent needs you to choose.

**D4. When the turn ends**
1. The worker says "done" (or "failed", or "stopped").
2. You get a notification: "Sara replied".
3. The server then does the follow-up work in order:
   - delivers answers to any agent that was waiting for this one;
   - sends the messages you typed while the agent was busy;
   - updates the task (moves it to **Review** or **Failed**);
   - tells the CEO Manager;
   - starts queued tasks if a machine now has room.

**D5. Sending more messages**
- If the agent is still working, your new message waits in a **queue** and goes at the end of the turn.
- If it is free, it continues the same conversation.
- If its tasks or notes changed meanwhile, the next message starts with a short "[Scraptron update …]" so the agent knows.

**D6. Finding a chat again**
- **Your chats** are in the sidebar, by project or by agent, with a search. A chat's menu pins, renames or archives it.
- **Everyone's chats** in a project are on its **Chats** tab, with filters by agent, person, worker and status.
- The worker of a chat stays the same (the agent's files are there). Its model can change, from your next message.

**D7. Extras in a chat**
- **Attach files** (PDF, Word, Excel, images, text). Agents can read them.
- **Talk instead of typing:** the mic button. Speech goes to your own machine (whisper) or your browser's speech service.
- **Hear replies:** the speaker button reads answers aloud.
- **See changes:** the **Changes** button shows what files the agent changed.
- **Projects without git:** every turn is saved first, so **Undo the last turn** can put the folder back.

*In the code:* `src/routes/sessions.rs`, `src/routes/workers.rs` (`handle`, `events`), `src/routes/manager.rs` (`on_session_settled`), `src/worker/sessions.rs`, `claude.rs`, `codex.rs`, `gemini.rs`, `src/routes/chats.rs`, `web/src/features/chat/`, `chat-home/`, `history/`.

---

### Group E: Planning work with the CEO Manager

**E1. Asking for work**
1. Open **CEO Manager** and say what you want: "Build sign-up and login for MyApp."
2. The manager looks at your company: projects, teams, agents, open tasks.
3. It may ask you a question first (a card with options).

**E2. The plan**
1. The manager calls its `propose_plan` tool. A **plan** appears right in the chat: a list of tasks, each with an agent. **Plans**, at the top, lists all that waits from every chat.
2. It plans **by feature** (one task = one thing a user can do, built fully), not by layers of code.
3. You can untick tasks, change agents, then **Approve and start** or **Reject**.
4. A setting can let plans start without asking (all, or only the recommended tasks).

**E3. Running the plan**
1. Each approved task becomes a chat with its agent (see Group D). The task card moves to **Running**.
2. If no machine has room, the task waits as **Queued** and starts on its own later.
3. A task can wait for another one ("review after the build") and starts when that one is done.

**E4. Reporting back**
1. When a task's chat ends, the task goes to **Review** and the manager gets an update.
2. The manager checks the result against the brief. It can:
   - send the work back with notes (`request_changes`);
   - add a follow-up task to the same plan (`add_to_plan`);
   - tell you in the chat what was done.

**E5. Big changes need your OK**
- Some manager actions always wait for you: hiring an agent, deleting an agent or team, adding an MCP server, archiving a project, changing a project's repository, writing a GitHub issue.
- Smaller ones happen at once: making a team, renaming, moving agents between teams.

**E6. What the manager cannot do**
- It cannot edit files or run commands. It only has Scraptron's tools. Each person has their own manager, and nobody else can see it.

*In the code:* `src/routes/manager.rs`, `manager_org.rs`, `manager_work.rs`, `manager_watch.rs`, `src/mcp.rs`, `web/src/features/manager/`.

---

### Group F: The board (tasks)

**F1. Kanban board**
- Columns: **Backlog → Proposed → To do → Queued → Running → Review → Done** (plus Failed and Rejected).
  - **Proposed:** the manager suggested it, waiting for your OK.
  - **Queued:** approved, waiting for a machine with room.
- Drag a card to move it. Moving it means something real:
  - onto **Running** starts the task (or queues it);
  - **Review → Done** accepts it;
  - **Review → Running** sends it back with your notes.

**F2. Kinds of tasks**
- **Epic** (a big goal) → **Story** (one thing a user can do) → **Subtask** (one step).
- Tasks can have "done when" rules, points, labels, a due date (with a time, if you want one) and a priority.
- Click a task's description or "done when" to edit it in place, with formatting.

**F3. Limits and filters**
- A project can limit how many cards sit in Running or Review.
- Filter by agent, label, priority, or search. The filter stays in the page address, so you can bookmark it.

*In the code:* `src/routes/tasks.rs`, `src/scheduler.rs`, `web/src/features/tasks/`.

---

### Group G: Agile helpers (Product Owner, Scrum Master, GitHub)

**G1. Product Owner: from idea to stories**
1. On a project page, open **Planning** and click **Describe a feature**.
2. The Product Owner reads the project and asks up to three questions.
3. It proposes **user stories** with "done when" rules, points and steps.
4. You tick what you want and click **Add to the backlog**. Nothing starts yet.

**G2. Scrum Master: sprints**
1. Click **Plan a sprint**. The Scrum Master looks at the backlog and the team.
2. It proposes a sprint: a name, a goal, dates, which items and who does each.
3. You click **Start the sprint**. Items move to **To do**.

**G3. Retrospective**
1. When a sprint closes, the Scrum Master asks each agent: what went well, what got in the way, what to change.
2. It writes a report, suggests new stories, and can suggest the next sprint.

**G4. Schedules**
- A task that is added every day or week, or a daily **stand-up summary** sent to you as a notification.

**G5. GitHub issues**
- **Import:** your machine lists the repo's issues with your own `gh` login. Bring them in as tasks, or let the Product Owner turn them into stories.
- **Write:** open a new GitHub issue from Scraptron (also by the manager, after your OK).
- **Update:** when a task from an issue is accepted, Scraptron comments on the issue with the pull request link.

*In the code:* `src/routes/product_owner.rs`, `scrum.rs`, `retro.rs`, `issues.rs`.

---

### Group H: Checking work (review, merge, pull request)

1. A finished task waits in **Review**.
2. If the project has a **reviewer agent**, it looks first and says "accept" or "changes needed". After 3 send-backs, it's your call.
3. You open the task and either:
   - **Accept** it (and tick **Also merge its branch into main** for code), or
   - write what to change and **Send back**. The same agent continues in the same chat.
4. If the agent left changes uncommitted, **Commit changes** saves them with you as the author.
5. From a chat you can also **Merge** the branch or open a **Pull request** on GitHub.

*In the code:* `src/routes/review.rs`, `sessions.rs` (merge, pull request), `src/worker/git.rs`.

---

### Group I: Agents working together

**I1. Asking a teammate**
1. An agent calls its `ask_agent` tool: "Rita, can you check the API?".
2. The message goes into Rita's chat on that project (or starts one).
3. If Rita is busy, the message waits in her **inbox**.
4. When Rita's turn ends, her answer goes back to the agent who asked.
5. Limits stop loops: at most 3 hand-offs in a chain and 5 asks per turn.

**I2. Memory (notes)**
- Agents save notes with `remember` and read them with `recall`.
- Notes can be per agent per project, shared by the team on a project, or (for the manager) about you.
- The newest notes go into every new chat, so agents don't start from zero.

*In the code:* `src/routes/team.rs`, `memory.rs`, `src/memory.rs`.

---

### Group J: Live updates and notifications

**J1. Live updates**
- Your browser keeps one live feed open to the server (`/api/events`, SSE).
- When something changes (a new message, a task moves, a worker goes offline), the server pushes it, and the screen refreshes that part.
- You only get events for things you are allowed to see.

**J2. Notifications**
- Kinds: an agent replied, asked you something, finished or failed a task, the manager proposed a plan, a worker is missing a tool, and more.
- You see them as: the bell in the sidebar, a pop-up toast, a browser desktop alert, and (if you turn it on) a real system notification on your own machines even with the app closed.

*In the code:* `src/notify.rs`, `src/routes/notifications.rs`, `web/src/features/shared/live.tsx`, `src/worker/notifier.rs`.

---

### Group K: The 3D office

1. Open **Office** from the sidebar or from a project.
2. Each team has a rug in its colour. Each agent has a desk with a robot.
3. Working agents move and glow. Click a robot to open its chat or its tasks.
4. A small robot in the corner of the Projects and Tasks pages shows who is working now.

*In the code:* `web/src/features/office/` (three.js). The landing page reuses the same 3D scene.

---

### Group L: Using Scraptron from other apps

1. In **Settings → Security → Access tokens**, press **Make token** and copy it. Then run `scraptron connect <app>` on the machine with the app (Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code).
2. It asks for the token once, shows what it will change, and adds Scraptron's tools to that app.
3. Now, from that app, you can list tasks, add tasks, read chats, message agents, ask the manager and approve plans.
4. The token is kept in a file only you can read. It never goes inside the app's settings.

*In the code:* `src/connect.rs`, `src/person_mcp.rs`, `src/routes/access_tokens.rs`, `mcp_http.rs`.

---

### Group M: Looking after the system

- **Usage** (Settings): turns and hours of agent time per day, project, agent and machine (last 30 days), plus the cost Claude Code reports.
- **Health:** `GET /api/health` for a monitor; **Settings → People → Server health** for admins (database, machines online, recent errors).
- **Backups:** **Back up every day** in the app, or `scraptron backup --out FILE`. Restore with `scraptron restore FILE --replace`.
- **Activity log:** every change (who did what, before and after).

*In the code:* `src/routes/usage.rs`, `health.rs`, `backups.rs`, `activity.rs`, `src/backup.rs`.

---

### Group N: Safety, in plain words

- **Only you see your stuff.** Every request checks your role. Things you may not see answer "not found", so they don't even show they exist.
- **Admins manage accounts and machines, not your work.** An admin can't read your chats unless you invite them.
- **Passwords and tokens are never stored as-is.** Passwords are hashed (Argon2id), tokens hashed (SHA-256), secrets encrypted.
- **Secrets never go on a command line or in a link**, where other programs or logs could see them.
- **Agents' output is treated as untrusted.** The web app shows it safely, and web images load only when you click.
- **Agents are fenced in.** On macOS a sandbox stops them reading the server's secret files. Each chat's tools work only for that chat's person.
- **Other websites can't talk to your local Scraptron** (checked on every request).
- **Risky AI settings are not offered.** For example, "bypass all permissions" can't be chosen.

*In the code:* `src/auth.rs`, `src/access.rs`, `src/validate.rs`, `src/worker/guard.rs`, `web/src/ui/markdown.tsx`.

---

## 4. Tech stack (what it is built with)

### Server and worker (the back end)

| Thing | What it is | What Scraptron uses it for |
| --- | --- | --- |
| **Rust** | A fast, safe programming language | The whole server, worker and command-line tool |
| **Axum** | A Rust web framework | The API (`/api/...`), live feed and WebSocket |
| **Tokio** | Rust's engine for doing many things at once | Handling many chats and workers together |
| **sqlx** | Rust library to talk to the database | Reading and writing Postgres |
| **tokio-tungstenite** | WebSocket library | The always-open line between server and workers |
| **clap** | Command-line parser | `scraptron serve / worker / mcp / connect / backup …` |
| **argon2, sha2, chacha20poly1305, hmac** | Security libraries | Hashing passwords and tokens, encrypting secrets, 2FA codes |
| **ureq** | Small HTTP client | Calling Amazon SES (email) and reCAPTCHA |
| **pdf-extract, zip** | File readers | Reading text out of PDF, Word, Excel and PowerPoint files people attach |
| **tracing** | Logging | Server logs |

### Database

| Thing | What it is | What Scraptron uses it for |
| --- | --- | --- |
| **PostgreSQL 17** | A database | Stores everything. Runs in Docker during development (port 5445), or Scraptron starts its own copy (`src/pg.rs`) |
| **Migrations** | Numbered SQL files in `migrations/` | Changes to the database shape, applied in order at start |

### Web app (the front end)

| Thing | What it is | What Scraptron uses it for |
| --- | --- | --- |
| **React 19** | UI library | Every screen |
| **TypeScript** | JavaScript with types | Safer front-end code |
| **Vite** | Build tool and dev server | Fast reloads in development, the final build |
| **Tailwind CSS 4** | Styling with small class names | Look and feel, light and dark themes |
| **TanStack Query** | Data fetching and caching | Loading data and refreshing it after changes |
| **react-router** | Page routing | Moving between pages |
| **react-hook-form + zod** | Forms and data checking | Forms with clear error messages; checking data from the server |
| **use-intl** | Text translations | All visible words live in `en.json` |
| **Radix Dialog, sonner** | UI pieces | Pop-up dialogs and toast messages |
| **@dnd-kit** | Drag and drop | Moving cards on the board |
| **three.js** | 3D graphics | The 3D office and robots |
| **lucide-react** | Icons | Icons everywhere |

The web code follows **Clean Architecture + MVVM**: data models → repositories (talk to the server) → view models (screen logic) → components (what you see). This keeps each part simple and easy to test.

### Landing page (the public website)

| Thing | What it is | What Scraptron uses it for |
| --- | --- | --- |
| **Next.js** | React framework | The public website and docs (`landing/`), exported as a static site |
| **three.js** | 3D graphics | Reuses the office scene from the web app |

### AI tools the agents run on

| Tool | How Scraptron talks to it |
| --- | --- |
| **Claude Code** | `claude -p` with a live JSON stream |
| **Codex** | `codex app-server` (JSON-RPC, messages back and forth) |
| **Gemini CLI** | `gemini -o stream-json`, one run per turn |
| **Antigravity CLI** | Its own CLI (not used for the manager, product owner or scrum master) |
| **Local models (Ollama, LM Studio)** | Claude Code or Codex pointed at a model on your own machine. Nothing leaves the machine |
| **MCP (`scraptron mcp`)** | Scraptron's own tools, given to every agent |

### Testing and code quality

| Thing | What it does |
| --- | --- |
| `cargo test` | Rust unit tests and API tests on a real Postgres (`tests/api.rs`, `tests/worker.rs`) |
| `cargo clippy` | Rust linter (no warnings allowed) |
| **Vitest + Testing Library + jsdom** | Web tests, run on fake in-memory data |
| **oxlint** | Web linter (no warnings allowed) |
| `make check` / `make test` | Run all of the above |

---

## 5. Outside services (what Scraptron connects to)

Most of Scraptron runs only on your own machines. These are the outside things it can use. Most are optional.

| Service | Needed? | What for |
| --- | --- | --- |
| **Anthropic (Claude Code)** | One AI tool is needed | Runs Claude agents with your own Claude login |
| **OpenAI (Codex)** | Optional | Runs Codex agents with your own login |
| **Google (Gemini CLI, Antigravity CLI)** | Optional | Runs Gemini or Antigravity agents |
| **Ollama / LM Studio** | Optional | Local models, no internet needed |
| **git** | Needed for code projects | Worktrees, branches, commits, merges |
| **GitHub (`gh` CLI)** | Optional | Pull requests, importing and writing issues. Uses your own `gh` login on your machine |
| **whisper.cpp / OpenAI whisper** | Optional | Speech to text on your own machine |
| **Browser speech** (Google in Chrome, Apple in Safari) | Optional fallback | Speech to text when no machine has whisper |
| **Docker** | For development and cloud | Runs Postgres in development, and the whole server in the cloud |
| **Tailscale or another VPN** | Optional | A safe way to connect workers on other networks |

### Only when hosted in the cloud (AWS)

The hosted version (see [HOSTING.md](HOSTING.md) and `deploy/terraform/`) uses:

| AWS service | What for |
| --- | --- |
| **Lightsail** (one small `micro_3_0` server) | Runs Postgres, `scraptron` and Caddy in Docker, with a fixed address, a firewall (only ports 80 and 443 open) and daily snapshots |
| **Systems Manager (Session Manager)** | Logging in to the server without SSH keys |
| **ECR** | Stores the server's Docker image |
| **Amazon SES** | Sends emails (invites, password resets, demo accounts) and receives the contact inbox |
| **Lambda** | Forwards emails that arrive at the contact address to your own inbox |
| **S3** | Stores the static landing website (and incoming mail) |
| **CloudFront + ACM** | Serves the landing website fast, over HTTPS |
| **CloudWatch Logs** | The email Lambda's logs |
| **IAM** | Permissions for the server and the Lambda |

Other web services on the hosted website:

| Service | What for |
| --- | --- |
| **Caddy** | Gets HTTPS certificates automatically and passes traffic to `scraptron` |
| **Google reCAPTCHA v3** | Keeps bots out of the contact form (optional) |
| **Google Analytics** | Visitor counts on the public website (optional) |
| **GitHub API** | Shows the contributor count on the website header |

---

## 6. Where to go next

- **Run it:** `make db` then `make dev`, and open `http://localhost:5173`.
- **Code map:** [CODEMAP.md](CODEMAP.md) (how each flow works in the code).
- **Folder guides:** [../src/AGENTS.md](../src/AGENTS.md) (server and worker), [../web/AGENTS.md](../web/AGENTS.md) (web app).
- **All features:** [../README.md](../README.md).
- **Cloud hosting:** [HOSTING.md](HOSTING.md).
