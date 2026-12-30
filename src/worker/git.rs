// SPDX-License-Identifier: Apache-2.0
//! Workspaces on a worker: one clone per project, one git worktree (and branch) per session. A project whose
//! repository is a folder may keep its chats' worktrees in that folder instead (`.claude/worktrees/`), on
//! branches of its own repository.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tokio::process::Command;
use uuid::Uuid;

use crate::protocol::WorkspaceSpec;

fn repo_lock(repo: &Path) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    LOCKS
        .get_or_init(Default::default)
        .lock()
        .unwrap()
        .entry(repo.to_path_buf())
        .or_default()
        .clone()
}

/// `owner/repo` for a GitHub remote URL (https or ssh), else empty.
pub fn github_slug(url: &str) -> String {
    let u = url.trim().trim_end_matches('/').trim_end_matches(".git");
    for prefix in ["https://github.com/", "http://github.com/", "git@github.com:", "ssh://git@github.com/"] {
        if let Some(rest) = u.strip_prefix(prefix) {
            if rest.split('/').count() == 2 && !rest.contains(' ') {
                return rest.to_string();
            }
        }
    }
    String::new()
}

fn is_url(r: &str) -> bool {
    r.starts_with("https://") || r.starts_with("http://") || r.starts_with("ssh://") || r.starts_with("git@")
}

/// The GitHub CLI (`SCRAPTRON_GH` overrides it, e.g. for tests). A worker started at login gets a short PATH
/// without Homebrew's folder, so the usual places are looked in too.
fn find_gh() -> PathBuf {
    if let Some(p) = std::env::var_os("SCRAPTRON_GH") {
        return p.into();
    }
    let fixed = if cfg!(unix) { ["/usr/local/bin/gh", "/opt/homebrew/bin/gh"].map(PathBuf::from).to_vec() } else { vec![] };
    crate::os::find_program("gh", fixed).unwrap_or_else(|| "gh".into())
}

fn gh_cmd() -> Command {
    let mut c = Command::new(find_gh());
    super::guard::scrub(&mut c);
    c.env("GH_PROMPT_DISABLED", "1").env("GIT_TERMINAL_PROMPT", "0").kill_on_drop(true);
    c
}

/// Runs `gh` with an argument list; stdout, or the last line of stderr as the error.
async fn gh(args: &[&str], dir: Option<&Path>, secs: u64) -> Result<String, String> {
    let mut c = gh_cmd();
    c.args(args);
    if let Some(d) = dir {
        c.current_dir(d);
    }
    let out = tokio::time::timeout(Duration::from_secs(secs), c.output())
        .await
        .map_err(|_| "the GitHub CLI took too long".to_string())?
        .map_err(|e| format!("the GitHub CLI (gh) is not installed on this machine: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(err.trim().lines().last().unwrap_or("gh failed").to_string())
    }
}

async fn gh_ready() -> bool {
    let mut c = gh_cmd();
    c.args(["auth", "status"]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    matches!(tokio::time::timeout(Duration::from_secs(10), c.status()).await, Ok(Ok(st)) if st.success())
}

/// Checks a repository from this machine: a folder must be a git repository; a URL must answer
/// `git ls-remote` with this machine's credentials. Also reports the branch, the remote and `gh`.
pub async fn check_repo(repo_url: &str, branch: &str) -> crate::protocol::RepoInfo {
    use crate::protocol::RepoInfo;
    let url = expand(repo_url.trim());
    let mut info = RepoInfo { local: !is_url(&url), gh_ready: gh_ready().await, ..Default::default() };
    if url.is_empty() {
        info.error = "No repository set.".into();
        return info;
    }
    if info.local {
        let path = Path::new(&url);
        if !path.exists() {
            info.error = format!("{url} does not exist on this machine.");
            return info;
        }
        if git(Some(path), &["rev-parse", "--git-dir"]).await.is_err() {
            info.error = format!("{url} is not a git repository (run `git init` there, or pick the right folder).");
            return info;
        }
        info.ok = true;
        info.default_branch = git(Some(path), &["symbolic-ref", "--short", "HEAD"]).await.unwrap_or_default();
        info.branch_found = git(Some(path), &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).await.is_ok();
        info.remote_url = git(Some(path), &["remote", "get-url", "origin"]).await.unwrap_or_default();
    } else {
        match git(None, &["ls-remote", "--symref", "--", &url, "HEAD"]).await {
            Ok(out) => {
                info.ok = true;
                info.remote_url = url.clone();
                info.default_branch = out
                    .lines()
                    .find_map(|l| l.strip_prefix("ref: refs/heads/").and_then(|x| x.split_whitespace().next()))
                    .unwrap_or_default()
                    .to_string();
                info.branch_found = git(None, &["ls-remote", "--heads", "--", &url, branch]).await.map(|o| !o.trim().is_empty()).unwrap_or(false);
            }
            Err(e) => {
                info.error = format!("This machine can't read {url}: {e}. Check the URL and that its git credentials (SSH key or credential helper) can reach it.");
                return info;
            }
        }
    }
    info.github = github_slug(&info.remote_url);
    // Local only and gh signed in: where could a GitHub repository be created?
    if info.ok && info.local && info.remote_url.is_empty() && info.gh_ready {
        info.gh_user = gh(&["api", "user", "--jq", ".login"], None, 15).await.unwrap_or_default();
        info.gh_orgs = gh(&["api", "user/orgs", "--jq", ".[].login"], None, 15)
            .await
            .map(|o| o.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect())
            .unwrap_or_default();
    }
    info
}

/// A GitHub owner or repository name: letters, digits, `-`, `_`, `.`; not starting with `-` or `.`.
pub fn valid_gh_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !s.starts_with(['-', '.']) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Creates `owner/name` on GitHub for a local folder that has no remote yet, sets it as `origin` and
/// pushes the current branch. Returns the new remote URL.
pub async fn link_repo(folder: &str, owner: &str, name: &str, private: bool) -> Result<String, String> {
    if !valid_gh_name(owner) || !valid_gh_name(name) {
        return Err("Owner and name may use letters, digits, - _ . only.".into());
    }
    let path = expand(folder.trim());
    if is_url(&path) {
        return Err("This project's repository is already a URL.".into());
    }
    let dir = Path::new(&path);
    if git(Some(dir), &["rev-parse", "--git-dir"]).await.is_err() {
        return Err(format!("{path} is not a git repository on this machine."));
    }
    if let Ok(origin) = git(Some(dir), &["remote", "get-url", "origin"]).await {
        return Err(format!("It is already linked to {origin}."));
    }
    if git(Some(dir), &["rev-parse", "--verify", "--quiet", "HEAD"]).await.is_err() {
        return Err("The repository has no commits yet: commit something first, then link it.".into());
    }
    if !gh_ready().await {
        return Err("The GitHub CLI isn't signed in on this machine. Run `gh auth login` there, then try again.".into());
    }
    let full = format!("{owner}/{name}");
    let visibility = if private { "--private" } else { "--public" };
    gh(&["repo", "create", &full, visibility, "--source", &path, "--remote", "origin", "--push"], Some(dir), 180).await?;
    git(Some(dir), &["remote", "get-url", "origin"]).await.map_err(|_| "GitHub created the repository, but the folder has no origin remote.".to_string())
}

/// The GitHub `owner/name` of a project's repository: a GitHub URL, or a local folder whose `origin` is one.
async fn github_repo_of(repo_url: &str) -> Result<String, String> {
    let url = expand(repo_url.trim());
    let remote = if is_url(&url) { url } else { git(Some(Path::new(&url)), &["remote", "get-url", "origin"]).await.unwrap_or_default() };
    let slug = github_slug(&remote);
    if slug.is_empty() {
        return Err("This project's repository isn't on GitHub, so it has no issues.".into());
    }
    Ok(slug)
}

/// A new issue's title, body and labels, as they may go onto gh's command line: a one-line title, a body
/// GitHub takes, labels that are short single lines. Each goes as `--flag=value`, so a leading `-` is text.
fn check_new_issue(title: &str, body: &str, labels: &[String]) -> Result<(), String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 256 || title.chars().any(char::is_control) {
        return Err("An issue needs a one-line title of at most 256 characters.".into());
    }
    if body.chars().count() > 60_000 || body.contains('\0') {
        return Err("The issue's text is too long for GitHub (60 000 characters at most).".into());
    }
    if labels.len() > 10 || labels.iter().any(|l| l.trim().is_empty() || l.chars().count() > 50 || l.chars().any(char::is_control) || l.contains(',')) {
        return Err("Labels are at most 10 short names, without commas.".into());
    }
    Ok(())
}

/// Opens an issue on the repository with this machine's GitHub sign-in (`gh issue create`). Returns the
/// repository (`owner/name`), the new issue's number and its address.
pub async fn create_issue(repo_url: &str, title: &str, body: &str, labels: &[String]) -> Result<(String, u64, String), String> {
    check_new_issue(title, body, labels)?;
    let slug = github_repo_of(repo_url).await?;
    let mut args = vec!["issue".to_string(), "create".into(), "--repo".into(), slug.clone(), format!("--title={}", title.trim()), format!("--body={body}")];
    args.extend(labels.iter().map(|l| format!("--label={}", l.trim())));
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = gh(&refs, None, 60).await.map_err(|e| {
        if e.contains("auth login") || e.contains("not logged") {
            "The GitHub CLI isn't signed in on this machine. Run `gh auth login` there, then try again.".to_string()
        } else {
            format!("gh couldn't open the issue on {slug}: {e}")
        }
    })?;
    // gh prints the new issue's address last, like https://github.com/me/app/issues/12.
    let url = out.lines().rev().map(str::trim).find(|l| l.starts_with("https://")).unwrap_or_default().to_string();
    let number = url.rsplit_once("/issues/").and_then(|(_, n)| n.parse::<u64>().ok()).ok_or_else(|| format!("GitHub opened the issue, but gh answered something unexpected: {out}"))?;
    Ok((slug, number, url))
}

/// A filter value that goes onto gh's command line: short, one line, never an option.
fn filter_value(v: &str) -> Result<&str, String> {
    let v = v.trim();
    if v.starts_with('-') || v.chars().any(char::is_control) || v.len() > 100 {
        return Err("That filter isn't valid.".into());
    }
    Ok(v)
}

/// The repository's issues, with this machine's GitHub sign-in (`gh issue list`), newest first, at most 200.
pub async fn list_issues(repo_url: &str, f: &crate::protocol::IssueFilter) -> Result<(String, Vec<crate::protocol::Issue>), String> {
    let slug = github_repo_of(repo_url).await?;
    let state = match f.state.trim() {
        "" | "open" => "open",
        "closed" => "closed",
        "all" => "all",
        _ => return Err("State is open, closed or all.".into()),
    };
    let mut args: Vec<String> = ["issue", "list", "--repo", &slug, "--state", state, "--limit", "200", "--json", "number,title,body,labels,state,url,milestone,assignees"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    for (flag, v) in [("--label", &f.label), ("--milestone", &f.milestone), ("--assignee", &f.assignee)] {
        let v = filter_value(v)?;
        if !v.is_empty() {
            args.push(flag.into());
            args.push(v.into());
        }
    }
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = gh(&refs, None, 60).await.map_err(|e| {
        if e.contains("auth login") || e.contains("not logged") {
            "The GitHub CLI isn't signed in on this machine. Run `gh auth login` there, then try again.".to_string()
        } else {
            format!("gh couldn't list the issues: {e}")
        }
    })?;
    let raw: Vec<serde_json::Value> = serde_json::from_str(&out).map_err(|e| format!("gh answered something unexpected: {e}"))?;
    let names = |v: &serde_json::Value, key: &str| -> Vec<String> { v.as_array().map(|a| a.iter().filter_map(|x| x[key].as_str().map(String::from)).collect()).unwrap_or_default() };
    let issues = raw
        .iter()
        .filter_map(|i| {
            Some(crate::protocol::Issue {
                number: i["number"].as_u64()?,
                title: i["title"].as_str()?.to_string(),
                body: i["body"].as_str().unwrap_or("").chars().take(20_000).collect(),
                labels: names(&i["labels"], "name"),
                state: i["state"].as_str().unwrap_or("").to_lowercase(),
                url: i["url"].as_str().unwrap_or("").to_string(),
                milestone: i["milestone"]["title"].as_str().unwrap_or("").to_string(),
                assignees: names(&i["assignees"], "login"),
            })
        })
        .collect();
    Ok((slug, issues))
}

/// Comments on an issue with this machine's GitHub sign-in (`gh issue comment`).
pub async fn comment_issue(repo: &str, number: u64, body: &str) -> Result<(), String> {
    let ok = |p: &str| !p.is_empty() && !p.starts_with('-') && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !repo.split_once('/').is_some_and(|(o, n)| ok(o) && ok(n)) || number == 0 {
        return Err("That isn't a GitHub issue.".into());
    }
    let n = number.to_string();
    let body_arg = format!("--body={body}");
    gh(&["issue", "comment", &n, "--repo", repo, &body_arg], None, 60).await.map(|_| ()).map_err(|e| {
        if e.contains("auth login") || e.contains("not logged") {
            "The GitHub CLI isn't signed in on this machine. Run `gh auth login` there, then try again.".to_string()
        } else {
            format!("gh couldn't comment on {repo}#{number}: {e}")
        }
    })
}

/// What an agent should know about git in its worktree: its branch, the remotes it can use, and
/// whether it may push and open pull requests. With git access off (the agent's setting, or a share of
/// someone's machine), its git commands are refused. A Codex agent (`sandboxed`) can never commit here: its
/// sandbox keeps a worktree's git data (in the clone) read-only, whatever it is allowed, and has no network.
/// Each is told what it can do, and that the person commits what is left. `origin` is the project's remote
/// wherever there is one: a URL, the remote of a worktree in the project's own folder, or (`settle_remotes`)
/// in Scraptron's clone of a folder, where the folder is `folder`. Only a folder with no remote is `origin`.
pub async fn guide(ws: &WorkspaceSpec, worktree: &Path, branch: &str, may_push: bool, sandboxed: bool) -> String {
    let url = expand(ws.repo_url.trim());
    let base = &ws.branch;
    let mut g = format!("\n\nGit: you work in your own worktree on branch `{branch}` (base: `{base}`).");
    let in_folder = in_project_folder(worktree);
    if in_folder {
        g.push_str(&format!(" Your worktree is inside the project's own folder ({url}), so your branch is in its repository already: the person sees your commits there. That repository's git settings and hooks are read-only for you: don't change them (push without -u)."));
    }
    if sandboxed {
        g.push_str(" Your sandbox keeps git's own data read-only, so you can read the history (git status, diff, log) but can't commit, pull or push: don't try. Leave your changes in the worktree and say what you changed; the person sees them under Changes, commits them and merges.");
        return g;
    }
    if may_push {
        g.push_str(" Commit your work there with clear messages.");
        // Every chat of a project shares one repository, and git won't check out a branch twice; the Merge and
        // Pull request buttons work on the chat's own branch.
        g.push_str(&format!(" Stay on `{branch}`: it is yours alone, and the person's Merge and Pull request buttons use it. Other chats of this project share this repository, and git refuses a branch another chat has checked out: if you need another branch, name it `{branch}-<what>`."));
    }
    // The project's remote, as `origin` has it.
    let remote = if is_url(&url) {
        url.clone()
    } else if in_folder {
        remote_url(Path::new(&url), "origin").await
    } else if !remote_url(worktree, FOLDER_REMOTE).await.is_empty() {
        remote_url(worktree, "origin").await
    } else {
        String::new()
    };
    if in_folder && !remote.is_empty() {
        g.push_str(&format!(" `origin` is its remote ({remote})."));
    } else if !is_url(&url) && !in_folder && !remote.is_empty() {
        g.push_str(&format!(" `origin` is the project's remote ({remote}). `{FOLDER_REMOTE}` is the project's folder on this machine ({url}): the person's own copy, which may have commits they haven't pushed. Read from it if it helps, but never push to it and never base your work on it."));
    } else if !is_url(&url) && !in_folder {
        g.push_str(&format!(" `origin` is the project's folder on this machine ({url}): `git push origin {branch}` puts your branch there."));
    }
    if may_push && !remote.is_empty() {
        g.push_str(&format!(" Your branch starts from `origin/{base}`, the remote's {base} (or from work already merged into the project's folder that the remote hasn't got yet); start any new branch from `origin/{base}` (`git switch -c {branch}-<what> origin/{base}`), so your pull requests carry only your work."));
        g.push_str(&format!(" You may pull, merge and push: `git pull origin {base}`, `git push origin {branch}`."));
        if !github_slug(&remote).is_empty() {
            g.push_str(" It is on GitHub: when the work is ready, open a pull request with `gh pr create --fill` (if `gh` is signed in), and report its link.");
        }
        g.push_str(" Never force-push and never push to the base branch directly.");
        // Seen live: agents chained git with `cd`, pipes or `echo`, which needs an approval nobody can give
        // in a headless run, and one skipped `gh pr create` thinking it would be refused.
        g.push_str(" `git` and `gh` commands run without asking, `gh pr create` included, when each is a command of its own: run them one per call, in your worktree, without `cd`, `&&`, pipes or `echo` around them.");
    } else if may_push {
        g.push_str(" This repository is not linked to a remote yet, so there is nothing to push to.");
    } else {
        g.push_str(" Git access is off in this chat (the agent's setting, or the share of this machine), so git and gh commands are refused: don't run them. Leave your changes in the worktree and say what you changed; the person sees them under Changes and commits them.");
    }
    g
}

pub async fn current_branch(dir: &Path) -> String {
    if genuine(dir).is_err() {
        return String::new();
    }
    git(Some(dir), &["branch", "--show-current"]).await.unwrap_or_default()
}

pub struct Worktree {
    pub path: PathBuf,
    pub branch: String,
    pub base: String,
}

/// Where the repository in `dir` stands, read-only: branch, uncommitted files, ahead and behind its upstream
/// (as of the last fetch: nothing is fetched), recent commits and open pull requests on GitHub.
pub async fn repo_status(dir: &Path) -> Result<crate::protocol::RepoState, String> {
    if git(Some(dir), &["rev-parse", "--is-inside-work-tree"]).await.is_err() {
        return Err("not a git repository".into());
    }
    let branch = git(Some(dir), &["rev-parse", "--abbrev-ref", "HEAD"]).await.unwrap_or_default();
    let status = git(Some(dir), &["status", "--porcelain"]).await.unwrap_or_default();
    let lines: Vec<String> = status.lines().filter(|l| !l.trim().is_empty()).map(|l| l.trim().to_string()).collect();
    let upstream = git(Some(dir), &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).await.unwrap_or_default();
    let (ahead, behind) = if upstream.is_empty() {
        (None, None)
    } else {
        let counts = git(Some(dir), &["rev-list", "--left-right", "--count", "HEAD...@{u}"]).await.unwrap_or_default();
        let mut n = counts.split_whitespace().map(|v| v.parse::<u32>().ok());
        (n.next().flatten(), n.next().flatten())
    };
    let log = git(Some(dir), &["log", "-10", "--format=%h  %ad  %an  %s", "--date=short"]).await.unwrap_or_default();
    let mut out = crate::protocol::RepoState {
        branch,
        uncommitted_count: lines.len() as u32,
        uncommitted: lines.into_iter().take(50).collect(),
        upstream,
        ahead,
        behind,
        recent_commits: log.lines().map(str::to_string).collect(),
        ..Default::default()
    };
    let remote = git(Some(dir), &["remote", "get-url", "origin"]).await.unwrap_or_default();
    if github_slug(&remote).is_empty() {
        out.pull_requests_note = if remote.is_empty() { "No remote is set, so there are no pull requests.".into() } else { "The remote isn't on GitHub, so pull requests aren't listed.".into() };
    } else {
        match gh(&["pr", "list", "--state", "open", "--limit", "10", "--json", "number,title,headRefName,url"], Some(dir), 20).await {
            Ok(json) => {
                let prs: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap_or_default();
                out.pull_requests = prs
                    .iter()
                    .map(|p| format!("#{} {} ({}) {}", p["number"], p["title"].as_str().unwrap_or(""), p["headRefName"].as_str().unwrap_or(""), p["url"].as_str().unwrap_or("")))
                    .collect();
            }
            Err(e) => out.pull_requests_note = format!("Pull requests couldn't be listed: {e}"),
        }
    }
    Ok(out)
}

/// Runs git with an argument list (no shell), never prompting for credentials.
pub(super) async fn git(dir: Option<&Path>, args: &[&str]) -> Result<String, String> {
    let mut cmd = super::guard::git();
    if let Some(d) = dir {
        cmd.arg("-C").arg(d);
    }
    cmd.args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(600), cmd.output())
        .await
        .map_err(|_| format!("git {} took too long", args.first().unwrap_or(&"")))?
        .map_err(|e| format!("cannot run git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!(
            "git {}: {}",
            args.first().unwrap_or(&""),
            err.trim().lines().last().unwrap_or("failed")
        ))
    }
}

