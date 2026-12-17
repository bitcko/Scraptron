// The starter library on the Tools page: well-known skills and MCP servers, added in one click. Each is only a
// starting point: once added it is the person's own, to edit, give to agents or delete.
import type { McpServer } from '@/domain/models'

/** A skill ready to add: the same three parts as one written on the Tools page. */
export type SkillPreset = { name: string; description: string; body: string }

/**
 * An MCP server ready to add. `secrets` are the keys it needs (environment variables, or headers for a remote
 * one): the person types their values in the dialog, so none is ever kept here. `about` is its key in en.json.
 */
export type McpPreset = {
  id: string
  name: string
  transport: McpServer['transport']
  command?: string
  args?: string[]
  url?: string
  secrets?: string[]
  /** Where to get the key, or what to check first. */
  notes?: string
}

export const SKILL_PRESETS: readonly SkillPreset[] = [
  {
    name: 'explain-like-a-beginner',
    description: 'Use when telling a person what you did, what went wrong or how something works, especially someone new to coding: plain words, short steps, no jargon.',
    body: `# Explain like to a beginner

Many people reading your messages are new to software. Write so they understand on the first read.

- Start with the result in one sentence: what changed, or what is wrong.
- Use everyday words. When a technical word is needed (branch, commit, API, dependency), explain it in a few words the first time.
- Short sentences. One idea per sentence. Lists over long paragraphs.
- Say what they should do next, step by step, if anything.
- Use a tiny example when explaining an idea ("a function is like a recipe: it takes ingredients and gives back a dish").
- Never make them feel slow for asking. No "simply", "just" or "obviously".
- Show commands in code blocks and say what each one does.`,
  },
  {
    name: 'plan-by-feature',
    description: 'Use when asked to plan an app, a product or a big change: split it into features people can use, build each one end to end (data, API, screens, tests), in an order where every step can be tried.',
    body: `# Plan the app by feature

Plan around what a person can do, not around layers of code. A feature is done when someone can try it.

## 1. Understand the goal
- Say in one sentence who the app is for and what they get from it.
- List what a person can do with it, as short stories: "As a shopper, I can add a product to my cart."
- If something important is unclear (who uses it, must-haves, platforms, deadline), ask before planning. Give 2-4 options when you can.

## 2. List the features
- One feature per thing a person can do: sign up, browse products, add to cart, pay, see past orders.
- Mark each one **must have** (the app is useless without it), **should have** or **later**.
- The first release is the smallest set of must-haves that is useful on its own.

## 3. Find the groundwork
- What every feature needs first: project setup, the main data model, sign-in, the layout, deployment to a test place.
- Keep it small. Build only what the first features need; the rest grows with them.

## 4. Order the work
1. Groundwork.
2. The core feature: the one the app exists for.
3. The other must-haves, each building on what is there.
4. Should-haves, then later ones, in later plans.
- Note what waits for what ("pay" needs "cart"). Features that don't depend on each other can be built side by side.

## 5. Describe each feature
For each one write:
- **What a person can do**, in one sentence.
- **Done when**: 2-5 checks anyone can try ("an empty cart says so", "a wrong card shows the reason").
- **Touches**: data, API, screens, background jobs: whatever it needs, all of it.
- **Tests**: the main path and the important failures.
- **Size**: small enough for one person in one sitting; split it if not ("cart" → "add and remove", "cart totals and discounts").
- **Risks and open questions**.

## 6. Write the plan
- A short table: feature, priority, waits for, done when.
- Then one section per feature with the details above.
- End with what comes after the first release.
- Save it where the team will find it (for example \`docs/plan.md\`) if you can write files, and say where.

## Rules
- Never split a feature by layer ("all the models, then all the APIs, then all the screens"): nothing can be tried until the end.
- Every step leaves the app working, with tests passing.
- Prefer a thin version of a feature that works over a complete one that doesn't yet.`,
  },
  {
    name: 'code-review',
    description: 'Use when reviewing a diff, a branch or a pull request: finds bugs, security holes, missing tests and unclear code, and reports them by severity.',
    body: `# Code review

1. Read the whole change first: what is it for? Read the files it touches, not only the diff lines.
2. Look for, in this order:
   - Bugs: wrong logic, off-by-one, null or empty cases, race conditions, error paths that swallow errors.
   - Security: user input reaching SQL, shell, HTML or file paths; secrets in code or logs; missing access checks.
   - Broken contracts: changed function signatures, API responses or database columns that other code relies on.
   - Tests: is the new behaviour tested? Would the tests fail if the code were wrong?
   - Clarity: names, dead code, duplicated logic, comments that lie.
3. Report each finding as: file:line, severity (blocker / should fix / nit), what is wrong, and a concrete fix.
4. Say what is good too, in one line. Do not rewrite the change yourself unless asked.`,
  },
  {
    name: 'test-driven-development',
    description: 'Use when building a feature or fixing a bug in code that has tests: write a failing test first, make it pass with the smallest change, then tidy up.',
    body: `# Test-driven development

1. Find how the project runs its tests (README, package.json, Makefile, Cargo.toml) and run them once to see they pass.
2. Write one test that describes the behaviour you want. Run it and watch it fail for the right reason.
3. Write the smallest code that makes it pass. Run the tests.
4. Refactor: clean names, remove duplication, keep the tests green.
5. Repeat for the next behaviour. For a bug, the first test reproduces the bug.
6. Before you finish, run the whole test suite, not only your test.

Test behaviour (what goes in, what comes out), not private details. One reason to fail per test.`,
  },
  {
    name: 'systematic-debugging',
    description: 'Use when something is broken, a test fails or behaviour is unexpected: reproduce it, find the real cause, fix it, and prove the fix.',
    body: `# Systematic debugging

1. Reproduce: find the exact steps or test that shows the problem. Write them down.
2. Read the error message and the stack trace fully. Note the first line in the project's own code.
3. Form one hypothesis at a time about the cause. Check it with a log line, a debugger or a small test, not by guessing.
4. Narrow it down: what changed recently (git log, git diff)? Does it fail with simpler input?
5. Fix the cause, not the symptom. Don't hide errors with try/catch or by skipping tests.
6. Prove it: the reproduction now passes, and the whole test suite still passes. Add a test that would have caught it.
7. Explain in two or three plain sentences what was wrong and why the fix works.`,
  },
  {
    name: 'git-commits-and-prs',
    description: 'Use when committing work or opening a pull request: small commits with Conventional Commit messages, and a pull request description a reviewer can follow.',
    body: `# Commits and pull requests

Commits:
- One logical change per commit. Run the tests before committing.
- Message: \`type: what changed\` (types: feat, fix, docs, refactor, test, chore), at most 72 characters, then a blank line and a body that says why.
- Never commit secrets, .env files, build output or large binaries.

Pull requests:
- Title like a commit subject.
- Description: what changed and why; how it was tested (commands, screenshots for UI); anything the reviewer should look at closely; what is left for later.
- Keep it small. If a change is big, split it.`,
  },
  {
    name: 'security-check',
    description: 'Use before shipping code that handles user input, logins, files, payments or secrets: checks for the common security mistakes (OWASP Top 10).',
    body: `# Security check

Go through the change and check:
- Input: everything from users, files, URLs or other services is validated. No string-built SQL (use parameters), shell commands or HTML.
- Access: every endpoint checks who is asking and whether they may see or change this item.
- Secrets: no keys, tokens or passwords in code, logs, URLs or error messages. They come from environment variables or a secret store.
- Passwords are hashed with a slow hash (Argon2, bcrypt). Tokens are random and long.
- Files: paths can't escape the intended folder (no ../). Uploads are size-limited and type-checked.
- Dependencies: no known vulnerable versions (npm audit, cargo audit, pip-audit).
- Errors tell users what to do, without internals.
Report each risk with where it is, how it could be abused, and the fix.`,
  },
  {
    name: 'frontend-accessibility',
    description: 'Use when building or reviewing web UI: checks keyboard use, screen-reader labels, contrast and responsive layout (WCAG 2.2 AA).',
    body: `# Accessible, responsive UI

- Every control works with the keyboard alone (Tab, Enter, Space, Escape), and focus stays visible.
- Use real elements: <button> for actions, <a> for links, <label> for inputs. Icon-only buttons have an aria-label.
- Images have alt text (empty alt for decoration).
- Text contrast is at least 4.5:1 (3:1 for large text). Don't use colour alone to show meaning.
- Headings go in order (h1, h2, h3). Each page has one h1.
- Layout works from 320px wide to large screens; no horizontal scrolling for text.
- Respect prefers-reduced-motion for animation.
- Forms say what is wrong next to the field, in words.`,
  },
  {
    name: 'write-docs',
    description: 'Use when writing or updating a README, a how-to guide or code comments: clear, short docs a newcomer can follow.',
    body: `# Writing docs

README:
1. One paragraph: what it is and who it is for.
2. Quick start: install and run in as few commands as possible, each in a code block.
3. How to use it: the common tasks, with examples.
4. How to develop: tests, project layout, where to change what.

Rules:
- Write for someone new to the project. Explain terms once.
- Commands must work when copied. Test them.
- Comments say why, not what the code obviously does.
- Update docs in the same change as the code they describe.`,
  },
  {
    name: 'safe-refactoring',
    description: 'Use when restructuring code without changing what it does: rename, split, move or simplify in small steps with tests passing after each.',
    body: `# Safe refactoring

1. Make sure tests cover the code you will change. If not, add characterization tests first.
2. Change one thing at a time: a rename, an extracted function, a moved file.
3. Run the tests after every step. Commit when green.
4. Don't mix refactoring with new behaviour in one commit.
5. Prefer deleting code to adding it. Remove dead code, duplicated logic and unused options.
6. Keep public interfaces stable, or update every caller in the same change.`,
  },
  {
    name: 'api-design',
    description: 'Use when adding or changing an HTTP/REST API: consistent routes, status codes, errors, validation and pagination.',
    body: `# API design

- Routes are nouns: GET /projects, POST /projects, GET /projects/{id}, PATCH /projects/{id}, DELETE /projects/{id}.
- Status codes: 200 ok, 201 created, 204 no content, 400 bad input, 401 not signed in, 403 not allowed, 404 not found, 409 conflict, 422 invalid, 500 server error.
- Errors are JSON with a message a person can act on: {"error": "Name is required."}.
- Validate every input on the server. Never trust the client.
- Lists are paginated (limit + cursor or page) and sorted predictably.
- Don't break existing clients: add fields, don't rename or remove them; version the API when you must.
- Document each endpoint: input, output, errors, an example.
- Write an API test for each endpoint, including the not-allowed and bad-input cases.`,
  },
  {
    name: 'database-migrations',
    description: 'Use when changing a database schema: safe, ordered migrations that never edit a shipped one and keep the app running during deploys.',
    body: `# Database migrations

- Never edit a migration that has run anywhere else. Add a new one.
- Number or date migrations so they run in order.
- Each migration does one thing and can run on a database full of real data.
- Adding a NOT NULL column: add it with a default (or nullable), fill it, then add the constraint.
- Renaming or dropping: add the new column first, move code to it, and drop the old one in a later release.
- Add indexes for columns you filter or join on. On big tables create them concurrently if the database supports it.
- Test the migration on a copy of real data when you can, and write how to undo it.`,
  },
  {
    name: 'performance-check',
    description: 'Use when something is slow or before shipping heavy code: measure first, then fix the biggest cost (queries, loops, bundle size, rendering).',
    body: `# Performance check

1. Measure before changing anything: timings, a profiler, the browser's Performance tab, EXPLAIN ANALYZE for SQL.
2. Find the biggest cost; fix that first.
3. Common causes:
   - Database: N+1 queries, missing indexes, loading whole tables.
   - Backend: work in loops that could be done once, no caching of repeated results, blocking calls.
   - Frontend: large bundles, unoptimised images, re-rendering big lists, layout thrash.
4. Measure again and write the before/after numbers in your summary.
5. Don't trade readability for tiny gains.`,
  },
  {
    name: 'release-checklist',
    description: 'Use before releasing or deploying: tests, version, changelog, migrations, config and a way back.',
    body: `# Release checklist

- [ ] All tests pass, and the build has no warnings.
- [ ] Version number bumped and changelog updated (what changed for users, in plain words).
- [ ] Database migrations reviewed and tested on a copy of real data.
- [ ] New settings or environment variables documented and set in each environment.
- [ ] No secrets or debug code in the release.
- [ ] A rollback plan: how to go back to the last version, and whether migrations allow it.
- [ ] After release: check logs, errors and the main user flow once.

Never deploy without the owner's go-ahead.`,
  },
]

