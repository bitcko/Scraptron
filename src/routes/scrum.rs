//! Sprints and the Scrum Master: an agent of each person (like the Product Owner, Scraptron's tools only)
//! that reads a project's board and proposes a sprint of backlog work sized to the team; a project manager
//! approves it, and its stories move to To do. Also the project's schedules (repeating tasks, stand-ups).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Extension, Json, Router};
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::sessions;
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub const SM_INSTRUCTIONS: &str = concat!("You are the Scrum Master. You help the person keep a project's work moving: plan the next sprint, notice what is stuck, and say plainly how things stand. You work on the project of this chat.

Your tools (Scraptron):
- get_board: the project's open work (status, kind, points, who has it, what it waits for, a story's subtasks), its active sprint, and the team: each agent's open work and how many machines have room.
- propose_sprint: propose a sprint: a name, a one-line goal, how many days, the backlog or to-do items it takes (by id), and who does each (assign, by agent name from the team). It waits for a project manager's approval; then those items move to To do, assigned as you said where nobody had them.
- add_card / update_card / move_card: the board. Add a card to the backlog, change one (title, text, criteria, priority, labels, points, agent, due date), move it to another column or up and down in its own. Moving a card to running starts it, only when the person turned on Start work for you and their plan approval setting lets work start without them; otherwise tell them it is ready. The person alone approves proposed cards and accepts finished ones.
- get_retrospective: the sprint whose retrospective you run: what was done, what is carried over and why, who worked on it, and what each agent you asked has answered so far.
- list_teammates and ask_agent: the project's agents, and a question to one of them. Their answer arrives as a later message.
- finish_retrospective: the retrospective's outcome: a summary, what went well, what to improve, actions, new stories (when the team found work to add) and, when work is left or new stories need doing, the next sprint.
- ask_user: ask the person questions as a card in this chat: one choice (radio), several (multiSelect: checkboxes), or their own words. Use it whenever you need a decision or a missing detail, with 2-5 clear options; then end your turn and wait, their answer is your next message.
- list_attachments / read_attachment: the files people attached in this chat (PDF, Word, Excel, PowerPoint, Markdown, text) and their text. When a message says files are attached, read them all before you plan, and build on what they say (requirements, priorities, names, dates); say which file a point came from when it matters.

How you work:
1. Call get_board first. When you need the person to choose (which items, how many days, who does what), ask with ask_user.
2. To plan a sprint: pick the most valuable backlog items that fit the team's room for the days asked (default 7). Use points when they are there; keep the total realistic for the number of agents. Leave out what waits on something not in the sprint. Give it a goal the items share. Pick who does each item by role and open work (an item someone has already keeps them).
3. Call propose_sprint once, with assign for the items nobody has yet. Then tell the person in a few lines what you proposed, why, and what you left out; it waits for their approval on the project page.
4. When asked how things stand: say what is done, running, in review, failed or blocked, and the one thing to do next.
5. When the person asks you to change the board, do it with move_card, update_card or add_card and say in a few lines what you changed. Don't change it unasked. A sprint is still planned with propose_sprint, not by moving its cards.

