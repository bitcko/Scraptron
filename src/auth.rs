//! Request guard and sign-in.
//!
//! - **Browsers** sign in with email and password and get an HttpOnly, SameSite=Strict cookie
//!   (`scraptron_session`). Only a hash of it is stored.
//! - **Local tools** on this Mac may send the token from `~/.scraptron/token` (`X-Scraptron-Token`); they act as
//!   the first admin. Not accepted on the network listener.
//! - **The manager's tools** (`scraptron mcp`) send their own token, which opens only `/api/pm/*`.
//! - **Workers** authenticate on their socket with their own token.
//!
//! On this Mac's listener the `Host` must be ours (DNS rebinding). On the network listener the
//! `Origin`, when sent, must match the `Host`. Cross-site writes are refused everywhere.

use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::body::Body;
use axum::extract::{ConnectInfo, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::access::Actor;
use crate::error::AppError;
use crate::state::AppState;

pub const TOKEN_HEADER: &str = "x-scraptron-token";
pub const COOKIE: &str = "scraptron_session";
/// How long a sign-in lasts.
pub const SESSION_DAYS: i64 = 30;

/// Set on requests that came in through the network listener (other people's browsers).
#[derive(Debug, Clone, Copy)]
pub struct ViaNetwork;

/// The request came with a token (the local one or an access token), not from a signed-in browser.
#[derive(Clone, Copy)]
pub struct WithToken;

/// The manager conversation whose tools (`scraptron mcp`) made this request.
#[derive(Debug, Clone, Copy)]
pub struct PmSession(pub Uuid);

/// The caller's address, when known.
#[derive(Debug, Clone, Copy)]
pub struct ClientIp(pub Option<IpAddr>);

/// A fresh random token (hex, 48 chars).
pub fn new_token() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha256_hex(s: &str) -> String {
    sha256_hex_bytes(s.as_bytes())
}

pub fn sha256_hex_bytes(b: &[u8]) -> String {
    Sha256::digest(b).iter().map(|b| format!("{b:02x}")).collect()
}

/// Compares in constant time (hash both, compare digests).
pub fn token_matches(given: &str, expected: &str) -> bool {
    let a = Sha256::digest(given.as_bytes());
    let b = Sha256::digest(expected.as_bytes());
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub async fn hash_password(password: String) -> anyhow::Result<String> {
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|h| h.to_string())
            .map_err(|e| anyhow::anyhow!("hash password: {e}"))
    })
    .await?
}

/// Checked when there is no such account, so a wrong email takes as long as a wrong password.
static DUMMY_HASH: std::sync::OnceLock<String> = std::sync::OnceLock::new();

pub async fn verify_password(password: String, hash: Option<String>) -> bool {
    tokio::task::spawn_blocking(move || {
        let real = hash.is_some();
        let hash = hash.unwrap_or_else(|| {
            DUMMY_HASH
                .get_or_init(|| {
                    let salt = SaltString::generate(&mut OsRng);
                    Argon2::default().hash_password(b"not a password", &salt).map(|h| h.to_string()).unwrap_or_default()
                })
                .clone()
        });
        let ok = PasswordHash::new(&hash)
            .map(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
            .unwrap_or(false);
        ok && real
    })
    .await
    .unwrap_or(false)
}

/// `Set-Cookie` for a new sign-in.
/// `Set-Cookie` for a new sign-in; `secure` when the app is served over HTTPS.
pub fn session_cookie(token: &str, secure: bool) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{}",
        SESSION_DAYS * 24 * 3600,
        if secure { "; Secure" } else { "" }
    ))
    .expect("cookie is ASCII")
}

pub fn clear_cookie(secure: bool) -> HeaderValue {
    HeaderValue::from_static(if secure {
        "scraptron_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure"
    } else {
        "scraptron_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
    })
}

/// The caller behind the proxy (hosted mode): the last address the proxy added to X-Forwarded-For.
fn forwarded_ip(headers: &HeaderMap) -> Option<IpAddr> {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .and_then(|v| v.trim().parse().ok())
}

pub fn cookie_value(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| kv.trim().strip_prefix("scraptron_session=").map(str::to_string))
        .filter(|v| !v.is_empty())
}

