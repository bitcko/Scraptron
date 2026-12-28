# Chat-first Scraptron: design

Status: approved by the owner on 2026-12-28. Step 1 (server) is built on `feat/chat-server`.
Sketches: https://claude.ai/artifact/2ybhPxnUGTwC2jtXSqCUkb (six screens; the pickers on screen 1 and the Project / Agent switch work).

Marks used below: **[owner]** the owner asked for it or chose it. **[call]** proposed here; approving this document approves it.

## 1. What and why

Scraptron opens on a chat, the way the Claude app does. You pick who works (an agent or the CEO Manager), on what (project), where (worker) and with which model, then type. Your past chats are in the sidebar, by project or by agent. Everything you only set up now and then moves into Settings. **[owner]**

Today a chat is a card inside an agent's page, the CEO Manager has a separate page, past chats sit in a dropdown for one agent and project at a time, and the menu has up to 13 links.

### Goals

- From opening the app to a running chat: type and press Enter, with the last agent and project already picked.
- One chat screen for every agent and the CEO Manager.
- Any past chat found from the sidebar, without knowing which agent page it is on.
- Worker and model picked in the chat box.
- Every existing link (bookmarks, notifications, emails) still lands in the right place.

### Not in this work

- Searching inside messages (titles, agents and projects only), deleting chats, folders for chats, sharing a chat by link.
- Moving a running chat to another machine or another tool.
- Choosing the permission mode in the chat box. It stays on the agent.
- New looks: colours, fonts and components stay as they are.
- Changes to the board, the office, planning, or how agents run.

### It fails if

- there are two places to chat with the same agent that behave differently;
- a person picks a worker or model and the chat silently runs on another;
- someone sees a chat, worker or project they couldn't see before.

## 2. Approaches

1. **New shell around the existing chat parts. Chosen by the owner.** Messages, files, voice, queue, changes and merge are reused. Navigation, the chat box and the history are new.
2. A Chat page beside today's pages. Less risk, but two ways to chat and a longer menu.
3. A separate new app. Every feature would be built and kept twice.

The owner also chose that chat **replaces** the Dashboard as the home screen for everyone.

## 3. Screens

### Sidebar

```
SCRAPTRON                 (bell)
+ New chat
  CEO Manager          1 plan
  Projects
  Board
  Office            2 working
[ Search chats            ]
Chats by        [Project|Agent]
 Pinned
   Fix checkout total
 Storefront
 ● Fix checkout total     Sara
 ○ Product page layout    Omar
 Mobile app
   Push notifications     Omar
 Show more
-------------------------------
(YN) Your name           gear
```

- Shows **your own** chats: ones you started, and ones started for your tasks. Chats nobody typed (agents asking each other, automatic reviews, retrospectives, issue refining) are left out; they are on the project's Chats tab. **[call]**
- Groups are ordered by their newest chat; inside a group, newest first. CEO chats form a group called "CEO Manager". The Project / Agent choice is remembered in the browser. **[call]**
- Dot: working (green, pulsing), waiting for you (hollow), failed (red), none otherwise. These are the live tree's dots. The history replaces the live tree. Its grouping by machine goes; the project's Chats tab has a worker filter instead. **[call]**
- Each chat has a menu: Pin, Rename, Archive. Pinned chats come first in their own group. Archived chats leave the list and are found with "Archived" in the search box's filter. An archived chat that gets a new turn comes back. **[call]**
- Search looks at the title, agent and project name, on the server.
- Collapsed sidebar: icons only, no history. Phone: the sidebar is a drawer.

### Home: new chat (`/`)