export const MCP_PRESETS: readonly McpPreset[] = [
  { id: 'github', name: 'github', transport: 'http', url: 'https://api.githubcopilot.com/mcp/', secrets: ['Authorization'], notes: 'Authorization: Bearer <a GitHub personal access token>' },
  { id: 'context7', name: 'context7', transport: 'http', url: 'https://mcp.context7.com/mcp' },
  { id: 'playwright', name: 'playwright', transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  { id: 'chrome-devtools', name: 'chrome-devtools', transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] },
  { id: 'sequential-thinking', name: 'sequential-thinking', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] },
  { id: 'fetch', name: 'fetch', transport: 'stdio', command: 'uvx', args: ['mcp-server-fetch'], notes: 'Needs uv on the worker (https://docs.astral.sh/uv/).' },
  { id: 'postgres', name: 'postgres', transport: 'stdio', command: 'uvx', args: ['postgres-mcp', '--access-mode=restricted'], secrets: ['DATABASE_URI'], notes: 'Read-only (restricted) by default. Needs uv on the worker.' },
  { id: 'sentry', name: 'sentry', transport: 'stdio', command: 'npx', args: ['-y', '@sentry/mcp-server@latest'], secrets: ['SENTRY_ACCESS_TOKEN'], notes: 'A Sentry user auth token.' },
  { id: 'notion', name: 'notion', transport: 'stdio', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], secrets: ['NOTION_TOKEN'], notes: 'An internal integration secret from notion.so/my-integrations.' },
  { id: 'brave-search', name: 'brave-search', transport: 'stdio', command: 'npx', args: ['-y', '@brave/brave-search-mcp-server'], secrets: ['BRAVE_API_KEY'], notes: 'A key from brave.com/search/api.' },
  { id: 'firecrawl', name: 'firecrawl', transport: 'stdio', command: 'npx', args: ['-y', 'firecrawl-mcp'], secrets: ['FIRECRAWL_API_KEY'], notes: 'A key from firecrawl.dev.' },
  { id: 'aws-docs', name: 'aws-docs', transport: 'stdio', command: 'uvx', args: ['awslabs.aws-documentation-mcp-server@latest'], notes: 'Needs uv on the worker.' },
]
