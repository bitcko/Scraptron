//! What each agent may do in the app and on machines (Settings → Permissions), and the check of it for every
//! call of an agent's tools (`gate`, called where a chat's token is accepted).
//!
//! Only the agent's owner changes it, signed in to the browser: neither the local token nor an access token
//! may, since what holds one could then give an agent more than its person did. The CEO Manager can ask
//! (`ask_for`); its person decides, in the chat, like about hiring.
//!
//! Permissions are the most an agent may do. The rest still counts: the person's role on the project, their
//! plan approval setting, the machine owner's switches and a share's limits.

use axum::extract::{Path, State};
use axum::http::Method;
use axum::routing::{get, patch, post};
use axum::{Extension, Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use super::manager_org::{agents_named, propose};
use crate::access::Actor;
use crate::auth::{PmSession, WithToken};
use crate::error::{ApiResult, AppError};
use crate::protocol::MachineAsk;
use crate::state::AppState;
use crate::validate;

pub const APP: &[&str] = &["board", "issues", "company", "start"];
pub const WORKER: &[&str] = &["commands", "browser", "phones"];

pub fn router() -> Router<AppState> {
    Router::new().route("/permissions", get(list)).route("/permissions/{agent}", patch(change))
}

pub fn pm() -> Router<AppState> {
    Router::new().route("/access", get(own)).route("/org/permissions", get(pm_list)).route("/org/permissions/ask", post(ask_for))
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct Permissions {
    pub id: Uuid,
    pub name: String,
    pub display_name: String,
    pub avatar: String,
    pub color: String,
    pub role: String,
    pub kind: String,
    pub provider: String,
    pub permission_mode: String,
    pub git_access: bool,
    pub app_access: Vec<String>,
    pub worker_access: Vec<String>,
}

impl Permissions {
    pub fn app(&self, what: &str) -> bool {
        self.app_access.iter().any(|a| a == what)
    }

    pub fn worker(&self, what: &str) -> bool {
        self.worker_access.iter().any(|a| a == what)
    }

    /// The CEO Manager, the Product Owner or the Scrum Master.
    pub fn assistant(&self) -> bool {
        self.kind != "agent"
    }

    /// The permission mode its use of a machine counts as: a team agent's own, and for an assistant (whose tool
    /// always runs held to Scraptron's) Auto when it may run commands.
    pub fn machine_mode(&self) -> &str {
        match (self.assistant(), self.worker("commands")) {
            (false, _) => &self.permission_mode,
            (true, true) => "auto",
            (true, false) => "acceptEdits",
        }
    }

    /// Its person name with the name only it has, for whoever decides about it.
    fn called(&self) -> String {
        match (self.assistant(), self.display_name.is_empty() || self.display_name == self.name) {
            (true, false) => self.display_name.clone(),
            (_, true) => self.name.clone(),
            (false, false) => format!("{} ({})", self.display_name, self.name),
        }
    }
}

const SELECT: &str = "SELECT id, name, display_name, avatar, color, role, kind, provider, permission_mode, git_access, app_access, worker_access FROM agents";

pub async fn of_agent(db: &sqlx::PgPool, agent: Uuid) -> Result<Permissions, sqlx::Error> {
    sqlx::query_as(&format!("{SELECT} WHERE id = $1")).bind(agent).fetch_one(db).await
}

/// Those of the agent whose chat this is.
pub async fn of_chat(db: &sqlx::PgPool, session: Uuid) -> Result<Permissions, sqlx::Error> {
    sqlx::query_as(&format!("{SELECT} WHERE id = (SELECT agent_id FROM sessions WHERE id = $1)")).bind(session).fetch_one(db).await
}

/// The part of a machine a tool uses.
pub fn part(ask: &MachineAsk) -> &'static str {
    match ask {
        MachineAsk::Run { .. } | MachineAsk::ListRunning {} | MachineAsk::ReadOutput { .. } | MachineAsk::StopRunning { .. } => "commands",
        MachineAsk::PhoneList {} | MachineAsk::PhoneStart { .. } | MachineAsk::PhoneInstall { .. } | MachineAsk::PhoneOpen { .. } | MachineAsk::PhoneScreenshot { .. }
        | MachineAsk::PhoneReadScreen { .. } | MachineAsk::PhoneTap { .. } | MachineAsk::PhoneType { .. } | MachineAsk::PhoneSwipe { .. } | MachineAsk::PhoneStop { .. } => "phones",
        _ => "browser",
    }
}

/// The permission a call of an agent's tools needs, by its path below `/pm`. What isn't here every agent of
/// that kind may do: reading, its own notes and questions, and proposing what waits for its person.
fn needed(method: &Method, path: &str) -> Option<&'static str> {
    let looks = *method == Method::GET;
    match path.trim_matches('/').split('/').collect::<Vec<_>>()[..] {
        ["board", "issues", ..] | ["work", "issues", ..] => Some("issues"),
        ["board", ..] => Some("board"),
        // Asking is not changing: the person decides.
        ["org", "permissions", ..] => None,
        ["app", "rhythm"] => None,
        ["app", "cards", ..] | ["app", "sprints", ..] => Some("board"),
        ["app", "chats", ..] | ["app", "schedules", ..] => Some("start"),
        ["app", ..] => Some("company"),
        ["org", ..] | ["projects", ..] | ["work", "projects", ..] if !looks => Some("company"),
        ["work", "tasks", "reassign" | "retry" | "changes"] => Some("start"),
        ["work", "tasks", "cancel"] => Some("board"),
        _ => None,
    }
}