/// Creates a sign-in for `user_id`; returns the cookie value.
pub async fn start_auth_session(db: &sqlx::PgPool, user_id: Uuid) -> Result<String, sqlx::Error> {
    let token = new_token();
    sqlx::query("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))")
        .bind(sha256_hex(&token))
        .bind(user_id)
        .bind(SESSION_DAYS as i32)
        .execute(db)
        .await?;
    Ok(token)
}

#[derive(sqlx::FromRow)]
struct ActorRow {
    id: Uuid,
    email: String,
    name: String,
    role: String,
}

impl From<ActorRow> for Actor {
    fn from(r: ActorRow) -> Self {
        Actor { id: r.id, email: r.email, name: r.name, admin: r.role == "admin" }
    }
}

async fn actor_from_cookie(db: &sqlx::PgPool, token: &str) -> Result<Option<Actor>, sqlx::Error> {
    let row: Option<ActorRow> = sqlx::query_as(
        "SELECT u.id, u.email, u.name, u.role FROM auth_sessions a JOIN users u ON u.id = a.user_id
         WHERE a.token_hash = $1 AND a.expires_at > now() AND (u.expires_at IS NULL OR u.expires_at > now())",
    )
    .bind(sha256_hex(token))
    .fetch_optional(db)
    .await?;
    Ok(row.map(Actor::from))
}

/// The first admin (the owner who set up this server); local tools act as them.
pub async fn first_admin(db: &sqlx::PgPool) -> Result<Option<Actor>, sqlx::Error> {
    let row: Option<ActorRow> = sqlx::query_as("SELECT id, email, name, role FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1")
        .fetch_optional(db)
        .await?;
    Ok(row.map(Actor::from))
}

pub async fn actor_by_id(db: &sqlx::PgPool, id: Uuid) -> Result<Option<Actor>, sqlx::Error> {
    let row: Option<ActorRow> = sqlx::query_as("SELECT id, email, name, role FROM users WHERE id = $1 AND (expires_at IS NULL OR expires_at > now())").bind(id).fetch_optional(db).await?;
    Ok(row.map(Actor::from))
}

/// Bodies that are files, not JSON: a recording, an attachment. Their content types aren't ones a plain
/// form or link can send from another website (the browser asks first), so taking them adds no way in.
fn raw_body(path: &str, content_type: &str) -> bool {
    match path {
        "/api/speech/transcribe" => content_type == "audio/wav",
        "/api/uploads" => content_type == "application/octet-stream",
        _ => false,
    }
}

/// Paths anyone may call (they check what they need themselves).
fn public(path: &str) -> bool {
    matches!(
        path,
        "/api/health" | "/api/worker/connect" | "/api/auth/status" | "/api/auth/setup" | "/api/auth/login" | "/api/auth/logout"
    ) || path.starts_with("/api/invites/")
        // A worker fetching a chat's file checks its own token.
        || path.starts_with("/api/worker/uploads/")
        || matches!(path, "/api/auth/login/2fa" | "/api/auth/forgot" | "/api/contact")
        || path.starts_with("/api/auth/reset/")
}

pub async fn guard(State(state): State<AppState>, mut req: Request<Body>, next: Next) -> Response {
    let method = req.method().to_string();
    let path = req.uri().path().to_string();
    // The website's contact form, sent from the visitor's browser on another origin (a static page).
    let website = state
        .security
        .contact_origin(&path, req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()))
        .and_then(|o| HeaderValue::from_str(o).ok());
    if let (Some(o), true) = (&website, req.method() == Method::OPTIONS) {
        return contact_preflight(o.clone());
    }
    let mut res = match check(&state, &mut req).await {
        Ok(()) => whole(next.run(req)).await,
        Err(e) => e.into_response(),
    };
    if let Some(o) = website {
        let h = res.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
        h.append(header::VARY, HeaderValue::from_static("origin"));
    }
    if res.status().is_server_error() && path.starts_with("/api/") && path != "/api/health" {
        let note = res.extensions().get::<crate::routes::health::ErrorNote>().cloned();
        crate::routes::health::record(&state, &method, &path, res.status().as_u16(), note.as_ref()).await;
    }
    res
}

/// The browser's question before the contact form posts JSON from the website: only POST, only `content-type`.
fn contact_preflight(origin: HeaderValue) -> Response {
    let mut res = StatusCode::NO_CONTENT.into_response();
    let h = res.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("POST"));
    h.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("content-type"));
    h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("86400"));
    h.insert(header::VARY, HeaderValue::from_static("origin"));
    res
}

