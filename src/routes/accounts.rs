// SPDX-License-Identifier: Apache-2.0
//! More than one account for a tool on a worker (`/api/workers/{id}/accounts`, `/api/accounts/*`), and the
//! account each project's chats use (`/api/projects/{id}/accounts`). The login stays on the worker, in a folder
//! of its own; the server keeps only a name, the email the tool reports, and where the sign-in is.
//!
//! Accounts are the machine owner's own: an admin manages workers but doesn't see or use the logins on them.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::hub::{AccountPrompt, UiEvent};
use crate::protocol::{Secret, ServerMsg};
use crate::state::AppState;
use crate::tools::Tool;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/workers/{id}/accounts", get(list).post(create))
        .route("/accounts", get(mine))
        .route("/accounts/{id}", delete(remove))
        .route("/accounts/{id}/sign-in", post(sign_in))
        .route("/accounts/{id}/code", post(send_code))
        .route("/accounts/{id}/sign-out", post(sign_out))
        .route("/accounts/{id}/prompt", get(prompt))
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
    api_key: Option<Secret>,
}

#[derive(Debug, Deserialize)]
pub struct ProjectAccountInput {
    tool: String,
    account_id: Option<Uuid>,
}

fn tool_of(id: &str) -> ApiResult<Tool> {
    let tool = Tool::parse(id).ok_or_else(|| AppError::bad(format!("Pick {}.", Tool::names_or())))?;
    if !tool.extra_accounts() {
        return Err(AppError::bad(format!("{tool} keeps one login per machine (in the system's keychain), so it can't have more accounts. Its chats use the machine's own sign-in.")));
    }
    Ok(tool)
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
pub(super) async fn own_account(db: &PgPool, actor: &Actor, id: Uuid) -> ApiResult<WorkerAccount> {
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
    let key = i.api_key.as_ref().map(|k| k.0.trim()).filter(|k| !k.is_empty()).map(str::to_string);
    if tool == Tool::Gemini && key.is_none() {
        return Err(AppError::bad("Give the Gemini API key for this account (from Google AI Studio)."));
    }
    online(&s, worker).await?;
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
    let a: WorkerAccount = sqlx::query_as(&format!("{SELECT} WHERE a.id = $1")).bind(id).fetch_one(&s.db).await?;
    start_login(&s, &a, key);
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
    let manager: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM agents WHERE account_id = $1)").bind(id).fetch_one(&s.db).await?;
    if manager {
        return Err(AppError::Conflict(format!("{} is your CEO Manager's account. Pick another one in its settings first.", a.label)));
    }
    sqlx::query("UPDATE worker_accounts SET status = 'removing' WHERE id = $1").bind(id).execute(&s.db).await?;
    s.hub.account_prompts.lock().unwrap().remove(&id);
    // An offline worker hears of it when it connects (`on_connect`); the row goes once it confirms.
    s.hub.send(a.worker_id, ServerMsg::AccountLogout { account: id, tool: a.tool.clone(), remove: true });
    changed(&s, a.worker_id);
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

async fn accounts_of(db: &PgPool, actor: &Actor, project: Uuid) -> ApiResult<serde_json::Value> {
    let mut out = serde_json::Map::new();
    for t in Tool::ALL.iter().filter(|t| t.extra_accounts()) {
        let mut a = project_account(db, project, t.id()).await?;
        // Which account is the project's to see; whose email it is, only its owner's.
        if let Some(a) = a.as_mut() {
            let owner: Option<Uuid> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1").bind(a.worker_id).fetch_one(db).await?;
            if owner != Some(actor.id) {
                a.email.clear();
            }
        }
        out.insert(t.id().into(), serde_json::to_value(a).unwrap_or_default());
    }
    Ok(serde_json::Value::Object(out))
}

async fn project_accounts(State(s): State<AppState>, actor: Actor, Path(project): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    access::require_project(&s.db, &actor, project, Role::Viewer).await?;
    Ok(Json(accounts_of(&s.db, &actor, project).await?))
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
    Ok(Json(accounts_of(&s.db, &actor, project).await?))
}

/// The worker is online, or a 409 that says so.
async fn online(s: &AppState, worker: Uuid) -> ApiResult<()> {
    if s.hub.is_online(worker) {
        return Ok(());
    }
    let name: String = sqlx::query_scalar("SELECT name FROM workers WHERE id = $1").bind(worker).fetch_one(&s.db).await?;
    Err(AppError::Conflict(format!("{name} is offline. Start its worker, then sign in.")))
}

fn changed(s: &AppState, worker_id: Uuid) {
    s.hub.emit(UiEvent::Worker { worker_id, online: s.hub.is_online(worker_id) });
}

fn start_login(s: &AppState, a: &WorkerAccount, api_key: Option<String>) {
    s.hub.account_prompts.lock().unwrap().insert(a.id, AccountPrompt::default());
    s.hub.send(a.worker_id, ServerMsg::AccountLogin { account: a.id, tool: a.tool.clone(), api_key: api_key.map(Secret) });
}

#[derive(Debug, Default, Deserialize)]
pub struct SignInInput {
    #[serde(default)]
    api_key: Option<Secret>,
}

/// Signs an account in again (it was signed out, or the sign-in was given up).
async fn sign_in(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, body: Option<Json<SignInInput>>) -> ApiResult<Json<WorkerAccount>> {
    let a = own_account(&s.db, &actor, id).await?;
    if a.status == "removing" {
        return Err(AppError::Conflict(format!("{} is being removed.", a.label)));
    }
    let key = body.and_then(|b| b.0.api_key).map(|k| k.0.trim().to_string()).filter(|k| !k.is_empty());
    if a.tool == Tool::Gemini.id() && key.is_none() {
        return Err(AppError::bad("Give the Gemini API key for this account (from Google AI Studio)."));
    }
    online(&s, a.worker_id).await?;
    sqlx::query("UPDATE worker_accounts SET status = 'signing_in' WHERE id = $1").bind(id).execute(&s.db).await?;
    start_login(&s, &a, key);
    changed(&s, a.worker_id);
    Ok(Json(sqlx::query_as(&format!("{SELECT} WHERE a.id = $1")).bind(id).fetch_one(&s.db).await?))
}

#[derive(Debug, Deserialize)]
pub struct CodeInput {
    code: Secret,
}

/// The code the sign-in page shows (Claude Code, Antigravity CLI), pasted by the person, for the sign-in waiting
/// on the worker.
async fn send_code(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<CodeInput>) -> ApiResult<StatusCode> {
    let a = own_account(&s.db, &actor, id).await?;
    let code = i.code.0.trim();
    if code.is_empty() || code.len() > 512 || code.chars().any(char::is_control) {
        return Err(AppError::bad("Paste the code the sign-in page shows."));
    }
    online(&s, a.worker_id).await?;
    {
        let mut prompts = s.hub.account_prompts.lock().unwrap();
        match prompts.get_mut(&id).filter(|p| a.status == "signing_in" && !p.url.is_empty()) {
            None => return Err(AppError::Conflict(format!("No sign-in is waiting for {}. Press Sign in again.", a.label))),
            Some(p) if p.sent => return Err(AppError::Conflict(format!("The code is on its way to {}. Wait a moment, or press Sign in again.", a.worker_name))),
            Some(p) => p.sent = true,
        }
    }
    s.hub.send(a.worker_id, ServerMsg::AccountCode { account: id, code: Secret(code.to_string()) });
    Ok(StatusCode::NO_CONTENT)
}

/// Signs an account out on its machine (the tool's own sign-out); the account stays, to sign in again.
async fn sign_out(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let a = own_account(&s.db, &actor, id).await?;
    online(&s, a.worker_id).await?;
    s.hub.account_prompts.lock().unwrap().remove(&id);
    s.hub.send(a.worker_id, ServerMsg::AccountLogout { account: id, tool: a.tool.clone(), remove: false });
    Ok(StatusCode::ACCEPTED)
}

/// Where the account's sign-in stands: the link to open (and Codex's code), or what went wrong.
async fn prompt(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<AccountPrompt>> {
    own_account(&s.db, &actor, id).await?;
    let p = s.hub.account_prompts.lock().unwrap().get(&id).cloned();
    p.map(Json).ok_or_else(|| AppError::not_found("Sign-in"))
}

/// A worker says its sign-in for `account` is waiting: keep the link for the owner's browser.
pub async fn on_prompt(s: &AppState, worker_id: Uuid, account: Uuid, url: String, code: String) -> Result<(), sqlx::Error> {
    let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM worker_accounts WHERE id = $1 AND worker_id = $2 AND status = 'signing_in')").bind(account).bind(worker_id).fetch_one(&s.db).await?;
    if mine && url.starts_with("https://") {
        s.hub.account_prompts.lock().unwrap().insert(account, AccountPrompt { url, code, ..Default::default() });
        changed(s, worker_id);
    }
    Ok(())
}

/// A worker says how an account stands. Only that worker's own accounts are touched.
pub async fn on_status(s: &AppState, worker_id: Uuid, account: Uuid, ok: bool, email: String, error: String, removed: bool) -> Result<(), sqlx::Error> {
    let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM worker_accounts WHERE id = $1 AND worker_id = $2)").bind(account).bind(worker_id).fetch_one(&s.db).await?;
    if !mine {
        return Ok(());
    }
    if removed {
        sqlx::query("DELETE FROM worker_accounts WHERE id = $1 AND worker_id = $2 AND status = 'removing'").bind(account).bind(worker_id).execute(&s.db).await?;
        s.hub.account_prompts.lock().unwrap().remove(&account);
        changed(s, worker_id);
        return Ok(());
    }
    let email: String = email.chars().take(200).collect();
    let status = if ok { "ready" } else { "signed_out" };
    let n = sqlx::query("UPDATE worker_accounts SET status = $3, email = CASE WHEN $4 = '' THEN email ELSE $4 END WHERE id = $1 AND worker_id = $2 AND status <> 'removing' AND (status <> $3 OR ($4 <> '' AND email <> $4))")
        .bind(account)
        .bind(worker_id)
        .bind(status)
        .bind(&email)
        .execute(&s.db)
        .await?
        .rows_affected();
    let had_prompt = {
        let mut prompts = s.hub.account_prompts.lock().unwrap();
        if ok {
            prompts.remove(&account).is_some()
        } else if let Some(p) = prompts.get_mut(&account).filter(|p| p.error.is_empty()) {
            // The first reason a sign-in ended is the one to show; the minute's checks only say "signed out".
            p.error = error.chars().take(300).collect();
            if p.error.is_empty() {
                p.error = "Signed out.".into();
            }
            p.url.clear();
            true
        } else {
            false
        }
    };
    if n > 0 || had_prompt {
        changed(s, worker_id);
    }
    Ok(())
}