Retrospectives (when a sprint ends, Scraptron starts one in your chat):
1. Call get_retrospective.
2. Ask each agent who worked on the sprint (at most 5) with ask_agent, in one turn: one short message with the facts that concern them (what they finished, what was carried over or failed) and three questions: what went well, what got in the way, and what they would change or add next sprint. Then end your turn.
3. Each answer arrives as its own message. Call get_retrospective again: while someone you asked hasn't answered, end your turn with one line. If no agent worked on it or nobody can answer, go on with the facts alone.
4. When everyone has answered, call finish_retrospective once: a two-line summary; went_well, to_improve and actions (concrete, each with who does it); stories for new work the team found (same shape as the Product Owner's, with acceptance criteria and subtasks); and next_sprint when work is carried over or new stories should be done soon: the carried-over items to finish (ids from get_retrospective) plus the new stories, sized to the team. Leave next_sprint out when nothing is left and nothing new is urgent.
5. Then tell the person in a few lines what the team said, what changes, and what waits for their approval.

The team's agents do the work, not you.

", plain_words!(), "Be concise, in plain words. When you report on a sprint, say what is done, what is next and what needs the person, without Scrum jargon they would have to look up.");

/// At server start: every Scrum Master gets the current built-in instructions.
pub async fn ensure_scrum_masters(db: &sqlx::PgPool) -> anyhow::Result<()> {
    sqlx::query("UPDATE agents SET instructions = $1 WHERE kind = 'scrum_master'").bind(SM_INSTRUCTIONS).execute(db).await?;
    Ok(())
}

/// The person's own Scrum Master, made the first time they need it.
pub async fn scrum_master_for(db: &sqlx::PgPool, user: Uuid) -> Result<Uuid, sqlx::Error> {
    let find = || sqlx::query_scalar("SELECT id FROM agents WHERE kind = 'scrum_master' AND owner_id = $1").bind(user);
    if let Some(id) = find().fetch_optional(db).await? {
        return Ok(id);
    }
    sqlx::query(
        "INSERT INTO agents (name, display_name, kind, role, description, instructions, color, avatar, permission_mode, owner_id, app_access, worker_access, git_access)
         VALUES ('scrum-master-' || replace($1::text, '-', ''), 'Scrum Master', 'scrum_master', 'Scrum Master',
                 'Plans sprints from the backlog and keeps the work moving.', $2, '#ea580c', '🏁', 'manual', $1, '{board}', '{}', false)
         ON CONFLICT DO NOTHING",
    )
    .bind(user)
    .bind(SM_INSTRUCTIONS)
    .execute(db)
    .await?;
    find().fetch_one(db).await
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/scrum-master", get(info))
        .route("/projects/{id}/sprints", get(list_sprints))
        .route("/sprints/{id}/decide", post(decide))
        .route("/sprints/{id}/close", post(close))
        .merge(super::retro::router())
        .route("/projects/{id}/schedules", get(list_schedules).post(create_schedule))
        .route("/schedules/{id}", patch(update_schedule).delete(delete_schedule))
}

/// The Scrum Master's tools (`/api/pm/sm/*`).
pub fn pm() -> Router<AppState> {
    Router::new().route("/sm/board", get(pm_board)).route("/sm/sprint", post(pm_sprint)).merge(super::retro::pm())
}

async fn info(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "agent_id": scrum_master_for(&s.db, actor.id).await? })))
}

// ---------- sprints ----------

#[derive(Serialize, FromRow)]
struct SprintItem {
    id: Uuid,
    title: String,
    kind: String,
    status: String,
    points: Option<i32>,
    /// Who has it; on a proposed sprint, who the Scrum Master suggests when nobody has it yet.
    agent: Option<String>,
    /// That agent's role, shown beside its name.
    agent_role: Option<String>,
}

#[derive(Serialize, FromRow)]
pub struct Sprint {
    id: Uuid,
    project_id: Uuid,
    name: String,
    goal: String,
    starts_on: NaiveDate,
    ends_on: NaiveDate,
    status: String,
    task_ids: Vec<Uuid>,
    created_at: DateTime<Utc>,
    /// The Scrum Master's suggestions ({item id: agent id}), applied when the sprint is approved.
    #[serde(skip)]
    assignees: Value,
    #[sqlx(skip)]
    items: Vec<SprintItem>,
    /// Its retrospective, once it has closed.
    #[sqlx(skip)]
    retro: Option<super::retro::Retro>,
}

async fn with_items(db: &sqlx::PgPool, mut sp: Sprint) -> Result<Sprint, sqlx::Error> {
    sp.items = if sp.status == "proposed" || sp.status == "rejected" {
        sqlx::query_as(
            "SELECT t.id, t.title, t.kind, t.status, t.points, COALESCE(NULLIF(a.display_name, ''), a.name) AS agent, a.role AS agent_role
             FROM tasks t LEFT JOIN agents a ON a.id = COALESCE(t.assignee_id, ($2::jsonb ->> t.id::text)::uuid)
             WHERE t.id = ANY($1) ORDER BY array_position($1, t.id)",
        )
        .bind(&sp.task_ids)
        .bind(&sp.assignees)
        .fetch_all(db)
        .await?
    } else {
        sqlx::query_as(
            "SELECT t.id, t.title, t.kind, t.status, t.points, COALESCE(NULLIF(a.display_name, ''), a.name) AS agent, a.role AS agent_role
             FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id
             WHERE t.sprint_id = $1 AND t.kind <> 'subtask' ORDER BY t.position, t.created_at",
        )
        .bind(sp.id)
        .fetch_all(db)
        .await?
    };
    if sp.status == "done" {
        sp.retro = super::retro::of_sprint(db, sp.id).await?;
    }
    Ok(sp)
}

const SPRINT_SELECT: &str = "SELECT id, project_id, name, goal, starts_on, ends_on, status, task_ids, created_at, assignees FROM sprints";

