# The CEO Manager and plans

Tell your CEO Manager a goal; it proposes tasks and who does each. By default nothing starts until you approve; the **Plan approval** setting can let it start work on its own.

::shot manager-plan | A plan from the CEO Manager waiting for approval, with an agent on each task

## Talk to it

Open **CEO Manager** and say what you want, for example: "Start working on the sign-in page for the shop".

It reads your company (projects, teams, agents, their open work) through Scraptron's tools. It can:

- propose a plan of tasks, each with an agent, and an order ("review after the build");
- ask an agent on a project how its work is going;
- send finished work back to its agent with what to fix, or add a follow-up task to the same plan;
- create a project from a folder or a git URL;
- set up your company: teams, agents, skills and MCP servers. Hiring or removing an agent, deleting a team, adding an MCP server, changing a project's repository and archiving a project wait for your approval;
- give a task to another agent, cancel it or start it again;
- write a GitHub issue on a project's repository (it waits for your approval);
- list a repository's issues, filtered by state, label, milestone, assignee or words, and import the ones you choose;
- change the board: add cards, edit them, move them between columns and reorder them;
- write, change and hand out skills, and ask you to add, change or delete an MCP server;
- stop an agent's chat, and ask you to merge its work or open a pull request for it;
- show a project's sprints and schedules, pause a schedule, and ask you to close a sprint or add work that repeats;
- run commands, open web pages and use phones on your own machines, and use GitHub with your sign-in;
- remember what you tell it about how you like to work;
- ask you questions as a card when it needs a decision.

Whatever deletes, merges, goes public through Scraptron's own tools or repeats on its own waits for your approval in the chat. You decide what it may do at all in [Settings → Permissions](/docs/guides/permissions).

## Questions and copying

When the manager (or the Product Owner, the Scrum Master or any agent) needs a decision, it asks with a **question card** in the chat: pick one option, tick several, or write your own answer, then **Send answers**. Your answer goes back as your next message.

Every reply has a **Copy answer** button under it, which copies the reply as written.

Everyone has their own manager. Its chats, settings and [notes](/docs/guides/memory) are yours alone; admins don't see them.

It talks in plain words, because many people using Scraptron are new to software: short sentences, a technical word explained the first time it comes up, and the one thing to do next first. The task briefs it writes for agents stay exact.

## Its chats and plans

**CEO Manager** in the sidebar opens your chat with it that has something waiting for you, or else your latest one. The **+** at the top of the chat starts another, with the CEO Manager picked under the box. **New chat** in the sidebar opens with the agent you used last.

A plan, or a change to your company, shows **in the chat, where it was asked**. Decide there; after that it folds to how it went, and a plan's title opens it again.

**Plans**, at the top of its chats, opens a panel beside the chat (over it on a phone):

- **Waiting for you** lists everything that waits, from all of your chats and from the projects you manage. The number on the button counts it.
- **Earlier plans** and **Earlier changes** are the past ones; **Show more** loads older ones.
- **Search plans** finds a plan by its summary, what you asked, the project, who asked, or any task's title, brief or agent. It searches the ones loaded so far, and the changes the manager asked for too.
- Each plan opens and closes on its title. An earlier plan shows how many of its tasks are done.

## How it plans

The manager plans **by feature**: around what a person can do (sign up, add to cart, pay), not by layers of code. Each task builds one feature end to end (its data, API, screens and tests), so you can try it when it's done. Shared groundwork (project setup, the main data model, sign-in) comes first, and the features that need it wait for it.

For a new app or a big change it first lists the features (must have, should have, later), plans the groundwork and the core feature now, and tells you which features come in the next plans. Each task's brief says what done looks like, as checks anyone can try.

When an agent should plan an app itself, add **plan-by-feature** from the [Tools library](/docs/guides/tools); the manager gives it to that agent.

## Approve a plan

A plan waits in its chat, and in the **Plans** panel. **Read all of it** shows a task's whole brief. Untick tasks you don't want, change who does them, then **Approve and start 3 tasks** (the count follows what you ticked), or **Reject plan**.

