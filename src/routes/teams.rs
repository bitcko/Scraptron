use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use axum::{Json, Router};
use uuid::Uuid;

use crate::access::{self, Actor};
use crate::activity::{self, Entry};
use crate::error::{ApiResult, AppError};
use crate::models::{Team, TeamInput, TEAM_SELECT};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(one).patch(update).delete(remove))
        .route(
            "/{id}/members/{agent_id}",
            put(add_member_route).delete(remove_member_route),
        )
        .route("/{id}/people", get(people).put(add_person))
        .route("/{id}/people/{user_id}", patch(set_person).delete(remove_person))
}

async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Team> {
    sqlx::query_as::<_, Team>(&format!("{TEAM_SELECT} WHERE tm.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::not_found("Team"))
}

/// Hides the ids of projects and agents the person can't see.
async fn trim(db: &sqlx::PgPool, actor: &Actor, mut rows: Vec<Team>) -> ApiResult<Vec<Team>> {
    let projects = access::visible_projects(db, actor).await?;
    let agents = access::visible_agents(db, actor).await?;
    for t in &mut rows {
        t.project_ids.retain(|p| projects.contains(p));
        t.member_ids.retain(|a| agents.contains(a));
        if let Some(m) = t.member_roles.as_object_mut() {
            m.retain(|k, _| k.parse::<Uuid>().is_ok_and(|id| agents.contains(&id)));
        }
    }
    Ok(rows)
}

/// The team, if `actor` can see it; with `edit`, only if it is theirs.
async fn fetch_for(db: &sqlx::PgPool, actor: &Actor, id: Uuid, edit: bool) -> ApiResult<Team> {
    if !access::visible_teams(db, actor).await?.contains(&id) {
        return Err(AppError::not_found("Team"));
    }
    let t = fetch(db, id).await?;
    if edit && !actor.is(t.owner_id) {
        return Err(AppError::Forbidden("Only the team's owner can change it.".into()));
    }
    Ok(trim(db, actor, vec![t]).await?.remove(0))
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Team>>> {
    let ids = access::visible_teams(&s.db, &actor).await?;
    let rows = sqlx::query_as::<_, Team>(&format!("{TEAM_SELECT} WHERE tm.id = ANY($1) ORDER BY tm.created_at"))
        .bind(&ids)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(trim(&s.db, &actor, rows).await?))
}

async fn one(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Team>> {
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn create(
    State(s): State<AppState>,
    actor: Actor,
    Json(i): Json<TeamInput>,
) -> ApiResult<(StatusCode, Json<Team>)> {
    let mut tx = s.db.begin().await?;
    let id = create_team(&mut tx, &actor, &i).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, id).await?)))
}

async fn update(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(i): Json<TeamInput>,
) -> ApiResult<Json<Team>> {
    editable(&s.db, &actor, id).await?;
    let mut tx = s.db.begin().await?;
    update_team(&mut tx, &actor, id, &i).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    editable(&s.db, &actor, id).await?;
    let mut tx = s.db.begin().await?;
    delete_team(&mut tx, &actor, id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----- shared with the CEO Manager's tools (`routes/manager_org.rs`) -----

/// The team, if it is `actor`'s own to change ("not found" when they can't see it).
pub async fn editable(db: &sqlx::PgPool, actor: &Actor, id: Uuid) -> ApiResult<Team> {
    fetch_for(db, actor, id, true).await
}

/// Whether `owner` already has a team called `name` (any case), other than `except`.
pub async fn name_taken(db: &mut sqlx::PgConnection, owner: Uuid, name: &str, except: Option<Uuid>) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM teams WHERE owner_id = $1 AND lower(name) = lower($2) AND id IS DISTINCT FROM $3)")
        .bind(owner)
        .bind(name)
        .bind(except)
        .fetch_one(db)
        .await
}

