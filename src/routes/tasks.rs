use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::activity::{self, Entry};
use crate::error::{ApiResult, AppError};
use crate::models::{Task, TaskInput, TASK_SELECT};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(one).patch(update).delete(remove))
        .route("/{id}/start", axum::routing::post(start))
        .route("/{id}/move", axum::routing::post(move_card))
}

async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Task> {
    sqlx::query_as::<_, Task>(&format!("{TASK_SELECT} WHERE t.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::not_found("Task"))
}

#[derive(Deserialize)]
struct Filter {
    project_id: Option<Uuid>,
    assignee_id: Option<Uuid>,
    status: Option<String>,
}

/// The task, if `actor` has at least `min` on its project.
async fn fetch_for(db: &sqlx::PgPool, actor: &Actor, id: Uuid, min: Role) -> ApiResult<Task> {
    let t = fetch(db, id).await?;
    access::require_project(db, actor, t.project_id, min).await.map_err(|e| match e {
        AppError::NotFound(_) => AppError::not_found("Task"),
        e => e,
    })?;
    Ok(t)
}

/// A chosen worker must be one the person may run agents on.
async fn check_worker(db: &sqlx::PgPool, actor: &Actor, worker: Option<Uuid>) -> ApiResult<()> {
    let Some(w) = worker else { return Ok(()) };
    match access::run_access(db, actor, w).await? {
        Some(access::WorkerAccess::Owner) => Ok(()),
        Some(access::WorkerAccess::Shared(sh)) if sh.access == "run" => Ok(()),
        _ => Err(AppError::bad("Pick a worker you may run agents on.")),
    }
}

/// Where a task sits: its parent is in the same project and may hold its kind (epics hold stories and tasks,
/// stories and tasks hold subtasks), and what it holds still fits. The fixed levels rule out cycles.
async fn check_place(db: &sqlx::PgPool, project: Uuid, me: Option<Uuid>, kind: &str, parent: Option<Uuid>) -> ApiResult<()> {
    if let Some(p) = parent {
        if Some(p) == me {
            return Err(AppError::bad("A task can't belong to itself."));
        }
        let row: Option<(Uuid, String)> = sqlx::query_as("SELECT project_id, kind FROM tasks WHERE id = $1").bind(p).fetch_optional(db).await?;
        let (pp, pk) = row.ok_or_else(|| AppError::bad("That epic or story doesn't exist."))?;
        if pp != project {
            return Err(AppError::bad("It can only belong to an epic or story of the same project."));
        }
        if !validate::may_hold(&pk, kind) {
            return Err(AppError::bad(format!("A {pk} can't hold a {kind}. Epics hold stories and tasks; stories and tasks hold subtasks.")));
        }
    } else if kind == "subtask" {
        return Err(AppError::bad("A subtask belongs to a story or a task: pick which."));
    }
    if let Some(me) = me {
        let kinds: Vec<String> = sqlx::query_scalar("SELECT DISTINCT kind FROM tasks WHERE parent_id = $1").bind(me).fetch_all(db).await?;
        if let Some(k) = kinds.iter().find(|k| !validate::may_hold(kind, k)) {
            return Err(AppError::bad(format!("It holds a {k}, which a {kind} can't. Move those out first.")));
        }
    }
    Ok(())
}

fn check_points(p: Option<i32>) -> ApiResult<Option<i32>> {
    match p {
        Some(n) if !(0..=100).contains(&n) => Err(AppError::bad("Points are 0 to 100.")),
        p => Ok(p),
    }
}

/// After `task` changed: its story (and that story's epic) is done once everything under it is finished and
/// something was done, and open again when something under it isn't.
pub async fn rollup(db: &sqlx::PgPool, task: Uuid) -> Result<(), sqlx::Error> {
    let parent: Option<Uuid> = sqlx::query_scalar("SELECT parent_id FROM tasks WHERE id = $1").bind(task).fetch_optional(db).await?.flatten();
    if let Some(p) = parent {
        settle_parent(db, p).await?;
    }
    Ok(())
}

async fn settle_parent(db: &sqlx::PgPool, parent: Uuid) -> Result<(), sqlx::Error> {
    let mut cur = Some(parent);
    while let Some(p) = cur {
        let (all, any): (Option<bool>, Option<bool>) =
            sqlx::query_as("SELECT bool_and(status IN ('done', 'rejected')), bool_or(status = 'done') FROM tasks WHERE parent_id = $1").bind(p).fetch_one(db).await?;
        if all == Some(true) && any == Some(true) {
            sqlx::query("UPDATE tasks SET status = 'done', completed_at = now(), updated_at = now() WHERE id = $1 AND status <> 'done'").bind(p).execute(db).await?;
        } else if all.is_some() {
            sqlx::query("UPDATE tasks SET status = 'approved', completed_at = NULL, updated_at = now() WHERE id = $1 AND status = 'done'").bind(p).execute(db).await?;
        }
        cur = sqlx::query_scalar("SELECT parent_id FROM tasks WHERE id = $1").bind(p).fetch_optional(db).await?.flatten();
    }
    Ok(())
}

/// An assignee must be an agent the person can see.
async fn check_assignee(db: &sqlx::PgPool, actor: &Actor, agent: Option<Uuid>) -> ApiResult<()> {
    match agent {
        Some(a) if !access::visible_agents(db, actor).await?.contains(&a) => Err(AppError::not_found("Agent")),
        _ => Ok(()),
    }
}

async fn list(State(s): State<AppState>, actor: Actor, Query(f): Query<Filter>) -> ApiResult<Json<Vec<Task>>> {
    let projects = access::visible_projects(&s.db, &actor).await?;
    if let Some(st) = &f.status {
        validate::one_of("Status", st, validate::TASK_STATUSES)?;
    }
    let rows = sqlx::query_as::<_, Task>(&format!(
        "{TASK_SELECT}
         WHERE ($1::uuid IS NULL OR t.project_id = $1) AND ($2::uuid IS NULL OR t.assignee_id = $2)
           AND ($3::text IS NULL OR t.status = $3) AND t.project_id = ANY($4)
         ORDER BY t.position, t.created_at DESC"
    ))
    .bind(f.project_id)
    .bind(f.assignee_id)
    .bind(f.status)
    .bind(&projects)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(rows))
}

async fn one(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Task>> {
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

pub(super) async fn create(
    State(s): State<AppState>,
    actor: Actor,
    Json(i): Json<TaskInput>,
) -> ApiResult<(StatusCode, Json<Task>)> {
    let project_id = i
        .project_id
        .ok_or_else(|| AppError::bad("Pick a project."))?;
    access::require_project(&s.db, &actor, project_id, Role::Editor).await?;
    check_assignee(&s.db, &actor, i.assignee_id.flatten()).await?;
    check_worker(&s.db, &actor, i.worker_id.flatten()).await?;
    let title = validate::name("Title", i.title.as_deref().unwrap_or(""))?;
    let description = validate::text(
        "Description",
        i.description.as_deref().unwrap_or(""),
        20_000,
    )?;
    let status = i
        .status
        .as_deref()
        .map(|v| validate::one_of("Status", v, validate::TASK_STATUSES))
        .transpose()?;
    let priority = i
        .priority
        .as_deref()
        .map(|v| validate::one_of("Priority", v, validate::PRIORITIES))
        .transpose()?;
    let assignee = i.assignee_id.flatten();
    let kind = i.kind.as_deref().map(|v| validate::one_of("Kind", v, validate::TASK_KINDS)).transpose()?.unwrap_or_else(|| "task".into());
    let parent = i.parent_id.flatten();
    check_place(&s.db, project_id, None, &kind, parent).await?;
    let acceptance = validate::acceptance(&i.acceptance.unwrap_or_default())?;
    let points = check_points(i.points.flatten())?;
    let labels = validate::labels(&i.labels.unwrap_or_default())?;
    let mut tx = s.db.begin().await?;
    // A new card goes on top of its column.
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, completed_at, worker_id, kind, parent_id, acceptance, points, labels, due_at, position)
         VALUES ($1, $2, $3, COALESCE($4, 'approved'), COALESCE($5, 'normal'), $6, CASE WHEN $4 = 'done' THEN now() END, $7, $8, $9, $10, $11, $12, $13,
                 (SELECT COALESCE(min(position), 0) - 1000 FROM tasks WHERE project_id = $1 AND status = COALESCE($4, 'approved')))
         RETURNING id",
    )
    .bind(project_id)
    .bind(&title)
    .bind(description)
    .bind(status)
    .bind(priority)
    .bind(assignee)
    .bind(i.worker_id.flatten())
    .bind(&kind)
    .bind(parent)
    .bind(&acceptance)
    .bind(points)
    .bind(&labels)
    .bind(i.due_at.flatten())
    .fetch_one(&mut *tx)
    .await?;
    activity::log(
        &mut *tx,
        Entry {
            project_id: Some(project_id),
            agent_id: assignee,
            task_id: Some(id),
            kind: "task.created",
            message: format!("Task created: {title}"),
            user_id: Some(actor.id),
            detail: None,
        },
    )
    .await?;
    tx.commit().await?;
    rollup(&s.db, id).await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, id).await?)))
}

