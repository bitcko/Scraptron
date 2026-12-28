//! Chats as people find and arrange them: the history (paged, searched), their own pins and archive, and a
//! chat's name. Starting and continuing a chat is in `sessions.rs`.

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::sessions::{self, Session, SESSION_SELECT};
use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::hub::UiEvent;
use crate::state::AppState;
use crate::validate;

/// Who can begin a chat (`sessions.origin`).
const ORIGINS: &[&str] = &["person", "task", "agent", "auto"];
const STATUSES: &[&str] = &["starting", "running", "idle", "stopped", "failed"];
const PAGE: i64 = 60;
const MAX_PAGE: i64 = 200;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryFilter {
    /// Only the caller's own.
    #[serde(default)]
    mine: bool,
    /// One or more of `ORIGINS`, with commas between.
    origin: Option<String>,
    agent_id: Option<Uuid>,
    project_id: Option<Uuid>,
    worker_id: Option<Uuid>,
    /// One or more statuses, with commas between.
    status: Option<String>,
    /// The archived ones instead of the others.
    #[serde(default)]
    archived: bool,
    /// Only the pinned ones.
    #[serde(default)]
    pinned: bool,
    /// Part of a title, an agent's or a project's name.
    #[serde(default)]
    q: String,
    /// `next` of the page before.
    before: Option<String>,
    limit: Option<i64>,
}

#[derive(Serialize)]
struct Chat {
    #[serde(flatten)]
    session: Session,
    pinned: bool,
    archived: bool,
}

#[derive(Serialize)]
pub struct HistoryPage {
    items: Vec<Chat>,
    /// For `before`; none on the last page.
    next: Option<String>,
}

/// A comma-separated filter whose words are all in `allowed`.
fn words(field: &str, value: Option<&str>, allowed: &[&str]) -> ApiResult<Option<Vec<String>>> {
    let Some(v) = value else { return Ok(None) };
    v.split(',').map(|w| validate::one_of(field, w.trim(), allowed).map(|w| w.to_string())).collect::<Result<Vec<_>, _>>().map(Some)
}

/// Where a page ended: when its last chat was last used, and the chat. The values themselves, so a chat that
/// moves up meanwhile doesn't shift the pages after it.
fn cursor(at: DateTime<Utc>, id: Uuid) -> String {
    format!("{}_{id}", at.timestamp_micros())
}

fn parse_cursor(c: &str) -> Option<(DateTime<Utc>, Uuid)> {
    let (at, id) = c.split_once('_')?;
    Some((DateTime::from_timestamp_micros(at.parse().ok()?)?, id.parse().ok()?))
}

