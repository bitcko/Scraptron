// SPDX-License-Identifier: Apache-2.0
//! What this machine has for building and trying apps, for the Workers page.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use crate::protocol::DevTool;

/// The first line `bin args…` prints, when it runs and says something.
async fn said(bin: &Path, args: &[&str]) -> Option<String> {
    let mut c = tokio::process::Command::new(bin);
    c.args(args).env("PATH", super::path()).stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(15), c.output()).await.ok()?.ok()?;
    let line = String::from_utf8_lossy(&out.stdout).lines().next().unwrap_or("").trim().chars().take(80).collect::<String>();
    (out.status.success() && !line.is_empty()).then_some(line)
}

/// Digits and dots of a version line ("Google Chrome 159.0.1" → "159.0.1").
fn number(line: &str) -> String {
    line.split_whitespace().map(|w| w.trim_start_matches('v')).find(|w| w.starts_with(|c: char| c.is_ascii_digit())).unwrap_or("").to_string()
}

pub async fn detect() -> Vec<DevTool> {
    let tool = |id: &str, version: String| DevTool { id: id.into(), version };
    let browser = async {
        let bin = super::browser::find()?;
        // Chrome on Windows opens a window instead of saying its version.
        let v = if cfg!(windows) { String::new() } else { said(&bin, &["--version"]).await.map(|l| number(&l)).unwrap_or_default() };
        Some(tool("browser", v))
    };
    let node = async {
        let bin = find("node")?;
        Some(tool("node", number(&said(&bin, &["--version"]).await?)))
    };
    let simulators = async {
        if !cfg!(target_os = "macos") {
            return None;
        }
        // Only a full Xcode has simulators, and only with a system for them.
        said(Path::new("/usr/bin/xcrun"), &["--find", "simctl"]).await?;
        let mut c = tokio::process::Command::new("/usr/bin/xcrun");
        c.args(["simctl", "list", "runtimes", "available"]).stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
        let out = tokio::time::timeout(Duration::from_secs(20), c.output()).await.ok()?.ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let last = text.lines().rfind(|l| l.starts_with("iOS "))?;
        Some(tool("simulators", number(last)))
    };
    let idb = async { super::phones::idb().map(|_| tool("idb", String::new())) };
    let android = async {
        let sdk = super::phones::android_sdk()?;
        let exe = if cfg!(windows) { "emulator.exe" } else { "emulator" };
        said(&sdk.join("emulator").join(exe), &["-list-avds"]).await?;
        Some(tool("android", String::new()))
    };
    let (a, b, c, d, e) = tokio::join!(browser, node, simulators, idb, android);
    [a, b, c, d, e].into_iter().flatten().collect()
}

fn find(name: &str) -> Option<std::path::PathBuf> {
    let fixed = std::env::split_paths(super::path()).map(|d| d.join(if cfg!(windows) { format!("{name}.exe") } else { name.to_string() })).collect();
    crate::os::find_program(name, fixed)
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_version_is_found_in_what_a_program_says() {
        assert_eq!(super::number("Google Chrome 159.0.7000.1 "), "159.0.7000.1");
        assert_eq!(super::number("v22.1.0"), "22.1.0");
        assert_eq!(super::number("iOS 26.5 (26.5 - 23F77) - com.apple"), "26.5");
        assert_eq!(super::number("nothing"), "");
    }
}
