//! Network listeners, both off by default: one for other machines' workers (worker socket, installer,
//! `scraptron` binary) and one that opens the app to other people (sign-in required). The main listener
//! stays on 127.0.0.1.

use std::net::{SocketAddr, UdpSocket};
use std::sync::Mutex;

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::state::AppState;

pub const DEFAULT_ADDR: &str = "0.0.0.0:4781";

#[derive(Default)]
pub struct Net {
    running: Mutex<Option<(SocketAddr, tokio::task::JoinHandle<()>)>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetSetting {
    pub enabled: bool,
    pub address: String,
}

#[derive(Serialize)]
pub struct NetStatus {
    pub enabled: bool,
    pub address: String,
    /// Addresses other machines can try (http://<ip>:<port>).
    pub urls: Vec<String>,
    /// Hosted server: always reachable at its public address; nothing to turn on.
    #[serde(default)]
    pub hosted: bool,
}

impl Net {
    pub fn address(&self) -> Option<SocketAddr> {
        self.running.lock().unwrap().as_ref().map(|(a, _)| *a)
    }

    /// Serves `app` on `addr` (replacing an earlier listener of this kind).
    pub async fn start(&self, app: Router, addr: SocketAddr) -> anyhow::Result<SocketAddr> {
        if self.address() == Some(addr) {
            return Ok(addr); // already listening there
        }
        self.stop().await;
        let listener = tokio::net::TcpListener::bind(addr).await?;
        let bound = listener.local_addr()?;
        let handle = tokio::spawn(async move {
            if let Err(e) = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await {
                tracing::error!("network listener stopped: {e}");
            }
        });
        tracing::info!("network listener on {bound}");
        *self.running.lock().unwrap() = Some((bound, handle));
        Ok(bound)
    }

    /// Stops listening; returns once the port is free again.
    pub async fn stop(&self) {
        let running = self.running.lock().unwrap().take();
        if let Some((_, h)) = running {
            h.abort();
            let _ = h.await;
        }
    }

    pub fn status(&self, setting: &NetSetting) -> NetStatus {
        let port = self.address().map(|a| a.port()).unwrap_or_else(|| setting.address.rsplit(':').next().and_then(|p| p.parse().ok()).unwrap_or(4781));
        let host = setting.address.rsplit_once(':').map(|(h, _)| h).unwrap_or("0.0.0.0");
        let mut urls = vec![];
        if host == "0.0.0.0" {
            if let Some(ip) = lan_ip() {
                urls.push(format!("http://{ip}:{port}"));
            }
            if let Ok(h) = hostname::get() {
                let h = h.to_string_lossy().to_string();
                urls.push(format!("http://{}:{port}", if h.ends_with(".local") { h } else { format!("{h}.local") }));
            }
        } else {
            urls.push(format!("http://{host}:{port}"));
        }
        NetStatus { enabled: self.address().is_some(), address: setting.address.clone(), urls, hosted: false }
    }
}

/// Other machines' workers: only the worker socket, the installer and the `scraptron` binary, and the tools of
/// the agents running there (each call carries its session's token).
pub fn worker_router(state: AppState) -> Router {
    Router::new()
        .route("/api/worker/connect", get(crate::routes::workers::connect))
        .route("/api/worker/uploads/{id}", get(crate::routes::uploads::for_worker))
        .route("/install.sh", get(install_sh))
        .route("/install.ps1", get(install_ps1))
        .route("/download/scraptron", get(download))
        .route("/download/hq", get(download))
        .nest("/api/pm", crate::routes::pm_router().layer(axum::middleware::from_fn_with_state(state.clone(), crate::auth::worker_tools)))
        .with_state(state)
}

/// Other people's browsers: the whole app, marked so the guard applies the network rules
/// (cookie sign-in only, Origin must match Host, no local token, no first-time setup).
pub fn app_router(state: AppState) -> Router {
    crate::app(state).layer(axum::Extension(crate::auth::ViaNetwork))
}

pub const WORKER_KEY: &str = "worker_listen";
pub const APP_KEY: &str = "app_listen";
pub const DEFAULT_APP_ADDR: &str = "0.0.0.0:4782";

/// This machine's address on the local network (no packet is sent: UDP connect only picks a route).
fn lan_ip() -> Option<std::net::IpAddr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    s.local_addr().ok().map(|a| a.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

pub fn parse_address(a: &str) -> Result<SocketAddr, AppError> {
    a.trim().parse::<SocketAddr>().map_err(|_| AppError::bad("Address must look like 0.0.0.0:4781 or 100.64.0.5:4781."))
}

/// This machine's platform as workers name it: `uname -s`-`uname -m` on macOS and Linux (Darwin-arm64,
/// Linux-x86_64, Linux-aarch64), and Windows-x86_64 or Windows-aarch64 (what install.ps1 asks for).
pub fn platform() -> String {
    let os = match std::env::consts::OS {
        "macos" => "Darwin",
        "linux" => "Linux",
        "windows" => "Windows",
        other => other,
    };
    let arch = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "arm64",
        (_, a) => a,
    };
    format!("{os}-{arch}")
}

pub async fn install_sh() -> Response {
    let script = include_str!("install.sh");
    ([(header::CONTENT_TYPE, "text/x-shellscript; charset=utf-8")], script).into_response()
}

/// The Windows installer (`irm …/install.ps1 | iex`).
pub async fn install_ps1() -> Response {
    let script = include_str!("install.ps1");
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], script).into_response()
}

