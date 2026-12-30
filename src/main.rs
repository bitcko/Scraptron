use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context;
use clap::{Parser, Subcommand};
use scraptron::state::{AppState, Security};

#[derive(Parser)]
#[command(
    name = "scraptron",
    version,
    about = "Scraptron: your AI team on local workers"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Run the server (API + web UI) on 127.0.0.1. Also starts this machine's worker.
    Serve(ServeArgs),
    /// Run a worker: connects to the server and runs agent sessions here.
    /// The token comes from SCRAPTRON_WORKER_TOKEN (never on the command line, where other users could see it).
    Worker(WorkerArgs),
    /// The CEO Manager's tools as an MCP server on stdin/stdout (started by the worker for the manager).
    Mcp,
    /// Use Scraptron from one of your own agent apps: claude, codex, gemini, claude-desktop, cursor or vscode.
    /// Puts Scraptron's tools (as you, with an access token from Settings) and a Scraptron skill there.
    Connect {
        app: String,
        /// The Scraptron to use (default: this machine's).
        #[arg(long, env = "SCRAPTRON_SERVER", default_value = scraptron::connect::DEFAULT_SERVER)]
        server: String,
        /// Don't ask before changing the app's settings.
        #[arg(long)]
        yes: bool,
        /// Ask for a new access token even if one is kept.
        #[arg(long)]
        new_token: bool,
        #[arg(long, env = "SCRAPTRON_HOME")]
        home: Option<PathBuf>,
    },
    /// Claude Code's PreToolUse hook for agents with git access (started by Claude Code, not by people).
    #[command(hide = true)]
    GitHook,
    /// Back up everything (the database and the server's key files) into one file, owner-only.
    Backup {
        /// Where to write it (default: scraptron-<date>.backup here).
        #[arg(long)]
        out: Option<PathBuf>,
        /// Default: Scraptron's own database in SCRAPTRON_HOME.
        #[arg(long, env = "DATABASE_URL")]
        database_url: Option<String>,
        #[arg(long, env = "SCRAPTRON_HOME")]
        home: Option<PathBuf>,
    },
    /// Put a backup back. Stop the server first; the database must be at the backup's version (start the
    /// matching Scraptron once). A database with accounts is replaced only with --replace.
    Restore {
        file: PathBuf,
        #[arg(long)]
        replace: bool,
        /// Default: Scraptron's own database in SCRAPTRON_HOME.
        #[arg(long, env = "DATABASE_URL")]
        database_url: Option<String>,
        #[arg(long, env = "SCRAPTRON_HOME")]
        home: Option<PathBuf>,
    },
    /// Print a one-hour password reset link for an account (for a locked-out owner; needs the database).
    ResetLink {
        email: String,
        /// Default: Scraptron's own database in SCRAPTRON_HOME.
        #[arg(long, env = "DATABASE_URL")]
        database_url: Option<String>,
        /// The address people open, e.g. http://localhost:5173 or https://scraptron.example.com.
        #[arg(long, env = "SCRAPTRON_PUBLIC_URL", default_value = "http://localhost:4780")]
        public_url: String,
    },
}

#[derive(clap::Args)]
struct WorkerArgs {
    #[arg(long, env = "SCRAPTRON_SERVER", default_value = "http://127.0.0.1:4780")]
    server: String,
    /// Clones and worktrees. Defaults to ~/.scraptron/workspaces.
    #[arg(long, env = "SCRAPTRON_WORKSPACES")]
    workspaces: Option<PathBuf>,
}