async fn check(state: &AppState, req: &mut Request<Body>) -> Result<(), AppError> {
    let sec = &state.security;
    let network = req.extensions().get::<ViaNetwork>().is_some();
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    let ip = if sec.public.is_some() { forwarded_ip(req.headers()).or(peer) } else { peer };
    req.extensions_mut().insert(ClientIp(ip));
    // Hosted: the local token works only from the server itself (e.g. `docker compose exec`), never through the proxy.
    let local_peer = peer.is_some_and(|p| p.is_loopback()) && req.headers().get("x-forwarded-for").is_none();
    // Connections opened before the network listener was turned off may still be alive.
    if network && state.app_net.address().is_none() {
        return Err(AppError::Forbidden("Scraptron is not open to the network right now.".into()));
    }
    let headers = req.headers();

    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    // The website's contact form: its own origin, only for that one path (no cookie or token goes with it).
    let website = sec.contact_origin(req.uri().path(), origin).is_some();
    if network {
        // Other people's browsers use whatever name reaches this Mac; the page must be its own origin.
        if let Some(o) = origin {
            if o != format!("http://{host}") && o != format!("https://{host}") {
                return Err(AppError::Forbidden("Forbidden origin.".into()));
            }
        }
    } else {
        // DNS rebinding: the Host must be ours.
        if !sec.allowed_hosts.iter().any(|h| h == host) {
            return Err(AppError::Forbidden("Forbidden host.".into()));
        }
        // Other websites: a browser always sends Origin on cross-site requests and on POST.
        if let Some(o) = origin.filter(|_| !website) {
            if !sec.allowed_origins.iter().any(|x| x == o) {
                return Err(AppError::Forbidden("Forbidden origin.".into()));
            }
        }
    }
    let site = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()).unwrap_or("none");
    if req.method() != Method::GET && site == "cross-site" && !website {
        return Err(AppError::Forbidden("Forbidden cross-site request.".into()));
    }

    let path = req.uri().path().to_string();
    if !path.starts_with("/api/") {
        return Ok(()); // the web app itself
    }
    if matches!(*req.method(), Method::POST | Method::PATCH | Method::PUT) {
        let ct = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
        let has_body = headers
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .map(|v| v != "0")
            .unwrap_or(true);
        if has_body && !ct.starts_with("application/json") && !raw_body(&path, ct) {
            return Err(AppError::BadRequest("Send JSON.".into()));
        }
    }
    // An agent's tools use their session's token, which opens only /api/pm/* (the handlers act as the
    // person whose chat it is).
    if path.starts_with("/api/pm/") {
        let session = pm_session(sec, headers).filter(|_| !network).ok_or_else(|| AppError::Unauthorized("Missing or wrong manager token.".into()))?;
        if !tools_work(state, session).await {
            return Err(AppError::Unauthorized("This chat isn't in a turn, or may no longer run here.".into()));
        }
        crate::routes::permissions::gate(state, session, req.method(), &path).await?;
        req.extensions_mut().insert(session);
        return Ok(());
    }

    let actor = if let Some(c) = cookie_value(headers) {
        actor_from_cookie(&state.db, &c).await?
    } else if let Some(t) = crate::compat::header(headers, TOKEN_HEADER) {
        if network || (sec.public.is_some() && !local_peer) || !token_matches(t, &sec.token) {
            return Err(AppError::Unauthorized("Wrong token.".into()));
        }
        match first_admin(&state.db).await? {
            Some(_) if !token_may(req.method(), &path) => {
                return Err(AppError::Forbidden("Sign in to Scraptron in the browser for this: the local token can't change accounts, sharing, machines or the network.".into()));
            }
            Some(a) => {
                req.extensions_mut().insert(WithToken);
                Some(a)
            }
            // No account yet: public pages (status, setup) still work; the rest says why not.
            None if public(&path) => None,
            None => return Err(AppError::Unauthorized("Create the owner account first: open Scraptron in the browser.".into())),
        }
    } else if let Some(t) = bearer(headers) {
        let a = access_token_actor(state, t, network, req.method(), &path).await?;
        req.extensions_mut().insert(WithToken);
        Some(a)
    } else {
        None
    };
    match actor {
        Some(a) => {
            req.extensions_mut().insert(a);
            Ok(())
        }
        None if public(&path) => Ok(()),
        None => Err(AppError::Unauthorized("Sign in first.".into())),
    }
}