/// `%text%` for ILIKE, with the text's own signs taken literally.
fn contains(q: &str) -> String {
    format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

/// `GET /api/sessions/history`: the chats the caller may see, the last used first.
pub async fn history(State(s): State<AppState>, actor: Actor, Query(f): Query<HistoryFilter>) -> ApiResult<Json<HistoryPage>> {
    #[derive(FromRow)]
    struct Hit {
        id: Uuid,
        updated_at: DateTime<Utc>,
        pinned: bool,
        archived: bool,
    }
    let origins = words("Origin", f.origin.as_deref(), ORIGINS)?;
    let statuses = words("Status", f.status.as_deref(), STATUSES)?;
    let before = match f.before.as_deref() {
        Some(b) => Some(parse_cursor(b).ok_or_else(|| AppError::bad("That page isn't there. Load the list again."))?),
        None => None,
    };
    let q = validate::text("Search", &f.q, 200)?;
    let limit = f.limit.unwrap_or(PAGE).clamp(1, MAX_PAGE);
    let mut hits: Vec<Hit> = sqlx::query_as(
        "SELECT s.id, s.updated_at, m.pinned_at IS NOT NULL AS pinned, m.archived_at IS NOT NULL AS archived
         FROM sessions s JOIN agents a ON a.id = s.agent_id LEFT JOIN projects p ON p.id = s.project_id
         LEFT JOIN session_marks m ON m.session_id = s.id AND m.user_id = $1
         WHERE (s.project_id = ANY($2) OR (s.project_id IS NULL AND s.user_id = $1))
           AND (NOT $3 OR s.user_id = $1)
           AND ($4::text[] IS NULL OR s.origin = ANY($4))
           AND ($5::uuid IS NULL OR s.agent_id = $5) AND ($6::uuid IS NULL OR s.project_id = $6) AND ($7::uuid IS NULL OR s.worker_id = $7)
           AND ($8::text[] IS NULL OR s.status = ANY($8))
           AND (m.archived_at IS NOT NULL) = $9 AND (NOT $10 OR m.pinned_at IS NOT NULL)
           AND ($11 = '' OR s.title ILIKE $12 OR a.name ILIKE $12 OR a.display_name ILIKE $12 OR p.name ILIKE $12)
           AND ($13::timestamptz IS NULL OR (s.updated_at, s.id) < ($13, $14::uuid))
         ORDER BY s.updated_at DESC, s.id DESC LIMIT $15",
    )
    .bind(actor.id)
    .bind(access::visible_projects(&s.db, &actor).await?)
    .bind(f.mine)
    .bind(origins)
    .bind(f.agent_id)
    .bind(f.project_id)
    .bind(f.worker_id)
    .bind(statuses)
    .bind(f.archived)
    .bind(f.pinned)
    .bind(&q)
    .bind(contains(&q))
    .bind(before.map(|b| b.0))
    .bind(before.map(|b| b.1))
    // One more than shown: is there another page?
    .bind(limit + 1)
    .fetch_all(&s.db)
    .await?;
    let more = hits.len() as i64 > limit;
    hits.truncate(limit as usize);
    let next = hits.last().filter(|_| more).map(|h| cursor(h.updated_at, h.id));
    let ids: Vec<Uuid> = hits.iter().map(|h| h.id).collect();
    let mut rows: std::collections::HashMap<Uuid, Session> =
        sqlx::query_as::<_, Session>(&format!("{SESSION_SELECT} WHERE s.id = ANY($1)")).bind(&ids).fetch_all(&s.db).await?.into_iter().map(|x| (x.id, x)).collect();
    let items = hits.into_iter().filter_map(|h| rows.remove(&h.id).map(|session| Chat { session, pinned: h.pinned, archived: h.archived })).collect();
    Ok(Json(HistoryPage { items, next }))
}

/// Has this person pinned and archived this chat?
pub async fn marks(db: &sqlx::PgPool, session: Uuid, user: Uuid) -> Result<(bool, bool), sqlx::Error> {
    Ok(sqlx::query_as("SELECT pinned_at IS NOT NULL, archived_at IS NOT NULL FROM session_marks WHERE session_id = $1 AND user_id = $2")
        .bind(session)
        .bind(user)
        .fetch_optional(db)
        .await?
        .unwrap_or_default())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarkBody {
    pinned: Option<bool>,
    archived: Option<bool>,
}

#[derive(Serialize)]
pub struct Marks {
    pinned: bool,
    archived: bool,
}

/// `PUT /api/sessions/{id}/mark`: the caller's own pin and archive. Seeing the chat is enough.
pub async fn mark(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<MarkBody>) -> ApiResult<Json<Marks>> {
    sessions::require_session(&s, &actor, id, Role::Viewer).await?;
    let (pinned, archived): (bool, bool) = sqlx::query_as(
        "INSERT INTO session_marks AS m (session_id, user_id, pinned_at, archived_at)
         VALUES ($1, $2, CASE WHEN $3::bool THEN now() END, CASE WHEN $4::bool THEN now() END)
         ON CONFLICT (session_id, user_id) DO UPDATE SET
             pinned_at = CASE WHEN $3 IS NULL THEN m.pinned_at WHEN $3 THEN COALESCE(m.pinned_at, now()) END,
             archived_at = CASE WHEN $4 IS NULL THEN m.archived_at WHEN $4 THEN COALESCE(m.archived_at, now()) END
         RETURNING pinned_at IS NOT NULL, archived_at IS NOT NULL",
    )
    .bind(id)
    .bind(actor.id)
    .bind(b.pinned)
    .bind(b.archived)
    .fetch_one(&s.db)
    .await?;
    s.hub.emit(UiEvent::Mark { user_id: actor.id, session_id: id, pinned, archived });
    Ok(Json(Marks { pinned, archived }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateBody {
    title: Option<String>,
}

/// `PATCH /api/sessions/{id}`: a chat's name, for everyone who sees it. For those who may write in it.
pub async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<UpdateBody>) -> ApiResult<Json<Session>> {
    let session = sessions::require_session(&s, &actor, id, Role::Editor).await?;
    sessions::require_driver(&s, &actor, &session).await?;
    let title = b.title.as_deref().map(|t| validate::text("Name", &sessions::plain(t), 80)).transpose()?;
    if title.as_deref() == Some("") {
        return Err(AppError::bad("Give the chat a name."));
    }
    if title.is_some() {
        // `updated_at` stays: a new name isn't news, and shouldn't move the chat up the list.
        sqlx::query("UPDATE sessions SET title = COALESCE($2, title) WHERE id = $1").bind(id).bind(title).execute(&s.db).await?;
        sessions::emit_session(&s, id).await;
    }
    Ok(Json(sessions::fetch(&s.db, id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_comes_back_as_it_was() {
        let (at, id) = (DateTime::from_timestamp_micros(1_798_450_513_123_456).unwrap(), Uuid::new_v4());
        assert_eq!(parse_cursor(&cursor(at, id)), Some((at, id)));
        for bad in ["", "_", "12", "x_y", "99999999999999999999_00000000-0000-0000-0000-000000000000"] {
            assert_eq!(parse_cursor(bad), None, "{bad}");
        }
    }
}