/// The server's own `scraptron` binary, for workers on the same platform. Needs a worker token.
/// Where per-platform worker binaries are kept: `scraptron-<platform>` files (`make worker-binaries`).
fn binaries_dir() -> std::path::PathBuf {
    std::env::var_os("SCRAPTRON_WORKER_BINARIES").map(Into::into).unwrap_or_else(|| "dist/workers".into())
}

/// The `scraptron` to hand to a worker on `platform`: a built one from the binaries folder, or this
/// server's own binary when it is the same platform.
pub fn binary_for(platform: &str) -> Option<std::path::PathBuf> {
    binary_in(&binaries_dir(), platform)
}

fn binary_in(dir: &std::path::Path, platform: &str) -> Option<std::path::PathBuf> {
    if platform.is_empty() || !platform.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    let built = dir.join(format!("scraptron-{platform}"));
    for built in [built.clone(), dir.join(format!("scraptron-{platform}.exe")), dir.join(format!("hq-{platform}"))] {
        if built.is_file() {
            return Some(built);
        }
    }
    (platform == self::platform()).then(|| std::env::current_exe().ok()).flatten()
}

/// SHA-256 of the `scraptron` for `platform`, unless a file in the binaries folder changed in the last two
/// seconds: one still being copied in would be offered half written. Copies that end in a rename
/// (`scripts/deploy.sh`) are never seen so.
pub fn settled_build(platform: &str) -> Option<String> {
    let path = binary_for(platform)?;
    if path.starts_with(binaries_dir()) {
        let age = std::fs::metadata(&path).and_then(|m| m.modified()).ok()?.elapsed().unwrap_or_default();
        if age < std::time::Duration::from_secs(2) {
            return None;
        }
    }
    file_sha256(&path)
}

/// The platforms this server has a `scraptron` for (its own, and those in the binaries folder), sorted.
pub fn platforms() -> Vec<String> {
    platforms_in(&binaries_dir())
}

fn platforms_in(dir: &std::path::Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let p = name.strip_prefix("scraptron-")?;
            Some(p.strip_suffix(".exe").unwrap_or(p).to_string())
        })
        .filter(|p| binary_in(dir, p).is_some())
        .collect();
    v.push(platform());
    v.sort();
    v.dedup();
    v
}

/// What tells one file at a path from another: its modification time, size and (Unix) inode. A build renamed
/// into place is a new inode even when a copy kept the old build's time (`cp -p`, `rsync -t`, `docker cp`).
type FileKey = (std::time::SystemTime, u64, u64);

fn file_key(path: &std::path::Path) -> Option<FileKey> {
    let m = std::fs::metadata(path).ok()?;
    #[cfg(unix)]
    let ino = std::os::unix::fs::MetadataExt::ino(&m);
    #[cfg(not(unix))]
    let ino = 0;
    Some((m.modified().ok()?, m.len(), ino))
}

