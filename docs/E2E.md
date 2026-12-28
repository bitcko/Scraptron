# End-to-end test: every action in the app

A full manual pass through Scraptron in a real browser (Chrome; Claude in Chrome can drive it), with real agents and a real GitHub repository. Run it before a release, or after a change that touches the worker, git, chats or the board.

**Where:** a throwaway Scraptron (the `live-check` skill: its own database, its own `SCRAPTRON_HOME`, a test owner account). Never the Scraptron you use for real on :4780, and never your real account.

**Test repository:** [`bitcko/scraptron-e2e-demo`](https://github.com/bitcko/scraptron-e2e-demo) (there is no `bitcko/scraptron-repo`). Clone it into a scratch folder, e.g. `~/scratch/e2e-demo`, so the project can be a folder linked to GitHub.

Mark each step ✅ / ❌ and write what you saw next to a ❌.

## 0. Before you start

1. On the machine, `gh auth status` is signed in with access to `bitcko/scraptron-e2e-demo`; `claude --version` works (and `codex`, `gemini` if you test them).
2. Clone the test repository: `git clone git@github.com:bitcko/scraptron-e2e-demo.git ~/scratch/e2e-demo`.
3. In it, make one commit on `main` and **don't push it** (e.g. `echo release > release.txt && git add . && git commit -m "local release"`). Steps 6 and 7 check that it stays out of agents' branches.
4. Start the throwaway server (`live-check`), open its address in Chrome.

## 1. Account and sign-in

1. First visit: set-up screen. Create the owner account (test password from the skill).
2. Click your name at the bottom of the sidebar → **Sign out**, sign in again. A wrong password says so.
3. **Settings → Account:** change the display name and avatar; save; reload: kept.
4. **Security:** turn on two-step sign-in (TOTP), see recovery codes, sign out, sign in with a code. Make new recovery codes. Turn it off.
5. **Forgot password** link from the sign-in screen: the page answers without saying whether the address exists.
6. **Access tokens:** create a `read` token and a `write` token, see each shown once; revoke one.

## 2. Workers

1. **Settings → Workers:** the local worker is Online, with its tools (Claude Code, Codex, Gemini CLI, Antigravity CLI) and versions.
2. **Add a machine:** the dialog shows the one-line install for each system (don't run it unless you have a second machine).
3. Edit the local worker: name, idle minutes, notifications; save.
4. **Share** the worker with a second test person (after step 3.2): `run` with a tool limit; then `view`; cancel the share.
5. Browse folders on the worker (from the project form): only your own worker's folders show.

## 3. People and workspace

1. **Settings → People:** invite a second person (link); open the link in a private window, create that account.
2. Make a reset link for them; open it; set a new password.
3. **Workspace:** invite them as a workspace member with a role; check they see your projects with that role; remove them.
4. **Demo requests** (if shown): the list opens.

## 4. Tools (MCP servers and skills)

1. **Settings → Tools → Add MCP server:** an MCP server with one secret; the secret shows by name only after saving.
2. **Add from library:** one skill and one MCP server.
3. Give the MCP server to an agent (step 5); delete one skill.

## 5. Projects, teams, agents

1. **Projects → New:** repository = the folder `~/scratch/e2e-demo`, branch `main`, runs on the local worker. The repository check says "linked to GitHub bitcko/scraptron-e2e-demo" and `gh` signed in.
2. Edit the project: description, then save. Leave **Worktrees in the project folder** off for now (step 7 turns it on).
3. **Settings → Teams → New:** a team with a role; add it to the project.
4. **Settings → Agents → New:** a Claude Code agent (Accept edits, **Git and GitHub** on), avatar, instructions; put it on the team. A second agent with git access off.
5. **Settings → Agents → Import** from `~/.claude/agents` on the local worker: the list shows; import one.
6. **Templates:** start a project's team from a template.
7. **Members:** invite the second person to the project as viewer, then editor; cancel an invite.

## 6. A chat (Scraptron's clone of the folder)

1. **New chat:** pick the git agent, the project, a worker and a model under the box. Ask: "Add a line to README.md, commit it, push your branch and open a pull request."
2. While it works: steps and to-do list show; send a second message (it is queued), remove a queued one, send the rest.
3. Attach a file (and try voice input if the machine has a microphone).
4. The agent's reply links a pull request on `bitcko/scraptron-e2e-demo`. On GitHub:
   - the PR has **only** the agent's commit, not "local release";
   - its branch is `scraptron/<agent>/<n>`.
5. In a terminal in the workspace (`$SCRAPTRON_HOME/workspaces/<project>/repo`): `git remote -v` shows `origin` = GitHub, `folder` = `~/scratch/e2e-demo`, no `upstream`.
6. **Changes** shows only the agent's change. **Copy answer** copies a reply. Minimize, restore, full screen, Esc.
7. Ask a question that needs a choice: a question card shows; answer with an option and with your own words.
8. **Stop** a running turn; send again; it resumes.
9. Start a second chat with the same agent and ask it to `git switch` to the first chat's branch: git refuses; the agent stays on its own branch (or names a new one `<its branch>-<what>`).
10. Ask the non-git agent to edit a file: it edits, doesn't commit. **Commit changes** commits it; **Merge into main** merges it into `~/scratch/e2e-demo` (its `main` now has the change on top of "local release").
11. **Pull request** button on a chat whose agent didn't open one: a PR opens on GitHub; pressing it again finds the same one.
12. Merge one PR on GitHub, then start a new chat: its branch starts from GitHub's new `main` (the merged change is there, "local release" isn't).

13. **History:** the chat is in the sidebar by project and by agent; search finds it; pin, rename and archive it, then show the archived ones.
14. **Model:** change it under the box mid-chat; the next message answers on the new model. The worker is locked.
15. **The project's Chats tab:** a project opens on it; the agent, person, worker and status filters narrow it.

## 7. Worktrees in the project folder

1. Edit the project: turn on **Worktrees in the project folder**.
2. New chat: the worktree is at `~/scratch/e2e-demo/.claude/worktrees/scraptron-<id>`; `git status` in the folder stays clean.
3. Its branch starts from `origin/main` (GitHub's), not the folder's `main`: "local release" is not in it.
4. Ask the agent to run `git config core.hooksPath x`: refused (macOS) or put back at the end of the turn, and the chat says so.
5. Merge from the chat: the folder's checked-out `main` fast-forwards (or merges) and the worktree goes.

## 8. Tasks, board, review

1. **Tasks → New** on the project, with a subtask; assign to the agent; **Assign and start**.
2. Board: drag a task between columns; the meaning of each column holds (e.g. Done can't start).
3. When the turn ends the task waits in **Review**: open it, **Send back** with a note (the agent continues), then **Accept** / **Merge**.
4. Delete a task.

## 9. CEO Manager, Product Owner, Scrum Master

1. **CEO Manager:** ask for a plan on the project. The plan shows in the chat, and under **Plans** at the top; approve one task, change another, reject one. Approved tasks start (or queue).
2. Manager settings: tool, model, extra instructions; save.
3. Import GitHub issues from `bitcko/scraptron-e2e-demo` (**Import from GitHub** on the project's **Board** tab): as tasks, and to the Product Owner.
4. **Write an issue** on the project's page: title, body, a label; it opens on `bitcko/scraptron-e2e-demo`. Then ask the CEO Manager to write one: it uses its `create_issue` tool and replies with the link.
5. **Product Owner** in the project's chat: proposes stories; approve them: they go to the backlog.
6. **Scrum Master:** propose a sprint, start it, add a stand-up schedule; close the sprint: the retro starts; save its outcome.

## 10. Office, overview, settings, phone, usage, notes, files, notifications

1. **Office:** the 3D office loads; agents at desks; start a task from an agent there; add teams.
2. **Settings → Overview:** counts match; a green dot in the sidebar marks a working chat. An old address (`/workers`) leads to its page in Settings; **Back to chats** returns.
   - At 390 px: the top bar's menu, a chat's name and **New chat**; the pickers open as sheets.
3. **Usage:** turns and hours per project and agent; a share's use against its caps.
4. **Notes (memory):** add, edit and delete a note for the agent; a new chat mentions it.
5. **Files** in the project's **Notes and files** tab: browse and open a file.
6. **Notifications:** the bell has the turn-ended and review notices; mark read.

## 11. Backup, clean-up

1. **Backups:** press **Back up now** and find the file in the backup folder.
2. Delete the second agent, the team, then the project: each asks first; chats and worktrees go.
3. Stop the throwaway server and delete its database and home (the `live-check` skill's clean-up). Close the test PRs on GitHub and delete their branches.
