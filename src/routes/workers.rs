//! Workers: the WebSocket they connect to, the list for the UI, and the browser event stream.

use std::convert::Infallible;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::Response;
use axum::Json;
use chrono::{DateTime, Utc};
use futures_util::{SinkExt, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use tokio::sync::mpsc;
use tokio_stream::wrappers::BroadcastStream;
use uuid::Uuid;

use crate::access::{self, Actor, Share, WorkerAccess};
use crate::error::{ApiResult, AppError};
use crate::hub::{DiffReply, UiEvent};
use crate::protocol::{ServerMsg, SessionEvent, WorkerMsg};
use crate::state::AppState;

use super::sessions::{add_message, emit_session};

pub fn token_hash(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Serialize, FromRow)]
pub struct Worker {
    id: Uuid,
    name: String,
    hostname: String,
    os: String,
    version: String,
    is_local: bool,
    tools: serde_json::Value,
    max_sessions: i32,
    /// Minutes before an idle agent's process is closed (0: never).
    idle_minutes: i32,
    /// Shows its person's notifications as the system's own.
    notify: bool,
    /// Agents may run commands and apps, a browser and phones there (`routes/machine.rs`).
    allow_machine: bool,
    /// Its owner's agents may also install their own apps on its iOS Simulators.
    allow_simulator_apps: bool,
    last_seen: Option<DateTime<Utc>>,
    #[sqlx(skip)]
    online: bool,
    #[sqlx(default)]
    running: i64,
    owner_id: Option<Uuid>,
    owner_name: Option<String>,
    /// How many people it is shared with.
    shared_with: i64,
    /// Yours (or you are an admin): you may change it. Only `own` may share it.
    #[sqlx(skip)]
    mine: bool,
    /// Your own machine: you may run agents on it without a share.
    #[sqlx(skip)]
    own: bool,
    /// What you may do on it, when someone shared it with you.
    #[sqlx(skip)]
    share: Option<Share>,
    /// `ready`: told of a newer build, which it installs between turns; `updating`: restarting for it now.
    #[sqlx(skip)]
    update: Option<&'static str>,
}

const WORKER_SELECT: &str = "SELECT w.id, w.name, w.hostname, w.os, w.version, w.is_local, w.tools, w.max_sessions, w.idle_minutes, w.notify, w.allow_machine, w.allow_simulator_apps, w.last_seen,
        (SELECT count(*) FROM sessions s WHERE s.worker_id = w.id AND s.status IN ('starting', 'running')) AS running,
        w.owner_id, (SELECT name FROM users WHERE id = w.owner_id) AS owner_name,
        (SELECT count(*) FROM worker_shares sh WHERE sh.worker_id = w.id) AS shared_with
     FROM workers w";

/// Fills in what `actor` may do; `None` when they may not see the worker at all.
async fn for_actor(s: &AppState, actor: &Actor, mut w: Worker) -> ApiResult<Option<Worker>> {
    w.online = s.hub.is_online(w.id);
    w.update = s.hub.update_state(w.id);
    match access::worker_access(&s.db, actor, w.id).await? {
        Some(WorkerAccess::Owner) => {
            w.mine = true;
            w.own = access::own_worker(actor, w.owner_id);
            // An admin on someone else's machine: what they may run there is the share's say.
            if !w.own {
                w.share = access::share(&s.db, actor.id, w.id).await?;
            }
        }
        Some(WorkerAccess::Shared(sh)) => w.share = Some(sh),
        None => return Ok(None),
    }
    Ok(Some(w))
}

/// Your workers and those shared with you (admins see all).
pub async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Worker>>> {
    let rows = sqlx::query_as::<_, Worker>(&format!("{WORKER_SELECT} ORDER BY w.is_local DESC, w.created_at"))
        .fetch_all(&s.db)
        .await?;
    let mut out = vec![];
    for w in rows {
        if let Some(w) = for_actor(&s, &actor, w).await? {
            out.push(w);
        }
    }
    Ok(Json(out))
}

/// The workers `actor` may see, in a few words each, for the CEO Manager's `list_workers`.
pub async fn summaries(s: &AppState, actor: &Actor) -> ApiResult<Vec<serde_json::Value>> {
    let rows = sqlx::query_as::<_, Worker>(&format!("{WORKER_SELECT} ORDER BY w.is_local DESC, w.created_at")).fetch_all(&s.db).await?;
    let mut out = vec![];
    for w in rows {
        if let Some(w) = for_actor(s, actor, w).await? {
            let tools: Vec<&str> = crate::tools::Tool::ALL.iter().filter(|t| w.tools.get(t.id()).is_some_and(serde_json::Value::is_string)).map(|t| t.id()).collect();
            out.push(serde_json::json!({
                "name": w.name, "this_computer": w.is_local, "online": w.online, "last_seen": w.last_seen,
                "running_sessions": w.running, "owner": w.owner_name, "yours": w.own, "tools": tools,
            }));
        }
    }
    Ok(out)
}

