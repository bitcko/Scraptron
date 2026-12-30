# Review and merge

A finished task waits in Review. A reviewer agent can look first, but you always have the last word.

::shot review-verdict | A task in Review with the reviewer agent's verdict and the Accept button

## Review it yourself

Open the task (on the board or under Tasks):

- **Accept** makes it done. Tick **Also merge its branch into main** for code: what the agent left uncommitted (Codex always does) is committed first, with you as the author.
- Or write what should change and **Send back**: it goes into the same chat, the task runs again, and comes back when the agent is done.

The card warns **Changes not committed** or **N commits not pushed** when the work isn't in git yet. **Commit changes** commits it on the chat's branch with you as the author.

## A reviewer agent

**Projects → Edit → Reviewer** picks one of your agents to look at each finished task first, in a chat of its own on the machine that did the work.

- It gets the task's changes with the request, so it needs neither git nor the other agent's folder.
- It answers **accept** (the card says it approved; you still accept) or **changes** with what to fix, which goes back to the agent's chat.
- After it sends a task back 3 times (the CEO Manager's send-backs count too), it's your call. It never reviews its own work.
- Picked while tasks already wait in Review, it looks at those too.
- If its turn fails (not signed in, out of quota), the card says why, and **Ask … again** tries once more.

## Merge or open a pull request

From a chat's **Changes** view: **Merge into main** (the project's main branch) puts the branch there, committing first, as you, whatever the agent left uncommitted. When the chat is a task waiting in review, merging it also accepts the task, so it moves to **Done**; **Open pull request** opens one on GitHub through the machine's own `gh` sign-in (the agent needs **Git and GitHub** turned on in **Settings → Agents →** the agent **→ Edit**, and its work must be committed first). When you accept a task, **Also merge its branch into main** does the merge in the same step. For tasks imported from GitHub issues, the pull request says "Closes owner/name#N".

## What can go wrong

- **Merge conflict:** the toast says which files. Scraptron merges main into the chat's own worktree and leaves the conflicts marked there. Send the task back so the agent resolves them (it only edits files, so Codex can too), then Accept again: if the agent didn't commit, Accept commits the merge for it. Commit changes refuses while conflict markers are left.
- **Disk space:** once a task is done or rejected and its chat has been quiet for 10 minutes, its machine deletes the build folders in that chat's worktree (such as `node_modules` and `target`), where git ignores them. Code and uncommitted work stay. If you go on with the chat, the agent installs and builds again.
- **"Nothing changed on its branch":** the agent answered without changing files. Send it back with what you expected.
