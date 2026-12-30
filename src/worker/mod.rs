// SPDX-License-Identifier: Apache-2.0
//! `scraptron worker`: connects out to the server, runs agent sessions in git worktrees on this machine.

pub mod accounts;
pub mod antigravity;
pub mod claude;
pub mod codex;
pub mod files;
pub mod folder;
pub mod gemini;
pub mod project_files;
pub mod git;
pub mod guard;
pub mod local;
pub mod machine;
pub mod mcp_servers;
pub mod models;
pub mod notifier;
pub mod repo_guard;
pub mod skills;
pub mod speech;
pub mod uploads;
mod left;
mod outbox;
mod sessions;
pub mod update;

use crate::tools::Tool;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{self, Message};
use uuid::Uuid;

use crate::protocol::{ServerMsg, Tools, WorkerMsg};
use outbox::Outbox;
use sessions::Sessions;

#[derive(Clone)]
pub struct WorkerConfig {
    /// Server address, e.g. http://127.0.0.1:4780.
    pub server: String,
    pub token: String,
    /// Workspaces root (clones and worktrees). Defaults to ~/.scraptron/workspaces.
    pub workspaces: PathBuf,
}

/// Runs forever: connects, serves, reconnects after a drop. Agents go on while the connection is away
/// for a moment; what they say is kept and sent afterwards.
pub async fn run(cfg: WorkerConfig) {
    let out = Arc::new(Outbox::default());
    let sessions = Sessions::new(out.clone(), cfg.workspaces.clone(), cfg.server.clone(), cfg.token.clone());
    serve_on(cfg, sessions, out).await
}

/// Like `run`, until this process is told to end. Its agents end with it.
pub async fn run_until_told(cfg: WorkerConfig) {
    let out = Arc::new(Outbox::default());
    let sessions = Sessions::new(out.clone(), cfg.workspaces.clone(), cfg.server.clone(), cfg.token.clone());
    let work = serve_on(cfg, sessions.clone(), out);
    tokio::pin!(work);
    tokio::select! {
        _ = &mut work => {}
        _ = told_to_end() => {
            tracing::info!("worker: ending, with its agents");
            let end = async {
                sessions.shut_down().await;
                // What ended is still told.
                tokio::time::sleep(Duration::from_millis(300)).await;
            };
            tokio::select! {
                _ = &mut work => {}
                _ = end => {}
            }
        }
    }
    sessions.shut_down().await;
}

/// The `scraptron serve` that started this local worker has exited: the worker was re-parented. Compared with
/// the parent at start, not with 1, since in a container `scraptron serve` may itself be process 1.
#[cfg(unix)]
fn server_gone() -> bool {
    static FIRST: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    let now = std::os::unix::process::parent_id();
    *FIRST.get_or_init(|| now) != now
}

/// Windows doesn't re-parent: the local worker learns of it when its connection to the server stays down.
#[cfg(not(unix))]
fn server_gone() -> bool {
    false
}

/// Ctrl-C, or the console closing or the computer shutting down.
#[cfg(windows)]
pub async fn told_to_end() {
    use tokio::signal::windows::{ctrl_break, ctrl_c, ctrl_close, ctrl_shutdown};
    let (Ok(mut c), Ok(mut b), Ok(mut x), Ok(mut s)) = (ctrl_c(), ctrl_break(), ctrl_close(), ctrl_shutdown()) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = c.recv() => {}
        _ = b.recv() => {}
        _ = x.recv() => {}
        _ = s.recv() => {}
    }
}

/// Ctrl-C, a service manager's stop, or a closed terminal.
#[cfg(unix)]
pub async fn told_to_end() {
    use tokio::signal::unix::{signal, SignalKind};
    crate::startup::outlives_terminal();
    let (Ok(mut t), Ok(mut i), Ok(mut h)) = (signal(SignalKind::terminate()), signal(SignalKind::interrupt()), signal(SignalKind::hangup())) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = t.recv() => {}
        _ = i.recv() => {}
        _ = h.recv(), if !crate::startup::outlives_terminal() => {}
    }
}

