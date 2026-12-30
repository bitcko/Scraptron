// SPDX-License-Identifier: Apache-2.0
//! Messages between the server and a worker (WebSocket text frames, JSON `{"type": ...}`),
//! and the events the server streams to the browser.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// What a session runs as.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentSpec {
    pub name: String,
    #[serde(default)]
    pub display_name: String,
    pub provider: String,
    pub instructions: String,
    pub model: String,
    pub permission_mode: String,
    /// `agent`, or `manager` (the CEO Manager: runs with the Scraptron tools only).
    #[serde(default = "default_kind")]
    pub kind: String,
    /// Lets the manager's tools call the server. Empty for other agents.
    #[serde(default)]
    pub pm_token: String,
    /// May commit, pull, merge, push and use the GitHub CLI without asking.
    #[serde(default)]
    pub git_access: bool,
    /// Runs on this machine's model server (`ollama`, `lmstudio`) with `model`, instead of the tool's
    /// own account. Empty: the usual way.
    #[serde(default)]
    pub local: String,
    /// One of this machine's extra accounts for the tool (`worker/accounts.rs`), the one the chat's project
    /// picked. `None`: the tool's usual login.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<Uuid>,
    /// The person's own MCP servers for this chat (`routes::mcp_servers`), with their secrets; Scraptron's own
    /// server isn't among them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mcp: Vec<McpServerSpec>,
    /// The person's own skills for this chat (`routes::skills`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skills: Vec<SkillSpec>,
    /// Its own commands may use this Mac's iOS Simulators (the worker's owner allowed it: `worker/guard.rs`
    /// says why it is asked).
    #[serde(default)]
    pub simulators: bool,
    /// Its person is someone the machine is shared with: its commands reach none of the phones there.
    #[serde(default)]
    pub guest: bool,
}

/// One skill as its folder: `SKILL.md` and the files beside it, by path.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SkillSpec {
    pub name: String,
    pub files: std::collections::BTreeMap<String, String>,
}

/// One MCP server an agent gets, as each tool's config needs it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct McpServerSpec {
    pub name: String,
    /// `stdio` or `http`.
    pub transport: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub url: String,
    /// Environment variables (stdio) or headers (http), secrets included.
    #[serde(default)]
    pub env: std::collections::BTreeMap<String, String>,
}

/// A folder on a worker.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DirListing {
    /// The folder, with `~` for home.
    pub path: String,
    pub parent: Option<String>,
    /// The folder itself is a git repository.
    pub git: bool,
    pub entries: Vec<DirEntry>,
    /// More entries than were sent.
    pub truncated: bool,
    pub error: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DirEntry {
    pub name: String,
    pub dir: bool,
    /// A folder with `.git` in it.
    pub git: bool,
}

/// A GitHub issue, as the import needs it.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Issue {
    pub number: u64,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub milestone: String,
    #[serde(default)]
    pub assignees: Vec<String>,
}

/// Which issues to list: `open` (default), `closed` or `all`, and optionally one label, milestone or assignee.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct IssueFilter {
    pub state: String,
    pub label: String,
    pub milestone: String,
    pub assignee: String,
}

/// What to do with a chat's branch: merge it into the project's base branch, or open a pull request.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BranchAction {
    Merge,
    PullRequest { title: String, body: String },
    /// Commit everything in the chat's worktree on its branch, as the person who asked (`name`, `email`).
    Commit { message: String, name: String, email: String },
    /// A project without git: put the folder back as it was before the chat's last turn (`base`, the snapshot
    /// taken then).
    UndoTurn { base: String },
}

/// How a `BranchAction` went.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BranchOutcome {
    pub ok: bool,
    /// It failed because the branch conflicts with the base branch.
    #[serde(default)]
    pub conflict: bool,
    /// What happened (or why not), for people.
    #[serde(default)]
    pub message: String,
    /// The pull request's address.
    #[serde(default)]
    pub url: String,
    /// The chat's worktree was removed after the merge.
    #[serde(default)]
    pub cleaned: bool,
}

