// SPDX-License-Identifier: Apache-2.0
//! A person's own MCP servers (`AgentSpec::mcp`) in the shape each tool's config wants. Their tools may do
//! anything, so the agent uses them without asking only in the modes that already let it change things
//! (Accept edits, Auto); in Ask and Plan only, a headless run can't use them.

use serde_json::{json, Map, Value};

use crate::protocol::McpServerSpec;

/// The agent may use the servers' tools without asking.
pub fn trusted(permission_mode: &str) -> bool {
    matches!(permission_mode, "acceptEdits" | "auto")
}

/// The browser servers: the package in their arguments, and the argument that turns off the browser's own sandbox.
const BROWSERS: [(&str, &str); 2] = [("@playwright/mcp", "--no-sandbox"), ("chrome-devtools-mcp", "--chromeArg=--no-sandbox")];

/// `package`, with or without a version (`@playwright/mcp@latest`), is what `s` runs.
fn runs(s: &McpServerSpec, package: &str) -> bool {
    s.transport != "http" && s.args.iter().any(|a| a.strip_prefix(package).is_some_and(|rest| rest.is_empty() || rest.starts_with('@')))
}

/// Playwright's server keeps its page snapshots in the chat's folder.
pub fn uses_playwright(servers: &[McpServerSpec]) -> bool {
    servers.iter().any(|s| runs(s, BROWSERS[0].0))
}

/// The servers as they can run inside the worker's guard (`super::guard`): Chrome can't start its own sandbox
/// within another one, and crashes at the first page. The guard is still around it. Only for tools that run
/// inside the guard, so everywhere else the browser keeps its sandbox.
pub fn inside_guard(servers: &mut [McpServerSpec]) {
    for s in servers {
        for (package, arg) in BROWSERS {
            if runs(s, package) && !s.args.iter().any(|a| a == arg) {
                s.args.push(arg.into());
            }
        }
    }
}

/// Antigravity's `mcpServers` entries, and the names of the servers left out. Its config file sits in the chat's
/// folder and takes no variables, so a server with keys never goes in it. In Ask and Plan only none do: nobody
/// could approve their calls, and a refused call ends an Antigravity turn with nothing done.
pub fn antigravity(servers: &[McpServerSpec], permission_mode: &str) -> (Map<String, Value>, Vec<String>) {
    let (go, left): (Vec<_>, Vec<_>) = servers.iter().partition(|s| trusted(permission_mode) && s.env.is_empty());
    let entries = go
        .into_iter()
        .map(|s| (s.name.clone(), if s.transport == "http" { json!({ "serverUrl": s.url }) } else { json!({ "command": s.command, "args": s.args }) }))
        .collect();
    (entries, left.into_iter().map(|s| s.name.clone()).collect())
}

/// Claude Code's `mcpServers` entries (in the session's owner-only `--mcp-config` file).
pub fn claude(servers: &[McpServerSpec]) -> Map<String, Value> {
    servers
        .iter()
        .map(|s| {
            let v = if s.transport == "http" { json!({ "type": "http", "url": s.url, "headers": s.env }) } else { json!({ "command": s.command, "args": s.args, "env": s.env }) };
            (s.name.clone(), v)
        })
        .collect()
}

/// What Claude Code may use without asking: each server's tools, when trusted.
pub fn claude_allowed(servers: &[McpServerSpec], permission_mode: &str) -> Vec<String> {
    if !trusted(permission_mode) {
        return vec![];
    }
    servers.iter().map(|s| format!("mcp__{}", s.name)).collect()
}

/// Codex's `mcp_servers` entries for the thread's config.
pub fn codex(servers: &[McpServerSpec], permission_mode: &str) -> Map<String, Value> {
    servers
        .iter()
        .map(|s| {
            let mut v = if s.transport == "http" { json!({ "url": s.url, "http_headers": s.env }) } else { json!({ "command": s.command, "args": s.args, "env": s.env }) };
            if trusted(permission_mode) {
                v["default_tools_approval_mode"] = json!("approve");
            }
            (s.name.clone(), v)
        })
        .collect()
}

