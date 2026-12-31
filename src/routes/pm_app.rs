//! The rest of the app for the CEO Manager (`scraptron mcp` → `/api/pm/app/*`): deleting skills, MCP servers
//! and cards, changing an MCP server, stopping a chat, landing its work, sprints and schedules.
//!
//! What can't be taken back, goes public, runs something new or starts work again and again is asked
//! (`manager_org::propose`) and done by `apply` once the person approves, through the same handlers as the
//! app's own buttons and as that person. Accounts, sign-in, sharing, machines and tokens have no tool here.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::manager_org::{agents_named, own_server, own_skill, propose};
use super::manager_work::project_named;
use super::{mcp_servers, pm_board, scrum, sessions, skills, tasks};
use crate::access::{Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub fn pm() -> Router<AppState> {
    Router::new()
        .route("/app/skills/delete", post(delete_skill))
        .route("/app/mcp-servers/change", post(change_server))
        .route("/app/mcp-servers/delete", post(delete_server))
        .route("/app/cards/delete", post(delete_card))
        .route("/app/chats/stop", post(stop_chat))
        .route("/app/chats/merge", post(merge_chat))
        .route("/app/chats/pull-request", post(pull_request))
        .route("/app/rhythm", get(rhythm))
        .route("/app/sprints/close", post(close_sprint))
        .route("/app/schedules", post(add_schedule))
        .route("/app/schedules/change", post(change_schedule))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SkillIn {
    skill: String,
}

async fn delete_skill(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<SkillIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (id, name) = own_skill(&s, &actor, &b.skill).await?;
    propose(&s, &actor, pm.0, "delete_skill", format!("Delete the skill {name}"), json!({ "skill_id": id })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ServerIn {
    server: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    transport: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Option<Vec<String>>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    notes: Option<String>,
}

/// A server's keys go to whatever it runs or reaches, so the person sees the new command or address first.
async fn change_server(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ServerIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (id, name) = own_server(&s, &actor, &b.server).await?;
    let mut said = vec![];
    for (what, v) in [("name", &b.name), ("transport", &b.transport), ("command", &b.command), ("address", &b.url), ("notes", &b.notes)] {
        if let Some(v) = v {
            said.push(format!("{what} \"{v}\""));
        }
    }
    if let Some(a) = &b.args {
        said.push(format!("arguments \"{}\"", a.join(" ")));
    }
    if said.is_empty() {
        return Err(AppError::bad("Give what to change: name, transport, command, args, url or notes."));
    }
    let change = json!({ "name": b.name, "transport": b.transport, "command": b.command, "args": b.args, "url": b.url, "notes": b.notes });
    propose(&s, &actor, pm.0, "update_mcp_server", format!("Change the MCP server {name}: {}. It keeps its keys", said.join(", ")), json!({ "server_id": id, "server": change })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ServerNamed {
    server: String,
}

async fn delete_server(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ServerNamed>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (id, name) = own_server(&s, &actor, &b.server).await?;
    propose(&s, &actor, pm.0, "delete_mcp_server", format!("Delete the MCP server {name} and its keys"), json!({ "server_id": id })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CardNamed {
    task: String,
    #[serde(default)]
    project: Option<String>,
}

async fn delete_card(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<CardNamed>) -> ApiResult<Json<Value>> {
    let (actor, id, title, project) = pm_board::card_of_manager(&s, pm, &b.task, b.project.as_deref()).await?;
    let below: i64 = sqlx::query_scalar("WITH RECURSIVE b AS (SELECT id FROM tasks WHERE parent_id = $1 UNION SELECT t.id FROM tasks t JOIN b ON t.parent_id = b.id) SELECT count(*) FROM b").bind(id).fetch_one(&s.db).await?;
    let with = if below > 0 { format!(", with the {below} below it") } else { String::new() };
    propose(&s, &actor, pm.0, "delete_card", format!("Delete the card \"{title}\" from {project}{with}"), json!({ "task_id": id })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChatIn {
    session_id: Uuid,
}

/// Which chat, for the person who decides.
async fn chat_name(s: &AppState, id: Uuid) -> ApiResult<String> {
    let (title, agent, branch): (String, String, String) = sqlx::query_as(
        "SELECT se.title, COALESCE(NULLIF(a.display_name, ''), a.name), se.branch FROM sessions se JOIN agents a ON a.id = se.agent_id WHERE se.id = $1",
    )
    .bind(id)
    .fetch_one(&s.db)
    .await?;
    let what = if title.trim().is_empty() { "a chat".to_string() } else { format!("\"{}\"", title.trim()) };
    Ok(format!("{agent}'s work in {what} (branch {branch})"))
}

/// Where the work stood when the person was asked: the branch it goes into, and the chat's turn.
async fn landing(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Value> {
    let (_, _, ws) = sessions::branch_target(s, actor, id).await?;
    let turn: i64 = sqlx::query_scalar("SELECT turn FROM sessions WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    Ok(json!({ "session_id": id, "into": ws.branch, "turn": turn }))
}

/// Refuses to land something else than what the person was asked about.
async fn still_as_asked(s: &AppState, actor: &Actor, p: &Value) -> ApiResult<Uuid> {
    let id = p["session_id"].as_str().and_then(|v| v.parse().ok()).ok_or_else(|| AppError::bad("This change is damaged; reject it."))?;
    if landing(s, actor, id).await? != *p {
        return Err(AppError::Conflict("The chat worked on, or the project's branch changed, since this was asked. Reject this, and ask the manager again.".into()));
    }
    Ok(id)
}

/// Stops the turn and what the chat runs. The chat stays: a message goes on with it.
async fn stop_chat(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ChatIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    if b.session_id == pm.0 {
        return Err(AppError::bad("That is this chat. End your turn instead."));
    }
    sessions::stop(State(s.clone()), actor, Path(b.session_id)).await?;
    Ok(Json(json!({ "message": "The chat was told to stop. A message to its agent goes on with it." })))
}

async fn merge_chat(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ChatIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let at = landing(&s, &actor, b.session_id).await?;
    propose(&s, &actor, pm.0, "merge_chat", format!("Merge {} into {}", chat_name(&s, b.session_id).await?, at["into"].as_str().unwrap_or("")), at).await
}

async fn pull_request(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ChatIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let at = landing(&s, &actor, b.session_id).await?;
    propose(&s, &actor, pm.0, "open_pull_request", format!("Push and open a pull request into {} for {}", at["into"].as_str().unwrap_or(""), chat_name(&s, b.session_id).await?), at).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InProject {
    project: String,
}

/// `get_rhythm`: a project's sprints and what repeats in it.
async fn rhythm(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Query(q): Query<InProject>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (project, name) = project_named(&s, &actor, &q.project, Role::Viewer, "see it").await?;
    let Json(sprints) = scrum::list_sprints(State(s.clone()), actor.clone(), Path(project)).await?;
    let Json(schedules) = scrum::list_schedules(State(s.clone()), actor, Path(project)).await?;
    Ok(Json(json!({ "project": name, "sprints": sprints, "schedules": schedules, "note": "Hours are in the server's time zone; weekday 0 is Monday." })))
}

async fn close_sprint(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<InProject>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (project, name) = project_named(&s, &actor, &b.project, Role::Manager, "close its sprint").await?;
    let running: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM sprints WHERE project_id = $1 AND status = 'active'").bind(project).fetch_optional(&s.db).await?;
    let (id, sprint) = running.ok_or_else(|| AppError::Conflict(format!("{name} has no sprint running.")))?;
    propose(&s, &actor, pm.0, "close_sprint", format!("Close the sprint \"{sprint}\" of {name}; what isn't done goes back to the board"), json!({ "sprint_id": id })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewSchedule {
    project: String,
    kind: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    agent: Option<String>,
    every: String,
    hour: i32,
    #[serde(default)]
    weekday: i32,
}

async fn add_schedule(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<NewSchedule>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let (project, name) = project_named(&s, &actor, &b.project, Role::Editor, "add a schedule").await?;
    let agent = match b.agent.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) => Some(agents_named(&s, &actor, &[a.to_string()]).await?.remove(0)),
        None => None,
    };
    let input = json!({ "kind": b.kind, "title": b.title, "description": b.description, "assignee_id": agent.as_ref().map(|a| a.0), "every": b.every, "hour": b.hour, "weekday": b.weekday });
    let parsed: scrum::ScheduleInput = serde_json::from_value(input.clone()).map_err(|e| AppError::bad(e.to_string()))?;
    scrum::check_schedule(&parsed)?;
    let who = agent.map(|a| format!(" by {}", a.1)).unwrap_or_default();
    let day = if b.every == "weekly" { format!(" on {}", ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][b.weekday as usize]) } else { String::new() };
    propose(&s, &actor, pm.0, "create_schedule", format!("Repeat \"{}\" in {name}{who}, {}{day} at {}:00. Each time starts without asking", b.title.trim(), b.every, b.hour), json!({ "project_id": project, "schedule": input })).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScheduleChange {
    schedule: Uuid,
    /// `pause`, `resume` or `delete`.
    action: String,
}

async fn change_schedule(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ScheduleChange>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    scrum::schedule_project(&s, &actor, b.schedule).await?;
    let (title, every, hour, brief, who): (String, String, i32, String, Option<String>) = sqlx::query_as(
        "SELECT c.title, c.every, c.hour, c.description, COALESCE(NULLIF(a.display_name, ''), a.name) FROM schedules c LEFT JOIN agents a ON a.id = c.assignee_id WHERE c.id = $1",
    )
    .bind(b.schedule)
    .fetch_one(&s.db)
    .await?;
    let payload = json!({ "schedule_id": b.schedule, "schedule": { "description": brief } });
    match b.action.as_str() {
        "pause" => {
            scrum::update_schedule(State(s.clone()), actor, Path(b.schedule), Json(scrum::ScheduleUpdate { enabled: false })).await?;
            Ok(Json(json!({ "message": format!("\"{title}\" is paused.") })))
        }
        "resume" => propose(&s, &actor, pm.0, "resume_schedule", format!("Turn \"{title}\" on again{}, {every} at {hour}:00. Each time starts without asking", who.map(|w| format!(" by {w}")).unwrap_or_default()), payload).await,
        "delete" => propose(&s, &actor, pm.0, "delete_schedule", format!("Delete the schedule \"{title}\""), payload).await,
        _ => Err(AppError::bad("`action` is pause, resume or delete.")),
    }
}

/// Does what the person approved. `None`: not one of these.
pub(super) async fn apply(s: &AppState, actor: &Actor, kind: &str, p: &Value) -> ApiResult<Option<String>> {
    let damaged = || AppError::bad("This change is damaged; reject it.");
    let id = |k: &str| p[k].as_str().and_then(|v| v.parse::<Uuid>().ok()).ok_or_else(damaged);
    let (st, me) = (State(s.clone()), actor.clone());
    Ok(Some(match kind {
        "delete_skill" => {
            skills::remove(st, me, Path(id("skill_id")?)).await?;
            "The skill was deleted.".into()
        }
        "update_mcp_server" => {
            let input: mcp_servers::Input = serde_json::from_value(p["server"].clone()).map_err(|_| damaged())?;
            let _ = mcp_servers::update(st, me, Path(id("server_id")?), Json(mcp_servers::Input { secrets: None, ..input })).await?;
            "The MCP server was changed. Chats that start from now on use it.".into()
        }
        "delete_mcp_server" => {
            mcp_servers::remove(st, me, Path(id("server_id")?)).await?;
            "The MCP server was deleted.".into()
        }
        "delete_card" => {
            tasks::remove(st, me, Path(id("task_id")?)).await?;
            "The card was deleted.".into()
        }
        "merge_chat" => sessions::merge(st, me, Path(still_as_asked(s, actor, p).await?)).await?.0.message,
        "open_pull_request" => {
            let done = sessions::pull_request(st, me, Path(still_as_asked(s, actor, p).await?)).await?.0;
            if done.session.pr_url.is_empty() { done.message } else { format!("The pull request is open: {}", done.session.pr_url) }
        }
        "close_sprint" => scrum::close(st, me, Path(id("sprint_id")?)).await?.0["message"].as_str().unwrap_or("The sprint is closed.").into(),
        "create_schedule" => {
            let input: scrum::ScheduleInput = serde_json::from_value(p["schedule"].clone()).map_err(|_| damaged())?;
            let _ = scrum::create_schedule(st, me, Path(id("project_id")?), Json(input)).await?;
            "The schedule is on.".into()
        }
        "resume_schedule" => {
            scrum::update_schedule(st, me, Path(id("schedule_id")?), Json(scrum::ScheduleUpdate { enabled: true })).await?;
            "The schedule is on again.".into()
        }
        "delete_schedule" => {
            scrum::delete_schedule(st, me, Path(id("schedule_id")?)).await?;
            "The schedule was deleted.".into()
        }
        _ => return Ok(None),
    }))
}
