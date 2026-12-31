//! Agent sessions: a real Claude Code run on a worker, in its own git worktree of the project.

use std::time::Duration;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::hub::{DiffReply, UiEvent};
use crate::protocol::{AgentSpec, ServerMsg, WorkspaceSpec};
use crate::state::AppState;
use crate::validate;
use chrono::Datelike;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(one).patch(super::chats::update))
        .route("/{id}/mark", axum::routing::put(super::chats::mark))
        .route("/history", get(super::chats::history))
        .route("/filters", get(super::chats::filters))
        .route("/options", get(super::chats::options))
        .route("/{id}/messages", post(send))
        .route("/{id}/stop", post(stop))
        .route("/{id}/queue/send", post(queue_send))
        .route("/{id}/queue/{qid}", axum::routing::delete(queue_remove))
        .route("/{id}/diff", get(diff))
        .route("/{id}/merge", post(merge))
        .route("/{id}/pull-request", post(pull_request))
        .route("/{id}/undo", post(undo_turn))
        .route("/{id}/commit", post(commit))
}

#[derive(Debug, Serialize, FromRow)]
pub struct Session {
    pub id: Uuid,
    pub agent_id: Uuid,
    pub agent_name: String,
    pub project_id: Option<Uuid>,
    pub project_name: String,
    pub task_id: Option<Uuid>,
    /// The task it works on, by title.
    pub task_title: Option<String>,
    pub worker_id: Option<Uuid>,
    pub worker_name: Option<String>,
    /// The extra account it runs on (`None`: the tool's default login), and its name.
    pub account_id: Option<Uuid>,
    pub account_label: Option<String>,
    /// Who started it (a manager conversation belongs to them).
    pub user_id: Option<Uuid>,
    pub user_name: Option<String>,
    pub provider: String,
    pub title: String,
    pub status: String,
    pub branch: String,
    pub worktree: String,
    pub base_commit: String,
    pub cost_usd: f64,
    pub error: String,
    /// Its branch was merged into the project's base branch (from the app).
    pub merged_at: Option<DateTime<Utc>>,
    /// The pull request opened for its branch (from the app).
    pub pr_url: String,
    /// Its process was closed for being idle; the next message resumes it.
    pub asleep: bool,
    /// The model picked for this chat and its model server ('' for none). `None`: the agent's own.
    pub model: Option<String>,
    pub local_server: Option<String>,
    /// Who began it: `person`, `task`, `agent` (a teammate asked) or `auto` (Scraptron: a review, a
    /// retrospective, issues being refined).
    pub origin: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub const SESSION_SELECT: &str = r#"
SELECT s.id, s.agent_id, a.name AS agent_name, s.project_id, COALESCE(p.name, '') AS project_name, s.task_id, tk.title AS task_title, s.worker_id, w.name AS worker_name, s.account_id, wa.label AS account_label, s.user_id, u.name AS user_name, s.provider,
       s.title, s.status, s.branch, s.worktree, s.base_commit, s.cost_usd, s.error, s.merged_at, s.pr_url, s.asleep, s.model, s.local_server, s.origin, s.created_at, s.updated_at
FROM sessions s
JOIN agents a ON a.id = s.agent_id
LEFT JOIN projects p ON p.id = s.project_id
LEFT JOIN tasks tk ON tk.id = s.task_id
LEFT JOIN workers w ON w.id = s.worker_id
LEFT JOIN worker_accounts wa ON wa.id = s.account_id
LEFT JOIN users u ON u.id = s.user_id"#;

#[derive(Debug, Serialize, FromRow)]
pub struct Message {
    pub id: i64,
    pub role: String,
    pub text: String,
    /// Structured content for rich messages (tool details, to-dos, questions).
    pub data: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
}

pub async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Session> {
    sqlx::query_as::<_, Session>(&format!("{SESSION_SELECT} WHERE s.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::not_found("Session"))
}

/// May `actor` see this session: through its project, or (manager conversations) because it is theirs.
pub async fn can_see(s: &AppState, actor: &Actor, session: &Session) -> Result<bool, sqlx::Error> {
    Ok(match session.project_id {
        Some(p) => access::project_role(&s.db, actor, p).await?.is_some(),
        None => session.user_id == Some(actor.id),
    })
}

/// The session, if `actor` has at least `min` on its project (or it is their manager conversation).
pub async fn require_session(s: &AppState, actor: &Actor, id: Uuid, min: Role) -> ApiResult<Session> {
    let session = fetch(&s.db, id).await?;
    match session.project_id {
        Some(p) => {
            access::require_project(&s.db, actor, p, min).await.map_err(|e| match e {
                AppError::NotFound(_) => AppError::not_found("Session"),
                e => e,
            })?;
        }
        None if session.user_id == Some(actor.id) => {}
        None => return Err(AppError::not_found("Session")),
    }
    Ok(session)
}

/// Stops `user_id`'s sessions (on one worker, or everywhere).
pub async fn stop_user_sessions(s: &AppState, user_id: Uuid, worker: Option<Uuid>) {
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE user_id = $1 AND ($2::uuid IS NULL OR worker_id = $2)").bind(user_id).bind(worker).fetch_all(&s.db).await.unwrap_or_default();
    stop_sessions(s, &ids).await;
}

/// Stops sessions, idle ones included: their processes are alive too. The wish is kept: a Stop sent on a
/// dying connection is lost, so a worker that comes back is asked again.
pub async fn stop_sessions(s: &AppState, ids: &[Uuid]) {
    let rows: Vec<(Uuid, Option<Uuid>, String, i64)> = sqlx::query_as(
        "UPDATE sessions SET stop_wanted = true WHERE id = ANY($1) AND status IN ('starting', 'running', 'idle') RETURNING id, worker_id, status, turn",
    )
    .bind(ids)
    .fetch_all(&s.db)
    .await
    .unwrap_or_default();
    for (id, w, status, turn) in rows {
        let sent = w.map(|w| s.hub.send(w, ServerMsg::Stop { session_id: id, turn })).unwrap_or(false);
        if !sent && status != "idle" {
            interrupt(s, &[id], "Stopped.").await;
        }
    }
}

/// What a deleted project's or agent's chats belonged to.
pub enum Deleted {
    Project(Uuid),
    Agent(Uuid),
}

/// Deletes the chats of a project or agent that is being deleted. First what would start more of them is
/// taken out of the queue, and those in a turn are settled while they exist. The rows then go in one step
/// (a start running against it fails, or is among them), and every one of their processes is told to stop.
pub async fn delete_sessions(s: &AppState, of: Deleted) -> Result<(), sqlx::Error> {
    let (column, tasks, id) = match of {
        Deleted::Project(id) => ("project_id", "project_id", id),
        Deleted::Agent(id) => ("agent_id", "assignee_id", id),
    };
    sqlx::query(&format!("UPDATE tasks SET status = 'approved', queued_by = NULL, updated_at = now() WHERE {tasks} = $1 AND status = 'queued'")).bind(id).execute(&s.db).await?;
    let ids: Vec<Uuid> = sqlx::query_scalar(&format!("SELECT id FROM sessions WHERE {column} = $1")).bind(id).fetch_all(&s.db).await?;
    stop_sessions(s, &ids).await;
    interrupt(s, &ids, "Stopped.").await;
    let mut tx = s.db.begin().await?;
    // Nothing new can be started for it from here to the end: its row is taken.
    sqlx::query(match of {
        Deleted::Project(_) => "SELECT 1 FROM projects WHERE id = $1 FOR UPDATE",
        Deleted::Agent(_) => "SELECT 1 FROM agents WHERE id = $1 FOR UPDATE",
    })
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(&format!("UPDATE tasks SET status = 'approved', updated_at = now() WHERE status = 'running' AND session_id IN (SELECT id FROM sessions WHERE {column} = $1)")).bind(id).execute(&mut *tx).await?;
    let gone: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as(&format!("DELETE FROM sessions WHERE {column} = $1 RETURNING id, worker_id")).bind(id).fetch_all(&mut *tx).await?;
    sqlx::query(match of {
        Deleted::Project(_) => "DELETE FROM projects WHERE id = $1",
        Deleted::Agent(_) => "DELETE FROM agents WHERE id = $1",
    })
    .bind(id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    for (id, w) in gone {
        if let Some(w) = w {
            s.hub.send(w, ServerMsg::Stop { session_id: id, turn: 0 });
            s.hub.send(w, ServerMsg::MachineEnd { session_ids: vec![id], gone: true });
        }
    }
    Ok(())
}

/// Ends sessions whose worker can't report it (gone, removed, never told): marks them stopped, says so
/// in the chat, and settles the turn like any other, so their tasks and waiting teammates hear of it.
pub async fn interrupt(s: &AppState, ids: &[Uuid], note: &str) {
    for id in ids {
        let (turn, senders, said) = match end_turn(s, *id, note).await {
            Ok(Some(x)) => x,
            Ok(None) => continue,
            Err(e) => {
                tracing::warn!(session = %id, "session not ended: {e}");
                continue;
            }
        };
        s.hub.take_live(*id);
        for m in &said {
            shown(s, *id, m);
        }
        emit_session(s, *id).await;
        super::manager::settled(s, *id, "stopped", turn, senders).await;
    }
}

/// Stops a session in the database, together with the answers others wait for, the text it had written so far and
/// `note`: all in one transaction, so nobody sees it stopped without saying why. `None`: it wasn't in a turn.
async fn end_turn(s: &AppState, id: Uuid, note: &str) -> Result<Option<(i64, Vec<Uuid>, Vec<Message>)>, sqlx::Error> {
    let mut tx = s.db.begin().await?;
    let turn: Option<i64> = sqlx::query_scalar("UPDATE sessions SET status = 'stopped', updated_at = now() WHERE id = $1 AND status IN ('starting', 'running') RETURNING turn").bind(id).fetch_optional(&mut *tx).await?;
        if let Some(t) = turn {
            end_turn_log(&mut *tx, id, t).await?;
        }
    let Some(turn) = turn else { return Ok(None) };
    let mut said = Vec::new();
    // Only peeked: if this doesn't commit, the text is still there for whoever ends the turn.
    let text = s.hub.peek_live(id);
    if !text.trim().is_empty() {
        said.push(add_message_in(&mut tx, id, "assistant", &text).await?);
    }
    said.push(add_message_in(&mut tx, id, "meta", note).await?);
    let senders = super::team::answer(&mut tx, id, turn, "stopped").await?;
    tx.commit().await?;
    Ok(Some((turn, senders, said)))
}

/// Deals with turns that ended, but whose end wasn't dealt with before the server stopped.
pub async fn settle_leftovers(s: &AppState) {
    let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, status FROM sessions WHERE settled < turn AND status IN ('idle', 'stopped', 'failed')").fetch_all(&s.db).await.unwrap_or_default();
    for (id, status) in rows {
        super::manager::on_session_settled(s, id, &status).await;
    }
}

/// Text Postgres can hold: it has no place for the null character.
pub fn plain(text: &str) -> String {
    text.replace('\0', "")
}

fn plain_json(v: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    match v {
        Value::String(s) => Value::String(plain(&s)),
        Value::Array(a) => Value::Array(a.into_iter().map(plain_json).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (plain(&k), plain_json(v))).collect()),
        v => v,
    }
}

/// Sessions of a worker that are in a turn.
pub async fn active_on(db: &sqlx::PgPool, worker: Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar("SELECT id FROM sessions WHERE worker_id = $1 AND status IN ('starting', 'running')").bind(worker).fetch_all(db).await
}

/// Tells the browser a session changed.
pub async fn emit_session(s: &AppState, id: Uuid) {
    if let Ok(session) = fetch(&s.db, id).await {
        s.hub.emit(UiEvent::Session {
            session: json!(session),
        });
    }
}

/// Saves a message and tells the browser.
pub async fn add_message(
    s: &AppState,
    session_id: Uuid,
    role: &str,
    text: &str,
) -> Result<(), sqlx::Error> {
    add_message_data(s, session_id, role, text, None).await
}

/// Saves a message inside a transaction; `shown` tells the browser once that is through.
pub async fn add_message_in(tx: &mut sqlx::PgConnection, session_id: Uuid, role: &str, text: &str) -> Result<Message, sqlx::Error> {
    sqlx::query_as("INSERT INTO session_messages (session_id, role, text) VALUES ($1, $2, $3) RETURNING id, role, text, data, created_at").bind(session_id).bind(role).bind(plain(text)).fetch_one(&mut *tx).await
}

pub fn shown(s: &AppState, session_id: Uuid, m: &Message) {
    s.hub.emit(UiEvent::Message { session_id, message: json!(m) });
}

/// Saves a message with structured data and tells the browser.
pub async fn add_message_data(
    s: &AppState,
    session_id: Uuid,
    role: &str,
    text: &str,
    data: Option<serde_json::Value>,
) -> Result<(), sqlx::Error> {
    let m: Message = sqlx::query_as("INSERT INTO session_messages (session_id, role, text, data) VALUES ($1, $2, $3, $4) RETURNING id, role, text, data, created_at")
        .bind(session_id)
        .bind(role)
        .bind(plain(text))
        .bind(data.map(plain_json))
        .fetch_one(&s.db)
        .await?;
    sqlx::query("UPDATE sessions SET updated_at = now() WHERE id = $1")
        .bind(session_id)
        .execute(&s.db)
        .await?;
    s.hub.emit(UiEvent::Message {
        session_id,
        message: json!(m),
    });
    Ok(())
}

#[derive(Deserialize)]
struct Filter {
    agent_id: Option<Uuid>,
    project_id: Option<Uuid>,
    /// Only sessions that are starting or running.
    #[serde(default)]
    active: bool,
}

async fn list(State(s): State<AppState>, actor: Actor, Query(f): Query<Filter>) -> ApiResult<Json<Vec<Session>>> {
    let projects = access::visible_projects(&s.db, &actor).await?;
    let rows = sqlx::query_as::<_, Session>(&format!(
        "{SESSION_SELECT}
         WHERE ($1::uuid IS NULL OR s.agent_id = $1) AND ($2::uuid IS NULL OR s.project_id = $2)
           AND (NOT $3 OR s.status IN ('starting', 'running'))
           AND (s.project_id = ANY($4) OR (s.project_id IS NULL AND s.user_id = $5))
         ORDER BY s.updated_at DESC LIMIT 200"
    ))
    .bind(f.agent_id)
    .bind(f.project_id)
    .bind(f.active)
    .bind(&projects)
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(rows))
}

#[derive(Serialize)]
struct SessionDetail {
    #[serde(flatten)]
    session: Session,
    messages: Vec<Message>,
    /// Assistant text streamed so far and not saved yet.
    live: String,
    /// Messages waiting for the agent to finish its turn.
    queued: Vec<Queued>,
    /// The commands and apps its agent left running.
    apps: Vec<crate::protocol::RunningApp>,
    /// The caller's own marks on it.
    pinned: bool,
    archived: bool,
    /// Why its model can't be changed (`None`: it can).
    model_lock: Option<String>,
}

/// A message sent while the agent was working.
#[derive(Debug, Clone, Serialize, FromRow)]
pub struct Queued {
    pub id: i64,
    pub text: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
    /// Files that go with it.
    #[serde(skip)]
    pub upload_ids: Vec<Uuid>,
    /// The same, as the chat shows them.
    #[sqlx(skip)]
    pub attachments: Vec<super::uploads::Attachment>,
}

/// Most messages that can wait for one session.
const MAX_QUEUED: i64 = 20;

pub async fn queued(db: &sqlx::PgPool, id: Uuid) -> Result<Vec<Queued>, sqlx::Error> {
    let mut q: Vec<Queued> = sqlx::query_as("SELECT id, text, created_at, upload_ids FROM session_queue WHERE session_id = $1 ORDER BY id").bind(id).fetch_all(db).await?;
    for m in q.iter_mut().filter(|m| !m.upload_ids.is_empty()) {
        m.attachments = super::uploads::by_ids(db, &m.upload_ids).await?.iter().map(super::uploads::Upload::attachment).collect();
    }
    Ok(q)
}

async fn emit_queue(s: &AppState, id: Uuid) {
    if let Ok(q) = queued(&s.db, id).await {
        s.hub.emit(UiEvent::Queue { session_id: id, queued: json!(q) });
    }
}

/// A person's message: sent now, or queued while the agent is still working (sent when it finishes).
/// Anything already queued goes along with it, in order.
pub async fn send_or_queue(s: &AppState, id: Uuid, prompt: &str, user: Option<Uuid>) -> ApiResult<()> {
    send_or_queue_files(s, id, prompt, user, &[]).await
}

/// `send_or_queue`, with files the person attached (theirs, not sent yet: `uploads::waiting`).
pub async fn send_or_queue_files(s: &AppState, id: Uuid, prompt: &str, user: Option<Uuid>, files: &[super::uploads::Upload]) -> ApiResult<()> {
    let prompt = if prompt.trim().is_empty() && !files.is_empty() { "Here are some files.".to_string() } else { clean_prompt(prompt)? };
    let ids: Vec<Uuid> = files.iter().map(|f| f.id).collect();
    let session = fetch(&s.db, id).await?;
    if !matches!(session.status.as_str(), "starting" | "running") {
        match flush_with(s, id, Some((&prompt, files))).await {
            Err(AppError::Conflict(m)) if m.contains("still working") => {}
            other => return other.map(|_| ()),
        }
    }
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM session_queue WHERE session_id = $1").bind(id).fetch_one(&s.db).await?;
    if n >= MAX_QUEUED {
        return Err(AppError::Conflict(format!("{MAX_QUEUED} messages are already waiting. Wait for {} to finish, or remove some.", session.agent_name)));
    }
    sqlx::query("INSERT INTO session_queue (session_id, user_id, text, upload_ids) VALUES ($1, $2, $3, $4)").bind(id).bind(user).bind(&prompt).bind(&ids).execute(&s.db).await?;
    super::uploads::tie(&s.db, &ids, id, false).await?;
    emit_queue(s, id).await;
    // The turn may have ended just before the message was saved: then nothing else would send it.
    if fetch(&s.db, id).await?.status == "idle" {
        match flush_queue(s, id, None).await {
            Ok(_) | Err(AppError::Conflict(_)) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// Sends what is queued (plus `extra`) as the agent's next turn. False when there was nothing to send.
pub async fn flush_queue(s: &AppState, id: Uuid, extra: Option<&str>) -> ApiResult<bool> {
    flush_with(s, id, extra.map(|e| (e, &[][..]))).await
}

/// `flush_queue`, where the extra message may carry files.
async fn flush_with(s: &AppState, id: Uuid, extra: Option<(&str, &[super::uploads::Upload])>) -> ApiResult<bool> {
    use super::uploads;
    let q = queued(&s.db, id).await?;
    // Each message with its own files.
    let mut messages: Vec<(String, Vec<uploads::Upload>)> = Vec::new();
    for m in &q {
        messages.push((m.text.clone(), uploads::by_ids(&s.db, &m.upload_ids).await?));
    }
    if let Some((e, files)) = extra {
        messages.push((e.to_string(), files.to_vec()));
    }
    if messages.is_empty() {
        return Ok(false);
    }
    let assistant = messages.iter().any(|(_, f)| !f.is_empty()) && uploads::assistant_chat(&s.db, id).await?;
    let prompt = if messages.len() == 1 {
        uploads::with_note(&messages[0].0, &messages[0].1, assistant)
    } else {
        let parts: Vec<String> = messages.iter().enumerate().map(|(i, (t, f))| format!("Message {}:\n{}", i + 1, uploads::with_note(t, f, assistant))).collect();
        format!("The person sent {} messages while you were busy. Handle them in order:\n\n{}", messages.len(), parts.join("\n\n"))
    };
    let files: Vec<uploads::Upload> = messages.iter().flat_map(|(_, f)| f.iter().cloned()).collect();
    let shown: Vec<(String, String, Option<serde_json::Value>)> = messages.iter().map(|(t, f)| ("user".to_string(), t.clone(), uploads::message_data(f))).collect();
    continue_inner(s, id, Turn { prompt: &prompt, shown, hops: 0, asked: None, inbox: vec![], uploads: files.iter().map(uploads::Upload::reference).collect() }).await?;
    if !q.is_empty() {
        let ids: Vec<i64> = q.iter().map(|m| m.id).collect();
        sqlx::query("DELETE FROM session_queue WHERE id = ANY($1)").bind(&ids).execute(&s.db).await?;
        emit_queue(s, id).await;
    }
    Ok(true)
}

async fn one(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<SessionDetail>> {
    let session = require_session(&s, &actor, id, Role::Viewer).await?;
    let messages = sqlx::query_as::<_, Message>(
        "SELECT id, role, text, data, created_at FROM session_messages WHERE session_id = $1 ORDER BY id",
    )
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    let (pinned, archived) = super::chats::marks(&s.db, id, actor.id).await?;
    let model_lock = super::chats::model_lock(&s.db, &session).await?;
    Ok(Json(SessionDetail {
        model_lock,
        pinned,
        archived,
        session,
        messages,
        live: s.hub.peek_live(id),
        queued: queued(&s.db, id).await?,
        apps: s.hub.apps_of(id),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewSession {
    agent_id: Uuid,
    project_id: Uuid,
    prompt: String,
    #[serde(default)]
    task_id: Option<Uuid>,
    /// Run on this worker (left out: Scraptron picks).
    #[serde(default)]
    worker_id: Option<Uuid>,
    /// The model for this chat (left out: the agent's own).
    #[serde(default)]
    model: Option<String>,
    /// Files the person attached (`POST /api/uploads`).
    #[serde(default)]
    uploads: Vec<Uuid>,
}

#[derive(FromRow)]
struct ProjectRow {
    name: String,
    repo_url: String,
    default_branch: String,
    workspace_kind: String,
    folder: String,
    worktrees_in_folder: bool,
}

fn slug(s: &str) -> String {
    let out: String = s
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let out = out.trim_matches('-').to_string();
    if out.is_empty() {
        "project".into()
    } else {
        out
    }
}

fn clean_prompt(p: &str) -> ApiResult<String> {
    let p = plain(p);
    let p = p.trim();
    if p.is_empty() {
        return Err(AppError::bad("Write a message first."));
    }
    if p.chars().count() > 50_000 {
        return Err(AppError::bad("Messages are limited to 50,000 characters."));
    }
    Ok(p.to_string())
}

#[derive(FromRow)]
struct WorkerCandidate {
    id: Uuid,
    name: String,
    is_local: bool,
    max_sessions: i32,
    active: i64,
    /// This person's running sessions there.
    mine: i64,
    has_tool: bool,
    /// What is installed there (`protocol::Tools`), for an assistant whose tool Scraptron picks.
    tools: serde_json::Value,
    /// Has the agent's local model, or the agent needs none.
    has_model: bool,
    preferred: bool,
    /// Their own machine: no share limits.
    owned: bool,
    access: Option<String>,
    providers: Option<Vec<String>>,
    project_ids: Option<Vec<Uuid>>,
    share_max: Option<i32>,
    max_permission_mode: Option<String>,
    allow_git: Option<bool>,
    allow_mcp: Option<bool>,
    allow_machine: Option<bool>,
    cap_turns: Option<i32>,
    cap_hours: Option<i32>,
}

impl WorkerCandidate {
    /// The share lets this person start a session with `tool` on `project` here.
    fn allowed(&self, tool: &str, project: Option<Uuid>) -> bool {
        self.owned || self.share().is_some_and(|sh| sh.allows(tool, project))
    }

    /// The share's own limit on sessions is reached.
    fn share_full(&self) -> bool {
        !self.owned && self.share().is_some_and(|sh| self.mine >= sh.max_sessions as i64)
    }

    fn share(&self) -> Option<access::Share> {
        Some(access::Share {
            access: self.access.clone()?,
            providers: self.providers.clone()?,
            max_permission_mode: self.max_permission_mode.clone()?,
            project_ids: self.project_ids.clone(),
            max_sessions: self.share_max?,
            allow_git: self.allow_git?,
            allow_mcp: self.allow_mcp.unwrap_or(false),
            allow_machine: self.allow_machine.unwrap_or(false),
            cap_turns: self.cap_turns,
            cap_hours: self.cap_hours,
        })
    }

    fn picked(&self) -> Picked {
        Picked { worker_id: self.id, limits: if self.owned { None } else { self.share().map(Limits::of) }, tool: None, account: None }
    }
}

/// On someone else's worker, the most an agent may do there (from the share).
pub struct Limits {
    mode: String,
    git: bool,
    /// The person's extra MCP servers may run here.
    mcp: bool,
    /// Sessions of this person at once.
    sessions: i64,
    /// Turns and hours of agent time this person may use here per calendar month.
    cap_turns: Option<i32>,
    cap_hours: Option<i32>,
}

impl Limits {
    fn of(sh: access::Share) -> Limits {
        Limits { sessions: sh.max_sessions as i64, mode: sh.max_permission_mode, git: sh.allow_git, mcp: sh.allow_mcp, cap_turns: sh.cap_turns, cap_hours: sh.cap_hours }
    }

    fn apply(&self, agent: &mut AgentSpec) {
        // The person's own MCP servers run on someone else's machine only when its owner allows it.
        if !self.mcp && !agent.mcp.is_empty() {
            agent.mcp.clear();
            agent.instructions.push_str("\n\nScraptron: your extra MCP servers aren't available on this machine (its owner hasn't allowed them).");
        }
        agent.permission_mode = access::strictest(&agent.permission_mode, &self.mode).to_string();
        agent.git_access &= self.git;
    }
}

/// The worker for a new session and, on someone else's worker, its limits.
pub struct Picked {
    pub worker_id: Uuid,
    pub limits: Option<Limits>,
    /// The project's account for the tool, on this worker (`routes::accounts`).
    pub account: Option<Uuid>,
    /// The tool an assistant runs on there, when Scraptron picked it.
    pub tool: Option<crate::tools::Tool>,
}

/// The tool Scraptron picks for an assistant on a worker with these `tools`: Claude Code when it is there,
/// then Codex, then Gemini CLI.
pub fn first_tool(tools: &serde_json::Value) -> Option<crate::tools::Tool> {
    crate::tools::Tool::ALL.iter().copied().filter(|t| t.runs_assistants()).find(|t| tools.get(t.id()).is_some_and(serde_json::Value::is_string))
}

/// An assistant's name as people know it, for messages.
fn assistant_name(kind: &str) -> &'static str {
    match kind {
        "product_owner" => "Product Owner",
        "scrum_master" => "Scrum Master",
        _ => "CEO Manager",
    }
}

/// Chooses the worker for a new session: online, usable by this person (theirs, or shared with them
/// for this tool and project, within the share's session limit), has the agent's tool, not full.
/// Prefers the project's preferred worker, then this machine, then the least busy. The manager always
/// runs on this machine (its tools talk to the local API), on its chosen tool, or (`provider` empty) the first
/// one there of Claude Code, Codex and Gemini CLI.
async fn pick_worker(s: &AppState, actor: &Actor, agent_id: Uuid, agent: &AgentSpec, provider: &str, project_id: Option<Uuid>, mut wanted: Option<Uuid>) -> ApiResult<Picked> {
    // A project that picked an account for this tool runs its agents' chats there, on that account, or not at all.
    let mut account = None;
    if let (Some(p), "agent") = (project_id, agent.kind.as_str()) {
        if let Some(a) = super::accounts::for_chat(s, Some(actor.id), p, crate::tools::Tool::of(provider).id(), None).await? {
            if wanted.is_some_and(|w| w != a.worker_id) {
                return Err(AppError::Conflict(format!("This project's chats run on {} on {}.", a.label, a.worker_name)));
            }
            wanted = Some(a.worker_id);
            account = Some(a.id);
        }
    }
    // The worker the person picked for their manager (Automatic: none).
    let mut prefer: Option<Uuid> = None;
    if agent.kind == "manager" {
        // Its tools act as its person, so only on a machine of their own.
        if let Some(w) = wanted {
            let owner: Option<Option<Uuid>> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1").bind(w).fetch_optional(&s.db).await?;
            if !owner.is_some_and(|o| access::own_worker(actor, o)) {
                return Err(AppError::not_found("Worker"));
            }
        }
        prefer = sqlx::query_scalar("SELECT worker_id FROM agents WHERE id = $1").bind(agent_id).fetch_optional(&s.db).await?.flatten();
        // Its own account decides where and on what it runs: that account's machine and tool.
        if let Some(a) = super::accounts::for_manager(s, agent_id).await? {
            if wanted.is_some_and(|w| w != a.worker_id) {
                return Err(AppError::Conflict(format!("Your manager runs on {} on {}. Pick another account in its settings to use another worker.", a.label, a.worker_name)));
            }
            let tool = crate::tools::Tool::parse(&a.tool).filter(|t| t.runs_assistants());
            let tool = tool.ok_or_else(|| AppError::bad(format!("{} is a {} account, which can't run the manager. Pick another in its settings.", a.label, a.tool)))?;
            return Ok(Picked { worker_id: a.worker_id, limits: None, tool: Some(tool), account: Some(a.id) });
        }
    }
    let mut picked = choose_worker(s, actor, agent, provider, project_id, wanted, prefer).await?;
    picked.account = account;
    // The Product Owner and the Scrum Master work in a project too: once their tool is chosen, its account (if
    // the project picked one) decides where they run.
    if let (Some(p), true) = (project_id, matches!(agent.kind.as_str(), "product_owner" | "scrum_master")) {
        let tool = picked.tool.unwrap_or_else(|| crate::tools::Tool::of(provider));
        if let Some(a) = super::accounts::for_chat(s, Some(actor.id), p, tool.id(), None).await? {
            picked.worker_id = a.worker_id;
            picked.tool = Some(tool);
            picked.account = Some(a.id);
        }
    }
    Ok(picked)
}

/// Where a chat would start now, or why it can't: what the pickers show, by the start's own rules.
pub async fn could_start(s: &AppState, actor: &Actor, agent_id: Uuid, agent: &AgentSpec, project_id: Option<Uuid>, wanted: Option<Uuid>) -> ApiResult<Picked> {
    let picked = pick_worker(s, actor, agent_id, agent, &agent.provider, project_id, wanted).await?;
    if let Some(tool) = picked.tool {
        model_fits(s, agent, picked.worker_id, tool).await?;
    }
    if let (Some(l), "agent") = (&picked.limits, agent.kind.as_str()) {
        within_caps(&mut *s.db.acquire().await?, picked.worker_id, Some(actor.id), l).await?;
    }
    Ok(picked)
}

/// The one machine this chat can run on, when its project or the manager's account decides it, and why.
pub async fn fixed_worker(s: &AppState, agent_id: Uuid, agent: &AgentSpec, project_id: Option<Uuid>) -> ApiResult<Option<(Uuid, String, String)>> {
    let Some(p) = project_id else {
        let a: Option<(Uuid, String, String)> = sqlx::query_as("SELECT w.id, w.name, a.label FROM agents ag JOIN worker_accounts a ON a.id = ag.account_id JOIN workers w ON w.id = a.worker_id WHERE ag.id = $1").bind(agent_id).fetch_optional(&s.db).await?;
        return Ok(a.map(|(id, name, label)| (id, name, format!("Your manager runs on its {label} account there."))));
    };
    if let Some(a) = super::accounts::project_account(&s.db, p, crate::tools::Tool::of(&agent.provider).id()).await? {
        return Ok(Some((a.worker_id, a.worker_name, format!("This project's chats run on its {} account there.", a.label))));
    }
    let home: Option<(Uuid, String)> = sqlx::query_as("SELECT w.id, w.name FROM projects p JOIN workers w ON w.id = p.preferred_worker_id WHERE p.id = $1 AND p.workspace_kind <> 'git'").bind(p).fetch_optional(&s.db).await?;
    Ok(home.map(|(id, name)| (id, name, "This project's files are there.".into())))
}

/// `prefer` is the worker the person picked for their manager; for everyone else the project's worker is preferred.
#[allow(clippy::too_many_arguments)]
async fn choose_worker(
    s: &AppState,
    actor: &Actor,
    agent: &AgentSpec,
    provider: &str,
    project_id: Option<Uuid>,
    mut wanted: Option<Uuid>,
    prefer: Option<Uuid>,
) -> ApiResult<Picked> {
    let manager = agent.kind != "agent";
    let mut local_repo: Option<Vec<Uuid>> = None;
    // A project without git has its folder on one machine: it runs there or not at all.
    if let (Some(p), false) = (project_id, manager) {
        let home: Option<(String, Option<Uuid>, Option<String>)> = sqlx::query_as(
            "SELECT p.workspace_kind, p.preferred_worker_id, w.name FROM projects p LEFT JOIN workers w ON w.id = p.preferred_worker_id WHERE p.id = $1",
        )
        .bind(p)
        .fetch_optional(&s.db)
        .await?;
        if let Some((kind, worker, name)) = home.filter(|(k, _, _)| k != "git") {
            let worker = worker.ok_or_else(|| AppError::bad("Pick the machine this project's folder is on (Projects → Edit → Runs on)."))?;
            let name = name.unwrap_or_else(|| "Its machine".into());
            if wanted.is_some_and(|w| w != worker) {
                return Err(AppError::Conflict(format!("This project's {} is on {name}, so its agents run there.", if kind == "folder" { "folder" } else { "files" })));
            }
            if !s.hub.is_online(worker) {
                return Err(AppError::Conflict(format!("{name}, where this project's files are, is offline. Start its worker, then try again.")));
            }
            wanted = Some(worker);
        }
        // A repository given as a folder path is cloned from the disk of the machine it runs on: only its
        // owner's own machines, where that path was theirs to choose.
        local_repo = super::projects::local_repo_machines(&s.db, p).await?;
        if let (Some(ok), Some(w)) = (&local_repo, wanted) {
            if !ok.contains(&w) {
                return Err(AppError::Forbidden("This project's repository is a folder path on its owner's machines; its agents run only there. Pick one of them, or use a git URL.".into()));
            }
        }
    }
    if let Some(w) = wanted {
        if (!manager || agent.kind == "manager") && !s.hub.is_online(w) {
            return Err(AppError::Conflict("The chosen worker is offline. Start it, or let Scraptron pick one.".into()));
        }
    }
    let online = s.hub.online();
    if online.is_empty() {
        return Err(AppError::Conflict(if s.security.public.is_some() {
            "No worker is online. Add your machine on the Workers page (it connects to this server from anywhere) and keep it running.".into()
        } else {
            "No worker is online. The local worker starts with the server; see the Workers page.".into()
        }));
    }
    let runs_on = crate::tools::Tool::of(provider);
    let tool = runs_on.id();
    let cands: Vec<WorkerCandidate> = sqlx::query_as(
        "SELECT w.id, w.name, w.is_local, w.max_sessions,
                (SELECT count(*) FROM sessions se WHERE se.worker_id = w.id AND se.status IN ('starting', 'running')) AS active,
                (SELECT count(*) FROM sessions se WHERE se.worker_id = w.id AND se.user_id = $4 AND se.status IN ('starting', 'running')) AS mine,
                (w.tools ->> $1) IS NOT NULL AS has_tool, w.tools,
                ($6 = '' OR COALESCE(w.tools -> 'local', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('provider', $6::text, 'name', $7::text))) AS has_model,
                COALESCE(w.id = COALESCE($8::uuid, (SELECT preferred_worker_id FROM projects WHERE id = $2)), false) AS preferred,
                COALESCE(w.owner_id = $4, $5) AS owned,
                sh.access, sh.providers, sh.project_ids, sh.max_sessions AS share_max, sh.max_permission_mode, sh.allow_git, sh.allow_mcp, sh.allow_machine, sh.cap_turns, sh.cap_hours
         FROM workers w LEFT JOIN worker_shares sh ON sh.worker_id = w.id AND sh.user_id = $4
         WHERE w.id = ANY($3)",
    )
    .bind(tool)
    .bind(project_id)
    .bind(&online)
    .bind(actor.id)
    .bind(actor.admin)
    .bind(&agent.local)
    .bind(&agent.model)
    .bind(prefer)
    .fetch_all(&s.db)
    .await?;
    let cands: Vec<WorkerCandidate> = match &local_repo {
        Some(ok) => cands.into_iter().filter(|c| ok.contains(&c.id)).collect(),
        None => cands,
    };
    if manager {
        let chosen = crate::tools::Tool::parse(provider);
        let fits = |c: &WorkerCandidate| match chosen {
            Some(t) => c.tools.get(t.id()).is_some_and(serde_json::Value::is_string).then_some(t),
            None => first_tool(&c.tools),
        };
        let who = assistant_name(&agent.kind);
        let none = |place: &str| match chosen {
            Some(t) => format!("{} isn't installed {place}, so the {who} can't start. Install it, or pick another tool in the {who}'s settings.", t.name()),
            None => format!("The {who} needs Claude Code, Codex or Gemini CLI {place}. Install one of them (Claude Code is used first)."),
        };
        // Picked for this chat: there, or not at all.
        if let (Some(w), "manager") = (wanted, agent.kind.as_str()) {
            let c = cands.iter().find(|c| c.id == w && c.owned).ok_or_else(|| AppError::not_found("Worker"))?;
            let tool = fits(c).ok_or_else(|| AppError::Conflict(none(&format!("on {}", c.name))))?;
            if !c.has_model {
                return Err(AppError::Conflict(format!("{} has no {}. {}", c.name, local_label(agent), local_hint(agent))));
            }
            return Ok(Picked { worker_id: c.id, limits: None, tool: Some(tool), account: None });
        }
        // The worker picked for it (the manager's own choice; the Product Owner's and the Scrum Master's is their
        // project's), when it is one of the person's own, online, and has the tool and model: preferred, not
        // required, so otherwise it starts where it would anyway.
        if let Some((c, t)) = cands.iter().filter(|c| c.preferred && c.owned && c.has_model).find_map(|c| fits(c).map(|t| (c, t))) {
            return Ok(Picked { worker_id: c.id, limits: None, tool: Some(t), account: None });
        }
        // On this Mac it runs on the local worker. A hosted server has none: it runs on one of the person's
        // own workers (never a shared one: its tools act as them), least busy first.
        if s.security.public.is_none() {
            let c = cands.iter().find(|c| c.is_local).ok_or_else(|| AppError::Conflict(format!("The {who} runs on this machine's worker, which is offline.")))?;
            let tool = fits(c).ok_or_else(|| AppError::Conflict(none("on this machine")))?;
            if !c.has_model {
                return Err(AppError::Conflict(format!("This machine has no {}. {}", local_label(agent), local_hint(agent))));
            }
            return Ok(Picked { worker_id: c.id, limits: None, tool: Some(tool), account: None });
        }
        let mine: Vec<&WorkerCandidate> = cands.iter().filter(|c| c.owned).collect();
        if mine.is_empty() {
            return Err(AppError::Conflict(format!("The {who} runs on one of your own workers. Add your machine on the Workers page and keep it online.")));
        }
        let fit: Vec<(&WorkerCandidate, crate::tools::Tool)> = mine.into_iter().filter_map(|c| fits(c).map(|t| (c, t))).collect();
        if fit.is_empty() {
            return Err(AppError::Conflict(none("on any of your online workers")));
        }
        return fit
            .into_iter()
            .filter(|(c, _)| c.has_model)
            .min_by_key(|(c, _)| c.active)
            .map(|(c, t)| Picked { worker_id: c.id, limits: None, tool: Some(t), account: None })
            .ok_or_else(|| AppError::Conflict(format!("None of your online workers has {}. {}", local_label(agent), local_hint(agent))));
    }
    let label = runs_on.name();
    // A chosen worker: only that one, and say exactly why it can't run this.
    if let Some(w) = wanted {
        let c = cands.iter().find(|c| c.id == w).ok_or_else(|| AppError::Conflict("The chosen worker is offline.".into()))?;
        if !c.allowed(tool, project_id) {
            return Err(AppError::Forbidden(format!("You may not run {label} for this project on {}. Ask its owner, or pick another worker.", c.name)));
        }
        if !c.has_tool {
            return Err(AppError::Conflict(format!("{} has no {label} installed.", c.name)));
        }
        if !c.has_model {
            return Err(AppError::Conflict(format!("{} has no {}. {}", c.name, local_label(agent), local_hint(agent))));
        }
        if c.share_full() {
            return Err(AppError::Conflict(format!("Your share of {} allows no more sessions at once. Wait for one to finish, or stop one.", c.name)));
        }
        if c.active >= c.max_sessions as i64 {
            return Err(AppError::Conflict(format!("{} is full ({}/{} sessions). Wait, or pick another worker.", c.name, c.active, c.max_sessions)));
        }
        return Ok(c.picked());
    }
    let mine: Vec<&WorkerCandidate> = cands.iter().filter(|c| c.allowed(tool, project_id) && !c.share_full()).collect();
    if mine.is_empty() {
        return Err(AppError::Conflict(format!(
            "No online worker you may use runs {label} for this project. Use your own worker, or ask a worker's owner to share it with you (or raise your share's session limit)."
        )));
    }
    let usable: Vec<&WorkerCandidate> = mine.into_iter().filter(|c| c.has_tool).collect();
    if usable.is_empty() {
        return Err(AppError::Conflict(format!("No online worker you may use has {label} installed. See the Workers page.")));
    }
    let usable: Vec<&WorkerCandidate> = usable.into_iter().filter(|c| c.has_model).collect();
    if usable.is_empty() {
        return Err(AppError::Conflict(format!("No online worker you may use has {}. {}", local_label(agent), local_hint(agent))));
    }
    let free: Vec<&&WorkerCandidate> = usable.iter().filter(|c| c.active < c.max_sessions as i64).collect();
    if free.is_empty() {
        let names: Vec<String> = usable.iter().map(|c| format!("{} {}/{}", c.name, c.active, c.max_sessions)).collect();
        return Err(AppError::Conflict(format!(
            "All workers are busy ({}). Wait, stop a session, or raise a worker's capacity on the Workers page.",
            names.join(", ")
        )));
    }
    let best = free
        .iter()
        .find(|c| c.preferred)
        .or_else(|| free.iter().find(|c| c.is_local))
        .copied()
        .unwrap_or_else(|| {
            free.iter()
                .min_by(|a, b| (a.active as f64 / a.max_sessions as f64).total_cmp(&(b.active as f64 / b.max_sessions as f64)))
                .copied()
                .expect("free is not empty")
        });
    Ok(best.picked())
}

/// The models people can pick for `tool` on a worker: what it listed, or those of its local model server.
pub fn models_in(tools: &serde_json::Value, tool: crate::tools::Tool, local: &str) -> Vec<String> {
    let names = |v: &serde_json::Value| v.as_str().map(str::to_string);
    if !local.is_empty() {
        return tools["local"].as_array().map(|a| a.iter().filter(|m| m["provider"] == local).filter_map(|m| names(&m["name"])).collect()).unwrap_or_default();
    }
    let listed: Vec<String> = tools["models"][tool.id()].as_array().map(|a| a.iter().filter_map(names).collect()).unwrap_or_default();
    if listed.is_empty() { tool.fixed_models().unwrap_or_default().iter().map(|m| m.to_string()).collect() } else { listed }
}

pub async fn models_on(s: &AppState, worker: Uuid, tool: crate::tools::Tool, local: &str) -> Result<Vec<String>, sqlx::Error> {
    let tools: serde_json::Value = sqlx::query_scalar("SELECT tools FROM workers WHERE id = $1").bind(worker).fetch_one(&s.db).await?;
    Ok(models_in(&tools, tool, local))
}

/// An assistant whose tool Scraptron picks (`provider` empty) may be given a model of another tool: refused here,
/// rather than failing in the chat. A name nobody lists goes through, as in the agent form's "Other model".
pub async fn model_fits(s: &AppState, agent: &AgentSpec, worker: Uuid, tool: crate::tools::Tool) -> ApiResult<()> {
    let m = agent.model.as_str();
    if !agent.provider.is_empty() || m.is_empty() || !agent.local.is_empty() {
        return Ok(());
    }
    let tools: serde_json::Value = sqlx::query_scalar("SELECT tools FROM workers WHERE id = $1").bind(worker).fetch_one(&s.db).await?;
    let has = |t: crate::tools::Tool| models_in(&tools, t, "").iter().any(|x| x == m) || (t == crate::tools::Tool::Claude && m.starts_with("claude-"));
    if !has(tool) && crate::tools::Tool::ALL.iter().any(|t| *t != tool && has(*t)) {
        return Err(AppError::Conflict(format!("Your manager runs on {} there, and {m} isn't one of its models. Pick another model, or Default.", tool.name())));
    }
    Ok(())
}

/// The local model an agent runs on, as people know it: "qwen3:8b on Ollama".
fn local_label(a: &AgentSpec) -> String {
    format!("{} on {}", a.model, if a.local == "lmstudio" { "LM Studio" } else { "Ollama" })
}

/// How to get a local model onto a machine. Workers notice it within a minute.
fn local_hint(a: &AgentSpec) -> String {
    if a.local == "lmstudio" {
        "Download it in LM Studio there and start its server; the worker notices it within a minute.".into()
    } else {
        format!("Run `ollama pull {}` there (with Ollama running); the worker notices it within a minute.", a.model)
    }
}

/// May this chat's agent (still) run where it runs? What its tools may do depends on it.
pub async fn still_allowed(s: &AppState, session: &Session) -> Result<bool, sqlx::Error> {
    let (Some(user), Some(worker)) = (session.user_id, session.worker_id) else { return Ok(session.user_id.is_some()) };
    let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM agents WHERE id = $1").bind(session.agent_id).fetch_optional(&s.db).await?;
    if kind.as_deref() == Some("manager") {
        return Ok(true);
    }
    let Some(actor) = crate::auth::actor_by_id(&s.db, user).await? else { return Ok(false) };
    Ok(match access::run_access(&s.db, &actor, worker).await? {
        Some(access::WorkerAccess::Owner) => true,
        Some(access::WorkerAccess::Shared(sh)) => sh.allows(&session.provider, session.project_id),
        None => false,
    })
}

/// Makes sure there is room for one more turn, and keeps it until the transaction ends: starts on the
/// same worker wait for each other here.
async fn room(tx: &mut sqlx::PgConnection, worker: Uuid, person: Option<Uuid>, chat: Uuid, whole: bool, share: Option<i64>) -> ApiResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))").bind(worker).execute(&mut *tx).await?;
    let (all, mine, max): (i64, i64, i32) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM sessions WHERE worker_id = w.id AND id <> $2 AND status IN ('starting', 'running')),
                (SELECT count(*) FROM sessions WHERE worker_id = w.id AND id <> $2 AND user_id = $3 AND status IN ('starting', 'running')), w.max_sessions
         FROM workers w WHERE w.id = $1",
    )
    .bind(worker)
    .bind(chat)
    .bind(person)
    .fetch_one(&mut *tx)
    .await?;
    if whole && all >= max as i64 {
        return Err(AppError::Conflict(format!("All workers are busy ({all}/{max} sessions there). Wait, stop a session, or raise a worker's capacity on the Workers page.")));
    }
    if share.is_some_and(|n| mine >= n) {
        return Err(AppError::Conflict("Your share of that worker allows no more sessions at once. Wait for one to finish, or stop one.".into()));
    }
    Ok(())
}

/// What `person` used on `worker` this calendar month under their current share: turns, and hours of agent
/// time (a turn that never ended counts 12 hours at most). Turns from before the share began (an earlier
/// share that was taken away) don't count against it.
pub async fn used_this_month(db: impl sqlx::PgExecutor<'_>, worker: Uuid, person: Uuid) -> Result<(i64, f64), sqlx::Error> {
    sqlx::query_as(
        "SELECT count(*), COALESCE(sum(extract(epoch FROM (LEAST(COALESCE(ended_at, now()), started_at + interval '12 hours') - started_at))), 0)::float8 / 3600
         FROM turns WHERE worker_id = $1 AND user_id = $2
          AND started_at >= GREATEST(date_trunc('month', now()),
                (SELECT created_at FROM worker_shares WHERE worker_id = $1 AND user_id = $2))",
    )
    .bind(worker)
    .bind(person)
    .fetch_one(db)
    .await
}

/// A share's monthly caps: a new turn is refused once its person used them up there.
async fn within_caps(tx: &mut sqlx::PgConnection, worker: Uuid, person: Option<Uuid>, l: &Limits) -> ApiResult<()> {
    let Some(person) = person else { return Ok(()) };
    if l.cap_turns.is_none() && l.cap_hours.is_none() {
        return Ok(());
    }
    let (turns, hours) = used_this_month(&mut *tx, worker, person).await?;
    let over = match (l.cap_turns, l.cap_hours) {
        (Some(c), _) if turns >= c as i64 => Some(format!("{turns} of {c} turns")),
        (_, Some(c)) if hours >= c as f64 => Some(format!("{hours:.1} of {c} hours")),
        _ => None,
    };
    let Some(over) = over else { return Ok(()) };
    let (name, owner): (String, Option<String>) =
        sqlx::query_as("SELECT w.name, (SELECT name FROM users WHERE id = w.owner_id) FROM workers w WHERE w.id = $1").bind(worker).fetch_one(&mut *tx).await?;
    let next = chrono::Utc::now().date_naive().with_day(1).and_then(|d| d.checked_add_months(chrono::Months::new(1))).map(|d| d.format("%B %-d").to_string()).unwrap_or_default();
    Err(AppError::Conflict(format!(
        "You have used {over} that your share of {name} allows this month. It starts again on {next}; ask {} to raise it if you need more.",
        owner.unwrap_or_else(|| "its owner".into())
    )))
}

/// A turn begins: its row in the usage log.
async fn log_turn(tx: &mut sqlx::PgConnection, session: Uuid, turn: i64) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO turns (session_id, turn, worker_id, user_id, agent_id, project_id, provider)
         SELECT id, $2, worker_id, user_id, agent_id, project_id, provider FROM sessions WHERE id = $1
         ON CONFLICT (session_id, turn) DO NOTHING",
    )
    .bind(session)
    .bind(turn)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

/// A turn ended (or was given up): it stops counting time.
pub async fn end_turn_log(db: impl sqlx::PgExecutor<'_>, session: Uuid, turn: i64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE turns SET ended_at = now() WHERE session_id = $1 AND turn = $2 AND ended_at IS NULL").bind(session).bind(turn).execute(db).await?;
    Ok(())
}

/// After a Run was sent: access taken away, or a Stop asked for, while it was on its way counts.
async fn second_look(s: &AppState, id: Uuid, worker: Uuid) {
    let wanted: bool = sqlx::query_scalar("SELECT stop_wanted FROM sessions WHERE id = $1").bind(id).fetch_optional(&s.db).await.ok().flatten().unwrap_or(false);
    let allowed = match fetch(&s.db, id).await {
        Ok(session) => still_allowed(s, &session).await.unwrap_or(true),
        // Deleted while it was on its way.
        Err(AppError::NotFound(_)) => false,
        Err(_) => true,
    };
    if wanted || !allowed {
        let _ = sqlx::query("UPDATE sessions SET stop_wanted = true WHERE id = $1").bind(id).execute(&s.db).await;
        s.hub.send(worker, ServerMsg::Stop { session_id: id, turn: 0 });
    }
}

/// The limits for the next turn of a chat: `None` on its person's own machine, else from the share as it
/// is now. Fails when the share was revoked or no longer allows this tool, project or another session.
async fn limits(s: &AppState, session: &Session, worker_id: Uuid) -> ApiResult<Option<Limits>> {
    let actor = match session.user_id {
        Some(u) => crate::auth::actor_by_id(&s.db, u).await?,
        None => None,
    };
    let Some(actor) = actor else {
        return Err(AppError::Forbidden("The person who started this chat no longer has an account. Start a new chat with this agent.".into()));
    };
    let sh = match access::run_access(&s.db, &actor, worker_id).await? {
        Some(access::WorkerAccess::Owner) => return Ok(None),
        Some(access::WorkerAccess::Shared(sh)) if sh.allows(&session.provider, session.project_id) => sh,
        _ => return Err(AppError::Forbidden("That worker is no longer shared for running this agent on this project.".into())),
    };
    Ok(Some(Limits::of(sh)))
}

/// A chat runs on its starter's worker (or share); someone else driving it would borrow that. Others may
/// only when the worker is their own machine.
pub async fn require_driver(s: &AppState, actor: &Actor, session: &Session) -> ApiResult<()> {
    if session.user_id.is_none_or(|u| u == actor.id) {
        return Ok(());
    }
    let own = match session.worker_id {
        Some(w) => matches!(access::run_access(&s.db, actor, w).await?, Some(access::WorkerAccess::Owner)),
        None => true,
    };
    if own && session.project_id.is_some() {
        return Ok(());
    }
    let starter = session.user_name.clone().unwrap_or_else(|| "Someone else".into());
    Err(AppError::Forbidden(format!("{starter} started this chat on a worker that isn't yours. Start your own chat with this agent.")))
}

#[derive(FromRow)]
struct AgentKindRow {
    name: String,
    display_name: String,
    provider: String,
    instructions: String,
    model: String,
    permission_mode: String,
    kind: String,
    git_access: bool,
    custom_instructions: String,
    local_server: String,
    auto_tool: bool,
}

/// A project's workspace on a worker: its repository and base branch, checked before they reach a command line.
pub(crate) async fn project_workspace(s: &AppState, project_id: Uuid) -> ApiResult<WorkspaceSpec> {
    let p: ProjectRow = sqlx::query_as("SELECT name, repo_url, default_branch, workspace_kind, folder, worktrees_in_folder FROM projects WHERE id = $1")
        .bind(project_id)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| AppError::not_found("Project"))?;
    let slug = format!("{}-{}", slug(&p.name), &project_id.simple().to_string()[..8]);
    if p.workspace_kind != "git" {
        let folder = validate::folder(&p.folder)?;
        if p.workspace_kind == "folder" && folder.is_empty() {
            return Err(AppError::bad(format!("Pick the folder of {} first (Projects → Edit).", p.name)));
        }
        return Ok(WorkspaceSpec { slug, repo_url: String::new(), branch: String::new(), kind: p.workspace_kind, folder, ..Default::default() });
    }
    if p.repo_url.is_empty() {
        return Err(AppError::bad(format!("Set the repository of {} first (Projects → Edit).", p.name)));
    }
    validate::repo(&p.repo_url)?;
    validate::branch(&p.default_branch)?;
    let worktrees_in_folder = p.worktrees_in_folder && validate::is_local_path(&p.repo_url);
    Ok(WorkspaceSpec { slug, repo_url: p.repo_url, branch: p.default_branch, kind: "git".into(), folder: String::new(), worktrees_in_folder, builds_on: Vec::new() })
}

/// An agent as a worker runs it, before a chat's own choices. Its `provider` is empty when Scraptron picks the
/// tool (an assistant's).
pub async fn agent_spec(s: &AppState, agent_id: Uuid) -> ApiResult<AgentSpec> {
    let a: AgentKindRow = sqlx::query_as(
        "SELECT name, display_name, provider, instructions, model, permission_mode, kind, git_access, custom_instructions, local_server, auto_tool FROM agents WHERE id = $1",
    )
    .bind(agent_id)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(|| AppError::not_found("Agent"))?;
    // Re-check stored values before they reach a command line.
    validate::one_of(
        "Permission mode",
        &a.permission_mode,
        validate::PERMISSION_MODES,
    )?;
    validate::model(&a.model).map_err(|_| AppError::bad("The agent's model name is not valid."))?;
    // The manager and the Product Owner work with Scraptron's tools only, in a folder of their own.
    let assistant = a.kind != "agent";
    // An assistant may leave its tool to Scraptron (`pick_worker` picks it, then the chat keeps it).
    let provider = if assistant && a.auto_tool { String::new() } else { a.provider };
    let local = a.local_server;
    if !local.is_empty() && (!validate::LOCAL_SERVERS.contains(&local.as_str()) || !validate::is_local_model(&a.model)) {
        return Err(AppError::bad("The agent's local model is not set. Edit the agent and pick one."));
    }
    Ok(AgentSpec {
        name: a.name,
        display_name: a.display_name,
        provider,
        instructions: if a.custom_instructions.trim().is_empty() {
            a.instructions
        } else {
            format!("{}\n\nThe CEO's own instructions for you (they come first when they differ from the above):\n{}", a.instructions, a.custom_instructions.trim())
        },
        model: a.model,
        permission_mode: a.permission_mode,
        kind: a.kind,
        // Set per conversation by start_session / continue_session.
        pm_token: String::new(),
        git_access: a.git_access,
        local,
        // Filled in for the person running the chat (`mcp_servers::for_chat`).
        mcp: Vec::new(), skills: Vec::new(),
        // The project's account, checked when the chat's worker is chosen (`accounts::for_chat`).
        account: None,
        // Said once the worker is known (`machine::for_chat`).
        simulators: false,
        guest: false,
    })
}

/// What the worker needs to run a session: the agent and its workspace (the project, or the manager's folder).
async fn specs(s: &AppState, agent_id: Uuid, project_id: Option<Uuid>) -> ApiResult<(AgentSpec, WorkspaceSpec, String)> {
    let agent = agent_spec(s, agent_id).await?;
    let workspace = if agent.kind != "agent" {
        WorkspaceSpec { slug: format!("_{}", agent.kind), repo_url: String::new(), branch: "main".into(), ..Default::default() }
    } else {
        project_workspace(s, project_id.ok_or_else(|| AppError::bad("Pick a project."))?).await?
    };
    let provider = agent.provider.clone();
    Ok((agent, workspace, provider))
}

/// A chat's own model instead of its agent's, checked before it reaches a command line. An agent on a local
/// model server stays on that server.
pub fn use_model(agent: &mut AgentSpec, model: &str) -> ApiResult<()> {
    let m = validate::model(model)?;
    if m.is_empty() {
        return Err(AppError::bad("Pick a model, or Default."));
    }
    if !agent.local.is_empty() && !validate::is_local_model(&m) {
        return Err(AppError::bad("Pick one of the models on this machine, by its name in Ollama or LM Studio (like qwen3:8b)."));
    }
    agent.model = m;
    Ok(())
}

/// The work of the tasks this one waits for, oldest first: a task's chat starts with it merged in
/// (`worker::git::build_on`), since a task in review, or done but not merged, has it only on its branch (or,
/// from Codex, not even committed).
async fn builds_on(s: &AppState, task: Uuid) -> ApiResult<Vec<crate::protocol::BuildOn>> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT se.branch, se.worktree FROM tasks me JOIN tasks d ON d.id = ANY(me.depends_on) JOIN sessions se ON se.id = d.session_id
         WHERE me.id = $1 AND d.status IN ('review', 'done') AND se.branch <> '' ORDER BY d.completed_at NULLS LAST, d.updated_at",
    )
    .bind(task)
    .fetch_all(&s.db)
    .await?;
    Ok(rows.into_iter().filter(|(b, _)| validate::branch(b).is_ok()).map(|(branch, worktree)| crate::protocol::BuildOn { branch, worktree }).collect())
}

