# What Scraptron is

Scraptron runs a company of AI coding agents on machines you own. You are the CEO: you create projects, group agents into teams, give them work, chat with any of them, and approve what they plan and build before it merges.

::video hero | Scraptron in under a minute: a goal becomes a plan, the agents build it, and you merge it

## The pieces

| Piece | What it is |
| --- | --- |
| **Server** | `scraptron serve`: the web app, the API and the database. It runs on your computer, or on one server for a team. |
| **Worker** | A machine that runs agents (`scraptron worker`). The server's own machine is one; add more Macs, Linux boxes or Windows PCs. |
| **Agent** | A Claude Code, Codex, Gemini CLI or Antigravity CLI session with a name, a role and instructions. Each chat runs in its own git worktree, on its own branch. |
| **Project** | A git repository (or a plain folder) the agents work in, with a board of tasks. |
| **CEO Manager** | Your own planning agent: tell it a goal, it proposes tasks and who does them, and waits for your approval. |
| **Product Owner and Scrum Master** | Agents that write stories into the backlog, plan sprints and run retrospectives. |

## How work flows

1. You describe a goal to the CEO Manager, or a feature to the Product Owner.
2. They propose tasks or stories. Nothing starts until you approve.
3. Each approved task starts as a chat of its agent, in its own worktree, on a machine with room.
4. When an agent is done, its task waits in **Review**. A reviewer agent may look first; you accept it (and merge its branch) or send it back with what to change.

::shot overview-board | A project's board: work moves from To do to Running, then to Review

## What stays yours

- **Your machines:** the agents run where your workers run, with the Claude Code, Codex and git sign-ins of those machines. Scraptron has no service in between.
- **Your code:** clones and worktrees live on your workers. The server never runs an agent.
- **Your say:** plans wait for approval, agents change files only in their own worktree, and work goes to review before it merges.
- **Your models, if you like:** an agent can run on a [local model](/docs/guides/local-models), so its work never leaves your machine.

Next: [install it](/docs/get-started/install).
