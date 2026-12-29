// SPDX-License-Identifier: Apache-2.0
//! Gemini CLI: one headless `gemini -o stream-json` per turn, its prompt on stdin, resumed by the session's id
//! (`--session-id` on the first turn, `--resume` after). Facts this rests on: `docs/research/agent-tools-spike.md`.
//!
//! Gemini takes MCP servers only from settings files, and the only one that can be given per run is the
//! workspace's `.gemini/settings.json` (a settings file elsewhere is refused unless root owns its folder). So
//! for each turn [`Workspace`] puts Scraptron's server into that file and takes it out again afterwards. The
//! file names no secrets: the token and session come from the process environment through Gemini's `$VAR`
//! expansion of settings.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde_json::{json, Value};
use tokio::process::{Child, Command};

use crate::protocol::{AgentSpec, SessionEvent};

pub fn find_gemini() -> Option<PathBuf> {
    let home = crate::os::home().unwrap_or_default();
    let mut cands: Vec<PathBuf> = std::env::var("SCRAPTRON_GEMINI").ok().map(PathBuf::from).into_iter().collect();
    cands.extend(crate::os::program_names("gemini").into_iter().map(|n| home.join(".local/bin").join(n)));
    if cfg!(unix) {
        cands.extend(["/usr/local/bin/gemini", "/opt/homebrew/bin/gemini"].map(PathBuf::from));
    }
    crate::os::find_program("gemini", cands)
}

/// Gemini's approval mode for a Scraptron permission mode. In a headless run nobody can approve anything, so
/// what needs approval is simply not offered to the model. Full auto would need Gemini's own sandbox, which
/// can't start inside the worker's guard: until that is solved it works as Accept edits (no shell commands).
pub fn approval_mode(mode: &str) -> &'static str {
    match mode {
        "plan" => "plan",
        "acceptEdits" | "auto" => "auto_edit",
        _ => "default", // manual
    }
}

/// What an assistant (the CEO Manager, the Product Owner, the Scrum Master) may use on Gemini CLI: Scraptron's
/// tools and nothing else, like on Claude Code. Denied tools aren't even shown to the model. Given as an admin
/// policy (`--admin-policy`), which the person's own policies can't overrule.
pub const ASSISTANT_POLICY: &str = r#"# Written by Scraptron for its assistants: only Scraptron's own tools.
[[rule]]
toolName = "*"
decision = "deny"
priority = 1

[[rule]]
mcpName = "scraptron"
toolName = "*"
decision = "allow"
priority = 999
"#;

/// The command line. The prompt goes to stdin, so nothing a person typed reaches the command line.
/// `policy`: for an assistant, the file holding [`ASSISTANT_POLICY`].
pub fn args(agent: &AgentSpec, session: &str, resume: bool, policy: Option<&Path>) -> Vec<String> {
    let mode = if policy.is_some() { "default" } else { approval_mode(&agent.permission_mode) };
    let mut a: Vec<String> = vec!["--output-format".into(), "stream-json".into(), "--approval-mode".into(), mode.into()];
    if let Some(p) = policy {
        // Scraptron's server only (not the person's others), no extensions, and the policy over all of it.
        a.extend(["--admin-policy".into(), p.to_string_lossy().into_owned(), "--allowed-mcp-server-names".into(), "scraptron".into(), "-e".into(), "none".into()]);
    }
    a.extend([if resume { "--resume" } else { "--session-id" }.to_string(), session.to_string()]);
    if !agent.model.is_empty() {
        a.push(format!("--model={}", agent.model));
    }
    a
}

/// What goes to stdin. Gemini has no way to add to its system prompt without replacing it, so the agent's
/// instructions open the first turn of a chat; the conversation keeps them for the turns after.
pub fn prompt_text(agent: &AgentSpec, prompt: &str, first: bool) -> String {
    if !first {
        return prompt.to_string();
    }
    format!("<instructions>\n{}\n</instructions>\n\n{prompt}", super::claude::system_prompt(agent))
}

