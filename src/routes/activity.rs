use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;
use uuid::Uuid;

use crate::access::{self, Actor};
use crate::error::ApiResult;
use crate::models::{Activity, ACTIVITY_SELECT};
use crate::state::AppState;

#[derive(Deserialize)]
pub struct Filter {
    project_id: Option<Uuid>,
    agent_id: Option<Uuid>,
    limit: Option<i64>,
}

/// Activity rows a person may see ($4 visible projects, $5 their id): their projects'
/// lines, and lines without a project that they wrote.
pub const VISIBLE: &str = "(ac.project_id = ANY($4) OR (ac.project_id IS NULL AND ac.user_id = $5))";

pub async fn list(
    State(s): State<AppState>,
    actor: Actor,
    Query(f): Query<Filter>,
) -> ApiResult<Json<Vec<Activity>>> {
    let projects = access::visible_projects(&s.db, &actor).await?;
    let limit = f.limit.unwrap_or(50).clamp(1, 500);
    let rows = sqlx::query_as::<_, Activity>(&format!(
        "{ACTIVITY_SELECT}
         WHERE ($1::uuid IS NULL OR ac.project_id = $1) AND ($2::uuid IS NULL OR ac.agent_id = $2)
           AND {VISIBLE}
         ORDER BY ac.created_at DESC, ac.id DESC LIMIT $3"
    ))
    .bind(f.project_id)
    .bind(f.agent_id)
    .bind(limit)
    .bind(&projects)
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(rows))
}
