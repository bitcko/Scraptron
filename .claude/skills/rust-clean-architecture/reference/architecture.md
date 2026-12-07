# Architecture Reference — Rust

Replace `Article` with your entity; crate names with yours.

## Stack

| Concern    | Crate                                          |
| ---------- | ---------------------------------------------- |
| Web        | `axum`, `tower`, `tower-http`                  |
| DB         | `sqlx` (postgres, `migrate!`, offline `query!` optional) |
| Async      | `tokio`, `async-trait`                         |
| Errors     | `thiserror` (libs), `anyhow` only in `main`    |
| Serde      | `serde`, `serde_json`                          |
| OpenAPI    | `utoipa`                                       |
| Telemetry  | `tracing`, `tracing-subscriber`                |
| Testing    | `#[sqlx::test]`, `tower::ServiceExt`           |

Share versions via `[workspace.dependencies]`; share lints via `[workspace.lints]`:

```toml
[workspace.lints.rust]
unsafe_code = "forbid"
[workspace.lints.clippy]
unwrap_used = "warn"
```

---

## domain

Pure types and rules. Compiles without `tokio`/`sqlx`.

```rust
// domain/src/article.rs
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ArticleId(pub Uuid);

#[derive(Debug, Clone)]
pub struct Article {
    id: ArticleId,
    author: UserId,
    title: String,
}

impl Article {
    pub const MAX_TITLE: usize = 120;

    pub fn new(author: UserId, title: &str) -> Result<Self, DomainError> {
        let title = title.trim();
        if title.is_empty() || title.chars().count() > Self::MAX_TITLE {
            return Err(DomainError::InvalidTitle);
        }
        Ok(Self { id: ArticleId(Uuid::new_v4()), author, title: title.to_owned() })
    }

    /// Rebuild from storage; adapters only.
    pub fn restore(id: ArticleId, author: UserId, title: String) -> Self { Self { id, author, title } }

    pub fn id(&self) -> ArticleId { self.id }
    pub fn title(&self) -> &str { &self.title }
    pub fn is_owned_by(&self, user: UserId) -> bool { self.author == user }
}
```

```rust
// domain/src/error.rs
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum DomainError {
    #[error("invalid title")]
    InvalidTitle,
    // …
}
```

Money is `i64` minor units + ISO 4217 code. Time zone, currency and country are
data on the entity, not enums in code.

---

## application

### Ports

```rust
// application/src/article/ports.rs
#[async_trait::async_trait]
pub trait ArticleRepository: Send + Sync {
    async fn get(&self, id: ArticleId) -> Result<Option<Article>, AppError>;
    async fn list_by_author(&self, author: UserId) -> Result<Vec<Article>, AppError>;
    async fn insert(&self, article: &Article) -> Result<(), AppError>;
}
```

Return domain types, never row structs. `Option` for "maybe absent"; let the use
case decide whether absent is `NotFound`.

### Use cases

```rust
// application/src/article/service.rs
#[derive(Clone)]
pub struct ArticleService {
    repo: Arc<dyn ArticleRepository>,
}

impl ArticleService {
    pub fn new(repo: Arc<dyn ArticleRepository>) -> Self { Self { repo } }

    pub async fn create(&self, user: UserId, title: &str) -> Result<Article, AppError> {
        let article = Article::new(user, title)?;   // DomainError -> AppError via From
        self.repo.insert(&article).await?;
        Ok(article)
    }

    pub async fn get_owned(&self, user: UserId, id: ArticleId) -> Result<Article, AppError> {
        let a = self.repo.get(id).await?.ok_or(AppError::NotFound)?;
        if !a.is_owned_by(user) { return Err(AppError::NotFound); } // don't reveal existence
        Ok(a)
    }
}
```

Authorization lives here (or in a domain policy), so every entry point — HTTP,
CLI, worker — gets it.

### Errors

```rust
// application/src/error.rs
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("not found")]            NotFound,
    #[error("forbidden")]            Forbidden,
    #[error("unauthorized")]         Unauthorized,
    #[error("conflict: {0}")]        Conflict(&'static str),
    #[error(transparent)]            Domain(#[from] DomainError),
    #[error("internal")]             Internal(#[source] Box<dyn std::error::Error + Send + Sync>),
    #[error("unavailable")]          Unavailable(#[source] Box<dyn std::error::Error + Send + Sync>),
}

impl AppError {
    /// Stable machine code — clients match on this.
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::Forbidden => "forbidden",
            Self::Unauthorized => "unauthorized",
            Self::Conflict(c) => c,
            Self::Domain(DomainError::InvalidTitle) => "invalid_title",
            Self::Internal(_) => "internal",
            Self::Unavailable(_) => "unavailable",
        }
    }
}
```

Match `DomainError` exhaustively (no `_ =>`) so adding a variant forces a code.

---

## infrastructure

Adapters implement ports. Row structs and SQL are private.

