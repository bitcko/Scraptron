//! The review step. A finished task waits in review: the person accepts it (and may merge its branch), or
//! sends it back to its chat with what to change. A project's reviewer agent, when set, looks first and says
//! "accept" or "changes" with the `review_task` tool; its requests go back to the chat too, at most
//! `MAX_ROUNDS` times, and the person always has the last word. The CEO Manager may send one back too
//! (`request_changes`), within the same rounds.

use axum::extract::{Path, State};
use axum::routing::post;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::sessions::{self, NewChat};
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::models::{Task, TASK_SELECT};
use crate::notify::{self, New};
use crate::state::AppState;

/// How many times a reviewer agent may send a task back before the person decides.
pub const MAX_ROUNDS: i32 = 3;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tasks/{id}/accept", post(accept))
        .route("/tasks/{id}/changes", post(changes))
        .route("/tasks/{id}/review", post(review_again))
}

/// `POST /api/tasks/{id}/review`: asks the project's reviewer again after its review failed (it wasn't
/// signed in, ran out of quota). Its earlier chat goes on when it can.
async fn review_again(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Task>> {
    let t = task_for(&s, &actor, id).await?;
    if t.status != "review" {
        return Err(AppError::Conflict("The task isn't waiting for review any more.".into()));
    }
    let reviewer: Option<Uuid> = sqlx::query_scalar("SELECT reviewer_id FROM projects WHERE id = $1").bind(t.project_id).fetch_one(&s.db).await?;
    if reviewer.is_none() {
        return Err(AppError::bad("This project has no reviewer agent. Pick one in the project's settings, or review it yourself."));
    }
    sqlx::query("UPDATE tasks SET review_verdict = '', review_note = '', review_by = '', updated_at = now() WHERE id = $1 AND review_verdict = 'failed'").bind(id).execute(&s.db).await?;
    // In its own task, so a closed connection can't leave the review claimed.
    let s2 = s.clone();
    tokio::spawn(async move { ask_reviewer(&s2, id).await }).await.map_err(|e| AppError::Internal(e.into()))??;
    Ok(Json(fetch(&s.db, id).await?))
}

/// Asks the reviewers that waited for room again (from the scheduler). One that still finds no room waits on.
pub async fn retry_waiting(s: &AppState) {
    let waiting: Vec<Uuid> = sqlx::query_scalar("UPDATE tasks SET review_waiting = false WHERE review_waiting AND status = 'review' RETURNING id")
        .fetch_all(&s.db)
        .await
        .unwrap_or_default();
    for task in waiting {
        start_review(s, task).await;
    }
}

/// The reviewer's turn about a task ended (`failed`, or `idle` without calling review_task and not waiting
/// for a teammate's answer): the task says so (with why) and offers to ask again, instead of waiting forever.
pub async fn review_ended(s: &AppState, review_session: Uuid, status: &str) {
    let why = match status {
        "failed" => None,
        "idle" => Some("It ended its turn without giving a verdict."),
        _ => return,
    };
    let marked: Result<Option<Option<Uuid>>, sqlx::Error> = sqlx::query_scalar(
        "UPDATE tasks t SET review_verdict = 'failed', review_note = COALESCE($2, LEFT(se.error, 2000)), review_by = COALESCE(NULLIF(a.display_name, ''), a.name), updated_at = now()
         FROM sessions se JOIN agents a ON a.id = se.agent_id
         WHERE se.id = $1 AND t.review_session_id = $1 AND t.status = 'review' AND t.review_verdict = '' AND se.status IN ('idle', 'failed')
           AND ($2::text IS NULL OR NOT EXISTS (SELECT 1 FROM agent_messages m WHERE m.from_session = $1 AND m.awaiting))
         RETURNING t.session_id",
    )
    .bind(review_session)
    .bind(why)
    .fetch_optional(&s.db)
    .await;
    match marked {
        Ok(Some(Some(chat))) => sessions::emit_session(s, chat).await,
        Ok(_) => {}
        Err(e) => tracing::warn!(session = %review_session, "a failed review not noted: {e}"),
    }
}

/// The reviewer agent's tool (`/api/pm/review`).
pub fn pm() -> Router<AppState> {
    Router::new().route("/review", post(pm_review))
}

async fn fetch(db: &sqlx::PgPool, id: Uuid) -> ApiResult<Task> {
    sqlx::query_as::<_, Task>(&format!("{TASK_SELECT} WHERE t.id = $1")).bind(id).fetch_optional(db).await?.ok_or_else(|| AppError::not_found("Task"))
}

/// The task, for someone who may change its project.
async fn task_for(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Task> {
    let t = fetch(&s.db, id).await?;
    access::require_project(&s.db, actor, t.project_id, Role::Editor).await.map_err(|e| match e {
        AppError::NotFound(_) => AppError::not_found("Task"),
        e => e,
    })?;
    Ok(t)
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct AcceptInput {
    /// Also merge its chat's branch into the project's base branch (git projects).
    merge: bool,
}

#[derive(serde::Serialize)]
struct Reviewed {
    message: String,
    task: Task,
}

/// `POST /api/tasks/{id}/accept`: the task is done. With `merge`, its chat's branch is merged first; a
/// conflict leaves it in review.
async fn accept(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<AcceptInput>) -> ApiResult<Json<Reviewed>> {
    let t = task_for(&s, &actor, id).await?;
    let message = accept_task(&s, &actor, &t, i.merge).await?;
    Ok(Json(Reviewed { message, task: fetch(&s.db, id).await? }))
}

/// Accepts a task in review and merges its chat's branch (the chat's **Merge into main**); what happened.
pub async fn accept_with_merge(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<String> {
    let t = task_for(s, actor, id).await?;
    accept_task(s, actor, &t, true).await
}

/// Accepts a task in review (the board's Review → Done too); what happened.
pub async fn accept_task(s: &AppState, actor: &Actor, t: &Task, merge: bool) -> ApiResult<String> {
    if t.status != "review" {
        return Err(AppError::Conflict("Only a task in review can be accepted.".into()));
    }
    let id = t.id;
    let mut message = format!("\"{}\" is done.", t.title);
    if merge {
        let chat = t.session_id.ok_or_else(|| AppError::bad("This task has no chat whose branch could be merged."))?;
        // Accepted is accepted: what the agent left uncommitted (Codex can't commit from its sandbox) goes in too.
        message = format!("{} {message}", sessions::commit_and_merge(s, actor, chat).await?);
    }
    let n = sqlx::query("UPDATE tasks SET status = 'done', completed_at = now(), updated_at = now() WHERE id = $1 AND status = 'review'")
        .bind(id)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("It isn't in review any more.".into()));
    }
    super::tasks::rollup(&s.db, id).await?;
    super::issues::issues_done(s, actor, id);
    crate::activity::log(
        &s.db,
        crate::activity::Entry { project_id: Some(t.project_id), agent_id: t.assignee_id, task_id: Some(id), kind: "task.accepted", user_id: Some(actor.id), message: format!("{} accepted \"{}\"", actor.name, t.title), detail: None },
    )
    .await?;
    tell_plan_manager(s, id, &format!("Update: {} accepted task \"{}\"; it is done.", actor.name, t.title)).await;
    if let Some(chat) = t.session_id {
        sessions::emit_session(s, chat).await;
    }
    Ok(message)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangesInput {
    comment: String,
}

/// `POST /api/tasks/{id}/changes`: back to its chat with what to change; it comes back to review when the
/// agent is done.
async fn changes(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<ChangesInput>) -> ApiResult<Json<Reviewed>> {
    let t = task_for(&s, &actor, id).await?;
    changes_task(&s, &actor, &t, &i.comment).await?;
    Ok(Json(Reviewed { message: "Sent back to its chat with your comment.".into(), task: fetch(&s.db, id).await? }))
}

/// Sends a task in review back to its chat (the board's Review → Running too).
pub async fn changes_task(s: &AppState, actor: &Actor, t: &Task, comment: &str) -> ApiResult<()> {
    if t.status != "review" {
        return Err(AppError::Conflict("Only a task in review can be sent back.".into()));
    }
    let comment = comment_of(comment)?;
    // The comment becomes the next turn of the task's chat, on its starter's machine with their tools and
    // sign-ins: only someone who may drive that chat may send it back.
    if let Some(chat) = t.session_id {
        let session = sessions::fetch(&s.db, chat).await?;
        sessions::require_driver(s, actor, &session).await?;
    }
    send_back(s, t, &actor.name, &comment, Some(actor.id), false).await
}

/// The CEO Manager sends a task in review back to its own chat (`request_changes`), as its person: the agent
/// keeps what it knows and did. It counts as a round, like the reviewer agent's, so the two together send a
/// task back at most `MAX_ROUNDS` times before the person decides.
pub async fn manager_changes(s: &AppState, actor: &Actor, id: Uuid, comment: &str) -> ApiResult<Task> {
    let t = task_for(s, actor, id).await?;
    if t.status != "review" {
        return Err(AppError::Conflict(format!(
            "\"{}\" is {}, not in review, so there is nothing to send back. Use retry_task for a failed or cancelled task, or add_to_plan for new work.",
            t.title, t.status
        )));
    }
    if t.review_rounds >= MAX_ROUNDS {
        return Err(AppError::Conflict(format!(
            "\"{}\" went back {MAX_ROUNDS} times already. Tell the CEO what is still wrong and let them decide (accept it, or send it back themselves).",
            t.title
        )));
    }
    let comment = comment_of(comment)?;
    // The comment becomes the next turn of the chat, on its starter's machine: only if its person may drive it.
    if let Some(chat) = t.session_id {
        let session = sessions::fetch(&s.db, chat).await?;
        sessions::require_driver(s, actor, &session).await?;
    }
    send_back(s, &t, "the CEO Manager", &comment, Some(actor.id), true).await?;
    fetch(&s.db, id).await
}

fn comment_of(text: &str) -> ApiResult<String> {
    let c = crate::validate::text("Comment", text.trim(), 5000)?;
    if c.is_empty() {
        return Err(AppError::bad("Say what to change."));
    }
    Ok(c)
}

/// Back to the task's chat with `comment`. Marked running before the message goes, so the turn's end brings
/// it back to review; if the message can't go, it stays in review.
async fn send_back(s: &AppState, t: &Task, by: &str, comment: &str, user: Option<Uuid>, agent_round: bool) -> ApiResult<()> {
    let chat = t.session_id.ok_or_else(|| AppError::Conflict("This task has no chat to send it back to. Start it again instead.".into()))?;
    let n = sqlx::query(
        "UPDATE tasks SET status = 'running', review_verdict = 'changes', review_note = $2, review_by = $3, review_rounds = review_rounds + $4, updated_at = now()
         WHERE id = $1 AND status = 'review'",
    )
    .bind(t.id)
    .bind(comment)
    .bind(by)
    .bind(i32::from(agent_round))
    .execute(&s.db)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("It isn't in review any more.".into()));
    }
    let prompt = format!("Changes requested on your task \"{}\" by {by}:\n\n{comment}\n\nMake them, then say briefly what you changed.", t.title);
    if let Err(e) = sessions::send_or_queue(s, chat, &prompt, user).await {
        let _ = sqlx::query("UPDATE tasks SET status = 'review', review_rounds = review_rounds - $2 WHERE id = $1 AND status = 'running'")
            .bind(t.id)
            .bind(i32::from(agent_round))
            .execute(&s.db)
            .await;
        return Err(e);
    }
    crate::activity::log(
        &s.db,
        crate::activity::Entry { project_id: Some(t.project_id), agent_id: t.assignee_id, task_id: Some(t.id), kind: "task.changes", user_id: user, message: format!("{by} asked for changes on \"{}\"", t.title), detail: None },
    )
    .await?;
    sessions::emit_session(s, chat).await;
    Ok(())
}

/// The most of a task's patch put into a review request; the reviewer reads the rest in its worktree.
const PATCH_LIMIT: usize = 60_000;

/// A task's changes for its reviewer's prompt, in a code fence longer than any run of backticks inside.
fn changes_block(stat: &str, patch: &str) -> String {
    let cut = patch.len() > PATCH_LIMIT;
    let mut end = PATCH_LIMIT.min(patch.len());
    while !patch.is_char_boundary(end) {
        end -= 1;
    }
    let shown = &patch[..end];
    let longest = shown.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest.max(2) + 1);
    let more = if cut { "\n(Only the start is shown: read the rest in its worktree if you can.)" } else { "" };
    format!("\n\nIts changes, so you don't need git or its folder to see them:\n{}\n\n{fence}diff\n{shown}\n{fence}{more}", stat.trim())
}

