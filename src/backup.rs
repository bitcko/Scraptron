//! Backups: everything Scraptron keeps, in one file you can copy elsewhere, and back again.
//!
//! The file is a line `SCRAPTRON BACKUP 1`, a line of JSON (when, the database's schema version, and the
//! size of each part), then the parts: every table as Postgres writes it with `COPY … TO STDOUT` (so no
//! `pg_dump` is needed on this machine), and the server's own key files (`secret.key`, which opens the
//! two-factor secrets, and the local `token`). It holds secrets, so it is written owner-only.
//!
//! Restoring needs the same schema version (start the server once so its migrations run, then restore) and
//! a database superuser (the Docker one is): foreign keys are checked as a whole, not table by table.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use anyhow::{bail, Context};
use chrono::{DateTime, Utc};
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

const MAGIC: &str = "SCRAPTRON BACKUP 1";
/// The server's files that belong in a backup (in its home folder).
const HOME_FILES: &[&str] = &["secret.key", "token"];

#[derive(Serialize, Deserialize)]
struct Part {
    name: String,
    bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    created_at: DateTime<Utc>,
    /// The latest migration the database had.
    schema: i64,
    tables: Vec<Part>,
    files: Vec<Part>,
}

/// What a backup or a restore did.
#[derive(Debug, Serialize)]
pub struct Summary {
    pub tables: usize,
    pub bytes: u64,
    pub schema: i64,
}

async fn schema(db: &PgPool) -> anyhow::Result<i64> {
    Ok(sqlx::query_scalar("SELECT COALESCE(max(version), 0) FROM _sqlx_migrations WHERE success").fetch_one(db).await?)
}

/// Scraptron's tables, in a stable order.
async fn tables(db: &PgPool) -> anyhow::Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT tablename::text FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_sqlx_migrations' ORDER BY tablename").fetch_all(db).await?)
}

fn quoted(t: &str) -> anyhow::Result<String> {
    if !t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') {
        bail!("unexpected table name {t:?}");
    }
    Ok(format!("\"{t}\""))
}

/// Writes a backup of the database and the server's key files in `home` to `out` (owner-only).
pub async fn write(db: &PgPool, home: &Path, out: &Path) -> anyhow::Result<Summary> {
    let mut parts: Vec<(Part, Vec<u8>)> = vec![];
    let mut conn = db.acquire().await?;
    // One snapshot of everything: a transaction that only reads.
    sqlx::query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY").execute(&mut *conn).await?;
    for t in tables(db).await? {
        let mut data = vec![];
        {
            let mut stream = conn.copy_out_raw(&format!("COPY {} TO STDOUT", quoted(&t)?)).await?;
            while let Some(chunk) = stream.try_next().await? {
                data.extend_from_slice(&chunk);
            }
        }
        parts.push((Part { name: t, bytes: data.len() as u64 }, data));
    }
    sqlx::query("COMMIT").execute(&mut *conn).await?;
    let mut files = vec![];
    for f in HOME_FILES {
        if let Ok(data) = std::fs::read(home.join(f)) {
            files.push((Part { name: f.to_string(), bytes: data.len() as u64 }, data));
        }
    }
    let manifest = Manifest {
        created_at: Utc::now(),
        schema: schema(db).await?,
        tables: parts.iter().map(|(p, _)| Part { name: p.name.clone(), bytes: p.bytes }).collect(),
        files: files.iter().map(|(p, _)| Part { name: p.name.clone(), bytes: p.bytes }).collect(),
    };
    if let Some(dir) = out.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
    }
    // Written next to it first, so a backup cut short never takes the name of a good one.
    let tmp = out.with_extension("partial");
    {
        use std::io::Write;
        let mut f = std::io::BufWriter::new(crate::os::private_file(&tmp, false).with_context(|| format!("write {}", tmp.display()))?);
        writeln!(f, "{MAGIC}")?;
        writeln!(f, "{}", serde_json::to_string(&manifest)?)?;
        for (_, data) in parts.iter().chain(files.iter()) {
            f.write_all(data)?;
        }
        f.flush()?;
    }
    std::fs::rename(&tmp, out)?;
    let bytes = std::fs::metadata(out)?.len();
    Ok(Summary { tables: manifest.tables.len(), bytes, schema: manifest.schema })
}

