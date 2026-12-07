//! Agents talking to each other through Scraptron, whatever tool each one runs on (Claude Code or Codex).
//!
//! An agent's `ask_agent` tool (`scraptron mcp`, agent mode) calls `/api/pm/ask` with its session's token.
//! The message goes into the teammate's chat for this project (their latest one, or a new one;
//! queued while they are busy). When the teammate finishes that turn, their answer goes back the
//! same way. Limits: 3 hand-offs in a chain started by a person, 5 asks per turn.

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::sessions::{continue_inner, fetch, start_chat, FromAgent, NewChat, Session, Turn};
use crate::access::Actor;
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub const MAX_HOPS: i32 = 3;
pub const MAX_ASKS_PER_TURN: i32 = 5;

pub fn pm() -> Router<AppState> {
    Router::new().route("/team", get(team)).route("/ask", post(ask))
}

/// The calling session and its person.
async fn caller(s: &AppState, pm: PmSession) -> ApiResult<(Session, Actor)> {
    let sess = fetch(&s.db, pm.0).await?;
    let user = sess.user_id.ok_or_else(|| AppError::Forbidden("This conversation has no owner.".into()))?;
    let actor = crate::auth::actor_by_id(&s.db, user).await?.ok_or_else(|| AppError::Forbidden("Its owner's account is gone.".into()))?;
    Ok((sess, actor))
}

/// The calling session, its person and its project.
async fn context(s: &AppState, pm: PmSession) -> ApiResult<(Session, Actor, Uuid)> {
    let (sess, actor) = caller(s, pm).await?;
    let project = sess.project_id.ok_or_else(|| AppError::bad("Teammates are per project; this conversation has no project."))?;
    Ok((sess, actor, project))
}

/// A project by name or id that the person may direct agents on (editor or more).
async fn project_named(s: &AppState, actor: &Actor, name: &str) -> ApiResult<Uuid> {
    let roles = crate::access::project_roles(&s.db, actor).await?;
    let ids: Vec<Uuid> = roles.iter().filter(|(_, r)| **r >= crate::access::Role::Editor).map(|(id, _)| *id).collect();
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM projects WHERE (id::text = $1 OR lower(name) = lower($1)) AND id = ANY($2)")
        .bind(name.trim())
        .bind(&ids)
        .fetch_optional(&s.db)
        .await?;
    id.ok_or_else(|| AppError::bad(format!("No project called {name:?} that you can direct agents on. Use a name from get_company.")))
}

#[derive(sqlx::FromRow)]
struct Mate {
    id: Uuid,
    name: String,
    display_name: String,
    role: String,
    provider: String,
    busy: bool,
}

/// These agents (the person's own and those they may see), for a question that isn't about a project.
async fn mates_among(db: &sqlx::PgPool, ids: &[Uuid]) -> Result<Vec<Mate>, sqlx::Error> {
    sqlx::query_as(
        "SELECT a.id, a.name, a.display_name, a.role, a.provider,
                EXISTS (SELECT 1 FROM sessions se WHERE se.agent_id = a.id AND se.status IN ('starting', 'running')) AS busy
         FROM agents a WHERE a.kind = 'agent' AND a.id = ANY($1) ORDER BY a.name",
    )
    .bind(ids)
    .fetch_all(db)
    .await
}

/// The agents working on a project: assigned directly, or through a team on it.
async fn mates(db: &sqlx::PgPool, project: Uuid) -> Result<Vec<Mate>, sqlx::Error> {
    sqlx::query_as(
        "SELECT a.id, a.name, a.display_name, a.role, a.provider,
                EXISTS (SELECT 1 FROM sessions se WHERE se.agent_id = a.id AND se.status IN ('starting', 'running')) AS busy
         FROM agents a
         WHERE a.kind = 'agent' AND (a.id IN (SELECT agent_id FROM project_agents WHERE project_id = $1)
            OR a.id IN (SELECT tm.agent_id FROM team_members tm JOIN project_teams pt ON pt.team_id = tm.team_id WHERE pt.project_id = $1))
         ORDER BY a.name",
    )
    .bind(project)
    .fetch_all(db)
    .await
}

