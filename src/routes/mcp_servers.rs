//! A person's library of MCP servers (`/api/mcp-servers`): made, changed and given to agents, teams or projects.
//! A server goes with its owner's own chats only (`for_chat`): giving one to a project never hands its keys to
//! the project's other people. Secrets (env values, headers) are sealed and never come back from the API.

use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::{self, Actor};
use crate::error::{ApiResult, AppError};
use crate::protocol::McpServerSpec;
use crate::state::AppState;
use crate::validate;

/// The most servers one person keeps, and secrets one server has.
const MAX_SERVERS: i64 = 100;
const MAX_SECRETS: usize = 30;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/mcp-servers", get(list).post(create))
        .route("/mcp-servers/{id}", patch(update).delete(remove))
        .route("/mcp-servers/{id}/uses", put(set_uses))
}

#[derive(Debug, Serialize, FromRow)]
struct Row {
    id: Uuid,
    name: String,
    transport: String,
    command: String,
    args: Vec<String>,
    url: String,
    secrets: Value,
    notes: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    agent_ids: Vec<Uuid>,
    team_ids: Vec<Uuid>,
    project_ids: Vec<Uuid>,
}

/// A server as the API shows it: its secrets by name only.
#[derive(Debug, Serialize)]
pub struct McpServer {
    id: Uuid,
    name: String,
    transport: String,
    command: String,
    args: Vec<String>,
    url: String,
    secret_names: Vec<String>,
    notes: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    agent_ids: Vec<Uuid>,
    team_ids: Vec<Uuid>,
    project_ids: Vec<Uuid>,
}

impl From<Row> for McpServer {
    fn from(r: Row) -> Self {
        let secret_names = r.secrets.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
        McpServer { id: r.id, name: r.name, transport: r.transport, command: r.command, args: r.args, url: r.url, secret_names, notes: r.notes, created_at: r.created_at, updated_at: r.updated_at, agent_ids: r.agent_ids, team_ids: r.team_ids, project_ids: r.project_ids }
    }
}

const SELECT: &str = "SELECT m.id, m.name, m.transport, m.command, m.args, m.url, m.secrets, m.notes, m.created_at, m.updated_at,
        COALESCE((SELECT array_agg(agent_id) FROM agent_mcp_servers WHERE server_id = m.id), '{}') AS agent_ids,
        COALESCE((SELECT array_agg(team_id) FROM team_mcp_servers WHERE server_id = m.id), '{}') AS team_ids,
        COALESCE((SELECT array_agg(project_id) FROM project_mcp_servers WHERE server_id = m.id), '{}') AS project_ids
     FROM mcp_servers m";

async fn fetch(db: &sqlx::PgPool, actor: &Actor, id: Uuid) -> ApiResult<Row> {
    sqlx::query_as::<_, Row>(&format!("{SELECT} WHERE m.id = $1 AND m.owner_id = $2")).bind(id).bind(actor.id).fetch_optional(db).await?.ok_or_else(|| AppError::not_found("MCP server"))
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub transport: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub url: Option<String>,
    /// Values to set; `null` removes one. Left out, the secrets stay as they are.
    #[serde(default)]
    pub secrets: Option<BTreeMap<String, Option<String>>>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// What a stored server must be, checked whole after the input is applied.
struct Clean {
    name: String,
    transport: String,
    command: String,
    args: Vec<String>,
    url: String,
    notes: String,
}

fn clean(name: &str, transport: &str, command: &str, args: &[String], url: &str, notes: &str) -> ApiResult<Clean> {
    let name = validate::mcp_name(name)?;
    let transport = validate::one_of("Transport", transport, &["stdio", "http"])?;
    let (command, args, url) = if transport == "stdio" {
        let command = validate::mcp_command(command)?;
        if args.len() > 50 {
            return Err(AppError::bad("A server takes at most 50 arguments."));
        }
        for a in args {
            validate::mcp_arg(a)?;
        }
        (command, args.to_vec(), String::new())
    } else {
        (String::new(), vec![], validate::mcp_url(url)?)
    };
    Ok(Clean { name, transport, command, args, url, notes: validate::text("Notes", notes.trim(), 2000)? })
}

/// The sealed secrets after `changes` (set or, with `None`, remove).
fn sealed(s: &AppState, mut now: serde_json::Map<String, Value>, changes: &BTreeMap<String, Option<String>>) -> ApiResult<Value> {
    for (k, v) in changes {
        let k = validate::env_name(k)?;
        match v {
            Some(v) => {
                if v.len() > 8000 || v.contains('\0') {
                    return Err(AppError::bad(format!("{k} is too long, or has a character it can't have.")));
                }
                now.insert(k, Value::String(s.security.secrets.seal(v.as_bytes())));
            }
            None => {
                now.remove(&k);
            }
        }
    }
    if now.len() > MAX_SECRETS {
        return Err(AppError::bad(format!("A server keeps at most {MAX_SECRETS} keys.")));
    }
    Ok(Value::Object(now))
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<McpServer>>> {
    let rows = sqlx::query_as::<_, Row>(&format!("{SELECT} WHERE m.owner_id = $1 ORDER BY m.name")).bind(actor.id).fetch_all(&s.db).await?;
    Ok(Json(rows.into_iter().map(McpServer::from).collect()))
}

async fn create(State(s): State<AppState>, actor: Actor, Json(i): Json<Input>) -> ApiResult<(StatusCode, Json<McpServer>)> {
    let id = create_server(&s, &actor, i).await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, &actor, id).await?.into())))
}

