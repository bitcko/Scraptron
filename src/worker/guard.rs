// SPDX-License-Identifier: Apache-2.0
//! Keeps agents away from the files that open the server: the local token, the key, other chats' tokens.
//! Agents run as the same user as the worker, so file permissions can't; the system's sandbox can (macOS).
//!
//! Claude Code runs inside it. Codex can't: it puts its commands in a sandbox of its own, which doesn't
//! work inside another one. That sandbox is told the same secrets instead (`codex_args`).
//! On Linux there is no such guard yet: run the worker as a user of its own.

use std::path::{Path, PathBuf};

use tokio::process::Command;

const SANDBOX: &str = "/usr/bin/sandbox-exec";

/// The server's own settings, which agents have no use for and which hold secrets.
const SERVER_ENV: &[&str] = &["SCRAPTRON_WORKER_TOKEN", "SCRAPTRON_LOCAL_CHILD", "SCRAPTRON_HOME", "SCRAPTRON_WORKSPACES", "SCRAPTRON_SERVER", "SCRAPTRON_GUARD_PORTS", "SCRAPTRON_GUARD_FILES", "DATABASE_URL"];

/// Removes the server's settings from an agent's environment.
pub fn scrub(cmd: &mut Command) {
    for k in SERVER_ENV {
        cmd.env_remove(k);
    }
}

/// How far a chat's own commands reach into the phones of this machine.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Phones {
    /// Everything: the machine's owner let their agents install apps on iOS Simulators.
    All,
    /// Its owner's chat: Android emulators, no iOS Simulators.
    Own,
    /// The chat of someone the machine is shared with: none. Its phones go through Scraptron's tools only.
    Guest,
}

impl Phones {
    pub fn of(simulators: bool, guest: bool) -> Phones {
        if guest { Phones::Guest } else if simulators { Phones::All } else { Phones::Own }
    }

    /// A program in an iOS Simulator is started by the system, so it runs outside this guard, and it can read the
    /// person's files. Without the owner's yes no agent reaches the simulators' service, where it could install
    /// one, `idb`'s helpers, which do the same for whoever asks, or the files of apps that are installed.
    /// Building for a simulator works without it. The person's own adb server is closed too: it runs outside the
    /// guard, and connects a phone to any port or socket of this machine.
    fn rules(self) -> String {
        if self == Phones::All {
            return String::new();
        }
        let mut p = String::from("(deny mach-lookup (global-name-regex #\"^com\\.apple\\.CoreSimulator\\.\"))\n");
        for d in ["/tmp/idb", "/private/tmp/idb"] {
            p.push_str(&format!("(deny network-outbound file-read* file-write* file-link (subpath \"{d}\"))\n"));
        }
        if let Some(h) = crate::os::home() {
            let d = h.join("Library/Developer/CoreSimulator");
            p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&d.canonicalize().unwrap_or(d))));
        }
        let mut ports = vec![5037];
        if self == Phones::Guest {
            ports.push(adb_port());
            ports.extend(EMULATORS);
        }
        for port in ports {
            p.push_str(&format!("(deny network-outbound (remote ip \"*:{port}\"))\n"));
        }
        p
    }
}

/// The ports emulators listen on: Android Studio's from 5554, chats' from 5600 (`worker/machine/phones.rs`).
pub const EMULATORS: std::ops::Range<u16> = 5554..5682;

/// The port of the adb server for agents: another than the person's (5037), the same for a workspaces folder
/// every time, so one left running is used again.
pub fn adb_port() -> u16 {
    let roots = ROOTS.lock().unwrap();
    5050 + (roots.first().map_or(0, |r| r.to_string_lossy().bytes().map(u32::from).sum::<u32>()) % 100) as u16
}

/// Has Android's programs use the agents' own adb server. Whoever starts it, it is inside the guard, and it
/// knows emulators only: a real phone stays with the person's.
fn own_adb(cmd: &mut Command) {
    cmd.env_remove("ADB_SERVER_SOCKET");
    cmd.env("ANDROID_ADB_SERVER_PORT", adb_port().to_string()).env("ADB_USB", "0").env("ADB_MDNS", "0").env("ADB_LOCAL_TRANSPORT_MAX_PORT", EMULATORS.end.to_string());
}

/// The browsers' profile folders (`worker/machine/browser.rs`): each is open to its own browser only, as the
/// sign-ins of another chat may be in it.
pub const BROWSER_DIR: &str = "scraptron-browser-";