/// What a worker found for a project's repository.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RepoInfo {
    /// It exists and git can read it from this worker.
    pub ok: bool,
    /// Why not, written for people.
    #[serde(default)]
    pub error: String,
    /// A folder on that machine (not a URL).
    #[serde(default)]
    pub local: bool,
    /// The project's branch exists there.
    #[serde(default)]
    pub branch_found: bool,
    #[serde(default)]
    pub default_branch: String,
    /// For a local folder: where its `origin` points (empty: local only, not linked to a remote).
    #[serde(default)]
    pub remote_url: String,
    /// `owner/repo` when the remote is on GitHub.
    #[serde(default)]
    pub github: String,
    /// The GitHub CLI is installed and signed in on that worker.
    #[serde(default)]
    pub gh_ready: bool,
    /// For a local-only folder with `gh` signed in: the GitHub account and its organizations
    /// (where a new repository can be created).
    #[serde(default)]
    pub gh_user: String,
    #[serde(default)]
    pub gh_orgs: Vec<String>,
}

fn default_kind() -> String {
    "agent".into()
}

/// Where a session works: the project's repository; the worker makes a worktree of it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct WorkspaceSpec {
    /// Folder name under the worker's workspaces root.
    pub slug: String,
    pub repo_url: String,
    pub branch: String,
    /// `git` (empty from an older server): a clone and a worktree per chat. `folder`: agents work right in
    /// `folder`, without git. `scratch`: the same in a folder the worker makes for the project.
    #[serde(default)]
    pub kind: String,
    /// The folder of a `folder` project, on the worker that runs it.
    #[serde(default)]
    pub folder: String,
    /// A `git` project whose repository is a folder: chats' worktrees go in `<that folder>/.claude/worktrees/`,
    /// on branches of its own repository, instead of in a clone under the workspaces folder.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub worktrees_in_folder: bool,
    /// A task's chat: the branches of the tasks it waits for, whose work may not be in `branch` yet. A new
    /// worktree merges them in, so the task builds on that work (`git::build_on`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub builds_on: Vec<BuildOn>,
}

/// An earlier task's work for a new task's worktree: its branch, and its chat's worktree on the same machine,
/// whose uncommitted changes count too (Codex can't commit from its sandbox).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct BuildOn {
    pub branch: String,
    #[serde(default)]
    pub worktree: String,
}

impl WorkspaceSpec {
    pub fn is_git(&self) -> bool {
        self.kind.is_empty() || self.kind == "git"
    }
}

/// How often each side pings; a connection silent for three of these is treated as gone. Proxies
/// (ALB, Cloudflare, Caddy) close idle sockets, and a sleeping Mac must show as offline.
/// `SCRAPTRON_HEARTBEAT_SECS` changes it (tests).
pub fn heartbeat() -> std::time::Duration {
    let secs = std::env::var("SCRAPTRON_HEARTBEAT_SECS").ok().and_then(|v| v.parse().ok()).filter(|v| *v > 0).unwrap_or(20);
    std::time::Duration::from_secs(secs)
}

