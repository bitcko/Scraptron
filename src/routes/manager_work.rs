//! The CEO Manager's tools for projects, plans and tasks (`scraptron mcp` → `/api/pm/work/*`, as the
//! manager's person): change or archive a project, put agents and teams on it, find its plans again, add a
//! single task or one more task to a plan, send finished work back for a fix, and hand a task over, cancel it
//! or try it again.
//!
//! They use the same functions as the Projects page and the plan approval (`projects::update_project`,
//! `projects::add_project_agent`, `sessions::start_task`, …), so the rules are the same either way.
//! Archiving a project and changing its repository wait for the CEO, like hiring an agent
//! (`manager_org::propose`); a new task, alone or added to a plan, waits for approval or starts by the CEO's
//! plan approval setting (`manager::auto_start`), like a plan. A new GitHub issue always waits:
//! it goes out under the CEO's own GitHub name, to people outside Scraptron, and can't be taken back.

use axum::extract::{Query, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::manager::{auto_start, open_for_plans, pm_actor, save_plan, PlanTaskIn};
use super::manager_org::{agents_named, names_of, not_running_on, propose, unknown};
use super::{projects, teams};
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

/// The manager's tools.
pub fn pm() -> Router<AppState> {
    Router::new()
        .route("/work/projects", axum::routing::patch(update_project))
        .route("/work/projects/archive", post(archive_project))
        .route("/work/projects/add", post(add_to_project))
        .route("/work/projects/remove", post(remove_from_project))
        .route("/work/plans", get(list_plans))
        .route("/work/issues", post(create_issue))
        .route("/work/tasks", post(create_task))
        .route("/work/tasks/reassign", post(reassign_task))
        .route("/work/tasks/cancel", post(cancel_task))
        .route("/work/tasks/retry", post(retry_task))
        .route("/work/tasks/changes", post(request_changes))
        .route("/work/plans/add", post(add_to_plan))
}

// ---------- projects ----------

/// A project the person can see, by name or id, with at least `min` on it. Archived ones count (they can be
/// brought back).
pub(super) async fn project_named(s: &AppState, actor: &Actor, text: &str, min: Role, to: &str) -> ApiResult<(Uuid, String)> {
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::bad("Say which project (`project`)."));
    }
    let visible = access::visible_projects(&s.db, actor).await?;
    let Some(id) = projects::named_project(&s.db, text, &visible).await? else {
        return Err(AppError::bad(unknown("project", text, &names_of(&s.db, "projects", &visible).await?)));
    };
    let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    if access::project_role(&s.db, actor, id).await? < Some(min) {
        let role = if min == Role::Manager { "a manager" } else { "an editor" };
        return Err(AppError::Forbidden(format!("{} isn't {role} of {name}, so you can't {to} from here.", actor.name)));
    }
    Ok((id, name))
}

/// A project as the manager reports it.
pub(super) async fn project_json(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Value> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', p.id, 'name', p.name, 'description', p.description, 'status', p.status,
                'repo', p.repo_url, 'branch', p.default_branch,
                'teams', COALESCE((SELECT json_agg(t.name ORDER BY lower(t.name)) FROM project_teams pt JOIN teams t ON t.id = pt.team_id WHERE pt.project_id = p.id), '[]'),
                'agents', COALESCE((SELECT json_agg(a.name ORDER BY a.name) FROM project_agents pa JOIN agents a ON a.id = pa.agent_id WHERE pa.project_id = p.id), '[]'))
         FROM projects p WHERE p.id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await?)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectChange {
    project: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    repo: Option<String>,
    #[serde(default)]
    status: Option<String>,
}