// ----- shared with the CEO Manager's tools (`routes/manager_org.rs`) -----

/// Checks a new server's fields as `create_server` will, without saving anything. Returns its name.
pub fn check_new(i: &Input) -> ApiResult<String> {
    Ok(clean(i.name.as_deref().unwrap_or(""), i.transport.as_deref().unwrap_or("stdio"), i.command.as_deref().unwrap_or(""), i.args.as_deref().unwrap_or(&[]), i.url.as_deref().unwrap_or(""), i.notes.as_deref().unwrap_or(""))?.name)
}

/// A new server of `actor`'s, after the same checks as the MCP servers page.
pub async fn create_server(s: &AppState, actor: &Actor, i: Input) -> ApiResult<Uuid> {
    let c = clean(i.name.as_deref().unwrap_or(""), i.transport.as_deref().unwrap_or("stdio"), i.command.as_deref().unwrap_or(""), i.args.as_deref().unwrap_or(&[]), i.url.as_deref().unwrap_or(""), i.notes.as_deref().unwrap_or(""))?;
    let have: i64 = sqlx::query_scalar("SELECT count(*) FROM mcp_servers WHERE owner_id = $1").bind(actor.id).fetch_one(&s.db).await?;
    if have >= MAX_SERVERS {
        return Err(AppError::bad(format!("You have {MAX_SERVERS} servers already. Delete ones you don't use first.")));
    }
    let secrets = sealed(s, serde_json::Map::new(), &i.secrets.unwrap_or_default())?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO mcp_servers (owner_id, name, transport, command, args, url, secrets, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (owner_id, name) DO NOTHING RETURNING id",
    )
    .bind(actor.id)
    .bind(&c.name)
    .bind(&c.transport)
    .bind(&c.command)
    .bind(&c.args)
    .bind(&c.url)
    .bind(&secrets)
    .bind(&c.notes)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(|| AppError::Conflict(format!("You have a server called {} already.", c.name)))?;
    let what = if c.transport == "stdio" { serde_json::json!({ "name": c.name, "command": c.command, "args": c.args }) } else { serde_json::json!({ "name": c.name, "url": c.url }) };
    crate::activity::log(
        &s.db,
        crate::activity::Entry { kind: "mcp_server.created", user_id: Some(actor.id), message: format!("MCP server {} added", c.name), detail: Some(serde_json::json!({ "before": null, "after": what })), ..Default::default() },
    )
    .await?;
    Ok(id)
}

/// One of `actor`'s servers by name (any case) or id.
pub async fn named_server(db: &sqlx::PgPool, actor: &Actor, text: &str) -> ApiResult<Option<(Uuid, String)>> {
    Ok(sqlx::query_as("SELECT id, name FROM mcp_servers WHERE owner_id = $1 AND (id::text = lower($2) OR lower(name) = lower($2))").bind(actor.id).bind(text.trim()).fetch_optional(db).await?)
}

/// `actor`'s servers in a few words each: what runs, which keys it has (names only), where it is given.
pub async fn summaries(db: &sqlx::PgPool, actor: &Actor) -> ApiResult<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', m.id, 'name', m.name, 'transport', m.transport, 'command', m.command, 'args', m.args, 'url', m.url, 'notes', m.notes,
                'keys', COALESCE((SELECT json_agg(k ORDER BY k) FROM jsonb_object_keys(m.secrets) AS k), '[]'),
                'agents', COALESCE((SELECT json_agg(a.name ORDER BY a.name) FROM agent_mcp_servers x JOIN agents a ON a.id = x.agent_id WHERE x.server_id = m.id), '[]'),
                'teams', COALESCE((SELECT json_agg(t.name ORDER BY t.name) FROM team_mcp_servers x JOIN teams t ON t.id = x.team_id WHERE x.server_id = m.id), '[]'),
                'projects', COALESCE((SELECT json_agg(p.name ORDER BY p.name) FROM project_mcp_servers x JOIN projects p ON p.id = x.project_id WHERE x.server_id = m.id), '[]'))
         FROM mcp_servers m WHERE m.owner_id = $1 ORDER BY m.name",
    )
    .bind(actor.id)
    .fetch_all(db)
    .await?)
}

