// SPDX-License-Identifier: Apache-2.0
//! Codex as a long-lived `codex app-server` per session (JSON-RPC 2.0 over stdio, one JSON per line,
//! no "jsonrpc" field). A thread is started (or resumed by id) once; each prompt is a `turn/start`.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::protocol::{AgentSpec, SessionEvent};

pub fn find_codex() -> Option<PathBuf> {
    let home = crate::os::home().unwrap_or_default();
    let mut cands: Vec<PathBuf> = std::env::var("SCRAPTRON_CODEX").ok().map(PathBuf::from).into_iter().collect();
    cands.extend(crate::os::program_names("codex").into_iter().map(|n| home.join(".local/bin").join(n)));
    if cfg!(unix) {
        cands.extend(["/usr/local/bin/codex", "/opt/homebrew/bin/codex"].map(PathBuf::from));
    }
    crate::os::find_program("codex", cands)
}

/// What a session may do, mapped from Scraptron's permission modes. Codex never asks (approvals off):
/// what is not allowed by the sandbox simply fails, like "Ask" mode for Claude Code.
pub fn sandbox_for(mode: &str) -> &'static str {
    match mode {
        "acceptEdits" | "auto" => "workspace-write",
        _ => "read-only", // manual, plan
    }
}

/// Codex's own tools an assistant (the CEO Manager, the Product Owner, the Scrum Master) must not have: it
/// works with Scraptron's tools only, like on Claude Code. Its tool host stays on: Scraptron's tools go
/// through it. What is left can't write (the sandbox is read-only, approvals are off).
const ASSISTANT_FEATURES_OFF: &[&str] = &[
    "shell_tool", "unified_exec", "view_image", "apps", "plugins", "browser_use", "browser_use_external", "in_app_browser",
    "computer_use", "multi_agent", "multi_agent_v2", "sleep_tool", "tool_suggest", "skill_search", "memories", "goals",
    "image_generation",
];

/// `codex app-server` settings for an assistant: Codex's own tools off, and the person's own MCP servers from
/// `config` (their `config.toml`) off, as `--strict-mcp-config` does for Claude Code.
pub fn assistant_args(config: &str) -> Vec<String> {
    let mut a = Vec::new();
    for f in ASSISTANT_FEATURES_OFF {
        a.extend(["-c".to_string(), format!("features.{f}=false")]);
    }
    a.extend(["-c".into(), "web_search=\"disabled\"".into(), "-c".into(), "include_apply_patch_tool=false".into()]);
    for name in configured_mcp_servers(config) {
        let key = if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') { name } else { format!("\"{name}\"") };
        a.extend(["-c".to_string(), format!("mcp_servers.{key}.enabled=false")]);
    }
    a
}

/// The same servers off in a thread's own `mcp_servers`: a thread that brings its servers (Scraptron's) loads the
/// person's again otherwise, whatever the command line said.
pub fn others_off(config: &str) -> serde_json::Map<String, Value> {
    configured_mcp_servers(config).into_iter().map(|n| (n, json!({ "enabled": false }))).collect()
}

