//! Scraptron for a person's own agent apps (Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor, VS Code):
//! `scraptron mcp` with `SCRAPTRON_MCP_MODE=person`. The tools call the ordinary `/api` as that person, with
//! their personal access token (`SCRAPTRON_ACCESS_TOKEN`), so they see and do only what the person may, and a
//! read-only token can't change anything.

use serde_json::{json, Value};

use crate::mcp::McpConfig;

/// The tools, in the order an app shows them.
pub fn tools() -> Value {
    let id = |what: &str| json!({ "type": "string", "description": format!("The {what}'s id.") });
    json!([
        {
            "name": "list_projects",
            "description": "Your Scraptron projects: id, name, status and your role on each. Start here to find a project's id.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "list_agents",
            "description": "The AI agents you can work with: id, name, role and the tool each runs on.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "list_tasks",
            "description": "Tasks on the board, newest first: id, title, status, priority, project and who works on it. Narrow by project, status (backlog, proposed, approved, queued, running, review, done, rejected, failed) or agent.",
            "inputSchema": {
                "type": "object",
                "properties": { "project_id": id("project"), "status": { "type": "string" }, "agent_id": id("agent") },
                "additionalProperties": false
            }
        },
        {
            "name": "get_task",
            "description": "One task in full: its description, what it waits for, its chats and review.",
            "inputSchema": { "type": "object", "properties": { "task_id": id("task") }, "required": ["task_id"], "additionalProperties": false }
        },
        {
            "name": "add_task",
            "description": "Add a task to a project's board (it goes to the backlog unless you say otherwise). Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "project_id": id("project"),
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "priority": { "type": "string", "enum": ["high", "normal", "low"] },
                    "agent_id": { "type": "string", "description": "The agent to give it to (from list_agents)." }
                },
                "required": ["project_id", "title"],
                "additionalProperties": false
            }
        },
        {
            "name": "move_task",
            "description": "Move a task to another column, as on the board: to running starts it, review to done accepts it, review to running sends it back (say what to change in `comment`). Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": { "task_id": id("task"), "status": { "type": "string" }, "comment": { "type": "string" } },
                "required": ["task_id", "status"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_chats",
            "description": "Chats with agents, newest first: id, agent, project, title and status (running, idle, stopped, failed).",
            "inputSchema": {
                "type": "object",
                "properties": { "project_id": id("project"), "agent_id": id("agent") },
                "additionalProperties": false
            }
        },
        {
            "name": "read_chat",
            "description": "What was said in a chat lately (the last `last` messages, 20 unless you say), and whether the agent is still working.",
            "inputSchema": {
                "type": "object",
                "properties": { "chat_id": id("chat"), "last": { "type": "integer" } },
                "required": ["chat_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "start_chat",
            "description": "Start a chat with an agent on a project: it begins working on `prompt` on one of your machines. Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": { "agent_id": id("agent"), "project_id": id("project"), "prompt": { "type": "string" } },
                "required": ["agent_id", "project_id", "prompt"],
                "additionalProperties": false
            }
        },
        {
            "name": "message_chat",
            "description": "Send a message in a chat. If the agent is working, it waits and goes at the end of its turn. Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": { "chat_id": id("chat"), "message": { "type": "string" } },
                "required": ["chat_id", "message"],
                "additionalProperties": false
            }
        },
        {
            "name": "ask_manager",
            "description": "Message your CEO Manager, the agent that plans work and gives it to the team. Leave out `chat_id` to start a new conversation; its answer arrives in that chat (read it with read_chat). Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": { "message": { "type": "string" }, "chat_id": { "type": "string", "description": "A conversation with the manager to go on with." } },
                "required": ["message"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_plans",
            "description": "Plans the CEO Manager proposed: each with its tasks, waiting for your approval or decided.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "decide_plan",
            "description": "Approve or reject tasks of a plan. Approved tasks start, or wait for a machine with room. Needs a token that may read and write.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "plan_id": id("plan"),
                    "decisions": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": { "task_id": { "type": "string" }, "approve": { "type": "boolean" } },
                            "required": ["task_id", "approve"],
                            "additionalProperties": false
                        }
                    }
                },
                "required": ["plan_id", "decisions"],
                "additionalProperties": false
            }
        }
    ])
}