/// `cmd`: the program, guarded (`super::guard::command`). `server`, `token`: for Scraptron's tools, through
/// the environment (the workspace settings refer to them).
/// `env`: the person's own servers' secrets, which the workspace settings name as `$VAR`s.
#[allow(clippy::too_many_arguments)]
pub fn spawn(mut cmd: Command, agent: &AgentSpec, session: &str, resume: bool, cwd: &Path, server: &str, env: &[(String, String)], policy: Option<&Path>) -> std::io::Result<Child> {
    cmd.envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    cmd.args(args(agent, session, resume, policy))
        .current_dir(cwd)
        // The chat's folder is trusted: otherwise Gemini skips the workspace settings that carry Scraptron's tools.
        .env("GEMINI_CLI_TRUST_WORKSPACE", "true")
        .env("SCRAPTRON_SERVER", server)
        .env("SCRAPTRON_PM_TOKEN", &agent.pm_token)
        .env("SCRAPTRON_PM_SESSION", session)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::os::own_group(&mut cmd);
    cmd.spawn()
}

/// The `scraptron` entry of the workspace settings: `scraptron mcp` with the tool list of `mode` (`agent`, or an
/// assistant's), its secrets from the environment.
pub fn mcp_entry(exe: &Path, mode: &str) -> Value {
    json!({
        "command": exe.to_string_lossy(),
        "args": ["mcp"],
        "env": {
            "SCRAPTRON_MCP_MODE": mode,
            "SCRAPTRON_SERVER": "$SCRAPTRON_SERVER",
            "SCRAPTRON_PM_TOKEN": "$SCRAPTRON_PM_TOKEN",
            "SCRAPTRON_PM_SESSION": "$SCRAPTRON_PM_SESSION"
        },
        // Scraptron's own tools: the server checks who may do what, so Gemini needn't ask (nobody could answer).
        "trust": true
    })
}

/// Scraptron's server in the chat folder's `.gemini/settings.json` for one turn. [`Workspace::leave`] puts the
/// file back as it was (or removes it), unless the agent changed it meanwhile: then only Scraptron's entry goes.
#[derive(Debug)]
pub struct Workspace {
    file: PathBuf,
    /// The file before (`None`: there was none).
    before: Option<String>,
    /// What this turn wrote.
    wrote: String,
    /// The `.gemini` folder was made for this turn.
    made_dir: bool,
    /// The servers this turn put in.
    ours: Vec<String>,
}

impl Workspace {
    /// `extra`: the person's own servers (`super::mcp_servers::gemini`), beside Scraptron's. `mode`: which of
    /// Scraptron's tool lists (`mcp_entry`).
    pub fn enter(cwd: &Path, exe: &Path, extra: &serde_json::Map<String, Value>, mode: &str) -> Result<Workspace, String> {
        let mut servers = serde_json::Map::new();
        servers.insert("scraptron".into(), mcp_entry(exe, mode));
        servers.extend(extra.clone());
        Workspace::place(cwd, ".gemini", "settings.json", servers, "Gemini CLI")
    }

    /// `servers` in the `mcpServers` of `<cwd>/<dir>/<file>` for one turn, beside what the project has there.
    /// `tool`: its name, for the message when the file can't be read.
    pub fn place(cwd: &Path, dir: &str, file: &str, servers: serde_json::Map<String, Value>, tool: &str) -> Result<Workspace, String> {
        let dir_path = cwd.join(dir);
        let file_path = dir_path.join(file);
        let before = std::fs::read_to_string(&file_path).ok();
        let mut settings = match &before {
            Some(text) => serde_json::from_str::<Value>(text)
                .ok()
                .filter(Value::is_object)
                .ok_or_else(|| format!("{} isn't plain JSON (comments?), so Scraptron can't add its tools to it for {tool}. Remove the comments, or move the file.", file_path.display()))?,
            None => json!({}),
        };
        if !settings["mcpServers"].is_object() {
            settings["mcpServers"] = json!({});
        }
        let ours = servers.keys().cloned().collect();
        for (name, entry) in servers {
            settings["mcpServers"][name] = entry;
        }
        let made_dir = !dir_path.is_dir();
        std::fs::create_dir_all(&dir_path).map_err(|e| format!("Could not create {}: {e}", dir_path.display()))?;
        let wrote = serde_json::to_string_pretty(&settings).unwrap_or_default();
        crate::os::private_file(&file_path, false)
            .and_then(|mut f| std::io::Write::write_all(&mut f, wrote.as_bytes()))
            .map_err(|e| format!("Could not write {}: {e}", file_path.display()))?;
        hide_from_git(cwd, &format!("/{dir}/{file}"));
        Ok(Workspace { file: file_path, before, wrote, made_dir, ours })
    }