#[derive(clap::Args)]
struct ServeArgs {
    #[arg(long, env = "SCRAPTRON_PORT", default_value_t = 4780)]
    port: u16,
    /// Default: Scraptron's own Postgres, made and started in SCRAPTRON_HOME (needs Postgres installed).
    #[arg(long, env = "DATABASE_URL")]
    database_url: Option<String>,
    /// Built web UI. Defaults to ./web/dist when it exists.
    #[arg(long, env = "SCRAPTRON_WEB_DIR")]
    web_dir: Option<PathBuf>,
    /// Accept requests from the Vite dev server (http://localhost:5173).
    #[arg(long)]
    dev: bool,
    /// App data folder (token file). Defaults to ~/.scraptron.
    #[arg(long, env = "SCRAPTRON_HOME")]
    home: Option<PathBuf>,
    /// Do not start this machine's worker.
    #[arg(long)]
    no_local_worker: bool,
    /// Hosted mode: the address people and workers use (https://scraptron.example.com), behind a TLS proxy.
    /// No local worker; the first account needs the setup code from the log; cookies are Secure.
    #[arg(long, env = "SCRAPTRON_PUBLIC_URL")]
    public_url: Option<String>,
    /// Address to listen on. Defaults to 127.0.0.1 (this Mac only); in a container behind the proxy, 0.0.0.0.
    #[arg(long, env = "SCRAPTRON_BIND", default_value = "127.0.0.1")]
    bind: std::net::IpAddr,
}

fn home_dir() -> PathBuf {
    scraptron::os::home().unwrap_or_else(|| PathBuf::from("."))
}

fn main() -> anyhow::Result<()> {
    scraptron::startup::hide_secrets()?;
    scraptron::startup::outlives_terminal();
    // The server's settings file is the server's: workers and tools don't take it over from its folder, and
    // have no use for its database.
    let server = !matches!(std::env::args().nth(1).as_deref(), Some("worker" | "mcp" | "git-hook"));
    if server {
        let _ = dotenvy::dotenv();
    } else {
        std::env::remove_var("DATABASE_URL");
    }
    scraptron::compat::adopt_settings();
    tokio::runtime::Runtime::new()?.block_on(run())
}

