//! `scraptron connect <app>`: puts Scraptron's tools (`scraptron mcp` as the person) into one of the person's
//! own agent apps, and for the apps that read skills, a Scraptron skill.
//!
//! The personal access token is kept in one owner-only file (`<SCRAPTRON_HOME>/access-token`). App configs name
//! that file (`SCRAPTRON_ACCESS_TOKEN_FILE`), never the token, and nothing puts the token on a command line.
//! Agents Scraptron runs can't read the file (`worker/guard.rs`).

use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

use anyhow::{bail, Context};
use serde_json::{json, Map, Value};

/// The skill installed with the tools (Claude Code reads `~/.claude/skills`, Codex and Gemini `~/.agents/skills`).
pub const SKILL: &str = include_str!("skills/scraptron/SKILL.md");
/// The address of this machine's Scraptron, when no other is given.
pub const DEFAULT_SERVER: &str = "http://127.0.0.1:4780";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum App {
    Claude,
    Codex,
    Gemini,
    ClaudeDesktop,
    Cursor,
    VsCode,
}

impl App {
    pub const ALL: &'static [App] = &[App::Claude, App::Codex, App::Gemini, App::ClaudeDesktop, App::Cursor, App::VsCode];

    pub fn id(self) -> &'static str {
        match self {
            App::Claude => "claude",
            App::Codex => "codex",
            App::Gemini => "gemini",
            App::ClaudeDesktop => "claude-desktop",
            App::Cursor => "cursor",
            App::VsCode => "vscode",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            App::Claude => "Claude Code",
            App::Codex => "Codex",
            App::Gemini => "Gemini CLI",
            App::ClaudeDesktop => "Claude Desktop",
            App::Cursor => "Cursor",
            App::VsCode => "VS Code",
        }
    }

    pub fn parse(s: &str) -> Option<App> {
        App::ALL.iter().copied().find(|a| a.id() == s)
    }

    /// Where its skills go under the home folder, for the apps that read them.
    fn skills_dir(self, home: &Path) -> Option<PathBuf> {
        match self {
            App::Claude => Some(home.join(".claude").join("skills")),
            App::Codex | App::Gemini => Some(home.join(".agents").join("skills")),
            App::ClaudeDesktop | App::Cursor | App::VsCode => None,
        }
    }
}

/// The environment `scraptron mcp` needs to act as the person: no secret, only where the token is.
pub fn mcp_env(token_file: &Path, server: &str) -> Vec<(String, String)> {
    let mut env = vec![("SCRAPTRON_MCP_MODE".to_string(), "person".to_string()), ("SCRAPTRON_ACCESS_TOKEN_FILE".to_string(), token_file.to_string_lossy().into_owned())];
    if server != DEFAULT_SERVER {
        env.push(("SCRAPTRON_SERVER".into(), server.into()));
    }
    env
}