/// Tells the manager whose plan a task belongs to, if any. Not the Product Owner, whose stories these are:
/// it sees them done on the backlog when it next looks.
async fn tell_plan_manager(s: &AppState, task: Uuid, note: &str) {
    let pm: Option<Option<Uuid>> = sqlx::query_scalar("SELECT pl.pm_session_id FROM tasks t JOIN plans pl ON pl.id = t.plan_id AND pl.kind <> 'stories' WHERE t.id = $1")
        .bind(task)
        .fetch_optional(&s.db)
        .await
        .ok()
        .flatten();
    if let Some(Some(pm)) = pm {
        super::team::tell_manager(s, pm, note).await;
    }
}

#[derive(sqlx::FromRow)]
struct ToReview {
    title: String,
    project_id: Uuid,
    reviewer_id: Option<Uuid>,
    session_id: Option<Uuid>,
    review_rounds: i32,
    review_session_id: Option<Uuid>,
    workspace_kind: String,
    default_branch: String,
    work: Option<serde_json::Value>,
    review_verdict: String,
    review_note: String,
    review_by: String,
}

/// A task just went to review: its project's reviewer agent looks first. Not when the reviewer did the work
/// itself, and not after it sent the task back `MAX_ROUNDS` times (then the person is told it's theirs).
pub async fn start_review(s: &AppState, task: Uuid) {
    if let Err(e) = ask_reviewer(s, task).await {
        tracing::warn!(%task, "the reviewer could not be asked: {e:?}");
    }
}

