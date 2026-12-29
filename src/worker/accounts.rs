// SPDX-License-Identifier: Apache-2.0
//! Extra tool accounts on this machine. Each is a folder, `<home>/accounts/<id>/`, that the tool is pointed at
//! through its own variable, so its login lives apart from the machine's usual one.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use uuid::Uuid;

use super::guard;
use super::outbox::Outbox;
use crate::protocol::WorkerMsg;
use crate::tools::Tool;

/// How long a sign-in may wait for the person before it is given up.
const LOGIN_WAIT: Duration = Duration::from_secs(600);

/// The account's folder on this machine.
pub fn folder(home: &Path, account: Uuid) -> PathBuf {
    home.join("accounts").join(account.to_string())
}

/// What the tool needs to use the account in `folder` instead of the machine's usual login.
pub fn env_for(tool: Tool, folder: &Path) -> Vec<(String, String)> {
    let dir = folder.to_string_lossy().into_owned();
    match tool {
        Tool::Claude => vec![("CLAUDE_CONFIG_DIR".into(), dir)],
        Tool::Codex => vec![("CODEX_HOME".into(), dir)],
        Tool::Gemini => {
            let mut v = vec![("GEMINI_CLI_HOME".into(), dir)];
            if let Ok(key) = std::fs::read_to_string(folder.join("api-key")) {
                v.push(("GEMINI_API_KEY".into(), key.trim().to_string()));
            }
            v
        }
        // It has no setting for its folder: the account's folder is its home. There it can't reach the system's
        // keychain, so it keeps the login in `.gemini/antigravity-cli/antigravity-oauth-token` (owner-only).
        Tool::Antigravity => {
            let mut v = vec![("HOME".into(), dir.clone())];
            if cfg!(windows) {
                v.push(("USERPROFILE".into(), dir));
            }
            v
        }
    }
}

/// Keys and switches in the machine's own environment that would make the tool use another account than the
/// chosen one (they win over its folder's login), so a chat on an account goes without them.
fn hidden(tool: Tool) -> &'static [&'static str] {
    match tool {
        Tool::Claude => &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"],
        Tool::Codex => &["OPENAI_API_KEY", "CODEX_API_KEY"],
        Tool::Gemini => &["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_GENAI_USE_GCA"],
        Tool::Antigravity => &[],
    }
}

/// A chat's environment on the account in `folder`: its own variables, and the machine's keys taken away
/// (an empty value; see `apply`).
pub fn account_env(tool: Tool, folder: &Path) -> Vec<(String, String)> {
    let mut env = env_for(tool, folder);
    for k in hidden(tool) {
        if !env.iter().any(|(e, _)| e == k) {
            env.push((k.to_string(), String::new()));
        }
    }
    env
}

/// Sets `env` on `cmd`; an empty value removes the variable.
pub fn apply(cmd: &mut Command, env: &[(String, String)]) {
    for (k, v) in env {
        if v.is_empty() {
            cmd.env_remove(k);
        } else {
            cmd.env(k, v);
        }
    }
}

/// The sign-in link and a device code (Codex), when a line of the login's output has one.
pub fn parse_prompt(line: &str) -> (Option<String>, Option<String>) {
    let line = &plain(line);
    let url = line.split_whitespace().find(|w| w.starts_with("https://")).map(|w| w.trim_end_matches(['.', ',', ')']).to_string());
    let code = line
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-'))
        .find(|w| {
            let parts: Vec<&str> = w.split('-').collect();
            parts.len() == 2 && parts.iter().all(|p| p.len() >= 4 && p.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()))
        })
        .map(str::to_string);
    (url, code)
}

/// `line` without terminal colour codes (`ESC [ … m`), which Codex puts around its link and code.
pub(super) fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            // Up to and including the sequence's final letter.
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Whether the tool says it is signed in, and as whom, from its status command's output.
pub fn parse_status(tool: Tool, out: &str) -> (bool, String) {
    match tool {
        Tool::Claude => match serde_json::from_str::<serde_json::Value>(out.trim()) {
            Ok(v) if v["loggedIn"].as_bool() == Some(true) => (true, v["email"].as_str().unwrap_or("").to_string()),
            _ => (false, String::new()),
        },
        Tool::Codex => {
            let out = plain(out).to_ascii_lowercase();
            (out.contains("logged in") && !out.contains("not logged in"), String::new())
        }
        // `Signed in as ana@example.com (Google OAuth).` or `Error: not signed in; run 'agy login' to sign in`.
        Tool::Antigravity => {
            let out = plain(out);
            let Some(rest) = out.lines().find_map(|l| l.trim().strip_prefix("Signed in as ")) else { return (false, String::new()) };
            let email = rest.split_whitespace().next().unwrap_or("").trim_end_matches(['.', ',']);
            (true, if email.contains('@') { email.to_string() } else { String::new() })
        }
        Tool::Gemini => (false, String::new()),
    }
}