/// A worker connected: it finishes removals it missed while away. Sign-ins keep going: their process outlives a
/// lost connection, and the worker reports how each ended.
pub async fn on_connect(s: &AppState, worker_id: Uuid) -> Result<(), sqlx::Error> {
    let gone: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, tool FROM worker_accounts WHERE worker_id = $1 AND status = 'removing'").bind(worker_id).fetch_all(&s.db).await?;
    for (account, tool) in gone {
        s.hub.send(worker_id, ServerMsg::AccountLogout { account, tool, remove: true });
    }
    Ok(())
}

/// The account a project's chat runs on for `tool`, checked: its worker is online (`must_be_on`: the chat's own
/// worker, for a later turn), it is signed in, and `user` owns that machine. Never another account instead.
pub async fn for_chat(s: &AppState, user: Option<Uuid>, project: Uuid, tool: &str, must_be_on: Option<Uuid>) -> ApiResult<Option<WorkerAccount>> {
    let Some(a) = project_account(&s.db, project, tool).await? else { return Ok(None) };
    let tool_name = Tool::parse(tool).map(Tool::name).unwrap_or("tool");
    if let Some(w) = must_be_on.filter(|w| *w != a.worker_id) {
        let _ = w;
        return Err(AppError::Conflict(format!("This project now runs {tool_name} on {} on {}. Start a new chat for it.", a.label, a.worker_name)));
    }
    if !s.hub.is_online(a.worker_id) {
        return Err(AppError::Conflict(format!("{} ({tool_name}) is on {}, which is offline. Start its worker, then try again.", a.label, a.worker_name)));
    }
    let owner: (Option<Uuid>, Option<String>) = sqlx::query_as("SELECT w.owner_id, u.name FROM workers w LEFT JOIN users u ON u.id = w.owner_id WHERE w.id = $1").bind(a.worker_id).fetch_one(&s.db).await?;
    let admin: bool = match user {
        Some(u) => sqlx::query_scalar("SELECT role = 'admin' FROM users WHERE id = $1").bind(u).fetch_optional(&s.db).await?.unwrap_or(false),
        None => false,
    };
    let owns = match owner.0 {
        Some(o) => Some(o) == user,
        None => admin,
    };
    if !owns {
        let who = owner.1.unwrap_or_else(|| "its owner".into());
        return Err(AppError::bad(format!("This project's {} account runs only for {who}. Ask them to start it, or pick Default.", a.label)));
    }
    if a.status != "ready" {
        return Err(AppError::bad(format!("The {} {tool_name} account on {} is signed out. Sign in again on the Workers page.", a.label, a.worker_name)));
    }
    Ok(Some(a))
}

