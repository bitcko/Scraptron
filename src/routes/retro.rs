//! Sprint retrospectives. When a sprint closes (a project manager closes it, or its end date passes), its
//! retrospective starts in the Scrum Master's chat on the project: the Scrum Master reads how the sprint went
//! (`get_retrospective`), asks the agents who worked on it what went well and what to change (`ask_agent`;
//! their answers come back as messages), and finishes it (`finish_retrospective`) with a report, new stories
//! (a plan of kind `stories`) and, when work is left, the next sprint with that work carried over. Both wait
//! for a project manager's approval; starting that sprint approves the new stories it takes.

use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Duration, Local, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::product_owner::{save_stories, Story};
use super::sessions::{start_chat, NewChat};
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

/// A waiting retrospective (its chat couldn't start) is tried again this often.
const RETRY_MINUTES: i64 = 10;

#[derive(Serialize, FromRow, Clone, Debug)]
pub struct Retro {
    id: Uuid,
    sprint_id: Uuid,
    status: String,
    session_id: Option<Uuid>,
    /// The sprint's unfinished items when it closed.
    carried_ids: Vec<Uuid>,
    summary: String,
    went_well: Vec<String>,
    to_improve: Vec<String>,
    actions: Vec<String>,
    report: String,
    plan_id: Option<Uuid>,
    next_sprint_id: Option<Uuid>,
    error: String,
    created_at: DateTime<Utc>,
    finished_at: Option<DateTime<Utc>>,
}

const RETRO_SELECT: &str =
    "SELECT id, sprint_id, status, session_id, carried_ids, summary, went_well, to_improve, actions, report, plan_id, next_sprint_id, error, created_at, finished_at FROM retrospectives";

pub fn router() -> Router<AppState> {
    Router::new().route("/sprints/{id}/retro", post(start))
}

/// The Scrum Master's retrospective tools (`/api/pm/sm/retro`).
pub fn pm() -> Router<AppState> {
    Router::new().route("/sm/retro", get(pm_retro).post(pm_finish))
}

pub async fn of_sprint(db: &sqlx::PgPool, sprint: Uuid) -> Result<Option<Retro>, sqlx::Error> {
    sqlx::query_as(&format!("{RETRO_SELECT} WHERE sprint_id = $1")).bind(sprint).fetch_optional(db).await
}

/// One line on how the retrospective started, for the person who closed the sprint.
pub fn started_note(r: &Retro) -> String {
    if r.status == "running" {
        "The Scrum Master is running its retrospective with the team.".into()
    } else {
        format!("Its retrospective starts when the Scrum Master can run ({}).", r.error.trim_end_matches('.'))
    }
}

/// A sprint closed: its retrospective, started in the Scrum Master's chat when it can be (else it waits and
/// is tried again). `actor` is whose Scrum Master runs it.
pub async fn begin(s: &AppState, actor: &Actor, sprint: Uuid, project: Uuid, carried: &[Uuid]) -> ApiResult<Retro> {
    sqlx::query("INSERT INTO retrospectives (sprint_id, project_id, user_id, carried_ids) VALUES ($1, $2, $3, $4) ON CONFLICT (sprint_id) DO NOTHING")
        .bind(sprint)
        .bind(project)
        .bind(actor.id)
        .bind(carried)
        .execute(&s.db)
        .await?;
    launch(s, actor, sprint).await
}