    pub fn leave(self) {
        let now = std::fs::read_to_string(&self.file).ok();
        let result = match (&self.before, now.as_deref() == Some(self.wrote.as_str())) {
            (Some(before), true) => std::fs::write(&self.file, before),
            (None, true) => std::fs::remove_file(&self.file),
            // Changed during the turn: keep the change, take out only Scraptron's entry.
            (_, false) => match now.and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                Some(mut v) => {
                    if let Some(servers) = v["mcpServers"].as_object_mut() {
                        for name in &self.ours {
                            servers.remove(name);
                        }
                    }
                    std::fs::write(&self.file, serde_json::to_string_pretty(&v).unwrap_or_default())
                }
                None => Ok(()),
            },
        };
        if let Err(e) = result {
            tracing::warn!("worker: could not put back {}: {e}", self.file.display());
        }
        if self.made_dir {
            // Only when empty: anything else in it is someone's.
            let _ = std::fs::remove_dir(self.file.parent().unwrap_or(Path::new("")));
        }
    }
}

/// While a turn runs the file is in the worktree: keep it out of the agent's commits. A worktree's
/// `info/exclude` is in the repository's shared git folder (Scraptron's own clone), so one line serves all.
pub(crate) fn hide_from_git(cwd: &Path, line: &str) {
    let Ok(out) = std::process::Command::new("git").args(["rev-parse", "--git-common-dir"]).current_dir(cwd).output() else { return };
    if !out.status.success() {
        return;
    }
    let common = cwd.join(String::from_utf8_lossy(&out.stdout).trim());
    let exclude = common.join("info").join("exclude");
    let have = std::fs::read_to_string(&exclude).unwrap_or_default();
    if have.lines().any(|l| l.trim() == line) {
        return;
    }
    let _ = std::fs::create_dir_all(common.join("info"));
    let sep = if have.is_empty() || have.ends_with('\n') { "" } else { "\n" };
    let _ = std::fs::write(&exclude, format!("{have}{sep}{line}\n"));
}

/// Gemini's name for one of Scraptron's tools, as Claude Code names it (`mcp__scraptron__update_plan`), so the
/// chat shows plans and questions the same way. Other names are kept.
fn tool_name(name: &str) -> String {
    for prefix in ["mcp__scraptron__", "mcp_scraptron_", "scraptron__", "scraptron."] {
        if let Some(bare) = name.strip_prefix(prefix) {
            return format!("mcp__scraptron__{bare}");
        }
    }
    match name {
        "update_plan" | "ask_user" | "list_teammates" | "ask_agent" | "remember" | "recall" | "forget" | "review_task" | "list_attachments" | "read_attachment" => format!("mcp__scraptron__{name}"),
        name if crate::mcp::MACHINE_TOOLS.contains(&name) => format!("mcp__scraptron__{name}"),
        // Gemini's own tools under the names the chat knows.
        "run_shell_command" => "Bash".into(),
        "read_file" | "read_many_files" => "Read".into(),
        "write_file" => "Write".into(),
        "replace" => "Edit".into(),
        "glob" => "Glob".into(),
        "search_file_content" | "grep" => "Grep".into(),
        "list_directory" => "LS".into(),
        "web_fetch" => "WebFetch".into(),
        "google_web_search" => "WebSearch".into(),
        other => other.to_string(),
    }
}