/// One change `connect` makes, said before it is made.
#[derive(Debug, PartialEq)]
pub enum Change {
    /// Run the app's own command (`claude mcp add …`). `first`: a removal of an older entry, allowed to fail.
    Run { program: PathBuf, args: Vec<String>, may_fail: bool },
    /// Add `scraptron` under `key` in a JSON config file (kept as `<file>.scraptron-backup` first).
    Json { file: PathBuf, key: &'static str, entry: Value },
    /// Write the Scraptron skill.
    Skill { file: PathBuf },
}

impl Change {
    pub fn describe(&self) -> String {
        match self {
            Change::Run { program, args, .. } => format!("run: {} {}", program.display(), args.join(" ")),
            Change::Json { file, key, .. } => format!("add \"scraptron\" to {key} in {}", file.display()),
            Change::Skill { file } => format!("write the Scraptron skill to {}", file.display()),
        }
    }
}

/// Where a desktop app keeps its MCP settings, by operating system (`macos`, `linux`, `windows`).
pub fn config_file(app: App, home: &Path, os: &str, appdata: Option<&Path>) -> Option<PathBuf> {
    let support = match os {
        "macos" => home.join("Library").join("Application Support"),
        "windows" => appdata.map(Path::to_path_buf).unwrap_or_else(|| home.join("AppData").join("Roaming")),
        _ => home.join(".config"),
    };
    match app {
        App::ClaudeDesktop => Some(support.join("Claude").join("claude_desktop_config.json")),
        App::VsCode => Some(support.join("Code").join("User").join("mcp.json")),
        App::Cursor => Some(home.join(".cursor").join("mcp.json")),
        App::Claude | App::Codex | App::Gemini => None,
    }
}

/// What `connect` will do for `app`. `program`: the app's own command, for the ones set up through it.
pub fn plan(app: App, exe: &Path, env: &[(String, String)], home: &Path, os: &str, appdata: Option<&Path>, program: Option<PathBuf>) -> anyhow::Result<Vec<Change>> {
    let exe_s = exe.to_string_lossy().into_owned();
    let mut out = vec![];
    match app {
        App::Claude | App::Codex | App::Gemini => {
            let program = program.with_context(|| format!("{} isn't installed here (its command wasn't found).", app.name()))?;
            let (remove, add): (Vec<&str>, Vec<String>) = match app {
                App::Claude => (vec!["mcp", "remove", "--scope", "user", "scraptron"], {
                    let mut a: Vec<String> = ["mcp", "add", "--scope", "user", "scraptron"].map(String::from).to_vec();
                    for (k, v) in env {
                        a.extend(["-e".into(), format!("{k}={v}")]);
                    }
                    a.extend(["--".into(), exe_s.clone(), "mcp".into()]);
                    a
                }),
                App::Codex => (vec!["mcp", "remove", "scraptron"], {
                    let mut a: Vec<String> = ["mcp", "add", "scraptron"].map(String::from).to_vec();
                    for (k, v) in env {
                        a.extend(["--env".into(), format!("{k}={v}")]);
                    }
                    a.extend(["--".into(), exe_s.clone(), "mcp".into()]);
                    a
                }),
                _ => (vec!["mcp", "remove", "--scope", "user", "scraptron"], {
                    let mut a: Vec<String> = ["mcp", "add", "--scope", "user", "scraptron", &exe_s, "mcp"].map(String::from).to_vec();
                    for (k, v) in env {
                        a.extend(["-e".into(), format!("{k}={v}")]);
                    }
                    a
                }),
            };
            out.push(Change::Run { program: program.clone(), args: remove.into_iter().map(String::from).collect(), may_fail: true });
            out.push(Change::Run { program, args: add, may_fail: false });
        }
        App::ClaudeDesktop | App::Cursor | App::VsCode => {
            let file = config_file(app, home, os, appdata).context("no config file for this app")?;
            let env: Map<String, Value> = env.iter().map(|(k, v)| (k.clone(), json!(v))).collect();
            let (key, entry) = if app == App::VsCode {
                ("servers", json!({ "type": "stdio", "command": exe_s, "args": ["mcp"], "env": env }))
            } else {
                ("mcpServers", json!({ "command": exe_s, "args": ["mcp"], "env": env }))
            };
            out.push(Change::Json { file, key, entry });
        }
    }
    if let Some(dir) = app.skills_dir(home) {
        out.push(Change::Skill { file: dir.join("scraptron").join("SKILL.md") });
    }
    Ok(out)
}

/// `existing` with `scraptron` set under `key`. A file Scraptron can't read as plain JSON (comments) is refused
/// rather than rewritten.
pub fn with_server(existing: Option<&str>, key: &str, entry: &Value) -> Result<String, String> {
    let mut v = match existing.map(str::trim).filter(|t| !t.is_empty()) {
        Some(text) => serde_json::from_str::<Value>(text).ok().filter(Value::is_object).ok_or("it isn't plain JSON (comments?), so Scraptron won't rewrite it. Add the entry shown below yourself.")?,
        None => json!({}),
    };
    if !v[key].is_object() {
        v[key] = json!({});
    }
    v[key]["scraptron"] = entry.clone();
    Ok(serde_json::to_string_pretty(&v).unwrap_or_default() + "\n")
}

/// Makes the changes, saying each one. Stops at the first that fails (an older entry's removal may fail).
pub fn apply(changes: &[Change]) -> anyhow::Result<()> {
    for c in changes {
        match c {
            Change::Run { program, args, may_fail } => {
                let st = std::process::Command::new(program).args(args).stdout(std::process::Stdio::null()).stderr(if *may_fail { std::process::Stdio::null() } else { std::process::Stdio::inherit() }).status();
                match st {
                    Ok(s) if s.success() => println!("  done: {}", c.describe()),
                    _ if *may_fail => {}
                    Ok(s) => bail!("{} failed ({s})", c.describe()),
                    Err(e) => bail!("{} failed: {e}", c.describe()),
                }
            }
            Change::Json { file, key, entry } => {
                let before = std::fs::read_to_string(file).ok();
                let text = with_server(before.as_deref(), key, entry).map_err(|e| anyhow::anyhow!("{}: {e}\n{}", file.display(), serde_json::to_string_pretty(&json!({ *key: { "scraptron": entry } })).unwrap_or_default()))?;
                if let Some(b) = &before {
                    let backup = PathBuf::from(format!("{}.scraptron-backup", file.display()));
                    std::fs::write(&backup, b).with_context(|| format!("keeping a backup at {}", backup.display()))?;
                    println!("  kept the old one as {}", backup.display());
                }
                if let Some(dir) = file.parent() {
                    std::fs::create_dir_all(dir)?;
                }
                std::fs::write(file, text).with_context(|| format!("writing {}", file.display()))?;
                println!("  done: {}", c.describe());
            }
            Change::Skill { file } => {
                std::fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
                std::fs::write(file, SKILL).with_context(|| format!("writing {}", file.display()))?;
                println!("  done: {}", c.describe());
            }
        }
    }
    Ok(())
}

/// Checks a token against the server: it must act as someone.
pub fn check_token(server: &str, token: &str) -> anyhow::Result<()> {
    let r = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(10)).build().get(&format!("{}/api/projects", server.trim_end_matches('/'))).set("Authorization", &format!("Bearer {token}")).call();
    match r {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(_, r)) => bail!("Scraptron refused the token: {}", crate::mcp::status_error(r)),
        Err(e) => bail!("Couldn't reach Scraptron at {server}: {e}. Is it running?"),
    }
}

