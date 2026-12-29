// SPDX-License-Identifier: Apache-2.0
//! Antigravity CLI (`agy`, Google's successor to Gemini CLI for Google sign-in): one headless run per turn, its
//! prompt on stdin as one stream-json message, resumed by the conversation id it gave on the first turn
//! (`--conversation`). Facts from antigravity.google/docs (cli/headless, cli/reference, mcp, permissions, rules).
//!
//! It takes MCP servers only from config files: per run, the workspace's `.agents/mcp_config.json`, which
//! [`super::gemini::Workspace`] fills for the turn and puts back after it. That file has no variables, so the
//! chat's own token is written in it for the turn (owner-only, hidden from git, gone after). MCP calls ask for
//! approval unless an allow rule covers them, and a headless run quietly refuses what would ask, so
//! [`allow_scraptron`] keeps `mcp(scraptron/*)` in its settings' allow list.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde_json::{json, Value};
use tokio::process::{Child, Command};

use crate::protocol::{AgentSpec, McpServerSpec, SessionEvent};

pub fn find_antigravity() -> Option<PathBuf> {
    let home = crate::os::home().unwrap_or_default();
    let mut cands: Vec<PathBuf> = std::env::var("SCRAPTRON_ANTIGRAVITY").ok().map(PathBuf::from).into_iter().collect();
    cands.extend(crate::os::program_names("agy").into_iter().map(|n| home.join(".local/bin").join(n)));
    if cfg!(windows) {
        cands.extend(crate::os::program_names("agy").into_iter().map(|n| home.join("AppData/Local/agy/bin").join(n)));
    }
    if cfg!(unix) {
        cands.extend(["/usr/local/bin/agy", "/opt/homebrew/bin/agy"].map(PathBuf::from));
    }
    crate::os::find_program("agy", cands)
}

/// Antigravity's mode for a Scraptron permission mode. Nobody can approve anything in a headless run, so what
/// would ask is refused. Its `auto` needs its own sandbox, which can't start inside the worker's guard: full auto
/// runs as Accept edits with commands allowed ([`settings`]). Empty: its default mode, which asks for edits too.
pub fn mode(permission: &str) -> &'static str {
    match permission {
        "plan" => "plan",
        "acceptEdits" | "auto" => "accept-edits",
        _ => "", // manual
    }
}

/// Settings for this run only (`--settings`, never saved): in Auto, every command is allowed, as Claude Code's and
/// Codex's Auto run commands. Without it a headless run refuses its first command and ends the turn with no reply.
/// With the agent's **Git and GitHub** on (and the machine's share allowing it), `git` and `gh` run in every
/// mode, as Claude Code's `Bash(git:*)` / `Bash(gh:*)` do. Scraptron's own tools are allowed in every mode, and
/// so are those of the person's own servers that go with the chat (`super::mcp_servers::antigravity`).
pub fn settings(permission: &str, git: bool, servers: &[McpServerSpec]) -> String {
    let theirs: Vec<String> = super::mcp_servers::antigravity(servers, permission).0.keys().map(|name| format!("mcp({name}/*)")).collect();
    let mut allow = vec![ALLOW_SCRAPTRON];
    allow.extend(theirs.iter().map(String::as_str));
    // A browser server's calls name addresses, which Antigravity asks about on their own.
    if !theirs.is_empty() {
        allow.push(ALLOW_ADDRESSES);
    }
    if permission == "auto" {
        allow.push(ALLOW_COMMANDS);
    } else if git {
        allow.extend(ALLOW_GIT);
    }
    json!({ "permissions": { "allow": allow } }).to_string()
}

/// The allow rule for every shell command (Auto only).
const ALLOW_COMMANDS: &str = "command(*)";

/// The allow rule for opening addresses, when the person's own servers go along (Accept edits and Auto).
const ALLOW_ADDRESSES: &str = "execute_url(*)";

/// The allow rules for git and the GitHub CLI (git access on).
const ALLOW_GIT: [&str; 2] = ["command(git)", "command(gh)"];

