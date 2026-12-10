use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use uuid::Uuid;

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::FromRow;

use crate::access::{self, Actor, Role};
use crate::activity::{self, Entry};
use crate::error::{ApiResult, AppError};
use crate::models::{Project, ProjectInput, PROJECT_SELECT};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(one).patch(update).delete(remove))
        .route("/{id}/teams/{team_id}", put(add_team).delete(remove_team))
        .route(
            "/{id}/agents/{agent_id}",
            put(add_agent).delete(remove_agent),
        )
        .route("/{id}/members", get(members))
        .route("/{id}/members/{user_id}", patch(set_member).delete(remove_member))
        .route("/{id}/invites", post(invite))
        .route("/{id}/link-repo", post(link_repo))
        .merge(super::accounts::project_router())
}

/// The project as `actor` sees it (with their role), if they may see it at all.
async fn fetch_for(db: &sqlx::PgPool, actor: &Actor, id: Uuid, min: Role) -> ApiResult<Project> {
    let role = access::require_project(db, actor, id, min).await?;
    let mut p = fetch(db, id).await?;
    p.my_role = role.as_str().into();
    Ok(p)
}

/// Fails unless `actor` may run sessions on the worker (their own, or shared with `run`).
async fn check_worker(db: &sqlx::PgPool, actor: &Actor, worker: Uuid) -> ApiResult<()> {
    match access::run_access(db, actor, worker).await? {
        Some(access::WorkerAccess::Owner) => Ok(()),
        Some(access::WorkerAccess::Shared(sh)) if sh.access == "run" => Ok(()),
        _ => Err(AppError::bad("Pick a worker you may run agents on.")),
    }
}

