# The board

Every project has a Kanban board. Moving a card does what its column means.

::video board | Dragging cards across the board, with column limits and sending work back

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

## Stories and subtasks

A task has a **Kind**: Task, Epic, Story or Subtask. Stories have **Done when** criteria and **Points**; their subtasks are what agents start. A story is done when everything under it is.

## Limits, rows and filters

- **Column limits** (Projects → Edit): a full Running or Review column refuses more, and tasks wait in the queue.
- **Rows** by story, agent or priority, and **filters** that stay in the address, so a filtered board can be bookmarked.
- **Board / List** shows the same cards as a table.

On a phone the board shows one column at a time; swipe between them, and press and hold a card to drag it.