/// What the agent is told about shell commands outside Auto: Antigravity's headless run ends the turn at the
/// first command it may not run, so an agent that tries one loses all the work of that turn.
pub fn commands_note(permission: &str, git: bool) -> &'static str {
    match (permission, git) {
        ("auto", _) => "",
        (_, true) => "Shell commands other than `git` and `gh` are refused in this chat, and a refused command ends your turn at once, with nothing done. Don't run them (no builds, tests, installs or linters): change files with your file tools only, and say which commands the person should run.",
        (_, false) => "Shell commands are refused in this chat, and a refused command ends your turn at once, with nothing done. Don't run any (no git, builds, tests, installs or linters): change files with your file tools only, and say which commands the person should run.",
    }
}

/// What the agent is told about the person's servers that didn't come with it, so it can say so instead of
/// looking for them.
fn servers_note(agent: &AgentSpec) -> String {
    let left = super::mcp_servers::antigravity(&agent.mcp, &agent.permission_mode).1;
    if left.is_empty() {
        return String::new();
    }
    format!("These MCP servers are not available in this chat: {}. On Antigravity CLI a server comes along only when it needs no key and you work in Accept edits or Auto. If the work needs one, say so.", left.join(", "))
}

/// The command line. The prompt goes to stdin, so nothing a person typed reaches the command line. The mode is
/// always given: unset, a headless run would pick `auto`.
pub fn args(agent: &AgentSpec, conversation: Option<&str>) -> Vec<String> {
    let mut a: Vec<String> = vec!["--input-format".into(), "stream-json".into(), "--output-format".into(), "stream-json".into(), format!("--mode={}", mode(&agent.permission_mode)), format!("--settings={}", settings(&agent.permission_mode, agent.git_access, &agent.mcp))];
    if let Some(c) = conversation.filter(|c| valid_id(c)) {
        a.push(format!("--conversation={c}"));
    }
    if !agent.model.is_empty() {
        a.push(format!("--model={}", agent.model));
    }
    a
}

/// A conversation id as Antigravity gives them (a UUID): read from a file an agent could have written, so
/// nothing else reaches the command line.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') && !id.starts_with('-')
}

/// What goes to stdin: one user message, then the end of input (the run ends after this turn). Antigravity has no
/// way to add to its system prompt, so the agent's instructions open the first turn of a chat.
pub fn stdin_line(agent: &AgentSpec, prompt: &str, first: bool) -> String {
    let text = if first {
        let note = commands_note(&agent.permission_mode, agent.git_access);
        let note: String = [note.to_string(), servers_note(agent)].iter().filter(|n| !n.is_empty()).map(|n| format!("\n\n{n}")).collect();
        format!("<instructions>\n{}{note}\n</instructions>\n\n{prompt}", super::claude::system_prompt(agent))
    } else {
        prompt.to_string()
    };
    format!("{}\n", json!({ "event": "user", "message": { "content": text } }))
}

/// `cmd`: the program, guarded (`super::guard::command`).
pub fn spawn(mut cmd: Command, agent: &AgentSpec, conversation: Option<&str>, cwd: &Path) -> std::io::Result<Child> {
    cmd.args(args(agent, conversation))
        .current_dir(cwd)
        // Its terminal progress bar: never wanted in a pipe.
        .env("AGY_CLI_OSC94", "off")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::os::own_group(&mut cmd);
    cmd.spawn()
}

/// The `scraptron` entry of `.agents/mcp_config.json`: `scraptron mcp` with the agents' tool list, for this
/// chat. Antigravity expands no variables in it, so the values are written as they are.
pub fn mcp_entry(exe: &Path, server: &str, token: &str, session: &str) -> Value {
    json!({
        "command": exe.to_string_lossy(),
        "args": ["mcp"],
        "env": {
            "SCRAPTRON_MCP_MODE": "agent",
            "SCRAPTRON_SERVER": server,
            "SCRAPTRON_PM_TOKEN": token,
            "SCRAPTRON_PM_SESSION": session
        }
    })
}

/// The allow rule for Scraptron's own tools: the server checks who may do what, so Antigravity needn't ask
/// (nobody could answer, and a headless run would refuse them).
pub const ALLOW_SCRAPTRON: &str = "mcp(scraptron/*)";