pub(crate) fn expand(url: &str) -> String {
    match url.strip_prefix("~/") {
        Some(rest) => crate::os::home()
            .map(|h| h.join(rest).to_string_lossy().into_owned())
            .unwrap_or_else(|| url.to_string()),
        None => url.to_string(),
    }
}

fn slug(s: &str) -> String {
    let out: String = s
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let out = out.trim_matches('-');
    if out.is_empty() {
        "agent".into()
    } else {
        out.into()
    }
}

/// Folders an agent may read beside its worktree: the project's workspace (the clone it works from and the
/// other chats' worktrees) and, when the repository is a folder on this machine, that folder (the second
/// list), each also as the system spells it (`/tmp` is `/private/tmp` on macOS). Agents look there for
/// context, and a headless run refuses reads outside its working folder.
pub fn readable(root: &Path, ws: &WorkspaceSpec) -> (Vec<PathBuf>, Vec<PathBuf>) {
    fn both(p: PathBuf, out: &mut Vec<PathBuf>) {
        let real = std::fs::canonicalize(&p).ok().filter(|r| r != &p);
        out.push(p);
        out.extend(real);
    }
    let mut reads = Vec::new();
    if !ws.slug.is_empty() && !ws.slug.contains(['/', '\\']) && !ws.slug.contains("..") {
        both(root.join(&ws.slug), &mut reads);
    }
    let mut sources = Vec::new();
    let src = expand(ws.repo_url.trim());
    if !is_url(&src) && Path::new(&src).is_absolute() && Path::new(&src).is_dir() {
        both(PathBuf::from(&src), &mut sources);
    }
    reads.extend(sources.iter().cloned());
    (reads, sources)
}

/// The project's own repository on this machine, whose git settings and hooks no agent may change: they would
/// run as the person, outside any sandbox, the next time they use git there. `None` for a repository given as a
/// URL, or a folder that isn't a repository's main folder.
pub fn protected(ws: &WorkspaceSpec) -> Option<PathBuf> {
    if !ws.is_git() {
        return None;
    }
    let src = expand(ws.repo_url.trim());
    let repo = PathBuf::from(&src);
    (!is_url(&src) && repo.is_absolute() && repo.join(".git").is_dir()).then_some(repo)
}

/// In Scraptron's clone of a project folder that is linked to a remote, the remote that is the folder on this
/// machine. `origin` is then the folder's own remote, as in a clone of a URL: agents push and open pull
/// requests there, and the Merge button still merges into the folder.
pub const FOLDER_REMOTE: &str = "folder";

/// A remote's address as configured in `repo` (not rewritten by `insteadOf`); empty when there is none.
async fn remote_url(repo: &Path, name: &str) -> String {
    git(Some(repo), &["config", "--get", &format!("remote.{name}.url")]).await.unwrap_or_default()
}

/// Lays out the remotes of Scraptron's clone (`repo`) of the project folder `src`. With the folder linked to a
/// remote, `origin` is that remote and `folder` the folder; without one, `origin` stays the folder. A clone
/// made before had the folder as `origin` and the remote as `upstream` (seen live: agents pushed to the
/// person's Mac and thought their work was published); it is renamed in place, tracking branches and all, and
/// its worktrees share its settings, so every chat of the project moves with it. Nothing is fetched. Call it
/// with the clone's lock held.
async fn settle_remotes(repo: &Path, src: &str) -> Result<(), String> {
    if is_url(src) {
        return Ok(());
    }
    let remote = remote_url(Path::new(src), "origin").await;
    if remote.is_empty() {
        return Ok(());
    }
    let (origin, upstream) = (remote_url(repo, "origin").await, remote_url(repo, "upstream").await);
    if remote_url(repo, FOLDER_REMOTE).await.is_empty() {
        if !origin.is_empty() && origin != remote {
            git(Some(repo), &["remote", "rename", "origin", FOLDER_REMOTE]).await?;
        } else {
            git(Some(repo), &["remote", "add", FOLDER_REMOTE, src]).await?;
        }
    } else if origin == remote && upstream.is_empty() {
        return Ok(());
    }
    git(Some(repo), &["remote", "set-url", FOLDER_REMOTE, src]).await?;
    let origin = remote_url(repo, "origin").await;
    if !upstream.is_empty() {
        if origin.is_empty() {
            git(Some(repo), &["remote", "rename", "upstream", "origin"]).await?;
        } else {
            git(Some(repo), &["remote", "remove", "upstream"]).await?;
        }
    }
    if remote_url(repo, "origin").await.is_empty() {
        git(Some(repo), &["remote", "add", "origin", &remote]).await?;
    } else {
        git(Some(repo), &["remote", "set-url", "origin", &remote]).await?;
    }
    Ok(())
}

/// What Scraptron last merged into the project folder's branch `base`, kept so later chats start with it.
fn merged_ref(base: &str) -> String {
    format!("refs/scraptron/merged/{base}")
}

/// Where a new branch of the project starts: the project's branch as its remote has it (`origin/<branch>`), so
/// commits the person hasn't pushed from their folder stay out of agents' branches and pull requests (seen
/// live: a pull request carried the person's unrelated release commit). Work merged into the folder with
/// Scraptron is the exception (`merged_start`): the next chat builds on it, pushed or not. Then the folder's
/// own branch (no remote, or the remote hasn't got that branch), then whatever is checked out.
async fn start_point(repo: &Path, branch: &str, clone: bool) -> Result<String, String> {
    let folder = if clone { format!("refs/remotes/{FOLDER_REMOTE}/{branch}") } else { format!("refs/heads/{branch}") };
    let origin = format!("refs/remotes/origin/{branch}");
    if let Some(c) = merged_start(repo, branch, &origin, &folder).await {
        return Ok(c);
    }
    for r in [origin, folder] {
        if let Some(c) = commit_at(repo, &r).await {
            return Ok(c);
        }
    }
    git(Some(repo), &["rev-parse", "HEAD"]).await
}

/// The commit a ref points at, if it exists.
async fn commit_at(repo: &Path, r: &str) -> Option<String> {
    git(Some(repo), &["rev-parse", "--verify", "--quiet", &format!("{r}^{{commit}}")]).await.ok().filter(|c| !c.is_empty())
}

/// The start of a new branch when the folder has work merged with Scraptron that its remote hasn't got yet
/// (seen live: each new task started without the ones just merged, and conflicted with them). It is the merge
/// itself, not the folder's newest commit, so what the person commits there afterwards still stays out. When
/// the remote moved on too, it is the folder's branch once the person pulled (it has both). `None`: start from
/// the remote as usual, as when the person took the merge back out of the folder.
async fn merged_start(repo: &Path, branch: &str, origin: &str, folder: &str) -> Option<String> {
    let merged = commit_at(repo, &merged_ref(branch)).await?;
    let tip = commit_at(repo, folder).await?;
    let has = |newer: String, older: String| async move { git(Some(repo), &["merge-base", "--is-ancestor", &older, &newer]).await.is_ok() };
    if !has(tip.clone(), merged.clone()).await {
        return None;
    }
    let remote = commit_at(repo, origin).await?;
    if has(remote.clone(), merged.clone()).await {
        None
    } else if has(merged.clone(), remote.clone()).await {
        Some(merged)
    } else if has(tip.clone(), remote).await {
        Some(tip)
    } else {
        None
    }
}

