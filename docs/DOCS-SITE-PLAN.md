# Plan: a full documentation site, with screenshots and demo videos

> **2026-12-11:** the demo videos were removed from the docs. Their scripts now only take the screenshots of states agents make (`scripts/docs-media/flows/`, `make docs-flows`). The video sections below are kept as the record of what was made.

Status: phase 1 built on 2026-12-06; on 2026-12-07 every screenshot and video the first ten pages show was made from real runs (phases 2 and 4 for those pages, see section 8 and `scripts/docs-media/README.md`). First written the same day with [APPROACH.md](APPROACH.md); updated after a full sprint run in the browser (Product Owner → Scrum Master → three agents → reviewer agent → merge → retrospective), which is now the backbone of the main video. Public docs are needed before the repository and downloads go public.

## 1. Goal

One place where someone who has never seen Scraptron can:

1. understand what it does in under a minute (the hero video) and in two (a few screenshots and the overview);
2. install it and run a first agent on real work in fifteen minutes;
3. find how any feature works, with a picture of the screen;
4. (an organization) decide whether to ask for a private install: what runs where, what leaves the network, how it is secured;
5. (a contributor) understand the architecture and send a first pull request.

Today that knowledge lives in a 570-line `README.md`, `docs/HOSTING.md`, `docs/CODEMAP.md`, `src/AGENTS.md` and the landing page's detail pages. The docs site becomes the place people read; the README shrinks to a pitch, the hero GIF, the install line and links.

## 2. Where it lives

**Inside the landing app, at `/docs`** (`landing/app/docs/[[...slug]]/page.tsx`), written as Markdown files under `landing/content/docs/`. One site, one design, one deploy.

**Phase 1 adds no dependency:** a small Markdown renderer of our own (`landing/lib/docs/markdown.ts`, a subset: headings, paragraphs, lists, code, tables, notes, links, and two directives for screenshots and videos) turns each file into React nodes, never HTML strings, like the web app's `ui/markdown.tsx`. If writing grows past that subset, MDX (`@next/mdx` or Fumadocs) can replace the renderer later, with the owner's go-ahead; the Markdown files stay as they are.

Search: a static index (titles, headings, first paragraph) filtered in the browser. No hosted search service, no tracking.

## 3. Structure

```
/docs
  Get started
    What Scraptron is                     video 1 (hero), the overview diagram
    Install on your machine               macOS/Linux, Windows, from source      video 2
    Your first project and agent          a chat that changes a file, then merge
    Add a second machine                  video 4
    Try the hosted demo                   (when demo accounts exist: DEMO-USERS-PLAN.md)
  Concepts
    Workers · Projects (git, folder) · Agents and teams · Chats and worktrees · Plans and approval ·
    Backlog, stories and sprints · Review · Memory · Roles, workspaces and sharing · Usage and caps
  Guides
    From GitHub issues to a merged pull request   video 3 (the full sprint flow)
    Run a sprint: Product Owner, Scrum Master, retrospective
    Let a reviewer agent look first
    Chat with agents: queue, uploads, voice, diffs, merge and pull requests
    Claude Code, Codex, Gemini CLI and local models   video 5
    Share a machine with limits (tools, modes, projects, hours)
    MCP servers and skills for every agent
    Use Scraptron from your own apps (`scraptron connect`, access tokens)
    The 3D office
  Running it for a team
    One server, workers anywhere          (from HOSTING.md)
    Deploy on AWS with Terraform          (from deploy/terraform/README.md)
    Backups and restore · Updating · Health
  Security
    What runs where, and what leaves the network   (diagram)
    Accounts, two-factor sign-in, tokens · Hosted mode rules
    The agent sandbox (macOS) and limits on Linux and Windows · Permission modes
    Reporting a vulnerability             (SECURITY.md)
  Reference
    Command line (serve, worker, mcp, connect, backup, restore, reset-link)
    Configuration (environment variables) · REST API · MCP tools (agent, manager, person) · Known limits
  For organizations
    Governance: roles, approvals, review gates, audit      video 6
    Private installs, support, custom work, commercial licence   (/self-hosted, /contact?reason=install)
  Contributing
    How a change gets in (CONTRIBUTING.md, CLA) · Architecture (CODEMAP) · Layers · Tests · Writing style
```

Each page: a one-sentence summary, a screenshot near the top, short numbered steps, and "What can go wrong". Plain, sentence-case words, as in the app. Content is moved and edited from the README and `docs/`, not written twice; afterwards the README links to the docs.

## 4. The demo company (one seed for shots, videos and the hosted demo)

A script `scripts/demo-seed.py` fills a throwaway server (`scripts/throwaway-server.sh`) through the API with believable data and no real data:

- a project "Tip calculator" (a small public git repository) and a second, "Docs site" (a folder project);
- a "Web team" with Bo (backend), Fay (frontend), Dee (designer), and Rae as the project's reviewer;
- a backlog of stories, one finished sprint with its retrospective, one running sprint, tasks in every column;
- two workers (this machine and a second one), one shared with limits;
- a second person with the editor role, a few notifications, notes in memory.

The same starter data becomes the hosted demo's starter project, so what people see in the docs is what they get when they click **Try it**.

## 5. Screenshots

Built as `scripts/docs-media/shots.mjs` with the list in `scripts/docs-media/shots.json`, run with `make docs-shots` (states only agents make are shot by the video scripts instead):

```json
[{ "name": "board", "url": "/projects/{tip}/board", "width": 1440, "height": 880, "themes": ["dark", "light"], "js": "" }]
```

