// SPDX-License-Identifier: Apache-2.0
//! Files a person attached to a message: fetched from the server with this worker's token and written into
//! the chat's working folder (`.scraptron/uploads/<8 of id>/<name>`) before the agent gets the prompt. In a
//! git worktree, `.scraptron/` is hidden from git, so they are never committed or shown as changes.

use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::protocol::UploadRef;

/// Where a file goes in `dir`, if its path is one the server makes: `.scraptron/uploads/<8 hex>/<name>`,
/// nothing that climbs out or names another place.
pub fn target(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let bad = || format!("The attached file's place ({rel}) isn't valid.");
    let parts: Vec<Component> = Path::new(rel).components().collect();
    let names: Vec<&str> = parts.iter().map(|c| if let Component::Normal(n) = c { n.to_str() } else { None }).collect::<Option<_>>().ok_or_else(bad)?;
    match names.as_slice() {
        [".scraptron", "uploads", short, name]
            if short.len() == 8 && short.bytes().all(|b| b.is_ascii_hexdigit()) && !name.is_empty() && !name.starts_with(['.', '-']) && !name.contains(['\\', ':']) =>
        {
            Ok(dir.join(rel))
        }
        _ => Err(bad()),
    }
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The file's bytes from the server, checked against its size and hash.
async fn fetch(server: &str, token: &str, up: &UploadRef) -> Result<Vec<u8>, String> {
    let url = format!("{}/api/worker/uploads/{}", server.trim_end_matches('/'), up.id);
    let token = token.to_string();
    let limit = up.size;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let res = ureq::get(&url).set("Authorization", &format!("Bearer {token}")).timeout(Duration::from_secs(300)).call().map_err(|e| e.to_string())?;
        let mut buf = Vec::new();
        res.into_reader().take(limit + 1).read_to_end(&mut buf).map_err(|e| e.to_string())?;
        Ok(buf)
    })
    .await
    .map_err(|e| e.to_string())??;
    if bytes.len() as u64 != up.size || hex(&bytes) != up.sha256 {
        return Err("it arrived damaged".into());
    }
    Ok(bytes)
}

/// Writes `bytes` to the file's place in `dir`.
pub fn write(dir: &Path, up: &UploadRef, bytes: &[u8]) -> Result<PathBuf, String> {
    let path = target(dir, &up.path)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Fetches and places every file. `git`: `dir` is a worktree, so `.scraptron/` is hidden from git first.
/// Fails with what to tell the person.
pub async fn place(dir: &Path, server: &str, token: &str, uploads: &[UploadRef], git: bool) -> Result<(), String> {
    if uploads.is_empty() {
        return Ok(());
    }
    if git {
        let d = dir.to_path_buf();
        let _ = tokio::task::spawn_blocking(move || super::gemini::hide_from_git(&d, ".scraptron/")).await;
    }
    for up in uploads {
        let name = up.path.rsplit('/').next().unwrap_or("");
        target(dir, &up.path)?;
        let bytes = fetch(server, token, up).await.map_err(|e| format!("Couldn't get the attached file {name}: {e}. Attach it again."))?;
        let (d, u) = (dir.to_path_buf(), up.clone());
        tokio::task::spawn_blocking(move || write(&d, &u, &bytes)).await.map_err(|e| e.to_string())?.map_err(|e| format!("Couldn't save the attached file {name}: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn up(path: &str, bytes: &[u8]) -> UploadRef {
        UploadRef { id: uuid::Uuid::new_v4(), path: path.into(), size: bytes.len() as u64, sha256: hex(bytes) }
    }

    #[test]
    fn files_stay_in_their_folder() {
        let d = Path::new("/w");
        assert_eq!(target(d, ".scraptron/uploads/3f2a9c1e/report.pdf").unwrap(), Path::new("/w/.scraptron/uploads/3f2a9c1e/report.pdf"));
        for bad in ["../x", ".scraptron/uploads/3f2a9c1e/../../x", "/etc/passwd", ".scraptron/uploads/zzzzzzzz/a", ".scraptron/uploads/3f2a9c1e/.git", ".scraptron/uploads/3f2a9c1e/-x", ".scraptron/uploads/3f2a9c1e/a/b", "src/main.rs", ".scraptron/uploads/3f2a9c1e/"] {
            assert!(target(d, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn writes_into_the_working_folder() {
        let d = std::env::temp_dir().join(format!("scraptron-up-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let u = up(".scraptron/uploads/0b77d2aa/notes.md", b"# hi");
        let p = write(&d, &u, b"# hi").unwrap();
        assert_eq!(std::fs::read_to_string(p).unwrap(), "# hi");
        assert!(write(&d, &up("../escape.txt", b"x"), b"x").is_err());
        assert!(!d.parent().unwrap().join("escape.txt").exists());
    }

    #[tokio::test]
    async fn a_git_worktree_never_sees_them() {
        let d = std::env::temp_dir().join(format!("scraptron-up-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let ok = std::process::Command::new("git").args(["init", "-q"]).current_dir(&d).status().unwrap();
        assert!(ok.success());
        // Nothing to fetch: still hides the folder, so it is ready for files placed later.
        place(&d, "http://127.0.0.1:1", "t", &[], true).await.unwrap();
        let u = up(".scraptron/uploads/0b77d2aa/notes.md", b"# hi");
        super::super::gemini::hide_from_git(&d, ".scraptron/");
        write(&d, &u, b"# hi").unwrap();
        let out = std::process::Command::new("git").args(["status", "--porcelain"]).current_dir(&d).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "", "nothing for git to see");
        // A server that isn't there: the turn is told why.
        let e = place(&d, "http://127.0.0.1:1", "t", &[u], true).await.unwrap_err();
        assert!(e.starts_with("Couldn't get the attached file notes.md:"), "{e}");
    }
}
