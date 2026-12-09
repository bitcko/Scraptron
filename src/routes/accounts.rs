// SPDX-License-Identifier: Apache-2.0
//! More than one account for a tool on a worker (`/api/workers/{id}/accounts`, `/api/accounts/*`), and the
//! account each project's chats use (`/api/projects/{id}/accounts`). The login stays on the worker, in a folder
//! of its own; the server keeps only a name, the email the tool reports, and where the sign-in is.
//!
//! Accounts are the machine owner's own: an admin manages workers but doesn't see or use the logins on them.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::tools::Tool;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/workers/{id}/accounts", get(list).post(create))
        .route("/accounts", get(mine))
        .route("/accounts/{id}", delete(remove))
}

/// The project's routes, nested under `/projects` by `projects::router`.
pub fn project_router() -> Router<AppState> {
    Router::new().route("/{id}/accounts", get(project_accounts).put(set_project_account))
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct WorkerAccount {
    pub id: Uuid,
    pub worker_id: Uuid,
    pub worker_name: String,
    pub tool: String,
    pub label: String,
    pub email: String,
    pub status: String,
}

const SELECT: &str = "SELECT a.id, a.worker_id, w.name AS worker_name, a.tool, a.label, a.email, a.status FROM worker_accounts a JOIN workers w ON w.id = a.worker_id";

#[derive(Debug, Deserialize)]
pub struct NewAccount {
    tool: String,
    label: String,
    /// Gemini CLI only: an API key, handed to the worker once and not kept here.
    #[serde(default)]
    #[allow(dead_code)] // used by the sign-in on the worker
    api_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ProjectAccountInput {
    tool: String,
    account_id: Option<Uuid>,
}

fn tool_of(id: &str) -> ApiResult<Tool> {
    Tool::parse(id).ok_or_else(|| AppError::bad(format!("Pick {}.", Tool::names_or())))
}

/// Is this worker `actor`'s own machine? Anything else is "not found", admins included.
async fn own(db: &PgPool, actor: &Actor, worker: Uuid) -> ApiResult<()> {
    let owner: Option<Option<Uuid>> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1").bind(worker).fetch_optional(db).await?;
    match owner {
        Some(o) if access::own_worker(actor, o) => Ok(()),
        _ => Err(AppError::not_found("Worker")),
    }
}

/// One of `actor`'s own accounts.
async fn own_account(db: &PgPool, actor: &Actor, id: Uuid) -> ApiResult<WorkerAccount> {
    let a: Option<WorkerAccount> = sqlx::query_as(&format!("{SELECT} WHERE a.id = $1")).bind(id).fetch_optional(db).await?;
    let a = a.ok_or_else(|| AppError::not_found("Account"))?;
    own(db, actor, a.worker_id).await.map_err(|_| AppError::not_found("Account"))?;
    Ok(a)
}

async fn list(State(s): State<AppState>, actor: Actor, Path(worker): Path<Uuid>) -> ApiResult<Json<Vec<WorkerAccount>>> {
    own(&s.db, &actor, worker).await?;
    let rows = sqlx::query_as(&format!("{SELECT} WHERE a.worker_id = $1 ORDER BY a.tool, a.label")).bind(worker).fetch_all(&s.db).await?;
    Ok(Json(rows))
}

/// Every account on the person's own machines, for the project form.
async fn mine(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<WorkerAccount>>> {
    let rows = sqlx::query_as(&format!("{SELECT} WHERE (w.owner_id = $1 OR (w.owner_id IS NULL AND $2)) ORDER BY w.name, a.tool, a.label"))
        .bind(actor.id)
        .bind(actor.admin)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(rows))
}

async fn create(State(s): State<AppState>, actor: Actor, Path(worker): Path<Uuid>, Json(i): Json<NewAccount>) -> ApiResult<(StatusCode, Json<WorkerAccount>)> {
    own(&s.db, &actor, worker).await?;
    let tool = tool_of(&i.tool)?;
    let label = validate::account_label(&i.label)?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM worker_accounts WHERE worker_id = $1 AND tool = $2 AND label = $3)")
        .bind(worker)
        .bind(tool.id())
        .bind(&label)
        .fetch_one(&s.db)
        .await?;
    if taken {
        return Err(AppError::Conflict(format!("There is already a {} account named {label} on this machine.", tool.name())));
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO worker_accounts (worker_id, tool, label) VALUES ($1, $2, $3) RETURNING id")
        .bind(worker)
        .bind(tool.id())
        .bind(&label)
        .fetch_one(&s.db)
        .await?;
    let a = sqlx::query_as(&format!("{SELECT} WHERE a.id = $1")).bind(id).fetch_one(&s.db).await?;
    Ok((StatusCode::CREATED, Json(a)))
}

/// Starts removing an account: refused while a project uses it, so no project is left on another account.
async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let a = own_account(&s.db, &actor, id).await?;
    let used: Vec<String> = sqlx::query_scalar("SELECT p.name FROM project_accounts pa JOIN projects p ON p.id = pa.project_id WHERE pa.account_id = $1 ORDER BY p.name")
        .bind(id)
        .fetch_all(&s.db)
        .await?;
    if !used.is_empty() {
        return Err(AppError::Conflict(format!("{} is used by {}. Pick another account there first.", a.label, used.join(", "))));
    }
    sqlx::query("UPDATE worker_accounts SET status = 'removing' WHERE id = $1").bind(id).execute(&s.db).await?;
    Ok(StatusCode::ACCEPTED)
}

/// The account a project's chats use for `tool`, if it picked one.
pub async fn project_account(db: &PgPool, project: Uuid, tool: &str) -> sqlx::Result<Option<WorkerAccount>> {
    sqlx::query_as(&format!("{SELECT} JOIN project_accounts pa ON pa.account_id = a.id WHERE pa.project_id = $1 AND pa.tool = $2"))
        .bind(project)
        .bind(tool)
        .fetch_optional(db)
        .await
}

async fn accounts_of(db: &PgPool, project: Uuid) -> ApiResult<serde_json::Value> {
    let mut out = serde_json::Map::new();
    for t in Tool::ALL {
        out.insert(t.id().into(), serde_json::to_value(project_account(db, project, t.id()).await?).unwrap_or_default());
    }
    Ok(serde_json::Value::Object(out))
}

async fn project_accounts(State(s): State<AppState>, actor: Actor, Path(project): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    access::require_project(&s.db, &actor, project, Role::Viewer).await?;
    Ok(Json(accounts_of(&s.db, project).await?))
}

/// Picks the account a project's chats use for a tool (`account_id: null`: the machine's default login). Only
/// one of the person's own, signed-in accounts.
async fn set_project_account(State(s): State<AppState>, actor: Actor, Path(project): Path<Uuid>, Json(i): Json<ProjectAccountInput>) -> ApiResult<Json<serde_json::Value>> {
    access::require_project(&s.db, &actor, project, Role::Manager).await?;
    let tool = tool_of(&i.tool)?;
    match i.account_id {
        None => {
            sqlx::query("DELETE FROM project_accounts WHERE project_id = $1 AND tool = $2").bind(project).bind(tool.id()).execute(&s.db).await?;
        }
        Some(id) => {
            let a = own_account(&s.db, &actor, id).await?;
            if a.tool != tool.id() {
                let theirs = Tool::parse(&a.tool).map(Tool::name).unwrap_or("another tool's");
                return Err(AppError::bad(format!("{} is a {theirs} account. Pick a {} one.", a.label, tool.name())));
            }
            if a.status != "ready" {
                return Err(AppError::bad(format!("{} is signed out. Sign in again on the Workers page.", a.label)));
            }
            sqlx::query("INSERT INTO project_accounts (project_id, tool, account_id) VALUES ($1, $2, $3) ON CONFLICT (project_id, tool) DO UPDATE SET account_id = EXCLUDED.account_id")
                .bind(project)
                .bind(tool.id())
                .bind(id)
                .execute(&s.db)
                .await?;
        }
    }
    Ok(Json(accounts_of(&s.db, project).await?))
}