/// The MCP servers a Codex `config.toml` sets up (`[mcp_servers.name]`), by name. A name that can't be written
/// back safely (a quote or backslash in it) is skipped.
fn configured_mcp_servers(config: &str) -> Vec<String> {
    let plain = |n: &str| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    let mut names: Vec<String> = Vec::new();
    for line in config.lines() {
        let Some(rest) = line.trim().strip_prefix("[mcp_servers.") else { continue };
        let Some(key) = rest.strip_suffix(']') else { continue };
        let name = match key.strip_prefix('"').and_then(|k| k.split_once('"')) {
            Some((n, "")) if !n.is_empty() && !n.contains('\\') => n.to_string(),
            Some(_) => continue,
            None if plain(key) => key.to_string(),
            None => continue, // a sub-table such as `[mcp_servers.x.env]`
        };
        if name != "scraptron" && !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// The person's Codex `config.toml` (`CODEX_HOME`, else `~/.codex`), or nothing.
pub fn read_config() -> String {
    let home = std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| crate::os::home().map(|h| h.join(".codex")));
    home.and_then(|h| std::fs::read_to_string(h.join("config.toml")).ok()).unwrap_or_default()
}

pub struct Codex {
    pub child: Child,
    pub stdin: ChildStdin,
    pub lines: Lines<BufReader<ChildStdout>>,
    pub thread_id: String,
    /// The model the thread runs on, when Codex said it.
    pub model: Option<String>,
    next_id: u64,
}

impl Codex {
    async fn send(&mut self, method: &str, params: Value) -> std::io::Result<u64> {
        self.next_id += 1;
        let line = format!(
            "{}\n",
            json!({ "id": self.next_id, "method": method, "params": params })
        );
        self.stdin.write_all(line.as_bytes()).await?;
        Ok(self.next_id)
    }

    /// Waits for the response to request `id` (notifications before it are skipped).
    async fn response(&mut self, id: u64) -> Result<Value, String> {
        let wait = async {
            while let Ok(Some(line)) = self.lines.next_line().await {
                let Ok(v) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                if v["id"].as_u64() == Some(id) && v.get("method").is_none() {
                    if let Some(e) = v.get("error") {
                        return Err(e["message"]
                            .as_str()
                            .unwrap_or("Codex returned an error")
                            .to_string());
                    }
                    return Ok(v["result"].clone());
                }
            }
            Err("Codex closed before answering".to_string())
        };
        tokio::time::timeout(Duration::from_secs(60), wait)
            .await
            .map_err(|_| "Codex did not answer in time".to_string())?
    }

    /// The model a new thread here would get: the person's (or the project's) Codex config, else Codex's own
    /// default. `None` when this Codex can't say.
    async fn default_model(&mut self, cwd: &Path) -> Option<String> {
        let id = self.send("config/read", json!({ "cwd": cwd })).await.ok()?;
        if let Ok(r) = self.response(id).await {
            if let Some(m) = r["config"]["model"].as_str().filter(|m| !m.is_empty()) {
                return Some(m.to_string());
            }
        }
        let id = self.send("model/list", json!({})).await.ok()?;
        let r = self.response(id).await.ok()?;
        r["data"].as_array()?.iter().find(|m| m["isDefault"] == true)?["id"].as_str().map(str::to_string)
    }

    /// Starts `codex app-server`, initializes, and starts a new thread or resumes `resume_thread`.
    /// `mcp`: extra MCP servers for this thread (Scraptron's tools), as Codex config `mcp_servers`.
    /// `env`: an extra account's folder (`CODEX_HOME`), when the chat runs on one.
    #[allow(clippy::too_many_arguments)]
    pub async fn start(
        bin: &Path,
        cwd: &Path,
        agent: &AgentSpec,
        resume_thread: Option<&str>,
        mcp: Option<Value>,
        skills_root: Option<&Path>,
        env: &[(String, String)],
        born: impl FnOnce(&Child) -> bool,
    ) -> Result<Codex, String> {
        let config = mcp.map(|m| json!({ "mcp_servers": m }));
        let assistant = agent.kind != "agent";
        // An assistant never writes, whatever its permission mode says.
        let sandbox = if assistant { "read-only" } else { sandbox_for(&agent.permission_mode) };
        let profiles = profiles_work(bin).await;
        let mut cmd = Command::new(bin);
        cmd.arg("app-server")
            .args(if assistant { assistant_args(&read_config()) } else { Vec::new() })
            // Its commands' sandbox, kept from Scraptron's secrets and other accounts like the guard keeps Claude Code.
            .args(if profiles { super::guard::codex_for_worker(sandbox, agent.permission_mode == "auto") } else { Vec::new() })
            .args(super::local::codex_args(&agent.local, &agent.model))
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        crate::os::own_group(&mut cmd);
        super::guard::scrub(&mut cmd);
        super::accounts::apply(&mut cmd, env);
        for k in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
            cmd.env_remove(k);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start Codex: {e}"))?;
        // Stop reaches it from here on, also while it gets ready.
        if !born(&child) {
            return Err(String::new());
        }
        let stdin = child.stdin.take().expect("piped stdin");
        let lines = BufReader::new(child.stdout.take().expect("piped stdout")).lines();
        let mut c = Codex {
            child,
            stdin,
            lines,
            thread_id: String::new(),
            model: None, next_id: 0,
        };
        let io = |e: std::io::Error| format!("Codex closed its input: {e}");
        let id = c
            .send("initialize", json!({ "clientInfo": { "name": "scraptron", "title": "Scraptron", "version": env!("CARGO_PKG_VERSION") } }))
            .await
            .map_err(io)?;
        c.response(id).await?;
        c.stdin
            .write_all(format!("{}\n", json!({ "method": "initialized", "params": {} })).as_bytes())
            .await
            .map_err(io)?;
        // The person's skills for this chat, beside the ones Codex finds itself.
        if let Some(root) = skills_root {
            let id = c.send("skills/extraRoots/set", json!({ "extraRoots": [root] })).await.map_err(io)?;
            if let Err(e) = c.response(id).await {
                tracing::warn!("codex: skills not added: {e}");
            }
        }

        let result = match resume_thread {
            Some(thread) => {
                let mut params = json!({ "threadId": thread, "cwd": cwd, "approvalPolicy": "never", "config": config });
                // Unnamed, Codex goes on with the thread's last model, so the default is named too.
                let model = if agent.model.is_empty() {
                    // Asked a moment only: a Codex that can't say goes on as it did.
                    let d = tokio::time::timeout(Duration::from_secs(15), c.default_model(cwd)).await.ok().flatten();
                    if d.is_none() {
                        tracing::warn!("codex: its default model isn't known; the chat goes on with its last one");
                    }
                    d
                } else { Some(agent.model.clone()) };
                if let Some(m) = model {
                    params["model"] = json!(m);
                }
                let id = c
                    .send("thread/resume", with_sandbox(params, profiles, sandbox))
                    .await
                    .map_err(io)?;
                c.response(id).await?
            }
            None => {
                let mut params = json!({
                    "cwd": cwd,
                    "approvalPolicy": "never",
                    // An assistant's instructions say what it is; a team agent's add how its team works on Codex.
                    "developerInstructions": if assistant { super::claude::system_prompt(agent) } else { instructions(agent) },
                });
                if !agent.model.is_empty() {
                    params["model"] = json!(agent.model);
                }
                params = with_sandbox(params, profiles, sandbox);
                if let Some(c) = &config {
                    params["config"] = c.clone();
                }
                let id = c.send("thread/start", params).await.map_err(io)?;
                c.response(id).await?
            }
        };
        c.thread_id = result["thread"]["id"]
            .as_str()
            .ok_or("Codex did not return a thread id")?
            .to_string();
        c.model = result["model"].as_str().map(str::to_string);
        Ok(c)
    }
}

/// A thread's own `sandbox` wins over the permission profile, so it is named only for a Codex without profiles.
fn with_sandbox(mut params: Value, profiles: bool, sandbox: &str) -> Value {
    if !profiles {
        params["sandbox"] = json!(sandbox);
    }
    params
}

/// Does this Codex keep its commands from a path its permission profile closes? Asked once: an older one
/// doesn't know profiles, and then threads name their sandbox as before (without Scraptron's rules).
async fn profiles_work(bin: &Path) -> bool {
    static WORKS: tokio::sync::OnceCell<bool> = tokio::sync::OnceCell::const_new();
    *WORKS
        .get_or_init(|| async {
            let dir = std::env::temp_dir().join(format!("scraptron-codex-{}", uuid::Uuid::new_v4()));
            let dir = match std::fs::create_dir_all(&dir).and_then(|_| dir.canonicalize()) {
                Ok(d) => d,
                Err(_) => return false,
            };
            let ok = std::fs::write(dir.join("token"), "open").is_ok() && {
                let mut c = Command::new(bin);
                c.args(super::guard::codex_args(std::slice::from_ref(&dir), "read-only", false))
                    .args(["sandbox", "--", "/bin/cat"])
                    .arg(dir.join("token"))
                    .current_dir(&dir)
                    .stdin(Stdio::null());
                super::guard::scrub(&mut c);
                matches!(tokio::time::timeout(std::time::Duration::from_secs(20), c.output()).await, Ok(Ok(o)) if !o.status.success() && !String::from_utf8_lossy(&o.stdout).contains("open"))
            };
            let _ = std::fs::remove_dir_all(&dir);
            if !ok {
                tracing::warn!("worker: this Codex has no permission profiles; its agents' commands aren't kept from Scraptron's files. Update Codex.");
            }
            ok
        })
        .await
}

fn instructions(agent: &AgentSpec) -> String {
    let who = if agent.display_name.is_empty() {
        agent.name.clone()
    } else {
        format!("{} ({})", agent.display_name, agent.name)
    };
    let mut s = format!("You are {who}, an AI team member working in Scraptron for the CEO who is chatting with you.");
    if !agent.instructions.trim().is_empty() {
        s.push_str("\n\n");
        s.push_str(agent.instructions.trim());
    }
    s.push_str("\n\nScraptron tools (MCP server `scraptron`): update_plan shows your plan as a checklist; ask_user asks the person to choose (then end your turn). You work in a team: list_teammates shows the other agents on this project (some on Claude Code, some on Codex); ask_agent sends one a question or request, and their answer reaches you as a later message. Messages marked [Message from your teammate …] come from them: answer in your reply.");
    s
}

/// One user turn as a `turn/start` request line.
pub fn turn_line(id: u64, thread: &str, text: &str) -> String {
    format!(
        "{}\n",
        json!({ "id": id, "method": "turn/start", "params": { "threadId": thread, "input": [{ "type": "text", "text": text }] } })
    )
}

/// What to answer to a server request (an approval). Approvals are off, so any request is declined.
pub fn answer_request(v: &Value) -> Option<String> {
    let id = v.get("id")?;
    v.get("method")?;
    Some(format!(
        "{}\n",
        json!({ "id": id, "result": { "decision": "decline" } })
    ))
}

/// Turns one app-server message into session events.
pub fn parse(v: &Value) -> Vec<SessionEvent> {
    let p = &v["params"];
    match v["method"].as_str() {
        Some("item/agentMessage/delta") => p["delta"]
            .as_str()
            .map(|t| {
                vec![SessionEvent::TextDelta {
                    text: t.to_string(),
                }]
            })
            .unwrap_or_default(),
        Some("item/started") if p["item"]["type"] == "mcpToolCall" => mcp_event(&p["item"]),
        Some("item/started") => match p["item"]["type"].as_str() {
            Some("commandExecution") => vec![SessionEvent::Tool {
                summary: format!("Bash · {}", clip(&command_text(&p["item"]["command"]), 90)),
                detail: Some(json!({ "name": "Bash", "input": { "command": clip(&command_text(&p["item"]["command"]), 600) } })),
            }],
            _ => vec![],
        },
        Some("item/completed") => match p["item"]["type"].as_str() {
            Some("agentMessage") => vec![SessionEvent::TextDone { text: String::new() }],
            Some("fileChange") => {
                let files: Vec<String> = p["item"]["changes"]
                    .as_array()
                    .map(|c| {
                        c.iter()
                            .filter_map(|x| x["path"].as_str())
                            .map(|x| {
                                Path::new(x)
                                    .file_name()
                                    .and_then(|f| f.to_str())
                                    .unwrap_or(x)
                                    .to_string()
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                vec![SessionEvent::Tool {
                    summary: format!("Edit · {}", clip(&files.join(", "), 90)),
                    detail: Some(json!({ "name": "Edit", "input": { "file_path": files.join(", ") } })),
                }]
            }
            _ => vec![],
        },
        // Codex's plan for the turn, shown like Claude's to-do list.
        Some("turn/plan/updated") => {
            let items: Vec<Value> = p["plan"]
                .as_array()
                .map(|steps| {
                    steps
                        .iter()
                        .map(|st| {
                            let status = match st["status"].as_str().unwrap_or("pending") {
                                "completed" => "completed",
                                "inProgress" | "in_progress" => "in_progress",
                                _ => "pending",
                            };
                            json!({ "content": st["step"].as_str().unwrap_or(""), "status": status })
                        })
                        .collect()
                })
                .unwrap_or_default();
            if items.is_empty() { vec![] } else { vec![SessionEvent::Todos { items: Value::Array(items) }] }
        }
        Some("turn/completed") => {
            let status = p["turn"]["status"].as_str().unwrap_or("completed");
            let error = p["turn"]["error"]["message"]
                .as_str()
                .unwrap_or("")
                .to_string();
            vec![SessionEvent::Result {
                cost_usd: 0.0,
                is_error: status == "failed",
                text: if status == "failed" {
                    if error.is_empty() {
                        "Codex could not finish the turn.".into()
                    } else {
                        error
                    }
                } else {
                    String::new()
                },
            }]
        }
        _ => vec![],
    }
}

/// Scraptron's tools called by Codex: the plan and questions become cards; asking a teammate is
/// shown by the server; other MCP tools are steps.
fn mcp_event(item: &Value) -> Vec<SessionEvent> {
    let tool = item["tool"].as_str().unwrap_or("");
    let args = match &item["arguments"] {
        Value::String(s) => serde_json::from_str(s).unwrap_or(Value::Null),
        v => v.clone(),
    };
    let list = |k: &str| match &args[k] {
        Value::Array(_) => args[k].clone(),
        Value::String(s) => serde_json::from_str::<Value>(s).ok().filter(Value::is_array).unwrap_or(json!([])),
        _ => json!([]),
    };
    match (item["server"].as_str().unwrap_or(""), tool) {
        ("scraptron", "update_plan") => vec![SessionEvent::Todos { items: list("todos") }],
        ("scraptron", "ask_user") => vec![SessionEvent::Question { questions: list("questions") }],
        ("scraptron", "ask_agent") => vec![],
        ("scraptron", _) if super::claude::machine_step(tool, &args).is_some() => super::claude::machine_step(tool, &args).into_iter().collect(),
        (server, _) => vec![SessionEvent::Tool { summary: format!("{server} · {tool}"), detail: Some(json!({ "name": tool, "input": super::claude::shown_args(&args) })) }],
    }
}

fn command_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .filter_map(|x| x.as_str())
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() > n {
        format!("{}…", s.chars().take(n - 1).collect::<String>())
    } else {
        s.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_steps_show_what_the_tool_was_called_with() {
        let step = |args: Value| match &mcp_event(&json!({ "type": "mcpToolCall", "server": "scraptron", "tool": "propose_plan", "arguments": args }))[..] {
            [SessionEvent::Tool { summary, detail: Some(d) }] => (summary.clone(), d["input"].clone()),
            e => panic!("{e:?}"),
        };
        // Codex sends the arguments as an object or as JSON text.
        for args in [json!({ "title": "Hero" }), json!("{\"title\":\"Hero\"}")] {
            let (summary, input) = step(args);
            assert_eq!(summary, "scraptron · propose_plan");
            assert!(input["content"].as_str().unwrap().contains("\"title\": \"Hero\""), "{input}");
        }
        assert_eq!(step(Value::Null).1, json!({}));
    }

    #[test]
    fn assistants_get_no_codex_tools_of_their_own() {
        let config = "notify = [\"x\"]\n[mcp_servers.node_repl]\ncommand = \"n\"\n[mcp_servers.node_repl.env]\nA = \"1\"\n[mcp_servers.aws-mcp]\n[mcp_servers.\"odd name\"]\n[mcp_servers.\"bad\\\"q\"]\n[mcp_servers.scraptron]\n[projects.\"/x\"]\n";
        let a = assistant_args(config);
        for want in ["features.shell_tool=false", "features.unified_exec=false", "features.multi_agent=false", "include_apply_patch_tool=false", "web_search=\"disabled\"",
            "mcp_servers.node_repl.enabled=false", "mcp_servers.aws-mcp.enabled=false", "mcp_servers.\"odd name\".enabled=false"] {
            assert!(a.windows(2).any(|w| w[0] == "-c" && w[1] == want), "{want}: {a:?}");
        }
        assert!(!a.iter().any(|x| x.contains("scraptron") || x.contains("bad") || x.contains(".env.")), "{a:?}");
        assert_eq!(a.len() % 2, 0, "every setting is one -c pair");
        assert!(a.windows(2).any(|w| w[0] == "-c" && w[1] == "features.computer_use=false"));
        let off = others_off(config);
        assert_eq!(off.keys().collect::<Vec<_>>(), ["aws-mcp", "node_repl", "odd name"], "sorted map, scraptron kept");
        assert_eq!(off["node_repl"], json!({ "enabled": false }));
    }

    #[test]
    fn a_thread_names_its_sandbox_only_without_profiles() {
        assert!(with_sandbox(json!({}), true, "workspace-write").get("sandbox").is_none());
        assert_eq!(with_sandbox(json!({}), false, "workspace-write")["sandbox"], "workspace-write");
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn this_codex_has_profiles() {
        let Some(bin) = find_codex() else { return };
        assert!(profiles_work(&bin).await, "Codex {} on this Mac keeps a closed path closed", bin.display());
    }

    #[test]
    fn modes_map_to_sandboxes() {
        assert_eq!(sandbox_for("manual"), "read-only");
        assert_eq!(sandbox_for("plan"), "read-only");
        assert_eq!(sandbox_for("acceptEdits"), "workspace-write");
        assert_eq!(sandbox_for("bypassPermissions"), "read-only");
    }

    #[test]
    fn parses_turn_events() {
        let d = parse(&json!({ "method": "item/agentMessage/delta", "params": { "delta": "Hi" } }));
        assert!(matches!(&d[..], [SessionEvent::TextDelta { text }] if text == "Hi"));
        let t = parse(
            &json!({ "method": "item/started", "params": { "item": { "type": "commandExecution", "command": "ls -la" } } }),
        );
        assert!(matches!(&t[..], [SessionEvent::Tool { summary, .. }] if summary == "Bash · ls -la"));
        let f = parse(
            &json!({ "method": "item/completed", "params": { "item": { "type": "fileChange", "changes": [{ "path": "/x/src/main.rs" }] } } }),
        );
        assert!(matches!(&f[..], [SessionEvent::Tool { summary, .. }] if summary == "Edit · main.rs"));
        let r = parse(
            &json!({ "method": "turn/completed", "params": { "turn": { "status": "failed", "error": { "message": "quota" } } } }),
        );
        assert!(
            matches!(&r[..], [SessionEvent::Result { is_error: true, text, .. }] if text == "quota")
        );
    }

    #[test]
    fn declines_requests_only() {
        assert!(answer_request(
            &json!({ "id": 3, "method": "item/commandExecution/requestApproval", "params": {} })
        )
        .unwrap()
        .contains("decline"));
        assert!(answer_request(&json!({ "method": "turn/started", "params": {} })).is_none());
    }
}
