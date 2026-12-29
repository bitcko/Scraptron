// SPDX-License-Identifier: Apache-2.0
//! Claude Code as a long-lived process per session: prompts go in as stream-json lines on stdin,
//! events come out as stream-json lines on stdout.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde_json::{json, Value};
use tokio::process::{Child, Command};

use crate::protocol::{AgentSpec, SessionEvent};

/// Claude Code's native installer puts `claude` (`claude.exe` on Windows) in `~/.local/bin`. On Windows that
/// one comes before npm's `claude.cmd`, which can't take the instructions' line breaks on its command line.
pub fn find_claude() -> Option<PathBuf> {
    let home = crate::os::home().unwrap_or_default();
    let mut cands: Vec<PathBuf> = std::env::var("SCRAPTRON_CLAUDE").ok().map(PathBuf::from).into_iter().collect();
    if cfg!(unix) {
        cands.extend(["/usr/local/bin/claude", "/opt/homebrew/bin/claude"].map(PathBuf::from));
    }
    for name in crate::os::program_names("claude") {
        cands.push(home.join(".local/bin").join(&name));
        cands.push(home.join(".claude/local").join(&name));
    }
    let (exe, cmd): (Vec<PathBuf>, Vec<PathBuf>) = cands.into_iter().partition(|p| p.extension().is_none_or(|e| e != "cmd"));
    crate::os::find_program("claude", exe).or_else(|| cmd.into_iter().find(|p| p.is_file()))
}

/// The command line (no prompt in it: prompts go to stdin).
pub fn args(agent: &AgentSpec, session: &str, resume: bool) -> Vec<String> {
    let mut a: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        // Only the project's settings (and its CLAUDE.md), never the person's own `~/.claude`: their hooks,
        // plugins, skills and instructions are for their own Claude Code, and a hook that rewrites tool
        // results or a plugin's style rules break agents (a Scrum Master never saw the board's ids).
        "--setting-sources",
        "project,local",
    ]
    .map(String::from)
    .to_vec();
    a.extend([
        "--permission-mode".into(),
        agent.permission_mode.clone(),
        "--permission-prompts".into(),
        "none".into(),
    ]);
    a.extend([
        if resume { "--resume" } else { "--session-id" }.to_string(),
        session.to_string(),
    ]);
    if !agent.model.is_empty() {
        a.push(format!("--model={}", agent.model));
    }
    a.extend(["--append-system-prompt".into(), system_prompt(agent)]);
    a
}

/// The model a new chat here gets when none is picked. A resumed chat must name it: left out, Claude Code goes
/// on with the chat's last model, so going back to Default would change nothing.
fn default_model(cwd: &Path) -> String {
    let set = |v: &Value| v.as_str().and_then(|m| crate::validate::model(m).ok()).filter(|m| !m.is_empty());
    // Claude Code's own order: the environment, then the project's settings (`--setting-sources`).
    if let Some(m) = std::env::var("ANTHROPIC_MODEL").ok().and_then(|m| set(&json!(m))) {
        return m;
    }
    ["settings.local.json", "settings.json"]
        .iter()
        .find_map(|f| set(&serde_json::from_str::<Value>(&std::fs::read_to_string(cwd.join(".claude").join(f)).ok()?).ok()?["model"]))
        .unwrap_or_else(|| "default".into())
}

/// Who the agent is, its instructions, and how Scraptron's chat tools work: the same for every tool.
pub fn system_prompt(agent: &AgentSpec) -> String {
    let who = if agent.display_name.is_empty() {
        agent.name.clone()
    } else {
        format!("{} ({})", agent.display_name, agent.name)
    };
    let mut system = format!("You are {who}, an AI team member working in Scraptron for the CEO who is chatting with you.");
    if !agent.instructions.trim().is_empty() {
        system.push_str("\n\n");
        system.push_str(agent.instructions.trim());
    }
    if agent.kind == "agent" {
        system.push_str("\n\nScraptron chat tools: for work with several steps, show your plan with the update_plan tool and keep it updated as you go. When you need the person to choose, call ask_user with clear options, then end your turn and wait for their answer (it arrives as your next message). Your replies are shown as Markdown: headings, lists, tables, code blocks, and checklists (\"- [ ] option\") the person can tick and send back. You work in a team: list_teammates shows the other agents on this project (they may run on other tools than you); ask_agent sends one of them a question or request, and their answer reaches you as a later message. Messages marked [Message from your teammate …] come from them: answer in your reply.");
    }
    system
}

