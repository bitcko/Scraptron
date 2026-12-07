// SPDX-License-Identifier: Apache-2.0
//! A person's own MCP servers (`AgentSpec::mcp`) in the shape each tool's config wants. Their tools may do
//! anything, so the agent uses them without asking only in the modes that already let it change things
//! (Accept edits, Full auto); in Ask first and Plan only, a headless run can't use them.

use serde_json::{json, Map, Value};

use crate::protocol::McpServerSpec;

/// The agent may use the servers' tools without asking.
pub fn trusted(permission_mode: &str) -> bool {
    matches!(permission_mode, "acceptEdits" | "auto")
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
}
