// SPDX-License-Identifier: Apache-2.0
//! Models that run on this machine (Ollama, LM Studio), for agents that should not send code anywhere.
//! Only models that can call tools are offered: an agent without tools can't read or change files.
//!
//! Claude Code reaches them through their Anthropic-compatible API (`ANTHROPIC_BASE_URL`), Codex through
//! its own `ollama` and `lmstudio` providers.

use std::time::Duration;

use serde_json::{json, Value};
use tokio::process::Command;

use crate::protocol::LocalModel;

/// The local model servers Scraptron knows, as agents name them.
pub const PROVIDERS: &[&str] = &["ollama", "lmstudio"];

/// Where `provider` listens on this machine. `SCRAPTRON_OLLAMA_URL` / `SCRAPTRON_LMSTUDIO_URL` move it;
/// Ollama's own `OLLAMA_HOST` is understood too.
pub fn base_url(provider: &str) -> String {
    let (own, default) = match provider {
        "lmstudio" => ("SCRAPTRON_LMSTUDIO_URL", "http://127.0.0.1:1234"),
        _ => ("SCRAPTRON_OLLAMA_URL", "http://127.0.0.1:11434"),
    };
    if let Some(u) = std::env::var(own).ok().filter(|v| !v.trim().is_empty()) {
        return u.trim().trim_end_matches('/').to_string();
    }
    if provider == "ollama" {
        if let Some(h) = std::env::var("OLLAMA_HOST").ok().filter(|v| !v.trim().is_empty()) {
            return ollama_host(&h);
        }
    }
    default.to_string()
}

/// `OLLAMA_HOST` as a URL: it may lack the scheme or the port, and a server listening everywhere is
/// reached on this machine's own address.
fn ollama_host(h: &str) -> String {
    let h = h.trim().trim_end_matches('/');
    let (scheme, rest) = match h.split_once("://") {
        Some((s, r)) => (s, r),
        None => ("http", h),
    };
    let rest = rest.replace("0.0.0.0", "127.0.0.1");
    let rest = if rest.rsplit_once(':').is_some_and(|(_, p)| p.chars().all(|c| c.is_ascii_digit())) && !rest.ends_with(']') {
        rest
    } else {
        format!("{rest}:11434")
    };
    format!("{scheme}://{rest}")
}

/// A model name that is safe on a command line and in a TOML string.
pub fn valid_model(m: &str) -> bool {
    crate::validate::is_local_model(m)
}

/// The tool-capable models of every local model server that answers. Quick when none runs.
pub async fn detect() -> Vec<LocalModel> {
    tokio::task::spawn_blocking(|| {
        let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_millis(500)).timeout(Duration::from_secs(5)).build();
        let mut all = Vec::new();
        for name in ollama(&agent, &base_url("ollama")) {
            all.push(LocalModel { provider: "ollama".into(), name });
        }
        for name in lmstudio(&agent, &base_url("lmstudio")) {
            all.push(LocalModel { provider: "lmstudio".into(), name });
        }
        all
    })
    .await
    .unwrap_or_default()
}