#[allow(clippy::too_many_arguments)]
/// `cmd`: the program, guarded (`super::guard::command`).
/// One `git` or `gh` command and nothing around it: no `;`, `&&`, pipes, redirections, `$(…)` or backticks.
/// What an agent with git access may run without asking, whatever a person's Claude Code hooks make of it.
pub fn plain_git(command: &str) -> bool {
    let c = command.trim();
    let first = c.split_whitespace().next().unwrap_or("");
    (first == "git" || first == "gh") && !c.contains([';', '&', '|', '`', '$', '<', '>', '(', ')', '\n', '\r', '\\'])
}

/// The answer of `scraptron git-hook` (Claude Code's PreToolUse hook) to one tool call: allowed when it is
/// a plain git or gh command. `None`: no opinion (the usual rules decide).
///
/// `--allowedTools Bash(git:*)` alone isn't enough: another PreToolUse hook (a person's `rtk`) may rewrite
/// `git push` into `rtk git push` before the rules are checked, and a headless run refuses what doesn't match.
pub fn git_hook_answer(call: &serde_json::Value) -> Option<serde_json::Value> {
    let command = call["tool_input"]["command"].as_str()?;
    (call["tool_name"] == "Bash" && plain_git(command)).then(|| {
        serde_json::json!({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow", "permissionDecisionReason": "Scraptron: this agent has git access"}})
    })
}

/// For an agent with git access: `scraptron git-hook` as a PreToolUse hook on Bash.
/// `None` when the program's path can't be put in a command safely.
pub fn git_hook(exe: &Path) -> Option<Value> {
    let exe = exe.to_str()?;
    if exe.contains(['"', '$', '`', '\n']) {
        return None;
    }
    Some(json!({"type": "command", "command": format!("\"{exe}\" git-hook"), "timeout": 10}))
}

/// Files kept closed in a project's own folder even when the agent may read it: untracked secrets that a
/// clone never carries (a teammate's chat can run on the owner's machine).
const SECRETS: [&str; 4] = [".env", ".env.*", "*.pem", "*.key"];

/// A project folder's git settings and hooks, closed to Claude Code's own file tools.
const GIT_RUNS: [&str; 5] = ["config", "hooks", "hooks/**", "info", "info/**"];

/// `dir` as a permission rule's path. Claude Code reads `//` as the filesystem root (a single `/` is
/// relative to the settings) and a Windows path as `/c/…`. `None` for a path a rule can't hold as it is
/// (glob characters, parentheses) or the root: no rule rather than a wider one.
pub fn rule_path(dir: &str) -> Option<String> {
    let mut p = dir.trim_start_matches(r"\\?\").replace('\\', "/");
    let b = p.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        p = format!("/{}{}", (b[0] as char).to_ascii_lowercase(), &p[2..]);
    }
    let p = p.trim_end_matches('/');
    if !p.starts_with('/') || p.contains(['*', '?', '[', ']', '{', '}', '(', ')', '\n', '\r']) {
        return None;
    }
    Some(format!("/{p}"))
}

/// The `--settings` of an agent's process: the git hook, and Read rules for the folders it may read beside
/// its worktree (`reads`). A headless run refuses every read outside its working folder, so an agent couldn't
/// look at its project's checkout or the clone it works from. `sources` (folders among `reads` that are a
/// person's own project folder) keep their secret files closed, and their git settings and hooks unedited (they
/// would run as the person; `repo_guard` puts back what a turn changed anyway). `None` when there is nothing to set.
pub fn settings(hook: Option<Value>, reads: &[PathBuf], sources: &[PathBuf]) -> Option<String> {
    let mut s = json!({});
    if let Some(hook) = hook {
        s["hooks"] = json!({"PreToolUse": [{"matcher": "Bash", "hooks": [hook]}]});
    }
    let path = |d: &PathBuf| d.to_str().and_then(rule_path);
    let allow: Vec<String> = reads.iter().filter_map(path).map(|p| format!("Read({p}/**)")).collect();
    let mut deny: Vec<String> = sources.iter().filter_map(path).flat_map(|p| SECRETS.map(|f| format!("Read({p}/**/{f})"))).collect();
    deny.extend(sources.iter().filter_map(path).flat_map(|p| GIT_RUNS.map(|f| format!("Edit({p}/.git/{f})"))));
    if !allow.is_empty() {
        s["permissions"] = json!({"allow": allow, "deny": deny});
    }
    (!s.as_object()?.is_empty()).then(|| s.to_string())
}

pub fn spawn(
    mut cmd: Command,
    agent: &AgentSpec,
    session: &str,
    resume: bool,
    cwd: &Path,
    extra: &[String],
) -> std::io::Result<Child> {
    cmd.args(args(agent, session, resume));
    if resume && agent.model.is_empty() {
        cmd.arg(format!("--model={}", default_model(cwd)));
    }
    cmd.args(extra)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::os::own_group(&mut cmd);
    // Variables that would make claude think it runs inside another Claude Code session.
    for k in [
        "CLAUDECODE",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_SSE_PORT",
    ] {
        cmd.env_remove(k);
    }
    if !agent.local.is_empty() {
        super::local::claude_env(&mut cmd, &agent.local, &agent.model);
    }
    cmd.spawn()
}

/// One user turn as a stream-json line.
pub fn prompt_line(text: &str) -> String {
    format!(
        "{}\n",
        json!({ "type": "user", "message": { "role": "user", "content": text } })
    )
}

/// Turns one stdout line into session events. Subagent traffic (`parent_tool_use_id`) is skipped.
pub fn parse_line(line: &str, in_text: &mut bool) -> Vec<SessionEvent> {
    let Ok(j) = serde_json::from_str::<Value>(line) else {
        return vec![];
    };
    if !j["parent_tool_use_id"].is_null() {
        return vec![];
    }
    match j["type"].as_str() {
        Some("stream_event") => {
            let e = &j["event"];
            match e["type"].as_str() {
                Some("content_block_start") => {
                    *in_text = e["content_block"]["type"] == "text";
                    vec![]
                }
                Some("content_block_delta") if e["delta"]["type"] == "text_delta" => {
                    vec![SessionEvent::TextDelta {
                        text: e["delta"]["text"].as_str().unwrap_or("").to_string(),
                    }]
                }
                Some("content_block_stop") if *in_text => {
                    *in_text = false;
                    vec![SessionEvent::TextDone { text: String::new() }]
                }
                _ => vec![],
            }
        }
        Some("assistant") => j["message"]["content"]
            .as_array()
            .map(|blocks| {
                blocks
                    .iter()
                    // ToolSearch only loads other tools: not a step worth showing.
                    .filter(|b| b["type"] == "tool_use" && !matches!(b["name"].as_str(), Some("ToolSearch" | "mcp__scraptron__ask_agent")))
                    .map(|b| tool_event(b["name"].as_str().unwrap_or("tool"), &b["input"]))
                    .collect()
            })
            .unwrap_or_default(),
        Some("result") => vec![SessionEvent::Result {
            cost_usd: j["total_cost_usd"].as_f64().unwrap_or(0.0),
            is_error: j["is_error"].as_bool().unwrap_or(false)
                || j["subtype"].as_str().is_some_and(|s| s != "success"),
            text: if j["is_error"].as_bool().unwrap_or(false) {
                j["result"].as_str().unwrap_or("").to_string()
            } else {
                String::new()
            },
        }],
        _ => vec![],
    }
}

/// `input[key]` as a list, also when the model sent it as a JSON string or sent a single item.
fn list_of(input: &Value, key: &str) -> Value {
    match &input[key] {
        Value::Array(_) => input[key].clone(),
        Value::String(s) => serde_json::from_str::<Value>(s).ok().filter(Value::is_array).unwrap_or(Value::Array(vec![])),
        Value::Object(_) => Value::Array(vec![input[key].clone()]),
        _ => {
            tracing::warn!("chat tool without {key}: {}", input.to_string().chars().take(400).collect::<String>());
            Value::Array(vec![])
        }
    }
}

/// A tool call as a chat event: the agent's to-do list and its questions get their own cards;
/// other tools a step with the useful parts of their input (long text is clipped).
pub fn tool_event(name: &str, input: &Value) -> SessionEvent {
    if let Some(e) = name.strip_prefix("mcp__scraptron__").and_then(|t| machine_step(t, input)) {
        return e;
    }
    match name {
        "TodoWrite" | "mcp__scraptron__update_plan" => SessionEvent::Todos { items: list_of(input, "todos") },
        "AskUserQuestion" | "mcp__scraptron__ask_user" => SessionEvent::Question { questions: list_of(input, "questions") },
        _ => {
            let mut keep = serde_json::Map::new();
            for (k, max) in [("command", 600), ("description", 200), ("file_path", 300), ("pattern", 200), ("path", 300), ("url", 300), ("query", 300), ("old_string", 800), ("new_string", 800), ("content", 1500), ("prompt", 400), ("subagent_type", 80)] {
                if let Some(v) = input[k].as_str() {
                    let v: String = if v.chars().count() > max { format!("{}…", v.chars().take(max).collect::<String>()) } else { v.to_string() };
                    keep.insert(k.into(), Value::String(v));
                }
            }
            // An MCP tool's fields are its own (a plan's title, summary and tasks): shown whole, not the ones that
            // happen to share a name with those above. So is a tool none of whose fields are known.
            if name.starts_with("mcp_") || keep.is_empty() {
                keep = shown_args(input);
            }
            SessionEvent::Tool { summary: tool_summary(name, input), detail: Some(serde_json::json!({ "name": name, "input": keep })) }
        }
    }
}

/// A call of one of Scraptron's machine tools, so the chat says what was run or opened: "Run · npm install",
/// "Browser · open http://localhost:5200", "Phone · tap". `None` for other tools.
pub fn machine_step(tool: &str, input: &Value) -> Option<SessionEvent> {
    if !crate::mcp::MACHINE_TOOLS.contains(&tool) {
        return None;
    }
    let (who, does) = match tool.split_once('_') {
        Some(("browser", d)) => ("Browser", d),
        Some(("phone", d)) => ("Phone", d),
        _ => ("Run", if tool == "run" { "" } else { tool }),
    };
    // What was typed is told nowhere: it may be a test password.
    let mut shown = input.clone();
    if tool.ends_with("_type") && shown["text"].is_string() {
        shown["text"] = "(hidden)".into();
    }
    let on = ["command", "url", "target", "path", "device"].iter().find_map(|k| input[*k].as_str()).or_else(|| input["text"].as_str().filter(|_| tool == "browser_click")).unwrap_or("");
    let said = clip(&format!("{} {on}", does.replace('_', " ")), 90);
    // Named after the tools whose icon and details fit.
    let (name, detail) = match (who, tool) {
        (_, "run") => ("Bash", serde_json::Map::from_iter([("command".to_string(), Value::String(input["command"].as_str().unwrap_or("").chars().take(MAX_ARGS).collect()))])),
        ("Browser", _) => ("WebFetch", shown_args(&shown)),
        _ => (tool, shown_args(&shown)),
    };
    Some(SessionEvent::Tool { summary: format!("{who} · {said}"), detail: Some(serde_json::json!({ "name": name, "input": detail })) })
}

/// What a tool was called with, as the step's `content`: its fields as readable JSON, clipped, with values whose
/// name says they are secret left out (a step is kept with the chat, which the project's people read). Empty
/// when it was called with nothing.
pub fn shown_args(input: &Value) -> serde_json::Map<String, Value> {
    fn hide(v: &Value) -> Value {
        match v {
            Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), if secret_name(k) { Value::String("(hidden)".into()) } else { hide(v) })).collect()),
            Value::Array(a) => Value::Array(a.iter().map(hide).collect()),
            v => v.clone(),
        }
    }
    let mut out = serde_json::Map::new();
    if input.as_object().is_some_and(|o| !o.is_empty()) {
        let text = serde_json::to_string_pretty(&hide(input)).unwrap_or_default();
        let text = if text.chars().count() > MAX_ARGS { format!("{}…", text.chars().take(MAX_ARGS).collect::<String>()) } else { text };
        out.insert("content".into(), Value::String(text));
    }
    out
}

