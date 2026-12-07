// SPDX-License-Identifier: Apache-2.0
//! Projects without git: agents work right in a folder (one picked on this machine, or one made for the
//! project). Only one chat edits a folder at a time, and before each such turn the folder is saved in a
//! repository of Scraptron's own (`<workspaces>/<project>/snapshots.git`), kept outside the folder, so the
//! person can see what a turn changed and put it back. The folder itself never becomes a git repository.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use super::git::{expand, git};
use crate::protocol::WorkspaceSpec;

/// Files larger than this are left out of snapshots (listed as left out, never copied).
const MAX_FILE: u64 = 20 * 1024 * 1024;

/// Left out of snapshots: another repository's own folder, and what tools make again.
/// `.scraptron`: files people attached to their messages, which no turn changed.
const SKIP: &[&str] = &[".git", ".scraptron", ".DS_Store", "node_modules", ".venv", "__pycache__", ".next", ".turbo", ".cache"];

/// How many entries a folder may have before the rest is left out of the size check.
const MAX_WALK: usize = 200_000;

/// The folder a project's agents work in on this machine.
pub fn folder_of(root: &Path, ws: &WorkspaceSpec) -> PathBuf {
    if ws.kind == "folder" {
        PathBuf::from(expand(ws.folder.trim()))
    } else {
        root.join(&ws.slug).join("files")
    }
}

/// Makes a scratch folder; a picked one must exist.
pub async fn prepare(root: &Path, ws: &WorkspaceSpec) -> Result<PathBuf, String> {
    if ws.slug.contains('/') || ws.slug.contains("..") || ws.slug.is_empty() {
        return Err("bad workspace name".into());
    }
    let dir = folder_of(root, ws);
    if ws.kind == "folder" {
        if !dir.is_absolute() || !dir.is_dir() {
            return Err(format!("The folder {} doesn't exist on this machine. Pick it again (Projects → Edit).", dir.display()));
        }
    } else {
        tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    Ok(dir)
}

/// One editing chat per folder at a time.
pub fn lock(folder: &Path) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(Default::default).lock().unwrap().entry(folder.to_path_buf()).or_default().clone()
}

/// Whether a turn in this permission mode may change files (and so needs the folder to itself).
pub fn writes(permission_mode: &str) -> bool {
    permission_mode != "plan"
}

/// What agents are told about where they work.
pub fn guide(folder: &Path) -> String {
    format!(
        "\n\nWhere you work: the folder {}. It is not a git repository: work on the files directly, and don't run `git init` there. \
         Your changes are saved in place as you make them. Scraptron saves the folder before each of your turns, so the person can see what you changed and undo it.",
        folder.display()
    )
}

fn shadow(root: &Path, ws: &WorkspaceSpec) -> PathBuf {
    root.join(&ws.slug).join("snapshots.git")
}

/// `git` on the snapshot repository, with the folder as its files. Its settings and hooks are ours, and the
/// folder's own `.git` (if any) is never used.
async fn sgit(root: &Path, ws: &WorkspaceSpec, folder: &Path, args: &[&str]) -> Result<String, String> {
    let hooks = format!("core.hooksPath={}", root.join(".no-hooks").display());
    let dir = shadow(root, ws);
    let (dir, folder) = (dir.to_string_lossy().into_owned(), folder.to_string_lossy().into_owned());
    let mut all = vec![
        "-c", hooks.as_str(), "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "core.autocrlf=false",
        "-c", "user.name=Scraptron", "-c", "user.email=scraptron@localhost", "-c", "commit.gpgSign=false",
        "--git-dir", dir.as_str(), "--work-tree", folder.as_str(),
    ];
    all.extend_from_slice(args);
    git(None, &all).await
}

/// A path for git's exclude file that matches only itself.
fn literal(rel: &str) -> String {
    let mut s = String::from("/");
    for c in rel.chars() {
        if matches!(c, '*' | '?' | '[' | ']' | '\\' | '!' | '#') {
            s.push('\\');
        }
        s.push(c);
    }
    s
}

/// Files too big to snapshot, relative to `folder`.
fn too_big(folder: &Path) -> Vec<String> {
    let mut out = vec![];
    let mut stack = vec![folder.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > MAX_WALK {
                return out;
            }
            let name = e.file_name();
            if SKIP.iter().any(|s| name == *s) {
                continue;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                stack.push(e.path());
            } else if ft.is_file() && e.metadata().map(|m| m.len() > MAX_FILE).unwrap_or(false) {
                if let Ok(rel) = e.path().strip_prefix(folder) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    out
}

/// Saves the folder as it is now and returns the snapshot's id (the base of the turn about to start).
pub async fn snapshot(root: &Path, ws: &WorkspaceSpec, folder: &Path, label: &str) -> Result<String, String> {
    let dir = shadow(root, ws);
    if !dir.join("HEAD").exists() {
        tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        git(None, &["init", "-q", "--bare", &dir.to_string_lossy()]).await?;
    }
    let f = folder.to_path_buf();
    let big = tokio::task::spawn_blocking(move || too_big(&f)).await.unwrap_or_default();
    let mut exclude: Vec<String> = SKIP.iter().map(|s| s.to_string()).collect();
    exclude.extend(big.iter().map(|r| literal(r)));
    std::fs::create_dir_all(dir.join("info")).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("info/exclude"), exclude.join("\n") + "\n").map_err(|e| e.to_string())?;
    sgit(root, ws, folder, &["add", "-A", "."]).await?;
    sgit(root, ws, folder, &["commit", "-q", "--allow-empty", "--no-verify", "-m", label]).await?;
    sgit(root, ws, folder, &["rev-parse", "HEAD"]).await
}

fn hex(base: &str) -> Result<(), String> {
    if base.len() >= 7 && base.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("There is no snapshot of this chat's last turn.".into())
    }
}