/// How people know a permission.
fn label(what: &str) -> &'static str {
    match what {
        "board" => "Board",
        "issues" => "GitHub issues",
        "company" => "Company",
        "start" => "Start work",
        "commands" => "Commands",
        "browser" => "Browser",
        "phones" => "Phones",
        _ => "Git and GitHub",
    }
}

pub fn refused(what: &str) -> AppError {
    AppError::Forbidden(format!("\"{}\" is off for you. Tell the person: they can turn it on in Settings → Permissions.", label(what)))
}

/// Refuses a call the chat's agent has no permission for. `path` is the whole one.
pub async fn gate(s: &AppState, session: PmSession, method: &Method, path: &str) -> ApiResult<()> {
    let path = path.trim_start_matches("/api").trim_start_matches("/pm");
    // A message to an agent sets it to work, so for the manager it is starting work. Team agents help each
    // other as before, and the Scrum Master asks them for its retrospective.
    let asks = path.trim_matches('/') == "ask";
    let Some(what) = needed(method, path).or(asks.then_some("start")) else { return Ok(()) };
    let has = of_chat(&s.db, session.0).await?;
    if has.app(what) || (asks && has.kind != "manager") { Ok(()) } else { Err(refused(what)) }
}

/// `GET /api/permissions`: your agents and your three assistants.
async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Permissions>>> {
    super::manager::manager_for(&s.db, actor.id).await?;
    super::product_owner::product_owner_for(&s.db, actor.id).await?;
    super::scrum::scrum_master_for(&s.db, actor.id).await?;
    Ok(Json(of_person(&s.db, actor.id).await?))
}

async fn of_person(db: &sqlx::PgPool, person: Uuid) -> Result<Vec<Permissions>, sqlx::Error> {
    sqlx::query_as(&format!("{SELECT} WHERE owner_id = $1 ORDER BY array_position(ARRAY['manager', 'product_owner', 'scrum_master'], kind) NULLS LAST, lower(COALESCE(NULLIF(display_name, ''), name))"))
        .bind(person)
        .fetch_all(db)
        .await
}

/// What to turn on and off, by name (`git` too), and a team agent's permission mode.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Change {
    pub on: Vec<String>,
    pub off: Vec<String>,
    pub mode: Option<String>,
}

impl Change {
    /// Whether it makes sense for this agent, with why not.
    fn check(&self, a: &Permissions) -> ApiResult<()> {
        for w in self.on.iter().chain(&self.off) {
            if w != "git" && !APP.contains(&w.as_str()) && !WORKER.contains(&w.as_str()) {
                return Err(AppError::bad(format!("There is no permission {w:?}. There are: {}, {}, git.", APP.join(", "), WORKER.join(", "))));
            }
            if self.on.contains(w) && self.off.contains(w) {
                return Err(AppError::bad(format!("{} can't be turned on and off at once.", label(w))));
            }
        }
        if self.on.iter().any(|w| w == "company") && a.kind != "manager" {
            return Err(AppError::bad("Only the CEO Manager changes projects, teams and agents."));
        }
        if !a.assistant() && self.on.iter().chain(&self.off).any(|w| w == "commands") {
            return Err(AppError::bad("A team agent runs commands in the permission mode Auto. Change its mode instead."));
        }
        if let Some(m) = &self.mode {
            if a.assistant() {
                return Err(AppError::bad("The CEO Manager, the Product Owner and the Scrum Master have no permission mode. Turn Commands on or off instead."));
            }
            validate::one_of("Permission mode", m, validate::PERMISSION_MODES)?;
        }
        if self.on.is_empty() && self.off.is_empty() && self.mode.is_none() {
            return Err(AppError::bad("Say what to change."));
        }
        Ok(())
    }

