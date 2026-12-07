// SPDX-License-Identifier: Apache-2.0
//! A project's files on this worker, for its Files tab: its folder (projects without git), its local
//! repository folder, or the worker's clone of it. Only paths inside that folder are listed or read, and a
//! file is sent whole only up to `MAX_READ`.

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::folder::folder_of;
use super::git::expand;
use crate::protocol::WorkspaceSpec;

/// Largest file sent for a preview.
pub const MAX_READ: u64 = 5 * 1024 * 1024;
const MAX_ENTRIES: usize = 500;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct FileEntry {
    pub name: String,
    pub dir: bool,
    #[serde(default)]
    pub size: u64,
    /// When it last changed (seconds since 1970), when the machine says.
    #[serde(default)]
    pub modified: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct FilesListing {
    /// Relative to the project's folder; empty for its top.
    pub path: String,
    pub entries: Vec<FileEntry>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct FileContent {
    pub path: String,
    pub size: u64,
    pub mime: String,
    /// The bytes, base64.
    pub data: String,
}

/// The folder a project's files are in on this worker.
pub fn root_of(root: &Path, ws: &WorkspaceSpec) -> PathBuf {
    if !ws.is_git() {
        return folder_of(root, ws);
    }
    let url = expand(ws.repo_url.trim());
    if url.starts_with('/') {
        PathBuf::from(url)
    } else {
        root.join(&ws.slug).join("repo")
    }
}

/// `rel` inside `base`, or why not: no `..`, no absolute paths, and links may not lead out.
fn inside(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = rel.trim().trim_matches('/');
    let p = Path::new(rel);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) && !rel.is_empty() {
        return Err("That path isn't inside the project.".into());
    }
    let base = std::fs::canonicalize(base).map_err(|_| "The project's files aren't on this machine yet.".to_string())?;
    let full = std::fs::canonicalize(base.join(p)).map_err(|_| format!("{rel} doesn't exist."))?;
    if !full.starts_with(&base) {
        return Err("That path isn't inside the project.".into());
    }
    Ok(full)
}

/// A folder of the project: sub-folders first, then files, without hidden ones.
pub fn list(root: &Path, ws: &WorkspaceSpec, rel: &str) -> Result<FilesListing, String> {
    let dir = inside(&root_of(root, ws), rel)?;
    let rd = std::fs::read_dir(&dir).map_err(|e| format!("Can't open it: {e}"))?;
    let mut entries: Vec<FileEntry> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                return None;
            }
            let meta = std::fs::metadata(e.path()).ok()?;
            let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
            Some(FileEntry { name, dir: meta.is_dir(), size: if meta.is_dir() { 0 } else { meta.len() }, modified })
        })
        .collect();
    entries.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let truncated = entries.len() > MAX_ENTRIES;
    entries.truncate(MAX_ENTRIES);
    Ok(FilesListing { path: rel.trim().trim_matches('/').to_string(), entries, truncated })
}

/// What a file is, by its name, for the preview.
pub fn mime_of(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "txt" | "log" | "csv" | "json" | "yaml" | "yml" | "toml" | "html" | "css" | "js" | "ts" | "tsx" | "rs" | "py" | "sh" | "xml" => "text/plain",
        _ => "application/octet-stream",
    }
}

/// A file of the project, whole, up to `MAX_READ`.
pub fn read(root: &Path, ws: &WorkspaceSpec, rel: &str) -> Result<FileContent, String> {
    let file = inside(&root_of(root, ws), rel)?;
    let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("That's a folder, not a file.".into());
    }
    if meta.len() > MAX_READ {
        return Err(format!("It is {:.1} MB, too big to preview here (5 MB at most). Open it on its machine.", meta.len() as f64 / 1_048_576.0));
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(FileContent { path: rel.trim().trim_matches('/').to_string(), size: meta.len(), mime: mime_of(&name).into(), data: base64(&bytes) })
}

/// Standard base64 with padding.
pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn encodes_base64() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0xfe, 0x00]), "//4A");
    }

    #[test]
    fn lists_and_reads_inside_the_project_only() {
        let root = std::env::temp_dir().join(format!("scraptron-files-{}", Uuid::new_v4()));
        let ws = WorkspaceSpec { slug: "logo-1".into(), kind: "scratch".into(), ..Default::default() };
        let dir = folder_of(&root, &ws);
        std::fs::create_dir_all(dir.join("drafts")).unwrap();
        std::fs::write(dir.join("brief.md"), "# Logo\n").unwrap();
        std::fs::write(dir.join(".secret"), "x").unwrap();
        std::fs::write(dir.join("drafts/a.svg"), "<svg/>").unwrap();
        std::fs::write(root.join("outside.txt"), "no").unwrap();
        let l = list(&root, &ws, "").unwrap();
        assert_eq!(l.entries.iter().map(|e| (e.name.as_str(), e.dir)).collect::<Vec<_>>(), [("drafts", true), ("brief.md", false)]);
        assert_eq!(list(&root, &ws, "drafts/").unwrap().entries[0].name, "a.svg");
        let f = read(&root, &ws, "brief.md").unwrap();
        assert_eq!((f.mime.as_str(), f.data.as_str(), f.size), ("text/markdown", "IyBMb2dvCg==", 7));
        assert_eq!(read(&root, &ws, "drafts/a.svg").unwrap().mime, "image/svg+xml");
        for bad in ["../outside.txt", "/etc/passwd", "drafts/../../outside.txt"] {
            assert!(read(&root, &ws, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("outside.txt"), dir.join("link.txt")).unwrap();
            assert!(read(&root, &ws, "link.txt").unwrap_err().contains("isn't inside"));
        }
        assert!(read(&root, &ws, "drafts").unwrap_err().contains("folder"));
        let big = std::fs::File::create(dir.join("big.bin")).unwrap();
        big.set_len(MAX_READ + 1).unwrap();
        assert!(read(&root, &ws, "big.bin").unwrap_err().contains("too big"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