/// A sign-in's stdin, where Claude Code's and Antigravity CLI's wait for their code.
type CodeIn = Option<Arc<tokio::sync::Mutex<ChildStdin>>>;

/// One sign-in waiting for the person: which one (`run`), its stdin, and how to stop it.
struct Waiting {
    run: u64,
    stdin: CodeIn,
    stop: Option<tokio::sync::oneshot::Sender<()>>,
}

/// Sign-ins waiting for the person, by account.
fn waiting() -> &'static Mutex<HashMap<Uuid, Waiting>> {
    static W: OnceLock<Mutex<HashMap<Uuid, Waiting>>> = OnceLock::new();
    W.get_or_init(Default::default)
}

/// A new sign-in for `account`: one already waiting is told to stop (it then reports nothing). Returns its
/// number and what tells it to stop.
fn begin(account: Uuid) -> (u64, tokio::sync::oneshot::Receiver<()>) {
    static RUNS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let run = RUNS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (tx, rx) = tokio::sync::oneshot::channel();
    let old = waiting().lock().unwrap().insert(account, Waiting { run, stdin: None, stop: Some(tx) });
    if let Some(stop) = old.and_then(|o| o.stop) {
        let _ = stop.send(());
    }
    (run, rx)
}

/// The sign-in `run` ended. True when it was still the one waiting (so its end is news).
fn end(account: Uuid, run: u64) -> bool {
    let mut w = waiting().lock().unwrap();
    if w.get(&account).is_some_and(|x| x.run == run) {
        w.remove(&account);
        true
    } else {
        false
    }
}

/// Stops the sign-in waiting for `account`, if any.
fn stop(account: Uuid) {
    if let Some(stop) = waiting().lock().unwrap().remove(&account).and_then(|w| w.stop) {
        let _ = stop.send(());
    }
}

fn tool_command(tool: Tool, folder: &Path) -> Option<Command> {
    Some(guarded(&super::find(tool)?, tool, folder))
}

/// The tool's own sign-in commands, under the same guard as an agent on this account: they read the account's
/// folder, where an agent on it may have written settings that make them run programs.
fn guarded(bin: &Path, tool: Tool, folder: &Path) -> Command {
    // `<home>/accounts/<id>`: the guard takes the home from a folder inside it.
    let home = folder.parent().and_then(Path::parent).unwrap_or(folder);
    let mut c = guard::command(bin, &home.join("workspaces"), None, Some(folder), None, guard::Phones::Own);
    apply(&mut c, &account_env(tool, folder));
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    c
}

/// An account's folder is a real folder (or not made yet). Agents may write in their own, so one could have
/// turned it into a link to somewhere else; then nothing of it is used.
pub fn real_folder(folder: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(folder) {
        Ok(m) if !m.file_type().is_dir() => Err(std::io::Error::other("the account's folder was replaced; remove the account and sign in again")),
        _ => Ok(()),
    }
}

fn made(folder: &Path, tool: Tool) -> std::io::Result<()> {
    crate::os::make_private_dir(folder.parent().unwrap_or(folder))?;
    real_folder(folder)?;
    crate::os::make_private_dir(folder)?;
    real_folder(folder)?;
    std::fs::write(folder.join("tool"), tool.id())
}

/// Is the account in `folder` signed in, and as whom?
pub async fn status(tool: Tool, folder: &Path) -> (bool, String) {
    if tool == Tool::Gemini {
        let ok = std::fs::read_to_string(folder.join("api-key")).is_ok_and(|k| !k.trim().is_empty());
        return (ok, String::new());
    }
    let Some(mut c) = tool_command(tool, folder) else { return (false, String::new()) };
    match tool {
        Tool::Claude => c.args(["auth", "status"]),
        Tool::Antigravity => c.args(["login", "--status"]),
        _ => c.args(["login", "status"]),
    };
    match tokio::time::timeout(Duration::from_secs(20), c.output()).await {
        Ok(Ok(o)) => {
            let text = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
            parse_status(tool, &text)
        }
        _ => (false, String::new()),
    }
}