/// Gemini's `mcpServers` entries (in the chat folder's settings, which agents can read), with each secret as
/// a `$VAR` and the values to put in the process's environment.
pub fn gemini(servers: &[McpServerSpec], permission_mode: &str) -> (Map<String, Value>, Vec<(String, String)>) {
    let mut env_out = vec![];
    let entries = servers
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let vars: Map<String, Value> = s
                .env
                .iter()
                .enumerate()
                .map(|(j, (k, v))| {
                    let var = format!("SCRAPTRON_MCP_{i}_{j}");
                    env_out.push((var.clone(), v.clone()));
                    (k.clone(), Value::String(format!("${var}")))
                })
                .collect();
            let mut v = if s.transport == "http" { json!({ "httpUrl": s.url, "headers": vars }) } else { json!({ "command": s.command, "args": s.args, "env": vars }) };
            v["trust"] = json!(trusted(permission_mode));
            (s.name.clone(), v)
        })
        .collect();
    (entries, env_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn servers() -> Vec<McpServerSpec> {
        vec![
            McpServerSpec { name: "github".into(), transport: "stdio".into(), command: "npx".into(), args: vec!["-y".into(), "@modelcontextprotocol/server-github".into()], env: [("GITHUB_TOKEN".to_string(), "ghp_secret".to_string())].into(), ..Default::default() },
            McpServerSpec { name: "docs".into(), transport: "http".into(), url: "https://mcp.example.com/mcp".into(), env: [("Authorization".to_string(), "Bearer k".to_string())].into(), ..Default::default() },
        ]
    }

    #[test]
    fn each_tool_gets_its_shape_and_asks_unless_trusted() {
        let c = claude(&servers());
        assert_eq!(c["github"]["args"][1], "@modelcontextprotocol/server-github");
        assert_eq!(c["docs"]["type"], "http");
        assert_eq!(claude_allowed(&servers(), "acceptEdits"), ["mcp__github", "mcp__docs"]);
        assert!(claude_allowed(&servers(), "manual").is_empty() && claude_allowed(&servers(), "plan").is_empty());

        let x = codex(&servers(), "auto");
        assert_eq!(x["docs"]["http_headers"]["Authorization"], "Bearer k");
        assert_eq!(x["github"]["default_tools_approval_mode"], "approve");
        assert!(codex(&servers(), "plan")["github"].get("default_tools_approval_mode").is_none());

        let (g, env) = gemini(&servers(), "manual");
        assert_eq!(g["github"]["env"]["GITHUB_TOKEN"], "$SCRAPTRON_MCP_0_0", "the file names a variable, never the secret");
        assert!(!g.iter().any(|(_, v)| v.to_string().contains("ghp_secret")));
        assert_eq!(g["docs"]["httpUrl"], "https://mcp.example.com/mcp");
        assert_eq!(g["github"]["trust"], false);
        assert!(env.contains(&("SCRAPTRON_MCP_0_0".into(), "ghp_secret".into())));
    }

    fn runs_npx(name: &str, args: &[&str]) -> McpServerSpec {
        McpServerSpec { name: name.into(), transport: "stdio".into(), command: "npx".into(), args: args.iter().map(|a| a.to_string()).collect(), ..Default::default() }
    }

    #[test]
    fn antigravity_gets_servers_without_keys_and_only_when_trusted() {
        let mut all = servers();
        all.push(runs_npx("playwright", &["-y", "@playwright/mcp@latest"]));
        all.push(McpServerSpec { name: "context7".into(), transport: "http".into(), url: "https://mcp.context7.com/mcp".into(), ..Default::default() });
        let (go, left) = antigravity(&all, "acceptEdits");
        assert_eq!(go.keys().collect::<Vec<_>>(), ["context7", "playwright"]);
        assert_eq!(go["context7"], json!({ "serverUrl": "https://mcp.context7.com/mcp" }));
        assert_eq!(go["playwright"], json!({ "command": "npx", "args": ["-y", "@playwright/mcp@latest"] }));
        assert_eq!(left, ["github", "docs"], "keys never reach the chat's folder");
        assert!(!json!(go).to_string().contains("ghp_secret"));
        for m in ["manual", "plan"] {
            assert!(antigravity(&all, m).0.is_empty(), "{m}: nobody could approve a call");
        }
    }

    #[test]
    fn browsers_start_inside_the_guard() {
        let mut s = vec![
            runs_npx("playwright", &["-y", "@playwright/mcp@latest", "--headless"]),
            runs_npx("devtools", &["-y", "chrome-devtools-mcp"]),
            runs_npx("other", &["-y", "@playwright/mcp-like"]),
        ];
        inside_guard(&mut s);
        inside_guard(&mut s);
        assert_eq!(s[0].args, ["-y", "@playwright/mcp@latest", "--headless", "--no-sandbox"], "once");
        assert_eq!(s[1].args, ["-y", "chrome-devtools-mcp", "--chromeArg=--no-sandbox"]);
        assert_eq!(s[2].args, ["-y", "@playwright/mcp-like"], "only the browsers");
        assert!(uses_playwright(&s) && !uses_playwright(&s[1..]));
    }
}
