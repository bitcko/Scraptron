// SPDX-License-Identifier: Apache-2.0
//! The agents running on this machine: one Claude Code or Codex process per session.

use crate::tools::Tool;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use uuid::Uuid;

use super::outbox::Outbox;
use super::{antigravity, claude, codex, folder, gemini, git, guard, left, uploads as files_in};
use crate::protocol::{AgentSpec, BranchAction, BranchOutcome, SessionEvent, UploadRef, WorkerMsg, WorkspaceSpec};

type Stdin = Arc<tokio::sync::Mutex<ChildStdin>>;

/// What an agent with git access may run without asking. A Claude Code hook may rewrite a command before it is
/// checked: the person's `rtk` hook makes `git push` into `rtk git push`, which `Bash(git:*)` doesn't match, and a
/// headless run refuses what it would have to ask about. `rtk git` and `rtk gh` only run git and gh.
const GIT_TOOLS: [&str; 4] = ["Bash(git:*)", "Bash(gh:*)", "Bash(rtk git:*)", "Bash(rtk gh:*)"];

/// The extra account a run uses: its folder, and the environment that points the tool at it.
type AccountRun = (Option<PathBuf>, Vec<(String, String)>);

/// What a process was started with and can't change while it runs. When the next turn asks for
/// something else (its limits or the server's token changed), it is started again.
#[derive(Clone, PartialEq)]
struct Launch {
    tool: Tool,
    permission_mode: String,
    /// The extra account the tool runs on (`worker/accounts.rs`): another login needs another process.
    account: Option<Uuid>,
    git_access: bool,
    model: String,
    token: String,
    local: String,
    /// The person's own MCP servers and skills: a change starts the process again.
    mcp: Vec<crate::protocol::McpServerSpec>,
    skills: Vec<crate::protocol::SkillSpec>,
    /// What its guard leaves open.
    phones: guard::Phones,
}

impl Launch {
    fn of(a: &AgentSpec) -> Launch {
        Launch { tool: Tool::of(&a.provider), permission_mode: a.permission_mode.clone(), account: a.account, git_access: a.git_access, model: a.model.clone(), token: a.pm_token.clone(), local: a.local.clone(), mcp: a.mcp.clone(), skills: a.skills.clone(), phones: guard::Phones::of(a.simulators, a.guest) }
    }
}

struct Running {
    /// Shared so the reader can answer Codex's server requests while prompts are written. `None` for a process
    /// that runs one turn (Gemini CLI): its prompt went in whole, and the next one starts a new process.
    stdin: Option<Stdin>,
    pid: Option<u32>,
    launch: Launch,
    /// Stopped on request.
    stopping: bool,
    /// Closed to be started again: its end is nobody's news.
    replaced: bool,
    /// Between a prompt and its result.
    in_turn: bool,
    /// The text block being streamed.
    block: String,
    /// The turn it works on, or last did.
    turn: i64,
    /// Set for Codex sessions (prompts become `turn/start` requests on this thread).
    codex_thread: Option<String>,
    /// When its last turn ended; `None` while in a turn.
    idle_since: Option<std::time::Instant>,
}

#[derive(Default)]
struct Setup {
    /// Stop was asked for meanwhile.
    cancelled: bool,
    /// Its process, once there is one.
    pid: Option<u32>,
    turn: i64,
}

#[derive(Default)]
struct Table {
    /// Turns on their way: set once Stop was asked for before they began.
    coming: HashMap<Uuid, Vec<(i64, Arc<AtomicBool>)>>,
    /// Being set up (workspace, process).
    starting: HashMap<Uuid, Setup>,
    /// Nothing new begins: this program is about to be replaced.
    closed: bool,
    running: HashMap<Uuid, Running>,
    /// Folders (projects without git) held by a turn that may change them, until it ends.
    held: HashMap<Uuid, tokio::sync::OwnedMutexGuard<()>>,
}

/// Request ids for Codex prompts (unique per process is enough).
static NEXT_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1_000);

fn prompt_for(codex_thread: &Option<String>, prompt: &str) -> String {
    match codex_thread {
        Some(thread) => codex::turn_line(NEXT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed), thread, prompt),
        None => claude::prompt_line(prompt),
    }
}

/// Signals a process and the commands it started.
fn signal(pid: Option<u32>, how: &str) {
    if let Some(pid) = pid {
        crate::os::end_tree(pid, how == "-KILL");
    }
}

/// How long a process gets to end after being asked to.
const PATIENCE: Duration = Duration::from_secs(10);

/// How long an agent may sit idle before its process is closed, unless the server says otherwise.
const IDLE_DEFAULT: Duration = Duration::from_secs(30 * 60);

/// `SCRAPTRON_IDLE_SECS` overrides the server's setting on this machine (tests, or a machine that should
/// differ). 0: never close.
fn idle_override() -> Option<u64> {
    std::env::var("SCRAPTRON_IDLE_SECS").ok().and_then(|v| v.trim().parse().ok())
}

/// The processes to close: idle (between turns, not already ending) for at least `limit`. Zero closes none.
fn sleepy(running: &HashMap<Uuid, Running>, limit: Duration) -> Vec<Uuid> {
    if limit.is_zero() {
        return vec![];
    }
    running
        .iter()
        .filter(|(_, r)| !r.in_turn && !r.stopping && !r.replaced && r.idle_since.is_some_and(|t| t.elapsed() >= limit))
        .map(|(id, _)| *id)
        .collect()
}

/// Whether a tool's error means its login is missing or no longer works. Phrases the tools use, not a bare
/// "401", which a web page or an MCP server could have answered too.
fn not_signed_in(error: &str) -> bool {
    let e = error.to_lowercase();
    [
        "401 unauthorized",
        "missing bearer",
        "failed to authenticate",
        "not logged in",
        "not signed in",
        "please run /login",
        "invalid api key",
        "incorrect api key",
        "oauth token has expired",
        "oauth session expired",
        "log out and sign in again",
        "set an auth method",
    ]
    .iter()
    .any(|p| e.contains(p))
}

/// What the chat says when a run failed. A login that is missing or expired comes as the tool's own error ("401
/// Unauthorized: Missing bearer…"): said in plain words with what to do, then that error. A local model's server
/// has no login of the tool's, so its errors stay as they are.
fn explained(launch: &Launch, error: String) -> String {
    if !launch.local.is_empty() || !not_signed_in(&error) {
        return error;
    }
    let tool = launch.tool;
    let fix = match launch.account {
        Some(_) => "Sign that account in again (Workers, on the machine's card), or pick another one in the project's Accounts.".to_string(),
        None => format!("On the machine this chat runs on, {}. Or sign in with another account (Workers, on the machine's card) and pick it in the project's Accounts.", tool.sign_in()),
    };
    format!("{tool} isn't signed in{}. {fix} Then send the message again. ({tool} said: {})", if launch.account.is_some() { " on this account" } else { "" }, error.trim())
}

/// How a process's end looks to the server: stopped on request, failed in the middle of a turn (however
/// it exited), else nothing (the next prompt resumes it).
fn ending(r: Option<&Running>) -> Option<&'static str> {
    match r {
        Some(r) if r.replaced => None,
        Some(r) if r.stopping => Some("stopped"),
        Some(r) if r.in_turn => Some("failed"),
        _ => None,
    }
}

#[derive(Clone)]
pub(super) struct Sessions {
    out: Arc<Outbox>,
    root: PathBuf,
    server: String,
    /// This worker's token, for fetching files people attached (`uploads::place`).
    token: String,
    table: Arc<Mutex<Table>>,
    /// Seconds an agent may sit idle before its process is closed (0: never).
    idle_secs: Arc<AtomicU64>,
    /// The project's own repository of each turn that runs, and how its git settings and hooks were when the
    /// turn began: put back as they were when it ends (`repo_guard`). A lock of its own: a turn's end is told
    /// while `table` is held.
    watched: Arc<Mutex<HashMap<Uuid, (PathBuf, super::repo_guard::Watch)>>>,
    /// Jobs under way (`job`).
    jobs: Arc<AtomicUsize>,
    /// What chats run on this machine beside their agent.
    pub(super) machine: super::machine::Machine,
}

/// One job under way, until dropped.
pub(super) struct Job(Arc<AtomicUsize>);

