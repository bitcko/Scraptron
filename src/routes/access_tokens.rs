//! Personal access tokens (`/api/access-tokens`): made, listed and revoked by their person in a signed-in browser.
//! The guard (`auth::check`) lets a token act as its person, within its scope.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::Actor;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::validate;

pub const SCOPES: &[&str] = &["read", "write"];
/// The most tokens one person keeps.
const MAX_TOKENS: i64 = 50;
/// What every token starts with, so it is recognised (by the guard, and by secret scanners).
pub const PREFIX: &str = "scr_";

pub fn router() -> Router<AppState> {
    Router::new().route("/access-tokens", get(list).post(create)).route("/access-tokens/{id}", delete(remove))
}

#[derive(Debug, Serialize, FromRow)]
pub struct AccessToken {
    pub id: Uuid,
    pub name: String,
    pub scope: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
struct Made {
    #[serde(flatten)]
    token: AccessToken,
    /// The token itself: shown this once, never again.
    secret: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct NewToken {
    name: String,
    scope: String,
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<AccessToken>>> {
    let rows = sqlx::query_as::<_, AccessToken>("SELECT id, name, scope, created_at, last_used_at FROM access_tokens WHERE user_id = $1 ORDER BY created_at DESC")
        .bind(actor.id)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(rows))
}

async fn create(State(s): State<AppState>, actor: Actor, Json(b): Json<NewToken>) -> ApiResult<(StatusCode, Json<Made>)> {
    let name = validate::text("Name", b.name.trim(), 80)?;
    if name.is_empty() {
        return Err(AppError::bad("Give the token a name, like the app that will use it (Claude Code on my laptop)."));
    }
    let scope = validate::one_of("Access", &b.scope, SCOPES)?;
    let have: i64 = sqlx::query_scalar("SELECT count(*) FROM access_tokens WHERE user_id = $1").bind(actor.id).fetch_one(&s.db).await?;
    if have >= MAX_TOKENS {
        return Err(AppError::bad(format!("You have {MAX_TOKENS} tokens already. Revoke ones you no longer use first.")));
    }
    let secret = format!("{PREFIX}{}", crate::auth::new_token());
    let token = sqlx::query_as::<_, AccessToken>(
        "INSERT INTO access_tokens (user_id, name, scope, token_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, scope, created_at, last_used_at",
    )
    .bind(actor.id)
    .bind(&name)
    .bind(&scope)
    .bind(crate::auth::sha256_hex(&secret))
    .fetch_one(&s.db)
    .await?;
    Ok((StatusCode::CREATED, Json(Made { token, secret })))
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM access_tokens WHERE id = $1 AND user_id = $2").bind(id).bind(actor.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Token"));
    }
    Ok(StatusCode::NO_CONTENT)
}