async fn run() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "scraptron=info,tower_http=warn".into()),
        )
        .init();
    match Cli::parse().cmd {
        Cmd::Serve(a) => serve(a).await,
        Cmd::Backup { out, database_url, home } => {
            let home = home.unwrap_or_else(|| scraptron::compat::home_in(&home_dir()));
            let pg = scraptron::pg::database(database_url, &home).await?;
            let db = scraptron::connect(&pg.url).await.context("connect to Postgres")?;
            let out = out.unwrap_or_else(|| PathBuf::from(format!("scraptron-{}.backup", chrono::Local::now().format("%Y%m%d-%H%M%S"))));
            let s = scraptron::backup::write(&db, &home, &out).await;
            db.close().await;
            pg.stop().await;
            let s = s?;
            println!("Backed up {} tables ({} KB) to {}. It holds the server's keys: keep it somewhere only you can read.", s.tables, s.bytes / 1024, out.display());
            Ok(())
        }
        Cmd::Restore { file, replace, database_url, home } => {
            let home = home.unwrap_or_else(|| scraptron::compat::home_in(&home_dir()));
            let pg = scraptron::pg::database(database_url, &home).await?;
            let db = scraptron::connect(&pg.url).await.context("connect to Postgres")?;
            let s = scraptron::backup::restore(&db, &home, &file, replace).await;
            db.close().await;
            pg.stop().await;
            let s = s?;
            println!("Restored {} tables ({} KB) from {}. Start the server again.", s.tables, s.bytes / 1024, file.display());
            Ok(())
        }
        Cmd::ResetLink { email, database_url, public_url } => {
            let pg = scraptron::pg::database(database_url, &scraptron::compat::home_in(&home_dir())).await?;
            let db = scraptron::connect(&pg.url).await.context("connect to Postgres")?;
            let found: Option<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE lower(email) = lower($1)").bind(email.trim()).fetch_optional(&db).await?;
            let link = match found {
                Some(user) => Some(scraptron::routes::security::create_reset_link(&db, user, None).await?),
                None => None,
            };
            db.close().await;
            pg.stop().await;
            let (path, expires) = link.with_context(|| format!("no account with the email {email}"))?;
            println!("{}{path}\n(works once, until {expires})", public_url.trim_end_matches('/'));
            Ok(())
        }
        Cmd::Mcp => {
            if std::env::var("SCRAPTRON_MCP_MODE").as_deref() == Ok("person") {
                // A person's own app: their access token, and this machine's Scraptron unless told otherwise.
                // The token itself, or (as `scraptron connect` sets it up) the owner-only file that holds it.
                let token = match std::env::var("SCRAPTRON_ACCESS_TOKEN").ok().filter(|t| !t.is_empty()) {
                    Some(t) => t,
                    None => {
                        let file = std::env::var("SCRAPTRON_ACCESS_TOKEN_FILE").context("No access token: run `scraptron connect <app>`, or set SCRAPTRON_ACCESS_TOKEN_FILE")?;
                        std::fs::read_to_string(&file).with_context(|| format!("reading the access token in {file}"))?.trim().to_string()
                    }
                };
                let server = std::env::var("SCRAPTRON_SERVER").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "http://127.0.0.1:4780".into());
                return scraptron::mcp::serve(scraptron::mcp::McpConfig { server, token, session: String::new(), agent: false, product_owner: false, scrum_master: false, person: true });
            }
            if std::env::var("SCRAPTRON_MCP_MODE").as_deref() == Ok("agent") {
                let opt = |k: &str| std::env::var(k).unwrap_or_default();
                return scraptron::mcp::serve(scraptron::mcp::McpConfig { server: opt("SCRAPTRON_SERVER"), token: opt("SCRAPTRON_PM_TOKEN"), session: opt("SCRAPTRON_PM_SESSION"), agent: true, product_owner: false, scrum_master: false, person: false });
            }
            let env = |k: &str| std::env::var(k).with_context(|| format!("{k} is not set"));
            scraptron::mcp::serve(scraptron::mcp::McpConfig {
                agent: false,
                person: false,
                product_owner: std::env::var("SCRAPTRON_MCP_MODE").as_deref() == Ok("product_owner"),
                scrum_master: std::env::var("SCRAPTRON_MCP_MODE").as_deref() == Ok("scrum_master"),
                server: env("SCRAPTRON_SERVER")?,
                token: env("SCRAPTRON_PM_TOKEN")?,
                session: env("SCRAPTRON_PM_SESSION")?,
            })
        }
        Cmd::Connect { app, server, yes, new_token, home } => {
            let home = home.unwrap_or_else(|| scraptron::compat::home_in(&home_dir()));
            scraptron::connect::run(&app, &server, &home, yes, new_token)
        }
        Cmd::GitHook => {
            // One tool call as JSON on stdin; an answer on stdout only when it is a plain git or gh command.
            let mut input = String::new();
            std::io::Read::read_to_string(&mut std::io::stdin(), &mut input)?;
            if let Some(answer) = serde_json::from_str(&input).ok().and_then(|v| scraptron::worker::claude::git_hook_answer(&v)) {
                println!("{answer}");
            }
            Ok(())
        }
        Cmd::Worker(a) => {
            let token = std::env::var("SCRAPTRON_WORKER_TOKEN")
                .context("set SCRAPTRON_WORKER_TOKEN to the worker token")?;
            std::env::remove_var("SCRAPTRON_WORKER_TOKEN");
            let workspaces = a
                .workspaces
                .unwrap_or_else(|| scraptron::compat::home_in(&home_dir()).join("workspaces"));
            scraptron::worker::run_until_told(scraptron::worker::WorkerConfig {
                server: a.server,
                token,
                workspaces,
            })
            .await;
            Ok(())
        }
    }
}