/// Puts a backup back: every table's rows replaced by the backup's, and the server's key files in `home`.
/// Refuses a database that already has accounts unless `replace`, and a backup of another schema version.
pub async fn restore(db: &PgPool, home: &Path, file: &Path, replace: bool) -> anyhow::Result<Summary> {
    let raw = std::fs::read(file).with_context(|| format!("read {}", file.display()))?;
    let first = raw.iter().position(|b| *b == b'\n').context("this isn't a Scraptron backup")?;
    if &raw[..first] != MAGIC.as_bytes() {
        bail!("{} isn't a Scraptron backup.", file.display());
    }
    let second = first + 1 + raw[first + 1..].iter().position(|b| *b == b'\n').context("the backup is damaged")?;
    let manifest: Manifest = serde_json::from_slice(&raw[first + 1..second]).context("the backup is damaged")?;
    let now = schema(db).await?;
    if now != manifest.schema {
        bail!(
            "The backup is from database version {}, this database is at {now}. Start the matching Scraptron once (so its database is set up), then restore.",
            manifest.schema
        );
    }
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(db).await?;
    if users > 0 && !replace {
        bail!("This database already has accounts. Restore with --replace to put the backup in their place (stop the server first).");
    }
    let known = tables(db).await?;
    let mut tx = db.begin().await?;
    sqlx::query("SET LOCAL session_replication_role = replica")
        .execute(&mut *tx)
        .await
        .context("Restoring needs a database superuser (the Docker database's user is one)")?;
    let all: Vec<String> = known.iter().map(|t| quoted(t)).collect::<anyhow::Result<_>>()?;
    if !all.is_empty() {
        sqlx::query(&format!("TRUNCATE {} CASCADE", all.join(", "))).execute(&mut *tx).await?;
    }
    let mut at = second + 1;
    let mut bytes = 0;
    for p in &manifest.tables {
        let end = at + p.bytes as usize;
        let data = raw.get(at..end).context("the backup is cut short")?;
        at = end;
        if !known.contains(&p.name) {
            continue;
        }
        let mut copy = tx.copy_in_raw(&format!("COPY {} FROM STDIN", quoted(&p.name)?)).await?;
        copy.send(data).await?;
        copy.finish().await?;
        bytes += p.bytes;
    }
    // Counters (ids that count up) continue after the rows that came back.
    let serials: Vec<(String, String)> = sqlx::query_as(
        "SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'",
    )
    .fetch_all(&mut *tx)
    .await?;
    for (t, c) in serials {
        if !c.chars().all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == '_') {
            continue;
        }
        let q = quoted(&t)?;
        sqlx::query(&format!("SELECT setval(pg_get_serial_sequence('{q}', '{c}'), COALESCE((SELECT max(\"{c}\") FROM {q}), 0) + 1, false)")).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    std::fs::create_dir_all(home)?;
    for p in &manifest.files {
        let end = at + p.bytes as usize;
        let data = raw.get(at..end).context("the backup is cut short")?;
        at = end;
        if HOME_FILES.contains(&p.name.as_str()) {
            use std::io::Write;
            crate::os::private_file(&home.join(&p.name), false)?.write_all(data)?;
        }
    }
    Ok(Summary { tables: manifest.tables.len(), bytes, schema: manifest.schema })
}

// ---------- daily backups ----------

/// The server's home folder (its key files), set at start for the daily backup.
static HOME: OnceLock<PathBuf> = OnceLock::new();

pub fn set_home(home: PathBuf) {
    let _ = HOME.set(home);
}

pub const SETTING: &str = "backup";

/// The daily backup: on or off, which folder, how many to keep, and how the last one went.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Setting {
    pub enabled: bool,
    pub folder: String,
    pub keep: u32,
    #[serde(default)]
    pub last_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub last_error: String,
}

pub async fn load(db: &PgPool) -> Setting {
    let v: Option<serde_json::Value> = sqlx::query_scalar("SELECT value FROM settings WHERE key = $1").bind(SETTING).fetch_optional(db).await.ok().flatten();
    v.and_then(|v| serde_json::from_value(v).ok()).unwrap_or(Setting { enabled: false, folder: String::new(), keep: 7, last_at: None, last_error: String::new() })
}

pub async fn save(db: &PgPool, s: &Setting) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()")
        .bind(SETTING)
        .bind(serde_json::to_value(s).unwrap_or_default())
        .execute(db)
        .await?;
    Ok(())
}

/// `~/x` on this machine.
pub fn folder_path(folder: &str) -> PathBuf {
    match folder.trim().strip_prefix("~/") {
        Some(rest) => crate::os::home().map(|h| h.join(rest)).unwrap_or_else(|| PathBuf::from(folder)),
        None => PathBuf::from(folder.trim()),
    }
}

/// The backups in `folder`, newest first.
pub fn list(folder: &Path) -> Vec<(String, u64, DateTime<Utc>)> {
    let mut out: Vec<(String, u64, DateTime<Utc>)> = std::fs::read_dir(folder)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.file_name().to_string_lossy().starts_with("scraptron-") && e.file_name().to_string_lossy().ends_with(".backup"))
                .filter_map(|e| {
                    let m = e.metadata().ok()?;
                    Some((e.file_name().to_string_lossy().to_string(), m.len(), m.modified().ok().map(DateTime::<Utc>::from)?))
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

/// Makes a backup in the setting's folder now, and keeps only the newest `keep`.
pub async fn now(db: &PgPool) -> anyhow::Result<String> {
    let s = load(db).await;
    if s.folder.trim().is_empty() {
        bail!("Pick a folder for backups first.");
    }
    let home = HOME.get().cloned().unwrap_or_else(|| crate::compat::home_in(&crate::os::home().unwrap_or_default()));
    let dir = folder_path(&s.folder);
    let name = format!("scraptron-{}.backup", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let result = write(db, &home, &dir.join(&name)).await;
    let mut s2 = load(db).await;
    s2.last_at = Some(Utc::now());
    s2.last_error = result.as_ref().err().map(|e| format!("{e:#}")).unwrap_or_default();
    save(db, &s2).await?;
    result?;
    for (old, _, _) in list(&dir).into_iter().skip(s.keep.max(1) as usize) {
        let _ = std::fs::remove_file(dir.join(old));
    }
    Ok(name)
}

/// From the scheduler, every minute: a backup when the daily one is on and the last is a day old.
pub async fn daily(db: &PgPool) {
    let s = load(db).await;
    let due = s.enabled && !s.folder.trim().is_empty() && s.last_at.is_none_or(|t| Utc::now() - t > chrono::Duration::hours(24));
    if due {
        if let Err(e) = now(db).await {
            tracing::warn!("daily backup failed: {e:#}");
        }
    }
}
