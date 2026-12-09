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
fn plain(line: &str) -> String {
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
        Tool::Gemini => (false, String::new()),
    }
}

/// A sign-in's stdin, where Claude Code's waits for its code.
type CodeIn = Option<Arc<tokio::sync::Mutex<ChildStdin>>>;

/// Sign-ins waiting for the person, by account.
fn waiting() -> &'static Mutex<HashMap<Uuid, CodeIn>> {
    static W: OnceLock<Mutex<HashMap<Uuid, CodeIn>>> = OnceLock::new();
    W.get_or_init(Default::default)
}

fn tool_command(tool: Tool, folder: &Path) -> Option<Command> {
    let bin = super::find(tool)?;
    let mut c = Command::new(bin);
    guard::scrub(&mut c);
    for (k, v) in env_for(tool, folder) {
        c.env(k, v);
    }
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    Some(c)
}

fn made(folder: &Path, tool: Tool) -> std::io::Result<()> {
    crate::os::make_private_dir(folder.parent().unwrap_or(folder))?;
    crate::os::make_private_dir(folder)?;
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
    if let Err(e) = made(&dir, tool) {
        out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error: format!("Could not make the account's folder: {e}"), removed: false });
        return;
    }
    if tool == Tool::Gemini {
        let key = api_key.unwrap_or_default();
        let saved = crate::os::private_file(&dir.join("api-key"), false).and_then(|mut f| std::io::Write::write_all(&mut f, key.trim().as_bytes()));
        let error = match saved {
            Err(e) => format!("Could not save the key: {e}"),
            Ok(()) if key.trim().is_empty() => "Give the Gemini API key.".into(),
            Ok(()) => String::new(),
        };
        report(&out, account, tool, &dir, &error).await;
        return;
    }
    let Some(mut c) = tool_command(tool, &dir) else {
        out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error: format!("{} isn't installed on this machine.", tool.name()), removed: false });
        return;
    };
    match tool {
        Tool::Claude => c.args(["auth", "login"]).stdin(Stdio::piped()),
        _ => c.args(["login", "--device-auth"]),
    };
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(e) => {
            out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error: format!("Could not start the sign-in: {e}"), removed: false });
            return;
        }
    };
    let stdin = child.stdin.take().map(|s| Arc::new(tokio::sync::Mutex::new(s)));
    waiting().lock().unwrap().insert(account, stdin);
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
    let finished = tokio::time::timeout(LOGIN_WAIT, async {
        watch.await;
        child.wait().await
    })
    .await;
    waiting().lock().unwrap().remove(&account);
    let error = match finished {
        Err(_) => "The sign-in wasn't finished in 10 minutes. Press Sign in again.",
        Ok(_) => "The sign-in didn't finish. Press Sign in again.",
    };
    report(&out, account, tool, &dir, error).await;
}

/// Hands Claude's code to its waiting sign-in. False when no sign-in waits for one.
pub async fn give_code(account: Uuid, code: &str) -> bool {
    let stdin = waiting().lock().unwrap().get(&account).cloned().flatten();
    let Some(stdin) = stdin else { return false };
    let mut s = stdin.lock().await;
    let line = format!("{}\n", code.trim());
    s.write_all(line.as_bytes()).await.is_ok() && s.flush().await.is_ok()
}

/// Signs the account out with the tool's own command; with `remove`, also deletes its folder.
pub async fn logout(home: PathBuf, out: Arc<Outbox>, account: Uuid, tool: Tool, remove: bool) {
    let dir = folder(&home, account);
    waiting().lock().unwrap().remove(&account);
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
    }
}
