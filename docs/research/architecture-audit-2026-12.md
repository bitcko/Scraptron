# Architecture and code-quality audit (2026-12-06)

What was checked: the web app against its own MVVM rules ([web/AGENTS.md](../../web/AGENTS.md)), the server against [src/AGENTS.md](../../src/AGENTS.md), and both against the `code-review-skill` checklists (architecture, React, Rust, universal quality). Tools: `oxlint`, `cargo clippy --all-targets`, and greps over `web/src` and `src` at `bde9047`.

Severity: 🔴 must fix · 🟡 should fix · 🟢 nice to have.

## Status (branch `docs/architecture-audit`)

| Item | Status |
| --- | --- |
| W6 lint | **Fixed.** `oxlint` now gives 0 warnings (51 before) and `npm run lint` uses `--deny-warnings`: `watch()` became `useWatch`; hooks, contexts and helpers moved out of component files; state copied from props in effects is now derived, or reset while rendering. The six effects that sync an outside store (react-hook-form `reset` in four dialogs, and DOM reads in `Select` and `useFloating`) keep a disable comment that says why. |
| W8 `useRepositories` path | **Fixed.** The re-export in `composition/providers.tsx` is gone; every import uses `@/composition/repositories`. |
| W10 strings | **Fixed.** `ui/markdown.tsx` takes its words from `en.json` (`Markdown`). The local fake's `'claude'` check stays: it imitates one tool's import on purpose. |
| S3 CI | **Added** `.github/workflows/ci.yml`: server (build, clippy `-D warnings`, tests on Postgres 17), web (typecheck, lint, tests, build), landing. It has not run yet, because nothing is pushed. |
| S4 clippy | **Fixed.** 0 warnings: 11 auto-fixes, plus type aliases for SQL rows, `IssuesAnswer`, `notify::Recipient`, a boxed `AgentSpec` in `ServerMsg::Run` (the JSON is unchanged) and a simpler language check. `make check` now runs clippy and web lint. |
| W1–W5, W7, W9, S1, S2, S5, S6 | Open. |


## Summary

| # | Area | Gap | Severity |
| --- | --- | --- | --- |
| W1 | Web | About 20 components read and write through repositories directly, bypassing view models | 🟡 |
| W2 | Web | Eight features have no view model, and hook names are mixed | 🟡 |
| W3 | Web | The `['workers']` query is copied in 8 places | 🟡 |
| W4 | Web | Large components hold screen logic (board, chat, workers, auth) | 🟡 |
| W5 | Web | Side effects in components: toasts, `localStorage`, cache invalidation | 🟡 |
| W6 | Web | 51 `oxlint` warnings, and lint is not part of the checks | 🟡 |
| W7 | Web | Shared view-model code imports from `ui/` | 🟢 |
| W8 | Web | `useRepositories` is exported from two modules | 🟢 |
| W9 | Web | Very large files: the in-memory repositories and the models | 🟢 |
| W10 | Web | One string is hardcoded instead of coming from `en.json`, and the local fake checks for `'claude'` directly | 🟢 |
| S1 | Server | Route files mix HTTP, business rules and SQL; the largest is 1,870 lines | 🟡 |
| S2 | Server | Several functions are 150–290 lines long | 🟡 |
| S3 | Server | No CI runs tests, clippy or lint on pushes or PRs | 🟡 |
| S4 | Server | 20 clippy warnings | 🟢 |
| S5 | Server | 94 `lock().unwrap()` calls, so one panic while a lock is held poisons it and later calls panic too | 🟢 |
| S6 | Server | `tests/api.rs` is one 5,223-line file | 🟢 |

No 🔴 found. Security rules were not fully audited handler by handler (see the end of this document).

---

## Web (MVVM)

### W1 🟡 Components bypass the view model

The rule: *components get data and callbacks from the view model and call no repository directly; small read-only features may use `useRepositories()` + `useQuery`.* These files call `useRepositories()` together with `useQuery`, `useAction` or `useQueryClient`, and most of them also **write**:

