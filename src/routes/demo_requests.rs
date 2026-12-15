//! The admins' Demo requests page: what visitors wrote in the website's contact form (`routes/contact.rs`
//! keeps it), and with demo accounts on (`SCRAPTRON_DEMO_DAYS`), a demo account made from one with a click,
//! on the same server as everyone else. The visitor gets an email with a one-time link to choose their
//! password. The account's first, random password is shown to the admin once, in case the email doesn't
//! arrive, and never mailed or kept (only its hash). The account closes after `SCRAPTRON_DEMO_DAYS`
//! (`crate::demo` reminds, closes and deletes it). Real accounts never close.
//!
//! Under `/users/…`, so neither the local token nor an access token can make accounts here; and only
//! admins see any of it (everyone else gets "not found").

use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::Actor;
use crate::auth;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/users/demo-requests", get(list))
        .route("/users/demo-requests/{id}/account", post(make_account))
        .route("/users/demo-requests/{id}/decline", post(decline))
}

#[derive(Serialize, FromRow)]
pub struct DemoRequest {
    id: Uuid,
    name: String,
    email: String,
    organization: String,
    /// The reason's id (`install`, `demo`, `other`); `reason_label` is what the form showed.
    reason: String,
    #[sqlx(skip)]
    reason_label: String,
    message: String,
    /// `new`, `approved` (an account was made) or `declined`.
    status: String,
    handled_at: Option<DateTime<Utc>>,
    /// The admin who handled it, by name.
    handled_by: Option<String>,
    /// When the account made from it closes.
    account_ends: Option<DateTime<Utc>>,
    /// That account still exists (it is deleted when it closes).
    account_open: bool,
    created_at: DateTime<Utc>,
}

const SELECT: &str = "SELECT r.id, r.name, r.email, r.organization, r.reason, r.message, r.status, r.handled_at, u.name AS handled_by,
        r.account_ends, r.user_id IS NOT NULL AS account_open, r.created_at
 FROM contact_requests r LEFT JOIN users u ON u.id = r.handled_by";

fn labelled(mut r: DemoRequest) -> DemoRequest {
    r.reason_label = crate::routes::contact::REASONS.iter().find(|(id, _)| *id == r.reason).map_or(r.reason.clone(), |(_, l)| (*l).to_string());
    r
}

fn admin_only(actor: &Actor) -> ApiResult<()> {
    if actor.admin {
        Ok(())
    } else {
        Err(AppError::not_found("Page"))
    }
}

async fn one(s: &AppState, id: Uuid) -> ApiResult<DemoRequest> {
    let row: Option<DemoRequest> = sqlx::query_as(&format!("{SELECT} WHERE r.id = $1")).bind(id).fetch_optional(&s.db).await?;
    row.map(labelled).ok_or_else(|| AppError::not_found("Request"))
}

/// `GET /api/users/demo-requests`: the latest requests, newest first.
async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<DemoRequest>>> {
    admin_only(&actor)?;
    let rows: Vec<DemoRequest> = sqlx::query_as(&format!("{SELECT} ORDER BY r.created_at DESC LIMIT 500")).fetch_all(&s.db).await?;
    Ok(Json(rows.into_iter().map(labelled).collect()))
}

/// A password for a new demo account: 16 characters without look-alikes (no 0/O, 1/l/I), about 92 bits.
fn new_password() -> String {
    use rand::Rng;
    const CHARS: &[u8] = b"abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::thread_rng();
    (0..16).map(|_| CHARS[rng.gen_range(0..CHARS.len())] as char).collect()
}

/// `POST /api/users/demo-requests/{id}/account`: makes a demo account for the request's email, closing after
/// the server's demo days, and emails the visitor. The answer says whether that went out (`emailed`) and
/// carries the password, once, for the admin to send if it didn't arrive.
async fn make_account(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    admin_only(&actor)?;
    let req = one(&s, id).await?;
    let Some(days) = s.security.demo_days else {
        return Err(AppError::Conflict("Demo accounts are off on this server (SCRAPTRON_DEMO_DAYS). Answer this request by email instead.".into()));
    };
    if req.status == "approved" {
        return Err(AppError::Conflict("An account was already made from this request.".into()));
    }
    let live: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE expires_at IS NOT NULL").fetch_one(&s.db).await?;
    if live >= crate::demo::max_accounts() {
        return Err(AppError::Conflict(format!("The demo is full: {live} accounts are open. Wait for some to close, or raise SCRAPTRON_DEMO_MAX.")));
    }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1))").bind(&req.email).fetch_one(&s.db).await?;
    if exists {
        return Err(AppError::Conflict(format!("{} already has an account here.", req.email)));
    }
    let name = crate::validate::name("Name", &req.name)?;
    let password = new_password();
    let hash = auth::hash_password(password.clone()).await?;

    let mut tx = s.db.begin().await?;
    let (user, ends): (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO users (email, name, password_hash, expires_at) VALUES (lower($1), $2, $3, now() + make_interval(days => $4::int))
         RETURNING id, expires_at",
    )
    .bind(&req.email)
    .bind(&name)
    .bind(hash)
    .bind(days)
    .fetch_one(&mut *tx)
    .await?;
    // Once, even if two admins click at the same moment.
    let n = sqlx::query("UPDATE contact_requests SET status = 'approved', handled_by = $2, handled_at = now(), user_id = $3, account_ends = $4 WHERE id = $1 AND status <> 'approved'")
        .bind(id)
        .bind(actor.id)
        .bind(user)
        .bind(ends)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(AppError::Conflict("An account was already made from this request.".into()));
    }
    tx.commit().await?;
    tracing::info!("demo account made from a contact request");
    let emailed = email_visitor(&s, actor.id, user, &req.email.to_lowercase(), &name, ends, days).await;
    let sign_in = s.security.public.as_ref().map(|p| format!("{}/", p.url)).unwrap_or_default();
    Ok(Json(json!({ "request": one(&s, id).await?, "email": req.email.to_lowercase(), "password": password, "sign_in": sign_in, "emailed": emailed })))
}

/// Tells the visitor their account is ready, with a link to choose its password that works as long as the
/// account does. False when no email went out: the account stays, and the admin sends the details.
async fn email_visitor(s: &AppState, admin: Uuid, user: Uuid, email: &str, name: &str, ends: DateTime<Utc>, days: i64) -> bool {
    let Some((mailer, site)) = s.security.mailer() else { return false };
    match super::security::create_password_link(&s.db, user, Some(admin), days as i32 * 24).await {
        Ok((path, _)) => mailer.deliver(crate::mail::demo_ready(email, name, ends, &format!("{site}{path}"), site)).await,
        Err(e) => {
            tracing::warn!("no password link for a new demo account: {e}");
            false
        }
    }
}

/// `POST /api/users/demo-requests/{id}/decline`: closes a request without an account.
async fn decline(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<DemoRequest>> {
    admin_only(&actor)?;
    let req = one(&s, id).await?;
    if req.status != "new" {
        return Err(AppError::Conflict("This request was already handled.".into()));
    }
    sqlx::query("UPDATE contact_requests SET status = 'declined', handled_by = $2, handled_at = now() WHERE id = $1 AND status = 'new'")
        .bind(id)
        .bind(actor.id)
        .execute(&s.db)
        .await?;
    Ok(Json(one(&s, id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_long_random_and_readable() {
        let a = new_password();
        let b = new_password();
        assert_eq!(a.chars().count(), 16);
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() && !"0O1lI".contains(c)), "{a}");
        assert!(crate::validate::password(&a).is_ok());
    }
}