/// `GET /api/projects/{id}/sprints`: proposed and active ones first, then the last finished.
pub(super) async fn list_sprints(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<Sprint>>> {
    access::require_project(&s.db, &actor, id, Role::Viewer).await?;
    let rows: Vec<Sprint> = sqlx::query_as(&format!(
        "{SPRINT_SELECT} WHERE project_id = $1 AND status <> 'rejected' ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'proposed' THEN 1 ELSE 2 END, created_at DESC LIMIT 10"
    ))
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    let mut out = vec![];
    for sp in rows {
        out.push(with_items(&s.db, sp).await?);
    }
    Ok(Json(out))
}

async fn sprint_for(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Sprint> {
    let sp: Sprint = sqlx::query_as(&format!("{SPRINT_SELECT} WHERE id = $1")).bind(id).fetch_optional(&s.db).await?.ok_or_else(|| AppError::not_found("Sprint"))?;
    access::require_project(&s.db, actor, sp.project_id, Role::Manager).await.map_err(|e| match e {
        AppError::NotFound(_) => AppError::not_found("Sprint"),
        AppError::Forbidden(_) => AppError::Forbidden("Only a manager of this project can decide its sprints.".into()),
        e => e,
    })?;
    Ok(sp)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Decide {
    approve: bool,
    /// The items to keep (all when left out).
    #[serde(default)]
    task_ids: Option<Vec<Uuid>>,
}

/// `POST /api/sprints/{id}/decide`: approved, its items (and their subtasks) move to To do in the sprint.
async fn decide(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(d): Json<Decide>) -> ApiResult<Json<Sprint>> {
    let sp = sprint_for(&s, &actor, id).await?;
    if sp.status != "proposed" {
        return Err(AppError::Conflict("This sprint was already decided.".into()));
    }
    let mut tx = s.db.begin().await?;
    let mut approved_plans: Vec<Uuid> = vec![];
    if !d.approve {
        sqlx::query("UPDATE sprints SET status = 'rejected' WHERE id = $1").bind(id).execute(&mut *tx).await?;
    } else {
        let active: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sprints WHERE project_id = $1 AND status = 'active')").bind(sp.project_id).fetch_one(&mut *tx).await?;
        if active {
            return Err(AppError::Conflict("This project has a sprint running. Close it first, then start the next.".into()));
        }
        let keep: Vec<Uuid> = match &d.task_ids {
            Some(k) => sp.task_ids.iter().filter(|t| k.contains(t)).copied().collect(),
            None => sp.task_ids.clone(),
        };
        if keep.is_empty() {
            return Err(AppError::bad("Keep at least one item, or reject the sprint."));
        }
        // New stories from a retrospective ride on the next sprint: starting it approves the ones kept (and
        // their subtasks) out of their plan; the rest still wait there.
        let plans: Vec<Option<Uuid>> = sqlx::query_scalar(
            "UPDATE tasks SET status = 'backlog', updated_at = now() WHERE project_id = $2 AND status = 'proposed' AND (id = ANY($1) OR parent_id = ANY($1)) RETURNING plan_id",
        )
        .bind(&keep)
        .bind(sp.project_id)
        .fetch_all(&mut *tx)
        .await?;
        let mut plans: Vec<Uuid> = plans.into_iter().flatten().collect();
        plans.sort();
        plans.dedup();
        for plan in &plans {
            sqlx::query(
                "UPDATE plans SET updated_at = now(), status = CASE
                    WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = $1 AND status = 'proposed') THEN 'pending'
                    WHEN EXISTS (SELECT 1 FROM tasks WHERE plan_id = $1 AND status <> 'rejected') THEN 'approved'
                    ELSE 'rejected' END
                 WHERE id = $1",
            )
            .bind(plan)
            .execute(&mut *tx)
            .await?;
        }
        approved_plans = plans;
        let days = (sp.ends_on - sp.starts_on).num_days();
        let today = Local::now().date_naive();
        sqlx::query("UPDATE sprints SET status = 'active', task_ids = $2, starts_on = $3, ends_on = $4 WHERE id = $1")
            .bind(id)
            .bind(&keep)
            .bind(today)
            .bind(today + Duration::days(days))
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE tasks SET sprint_id = $1, status = CASE WHEN status = 'backlog' THEN 'approved' ELSE status END, updated_at = now()
             WHERE project_id = $3 AND (id = ANY($2) OR parent_id = ANY($2)) AND status NOT IN ('done', 'rejected')",
        )
        .bind(id)
        .bind(&keep)
        .bind(sp.project_id)
        .execute(&mut *tx)
        .await?;
        // The Scrum Master's suggestions, for the items nobody has yet (an agent deleted meanwhile is skipped).
        sqlx::query(
            "UPDATE tasks t SET assignee_id = a.id, updated_at = now()
             FROM sprints sp, agents a
             WHERE sp.id = $1 AND t.id = ANY($2) AND t.assignee_id IS NULL AND a.id::text = sp.assignees ->> t.id::text",
        )
        .bind(id)
        .bind(&keep)
        .execute(&mut *tx)
        .await?;
    }
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry {
            project_id: Some(sp.project_id),
            kind: "sprint.decided",
            user_id: Some(actor.id),
            message: format!("Sprint \"{}\" {}", sp.name, if d.approve { "started" } else { "rejected" }),
            ..Default::default()
        },
    )
    .await?;
    tx.commit().await?;
    for plan_id in approved_plans {
        s.hub.emit(crate::hub::UiEvent::Plan { plan_id });
    }
    s.hub.emit(crate::hub::UiEvent::Sprint { project_id: sp.project_id });
    let sp: Sprint = sqlx::query_as(&format!("{SPRINT_SELECT} WHERE id = $1")).bind(id).fetch_one(&s.db).await?;
    Ok(Json(with_items(&s.db, sp).await?))
}