/// The CEO Manager's own account, if its person picked one, checked as a project's is (`for_chat`): its worker
/// online and it signed in. Never the machine's default login instead.
pub async fn for_manager(s: &AppState, agent: Uuid) -> ApiResult<Option<WorkerAccount>> {
    let a: Option<WorkerAccount> = sqlx::query_as(&format!("{SELECT} JOIN agents ag ON ag.account_id = a.id WHERE ag.id = $1")).bind(agent).fetch_optional(&s.db).await?;
    let Some(a) = a else { return Ok(None) };
    let tool_name = Tool::parse(&a.tool).map(Tool::name).unwrap_or("tool");
    if !s.hub.is_online(a.worker_id) {
        return Err(AppError::Conflict(format!("Your manager runs on {} ({tool_name}) on {}, which is offline. Start its worker, or pick another account in the manager's settings.", a.label, a.worker_name)));
    }
    if a.status != "ready" {
        return Err(AppError::bad(format!("Your manager's {} {tool_name} account on {} is signed out. Sign in again on the Workers page.", a.label, a.worker_name)));
    }
    Ok(Some(a))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_codes_never_print() {
        let n: NewAccount = serde_json::from_str(r#"{"tool":"gemini","label":"Work","api_key":"k-secret"}"#).unwrap();
        let i: SignInInput = serde_json::from_str(r#"{"api_key":"k-secret"}"#).unwrap();
        let c: CodeInput = serde_json::from_str(r#"{"code":"c-secret"}"#).unwrap();
        for shown in [format!("{n:?}"), format!("{i:?}"), format!("{c:?}")] {
            assert!(!shown.contains("secret"), "{shown}");
        }
    }
}
