use axum::extract::State;
use axum::Json;
use serde::Serialize;
use sqlx::FromRow;

use crate::access::{self, Actor};
use crate::error::ApiResult;
use crate::models::{Activity, Task, ACTIVITY_SELECT, TASK_SELECT};
use crate::state::AppState;

#[derive(Serialize, FromRow)]
pub struct Counts {
    projects: i64,
    active_projects: i64,
    teams: i64,
    agents: i64,
    tasks_pending: i64,
    tasks_running: i64,
    tasks_review: i64,
    tasks_done: i64,
}

/// A new account's first steps, each done or not (the dashboard's checklist ticks itself).
#[derive(Serialize, FromRow)]
pub struct Setup {
    /// A machine you may run agents on is online (your own, or one shared with you).
    worker: bool,
    /// One of those has Claude Code or Codex.
    agent_tool: bool,
    agents: bool,
    projects: bool,
    /// You started a chat with an agent.
    chats: bool,
}

/// One day of the dashboard's charts: agent turns and tasks finished.
#[derive(Serialize, FromRow)]
pub struct Day {
    date: String,
    turns: i64,
    done: i64,
}

#[derive(Serialize)]
pub struct Dashboard {
    counts: Counts,
    /// The last 14 days, oldest first: turns in your projects or your own chats, and tasks finished in your projects.
    daily: Vec<Day>,
    setup: Setup,
    active_sessions: Vec<super::sessions::Session>,
    pending: Vec<Task>,
    in_progress: Vec<Task>,
    completed: Vec<Task>,
    activity: Vec<Activity>,
}

/// The dashboard for one person: only their projects (and the agents and teams they can see).
pub async fn get(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Dashboard>> {
    let projects = access::visible_projects(&s.db, &actor).await?;
    let teams = access::visible_teams(&s.db, &actor).await?;
    let agents = access::visible_agents(&s.db, &actor).await?;
    let counts = sqlx::query_as::<_, Counts>(
        "SELECT (SELECT count(*) FROM projects WHERE id = ANY($1)) AS projects,
                (SELECT count(*) FROM projects WHERE status = 'active' AND id = ANY($1)) AS active_projects,
                (SELECT count(*) FROM teams WHERE id = ANY($2)) AS teams,
                (SELECT count(*) FROM agents WHERE kind = 'agent' AND id = ANY($3)) AS agents,
                (SELECT count(*) FROM tasks WHERE status IN ('proposed', 'approved', 'queued') AND project_id = ANY($1)) AS tasks_pending,
                (SELECT count(*) FROM tasks WHERE status = 'running' AND project_id = ANY($1)) AS tasks_running,
                (SELECT count(*) FROM tasks WHERE status = 'review' AND project_id = ANY($1)) AS tasks_review,
                (SELECT count(*) FROM tasks WHERE status = 'done' AND project_id = ANY($1)) AS tasks_done",
    )
    .bind(&projects)
    .bind(&teams)
    .bind(&agents)
    .fetch_one(&s.db)
    .await?;
    let daily = sqlx::query_as::<_, Day>(
        "SELECT to_char(d, 'YYYY-MM-DD') AS date,
                (SELECT count(*) FROM turns tu WHERE tu.started_at >= d AND tu.started_at < d + interval '1 day'
                   AND (tu.project_id = ANY($1) OR tu.user_id = $2)) AS turns,
                (SELECT count(*) FROM tasks t WHERE t.status = 'done' AND t.completed_at >= d AND t.completed_at < d + interval '1 day'
                   AND t.project_id = ANY($1)) AS done
         FROM generate_series(current_date - 13, current_date, interval '1 day') d ORDER BY d",
    )
    .bind(&projects)
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let online = s.hub.online();
    let setup = sqlx::query_as::<_, Setup>(
        "WITH usable AS (
             SELECT w.tools FROM workers w
             WHERE w.id = ANY($3) AND (w.owner_id = $4 OR (w.owner_id IS NULL AND $5) OR EXISTS (SELECT 1 FROM worker_shares sh WHERE sh.worker_id = w.id AND sh.user_id = $4))
         )
         SELECT EXISTS (SELECT 1 FROM usable) AS worker,
                EXISTS (SELECT 1 FROM usable, unnest($6::text[]) AS tool WHERE tools ->> tool IS NOT NULL) AS agent_tool,
                EXISTS (SELECT 1 FROM agents WHERE kind = 'agent' AND id = ANY($2)) AS agents,
                EXISTS (SELECT 1 FROM projects WHERE id = ANY($1)) AS projects,
                EXISTS (SELECT 1 FROM sessions se JOIN agents a ON a.id = se.agent_id WHERE se.user_id = $4 AND a.kind = 'agent') AS chats",
    )
    .bind(&projects)
    .bind(&agents)
    .bind(&online)
    .bind(actor.id)
    .bind(actor.admin)
    .bind(crate::tools::Tool::IDS)
    .fetch_one(&s.db)
    .await?;
    let pending = sqlx::query_as::<_, Task>(&format!(
        "{TASK_SELECT} WHERE t.status IN ('proposed', 'approved', 'queued') AND t.project_id = ANY($1)
         ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.created_at LIMIT 8"
    ))
    .bind(&projects)
    .fetch_all(&s.db)
    .await?;
    let in_progress = sqlx::query_as::<_, Task>(&format!(
        "{TASK_SELECT} WHERE t.status IN ('running', 'review') AND t.project_id = ANY($1) ORDER BY t.updated_at DESC LIMIT 8"
    ))
    .bind(&projects)
    .fetch_all(&s.db)
    .await?;
    let completed = sqlx::query_as::<_, Task>(&format!(
        "{TASK_SELECT} WHERE t.status = 'done' AND t.project_id = ANY($1) ORDER BY t.completed_at DESC NULLS LAST LIMIT 8"
    ))
    .bind(&projects)
    .fetch_all(&s.db)
    .await?;
    let activity = sqlx::query_as::<_, Activity>(&format!(
        "{ACTIVITY_SELECT} WHERE {} ORDER BY ac.created_at DESC, ac.id DESC LIMIT 20",
        super::activity::VISIBLE.replace("$4", "$1").replace("$5", "$2")
    ))
    .bind(&projects)
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let active_sessions = sqlx::query_as::<_, super::sessions::Session>(&format!(
        "{} WHERE s.status IN ('starting', 'running')
           AND (s.project_id = ANY($1) OR (s.project_id IS NULL AND s.user_id = $2))
         ORDER BY s.updated_at DESC",
        super::sessions::SESSION_SELECT
    ))
    .bind(&projects)
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    Ok(Json(Dashboard {
        counts,
        daily,
        setup,
        active_sessions,
        pending,
        in_progress,
        completed,
        activity,
    }))
}
