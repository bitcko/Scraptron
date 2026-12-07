---
name: finish-change
description: Close out a Scraptron change - full checks (Rust build and tests, web typecheck, tests and build), README and HANDOFF updates, restart of the dev server, and a commit in the project's style. Use at the end of every feature or fix, before saying it is done.
---

# Finish a change

## 1. Checks (all must pass)

```bash
cargo build 2>&1 | grep -E "^(warning|error)"     # nothing
cargo clippy --all-targets -- -D warnings          # no warnings
cargo test 2>&1 | grep -E "^test result|FAILED|panicked"
cd web && npx tsc -b --noEmit && npm run lint && npx vitest run && npx vite build
```

- If a test fails, fix the cause. Don't loosen the test to make it pass.
- New behaviour needs a new test (`backend-feature`, `web-feature`).
- For agent tools, also run `cargo test --lib tool_lists` and check the live `scraptron mcp` tool list (`agent-tool`).

## 2. Docs

- **README.md:** what people can now do and how, in the section for that area. Keep it about the product, not the code.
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
- what was checked;
- what wasn't checked live;
- anything they need to do (refresh, restart a remote worker).