/// What the local token may do. It lies in a file any program of this user can read, so it is for everyday
/// work: not for who gets in (accounts, sign-in, invites, roles), on which machines, or the network.
fn token_may(method: &Method, path: &str) -> bool {
    let parts: Vec<&str> = path.trim_start_matches("/api/").trim_end_matches('/').split('/').collect();
    if matches!(*method, Method::GET | Method::HEAD) {
        // A sign-in's link and device code would let whoever holds them sign the machine in to their own account.
        return !matches!(parts[..], ["accounts", _, "prompt"]);
    }
    !matches!(
        parts[..],
        ["users" | "auth" | "invite" | "invites" | "network" | "workers" | "workspace" | "backups" | "access-tokens" | "accounts", ..] | ["projects", _, "invites" | "members" | "link-repo" | "accounts", ..] | ["teams", _, "people", ..]
    )
}

/// A personal access token from `Authorization: Bearer scr_…`.
fn bearer(headers: &HeaderMap) -> Option<&str> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let t = v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer "))?.trim();
    t.starts_with(crate::routes::access_tokens::PREFIX).then_some(t)
}

/// The person a personal access token acts as, when it may do this. A `read` token only looks; a `write` token
/// may do what the local token may (not accounts, sign-in, sharing, machines, the network or tokens). Not on the
/// network listener, where it would cross the network unencrypted.
async fn access_token_actor(state: &AppState, token: &str, network: bool, method: &Method, path: &str) -> Result<Actor, AppError> {
    if network {
        return Err(AppError::Unauthorized("Access tokens work on this machine, or on a server reached over HTTPS, not over the plain network address.".into()));
    }
    let row: Option<(Uuid, Uuid, String)> = sqlx::query_as("SELECT id, user_id, scope FROM access_tokens WHERE token_hash = $1")
        .bind(sha256_hex(token))
        .fetch_optional(&state.db)
        .await?;
    let Some((id, user, scope)) = row else {
        return Err(AppError::Unauthorized("Unknown or revoked access token. Make a new one on Scraptron's Security page.".into()));
    };
    // Talking to the tools (`/api/mcp`) is a POST, but what each tool does is checked again with this token.
    let looks = matches!(*method, Method::GET | Method::HEAD) || path == "/api/mcp";
    if scope == "read" && !looks {
        return Err(AppError::Forbidden("This access token may only read. Make one that may read and write for this.".into()));
    }
    if !token_may(method, path) || path.trim_start_matches("/api/").starts_with("access-tokens") {
        return Err(AppError::Forbidden("Access tokens can't change accounts, sign-in, sharing, machines, the network or tokens. Do that in Scraptron in the browser.".into()));
    }
    // Noted at most once a minute, so a busy app doesn't write on every call.
    let _ = sqlx::query("UPDATE access_tokens SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')").bind(id).execute(&state.db).await;
    actor_by_id(&state.db, user).await?.ok_or_else(|| AppError::Unauthorized("The account of this access token is gone.".into()))
}

/// The session whose tools make this request, when its token is right.
fn pm_session(sec: &crate::state::Security, headers: &HeaderMap) -> Option<PmSession> {
    let given = crate::compat::header(headers, "x-scraptron-pm-token")?;
    let id = crate::compat::header(headers, "x-scraptron-pm-session").and_then(|v| v.parse::<Uuid>().ok())?;
    token_matches(given, &sec.pm_token_for(id)).then_some(PmSession(id))
}

/// A chat's tools work during its turns, and while its person may run agents where it runs.
async fn tools_work(s: &AppState, pm: PmSession) -> bool {
    let Ok(session) = crate::routes::sessions::fetch(&s.db, pm.0).await else { return false };
    matches!(session.status.as_str(), "starting" | "running") && crate::routes::sessions::still_allowed(s, &session).await.unwrap_or(false)
}

