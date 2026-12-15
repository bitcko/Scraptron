//! Account security: two-factor sign-in (authenticator app + recovery codes) and password resets.
//!
//! Scraptron sends no email, so "forgot password" is a request that admins see; an admin (or the
//! server owner with `scraptron reset-link`) makes a one-hour reset link and passes it on.

use std::time::{Duration, Instant};

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::account::{me, signed_in};
use crate::access::Actor;
use crate::auth::{self, ClientIp};
use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use crate::{totp, validate};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/login/2fa", post(login_code))
        .route("/auth/2fa", get(two_factor))
        .route("/auth/2fa/setup", post(setup))
        .route("/auth/2fa/enable", post(enable))
        .route("/auth/2fa/disable", post(disable))
        .route("/auth/2fa/recovery", post(new_recovery))
        .route("/auth/forgot", post(forgot))
        .route("/auth/reset/{token}", get(reset_preview).post(reset))
        .route("/users/resets", get(reset_requests))
        .route("/users/{id}/reset", post(make_reset_link))
        .route("/users/{id}/2fa", delete(admin_disable))
}

const TICKET_TTL: Duration = Duration::from_secs(5 * 60);
const TICKET_TRIES: u32 = 5;
const RESET_HOURS: i32 = 1;

// ----- two-step sign-in -----

/// A sign-in waiting for its two-factor code (the password was right). Returns the ticket.
pub fn new_ticket(s: &AppState, user: Uuid) -> String {
    let t = auth::new_token();
    let mut m = s.hub.tickets.lock().unwrap();
    m.retain(|_, (_, at, _)| at.elapsed() < TICKET_TTL);
    m.insert(auth::sha256_hex(&t), (user, Instant::now(), 0));
    t
}

#[derive(FromRow)]
struct TotpRow {
    totp_secret: Option<String>,
    totp_enabled_at: Option<DateTime<Utc>>,
    totp_last_step: i64,
    recovery_codes: Vec<String>,
}

async fn totp_row(db: &sqlx::PgPool, user: Uuid) -> Result<TotpRow, sqlx::Error> {
    sqlx::query_as("SELECT totp_secret, totp_enabled_at, totp_last_step, recovery_codes FROM users WHERE id = $1").bind(user).fetch_one(db).await
}