/// Changes a project right away, except its repository: that waits for the CEO, after checking the
/// repository is there (as `create_project` does).
async fn update_project(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ProjectChange>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = project_named(&s, &actor, &b.project, Role::Manager, "change it").await?;
    let clean = |v: &Option<String>| v.as_deref().map(str::trim).map(str::to_string);
    let (new_name, description, branch, repo, status) = (clean(&b.name), clean(&b.description), clean(&b.branch).filter(|v| !v.is_empty()), clean(&b.repo).filter(|v| !v.is_empty()), clean(&b.status).filter(|v| !v.is_empty()));
    if new_name.is_none() && description.is_none() && branch.is_none() && repo.is_none() && status.is_none() {
        return Err(AppError::bad("Say what to change: name, description, branch, repo or status."));
    }
    if status.as_deref() == Some("archived") {
        return Err(AppError::bad("Use archive_project to archive a project; that waits for the CEO's approval."));
    }
    let (repo_now, branch_now): (String, String) = sqlx::query_as("SELECT repo_url, default_branch FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    let repo = repo.filter(|r| *r != repo_now);
    // The repository first: when it isn't there, nothing changes at all.
    let mut repo_change = None;
    if let Some(repo) = &repo {
        let want = branch.clone().unwrap_or_else(|| branch_now.clone());
        let check = super::workers::check_repo_on(&s, &actor, repo, &want, None, Some(id)).await?;
        if !check.info.ok {
            return Err(AppError::bad(format!("The repository was not found on {}: {} Nothing was changed.", check.worker_name, check.info.error)));
        }
        let branch = if check.info.branch_found || check.info.default_branch.is_empty() { want } else { check.info.default_branch.clone() };
        repo_change = Some((repo.clone(), branch, check.worker_name));
    }
    let now = json!({
        "name": new_name,
        "description": description,
        "status": status,
        // A new branch goes with the new repository when that changes too.
        "default_branch": if repo_change.is_some() { None } else { branch },
    });
    let immediate = now.as_object().is_some_and(|o| o.values().any(|v| !v.is_null()));
    if immediate {
        let input: crate::models::ProjectInput = serde_json::from_value(now).map_err(|e| AppError::bad(e.to_string()))?;
        projects::update_project(&s, &actor, id, input).await?;
    }
    let mut out = json!({ "project": project_json(&s.db, id).await? });
    if let Some((repo, branch, worker)) = repo_change {
        let shown = out["project"]["name"].as_str().unwrap_or(&name).to_string();
        let summary = format!("Change the repository of {shown} to {repo} (branch {branch})");
        let Json(change) = propose(&s, &actor, pm.0, "update_project", summary, json!({ "project_id": id, "repo": repo, "branch": branch })).await?;
        out["repository_change"] = change;
        out["repository_checked_on"] = json!(worker);
    }
    if !immediate && out.get("repository_change").is_none() {
        out["message"] = json!("Nothing to change: that is already how it is.");
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectOnly {
    project: String,
}

/// Running tasks in a project, by title and agent.
async fn running_in(db: &sqlx::PgPool, project: Uuid) -> ApiResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "SELECT format('%s (%s)', t.title, COALESCE(a.name, 'nobody')) FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id
         WHERE t.project_id = $1 AND t.status = 'running' ORDER BY t.title",
    )
    .bind(project)
    .fetch_all(db)
    .await?)
}

