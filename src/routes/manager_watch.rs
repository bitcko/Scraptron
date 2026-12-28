//! The CEO Manager's tools for seeing what agents made and where things stand (`scraptron mcp` →
//! `/api/pm/watch/*`, as the manager's person): the files a chat changed and their text, a project's
//! repository, what agents used, and a note to the CEO between chats.
//!
//! All of it is read-only except `notify_ceo`, which goes through the app's notifications (the bell and
//! the person's devices) and is rate-limited. Files are read on the chat's machine, only inside the chat's
//! own folder (the worker refuses `..`, absolute paths and links that lead out), and turned into text the
//! same way as `read_attachment` (`crate::extract`).

use std::collections::BTreeMap;

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::manager::pm_actor;
use super::manager_org::{names_of, unknown};
use super::sessions::{diff_of, require_session};
use crate::access::{self, Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::protocol::{ServerMsg, WorkerMsg, WorkspaceSpec};
use crate::state::AppState;

/// The manager's tools.
pub fn pm() -> Router<AppState> {
    Router::new()
        .route("/watch/sessions/{id}/files", get(session_files))
        .route("/watch/sessions/{id}/read", post(read_session_file))
        .route("/watch/repo", get(repo_status))
        .route("/watch/usage", get(usage))
        .route("/watch/notify", post(notify_ceo))
}

/// How much of a file's text one answer carries (characters), as `read_attachment`.
const PART: usize = 40_000;
/// At most this many folders are looked into for sizes and times.
const MAX_FOLDERS: usize = 20;
/// Notes to the CEO: at most this many an hour.
const NOTES_PER_HOUR: i64 = 5;

// ---------- a chat's files ----------

/// The files a diff touches, with what happened to each, from its `diff --git` headers.
fn changed_files(patch: &str) -> Vec<(String, &'static str)> {
    let mut out: Vec<(String, &'static str)> = vec![];
    for line in patch.lines() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            // `a/x b/x`; a path with spaces is quoted, and the second half is the one that exists now.
            let path = rest.rsplit_once(" b/").map(|(_, b)| b).unwrap_or(rest).trim_matches('"').to_string();
            out.push((path, "changed"));
        } else if let Some(last) = out.last_mut() {
            if line.starts_with("new file mode") {
                last.1 = "added";
            } else if line.starts_with("deleted file mode") {
                last.1 = "deleted";
            }
        }
    }
    out
}

/// The chat's own folder, as the worker's file reader takes it: everything is read inside it only.
fn chat_folder(worktree: &str) -> WorkspaceSpec {
    WorkspaceSpec { kind: "folder".into(), folder: worktree.into(), ..Default::default() }
}

/// Asks a chat's machine to list a folder of, or read a file in, the chat's folder.
async fn on_chat_machine(s: &AppState, worker: Uuid, worktree: &str, path: &str, read: bool) -> ApiResult<WorkerMsg> {
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_files(request_id);
    s.hub.send(worker, ServerMsg::ProjectFiles { request_id, workspace: chat_folder(worktree), path: path.into(), read });
    match tokio::time::timeout(std::time::Duration::from_secs(30), rx).await {
        Ok(Ok(m)) => Ok(m),
        _ => Err(AppError::Conflict("The chat's machine did not answer in time (an older worker can't show files; restart it).".into())),
    }
}

