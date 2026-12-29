//! Who may see and do what. Every API handler that touches people's data asks here.
//!
//! - Admins manage accounts and workers, not what is in other people's projects: a project, its chats,
//!   agents and teams are private to the people who were let in, admins included.
//! - A project is visible to its owner and its members; a member's role decides what they may do.
//!   Members of the owner's workspace (`workspace_members`) have their role on every project the owner has.
//! - Agents and teams are visible to their owner and to members of the projects they work on.
//! - A worker is usable by its owner; a share gives one person `view` or `run` access with limits.

use std::collections::HashMap;

use axum::extract::{FromRequestParts, OptionalFromRequestParts};
use axum::http::request::Parts;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::error::{ApiResult, AppError};

/// The signed-in person making the request (set by the request guard).
#[derive(Debug, Clone, Serialize)]
pub struct Actor {
    pub id: Uuid,
    pub email: String,
    pub name: String,
    pub admin: bool,
}

impl<S: Send + Sync> FromRequestParts<S> for Actor {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<Actor>()
            .cloned()
            .ok_or_else(|| AppError::Unauthorized("Sign in first.".into()))
    }
}

impl<S: Send + Sync> OptionalFromRequestParts<S> for Actor {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Option<Self>, Self::Rejection> {
        Ok(parts.extensions.get::<Actor>().cloned())
    }
}

impl Actor {
    /// Is `owner` this person? Agents, teams and projects are changed only by their owner.
    pub fn is(&self, owner: Option<Uuid>) -> bool {
        owner == Some(self.id)
    }

    /// May manage (rename, share, remove) a worker that belongs to `owner`: its owner or an admin.
    pub fn manages_worker(&self, owner: Option<Uuid>) -> bool {
        self.admin || self.is(owner)
    }

    pub fn require_admin(&self) -> ApiResult<()> {
        if self.admin {
            Ok(())
        } else {
            Err(AppError::Forbidden("Only an admin can do that.".into()))
        }
    }
}

/// A person's role on a project. The owner is a manager.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Viewer,
    Editor,
    Manager,
}

impl Role {
    pub fn parse(s: &str) -> Option<Role> {
        match s {
            "viewer" => Some(Role::Viewer),
            "editor" => Some(Role::Editor),
            "manager" => Some(Role::Manager),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Viewer => "viewer",
            Role::Editor => "editor",
            Role::Manager => "manager",
        }
    }
}

/// `actor`'s role on a project, or `None` when they can't see it (or it doesn't exist).
pub async fn project_role(db: &PgPool, a: &Actor, project_id: Uuid) -> Result<Option<Role>, sqlx::Error> {
    // Their own membership, the best role any of their teams on this project gives them, and their
    // role in the owner's workspace.
    let row: Option<(Option<Uuid>, Option<String>, Vec<String>)> = sqlx::query_as(
        "SELECT p.owner_id, m.role,
                COALESCE((SELECT array_agg(tp.role) FROM team_people tp JOIN project_teams pt ON pt.team_id = tp.team_id
                          WHERE pt.project_id = p.id AND tp.user_id = $2), '{}')
                || COALESCE((SELECT array_agg(wm.role) FROM workspace_members wm WHERE wm.owner_id = p.owner_id AND wm.user_id = $2), '{}')
         FROM projects p
         LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $2
         WHERE p.id = $1",
    )
    .bind(project_id)
    .bind(a.id)
    .fetch_optional(db)
    .await?;
    Ok(row.and_then(|(owner, role, team_roles)| {
        if owner == Some(a.id) {
            Some(Role::Manager)
        } else {
            role.iter().chain(team_roles.iter()).filter_map(|r| Role::parse(r)).max()
        }
    }))
}

/// Fails unless `actor` has at least `min` on the project. A project they can't see is "not found".
pub async fn require_project(db: &PgPool, a: &Actor, project_id: Uuid, min: Role) -> ApiResult<Role> {
    match project_role(db, a, project_id).await? {
        None => Err(AppError::not_found("Project")),
        Some(r) if r < min => Err(AppError::Forbidden(
            match min {
                Role::Viewer => "You can't see this project.",
                Role::Editor => "Viewers can't change this project. Ask a project manager for the editor role.",
                Role::Manager => "Only a project manager can do that.",
            }
            .into(),
        )),
        Some(r) => Ok(r),
    }
}

