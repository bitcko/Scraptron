// SPDX-License-Identifier: Apache-2.0
//! The models each agent tool offers on this machine, for the model pickers in the web app.
//!
//! Claude Code has no list command, so it offers its aliases (`Tool::fixed_models`). Codex answers `model/list`
//! on its app-server, Gemini CLI prints `--list-models` and Antigravity CLI `models`. Asking them starts a program, so an answer is kept
//! for as long as the tool's version stays the same (an empty answer, say before signing in, for ten minutes).

use std::collections::BTreeMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use crate::protocol::Tools;
use crate::tools::Tool;

/// The version asked, its models, and when.
type Answer = (String, Vec<String>, Instant);

/// By tool id.
static CACHE: Mutex<BTreeMap<&'static str, Answer>> = Mutex::new(BTreeMap::new());

/// How long an empty answer is trusted before asking again.
const RETRY_EMPTY: Duration = Duration::from_secs(600);

/// The models already known for the installed versions: quick, for the first hello.
pub fn cached(tools: &mut Tools) {
    let cache = CACHE.lock().unwrap();
    for tool in Tool::ALL {
        if let (Some(version), Some((v, models, _))) = (tools.version(*tool), cache.get(tool.id())) {
            if v == version && !models.is_empty() {
                tools.models.insert(tool.id().into(), models.clone());
            }
        }
    }
}

/// The models of every installed tool, asking the tools whose version is new since the last look.
pub async fn fill(tools: &mut Tools) {
    for tool in Tool::ALL {
        let Some(version) = tools.version(*tool).map(str::to_string) else { continue };
        let known = CACHE.lock().unwrap().get(tool.id()).filter(|(v, models, at)| *v == version && (!models.is_empty() || at.elapsed() < RETRY_EMPTY)).map(|(_, m, _)| m.clone());
        let models = match known {
            Some(m) => m,
            None => {
                let m = list(*tool).await;
                CACHE.lock().unwrap().insert(tool.id(), (version, m.clone(), Instant::now()));
                m
            }
        };
        if !models.is_empty() {
            tools.models.insert(tool.id().into(), models);
        }
    }
}

/// Asks `tool` for its models. Empty when it can't say (not installed, not signed in, too slow).
async fn list(tool: Tool) -> Vec<String> {
    if let Some(fixed) = tool.fixed_models() {
        return fixed.iter().map(|m| m.to_string()).collect();
    }
    let Some(bin) = super::find(tool) else { return Vec::new() };
    let found = match tool {
        Tool::Codex => tokio::time::timeout(Duration::from_secs(30), codex(&bin)).await.unwrap_or_default(),
        Tool::Gemini => tokio::time::timeout(Duration::from_secs(30), gemini(&bin)).await.unwrap_or_default(),
        Tool::Antigravity => tokio::time::timeout(Duration::from_secs(30), antigravity(&bin)).await.unwrap_or_default(),
        Tool::Claude => Vec::new(),
    };
    let mut seen = Vec::new();
    for m in found.into_iter().filter(|m| valid(m)) {
        if !seen.contains(&m) {
            seen.push(m);
        }
    }
    seen
}

/// A model name that may go on a command line: what the web's model check accepts.
pub fn valid(m: &str) -> bool {
    m.len() <= 80
        && m.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-' | '[' | ']'))
}

/// The model a line of a chat's output says it runs on: how Claude Code (`system`/`init`) and Gemini CLI (`init`)
/// begin a turn.
pub fn said(line: &str) -> Option<String> {
    // Most lines are streamed text: those aren't read twice.
    if !line.contains("\"init\"") {
        return None;
    }
    let v = serde_json::from_str::<serde_json::Value>(line).ok()?;
    if v["type"] != "init" && !(v["type"] == "system" && v["subtype"] == "init") {
        return None;
    }
    v["model"].as_str().filter(|m| !m.is_empty()).map(str::to_string)
}

