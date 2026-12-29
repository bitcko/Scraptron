//! What differs between macOS, Linux and Windows, in one place, so the rest of the code reads the same on all
//! three: the home folder, files only this user may read, ending a process with what it started, and how
//! programs are found.

use std::path::{Path, PathBuf};

/// This user's home folder (`HOME`, or `USERPROFILE` on Windows).
pub fn home() -> Option<PathBuf> {
    let v = std::env::var_os("HOME").filter(|h| !h.is_empty());
    #[cfg(windows)]
    let v = v.or_else(|| std::env::var_os("USERPROFILE").filter(|h| !h.is_empty()));
    v.map(PathBuf::from)
}

/// Makes a folder only this user may open. On Windows a folder in the user's profile already is.
pub fn make_private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Opens a file for writing that only this user may read (0600 on macOS and Linux). `new`: fail when it exists.
pub fn private_file(path: &Path, new: bool) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true);
    if new {
        o.create_new(true);
    } else {
        o.create(true).truncate(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

/// Lets a file be run (no-op on Windows, where the name decides).
pub fn make_runnable(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// Asks a process and everything it started to end (`force`: right now). The process must have been started
/// in its own group (`own_group`).
pub fn end_tree(pid: u32, force: bool) {
    #[cfg(unix)]
    {
        let how = if force { "-KILL" } else { "-TERM" };
        let _ = std::process::Command::new("kill").args([how, &format!("-{pid}")]).stderr(std::process::Stdio::null()).status();
    }
    #[cfg(windows)]
    {
        // Console programs have no window to close, so asking is the same as telling: both end the tree.
        let _ = force;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

/// Names, in the environment of an agent and of all it starts, the chat they belong to.
pub const CHAT_MARK: &str = "SCRAPTRON_CHAT";

/// The processes whose environment has `key=value`, with their groups. An app put in the background leaves its
/// agent's group and, once its shell is gone, its family too: what it was started with is all that still tells.
/// Empty on Windows, where `taskkill /T` ends the family.
pub fn marked(key: &str, value: &str) -> Vec<(u32, u32)> {
    let want = format!("{key}={value}");
    #[cfg(target_os = "linux")]
    {
        let has = |pid: u32| std::fs::read(format!("/proc/{pid}/environ")).is_ok_and(|e| e.split(|b| *b == 0).any(|v| v == want.as_bytes()));
        let group = |pid: u32| std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?.rsplit_once(')')?.1.split_whitespace().nth(2)?.parse().ok();
        let pids = std::fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok());
        pids.filter(|p| has(*p)).filter_map(|p| Some((p, group(p)?))).collect()
    }
    #[cfg(all(unix, not(target_os = "linux")))]
    {
        let Ok(out) = std::process::Command::new("/bin/ps").args(["-axwwE", "-o", "pid=,pgid=,command="]).output() else { return vec![] };
        let line = |l: &str| {
            let mut w = l.split_whitespace();
            let (pid, group) = (w.next()?.parse().ok()?, w.next()?.parse().ok()?);
            w.any(|x| x == want).then_some((pid, group))
        };
        String::from_utf8_lossy(&out.stdout).lines().filter_map(line).collect()
    }
    #[cfg(not(unix))]
    {
        let _ = want;
        vec![]
    }
}

/// Ends everything started with `key=value` in its environment, and the groups it is in: asked now, made to
/// 3 seconds later.
pub fn end_marked(key: &'static str, value: &str) {
    fn signal(found: &[(u32, u32)], how: &str) {
        let me = std::process::id();
        let own = found.iter().find(|(p, _)| *p == me).map(|(_, g)| *g);
        let mut to: Vec<String> = found.iter().filter(|(p, _)| *p != me).map(|(p, _)| p.to_string()).collect();
        to.extend(found.iter().filter(|(p, g)| *p != me && *g > 1 && Some(*g) != own).map(|(_, g)| format!("-{g}")));
        to.sort();
        to.dedup();
        if !to.is_empty() {
            let _ = std::process::Command::new("kill").arg(how).arg("--").args(to).stderr(std::process::Stdio::null()).status();
        }
    }
    let found = marked(key, value);
    if found.is_empty() {
        return;
    }
    signal(&found, "-TERM");
    let value = value.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        signal(&marked(key, &value), "-KILL");
    });
}

/// Starts the command in a group of its own, so `end_tree` reaches what it starts and Ctrl-C in the worker's
/// terminal doesn't reach it. On Windows it also gets no console window of its own.
pub fn own_group(cmd: &mut tokio::process::Command) {
    #[cfg(unix)]
    cmd.process_group(0);
    #[cfg(windows)]
    {
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
}

/// How a program is called on this system: `claude` on macOS and Linux; `claude.exe`, then `claude.cmd`
/// (npm's wrapper) on Windows.
pub fn program_names(name: &str) -> Vec<String> {
    if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd")]
    } else {
        vec![name.to_string()]
    }
}

/// The first of `fixed`, then of `name` in the folders of PATH, that exists.
pub fn find_program(name: &str, fixed: Vec<PathBuf>) -> Option<PathBuf> {
    let mut cands = fixed;
    for dir in std::env::var_os("PATH").iter().flat_map(std::env::split_paths).filter(|d| !d.as_os_str().is_empty()) {
        cands.extend(program_names(name).into_iter().map(|n| dir.join(n)));
    }
    cands.into_iter().find(|p| p.is_file())
}

/// "killed (signal 9)" when a signal ended it.
pub fn killed_by(status: &std::process::ExitStatus) -> Option<i32> {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        status.signal()
    }
    #[cfg(not(unix))]
    {
        let _ = status;
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn programs_are_found_by_their_system_name() {
        let names = super::program_names("claude");
        if cfg!(windows) {
            assert_eq!(names, ["claude.exe", "claude.cmd"]);
        } else {
            assert_eq!(names, ["claude"]);
        }
    }

    #[test]
    fn finds_a_program_in_the_fixed_places_first() {
        let dir = std::env::temp_dir().join(format!("scraptron-os-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("tool");
        std::fs::write(&p, b"x").unwrap();
        assert_eq!(super::find_program("scraptron-no-such-tool", vec![dir.join("missing"), p.clone()]), Some(p));
        assert_eq!(super::find_program("scraptron-no-such-tool", vec![]), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
