// SPDX-License-Identifier: Apache-2.0
//! Folders on this worker, for picking a project's repository in the app.

use std::path::{Path, PathBuf};

use crate::protocol::{DirEntry, DirListing};

/// Most entries sent for one folder.
const MAX_ENTRIES: usize = 500;

fn home() -> PathBuf {
    crate::os::home().unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "C:\\" } else { "/" }))
}

/// `~` and `~/…` become the home folder; empty means home.
fn resolve(path: &str) -> PathBuf {
    let p = path.trim();
    if p.is_empty() || p == "~" {
        return home();
    }
    if let Some(rest) = p.strip_prefix("~/") {
        return home().join(rest);
    }
    PathBuf::from(p)
}

/// Shows `/Users/me/x` as `~/x` (shorter, and the same on every Mac of the same person).
fn tilde(p: &Path) -> String {
    let h = home();
    match p.strip_prefix(&h) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => p.display().to_string(),
    }
}

/// Lists a folder: sub-folders first (marking git repositories), then files. Hidden ones only when asked.
pub fn list_dir(path: &str, hidden: bool) -> DirListing {
    let dir = resolve(path);
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    let mut out = DirListing { path: tilde(&dir), parent: dir.parent().map(tilde), git: dir.join(".git").exists(), ..Default::default() };
    let rd = match std::fs::read_dir(&dir) {
        Ok(rd) => rd,
        Err(e) => {
            out.error = format!("Can't open {}: {e}", out.path);
            return out;
        }
    };
    let mut entries: Vec<DirEntry> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !hidden && name.starts_with('.') {
                return None;
            }
            // Follow links, so a linked folder can be opened.
            let dir = std::fs::metadata(e.path()).map(|m| m.is_dir()).unwrap_or(false);
            let git = dir && e.path().join(".git").exists();
            Some(DirEntry { name, dir, git })
        })
        .collect();
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    if entries.len() > MAX_ENTRIES {
        out.truncated = true;
        entries.truncate(MAX_ENTRIES);
    }
    out.entries = entries;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_folders_first_and_marks_repos() {
        let root = std::env::temp_dir().join(format!("scraptron-files-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("app/.git")).unwrap();
        std::fs::create_dir_all(root.join("Notes")).unwrap();
        std::fs::create_dir_all(root.join(".cache")).unwrap();
        std::fs::write(root.join("readme.md"), "x").unwrap();
        let l = list_dir(root.to_str().unwrap(), false);
        assert_eq!(l.error, "");
        let names: Vec<_> = l.entries.iter().map(|e| (e.name.as_str(), e.dir, e.git)).collect();
        assert_eq!(names, vec![("app", true, true), ("Notes", true, false), ("readme.md", false, false)]);
        assert!(list_dir(root.to_str().unwrap(), true).entries.iter().any(|e| e.name == ".cache"));
        assert!(list_dir(root.join("app").to_str().unwrap(), false).git);
        assert!(!list_dir(root.join("nope").to_str().unwrap(), false).error.is_empty());
        assert_eq!(list_dir("~", false).path, "~");
        std::fs::remove_dir_all(root).unwrap();
    }
}