/// Brings the clone an existing chat works in to the remotes `settle_remotes` lays out, before its agent is
/// told about them. Nothing to do for a URL or a worktree in the project's own folder.
pub async fn settle_clone(root: &Path, ws: &WorkspaceSpec, worktree: &Path) -> Result<(), String> {
    let src = expand(ws.repo_url.trim());
    let home = clone_of(root, worktree)?;
    if !home.clone || is_url(&src) || !home.repo.join(".git").exists() {
        return Ok(());
    }
    let lock = repo_lock(&home.repo);
    let _held = lock.lock().await;
    settle_remotes(&home.repo, &src).await
}

/// Clones the project once (or fetches), then adds a worktree on a new branch for this session. With
/// worktrees in the project's folder, adds it there instead (`folder_worktree`).
pub async fn create_worktree(
    root: &Path,
    ws: &WorkspaceSpec,
    agent: &str,
    session: Uuid,
) -> Result<Worktree, String> {
    if ws.worktrees_in_folder {
        return folder_worktree(ws, agent, session).await;
    }
    // Paths come from validated values plus our own ids; the slug never contains a separator.
    if ws.slug.contains('/') || ws.slug.contains("..") {
        return Err("bad workspace name".into());
    }
    let dir = root.join(&ws.slug);
    let repo = dir.join("repo");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    // One git operation per project clone at a time (sessions of a project often start together).
    let lock = repo_lock(&repo);
    let _held = lock.lock().await;
    if !repo.join(".git").exists() {
        // Clone next to it and move it into place, so a failed clone never leaves a broken repo.
        let url = expand(&ws.repo_url);
        let tmp = dir.join(format!("repo.clone-{}", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        if let Err(e) = git(None, &["clone", "--quiet", "--", &url, &tmp.to_string_lossy()]).await {
            let _ = tokio::fs::remove_dir_all(&tmp).await;
            return Err(e);
        }
        tokio::fs::rename(&tmp, &repo)
            .await
            .map_err(|e| format!("cannot move the clone into place: {e}"))?;
    }
    let src = expand(ws.repo_url.trim());
    if is_url(&src) {
        git(Some(&repo), &["fetch", "--quiet", "origin"]).await?;
    } else {
        settle_remotes(&repo, &src).await?;
        let home = Home { repo: repo.clone(), name: String::new(), clone: true };
        let folder = home.project_remote().await;
        git(Some(&repo), &["fetch", "--quiet", folder]).await?;
        if folder != "origin" {
            // The folder's remote: offline, chats still start (from what was fetched last).
            if let Err(e) = git(Some(&repo), &["fetch", "--quiet", "origin"]).await {
                tracing::warn!("worker: couldn't fetch the remote of {src}: {e}");
            }
        }
    }
    // What `work_base` takes for the project's default branch: the branch agents pull from.
    let _ = git(Some(&repo), &["remote", "set-head", "origin", &ws.branch]).await;
    let base = start_point(&repo, &ws.branch, true).await?;
    let short = session.simple().to_string()[..8].to_string();
    let branch = format!("scraptron/{}/{}", slug(agent), short);
    let path = dir.join("wt").join(&short);
    // Made by an earlier attempt that couldn't tell the server.
    if path.is_dir() && genuine(&path).is_ok() {
        let branch = git(Some(&path), &["branch", "--show-current"]).await?;
        return Ok(Worktree { path, branch, base });
    }
    git(
        Some(&repo),
        &[
            "worktree",
            "add",
            "--quiet",
            "-b",
            &branch,
            &path.to_string_lossy(),
            &base,
        ],
    )
    .await?;
    Ok(Worktree { path, branch, base })
}

/// Where the worktrees of a project in its own folder go, under that folder.
const FOLDER_WORKTREES: &str = ".claude/worktrees";
/// Their names: `scraptron-<session>`, apart from the person's own (Claude Code's `--worktree` uses the same folder).
const FOLDER_PREFIX: &str = "scraptron-";

/// Adds a session's worktree on a new branch in the project's own repository, in `<folder>/.claude/worktrees/`,
/// hidden from that folder's `git status` (`.git/info/exclude`). Nothing is cloned or fetched: the project's
/// branch is the folder's own.
async fn folder_worktree(ws: &WorkspaceSpec, agent: &str, session: Uuid) -> Result<Worktree, String> {
    let src = expand(ws.repo_url.trim());
    let repo = PathBuf::from(&src);
    if is_url(&src) || !repo.is_absolute() {
        return Err("worktrees in the project folder need a repository that is a folder on this machine".into());
    }
    if !repo.join(".git").is_dir() {
        return Err(format!("{src} isn't the main folder of a git repository (it has no .git folder)"));
    }
    let lock = repo_lock(&repo);
    let _held = lock.lock().await;
    hide_worktrees(&repo)?;
    // The remote's branch as it is now (the folder's copy of it may be old); offline, the last one fetched.
    if !remote_url(&repo, "origin").await.is_empty() {
        let want = format!("refs/heads/{}:refs/remotes/origin/{}", ws.branch, ws.branch);
        if let Err(e) = git(Some(&repo), &["fetch", "--quiet", "origin", &want]).await {
            tracing::warn!("worker: couldn't fetch {} from the remote of {src}: {e}", ws.branch);
        }
    }
    let base = start_point(&repo, &ws.branch, false).await?;
    let short = session.simple().to_string()[..8].to_string();
    let branch = format!("scraptron/{}/{}", slug(agent), short);
    let path = repo.join(FOLDER_WORKTREES).join(format!("{FOLDER_PREFIX}{short}"));
    // Made by an earlier attempt that couldn't tell the server.
    if path.is_dir() && genuine(&path).is_ok() {
        let branch = git(Some(&path), &["branch", "--show-current"]).await?;
        return Ok(Worktree { path, branch, base });
    }
    let up = repo.join(FOLDER_WORKTREES);
    tokio::fs::create_dir_all(&up).await.map_err(|e| format!("cannot create {}: {e}", up.display()))?;
    git(Some(&repo), &["worktree", "add", "--quiet", "-b", &branch, &path.to_string_lossy(), &base]).await?;
    Ok(Worktree { path, branch, base })
}

/// Merges the work of the tasks a new task's chat builds on into its fresh worktree, so it is there before the
/// agent starts: each one's chat worktree as it stands (its branch plus what isn't committed, `snapshot`), or
/// its branch when that worktree is gone. Work this machine doesn't have is skipped, and work that conflicts is
/// left out (the merge is undone). Returns the new start of the chat's own work, so its Changes show only its
/// own, and a line for the agent about what is in and what isn't.
pub async fn build_on(root: &Path, wt: &Worktree, earlier: &[crate::protocol::BuildOn]) -> (String, String) {
    let mut merged = Vec::new();
    let mut left = Vec::new();
    for e in earlier.iter().filter(|e| !e.branch.trim().is_empty() && !e.branch.starts_with('-')) {
        let b = &e.branch;
        let theirs = Path::new(&e.worktree);
        let ours = clone_of(root, &wt.path).ok().map(|h| h.repo);
        // Their chat's worktree, if it is one of ours in the same repository: everything in it, committed or not.
        let same = !e.worktree.is_empty() && theirs.is_dir() && genuine(theirs).is_ok() && clone_of(root, theirs).ok().map(|h| h.repo) == ours;
        let rev = match same {
            true => snapshot(theirs, b).await.ok(),
            false => None,
        };
        let rev = match rev {
            Some(r) => r,
            None => {
                let r = format!("refs/heads/{b}");
                if git(Some(&wt.path), &["rev-parse", "--verify", "--quiet", &r]).await.is_err() {
                    left.push(format!("`{b}` (not on this machine)"));
                    continue;
                }
                r
            }
        };
        let msg = format!("Merge the work of {b}");
        let args = ["-c", "user.name=Scraptron", "-c", "user.email=scraptron@localhost", "merge", "--quiet", "--no-verify", "-m", &msg, &rev];
        match git_nohooks(root, &wt.path, &args).await {
            Ok(_) => merged.push(format!("`{b}`")),
            Err(_) => {
                let _ = git(Some(&wt.path), &["merge", "--abort"]).await;
                left.push(format!("`{b}` (it conflicts)"));
            }
        }
    }
    let base = git(Some(&wt.path), &["rev-parse", "HEAD"]).await.unwrap_or_else(|_| wt.base.clone());
    let mut note = String::new();
    if !merged.is_empty() {
        note.push_str(&format!("\n\nThis task builds on earlier tasks: their work ({}) is merged into your branch already, so it is in your worktree.", merged.join(", ")));
    }
    if !left.is_empty() {
        note.push_str(&format!("\n\nThis task builds on earlier tasks whose work isn't in your worktree: {}. Say so if you need it.", left.join(", ")));
    }
    (base, note)
}

/// A commit of everything in a chat's worktree, committed or not, made without changing that worktree, its
/// index or its branch (a separate index, `commit-tree`). Its own last commit when nothing is left uncommitted.
async fn snapshot(worktree: &Path, branch: &str) -> Result<String, String> {
    let head = git(Some(worktree), &["rev-parse", "HEAD"]).await?;
    let dir = git(Some(worktree), &["rev-parse", "--absolute-git-dir"]).await?;
    let index = PathBuf::from(dir).join("scraptron-snapshot-index");
    let run = |args: Vec<String>| {
        let index = index.clone();
        async move {
            let mut cmd = super::guard::git();
            cmd.arg("-C").arg(worktree).args(&args).env("GIT_INDEX_FILE", &index).env("GIT_TERMINAL_PROMPT", "0").kill_on_drop(true);
            let out = tokio::time::timeout(Duration::from_secs(120), cmd.output()).await.map_err(|_| "git took too long".to_string())?.map_err(|e| format!("cannot run git: {e}"))?;
            match out.status.success() {
                true => Ok(String::from_utf8_lossy(&out.stdout).trim().to_string()),
                false => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
            }
        }
    };
    let made = async {
        run(vec!["read-tree".into(), head.clone()]).await?;
        run(vec!["add".into(), "-A".into(), ".".into()]).await?;
        let tree = run(vec!["write-tree".into()]).await?;
        if git(Some(worktree), &["rev-parse", &format!("{head}^{{tree}}")]).await.ok().as_deref() == Some(tree.as_str()) {
            return Ok(head.clone());
        }
        let msg = format!("Uncommitted work of {branch}");
        run(vec!["-c".into(), "user.name=Scraptron".into(), "-c".into(), "user.email=scraptron@localhost".into(), "commit-tree".into(), tree, "-p".into(), head.clone(), "-m".into(), msg]).await
    }
    .await;
    let _ = std::fs::remove_file(&index);
    made
}

/// Keeps the chats' worktrees out of the folder's own `git status`, without touching its `.gitignore`. Done
/// before a turn's watch of `.git/info` begins (`repo_guard`), so it is never taken for the agent's change.
pub fn hide_worktrees(repo: &Path) -> Result<(), String> {
    let info = repo.join(".git/info");
    let file = info.join("exclude");
    let line = format!("/{FOLDER_WORKTREES}/");
    let now = std::fs::read_to_string(&file).unwrap_or_default();
    if now.lines().any(|l| l.trim() == line) {
        return Ok(());
    }
    std::fs::create_dir_all(&info).map_err(|e| format!("cannot create {}: {e}", info.display()))?;
    let sep = if now.is_empty() || now.ends_with('\n') { "" } else { "\n" };
    std::fs::write(&file, format!("{now}{sep}# Scraptron's chats\n{line}\n")).map_err(|e| format!("cannot write {}: {e}", file.display()))
}

/// The repository a chat's worktree belongs to, and the worktree's name (its session's first 8 hex digits).
struct Home {
    repo: PathBuf,
    name: String,
    /// Scraptron's clone of the project (`<root>/<project>/repo`), or the project's own folder.
    clone: bool,
}

impl Home {
    /// The clone's remote that is the project, where merges go: `folder` in a clone of a folder linked to a
    /// remote, otherwise `origin` (the URL, or the folder itself).
    async fn project_remote(&self) -> &'static str {
        if self.clone && !remote_url(&self.repo, FOLDER_REMOTE).await.is_empty() {
            FOLDER_REMOTE
        } else {
            "origin"
        }
    }

    /// The project's branch `base` as this repository has it: fetched from the project into the clone, or
    /// the folder's own branch.
    async fn base_ref(&self, base: &str) -> String {
        if self.clone {
            format!("refs/remotes/{}/{base}", self.project_remote().await)
        } else {
            format!("refs/heads/{base}")
        }
    }

    /// Brings the clone up to date with the project; the project's own folder is up to date already.
    async fn refresh(&self) -> Result<(), String> {
        if self.clone {
            git(Some(&self.repo), &["fetch", "--quiet", self.project_remote().await]).await?;
        }
        Ok(())
    }

    /// A worktree of our own for a merge, beside the chats' worktrees.
    fn scratch(&self) -> PathBuf {
        let up = if self.clone { self.repo.parent().unwrap_or(&self.repo).to_path_buf() } else { self.repo.join(FOLDER_WORKTREES) };
        up.join(format!("merge-{}", self.name))
    }
}

/// A worktree in a project's own folder: `<folder>/.claude/worktrees/scraptron-<session>`, an absolute path
/// with nothing like `..` in it.
fn folder_home(worktree: &Path) -> Option<Home> {
    use std::path::Component;
    if !worktree.is_absolute() || worktree.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return None;
    }
    let name = worktree.file_name()?.to_str()?.strip_prefix(FOLDER_PREFIX)?;
    if name.len() != 8 || !name.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let up = worktree.parent()?;
    let repo = up.parent()?.parent()?;
    if !up.ends_with(FOLDER_WORKTREES) || repo.parent().is_none() {
        return None;
    }
    Some(Home { repo: repo.to_path_buf(), name: name.to_string(), clone: false })
}

/// Whether a chat's worktree is in its project's own folder (rather than in Scraptron's clone).
pub fn in_project_folder(worktree: &Path) -> bool {
    folder_home(worktree).is_some()
}

/// A session's worktree as this worker lays them out: `<root>/<project>/wt/<session>` in Scraptron's clone,
/// or `<folder>/.claude/worktrees/scraptron-<session>` in the project's own folder.
fn clone_of(root: &Path, worktree: &Path) -> Result<Home, String> {
    if let Some(home) = folder_home(worktree) {
        return Ok(home);
    }
    let outside = || format!("{} is not a worktree of this worker", worktree.display());
    let rest = worktree.strip_prefix(root).map_err(|_| outside())?;
    let parts: Vec<&str> = rest.components().map(|c| match c {
        std::path::Component::Normal(s) => s.to_str().unwrap_or(""),
        _ => "",
    }).collect();
    match parts[..] {
        [project, "wt", name] if !project.is_empty() && name.len() == 8 && name.chars().all(|c| c.is_ascii_hexdigit()) => Ok(Home { repo: root.join(project).join("repo"), name: name.to_string(), clone: true }),
        _ => Err(outside()),
    }
}

