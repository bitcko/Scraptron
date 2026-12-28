# Chat-first shell, step 1: the server. Implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server can list, search, rename, pin and archive chats, start one on a picked worker and model, and change a chat's model, so step 2 can build the chat home on it.

**Architecture:** Two columns and an origin on `sessions`, a `session_marks` table for each person's pins, and a new `routes/chats.rs` for what the sidebar and the pickers need. Starting and continuing a chat stay in `sessions.rs`; the picker endpoint asks `pick_worker` itself, so it can't disagree with the start. A worker says in its `Hello` that it can change a Codex chat's model.

**Tech Stack:** Rust (Axum 0.8, sqlx/Postgres, tokio). No web change, no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-28-chat-first-shell-design.md` (sections 5 and 7, step 1)

## Checked before planning

Real turns on Codex 0.172 and Antigravity CLI 1.6:

| Tool | A named model on a resumed chat | No model named |
| --- | --- | --- |
| Codex (`thread/resume`) | takes effect | **keeps the chat's last model**, also with `null` |
| Antigravity (`--conversation --model`) | takes effect | no model is reported; the CLI's own default applies |

So "Default" on Codex must be sent by name: `config/read` → `config.model`, else the `isDefault` entry of `model/list`.

## Global Constraints

- New migration `migrations/0063_chat_history.sql`; never edit shipped ones.
- Not visible is 404 "… not found."; an admin gets nothing extra.
- Model names: at most 80 characters, no spaces, no leading `-`; checked on the way in and again before the command line. Local ones also pass `validate::is_local_model`.
- `GET /api/sessions` keeps its behaviour. Automatic starts set no model.
- The Product Owner and the Scrum Master take no worker and no model.
- History pages: 60, at most 200. Titles: 1 to 80 characters.
- `/chat/<id>` doesn't exist until step 2, so `notify::link_for` changes there, not here.

## Decisions the spec left open

- History returns `{items, next}`: `next` is the cursor for `before`, or null (instead of `more`).
- `origin` takes a comma-separated list, so the sidebar can leave out what nobody typed. `pinned=true` lists the pinned group.
- `before` for plans and changes is the id of the last decided one shown. A page with `before` holds decided ones only.
- `GET /api/sessions/options` also takes `model`, for a local model that only some machines have.
- `GET /api/sessions/{id}` also returns `pinned`, `archived` and `model_lock` (why the model can't change, or null).
- What a worker can do is kept in `workers.can`, so it is known while the worker is away.
- A new turn takes the chat out of everyone's archive.

## Review Focus

1. **A chat that gets a message while someone pages through the history.** Expected: no chat twice on a page and no error; the cursor holds values, not a row. Test in Task 2.
2. **Search text with `%`, `_` or `\`.** Expected: found literally. Test in Task 2.
3. **A model picked for an "automatic tool" CEO that belongs to another tool.** Expected: refused with the tool's name, not a failed chat. Test in Task 4.
4. **A chat between an agent's local and cloud models, after the agent was changed.** Expected: going back to "Default" is refused with the reason, never a silent move. Test in Task 5.
5. **Two people on one project, one archives.** Expected: the other still sees it. Test in Task 2.

---

### Task 1: Migration, origin and task titles

**Files:** Create `migrations/0063_chat_history.sql`. Modify `src/routes/sessions.rs`, `review.rs`, `retro.rs`, `issues.rs`. Test `tests/api.rs`.

**Interfaces, produces:** `Session { model: Option<String>, local_server: Option<String>, origin: String }`; `NewChat { model: Option<&'a str>, auto: bool }`; tables `session_marks`, column `workers.can TEXT[]`.

- [ ] Failing test `a_chat_says_where_it_came_from`: a person's chat is `person`; a started task's chat is `task` and its `title` is the task's title; a reviewer's chat is `auto`; an `ask_agent` chat is `agent`.
- [ ] Failing test `old_chats_get_their_origin_and_titles`: with rows as they were before, running the migration's two `UPDATE`s gives the same answers (linked review and retrospective → `auto`, task → `task` and its title, first message by an agent → `agent`, else `person`).
- [ ] Migration; `origin` has `DEFAULT 'person'` and a CHECK; `model` and `local_server` are null together (CHECK); index `sessions (user_id, updated_at DESC)`.
- [ ] `start_chat` stores origin: `auto`, else `agent` (from_agent), else `task`, else `person`; review, retro and issues set `auto`.
- [ ] Tests pass; commit `feat(server): chats say where they came from`.

### Task 2: History and marks

**Files:** Create `src/routes/chats.rs` (merged into the sessions router). Modify `src/hub.rs`, `src/routes/workers.rs` (SSE filter), `sessions.rs` (detail; a new turn clears archives).

**Interfaces, produces:** `GET /api/sessions/history?mine&origin&agent_id&project_id&worker_id&status&archived&pinned&q&before&limit` → `{items: [Session + pinned + archived], next}`; `PUT /api/sessions/{id}/mark {pinned?, archived?}` → `{pinned, archived}`; `UiEvent::Mark { user_id, session_id, pinned, archived }`.

- [ ] Failing test `history_shows_only_what_you_may_see`: owner, viewer, workspace member, and an admin without an invite (sees nothing; mark answers 404).
- [ ] Failing test `history_pages_and_searches`: `limit=2` over 5 chats gives 2+2+1 with no repeats, also when a chat on page 1 is touched in between; `q` finds by title, agent and project name; `q=100%` finds only "100% done"; a broken `before` is 400.
- [ ] Failing test `pins_and_archives_are_your_own`: another member still sees an archived chat; `archived=true` lists it; a new turn brings it back; the event reaches only its person.
- [ ] Implement; tests pass; commit `feat(server): chat history with search, pins and archive`.

### Task 3: Rename

**Interfaces, produces:** `PATCH /api/sessions/{id} {title?, model?}` → `Session` (model in Task 5).

- [ ] Failing test `a_chat_can_be_renamed`: 1 to 80 characters, else 400; viewer refused; someone whose chat runs on another's worker refused (`require_driver`); `updated_at` unchanged, so the list doesn't jump.
- [ ] Implement; commit `feat(server): rename a chat`.

### Task 4: Pick the worker and the model at the start

**Files:** Modify `sessions.rs` (`NewSession.model`, `start_chat`, `pick_worker`, `choose_worker`, split `agent_spec` out of `specs`), `manager.rs` (`ChatBody`), `validate.rs` (`model`), `agents.rs` and `manager.rs` settings (use it), `chats.rs` (options).

**Interfaces, produces:**
- `validate::model(&str) -> Result<String, AppError>`
- `GET /api/sessions/options?agent_id&project_id&model` → `{default_model, local, any: {ok, why}, fixed: {worker_id, worker_name, why} | null, workers: [{id, name, online, ok, why, tool, models}]}`

- [ ] Failing test `a_chats_own_model_reaches_the_worker`: `ServerMsg::Run.agent.model` is the picked one at the start and on the next turn, also after the agent moved to another tool; bad names are 400.
- [ ] Failing test `the_ceo_runs_where_you_picked`: the picked own worker is used; an offline one, one without a tool, someone else's (404) and one against the manager's own account are refused; no worker given keeps today's choice; Review Focus 3.
- [ ] Failing test `assistants_take_no_worker_or_model`: Product Owner and Scrum Master, 400.
- [ ] Failing test `the_picker_and_the_start_agree`: for offline, full, missing tool, a share that doesn't allow the tool, a used-up monthly cap, a folder project and a project account, `options.workers[i].ok` equals whether `POST /api/sessions` succeeds, with the same words.
- [ ] `options` calls `pick_worker(…, Some(w))` for each worker the person may run on and turns its refusal into `why`.
- [ ] Commit `feat(server): pick a chat's worker and model`.

### Task 5: Change the model of a chat

**Files:** Modify `chats.rs`, `protocol.rs` (`Hello.can: Vec<String>`, `#[serde(default)]`), `worker/mod.rs`, `worker/codex.rs`, `routes/workers.rs`. Test `tests/api.rs`, `tests/worker.rs`.

**Interfaces, produces:** `protocol::CHANGE_MODEL = "change_model"`; `PATCH` with `model: null` goes back to the agent's own.

- [ ] Failing API test `a_chats_model_can_change`: next `Run` carries it; `null` goes back; Codex on a worker without `change_model` is refused with "Update this worker to change the model." and `model_lock` says so; Review Focus 4; a local chat takes only that server's models on its machine.
- [ ] Failing worker test `codex_resumes_with_the_chosen_model`: a stand-in `codex app-server` logs requests; the resume carries the new model, and with none the default's name.
- [ ] Implement; commit `feat: change a chat's model on its next message`.

### Task 6: Plans and changes by chat

**Files:** Modify `manager.rs` (`list_plans`), `manager_org.rs` (`list_changes`, `Change.pm_session_id`).

- [ ] Failing test `waiting_plans_are_never_cut`: 60 waiting and 60 decided → the first page has all 60 waiting and 50 decided, `before` gives the other 10 and no waiting ones; `session_id` gives one chat's. The same for changes.
- [ ] Implement; commit `feat(server): plans and changes by chat, waiting ones in full`.

### Task 7: Finish

- [ ] README, landing docs, `src/AGENTS.md`, `docs/CODEMAP.md`, HANDOFF.
- [ ] `make check`, all Rust tests, a review of the whole branch, and a live check on a throwaway server: a Claude Code and a Codex chat that change model midway.