fn label(display: &str, name: &str) -> String {
    if display.is_empty() { name.to_string() } else { format!("{display} ({name})") }
}

/// `GET /api/pm/team`: who the calling agent can talk to on this project.
async fn team(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let (sess, _, project) = context(&s, pm).await?;
    let list: Vec<Value> = mates(&s.db, project)
        .await?
        .into_iter()
        .filter(|m| m.id != sess.agent_id)
        .map(|m| json!({ "id": m.id, "name": m.name, "person_name": m.display_name, "role": m.role, "runs_on": crate::tools::Tool::of(&m.provider).name(), "busy_now": m.busy }))
        .collect();
    Ok(Json(json!({ "project": sess.project_name, "teammates": list, "note": "Ask one with ask_agent (by name or person name; by id when two share a name). Their answer arrives as a message after they finish." })))
}

#[derive(Deserialize)]
struct AskBody {
    /// Agent name or person name.
    agent: String,
    message: String,
    /// For the CEO Manager (whose conversation has no project): which project this is about.
    #[serde(default)]
    project: Option<String>,
}

/// `POST /api/pm/ask`: send a teammate a question or request.
async fn ask(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<AskBody>) -> ApiResult<Json<Value>> {
    let (sess, actor) = caller(&s, pm).await?;
    let me: (String, String, String) = sqlx::query_as("SELECT name, display_name, kind FROM agents WHERE id = $1").bind(sess.agent_id).fetch_one(&s.db).await?;
    let is_manager = me.2 == "manager";
    let project = match (sess.project_id, b.project.as_deref().map(str::trim).filter(|p| !p.is_empty())) {
        (Some(p), _) => Some(p),
        (None, Some(name)) => Some(project_named(&s, &actor, name).await?),
        // The manager may ask any of its person's agents something that isn't about a project ("are you set
        // up for X?"): it goes to that agent's latest chat (see `target` below).
        (None, None) if is_manager => None,
        (None, None) => return Err(AppError::bad("Say which project this is about.")),
    };
    let project_name: Option<String> = match project {
        Some(p) => Some(sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(p).fetch_one(&s.db).await?),
        None => None,
    };
    let message = b.message.trim().to_string();
    if message.is_empty() || message.chars().count() > 8000 {
        return Err(AppError::bad("Write a message of up to 8000 characters."));
    }
    let all = match project {
        Some(p) => mates(&s.db, p).await?,
        None => mates_among(&s.db, &crate::access::visible_agents(&s.db, &actor).await?).await?,
    };
    let ids: Vec<Uuid> = all.iter().map(|m| m.id).collect();
    let named = super::agents::named_agent(&s.db, &b.agent, &ids, actor.id).await?;
    let to = all
        .iter()
        .find(|m| Some(m.id) == named)
        .ok_or_else(|| {
            let names: Vec<String> = all.iter().filter(|m| m.id != sess.agent_id).map(|m| label(&m.display_name, &m.name)).collect();
            let list = if names.is_empty() { "none".to_string() } else { names.join(", ") };
            AppError::bad(match project {
                Some(_) => format!("No teammate called {:?} on this project. Teammates: {list}.", b.agent),
                None => format!("No agent called {:?}. Agents: {list}.", b.agent),
            })
        })?;
    if to.id == sess.agent_id {
        return Err(AppError::bad("That's you."));
    }
    let hops: i32 = sqlx::query_scalar::<_, i32>("SELECT hops FROM sessions WHERE id = $1").bind(sess.id).fetch_one(&s.db).await? + 1;
    if hops > MAX_HOPS {
        return Err(AppError::Conflict(format!("This has already passed through {MAX_HOPS} agents. Answer with what you know, or ask the person.")));
    }
    let counted: Option<i32> = sqlx::query_scalar("UPDATE sessions SET asks = asks + 1 WHERE id = $1 AND asks < $2 RETURNING asks").bind(sess.id).bind(MAX_ASKS_PER_TURN).fetch_optional(&s.db).await?;
    if counted.is_none() {
        return Err(AppError::Conflict(format!("You already asked {MAX_ASKS_PER_TURN} teammates in this turn. Finish with what you have.")));
    }
    let from = if is_manager { "the CEO Manager".to_string() } else { label(&me.1, &me.0) };
    let to_label = label(&to.display_name, &to.name);
    let on = project_name.as_deref().map(|p| format!(" on {p}")).unwrap_or_default();
    let prompt = format!(
        "[Message from {} {from}{on}, via Scraptron]\n{message}\n\n(Answer in your reply: Scraptron sends it back to them when you finish this turn. Keep it focused.)",
        if is_manager { "the project manager" } else { "your teammate" }
    );
    let data_in = json!({ "from": from, "from_agent_id": sess.agent_id, "direction": "in" });

    // The teammate's latest chat on this project for this person, or a new one.
    // Asked from a machine shared with this person, the question stays on that machine: its owner could
    // ask in their name, and must not get onto their other machines that way.
    let only_on: Option<Uuid> = match sess.worker_id {
        Some(w) if !is_manager && !matches!(crate::access::run_access(&s.db, &actor, w).await?, Some(crate::access::WorkerAccess::Owner)) => Some(w),
        _ => None,
    };
    // No project named: the agent's latest chat with this person (whatever it is about), or, with none
    // yet, a new one on the only project it works on. An agent always works in some project's folder.
    let target: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM sessions WHERE agent_id = $1 AND ($2::uuid IS NULL OR project_id = $2) AND user_id = $3 AND status <> 'failed' AND ($4::uuid IS NULL OR worker_id = $4) ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(to.id)
    .bind(project)
    .bind(actor.id)
    .bind(only_on)
    .fetch_optional(&s.db)
    .await?;
    let project = match (project, target) {
        (Some(p), _) => Some(p),
        (None, Some(t)) => sqlx::query_scalar("SELECT project_id FROM sessions WHERE id = $1").bind(t).fetch_one(&s.db).await?,
        (None, None) => {
            let on: Vec<(Uuid, String)> = sqlx::query_as(
                "SELECT p.id, p.name FROM projects p WHERE p.status <> 'archived' AND p.id = ANY($2)
                   AND (p.id IN (SELECT project_id FROM project_agents WHERE agent_id = $1)
                     OR p.id IN (SELECT pt.project_id FROM project_teams pt JOIN team_members tm ON tm.team_id = pt.team_id WHERE tm.agent_id = $1))
                 ORDER BY p.name",
            )
            .bind(to.id)
            .bind(crate::access::visible_projects(&s.db, &actor).await?)
            .fetch_all(&s.db)
            .await?;
            match on.as_slice() {
                [(p, _)] => Some(*p),
                [] => return Err(AppError::bad(format!("{} has no chat yet and isn't on a project. Put it on one (assign_agents), or name a `project` to ask about.", label(&to.display_name, &to.name)))),
                many => {
                    let names: Vec<&str> = many.iter().map(|(_, n)| n.as_str()).collect();
                    return Err(AppError::bad(format!("{} has no chat yet and works on {}. Name the `project` to ask in.", label(&to.display_name, &to.name), names.join(", "))));
                }
            }
        }
    };
    let msg_id: Uuid = sqlx::query_scalar(
        "INSERT INTO agent_messages (project_id, from_session, from_agent, to_agent, to_session, hops, message) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(project)
    .bind(sess.id)
    .bind(sess.agent_id)
    .bind(to.id)
    .bind(target)
    .bind(hops)
    .bind(&message)
    .fetch_one(&s.db)
    .await?;
    let m = Inbound { prompt, shown: message.clone(), data: data_in, hops, message_id: Some(msg_id) };
    let sent = match target {
        Some(id) => match start_turn(&s, id, &m).await {
            Err(AppError::Conflict(_)) if is_busy(&s, id).await => match keep(&s, id, &m).await {
                Ok(()) => {
                    // Its turn may have ended just before the message was kept.
                    if !is_busy(&s, id).await {
                        next_message(&s, id).await;
                    }
                    Ok(id)
                }
                Err(e) => Err(e.into()),
            },
            r => r.map(|_| id),
        },
        None => {
            // Its title (also the desk bubble in the office) says who asked what.
            let title: String = format!("From {}: {}", if is_manager { "Manager".to_string() } else if me.1.is_empty() { me.0.clone() } else { me.1.clone() }, message.lines().next().unwrap_or(""))
                .chars()
                .take(80)
                .collect();
            let from_agent = Some(FromAgent { shown: &m.shown, data: m.data.clone(), title, hops, asked: msg_id });
            start_chat(&s, &actor, NewChat { from_agent, worker: only_on, ..NewChat::new(to.id, project, &m.prompt) }).await
        }
    };
    let to_session = match sent {
        Ok(id) => id,
        Err(e) => {
            sqlx::query("DELETE FROM agent_messages WHERE id = $1").bind(msg_id).execute(&s.db).await?;
            return Err(e);
        }
    };
    crate::notify::agent_message(&s, actor.id, &from, crate::notify::Recipient { label: &to_label, session: to_session, agent: to.id }, &message, project).await;
    // The sender's chat shows what it sent.
    super::sessions::add_message_data(&s, sess.id, "agent", &message, Some(json!({ "to": to_label, "to_agent_id": to.id, "direction": "out" }))).await?;
    crate::activity::log(
        &s.db,
        crate::activity::Entry { project_id: project, agent_id: Some(sess.agent_id), kind: "agent.message", message: format!("{from} asked {to_label}"), user_id: Some(actor.id), ..Default::default() },
    )
    .await?;
    Ok(Json(json!({ "message": format!("Sent to {to_label}. Their answer reaches you as a message when they finish; keep working or end your turn.") })))
}

/// A message for a session from another agent (or a reply to one).
#[derive(Debug, Clone, sqlx::FromRow)]
struct Inbound {
    /// What the agent receives.
    prompt: String,
    /// What the chat shows.
    shown: String,
    data: Value,
    hops: i32,
    /// The question this is: its answer goes back when the turn ends. A reply has none.
    message_id: Option<Uuid>,
}

async fn is_busy(s: &AppState, session: Uuid) -> bool {
    matches!(fetch(&s.db, session).await.map(|x| x.status).as_deref(), Ok("starting" | "running"))
}

async fn start_turn(s: &AppState, session: Uuid, m: &Inbound) -> ApiResult<()> {
    continue_inner(s, session, Turn { prompt: &m.prompt, shown: vec![("agent".into(), m.shown.clone(), Some(m.data.clone()))], hops: m.hops, asked: m.message_id, inbox: vec![], uploads: vec![] }).await
}

/// Keeps a message until the session's turn ends.
async fn keep(s: &AppState, session: Uuid, m: &Inbound) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO agent_inbox (session_id, kind, prompt, shown, data, hops, message_id) VALUES ($1, 'message', $2, $3, $4, $5, $6)")
        .bind(session)
        .bind(&m.prompt)
        .bind(&m.shown)
        .bind(&m.data)
        .bind(m.hops)
        .bind(m.message_id)
        .execute(&s.db)
        .await?;
    Ok(())
}

