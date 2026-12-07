//! The activity log: one line per thing that happened, shown on the dashboard and project pages.

use sqlx::PgExecutor;
use uuid::Uuid;

#[derive(Default)]
pub struct Entry<'a> {
    pub project_id: Option<Uuid>,
    pub agent_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub kind: &'a str,
    pub message: String,
    /// Who did it, when a person did.
    pub user_id: Option<Uuid>,
    /// For a change to the company's structure: what it was before and after (`{"before": …, "after": …}`).
    pub detail: Option<serde_json::Value>,
}

pub async fn log<'e>(db: impl PgExecutor<'e>, e: Entry<'_>) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO activity (project_id, agent_id, task_id, kind, message, user_id, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)")
        .bind(e.project_id)
        .bind(e.agent_id)
        .bind(e.task_id)
        .bind(e.kind)
        .bind(e.message)
        .bind(e.user_id)
        .bind(e.detail)
        .execute(db)
        .await?;
    Ok(())
}
