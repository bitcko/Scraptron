//! Importing a project's GitHub issues into its backlog. A worker lists them with its own `gh` sign-in
//! (nothing goes through a service of ours); they come in as they are (one backlog task each) or the
//! Product Owner turns them into stories, which wait for approval like its other proposals. An issue is
//! never imported twice into a project (`tasks.source_ref`, unique per project).
//!
//! People (and, once they approve, the CEO Manager) can also open a new issue on the project's repository:
//! only from a machine of their own, so it is posted with their own GitHub sign-in, never someone else's.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use super::sessions::{self, NewChat};
use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::protocol::{Issue, IssueFilter, ServerMsg};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/projects/{id}/issues", get(list).post(create)).route("/projects/{id}/issues/import", post(import))
}

/// `owner/name#12`, the way an issue is remembered on its task.
pub fn issue_ref(repo: &str, number: u64) -> String {
    format!("{repo}#{number}")
}

/// A GitHub `owner/name`.
fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let ok = |p: Option<&str>| p.is_some_and(|p| !p.is_empty() && !p.starts_with('-') && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')));
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

/// An issue reference like `owner/name#12`.
pub fn valid_ref(r: &str) -> bool {
    r.split_once('#').is_some_and(|(repo, n)| valid_repo(repo) && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

/// A git project with a repository, for someone who may change it.
pub(super) async fn git_project(s: &AppState, actor: &Actor, id: Uuid) -> ApiResult<(String, Option<Uuid>)> {
    access::require_project(&s.db, actor, id, Role::Editor).await?;
    let (kind, repo, preferred): (String, String, Option<Uuid>) =
        sqlx::query_as("SELECT workspace_kind, repo_url, preferred_worker_id FROM projects WHERE id = $1").bind(id).fetch_one(&s.db).await?;
    if kind != "git" || repo.is_empty() {
        return Err(AppError::bad("Only a project with a GitHub repository has issues to import."));
    }
    Ok((repo, preferred))
}

#[derive(Serialize)]
pub(super) struct Listed {
    #[serde(flatten)]
    pub issue: Issue,
    /// Already in this project (a task came from it).
    pub imported: bool,
}

/// `GET /api/projects/{id}/issues`: the repository's issues, listed by a worker with its own `gh`, each
/// marked when it is already imported.
async fn list(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Query(f): Query<IssueFilter>) -> ApiResult<Json<Value>> {
    let (repo, issues) = list_for(&s, &actor, id, f).await?;
    Ok(Json(json!({ "repo": repo, "issues": issues })))
}

/// The repository (`owner/name`) of project `id` and its issues that fit `f`, for `actor`.
pub(super) async fn list_for(s: &AppState, actor: &Actor, id: Uuid, f: IssueFilter) -> ApiResult<(String, Vec<Listed>)> {
    let (repo_url, preferred) = git_project(s, actor, id).await?;
    // The project's machine, else this one, else any you may use.
    let local: Option<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE is_local").fetch_optional(&s.db).await?;
    let mut order: Vec<Uuid> = preferred.into_iter().chain(local).collect();
    order.extend(s.hub.online());
    let mut worker = None;
    for w in order {
        if s.hub.is_online(w) && super::workers::can_run(s, actor, w).await {
            worker = Some(w);
            break;
        }
    }
    let worker = worker.ok_or_else(|| AppError::Conflict("No worker you may use is online to ask GitHub from.".into()))?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_issues(request_id);
    s.hub.send(worker, ServerMsg::ListIssues { request_id, repo_url, filter: f });
    let (repo, issues) = match tokio::time::timeout(std::time::Duration::from_secs(70), rx).await {
        Ok(Ok(Ok(r))) => r,
        Ok(Ok(Err(why))) => return Err(AppError::Conflict(why)),
        _ => return Err(AppError::Conflict("The worker did not answer in time (an older worker version can't list issues; restart it).".into())),
    };
    let refs: Vec<String> = issues.iter().map(|i| issue_ref(&repo, i.number)).collect();
    let taken: Vec<String> = sqlx::query_scalar("SELECT source_ref FROM tasks WHERE project_id = $1 AND source = 'github' AND source_ref = ANY($2)")
        .bind(id)
        .bind(&refs)
        .fetch_all(&s.db)
        .await?;
    let listed: Vec<Listed> = issues.into_iter().map(|i| Listed { imported: taken.contains(&issue_ref(&repo, i.number)), issue: i }).collect();
    Ok((repo, listed))
}

/// A new issue, as people and the manager write it.
#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct NewIssue {
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub labels: Vec<String>,
}

impl NewIssue {
    /// Trimmed and checked, with what to fix in the error.
    pub fn checked(self) -> ApiResult<NewIssue> {
        let title = self.title.trim().to_string();
        if title.is_empty() {
            return Err(AppError::bad("Give the issue a title."));
        }
        if title.chars().count() > 256 || title.chars().any(char::is_control) {
            return Err(AppError::bad("The title is one line of 256 characters at most."));
        }
        if self.body.chars().count() > 60_000 || self.body.contains('\0') {
            return Err(AppError::bad("The issue's text is too long for GitHub (60 000 characters at most)."));
        }
        let mut labels: Vec<String> = vec![];
        for l in self.labels.iter().map(|l| l.trim()).filter(|l| !l.is_empty()) {
            if l.chars().count() > 50 || l.chars().any(char::is_control) || l.contains(',') {
                return Err(AppError::bad("A label is a short name (50 characters at most) without commas."));
            }
            if !labels.iter().any(|x| x.eq_ignore_ascii_case(l)) {
                labels.push(l.to_string());
            }
        }
        if labels.len() > 10 {
            return Err(AppError::bad("Keep it to 10 labels at most."));
        }
        Ok(NewIssue { title, body: self.body, labels })
    }
}

/// An issue that was opened: its repository, number and address.
#[derive(Serialize)]
pub struct Opened {
    pub repo: String,
    pub number: u64,
    pub url: String,
}

/// Opens `issue` on project `id`'s repository with `actor`'s own GitHub sign-in (a machine of theirs that is
/// online), after checking they may change the project. Logged in the project's activity.
pub async fn open_issue(s: &AppState, actor: &Actor, id: Uuid, issue: NewIssue) -> ApiResult<Opened> {
    let (repo_url, _) = git_project(s, actor, id).await?;
    let issue = issue.checked()?;
    let worker = own_github_worker(s, actor, id)
        .await?
        .ok_or_else(|| AppError::Conflict("None of your own machines is online to open the issue from. Issues are opened with your own GitHub sign-in (gh), so start a worker of yours.".into()))?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_new_issue(request_id);
    s.hub.send(worker, ServerMsg::CreateIssue { request_id, repo_url, title: issue.title.clone(), body: issue.body, labels: issue.labels });
    let (repo, number, url) = match tokio::time::timeout(std::time::Duration::from_secs(70), rx).await {
        Ok(Ok(Ok(r))) => r,
        Ok(Ok(Err(why))) => return Err(AppError::Conflict(why)),
        _ => return Err(AppError::Conflict("The worker did not answer in time (an older worker version can't open issues; restart it).".into())),
    };
    crate::activity::log(
        &s.db,
        crate::activity::Entry { project_id: Some(id), kind: "issue.created", user_id: Some(actor.id), message: format!("Opened {}: \"{}\"", issue_ref(&repo, number), issue.title), ..Default::default() },
    )
    .await?;
    Ok(Opened { repo, number, url })
}

/// `POST /api/projects/{id}/issues`: opens a GitHub issue on the project's repository (editors).
async fn create(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<NewIssue>) -> ApiResult<Json<Value>> {
    let o = open_issue(&s, &actor, id, i).await?;
    let message = format!("Opened {} on GitHub.", issue_ref(&o.repo, o.number));
    Ok(Json(json!({ "repo": o.repo, "number": o.number, "url": o.url, "message": message })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ImportInput {
    pub repo: String,
    /// `as_is` (one backlog task per issue) or `refine` (the Product Owner proposes stories).
    pub mode: String,
    pub issues: Vec<Issue>,
}

/// GitHub labels as task labels: lower case, short, without commas, at most 10.
fn labels_of(labels: &[String]) -> Vec<String> {
    let cleaned: Vec<String> = labels.iter().map(|l| l.replace(',', " ").trim().to_lowercase().chars().take(30).collect::<String>()).filter(|l| !l.is_empty()).collect();
    crate::validate::labels(&cleaned.into_iter().take(10).collect::<Vec<_>>()).unwrap_or_default()
}

/// `POST /api/projects/{id}/issues/import`: brings the chosen issues in. As they are, each becomes a task
/// in the backlog (labels kept, a link back); issues already imported are skipped. To refine, they go to the
/// person's Product Owner, whose stories wait for approval on the project page.
async fn import(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>, Json(i): Json<ImportInput>) -> ApiResult<Json<Value>> {
    Ok(Json(import_for(&s, &actor, id, i).await?))
}

pub(super) async fn import_for(s: &AppState, actor: &Actor, id: Uuid, i: ImportInput) -> ApiResult<Value> {
    git_project(s, actor, id).await?;
    let repo = i.repo.trim().to_string();
    if !valid_repo(&repo) {
        return Err(AppError::bad("The repository must be owner/name, as the issue list gives it."));
    }
    if i.issues.is_empty() || i.issues.len() > 50 {
        return Err(AppError::bad("Import 1 to 50 issues at a time."));
    }
    if i.issues.iter().any(|x| x.number == 0 || x.title.trim().is_empty()) {
        return Err(AppError::bad("Every issue needs its number and title."));
    }
    match i.mode.as_str() {
        "as_is" => {
            let mut added = 0;
            for x in &i.issues {
                let mut description: String = x.body.chars().take(20_000).collect();
                if !x.url.is_empty() {
                    description.push_str(&format!("\n\nFrom GitHub: {}", x.url));
                }
                let n = sqlx::query(
                    "INSERT INTO tasks (project_id, title, description, status, kind, labels, source, source_ref, position)
                     VALUES ($1, $2, $3, 'backlog', 'task', $4, 'github', $5,
                             (SELECT COALESCE(min(position), 0) - 1000 FROM tasks WHERE project_id = $1 AND status = 'backlog'))
                     ON CONFLICT (project_id, source, source_ref) WHERE source_ref <> '' DO NOTHING",
                )
                .bind(id)
                .bind(x.title.trim().chars().take(200).collect::<String>())
                .bind(description)
                .bind(labels_of(&x.labels))
                .bind(issue_ref(&repo, x.number))
                .execute(&s.db)
                .await?
                .rows_affected();
                added += n;
            }
            let skipped = i.issues.len() as u64 - added;
            crate::activity::log(
                &s.db,
                crate::activity::Entry { project_id: Some(id), kind: "issues.imported", user_id: Some(actor.id), message: format!("{added} GitHub issues from {repo} added to the backlog"), ..Default::default() },
            )
            .await?;
            let message = match (added, skipped) {
                (a, 0) => format!("{a} added to the backlog."),
                (a, k) => format!("{a} added to the backlog; {k} were already there."),
            };
            Ok(json!({ "added": added, "skipped": skipped, "message": message }))
        }
        "refine" => {
            let po = super::product_owner::product_owner_for(&s.db, actor.id).await?;
            let mut prompt = format!(
                "Turn these GitHub issues from {repo} into user stories for this project. Group issues that belong together and split big ones. \
                 For each story, set `issues` to the issue references it covers (like \"{repo}#12\"). Skip issues the backlog already covers, and say which.\n"
            );
            for x in &i.issues {
                let body: String = x.body.chars().take(3_000).collect();
                prompt.push_str(&format!(
                    "\n### {} — {}\nLabels: {}\n{}\n",
                    issue_ref(&repo, x.number),
                    x.title.trim(),
                    if x.labels.is_empty() { "none".into() } else { x.labels.join(", ") },
                    if body.trim().is_empty() { "(no description)".to_string() } else { body }
                ));
            }
            // The Product Owner's latest chat on this project goes on; else a new one.
            let chat: Option<Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE agent_id = $1 AND project_id = $2 AND user_id = $3 ORDER BY updated_at DESC LIMIT 1")
                .bind(po)
                .bind(id)
                .bind(actor.id)
                .fetch_optional(&s.db)
                .await?;
            let session = match chat {
                Some(c) => {
                    sessions::send_or_queue(s, c, &prompt, Some(actor.id)).await?;
                    c
                }
                None => sessions::start_chat(s, actor, NewChat { auto: true, ..NewChat::new(po, Some(id), &prompt) }).await?,
            };
            Ok(json!({ "session_id": session, "message": format!("The Product Owner is turning {} issues into stories. They'll wait for your approval on the project page.", i.issues.len()) }))
        }
        _ => Err(AppError::bad("Mode is as_is or refine.")),
    }
}

/// The GitHub issue a task speaks for, when its project writes back: its own, else its story's or epic's.
pub async fn issue_of(db: &sqlx::PgPool, task: Uuid) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(
        "WITH RECURSIVE up AS (
             SELECT id, parent_id, source, source_ref, project_id, 0 AS depth FROM tasks WHERE id = $1
             UNION ALL SELECT t.id, t.parent_id, t.source, t.source_ref, t.project_id, up.depth + 1 FROM tasks t JOIN up ON t.id = up.parent_id WHERE up.depth < 3)
         SELECT up.source_ref FROM up JOIN projects p ON p.id = up.project_id
         WHERE p.issue_writeback AND up.source = 'github' AND up.source_ref <> '' ORDER BY up.depth LIMIT 1",
    )
    .bind(task)
    .fetch_optional(db)
    .await
}

/// A machine of `actor`'s to talk to GitHub from: the project's, else this one, else any they may use.
async fn github_worker(s: &AppState, actor: &Actor, project: Uuid) -> Option<Uuid> {
    let preferred: Option<Uuid> = sqlx::query_scalar("SELECT preferred_worker_id FROM projects WHERE id = $1").bind(project).fetch_optional(&s.db).await.ok().flatten().flatten();
    let local: Option<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE is_local").fetch_optional(&s.db).await.ok().flatten();
    let mut order: Vec<Uuid> = preferred.into_iter().chain(local).collect();
    order.extend(s.hub.online());
    for w in order {
        if s.hub.is_online(w) && super::workers::can_run(s, actor, w).await {
            return Some(w);
        }
    }
    None
}

/// A machine of `actor`'s very own (not one shared with them) to open an issue from, so it goes out under
/// their own GitHub sign-in: the project's, else this one, else any of theirs that is online.
async fn own_github_worker(s: &AppState, actor: &Actor, project: Uuid) -> ApiResult<Option<Uuid>> {
    let preferred: Option<Uuid> = sqlx::query_scalar("SELECT preferred_worker_id FROM projects WHERE id = $1").bind(project).fetch_optional(&s.db).await?.flatten();
    let local: Option<Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE is_local").fetch_optional(&s.db).await?;
    let mut order: Vec<Uuid> = preferred.into_iter().chain(local).collect();
    order.extend(s.hub.online());
    for w in order {
        if s.hub.is_online(w) && matches!(access::run_access(&s.db, actor, w).await?, Some(access::WorkerAccess::Owner)) {
            return Ok(Some(w));
        }
    }
    Ok(None)
}

/// After `task` was accepted: it, and the story or epic its acceptance finished, comment once on the issue
/// they came from (projects that write back only). Runs in the background; a failure goes to the activity log.
pub fn issues_done(s: &AppState, actor: &Actor, task: Uuid) {
    let (s, actor) = (s.clone(), actor.clone());
    tokio::spawn(async move {
        let rows: Vec<(Uuid, Uuid, String, String)> = match sqlx::query_as(
            "WITH RECURSIVE up AS (
                 SELECT id, parent_id, 0 AS depth FROM tasks WHERE id = $1
                 UNION ALL SELECT t.id, t.parent_id, up.depth + 1 FROM tasks t JOIN up ON t.id = up.parent_id WHERE up.depth < 3)
             UPDATE tasks t SET issue_commented_at = now() FROM up, projects p
             WHERE t.id = up.id AND p.id = t.project_id AND p.issue_writeback AND t.status = 'done' AND t.source = 'github'
               AND t.source_ref <> '' AND t.issue_commented_at IS NULL
             RETURNING t.id, t.project_id, t.title, t.source_ref",
        )
        .bind(task)
        .fetch_all(&s.db)
        .await
        {
            Ok(r) => r,
            Err(e) => return tracing::warn!("issues not told: {e}"),
        };
        for (id, project, title, r) in rows {
            let Some((repo, n)) = r.split_once('#').and_then(|(repo, n)| n.parse::<u64>().ok().map(|n| (repo.to_string(), n))) else { continue };
            let pr: Option<String> = sqlx::query_scalar("SELECT se.pr_url FROM tasks t JOIN sessions se ON se.task_id = t.id WHERE t.id = $1 AND se.pr_url <> '' ORDER BY se.updated_at DESC LIMIT 1")
                .bind(id)
                .fetch_optional(&s.db)
                .await
                .ok()
                .flatten();
            let body = format!("Done in Scraptron: \"{title}\" was accepted by {}.{}", actor.name, pr.map(|u| format!(" Pull request: {u}")).unwrap_or_default());
            let why = match github_worker(&s, &actor, project).await {
                None => Some("no machine of yours is online".to_string()),
                Some(w) => {
                    let request_id = Uuid::new_v4();
                    let rx = s.hub.expect_comment(request_id);
                    s.hub.send(w, ServerMsg::CommentIssue { request_id, repo: repo.clone(), number: n, body });
                    match tokio::time::timeout(std::time::Duration::from_secs(70), rx).await {
                        Ok(Ok(Ok(()))) => None,
                        Ok(Ok(Err(e))) => Some(e),
                        _ => Some("the worker did not answer in time".to_string()),
                    }
                }
            };
            let message = match &why {
                None => format!("Commented on {r}: \"{title}\" is done"),
                Some(e) => format!("Couldn't comment on {r}: {e}"),
            };
            if why.is_some() {
                // Not told: a later acceptance may try again.
                let _ = sqlx::query("UPDATE tasks SET issue_commented_at = NULL WHERE id = $1").bind(id).execute(&s.db).await;
            }
            let _ = crate::activity::log(&s.db, crate::activity::Entry { project_id: Some(project), task_id: Some(id), kind: "issue.commented", user_id: Some(actor.id), message, ..Default::default() }).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issue_references() {
        assert!(valid_ref("me/app#12") && valid_ref("my-org/app.web#1"));
        for bad in ["me/app", "me/app#", "me/app#x", "-me/app#1", "me/app/x#1", "me app#1", "#1"] {
            assert!(!valid_ref(bad), "{bad}");
        }
        assert_eq!(labels_of(&["UI".into(), "ui".into(), "a,b".into(), "  ".into()]), ["ui", "a b"]);
    }
}