/// Turns one stdout line into session events. `in_text`: a text block is open.
pub fn parse_line(line: &str, in_text: &mut bool) -> Vec<SessionEvent> {
    let Ok(j) = serde_json::from_str::<Value>(line) else {
        return vec![];
    };
    let close = |in_text: &mut bool| -> Vec<SessionEvent> {
        if std::mem::take(in_text) {
            vec![SessionEvent::TextDone { text: String::new() }]
        } else {
            vec![]
        }
    };
    match j["type"].as_str() {
        Some("message") if j["role"] == "assistant" => match j["content"].as_str() {
            Some(text) if !text.is_empty() => {
                *in_text = true;
                vec![SessionEvent::TextDelta { text: text.to_string() }]
            }
            _ => vec![],
        },
        Some("tool_use") => {
            let mut out = close(in_text);
            let name = tool_name(j["tool_name"].as_str().unwrap_or("tool"));
            // Asking a teammate shows as the message it sends, not as a step.
            if name != "mcp__scraptron__ask_agent" {
                out.push(super::claude::tool_event(&name, &j["parameters"]));
            }
            out
        }
        Some("result") => {
            let mut out = close(in_text);
            let failed = j["status"].as_str().is_some_and(|s| s != "success");
            out.push(SessionEvent::Result {
                cost_usd: 0.0,
                is_error: failed,
                text: if failed { j["error"]["message"].as_str().unwrap_or("Gemini CLI stopped with an error.").to_string() } else { String::new() },
            });
            out
        }
        _ => vec![],
    }
}

