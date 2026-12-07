#!/usr/bin/env bash
# Scaffold a feature's stub files for the Rust Clean Architecture skill.
# Run from the Cargo workspace root (the dir containing crates/):
#
#   bash scripts/scaffold_feature.sh Article
#
# Env overrides: DOMAIN_CRATE, APP_CRATE, INFRA_CRATE, API_CRATE (default
# domain, application, infrastructure, api; all under crates/).
# Never overwrites existing files. Prints the lines you must add by hand.
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: bash scripts/scaffold_feature.sh <EntityName>" >&2
  echo "Example: bash scripts/scaffold_feature.sh Article" >&2
  exit 64
fi

# PascalCase from any separators, then snake_case.
pascal=$(printf '%s' "$1" | awk -F'[^A-Za-z0-9]+' '{for(i=1;i<=NF;i++) if($i!="") printf "%s%s", toupper(substr($i,1,1)), substr($i,2)}')
snake=$(printf '%s' "$pascal" | sed -E 's/([a-z0-9])([A-Z])/\1_\2/g' | tr '[:upper:]' '[:lower:]')
plural="${snake}s"

DOMAIN=${DOMAIN_CRATE:-domain}
APP=${APP_CRATE:-application}
INFRA=${INFRA_CRATE:-infrastructure}
API=${API_CRATE:-api}

render() { sed -e "s/__Pascal__/$pascal/g" -e "s/__snake__/$snake/g" -e "s/__plural__/$plural/g" \
               -e "s/__domain__/$DOMAIN/g" -e "s/__app__/$APP/g" -e "s/__infra__/$INFRA/g"; }

emit() { # emit <path>  (template on stdin)
  local path=$1
  if [ -e "$path" ]; then echo "skip   $path (exists)"; cat >/dev/null; return; fi
  mkdir -p "$(dirname "$path")"
  render >"$path"
  echo "create $path"
}

emit "crates/$DOMAIN/src/$snake.rs" <<'EOF'
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{error::DomainError, user::UserId};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct __Pascal__Id(pub Uuid);

#[derive(Debug, Clone)]
pub struct __Pascal__ {
    id: __Pascal__Id,
    owner: UserId,
}

impl __Pascal__ {
    pub fn new(owner: UserId) -> Result<Self, DomainError> {
        // TODO: validate invariants; return DomainError on failure.
        Ok(Self { id: __Pascal__Id(Uuid::new_v4()), owner })
    }

    /// Rebuild from storage; adapters only.
    pub fn restore(id: __Pascal__Id, owner: UserId) -> Self {
        Self { id, owner }
    }

    pub fn id(&self) -> __Pascal__Id {
        self.id
    }
    pub fn owner(&self) -> UserId {
        self.owner
    }
    pub fn is_owned_by(&self, user: UserId) -> bool {
        self.owner == user
    }
}
EOF

emit "crates/$APP/src/$snake/ports.rs" <<'EOF'
use __domain__::{__snake__::{__Pascal__, __Pascal__Id}, user::UserId};

use crate::error::AppError;

#[async_trait::async_trait]
pub trait __Pascal__Repository: Send + Sync {
    async fn get(&self, id: __Pascal__Id) -> Result<Option<__Pascal__>, AppError>;
    async fn list_by_owner(&self, owner: UserId) -> Result<Vec<__Pascal__>, AppError>;
    async fn insert(&self, item: &__Pascal__) -> Result<(), AppError>;
}
EOF

emit "crates/$APP/src/$snake/service.rs" <<'EOF'
use std::sync::Arc;

use __domain__::{__snake__::{__Pascal__, __Pascal__Id}, user::UserId};

use super::ports::__Pascal__Repository;
use crate::error::AppError;

#[derive(Clone)]
pub struct __Pascal__Service {
    repo: Arc<dyn __Pascal__Repository>,
}

impl __Pascal__Service {
    pub fn new(repo: Arc<dyn __Pascal__Repository>) -> Self {
        Self { repo }
    }

    pub async fn create(&self, user: UserId) -> Result<__Pascal__, AppError> {
        let item = __Pascal__::new(user)?;
        self.repo.insert(&item).await?;
        Ok(item)
    }

    pub async fn list_mine(&self, user: UserId) -> Result<Vec<__Pascal__>, AppError> {
        self.repo.list_by_owner(user).await
    }

    pub async fn get_owned(&self, user: UserId, id: __Pascal__Id) -> Result<__Pascal__, AppError> {
        let item = self.repo.get(id).await?.ok_or(AppError::NotFound)?;
        if !item.is_owned_by(user) {
            return Err(AppError::NotFound);
        }
        Ok(item)
    }
}
EOF

emit "crates/$APP/src/$snake/mod.rs" <<'EOF'
#[cfg(any(test, feature = "testing"))]
pub mod fake;
pub mod ports;
pub mod service;
EOF

emit "crates/$APP/src/$snake/fake.rs" <<'EOF'
use std::sync::Mutex;