/// Reads a line from the terminal without showing it (on macOS and Linux).
fn read_hidden(prompt: &str) -> anyhow::Result<String> {
    print!("{prompt}");
    std::io::stdout().flush()?;
    let stty = |arg: &str| std::process::Command::new("stty").arg(arg).stdin(std::process::Stdio::inherit()).status();
    let hid = cfg!(unix) && stty("-echo").is_ok_and(|s| s.success());
    let mut line = String::new();
    let read = std::io::stdin().lock().read_line(&mut line);
    if hid {
        let _ = stty("echo");
        println!();
    }
    read?;
    Ok(line.trim().to_string())
}

fn ask_yes(prompt: &str) -> anyhow::Result<bool> {
    print!("{prompt} [y/N] ");
    std::io::stdout().flush()?;
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line)?;
    Ok(matches!(line.trim().to_lowercase().as_str(), "y" | "yes"))
}

/// `scraptron connect`: the token (kept, or asked for once), then the app's changes, shown and confirmed.
pub fn run(app_id: &str, server: &str, scraptron_home: &Path, yes: bool, new_token: bool) -> anyhow::Result<()> {
    let Some(app) = App::parse(app_id) else {
        bail!("Unknown app {app_id:?}. One of: {}.", App::ALL.iter().map(|a| a.id()).collect::<Vec<_>>().join(", "));
    };
    let home = crate::os::home().context("no home folder")?;
    let exe = std::env::current_exe().context("finding this program")?;
    std::fs::create_dir_all(scraptron_home)?;
    let token_file = scraptron_home.join("access-token");
    let have = std::fs::read_to_string(&token_file).ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty() && !new_token);
    match have {
        Some(t) => check_token(server, &t).context(format!("the token in {} no longer works; run again with --new-token", token_file.display()))?,
        None => {
            println!("Make an access token in Scraptron: your account menu → Security → Access tokens → Make token (\"Read and write\" lets the app add and move work).");
            let t = read_hidden("Paste it here (it isn't shown): ")?;
            if !t.starts_with(crate::routes::access_tokens::PREFIX) {
                bail!("That isn't a Scraptron access token (they start with {}).", crate::routes::access_tokens::PREFIX);
            }
            check_token(server, &t)?;
            let mut f = crate::os::private_file(&token_file, false)?;
            f.write_all(t.as_bytes())?;
            println!("Kept it in {} (only you can read it).", token_file.display());
        }
    }
    let program = match app {
        App::Claude => crate::worker::find(crate::tools::Tool::Claude),
        App::Codex => crate::worker::find(crate::tools::Tool::Codex),
        App::Gemini => crate::worker::find(crate::tools::Tool::Gemini),
        _ => None,
    };
    let os = std::env::consts::OS;
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    let changes = plan(app, &exe, &mcp_env(&token_file, server), &home, os, appdata.as_deref(), program)?;
    println!("To use Scraptron from {}, this will:", app.name());
    for c in &changes {
        println!("  - {}", c.describe());
    }
    if !yes && !ask_yes("Go ahead?")? {
        println!("Nothing changed.");
        return Ok(());
    }
    apply(&changes)?;
    println!("Done. Restart {} (or start a new session) and ask it about your Scraptron projects.", app.name());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env() -> Vec<(String, String)> {
        mcp_env(Path::new("/h/.scraptron/access-token"), DEFAULT_SERVER)
    }

    #[test]
    fn command_lines_name_the_token_file_never_a_token() {
        let exe = Path::new("/opt/scraptron");
        for app in [App::Claude, App::Codex, App::Gemini] {
            let changes = plan(app, exe, &env(), Path::new("/h"), "macos", None, Some(PathBuf::from("/bin/tool"))).unwrap();
            let Change::Run { args, may_fail: false, .. } = &changes[1] else { panic!("{changes:?}") };
            let line = args.join(" ");
            assert!(line.contains("SCRAPTRON_ACCESS_TOKEN_FILE=/h/.scraptron/access-token") && line.contains("SCRAPTRON_MCP_MODE=person"), "{line}");
            assert!(!line.contains("scr_"), "no token on a command line: {line}");
            assert!(line.contains("/opt/scraptron mcp") || line.ends_with("/opt/scraptron mcp"), "{line}");
            assert!(matches!(changes[0], Change::Run { may_fail: true, .. }), "an older entry is removed first");
        }
        let claude = plan(App::Claude, exe, &env(), Path::new("/h"), "macos", None, Some(PathBuf::from("claude"))).unwrap();
        let Change::Run { args, .. } = &claude[1] else { panic!() };
        assert_eq!(&args[..5], ["mcp", "add", "--scope", "user", "scraptron"]);
        assert_eq!(claude[2], Change::Skill { file: PathBuf::from("/h/.claude/skills/scraptron/SKILL.md") });
        let gemini = plan(App::Gemini, exe, &env(), Path::new("/h"), "linux", None, Some(PathBuf::from("gemini"))).unwrap();
        assert_eq!(gemini[2], Change::Skill { file: PathBuf::from("/h/.agents/skills/scraptron/SKILL.md") });
        assert!(plan(App::Codex, exe, &env(), Path::new("/h"), "macos", None, None).unwrap_err().to_string().contains("isn't installed"));
        assert!(!mcp_env(Path::new("/t"), "http://box:4780").iter().all(|(k, _)| k != "SCRAPTRON_SERVER"));
    }

    #[test]
    fn desktop_apps_get_an_entry_in_their_json() {
        assert_eq!(config_file(App::ClaudeDesktop, Path::new("/h"), "macos", None).unwrap(), PathBuf::from("/h/Library/Application Support/Claude/claude_desktop_config.json"));
        assert_eq!(config_file(App::VsCode, Path::new("/h"), "linux", None).unwrap(), PathBuf::from("/h/.config/Code/User/mcp.json"));
        assert_eq!(config_file(App::ClaudeDesktop, Path::new("C:/Users/a"), "windows", Some(Path::new("C:/Users/a/AppData/Roaming"))).unwrap(), PathBuf::from("C:/Users/a/AppData/Roaming/Claude/claude_desktop_config.json"));
        let vs = plan(App::VsCode, Path::new("/opt/scraptron"), &env(), Path::new("/h"), "macos", None, None).unwrap();
        let Change::Json { key, entry, .. } = &vs[0] else { panic!() };
        assert_eq!(*key, "servers");
        assert_eq!(entry["type"], "stdio");
        assert_eq!(vs.len(), 1, "no skill for VS Code");

        // Another server's entry stays; ours is added or replaced.
        let before = r#"{ "mcpServers": { "files": { "command": "fs" } }, "theme": "dark" }"#;
        let after: Value = serde_json::from_str(&with_server(Some(before), "mcpServers", &json!({ "command": "s" })).unwrap()).unwrap();
        assert_eq!(after["mcpServers"]["files"]["command"], "fs");
        assert_eq!(after["mcpServers"]["scraptron"]["command"], "s");
        assert_eq!(after["theme"], "dark");
        assert!(with_server(None, "servers", &json!({})).unwrap().contains("\"scraptron\""));
        assert!(with_server(Some("// mine\n{}"), "mcpServers", &json!({})).unwrap_err().contains("plain JSON"));
    }

    #[test]
    fn applying_keeps_a_backup_and_writes_the_skill() {
        let dir = std::env::temp_dir().join(format!("scraptron-connect-{}", uuid::Uuid::new_v4()));
        let file = dir.join("Cursor").join("mcp.json");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, r#"{"mcpServers":{}}"#).unwrap();
        let skill = dir.join("skills").join("scraptron").join("SKILL.md");
        apply(&[Change::Json { file: file.clone(), key: "mcpServers", entry: json!({ "command": "s" }) }, Change::Skill { file: skill.clone() }]).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("Cursor").join("mcp.json.scraptron-backup")).unwrap(), r#"{"mcpServers":{}}"#);
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"scraptron\""));
        assert!(std::fs::read_to_string(&skill).unwrap().starts_with("---\nname: scraptron\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
