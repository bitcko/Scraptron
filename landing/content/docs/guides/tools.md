# Skills and MCP servers

Give your agents more to work with: skills teach them how you want a kind of work done, and MCP servers give them new tools.

Both live on the **Tools** page. You keep each one once and give it to agents, teams or projects. It goes with **your own** chats there, whichever tool the agent runs on (Claude Code, Codex or Gemini CLI). On Antigravity CLI, skills go with it but MCP servers don't yet. A change reaches an agent at its next message.

## Start from the library

**Tools → Add from library** lists well-known skills and MCP servers, ready in one click. Once added, each one is yours: edit it, give it to agents, or delete it.

**Skills** are added at once:

- **explain-like-a-beginner:** plain words, short steps, no jargon, for people new to coding.
- **plan-by-feature:** plan an app or a big change around what a person can do: features ranked must have, should have, later; groundwork first; each feature built end to end (data, API, screens, tests) with checks anyone can try.
- **code-review**, **security-check**, **frontend-accessibility:** checklists for reviewing a change.
- **test-driven-development**, **systematic-debugging**, **safe-refactoring:** how to build, fix and tidy code safely.
- **git-commits-and-prs**, **write-docs**, **release-checklist:** commits, pull requests, docs and releases.
- **api-design**, **database-migrations**, **performance-check:** backend habits that save trouble later.

**MCP servers:** GitHub, Context7 (current library docs), Playwright and Chrome DevTools (a real browser), Sequential thinking, Fetch, Postgres (read-only by default), Sentry, Notion, Brave Search, Firecrawl and the AWS docs.

Adding a server opens its form already filled in. If it needs a key (GitHub, Sentry, Notion, Brave Search, Firecrawl, Postgres), type it there, then pick who gets the server and **Save**. Servers that run on the worker start with `npx` or `uvx`, so that machine needs Node.js or [uv](https://docs.astral.sh/uv/).

## Your own skills

**Write a skill:** a name (lowercase, like `release-steps`), when to use it, and the instructions. The description matters most: an agent loads a skill when its description fits the task. **Bring in a SKILL.md** takes one you already have. Each save is a new version.

## Your own MCP servers

**Add MCP server:** a program it runs (`npx` and its arguments) or a remote `https://` address. Name it with lowercase letters, digits and dashes, like `github`; the form says next to each field what is missing.

- **Keys** go in environment variables (or headers for a remote server). They are kept encrypted and never shown again; the list shows only their names.
- Agents use a server's tools without asking in **Accept edits** and **Auto**. In **Ask** and **Plan only** they can't, because nobody is there to approve each call.
- On a machine someone shared with you, your servers run only if its owner allowed it.
- An agent can read its own server settings, so give it only keys you would give it anyway.

The CEO Manager can write skills and give skills or servers to agents for you. A new MCP server it asks for waits for your approval.

To keep an agent's work on its own machine, give it a [local model](/docs/guides/local-models). To use Scraptron's own tools from your Claude Code, Codex, Cursor or another app, see [use Scraptron from your own apps](/docs/guides/your-apps).