const MAX_PATCH: usize = 400_000;

/// What changed in the folder since `base` (the snapshot before the chat's last turn).
pub async fn diff(root: &Path, ws: &WorkspaceSpec, base: &str) -> Result<(String, String), String> {
    hex(base)?;
    let folder = folder_of(root, ws);
    if !folder.is_dir() || !shadow(root, ws).join("HEAD").exists() {
        return Err("The folder or its snapshots are gone from this machine.".into());
    }
    sgit(root, ws, &folder, &["add", "-A", "."]).await?;
    let stat = sgit(root, ws, &folder, &["diff", "--cached", "--stat", base]).await?;
    let mut patch = sgit(root, ws, &folder, &["diff", "--cached", base]).await?;
    if patch.len() > MAX_PATCH {
        let mut cut = MAX_PATCH;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
        patch.push_str("\n… (diff cut at 400 KB)");
    }
    Ok((stat, patch))
}

/// Puts the folder back as it was at `base`: changed and removed files come back, new ones go. Only when
/// `base` is the last snapshot, so no other chat's later turn is undone with it.
pub async fn undo(root: &Path, ws: &WorkspaceSpec, base: &str) -> Result<String, String> {
    hex(base)?;
    let folder = folder_of(root, ws);
    if !folder.is_dir() || !shadow(root, ws).join("HEAD").exists() {
        return Err("The folder or its snapshots are gone from this machine.".into());
    }
    let head = sgit(root, ws, &folder, &["rev-parse", "HEAD"]).await?;
    if !head.starts_with(base) {
        return Err("Another chat worked in this folder after that turn, so undoing it now would lose that work too.".into());
    }
    // New files are tracked first, so going back removes them.
    sgit(root, ws, &folder, &["add", "-A", "."]).await?;
    sgit(root, ws, &folder, &["reset", "-q", "--hard", base]).await?;
    Ok("The folder is back as it was before the last turn.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn ws(slug: &str) -> WorkspaceSpec {
        WorkspaceSpec { slug: slug.into(), kind: "scratch".into(), ..Default::default() }
    }

    #[tokio::test]
    async fn a_turn_is_shown_and_undone() {
        let root = std::env::temp_dir().join(format!("scraptron-folder-{}", Uuid::new_v4()));
        let w = ws("designs-1234abcd");
        let dir = prepare(&root, &w).await.unwrap();
        std::fs::write(dir.join("brief.md"), "first\n").unwrap();
        std::fs::write(dir.join("keep.txt"), "stays\n").unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("node_modules/x.js"), "skip").unwrap();
        // A folder that is a repository of its own is used as plain files.
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let base = snapshot(&root, &w, &dir, "turn 1").await.unwrap();

        // The turn: one file changed, one removed, one added.
        std::fs::write(dir.join("brief.md"), "second\n").unwrap();
        std::fs::remove_file(dir.join("keep.txt")).unwrap();
        std::fs::write(dir.join("logo [v2].svg"), "<svg/>").unwrap();
        let (stat, patch) = diff(&root, &w, &base).await.unwrap();
        assert!(stat.contains("brief.md") && stat.contains("keep.txt") && stat.contains("logo [v2].svg"), "{stat}");
        assert!(patch.contains("+second") && !stat.contains("node_modules") && !stat.contains(".git/"), "{patch}");

        let said = undo(&root, &w, &base).await.unwrap();
        assert!(said.contains("back"));
        assert_eq!(std::fs::read_to_string(dir.join("brief.md")).unwrap(), "first\n");
        assert_eq!(std::fs::read_to_string(dir.join("keep.txt")).unwrap(), "stays\n");
        assert!(!dir.join("logo [v2].svg").exists());
        assert!(dir.join("node_modules/x.js").exists() && dir.join(".git/HEAD").exists(), "what isn't saved is left alone");

        // A later turn of another chat: the earlier one can't be undone any more.
        let _later = snapshot(&root, &w, &dir, "turn 2").await.unwrap();
        std::fs::write(dir.join("brief.md"), "third\n").unwrap();
        assert!(undo(&root, &w, &base).await.unwrap_err().contains("Another chat"));
        assert_eq!(std::fs::read_to_string(dir.join("brief.md")).unwrap(), "third\n");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn big_files_are_left_out_and_left_alone() {
        let root = std::env::temp_dir().join(format!("scraptron-folder-{}", Uuid::new_v4()));
        let w = ws("video-1234abcd");
        let dir = prepare(&root, &w).await.unwrap();
        let big = std::fs::File::create(dir.join("raw*.mov")).unwrap();
        big.set_len(MAX_FILE + 1).unwrap();
        let base = snapshot(&root, &w, &dir, "turn 1").await.unwrap();
        std::fs::write(dir.join("cut.txt"), "00:01").unwrap();
        let (stat, _) = diff(&root, &w, &base).await.unwrap();
        assert!(stat.contains("cut.txt") && !stat.contains("raw"), "{stat}");
        undo(&root, &w, &base).await.unwrap();
        assert!(dir.join("raw*.mov").exists() && !dir.join("cut.txt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_picked_folder_must_exist() {
        let root = std::env::temp_dir().join(format!("scraptron-folder-{}", Uuid::new_v4()));
        let w = WorkspaceSpec { slug: "p-1".into(), kind: "folder".into(), folder: root.join("nope").to_string_lossy().into(), ..Default::default() };
        assert!(prepare(&root, &w).await.unwrap_err().contains("doesn't exist"));
        assert!(writes("auto") && writes("manual") && !writes("plan"));
    }
}
