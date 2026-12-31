//! The CEO Manager's tools for the company's structure: teams, agents, and who works on what
//! (`scraptron mcp` → `/api/pm/org/*`, as the manager's person), and the CEO's approval of the changes
//! that wait for it (`/api/manager/changes`).
//!
//! The same functions as the Teams, Agents and Projects pages do the writes (`teams::create_team`,
//! `agents::create_agent`, `projects::add_project_agent`, …), so the rules are the same either way. A
//! call with several names checks them all first and changes nothing when one is wrong. Hiring and
//! removing an agent and deleting a team are the CEO's call: they wait as a change on the CEO Manager
//! page and are applied, after a second check, when the CEO approves.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::manager::pm_actor;
use super::{agents, mcp_servers, projects, skills, teams};
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::models::{AgentInput, TeamInput};
use crate::state::AppState;

/// The most names one call may carry.
const MAX_NAMES: usize = 50;

/// The manager's tools.
pub fn pm() -> Router<AppState> {
    Router::new()
        .route("/org/teams", post(create_team).patch(update_team))
        .route("/org/teams/delete", post(delete_team))
        .route("/org/agents", post(create_agent).patch(update_agent))
        .route("/org/agents/delete", post(delete_agent))
        .route("/org/assign", post(assign))
        .route("/org/unassign", post(unassign))
        .route("/org/workers", get(list_workers))
        .route("/org/skills", get(list_skills).post(create_skill).patch(update_skill))
        .route("/org/skills/link", post(link_skill))
        .route("/org/skills/unlink", post(unlink_skill))
        .route("/org/mcp-servers", get(list_servers).post(create_server))
        .route("/org/mcp-servers/link", post(link_server))
        .route("/org/mcp-servers/unlink", post(unlink_server))
}

/// The CEO's side: the changes waiting for them, and their decision.
pub fn router() -> Router<AppState> {
    Router::new().route("/manager/changes", get(list_changes)).route("/manager/changes/{id}/decide", post(decide))
}

// ---------- reading back what changed ----------

/// A team as the manager reports it: its members and projects by name.
async fn team_json(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Value> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', t.id, 'name', t.name, 'description', t.description,
                'agents', COALESCE((SELECT json_agg(a.name ORDER BY a.name) FROM team_members tm JOIN agents a ON a.id = tm.agent_id WHERE tm.team_id = t.id), '[]'),
                'projects', COALESCE((SELECT json_agg(p.name ORDER BY p.name) FROM project_teams pt JOIN projects p ON p.id = pt.project_id WHERE pt.team_id = t.id), '[]'))
         FROM teams t WHERE t.id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await?)
}

/// An agent as `get_company` shows it, with the projects it is on by itself.
async fn agent_json(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Value> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', a.id, 'name', a.name, 'person_name', a.display_name, 'role', a.role, 'when_to_use', a.description,
                'provider', a.provider, 'model', a.model,
                'teams', COALESCE((SELECT json_agg(t.name ORDER BY t.name) FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.agent_id = a.id), '[]'),
                'projects', COALESCE((SELECT json_agg(p.name ORDER BY p.name) FROM project_agents pa JOIN projects p ON p.id = pa.project_id WHERE pa.agent_id = a.id), '[]'))
         FROM agents a WHERE a.id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await?)
}

// ---------- names ----------

/// Letters and digits only, lowercase: "Dev Ops" and "devops" are the same here.
fn squash(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// "No team called "Dev Ops" — did you mean DevOps?", or the names there are.
pub(super) fn unknown(what: &str, text: &str, names: &[String]) -> String {
    let close: Vec<&String> = names.iter().filter(|n| squash(n) == squash(text) || (squash(text).len() >= 4 && squash(n).contains(&squash(text)))).collect();
    if let Some(n) = close.first() {
        return format!("No {what} called {text:?}. Did you mean {n:?}?");
    }
    if names.is_empty() {
        format!("No {what} called {text:?}, and there are none yet.")
    } else {
        format!("No {what} called {text:?}. There are: {}.", names.join(", "))
    }
}

/// The names of these rows, for the messages above.
pub(super) async fn names_of(db: &sqlx::PgPool, table: &str, ids: &[Uuid]) -> ApiResult<Vec<String>> {
    let sql = match table {
        "agents" => "SELECT name FROM agents WHERE id = ANY($1) AND kind = 'agent' ORDER BY lower(name)",
        "teams" => "SELECT name FROM teams WHERE id = ANY($1) ORDER BY lower(name)",
        _ => "SELECT name FROM projects WHERE id = ANY($1) AND status <> 'archived' ORDER BY lower(name)",
    };
    Ok(sqlx::query_scalar(sql).bind(ids).fetch_all(db).await?)
}

/// A team the person may change (their own), by name or id.
pub(super) async fn own_team(s: &AppState, actor: &Actor, text: &str) -> ApiResult<Uuid> {
    let visible = access::visible_teams(&s.db, actor).await?;
    let Some(id) = teams::named_team(&s.db, text, &visible, actor.id).await? else {
        return Err(AppError::bad(unknown("team", text.trim(), &names_of(&s.db, "teams", &visible).await?)));
    };
    teams::editable(&s.db, actor, id).await.map_err(|e| match e {
        AppError::Forbidden(_) => AppError::Forbidden(format!("{} isn't {}'s team, so it can't be changed from here. Only its owner can.", text.trim(), actor.name)),
        e => e,
    })?;
    Ok(id)
}

/// Agents by name (or id), all or nothing: the error names every one that wasn't found.
pub(super) async fn agents_named(s: &AppState, actor: &Actor, texts: &[String]) -> ApiResult<Vec<(Uuid, String)>> {
    let texts: Vec<&str> = texts.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect();
    if texts.is_empty() {
        return Err(AppError::bad("Name at least one agent (`agents`)."));
    }
    if texts.len() > MAX_NAMES {
        return Err(AppError::bad(format!("At most {MAX_NAMES} agents in one call.")));
    }
    let visible = access::visible_agents(&s.db, actor).await?;
    let mut found: Vec<(Uuid, String)> = vec![];
    let mut missing = vec![];
    for t in &texts {
        match agents::named_agent(&s.db, t, &visible, actor.id).await? {
            Some(id) if !found.iter().any(|f| f.0 == id) => {
                let name: String = sqlx::query_scalar("SELECT name FROM agents WHERE id = $1").bind(id).fetch_one(&s.db).await?;
                found.push((id, name));
            }
            Some(_) => {}
            None => missing.push(*t),
        }
    }
    if !missing.is_empty() {
        let names = names_of(&s.db, "agents", &visible).await?;
        let each: Vec<String> = missing.iter().map(|m| unknown("agent", m, &names)).collect();
        return Err(AppError::bad(format!("Nothing was changed. {}", each.join(" "))));
    }
    Ok(found)
}

/// A project the person manages, by name or id.
pub(super) async fn managed_project(s: &AppState, actor: &Actor, text: &str) -> ApiResult<(Uuid, String)> {
    let visible = access::visible_projects(&s.db, actor).await?;
    let Some(id) = projects::named_project(&s.db, text, &visible).await? else {
        return Err(AppError::bad(unknown("project", text.trim(), &names_of(&s.db, "projects", &visible).await?)));
    };
    let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    if access::project_role(&s.db, actor, id).await? < Some(Role::Manager) {
        return Err(AppError::Forbidden(format!("{} isn't a manager of {name}, so who works on it can't be changed from here.", actor.name)));
    }
    Ok((id, name))
}

// ---------- teams ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewTeam {
    name: String,
    #[serde(default)]
    description: String,
    /// Agents to put on it right away.
    #[serde(default)]
    agents: Vec<String>,
}