/// Checks an authenticator code (or, with `recovery`, a one-time recovery code) and uses it up.
async fn check_code(s: &AppState, user: Uuid, code: &str, recovery: bool, pending: bool) -> ApiResult<bool> {
    let r = totp_row(&s.db, user).await?;
    if !pending && r.totp_enabled_at.is_none() {
        return Ok(true); // nothing to check
    }
    let Some(secret) = r.totp_secret.as_deref().and_then(|x| s.security.secrets.open(x)) else {
        return Err(AppError::Conflict("Two-factor sign-in can't be checked (the server's secret.key changed). Ask an admin to turn it off for you.".into()));
    };
    if let Some(step) = totp::verify(&secret, code, totp::now_step(), r.totp_last_step as u64) {
        // Only one sign-in per code: the step is claimed atomically.
        let n = sqlx::query("UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_last_step < $2").bind(user).bind(step as i64).execute(&s.db).await?.rows_affected();
        return Ok(n == 1);
    }
    if recovery {
        let h = totp::recovery_hash(code);
        if r.recovery_codes.contains(&h) {
            let n = sqlx::query("UPDATE users SET recovery_codes = array_remove(recovery_codes, $2) WHERE id = $1 AND $2 = ANY(recovery_codes)").bind(user).bind(&h).execute(&s.db).await?.rows_affected();
            return Ok(n == 1);
        }
    }
    Ok(false)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CodeBody {
    ticket: String,
    /// Six digits from the app, or a recovery code.
    code: String,
}

async fn login_code(State(s): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<CodeBody>) -> ApiResult<Response> {
    let key = auth::sha256_hex(&b.ticket);
    let user = {
        let m = s.hub.tickets.lock().unwrap();
        match m.get(&key) {
            Some((u, at, tries)) if at.elapsed() < TICKET_TTL && *tries < TICKET_TRIES => *u,
            _ => return Err(AppError::Unauthorized("This sign-in expired. Enter your password again.".into())),
        }
    };
    let a = auth::actor_by_id(&s.db, user).await?.ok_or_else(|| AppError::Unauthorized("Sign in again.".into()))?;
    if s.hub.logins.blocked(&a.email, ip) {
        return Err(AppError::TooMany("Too many failed sign-ins. Wait 15 minutes and try again.".into()));
    }
    if !check_code(&s, user, &b.code, true, false).await? {
        if let Some(t) = s.hub.tickets.lock().unwrap().get_mut(&key) {
            t.2 += 1;
        }
        s.hub.logins.failed(&a.email, ip);
        return Err(AppError::Unauthorized("That code is not right (or was already used). Try the newest one from your app.".into()));
    }
    s.hub.tickets.lock().unwrap().remove(&key);
    s.hub.logins.succeeded(&a.email);
    let token = auth::start_auth_session(&s.db, user).await?;
    let body = me(&s.db, &a).await?;
    Ok(signed_in(&s, &token, body))
}

// ----- turning it on and off -----

#[derive(Serialize)]
struct TwoFactor {
    enabled: bool,
    recovery_left: usize,
}

async fn two_factor(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<TwoFactor>> {
    let r = totp_row(&s.db, actor.id).await?;
    Ok(Json(TwoFactor { enabled: r.totp_enabled_at.is_some(), recovery_left: r.recovery_codes.len() }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PasswordBody {
    password: String,
}

async fn check_password(s: &AppState, user: Uuid, password: String) -> ApiResult<()> {
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(user).fetch_one(&s.db).await?;
    if auth::verify_password(password, Some(hash)).await {
        Ok(())
    } else {
        Err(AppError::bad("Your password is not right."))
    }
}

/// Step 1: a new secret (not active until a code from the app confirms it).
async fn setup(State(s): State<AppState>, actor: Actor, Json(b): Json<PasswordBody>) -> ApiResult<Json<Value>> {
    check_password(&s, actor.id, b.password).await?;
    if totp_row(&s.db, actor.id).await?.totp_enabled_at.is_some() {
        return Err(AppError::Conflict("Two-factor sign-in is already on. Turn it off first to use another phone.".into()));
    }
    let secret = totp::new_secret();
    sqlx::query("UPDATE users SET totp_secret = $2, totp_last_step = 0 WHERE id = $1").bind(actor.id).bind(s.security.secrets.seal(&secret)).execute(&s.db).await?;
    let uri = totp::uri(&secret, &actor.email, "Scraptron");
    Ok(Json(json!({ "secret": totp::base32(&secret), "uri": uri, "qr_svg": totp::qr_svg(&uri) })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EnableBody {
    code: String,
}

/// Step 2: a code from the app proves it is set up; turns it on and returns recovery codes (once).
async fn enable(State(s): State<AppState>, actor: Actor, Json(b): Json<EnableBody>) -> ApiResult<Json<Value>> {
    let r = totp_row(&s.db, actor.id).await?;
    if r.totp_enabled_at.is_some() {
        return Err(AppError::Conflict("Two-factor sign-in is already on.".into()));
    }
    if r.totp_secret.is_none() {
        return Err(AppError::bad("Start again: scan the QR code first."));
    }
    if !check_code(&s, actor.id, &b.code, false, true).await? {
        return Err(AppError::bad("That code is not right. Check the time on your phone and enter the newest code."));
    }
    let codes = totp::recovery_codes();
    let hashes: Vec<String> = codes.iter().map(|c| totp::recovery_hash(c)).collect();
    sqlx::query("UPDATE users SET totp_enabled_at = now(), recovery_codes = $2 WHERE id = $1").bind(actor.id).bind(&hashes).execute(&s.db).await?;
    Ok(Json(json!({ "recovery_codes": codes })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DisableBody {
    password: String,
    code: String,
}

async fn disable(State(s): State<AppState>, actor: Actor, Json(b): Json<DisableBody>) -> ApiResult<StatusCode> {
    check_password(&s, actor.id, b.password).await?;
    if !check_code(&s, actor.id, &b.code, true, false).await? {
        return Err(AppError::bad("That code is not right."));
    }
    clear(&s.db, actor.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn clear(db: &sqlx::PgPool, user: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, recovery_codes = '{}', totp_last_step = 0 WHERE id = $1").bind(user).execute(db).await?;
    Ok(())
}

/// New recovery codes (the old ones stop working).
async fn new_recovery(State(s): State<AppState>, actor: Actor, Json(b): Json<PasswordBody>) -> ApiResult<Json<Value>> {
    check_password(&s, actor.id, b.password).await?;
    if totp_row(&s.db, actor.id).await?.totp_enabled_at.is_none() {
        return Err(AppError::bad("Turn on two-factor sign-in first."));
    }
    let codes = totp::recovery_codes();
    let hashes: Vec<String> = codes.iter().map(|c| totp::recovery_hash(c)).collect();
    sqlx::query("UPDATE users SET recovery_codes = $2 WHERE id = $1").bind(actor.id).bind(&hashes).execute(&s.db).await?;
    Ok(Json(json!({ "recovery_codes": codes })))
}

/// Admins: turn off someone's two-factor sign-in (lost phone and recovery codes).
async fn admin_disable(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    actor.require_admin()?;
    clear(&s.db, id).await?;
    crate::activity::log(&s.db, crate::activity::Entry { kind: "user.2fa_off", message: "Two-factor sign-in turned off by an admin".into(), user_id: Some(actor.id), ..Default::default() }).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ----- forgot / reset password -----

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ForgotBody {
    email: String,
}

/// Anyone: ask for a reset. Always answers the same way, so it doesn't tell who has an account.
async fn forgot(State(s): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<ForgotBody>) -> ApiResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    if s.hub.logins.blocked(&format!("forgot:{email}"), ip) {
        return Err(AppError::TooMany("Too many requests. Wait 15 minutes and try again.".into()));
    }
    s.hub.logins.failed(&format!("forgot:{email}"), ip);
    let user: Option<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM users WHERE lower(email) = $1 AND (expires_at IS NULL OR expires_at > now())").bind(&email).fetch_optional(&s.db).await?;
    // A server that sends email mails the link itself.
    if let (Some((u, name)), Some((mailer, site))) = (&user, s.security.mailer()) {
        let (path, _) = create_reset_link(&s.db, *u, None).await?;
        mailer.send(crate::mail::reset(&email, name, &format!("{site}{path}"), site));
        return Ok(Json(json!({ "message": "If that email has an account, a link to choose a new password is on its way. Check your inbox." })));
    }
    if s.security.mailer().is_some() {
        return Ok(Json(json!({ "message": "If that email has an account, a link to choose a new password is on its way. Check your inbox." })));
    }
    if let Some((u, _)) = user {
        sqlx::query(
            "INSERT INTO password_resets (user_id) SELECT $1 WHERE NOT EXISTS
               (SELECT 1 FROM password_resets WHERE user_id = $1 AND token_hash IS NULL AND used_at IS NULL)",
        )
        .bind(u)
        .execute(&s.db)
        .await?;
        tracing::info!("password reset requested for {email}: an admin can make the link on the People page (or run `scraptron reset-link {email}`)");
    }
    Ok(Json(json!({ "message": "If that email has an account, your admins see the request and can send you a reset link." })))
}

#[derive(Serialize, FromRow)]
struct ResetRequest {
    user_id: Uuid,
    name: String,
    email: String,
    created_at: DateTime<Utc>,
}

async fn reset_requests(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<ResetRequest>>> {
    actor.require_admin()?;
    Ok(Json(
        sqlx::query_as(
            "SELECT r.user_id, u.name, u.email, max(r.created_at) AS created_at FROM password_resets r JOIN users u ON u.id = r.user_id
             WHERE r.token_hash IS NULL AND r.used_at IS NULL GROUP BY r.user_id, u.name, u.email ORDER BY created_at",
        )
        .fetch_all(&s.db)
        .await?,
    ))
}

/// Makes a one-hour reset link for `user` (replacing older ones). Returns its path.
pub async fn create_reset_link(db: &sqlx::PgPool, user: Uuid, by: Option<Uuid>) -> Result<(String, DateTime<Utc>), sqlx::Error> {
    create_password_link(db, user, by, RESET_HOURS).await
}

/// A link to choose `user`'s password that works once, for `hours` (a new demo account's first password
/// has longer than a reset). Replaces older ones. Returns its path.
pub async fn create_password_link(db: &sqlx::PgPool, user: Uuid, by: Option<Uuid>, hours: i32) -> Result<(String, DateTime<Utc>), sqlx::Error> {
    let token = auth::new_token();
    let mut tx = db.begin().await?;
    // Open requests are answered, and older links stop working.
    sqlx::query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL").bind(user).execute(&mut *tx).await?;
    let expires: DateTime<Utc> = sqlx::query_scalar(
        "INSERT INTO password_resets (user_id, token_hash, created_by, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4)) RETURNING expires_at",
    )
    .bind(user)
    .bind(auth::sha256_hex(&token))
    .bind(by)
    .bind(hours)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok((format!("/reset/{token}"), expires))
}

async fn make_reset_link(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    actor.require_admin()?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)").bind(id).fetch_one(&s.db).await?;
    if !exists {
        return Err(AppError::not_found("User"));
    }
    let (path, expires_at) = create_reset_link(&s.db, id, Some(actor.id)).await?;
    Ok(Json(json!({ "path": path, "expires_at": expires_at })))
}

async fn find_reset(db: &sqlx::PgPool, token: &str) -> ApiResult<(Uuid, Uuid, String, String)> {
    let row: Option<(Uuid, Uuid, String, String)> = sqlx::query_as(
        "SELECT r.id, u.id, u.email, u.name FROM password_resets r JOIN users u ON u.id = r.user_id
         WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now()",
    )
    .bind(auth::sha256_hex(token))
    .fetch_optional(db)
    .await?;
    row.ok_or_else(|| AppError::NotFound("This link is not valid any more (it was used already, or it is too old). Ask for a new one.".into()))
}

async fn reset_preview(State(s): State<AppState>, Path(token): Path<String>) -> ApiResult<Json<Value>> {
    let (_, _, email, name) = find_reset(&s.db, &token).await?;
    Ok(Json(json!({ "email": email, "name": name })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ResetBody {
    password: String,
}

/// Sets a new password from a reset link. Every browser is signed out; two-factor stays as it was.
async fn reset(State(s): State<AppState>, Path(token): Path<String>, Json(b): Json<ResetBody>) -> ApiResult<StatusCode> {
    let password = validate::password(&b.password)?;
    let (reset_id, user, _, _) = find_reset(&s.db, &token).await?;
    let hash = auth::hash_password(password).await?;
    let mut tx = s.db.begin().await?;
    let n = sqlx::query("UPDATE password_resets SET used_at = now() WHERE id = $1 AND used_at IS NULL").bind(reset_id).execute(&mut *tx).await?.rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("This reset link was already used.".into()));
    }
    sqlx::query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1").bind(user).bind(hash).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM auth_sessions WHERE user_id = $1").bind(user).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