/// Gemini couldn't find the chat to resume (a first answer was cut off, or its sessions were cleaned).
pub fn no_such_session(stderr: &str) -> bool {
    stderr.contains("Error resuming session") || stderr.contains("Invalid session identifier")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(mode: &str) -> AgentSpec {
        AgentSpec { name: "writer".into(), display_name: "Ana".into(), provider: "gemini".into(), instructions: "Write clearly.".into(), model: "gemini-2.5-pro".into(), permission_mode: mode.into(), kind: "agent".into(), pm_token: "tok".into(), git_access: false, local: String::new() , mcp: Vec::new(), skills: Vec::new(), account: None, simulators: false, guest: false }
    }

    #[test]
    fn assistants_are_held_to_scraptrons_tools() {
        let mut m = agent("auto");
        m.kind = "manager".into();
        let a = args(&m, "s", false, Some(Path::new("/h/policies/gemini-assistant.toml")));
        assert!(a.windows(2).any(|w| w == ["--approval-mode", "default"]), "never auto_edit: {a:?}");
        assert!(a.windows(2).any(|w| w == ["--admin-policy", "/h/policies/gemini-assistant.toml"]), "{a:?}");
        assert!(a.windows(2).any(|w| w == ["--allowed-mcp-server-names", "scraptron"]), "{a:?}");
        assert!(a.windows(2).any(|w| w == ["-e", "none"]), "{a:?}");
        assert!(ASSISTANT_POLICY.contains("toolName = \"*\"\ndecision = \"deny\""));
        assert!(ASSISTANT_POLICY.contains("mcpName = \"scraptron\""));
        assert_eq!(mcp_entry(Path::new("/x/scraptron"), "")["env"]["SCRAPTRON_MCP_MODE"], "");
    }

    #[test]
    fn command_line_has_no_prompt_and_maps_modes() {
        let a = args(&agent("acceptEdits"), "11111111-2222-4333-8444-555555555555", false, None);
        assert_eq!(a, ["--output-format", "stream-json", "--approval-mode", "auto_edit", "--session-id", "11111111-2222-4333-8444-555555555555", "--model=gemini-2.5-pro"]);
        assert!(args(&agent("plan"), "s", true, None).windows(2).any(|w| w == ["--resume", "s"]));
        assert_eq!(approval_mode("manual"), "default");
        assert_eq!(approval_mode("auto"), "auto_edit", "no yolo");
        assert_eq!(approval_mode("bypassPermissions"), "default");
        let first = prompt_text(&agent("plan"), "Hello", true);
        assert!(first.starts_with("<instructions>\n") && first.contains("Write clearly.") && first.ends_with("</instructions>\n\nHello"));
        assert_eq!(prompt_text(&agent("plan"), "Hello", false), "Hello");
    }

    #[test]
    fn events_become_chat_events() {
        let mut open = false;
        let mut all = vec![];
        for l in [
            r#"{"type":"init","session_id":"s","model":"gemini-2.5-pro"}"#,
            r#"{"type":"message","role":"user","content":"hi"}"#,
            r#"{"type":"message","role":"assistant","content":"Let me ","delta":true}"#,
            r#"{"type":"message","role":"assistant","content":"look.","delta":true}"#,
            r#"{"type":"tool_use","tool_name":"run_shell_command","tool_id":"1","parameters":{"command":"ls -la"}}"#,
            r#"{"type":"tool_result","tool_id":"1","status":"success","output":"x"}"#,
            r#"{"type":"tool_use","tool_name":"update_plan","tool_id":"2","parameters":{"todos":[{"content":"Read","status":"in_progress"}]}}"#,
            r#"{"type":"tool_use","tool_name":"mcp_scraptron_ask_agent","tool_id":"3","parameters":{"to":"x"}}"#,
            r#"{"type":"message","role":"assistant","content":"Done.","delta":true}"#,
            r#"{"type":"result","status":"success","stats":{}}"#,
            "not json",
        ] {
            all.extend(parse_line(l, &mut open));
        }
        let kinds: Vec<String> = all.iter().map(|e| serde_json::to_value(e).unwrap()["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["text_delta", "text_delta", "text_done", "tool", "todos", "text_delta", "text_done", "result"]);
        match &all[3] {
            SessionEvent::Tool { summary, .. } => assert_eq!(summary, "Bash · ls -la"),
            e => panic!("{e:?}"),
        }
        let failed = parse_line(r#"{"type":"result","status":"error","error":{"type":"API","message":"Quota exceeded"}}"#, &mut false);
        assert!(matches!(&failed[0], SessionEvent::Result { is_error: true, text, .. } if text == "Quota exceeded"));
    }

    #[test]
    fn the_workspace_settings_carry_the_tools_for_one_turn() {
        let dir = std::env::temp_dir().join(format!("scraptron-gemini-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = Path::new("/opt/scraptron/scraptron");
        let file = dir.join(".gemini/settings.json");

        // None before: made, then gone with its folder.
        let w = Workspace::enter(&dir, exe, &serde_json::Map::new(), "agent").unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["scraptron"]["env"]["SCRAPTRON_PM_TOKEN"], "$SCRAPTRON_PM_TOKEN", "no secret in the file");
        assert_eq!(v["mcpServers"]["scraptron"]["trust"], true);
        w.leave();
        assert!(!dir.join(".gemini").exists());

        // The project's own: kept, and put back byte for byte.
        std::fs::create_dir_all(dir.join(".gemini")).unwrap();
        let own = "{\n  \"mcpServers\": { \"db\": { \"command\": \"db-mcp\" } },\n  \"model\": { \"name\": \"x\" }\n}\n";
        std::fs::write(&file, own).unwrap();
        let w = Workspace::enter(&dir, exe, &serde_json::Map::new(), "agent").unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["db"]["command"], "db-mcp");
        assert!(v["mcpServers"]["scraptron"].is_object());
        w.leave();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), own);

        // Changed by the agent meanwhile: its change stays, Scraptron's entry goes.
        let w = Workspace::enter(&dir, exe, &serde_json::Map::new(), "agent").unwrap();
        let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        v["theme"] = json!("dark");
        std::fs::write(&file, v.to_string()).unwrap();
        w.leave();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["theme"], "dark");
        assert!(v["mcpServers"].get("scraptron").is_none());

        // With comments it can't be read: said, and left alone.
        std::fs::write(&file, "// mine\n{}").unwrap();
        assert!(Workspace::enter(&dir, exe, &serde_json::Map::new(), "agent").unwrap_err().contains("comments"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "// mine\n{}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn scraptron_tools_keep_their_chat_names() {
        assert_eq!(tool_name("update_plan"), "mcp__scraptron__update_plan");
        assert_eq!(tool_name("mcp_scraptron_ask_user"), "mcp__scraptron__ask_user");
        assert_eq!(tool_name("write_file"), "Write");
        assert_eq!(tool_name("other_server__x"), "other_server__x");
        assert!(no_such_session("Error resuming session: Invalid session identifier \"x\""));
    }
}