async fn report(out: &Outbox, account: Uuid, tool: Tool, folder: &Path, error: &str) {
    let (ok, email) = status(tool, folder).await;
    let error = if ok { String::new() } else { error.to_string() };
    out.send(WorkerMsg::AccountStatus { account, ok, email, error, removed: false });
}

/// Starts the tool's own sign-in for an account, tells the server the link, and waits for it to finish.
pub async fn login(home: PathBuf, out: Arc<Outbox>, account: Uuid, tool: Tool, api_key: Option<String>) {
    let dir = folder(&home, account);
    // Waiting from the start, so the minute's check doesn't call it signed out before its link is out.
    let (run, stopped) = begin(account);
    let fail = |error: String| {
        if end(account, run) {
            out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error, removed: false });
        }
    };
    if let Err(e) = made(&dir, tool) {
        return fail(format!("Could not make the account's folder: {e}"));
    }
    if tool == Tool::Gemini {
        let key = api_key.unwrap_or_default();
        let saved = crate::os::private_file(&dir.join("api-key"), false).and_then(|mut f| std::io::Write::write_all(&mut f, key.trim().as_bytes()));
        let error = match saved {
            Err(e) => format!("Could not save the key: {e}"),
            Ok(()) if key.trim().is_empty() => "Give the Gemini API key.".into(),
            Ok(()) => String::new(),
        };
        if end(account, run) {
            report(&out, account, tool, &dir, &error).await;
        }
        return;
    }
    let Some(mut c) = tool_command(tool, &dir) else {
        return fail(format!("{} isn't installed on this machine.", tool.name()));
    };
    match tool {
        // Both print a link and wait for the code its page shows, pasted in Scraptron (`give_code`).
        Tool::Claude => c.args(["auth", "login"]).stdin(Stdio::piped()),
        Tool::Antigravity => c.args(["login", "--no-browser"]).stdin(Stdio::piped()),
        _ => c.args(["login", "--device-auth"]),
    };
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(e) => return fail(format!("Could not start the sign-in: {e}")),
    };
    let stdin = child.stdin.take().map(|s| Arc::new(tokio::sync::Mutex::new(s)));
    if let Some(w) = waiting().lock().unwrap().get_mut(&account).filter(|w| w.run == run) {
        w.stdin = stdin;
    }
    // Both streams feed one channel: the tools print the link on either.
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    if let Some(o) = child.stdout.take() {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut l = BufReader::new(o).lines();
            while let Ok(Some(line)) = l.next_line().await {
                let _ = tx.send(line);
            }
        });
    }
    if let Some(e) = child.stderr.take() {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut l = BufReader::new(e).lines();
            while let Ok(Some(line)) = l.next_line().await {
                let _ = tx.send(line);
            }
        });
    }
    drop(tx);
    let watch = {
        let out = out.clone();
        async move {
            let (mut url, mut code) = (None::<String>, None::<String>);
            let mut sent = false;
            while let Some(line) = rx.recv().await {
                let (u, c) = parse_prompt(&line);
                url = url.or(u);
                code = code.or(c);
                if !sent && url.is_some() && (tool != Tool::Codex || code.is_some()) {
                    out.send(WorkerMsg::AccountPrompt { account, url: url.clone().unwrap_or_default(), code: code.clone().unwrap_or_default() });
                    sent = true;
                }
            }
            if let (false, Some(u)) = (sent, url) {
                out.send(WorkerMsg::AccountPrompt { account, url: u, code: code.unwrap_or_default() });
            }
        }
    };
    let finished = tokio::select! {
        f = tokio::time::timeout(LOGIN_WAIT, async {
            watch.await;
            child.wait().await
        }) => f,
        // Another sign-in took over, or the account was signed out or removed: the process ends with it
        // (`kill_on_drop`), and that one says how things stand.
        _ = stopped => return,
    };
    if !end(account, run) {
        return;
    }
    let error = match finished {
        Err(_) => "The sign-in wasn't finished in 10 minutes. Press Sign in again.",
        Ok(_) => "The sign-in didn't finish. Press Sign in again.",
    };
    report(&out, account, tool, &dir, error).await;
}

/// Hands the pasted code (Claude Code, Antigravity CLI) to its waiting sign-in. False when no sign-in waits for one.
pub async fn give_code(account: Uuid, code: &str) -> bool {
    let stdin = waiting().lock().unwrap().get(&account).and_then(|w| w.stdin.clone());
    let Some(stdin) = stdin else { return false };
    let mut s = stdin.lock().await;
    let line = format!("{}\n", code.trim());
    s.write_all(line.as_bytes()).await.is_ok() && s.flush().await.is_ok()
}