/// Asks the CEO to archive a project: it keeps its history, leaves get_company and takes no new plans.
async fn archive_project(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ProjectOnly>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = project_named(&s, &actor, &b.project, Role::Manager, "archive it").await?;
    let status: String = sqlx::query_scalar("SELECT status FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    if status == "archived" {
        return Ok(Json(json!({ "project": project_json(&s.db, id).await?, "message": format!("{name} is already archived.") })));
    }
    let running = running_in(&s.db, id).await?;
    if !running.is_empty() {
        return Err(AppError::Conflict(format!("{name} has running tasks: {}. Let them finish or cancel them (cancel_task) first.", running.join(", "))));
    }
    let summary = format!("Archive the project {name}");
    let Json(out) = propose(&s, &actor, pm.0, "archive_project", summary, json!({ "project_id": id })).await?;
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IssueIn {
    project: String,
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    labels: Vec<String>,
}

/// Asks the CEO to open a GitHub issue on a project's repository. Checked now (the project, its repository,
/// the text); opened with the CEO's own `gh` once they approve.
async fn create_issue(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<IssueIn>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = project_named(&s, &actor, &b.project, Role::Editor, "open an issue on it").await?;
    super::issues::git_project(&s, &actor, id).await.map_err(|_| AppError::bad(format!("{name} has no GitHub repository, so it can't have issues.")))?;
    let issue = super::issues::NewIssue { title: b.title, body: b.body, labels: b.labels }.checked()?;
    let summary = format!("Open the GitHub issue \"{}\" on {name}", issue.title);
    let Json(out) = propose(&s, &actor, pm.0, "create_issue", summary, json!({ "project_id": id, "issue": issue })).await?;
    Ok(Json(out))
}

/// Opens the issue the CEO approved, with their own GitHub sign-in.
pub(super) async fn apply_issue(s: &AppState, actor: &Actor, id: Uuid, issue: super::issues::NewIssue) -> ApiResult<String> {
    let o = super::issues::open_issue(s, actor, id, issue).await?;
    Ok(format!("Opened {} on GitHub: {}", super::issues::issue_ref(&o.repo, o.number), o.url))
}

/// Archives a project the CEO approved archiving, after checking again.
pub(super) async fn apply_archive(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_optional(&s.db).await?.ok_or_else(|| AppError::not_found("Project"))?;
    let running = running_in(&s.db, id).await?;
    if !running.is_empty() {
        return Err(AppError::Conflict(format!("{name} has running tasks again: {}. Approve this once they are done, or reject it.", running.join(", "))));
    }
    let input: crate::models::ProjectInput = serde_json::from_value(json!({ "status": "archived" })).map_err(|e| AppError::bad(e.to_string()))?;
    projects::update_project(s, actor, id, input).await?;
    Ok(format!("The project {name} was archived. Its history stays; it takes no new plans until its status is set back to active."))
}

/// Sets the repository (and branch) the CEO approved.
pub(super) async fn apply_repo(s: &AppState, actor: &Actor, id: Uuid, repo: &str, branch: &str) -> ApiResult<String> {
    let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_optional(&s.db).await?.ok_or_else(|| AppError::not_found("Project"))?;
    let input: crate::models::ProjectInput = serde_json::from_value(json!({ "repo_url": repo, "default_branch": branch })).map_err(|e| AppError::bad(e.to_string()))?;
    projects::update_project(s, actor, id, input).await?;
    Ok(format!("{name} now works in {repo} (branch {branch}). New chats start there; running ones keep their folder."))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Membership {
    project: String,
    #[serde(default)]
    agents: Vec<String>,
    #[serde(default)]
    teams: Vec<String>,
}

/// Teams the person can see, by name or id, all or nothing.
async fn teams_named(s: &AppState, actor: &Actor, texts: &[String]) -> ApiResult<Vec<(Uuid, String)>> {
    let visible = access::visible_teams(&s.db, actor).await?;
    let (mut found, mut missing): (Vec<(Uuid, String)>, Vec<&str>) = (vec![], vec![]);
    for t in texts.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        match teams::named_team(&s.db, t, &visible, actor.id).await? {
            Some(id) if !found.iter().any(|f| f.0 == id) => {
                let name: String = sqlx::query_scalar("SELECT name FROM teams WHERE id = $1").bind(id).fetch_one(&s.db).await?;
                found.push((id, name));
            }
            Some(_) => {}
            None => missing.push(t),
        }
    }
    if !missing.is_empty() {
        let names = names_of(&s.db, "teams", &visible).await?;
        let each: Vec<String> = missing.iter().map(|m| unknown("team", m, &names)).collect();
        return Err(AppError::bad(format!("Nothing was changed. {}", each.join(" "))));
    }
    Ok(found)
}

/// Everything a membership call names, checked before anything is written.
async fn membership(s: &AppState, actor: &Actor, b: &Membership) -> ApiResult<((Uuid, String), Vec<(Uuid, String)>, Vec<(Uuid, String)>)> {
    let project = project_named(s, actor, &b.project, Role::Manager, "change who works on it").await?;
    let any = |v: &[String]| v.iter().any(|t| !t.trim().is_empty());
    if !any(&b.agents) && !any(&b.teams) {
        return Err(AppError::bad("Name the `agents`, the `teams`, or both."));
    }
    let agents = if any(&b.agents) { agents_named(s, actor, &b.agents).await? } else { vec![] };
    let teams = teams_named(s, actor, &b.teams).await?;
    Ok((project, agents, teams))
}

/// Puts agents and teams on a project (the project side of `assign_agents`, plus teams).
async fn add_to_project(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Membership>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let ((id, _), agents, teams) = membership(&s, &actor, &b).await?;
    let (mut added, mut already) = (vec![], vec![]);
    let mut tx = s.db.begin().await?;
    for (a, name) in &agents {
        if projects::add_project_agent(&mut tx, &actor, id, *a).await? { added.push(name.clone()) } else { already.push(name.clone()) }
    }
    for (t, name) in &teams {
        if projects::add_project_team(&mut tx, &actor, id, *t).await? { added.push(format!("team {name}")) } else { already.push(format!("team {name}")) }
    }
    tx.commit().await?;
    Ok(Json(json!({ "added": added, "already_there": already, "project": project_json(&s.db, id).await? })))
}

/// Takes agents and teams off a project. Never deletes them; refuses while a named agent runs a task there.
async fn remove_from_project(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Membership>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let ((id, name), agents, teams) = membership(&s, &actor, &b).await?;
    let ids: Vec<Uuid> = agents.iter().map(|a| a.0).collect();
    not_running_on(&s.db, id, &name, &ids).await?;
    let (mut removed, mut not_there) = (vec![], vec![]);
    let mut tx = s.db.begin().await?;
    for (a, n) in &agents {
        if projects::remove_project_agent(&mut tx, &actor, id, *a).await? { removed.push(n.clone()) } else { not_there.push(n.clone()) }
    }
    for (t, n) in &teams {
        if projects::remove_project_team(&mut tx, &actor, id, *t).await? { removed.push(format!("team {n}")) } else { not_there.push(format!("team {n}")) }
    }
    tx.commit().await?;
    Ok(Json(json!({ "removed": removed, "were_not_there": not_there, "project": project_json(&s.db, id).await? })))
}

// ---------- plans ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PlansQuery {
    #[serde(default)]
    project: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
}

