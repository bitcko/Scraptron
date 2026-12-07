---
name: scraptron
description: Use when the person asks about their Scraptron company of AI agents - what the team is doing, the board or tasks, adding or moving work, talking to an agent or the CEO Manager, or approving a plan. Explains the scraptron MCP tools and how to use them well.
---

# Working with Scraptron

Scraptron is where this person runs a company of AI agents: projects, a Kanban board of tasks, agents that work in chats on their machines, and a CEO Manager agent that plans work. The `scraptron` MCP server gives you their Scraptron, as them: you see and do only what they may.

## Find things first

- `list_projects` for project ids, `list_agents` for agent ids. Never guess an id: every tool that takes one needs it exactly.
- `list_tasks` (by project, status or agent) for the board. Statuses: backlog, proposed, approved, queued, running, review, done, rejected, failed.
- `list_chats` and `read_chat` to see what an agent is doing or said. `read_chat` shows the last 20 messages unless you ask for more.

## Change things only when asked

These need a token that may read and write; with a read-only token they are refused, so say so and stop.

- `add_task`: a clear title, and a description that says what "done" means.
- `move_task` works like dragging a card: to `running` starts the task, `review` to `done` accepts it, `review` to `running` sends it back and needs a `comment` saying what to change.
- `start_chat` starts an agent working on a prompt; `message_chat` adds to a chat (it waits if the agent is busy).
- `ask_manager` messages the CEO Manager, who plans and assigns work. It answers in that chat later: tell the person, and use `read_chat` to see the reply.
- `list_plans` and `decide_plan`: approve or reject the tasks of a plan the manager proposed. Confirm with the person before deciding.

## Good habits

- Summarise for the person; don't paste whole lists back.
- Agents work in their own time: a started chat or approved task isn't done yet. Say what started and how to check on it.
- If a tool says Scraptron can't be reached, Scraptron isn't running on this machine (or the address is wrong): say so.
