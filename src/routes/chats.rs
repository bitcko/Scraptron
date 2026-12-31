//! Chats as people find and arrange them: the history (paged, searched), their own pins and archive, and a
//! chat's name. Starting and continuing a chat is in `sessions.rs`.

use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::sessions::{self, Session, SESSION_SELECT};
use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::hub::UiEvent;
use crate::protocol::CHANGE_MODEL;
use crate::state::AppState;
use crate::tools::Tool;
use crate::validate;

/// Who can begin a chat (`sessions.origin`).
const ORIGINS: &[&str] = &["person", "task", "agent", "auto"];
const STATUSES: &[&str] = &["starting", "running", "idle", "stopped", "failed"];
const PAGE: i64 = 60;
const MAX_PAGE: i64 = 200;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryFilter {
    /// Only the caller's own.
    #[serde(default)]
    mine: bool,
    /// One or more of `ORIGINS`, with commas between.
    origin: Option<String>,
    agent_id: Option<Uuid>,
    project_id: Option<Uuid>,
    worker_id: Option<Uuid>,
    /// Whose chats.
    user_id: Option<Uuid>,
    /// One or more statuses, with commas between.
    status: Option<String>,
    /// The archived ones instead of the others.
    #[serde(default)]
    archived: bool,
    /// Only the pinned ones.
    #[serde(default)]
    pinned: bool,
    /// Part of a title, an agent's or a project's name.
    #[serde(default)]
    q: String,
    /// `next` of the page before.
    before: Option<String>,
    limit: Option<i64>,
}

#[derive(Serialize)]
struct Chat {
    #[serde(flatten)]
    session: Session,
    pinned: bool,
    archived: bool,
}

#[derive(Serialize)]
pub struct HistoryPage {
    items: Vec<Chat>,
    /// For `before`; none on the last page.
    next: Option<String>,
}

/// A comma-separated filter whose words are all in `allowed`.
fn words(field: &str, value: Option<&str>, allowed: &[&str]) -> ApiResult<Option<Vec<String>>> {
    let Some(v) = value else { return Ok(None) };
    v.split(',').map(|w| validate::one_of(field, w.trim(), allowed).map(|w| w.to_string())).collect::<Result<Vec<_>, _>>().map(Some)
}

/// Where a page ended: when its last chat was last used, and the chat. The values themselves, so a chat that
/// moves up meanwhile doesn't shift the pages after it.
fn cursor(at: DateTime<Utc>, id: Uuid) -> String {
    format!("{}_{id}", at.timestamp_micros())
}

fn parse_cursor(c: &str) -> Option<(DateTime<Utc>, Uuid)> {
    let (at, id) = c.split_once('_')?;
    Some((DateTime::from_timestamp_micros(at.parse().ok()?)?, id.parse().ok()?))
}

/// `%text%` for ILIKE, with the text's own signs taken literally.
fn contains(q: &str) -> String {
    format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
}