async fn undelivered(s: &AppState, session: Uuid, e: AppError) {
    tracing::warn!(%session, "agent message not delivered: {e}");
    let _ = super::sessions::add_message(s, session, "error", &format!("A teammate's message couldn't be delivered: {e}")).await;
}

/// The next message waiting for a free session. True when its turn started. It stays in the inbox, marked
/// with its turn, until the agent has it.
async fn next_message(s: &AppState, session: Uuid) -> bool {
    let next: Option<i64> = sqlx::query_scalar("SELECT id FROM agent_inbox WHERE session_id = $1 AND kind = 'message' AND turn IS NULL ORDER BY id LIMIT 1").bind(session).fetch_optional(&s.db).await.ok().flatten();
    let Some(id) = next else { return false };
    let Ok(m) = sqlx::query_as::<_, Inbound>("SELECT prompt, shown, COALESCE(data, '{}') AS data, hops, message_id FROM agent_inbox WHERE id = $1").bind(id).fetch_one(&s.db).await else { return false };
    let turn = Turn { prompt: &m.prompt, shown: vec![("agent".into(), m.shown.clone(), Some(m.data.clone()))], hops: m.hops, asked: m.message_id, inbox: vec![id], uploads: vec![] };
    match continue_inner(s, session, turn).await {
        Ok(()) => true,
        // Something else started a turn, or its worker is away: it stays.
        Err(AppError::Conflict(_)) => is_busy(s, session).await,
        // The server's trouble, not the message's: later.
        Err(AppError::Internal(e)) => {
            tracing::warn!(%session, "agent message not delivered yet: {e}");
            false
        }
        Err(e) => {
            undelivered(s, session, e).await;
            let _ = sqlx::query("DELETE FROM agent_inbox WHERE id = $1").bind(id).execute(&s.db).await;
            false
        }
    }
}