/// What a plan's status means to the manager, from its tasks.
const PLAN_STATES: &[&str] = &["proposed", "approved", "running", "done", "failed", "rejected"];

/// The plans of the projects the person can see, newest first, so a plan proposed in an earlier chat can
/// be found again.
async fn list_plans(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Query(q): Query<PlansQuery>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let visible: Vec<Uuid> = access::project_roles(&s.db, &actor).await?.keys().copied().collect();
    let project = match q.project.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => Some(project_named(&s, &actor, p, Role::Viewer, "see it").await?.0),
        None => None,
    };
    let status = q.status.as_deref().map(str::trim).filter(|v| !v.is_empty());
    if let Some(st) = status {
        if !PLAN_STATES.contains(&st) {
            return Err(AppError::bad(format!("No plan status {st:?}. Use one of: {}.", PLAN_STATES.join(", "))));
        }
    }
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    let plans: Vec<Value> = sqlx::query_scalar(
        "WITH c AS (
            SELECT pl.id, p.name AS project, pl.summary, pl.kind, pl.created_at, pl.updated_at,
                   (SELECT COALESCE(json_object_agg(x.status, x.n), '{}') FROM (SELECT status, count(*) AS n FROM tasks WHERE plan_id = pl.id GROUP BY status) x) AS tasks,
                   CASE WHEN pl.status = 'pending' THEN 'proposed'
                        WHEN pl.status = 'rejected' THEN 'rejected'
                        WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = pl.id AND status IN ('running', 'queued')) THEN 'running'
                        WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = pl.id AND status = 'failed') THEN 'failed'
                        WHEN NOT EXISTS (SELECT 1 FROM tasks WHERE plan_id = pl.id AND status NOT IN ('review', 'done', 'rejected')) THEN 'done'
                        ELSE 'approved' END AS state
            FROM plans pl JOIN projects p ON p.id = pl.project_id
            WHERE pl.project_id = ANY($1) AND ($2::uuid IS NULL OR pl.project_id = $2))
         SELECT json_build_object('plan_id', id, 'project', project, 'summary', summary, 'status', state, 'kind', kind,
                'tasks', tasks, 'created', created_at, 'updated', updated_at)
         FROM c WHERE ($3::text IS NULL OR state = $3) ORDER BY created_at DESC LIMIT $4",
    )
    .bind(&visible)
    .bind(project)
    .bind(status)
    .bind(limit)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(json!({ "plans": plans, "note": "Read one with get_plan. Task counts are by status." })))
}

// ---------- tasks ----------

#[derive(FromRow)]
struct TaskRow {
    id: Uuid,
    title: String,
    status: String,
    project_id: Uuid,
    project: String,
    assignee_id: Option<Uuid>,
    assignee: Option<String>,
    session_id: Option<Uuid>,
    plan_id: Option<Uuid>,
    cancel_reason: Option<String>,
}

const TASK_SELECT: &str = "SELECT t.id, t.title, t.status, t.project_id, p.name AS project, t.assignee_id, a.name AS assignee, t.session_id, t.plan_id, t.cancel_reason
    FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN agents a ON a.id = t.assignee_id";

/// A task by id, or by its title (in `project` when given), that the person may change (editor).
async fn task_named(s: &AppState, actor: &Actor, text: &str, project: Option<&str>) -> ApiResult<TaskRow> {
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::bad("Say which task (`task`: its id from get_plan or get_tasks, or its title)."));
    }
    let visible = access::visible_projects(&s.db, actor).await?;
    let project = match project.map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => Some(project_named(s, actor, p, Role::Viewer, "see it").await?.0),
        None => None,
    };
    let rows: Vec<TaskRow> = sqlx::query_as(&format!(
        "{TASK_SELECT} WHERE t.project_id = ANY($2) AND ($3::uuid IS NULL OR t.project_id = $3) AND t.kind <> 'epic'
           AND (t.id::text = lower($1) OR lower(t.title) = lower($1)) ORDER BY t.updated_at DESC LIMIT 10"
    ))
    .bind(text)
    .bind(&visible)
    .bind(project)
    .fetch_all(&s.db)
    .await?;
    let task = match rows.len() {
        0 => return Err(AppError::bad(format!("No task {text:?} was found. Use a task id from get_plan or get_tasks."))),
        1 => rows.into_iter().next().unwrap(),
        _ => {
            let each: Vec<String> = rows.iter().map(|r| format!("{} ({}, {}, {})", r.id, r.project, r.status, r.assignee.as_deref().unwrap_or("unassigned"))).collect();
            return Err(AppError::bad(format!("Several tasks are called {text:?}: {}. Use the id.", each.join("; "))));
        }
    };
    if access::project_role(&s.db, actor, task.project_id).await? < Some(Role::Editor) {
        return Err(AppError::Forbidden(format!("{} is a viewer on {}, so its tasks can't be changed from here.", actor.name, task.project)));
    }
    Ok(task)
}