async fn serve(a: ServeArgs) -> anyhow::Result<()> {
    let home = a.home.clone().unwrap_or_else(|| scraptron::compat::home_in(&home_dir()));
    std::fs::create_dir_all(&home)?;
    let pg = scraptron::pg::database(a.database_url.clone(), &home).await?;
    let db = scraptron::connect(&pg.url)
        .await
        .context("connect to Postgres (is `docker compose up -d` running, or DATABASE_URL right?)")?;
    let web_dir = a.web_dir.or_else(|| {
        let d = PathBuf::from("web/dist");
        d.join("index.html").exists().then_some(d)
    });
    let public = a.public_url.as_deref().map(scraptron::state::Public::parse).transpose()?;
    let hosted = public.is_some();
    scraptron::routes::manager::ensure_manager(&db).await?;
    scraptron::routes::product_owner::ensure_product_owners(&db).await?;
    scraptron::routes::scrum::ensure_scrum_masters(&db).await?;
    // This machine's worker gets a fresh token every start (a hosted server has none: agents run on people's machines).
    let worker_token = scraptron::auth::new_token();
    if !hosted {
        let host = hostname::get()
            .map(|h| h.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "This Mac".into());
        sqlx::query(
            "INSERT INTO workers (name, hostname, token_hash, is_local) VALUES ($1, $1, $2, true)
             ON CONFLICT (is_local) WHERE is_local DO UPDATE SET token_hash = EXCLUDED.token_hash",
        )
        .bind(&host)
        .bind(scraptron::routes::workers::token_hash(&worker_token))
        .execute(&db)
        .await?;
    }
    let token = scraptron::auth::new_token();
    scraptron::backup::set_home(home.clone());
    // Hosted and no account yet: a one-time code for the owner's sign-up.
    let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users").fetch_one(&db).await?;
    let setup_code = (hosted && users == 0).then(scraptron::auth::new_token);
    std::fs::create_dir_all(&home)?;
    let secrets = scraptron::secret::SecretBox::load_or_create(&home.join("secret.key")).context("secret.key in SCRAPTRON_HOME")?;
    let mut security = Security::new(token.clone(), a.port, a.dev).with_secrets(secrets);
    if let Some(p) = public.clone() {
        security = security.hosted(p, setup_code.clone());
        // Email and demo accounts need the public address (links), so only a hosted server has them.
        if let Some(m) = scraptron::mail::Mailer::from_env() {
            tracing::info!("email on (Amazon SES)");
            security = security.with_mail(m);
            match std::env::var("SCRAPTRON_CONTACT_TO").ok().filter(|v| !v.trim().is_empty()).map(|v| scraptron::validate::email(&v)) {
                Some(Ok(to)) => {
                    tracing::info!("contact form on");
                    let site = std::env::var("SCRAPTRON_SITE_URL").unwrap_or_else(|_| "https://scraptron.com".into());
                    security = security.with_contact(to).with_contact_site(&site);
                    if let Some(c) = scraptron::captcha::Captcha::from_env() {
                        tracing::info!("contact form: reCAPTCHA on");
                        security = security.with_captcha(c);
                    }
                }
                Some(Err(_)) => tracing::warn!("SCRAPTRON_CONTACT_TO is not an email address: the contact form is off"),
                None => {}
            }
        }
        if let Some(days) = std::env::var("SCRAPTRON_DEMO_DAYS").ok().and_then(|d| d.trim().parse::<i64>().ok()).filter(|d| (1..=365).contains(d)) {
            tracing::info!("demo accounts: admins make them from contact requests, and they close after {days} days");
            security = security.with_demo(days);
        }
    }
    let state = AppState {
        db,
        security: Arc::new(security),
        hub: Default::default(),
        net: Default::default(),
        app_net: Default::default(),
        web_dir: web_dir.clone(),
    };

    // By default only this machine can reach the UI and API; hosted, the proxy in front does.
    if !hosted && !a.bind.is_loopback() {
        anyhow::bail!("--bind other than 127.0.0.1 needs --public-url (hosted mode, behind a TLS proxy)");
    }
    let addr = SocketAddr::new(a.bind, a.port);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("port {} is in use", a.port))?;

    // Written after the port is ours, so a second copy that fails to start does not overwrite it.
    write_token(&home, &token)?;
    if let Some(code) = &setup_code {
        write_secret(&home, "setup-code", code)?;
        tracing::warn!("No account yet. Open {} and create the owner account with setup code {code}", public.as_ref().map(|p| p.url.as_str()).unwrap_or(""));
    }

    // Other machines' workers, if the worker network was turned on.
    // (Hosted: everything already goes through the one public address.)
    for key in [scraptron::network::WORKER_KEY, scraptron::network::APP_KEY].into_iter().filter(|_| !hosted) {
        let net = scraptron::network::load_setting(&state.db, key).await;
        if !net.enabled {
            continue;
        }
        let Ok(addr) = scraptron::network::parse_address(&net.address) else {
            tracing::warn!("{key} address {:?} is not valid", net.address);
            continue;
        };
        let (listener, app) = if key == scraptron::network::APP_KEY {
            (&state.app_net, scraptron::network::app_router(state.clone()))
        } else {
            (&state.net, scraptron::network::worker_router(state.clone()))
        };
        if let Err(e) = listener.start(app, addr).await {
            tracing::warn!("{key} not started on {addr}: {e}");
        }
    }

    let (end, ended) = tokio::sync::watch::channel(false);
    let local_worker = (!a.no_local_worker && !hosted).then(|| spawn_local_worker(a.port, worker_token, home, local_database_port(&pg.url), ended));
    // Sessions left running by an earlier server process: their workers may still be at it, and say so when
    // they reconnect. Those that don't, and those without a worker, are over.
    let orphans: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM sessions WHERE status IN ('starting', 'running') AND worker_id IS NULL").fetch_all(&state.db).await?;
    scraptron::routes::sessions::interrupt(&state, &orphans, scraptron::routes::sessions::LOST).await;
    scraptron::routes::sessions::settle_leftovers(&state).await;
    let workers: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT DISTINCT worker_id FROM sessions WHERE status IN ('starting', 'running') AND worker_id IS NOT NULL").fetch_all(&state.db).await?;
    for w in workers {
        let (s, conn) = (state.clone(), state.hub.last_conn(w));
        tokio::spawn(async move { scraptron::routes::workers::await_return(&s, w, conn).await });
    }
    let every_day = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(24 * 3600));
        loop {
            tick.tick().await;
            for w in every_day.hub.online() {
                if let Err(e) = scraptron::routes::workers::clean_worktrees(&every_day, w).await {
                    tracing::warn!("old worktrees not cleaned: {e}");
                }
            }
        }
    });
    // New worker builds reach connected workers without a restart of this server.
    tokio::spawn(scraptron::routes::workers::watch_binaries(state.clone()));
    let every_minute = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            tick.tick().await;
            scraptron::scheduler::run(&every_minute).await;
            for w in every_minute.hub.online() {
                if let Err(e) = scraptron::routes::workers::clean_builds(&every_minute, w).await {
                    tracing::warn!("build folders of finished tasks not cleaned: {e}");
                }
            }
        }
    });
    tracing::info!(
        "Scraptron on http://localhost:{}{}",
        a.port,
        if web_dir.is_none() && !scraptron::web::embedded() {
            " (API only; UI via Vite)"
        } else {
            ""
        }
    );
    tokio::select! {
        r = async { axum::serve(listener, scraptron::app(state).into_make_service_with_connect_info::<SocketAddr>()).await } => r?,
        _ = scraptron::worker::told_to_end() => tracing::info!("ending"),
    }
    // This machine's worker first ends its agents.
    let _ = end.send(true);
    if let Some(w) = local_worker {
        let _ = tokio::time::timeout(std::time::Duration::from_secs(10), w).await;
    }
    pg.stop().await;
    Ok(())
}