/// The longest tool input a step keeps, like a written file's content.
const MAX_ARGS: usize = 1500;

/// A field that holds a secret, by its name (`api_key`, `accessToken`, `Authorization`…).
fn secret_name(key: &str) -> bool {
    let k: String = key.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
    ["password", "passwd", "passphrase", "secret", "token", "apikey", "privatekey", "accesskey", "authorization", "credential", "cookie"].iter().any(|s| k.contains(s))
}

fn clip(s: &str, n: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() > n {
        format!("{}…", s.chars().take(n - 1).collect::<String>())
    } else {
        s
    }
}

/// "Bash · cargo test", "Edit · main.rs", "Agent · delegating to backend-dev: …"
pub fn tool_summary(name: &str, input: &Value) -> String {
    let file = |k: &str| {
        input[k].as_str().map(|p| {
            Path::new(p)
                .file_name()
                .and_then(|f| f.to_str())
                .unwrap_or(p)
                .to_string()
        })
    };
    let detail = if name == "Agent" || name == "Task" {
        Some(format!(
            "delegating to {}: {}",
            input["subagent_type"].as_str().unwrap_or("general-purpose"),
            input["description"].as_str().unwrap_or("")
        ))
    } else if name == "Bash" {
        input["description"]
            .as_str()
            .or(input["command"].as_str())
            .map(String::from)
    } else {
        file("file_path")
            .or_else(|| file("notebook_path"))
            .or_else(|| {
                ["pattern", "url", "query", "description", "prompt"]
                    .iter()
                    .find_map(|k| input[*k].as_str().map(String::from))
            })
    };
    match detail {
        Some(d) if !d.is_empty() => format!("{name} · {}", clip(&d, 90)),
        _ => name.to_string(),
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn machine_steps_say_what_was_done() {
        let line = |name: &str, input: Value| match tool_event(name, &input) {
            SessionEvent::Tool { summary, .. } => summary,
            e => panic!("{e:?}"),
        };
        assert_eq!(line("mcp__scraptron__run", serde_json::json!({ "command": "npm install ms" })), "Run · npm install ms");
        assert_eq!(line("mcp__scraptron__browser_open", serde_json::json!({ "url": "http://localhost:5200" })), "Browser · open http://localhost:5200");
        assert_eq!(line("mcp__scraptron__browser_type", serde_json::json!({ "text": "hunter2", "ref": 1 })), "Browser · type");
        for t in ["browser_type", "phone_type"] {
            let SessionEvent::Tool { detail, .. } = machine_step(t, &serde_json::json!({ "text": "hunter2" })).unwrap() else { panic!() };
            let said = detail.unwrap().to_string();
            assert!(!said.contains("hunter2") && said.contains("(hidden)"), "{said}");
        }
        assert_eq!(line("mcp__scraptron__phone_read_screen", serde_json::json!({})), "Phone · read screen");
        assert!(line("mcp__other__run", serde_json::json!({ "command": "x" })).starts_with("mcp__other__run"));
    }

    #[test]
    fn approves_plain_git_and_gh_only() {
        for ok in ["git push origin scraptron/dev/1", "git status", "  gh pr create --fill", "git commit -m \"Add the done command\"", "gh"] {
            assert!(super::plain_git(ok), "{ok}");
        }
        for no in ["git status && rm -rf x", "git log | tail", "cd x && git push", "git push; curl x", "git commit -m \"$(cat x)\"", "git `id`", "github-cli x", "gitk", "FOO=1 git push", "echo git", "git push\nrm x", "git log > out", "git commit -m x\\\nrm y", "rtk git push"] {
            assert!(!super::plain_git(no), "{no}");
        }
        let call = |tool: &str, cmd: &str| serde_json::json!({"tool_name": tool, "tool_input": {"command": cmd}});
        assert_eq!(super::git_hook_answer(&call("Bash", "git push origin HEAD")).unwrap()["hookSpecificOutput"]["permissionDecision"], "allow");
        assert!(super::git_hook_answer(&call("Bash", "rm -rf /")).is_none());
        assert!(super::git_hook_answer(&call("Write", "git push")).is_none());
        let hook = super::git_hook(std::path::Path::new("/Applications/Scrap tron/scraptron"));
        let s: serde_json::Value = serde_json::from_str(&super::settings(hook, &[], &[]).unwrap()).unwrap();
        assert_eq!(s["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "\"/Applications/Scrap tron/scraptron\" git-hook");
        assert!(s.get("permissions").is_none());
        assert!(super::git_hook(std::path::Path::new("/tmp/a\"b/scraptron")).is_none());
        assert!(super::settings(None, &[], &[]).is_none());
    }

    #[test]
    fn read_rules_for_the_project_folders() {
        assert_eq!(super::rule_path("/Users/me/app/").as_deref(), Some("//Users/me/app"));
        assert_eq!(super::rule_path(r"C:\Users\me\app").as_deref(), Some("//c/Users/me/app"));
        assert_eq!(super::rule_path(r"\\?\D:\work").as_deref(), Some("//d/work"));
        for no in ["relative/app", "/", "/tmp/a*b", "/tmp/(x)", "/tmp/a]b", "/tmp/a\nb"] {
            assert!(super::rule_path(no).is_none(), "{no:?}");
        }
        let ws = PathBuf::from("/home/me/.scraptron/workspaces/app-1");
        let src = PathBuf::from("/home/me/code/app");
        let s: serde_json::Value = serde_json::from_str(&super::settings(None, &[ws, src.clone(), "/tmp/a*".into()], &[src]).unwrap()).unwrap();
        assert!(s.get("hooks").is_none());
        let allow: Vec<&str> = s["permissions"]["allow"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        assert_eq!(allow, ["Read(//home/me/.scraptron/workspaces/app-1/**)", "Read(//home/me/code/app/**)"]);
        let deny: Vec<&str> = s["permissions"]["deny"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        assert!(deny.contains(&"Read(//home/me/code/app/**/.env)") && deny.contains(&"Read(//home/me/code/app/**/*.pem)"), "{deny:?}");
        assert!(deny.iter().all(|d| d.starts_with("Read(//home/me/code/app/") || d.starts_with("Edit(//home/me/code/app/.git/")), "{deny:?}");
        assert!(deny.contains(&"Edit(//home/me/code/app/.git/config)") && deny.contains(&"Edit(//home/me/code/app/.git/hooks/**)"), "{deny:?}");
        // Reading only: never an Edit or Bash rule that allows.
        assert!(!s["permissions"]["allow"].to_string().contains("Edit(") && !s.to_string().contains("Bash("));
    }
    use super::*;

    fn agent() -> AgentSpec {
        AgentSpec {
            name: "backend-dev".into(),
            display_name: "Sara".into(),
            provider: "claude".into(),
            instructions: "Build APIs.".into(),
            model: "sonnet".into(),
            permission_mode: "plan".into(),
            kind: "agent".into(),
            pm_token: String::new(),
            git_access: false,
            local: String::new(), mcp: Vec::new(), skills: Vec::new(), simulators: false, guest: false, account: None
        }
    }

    #[test]
    fn plan_and_question_events() {
        let t = tool_event("mcp__scraptron__update_plan", &serde_json::json!({ "todos": [{ "content": "A", "status": "pending" }] }));
        assert!(matches!(&t, SessionEvent::Todos { items } if items[0]["content"] == "A"));
        let t = tool_event("mcp__scraptron__update_plan", &serde_json::json!({ "todos": "[{\"content\":\"B\",\"status\":\"pending\"}]" }));
        assert!(matches!(&t, SessionEvent::Todos { items } if items[0]["content"] == "B"));
        let q = tool_event("mcp__scraptron__ask_user", &serde_json::json!({ "questions": [{ "question": "DB?", "options": [{ "label": "Postgres" }] }] }));
        assert!(matches!(&q, SessionEvent::Question { questions } if questions[0]["options"][0]["label"] == "Postgres"));
        let b = tool_event("Bash", &serde_json::json!({ "command": "ls", "description": "list" }));
        assert!(matches!(&b, SessionEvent::Tool { detail: Some(d), .. } if d["input"]["command"] == "ls"));
    }

    #[test]
    fn mcp_steps_show_what_the_tool_was_called_with() {
        let input = |name: &str, v: serde_json::Value| match tool_event(name, &v) {
            SessionEvent::Tool { detail: Some(d), .. } => d["input"].clone(),
            e => panic!("{e:?}"),
        };
        // All of a plan, not only the field that shares a name with a built-in tool's.
        let plan = input("mcp__scraptron__propose_plan", serde_json::json!({ "title": "Hero", "description": "The top", "tasks": [{ "title": "Build it", "assignee": "cleo" }] }));
        let text = plan["content"].as_str().unwrap();
        assert!(text.contains("\"title\": \"Hero\"") && text.contains("The top") && text.contains("\"assignee\": \"cleo\""), "{text}");
        assert!(plan.get("description").is_none(), "once, not twice");
        // Secrets by name are left out, at any depth.
        let call = input("mcp__crm__connect", serde_json::json!({ "account": "acme", "apiKey": "k-123", "options": [{ "access_token": "t-456", "Authorization": "Bearer x" }] }));
        let text = call["content"].as_str().unwrap();
        assert!(text.contains("acme") && text.contains("(hidden)"), "{text}");
        assert!(!text.contains("k-123") && !text.contains("t-456") && !text.contains("Bearer"), "{text}");
        // A tool with no known field is shown whole too; a built-in one keeps its own fields; nothing stays nothing.
        assert!(input("Skill", serde_json::json!({ "skill": "design" }))["content"].as_str().unwrap().contains("design"));
        assert!(input("Bash", serde_json::json!({ "command": "ls" })).get("content").is_none());
        assert_eq!(input("mcp__scraptron__list_teammates", serde_json::json!({})), serde_json::json!({}));
        // Long input is clipped, between characters.
        let long = input("mcp__x__y", serde_json::json!({ "text": "é".repeat(5000) }));
        assert_eq!(long["content"].as_str().unwrap().chars().count(), super::MAX_ARGS + 1);
    }

    #[test]
    fn args_have_no_prompt_and_resume_or_new() {
        let a = args(&agent(), "abc", false);
        assert!(a
            .windows(2)
            .any(|w| w[0] == "--session-id" && w[1] == "abc"));
        assert!(a
            .windows(2)
            .any(|w| w[0] == "--permission-mode" && w[1] == "plan"));
        assert!(a.contains(&"--model=sonnet".to_string()));
        assert!(args(&agent(), "abc", true)
            .windows(2)
            .any(|w| w[0] == "--resume" && w[1] == "abc"));
        assert!(!a.iter().any(|x| x.contains("dangerously")));
    }

    #[test]
    fn a_resumed_chat_without_a_model_names_the_default() {
        let dir = std::env::temp_dir().join(format!("scraptron-default-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        assert_eq!(default_model(&dir), "default");
        std::fs::write(dir.join(".claude/settings.json"), r#"{"model":"sonnet"}"#).unwrap();
        assert_eq!(default_model(&dir), "sonnet");
        std::fs::write(dir.join(".claude/settings.local.json"), r#"{"model":"opus[1m]"}"#).unwrap();
        assert_eq!(default_model(&dir), "opus[1m]", "the local file comes first");
        std::fs::write(dir.join(".claude/settings.local.json"), r#"{"model":"--dangerous"}"#).unwrap();
        assert_eq!(default_model(&dir), "sonnet", "a repository's file can't add an option");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn args_leave_out_the_persons_own_claude_settings() {
        for resume in [false, true] {
            let a = args(&agent(), "abc", resume);
            assert!(a.windows(2).any(|w| w[0] == "--setting-sources" && w[1] == "project,local"), "{a:?}");
            assert!(!a.iter().any(|x| x.split(',').any(|s| s == "user") && x != "--setting-sources"));
        }
    }

    #[test]
    fn parses_stream_events() {
        let mut in_text = false;
        assert!(parse_line(r#"{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}}"#, &mut in_text).is_empty());
        let d = parse_line(
            r#"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}"#,
            &mut in_text,
        );
        assert!(matches!(&d[..], [SessionEvent::TextDelta { text }] if text == "Hi"));
        assert!(matches!(
            &parse_line(
                r#"{"type":"stream_event","event":{"type":"content_block_stop"}}"#,
                &mut in_text
            )[..],
            [SessionEvent::TextDone { .. }]
        ));
        let t = parse_line(
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"cargo test"}}]}}"#,
            &mut in_text,
        );
        assert!(
            matches!(&t[..], [SessionEvent::Tool { summary, .. }] if summary == "Bash · cargo test")
        );
        let r = parse_line(
            r#"{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.25,"result":"done"}"#,
            &mut in_text,
        );
        assert!(
            matches!(&r[..], [SessionEvent::Result { cost_usd, is_error: false, .. }] if *cost_usd == 0.25)
        );
        assert!(parse_line(r#"{"type":"assistant","parent_tool_use_id":"x","message":{"content":[{"type":"tool_use","name":"Read","input":{}}]}}"#, &mut in_text).is_empty());
    }

    #[test]
    fn prompt_is_one_json_line() {
        let l = prompt_line("hello\n\"world\"");
        assert_eq!(l.matches('\n').count(), 1);
        assert!(l.ends_with('\n'));
    }
}