    /// In words, for the person deciding.
    fn said(&self, a: &Permissions) -> String {
        let names = |v: &[String]| v.iter().map(|w| label(w)).collect::<Vec<_>>().join(", ");
        let mut parts = vec![];
        if !self.on.is_empty() {
            parts.push(format!("turn on {}", names(&self.on)));
        }
        if !self.off.is_empty() {
            parts.push(format!("turn off {}", names(&self.off)));
        }
        if let Some(m) = &self.mode {
            parts.push(format!("set the permission mode to {}", super::machine::mode_name(m)));
        }
        format!("Permissions of {}: {}", a.called(), parts.join("; "))
    }
}

/// Changes an agent of `actor`'s own, and ends what it runs where it no longer may.
pub async fn apply(s: &AppState, actor: &Actor, agent: Uuid, c: &Change) -> ApiResult<Permissions> {
    let mut tx = s.db.begin().await?;
    let before: Permissions = sqlx::query_as(&format!("{SELECT} WHERE id = $1 AND owner_id = $2 FOR UPDATE")).bind(agent).bind(actor.id).fetch_optional(&mut *tx).await?.ok_or_else(|| AppError::not_found("Agent"))?;
    c.check(&before)?;
    let next = |all: &[&str], now: &[String]| -> Vec<String> {
        all.iter().map(|w| w.to_string()).filter(|w| !c.off.contains(w) && (c.on.contains(w) || now.contains(w))).collect()
    };
    let git = !c.off.iter().any(|w| w == "git") && (before.git_access || c.on.iter().any(|w| w == "git"));
    sqlx::query("UPDATE agents SET app_access = $2, worker_access = $3, git_access = $4, permission_mode = COALESCE($5, permission_mode), updated_at = now() WHERE id = $1")
        .bind(agent)
        .bind(next(APP, &before.app_access))
        .bind(next(WORKER, &before.worker_access))
        .bind(git)
        .bind(&c.mode)
        .execute(&mut *tx)
        .await?;
    crate::activity::log(
        &mut *tx,
        crate::activity::Entry { agent_id: (!before.assistant()).then_some(agent), kind: "agent.permissions", message: c.said(&before), user_id: Some(actor.id), ..Default::default() },
    )
    .await?;
    tx.commit().await?;
    let after = of_agent(&s.db, agent).await?;
    let less = WORKER.iter().any(|w| before.worker(w) && !after.worker(w)) || (before.git_access && !after.git_access) || crate::access::strictest(before.machine_mode(), after.machine_mode()) != before.machine_mode();
    if less {
        let running: Vec<(Uuid, Vec<Uuid>)> = sqlx::query_as("SELECT worker_id, array_agg(id) FROM sessions WHERE agent_id = $1 AND worker_id IS NOT NULL GROUP BY worker_id").bind(agent).fetch_all(&s.db).await?;
        for (worker, session_ids) in running {
            s.hub.send(worker, crate::protocol::ServerMsg::MachineEnd { session_ids, gone: false });
        }
        // A team agent's tool keeps the mode and git it was started with until its turn ends, so it stops.
        if !after.assistant() && (before.git_access && !after.git_access || crate::access::strictest(&before.permission_mode, &after.permission_mode) != before.permission_mode) {
            let turns: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE agent_id = $1 AND status IN ('starting', 'running')").bind(agent).fetch_all(&s.db).await?;
            super::sessions::stop_sessions(s, &turns).await;
        }
    }
    Ok(after)
}

