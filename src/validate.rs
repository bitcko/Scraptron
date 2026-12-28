//! Input checks shared by the routes. Messages are written for the person using the app.

use crate::error::AppError;

pub const PROJECT_STATUSES: &[&str] = &["active", "paused", "done", "archived"];
pub const TASK_STATUSES: &[&str] = &[
    "backlog", "proposed", "approved", "queued", "running", "review", "done", "rejected", "failed",
];
pub const PRIORITIES: &[&str] = &["low", "normal", "high"];
/// What a task is: a piece of work, a group of stories (epic), a user story, or a step of a story or task.
pub const TASK_KINDS: &[&str] = &["task", "epic", "story", "subtask"];

/// "Done when" criteria: trimmed, empty lines dropped, at most 30 of 500 characters each.
pub fn acceptance(items: &[String]) -> Result<Vec<String>, AppError> {
    let out: Vec<String> = items.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    if out.len() > 30 {
        return Err(AppError::bad("Keep it to 30 acceptance criteria at most."));
    }
    if out.iter().any(|s| s.chars().count() > 500 || s.chars().any(|c| c.is_control())) {
        return Err(AppError::bad("Each acceptance criterion is one line of 500 characters at most."));
    }
    Ok(out)
}

/// Task labels: lower case, trimmed, no duplicates, at most 10 of 30 characters each.
pub fn labels(items: &[String]) -> Result<Vec<String>, AppError> {
    let mut out: Vec<String> = vec![];
    for l in items.iter().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()) {
        if l.chars().count() > 30 || l.chars().any(char::is_control) || l.contains(',') {
            return Err(AppError::bad("A label is one word or short phrase of 30 characters at most, without commas."));
        }
        if !out.contains(&l) {
            out.push(l);
        }
    }
    if out.len() > 10 {
        return Err(AppError::bad("Keep it to 10 labels at most."));
    }
    Ok(out)
}

/// Column limits: only board statuses, each 1 to 50.
pub fn wip_limits(m: &std::collections::BTreeMap<String, i32>) -> Result<serde_json::Value, AppError> {
    for (k, v) in m {
        if !TASK_STATUSES.contains(&k.as_str()) {
            return Err(AppError::bad(format!("There is no {k} column.")));
        }
        if !(1..=50).contains(v) {
            return Err(AppError::bad("A column limit is 1 to 50 cards."));
        }
    }
    Ok(serde_json::to_value(m).unwrap_or_default())
}

/// Which kind of task may hold which: an epic holds stories and tasks; a story or a task holds subtasks.
pub fn may_hold(parent: &str, child: &str) -> bool {
    matches!((parent, child), ("epic", "story" | "task") | ("story" | "task", "subtask"))
}
/// The tools an agent may run on (`agents.provider`).
pub const PROVIDERS: &[&str] = crate::tools::Tool::IDS;
/// Model servers on a worker an agent may run on instead of its tool's own account; empty for none.
pub const LOCAL_SERVERS: &[&str] = &["", "ollama", "lmstudio"];
/// How the CEO Manager's plans start (`agents.plan_approval`): each waits for the CEO, the recommended tasks
/// start at once, or the whole plan does.
pub const PLAN_APPROVALS: &[&str] = &["ask", "recommended", "all"];

/// A model's name as a tool takes it (`sonnet`, `gpt-5-codex`), safe on a command line. Empty: the tool's default.
pub fn model(value: &str) -> Result<String, AppError> {
    let m = text("Model", value, 80)?;
    if m.starts_with('-') || m.chars().any(char::is_whitespace) {
        return Err(AppError::bad("Model must be a model name like sonnet or gpt-5-codex."));
    }
    Ok(m)
}

/// A local model's name, safe on a command line and in a TOML string: letters, digits and `._:/@-`,
/// not starting with `-` (`qwen3:8b`, `hf.co/org/model:Q4_K_M`).
pub fn is_local_model(m: &str) -> bool {
    !m.is_empty()
        && m.len() <= 120
        && !m.starts_with('-')
        && m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '@' | '-'))
}
/// What an agent may do without asking. Nobody can answer a permission prompt in a headless run, so
/// "manual" means anything that would ask is refused. `bypassPermissions` is deliberately not here.
pub const PERMISSION_MODES: &[&str] = &["manual", "plan", "acceptEdits", "auto"];

/// The templates a project can start from.
pub const TEMPLATES: &[&str] = &["software", "design", "writing", "research", "marketing", "blank"];

/// Where a project's agents work: a git repository, a folder picked on a worker (no git), or a new folder.
pub const WORKSPACE_KINDS: &[&str] = &["git", "folder", "scratch"];

pub fn name(field: &str, value: &str) -> Result<String, AppError> {
    let v = value.trim();
    if v.is_empty() {
        return Err(AppError::bad(format!("{field} is required.")));
    }
    if v.chars().count() > 120 {
        return Err(AppError::bad(format!(
            "{field} is too long (120 characters at most)."
        )));
    }
    Ok(v.to_string())
}