- The question "Who should work on this?", the chat box, and four pickers: Agent, Project, Worker, Model.
- **Agent:** the CEO Manager first, then your agents, with role and tool. The first time it is the CEO Manager; after that the last one used. The Product Owner and the Scrum Master are not listed: new chats with them start on the project's Planning tab, where their cards keep today's chat without pickers. Chats you had with them do show in the sidebar and open at `/chat/<id>`, also without pickers; "New chat" there goes to the Planning tab. **[call]**
- **Project:** projects where you are at least an editor and that have a place to work; the agent's own first. For the CEO Manager it reads "All projects" and can't be changed.
- **Worker:** "Any worker" first, then every worker you may run on. One that can't be used is shown greyed with the reason ("Offline", "No Codex installed", "Full, 4 of 4"). When the project fixes the machine (a folder project, or a project account), it shows that machine and why.
- **Model:** "Default" (says which model that is), then the models the chosen worker lists for the agent's tool; with "Any worker", those of all your usable workers. "Other model…" allows typing a name, as in the agent form.
- Changing the agent resets worker and model. Agent and project are remembered in the browser; worker and model are not, so an old choice never surprises you. **[call]**
- `/?agent=<id>&project=<id>` opens it filled in. "New chat" on a project or agent page uses that.
- **First steps:** until the Dashboard's setup steps are done (worker, tool, agent, project, first chat), they show under the box. With no online worker, Send explains it and links to Workers.

### A chat (`/chat/<id>`)

- Header: title (click to rename; the new name shows everywhere, for everyone who sees the chat), "Sara in Storefront", then Changes and Merge / Pull request as today.
- Messages and everything in them are unchanged.
- Under the box: the **worker with a lock**, because the chat's files are on that machine, and a **model picker** that stays open to change. A change counts from the next message; while the agent works, the picker says "from your next message".
- Someone else's chat: as today, readable, and writable only if you may drive it.
- A chat you may not see, or that is gone: "This chat isn't here", with New chat.

### CEO Manager (`/ceo`)

- The same chat screen. `/ceo` opens the newest CEO chat that has something waiting for approval, else the newest CEO chat, else an empty one. **[call]**
- A plan or a company change appears **inside the conversation** where it was asked, as today's cards with the same choices, placed by time. After a decision the card folds to its result.
- A **Plans** button in the header opens a side panel with everything waiting (from any chat) and the past plans, with today's search. A plan whose chat is gone is still there. Everything waiting is always listed in full; past plans load a page at a time.
- The manager's settings open from the header, as today.

### Project page

- A new first tab, **Chats**: every chat of the project you may see, from everyone, with agent, person, worker and status filters, a search box and "New chat". The Board stays one click away, and `?tab=` links keep working. **[call]**

### Settings (`/settings/...`)

A gear next to your name opens it. Its own side menu replaces the chat sidebar, with "Back to chats" on top.

| Group | Pages |
|---|---|
| You | Account, Security, Notifications, Appearance |
| Company | Overview, Agents, Teams, Tools and skills, People (admins) |
| Machines | Workers |
| Only where they exist today | Usage (demo), Demo requests (admins on a demo server) |

- **Overview** is today's Dashboard without the setup steps. **[call]**
- Pages keep their content. Two change: **an agent's page** loses its chat card and gets a "Chat" button and a list of its chats; **Notifications** joins the list and the device settings now on Account. **Appearance** is the theme choice from the user menu.
- The user menu stays, for Settings and Sign out.

### The office and the floating agent

- The office keeps its chat panel, with the same chat parts, and gets the same worker and model pickers.
- The floating agent hides on the home and chat screens, where it would cover the box, and in Settings. **[call]**

### Phone

- Top bar: menu, title, new chat. The pickers wrap under the box and open as a sheet from the bottom. Touch targets are at least 44 px there.

## 4. Links

| Old | New |
|---|---|
| `/` | New chat |
| `/agents/<id>?project=…&chat=<c>` | `/chat/<c>` |
| `/agents`, `/agents/<id>` | `/settings/agents`, `/settings/agents/<id>` |
| `/teams`, `/tools`, `/workers`, `/people`, `/usage`, `/demo-requests` | the same under `/settings` |
| `/account`, `/account/security`, `/notifications` | `/settings/account`, `/settings/security`, `/settings/notifications` |
| `/ceo`, `/projects…`, `/tasks`, `/office…` | unchanged |

