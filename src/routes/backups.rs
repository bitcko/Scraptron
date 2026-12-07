//! Backups in the app, for admins: the daily backup's setting (on, folder, how many to keep), the backups
//! in that folder, and "back up now". Restoring is a command (`scraptron restore`), with the server stopped.

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::access::Actor;
use crate::backup;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/backups", get(show).put(set)).route("/backups/now", post(now))
}

fn admin(actor: &Actor) -> ApiResult<()> {
    if actor.admin { Ok(()) } else { Err(AppError::Forbidden("Only an admin manages backups.".into())) }
}

async fn show(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Value>> {
    admin(&actor)?;
    let setting = backup::load(&s.db).await;
    let files = if setting.folder.trim().is_empty() { vec![] } else { backup::list(&backup::folder_path(&setting.folder)) };
    Ok(Json(json!({
        "setting": setting,
        "files": files.iter().map(|(n, b, t)| json!({ "name": n, "bytes": b, "at": t })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    enabled: bool,
    folder: String,
    keep: u32,
}

async fn set(State(s): State<AppState>, actor: Actor, Json(i): Json<Input>) -> ApiResult<Json<Value>> {
    admin(&actor)?;
    let folder = crate::validate::folder(&i.folder)?;
    if i.enabled && folder.is_empty() {
        return Err(AppError::bad("Pick the folder backups go to, like ~/Backups/scraptron or a folder on another disk."));
    }
    if !(1..=365).contains(&i.keep) {
        return Err(AppError::bad("Keep 1 to 365 backups."));
    }
    let mut setting = backup::load(&s.db).await;
    setting.enabled = i.enabled;
    setting.folder = folder;
    setting.keep = i.keep;
    backup::save(&s.db, &setting).await?;
    show(State(s), actor).await
}

async fn now(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Value>> {
    admin(&actor)?;
    let name = backup::now(&s.db).await.map_err(|e| AppError::Conflict(format!("The backup failed: {e:#}")))?;
    Ok(Json(json!({ "message": format!("Backed up to {name}.") })))
}