async fn serve_on(cfg: WorkerConfig, sessions: Sessions, out: Arc<Outbox>) {
    let me = Uuid::new_v4();
    tokio::spawn(sessions.machine.clone().watch());
    let mut delay = 1;
    // When the connection was last seen working.
    let mut lost: Option<Instant> = None;
    loop {
        // The local worker belongs to its `scraptron serve`; once that is gone (we were re-parented), stop.
        if std::env::var_os("SCRAPTRON_LOCAL_CHILD").is_some() && server_gone() {
            tracing::info!("worker: the server that started this worker has exited");
            sessions.stop_all();
            return;
        }
        let mut connected = false;
        match serve(&cfg, &sessions, &out, me, &mut connected).await {
            Ok(()) => tracing::info!("worker: server closed the connection"),
            Err(e) => {
                tracing::warn!("worker: {e}");
                // Removed, or its token was replaced: nothing may run here for that server any more.
                if matches!(e.downcast_ref(), Some(tungstenite::Error::Http(r)) if r.status() == 401) {
                    sessions.stop_all();
                    out.clear();
                }
            }
        }
        if connected {
            delay = 1;
            lost = Some(Instant::now());
        }
        // Nobody can see or stop the agents: after a while they stop.
        if lost.is_some_and(|t| t.elapsed() >= crate::protocol::reconnect_grace()) {
            tracing::warn!("worker: no connection for too long; stopping the agents");
            sessions.stop_all();
            lost = None;
        }
        tokio::time::sleep(Duration::from_secs(delay)).await;
        delay = (delay * 2).min(15);
    }
}

