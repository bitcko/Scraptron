//! Live state shared by requests: connected workers, the browser event stream, streamed text.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tokio::sync::{broadcast, mpsc, oneshot};
use uuid::Uuid;

use crate::protocol::ServerMsg;

/// One event for the browser (server-sent events on /api/events).
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum UiEvent {
    /// A session row changed (status, cost, branch…).
    Session { session: Value },
    /// A message was saved.
    Message { session_id: Uuid, message: Value },
    /// Streamed assistant text that is not saved yet.
    Delta { session_id: Uuid, text: String },
    /// A plan was proposed or changed.
    Plan { plan_id: Uuid },
    /// A project's sprints changed: one proposed, started or closed, or its retrospective moved on. Only
    /// those who may see the project get it.
    Sprint { project_id: Uuid },
    /// A worker connected, disconnected or reported tools.
    Worker { worker_id: Uuid, online: bool },
    /// The messages waiting for a session's agent to finish its turn changed.
    Queue { session_id: Uuid, queued: Value },
    /// Something a person should know (only their browsers get it).
    Notification { user_id: Uuid, notification: Value },
}

#[derive(Debug, Clone, Serialize)]
pub struct DiffReply {
    pub ok: bool,
    pub stat: String,
    pub patch: String,
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work: Option<crate::protocol::WorkState>,
}

/// Where an account's sign-in stands, as its owner's browser shows it.
#[derive(Debug, Clone, Default, Serialize)]
pub struct AccountPrompt {
    pub url: String,
    pub code: String,
    pub error: String,
    /// The person's code went to the worker: one is enough.
    #[serde(skip)]
    pub sent: bool,
}

/// A worker's answer to CreateIssue: `(owner/name, number, url)`, or why it couldn't open it.
pub type NewIssueAnswer = Result<(String, u64, String), String>;
/// A worker's answer to ListIssues: `(owner/name, issues)`, or why it couldn't list them.
pub type IssuesAnswer = Result<(String, Vec<crate::protocol::Issue>), String>;

pub struct Hub {
    /// Connected workers: (connection number, sender). Removing the sender closes that connection.
    workers: Mutex<HashMap<Uuid, (u64, mpsc::UnboundedSender<ServerMsg>)>>,
    /// The latest connection of each worker, open or not.
    last_conn: Mutex<HashMap<Uuid, u64>>,
    /// Per worker: its process, and the last numbered message taken from it.
    seen: Mutex<HashMap<Uuid, (Uuid, u64)>>,
    next_conn: std::sync::atomic::AtomicU64,
    events: broadcast::Sender<UiEvent>,
    diffs: Mutex<HashMap<Uuid, oneshot::Sender<DiffReply>>>,
    repos: Mutex<HashMap<Uuid, oneshot::Sender<crate::protocol::RepoInfo>>>,
    dirs: Mutex<HashMap<Uuid, oneshot::Sender<crate::protocol::DirListing>>>,
    /// Accounts signing in: the link, Codex's code, and the last problem, for their owner's browser. In memory
    /// only: a sign-in doesn't outlive the worker's connection anyway.
    pub account_prompts: Mutex<HashMap<Uuid, AccountPrompt>>,
    /// Answers to Branch (merge or pull request).
    branches: Mutex<HashMap<Uuid, oneshot::Sender<crate::protocol::BranchOutcome>>>,
    /// Answers to ReadAgents.
    agent_files: Mutex<HashMap<Uuid, oneshot::Sender<crate::import::AgentFiles>>>,
    /// Answers to LinkRepo: Ok(remote URL) or Err(why).
    links: Mutex<HashMap<Uuid, oneshot::Sender<Result<String, String>>>>,
    /// Answers to ProjectFiles.
    files: Mutex<HashMap<Uuid, oneshot::Sender<crate::protocol::WorkerMsg>>>,
    /// Answers to Transcribe: Ok(text) or Err(why).
    speech: Mutex<HashMap<Uuid, oneshot::Sender<Result<String, String>>>>,
    /// Answers to CommentIssue.
    comments: Mutex<HashMap<Uuid, oneshot::Sender<Result<(), String>>>>,
    /// Answers to ListIssues: Ok((owner/name, issues)) or Err(why).
    issues: Mutex<HashMap<Uuid, oneshot::Sender<IssuesAnswer>>>,
    /// Answers to CreateIssue.
    new_issues: Mutex<HashMap<Uuid, oneshot::Sender<NewIssueAnswer>>>,
    /// Assistant text streamed so far per session (saved as a message when the block ends).
    live: Mutex<HashMap<Uuid, String>>,
    /// Which worker runs a session, once looked up (see `routes::workers::handle`).
    pub session_workers: Mutex<HashMap<Uuid, Uuid>>,
    /// Failed sign-ins (rate limit).
    pub logins: crate::auth::LoginLimits,
    /// Sign-ins waiting for a two-factor code: ticket hash → (user, when, failed tries).
    pub tickets: Mutex<HashMap<String, (Uuid, std::time::Instant, u32)>>,
    /// Per session: the connection its latest Run went out on.
    sent_on: Mutex<HashMap<Uuid, u64>>,
    /// One message of a worker at a time, also while a new connection replaces an old one.
    turnstile: Mutex<HashMap<Uuid, std::sync::Arc<tokio::sync::Mutex<()>>>>,
    /// One pass over the queued tasks at a time.
    pub scheduling: tokio::sync::Mutex<()>,
    /// Tasks whose reviewer is being asked now, and whether another ask came for one meanwhile.
    reviews: Mutex<HashMap<Uuid, bool>>,
}