/// `GET /api/sessions/history`: the chats the caller may see, the last used first.
pub async fn history(State(s): State<AppState>, actor: Actor, Query(f): Query<HistoryFilter>) -> ApiResult<Json<HistoryPage>> {
    #[derive(FromRow)]
    struct Hit {
        id: Uuid,
        updated_at: DateTime<Utc>,
        pinned: bool,
        archived: bool,
    }
    let origins = words("Origin", f.origin.as_deref(), ORIGINS)?;
    let statuses = words("Status", f.status.as_deref(), STATUSES)?;
    let before = match f.before.as_deref() {
        Some(b) => Some(parse_cursor(b).ok_or_else(|| AppError::bad("That page isn't there. Load the list again."))?),
        None => None,
    };
    let q = validate::text("Search", &f.q, 200)?;
    let limit = f.limit.unwrap_or(PAGE).clamp(1, MAX_PAGE);
    let mut hits: Vec<Hit> = sqlx::query_as(
        "SELECT s.id, s.updated_at, m.pinned_at IS NOT NULL AS pinned, m.archived_at IS NOT NULL AS archived
         FROM sessions s JOIN agents a ON a.id = s.agent_id LEFT JOIN projects p ON p.id = s.project_id
         LEFT JOIN session_marks m ON m.session_id = s.id AND m.user_id = $1
         WHERE (s.project_id = ANY($2) OR (s.project_id IS NULL AND s.user_id = $1))
           AND (NOT $3 OR s.user_id = $1)
           AND ($4::text[] IS NULL OR s.origin = ANY($4))
           AND ($5::uuid IS NULL OR s.agent_id = $5) AND ($6::uuid IS NULL OR s.project_id = $6) AND ($7::uuid IS NULL OR s.worker_id = $7)
           AND ($8::text[] IS NULL OR s.status = ANY($8))
           AND (m.archived_at IS NOT NULL) = $9 AND (NOT $10 OR m.pinned_at IS NOT NULL)
           AND ($11 = '' OR s.title ILIKE $12 OR a.name ILIKE $12 OR a.display_name ILIKE $12 OR p.name ILIKE $12)
           AND ($13::timestamptz IS NULL OR (s.updated_at, s.id) < ($13, $14::uuid))
           AND ($16::uuid IS NULL OR s.user_id = $16)
         ORDER BY s.updated_at DESC, s.id DESC LIMIT $15",
    )
    .bind(actor.id)
    .bind(access::visible_projects(&s.db, &actor).await?)
    .bind(f.mine)
    .bind(origins)
    .bind(f.agent_id)
    .bind(f.project_id)
    .bind(f.worker_id)
    .bind(statuses)
    .bind(f.archived)
    .bind(f.pinned)
    .bind(&q)
    .bind(contains(&q))
    .bind(before.map(|b| b.0))
    .bind(before.map(|b| b.1))
    // One more than shown: is there another page?
    .bind(limit + 1)
    .bind(f.user_id)
    .fetch_all(&s.db)
    .await?;
    let more = hits.len() as i64 > limit;
    hits.truncate(limit as usize);
    let next = hits.last().filter(|_| more).map(|h| cursor(h.updated_at, h.id));
    let ids: Vec<Uuid> = hits.iter().map(|h| h.id).collect();
    let mut rows: std::collections::HashMap<Uuid, Session> =
        sqlx::query_as::<_, Session>(&format!("{SESSION_SELECT} WHERE s.id = ANY($1)")).bind(&ids).fetch_all(&s.db).await?.into_iter().map(|x| (x.id, x)).collect();
    let items = hits.into_iter().filter_map(|h| rows.remove(&h.id).map(|session| Chat { session, pinned: h.pinned, archived: h.archived })).collect();
    Ok(Json(HistoryPage { items, next }))
}

#[derive(Deserialize)]
pub struct FiltersQuery {
    project_id: Uuid,
}

#[derive(Serialize, FromRow)]
pub struct Named {
    id: Uuid,
    name: String,
}

#[derive(Serialize)]
pub struct Filters {
    agents: Vec<Named>,
    people: Vec<Named>,
    workers: Vec<Named>,
}

/// `GET /api/sessions/filters?project_id=`: the agents, people and workers a project's chats have, so a filter
/// offers only what finds something (a teammate's agent or machine isn't in the caller's own lists).
pub async fn filters(State(s): State<AppState>, actor: Actor, Query(f): Query<FiltersQuery>) -> ApiResult<Json<Filters>> {
    access::require_project(&s.db, &actor, f.project_id, Role::Viewer).await?;
    let named = |sql: &'static str| sqlx::query_as::<_, Named>(sql).bind(f.project_id).fetch_all(&s.db);
    Ok(Json(Filters {
        agents: named(
            "SELECT a.id, COALESCE(NULLIF(a.display_name, ''), a.name) AS name FROM agents a
             WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.agent_id = a.id AND s.project_id = $1) ORDER BY lower(COALESCE(NULLIF(a.display_name, ''), a.name)), a.id",
        )
        .await?,
        people: named(
            "SELECT u.id, u.name FROM users u
             WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id AND s.project_id = $1) ORDER BY lower(u.name), u.id",
        )
        .await?,
        workers: named(
            "SELECT w.id, w.name FROM workers w
             WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.worker_id = w.id AND s.project_id = $1) ORDER BY lower(w.name), w.id",
        )
        .await?,
    }))
}