Old addresses redirect in the web app and keep the rest of the query. Notifications already saved keep their old links, so the redirects stay for good. New notifications about a chat's turn (`notify::link_for`) link to `/chat/<id>`; those about a plan link to the CEO chat it came from.

## 5. Server

### Data (one new migration, the next free number)

- `sessions.model TEXT` and `sessions.local_server TEXT`, both null: null means "the agent's own". They are always set together.
- `sessions.origin TEXT NOT NULL`: `person`, `task`, `agent` (a teammate asked) or `auto` (Scraptron started it: reviews in `review.rs`, retrospectives in `retro.rs`, issue refining in `issues.rs`). Every caller of `start_chat` says which. Old rows: a review or retrospective that is still linked (`tasks.review_session_id`, `retrospectives.session_id`) → `auto`; a task → `task`; a first message with role `agent` → `agent`; else `person`. Older reviews and refining chats can't all be recognised and may show in the sidebar; archiving hides them.
- **Titles.** A task's chat now stores the task's title in `sessions.title`, instead of the first line of its prompt ("Task from the CEO, approved plan for …"), and old rows are filled in the same way. `title` is then the one title shown, searched and renamed. It doesn't follow later changes to the task's title. **[call]**
- `session_marks (session_id, user_id, pinned_at, archived_at)`, key on both ids, deleted with either. Pins and archives are each person's own: on a shared project, archiving a chat must not hide it from others.

### API

