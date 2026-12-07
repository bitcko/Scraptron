//! Your workspace's people: those you let in with one role over all your projects (now and later),
//! and the workspaces you were let into. Only the workspace's owner invites, changes and removes;
//! a member may leave.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::account::{create_invite, open_invites, Invite, NewInvite};
use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/workspace", get(get_workspace))
        .route("/workspace/invites", post(invite))
        .route("/workspace/members/{user_id}", patch(set_role).delete(remove))
        .route("/workspace/memberships/{owner_id}", delete(leave))
}

#[derive(Serialize, FromRow)]
struct Member {
    user_id: Uuid,
    name: String,
    email: String,
    role: String,
    created_at: DateTime<Utc>,
}

/// A workspace you were let into.
#[derive(Serialize, FromRow)]
struct Membership {
    owner_id: Uuid,
    owner_name: String,
    role: String,
}

#[derive(Serialize)]
struct Workspace {
    members: Vec<Member>,
    invites: Vec<Invite>,
    member_of: Vec<Membership>,
}

async fn get_workspace(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Workspace>> {
    let members = sqlx::query_as(
        "SELECT u.id AS user_id, u.name, u.email, wm.role, wm.created_at FROM workspace_members wm JOIN users u ON u.id = wm.user_id
         WHERE wm.owner_id = $1 ORDER BY lower(u.name)",
    )
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let member_of = sqlx::query_as(
        "SELECT wm.owner_id, u.name AS owner_name, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.owner_id
         WHERE wm.user_id = $1 ORDER BY lower(u.name)",
    )
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let invites = open_invites(&s.db, "workspace", Some(actor.id)).await?;
    Ok(Json(Workspace { members, invites, member_of }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InviteBody {
    email: String,
    role: String,
}

fn parse_role(r: &str) -> ApiResult<Role> {
    Role::parse(r).ok_or_else(|| AppError::bad("Role must be viewer, editor or manager."))
}

/// Invites someone into your workspace by link. Without an account, the link makes one.
async fn invite(State(s): State<AppState>, actor: Actor, Json(b): Json<InviteBody>) -> ApiResult<(StatusCode, Json<NewInvite>)> {
    let role = parse_role(&b.role)?;
    let email = validate::email(&b.email)?;
    if email == actor.email.to_lowercase() {
        return Err(AppError::bad("That is you: your workspace is already yours."));
    }
    let already: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.owner_id = $1 AND lower(u.email) = $2)",
    )
    .bind(actor.id)
    .bind(&email)
    .fetch_one(&s.db)
    .await?;
    if already {
        return Err(AppError::Conflict("That person is already in your workspace. Change their role instead.".into()));
    }
    let inv = create_invite(&s, &actor, "workspace", Some(actor.id), &email, role.as_str(), serde_json::json!({})).await?;
    Ok((StatusCode::CREATED, Json(inv)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RoleBody {
    role: String,
}

/// Changes a member's role on all your projects (each message is checked against it).
async fn set_role(State(s): State<AppState>, actor: Actor, Path(user_id): Path<Uuid>, Json(b): Json<RoleBody>) -> ApiResult<StatusCode> {
    let role = parse_role(&b.role)?;
    let n = sqlx::query("UPDATE workspace_members SET role = $3 WHERE owner_id = $1 AND user_id = $2")
        .bind(actor.id)
        .bind(user_id)
        .bind(role.as_str())
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Member"));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// You remove someone from your workspace.
async fn remove(State(s): State<AppState>, actor: Actor, Path(user_id): Path<Uuid>) -> ApiResult<StatusCode> {
    end_membership(&s, actor.id, user_id).await
}

/// You leave someone else's workspace.
async fn leave(State(s): State<AppState>, actor: Actor, Path(owner_id): Path<Uuid>) -> ApiResult<StatusCode> {
    end_membership(&s, owner_id, actor.id).await
}

/// Ends a membership. The person's chats on the owner's projects they can no longer see stop.
async fn end_membership(s: &AppState, owner: Uuid, user: Uuid) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM workspace_members WHERE owner_id = $1 AND user_id = $2")
        .bind(owner)
        .bind(user)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Member"));
    }
    let Some(person) = crate::auth::actor_by_id(&s.db, user).await? else { return Ok(StatusCode::NO_CONTENT) };
    let still = access::visible_projects(&s.db, &person).await?;
    let gone: Vec<Uuid> = sqlx::query_scalar(
        "SELECT se.id FROM sessions se JOIN projects p ON p.id = se.project_id
         WHERE se.user_id = $1 AND p.owner_id = $2 AND NOT (se.project_id = ANY($3))",
    )
    .bind(user)
    .bind(owner)
    .bind(&still)
    .fetch_all(&s.db)
    .await?;
    super::sessions::stop_sessions(s, &gone).await;
    Ok(StatusCode::NO_CONTENT)
}
