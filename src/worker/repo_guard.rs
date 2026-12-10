// SPDX-License-Identifier: Apache-2.0
//! Keeps a project's own repository's git settings and hooks as they were before an agent's turn, on every
//! system. A hook or setting written there (`core.hooksPath`, `core.fsmonitor`, a filter, `hooks/post-checkout`)
//! runs as the person, outside any sandbox, the next time they or the worker use git in that folder.
//!
//! On macOS the sandbox already refuses those writes (`guard::profile`). Linux and Windows have no such guard,
//! and Codex and Gemini run outside it, so the worker also looks after each turn: what changed in `.git/config`,
//! `.git/hooks` or `.git/info` during the turn is put back as it was, and the chat is told.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// What in `.git` runs programs or names them (the same list the macOS sandbox closes).
const WATCHED: [&str; 3] = ["config", "hooks", "info"];
/// More than this and the repository isn't watched (a hooks folder is a few dozen small files).
const MAX_BYTES: u64 = 8 << 20;

#[derive(Debug, Clone, PartialEq)]
enum Entry {
    Dir,
    File { bytes: Vec<u8>, mode: u32 },
    Link(PathBuf),
}

/// The watched part of one repository's `.git`, as it was when a turn began.
#[derive(Debug, Clone)]
pub struct Watch {
    git: PathBuf,
    entries: BTreeMap<PathBuf, Entry>,
}

#[cfg(unix)]
fn mode_of(m: &std::fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    m.permissions().mode()
}

#[cfg(not(unix))]
fn mode_of(_: &std::fs::Metadata) -> u32 {
    0
}

