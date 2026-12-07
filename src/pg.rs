//! A Postgres of Scraptron's own, for a one-step install: with no `DATABASE_URL`, `scraptron serve` makes
//! a database cluster in `<home>/postgres` and starts it on 127.0.0.1 only, with a password only this
//! user can read. It uses the Postgres programs installed on the machine (Homebrew, apt, Postgres.app,
//! the Windows installer), found on the PATH or in their usual places.
//!
//! The password never goes on a command line or in a log: `initdb` reads it from a file, and the URL with
//! it stays in this process.

use std::path::{Path, PathBuf};
use std::process::Stdio;

use anyhow::{bail, Context};
use tokio::process::Command;

/// The database Scraptron uses, and whether this process started Postgres for it.
pub struct Database {
    pub url: String,
    /// Started here: stop it again when done (`stop`).
    pub started: bool,
    data: Option<PathBuf>,
    bin: Option<PathBuf>,
}

/// `DATABASE_URL` when given; otherwise Scraptron's own Postgres, made and started as needed.
pub async fn database(url: Option<String>, home: &Path) -> anyhow::Result<Database> {
    if let Some(url) = url.filter(|u| !u.trim().is_empty()) {
        return Ok(Database { url, started: false, data: None, bin: None });
    }
    own(home).await
}

impl Database {
    /// Stops Postgres if this process started it (a fast stop: open sessions end, nothing is lost).
    pub async fn stop(&self) {
        if let (true, Some(data), Some(bin)) = (self.started, &self.data, &self.bin) {
            let _ = Command::new(bin.join(exe("pg_ctl"))).arg("-D").arg(data).args(["-m", "fast", "-w", "stop"]).stdout(Stdio::null()).stderr(Stdio::null()).status().await;
        }
    }
}

fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// The folder with `initdb`, `pg_ctl` and `postgres`: `SCRAPTRON_PG_BIN`, Scraptron's own copy, the PATH,
/// then the usual places (newest version first).
pub fn find_bin(home: &Path) -> Option<PathBuf> {
    let has = |d: &Path| ["initdb", "pg_ctl", "postgres"].iter().all(|n| d.join(exe(n)).is_file());
    if let Some(d) = std::env::var_os("SCRAPTRON_PG_BIN").map(PathBuf::from) {
        return has(&d).then_some(d);
    }
    let mut dirs: Vec<PathBuf> = vec![home.join("postgres").join("bin")];
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    for v in (13..=20).rev() {
        dirs.push(PathBuf::from(format!("/opt/homebrew/opt/postgresql@{v}/bin")));
        dirs.push(PathBuf::from(format!("/usr/local/opt/postgresql@{v}/bin")));
        dirs.push(PathBuf::from(format!("/usr/lib/postgresql/{v}/bin")));
        dirs.push(PathBuf::from(format!("/usr/pgsql-{v}/bin")));
        dirs.push(PathBuf::from(format!(r"C:\Program Files\PostgreSQL\{v}\bin")));
    }
    dirs.push(PathBuf::from("/Applications/Postgres.app/Contents/Versions/latest/bin"));
    dirs.into_iter().find(|d| has(d))
}

/// How to get Postgres on this machine, for the error when none is found.
fn install_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        "Install it with `brew install postgresql@17` (or Postgres.app)"
    } else if cfg!(windows) {
        "Install it with `winget install PostgreSQL.PostgreSQL.17`"
    } else {
        "Install it with `sudo apt install postgresql` (or your system's package)"
    }
}

/// The settings Scraptron's own cluster runs with: this machine only, no socket file.
pub fn settings(port: u16) -> String {
    format!("\n# Scraptron's own database: this machine only.\nport = {port}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\n")
}

/// A free port on this machine, 5446 when it is.
fn free_port() -> u16 {
    if std::net::TcpListener::bind(("127.0.0.1", 5446)).is_ok() {
        return 5446;
    }
    std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(5446)
}

fn password() -> String {
    use rand::Rng;
    rand::thread_rng().sample_iter(&rand::distributions::Alphanumeric).take(32).map(char::from).collect()
}

