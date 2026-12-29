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
    /// The commands and apps running for a chat changed.
    Apps { session_id: Uuid, apps: Vec<crate::protocol::RunningApp> },
    /// Something a person should know (only their browsers get it).
    Notification { user_id: Uuid, notification: Value },
    /// A person pinned or archived a chat: their own business, so only their browsers get it.
    Mark { user_id: Uuid, session_id: Uuid, pinned: bool, archived: bool },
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
    /// What runs for each chat, and on which worker.
    apps: Mutex<HashMap<Uuid, (Uuid, Vec<crate::protocol::RunningApp>)>>,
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
    /// What each connected worker runs (from its Hello), and the update it was last told of.
    builds: Mutex<HashMap<Uuid, Build>>,
    /// Workers restarting for an update: what was sent to them meanwhile, handed over when they are back.
    held: Mutex<HashMap<Uuid, Held>>,
}

/// A worker's program: its platform and SHA-256, and the build it was told to update to.
#[derive(Clone, Default)]
struct Build {
    platform: String,
    sha256: String,
    offered: Option<String>,
}

struct Held {
    since: std::time::Instant,
    msgs: Vec<ServerMsg>,
}

impl Held {
    /// A worker that isn't back within the reconnect grace (a minute at least) isn't coming back soon: its
    /// turns end as for any lost worker (`routes::workers::await_return`).
    fn fresh(&self) -> bool {
        self.since.elapsed() < crate::protocol::reconnect_grace().max(std::time::Duration::from_secs(60))
    }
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
            apps: Mutex::default(),
            live: Mutex::default(),
            session_workers: Mutex::default(),
            logins: Default::default(),
            tickets: Mutex::default(),
            sent_on: Mutex::default(),
            turnstile: Mutex::default(),
            scheduling: Default::default(),
            reviews: Mutex::default(),
            builds: Mutex::default(),
            held: Mutex::default(),
        }
    }
}

impl Hub {
    /// Registers a connection (replacing an older one of the same worker) and returns its number.
    pub fn connect(&self, worker_id: Uuid, tx: mpsc::UnboundedSender<ServerMsg>) -> u64 {
        let conn = self.next_conn.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        self.last_conn.lock().unwrap().insert(worker_id, conn);
        // Back from a restart: what was held for it goes first, on this connection.
        let held = self.held.lock().unwrap().remove(&worker_id);
        if let Some(h) = held.filter(Held::fresh) {
            for m in h.msgs {
                if let ServerMsg::Run { session_id, .. } = &m {
                    self.sent_on.lock().unwrap().insert(*session_id, conn);
                }
                let _ = tx.send(m);
            }
        }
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
        self.forget_apps(worker_id);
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
        self.held.lock().unwrap().remove(&worker_id);
        if self.workers.lock().unwrap().remove(&worker_id).is_some() {
            self.emit(UiEvent::Worker {
                worker_id,
                online: false,
            });
        }
    }

    /// Connected workers, and those restarting for an update (what is sent to them waits for them).
    pub fn online(&self) -> Vec<Uuid> {
        let mut v: Vec<Uuid> = self.workers.lock().unwrap().keys().copied().collect();
        v.extend(self.held.lock().unwrap().iter().filter(|(_, h)| h.fresh()).map(|(id, _)| *id));
        v.sort();
        v.dedup();
        v
    }

    /// Connected, or restarting for an update (and so back in a moment).
    pub fn is_online(&self, worker_id: Uuid) -> bool {
        self.holding(worker_id) || self.workers.lock().unwrap().get(&worker_id).is_some_and(|(_, tx)| !tx.is_closed())
    }