/// How long a worker that lost its connection may come back before its turns are given up: the server
/// ends them, and the worker stops its agents, which nobody could watch or stop meanwhile.
/// `SCRAPTRON_RECONNECT_GRACE_SECS` changes it.
pub fn reconnect_grace() -> std::time::Duration {
    let secs = std::env::var("SCRAPTRON_RECONNECT_GRACE_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(120);
    std::time::Duration::from_secs(secs)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
    Welcome {
        worker_id: Uuid,
        /// The server confirms messages (`Ack`), so the worker may send them as `Seq`.
        #[serde(default)]
        acks: bool,
        /// Close an agent's process after this many idle minutes (0: never). `None`: an older server.
        #[serde(default)]
        idle_minutes: Option<u32>,
    },
    /// Show a notification on this machine (the person's own, with notifications on). Older workers ignore it.
    Notify {
        title: String,
        body: String,
    },
    /// The worker's settings changed in the app.
    Settings {
        /// Close an agent's process after this many idle minutes (0: never).
        idle_minutes: u32,
    },
    /// Send a prompt. The worker starts (new), resumes (process gone) or reuses the session's process.
    Run {
        session_id: Uuid,
        prompt: String,
        /// Boxed: it is far larger than every other message.
        agent: Box<AgentSpec>,
        workspace: WorkspaceSpec,
        /// Set once the worktree exists; empty for a new session.
        worktree: String,
        /// No conversation to resume yet.
        new: bool,
        #[serde(default)]
        turn: i64,
        /// Files the person attached to this message: fetch each (`GET /api/worker/uploads/{id}`) into the
        /// working folder before the agent gets the prompt.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        uploads: Vec<UploadRef>,
    },
    Stop {
        session_id: Uuid,
        /// The turn it is about; the answer names it too. 0: whichever there is.
        #[serde(default)]
        turn: i64,
    },
    GetDiff {
        request_id: Uuid,
        session_id: Uuid,
        worktree: String,
        base_commit: String,
        /// Set for a project without git: the changes come from the folder's snapshots.
        #[serde(default)]
        workspace: Option<WorkspaceSpec>,
    },
    /// Check a repository from this worker (exists, branch, remote, GitHub CLI).
    CheckRepo {
        request_id: Uuid,
        repo_url: String,
        branch: String,
    },
    /// Read this machine's agent files (`tool`: "claude" for `~/.claude/agents`, "codex" for
    /// `~/.codex/agents`), for importing them as its person's agents.
    ReadAgents {
        request_id: Uuid,
        tool: String,
    },
    /// Merge a chat's branch, or open a pull request for it (`worktree` and `branch` are the chat's).
    Branch {
        request_id: Uuid,
        session_id: Uuid,
        worktree: String,
        branch: String,
        workspace: WorkspaceSpec,
        action: BranchAction,
    },
    /// List a folder on this worker (for picking a project's folder in the app).
    ListDir {
        request_id: Uuid,
        path: String,
        #[serde(default)]
        hidden: bool,
    },
    /// Create a GitHub repository for a local folder and push it (`gh repo create --source --push`).
    LinkRepo {
        request_id: Uuid,
        folder: String,
        owner: String,
        name: String,
        private: bool,
    },
    /// List a project's GitHub issues with `gh` on this worker (its own sign-in).
    ListIssues {
        request_id: Uuid,
        /// The project's repository: a GitHub URL, or a local folder whose `origin` is on GitHub.
        repo_url: String,
        filter: IssueFilter,
    },
    /// List a folder of a project's files, or read one file (`read`), for its Files tab.
    ProjectFiles {
        request_id: Uuid,
        workspace: WorkspaceSpec,
        /// Relative to the project's folder.
        path: String,
        read: bool,
    },
    /// Where a project's repository stands on this worker (branch, changes, commits, pull requests), for
    /// the manager's `get_repo_status`. Read-only.
    RepoStatus {
        request_id: Uuid,
        workspace: WorkspaceSpec,
    },
    /// Comment on a GitHub issue with `gh` on this worker (`repo` is `owner/name`).
    CommentIssue {
        request_id: Uuid,
        repo: String,
        number: u64,
        body: String,
    },
    /// Open a GitHub issue with `gh` on this worker (its own sign-in), on the project's repository.
    CreateIssue {
        request_id: Uuid,
        /// The project's repository: a GitHub URL, or a local folder whose `origin` is on GitHub.
        repo_url: String,
        title: String,
        #[serde(default)]
        body: String,
        #[serde(default)]
        labels: Vec<String>,
    },
    /// Turn a person's recording (a WAV file, base64) into text with this machine's speech-to-text.
    Transcribe {
        request_id: Uuid,
        audio: String,
        /// Two lowercase letters, or empty: find out.
        #[serde(default)]
        language: String,
    },
    /// Everything up to this `Seq` number arrived.
    Ack {
        n: u64,
    },
    /// An agent's tool call for its machine. `cwd`: the chat's folder.
    Machine {
        request_id: Uuid,
        session_id: Uuid,
        cwd: String,
        ask: MachineAsk,
        /// Its commands may commit, and use the person's git and GitHub sign-ins (`AgentSpec::git_access`).
        #[serde(default)]
        git: bool,
        /// See `AgentSpec::simulators`.
        #[serde(default)]
        simulators: bool,
        /// See `AgentSpec::guest`.
        #[serde(default)]
        guest: bool,
    },
    /// A person ends one app of a chat.
    StopApp {
        session_id: Uuid,
        id: String,
    },
    /// Ends all that runs for these chats (deleted, or no longer allowed here).
    MachineEnd {
        session_ids: Vec<Uuid>,
    },
    /// Chats nobody has used for a while: remove their worktrees where nothing would be lost.
    CleanWorktrees {
        items: Vec<CleanItem>,
    },
    /// Chats whose task is finished: delete the build folders in their worktrees. Only to workers that say
    /// `CLEAN_BUILDS`.
    CleanBuilds {
        items: Vec<CleanItem>,
    },
    /// The server has a different `scraptron` for this worker's platform: update between turns (download
    /// `/download/scraptron?platform=…`, check this hash, replace yourself, restart). Sent when the worker
    /// connects, and to connected workers when a new build appears in the server's worker-binaries folder.
    Update {
        sha256: String,
    },
    /// Start the tool's own sign-in for an extra account in its own folder (`worker/accounts.rs`). Gemini CLI
    /// takes an API key instead, saved in that folder.
    AccountLogin {
        account: Uuid,
        tool: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        api_key: Option<Secret>,
    },
    /// The code the person pasted, for a waiting Claude Code or Antigravity CLI sign-in.
    AccountCode {
        account: Uuid,
        code: Secret,
    },
    /// Sign the account out; with `remove`, delete its folder too.
    AccountLogout {
        account: Uuid,
        tool: String,
        #[serde(default)]
        remove: bool,
    },
}

/// A code or a key on its way to a worker: sent as it is, never shown in logs.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(…)")
    }
}