impl Default for Hub {
    fn default() -> Self {
        Self {
            workers: Mutex::default(),
            last_conn: Mutex::default(),
            seen: Mutex::default(),
            next_conn: Default::default(),
            events: broadcast::channel(1024).0,
            diffs: Mutex::default(),
            repos: Mutex::default(),
            dirs: Mutex::default(),
            account_prompts: Mutex::default(),
            agent_files: Mutex::default(),
            branches: Mutex::default(),
            links: Mutex::default(),
            issues: Mutex::default(),
            new_issues: Mutex::default(),
            comments: Mutex::default(),
            speech: Mutex::default(),
            files: Mutex::default(),
            live: Mutex::default(),
            session_workers: Mutex::default(),
            logins: Default::default(),
            tickets: Mutex::default(),
            sent_on: Mutex::default(),
            turnstile: Mutex::default(),
            scheduling: Default::default(),
            reviews: Mutex::default(),
        }
    }
}

impl Hub {
    /// Registers a connection (replacing an older one of the same worker) and returns its number.
    pub fn connect(&self, worker_id: Uuid, tx: mpsc::UnboundedSender<ServerMsg>) -> u64 {
        let conn = self.next_conn.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        self.last_conn.lock().unwrap().insert(worker_id, conn);
        self.workers.lock().unwrap().insert(worker_id, (conn, tx));
        self.emit(UiEvent::Worker {
            worker_id,
            online: true,
        });
        conn
    }

    /// Forgets connection `conn` if it is still the worker's current one. False when a newer one replaced it.
    pub fn disconnect(&self, worker_id: Uuid, conn: u64) -> bool {
        let mut w = self.workers.lock().unwrap();
        if w.get(&worker_id).map(|(c, _)| *c) != Some(conn) {
            return false;
        }
        w.remove(&worker_id);
        drop(w);
        self.emit(UiEvent::Worker {
            worker_id,
            online: false,
        });
        true
    }

    pub fn last_conn(&self, worker_id: Uuid) -> u64 {
        self.last_conn.lock().unwrap().get(&worker_id).copied().unwrap_or(0)
    }

    /// Was message `n` of a worker's process applied before? (It is sent again after a lost connection.)
    pub fn applied(&self, worker_id: Uuid, run: Uuid, n: u64) -> bool {
        self.seen.lock().unwrap().get(&worker_id).is_some_and(|(r, last)| *r == run && n <= *last)
    }

    pub fn mark_applied(&self, worker_id: Uuid, run: Uuid, n: u64) {
        self.seen.lock().unwrap().insert(worker_id, (run, n));
    }

    pub fn turnstile(&self, worker_id: Uuid) -> std::sync::Arc<tokio::sync::Mutex<()>> {
        self.turnstile.lock().unwrap().entry(worker_id).or_default().clone()
    }