async fn create_team(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewTeam>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let members = if b.agents.iter().all(|a| a.trim().is_empty()) { vec![] } else { agents_named(&s, &actor, &b.agents).await? };
    let mut tx = s.db.begin().await?;
    let id = teams::create_team(&mut tx, &actor, &TeamInput { name: Some(b.name), description: Some(b.description), color: None }).await?;
    for (agent, _) in &members {
        teams::add_member(&mut tx, &actor, id, *agent, None).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "team": team_json(&s.db, id).await?, "message": "Team created." })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TeamChange {
    team: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

async fn update_team(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<TeamChange>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    if b.name.is_none() && b.description.is_none() {
        return Err(AppError::bad("Give a new `name` or `description`; nothing else changes here (assign_agents changes who is on it)."));
    }
    let id = own_team(&s, &actor, &b.team).await?;
    let mut tx = s.db.begin().await?;
    teams::update_team(&mut tx, &actor, id, &TeamInput { name: b.name, description: b.description, color: None }).await?;
    tx.commit().await?;
    Ok(Json(json!({ "team": team_json(&s.db, id).await?, "message": "Team changed." })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TeamRemoval {
    team: String,
    /// Delete it even with agents or projects on it (they are taken off first).
    #[serde(default)]
    force: bool,
}

/// What still uses a team: its agents and its projects, by name.
async fn team_in_use(db: &sqlx::PgPool, id: Uuid) -> ApiResult<(Vec<String>, Vec<String>)> {
    let t = team_json(db, id).await?;
    let list = |k: &str| t[k].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    Ok((list("agents"), list("projects")))
}

fn in_use_message(name: &str, agents: &[String], projects: &[String]) -> String {
    let mut parts = vec![];
    if !agents.is_empty() {
        parts.push(format!("agents {}", agents.join(", ")));
    }
    if !projects.is_empty() {
        parts.push(format!("projects {}", projects.join(", ")));
    }
    format!("The team {name} still has {}. Take them off first (unassign_agents), or ask again with force: true to take them off with it.", parts.join(" and "))
}

async fn delete_team(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<TeamRemoval>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let id = own_team(&s, &actor, &b.team).await?;
    let name: String = sqlx::query_scalar("SELECT name FROM teams WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    let (agents, projects) = team_in_use(&s.db, id).await?;
    let in_use = !agents.is_empty() || !projects.is_empty();
    if !b.force && in_use {
        return Err(AppError::Conflict(in_use_message(&name, &agents, &projects)));
    }
    let summary = if in_use {
        format!("Delete the team {name} (taking off {} agents and {} projects)", agents.len(), projects.len())
    } else {
        format!("Delete the team {name}")
    };
    propose(&s, &actor, pm.0, "delete_team", summary, json!({ "team_id": id, "name": name, "force": b.force })).await
}

// ---------- agents ----------

/// The manager picks agents by `when_to_use`: one that doesn't say what to hand it can't be picked.
fn check_when_to_use(text: &str) -> ApiResult<()> {
    let words = text.split_whitespace().count();
    if words < 6 || text.trim().chars().count() < 40 {
        return Err(AppError::bad(
            "when_to_use is how agents get picked, so it needs a sentence or two: the domain first, then the work to hand this agent, \
             e.g. \"Backend and APIs in Rust: new endpoints, database migrations, background jobs and fixing failing server tests.\"",
        ));
    }
    Ok(())
}

fn provider_text(p: &Option<String>) -> ApiResult<Option<String>> {
    Ok(match p.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(p) => Some(crate::validate::one_of("provider", p, crate::validate::PROVIDERS).map_err(|_| AppError::bad(format!("provider must be one of: {}.", crate::validate::PROVIDERS.join(", "))))?.to_string()),
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewAgent {
    name: String,
    #[serde(default)]
    role: Option<String>,
    /// `description` in the app: what the manager reads to pick it.
    #[serde(default)]
    when_to_use: Option<String>,
    #[serde(default)]
    person_name: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    model: Option<String>,
    /// How it works: what it is told in every chat.
    #[serde(default)]
    instructions: Option<String>,
    #[serde(default)]
    teams: Vec<String>,
}

async fn create_agent(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewAgent>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let name = crate::validate::agent_name(&b.name)?;
    let role = b.role.as_deref().map(str::trim).filter(|r| !r.is_empty()).ok_or_else(|| AppError::bad("Give the agent a `role`, e.g. Backend developer."))?.to_string();
    let when = b.when_to_use.as_deref().map(str::trim).unwrap_or("").to_string();
    check_when_to_use(&when)?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM agents WHERE owner_id = $1 AND lower(name) = lower($2))").bind(actor.id).bind(&name).fetch_one(&s.db).await?;
    if taken {
        return Err(AppError::Conflict(format!("{} already has an agent called {name}. Use it (update_agent changes it), or pick another name.", actor.name)));
    }
    let mut team_ids = vec![];
    for t in b.teams.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        team_ids.push(own_team(&s, &actor, t).await?);
    }
    let input = json!({
        "name": name, "role": role, "description": when,
        "display_name": b.person_name.as_deref().map(str::trim).unwrap_or(""),
        "provider": provider_text(&b.provider)?, "model": b.model.as_deref().map(str::trim).filter(|m| !m.is_empty()),
        "instructions": b.instructions, "team_ids": team_ids,
    });
    let parsed: AgentInput = serde_json::from_value(input.clone()).map_err(|e| AppError::bad(e.to_string()))?;
    agents::check_input(&parsed)?;
    let on = if b.teams.is_empty() { String::new() } else { format!(" on {}", b.teams.join(", ")) };
    propose(&s, &actor, pm.0, "create_agent", format!("Hire {name}, {role}{on}"), json!({ "agent": input })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentChange {
    agent: String,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    when_to_use: Option<String>,
    #[serde(default)]
    person_name: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    instructions: Option<String>,
}

/// An agent the person may change (their own), by name, person name or id.
async fn own_agent(s: &AppState, actor: &Actor, text: &str) -> ApiResult<(Uuid, String)> {
    let (id, name) = agents_named(s, actor, &[text.to_string()]).await?.remove(0);
    agents::editable(&s.db, actor, id).await.map_err(|e| match e {
        AppError::Forbidden(_) => AppError::Forbidden(format!("{name} isn't {}'s agent, so it can't be changed from here. Only its owner can.", actor.name)),
        e => e,
    })?;
    Ok((id, name))
}

async fn update_agent(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<AgentChange>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let f = &b;
    if f.role.is_none() && f.when_to_use.is_none() && f.person_name.is_none() && f.provider.is_none() && f.model.is_none() && f.instructions.is_none() {
        return Err(AppError::bad("Give at least one of role, when_to_use, person_name, provider, model or instructions to change."));
    }
    let (id, name) = own_agent(&s, &actor, &b.agent).await?;
    // What an agent is told in every chat: the person reads it first, and the old text is kept with the change.
    if let Some(text) = &f.instructions {
        if f.role.is_some() || f.when_to_use.is_some() || f.person_name.is_some() || f.provider.is_some() || f.model.is_some() {
            return Err(AppError::bad("New instructions wait for approval, the other fields don't. Send the instructions in a call of their own."));
        }
        let text = crate::validate::text("Instructions", text, 50_000)?;
        let old: String = sqlx::query_scalar("SELECT instructions FROM agents WHERE id = $1").bind(id).fetch_one(&s.db).await?;
        return propose(&s, &actor, pm.0, "change_instructions", format!("New instructions for the agent {name}"), json!({ "agent_id": id, "instructions": text, "old": old })).await;
    }
    if let Some(w) = &f.when_to_use {
        check_when_to_use(w)?;
    }
    if f.role.as_deref().is_some_and(|r| r.trim().is_empty()) {
        return Err(AppError::bad("An agent needs a role; give the new one, or leave role out."));
    }
    let input: AgentInput = serde_json::from_value(json!({
        "role": f.role.as_deref().map(str::trim), "description": f.when_to_use.as_deref().map(str::trim),
        "display_name": f.person_name.as_deref().map(str::trim), "provider": provider_text(&f.provider)?,
        "model": f.model.as_deref().map(str::trim),
    }))
    .map_err(|e| AppError::bad(e.to_string()))?;
    // Another tool: the old tool's model means nothing to it, unless a model comes with the change.
    let input = if input.provider.is_some() && input.model.is_none() { AgentInput { model: Some(String::new()), ..input } } else { input };
    agents::update_agent(&s, &actor, id, &input).await?;
    Ok(Json(json!({ "agent": agent_json(&s.db, id).await?, "message": "Agent changed. Chats it is running now go on as they started; its next one uses this." })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentRemoval {
    agent: String,
}

/// Why an agent can't go yet: its running chats and open tasks, by name. Empty when it can.
async fn agent_busy(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Vec<String>> {
    let tasks: Vec<String> = sqlx::query_scalar(
        "SELECT format('task %s on %s (%s)', t.title, p.name, t.status) FROM tasks t JOIN projects p ON p.id = t.project_id
         WHERE t.assignee_id = $1 AND t.status IN ('proposed', 'approved', 'queued', 'running', 'review') ORDER BY t.created_at",
    )
    .bind(id)
    .fetch_all(db)
    .await?;
    let chats: Vec<String> = sqlx::query_scalar(
        "SELECT format('a chat on %s (session %s)', COALESCE(p.name, 'no project'), se.id) FROM sessions se LEFT JOIN projects p ON p.id = se.project_id
         WHERE se.agent_id = $1 AND se.status IN ('starting', 'running') AND (se.task_id IS NULL OR NOT EXISTS (SELECT 1 FROM tasks t WHERE t.session_id = se.id AND t.status = 'running'))",
    )
    .bind(id)
    .fetch_all(db)
    .await?;
    Ok(tasks.into_iter().chain(chats).collect())
}

async fn delete_agent(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<AgentRemoval>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = own_agent(&s, &actor, &b.agent).await?;
    let busy = agent_busy(&s.db, id).await?;
    if !busy.is_empty() {
        return Err(AppError::Conflict(format!(
            "{name} still has work: {}. Move its tasks to another agent (reassign them on the board or in a new plan) or let them finish, then ask again.",
            busy.join("; ")
        )));
    }
    propose(&s, &actor, pm.0, "delete_agent", format!("Remove the agent {name}"), json!({ "agent_id": id, "name": name })).await
}

// ---------- who works where ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Assignment {
    agents: Vec<String>,
    #[serde(default)]
    team: Option<String>,
    #[serde(default)]
    project: Option<String>,
}

/// The team and project an assignment names (at least one), checked: the person's own team, a project
/// they manage.
async fn targets(s: &AppState, actor: &Actor, b: &Assignment) -> ApiResult<(Option<Uuid>, Option<(Uuid, String)>)> {
    let team = b.team.as_deref().map(str::trim).filter(|t| !t.is_empty());
    let project = b.project.as_deref().map(str::trim).filter(|p| !p.is_empty());
    if team.is_none() && project.is_none() {
        return Err(AppError::bad("Say where: a `team`, a `project`, or both."));
    }
    let team = match team {
        Some(t) => Some(own_team(s, actor, t).await?),
        None => None,
    };
    let project = match project {
        Some(p) => Some(managed_project(s, actor, p).await?),
        None => None,
    };
    Ok((team, project))
}

async fn assign(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Assignment>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (team, project) = targets(&s, &actor, &b).await?;
    let found = agents_named(&s, &actor, &b.agents).await?;
    let (mut added, mut already) = (vec![], vec![]);
    let mut tx = s.db.begin().await?;
    for (id, name) in &found {
        let mut new = false;
        if let Some(t) = team {
            new |= teams::add_member(&mut tx, &actor, t, *id, None).await?;
        }
        if let Some((p, _)) = &project {
            new |= projects::add_project_agent(&mut tx, &actor, *p, *id).await?;
        }
        if new { added.push(name.clone()) } else { already.push(name.clone()) }
    }
    tx.commit().await?;
    result(&s, team, project, added, already, "added", "already_there").await
}

async fn unassign(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Assignment>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (team, project) = targets(&s, &actor, &b).await?;
    let found = agents_named(&s, &actor, &b.agents).await?;
    if let Some((p, pname)) = &project {
        let ids: Vec<Uuid> = found.iter().map(|f| f.0).collect();
        not_running_on(&s.db, *p, pname, &ids).await?;
    }
    let (mut removed, mut not_there) = (vec![], vec![]);
    let mut tx = s.db.begin().await?;
    for (id, name) in &found {
        let mut gone = false;
        if let Some(t) = team {
            gone |= teams::remove_member(&mut tx, &actor, t, *id).await?;
        }
        if let Some((p, _)) = &project {
            gone |= projects::remove_project_agent(&mut tx, &actor, *p, *id).await?;
        }
        if gone { removed.push(name.clone()) } else { not_there.push(name.clone()) }
    }
    tx.commit().await?;
    result(&s, team, project, removed, not_there, "removed", "were_not_there").await
}

/// Refuses to take agents off a project while one of them runs a task there, and names the tasks.
pub(super) async fn not_running_on(db: &sqlx::PgPool, project: Uuid, name: &str, agents: &[Uuid]) -> ApiResult<()> {
    let running: Vec<String> = sqlx::query_scalar(
        "SELECT format('%s is running task %s', a.name, t.title) FROM tasks t JOIN agents a ON a.id = t.assignee_id
         WHERE t.project_id = $1 AND t.assignee_id = ANY($2) AND t.status = 'running' ORDER BY a.name",
    )
    .bind(project)
    .bind(agents)
    .fetch_all(db)
    .await?;
    if !running.is_empty() {
        return Err(AppError::Conflict(format!(
            "Nothing was changed: {} on {name}. Wait until it finishes, stop it with cancel_task, or hand it over with reassign_task first.",
            running.join("; ")
        )));
    }
    Ok(())
}

/// What an assignment left: the team and the project's agents as they are now.
async fn result(s: &AppState, team: Option<Uuid>, project: Option<(Uuid, String)>, changed: Vec<String>, same: Vec<String>, changed_key: &str, same_key: &str) -> ApiResult<Json<Value>> {
    let mut out = json!({ changed_key: changed, same_key: same });
    if let Some(t) = team {
        out["team"] = team_json(&s.db, t).await?;
    }
    if let Some((p, name)) = project {
        let (direct, via_teams): (Value, Value) = sqlx::query_as(
            "SELECT COALESCE((SELECT json_agg(a.name ORDER BY a.name) FROM project_agents pa JOIN agents a ON a.id = pa.agent_id WHERE pa.project_id = $1), '[]'),
                    COALESCE((SELECT json_agg(DISTINCT a.name) FROM project_teams pt JOIN team_members tm ON tm.team_id = pt.team_id JOIN agents a ON a.id = tm.agent_id WHERE pt.project_id = $1), '[]')",
        )
        .bind(p)
        .fetch_one(&s.db)
        .await?;
        out["project"] = json!({ "name": name, "agents": direct, "agents_through_teams": via_teams });
    }
    Ok(Json(out))
}

// ---------- workers ----------

async fn list_workers(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    Ok(Json(json!({ "workers": super::workers::summaries(&s, &actor).await? })))
}

// ---------- skills and MCP servers ----------

async fn list_skills(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    Ok(Json(json!({ "skills": skills::summaries(&s.db, &actor).await? })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewSkill {
    name: String,
    description: String,
    #[serde(default)]
    body: String,
    /// Other files of the skill (relative path → text), e.g. a checklist or a script it refers to.
    #[serde(default)]
    files: std::collections::BTreeMap<String, String>,
}

async fn skill_json(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Value> {
    let all = skills::summaries(&s.db, actor).await?;
    all.into_iter().find(|k| k["id"] == json!(id)).ok_or_else(|| AppError::not_found("Skill"))
}

async fn create_skill(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewSkill>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let id = skills::create_skill(&s.db, &actor, &b.name, &b.description, &b.body, b.files).await?;
    Ok(Json(json!({ "skill": skill_json(&s, &actor, id).await?, "message": "Skill written. Give it to agents, teams or projects with link_skill." })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SkillChange {
    skill: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    body: Option<String>,
}

/// One of the person's own MCP servers, by name or id.
pub(super) async fn own_server(s: &AppState, actor: &Actor, text: &str) -> ApiResult<(Uuid, String)> {
    match mcp_servers::named_server(&s.db, actor, text).await? {
        Some(k) => Ok(k),
        None => {
            let names: Vec<String> = mcp_servers::summaries(&s.db, actor).await?.iter().filter_map(|k| k["name"].as_str().map(String::from)).collect();
            Err(AppError::bad(unknown("MCP server", text.trim(), &names)))
        }
    }
}

/// One of the person's own skills, by name or id.
pub(super) async fn own_skill(s: &AppState, actor: &Actor, text: &str) -> ApiResult<(Uuid, String)> {
    match skills::named_skill(&s.db, actor, text).await? {
        Some(k) => Ok(k),
        None => {
            let names: Vec<String> = skills::summaries(&s.db, actor).await?.iter().filter_map(|k| k["name"].as_str().map(String::from)).collect();
            Err(AppError::bad(unknown("skill", text.trim(), &names)))
        }
    }
}

async fn update_skill(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<SkillChange>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    if b.name.is_none() && b.description.is_none() && b.body.is_none() {
        return Err(AppError::bad("Give a new name, description or body."));
    }
    let (id, _) = own_skill(&s, &actor, &b.skill).await?;
    skills::update_skill(&s.db, &actor, id, b.name, b.description, b.body, None).await?;
    Ok(Json(json!({ "skill": skill_json(&s, &actor, id).await?, "message": "Skill changed. Chats that start from now on get the new version." })))
}

async fn list_servers(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    Ok(Json(json!({ "mcp_servers": mcp_servers::summaries(&s.db, &actor).await? })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewServer {
    name: String,
    /// `stdio` (a program on the worker) or `http` (an address).
    #[serde(default)]
    transport: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    notes: Option<String>,
}

/// A new MCP server runs a program (or reaches an address) on the person's machines for their agents, so it
/// waits for them. Keys never pass through the chat: the person adds them on the MCP servers page.
async fn create_server(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewServer>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let transport = b.transport.as_deref().map(str::trim).filter(|t| !t.is_empty()).unwrap_or(if b.url.is_some() { "http" } else { "stdio" }).to_string();
    let input = json!({ "name": b.name.trim(), "transport": transport, "command": b.command, "args": b.args, "url": b.url, "notes": b.notes });
    let parsed: mcp_servers::Input = serde_json::from_value(input.clone()).map_err(|e| AppError::bad(e.to_string()))?;
    let name = mcp_servers::check_new(&parsed)?;
    if mcp_servers::named_server(&s.db, &actor, &name).await?.is_some() {
        return Err(AppError::Conflict(format!("{} already has an MCP server called {name}. Give it with link_mcp_server, or pick another name.", actor.name)));
    }
    let what = if transport == "stdio" { format!("runs {}", std::iter::once(parsed.command.clone().unwrap_or_default()).chain(parsed.args.clone().unwrap_or_default()).collect::<Vec<_>>().join(" ")) } else { format!("at {}", parsed.url.clone().unwrap_or_default()) };
    propose(&s, &actor, pm.0, "create_mcp_server", format!("Add the MCP server {name} ({what})"), json!({ "server": input })).await
}

/// Where a skill or server goes: agents, teams and projects by name, all found first.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Giving {
    #[serde(default)]
    skill: Option<String>,
    #[serde(default)]
    server: Option<String>,
    #[serde(default)]
    agents: Vec<String>,
    #[serde(default)]
    teams: Vec<String>,
    #[serde(default)]
    projects: Vec<String>,
}

/// The agents, teams and projects a giving names, as (table column, id, name), checked: ones the person sees.
async fn holders(s: &AppState, actor: &Actor, g: &Giving) -> ApiResult<Vec<(&'static str, Uuid, String)>> {
    let named = |v: &Vec<String>| v.iter().map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect::<Vec<_>>();
    let (agents_in, teams_in, projects_in) = (named(&g.agents), named(&g.teams), named(&g.projects));
    if agents_in.is_empty() && teams_in.is_empty() && projects_in.is_empty() {
        return Err(AppError::bad("Say who gets it: `agents`, `teams` or `projects` (names)."));
    }
    if agents_in.len() + teams_in.len() + projects_in.len() > MAX_NAMES {
        return Err(AppError::bad(format!("At most {MAX_NAMES} names in one call.")));
    }
    let mut out = vec![];
    if !agents_in.is_empty() {
        out.extend(agents_named(s, actor, &agents_in).await?.into_iter().map(|(id, n)| ("agent", id, n)));
    }
    let visible_teams = access::visible_teams(&s.db, actor).await?;
    for t in &teams_in {
        let Some(id) = teams::named_team(&s.db, t, &visible_teams, actor.id).await? else {
            return Err(AppError::bad(format!("Nothing was changed. {}", unknown("team", t, &names_of(&s.db, "teams", &visible_teams).await?))));
        };
        let name: String = sqlx::query_scalar("SELECT name FROM teams WHERE id = $1").bind(id).fetch_one(&s.db).await?;
        out.push(("team", id, name));
    }
    let visible_projects = access::visible_projects(&s.db, actor).await?;
    for p in &projects_in {
        let Some(id) = projects::named_project(&s.db, p, &visible_projects).await? else {
            return Err(AppError::bad(format!("Nothing was changed. {}", unknown("project", p, &names_of(&s.db, "projects", &visible_projects).await?))));
        };
        let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
        out.push(("project", id, name));
    }
    Ok(out)
}

/// Gives (or takes back) a skill or an MCP server: `thing` is `skill` or `mcp_server`. Logged, all in one go.
async fn give(s: &AppState, actor: &Actor, thing: &str, id: Uuid, name: &str, to: &[(&'static str, Uuid, String)], add: bool) -> ApiResult<(Vec<String>, Vec<String>)> {
    let (link, col) = if thing == "skill" { ("skills", "skill_id") } else { ("mcp_servers", "server_id") };
    let (mut changed, mut same) = (vec![], vec![]);
    let mut tx = s.db.begin().await?;
    for (kind, holder, holder_name) in to {
        let table = format!("{kind}_{link}");
        let n = if add {
            sqlx::query(&format!("INSERT INTO {table} ({kind}_id, {col}) VALUES ($1, $2) ON CONFLICT DO NOTHING")).bind(holder).bind(id).execute(&mut *tx).await?.rows_affected()
        } else {
            sqlx::query(&format!("DELETE FROM {table} WHERE {kind}_id = $1 AND {col} = $2")).bind(holder).bind(id).execute(&mut *tx).await?.rows_affected()
        };
        let label = format!("{kind} {holder_name}");
        if n == 0 {
            same.push(label);
            continue;
        }
        let what = json!({ thing: name, *kind: holder_name });
        crate::activity::log(
            &mut *tx,
            crate::activity::Entry {
                project_id: (*kind == "project").then_some(*holder),
                agent_id: (*kind == "agent").then_some(*holder),
                kind: if add { "uses.given" } else { "uses.taken" },
                user_id: Some(actor.id),
                message: if add { format!("{name} given to {label}") } else { format!("{name} taken from {label}") },
                detail: Some(if add { json!({ "before": null, "after": what }) } else { json!({ "before": what, "after": null }) }),
                ..Default::default()
            },
        )
        .await?;
        changed.push(label);
    }
    tx.commit().await?;
    Ok((changed, same))
}

async fn link_skill(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(g): Json<Giving>) -> ApiResult<Json<Value>> {
    giving(s, pm, g, "skill", true).await
}

async fn unlink_skill(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(g): Json<Giving>) -> ApiResult<Json<Value>> {
    giving(s, pm, g, "skill", false).await
}

async fn link_server(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(g): Json<Giving>) -> ApiResult<Json<Value>> {
    giving(s, pm, g, "mcp_server", true).await
}

async fn unlink_server(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(g): Json<Giving>) -> ApiResult<Json<Value>> {
    giving(s, pm, g, "mcp_server", false).await
}

async fn giving(s: AppState, pm: PmSession, g: Giving, thing: &str, add: bool) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = if thing == "skill" {
        let text = g.skill.as_deref().filter(|t| !t.trim().is_empty()).ok_or_else(|| AppError::bad("Name the `skill`."))?;
        own_skill(&s, &actor, text).await?
    } else {
        let text = g.server.as_deref().filter(|t| !t.trim().is_empty()).ok_or_else(|| AppError::bad("Name the `server`."))?;
        match mcp_servers::named_server(&s.db, &actor, text).await? {
            Some(x) => x,
            None => {
                let names: Vec<String> = mcp_servers::summaries(&s.db, &actor).await?.iter().filter_map(|k| k["name"].as_str().map(String::from)).collect();
                return Err(AppError::bad(format!("{} Add one with create_mcp_server.", unknown("MCP server", text.trim(), &names))));
            }
        }
    };
    let to = holders(&s, &actor, &g).await?;
    let (changed, same) = give(&s, &actor, thing, id, &name, &to, add).await?;
    let now = if thing == "skill" { skill_json(&s, &actor, id).await? } else { mcp_servers::summaries(&s.db, &actor).await?.into_iter().find(|k| k["id"] == json!(id)).unwrap_or_default() };
    let (k_changed, k_same) = if add { ("given_to", "already_had_it") } else { ("taken_from", "did_not_have_it") };
    Ok(Json(json!({ thing: now, k_changed: changed, k_same: same, "note": "It goes with your own chats with these agents only, from their next chat on." })))
}

// ---------- changes that wait for the CEO ----------

#[derive(Serialize, FromRow)]
struct Change {
    id: Uuid,
    /// The chat it was proposed in.
    pm_session_id: Option<Uuid>,
    kind: String,
    summary: String,
    payload: Value,
    status: String,
    result: String,
    created_at: DateTime<Utc>,
    decided_at: Option<DateTime<Utc>>,
}

const CHANGE_SELECT: &str = "SELECT id, pm_session_id, kind, summary, payload, status, result, created_at, decided_at FROM manager_changes";

/// Saves a change for its person to approve, and tells them.
pub(super) async fn propose(s: &AppState, actor: &Actor, pm_session: Uuid, kind: &str, summary: String, payload: Value) -> ApiResult<Json<Value>> {
    let id: Uuid = sqlx::query_scalar("INSERT INTO manager_changes (user_id, pm_session_id, kind, summary, payload) VALUES ($1, $2, $3, $4, $5) RETURNING id")
        .bind(actor.id)
        .bind(pm_session)
        .bind(kind)
        .bind(&summary)
        .bind(&payload)
        .fetch_one(&s.db)
        .await?;
    crate::notify::notify(
        s,
        actor.id,
        crate::notify::New { kind: "plan", title: format!("The manager asks: {summary}"), body: "It waits for your approval.".into(), link: crate::notify::link_for(pm_session), session_id: Some(pm_session), ..Default::default() },
    )
    .await;
    Ok(Json(json!({
        "change_id": id,
        "status": "pending",
        "summary": summary,
        "message": format!("Saved as change {id}. It waits for {}'s approval in this chat; nothing changes before that. You hear when it is decided.", actor.name),
    })))
}

#[derive(Deserialize)]
struct ChangeFilter {
    status: Option<String>,
    /// Only those proposed in this chat.
    session_id: Option<Uuid>,
    /// The last decided change of the page before: the next decided ones.
    before: Option<Uuid>,
}

/// Your own manager's changes, newest first: every one that waits, and the last 50 decided.
async fn list_changes(State(s): State<AppState>, actor: Actor, Query(f): Query<ChangeFilter>) -> ApiResult<Json<Vec<Change>>> {
    Ok(Json(
        sqlx::query_as(&format!(
            "{CHANGE_SELECT} WHERE id IN (
                 (SELECT id FROM manager_changes WHERE status = 'pending' AND $4::uuid IS NULL AND user_id = $1 AND ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR pm_session_id = $3))
                 UNION ALL
                 (SELECT id FROM manager_changes WHERE status <> 'pending' AND user_id = $1 AND ($2::text IS NULL OR status = $2) AND ($3::uuid IS NULL OR pm_session_id = $3)
                    AND ($4::uuid IS NULL OR (created_at, id) < (SELECT b.created_at, b.id FROM manager_changes b WHERE b.id = $4 AND b.user_id = $1))
                  ORDER BY created_at DESC, id DESC LIMIT 50))
             ORDER BY created_at DESC, id DESC"
        ))
            .bind(actor.id)
            .bind(f.status)
            .bind(f.session_id)
            .bind(f.before)
            .fetch_all(&s.db)
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Decision {
    approve: bool,
}

/// The CEO approves (it is applied now, after checking again) or rejects a change; the manager hears which.
/// When it can no longer be applied, it stays waiting and the answer says why.
async fn decide(State(s): State<AppState>, actor: Actor, token: Option<Extension<crate::auth::WithToken>>, Path(id): Path<Uuid>, Json(d): Json<Decision>) -> ApiResult<Json<Change>> {
    // Held until it is decided: a second approval at the same moment waits, then finds it decided.
    let mut lock = s.db.begin().await?;
    let row: Option<(String, Value, String, Option<Uuid>, String)> = sqlx::query_as("SELECT kind, payload, status, pm_session_id, summary FROM manager_changes WHERE id = $1 AND user_id = $2 FOR UPDATE")
        .bind(id)
        .bind(actor.id)
        .fetch_optional(&mut *lock)
        .await?;
    let (kind, payload, status, pm_session, summary) = row.ok_or_else(|| AppError::not_found("Change"))?;
    if status != "pending" {
        return Err(AppError::Conflict("This change was already decided.".into()));
    }
    // Every yes is the person's own: a token could be in the hands of what the yes would let loose.
    if d.approve {
        super::permissions::in_person(token)?;
    }
    let (status, result) = if d.approve { ("approved", apply(&s, &actor, &kind, &payload).await?) } else { ("rejected", String::new()) };
    sqlx::query("UPDATE manager_changes SET status = $2, result = $3, decided_at = now() WHERE id = $1").bind(id).bind(status).bind(&result).execute(&mut *lock).await?;
    lock.commit().await?;
    if let Some(pm) = pm_session {
        let note = if d.approve { format!("Update: the CEO approved \"{summary}\" (change {id}). {result}") } else { format!("Update: the CEO rejected \"{summary}\" (change {id}). Nothing was changed.") };
        super::team::tell_manager(&s, pm, &note).await;
    }
    Ok(Json(sqlx::query_as(&format!("{CHANGE_SELECT} WHERE id = $1")).bind(id).fetch_one(&s.db).await?))
}

/// Does what an approved change asks, as the person approving it, after the same checks as when it was
/// asked (things may have moved since). Returns what was done.
async fn apply(s: &AppState, actor: &Actor, kind: &str, p: &Value) -> ApiResult<String> {
    let id_of = |k: &str| p[k].as_str().and_then(|v| v.parse::<Uuid>().ok()).ok_or_else(|| AppError::bad("This change is damaged; reject it."));
    match kind {
        "create_agent" => {
            let mut input: AgentInput = serde_json::from_value(p["agent"].clone()).map_err(|_| AppError::bad("This change is damaged; reject it."))?;
            // A team deleted since it was asked: say so rather than hire it with fewer teams.
            let wanted = input.team_ids.take().unwrap_or_default();
            let own: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM teams WHERE owner_id = $1 AND id = ANY($2)").bind(actor.id).bind(&wanted).fetch_all(&s.db).await?;
            if own.len() != wanted.len() {
                return Err(AppError::Conflict("A team this agent was to join is gone. Reject this, and ask the manager again.".into()));
            }
            input.team_ids = Some(own);
            let id = agents::create_agent(s, actor, &input).await?;
            let a = agent_json(&s.db, id).await?;
            let teams: Vec<&str> = a["teams"].as_array().map(|t| t.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            let on = if teams.is_empty() { String::new() } else { format!(" It is on {}.", teams.join(", ")) };
            Ok(format!("The agent {} was hired.{on}", a["name"].as_str().unwrap_or("")))
        }
        "delete_agent" => {
            let id = id_of("agent_id")?;
            let name = agents::editable(&s.db, actor, id).await?.name;
            let busy = agent_busy(&s.db, id).await?;
            if !busy.is_empty() {
                return Err(AppError::Conflict(format!("{name} has work again: {}. Reject this, or approve it once that is done.", busy.join("; "))));
            }
            agents::delete_agent(s, actor, id).await?;
            Ok(format!("The agent {name} was removed."))
        }
        "delete_team" => {
            let id = id_of("team_id")?;
            let name = teams::editable(&s.db, actor, id).await?.name;
            let (agents, projects) = team_in_use(&s.db, id).await?;
            let force = p["force"].as_bool().unwrap_or(false);
            if !force && (!agents.is_empty() || !projects.is_empty()) {
                return Err(AppError::Conflict(format!("{} Reject this one.", in_use_message(&name, &agents, &projects))));
            }
            let mut tx = s.db.begin().await?;
            teams::delete_team(&mut tx, actor, id).await?;
            tx.commit().await?;
            let mut msg = format!("The team {name} was deleted.");
            if !agents.is_empty() {
                msg.push_str(&format!(" Taken off it: {}.", agents.join(", ")));
            }
            if !projects.is_empty() {
                msg.push_str(&format!(" It left the projects {}.", projects.join(", ")));
            }
            Ok(msg)
        }
        "create_mcp_server" => {
            let input: mcp_servers::Input = serde_json::from_value(p["server"].clone()).map_err(|_| AppError::bad("This change is damaged; reject it."))?;
            let name = mcp_servers::check_new(&input)?;
            mcp_servers::create_server(s, actor, mcp_servers::Input { secrets: None, ..input }).await?;
            Ok(format!("The MCP server {name} was added. It has no keys yet: add any it needs on the MCP servers page, then give it to agents with link_mcp_server."))
        }
        "change_instructions" => {
            let id = id_of("agent_id")?;
            let now = agents::editable(&s.db, actor, id).await?;
            if p["old"].as_str() != Some(now.instructions.as_str()) {
                return Err(AppError::Conflict("Its instructions changed since this was asked. Reject this, and ask the manager again.".into()));
            }
            let input: AgentInput = serde_json::from_value(json!({ "instructions": p["instructions"] })).map_err(|_| AppError::bad("This change is damaged; reject it."))?;
            agents::update_agent(s, actor, id, &input).await?;
            Ok(format!("{} has its new instructions, for new chats.", now.name))
        }
        "change_permissions" => {
            let c: super::permissions::Change = serde_json::from_value(p["change"].clone()).map_err(|_| AppError::bad("This change is damaged; reject it."))?;
            super::permissions::apply(s, actor, id_of("agent_id")?, &c).await?;
            Ok("It counts from now on, for chats that run too.".into())
        }
        "archive_project" => super::manager_work::apply_archive(s, actor, id_of("project_id")?).await,
        "create_issue" => {
            let issue: super::issues::NewIssue = serde_json::from_value(p["issue"].clone()).map_err(|_| AppError::bad("This change is damaged; reject it."))?;
            super::manager_work::apply_issue(s, actor, id_of("project_id")?, issue).await
        }
        "update_project" => {
            let (repo, branch) = (p["repo"].as_str().unwrap_or_default(), p["branch"].as_str().unwrap_or_default());
            if repo.is_empty() || branch.is_empty() {
                return Err(AppError::bad("This change is damaged; reject it."));
            }
            super::manager_work::apply_repo(s, actor, id_of("project_id")?, repo, branch).await
        }
        _ => super::pm_app::apply(s, actor, kind, p).await?.ok_or_else(|| AppError::bad("This change is damaged; reject it.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_names_are_suggested() {
        let names = vec!["DevOps".to_string(), "Backend".to_string()];
        assert_eq!(unknown("team", "Dev Ops", &names), "No team called \"Dev Ops\". Did you mean \"DevOps\"?");
        assert_eq!(unknown("team", "Mobile", &names), "No team called \"Mobile\". There are: DevOps, Backend.");
        assert_eq!(unknown("team", "Mobile", &[]), "No team called \"Mobile\", and there are none yet.");
    }

    #[test]
    fn when_to_use_must_say_something() {
        assert!(check_when_to_use("").is_err());
        assert!(check_when_to_use("backend").is_err());
        assert!(check_when_to_use("Backend and APIs in Rust: new endpoints, migrations, background jobs.").is_ok());
    }
}