/// `model/list` on Codex's app-server: the models of its own picker (not the hidden ones).
async fn codex(bin: &Path) -> Vec<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("app-server").current_dir(std::env::temp_dir()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    super::guard::scrub(&mut cmd);
    let Ok(mut child) = cmd.spawn() else { return Vec::new() };
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else { return Vec::new() };
    let lines = [
        serde_json::json!({ "id": 1, "method": "initialize", "params": { "clientInfo": { "name": "scraptron", "title": "Scraptron", "version": env!("CARGO_PKG_VERSION") } } }),
        serde_json::json!({ "method": "initialized", "params": {} }),
        serde_json::json!({ "id": 2, "method": "model/list", "params": {} }),
    ];
    for l in lines {
        if stdin.write_all(format!("{l}\n").as_bytes()).await.is_err() {
            return Vec::new();
        }
    }
    let mut out = BufReader::new(stdout).lines();
    while let Ok(Some(line)) = out.next_line().await {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if v["id"] == 2 && v.get("method").is_none() {
            return codex_models(&v);
        }
    }
    Vec::new()
}

/// The model ids in a `model/list` answer, the default first.
pub fn codex_models(answer: &serde_json::Value) -> Vec<String> {
    let mut items: Vec<&serde_json::Value> = answer["result"]["data"].as_array().map(|a| a.iter().filter(|m| m["hidden"] != true).collect()).unwrap_or_default();
    items.sort_by_key(|m| m["isDefault"] != true);
    items.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
}

/// `gemini --list-models`.
async fn gemini(bin: &Path) -> Vec<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("--list-models").current_dir(std::env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    super::guard::scrub(&mut cmd);
    match cmd.output().await {
        Ok(out) => gemini_models(&String::from_utf8_lossy(&out.stdout)),
        Err(_) => Vec::new(),
    }
}

/// `agy models`: one model a line, its slug first.
async fn antigravity(bin: &Path) -> Vec<String> {
    let mut cmd = Command::new(bin);
    cmd.arg("models").env("AGY_CLI_OSC94", "off").current_dir(std::env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    super::guard::scrub(&mut cmd);
    match cmd.output().await {
        Ok(out) => super::antigravity::parse_models(&String::from_utf8_lossy(&out.stdout)),
        Err(_) => Vec::new(),
    }
}

/// The model ids in `gemini --list-models`: each model starts a line as `id (Name)`; its details are indented.
pub fn gemini_models(text: &str) -> Vec<String> {
    text.lines()
        .filter(|l| !l.starts_with(char::is_whitespace) && l.trim_end().ends_with(')'))
        .filter_map(|l| l.split_once(" (").map(|(id, _)| id.trim().to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_codex_and_gemini_answers() {
        let answer = serde_json::json!({ "id": 2, "result": { "data": [
            { "id": "gpt-old", "isDefault": false, "hidden": false },
            { "id": "gpt-secret", "isDefault": false, "hidden": true },
            { "id": "gpt-best", "isDefault": true, "hidden": false }
        ] } });
        assert_eq!(codex_models(&answer), ["gpt-best", "gpt-old"]);

        let text = "Available Gemini Models:\n\nauto (Auto)\n  Description:   Let Gemini CLI decide (gemini-2.5-pro)\n  Context limit: 1 tokens\n\ngemini-2.5-pro (gemini-2.5-pro)\n  Context limit: 1 tokens\n";
        assert_eq!(gemini_models(text), ["auto", "gemini-2.5-pro"]);
    }

    #[test]
    fn reads_the_model_a_chat_runs_on() {
        assert_eq!(said(r#"{"type":"system","subtype":"init","model":"claude-opus-5-5","tools":[]}"#).as_deref(), Some("claude-opus-5-5"));
        assert_eq!(said(r#"{"type":"init","session_id":"s","model":"gemini-2.5-pro"}"#).as_deref(), Some("gemini-2.5-pro"));
        // Not an agent's own words or a tool's answer that look like it.
        assert_eq!(said(r#"{"type":"assistant","message":{"content":[{"type":"text","text":"\"init\""}]},"model":"x"}"#), None);
        assert_eq!(said(r#"{"type":"system","subtype":"init"}"#), None);
        assert_eq!(said("\"init\""), None);
    }

    #[test]
    fn only_names_safe_for_a_command_line() {
        for ok in ["sonnet", "gpt-6.2-sol", "gemini-2.5-pro", "sonnet[1m]", "claude-opus-5-5"] {
            assert!(valid(ok), "{ok}");
        }
        for bad in ["", "-m", "a b", "x\"y", "a;b", "a/b"] {
            assert!(!valid(bad), "{bad:?}");
        }
    }
}