/// An update for the manager: into its chat now, or when it is free.
pub async fn tell_manager(s: &AppState, session: Uuid, note: &str) {
    if let Err(e) = sqlx::query("INSERT INTO agent_inbox (session_id, kind, prompt) VALUES ($1, 'note', $2)").bind(session).bind(super::sessions::plain(note)).execute(&s.db).await {
        return tracing::warn!(%session, "update for the manager not kept: {e}");
    }
    deliver_notes(s, session).await;
}

/// The updates waiting for the manager, as one message. True when a turn started.
pub async fn deliver_notes(s: &AppState, session: Uuid) -> bool {
    let notes: Vec<(i64, String)> = sqlx::query_as("SELECT id, prompt FROM agent_inbox WHERE session_id = $1 AND kind = 'note' AND turn IS NULL ORDER BY id LIMIT 50").bind(session).fetch_all(&s.db).await.unwrap_or_default();
    if notes.is_empty() {
        return false;
    }
    let text = notes.iter().map(|n| n.1.as_str()).collect::<Vec<_>>().join("\n\n");
    let text: String = text.chars().take(50_000).collect();
    let turn = Turn { prompt: &text, shown: vec![("meta".into(), text.clone(), None)], hops: 0, asked: None, inbox: notes.iter().map(|n| n.0).collect(), uploads: vec![] };
    match continue_inner(s, session, turn).await {
        Ok(()) => true,
        Err(_) => is_busy(s, session).await,
    }
}

