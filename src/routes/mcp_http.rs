//! `POST /api/mcp`: Scraptron's tools for a person's own apps over HTTP (MCP's Streamable HTTP, answering each
//! message with plain JSON), for apps that connect to an address instead of starting `scraptron mcp`. The
//! caller's personal access token (checked by the guard) is used to call this server's own API back over
//! loopback, so every access check is the browser's.

use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use serde_json::Value;

use crate::access::Actor;
use crate::error::AppError;
use crate::mcp::McpConfig;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/mcp", post(mcp).get(|| async { (StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, "POST")]) }))
}

async fn mcp(State(s): State<AppState>, _actor: Actor, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let token = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).map(str::trim).unwrap_or("");
    if !token.starts_with(super::access_tokens::PREFIX) {
        return AppError::Unauthorized("Connect with an access token (Authorization: Bearer scr_…), made in Scraptron's Security page.".into()).into_response();
    }
    let cfg = McpConfig { server: format!("http://127.0.0.1:{}", s.security.port), token: token.to_string(), session: String::new(), agent: false, product_owner: false, scrum_master: false, person: true };
    let answers = tokio::task::spawn_blocking(move || match &body {
        Value::Array(batch) => {
            let all: Vec<Value> = batch.iter().filter_map(|m| crate::mcp::answer(&cfg, m)).collect();
            (!all.is_empty()).then_some(Value::Array(all))
        }
        one => crate::mcp::answer(&cfg, one),
    })
    .await
    .unwrap_or(None);
    match answers {
        Some(v) => Json(v).into_response(),
        // Only notifications: nothing to say.
        None => StatusCode::ACCEPTED.into_response(),
    }
}