/// The agent's notes for this chat (its own and its project's, or the manager's for this person).
async fn memory_brief(s: &AppState, agent_id: Uuid, manager: bool, project: Option<Uuid>, user: Option<Uuid>, session: Uuid) -> Result<(String, String), sqlx::Error> {
    let notes = match (manager, project, user) {
        (true, _, Some(u)) => crate::memory::for_manager(&s.db, agent_id, u).await?,
        (false, Some(p), _) => crate::memory::for_agent(&s.db, agent_id, p).await?,
        _ => return Ok((String::new(), String::new())),
    };
    Ok(crate::memory::brief(&notes, Some(session), manager))
}

/// An open task for the brief: id, title, description, status, priority, parent's title, acceptance criteria.
type BriefRow = (Uuid, String, String, String, String, Option<String>, Vec<String>);

/// The agent's open tasks in a project, as a note for its instructions, and a digest to notice changes.
async fn task_brief(db: &sqlx::PgPool, agent_id: Uuid, project_id: Uuid) -> Result<(String, String), sqlx::Error> {
    let rows: Vec<BriefRow> = sqlx::query_as(
        "SELECT t.id, t.title, t.description, t.status, t.priority, pt.title, t.acceptance FROM tasks t LEFT JOIN tasks pt ON pt.id = t.parent_id
         WHERE t.assignee_id = $1 AND t.project_id = $2 AND t.status NOT IN ('done', 'rejected', 'backlog')
         ORDER BY CASE t.status WHEN 'running' THEN 0 WHEN 'review' THEN 1 ELSE 2 END, CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.created_at",
    )
    .bind(agent_id)
    .bind(project_id)
    .fetch_all(db)
    .await?;
    let digest = rows.iter().map(|r| format!("{}:{}:{}:{}", r.0, r.3, r.1, r.6.len())).collect::<Vec<_>>().join("|");
    if rows.is_empty() {
        return Ok(("\n\nScraptron: you have no open tasks assigned in this project right now.".into(), digest));
    }
    let mut s = String::from("\n\nScraptron: your open tasks in this project (assigned to you by the team; discuss them, plan them, or work on them when asked):");
    for (_, title, desc, status, prio, story, acceptance) in &rows {
        let d: String = desc.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(220).collect();
        let part = story.as_ref().map(|p| format!(" (part of \"{p}\")")).unwrap_or_default();
        s.push_str(&format!("\n- [{status}, {prio} priority] {title}{part}{}", if d.is_empty() { String::new() } else { format!(": {d}") }));
        if !acceptance.is_empty() {
            s.push_str(&format!("\n  Done when: {}", acceptance.join("; ")));
        }
    }
    Ok((s, digest))
}