/// The machine a chat ran on and its folder, when the machine is online.
async fn chat_place(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<(Uuid, String)> {
    let session = require_session(s, actor, id, Role::Viewer).await?;
    if session.worktree.is_empty() {
        return Err(AppError::bad("This chat has no folder yet: it hasn't started working."));
    }
    let worker = session.worker_id.filter(|w| s.hub.is_online(*w)).ok_or_else(|| AppError::Conflict("The machine this chat ran on is offline, so its files can't be read now.".into()))?;
    // Reading a chat's folder reads that machine, as the Files tab does: your own, or shared with you for this project.
    super::files::may_read(s, actor, worker, session.project_id).await?;
    Ok((worker, session.worktree))
}

/// `get_session_artifacts`: the files a chat created, changed or deleted, with size, type and time.
async fn session_files(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (worker, worktree) = chat_place(&s, &actor, id).await?;
    let diff = diff_of(&s, &actor, id).await?;
    if !diff.ok {
        return Err(AppError::Conflict(format!("Its changes couldn't be read: {}", diff.error)));
    }
    let files = changed_files(&diff.patch);
    // Sizes and times, folder by folder.
    let mut by_folder: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (path, change) in &files {
        if *change != "deleted" {
            let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
            by_folder.entry(dir.to_string()).or_default().push(name.to_string());
        }
    }
    let mut meta: BTreeMap<String, (u64, Option<u64>)> = BTreeMap::new();
    for dir in by_folder.keys().take(MAX_FOLDERS) {
        if let WorkerMsg::ProjectFiles { ok: true, listing: Some(l), .. } = on_chat_machine(&s, worker, &worktree, dir, false).await? {
            for e in l.entries.iter().filter(|e| !e.dir) {
                let full = if dir.is_empty() { e.name.clone() } else { format!("{dir}/{}", e.name) };
                meta.insert(full, (e.size, e.modified));
            }
        }
    }
    let list: Vec<Value> = files
        .iter()
        .map(|(path, change)| {
            let (size, modified) = meta.get(path).copied().map(|(s, m)| (Some(s), m)).unwrap_or((None, None));
            let name = path.rsplit('/').next().unwrap_or(path);
            json!({
                "path": path,
                "change": change,
                "size": size,
                "type": crate::worker::project_files::mime_of(name),
                "modified": modified.and_then(|t| chrono::DateTime::from_timestamp(t as i64, 0)).map(|t| t.to_rfc3339()),
            })
        })
        .collect();
    let cut = diff.patch.ends_with("(diff cut at 400 KB)");
    Ok(Json(json!({
        "session_id": id,
        "files": list,
        "note": if list.is_empty() { "This chat changed no files.".to_string() } else if cut { "The list may miss some files: the chat changed a lot. Read one with read_session_file.".to_string() } else { "Read one with read_session_file (its path).".to_string() },
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadFile {
    path: String,
    #[serde(default)]
    part: Option<usize>,
}

/// `read_session_file`: the text of a file in a chat's folder (PDF, Word, Excel, PowerPoint, Markdown, text),
/// in parts, as `read_attachment` reads attached files.
async fn read_session_file(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Path(id): Path<Uuid>, Json(b): Json<ReadFile>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let path = b.path.trim().trim_start_matches("./").to_string();
    if path.is_empty() || path.len() > 1000 || path.starts_with('/') || path.starts_with('~') || path.split('/').any(|p| p == "..") || path.chars().any(char::is_control) {
        return Err(AppError::bad("Give a path inside the chat's folder, as get_session_artifacts lists it."));
    }
    let (worker, worktree) = chat_place(&s, &actor, id).await?;
    let file = match on_chat_machine(&s, worker, &worktree, &path, true).await? {
        WorkerMsg::ProjectFiles { ok: true, file: Some(f), .. } => f,
        WorkerMsg::ProjectFiles { error, .. } => return Err(AppError::bad(error)),
        _ => return Err(AppError::Conflict("The chat's machine gave no file.".into())),
    };
    let bytes = crate::b64::decode(&file.data).ok_or_else(|| AppError::Conflict("The file came back damaged; try again.".into()))?;
    let name = path.rsplit('/').next().unwrap_or(&path).to_string();
    let shown = name.clone();
    let text = tokio::task::spawn_blocking(move || crate::extract::text_of(&name, &bytes))
        .await
        .map_err(|_| AppError::bad(format!("{shown} couldn't be read.")))?
        .map_err(AppError::bad)?;
    let parts = crate::extract::parts(&text, PART);
    let n = parts.len().max(1);
    let part = b.part.unwrap_or(1);
    if part == 0 || part > n {
        return Err(AppError::bad(format!("{path} has {n} part{}; ask for part 1 to {n}.", if n == 1 { "" } else { "s" })));
    }
    Ok(Json(json!({
        "path": path,
        "type": file.mime,
        "size": file.size,
        "part": part,
        "parts": n,
        "text": parts.get(part - 1).copied().unwrap_or(""),
        "next": if part < n { format!("Read part {} next (read_session_file with part {}).", part + 1, part + 1) } else { "That is the end of the file.".to_string() },
    })))
}

// ---------- a project's repository ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RepoQuery {
    project: String,
}

/// A project the person can see, by name or id.
async fn visible_project(s: &AppState, actor: &Actor, text: &str) -> ApiResult<(Uuid, String)> {
    let text = text.trim();
    let visible = access::visible_projects(&s.db, actor).await?;
    let Some(id) = super::projects::named_project(&s.db, text, &visible).await? else {
        return Err(AppError::bad(unknown("project", text, &names_of(&s.db, "projects", &visible).await?)));
    };
    let name: String = sqlx::query_scalar("SELECT name FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    Ok((id, name))
}

/// `get_repo_status`: the project's branch, uncommitted changes, ahead and behind, recent commits and open
/// pull requests, read on its machine. A project without git says so instead of failing.
async fn repo_status(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Query(q): Query<RepoQuery>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let (id, name) = visible_project(&s, &actor, &q.project).await?;
    let (kind, repo): (String, String) = sqlx::query_as("SELECT workspace_kind, repo_url FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    if kind != "git" {
        return Ok(Json(json!({ "project": name, "git": false, "message": format!("{name} is not a git repository: its work lives in a folder without git, so there are no branches or commits to show.") })));
    }
    if repo.trim().is_empty() {
        return Ok(Json(json!({ "project": name, "git": false, "message": format!("{name} has no repository yet. Attach one with update_project (repo).") })));
    }
    let workspace = super::sessions::project_workspace(&s, id).await?;
    let (worker, machine) = super::files::files_machine(&s, &actor, id).await?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_files(request_id);
    s.hub.send(worker, ServerMsg::RepoStatus { request_id, workspace });
    match tokio::time::timeout(std::time::Duration::from_secs(45), rx).await {
        Ok(Ok(WorkerMsg::RepoStatus { ok: true, status: Some(st), .. })) => Ok(Json(json!({ "project": name, "git": true, "machine": machine, "status": st, "note": "Ahead and behind are as of the last fetch on that machine." }))),
        Ok(Ok(WorkerMsg::RepoStatus { error, .. })) if error == "not a git repository" => {
            Ok(Json(json!({ "project": name, "git": false, "message": format!("{name}'s folder on {machine} is not a git repository (or isn't there yet).") })))
        }
        Ok(Ok(WorkerMsg::RepoStatus { error, .. })) => Err(AppError::Conflict(format!("{machine} couldn't read the repository: {error}"))),
        _ => {
            s.hub.forget_files(request_id);
            Err(AppError::Conflict(format!("{machine} did not answer in time (an older worker can't do this; restart it to update).")))
        }
    }
}

// ---------- usage ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UsageQuery {
    #[serde(default)]
    project: Option<String>,
    #[serde(default)]
    agent: Option<String>,
    /// A date (YYYY-MM-DD); 30 days back when left out.
    #[serde(default)]
    since: Option<String>,
}

/// `get_usage`: the CEO's own agent use (turns, hours, the cost Claude Code reports) by project and agent.
/// Scraptron doesn't count tokens, so there are none here.
async fn usage(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Query(q): Query<UsageQuery>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let project = match q.project.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => Some(visible_project(&s, &actor, p).await?.0),
        None => None,
    };
    let agent = match q.agent.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) => {
            let visible = access::visible_agents(&s.db, &actor).await?;
            match super::agents::named_agent(&s.db, a, &visible, actor.id).await? {
                Some(id) => Some(id),
                None => return Err(AppError::bad(unknown("agent", a, &names_of(&s.db, "agents", &visible).await?))),
            }
        }
        None => None,
    };
    let since = match q.since.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        Some(d) => chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| AppError::bad("Give `since` as a date like 2026-12-01."))?,
        None => (chrono::Utc::now() - chrono::Duration::days(30)).date_naive(),
    };
    const HOURS: &str = "extract(epoch FROM (LEAST(COALESCE(t.ended_at, now()), t.started_at + interval '12 hours') - t.started_at)) / 3600";
    let rows: Vec<Value> = sqlx::query_scalar(&format!(
        "SELECT json_build_object('project', COALESCE(p.name, 'no project'), 'agent', COALESCE(a.name, 'removed agent'),
                'turns', count(*), 'hours', round(sum({HOURS})::numeric, 2), 'cost_usd', round(sum(t.cost_usd)::numeric, 2))
         FROM turns t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN agents a ON a.id = t.agent_id
         WHERE t.user_id = $1 AND t.started_at >= $2::date AND ($3::uuid IS NULL OR t.project_id = $3) AND ($4::uuid IS NULL OR t.agent_id = $4)
         GROUP BY p.name, a.name ORDER BY sum(t.cost_usd) DESC, count(*) DESC LIMIT 200"
    ))
    .bind(actor.id)
    .bind(since)
    .bind(project)
    .bind(agent)
    .fetch_all(&s.db)
    .await?;
    let (turns, hours, cost): (i64, f64, f64) = sqlx::query_as(&format!(
        "SELECT count(*), COALESCE(sum({HOURS}), 0)::float8, COALESCE(sum(t.cost_usd), 0)::float8 FROM turns t
         WHERE t.user_id = $1 AND t.started_at >= $2::date AND ($3::uuid IS NULL OR t.project_id = $3) AND ($4::uuid IS NULL OR t.agent_id = $4)"
    ))
    .bind(actor.id)
    .bind(since)
    .bind(project)
    .bind(agent)
    .fetch_one(&s.db)
    .await?;
    Ok(Json(json!({
        "since": since.to_string(),
        "by_project_and_agent": rows,
        "total": { "turns": turns, "hours": (hours * 100.0).round() / 100.0, "cost_usd": (cost * 100.0).round() / 100.0 },
        "note": "Hours are agent time. Cost is what Claude Code reports (on a subscription it isn't a bill; Codex and Gemini report none). Scraptron doesn't count tokens.",
    })))
}