/// Makes a session's worktree again (it was removed as old, or by hand), on its branch if that still exists.
pub async fn restore_worktree(root: &Path, ws: &WorkspaceSpec, worktree: &Path, session: Uuid) -> Result<(), String> {
    let home = clone_of(root, worktree)?;
    let (repo, name) = (&home.repo, &home.name);
    if name != &session.simple().to_string()[..8] || !repo.join(".git").exists() {
        return Err("it isn't this session's, or the project's repository is gone".into());
    }
    let lock = repo_lock(repo);
    let _held = lock.lock().await;
    git(Some(repo), &["worktree", "prune"]).await?;
    if home.clone {
        settle_remotes(repo, &expand(ws.repo_url.trim())).await?;
    }
    if let Some(up) = worktree.parent() {
        tokio::fs::create_dir_all(up).await.map_err(|e| format!("cannot create {}: {e}", up.display()))?;
    }
    let path = worktree.to_string_lossy().into_owned();
    let branches = git(Some(repo), &["branch", "--list", "--format=%(refname:short)", &format!("scraptron/*/{name}"), &format!("hq/*/{name}")]).await?;
    match branches.lines().next() {
        Some(b) => git(Some(repo), &["worktree", "add", "--quiet", &path, b]).await?,
        None => {
            let base = start_point(repo, &ws.branch, home.clone).await?;
            git(Some(repo), &["worktree", "add", "--quiet", "-b", &format!("scraptron/restored/{name}"), &path, &base]).await?
        }
    };
    Ok(())
}

/// The worktree still belongs to this worker's clone: an agent can rewrite its `.git` file to point at a
/// repository of its own, whose settings git would then follow.
fn genuine(worktree: &Path) -> Result<(), String> {
    let moved = || format!("{} no longer points at this worker's clone", worktree.display());
    let text = std::fs::read_to_string(worktree.join(".git")).map_err(|_| moved())?;
    let to = text.trim().strip_prefix("gitdir: ").ok_or_else(moved)?;
    let want = match folder_home(worktree) {
        Some(home) => home.repo.join(".git/worktrees"),
        None => worktree.parent().and_then(Path::parent).ok_or_else(moved)?.join("repo/.git/worktrees"),
    };
    let (to, want) = (Path::new(to).canonicalize().map_err(|_| moved())?, want.canonicalize().map_err(|_| moved())?);
    if to.parent() == Some(want.as_path()) { Ok(()) } else { Err(moved()) }
}

/// Folders tools fill and can fill again.
const BUILD_OUTPUT: &[&str] = &["node_modules", "target", "dist", "build", "out", ".next", ".turbo", ".cache", ".gradle", ".dart_tool", "Pods", "DerivedData", ".venv", "__pycache__", "coverage"];

/// Those of them deleted as soon as a task is finished. Not `dist`, `build`, `out` and `coverage`: what the
/// agent made for the person to look at may be there.
const REBUILT: &[&str] = &["node_modules", "target", ".next", ".turbo", ".cache", ".gradle", ".dart_tool", "Pods", "DerivedData", ".venv", "__pycache__"];