/// A file attached to a message, as the worker fetches and places it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UploadRef {
    pub id: Uuid,
    /// Where it goes, relative to the chat's working folder: `.scraptron/uploads/<8 of id>/<name>`.
    pub path: String,
    pub size: u64,
    /// SHA-256, hex.
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanItem {
    pub session_id: Uuid,
    pub worktree: String,
    /// The project's branch: what is merged there is safe.
    pub branch: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tools {
    /// The version of each agent tool by its id (`claude`, `codex`): `None` when it isn't installed. Flattened,
    /// so the message looks as it did when they were fields, and workers of either age understand each other.
    #[serde(flatten)]
    pub agents: std::collections::BTreeMap<String, Option<String>>,
    pub git: Option<String>,
    /// Models on this machine's Ollama or LM Studio that can use tools.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local: Vec<LocalModel>,
    /// The models each installed tool offers on this machine, by tool id, for the model pickers.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub models: std::collections::BTreeMap<String, Vec<String>>,
    /// Speech to text on this machine (whisper.cpp or Whisper), for people's voice in chats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speech: Option<SpeechTool>,
    /// What it has for building and trying apps (`worker/machine/detect.rs`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dev: Vec<DevTool>,
}

/// A worker's speech-to-text program, as people see it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpeechTool {
    /// `whisper.cpp` or `whisper`.
    pub engine: String,
    /// The model it uses (a file name for whisper.cpp).
    #[serde(default)]
    pub model: String,
}

/// Nothing installed, with every agent tool named (as `null`): the server tells about a missing tool once, by
/// remembering which were already `null`.
impl Default for Tools {
    fn default() -> Self {
        Tools { agents: crate::tools::Tool::ALL.iter().map(|t| (t.id().to_string(), None)).collect(), git: None, local: Vec::new(), models: Default::default(), speech: None, dev: Vec::new() }
    }
}

impl Tools {
    /// The installed version of `tool`, if it is installed.
    pub fn version(&self, tool: crate::tools::Tool) -> Option<&str> {
        self.agents.get(tool.id()).and_then(|v| v.as_deref())
    }

    /// The same, with `tool` at `version`.
    pub fn with(mut self, tool: crate::tools::Tool, version: impl Into<String>) -> Self {
        self.agents.insert(tool.id().into(), Some(version.into()));
        self
    }
}

/// A model a local model server on the worker has, as agents name it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalModel {
    /// `ollama` or `lmstudio`.
    pub provider: String,
    pub name: String,
}

