//! People: first-time setup, sign-in, your account, users (admins), invites, and opening the app
//! to other people on the network.

use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::{self, Actor, Role, Share};
use crate::auth::{self, ClientIp, ViaNetwork};
use crate::error::{ApiResult, AppError};
use crate::network::{self, NetStatus};
use crate::state::AppState;
use crate::validate;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/status", get(status))
        .route("/auth/setup", post(setup))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", patch(update_me))
        .route("/users", get(users))
        .route("/users/{id}", patch(update_user).delete(remove_user))
        .route("/users/invites", get(account_invites).post(invite_account))
        .route("/invites/{token}", get(preview))
        .route("/invites/{token}/accept", post(accept))
        .route("/invite/{id}", delete(cancel_invite))
        .route("/network", get(app_network).put(set_app_network))
}

/// How long an invite link works.
pub const INVITE_DAYS: i32 = 7;

#[derive(Serialize, FromRow, Clone)]
pub struct User {
    pub id: Uuid,
    pub email: String,
    pub name: String,
    pub role: String,
    pub created_at: DateTime<Utc>,
    pub two_factor: bool,
}

impl From<&Actor> for Me {
    fn from(a: &Actor) -> Self {
        Me { id: a.id, email: a.email.clone(), name: a.name.clone(), role: if a.admin { "admin" } else { "member" }, two_factor: false, expires_at: None }
    }
}

#[derive(Serialize)]
pub struct Me {
    pub id: Uuid,
    pub email: String,
    pub name: String,
    pub role: &'static str,
    /// Two-factor sign-in is on.
    pub two_factor: bool,
    /// A demo account: when it closes and is deleted.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<DateTime<Utc>>,
}

/// The person as the app shows them (with whether two-factor sign-in is on).
pub async fn me(db: &sqlx::PgPool, a: &Actor) -> Result<Me, sqlx::Error> {
    let row: Option<(bool, Option<DateTime<Utc>>)> = sqlx::query_as("SELECT totp_enabled_at IS NOT NULL, expires_at FROM users WHERE id = $1").bind(a.id).fetch_optional(db).await?;
    let (tf, expires_at) = row.unwrap_or((false, None));
    Ok(Me { two_factor: tf, expires_at, ..Me::from(a) })
}

#[derive(Serialize)]
struct Status {
    /// No account exists yet: the owner must create theirs (only possible on this computer).
    setup_needed: bool,
    user: Option<Me>,
    /// This page was opened through the network listener (from another computer).
    via_network: bool,
    /// Hosted server: setup needs the one-time code from the server log.
    setup_code_needed: bool,
    /// The server sends email (reset links come by email instead of through an admin).
    email: bool,
    /// Demo accounts are on: admins make them from contact requests, and they last this many days.
    #[serde(skip_serializing_if = "Option::is_none")]
    demo_days: Option<i64>,
}

async fn status(State(s): State<AppState>, actor: Option<Actor>, net: Option<Extension<ViaNetwork>>) -> ApiResult<Json<Status>> {
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&s.db).await?;
    let user = match &actor {
        Some(a) => Some(me(&s.db, a).await?),
        None => None,
    };
    Ok(Json(Status {
        setup_needed: users == 0,
        user,
        via_network: net.is_some(),
        setup_code_needed: users == 0 && s.security.setup_code.is_some(),
        email: s.security.mailer().is_some(),
        demo_days: s.security.demo_days,
    }))
}