async fn run(cmd: &mut Command, what: &str, log: &Path) -> anyhow::Result<()> {
    let out = cmd.stdin(Stdio::null()).output().await.with_context(|| format!("could not run {what}"))?;
    if !out.status.success() {
        let tail = std::fs::read_to_string(log).unwrap_or_default();
        let tail: Vec<&str> = tail.lines().rev().take(8).collect();
        bail!(
            "{what} failed: {}{}{}",
            String::from_utf8_lossy(&out.stderr).trim(),
            if tail.is_empty() { "" } else { "\n" },
            tail.into_iter().rev().collect::<Vec<_>>().join("\n")
        );
    }
    Ok(())
}

async fn own(home: &Path) -> anyhow::Result<Database> {
    let bin = find_bin(home).with_context(|| {
        format!("No DATABASE_URL, and no Postgres on this machine for Scraptron's own database. {}, then start Scraptron again; or set DATABASE_URL to a database you have.", install_hint())
    })?;
    let dir = home.join("postgres");
    crate::os::make_private_dir(&dir).context("make the database folder")?;
    let data = dir.join("data");
    let secret = dir.join("password");
    let log = dir.join("postgres.log");
    if !data.join("PG_VERSION").exists() {
        tracing::info!("making Scraptron's own database in {}", data.display());
        let _ = std::fs::remove_dir_all(&data);
        let pw = password();
        {
            use std::io::Write;
            let mut f = crate::os::private_file(&secret, false)?;
            f.write_all(pw.as_bytes())?;
        }
        run(
            Command::new(bin.join(exe("initdb")))
                .arg("-D")
                .arg(&data)
                .args(["-U", "scraptron", "-E", "UTF8", "--locale=C", "--auth=scram-sha-256"])
                .arg(format!("--pwfile={}", secret.display())),
            "initdb",
            &log,
        )
        .await?;
        use std::io::Write;
        let mut conf = std::fs::OpenOptions::new().append(true).open(data.join("postgresql.conf"))?;
        conf.write_all(settings(free_port()).as_bytes())?;
    }
    let pw = std::fs::read_to_string(&secret).context("read the database password")?.trim().to_string();
    let conf = std::fs::read_to_string(data.join("postgresql.conf")).unwrap_or_default();
    let port = conf
        .lines()
        .rev()
        .find_map(|l| l.trim().strip_prefix("port = ").and_then(|p| p.trim().parse::<u16>().ok()))
        .unwrap_or(5446);
    let running = Command::new(bin.join(exe("pg_ctl"))).arg("-D").arg(&data).arg("status").stdout(Stdio::null()).stderr(Stdio::null()).status().await.is_ok_and(|s| s.success());
    if !running {
        run(Command::new(bin.join(exe("pg_ctl"))).arg("-D").arg(&data).arg("-l").arg(&log).args(["-w", "-t", "60", "start"]), "starting Postgres", &log).await?;
    }
    let admin = format!("postgres://scraptron:{pw}@127.0.0.1:{port}/postgres");
    let db = sqlx::PgPool::connect(&admin).await.context("connect to Scraptron's own Postgres")?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'scraptron')").fetch_one(&db).await?;
    if !exists {
        sqlx::query("CREATE DATABASE scraptron").execute(&db).await?;
    }
    db.close().await;
    Ok(Database { url: format!("postgres://scraptron:{pw}@127.0.0.1:{port}/scraptron"), started: !running, data: Some(data), bin: Some(bin) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn its_own_cluster_is_this_machine_only() {
        let s = settings(5446);
        assert!(s.contains("listen_addresses = '127.0.0.1'"));
        assert!(s.contains("unix_socket_directories = ''"));
        assert!(s.contains("port = 5446"));
    }

    #[test]
    fn a_given_url_is_used_as_it_is() {
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        let d = rt.block_on(database(Some("postgres://x@db/y".into()), Path::new("/nowhere"))).unwrap();
        assert_eq!((d.url.as_str(), d.started), ("postgres://x@db/y", false));
    }

    #[test]
    fn no_postgres_says_how_to_get_it() {
        let dir = std::env::temp_dir().join(format!("scraptron-pg-{}", uuid::Uuid::new_v4()));
        // SAFETY: this test alone reads it.
        unsafe { std::env::set_var("SCRAPTRON_PG_BIN", dir.join("none")) };
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        let e = rt.block_on(database(None, &dir)).err().unwrap().to_string();
        assert!(e.contains("Install it with"), "{e}");
        unsafe { std::env::remove_var("SCRAPTRON_PG_BIN") };
    }
}
