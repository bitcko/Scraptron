//! Puts the built web app into release binaries, so one file is all a person downloads.
//! `SCRAPTRON_EMBED_WEB=1` (or a folder) at build time embeds `web/dist`; without it the binary serves
//! the web app from disk as before (`SCRAPTRON_WEB_DIR`, `web/dist`).

use std::path::{Path, PathBuf};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            files(&p, out);
        } else {
            out.push(p);
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=SCRAPTRON_EMBED_WEB");
    println!("cargo:rerun-if-changed=build.rs");
    // `sqlx::migrate!` embeds the migrations: a new file must rebuild the crate (sqlx's advice).
    println!("cargo:rerun-if-changed=migrations");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("web_assets.rs");
    let mut code = String::from("/// The embedded web app: path under the site root, and its bytes.\npub static ASSETS: &[(&str, &[u8])] = &[\n");
    if let Some(v) = std::env::var_os("SCRAPTRON_EMBED_WEB").filter(|v| !v.is_empty() && v != "0") {
        let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
        let root = if v == "1" { manifest.join("web/dist") } else { manifest.join(v) };
        assert!(root.join("index.html").is_file(), "SCRAPTRON_EMBED_WEB: no index.html in {} (build the web app first: cd web && npx vite build)", root.display());
        println!("cargo:rerun-if-changed={}", root.display());
        let mut all = Vec::new();
        files(&root, &mut all);
        all.sort();
        for f in all {
            let rel = f.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/");
            code.push_str(&format!("    ({rel:?}, include_bytes!({:?})),\n", f.to_string_lossy()));
        }
    }
    code.push_str("];\n");
    std::fs::write(out, code).unwrap();
}
