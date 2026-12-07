# Adding a Feature — Full Walkthrough (Rust)

Entity: `Article`. `scripts/scaffold_feature.sh Article` generates steps 1, 2, 3, 5, 7, 8 as stubs.
Adjust crate names and `use` paths to your workspace.

---

### 1 — Domain entity

`crates/domain/src/article.rs`

```rust
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{error::DomainError, user::UserId};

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

    pub fn restore(id: ArticleId, author: UserId, title: String) -> Self {
        Self { id, author, title }
    }

    pub fn id(&self) -> ArticleId { self.id }
    pub fn author(&self) -> UserId { self.author }
    pub fn title(&self) -> &str { &self.title }
    pub fn is_owned_by(&self, user: UserId) -> bool { self.author == user }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_blank_title() {
        assert_eq!(Article::new(UserId(Uuid::nil()), "  ").unwrap_err(), DomainError::InvalidTitle);
    }
}
```

Register in `domain/src/lib.rs`: `pub mod article;`. Add `InvalidTitle` to `DomainError`.

### 2 — Port

`crates/application/src/article/ports.rs`

```rust
use domain::{article::{Article, ArticleId}, user::UserId};
use crate::error::AppError;

#[async_trait::async_trait]
pub trait ArticleRepository: Send + Sync {
    async fn get(&self, id: ArticleId) -> Result<Option<Article>, AppError>;
    async fn list_by_author(&self, author: UserId) -> Result<Vec<Article>, AppError>;
    async fn insert(&self, article: &Article) -> Result<(), AppError>;
}
```

### 3 — Use cases

`crates/application/src/article/service.rs`

```rust
use std::sync::Arc;
use domain::{article::{Article, ArticleId}, user::UserId};
use super::ports::ArticleRepository;
use crate::error::AppError;

#[derive(Clone)]
pub struct ArticleService {
    repo: Arc<dyn ArticleRepository>,
}

impl ArticleService {
    pub fn new(repo: Arc<dyn ArticleRepository>) -> Self { Self { repo } }

    pub async fn create(&self, user: UserId, title: &str) -> Result<Article, AppError> {
        let article = Article::new(user, title)?;
        self.repo.insert(&article).await?;
        Ok(article)
    }

    pub async fn list_mine(&self, user: UserId) -> Result<Vec<Article>, AppError> {
        self.repo.list_by_author(user).await
    }

    pub async fn get_owned(&self, user: UserId, id: ArticleId) -> Result<Article, AppError> {
        let a = self.repo.get(id).await?.ok_or(AppError::NotFound)?;
        if !a.is_owned_by(user) {
            return Err(AppError::NotFound); // 404, not 403: don't reveal existence
        }
        Ok(a)
    }
}
```

`application/src/article/mod.rs`: `pub mod ports; pub mod service;` (+ `#[cfg(any(test, feature = "testing"))] pub mod fake;`).

### 4 — Error codes

In `application/src/error.rs` extend `AppError::code()` for any new
`DomainError`/`AppError` variant. The `match` must stay exhaustive. Update the API
docs if a new `type` code is introduced — clients match on it.

### 5 — Postgres adapter

`crates/infrastructure/src/article.rs`

```rust
use application::{article::ports::ArticleRepository, error::AppError};
use domain::{article::{Article, ArticleId}, user::UserId};
use sqlx::PgPool;
use uuid::Uuid;

use crate::db_err;

pub struct PgArticleRepository {
    pool: PgPool,
}

impl PgArticleRepository {
    pub fn new(pool: PgPool) -> Self { Self { pool } }
}

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    author_id: Uuid,
    title: String,
}

impl From<Row> for Article {
    fn from(r: Row) -> Self {
        Article::restore(ArticleId(r.id), UserId(r.author_id), r.title)
    }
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

    async fn list_by_author(&self, author: UserId) -> Result<Vec<Article>, AppError> {
        let rows = sqlx::query_as::<_, Row>(
            "SELECT id, author_id, title FROM articles WHERE author_id = $1 ORDER BY created_at DESC",
        )
        .bind(author.0)
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(rows.into_iter().map(Into::into).collect())
    }

    async fn insert(&self, a: &Article) -> Result<(), AppError> {
        sqlx::query("INSERT INTO articles (id, author_id, title) VALUES ($1, $2, $3)")
            .bind(a.id().0)
            .bind(a.author().0)
            .bind(a.title())
            .execute(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(())
    }
}
```

### 6 — Migration

```sh
cd backend && sqlx migrate add articles
```

```sql
CREATE TABLE articles (
    id         uuid PRIMARY KEY,
    author_id  uuid NOT NULL REFERENCES users(id),
    title      text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX articles_author_idx ON articles (author_id, created_at DESC);
```