/// The name of an account on a worker ("Work"): shown in lists and in messages.
pub fn account_label(value: &str) -> Result<String, AppError> {
    let v = value.trim();
    if v.is_empty() {
        return Err(AppError::bad("Name the account, for example Work."));
    }
    if v.chars().count() > 40 {
        return Err(AppError::bad("The account's name is too long (40 characters at most)."));
    }
    if v.starts_with('-') {
        return Err(AppError::bad("The account's name can't start with -."));
    }
    Ok(v.to_string())
}

/// An email address (just a sanity check; it is only used to match invites and sign in).
pub fn email(value: &str) -> Result<String, AppError> {
    let v = value.trim().to_lowercase();
    let ok = v.len() <= 200
        && v.split_once('@').is_some_and(|(a, b)| !a.is_empty() && b.contains('.') && !b.starts_with('.') && !b.ends_with('.'))
        && !v.chars().any(|c| c.is_whitespace() || c.is_control());
    if ok {
        Ok(v)
    } else {
        Err(AppError::bad("Enter an email address like sara@example.com."))
    }
}

/// A new password: 10 to 200 characters.
pub fn password(value: &str) -> Result<String, AppError> {
    let n = value.chars().count();
    if n < 10 {
        return Err(AppError::bad("Use at least 10 characters for the password."));
    }
    if n > 200 {
        return Err(AppError::bad("The password is too long (200 characters at most)."));
    }
    Ok(value.to_string())
}

pub fn text(field: &str, value: &str, max: usize) -> Result<String, AppError> {
    if value.chars().count() > max {
        return Err(AppError::bad(format!(
            "{field} is too long ({max} characters at most)."
        )));
    }
    Ok(value.trim().to_string())
}

/// An MCP server's name, as tools show it (`mcp__<name>__tool`): lowercase letters, digits and dashes.
pub fn mcp_name(v: &str) -> Result<String, AppError> {
    let v = v.trim();
    if v.is_empty() || v.len() > 40 || v.starts_with('-') || !v.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(AppError::bad("Name the server with lowercase letters, digits and dashes (like github or browser), 40 at most."));
    }
    if v == "scraptron" {
        return Err(AppError::bad("scraptron is Scraptron's own server. Pick another name."));
    }
    Ok(v.to_string())
}

/// The program an MCP server runs (`npx`, a path): one line, not an option.
pub fn mcp_command(v: &str) -> Result<String, AppError> {
    let v = v.trim();
    if v.is_empty() || v.len() > 500 || v.starts_with('-') || v.chars().any(|c| c.is_control()) {
        return Err(AppError::bad("Say which program starts the server (like npx or /usr/local/bin/my-server)."));
    }
    Ok(v.to_string())
}

/// One argument of an MCP server's program (options like `-y` are fine: they go to that program only).
pub fn mcp_arg(v: &str) -> Result<(), AppError> {
    if v.len() > 1000 || v.chars().any(|c| c.is_control()) {
        return Err(AppError::bad(format!("An argument is too long or has a line break: {}", v.chars().take(40).collect::<String>())));
    }
    Ok(())
}

/// A remote MCP server's address: HTTPS, or plain HTTP on this machine only.
pub fn mcp_url(v: &str) -> Result<String, AppError> {
    let v = v.trim();
    let local = ["http://127.0.0.1", "http://localhost", "http://[::1]"].iter().any(|p| v.starts_with(p) && v[p.len()..].chars().next().is_none_or(|c| c == ':' || c == '/'));
    if v.len() > 2000 || v.chars().any(|c| c.is_control() || c == ' ') || !(v.starts_with("https://") || local) {
        return Err(AppError::bad("A remote server's address starts with https:// (or http://localhost for one on the same machine)."));
    }
    Ok(v.to_string())
}

/// An environment variable's or header's name.
pub fn env_name(v: &str) -> Result<String, AppError> {
    let ok = !v.is_empty() && v.len() <= 100 && !v.starts_with('-') && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !ok {
        return Err(AppError::bad(format!("{v:?} can't be a variable or header name: letters, digits, _ and - only.")));
    }
    Ok(v.to_string())
}

pub fn one_of(field: &str, value: &str, allowed: &[&str]) -> Result<String, AppError> {
    if allowed.contains(&value) {
        Ok(value.to_string())
    } else {
        Err(AppError::bad(format!(
            "{field} must be one of: {}.",
            allowed.join(", ")
        )))
    }
}

pub fn color(value: &str) -> Result<String, AppError> {
    let v = value.trim();
    let ok = v.len() == 7 && v.starts_with('#') && v[1..].chars().all(|c| c.is_ascii_hexdigit());
    if ok {
        Ok(v.to_lowercase())
    } else {
        Err(AppError::bad("Colour must look like #4f6bed."))
    }
}

