//! A person's library of skills (`/api/skills`): written in the app or brought in as files, versioned, and given
//! to agents, teams or projects. Like MCP servers, a skill goes with its owner's own chats only (`for_chat`).

use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, patch, put};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::{self, Actor};
use crate::error::{ApiResult, AppError};
use crate::protocol::SkillSpec;
use crate::state::AppState;
use crate::validate;

const MAX_SKILLS: i64 = 200;
const MAX_FILES: usize = 20;
/// All of a skill's text together.
const MAX_BYTES: usize = 512 * 1024;

pub fn router() -> Router<AppState> {
    Router::new().route("/skills", get(list).post(create)).route("/skills/{id}", patch(update).delete(remove)).route("/skills/{id}/uses", put(set_uses))
}

#[derive(Debug, Serialize, FromRow)]
pub struct Skill {
    id: Uuid,
    name: String,
    description: String,
    body: String,
    files: Value,
    version: i32,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    agent_ids: Vec<Uuid>,
    team_ids: Vec<Uuid>,
    project_ids: Vec<Uuid>,
}

const SELECT: &str = "SELECT k.id, k.name, k.description, k.body, k.files, k.version, k.created_at, k.updated_at,
        COALESCE((SELECT array_agg(agent_id) FROM agent_skills WHERE skill_id = k.id), '{}') AS agent_ids,
        COALESCE((SELECT array_agg(team_id) FROM team_skills WHERE skill_id = k.id), '{}') AS team_ids,
        COALESCE((SELECT array_agg(project_id) FROM project_skills WHERE skill_id = k.id), '{}') AS project_ids
     FROM skills k";

async fn fetch(db: &sqlx::PgPool, actor: &Actor, id: Uuid) -> ApiResult<Skill> {
    sqlx::query_as::<_, Skill>(&format!("{SELECT} WHERE k.id = $1 AND k.owner_id = $2")).bind(id).bind(actor.id).fetch_optional(db).await?.ok_or_else(|| AppError::not_found("Skill"))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    body: Option<String>,
    /// Other files, replacing the old ones when given.
    #[serde(default)]
    files: Option<BTreeMap<String, String>>,
    /// A whole SKILL.md (front matter and all), as brought in from a folder: its name, description and body
    /// are taken from it.
    #[serde(default)]
    skill_md: Option<String>,
}

/// `name`, `description` and the body from a SKILL.md's front matter.
pub fn parse_skill_md(text: &str) -> ApiResult<(String, String, String)> {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let rest = text.strip_prefix("---\n").ok_or_else(|| AppError::bad("A SKILL.md starts with front matter: ---, then name: and description:, then ---."))?;
    let end = rest.find("\n---").ok_or_else(|| AppError::bad("The SKILL.md's front matter has no closing ---."))?;
    let (front, body) = (&rest[..end], rest[end + 4..].trim_start_matches(['-', '\n']));
    let field = |k: &str| {
        front.lines().find_map(|l| l.strip_prefix(&format!("{k}:")).map(|v| v.trim().trim_matches('"').trim_matches('\'').to_string()))
    };
    let name = field("name").ok_or_else(|| AppError::bad("The SKILL.md's front matter needs a name."))?;
    let description = field("description").ok_or_else(|| AppError::bad("The SKILL.md's front matter needs a description."))?;
    Ok((name, description, body.trim().to_string()))
}

/// The SKILL.md Scraptron writes for a skill.
pub fn skill_md(name: &str, description: &str, body: &str) -> String {
    format!("---\nname: {name}\ndescription: {}\n---\n\n{}\n", description.replace('\n', " "), body.trim())
}

fn check(name: &str, description: &str, body: &str, files: &BTreeMap<String, String>) -> ApiResult<(String, String)> {
    let name = name.trim();
    if name.is_empty() || name.len() > 64 || name.starts_with('-') || !name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(AppError::bad("Name the skill with lowercase letters, digits and dashes (like release-steps), 64 at most."));
    }
    let description = description.trim();
    if description.is_empty() {
        return Err(AppError::bad("Say when an agent should use the skill: its description is how the agent decides."));
    }
    validate::text("Description", description, 1024)?;
    if files.len() > MAX_FILES {
        return Err(AppError::bad(format!("A skill has at most {MAX_FILES} files besides SKILL.md.")));
    }
    for path in files.keys() {
        let ok = !path.is_empty()
            && path.len() <= 200
            && !path.starts_with('/')
            && !path.starts_with('-')
            && path != "SKILL.md"
            && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..")
            && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'));
        if !ok {
            return Err(AppError::bad(format!("{path:?} can't be a file of a skill: a relative path of letters, digits, . _ - and /.")));
        }
    }
    let bytes = body.len() + description.len() + files.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>();
    if bytes > MAX_BYTES || files.values().any(|v| v.contains('\0')) {
        return Err(AppError::bad("A skill is text, half a megabyte at most."));
    }
    Ok((name.to_string(), description.to_string()))
}

