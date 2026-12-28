---
name: finish-change
description: Close out a Scraptron change - full checks (Rust build and tests, web typecheck, tests and build, landing checks), README, landing docs, in-app quick guides and HANDOFF updates, restart of the dev server, and a commit in the project's style. Use at the end of every feature or fix, before saying it is done.
---

# Finish a change

## 1. Checks (all must pass)

```bash
cargo build 2>&1 | grep -E "^(warning|error)"     # nothing
cargo clippy --all-targets -- -D warnings          # no warnings
cargo test -- --test-threads=3 2>&1 | grep -E "^test result|FAILED|panicked"
cd web && npx tsc -b --noEmit && npm run lint && npx vitest run && npx vite build
cd landing && npm run typecheck && npm test && npm run build   # when landing/ changed (docs pages too)
```

- If a test fails, fix the cause. Don't loosen the test to make it pass.
- New behaviour needs a new test (`backend-feature`, `web-feature`).
- For agent tools, also run `cargo test --lib tool_lists` and check the live `scraptron mcp` tool list (`agent-tool`).

## 2. Docs, on every change people can notice

Every `feat` or `fix` that changes what people see or do updates all four in the same commit. A change with no effect on people (`refactor`, `test`, `chore`) skips the first three, and says so in its report.

- **README.md:** what people can now do and how, in the section for that area. Keep it about the product, not the code.
- **Landing docs** (`landing/content/docs/**/*.md`, listed in `landing/lib/docs/pages.ts`): change the page for that area so its steps, button names and limits match the app. A new area gets a new page (add its slug to `DOC_SECTIONS` and `DOC_META`). The docs search indexes the pages by themselves; `landing/lib/__tests__/docs.test.ts` checks links and slugs.
- **In-app quick guides** (`web/src/i18n/messages/en.json` → `Guides.pages.<page>`, the ? beside each page title, `web/src/features/shared/page-guide.tsx`): when a button, step or rule on a page changes, change that page's `tip` and `steps` to match. A new screen gets `guide={<PageGuide page="…" />}` on its `PageHeader`, an entry in `GUIDE_DOCS` (`web/src/features/shared/guides.ts`) with its docs page, and words in `Guides.pages`; `quick-guides.test.tsx` fails until all three agree.
- **HANDOFF.md:** a bullet under the latest work with:
  - what was built and where (files, routes, migrations);
  - how it was checked (tests by name; anything run live);
  - what was **not** checked live;
  - known limits.
  Move finished items out of "Next" and "Ideas".
- **AGENTS.md / src/AGENTS.md / web/AGENTS.md:** update them when you add a module, a convention or a gotcha that will bite the next person.
- **docs/CODEMAP.md:** update it when a main flow changes (sessions, events, auth, tools).

## 3. Running app

Restart the dev server when the change touched migrations, the worker or server code (`run-scraptron`). Rebuild the web if the UI changed. Check the log for errors after the start.

## 4. Commit

```bash
git add -A && git status --short      # check nothing unexpected (no .env, no secrets, no target/)
git commit -F - <<'MSG'
feat: short summary in the imperative (≤ 72 chars)

- what changed, for people
- what changed in the code, where it matters
- fixes found on the way

Co-Authored-By: <the assistant attribution line given in the session, if any>
MSG
```

- Use the types `feat`, `fix`, `docs`, `refactor`, `test`, `chore`.
- Don't push, open PRs, deploy or create cloud or GitHub resources unless the owner asked.

## 5. Report

Tell the owner, briefly:
- what they can do now, and where in the app;
- which docs changed (README sections, landing pages, quick guides), or why none did;
- what was checked;
- what wasn't checked live;
- anything they need to do (refresh, restart a remote worker).