```rust
// infrastructure/src/article.rs
pub struct PgArticleRepository { pool: PgPool }

#[derive(sqlx::FromRow)]
struct Row { id: Uuid, author_id: Uuid, title: String }

impl From<Row> for Article {
    fn from(r: Row) -> Self { Article::restore(ArticleId(r.id), UserId(r.author_id), r.title) }
}

#[async_trait::async_trait]
impl ArticleRepository for PgArticleRepository {
    async fn get(&self, id: ArticleId) -> Result<Option<Article>, AppError> {
        let row = sqlx::query_as::<_, Row>("SELECT id, author_id, title FROM articles WHERE id = $1")
            .bind(id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(row.map(Into::into))
    }
    // …
}

pub(crate) fn db_err(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::PoolTimedOut | sqlx::Error::Io(_) => AppError::Unavailable(Box::new(e)),
        // translate named constraints to Conflict, e.g. reservations_no_overlap
        sqlx::Error::Database(d) if d.constraint() == Some("articles_title_key") =>
            AppError::Conflict("duplicate_title"),
        _ => AppError::Internal(Box::new(e)),
    }
}
```

Database constraints are the final guard for races (unique, exclusion); catch the
named constraint and map it — don't pre-check then insert.

### Transactions and side effects

Open one transaction per use case when several writes must be atomic. Either pass
`&mut Transaction` into repo methods (Postgres-aware port) or expose a
`UnitOfWork` port whose closure gets transactional repositories. Enqueue emails
into an outbox table **inside the same transaction**; a worker sends them. Never
send mail from a request.

---

## api (composition root)

### AppState

```rust
#[derive(Clone)]
pub struct AppState {
    pub articles: ArticleService,
    // one service per aggregate, plus config/auth keys
}
```

### main

```rust
let pool = infrastructure::connect(&cfg.database_url).await?;
let articles = ArticleService::new(Arc::new(PgArticleRepository::new(pool.clone())));
let state = AppState { articles /* … */ };
let app = Router::new().merge(article::router()).with_state(state);
```

Subcommands (`migrate | serve | openapi`) live here. Tests build `AppState` with
fakes and call `app(state)` without a socket.

### Handlers

```rust
#[utoipa::path(post, path = "/articles", request_body = CreateArticleBody,
    responses((status = 201, body = ArticleDto), (status = 422, body = Problem)))]
pub async fn create(
    State(s): State<AppState>,
    user: CurrentUser,
    Json(body): Json<CreateArticleBody>,
) -> Result<(StatusCode, Json<ArticleDto>), ApiError> {
    let a = s.articles.create(user.id, &body.title).await?;
    Ok((StatusCode::CREATED, Json(a.into())))
}
```

Extract → one use-case call → map. Nothing else.

### Edge errors

```rust
pub struct ApiError(AppError);
impl From<AppError> for ApiError { fn from(e: AppError) -> Self { Self(e) } }

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, title) = match &self.0 {
            AppError::NotFound => (StatusCode::NOT_FOUND, "Not found"),
            AppError::Unauthorized => (StatusCode::UNAUTHORIZED, "Unauthorized"),
            AppError::Forbidden => (StatusCode::FORBIDDEN, "Forbidden"),
            AppError::Conflict(_) => (StatusCode::CONFLICT, "Conflict"),
            AppError::Domain(_) => (StatusCode::UNPROCESSABLE_ENTITY, "Invalid request"),
            AppError::Internal(e) | AppError::Unavailable(e) => {
                tracing::error!(error = ?e, "request failed");
                (StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong") // no detail
            }
        };
        problem_json(status, self.0.code(), title)
    }
}
```

`Unavailable` should map to 503; `Internal` to 500 — both without detail.

---

## Testing strategy

| Level          | Where                         | Uses                               |
| -------------- | ----------------------------- | ---------------------------------- |
| Domain         | `domain` `#[cfg(test)]`       | nothing                            |
| Use case       | `application` tests           | `InMemory*` fakes                  |
| Adapter        | `infrastructure/tests`        | `#[sqlx::test(migrator = "…")]`    |
| HTTP           | `api/tests`                   | router + `oneshot`, fakes or DB    |

`#[sqlx::test]` gives each test a throwaway database; `DATABASE_URL` must point to
a server that can create databases. Put `app()/call()/sign_in()` helpers in
`api/tests/common/mod.rs`.

## Data flow

**Read:** request → extractor (auth) → handler → `ArticleService::get_owned` →
`dyn ArticleRepository` → `PgArticleRepository` (SQL) → row → `Article` →
authorization → DTO → JSON.

**Write:** handler → use case → domain constructor validates → repo `insert` in a
transaction (+ outbox row) → commit → `201`.

## Optional collapse for small services

Two crates (`domain`, `api`) with a `db` module is fine until a second adapter or
a CLI/worker needs the same use cases. Keep the *rules* (1–6) either way; add the
`application` crate when handlers start containing orchestration.