| File | Reads | Writes |
| --- | --- | --- |
| `features/people/security-screen.tsx` | 2FA status | start/enable/disable 2FA, plus `invalidateQueries` |
| `features/tasks/components/assign-wizard.tsx` | workers, open tasks | save assignment |
| `features/tools/tools-screen.tsx` | MCP servers | save, delete |
| `features/tools/skills-card.tsx` | skills | save, delete, import |
| `features/teams/components/team-roles-dialog.tsx` | team people | add, set role, remove, agent role |
| `features/people/backups-card.tsx` | backups | save, back up now |
| `features/people/access-tokens-card.tsx` | tokens | create, revoke |
| `features/people/health-card.tsx` | health | yes |
| `features/notifications/components/devices-card.tsx` | devices | yes |
| `features/manager/components/manager-settings.tsx` | settings, workers | save |
| `features/projects/components/project-form.tsx` | workers, agents | adds agents from templates |
| `features/projects/components/link-repo-dialog.tsx`, `import-issues.tsx`, `folder-picker.tsx`, `repo-status.tsx` | yes | some |
| `features/agents/components/agent-form.tsx` | workers | — |
| `features/shell/app-shell.tsx` | running sessions, pending plans | — |
| `features/office/components/agent-tasks.tsx`, `features/files/files-card.tsx`, `features/memory/memory-panel.tsx` | yes | — (allowed: read-only) |

**Fix:** give each one a view model next to it (`use-security-view-model.ts`, `use-tools-view-model.ts`, `use-team-roles-view-model.ts`…) that owns the queries and `useAction`s. The component should take `vm` or props. The read-only ones can stay.

### W2 🟡 Features without a view model; mixed naming

- With `use-<x>-view-model.ts`: agents, chat, dashboard, manager, office, projects, tasks, teams, usage, workers.
- With a differently named hook: `auth/use-auth.ts`, `people/use-people.ts`, `scrum/use-scrum.ts`, `product-owner/use-product-owner.ts`, `notifications/use-notifications.ts`.
- With none: `tools/`, `files/`, `memory/`.

People also don't use `components/` the same way: `people/`, `tools/`, `scrum/` and `product-owner/` keep their components in the feature's top folder.

**Fix:** rename to `use-<x>-view-model.ts`, add one for `tools/`, and move the components into `components/`. This is a mechanical change; check that imports and tests still pass.

### W3 🟡 The `['workers']` query is duplicated

`useQuery({ queryKey: ['workers'], queryFn: … workers.list() })` appears in 8 files: `assign-wizard`, `use-chat-view-model`, `project-form`, `agent-form`, `use-agents-view-model`, `manager-settings`, `use-workers-view-model` and `live.tsx` (invalidation). If one copy's key or options drift, the cache splits.

**Fix:** a shared `useWorkersQuery(opts)` in `features/shared/queries.ts`, and the same for other repeated keys (`['agents']`, `['projects']`).

### W4 🟡 Large components with screen logic

| File | Lines | React hooks |
| --- | --- | --- |
| `tasks/components/kanban-board.tsx` | 536 | 15 |
| `chat/components/chat-panel.tsx` | 487 | 9 |
| `workers/workers-screen.tsx` | 376 | 9 |
| `auth/auth-screens.tsx` | 315 | 7 |
| `tasks/components/assign-wizard.tsx` | 299 | — |