pub fn signed_in(s: &AppState, token: &str, body: impl Serialize) -> Response {
    let secure = s.security.public.as_ref().is_some_and(|p| p.secure);
    ([(header::SET_COOKIE, auth::session_cookie(token, secure))], Json(body)).into_response()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetupBody {
    email: String,
    name: String,
    password: String,
    /// Hosted server only: the code from the server log.
    #[serde(default)]
    setup_code: Option<String>,
}

/// Creates the owner account (the first admin), once, from this computer only. Everything made before
/// accounts existed becomes theirs.
async fn setup(State(s): State<AppState>, net: Option<Extension<ViaNetwork>>, Json(b): Json<SetupBody>) -> ApiResult<Response> {
    if net.is_some() {
        return Err(AppError::Forbidden("Create the owner account on the computer that runs Scraptron.".into()));
    }
    // Hosted: anyone can reach the page, so the first account needs the code only the server's admin can read.
    if let Some(code) = &s.security.setup_code {
        if !auth::token_matches(b.setup_code.as_deref().unwrap_or("").trim(), code) {
            return Err(AppError::Forbidden("Wrong setup code. It is in the server log (and in setup-code in SCRAPTRON_HOME).".into()));
        }
    }
    let email = validate::email(&b.email)?;
    let name = validate::name("Name", &b.name)?;
    let hash = auth::hash_password(validate::password(&b.password)?).await?;
    let mut tx = s.db.begin().await?;
    // One setup at a time, and only while there is no account.
    sqlx::query("LOCK TABLE users IN EXCLUSIVE MODE").execute(&mut *tx).await?;
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&mut *tx).await?;
    if users > 0 {
        return Err(AppError::Conflict("The owner account already exists. Sign in instead.".into()));
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'admin') RETURNING id")
        .bind(&email)
        .bind(&name)
        .bind(&hash)
        .fetch_one(&mut *tx)
        .await?;
    for q in [
        "UPDATE projects SET owner_id = $1 WHERE owner_id IS NULL",
        "UPDATE teams SET owner_id = $1 WHERE owner_id IS NULL",
        "UPDATE agents SET owner_id = $1 WHERE owner_id IS NULL",
        "UPDATE workers SET owner_id = $1 WHERE owner_id IS NULL",
        "UPDATE sessions SET user_id = $1 WHERE user_id IS NULL",
        "UPDATE plans SET user_id = $1 WHERE user_id IS NULL",
    ] {
        sqlx::query(q).bind(id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    let token = auth::start_auth_session(&s.db, id).await?;
    Ok(signed_in(&s, &token, Me { id, email, name, role: "admin", two_factor: false, expires_at: None }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginBody {
    email: String,
    password: String,
}

#[derive(FromRow)]
struct LoginRow {
    id: Uuid,
    email: String,
    name: String,
    role: String,
    password_hash: String,
    two_factor: bool,
    expires_at: Option<DateTime<Utc>>,
}

async fn login(State(s): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<LoginBody>) -> ApiResult<Response> {
    let email = b.email.trim().to_lowercase();
    if s.hub.logins.blocked(&email, ip) {
        return Err(AppError::TooMany("Too many failed sign-ins. Wait 15 minutes and try again.".into()));
    }
    let row: Option<LoginRow> = sqlx::query_as("SELECT id, email, name, role, password_hash, totp_enabled_at IS NOT NULL AS two_factor, expires_at FROM users WHERE lower(email) = $1")
        .bind(&email)
        .fetch_optional(&s.db)
        .await?;
    let ok = auth::verify_password(b.password, row.as_ref().map(|r| r.password_hash.clone())).await;
    let Some(u) = row.filter(|_| ok) else {
        s.hub.logins.failed(&email, ip);
        return Err(AppError::Unauthorized("Wrong email or password.".into()));
    };
    if u.expires_at.is_some_and(|e| e <= Utc::now()) {
        return Err(AppError::Unauthorized("This demo account has ended and is being deleted. Install Scraptron to keep working.".into()));
    }
    // Two-factor: the password was right; a code from the authenticator app finishes the sign-in.
    if u.two_factor {
        let ticket = super::security::new_ticket(&s, u.id);
        return Ok(Json(serde_json::json!({ "two_factor": true, "ticket": ticket })).into_response());
    }
    s.hub.logins.succeeded(&email);
    let token = auth::start_auth_session(&s.db, u.id).await?;
    Ok(signed_in(&s, &token, Me { id: u.id, email: u.email, name: u.name, role: if u.role == "admin" { "admin" } else { "member" }, two_factor: false, expires_at: u.expires_at }))
}

async fn logout(State(s): State<AppState>, headers: axum::http::HeaderMap) -> ApiResult<Response> {
    if let Some(c) = auth::cookie_value(&headers) {
        sqlx::query("DELETE FROM auth_sessions WHERE token_hash = $1").bind(auth::sha256_hex(&c)).execute(&s.db).await?;
    }
    let secure = s.security.public.as_ref().is_some_and(|p| p.secure);
    Ok(([(header::SET_COOKIE, auth::clear_cookie(secure))], StatusCode::NO_CONTENT).into_response())
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct MeInput {
    name: Option<String>,
    password: Option<String>,
    current_password: Option<String>,
}

/// Change your name or password. A new password signs out your other browsers.
async fn update_me(State(s): State<AppState>, actor: Actor, headers: axum::http::HeaderMap, Json(b): Json<MeInput>) -> ApiResult<Json<Me>> {
    let name = b.name.as_deref().map(|n| validate::name("Name", n)).transpose()?;
    if let Some(p) = b.password {
        let p = validate::password(&p)?;
        let hash: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(actor.id).fetch_one(&s.db).await?;
        if !auth::verify_password(b.current_password.unwrap_or_default(), Some(hash)).await {
            return Err(AppError::bad("Your current password is not right."));
        }
        let hash = auth::hash_password(p).await?;
        sqlx::query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1").bind(actor.id).bind(hash).execute(&s.db).await?;
        let keep = auth::cookie_value(&headers).map(|c| auth::sha256_hex(&c)).unwrap_or_default();
        sqlx::query("DELETE FROM auth_sessions WHERE user_id = $1 AND token_hash <> $2").bind(actor.id).bind(keep).execute(&s.db).await?;
    }
    if let Some(n) = &name {
        sqlx::query("UPDATE users SET name = $2, updated_at = now() WHERE id = $1").bind(actor.id).bind(n).execute(&s.db).await?;
    }
    let a = auth::actor_by_id(&s.db, actor.id).await?.ok_or_else(|| AppError::not_found("User"))?;
    Ok(Json(me(&s.db, &a).await?))
}

// ----- users (admins) -----

async fn users(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<User>>> {
    actor.require_admin()?;
    Ok(Json(sqlx::query_as("SELECT id, email, name, role, created_at, totp_enabled_at IS NOT NULL AS two_factor FROM users ORDER BY created_at").fetch_all(&s.db).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UserInput {
    role: String,
}

async fn admins_left(db: &sqlx::PgPool, without: Uuid) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'admin' AND id <> $1").bind(without).fetch_one(db).await
}

async fn update_user(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(b): Json<UserInput>) -> ApiResult<Json<User>> {
    actor.require_admin()?;
    let role = validate::one_of("Role", &b.role, &["admin", "member"])?;
    if role == "member" && admins_left(&s.db, id).await? == 0 {
        return Err(AppError::bad("Scraptron needs at least one admin."));
    }
    sqlx::query_as("UPDATE users SET role = $2, updated_at = now() WHERE id = $1 RETURNING id, email, name, role, created_at, totp_enabled_at IS NOT NULL AS two_factor")
        .bind(id)
        .bind(role)
        .fetch_optional(&s.db)
        .await?
        .map(Json)
        .ok_or_else(|| AppError::not_found("User"))
}

/// Removes an account. What they owned passes to the admin removing them; their sign-ins, project
/// memberships and worker shares end, and their running sessions stop.
async fn remove_user(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    actor.require_admin()?;
    if id == actor.id {
        return Err(AppError::bad("You can't remove your own account."));
    }
    // Their agents stop first: once the account is gone, its sessions no longer say whose they were.
    sqlx::query("DELETE FROM auth_sessions WHERE user_id = $1").bind(id).execute(&s.db).await?;
    super::sessions::stop_user_sessions(&s, id, None).await;
    // What they queued would have started as them.
    sqlx::query("UPDATE tasks SET status = 'approved', queued_by = NULL, updated_at = now() WHERE queued_by = $1 AND status = 'queued'").bind(id).execute(&s.db).await?;
    let mut tx = s.db.begin().await?;
    // Their manager, its chats and its notes about them are theirs alone: they go with the account.
    sqlx::query("DELETE FROM agents WHERE kind IN ('manager', 'product_owner', 'scrum_master') AND owner_id = $1").bind(id).execute(&mut *tx).await?;
    // Agent names are unique per person: one the admin already uses gets a short suffix.
    sqlx::query(
        "UPDATE agents a SET name = left(a.name, 70) || '-' || substr(replace(a.id::text, '-', ''), 1, 6)
         WHERE a.owner_id = $1 AND EXISTS (SELECT 1 FROM agents b WHERE b.owner_id = $2 AND b.name = a.name)",
    )
    .bind(id)
    .bind(actor.id)
    .execute(&mut *tx)
    .await?;
    for q in [
        "UPDATE projects SET owner_id = $2 WHERE owner_id = $1",
        "UPDATE teams SET owner_id = $2 WHERE owner_id = $1",
        "UPDATE agents SET owner_id = $2 WHERE owner_id = $1",
        "UPDATE workers SET owner_id = $2 WHERE owner_id = $1",
    ] {
        sqlx::query(q).bind(id).bind(actor.id).execute(&mut *tx).await?;
    }
    let n = sqlx::query("DELETE FROM users WHERE id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("User"));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----- invites -----

#[derive(Serialize, FromRow)]
pub struct Invite {
    pub id: Uuid,
    pub kind: String,
    pub email: String,
    pub role: String,
    pub share: Value,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

/// A new invite and its link path (`/invite/<secret>`); the secret is shown only now.
#[derive(Serialize)]
pub struct NewInvite {
    pub invite: Invite,
    pub path: String,
}

/// Makes an invite and, when the server sends email, mails its link to the person invited.
pub async fn create_invite(
    s: &AppState,
    by: &Actor,
    kind: &str,
    target: Option<Uuid>,
    email: &str,
    role: &str,
    share: Value,
) -> ApiResult<NewInvite> {
    // A demo account works on its own: it brings nobody in (no email from this server to addresses it typed,
    // and no real person's work tied to an account that is deleted in a few days).
    let demo: bool = sqlx::query_scalar("SELECT expires_at IS NOT NULL FROM users WHERE id = $1").bind(by.id).fetch_optional(&s.db).await?.unwrap_or(false);
    if demo {
        return Err(AppError::Forbidden("A demo account can't invite people or share machines. Install Scraptron to work with your team.".into()));
    }
    let inv = insert_invite(&s.db, Some(by.id), kind, target, email, role, share, INVITE_DAYS).await?;
    if let Some((mailer, site)) = s.security.mailer() {
        let target = target_name(&s.db, kind, target).await?;
        mailer.send(crate::mail::invite(&inv.invite.email, &by.name, kind, &target, role, &format!("{site}{}", inv.path), inv.invite.expires_at, site));
    }
    Ok(inv)
}

/// The invite row and its secret link path. `by` is `None` for a demo sign-up (the visitor invites themselves).
#[allow(clippy::too_many_arguments)]
pub async fn insert_invite(
    db: &sqlx::PgPool,
    by: Option<Uuid>,
    kind: &str,
    target: Option<Uuid>,
    email: &str,
    role: &str,
    share: Value,
    days: i32,
) -> ApiResult<NewInvite> {
    let email = validate::email(email)?;
    let token = auth::new_token();
    // A newer invite for the same person and thing replaces an open older one.
    sqlx::query("DELETE FROM invites WHERE kind = $1 AND target_id IS NOT DISTINCT FROM $2 AND lower(email) = $3 AND accepted_at IS NULL")
        .bind(kind)
        .bind(target)
        .bind(&email)
        .execute(db)
        .await?;
    let invite: Invite = sqlx::query_as(
        "INSERT INTO invites (kind, target_id, email, role, share, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8))
         RETURNING id, kind, email, role, share, created_at, expires_at",
    )
    .bind(kind)
    .bind(target)
    .bind(&email)
    .bind(role)
    .bind(share)
    .bind(auth::sha256_hex(&token))
    .bind(by)
    .bind(days)
    .fetch_one(db)
    .await?;
    Ok(NewInvite { invite, path: format!("/invite/{token}") })
}

pub async fn open_invites(db: &sqlx::PgPool, kind: &str, target: Option<Uuid>) -> Result<Vec<Invite>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, kind, email, role, share, created_at, expires_at FROM invites
         WHERE kind = $1 AND target_id IS NOT DISTINCT FROM $2 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at",
    )
    .bind(kind)
    .bind(target)
    .fetch_all(db)
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AccountInviteBody {
    email: String,
}

async fn account_invites(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Invite>>> {
    actor.require_admin()?;
    Ok(Json(open_invites(&s.db, "account", None).await?))
}

/// An admin invites someone to make an account (no project or worker yet).
async fn invite_account(State(s): State<AppState>, actor: Actor, Json(b): Json<AccountInviteBody>) -> ApiResult<(StatusCode, Json<NewInvite>)> {
    actor.require_admin()?;
    let email = validate::email(&b.email)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = $1)").bind(&email).fetch_one(&s.db).await?;
    if exists {
        return Err(AppError::Conflict("That person already has an account.".into()));
    }
    Ok((StatusCode::CREATED, Json(create_invite(&s, &actor, "account", None, &email, "", Value::Object(Default::default())).await?)))
}

#[derive(FromRow)]
struct InviteRow {
    id: Uuid,
    kind: String,
    target_id: Option<Uuid>,
    email: String,
    role: String,
    share: Value,
    created_by: Option<Uuid>,
    expires_at: DateTime<Utc>,
    accepted_at: Option<DateTime<Utc>>,
}

async fn find_invite(db: &sqlx::PgPool, token: &str) -> ApiResult<InviteRow> {
    let row: Option<InviteRow> = sqlx::query_as(
        "SELECT id, kind, target_id, email, role, share, created_by, expires_at, accepted_at FROM invites WHERE token_hash = $1",
    )
    .bind(auth::sha256_hex(token))
    .fetch_optional(db)
    .await?;
    let row = row.ok_or_else(|| AppError::NotFound("This invite link is not valid. Ask for a new one.".into()))?;
    if row.accepted_at.is_some() {
        return Err(AppError::Conflict("This invite was already used.".into()));
    }
    if row.expires_at < Utc::now() {
        return Err(AppError::Conflict("This invite has expired. Ask for a new one.".into()));
    }
    Ok(row)
}

#[derive(Serialize)]
struct InvitePreview {
    kind: String,
    email: String,
    role: String,
    share: Value,
    /// The project or worker name.
    target: String,
    from: String,
    expires_at: DateTime<Utc>,
    /// An account with this email exists (sign in to accept).
    account_exists: bool,
}

async fn target_name(db: &sqlx::PgPool, kind: &str, id: Option<Uuid>) -> Result<String, sqlx::Error> {
    let q = match kind {
        "project" => "SELECT name FROM projects WHERE id = $1",
        "worker" => "SELECT name FROM workers WHERE id = $1",
        "workspace" => "SELECT name FROM users WHERE id = $1",
        _ => return Ok(String::new()),
    };
    Ok(sqlx::query_scalar::<_, String>(q).bind(id).fetch_optional(db).await?.unwrap_or_default())
}

async fn preview(State(s): State<AppState>, Path(token): Path<String>) -> ApiResult<Json<InvitePreview>> {
    let i = find_invite(&s.db, &token).await?;
    let from: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(i.created_by).fetch_optional(&s.db).await?.unwrap_or_default();
    let account_exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1))").bind(&i.email).fetch_one(&s.db).await?;
    Ok(Json(InvitePreview {
        target: target_name(&s.db, &i.kind, i.target_id).await?,
        kind: i.kind,
        email: i.email,
        role: i.role,
        share: i.share,
        from,
        expires_at: i.expires_at,
        account_exists,
    }))
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct AcceptBody {
    /// For a new account.
    name: Option<String>,
    password: Option<String>,
}

/// A worker invite counts only when the machine's owner made it (an ownerless local worker: an admin).
/// An admin manages workers but may not share someone else's, and older invites may say otherwise.
async fn made_by_worker_owner(db: &sqlx::PgPool, i: &InviteRow) -> ApiResult<bool> {
    let ok: Option<bool> = sqlx::query_scalar(
        "SELECT w.owner_id = $2 OR (w.owner_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = $2 AND role = 'admin'))
         FROM workers w WHERE w.id = $1",
    )
    .bind(i.target_id)
    .bind(i.created_by)
    .fetch_optional(db)
    .await?
    .flatten();
    Ok(ok == Some(true))
}

/// Accepts an invite. Signed in: the account's email must be the invited one. Not signed in and no
/// account for that email yet: creates it (and signs in).
async fn accept(State(s): State<AppState>, actor: Option<Actor>, Path(token): Path<String>, Json(b): Json<AcceptBody>) -> ApiResult<Response> {
    let i = find_invite(&s.db, &token).await?;
    if i.kind == "worker" && !made_by_worker_owner(&s.db, &i).await? {
        return Err(AppError::Forbidden("Only the machine's owner can share it. Ask them for a new invite.".into()));
    }
    let mut new_session = None;
    let user_id = match actor {
        Some(a) => {
            if a.email.to_lowercase() != i.email.to_lowercase() {
                return Err(AppError::Forbidden(format!("This invite is for {}. Sign out and sign in as them.", i.email)));
            }
            a.id
        }
        None => {
            let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1))").bind(&i.email).fetch_one(&s.db).await?;
            if exists {
                return Err(AppError::Unauthorized(format!("Sign in as {} to accept.", i.email)));
            }
            let name = validate::name("Name", b.name.as_deref().unwrap_or(""))?;
            let hash = auth::hash_password(validate::password(b.password.as_deref().unwrap_or(""))?).await?;
            // An invited account never closes by itself: only demo accounts made from a request do.
            let id: Uuid = sqlx::query_scalar("INSERT INTO users (email, name, password_hash) VALUES (lower($1), $2, $3) RETURNING id")
                .bind(&i.email)
                .bind(name)
                .bind(hash)
                .fetch_one(&s.db)
                .await?;
            new_session = Some(auth::start_auth_session(&s.db, id).await?);
            id
        }
    };
    let mut tx = s.db.begin().await?;
    // Used once, even if two tabs accept at the same moment.
    let claimed = sqlx::query("UPDATE invites SET accepted_at = now(), accepted_by = $2 WHERE id = $1 AND accepted_at IS NULL")
        .bind(i.id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if claimed == 0 {
        return Err(AppError::Conflict("This invite was already used.".into()));
    }
    match i.kind.as_str() {
        "project" => {
            let role = Role::parse(&i.role).unwrap_or(Role::Viewer);
            sqlx::query(
                "INSERT INTO project_members (project_id, user_id, role) SELECT $1, $2, $3 FROM projects WHERE id = $1 AND owner_id IS DISTINCT FROM $2
                 ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role",
            )
            .bind(i.target_id)
            .bind(user_id)
            .bind(role.as_str())
            .execute(&mut *tx)
            .await?;
        }
        "worker" => {
            let share: Share = serde_json::from_value(i.share.clone()).map_err(|_| AppError::bad("This invite is damaged. Ask for a new one."))?;
            sqlx::query(
                "INSERT INTO worker_shares (worker_id, user_id, access, providers, max_permission_mode, project_ids, max_sessions, allow_git, cap_turns, cap_hours, allow_mcp, allow_machine)
                 SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12 FROM workers WHERE id = $1 AND owner_id IS DISTINCT FROM $2
                 ON CONFLICT (worker_id, user_id) DO UPDATE SET access = EXCLUDED.access, providers = EXCLUDED.providers,
                    max_permission_mode = EXCLUDED.max_permission_mode, project_ids = EXCLUDED.project_ids, max_sessions = EXCLUDED.max_sessions, allow_git = EXCLUDED.allow_git,
                    cap_turns = EXCLUDED.cap_turns, cap_hours = EXCLUDED.cap_hours, allow_mcp = EXCLUDED.allow_mcp, allow_machine = EXCLUDED.allow_machine",
            )
            .bind(i.target_id)
            .bind(user_id)
            .bind(&share.access)
            .bind(&share.providers)
            .bind(&share.max_permission_mode)
            .bind(&share.project_ids)
            .bind(share.max_sessions)
            .bind(share.allow_git)
            .bind(share.cap_turns)
            .bind(share.cap_hours)
            .bind(share.allow_mcp)
            .bind(share.allow_machine)
            .execute(&mut *tx)
            .await?;
        }
        "workspace" => {
            let role = Role::parse(&i.role).unwrap_or(Role::Viewer);
            sqlx::query(
                "INSERT INTO workspace_members (owner_id, user_id, role) SELECT $1, $2, $3 FROM users WHERE id = $1 AND id <> $2
                 ON CONFLICT (owner_id, user_id) DO UPDATE SET role = EXCLUDED.role",
            )
            .bind(i.target_id)
            .bind(user_id)
            .bind(role.as_str())
            .execute(&mut *tx)
            .await?;
        }
        _ => {}
    }
    tx.commit().await?;
    tell_inviter(&s, &i, user_id).await;
    let body = serde_json::json!({ "kind": i.kind, "target_id": i.target_id });
    Ok(match new_session {
        Some(t) => signed_in(&s, &t, body),
        None => Json(body).into_response(),
    })
}

/// Whoever sent an invite hears when it is accepted, so a machine's owner knows who may now run on it.
async fn tell_inviter(s: &AppState, i: &InviteRow, user: Uuid) {
    let Some(by) = i.created_by.filter(|b| *b != user) else { return };
    let name: String = sqlx::query_scalar("SELECT name FROM users WHERE id = $1").bind(user).fetch_optional(&s.db).await.ok().flatten().unwrap_or_default();
    let target = target_name(&s.db, &i.kind, i.target_id).await.unwrap_or_default();
    let (title, body, link, project_id) = match i.kind.as_str() {
        "worker" => (
            format!("{name} accepted your share of {target}"),
            "They may now use it within the share's limits. Change or remove the share under Workers → Share.".to_string(),
            "/settings/workers".to_string(),
            None,
        ),
        "project" => (format!("{name} joined {target}"), "Change their role on the project's People card.".into(), format!("/projects/{}?tab=people", i.target_id.unwrap_or_default()), i.target_id),
        "workspace" => (format!("{name} joined your workspace"), "They have their role on all your projects.".into(), "/settings/account".into(), None),
        _ => return,
    };
    crate::notify::notify(s, by, crate::notify::New { kind: "invite_accepted", title, body, link, project_id, ..Default::default() }).await;
}

/// Cancels an open invite: whoever sent it, an admin, or a manager of its project / owner of its worker.
async fn cancel_invite(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let row: Option<(String, Option<Uuid>, Option<Uuid>)> = sqlx::query_as("SELECT kind, target_id, created_by FROM invites WHERE id = $1 AND accepted_at IS NULL")
        .bind(id)
        .fetch_optional(&s.db)
        .await?;
    let (kind, target, by) = row.ok_or_else(|| AppError::not_found("Invite"))?;
    let allowed = actor.admin
        || by == Some(actor.id)
        || match (kind.as_str(), target) {
            ("project", Some(p)) => access::project_role(&s.db, &actor, p).await? == Some(Role::Manager),
            ("worker", Some(w)) => matches!(access::worker_access(&s.db, &actor, w).await?, Some(access::WorkerAccess::Owner)),
            ("workspace", Some(o)) => o == actor.id,
            _ => false,
        };
    if !allowed {
        return Err(AppError::Forbidden("You can't cancel this invite.".into()));
    }
    sqlx::query("DELETE FROM invites WHERE id = $1").bind(id).execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----- opening the app to other people -----

async fn app_network(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<NetStatus>> {
    if let Some(p) = &s.security.public {
        return Ok(Json(NetStatus { enabled: true, address: p.url.clone(), urls: vec![p.url.clone()], hosted: true }));
    }
    let setting = network::load_setting(&s.db, network::APP_KEY).await;
    let mut st = s.app_net.status(&setting);
    if !actor.admin {
        st.address.clear();
    }
    Ok(Json(st))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NetBody {
    enabled: bool,
    address: Option<String>,
}

/// Admins: let other people's browsers reach Scraptron (they must sign in), or stop that.
async fn set_app_network(State(s): State<AppState>, actor: Actor, Json(b): Json<NetBody>) -> ApiResult<Json<NetStatus>> {
    actor.require_admin()?;
    if s.security.public.is_some() {
        return Err(AppError::Conflict("This server is hosted: it is always open at its public address.".into()));
    }
    if s.web_dir.is_none() && b.enabled {
        return Err(AppError::Conflict("Build the web app first (make build) and run scraptron serve without --dev; other people get the built app.".into()));
    }
    let mut setting = network::load_setting(&s.db, network::APP_KEY).await;
    if let Some(a) = b.address {
        network::parse_address(&a)?;
        setting.address = a.trim().to_string();
    }
    setting.enabled = b.enabled;
    if b.enabled {
        let addr = network::parse_address(&setting.address)?;
        s.app_net
            .start(network::app_router(s.clone()), addr)
            .await
            .map_err(|e| AppError::Conflict(format!("Could not listen on {addr}: {e}")))?;
    } else {
        s.app_net.stop().await;
    }
    network::save_setting(&s.db, network::APP_KEY, &setting).await?;
    Ok(Json(s.app_net.status(&setting)))
}