impl Drop for Job {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Sessions {
    /// The folder of the extra account `agent` runs on, and what tells `tool` to use it. None: the usual login.
    /// Refused when the folder isn't a real folder any more (an agent may write in it).
    fn account(&self, tool: Tool, agent: &AgentSpec) -> Result<AccountRun, String> {
        match agent.account {
            Some(a) => {
                let dir = super::accounts::folder(self.root.parent().unwrap_or(&self.root), a);
                super::accounts::real_folder(&dir).map_err(|e| format!("Could not use the {} account: {e}.", tool.name()))?;
                let env = super::accounts::account_env(tool, &dir);
                Ok((Some(dir), env))
            }
            None => Ok((None, Vec::new())),
        }
    }

    pub fn new(out: Arc<Outbox>, root: PathBuf, server: String, token: String) -> Self {
        guard::protect(&root);
        left::end_left(&root);
        let idle = idle_override().unwrap_or(IDLE_DEFAULT.as_secs());
        let machine = super::machine::Machine::new(out.clone(), root.clone());
        Sessions { machine, out, root, server, token, table: Arc::default(), idle_secs: Arc::new(AtomicU64::new(idle)), watched: Arc::default(), jobs: Arc::default() }
    }

    /// The server's setting for this worker (`SCRAPTRON_IDLE_SECS` wins when set).
    pub fn set_idle_minutes(&self, minutes: u32) {
        let secs = idle_override().unwrap_or(u64::from(minutes) * 60);
        self.idle_secs.store(secs, Ordering::SeqCst);
    }

    /// Closes the processes of agents idle too long, so open chats don't fill the machine. The conversation
    /// stays: the next prompt finds no process and resumes it (`--resume`, `thread/resume`).
    pub fn sleep_idle(&self) -> Vec<Uuid> {
        let limit = Duration::from_secs(self.idle_secs.load(Ordering::SeqCst));
        let mut t = self.table.lock().unwrap();
        let ids = sleepy(&t.running, limit);
        self.put_to_sleep(&mut t, &ids);
        ids
    }

    /// Closes these sessions' processes between turns; the server hears they sleep.
    fn put_to_sleep(&self, t: &mut Table, ids: &[Uuid]) {
        for id in ids {
            let Some(r) = t.running.get_mut(id) else { continue };
            // Its end is nobody's news, and a prompt that comes meanwhile starts a new process.
            r.replaced = true;
            signal(r.pid, "-TERM");
            let (me, pid, id) = (self.clone(), r.pid, *id);
            tokio::spawn(async move {
                tokio::time::sleep(PATIENCE).await;
                if me.table.lock().unwrap().running.get(&id).is_some_and(|r| r.pid == pid) {
                    signal(pid, "-KILL");
                }
            });
            tracing::info!("worker: closed the idle agent of session {id}");
            self.out.send(WorkerMsg::Asleep { session_id: id });
        }
    }