Constraints mirror domain rules so a bug in one layer can't corrupt data.

### 7 — In-memory fake

`crates/application/src/article/fake.rs`

```rust
use std::sync::Mutex;
use domain::{article::{Article, ArticleId}, user::UserId};
use super::ports::ArticleRepository;
use crate::error::AppError;

#[derive(Default)]
pub struct InMemoryArticleRepository(Mutex<Vec<Article>>);

#[async_trait::async_trait]
impl ArticleRepository for InMemoryArticleRepository {
    async fn get(&self, id: ArticleId) -> Result<Option<Article>, AppError> {
        Ok(self.0.lock().unwrap().iter().find(|a| a.id() == id).cloned())
    }
    async fn list_by_author(&self, author: UserId) -> Result<Vec<Article>, AppError> {
        Ok(self.0.lock().unwrap().iter().filter(|a| a.is_owned_by(author)).cloned().collect())
    }
    async fn insert(&self, a: &Article) -> Result<(), AppError> {
        self.0.lock().unwrap().push(a.clone());
        Ok(())
    }
}
```

### 8 — Handlers

`crates/api/src/article.rs`

```rust
use axum::{extract::{Path, State}, http::StatusCode, routing::{get, post}, Json, Router};
use domain::article::{Article, ArticleId};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{auth::CurrentUser, error::ApiError, state::AppState};

#[derive(Deserialize, ToSchema)]
pub struct CreateArticleBody {
    pub title: String,
}

#[derive(Serialize, ToSchema)]
pub struct ArticleDto {
    pub id: Uuid,
    pub title: String,
}

impl From<Article> for ArticleDto {
    fn from(a: Article) -> Self { Self { id: a.id().0, title: a.title().to_owned() } }
}

#[utoipa::path(post, path = "/articles", request_body = CreateArticleBody,
    responses((status = 201, body = ArticleDto)), security(("bearer" = [])), tag = "articles")]
pub async fn create(
    State(s): State<AppState>,
    user: CurrentUser,
    Json(body): Json<CreateArticleBody>,
) -> Result<(StatusCode, Json<ArticleDto>), ApiError> {
    let a = s.articles.create(user.id, &body.title).await?;
    Ok((StatusCode::CREATED, Json(a.into())))
}

#[utoipa::path(get, path = "/articles/{id}", params(("id" = Uuid, Path)),
    responses((status = 200, body = ArticleDto)), security(("bearer" = [])), tag = "articles")]
pub async fn get_one(
    State(s): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ArticleDto>, ApiError> {
    Ok(Json(s.articles.get_owned(user.id, ArticleId(id)).await?.into()))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/articles", post(create))
        .route("/articles/{id}", get(get_one))
}
```

(`/articles/:id` on axum < 0.8.)

### 9 — Wire up

`api/src/state.rs`: add `pub articles: ArticleService,`.

`api/src/main.rs` (composition root):

```rust
let articles = ArticleService::new(Arc::new(PgArticleRepository::new(pool.clone())));
// AppState { articles, .. }
// Router::new().merge(article::router())
```

### 10 — OpenAPI

Add `article::create`, `article::get_one` to `paths(...)` and
`CreateArticleBody`, `ArticleDto` to `components(schemas(...))` in
`api/src/openapi.rs`, then:

```sh
cd backend && cargo run -p api -- openapi --out ../api/openapi.yaml
```

Never hand-edit the generated spec.

### 11 — Tests

Use case with fake (`application`):

```rust
#[tokio::test]
async fn other_users_cannot_read_article() {
    let svc = ArticleService::new(Arc::new(InMemoryArticleRepository::default()));
    let (owner, other) = (UserId(Uuid::new_v4()), UserId(Uuid::new_v4()));
    let a = svc.create(owner, "Hello").await.unwrap();
    assert!(matches!(svc.get_owned(other, a.id()).await, Err(AppError::NotFound)));
}
```

Adapter (`infrastructure/tests/article.rs`):

```rust
#[sqlx::test(migrator = "infrastructure::MIGRATOR")]
async fn insert_then_get(pool: PgPool) {
    let repo = PgArticleRepository::new(pool.clone());
    let user = seed_user(&pool).await;
    let a = Article::new(user, "Hello").unwrap();
    repo.insert(&a).await.unwrap();
    assert_eq!(repo.get(a.id()).await.unwrap().unwrap().title(), "Hello");
}
```

HTTP (`api/tests/article.rs`): build router with `common::app(pool)`, `call` with
`oneshot`, assert status + problem `type` for the failure paths (401 without
token, 404 for foreign article, 422 for blank title).

---

### Final check

```sh
cd backend
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```