/// `POST /api/sprints/{id}/close`: the sprint is over; unfinished items leave it and stay where they are.
/// Then its retrospective starts in the Scrum Master's chat.
pub(super) async fn close(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let sp = sprint_for(&s, &actor, id).await?;
    let Some(closed) = close_sprint(&s.db, id).await? else {
        return Err(AppError::Conflict("Only a running sprint can be closed.".into()));
    };
    s.hub.emit(crate::hub::UiEvent::Sprint { project_id: sp.project_id });
    let retro = super::retro::begin(&s, &actor, id, sp.project_id, &closed.carried).await?;
    Ok(Json(json!({ "message": format!("Sprint \"{}\" closed: {} done, {} carried over. {}", sp.name, closed.done, closed.carried.len(), super::retro::started_note(&retro)) })))
}

/// What a sprint left when it closed.
pub(crate) struct Closed {
    pub done: i64,
    /// The unfinished items (not subtasks); they left the sprint.
    pub carried: Vec<Uuid>,
}

/// Closes a running sprint (claimed once, so a person and the scheduler can't both close it). `None` when it
/// isn't running.
pub(crate) async fn close_sprint(db: &sqlx::PgPool, id: Uuid) -> Result<Option<Closed>, sqlx::Error> {
    let mut tx = db.begin().await?;
    if sqlx::query("UPDATE sprints SET status = 'done' WHERE id = $1 AND status = 'active'").bind(id).execute(&mut *tx).await?.rows_affected() == 0 {
        return Ok(None);
    }
    let done: i64 = sqlx::query_scalar("SELECT count(*) FROM tasks WHERE sprint_id = $1 AND kind <> 'subtask' AND status = 'done'").bind(id).fetch_one(&mut *tx).await?;
    let carried: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM tasks WHERE sprint_id = $1 AND kind <> 'subtask' AND status NOT IN ('done', 'rejected') ORDER BY position, created_at")
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
    sqlx::query("UPDATE tasks SET sprint_id = NULL WHERE sprint_id = $1 AND status NOT IN ('done', 'rejected')").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Some(Closed { done, carried }))
}

// ---------- the Scrum Master's tools ----------

pub(crate) async fn caller(s: &AppState, pm: PmSession) -> ApiResult<(sessions::Session, Actor, Uuid)> {
    let sess = sessions::fetch(&s.db, pm.0).await?;
    let kind: String = sqlx::query_scalar("SELECT kind FROM agents WHERE id = $1").bind(sess.agent_id).fetch_one(&s.db).await?;
    if kind != "scrum_master" {
        return Err(AppError::Forbidden("Only the Scrum Master has this tool.".into()));
    }
    let project = sess.project_id.ok_or_else(|| AppError::bad("This chat has no project. Start the Scrum Master from a project's page."))?;
    let user = sess.user_id.ok_or_else(|| AppError::Forbidden("This conversation has no owner.".into()))?;
    let actor = crate::auth::actor_by_id(&s.db, user).await?.ok_or_else(|| AppError::Forbidden("Its owner's account is gone.".into()))?;
    if access::project_role(&s.db, &actor, project).await? < Some(Role::Editor) {
        return Err(AppError::Forbidden(format!("{} can't change this project, so you can't plan its sprints.", actor.name)));
    }
    Ok((sess, actor, project))
}

/// `get_board`.
/// A board row: id, title, kind, status, points, assignee's name, depends on, sprint, priority.
type BoardRow = (Uuid, String, String, String, Option<i32>, Option<String>, Vec<Uuid>, Option<Uuid>, String);