**Fix:** move the state machines (drag and selection, composer and attachments, wizard steps) into hooks (`use-board.ts` already does this for the board's drop logic), and split the views into smaller presentational parts.

### W5 🟡 Side effects in components

- `toast` is called directly in `chat/components/chat-panel.tsx:104` and `projects/components/project-form.tsx:122`. It belongs in the view model, or should go through `useAction`'s success text.
- `localStorage` is read and written in `office/components/office-screen.tsx:48,68` (sci-fi toggle) and `shell/app-shell.tsx:69,81` (sidebar collapse). **Fix:** a small `usePreference(key, default)` hook (or a preferences repository), so tests and local mode don't touch storage.
- `security-screen.tsx:70` calls `qc.invalidateQueries` from the view.

### W6 🟡 Lint warnings, and lint is not in the checks

`npx oxlint src` gives 51 warnings and 0 errors:

- 16 `react(set-state-in-effect)`, e.g. `workers/workers-screen.tsx:164`, `tools/tools-screen.tsx:80`, `office/components/office-screen.tsx:73`. These are cascading renders; derive the value or set it from the event instead.
- 16 `react(only-export-components)`, e.g. `assign-wizard.tsx:23`. Move constants and helpers out of component files.
- 13 `react(incompatible-library)`: react-hook-form `watch()`. Use `useWatch` instead.
- 10 `// eslint-disable … exhaustive-deps` comments that silence real dependency gaps (`combobox.tsx:104,109`, `use-board.ts:157`, `task-form.tsx:64`, `tools-screen.tsx:88`, `skills-card.tsx:84`, `chat-panel.tsx:82`, `office-screen.tsx:41,64`, `project-screen.tsx:48`).
- 1 each: `no-unused-vars`, `no-useless-escape`, `no-control-regex`, `refs`, `purity`.

`npm run lint` exists but is not in the AGENTS.md "before you commit" list, `make check`, or any CI. **Fix:** clear the warnings, then add `npm run lint` (with `--deny-warnings` once at zero) to `make check` and the commit checklist.

### W7 🟢 Shared view-model code depends on `ui/`

`features/shared/use-action.ts:7` and `features/chat/use-attachments.ts:6` import `errorMessage` from `@/ui/error-message`. Code above the view layer should not reach into the UI kit. **Fix:** move `errorMessage` to `domain/services` or `features/shared`.

### W8 🟢 Two import paths for `useRepositories`

It is imported 34 times from `@/composition/providers` (a re-export) and 6 times from `@/composition/repositories`. **Fix:** keep one path; drop the re-export or use it everywhere.

### W9 🟢 Very large files

- `data/repositories/scraptron-repositories.local.ts`: 1,055 lines, every in-memory repository in one file.
- `data/repositories/scraptron-repositories.impl.ts`: every remote repository in one file.
- `domain/models/index.ts`: 813 lines.
- `domain/repositories/index.ts`: 333 lines.

**Fix:** one file per repository (`agents.local.ts`, `agents.impl.ts`…) and models per area, re-exported from `index.ts` so imports don't change.

### W10 🟢 Small rule breaks

- `ui/markdown.tsx:190` has `aria-label="Copy code"` hardcoded instead of taken from `en.json`.
- `data/repositories/scraptron-repositories.local.ts:441` checks `tool === 'claude'`. The rule is to use the `Record<Provider, …>` maps, not hardcoded tool names.

---

## Server (Rust)

### S1 🟡 Routes mix HTTP, business rules and SQL

The documented layering is `routes/` (HTTP), `access.rs`, `validate.rs` and `models.rs`. In practice the route files also hold the domain logic and the SQL. There are about 400 `sqlx::query*` calls in `routes/`:

| File | Lines | SQL calls |
| --- | --- | --- |
| `routes/sessions.rs` | 1,870 | 58 |
| `routes/workers.rs` | 1,243 | 40 |
| `routes/manager.rs` | 1,045 | 42 |
| `routes/account.rs` | 679 | 39 |
| `routes/scrum.rs` | 642 | 35 |
| `routes/retro.rs` | 616 | 24 |

SQL is checked only by API tests, because the code uses no `query!` macros. Other modules (`scheduler.rs`, `memory.rs`, `notify.rs`) call into `routes::*` for domain functions such as `team::after_turn` and `review::start_review`, so `routes/` has become the domain layer.

**Fix (gradual, no rewrite):** split the largest files by concern into submodules, e.g. `routes/sessions/{http.rs, start.rs, queue.rs, branch.rs, briefs.rs}`. Move the functions other modules call (`start_chat`, `continue_inner`, `on_session_settled`, `team::*` delivery) into domain modules outside `routes/`, so `routes/` holds handlers only. A full hexagonal layout (the `rust-clean-architecture` skill) would also work, but it is a big change for little gain right now.

### S2 🟡 Long functions

Approximate lengths:

- `worker/mod.rs` `serve`: about 286 lines.
- `routes/workers.rs` `handle` (worker messages): about 239 lines.
- `routes/sessions.rs` `start_chat`: about 171 lines.
- `routes/retro.rs` `pm_finish`: about 167 lines.
- `routes/sessions.rs` `pick_worker`: about 152 lines.

**Fix:** extract one function per message variant or step. `handle` in particular should become `match m { … => on_status(..), … }`.

### S3 🟡 No CI checks

`.github/workflows/` has only `release.yml`. Tests, clippy, `tsc` and lint run only when someone remembers to. **Fix:** a `ci.yml` on push and PR with:

- Postgres as a service, then `cargo build`, `cargo clippy -- -D warnings` and `cargo test -- --test-threads=3`;
- `npm ci`, `tsc -b`, `vitest run`, `oxlint` and `vite build` in `web/`;
- the same for `landing/`.

### S4 🟢 Clippy warnings

`cargo clippy --all-targets` gives 17 warnings in the library and 3 in `tests/api`; `cargo clippy --fix` can apply 11 of them. By kind:

| Warning | Count |
| --- | --- |
| Very complex type (use a `type` alias) | 5 |
| Useless `format!` | 2 |
| Manual char comparison | 2 |
| Boolean expression can be simplified | 2 |
| Manual `.is_multiple_of()` | 2 |
| Too many arguments (8 of 7) | 1 |
| Large size difference between enum variants | 1 |
| `as_*` method takes `self` by value | 1 |
| `for` loop over a single element | 1 |
| `find().is_none()` | 1 |
| Unnecessary closure | 1 |
| Needless borrow | 1 |

**Fix:** run `cargo clippy --fix`, fix the rest by hand, and add clippy to the checks.

### S5 🟢 Lock poisoning

There are 94 `lock().unwrap()` calls on `std::sync::Mutex`. `hub.rs` has 39 `unwrap`/`expect` calls outside tests and `worker/sessions.rs` has 36. If one thread panics while holding a lock, every later `lock().unwrap()` on it panics too. **Fix:** a small helper (`fn lock<T>(m: &Mutex<T>) -> MutexGuard<T> { m.lock().unwrap_or_else(|e| e.into_inner()) }`), with no new dependency.

### S6 🟢 `tests/api.rs` is one 5,223-line file

**Fix:** `tests/api/main.rs` with `mod common;` (`world`, `Call`, `setup`, fake workers) and one module per area (sessions, workers, scrum, review, people…). Navigation gets easier, and compile errors point at the right file.

---

## Not checked, or checked and fine

- **Access checks:** a rough scan flagged handlers in `review.rs`, `retro.rs`, `team.rs` and `security.rs` that have no visible `access::` call. A spot check of `review.rs` showed they go through `task_for`, which does check access. The others are mostly internal helpers or public sign-in flows. No confirmed gap, but no full handler-by-handler security audit was done either (`/security-review` would be the next step).
- **Layer direction is clean:** nothing in `domain/` imports `data`, `features`, `ui` or React; `data/` doesn't import `features` or `ui`; `ui/` doesn't import `features`, `data` or `composition`.
- **TypeScript:** no `any`, no `@ts-ignore`, and no `dangerouslySetInnerHTML`.
- **Tests:** 45 web test files and wide API and worker test suites exist. Coverage per feature was not measured.

## Suggested order of work

1. S3 (CI) and W6 / S4 (clear lint and clippy, then enforce them), so the rest stays fixed.
2. W1 + W2 (view models for the bypassing components, consistent naming), with W3 and W5 along the way.
3. W4 (split the large components).
4. S1 + S2 (split `sessions.rs`, `workers.rs` and `manager.rs`; shorten `handle` and `serve`).
5. The 🟢 items when touching those files.