/// Signs the account out with the tool's own command; with `remove`, also deletes its folder.
pub async fn logout(home: PathBuf, out: Arc<Outbox>, account: Uuid, tool: Tool, remove: bool) {
    let dir = folder(&home, account);
    stop(account);
    match tool {
        Tool::Gemini => {
            let _ = std::fs::remove_file(dir.join("api-key"));
        }
        _ => {
            if let Some(mut c) = tool_command(tool, &dir) {
                match tool {
                    Tool::Claude => c.args(["auth", "logout"]),
                    _ => c.arg("logout"),
                };
                let _ = tokio::time::timeout(Duration::from_secs(20), c.output()).await;
            }
        }
    }
    if remove {
        let _ = std::fs::remove_dir_all(&dir);
    }
    out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error: String::new(), removed: remove });
}

/// Tells the server how each account folder on this machine stands (a login can run out). Skips ones signing in.
pub async fn report_all(home: &Path, out: &Outbox) {
    let Ok(dirs) = std::fs::read_dir(home.join("accounts")) else { return };
    for d in dirs.flatten() {
        let Ok(account) = d.file_name().to_string_lossy().parse::<Uuid>() else { continue };
        if waiting().lock().unwrap().contains_key(&account) {
            continue;
        }
        let Some(tool) = std::fs::read_to_string(d.path().join("tool")).ok().and_then(|t| Tool::parse(t.trim())) else { continue };
        report(out, account, tool, &d.path(), "Signed out.").await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_under_home_accounts() {
        let id = Uuid::new_v4();
        assert_eq!(folder(Path::new("/h"), id), PathBuf::from(format!("/h/accounts/{id}")));
    }

    #[test]
    fn a_folder_made_a_link_is_refused() {
        let d = std::env::temp_dir().join(format!("scraptron-acc-{}", Uuid::new_v4()));
        std::fs::create_dir_all(d.join("real")).unwrap();
        std::os::unix::fs::symlink(&d, d.join("link")).unwrap();
        assert!(real_folder(&d.join("real")).is_ok());
        assert!(real_folder(&d.join("missing")).is_ok(), "not made yet: fine");
        assert!(real_folder(&d.join("link")).is_err());
        assert!(made(&d.join("link"), Tool::Claude).is_err());
        assert!(!d.join("tool").exists(), "nothing written through the link");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sign_in_commands_run_under_the_guard() {
        let c = guarded(Path::new("/bin/echo"), Tool::Claude, Path::new("/h/accounts/a"));
        let c = c.as_std();
        assert_eq!(c.get_program(), "/usr/bin/sandbox-exec");
        let profile = c.get_args().nth(1).unwrap().to_string_lossy().into_owned();
        assert!(profile.contains(r#"(allow file-read* file-write* (subpath "/h/accounts/a"))"#), "{profile}");
        assert!(profile.contains(r#"(deny file-read* file-write* file-link (literal "/h/token"))"#), "{profile}");
    }

    /// Codex's own account commands, run for real under the guard, when Codex is on this machine: they get as far
    /// as reading the account (it stopped at its folder's path before).
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn codex_account_commands_run_under_the_guard() {
        let Some(codex) = super::super::codex::find_codex() else { return };
        let h = std::env::temp_dir().join(format!("scraptron-acc-{}", Uuid::new_v4()));
        std::fs::create_dir_all(h.join("workspaces")).unwrap();
        let h = h.canonicalize().unwrap();
        let dir = folder(&h, Uuid::new_v4());
        made(&dir, Tool::Codex).unwrap();
        let out = guarded(&codex, Tool::Codex, &dir).args(["login", "status"]).output().await.unwrap();
        let said = plain(&format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)));
        assert!(said.to_ascii_lowercase().contains("not logged in"), "{said}");
        assert!(!parse_status(Tool::Codex, &said).0);
        std::fs::remove_dir_all(&h).unwrap();
    }

    #[test]
    fn a_new_sign_in_takes_over_from_the_one_waiting() {
        let a = Uuid::new_v4();
        let (first, mut told) = begin(a);
        let (second, _keep) = begin(a);
        assert!(told.try_recv().is_ok(), "the first is told to stop");
        assert!(!end(a, first), "the first, ending, leaves the second's place alone");
        assert!(waiting().lock().unwrap().contains_key(&a), "the second still waits");
        assert!(end(a, second));
        assert!(!waiting().lock().unwrap().contains_key(&a));
        // Signing out stops one that waits (a Codex device sign-in has no input to close).
        let (_, mut told) = begin(a);
        stop(a);
        assert!(told.try_recv().is_ok());
        assert!(!waiting().lock().unwrap().contains_key(&a));
    }

    #[test]
    fn the_machines_own_keys_never_reach_an_account() {
        let env = account_env(Tool::Claude, Path::new("/h/accounts/a"));
        for k in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"] {
            assert!(env.contains(&(k.to_string(), String::new())), "{k}: {env:?}");
        }
        assert!(account_env(Tool::Codex, Path::new("/a")).contains(&("OPENAI_API_KEY".to_string(), String::new())));
        assert!(account_env(Tool::Codex, Path::new("/a")).contains(&("CODEX_API_KEY".to_string(), String::new())));
        assert!(account_env(Tool::Gemini, Path::new("/a")).contains(&("GOOGLE_API_KEY".to_string(), String::new())));
        // An empty value takes the variable away.
        let mut c = Command::new("x");
        apply(&mut c, &[("ANTHROPIC_API_KEY".into(), String::new()), ("CLAUDE_CONFIG_DIR".into(), "/a".into())]);
        let envs: Vec<_> = c.as_std().get_envs().map(|(k, v)| (k.to_owned(), v.map(|v| v.to_owned()))).collect();
        assert!(envs.contains(&("ANTHROPIC_API_KEY".into(), None)), "{envs:?}");
        assert!(envs.contains(&("CLAUDE_CONFIG_DIR".into(), Some("/a".into()))), "{envs:?}");
    }

    #[test]
    fn each_tool_gets_its_own_variable() {
        let f = Path::new("/h/accounts/a");
        assert_eq!(env_for(Tool::Claude, f), vec![("CLAUDE_CONFIG_DIR".to_string(), "/h/accounts/a".to_string())]);
        assert_eq!(env_for(Tool::Codex, f), vec![("CODEX_HOME".to_string(), "/h/accounts/a".to_string())]);
        assert_eq!(env_for(Tool::Gemini, f), vec![("GEMINI_CLI_HOME".to_string(), "/h/accounts/a".to_string())]);
    }

    #[test]
    fn gemini_gets_its_key_from_the_folder() {
        let d = std::env::temp_dir().join(format!("scraptron-acc-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("api-key"), "k-123\n").unwrap();
        let env = env_for(Tool::Gemini, &d);
        std::fs::remove_dir_all(&d).ok();
        assert!(env.contains(&("GEMINI_API_KEY".to_string(), "k-123".to_string())), "{env:?}");
    }

    #[test]
    fn finds_the_link_and_the_device_code() {
        let claude = "If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true&state=x";
        assert_eq!(parse_prompt(claude), (Some("https://claude.com/cai/oauth/authorize?code=true&state=x".into()), None));
        assert_eq!(parse_prompt("1. Open this link in your browser: https://auth.openai.com/codex/device"), (Some("https://auth.openai.com/codex/device".into()), None));
        assert_eq!(parse_prompt("2. Enter this one-time code: ABCD-12EF"), (None, Some("ABCD-12EF".into())));
        assert_eq!(parse_prompt("Opening browser to sign in…"), (None, None));
        // Codex colours them.
        assert_eq!(parse_prompt("   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m"), (Some("https://auth.openai.com/codex/device".into()), None));
        assert_eq!(parse_prompt("   \x1b[94mABCD-12EFG\x1b[0m"), (None, Some("ABCD-12EFG".into())));
    }

    #[test]
    fn reads_who_is_signed_in() {
        let yes = r#"{"loggedIn": true, "authMethod": "claude.ai", "email": "w@example.com"}"#;
        assert_eq!(parse_status(Tool::Claude, yes), (true, "w@example.com".into()));
        assert_eq!(parse_status(Tool::Claude, r#"{"loggedIn": false}"#), (false, String::new()));
        assert_eq!(parse_status(Tool::Claude, "not json"), (false, String::new()));
        assert_eq!(parse_status(Tool::Codex, "Logged in using ChatGPT"), (true, String::new()));
        assert_eq!(parse_status(Tool::Codex, "Not logged in"), (false, String::new()));
        assert_eq!(parse_status(Tool::Antigravity, "Signed in as ana@example.com (Google OAuth).\n"), (true, "ana@example.com".into()));
        assert_eq!(parse_status(Tool::Antigravity, "Error: not signed in; run 'agy login' to sign in"), (false, String::new()));
    }
}
