# The office and Running now

See who is working at a glance: in the sidebar's Running now tree, or in a 3D office where every agent has a desk.

## Running now

At the bottom of the sidebar, **Running now** lists every machine, the projects on it and the chats there, as a tree you can fold. It remembers what you folded.

- It shows the chats working now, and from the last day those waiting for you or failed, each with its branch, tool and how long ago.
- A green pulsing dot means **Working**, a hollow one **Waiting for you**, a red one **Failed**.
- Click a chat to open it.

## The office

**Office** in the sidebar, or **Enter office** on a project's page.

- Every team has a rug in its colour, and every agent a desk with a robot. While an agent works, its eyes, screen and desk glow; idle robots stay dim. Name tags show each agent's role and open tasks.
- The CEO Manager stands in front, before a board of what is being worked on now and what is next.
- Agents that aren't working go to the **Lounge**, and beam back to their desk when a chat starts.
- Click a robot or its name tag to open its panel: **Tasks** (with **Start**) and **Chat**. Click the manager to chat with it right there.

**Moving around:** drag to turn, scroll to zoom, hold Space and drag to move the view, or use the arrow keys.

## The tool rail

On the left of the office:

- **Navigator** lists every place: the **Solar system**, the **Command deck** with the manager, each team's room with its agents, and the **Lounge**. Click a place to fly there. In the solar system every project is a planet; click one to travel to it.
- **Tasks** shows the open work in this office, and tasks with no agent.
- **Find an agent:** type a name or a role; Enter flies to that agent.
- **Assign work** goes step by step: the project, the machine (or let Scraptron pick), the tool, the agent, and a new or open task (backlog tasks too, if you manage the project). Then assign it, or assign and start now.
- **Show everyone else** (in a project's office) and **Sci-fi** (starships around the station) switch the view.

The office is made for a bigger screen. On a phone, tap a robot to chat, or use the list.

## Bring in agents you already have

Agents you made for Claude Code or Codex on your own machine can become Scraptron agents: **Agents → Import agents**.

1. **From:** one of your own machines, connected as a worker. A machine shared with you isn't read.
2. **Agents of:** Claude Code reads `~/.claude/agents` on that machine; Codex reads `~/.codex/agents` (or `$CODEX_HOME/agents`).
3. **Import.**

They become your agents, on the tool they came from, with their description, instructions and model. An agent of yours with the same name, made in the app or imported from the other tool, is left alone. Importing again updates the ones it brought in before.

Without a machine of your own, the dialog asks you to connect a worker first: see [add a second machine](/docs/get-started/second-machine).

Next, give the agents work: [the CEO Manager and plans](/docs/guides/ceo-manager).