/// A task as the manager reports it. A cancelled task shows as `cancelled` (it is closed like a rejected
/// one).
pub(super) async fn task_json(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Value> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', t.id, 'title', t.title,
                'status', CASE WHEN t.status = 'rejected' AND t.cancel_reason IS NOT NULL THEN 'cancelled' ELSE t.status END,
                'project', p.name, 'agent', a.name, 'plan_id', t.plan_id, 'session_id', t.session_id,
                'previous_sessions', t.previous_sessions, 'cancel_reason', t.cancel_reason, 'depends_on', t.depends_on)
         FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN agents a ON a.id = t.assignee_id WHERE t.id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await?)
}

/// Starts a task that was just queued again, or leaves it waiting (busy machines, tasks before it, a full
/// Running column) — it starts by itself then. Returns what happened, for the manager.
async fn start_now_or_later(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    match super::sessions::start_task(s, actor, id, Some("queued")).await {
        Ok(session) => Ok(format!("It started in a new chat, session {session}.")),
        Err(AppError::Conflict(why)) => Ok(format!("It waits and starts by itself: {why}")),
        Err(e) => {
            crate::scheduler::give_back(s, id).await;
            Err(e)
        }
    }
}

/// A plan with no open task left is closed (rejected); one with a task taken up again is open.
async fn refresh_plan(db: &sqlx::PgPool, plan: Option<Uuid>) -> ApiResult<()> {
    let Some(plan) = plan else { return Ok(()) };
    sqlx::query(
        "UPDATE plans SET updated_at = now(), status = CASE
            WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = $1 AND status = 'proposed') THEN 'pending'
            WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = $1 AND status <> 'rejected') THEN 'approved'
            ELSE 'rejected' END
         WHERE id = $1 AND kind = 'work'",
    )
    .bind(plan)
    .execute(db)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewTask {
    project: String,
    title: String,
    description: String,
    agent: String,
    /// Ids of tasks in the same project that must finish first.
    #[serde(default)]
    after: Vec<String>,
}

