// SPDX-License-Identifier: Apache-2.0
//! Agents a killed worker left behind. While an agent runs, a file names it and the worker it belongs to;
//! the next worker on this folder ends those whose worker is gone.

use std::path::{Path, PathBuf};

use uuid::Uuid;

/// When a process started, so a later one with the same number isn't taken for it, in a form that doesn't
/// depend on this process's language or time zone. `Ok(None)`: it doesn't run. `Err`: can't tell.
fn born(pid: u32) -> Result<Option<String>, ()> {
    #[cfg(target_os = "linux")]
    {
        // Ticks since the start of the system (field 22), counted behind the name, which may hold anything.
        return match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
            Ok(t) => t.rsplit_once(')').and_then(|(_, r)| r.split_whitespace().nth(19)).map(|s| Some(s.to_string())).ok_or(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(()),
        };
    }
    #[cfg(windows)]
    {
        // The start time in UTC ticks, or "none" when no such process runs.
        let script = format!("$p = Get-Process -Id {pid} -ErrorAction SilentlyContinue; if ($p) {{ $p.StartTime.ToFileTimeUtc() }} else {{ 'none' }}");
        let out = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", &script]).output().map_err(|_| ())?;
        let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return match t.as_str() {
            "none" => Ok(None),
            t if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) => Ok(Some(t.to_string())),
            _ => Err(()),
        };
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let out = std::process::Command::new("/bin/ps").env("LC_ALL", "C").env("TZ", "UTC").args(["-o", "lstart=", "-p", &pid.to_string()]).output().map_err(|_| ())?;
        let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Ok((!t.is_empty()).then_some(t))
    }
}

fn dir(root: &Path) -> PathBuf {
    root.parent().unwrap_or(root).join("agents")
}

/// This worker's own start time, looked up once.
fn me() -> &'static (u32, String) {
    static ME: std::sync::OnceLock<(u32, String)> = std::sync::OnceLock::new();
    ME.get_or_init(|| (std::process::id(), born(std::process::id()).ok().flatten().unwrap_or_default()))
}

/// An agent runs.
pub fn note(root: &Path, session: Uuid, pid: u32) {
    let d = dir(root);
    let Ok(Some(b)) = born(pid) else { return };
    let text = serde_json::json!({ "worker": me().0, "worker_born": me().1, "agent": pid, "agent_born": b });
    if std::fs::create_dir_all(&d).and_then(|_| std::fs::write(d.join(session.to_string()), text.to_string())).is_err() {
        tracing::warn!("worker: {} not written", d.display());
    }
}

/// The name of a simulator made for a chat.
pub fn simulator_name(mark: Uuid) -> String {
    format!("Scraptron {mark}")
}

/// A simulator is about to be made for a chat of this worker.
pub fn note_simulator(root: &Path, mark: Uuid) {
    let d = dir(root);
    let text = serde_json::json!({ "worker": me().0, "worker_born": me().1, "simulator": true });
    if std::fs::create_dir_all(&d).and_then(|_| std::fs::write(d.join(mark.to_string()), text.to_string())).is_err() {
        tracing::warn!("worker: {} not written", d.display());
    }
}

/// Deletes it, running or not. By its name, which no simulator of the person's has.
pub fn delete_simulator(mark: Uuid) {
    let run = |args: &[&str]| std::process::Command::new("/usr/bin/xcrun").arg("simctl").args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
    let name = simulator_name(mark);
    let _ = run(&["shutdown", &name]);
    let _ = run(&["delete", &name]);
}

/// It ended.
pub fn forget(root: &Path, session: Uuid) {
    let _ = std::fs::remove_file(dir(root).join(session.to_string()));
}

/// Ends the agents of workers that are gone.
pub fn end_left(root: &Path) {
    for f in std::fs::read_dir(dir(root)).into_iter().flatten().flatten() {
        let v: serde_json::Value = std::fs::read_to_string(f.path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let one = |pid: &str, at: &str| Some((v[pid].as_u64()? as u32, v[at].as_str()?.to_string()));
        if let Some((worker, at)) = one("worker", "worker_born") {
            // It lives, or nobody can tell.
            if born(worker).map_or(true, |b| b == Some(at)) {
                continue;
            }
        }
        if v["simulator"] == true {
            if let Ok(mark) = f.file_name().to_string_lossy().parse() {
                std::thread::spawn(move || delete_simulator(mark));
            }
        }
        if let Some((agent, at)) = one("agent", "agent_born").filter(|(pid, _)| *pid > 1) {
            match born(agent) {
                Err(()) => continue,
                Ok(b) if b == Some(at) => {
                    tracing::warn!("worker: ending an agent an earlier worker left running (process {agent})");
                    crate::os::end_tree(agent, true);
                }
                Ok(_) => {}
            }
            // What it started may outlive it, and the mark is its alone.
            crate::os::end_marked(crate::os::CHAT_MARK, &f.file_name().to_string_lossy());
        }
        let _ = std::fs::remove_file(f.path());
    }
}