/// Free chats on a worker get what waits for them.
pub async fn deliver_waiting(s: &AppState, worker: Uuid) {
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT DISTINCT i.session_id FROM agent_inbox i JOIN sessions s ON s.id = i.session_id
         WHERE i.turn IS NULL AND s.worker_id = $1 AND (s.status = 'idle' OR (i.kind = 'note' AND s.status = 'stopped'))",
    )
    .bind(worker)
    .fetch_all(&s.db)
    .await
    .unwrap_or_default();
    for id in ids {
        if !next_message(s, id).await {
            deliver_notes(s, id).await;
        }
    }
}

/// A message kept for a free chat goes in now.
pub async fn wake(s: &AppState, session: Uuid) {
    if matches!(fetch(&s.db, session).await.map(|x| x.status).as_deref(), Ok("idle")) {
        next_message(s, session).await;
    }
}

/// The agent has what its turn delivered.
pub async fn received(db: &sqlx::PgPool, session: Uuid) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM agent_inbox WHERE session_id = $1 AND turn IS NOT NULL").bind(session).execute(db).await?;
    Ok(())
}

/// A turn ended: its answer goes into the inbox of everyone who asked for it, in the transaction that ends
/// the turn, so it is this turn's answer and a restart doesn't lose it. A chat that was stopped or failed
/// won't come to the questions still waiting for it: who asked hears so. Returns who to wake.
/// What a turn was to deliver, but never came to run for, waits again.
pub async fn answer(tx: &mut sqlx::PgConnection, session: Uuid, turn: i64, status: &str) -> Result<Vec<Uuid>, sqlx::Error> {
    if status != "idle" {
        sqlx::query("UPDATE agent_inbox SET turn = NULL WHERE session_id = $1 AND turn IS NOT NULL AND message_id IS NULL").bind(session).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM agent_inbox WHERE session_id = $1 AND turn IS NOT NULL").bind(session).execute(&mut *tx).await?;
    let mut waiting: Vec<(Option<Uuid>, Uuid, i32)> =
        sqlx::query_as("UPDATE agent_messages SET awaiting = false WHERE to_session = $1 AND awaiting AND COALESCE(turn, 0) <= $2 RETURNING from_session, id, hops").bind(session).bind(turn).fetch_all(&mut *tx).await?;
    if status != "idle" {
        let kept: Vec<(Option<Uuid>, Uuid, i32)> = sqlx::query_as(
            "WITH gone AS (DELETE FROM agent_inbox WHERE session_id = $1 AND message_id IS NOT NULL RETURNING message_id)
             SELECT m.from_session, m.id, m.hops FROM agent_messages m JOIN gone ON gone.message_id = m.id",
        )
        .bind(session)
        .fetch_all(&mut *tx)
        .await?;
        waiting.extend(kept);
    }
    if waiting.is_empty() {
        return Ok(vec![]);
    }
    let who: Option<(String, String)> = sqlx::query_as("SELECT a.name, a.display_name FROM sessions se JOIN agents a ON a.id = se.agent_id WHERE se.id = $1").bind(session).fetch_optional(&mut *tx).await?;
    let name = who.map(|(n, d)| label(&d, &n)).unwrap_or_else(|| "Your teammate".into());
    let text: String = if status == "idle" {
        sqlx::query_scalar("SELECT text FROM session_messages WHERE session_id = $1 AND role = 'assistant' ORDER BY id DESC LIMIT 1").bind(session).fetch_optional(&mut *tx).await?.unwrap_or_else(|| "(no answer)".into())
    } else {
        format!("({name} couldn't answer: the session {}.)", if status == "stopped" { "was stopped" } else { status })
    };
    let short: String = text.chars().take(12000).collect();
    let mut senders = vec![];
    for (sender, id, hops) in waiting {
        sqlx::query("UPDATE agent_messages SET reply = $2, replied_at = now() WHERE id = $1").bind(id).bind(&short).execute(&mut *tx).await?;
        let Some(sender) = sender else { continue };
        sqlx::query("INSERT INTO agent_inbox (session_id, kind, prompt, shown, data, hops) VALUES ($1, 'message', $2, $3, $4, $5)")
            .bind(sender)
            .bind(format!("[Reply from your teammate {name}, via Scraptron]\n{short}"))
            .bind(&short)
            .bind(json!({ "from": name, "direction": "in", "reply": true }))
            .bind(hops)
            .execute(&mut *tx)
            .await?;
        senders.push(sender);
    }
    Ok(senders)
}

/// A session finished a turn: start the next queued message. Returns true when another turn started (so
/// nothing else should).
pub async fn after_turn(s: &AppState, session: Uuid, status: &str) -> bool {
    // Queued messages wait for a normal end of turn (not a Stop or a failure).
    if status != "idle" {
        return false;
    }
    // The person's own waiting messages come first.
    match super::sessions::flush_queue(s, session, None).await {
        Ok(true) => return true,
        Ok(false) => {}
        // Another message just started the next turn.
        Err(AppError::Conflict(_)) if is_busy(s, session).await => return true,
        Err(e) => tracing::warn!("queued messages not sent: {e}"),
    }
    next_message(s, session).await
}