/// Has this person pinned and archived this chat?
pub async fn marks(db: &sqlx::PgPool, session: Uuid, user: Uuid) -> Result<(bool, bool), sqlx::Error> {
    Ok(sqlx::query_as("SELECT pinned_at IS NOT NULL, archived_at IS NOT NULL FROM session_marks WHERE session_id = $1 AND user_id = $2")
        .bind(session)
        .bind(user)
        .fetch_optional(db)
        .await?
        .unwrap_or_default())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarkBody {
    pinned: Option<bool>,
    archived: Option<bool>,
}

#[derive(Serialize)]
pub struct Marks {
    pinned: bool,
    archived: bool,
}

/// `PUT /api/sessions/{id}/mark`: the caller's own pin and archive. Seeing the chat is enough.
pub async fn mark(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<MarkBody>) -> ApiResult<Json<Marks>> {
    sessions::require_session(&s, &actor, id, Role::Viewer).await?;
    let (pinned, archived): (bool, bool) = sqlx::query_as(
        "INSERT INTO session_marks AS m (session_id, user_id, pinned_at, archived_at)
         VALUES ($1, $2, CASE WHEN $3::bool THEN now() END, CASE WHEN $4::bool THEN now() END)
         ON CONFLICT (session_id, user_id) DO UPDATE SET
             pinned_at = CASE WHEN $3 IS NULL THEN m.pinned_at WHEN $3 THEN COALESCE(m.pinned_at, now()) END,
             archived_at = CASE WHEN $4 IS NULL THEN m.archived_at WHEN $4 THEN COALESCE(m.archived_at, now()) END
         RETURNING pinned_at IS NOT NULL, archived_at IS NOT NULL",
    )
    .bind(id)
    .bind(actor.id)
    .bind(b.pinned)
    .bind(b.archived)
    .fetch_one(&s.db)
    .await?;
    s.hub.emit(UiEvent::Mark { user_id: actor.id, session_id: id, pinned, archived });
    Ok(Json(Marks { pinned, archived }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateBody {
    title: Option<String>,
    /// `null`: back to the agent's own.
    #[serde(default, deserialize_with = "crate::models::present")]
    model: Option<Option<String>>,
}

/// `PATCH /api/sessions/{id}`: a chat's name, for everyone who sees it, and the model it
/// goes on with from the next message. For those who may write in it.
pub async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<UpdateBody>) -> ApiResult<Json<Session>> {
    let session = sessions::require_session(&s, &actor, id, Role::Editor).await?;
    sessions::require_driver(&s, &actor, &session).await?;
    let title = b.title.as_deref().map(|t| validate::text("Name", &sessions::plain(t), 80)).transpose()?;
    if title.as_deref() == Some("") {
        return Err(AppError::bad("Give the chat a name."));
    }
    let model = match &b.model {
        Some(m) => Some(own_model(&s, &session, m.as_deref()).await?),
        None => None,
    };
    if title.is_some() || model.is_some() {
        let (set, model) = (model.is_some(), model.flatten());
        // `updated_at` stays: a new name isn't news, and shouldn't move the chat up the list.
        sqlx::query("UPDATE sessions SET title = COALESCE($2, title), model = CASE WHEN $3 THEN $4 ELSE model END, local_server = CASE WHEN $3 THEN $5 ELSE local_server END WHERE id = $1")
            .bind(id)
            .bind(title)
            .bind(set)
            .bind(model.as_ref().map(|m| &m.0))
            .bind(model.as_ref().map(|m| &m.1))
            .execute(&s.db)
            .await?;
        sessions::emit_session(&s, id).await;
    }
    Ok(Json(sessions::fetch(&s.db, id).await?))
}

/// Why this chat's model can't be changed, or `None`.
pub async fn model_lock(db: &sqlx::PgPool, session: &Session) -> Result<Option<String>, sqlx::Error> {
    let (kind, can): (String, Option<Vec<String>>) =
        sqlx::query_as("SELECT a.kind, w.can FROM agents a LEFT JOIN workers w ON w.id = $2 WHERE a.id = $1").bind(session.agent_id).bind(session.worker_id).fetch_one(db).await?;
    Ok(match (kind.as_str(), Tool::of(&session.provider)) {
        ("product_owner" | "scrum_master", _) => Some("It runs on the model in its settings.".into()),
        // An older worker resumes a Codex chat on the model it had.
        (_, Tool::Codex) if !can.unwrap_or_default().iter().any(|c| c == CHANGE_MODEL) => Some("Update this worker to change the model.".into()),
        (_, Tool::Claude | Tool::Codex | Tool::Gemini | Tool::Antigravity) => None,
    })
}

/// The model and model server a chat goes on with after a change to `model` (`None`: the agent's own). It stays
/// on its tool, and on its model server or its tool's account.
async fn own_model(s: &AppState, session: &Session, model: Option<&str>) -> ApiResult<Option<(String, String)>> {
    if let Some(why) = model_lock(&s.db, session).await? {
        return Err(AppError::Conflict(why));
    }
    let mut agent = sessions::agent_spec(s, session.agent_id).await?;
    // Moved to another tool, the agent's model server isn't this chat's.
    let agents = if agent.provider.is_empty() || agent.provider == session.provider { agent.local.clone() } else { String::new() };
    let now = session.local_server.clone().unwrap_or_else(|| agents.clone());
    let Some(m) = model else {
        if now != agents {
            return Err(AppError::Conflict("This agent has moved between local and cloud models since. Pick a model for this chat. Start a new chat to use the agent's own.".into()));
        }
        return Ok(None);
    };
    agent.local = now.clone();
    sessions::use_model(&mut agent, m)?;
    if let Some(w) = session.worker_id {
        sessions::model_fits(s, &agent, w, Tool::of(&session.provider)).await?;
    }
    if let (false, Some(w)) = (now.is_empty(), session.worker_id) {
        if !sessions::models_on(s, w, Tool::of(&session.provider), &now).await?.contains(&agent.model) {
            return Err(AppError::Conflict(format!("{} has no model called {} there. Pick one of its models.", if now == "lmstudio" { "LM Studio" } else { "Ollama" }, agent.model)));
        }
    }
    Ok(Some((agent.model, now)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OptionsFilter {
    agent_id: Uuid,
    project_id: Option<Uuid>,
    /// The model picked so far: only some machines have a local one.
    model: Option<String>,
}

/// Can it start there now, and if not, why.
#[derive(Clone, Serialize)]
struct Can {
    ok: bool,
    why: String,
}

#[derive(Serialize)]
struct WorkerOption {
    id: Uuid,
    name: String,
    online: bool,
    #[serde(flatten)]
    can: Can,
    /// The tool it would run on there; empty when there is none.
    tool: String,
    models: Vec<String>,
}

#[derive(Serialize)]
struct FixedWorker {
    worker_id: Uuid,
    worker_name: String,
    why: String,
}

#[derive(Serialize)]
pub struct Options {
    /// The agent's own model, or the name its tool's default goes by; empty when that isn't known yet.
    default_model: String,
    /// The agent's local model server, or empty.
    local: String,
    /// Scraptron picks the worker.
    any: Can,
    /// The project or the manager's account decides the machine.
    fixed: Option<FixedWorker>,
    workers: Vec<WorkerOption>,
}

/// A refusal a person can act on becomes what the picker says; anything else is an error.
fn answer<T>(r: ApiResult<T>) -> ApiResult<(Can, Option<T>)> {
    match r {
        Ok(v) => Ok((Can { ok: true, why: String::new() }, Some(v))),
        Err(AppError::BadRequest(why) | AppError::Conflict(why) | AppError::Forbidden(why) | AppError::NotFound(why)) => Ok((Can { ok: false, why }, None)),
        Err(e) => Err(e),
    }
}

/// `GET /api/sessions/options`: where a new chat with this agent can run, and on which models. It asks the same
/// function the start does, so the pickers never offer what the start refuses.
pub async fn options(State(s): State<AppState>, actor: Actor, Query(f): Query<OptionsFilter>) -> ApiResult<Json<Options>> {
    if let Some(p) = f.project_id {
        access::require_project(&s.db, &actor, p, Role::Editor).await?;
    }
    if !access::visible_agents(&s.db, &actor).await?.contains(&f.agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    let mut agent = sessions::agent_spec(&s, f.agent_id).await?;
    let manager = match (agent.kind.as_str(), f.project_id) {
        ("manager", None) => true,
        ("manager", Some(_)) => return Err(AppError::not_found("Agent")),
        ("agent", Some(_)) => false,
        ("agent", None) => return Err(AppError::bad("Pick a project.")),
        _ => return Err(AppError::bad("It runs where its project does, on the model in its settings.")),
    };
    let default_model = if agent.model.is_empty() {
        sqlx::query_scalar(&format!("SELECT x.default_model FROM ({}) x WHERE x.id = $1", crate::models::AGENT_SELECT)).bind(f.agent_id).fetch_one(&s.db).await?
    } else {
        agent.model.clone()
    };
    if let Some(m) = f.model.as_deref().filter(|m| !m.trim().is_empty()) {
        sessions::use_model(&mut agent, m)?;
    }
    // A project with nowhere to work can start nothing.
    let place = match f.project_id {
        Some(p) => answer(sessions::project_workspace(&s, p).await)?.0,
        None => Can { ok: true, why: String::new() },
    };
    let rows: Vec<(Uuid, String, serde_json::Value)> = sqlx::query_as(
        "SELECT w.id, w.name, w.tools FROM workers w LEFT JOIN worker_shares sh ON sh.worker_id = w.id AND sh.user_id = $1
         WHERE COALESCE(w.owner_id = $1, $2) OR (NOT $3 AND sh.access = 'run') ORDER BY w.name, w.id",
    )
    .bind(actor.id)
    .bind(actor.admin)
    .bind(manager)
    .fetch_all(&s.db)
    .await?;
    let mut workers = Vec::with_capacity(rows.len());
    for (id, name, tools) in rows {
        let can = if place.ok { answer(sessions::could_start(&s, &actor, f.agent_id, &agent, f.project_id, Some(id)).await)?.0 } else { place.clone() };
        let tool = if agent.provider.is_empty() { sessions::first_tool(&tools) } else { Some(Tool::of(&agent.provider)) };
        let models = tool.map(|t| sessions::models_in(&tools, t, &agent.local)).unwrap_or_default();
        workers.push(WorkerOption { id, name, online: s.hub.is_online(id), can, tool: tool.map(|t| t.id().to_string()).unwrap_or_default(), models });
    }
    let any = if place.ok { answer(sessions::could_start(&s, &actor, f.agent_id, &agent, f.project_id, None).await)?.0 } else { place };
    let fixed = sessions::fixed_worker(&s, f.agent_id, &agent, f.project_id).await?.map(|(worker_id, worker_name, why)| FixedWorker { worker_id, worker_name, why });
    Ok(Json(Options { default_model, local: agent.local, any, fixed, workers }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_comes_back_as_it_was() {
        let (at, id) = (DateTime::from_timestamp_micros(1_798_450_513_123_456).unwrap(), Uuid::new_v4());
        assert_eq!(parse_cursor(&cursor(at, id)), Some((at, id)));
        for bad in ["", "_", "12", "x_y", "99999999999999999999_00000000-0000-0000-0000-000000000000"] {
            assert_eq!(parse_cursor(bad), None, "{bad}");
        }
    }
}