/// `bin`, kept from the secrets around `root` (the workspaces folder). `own`: the one secret it needs,
/// its tools' configuration. `account`: the folder of the extra account it runs on, the only one it may use.
/// `repo`: the project's own repository on this machine, whose git settings and hooks it may not change.
pub fn command(bin: &Path, root: &Path, own: Option<&Path>, account: Option<&Path>, repo: Option<&Path>, phones: Phones) -> Command {
    let mut cmd = match wanted() {
        Ok(()) => {
            let mut c = Command::new(SANDBOX);
            c.arg("-p").arg(profile(&homes(root), own, account, repo) + &phones.rules()).arg(bin);
            c
        }
        Err(why) => {
            static SAID: std::sync::Once = std::sync::Once::new();
            SAID.call_once(|| tracing::warn!("worker: agents are not kept from this machine's Scraptron files: {why}"));
            Command::new(bin)
        }
    };
    scrub(&mut cmd);
    if phones != Phones::All {
        own_adb(&mut cmd);
    }
    cmd
}

/// Where a command an agent runs through Scraptron may write, below the person's home: caches and build folders
/// of package managers and SDKs, nothing the person's own programs start from.
/// (`CoreSimulator` is for the phone tools' own helper; `Phones::rules` closes it to agents.)
const WORK_DIRS: &[&str] = &[
    ".npm", ".cache", ".yarn", ".pnpm-store", ".bun/install", ".deno", ".node-gyp", ".cargo", ".rustup/tmp", ".rustup/downloads", "go/pkg", ".m2", ".gradle", ".konan", ".kotlin", ".android",
    ".pub-cache", ".dartServer", ".dart-tool", ".flutter-devtools", ".cocoapods", ".gem", ".bundle/cache", ".swiftpm", ".nuget", ".expo", ".composer/cache", ".idb",
    "Library/Caches", "Library/Developer/Xcode/DerivedData", "Library/Developer/CoreSimulator", "Library/Logs", "Library/pnpm/store", "Library/org.swift.swiftpm", ".local/share/pnpm/store", ".local/share/uv", ".local/state",
];

/// Closed again inside those: programs on the person's PATH, and settings that name programs to run.
const WORK_CLOSED: &[&str] = &[".cargo/bin", ".cargo/config", ".cargo/config.toml", ".cargo/env", ".cargo/credentials.toml", ".bun/install/global", ".deno/bin", ".pub-cache/bin", ".gradle/init.d", ".gradle/init.gradle", ".gradle/gradle.properties", ".m2/settings.xml", ".android/adbkey"];

/// The rules for `work_command`: writing only in `cwd` (and its repository's git folder), temporary folders and
/// `WORK_DIRS`. They come first, so every rule about secrets after them still counts.
fn work_rules(cwd: &Path, git_access: bool) -> String {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let mut open: Vec<PathBuf> = vec![real(cwd), "/private/tmp".into(), "/private/var/tmp".into(), "/private/var/folders".into(), "/dev".into()];
    let git = repo_git(cwd);
    open.extend(git.clone().filter(|_| git_access));
    let mut p = String::from("(deny file-write* file-link)\n");
    let home = crate::os::home();
    open.extend(home.iter().flat_map(|h| WORK_DIRS.iter().map(|d| real(&h.join(d)))));
    for d in open {
        p.push_str(&format!("(allow file-write* file-link (subpath {}))\n", quote(&d)));
    }
    for f in home.iter().flat_map(|h| WORK_CLOSED.iter().map(|d| h.join(d))) {
        p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&real(&f))));
    }
    // A repository's settings and hooks run as whoever uses git there next.
    if let Some(git) = git {
        for f in GIT_RUNS {
            p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&git.join(f))));
        }
        if !git_access {
            p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&git)));
        }
    }
    p
}

/// For a chat without **Git and GitHub**: its commands use none of the person's sign-ins for them. Reading a
/// repository and fetching public ones (packages from git) still work.
fn no_sign_ins() -> String {
    let mut p = String::from("(deny process-exec* (regex #\"/(gh|ssh|git-credential[^/]*)$\"))\n");
    for f in crate::os::home().iter().flat_map(|h| [".ssh", ".config/gh", ".git-credentials", ".config/git/credentials", ".netrc"].map(|d| h.join(d))) {
        p.push_str(&format!("(deny file-read* file-write* file-link (subpath {}))\n", quote(&f.canonicalize().unwrap_or(f))));
    }
    p
}