/// A new chat.
pub struct NewChat<'a> {
    pub agent: Uuid,
    pub project: Option<Uuid>,
    pub task: Option<Uuid>,
    /// Start the task with it, if it isn't running (and, when given, has this status).
    pub claim: Option<Option<&'static str>>,
    pub prompt: &'a str,
    /// The worker (`None`: Scraptron picks).
    pub worker: Option<Uuid>,
    /// Another agent's message: how the chat shows it and what it is called.
    pub from_agent: Option<FromAgent<'a>>,
    /// Files the person attached to the first message (theirs, not sent yet).
    pub uploads: &'a [super::uploads::Upload],
    /// Scraptron starts it on its own (a review, a retrospective, issues to refine): nobody typed it.
    pub auto: bool,
    /// The model picked for this chat (`None`: the agent's own).
    pub model: Option<&'a str>,
}

pub struct FromAgent<'a> {
    pub shown: &'a str,
    pub data: serde_json::Value,
    pub title: String,
    pub hops: i32,
    /// The `agent_messages` row to answer when the turn ends.
    pub asked: Uuid,
}

impl<'a> NewChat<'a> {
    pub fn new(agent: Uuid, project: Option<Uuid>, prompt: &'a str) -> Self {
        NewChat { agent, project, task: None, claim: None, prompt, worker: None, from_agent: None, uploads: &[], auto: false, model: None }
    }
}