// ---------- a note to the CEO ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    message: String,
    #[serde(default)]
    urgency: Option<String>,
}

/// `notify_ceo`: a note in the CEO's notifications (and on their devices), between chats. At most
/// `NOTES_PER_HOUR` an hour, and never the same note twice in a day.
async fn notify_ceo(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<Note>) -> ApiResult<Json<Value>> {
    let actor = pm_actor(&s, pm).await?;
    let message = b.message.split_whitespace().collect::<Vec<_>>().join(" ");
    if message.is_empty() || message.chars().count() > 1000 {
        return Err(AppError::bad("Write a note of up to 1000 characters (`message`)."));
    }
    let urgency = b.urgency.as_deref().map(str::trim).filter(|u| !u.is_empty()).unwrap_or("normal");
    if !matches!(urgency, "low" | "normal" | "high") {
        return Err(AppError::bad("Urgency is low, normal or high."));
    }
    let (recent, same): (i64, bool) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour'),
                COALESCE(bool_or(body = $2), false)
         FROM notifications WHERE user_id = $1 AND kind = 'manager_note' AND created_at > now() - interval '1 day'",
    )
    .bind(actor.id)
    .bind(&message)
    .fetch_one(&s.db)
    .await?;
    if same {
        return Err(AppError::Conflict("You sent the CEO this same note in the last day. Don't repeat it; tell them in the chat when they come back.".into()));
    }
    if recent >= NOTES_PER_HOUR {
        return Err(AppError::Conflict(format!("You already sent the CEO {NOTES_PER_HOUR} notes this hour. Gather what else there is into one note later.")));
    }
    let title = match urgency {
        "high" => "Urgent, from your manager".to_string(),
        "low" => "For when you have a moment, from your manager".to_string(),
        _ => "From your manager".to_string(),
    };
    crate::notify::notify(&s, actor.id, crate::notify::New { kind: "manager_note", title, body: message.clone(), link: crate::notify::link_for(pm.0), session_id: Some(pm.0), ..Default::default() }).await;
    Ok(Json(json!({ "sent": true, "urgency": urgency, "message": format!("{} has it in their notifications.", actor.name) })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changed_files_are_read_from_a_diff() {
        let patch = "diff --git a/README.md b/README.md\nindex 1..2 100644\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-a\n+b\n\
                     diff --git a/docs/report.md b/docs/report.md\nnew file mode 100644\n--- /dev/null\n+++ b/docs/report.md\n\
                     diff --git a/old.txt b/old.txt\ndeleted file mode 100644\n";
        assert_eq!(changed_files(patch), vec![("README.md".into(), "changed"), ("docs/report.md".into(), "added"), ("old.txt".into(), "deleted")]);
        assert!(changed_files("").is_empty());
    }
}
