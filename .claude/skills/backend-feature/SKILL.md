---
name: backend-feature
description: Add or change a Scraptron server feature - a migration, a route with the right access checks and validation, live events, notifications - with an API test on real Postgres. Use for any change under src/routes, migrations or tests/api.rs.
---

# Backend feature (Rust, Axum, sqlx)

## 1. Schema

- Create `migrations/NNNN_short_name.sql` with the next number. Never edit a migration that has shipped.
- Add a comment above each table saying what it is for. Use `UUID PRIMARY KEY DEFAULT gen_random_uuid()` and `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. References: `ON DELETE CASCADE` for rows that belong to their parent, `SET NULL` for links that can go.
- Add an index for every lookup the routes do.
- Migrations run at server start and in every `sqlx::test`.

## 2. Route

- Put the route in the file for its resource in `src/routes/` (or a new file, registered in `routes/mod.rs` with `pub mod x;` and `.merge(x::router())`). Paths use `{id}` (Axum 0.8).
- Handler shape:

```rust
async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<Body>) -> ApiResult<Json<Thing>> {
    access::require_project(&s.db, &actor, project_id, Role::Editor).await?; // or visible_*, worker_access, actor.require_admin()
    let name = validate::text("Name", &b.name, 80)?;                         // every value from outside
    ...
}
```

- Request bodies: `#[derive(Deserialize)] #[serde(deny_unknown_fields)]`, with `#[serde(default)]` on optional fields.
- **Access:**
  - Anything the caller may not see answers `AppError::not_found("X")`.
  - Writes need `Role::Editor`; settings and membership need `Role::Manager`; company-wide settings need `actor.require_admin()`.
  - A worker's private data (its files) is for its owner only (`owner_id == actor.id`, or an ownerless local worker for admins).
- **Agent tool routes** live under `/pm/...` and take `Extension(pm): Extension<PmSession>`. Find the session's person with `pm_actor` in `manager.rs` (manager only) or a `caller()` helper (any session), then check access as that person.
- **Errors:** `AppError::bad` (400), `Conflict` (409: busy, offline, already exists), `Forbidden` (403), `not_found` (404). Write the message for a person: what's wrong and what to do.
- **Activity log:** `crate::activity::log(&mut *tx, Entry { kind: "thing.done", message, .. })` for things people should see in Activity.
- **Live updates:** `s.hub.emit(UiEvent::…)`. A new `UiEvent` variant needs a case in the SSE filter in `routes/workers.rs` (`events`), mapped to a session or a person.
- **Notifications:** `crate::notify::notify(&s, user, notify::New { kind, title, body, link, .. })`. A new `kind` must also be added to the web `NotificationSchema` enum and `KIND_ICON`.

## 3. Test (`tests/api.rs`)

```rust
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn things_do_what_people_expect(db: PgPool) {
    let state = AppState { db: db.clone(), security: Arc::new(Security::new(TOKEN.into(), 4780, false)), hub: Default::default(),
        net: Default::default(), app_net: Default::default(), web_dir: None, claude_agents_dir: no_agents() };
    let app = scraptron::app(state.clone());
    setup(&app).await;
    let (s, v) = Call::new("POST", "/api/things").json(json!({"name": "A"})).send(&app).await;
    assert_eq!(s, StatusCode::CREATED, "{v}");
}
```

- Test what a person would notice: the happy path, the refusals (wrong role → 404/403, bad input → 400), and what other people must not see. To get a second person, insert a `users` row.
- **Agents' tool calls:** add the headers `x-scraptron-pm-session` and `x-scraptron-pm-token: security.pm_token_for(sid)` (see `agents_remember_between_chats`).
- **Workers:** fake one with an mpsc channel and `state.hub.connect(wid, tx)` (see `fake_worker` and `messages_sent_while_working_wait_and_go_together`).
- Run it: `cargo test --test api things_do`. The SQL in `query_as` is only checked when it runs, so make sure the test hits every query you wrote.

## 4. Finish

Restart the dev server (`run-scraptron`) so the migration applies, then follow `finish-change`.