pub async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Project> {
    sqlx::query_as::<_, Project>(&format!("{PROJECT_SELECT} WHERE p.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::not_found("Project"))
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Project>>> {
    let roles = access::project_roles(&s.db, &actor).await?;
    let ids: Vec<Uuid> = roles.keys().copied().collect();
    let mut rows = sqlx::query_as::<_, Project>(&format!(
        "{PROJECT_SELECT} WHERE p.id = ANY($1) ORDER BY (p.status = 'archived'), p.updated_at DESC"
    ))
    .bind(&ids)
    .fetch_all(&s.db)
    .await?;
    for p in &mut rows {
        p.my_role = roles.get(&p.id).map(|r| r.as_str()).unwrap_or("viewer").into();
    }
    Ok(Json(rows))
}

async fn one(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Project>> {
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

struct Clean {
    name: Option<String>,
    description: Option<String>,
    status: Option<String>,
    repo_url: Option<String>,
    default_branch: Option<String>,
    workspace_kind: Option<String>,
    folder: Option<String>,
    worktrees_in_folder: Option<bool>,
    reviewer_id: Option<Option<Uuid>>,
    wip_limits: Option<serde_json::Value>,
    issue_writeback: Option<bool>,
    template: Option<String>,
    preferred_worker_id: Option<Option<Uuid>>,
}

fn clean(i: ProjectInput) -> ApiResult<Clean> {
    Ok(Clean {
        name: i
            .name
            .as_deref()
            .map(|v| validate::name("Name", v))
            .transpose()?,
        description: i
            .description
            .as_deref()
            .map(|v| validate::text("Description", v, 5000))
            .transpose()?,
        status: i
            .status
            .as_deref()
            .map(|v| validate::one_of("Status", v, validate::PROJECT_STATUSES))
            .transpose()?,
        repo_url: i.repo_url.as_deref().map(validate::repo).transpose()?,
        default_branch: i
            .default_branch
            .as_deref()
            .map(validate::branch)
            .transpose()?,
        workspace_kind: i.workspace_kind.as_deref().map(|v| validate::one_of("Workspace", v, validate::WORKSPACE_KINDS)).transpose()?,
        folder: i.folder.as_deref().map(validate::folder).transpose()?,
        worktrees_in_folder: i.worktrees_in_folder,
        reviewer_id: i.reviewer_id,
        wip_limits: i.wip_limits.as_ref().map(validate::wip_limits).transpose()?,
        issue_writeback: i.issue_writeback,
        template: i.template.as_deref().map(|v| validate::one_of("Template", v, validate::TEMPLATES)).transpose()?,
        preferred_worker_id: i.preferred_worker_id,
    })
}

/// A project without git lives on one machine: its worker must be set, and a picked folder must be on one of
/// your own machines (only its person browses a worker's folders).
async fn check_workspace(db: &sqlx::PgPool, actor: &Actor, kind: &str, folder: &str, worker: Option<Uuid>) -> ApiResult<()> {
    if kind == "git" {
        return Ok(());
    }
    let worker = worker.ok_or_else(|| AppError::bad("Pick the machine this project's folder is on (Runs on)."))?;
    if kind == "folder" {
        if folder.is_empty() {
            return Err(AppError::bad("Pick the folder the agents work in."));
        }
        if !matches!(access::run_access(db, actor, worker).await?, Some(access::WorkerAccess::Owner)) || !own_machine(db, actor, worker).await? {
            return Err(AppError::bad("A folder can only be picked on one of your own machines."));
        }
    }
    Ok(())
}

/// A reviewer must be an agent (not a manager) the person can see.
async fn check_reviewer(db: &sqlx::PgPool, actor: &Actor, agent: Option<Uuid>) -> ApiResult<()> {
    let Some(a) = agent else { return Ok(()) };
    let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM agents WHERE id = $1").bind(a).fetch_optional(db).await?;
    if kind.as_deref() != Some("agent") || !access::visible_agents(db, actor).await?.contains(&a) {
        return Err(AppError::bad("Pick one of your agents as the reviewer."));
    }
    Ok(())
}

/// A git repository given as a folder path is read and cloned straight from a machine's disk, so it names a
/// folder on its project owner's own machines: only they set it, and a machine named for it must be theirs.
async fn check_local_repo(db: &sqlx::PgPool, actor: &Actor, repo: &str, worker: Option<Uuid>, project_owner: Option<Uuid>) -> ApiResult<()> {
    if repo.is_empty() || !validate::is_local_path(repo) {
        return Ok(());
    }
    let mine = access::own_worker(actor, project_owner)
        && match worker {
            Some(w) => matches!(access::run_access(db, actor, w).await?, Some(access::WorkerAccess::Owner)) && own_machine(db, actor, w).await?,
            None => true,
        };
    if !mine {
        return Err(AppError::bad(
            "A folder path as the repository is for the project's owner, on one of their own machines: pick it under Runs on, or use a git URL (git@github.com:you/app.git or https://…).",
        ));
    }
    Ok(())
}

/// Worktrees in the project's folder need a git repository given as a folder path: a clone has no folder of
/// the person's to put them in.
fn check_worktrees_in_folder(on: bool, kind: &str, repo: &str) -> ApiResult<()> {
    if on && (kind != "git" || repo.trim().is_empty() || !validate::is_local_path(repo)) {
        return Err(AppError::bad(
            "Worktrees in the project folder need a git repository that is a folder on your machine (like ~/code/app). Set the repository to a folder, or turn this off.",
        ));
    }
    Ok(())
}

/// The machines a git project's repository folder path may be read on: its owner's own (an ownerless machine
/// is the admins'). `None` when the repository is a URL any worker can clone.
pub async fn local_repo_machines(db: &sqlx::PgPool, project: Uuid) -> ApiResult<Option<Vec<Uuid>>> {
    let row: Option<(String, String, Option<Uuid>)> = sqlx::query_as("SELECT workspace_kind, repo_url, owner_id FROM projects WHERE id = $1").bind(project).fetch_optional(db).await?;
    let Some((kind, repo, owner)) = row else { return Ok(None) };
    if kind != "git" || repo.is_empty() || !validate::is_local_path(&repo) {
        return Ok(None);
    }
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT w.id FROM workers w
         WHERE w.owner_id = $1
            OR (w.owner_id IS NULL AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.role = 'admin')))",
    )
    .bind(owner)
    .fetch_all(db)
    .await?;
    Ok(Some(ids))
}

async fn own_machine(db: &sqlx::PgPool, actor: &Actor, worker: Uuid) -> ApiResult<bool> {
    let owner: Option<Option<Uuid>> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1").bind(worker).fetch_optional(db).await?;
    Ok(owner.is_some_and(|o| access::own_worker(actor, o)))
}

async fn create(
    State(s): State<AppState>,
    actor: Actor,
    Json(input): Json<ProjectInput>,
) -> ApiResult<(StatusCode, Json<Project>)> {
    Ok((StatusCode::CREATED, Json(create_project(&s, &actor, input).await?)))
}

/// A new project owned by `actor` (also used by the CEO Manager's `create_project` tool).
pub async fn create_project(s: &AppState, actor: &Actor, input: ProjectInput) -> ApiResult<Project> {
    let c = clean(input)?;
    let kind = c.workspace_kind.clone().unwrap_or_else(|| "git".into());
    if let Some(Some(w)) = c.preferred_worker_id {
        check_worker(&s.db, actor, w).await?;
    }
    let name = c.name.ok_or_else(|| AppError::bad("Name is required."))?;
    let folder = if kind == "folder" { c.folder.clone().unwrap_or_default() } else { String::new() };
    check_workspace(&s.db, actor, &kind, &folder, c.preferred_worker_id.flatten()).await?;
    if kind == "git" {
        check_local_repo(&s.db, actor, c.repo_url.as_deref().unwrap_or_default(), c.preferred_worker_id.flatten(), Some(actor.id)).await?;
    }
    let in_folder = c.worktrees_in_folder.unwrap_or(false);
    check_worktrees_in_folder(in_folder, &kind, c.repo_url.as_deref().unwrap_or_default())?;
    check_reviewer(&s.db, actor, c.reviewer_id.flatten()).await?;
    let mut tx = s.db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO projects (name, description, status, repo_url, default_branch, preferred_worker_id, owner_id, workspace_kind, folder, reviewer_id,
                               template, wip_limits, issue_writeback, worktrees_in_folder)
         VALUES ($1, $2, COALESCE($3, 'active'), $4, COALESCE($5, 'main'), $6, $7, $8, $9, $10, COALESCE($11, ''), COALESCE($12, '{}'), COALESCE($13, false), $14) RETURNING id",
    )
    .bind(&name)
    .bind(c.description.unwrap_or_default())
    .bind(c.status)
    .bind(c.repo_url.unwrap_or_default())
    .bind(c.default_branch)
    .bind(c.preferred_worker_id.flatten())
    .bind(actor.id)
    .bind(&kind)
    .bind(&folder)
    .bind(c.reviewer_id.flatten())
    .bind(&c.template)
    .bind(&c.wip_limits)
    .bind(c.issue_writeback)
    .bind(in_folder)
    .fetch_one(&mut *tx)
    .await?;
    activity::log(
        &mut *tx,
        Entry {
            project_id: Some(id),
            kind: "project.created",
            user_id: Some(actor.id),
            message: format!("Project {name} created"),
            ..Default::default()
        },
    )
    .await?;
    tx.commit().await?;
    fetch_for(&s.db, actor, id, Role::Viewer).await
}

async fn update(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(input): Json<ProjectInput>,
) -> ApiResult<Json<Project>> {
    update_project(&s, &actor, id, input).await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

/// Changes a project, for the Projects page and the manager's `update_project` alike: a manager of the
/// project only, the same checks either way, and the old and new values in Activity.
pub async fn update_project(s: &AppState, actor: &Actor, id: Uuid, input: ProjectInput) -> ApiResult<()> {
    access::require_project(&s.db, actor, id, Role::Manager).await?;
    let c = clean(input)?;
    let before = fetch(&s.db, id).await?;
    // Where the agents work, after this change.
    let kind = c.workspace_kind.clone().unwrap_or_else(|| before.workspace_kind.clone());
    if let Some(Some(w)) = c.preferred_worker_id {
        check_worker(&s.db, actor, w).await?;
    }
    let folder = if kind == "folder" { c.folder.clone().unwrap_or_else(|| before.folder.clone()) } else { String::new() };
    let worker = match c.preferred_worker_id {
        Some(w) => w,
        None => before.preferred_worker_id,
    };
    let repo = c.repo_url.clone().unwrap_or_else(|| before.repo_url.clone());
    // Asked for, it needs a folder path; kept from before, it goes off when the repository stops being one.
    let in_folder = match c.worktrees_in_folder {
        Some(on) => on,
        None => before.worktrees_in_folder && kind == "git" && !repo.trim().is_empty() && validate::is_local_path(&repo),
    };
    // Turned on, agents work in the repository's own folder: as for the folder path itself, its owner decides.
    let turned_on = in_folder && !before.worktrees_in_folder;
    if kind == "git" && (kind != before.workspace_kind || repo != before.repo_url || worker != before.preferred_worker_id || turned_on) {
        check_local_repo(&s.db, actor, &repo, worker, before.owner_id).await?;
    }
    check_worktrees_in_folder(in_folder, &kind, &repo)?;
    let moved = kind != before.workspace_kind || folder != before.folder || (kind != "git" && worker != before.preferred_worker_id);
    if moved {
        check_workspace(&s.db, actor, &kind, &folder, worker).await?;
        let busy: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sessions WHERE project_id = $1 AND status IN ('starting', 'running'))").bind(id).fetch_one(&s.db).await?;
        if busy {
            return Err(AppError::Conflict("An agent is working in this project. Change where it works once its turn ends.".into()));
        }
    }
    check_reviewer(&s.db, actor, c.reviewer_id.flatten()).await?;
    let mut tx = s.db.begin().await?;
    sqlx::query(
        "UPDATE projects SET name = COALESCE($2, name), description = COALESCE($3, description),
             status = COALESCE($4, status), repo_url = COALESCE($5, repo_url),
             default_branch = COALESCE($6, default_branch),
             preferred_worker_id = CASE WHEN $7 THEN $8 ELSE preferred_worker_id END,
             workspace_kind = $9, folder = $10, reviewer_id = CASE WHEN $11 THEN $12 ELSE reviewer_id END,
             wip_limits = COALESCE($13, wip_limits), issue_writeback = COALESCE($14, issue_writeback),
             worktrees_in_folder = $15, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&c.name)
    .bind(&c.description)
    .bind(&c.status)
    .bind(&c.repo_url)
    .bind(&c.default_branch)
    .bind(c.preferred_worker_id.is_some())
    .bind(c.preferred_worker_id.flatten())
    .bind(&kind)
    .bind(&folder)
    .bind(c.reviewer_id.is_some())
    .bind(c.reviewer_id.flatten())
    .bind(&c.wip_limits)
    .bind(c.issue_writeback)
    .bind(in_folder)
    .execute(&mut *tx)
    .await?;
    if let Some(status) = c.status.as_ref().filter(|st| **st != before.status) {
        activity::log(
            &mut *tx,
            Entry {
                project_id: Some(id),
                kind: "project.status",
                message: format!(
                    "Project {} is now {status}",
                    c.name.as_deref().unwrap_or(&before.name)
                ),
                ..Default::default()
            },
        )
        .await?;
    }
    // What a person reads in Activity: each plain field that changed, before and after.
    let changed: Vec<(&str, &str, &str)> = [
        ("name", before.name.as_str(), c.name.as_deref()),
        ("description", before.description.as_str(), c.description.as_deref()),
        ("repo", before.repo_url.as_str(), c.repo_url.as_deref()),
        ("branch", before.default_branch.as_str(), c.default_branch.as_deref()),
    ]
    .into_iter()
    .filter_map(|(k, old, new)| new.filter(|n| *n != old).map(|n| (k, old, n)))
    .collect();
    if !changed.is_empty() {
        let before_v: serde_json::Map<String, serde_json::Value> = changed.iter().map(|(k, o, _)| (k.to_string(), json!(o))).collect();
        let after_v: serde_json::Map<String, serde_json::Value> = changed.iter().map(|(k, _, n)| (k.to_string(), json!(n))).collect();
        activity::log(
            &mut *tx,
            Entry {
                project_id: Some(id),
                kind: "project.updated",
                user_id: Some(actor.id),
                message: format!("{} changed the project {}: {}", actor.name, c.name.as_deref().unwrap_or(&before.name), changed.iter().map(|c| c.0).collect::<Vec<_>>().join(", ")),
                detail: Some(json!({ "before": before_v, "after": after_v })),
                ..Default::default()
            },
        )
        .await?;
    }
    tx.commit().await?;
    // A reviewer picked now also looks at what already waits in review and nobody has looked at yet.
    if let Some(Some(reviewer)) = c.reviewer_id.filter(|r| *r != before.reviewer_id) {
        let waiting: Vec<Uuid> = sqlx::query_scalar(
            "SELECT id FROM tasks WHERE project_id = $1 AND status = 'review' AND review_verdict = '' AND review_session_id IS NULL",
        )
        .bind(id)
        .fetch_all(&s.db)
        .await?;
        if !waiting.is_empty() {
            tracing::info!(project = %id, %reviewer, count = waiting.len(), "the new reviewer looks at tasks already in review");
            let s2 = s.clone();
            tokio::spawn(async move {
                for task in waiting {
                    super::review::start_review(&s2, task).await;
                }
            });
        }
    }
    Ok(())
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let name: Option<String> = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    super::sessions::delete_sessions(&s, super::sessions::Deleted::Project(id)).await?;
    let name = name.ok_or_else(|| AppError::not_found("Project"))?;
    activity::log(
        &s.db,
        Entry {
            kind: "project.deleted",
            user_id: Some(actor.id),
            message: format!("Project {name} deleted"),
            ..Default::default()
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_team(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, team_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Project>> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    if !access::visible_teams(&s.db, &actor).await?.contains(&team_id) {
        return Err(AppError::not_found("Team"));
    }
    let mut tx = s.db.begin().await?;
    add_project_team(&mut tx, &actor, id, team_id).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

async fn remove_team(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, team_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Project>> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let mut tx = s.db.begin().await?;
    remove_project_team(&mut tx, &actor, id, team_id).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

async fn add_agent(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Project>> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    if !access::visible_agents(&s.db, &actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    let mut tx = s.db.begin().await?;
    add_project_agent(&mut tx, &actor, id, agent_id).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

async fn remove_agent(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Project>> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let mut tx = s.db.begin().await?;
    remove_project_agent(&mut tx, &actor, id, agent_id).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, Role::Viewer).await?))
}

// ----- who works on a project: shared with the CEO Manager's tools (`routes/manager_org.rs`) -----
// Callers check first: the manager role on the project, and a team or agent the person can see.

/// Puts a team on a project. True when it wasn't there before.
pub async fn add_project_team(tx: &mut sqlx::PgConnection, actor: &Actor, project: Uuid, team: Uuid) -> ApiResult<bool> {
    let added = sqlx::query("INSERT INTO project_teams (project_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(project).bind(team).execute(&mut *tx).await?.rows_affected() > 0;
    if added {
        let name: String = sqlx::query_scalar("SELECT name FROM teams WHERE id = $1").bind(team).fetch_one(&mut *tx).await?;
        log_membership(tx, actor, project, None, "project.team_added", format!("Team {name} joined the project"), json!({ "team": name }), true).await?;
    }
    Ok(added)
}

/// Takes a team off a project. True when it was on it.
pub async fn remove_project_team(tx: &mut sqlx::PgConnection, actor: &Actor, project: Uuid, team: Uuid) -> ApiResult<bool> {
    let name: Option<String> = sqlx::query_scalar("DELETE FROM project_teams pt USING teams t WHERE pt.project_id = $1 AND pt.team_id = $2 AND t.id = pt.team_id RETURNING t.name")
        .bind(project)
        .bind(team)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(name) = &name {
        log_membership(tx, actor, project, None, "project.team_removed", format!("Team {name} left the project"), json!({ "team": name }), false).await?;
    }
    Ok(name.is_some())
}

/// Puts an agent on a project. True when it wasn't there before.
pub async fn add_project_agent(tx: &mut sqlx::PgConnection, actor: &Actor, project: Uuid, agent: Uuid) -> ApiResult<bool> {
    let added = sqlx::query("INSERT INTO project_agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING").bind(project).bind(agent).execute(&mut *tx).await?.rows_affected() > 0;
    if added {
        let name: String = sqlx::query_scalar("SELECT name FROM agents WHERE id = $1").bind(agent).fetch_one(&mut *tx).await?;
        log_membership(tx, actor, project, Some(agent), "project.agent_added", format!("{name} joined the project"), json!({ "agent": name }), true).await?;
    }
    Ok(added)
}

/// Takes an agent off a project (its own place there; a team it is on may still bring it). True when it was on it.
pub async fn remove_project_agent(tx: &mut sqlx::PgConnection, actor: &Actor, project: Uuid, agent: Uuid) -> ApiResult<bool> {
    let name: Option<String> = sqlx::query_scalar("DELETE FROM project_agents pa USING agents a WHERE pa.project_id = $1 AND pa.agent_id = $2 AND a.id = pa.agent_id RETURNING a.name")
        .bind(project)
        .bind(agent)
        .fetch_optional(&mut *tx)
        .await?;
    if let Some(name) = &name {
        log_membership(tx, actor, project, Some(agent), "project.agent_removed", format!("{name} left the project"), json!({ "agent": name }), false).await?;
    }
    Ok(name.is_some())
}

#[allow(clippy::too_many_arguments)]
async fn log_membership(tx: &mut sqlx::PgConnection, actor: &Actor, project: Uuid, agent: Option<Uuid>, kind: &str, message: String, what: serde_json::Value, joined: bool) -> ApiResult<()> {
    activity::log(
        &mut *tx,
        Entry {
            project_id: Some(project),
            agent_id: agent,
            kind,
            message,
            user_id: Some(actor.id),
            detail: Some(if joined { json!({ "before": null, "after": what }) } else { json!({ "before": what, "after": null }) }),
            ..Default::default()
        },
    )
    .await?;
    Ok(())
}

// ----- members -----

#[derive(Serialize, FromRow)]
struct Member {
    user_id: Uuid,
    name: String,
    email: String,
    role: String,
}

#[derive(Serialize)]
struct Members {
    owner: Option<Member>,
    members: Vec<Member>,
    /// Open invites (managers only).
    invites: Vec<crate::routes::account::Invite>,
}

async fn members(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Members>> {
    let role = access::require_project(&s.db, &actor, id, Role::Viewer).await?;
    let owner: Option<Member> = sqlx::query_as(
        "SELECT u.id AS user_id, u.name, u.email, 'manager' AS role FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = $1",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let members: Vec<Member> = sqlx::query_as(
        "SELECT u.id AS user_id, u.name, u.email, m.role FROM project_members m JOIN users u ON u.id = m.user_id
         WHERE m.project_id = $1 ORDER BY m.created_at",
    )
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    let invites = if role == Role::Manager { crate::routes::account::open_invites(&s.db, "project", Some(id)).await? } else { vec![] };
    Ok(Json(Members { owner, members, invites }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InviteBody {
    email: String,
    role: String,
}

fn parse_role(r: &str) -> ApiResult<Role> {
    Role::parse(r).ok_or_else(|| AppError::bad("Role must be viewer, editor or manager."))
}

/// A project manager invites someone (by link) with a role.
async fn invite(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(b): Json<InviteBody>,
) -> ApiResult<(StatusCode, Json<crate::routes::account::NewInvite>)> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let role = parse_role(&b.role)?;
    let email = validate::email(&b.email)?;
    let already: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = $2 AND (u.id = (SELECT owner_id FROM projects WHERE id = $1)
            OR u.id IN (SELECT user_id FROM project_members WHERE project_id = $1)))",
    )
    .bind(id)
    .bind(&email)
    .fetch_one(&s.db)
    .await?;
    if already {
        return Err(AppError::Conflict("That person is already on this project. Change their role instead.".into()));
    }
    let inv = crate::routes::account::create_invite(&s, &actor, "project", Some(id), &email, role.as_str(), serde_json::json!({})).await?;
    Ok((StatusCode::CREATED, Json(inv)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RoleBody {
    role: String,
}

async fn set_member(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
    Json(b): Json<RoleBody>,
) -> ApiResult<StatusCode> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let role = parse_role(&b.role)?;
    let n = sqlx::query("UPDATE project_members SET role = $3 WHERE project_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user_id)
        .bind(role.as_str())
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Member"));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// A manager removes a member, or a member leaves. Their running sessions on this project stop.
async fn remove_member(State(s): State<AppState>, actor: Actor, Path((id, user_id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    if user_id == actor.id {
        access::require_project(&s.db, &actor, id, Role::Viewer).await?;
    } else {
        access::require_project(&s.db, &actor, id, Role::Manager).await?;
    }
    let n = sqlx::query("DELETE FROM project_members WHERE project_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user_id)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::bad("Only members can be removed (the owner stays)."));
    }
    let theirs: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM sessions WHERE project_id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user_id)
    .fetch_all(&s.db)
    .await?;
    super::sessions::stop_sessions(&s, &theirs).await;
    Ok(StatusCode::NO_CONTENT)
}

// ----- linking a local folder to GitHub -----

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkBody {
    /// The worker that has the folder (the one the check ran on).
    worker_id: Uuid,
    owner: String,
    name: String,
    #[serde(default = "yes")]
    private: bool,
}

fn yes() -> bool {
    true
}

/// `POST /api/projects/{id}/link-repo`: create a GitHub repository for the project's local folder
/// and push it, on a worker you own (it uses that machine's GitHub sign-in). Project managers only.
async fn link_repo(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<LinkBody>) -> ApiResult<Json<serde_json::Value>> {
    access::require_project(&s.db, &actor, id, Role::Manager).await?;
    let p = fetch(&s.db, id).await?;
    if p.repo_url.is_empty() || !validate::is_local_path(&p.repo_url) {
        return Err(AppError::bad("Only a project whose repository is a folder can be linked."));
    }
    let (owner, name) = (b.owner.trim().to_string(), b.name.trim().to_string());
    if !crate::worker::git::valid_gh_name(&owner) || !crate::worker::git::valid_gh_name(&name) {
        return Err(AppError::bad("Owner and name may use letters, digits, - _ . only."));
    }
    if !matches!(access::run_access(&s.db, &actor, b.worker_id).await?, Some(access::WorkerAccess::Owner)) {
        return Err(AppError::Forbidden("Link from a worker you own: it uses that machine's GitHub sign-in.".into()));
    }
    if !s.hub.is_online(b.worker_id) {
        return Err(AppError::Conflict("That worker is offline.".into()));
    }
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_link(request_id);
    s.hub.send(
        b.worker_id,
        crate::protocol::ServerMsg::LinkRepo { request_id, folder: p.repo_url.clone(), owner: owner.clone(), name: name.clone(), private: b.private },
    );
    let url = match tokio::time::timeout(std::time::Duration::from_secs(200), rx).await {
        Ok(Ok(Ok(url))) => url,
        Ok(Ok(Err(e))) => return Err(AppError::Conflict(e)),
        _ => return Err(AppError::Conflict("The worker did not answer in time (an old worker version can't link repositories; restart it).".into())),
    };
    activity::log(
        &s.db,
        Entry { project_id: Some(id), kind: "project.linked", message: format!("Repository linked to GitHub: {owner}/{name}"), user_id: Some(actor.id), ..Default::default() },
    )
    .await?;
    Ok(Json(serde_json::json!({ "url": url, "github": format!("{owner}/{name}") })))
}

/// The project `text` names (its name, any case, or its id) among `among`. Project names are unique, so
/// there is at most one.
pub async fn named_project(db: &sqlx::PgPool, text: &str, among: &[Uuid]) -> ApiResult<Option<Uuid>> {
    Ok(sqlx::query_scalar("SELECT id FROM projects WHERE (id::text = lower($1) OR lower(name) = lower($1)) AND id = ANY($2) ORDER BY id LIMIT 1")
        .bind(text.trim())
        .bind(among)
        .fetch_optional(db)
        .await?)
}