- Each approved task starts as a chat of its agent, in its own worktree, and moves to **Running**.
- When every machine is busy or offline, the rest wait as **Queued** and start on their own when there is room.
- A task that waits for others shows **Waits for …** and starts when they are finished, with their work already merged into its branch, even what they left uncommitted. Work it can't get (another machine, a conflict) is left out, and the agent is told which.
- A task marked **Optional** is one the manager thinks is nice to have, not needed for what you asked. It comes unticked: tick it to approve it too.
- Tasks that already started (by your plan approval setting, or an earlier approval) show where they are instead of a checkbox.

## Let it start work without you

**Plan approval**, in the manager's own **Settings** (the button at the top of its chats), decides what happens when the manager plans work:

- **Ask me before anything starts** (the default): every plan waits for you, as above.
- **Start the recommended tasks, ask me about optional ones**: the tasks it doesn't mark optional start at once; the optional ones wait for you.
- **Start the whole plan at once**: every task starts as soon as it is planned.

What the setting approves starts exactly as if you had pressed **Approve**: same machines, same permissions, same queue. You get a notification saying what started and what waits, and you can cancel any task on the board. It only acts on projects you manage; on others the plan waits for a manager of the project. Finished work still goes to **Review**, and nothing is merged without you.

## GitHub issues

Ask the manager to "open an issue for the login crash" and it writes one: a title, the text and labels. It waits in the chat with its whole text, because it goes out under your GitHub name and can't be taken back. **Approve** opens it with `gh` on one of your own machines (a machine someone shared with you doesn't count); the manager hears its number and link. **Reject** sends nothing.

Ask "which open bugs mention login?" and it lists the issues that fit. "Import 12 and 15" puts them in the backlog, as they are or refined into stories by the Product Owner. An issue is never imported twice. To comment on or close one, it uses `gh` on your machine, when **Commands** and **Git and GitHub** are on for it; ask for exactly what you want done.

You can write one yourself too: on a project with a GitHub repository, **Write an issue** next to **Import from GitHub** on its **Board** tab. Labels must already exist in the repository.

## Reports

When a task's agent finishes, the task moves to **Review** and the manager is told once. It reads the result, checks it against the task's brief and reports in its chat. If the work isn't committed or pushed yet, it hears that too.

## Fixes and follow-ups

When a result isn't right, the manager doesn't need a new plan:

- **Send it back** (`request_changes`): a finished task goes back to the chat that did it, with what to fix. The agent keeps what it knows and its branch, and the task comes back to **Review** when it is done. It needs no approval, since you approved that work already. Together with the project's [reviewer agent](/docs/guides/review) it sends a task back at most 3 times; after that it asks you.
- **Add to the plan** (`add_to_plan`): new work that follows from a result (a fix in another part, tests, docs) joins the same plan, so it stays with the work it follows. It waits for you or starts by your **Plan approval** setting, like a new plan.
- **Start over** (`retry_task`): a failed, cancelled or finished task runs again in a new chat, with a note on what to do differently.

You can ask for any of these in the chat too: "send the login back, the error shows the password", "add tests to that plan".

## Settings

**Settings**, at the top of its chats: its name, its **Plan approval** (above), the worker and tool it runs on (by default Claude Code when the machine has it, then Codex, then Gemini CLI; Antigravity CLI can't run it), its model, and your own instructions, added to its built-in ones in every new chat. **Account** runs it on one of [your other accounts](/docs/get-started/more-accounts) instead of the tool's usual login; that account then decides its tool and machine.

**Worker** picks one of your own machines for it. New manager chats start there when it is online and has the tool, unless you pick another under the box; when it is offline or lacks the tool, they start where **Automatic** would: the server's own machine, or on a hosted server your least busy one. A chat keeps the machine it started on. The Product Owner and the Scrum Master have no worker setting: on each project they prefer the project's preferred worker.
