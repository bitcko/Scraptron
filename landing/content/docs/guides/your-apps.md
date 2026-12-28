# Use Scraptron from your own apps

Your own Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code can use Scraptron as you, with a token you make once.

From the app you can then see your projects, board and agents, add and move tasks, start or read chats, ask the CEO Manager, and approve its plans.

## 1. Make a token

**Settings** (the gear next to your name) → **Security** → **Access tokens for your apps**. Give it a name (like the app that will use it), pick the access, then **Make token**.

- **Read only** can only look.
- **Read and write** can also add and move work.

The token is shown once: **Copy** it now.

## 2. Connect the app

On the machine with the app, run its command in a terminal:

```bash
scraptron connect claude
```

Or `codex`, `gemini`, `claude-desktop`, `cursor` or `vscode`. It asks for the token once, shows what it will change, and adds Scraptron's tools to the app (through `claude mcp add`, `codex mcp add`, `gemini mcp add`, or the app's settings file, keeping a `.scraptron-backup` of it). Claude Code, Codex and Gemini CLI also get a Scraptron skill that explains the tools.

`--server http://other-machine:4780` connects to a Scraptron on another machine.

## 3. Ask it

Restart the app and ask it about your projects, for example: "What is running on the shop project?"

## Safe by design

- The token is kept in `~/.scraptron/access-token`, which only you can read and agents Scraptron runs can't. The app's settings name that file, never the token, and the token never goes on a command line.
- A token can't change accounts, sign-in, sharing, machines, the network or tokens.
- Tokens don't work over the plain network address. Use them on this machine, or over HTTPS.
- **Revoke** one under **Your access tokens**, and the apps using it stop at once.

## Apps that connect to an address

An app that connects to an address instead of starting a program uses `http://127.0.0.1:4780/api/mcp` (or your server's HTTPS address), with the header `Authorization: Bearer <token>`.

To give the agents Scraptron runs more tools, see [skills and MCP servers](/docs/guides/tools).