    /// Sends to a worker; false when it is not connected. While it restarts for an update, the message waits
    /// for it.
    pub fn send(&self, worker_id: Uuid, msg: ServerMsg) -> bool {
        {
            let mut held = self.held.lock().unwrap();
            match held.get_mut(&worker_id) {
                Some(h) if h.fresh() => {
                    if let ServerMsg::Run { session_id, .. } = &msg {
                        self.sent_on.lock().unwrap().remove(session_id);
                    }
                    h.msgs.push(msg);
                    return true;
                }
                Some(_) => {
                    held.remove(&worker_id);
                }
                None => {}
            }
        }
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

    /// The worker restarts for an update now: what is sent to it from here waits until it is back.
    pub fn hold(&self, worker_id: Uuid) {
        self.held.lock().unwrap().entry(worker_id).or_insert_with(|| Held { since: std::time::Instant::now(), msgs: Vec::new() });
        self.emit(UiEvent::Worker { worker_id, online: true });
    }

    /// The worker doesn't restart after all: what was held goes to it now.
    pub fn release(&self, worker_id: Uuid) {
        let Some(h) = self.held.lock().unwrap().remove(&worker_id) else { return };
        for m in h.msgs {
            self.send(worker_id, m);
        }
        self.emit(UiEvent::Worker { worker_id, online: self.is_online(worker_id) });
    }

    /// Restarting for an update, and not away for too long yet.
    pub fn holding(&self, worker_id: Uuid) -> bool {
        self.held.lock().unwrap().get(&worker_id).is_some_and(Held::fresh)
    }

    /// What a worker said it runs when it connected: its platform and its program's SHA-256.
    pub fn set_build(&self, worker_id: Uuid, platform: &str, sha256: &str) {
        self.builds.lock().unwrap().insert(worker_id, Build { platform: platform.into(), sha256: sha256.into(), offered: None });
    }

    /// `(platform, sha256)` of the program the worker runs, when it said.
    pub fn build_of(&self, worker_id: Uuid) -> Option<(String, String)> {
        self.builds.lock().unwrap().get(&worker_id).map(|b| (b.platform.clone(), b.sha256.clone()))
    }

    /// Notes that the worker is told to update to `sha256`. False when it was told already.
    pub fn offer(&self, worker_id: Uuid, sha256: &str) -> bool {
        let mut b = self.builds.lock().unwrap();
        let Some(b) = b.get_mut(&worker_id) else { return false };
        if b.offered.as_deref() == Some(sha256) {
            return false;
        }
        b.offered = Some(sha256.into());
        true
    }

    /// Where a worker's update stands, for its owner: `updating` while it restarts, `ready` once it was told
    /// of a newer build (it installs between turns), else nothing.
    pub fn update_state(&self, worker_id: Uuid) -> Option<&'static str> {
        if self.holding(worker_id) {
            return Some("updating");
        }
        let b = self.builds.lock().unwrap();
        let b = b.get(&worker_id)?;
        b.offered.as_ref().filter(|o| **o != b.sha256).map(|_| "ready")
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
    /// meanwhile: that call may have come for what this one didn't see yet (the reviewer just picked, room on the
    /// machine), so look again.
    pub fn end_review(&self, task: Uuid, asked: bool) -> bool {
        let mut r = self.reviews.lock().unwrap();
        if !asked && r.get(&task) == Some(&true) {
            r.insert(task, false);
            return true;
        }
        r.remove(&task);
        false
    }

    pub fn apps_of(&self, session: Uuid) -> Vec<crate::protocol::RunningApp> {
        self.apps.lock().unwrap().get(&session).map(|(_, a)| a.clone()).unwrap_or_default()
    }

    pub fn set_apps(&self, worker: Uuid, session: Uuid, apps: Vec<crate::protocol::RunningApp>) {
        let mut all = self.apps.lock().unwrap();
        if apps.is_empty() {
            all.remove(&session);
        } else {
            all.insert(session, (worker, apps));
        }
    }

    /// Nothing is known to run on this worker any more: it is gone, or about to say what does.
    pub fn forget_apps(&self, worker: Uuid) {
        let gone: Vec<Uuid> = {
            let mut all = self.apps.lock().unwrap();
            let gone = all.iter().filter(|(_, (w, _))| *w == worker).map(|(s, _)| *s).collect::<Vec<_>>();
            gone.iter().for_each(|s| drop(all.remove(s)));
            gone
        };
        for session_id in gone {
            self.emit(UiEvent::Apps { session_id, apps: vec![] });
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn stop(session_id: Uuid) -> ServerMsg {
        ServerMsg::Stop { session_id, turn: 1 }
    }

    fn got(rx: &mut mpsc::UnboundedReceiver<ServerMsg>) -> Vec<Uuid> {
        std::iter::from_fn(|| rx.try_recv().ok()).filter_map(|m| if let ServerMsg::Stop { session_id, .. } = m { Some(session_id) } else { None }).collect()
    }

    #[test]
    fn a_restarting_worker_gets_what_was_held_when_it_is_back() {
        let hub = Hub::default();
        let w = Uuid::new_v4();
        let (tx, mut old) = mpsc::unbounded_channel();
        let first = hub.connect(w, tx);
        hub.hold(w);
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        assert!(hub.send(w, stop(a)) && hub.send(w, stop(b)), "taken, to be handed over");
        assert!(got(&mut old).is_empty());
        assert!(hub.disconnect(w, first));
        assert!(hub.is_online(w), "back in a moment");
        assert_eq!(hub.online(), [w], "chats and tasks may still be placed on it");
        assert_eq!(hub.update_state(w), Some("updating"));
        let (tx, mut new) = mpsc::unbounded_channel();
        hub.connect(w, tx);
        assert_eq!(got(&mut new), [a, b], "in order, on the new connection");
        assert!(!hub.holding(w));
        assert!(hub.send(w, stop(a)));
        assert_eq!(got(&mut new), [a]);
    }

    #[test]
    fn a_worker_that_does_not_restart_after_all_gets_what_was_held_at_once() {
        let hub = Hub::default();
        let w = Uuid::new_v4();
        let (tx, mut rx) = mpsc::unbounded_channel();
        hub.connect(w, tx);
        hub.hold(w);
        let a = Uuid::new_v4();
        hub.send(w, stop(a));
        hub.release(w);
        assert_eq!(got(&mut rx), [a]);
        assert_eq!(hub.update_state(w), None);
        // A revoked worker's held messages go with it.
        hub.hold(w);
        hub.send(w, stop(a));
        hub.kick(w);
        assert!(!hub.is_online(w));
    }

    #[test]
    fn a_build_is_offered_once() {
        let hub = Hub::default();
        let w = Uuid::new_v4();
        assert!(!hub.offer(w, "new"), "nothing known of it yet");
        hub.set_build(w, "Linux-x86_64", "old");
        assert_eq!(hub.update_state(w), None);
        assert!(hub.offer(w, "new"));
        assert!(!hub.offer(w, "new"));
        assert_eq!(hub.update_state(w), Some("ready"));
        assert!(hub.offer(w, "newer"), "a later build is offered again");
        // Back on it: nothing left to do, and it may be offered the next one.
        hub.set_build(w, "Linux-x86_64", "newer");
        assert_eq!(hub.update_state(w), None);
        assert_eq!(hub.build_of(w), Some(("Linux-x86_64".into(), "newer".into())));
    }
}