pub(super) async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<Input>) -> ApiResult<Json<McpServer>> {
    let r = fetch(&s.db, &actor, id).await?;
    let c = clean(
        i.name.as_deref().unwrap_or(&r.name),
        i.transport.as_deref().unwrap_or(&r.transport),
        i.command.as_deref().unwrap_or(&r.command),
        i.args.as_deref().unwrap_or(&r.args),
        i.url.as_deref().unwrap_or(&r.url),
        i.notes.as_deref().unwrap_or(&r.notes),
    )?;
    let secrets = sealed(&s, r.secrets.as_object().cloned().unwrap_or_default(), &i.secrets.unwrap_or_default())?;
    let res = sqlx::query("UPDATE mcp_servers SET name = $3, transport = $4, command = $5, args = $6, url = $7, secrets = $8, notes = $9, updated_at = now() WHERE id = $1 AND owner_id = $2")
        .bind(id)
        .bind(actor.id)
        .bind(&c.name)
        .bind(&c.transport)
        .bind(&c.command)
        .bind(&c.args)
        .bind(&c.url)
        .bind(&secrets)
        .bind(&c.notes)
        .execute(&s.db)
        .await;
    match res {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(AppError::Conflict(format!("You have a server called {} already.", c.name))),
        r => r?,
    };
    Ok(Json(fetch(&s.db, &actor, id).await?.into()))
}

pub(super) async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM mcp_servers WHERE id = $1 AND owner_id = $2").bind(id).bind(actor.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("MCP server"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Uses {
    #[serde(default)]
    agent_ids: Vec<Uuid>,
    #[serde(default)]
    team_ids: Vec<Uuid>,
    #[serde(default)]
    project_ids: Vec<Uuid>,
}

/// Where a server is used. Agents, teams and projects must be ones the person can see; the server still goes
/// only with the person's own chats there.
async fn set_uses(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(u): Json<Uses>) -> ApiResult<Json<McpServer>> {
    fetch(&s.db, &actor, id).await?;
    let (agents, teams, projects) = (access::visible_agents(&s.db, &actor).await?, access::visible_teams(&s.db, &actor).await?, access::visible_projects(&s.db, &actor).await?);
    if u.agent_ids.iter().any(|a| !agents.contains(a)) {
        return Err(AppError::not_found("Agent"));
    }
    if u.team_ids.iter().any(|t| !teams.contains(t)) {
        return Err(AppError::not_found("Team"));
    }
    if u.project_ids.iter().any(|p| !projects.contains(p)) {
        return Err(AppError::not_found("Project"));
    }
    let mut tx = s.db.begin().await?;
    for (table, col, ids) in [("agent_mcp_servers", "agent_id", &u.agent_ids), ("team_mcp_servers", "team_id", &u.team_ids), ("project_mcp_servers", "project_id", &u.project_ids)] {
        sqlx::query(&format!("DELETE FROM {table} WHERE server_id = $1")).bind(id).execute(&mut *tx).await?;
        sqlx::query(&format!("INSERT INTO {table} ({col}, server_id) SELECT DISTINCT x, $1 FROM unnest($2::uuid[]) AS x")).bind(id).bind(ids).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(Json(fetch(&s.db, &actor, id).await?.into()))
}

/// The servers `user`'s chat with `agent` on `project` gets: theirs, given to the agent, one of its teams, or
/// the project. Secrets opened for the worker. A secret that can't be opened (the key changed) is left out.
pub async fn for_chat(s: &AppState, agent: Uuid, project: Option<Uuid>, user: Option<Uuid>) -> Result<Vec<McpServerSpec>, sqlx::Error> {
    let Some(user) = user else { return Ok(vec![]) };
    let rows: Vec<(String, String, String, Vec<String>, String, Value)> = sqlx::query_as(
        "SELECT m.name, m.transport, m.command, m.args, m.url, m.secrets FROM mcp_servers m
         WHERE m.owner_id = $1 AND (
             EXISTS (SELECT 1 FROM agent_mcp_servers a WHERE a.server_id = m.id AND a.agent_id = $2)
             OR EXISTS (SELECT 1 FROM team_mcp_servers t JOIN team_members tm ON tm.team_id = t.team_id WHERE t.server_id = m.id AND tm.agent_id = $2)
             OR EXISTS (SELECT 1 FROM project_mcp_servers p WHERE p.server_id = m.id AND p.project_id = $3))
         ORDER BY m.name",
    )
    .bind(user)
    .bind(agent)
    .bind(project)
    .fetch_all(&s.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(name, transport, command, args, url, secrets)| {
            let env = secrets.as_object().map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), String::from_utf8(s.security.secrets.open(v.as_str()?)?).ok()?))).collect()).unwrap_or_default();
            McpServerSpec { name, transport, command, args, url, env }
        })
        .collect())
}
