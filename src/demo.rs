//! Demo server (`SCRAPTRON_DEMO_DAYS`): anyone may ask for an account by email, and every account made
//! there closes by itself. A day before it closes the person gets a reminder; when it closes it can no
//! longer sign in, and the scheduler deletes it with everything it made: projects (and their chats,
//! tasks, plans, sprints, notes and worktrees), agents, teams, machines, notes, tokens and sign-ins.
//!
//! With `SCRAPTRON_DEMO_SIGNUP=off` nobody signs up: an admin makes each account from a contact request
//! (`routes/demo_requests.rs`) and sends the visitor the sign-in details themselves.
//!
//! Sign-up reuses invites: the visitor invites themselves (an `account` invite with no inviter), the link
//! comes by email, and the invite page makes the account. So an address is proven before an account exists.

use axum::extract::State;
use axum::routing::post;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::auth::ClientIp;
use crate::error::{ApiResult, AppError};
use crate::routes::{account, sessions, workers};
use crate::state::AppState;

/// How long a sign-up link works.
const SIGNUP_DAYS: i32 = 1;

/// Where a closing demo account is sent to keep working.
pub fn install_url() -> String {
    format!("{}/install", site_url())
}

/// The public website (`SCRAPTRON_SITE_URL`), without a trailing slash.
fn site_url() -> String {
    let site = std::env::var("SCRAPTRON_SITE_URL").unwrap_or_else(|_| "https://scraptron.com".into());
    site.trim_end_matches('/').to_string()
}

/// Demo accounts alive at once (`SCRAPTRON_DEMO_MAX`, 200 by default); past it, sign-up waits.
pub fn max_accounts() -> i64 {
    std::env::var("SCRAPTRON_DEMO_MAX").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(200)
}

pub fn router() -> Router<AppState> {
    Router::new().route("/auth/signup", post(signup))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SignupBody {
    email: String,
}

/// `POST /api/auth/signup`: a visitor asks for a demo account. The answer is the same whether or not the
/// address has an account, so it doesn't tell who uses the demo.
async fn signup(State(s): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<SignupBody>) -> ApiResult<Json<Value>> {
    let Some(days) = s.security.demo_days.filter(|_| s.security.demo_signup) else {
        return Err(AppError::NotFound("Not found.".into()));
    };
    let Some((mailer, site)) = s.security.mailer() else {
        return Err(AppError::Conflict("Sign-up is closed for now: this server can't send email. Try again later.".into()));
    };
    let email = crate::validate::email(&b.email)?;
    let key = format!("signup:{email}");
    if s.hub.logins.blocked(&key, ip) {
        return Err(AppError::TooMany("Too many sign-ups from here. Wait 15 minutes and try again.".into()));
    }
    s.hub.logins.failed(&key, ip);
    let live: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE expires_at IS NOT NULL").fetch_one(&s.db).await?;
    if live >= max_accounts() {
        return Err(AppError::Conflict("The demo is full right now. Try again tomorrow, or install Scraptron on your own machine.".into()));
    }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = $1)").bind(&email).fetch_one(&s.db).await?;
    if !exists {
        let inv = account::insert_invite(&s.db, None, "account", None, &email, "", json!({}), SIGNUP_DAYS).await?;
        mailer.send(crate::mail::demo_signup(&email, &format!("{site}{}", inv.path), days, inv.invite.expires_at, site));
    }
    Ok(Json(json!({ "message": "Check your email: the link to finish your account is on its way." })))
}

/// Called every minute by the scheduler: reminds accounts that close within a day, and deletes closed ones.
pub async fn tick(s: &AppState) {
    if let Err(e) = remind(s).await {
        tracing::warn!("demo reminders not sent: {e}");
    }
    let due: Vec<Uuid> = match sqlx::query_scalar("SELECT id FROM users WHERE expires_at IS NOT NULL AND expires_at <= now() AND role <> 'admin' LIMIT 20").fetch_all(&s.db).await {
        Ok(v) => v,
        Err(e) => return tracing::warn!("closed demo accounts not read: {e}"),
    };
    for id in due {
        match purge(s, id).await {
            Ok(()) => tracing::info!("demo account closed and deleted"),
            Err(e) => tracing::warn!(user = %id, "demo account not deleted: {e}"),
        }
    }
}