/// The shared git folder of the repository `cwd` is in.
fn repo_git(cwd: &Path) -> Option<PathBuf> {
    let o = std::process::Command::new("git").args(["rev-parse", "--git-common-dir"]).current_dir(cwd).stderr(std::process::Stdio::null()).output().ok().filter(|o| o.status.success())?;
    let dir = cwd.join(String::from_utf8_lossy(&o.stdout).trim());
    Some(dir.canonicalize().unwrap_or(dir))
}

/// `bin` for a chat working in `cwd`, started by the worker for its agent (`worker/machine`): guarded like an
/// agent, and writing only where `work_rules` says. Where there is no guard it is the program itself.
pub fn work_command(bin: &Path, root: &Path, cwd: &Path, git: bool, phones: Phones) -> Command {
    work(bin, root, cwd, git, phones, None)
}

/// The same for a chat's browser, which alone opens its `profile` folder.
pub fn browser_command(bin: &Path, root: &Path, cwd: &Path, profile: &Path) -> Command {
    work(bin, root, cwd, false, Phones::Own, Some(profile))
}

fn work(bin: &Path, root: &Path, cwd: &Path, git: bool, phones: Phones, open: Option<&Path>) -> Command {
    let mut cmd = match wanted() {
        Ok(()) => {
            let all = profile(&homes(root), None, None, None);
            let mut c = Command::new(SANDBOX);
            c.arg("-p").arg(all.replacen("(allow default)\n", &format!("(allow default)\n{}", work_rules(cwd, git)), 1) + &if git { String::new() } else { no_sign_ins() } + &phones.rules() + &open.map(|d| format!("(allow file-read* file-write* (subpath {}))\n", quote(&d.canonicalize().unwrap_or_else(|_| d.to_path_buf())))).unwrap_or_default()).arg(bin);
            c
        }
        Err(_) => Command::new(bin),
    };
    scrub(&mut cmd);
    own_adb(&mut cmd);
    cmd
}

/// Workspaces folders of this process, for the programs it runs itself (git).
static ROOTS: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

/// From here on, what this worker runs in `root` is kept from the secrets around it. Looks once whether
/// the sandbox can be used, before any agent could change the answer.
pub fn protect(root: &Path) {
    let mut r = ROOTS.lock().unwrap();
    if !r.iter().any(|x| x == root) {
        r.push(root.to_path_buf());
    }
    drop(r);
    let _ = wanted();
}

/// `git`, kept from the secrets like an agent: a repository's settings, hooks and filters are the agent's
/// to write, and git runs what they name.
pub fn git() -> Command {
    let roots = ROOTS.lock().unwrap().clone();
    let mut cmd = match (roots.is_empty(), wanted()) {
        (false, Ok(())) => {
            let mut all: Vec<PathBuf> = roots.iter().flat_map(|r| homes(r)).collect();
            all.sort();
            all.dedup();
            let mut c = Command::new(SANDBOX);
            c.arg("-p").arg(profile(&all, None, None, None)).arg("/usr/bin/env").arg("git");
            c
        }
        _ => Command::new("git"),
    };
    scrub(&mut cmd);
    cmd
}

/// Whether agents run inside the system's sandbox on this machine.
pub fn on() -> bool {
    wanted().is_ok()
}

fn wanted() -> Result<(), &'static str> {
    static ANSWER: std::sync::OnceLock<Result<(), &'static str>> = std::sync::OnceLock::new();
    *ANSWER.get_or_init(look)
}

fn look() -> Result<(), &'static str> {
    if !cfg!(target_os = "macos") || !Path::new(SANDBOX).exists() {
        return Err("no system sandbox here; run the worker as a user of its own");
    }
    if std::env::var("SCRAPTRON_AGENT_SANDBOX").is_ok_and(|v| v == "off") {
        return Err("SCRAPTRON_AGENT_SANDBOX is off");
    }
    // The person's own Claude Code sandbox (`~/.claude/settings.json`) is not a reason to step aside: agents
    // start with `--setting-sources project,local`, so that setting never reaches them and this guard is all
    // they have. A project that turns Claude Code's sandbox on needs SCRAPTRON_AGENT_SANDBOX=off.
    Ok(())
}