    /// Did the session's latest Run go out on this connection?
    pub fn sent_on(&self, session: Uuid, conn: u64) -> bool {
        self.sent_on.lock().unwrap().get(&session) == Some(&conn)
    }

    /// Puts streamed text back (it couldn't be saved).
    pub fn restore_live(&self, session_id: Uuid, text: String) {
        let mut l = self.live.lock().unwrap();
        let later = l.remove(&session_id).unwrap_or_default();
        l.insert(session_id, text + &later);
    }

    /// Closes a worker's connection (its token was revoked).
    pub fn kick(&self, worker_id: Uuid) {
        if self.workers.lock().unwrap().remove(&worker_id).is_some() {
            self.emit(UiEvent::Worker {
                worker_id,
                online: false,
            });
        }
    }

    pub fn online(&self) -> Vec<Uuid> {
        self.workers.lock().unwrap().keys().copied().collect()
    }

    pub fn is_online(&self, worker_id: Uuid) -> bool {
        self.workers.lock().unwrap().get(&worker_id).is_some_and(|(_, tx)| !tx.is_closed())
    }

    /// Sends to a worker; false when it is not connected.
    pub fn send(&self, worker_id: Uuid, msg: ServerMsg) -> bool {
        self.workers
            .lock()
            .unwrap()
            .get(&worker_id)
            .map(|(conn, tx)| {
                if let ServerMsg::Run { session_id, .. } = &msg {
                    self.sent_on.lock().unwrap().insert(*session_id, *conn);
                }
                tx.send(msg).is_ok()
            })
            .unwrap_or(false)
    }