async fn serve(cfg: &WorkerConfig, sessions: &Sessions, out: &Arc<Outbox>, me: Uuid, connected: &mut bool) -> anyhow::Result<()> {
    let url = format!(
        "{}/api/worker/connect",
        cfg.server.trim_end_matches('/').replacen("http", "ws", 1)
    );
    let mut req = url.into_client_request()?;
    req.headers_mut()
        .insert("authorization", format!("Bearer {}", cfg.token).parse()?);
    // Looked up before connecting: the server takes a connection that says nothing for three heartbeats as
    // dead, and running three programs' `--version` can take that long on a busy machine.
    let mut tools = detect_tools(&home_of(&cfg.workspaces)).await;
    models::cached(&mut tools);
    // Hashing this program reads all of it (a debug build is hundreds of MB): also before, and off the runtime.
    let hello_sha256 = tokio::task::spawn_blocking(update::own_sha256).await.ok().flatten().unwrap_or_default();
    let (ws, _) = tokio::time::timeout(Duration::from_secs(20), tokio_tungstenite::connect_async(req)).await.map_err(|_| anyhow::anyhow!("the server did not answer"))??;
    tracing::info!("worker: connected to {}", cfg.server);
    let (mut sink, mut stream) = ws.split();
    let beat = crate::protocol::heartbeat();
    let host = hostname::get()
        .map(|h| h.to_string_lossy().into_owned())
        .unwrap_or_default();
    let hello = WorkerMsg::Hello {
        name: host.clone(),
        hostname: host,
        os: std::env::consts::OS.into(),
        version: env!("CARGO_PKG_VERSION").into(),
        tools,
        platform: crate::network::platform(),
        binary_sha256: hello_sha256.clone(),
        run: Some(me),
        busy: sessions.busy(),
        turns: Some(sessions.turns()),
        can: vec![crate::protocol::CHANGE_MODEL.into(), crate::protocol::MACHINE.into(), crate::protocol::CLEAN_BUILDS.into()],
    };
    sink.send(Message::Text(serde_json::to_string(&hello)?.into())).await?;
    *connected = true;
    sessions.machine.tell_all();
    let _tools = AbortOnDrop(tokio::spawn(watch_tools(tools_of(&hello), out.clone(), home_of(&cfg.workspaces))));
    let _idle = AbortOnDrop(tokio::spawn(sessions.clone().watch_idle()));
    // Does the server confirm messages? An older one doesn't: then sent is as good as confirmed.
    let (acks_tx, acks_rx) = tokio::sync::oneshot::channel::<bool>();
    let mut acks_tx = Some(acks_tx);
    let unsent = out.clone();
    let writer = AbortOnDrop(tokio::spawn(async move {
        let Ok(acks) = acks_rx.await else { return };
        let mut ping = tokio::time::interval(beat);
        ping.tick().await;
        let mut sent = 0;
        loop {
            let (n, m) = tokio::select! {
                m = unsent.after(sent) => m,
                // Our own pings keep proxies from closing a quiet connection.
                _ = ping.tick() => {
                    if sink.send(Message::Ping(Vec::new().into())).await.is_err() {
                        return;
                    }
                    continue;
                }
            };
            sent = n;
            let m = if acks { WorkerMsg::Seq { n, msg: Box::new(m) } } else { m };
            let Ok(text) = serde_json::to_string(&m) else {
                unsent.confirm(n);
                continue;
            };
            // The connection takes 16 MB at most, and everything behind it would wait for ever.
            if text.len() > MAX_MESSAGE {
                tracing::warn!("worker: a message of {} MB is too big to send; left out", text.len() >> 20);
                unsent.confirm_one(n);
                continue;
            }
            if sink.send(Message::Text(text.into())).await.is_err() {
                return;
            }
            if !acks {
                unsent.confirm(n);
            }
        }
    }));
    loop {
        // The server pings every heartbeat; three missed means the connection is dead (sleep, network change).
        let msg = match tokio::time::timeout(beat * 3, stream.next()).await {
            Ok(Some(m)) => m,
            Ok(None) => break,
            Err(_) => {
                anyhow::bail!("server silent for {}s, reconnecting", (beat * 3).as_secs());
            }
        };
        let Message::Text(text) = msg? else { continue };
        let Ok(m) = serde_json::from_str::<ServerMsg>(&text) else {
            continue;
        };
        match m {
            ServerMsg::Welcome { acks, idle_minutes, .. } => {
                if let Some(tx) = acks_tx.take() {
                    let _ = tx.send(acks);
                }
                if let Some(m) = idle_minutes {
                    sessions.set_idle_minutes(m);
                }
            }
            ServerMsg::Settings { idle_minutes } => sessions.set_idle_minutes(idle_minutes),
            ServerMsg::Notify { title, body } => notifier::show(&title, &body),
            ServerMsg::Ack { n } => out.confirm(n),
            ServerMsg::CleanWorktrees { items } => {
                let s = sessions.clone();
                let job = sessions.job();
                tokio::spawn(async move {
                    let _job = job;
                    for i in items {
                        s.clean(i.session_id, &i.worktree, &i.branch).await;
                    }
                });
            }
            ServerMsg::CleanBuilds { items } => {
                let s = sessions.clone();
                let job = sessions.job();
                tokio::spawn(async move {
                    let _job = job;
                    for i in items {
                        s.clean_builds(i.session_id, &i.worktree).await;
                    }
                });
            }
            ServerMsg::RepoStatus { request_id, workspace } => {
                let out = out.clone();
                let dir = project_files::root_of(&cfg.workspaces, &workspace);
                tokio::spawn(async move {
                    let msg = match git::repo_status(&dir).await {
                        Ok(st) => WorkerMsg::RepoStatus { request_id, ok: true, status: Some(st), error: String::new() },
                        Err(error) => WorkerMsg::RepoStatus { request_id, ok: false, status: None, error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::ProjectFiles { request_id, workspace, path, read } => {
                let out = out.clone();
                let root = cfg.workspaces.clone();
                tokio::spawn(async move {
                    let msg = tokio::task::spawn_blocking(move || {
                        if read {
                            match project_files::read(&root, &workspace, &path) {
                                Ok(f) => WorkerMsg::ProjectFiles { request_id, ok: true, listing: None, file: Some(f), error: String::new() },
                                Err(error) => WorkerMsg::ProjectFiles { request_id, ok: false, listing: None, file: None, error },
                            }
                        } else {
                            match project_files::list(&root, &workspace, &path) {
                                Ok(l) => WorkerMsg::ProjectFiles { request_id, ok: true, listing: Some(l), file: None, error: String::new() },
                                Err(error) => WorkerMsg::ProjectFiles { request_id, ok: false, listing: None, file: None, error },
                            }
                        }
                    })
                    .await;
                    if let Ok(m) = msg {
                        out.send(m);
                    }
                });
            }
            ServerMsg::AccountLogin { account, tool, api_key } => {
                if let Some(tool) = crate::tools::Tool::parse(&tool) {
                    let (job, login) = (sessions.job(), accounts::login(home_of(&cfg.workspaces), out.clone(), account, tool, api_key.map(|k| k.0)));
                    tokio::spawn(async move {
                        let _job = job;
                        login.await
                    });
                }
            }
            ServerMsg::AccountCode { account, code } => {
                let out = out.clone();
                tokio::spawn(async move {
                    if !accounts::give_code(account, &code.0).await {
                        out.send(WorkerMsg::AccountStatus { account, ok: false, email: String::new(), error: "No sign-in is waiting for this account. Press Sign in again.".into(), removed: false });
                    }
                });
            }
            ServerMsg::AccountLogout { account, tool, remove } => {
                if let Some(tool) = crate::tools::Tool::parse(&tool) {
                    let (job, logout) = (sessions.job(), accounts::logout(home_of(&cfg.workspaces), out.clone(), account, tool, remove));
                    tokio::spawn(async move {
                        let _job = job;
                        logout.await
                    });
                }
            }
            ServerMsg::Transcribe { request_id, audio, language } => {
                let out = out.clone();
                let home = home_of(&cfg.workspaces);
                tokio::spawn(async move {
                    let r = match (speech::detect(&home), crate::b64::decode(&audio)) {
                        (None, _) => Err("This machine has no speech to text any more.".to_string()),
                        (_, None) => Err("That recording didn't arrive whole.".to_string()),
                        (Some(s), Some(wav)) => speech::transcribe(&s, &speech::models_dir(&home).join("tmp"), &wav, &language).await,
                    };
                    let msg = match r {
                        Ok(text) => WorkerMsg::Transcribed { request_id, ok: true, text, error: String::new() },
                        Err(error) => WorkerMsg::Transcribed { request_id, ok: false, text: String::new(), error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::CommentIssue { request_id, repo, number, body } => {
                let (out, job) = (out.clone(), sessions.job());
                tokio::spawn(async move {
                    let _job = job;
                    let msg = match git::comment_issue(&repo, number, &body).await {
                        Ok(()) => WorkerMsg::Commented { request_id, ok: true, error: String::new() },
                        Err(error) => WorkerMsg::Commented { request_id, ok: false, error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::CreateIssue { request_id, repo_url, title, body, labels } => {
                let out = out.clone();
                tokio::spawn(async move {
                    let msg = match git::create_issue(&repo_url, &title, &body, &labels).await {
                        Ok((repo, number, url)) => WorkerMsg::IssueCreated { request_id, ok: true, repo, number, url, error: String::new() },
                        Err(error) => WorkerMsg::IssueCreated { request_id, ok: false, repo: String::new(), number: 0, url: String::new(), error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::ListIssues { request_id, repo_url, filter } => {
                let out = out.clone();
                tokio::spawn(async move {
                    let msg = match git::list_issues(&repo_url, &filter).await {
                        Ok((repo, issues)) => WorkerMsg::Issues { request_id, ok: true, repo, issues, error: String::new() },
                        Err(error) => WorkerMsg::Issues { request_id, ok: false, repo: String::new(), issues: vec![], error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::LinkRepo { request_id, folder, owner, name, private } => {
                let (out, job) = (out.clone(), sessions.job());
                tokio::spawn(async move {
                    let _job = job;
                    let msg = match git::link_repo(&folder, &owner, &name, private).await {
                        Ok(url) => WorkerMsg::Linked { request_id, ok: true, url, error: String::new() },
                        Err(error) => WorkerMsg::Linked { request_id, ok: false, url: String::new(), error },
                    };
                    out.send(msg);
                });
            }
            ServerMsg::Branch { request_id, session_id, worktree, branch, workspace, action } => {
                let (out, s, job) = (out.clone(), sessions.clone(), sessions.job());
                tokio::spawn(async move {
                    let _job = job;
                    let outcome = s.branch(session_id, &worktree, &branch, &workspace, action).await;
                    out.send(WorkerMsg::BranchDone { request_id, outcome });
                });
            }
            ServerMsg::ReadAgents { request_id, tool } => {
                let out = out.clone();
                tokio::task::spawn_blocking(move || {
                    out.send(WorkerMsg::AgentFiles { request_id, found: crate::import::on_this_machine(&tool) });
                });
            }
            ServerMsg::ListDir { request_id, path, hidden } => {
                let out = out.clone();
                tokio::task::spawn_blocking(move || {
                    let listing = files::list_dir(&path, hidden);
                    out.send(WorkerMsg::Dir { request_id, listing });
                });
            }
            ServerMsg::CheckRepo { request_id, repo_url, branch } => {
                let out = out.clone();
                tokio::spawn(async move {
                    let info = git::check_repo(&repo_url, &branch).await;
                    out.send(WorkerMsg::RepoInfo { request_id, info });
                });
            }
            // Held for this worker while it restarted: it may run that build already.
            ServerMsg::Update { sha256 } if sha256 == hello_sha256 => {}
            ServerMsg::Update { sha256 } => {
                let (cfg, sessions) = (cfg.clone(), sessions.clone());
                tokio::spawn(async move { update::when_idle(cfg, sha256, sessions).await });
            }
            ServerMsg::Run {
                session_id,
                prompt,
                agent,
                workspace,
                worktree,
                new,
                turn,
                uploads,
            } => {
                // Known before anything else is read: a Stop right behind it counts.
                let coming = sessions.expect(session_id, turn);
                let s = sessions.clone();
                tokio::spawn(async move {
                    s.run(session_id, prompt, *agent, workspace, worktree, new, turn, coming, uploads)
                        .await
                });
            }
            ServerMsg::Stop { session_id, turn } => {
                sessions.stop_turn(session_id, turn);
                // Stopped means all of it: the apps it runs, its browser and its phones too.
                let m = sessions.machine.clone();
                tokio::spawn(async move { m.end_chat(session_id).await });
            }
            ServerMsg::Machine { request_id, session_id, cwd, ask, git, simulators, guest } => {
                let m = sessions.machine.clone();
                tokio::spawn(async move { m.answer(request_id, session_id, &cwd, ask, git, guard::Phones::of(simulators, guest)).await });
            }
            ServerMsg::StopApp { session_id, id } => {
                let m = sessions.machine.clone();
                tokio::spawn(async move { m.stop_running(session_id, &id).await });
            }
            ServerMsg::MachineEnd { session_ids } => {
                let m = sessions.machine.clone();
                tokio::spawn(async move {
                    for id in session_ids {
                        m.end_chat(id).await;
                    }
                });
            }
            ServerMsg::GetDiff {
                request_id,
                worktree,
                base_commit,
                workspace,
                ..
            } => {
                let out = out.clone();
                let root = cfg.workspaces.clone();
                tokio::spawn(async move {
                    let dir = PathBuf::from(&worktree);
                    let found = match workspace.filter(|w| !w.is_git()) {
                        // A project without git: what changed since the last turn began.
                        Some(ws) => folder::diff(&root, &ws, &base_commit).await.map(|d| (d, None)),
                        None => match git::diff(&dir, &base_commit).await {
                            Ok(d) => Ok((d, git::work_state(&dir, &base_commit).await.ok())),
                            Err(e) => Err(e),
                        },
                    };
                    let msg = match found {
                        Ok(((stat, patch), work)) => WorkerMsg::Diff {
                            request_id,
                            ok: true,
                            stat,
                            patch,
                            error: String::new(),
                            work,
                        },
                        Err(error) => WorkerMsg::Diff {
                            request_id,
                            ok: false,
                            stat: String::new(),
                            patch: String::new(),
                            error,
                            work: None,
                        },
                    };
                    out.send(msg);
                });
            }
        }
    }
    drop(writer);
    Ok(())
}

const MAX_MESSAGE: usize = 12 << 20;

/// The writer ends with its connection, however that ends.
struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn tools_of(hello: &WorkerMsg) -> Tools {
    match hello {
        WorkerMsg::Hello { tools, .. } => tools.clone(),
        _ => Tools::default(),
    }
}

/// Looks again every minute (`SCRAPTRON_TOOLS_SECS`) and tells the server when what is installed changed, so a
/// tool installed after the worker started is used without a restart.
/// The first look comes at once, for the tools' models (`models::fill`), which the hello leaves out when
/// asking for them would have kept the connection waiting.
async fn watch_tools(mut last: Tools, out: Arc<Outbox>, home: PathBuf) {
    let secs = std::env::var("SCRAPTRON_TOOLS_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(60u64).max(1);
    let mut first = true;
    loop {
        if !first {
            tokio::time::sleep(Duration::from_secs(secs)).await;
        }
        first = false;
        let mut now = detect_tools(&home).await;
        models::fill(&mut now).await;
        accounts::report_all(&home, &out).await;
        if now != last {
            out.send(WorkerMsg::Tools { tools: now.clone() });
            last = now;
        }
    }
}

async fn version_of(bin: &str) -> Option<String> {
    let out = tokio::time::timeout(
        Duration::from_secs(10),
        {
            let mut c = tokio::process::Command::new(bin);
            guard::scrub(&mut c);
            c.arg("--version").kill_on_drop(true);
            async move { c.output().await }
        },
    )
    .await
    .ok()?
    .ok()?;
    out.status.success().then(|| {
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string()
    })
}

/// Scraptron's folder on this machine: the one the workspaces are in.
fn home_of(workspaces: &std::path::Path) -> PathBuf {
    workspaces.parent().unwrap_or(workspaces).to_path_buf()
}

async fn detect_tools(home: &std::path::Path) -> Tools {
    let home = home.to_path_buf();
    let speech = tokio::task::spawn_blocking(move || speech::detect(&home).map(|s| s.tool())).await.ok().flatten();
    let (git, local, dev) = tokio::join!(version_of("git"), local::detect(), machine::detect::detect());
    let mut tools = Tools { git, local, speech, dev, ..Default::default() };
    for tool in Tool::ALL {
        if let Some(p) = find(*tool) {
            if let Some(v) = version_of(&p.to_string_lossy()).await {
                tools = tools.with(*tool, v);
            }
        }
    }
    tools
}

/// Where `tool`'s program is on this machine, if it is installed.
pub fn find(tool: Tool) -> Option<std::path::PathBuf> {
    match tool {
        Tool::Claude => claude::find_claude(),
        Tool::Codex => codex::find_codex(),
        Tool::Gemini => gemini::find_gemini(),
        Tool::Antigravity => antigravity::find_antigravity(),
    }
}