async fn list(State(s): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Skill>>> {
    Ok(Json(sqlx::query_as::<_, Skill>(&format!("{SELECT} WHERE k.owner_id = $1 ORDER BY k.name")).bind(actor.id).fetch_all(&s.db).await?))
}

async fn create(State(s): State<AppState>, actor: Actor, Json(i): Json<Input>) -> ApiResult<(StatusCode, Json<Skill>)> {
    let (name, description, body) = match &i.skill_md {
        Some(md) => parse_skill_md(md)?,
        None => (i.name.clone().unwrap_or_default(), i.description.clone().unwrap_or_default(), i.body.clone().unwrap_or_default()),
    };
    let id = create_skill(&s.db, &actor, &name, &description, &body, i.files.unwrap_or_default()).await?;
    Ok((StatusCode::CREATED, Json(fetch(&s.db, &actor, id).await?)))
}

// ----- shared with the CEO Manager's tools (`routes/manager_org.rs`) -----

/// A new skill of `actor`'s, after the same checks as the Skills page.
pub async fn create_skill(db: &sqlx::PgPool, actor: &Actor, name: &str, description: &str, body: &str, files: BTreeMap<String, String>) -> ApiResult<Uuid> {
    let (name, description) = check(name, description, body, &files)?;
    let have: i64 = sqlx::query_scalar("SELECT count(*) FROM skills WHERE owner_id = $1").bind(actor.id).fetch_one(db).await?;
    if have >= MAX_SKILLS {
        return Err(AppError::bad(format!("You have {MAX_SKILLS} skills already. Delete ones you don't use first.")));
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO skills (owner_id, name, description, body, files) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (owner_id, name) DO NOTHING RETURNING id")
        .bind(actor.id)
        .bind(&name)
        .bind(&description)
        .bind(body.trim())
        .bind(serde_json::to_value(&files).unwrap_or_default())
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::Conflict(format!("You have a skill called {name} already.")))?;
    crate::activity::log(
        db,
        crate::activity::Entry { kind: "skill.created", user_id: Some(actor.id), message: format!("Skill {name} written"), detail: Some(serde_json::json!({ "before": null, "after": { "name": name, "description": description } })), ..Default::default() },
    )
    .await?;
    Ok(id)
}

/// Changes a skill of `actor`'s (left out: unchanged). Its version goes up.
pub async fn update_skill(db: &sqlx::PgPool, actor: &Actor, id: Uuid, name: Option<String>, description: Option<String>, body: Option<String>, files: Option<BTreeMap<String, String>>) -> ApiResult<()> {
    let old = fetch(db, actor, id).await?;
    let before = serde_json::json!({ "name": old.name, "description": old.description, "version": old.version });
    let (name, description, body) = (name.unwrap_or(old.name), description.unwrap_or(old.description), body.unwrap_or(old.body));
    let files = match files {
        Some(f) => f,
        None => serde_json::from_value(old.files).unwrap_or_default(),
    };
    let (name, description) = check(&name, &description, &body, &files)?;
    let res = sqlx::query("UPDATE skills SET name = $3, description = $4, body = $5, files = $6, version = version + 1, updated_at = now() WHERE id = $1 AND owner_id = $2")
        .bind(id)
        .bind(actor.id)
        .bind(&name)
        .bind(&description)
        .bind(body.trim())
        .bind(serde_json::to_value(&files).unwrap_or_default())
        .execute(db)
        .await;
    match res {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(AppError::Conflict(format!("You have a skill called {name} already."))),
        r => r?,
    };
    crate::activity::log(
        db,
        crate::activity::Entry { kind: "skill.updated", user_id: Some(actor.id), message: format!("Skill {name} changed"), detail: Some(serde_json::json!({ "before": before, "after": { "name": name, "description": description, "version": old.version + 1 } })), ..Default::default() },
    )
    .await?;
    Ok(())
}

/// One of `actor`'s skills by name (any case) or id.
pub async fn named_skill(db: &sqlx::PgPool, actor: &Actor, text: &str) -> ApiResult<Option<(Uuid, String)>> {
    Ok(sqlx::query_as("SELECT id, name FROM skills WHERE owner_id = $1 AND (id::text = lower($2) OR lower(name) = lower($2))").bind(actor.id).bind(text.trim()).fetch_optional(db).await?)
}

/// `actor`'s skills in a few words each, with where each is given (by name).
pub async fn summaries(db: &sqlx::PgPool, actor: &Actor) -> ApiResult<Vec<Value>> {
    Ok(sqlx::query_scalar(
        "SELECT json_build_object('id', k.id, 'name', k.name, 'description', k.description, 'version', k.version,
                'agents', COALESCE((SELECT json_agg(a.name ORDER BY a.name) FROM agent_skills x JOIN agents a ON a.id = x.agent_id WHERE x.skill_id = k.id), '[]'),
                'teams', COALESCE((SELECT json_agg(t.name ORDER BY t.name) FROM team_skills x JOIN teams t ON t.id = x.team_id WHERE x.skill_id = k.id), '[]'),
                'projects', COALESCE((SELECT json_agg(p.name ORDER BY p.name) FROM project_skills x JOIN projects p ON p.id = x.project_id WHERE x.skill_id = k.id), '[]'))
         FROM skills k WHERE k.owner_id = $1 ORDER BY k.name",
    )
    .bind(actor.id)
    .fetch_all(db)
    .await?)
}

