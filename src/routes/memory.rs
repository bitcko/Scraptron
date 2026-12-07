//! Agent memory: people read and edit notes in the app (`/api/memory`), agents keep them with
//! their `remember` / `recall` / `forget` tools (`/api/pm/memory`, as their chat).

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, patch};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::memory::{self, Note, MAX_NOTES, NOTE_SELECT};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/memory", get(list).post(add))
        .route("/memory/{id}", patch(edit).delete(remove))
}

/// The agents' tools.
pub fn pm() -> Router<AppState> {
    Router::new()
        .route("/memory", get(pm_recall).post(pm_remember))
        .route("/memory/{id}", axum::routing::delete(pm_forget))
}

/// Where a note lives: (agent, project, person).
type Place = (Option<Uuid>, Option<Uuid>, Option<Uuid>);

async fn count(s: &AppState, (agent, project, user): Place) -> ApiResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT count(*) FROM memories WHERE agent_id IS NOT DISTINCT FROM $1 AND project_id IS NOT DISTINCT FROM $2 AND user_id IS NOT DISTINCT FROM $3",
    )
    .bind(agent)
    .bind(project)
    .bind(user)
    .fetch_one(&s.db)
    .await?)
}

async fn insert(s: &AppState, place: Place, author: &str, session: Option<Uuid>, text: &str) -> ApiResult<Note> {
    let text = memory::clean(text).map_err(AppError::bad)?;
    if count(s, place).await? >= MAX_NOTES {
        return Err(AppError::Conflict(format!("{MAX_NOTES} notes are kept here already. Forget old ones first.")));
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO memories (agent_id, project_id, user_id, author, session_id, text) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id")
        .bind(place.0)
        .bind(place.1)
        .bind(place.2)
        .bind(author)
        .bind(session)
        .bind(&text)
        .fetch_one(&s.db)
        .await?;
    fetch(s, id).await
}

async fn fetch(s: &AppState, id: Uuid) -> ApiResult<Note> {
    sqlx::query_as(&format!("{NOTE_SELECT} WHERE id = $1")).bind(id).fetch_optional(&s.db).await?.ok_or_else(|| AppError::not_found("Note"))
}

/// May `actor` read (`Viewer`) or change (`Editor`) this note? Manager notes are their person's only.
async fn require_note(s: &AppState, actor: &Actor, id: Uuid, min: Role) -> ApiResult<Note> {
    let n = fetch(s, id).await?;
    match n.project_id {
        Some(p) => {
            access::require_project(&s.db, actor, p, min).await?;
        }
        None => {
            let owner: Option<Uuid> = sqlx::query_scalar("SELECT user_id FROM memories WHERE id = $1").bind(id).fetch_one(&s.db).await?;
            if owner != Some(actor.id) {
                return Err(AppError::not_found("Note"));
            }
        }
    }
    Ok(n)
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ListQuery {
    agent_id: Option<Uuid>,
    project_id: Option<Uuid>,
    /// Your CEO Manager's notes.
    manager: bool,
}

/// `GET /api/memory`: a project's notes (shared and each agent's), one agent's (on the projects you
/// can see), both, or your manager's.
async fn list(State(s): State<AppState>, actor: Actor, Query(q): Query<ListQuery>) -> ApiResult<Json<Vec<Note>>> {
    if q.manager {
        return Ok(Json(memory::for_manager(&s.db, super::manager::manager_for(&s.db, actor.id).await?, actor.id).await?));
    }
    let projects = match q.project_id {
        Some(p) => {
            access::require_project(&s.db, &actor, p, Role::Viewer).await?;
            vec![p]
        }
        None => access::visible_projects(&s.db, &actor).await?,
    };
    if q.agent_id.is_none() && q.project_id.is_none() {
        return Err(AppError::bad("Pick an agent or a project."));
    }
    let notes = sqlx::query_as::<_, Note>(&format!(
        "{NOTE_SELECT} WHERE project_id = ANY($1) AND ($2::uuid IS NULL OR agent_id = $2 OR ($3 AND agent_id IS NULL)) ORDER BY (agent_id IS NULL) DESC, updated_at DESC LIMIT 500"
    ))
    .bind(&projects)
    .bind(q.agent_id)
    // With both: that agent's notes and the project's shared ones (what the agent sees).
    .bind(q.project_id.is_some())
    .fetch_all(&s.db)
    .await?;
    Ok(Json(notes))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddBody {
    text: String,
    #[serde(default)]
    agent_id: Option<Uuid>,
    #[serde(default)]
    project_id: Option<Uuid>,
    #[serde(default)]
    manager: bool,
}

/// `POST /api/memory`: you add a note (for an agent on a project, the project's agents, or your manager).
async fn add(State(s): State<AppState>, actor: Actor, Json(b): Json<AddBody>) -> ApiResult<(StatusCode, Json<Note>)> {
    let place = if b.manager {
        (Some(super::manager::manager_for(&s.db, actor.id).await?), None, Some(actor.id))
    } else {
        let p = b.project_id.ok_or_else(|| AppError::bad("Pick a project for the note."))?;
        access::require_project(&s.db, &actor, p, Role::Editor).await?;
        if let Some(a) = b.agent_id {
            if !access::visible_agents(&s.db, &actor).await?.contains(&a) {
                return Err(AppError::not_found("Agent"));
            }
        }
        (b.agent_id, Some(p), None)
    };
    Ok((StatusCode::CREATED, Json(insert(&s, place, &actor.name, None, &b.text).await?)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EditBody {
    text: String,
}

async fn edit(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<EditBody>) -> ApiResult<Json<Note>> {
    require_note(&s, &actor, id, Role::Editor).await?;
    let text = memory::clean(&b.text).map_err(AppError::bad)?;
    sqlx::query("UPDATE memories SET text = $2, author = $3, session_id = NULL, updated_at = now() WHERE id = $1").bind(id).bind(&text).bind(&actor.name).execute(&s.db).await?;
    Ok(Json(fetch(&s, id).await?))
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    require_note(&s, &actor, id, Role::Editor).await?;
    sqlx::query("DELETE FROM memories WHERE id = $1").bind(id).execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---- The agents' own tools ----

/// The calling chat: its agent (and name), project, person, and whether it is the manager.
struct Caller {
    session: Uuid,
    agent: Uuid,
    name: String,
    project: Option<Uuid>,
    actor: Actor,
    manager: bool,
}

async fn caller(s: &AppState, pm: PmSession) -> ApiResult<Caller> {
    let sess = super::sessions::fetch(&s.db, pm.0).await?;
    let user = sess.user_id.ok_or_else(|| AppError::Forbidden("This conversation has no owner.".into()))?;
    let actor = crate::auth::actor_by_id(&s.db, user).await?.ok_or_else(|| AppError::Forbidden("Its owner's account is gone.".into()))?;
    let (name, kind): (String, String) = sqlx::query_as("SELECT COALESCE(NULLIF(display_name, ''), name), kind FROM agents WHERE id = $1").bind(sess.agent_id).fetch_one(&s.db).await?;
    Ok(Caller { session: pm.0, agent: sess.agent_id, name, project: sess.project_id, actor, manager: kind == "manager" })
}

/// A project the manager's person may edit, by name.
async fn project_named(s: &AppState, actor: &Actor, name: &str) -> ApiResult<Uuid> {
    let roles = access::project_roles(&s.db, actor).await?;
    let ids: Vec<Uuid> = roles.iter().filter(|(_, r)| **r >= Role::Editor).map(|(id, _)| *id).collect();
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM projects WHERE (id::text = $1 OR lower(name) = lower($1)) AND id = ANY($2)")
        .bind(name.trim())
        .bind(&ids)
        .fetch_optional(&s.db)
        .await?;
    id.ok_or_else(|| AppError::bad(format!("No project called {name:?} that you can write notes for. Use a name from get_company.")))
}

fn listing(notes: &[Note]) -> Value {
    json!(notes
        .iter()
        .map(|n| json!({ "id": memory::short(n.id), "note": n.text, "scope": n.scope, "by": n.author, "updated": n.updated_at }))
        .collect::<Vec<_>>())
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RecallQuery {
    project: String,
}

/// `recall`: an agent's notes and its project's; the manager's own (or a project's shared ones).
async fn pm_recall(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Query(q): Query<RecallQuery>) -> ApiResult<Json<Value>> {
    let c = caller(&s, pm).await?;
    let notes = if c.manager {
        if q.project.trim().is_empty() {
            memory::for_manager(&s.db, c.agent, c.actor.id).await?
        } else {
            let p = project_named(&s, &c.actor, &q.project).await?;
            sqlx::query_as(&format!("{NOTE_SELECT} WHERE project_id = $1 ORDER BY (agent_id IS NULL) DESC, updated_at DESC LIMIT 200")).bind(p).fetch_all(&s.db).await?
        }
    } else {
        let p = c.project.ok_or_else(|| AppError::bad("This chat has no project, so it has no notes."))?;
        memory::for_agent(&s.db, c.agent, p).await?
    };
    Ok(Json(json!({ "notes": listing(&notes) })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RememberBody {
    note: String,
    /// An agent: share it with every agent on the project.
    #[serde(default)]
    shared: bool,
    /// The manager: a shared note on this project (else the manager's own).
    #[serde(default)]
    project: String,
}

/// `remember`: keep a note for later chats.
async fn pm_remember(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<RememberBody>) -> ApiResult<Json<Value>> {
    let c = caller(&s, pm).await?;
    let place = if c.manager {
        if b.project.trim().is_empty() {
            (Some(c.agent), None, Some(c.actor.id))
        } else {
            (None, Some(project_named(&s, &c.actor, &b.project).await?), None)
        }
    } else {
        let p = c.project.ok_or_else(|| AppError::bad("This chat has no project to keep notes for."))?;
        (if b.shared { None } else { Some(c.agent) }, Some(p), None)
    };
    let n = insert(&s, place, &c.name, Some(c.session), &b.note).await?;
    let whose = match n.scope.as_str() {
        "project" => "shared with every agent on the project",
        "manager" => "kept for your next chats with this CEO",
        _ => "kept for your next chats on this project",
    };
    Ok(Json(json!({ "saved": memory::short(n.id), "note": format!("Saved ({whose}).") })))
}

/// `forget`: remove an outdated note, by the id `recall` shows (its first 8 characters are enough).
async fn pm_forget(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let c = caller(&s, pm).await?;
    let prefix = id.trim().to_lowercase();
    if prefix.len() < 8 || !prefix.chars().all(|ch| ch.is_ascii_hexdigit() || ch == '-') {
        return Err(AppError::bad("Use a note id from recall (at least its first 8 characters)."));
    }
    let candidates: Vec<Note> = if c.manager {
        let projects: Vec<Uuid> = access::project_roles(&s.db, &c.actor).await?.into_iter().filter(|(_, r)| *r >= Role::Editor).map(|(id, _)| id).collect();
        sqlx::query_as(&format!(
            "{NOTE_SELECT} WHERE id::text LIKE $1 || '%' AND ((agent_id = $2 AND project_id IS NULL AND user_id = $3) OR (agent_id IS NULL AND project_id = ANY($4)))"
        ))
        .bind(&prefix)
        .bind(c.agent)
        .bind(c.actor.id)
        .bind(&projects)
        .fetch_all(&s.db)
        .await?
    } else {
        let p = c.project.ok_or_else(|| AppError::bad("This chat has no project, so it has no notes."))?;
        sqlx::query_as(&format!("{NOTE_SELECT} WHERE id::text LIKE $1 || '%' AND project_id = $2 AND (agent_id = $3 OR agent_id IS NULL)"))
            .bind(&prefix)
            .bind(p)
            .bind(c.agent)
            .fetch_all(&s.db)
            .await?
    };
    match candidates.as_slice() {
        [n] => {
            sqlx::query("DELETE FROM memories WHERE id = $1").bind(n.id).execute(&s.db).await?;
            Ok(Json(json!({ "forgot": n.text })))
        }
        [] => Err(AppError::bad("No note of yours (or your project's) has that id. Use recall.")),
        _ => Err(AppError::bad("Several notes start with that; give more of the id.")),
    }
}
