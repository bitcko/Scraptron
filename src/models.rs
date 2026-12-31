//! Rows returned by the API, with the relations the UI needs, and the request bodies.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub status: String,
    pub repo_url: String,
    pub default_branch: String,
    /// `git`, `folder` (agents work right in `folder`, without git) or `scratch` (a folder the worker makes).
    pub workspace_kind: String,
    /// The folder of a `folder` project, on its worker.
    pub folder: String,
    /// Chats' worktrees go in the repository's own folder (`<folder>/.claude/worktrees/`) instead of a clone of
    /// Scraptron's. Only for a git project whose repository is a folder path.
    pub worktrees_in_folder: bool,
    /// An agent that reviews finished tasks before the person does (`None`: the person alone).
    pub reviewer_id: Option<Uuid>,
    /// How many cards a board column may hold, by status (`{"running": 3}`).
    pub wip_limits: serde_json::Value,
    /// Pull requests close the GitHub issue a task came from, and accepting it comments there.
    pub issue_writeback: bool,
    /// The template it started from (`software`, `design`, …; empty for older projects).
    pub template: String,
    /// New sessions of this project run on this worker when it is online and has room. A project without
    /// git runs only there, since its folder is on that machine.
    pub preferred_worker_id: Option<Uuid>,
    pub owner_id: Option<Uuid>,
    pub owner_name: Option<String>,
    /// The requester's role here: viewer, editor or manager.
    #[sqlx(skip)]
    pub my_role: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub team_ids: Vec<Uuid>,
    pub agent_ids: Vec<Uuid>,
    pub open_tasks: i64,
    pub done_tasks: i64,
}

pub const PROJECT_SELECT: &str = r#"
SELECT p.id, p.name, p.description, p.status, p.repo_url, p.default_branch, p.workspace_kind, p.folder, p.worktrees_in_folder, p.reviewer_id, p.wip_limits, p.issue_writeback, p.template, p.preferred_worker_id, p.owner_id, (SELECT name FROM users WHERE id = p.owner_id) AS owner_name, p.created_at, p.updated_at,
       COALESCE((SELECT array_agg(team_id ORDER BY team_id) FROM project_teams WHERE project_id = p.id), '{}') AS team_ids,
       COALESCE((SELECT array_agg(agent_id ORDER BY agent_id) FROM project_agents WHERE project_id = p.id), '{}') AS agent_ids,
       (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.status NOT IN ('done', 'rejected')) AS open_tasks,
       (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_tasks
FROM projects p"#;

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ProjectInput {
    pub name: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub repo_url: Option<String>,
    pub default_branch: Option<String>,
    pub workspace_kind: Option<String>,
    pub folder: Option<String>,
    pub worktrees_in_folder: Option<bool>,
    /// `null` clears it; leaving it out keeps it.
    #[serde(deserialize_with = "present")]
    pub reviewer_id: Option<Option<Uuid>>,
    /// Column limits by status; a missing status has none.
    pub wip_limits: Option<std::collections::BTreeMap<String, i32>>,
    pub issue_writeback: Option<bool>,
    pub template: Option<String>,
    /// `null` clears it; leaving it out keeps it.
    #[serde(deserialize_with = "present")]
    pub preferred_worker_id: Option<Option<Uuid>>,
}

/// Tells "field sent as null" (Some(None)) apart from "field left out" (None).
pub(crate) fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Debug, Serialize, FromRow)]
pub struct Team {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub color: String,
    pub owner_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub member_ids: Vec<Uuid>,
    pub project_ids: Vec<Uuid>,
    /// What each agent does in this team, e.g. {"<agent id>": "Lead"} (only those with a role).
    pub member_roles: serde_json::Value,
    pub people_count: i64,
}

pub const TEAM_SELECT: &str = r#"
SELECT tm.id, tm.name, tm.description, tm.color, tm.owner_id, tm.created_at, tm.updated_at,
       COALESCE((SELECT array_agg(agent_id ORDER BY agent_id) FROM team_members WHERE team_id = tm.id), '{}') AS member_ids,
       COALESCE((SELECT array_agg(project_id ORDER BY project_id) FROM project_teams WHERE team_id = tm.id), '{}') AS project_ids,
       COALESCE((SELECT json_object_agg(agent_id, role) FROM team_members WHERE team_id = tm.id AND role <> ''), '{}'::json) AS member_roles,
       (SELECT count(*) FROM team_people WHERE team_id = tm.id) AS people_count
