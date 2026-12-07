//! Is it well? `GET /api/health` for a monitor (anyone: database, workers online, version), and for admins
//! the server's recent errors (`/admin/health`), which `record` keeps from failed requests.

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::FromRow;

use crate::access::Actor;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/health", get(health)).route("/admin/health", get(admin_health)).route("/admin/errors", delete(clear))
}

/// What failed inside a request, for `record`: the response carries it, the person sees only a plain message.
#[derive(Clone)]
pub struct ErrorNote(pub String);

async fn database_ok(s: &AppState) -> bool {
    sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(&s.db).await.is_ok()
}

/// `GET /api/health`: 200 when the database answers, 503 when not.
async fn health(State(s): State<AppState>) -> (StatusCode, Json<Value>) {
    let db = database_ok(&s).await;
    let body = json!({ "ok": db, "database": db, "workers_online": s.hub.online().len(), "version": env!("CARGO_PKG_VERSION") });
    (if db { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE }, Json(body))
}

#[derive(Serialize, FromRow)]
struct ErrorRow {
    id: i64,
    at: DateTime<Utc>,
    method: String,
    path: String,
    status: i32,
    message: String,
}

#[derive(Serialize, FromRow)]
struct WorkerRow {
    name: String,
    last_seen: Option<DateTime<Utc>>,
    #[sqlx(skip)]
    online: bool,
    #[serde(skip)]
    id: uuid::Uuid,
}

fn admin(actor: &Actor) -> ApiResult<()> {
    if actor.admin { Ok(()) } else { Err(AppError::Forbidden("Only an admin sees the server's health.".into())) }
}

/// `GET /api/admin/health`: the database, every worker and whether it is online, and the latest errors.
async fn admin_health(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Value>> {
    admin(&actor)?;
    let mut workers: Vec<WorkerRow> = sqlx::query_as("SELECT id, name, last_seen FROM workers ORDER BY is_local DESC, name").fetch_all(&s.db).await?;
    for w in &mut workers {
        w.online = s.hub.is_online(w.id);
    }
    let errors: Vec<ErrorRow> = sqlx::query_as("SELECT id, at, method, path, status, message FROM server_errors ORDER BY id DESC LIMIT 50").fetch_all(&s.db).await?;
    let today: i64 = sqlx::query_scalar("SELECT count(*) FROM server_errors WHERE at > now() - interval '1 day'").fetch_one(&s.db).await?;
    Ok(Json(json!({ "version": env!("CARGO_PKG_VERSION"), "database": true, "workers": workers, "errors": errors, "errors_today": today })))
}

/// `DELETE /api/admin/errors`: forget them (after fixing what caused them).
async fn clear(State(s): State<AppState>, actor: Actor) -> ApiResult<StatusCode> {
    admin(&actor)?;
    sqlx::query("DELETE FROM server_errors").execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A path as it may be kept: no query, and a segment that may be a secret (invite and reset links, long
/// tokens) replaced. Ids (UUIDs) stay: they help find what failed.
pub fn safe_path(path: &str) -> String {
    let path = path.split('?').next().unwrap_or("");
    let mut out = Vec::new();
    let mut after_secret_route = false;
    for seg in path.split('/') {
        let uuid = uuid::Uuid::parse_str(seg).is_ok();
        if after_secret_route || (!uuid && seg.len() >= 20) {
            out.push(":token");
        } else {
            out.push(seg);
        }
        after_secret_route = matches!(seg, "invites" | "reset") && !uuid;
    }
    out.join("/").chars().take(300).collect()
}

/// Keeps a failed request (a 5xx) for admins. Never fails the request.
pub async fn record(s: &AppState, method: &str, path: &str, status: u16, note: Option<&ErrorNote>) {
    let message: String = note.map(|n| n.0.as_str()).unwrap_or("No details.").chars().take(500).collect();
    let r = sqlx::query(
        "WITH new AS (INSERT INTO server_errors (method, path, status, message) VALUES ($1, $2, $3, $4) RETURNING id)
         DELETE FROM server_errors WHERE id <= (SELECT id FROM new) - 500",
    )
    .bind(method)
    .bind(safe_path(path))
    .bind(status as i32)
    .bind(message)
    .execute(&s.db)
    .await;
    if let Err(e) = r {
        tracing::warn!("server error not kept: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::safe_path;

    #[test]
    fn paths_lose_their_secrets() {
        assert_eq!(safe_path("/api/invites/abc123/accept"), "/api/invites/:token/accept");
        assert_eq!(safe_path("/api/auth/reset/xyz"), "/api/auth/reset/:token");
        assert_eq!(safe_path("/api/x/aaaaaaaaaaaaaaaaaaaaaaaaaaaa?token=1"), "/api/x/:token");
        let id = "0b9c6a4e-6f1b-4c8e-9a5e-2d3c4b5a6f70";
        assert_eq!(safe_path(&format!("/api/projects/{id}/files")), format!("/api/projects/{id}/files"));
        assert_eq!(safe_path("/api/users/invites"), "/api/users/invites");
    }
}