/// One task, without a plan around it. It is saved as a plan of one, so it waits for the CEO's approval, or
/// starts at once when their plan approval setting lets the manager's plans start.
async fn create_task(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewTask>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (project, name) = project_named(&s, &actor, &b.project, Role::Editor, "plan work there").await?;
    open_for_plans(&s.db, project, &name).await?;
    let title: String = b.title.trim().chars().take(120).collect();
    let description: String = b.description.trim().chars().take(8000).collect();
    if title.is_empty() {
        return Err(AppError::bad("A task needs a title."));
    }
    if description.is_empty() {
        return Err(AppError::bad("A task needs a description: what to do, and how the agent knows it is done."));
    }
    let agent = agents_named(&s, &actor, std::slice::from_ref(&b.agent)).await?.remove(0);
    let mut after = vec![];
    for a in b.after.iter().map(|a| a.trim()).filter(|a| !a.is_empty()) {
        let id: Option<Uuid> = match a.parse::<Uuid>() {
            Ok(id) => sqlx::query_scalar("SELECT id FROM tasks WHERE id = $1 AND project_id = $2").bind(id).bind(project).fetch_optional(&s.db).await?,
            Err(_) => None,
        };
        after.push(id.ok_or_else(|| AppError::bad(format!("No task {a:?} in {name} to wait for. Use task ids from get_plan or get_tasks. Nothing was created.")))?);
    }
    let task = PlanTaskIn { title: title.clone(), description, agent: Some(agent.0), depends_on: after, after: vec![], optional: false };
    let plan_id = save_plan(&s, &actor, pm.0, project, &title, "", vec![task]).await?;
    let auto = auto_start(&s, &actor, pm.0, plan_id, None).await?;
    let task_id: Uuid = sqlx::query_scalar("SELECT id FROM tasks WHERE plan_id = $1").bind(plan_id).fetch_one(&s.db).await?;
    Ok(Json(json!({
        "plan_id": plan_id,
        "task": task_json(&s.db, task_id).await?,
        "message": format!("Task saved as plan {plan_id} for {name}, assigned to {}. {}", agent.1, auto.message),
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reassign {
    task: String,
    agent: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    project: Option<String>,
}

/// Hands a task to another agent. A running one only with `force`: its chat stops and the new agent starts
/// on it, with `note` in its brief.
async fn reassign_task(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Reassign>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let t = task_named(&s, &actor, &b.task, b.project.as_deref()).await?;
    let (agent, agent_name) = agents_named(&s, &actor, std::slice::from_ref(&b.agent)).await?.remove(0);
    let note: String = b.note.trim().chars().take(2000).collect();
    if t.assignee_id == Some(agent) {
        return Ok(Json(json!({ "task": task_json(&s.db, t.id).await?, "message": format!("{agent_name} already has this task.") })));
    }
    match t.status.as_str() {
        "review" | "done" => return Err(AppError::Conflict(format!("\"{}\" is {} already, so there is nothing to hand over. Create a new task for more work.", t.title, t.status))),
        "rejected" => return Err(AppError::Conflict(format!("\"{}\" is closed. Use retry_task to run it again (it can't be retried if it was rejected rather than cancelled).", t.title))),
        "running" if !b.force => {
            return Err(AppError::Conflict(format!(
                "{} is working on \"{}\" now (session {}). Pass force: true to stop that chat and hand the task to {agent_name}.",
                t.assignee.as_deref().unwrap_or("An agent"),
                t.title,
                t.session_id.map(|s| s.to_string()).unwrap_or_default()
            )))
        }
        _ => {}
    }
    let running = t.status == "running";
    let mut tx = s.db.begin().await?;
    let n = sqlx::query(
        "UPDATE tasks SET assignee_id = $2, handover = $3, updated_at = now(),
                status = CASE WHEN $4 THEN 'queued' ELSE status END,
                queued_by = CASE WHEN $4 THEN $5 ELSE queued_by END,
                previous_sessions = CASE WHEN $4 AND session_id IS NOT NULL THEN array_append(previous_sessions, session_id) ELSE previous_sessions END
         WHERE id = $1 AND status = $6",
    )
    .bind(t.id)
    .bind(agent)
    .bind(&note)
    .bind(running)
    .bind(actor.id)
    .bind(&t.status)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!("\"{}\" changed just now. Read it again (get_plan) and decide again.", t.title)));
    }
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry {
            project_id: Some(t.project_id),
            agent_id: Some(agent),
            task_id: Some(t.id),
            kind: "task.reassigned",
            user_id: Some(actor.id),
            message: format!("The manager handed \"{}\" from {} to {agent_name}{}", t.title, t.assignee.as_deref().unwrap_or("nobody"), if running { ", stopping its running chat" } else { "" }),
            detail: Some(json!({ "before": { "agent": t.assignee, "session": t.session_id }, "after": { "agent": agent_name }, "note": note, "forced": running })),
        },
    )
    .await?;
    tx.commit().await?;
    let mut message = format!("\"{}\" is now {agent_name}'s.", t.title);
    if running {
        if let Some(old) = t.session_id {
            super::sessions::stop_sessions(&s, &[old]).await;
        }
        message.push_str(&format!(" The old chat was stopped. {}", start_now_or_later(&s, &actor, t.id).await?));
    }
    Ok(Json(json!({ "task": task_json(&s.db, t.id).await?, "message": message })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Cancel {
    task: String,
    reason: String,
    #[serde(default)]
    project: Option<String>,
}

/// Cancels a task that is waiting or running (its chat stops), with the reason in its history.
async fn cancel_task(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Cancel>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let reason: String = b.reason.trim().chars().take(1000).collect();
    if reason.is_empty() {
        return Err(AppError::bad("Say why it is cancelled (`reason`); the CEO sees it in the task's history."));
    }
    let t = task_named(&s, &actor, &b.task, b.project.as_deref()).await?;
    match t.status.as_str() {
        "rejected" if t.cancel_reason.is_some() => return Ok(Json(json!({ "task": task_json(&s.db, t.id).await?, "message": format!("\"{}\" was already cancelled.", t.title) }))),
        "rejected" | "review" | "done" => return Err(AppError::Conflict(format!("\"{}\" is {} already, so there is nothing to cancel.", t.title, t.status))),
        _ => {}
    }
    let mut tx = s.db.begin().await?;
    let n = sqlx::query("UPDATE tasks SET status = 'rejected', cancel_reason = $2, queued_by = NULL, updated_at = now() WHERE id = $1 AND status = $3")
        .bind(t.id)
        .bind(&reason)
        .bind(&t.status)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!("\"{}\" changed just now. Read it again (get_plan) and decide again.", t.title)));
    }
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry {
            project_id: Some(t.project_id),
            agent_id: t.assignee_id,
            task_id: Some(t.id),
            kind: "task.cancelled",
            user_id: Some(actor.id),
            message: format!("The manager cancelled \"{}\": {reason}", t.title),
            detail: Some(json!({ "before": { "status": t.status }, "after": { "status": "cancelled" }, "reason": reason })),
        },
    )
    .await?;
    tx.commit().await?;
    if t.status == "running" {
        if let Some(old) = t.session_id {
            super::sessions::stop_sessions(&s, &[old]).await;
        }
    }
    refresh_plan(&s.db, t.plan_id).await?;
    let stopped = if t.status == "running" { " Its chat was stopped." } else { "" };
    Ok(Json(json!({ "task": task_json(&s.db, t.id).await?, "message": format!("\"{}\" was cancelled.{stopped}", t.title) })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Retry {
    task: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    project: Option<String>,
}

/// Runs a failed, cancelled or finished (in review) task again in a new chat, linked to the old one so its
/// history stays. To fix finished work in the chat that did it, `request_changes` keeps what the agent knows.
async fn retry_task(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Retry>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let t = task_named(&s, &actor, &b.task, b.project.as_deref()).await?;
    let cancelled = t.status == "rejected" && t.cancel_reason.is_some();
    if t.status != "failed" && t.status != "review" && !cancelled {
        let shown = if t.status == "rejected" { "rejected by the CEO" } else { t.status.as_str() };
        return Err(AppError::Conflict(format!("Only a failed, cancelled or finished (review) task can be retried; \"{}\" is {shown}.", t.title)));
    }
    if t.assignee_id.is_none() {
        return Err(AppError::bad(format!("\"{}\" has no agent. Give it one with reassign_task first.", t.title)));
    }
    open_for_plans(&s.db, t.project_id, &t.project).await?;
    let note: String = b.note.trim().chars().take(2000).collect();
    let mut tx = s.db.begin().await?;
    let n = sqlx::query(
        "UPDATE tasks SET status = 'queued', queued_by = $2, cancel_reason = NULL, handover = $3, updated_at = now(),
                previous_sessions = CASE WHEN session_id IS NULL THEN previous_sessions ELSE array_append(previous_sessions, session_id) END
         WHERE id = $1 AND status = $4",
    )
    .bind(t.id)
    .bind(actor.id)
    .bind(&note)
    .bind(&t.status)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!("\"{}\" changed just now. Read it again (get_plan) and decide again.", t.title)));
    }
    if let Some(plan) = t.plan_id {
        sqlx::query("UPDATE plans SET status = 'approved', updated_at = now() WHERE id = $1 AND status IN ('rejected', 'done') AND kind = 'work'").bind(plan).execute(&mut *tx).await?;
    }
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry {
            project_id: Some(t.project_id),
            agent_id: t.assignee_id,
            task_id: Some(t.id),
            kind: "task.retried",
            user_id: Some(actor.id),
            message: format!("The manager tried \"{}\" again", t.title),
            detail: Some(json!({ "before": { "status": if cancelled { "cancelled" } else { t.status.as_str() }, "session": t.session_id }, "after": { "status": "queued" }, "note": note })),
        },
    )
    .await?;
    tx.commit().await?;
    let message = start_now_or_later(&s, &actor, t.id).await?;
    Ok(Json(json!({ "task": task_json(&s.db, t.id).await?, "message": format!("\"{}\" runs again. {message}", t.title) })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Changes {
    task: String,
    comment: String,
    #[serde(default)]
    project: Option<String>,
}

/// Sends a finished task (in review) back to the chat that did it, with what to fix: the agent keeps its
/// context and its branch, and the task comes back to review when it is done (the manager hears of it).
async fn request_changes(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Changes>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let t = task_named(&s, &actor, &b.task, b.project.as_deref()).await?;
    let task = super::review::manager_changes(&s, &actor, t.id, &b.comment).await?;
    let who = t.assignee.as_deref().unwrap_or("its agent");
    Ok(Json(json!({
        "task": task_json(&s.db, t.id).await?,
        "message": format!(
            "\"{}\" went back to {who}'s chat with your comment (round {} of {}). It comes back to review when they are done, and you hear of it.",
            t.title,
            task.review_rounds,
            super::review::MAX_ROUNDS
        ),
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddToPlan {
    plan: String,
    title: String,
    description: String,
    agent: String,
    /// Ids or titles of tasks of this plan that must finish first.
    #[serde(default)]
    after: Vec<String>,
    #[serde(default)]
    optional: bool,
}

#[derive(FromRow)]
struct PlanHead {
    project_id: Uuid,
    project: String,
    summary: String,
    status: String,
    kind: String,
}

/// One more task in an existing plan (a fix, tests, the next step a result showed), so it stays with the work
/// it follows. Like a new plan, it waits for the CEO or starts by their plan approval setting.
async fn add_to_plan(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<AddToPlan>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let visible = access::visible_projects(&s.db, &actor).await?;
    let bad_plan = || AppError::bad(format!("No plan {:?} was found. Use a plan_id from propose_plan, list_plans or get_plan.", b.plan.trim()));
    let plan_id = b.plan.trim().parse::<Uuid>().map_err(|_| bad_plan())?;
    let head: PlanHead = sqlx::query_as(
        "SELECT pl.project_id, p.name AS project, pl.summary, pl.status, pl.kind FROM plans pl JOIN projects p ON p.id = pl.project_id
         WHERE pl.id = $1 AND pl.project_id = ANY($2)",
    )
    .bind(plan_id)
    .bind(&visible)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(bad_plan)?;
    if head.kind != "work" {
        return Err(AppError::bad("That is the Product Owner's plan of stories. Add work to one of your own plans, or propose a new one."));
    }
    if access::project_role(&s.db, &actor, head.project_id).await? < Some(Role::Editor) {
        return Err(AppError::Forbidden(format!("{} is a viewer on {}, so you can't plan work there.", actor.name, head.project)));
    }
    if head.status == "rejected" {
        return Err(AppError::Conflict("The CEO rejected this plan, so nothing is added to it. Propose a new plan if the work is still wanted.".into()));
    }
    open_for_plans(&s.db, head.project_id, &head.project).await?;
    let title: String = b.title.trim().chars().take(120).collect();
    let description: String = b.description.trim().chars().take(8000).collect();
    if title.is_empty() {
        return Err(AppError::bad("A task needs a title."));
    }
    if description.is_empty() {
        return Err(AppError::bad("A task needs a description: what to do, and how the agent knows it is done."));
    }
    let agent = agents_named(&s, &actor, std::slice::from_ref(&b.agent)).await?.remove(0);
    let mut after = vec![];
    for a in b.after.iter().map(|a| a.trim()).filter(|a| !a.is_empty()) {
        let found: Option<(Uuid, bool, String)> = sqlx::query_as(
            "SELECT id, optional, status FROM tasks WHERE plan_id = $1 AND (id::text = lower($2) OR lower(title) = lower($2)) ORDER BY created_at DESC LIMIT 1",
        )
        .bind(plan_id)
        .bind(a)
        .fetch_optional(&s.db)
        .await?;
        let (id, optional, status) = found.ok_or_else(|| AppError::bad(format!("No task {a:?} in this plan to wait for. Use task ids or titles from get_plan. Nothing was added.")))?;
        // It would start, then wait for a task nobody may ever approve.
        if !b.optional && optional && status == "proposed" {
            return Err(AppError::bad(format!("{a:?} is optional and not approved yet. Mark the new task optional too, or don't make it wait. Nothing was added.")));
        }
        after.push(id);
    }
    let mut tx = s.db.begin().await?;
    let task_id: Uuid = sqlx::query_scalar("INSERT INTO tasks (project_id, plan_id, title, description, status, assignee_id, depends_on, optional) VALUES ($1, $2, $3, $4, 'proposed', $5, $6, $7) RETURNING id")
        .bind(head.project_id)
        .bind(plan_id)
        .bind(&title)
        .bind(&description)
        .bind(agent.0)
        .bind(&after)
        .bind(b.optional)
        .fetch_one(&mut *tx)
        .await?;
    // Open again for the new task, and its updates go to the chat that is following up.
    sqlx::query("UPDATE plans SET status = 'pending', pm_session_id = $2, updated_at = now() WHERE id = $1").bind(plan_id).bind(pm.0).execute(&mut *tx).await?;
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry {
            project_id: Some(head.project_id),
            kind: "plan.proposed",
            user_id: Some(actor.id),
            message: format!("Manager added \"{title}\" to the plan: {}", head.summary),
            ..Default::default()
        },
    )
    .await?;
    tx.commit().await?;
    s.hub.emit(crate::hub::UiEvent::Plan { plan_id });
    let auto = auto_start(&s, &actor, pm.0, plan_id, Some(&title)).await?;
    Ok(Json(json!({
        "plan_id": plan_id,
        "task": task_json(&s.db, task_id).await?,
        "message": format!("\"{title}\" added to plan {plan_id} for {}, assigned to {}. {}", head.project, agent.1, auto.message),
    })))
}
