//! A project's Files tab: its files listed and read on the machine they are on (its folder's machine, or the
//! project's worker for a repository), for someone who may see the project and use that machine. Previews
//! in the app are rendered safely; nothing from a file runs.

use axum::extract::{Path, Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::protocol::{ServerMsg, WorkerMsg};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/projects/{id}/files", get(files))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct FilesQuery {
    /// Relative to the project's folder.
    path: String,
    /// Read this file instead of listing a folder.
    read: bool,
}

/// `GET /api/projects/{id}/files?path=…&read=…`.
async fn files(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Query(q): Query<FilesQuery>) -> ApiResult<Json<Value>> {
    access::require_project(&s.db, &actor, id, Role::Viewer).await?;
    if q.path.len() > 1000 || q.path.chars().any(char::is_control) {
        return Err(AppError::bad("That path isn't valid."));
    }
    let workspace = super::sessions::project_workspace(&s, id).await?;
    let (worker, _) = files_machine(&s, &actor, id).await?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_files(request_id);
    s.hub.send(worker, ServerMsg::ProjectFiles { request_id, workspace, path: q.path, read: q.read });
    match tokio::time::timeout(std::time::Duration::from_secs(30), rx).await {
        Ok(Ok(WorkerMsg::ProjectFiles { ok: true, listing: Some(l), .. })) => Ok(Json(json!({ "listing": l }))),
        Ok(Ok(WorkerMsg::ProjectFiles { ok: true, file: Some(f), .. })) => Ok(Json(json!({ "file": f }))),
        Ok(Ok(WorkerMsg::ProjectFiles { error, .. })) => Err(AppError::bad(error)),
        _ => Err(AppError::Conflict("The worker did not answer in time (an older worker version can't show files; restart it).".into())),
    }
}

/// The machine a project's files are on (its own, else this one), when the person may use it and it is
/// online: its id and name. For the Files tab and the manager's `get_repo_status`.
pub async fn files_machine(s: &AppState, actor: &Actor, project: Uuid) -> ApiResult<(Uuid, String)> {
    let (preferred, name): (Option<Uuid>, Option<String>) =
        sqlx::query_as("SELECT p.preferred_worker_id, w.name FROM projects p LEFT JOIN workers w ON w.id = p.preferred_worker_id WHERE p.id = $1").bind(project).fetch_one(&s.db).await?;
    let worker = match preferred {
        Some(w) => w,
        None => sqlx::query_scalar("SELECT id FROM workers WHERE is_local").fetch_optional(&s.db).await?.ok_or_else(|| AppError::Conflict("Pick the machine this project's files are on (Projects → Edit).".into()))?,
    };
    let label = name.unwrap_or_else(|| "this machine".into());
    may_read(s, actor, worker, Some(project)).await?;
    // A repository given as a folder path is read straight from the disk: only on its owner's own machines.
    if super::projects::local_repo_machines(&s.db, project).await?.is_some_and(|ok| !ok.contains(&worker)) {
        return Err(AppError::Forbidden(format!(
            "This project's repository is a folder path, and {label} isn't its owner's machine, so its files aren't shown. Use a git URL, or pick the owner's machine (Projects → Edit)."
        )));
    }
    if !s.hub.is_online(worker) {
        return Err(AppError::Conflict(format!("{label} is offline, so its files can't be shown.")));
    }
    Ok((worker, label))
}

/// Fails unless `actor` may read files on `worker` for `project`: their own machine, or a share that runs
/// this project there. A "view" share shows the machine, not what is on its disk.
pub async fn may_read(s: &AppState, actor: &Actor, worker: Uuid, project: Option<Uuid>) -> ApiResult<()> {
    let ok = match access::run_access(&s.db, actor, worker).await? {
        Some(access::WorkerAccess::Owner) => true,
        Some(access::WorkerAccess::Shared(sh)) => sh.allows_project(project),
        None => false,
    };
    if ok {
        return Ok(());
    }
    let label: Option<String> = sqlx::query_scalar("SELECT name FROM workers WHERE id = $1").bind(worker).fetch_optional(&s.db).await?;
    let label = label.unwrap_or_else(|| "this machine".into());
    Err(AppError::Forbidden(format!("Its files are on {label}, which isn't shared with you for this project.")))
}