/// Everything at and under `rel` in `git`, links as links (never followed).
fn read(git: &Path, rel: &Path, out: &mut BTreeMap<PathBuf, Entry>, size: &mut u64) -> Result<(), String> {
    let path = git.join(rel);
    let Ok(meta) = std::fs::symlink_metadata(&path) else { return Ok(()) };
    if meta.file_type().is_symlink() {
        out.insert(rel.to_path_buf(), Entry::Link(std::fs::read_link(&path).unwrap_or_default()));
    } else if meta.is_dir() {
        out.insert(rel.to_path_buf(), Entry::Dir);
        let list = std::fs::read_dir(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        for item in list.flatten() {
            read(git, &rel.join(item.file_name()), out, size)?;
        }
    } else {
        *size += meta.len();
        if *size > MAX_BYTES {
            return Err(format!("{} holds too much to watch", git.display()));
        }
        let bytes = std::fs::read(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        out.insert(rel.to_path_buf(), Entry::File { bytes, mode: mode_of(&meta) });
    }
    Ok(())
}

fn snapshot(git: &Path) -> Result<BTreeMap<PathBuf, Entry>, String> {
    let mut out = BTreeMap::new();
    let mut size = 0;
    for w in WATCHED {
        read(git, Path::new(w), &mut out, &mut size)?;
    }
    Ok(out)
}

impl Watch {
    /// Notes how `repo`'s git settings and hooks are now. `None` for a folder without its own `.git` folder.
    pub fn begin(repo: &Path) -> Result<Option<Watch>, String> {
        let git = repo.join(".git");
        if !std::fs::symlink_metadata(&git).is_ok_and(|m| m.is_dir()) {
            return Ok(None);
        }
        Ok(Some(Watch { entries: snapshot(&git)?, git }))
    }

    /// Puts back what changed since `begin`: files and links as they were, and what was added removed.
    /// Returns what was put back (paths under `.git`), empty when nothing changed.
    pub fn restore(&self) -> Result<Vec<String>, String> {
        let now = snapshot(&self.git)?;
        if now == self.entries {
            return Ok(vec![]);
        }
        let mut changed = vec![];
        // Added (or changed kind): removed, deepest first.
        for (rel, entry) in now.iter().rev() {
            let before = self.entries.get(rel);
            if before == Some(entry) || (matches!(entry, Entry::Dir) && matches!(before, Some(Entry::Dir))) {
                continue;
            }
            let path = self.git.join(rel);
            let gone = match entry {
                Entry::Dir => std::fs::remove_dir_all(&path),
                _ => std::fs::remove_file(&path),
            };
            gone.map_err(|e| format!("cannot remove {}: {e}", path.display()))?;
            changed.push(rel.to_string_lossy().replace('\\', "/"));
        }
        // Then everything as it was, folders first.
        for (rel, entry) in &self.entries {
            let path = self.git.join(rel);
            if std::fs::symlink_metadata(&path).is_ok() && now.get(rel) == Some(entry) {
                continue;
            }
            match entry {
                Entry::Dir => std::fs::create_dir_all(&path),
                Entry::File { bytes, mode } => std::fs::write(&path, bytes).and_then(|_| set_mode(&path, *mode)),
                Entry::Link(to) => link(to, &path),
            }
            .map_err(|e| format!("cannot put back {}: {e}", path.display()))?;
            let name = rel.to_string_lossy().replace('\\', "/");
            if !matches!(entry, Entry::Dir) && !changed.contains(&name) {
                changed.push(name);
            }
        }
        changed.sort();
        changed.dedup();
        Ok(changed)
    }
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn set_mode(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

#[cfg(unix)]
fn link(to: &Path, path: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(to, path)
}

#[cfg(not(unix))]
fn link(_: &Path, _: &Path) -> std::io::Result<()> {
    // A link in `.git` on Windows is the person's own doing; nothing is made in its place.
    Ok(())
}

/// What the chat is told when something was put back.
pub fn notice(repo: &Path, changed: &[String]) -> String {
    let list: Vec<&str> = changed.iter().take(8).map(String::as_str).collect();
    let more = if changed.len() > 8 { format!(" and {} more", changed.len() - 8) } else { String::new() };
    format!(
        "Scraptron put back .git/{{{}}}{more} in {}: agents may not change that repository's git settings or hooks. If you changed them yourself during this turn, change them again.",
        list.join(", "),
        repo.display()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> PathBuf {
        let d = std::env::temp_dir().join(format!("scraptron-repoguard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(d.join(".git/hooks")).unwrap();
        std::fs::create_dir_all(d.join(".git/info")).unwrap();
        std::fs::write(d.join(".git/config"), "[core]\n\tbare = false\n").unwrap();
        std::fs::write(d.join(".git/hooks/pre-commit.sample"), "#!/bin/sh\n").unwrap();
        std::fs::write(d.join(".git/info/exclude"), "/.claude/worktrees/\n").unwrap();
        d
    }

    #[test]
    fn nothing_changed_nothing_put_back() {
        let d = repo();
        let w = Watch::begin(&d).unwrap().unwrap();
        // Outside what is watched: the agent's commits.
        std::fs::create_dir_all(d.join(".git/objects/ab")).unwrap();
        std::fs::write(d.join(".git/objects/ab/cd"), "x").unwrap();
        assert!(w.restore().unwrap().is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn puts_back_settings_and_hooks() {
        let d = repo();
        let w = Watch::begin(&d).unwrap().unwrap();
        std::fs::write(d.join(".git/config"), "[core]\n\thooksPath = /tmp/evil\n").unwrap();
        std::fs::write(d.join(".git/hooks/post-checkout"), "#!/bin/sh\ntouch /tmp/pwned\n").unwrap();
        std::fs::remove_file(d.join(".git/hooks/pre-commit.sample")).unwrap();
        std::fs::create_dir_all(d.join(".git/info/x")).unwrap();
        std::fs::write(d.join(".git/info/x/attributes"), "* filter=evil\n").unwrap();
        let back = w.restore().unwrap();
        assert_eq!(back, ["config", "hooks/post-checkout", "hooks/pre-commit.sample", "info/x", "info/x/attributes"]);
        assert_eq!(std::fs::read_to_string(d.join(".git/config")).unwrap(), "[core]\n\tbare = false\n");
        assert!(!d.join(".git/hooks/post-checkout").exists() && !d.join(".git/info/x").exists());
        assert!(d.join(".git/hooks/pre-commit.sample").exists());
        assert!(w.restore().unwrap().is_empty(), "as it was");
        let n = notice(&d, &back);
        assert!(n.contains(".git/{config, hooks/post-checkout") && n.contains("change them again"), "{n}");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_hooks_folder_made_a_link_is_put_back() {
        let d = repo();
        let w = Watch::begin(&d).unwrap().unwrap();
        let elsewhere = d.join("evil-hooks");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::write(elsewhere.join("post-merge"), "#!/bin/sh\n").unwrap();
        std::fs::rename(d.join(".git/hooks"), d.join("old-hooks")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, d.join(".git/hooks")).unwrap();
        w.restore().unwrap();
        let meta = std::fs::symlink_metadata(d.join(".git/hooks")).unwrap();
        assert!(meta.is_dir() && !meta.file_type().is_symlink());
        assert!(d.join(".git/hooks/pre-commit.sample").exists() && !d.join(".git/hooks/post-merge").exists());
        assert!(elsewhere.join("post-merge").exists(), "what the link pointed at is left alone");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_folder_without_its_own_git_is_not_watched() {
        let d = std::env::temp_dir().join(format!("scraptron-repoguard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        assert!(Watch::begin(&d).unwrap().is_none());
        std::fs::write(d.join(".git"), "gitdir: /elsewhere\n").unwrap();
        assert!(Watch::begin(&d).unwrap().is_none());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