/// A repository given as a folder on one machine (not a URL every worker can clone).
pub fn is_local_path(repo: &str) -> bool {
    let r = repo.trim();
    !(r.starts_with("https://") || r.starts_with("http://") || r.starts_with("ssh://") || r.starts_with("git@"))
}

/// A folder on a worker, as an absolute path or one under the home folder (`~/…`). Empty is allowed.
pub fn folder(value: &str) -> Result<String, AppError> {
    let v = value.trim().trim_end_matches('/');
    if v.is_empty() {
        return Ok(String::new());
    }
    let ok = (v.starts_with('/') || v.starts_with("~/")) && !v.split('/').any(|p| p == "..");
    if !ok || v.chars().any(char::is_control) || v.len() > 500 {
        return Err(AppError::bad("The folder must be a full path, like ~/Documents/designs or /Users/me/designs."));
    }
    Ok(v.to_string())
}

/// A git remote or a local repository path. Empty is allowed (set it later).
pub fn repo(value: &str) -> Result<String, AppError> {
    let v = value.trim();
    if v.is_empty() {
        return Ok(String::new());
    }
    let ok = v.starts_with("https://")
        || v.starts_with("ssh://")
        || v.starts_with("git@")
        || v.starts_with('/')
        || v.starts_with("~/");
    if !ok || v.chars().any(|c| c.is_whitespace() || c.is_control()) || v.len() > 500 {
        return Err(AppError::bad("Repository must be an https:// or git@ URL, or a folder path like ~/Documents/projects/app."));
    }
    Ok(v.to_string())
}

/// A git branch name (a safe subset).
pub fn branch(value: &str) -> Result<String, AppError> {
    let v = value.trim();
    let ok = !v.is_empty()
        && v.len() <= 100
        && !v.starts_with('-')
        && !v.contains("..")
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || "/._-".contains(c));
    if ok {
        Ok(v.to_string())
    } else {
        Err(AppError::bad(
            "Branch name may use letters, numbers and / . _ - only.",
        ))
    }
}

/// An agent name: also used later as a CLI value, so it never starts with "-".
pub fn agent_name(value: &str) -> Result<String, AppError> {
    let v = name("Name", value)?;
    let first_ok = v
        .chars()
        .next()
        .map(|c| c.is_ascii_alphanumeric())
        .unwrap_or(false);
    let ok = first_ok
        && v.len() <= 80
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || "_.:- ".contains(c));
    if ok {
        Ok(v)
    } else {
        Err(AppError::bad("Agent name must start with a letter or number and use letters, numbers, spaces and - _ . : only."))
    }
}

/// Text an agent gave a tool that holds part of its own tool call (`</summary>`, `<parameter name="…">`): a
/// model that slipped mid-call. Refused, so it calls again with each field where it belongs.
pub fn tool_markup(field: &str, text: &str) -> Result<(), AppError> {
    let t = text.to_ascii_lowercase();
    let leaked = ["<parameter", "</parameter", "<invoke", "</invoke", "<function_calls", "</function_calls"].iter().any(|m| t.contains(m))
        || [field, "summary", "went_well", "to_improve", "actions", "stories", "next_sprint"].iter().any(|f| t.contains(&format!("</{f}>")));
    if leaked {
        return Err(AppError::bad(format!(
            "{field} holds part of the tool call (like <parameter name=…> or </summary>). Put each field in its own argument and call again."
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_call_markup() {
        assert!(tool_markup("summary", "Shipped <b>everything</b>; use a <div> wrapper.").is_ok());
        assert!(tool_markup("summary", "Done.</summary>\n<parameter name=\"went_well\">[\"x\"]").is_err());
        assert!(tool_markup("actions", "Bo: add tests</parameter>").is_err());
        assert!(tool_markup("went_well", "fine</went_well>").is_err());
    }

    #[test]
    fn repo_values() {
        assert!(repo("").is_ok());
        assert!(repo("https://github.com/a/b.git").is_ok());
        assert!(repo("git@github.com:a/b.git").is_ok());
        assert!(repo("~/Documents/projects/myapp").is_ok());
        assert!(repo("file:///etc").is_err());
        assert!(repo("--upload-pack=evil").is_err());
        assert!(repo("https://x y").is_err());
    }

    #[test]
    fn agent_names() {
        assert!(agent_name("backend-dev").is_ok());
        assert!(agent_name("caveman:cavecrew-builder").is_ok());
        assert!(agent_name("--dangerously-skip-permissions").is_err());
        assert!(agent_name("rm; ls").is_err());
    }

    #[test]
    fn branches_and_colours() {
        assert!(branch("main").is_ok());
        assert!(branch("feature/auth-v2").is_ok());
        assert!(branch("-x").is_err());
        assert!(branch("a..b").is_err());
        assert!(color("#4F6BED").is_ok());
        assert!(color("red").is_err());
    }
}
