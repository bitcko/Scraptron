# Pre-Submit Review Checklist — Rust

## Crate boundaries
- [ ] `domain/Cargo.toml` has no `tokio`, `sqlx`, `axum`, `reqwest`.
- [ ] `application/Cargo.toml` has no `sqlx`, `axum`, `reqwest`, `infrastructure`.
- [ ] `infrastructure` does not depend on `axum` or `api`.
- [ ] Only `api` constructs concrete adapters.
- [ ] `cargo tree -p domain` shows no IO crates.

## Domain
- [ ] Invariants enforced in constructors; fields private where an invariant holds.
- [ ] IDs are newtypes; money is integer minor units + currency; no floats for money.
- [ ] `DomainError` is a `thiserror` enum; no `String` errors.
- [ ] No country/currency/timezone enums — they are data.
- [ ] Unit tests cover the rules and edge cases.

## Application
- [ ] Ports are traits in `application`, `Send + Sync`, held as `Arc<dyn …>`.
- [ ] Ports return domain types, not rows or DTOs.
- [ ] Authorization checked in the use case (foreign resource → `NotFound` or `Forbidden` deliberately).
- [ ] `AppError::code()` match is exhaustive; any new code documented (clients match on it).
- [ ] Side effects (email, webhooks) enqueued in the transaction, not sent inline.

## Infrastructure
- [ ] Row structs private to the adapter; mapped to domain with `From`/`restore`.
- [ ] `sqlx::Error` mapped via `db_err`; named constraints → `Conflict`; pool/IO → `Unavailable`.
- [ ] Multi-write operations are transactional.
- [ ] No N+1: list endpoints are one set-based query.
- [ ] Migration added with `CHECK`/`UNIQUE`/FK/exclusion constraints matching domain rules.
- [ ] Indexes support the new queries (checked with `EXPLAIN` if non-trivial).

## API
- [ ] Handler = extract → single use-case call → map. No business branching.
- [ ] Auth extractor present on every non-public route.
- [ ] DTOs live in `api`; domain types don't derive `ToSchema`.
- [ ] `#[utoipa::path]` on the route **and** registered in `openapi.rs` (paths + schemas).
- [ ] `api/openapi.yaml` regenerated (drift test green).
- [ ] `Internal`/`Unavailable` responses contain no detail; error is logged with `tracing`.

## Safety & style
- [ ] No `unwrap()`/`expect()` outside tests/`main`; `unsafe` forbidden.
- [ ] No global mutable state; config parsed once into a typed struct.
- [ ] No blocking calls inside async fns (`std::fs`, heavy CPU) — use `spawn_blocking`.
- [ ] No `.await` while holding a `std::sync::Mutex` guard.
- [ ] Secrets never logged or serialized into errors.

## Testing & CI
- [ ] Use-case test with in-memory fake.
- [ ] Adapter test with `#[sqlx::test]`.
- [ ] HTTP test covers 401, authorization failure, validation failure, happy path.
- [ ] `cargo fmt --all --check` clean.
- [ ] `cargo clippy --workspace --all-targets -- -D warnings` clean.
- [ ] `cargo test --workspace` green.