/// Every project `actor` can see, with their role.
pub async fn project_roles(db: &PgPool, a: &Actor) -> Result<HashMap<Uuid, Role>, sqlx::Error> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, 'manager' FROM projects WHERE owner_id = $1
         UNION ALL
         SELECT m.project_id, m.role FROM project_members m WHERE m.user_id = $1
         UNION ALL
         SELECT pt.project_id, tp.role FROM team_people tp JOIN project_teams pt ON pt.team_id = tp.team_id WHERE tp.user_id = $1
         UNION ALL
         SELECT p.id, wm.role FROM workspace_members wm JOIN projects p ON p.owner_id = wm.owner_id WHERE wm.user_id = $1",
    )
    .bind(a.id)
    .fetch_all(db)
    .await?;
    // The best role wins (owner, direct membership, a team, or the owner's workspace).
    let mut out: HashMap<Uuid, Role> = HashMap::new();
    for (id, r) in rows {
        if let Some(r) = Role::parse(&r) {
            let e = out.entry(id).or_insert(r);
            *e = (*e).max(r);
        }
    }
    Ok(out)
}

pub async fn visible_projects(db: &PgPool, a: &Actor) -> Result<Vec<Uuid>, sqlx::Error> {
    Ok(project_roles(db, a).await?.into_keys().collect())
}

/// Agents `actor` can see: their own (with their own manager), those of workspaces they are in (not
/// the owner's manager), and those working on their projects.
pub async fn visible_agents(db: &PgPool, a: &Actor) -> Result<Vec<Uuid>, sqlx::Error> {
    let projects = visible_projects(db, a).await?;
    sqlx::query_scalar(
        "SELECT id FROM agents WHERE owner_id = $1
            OR (kind = 'agent' AND owner_id IN (SELECT owner_id FROM workspace_members WHERE user_id = $1))
            OR id IN (SELECT agent_id FROM project_agents WHERE project_id = ANY($2))
            OR id IN (SELECT tm.agent_id FROM team_members tm JOIN project_teams pt ON pt.team_id = tm.team_id WHERE pt.project_id = ANY($2))",
    )
    .bind(a.id)
    .bind(&projects)
    .fetch_all(db)
    .await
}

/// Teams `actor` can see: their own, those of workspaces they are in, and those on their projects.
pub async fn visible_teams(db: &PgPool, a: &Actor) -> Result<Vec<Uuid>, sqlx::Error> {
    let projects = visible_projects(db, a).await?;
    sqlx::query_scalar(
        "SELECT id FROM teams WHERE owner_id = $1 OR owner_id IN (SELECT owner_id FROM workspace_members WHERE user_id = $1) OR id IN (SELECT team_id FROM project_teams WHERE project_id = ANY($2))
            OR id IN (SELECT team_id FROM team_people WHERE user_id = $1)",
    )
        .bind(a.id)
        .bind(&projects)
        .fetch_all(db)
        .await
}

/// What a person may do on a worker that was shared with them.
#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Share {
    pub access: String,
    pub providers: Vec<String>,
    pub max_permission_mode: String,
    /// `None`: any project.
    pub project_ids: Option<Vec<Uuid>>,
    pub max_sessions: i32,
    /// Agents with git access may use it here. Off unless the owner turns it on.
    #[serde(default)]
    pub allow_git: bool,
    /// The extra MCP servers (and skills with scripts) of its person may run here. Off unless the owner turns it on.
    #[serde(default)]
    pub allow_mcp: bool,
    /// Its person's agents may run commands and apps, a browser and phones here. Off unless the owner turns it on.
    #[serde(default)]
    pub allow_machine: bool,
    /// The most turns, and hours of agent time, its person may use here per calendar month (`None`: no cap).
    #[serde(default)]
    pub cap_turns: Option<i32>,
    #[serde(default)]
    pub cap_hours: Option<i32>,
}

impl Share {
    /// May start `tool` on `project` here.
    pub fn allows(&self, tool: &str, project: Option<Uuid>) -> bool {
        self.providers.iter().any(|p| p == tool) && self.allows_project(project)
    }

    /// May run, or read files, for `project` here (whatever the tool).
    pub fn allows_project(&self, project: Option<Uuid>) -> bool {
        self.access == "run"
            && match (&self.project_ids, project) {
                (None, _) => true,
                (Some(list), Some(p)) => list.contains(&p),
                (Some(_), None) => false,
            }
    }

    /// Takes something away that `old` allowed (so what runs under `old` must stop).
    pub fn narrower_than(&self, old: &Share) -> bool {
        (old.access == "run" && self.access != "run")
            || old.providers.iter().any(|p| !self.providers.contains(p))
            || strictest(&self.max_permission_mode, &old.max_permission_mode) != strictest(&old.max_permission_mode, &old.max_permission_mode)
            || (old.allow_git && !self.allow_git)
            || (old.allow_mcp && !self.allow_mcp)
            || (old.allow_machine && !self.allow_machine)
            || match (&old.project_ids, &self.project_ids) {
                (_, None) => false,
                (None, Some(_)) => true,
                (Some(o), Some(n)) => o.iter().any(|p| !n.contains(p)),
            }
    }
}

