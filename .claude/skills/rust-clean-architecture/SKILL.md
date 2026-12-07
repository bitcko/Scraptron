---
name: rust-clean-architecture
description: >-
  Scaffold and review Rust backend services (axum, sqlx, tokio) built with Clean
  Architecture / hexagonal layering in a Cargo workspace: an IO-free domain crate,
  an application crate of use cases and port traits, an infrastructure crate of
  adapters, and a thin api crate that is the composition root. Typed errors with
  thiserror, RFC 7807 at the edge, in-memory fakes for tests. Use when adding a
  Rust feature, wiring ports/adapters, enforcing crate boundaries, or reviewing
  Rust code against this architecture.
---

# Rust Clean Architecture (Hexagonal)

Clean Architecture for a Rust backend. Core ideas: the domain owns rules and contracts, outer layers implement them, errors carry codes
not display strings, and the entry point is the only place that knows every
concrete type.

> **Names:** examples use crates `domain`, `application`, `infrastructure`, `api`
> under `crates/`. Rename to match your workspace.

## When to use

- Start a Rust service with enforced layer boundaries.
- Add a feature (entity → port → use case → adapter → handler → route).
- Review Rust code for IO leaking into domain, business logic in handlers, or
  concrete types leaking across crates.

## Layer model

```
api ──► application ──► domain
 │           ▲
 └─► infrastructure ──┘   (implements application ports; depends on domain)
```

Dependencies point **inward**. `domain` depends on nothing in the workspace.
`api` is the composition root: the only crate that names both `application` and
`infrastructure`.

| Crate              | Contains                                             | May depend on                       | Must NOT depend on                          |
| ------------------ | ---------------------------------------------------- | ----------------------------------- | ------------------------------------------- |
| **domain**         | entities, value objects, rules, `DomainError`        | `serde`, `thiserror`, `time`/`chrono`, `uuid` | `tokio`, `sqlx`, `axum`, `reqwest`, any IO |
| **application**    | ports (traits), use cases, `AppError`                | `domain`, `async-trait`, `tracing`  | `sqlx`, `axum`, `reqwest`, `infrastructure`|
| **infrastructure** | sqlx repos, HTTP clients, mail/S3 adapters           | `domain`, `application`, `sqlx`, …  | `axum`, `api`                               |
| **api**            | axum routers, extractors, DTOs, OpenAPI, `main`      | all of the above                    | —                                           |

## Non-negotiable rules

**Layer boundaries**
1. `domain` has no IO and no async runtime. If it needs `tokio` or `sqlx`, the code belongs elsewhere.
2. Ports are traits defined in `application` (or `domain`), never in `infrastructure`.
3. Handlers contain no business logic: extract → call one use case → map to response. Rules live in `domain` or the use case.
4. Handlers never touch `sqlx::PgPool` or a concrete repository. They hold `Arc<dyn Port>` / use-case structs from `AppState`.
5. `infrastructure` never returns `sqlx::Error` upward — map to `AppError` (via `From` or explicitly) at the adapter boundary.
6. Only `api` (the composition root) constructs concrete adapters.

**Types**
7. Money is integer minor units + currency code, never floats. IDs are newtypes (`ListingId(Uuid)`), not bare `Uuid`/`String`.
8. Invalid states unrepresentable: parse-don't-validate in constructors (`Phone::parse`, `Money::new`). Entity fields that must hold an invariant are private with getters.
9. API DTOs (`serde`/`utoipa` structs) live in `api` and map to/from domain types with `From`/`TryFrom`. Domain types do not derive `ToSchema`.
10. No `unwrap()`/`expect()` outside tests and `main`. `unsafe_code = "forbid"` workspace-wide.

**Errors**
11. `domain`: `thiserror` enum (`DomainError`). `application`: `AppError` with a stable machine `code()` and `From<DomainError>`.
12. Only `api` turns `AppError` into HTTP: one `ApiError` → RFC 7807 `application/problem+json`. The `type` field is the stable code; changing one is a breaking change.
13. `Internal`/`Unavailable` never leak detail to the client; log with `tracing` including the source chain.
14. Never match on error `Display` text — match on variants/codes.