/// In `Hello.can`: a Codex chat goes on with the model it is given, not the one it started on.
pub const CHANGE_MODEL: &str = "change_model";
/// The worker runs commands, a browser and phones for its agents (`ServerMsg::Machine`).
pub const MACHINE: &str = "machine";
/// The worker deletes the build folders of finished tasks (`ServerMsg::CleanBuilds`).
pub const CLEAN_BUILDS: &str = "clean_builds";

/// What an agent asks of the machine its chat runs on (`worker/machine`). The server has checked that it may.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tool", rename_all = "snake_case", deny_unknown_fields)]
pub enum MachineAsk {
    Run { command: String },
    ListRunning {},
    ReadOutput { id: String, #[serde(default)] lines: Option<usize> },
    StopRunning { id: String },
    BrowserOpen { url: String, #[serde(default)] width: Option<u32>, #[serde(default)] height: Option<u32> },
    BrowserScreenshot { #[serde(default)] full_page: bool },
    BrowserRead {},
    BrowserClick { #[serde(default, rename = "ref")] element: Option<u32>, #[serde(default)] text: Option<String>, #[serde(default)] x: Option<f64>, #[serde(default)] y: Option<f64> },
    BrowserType { text: String, #[serde(default, rename = "ref")] element: Option<u32>, #[serde(default)] enter: bool },
    BrowserConsole {},
    PhoneList {},
    PhoneStart { device: String },
    PhoneInstall { path: String, #[serde(default)] device: Option<String> },
    PhoneOpen { target: String, #[serde(default)] device: Option<String> },
    PhoneScreenshot { #[serde(default)] device: Option<String> },
    PhoneReadScreen { #[serde(default)] device: Option<String> },
    PhoneTap { x: f64, y: f64, #[serde(default)] device: Option<String> },
    PhoneType { text: String, #[serde(default)] device: Option<String> },
    PhoneSwipe { x: f64, y: f64, to_x: f64, to_y: f64, #[serde(default)] device: Option<String> },
    PhoneStop { #[serde(default)] device: Option<String> },
}

impl MachineAsk {
    /// The least permission mode it needs: looking at what runs, any; a browser or a phone, like a person's MCP
    /// servers, Accept edits; a command of the agent's own, Auto.
    pub fn needs(&self) -> &'static str {
        match self {
            // An app the agent installs is code of its own that runs.
            MachineAsk::Run { .. } | MachineAsk::PhoneInstall { .. } => "auto",
            MachineAsk::ListRunning {} | MachineAsk::ReadOutput { .. } | MachineAsk::StopRunning { .. } | MachineAsk::PhoneList {} => "manual",
            _ => "acceptEdits",
        }
    }
}

/// A command or app that runs for a chat, as its people see it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RunningApp {
    pub id: String,
    pub command: String,
    /// Where it answers, once it does.
    #[serde(default)]
    pub url: String,
    /// On the machine the server runs on, where a browser there can open it (the server fills it in).
    #[serde(default)]
    pub here: bool,
}

/// A picture as base64.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    /// `image/jpeg` or `image/png`.
    pub mime: String,
    pub data: String,
}

/// What a machine has for building and trying apps, for the Workers page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DevTool {
    pub id: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkerMsg {
    /// What is installed changed since the last look (someone installed Claude Code, say). Checked every
    /// minute, so a missing tool shows up as installed without restarting the worker.
    Tools {
        tools: Tools,
    },
    /// A numbered message, sent again on the next connection until the server confirms it.
    Seq {
        n: u64,
        msg: Box<WorkerMsg>,
    },
    Hello {
        name: String,
        hostname: String,
        os: String,
        version: String,
        tools: Tools,
        /// `uname -s`-`uname -m`, e.g. Darwin-arm64.
        #[serde(default)]
        platform: String,
        /// SHA-256 of the running `scraptron` binary.
        #[serde(default)]
        binary_sha256: String,
        /// This worker process. `None`: an older worker, whose agents end with its connection.
        #[serde(default)]
        run: Option<Uuid>,
        /// Sessions in a turn, or with something not confirmed yet.
        #[serde(default)]
        busy: Vec<Uuid>,
        /// The turns it works on, or has an unconfirmed end of. `None`: an older worker.
        #[serde(default)]
        turns: Option<Vec<(Uuid, i64)>>,
        /// What its program can do that an older one can't (every version so far calls itself 0.1.0).
        #[serde(default)]
        can: Vec<String>,
    },
    Status {
        session_id: Uuid,
        /// `starting` | `running` | `idle` | `stopped` | `failed`
        status: String,
        #[serde(default)]
        error: String,
        #[serde(default)]
        branch: String,
        #[serde(default)]
        worktree: String,
        #[serde(default)]
        base_commit: String,
        /// The turn it is about. 0: not known (an older worker, or no turn at all).
        #[serde(default)]
        turn: i64,
    },
    Event {
        session_id: Uuid,
        event: SessionEvent,
    },
    RepoInfo {
        request_id: Uuid,
        info: RepoInfo,
    },
    /// A worktree from `CleanWorktrees` is gone.
    Cleaned {
        session_id: Uuid,
    },
    /// The build folders from `CleanBuilds` were dealt with (there may have been none).
    BuildsCleaned {
        session_id: Uuid,
    },
    /// The session's process was closed for being idle; the next prompt resumes its conversation.
    Asleep {
        session_id: Uuid,
    },
    /// `now`: between turns, this worker restarts for an update (`Update`) as soon as the server has this.
    /// The server holds what it would send meanwhile and hands it to the worker when it is back, so a message
    /// sent during the swap waits instead of failing. `now: false`: a turn came first; the restart waits, and
    /// what was held goes out now.
    Restarting {
        now: bool,
    },
    /// Answer to `Branch`.
    BranchDone {
        request_id: Uuid,
        outcome: BranchOutcome,
    },
    /// Answer to `ReadAgents`.
    AgentFiles {
        request_id: Uuid,
        found: crate::import::AgentFiles,
    },
    /// Answer to `ListDir`.
    Dir {
        request_id: Uuid,
        listing: DirListing,
    },
    /// Answer to `ListIssues`: the repository (`owner/name`) and its issues, or why not.
    Issues {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        repo: String,
        #[serde(default)]
        issues: Vec<Issue>,
        #[serde(default)]
        error: String,
    },
    /// Answer to `ProjectFiles`: a listing or a file, or why not.
    ProjectFiles {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        listing: Option<crate::worker::project_files::FilesListing>,
        #[serde(default)]
        file: Option<crate::worker::project_files::FileContent>,
        #[serde(default)]
        error: String,
    },
    /// Answer to `RepoStatus`.
    RepoStatus {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        status: Option<RepoState>,
        #[serde(default)]
        error: String,
    },
    /// Answer to `Transcribe`.
    Transcribed {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        text: String,
        #[serde(default)]
        error: String,
    },
    /// An account's sign-in is waiting for the person: the link to open, and Codex's device code.
    AccountPrompt {
        account: Uuid,
        url: String,
        #[serde(default)]
        code: String,
    },
    /// How an account stands after a sign-in, a sign-out or a check: signed in (and as whom), or why not.
    /// `removed`: its folder is gone.
    AccountStatus {
        account: Uuid,
        ok: bool,
        #[serde(default)]
        email: String,
        #[serde(default)]
        error: String,
        #[serde(default)]
        removed: bool,
    },
    /// Answer to `Machine`: what the tool found, with a picture when it took one, or why not.
    MachineDone {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        data: serde_json::Value,
        #[serde(default)]
        picture: Option<Picture>,
        #[serde(default)]
        error: String,
    },
    /// What runs for a chat now (said when it changes, and for every chat after a reconnect).
    Apps {
        session_id: Uuid,
        apps: Vec<RunningApp>,
    },
    /// Answer to `CommentIssue`.
    Commented {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        error: String,
    },
    /// Answer to `CreateIssue`: the repository (`owner/name`), the new issue's number and address, or why not.
    IssueCreated {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        repo: String,
        #[serde(default)]
        number: u64,
        #[serde(default)]
        url: String,
        #[serde(default)]
        error: String,
    },
    /// Answer to `LinkRepo`: the new remote URL, or why not.
    Linked {
        request_id: Uuid,
        ok: bool,
        #[serde(default)]
        url: String,
        #[serde(default)]
        error: String,
    },
    Diff {
        request_id: Uuid,
        ok: bool,
        stat: String,
        patch: String,
        error: String,
        /// Where the chat's work stands in git (an older worker doesn't say).
        #[serde(default)]
        work: Option<WorkState>,
    },
}

/// Where a project's repository stands on a worker (`RepoStatus`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RepoState {
    pub branch: String,
    /// Changed and new files not committed (`git status --porcelain`), the first 50.
    pub uncommitted: Vec<String>,
    /// How many there are in all.
    pub uncommitted_count: u32,
    /// The branch it tracks, if any; ahead and behind it as of the last fetch.
    pub upstream: String,
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// The latest commits: `hash  date  author  subject`.
    pub recent_commits: Vec<String>,
    /// Open pull requests (GitHub, through `gh` on that machine): `#n title (branch) url`.
    pub pull_requests: Vec<String>,
    /// Why there are no pull requests listed, when it couldn't look.
    pub pull_requests_note: String,
}

/// Where a chat's work stands in git, so a task that ends with nothing committed or pushed doesn't look done.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkState {
    /// Commits on its branch since it started.
    pub commits: u32,
    /// Changes not committed.
    pub dirty: bool,
    /// Its commits are on a remote. `None`: no commits, or the repository has no remote.
    pub pushed: Option<bool>,
}

impl WorkState {
    /// For the manager's update: what is left to do, in a sentence.
    pub fn note(&self) -> String {
        let commits = match self.commits {
            0 => String::new(),
            1 => "1 commit".to_string(),
            n => format!("{n} commits"),
        };
        match (self.commits, self.dirty, self.pushed) {
            (0, false, _) => "Nothing changed on its branch.".into(),
            (0, true, _) => "Its changes are not committed.".into(),
            (_, dirty, pushed) => {
                let more = if dirty { ", and more changes not committed" } else { "" };
                let push = match pushed {
                    Some(true) => " Pushed.",
                    Some(false) => " Not pushed.",
                    None => "",
                };
                format!("{commits} on its branch{more}.{push}")
            }
        }
    }

    /// Work that would be lost or not seen: changes not committed, or commits not pushed. (Nothing changed at
    /// all is fine for a task like a review.)
    pub fn left_behind(&self) -> bool {
        self.dirty || self.pushed == Some(false)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionEvent {
    /// Streamed assistant text.
    TextDelta { text: String },
    /// The current text block ended.
    TextDone {
        /// The whole block. Empty from an older worker: then it is what was streamed.
        #[serde(default)]
        text: String,
    },
    /// The agent used a tool: a one-line summary, and details for the chat (name, command, file, edits).
    Tool {
        summary: String,
        #[serde(default)]
        detail: Option<serde_json::Value>,
    },
    /// The agent's to-do list: [{content, status: pending|in_progress|completed}].
    Todos { items: serde_json::Value },
    /// The agent asks the person to choose: [{question, header?, multiSelect?, options: [{label, description?}]}].
    Question { questions: serde_json::Value },
    /// The turn finished.
    Result {
        cost_usd: f64,
        is_error: bool,
        text: String,
    },
}

#[cfg(test)]
mod tests {
    use super::WorkState;

    #[test]
    fn says_what_is_left_of_a_chats_work() {
        let w = |commits, dirty, pushed| WorkState { commits, dirty, pushed };
        assert_eq!(w(0, false, None).note(), "Nothing changed on its branch.");
        assert_eq!(w(0, true, None).note(), "Its changes are not committed.");
        assert_eq!(w(1, false, Some(false)).note(), "1 commit on its branch. Not pushed.");
        assert_eq!(w(2, true, Some(true)).note(), "2 commits on its branch, and more changes not committed. Pushed.");
        assert_eq!(w(3, false, None).note(), "3 commits on its branch.");
        assert!(w(0, true, None).left_behind() && w(1, true, Some(true)).left_behind() && w(1, false, Some(false)).left_behind());
        assert!(!w(0, false, None).left_behind() && !w(1, false, Some(true)).left_behind() && !w(1, false, None).left_behind());
    }
}