pub(super) async fn update(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(i): Json<TaskInput>,
) -> ApiResult<Json<Task>> {
    fetch_for(&s.db, &actor, id, Role::Editor).await?;
    // A queued task starts as whoever approved it, on their machines. Changed by someone else, it isn't
    // what they approved: it leaves the queue first, before anything in it changes.
    if i.title.is_some() || i.description.is_some() || i.assignee_id.is_some() || i.worker_id.is_some() {
        sqlx::query("UPDATE tasks SET status = 'approved', queued_by = NULL, updated_at = now() WHERE id = $1 AND status = 'queued' AND queued_by <> $2").bind(id).bind(actor.id).execute(&s.db).await?;
    }
    if let Some(a) = i.assignee_id {
        check_assignee(&s.db, &actor, a).await?;
    }
    if let Some(w) = i.worker_id {
        check_worker(&s.db, &actor, w).await?;
        sqlx::query("UPDATE tasks SET worker_id = $2, updated_at = now() WHERE id = $1").bind(id).bind(w).execute(&s.db).await?;
    }
    if i.project_id.is_some() {
        return Err(AppError::bad("A task cannot move to another project."));
    }
    let title = i
        .title
        .as_deref()
        .map(|v| validate::name("Title", v))
        .transpose()?;
    let description = i
        .description
        .as_deref()
        .map(|v| validate::text("Description", v, 20_000))
        .transpose()?;
    let status = i
        .status
        .as_deref()
        .map(|v| validate::one_of("Status", v, validate::TASK_STATUSES))
        .transpose()?;
    let priority = i
        .priority
        .as_deref()
        .map(|v| validate::one_of("Priority", v, validate::PRIORITIES))
        .transpose()?;
    let before = fetch(&s.db, id).await?;
    let kind = i.kind.as_deref().map(|v| validate::one_of("Kind", v, validate::TASK_KINDS)).transpose()?;
    let parent = match i.parent_id {
        Some(p) => p,
        None => before.parent_id,
    };
    if kind.is_some() || i.parent_id.is_some() {
        check_place(&s.db, before.project_id, Some(id), kind.as_deref().unwrap_or(&before.kind), parent).await?;
    }
    let acceptance = i.acceptance.as_deref().map(validate::acceptance).transpose()?;
    let points = i.points.map(check_points).transpose()?;
    let labels = i.labels.as_deref().map(validate::labels).transpose()?;
    let mut tx = s.db.begin().await?;
    sqlx::query(
        "UPDATE tasks SET title = COALESCE($2, title), description = COALESCE($3, description),
             status = COALESCE($4, status), priority = COALESCE($5, priority),
             assignee_id = CASE WHEN $6 THEN $7 ELSE assignee_id END,
             kind = COALESCE($8, kind), parent_id = CASE WHEN $9 THEN $10 ELSE parent_id END,
             acceptance = COALESCE($11, acceptance), points = CASE WHEN $12 THEN $13 ELSE points END,
             labels = COALESCE($14, labels), due_at = CASE WHEN $15 THEN $16 ELSE due_at END, overdue_told_at = CASE WHEN $15 THEN NULL ELSE overdue_told_at END,
             completed_at = CASE WHEN $4 = 'done' AND status <> 'done' THEN now()
                                 WHEN $4 IS NOT NULL AND $4 <> 'done' THEN NULL ELSE completed_at END,
             queued_by = CASE WHEN $4 IS NOT NULL AND $4 <> 'queued' THEN NULL ELSE queued_by END,
             updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(title)
    .bind(description)
    .bind(&status)
    .bind(priority)
    .bind(i.assignee_id.is_some())
    .bind(i.assignee_id.flatten())
    .bind(&kind)
    .bind(i.parent_id.is_some())
    .bind(parent)
    .bind(&acceptance)
    .bind(points.is_some())
    .bind(points.flatten())
    .bind(&labels)
    .bind(i.due_at.is_some())
    .bind(i.due_at.flatten())
    .execute(&mut *tx)
    .await?;
    let after_assignee = if i.assignee_id.is_some() {
        i.assignee_id.flatten()
    } else {
        before.assignee_id
    };
    if let Some(st) = status.as_ref().filter(|st| **st != before.status) {
        activity::log(
            &mut *tx,
            Entry {
                project_id: Some(before.project_id),
                agent_id: after_assignee,
                task_id: Some(id),
                kind: "task.status",
                message: format!("{} → {st}", before.title),
                user_id: Some(actor.id),
                detail: None,
            },
        )
        .await?;
    }
    if i.assignee_id.is_some() && after_assignee != before.assignee_id {
        let msg = match after_assignee {
            Some(a) => {
                let name: String = sqlx::query_scalar("SELECT name FROM agents WHERE id = $1")
                    .bind(a)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| AppError::bad("That agent does not exist."))?;
                format!("{} assigned to {name}", before.title)
            }
            None => format!("{} unassigned", before.title),
        };
        activity::log(
            &mut *tx,
            Entry {
                project_id: Some(before.project_id),
                agent_id: after_assignee,
                task_id: Some(id),
                kind: "task.assigned",
                message: msg,
                user_id: Some(actor.id),
                detail: None,
            },
        )
        .await?;
    }
    tx.commit().await?;
    rollup(&s.db, id).await?;
    if let Some(old) = before.parent_id.filter(|o| Some(*o) != parent) {
        settle_parent(&s.db, old).await?;
    }
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

pub(super) async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let t = fetch_for(&s.db, &actor, id, Role::Editor).await?;
    let n = sqlx::query("DELETE FROM tasks WHERE id = $1")
        .bind(id)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Task"));
    }
    if let Some(p) = t.parent_id {
        settle_parent(&s.db, p).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /api/tasks/{id}/start`: its agent starts working on it now (on the task's worker, or one
/// Scraptron picks). Needs an assignee and the editor role.
async fn start(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Task>> {
    let t = fetch_for(&s.db, &actor, id, Role::Editor).await?;
    if t.kind == "epic" {
        return Err(AppError::bad("An epic is a group: start its stories and tasks."));
    }
    if t.children > 0 {
        return Err(AppError::bad("Start its subtasks; it is done when they are."));
    }
    let agent = t.assignee_id.ok_or_else(|| AppError::bad("Assign an agent first."))?;
    if matches!(t.status.as_str(), "running") {
        return Err(AppError::Conflict("This task is already running.".into()));
    }
    // As on the board: taking work out of the backlog is the project manager's call.
    if t.status == "backlog" {
        access::require_project(&s.db, &actor, t.project_id, Role::Manager)
            .await
            .map_err(|_| AppError::Forbidden("Taking work out of the backlog needs the manager role on this project.".into()))?;
    }
    crate::routes::sessions::start_task(&s, &actor, id, None).await?;
    activity::log(
        &s.db,
        Entry { project_id: Some(t.project_id), agent_id: Some(agent), task_id: Some(id), kind: "task.started", message: format!("Started: {}", t.title), user_id: Some(actor.id), detail: None },
    )
    .await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct MoveInput {
    /// The column it goes to (its status).
    pub status: String,
    /// The cards it lands between (`before` is above it, `after` below), in that column.
    #[serde(default)]
    pub before: Option<Uuid>,
    #[serde(default)]
    pub after: Option<Uuid>,
    /// Review → Running: what should change.
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(serde::Serialize)]
pub(super) struct Moved {
    /// What happened, when more than a move (it started, it waits for a worker, it was accepted…).
    pub message: String,
    task: Task,
}

/// How many cards a column of `project` may hold (`None`: no limit).
async fn wip_limit(db: &sqlx::PgPool, project: Uuid, status: &str) -> Result<Option<i64>, sqlx::Error> {
    let v: Option<i64> = sqlx::query_scalar("SELECT (wip_limits ->> $2)::bigint FROM projects WHERE id = $1").bind(project).bind(status).fetch_optional(db).await?.flatten();
    Ok(v)
}

/// `POST /api/tasks/{id}/move`: a card dragged to a column and a place. A move between columns is what the
/// column means, checked as if done by hand: onto Running starts it (or queues it when no worker has
/// room), Review → Done accepts it, Review → Running sends it back with a comment. A card in a turn is
/// stopped first; scheduling something from the backlog takes the manager role; a full column says so.
pub(super) async fn move_card(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<MoveInput>) -> ApiResult<Json<Moved>> {
    let t = fetch_for(&s.db, &actor, id, Role::Editor).await?;
    let to = validate::one_of("Status", &i.status, validate::TASK_STATUSES)?;
    let label = |st: &str| match st {
        "approved" => "To do".to_string(),
        other => {
            let mut c = other.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        }
    };
    // Where it lands: between its new neighbours, which must be cards of that column.
    let neighbour = |n: Option<Uuid>| {
        let db = s.db.clone();
        let (project, to) = (t.project_id, to.clone());
        async move {
            match n {
                None => Ok(None),
                Some(n) => {
                    let p: Option<f64> = sqlx::query_scalar("SELECT position FROM tasks WHERE id = $1 AND project_id = $2 AND status = $3 AND id <> $4")
                        .bind(n)
                        .bind(project)
                        .bind(&to)
                        .bind(id)
                        .fetch_optional(&db)
                        .await?;
                    p.map(Some).ok_or_else(|| AppError::bad("Drop it next to a card of the same column and project."))
                }
            }
        }
    };
    let (above, below) = (neighbour(i.before).await?, neighbour(i.after).await?);
    let position = match (above, below) {
        (Some(a), Some(b)) => (a + b) / 2.0,
        (Some(a), None) => a + 1000.0,
        (None, Some(b)) => b - 1000.0,
        (None, None) => sqlx::query_scalar::<_, f64>("SELECT COALESCE(min(position), 0) - 1000 FROM tasks WHERE project_id = $1 AND status = $2 AND id <> $3")
            .bind(t.project_id)
            .bind(&to)
            .bind(id)
            .fetch_one(&s.db)
            .await?,
    };
    let place = |db: sqlx::PgPool| async move {
        sqlx::query("UPDATE tasks SET position = $2 WHERE id = $1").bind(id).bind(position).execute(&db).await
    };
    if to == t.status {
        place(s.db.clone()).await?;
        return Ok(Json(Moved { message: String::new(), task: fetch(&s.db, id).await? }));
    }
    if t.status == "running" {
        return Err(AppError::Conflict("Its agent is working on it. Stop its chat first, then move it.".into()));
    }
    if t.status == "backlog" && to != "rejected" {
        access::require_project(&s.db, &actor, t.project_id, Role::Manager)
            .await
            .map_err(|_| AppError::Forbidden("Taking work out of the backlog needs the manager role on this project.".into()))?;
    }
    if let Some(limit) = wip_limit(&s.db, t.project_id, &to).await? {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM tasks WHERE project_id = $1 AND status = $2 AND id <> $3").bind(t.project_id).bind(&to).bind(id).fetch_one(&s.db).await?;
        if n >= limit {
            return Err(AppError::Conflict(format!("{} is full ({n} of {limit}). Finish or move a card out first.", label(&to))));
        }
    }
    let message = match (t.status.as_str(), to.as_str()) {
        ("review", "done") => {
            super::review::accept_task(&s, &actor, &t, false).await?;
            format!("\"{}\" is done.", t.title)
        }
        ("review", "running") => {
            let comment = i.comment.as_deref().unwrap_or("");
            super::review::changes_task(&s, &actor, &t, comment).await?;
            "Sent back to its chat with your comment.".to_string()
        }
        (_, "running") => {
            if t.kind == "epic" || t.children > 0 {
                return Err(AppError::bad("Its subtasks are what runs: start those."));
            }
            if t.assignee_id.is_none() {
                return Err(AppError::bad("Assign an agent first."));
            }
            match crate::routes::sessions::start_task(&s, &actor, id, None).await {
                Ok(_) => "Started.".to_string(),
                // No room or no worker: it waits in the queue and starts on its own.
                Err(AppError::Conflict(why)) => {
                    sqlx::query("UPDATE tasks SET status = 'queued', queued_by = $2, updated_at = now() WHERE id = $1 AND status NOT IN ('running', 'done')")
                        .bind(id)
                        .bind(actor.id)
                        .execute(&s.db)
                        .await?;
                    format!("Queued: {why}")
                }
                Err(e) => return Err(e),
            }
        }
        (_, "queued") => {
            if t.assignee_id.is_none() {
                return Err(AppError::bad("Assign an agent first."));
            }
            sqlx::query("UPDATE tasks SET status = 'queued', queued_by = $2, updated_at = now() WHERE id = $1").bind(id).bind(actor.id).execute(&s.db).await?;
            crate::scheduler::poke(&s);
            "Queued: it starts when a worker has room.".to_string()
        }
        _ => {
            sqlx::query(
                "UPDATE tasks SET status = $2, queued_by = NULL, completed_at = CASE WHEN $2 = 'done' THEN now() ELSE NULL END, updated_at = now() WHERE id = $1",
            )
            .bind(id)
            .bind(&to)
            .execute(&s.db)
            .await?;
            String::new()
        }
    };
    place(s.db.clone()).await?;
    rollup(&s.db, id).await?;
    activity::log(
        &s.db,
        Entry { project_id: Some(t.project_id), agent_id: t.assignee_id, task_id: Some(id), kind: "task.status", message: format!("{} → {to}", t.title), user_id: Some(actor.id), detail: None },
    )
    .await?;
    Ok(Json(Moved { message, task: fetch(&s.db, id).await? }))
}
