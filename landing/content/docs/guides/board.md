# The board

Every project has a Kanban board, on its page's **Board** tab. Moving a card does what its column means. **Tasks** in the sidebar shows every project's cards on one board.

## Columns

| Column | Means |
| --- | --- |
| **Backlog** | Ideas and stories, not scheduled yet. Taking work out needs the manager role. |
| **Proposed** | Tasks a plan proposed, waiting for approval. |
| **To do** | Approved, ready to start. The top card starts first. |
| **Queued** | Waiting for a machine with room. |
| **Running** | An agent is working on it. |
| **Review** | The agent is done; you (and a reviewer agent) look at it. |
| **Done**, **Rejected**, **Failed** | Finished one way or another. Folded at first. |

## Moving cards

- Drag a card with the mouse or a finger. From the keyboard: Tab to its handle, Space to pick it up, arrows to move, Space to drop.
- Onto **Running** starts the task (or queues it). **Review → Done** accepts it. **Review → Running** asks what should change and sends it back.
- Tick several cards to move, assign, label or delete them at once.

::shot board | A project's board with cards in To do, Running and Review

## Let an assistant do it

Ask the CEO Manager, or a project's Product Owner or Scrum Master, to "move Dark mode to the top of To do" or "label the login cards bug". They add, edit, move and reorder cards. Any other agent can too, on its chat's project, once you turn on **Board** for it in [Settings → Permissions](/docs/guides/permissions).

Some things stay yours:

- **Approving** proposed cards and **accepting** finished ones (Review → Done).
- **Starting work**, while **Plan approval** in the CEO Manager's settings waits for you. With another choice there, those with **Start work** on (the CEO Manager, unless you change it) can start cards too.
- What an agent was told: a queued or running card keeps its title, description and agent.

## Stories and subtasks

A task has a **Kind**: Task, Epic, Story or Subtask. Stories have **Done when** criteria and **Points**; their subtasks are what agents start. A story is done when everything under it is.

## A task's details

Open a card to see its texts on the left and its facts on the right.

- **Description** and **Done when** read as formatted text. Click one to edit it in place, with bold, italic, headings, lists, checklists, quotes, code and links. **Save** keeps that text by itself; **Cancel** puts the old one back.
- **Due** opens a calendar. Add a time if the day alone isn't enough.
- Change status, priority, assignee, kind, points or labels on the right, then **Save** at the bottom.

> **Tip:** Texts are kept as Markdown, so pasted Markdown works, and agents read it as you wrote it.

## Limits, rows and filters

- **Column limits** (Projects → Edit): a full Running or Review column refuses more, and tasks wait in the queue.
- **Rows** by story, agent or priority, and **filters** that stay in the address, so a filtered board can be bookmarked.
- **Board / List** shows the same cards as a table.

On a phone the board shows one column at a time; swipe between them, and press and hold a card to drag it.
