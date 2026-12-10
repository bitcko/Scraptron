// SPDX-License-Identifier: Apache-2.0
//! Self-update, like Hive's workers: when the server has a different `scraptron` for this platform, download
//! it, check its hash, and between turns replace this binary and restart in place. Agents between turns lose
//! only their process: their chats resume with the next message, as after `idle_minutes`.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use super::sessions::Sessions;
use super::WorkerConfig;
use crate::protocol::WorkerMsg;

static UPDATING: AtomicBool = AtomicBool::new(false);

/// A newer build the server told of while an update was under way: that update takes it instead.
static NEWER: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// How often a waiting update looks for a moment between turns.
const LOOK: Duration = Duration::from_millis(500);

/// How long the restart waits for the server to confirm what this worker said and for closed agents to end;
/// past it, the restart goes ahead (a new worker ends agents a stopped one left, `left::end_left`).
const SETTLE: Duration = Duration::from_secs(30);

/// SHA-256 of the running binary.
pub fn own_sha256() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    crate::network::file_sha256(&exe)
}

pub(super) async fn when_idle(cfg: WorkerConfig, sha256: String, sessions: Sessions) {
    // This Mac's worker is started by `scraptron serve` with the server's own binary; it never updates itself.
    if std::env::var_os("SCRAPTRON_LOCAL_CHILD").is_some() {
        return;
    }
    if UPDATING.swap(true, Ordering::SeqCst) {
        *NEWER.lock().unwrap() = Some(sha256);
        return;
    }
    tracing::info!("worker: an update is available; it installs between turns");
    // Downloaded first: from the moment no turn runs to the restart there is nothing left to wait for.
    let got = latest(&cfg, sha256).await;
    let held = got.is_ok();
    let result = match got {
        Ok(bytes) => {
            between_turns(&sessions).await;
            install(&bytes)
        }
        Err(e) => Err(e),
    };
    match result {
        Ok(exe) => {
            tracing::info!("worker: updated, restarting");
            // The worker took the token out of its environment at start (so agents don't inherit it):
            // hand it to the new copy the same way, never on its command line.
            let mut again = std::process::Command::new(&exe);
            again.args(std::env::args_os().skip(1)).env("SCRAPTRON_WORKER_TOKEN", &cfg.token);
            let err = restart(again);
            tracing::error!("worker: restart after update failed: {err}");
            sessions.tell(WorkerMsg::Restarting { now: false });
        }
        Err(e) => {
            tracing::warn!("worker: update failed: {e}");
            if held {
                sessions.tell(WorkerMsg::Restarting { now: false });
            }
        }
    }
    sessions.reopen();
    UPDATING.store(false, Ordering::SeqCst);
}

/// Downloads the build, and again whenever the server tells of a newer one meanwhile (a build replaced while
/// the server hashed the one before, or while this one waited): the last one it named is the one installed.
async fn latest(cfg: &WorkerConfig, mut sha256: String) -> anyhow::Result<Vec<u8>> {
    loop {
        let got = download(cfg, &sha256).await;
        match NEWER.lock().unwrap().take() {
            Some(newer) if newer != sha256 => sha256 = newer,
            _ => return got,
        }
    }
}

/// Waits for a moment between turns and keeps it: nothing new begins, the agents' processes are closed, and
/// the server holds what it would send until the new copy is connected. A turn that comes before the server
/// knows goes first, and the wait starts over.
async fn between_turns(sessions: &Sessions) {
    loop {
        while !sessions.close_between_turns() {
            tokio::time::sleep(LOOK).await;
        }
        sessions.sleep_all();
        sessions.tell(WorkerMsg::Restarting { now: true });
        let since = Instant::now();
        while !sessions.settled() && since.elapsed() < SETTLE {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // Everything the server sent before it began to hold came before its confirmation, so it is known here.
        if !sessions.came_meanwhile() {
            return;
        }
        tracing::info!("worker: a turn came first; the update waits for it");
        sessions.tell(WorkerMsg::Restarting { now: false });
        sessions.reopen();
    }
}

async fn download(cfg: &WorkerConfig, sha256: &str) -> anyhow::Result<Vec<u8>> {
    let url = format!("{}/download/scraptron?platform={}", cfg.server.trim_end_matches('/'), crate::network::platform());
    let token = cfg.token.clone();
    let bytes = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<u8>> {
        let res = ureq::get(&url).set("Authorization", &format!("Bearer {token}")).timeout(Duration::from_secs(600)).call()?;
        let mut buf = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(res.into_reader(), 512 * 1024 * 1024), &mut buf)?;
        Ok(buf)
    })
    .await??;
    let got = crate::auth::sha256_hex_bytes(&bytes);
    if got != sha256 {
        anyhow::bail!("downloaded binary does not match (expected {sha256}, got {got})");
    }
    Ok(bytes)
}

fn install(bytes: &[u8]) -> anyhow::Result<std::path::PathBuf> {
    let exe = std::env::current_exe()?;
    replace(&exe, bytes)?;
    Ok(exe)
}

/// Becomes the new copy: in place on macOS and Linux. Windows can't, so the new copy starts in this one's
/// console and this one leaves (its connection closes with it, so the two never both speak for the machine).
/// Returns only when that failed.
fn restart(mut cmd: std::process::Command) -> std::io::Error {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.exec()
    }
    #[cfg(not(unix))]
    {
        // Started by the installer's launcher (start-worker.ps1): it starts the new copy on exit code 75.
        if std::env::var_os("SCRAPTRON_LAUNCHER").is_some() {
            std::process::exit(75);
        }
        match cmd.spawn() {
            Ok(_) => std::process::exit(0),
            Err(e) => e,
        }
    }
}

/// Writes the new binary next to the old one and moves it into place (the running copy stays valid). Windows
/// won't replace a running program, but lets it be renamed: the old one moves aside to `.old` first.
fn replace(exe: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    let tmp = exe.with_extension("new");
    std::fs::write(&tmp, bytes).map_err(|e| anyhow::anyhow!("cannot write next to {}: {e}", exe.display()))?;
    crate::os::make_runnable(&tmp)?;
    if cfg!(windows) {
        let old = exe.with_extension("old");
        // Left from the update before; still in use only if that copy never ended.
        let _ = std::fs::remove_file(&old);
        std::fs::rename(exe, &old)?;
        if let Err(e) = std::fs::rename(&tmp, exe) {
            let _ = std::fs::rename(&old, exe);
            return Err(e.into());
        }
        return Ok(());
    }
    std::fs::rename(&tmp, exe)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn replaces_a_file_in_place() {
        let dir = std::env::temp_dir().join(format!("scraptron-update-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("scraptron");
        std::fs::write(&exe, b"old").unwrap();
        super::replace(&exe, b"new").unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"new");
        assert!(!dir.join("scraptron.new").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