/// Changing what agents may do takes the person themselves, signed in.
pub fn in_person(token: Option<Extension<WithToken>>) -> ApiResult<()> {
    match token {
        Some(_) => Err(AppError::Forbidden("Sign in to Scraptron in the browser for this: a token can't change what agents may do.".into())),
        None => Ok(()),
    }
}

/// `PATCH /api/permissions/{agent}`.
async fn change(State(s): State<AppState>, actor: Actor, token: Option<Extension<WithToken>>, Path(agent): Path<Uuid>, Json(c): Json<Change>) -> ApiResult<Json<Permissions>> {
    in_person(token)?;
    Ok(Json(apply(&s, &actor, agent, &c).await?))
}

/// `GET /api/pm/access`: which tools to offer in this chat (`scraptron mcp`). Each call is checked anyway.
async fn own(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let a = of_chat(&s.db, pm.0).await?;
    Ok(Json(json!({ "app": a.app_access, "worker": a.worker_access })))
}

/// `get_permissions`: what each agent may do, for the manager.
async fn pm_list(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let agents: Vec<Value> = of_person(&s.db, actor.id)
        .await?
        .iter()
        .map(|a| {
            json!({ "agent": a.name, "person_name": a.display_name, "app": a.app_access, "worker": a.worker_access, "git": a.git_access,
                    "permission_mode": if a.assistant() { Value::Null } else { json!(a.permission_mode) } })
        })
        .collect();
    Ok(Json(json!({ "agents": agents })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AskIn {
    agent: String,
    #[serde(default)]
    on: Vec<String>,
    #[serde(default)]
    off: Vec<String>,
    #[serde(default)]
    mode: Option<String>,
}

/// `change_permissions`: asks the CEO. Nothing changes before they approve, also not for the manager itself.
async fn ask_for(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<AskIn>) -> ApiResult<Json<Value>> {
    let actor = super::manager::pm_actor(&s, pm).await?;
    let c = Change { on: b.on, off: b.off, mode: b.mode };
    let kind = match b.agent.trim().to_lowercase().as_str() {
        "ceo manager" | "manager" | "me" => Some("manager"),
        "product owner" => Some("product_owner"),
        "scrum master" => Some("scrum_master"),
        _ => None,
    };
    let own = of_person(&s.db, actor.id).await?;
    let found = match kind {
        Some(k) => own.iter().find(|a| a.kind == k).map(|a| a.id),
        None => own.iter().find(|a| a.assistant() && a.name == b.agent.trim()).map(|a| a.id),
    };
    let id = match found {
        Some(id) => id,
        None => agents_named(&s, &actor, std::slice::from_ref(&b.agent)).await?.remove(0).0,
    };
    let a = own.iter().find(|a| a.id == id).ok_or_else(|| AppError::Forbidden("That agent belongs to someone else, who decides what it may do.".into()))?;
    c.check(a)?;
    propose(&s, &actor, pm.0, "change_permissions", c.said(a), json!({ "agent_id": id, "change": c })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_change_needs_its_permission() {
        let n = |m: Method, p: &str| needed(&m, p);
        for (m, p, what) in [
            (Method::POST, "/board/cards", Some("board")),
            (Method::PATCH, "/board/cards", Some("board")),
            (Method::POST, "/board/cards/move", Some("board")),
            (Method::POST, "/work/tasks/cancel", Some("board")),
            (Method::GET, "/board/issues", Some("issues")),
            (Method::POST, "/board/issues/import", Some("issues")),
            (Method::POST, "/work/issues", Some("issues")),
            (Method::POST, "/org/agents", Some("company")),
            (Method::POST, "/org/mcp-servers/link", Some("company")),
            (Method::POST, "/projects", Some("company")),
            (Method::PATCH, "/work/projects", Some("company")),
            (Method::POST, "/work/tasks/retry", Some("start")),
            (Method::POST, "/app/skills/delete", Some("company")),
            (Method::POST, "/app/cards/delete", Some("board")),
            (Method::POST, "/app/chats/merge", Some("start")),
            (Method::GET, "/app/rhythm", None),
            (Method::GET, "/org/workers", None),
            (Method::POST, "/org/permissions/ask", None),
            (Method::POST, "/plans", None),
            (Method::GET, "/company", None),
            (Method::POST, "/machine", None),
        ] {
            assert_eq!(n(m.clone(), p), what, "{m} {p}");
        }
    }
}