/// An id from the arguments, safe to put in a path.
fn uuid_arg(args: &Value, key: &str) -> Result<String, String> {
    let v = args[key].as_str().unwrap_or("").trim();
    if v.len() == 36 && v.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        Ok(v.to_string())
    } else {
        Err(format!("`{key}` must be an id (36 characters, from a list_ tool)."))
    }
}

fn text_arg(args: &Value, key: &str) -> Result<String, String> {
    match args[key].as_str().map(str::trim) {
        Some(t) if !t.is_empty() => Ok(t.to_string()),
        _ => Err(format!("`{key}` is needed, as text.")),
    }
}

/// Only the fields an app needs from each row, so answers stay short.
fn pick(v: Value, keys: &[&str]) -> Value {
    match v {
        Value::Array(rows) => Value::Array(rows.into_iter().map(|r| pick(r, keys)).collect()),
        Value::Object(m) => Value::Object(m.into_iter().filter(|(k, _)| keys.contains(&k.as_str())).collect()),
        other => other,
    }
}

/// `?a=b&c=d` from the arguments that are set (ids only, so nothing needs escaping).
fn query(args: &Value, pairs: &[(&str, &str)]) -> Result<String, String> {
    let mut q = vec![];
    for (arg, param) in pairs {
        if args[*arg].is_string() {
            let v = if *arg == "status" { text_arg(args, arg)? } else { uuid_arg(args, arg)? };
            if !v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return Err(format!("`{arg}` has characters it can't have."));
            }
            q.push(format!("{param}={v}"));
        }
    }
    Ok(if q.is_empty() { String::new() } else { format!("?{}", q.join("&")) })
}

pub fn call(cfg: &McpConfig, name: &str, args: &Value) -> Result<Value, String> {
    let api = |method: &str, path: &str, body: Option<Value>| request(cfg, method, path, body);
    match name {
        "list_projects" => Ok(pick(api("GET", "/projects", None)?, &["id", "name", "status", "description", "my_role", "workspace_kind"])),
        "list_agents" => Ok(pick(api("GET", "/agents", None)?, &["id", "name", "display_name", "role", "provider", "model"])),
        "list_tasks" => {
            let q = query(args, &[("project_id", "project_id"), ("status", "status"), ("agent_id", "assignee_id")])?;
            Ok(pick(api("GET", &format!("/tasks{q}"), None)?, &["id", "title", "status", "priority", "kind", "project_id", "project_name", "assignee_name", "labels", "due_at"]))
        }
        "get_task" => api("GET", &format!("/tasks/{}", uuid_arg(args, "task_id")?), None),
        "add_task" => {
            let mut body = json!({ "project_id": uuid_arg(args, "project_id")?, "title": text_arg(args, "title")? });
            for k in ["description", "priority"] {
                if let Some(v) = args[k].as_str() {
                    body[k] = json!(v);
                }
            }
            if args["agent_id"].is_string() {
                body["assignee_id"] = json!(uuid_arg(args, "agent_id")?);
            }
            Ok(pick(api("POST", "/tasks", Some(body))?, &["id", "title", "status", "project_id"]))
        }
        "move_task" => {
            let mut body = json!({ "status": text_arg(args, "status")? });
            if let Some(c) = args["comment"].as_str() {
                body["comment"] = json!(c);
            }
            api("POST", &format!("/tasks/{}/move", uuid_arg(args, "task_id")?), Some(body))
        }
        "list_chats" => {
            let q = query(args, &[("project_id", "project_id"), ("agent_id", "agent_id")])?;
            Ok(pick(api("GET", &format!("/sessions{q}"), None)?, &["id", "agent_name", "project_name", "title", "status", "updated_at"]))
        }
        "read_chat" => {
            let last = args["last"].as_u64().unwrap_or(20).clamp(1, 200) as usize;
            let v = api("GET", &format!("/sessions/{}", uuid_arg(args, "chat_id")?), None)?;
            let messages = v["messages"].as_array().cloned().unwrap_or_default();
            let from = messages.len().saturating_sub(last);
            Ok(json!({
                "chat": pick(v["session"].clone(), &["id", "agent_name", "project_name", "title", "status"]),
                "messages": pick(Value::Array(messages[from..].to_vec()), &["role", "text", "created_at"]),
            }))
        }
        "start_chat" => {
            let body = json!({ "agent_id": uuid_arg(args, "agent_id")?, "project_id": uuid_arg(args, "project_id")?, "prompt": text_arg(args, "prompt")? });
            Ok(pick(api("POST", "/sessions", Some(body))?, &["id", "agent_name", "project_name", "status"]))
        }
        "message_chat" => {
            let v = api("POST", &format!("/sessions/{}/messages", uuid_arg(args, "chat_id")?), Some(json!({ "prompt": text_arg(args, "message")? })))?;
            Ok(pick(v, &["id", "status"]))
        }
        "ask_manager" => {
            let mut body = json!({ "prompt": text_arg(args, "message")? });
            if args["chat_id"].is_string() {
                body["session_id"] = json!(uuid_arg(args, "chat_id")?);
            }
            let v = api("POST", "/manager/chat", Some(body))?;
            Ok(json!({ "chat_id": v["id"], "status": v["status"], "note": "The manager answers in this chat: read it with read_chat." }))
        }
        "list_plans" => api("GET", "/plans", None),
        "decide_plan" => {
            let plan = uuid_arg(args, "plan_id")?;
            let Some(list) = args["decisions"].as_array().filter(|l| !l.is_empty()) else {
                return Err("`decisions` is needed: a list of { task_id, approve }.".into());
            };
            let mut tasks = vec![];
            for d in list {
                let approve = d["approve"].as_bool().ok_or("each decision needs `approve`: true or false.")?;
                tasks.push(json!({ "task_id": uuid_arg(d, "task_id")?, "approve": approve }));
            }
            api("POST", &format!("/plans/{plan}/decide"), Some(json!({ "tasks": tasks })))
        }
        other => Err(format!("unknown tool {other}")),
    }
}