- Both themes at 1440×880, and 390×844 for pages that change on a phone.
- WebP under `landing/public/docs/shots/`, 100–200 KB each, with alt text that says what the picture shows.
- `{tip}`-style placeholders are filled from the seed's ids.
- In a page: `::shot board | The board with a card in each column`. Until the file exists the page shows a labelled placeholder, and a test lists the shots still missing.

**First list (about 35):** sign-in, first-steps checklist, workers with two machines, add-a-machine dialog, agents, new agent, a chat streaming, a chat's diff with merge and pull request buttons, the CEO Manager's plan waiting for approval, the board (desktop and phone), backlog with stories, the Product Owner chat, the proposed sprint with assignees, the running sprint card, a task with the reviewer's verdict, the retrospective report, the project's Edit dialog with Reviewer, sharing with limits, people and roles, workspace members, MCP servers, skills, access tokens, `scraptron connect` in a terminal, the 3D office (two shots), usage, backups, health, notifications, security (2FA).

## 6. Demo videos

| # | Video | Length | Shows | Where it goes |
| --- | --- | --- | --- | --- |
| 1 | **Hero** | 45 s | A goal → the manager's plan → approve → three desks light up in the office → a merged pull request | Landing hero, README GIF, social posts |
| 2 | **Install and first project** | 2 min | The one-line install on a clean machine, owner account, first agent, a chat that changes a file, merge | Get started |
| 3 | **From issues to a merged pull request** | 3 min | Import GitHub issues → Product Owner stories → Scrum Master sprint with assignees → three agents build → reviewer agent → accept and merge → retrospective → next sprint | Landing "How it works", the sprint guide, a launch post |
| 4 | **A second machine, shared with limits** | 90 s | Add a machine, the install line on another computer, Online, share it with tools, modes and hours, an agent runs there | Get started, Concepts |
| 5 | **Local models: nothing leaves the network** | 90 s | An agent on a local model (Ollama or LM Studio), the network diagram | Enterprise page, local-model guides |
| 6 | **Governance for teams** | 2 min | Roles per project and workspace, plans waiting for approval, review gates, usage and caps | For organizations, sales calls |

**How they are made, so they can be made again:**

- **Scripted:** a script per video (`scripts/docs-media/videos/*.mjs`, 1440×900) drives the seeded throwaway server over the Chrome DevTools protocol (no Playwright: `scripts/docs-media/cdp.mjs`), with a drawn pointer and burned-in captions; Chrome's screencast frames become the MP4. A re-record after UI changes is one command (`make docs-videos`).
- **Real agents, cut short:** agents are real Claude Code runs (they look honest), on tiny tasks like the tip calculator. `record.mjs` pauses the recording while agents work, so waiting is cut without editing (the sprint video's run took about 36 minutes and plays in 78 seconds). Costs are not recorded per run yet.
- **Editing:** none needed so far: captions are drawn into the page (burned in) and also written as a `.vtt` track, because most people watch muted. Voice-over optional, later.
- **Format:** MP4 (H.264), 1440×900 (the board video 1680×946), under 10 MB each (the five made so far are 0.6–2.6 MB) (the hero under 4 MB, plus a GIF for the README), with a poster frame. No autoplay with sound; with `prefers-reduced-motion` only the poster shows, with a play button.
- **Hosting:** `landing/public/docs/video/` to start; a storage bucket with a CDN when they grow. No third-party player and no tracking cookies.
- In a page: `::video sprint-flow | A feature becomes stories, a sprint, three agents at work, a review and a retrospective`. Until the file exists the page shows a labelled placeholder.
- **Order:** record after the reviewer-sees-the-diff and late-reviewer fixes are live-checked, so video 3 shows the review step working on its own.

## 7. Components (in the landing app)

- Docs layout: left sidebar from the page list, the page, a right "on this page" index, previous and next links, "Edit this page" (once the repository is public).
- Screenshots and videos from the `::shot` and `::video` lines, with placeholders until the files exist.
- Notes (`> **Note:** …`, `> **Warning:** …`), code blocks with Copy (reuses `CopyCode`), tables.
- `/docs` in the header and the footer; docs pages in `sitemap.ts`.

## 8. Phases

| Phase | What | Done when |
| --- | --- | --- |
| 1. Skeleton (built, not deployed) | Renderer, docs layout, sidebar, search, nav links, sitemap; Get started and the first concept pages moved from the README. Built: 10 pages in `landing/content/docs/`, placeholders where shots and videos go | Landing typecheck, tests and build pass; Get started live |
| 2. Seed and shots (started) | `demo-seed.py`, the shot list, `make docs-shots`, the first 35 shots. Done: the seed, the tools, the 11 shots the first ten pages use | Every Get started, Concepts and sprint page has its picture |
| 3. Content | The rest of the structure from the README, HOSTING.md, the Terraform README, CODEMAP and `src/AGENTS.md`; the README shrinks | Every README section has a docs page; a test checks internal links |
| 4. Videos (started) | Scripts, captions; videos 1, 3 and 2 first. Done: hero, install, sprint flow, board, second machine | The hero on the landing page and video 3 on the sprint guide |
| 5. Organizations and contributors | Security with the network diagram, For organizations, Contributing, videos 4–6 | An organization can answer its security questions from the docs alone |

## 9. Decisions for the owner

1. **MDX later or never:** the phase 1 renderer has no dependency; switch to MDX (`@next/mdx` or Fumadocs) only if the pages need more than it offers.
2. **Where videos live:** the landing app's `public/` or a storage bucket with a CDN.
3. **Voice-over** or captions only.
4. **When the docs go public:** together with the repository and the first release, or earlier on the landing site.