pub const SHARE_ACCESS: &[&str] = &["view", "run"];
/// The tools a share may allow.
pub const PROVIDERS: &[&str] = crate::tools::Tool::IDS;

/// `owner` has full use of the worker; otherwise the share, if any.
pub enum WorkerAccess {
    Owner,
    Shared(Share),
}

/// Who may see and manage a worker (rename, share, remove): its owner and admins, or the share.
/// Running agents there is `run_access`: being an admin isn't enough.
pub async fn worker_access(db: &PgPool, a: &Actor, worker_id: Uuid) -> Result<Option<WorkerAccess>, sqlx::Error> {
    access_if(db, a, worker_id, |owner| a.manages_worker(owner)).await
}

/// Is the worker `a`'s own machine? One with no owner (this machine's, before accounts) is the admins'.
pub fn own_worker(a: &Actor, owner: Option<Uuid>) -> bool {
    match owner {
        Some(o) => o == a.id,
        None => a.admin,
    }
}

/// Who may run agents on a worker: the person whose machine it is, or someone it is shared with.
/// An agent there uses that person's files and logins, so an admin needs a share like anyone else.
pub async fn run_access(db: &PgPool, a: &Actor, worker_id: Uuid) -> Result<Option<WorkerAccess>, sqlx::Error> {
    access_if(db, a, worker_id, |owner| own_worker(a, owner)).await
}

async fn access_if(db: &PgPool, a: &Actor, worker_id: Uuid, full: impl Fn(Option<Uuid>) -> bool) -> Result<Option<WorkerAccess>, sqlx::Error> {
    let owner: Option<Option<Uuid>> = sqlx::query_scalar("SELECT owner_id FROM workers WHERE id = $1")
        .bind(worker_id)
        .fetch_optional(db)
        .await?;
    let Some(owner) = owner else { return Ok(None) };
    if full(owner) {
        return Ok(Some(WorkerAccess::Owner));
    }
    Ok(share(db, a.id, worker_id).await?.map(WorkerAccess::Shared))
}

/// The worker's share with one person, if any.
pub async fn share(db: &PgPool, user: Uuid, worker_id: Uuid) -> Result<Option<Share>, sqlx::Error> {
    sqlx::query_as("SELECT access, providers, max_permission_mode, project_ids, max_sessions, allow_git, allow_mcp, allow_machine, cap_turns, cap_hours FROM worker_shares WHERE worker_id = $1 AND user_id = $2")
        .bind(worker_id)
        .bind(user)
        .fetch_optional(db)
        .await
}

/// Permission modes from least to most allowed.
const MODE_ORDER: &[&str] = &["manual", "plan", "acceptEdits", "auto"];

/// The stricter of two permission modes.
/// An unknown mode counts as `manual`, so nothing unexpected ever reaches a command line.
pub fn strictest(a: &str, b: &str) -> &'static str {
    let rank = |m: &str| MODE_ORDER.iter().position(|x| *x == m).unwrap_or(0);
    MODE_ORDER[rank(a).min(rank(b))]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_order() {
        assert!(Role::Viewer < Role::Editor && Role::Editor < Role::Manager);
        assert_eq!(Role::parse("editor"), Some(Role::Editor));
        assert_eq!(Role::parse("owner"), None);
    }

    #[test]
    fn narrower_shares() {
        let p = Uuid::new_v4();
        let base = Share { access: "run".into(), providers: vec!["claude".into()], max_permission_mode: "plan".into(), project_ids: Some(vec![p]), max_sessions: 2, allow_git: true, allow_mcp: false, allow_machine: true, cap_turns: None, cap_hours: None };
        assert!(!base.narrower_than(&base));
        assert!(Share { access: "view".into(), ..base.clone() }.narrower_than(&base));
        assert!(Share { providers: vec!["codex".into()], ..base.clone() }.narrower_than(&base));
        assert!(Share { max_permission_mode: "manual".into(), ..base.clone() }.narrower_than(&base));
        assert!(Share { allow_git: false, ..base.clone() }.narrower_than(&base));
        assert!(Share { project_ids: Some(vec![]), ..base.clone() }.narrower_than(&base));
        assert!(base.narrower_than(&Share { project_ids: None, ..base.clone() }));
        assert!(!Share { project_ids: None, max_permission_mode: "auto".into(), ..base.clone() }.narrower_than(&base));
    }

    #[test]
    fn strictest_mode() {
        assert_eq!(strictest("auto", "plan"), "plan");
        assert_eq!(strictest("manual", "acceptEdits"), "manual");
        assert_eq!(strictest("acceptEdits", "acceptEdits"), "acceptEdits");
        // Unknown counts as the strictest.
        assert_eq!(strictest("bypassPermissions", "auto"), "manual");
    }
}