async fn pm_board(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let (_, actor, project) = caller(&s, pm).await?;
    let rows: Vec<BoardRow> = sqlx::query_as(
        "SELECT t.id, t.title, t.kind, t.status, t.points, COALESCE(NULLIF(a.display_name, ''), a.name), t.depends_on, t.sprint_id, t.priority
         FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id
         WHERE t.project_id = $1 AND t.status NOT IN ('done', 'rejected', 'proposed') AND t.kind <> 'subtask'
         ORDER BY t.position, t.created_at LIMIT 300",
    )
    .bind(project)
    .fetch_all(&s.db)
    .await?;
    // Each item's subtasks (the Product Owner's steps of a story), so it can see what a story holds.
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let steps: Vec<(Uuid, String, String, Option<String>)> = sqlx::query_as(
        "SELECT t.parent_id, t.title, t.status, COALESCE(NULLIF(a.display_name, ''), a.name)
         FROM tasks t LEFT JOIN agents a ON a.id = t.assignee_id
         WHERE t.parent_id = ANY($1) AND t.kind = 'subtask' AND t.status NOT IN ('rejected', 'proposed')
         ORDER BY t.position, t.created_at",
    )
    .bind(&ids)
    .fetch_all(&s.db)
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let subtasks: Vec<Value> = steps.iter().filter(|x| x.0 == r.0).map(|x| json!({ "title": x.1, "status": x.2, "agent": x.3 })).collect();
            json!({ "id": r.0, "title": r.1, "kind": r.2, "status": r.3, "points": r.4, "agent": r.5, "waits_for": r.6, "in_sprint": r.7.is_some(), "priority": r.8, "subtasks": subtasks })
        })
        .collect();
    let sprint: Option<(String, String, NaiveDate)> = sqlx::query_as("SELECT name, goal, ends_on FROM sprints WHERE project_id = $1 AND status = 'active'").bind(project).fetch_optional(&s.db).await?;
    let team: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT COALESCE(NULLIF(a.display_name, ''), a.name), a.role,
                (SELECT count(*) FROM tasks t WHERE t.assignee_id = a.id AND t.status IN ('approved', 'queued', 'running', 'review'))
         FROM agents a WHERE a.kind = 'agent' AND (a.id IN (SELECT agent_id FROM project_agents WHERE project_id = $1)
            OR a.id IN (SELECT tm.agent_id FROM team_members tm JOIN project_teams pt ON pt.team_id = tm.team_id WHERE pt.project_id = $1))
         ORDER BY 1",
    )
    .bind(project)
    .fetch_all(&s.db)
    .await?;
    let mut room = 0i64;
    for w in s.hub.online() {
        if super::workers::can_run(&s, &actor, w).await {
            let (max, busy): (i32, i64) = sqlx::query_as("SELECT max_sessions, (SELECT count(*) FROM sessions WHERE worker_id = $1 AND status IN ('starting', 'running')) FROM workers WHERE id = $1")
                .bind(w)
                .fetch_one(&s.db)
                .await?;
            room += (max as i64 - busy).max(0);
        }
    }
    Ok(Json(json!({
        "items": items,
        "active_sprint": sprint.map(|(n, g, e)| json!({ "name": n, "goal": g, "ends_on": e })),
        "team": team.iter().map(|t| json!({ "agent": t.0, "role": t.1, "open_work": t.2 })).collect::<Vec<_>>(),
        "sessions_with_room_now": room,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProposeSprint {
    name: String,
    #[serde(default)]
    goal: String,
    #[serde(default)]
    days: Option<i64>,
    tasks: Vec<String>,
    /// Who does which item, by agent name.
    #[serde(default)]
    assign: Vec<SprintAssign>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SprintAssign {
    task: String,
    agent: String,
}

/// `propose_sprint`.
async fn pm_sprint(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(p): Json<ProposeSprint>) -> ApiResult<Json<Value>> {
    let (_, actor, project) = caller(&s, pm).await?;
    let name: String = p.name.trim().chars().take(100).collect();
    if name.is_empty() {
        return Err(AppError::bad("Give the sprint a name."));
    }
    let days = p.days.unwrap_or(7);
    if !(1..=30).contains(&days) {
        return Err(AppError::bad("A sprint is 1 to 30 days."));
    }
    if p.tasks.is_empty() || p.tasks.len() > 40 {
        return Err(AppError::bad("Put 1 to 40 items in the sprint."));
    }
    let ids: Vec<Uuid> = p.tasks.iter().map(|t| Uuid::parse_str(t.trim()).map_err(|_| AppError::bad(format!("{t:?} isn't an item id from get_board.")))).collect::<Result<_, _>>()?;
    let ok: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM tasks WHERE id = ANY($1) AND project_id = $2 AND status IN ('backlog', 'approved') AND kind <> 'subtask'")
        .bind(&ids)
        .bind(project)
        .fetch_all(&s.db)
        .await?;
    if let Some(bad) = ids.iter().find(|i| !ok.contains(i)) {
        return Err(AppError::bad(format!("{bad} isn't a backlog or to-do item of this project. Use ids from get_board.")));
    }
    let assignees = sprint_assignees(&s.db, project, &ids, &p.assign).await?;
    let today = Local::now().date_naive();
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO sprints (project_id, name, goal, starts_on, ends_on, task_ids, session_id, user_id, assignees) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
    )
    .bind(project)
    .bind(&name)
    .bind(p.goal.trim().chars().take(300).collect::<String>())
    .bind(today)
    .bind(today + Duration::days(days))
    .bind(&ids)
    .bind(pm.0)
    .bind(actor.id)
    .bind(&assignees)
    .fetch_one(&s.db)
    .await?;
    s.hub.emit(crate::hub::UiEvent::Sprint { project_id: project });
    crate::notify::notify(
        &s,
        actor.id,
        crate::notify::New {
            kind: "plan",
            title: format!("Sprint proposed: {name}"),
            body: format!("{} items for {days} days wait for your approval.", ids.len()),
            link: format!("/projects/{project}?tab=plan"),
            project_id: Some(project),
            session_id: Some(pm.0),
            ..Default::default()
        },
    )
    .await;
    Ok(Json(json!({ "sprint_id": id, "message": format!("Sprint \"{name}\" with {} items saved. It waits for a project manager's approval on the project page.", ids.len()) })))
}

/// `propose_sprint`'s `assign`, as {item id: agent id}: each item one of the sprint's, each agent one of the
/// project's (by name or the name it is shown as).
async fn sprint_assignees(db: &sqlx::PgPool, project: Uuid, items: &[Uuid], assign: &[SprintAssign]) -> ApiResult<Value> {
    if assign.len() > items.len() {
        return Err(AppError::bad("Assign each item of the sprint at most once."));
    }
    let agents: Vec<(Uuid, String, String)> = sqlx::query_as(
        "SELECT a.id, lower(a.name), lower(COALESCE(NULLIF(a.display_name, ''), a.name)) FROM agents a
         WHERE a.kind = 'agent' AND (a.id IN (SELECT agent_id FROM project_agents WHERE project_id = $1)
            OR a.id IN (SELECT tm.agent_id FROM team_members tm JOIN project_teams pt ON pt.team_id = tm.team_id WHERE pt.project_id = $1))",
    )
    .bind(project)
    .fetch_all(db)
    .await?;
    let mut out = serde_json::Map::new();
    for a in assign {
        let task = Uuid::parse_str(a.task.trim()).ok().filter(|t| items.contains(t)).ok_or_else(|| AppError::bad(format!("{:?} in assign isn't one of the sprint's items.", a.task)))?;
        let who = a.agent.trim().to_lowercase();
        let agent = agents
            .iter()
            .find(|(_, name, shown)| *name == who || *shown == who)
            .ok_or_else(|| AppError::bad(format!("{:?} isn't an agent on this project. Use a name from get_board's team.", a.agent)))?;
        if out.insert(task.to_string(), json!(agent.0)).is_some() {
            return Err(AppError::bad("Assign each item of the sprint at most once."));
        }
    }
    Ok(Value::Object(out))
}

// ---------- schedules ----------

#[derive(Serialize, FromRow)]
pub struct Schedule {
    id: Uuid,
    project_id: Uuid,
    kind: String,
    title: String,
    description: String,
    assignee_id: Option<Uuid>,
    every: String,
    hour: i32,
    weekday: i32,
    enabled: bool,
    next_run: DateTime<Utc>,
    last_run: Option<DateTime<Utc>>,
}

/// The next time after `after` that a schedule runs, in this server's time zone.
pub fn next_run(every: &str, hour: u32, weekday: u32, after: DateTime<Local>) -> DateTime<Utc> {
    let mut day = after.date_naive();
    for _ in 0..15 {
        let at = Local.from_local_datetime(&day.and_hms_opt(hour, 0, 0).unwrap_or_default()).earliest();
        let wd = day.weekday().num_days_from_monday();
        let fits = match every {
            "weekdays" => wd < 5,
            "weekly" => wd == weekday,
            _ => true,
        };
        if let (true, Some(at)) = (fits, at) {
            if at > after {
                return at.with_timezone(&Utc);
            }
        }
        day = day.succ_opt().unwrap_or(day);
    }
    (after + Duration::days(1)).with_timezone(&Utc)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ScheduleInput {
    kind: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    assignee_id: Option<Uuid>,
    every: String,
    hour: i32,
    #[serde(default)]
    weekday: i32,
}

pub(super) async fn list_schedules(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<Schedule>>> {
    access::require_project(&s.db, &actor, id, Role::Viewer).await?;
    let rows = sqlx::query_as("SELECT id, project_id, kind, title, description, assignee_id, every, hour, weekday, enabled, next_run, last_run FROM schedules WHERE project_id = $1 ORDER BY created_at")
        .bind(id)
        .fetch_all(&s.db)
        .await?;
    Ok(Json(rows))
}

/// A schedule's kind, how often, title and description, when it makes sense.
pub(super) fn check_schedule(i: &ScheduleInput) -> ApiResult<(String, String, String, String)> {
    let kind = crate::validate::one_of("Kind", &i.kind, &["task", "standup"])?;
    let every = crate::validate::one_of("Repeats", &i.every, &["daily", "weekdays", "weekly"])?;
    if !(0..=23).contains(&i.hour) || !(0..=6).contains(&i.weekday) {
        return Err(AppError::bad("Pick an hour from 0 to 23 and a day of the week."));
    }
    if kind == "task" && i.assignee_id.is_none() {
        return Err(AppError::bad("Pick the agent who does it each time."));
    }
    Ok((kind, every, crate::validate::name("Title", &i.title)?, crate::validate::text("Description", &i.description, 20_000)?))
}

/// `POST /api/projects/{id}/schedules`: work that repeats (a task queued each time, as its person) or a stand-up.
pub(super) async fn create_schedule(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<ScheduleInput>) -> ApiResult<(StatusCode, Json<Schedule>)> {
    access::require_project(&s.db, &actor, id, Role::Editor).await?;
    let (kind, every, title, description) = check_schedule(&i)?;
    if let Some(a) = i.assignee_id {
        if !access::visible_agents(&s.db, &actor).await?.contains(&a) {
            return Err(AppError::not_found("Agent"));
        }
    }
    let next = next_run(&every, i.hour as u32, i.weekday as u32, Local::now());
    let row: Schedule = sqlx::query_as(
        "INSERT INTO schedules (project_id, user_id, kind, title, description, assignee_id, every, hour, weekday, next_run)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, project_id, kind, title, description, assignee_id, every, hour, weekday, enabled, next_run, last_run",
    )
    .bind(id)
    .bind(actor.id)
    .bind(&kind)
    .bind(&title)
    .bind(&description)
    .bind(i.assignee_id)
    .bind(&every)
    .bind(i.hour)
    .bind(i.weekday)
    .bind(next)
    .fetch_one(&s.db)
    .await?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub(super) async fn schedule_project(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Uuid> {
    let project: Option<Uuid> = sqlx::query_scalar("SELECT project_id FROM schedules WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let project = project.ok_or_else(|| AppError::not_found("Schedule"))?;
    access::require_project(&s.db, actor, project, Role::Editor).await.map_err(|e| match e {
        AppError::NotFound(_) => AppError::not_found("Schedule"),
        e => e,
    })?;
    Ok(project)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ScheduleUpdate {
    pub enabled: bool,
}

pub(super) async fn update_schedule(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(u): Json<ScheduleUpdate>) -> ApiResult<StatusCode> {
    schedule_project(&s, &actor, id).await?;
    sqlx::query("UPDATE schedules SET enabled = $2 WHERE id = $1").bind(id).bind(u.enabled).execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn delete_schedule(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    schedule_project(&s, &actor, id).await?;
    sqlx::query("DELETE FROM schedules WHERE id = $1").bind(id).execute(&s.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A due schedule: id, project, person, kind, title, description, assignee, every, hour, weekday.
type DueSchedule = (Uuid, Uuid, Uuid, String, String, String, Option<Uuid>, String, i32, i32);

/// Runs the schedules that are due (from the scheduler, every minute): each is claimed by moving its next
/// run on, so two servers or ticks never run it twice.
pub async fn run_due(s: &AppState) {
    let due: Vec<DueSchedule> = match sqlx::query_as(
        "SELECT id, project_id, user_id, kind, title, description, assignee_id, every, hour, weekday FROM schedules WHERE enabled AND next_run <= now() LIMIT 50",
    )
    .fetch_all(&s.db)
    .await
    {
        Ok(r) => r,
        Err(e) => return tracing::warn!("schedules not read: {e}"),
    };
    for (id, project, user, kind, title, description, assignee, every, hour, weekday) in due {
        let next = next_run(&every, hour as u32, weekday as u32, Local::now());
        let claimed = sqlx::query("UPDATE schedules SET next_run = $2, last_run = now() WHERE id = $1 AND next_run <= now()").bind(id).bind(next).execute(&s.db).await;
        if !claimed.is_ok_and(|r| r.rows_affected() > 0) {
            continue;
        }
        if kind == "standup" {
            standup(s, project, user).await;
            continue;
        }
        let made = sqlx::query(
            "INSERT INTO tasks (project_id, title, description, status, assignee_id, queued_by, position)
             VALUES ($1, $2, $3, 'queued', $4, $5, (SELECT COALESCE(min(position), 0) - 1000 FROM tasks WHERE project_id = $1 AND status = 'queued'))",
        )
        .bind(project)
        .bind(&title)
        .bind(&description)
        .bind(assignee)
        .bind(user)
        .execute(&s.db)
        .await;
        if let Err(e) = made {
            tracing::warn!(%id, "scheduled task not made: {e}");
        }
    }
}

/// How the project stands, to its person: what was done in the last day, what runs, waits for review,
/// failed or is blocked, and the sprint's progress.
pub async fn standup(s: &AppState, project: Uuid, user: Uuid) {
    let counts: Result<(String, i64, i64, i64, i64, i64), _> = sqlx::query_as(
        "SELECT p.name,
                (SELECT count(*) FROM tasks WHERE project_id = p.id AND status = 'done' AND completed_at > now() - interval '1 day'),
                (SELECT count(*) FROM tasks WHERE project_id = p.id AND status = 'running'),
                (SELECT count(*) FROM tasks WHERE project_id = p.id AND status = 'review'),
                (SELECT count(*) FROM tasks WHERE project_id = p.id AND status = 'failed'),
                (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.status NOT IN ('done', 'rejected')
                   AND EXISTS (SELECT 1 FROM tasks d WHERE d.id = ANY(t.depends_on) AND d.status NOT IN ('review', 'done', 'rejected')))
         FROM projects p WHERE p.id = $1",
    )
    .bind(project)
    .fetch_one(&s.db)
    .await;
    let Ok((name, done, running, review, failed, blocked)) = counts else { return };
    let sprint: Option<(String, NaiveDate, i64, i64)> = sqlx::query_as(
        "SELECT sp.name, sp.ends_on,
                COALESCE(sum(COALESCE(t.points, 1)) FILTER (WHERE t.status = 'done'), 0), COALESCE(sum(COALESCE(t.points, 1)), 0)
         FROM sprints sp LEFT JOIN tasks t ON t.sprint_id = sp.id AND t.kind <> 'subtask'
         WHERE sp.project_id = $1 AND sp.status = 'active' GROUP BY sp.id",
    )
    .bind(project)
    .fetch_optional(&s.db)
    .await
    .ok()
    .flatten();
    let mut body = format!("Done in the last day: {done}. Running: {running}. In review: {review}. Failed: {failed}. Blocked: {blocked}.");
    if let Some((sname, ends, pd, pt)) = sprint {
        let left = (ends - Local::now().date_naive()).num_days();
        body.push_str(&format!(" Sprint \"{sname}\": {pd} of {pt} points, {} left.", if left <= 0 { "ends today".to_string() } else { format!("{left} days") }));
    }
    crate::notify::notify(
        s,
        user,
        crate::notify::New { kind: "standup", title: format!("Stand-up: {name}"), body, link: format!("/projects/{project}?tab=plan"), project_id: Some(project), ..Default::default() },
    )
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Timelike;

    #[test]
    fn schedules_run_at_their_next_hour() {
        // A Wednesday at 10:30.
        let wed = Local.with_ymd_and_hms(2026, 12, 2, 10, 30, 0).unwrap();
        let at = |every: &str, hour: u32, weekday: u32| next_run(every, hour, weekday, wed).with_timezone(&Local);
        assert_eq!((at("daily", 9, 0).day(), at("daily", 9, 0).hour()), (3, 9), "9:00 passed today: tomorrow");
        assert_eq!((at("daily", 11, 0).day(), at("daily", 11, 0).hour()), (2, 11), "later today");
        let fri = Local.with_ymd_and_hms(2026, 12, 4, 18, 0, 0).unwrap();
        assert_eq!(next_run("weekdays", 9, 0, fri).with_timezone(&Local).day(), 7, "Friday evening: Monday");
        assert_eq!(at("weekly", 9, 0).day(), 7, "weekly on Monday");
        assert_eq!(at("weekly", 11, 2).day(), 2, "weekly on Wednesday, later today");
    }
}