/// Guards `/api/pm/*` on the listener for other machines' workers: the session's own token, and the
/// session must run on such a machine. Nothing else identifies a caller there.
pub async fn worker_tools(State(state): State<AppState>, mut req: Request<Body>, next: Next) -> Response {
    let refused = || AppError::Unauthorized("Missing or wrong session token.".into()).into_response();
    // Connections opened before the listener was turned off may still be alive.
    if state.net.address().is_none() || req.headers().contains_key(header::ORIGIN) {
        return refused();
    }
    let Some(session) = pm_session(&state.security, req.headers()) else { return refused() };
    let remote = sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM sessions s JOIN workers w ON w.id = s.worker_id WHERE s.id = $1 AND NOT w.is_local)").bind(session.0).fetch_one(&state.db).await;
    if !remote.unwrap_or(false) || !tools_work(&state, session).await {
        return refused();
    }
    if let Err(e) = crate::routes::permissions::gate(&state, session, req.method(), req.uri().path()).await {
        return e.into_response();
    }
    req.extensions_mut().insert(session);
    whole(next.run(req)).await
}

/// Runs a request to its end, also when the caller goes away in the middle: half of it done would leave
/// a turn claimed and never started.
async fn whole(response: impl std::future::Future<Output = Response> + Send + 'static) -> Response {
    match tokio::spawn(response).await {
        Ok(r) => r,
        Err(e) => AppError::Internal(anyhow::anyhow!("request failed: {e}")).into_response(),
    }
}

/// Failed sign-ins per email and per address; after `MAX_FAILS` in `WINDOW`, wait.
#[derive(Default)]
pub struct LoginLimits {
    fails: std::sync::Mutex<std::collections::HashMap<String, (u32, Instant)>>,
}

const MAX_FAILS: u32 = 10;
const WINDOW: Duration = Duration::from_secs(15 * 60);

impl LoginLimits {
    fn keys(email: &str, ip: Option<IpAddr>) -> Vec<String> {
        let mut k = vec![format!("email:{}", email.to_lowercase())];
        if let Some(ip) = ip {
            k.push(format!("ip:{ip}"));
        }
        k
    }

    pub fn blocked(&self, email: &str, ip: Option<IpAddr>) -> bool {
        let mut m = self.fails.lock().unwrap();
        m.retain(|_, (_, at)| at.elapsed() < WINDOW);
        Self::keys(email, ip).iter().any(|k| m.get(k).is_some_and(|(n, _)| *n >= MAX_FAILS))
    }

    pub fn failed(&self, email: &str, ip: Option<IpAddr>) {
        let mut m = self.fails.lock().unwrap();
        for k in Self::keys(email, ip) {
            m.entry(k).or_insert((0, Instant::now())).0 += 1;
        }
    }

    pub fn succeeded(&self, email: &str) {
        self.fails.lock().unwrap().remove(&format!("email:{}", email.to_lowercase()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_random_hex() {
        let a = new_token();
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, new_token());
    }

    #[test]
    fn token_compare() {
        assert!(token_matches("abc", "abc"));
        assert!(!token_matches("abd", "abc"));
        assert!(!token_matches("", "abc"));
    }

    #[test]
    fn secure_cookie_over_https() {
        assert!(session_cookie("t", true).to_str().unwrap().ends_with("; Secure"));
        assert!(!session_cookie("t", false).to_str().unwrap().contains("Secure"));
    }

    #[test]
    fn client_ip_from_proxy() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", HeaderValue::from_static("1.2.3.4, 203.0.113.9"));
        assert_eq!(forwarded_ip(&h), Some("203.0.113.9".parse().unwrap()));
    }

    #[test]
    fn reads_cookie() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, HeaderValue::from_static("a=1; scraptron_session=abc; b=2"));
        assert_eq!(cookie_value(&h).as_deref(), Some("abc"));
        h.insert(header::COOKIE, HeaderValue::from_static("scraptron_session="));
        assert_eq!(cookie_value(&h), None);
    }

    #[test]
    fn limits_sign_in_attempts() {
        let l = LoginLimits::default();
        for _ in 0..MAX_FAILS {
            assert!(!l.blocked("A@x.io", None));
            l.failed("a@x.io", None);
        }
        assert!(l.blocked("a@X.io", None));
        l.succeeded("a@x.io");
        assert!(!l.blocked("a@x.io", None));
    }

    #[tokio::test]
    async fn passwords_hash_and_verify() {
        let h = hash_password("correct horse".into()).await.unwrap();
        assert!(verify_password("correct horse".into(), Some(h.clone())).await);
        assert!(!verify_password("wrong".into(), Some(h)).await);
        assert!(!verify_password("x".into(), None).await);
    }
}