    /// Looks for idle agents every so often (`SCRAPTRON_IDLE_TICK_SECS`, default 30).
    pub async fn watch_idle(self) {
        let secs = std::env::var("SCRAPTRON_IDLE_TICK_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(30u64).max(1);
        loop {
            tokio::time::sleep(Duration::from_secs(secs)).await;
            self.sleep_idle();
        }
    }

    /// Sessions in a turn, or with something the server hasn't confirmed.
    pub fn busy(&self) -> Vec<Uuid> {
        let t = self.table.lock().unwrap();
        let mut ids: HashSet<Uuid> = t.starting.keys().copied().collect();
        ids.extend(t.coming.keys());
        ids.extend(t.running.iter().filter(|(_, r)| r.in_turn).map(|(id, _)| *id));
        drop(t);
        ids.extend(self.out.sessions());
        ids.into_iter().collect()
    }

    /// The turns it works on, or has an unconfirmed end of.
    pub fn turns(&self) -> Vec<(Uuid, i64)> {
        let t = self.table.lock().unwrap();
        let mut v: Vec<(Uuid, i64)> = t.coming.iter().flat_map(|(id, c)| c.iter().map(|(n, _)| (*id, *n))).collect();
        v.extend(t.starting.iter().map(|(id, s)| (*id, s.turn)));
        v.extend(t.running.iter().filter(|(_, r)| r.in_turn).map(|(id, r)| (*id, r.turn)));
        drop(t);
        v.extend(self.out.turns());
        v
    }

    /// Closes when no turn runs, no job is under way and nothing is left to tell: from then on nothing
    /// begins (a turn that comes waits). Agents between turns may still have a process.
    pub fn close_between_turns(&self) -> bool {
        let mut t = self.table.lock().unwrap();
        t.closed = !self.turn_under_way(&t) && self.jobs.load(Ordering::SeqCst) == 0 && self.out.is_empty();
        t.closed
    }

    /// Closes the process of every agent between turns, for a restart: their chats go on with the next
    /// message, which resumes them (`--resume`, `thread/resume`).
    pub fn sleep_all(&self) {
        let mut t = self.table.lock().unwrap();
        let ids: Vec<Uuid> = t.running.iter().filter(|(_, r)| !r.in_turn && !r.stopping && !r.replaced).map(|(id, _)| *id).collect();
        self.put_to_sleep(&mut t, &ids);
    }

    /// Ready to be replaced: no process left, the server has everything, and nothing came meanwhile.
    pub fn settled(&self) -> bool {
        let t = self.table.lock().unwrap();
        t.running.is_empty() && self.out.is_empty()
    }

    /// A turn or a job came after `close_between_turns`: it goes first.
    pub fn came_meanwhile(&self) -> bool {
        let t = self.table.lock().unwrap();
        self.turn_under_way(&t) || self.jobs.load(Ordering::SeqCst) > 0
    }

    fn turn_under_way(&self, t: &Table) -> bool {
        !t.coming.is_empty() || !t.starting.is_empty() || t.running.values().any(|r| r.in_turn)
    }

    /// Tells the server something about this worker, in order with everything else it says.
    pub fn tell(&self, m: WorkerMsg) {
        self.out.send(m);
    }

    /// Work for the server that a restart would cut short (a merge, a sign-in): an update waits for it.
    pub fn job(&self) -> Job {
        self.jobs.fetch_add(1, Ordering::SeqCst);
        Job(self.jobs.clone())
    }

    pub fn reopen(&self) {
        self.table.lock().unwrap().closed = false;
    }

    /// Ends every agent and waits until they are gone.
    pub async fn shut_down(&self) {
        self.table.lock().unwrap().closed = true;
        self.stop_all();
        let since = tokio::time::Instant::now();
        loop {
            {
                let t = self.table.lock().unwrap();
                if t.running.is_empty() && t.starting.is_empty() {
                    return;
                }
                if since.elapsed() > Duration::from_secs(4) {
                    t.running.values().map(|r| r.pid).chain(t.starting.values().map(|s| s.pid)).for_each(|p| signal(p, "-KILL"));
                }
            }
            if since.elapsed() > Duration::from_secs(6) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    fn status(&self, id: Uuid, turn: i64, status: &str, error: &str) {
        self.status_at(id, turn, status, error, String::new(), String::new(), String::new());
    }

    #[allow(clippy::too_many_arguments)]
    fn status_at(&self, id: Uuid, turn: i64, status: &str, error: &str, branch: String, worktree: String, base_commit: String) {
        if matches!(status, "idle" | "failed" | "stopped") {
            self.put_back_git(id);
        }
        self.out.send(WorkerMsg::Status { session_id: id, status: status.into(), error: error.into(), branch, worktree, base_commit, turn });
    }

    /// Notes how the project's own repository's git settings and hooks are as an agent's turn begins.
    fn watch_git(&self, id: Uuid, workspace: &WorkspaceSpec) {
        let Some(repo) = git::protected(workspace) else { return };
        // The worker's own line goes in first: written during the turn, it would be put back as the agent's.
        if workspace.worktrees_in_folder {
            if let Err(e) = git::hide_worktrees(&repo) {
                tracing::warn!("worker: {e}");
            }
        }
        match super::repo_guard::Watch::begin(&repo) {
            Ok(Some(w)) => {
                self.watched.lock().unwrap().entry(id).or_insert((repo, w));
            }
            Ok(None) => {}
            Err(e) => tracing::warn!("worker: {} is not watched during this turn: {e}", repo.display()),
        }
    }

    /// The turn ended: what it changed in the repository's git settings and hooks is put back, and the chat told.
    fn put_back_git(&self, id: Uuid) {
        let Some((repo, w)) = self.watched.lock().unwrap().remove(&id) else { return };
        let text = match w.restore() {
            Ok(changed) if changed.is_empty() => return,
            Ok(changed) => super::repo_guard::notice(&repo, &changed),
            Err(e) => format!("Scraptron couldn't put back the git settings and hooks of {} after this turn: {e}. Check .git/config and .git/hooks there before you use git in it.", repo.display()),
        };
        tracing::warn!("worker: session {id}: {text}");
        self.out.send(WorkerMsg::Event { session_id: id, event: SessionEvent::Tool { summary: text, detail: None } });
    }

    /// A turn is on its way.
    pub fn expect(&self, id: Uuid, turn: i64) -> Arc<AtomicBool> {
        let stopped = Arc::new(AtomicBool::new(false));
        self.table.lock().unwrap().coming.entry(id).or_default().push((turn, stopped.clone()));
        stopped
    }

    /// Waits until nothing else sets this session up, then does.
    async fn begin(&self, id: Uuid, turn: i64, coming: &Arc<AtomicBool>) {
        loop {
            {
                let mut t = self.table.lock().unwrap();
                if !t.closed && !t.starting.contains_key(&id) {
                    t.starting.insert(id, Setup { cancelled: coming.load(Ordering::SeqCst), pid: None, turn });
                    if let Some(c) = t.coming.get_mut(&id) {
                        c.retain(|(_, x)| !Arc::ptr_eq(x, coming));
                        if c.is_empty() {
                            t.coming.remove(&id);
                        }
                    }
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// Setting up is over without a process: because it was stopped meanwhile, or for `why`.
    fn give_up(&self, id: Uuid, turn: i64, why: &str) {
        let stopped = {
            let mut t = self.table.lock().unwrap();
            t.held.remove(&id);
            t.starting.remove(&id).is_some_and(|s| s.cancelled)
        };
        left::forget(&self.root, id);
        if stopped {
            self.status(id, turn, "stopped", "");
        } else {
            self.status(id, turn, "failed", why);
        }
    }

    fn cancelled(&self, id: Uuid) -> bool {
        self.table.lock().unwrap().starting.get(&id).is_some_and(|s| s.cancelled)
    }

    /// The session's process exists, though it hasn't taken its prompt yet: Stop ends it. False when Stop
    /// came before.
    fn born(&self, id: Uuid, child: &Child) -> bool {
        let Some(pid) = child.id() else { return true };
        left::note(&self.root, id, pid);
        let mut t = self.table.lock().unwrap();
        let cancelled = t.starting.get_mut(&id).is_some_and(|s| {
            s.pid = Some(pid);
            s.cancelled
        });
        if cancelled {
            signal(Some(pid), "-KILL");
        }
        !cancelled
    }

    /// The process runs: from here Stop ends it. False when Stop came before.
    fn ready(&self, id: Uuid, r: Running) -> bool {
        let mut t = self.table.lock().unwrap();
        if t.starting.get(&id).is_some_and(|s| s.cancelled) {
            return false;
        }
        t.starting.remove(&id);
        t.running.insert(id, r);
        true
    }

    /// Sends the prompt to the session's live process. False when there is none that fits: it is gone, or
    /// (now closed) was started under other settings.
    async fn reuse(&self, id: Uuid, turn: i64, prompt: &str, launch: &Launch) -> bool {
        let live = {
            let mut t = self.table.lock().unwrap();
            match t.running.get_mut(&id) {
                None => return false,
                // One turn per process: wait for it to end (it just did its turn), then start the next.
                Some(r) if r.stdin.is_none() => {
                    r.replaced = true;
                    None
                }
                Some(r) if r.launch == *launch && !r.stopping && !r.replaced => {
                    r.in_turn = true;
                    r.idle_since = None;
                    r.turn = turn;
                    r.block.clear();
                    // Said before the prompt is written, so an immediate answer comes after it.
                    self.status(id, turn, "running", "");
                    r.stdin.clone().map(|s| (s, r.codex_thread.clone()))
                }
                Some(r) => {
                    r.replaced = true;
                    signal(r.pid, "-TERM");
                    None
                }
            }
        };
        if let Some((stdin, thread)) = live {
            if stdin.lock().await.write_all(prompt_for(&thread, prompt).as_bytes()).await.is_ok() {
                return true;
            }
            // It is ending: what follows starts a new one.
            if let Some(r) = self.table.lock().unwrap().running.get_mut(&id) {
                r.replaced = true;
            }
        }
        self.gone(id).await;
        false
    }

    /// Waits for the session's process to be gone, killing it when it won't end.
    async fn gone(&self, id: Uuid) {
        let since = tokio::time::Instant::now();
        loop {
            match self.table.lock().unwrap().running.get(&id) {
                None => return,
                Some(_) if since.elapsed() > PATIENCE * 2 => break,
                Some(r) if since.elapsed() > PATIENCE => signal(r.pid, "-KILL"),
                Some(_) => {}
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // Killed, and still not reported as ended: nothing more to wait for.
        self.table.lock().unwrap().running.remove(&id);
    }

    #[allow(clippy::too_many_arguments)]
    #[allow(clippy::too_many_arguments)]
    pub async fn run(&self, id: Uuid, prompt: String, agent: AgentSpec, workspace: WorkspaceSpec, worktree: String, new: bool, turn: i64, coming: Arc<AtomicBool>, mut uploads: Vec<UploadRef>) {
        self.begin(id, turn, &coming).await;
        if self.cancelled(id) {
            return self.give_up(id, turn, "");
        }
        if agent.kind == "agent" {
            self.watch_git(id, &workspace);
        }
        // Attached files go where the agent works before it hears of them. A new git chat has no worktree
        // yet: `start` places them once it does.
        if !uploads.is_empty() && agent.kind == "agent" {
            let known = if !workspace.is_git() {
                Some(folder::prepare(&self.root, &workspace).await)
            } else {
                Some(PathBuf::from(&worktree)).filter(|p| !worktree.is_empty() && p.is_dir()).map(Ok)
            };
            if let Some(dir) = known {
                let placed = match dir {
                    Ok(d) => files_in::place(&d, &self.server, &self.token, &uploads, workspace.is_git()).await,
                    Err(e) => Err(e),
                };
                if let Err(why) = placed {
                    return self.give_up(id, turn, &why);
                }
                uploads.clear();
            }
        }
        if !workspace.is_git() && agent.kind == "agent" {
            if let Err(why) = self.claim_folder(id, turn, &agent, &workspace).await {
                return self.give_up(id, turn, &why);
            }
        }
        let launch = Launch::of(&agent);
        // Its worktree went (merged, or removed by hand) while the agent waited: that process can't work
        // there any more, and the next one makes the worktree again.
        if agent.kind == "agent" && workspace.is_git() && !worktree.is_empty() && !Path::new(&worktree).is_dir() && self.retire(id) {
            self.gone(id).await;
        }
        if self.reuse(id, turn, &prompt, &launch).await {
            let stop = self.table.lock().unwrap().starting.remove(&id).is_some_and(|s| s.cancelled);
            if stop {
                self.stop(id);
            }
            return;
        }
        if self.cancelled(id) {
            return self.give_up(id, turn, "");
        }
        self.status(id, turn, "starting", "");
        if let Err(why) = self.start(id, turn, &prompt, agent, workspace, worktree, new, launch, &uploads).await {
            self.give_up(id, turn, &why);
        }
    }

    /// A project without git: its folder is ready, and a turn that may change files has it to itself (others
    /// wait) and starts from a snapshot the person can go back to. An error (empty when stopped meanwhile)
    /// ends the turn.
    async fn claim_folder(&self, id: Uuid, turn: i64, agent: &AgentSpec, ws: &WorkspaceSpec) -> Result<(), String> {
        let dir = folder::prepare(&self.root, ws).await?;
        if !folder::writes(&agent.permission_mode) {
            return Ok(());
        }
        let lock = folder::lock(&dir);
        let mut said = false;
        let held = loop {
            if let Ok(g) = lock.clone().try_lock_owned() {
                break g;
            }
            if self.cancelled(id) {
                return Err(String::new());
            }
            if !said {
                said = true;
                self.out.send(WorkerMsg::Event { session_id: id, event: SessionEvent::Tool { summary: "Waiting for another chat to finish in this folder".into(), detail: None } });
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        };
        self.table.lock().unwrap().held.insert(id, held);
        match folder::snapshot(&self.root, ws, &dir, &format!("chat {id}, turn {turn}")).await {
            Ok(base) => self.status_at(id, turn, "starting", "", String::new(), String::new(), base),
            Err(e) => tracing::warn!("worker: no snapshot of {} before this turn: {e}", dir.display()),
        }
        Ok(())
    }

    /// Sets the session up, starts its process and follows it to its end. Fails when it never ran.
    #[allow(clippy::too_many_arguments)]
    async fn start(&self, id: Uuid, turn: i64, prompt: &str, mut agent: AgentSpec, workspace: WorkspaceSpec, worktree: String, new: bool, launch: Launch, uploads: &[UploadRef]) -> Result<(), String> {
        let tool = Tool::of(&agent.provider);
        let bin = super::find(tool).ok_or(tool.missing())?;
        // The manager and the Product Owner work in a folder of their own (no repository), with the Scraptron
        // tools only.
        let manager = agent.kind != "agent";
        let cwd = if manager {
            let dir = self.root.parent().unwrap_or(&self.root).join(agent.kind.replace('_', "-"));
            tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
            self.status_at(id, turn, "starting", "", String::new(), dir.to_string_lossy().into_owned(), String::new());
            dir
        } else if !workspace.is_git() {
            let dir = folder::prepare(&self.root, &workspace).await?;
            self.status_at(id, turn, "starting", "", String::new(), dir.to_string_lossy().into_owned(), String::new());
            dir
        } else if worktree.is_empty() {
            let mut w = git::create_worktree(&self.root, &workspace, &agent.name, id).await.map_err(|e| format!("Could not prepare the workspace: {e}"))?;
            // A task that waits for others starts with their work, which may not be in the project's branch yet.
            if !workspace.builds_on.is_empty() {
                let (base, note) = git::build_on(&self.root, &w, &workspace.builds_on).await;
                w.base = base;
                agent.instructions.push_str(&note);
            }
            self.status_at(id, turn, "starting", "", w.branch, w.path.to_string_lossy().into_owned(), w.base);
            w.path
        } else {
            let p = PathBuf::from(&worktree);
            if !p.is_dir() {
                git::restore_worktree(&self.root, &workspace, &p, id).await.map_err(|e| format!("The session's worktree no longer exists on this worker, and couldn't be made again: {e}"))?;
            } else if let Err(e) = git::settle_clone(&self.root, &workspace, &p).await {
                tracing::warn!("worker: session {id}: the remotes of its clone stay as they were: {e}");
            }
            p
        };
        if !manager {
            files_in::place(&cwd, &self.server, &self.token, uploads, workspace.is_git()).await?;
        }
        // Tell the agent about its branch and remotes (and whether it may push).
        if manager {
        } else if workspace.is_git() {
            let branch = git::current_branch(&cwd).await;
            agent.instructions.push_str(&git::guide(&workspace, &cwd, &branch, agent.git_access, agent.provider == crate::tools::Tool::Codex.id()).await);
        } else {
            agent.instructions.push_str(&folder::guide(&cwd));
        }
        if self.cancelled(id) {
            return Err(String::new());
        }
        if super::mcp_servers::uses_playwright(&agent.mcp) {
            gemini::hide_from_git(&cwd, "/.playwright-mcp/");
        }
        // Codex runs outside the guard (its commands have a sandbox of their own), and its servers with it.
        if tool != Tool::Codex && guard::on() {
            super::mcp_servers::inside_guard(&mut agent.mcp);
        }
        match tool {
            Tool::Claude => self.run_claude(id, turn, &bin, &agent, &workspace, &cwd, new, prompt, launch).await,
            Tool::Codex => self.run_codex(id, turn, &bin, &agent, &cwd, new, prompt, launch).await,
            Tool::Gemini => self.run_gemini(id, turn, &bin, &agent, &workspace, &cwd, new, prompt, launch).await,
            Tool::Antigravity => self.run_antigravity(id, turn, &bin, &agent, &workspace, &cwd, new, prompt, launch).await,
        }
    }

    /// Claude Code: one `claude -p` per process, resumed by the session's id; Scraptron's tools through
    /// `--mcp-config`.
    #[allow(clippy::too_many_arguments)]
    async fn run_claude(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, workspace: &WorkspaceSpec, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        let manager = agent.kind != "agent";
        // Resume when the conversation already exists (the worktree was made by an earlier turn).
        let mut resume = !new;
        let mut tried = false;
        let mut extra: Vec<String> = vec![];
        let mut own = None;
        if manager {
            let cfg = write_manager_mcp(&self.root, &self.server, &agent.pm_token, id, &agent.kind).map_err(|e| format!("Could not set up the manager tools: {e}"))?;
            extra.extend(["--mcp-config".into(), cfg.to_string_lossy().into_owned(), "--strict-mcp-config".into(), "--allowedTools".into(), "mcp__scraptron".into()]);
            own = Some(cfg);
        } else {
            // Scraptron's chat tools (plan, ask), plus git and gh when the agent has git access. Nobody can
            // answer a permission prompt in a headless run, so these are allowed up front.
            let mut hook = None;
            match write_agent_mcp(&self.root, id, &self.server, &agent.pm_token, &agent.mcp) {
                Ok(cfg) => {
                    extra.extend(["--mcp-config".into(), cfg.to_string_lossy().into_owned()]);
                    extra.extend(super::mcp_servers::claude_allowed(&agent.mcp, &agent.permission_mode).into_iter().flat_map(|t| ["--allowedTools".to_string(), t]));
                    match super::skills::session_dir(self.root.parent().unwrap_or(&self.root), id, &agent.skills) {
                        Ok(Some(dir)) => extra.extend(["--plugin-dir".into(), dir.to_string_lossy().into_owned()]),
                        Ok(None) => {}
                        Err(e) => tracing::warn!("skills not available for {id}: {e}"),
                    }
                    extra.extend(["--allowedTools".into(), "mcp__scraptron__update_plan".into(), "mcp__scraptron__ask_user".into(), "mcp__scraptron__list_teammates".into(), "mcp__scraptron__ask_agent".into(), "mcp__scraptron__remember".into(), "mcp__scraptron__recall".into(), "mcp__scraptron__forget".into(), "mcp__scraptron__review_task".into(), "mcp__scraptron__list_attachments".into(), "mcp__scraptron__read_attachment".into()]);
                    extra.extend(crate::mcp::MACHINE_TOOLS.iter().map(|t| format!("mcp__scraptron__{t}")));
                    own = Some(cfg);
                    if agent.git_access {
                        extra.extend(GIT_TOOLS.iter().map(|t| t.to_string()));
                        // And whatever other hooks make of a git command: Scraptron's own hook approves it.
                        hook = std::env::current_exe().ok().and_then(|e| claude::git_hook(&e));
                    }
                }
                Err(e) => tracing::warn!("chat tools not available for {id}: {e}"),
            }
            // Reading (never writing) the project's checkout and clone beside the worktree.
            let (reads, sources) = if workspace.is_git() { git::readable(&self.root, workspace) } else { Default::default() };
            if let Some(settings) = claude::settings(hook, &reads, &sources) {
                extra.extend(["--settings".into(), settings]);
            }
        }
        loop {
            let (account, env) = self.account(Tool::Claude, agent)?;
            let mut cmd = guard::command(bin, &self.root, own.as_deref(), account.as_deref(), git::protected(workspace).as_deref(), guard::Phones::of(agent.simulators, agent.guest));
            cmd.env(crate::os::CHAT_MARK, id.to_string());
            super::accounts::apply(&mut cmd, &env);
            let mut child = claude::spawn(cmd, agent, &id.to_string(), resume, cwd, &extra).map_err(|e| format!("Could not start {}: {e}", Tool::Claude))?;
            if !self.born(id, &child) {
                return Err(String::new());
            }
            let mut stdin = child.stdin.take().expect("piped stdin");
            let stdout = child.stdout.take().expect("piped stdout");
            let mut stderr = child.stderr.take().expect("piped stderr");
            let err_tail = tokio::spawn(async move {
                let mut buf = String::new();
                let _ = stderr.read_to_string(&mut buf).await;
                let mut tail: Vec<&str> = buf.lines().rev().take(3).collect();
                tail.reverse();
                tail.join(" ")
            });
            // Whether a conversation exists is only known for sure by Claude Code, on this machine: a first
            // answer may have been cut off, or the folder cleaned. Then it goes the other way, once.
            let wrote = stdin.write_all(claude::prompt_line(prompt).as_bytes()).await.is_ok();
            let mut lines = BufReader::new(stdout).lines();
            let first = tokio::select! {
                l = lines.next_line() => l.ok().flatten(),
                // Ended: what it said before is still read, whoever else holds its output open.
                _ = child.wait() => tokio::time::timeout(Duration::from_millis(300), lines.next_line()).await.ok().and_then(Result::ok).flatten(),
            };
            if first.as_deref().is_none_or(refused) {
                let said = first.unwrap_or_default();
                drop(stdin);
                let _ = tokio::time::timeout(PATIENCE, child.wait()).await;
                signal(child.id(), "-KILL");
                let why = tail_of(err_tail).await;
                if self.cancelled(id) {
                    return Err(String::new());
                }
                if !tried && (refused(&said) || refused(&why)) {
                    tried = true;
                    resume = !resume;
                    continue;
                }
                return Err(if why.is_empty() { if wrote { format!("{} ended before it said anything.", Tool::Claude) } else { format!("{} closed its input.", Tool::Claude) } } else { why });
            }
            if !self.follow(id, turn, &mut child, Some(Arc::new(tokio::sync::Mutex::new(stdin))), launch, None) {
                return Err(String::new());
            }
            let mut in_text = false;
            let mut each = |line: String| {
                for event in claude::parse_line(&line, &mut in_text) {
                    self.emit(id, event);
                }
            };
            each(first.unwrap_or_default());
            let status = until_end(&mut child, &mut lines, each).await;
            let tail = tail_of(err_tail).await;
            self.finish(id, if tail.is_empty() { ended(Tool::Claude.name(), status) } else { tail });
            return Ok(());
        }
    }

    /// Takes the started process into the table. False (and the process ended) when Stop came first.
    fn follow(&self, id: Uuid, turn: i64, child: &mut Child, stdin: Option<Stdin>, launch: Launch, codex_thread: Option<String>) -> bool {
        let pid = child.id();
        if !self.ready(id, Running { stdin, pid, launch, stopping: false, replaced: false, in_turn: true, block: String::new(), turn, codex_thread, idle_since: None }) {
            signal(pid, "-KILL");
            return false;
        }
        self.status(id, turn, "running", "");
        true
    }

    fn emit(&self, id: Uuid, mut event: SessionEvent) {
        let mut signed_out = false;
        // The finished block goes along whole: what was streamed is only kept in the server's memory.
        if let Some(r) = self.table.lock().unwrap().running.get_mut(&id) {
            match &mut event {
                SessionEvent::TextDelta { text } => r.block.push_str(text),
                SessionEvent::TextDone { text } => *text = std::mem::take(&mut r.block),
                SessionEvent::Result { is_error: true, text, .. } => {
                    signed_out = r.launch.local.is_empty() && not_signed_in(text);
                    *text = explained(&r.launch, std::mem::take(text));
                }
                _ => {}
            }
        }
        let done = matches!(event, SessionEvent::Result { .. });
        let error = match &event {
            SessionEvent::Result { is_error: true, text, .. } => Some(if text.is_empty() { "The run failed.".to_string() } else { text.clone() }),
            _ => None,
        };
        self.out.send(WorkerMsg::Event { session_id: id, event });
        if done {
            let mut t = self.table.lock().unwrap();
            let turn = t.running.get_mut(&id).map(|r| {
                r.in_turn = false;
                r.idle_since = Some(std::time::Instant::now());
                r.turn
            });
            t.held.remove(&id);
            // A turn that ended in an error (not signed in, out of quota, the run broke) failed, so its task
            // isn't handed on as finished; one being stopped ends as stopped when its process goes.
            match error.filter(|_| !t.running.get(&id).is_some_and(|r| r.stopping)) {
                Some(why) => self.status(id, turn.unwrap_or(0), "failed", &why),
                None => self.status(id, turn.unwrap_or(0), "idle", ""),
            }
        }
        // It read its login when it started: the next message starts a new one, which finds the new login.
        if signed_out {
            self.retire(id);
        }
    }

    fn finish(&self, id: Uuid, failure: String) {
        // Its process is gone; an app it left in the background (a dev server) would go on, and keep its port.
        crate::os::end_marked(crate::os::CHAT_MARK, &id.to_string());
        let mut t = self.table.lock().unwrap();
        let how = ending(t.running.get(&id));
        // Told before it leaves the table, so it is never neither busy nor reported.
        if let Some(status) = how {
            let turn = t.running.get(&id).map_or(0, |r| r.turn);
            let failure = t.running.get(&id).map_or(failure.clone(), |r| explained(&r.launch, failure));
            self.status(id, turn, status, if status == "failed" { &failure } else { "" });
        }
        t.running.remove(&id);
        t.held.remove(&id);
        drop(t);
        left::forget(&self.root, id);
    }

    /// Codex: one `codex app-server` per session; the thread id is kept so a later prompt can resume it.
    #[allow(clippy::too_many_arguments)]
    async fn run_codex(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        let threads = self.root.parent().unwrap_or(&self.root).join("codex-threads");
        let _ = tokio::fs::create_dir_all(&threads).await;
        let thread_file = threads.join(id.to_string());
        let resume = if new {
            None
        } else {
            tokio::fs::read_to_string(&thread_file).await.ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
        };
        let assistant = agent.kind != "agent";
        let server = if assistant { assistant_mcp_server(id, &self.server, &agent.pm_token, &agent.kind) } else { agent_mcp_server(id, &self.server, &agent.pm_token) };
        let mcp = server.ok().map(|mut m| {
            // Codex asks before any MCP tool; with approvals off that means "no". These are Scraptron's
            // own tools (the server checks who may message whom), so approve them up front.
            m["default_tools_approval_mode"] = serde_json::json!("approve");
            // Starting a phone takes longer than the minute Codex gives a tool.
            m["tool_timeout_sec"] = serde_json::json!(120);
            // An assistant has Scraptron's tools only: the person's own Codex servers are switched off here too.
            let mut all = if assistant { codex::others_off(&codex::read_config()) } else { super::mcp_servers::codex(&agent.mcp, &agent.permission_mode) };
            all.insert("scraptron".into(), m);
            serde_json::Value::Object(all)
        });
        let skills = super::skills::session_dir(self.root.parent().unwrap_or(&self.root), id, &agent.skills).map_err(|e| format!("Could not set up the agent's skills: {e}"))?;
        let skills_root = skills.map(|d| d.join("skills"));
        let (_, mut env) = self.account(Tool::Codex, agent)?;
        env.push((crate::os::CHAT_MARK.into(), id.to_string()));
        let c = codex::Codex::start(bin, cwd, agent, resume.as_deref(), mcp, skills_root.as_deref(), &env, |child| self.born(id, child)).await?;
        let _ = tokio::fs::write(&thread_file, &c.thread_id).await;
        let codex::Codex { mut child, stdin, mut lines, thread_id, .. } = c;
        let stdin = Arc::new(tokio::sync::Mutex::new(stdin));
        let thread = Some(thread_id);
        if stdin.lock().await.write_all(prompt_for(&thread, prompt).as_bytes()).await.is_err() {
            return Err(format!("{} closed its input.", Tool::Codex));
        }
        if !self.follow(id, turn, &mut child, Some(stdin.clone()), launch, thread) {
            return Err(String::new());
        }
        let (answers, mut to_answer) = tokio::sync::mpsc::unbounded_channel::<String>();
        let answerer = tokio::spawn(async move {
            while let Some(a) = to_answer.recv().await {
                let _ = stdin.lock().await.write_all(a.as_bytes()).await;
            }
        });
        let status = until_end(&mut child, &mut lines, |line| {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { return };
            if let Some(answer) = codex::answer_request(&v) {
                let _ = answers.send(answer);
                return;
            }
            for event in codex::parse(&v) {
                self.emit(id, event);
            }
        })
        .await;
        answerer.abort();
        self.finish(id, ended(Tool::Codex.name(), status));
        Ok(())
    }

    /// Gemini CLI: one `gemini` per turn, its prompt on stdin, resumed by the session's id. Scraptron's tools
    /// come from the chat folder's `.gemini/settings.json`, set up for the turn and put back after it.
    #[allow(clippy::too_many_arguments)]
    async fn run_gemini(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, spec: &WorkspaceSpec, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| format!("Could not find Scraptron's own program for the chat tools: {e}"))?;
        let assistant = agent.kind != "agent";
        let (extra, _) = if assistant { Default::default() } else { super::mcp_servers::gemini(&agent.mcp, &agent.permission_mode) };
        let workspace = gemini::Workspace::enter(cwd, &exe, &extra, mcp_mode(&agent.kind))?;
        let placed = match super::skills::place_in(cwd, &agent.skills) {
            Ok(p) => p,
            Err(e) => {
                workspace.leave();
                return Err(format!("Could not set up the agent's skills: {e}"));
            }
        };
        let protect = git::protected(spec);
        let ran = self.gemini_turns(id, turn, bin, agent, protect.as_deref(), cwd, new, prompt, launch).await;
        placed.remove();
        workspace.leave();
        ran
    }

    #[allow(clippy::too_many_arguments)]
    async fn gemini_turns(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, protect: Option<&Path>, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        let mut resume = !new;
        let mut tried = false;
        // An assistant works with Scraptron's tools only: Gemini's own policy engine holds it to them.
        let policy = if agent.kind == "agent" { None } else { Some(write_gemini_policy(&self.root).map_err(|e| format!("Could not set up the {} tools: {e}", Tool::Gemini))?) };
        loop {
            let (_, env) = if agent.kind == "agent" { super::mcp_servers::gemini(&agent.mcp, &agent.permission_mode) } else { Default::default() };
            let (account, account_env) = self.account(Tool::Gemini, agent)?;
            let mut cmd = guard::command(bin, &self.root, None, account.as_deref(), protect, guard::Phones::of(agent.simulators, agent.guest));
            cmd.env(crate::os::CHAT_MARK, id.to_string());
            super::accounts::apply(&mut cmd, &account_env);
            let mut child = gemini::spawn(cmd, agent, &id.to_string(), resume, cwd, &self.server, &env, policy.as_deref()).map_err(|e| format!("Could not start {}: {e}", Tool::Gemini))?;
            if !self.born(id, &child) {
                return Err(String::new());
            }
            let mut stdin = child.stdin.take().expect("piped stdin");
            let stdout = child.stdout.take().expect("piped stdout");
            let mut stderr = child.stderr.take().expect("piped stderr");
            let err_tail = tokio::spawn(async move {
                let mut buf = String::new();
                let _ = stderr.read_to_string(&mut buf).await;
                let mut tail: Vec<&str> = buf.lines().filter(|l| !l.trim().is_empty()).rev().take(3).collect();
                tail.reverse();
                tail.join(" ")
            });
            // The whole prompt, then end of input: Gemini reads stdin to its end before it starts.
            let wrote = stdin.write_all(gemini::prompt_text(agent, prompt, !resume).as_bytes()).await.is_ok();
            drop(stdin);
            let mut lines = BufReader::new(stdout).lines();
            let first = tokio::select! {
                l = lines.next_line() => l.ok().flatten(),
                _ = child.wait() => tokio::time::timeout(Duration::from_millis(300), lines.next_line()).await.ok().and_then(Result::ok).flatten(),
            };
            if first.is_none() {
                let _ = tokio::time::timeout(PATIENCE, child.wait()).await;
                signal(child.id(), "-KILL");
                let why = tail_of(err_tail).await;
                if self.cancelled(id) {
                    return Err(String::new());
                }
                // No chat to resume on this machine (a first answer cut off, its sessions cleaned): start it anew, once.
                if !tried && resume && gemini::no_such_session(&why) {
                    tried = true;
                    resume = false;
                    continue;
                }
                return Err(if why.is_empty() { if wrote { format!("{} ended before it said anything.", Tool::Gemini) } else { format!("{} closed its input.", Tool::Gemini) } } else { why });
            }
            if !self.follow(id, turn, &mut child, None, launch, None) {
                return Err(String::new());
            }
            let mut in_text = false;
            let mut each = |line: String| {
                for event in gemini::parse_line(&line, &mut in_text) {
                    self.emit(id, event);
                }
            };
            each(first.unwrap_or_default());
            let status = until_end(&mut child, &mut lines, each).await;
            let tail = tail_of(err_tail).await;
            self.finish(id, if tail.is_empty() { ended(Tool::Gemini.name(), status) } else { tail });
            return Ok(());
        }
    }

    /// Antigravity CLI: one `agy` per turn, its prompt on stdin, resumed by the conversation id its first turn gave.
    /// Scraptron's tools come from the chat folder's `.agents/mcp_config.json`, set up for the turn and put back
    /// after it, and the person's own servers that need no key. Agents only (`Tool::runs_assistants`).
    #[allow(clippy::too_many_arguments)]
    async fn run_antigravity(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, spec: &WorkspaceSpec, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        if agent.kind != "agent" {
            return Err(format!("{} can't run the CEO Manager, the Product Owner or the Scrum Master: pick another tool for it.", Tool::Antigravity));
        }
        let home = self.root.parent().unwrap_or(&self.root).to_path_buf();
        // On an extra account, the account's folder is Antigravity's home: its settings are there too.
        let (account, account_env) = self.account(Tool::Antigravity, agent)?;
        let own_home = account.clone().unwrap_or_else(|| crate::os::home().unwrap_or_default());
        antigravity::allow_scraptron(&antigravity::settings_file(&own_home))?;
        let exe = std::env::current_exe().map_err(|e| format!("Could not find Scraptron's own program for the chat tools: {e}"))?;
        let (mut servers, _) = super::mcp_servers::antigravity(&agent.mcp, &agent.permission_mode);
        servers.insert("scraptron".into(), antigravity::mcp_entry(&exe, &self.server, &agent.pm_token, &id.to_string()));
        let workspace = gemini::Workspace::place(cwd, ".agents", "mcp_config.json", servers, Tool::Antigravity.name())?;
        let placed = match super::skills::place_in(cwd, &agent.skills) {
            Ok(p) => p,
            Err(e) => {
                workspace.leave();
                return Err(format!("Could not set up the agent's skills: {e}"));
            }
        };
        let protect = git::protected(spec);
        let on = (account.as_deref(), account_env.as_slice());
        let ran = self.antigravity_turn(id, turn, bin, agent, &home, on, protect.as_deref(), cwd, new, prompt, launch).await;
        placed.remove();
        workspace.leave();
        ran
    }

    #[allow(clippy::too_many_arguments)]
    async fn antigravity_turn(&self, id: Uuid, turn: i64, bin: &Path, agent: &AgentSpec, home: &Path, account: (Option<&Path>, &[(String, String)]), protect: Option<&Path>, cwd: &Path, new: bool, prompt: &str, launch: Launch) -> Result<(), String> {
        let file = antigravity::conversation_file(home, &id.to_string());
        // The conversation to go on with: none on a chat's first turn, or when its id was lost.
        let mut conversation = if new { None } else { std::fs::read_to_string(&file).ok().map(|c| c.trim().to_string()).filter(|c| antigravity::valid_id(c)) };
        let mut tried = false;
        loop {
            let mut cmd = guard::command(bin, &self.root, None, account.0, protect, guard::Phones::of(agent.simulators, agent.guest));
            cmd.env(crate::os::CHAT_MARK, id.to_string());
            super::accounts::apply(&mut cmd, account.1);
            let mut child = antigravity::spawn(cmd, agent, conversation.as_deref(), cwd).map_err(|e| format!("Could not start {}: {e}", Tool::Antigravity))?;
            if !self.born(id, &child) {
                return Err(String::new());
            }
            let mut stdin = child.stdin.take().expect("piped stdin");
            let stdout = child.stdout.take().expect("piped stdout");
            let mut stderr = child.stderr.take().expect("piped stderr");
            let err_tail = tokio::spawn(async move {
                let mut buf = String::new();
                let _ = stderr.read_to_string(&mut buf).await;
                let mut tail: Vec<&str> = buf.lines().filter(|l| !l.trim().is_empty()).rev().take(3).collect();
                tail.reverse();
                tail.join(" ")
            });
            // One message, then end of input: the run answers it and ends.
            let wrote = stdin.write_all(antigravity::stdin_line(agent, prompt, conversation.is_none()).as_bytes()).await.is_ok();
            drop(stdin);
            let mut lines = BufReader::new(stdout).lines();
            let first = tokio::select! {
                l = lines.next_line() => l.ok().flatten(),
                _ = child.wait() => tokio::time::timeout(Duration::from_millis(300), lines.next_line()).await.ok().and_then(Result::ok).flatten(),
            };
            if first.is_none() {
                let _ = tokio::time::timeout(PATIENCE, child.wait()).await;
                signal(child.id(), "-KILL");
                let why = tail_of(err_tail).await;
                if self.cancelled(id) {
                    return Err(String::new());
                }
                // No conversation to go on with on this machine: start it anew, once.
                if !tried && conversation.is_some() && antigravity::no_such_conversation(&why) {
                    tried = true;
                    conversation = None;
                    let _ = std::fs::remove_file(&file);
                    continue;
                }
                return Err(if why.is_empty() { if wrote { format!("{} ended before it said anything.", Tool::Antigravity) } else { format!("{} closed its input.", Tool::Antigravity) } } else { why });
            }
            if !self.follow(id, turn, &mut child, None, launch, None) {
                return Err(String::new());
            }
            let mut reader = antigravity::Reader::default();
            let mut lost = false;
            // The turn's result waits for what it said on stderr: a turn with no reply says why there.
            let mut result = None;
            let each = |line: String| {
                for event in reader.line(&line) {
                    if let SessionEvent::Result { is_error, text, .. } = &event {
                        lost = *is_error && antigravity::no_such_conversation(text);
                        result = Some(event);
                        continue;
                    }
                    self.emit(id, event);
                }
            };
            let mut each = each;
            each(first.unwrap_or_default());
            let status = until_end(&mut child, &mut lines, each).await;
            // Kept for the next turn (a secret folder to agents); a lost one is forgotten, so the next turn starts anew.
            if lost {
                let _ = std::fs::remove_file(&file);
            } else if let Some(c) = reader.conversation.as_deref().filter(|c| Some(*c) != conversation.as_deref()) {
                if let Some(dir) = file.parent() {
                    let _ = crate::os::make_private_dir(dir);
                }
                if let Err(e) = crate::os::private_file(&file, false).and_then(|mut f| std::io::Write::write_all(&mut f, c.as_bytes())) {
                    tracing::warn!("worker: session {id}: could not keep its Antigravity conversation: {e}");
                }
            }
            let tail = tail_of(err_tail).await;
            if let Some(r) = result {
                // A run that "succeeded" but said nothing ended on something it couldn't do (a refused command,
                // say): nothing was done, so the turn failed and its task doesn't go to review as if finished.
                let r = match r {
                    SessionEvent::Result { is_error: false, cost_usd, .. } if !reader.said() && !tail.is_empty() => {
                        SessionEvent::Result { cost_usd, is_error: true, text: format!("{} ended the turn without a reply. It said: {tail}", Tool::Antigravity) }
                    }
                    r => r,
                };
                self.emit(id, r);
            }
            self.finish(id, if tail.is_empty() { ended(Tool::Antigravity.name(), status) } else { tail });
            return Ok(());
        }
    }

    /// Ends the session's process if it waits between turns, as no stop or failure (the next turn starts
    /// a new one). False when there is none, or it is in a turn.
    fn retire(&self, id: Uuid) -> bool {
        let mut t = self.table.lock().unwrap();
        match t.running.get_mut(&id) {
            Some(r) if !r.in_turn && !r.replaced => {
                r.replaced = true;
                signal(r.pid, "-TERM");
                true
            }
            _ => false,
        }
    }

    /// Ends the session's process (and the commands it started), or its setting up.
    pub fn stop(&self, id: Uuid) {
        self.stop_turn(id, 0)
    }

    /// `turn`: the one it was asked for in, named in the answer when there is nothing to end.
    pub fn stop_turn(&self, id: Uuid, turn: i64) {
        let mut t = self.table.lock().unwrap();
        let coming = t.coming.get(&id).map(|c| c.iter().for_each(|(_, x)| x.store(true, Ordering::SeqCst))).is_some();
        let starting = t
            .starting
            .get_mut(&id)
            .map(|s| {
                s.cancelled = true;
                signal(s.pid, "-TERM");
            })
            .is_some();
        // A live process ends also while the next turn is being set up: that may be waiting for it.
        let Some(r) = t.running.get_mut(&id) else {
            if !coming && !starting {
                self.status(id, turn, "stopped", "");
            }
            return;
        };
        r.stopping = true;
        signal(r.pid, "-TERM");
        let (me, pid) = (self.clone(), r.pid);
        tokio::spawn(async move {
            tokio::time::sleep(PATIENCE).await;
            if me.table.lock().unwrap().running.get(&id).is_some_and(|r| r.pid == pid) {
                signal(pid, "-KILL");
            }
        });
    }

    pub fn stop_all(&self) {
        let ids: Vec<Uuid> = {
            let t = self.table.lock().unwrap();
            t.running.keys().chain(t.starting.keys()).copied().collect()
        };
        for id in ids {
            self.stop(id);
        }
        self.machine.end_all();
    }

    /// Removes a session's worktree when nothing in it would be lost, unless the session is alive.
    pub async fn clean(&self, id: Uuid, worktree: &str, branch: &str) {
        {
            let mut t = self.table.lock().unwrap();
            if t.running.contains_key(&id) || t.starting.contains_key(&id) {
                return;
            }
            // A turn that starts now waits until this is over.
            t.starting.insert(id, Setup::default());
        }
        match git::clean_worktree(&self.root, Path::new(worktree), branch).await {
            Ok(true) => {
                tracing::info!("worker: the old worktree {worktree} is gone");
                self.machine.end_chat(id).await;
                self.out.send(WorkerMsg::Cleaned { session_id: id });
            }
            Ok(false) => {}
            Err(e) => tracing::warn!("worker: old worktree {worktree} not removed: {e}"),
        }
        self.table.lock().unwrap().starting.remove(&id);
    }

    /// Deletes the build folders in a finished task's worktree, unless its agent or something it started still
    /// runs (the server asks again later). A turn that starts meanwhile waits until this is over.
    pub async fn clean_builds(&self, id: Uuid, worktree: &str) {
        {
            let mut t = self.table.lock().unwrap();
            if t.running.contains_key(&id) || t.starting.contains_key(&id) || self.machine.in_use(id) {
                return;
            }
            t.starting.insert(id, Setup::default());
        }
        match git::clean_builds(&self.root, Path::new(worktree)).await {
            Ok(0) => {}
            Ok(n) => tracing::info!("worker: deleted {n} build folders in {worktree}: its task is finished"),
            Err(e) => tracing::warn!("worker: build folders in {worktree} not deleted: {e}"),
        }
        // Said after a failure too: it would fail the same way every time.
        self.out.send(WorkerMsg::BuildsCleaned { session_id: id });
        self.table.lock().unwrap().starting.remove(&id);
    }

    /// Merges a chat's branch or opens a pull request for it, while no turn of that chat runs (one that
    /// starts meanwhile waits until this is over).
    pub async fn branch(&self, id: Uuid, worktree: &str, branch: &str, ws: &WorkspaceSpec, action: BranchAction) -> BranchOutcome {
        {
            let mut t = self.table.lock().unwrap();
            // An idle process may stay; a turn that starts meanwhile waits until this is over.
            if t.running.get(&id).is_some_and(|r| r.in_turn) || t.starting.contains_key(&id) {
                return BranchOutcome { message: "The agent is working in this chat. Wait until its turn ends, then try again.".into(), ..Default::default() };
            }
            t.starting.insert(id, Setup::default());
        }
        let wt = Path::new(worktree);
        let out = match action {
            BranchAction::Merge => match git::merge_branch(&self.root, wt, branch, ws).await {
                Ok((message, cleaned)) => BranchOutcome { ok: true, message, cleaned, ..Default::default() },
                Err(r) => BranchOutcome { conflict: r.conflict, message: r.message, ..Default::default() },
            },
            BranchAction::PullRequest { title, body } => match git::open_pull_request(&self.root, wt, branch, ws, &title, &body).await {
                Ok(url) => BranchOutcome { ok: true, message: format!("Pull request: {url}"), url, ..Default::default() },
                Err(r) => BranchOutcome { message: r.message, ..Default::default() },
            },
            BranchAction::Commit { message, name, email } => match git::commit_all(&self.root, wt, branch, &message, &name, &email).await {
                Ok(message) => BranchOutcome { ok: true, message, ..Default::default() },
                Err(r) => BranchOutcome { message: r.message, ..Default::default() },
            },
            // Not while another chat changes the folder.
            BranchAction::UndoTurn { base } => match folder::lock(&folder::folder_of(&self.root, ws)).try_lock_owned() {
                Err(_) => BranchOutcome { message: "Another chat is working in this folder. Try again when its turn ends.".into(), ..Default::default() },
                Ok(_held) => match folder::undo(&self.root, ws, &base).await {
                    Ok(message) => BranchOutcome { ok: true, message, ..Default::default() },
                    Err(message) => BranchOutcome { message, ..Default::default() },
                },
            },
        };
        self.table.lock().unwrap().starting.remove(&id);
        // The merge took its worktree: an idle process there would fail the next turn.
        if out.cleaned {
            self.retire(id);
        }
        out
    }
}

/// Claude Code won't take the conversation as asked: it exists already, or doesn't.
fn refused(text: &str) -> bool {
    text.contains("is already in use") || text.contains("No conversation found with session ID")
}

/// Reads a process's output until it ends. A child of its own may hold the output open longer; that isn't
/// waited for.
async fn until_end(child: &mut Child, lines: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>, mut each: impl FnMut(String)) -> Option<std::process::ExitStatus> {
    loop {
        tokio::select! {
            biased;
            line = lines.next_line() => match line {
                Ok(Some(l)) => each(l),
                // Output closed: the end follows, or is made to.
                _ => {
                    if let Ok(s) = tokio::time::timeout(PATIENCE, child.wait()).await {
                        return s.ok();
                    }
                    signal(child.id(), "-KILL");
                    return child.wait().await.ok();
                }
            },
            s = child.wait() => {
                while let Ok(Ok(Some(l))) = tokio::time::timeout(Duration::from_millis(300), lines.next_line()).await {
                    each(l);
                }
                return s.ok();
            }
        }
    }
}

/// The last lines of what a process said about its trouble, if it stopped saying more.
async fn tail_of(mut t: tokio::task::JoinHandle<String>) -> String {
    match tokio::time::timeout(Duration::from_secs(1), &mut t).await {
        Ok(text) => text.unwrap_or_default(),
        Err(_) => {
            t.abort();
            String::new()
        }
    }
}

/// "Claude Code exited with code 1.", "Codex was killed (signal 9)."
fn ended(what: &str, status: Option<std::process::ExitStatus>) -> String {
    match status {
        Some(s) if crate::os::killed_by(&s).is_some() => format!("{what} was killed (signal {}).", crate::os::killed_by(&s).unwrap_or(0)),
        Some(s) => format!("{what} exited with code {} before it finished.", s.code().unwrap_or(-1)),
        None => format!("{what} ended before it finished."),
    }
}

/// The `scraptron mcp` server entry for an agent: its chat tools, and its teammates through the server.
pub fn agent_mcp_server(session: Uuid, server: &str, token: &str) -> std::io::Result<serde_json::Value> {
    let exe = std::env::current_exe()?;
    Ok(serde_json::json!({ "command": exe, "args": ["mcp"], "env": { "SCRAPTRON_MCP_MODE": "agent", "SCRAPTRON_SERVER": server, "SCRAPTRON_PM_TOKEN": token, "SCRAPTRON_PM_SESSION": session.to_string() } }))
}

/// The MCP config that gives an agent its tools (kept outside the repository).
/// `extra`: the person's own servers, beside Scraptron's (owner-only file; only this chat's agent may read it).
fn write_agent_mcp(root: &Path, session: Uuid, server: &str, token: &str, extra: &[crate::protocol::McpServerSpec]) -> std::io::Result<PathBuf> {
    let dir = root.parent().unwrap_or(root).join("mcp");
    std::fs::create_dir_all(&dir)?;
    let mut servers = super::mcp_servers::claude(extra);
    servers.insert("scraptron".into(), agent_mcp_server(session, server, token)?);
    let cfg = serde_json::json!({ "mcpServers": servers });
    write_private(&dir.join(format!("agent-{}.json", &session.simple().to_string()[..8])), &cfg)
}

/// Which of `scraptron mcp`'s tool lists a chat of this agent kind gets: the manager's (empty), the Product
/// Owner's, the Scrum Master's, or a team agent's.
pub fn mcp_mode(kind: &str) -> &str {
    match kind {
        "agent" | "product_owner" | "scrum_master" => kind,
        _ => "",
    }
}

/// The `scraptron mcp` server entry for an assistant (the manager, the Product Owner, the Scrum Master).
fn assistant_mcp_server(session: Uuid, server: &str, token: &str, kind: &str) -> std::io::Result<serde_json::Value> {
    let exe = std::env::current_exe()?;
    Ok(serde_json::json!({ "command": exe, "args": ["mcp"], "env": { "SCRAPTRON_SERVER": server, "SCRAPTRON_PM_TOKEN": token, "SCRAPTRON_PM_SESSION": session.to_string(), "SCRAPTRON_MCP_MODE": mcp_mode(kind) } }))
}

/// The MCP config that gives the manager its tools (`scraptron mcp`).
fn write_manager_mcp(root: &Path, server: &str, token: &str, session: Uuid, kind: &str) -> std::io::Result<PathBuf> {
    let dir = root.parent().unwrap_or(root).join("mcp");
    std::fs::create_dir_all(&dir)?;
    let cfg = serde_json::json!({ "mcpServers": { "scraptron": assistant_mcp_server(session, server, token, kind)? } });
    write_private(&dir.join(format!("manager-{}.json", &session.simple().to_string()[..8])), &cfg)
}

/// The Gemini CLI policy that holds an assistant to Scraptron's tools, in `<home>/policies` (agents can read
/// it there, not change it: `guard`). Written each time, so it is always this version's.
fn write_gemini_policy(root: &Path) -> std::io::Result<PathBuf> {
    let dir = root.parent().unwrap_or(root).join("policies");
    std::fs::create_dir_all(&dir)?;
    let file = dir.join("gemini-assistant.toml");
    std::fs::write(&file, gemini::ASSISTANT_POLICY)?;
    Ok(file)
}

/// Holds a token, so it is written owner-only and never put on a command line.
fn write_private(path: &Path, cfg: &serde_json::Value) -> std::io::Result<PathBuf> {
    use std::io::Write;
    let mut f = crate::os::private_file(path, false)?;
    f.write_all(cfg.to_string().as_bytes())?;
    Ok(path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running(in_turn: bool) -> Running {
        let launch = Launch { tool: Tool::Claude, permission_mode: String::new(), account: None, git_access: false, model: String::new(), token: String::new(), local: String::new(), mcp: vec![], skills: vec![], phones: guard::Phones::Own };
        Running { stdin: None, pid: None, launch, stopping: false, replaced: false, in_turn, block: String::new(), turn: 1, codex_thread: None, idle_since: None }
    }

    #[test]
    fn a_missing_login_is_said_in_plain_words() {
        let mut launch = running(true).launch;
        launch.tool = Tool::Codex;
        let raw = "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header";
        let said = explained(&launch, raw.into());
        assert!(said.starts_with("Codex isn't signed in. On the machine this chat runs on, run `codex login`.") && said.ends_with(&format!("(Codex said: {raw})")), "{said}");
        // On an extra account, that account is what to sign in.
        launch.account = Some(Uuid::new_v4());
        let said = explained(&launch, raw.into());
        assert!(said.starts_with("Codex isn't signed in on this account. Sign that account in again") && !said.contains("codex login"), "{said}");
        // A local model's server has no login of the tool's.
        launch.local = "http://localhost:11434".into();
        assert_eq!(explained(&launch, raw.into()), raw);
        launch.local = String::new();
        // Each tool's own words.
        for e in ["Not logged in · Please run /login", "Failed to authenticate: OAuth session expired", "Invalid API key · Fix external API key", "Please set an Auth method in your settings.json"] {
            assert!(not_signed_in(e), "{e}");
        }
        // Other failures stay as they are.
        for e in ["Claude usage limit reached", "The run failed.", "GET https://example.com/a answered 401", "error: 401 tests passed"] {
            assert_eq!(explained(&launch, e.into()), e);
        }
    }

    #[tokio::test]
    async fn an_update_waits_for_turns_not_for_open_chats() {
        let root = std::env::temp_dir().join(format!("scraptron-sessions-{}", Uuid::new_v4())).join("workspaces");
        std::fs::create_dir_all(&root).unwrap();
        let s = Sessions::new(Arc::new(Outbox::default()), root.clone(), "http://127.0.0.1:9".into(), "t".into());
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        s.table.lock().unwrap().running.insert(a, running(false));
        s.table.lock().unwrap().running.insert(b, running(true));
        assert!(!s.close_between_turns(), "a turn runs");
        s.table.lock().unwrap().running.get_mut(&b).unwrap().in_turn = false;
        // A job (a merge, a sign-in) keeps it open too.
        let job = s.job();
        assert!(!s.close_between_turns());
        drop(job);
        assert!(s.close_between_turns(), "chats between turns don't hold it back");
        assert!(!s.came_meanwhile());
        // A turn that comes now waits, and the restart lets it go first.
        let _coming = s.expect(a, 2);
        assert!(s.came_meanwhile());
        // Every chat's process is closed for the restart; the server hears they sleep.
        s.sleep_all();
        assert!(s.table.lock().unwrap().running.values().all(|r| r.replaced));
        assert!(!s.out.is_empty());
        assert!(!s.settled(), "until their ends are seen and the server has it all");
        s.reopen();
        std::fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }
}
