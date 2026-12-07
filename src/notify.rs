//! In-app notifications: a row per person and event, pushed live to that person's browser.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::json;
use sqlx::FromRow;
use uuid::Uuid;

use crate::hub::UiEvent;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct Notification {
    pub id: Uuid,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub link: String,
    pub session_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub agent_id: Option<Uuid>,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

pub const SELECT: &str = "SELECT id, kind, title, body, link, session_id, project_id, agent_id, read_at, created_at FROM notifications";

#[derive(Default)]
pub struct New<'a> {
    pub kind: &'a str,
    pub title: String,
    pub body: String,
    pub link: String,
    pub session_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub agent_id: Option<Uuid>,
}

fn clip(s: &str, n: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > n { format!("{}…", flat.chars().take(n - 1).collect::<String>()) } else { flat }
}

/// Saves a notification for `user` and pushes it to their open browsers. Never fails the caller.
pub async fn notify(s: &AppState, user: Uuid, n: New<'_>) {
    let row: Result<Notification, _> = sqlx::query_as(
        "INSERT INTO notifications (user_id, kind, title, body, link, session_id, project_id, agent_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, kind, title, body, link, session_id, project_id, agent_id, read_at, created_at",
    )
    .bind(user)
    .bind(n.kind)
    .bind(clip(&n.title, 140))
    .bind(clip(&n.body, 300))
    .bind(&n.link)
    .bind(n.session_id)
    .bind(n.project_id)
    .bind(n.agent_id)
    .fetch_one(&s.db)
    .await;
    match row {
        Ok(row) => {
            to_devices(s, user, &row).await;
            s.hub.emit(UiEvent::Notification { user_id: user, notification: json!(row) })
        }
        Err(e) => tracing::warn!("notification not saved: {e}"),
    }
}

/// The kinds a person may have shown on their own machines, in the order the app lists them.
pub const DEVICE_KINDS: &[&str] = &["question", "task_done", "task_failed", "plan", "task_overdue", "cap_reached", "invite_accepted", "reply", "error", "agent_message", "standup", "worker_tools", "manager_note"];

/// Shows the notification on the person's own online machines that show notifications, when they want
/// this kind there. Admins' machine is also this server's own worker (it has no owner).
async fn to_devices(s: &AppState, user: Uuid, n: &Notification) {
    let online = s.hub.online();
    if online.is_empty() {
        return;
    }
    let workers: Vec<Uuid> = sqlx::query_scalar(
        "SELECT w.id FROM workers w JOIN users u ON u.id = $1
         WHERE w.id = ANY($3) AND w.notify AND $2 = ANY(u.device_kinds)
           AND (w.owner_id = u.id OR (w.owner_id IS NULL AND u.role = 'admin'))",
    )
    .bind(user)
    .bind(&n.kind)
    .bind(&online)
    .fetch_all(&s.db)
    .await
    .unwrap_or_default();
    for w in workers {
        s.hub.send(w, crate::protocol::ServerMsg::Notify { title: n.title.clone(), body: n.body.clone() });
    }
}

/// Cards past their due date and not done: their project's owner hears of each once (moving the date
/// tells again). Called by the scheduler every minute.
pub async fn overdue(s: &AppState) {
    let rows: Vec<(Uuid, String, Uuid, Uuid)> = match sqlx::query_as(
        "UPDATE tasks t SET overdue_told_at = now() FROM projects p
         WHERE p.id = t.project_id AND p.owner_id IS NOT NULL AND t.due_at < now() AND t.overdue_told_at IS NULL
           AND t.status NOT IN ('done', 'rejected')
         RETURNING t.id, t.title, t.project_id, p.owner_id",
    )
    .fetch_all(&s.db)
    .await
    {
        Ok(r) => r,
        Err(e) => return tracing::warn!("overdue cards not checked: {e}"),
    };
    for (_task, title, project, owner) in rows {
        notify(s, owner, New { kind: "task_overdue", title: format!("Past its due date: {title}"), body: "Open the board to move it on or give it a new date.".into(), link: format!("/projects/{project}"), project_id: Some(project), ..Default::default() }).await;
    }
}

/// A share's monthly cap stopped a start: its person and the machine's owner hear of it, once a month each.
pub async fn cap_reached(s: &AppState, worker: Uuid, person: Uuid) {
    let row: Option<(String, Option<Uuid>, String)> = sqlx::query_as("SELECT w.name, w.owner_id, u.name FROM workers w, users u WHERE w.id = $1 AND u.id = $2")
        .bind(worker)
        .bind(person)
        .fetch_optional(&s.db)
        .await
        .ok()
        .flatten();
    let Some((machine, owner, name)) = row else { return };
    let mut told = vec![(person, format!("You reached your monthly cap on {machine}"), "New chats and turns there wait for next month, or ask its owner to raise the cap.".to_string())];
    if let Some(o) = owner.filter(|o| *o != person) {
        told.push((o, format!("{name} reached their monthly cap on {machine}"), "Raise it on the Workers page if they need more.".into()));
    }
    for (user, title, body) in told {
        let seen: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'cap_reached' AND title = $2 AND created_at >= date_trunc('month', now()))")
            .bind(user)
            .bind(&title)
            .fetch_one(&s.db)
            .await
            .unwrap_or(true);
        if !seen {
            notify(s, user, New { kind: "cap_reached", title, body, link: "/usage".into(), ..Default::default() }).await;
        }
    }
}