/// Antigravity's settings file: `~/.gemini/antigravity-cli/settings.json` (`SCRAPTRON_ANTIGRAVITY_SETTINGS`
/// names another, for tests that must not touch the person's own).
pub fn settings_file(home: &Path) -> PathBuf {
    match std::env::var_os("SCRAPTRON_ANTIGRAVITY_SETTINGS").map(PathBuf::from).filter(|p| p.is_absolute()) {
        Some(p) => p,
        None => home.join(".gemini").join("antigravity-cli").join("settings.json"),
    }
}

/// Keeps [`ALLOW_SCRAPTRON`] in the `permissions.allow` of Antigravity's settings, and changes nothing else in
/// them. A deny or ask rule the person wrote still wins (Antigravity's order). Unreadable settings (not JSON)
/// are left alone, and the chat is told why.
pub fn allow_scraptron(file: &Path) -> Result<(), String> {
    let before = std::fs::read_to_string(file).ok();
    let mut settings = match &before {
        Some(text) => serde_json::from_str::<Value>(text)
            .ok()
            .filter(Value::is_object)
            .ok_or_else(|| format!("{} isn't plain JSON, so Scraptron can't allow its tools there for Antigravity CLI. Fix the file, or add \"{ALLOW_SCRAPTRON}\" to permissions.allow yourself.", file.display()))?,
        None => json!({}),
    };
    if !settings["permissions"].is_object() {
        settings["permissions"] = json!({});
    }
    if !settings["permissions"]["allow"].is_array() {
        settings["permissions"]["allow"] = json!([]);
    }
    let allow = settings["permissions"]["allow"].as_array_mut().expect("an array");
    if allow.iter().any(|r| r == ALLOW_SCRAPTRON) {
        return Ok(());
    }
    allow.push(json!(ALLOW_SCRAPTRON));
    if let Some(dir) = file.parent() {
        crate::os::make_private_dir(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(&settings).unwrap_or_default();
    crate::os::private_file(file, false).and_then(|mut f| std::io::Write::write_all(&mut f, format!("{text}\n").as_bytes())).map_err(|e| format!("Could not write {}: {e}", file.display()))
}

/// Antigravity's name for one of its tools, or for one of Scraptron's, as Claude Code names it, so the chat shows
/// plans, questions and steps the same way. Other names are kept.
fn tool_name(name: &str) -> String {
    for prefix in ["mcp__scraptron__", "mcp_scraptron_", "scraptron__", "scraptron/", "scraptron."] {
        if let Some(bare) = name.strip_prefix(prefix) {
            return format!("mcp__scraptron__{bare}");
        }
    }
    match name {
        "update_plan" | "ask_user" | "list_teammates" | "ask_agent" | "remember" | "recall" | "forget" | "review_task" | "list_attachments" | "read_attachment" => format!("mcp__scraptron__{name}"),
        name if crate::mcp::MACHINE_TOOLS.contains(&name) => format!("mcp__scraptron__{name}"),
        "run_command" => "Bash".into(),
        "read_file" | "view_file" => "Read".into(),
        "write_file" | "write_to_file" => "Write".into(),
        "replace_file_content" | "multi_replace_file_content" | "edit_file" => "Edit".into(),
        "find_by_name" | "glob" => "Glob".into(),
        "grep_search" | "grep" => "Grep".into(),
        "list_dir" | "list_directory" => "LS".into(),
        "read_url_content" | "read_url" => "WebFetch".into(),
        "search_web" => "WebSearch".into(),
        other => other.to_string(),
    }
}

/// Antigravity calls every MCP tool through its own `call_mcp_tool`, with the server, the tool and its arguments
/// as the input (`{"ServerName":"scraptron","ToolName":"update_plan","Arguments":{…}}`). The name and input of the
/// tool really called, so a plan shows as a plan and a question as a question. Other tools are kept as they are.
fn unwrap_mcp(raw: &str, input: Value) -> (String, Value) {
    let server = input["ServerName"].as_str().or(input["server_name"].as_str());
    let tool = input["ToolName"].as_str().or(input["tool_name"].as_str());
    match (raw, server, tool) {
        ("call_mcp_tool", Some(server), Some(tool)) => {
            let name = if server == "scraptron" { tool_name(&format!("scraptron/{tool}")) } else { format!("mcp__{server}__{tool}") };
            let args = match input.get("Arguments").or(input.get("arguments")) {
                Some(Value::String(t)) => serde_json::from_str(t).unwrap_or(Value::Null),
                Some(v) => v.clone(),
                None => Value::Null,
            };
            (name, args)
        }
        _ => (tool_name(raw), input),
    }
}

/// A read of the tool descriptions Antigravity keeps under `.gemini/antigravity-cli/mcp/`.
fn reads_own_tools(name: &str, input: &Value) -> bool {
    let path = input["Path"].as_str().or(input["path"].as_str()).or(input["AbsolutePath"].as_str()).or(input["file_path"].as_str()).unwrap_or("");
    name == "Read" && path.replace('\\', "/").contains(".gemini/antigravity-cli/mcp/")
}

/// What one run has shown so far: the conversation it is in, and its steps.
#[derive(Default)]
pub struct Reader {
    /// From the run's first event: what the next turn resumes.
    pub conversation: Option<String>,
    /// A text block is open in the chat.
    in_text: bool,
    /// The text each step has shown so far, from its pieces.
    streamed: std::collections::HashMap<u64, String>,
    /// Some reply text reached the chat this turn.
    said: bool,
    /// Tool steps already shown.
    shown: std::collections::HashSet<u64>,
}

impl Reader {
    /// Some reply text reached the chat this turn.
    pub fn said(&self) -> bool {
        self.said
    }

    fn close(&mut self) -> Vec<SessionEvent> {
        if std::mem::take(&mut self.in_text) {
            vec![SessionEvent::TextDone { text: String::new() }]
        } else {
            vec![]
        }
    }

    /// Turns one stdout line (one stream-json event) into session events.
    pub fn line(&mut self, line: &str) -> Vec<SessionEvent> {
        let Ok(j) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        if let Some(c) = j["conversation_id"].as_str().or(j["step_update"]["conversation_id"].as_str()).or(j["result"]["conversation_id"].as_str()) {
            if self.conversation.is_none() && valid_id(c) {
                self.conversation = Some(c.to_string());
            }
        }
        match j["event"].as_str() {
            Some("step_update") => self.step(&j["step_update"]),
            Some("result") => {
                let r = &j["result"];
                let mut out = self.close();
                let failed = r["status"].as_str().is_some_and(|s| s != "SUCCESS");
                // Its whole answer, when none of it came as steps: the chat still gets the reply.
                let response = r["response"].as_str().unwrap_or("").trim();
                if !failed && !self.said && !response.is_empty() {
                    self.said = true;
                    out.push(SessionEvent::TextDelta { text: response.to_string() });
                    out.push(SessionEvent::TextDone { text: String::new() });
                }
                let why = r["error"].as_str().or(r["error"]["message"].as_str()).filter(|e| !e.is_empty());
                out.push(SessionEvent::Result {
                    cost_usd: 0.0,
                    is_error: failed,
                    text: if failed { why.map(str::to_string).unwrap_or_else(|| format!("Antigravity CLI stopped ({}).", r["status"].as_str().unwrap_or("no status"))) } else { String::new() },
                });
                out
            }
            _ => vec![],
        }
    }

    fn step(&mut self, s: &Value) -> Vec<SessionEvent> {
        let index = s["step_index"].as_u64().unwrap_or(u64::MAX);
        let done = s["state"] == "DONE";
        match s["step_type"].as_str() {
            Some("agent_response") => {
                let piece = s["text_delta"].as_str().unwrap_or("");
                let so_far = self.streamed.entry(index).or_default();
                // Pieces while it streams. The last update brings the last piece (agy 1.5), or the whole text again
                // (earlier): only what wasn't shown yet goes on.
                let text = if done && !so_far.is_empty() && piece.starts_with(so_far.as_str()) { &piece[so_far.len()..] } else { piece };
                if text.is_empty() {
                    return vec![];
                }
                so_far.push_str(text);
                let text = text.to_string();
                self.in_text = true;
                self.said = true;
                vec![SessionEvent::TextDelta { text }]
            }
            Some("tool") if !self.shown.contains(&index) => {
                let info = &s["tool_info"];
                let raw = info["name"].as_str().or(s["tool_name"].as_str()).unwrap_or("tool");
                // Shown once, as soon as its input is known.
                if info["parameters"].is_null() && !done {
                    return vec![];
                }
                self.shown.insert(index);
                let input = match &info["parameters"] {
                    Value::String(t) => serde_json::from_str(t).unwrap_or(Value::Null),
                    v => v.clone(),
                };
                let (name, input) = unwrap_mcp(raw, input);
                // It reads its copy of an MCP tool's description before calling it: not a step of the work.
                if reads_own_tools(&name, &input) {
                    return vec![];
                }
                let mut out = self.close();
                // Asking a teammate shows as the message it sends, not as a step.
                if name != "mcp__scraptron__ask_agent" {
                    out.push(super::claude::tool_event(&name, &input));
                }
                out
            }
            _ => vec![],
        }
    }
}

/// Antigravity couldn't find the conversation to resume (a first answer was cut off, or it was cleaned).
pub fn no_such_conversation(text: &str) -> bool {
    let t = text.to_ascii_lowercase();
    t.contains("conversation") && (t.contains("not found") || t.contains("no conversation") || t.contains("does not exist") || t.contains("unknown") || t.contains("invalid"))
}

/// Where a chat's conversation id is kept between turns: `<home>/antigravity-conversations/<session>` (a secret
/// folder to agents, like Codex's threads: another chat's id would resume its conversation).
pub fn conversation_file(home: &Path, session: &str) -> PathBuf {
    home.join("antigravity-conversations").join(session)
}

/// The models `agy models` prints: the first word of each line that looks like a model slug
/// (`gemini-4-neon-xhigh   Gemini 4 Neon (XHigh)`). Bullets and headings are skipped.
pub fn parse_models(out: &str) -> Vec<String> {
    out.lines()
        .filter_map(|l| l.trim().trim_start_matches(['-', '*', '•']).split_whitespace().next())
        .filter(|w| w.contains('-') && w.chars().next().is_some_and(|c| c.is_ascii_lowercase()) && w.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '.' | '_')))
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(mode: &str) -> AgentSpec {
        AgentSpec { name: "writer".into(), display_name: "Ana".into(), provider: "antigravity".into(), instructions: "Write clearly.".into(), model: "gemini-4-neon-high".into(), permission_mode: mode.into(), kind: "agent".into(), pm_token: "tok".into(), git_access: false, local: String::new(), mcp: Vec::new(), skills: Vec::new(), account: None, simulators: false, guest: false }
    }

    #[test]
    fn command_line_has_no_prompt_and_maps_modes() {
        let a = args(&agent("acceptEdits"), None);
        let only_tools = format!("--settings={}", json!({ "permissions": { "allow": [ALLOW_SCRAPTRON] } }));
        assert_eq!(a, ["--input-format", "stream-json", "--output-format", "stream-json", "--mode=accept-edits", &only_tools, "--model=gemini-4-neon-high"]);
        let auto: Value = serde_json::from_str(&settings("auto", false, &[])).unwrap();
        assert_eq!(auto["permissions"]["allow"], json!([ALLOW_SCRAPTRON, "command(*)"]), "Auto runs commands");
        let auto_git: Value = serde_json::from_str(&settings("auto", true, &[])).unwrap();
        assert_eq!(auto_git, auto, "Auto already runs git");
        for m in ["acceptEdits", "plan", "manual", "bypassPermissions"] {
            assert!(!settings(m, false, &[]).contains("command("), "{m}: no commands");
            let git: Value = serde_json::from_str(&settings(m, true, &[])).unwrap();
            assert_eq!(git["permissions"]["allow"], json!([ALLOW_SCRAPTRON, "command(git)", "command(gh)"]), "{m} with git access: git and gh only");
        }
        // Outside Auto the agent is told not to run commands, which would end its turn with nothing done.
        assert!(commands_note("auto", false).is_empty());
        assert!(commands_note("acceptEdits", false).contains("Don't run any (no git"));
        assert!(commands_note("plan", true).contains("other than `git` and `gh`"));
        let told: Value = serde_json::from_str(stdin_line(&agent("acceptEdits"), "Hi", true).trim()).unwrap();
        assert!(told["message"]["content"].as_str().unwrap().contains("Shell commands are refused"));
        let later: Value = serde_json::from_str(stdin_line(&agent("acceptEdits"), "Hi", false).trim()).unwrap();
        assert_eq!(later["message"]["content"], "Hi", "said once, in the first turn");
        let id = "0b5c9a3e-1d2f-4a6b-8c7d-9e0f1a2b3c4d";
        assert!(args(&agent("plan"), Some(id)).contains(&format!("--conversation={id}")));
        assert!(!args(&agent("plan"), Some("--evil")).iter().any(|x| x.contains("evil")), "only ids go on the command line");
        assert_eq!(mode("manual"), "", "its default: asks, so refused headless");
        assert_eq!(mode("auto"), "accept-edits", "never its own auto");
        assert_eq!(mode("bypassPermissions"), "");
        assert!(args(&agent("manual"), None).contains(&"--mode=".to_string()), "always pinned");
        let first: Value = serde_json::from_str(stdin_line(&agent("plan"), "Hello", true).trim()).unwrap();
        assert_eq!(first["event"], "user");
        let text = first["message"]["content"].as_str().unwrap();
        assert!(text.starts_with("<instructions>\n") && text.contains("Write clearly.") && text.ends_with("</instructions>\n\nHello"));
        let next: Value = serde_json::from_str(stdin_line(&agent("plan"), "Hi \"there\"\nok", false).trim()).unwrap();
        assert_eq!(next["message"]["content"], "Hi \"there\"\nok");
        assert!(stdin_line(&agent("plan"), "a\nb", false).ends_with("}\n") && stdin_line(&agent("plan"), "a\nb", false).lines().count() == 1, "one line");
    }

    #[test]
    fn events_become_chat_events() {
        let mut r = Reader::default();
        let mut all = vec![];
        for l in [
            r#"{"event":"init","conversation_id":"0b5c9a3e-1d2f-4a6b-8c7d-9e0f1a2b3c4d","init":{"cwd":"/w","tools":["run_command"],"permission_mode":"request-review"}}"#,
            r#"{"event":"step_update","step_update":{"step_index":0,"state":"DONE","step_type":"user_input","text_delta":"hi"}}"#,
            r#"{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Let me "}}"#,
            r#"{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"look."}}"#,
            r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"Let me look."}}"#,
            r#"{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"run_command"}}"#,
            r#"{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"command":"ls -la"},"output":"x"}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"ACTIVE","step_type":"tool","tool_info":{"name":"scraptron/update_plan","parameters":{"todos":[{"content":"Read","status":"in_progress"}]}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"tool","tool_info":{"name":"scraptron/update_plan","parameters":{"todos":[{"content":"Read","status":"in_progress"}]}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":4,"state":"DONE","step_type":"tool","tool_info":{"name":"mcp_scraptron_ask_agent","parameters":{"to":"x"}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":5,"state":"DONE","step_type":"agent_response","text_delta":"Done."}}"#,
            r#"{"event":"result","result":{"conversation_id":"0b5c9a3e-1d2f-4a6b-8c7d-9e0f1a2b3c4d","status":"SUCCESS","response":"Done.","num_turns":1}}"#,
            "not json",
        ] {
            all.extend(r.line(l));
        }
        assert_eq!(r.conversation.as_deref(), Some("0b5c9a3e-1d2f-4a6b-8c7d-9e0f1a2b3c4d"));
        let kinds: Vec<String> = all.iter().map(|e| serde_json::to_value(e).unwrap()["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["text_delta", "text_delta", "text_done", "tool", "todos", "text_delta", "text_done", "result"]);
        match &all[3] {
            SessionEvent::Tool { summary, .. } => assert_eq!(summary, "Bash · ls -la"),
            e => panic!("{e:?}"),
        }
        let failed = Reader::default().line(r#"{"event":"result","result":{"status":"ERROR","error":"Quota exceeded"}}"#);
        assert!(matches!(&failed[0], SessionEvent::Result { is_error: true, text, .. } if text == "Quota exceeded"));
        let failed = Reader::default().line(r#"{"event":"result","result":{"status":"CANCELED"}}"#);
        assert!(matches!(&failed[0], SessionEvent::Result { is_error: true, text, .. } if text.contains("CANCELED")));
    }

    /// As a real `agy` run wrote them: the last update of a streamed answer brings its last piece, and the result
    /// repeats the whole answer.
    #[test]
    fn the_last_piece_of_an_answer_is_kept() {
        let mut r = Reader::default();
        let mut text = String::new();
        for l in [
            r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","usage":{"output_tokens":128}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"ACTIVE","step_type":"agent_response","text_delta":"calc.py defines "}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"ACTIVE","step_type":"agent_response","text_delta":"a single function "}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"agent_response","text_delta":"`add(a, b)`.\n"}}"#,
            r#"{"event":"result","result":{"status":"SUCCESS","response":"calc.py defines a single function `add(a, b)`.\n"}}"#,
        ] {
            for e in r.line(l) {
                if let SessionEvent::TextDelta { text: t } = e {
                    text.push_str(&t);
                }
            }
        }
        assert_eq!(text, "calc.py defines a single function `add(a, b)`.\n", "whole, and once");
        // No steps with text at all: the result's answer is the reply.
        let only = Reader::default().line(r#"{"event":"result","result":{"status":"SUCCESS","response":"All done."}}"#);
        assert!(matches!(&only[0], SessionEvent::TextDelta { text } if text == "All done."), "{only:?}");
        assert!(matches!(only.last(), Some(SessionEvent::Result { is_error: false, .. })));
    }

    /// Lines as a real `agy` 1.5.29 run wrote them: every MCP call is `call_mcp_tool`, its input a JSON string, and
    /// it first reads its copy of the tool's description.
    #[test]
    fn mcp_calls_show_as_the_tool_called() {
        let mut r = Reader::default();
        let mut all = vec![];
        for l in [
            r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_info":{"name":"view_file","parameters":"{\"Path\":\"/Users/a/.gemini/antigravity-cli/mcp/scraptron/update_plan.json\"}"}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"tool","tool_info":{"name":"call_mcp_tool","parameters":"{\"Arguments\":{\"todos\":[{\"activeForm\":\"Saying hello\",\"content\":\"Say hello\",\"status\":\"completed\"}]},\"ServerName\":\"scraptron\",\"ToolName\":\"update_plan\"}"}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"tool","tool_info":{"name":"call_mcp_tool","parameters":{"Arguments":{"questions":[{"question":"DB?","options":[{"label":"Postgres"}]}]},"ServerName":"scraptron","ToolName":"ask_user"}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":4,"state":"DONE","step_type":"tool","tool_info":{"name":"call_mcp_tool","parameters":{"Arguments":{"to":"ana","message":"hi"},"ServerName":"scraptron","ToolName":"ask_agent"}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":5,"state":"DONE","step_type":"tool","tool_info":{"name":"call_mcp_tool","parameters":{"Arguments":{"q":"x"},"ServerName":"github","ToolName":"search_issues"}}}}"#,
            r#"{"event":"step_update","step_update":{"step_index":6,"state":"DONE","step_type":"tool","tool_info":{"name":"view_file","parameters":{"Path":"/w/README.md"}}}}"#,
        ] {
            all.extend(r.line(l));
        }
        let kinds: Vec<String> = all.iter().map(|e| serde_json::to_value(e).unwrap()["kind"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["todos", "question", "tool", "tool"], "its own tool files hidden, ask_agent shown as the message");
        assert!(matches!(&all[0], SessionEvent::Todos { items } if items[0]["content"] == "Say hello"));
        assert!(matches!(&all[1], SessionEvent::Question { questions } if questions[0]["options"][0]["label"] == "Postgres"));
        let tool = serde_json::to_value(&all[2]).unwrap();
        assert!(tool.to_string().contains("search_issues"), "another server's tool keeps its name: {tool}");
        assert!(!tool.to_string().contains("call_mcp_tool"));
    }

    #[test]
    fn scraptrons_tools_are_allowed_and_nothing_else_changes() {
        let dir = std::env::temp_dir().join(format!("scraptron-agy-{}", uuid::Uuid::new_v4()));
        let file = dir.join(".gemini/antigravity-cli/settings.json");
        // None yet: made with the rule only.
        allow_scraptron(&file).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v, json!({ "permissions": { "allow": [ALLOW_SCRAPTRON] } }));
        // The person's own: kept, the rule added once.
        std::fs::write(&file, r#"{"model":"x","permissions":{"allow":["command(git)"],"deny":["mcp(scraptron/forget)"]}}"#).unwrap();
        allow_scraptron(&file).unwrap();
        allow_scraptron(&file).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["model"], "x");
        assert_eq!(v["permissions"]["allow"], json!(["command(git)", ALLOW_SCRAPTRON]));
        assert_eq!(v["permissions"]["deny"], json!(["mcp(scraptron/forget)"]), "a deny of theirs stays and wins");
        // Not JSON: said, and left alone.
        std::fs::write(&file, "// mine\n{}").unwrap();
        assert!(allow_scraptron(&file).unwrap_err().contains("isn't plain JSON"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "// mine\n{}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_persons_servers_are_allowed_when_they_go_along() {
        let mut a = agent("acceptEdits");
        a.mcp = vec![
            McpServerSpec { name: "context7".into(), transport: "http".into(), url: "https://mcp.context7.com/mcp".into(), ..Default::default() },
            McpServerSpec { name: "github".into(), transport: "http".into(), url: "https://example.com".into(), env: [("Authorization".to_string(), "Bearer k".to_string())].into(), ..Default::default() },
        ];
        let v: Value = serde_json::from_str(&settings("acceptEdits", false, &a.mcp)).unwrap();
        assert_eq!(v["permissions"]["allow"], json!([ALLOW_SCRAPTRON, "mcp(context7/*)", ALLOW_ADDRESSES]));
        assert!(v["permissions"]["allow"].as_array().unwrap().contains(&json!("execute_url(*)")), "a browser server opens pages: {v}");
        assert!(!settings("plan", false, &a.mcp).contains("context7") && !settings("plan", false, &a.mcp).contains("execute_url"));
        assert!(!settings("auto", false, &[]).contains("execute_url"));
        let first = stdin_line(&a, "Hi", true);
        assert!(first.contains("not available in this chat: github.") && !first.contains("Bearer k"), "{first}");
        assert!(!stdin_line(&a, "Hi", false).contains("github"), "said once");
    }

    #[test]
    fn the_workspace_config_carries_the_tools_for_one_turn() {
        let dir = std::env::temp_dir().join(format!("scraptron-agy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut servers = serde_json::Map::new();
        servers.insert("scraptron".into(), mcp_entry(Path::new("/opt/scraptron"), "http://127.0.0.1:4780", "tok", "s1"));
        let w = super::super::gemini::Workspace::place(&dir, ".agents", "mcp_config.json", servers, "Antigravity CLI").unwrap();
        let file = dir.join(".agents/mcp_config.json");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["scraptron"]["env"]["SCRAPTRON_PM_SESSION"], "s1");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600, "the chat's token: owner only");
        }
        w.leave();
        assert!(!dir.join(".agents").exists(), "gone with its folder");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_ids_and_models() {
        assert_eq!(tool_name("scraptron/ask_user"), "mcp__scraptron__ask_user");
        assert_eq!(tool_name("run_command"), "Bash");
        assert_eq!(tool_name("other/x"), "other/x");
        assert!(valid_id("0b5c9a3e-1d2f-4a6b-8c7d-9e0f1a2b3c4d"));
        assert!(!valid_id("-x") && !valid_id("a b") && !valid_id(""));
        assert!(no_such_conversation("Error: conversation 0b5c not found"));
        assert!(!no_such_conversation("Quota exceeded"));
        assert_eq!(conversation_file(Path::new("/h"), "s"), PathBuf::from("/h/antigravity-conversations/s"));
        let out = "gemini-4-neon-xhigh      Gemini 4 Neon (XHigh)\ngemini-3.8-flash-high    Gemini 3.8 Flash (High)\n\nModels:\n - gemini-pro-orchestrator-neon  Orchestrator (Neon)\n";
        assert_eq!(parse_models(out), ["gemini-4-neon-xhigh", "gemini-3.8-flash-high", "gemini-pro-orchestrator-neon"]);
    }
}
