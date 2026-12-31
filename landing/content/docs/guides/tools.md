# Skills and MCP servers

Give your agents more to work with: skills teach them how you want a kind of work done, and MCP servers give them new tools.

Both live in **Settings → Tools**. You keep each one once and give it to agents, teams or projects. It goes with **your own** chats there, whichever tool the agent runs on (Claude Code, Codex or Gemini CLI). On Antigravity CLI, skills go with it, and so do MCP servers that need no key. A change reaches an agent at its next message.

## Start from the library

**Tools → Add from library** lists well-known skills and MCP servers, ready in one click. Once added, each one is yours: edit it, give it to agents, or delete it.

**Skills** are added at once:

- **explain-like-a-beginner:** plain words, short steps, no jargon, for people new to coding.
- **plan-by-feature:** plan an app or a big change around what a person can do: features ranked must have, should have, later; groundwork first; each feature built end to end (data, API, screens, tests) with checks anyone can try.
- **code-review**, **security-check**, **frontend-accessibility:** checklists for reviewing a change.
- **test-driven-development**, **systematic-debugging**, **safe-refactoring:** how to build, fix and tidy code safely.
- **git-commits-and-prs**, **write-docs**, **release-checklist:** commits, pull requests, docs and releases.
- **api-design**, **database-migrations**, **performance-check:** backend habits that save trouble later.

- **user-stories**, **architecture-decision**, **learn-a-codebase**, **web-research:** think before building.
- **frontend-design**, **seo-check**, **translate-the-app:** screens and public pages.
- **test-in-the-browser**, **write-end-to-end-tests:** check an app the way a person uses it.
- **docker-setup**, **ci-pipeline**, **dependency-updates**, **logging-and-monitoring**, **incident-response:** run it well.
- **sql-queries**, **data-analysis**, **privacy-check:** work with data carefully.
- **agree-on-the-design**, **check-before-saying-done**, **answer-review-comments**, **hand-over-work:** agree first, prove it works, and pass it on well.
- **mobile-app-screens**, **interface-motion:** screens and movement that feel right.
- **page-copy**, **customer-replies**, **write-prompts**, **build-an-mcp-server:** words for people, and tools for agents.

**MCP servers:**

- **Browsers and phones:** Playwright, Chrome DevTools, Mobile (iOS and Android), MobileBuild (Xcode).
- **Docs and code:** Context7, DeepWiki, Grep (public code), AWS, Microsoft Learn, Cloudflare, OpenAI, Claude, Claude Code, LangChain, Svelte, Astro, Nuxt, Angular, Hugging Face, MarkItDown (files to Markdown).
- **Web search:** Exa, Tavily, Brave Search, Firecrawl, Apify, Fetch.
- **Web development:** shadcn/ui, Next.js, ESLint, Figma, Nx, Git.
- **Planning and teamwork:** GitHub, Linear, Atlassian (Jira and Confluence), Notion, Airtable.
- **Databases:** Postgres, Supabase and MongoDB (read-only by default), Neon, Redis, ClickHouse.
- **Running things:** Sentry, Grafana, PostHog, Cloudflare, Netlify, Heroku, Stripe, Resend.
- **Helpers:** Sequential thinking, Memory, Time.

Adding a server opens its form already filled in. If it shows **Needs a key**, type the key there (the notes say where to get it), then pick who gets the server and **Save**. Servers that run on the worker start with `npx` or `uvx`, so that machine needs Node.js or [uv](https://docs.astral.sh/uv/).

## What every agent can do already

Agents on Claude Code, Codex, Gemini CLI and Antigravity CLI can build your app, start it and look at it, with nothing to add here. See [let agents run your app](/docs/guides/run-your-app).

## Give an agent another browser

Agents have a simple browser of their own. For recorded tests, network and speed tools, or a window you can watch:

1. **Tools → Add from library → Playwright** (open pages, click, type) or **Chrome DevTools** (console, network, speed).
2. Pick the agent, and **Save**.
3. Set the agent to **Accept edits** or **Auto**.

Its machine needs Node.js and Chrome. A browser window opens while the agent works; to work without one, add `--headless` as a line in the server's arguments. A Linux server with no screen needs that.

The browser starts signed out: it isn't your own Chrome.

> **Take care:** a web page can hold text meant to mislead an agent. Send agents only to sites you trust, and don't sign the browser in to important accounts. On a Mac, Chrome's own sandbox is off for agents on Claude Code, Gemini CLI and Antigravity CLI, because they already run inside Scraptron's guard and the two don't work together.

## Your own skills

**Write a skill:** a name (lowercase, like `release-steps`), when to use it, and the instructions. The description matters most: an agent loads a skill when its description fits the task. **Bring in a SKILL.md** takes one you already have. Each save is a new version.

## Your own MCP servers

**Add MCP server:** a program it runs (`npx` and its arguments) or a remote `https://` address. Name it with lowercase letters, digits and dashes, like `github`; the form says next to each field what is missing.

- **Keys** go in environment variables (or headers for a remote server). They are kept encrypted and never shown again; the list shows only their names.
- Agents use a server's tools without asking in **Accept edits** and **Auto**. In **Ask** and **Plan only** they can't, because nobody is there to approve each call.
- On a machine someone shared with you, your servers run only if its owner allowed it.
- On Antigravity CLI, a server that needs a key stays behind, because the key would have to be written into the chat's folder. The agent is told which ones are missing.
- An agent can read its own server settings, so give it only keys you would give it anyway.

Ask the CEO Manager for a skill or an MCP server and it sets it up: it writes the skill and gives it to who needs it. Adding, changing or deleting an MCP server, and deleting a skill, wait for your approval. You add a server's keys yourself.

To keep an agent's work on its own machine, give it a [local model](/docs/guides/local-models). To use Scraptron's own tools from your Claude Code, Codex, Cursor or another app, see [use Scraptron from your own apps](/docs/guides/your-apps).