/// A new team of `actor`'s. Its name must be new among their teams.
pub async fn create_team(tx: &mut sqlx::PgConnection, actor: &Actor, i: &TeamInput) -> ApiResult<Uuid> {
    let name = validate::name("Name", i.name.as_deref().unwrap_or(""))?;
    let description = validate::text("Description", i.description.as_deref().unwrap_or(""), 2000)?;
    let color = i.color.as_deref().map(validate::color).transpose()?;
    if name_taken(&mut *tx, actor.id, &name, None).await? {
        return Err(AppError::Conflict(format!("You already have a team called {name}. Pick another name, or use that team.")));
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO teams (name, description, color, owner_id) VALUES ($1, $2, COALESCE($3, '#4f6bed'), $4) RETURNING id")
        .bind(&name)
        .bind(&description)
        .bind(color)
        .bind(actor.id)
        .fetch_one(&mut *tx)
        .await?;
    activity::log(
        &mut *tx,
        Entry {
            kind: "team.created",
            user_id: Some(actor.id),
            message: format!("Team {name} created"),
            detail: Some(serde_json::json!({ "before": null, "after": { "id": id, "name": name, "description": description } })),
            ..Default::default()
        },
    )
    .await?;
    Ok(id)
}

/// Renames or re-describes a team (`editable` first). Members and projects stay as they are.
pub async fn update_team(tx: &mut sqlx::PgConnection, actor: &Actor, id: Uuid, i: &TeamInput) -> ApiResult<()> {
    let name = i.name.as_deref().map(|v| validate::name("Name", v)).transpose()?;
    let description = i.description.as_deref().map(|v| validate::text("Description", v, 2000)).transpose()?;
    let color = i.color.as_deref().map(validate::color).transpose()?;
    if let Some(n) = &name {
        if name_taken(&mut *tx, actor.id, n, Some(id)).await? {
            return Err(AppError::Conflict(format!("You already have a team called {n}. Pick another name.")));
        }
    }
    let before: Option<(String, String)> = sqlx::query_as("SELECT name, description FROM teams WHERE id = $1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?;
    let (old_name, old_description) = before.ok_or_else(|| AppError::not_found("Team"))?;
    let (new_name, new_description): (String, String) = sqlx::query_as(
        "UPDATE teams SET name = COALESCE($2, name), description = COALESCE($3, description), color = COALESCE($4, color),
             updated_at = now() WHERE id = $1 RETURNING name, description",
    )
    .bind(id)
    .bind(name)
    .bind(description)
    .bind(color)
    .fetch_one(&mut *tx)
    .await?;
    if (&old_name, &old_description) != (&new_name, &new_description) {
        activity::log(
            &mut *tx,
            Entry {
                kind: "team.updated",
                user_id: Some(actor.id),
                message: if old_name == new_name { format!("Team {new_name} changed") } else { format!("Team {old_name} is now {new_name}") },
                detail: Some(serde_json::json!({
                    "before": { "name": old_name, "description": old_description },
                    "after": { "name": new_name, "description": new_description },
                })),
                ..Default::default()
            },
        )
        .await?;
    }
    Ok(())
}

/// Deletes a team (`editable` first): its memberships go with it, the agents and projects stay.
pub async fn delete_team(tx: &mut sqlx::PgConnection, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let members: Vec<String> = sqlx::query_scalar("SELECT a.name FROM team_members tm JOIN agents a ON a.id = tm.agent_id WHERE tm.team_id = $1 ORDER BY a.name")
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
    let projects: Vec<String> = sqlx::query_scalar("SELECT p.name FROM project_teams pt JOIN projects p ON p.id = pt.project_id WHERE pt.team_id = $1 ORDER BY p.name")
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
    let name: Option<String> = sqlx::query_scalar("DELETE FROM teams WHERE id = $1 RETURNING name").bind(id).fetch_optional(&mut *tx).await?;
    let name = name.ok_or_else(|| AppError::not_found("Team"))?;
    activity::log(
        &mut *tx,
        Entry {
            kind: "team.deleted",
            user_id: Some(actor.id),
            message: format!("Team {name} deleted"),
            detail: Some(serde_json::json!({ "before": { "id": id, "name": name, "members": members, "projects": projects }, "after": null })),
            ..Default::default()
        },
    )
    .await?;
    Ok(name)
}

/// Puts an agent on a team (both checked first: `editable`, and an agent the person can see). `role`: what
/// it does there (`None` keeps the one it has). True when it wasn't on the team before.
pub async fn add_member(tx: &mut sqlx::PgConnection, actor: &Actor, team: Uuid, agent: Uuid, role: Option<&str>) -> ApiResult<bool> {
    let added: bool = sqlx::query_scalar(
        "INSERT INTO team_members (team_id, agent_id, role) VALUES ($1, $2, COALESCE($3, ''))
         ON CONFLICT (team_id, agent_id) DO UPDATE SET role = COALESCE($3, team_members.role)
         RETURNING (xmax = 0)",
    )
    .bind(team)
    .bind(agent)
    .bind(role)
    .fetch_one(&mut *tx)
    .await?;
    if added {
        log_member(tx, actor, team, agent, true).await?;
    }
    Ok(added)
}

/// Takes an agent off a team (checked first, as for `add_member`). True when it was on it.
pub async fn remove_member(tx: &mut sqlx::PgConnection, actor: &Actor, team: Uuid, agent: Uuid) -> ApiResult<bool> {
    let n = sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND agent_id = $2").bind(team).bind(agent).execute(&mut *tx).await?.rows_affected();
    if n > 0 {
        log_member(tx, actor, team, agent, false).await?;
    }
    Ok(n > 0)
}

async fn log_member(tx: &mut sqlx::PgConnection, actor: &Actor, team: Uuid, agent: Uuid, joined: bool) -> ApiResult<()> {
    let (team_name, agent_name): (String, String) =
        sqlx::query_as("SELECT t.name, a.name FROM teams t, agents a WHERE t.id = $1 AND a.id = $2").bind(team).bind(agent).fetch_one(&mut *tx).await?;
    let membership = serde_json::json!({ "team": team_name, "agent": agent_name });
    activity::log(
        &mut *tx,
        Entry {
            agent_id: Some(agent),
            kind: if joined { "team.member_added" } else { "team.member_removed" },
            user_id: Some(actor.id),
            message: if joined { format!("{agent_name} joined the team {team_name}") } else { format!("{agent_name} left the team {team_name}") },
            detail: Some(if joined { serde_json::json!({ "before": null, "after": membership }) } else { serde_json::json!({ "before": membership, "after": null }) }),
            ..Default::default()
        },
    )
    .await?;
    Ok(())
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct MemberBody {
    /// What the agent does in this team ("" clears it). Left out: unchanged.
    role: Option<String>,
}

async fn add_member_route(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
    body: Option<Json<MemberBody>>,
) -> ApiResult<Json<Team>> {
    let role = body
        .and_then(|Json(b)| b.role)
        .map(|r| validate::text("Role in the team", &r, 60))
        .transpose()?;
    editable(&s.db, &actor, id).await?;
    if !access::visible_agents(&s.db, &actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    let mut tx = s.db.begin().await?;
    add_member(&mut tx, &actor, id, agent_id, role.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn remove_member_route(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Team>> {
    editable(&s.db, &actor, id).await?;
    if !access::visible_agents(&s.db, &actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    let mut tx = s.db.begin().await?;
    remove_member(&mut tx, &actor, id, agent_id).await?;
    tx.commit().await?;
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

// ----- people in a team -----

#[derive(Serialize, FromRow)]
struct Person {
    user_id: Uuid,
    name: String,
    email: String,
    role: String,
}

async fn people(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<Person>>> {
    fetch_for(&s.db, &actor, id, false).await?;
    Ok(Json(
        sqlx::query_as("SELECT u.id AS user_id, u.name, u.email, tp.role FROM team_people tp JOIN users u ON u.id = tp.user_id WHERE tp.team_id = $1 ORDER BY tp.created_at")
            .bind(id)
            .fetch_all(&s.db)
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PersonBody {
    email: String,
    role: String,
}

fn person_role(r: &str) -> ApiResult<&'static str> {
    crate::access::Role::parse(r).map(|r| r.as_str()).ok_or_else(|| AppError::bad("Role must be viewer, editor or manager."))
}

/// The team's owner adds someone who has an account. On every project the team works
/// on, they get this role (or their own, if it is higher).
async fn add_person(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<PersonBody>) -> ApiResult<Json<Vec<Person>>> {
    fetch_for(&s.db, &actor, id, true).await?;
    let role = person_role(&b.role)?;
    let email = validate::email(&b.email)?;
    let user: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE lower(email) = $1").bind(&email).fetch_optional(&s.db).await?;
    let user = user.ok_or_else(|| AppError::bad("Nobody has an account with that email yet. Invite them first (People page, or a project's People card)."))?;
    sqlx::query("INSERT INTO team_people (team_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role")
        .bind(id)
        .bind(user)
        .bind(role)
        .execute(&s.db)
        .await?;
    people(State(s), actor, Path(id)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PersonRoleBody {
    role: String,
}

async fn set_person(State(s): State<AppState>, actor: Actor, Path((id, user_id)): Path<(Uuid, Uuid)>, Json(b): Json<PersonRoleBody>) -> ApiResult<StatusCode> {
    fetch_for(&s.db, &actor, id, true).await?;
    let role = person_role(&b.role)?;
    let n = sqlx::query("UPDATE team_people SET role = $3 WHERE team_id = $1 AND user_id = $2").bind(id).bind(user_id).bind(role).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Person"));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The owner removes someone, or a person leaves.
async fn remove_person(State(s): State<AppState>, actor: Actor, Path((id, user_id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    fetch_for(&s.db, &actor, id, user_id != actor.id).await?;
    sqlx::query("DELETE FROM team_people WHERE team_id = $1 AND user_id = $2").bind(id).bind(user_id).execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The team `text` names (its name, any case, or its id) among `among`. When several people's teams share
/// the name, `person`'s own wins; otherwise the error lists them so the caller can ask again with the id.
pub async fn named_team(db: &sqlx::PgPool, text: &str, among: &[Uuid], person: Uuid) -> ApiResult<Option<Uuid>> {
    let text = text.trim();
    let found: Vec<(Uuid, String, Option<Uuid>, Option<String>)> = sqlx::query_as(
        "SELECT t.id, t.name, t.owner_id, (SELECT name FROM users WHERE id = t.owner_id)
         FROM teams t WHERE t.id = ANY($2) AND (t.id::text = lower($1) OR lower(t.name) = lower($1))
         ORDER BY t.name, t.id",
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
    Err(AppError::bad(format!("Several teams are called {text:?}: {}. Ask again with the id.", list.join("; "))))
}