#[derive(FromRow)]
struct SessionInfo {
    user_id: Option<Uuid>,
    project_id: Option<Uuid>,
    agent_id: Uuid,
    agent_name: String,
    display_name: String,
    kind: String,
}

/// Who a session belongs to, and how to name its agent.
async fn session_info(s: &AppState, session: Uuid) -> Option<SessionInfo> {
    sqlx::query_as(
        "SELECT se.user_id, se.project_id, a.id AS agent_id, a.name AS agent_name, a.display_name, a.kind
         FROM sessions se JOIN agents a ON a.id = se.agent_id WHERE se.id = $1",
    )
    .bind(session)
    .fetch_optional(&s.db)
    .await
    .ok()
    .flatten()
}

fn who(i: &SessionInfo) -> String {
    if i.display_name.is_empty() { i.agent_name.clone() } else { i.display_name.clone() }
}

fn link_for(i: &SessionInfo) -> String {
    match (i.kind.as_str(), i.project_id) {
        ("manager", _) => "/ceo".into(),
        (_, Some(p)) => format!("/office?project={p}&agent={}", i.agent_id),
        _ => format!("/agents/{}", i.agent_id),
    }
}

/// A session ended a turn: tell its person what the agent answered (or that it failed).
pub async fn turn_ended(s: &AppState, session: Uuid, status: &str) {
    let Some(i) = session_info(s, session).await else { return };
    let Some(user) = i.user_id else { return };
    let name = who(&i);
    // A task's end has its own notification (task_ended).
    let is_task: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM tasks WHERE session_id = $1)").bind(session).fetch_one(&s.db).await.unwrap_or(false);
    let (kind, title, body) = match status {
        "idle" if is_task => return,
        "idle" => {
            let last: Option<String> = sqlx::query_scalar("SELECT text FROM session_messages WHERE session_id = $1 AND role = 'assistant' ORDER BY id DESC LIMIT 1")
                .bind(session)
                .fetch_optional(&s.db)
                .await
                .ok()
                .flatten();
            ("reply", format!("{name} replied"), last.unwrap_or_default())
        }
        "failed" => {
            let err: String = sqlx::query_scalar("SELECT error FROM sessions WHERE id = $1").bind(session).fetch_one(&s.db).await.unwrap_or_default();
            ("error", format!("{name} stopped with an error"), err)
        }
        _ => return,
    };
    notify(s, user, New { kind, title, body, link: link_for(&i), session_id: Some(session), project_id: i.project_id, agent_id: Some(i.agent_id) }).await;
}

/// An agent asks its person to choose.
pub async fn question(s: &AppState, session: Uuid, questions: &serde_json::Value) {
    let Some(i) = session_info(s, session).await else { return };
    let Some(user) = i.user_id else { return };
    let q = questions[0]["question"].as_str().unwrap_or("").to_string();
    notify(s, user, New { kind: "question", title: format!("{} needs your choice", who(&i)), body: q, link: link_for(&i), session_id: Some(session), project_id: i.project_id, agent_id: Some(i.agent_id) }).await;
}

/// A task's session finished (review) or failed.
pub async fn task_ended(s: &AppState, session: Uuid, task_title: &str, failed: bool) {
    let Some(i) = session_info(s, session).await else { return };
    let Some(user) = i.user_id else { return };
    let link = i.project_id.map(|p| format!("/projects/{p}")).unwrap_or_else(|| link_for(&i));
    let (kind, title) = if failed { ("task_failed", format!("{} couldn't finish: {task_title}", who(&i))) } else { ("task_done", format!("{} finished: {task_title}", who(&i))) };
    notify(s, user, New { kind, title, body: if failed { "Open it to see what went wrong.".into() } else { "Ready for your review.".into() }, link, session_id: Some(session), project_id: i.project_id, agent_id: Some(i.agent_id) }).await;
}

/// A task's session was stopped before it finished (by a person, or because its worker went away).
pub async fn task_stopped(s: &AppState, session: Uuid, task_title: &str) {
    let Some(i) = session_info(s, session).await else { return };
    let Some(user) = i.user_id else { return };
    let link = i.project_id.map(|p| format!("/projects/{p}")).unwrap_or_else(|| link_for(&i));
    notify(s, user, New { kind: "task_failed", title: format!("{} was stopped: {task_title}", who(&i)), body: "It is ready to be started again.".into(), link, session_id: Some(session), project_id: i.project_id, agent_id: Some(i.agent_id) }).await;
}

/// Who an agent's message went to: their name as shown, their chat and the agent.
pub struct Recipient<'a> {
    pub label: &'a str,
    pub session: Uuid,
    pub agent: Uuid,
}

/// One agent messaged another.
pub async fn agent_message(s: &AppState, user: Uuid, from: &str, to: Recipient<'_>, message: &str, project: Option<Uuid>) {
    let to_agent = to.agent;
    let link = project.map(|p| format!("/office?project={p}&agent={to_agent}")).unwrap_or_else(|| format!("/agents/{to_agent}"));
    notify(s, user, New { kind: "agent_message", title: format!("{from} asked {}", to.label), body: message.to_string(), link, session_id: Some(to.session), project_id: project, agent_id: Some(to_agent) }).await;
}
