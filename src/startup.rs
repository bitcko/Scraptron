//! Takes secrets out of what this process was started with. Any program of the same user can read another
//! one's starting environment, and neither removing a variable nor the macOS sandbox prevents that. So the
//! program starts itself again without them, and hands them over through a pipe.

//!
//! On Windows there is no such way to start again in place; the worker's settings there are kept in its
//! folder in the user's profile, which other users can't open.

#[cfg(unix)]
pub use unix::{hide_secrets, outlives_terminal};

#[cfg(unix)]
mod unix {
    use std::io::{Read, Write};
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::process::CommandExt;

    const SECRETS: &[&str] = &["SCRAPTRON_WORKER_TOKEN", "SCRAPTRON_PM_TOKEN", "DATABASE_URL", "HQ_WORKER_TOKEN", "HQ_PM_TOKEN"];
    const FD: &str = "SCRAPTRON_SECRETS_FD";

    extern "C" {
        fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    }
    const F_SETFD: i32 = 2;

    /// Call first thing, while nothing else runs. Afterwards the secrets are set as before, but only in this
    /// process's own memory.
    pub fn hide_secrets() -> anyhow::Result<()> {
        if let Some(fd) = std::env::var(FD).ok().and_then(|v| v.parse::<i32>().ok()).filter(|fd| *fd > 2) {
            std::env::remove_var(FD);
            // SAFETY: the copy that started this one left the descriptor open for exactly this.
            let mut pipe = unsafe { std::fs::File::from_raw_fd(fd) };
            let mut text = String::new();
            pipe.read_to_string(&mut text)?;
            for (k, v) in serde_json::from_str::<Vec<(String, String)>>(&text)? {
                std::env::set_var(k, v);
            }
            return Ok(());
        }
        let found: Vec<(&str, String)> = SECRETS.iter().filter_map(|k| Some((*k, std::env::var(k).ok().filter(|v| !v.is_empty())?))).collect();
        if found.is_empty() {
            return Ok(());
        }
        let text = serde_json::to_string(&found)?;
        // More wouldn't fit into the pipe, and nobody reads it yet.
        anyhow::ensure!(text.len() < 16_000, "the settings are too long");
        let (read, mut write) = std::io::pipe()?;
        write.write_all(text.as_bytes())?;
        drop(write);
        // SAFETY: lets the copy of this program inherit the pipe; nothing else runs yet.
        if unsafe { fcntl(read.as_raw_fd(), F_SETFD, 0) } == -1 {
            return Err(std::io::Error::last_os_error().into());
        }
        let mut again = std::process::Command::new(std::env::current_exe()?);
        again.args(std::env::args_os().skip(1)).env(FD, read.as_raw_fd().to_string());
        for (k, _) in &found {
            again.env_remove(k);
        }
        Err(again.exec().into())
    }

    extern "C" {
        fn signal(sig: i32, handler: usize) -> usize;
    }
    const SIGHUP: i32 = 1;
    const IGNORED: usize = 1;
    static OUTLIVES: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

    /// Started to outlive its terminal (`nohup`)? Looked up at the start, before anything handles the signal.
    pub fn outlives_terminal() -> bool {
        *OUTLIVES.get_or_init(|| {
            // SAFETY: only reads the disposition, by setting it and putting it back.
            unsafe {
                let was = signal(SIGHUP, IGNORED);
                signal(SIGHUP, was);
                was == IGNORED
            }
        })
    }
}

/// Nothing to do on Windows (see above).
#[cfg(not(unix))]
pub fn hide_secrets() -> anyhow::Result<()> {
    Ok(())
}

/// Windows has no hang-up signal: a closed console is handled by `worker::told_to_end`.
#[cfg(not(unix))]
pub fn outlives_terminal() -> bool {
    false
}