/// A call to Scraptron's `/api` as the token's person.
fn request(cfg: &McpConfig, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(60)).build();
    let req = agent.request(method, &format!("{}/api{path}", cfg.server.trim_end_matches('/'))).set("Authorization", &format!("Bearer {}", cfg.token));
    let res = match body {
        Some(b) => req.send_json(b),
        None => req.call(),
    };
    match res {
        Ok(r) if r.status() == 204 => Ok(json!({ "done": true })),
        Ok(r) => r.into_json::<Value>().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(_, r)) => Err(crate::mcp::status_error(r)),
        Err(e) => Err(format!("cannot reach Scraptron at {}: {e}. Is it running?", cfg.server)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_has_a_closed_schema_and_a_call() {
        let list = tools();
        let names: Vec<&str> = list.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names.len(), 13);
        let mut d = names.clone();
        d.sort();
        d.dedup();
        assert_eq!(d.len(), names.len(), "no tool twice");
        for t in list.as_array().unwrap() {
            assert_eq!(t["inputSchema"]["additionalProperties"], json!(false), "{}", t["name"]);
        }
        // Nothing reaches the server with a bad id: these fail before any request.
        let cfg = McpConfig { server: "http://127.0.0.1:9".into(), token: "scr_x".into(), session: String::new(), agent: false, product_owner: false, scrum_master: false, person: true };
        let e = call(&cfg, "get_task", &json!({ "task_id": "../users" })).unwrap_err();
        assert!(e.contains("`task_id` must be an id"), "{e}");
        assert!(call(&cfg, "list_tasks", &json!({ "status": "done&x=1" })).unwrap_err().contains("characters"));
        assert!(call(&cfg, "add_task", &json!({ "project_id": "11111111-2222-4333-8444-555555555555" })).unwrap_err().contains("`title`"));
        assert!(call(&cfg, "decide_plan", &json!({ "plan_id": "11111111-2222-4333-8444-555555555555", "decisions": [] })).unwrap_err().contains("decisions"));
        assert!(call(&cfg, "nope", &json!({})).unwrap_err().contains("unknown tool"));
    }

    #[test]
    fn answers_keep_only_what_apps_need() {
        let rows = json!([{ "id": "a", "title": "T", "secret_thing": 1 }]);
        assert_eq!(pick(rows, &["id", "title"]), json!([{ "id": "a", "title": "T" }]));
        assert_eq!(query(&json!({ "project_id": "11111111-2222-4333-8444-555555555555", "status": "review" }), &[("project_id", "project_id"), ("status", "status")]).unwrap(), "?project_id=11111111-2222-4333-8444-555555555555&status=review");
        assert_eq!(query(&json!({}), &[("project_id", "project_id")]).unwrap(), "");
    }
}