/// The port of a database on this machine, which agents are kept from.
fn local_database_port(url: &str) -> Option<u16> {
    let host = url.split_once("://")?.1.split(['/', '?']).next()?.rsplit('@').next()?;
    let (name, port) = match host.rsplit_once(':') {
        Some((n, p)) if !p.contains(']') => (n, p.parse().ok()?),
        _ => (host, 5432),
    };
    matches!(name, "localhost" | "127.0.0.1" | "[::1]" | "").then_some(port)
}

/// The command for this server's own worker.
fn local_worker_command(exe: &std::path::Path, port: u16, token: &str, home: &std::path::Path, database_port: Option<u16>) -> tokio::process::Command {
    let settings = std::env::current_dir().map(|d| d.join(".env")).unwrap_or_default();
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["worker", "--server", &format!("http://127.0.0.1:{port}")])
        .env("SCRAPTRON_WORKER_TOKEN", token)
        .env("SCRAPTRON_LOCAL_CHILD", "1")
        // Where the server's secrets are, so the worker keeps its agents from them.
        .env("SCRAPTRON_HOME", home)
        // Its clones and worktrees go in the server's folder too: a second server (`--home`) doesn't work
        // in the first one's workspaces.
        .env("SCRAPTRON_WORKSPACES", home.join("workspaces"))
        .env("SCRAPTRON_GUARD_FILES", settings)
        .env("SCRAPTRON_GUARD_PORTS", database_port.map(|p| p.to_string()).unwrap_or_default())
        .env_remove("DATABASE_URL");
    cmd
}

