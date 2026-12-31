# What each agent may do

**Settings → Permissions** lists every agent of yours with a switch for each thing it may do: your CEO Manager, Product Owner and Scrum Master first, then your team. A change counts at once, also in chats that run. Turning something off ends what the agent has running with it, and lowering a team agent's permission mode or git stops its turn; send it a message to go on.

## In Scraptron

| Switch | What it allows |
|---|---|
| **Board** | Adds, changes and moves cards. |
| **GitHub issues** | Lists, imports and writes the issues of a project's repository. |
| **Company** | Changes projects, teams, agents, skills and MCP servers. Only the CEO Manager can have it. |
| **Start work** | Starts cards, hands tasks over, tries them again and stops them. Your **Plan approval** setting still holds. |

## On your machines

| Switch | What it allows |
|---|---|
| **Commands** | Runs programs and works with files. A team agent does this by its permission mode, so it has a list here instead of a switch: only **Auto** runs commands. |
| **Browser** | Opens and uses web pages in a browser of its own, signed out everywhere. |
| **Phones** | Starts iOS Simulators and Android emulators. |
| **Git and GitHub** | Commits, pushes and uses GitHub with your sign-in. The CEO Manager, Product Owner and Scrum Master need **Commands** for it too. |

## What they start with

- **CEO Manager:** everything.
- **Product Owner:** the board and GitHub issues.
- **Scrum Master:** the board.
- **Your team agents:** a browser and phones, as their permission mode allows. The board, issues and git are off until you turn them on.

The CEO Manager runs commands in a folder of its own for each chat. It can read your files, but writes only there, and leaves the work on a project to that project's agents.

## What stays yours

- **Permissions.** The CEO Manager can ask you to change one, also its own. It waits in the chat until you decide, and you must be signed in to Scraptron in the browser.
- **Your account, passwords, tokens** and who your machines are shared with. No switch opens them.
- **Machines shared with you.** The CEO Manager, Product Owner and Scrum Master never use them. Your team agents keep to what their owner allowed.
- **What a machine's owner turned off** on the Workers page stays off.

## Before you leave everything on

With **Commands** and **Git and GitHub**, the CEO Manager can use `gh` as you: comment on issues, close them, merge pull requests. It is told to do that only when you ask, but it also reads text other people wrote, such as issues and web pages, and such text can try to steer it. If a project takes issues from strangers, consider turning **Git and GitHub** off for it.

On a Mac, agents' commands can't read Scraptron's own secrets on that machine. On Linux and Windows nothing keeps them apart, so if Scraptron itself runs there, turn **Commands** off for agents you wouldn't trust with it.

See also [the CEO Manager and plans](/docs/guides/ceo-manager) and [let agents run your app](/docs/guides/run-your-app).
