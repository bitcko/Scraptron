# Agent notes (memory)

Agents keep notes between chats, so a new chat starts knowing what earlier ones decided.

A chat keeps its whole conversation: Claude Code and Codex resume their own sessions. Notes are for what a **new** chat should know.

## What goes into a new chat

- **The agent's own notes** for that project.
- **Team notes:** what every agent on the project shares.

Agents keep them with their `remember`, `recall` and `forget` tools. Their instructions ask them to note decisions, where things are, gotchas and what comes next.

If someone changes the notes during a chat, the agent's next message tells it.

## See and change them

- **An agent's page (Settings → Agents) → Memory:** what it remembers between chats, per project.
- **A project's page → Notes and files → Project memory:** every agent's notes there, and the team notes.
- **CEO Manager → Settings → What the manager remembers about you:** the manager keeps notes about you (your preferences and decisions). They are yours only and go into every new chat with it. It can also write team notes for a project.

**Add note**, or edit and delete any note. When you add one, **Who the note is for** picks one agent or every agent on the project.

## Limits

At most 200 notes per place. A new chat gets the newest 40, up to 6,000 characters.

See also [the CEO Manager and plans](/docs/guides/ceo-manager).