FROM teams tm"#;

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TeamInput {
    pub name: Option<String>,
    pub description: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct Agent {
    pub id: Uuid,
    pub name: String,
    pub display_name: String,
    pub avatar: String,
    pub color: String,
    pub role: String,
    pub description: String,
    pub instructions: String,
    pub provider: String,
    pub model: String,
    pub permission_mode: String,
    /// May commit, pull, merge, push and open pull requests without asking.
    pub git_access: bool,
    /// `ollama` or `lmstudio`: runs on that model server on the worker, with `model`. Empty: the tool's account.
    pub local: String,
    pub source: String,
    pub owner_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub team_ids: Vec<Uuid>,
    pub project_ids: Vec<Uuid>,
    pub open_tasks: i64,
    /// What its tool's default model turned out to be on its owner's machines, for an agent that names none.
    /// Empty: not known yet (no chat ran on it).
    pub default_model: String,
}

pub const AGENT_SELECT: &str = r#"
SELECT a.id, a.name, a.display_name, a.avatar, a.color, a.role, a.description, a.instructions, a.provider, a.model, a.permission_mode, a.git_access, a.local_server AS local,
       a.source, a.owner_id, a.created_at, a.updated_at,
       COALESCE((SELECT array_agg(team_id ORDER BY team_id) FROM team_members WHERE agent_id = a.id), '{}') AS team_ids,
       COALESCE((SELECT array_agg(project_id ORDER BY project_id) FROM project_agents WHERE agent_id = a.id), '{}') AS project_ids,
       (SELECT count(*) FROM tasks t WHERE t.assignee_id = a.id AND t.status NOT IN ('done', 'rejected')) AS open_tasks,
       COALESCE((SELECT d.model FROM worker_default_models d JOIN workers w ON w.id = d.worker_id
                 WHERE d.provider = a.provider AND a.local_server = '' AND (w.owner_id = a.owner_id OR w.owner_id IS NULL)
                 ORDER BY d.seen_at DESC LIMIT 1), '') AS default_model
FROM agents a"#;

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct AgentInput {
    pub name: Option<String>,
    pub display_name: Option<String>,
    pub avatar: Option<String>,
    pub color: Option<String>,
    pub role: Option<String>,
    pub description: Option<String>,
    pub instructions: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub permission_mode: Option<String>,
    pub git_access: Option<bool>,
    /// `ollama`, `lmstudio`, or empty to use the tool's own account.
    pub local: Option<String>,
    pub team_ids: Option<Vec<Uuid>>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct Task {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub assignee_id: Option<Uuid>,
    pub assignee_name: Option<String>,
    /// The worker it should run on (`None`: Scraptron picks), and the session running or last run for it.
    pub worker_id: Option<Uuid>,
    pub worker_name: Option<String>,
    pub session_id: Option<Uuid>,
    /// Tasks of the same plan it waits for.
    pub depends_on: Vec<Uuid>,
    /// Of those, the ones not finished yet (by title).
    pub waiting_for: Vec<String>,
    /// Every chat that worked on it, newest first: `{id, agent_id, agent_name, status, created_at}`.
    pub chats: serde_json::Value,
    /// Where its work stood in git when its chat last finished (`WorkState`), or null.
    pub work: Option<serde_json::Value>,
    /// The review: rounds of the reviewer agent's requests, its last word (`accepted` / `changes`), what was
    /// said and by whom.
    pub review_rounds: i32,
    pub review_verdict: String,
    pub review_note: String,
    pub review_by: String,
    /// Its reviewer waits for room on the machine (the scheduler asks it then).
    pub review_waiting: bool,
    /// `task`, `epic`, `story` or `subtask`, and what it belongs to (an epic, or a story or task).
    pub kind: String,
    pub parent_id: Option<Uuid>,
    pub parent_title: Option<String>,
    /// "Done when" criteria.
    pub acceptance: Vec<String>,
    pub points: Option<i32>,
    /// Where it came from (an import), e.g. `github` and `owner/repo#42`.
    pub source: String,
    pub source_ref: String,
    /// What it holds, and how much of that is finished (done or rejected).
    pub children: i64,
    pub children_done: i64,
    /// Its place in its column (lower is higher up), its labels and when it is due.
    pub position: f64,
    /// The sprint it is in.
    pub sprint_id: Option<Uuid>,
    pub labels: Vec<String>,
    pub due_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

pub const TASK_SELECT: &str = r#"
SELECT t.id, t.project_id, p.name AS project_name, t.title, t.description, t.status, t.priority, t.assignee_id,
       COALESCE(NULLIF(a.display_name, ''), a.name) AS assignee_name, t.worker_id, wk.name AS worker_name, t.session_id, t.depends_on,
       COALESCE((SELECT array_agg(d.title ORDER BY d.created_at) FROM tasks d WHERE d.id = ANY(t.depends_on) AND d.status NOT IN ('review', 'done', 'rejected')), '{}') AS waiting_for,
       COALESCE((SELECT json_agg(json_build_object('id', se.id, 'agent_id', se.agent_id, 'agent_name', COALESCE(NULLIF(sa.display_name, ''), sa.name), 'status', se.status, 'created_at', se.created_at) ORDER BY se.created_at DESC)
                 FROM sessions se JOIN agents sa ON sa.id = se.agent_id WHERE se.task_id = t.id), '[]') AS chats,
       t.work, t.review_rounds, t.review_verdict, t.review_note, t.review_by, t.review_waiting,
       t.kind, t.parent_id, (SELECT pt.title FROM tasks pt WHERE pt.id = t.parent_id) AS parent_title, t.acceptance, t.points, t.source, t.source_ref,
       (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id) AS children,
       (SELECT count(*) FROM tasks c WHERE c.parent_id = t.id AND c.status IN ('done', 'rejected')) AS children_done,
       t.position, t.sprint_id, t.labels, t.due_at, t.created_at, t.updated_at, t.completed_at
FROM tasks t
JOIN projects p ON p.id = t.project_id
LEFT JOIN agents a ON a.id = t.assignee_id
LEFT JOIN workers wk ON wk.id = t.worker_id"#;

#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TaskInput {
    pub project_id: Option<Uuid>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    /// `Some(None)` (JSON `null`) unassigns.
    #[serde(default, with = "double_option")]
    pub assignee_id: Option<Option<Uuid>>,
    /// `Some(None)` lets Scraptron pick the worker again.
    #[serde(default, with = "double_option")]
    pub worker_id: Option<Option<Uuid>>,
    pub kind: Option<String>,
    /// `Some(None)` takes it out of its epic or story.
    #[serde(default, with = "double_option")]
    pub parent_id: Option<Option<Uuid>>,
    pub acceptance: Option<Vec<String>>,
    /// `Some(None)` clears the estimate.
    #[serde(default, with = "double_option")]
    pub points: Option<Option<i32>>,
    pub labels: Option<Vec<String>>,
    /// `Some(None)` clears the due date.
    #[serde(default, with = "double_option")]
    pub due_at: Option<Option<DateTime<Utc>>>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct Activity {
    pub id: i64,
    pub project_id: Option<Uuid>,
    pub project_name: Option<String>,
    pub agent_id: Option<Uuid>,
    pub agent_name: Option<String>,
    pub task_id: Option<Uuid>,
    pub kind: String,
    pub message: String,
    /// The person who did it, when a person did.
    pub user_name: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub const ACTIVITY_SELECT: &str = r#"
SELECT ac.id, ac.project_id, p.name AS project_name, ac.agent_id, a.name AS agent_name, ac.task_id, ac.kind, ac.message,
       (SELECT name FROM users WHERE id = ac.user_id) AS user_name, ac.created_at
FROM activity ac
LEFT JOIN projects p ON p.id = ac.project_id
LEFT JOIN agents a ON a.id = ac.agent_id"#;

/// Tells "field missing" (keep) apart from "field is null" (clear).
mod double_option {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        Option::<T>::deserialize(d).map(Some)
    }
}