/// The worker if it is `actor`'s (or they are an admin).
async fn owned_worker(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Worker> {
    let w = fetch_worker(s, id).await?;
    if !actor.manages_worker(w.owner_id) {
        return Err(match access::worker_access(&s.db, actor, id).await? {
            Some(_) => AppError::Forbidden("Only the worker's owner can change or share it.".into()),
            None => AppError::not_found("Worker"),
        });
    }
    Ok(w)
}

/// The worker if it is `actor`'s own. Sharing hands out the owner's files and logins, so an admin,
/// who otherwise manages every worker, may not share someone else's (only take a share away).
async fn shareable_worker(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<Worker> {
    let w = owned_worker(s, actor, id).await?;
    if !access::own_worker(actor, w.owner_id) {
        return Err(AppError::Forbidden("Only the machine's owner can share it.".into()));
    }
    Ok(w)
}

/// `GET /api/events`: what changes live, for one signed-in person. Session events only reach those
/// who may see the session (checked once per session and minute, then cached).
pub async fn events(
    State(s): State<AppState>,
    actor: Actor,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    let cache: Arc<Mutex<(std::time::Instant, HashMap<Uuid, bool>)>> = Arc::new(Mutex::new((std::time::Instant::now(), HashMap::new())));
    let stream = BroadcastStream::new(s.hub.subscribe()).filter_map(move |e| {
        let (s, actor, cache) = (s.clone(), actor.clone(), cache.clone());
        async move {
            let e = e.ok()?;
            if let UiEvent::Sprint { project_id } = &e {
                if !matches!(crate::access::project_role(&s.db, &actor, *project_id).await, Ok(Some(_))) {
                    return None;
                }
            }
            let session_id = match &e {
                UiEvent::Session { session } => session.get("id").and_then(|v| v.as_str()).and_then(|v| v.parse::<Uuid>().ok()),
                UiEvent::Message { session_id, .. } | UiEvent::Delta { session_id, .. } | UiEvent::Queue { session_id, .. } | UiEvent::Apps { session_id, .. } => Some(*session_id),
                UiEvent::Notification { user_id, .. } | UiEvent::Mark { user_id, .. } if *user_id != actor.id => return None,
                UiEvent::Plan { .. } | UiEvent::Sprint { .. } | UiEvent::Worker { .. } | UiEvent::Notification { .. } | UiEvent::Mark { .. } => None,
            };
            if let Some(id) = session_id {
                let known = {
                    let mut c = cache.lock().unwrap();
                    if c.0.elapsed() > std::time::Duration::from_secs(60) {
                        *c = (std::time::Instant::now(), HashMap::new());
                    }
                    c.1.get(&id).copied()
                };
                let ok = match known {
                    Some(ok) => ok,
                    None => {
                        let ok = match super::sessions::fetch(&s.db, id).await {
                            Ok(session) => super::sessions::can_see(&s, &actor, &session).await.unwrap_or(false),
                            Err(_) => false,
                        };
                        cache.lock().unwrap().1.insert(id, ok);
                        ok
                    }
                };
                if !ok {
                    return None;
                }
            }
            Event::default().json_data(e).ok().map(Ok)
        }
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

/// `GET /api/worker/connect` with `Authorization: Bearer <worker token>`.
pub async fn connect(
    State(s): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| AppError::Unauthorized("Worker token missing.".into()))?;
    let id: Option<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE token_hash = $1")
        .bind(token_hash(token))
        .fetch_optional(&s.db)
        .await?;
    let id = id.ok_or_else(|| AppError::Unauthorized("Unknown worker token.".into()))?;
    Ok(ws.on_upgrade(move |socket| run_socket(s, id, socket)))
}

async fn run_socket(s: AppState, worker_id: Uuid, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<ServerMsg>();
    let beat = crate::protocol::heartbeat();
    let writer = tokio::spawn(async move {
        let mut ping = tokio::time::interval(beat);
        ping.tick().await;
        loop {
            let m = tokio::select! {
                m = rx.recv() => m,
                _ = ping.tick() => {
                    if sink.send(Message::Ping(Vec::new().into())).await.is_err() {
                        return;
                    }
                    continue;
                }
            };
            let Some(m) = m else { break };
            let Ok(text) = serde_json::to_string(&m) else {
                continue;
            };
            if sink.send(Message::Text(text.into())).await.is_err() {
                return;
            }
        }
        // The hub let go of this connection (revoked or replaced): close it.
        let _ = sink.send(Message::Close(None)).await;
    });
    // Turns that began before this connection; those the worker doesn't know of any more are over.
    let before = super::sessions::active_on(&s.db, worker_id).await.unwrap_or_default();
    let idle: i32 = sqlx::query_scalar("SELECT idle_minutes FROM workers WHERE id = $1").bind(worker_id).fetch_optional(&s.db).await.ok().flatten().unwrap_or(30);
    let _ = tx.send(ServerMsg::Welcome { worker_id, acks: true, idle_minutes: Some(idle.max(0) as u32) });
    // Weak: the hub alone keeps the connection open, so letting go of it there closes it.
    let reply = tx.downgrade();
    let conn = s.hub.connect(worker_id, tx);
    let mut process: Option<Uuid> = None;
    tracing::info!(%worker_id, "worker connected");
    let mut writer = writer;

    loop {
        // Any frame (a pong to our ping included) shows the worker is alive.
        let msg = tokio::select! {
            m = tokio::time::timeout(beat * 3, stream.next()) => match m {
                Ok(m) => m,
                Err(_) => {
                    tracing::warn!(%worker_id, "worker silent, dropping it");
                    None
                }
            },
            _ = &mut writer => None,
        };
        let Some(Ok(msg)) = msg else { break };
        if let Message::Text(text) = msg {
            match serde_json::from_str::<WorkerMsg>(&text) {
                Ok(m) => {
                    if let WorkerMsg::Hello { run, .. } = &m {
                        process = *run;
                    }
                    let hello = match &m {
                        WorkerMsg::Hello { busy, turns, .. } => Some((busy.clone(), turns.clone())),
                        _ => None,
                    };
                    let (n, m) = match m {
                        WorkerMsg::Seq { n, msg } => (Some(n), *msg),
                        m => (None, m),
                    };
                    // One at a time per worker, and only on its current connection.
                    let turnstile = s.hub.turnstile(worker_id);
                    let mine = turnstile.lock().await;
                    if s.hub.last_conn(worker_id) != conn {
                        break;
                    }
                    let new = match (n, process) {
                        (Some(n), Some(run)) => !s.hub.applied(worker_id, run, n),
                        (Some(_), None) => false,
                        (None, _) => true,
                    };
                    if new {
                        if let Err(e) = handle(&s, worker_id, m).await {
                            tracing::warn!(error = %e, "worker message failed");
                            // Not confirmed, and the connection closed: the worker sends it again. Only what
                            // the database will never take is given up.
                            if n.is_some() && !hopeless(&e) {
                                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                                break;
                            }
                        }
                    }
                    if let (Some(n), Some(run)) = (n, process) {
                        // Also when this connection was replaced meanwhile: the new one sends it again.
                        if new {
                            s.hub.mark_applied(worker_id, run, n);
                        }
                        if let Some(tx) = reply.upgrade() {
                            let _ = tx.send(ServerMsg::Ack { n });
                        }
                    }
                    drop(mine);
                    if let Some((busy, turns)) = hello {
                        if let Err(e) = reconcile(&s, worker_id, conn, &before, &busy, turns.as_deref()).await {
                            tracing::warn!(error = %e, "worker's sessions not compared");
                        }
                    }
                }
                Err(e) => tracing::warn!(error = %e, "bad worker message"),
            }
        }
    }

    writer.abort();
    tracing::info!(%worker_id, "worker disconnected");
    if !s.hub.disconnect(worker_id, conn) {
        return; // a newer connection of this worker took over; its sessions are not ours to end
    }
    if process.is_none() {
        // An older worker: its sessions end with the connection.
        return worker_lost(&s, worker_id).await;
    }
    tokio::spawn(async move { await_return(&s, worker_id, conn).await });
}

/// The worker's connection `conn` is gone: unless it comes back soon, its turns are over.
pub async fn await_return(s: &AppState, worker_id: Uuid, conn: u64) {
    tokio::time::sleep(crate::protocol::reconnect_grace()).await;
    // Restarting for an update: it has until its hold runs out.
    while s.hub.holding(worker_id) && s.hub.last_conn(worker_id) == conn {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    if !s.hub.is_online(worker_id) && s.hub.last_conn(worker_id) == conn {
        worker_lost(s, worker_id).await;
    }
}

/// A worker (re)connected (as connection `conn`) and said which sessions are busy there: what each side missed is put right.
pub async fn reconcile(s: &AppState, worker_id: Uuid, conn: u64, before: &[Uuid], busy: &[Uuid], turns: Option<&[(Uuid, i64)]>) -> Result<(), sqlx::Error> {
    // Turns it doesn't know of: it restarted, or never got them.
    let now: std::collections::HashMap<Uuid, i64> = sqlx::query_as::<_, (Uuid, i64)>("SELECT id, turn FROM sessions WHERE id = ANY($1)").bind(before).fetch_all(&s.db).await?.into_iter().collect();
    // A busy session may be busy with an earlier turn's end: what counts is whether it has the current one.
    let has = |id: &Uuid| match turns {
        Some(t) => t.iter().any(|(x, n)| x == id && (*n == 0 || Some(n) >= now.get(id))),
        None => busy.contains(id),
    };
    let gone: Vec<Uuid> = before.iter().filter(|id| !has(id) && !s.hub.sent_on(**id, conn)).copied().collect();
    super::sessions::interrupt(s, &gone, super::sessions::LOST).await;
    // Sessions ended here meanwhile.
    let mut over: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE id = ANY($1) AND worker_id = $2 AND (stop_wanted OR status IN ('stopped', 'failed'))").bind(busy).bind(worker_id).fetch_all(&s.db).await?;
    // And those that may no longer run there.
    for id in busy.iter().filter(|id| !over.contains(id)).copied().collect::<Vec<_>>() {
        let here = runs_here(s, worker_id, id).await?;
        let allowed = match super::sessions::fetch(&s.db, id).await {
            Ok(session) => here && super::sessions::still_allowed(s, &session).await?,
            // Deleted meanwhile.
            Err(_) => false,
        };
        if !allowed {
            over.push(id);
        }
    }
    for session_id in over {
        let turn: Option<i64> = sqlx::query_scalar("SELECT turn FROM sessions WHERE id = $1").bind(session_id).fetch_optional(&s.db).await?;
        s.hub.send(worker_id, ServerMsg::Stop { session_id, turn: turn.unwrap_or(0) });
    }
    super::team::deliver_waiting(s, worker_id).await;
    crate::scheduler::poke(s);
    clean_worktrees(s, worker_id).await
}

/// Days without use after which a chat's worktree is removed, if nothing in it would be lost.
/// `SCRAPTRON_CLEAN_DAYS` changes it; 0 keeps them all.
fn clean_days() -> i32 {
    std::env::var("SCRAPTRON_CLEAN_DAYS").ok().and_then(|v| v.parse().ok()).unwrap_or(14)
}

/// Tells a worker which worktrees nobody has used for a while. It decides what is safe to remove, and
/// makes one again when its chat goes on.
pub async fn clean_worktrees(s: &AppState, worker_id: Uuid) -> Result<(), sqlx::Error> {
    let days = clean_days();
    if days <= 0 {
        return Ok(());
    }
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        "WITH old AS (
            SELECT se.id, p.default_branch FROM sessions se JOIN projects p ON p.id = se.project_id JOIN agents a ON a.id = se.agent_id
            WHERE se.worker_id = $1 AND a.kind = 'agent' AND p.workspace_kind = 'git' AND se.worktree <> '' AND se.cleaned_at IS NULL AND se.status IN ('idle', 'stopped', 'failed')
              AND se.updated_at < now() - make_interval(days => $2)
            ORDER BY se.clean_asked_at NULLS FIRST, se.updated_at LIMIT 500)
         UPDATE sessions s SET clean_asked_at = now() FROM old WHERE s.id = old.id RETURNING s.id, s.worktree, old.default_branch",
    )
    .bind(worker_id)
    .bind(days)
    .fetch_all(&s.db)
    .await?;
    let items: Vec<_> = rows.into_iter().map(|(session_id, worktree, branch)| crate::protocol::CleanItem { session_id, worktree, branch }).collect();
    if !items.is_empty() {
        s.hub.send(worker_id, ServerMsg::CleanWorktrees { items });
    }
    Ok(())
}

/// Tells a worker which chats' tasks are finished, so it deletes their build folders: one project's can take
/// tens of gigabytes. Not right after the chat was used, and again only once it was used since. Asked again
/// after a while when the worker didn't do it (the agent's process was still there).
pub async fn clean_builds(s: &AppState, worker_id: Uuid) -> Result<(), sqlx::Error> {
    if clean_days() <= 0 {
        return Ok(());
    }
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        "WITH finished AS (
            SELECT se.id, p.default_branch FROM sessions se JOIN projects p ON p.id = se.project_id JOIN agents a ON a.id = se.agent_id
                JOIN tasks t ON t.id = se.task_id JOIN workers w ON w.id = se.worker_id
            WHERE se.worker_id = $1 AND $2 = ANY(w.can) AND a.kind = 'agent' AND p.workspace_kind = 'git' AND se.worktree <> '' AND se.cleaned_at IS NULL
              AND se.status IN ('idle', 'stopped', 'failed') AND t.status IN ('done', 'rejected')
              AND se.updated_at < now() - interval '10 minutes'
              AND (se.builds_cleaned_at IS NULL OR se.builds_cleaned_at < se.updated_at)
              AND (se.builds_asked_at IS NULL OR se.builds_asked_at < now() - interval '10 minutes')
            ORDER BY se.builds_asked_at NULLS FIRST, se.updated_at LIMIT 100)
         UPDATE sessions s SET builds_asked_at = now() FROM finished WHERE s.id = finished.id RETURNING s.id, s.worktree, finished.default_branch",
    )
    .bind(worker_id)
    .bind(crate::protocol::CLEAN_BUILDS)
    .fetch_all(&s.db)
    .await?;
    let items: Vec<_> = rows.into_iter().map(|(session_id, worktree, branch)| crate::protocol::CleanItem { session_id, worktree, branch }).collect();
    if !items.is_empty() {
        s.hub.send(worker_id, ServerMsg::CleanBuilds { items });
    }
    Ok(())
}

/// Tells a connected worker to update when the server has a different `scraptron` for its platform than the
/// one it runs, once per new build. Hashing a new build reads all of it: call it off the runtime
/// (`spawn_blocking`).
pub fn offer_update(s: &AppState, worker_id: Uuid) {
    let Some((platform, running)) = s.hub.build_of(worker_id) else { return };
    let Some(sha) = crate::network::settled_build(&platform) else { return };
    if sha != running && s.hub.offer(worker_id, &sha) {
        tracing::info!(%worker_id, "a new scraptron for {platform}: the worker updates between turns");
        s.hub.send(worker_id, ServerMsg::Update { sha256: sha });
        s.hub.emit(UiEvent::Worker { worker_id, online: true });
    }
}

/// How often the worker-binaries folder is looked at (`SCRAPTRON_BINARIES_SECS`, default 30).
fn binaries_every() -> std::time::Duration {
    let secs = std::env::var("SCRAPTRON_BINARIES_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(30u64).max(1);
    std::time::Duration::from_secs(secs)
}

/// Looks at the worker-binaries folder every so often and tells connected workers of new builds for their
/// platform, so uploading new binaries (`scripts/deploy.sh workers-all`, `make worker-binaries`) reaches them
/// without restarting the server. A look is a `stat` per platform; a file is hashed again only when it changed.
pub async fn watch_binaries(s: AppState) {
    loop {
        tokio::time::sleep(binaries_every()).await;
        let s2 = s.clone();
        let _ = tokio::task::spawn_blocking(move || {
            for w in s2.hub.online() {
                offer_update(&s2, w);
            }
        })
        .await;
    }
}

/// A worker is gone, and its running sessions with it.
pub async fn worker_lost(s: &AppState, worker_id: Uuid) {
    match super::sessions::active_on(&s.db, worker_id).await {
        Ok(ids) => super::sessions::interrupt(s, &ids, super::sessions::LOST).await,
        Err(e) => tracing::warn!(%worker_id, "sessions of a lost worker not ended: {e}"),
    }
}

/// The database refuses the content itself (a value it can't hold, a row that is gone): trying again is no use.
fn hopeless(e: &sqlx::Error) -> bool {
    match e {
        sqlx::Error::Database(d) => d.code().is_some_and(|c| c.starts_with("22") || c.starts_with("23")),
        sqlx::Error::RowNotFound => true,
        _ => false,
    }
}

/// One message from a worker (public for the API tests, which stand in for its socket).
pub async fn handle(s: &AppState, worker_id: Uuid, m: WorkerMsg) -> Result<(), sqlx::Error> {
    // A worker speaks only for the sessions it runs.
    if let WorkerMsg::Status { session_id, .. } | WorkerMsg::Event { session_id, .. } | WorkerMsg::Cleaned { session_id } | WorkerMsg::Asleep { session_id } | WorkerMsg::Apps { session_id, .. } = &m {
        if !runs_here(s, worker_id, *session_id).await? {
            tracing::warn!(%worker_id, %session_id, "message about a session that isn't this worker's; ignored");
            return Ok(());
        }
    }
    match m {
        WorkerMsg::Hello {
            name: _,
            hostname,
            os,
            version,
            tools,
            platform,
            binary_sha256,
            run: _,
            busy: _,
            turns: _,
            can,
        } => {
            let (before, is_local): (serde_json::Value, bool) = sqlx::query_as("SELECT tools, is_local FROM workers WHERE id = $1").bind(worker_id).fetch_one(&s.db).await?;
            let missing = newly_missing(&before, &tools);
            sqlx::query("UPDATE workers SET hostname = $2, os = $3, version = $4, tools = $5, can = $6, last_seen = now() WHERE id = $1")
                .bind(worker_id)
                .bind(hostname)
                .bind(os)
                .bind(version)
                .bind(serde_json::to_value(tools).unwrap_or_default())
                .bind(can)
                .execute(&s.db)
                .await?;
            s.hub.emit(UiEvent::Worker {
                worker_id,
                online: true,
            });
            tell_missing(s, worker_id, &missing).await?;
            super::accounts::on_connect(s, worker_id).await?;
            super::machine::end_unallowed(s, worker_id).await?;
            // A different scraptron for its platform: tell it to update between turns (this Mac's own worker
            // always runs the server's binary, so it never needs to). Builds that appear later are offered
            // by `watch_binaries`.
            if !binary_sha256.is_empty() && !is_local {
                s.hub.set_build(worker_id, &platform, &binary_sha256);
                // Hashing a new build reads all of it: not on the runtime, which keeps the connections alive.
                let s2 = s.clone();
                tokio::task::spawn_blocking(move || offer_update(&s2, worker_id));
            }
        }
        WorkerMsg::Restarting { now } => {
            if now {
                s.hub.hold(worker_id);
            } else {
                s.hub.release(worker_id);
            }
        }
        WorkerMsg::Status {
            session_id,
            status,
            error,
            branch,
            worktree,
            base_commit,
            turn,
        } => {
            if !["starting", "running", "idle", "stopped", "failed"].contains(&status.as_str()) {
                return Ok(());
            }
            // About an earlier turn (it was resent, or its process ended late): the current one goes on.
            let now: i64 = sqlx::query_scalar("SELECT turn FROM sessions WHERE id = $1").bind(session_id).fetch_one(&s.db).await?;
            if turn != 0 && turn != now {
                return Ok(());
            }
            let ended = matches!(status.as_str(), "idle" | "stopped" | "failed");
            if ended {
                flush_live(s, session_id, "").await?;
            }
            let before: Option<String> = sqlx::query_scalar("SELECT status FROM sessions WHERE id = $1").bind(session_id).fetch_optional(&s.db).await?;
            let mut tx = s.db.begin().await?;
            let applied = sqlx::query(
                "UPDATE sessions SET status = $2, error = CASE WHEN $3 = '' THEN error ELSE $3 END,
                     branch = CASE WHEN $4 = '' THEN branch ELSE $4 END, worktree = CASE WHEN $5 = '' THEN worktree ELSE $5 END,
                     base_commit = CASE WHEN $6 = '' THEN base_commit ELSE $6 END, asleep = false, updated_at = now()
                 WHERE id = $1 AND worker_id = $7 AND ($8 = 0 OR turn = $8)",
            )
            .bind(session_id)
            .bind(&status)
            .bind(super::sessions::plain(&error))
            .bind(&branch)
            .bind(&worktree)
            .bind(&base_commit)
            .bind(worker_id)
            .bind(turn)
            .execute(&mut *tx)
            .await?
            .rows_affected();
            // The next turn began just now.
            if applied == 0 {
                return Ok(());
            }
            if ended {
                super::sessions::end_turn_log(&mut *tx, session_id, now).await?;
            }
            // Said before (a turn that was ended here while the worker was away): nothing new.
            let news = ended && before.as_deref() != Some(status.as_str());
            let senders = if news { super::team::answer(&mut tx, session_id, now, &status).await? } else { vec![] };
            // In the same step, so an end is never half saved: sent again, it would look like old news.
            // A turn that ended in an error said why as its result already: not twice.
            let told: bool = if status == "failed" && news && !error.is_empty() {
                sqlx::query_scalar("SELECT COALESCE((SELECT role = 'error' AND text = $2 FROM session_messages WHERE session_id = $1 ORDER BY id DESC LIMIT 1), false)")
                    .bind(session_id)
                    .bind(super::sessions::plain(&error))
                    .fetch_one(&mut *tx)
                    .await?
            } else {
                false
            };
            let said = match status.as_str() {
                "failed" if news && !error.is_empty() && !told => Some(super::sessions::add_message_in(&mut tx, session_id, "error", &error).await?),
                "stopped" if news => Some(super::sessions::add_message_in(&mut tx, session_id, "meta", "Stopped.").await?),
                _ => None,
            };
            tx.commit().await?;
            if let Some(m) = &said {
                super::sessions::shown(s, session_id, m);
            }
            if status == "running" {
                super::team::received(&s.db, session_id).await?;
            }
            if ended && !news {
                return Ok(());
            }
            emit_session(s, session_id).await;
            if ended {
                let s2 = s.clone();
                tokio::spawn(async move {
                    crate::notify::turn_ended(&s2, session_id, &status).await;
                    super::manager::settle_turn(&s2, session_id, &status, now, senders).await
                });
            }
        }
        WorkerMsg::Event { session_id, event } => {
            if !matches!(event, SessionEvent::TextDelta { .. }) {
                sqlx::query("UPDATE sessions SET begun = true WHERE id = $1 AND NOT begun").bind(session_id).execute(&s.db).await?;
            }
            match event {
            SessionEvent::TextDelta { text } => {
                s.hub.append_live(session_id, &text);
                s.hub.emit(UiEvent::Delta { session_id, text });
            }
            SessionEvent::TextDone { text } => flush_live(s, session_id, &text).await?,
            SessionEvent::Tool { summary, detail } => {
                flush_live(s, session_id, "").await?;
                super::sessions::add_message_data(s, session_id, "tool", &summary, detail).await?;
            }
            SessionEvent::Todos { items } => {
                flush_live(s, session_id, "").await?;
                super::sessions::add_message_data(s, session_id, "todos", "", Some(items)).await?;
            }
            SessionEvent::Question { questions } => {
                flush_live(s, session_id, "").await?;
                crate::notify::question(s, session_id, &questions).await;
                super::sessions::add_message_data(s, session_id, "question", "", Some(questions)).await?;
            }
            SessionEvent::Result {
                cost_usd,
                is_error,
                text,
            } => {
                flush_live(s, session_id, "").await?;
                sqlx::query("UPDATE sessions SET cost_usd = cost_usd + $2 WHERE id = $1")
                    .bind(session_id)
                    .bind(cost_usd)
                    .execute(&s.db)
                    .await?;
                sqlx::query("UPDATE turns SET cost_usd = cost_usd + $2 WHERE session_id = $1 AND turn = (SELECT turn FROM sessions WHERE id = $1)")
                    .bind(session_id)
                    .bind(cost_usd)
                    .execute(&s.db)
                    .await?;
                if is_error {
                    add_message(
                        s,
                        session_id,
                        "error",
                        if text.is_empty() {
                            "The run failed."
                        } else {
                            &text
                        },
                    )
                    .await?;
                }
            }
        }},
        WorkerMsg::MachineDone { request_id, ok, data, picture, error } => s.hub.deliver_files(request_id, WorkerMsg::MachineDone { request_id, ok, data, picture, error }),
        WorkerMsg::Apps { session_id, apps } => super::machine::told(s, worker_id, session_id, apps).await?,
        // Unpacked by the connection; never inside one another.
        WorkerMsg::Seq { .. } => {}
        WorkerMsg::Cleaned { session_id } => {
            sqlx::query("UPDATE sessions SET cleaned_at = now() WHERE id = $1 AND status NOT IN ('starting', 'running')").bind(session_id).execute(&s.db).await?;
        }
        WorkerMsg::BuildsCleaned { session_id } => {
            sqlx::query("UPDATE sessions SET builds_cleaned_at = now() WHERE id = $1 AND worker_id = $2 AND status NOT IN ('starting', 'running')").bind(session_id).bind(worker_id).execute(&s.db).await?;
        }
        WorkerMsg::Asleep { session_id } => {
            // Only between turns: a turn that began meanwhile has a live process again.
            let n = sqlx::query("UPDATE sessions SET asleep = true WHERE id = $1 AND status = 'idle' AND NOT asleep").bind(session_id).execute(&s.db).await?.rows_affected();
            if n > 0 {
                emit_session(s, session_id).await;
            }
        }
        WorkerMsg::RepoInfo { request_id, info } => s.hub.deliver_repo(request_id, info),
        WorkerMsg::Dir { request_id, listing } => s.hub.deliver_dir(request_id, listing),
        WorkerMsg::AccountPrompt { account, url, code } => super::accounts::on_prompt(s, worker_id, account, url, code).await?,
        WorkerMsg::AccountStatus { account, ok, email, error, removed } => super::accounts::on_status(s, worker_id, account, ok, email, error, removed).await?,
        WorkerMsg::AgentFiles { request_id, found } => s.hub.deliver_agent_files(request_id, found),
        WorkerMsg::BranchDone { request_id, outcome } => s.hub.deliver_branch(request_id, outcome),
        WorkerMsg::Tools { tools } => {
            let before: serde_json::Value = sqlx::query_scalar("SELECT tools FROM workers WHERE id = $1").bind(worker_id).fetch_one(&s.db).await?;
            let missing = newly_missing(&before, &tools);
            sqlx::query("UPDATE workers SET tools = $2, last_seen = now() WHERE id = $1").bind(worker_id).bind(serde_json::to_value(&tools).unwrap_or_default()).execute(&s.db).await?;
            s.hub.emit(UiEvent::Worker { worker_id, online: s.hub.is_online(worker_id) });
            tell_missing(s, worker_id, &missing).await?;
        }
        m @ WorkerMsg::ProjectFiles { .. } => {
            if let WorkerMsg::ProjectFiles { request_id, .. } = &m {
                s.hub.deliver_files(*request_id, m.clone());
            }
        }
        // Answered on the same channel as files: both are one-off reads of a project's folder.
        m @ WorkerMsg::RepoStatus { .. } => {
            if let WorkerMsg::RepoStatus { request_id, .. } = &m {
                s.hub.deliver_files(*request_id, m.clone());
            }
        }
        WorkerMsg::Transcribed { request_id, ok, text, error } => s.hub.deliver_speech(request_id, if ok { Ok(text) } else { Err(error) }),
        WorkerMsg::Commented { request_id, ok, error } => s.hub.deliver_comment(request_id, if ok { Ok(()) } else { Err(error) }),
        WorkerMsg::Issues { request_id, ok, repo, issues, error } => s.hub.deliver_issues(request_id, if ok { Ok((repo, issues)) } else { Err(error) }),
        WorkerMsg::IssueCreated { request_id, ok, repo, number, url, error } => s.hub.deliver_new_issue(request_id, if ok { Ok((repo, number, url)) } else { Err(error) }),
        WorkerMsg::Linked { request_id, ok, url, error } => s.hub.deliver_link(request_id, if ok { Ok(url) } else { Err(error) }),
        WorkerMsg::Diff {
            request_id,
            ok,
            stat,
            patch,
            error,
            work,
        } => s.hub.deliver_diff(
            request_id,
            DiffReply {
                ok,
                stat,
                patch,
                error,
                work,
            },
        ),
    }
    Ok(())
}

/// Is `session` one that `worker_id` runs? A session never moves, so a yes is remembered.
async fn runs_here(s: &AppState, worker_id: Uuid, session: Uuid) -> Result<bool, sqlx::Error> {
    if s.hub.session_workers.lock().unwrap().get(&session) == Some(&worker_id) {
        return Ok(true);
    }
    let here: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1 AND worker_id = $2)").bind(session).bind(worker_id).fetch_one(&s.db).await?;
    if here {
        s.hub.session_workers.lock().unwrap().insert(session, worker_id);
    }
    Ok(here)
}

/// Saves what was streamed as a message. `whole`: the finished block as the worker has it, which counts
/// more than what was streamed (a restart forgets that).
async fn flush_live(s: &AppState, session_id: Uuid, whole: &str) -> Result<(), sqlx::Error> {
    let live = s.hub.take_live(session_id);
    let text = if whole.trim().is_empty() { &live } else { whole };
    if !text.trim().is_empty() {
        if let Err(e) = add_message(s, session_id, "assistant", text).await {
            s.hub.restore_live(session_id, live);
            return Err(e);
        }
    }
    Ok(())
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct WorkerInput {
    name: Option<String>,
    max_sessions: Option<i32>,
    idle_minutes: Option<i32>,
    notify: Option<bool>,
    allow_machine: Option<bool>,
    allow_simulator_apps: Option<bool>,
}

fn check_capacity(n: Option<i32>) -> ApiResult<Option<i32>> {
    match n {
        Some(n) if !(1..=64).contains(&n) => Err(AppError::bad("Capacity must be 1 to 64 sessions.")),
        n => Ok(n),
    }
}

/// The tools missing now that weren't known to be missing before: all of them on a first connection, none
/// when it says again what it said last time. Named as people know them.
pub fn newly_missing(before: &serde_json::Value, now: &crate::protocol::Tools) -> Vec<&'static str> {
    let agents = crate::tools::Tool::ALL.iter().filter(|t| t.announce_missing()).map(|t| (t.id(), t.name(), now.version(*t)));
    agents
        .chain([("git", "git", now.git.as_deref())])
        .filter(|(key, _, v)| v.is_none() && !before.get(*key).is_some_and(serde_json::Value::is_null))
        .map(|(_, name, _)| name)
        .collect()
}

/// Tells the worker's person (the admins, for this machine's own worker) which tools to install there.
async fn tell_missing(s: &AppState, worker_id: Uuid, missing: &[&str]) -> Result<(), sqlx::Error> {
    if missing.is_empty() {
        return Ok(());
    }
    let (name, owner): (String, Option<Uuid>) = sqlx::query_as("SELECT name, owner_id FROM workers WHERE id = $1").bind(worker_id).fetch_one(&s.db).await?;
    let people: Vec<Uuid> = match owner {
        Some(o) => vec![o],
        None => sqlx::query_scalar("SELECT id FROM users WHERE role = 'admin'").fetch_all(&s.db).await?,
    };
    let list = match missing {
        [one] => one.to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
        [] => return Ok(()),
    };
    for p in people {
        crate::notify::notify(
            s,
            p,
            crate::notify::New {
                kind: "worker_tools",
                title: format!("{name} is missing {list}"),
                body: "Agents there need them. Workers shows how to install them; the worker notices them within a minute.".into(),
                link: "/settings/workers".into(),
                ..Default::default()
            },
        )
        .await;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct NewWorker {
    worker: Worker,
    /// Shown once; only its hash is stored.
    token: String,
    /// Paste on the other machine (empty while the worker network is off): a terminal on macOS and Linux…
    install: Vec<String>,
    /// …and PowerShell on Windows.
    install_windows: Vec<String>,
    /// What this server has a `scraptron` for (Darwin-arm64, Linux-x86_64, Windows-x86_64, …).
    platforms: Vec<String>,
}

async fn fetch_worker(s: &AppState, id: Uuid) -> ApiResult<Worker> {
    let mut w = sqlx::query_as::<_, Worker>(&format!("{WORKER_SELECT} WHERE w.id = $1"))
        .bind(id)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| AppError::not_found("Worker"))?;
    w.online = s.hub.is_online(w.id);
    w.update = s.hub.update_state(w.id);
    w.mine = true;
    w.own = true;
    Ok(w)
}

/// The addresses other machines reach this server's workers on (none while the worker network is off).
fn worker_urls(s: &AppState) -> Vec<String> {
    if let Some(p) = &s.security.public {
        return vec![p.url.clone()];
    }
    let setting = crate::network::NetSetting { enabled: true, address: s.net.address().map(|a| a.to_string()).unwrap_or_default() };
    if s.net.address().is_none() {
        return vec![];
    }
    s.net.status(&setting).urls
}

/// The install lines for macOS and Linux (bash), and for Windows (PowerShell). The token goes into the
/// environment, never onto curl's or the worker's command line.
fn install_lines(s: &AppState, token: &str) -> (Vec<String>, Vec<String>) {
    let urls = worker_urls(s);
    let unix = urls.iter().map(|u| format!("curl -fsSL {u}/install.sh | SCRAPTRON_SERVER={u} SCRAPTRON_WORKER_TOKEN={token} bash")).collect();
    let windows = urls
        .iter()
        .map(|u| format!("$env:SCRAPTRON_SERVER='{u}'; $env:SCRAPTRON_WORKER_TOKEN='{token}'; irm {u}/install.ps1 | iex"))
        .collect();
    (unix, windows)
}

fn new_worker(s: &AppState, worker: Worker, token: String) -> NewWorker {
    let (install, install_windows) = install_lines(s, &token);
    NewWorker { worker, token, install, install_windows, platforms: crate::network::platforms() }
}

/// `POST /api/workers`: a new machine. Returns its token once.
pub async fn create(State(s): State<AppState>, actor: Actor, Json(i): Json<WorkerInput>) -> ApiResult<(StatusCode, Json<NewWorker>)> {
    let name = crate::validate::name("Name", i.name.as_deref().unwrap_or(""))?;
    let max = check_capacity(i.max_sessions)?.unwrap_or(4);
    let token = crate::auth::new_token();
    let id: Uuid = sqlx::query_scalar("INSERT INTO workers (name, token_hash, max_sessions, owner_id) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(&name)
        .bind(token_hash(&token))
        .bind(max)
        .bind(actor.id)
        .fetch_one(&s.db)
        .await?;
    crate::activity::log(&s.db, crate::activity::Entry { kind: "worker.added", message: format!("Worker {name} added"), user_id: Some(actor.id), ..Default::default() }).await?;
    Ok((StatusCode::CREATED, Json(new_worker(&s, fetch_worker(&s, id).await?, token))))
}

/// `PATCH /api/workers/{id}`: rename, change capacity, when idle agents are closed, or whether it shows notifications.
pub async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<WorkerInput>) -> ApiResult<Json<Worker>> {
    let w = owned_worker(&s, &actor, id).await?;
    // What agents may do on a machine is its owner's to allow; an admin may only take it away.
    if (i.allow_machine == Some(true) || i.allow_simulator_apps == Some(true)) && !access::own_worker(&actor, w.owner_id) {
        return Err(AppError::Forbidden("Only the machine's owner can allow that.".into()));
    }
    let name = i.name.as_deref().map(|v| crate::validate::name("Name", v)).transpose()?;
    let max = check_capacity(i.max_sessions)?;
    if i.idle_minutes.is_some_and(|m| !(0..=1440).contains(&m)) {
        return Err(AppError::bad("Close idle agents after 0 to 1440 minutes (0 keeps them open)."));
    }
    let idle: Option<i32> = sqlx::query_scalar(
        "UPDATE workers SET name = COALESCE($2, name), max_sessions = COALESCE($3, max_sessions), idle_minutes = COALESCE($4, idle_minutes), notify = COALESCE($5, notify),
             allow_machine = COALESCE($6, allow_machine), allow_simulator_apps = COALESCE($7, allow_simulator_apps)
         WHERE id = $1 RETURNING idle_minutes",
    )
    .bind(id)
    .bind(name)
    .bind(max)
    .bind(i.idle_minutes)
    .bind(i.notify)
    .bind(i.allow_machine)
    .bind(i.allow_simulator_apps)
    .fetch_optional(&s.db)
    .await?;
    let Some(idle) = idle else {
        return Err(AppError::not_found("Worker"));
    };
    if i.allow_machine == Some(false) || i.allow_simulator_apps == Some(false) {
        super::machine::end_on(&s, id, None).await;
        // An agent that runs keeps the guard it was started with: with the simulators open, it stops.
        if let (true, Some(owner)) = (w.allow_machine && w.allow_simulator_apps, w.owner_id) {
            super::sessions::stop_user_sessions(&s, owner, Some(id)).await;
        }
    }
    if i.idle_minutes.is_some() {
        s.hub.send(id, ServerMsg::Settings { idle_minutes: idle.max(0) as u32 });
    }
    s.hub.emit(UiEvent::Worker { worker_id: id, online: s.hub.is_online(id) });
    Ok(Json(fetch_worker(&s, id).await?))
}

/// `POST /api/workers/{id}/token`: a new token (the old one stops working; the machine needs the new line).
pub async fn rotate(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<NewWorker>> {
    let w = owned_worker(&s, &actor, id).await?;
    if w.is_local {
        return Err(AppError::bad("This machine's worker gets a new token every start."));
    }
    let token = crate::auth::new_token();
    sqlx::query("UPDATE workers SET token_hash = $2 WHERE id = $1").bind(id).bind(token_hash(&token)).execute(&s.db).await?;
    cut_off(&s, id).await;
    Ok(Json(new_worker(&s, fetch_worker(&s, id).await?, token)))
}

/// `DELETE /api/workers/{id}`: revoke a machine. Its token stops working and it is disconnected.
pub async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let w = owned_worker(&s, &actor, id).await?;
    if w.is_local {
        return Err(AppError::bad("This machine's worker can't be removed."));
    }
    // A project that runs on one of its accounts would lose it: before anything is cut off, say which.
    let used: Option<(String, String)> = sqlx::query_as(
        "SELECT a.label, string_agg(DISTINCT p.name, ', ' ORDER BY p.name) FROM project_accounts pa JOIN worker_accounts a ON a.id = pa.account_id
         JOIN projects p ON p.id = pa.project_id WHERE a.worker_id = $1 GROUP BY a.label ORDER BY a.label LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    if let Some((label, projects)) = used {
        return Err(AppError::Conflict(format!("{label} on {} is used by {projects}. Pick another account there first.", w.name)));
    }
    cut_off(&s, id).await;
    sqlx::query("DELETE FROM workers WHERE id = $1").bind(id).execute(&s.db).await?;
    crate::activity::log(&s.db, crate::activity::Entry { kind: "worker.removed", message: format!("Worker {} removed", w.name), user_id: Some(actor.id), ..Default::default() }).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Ends everything on a worker that is about to be cut off. It is told to stop first, idle chats
/// included: their processes are alive too.
pub async fn cut_off(s: &AppState, worker_id: Uuid) {
    let live: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE worker_id = $1 AND status IN ('starting', 'running', 'idle')").bind(worker_id).fetch_all(&s.db).await.unwrap_or_default();
    for id in &live {
        s.hub.send(worker_id, ServerMsg::Stop { session_id: *id, turn: 0 });
    }
    // Out of reach before anything is settled: settling starts what waits, and that mustn't be here.
    s.hub.kick(worker_id);
    super::sessions::interrupt(s, &live, "Stopped: the worker was disconnected.").await;
    // Started just before.
    worker_lost(s, worker_id).await;
}

/// `GET /api/workers/network`
pub async fn network(State(s): State<AppState>, _actor: Actor) -> Json<crate::network::NetStatus> {
    if let Some(p) = &s.security.public {
        return Json(crate::network::NetStatus { enabled: true, address: p.url.clone(), urls: vec![p.url.clone()], hosted: true });
    }
    let setting = crate::network::load_setting(&s.db, crate::network::WORKER_KEY).await;
    Json(s.net.status(&setting))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NetworkInput {
    enabled: bool,
    address: Option<String>,
}

/// `PUT /api/workers/network`: let other machines' workers connect (or stop that).
pub async fn set_network(State(s): State<AppState>, actor: Actor, Json(i): Json<NetworkInput>) -> ApiResult<Json<crate::network::NetStatus>> {
    actor.require_admin()?;
    if s.security.public.is_some() {
        return Err(AppError::Conflict("This server is hosted: workers always connect to its public address.".into()));
    }
    let mut setting = crate::network::load_setting(&s.db, crate::network::WORKER_KEY).await;
    if let Some(a) = i.address {
        crate::network::parse_address(&a)?;
        setting.address = a.trim().to_string();
    }
    setting.enabled = i.enabled;
    if i.enabled {
        let addr = crate::network::parse_address(&setting.address)?;
        s.net
            .start(crate::network::worker_router(s.clone()), addr)
            .await
            .map_err(|e| AppError::Conflict(format!("Could not listen on {addr}: {e}")))?;
    } else {
        s.net.stop().await;
        // Connections already open outlive the listener; close the other machines' ones too.
        let remote: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE NOT is_local").fetch_all(&s.db).await?;
        for id in remote.into_iter().filter(|id| s.hub.is_online(*id)) {
            cut_off(&s, id).await;
        }
    }
    crate::network::save_setting(&s.db, crate::network::WORKER_KEY, &setting).await?;
    Ok(Json(s.net.status(&setting)))
}

// ----- sharing a worker -----

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShareInput {
    access: String,
    providers: Vec<String>,
    max_permission_mode: String,
    /// `null`: any project.
    project_ids: Option<Vec<Uuid>>,
    max_sessions: i32,
    #[serde(default)]
    allow_git: bool,
    #[serde(default)]
    allow_mcp: bool,
    #[serde(default)]
    allow_machine: bool,
    /// Per calendar month; `null` or left out: no cap.
    #[serde(default)]
    cap_turns: Option<i32>,
    #[serde(default)]
    cap_hours: Option<i32>,
}

async fn clean_share(db: &sqlx::PgPool, i: ShareInput) -> ApiResult<Share> {
    let access = crate::validate::one_of("Access", &i.access, access::SHARE_ACCESS)?;
    let mut providers = vec![];
    for p in &i.providers {
        let p = crate::validate::one_of("Tool", p, access::PROVIDERS)?;
        if !providers.contains(&p) {
            providers.push(p);
        }
    }
    if access == "run" && providers.is_empty() {
        return Err(AppError::bad(format!("Pick at least one tool ({}) they may use.", crate::tools::Tool::names_or())));
    }
    let mode = crate::validate::one_of("Most allowed", &i.max_permission_mode, crate::validate::PERMISSION_MODES)?;
    let max = check_capacity(Some(i.max_sessions))?.unwrap_or(2);
    if let Some(ids) = &i.project_ids {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM projects WHERE id = ANY($1)").bind(ids).fetch_one(db).await?;
        if n as usize != ids.len() {
            return Err(AppError::bad("A chosen project does not exist."));
        }
    }
    if i.cap_turns.is_some_and(|n| !(1..=100_000).contains(&n)) {
        return Err(AppError::bad("A turn cap is 1 to 100000 turns a month, or none."));
    }
    if i.cap_hours.is_some_and(|n| !(1..=744).contains(&n)) {
        return Err(AppError::bad("An hour cap is 1 to 744 hours a month, or none."));
    }
    Ok(Share { access, providers, max_permission_mode: mode, project_ids: i.project_ids, max_sessions: max, allow_git: i.allow_git, allow_mcp: i.allow_mcp, allow_machine: i.allow_machine, cap_turns: i.cap_turns, cap_hours: i.cap_hours })
}

#[derive(Serialize, FromRow)]
pub struct ShareRow {
    user_id: Uuid,
    name: String,
    email: String,
    access: String,
    providers: Vec<String>,
    max_permission_mode: String,
    project_ids: Option<Vec<Uuid>>,
    max_sessions: i32,
    allow_git: bool,
    allow_mcp: bool,
    allow_machine: bool,
    cap_turns: Option<i32>,
    cap_hours: Option<i32>,
    /// Their sessions running there now.
    running: i64,
    /// What they used there this calendar month.
    turns_used: i64,
    hours_used: f64,
}

#[derive(Serialize)]
pub struct Shares {
    shares: Vec<ShareRow>,
    invites: Vec<super::account::Invite>,
}

/// `GET /api/workers/{id}/shares` (owner): who may use it, and open invites.
pub async fn shares(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Json<Shares>> {
    owned_worker(&s, &actor, id).await?;
    let shares: Vec<ShareRow> = sqlx::query_as(
        "SELECT sh.user_id, u.name, u.email, sh.access, sh.providers, sh.max_permission_mode, sh.project_ids, sh.max_sessions, sh.allow_git, sh.allow_mcp, sh.allow_machine,
                sh.cap_turns, sh.cap_hours,
                (SELECT count(*) FROM sessions se WHERE se.worker_id = sh.worker_id AND se.user_id = sh.user_id AND se.status IN ('starting', 'running')) AS running,
                (SELECT count(*) FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS turns_used,
                (SELECT COALESCE(sum(extract(epoch FROM (LEAST(COALESCE(t.ended_at, now()), t.started_at + interval '12 hours') - t.started_at))), 0)::float8 / 3600
                   FROM turns t WHERE t.worker_id = sh.worker_id AND t.user_id = sh.user_id AND t.started_at >= GREATEST(date_trunc('month', now()), sh.created_at)) AS hours_used
         FROM worker_shares sh JOIN users u ON u.id = sh.user_id WHERE sh.worker_id = $1 ORDER BY sh.created_at",
    )
    .bind(id)
    .fetch_all(&s.db)
    .await?;
    let invites = super::account::open_invites(&s.db, "worker", Some(id)).await?;
    Ok(Json(Shares { shares, invites }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShareInviteInput {
    email: String,
    #[serde(flatten)]
    share: ShareInput,
}

/// `POST /api/workers/{id}/shares` (owner): invite someone (by link) to use it, with limits.
pub async fn invite_share(
    State(s): State<AppState>,
    actor: Actor,
    Path(id): Path<Uuid>,
    Json(i): Json<ShareInviteInput>,
) -> ApiResult<(StatusCode, Json<super::account::NewInvite>)> {
    let w = shareable_worker(&s, &actor, id).await?;
    let email = crate::validate::email(&i.email)?;
    let share = clean_share(&s.db, i.share).await?;
    let taken: Option<bool> = sqlx::query_scalar(
        "SELECT (u.id = $2 OR EXISTS (SELECT 1 FROM worker_shares WHERE worker_id = $3 AND user_id = u.id)) FROM users u WHERE lower(u.email) = $1",
    )
    .bind(&email)
    .bind(w.owner_id)
    .bind(id)
    .fetch_optional(&s.db)
    .await?;
    if taken == Some(true) {
        return Err(AppError::Conflict("That person can already use this worker. Change their share instead.".into()));
    }
    let inv = super::account::create_invite(&s, &actor, "worker", Some(id), &email, "", serde_json::to_value(&share).unwrap_or_default()).await?;
    Ok((StatusCode::CREATED, Json(inv)))
}

/// `PATCH /api/workers/{id}/shares/{user_id}` (owner): change what they may do.
pub async fn update_share(
    State(s): State<AppState>,
    actor: Actor,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
    Json(i): Json<ShareInput>,
) -> ApiResult<StatusCode> {
    shareable_worker(&s, &actor, id).await?;
    let sh = clean_share(&s.db, i).await?;
    let old = access::share(&s.db, user_id, id).await?.ok_or_else(|| AppError::not_found("Share"))?;
    let n = sqlx::query(
        "UPDATE worker_shares SET access = $3, providers = $4, max_permission_mode = $5, project_ids = $6, max_sessions = $7, allow_git = $8,
             cap_turns = $9, cap_hours = $10, allow_mcp = $11, allow_machine = $12
         WHERE worker_id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user_id)
    .bind(&sh.access)
    .bind(&sh.providers)
    .bind(&sh.max_permission_mode)
    .bind(&sh.project_ids)
    .bind(sh.max_sessions)
    .bind(sh.allow_git)
    .bind(sh.cap_turns)
    .bind(sh.cap_hours)
    .bind(sh.allow_mcp)
    .bind(sh.allow_machine)
    .execute(&s.db)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Share"));
    }
    // What runs there was started under wider limits: it stops, and starts again under the new ones.
    if sh.narrower_than(&old) {
        super::sessions::stop_user_sessions(&s, user_id, Some(id)).await;
        super::machine::end_on(&s, id, Some(user_id)).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /api/workers/{id}/shares/{user_id}`: the owner (or an admin) revokes it, or the person leaves.
/// Their sessions running there stop.
pub async fn remove_share(State(s): State<AppState>, actor: Actor, Path((id, user_id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    if user_id != actor.id {
        owned_worker(&s, &actor, id).await?;
    }
    let n = sqlx::query("DELETE FROM worker_shares WHERE worker_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user_id)
        .execute(&s.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Share"));
    }
    super::sessions::stop_user_sessions(&s, user_id, Some(id)).await;
    super::machine::end_on(&s, id, Some(user_id)).await;
    Ok(StatusCode::NO_CONTENT)
}

// ----- checking a repository from a worker -----

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepoCheckInput {
    repo_url: String,
    #[serde(default)]
    branch: Option<String>,
    /// Check from this worker (left out: the project's or this Mac's, else any online one you may use).
    #[serde(default)]
    worker_id: Option<Uuid>,
    /// For "left out": prefer this project's preferred worker.
    #[serde(default)]
    project_id: Option<Uuid>,
}

#[derive(Serialize)]
pub struct RepoCheck {
    pub worker_id: Uuid,
    pub worker_name: String,
    pub info: crate::protocol::RepoInfo,
}

/// `actor` may start agents on the worker (theirs, or shared with them to run).
pub(crate) async fn can_run(s: &AppState, actor: &Actor, w: Uuid) -> bool {
    match access::run_access(&s.db, actor, w).await {
        Ok(Some(WorkerAccess::Owner)) => true,
        Ok(Some(WorkerAccess::Shared(sh))) => sh.access == "run",
        _ => false,
    }
}

/// Asks a worker to check a repository: does it exist there, which branch, which remote, is `gh` ready.
pub async fn check_repo_on(s: &AppState, actor: &Actor, repo_url: &str, branch: &str, worker: Option<Uuid>, project: Option<Uuid>) -> ApiResult<RepoCheck> {
    let repo = crate::validate::repo(repo_url)?;
    if repo.is_empty() {
        return Err(AppError::bad("Enter the repository first."));
    }
    let branch = crate::validate::branch(if branch.is_empty() { "main" } else { branch })?;
    let id = match worker {
        Some(w) => {
            if !can_run(s, actor, w).await {
                return Err(AppError::bad("Pick a worker you may use."));
            }
            if !s.hub.is_online(w) {
                return Err(AppError::Conflict("That worker is offline, so the repository can't be checked there.".into()));
            }
            w
        }
        None => {
            let preferred: Option<Uuid> = match project {
                Some(p) => sqlx::query_scalar("SELECT preferred_worker_id FROM projects WHERE id = $1").bind(p).fetch_optional(&s.db).await?.flatten(),
                None => None,
            };
            let local: Option<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE is_local").fetch_optional(&s.db).await?;
            let mut order: Vec<Uuid> = preferred.into_iter().chain(local).collect();
            order.extend(s.hub.online());
            let mut found = None;
            for w in order {
                if s.hub.is_online(w) && can_run(s, actor, w).await {
                    found = Some(w);
                    break;
                }
            }
            found.ok_or_else(|| AppError::Conflict("No worker you may use is online to check the repository from.".into()))?
        }
    };
    let name: String = sqlx::query_scalar("SELECT name FROM workers WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_repo(request_id);
    s.hub.send(id, ServerMsg::CheckRepo { request_id, repo_url: repo, branch });
    match tokio::time::timeout(std::time::Duration::from_secs(40), rx).await {
        Ok(Ok(info)) => Ok(RepoCheck { worker_id: id, worker_name: name, info }),
        _ => Err(AppError::Conflict(format!("{name} did not answer in time (an old worker version can't check repositories; restart it)."))),
    }
}

#[derive(Deserialize)]
pub struct BrowseQuery {
    #[serde(default)]
    path: String,
    #[serde(default)]
    hidden: bool,
}

#[derive(Serialize)]
pub struct Browse {
    worker_id: Uuid,
    worker_name: String,
    #[serde(flatten)]
    listing: crate::protocol::DirListing,
}

/// `GET /api/workers/{id}/files?path=…`: a folder on that worker, for picking a project's folder.
/// Only the worker's owner (file names on someone's machine are theirs, even when they share it to run agents).
pub async fn browse(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Query(q): Query<BrowseQuery>) -> ApiResult<Json<Browse>> {
    // The worker's own person; a worker with no owner (this machine's) belongs to the admins.
    let owner: Option<Option<Uuid>> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1").bind(id).fetch_optional(&s.db).await?;
    let Some(owner) = owner else { return Err(AppError::not_found("Worker")) };
    if !(owner == Some(actor.id) || (owner.is_none() && actor.admin)) {
        return Err(AppError::Forbidden("Only this worker's owner can browse its folders. Type the folder's path instead.".into()));
    }
    if q.path.len() > 4096 || q.path.contains('\0') {
        return Err(AppError::bad("That path is not valid."));
    }
    if !s.hub.is_online(id) {
        return Err(AppError::Conflict("That worker is offline, so its folders can't be shown.".into()));
    }
    let name: String = sqlx::query_scalar("SELECT name FROM workers WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_dir(request_id);
    s.hub.send(id, ServerMsg::ListDir { request_id, path: q.path, hidden: q.hidden });
    match tokio::time::timeout(std::time::Duration::from_secs(15), rx).await {
        Ok(Ok(listing)) => Ok(Json(Browse { worker_id: id, worker_name: name, listing })),
        _ => Err(AppError::Conflict(format!("{name} did not answer in time (an older worker version can't list folders; restart it)."))),
    }
}

/// `POST /api/repos/check`
pub async fn check_repo(State(s): State<AppState>, actor: Actor, Json(i): Json<RepoCheckInput>) -> ApiResult<Json<RepoCheck>> {
    if let Some(p) = i.project_id {
        access::require_project(&s.db, &actor, p, crate::access::Role::Viewer).await?;
    }
    Ok(Json(check_repo_on(&s, &actor, &i.repo_url, i.branch.as_deref().unwrap_or(""), i.worker_id, i.project_id).await?))
}

#[cfg(test)]
mod tests {
    use crate::protocol::Tools;
    use serde_json::json;

    #[test]
    fn only_tools_newly_missing_are_told() {
        let none = Tools::default();
        assert_eq!(super::newly_missing(&json!({}), &none), ["Claude Code", "Codex", "git"]);
        assert_eq!(super::newly_missing(&json!({"claude": null, "codex": null, "git": null}), &none), Vec::<&str>::new());
        assert_eq!(super::newly_missing(&json!({"claude": "2.1", "codex": null, "git": "2"}), &none), ["Claude Code", "git"]);
        let all = Tools { git: Some("2".into()), ..Default::default() }.with(crate::tools::Tool::Claude, "2").with(crate::tools::Tool::Codex, "1");
        assert!(super::newly_missing(&json!({}), &all).is_empty());
    }
}
