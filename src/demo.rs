//! Demo accounts (`SCRAPTRON_DEMO_DAYS`): an admin makes one from a visitor's contact request
//! (`routes/demo_requests.rs`), on the same server as the real accounts, and only that account closes by
//! itself (`users.expires_at`). A day before it closes the person gets a reminder; when it closes it can no
//! longer sign in, and the scheduler deletes it with everything it made: projects (and their chats,
//! tasks, plans, sprints, notes and worktrees), agents, teams, machines, notes, tokens and sign-ins.
//! A demo account can't invite anyone (`account::create_invite`), so no real person's work hangs on it.

use uuid::Uuid;

use crate::routes::{sessions, workers};
use crate::state::AppState;

/// Where a closing demo account is sent to keep working.
pub fn install_url() -> String {
    format!("{}/install", site_url())
}

/// The public website (`SCRAPTRON_SITE_URL`), without a trailing slash.
fn site_url() -> String {
    let site = std::env::var("SCRAPTRON_SITE_URL").unwrap_or_else(|_| "https://scraptron.com".into());
    site.trim_end_matches('/').to_string()
}

/// Demo accounts alive at once (`SCRAPTRON_DEMO_MAX`, 200 by default); past it, admins can't make more.
pub fn max_accounts() -> i64 {
    std::env::var("SCRAPTRON_DEMO_MAX").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(200)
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