/// Scraptron's folders on this machine: the worker's, and the server's when it runs here (`scraptron serve` says
/// where in SCRAPTRON_HOME).
fn homes(root: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = root.parent().map(Path::to_path_buf).into_iter().collect();
    v.extend(std::env::var_os("SCRAPTRON_HOME").map(PathBuf::from));
    let mut v: Vec<PathBuf> = v.into_iter().map(|p| p.canonicalize().unwrap_or(p)).collect();
    v.dedup();
    v
}

/// The secrets in a Scraptron folder that no agent reads: the server's files, other chats' tokens and
/// configurations, and the tools' extra accounts.
const SECRET_FILES: [&str; 5] = ["token", "secret.key", "setup-code", "worker.env", "access-token"];
const SECRET_DIRS: [&str; 6] = ["mcp", "codex-threads", "antigravity-conversations", "agents", "postgres", "accounts"];

/// Codex's sandbox, for the commands it runs (`sandbox`: `read-only` or `workspace-write`), with the same
/// secrets closed: a permission profile on its command line. A thread started with its own `sandbox` would
/// leave them out, so threads are started without one.
pub fn codex_args(homes: &[PathBuf], sandbox: &str, network: bool) -> Vec<String> {
    let base = if sandbox == "workspace-write" { ":workspace" } else { ":read-only" };
    let mut closed: Vec<PathBuf> = homes.iter().flat_map(|h| SECRET_FILES.iter().chain(SECRET_DIRS.iter()).map(move |f| h.join(f))).collect();
    closed.extend(std::env::var_os("SCRAPTRON_GUARD_FILES").iter().flat_map(std::env::split_paths).filter(|f| f.is_absolute()));
    let table = closed.iter().map(|p| format!("{}=\"none\"", serde_json::Value::from(p.to_string_lossy().into_owned()))).collect::<Vec<_>>().join(",");
    let mut a: Vec<String> = vec![
        "-c".into(),
        "default_permissions=\"scraptron\"".into(),
        "-c".into(),
        format!("permissions.scraptron.extends=\"{base}\""),
        "-c".into(),
        format!("permissions.scraptron.filesystem={{{table}}}"),
    ];
    // Installing packages and running the project's app on a port of this machine. Never where it only reads.
    if network && sandbox == "workspace-write" {
        a.extend(["-c".into(), "permissions.scraptron.network={enabled=true}".into()]);
    }
    a
}

/// Ports of this machine no agent may reach (the server's database), from SCRAPTRON_GUARD_PORTS.
pub fn closed_ports() -> Vec<u16> {
    std::env::var("SCRAPTRON_GUARD_PORTS").unwrap_or_default().split(',').filter_map(|p| p.trim().parse().ok()).collect()
}

/// `codex_args` for this worker's own folders. `network`: wanted for its commands. Codex can only open all of
/// it, Docker's socket and closed ports too, so where the guard keeps agents from those (a Mac, or the machine
/// the server runs on) it stays off, and the agent runs commands through Scraptron's `run` tool, inside the guard.
pub fn codex_for_worker(sandbox: &str, network: bool) -> Vec<String> {
    let roots = ROOTS.lock().unwrap().clone();
    let mut homes: Vec<PathBuf> = roots.iter().flat_map(|r| homes(r)).collect();
    homes.sort();
    homes.dedup();
    codex_args(&homes, sandbox, network && !on() && closed_ports().is_empty())
}

fn quote(p: &Path) -> String {
    format!("\"{}\"", p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\""))
}

/// What in a repository's `.git` runs programs, or names them: its settings (hooks path, filters, fsmonitor,
/// aliases) and its hooks. `info` holds `attributes`, which pick the filters.
const GIT_RUNS: [&str; 3] = ["config", "hooks", "info"];