/// SHA-256 of a file, cached by path, modification time, size and inode.
pub fn file_sha256(path: &std::path::Path) -> Option<String> {
    use std::collections::HashMap;
    static CACHE: std::sync::OnceLock<Mutex<HashMap<std::path::PathBuf, (FileKey, String)>>> = std::sync::OnceLock::new();
    let key = file_key(path)?;
    let cache = CACHE.get_or_init(Default::default);
    if let Some((k, h)) = cache.lock().unwrap().get(path) {
        if *k == key {
            return Some(h.clone());
        }
    }
    let bytes = std::fs::read(path).ok()?;
    let h = crate::auth::sha256_hex_bytes(&bytes);
    cache.lock().unwrap().insert(path.to_path_buf(), (key, h.clone()));
    Some(h)
}

#[derive(Deserialize)]
pub struct DownloadQuery {
    platform: Option<String>,
}

pub async fn download(
    State(s): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<DownloadQuery>,
) -> Result<Response, AppError> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| AppError::Unauthorized("Worker token missing.".into()))?;
    let known: Option<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM workers WHERE token_hash = $1")
        .bind(crate::routes::workers::token_hash(token))
        .fetch_optional(&s.db)
        .await?;
    if known.is_none() {
        return Err(AppError::Unauthorized("Unknown worker token.".into()));
    }
    let platform = q.platform.unwrap_or_else(platform);
    let exe = binary_for(&platform)
        .ok_or_else(|| AppError::NotFound(format!("This server has no scraptron for {platform} yet. Its admin builds one with `make worker-binaries`.")))?;
    let bytes = tokio::fs::read(&exe).await.map_err(|e| AppError::Internal(e.into()))?;
    Ok((StatusCode::OK, [(header::CONTENT_TYPE, "application/octet-stream")], Body::from(bytes)).into_response())
}

/// The saved listener setting `key` (`WORKER_KEY` or `APP_KEY`).
pub async fn load_setting(db: &sqlx::PgPool, key: &str) -> NetSetting {
    let v: Option<serde_json::Value> = sqlx::query_scalar("SELECT value FROM settings WHERE key = $1").bind(key).fetch_optional(db).await.ok().flatten();
    let default = if key == APP_KEY { DEFAULT_APP_ADDR } else { DEFAULT_ADDR };
    v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or(NetSetting { enabled: false, address: default.into() })
}

pub async fn save_setting(db: &sqlx::PgPool, key: &str, s: &NetSetting) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()")
        .bind(key)
        .bind(serde_json::to_value(s).unwrap_or_default())
        .execute(db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn this_machine_is_named_like_its_installer_names_it() {
        let p = super::platform();
        let ok = ["Darwin-arm64", "Darwin-x86_64", "Linux-x86_64", "Linux-aarch64", "Windows-x86_64", "Windows-aarch64"];
        assert!(ok.contains(&p.as_str()), "{p}");
    }

    #[test]
    fn hands_out_builds_for_linux_and_windows() {
        let dir = std::env::temp_dir().join(format!("scraptron-bins-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["scraptron-Linux-x86_64", "scraptron-Linux-aarch64", "scraptron-Windows-x86_64.exe", "notes.txt"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        assert_eq!(super::binary_in(&dir, "Linux-aarch64"), Some(dir.join("scraptron-Linux-aarch64")));
        assert_eq!(super::binary_in(&dir, "Windows-x86_64"), Some(dir.join("scraptron-Windows-x86_64.exe")));
        assert_eq!(super::binary_in(&dir, "Windows-aarch64"), None);
        // Names that could reach outside the folder are refused.
        assert_eq!(super::binary_in(&dir, "../Linux-x86_64"), None);
        let all = super::platforms_in(&dir);
        for p in ["Linux-aarch64", "Linux-x86_64", "Windows-x86_64"] {
            assert!(all.contains(&p.to_string()), "{all:?}");
        }
        assert!(all.contains(&super::platform()));
        assert!(!all.iter().any(|p| p.contains("notes")));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_build_with_the_old_ones_time_is_hashed_again() {
        let dir = std::env::temp_dir().join(format!("scraptron-hash-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("scraptron-Linux-x86_64");
        let when = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        let put = |text: &[u8]| {
            let tmp = dir.join("next");
            std::fs::write(&tmp, text).unwrap();
            std::fs::File::options().write(true).open(&tmp).unwrap().set_modified(when).unwrap();
            std::fs::rename(&tmp, &f).unwrap();
        };
        put(b"one");
        let first = super::file_sha256(&f).unwrap();
        put(b"two");
        assert_ne!(super::file_sha256(&f).unwrap(), first);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