async fn update(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<Input>) -> ApiResult<Json<Skill>> {
    let (name, description, body) = match &i.skill_md {
        Some(md) => {
            let (n, d, b) = parse_skill_md(md)?;
            (Some(n), Some(d), Some(b))
        }
        None => (i.name, i.description, i.body),
    };
    update_skill(&s.db, &actor, id, name, description, body, i.files).await?;
    Ok(Json(fetch(&s.db, &actor, id).await?))
}

pub(super) async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM skills WHERE id = $1 AND owner_id = $2").bind(id).bind(actor.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("Skill"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Uses {
    #[serde(default)]
    agent_ids: Vec<Uuid>,
    #[serde(default)]
    team_ids: Vec<Uuid>,
    #[serde(default)]
    project_ids: Vec<Uuid>,
}

async fn set_uses(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(u): Json<Uses>) -> ApiResult<Json<Skill>> {
    fetch(&s.db, &actor, id).await?;
    let (agents, teams, projects) = (access::visible_agents(&s.db, &actor).await?, access::visible_teams(&s.db, &actor).await?, access::visible_projects(&s.db, &actor).await?);
    if u.agent_ids.iter().any(|a| !agents.contains(a)) {
        return Err(AppError::not_found("Agent"));
    }
    if u.team_ids.iter().any(|t| !teams.contains(t)) {
        return Err(AppError::not_found("Team"));
    }
    if u.project_ids.iter().any(|p| !projects.contains(p)) {
        return Err(AppError::not_found("Project"));
    }
    let mut tx = s.db.begin().await?;
    for (table, col, ids) in [("agent_skills", "agent_id", &u.agent_ids), ("team_skills", "team_id", &u.team_ids), ("project_skills", "project_id", &u.project_ids)] {
        sqlx::query(&format!("DELETE FROM {table} WHERE skill_id = $1")).bind(id).execute(&mut *tx).await?;
        sqlx::query(&format!("INSERT INTO {table} ({col}, skill_id) SELECT DISTINCT x, $1 FROM unnest($2::uuid[]) AS x")).bind(id).bind(ids).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(Json(fetch(&s.db, &actor, id).await?))
}

/// The skills `user`'s chat with `agent` on `project` gets, as folders.
pub async fn for_chat(s: &AppState, agent: Uuid, project: Option<Uuid>, user: Option<Uuid>) -> Result<Vec<SkillSpec>, sqlx::Error> {
    let Some(user) = user else { return Ok(vec![]) };
    let rows: Vec<(String, String, String, Value)> = sqlx::query_as(
        "SELECT k.name, k.description, k.body, k.files FROM skills k
         WHERE k.owner_id = $1 AND (
             EXISTS (SELECT 1 FROM agent_skills a WHERE a.skill_id = k.id AND a.agent_id = $2)
             OR EXISTS (SELECT 1 FROM team_skills t JOIN team_members tm ON tm.team_id = t.team_id WHERE t.skill_id = k.id AND tm.agent_id = $2)
             OR EXISTS (SELECT 1 FROM project_skills p WHERE p.skill_id = k.id AND p.project_id = $3))
         ORDER BY k.name",
    )
    .bind(user)
    .bind(agent)
    .bind(project)
    .fetch_all(&s.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(name, description, body, files)| {
            let mut all: BTreeMap<String, String> = serde_json::from_value(files).unwrap_or_default();
            all.insert("SKILL.md".into(), skill_md(&name, &description, &body));
            SkillSpec { name, files: all }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_skill_md_is_read_and_written() {
        let (n, d, b) = parse_skill_md("---\nname: release-steps\ndescription: \"Use when releasing.\"\n---\n\n# Steps\n1. Tag\n").unwrap();
        assert_eq!((n.as_str(), d.as_str(), b.as_str()), ("release-steps", "Use when releasing.", "# Steps\n1. Tag"));
        assert!(parse_skill_md("# no front matter").is_err());
        assert!(parse_skill_md("---\nname: x\n---\nbody").is_err(), "needs a description");
        let md = skill_md("x", "Use it.\nAlways.", "Do it.");
        assert_eq!(parse_skill_md(&md).unwrap(), ("x".into(), "Use it. Always.".into(), "Do it.".into()));
        let files = |p: &str| BTreeMap::from([(p.to_string(), "x".to_string())]);
        assert!(check("x", "d", "", &files("scripts/check.sh")).is_ok());
        for bad in ["../up", "/abs", "a/../b", "SKILL.md", "a b", "-x"] {
            assert!(check("x", "d", "", &files(bad)).is_err(), "{bad}");
        }
        assert!(check("Bad Name", "d", "", &BTreeMap::new()).is_err());
        assert!(check("x", " ", "", &BTreeMap::new()).is_err());
    }
}
