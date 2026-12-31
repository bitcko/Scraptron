# What runs where

Scraptron keeps your code, your agents and your sign-ins on your machines. This page says what runs where, what leaves the network, and how access is checked.

## What runs where

| Part | Runs on | Holds |
| --- | --- | --- |
| Server | your machine, or one server of yours | accounts, projects, tasks, chats' messages, notes |
| Workers | each of your machines | clones and worktrees, the agent tools and their sign-ins |
| Agents | the worker that runs them | their worktree; they use the model provider the tool is signed in to |

**What leaves the network:** what the agent tools send to their model provider (Anthropic, OpenAI, Google), unless you use local models (Ollama or LM Studio), and git and `gh` calls to where your repositories are. Scraptron itself sends nothing to a service of its own.

## Sign-in and access

- Passwords are hashed with Argon2id; sign-ins are HttpOnly, SameSite=Strict cookies, and only their hash is stored. Two-factor sign-in (TOTP) with recovery codes.
- Every API call checks the person's role on the project (viewer, editor, manager) or their share of a machine. What someone may not see answers "not found".
- Admins manage accounts and machines, not their contents: no project, chat or agent of someone else's without an invite.
- Tokens (workers, access tokens, agents' tools) are random, stored as SHA-256 hashes, shown once, and never put on a command line or in a URL.

See [signing in safely](/docs/security/sign-in) to turn on two-factor sign-in, and [people and roles](/docs/running/people) for who sees what.

## Agents

- Permission modes come from a fixed list. New agents may edit files in their own worktree (Accept edits), because nobody is there to approve each change; running other commands and starting apps still needs Auto, and skipping all permission checks is never offered.
- Each chat's tools get their own token that acts only as that chat's person, only during its turns.
- You decide per agent what it may do, in [Settings → Permissions](/docs/guides/permissions). Agents can ask for more, never take it: approving needs you, signed in to the browser.
- Claude Code agents may read, never change, their project's workspace and, for a project in a folder on your machine, that folder. Its `.env`, `.env.*`, `*.pem` and `*.key` files stay closed to them.
- On macOS, agents run in a system sandbox that keeps them away from the server's secrets, other chats' tokens and Docker. On Linux and Windows there is no such guard: run the worker as a user of its own.
- Programs in an iOS Simulator run outside that sandbox. So on macOS agents can't use simulators from their own shell, or install apps on them, until the machine's owner turns that on. See [let agents run your app](/docs/guides/run-your-app).
- Agents never change the git settings or hooks of a project's own folder (`.git/config`, `.git/hooks`, `.git/info`), which would run as you the next time you use git there. On macOS the sandbox refuses it; on every system the worker puts back whatever an agent's turn changed there when the turn ends, and tells the chat. This matters most with **Worktrees in the project folder**, where agents' branches live in that repository.
- What agents write is shown as text, never run as HTML, and pictures from the web load only after a click.

## Reporting a problem

Report a vulnerability privately through the repository's **Security** tab, not in a public issue. See `SECURITY.md` in the repository.
