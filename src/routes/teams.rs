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
            put(add_member).delete(remove_member),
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
    let name = validate::name("Name", i.name.as_deref().unwrap_or(""))?;
    let description = validate::text("Description", i.description.as_deref().unwrap_or(""), 2000)?;
    let color = i.color.as_deref().map(validate::color).transpose()?;
    let id: Uuid = sqlx::query_scalar("INSERT INTO teams (name, description, color, owner_id) VALUES ($1, $2, COALESCE($3, '#4f6bed'), $4) RETURNING id")
        .bind(&name)
        .bind(description)
        .bind(color)
        .bind(actor.id)
        .fetch_one(&s.db)
        .await?;
    activity::log(
        &s.db,
        Entry {
            kind: "team.created",
            user_id: Some(actor.id),
            message: format!("Team {name} created"),
            ..Default::default()
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, id).await?)))
}

async fn update(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(i): Json<TeamInput>,
) -> ApiResult<Json<Team>> {
    fetch_for(&s.db, &actor, id, true).await?;
    let name = i
        .name
        .as_deref()
        .map(|v| validate::name("Name", v))
        .transpose()?;
    let description = i
        .description
        .as_deref()
        .map(|v| validate::text("Description", v, 2000))
        .transpose()?;
    let color = i.color.as_deref().map(validate::color).transpose()?;
    let n = sqlx::query(
        "UPDATE teams SET name = COALESCE($2, name), description = COALESCE($3, description), color = COALESCE($4, color),
             updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(name)
    .bind(description)
    .bind(color)
    .execute(&s.db)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Team"));
    }
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    fetch_for(&s.db, &actor, id, true).await?;
    let name: Option<String> = sqlx::query_scalar("DELETE FROM teams WHERE id = $1 RETURNING name")
        .bind(id)
        .fetch_optional(&s.db)
        .await?;
    let name = name.ok_or_else(|| AppError::not_found("Team"))?;
    activity::log(
        &s.db,
        Entry {
            kind: "team.deleted",
            user_id: Some(actor.id),
            message: format!("Team {name} deleted"),
            ..Default::default()
        },
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct MemberBody {
    /// What the agent does in this team ("" clears it). Left out: unchanged.
    role: Option<String>,
}

async fn add_member(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
    body: Option<Json<MemberBody>>,
) -> ApiResult<Json<Team>> {
    let role = body
        .and_then(|Json(b)| b.role)
        .map(|r| validate::text("Role in the team", &r, 60))
        .transpose()?;
    fetch_for(&s.db, &actor, id, true).await?;
    if !access::visible_agents(&s.db, &actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    sqlx::query(
        "INSERT INTO team_members (team_id, agent_id, role) VALUES ($1, $2, COALESCE($3, ''))
         ON CONFLICT (team_id, agent_id) DO UPDATE SET role = COALESCE($3, team_members.role)",
    )
    .bind(id)
    .bind(agent_id)
    .bind(role)
    .execute(&s.db)
    .await?;
    Ok(Json(fetch_for(&s.db, &actor, id, false).await?))
}

async fn remove_member(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, agent_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Team>> {
    fetch_for(&s.db, &actor, id, true).await?;
    if !access::visible_agents(&s.db, &actor).await?.contains(&agent_id) {
        return Err(AppError::not_found("Agent"));
    }
    sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND agent_id = $2")
        .bind(id)
        .bind(agent_id)
        .execute(&s.db)
        .await?;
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