/// Starts an agent on its task. `from`: only while the task has that status.
pub async fn start_task(s: &AppState, actor: &Actor, id: Uuid, from: Option<&'static str>) -> ApiResult<Uuid> {
    #[derive(FromRow)]
    struct Row {
        project_id: Uuid,
        project: String,
        title: String,
        description: String,
        assignee_id: Option<Uuid>,
        worker_id: Option<Uuid>,
        planned: bool,
        acceptance: Vec<String>,
        story: Option<String>,
        story_description: Option<String>,
        story_acceptance: Option<Vec<String>>,
        handover: String,
    }
    let t: Row = sqlx::query_as(
        "SELECT t.project_id, p.name AS project, t.title, t.description, t.assignee_id, t.worker_id, t.plan_id IS NOT NULL AS planned, t.acceptance, t.handover,
                pt.title AS story, pt.description AS story_description, pt.acceptance AS story_acceptance
         FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN tasks pt ON pt.id = t.parent_id WHERE t.id = $1",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?
    .ok_or_else(|| AppError::not_found("Task"))?;
    let agent = t.assignee_id.ok_or_else(|| AppError::bad("Assign an agent first."))?;
    // A task in a plan may wait for others: it starts once they finished (or were rejected).
    let waiting: Vec<String> = sqlx::query_scalar(
        "SELECT d.title FROM tasks me JOIN tasks d ON d.id = ANY(me.depends_on) WHERE me.id = $1 AND d.status NOT IN ('review', 'done', 'rejected') ORDER BY d.created_at",
    )
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    // The project's Running column may be full: then it waits its turn like a busy worker.
    let limit: Option<i64> = sqlx::query_scalar("SELECT (wip_limits ->> 'running')::bigint FROM projects WHERE id = $1").bind(t.project_id).fetch_optional(&s.db).await?.flatten();
    if let Some(limit) = limit {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM tasks WHERE project_id = $1 AND status = 'running' AND id <> $2").bind(t.project_id).bind(id).fetch_one(&s.db).await?;
        if n >= limit {
            return Err(AppError::Conflict(format!("Running is full in {} ({n} of {limit}); it starts when one finishes.", t.project)));
        }
    }
    if !waiting.is_empty() {
        return Err(AppError::Conflict(format!("This task waits for {} to finish first; it starts on its own then.", waiting.iter().map(|t| format!("\"{t}\"")).collect::<Vec<_>>().join(", "))));
    }
    // A step of a story: the story and what it must do, so the step fits in.
    let story = match &t.story {
        Some(st) => {
            let mut x = format!("\n\nIt is part of \"{st}\".");
            if let Some(d) = t.story_description.as_deref().filter(|d| !d.trim().is_empty()) {
                x.push_str(&format!(" {}", d.trim()));
            }
            if let Some(a) = t.story_acceptance.as_ref().filter(|a| !a.is_empty()) {
                x.push_str(&format!("\nThat is done when: {}", a.join("; ")));
            }
            x
        }
        None => String::new(),
    };
    let done_when = if t.acceptance.is_empty() { String::new() } else { format!("\n\nDone when:\n{}", t.acceptance.iter().map(|a| format!("- {a}")).collect::<Vec<_>>().join("\n")) };
    // Why this chat has it: taken over from another agent, or tried again after it failed.
    let handover = if t.handover.trim().is_empty() { String::new() } else { format!("\n\nNote from the manager: {}", t.handover.trim()) };
    let brief = format!(
        "{} {}: {}\n\n{}{done_when}{story}{handover}\n\nWork here. When you are done, reply with a short summary of what you changed and anything {} check.",
        if t.planned { "Task from the CEO, approved plan for" } else { "Task for" },
        t.project,
        t.title,
        t.description,
        if t.planned { "the CEO must" } else { "to" },
    );
    start_chat(s, actor, NewChat { task: Some(id), claim: Some(from), worker: t.worker_id, ..NewChat::new(agent, Some(t.project_id), &brief) }).await
}

/// Starts a new session (a chat, a task, or a manager conversation). Returns its id.
pub async fn start_chat(s: &AppState, actor: &Actor, c: NewChat<'_>) -> ApiResult<Uuid> {
    let prompt = if c.prompt.trim().is_empty() && !c.uploads.is_empty() { "Here are some files.".to_string() } else { clean_prompt(c.prompt)? };
    let (agent_id, project_id, task_id) = (c.agent, c.project, c.task);
    if let Some(p) = project_id {
        access::require_project(&s.db, actor, p, Role::Editor).await?;
    }
    if !access::visible_agents(&s.db, actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    let mut task_title = None;
    if let Some(t) = task_id {
        let task: Option<(Uuid, String)> = sqlx::query_as("SELECT project_id, title FROM tasks WHERE id = $1").bind(t).fetch_optional(&s.db).await?;
        let (project, title) = task.ok_or_else(|| AppError::not_found("Task"))?;
        if Some(project) != project_id {
            return Err(AppError::not_found("Task"));
        }
        task_title = Some(title);
    }
    let (mut agent, mut workspace, provider) = specs(s, agent_id, project_id).await?;
    if let Some(t) = task_id {
        workspace.builds_on = builds_on(s, t).await?;
    }
    // The manager has its own chats, which belong to no project.
    if agent.kind == "manager" && project_id.is_some() {
        return Err(AppError::not_found("Agent"));
    }
    // The Product Owner and the Scrum Master work on one project.
    if matches!(agent.kind.as_str(), "product_owner" | "scrum_master") && project_id.is_none() {
        return Err(AppError::bad("Start it from a project's page."));
    }
    // Before the worker is chosen, so a local model finds a machine that has it.
    if let Some(m) = c.model {
        use_model(&mut agent, m)?;
    }
    let own_model = c.model.map(|_| (agent.model.clone(), agent.local.clone()));
    let picked = pick_worker(s, actor, agent_id, &agent, &provider, project_id, c.worker).await?;
    let worker_id = picked.worker_id;
    if let Some(tool) = picked.tool {
        model_fits(s, &agent, worker_id, tool).await?;
    }
    let provider = picked.tool.map(|t| t.id().to_string()).unwrap_or(provider);
    agent.provider = provider.clone();
    agent.account = picked.account;
    let id = Uuid::new_v4();
    // Every session's Scraptron tools act as that session (the manager's, and teammates' messages).
    agent.pm_token = s.security.pm_token_for(id);
    if agent.kind == "agent" {
        agent.mcp = super::mcp_servers::for_chat(s, agent_id, project_id, Some(actor.id)).await?;
        agent.skills = super::skills::for_chat(s, agent_id, project_id, Some(actor.id)).await?;
    }
    if let Some(l) = &picked.limits {
        l.apply(&mut agent);
    }
    super::machine::for_chat(s, &mut agent, agent_id, Some(actor.id), worker_id).await;
    let mut task_digest = None;
    if let (Some(p), false) = (project_id, agent.kind != "agent") {
        let (brief, digest) = task_brief(&s.db, agent_id, p).await?;
        agent.instructions.push_str(&brief);
        task_digest = Some(digest);
    }
    let (notes, notes_digest) = memory_brief(s, agent_id, agent.kind == "manager", project_id, Some(actor.id), id).await?;
    agent.instructions.push_str(&notes);
    let title: String = match (&c.from_agent, task_title) {
        (Some(f), _) => f.title.clone(),
        (None, Some(t)) => t,
        (None, None) => prompt.lines().next().unwrap_or("").chars().take(80).collect(),
    };
    let origin = match (c.auto, &c.from_agent, task_id) {
        (true, _, _) => "auto",
        (_, Some(_), _) => "agent",
        (_, _, Some(_)) => "task",
        _ => "person",
    };
    // The chat and its task together, before the worker hears of it: however fast the agent ends, its
    // task is linked, and two starts at once give one chat.
    let mut tx = s.db.begin().await?;
    if agent.kind == "agent" {
        room(&mut tx, worker_id, Some(actor.id), id, true, picked.limits.as_ref().map(|l| l.sessions)).await?;
        if let Some(l) = &picked.limits {
            if let Err(e) = within_caps(&mut tx, worker_id, Some(actor.id), l).await {
                crate::notify::cap_reached(s, worker_id, actor.id).await;
                return Err(e);
            }
        }
    }
    sqlx::query(
        "INSERT INTO sessions (id, agent_id, project_id, task_id, worker_id, provider, title, user_id, hops, task_digest, memory_digest, account_id, origin, model, local_server)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)",
    )
    .bind(id)
    .bind(agent_id)
    .bind(project_id)
    .bind(task_id)
    .bind(worker_id)
    .bind(&provider)
    .bind(&title)
    .bind(actor.id)
    .bind(c.from_agent.as_ref().map(|f| f.hops).unwrap_or(0))
    .bind(task_digest)
    .bind(notes_digest)
    .bind(agent.account)
    .bind(origin)
    .bind(own_model.as_ref().map(|m| &m.0))
    .bind(own_model.as_ref().map(|m| &m.1))
    .execute(&mut *tx)
    .await?;
    log_turn(&mut tx, id, 1).await?;
    if let (Some(t), Some(from)) = (task_id, c.claim) {
        let n = sqlx::query("UPDATE tasks SET status = 'running', session_id = $2, queued_by = NULL, work = NULL, review_rounds = 0, review_verdict = '', review_note = '', review_by = '', review_session_id = NULL, updated_at = now() WHERE id = $1 AND status <> 'running' AND ($3::text IS NULL OR status = $3)")
            .bind(t)
            .bind(id)
            .bind(from)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if n == 0 {
            return Err(AppError::Conflict("This task is already running.".into()));
        }
    }
    if let Some(f) = &c.from_agent {
        sqlx::query("UPDATE agent_messages SET to_session = $2, awaiting = true, turn = 1 WHERE id = $1").bind(f.asked).bind(id).execute(&mut *tx).await?;
    }
    if !c.uploads.is_empty() {
        let files: Vec<Uuid> = c.uploads.iter().map(|u| u.id).collect();
        sqlx::query("UPDATE chat_uploads SET session_id = $2, sent_at = now() WHERE id = ANY($1)").bind(&files).bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    let told = match &c.from_agent {
        Some(f) => add_message_data(s, id, "agent", f.shown, Some(f.data.clone())).await,
        None => add_message_data(s, id, "user", &prompt, super::uploads::message_data(c.uploads)).await,
    };
    if let Err(e) = told {
        interrupt(s, &[id], LOST).await;
        return Err(e.into());
    }
    let logged = crate::activity::log(
        &s.db,
        crate::activity::Entry {
            project_id,
            agent_id: Some(agent_id),
            task_id,
            kind: "session.started",
            user_id: Some(actor.id),
            message: format!(
                "{} started: {title}",
                if agent.display_name.is_empty() {
                    &agent.name
                } else {
                    &agent.display_name
                }
            ),
            detail: None,
        },
    )
    .await;
    if let Err(e) = logged {
        tracing::warn!("activity not logged: {e}");
    }
    let sent = s.hub.send(
        worker_id,
        ServerMsg::Run {
            session_id: id,
            prompt: super::uploads::with_note(&prompt, c.uploads, agent.kind != "agent"),
            agent: Box::new(agent),
            workspace,
            worktree: String::new(),
            new: true,
            turn: 1,
            uploads: c.uploads.iter().map(super::uploads::Upload::reference).collect(),
        },
    );
    emit_session(s, id).await;
    if !sent {
        interrupt(s, &[id], LOST).await;
    } else {
        second_look(s, id, worker_id).await;
    }
    Ok(id)
}

/// Said in a chat whose worker went away before it could hear of the turn, or finish it.
pub const LOST: &str = "Stopped: the connection to the worker was lost. Send a message to go on.";

/// The next turn of a chat.
pub struct Turn<'a> {
    pub prompt: &'a str,
    /// What the chat shows instead of the prompt (role, text, data).
    pub shown: Vec<(String, String, Option<serde_json::Value>)>,
    /// How many agent hand-offs led to it (0: a person started it).
    pub hops: i32,
    /// The teammate's question it answers: the reply goes back when the turn ends.
    pub asked: Option<Uuid>,
    /// Kept messages it delivers.
    pub inbox: Vec<i64>,
    /// Files the person attached, for the worker to fetch into the working folder.
    pub uploads: Vec<crate::protocol::UploadRef>,
}

/// Starts the agent's next turn.
pub async fn continue_inner(s: &AppState, id: Uuid, turn: Turn<'_>) -> ApiResult<()> {
    let prompt = turn.prompt.to_string();
    let session = fetch(&s.db, id).await?;
    let busy = || AppError::Conflict(format!("{} is still working on the last message. Wait or stop it.", session.agent_name));
    if matches!(session.status.as_str(), "starting" | "running") {
        return Err(busy());
    }
    let worker_id = session
        .worker_id
        .filter(|w| s.hub.is_online(*w))
        .ok_or_else(|| {
            AppError::Conflict("The worker that runs this session is offline.".into())
        })?;
    let (mut agent, workspace, now_on) = specs(s, session.agent_id, session.project_id).await?;
    // A chat stays on the tool it started on. Its agent's model and local server are for another tool when
    // the agent has moved on since: then the tool's own default model.
    if agent.provider != session.provider {
        if !now_on.is_empty() {
            agent.model.clear();
            agent.local.clear();
        }
        agent.provider = session.provider.clone();
    }
    // The chat's own model comes first, whatever its agent runs on by now.
    if let Some(m) = &session.model {
        agent.local = session.local_server.clone().unwrap_or_default();
        use_model(&mut agent, m)?;
    }
    let (old_tasks, old_notes): (Option<String>, Option<String>) = sqlx::query_as("SELECT task_digest, memory_digest FROM sessions WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    // Tasks changed since the agent last heard: tell it with this message (the chat shows only the prompt).
    let mut to_send = prompt.clone();
    let mut task_digest = None;
    if let (Some(p), false) = (session.project_id, agent.kind != "agent") {
        let (brief, digest) = task_brief(&s.db, session.agent_id, p).await?;
        agent.instructions.push_str(&brief);
        if old_tasks.is_some_and(|old| old != digest) {
            to_send = format!("[Scraptron update: your assigned tasks changed.{brief}]\n\n{prompt}");
        }
        task_digest = Some(digest);
    }
    // Notes someone else added or changed since this chat last heard: mention them the same way.
    let (notes, notes_digest) = memory_brief(s, session.agent_id, agent.kind == "manager", session.project_id, session.user_id, id).await?;
    agent.instructions.push_str(&notes);
    if old_notes.is_some_and(|old| old != notes_digest) {
        to_send = format!("[Scraptron update: your notes changed.{notes}]\n\n{to_send}");
    }
    agent.pm_token = s.security.pm_token_for(id);
    if let (Some(p), true) = (session.project_id, matches!(agent.kind.as_str(), "agent" | "product_owner" | "scrum_master")) {
        let now = super::accounts::for_chat(s, session.user_id, p, &session.provider, Some(worker_id)).await?;
        // Its history is in the login it started on: a project that moved to another goes on in a new chat.
        if now.as_ref().map(|a| a.id) != session.account_id {
            let tool = crate::tools::Tool::of(&session.provider).name();
            let on = now.map(|a| format!("{} on {}", a.label, a.worker_name)).unwrap_or_else(|| "its default login".into());
            return Err(AppError::Conflict(format!("This project now runs {tool} on {on}. Start a new chat for it.")));
        }
        agent.account = session.account_id;
    }
    let mut share = None;
    if agent.kind == "agent" {
        agent.mcp = super::mcp_servers::for_chat(s, session.agent_id, session.project_id, session.user_id).await?;
        agent.skills = super::skills::for_chat(s, session.agent_id, session.project_id, session.user_id).await?;
        if let Some(l) = limits(s, &session, worker_id).await? {
            l.apply(&mut agent);
            share = Some(l);
        }
        super::machine::for_chat(s, &mut agent, session.agent_id, session.user_id, worker_id).await;
    }
    // The turn is claimed in one step: of two messages at once, one starts it and the other waits.
    let mut tx = s.db.begin().await?;
    if let Some(l) = &share {
        room(&mut tx, worker_id, session.user_id, id, false, Some(l.sessions)).await?;
        if let Err(e) = within_caps(&mut tx, worker_id, session.user_id, l).await {
            if let Some(u) = session.user_id {
                crate::notify::cap_reached(s, worker_id, u).await;
            }
            return Err(e);
        }
    }
    let claimed: Option<(i64, bool)> = sqlx::query_as(
        "UPDATE sessions SET status = 'starting', error = '', asleep = false, turn = turn + 1, stop_wanted = false, cleaned_at = NULL, asks = 0, hops = $2, task_digest = COALESCE($3, task_digest), memory_digest = $4, updated_at = now()
         WHERE id = $1 AND status NOT IN ('starting', 'running') RETURNING turn, begun",
    )
    .bind(id)
    .bind(turn.hops)
    .bind(task_digest)
    .bind(notes_digest)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((number, begun)) = claimed else {
        return Err(busy());
    };
    log_turn(&mut tx, id, number).await?;
    // Work goes on in it: it comes back to the lists of those who archived it.
    let back: Vec<(Uuid, bool)> = sqlx::query_as("UPDATE session_marks SET archived_at = NULL WHERE session_id = $1 AND archived_at IS NOT NULL RETURNING user_id, pinned_at IS NOT NULL").bind(id).fetch_all(&mut *tx).await?;
    if let Some(m) = turn.asked {
        sqlx::query("UPDATE agent_messages SET to_session = $2, awaiting = true, turn = $3 WHERE id = $1").bind(m).bind(id).bind(number).execute(&mut *tx).await?;
    }
    if !turn.inbox.is_empty() {
        sqlx::query("UPDATE agent_inbox SET turn = $2 WHERE id = ANY($1)").bind(&turn.inbox).bind(number).execute(&mut *tx).await?;
    }
    // The files are the chat's, and sent, before its worker comes to fetch them.
    let files: Vec<Uuid> = turn.uploads.iter().map(|u| u.id).collect();
    if !files.is_empty() {
        sqlx::query("UPDATE chat_uploads SET session_id = $2, sent_at = now() WHERE id = ANY($1)").bind(&files).bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    for (user_id, pinned) in back {
        s.hub.emit(UiEvent::Mark { user_id, session_id: id, pinned, archived: false });
    }
    for (role, text, data) in turn.shown {
        if let Err(e) = add_message_data(s, id, &role, &text, data).await {
            interrupt(s, &[id], LOST).await;
            return Err(e.into());
        }
    }
    let sent = s.hub.send(
        worker_id,
        ServerMsg::Run {
            session_id: id,
            prompt: to_send,
            agent: Box::new(agent),
            workspace,
            worktree: session.worktree,
            new: !begun,
            turn: number,
            uploads: turn.uploads,
        },
    );
    emit_session(s, id).await;
    if !sent {
        interrupt(s, &[id], LOST).await;
    } else {
        second_look(s, id, worker_id).await;
    }
    Ok(())
}

async fn create(
    State(s): State<AppState>,
    actor: Actor,
    Json(b): Json<NewSession>,
) -> ApiResult<(StatusCode, Json<Session>)> {
    if b.worker_id.is_some() || b.model.is_some() {
        // Someone else's assistant stays "not found" (`start_chat`).
        let mine = access::visible_agents(&s.db, &actor).await?;
        let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM agents WHERE id = $1 AND id = ANY($2)").bind(b.agent_id).bind(&mine).fetch_optional(&s.db).await?;
        if let Some(k) = kind.filter(|k| matches!(k.as_str(), "product_owner" | "scrum_master")) {
            return Err(AppError::bad(format!("The {} runs where its project does, on the model in its settings. Start it without a worker or a model.", assistant_name(&k))));
        }
    }
    let files = super::uploads::waiting(&s.db, actor.id, &b.uploads).await?;
    let id = start_chat(&s, &actor, NewChat { task: b.task_id, worker: b.worker_id, model: b.model.as_deref(), uploads: &files, ..NewChat::new(b.agent_id, Some(b.project_id), &b.prompt) }).await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, id).await?)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Prompt {
    #[serde(default)]
    prompt: String,
    /// Files the person attached (`POST /api/uploads`).
    #[serde(default)]
    uploads: Vec<Uuid>,
}

async fn send(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(b): Json<Prompt>,
) -> ApiResult<Json<Session>> {
    let session = require_session(&s, &actor, id, Role::Editor).await?;
    require_driver(&s, &actor, &session).await?;
    let files = super::uploads::waiting(&s.db, actor.id, &b.uploads).await?;
    send_or_queue_files(&s, id, &b.prompt, Some(actor.id), &files).await?;
    Ok(Json(fetch(&s.db, id).await?))
}

/// Sends the waiting messages now (after a Stop or a failure, which don't send them on their own).
async fn queue_send(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Session>> {
    let session = require_session(&s, &actor, id, Role::Editor).await?;
    require_driver(&s, &actor, &session).await?;
    if !flush_queue(&s, id, None).await? {
        return Err(AppError::bad("Nothing is waiting to be sent."));
    }
    Ok(Json(fetch(&s.db, id).await?))
}

/// Takes a waiting message back.
async fn queue_remove(State(s): State<AppState>, actor: Actor, Path((id, qid)): Path<(Uuid, i64)>) -> ApiResult<StatusCode> {
    require_session(&s, &actor, id, Role::Editor).await?;
    let files: Option<Vec<Uuid>> = sqlx::query_scalar("DELETE FROM session_queue WHERE id = $1 AND session_id = $2 RETURNING upload_ids").bind(qid).bind(id).fetch_optional(&s.db).await?;
    // Its files never went anywhere: they go with it.
    if let Some(f) = files.filter(|f| !f.is_empty()) {
        sqlx::query("DELETE FROM chat_uploads WHERE id = ANY($1) AND sent_at IS NULL").bind(&f).execute(&s.db).await?;
    }
    emit_queue(&s, id).await;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn stop(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    require_session(&s, &actor, id, Role::Editor).await?;
    stop_sessions(&s, &[id]).await;
    Ok(StatusCode::ACCEPTED)
}

async fn diff(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<DiffReply>> {
    Ok(Json(diff_of(&s, &actor, id).await?))
}

/// What a chat changed: its branch since it started, or (a project without git) its folder since the last
/// turn began.
pub async fn diff_of(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<DiffReply> {
    let s = s.clone();
    let session = require_session(&s, actor, id, Role::Viewer).await?;
    if session.worktree.is_empty() {
        return Err(AppError::bad("This session has no worktree yet."));
    }
    let workspace = match session.project_id {
        Some(p) => Some(project_workspace(&s, p).await?).filter(|w| !w.is_git()),
        None => None,
    };
    let worker_id = session
        .worker_id
        .filter(|w| s.hub.is_online(*w))
        .ok_or_else(|| {
            AppError::Conflict("The worker that runs this session is offline.".into())
        })?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_diff(request_id);
    s.hub.send(
        worker_id,
        ServerMsg::GetDiff {
            request_id,
            session_id: id,
            worktree: session.worktree,
            base_commit: session.base_commit,
            workspace,
        },
    );
    match tokio::time::timeout(Duration::from_secs(30), rx).await {
        Ok(Ok(reply)) => Ok(reply),
        _ => Err(AppError::Conflict(
            "The worker did not answer in time.".into(),
        )),
    }
}

/// Where a chat's work stands in git, from its worker. `None` when it has no worktree, its worker is away or
/// doesn't answer in time, or is too old to say.
pub async fn work_state(s: &AppState, id: Uuid) -> Option<crate::protocol::WorkState> {
    let (worker_id, worktree, base_commit): (Option<Uuid>, String, String) =
        sqlx::query_as("SELECT worker_id, worktree, base_commit FROM sessions WHERE id = $1").bind(id).fetch_optional(&s.db).await.ok().flatten()?;
    let worker_id = worker_id.filter(|w| s.hub.is_online(*w))?;
    if worktree.is_empty() {
        return None;
    }
    // Commits and pushes mean nothing without git.
    let git: bool = sqlx::query_scalar("SELECT COALESCE(p.workspace_kind = 'git', true) FROM sessions se LEFT JOIN projects p ON p.id = se.project_id WHERE se.id = $1")
        .bind(id)
        .fetch_one(&s.db)
        .await
        .unwrap_or(true);
    if !git {
        return None;
    }
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_diff(request_id);
    s.hub.send(worker_id, ServerMsg::GetDiff { request_id, session_id: id, worktree, base_commit, workspace: None });
    match tokio::time::timeout(Duration::from_secs(15), rx).await {
        Ok(Ok(reply)) => reply.work,
        _ => {
            s.hub.forget_diff(request_id);
            None
        }
    }
}

// ---------- bringing a chat's work home ----------

/// A chat whose branch may be merged or proposed, and where: an editor's project chat, between turns,
/// on a worker that is online and where git may run for this person (theirs, or a share with Git allowed).
pub(super) async fn branch_target(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<(Session, Uuid, WorkspaceSpec)> {
    let session = require_session(s, actor, id, Role::Editor).await?;
    let project = session.project_id.ok_or_else(|| AppError::bad("Manager chats have no branch to merge."))?;
    if session.worktree.is_empty() || session.branch.is_empty() {
        return Err(AppError::bad("This chat has no branch yet: the agent hasn't started working in it."));
    }
    if matches!(session.status.as_str(), "starting" | "running") {
        return Err(AppError::Conflict("The agent is working in this chat. Wait until its turn ends, then try again.".into()));
    }
    let worker = session.worker_id.ok_or_else(|| AppError::bad("This chat has no worker."))?;
    let name = session.worker_name.clone().unwrap_or_else(|| "Its worker".into());
    match access::run_access(&s.db, actor, worker).await? {
        Some(access::WorkerAccess::Owner) => {}
        Some(access::WorkerAccess::Shared(sh)) if sh.allow_git => {}
        _ => {
            return Err(AppError::Forbidden(format!(
                "This uses git on {name} with its person's sign-ins. Ask them to allow Git and GitHub in your share, or ask them to do it."
            )))
        }
    }
    if !s.hub.is_online(worker) {
        return Err(AppError::Conflict(format!("{name} is offline. Start its worker, then try again.")));
    }
    let ws = project_workspace(s, project).await?;
    if !ws.is_git() {
        return Err(AppError::bad("This project doesn't use git, so there is no branch to merge or propose. Its changes are already in its folder."));
    }
    Ok((session, worker, ws))
}

/// Asks the chat's worker to do `action` with its branch.
async fn on_branch(s: &AppState, session: &Session, worker: Uuid, ws: WorkspaceSpec, action: crate::protocol::BranchAction) -> ApiResult<crate::protocol::BranchOutcome> {
    validate::branch(&session.branch)?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_branch(request_id);
    s.hub.send(
        worker,
        ServerMsg::Branch { request_id, session_id: session.id, worktree: session.worktree.clone(), branch: session.branch.clone(), workspace: ws, action },
    );
    match tokio::time::timeout(Duration::from_secs(180), rx).await {
        Ok(Ok(o)) if o.ok => Ok(o),
        Ok(Ok(o)) => Err(AppError::Conflict(o.message)),
        _ => Err(AppError::Conflict("The worker did not answer in time (an older worker version can't do this; restart it).".into())),
    }
}

#[derive(Serialize)]
pub(super) struct BranchDone {
    pub message: String,
    pub session: Session,
}

/// `POST /api/sessions/{id}/merge`: commits what the agent left uncommitted (as the person), merges the
/// chat's branch into the project's base branch (a fast-forward or a merge commit; refused on conflicts),
/// then removes its worktree if nothing would be lost. A chat whose task waits in review is that task's
/// work, so merging it accepts the task too (done, its story and issues follow).
pub(super) async fn merge(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<BranchDone>> {
    // Who may, which machine, between turns: checked before the worker is asked anything.
    branch_target(&s, &actor, id).await?;
    let task: Option<Uuid> = sqlx::query_scalar("SELECT id FROM tasks WHERE session_id = $1 AND status = 'review' ORDER BY updated_at DESC LIMIT 1")
        .bind(id)
        .fetch_optional(&s.db)
        .await?;
    let message = match task {
        Some(task) => super::review::accept_with_merge(&s, &actor, task).await?,
        None => commit_and_merge(&s, &actor, id).await?,
    };
    Ok(Json(BranchDone { message, session: fetch(&s.db, id).await? }))
}

/// Commits what the chat left uncommitted (Codex can't commit from its sandbox, and agents without git
/// access leave everything there), then merges its branch; what was done, in order.
pub async fn commit_and_merge(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let mut done = Vec::new();
    if work_state(s, id).await.is_some_and(|w| w.dirty) {
        done.push(commit_chat(s, actor, id, "").await?);
    }
    done.push(merge_chat(s, actor, id).await?);
    Ok(done.join(" "))
}

/// Merges a chat's branch into its project's base branch; what the worker said.
pub async fn merge_chat(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let s = s.clone();
    let (session, worker, ws) = branch_target(&s, actor, id).await?;
    let base = ws.branch.clone();
    let out = on_branch(&s, &session, worker, ws, crate::protocol::BranchAction::Merge).await?;
    sqlx::query("UPDATE sessions SET merged_at = now(), cleaned_at = CASE WHEN $2 THEN now() ELSE cleaned_at END, updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(out.cleaned)
        .execute(&s.db)
        .await?;
    crate::activity::log(
        &s.db,
        crate::activity::Entry {
            project_id: session.project_id,
            agent_id: Some(session.agent_id),
            task_id: session.task_id,
            kind: "session.merged",
            user_id: Some(actor.id),
            message: format!("{} merged into {base}", session.branch),
            detail: None,
        },
    )
    .await?;
    emit_session(&s, id).await;
    Ok(out.message)
}

/// `POST /api/sessions/{id}/pull-request`: pushes the chat's branch to the project's GitHub repository and
/// opens a pull request with `gh` on its worker. Only for agents with git access.
pub(super) async fn pull_request(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<BranchDone>> {
    let (session, worker, ws) = branch_target(&s, &actor, id).await?;
    let (git_access, label): (bool, String) = sqlx::query_as("SELECT git_access, COALESCE(NULLIF(display_name, ''), name) FROM agents WHERE id = $1")
        .bind(session.agent_id)
        .fetch_one(&s.db)
        .await?;
    if !git_access {
        return Err(AppError::Forbidden(format!("Turn on git access for {label} first (Agents → Edit): its work then may go to GitHub.")));
    }
    let task: Option<String> = match session.task_id {
        Some(t) => sqlx::query_scalar("SELECT title FROM tasks WHERE id = $1").bind(t).fetch_optional(&s.db).await?,
        None => None,
    };
    let title: String = task.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| if session.title.trim().is_empty() { format!("Work by {label}") } else { session.title.clone() }).chars().take(200).collect();
    let mut body = format!(
        "Work by {label} in a Scraptron chat{}, on branch `{}`.",
        task.map(|t| format!(" for the task \"{t}\"")).unwrap_or_default(),
        session.branch
    );
    // The issue its task came from closes when this is merged (projects that write back).
    if let Some(t) = session.task_id {
        if let Some(r) = super::issues::issue_of(&s.db, t).await? {
            body.push_str(&format!("\n\nCloses {r}"));
        }
    }
    let out = on_branch(&s, &session, worker, ws, crate::protocol::BranchAction::PullRequest { title, body }).await?;
    // Only an address from github.com is kept and shown as a link.
    let url = if out.url.starts_with("https://github.com/") && !out.url.chars().any(char::is_whitespace) { out.url.clone() } else { String::new() };
    sqlx::query("UPDATE sessions SET pr_url = $2, updated_at = now() WHERE id = $1").bind(id).bind(&url).execute(&s.db).await?;
    crate::activity::log(
        &s.db,
        crate::activity::Entry {
            project_id: session.project_id,
            agent_id: Some(session.agent_id),
            task_id: session.task_id,
            kind: "session.pull_request",
            user_id: Some(actor.id),
            message: format!("Pull request for {}: {}", session.branch, if url.is_empty() { &out.message } else { &url }),
            detail: None,
        },
    )
    .await?;
    emit_session(&s, id).await;
    Ok(Json(BranchDone { message: out.message, session: fetch(&s.db, id).await? }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CommitInput {
    #[serde(default)]
    message: String,
}

/// `POST /api/sessions/{id}/commit`: commits what the agent left uncommitted in the chat's worktree, as the
/// person (Codex can't commit from its sandbox, an agent without git access doesn't), so it can be merged.
async fn commit(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<CommitInput>) -> ApiResult<Json<BranchDone>> {
    let message = commit_chat(&s, &actor, id, &i.message).await?;
    Ok(Json(BranchDone { message, session: fetch(&s.db, id).await? }))
}

/// Commits a chat's uncommitted work on its branch; what the worker said. An empty `message` uses the
/// task's title (or the chat's).
pub async fn commit_chat(s: &AppState, actor: &Actor, id: Uuid, message: &str) -> ApiResult<String> {
    let (session, worker, ws) = branch_target(s, actor, id).await?;
    let message = validate::text("The commit message", message.trim(), 2000)?;
    let message = if message.is_empty() {
        let task: Option<String> = match session.task_id {
            Some(t) => sqlx::query_scalar("SELECT title FROM tasks WHERE id = $1").bind(t).fetch_optional(&s.db).await?,
            None => None,
        };
        task.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| if session.title.trim().is_empty() { "Work from a Scraptron chat".into() } else { session.title.chars().take(72).collect() })
    } else {
        message
    };
    let action = crate::protocol::BranchAction::Commit { message, name: actor.name.clone(), email: actor.email.clone() };
    let out = on_branch(s, &session, worker, ws, action).await?;
    crate::activity::log(
        &s.db,
        crate::activity::Entry {
            project_id: session.project_id,
            agent_id: Some(session.agent_id),
            task_id: session.task_id,
            kind: "session.committed",
            user_id: Some(actor.id),
            message: format!("{} committed on {}", actor.name, session.branch),
            detail: None,
        },
    )
    .await?;
    // The task's card says what is left uncommitted: no longer.
    if let Some(t) = session.task_id {
        super::manager::save_work(s, t, id, true).await;
    }
    emit_session(s, id).await;
    Ok(out.message)
}

/// `POST /api/sessions/{id}/undo`: in a project without git, puts the folder back as it was before this
/// chat's last turn. Refused when another chat worked there since, so nobody's later work is lost.
async fn undo_turn(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<BranchDone>> {
    let message = undo_last_turn(&s, &actor, id).await?;
    Ok(Json(BranchDone { message, session: fetch(&s.db, id).await? }))
}

/// Puts a folder project's files back as they were before the chat's last turn; what the worker said.
pub async fn undo_last_turn(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let s = s.clone();
    let session = require_session(&s, actor, id, Role::Editor).await?;
    let project = session.project_id.ok_or_else(|| AppError::bad("Manager chats have no files to undo."))?;
    let ws = project_workspace(&s, project).await?;
    if ws.is_git() {
        return Err(AppError::bad("This project uses git: its changes are on the chat's branch, so leave them unmerged instead."));
    }
    if matches!(session.status.as_str(), "starting" | "running") {
        return Err(AppError::Conflict("The agent is working in this chat. Wait until its turn ends, then try again.".into()));
    }
    let base = session.base_commit.clone();
    if session.worktree.is_empty() || base.is_empty() || !base.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::bad("There is no turn to undo in this chat yet."));
    }
    let worker = session.worker_id.ok_or_else(|| AppError::bad("This chat has no worker."))?;
    let name = session.worker_name.clone().unwrap_or_else(|| "Its worker".into());
    match access::run_access(&s.db, actor, worker).await? {
        Some(access::WorkerAccess::Owner) => {}
        Some(access::WorkerAccess::Shared(sh)) if sh.access == "run" => {}
        _ => return Err(AppError::Forbidden(format!("Undoing changes files on {name}. Ask its person to do it."))),
    }
    if !s.hub.is_online(worker) {
        return Err(AppError::Conflict(format!("{name} is offline. Start its worker, then try again.")));
    }
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_branch(request_id);
    s.hub.send(
        worker,
        ServerMsg::Branch { request_id, session_id: id, worktree: session.worktree.clone(), branch: String::new(), workspace: ws, action: crate::protocol::BranchAction::UndoTurn { base } },
    );
    let out = match tokio::time::timeout(Duration::from_secs(120), rx).await {
        Ok(Ok(o)) if o.ok => o,
        Ok(Ok(o)) => return Err(AppError::Conflict(o.message)),
        _ => return Err(AppError::Conflict("The worker did not answer in time (an older worker version can't do this; restart it).".into())),
    };
    let msg = add_message(&s, id, "meta", "The folder was put back as it was before the last turn.").await;
    if let Err(e) = msg {
        tracing::warn!("undo note not saved: {e}");
    }
    crate::activity::log(
        &s.db,
        crate::activity::Entry {
            project_id: Some(project),
            agent_id: Some(session.agent_id),
            task_id: session.task_id,
            kind: "session.undone",
            user_id: Some(actor.id),
            message: format!("Undid the last turn of \"{}\"", session.title),
            detail: None,
        },
    )
    .await?;
    emit_session(&s, id).await;
    Ok(out.message)
}