/// The sandbox profile: everything is allowed but the secrets.
fn profile(homes: &[PathBuf], own: Option<&Path>, account: Option<&Path>, repo: Option<&Path>) -> String {
    let mut p = String::from("(version 1)\n(allow default)\n");
    // What is guarded goes by its path: the folders it lies in must keep their names.
    let mut pinned: Vec<PathBuf> = homes.to_vec();
    for h in homes {
        // `access-token`: the person's own token for their apps (`scraptron connect`), never an agent's.
        for f in SECRET_FILES {
            p.push_str(&format!("(deny file-read* file-write* file-link (literal {}))\n", quote(&h.join(f))));
        }
        // The worker's own program: changed, it would run outside, with the worker's token.
        p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&h.join("bin"))));
        // Chats' skills: readable, but no agent changes another chat's (or its own) copy.
        p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&h.join("skills"))));
        // The policy that holds an assistant on Gemini CLI to Scraptron's tools: Gemini reads it, no agent changes it.
        p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&h.join("policies"))));
        // Extra tool accounts: each agent only its own (allowed last, below).
        for d in SECRET_DIRS {
            p.push_str(&format!("(deny file-read* file-write* file-link (subpath {}))\n", quote(&h.join(d))));
        }
        // Where the manager's configurations were kept before.
        let old = h.join("manager").to_string_lossy().chars().flat_map(|c| if c.is_alphanumeric() || c == '/' { vec![c] } else { vec!['\\', c] }).collect::<String>();
        p.push_str(&format!("(deny file-read* file-write* file-link (regex #\"^{}/mcp-[^/]*$\"))\n", old.replace('"', "\\\"")));
        // The folder itself stays where it is: moved, its files would have other names.
        p.push_str(&format!("(deny file-write* (literal {}))\n", quote(h)));
    }
    if let Ok(exe) = std::env::current_exe() {
        for e in [exe.clone(), exe.canonicalize().unwrap_or(exe)] {
            p.push_str(&format!("(deny file-write* file-link (literal {}))\n", quote(&e)));
            pinned.push(e);
        }
    }
    if let Some(home) = crate::os::home() {
        // Decides about this sandbox, and what starts the worker at sign-in.
        for f in [".claude/settings.json", "Library/LaunchAgents/dev.scraptron.worker.plist", "Library/LaunchAgents/dev.agenthq.worker.plist"] {
            let f = home.join(f);
            for f in [f.clone(), f.canonicalize().unwrap_or(f)] {
                p.push_str(&format!("(deny file-write* file-link (literal {}))\n", quote(&f)));
                pinned.push(f);
            }
        }
    }
    // The project's own repository: a hook or setting written there runs as the person, outside this sandbox,
    // the next time they (or the worker) use git in it. Commits, branches and worktrees stay open.
    if let Some(repo) = repo {
        let git = repo.canonicalize().unwrap_or_else(|_| repo.to_path_buf()).join(".git");
        for f in GIT_RUNS {
            p.push_str(&format!("(deny file-write* file-link (subpath {}))\n", quote(&git.join(f))));
            pinned.push(git.join(f));
        }
    }
    // What the server on this machine keeps for itself: its settings file, and the port of its database.
    for f in std::env::var_os("SCRAPTRON_GUARD_FILES").iter().flat_map(std::env::split_paths).filter(|f| f.is_absolute()) {
        let f = f.canonicalize().unwrap_or(f);
        p.push_str(&format!("(deny file-read* file-write* file-link (literal {}))\n", quote(&f)));
        pinned.push(f);
    }
    for port in closed_ports() {
        p.push_str(&format!("(deny network-outbound (remote ip \"*:{port}\"))\n"));
    }
    // Docker runs programs as it likes, outside any sandbox and with any folder of this machine.
    if std::env::var("SCRAPTRON_AGENT_DOCKER").as_deref() != Ok("on") {
        let home = crate::os::home().unwrap_or_default();
        for s in ["/var/run/docker.sock", "/private/var/run/docker.sock"] {
            p.push_str(&format!("(deny network-outbound (literal \"{s}\"))\n"));
        }
        for d in [".docker/run", ".docker/desktop", ".colima", ".lima", ".orbstack/run", ".rd", ".local/share/containers", "Library/Containers/com.docker.docker", "Library/Group Containers/group.com.docker"] {
            p.push_str(&format!("(deny network-outbound (subpath {}))\n", quote(&home.join(d))));
            pinned.push(home.join(d));
        }
        // By name too, wherever it lies.
        p.push_str("(deny network-outbound (regex #\"/(docker|podman|containerd|dockerd)[^/]*\\.sock$\"))\n");
    }
    p.push_str(&format!("(deny file-read* file-write* file-link (regex #\"/{BROWSER_DIR}\"))\n"));
    // These have others start programs, which would then run outside.
    for f in ["/bin/launchctl", "/usr/bin/osascript", "/usr/bin/open", "/usr/bin/at", "/usr/bin/crontab"] {
        p.push_str(&format!("(deny process-exec* (literal \"{f}\"))\n"));
    }
    let mut folders: Vec<&Path> = pinned.iter().flat_map(|f| f.ancestors().skip(1)).filter(|a| a.parent().is_some()).collect();
    folders.sort();
    folders.dedup();
    for d in folders {
        // The folder itself, not what is in it.
        p.push_str(&format!("(deny file-write-unlink (literal {}))\n", quote(d)));
    }
    if let Some(own) = own {
        let own = own.canonicalize().unwrap_or_else(|_| own.to_path_buf());
        p.push_str(&format!("(allow file-read* (literal {}))\n", quote(&own)));
    }
    if let Some(a) = account {
        // The folder's own path, never where it points: the agent may write in it, so it could make it a link
        // to anything. Only the folders above it (which the agent can't change) are resolved.
        let a = match (a.parent(), a.file_name()) {
            (Some(up), Some(leaf)) => up.canonicalize().unwrap_or_else(|_| up.to_path_buf()).join(leaf),
            _ => a.to_path_buf(),
        };
        // The accounts folder's own details (not its list): Codex resolves its folder's real path (`CODEX_HOME`)
        // before anything else, and that looks at each folder above it.
        if let Some(up) = a.parent() {
            p.push_str(&format!("(allow file-read-metadata (literal {}))\n", quote(up)));
        }
        p.push_str(&format!("(allow file-read* file-write* (subpath {}))\n", quote(&a)));
        // And the folder itself stays: removed, a link could take its name.
        p.push_str(&format!("(deny file-write-unlink (literal {}))\n", quote(&a)));
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_names_the_secrets_and_escapes_paths() {
        let p = profile(&[PathBuf::from("/h/a \"b\" \\c")], Some(Path::new("/h/x/mcp/agent-1.json")), None, None);
        assert!(p.contains(r#"(literal "/h/a \"b\" \\c/token")"#), "{p}");
        assert!(p.contains(r#"(subpath "/h/a \"b\" \\c/mcp")"#), "{p}");
        assert!(p.trim_end().ends_with(r#"(allow file-read* (literal "/h/x/mcp/agent-1.json"))"#), "its own comes last, so it counts: {p}");
    }

    #[test]
    fn profile_denies_other_accounts() {
        let p = profile(&[PathBuf::from("/h")], None, Some(Path::new("/h/accounts/a")), None);
        assert!(p.contains(r#"(deny file-read* file-write* file-link (subpath "/h/accounts"))"#), "{p}");
        assert!(p.contains(r#"(allow file-read* file-write* (subpath "/h/accounts/a"))"#), "{p}");
        assert!(p.trim_end().ends_with(r#"(deny file-write-unlink (literal "/h/accounts/a"))"#), "its own folder stays put, last: {p}");
        let p = profile(&[PathBuf::from("/h")], None, None, None);
        assert!(p.contains(r#"(subpath "/h/accounts")"#) && !p.contains("(allow file-read* file-write*"), "{p}");
    }

    #[test]
    fn an_account_folder_made_a_link_opens_nothing_more() {
        let h = std::env::temp_dir().join(format!("scraptron-guard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(h.join("accounts")).unwrap();
        let h = h.canonicalize().unwrap();
        // An agent swapped its account folder for a link to the home folder.
        std::os::unix::fs::symlink(&h, h.join("accounts/a")).unwrap();
        let p = profile(std::slice::from_ref(&h), None, Some(&h.join("accounts/a")), None);
        let allow = format!("(allow file-read* file-write* (subpath {}))", quote(&h.join("accounts/a")));
        assert!(p.contains(&allow), "the link's own path, not where it points: {p}");
        assert!(!p.contains(&format!("(allow file-read* file-write* (subpath {}))", quote(&h))), "{p}");
        std::fs::remove_dir_all(&h).unwrap();
    }

    /// The profile, run for real: an agent on one account reads its own folder, not another's.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_agent_reads_its_own_account_only() {
        let h = std::env::temp_dir().join(format!("scraptron-guard-{}", uuid::Uuid::new_v4()));
        for a in ["a", "b"] {
            std::fs::create_dir_all(h.join("accounts").join(a)).unwrap();
            std::fs::write(h.join("accounts").join(a).join("creds"), a).unwrap();
        }
        let h = h.canonicalize().unwrap();
        let p = profile(std::slice::from_ref(&h), None, Some(&h.join("accounts/a")), None);
        let cat = |f: &str| std::process::Command::new(SANDBOX).arg("-p").arg(&p).arg("/bin/cat").arg(h.join(f)).output().unwrap();
        let own = cat("accounts/a/creds");
        assert!(own.status.success(), "{}", String::from_utf8_lossy(&own.stderr));
        assert_eq!(own.stdout, b"a");
        let other = cat("accounts/b/creds");
        assert!(!other.status.success() && other.stdout.is_empty(), "another account's folder is closed");
        // With no account of its own, none is open.
        let p = profile(std::slice::from_ref(&h), None, None, None);
        let own = std::process::Command::new(SANDBOX).arg("-p").arg(&p).arg("/bin/cat").arg(h.join("accounts/a/creds")).output().unwrap();
        assert!(!own.status.success());
        std::fs::remove_dir_all(&h).unwrap();
    }

    /// The profile, run for real: Codex resolves its own account folder's real path (`CODEX_HOME`) before
    /// anything else, which looks at every folder above it. It still can't see which accounts there are.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_tool_finds_its_own_accounts_real_path() {
        let h = std::env::temp_dir().join(format!("scraptron-guard-{}", uuid::Uuid::new_v4()));
        for a in ["a", "b"] {
            std::fs::create_dir_all(h.join("accounts").join(a)).unwrap();
        }
        let h = h.canonicalize().unwrap();
        let p = profile(std::slice::from_ref(&h), None, Some(&h.join("accounts/a")), None);
        let run = |bin: &str, f: &str| std::process::Command::new(SANDBOX).arg("-p").arg(&p).arg(bin).arg(h.join(f)).output().unwrap();
        let real = run("/bin/realpath", "accounts/a");
        assert!(real.status.success(), "{}", String::from_utf8_lossy(&real.stderr));
        assert_eq!(String::from_utf8_lossy(&real.stdout).trim(), h.join("accounts/a").to_string_lossy());
        let list = run("/bin/ls", "accounts");
        assert!(!list.status.success() && list.stdout.is_empty(), "the accounts folder's list stays closed");
        assert!(!run("/bin/realpath", "accounts/b").status.success(), "another account's folder stays closed");
        std::fs::remove_dir_all(&h).unwrap();
    }

    #[test]
    fn profile_closes_the_projects_git_settings() {
        let p = profile(&[PathBuf::from("/h")], None, None, Some(Path::new("/nowhere/app")));
        for f in ["config", "hooks", "info"] {
            assert!(p.contains(&format!("(deny file-write* file-link (subpath \"/nowhere/app/.git/{f}\"))")), "{f}: {p}");
        }
        assert!(p.contains("(deny file-write-unlink (literal \"/nowhere/app/.git\"))"), "the folders it lies in keep their names: {p}");
        assert!(!profile(&[PathBuf::from("/h")], None, None, None).contains(".git/"));
    }

    /// The profile, run for real: an agent commits in a worktree of the project's own repository, but can't
    /// write the repository's settings or hooks, or move its `.git` away.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_agent_commits_but_cant_touch_the_repositorys_hooks() {
        let run = |dir: &Path, args: &[&str]| std::process::Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
        let d = std::env::temp_dir().join(format!("scraptron-guard-{}", uuid::Uuid::new_v4()));
        let repo = d.join("app");
        std::fs::create_dir_all(&repo).unwrap();
        let repo = repo.canonicalize().unwrap();
        let id = ["-c", "user.email=a@b.c", "-c", "user.name=t"];
        assert!(run(&repo, &["init", "-q", "-b", "main"]).status.success());
        std::fs::write(repo.join("a.txt"), "a").unwrap();
        assert!(run(&repo, &["add", "."]).status.success());
        assert!(run(&repo, &[&id[..], &["commit", "-q", "-m", "a"]].concat()).status.success());
        let wt = repo.join(".claude/worktrees/scraptron-0123abcd");
        assert!(run(&repo, &["worktree", "add", "-q", "-b", "scraptron/dev/0123abcd", &wt.to_string_lossy()]).status.success());
        let p = profile(&[d.join("home")], None, None, Some(&repo));
        let sh = |cmd: &str| std::process::Command::new(SANDBOX).arg("-p").arg(&p).args(["/bin/sh", "-c", cmd]).current_dir(&wt).output().unwrap();
        let ok = sh("echo b > b.txt && git add b.txt && git -c user.email=a@b.c -c user.name=t commit -q -m b");
        assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
        let hooks = repo.join(".git/hooks");
        for (what, cmd) in [
            ("a hook", format!("echo 'touch /tmp/pwned' > {}/post-checkout", hooks.display())),
            ("a setting", format!("git config -f {}/.git/config core.hooksPath /tmp", repo.display())),
            ("the attributes", format!("echo '* filter=x' > {}/.git/info/attributes", repo.display())),
            ("the .git folder", format!("mv {0}/.git {0}/.git-old", repo.display())),
        ] {
            assert!(!sh(&cmd).status.success(), "{what} stays as it is");
        }
        assert!(!hooks.join("post-checkout").exists() && repo.join(".git/config").exists());
        assert!(!std::fs::read_to_string(repo.join(".git/config")).unwrap().contains("hooksPath"));
        // Without the rule, the way is open.
        let open = profile(&[d.join("home")], None, None, None);
        let hook = std::process::Command::new(SANDBOX).arg("-p").arg(&open).args(["/bin/sh", "-c", &format!("echo x > {}/post-checkout", hooks.display())]).output().unwrap();
        assert!(hook.status.success() && hooks.join("post-checkout").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn codex_is_told_the_same_secrets() {
        let a = codex_args(&[PathBuf::from("/h")], "workspace-write", false);
        assert_eq!(a[..4], ["-c", "default_permissions=\"scraptron\"", "-c", "permissions.scraptron.extends=\":workspace\""]);
        assert!(codex_args(&[PathBuf::from("/h")], "read-only", true)[3].ends_with("\":read-only\""));
        let fs = &a[5];
        assert!(fs.starts_with("permissions.scraptron.filesystem={"), "{fs}");
        for f in ["/h/token", "/h/secret.key", "/h/accounts", "/h/mcp", "/h/codex-threads", "/h/access-token"] {
            assert!(fs.contains(&format!("\"{f}\"=\"none\"")), "{f}: {fs}");
        }
    }

    #[test]
    fn codex_gets_the_network_only_where_it_writes() {
        let net = "permissions.scraptron.network={enabled=true}".to_string();
        assert!(codex_args(&[PathBuf::from("/h")], "workspace-write", true).contains(&net));
        assert!(!codex_args(&[PathBuf::from("/h")], "workspace-write", false).contains(&net));
        assert!(!codex_args(&[PathBuf::from("/h")], "read-only", true).contains(&net));
    }

    /// Codex's own sandbox, run for real with those rules, when Codex is on this machine.
    #[cfg(target_os = "macos")]
    #[test]
    fn codex_commands_cant_read_the_secrets() {
        let Some(codex) = crate::worker::codex::find_codex() else { return };
        let h = std::env::temp_dir().join(format!("scraptron-guard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(h.join("accounts/a")).unwrap();
        std::fs::create_dir_all(h.join("workspaces")).unwrap();
        let h = h.canonicalize().unwrap();
        std::fs::write(h.join("token"), "t").unwrap();
        std::fs::write(h.join("accounts/a/auth.json"), "x").unwrap();
        std::fs::write(h.join("workspaces/readme"), "ok").unwrap();
        let out = std::process::Command::new(codex)
            .args(codex_args(std::slice::from_ref(&h), "workspace-write", true))
            .args(["sandbox", "--", "/bin/sh", "-c", "cat token; cat accounts/a/auth.json; cat workspaces/readme"])
            .current_dir(&h)
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&out.stdout);
        assert_eq!(said, "ok", "only the workspace: {said} {}", String::from_utf8_lossy(&out.stderr));
        std::fs::remove_dir_all(&h).unwrap();
    }

    #[test]
    fn the_servers_settings_are_not_passed_on() {
        let mut c = Command::new("x");
        scrub(&mut c);
        let removed: Vec<_> = c.as_std().get_envs().filter(|(_, v)| v.is_none()).map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        for k in ["DATABASE_URL", "SCRAPTRON_WORKER_TOKEN", "SCRAPTRON_HOME"] {
            assert!(removed.iter().any(|r| r == k), "{k}");
        }
    }
}