    pub fn emit(&self, e: UiEvent) {
        let _ = self.events.send(e);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<UiEvent> {
        self.events.subscribe()
    }

    pub fn expect_files(&self, request_id: Uuid) -> oneshot::Receiver<crate::protocol::WorkerMsg> {
        let (tx, rx) = oneshot::channel();
        self.files.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_files(&self, request_id: Uuid, m: crate::protocol::WorkerMsg) {
        if let Some(tx) = self.files.lock().unwrap().remove(&request_id) {
            let _ = tx.send(m);
        }
    }

    pub fn expect_speech(&self, request_id: Uuid) -> oneshot::Receiver<Result<String, String>> {
        let (tx, rx) = oneshot::channel();
        self.speech.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_speech(&self, request_id: Uuid, r: Result<String, String>) {
        if let Some(tx) = self.speech.lock().unwrap().remove(&request_id) {
            let _ = tx.send(r);
        }
    }

    /// Forgets a request nobody waits for any more (it timed out).
    pub fn forget_speech(&self, request_id: Uuid) {
        self.speech.lock().unwrap().remove(&request_id);
    }

    pub fn expect_comment(&self, request_id: Uuid) -> oneshot::Receiver<Result<(), String>> {
        let (tx, rx) = oneshot::channel();
        self.comments.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_comment(&self, request_id: Uuid, r: Result<(), String>) {
        if let Some(tx) = self.comments.lock().unwrap().remove(&request_id) {
            let _ = tx.send(r);
        }
    }

    pub fn expect_issues(&self, request_id: Uuid) -> oneshot::Receiver<IssuesAnswer> {
        let (tx, rx) = oneshot::channel();
        self.issues.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_issues(&self, request_id: Uuid, r: IssuesAnswer) {
        if let Some(tx) = self.issues.lock().unwrap().remove(&request_id) {
            let _ = tx.send(r);
        }
    }

    pub fn expect_new_issue(&self, request_id: Uuid) -> oneshot::Receiver<NewIssueAnswer> {
        let (tx, rx) = oneshot::channel();
        self.new_issues.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_new_issue(&self, request_id: Uuid, r: NewIssueAnswer) {
        if let Some(tx) = self.new_issues.lock().unwrap().remove(&request_id) {
            let _ = tx.send(r);
        }
    }

    pub fn expect_link(&self, request_id: Uuid) -> oneshot::Receiver<Result<String, String>> {
        let (tx, rx) = oneshot::channel();
        self.links.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_link(&self, request_id: Uuid, r: Result<String, String>) {
        if let Some(tx) = self.links.lock().unwrap().remove(&request_id) {
            let _ = tx.send(r);
        }
    }

    pub fn expect_repo(&self, request_id: Uuid) -> oneshot::Receiver<crate::protocol::RepoInfo> {
        let (tx, rx) = oneshot::channel();
        self.repos.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_repo(&self, request_id: Uuid, info: crate::protocol::RepoInfo) {
        if let Some(tx) = self.repos.lock().unwrap().remove(&request_id) {
            let _ = tx.send(info);
        }
    }

    pub fn expect_branch(&self, request_id: Uuid) -> oneshot::Receiver<crate::protocol::BranchOutcome> {
        let (tx, rx) = oneshot::channel();
        self.branches.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_branch(&self, request_id: Uuid, outcome: crate::protocol::BranchOutcome) {
        if let Some(tx) = self.branches.lock().unwrap().remove(&request_id) {
            let _ = tx.send(outcome);
        }
    }

    pub fn expect_agent_files(&self, request_id: Uuid) -> oneshot::Receiver<crate::import::AgentFiles> {
        let (tx, rx) = oneshot::channel();
        self.agent_files.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_agent_files(&self, request_id: Uuid, found: crate::import::AgentFiles) {
        if let Some(tx) = self.agent_files.lock().unwrap().remove(&request_id) {
            let _ = tx.send(found);
        }
    }

    pub fn expect_dir(&self, request_id: Uuid) -> oneshot::Receiver<crate::protocol::DirListing> {
        let (tx, rx) = oneshot::channel();
        self.dirs.lock().unwrap().insert(request_id, tx);
        rx
    }

    pub fn deliver_dir(&self, request_id: Uuid, listing: crate::protocol::DirListing) {
        if let Some(tx) = self.dirs.lock().unwrap().remove(&request_id) {
            let _ = tx.send(listing);
        }
    }

    pub fn expect_diff(&self, request_id: Uuid) -> oneshot::Receiver<DiffReply> {
        let (tx, rx) = oneshot::channel();
        self.diffs.lock().unwrap().insert(request_id, tx);
        rx
    }

    /// Claims asking a task's reviewer, so two calls at once (a reviewer picked while the task's turn is
    /// still settling) don't start two reviews. False when another call is at it: that one is told.
    pub fn begin_review(&self, task: Uuid) -> bool {
        let mut r = self.reviews.lock().unwrap();
        match r.get_mut(&task) {
            Some(again) => {
                *again = true;
                false
            }
            None => {
                r.insert(task, false);
                true
            }
        }
    }

    /// Done asking a task's reviewer. True (the claim kept) when it asked nobody and another call came
    /// meanwhile: that call may have come for what this one didn't see yet (the reviewer just picked), so look again.
    pub fn end_review(&self, task: Uuid, asked: bool) -> bool {
        let mut r = self.reviews.lock().unwrap();
        if !asked && r.get(&task) == Some(&true) {
            r.insert(task, false);
            return true;
        }
        r.remove(&task);
        false
    }

    /// Drops a files (or repository status) request nobody answered.
    pub fn forget_files(&self, request_id: Uuid) {
        self.files.lock().unwrap().remove(&request_id);
    }

    /// No answer is coming (timed out): forget the request.
    pub fn forget_diff(&self, request_id: Uuid) {
        self.diffs.lock().unwrap().remove(&request_id);
    }

    pub fn deliver_diff(&self, request_id: Uuid, reply: DiffReply) {
        if let Some(tx) = self.diffs.lock().unwrap().remove(&request_id) {
            let _ = tx.send(reply);
        }
    }

    pub fn append_live(&self, session_id: Uuid, text: &str) {
        self.live
            .lock()
            .unwrap()
            .entry(session_id)
            .or_default()
            .push_str(text);
    }

    /// Takes the streamed text (to save it).
    pub fn take_live(&self, session_id: Uuid) -> String {
        self.live
            .lock()
            .unwrap()
            .remove(&session_id)
            .unwrap_or_default()
    }

    pub fn peek_live(&self, session_id: Uuid) -> String {
        self.live
            .lock()
            .unwrap()
            .get(&session_id)
            .cloned()
            .unwrap_or_default()
    }
}