**Authorization & IO**
15. Every handler/use case performs its own authorization check (does this user own this resource?). Do not rely on routing alone.
16. Multi-step writes run in one transaction opened by the adapter (`UnitOfWork`/`tx` param); side effects (email) are enqueued inside it, never sent inline.
17. Queries are set-based; no N+1 loops over `await`. SQL stays in `infrastructure`.

**Async & state**
18. Port traits are `#[async_trait]` + `Send + Sync`, held as `Arc<dyn Trait>`. Use cases are plain structs taking ports in `new()`.
19. No global mutable state; no `lazy_static` singletons. Configuration is parsed once in `api` into a typed `Config`.

**Testing**
20. Use-case tests use in-memory fakes of ports (no DB). Adapter tests use `#[sqlx::test]` with throwaway databases. API tests drive the router with `tower::ServiceExt::oneshot`.
21. Domain tests are plain `#[test]` and need no setup.

**Lint & CI**
22. `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` must pass.
23. Every route has its OpenAPI attribute and registration; generated spec is committed and drift-checked.

## Adding a feature (overview)

For entity `Article`:

1. `domain/src/article.rs` — entity, `ArticleId`, invariants, `DomainError` variants.
2. `application/src/article/ports.rs` — `ArticleRepository` trait.
3. `application/src/article/service.rs` — use cases (`CreateArticle`, `ListArticles`) with authorization.
4. `application/src/error.rs` — add any new `AppError` variants/codes.
5. `infrastructure/src/article.rs` — `PgArticleRepository` implementing the port.
6. `infrastructure/migrations/<ts>_articles.sql` — schema + constraints.
7. `application/src/article/fake.rs` (`#[cfg(test)]` or `testing` feature) — `InMemoryArticleRepository`.
8. `api/src/article.rs` — DTOs, handlers with `#[utoipa::path]`, `router()`.
9. `api/src/state.rs` + `main.rs` — construct adapter, build service, add to `AppState`, `.merge(article::router())`.
10. `api/src/openapi.rs` — register paths + schemas; regenerate spec.
11. Tests: domain unit, use case with fake, adapter `#[sqlx::test]`, API `oneshot`.

Run `scripts/scaffold_feature.sh Article` to generate 1, 2, 3, 5, 7, 8 as stubs.
Full code for every step: **`reference/add-feature.md`**.

## Project structure

```
backend/
├── Cargo.toml                       # [workspace], shared lints, deps
└── crates/
    ├── domain/src/
    │   ├── lib.rs
    │   ├── error.rs                 # DomainError
    │   ├── money.rs  geo.rs  …      # value objects
    │   └── article.rs               # one module per aggregate
    ├── application/src/
    │   ├── lib.rs
    │   ├── error.rs                 # AppError + code()
    │   └── article/{mod.rs, ports.rs, service.rs, fake.rs}
    ├── infrastructure/
    │   ├── migrations/
    │   └── src/{lib.rs, pool.rs, article.rs, mail.rs, storage.rs}
    └── api/src/
        ├── main.rs                  # subcommands: migrate | serve | openapi
        ├── config.rs                # typed env Config
        ├── state.rs                 # AppState { services }
        ├── error.rs                 # ApiError → problem+json
        ├── auth.rs                  # extractors (CurrentUser, MaybeUser)
        ├── openapi.rs
        └── article.rs               # DTOs + handlers + router
```

## Reference files

- **`reference/architecture.md`** — stack, ports/adapters, error flow, transactions, composition root, testing strategy, data flow.
- **`reference/add-feature.md`** — the 11-step walkthrough with copy-paste code.
- **`reference/review-checklist.md`** — pre-submit checklist.
- **`scripts/scaffold_feature.sh`** — generates stub files from a name.
