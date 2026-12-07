//! A person's notifications: newest first, a page at a time, with the unread count, and marking them read.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::access::Actor;
use crate::error::{ApiResult, AppError};
use crate::notify::{Notification, SELECT};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/read", post(read))
        .route("/notifications/devices", get(devices).put(set_devices))
}

#[derive(Serialize)]
struct List {
    unread: i64,
    items: Vec<Notification>,
    /// Older ones follow: ask again with `before` set to the last item's id.
    more: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct ListQuery {
    /// The page after this notification (the last one already shown). Someone else's id finds nothing.
    before: Option<Uuid>,
    /// Only the ones not read yet.
    unread: bool,
    /// How many (default 60, at most 200).
    limit: Option<i64>,
}

/// `GET /api/notifications`: newest first, a page at a time, with the unread count.
async fn list(State(s): State<AppState>, actor: Actor, Query(q): Query<ListQuery>) -> ApiResult<Json<List>> {
    let limit = q.limit.unwrap_or(60).clamp(1, 200);
    let mut items = sqlx::query_as::<_, Notification>(&format!(
        "{SELECT} WHERE user_id = $1 AND (NOT $2 OR read_at IS NULL)
           AND ($3::uuid IS NULL OR (created_at, id) < (SELECT created_at, id FROM notifications WHERE id = $3 AND user_id = $1))
         ORDER BY created_at DESC, id DESC LIMIT $4"
    ))
    .bind(actor.id)
    .bind(q.unread)
    .bind(q.before)
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let more = items.len() as i64 > limit;
    items.truncate(limit as usize);
    let unread: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL").bind(actor.id).fetch_one(&s.db).await?;
    Ok(Json(List { unread, items, more }))
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct ReadBody {
    /// These; or, with `all`, every unread one.
    ids: Vec<Uuid>,
    all: bool,
    /// Everything about this session (e.g. its chat was opened).
    session_id: Option<Uuid>,
}

async fn read(State(s): State<AppState>, actor: Actor, Json(b): Json<ReadBody>) -> ApiResult<StatusCode> {
    sqlx::query(
        "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL
           AND ($2 OR id = ANY($3) OR ($4::uuid IS NOT NULL AND session_id = $4))",
    )
    .bind(actor.id)
    .bind(b.all)
    .bind(&b.ids)
    .bind(b.session_id)
    .execute(&s.db)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Devices {
    /// The kinds shown on your own machines.
    kinds: Vec<String>,
}

/// `GET /api/notifications/devices`: which kinds you see on your own machines.
async fn devices(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Devices>> {
    let kinds: Vec<String> = sqlx::query_scalar("SELECT device_kinds FROM users WHERE id = $1").bind(actor.id).fetch_one(&s.db).await?;
    Ok(Json(Devices { kinds }))
}

/// `PUT /api/notifications/devices`: choose them (none: nothing pops up on your machines).
async fn set_devices(State(s): State<AppState>, actor: Actor, Json(d): Json<Devices>) -> ApiResult<Json<Devices>> {
    if let Some(bad) = d.kinds.iter().find(|k| !crate::notify::DEVICE_KINDS.contains(&k.as_str())) {
        return Err(AppError::bad(format!("There is no notification kind {bad:?}. Use: {}.", crate::notify::DEVICE_KINDS.join(", "))));
    }
    let mut kinds: Vec<String> = crate::notify::DEVICE_KINDS.iter().filter(|k| d.kinds.iter().any(|x| x == *k)).map(|k| k.to_string()).collect();
    kinds.dedup();
    sqlx::query("UPDATE users SET device_kinds = $2 WHERE id = $1").bind(actor.id).bind(&kinds).execute(&s.db).await?;
    Ok(Json(Devices { kinds }))
}