/// `try_review`, one call per task at a time. A call that comes while another is at it leaves it to that
/// one, which looks once more if it asked nobody. Two at once would start two reviewer chats: the end of
/// the task's turn and a reviewer picked meanwhile both ask, and fetching the changes takes a while.
async fn ask_reviewer(s: &AppState, task: Uuid) -> ApiResult<()> {
    if !s.hub.begin_review(task) {
        return Ok(());
    }
    let mut first = None;
    loop {
        let r = try_review(s, task).await;
        let again = s.hub.end_review(task, matches!(r, Ok(true)));
        match (&first, r) {
            (None, r) => first = Some(r),
            (Some(_), Err(e)) => tracing::warn!(%task, "the reviewer could not be asked: {e:?}"),
            (Some(_), Ok(_)) => {}
        }
        if !again {
            break;
        }
    }
    first.unwrap_or(Ok(false)).map(|_| ())
}

/// Asks the project's reviewer about the task, if it should be. True when it was dealt with (asked, or the
/// person told it's theirs), false when nobody was asked: there is no reviewer, or it waits for room.
async fn try_review(s: &AppState, task: Uuid) -> ApiResult<bool> {
    let r: Option<ToReview> = sqlx::query_as(
        "SELECT t.title, t.project_id, p.reviewer_id, t.session_id, t.review_rounds, t.review_session_id, p.workspace_kind, p.default_branch, t.work,
                t.review_verdict, t.review_note, t.review_by
         FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = $1 AND t.status = 'review'",
    )
    .bind(task)
    .fetch_optional(&s.db)
    .await?;
    let Some(r) = r else { return Ok(false) };
    let (Some(reviewer), Some(chat)) = (r.reviewer_id, r.session_id) else { return Ok(false) };
    let work = sessions::fetch(&s.db, chat).await?;
    if work.agent_id == reviewer {
        return Ok(false);
    }
    let Some(user) = work.user_id else { return Ok(false) };
    if r.review_rounds >= MAX_ROUNDS {
        notify::notify(
            s,
            user,
            New {
                kind: "task_done",
                title: format!("Your call: {}", r.title),
                body: format!("The reviewer sent it back {MAX_ROUNDS} times. Accept it, or say what to change."),
                link: format!("/projects/{}?tab=board", r.project_id),
                session_id: Some(chat),
                project_id: Some(r.project_id),
                agent_id: Some(work.agent_id),
            },
        )
        .await;
        return Ok(true);
    }
    let actor = crate::auth::actor_by_id(&s.db, user).await?.ok_or_else(|| AppError::bad("The task's person is gone."))?;
    let place = if r.workspace_kind == "git" && !work.branch.is_empty() {
        // Its agent may not have committed (Codex can't): then the branch alone doesn't show the work.
        let dirty = r.work.as_ref().is_some_and(|w| w["dirty"] == serde_json::Value::Bool(true));
        let mut p = format!(
            " Its work is on the branch `{b}`: compare it with `{base}` (`git diff {base}...{b}`, `git log {base}..{b}`). Its worktree is `{wt}`: if you can't run git, read the files there.",
            b = work.branch,
            base = r.default_branch,
            wt = work.worktree
        );
        if dirty {
            p.push_str(" Some of its changes aren't committed yet (its agent may not be able to commit; the person commits them): review the files in its worktree as they are (`git -C <worktree> status` and `diff`), and don't send it back only because they aren't committed.");
        }
        p
    } else {
        " Its work is in this folder: look at the files as they are now.".to_string()
    };
    // The reviewer's chat may not run git or read outside its own folder (its permission mode), so the
    // changes come along when its worker can say what they are.
    let place = if r.workspace_kind == "git" && !work.branch.is_empty() {
        match tokio::time::timeout(std::time::Duration::from_secs(10), sessions::diff_of(s, &actor, chat)).await {
            Ok(Ok(d)) if d.ok && !d.patch.trim().is_empty() => format!("{place}{}", changes_block(&d.stat, &d.patch)),
            _ => place,
        }
    } else {
        place
    };
    let who: String = sqlx::query_scalar("SELECT COALESCE(NULLIF(display_name, ''), name) FROM agents WHERE id = $1").bind(work.agent_id).fetch_one(&s.db).await?;
    let round = if r.review_rounds > 0 { format!(" It went back {} time(s) already; this is round {}.", r.review_rounds, r.review_rounds + 1) } else { String::new() };
    // What it was last sent back for (by the reviewer or a person): the work changed since any earlier verdict.
    let since = if r.review_verdict == "changes" || (r.review_verdict.is_empty() && !r.review_note.is_empty()) {
        format!(
            "\n\nSince you last looked, {by} sent it back with: \"{note}\". It has changed since, so any earlier verdict no longer counts: check that this was done, and give a new verdict.",
            by = r.review_by,
            note = r.review_note
        )
    } else {
        String::new()
    };
    let prompt = format!(
        "Review the task \"{title}\" (task id {task}), which {who} just finished.{place}{round}{since}\n\n\
         Check it against the task and your own standards. Don't change any files: you only review.\n\
         Then call the review_task tool once: verdict \"accept\" if it is good to go, or \"changes\" with a comment that says exactly what to fix. The person decides after you.",
        title = r.title,
        who = who,
    );
    // The same reviewer chat each round, while it lasts.
    if let Some(rs) = r.review_session_id {
        if sessions::fetch(&s.db, rs).await.is_ok_and(|x| x.agent_id == reviewer) {
            return sessions::send_or_queue(s, rs, &prompt, None).await.map(|_| true);
        }
    }
    // On the machine that did the work, so its branch or folder is there.
    let mut c = NewChat::new(reviewer, Some(r.project_id), &prompt);
    c.worker = work.worker_id;
    c.auto = true;
    let id = match sessions::start_chat(s, &actor, c).await {
        Ok(id) => id,
        // Its machine is full or away: the review waits, and the scheduler asks again when there is room.
        Err(AppError::Conflict(_)) => {
            sqlx::query("UPDATE tasks SET review_waiting = true WHERE id = $1 AND status = 'review'").bind(task).execute(&s.db).await?;
            sessions::emit_session(s, chat).await;
            // Not dealt with: the scheduler may have taken the mark off again by now and left the task to
            // this call (`retry_waiting`), which then has to look once more, or nobody ever would.
            return Ok(false);
        }
        Err(e) => return Err(e),
    };
    sqlx::query("UPDATE tasks SET review_session_id = $2, review_waiting = false WHERE id = $1").bind(task).bind(id).execute(&s.db).await?;
    Ok(true)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewInput {
    task: String,
    verdict: String,
    #[serde(default)]
    comment: String,
}

/// `review_task`: the reviewer agent's verdict on the task it was asked to review.
async fn pm_review(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(i): Json<ReviewInput>) -> ApiResult<Json<Value>> {
    let me = sessions::fetch(&s.db, pm.0).await?;
    let task = Uuid::parse_str(i.task.trim()).map_err(|_| AppError::bad("Use the task id from the review request."))?;
    let asked: Option<Option<Uuid>> = sqlx::query_scalar("SELECT review_session_id FROM tasks WHERE id = $1").bind(task).fetch_optional(&s.db).await?;
    if asked.flatten() != Some(pm.0) {
        return Err(AppError::bad("You weren't asked to review that task. Use the task id from the review request."));
    }
    let t = fetch(&s.db, task).await?;
    if t.status != "review" {
        return Err(AppError::Conflict("That task isn't waiting for review any more. End your turn.".into()));
    }
    let by: String = sqlx::query_scalar("SELECT COALESCE(NULLIF(display_name, ''), name) FROM agents WHERE id = $1").bind(me.agent_id).fetch_one(&s.db).await?;
    match i.verdict.trim() {
        "accept" => {
            let note = crate::validate::text("Comment", i.comment.trim(), 5000)?;
            sqlx::query("UPDATE tasks SET review_verdict = 'accepted', review_note = $2, review_by = $3, updated_at = now() WHERE id = $1 AND status = 'review'")
                .bind(task)
                .bind(&note)
                .bind(&by)
                .execute(&s.db)
                .await?;
            if let (Some(user), Some(chat)) = (me.user_id, t.session_id) {
                notify::notify(
                    &s,
                    user,
                    New {
                        kind: "task_done",
                        title: format!("{by} approved: {}", t.title),
                        body: "It's yours to accept.".into(),
                        link: format!("/projects/{}?tab=board", t.project_id),
                        session_id: Some(chat),
                        project_id: Some(t.project_id),
                        agent_id: t.assignee_id,
                    },
                )
                .await;
                sessions::emit_session(&s, chat).await;
            }
            Ok(Json(json!("Noted. The person makes the final call. End your turn now.")))
        }
        "changes" => {
            let comment = comment_of(&i.comment).map_err(|_| AppError::bad("Say in the comment exactly what to change."))?;
            if t.review_rounds >= MAX_ROUNDS {
                return Err(AppError::Conflict(format!("This task already went back {MAX_ROUNDS} times; the person decides now. End your turn.")));
            }
            send_back(&s, &t, &by, &comment, None, true).await?;
            Ok(Json(json!("Sent back with your comment. You'll be asked again when it's done. End your turn now.")))
        }
        _ => Err(AppError::bad("verdict must be \"accept\" or \"changes\".")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_patch_is_cut_and_says_so() {
        let short = changes_block(" a | 1 +", "+x\n");
        assert!(short.contains("```diff\n+x\n") && !short.contains("Only the start"), "{short}");
        let long = "+é".repeat(PATCH_LIMIT);
        let cut = changes_block("", &long);
        assert!(cut.len() < PATCH_LIMIT + 300 && cut.contains("Only the start"));
    }
}
