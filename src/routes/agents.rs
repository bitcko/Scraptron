use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::activity::{self, Entry};
use crate::access::{self, Actor};
use crate::error::{ApiResult, AppError};
use crate::import;
use crate::models::{Agent, AgentInput, AGENT_SELECT};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/import", post(import_agents))
        .route("/{id}", get(one).patch(update).delete(remove))
}

async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Agent> {
    sqlx::query_as::<_, Agent>(&format!("{AGENT_SELECT} WHERE a.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::not_found("Agent"))
}

/// Hides the ids of projects and teams the person can't see.
async fn trim(db: &sqlx::PgPool, actor: &Actor, mut rows: Vec<Agent>) -> ApiResult<Vec<Agent>> {
    let projects = access::visible_projects(db, actor).await?;
    let teams = access::visible_teams(db, actor).await?;
    for a in &mut rows {
        a.project_ids.retain(|p| projects.contains(p));
        a.team_ids.retain(|t| teams.contains(t));
    }
    Ok(rows)
}

/// The agent, if `actor` can see it; with `edit`, only if it is theirs.
async fn fetch_for(db: &sqlx::PgPool, actor: &Actor, id: Uuid, edit: bool) -> ApiResult<Agent> {
    if !access::visible_agents(db, actor).await?.contains(&id) {
        return Err(AppError::not_found("Agent"));
    }
    let a = fetch(db, id).await?;
    if edit && !actor.is(a.owner_id) {
        return Err(AppError::Forbidden("Only the agent's owner can change it.".into()));
    }
    Ok(trim(db, actor, vec![a]).await?.remove(0))
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Agent>>> {
    let ids = access::visible_agents(&s.db, &actor).await?;
    let rows = sqlx::query_as::<_, Agent>(&format!(
        "{AGENT_SELECT} WHERE a.kind = 'agent' AND a.id = ANY($1) ORDER BY lower(a.name)"
    ))
    .bind(&ids)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(trim(&s.db, &actor, rows).await?))
}

async fn one(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Agent>> {
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

struct Clean {
    name: Option<String>,
    display_name: Option<String>,
    avatar: Option<String>,
    color: Option<String>,
    role: Option<String>,
    description: Option<String>,
    instructions: Option<String>,
    provider: Option<String>,
    model: Option<String>,
    permission_mode: Option<String>,
    local: Option<String>,
}

fn clean(i: &AgentInput) -> ApiResult<Clean> {
    let avatar = i
        .avatar
        .as_deref()
        .map(|v| validate::text("Avatar", v, 16))
        .transpose()?;
    let model = i.model.as_deref().map(validate::model).transpose()?;
    Ok(Clean {
        name: i.name.as_deref().map(validate::agent_name).transpose()?,
        display_name: i
            .display_name
            .as_deref()
            .map(|v| validate::text("Person name", v, 60))
            .transpose()?,
        avatar,
        color: i.color.as_deref().map(validate::color).transpose()?,
        role: i
            .role
            .as_deref()
            .map(|v| validate::text("Role", v, 200))
            .transpose()?,
        description: i
            .description
            .as_deref()
            .map(|v| validate::text("Description", v, 2000))
            .transpose()?,
        instructions: i
            .instructions
            .as_deref()
            .map(|v| validate::text("Instructions", v, 50_000))
            .transpose()?,
        provider: i
            .provider
            .as_deref()
            .map(|v| validate::one_of("Provider", v, validate::PROVIDERS))
            .transpose()?,
        model,
        permission_mode: i
            .permission_mode
            .as_deref()
            .map(|v| validate::one_of("Permission mode", v, validate::PERMISSION_MODES))
            .transpose()?,
        local: i
            .local
            .as_deref()
            .map(|v| validate::one_of("Local model server", v, validate::LOCAL_SERVERS))
            .transpose()?,
    })
}

/// An agent on a local model server needs a tool that can use one, and a model it can name there.
fn check_local(provider: &str, local: &str, model: &str) -> ApiResult<()> {
    let tool = crate::tools::Tool::of(provider);
    if !local.is_empty() && !tool.local_models() {
        return Err(AppError::bad(format!("{tool} can't run on Ollama or LM Studio. Let it use its own account, or pick another tool.")));
    }
    if !local.is_empty() && !validate::is_local_model(model) {
        return Err(AppError::bad("Pick the local model this agent runs on, by its name in Ollama or LM Studio (like qwen3:8b)."));
    }
    Ok(())
}

/// Sets the agent's teams among those `actor` may change (their own).
async fn set_teams(
    tx: &mut sqlx::PgConnection,
    actor: &Actor,
    agent_id: Uuid,
    team_ids: &[Uuid],
) -> ApiResult<()> {
    let editable: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM teams WHERE owner_id = $1")
        .bind(actor.id)
        .fetch_all(&mut *tx)
        .await?;
    let wanted: Vec<Uuid> = team_ids.iter().copied().filter(|t| editable.contains(t)).collect();
    sqlx::query("DELETE FROM team_members WHERE agent_id = $1 AND team_id = ANY($2)")
        .bind(agent_id)
        .bind(&editable)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO team_members (team_id, agent_id) SELECT unnest($2::uuid[]), $1 ON CONFLICT DO NOTHING")
        .bind(agent_id)
        .bind(&wanted)
        .execute(&mut *tx)
        .await?;
    Ok(())
}

async fn create(
    State(s): State<AppState>,
    actor: Actor,
    token: Option<axum::Extension<crate::auth::WithToken>>,
    Json(i): Json<AgentInput>,
) -> ApiResult<(StatusCode, Json<Agent>)> {
    // More than a new agent usually has takes the person themselves, as changing it later does.
    if i.permission_mode.as_deref() == Some("auto") || i.git_access == Some(true) {
        super::permissions::in_person(token)?;
    }
    let id = create_agent(&s, &actor, &i).await?;
    Ok((StatusCode::CREATED, Json(fetch_for(&s.db, &actor, id, false).await?)))
}

async fn update(
    State(s): State<AppState>,
    actor: Actor,
    token: Option<axum::Extension<crate::auth::WithToken>>,
    Path(id): Path<Uuid>,
    Json(i): Json<AgentInput>,
) -> ApiResult<Json<Agent>> {
    let now = editable(&s.db, &actor, id).await?;
    if i.permission_mode.as_ref().is_some_and(|m| *m != now.permission_mode) || i.git_access.is_some_and(|g| g != now.git_access) {
        super::permissions::in_person(token)?;
    }
    update_agent(&s, &actor, id, &i).await?;
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    editable(&s.db, &actor, id).await?;
    delete_agent(&s, &actor, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----- shared with the CEO Manager's tools (`routes/manager_org.rs`) -----

/// The agent, if it is `actor`'s own to change ("not found" when they can't see it).
pub async fn editable(db: &sqlx::PgPool, actor: &Actor, id: Uuid) -> ApiResult<Agent> {
    fetch_for(db, actor, id, true).await
}

/// What `AgentInput` is checked against before anything is written: the same rules for the Agents page
/// and the manager's `create_agent`.
pub fn check_input(i: &AgentInput) -> ApiResult<()> {
    let c = clean(i)?;
    if let (Some(p), Some(l)) = (c.provider.as_deref(), c.local.as_deref()) {
        check_local(p, l, c.model.as_deref().unwrap_or(""))?;
    }
    Ok(())
}

/// Hires an agent for `actor`. Teams in `team_ids` count only when they are `actor`'s own.
pub async fn create_agent(s: &AppState, actor: &Actor, i: &AgentInput) -> ApiResult<Uuid> {
    let c = clean(i)?;
    let name = c.name.ok_or_else(|| AppError::bad("Name is required."))?;
    let color = c.color.unwrap_or_else(|| import::color_for(&name));
    let local = c.local.unwrap_or_default();
    check_local(c.provider.as_deref().unwrap_or("claude"), &local, c.model.as_deref().unwrap_or(""))?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM agents WHERE owner_id = $1 AND lower(name) = lower($2))").bind(actor.id).bind(&name).fetch_one(&s.db).await?;
    if taken {
        return Err(AppError::Conflict(format!("You already have an agent called {name}. Pick another name, or change that agent.")));
    }
    let mut tx = s.db.begin().await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO agents (name, avatar, color, role, description, instructions, provider, model, permission_mode, display_name, owner_id, git_access, local_server)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, 'claude'), $8, COALESCE($9, 'acceptEdits'), $10, $11, COALESCE($12, false), $13) RETURNING id",
    )
    .bind(&name)
    .bind(c.avatar.unwrap_or_default())
    .bind(color)
    .bind(c.role.clone().unwrap_or_default())
    .bind(c.description.clone().unwrap_or_default())
    .bind(c.instructions.unwrap_or_default())
    .bind(&c.provider)
    .bind(c.model.clone().unwrap_or_default())
    .bind(c.permission_mode)
    .bind(c.display_name.clone().unwrap_or_default())
    .bind(actor.id)
    .bind(i.git_access)
    .bind(&local)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(teams) = &i.team_ids {
        set_teams(&mut tx, actor, id, teams).await?;
    }
    activity::log(
        &mut *tx,
        Entry {
            agent_id: Some(id),
            kind: "agent.created",
            message: format!("Agent {name} hired"),
            user_id: Some(actor.id),
            detail: Some(serde_json::json!({ "before": null, "after": {
                "name": name, "person_name": c.display_name, "role": c.role, "when_to_use": c.description,
                "provider": c.provider.as_deref().unwrap_or("claude"), "model": c.model,
            } })),
            ..Default::default()
        },
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}

/// Changes an agent in place (`editable` first). Chats it is running keep going as they started; the next
/// one uses the new settings.
pub async fn update_agent(s: &AppState, actor: &Actor, id: Uuid, i: &AgentInput) -> ApiResult<()> {
    let c = clean(i)?;
    if let Some(n) = &c.name {
        let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM agents WHERE owner_id = $1 AND lower(name) = lower($2) AND id <> $3)").bind(actor.id).bind(n).bind(id).fetch_one(&s.db).await?;
        if taken {
            return Err(AppError::Conflict(format!("You already have an agent called {n}. Pick another name.")));
        }
    }
    let mut tx = s.db.begin().await?;
    let before: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('name', name, 'person_name', display_name, 'role', role, 'when_to_use', description, 'provider', provider, 'model', model)
         FROM agents WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let before = before.ok_or_else(|| AppError::not_found("Agent"))?;
    sqlx::query(
        "UPDATE agents SET name = COALESCE($2, name), avatar = COALESCE($3, avatar), color = COALESCE($4, color),
             role = COALESCE($5, role), description = COALESCE($6, description), instructions = COALESCE($7, instructions),
             provider = COALESCE($8, provider), model = COALESCE($9, model), permission_mode = COALESCE($10, permission_mode),
             display_name = COALESCE($11, display_name), git_access = COALESCE($12, git_access),
             local_server = COALESCE($13, local_server), updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(c.name)
    .bind(c.avatar)
    .bind(c.color)
    .bind(c.role)
    .bind(c.description)
    .bind(c.instructions)
    .bind(c.provider)
    .bind(c.model)
    .bind(c.permission_mode)
    .bind(c.display_name)
    .bind(i.git_access)
    .bind(c.local)
    .execute(&mut *tx)
    .await?;
    let (provider, local, model): (String, String, String) = sqlx::query_as("SELECT provider, local_server, model FROM agents WHERE id = $1").bind(id).fetch_one(&mut *tx).await?;
    check_local(&provider, &local, &model)?;
    if let Some(teams) = &i.team_ids {
        set_teams(&mut tx, actor, id, teams).await?;
    }
    let (after, name): (serde_json::Value, String) = sqlx::query_as(
        "SELECT json_build_object('name', name, 'person_name', display_name, 'role', role, 'when_to_use', description, 'provider', provider, 'model', model), name
         FROM agents WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if before != after {
        activity::log(
            &mut *tx,
            Entry {
                agent_id: Some(id),
                kind: "agent.updated",
                message: format!("Agent {name} changed"),
                user_id: Some(actor.id),
                detail: Some(serde_json::json!({ "before": before, "after": after })),
                ..Default::default()
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Removes an agent (`editable` first) and its chats; running ones are stopped.
pub async fn delete_agent(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let before: Option<(String, serde_json::Value)> = sqlx::query_as(
        "SELECT name, json_build_object('name', name, 'person_name', display_name, 'role', role, 'when_to_use', description, 'provider', provider, 'model', model,
                'teams', COALESCE((SELECT json_agg(t.name) FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.agent_id = a.id), '[]'))
         FROM agents a WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    let (name, before) = before.ok_or_else(|| AppError::not_found("Agent"))?;
    super::sessions::delete_sessions(s, super::sessions::Deleted::Agent(id)).await?;
    activity::log(
        &s.db,
        Entry {
            kind: "agent.deleted",
            message: format!("Agent {name} removed"),
            user_id: Some(actor.id),
            detail: Some(serde_json::json!({ "before": before, "after": null })),
            ..Default::default()
        },
    )
    .await?;
    Ok(name)
}

#[derive(Serialize)]
struct ImportResult {
    folder: String,
    added: Vec<String>,
    updated: Vec<String>,
    skipped: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ImportBody {
    /// One of the person's own workers: the machine whose agent files are read.
    worker_id: Uuid,
    /// "claude" (`~/.claude/agents/*.md`) or "codex" (`~/.codex/agents/*.toml`).
    tool: String,
}


/// The most agents one import brings in, and the longest instructions it takes.
const MAX_IMPORT: usize = 200;
const MAX_INSTRUCTIONS: usize = 100_000;

/// `POST /api/agents/import`: brings in (or refreshes) the agents defined in Claude Code's or Codex's
/// agent folder on one of your own machines, as your agents. Your agents with the same name made in the
/// app or imported from the other tool are left alone; other people's names don't matter.
async fn import_agents(State(s): State<AppState>, actor: Actor, Json(b): Json<ImportBody>) -> ApiResult<Json<ImportResult>> {
    let tool = validate::one_of("Tool", &b.tool, &crate::tools::Tool::importable())?;
    // Agent files are the machine's person's, like its folders: only from your own machine.
    let row: Option<(Option<Uuid>, String)> = sqlx::query_as("SELECT owner_id, name FROM workers WHERE id = $1").bind(b.worker_id).fetch_optional(&s.db).await?;
    let Some((owner, worker)) = row else { return Err(AppError::not_found("Worker")) };
    if !access::own_worker(&actor, owner) {
        return Err(match access::worker_access(&s.db, &actor, b.worker_id).await? {
            Some(_) => AppError::Forbidden("You can import agents only from your own machine.".into()),
            None => AppError::not_found("Worker"),
        });
    }
    if !s.hub.is_online(b.worker_id) {
        return Err(AppError::Conflict(format!("{worker} is offline. Start its worker, then import again.")));
    }
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_agent_files(request_id);
    s.hub.send(b.worker_id, crate::protocol::ServerMsg::ReadAgents { request_id, tool: tool.clone() });
    let files = match tokio::time::timeout(std::time::Duration::from_secs(15), rx).await {
        Ok(Ok(f)) => f,
        _ => return Err(AppError::Conflict(format!("{worker} did not answer in time (an older worker version can't read agent files; restart it)."))),
    };
    if !files.error.is_empty() {
        return Err(AppError::bad(format!("Couldn't read the agents on {worker}: {}", files.error)));
    }
    // Where imported agents come from (`agents.source`), the tool they run on, and its name for the activity log.
    let t = crate::tools::Tool::of(&tool);
    let (tag, provider, tool_name) = (t.import_source().unwrap_or_default(), t.id(), t.name());
    let folder = files.folder;
    let found = files.agents;
    let mut res = ImportResult { folder, added: vec![], updated: vec![], skipped: vec![] };
    let mut tx = s.db.begin().await?;
    for (n, a) in found.into_iter().enumerate() {
        if n >= MAX_IMPORT || validate::agent_name(&a.name).is_err() || a.instructions.len() > MAX_INSTRUCTIONS || a.description.len() > 4000 || a.role.len() > 200 {
            res.skipped.push(a.name);
            continue;
        }
        // The model goes on a command line: a name that isn't one falls back to the tool's default.
        let model = if a.model.len() > 80 || a.model.starts_with('-') || a.model.chars().any(char::is_whitespace) { String::new() } else { a.model };
        let row: Option<(Uuid, bool)> = sqlx::query_as(
            "INSERT INTO agents (name, color, role, description, instructions, model, provider, source, owner_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (owner_id, name) DO UPDATE SET role = EXCLUDED.role, description = EXCLUDED.description,
                 instructions = EXCLUDED.instructions, model = EXCLUDED.model, updated_at = now()
               WHERE agents.source = EXCLUDED.source
             RETURNING id, (xmax = 0) AS inserted",
        )
        .bind(&a.name)
        .bind(import::color_for(&a.name))
        .bind(&a.role)
        .bind(&a.description)
        .bind(&a.instructions)
        .bind(&model)
        .bind(provider)
        .bind(tag)
        .bind(actor.id)
        .fetch_optional(&mut *tx)
        .await?;
        match row {
            Some((_, true)) => res.added.push(a.name),
            Some((_, false)) => res.updated.push(a.name),
            None => res.skipped.push(a.name),
        }
    }
    if !res.added.is_empty() {
        activity::log(
            &mut *tx,
            Entry {
                kind: "agent.imported",
                message: format!("Imported {} agents from {tool_name} on {worker}", res.added.len()),
                user_id: Some(actor.id),
                ..Default::default()
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(res))
}

/// Which of `among` (agent ids someone may use) `text` names: an id, an agent name or a person name.
/// When several share that name, the person's own agent wins; if that still leaves several, the error
/// lists them with their ids, so a tool can ask again by id.
pub async fn named_agent(db: &sqlx::PgPool, text: &str, among: &[Uuid], person: Uuid) -> ApiResult<Option<Uuid>> {
    let text = text.trim();
    let found: Vec<(Uuid, String, Option<Uuid>, Option<String>)> = sqlx::query_as(
        "SELECT a.id, a.name, a.owner_id, (SELECT name FROM users WHERE id = a.owner_id)
         FROM agents a WHERE a.kind = 'agent' AND a.id = ANY($2)
           AND (a.id::text = lower($1) OR lower(a.name) = lower($1) OR (a.display_name <> '' AND lower(a.display_name) = lower($1)))
         ORDER BY a.name, a.id",
    )
    .bind(text)
    .bind(among)
    .fetch_all(db)
    .await?;
    if found.len() <= 1 {
        return Ok(found.first().map(|f| f.0));
    }
    let mine: Vec<Uuid> = found.iter().filter(|f| f.2 == Some(person)).map(|f| f.0).collect();
    if mine.len() == 1 {
        return Ok(Some(mine[0]));
    }
    let list: Vec<String> = found.iter().map(|(id, name, _, owner)| format!("{name} ({}'s, id {id})", owner.as_deref().unwrap_or("nobody"))).collect();
    Err(AppError::bad(format!("Several agents are called {text:?}: {}. Ask again with the id.", list.join("; "))))
}