/// Deletes the build folders in a session's worktree, which can take many gigabytes; how many there were. Only
/// folders git ignores as a whole, so nothing committed or new goes.
pub async fn clean_builds(root: &Path, worktree: &Path) -> Result<usize, String> {
    clone_of(root, worktree)?;
    if !worktree.exists() {
        return Ok(0);
    }
    genuine(worktree)?;
    // An ignored folder is one line, ending in `/`, unless it holds a file git tracks. `traditional` names only
    // the folder above when all in that is ignored; `matching` misses one that ignores itself (`.venv`).
    let mut found = std::collections::BTreeSet::new();
    for ignored in ["--ignored=traditional", "--ignored=matching"] {
        let all = git(Some(worktree), &["status", "--porcelain", "-z", ignored, "--untracked-files=normal"]).await?;
        let dirs = all.split('\0').filter_map(|l| l.strip_prefix("!! ")?.strip_suffix('/'));
        found.extend(dirs.filter(|p| p.rsplit('/').next().is_some_and(|name| REBUILT.contains(&name))).map(|p| worktree.join(p)));
    }
    tokio::task::spawn_blocking(move || {
        let mut failed = None;
        let mut gone = 0;
        for dir in found {
            match std::fs::remove_dir_all(&dir) {
                Ok(()) => gone += 1,
                // Inside one that is gone already.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => failed = Some(format!("{}: {e}", dir.display())),
            }
        }
        failed.map_or(Ok(gone), Err)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Nothing in the worktree but committed files and build output.
async fn nothing_to_lose(worktree: &Path) -> Result<bool, String> {
    let all = git(Some(worktree), &["-c", "core.quotePath=false", "status", "--porcelain", "--ignored", "--untracked-files=all"]).await?;
    Ok(all.lines().all(|l| l.strip_prefix("!! ").is_some_and(|p| p.trim_matches('"').split('/').any(|part| BUILD_OUTPUT.contains(&part)))))
}

/// Removes an old session's worktree, if nothing in it would be lost: no uncommitted, new or
/// ignored files (build output aside), and every commit is in the project's branch. Its branch stays. True when it was removed.
pub async fn clean_worktree(root: &Path, worktree: &Path, branch: &str) -> Result<bool, String> {
    let home = clone_of(root, worktree)?;
    let repo = &home.repo;
    if !worktree.exists() {
        return Ok(true);
    }
    if !worktree.join(".git").exists() || !repo.join(".git").exists() {
        return Ok(false);
    }
    let lock = repo_lock(repo);
    let _held = lock.lock().await;
    home.refresh().await?;
    genuine(worktree)?;
    if !nothing_to_lose(worktree).await? {
        return Ok(false);
    }
    // In the project's branch: the folder's (where merges go) or the remote's (where new chats start).
    let mut kept = false;
    for r in [home.base_ref(branch).await, format!("refs/remotes/origin/{branch}")] {
        if git(Some(worktree), &["merge-base", "--is-ancestor", "HEAD", &r]).await.is_ok() {
            kept = true;
            break;
        }
    }
    if !kept {
        return Ok(false);
    }
    // Commits only this worktree's own log knows of (made on no branch, or replaced) go with it.
    let log = git(Some(worktree), &["reflog", "--format=%H"]).await?;
    let mut known: Vec<&str> = log.lines().collect();
    known.sort_unstable();
    known.dedup();
    if known.len() > 1000 {
        return Ok(false);
    }
    let mut ask = vec!["rev-list", "--count"];
    ask.extend(&known);
    ask.extend(["--not", "--branches", "--remotes"]);
    if known.is_empty() || git(Some(worktree), &ask).await? != "0" {
        return Ok(false);
    }
    // Without --force: git itself refuses when there is something to lose.
    git(Some(repo), &["worktree", "remove", &worktree.to_string_lossy()]).await?;
    Ok(true)
}

/// Why a merge or pull request didn't happen. `conflict`: the branch conflicts with the base branch.
#[derive(Debug)]
pub struct Refused {
    pub conflict: bool,
    pub message: String,
}

fn refused(message: impl Into<String>) -> Refused {
    Refused { conflict: false, message: message.into() }
}

/// git in a project's clone with its hooks off: the clone's settings are the agents' to write.
async fn git_nohooks(root: &Path, dir: &Path, args: &[&str]) -> Result<String, String> {
    let hooks = format!("core.hooksPath={}", root.join(".no-hooks").display());
    let mut all = vec!["-c", hooks.as_str()];
    all.extend_from_slice(args);
    git(Some(dir), &all).await
}

/// The chat's worktree, checked: this worker's, still pointing at its clone, on `branch`, with
/// everything committed. Returns where it belongs.
async fn ready_worktree(root: &Path, worktree: &Path, branch: &str) -> Result<Home, Refused> {
    let home = clone_of(root, worktree).map_err(refused)?;
    if !worktree.join(".git").exists() {
        return Err(refused("The chat's worktree is gone. Send it a message to bring it back, then try again."));
    }
    genuine(worktree).map_err(refused)?;
    let on = git(Some(worktree), &["branch", "--show-current"]).await.map_err(refused)?;
    if on != branch {
        return Err(refused(format!("The chat's worktree is on {on:?}, not {branch}. Ask the agent to switch back to its branch.")));
    }
    let open = git(Some(worktree), &["status", "--porcelain", "--untracked-files=normal"]).await.map_err(refused)?;
    if !open.trim().is_empty() {
        return Err(refused("The chat has changes that aren't committed yet. Commit them (Commit changes), or ask the agent to, then try again."));
    }
    Ok(home)
}

/// Commits everything in a chat's worktree on its branch, for a person who reviewed it: the agent couldn't
/// (Codex's sandbox, git off) or didn't. Hooks are off (the clone's settings are the agent's to write), and
/// the person is its author. Returns what happened.
pub async fn commit_all(root: &Path, worktree: &Path, branch: &str, message: &str, name: &str, email: &str) -> Result<String, Refused> {
    let repo = clone_of(root, worktree).map_err(refused)?.repo;
    if !worktree.join(".git").exists() {
        return Err(refused("The chat's worktree is gone. Send it a message to bring it back, then try again."));
    }
    genuine(worktree).map_err(refused)?;
    let on = git(Some(worktree), &["branch", "--show-current"]).await.map_err(refused)?;
    if on != branch {
        return Err(refused(format!("The chat's worktree is on {on:?}, not {branch}. Ask the agent to switch back to its branch.")));
    }
    let lock = repo_lock(&repo);
    let _held = lock.lock().await;
    git_nohooks(root, worktree, &["add", "-A", "."]).await.map_err(refused)?;
    let staged = git(Some(worktree), &["diff", "--cached", "--name-only"]).await.map_err(refused)?;
    let files = staged.lines().filter(|l| !l.trim().is_empty()).count();
    if files == 0 {
        return Err(refused("Nothing to commit: everything in the chat's worktree is committed already."));
    }
    // A merge in the worktree whose conflicts aren't resolved yet: their markers would be committed.
    if git(Some(worktree), &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).await.is_ok() {
        let marked = git(Some(worktree), &["diff", "--cached", "--name-only", "-G", "^<<<<<<< "]).await.map_err(refused)?;
        if !marked.trim().is_empty() {
            let list: Vec<&str> = marked.lines().take(10).collect();
            return Err(refused(format!("Conflict markers are still in {}. Send it back so the agent resolves them, then commit.", list.join(", "))));
        }
    }
    let (who, mail) = (format!("user.name={name}"), format!("user.email={email}"));
    git_nohooks(root, worktree, &["-c", &who, "-c", &mail, "commit", "--quiet", "--no-verify", "-m", message]).await.map_err(refused)?;
    Ok(format!("Committed {files} file{} on {branch}.", if files == 1 { "" } else { "s" }))
}

/// Merges a chat's branch into the project's base branch and hands the result to the project: pushed to
/// its remote, or into its folder on this machine (fast-forward only; a folder with uncommitted changes on
/// that branch is left alone). A conflict changes nothing. Afterwards the chat's worktree is removed if
/// nothing in it would be lost. Returns what happened and whether the worktree was removed.
pub async fn merge_branch(root: &Path, worktree: &Path, branch: &str, ws: &WorkspaceSpec) -> Result<(String, bool), Refused> {
    let home = ready_worktree(root, worktree, branch).await?;
    let (repo, name) = (home.repo.clone(), home.name.clone());
    let base = ws.branch.as_str();
    let message = {
        let lock = repo_lock(&repo);
        let _held = lock.lock().await;
        home.refresh().await.map_err(refused)?;
        let target = git(Some(&repo), &["rev-parse", "--verify", "--quiet", &format!("{}^{{commit}}", home.base_ref(base).await)])
            .await
            .map_err(|_| refused(format!("The project has no branch {base} to merge into.")))?;
        let ahead = git(Some(&repo), &["rev-list", "--count", &format!("{target}..refs/heads/{branch}")]).await.map_err(refused)?;
        if ahead == "0" {
            return Err(refused(format!("Nothing to merge: {branch} has no commits that {base} doesn't have.")));
        }
        // Merge in a worktree of our own, so neither the chat's nor anyone's checkout changes.
        let tmp = home.scratch();
        let tmp_s = tmp.to_string_lossy().into_owned();
        let _ = git(Some(&repo), &["worktree", "remove", "--force", &tmp_s]).await;
        let _ = tokio::fs::remove_dir_all(&tmp).await;
        git(Some(&repo), &["worktree", "add", "--quiet", "--detach", &tmp_s, &target]).await.map_err(refused)?;
        let merged = merge_in(root, &tmp, branch, base).await;
        let _ = git(Some(&repo), &["worktree", "remove", "--force", &tmp_s]).await;
        let (commit, ff) = match merged {
            Ok(m) => m,
            Err(r) if r.conflict => return Err(mark_conflicts(root, worktree, &target, branch, base, r).await),
            Err(r) => return Err(r),
        };
        // A name for the result while it is handed over.
        let mref = format!("refs/scraptron/merges/{name}");
        git(Some(&repo), &["update-ref", &mref, &commit]).await.map_err(refused)?;
        let handed = hand_over(root, &repo, ws, &mref, &commit).await;
        let _ = git(Some(&repo), &["update-ref", "-d", &mref]).await;
        handed?;
        // Into a folder, the remote doesn't have it until the person pushes: later chats start from here.
        if !is_url(&expand(ws.repo_url.trim())) {
            if let Err(e) = git(Some(&repo), &["update-ref", &merged_ref(base), &commit]).await {
                tracing::warn!("worker: couldn't note what was merged into {base}: {e}");
            }
        }
        format!("Merged {branch} into {base}{}.", if ff { " (fast-forward)" } else { " with a merge commit" })
    };
    let cleaned = clean_worktree(root, worktree, base).await.unwrap_or(false);
    Ok((message, cleaned))
}

/// Merges `branch` in the scratch worktree `tmp`; the new head and whether it was a fast-forward.
async fn merge_in(root: &Path, tmp: &Path, branch: &str, base: &str) -> Result<(String, bool), Refused> {
    let before = git(Some(tmp), &["rev-parse", "HEAD"]).await.map_err(refused)?;
    let mut args: Vec<String> = vec![];
    // Someone must author a merge commit: this machine's git identity, or Scraptron's.
    if git(Some(tmp), &["config", "user.email"]).await.unwrap_or_default().is_empty() {
        args.extend(["-c", "user.name=Scraptron", "-c", "user.email=scraptron@localhost"].map(String::from));
    }
    args.extend(["merge", "--no-edit", "-m"].map(String::from));
    args.push(format!("Merge {branch} into {base}"));
    args.push(format!("refs/heads/{branch}"));
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    if let Err(e) = git_nohooks(root, tmp, &args).await {
        let files = git(Some(tmp), &["diff", "--name-only", "--diff-filter=U"]).await.unwrap_or_default();
        let _ = git(Some(tmp), &["merge", "--abort"]).await;
        if files.trim().is_empty() {
            return Err(refused(format!("The merge failed: {e}")));
        }
        let list: Vec<&str> = files.lines().take(10).collect();
        return Err(Refused {
            conflict: true,
            message: format!("{branch} conflicts with {base} in {}. Ask the agent to merge {base} into its branch and resolve them, then merge again.", list.join(", ")),
        });
    }
    let head = git(Some(tmp), &["rev-parse", "HEAD"]).await.map_err(refused)?;
    let parents = git(Some(tmp), &["rev-list", "--parents", "-n", "1", "HEAD"]).await.map_err(refused)?;
    Ok((head.clone(), head != before && parents.split_whitespace().count() <= 2))
}

/// After a merge into the base branch conflicted: merges the base branch (`target`) into the chat's own worktree
/// and leaves the conflicts marked there, so the agent only has to edit the files. Codex can't run git in its
/// sandbox, and an agent that copies the other side by hand makes a branch that conflicts again. Committing
/// (the agent, or Commit changes) then makes the merge commit. Returns why the merge didn't happen; `r`, as it
/// was, when the worktree couldn't take the merge.
async fn mark_conflicts(root: &Path, worktree: &Path, target: &str, branch: &str, base: &str, r: Refused) -> Refused {
    let msg = format!("Merge {base} into {branch}");
    let args = ["-c", "user.name=Scraptron", "-c", "user.email=scraptron@localhost", "merge", "--no-commit", "--no-ff", "--no-verify", "-m", &msg, target];
    let _ = git_nohooks(root, worktree, &args).await;
    let files = git(Some(worktree), &["diff", "--name-only", "--diff-filter=U"]).await.unwrap_or_default();
    if git(Some(worktree), &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).await.is_err() || files.trim().is_empty() {
        let _ = git(Some(worktree), &["merge", "--abort"]).await;
        return r;
    }
    let list: Vec<&str> = files.lines().take(10).collect();
    Refused {
        conflict: true,
        message: format!(
            "{branch} conflicts with {base} in {}. {base} is now merged into the chat's worktree with the conflicts marked: send it back so the agent resolves them and commits (or commit them yourself with Commit changes), then merge again.",
            list.join(", ")
        ),
    }
}

/// Gives the project the merged commit: pushed to its remote, or brought into its folder.
async fn hand_over(root: &Path, repo: &Path, ws: &WorkspaceSpec, mref: &str, commit: &str) -> Result<(), Refused> {
    let base = ws.branch.as_str();
    let src = expand(ws.repo_url.trim());
    if is_url(&src) {
        return git_nohooks(root, repo, &["push", "--quiet", "origin", &format!("{commit}:refs/heads/{base}")])
            .await
            .map(|_| ())
            .map_err(|e| refused(format!("Couldn't push to {base}: {e}. If {base} moved on meanwhile, merge again.")));
    }
    let folder = Path::new(&src);
    let repo_s = repo.to_string_lossy().into_owned();
    let current = git(Some(folder), &["branch", "--show-current"]).await.unwrap_or_default();
    if current == base {
        // Checked out: move it forward only when nothing there would be overwritten.
        let open = git(Some(folder), &["status", "--porcelain", "--untracked-files=no"]).await.map_err(refused)?;
        if !open.trim().is_empty() {
            return Err(refused(format!("{src} has uncommitted changes on {base}. Commit or stash them there, then merge again.")));
        }
        git(Some(folder), &["fetch", "--quiet", &repo_s, mref]).await.map_err(refused)?;
        git(Some(folder), &["merge", "--ff-only", "--quiet", "FETCH_HEAD"])
            .await
            .map(|_| ())
            .map_err(|e| refused(format!("{base} in {src} moved on meanwhile ({e}). Merge again.")))
    } else {
        // Not checked out: update the branch, fast-forward only.
        git(Some(folder), &["fetch", "--quiet", &repo_s, &format!("{mref}:refs/heads/{base}")])
            .await
            .map(|_| ())
            .map_err(|e| refused(format!("Couldn't update {base} in {src}: {e}. Merge again.")))
    }
}

/// Pushes a chat's branch to the project's GitHub repository and opens a pull request for it with `gh`
/// (or finds the one already open). Returns its address.
pub async fn open_pull_request(root: &Path, worktree: &Path, branch: &str, ws: &WorkspaceSpec, title: &str, body: &str) -> Result<String, Refused> {
    let home = ready_worktree(root, worktree, branch).await?;
    let base = ws.branch.as_str();
    let src = expand(ws.repo_url.trim());
    let folder_clone = home.clone && !is_url(&src);
    if folder_clone {
        let lock = repo_lock(&home.repo);
        let _held = lock.lock().await;
        settle_remotes(&home.repo, &src).await.map_err(refused)?;
    }
    // The project's remote is `origin` everywhere, except in a clone of a folder without one (`origin` is the folder).
    let remote = "origin";
    // The address as configured (not rewritten), to tell where it is.
    let url = if folder_clone && home.project_remote().await == "origin" { String::new() } else { remote_url(&home.repo, remote).await };
    let repo = home.repo;
    if url.is_empty() {
        return Err(refused("This project's folder isn't on GitHub yet: give it a GitHub remote (`git remote add origin git@github.com:you/app.git` in the folder, then push), and open the pull request again."));
    }
    let slug = github_slug(&url);
    if slug.is_empty() {
        return Err(refused(format!("Pull requests need a GitHub repository; this project is at {url}.")));
    }
    if !gh_ready().await {
        return Err(refused("The GitHub CLI isn't signed in on this machine. Run `gh auth login` there, then try again."));
    }
    let lock = repo_lock(&repo);
    let _held = lock.lock().await;
    let _ = git(Some(&repo), &["fetch", "--quiet", remote]).await;
    if let Ok(target) = git(Some(&repo), &["rev-parse", "--verify", "--quiet", &format!("refs/remotes/{remote}/{base}^{{commit}}")]).await {
        if git(Some(&repo), &["rev-list", "--count", &format!("{target}..refs/heads/{branch}")]).await.map_err(refused)? == "0" {
            return Err(refused(format!("Nothing to propose: {branch} has no commits that {base} doesn't have.")));
        }
    }
    git_nohooks(root, &repo, &["push", "--quiet", remote, &format!("refs/heads/{branch}:refs/heads/{branch}")])
        .await
        .map_err(|e| refused(format!("Couldn't push {branch} to GitHub: {e}")))?;
    let title_arg = format!("--title={title}");
    let body_arg = format!("--body={body}");
    match gh(&["pr", "create", "--repo", &slug, "--head", branch, "--base", base, &title_arg, &body_arg], Some(&repo), 60).await {
        Ok(out) => Ok(out.lines().last().unwrap_or_default().trim().to_string()),
        Err(e) if e.contains("already exists") => gh(&["pr", "view", branch, "--repo", &slug, "--json", "url", "-q", ".url"], Some(&repo), 30)
            .await
            .map_err(|e| refused(format!("A pull request for {branch} exists, but it couldn't be found: {e}"))),
        Err(e) => Err(refused(format!("gh couldn't open the pull request: {e}"))),
    }
}

const MAX_PATCH: usize = 400_000;
const MAX_STAT: usize = 100_000;

/// Changes in the worktree since the session started (committed or not, new files included).
pub async fn diff(worktree: &Path, base: &str) -> Result<(String, String), String> {
    if !worktree.join(".git").exists() {
        return Err("The worktree is gone.".into());
    }
    genuine(worktree)?;
    let base = if base.is_empty() { "HEAD" } else { base };
    if !base.chars().all(|c| c.is_ascii_hexdigit()) && base != "HEAD" {
        return Err("bad base commit".into());
    }
    let base = if base == "HEAD" { base.to_string() } else { work_base(worktree, base).await };
    let base = base.as_str();
    // Show new files too (marks them "intent to add"; nothing is committed).
    git(Some(worktree), &["add", "--all", "--intent-to-add", "."]).await?;
    let mut stat = git(Some(worktree), &["diff", "--stat", base]).await?;
    if stat.len() > MAX_STAT {
        let mut cut = MAX_STAT;
        while !stat.is_char_boundary(cut) {
            cut -= 1;
        }
        stat.truncate(cut);
        stat.push_str("\n… (list cut)");
    }
    let mut patch = git(Some(worktree), &["diff", base]).await?;
    if patch.len() > MAX_PATCH {
        let mut cut = MAX_PATCH;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
        patch.push_str("\n… (diff cut at 400 KB)");
    }
    Ok((stat, patch))
}

/// Where a chat's own work starts: its base commit or, once it took in newer work of the project's default
/// branch (merged it into its own), the last point it took in. Teammates' changes it merged aren't its work.
/// A branch merged whole into the default branch keeps its base, so its work still shows.
async fn work_base(worktree: &Path, base: &str) -> String {
    if base.is_empty() {
        return String::new();
    }
    let Ok(taken) = git(Some(worktree), &["merge-base", "HEAD", "refs/remotes/origin/HEAD"]).await else {
        return base.to_string();
    };
    let head = git(Some(worktree), &["rev-parse", "HEAD"]).await.unwrap_or_default();
    if taken.is_empty() || taken == head || taken == base || git(Some(worktree), &["merge-base", "--is-ancestor", base, &taken]).await.is_err() {
        return base.to_string();
    }
    taken
}

/// Where the work in `worktree` stands: commits since `base`, changes not committed, and whether its commits are
/// on a remote.
pub async fn work_state(worktree: &Path, base: &str) -> Result<crate::protocol::WorkState, String> {
    if !worktree.join(".git").exists() {
        return Err("The worktree is gone.".into());
    }
    genuine(worktree)?;
    if !base.is_empty() && !base.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("bad base commit".into());
    }
    let dirty = !git(Some(worktree), &["status", "--porcelain"]).await?.is_empty();
    let base = work_base(worktree, base).await;
    let commits = if base.is_empty() { 0 } else { git(Some(worktree), &["rev-list", "--count", &format!("{base}..HEAD")]).await?.parse().unwrap_or(0) };
    let remote = !git(Some(worktree), &["remote"]).await?.is_empty();
    let pushed = if commits == 0 || !remote {
        None
    } else {
        Some(git(Some(worktree), &["rev-list", "--count", "HEAD", "--not", "--remotes"]).await?.parse::<u32>().unwrap_or(1) == 0)
    };
    Ok(crate::protocol::WorkState { commits, dirty, pushed })
}

#[cfg(test)]
mod repo_tests {
    use super::*;

    /// The tests that set `SCRAPTRON_GH` take turns.
    static GH_ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[test]
    fn gh_names() {
        assert!(valid_gh_name("myapp"));
        assert!(valid_gh_name("my-org.io"));
        assert!(!valid_gh_name("-x"));
        assert!(!valid_gh_name("a b"));
        assert!(!valid_gh_name("a/b"));
        assert!(!valid_gh_name(""));
    }

    #[test]
    fn readable_folders_beside_the_worktree() {
        let dir = std::env::temp_dir().join(format!("scraptron-readable-{}", Uuid::new_v4()));
        let folder = dir.join("app");
        std::fs::create_dir_all(&folder).unwrap();
        let root = dir.join("workspaces");
        let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        // A folder on this machine: the workspace and the folder, the folder's secrets kept closed.
        let ws = WorkspaceSpec { slug: "app-1".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), ..Default::default() };
        let (reads, sources) = readable(&root, &ws);
        assert!(reads.contains(&root.join("app-1")) && reads.contains(&folder), "{reads:?}");
        assert!(sources.contains(&folder) && sources.contains(&real(&folder)), "{sources:?}");
        assert!(!sources.contains(&root.join("app-1")));
        // A remote repository: its workspace only.
        let ws = WorkspaceSpec { slug: "app-2".into(), repo_url: "https://github.com/me/app.git".into(), ..Default::default() };
        let (reads, sources) = readable(&root, &ws);
        assert_eq!(reads, [root.join("app-2")]);
        assert!(sources.is_empty());
        // Nothing for a slug that would leave the workspaces, or a folder that isn't there.
        let ws = WorkspaceSpec { slug: "../x".into(), repo_url: dir.join("gone").to_string_lossy().into(), ..Default::default() };
        assert_eq!(readable(&root, &ws), (vec![], vec![]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A worker started at login has a PATH without Homebrew's folder.
    #[cfg(unix)]
    #[tokio::test]
    async fn finds_gh_outside_path() {
        let _env = GH_ENV.lock().await;
        let program = PathBuf::from(gh_cmd().as_std().get_program());
        match ["/usr/local/bin/gh", "/opt/homebrew/bin/gh"].iter().map(Path::new).find(|p| p.is_file()) {
            Some(p) => assert_eq!(program, p),
            None => assert!(program.ends_with("gh")),
        }
    }

    /// A fake `gh` that notes the comment it was asked to make.
    #[cfg(unix)]
    #[tokio::test]
    async fn comments_on_an_issue_with_a_fake_gh() {
        let _env = GH_ENV.lock().await;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("scraptron-comment-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (fake, asked) = (dir.join("gh"), dir.join("asked"));
        std::fs::write(&fake, format!("#!/bin/sh\n[ \"$1 $2\" = 'issue comment' ] || exit 1\nprintf '%s|' \"$@\" > {}\n", asked.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        // SAFETY: the tests that set SCRAPTRON_GH hold GH_ENV.
        unsafe { std::env::set_var("SCRAPTRON_GH", &fake) };
        comment_issue("me/app", 42, "-- Done; \"really\"").await.unwrap();
        assert_eq!(std::fs::read_to_string(&asked).unwrap(), "issue|comment|42|--repo|me/app|--body=-- Done; \"really\"|");
        for (repo, n) in [("-x/app", 1), ("me/app/x", 1), ("me", 1), ("me/app", 0)] {
            assert!(comment_issue(repo, n, "x").await.is_err(), "{repo}#{n}");
        }
        unsafe { std::env::remove_var("SCRAPTRON_GH") };
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A fake `gh` that "opens" issue 7 and notes what it was asked.
    #[cfg(unix)]
    #[tokio::test]
    async fn creates_an_issue_with_a_fake_gh() {
        let _env = GH_ENV.lock().await;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("scraptron-new-issue-{}", Uuid::new_v4()));
        let work = dir.join("app");
        std::fs::create_dir_all(&work).unwrap();
        git(Some(&work), &["init", "-q", "-b", "main"]).await.unwrap();
        let (fake, asked) = (dir.join("gh"), dir.join("asked"));
        std::fs::write(
            &fake,
            format!(
                "#!/bin/sh\ncase \"$1 $2\" in\n  'issue create') printf '%s|' \"$@\" > {asked}; echo 'Creating issue in me/app' >&2; echo 'https://github.com/me/app/issues/7' ;;\n  *) exit 1 ;;\nesac\n",
                asked = asked.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        // SAFETY: the tests that set SCRAPTRON_GH hold GH_ENV.
        unsafe { std::env::set_var("SCRAPTRON_GH", &fake) };
        let folder = work.to_string_lossy().to_string();
        // A folder without a GitHub origin can't have issues.
        assert!(create_issue(&folder, "Sign up", "", &[]).await.unwrap_err().contains("isn't on GitHub"));
        git(Some(&work), &["remote", "add", "origin", "git@github.com:me/app.git"]).await.unwrap();
        let (repo, n, url) = create_issue(&folder, " --web ", "-- Steps; \"quoted\"\nline 2", &["bug".into(), "-x".into()]).await.unwrap();
        assert_eq!((repo.as_str(), n, url.as_str()), ("me/app", 7, "https://github.com/me/app/issues/7"));
        // Values that start with `-` go as text after `=`, never as options.
        assert_eq!(std::fs::read_to_string(&asked).unwrap(), "issue|create|--repo|me/app|--title=--web|--body=-- Steps; \"quoted\"\nline 2|--label=bug|--label=-x|");
        // Bad input never reaches gh.
        let _ = std::fs::remove_file(&asked);
        for (title, labels) in [("", vec![]), ("two\nlines", vec![]), ("ok", vec!["a,b".to_string()]), ("ok", vec![" ".to_string()])] {
            assert!(create_issue("https://github.com/me/app", title, "", &labels).await.is_err(), "{title:?} {labels:?}");
        }
        assert!(!asked.exists());
        unsafe { std::env::remove_var("SCRAPTRON_GH") };
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A fake `gh` that answers `issue list` with two issues and notes what it was asked.
    #[cfg(unix)]
    #[tokio::test]
    async fn lists_issues_with_a_fake_gh() {
        let _env = GH_ENV.lock().await;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("scraptron-issues-{}", Uuid::new_v4()));
        let work = dir.join("app");
        std::fs::create_dir_all(&work).unwrap();
        git(Some(&work), &["init", "-q", "-b", "main"]).await.unwrap();
        let fake = dir.join("gh");
        let asked = dir.join("asked");
        let answer = r#"[{"number":12,"title":"Sign up","body":"Users need accounts.","labels":[{"name":"auth"},{"name":"UI"}],"state":"OPEN","url":"https://github.com/me/app/issues/12","milestone":{"title":"v1"},"assignees":[{"login":"sam"}]},{"number":13,"title":"Logout","body":null,"labels":[],"state":"OPEN","url":"https://github.com/me/app/issues/13","milestone":null,"assignees":[]}]"#;
        std::fs::write(&fake, format!("#!/bin/sh\n# Other tests may run gh meanwhile: only the issue list is noted.\ncase \"$1 $2\" in\n  'issue list') echo \"$@\" > {asked}; echo '{answer}' ;;\n  *) exit 1 ;;\nesac\n", asked = asked.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        // SAFETY: the tests that set SCRAPTRON_GH hold GH_ENV.
        unsafe { std::env::set_var("SCRAPTRON_GH", &fake) };
        let f = |state: &str, label: &str| crate::protocol::IssueFilter { state: state.into(), label: label.into(), ..Default::default() };
        // A folder without a GitHub origin has no issues to import.
        let folder = work.to_string_lossy().to_string();
        assert!(list_issues(&folder, &f("", "")).await.unwrap_err().contains("isn't on GitHub"));
        git(Some(&work), &["remote", "add", "origin", "git@github.com:me/app.git"]).await.unwrap();
        let (repo, issues) = list_issues(&folder, &f("", "auth")).await.unwrap();
        assert_eq!(repo, "me/app");
        assert_eq!(issues.len(), 2);
        assert_eq!((issues[0].number, issues[0].labels.clone(), issues[0].milestone.as_str(), issues[0].assignees.clone(), issues[0].state.as_str()), (12, vec!["auth".to_string(), "UI".to_string()], "v1", vec!["sam".to_string()], "open"));
        assert_eq!(issues[1].body, "");
        let args = std::fs::read_to_string(&asked).unwrap();
        assert!(args.contains("--repo me/app --state open") && args.contains("--label auth") && !args.contains("--milestone"), "{args}");
        // A GitHub URL works too; bad filters never reach gh.
        assert_eq!(list_issues("https://github.com/me/app.git", &f("all", "")).await.unwrap().0, "me/app");
        assert!(list_issues("https://github.com/me/app", &f("sometimes", "")).await.is_err());
        assert!(list_issues("https://github.com/me/app", &f("", "--web")).await.is_err());
        unsafe { std::env::remove_var("SCRAPTRON_GH") };
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A fake `gh` that "creates" the repository as a bare repo next to the folder and pushes to it.
    #[cfg(unix)]
    #[tokio::test]
    async fn links_a_folder_with_a_fake_gh() {
        let _env = GH_ENV.lock().await;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("scraptron-link-{}", Uuid::new_v4()));
        let work = dir.join("app");
        let remote = dir.join("remote.git");
        std::fs::create_dir_all(&work).unwrap();
        git(None, &["init", "-q", "--bare", &remote.to_string_lossy()]).await.unwrap();
        git(Some(&work), &["init", "-q", "-b", "main"]).await.unwrap();
        let fake = dir.join("gh");
        std::fs::write(
            &fake,
            format!(
                "#!/bin/sh\ncase \"$1 $2\" in\n  'auth status') exit 0 ;;\n  'repo create') git remote add origin {remote} && git push -q origin HEAD ;;\n  *) exit 1 ;;\nesac\n",
                remote = remote.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        // SAFETY: the tests that set SCRAPTRON_GH hold GH_ENV.
        unsafe { std::env::set_var("SCRAPTRON_GH", &fake) };
        let folder = work.to_string_lossy().to_string();
        assert!(link_repo(&folder, "me", "app", true).await.unwrap_err().contains("no commits"));
        git(Some(&work), &["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"]).await.unwrap();
        assert!(link_repo(&folder, "-bad", "app", true).await.is_err());
        let url = link_repo(&folder, "me", "app", true).await.unwrap();
        assert_eq!(url, remote.to_string_lossy());
        assert!(git(Some(&remote), &["rev-parse", "--verify", "main"]).await.is_ok(), "pushed");
        assert!(link_repo(&folder, "me", "app", true).await.unwrap_err().contains("already linked"));
        unsafe { std::env::remove_var("SCRAPTRON_GH") };
        std::fs::remove_dir_all(dir).unwrap();
    }

    const ID: [&str; 4] = ["-c", "user.email=a@b.c", "-c", "user.name=t"];

    async fn commit(dir: &Path, file: &str, text: &str) {
        std::fs::write(dir.join(file), text).unwrap();
        git(Some(dir), &["add", "."]).await.unwrap();
        let mut a = ID.to_vec();
        a.extend(["commit", "-q", "-m", file]);
        git(Some(dir), &a).await.unwrap();
    }

    /// A project folder on `main` with one commit, and a chat's worktree of it with one commit of its own.
    async fn project_with_chat() -> (PathBuf, PathBuf, WorkspaceSpec, Worktree) {
        let dir = std::env::temp_dir().join(format!("scraptron-merge-{}", Uuid::new_v4()));
        let folder = dir.join("app");
        let root = dir.join("workspaces");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        git(Some(&folder), &["init", "-q", "-b", "main"]).await.unwrap();
        commit(&folder, "README.md", "hello\n").await;
        let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), ..Default::default() };
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        commit(&wt.path, "feature.txt", "new\n").await;
        (dir, root, ws, wt)
    }

    /// `project_with_chat`, with the chat's worktree in the project's own folder.
    async fn project_with_folder_chat() -> (PathBuf, PathBuf, WorkspaceSpec, Worktree) {
        let dir = std::env::temp_dir().join(format!("scraptron-infolder-{}", Uuid::new_v4()));
        let folder = dir.join("app");
        let root = dir.join("workspaces");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        git(Some(&folder), &["init", "-q", "-b", "main"]).await.unwrap();
        commit(&folder, "README.md", "hello\n").await;
        let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), worktrees_in_folder: true, ..Default::default() };
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        commit(&wt.path, "feature.txt", "new\n").await;
        (dir, root, ws, wt)
    }

    #[tokio::test]
    async fn a_task_starts_with_the_work_it_builds_on() {
        use crate::protocol::BuildOn;
        let (dir, root, ws, first) = project_with_chat().await;
        // The earlier chat committed feature.txt and left more uncommitted, as Codex does: a change and a new file.
        std::fs::write(first.path.join("feature.txt"), "newer\n").unwrap();
        std::fs::write(first.path.join("extra.txt"), "not committed\n").unwrap();
        let before = git(Some(&first.path), &["status", "--porcelain"]).await.unwrap();
        let next = create_worktree(&root, &ws, "docs", Uuid::new_v4()).await.unwrap();
        let earlier = [
            BuildOn { branch: first.branch.clone(), worktree: first.path.to_string_lossy().into() },
            BuildOn { branch: "scraptron/gone/1234".into(), worktree: String::new() },
        ];
        let (base, note) = build_on(&root, &next, &earlier).await;
        assert_eq!(std::fs::read_to_string(next.path.join("feature.txt")).unwrap(), "newer\n");
        assert_eq!(std::fs::read_to_string(next.path.join("extra.txt")).unwrap(), "not committed\n");
        assert!(note.contains("is merged into your branch") && note.contains(&first.branch), "{note}");
        assert!(note.contains("scraptron/gone/1234") && note.contains("not on this machine"), "{note}");
        // Its own changes start after that work, and the earlier chat is as it was.
        assert_eq!(base, git(Some(&next.path), &["rev-parse", "HEAD"]).await.unwrap());
        assert!(git(Some(&next.path), &["status", "--porcelain"]).await.unwrap().is_empty());
        assert_eq!(git(Some(&first.path), &["status", "--porcelain"]).await.unwrap(), before);
        assert_eq!(git(Some(&first.path), &["log", "--oneline"]).await.unwrap().lines().count(), 2);
        // Only its branch when its worktree is gone.
        let third = create_worktree(&root, &ws, "more", Uuid::new_v4()).await.unwrap();
        let (_, note) = build_on(&root, &third, &[BuildOn { branch: first.branch.clone(), worktree: dir.join("nope").to_string_lossy().into() }]).await;
        assert!(note.contains("is merged") && !third.path.join("extra.txt").exists(), "{note}");
        assert_eq!(std::fs::read_to_string(third.path.join("feature.txt")).unwrap(), "new\n");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn keeps_worktrees_in_the_project_folder() {
        let (dir, root, ws, wt) = project_with_folder_chat().await;
        let folder = dir.join("app");
        let name = wt.path.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(wt.path.parent().unwrap(), folder.join(".claude/worktrees"));
        assert!(name.starts_with("scraptron-") && in_project_folder(&wt.path), "{name}");
        assert!(!root.join("app-1234abcd").exists(), "no clone");
        // Its branch is the folder's own, and the folder's checkout doesn't list the worktrees.
        assert!(git(Some(&folder), &["rev-parse", "--verify", "--quiet", &wt.branch]).await.is_ok());
        assert!(git(Some(&folder), &["status", "--porcelain"]).await.unwrap().is_empty());
        let again = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        let exclude = std::fs::read_to_string(folder.join(".git/info/exclude")).unwrap();
        assert_eq!(exclude.matches("/.claude/worktrees/").count(), 1, "{exclude}");
        assert_eq!(again.base, git(Some(&folder), &["rev-parse", "main"]).await.unwrap());
        // Where its work stands, and its changes.
        assert_eq!(work_state(&wt.path, &wt.base).await.unwrap().commits, 1);
        assert!(diff(&wt.path, &wt.base).await.unwrap().0.contains("feature.txt"));
        // Removed by hand, it comes back on its branch.
        git(Some(&folder), &["worktree", "remove", "--force", &wt.path.to_string_lossy()]).await.unwrap();
        let id = Uuid::parse_str(&format!("{}{}", &name["scraptron-".len()..], "000000000000000000000000")).unwrap();
        restore_worktree(&root, &ws, &wt.path, id).await.unwrap();
        assert_eq!(current_branch(&wt.path).await, wt.branch);
        // Merged into main (checked out in the folder): fast-forward, and the worktree goes.
        let (msg, cleaned) = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        assert!(msg.contains("fast-forward"), "{msg}");
        assert!(cleaned && !wt.path.exists());
        assert_eq!(std::fs::read_to_string(folder.join("feature.txt")).unwrap(), "new\n");
        assert!(git(Some(&folder), &["status", "--porcelain"]).await.unwrap().is_empty());
        assert!(!folder.join(".claude/worktrees").join(format!("merge-{}", &name["scraptron-".len()..])).exists(), "no scratch worktree left");
        // A chat with nothing to lose is cleaned up; one with uncommitted work isn't.
        assert!(clean_worktree(&root, &again.path, "main").await.unwrap() && !again.path.exists());
        let third = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        std::fs::write(third.path.join("draft.txt"), "wip").unwrap();
        assert!(!clean_worktree(&root, &third.path, "main").await.unwrap() && third.path.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn deletes_only_build_folders_git_ignores() {
        let (dir, root, _, wt) = project_with_folder_chat().await;
        let at = |p: &str| wt.path.join(p);
        let put = |p: &str| {
            std::fs::create_dir_all(at(p).parent().unwrap()).unwrap();
            std::fs::write(at(p), "x").unwrap();
        };
        std::fs::write(at(".gitignore"), "target/\nnode_modules/\nbuild/\n.env\n/.cache/\n").unwrap();
        ["target/kept.txt", "api/main.rs"].iter().for_each(|p| put(p));
        git(Some(&wt.path), &["add", "-f", "."]).await.unwrap();
        git(Some(&wt.path), &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"]).await.unwrap();
        ["target/new.o", "api/target/debug/a b.o", "api/target/node_modules/x", "web/ünï/node_modules/y", "web/ünï/app.ts", "build/report.pdf", ".env", "api/.venv/mine.py"].iter().for_each(|p| put(p));
        // One in a folder with nothing else in it, and one that ignores itself, as Python makes them.
        ["alone/target/a.o", "tools/.venv/bin/python", "tools/run.py"].iter().for_each(|p| put(p));
        std::fs::write(at("tools/.venv/.gitignore"), "*\n").unwrap();
        // A link is only a name: what it points at is someone else's.
        std::fs::create_dir_all(dir.join("elsewhere")).unwrap();
        std::fs::write(dir.join("elsewhere/precious"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("elsewhere"), at(".cache")).unwrap();
        clean_builds(&root, &wt.path).await.unwrap();
        for gone in ["api/target", "alone/target", "tools/.venv", "web/ünï/node_modules"] {
            assert!(!at(gone).exists(), "{gone}");
        }
        for kept in ["tools/run.py", "target/kept.txt", "target/new.o", "api/main.rs", "web/ünï/app.ts", "build/report.pdf", ".env", "api/.venv/mine.py"] {
            assert!(at(kept).exists(), "{kept}");
        }
        assert!(dir.join("elsewhere/precious").exists());
        // Nowhere but in a chat's worktree.
        assert!(clean_builds(&root, &dir.join("app")).await.is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_folder_without_its_own_git_gets_no_worktree_in_it() {
        let dir = std::env::temp_dir().join(format!("scraptron-infolder-{}", Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("plain")).unwrap();
        let ws = |repo: &str| WorkspaceSpec { slug: "app-1".into(), repo_url: repo.into(), branch: "main".into(), worktrees_in_folder: true, ..Default::default() };
        let e = create_worktree(&dir, &ws(&dir.join("plain").to_string_lossy()), "dev", Uuid::new_v4()).await.err().unwrap();
        assert!(e.contains("no .git folder"), "{e}");
        let e = create_worktree(&dir, &ws("https://github.com/me/app.git"), "dev", Uuid::new_v4()).await.err().unwrap();
        assert!(e.contains("folder on this machine"), "{e}");
        assert!(protected(&ws(&dir.join("plain").to_string_lossy())).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A project folder on `main` whose remote (a bare repository) has its first commit, and a second commit
    /// of the person's that isn't pushed: an unrelated release, as seen live.
    async fn linked_folder() -> (PathBuf, PathBuf, PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("scraptron-linked-{}", Uuid::new_v4()));
        let (folder, remote) = (dir.join("app"), dir.join("remote.git"));
        std::fs::create_dir_all(&folder).unwrap();
        git(None, &["init", "-q", "--bare", "-b", "main", &remote.to_string_lossy()]).await.unwrap();
        git(Some(&folder), &["init", "-q", "-b", "main"]).await.unwrap();
        commit(&folder, "README.md", "hello\n").await;
        git(Some(&folder), &["remote", "add", "origin", &remote.to_string_lossy()]).await.unwrap();
        git(Some(&folder), &["push", "-q", "origin", "main"]).await.unwrap();
        let pushed = git(Some(&folder), &["rev-parse", "main"]).await.unwrap();
        commit(&folder, "release.txt", "android release\n").await;
        (dir, folder, remote, pushed)
    }

    #[tokio::test]
    async fn a_clone_of_a_linked_folder_pushes_to_its_remote_and_starts_from_it() {
        let (dir, folder, remote, pushed) = linked_folder().await;
        let root = dir.join("workspaces");
        let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), ..Default::default() };
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        // `origin` is the remote, `folder` the folder, and nothing is left as `upstream`.
        assert_eq!(remote_url(&wt.path, "origin").await, remote.to_string_lossy());
        assert_eq!(remote_url(&wt.path, FOLDER_REMOTE).await, folder.to_string_lossy());
        assert!(remote_url(&wt.path, "upstream").await.is_empty());
        // The branch starts from the remote's main: the person's unpushed release isn't in it.
        assert_eq!(wt.base, pushed);
        assert!(!wt.path.join("release.txt").exists());
        // `git push origin <branch>` reaches the remote, even with main checked out in the folder.
        commit(&wt.path, "feature.txt", "new\n").await;
        git(Some(&wt.path), &["push", "-q", "origin", &wt.branch]).await.unwrap();
        assert!(git(Some(&remote), &["rev-parse", "--verify", "--quiet", &wt.branch]).await.is_ok());
        assert!(git(Some(&folder), &["rev-parse", "--verify", "--quiet", &wt.branch]).await.is_err(), "not pushed to the folder");
        // Its Changes are its own work only.
        let (stat, _) = diff(&wt.path, &wt.base).await.unwrap();
        assert!(stat.contains("feature.txt") && !stat.contains("release.txt"), "{stat}");
        // The agent is told so, and to stay on its own branch.
        let g = guide(&ws, &wt.path, &wt.branch, true, false).await;
        assert!(g.contains(&format!("`origin` is the project's remote ({})", remote.display())) && g.contains("`folder` is the project's folder"), "{g}");
        assert!(g.contains("never push to it") && g.contains("`origin/main`") && g.contains(&format!("git push origin {}", wt.branch)) && !g.contains("upstream"), "{g}");
        assert!(g.contains(&format!("Stay on `{}`", wt.branch)) && g.contains(&format!("`{}-<what>`", wt.branch)), "{g}");
        // The Merge button still merges into the folder, on top of the person's release.
        let (msg, _) = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        assert!(msg.contains("merge commit"), "{msg}");
        let files = git(Some(&folder), &["ls-tree", "--name-only", "main"]).await.unwrap();
        assert!(files.contains("feature.txt") && files.contains("release.txt"), "{files}");
        // The next chat builds on what was merged, though the remote hasn't got it; what the person commits
        // afterwards stays out until they push it. A chat that did nothing is cleaned up.
        let merged = git(Some(&folder), &["rev-parse", "main"]).await.unwrap();
        commit(&folder, "later.txt", "mine\n").await;
        let idle = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        assert_eq!(idle.base, merged);
        assert!(idle.path.join("feature.txt").exists() && !idle.path.join("later.txt").exists());
        assert!(clean_worktree(&root, &idle.path, "main").await.unwrap() && !idle.path.exists());
        // Pushed: the remote has it all, so chats start from the remote again.
        git(Some(&folder), &["push", "-q", "origin", "main"]).await.unwrap();
        let after = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        assert_eq!(after.base, git(Some(&folder), &["rev-parse", "main"]).await.unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn chats_start_from_merged_work_only_while_the_folder_has_it() {
        for in_folder in [false, true] {
            let (dir, folder, remote, pushed) = linked_folder().await;
            let root = dir.join("workspaces");
            let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), worktrees_in_folder: in_folder, ..Default::default() };
            let before = git(Some(&folder), &["rev-parse", "main"]).await.unwrap();
            let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
            assert_eq!(wt.base, pushed, "nothing merged yet: the person's unpushed release stays out");
            commit(&wt.path, "feature.txt", "new\n").await;
            merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
            let merged = git(Some(&folder), &["rev-parse", "main"]).await.unwrap();
            assert_eq!(create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap().base, merged);

            // A teammate pushed: the remote lacks the merge and the merge lacks theirs, until the person pulls.
            let mate = dir.join("mate");
            git(None, &["clone", "-q", "--", &remote.to_string_lossy(), &mate.to_string_lossy()]).await.unwrap();
            commit(&mate, "mate.txt", "theirs\n").await;
            git(Some(&mate), &["push", "-q", "origin", "main"]).await.unwrap();
            let theirs = git(Some(&mate), &["rev-parse", "main"]).await.unwrap();
            assert_eq!(create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap().base, theirs);
            git(Some(&folder), &["fetch", "-q", "origin"]).await.unwrap();
            git(Some(&folder), &["-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-edit", "origin/main"]).await.unwrap();
            let both = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
            assert!(both.path.join("feature.txt").exists() && both.path.join("mate.txt").exists());

            // The person took the merge back out: chats start from the remote again.
            git(Some(&folder), &["reset", "-q", "--hard", &before]).await.unwrap();
            assert_eq!(create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap().base, theirs);
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    #[tokio::test]
    async fn an_old_clone_of_a_folder_gets_the_remote_as_origin() {
        let (dir, folder, remote, pushed) = linked_folder().await;
        let root = dir.join("workspaces");
        let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), ..Default::default() };
        // A clone laid out as before: the folder as `origin`, its remote as `upstream`, a chat on the folder's main.
        let repo = root.join("app-1234abcd/repo");
        std::fs::create_dir_all(repo.parent().unwrap()).unwrap();
        git(None, &["clone", "-q", "--", &folder.to_string_lossy(), &repo.to_string_lossy()]).await.unwrap();
        git(Some(&repo), &["remote", "add", "upstream", &remote.to_string_lossy()]).await.unwrap();
        git(Some(&repo), &["fetch", "-q", "upstream"]).await.unwrap();
        let id = Uuid::new_v4();
        let short = &id.simple().to_string()[..8];
        let old = root.join("app-1234abcd/wt").join(short);
        git(Some(&repo), &["worktree", "add", "-q", "-b", &format!("scraptron/dev/{short}"), &old.to_string_lossy(), "origin/main"]).await.unwrap();
        git(Some(&old), &["push", "-q", "-u", "upstream", "HEAD"]).await.unwrap();
        // Resumed: renamed in place, its branch tracking the new `origin`; nothing to do the second time.
        settle_clone(&root, &ws, &old).await.unwrap();
        assert_eq!(remote_url(&old, "origin").await, remote.to_string_lossy());
        assert_eq!(remote_url(&old, FOLDER_REMOTE).await, folder.to_string_lossy());
        assert!(remote_url(&old, "upstream").await.is_empty());
        assert_eq!(git(Some(&old), &["rev-parse", "--abbrev-ref", "@{u}"]).await.unwrap(), format!("origin/scraptron/dev/{short}"));
        assert!(git(Some(&repo), &["rev-parse", "--verify", "--quiet", "refs/remotes/folder/main"]).await.is_ok());
        settle_clone(&root, &ws, &old).await.unwrap();
        // Its worktree keeps working, and a new chat starts from the remote.
        assert_eq!(current_branch(&old).await, format!("scraptron/dev/{short}"));
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        assert_eq!(wt.base, pushed);
        // Removed by hand and made again: no branch of its own left (it was deleted), so from the remote's main.
        git(Some(&repo), &["worktree", "remove", "--force", &wt.path.to_string_lossy()]).await.unwrap();
        git(Some(&repo), &["branch", "-q", "-D", &wt.branch]).await.unwrap();
        let wid = Uuid::parse_str(&format!("{}{}", wt.path.file_name().unwrap().to_string_lossy(), "000000000000000000000000")).unwrap();
        restore_worktree(&root, &ws, &wt.path, wid).await.unwrap();
        assert_eq!(git(Some(&wt.path), &["rev-parse", "HEAD"]).await.unwrap(), pushed);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_worktree_in_a_linked_folder_starts_from_its_remote() {
        let (dir, folder, remote, _) = linked_folder().await;
        let root = dir.join("workspaces");
        // The remote moved on since the folder last fetched; the folder's main has the person's release.
        let other = dir.join("other");
        git(None, &["clone", "-q", "--", &remote.to_string_lossy(), &other.to_string_lossy()]).await.unwrap();
        commit(&other, "teammate.txt", "theirs\n").await;
        git(Some(&other), &["push", "-q", "origin", "main"]).await.unwrap();
        let now = git(Some(&other), &["rev-parse", "HEAD"]).await.unwrap();
        let ws = WorkspaceSpec { slug: "app-1234abcd".into(), repo_url: folder.to_string_lossy().into(), branch: "main".into(), worktrees_in_folder: true, ..Default::default() };
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        assert_eq!(wt.base, now);
        assert!(wt.path.join("teammate.txt").exists() && !wt.path.join("release.txt").exists());
        // The folder's checkout is left alone.
        assert_eq!(git(Some(&folder), &["rev-parse", "--abbrev-ref", "HEAD"]).await.unwrap(), "main");
        assert!(folder.join("release.txt").exists() && !folder.join("teammate.txt").exists());
        // Without a remote, a folder's chat starts from its own main as before.
        git(Some(&folder), &["remote", "remove", "origin"]).await.unwrap();
        let wt = create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap();
        assert_eq!(wt.base, git(Some(&folder), &["rev-parse", "main"]).await.unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn tells_agents_their_branch_is_in_the_folder() {
        let (dir, _root, ws, wt) = project_with_folder_chat().await;
        git(Some(&dir.join("app")), &["remote", "add", "origin", "git@github.com:me/app.git"]).await.unwrap();
        let g = guide(&ws, &wt.path, &wt.branch, true, false).await;
        assert!(g.contains("inside the project's own folder") && g.contains("read-only for you"), "{g}");
        assert!(g.contains("`origin` is its remote (git@github.com:me/app.git)") && g.contains("git push origin") && !g.contains("upstream"), "{g}");
        assert_eq!(protected(&ws), Some(dir.join("app")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn tells_agents_how_git_runs_without_asking() {
        let ws = WorkspaceSpec { slug: "app-1".into(), repo_url: "https://github.com/me/app.git".into(), branch: "main".into(), ..Default::default() };
        let g = guide(&ws, Path::new("/w/app-1/wt/0123abcd"), "scraptron/dev/1", true, false).await;
        assert!(g.contains("gh pr create --fill") && g.contains("one per call") && g.contains("without `cd`"), "{g}");
        let g = guide(&ws, Path::new("/w/app-1/wt/0123abcd"), "scraptron/dev/1", true, false).await;
        assert!(g.contains("Commit your work") && g.contains("gh pr create --fill"), "{g}");
        // Git off: Claude Code and Gemini have git refused, so they aren't told to commit.
        let g = guide(&ws, Path::new("/w/app-1/wt/0123abcd"), "scraptron/dev/1", false, false).await;
        assert!(g.contains("git and gh commands are refused") && !g.contains("Commit your work") && !g.contains("one per call"), "{g}");
        // Codex never commits from its sandbox, git access or not: the person does.
        for may_push in [true, false] {
            let g = guide(&ws, Path::new("/w/app-1/wt/0123abcd"), "scraptron/dev/1", may_push, true).await;
            assert!(g.contains("can't commit, pull or push") && g.contains("commits them") && !g.contains("Commit your work") && !g.contains("gh pr create"), "{g}");
        }
    }

    #[tokio::test]
    async fn says_where_a_chats_work_stands() {
        use crate::protocol::WorkState;
        let (dir, _root, _ws, wt) = project_with_chat().await;
        // One commit, not on the remote yet.
        assert_eq!(work_state(&wt.path, &wt.base).await.unwrap(), WorkState { commits: 1, dirty: false, pushed: Some(false) });
        // More work, not committed.
        std::fs::write(wt.path.join("draft.txt"), "wip").unwrap();
        assert_eq!(work_state(&wt.path, &wt.base).await.unwrap(), WorkState { commits: 1, dirty: true, pushed: Some(false) });
        std::fs::remove_file(wt.path.join("draft.txt")).unwrap();
        // Pushed.
        git(Some(&wt.path), &["push", "-q", "origin", "HEAD"]).await.unwrap();
        assert_eq!(work_state(&wt.path, &wt.base).await.unwrap(), WorkState { commits: 1, dirty: false, pushed: Some(true) });
        // Nothing since the start.
        let head = git(Some(&wt.path), &["rev-parse", "HEAD"]).await.unwrap();
        assert_eq!(work_state(&wt.path, &head).await.unwrap(), WorkState { commits: 0, dirty: false, pushed: None });
        assert!(work_state(&wt.path, "--all").await.is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_chats_work_leaves_out_what_it_merged_from_main() {
        use crate::protocol::WorkState;
        let (dir, _root, _ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        // A teammate's work lands on main; the chat merges main into its branch.
        commit(&folder, "teammate.txt", "theirs\n").await;
        git(Some(&wt.path), &["fetch", "-q", "origin"]).await.unwrap();
        let mut a = ID.to_vec();
        a.extend(["merge", "-q", "--no-edit", "origin/main"]);
        git(Some(&wt.path), &a).await.unwrap();
        // Its own commit and the merge; not the teammate's file.
        assert_eq!(work_state(&wt.path, &wt.base).await.unwrap(), WorkState { commits: 2, dirty: false, pushed: Some(false) });
        let (stat, _) = diff(&wt.path, &wt.base).await.unwrap();
        assert!(stat.contains("feature.txt") && !stat.contains("teammate.txt"), "{stat}");
        // Once main has all of it, its whole work still shows.
        git(Some(&folder), &["fetch", "-q", &wt.path.to_string_lossy(), "HEAD"]).await.unwrap();
        git(Some(&folder), &["merge", "-q", "--ff-only", "FETCH_HEAD"]).await.unwrap();
        git(Some(&wt.path), &["fetch", "-q", "origin"]).await.unwrap();
        let (stat, _) = diff(&wt.path, &wt.base).await.unwrap();
        assert!(stat.contains("feature.txt"), "{stat}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn merges_a_chat_into_the_project_folder() {
        // Fast-forward into a folder that has main checked out; the chat's worktree is then removed.
        let (dir, root, ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        let (msg, cleaned) = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        assert!(msg.contains("fast-forward"), "{msg}");
        assert!(cleaned && !wt.path.exists());
        assert_eq!(std::fs::read_to_string(folder.join("feature.txt")).unwrap(), "new\n");
        assert!(git(Some(&folder), &["status", "--porcelain"]).await.unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();

        // main moved on meanwhile, without conflicts: a merge commit, and main not checked out is updated too.
        let (dir, root, ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        commit(&folder, "other.txt", "x\n").await;
        git(Some(&folder), &["checkout", "-q", "-b", "elsewhere"]).await.unwrap();
        let (msg, _) = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        assert!(msg.contains("merge commit"), "{msg}");
        let files = git(Some(&folder), &["ls-tree", "--name-only", "main"]).await.unwrap();
        assert!(files.contains("feature.txt") && files.contains("other.txt"), "{files}");
        assert_eq!(git(Some(&folder), &["branch", "--show-current"]).await.unwrap(), "elsewhere", "the folder's checkout is left alone");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_conflict_is_resolved_by_editing_files_only() {
        let (dir, root, ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        commit(&folder, "feature.txt", "theirs\n").await;
        let r = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap_err();
        assert!(r.conflict, "{r:?}");
        // Committing with the markers still in is refused.
        let r = commit_all(&root, &wt.path, &wt.branch, "Resolve", "Ana", "ana@example.com").await.unwrap_err();
        assert!(r.message.contains("Conflict markers are still in feature.txt"), "{r:?}");
        // The agent edits the file, as Codex can in its sandbox: no git.
        std::fs::write(wt.path.join("feature.txt"), "new\ntheirs\n").unwrap();
        commit_all(&root, &wt.path, &wt.branch, "Resolve", "Ana", "ana@example.com").await.unwrap();
        let parents = git(Some(&wt.path), &["rev-list", "--parents", "-n", "1", "HEAD"]).await.unwrap();
        assert_eq!(parents.split_whitespace().count(), 3, "a merge commit: main's history is in the branch");
        let (msg, _) = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        assert!(msg.contains("into main"), "{msg}");
        assert_eq!(git(Some(&folder), &["show", "main:feature.txt"]).await.unwrap(), "new\ntheirs");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn refuses_conflicts_and_work_that_would_be_lost() {
        let (dir, root, ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        // Uncommitted work in the chat.
        std::fs::write(wt.path.join("draft.txt"), "wip").unwrap();
        let r = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap_err();
        assert!(!r.conflict && r.message.contains("aren't committed"), "{r:?}");
        std::fs::remove_file(wt.path.join("draft.txt")).unwrap();
        // A conflict: nothing changes anywhere.
        commit(&folder, "feature.txt", "theirs\n").await;
        let before = git(Some(&folder), &["rev-parse", "main"]).await.unwrap();
        let r = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap_err();
        assert!(r.conflict && r.message.contains("feature.txt") && r.message.contains("merged into the chat's worktree"), "{r:?}");
        assert_eq!(git(Some(&folder), &["rev-parse", "main"]).await.unwrap(), before);
        assert!(wt.path.exists(), "the chat keeps its worktree");
        assert!(git(Some(&wt.path), &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).await.is_ok(), "main is being merged into the chat's branch");
        assert!(std::fs::read_to_string(wt.path.join("feature.txt")).unwrap().contains("<<<<<<< "), "the conflict is marked for the agent");
        git(Some(&wt.path), &["merge", "--abort"]).await.unwrap();
        assert!(!root.join("app-1234abcd").join(format!("merge-{}", wt.path.file_name().unwrap().to_string_lossy())).exists(), "no scratch worktree left");
        // The folder has uncommitted changes on main: left alone.
        git(Some(&folder), &["reset", "-q", "--hard", "HEAD~1"]).await.unwrap();
        std::fs::write(folder.join("README.md"), "edited\n").unwrap();
        let r = merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap_err();
        assert!(r.message.contains("uncommitted changes on main"), "{r:?}");
        assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "edited\n");
        // Nothing new on the branch.
        git(Some(&folder), &["checkout", "-q", "--", "README.md"]).await.unwrap();
        merge_branch(&root, &wt.path, &wt.branch, &ws).await.unwrap();
        let (_, root2, ws2, wt2) = (dir.clone(), root.clone(), ws.clone(), create_worktree(&root, &ws, "dev", Uuid::new_v4()).await.unwrap());
        let r = merge_branch(&root2, &wt2.path, &wt2.branch, &ws2).await.unwrap_err();
        assert!(r.message.starts_with("Nothing to merge"), "{r:?}");
        // Not a worktree of this worker, or on another branch.
        assert!(merge_branch(&root, &folder, "main", &ws).await.is_err());
        let r = merge_branch(&root, &wt2.path, "scraptron/dev/other", &ws).await.unwrap_err();
        assert!(r.message.contains("not scraptron/dev/other"), "{r:?}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A stand-in `gh`: signed in, and `pr create` answers with an address (once; then "already exists").
    #[cfg(unix)]
    #[tokio::test]
    async fn opens_a_pull_request_with_a_fake_gh() {
        let _env = GH_ENV.lock().await;
        use std::os::unix::fs::PermissionsExt;
        let (dir, root, ws, wt) = project_with_chat().await;
        let folder = dir.join("app");
        // Not on GitHub yet.
        let r = open_pull_request(&root, &wt.path, &wt.branch, &ws, "t", "b").await.unwrap_err();
        assert!(r.message.contains("isn't on GitHub"), "{r:?}");
        // On GitHub (pushes really go to a bare repo).
        let remote = dir.join("remote.git");
        git(None, &["init", "-q", "--bare", &remote.to_string_lossy()]).await.unwrap();
        git(Some(&folder), &["remote", "add", "origin", "git@github.com:me/app.git"]).await.unwrap();
        let repo = root.join("app-1234abcd/repo");
        git(Some(&repo), &["remote", "add", "upstream", "git@github.com:me/app.git"]).await.unwrap();
        git(Some(&repo), &["config", &format!("url.{}.insteadOf", remote.display()), "git@github.com:me/app.git"]).await.unwrap();
        let fake = dir.join("gh");
        let log = dir.join("gh.log");
        std::fs::write(
            &fake,
            format!(
                "#!/bin/sh\necho \"$@\" >> {log}\ncase \"$1 $2\" in\n  'auth status') exit 0 ;;\n  'pr create') if [ -f {done} ]; then echo 'a pull request for branch already exists' >&2; exit 1; fi; touch {done}; echo 'https://github.com/me/app/pull/7' ;;\n  'pr view') echo 'https://github.com/me/app/pull/7' ;;\n  *) exit 1 ;;\nesac\n",
                log = log.display(),
                done = dir.join("made").display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        // SAFETY: the tests that set SCRAPTRON_GH hold GH_ENV.
        unsafe { std::env::set_var("SCRAPTRON_GH", &fake) };
        let url = open_pull_request(&root, &wt.path, &wt.branch, &ws, "-Add feature", "Body").await.unwrap();
        assert_eq!(url, "https://github.com/me/app/pull/7");
        assert!(git(Some(&remote), &["rev-parse", "--verify", &wt.branch]).await.is_ok(), "the branch was pushed");
        let args = std::fs::read_to_string(&log).unwrap();
        assert!(args.contains("--repo me/app") && args.contains("--base main") && args.contains("--title=-Add feature"), "{args}");
        // Again: the open one is found.
        assert_eq!(open_pull_request(&root, &wt.path, &wt.branch, &ws, "t", "b").await.unwrap(), "https://github.com/me/app/pull/7");
        unsafe { std::env::remove_var("SCRAPTRON_GH") };
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_this_workers_worktrees() {
        let root = Path::new("/h/workspaces");
        let ok = |p: &str| clone_of(root, Path::new(p)).map(|h| (h.repo, h.name, h.clone));
        assert_eq!(ok("/h/workspaces/app-1/wt/0123abcd").unwrap(), (PathBuf::from("/h/workspaces/app-1/repo"), "0123abcd".into(), true));
        // In the project's own folder.
        assert_eq!(ok("/code/app/.claude/worktrees/scraptron-0123abcd").unwrap(), (PathBuf::from("/code/app"), "0123abcd".into(), false));
        for bad in [
            "/etc",
            "/h/workspaces/app/repo",
            "/h/workspaces/app/wt",
            "/h/workspaces/../wt/0123abcd",
            "/h/workspaces/app/wt/../../x",
            "/h/workspaces/app/wt/0123abcd/x",
            "/h/manager",
            "/code/app/.claude/worktrees/0123abcd",
            "/code/app/.claude/worktrees/scraptron-0123abcd/x",
            "/code/app/.claude/worktrees/scraptron-merge-01",
            "/code/../x/.claude/worktrees/scraptron-0123abcd",
            "code/app/.claude/worktrees/scraptron-0123abcd",
            "/code/app/worktrees/scraptron-0123abcd",
            "/.claude/worktrees/scraptron-0123abcd",
        ] {
            assert!(ok(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn github_slugs() {
        assert_eq!(github_slug("git@github.com:me/myapp.git"), "me/myapp");
        assert_eq!(github_slug("https://github.com/me/myapp"), "me/myapp");
        assert_eq!(github_slug("https://gitlab.com/a/b.git"), "");
        assert_eq!(github_slug(""), "");
    }

    #[tokio::test]
    async fn checks_a_local_folder() {
        let dir = std::env::temp_dir().join(format!("scraptron-repo-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_string_lossy().to_string();
        let info = check_repo(&p, "main").await;
        assert!(!info.ok && info.error.contains("not a git repository"), "{info:?}");
        git(Some(&dir), &["init", "-q", "-b", "main"]).await.unwrap();
        git(Some(&dir), &["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"]).await.unwrap();
        let info = check_repo(&p, "main").await;
        assert!(info.ok && info.local && info.branch_found && info.remote_url.is_empty(), "{info:?}");
        git(Some(&dir), &["remote", "add", "origin", "git@github.com:me/app.git"]).await.unwrap();
        let info = check_repo(&p, "dev").await;
        assert_eq!(info.github, "me/app");
        assert!(!info.branch_found);
        assert!(!check_repo("/no/such/folder", "main").await.ok);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