/// Starts the Scrum Master's chat for a waiting retrospective (claimed first, so it starts once).
async fn launch(s: &AppState, actor: &Actor, sprint: Uuid) -> ApiResult<Retro> {
    let claimed: Option<(Uuid, Uuid, String)> = sqlx::query_as(
        "UPDATE retrospectives r SET status = 'running', tried_at = now(), user_id = $2 FROM sprints sp
         WHERE r.sprint_id = $1 AND sp.id = r.sprint_id AND r.status = 'waiting' RETURNING r.id, r.project_id, sp.name",
    )
    .bind(sprint)
    .bind(actor.id)
    .fetch_optional(&s.db)
    .await?;
    if let Some((id, project, name)) = claimed {
        let prompt = format!(
            "The sprint \"{name}\" has ended. Run its retrospective: call get_retrospective, ask the agents who worked on it what went well and what to change, then call finish_retrospective."
        );
        let started = match super::scrum::scrum_master_for(&s.db, actor.id).await {
            Ok(sm) => start_chat(s, actor, NewChat { auto: true, ..NewChat::new(sm, Some(project), &prompt) }).await,
            Err(e) => Err(e.into()),
        };
        match started {
            Ok(session) => {
                sqlx::query("UPDATE retrospectives SET session_id = $2, error = '' WHERE id = $1").bind(id).bind(session).execute(&s.db).await?;
            }
            Err(e) => {
                tracing::info!(%sprint, "retrospective waits: {e}");
                sqlx::query("UPDATE retrospectives SET status = 'waiting', error = $2 WHERE id = $1").bind(id).bind(e.to_string()).execute(&s.db).await?;
            }
        }
        s.hub.emit(crate::hub::UiEvent::Sprint { project_id: project });
    }
    of_sprint(&s.db, sprint).await?.ok_or_else(|| AppError::not_found("Retrospective"))
}

