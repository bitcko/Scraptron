# Work and personal accounts

Each tool on a worker uses its usual login. When some projects should bill your work account and others your personal one, sign the machine in to more accounts from the app and pick one per project.

## 1. Sign in with another account

**Settings → Workers →** your machine **→ Sign in with another account.** Pick the tool (Claude Code, Codex, Gemini CLI or Antigravity CLI) and a name, like *Work*, then **Start sign-in**.

The tool's own sign-in starts on that machine, in a folder of its own, so it never touches the usual login.

- **Claude Code:** **Open sign-in page**, sign in, and paste the code the page shows into **Code from the sign-in page**.
- **Antigravity CLI:** the same as Claude Code: **Open sign-in page**, sign in with the Google account, and paste the code the page shows.
- **Codex:** **Open sign-in page** and enter the device code the dialog shows.
- **Gemini CLI:** paste an API key from Google AI Studio. It is kept on that machine only.

> **Tip:** if this browser is signed in to your other account, open the link in a private window.

When it's done the dialog says who is signed in, and the machine's card lists the account as *Work · you@company.com*.

## 2. Pick it for a project

Open the project and press **Accounts**. For each tool, pick **Default** (the usual login, on any worker) or one of your accounts.

With an account picked, the project's agents run only on that account's machine, signed in as it. If that machine is offline or the account is signed out, a chat is refused with the reason, and never runs on another account instead. Queued tasks wait for the machine. The project's Product Owner and Scrum Master use the account too.

## 3. Or pick it for your CEO Manager

The CEO Manager isn't on one project, so it has its own choice: **CEO Manager → Settings → Account**. Pick **Default** or one of your signed-in accounts (Antigravity CLI can't run the manager). The account sets the manager's tool and machine; its chats then run there, signed in as it, and are refused with the reason when that machine is offline or the account signed out.

## Good to know

- Only the machine's owner sees, adds and picks its accounts. People you share the machine with use its default login.
- The worker checks every account each minute; an expired one shows **Signed out** with **Sign in again**.
- A chat whose tool isn't signed in says so and what to do, like *Codex isn't signed in. On the machine this chat runs on, run `codex login`*. Sign in, then send the message again.
- An account a project or your CEO Manager uses can't be removed until they pick another one.
- A chat shows its account in the line under its top bar and stays on it. When the project picks another account, start a new chat: the old one's history is in the old login.
- On macOS, agents (Claude Code, Codex, Gemini CLI and Antigravity CLI) can't read the folders of other accounts.
- On a Mac, a Codex sign-in that ended at once with *The sign-in didn't finish* came from an older worker. Once the machine has the latest build (workers take it by themselves between turns), remove that account and sign in again.
- An Antigravity CLI account keeps its login in its own folder on the machine, not in the system's keychain where `agy`'s usual login is. Its Antigravity settings are in that folder too: the worker adds the one rule Scraptron's tools need there as well.