use __domain__::{__snake__::{__Pascal__, __Pascal__Id}, user::UserId};

use super::ports::__Pascal__Repository;
use crate::error::AppError;

#[derive(Default)]
pub struct InMemory__Pascal__Repository(Mutex<Vec<__Pascal__>>);

#[async_trait::async_trait]
impl __Pascal__Repository for InMemory__Pascal__Repository {
    async fn get(&self, id: __Pascal__Id) -> Result<Option<__Pascal__>, AppError> {
        Ok(self.0.lock().unwrap().iter().find(|i| i.id() == id).cloned())
    }
    async fn list_by_owner(&self, owner: UserId) -> Result<Vec<__Pascal__>, AppError> {
        Ok(self.0.lock().unwrap().iter().filter(|i| i.is_owned_by(owner)).cloned().collect())
    }
    async fn insert(&self, item: &__Pascal__) -> Result<(), AppError> {
        self.0.lock().unwrap().push(item.clone());
        Ok(())
    }
}
EOF

emit "crates/$INFRA/src/$snake.rs" <<'EOF'
use __app__::{__snake__::ports::__Pascal__Repository, error::AppError};
use __domain__::{__snake__::{__Pascal__, __Pascal__Id}, user::UserId};
use sqlx::PgPool;
use uuid::Uuid;

use crate::db_err;

pub struct Pg__Pascal__Repository {
    pool: PgPool,
}

impl Pg__Pascal__Repository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    owner_id: Uuid,
}

impl From<Row> for __Pascal__ {
    fn from(r: Row) -> Self {
        __Pascal__::restore(__Pascal__Id(r.id), UserId(r.owner_id))
    }
}

#[async_trait::async_trait]
impl __Pascal__Repository for Pg__Pascal__Repository {
    async fn get(&self, id: __Pascal__Id) -> Result<Option<__Pascal__>, AppError> {
        let row = sqlx::query_as::<_, Row>("SELECT id, owner_id FROM __plural__ WHERE id = $1")
            .bind(id.0)
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(row.map(Into::into))
    }

    async fn list_by_owner(&self, owner: UserId) -> Result<Vec<__Pascal__>, AppError> {
        let rows = sqlx::query_as::<_, Row>("SELECT id, owner_id FROM __plural__ WHERE owner_id = $1")
            .bind(owner.0)
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(rows.into_iter().map(Into::into).collect())
    }

    async fn insert(&self, item: &__Pascal__) -> Result<(), AppError> {
        sqlx::query("INSERT INTO __plural__ (id, owner_id) VALUES ($1, $2)")
            .bind(item.id().0)
            .bind(item.owner().0)
            .execute(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(())
    }
}
EOF

emit "crates/$API/src/$snake.rs" <<'EOF'
use axum::{extract::{Path, State}, http::StatusCode, routing::{get, post}, Json, Router};
use __domain__::__snake__::{__Pascal__, __Pascal__Id};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{auth::CurrentUser, error::ApiError, state::AppState};

#[derive(Serialize, ToSchema)]
pub struct __Pascal__Dto {
    pub id: Uuid,
}

impl From<__Pascal__> for __Pascal__Dto {
    fn from(i: __Pascal__) -> Self {
        Self { id: i.id().0 }
    }
}

#[utoipa::path(post, path = "/__plural__", responses((status = 201, body = __Pascal__Dto)),
    security(("bearer" = [])), tag = "__plural__")]
pub async fn create(
    State(s): State<AppState>,
    user: CurrentUser,
) -> Result<(StatusCode, Json<__Pascal__Dto>), ApiError> {
    let item = s.__plural__.create(user.id).await?;
    Ok((StatusCode::CREATED, Json(item.into())))
}

#[utoipa::path(get, path = "/__plural__/{id}", params(("id" = Uuid, Path)),
    responses((status = 200, body = __Pascal__Dto)), security(("bearer" = [])), tag = "__plural__")]
pub async fn get_one(
    State(s): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<__Pascal__Dto>, ApiError> {
    Ok(Json(s.__plural__.get_owned(user.id, __Pascal__Id(id)).await?.into()))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/__plural__", post(create))
        .route("/__plural__/{id}", get(get_one)) // "/:id" on axum < 0.8
}
EOF

cat <<EOF

Next (by hand):
  $DOMAIN/src/lib.rs        pub mod $snake;   + DomainError variants
  $APP/src/lib.rs           pub mod $snake;   + AppError::code() arms
  $INFRA/src/lib.rs         mod $snake; pub use $snake::Pg${pascal}Repository;
  $INFRA/migrations         sqlx migrate add $plural   (table $plural: id, owner_id, …)
  $API/src/state.rs         pub $plural: ${pascal}Service,
  $API/src/main.rs          build Pg${pascal}Repository -> ${pascal}Service; .merge($snake::router())
  $API/src/openapi.rs       register paths + ${pascal}Dto; then:
                            cargo run -p api -- openapi --out ../api/openapi.yaml
EOF