/// `POST /api/sprints/{id}/retro`: start (or start again) a closed sprint's retrospective: when it waits,
/// or its chat was stopped or failed before it finished.
async fn start(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Retro>> {
    let sp: Option<(Uuid, String)> = sqlx::query_as("SELECT project_id, status FROM sprints WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let (project, status) = sp.ok_or_else(|| AppError::not_found("Sprint"))?;
    access::require_project(&s.db, &actor, project, Role::Editor).await.map_err(|e| match e {
        AppError::NotFound(_) => AppError::not_found("Sprint"),
        e => e,
    })?;
    if status != "done" {
        return Err(AppError::Conflict("A sprint's retrospective starts when the sprint is closed.".into()));
    }
    match of_sprint(&s.db, id).await? {
        // Closed before retrospectives existed.
        None => return Ok(Json(begin(&s, &actor, id, project, &[]).await?)),
        Some(r) if r.status == "done" => return Err(AppError::Conflict("This retrospective is already finished.".into())),
        Some(r) if r.status == "running" => {
            let gone: bool = sqlx::query_scalar("SELECT NOT EXISTS (SELECT 1 FROM sessions WHERE id = $1 AND status IN ('starting', 'running', 'idle'))")
                .bind(r.session_id)
                .fetch_one(&s.db)
                .await?;
            if !gone {
                return Err(AppError::Conflict("The Scrum Master is running this retrospective. Open its chat to follow it.".into()));
            }
            sqlx::query("UPDATE retrospectives SET status = 'waiting' WHERE id = $1 AND status = 'running'").bind(r.id).execute(&s.db).await?;
        }
        Some(_) => {}
    }
    Ok(Json(launch(&s, &actor, id).await?))
}

/// From the scheduler, every minute: running sprints whose last day has passed close (and their
/// retrospectives start), and waiting retrospectives are tried again now and then.
pub async fn tick(s: &AppState) {
    let today = Local::now().date_naive();
    let ended: Vec<(Uuid, Uuid, String, Option<Uuid>)> = match sqlx::query_as(
        "SELECT sp.id, sp.project_id, sp.name, COALESCE(sp.user_id, p.owner_id) FROM sprints sp JOIN projects p ON p.id = sp.project_id
         WHERE sp.status = 'active' AND sp.ends_on < $1 LIMIT 20",
    )
    .bind(today)
    .fetch_all(&s.db)
    .await
    {
        Ok(r) => r,
        Err(e) => return tracing::warn!("ended sprints not read: {e}"),
    };
    for (id, project, name, user) in ended {
        let Ok(Some(closed)) = super::scrum::close_sprint(&s.db, id).await else { continue };
        let Some(actor) = person(s, user).await else { continue };
        let note = match begin(s, &actor, id, project, &closed.carried).await {
            Ok(r) => started_note(&r),
            Err(e) => format!("Its retrospective didn't start: {e}"),
        };
        crate::notify::notify(
            s,
            actor.id,
            crate::notify::New {
                kind: "plan",
                title: format!("Sprint ended: {name}"),
                body: format!("{} done, {} carried over. {note}", closed.done, closed.carried.len()),
                link: format!("/projects/{project}?tab=plan"),
                project_id: Some(project),
                ..Default::default()
            },
        )
        .await;
    }
    let waiting: Vec<(Uuid, Option<Uuid>)> = sqlx::query_as("SELECT sprint_id, user_id FROM retrospectives WHERE status = 'waiting' AND tried_at < now() - $1 * interval '1 minute' LIMIT 20")
        .bind(RETRY_MINUTES as i32)
        .fetch_all(&s.db)
        .await
        .unwrap_or_default();
    for (sprint, user) in waiting {
        sqlx::query("UPDATE retrospectives SET tried_at = now() WHERE sprint_id = $1").bind(sprint).execute(&s.db).await.ok();
        if let Some(actor) = person(s, user).await {
            if let Err(e) = launch(s, &actor, sprint).await {
                tracing::warn!(%sprint, "retrospective not started: {e}");
            }
        }
    }
}

async fn person(s: &AppState, user: Option<Uuid>) -> Option<Actor> {
    crate::auth::actor_by_id(&s.db, user?).await.ok().flatten()
}

// ---------- the Scrum Master's tools ----------

/// The retrospective this Scrum Master chat runs: its own, or the project's open one (which this chat then
/// takes over, e.g. after the person asked in another chat).
async fn this_retro(s: &AppState, session: Uuid, project: Uuid) -> ApiResult<Retro> {
    if let Some(r) = sqlx::query_as::<_, Retro>(&format!("{RETRO_SELECT} WHERE session_id = $1 AND status <> 'done' ORDER BY created_at DESC LIMIT 1")).bind(session).fetch_optional(&s.db).await? {
        return Ok(r);
    }
    let open: Option<Retro> = sqlx::query_as(&format!("{RETRO_SELECT} WHERE project_id = $1 AND status <> 'done' ORDER BY created_at DESC LIMIT 1")).bind(project).fetch_optional(&s.db).await?;
    let r = open.ok_or_else(|| AppError::bad("No retrospective is open on this project. One starts when a sprint is closed."))?;
    sqlx::query("UPDATE retrospectives SET session_id = $2, status = 'running', error = '' WHERE id = $1").bind(r.id).bind(session).execute(&s.db).await?;
    s.hub.emit(crate::hub::UiEvent::Sprint { project_id: project });
    Ok(Retro { session_id: Some(session), status: "running".into(), ..r })
}

#[derive(FromRow)]
struct Facts {
    name: String,
    goal: String,
    starts_on: NaiveDate,
    ends_on: NaiveDate,
}

#[derive(FromRow, Serialize)]
struct Item {
    id: Uuid,
    title: String,
    status: String,
    points: Option<i32>,
    agent: Option<String>,
    review_rounds: i32,
    review_note: String,
}

async fn done_items(db: &sqlx::PgPool, sprint: Uuid) -> Result<Vec<Item>, sqlx::Error> {
    sqlx::query_as(
        "SELECT t.id, t.title, t.status, t.points, COALESCE(NULLIF(a.display_name, ''), a.name) AS agent, t.review_rounds, t.review_note
         FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id WHERE t.sprint_id = $1 AND t.kind <> 'subtask' AND t.status = 'done' ORDER BY t.position, t.created_at",
    )
    .bind(sprint)
    .fetch_all(db)
    .await
}

async fn carried_items(db: &sqlx::PgPool, ids: &[Uuid]) -> Result<Vec<Item>, sqlx::Error> {
    sqlx::query_as(
        "SELECT t.id, t.title, t.status, t.points, COALESCE(NULLIF(a.display_name, ''), a.name) AS agent, t.review_rounds, t.review_note
         FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id WHERE t.id = ANY($1) ORDER BY array_position($1, t.id)",
    )
    .bind(ids)
    .fetch_all(db)
    .await
}

#[derive(FromRow, Serialize, Clone)]
struct Said {
    to: String,
    asked: String,
    answer: Option<String>,
}

/// What the Scrum Master asked teammates in this retrospective, and their answers so far.
async fn discussion(db: &sqlx::PgPool, r: &Retro) -> Result<Vec<Said>, sqlx::Error> {
    sqlx::query_as(
        "SELECT COALESCE(NULLIF(a.display_name, ''), a.name, 'a teammate') AS to, m.message AS asked, m.reply AS answer
         FROM agent_messages m LEFT JOIN agents a ON a.id = m.to_agent
         WHERE m.from_session = $1 AND m.created_at >= $2 ORDER BY m.created_at",
    )
    .bind(r.session_id)
    .bind(r.created_at)
    .fetch_all(db)
    .await
}

/// `get_retrospective`.
async fn pm_retro(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let (_, _, project) = super::scrum::caller(&s, pm).await?;
    let r = this_retro(&s, pm.0, project).await?;
    let f: Facts = sqlx::query_as("SELECT name, goal, starts_on, ends_on FROM sprints WHERE id = $1").bind(r.sprint_id).fetch_one(&s.db).await?;
    let done = done_items(&s.db, r.sprint_id).await?;
    let carried = carried_items(&s.db, &r.carried_ids).await?;
    let pts = |v: &[Item]| v.iter().map(|i| i.points.unwrap_or(1) as i64).sum::<i64>();
    let team: Vec<(String, String, String, i64, i64)> = sqlx::query_as(
        "SELECT a.name, COALESCE(NULLIF(a.display_name, ''), a.name), a.role,
                count(*) FILTER (WHERE t.status = 'done'), count(*) FILTER (WHERE t.status <> 'done')
         FROM tasks t JOIN agents a ON a.id = t.assignee_id
         WHERE a.kind = 'agent' AND t.status <> 'rejected' AND (t.sprint_id = $1 OR t.id = ANY($2) OR t.parent_id = ANY($2))
         GROUP BY a.id ORDER BY 2",
    )
    .bind(r.sprint_id)
    .bind(&r.carried_ids)
    .fetch_all(&s.db)
    .await?;
    let said = discussion(&s.db, &r).await?;
    let waiting: Vec<&str> = said.iter().filter(|m| m.answer.is_none()).map(|m| m.to.as_str()).collect();
    let next = if said.is_empty() && !team.is_empty() {
        "Ask each agent in `team` (by name, with ask_agent) what went well, what got in the way and what to change, then end your turn.".to_string()
    } else if !waiting.is_empty() {
        format!("Still waiting for {}. End your turn; their answers arrive as messages.", waiting.join(", "))
    } else {
        "Call finish_retrospective.".to_string()
    };
    Ok(Json(json!({
        "sprint": { "name": f.name, "goal": f.goal, "from": f.starts_on, "to": f.ends_on, "points_done": pts(&done), "points_planned": pts(&done) + pts(&carried) },
        "done": done,
        "carried_over": carried,
        "team": team.iter().map(|t| json!({ "name": t.0, "shown_as": t.1, "role": t.2, "items_done": t.3, "items_open": t.4 })).collect::<Vec<_>>(),
        "discussion": said.iter().map(|m| json!({ "to": m.to, "asked": m.asked, "answer": m.answer.as_ref().map(|a| a.chars().take(4000).collect::<String>()) })).collect::<Vec<_>>(),
        "next": next,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NextSprint {
    name: String,
    #[serde(default)]
    goal: String,
    #[serde(default)]
    days: Option<i64>,
    /// Carried-over (or other open) items, by id.
    #[serde(default)]
    tasks: Vec<String>,
    /// Put this retrospective's new stories in it too (the default).
    #[serde(default = "yes")]
    with_new_stories: bool,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Finish {
    summary: String,
    #[serde(default)]
    went_well: Vec<String>,
    #[serde(default)]
    to_improve: Vec<String>,
    #[serde(default)]
    actions: Vec<String>,
    #[serde(default)]
    stories: Vec<Story>,
    #[serde(default)]
    next_sprint: Option<NextSprint>,
}

/// A list of short points: trimmed, none empty, at most 10 of 500 characters.
fn points_list(what: &str, v: &[String]) -> ApiResult<Vec<String>> {
    if v.len() > 10 {
        return Err(AppError::bad(format!("Keep {what} to 10 points.")));
    }
    for x in v {
        crate::validate::tool_markup(what, x)?;
    }
    Ok(v.iter().map(|x| x.trim().chars().take(500).collect::<String>()).filter(|x| !x.is_empty()).collect())
}

/// `finish_retrospective`: its outcome, the report, new stories and the next sprint.
async fn pm_finish(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Finish>) -> ApiResult<Json<Value>> {
    let (_, actor, project) = super::scrum::caller(&s, pm).await?;
    let r = this_retro(&s, pm.0, project).await?;
    let summary: String = b.summary.trim().chars().take(1000).collect();
    if summary.is_empty() {
        return Err(AppError::bad("Give the retrospective a short summary."));
    }
    crate::validate::tool_markup("summary", &b.summary)?;
    let went_well = points_list("went_well", &b.went_well)?;
    let to_improve = points_list("to_improve", &b.to_improve)?;
    let actions = points_list("actions", &b.actions)?;
    let next_ids: Vec<Uuid> = match &b.next_sprint {
        Some(n) => n.tasks.iter().map(|t| Uuid::parse_str(t.trim()).map_err(|_| AppError::bad(format!("{t:?} isn't an item id from get_retrospective.")))).collect::<Result<_, _>>()?,
        None => vec![],
    };
    if let Some(n) = &b.next_sprint {
        if n.name.trim().is_empty() {
            return Err(AppError::bad("Give the next sprint a name."));
        }
        if !(1..=30).contains(&n.days.unwrap_or(7)) {
            return Err(AppError::bad("A sprint is 1 to 30 days."));
        }
        let ok: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM tasks WHERE id = ANY($1) AND project_id = $2 AND status NOT IN ('done', 'rejected', 'proposed') AND kind <> 'subtask'")
            .bind(&next_ids)
            .bind(project)
            .fetch_all(&s.db)
            .await?;
        if let Some(bad) = next_ids.iter().find(|i| !ok.contains(i)) {
            return Err(AppError::bad(format!("{bad} isn't an open item of this project. Use ids from get_retrospective (carried_over) or get_board.")));
        }
        let new = if n.with_new_stories { b.stories.len() } else { 0 };
        if next_ids.len() + new == 0 || next_ids.len() + new > 40 {
            return Err(AppError::bad("Put 1 to 40 items in the next sprint (carried-over items and new stories)."));
        }
    }

    let mut tx = s.db.begin().await?;
    // Finished once, even if the tool is called twice at the same moment.
    let open: bool = sqlx::query_scalar("SELECT status <> 'done' FROM retrospectives WHERE id = $1 FOR UPDATE").bind(r.id).fetch_one(&mut *tx).await?;
    if !open {
        return Err(AppError::Conflict("This retrospective is already finished.".into()));
    }
    let f: Facts = sqlx::query_as("SELECT name, goal, starts_on, ends_on FROM sprints WHERE id = $1").bind(r.sprint_id).fetch_one(&mut *tx).await?;
    let saved = if b.stories.is_empty() {
        None
    } else {
        let why = format!("New work from the retrospective of {}", f.name);
        Some(save_stories(&s, &mut tx, &actor, project, pm.0, &why, &summary, &b.stories, "Scrum Master (retrospective)").await?)
    };
    let mut next: Option<(Uuid, String, usize, i64)> = None;
    if let Some(n) = &b.next_sprint {
        let mut ids = next_ids.clone();
        if n.with_new_stories {
            ids.extend(saved.iter().flat_map(|x| x.story_ids.iter().copied()));
        }
        let days = n.days.unwrap_or(7);
        let name: String = n.name.trim().chars().take(100).collect();
        let today = Local::now().date_naive();
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO sprints (project_id, name, goal, starts_on, ends_on, task_ids, session_id, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
        )
        .bind(project)
        .bind(&name)
        .bind(n.goal.trim().chars().take(300).collect::<String>())
        .bind(today)
        .bind(today + Duration::days(days))
        .bind(&ids)
        .bind(pm.0)
        .bind(actor.id)
        .fetch_one(&mut *tx)
        .await?;
        next = Some((id, name, ids.len(), days));
    }
    let done = done_items(&s.db, r.sprint_id).await?;
    let carried = carried_items(&s.db, &r.carried_ids).await?;
    let said = discussion(&s.db, &r).await?;
    let new_titles: Vec<(String, Option<i32>)> = b.stories.iter().map(|x| (x.title.trim().to_string(), x.points)).collect();
    let text = report(&Report {
        sprint: &f.name,
        goal: &f.goal,
        summary: &summary,
        done: &done.iter().map(|i| (i.title.clone(), i.points)).collect::<Vec<_>>(),
        carried: &carried.iter().map(|i| (i.title.clone(), i.status.clone())).collect::<Vec<_>>(),
        went_well: &went_well,
        to_improve: &to_improve,
        actions: &actions,
        said: &said.iter().map(|m| (m.to.clone(), m.answer.clone())).collect::<Vec<_>>(),
        new_stories: &new_titles,
        next: next.as_ref().map(|(_, n, c, d)| (n.as_str(), *c, *d)),
    });
    sqlx::query(
        "UPDATE retrospectives SET status = 'done', summary = $2, went_well = $3, to_improve = $4, actions = $5, report = $6, plan_id = $7, next_sprint_id = $8,
             error = '', finished_at = now() WHERE id = $1",
    )
    .bind(r.id)
    .bind(&summary)
    .bind(&went_well)
    .bind(&to_improve)
    .bind(&actions)
    .bind(&text)
    .bind(saved.as_ref().map(|x| x.plan_id))
    .bind(next.as_ref().map(|x| x.0))
    .execute(&mut *tx)
    .await?;
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry { project_id: Some(project), kind: "sprint.retro", user_id: Some(actor.id), message: format!("Retrospective of \"{}\": {summary}", f.name), ..Default::default() },
    )
    .await?;
    tx.commit().await?;
    if let Some(x) = &saved {
        s.hub.emit(crate::hub::UiEvent::Plan { plan_id: x.plan_id });
    }
    s.hub.emit(crate::hub::UiEvent::Sprint { project_id: project });
    let mut waits = vec![];
    if let Some(x) = &saved {
        waits.push(format!("{} new {}", x.story_ids.len(), if x.story_ids.len() == 1 { "story" } else { "stories" }));
    }
    if let Some((_, name, count, _)) = &next {
        waits.push(format!("the next sprint \"{name}\" ({count} items)"));
    }
    let body = if waits.is_empty() { summary.clone() } else { format!("{summary} Waiting for your approval: {}.", waits.join(" and ")) };
    crate::notify::notify(
        &s,
        actor.id,
        crate::notify::New {
            kind: "plan",
            title: format!("Retrospective ready: {}", f.name),
            body: body.chars().take(600).collect(),
            link: format!("/projects/{project}?tab=plan"),
            project_id: Some(project),
            session_id: Some(pm.0),
            ..Default::default()
        },
    )
    .await;
    let mut msg = format!("The retrospective of \"{}\" is saved with its report.", f.name);
    if !waits.is_empty() {
        msg.push_str(&format!(" Waiting for a project manager's approval on the project page: {}.", waits.join(" and ")));
    }
    if let Some(x) = &saved {
        if !x.unknown.is_empty() {
            msg.push_str(&format!(" These agents were not found, so those subtasks are unassigned: {}.", x.unknown.join(", ")));
        }
    }
    Ok(Json(json!({ "message": msg, "plan_id": saved.as_ref().map(|x| x.plan_id), "next_sprint_id": next.map(|x| x.0) })))
}

/// What goes into a retrospective's report.
struct Report<'a> {
    sprint: &'a str,
    goal: &'a str,
    summary: &'a str,
    /// Title and points.
    done: &'a [(String, Option<i32>)],
    /// Title and status.
    carried: &'a [(String, String)],
    went_well: &'a [String],
    to_improve: &'a [String],
    actions: &'a [String],
    /// Who was asked, and their answer (none when they didn't answer).
    said: &'a [(String, Option<String>)],
    /// Title and points.
    new_stories: &'a [(String, Option<i32>)],
    /// Name, items and days.
    next: Option<(&'a str, usize, i64)>,
}

/// The report, as Markdown (shown with the app's safe Markdown renderer).
fn report(r: &Report) -> String {
    let pts = |v: &[(String, Option<i32>)]| v.iter().map(|x| x.1.unwrap_or(1) as i64).sum::<i64>();
    let one_line = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ");
    let list = |out: &mut String, title: &str, v: &[String], none: &str| {
        out.push_str(&format!("\n## {title}\n\n"));
        if v.is_empty() {
            out.push_str(&format!("{none}\n"));
        }
        for x in v {
            out.push_str(&format!("- {}\n", one_line(x)));
        }
    };
    let mut out = format!("# Retrospective: {}\n\n", one_line(r.sprint));
    if !r.goal.trim().is_empty() {
        out.push_str(&format!("**Goal:** {}\n\n", one_line(r.goal)));
    }
    out.push_str(&format!("{}\n\n", r.summary.trim()));
    out.push_str(&format!("**Result:** {} done ({} points), {} carried over.\n", r.done.len(), pts(r.done), r.carried.len()));
    list(&mut out, "What went well", r.went_well, "Nothing noted.");
    list(&mut out, "What to improve", r.to_improve, "Nothing noted.");
    list(&mut out, "Actions", r.actions, "None.");
    out.push_str("\n## What the team said\n\n");
    if r.said.is_empty() {
        out.push_str("No agent was asked.\n");
    }
    for (who, answer) in r.said {
        match answer {
            Some(a) => {
                let a: String = a.trim().chars().take(1500).collect();
                out.push_str(&format!("**{}**\n\n{}\n\n", one_line(who), a.lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n")));
            }
            None => out.push_str(&format!("**{}** didn't answer.\n\n", one_line(who))),
        }
    }
    if !r.done.is_empty() {
        list(&mut out, "Done", &r.done.iter().map(|d| d.0.clone()).collect::<Vec<_>>(), "");
    }
    if !r.carried.is_empty() {
        list(&mut out, "Carried over", &r.carried.iter().map(|c| format!("{} ({})", c.0, c.1)).collect::<Vec<_>>(), "");
    }
    if !r.new_stories.is_empty() {
        list(&mut out, "New stories", &r.new_stories.iter().map(|n| match n.1 { Some(p) => format!("{} ({p} points)", n.0), None => n.0.clone() }).collect::<Vec<_>>(), "");
    }
    out.push_str("\n## Next sprint\n\n");
    match r.next {
        Some((name, items, days)) => out.push_str(&format!("**{}**: {items} items for {days} days, waiting for approval.\n", one_line(name))),
        None => out.push_str("None proposed.\n"),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_report_says_what_happened_and_what_is_next() {
        let done = vec![("Sign up".to_string(), Some(5)), ("Log in".to_string(), None)];
        let carried = vec![("Dark mode".to_string(), "review".to_string())];
        let said = vec![("Sara".to_string(), Some("Tests were slow.\nMore fixtures please.".to_string())), ("Omar".to_string(), None)];
        let text = report(&Report {
            sprint: "Sprint 1",
            goal: "People can sign up",
            summary: "Most of it shipped.",
            done: &done,
            carried: &carried,
            went_well: &["Small stories".into()],
            to_improve: &["Slow tests".into()],
            actions: &["Sara: speed up the tests".into()],
            said: &said,
            new_stories: &[("Faster test fixtures".into(), Some(3))],
            next: Some(("Sprint 2", 2, 7)),
        });
        for want in [
            "# Retrospective: Sprint 1",
            "**Goal:** People can sign up",
            "**Result:** 2 done (6 points), 1 carried over.",
            "- Small stories",
            "- Slow tests",
            "- Sara: speed up the tests",
            "**Sara**\n\n> Tests were slow.\n> More fixtures please.",
            "**Omar** didn't answer.",
            "- Dark mode (review)",
            "- Faster test fixtures (3 points)",
            "**Sprint 2**: 2 items for 7 days, waiting for approval.",
        ] {
            assert!(text.contains(want), "{want:?} not in:\n{text}");
        }
        let empty = report(&Report { sprint: "S", goal: "", summary: "x", done: &[], carried: &[], went_well: &[], to_improve: &[], actions: &[], said: &[], new_stories: &[], next: None });
        assert!(empty.contains("No agent was asked.") && empty.contains("None proposed.") && !empty.contains("**Goal:**"), "{empty}");
    }
}