async fn remind(s: &AppState) -> Result<(), sqlx::Error> {
    let Some((mailer, site)) = s.security.mailer() else { return Ok(()) };
    let rows: Vec<(String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "UPDATE users SET expiry_warned_at = now()
         WHERE expires_at IS NOT NULL AND expiry_warned_at IS NULL AND expires_at > now() AND expires_at <= now() + interval '1 day'
         RETURNING email, name, expires_at",
    )
    .fetch_all(&s.db)
    .await?;
    for (email, name, ends) in rows {
        mailer.send(crate::mail::demo_ending(&email, &name, ends, &install_url(), site));
    }
    Ok(())
}

/// Deletes a closed demo account and everything it made. Only an account with `expires_at` in the past
/// can go this way; a real account (no `expires_at`) never does.
pub async fn purge(s: &AppState, id: Uuid) -> Result<(), sqlx::Error> {
    let who: Option<(String, String)> = sqlx::query_as("SELECT email, name FROM users WHERE id = $1 AND expires_at IS NOT NULL AND expires_at <= now() AND role <> 'admin'")
        .bind(id)
        .fetch_optional(&s.db)
        .await?;
    let Some((email, name)) = who else { return Ok(()) };
    // Signed out, and nothing of theirs runs while it is removed.
    sqlx::query("DELETE FROM auth_sessions WHERE user_id = $1").bind(id).execute(&s.db).await?;
    sqlx::query("DELETE FROM access_tokens WHERE user_id = $1").bind(id).execute(&s.db).await?;
    sessions::stop_user_sessions(s, id, None).await;
    sqlx::query("UPDATE tasks SET status = 'approved', queued_by = NULL, updated_at = now() WHERE queued_by = $1 AND status = 'queued'").bind(id).execute(&s.db).await?;
    // Projects go with their chats, tasks, plans and notes; workers are told to remove the worktrees.
    let projects: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM projects WHERE owner_id = $1").bind(id).fetch_all(&s.db).await?;
    for p in projects {
        sessions::delete_sessions(s, sessions::Deleted::Project(p)).await?;
    }
    let agents: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM agents WHERE owner_id = $1").bind(id).fetch_all(&s.db).await?;
    for a in agents {
        sessions::delete_sessions(s, sessions::Deleted::Agent(a)).await?;
    }
    // Their machines are disconnected and forgotten (their tokens stop working).
    let machines: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE owner_id = $1 AND NOT is_local").bind(id).fetch_all(&s.db).await?;
    for w in &machines {
        workers::cut_off(s, *w).await;
    }
    let mut tx = s.db.begin().await?;
    for q in [
        "DELETE FROM sessions WHERE user_id = $1",
        // Others' projects that picked one of their accounts go back to the default login.
        "DELETE FROM project_accounts WHERE account_id IN (SELECT a.id FROM worker_accounts a JOIN workers w ON w.id = a.worker_id WHERE w.owner_id = $1 AND NOT w.is_local)",
        "DELETE FROM workers WHERE owner_id = $1 AND NOT is_local",
        "DELETE FROM teams WHERE owner_id = $1",
        "DELETE FROM plans WHERE user_id = $1",
        "DELETE FROM activity WHERE user_id = $1",
        "DELETE FROM session_queue WHERE user_id = $1",
        "DELETE FROM turns WHERE user_id = $1",
        "DELETE FROM invites WHERE created_by = $1",
    ] {
        sqlx::query(q).bind(id).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM invites WHERE lower(email) = lower($1)").bind(&email).execute(&mut *tx).await?;
    let n = sqlx::query("DELETE FROM users WHERE id = $1 AND expires_at IS NOT NULL AND expires_at <= now() AND role <> 'admin'").bind(id).execute(&mut *tx).await?.rows_affected();
    tx.commit().await?;
    if n == 1 {
        if let Some((mailer, site)) = s.security.mailer() {
            mailer.send(crate::mail::demo_closed(&email, &name, &install_url(), site));
        }
    }
    Ok(())
}
