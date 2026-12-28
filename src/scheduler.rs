//! Queued tasks: approved, and waiting for a worker with room. They start in their board order (the top
//! card first), when a turn ends, a worker connects, or a minute passes.

use uuid::Uuid;

use crate::error::AppError;
use crate::routes::sessions;
use crate::state::AppState;

/// Starts what can start now, in the background.
pub fn poke(s: &AppState) {
    let s = s.clone();
    tokio::spawn(async move { run(&s).await });
}

/// Starts every queued task a worker has room for.
pub async fn run(s: &AppState) {
    let _one_at_a_time = s.hub.scheduling.lock().await;
    // Repeating work and stand-ups that are due come first, so a task they queue can start now.
    crate::routes::scrum::run_due(s).await;
    crate::routes::retro::tick(s).await;
    crate::backup::daily(&s.db).await;
    crate::notify::overdue(s).await;
    crate::demo::tick(s).await;
    crate::routes::contact::tidy(s).await;
    for worker in s.hub.online() {
        crate::routes::team::deliver_waiting(s, worker).await;
    }
    // Reviews that waited for room come before new work takes it.
    crate::routes::review::retry_waiting(s).await;
    let rows: Result<Vec<(Uuid, String, Uuid, Uuid)>, _> = sqlx::query_as(
        "SELECT id, title, project_id, queued_by FROM tasks
         WHERE status = 'queued' AND queued_by IS NOT NULL AND assignee_id IS NOT NULL
         ORDER BY position, created_at, id LIMIT 200",
    )
    .fetch_all(&s.db)
    .await;
    let rows = match rows {
        Ok(r) => r,
        Err(e) => return tracing::warn!("queued tasks not read: {e}"),
    };
    for (id, title, project, user) in rows {
        let actor = match crate::auth::actor_by_id(&s.db, user).await {
            Ok(Some(a)) => a,
            Ok(None) => continue,
            Err(e) => return tracing::warn!("queued tasks not started: {e}"),
        };
        match sessions::start_task(s, &actor, id, Some("queued")).await {
            Ok(_) => {}
            // No room, or no worker yet: it keeps its place.
            Err(AppError::Conflict(_)) => {}
            Err(e @ (AppError::BadRequest(_) | AppError::Forbidden(_) | AppError::NotFound(_))) => {
                give_back(s, id).await;
                crate::notify::notify(
                    s,
                    user,
                    crate::notify::New { kind: "task_failed", title: format!("Couldn't start: {title}"), body: e.to_string(), link: format!("/projects/{project}?tab=board"), project_id: Some(project), ..Default::default() },
                )
                .await;
            }
            Err(e) => tracing::warn!("queued task {id} not started: {e}"),
        }
    }
}

/// Takes a task out of the queue: it waits for someone to start it.
pub async fn give_back(s: &AppState, task: Uuid) {
    let _ = sqlx::query("UPDATE tasks SET status = 'approved', queued_by = NULL, updated_at = now() WHERE id = $1 AND status = 'queued'").bind(task).execute(&s.db).await;
}
