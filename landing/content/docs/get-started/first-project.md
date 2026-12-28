# Your first project and agent

Make a project from a repository, add an agent, and have it change something you can review and merge.

## 1. A project

**Projects → New project.** Give it a name and where the work lives:

- **A git repository:** a folder on this machine (`~/code/shop`) or a URL (`git@github.com:you/shop.git`). **Check** makes sure the machine can reach it.
- **A folder without git:** designs, documents, anything. Agents work in the folder itself, one at a time, and [the last turn can be undone](/docs/guides/chat).
- **A new folder:** no files yet. Scraptron makes an empty folder for the project, worked the same way.

**Start from** a template (Software, Design, Writing, Research, Marketing) to get agents with instructions for that kind of work, or start blank.

::shot new-project | The New project dialog with a git repository checked

## 2. An agent

**Agents → New agent:** a name, a role, the tool it runs on (Claude Code, Codex, Gemini CLI or Antigravity CLI), a model, and instructions. **Permissions** decide what it may do: **Accept edits** (the default) changes files without asking; **Ask** refuses anything that would need a permission, since nobody is there to answer; **Plan only** plans without changing anything; **Auto** also runs commands (on Gemini CLI it works like Accept edits for now).

**Git and GitHub** lets a Claude Code or Antigravity CLI agent commit, push its branch and open pull requests. Codex and Gemini CLI agents can't: use **Commit changes** in the chat.

Put it on the project (**Projects → the project → People → Agents → Manage**), or in a team that is.

## 3. A chat

Press **New chat**, pick the agent and the project under the box, and write what you want, for example: "Add a README section that explains how to run the tests."

- The agent works in its own **git worktree** on the branch `scraptron/<agent>/<n>`, so your checkout is never touched. It may still read your checkout for context; a Claude Code agent can't read its `.env` or key files.
- For a project whose repository is a folder on your machine, **Worktrees in the project folder** (Projects → Edit) puts each chat's worktree in that folder's `.claude/worktrees/`, on a branch of its own repository, so you see the agent's branch and files right there. Agents can't change that repository's git settings or hooks: on a Mac they are blocked, and on Mac, Linux and Windows whatever a turn changed there is put back when it ends.
- Its steps and to-do list show as it works. When it needs a decision it asks with a question card: pick one option, tick several, or write your own answer. **Copy answer** under each reply copies it. Messages you send while it works wait and go together when its turn ends.
- **Model** under the box changes this chat's model from your next message. A chat you didn't pick one for uses the agent's, else the tool's default.
- **Changes** shows the diff of its branch.
- When the folder is linked to GitHub (or another remote), the agent's branch starts from the remote's main branch, and `git push origin` goes to that remote. Commits you haven't pushed yet stay out of its branch and pull requests, so push them first if the agent should build on them. Once you **Merge into main** in Scraptron, later chats start from that merge, pushed or not, with the commits it was merged onto. Your folder is the `folder` remote, which agents read but never push to.
- Every chat stays on its own branch: chats of one project share a repository, and git won't check out one branch twice. An agent that needs another branch names it after its own.
- On an agent's page, **Minimize** and **Full screen**, at the right of the chat's top bar, fold the chat away or give it the whole window (**Esc** to go back).
- Send files, talk instead of typing, or have replies read aloud: see [chat with agents](/docs/guides/chat).

::shot chat-diff | A chat with the agent's reply and the Changes view of its branch

## 4. Merge

When you are happy, **Merge into main** (the project's main branch) puts the branch there, or **Open pull request** opens one on GitHub through the machine's `gh` sign-in. A pull request needs **Git and GitHub** turned on for the agent (**Agents → Edit**) and its work committed first. Work a merge finds that it didn't commit is committed, as you, and the task moves to **Done**. (**Commit changes** commits it without merging, for a pull request.)

## 5. Tasks instead of chats

For work you want to track, make a **task** on the project's board and assign it to the agent. Starting it opens a chat like the one above; when the agent is done the task waits in **Review**. See [the board](/docs/guides/board) and [review](/docs/guides/review).

To give agents more abilities, add skills and MCP servers on the **Tools** page: see [skills and MCP servers](/docs/guides/tools).

> **Tip:** every page in the app has a **?** beside its title. Point at it for what the page is for; press it for that page's steps and a link back to these docs.

Next: [add a second machine](/docs/get-started/second-machine).