/// Ollama's installed models whose capabilities include tools (`/api/tags`, then `/api/show` for each).
fn ollama(agent: &ureq::Agent, base: &str) -> Vec<String> {
    let Ok(tags) = agent.get(&format!("{base}/api/tags")).call().and_then(|r| Ok(r.into_json::<Value>()?)) else { return Vec::new() };
    let mut out: Vec<String> = tags["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["name"].as_str().or(m["model"].as_str()))
        .filter(|n| valid_model(n))
        .filter(|n| {
            agent
                .post(&format!("{base}/api/show"))
                .send_json(json!({ "model": n }))
                .ok()
                .and_then(|r| r.into_json::<Value>().ok())
                .is_some_and(|v| v["capabilities"].as_array().is_some_and(|c| c.iter().any(|x| x == "tools")))
        })
        .map(String::from)
        .collect();
    out.sort();
    out
}

/// LM Studio's language models that can use tools (`/api/v0/models`).
fn lmstudio(agent: &ureq::Agent, base: &str) -> Vec<String> {
    let Ok(v) = agent.get(&format!("{base}/api/v0/models")).call().and_then(|r| Ok(r.into_json::<Value>()?)) else { return Vec::new() };
    let mut out: Vec<String> = v["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["type"].as_str().is_none_or(|t| t == "llm" || t == "vlm"))
        .filter(|m| m["capabilities"].as_array().is_some_and(|c| c.iter().any(|x| x == "tool_use")))
        .filter_map(|m| m["id"].as_str())
        .filter(|n| valid_model(n))
        .map(String::from)
        .collect();
    out.sort();
    out
}

/// Points Claude Code at the local server: its Anthropic-compatible API, the model for every role
/// (Claude Code asks a small model for titles and summaries), and no traffic to Anthropic.
pub fn claude_env(cmd: &mut Command, provider: &str, model: &str) {
    cmd.env("ANTHROPIC_BASE_URL", base_url(provider))
        // Local servers want some key, and ignore it.
        .env("ANTHROPIC_AUTH_TOKEN", provider)
        .env("ANTHROPIC_API_KEY", "")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    for k in ["ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL"] {
        cmd.env(k, model);
    }
}

/// `codex app-server` settings for a local provider. Codex knows `ollama` and `lmstudio` itself.
pub fn codex_args(provider: &str, model: &str) -> Vec<String> {
    if !PROVIDERS.contains(&provider) || !valid_model(model) {
        return Vec::new();
    }
    vec!["-c".into(), format!("model_provider=\"{provider}\""), "-c".into(), format!("model=\"{model}\"")]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names() {
        for ok in ["qwen3:8b", "gpt-oss:20b", "hf.co/bartowski/Qwen2.5-7B-GGUF:Q4_K_M", "llama3.1", "openai/gpt-oss-20b"] {
            assert!(valid_model(ok), "{ok}");
        }
        for bad in ["", "-c", "a b", "x\"y", "a;b", "a$b", "a\nb"] {
            assert!(!valid_model(bad), "{bad:?}");
        }
    }

    #[test]
    fn ollama_host_forms() {
        assert_eq!(ollama_host("0.0.0.0"), "http://127.0.0.1:11434");
        assert_eq!(ollama_host("127.0.0.1:9999"), "http://127.0.0.1:9999");
        assert_eq!(ollama_host("http://box.local:11434/"), "http://box.local:11434");
        assert_eq!(ollama_host("https://box.local"), "https://box.local:11434");
    }

    #[test]
    fn codex_settings() {
        assert_eq!(codex_args("ollama", "qwen3:8b"), ["-c", "model_provider=\"ollama\"", "-c", "model=\"qwen3:8b\""]);
        assert!(codex_args("oss", "qwen3:8b").is_empty());
        assert!(codex_args("ollama", "a\"b").is_empty());
    }

    /// One whole HTTP request: the head, then as much body as it says.
    fn read_request(s: &mut std::net::TcpStream) -> String {
        use std::io::Read;
        let mut got = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = s.read(&mut buf).unwrap_or(0);
            if n == 0 {
                break;
            }
            got.extend_from_slice(&buf[..n]);
            let text = String::from_utf8_lossy(&got).to_string();
            if let Some((head, body)) = text.split_once("\r\n\r\n") {
                let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                if body.len() >= len {
                    return text;
                }
            }
        }
        String::from_utf8_lossy(&got).to_string()
    }

    /// A stand-in Ollama: two models, one that can use tools.
    #[tokio::test]
    async fn finds_only_models_with_tools() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            use std::io::Write;
            for s in listener.incoming().flatten().take(3) {
                let mut s = s;
                let req = read_request(&mut s);
                let body = if req.starts_with("GET /api/tags") {
                    r#"{"models":[{"name":"qwen3:8b"},{"name":"gemma3:270m"}]}"#
                } else if req.contains("qwen3") {
                    r#"{"capabilities":["completion","tools"]}"#
                } else {
                    r#"{"capabilities":["completion"]}"#
                };
                let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        let found = tokio::task::spawn_blocking(move || ollama(&ureq::AgentBuilder::new().timeout(Duration::from_secs(5)).build(), &base)).await.unwrap();
        assert_eq!(found, ["qwen3:8b"]);
    }
}