/// Runs `scraptron worker` as a child process and restarts it if it exits.
fn spawn_local_worker(port: u16, token: String, home: PathBuf, database_port: Option<u16>, mut ended: tokio::sync::watch::Receiver<bool>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let exe = match std::env::current_exe() {
            Ok(e) => e,
            Err(e) => return tracing::error!("cannot start the local worker: {e}"),
        };
        loop {
            let child = local_worker_command(&exe, port, &token, &home, database_port).spawn();
            let mut child = match child {
                Ok(c) => c,
                Err(e) => return tracing::error!("cannot start the local worker: {e}"),
            };
            let status = tokio::select! {
                s = child.wait() => s,
                _ = ended.changed() => {
                    if let Some(pid) = child.id() {
                        let _ = std::process::Command::new("kill").args(["-TERM", &pid.to_string()]).status();
                    }
                    let _ = child.wait().await;
                    return;
                }
            };
            tracing::warn!("local worker exited ({status:?}); restarting in 3 s");
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        }
    })
}

fn write_token(home: &std::path::Path, token: &str) -> anyhow::Result<()> {
    write_secret(home, "token", token)
}

/// Writes `home/name` readable only by this user (atomically).
fn write_secret(home: &std::path::Path, name: &str, value: &str) -> anyhow::Result<()> {
    let token = value;
    scraptron::os::make_private_dir(home)?;
    let tmp = home.join(format!("{name}.{}", std::process::id()));
    {
        use std::io::Write;
        let mut f = scraptron::os::private_file(&tmp, false)?;
        f.write_all(token.as_bytes())?;
    }
    std::fs::rename(&tmp, home.join(name))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::local_database_port as port;

    #[test]
    fn the_local_worker_works_in_the_servers_folder() {
        let cmd = super::local_worker_command(std::path::Path::new("/bin/scraptron"), 4797, "t", std::path::Path::new("/tmp/x"), None);
        let env: std::collections::HashMap<_, _> = cmd.as_std().get_envs().collect();
        assert_eq!(env[std::ffi::OsStr::new("SCRAPTRON_WORKSPACES")], Some(std::ffi::OsStr::new("/tmp/x/workspaces")));
        assert_eq!(env[std::ffi::OsStr::new("SCRAPTRON_HOME")], Some(std::ffi::OsStr::new("/tmp/x")));
    }

    #[test]
    fn the_database_agents_are_kept_from() {
        assert_eq!(port("postgres://u:p@127.0.0.1:5445/x"), Some(5445));
        assert_eq!(port("postgres://u:p:w%40@localhost/x?sslmode=off"), Some(5432));
        assert_eq!(port("postgres://u@[::1]:99/x"), Some(99));
        assert_eq!(port("postgres://u:p@db:5432/x"), None);
        assert_eq!(port("postgres://u:p@10.0.0.5:5432/x"), None);
    }
}
