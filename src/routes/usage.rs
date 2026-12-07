//! What agents used: turns, hours of agent time, and the cost Claude Code reports (information only: on a
//! subscription it isn't a bill, and Codex reports none). Your own use over the last 30 days, others' use
//! of your machines this month against the caps you gave them, and yours on machines shared with you.

use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use serde::Serialize;
use sqlx::FromRow;

use crate::access::Actor;
use crate::error::ApiResult;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/usage", get(report))
}

/// Hours of a turn: until it ended (or now), 12 hours at most for one that never ended.
const HOURS: &str = "extract(epoch FROM (LEAST(COALESCE(t.ended_at, now()), t.started_at + interval '12 hours') - t.started_at)) / 3600";

#[derive(Serialize, FromRow)]
struct Day {
    date: String,
    turns: i64,
    hours: f64,
    cost: f64,
}

#[derive(Serialize, FromRow)]
struct Row {
    name: String,
    turns: i64,
    hours: f64,
    cost: f64,
    /// Someone else's machine, shared with you (their Claude Code or Codex login).
    shared: bool,
}

#[derive(Serialize, FromRow)]
struct ShareUse {
    worker: String,
    /// The other person: who uses your machine, or whose machine you use.
    person: String,
    turns: i64,
    hours: f64,
    cap_turns: Option<i32>,
    cap_hours: Option<i32>,
}

#[derive(Serialize)]
struct Report {
    days: Vec<Day>,
    by_project: Vec<Row>,
    by_agent: Vec<Row>,
    by_worker: Vec<Row>,
    turns: i64,
    hours: f64,
    cost: f64,
    /// Others' use of your machines this month.
    on_my_machines: Vec<ShareUse>,
    /// Your use of machines shared with you this month.
    my_shares: Vec<ShareUse>,
}

/// `GET /api/usage`.
async fn report(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Report>> {
    let days: Vec<Day> = sqlx::query_as(&format!(
        "SELECT to_char(d, 'YYYY-MM-DD') AS date, count(t.id) AS turns, COALESCE(sum({HOURS}), 0)::float8 AS hours, COALESCE(sum(t.cost_usd), 0)::float8 AS cost
         FROM generate_series(current_date - 29, current_date, interval '1 day') d
         LEFT JOIN turns t ON t.user_id = $1 AND t.started_at >= d AND t.started_at < d + interval '1 day'
         GROUP BY d ORDER BY d"
    ))
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let by = |name: &str, join: &str| {
        format!(
            "SELECT COALESCE({name}, '—') AS name, count(*) AS turns, COALESCE(sum({HOURS}), 0)::float8 AS hours, COALESCE(sum(t.cost_usd), 0)::float8 AS cost,
                    COALESCE(bool_or(w.owner_id IS DISTINCT FROM $1), false) AS shared
             FROM turns t LEFT JOIN workers w ON w.id = t.worker_id {join}
             WHERE t.user_id = $1 AND t.started_at >= current_date - 29
             GROUP BY 1 ORDER BY cost DESC, turns DESC LIMIT 20"
        )
    };
    let by_project: Vec<Row> = sqlx::query_as(&by("p.name", "LEFT JOIN projects p ON p.id = t.project_id")).bind(actor.id).fetch_all(&s.db).await?;
    let by_agent: Vec<Row> =
        sqlx::query_as(&by("COALESCE(NULLIF(a.display_name, ''), a.name)", "LEFT JOIN agents a ON a.id = t.agent_id")).bind(actor.id).fetch_all(&s.db).await?;
    let by_worker: Vec<Row> = sqlx::query_as(&by("w.name", "")).bind(actor.id).fetch_all(&s.db).await?;
    let on_my_machines: Vec<ShareUse> = sqlx::query_as(&format!(
        "SELECT w.name AS worker, u.name AS person,
                (SELECT count(*) FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS turns,
                (SELECT COALESCE(sum({HOURS}), 0)::float8 FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS hours,
                sh.cap_turns, sh.cap_hours
         FROM worker_shares sh JOIN workers w ON w.id = sh.worker_id JOIN users u ON u.id = sh.user_id
         WHERE w.owner_id = $1 ORDER BY w.name, u.name"
    ))
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let my_shares: Vec<ShareUse> = sqlx::query_as(&format!(
        "SELECT w.name AS worker, COALESCE((SELECT name FROM users WHERE id = w.owner_id), '') AS person,
                (SELECT count(*) FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS turns,
                (SELECT COALESCE(sum({HOURS}), 0)::float8 FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS hours,
                sh.cap_turns, sh.cap_hours
         FROM worker_shares sh JOIN workers w ON w.id = sh.worker_id
         WHERE sh.user_id = $1 ORDER BY w.name"
    ))
    .bind(actor.id)
    .fetch_all(&s.db)
    .await?;
    let turns = days.iter().map(|d| d.turns).sum();
    let hours = days.iter().map(|d| d.hours).sum();
    let cost = days.iter().map(|d| d.cost).sum();
    Ok(Json(Report { days, by_project, by_agent, by_worker, turns, hours, cost, on_my_machines, my_shares }))
}