| Call | What |
|---|---|
| `GET /api/sessions/history` | A page of chats: `items` (session + `pinned`, `archived`) and `next` (the cursor of the next page, or null). Filters: `mine`, `origin`, `agent_id`, `project_id`, `worker_id`, `status`, `archived`, `q`, `before`, `limit` (60, at most 200) |
| `GET /api/sessions/options?agent_id&project_id` | What the pickers show: each worker you may run on with `ok`, `why` and its models, a fixed worker with its reason, and the default model |
| `POST /api/sessions` | Also takes `model` |
| `POST /api/manager/chat` | Also takes `worker_id` and `model`, for a new chat only |
| `PATCH /api/sessions/{id}` | `title` (1–80 characters) and `model` (`null`: back to the agent's own) |
| `PUT /api/sessions/{id}/mark` | `pinned`, `archived`, for the caller only |
| `GET /api/plans`, `GET /api/manager/changes` | Also take `session_id` (one chat's) and `before`; waiting ones are no longer cut at 50. Changes also return `pm_session_id`, which is stored but not sent today |

`GET /api/sessions` stays as it is; the office, live statuses and people's own apps use it.

### Rules

- **Access.** History and options use `visible_projects`, `visible_agents` and `run_access`; an admin gets nothing extra. Not visible is 404. Marking needs only that you see the chat. Renaming and changing the model need the editor role and `require_driver`, like sending a message.
- **One set of worker rules.** `options` and `choose_worker` share the same checks, moved into one function, so the picker never offers what the start refuses. The start still checks again.
- **A picked worker is binding, for the CEO too.** Today a worker given for the manager is ignored. Now it must be one of the person's own, online, with a tool that can run the manager; otherwise the start fails and says why. The Product Owner and the Scrum Master take no worker or model: `POST /api/sessions` refuses one for them instead of ignoring it. "Any worker" keeps today's choice, including the worker or account set in the manager's settings. If the manager has its own account, that fixes the machine.
- **Model names** go through the agent form's rule (at most 80 characters, no spaces, no leading `-`), moved to `validate.rs`, on the way in and again before the command line.
- **The chat's model wins** over the agent's in `start_chat` (before the worker is chosen, so a local model finds a machine that has it) and in `continue_inner`. It survives a later change of the agent's tool, because the chat stays on its own tool.
- **Local models.** An agent on a local model is offered that server's models on the worker. Moving a chat between local and cloud models isn't offered.
- **Automatic starts** (tasks, schedules, agents asking agents, reviews) set no model and behave as today.
- Live events carry the session without pins, since those are personal. `PUT …/mark` sends the caller's own browsers an event so other tabs refresh; the SSE filter must map it to that person.

### Worker

- Claude Code and Gemini CLI get the model at every start, and a changed model already restarts the process (`Launch`).
- **Codex:** `thread/resume` doesn't send the model today. It must, and going back to "Default" must take effect too. How Codex takes both is to be checked against its app-server first. Antigravity CLI already gets the model on every turn; whether it honours a changed one in a resumed chat is to be checked. If a tool can't change models mid-chat, its picker is locked after the first message with the reason, rather than pretending.
- An old worker keeps the old model on Codex. Version numbers can't tell them apart (every build so far is 0.1.0), so a worker names what it can do in its `Hello` (`change_model`, missing on old ones). Without it, the picker is locked for Codex chats there with "Update this worker to change the model", and the server refuses the change.

## 6. Web

- New `features/chat-home/` (home, chat screen, pickers) and `features/history/` (sidebar history, project Chats tab), and `features/settings/` (the settings frame). `useChatViewModel` is split: opening one chat by id, and starting one. The office keeps using `ChatPanel` on top of both.
- `useHistory` pages with TanStack Query and refreshes on `session` events. Live text events must not refetch the list.
- Repositories get `history`, `options`, `update` and `mark`, each with its in-memory version, so tests and the demo work.
- `AppShell` picks one of two sidebars: chats or settings. The routes stay lazy-loaded.
- Icon buttons have labels, menus work with the keyboard, focus stays visible, and all text is in `en.json`.

## 7. Order of work

Each step is its own branch and pull request, merged only after the owner approves it, and leaves the app fully usable.

1. **Server:** migration, history, options, rename, marks, model per chat, a binding worker for the CEO, Codex and Antigravity models, plans and changes by chat. The only thing people see is better titles on tasks' chats.
2. **Chat home:** `/`, `/chat/<id>`, pickers, sidebar history with search, pin, rename and archive, first steps, chat redirects, and the same pickers in the office's chat, so both places behave alike from the start. The old pages sit in a "More" group and the Dashboard at `/overview`, both only until step 4.
3. **CEO in the chat:** plans and changes in the conversation, the Plans panel.
4. **Settings:** the settings frame, moved pages, redirects, the agent page without its chat, "More" removed, `/overview` moved.
5. **Project Chats tab and phone:** the tab, the bottom sheets, a pass at 390 px.

(The sketches' message listed six steps. History tools moved into step 2 and the server part became step 1, because the home screen needs both.)

## 8. Checks

- **API tests:** each `origin`, and the filled-in old rows; waiting plans past the 50th; history shows only what the person may see (viewer, editor, workspace member, admin); paging and search; marks are personal; a renamed chat; model validation; the chat's model reaches `ServerMsg::Run` at start and on the next turn, and survives a tool change; `options` and `start` agree for offline, full, missing tool, shared, folder project and project account; the CEO's picked worker is used or refused.
- **Worker tests:** Codex resumes with a new model and with the default; a worker without `change_model` is refused the change.
- **Web tests:** every old address lands where the table says; pickers reset and grey out; history groups, search, pin, rename, archive; plan cards in the chat; the settings menu for admins and members.
- **Live, on a throwaway server:** a real chat on Claude Code and on Codex that changes model midway, a CEO plan approved inside its chat, screenshots in light, dark and at 390 px.
- **With each step:** README, the landing docs that name moved pages (first-project, second-machine, ceo-manager, office, notifications, people, tools), the in-app quick guides, the scripts in `scripts/docs-media` that open old pages, `docs/CODEMAP.md` and HANDOFF.

## 9. Left to the builder

Component and file names, exact wording, the shape of the cursor, how the bottom sheet is built, animation, and how the shared worker check is split.
