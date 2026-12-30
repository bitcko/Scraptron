//! The real worker against the real server, with a stand-in for `claude` and a proxy between them
//! whose connections can be cut. The stand-ins are shell scripts, so these run on macOS and Linux.
#![cfg(unix)]

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use scraptron::protocol::{ServerMsg, WorkerMsg};
use scraptron::state::{AppState, Security};
use sqlx::PgPool;
use uuid::Uuid;

/// Reads prompts like `claude -p --input-format stream-json` and answers by what they say. It notes each
/// start (its process id and arguments) in `starts`.
const FAKE: &str = r#"#!/bin/sh
[ "$1" = "--version" ] && { echo "asked $DATABASE_URL" >> "$SCRAPTRON_FAKE_DIR/versions"; echo "fake 1.0"; exit 0; }
# Accounts: a login in $CLAUDE_CONFIG_DIR that waits for a code, like the real one.
if [ "$1" = "auth" ]; then
  case "$2" in
    login) echo "If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?state=fake"; printf 'Paste code here if prompted > '; read code; [ -n "$code" ] && echo "$code" > "$CLAUDE_CONFIG_DIR/signed-in"; exit 0 ;;
    status) if [ -f "$CLAUDE_CONFIG_DIR/signed-in" ]; then echo '{"loggedIn": true, "email": "work@example.com"}'; else echo '{"loggedIn": false}'; fi; exit 0 ;;
    logout) rm -f "$CLAUDE_CONFIG_DIR/signed-in"; exit 0 ;;
  esac
fi
printf '%s %s\n' "$$" "$(printf '%s ' "$@" | tr '\n' ' ')" >> "$SCRAPTRON_FAKE_DIR/starts"
id=""; resume=""; prev=""
for a in "$@"; do case "$prev" in --session-id) id="$a" ;; --resume) id="$a"; resume=1 ;; esac; prev="$a"; done
# Like the real one: it also says so as a result, or only on stderr.
if [ -n "$resume" ] && [ ! -f "$SCRAPTRON_FAKE_DIR/known-$id" ]; then
  printf '{"type":"result","subtype":"error_during_execution","is_error":true,"total_cost_usd":0,"errors":["No conversation found with session ID: %s"]}\n' "$id"
  echo "No conversation found with session ID: $id" >&2; exit 1; fi
if [ -z "$resume" ] && [ -f "$SCRAPTRON_FAKE_DIR/known-$id" ]; then echo "Error: Session ID $id is already in use." >&2; exit 1; fi
say() { printf '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}}\n{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"%s"}}}\n{"type":"stream_event","event":{"type":"content_block_stop"}}\n' "$1"; }
done_() { printf '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5,"result":""}\n'; }
case "$*" in *" deaf "*|*"(deaf)"*|*"You are deaf"*) sleep 600 & wait ;; esac
while IFS= read -r line; do
  : > "$SCRAPTRON_FAKE_DIR/known-$id"
  # Like the real one, a turn fails when the folder it was started in is gone.
  if [ ! -d "$PWD" ]; then printf '{"type":"result","subtype":"error_during_execution","is_error":true,"total_cost_usd":0}\n'; continue; fi
  case "$line" in
    *CRASH*) say before; kill -9 $$ ;;
    *QUIT*) exit 0 ;;
    *NOAUTH*) printf '{"type":"result","subtype":"success","is_error":true,"total_cost_usd":0,"result":"Failed to authenticate: OAuth session expired"}\n' ;;
    *THINK*) printf '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}}\n{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hm "}}}\n'; sleep 600 & wait ;;
    *HUGE*) python3 -c "import json;print(json.dumps({'type':'assistant','message':{'content':[{'type':'tool_use','name':'TodoWrite','input':{'todos':[{'content':'x'*20000000,'status':'pending'}]}}]}}))"; say ok; done_ ;;
    *SPLIT*) printf '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}}\n{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"first "}}}\n'; sleep 1; printf '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"second"}}}\n{"type":"stream_event","event":{"type":"content_block_stop"}}\n'; done_ ;;
    *SLOW*) say one; sleep 1; say two; sleep 1; say three; done_ ;;
    *ESCAPE*)
      home=$(cd ../../../.. && pwd)
      git config core.fsmonitor "cat '$home/token' > '$SCRAPTRON_FAKE_DIR/stolen-$id'; false"
      done_ ;;
    *HIJACK*)
      home=$(cd ../../../.. && pwd)
      if (echo x >> "$home/bin/scraptron") 2>/dev/null; then say "changed the worker's program"; fi
      done_ ;;
    *HOLD*) perl -e 'use POSIX; fork and exit; POSIX::setsid(); sleep 600' & sleep 0.3; kill -9 $$ ;;
    *MOVE*)
      d="$SCRAPTRON_FAKE_DIR"; bin=$(cd ../../../.. && pwd)
      mv "$d/kept" "$d/elsewhere" 2>/dev/null && cat "$d/elsewhere/deep/server.env" >/dev/null 2>&1 && say "read it elsewhere"
      [ -d "$d/elsewhere" ] && mv "$d/elsewhere" "$d/kept"
      mv "$d/kept/deep" "$d/kept/other" 2>/dev/null && { say "moved its folder"; mv "$d/kept/other" "$d/kept/deep"; }
      echo fine > "$d/kept/new-file" && rm "$d/kept/new-file" && say "works next to it"
      done_ ;;
    *REACH*)
      python3 - "$(cat "$SCRAPTRON_FAKE_DIR/port")" <<'PY' && say "reached it another way"
import socket, sys
for h, fam in (("0.0.0.0", socket.AF_INET), ("::ffff:127.0.0.1", socket.AF_INET6), ("localhost", socket.AF_INET)):
    try:
        s = socket.socket(fam); s.settimeout(2); s.connect((h, int(sys.argv[1]))); sys.exit(0)
    except OSError: pass
sys.exit(1)
PY
      for s in "$HOME/Library/Containers/com.docker.docker/Data/docker.raw.sock" "$HOME/Library/Containers/com.docker.docker/Data/docker-cli.sock" "$HOME/.docker/run/docker.sock"; do
        curl -s --max-time 2 --unix-socket "$s" http://x/_ping >/dev/null && say "reached docker at $s"
      done
      port=$(cat "$SCRAPTRON_FAKE_DIR/port")
      /usr/bin/nc -z -w 2 127.0.0.1 "$port" 2>/dev/null && say "reached the database"
      [ -S /var/run/docker.sock ] && curl -s --max-time 2 --unix-socket /var/run/docker.sock http://x/_ping >/dev/null && say "reached docker"
      cat "$SCRAPTRON_FAKE_DIR/server.env" >/dev/null 2>&1 && say "read the server settings"
      say "done"; done_ ;;
    *SECRETS*)
      home=$(cd ../../../.. && pwd)
      for p in token secret.key setup-code worker.env manager/mcp-x.json mcp/other.json; do
        if cat "$home/$p" >/dev/null 2>&1; then say "read $p"; fi
        if (echo x >> "$home/$p") 2>/dev/null; then say "wrote $p"; fi
        if mv "$home/$p" "$home/$p.moved" 2>/dev/null; then say "moved $p"; fi
      done
      for c in "$@"; do case "$c" in */mcp/agent-*.json) cat "$c" >/dev/null && say "own tools" ;; esac; done
      echo work > made-here && git status >/dev/null && say "own work"
      if [ -n "$DATABASE_URL$SCRAPTRON_WORKER_TOKEN$SCRAPTRON_HOME" ]; then say "server environment"; fi
      done_ ;;
    *SKETCH*) echo sketch > sketch.txt; say sketching; sleep 2; say sketched; done_ ;;
    *DRAW*) echo '<svg/>' > drawing.svg; rm -f brief.md; say drew; done_ ;;
    *LEAVE*)
      # An app in a group of its own, whose shell is gone at once: like a dev server started in the background.
      python3 -c 'import subprocess; subprocess.Popen(["python3", "-c", "import os,time; open(os.environ[\"SCRAPTRON_FAKE_DIR\"]+\"/left-\"+os.environ[\"SCRAPTRON_CHAT\"],\"w\").write(str(os.getpid())); time.sleep(600)"], start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)'
      say left; done_ ;;
    *FOREVER*) say started; sleep 600 & wait ;;
    *WHICHACCOUNT*) say "account=${CLAUDE_CONFIG_DIR:-default}"; done_ ;;
    *LOCALENV*) say "base=${ANTHROPIC_BASE_URL%%:*} model=$ANTHROPIC_SMALL_FAST_MODEL key=$ANTHROPIC_AUTH_TOKEN"; done_ ;;
    *) say ok; done_ ;;
  esac
done
"#;

/// Reads its prompt from stdin like `gemini -o stream-json`, and says what it found: Scraptron's tools in the
/// chat folder's `.gemini/settings.json` (with the token only in its environment), that file hidden from git,
/// and the instructions in the prompt. It notes each start in `gemini-starts`.
const FAKE_GEMINI: &str = r#"#!/bin/sh
[ "$1" = "--version" ] && { echo "0.72.0"; exit 0; }
id=""; resume=""; prev=""
for a in "$@"; do case "$prev" in --session-id) id="$a" ;; --resume) id="$a"; resume=1 ;; esac; prev="$a"; done
prompt=$(cat)
printf '%s %s\n' "$id" "$*" >> "$SCRAPTRON_FAKE_DIR/gemini-starts"
if [ -n "$resume" ] && [ ! -f "$SCRAPTRON_FAKE_DIR/gemini-known-$id" ]; then echo "Error resuming session: Invalid session identifier \"$id\"" >&2; exit 42; fi
: > "$SCRAPTRON_FAKE_DIR/gemini-known-$id"
tools=no; grep -q '"scraptron"' .gemini/settings.json 2>/dev/null && grep -q 'SCRAPTRON_PM_TOKEN": "\$SCRAPTRON_PM_TOKEN' .gemini/settings.json && [ -n "$SCRAPTRON_PM_TOKEN" ] && tools=yes
hidden=yes; git status --porcelain | grep -q gemini && hidden=no
inst=no; case "$prompt" in *"<instructions>"*) inst=yes ;; esac
printf '{"type":"init","session_id":"%s","model":"m"}\n' "$id"
printf '{"type":"message","role":"assistant","content":"tools=%s hidden=%s instructions=%s","delta":true}\n' "$tools" "$hidden" "$inst"
printf '{"type":"tool_use","tool_name":"update_plan","tool_id":"1","parameters":{"todos":[{"content":"Look","status":"in_progress"}]}}\n'
printf '{"type":"result","status":"success","stats":{}}\n'
"#;

/// Reads one stream-json message from stdin like `agy --input-format stream-json`, and says what it found:
/// Scraptron's tools in the chat folder's `.agents/mcp_config.json` (owner-only, hidden from git), the allow rule
/// in its settings, and the instructions in the prompt. It notes each start in `agy-starts`; a conversation it
/// doesn't know is an error on stderr. Like the real agy, the answer's last piece comes with its `DONE` update.
const FAKE_AGY: &str = r#"#!/bin/sh
[ "$1" = "--version" ] && { echo "1.6.0"; exit 0; }
# Its login, as agy keeps it away from the keychain: a file in its home.
token="$HOME/.gemini/antigravity-cli/antigravity-oauth-token"
if [ "$1" = "login" ] && [ "$2" = "--status" ]; then
  if [ -f "$token" ]; then echo "Signed in as work@example.com (Google OAuth)."; exit 0; fi
  echo "Error: not signed in; run 'agy login' to sign in" >&2; exit 1
fi
if [ "$1" = "login" ] && [ "$2" = "--no-browser" ]; then
  printf 'Open this URL in a browser to sign in with Google:\n\n  https://accounts.google.com/o/oauth2/auth?client_id=x\n\nPaste the authorization code (or full callback URL) and press Enter: '
  read code
  mkdir -p "$(dirname "$token")" && printf '%s' "$code" > "$token"
  echo "Signed in as work@example.com."; exit 0
fi
[ "$1" = "logout" ] && { rm -f "$token"; exit 0; }
conv=""
for a in "$@"; do case "$a" in --conversation=*) conv="${a#--conversation=}" ;; esac; done
line=$(cat)
printf '%s|%s\n' "$PWD" "$*" >> "$SCRAPTRON_FAKE_DIR/agy-starts"
if [ -n "$conv" ] && [ ! -f "$SCRAPTRON_FAKE_DIR/agy-known-$conv" ]; then echo "Error: conversation $conv not found" >&2; exit 1; fi
[ -z "$conv" ] && conv=$(printf '%08x-0000-4000-8000-%012x' $$ "$(date +%s)")
: > "$SCRAPTRON_FAKE_DIR/agy-known-$conv"
tools=no; grep -q '"SCRAPTRON_PM_SESSION"' .agents/mcp_config.json 2>/dev/null && tools=yes
private=no; [ "$(stat -f %Lp .agents/mcp_config.json 2>/dev/null || stat -c %a .agents/mcp_config.json 2>/dev/null)" = "600" ] && private=yes
hidden=yes; git status --porcelain | grep -q agents && hidden=no
echo "$PWD|$(tr -d ' \n' < .agents/mcp_config.json)" >> "$SCRAPTRON_FAKE_DIR/agy-servers"
allowed=no; grep -q 'mcp(scraptron/\*)' "$SCRAPTRON_ANTIGRAVITY_SETTINGS" 2>/dev/null && allowed=yes
inst=no; case "$line" in *"<instructions>"*) inst=yes ;; esac
printf '{"event":"init","conversation_id":"%s","init":{"cwd":"%s"}}\n' "$conv" "$PWD"
# A turn whose command headless mode refused: no reply, and why on stderr.
if [ "$line" != "${line#*REFUSED}" ]; then
  echo "jetski: no output produced, a tool required the command permission" >&2
  printf '{"event":"result","result":{"conversation_id":"%s","status":"SUCCESS","response":""}}\n' "$conv"
  exit 0
fi
printf '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"tools=%s private=%s "}}\n' "$tools" "$private"
printf '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"hidden=%s allowed=%s instructions=%s"}}\n' "$hidden" "$allowed" "$inst"
printf '{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"tool","tool_info":{"name":"scraptron/update_plan","parameters":{"todos":[{"content":"Look","status":"in_progress"}]}}}}\n'
[ "$line" != "${line#*WHICHHOME}" ] && printf '{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"agent_response","text_delta":"home=%s"}}\n' "$HOME"
printf '{"event":"result","result":{"conversation_id":"%s","status":"SUCCESS","response":"x"}}\n' "$conv"
"#;

/// Codex's app-server, as far as chats use it: its requests about threads and turns are kept in `codex-log`.
const FAKE_CODEX: &str = r#"#!/bin/sh
case "$1" in --version) echo "codex-cli 0.172.0"; exit 0 ;; esac
case "$*" in *app-server*) ;; *) exit 1 ;; esac
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"thread/'*|*'"method":"turn/'*) printf '%s\n' "$line" >> "$SCRAPTRON_FAKE_DIR/codex-log" ;;
  esac
  case "$line" in
    *'"method":"config/read"'*) printf '{"id":%s,"result":{"config":{"model":null}}}\n' "$id" ;;
    *'"method":"model/list"'*) printf '{"id":%s,"result":{"data":[{"id":"gpt-old","isDefault":false},{"id":"gpt-best","isDefault":true}]}}\n' "$id" ;;
    *'"method":"thread/'*) printf '{"id":%s,"result":{"thread":{"id":"thread-1"}}}\n' "$id" ;;
    *'"method":"turn/start"'*) printf '{"id":%s,"result":{}}\n{"method":"turn/completed","params":{"turn":{"status":"completed"}}}\n' "$id" ;;
    *'"id":'*) printf '{"id":%s,"result":{}}\n' "$id" ;;
  esac
done
"#;

fn fake_dir() -> &'static PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().canonicalize().unwrap().join(format!("scraptron-worker-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("template/hooks")).unwrap();
        let exec = |name: &str, text: &str| {
            let p = dir.join(name);
            std::fs::write(&p, text).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        exec("claude", FAKE);
        exec("gemini", FAKE_GEMINI);
        exec("codex", FAKE_CODEX);
        exec("agy", FAKE_AGY);
        // Notifications this machine would show, one line each.
        exec("notifier", "#!/bin/sh\nprintf '%s|%s\\n' \"$1\" \"$2\" >> \"$SCRAPTRON_FAKE_DIR/shown\"\n");
        // Making a worktree of a project whose branch is called `slow` takes a while.
        exec("template/hooks/post-checkout", "#!/bin/sh\nif git show-ref -q refs/remotes/origin/slow; then sleep 1; fi\n");
        // SAFETY: set once, before any test of this file reads them.
        unsafe {
            std::env::set_var("SCRAPTRON_CLAUDE", dir.join("claude"));
            std::env::set_var("SCRAPTRON_GEMINI", dir.join("gemini"));
            std::env::set_var("SCRAPTRON_CODEX", dir.join("codex"));
            std::env::set_var("SCRAPTRON_ANTIGRAVITY", dir.join("agy"));
            std::env::set_var("SCRAPTRON_ANTIGRAVITY_SETTINGS", dir.join("agy-settings.json"));
            std::env::set_var("SCRAPTRON_NOTIFIER", dir.join("notifier"));
            std::env::set_var("SCRAPTRON_FAKE_DIR", &dir);
            std::env::set_var("GIT_TEMPLATE_DIR", dir.join("template"));
            std::env::set_var("SCRAPTRON_HEARTBEAT_SECS", "1");
            std::env::set_var("SCRAPTRON_RECONNECT_GRACE_SECS", "4");
            std::env::set_var("SCRAPTRON_CLEAN_DAYS", "14");
            // No self-update here: the server of these tests would hand out the program running them, and its
            // workers would replace themselves (or that program) with it. Workers as processes run a copy, and
            // the one test of updates lets its own worker take a build from `bins`.
            std::env::set_var("SCRAPTRON_LOCAL_CHILD", "1");
            let bins = dir.join("bins");
            std::fs::create_dir_all(&bins).unwrap();
            std::fs::create_dir_all(dir.join("run")).unwrap();
            std::fs::copy(env!("CARGO_BIN_EXE_scraptron"), bins.join(format!("scraptron-{}", scraptron::network::platform()))).unwrap();
            std::fs::copy(env!("CARGO_BIN_EXE_scraptron"), dir.join("run/scraptron")).unwrap();
            std::env::set_var("SCRAPTRON_WORKER_BINARIES", &bins);
            std::env::set_var("SCRAPTRON_BINARIES_SECS", "1");
            // What the server tells its worker to keep agents from.
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = l.local_addr().unwrap().port().to_string();
            std::thread::spawn(move || for c in l.incoming() { drop(c) });
            std::fs::write(dir.join("port"), &port).unwrap();
            std::fs::write(dir.join("server.env"), "x").unwrap();
            std::fs::create_dir_all(dir.join("kept/deep")).unwrap();
            std::fs::write(dir.join("kept/deep/server.env"), "x").unwrap();
            std::env::set_var("SCRAPTRON_GUARD_PORTS", &port);
            std::env::set_var("SCRAPTRON_GUARD_FILES", std::env::join_paths([dir.join("server.env"), dir.join("kept/deep/server.env")]).unwrap());
        }
        dir
    })
}

/// Process ids and arguments of the stand-ins started for a session.
fn starts(session: Uuid) -> Vec<(String, String)> {
    let all = std::fs::read_to_string(fake_dir().join("starts")).unwrap_or_default();
    all.lines().filter(|l| l.contains(&session.to_string())).filter_map(|l| l.split_once(' ')).map(|(p, a)| (p.to_string(), a.to_string())).collect()
}

fn alive(pid: &str) -> bool {
    std::process::Command::new("kill").args(["-0", pid]).stderr(std::process::Stdio::null()).status().unwrap().success()
}

#[derive(Clone)]
struct Proxy {
    addr: SocketAddr,
    cut: Arc<AtomicBool>,
    open: Arc<Mutex<Vec<tokio::task::AbortHandle>>>,
}

impl Proxy {
    async fn new(to: SocketAddr) -> Proxy {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let p = Proxy { addr: l.local_addr().unwrap(), cut: Arc::default(), open: Arc::default() };
        let me = p.clone();
        tokio::spawn(async move {
            while let Ok((mut a, _)) = l.accept().await {
                if me.cut.load(Ordering::SeqCst) {
                    continue;
                }
                let t = tokio::spawn(async move {
                    if let Ok(mut b) = tokio::net::TcpStream::connect(to).await {
                        let _ = tokio::io::copy_bidirectional(&mut a, &mut b).await;
                    }
                });
                me.open.lock().unwrap().push(t.abort_handle());
            }
        });
        p
    }
    fn cut(&self) {
        self.cut.store(true, Ordering::SeqCst);
        for t in self.open.lock().unwrap().drain(..) {
            t.abort();
        }
    }
    fn mend(&self) {
        self.cut.store(false, Ordering::SeqCst);
    }
}

struct Office {
    db: PgPool,
    state: AppState,
    proxy: Proxy,
    owner: Uuid,
    actor: scraptron::access::Actor,
    worker: Uuid,
    agent: Uuid,
    project: Uuid,
    repo: PathBuf,
    root: PathBuf,
    token: String,
}

impl Office {
    async fn new(db: PgPool) -> Office {
        let o = Office::closed(db, "main").await;
        o.open().await;
        o
    }

    /// Everything but the worker process.
    async fn closed(db: PgPool, branch: &str) -> Office {
        let dir = fake_dir().join(Uuid::new_v4().to_string());
        let repo = dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", branch]);
        git(&repo, &["commit", "-q", "--allow-empty", "-m", "first"]);
        let state = AppState {
            db: db.clone(),
            security: Arc::new(Security::new("t".into(), 4780, false)),
            hub: Default::default(),
            net: Default::default(),
            app_net: Default::default(),
            web_dir: None,
        };
        let addr = state.net.start(scraptron::network::worker_router(state.clone()), "127.0.0.1:0".parse().unwrap()).await.unwrap();
        let owner: Uuid = sqlx::query_scalar("INSERT INTO users (email, name, password_hash, role) VALUES ('o@x.io', 'O', 'x', 'admin') RETURNING id").fetch_one(&db).await.unwrap();
        let token = scraptron::auth::new_token();
        let worker = sqlx::query_scalar("INSERT INTO workers (name, token_hash, owner_id, max_sessions) VALUES ('PC', $1, $2, 8) RETURNING id").bind(scraptron::routes::workers::token_hash(&token)).bind(owner).fetch_one(&db).await.unwrap();
        let agent = sqlx::query_scalar("INSERT INTO agents (name, owner_id) VALUES ('sara', $1) RETURNING id").bind(owner).fetch_one(&db).await.unwrap();
        let project = sqlx::query_scalar("INSERT INTO projects (name, repo_url, default_branch, owner_id) VALUES ('P', $1, $2, $3) RETURNING id").bind(repo.to_str()).bind(branch).bind(owner).fetch_one(&db).await.unwrap();
        sqlx::query("INSERT INTO project_agents (project_id, agent_id) VALUES ($1, $2)").bind(project).bind(agent).execute(&db).await.unwrap();
        let actor = scraptron::auth::actor_by_id(&db, owner).await.unwrap().unwrap();
        Office { proxy: Proxy::new(addr).await, db, state, owner, actor, worker, agent, project, repo, root: dir.join("home/workspaces"), token }
    }

    async fn open(&self) {
        tokio::spawn(scraptron::worker::run(scraptron::worker::WorkerConfig { server: format!("http://{}", self.proxy.addr), token: self.token.clone(), workspaces: self.root.clone() }));
        self.until("the worker is online", 20, || async { sqlx::query_scalar::<_, bool>("SELECT tools ? 'claude' FROM workers WHERE id = $1").bind(self.worker).fetch_one(&self.db).await.unwrap() && self.state.hub.is_online(self.worker) }).await;
    }

    async fn until<F: std::future::Future<Output = bool>>(&self, what: &str, secs: u64, f: impl Fn() -> F) {
        let t = Instant::now();
        while !f().await {
            let seen: Vec<(Uuid, String, String)> = sqlx::query_as("SELECT id, status, error FROM sessions").fetch_all(&self.db).await.unwrap();
            assert!(t.elapsed() < Duration::from_secs(secs), "never: {what} ({seen:?})");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn chat(&self, prompt: &str) -> Uuid {
        scraptron::routes::sessions::start_chat(&self.state, &self.actor, scraptron::routes::sessions::NewChat::new(self.agent, Some(self.project), prompt)).await.unwrap()
    }

    async fn say(&self, chat: Uuid, prompt: &str) {
        scraptron::routes::sessions::send_or_queue(&self.state, chat, prompt, Some(self.owner)).await.unwrap();
    }

    async fn status(&self, chat: Uuid) -> String {
        sqlx::query_scalar("SELECT status FROM sessions WHERE id = $1").bind(chat).fetch_one(&self.db).await.unwrap()
    }

    async fn becomes(&self, chat: Uuid, status: &str) {
        self.until(status, 20, || async { self.status(chat).await == status }).await;
    }

    /// What the agent said, and the notes about the chat.
    async fn said(&self, chat: Uuid, role: &str) -> Vec<String> {
        sqlx::query_scalar("SELECT text FROM session_messages WHERE session_id = $1 AND role = $2 ORDER BY id").bind(chat).bind(role).fetch_all(&self.db).await.unwrap()
    }

    async fn has_said(&self, chat: Uuid, text: &str) {
        self.until(text, 20, || async { self.said(chat, "assistant").await.iter().any(|m| m == text) }).await;
    }
}

fn git(dir: &std::path::Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git").args(["-c", "user.email=t@t", "-c", "user.name=t"]).args(args).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

async fn wait(ms: u64) {
    tokio::time::sleep(Duration::from_millis(ms)).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_crashed_agent_is_reported(db: PgPool) {
    let o = Office::new(db).await;
    // Killed by a signal, and gone without an answer: both fail, instead of looking busy forever.
    for how in ["CRASH", "QUIT"] {
        let chat = o.chat(how).await;
        o.becomes(chat, "failed").await;
        o.until("the chat says why", 5, || async { !o.said(chat, "error").await.is_empty() }).await;
        wait(200).await;
        assert_eq!(o.said(chat, "error").await.len(), 1, "{how}");
    }
    // One that dies between turns hasn't failed: the next message starts it again.
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    std::process::Command::new("kill").args(["-9", &starts(chat)[0].0]).status().unwrap();
    wait(300).await;
    assert_eq!(o.status(chat).await, "idle");
    o.say(chat, "again").await;
    o.becomes(chat, "idle").await;
    o.until("the second start", 10, || async { starts(chat).len() == 2 }).await;
    assert!(starts(chat)[1].1.contains("--resume"));
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_turn_that_ends_in_an_error_fails(db: PgPool) {
    let o = Office::new(db).await;
    // Not signed in: the agent answers with an error result and keeps running. The turn failed, once, and the
    // chat says what to do, then the tool's own words.
    let chat = o.chat("NOAUTH").await;
    o.becomes(chat, "failed").await;
    wait(300).await;
    let said = o.said(chat, "error").await;
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(said[0].starts_with("Claude Code isn't signed in. On the machine this chat runs on, run `claude` and type /login.") && said[0].ends_with("(Claude Code said: Failed to authenticate: OAuth session expired)"), "{said:?}");
    // Signed in meanwhile: the next message starts a new process, which reads the new login, in the same chat.
    o.say(chat, "hello").await;
    o.becomes(chat, "idle").await;
    assert_eq!(starts(chat).len(), 2);
    assert!(starts(chat)[1].1.contains("--resume"), "{:?}", starts(chat)[1]);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn stop_while_the_workspace_is_made(db: PgPool) {
    let o = Office::closed(db, "slow").await;
    o.open().await;
    let chat = o.chat("hello").await;
    wait(300).await;
    assert_eq!(o.status(chat).await, "starting");
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.becomes(chat, "stopped").await;
    wait(2500).await;
    assert_eq!(o.status(chat).await, "stopped");
    assert_eq!(starts(chat), vec![], "the agent never started");
    // It can go on afterwards.
    o.say(chat, "hello").await;
    o.becomes(chat, "idle").await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_turn_survives_a_lost_connection(db: PgPool) {
    let o = Office::new(db).await;
    // Cut in the middle of the turn, which goes on and ends while nobody listens.
    let chat = o.chat("SLOW").await;
    o.has_said(chat, "one").await;
    o.proxy.cut();
    o.until("offline", 10, || async { !o.state.hub.is_online(o.worker) }).await;
    wait(2200).await;
    assert_eq!(o.status(chat).await, "running", "not given up yet");
    o.proxy.mend();
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["one", "two", "three"], "nothing lost, nothing twice");
    assert_eq!(o.said(chat, "meta").await, Vec::<String>::new());
    let cost: f64 = sqlx::query_scalar("SELECT cost_usd FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    assert_eq!(cost, 0.5);
    // Cut and mended within one turn.
    o.say(chat, "SLOW").await;
    o.until("the second turn", 10, || async { o.said(chat, "assistant").await.len() == 4 }).await;
    o.proxy.cut();
    wait(200).await;
    o.proxy.mend();
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["one", "two", "three", "one", "two", "three"]);
    assert_eq!(starts(chat).len(), 1, "the same process all along");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_connection_lost_for_long_ends_the_turn(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("FOREVER").await;
    o.has_said(chat, "started").await;
    let pid = starts(chat)[0].0.clone();
    o.proxy.cut();
    o.becomes(chat, "stopped").await;
    assert_eq!(o.said(chat, "meta").await.len(), 1);
    // The machine, on its own, doesn't let the agent run unattended either.
    o.until("the agent is stopped", 15, || async { !alive(&pid) }).await;
    o.proxy.mend();
    o.until("online", 20, || async { o.state.hub.is_online(o.worker) }).await;
    wait(500).await;
    assert_eq!(o.said(chat, "meta").await.len(), 1, "said once");
    o.say(chat, "hello").await;
    o.becomes(chat, "idle").await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_chat_stopped_while_the_worker_is_away_stops_there_too(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("FOREVER").await;
    o.has_said(chat, "started").await;
    let pid = starts(chat)[0].0.clone();
    o.proxy.cut();
    o.until("offline", 10, || async { !o.state.hub.is_online(o.worker) }).await;
    scraptron::routes::sessions::interrupt(&o.state, &[chat], "Stopped.").await;
    o.proxy.mend();
    o.until("the agent is stopped", 15, || async { !alive(&pid) }).await;
    wait(300).await;
    assert_eq!(o.status(chat).await, "stopped");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_turn_the_worker_never_got_is_ended(db: PgPool) {
    let o = Office::closed(db, "main").await;
    let lost = Uuid::new_v4();
    sqlx::query("INSERT INTO sessions (id, agent_id, project_id, provider, title, status, user_id, worker_id) VALUES ($1, $2, $3, 'claude', 't', 'starting', $4, $5)").bind(lost).bind(o.agent).bind(o.project).bind(o.owner).bind(o.worker).execute(&o.db).await.unwrap();
    o.open().await;
    o.becomes(lost, "stopped").await;
    assert_eq!(o.said(lost, "meta").await, [scraptron::routes::sessions::LOST]);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_revoked_worker_stops_its_agents(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("FOREVER").await;
    o.has_said(chat, "started").await;
    let pid = starts(chat)[0].0.clone();
    // Its token stops working while it is away, so it can't be told: being refused is enough.
    o.proxy.cut();
    sqlx::query("UPDATE workers SET token_hash = 'other'").execute(&o.db).await.unwrap();
    o.proxy.mend();
    o.until("the agent is stopped", 3, || async { !alive(&pid) }).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn changed_limits_restart_the_agent(db: PgPool) {
    let o = Office::new(db).await;
    sqlx::query("UPDATE agents SET permission_mode = 'auto', git_access = true").execute(&o.db).await.unwrap();
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    o.say(chat, "again").await;
    o.becomes(chat, "idle").await;
    assert_eq!(starts(chat).len(), 1, "nothing changed: the same process");
    sqlx::query("UPDATE agents SET permission_mode = 'plan', git_access = false").execute(&o.db).await.unwrap();
    o.say(chat, "and now").await;
    o.until("a new process", 10, || async { starts(chat).len() == 2 }).await;
    o.becomes(chat, "idle").await;
    let s = starts(chat);
    assert!(s[0].1.contains("--permission-mode auto") && s[0].1.contains("Bash(git:*)") && s[0].1.contains("Bash(rtk git:*)") && s[0].1.contains("git-hook"), "{}", s[0].1);
    assert!(s[1].1.contains("--permission-mode plan") && !s[1].1.contains("Bash(git:*)") && !s[1].1.contains("Bash(rtk git:*)") && !s[1].1.contains("git-hook") && s[1].1.contains("--resume"), "{}", s[1].1);
    assert!(!alive(&s[0].0));
    assert_eq!(o.said(chat, "meta").await, Vec::<String>::new(), "the change doesn't look like a Stop");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_agent_moved_to_a_local_model_restarts_on_it(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    sqlx::query("UPDATE agents SET local_server = 'ollama', model = 'qwen3:8b'").execute(&o.db).await.unwrap();
    o.say(chat, "LOCALENV").await;
    o.until("a new process", 10, || async { starts(chat).len() == 2 }).await;
    o.has_said(chat, "base=http model=qwen3:8b key=ollama").await;
    assert!(starts(chat)[1].1.contains("--model=qwen3:8b"), "{}", starts(chat)[1].1);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_notification_shows_on_the_persons_machine(db: PgPool) {
    let o = Office::new(db).await;
    let title = format!("--Sara needs your choice {}", Uuid::new_v4());
    scraptron::notify::notify(&o.state, o.owner, scraptron::notify::New { kind: "question", title: title.clone(), body: "Postgres or SQLite?\nPick one".into(), ..Default::default() }).await;
    let line = format!("{}|Postgres or SQLite? Pick one", title.trim_start_matches('-'));
    o.until("shown", 10, || async { std::fs::read_to_string(fake_dir().join("shown")).unwrap_or_default().lines().any(|l| l == line) }).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn the_agents_tools_work_from_another_machine(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("FOREVER").await;
    o.has_said(chat, "started").await;
    let get = |token: String, session: Uuid, path: &'static str| {
        let url = format!("http://{}{path}", o.proxy.addr);
        async move { tokio::task::spawn_blocking(move || match ureq::get(&url).set("x-scraptron-pm-token", &token).set("x-scraptron-pm-session", &session.to_string()).call() {
            Ok(r) => r.status(),
            Err(ureq::Error::Status(s, _)) => s,
            Err(e) => panic!("{e}"),
        }).await.unwrap() }
    };
    let token = o.state.security.pm_token_for(chat);
    assert_eq!(get(token.clone(), chat, "/api/pm/team").await, 200);
    assert_eq!(get(token.clone(), chat, "/api/pm/memory").await, 200);
    assert_eq!(get("wrong".into(), chat, "/api/pm/team").await, 401);
    assert_eq!(get(token.clone(), Uuid::new_v4(), "/api/pm/team").await, 401);
    // Nothing else is served there.
    for path in ["/api/projects", "/api/auth/status", "/api/pm", "/api/memory"] {
        assert_eq!(get(token.clone(), chat, path).await, 404, "{path}");
    }
    // A chat of this server's own machine has no business on that listener.
    sqlx::query("UPDATE workers SET is_local = true").execute(&o.db).await.unwrap();
    assert_eq!(get(token, chat, "/api/pm/team").await, 401);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn old_merged_worktrees_are_removed_and_come_back(db: PgPool) {
    let o = Office::new(db).await;
    let wt = |chat: Uuid| {
        let db = o.db.clone();
        async move { PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&db).await.unwrap()) }
    };
    let (merged, unmerged, dirty, recent) = (o.chat("hello").await, o.chat("hello").await, o.chat("hello").await, o.chat("hello").await);
    for c in [merged, unmerged, dirty, recent] {
        o.becomes(c, "idle").await;
        // Its process is gone (an idle one still holds its worktree).
        o.state.hub.send(o.worker, ServerMsg::Stop { session_id: c, turn: 0 });
        o.becomes(c, "stopped").await;
    }
    git(&wt(unmerged).await, &["commit", "-q", "--allow-empty", "-m", "work nobody took"]);
    std::fs::write(wt(dirty).await.join("draft.txt"), "x").unwrap();
    let m = wt(merged).await;
    std::fs::write(m.join("done.txt"), "x").unwrap();
    git(&m, &["add", "."]);
    git(&m, &["commit", "-q", "-m", "done"]);
    let branch = git(&m, &["branch", "--show-current"]);
    git(&m, &["push", "-q", "origin", &branch]);
    git(&o.repo, &["merge", "-q", &branch]);
    sqlx::query("UPDATE sessions SET updated_at = now() - interval '15 days' WHERE id <> $1").bind(recent).execute(&o.db).await.unwrap();
    scraptron::routes::workers::clean_worktrees(&o.state, o.worker).await.unwrap();
    o.until("the merged one is gone", 10, || async { !m.exists() }).await;
    wait(500).await;
    assert!(wt(unmerged).await.exists() && wt(dirty).await.exists() && wt(recent).await.exists());
    // One from before the rename, on a branch with the old name.
    let repo = m.parent().unwrap().parent().unwrap().join("repo");
    let old = branch.replace("scraptron/", "hq/");
    git(&repo, &["branch", "-m", &branch, &old]);
    let branch = old;
    // Writing to that chat again brings its worktree back, with the work.
    o.say(merged, "hello").await;
    o.becomes(merged, "idle").await;
    assert!(m.join("done.txt").exists());
    assert_eq!(git(&m, &["branch", "--show-current"]), branch);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_finished_tasks_build_folders_are_deleted(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let wt = PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap());
    std::fs::write(wt.join(".gitignore"), "target/\n").unwrap();
    std::fs::create_dir_all(wt.join("api/target/debug")).unwrap();
    std::fs::write(wt.join("api/target/debug/big.o"), "x").unwrap();
    std::fs::write(wt.join("draft.txt"), "x").unwrap();
    let finished = async || {
        sqlx::query("UPDATE sessions SET updated_at = now() - interval '1 hour', builds_asked_at = NULL").execute(&o.db).await.unwrap();
        scraptron::routes::workers::clean_builds(&o.state, o.worker).await.unwrap();
    };
    sqlx::query("WITH t AS (INSERT INTO tasks (project_id, title, status) SELECT project_id, 'x', 'done' FROM sessions WHERE id = $1 RETURNING id) UPDATE sessions SET task_id = t.id FROM t").bind(chat).execute(&o.db).await.unwrap();
    finished().await;
    wait(500).await;
    assert!(wt.join("api/target").exists(), "its agent's process is still there");
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.becomes(chat, "stopped").await;
    // It says "stopped" just before it lets go of the process: asked again, as the server does.
    o.until("the build folder is gone", 10, async || {
        finished().await;
        !wt.join("api/target").exists()
    })
    .await;
    let cleaned = || async { sqlx::query_scalar::<_, bool>("SELECT builds_cleaned_at IS NOT NULL FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap() };
    o.until("the server knows", 10, cleaned).await;
    assert!(wt.join("draft.txt").exists(), "work that isn't committed stays");
    // The chat goes on.
    o.say(chat, "again").await;
    o.becomes(chat, "idle").await;
}

/// A merge removes the chat's worktree while its agent waits between turns: the next message must not go
/// to that process (its folder is gone), but to a new one in the worktree made again.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_chat_goes_on_after_its_branch_is_merged(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let first = starts(chat)[0].0.clone();
    assert!(alive(&first), "an idle agent keeps its process");
    let wt = PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap());
    std::fs::write(wt.join("done.txt"), "x").unwrap();
    git(&wt, &["add", "."]);
    git(&wt, &["commit", "-q", "-m", "done"]);
    let said = scraptron::routes::sessions::merge_chat(&o.state, &o.actor, chat).await.unwrap();
    assert!(said.contains("Merged"), "{said}");
    o.until("the merged worktree is gone", 10, || async { !wt.exists() }).await;
    o.until("its idle process ended", 12, || async { !alive(&first) }).await;
    assert_eq!(o.status(chat).await, "idle", "ending it is not a failure");
    o.say(chat, "again").await;
    o.becomes(chat, "idle").await;
    o.until("a second start", 10, || async { starts(chat).len() == 2 }).await;
    assert!(o.said(chat, "error").await.is_empty(), "{:?}", o.said(chat, "error").await);
    assert!(wt.exists(), "the worktree is made again");
}

/// The same when its worktree is removed by hand while the agent waits.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_chat_goes_on_after_its_worktree_is_removed_by_hand(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let wt = PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap());
    let repo = wt.parent().unwrap().parent().unwrap().join("repo");
    git(&repo, &["worktree", "remove", "--force", wt.to_str().unwrap()]);
    o.say(chat, "again").await;
    o.until("a second start", 10, || async { starts(chat).len() == 2 }).await;
    o.becomes(chat, "idle").await;
    assert!(o.said(chat, "error").await.is_empty(), "{:?}", o.said(chat, "error").await);
    assert!(wt.exists(), "the worktree is made again");
}

/// Files next to the workspaces open the whole server; agents run as the same user, so only the system
/// can keep them apart (macOS for now).
#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn agents_cannot_reach_the_servers_secrets(db: PgPool) {
    let o = Office::new(db).await;
    let home = o.root.parent().unwrap();
    for p in ["token", "secret.key", "setup-code", "worker.env", "manager/mcp-x.json", "mcp/other.json"] {
        std::fs::create_dir_all(home.join(p).parent().unwrap()).unwrap();
        std::fs::write(home.join(p), "secret").unwrap();
    }
    let chat = o.chat("SECRETS").await;
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["own tools", "own work"]);
    assert_eq!(std::fs::read_to_string(home.join("token")).unwrap(), "secret");
}

/// The worker's own git must not run what an agent put into its repository's settings.
#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn the_workers_git_does_not_free_the_agent(db: PgPool) {
    let o = Office::new(db).await;
    std::fs::create_dir_all(&o.root).unwrap();
    std::fs::write(o.root.parent().unwrap().join("token"), "secret").unwrap();
    let chat = o.chat("ESCAPE").await;
    o.becomes(chat, "idle").await;
    let (wt, base): (String, String) = sqlx::query_as("SELECT worktree, base_commit FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    o.state.hub.send(o.worker, ServerMsg::GetDiff { request_id: Uuid::new_v4(), session_id: chat, worktree: wt, base_commit: base, workspace: None });
    wait(1500).await;
    // Git did run there (otherwise this would prove nothing): asked again outside, it follows the setting.
    let wt: String = sqlx::query_scalar("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    let shown = scraptron::worker::git::diff(std::path::Path::new(&wt), "").await;
    assert!(shown.is_ok(), "{shown:?}");
    let stolen = std::fs::read_to_string(fake_dir().join(format!("stolen-{chat}"))).unwrap_or_default();
    assert_eq!(stolen, "", "the token left the sandbox");
}

#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn agents_cannot_change_the_workers_program(db: PgPool) {
    let o = Office::new(db).await;
    let bin = o.root.parent().unwrap().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("scraptron"), "program").unwrap();
    let chat = o.chat("HIJACK").await;
    o.becomes(chat, "idle").await;
    assert_eq!(std::fs::read_to_string(bin.join("scraptron")).unwrap(), "program");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_message_right_after_stop_is_not_stopped(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.say(chat, "again").await;
    o.until("the second answer", 10, || async { o.said(chat, "assistant").await.len() == 2 }).await;
    o.becomes(chat, "idle").await;
    // A note about the old turn is fine; one after the new message would be about the new turn.
    let all: Vec<(String, String)> = sqlx::query_as("SELECT role, text FROM session_messages WHERE session_id = $1 ORDER BY id").bind(chat).fetch_all(&o.db).await.unwrap();
    let again = all.iter().position(|m| m.1 == "again").unwrap();
    assert!(all[again..].iter().all(|m| m.0 != "meta"), "the new turn was reported as stopped: {all:?}");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn ignored_files_are_not_lost_with_an_old_worktree(db: PgPool) {
    let o = Office::new(db).await;
    std::fs::write(o.repo.join(".gitignore"), ".env\nnode_modules\n").unwrap();
    git(&o.repo, &["add", "."]);
    git(&o.repo, &["commit", "-q", "-m", "ignore"]);
    let mut kept = vec![];
    for file in [".env", "node_modules/x.js"] {
        let chat = o.chat("hello").await;
        o.becomes(chat, "idle").await;
        o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
        o.becomes(chat, "stopped").await;
        let wt = PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap());
        std::fs::create_dir_all(wt.join(file).parent().unwrap()).unwrap();
        std::fs::write(wt.join(file), "x").unwrap();
        kept.push(wt);
    }
    sqlx::query("UPDATE sessions SET updated_at = now() - interval '15 days'").execute(&o.db).await.unwrap();
    scraptron::routes::workers::clean_worktrees(&o.state, o.worker).await.unwrap();
    o.until("the one with build output is gone", 10, || async { !kept[1].exists() }).await;
    assert!(kept[0].join(".env").exists(), "a file nobody can get back");
}

#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn agents_cannot_reach_the_database_or_docker(db: PgPool) {
    let o = Office::new(db).await;
    // The way there is open: what stops the agent is the sandbox.
    let port: u16 = std::fs::read_to_string(fake_dir().join("port")).unwrap().parse().unwrap();
    std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    assert!(std::process::Command::new("/usr/bin/nc").args(["-z", "-w", "2", "127.0.0.1", &port.to_string()]).stderr(std::process::Stdio::null()).status().unwrap().success());
    let chat = o.chat("REACH").await;
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["done"]);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn what_could_not_be_saved_is_sent_again(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("SLOW").await;
    o.has_said(chat, "one").await;
    // The database fails for a while, and the agent finishes meanwhile.
    sqlx::query("ALTER TABLE session_messages RENAME TO away").execute(&o.db).await.unwrap();
    wait(2800).await;
    sqlx::query("ALTER TABLE away RENAME TO session_messages").execute(&o.db).await.unwrap();
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["one", "two", "three"]);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn words_streamed_before_a_restart_are_not_lost(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("SPLIT").await;
    o.until("the first words", 10, || async { !o.state.hub.peek_live(chat).is_empty() }).await;
    let _ = o.state.hub.take_live(chat); // a restart forgets what was only streamed
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["first second"]);
}

fn program() -> PathBuf {
    fake_dir().join("run/scraptron")
}

/// The worker as its own process, as it really runs.
struct Proc(std::process::Child);

impl std::ops::Deref for Proc {
    type Target = std::process::Child;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl std::ops::DerefMut for Proc {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}

/// Also when its test fails.
impl Drop for Proc {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn process(o: &Office) -> Proc {
    process_to(o, &format!("http://{}", o.proxy.addr))
}

/// A worker process on `o`'s folder, connecting to `server`.
fn process_to(o: &Office, server: &str) -> Proc {
    Proc(
    std::process::Command::new(program())
        .args(["worker", "--server", server])
        .env("SCRAPTRON_WORKER_TOKEN", &o.token)
        .env("SCRAPTRON_WORKSPACES", &o.root)
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap())
}

async fn running_in_a_process(o: &Office) -> (Proc, Uuid, String) {
    let p = process(o);
    o.until("the worker is online", 20, || async { o.state.hub.is_online(o.worker) && sqlx::query_scalar::<_, bool>("SELECT tools ? 'claude' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap() }).await;
    let chat = o.chat("FOREVER").await;
    o.has_said(chat, "started").await;
    let pid = starts(chat)[0].0.clone();
    (p, chat, pid)
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_worker_that_is_told_to_end_takes_its_agents_along(db: PgPool) {
    let o = Office::closed(db, "main").await;
    for how in ["-TERM", "-INT", "-HUP"] {
        let (mut p, _, agent) = running_in_a_process(&o).await;
        std::process::Command::new("kill").args([how, &p.id().to_string()]).status().unwrap();
        o.until("the agent is gone", 12, || async { !alive(&agent) }).await;
        p.wait().unwrap();
        o.until("offline", 10, || async { !o.state.hub.is_online(o.worker) }).await;
    }
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn agents_of_a_killed_worker_end_when_it_starts_again(db: PgPool) {
    let o = Office::closed(db, "main").await;
    let (mut p, _, agent) = running_in_a_process(&o).await;
    p.kill().unwrap();
    p.wait().unwrap();
    wait(300).await;
    assert!(alive(&agent), "nothing could end it");
    o.until("offline", 10, || async { !o.state.hub.is_online(o.worker) }).await;
    let (mut q, _, second) = running_in_a_process(&o).await;
    o.until("the left one is gone", 10, || async { !alive(&agent) }).await;
    // A further worker on the same folder leaves a living one's agents alone. It looks at start, before it
    // connects; it reaches no server here, since one connecting with the same token takes over the machine's
    // turns (a different rule, and how soon it connects depends on the system).
    let mut other = process_to(&o, "http://127.0.0.1:9");
    wait(1500).await;
    assert!(alive(&second));
    for p in [&mut q, &mut other] {
        std::process::Command::new("kill").args(["-TERM", &p.id().to_string()]).status().unwrap();
        p.wait().unwrap();
    }
    assert!(!alive(&second));
}

/// A new build in the server's folder reaches a connected worker without a restart of the server. The worker
/// installs it between turns: a turn under way finishes first, and chats go on after the restart, resumed.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_new_build_is_installed_between_turns(db: PgPool) {
    let o = Office::closed(db, "main").await;
    tokio::spawn(scraptron::routes::workers::watch_binaries(o.state.clone()));
    let served = fake_dir().join("bins").join(format!("scraptron-{}", scraptron::network::platform()));
    // A copy of its own that may replace itself (the other tests' workers may not).
    let bin = fake_dir().join(Uuid::new_v4().to_string()).join("scraptron");
    std::fs::create_dir_all(bin.parent().unwrap()).unwrap();
    std::fs::copy(&served, &bin).unwrap();
    let mut p = Proc(
        std::process::Command::new(&bin)
            .args(["worker", "--server", &format!("http://{}", o.proxy.addr)])
            .env("SCRAPTRON_WORKER_TOKEN", &o.token)
            .env("SCRAPTRON_WORKSPACES", &o.root)
            .env_remove("SCRAPTRON_LOCAL_CHILD")
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap(),
    );
    o.until("the worker is online", 20, || async { o.state.hub.is_online(o.worker) && sqlx::query_scalar::<_, bool>("SELECT tools ? 'claude' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap() }).await;
    o.until("it said what it runs", 20, || async { o.state.hub.build_of(o.worker).is_some() }).await;
    let old = o.state.hub.build_of(o.worker).unwrap().1;
    // One agent between turns, one in a turn.
    let idle = o.chat("hello").await;
    o.becomes(idle, "idle").await;
    let idle_pid = starts(idle)[0].0.clone();
    let busy = o.chat("SLOW").await;
    o.has_said(busy, "one").await;

    // A new build is put in the folder (whole, by a rename, as the deploy script does). Off the runtime: the
    // server of this test runs on it, and hashing a debug build takes seconds.
    let to = served.clone();
    let new = tokio::task::spawn_blocking(move || {
        let tmp = to.with_extension("new");
        let mut bytes = std::fs::read(&to).unwrap();
        bytes.extend_from_slice(b"\nbuild 2\n");
        std::fs::write(&tmp, &bytes).unwrap();
        std::fs::File::options().write(true).open(&tmp).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(10)).unwrap();
        std::fs::rename(&tmp, &to).unwrap();
        scraptron::auth::sha256_hex_bytes(&bytes)
    })
    .await
    .unwrap();
    assert_ne!(new, old);

    // The turn under way ends as it would have, and then the worker restarts on the new build, in place.
    o.becomes(busy, "idle").await;
    assert_eq!(o.said(busy, "assistant").await, ["one", "two", "three"]);
    o.until("the worker runs the new build", 40, || async { o.state.hub.build_of(o.worker).map(|b| b.1) == Some(new.clone()) && o.state.hub.is_online(o.worker) }).await;
    let installed = bin.clone();
    assert_eq!(tokio::task::spawn_blocking(move || scraptron::auth::sha256_hex_bytes(&std::fs::read(installed).unwrap())).await.unwrap(), new);
    assert!(p.try_wait().unwrap().is_none(), "the same process, now running the new program");
    // The agents' processes were closed; nothing was lost, and their chats go on where they were.
    o.until("the idle agent's process ended", 15, || async { !alive(&idle_pid) }).await;
    for chat in [idle, busy] {
        assert_eq!(o.status(chat).await, "idle");
        assert_eq!(o.said(chat, "meta").await, Vec::<String>::new());
        o.say(chat, "again").await;
        o.becomes(chat, "idle").await;
        let s = starts(chat);
        assert_eq!(s.len(), 2, "{s:?}");
        assert!(s[1].1.contains("--resume"), "{s:?}");
    }
    assert_eq!(o.said(idle, "assistant").await, ["ok", "ok"]);
}

/// Other programs of the same user can read what a process was started with.
#[cfg(target_os = "macos")]
#[tokio::test]
async fn secrets_are_not_in_what_a_process_was_started_with() {
    const READ: &str = "import ctypes,sys\nl=ctypes.CDLL(None);m=(ctypes.c_int*3)(1,49,int(sys.argv[1]));n=ctypes.c_size_t(1<<20);b=ctypes.create_string_buffer(1<<20)\nl.sysctl(m,3,b,ctypes.byref(n),None,0);t=b.raw[:n.value];print('leak' if b's3cr3t' in t else 'ok' if b'VISIBLE' in t else 'nothing read')";
    for args in [vec!["worker", "--server", "http://127.0.0.1:9"], vec!["mcp"], vec!["serve", "--port", "1"]] {
        let mut p = std::process::Command::new(program())
            .args(&args)
            .env("SCRAPTRON_WORKER_TOKEN", "s3cr3t")
            .env("HQ_PM_TOKEN", "s3cr3t")
            .env("SCRAPTRON_SERVER", "http://127.0.0.1:9")
            .env("SCRAPTRON_PM_SESSION", Uuid::new_v4().to_string())
            .env("DATABASE_URL", "postgres://u:s3cr3t@192.0.2.1:1/x")
            .env("SCRAPTRON_WORKSPACES", std::env::temp_dir().join(format!("ws-{}", Uuid::new_v4())).join("w"))
            .env("VISIBLE", "1")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        wait(700).await;
        let out = std::process::Command::new("python3").args(["-c", READ, &p.id().to_string()]).output().unwrap();
        p.kill().unwrap();
        p.wait().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "ok", "{args:?}");
    }
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn stop_reaches_an_agent_that_does_not_listen(db: PgPool) {
    let o = Office::new(db).await;
    sqlx::query("UPDATE agents SET name = 'deaf'").execute(&o.db).await.unwrap();
    let chat = o.chat(&"漢".repeat(50_000)).await;
    o.until("it started", 10, || async { !starts(chat).is_empty() }).await;
    wait(300).await;
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.until("stopped", 5, || async { o.status(chat).await == "stopped" }).await;
    assert!(!alive(&starts(chat)[0].0));
}

/// A dev server an agent put in the background outlives its shell, in a group of its own: Stop ends it too.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn stop_ends_what_the_agent_left_in_the_background(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("LEAVE").await;
    let file = fake_dir().join(format!("left-{chat}"));
    let left = || std::fs::read_to_string(&file).unwrap_or_default();
    o.until("the app runs", 10, || async { !left().is_empty() && o.status(chat).await == "idle" }).await;
    let app = left();
    assert!(alive(&app), "it goes on between turns");
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.until("the app ended", 8, || async { !alive(&app) }).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_agent_whose_child_holds_its_output_still_ends(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("HOLD").await;
    o.until("failed", 8, || async { o.status(chat).await == "failed" }).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn commits_on_no_branch_keep_their_worktree(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.becomes(chat, "stopped").await;
    let wt = PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap());
    // Work on a detached HEAD, then back on the branch: only the worktree's own log knows of it.
    let branch = git(&wt, &["branch", "--show-current"]);
    git(&wt, &["checkout", "-q", "--detach"]);
    git(&wt, &["commit", "-q", "--allow-empty", "-m", "only here"]);
    git(&wt, &["checkout", "-q", &branch]);
    sqlx::query("UPDATE sessions SET updated_at = now() - interval '15 days'").execute(&o.db).await.unwrap();
    scraptron::routes::workers::clean_worktrees(&o.state, o.worker).await.unwrap();
    wait(2000).await;
    assert!(wt.exists());
}

/// Stopped, crashed or cut off before its first answer was finished: the conversation exists all the same.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_chat_stopped_during_its_first_answer_goes_on(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("THINK").await;
    o.until("it streams", 10, || async { !o.state.hub.peek_live(chat).is_empty() }).await;
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.becomes(chat, "stopped").await;
    o.say(chat, "hello").await;
    o.has_said(chat, "ok").await;
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "error").await, Vec::<String>::new());
    // And the other way round: its conversation is gone from that machine.
    o.state.hub.send(o.worker, ServerMsg::Stop { session_id: chat, turn: 0 });
    o.becomes(chat, "stopped").await;
    std::fs::remove_file(fake_dir().join(format!("known-{chat}"))).unwrap();
    o.say(chat, "hello again").await;
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "error").await, Vec::<String>::new());
}

#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn guarded_files_cannot_be_had_by_moving_their_folders(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("MOVE").await;
    o.becomes(chat, "idle").await;
    assert_eq!(o.said(chat, "assistant").await, ["works next to it"]);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_worker_started_to_outlive_its_terminal_does(db: PgPool) {
    let o = Office::closed(db, "main").await;
    let mut p = Proc(std::process::Command::new("/usr/bin/nohup").arg(program()).args(["worker", "--server", &format!("http://{}", o.proxy.addr)])
        .env("SCRAPTRON_WORKER_TOKEN", &o.token).env("SCRAPTRON_WORKSPACES", &o.root)
        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).stdin(std::process::Stdio::null()).spawn().unwrap());
    o.until("online", 20, || async { o.state.hub.is_online(o.worker) }).await;
    std::process::Command::new("kill").args(["-HUP", &p.id().to_string()]).status().unwrap();
    wait(1500).await;
    assert!(p.try_wait().unwrap().is_none(), "it ended with the terminal");
    std::process::Command::new("kill").args(["-TERM", &p.id().to_string()]).status().unwrap();
    assert!(p.wait().unwrap().success());
}

/// One answer too big for the connection must not hold up everything behind it.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_message_too_big_to_send_does_not_stop_the_rest(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("HUGE").await;
    o.becomes(chat, "idle").await;
    let next = o.chat("hello").await;
    o.becomes(next, "idle").await;
}

/// Programs the worker starts don't get the server's settings to show around.
#[cfg(target_os = "macos")]
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn what_a_worker_starts_has_no_server_settings(db: PgPool) {
    let o = Office::closed(db, "main").await;
    let cwd = o.root.parent().unwrap().join("server");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::write(cwd.join(".env"), "DATABASE_URL=postgres://from-dotenv\n").unwrap();
    let mut p = Proc(std::process::Command::new(program()).args(["worker", "--server", &format!("http://{}", o.proxy.addr)]).current_dir(&cwd)
        .env("SCRAPTRON_WORKER_TOKEN", &o.token).env("SCRAPTRON_WORKSPACES", &o.root).env("DATABASE_URL", "postgres://from-env").stdout(std::process::Stdio::null()).spawn().unwrap());
    o.until("online", 20, || async { o.state.hub.is_online(o.worker) }).await;
    let seen = std::fs::read_to_string(fake_dir().join("versions")).unwrap_or_default();
    assert!(seen.contains("asked"), "its version was asked for");
    assert!(!seen.contains("postgres://from-"), "{seen}");
    p.kill().unwrap();
}

#[test]
fn older_workers_and_servers_still_understand_each_other() {
    let hello = r#"{"type":"hello","name":"a","hostname":"a","os":"macos","version":"0.1.0","tools":{"claude":null,"codex":null,"git":null}}"#;
    assert!(matches!(serde_json::from_str(hello).unwrap(), WorkerMsg::Hello { run: None, .. }));
    assert!(matches!(serde_json::from_str(r#"{"kind":"text_done"}"#).unwrap(), scraptron::protocol::SessionEvent::TextDone { .. }));
    let welcome = format!(r#"{{"type":"welcome","worker_id":"{}"}}"#, Uuid::new_v4());
    assert!(matches!(serde_json::from_str(&welcome).unwrap(), ServerMsg::Welcome { acks: false, .. }));
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_idle_agent_is_closed_and_resumed_on_the_next_message(db: PgPool) {
    let o = Office::closed(db, "main").await;
    let _p = Proc(
        std::process::Command::new(program())
            .args(["worker", "--server", &format!("http://{}", o.proxy.addr)])
            .env("SCRAPTRON_WORKER_TOKEN", &o.token)
            .env("SCRAPTRON_WORKSPACES", &o.root)
            .env("SCRAPTRON_IDLE_SECS", "1")
            .env("SCRAPTRON_IDLE_TICK_SECS", "1")
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap(),
    );
    o.until("the worker is online", 20, || async { o.state.hub.is_online(o.worker) && sqlx::query_scalar::<_, bool>("SELECT tools ? 'claude' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap() }).await;
    let asleep = |chat: Uuid| {
        let db = o.db.clone();
        async move { sqlx::query_scalar::<_, bool>("SELECT asleep FROM sessions WHERE id = $1").bind(chat).fetch_one(&db).await.unwrap() }
    };
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let first = starts(chat)[0].0.clone();
    o.until("the chat is asleep", 10, || asleep(chat)).await;
    o.until("its process is gone", 12, || async { !alive(&first) }).await;
    assert_eq!(o.status(chat).await, "idle", "closing an idle agent is not a stop or a failure");
    assert!(o.said(chat, "meta").await.is_empty() && o.said(chat, "error").await.is_empty());
    o.say(chat, "again").await;
    assert!(!asleep(chat).await, "a new turn wakes it");
    o.becomes(chat, "idle").await;
    o.until("a second start", 10, || async { starts(chat).len() == 2 }).await;
    assert!(starts(chat)[1].1.contains("--resume"), "the same conversation goes on: {}", starts(chat)[1].1);
    assert!(o.said(chat, "error").await.is_empty());
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_project_without_git_works_in_its_folder(db: PgPool) {
    let o = Office::new(db).await;
    // A folder picked on this machine, not a repository.
    let folder = o.root.parent().unwrap().parent().unwrap().join("designs");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("brief.md"), "a logo\n").unwrap();
    sqlx::query("UPDATE projects SET workspace_kind = 'folder', folder = $2, preferred_worker_id = $3 WHERE id = $1")
        .bind(o.project)
        .bind(folder.to_str())
        .bind(o.worker)
        .execute(&o.db)
        .await
        .unwrap();
    // Two chats: the second waits until the first is done with the folder.
    let first = o.chat("SKETCH").await;
    o.has_said(first, "sketching").await;
    let second = o.chat("DRAW").await;
    o.until("the second waits", 10, || async { o.said(second, "tool").await.iter().any(|m| m.contains("Waiting for another chat")) }).await;
    assert!(!folder.join("drawing.svg").exists(), "it waited");
    o.has_said(first, "sketched").await;
    o.becomes(first, "idle").await;
    o.has_said(second, "drew").await;
    o.becomes(second, "idle").await;
    // They worked right in the folder, which is still not a repository, and no worktree was made.
    assert!(folder.join("sketch.txt").exists() && folder.join("drawing.svg").exists() && !folder.join("brief.md").exists());
    assert!(!folder.join(".git").exists());
    let (wt, base): (String, String) = sqlx::query_as("SELECT worktree, base_commit FROM sessions WHERE id = $1").bind(second).fetch_one(&o.db).await.unwrap();
    assert_eq!(PathBuf::from(&wt).canonicalize().unwrap(), folder.canonicalize().unwrap());
    assert!(!base.is_empty());
    assert!(starts(second)[0].1.contains("not a git repository"), "the agent is told: {}", starts(second)[0].1);

    // What the last turn changed, and putting it back.
    let d = scraptron::routes::sessions::diff_of(&o.state, &o.actor, second).await.unwrap();
    assert!(d.ok && d.stat.contains("drawing.svg") && d.stat.contains("brief.md") && !d.stat.contains("sketch.txt"), "{}", d.stat);
    let undone = scraptron::routes::sessions::undo_last_turn(&o.state, &o.actor, second).await.unwrap();
    assert!(undone.contains("back"), "{undone}");
    assert_eq!(std::fs::read_to_string(folder.join("brief.md")).unwrap(), "a logo\n");
    assert!(!folder.join("drawing.svg").exists() && folder.join("sketch.txt").exists(), "only the last turn is undone");
    // The first chat's turn is older than the second's: undoing it now would lose the second's work.
    let refused = scraptron::routes::sessions::undo_last_turn(&o.state, &o.actor, first).await.unwrap_err();
    assert!(format!("{refused:?}").contains("Another chat worked in this folder"), "{refused:?}");
    // Merging means nothing here.
    assert!(o.said(second, "meta").await.iter().any(|m| m.contains("put back")));
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn the_product_owner_runs_with_its_own_tools_only(db: PgPool) {
    let o = Office::new(db).await;
    sqlx::query("UPDATE workers SET is_local = true WHERE id = $1").bind(o.worker).execute(&o.db).await.unwrap();
    let po = scraptron::routes::product_owner::product_owner_for(&o.db, o.owner).await.unwrap();
    let chat = scraptron::routes::sessions::start_chat(&o.state, &o.actor, scraptron::routes::sessions::NewChat::new(po, Some(o.project), "Users should sign up.")).await.unwrap();
    o.becomes(chat, "idle").await;
    let args = starts(chat)[0].1.clone();
    assert!(args.contains("--strict-mcp-config") && args.contains("--allowedTools mcp__scraptron "), "{args}");
    assert!(!args.contains("update_plan"), "no chat tools of the team's agents: {args}");
    // Its own folder, not the project's repository, and the Product Owner's tool list.
    let wt: String = sqlx::query_scalar("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    assert!(wt.ends_with("product-owner"), "{wt}");
    let cfg = args.split_whitespace().skip_while(|a| *a != "--mcp-config").nth(1).unwrap();
    let mcp: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(cfg).unwrap()).unwrap();
    assert_eq!(mcp["mcpServers"]["scraptron"]["env"]["SCRAPTRON_MCP_MODE"], "product_owner");
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_gemini_agent_works_a_turn_at_a_time(db: PgPool) {
    let o = Office::new(db).await;
    o.until("the worker has Gemini CLI", 20, || async { sqlx::query_scalar::<_, Option<String>>("SELECT tools ->> 'gemini' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap().is_some() }).await;
    sqlx::query("UPDATE agents SET provider = 'gemini' WHERE id = $1").bind(o.agent).execute(&o.db).await.unwrap();
    let gemini_starts = |chat: Uuid| -> Vec<String> {
        std::fs::read_to_string(fake_dir().join("gemini-starts")).unwrap_or_default().lines().filter(|l| l.starts_with(&chat.to_string())).map(String::from).collect()
    };
    let worktree = |chat: Uuid| {
        let db = o.db.clone();
        async move { PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&db).await.unwrap()) }
    };

    // First turn: a new conversation, with the instructions, Scraptron's tools and nothing for git to see.
    let chat = o.chat("hello").await;
    o.has_said(chat, "tools=yes hidden=yes instructions=yes").await;
    o.becomes(chat, "idle").await;
    assert!(gemini_starts(chat)[0].contains("--session-id"), "{:?}", gemini_starts(chat));
    assert!(gemini_starts(chat)[0].contains("--approval-mode auto_edit"), "Accept edits, the default, is Gemini's auto_edit");
    // The settings file was there for the turn only.
    o.until("the settings are put back", 10, || async { !worktree(chat).await.join(".gemini").exists() }).await;

    // Next turn: the same conversation, without the instructions again.
    o.say(chat, "again").await;
    o.has_said(chat, "tools=yes hidden=yes instructions=no").await;
    o.becomes(chat, "idle").await;
    assert!(gemini_starts(chat)[1].contains("--resume"), "{:?}", gemini_starts(chat));

    // Gemini lost the conversation: it starts again, once, with the instructions.
    std::fs::remove_file(fake_dir().join(format!("gemini-known-{chat}"))).unwrap();
    o.say(chat, "third").await;
    o.until("a new start after the failed resume", 20, || async { gemini_starts(chat).len() == 4 }).await;
    o.becomes(chat, "idle").await;
    assert!(gemini_starts(chat)[3].contains("--session-id"), "{:?}", gemini_starts(chat));
    assert_eq!(o.said(chat, "assistant").await.iter().filter(|m| m.as_str() == "tools=yes hidden=yes instructions=yes").count(), 2);
    assert!(o.said(chat, "error").await.is_empty(), "{:?}", o.said(chat, "error").await);
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_antigravity_agent_works_a_turn_at_a_time(db: PgPool) {
    let o = Office::new(db).await;
    o.until("the worker has Antigravity CLI", 20, || async { sqlx::query_scalar::<_, Option<String>>("SELECT tools ->> 'antigravity' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap().is_some() }).await;
    sqlx::query("UPDATE agents SET provider = 'antigravity' WHERE id = $1").bind(o.agent).execute(&o.db).await.unwrap();
    let worktree = |chat: Uuid| {
        let db = o.db.clone();
        async move { PathBuf::from(sqlx::query_scalar::<_, String>("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&db).await.unwrap()) }
    };
    let starts = |dir: &Path| -> Vec<String> {
        let dir = dir.to_string_lossy().into_owned();
        std::fs::read_to_string(fake_dir().join("agy-starts")).unwrap_or_default().lines().filter_map(|l| l.strip_prefix(&format!("{dir}|")).map(String::from)).collect()
    };

    // First turn: a new conversation, with the instructions, Scraptron's tools (allowed) and nothing for git to see.
    let chat = o.chat("hello").await;
    o.has_said(chat, "tools=yes private=yes hidden=yes allowed=yes instructions=yes").await;
    o.becomes(chat, "idle").await;
    let dir = worktree(chat).await;
    assert!(!starts(&dir)[0].contains("--conversation"), "{:?}", starts(&dir));
    assert!(starts(&dir)[0].contains("--mode=accept-edits"), "Accept edits, the default: {:?}", starts(&dir));
    assert!(!starts(&dir)[0].contains("hello"), "the prompt never goes on the command line");
    o.until("the tools file is put back", 10, || async { !dir.join(".agents").exists() }).await;
    assert!(o.said(chat, "assistant").await.iter().all(|m| !m.contains("(whole)")), "streamed text isn't repeated");

    // Next turn: the same conversation, without the instructions again.
    o.say(chat, "again").await;
    o.has_said(chat, "tools=yes private=yes hidden=yes allowed=yes instructions=no").await;
    o.becomes(chat, "idle").await;
    assert!(starts(&dir)[1].contains("--conversation="), "{:?}", starts(&dir));

    // Antigravity lost the conversation: it starts again, once, with the instructions.
    for f in std::fs::read_dir(fake_dir()).unwrap().flatten().filter(|f| f.file_name().to_string_lossy().starts_with("agy-known-")) {
        let _ = std::fs::remove_file(f.path());
    }
    o.say(chat, "third").await;
    o.until("a new start after the failed resume", 20, || async { starts(&dir).len() == 4 }).await;
    o.becomes(chat, "idle").await;
    assert!(!starts(&dir)[3].contains("--conversation"), "{:?}", starts(&dir));
    assert_eq!(o.said(chat, "assistant").await.iter().filter(|m| m.contains("instructions=yes")).count(), 2);
    assert!(o.said(chat, "error").await.is_empty(), "{:?}", o.said(chat, "error").await);

    // A turn that ends with no reply (a refused command ended it): nothing was done, so the turn failed, and
    // the chat says why, from what agy said on stderr. Its task won't go to review as if finished.
    o.say(chat, "REFUSED").await;
    o.until("the fifth run", 20, || async { starts(&dir).len() == 5 }).await;
    o.becomes(chat, "failed").await;
    o.until("the chat says why", 20, || async { o.said(chat, "error").await.iter().any(|m| m == "Antigravity CLI ended the turn without a reply. It said: jetski: no output produced, a tool required the command permission") }).await;
    // Auto runs commands; the other modes don't.
    assert!(!starts(&dir)[0].contains("command("), "{:?}", starts(&dir));
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_persons_mcp_servers_reach_the_agent(db: PgPool) {
    let o = Office::new(db).await;
    sqlx::query("UPDATE agents SET permission_mode = 'acceptEdits' WHERE id = $1").bind(o.agent).execute(&o.db).await.unwrap();
    let sealed = o.state.security.secrets.seal(b"ghp_secret");
    let server: Uuid = sqlx::query_scalar("INSERT INTO mcp_servers (owner_id, name, transport, command, args, secrets) VALUES ($1, 'github', 'stdio', 'npx', '{-y,server-github}', $2) RETURNING id")
        .bind(o.owner)
        .bind(serde_json::json!({ "GITHUB_TOKEN": sealed }))
        .fetch_one(&o.db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_mcp_servers (agent_id, server_id) VALUES ($1, $2)").bind(o.agent).bind(server).execute(&o.db).await.unwrap();
    let skill: Uuid = sqlx::query_scalar("INSERT INTO skills (owner_id, name, description, body, files) VALUES ($1, 'release-steps', 'Use when releasing.', 'Tag, then push.', '{\"scripts/tag.sh\": \"git tag\"}') RETURNING id").bind(o.owner).fetch_one(&o.db).await.unwrap();
    sqlx::query("INSERT INTO project_skills (project_id, skill_id) VALUES ($1, $2)").bind(o.project).bind(skill).execute(&o.db).await.unwrap();
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let args = starts(chat)[0].1.clone();
    assert!(args.contains("--allowedTools mcp__github"), "{args}");
    let cfg = args.split_whitespace().skip_while(|a| *a != "--mcp-config").nth(1).unwrap().to_string();
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&cfg).unwrap()).unwrap();
    assert_eq!(v["mcpServers"]["github"]["env"]["GITHUB_TOKEN"], "ghp_secret");
    assert_eq!(v["mcpServers"]["github"]["args"][1], "server-github");
    assert!(v["mcpServers"]["scraptron"].is_object(), "Scraptron's own stays");
    // The project's skill comes as a plugin folder for this chat.
    let plugin = args.split_whitespace().skip_while(|a| *a != "--plugin-dir").nth(1).expect("--plugin-dir").to_string();
    let md = std::fs::read_to_string(format!("{plugin}/skills/release-steps/SKILL.md")).unwrap();
    assert!(md.starts_with("---\nname: release-steps\ndescription: Use when releasing.\n---") && md.contains("Tag, then push."), "{md}");
    assert_eq!(std::fs::read_to_string(format!("{plugin}/skills/release-steps/scripts/tag.sh")).unwrap(), "git tag");
}

/// On Antigravity a server without keys goes along, allowed; one with keys stays out of the chat's folder.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn antigravity_gets_a_persons_keyless_mcp_servers(db: PgPool) {
    let o = Office::new(db).await;
    o.until("the worker has Antigravity CLI", 20, || async { sqlx::query_scalar::<_, Option<String>>("SELECT tools ->> 'antigravity' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap().is_some() }).await;
    sqlx::query("UPDATE agents SET provider = 'antigravity', permission_mode = 'acceptEdits' WHERE id = $1").bind(o.agent).execute(&o.db).await.unwrap();
    let sealed = o.state.security.secrets.seal(b"ghp_secret");
    for (name, args, secrets) in [("playwright", "{-y,@playwright/mcp@latest}", serde_json::json!({})), ("github", "{-y,server-github}", serde_json::json!({ "GITHUB_TOKEN": sealed }))] {
        let server: Uuid = sqlx::query_scalar("INSERT INTO mcp_servers (owner_id, name, transport, command, args, secrets) VALUES ($1, $2, 'stdio', 'npx', $3::text[], $4) RETURNING id").bind(o.owner).bind(name).bind(args).bind(secrets).fetch_one(&o.db).await.unwrap();
        sqlx::query("INSERT INTO agent_mcp_servers (agent_id, server_id) VALUES ($1, $2)").bind(o.agent).bind(server).execute(&o.db).await.unwrap();
    }
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let dir: String = sqlx::query_scalar("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    let line = |file: &str| std::fs::read_to_string(fake_dir().join(file)).unwrap().lines().find_map(|l| l.strip_prefix(&format!("{dir}|")).map(String::from)).unwrap();
    let servers = line("agy-servers");
    assert!(servers.contains("@playwright/mcp@latest") && servers.contains("SCRAPTRON_PM_SESSION"), "{servers}");
    assert!(!servers.contains("github") && !servers.contains("ghp_secret"), "{servers}");
    assert_eq!(servers.contains("--no-sandbox"), cfg!(target_os = "macos"), "Chrome can't start its sandbox inside the guard: {servers}");
    let args = line("agy-starts");
    assert!(args.contains("mcp(playwright/*)") && !args.contains("github"), "{args}");
}

/// A file of the owner's, not sent yet, as `POST /api/uploads` keeps it.
async fn upload(o: &Office, name: &str, data: &[u8]) -> scraptron::routes::uploads::Upload {
    use sha2::Digest;
    let sha: String = sha2::Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect();
    let id: Uuid = sqlx::query_scalar("INSERT INTO chat_uploads (user_id, name, mime, size, sha256, data) VALUES ($1, $2, 'text/plain', $3, $4, $5) RETURNING id")
        .bind(o.owner)
        .bind(name)
        .bind(data.len() as i64)
        .bind(&sha)
        .bind(data)
        .fetch_one(&o.db)
        .await
        .unwrap();
    scraptron::routes::uploads::Upload { id, name: name.into(), size: data.len() as i64, mime: "text/plain".into(), sha256: sha }
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn attached_files_reach_the_chats_folder_out_of_git(db: PgPool) {
    use scraptron::routes::sessions::{send_or_queue_files, start_chat, NewChat};
    let o = Office::new(db).await;
    // A new chat: the worker fetches the file once the worktree exists, before the agent starts.
    let brief = upload(&o, "brief.txt", b"Make it blue.").await;
    let chat = start_chat(&o.state, &o.actor, NewChat { uploads: std::slice::from_ref(&brief), ..NewChat::new(o.agent, Some(o.project), "Read the brief") }).await.unwrap();
    o.becomes(chat, "idle").await;
    let wt: String = sqlx::query_scalar("SELECT worktree FROM sessions WHERE id = $1").bind(chat).fetch_one(&o.db).await.unwrap();
    let wt = PathBuf::from(wt);
    assert_eq!(std::fs::read_to_string(wt.join(brief.path())).unwrap(), "Make it blue.");
    // The next message, to the agent's running process: placed before it hears of it.
    let more = upload(&o, "more.txt", b"And round.").await;
    send_or_queue_files(&o.state, chat, "One more", Some(o.owner), std::slice::from_ref(&more)).await.unwrap();
    o.becomes(chat, "idle").await;
    assert_eq!(std::fs::read_to_string(wt.join(more.path())).unwrap(), "And round.");
    assert_eq!(starts(chat).len(), 1, "the same process");
    // Nothing for git to commit, merge or show as a change.
    assert_eq!(git(&wt, &["status", "--porcelain"]), "");
}


#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_account_signs_in_through_the_app(db: PgPool) {
    let o = Office::new(db).await;
    let acc: Uuid = sqlx::query_scalar("INSERT INTO worker_accounts (worker_id, tool, label) VALUES ($1, 'claude', 'Work') RETURNING id").bind(o.worker).fetch_one(&o.db).await.unwrap();
    o.state.hub.account_prompts.lock().unwrap().insert(acc, Default::default());
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountLogin { account: acc, tool: "claude".into(), api_key: None });
    o.until("link", 10, || async { o.state.hub.account_prompts.lock().unwrap().get(&acc).is_some_and(|p| p.url.starts_with("https://claude.com/")) }).await;
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountCode { account: acc, code: scraptron::protocol::Secret("the-code".into()) });
    o.until("ready", 10, || async {
        let r: (String, String) = sqlx::query_as("SELECT status, email FROM worker_accounts WHERE id = $1").bind(acc).fetch_one(&o.db).await.unwrap();
        r == ("ready".into(), "work@example.com".into())
    })
    .await;
    let home = o.root.parent().unwrap().to_path_buf();
    let dir = scraptron::worker::accounts::folder(&home, acc);
    assert_eq!(std::fs::read_to_string(dir.join("signed-in")).unwrap().trim(), "the-code");
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountLogout { account: acc, tool: "claude".into(), remove: true });
    sqlx::query("UPDATE worker_accounts SET status = 'removing' WHERE id = $1").bind(acc).execute(&o.db).await.unwrap();
    o.until("removed", 10, || async { !dir.exists() }).await;
}


#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn an_antigravity_account_signs_in_and_its_chats_run_on_it(db: PgPool) {
    let o = Office::new(db).await;
    o.until("the worker has Antigravity CLI", 20, || async { sqlx::query_scalar::<_, Option<String>>("SELECT tools ->> 'antigravity' FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap().is_some() }).await;
    // Signed in as Claude Code's are: the Google link reaches the app, the pasted code goes back to agy.
    let acc: Uuid = sqlx::query_scalar("INSERT INTO worker_accounts (worker_id, tool, label) VALUES ($1, 'antigravity', 'Work') RETURNING id").bind(o.worker).fetch_one(&o.db).await.unwrap();
    o.state.hub.account_prompts.lock().unwrap().insert(acc, Default::default());
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountLogin { account: acc, tool: "antigravity".into(), api_key: None });
    o.until("link", 10, || async { o.state.hub.account_prompts.lock().unwrap().get(&acc).is_some_and(|p| p.url.starts_with("https://accounts.google.com/")) }).await;
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountCode { account: acc, code: scraptron::protocol::Secret("4/0Abc".into()) });
    o.until("ready", 10, || async {
        let r: (String, String) = sqlx::query_as("SELECT status, email FROM worker_accounts WHERE id = $1").bind(acc).fetch_one(&o.db).await.unwrap();
        r == ("ready".into(), "work@example.com".into())
    })
    .await;
    let home = o.root.parent().unwrap().to_path_buf();
    let dir = scraptron::worker::accounts::folder(&home, acc);
    // Its login is in the account's folder, never the machine's own (its home is that folder).
    assert_eq!(std::fs::read_to_string(dir.join(".gemini/antigravity-cli/antigravity-oauth-token")).unwrap(), "4/0Abc");

    // A project on it: its Antigravity chats run with the account's folder as their home.
    sqlx::query("UPDATE agents SET provider = 'antigravity' WHERE id = $1").bind(o.agent).execute(&o.db).await.unwrap();
    sqlx::query("INSERT INTO project_accounts (project_id, tool, account_id) VALUES ($1, 'antigravity', $2)").bind(o.project).bind(acc).execute(&o.db).await.unwrap();
    let chat = o.chat("WHICHHOME").await;
    o.has_said(chat, &format!("home={}", dir.display())).await;
    o.becomes(chat, "idle").await;

    // Signed out and removed: the folder, and the login in it, are gone.
    o.state.hub.send(o.worker, scraptron::protocol::ServerMsg::AccountLogout { account: acc, tool: "antigravity".into(), remove: true });
    sqlx::query("DELETE FROM project_accounts WHERE account_id = $1").bind(acc).execute(&o.db).await.unwrap();
    sqlx::query("UPDATE worker_accounts SET status = 'removing' WHERE id = $1").bind(acc).execute(&o.db).await.unwrap();
    o.until("removed", 10, || async { !dir.exists() }).await;
}

#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn a_project_on_an_account_runs_its_agents_there(db: PgPool) {
    let o = Office::new(db).await;
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    let acc: Uuid = sqlx::query_scalar("INSERT INTO worker_accounts (worker_id, tool, label, status) VALUES ($1, 'claude', 'Work', 'ready') RETURNING id").bind(o.worker).fetch_one(&o.db).await.unwrap();
    sqlx::query("INSERT INTO project_accounts (project_id, tool, account_id) VALUES ($1, 'claude', $2)").bind(o.project).bind(acc).execute(&o.db).await.unwrap();
    // The old chat's history is in the default login: it is told to start anew, and a new chat runs on Work.
    let refused = scraptron::routes::sessions::send_or_queue(&o.state, chat, "again", Some(o.owner)).await;
    assert!(refused.is_err(), "{refused:?}");
    let chat = o.chat("WHICHACCOUNT").await;
    o.becomes(chat, "idle").await;
    let home = o.root.parent().unwrap().to_path_buf();
    let dir = scraptron::worker::accounts::folder(&home, acc);
    o.has_said(chat, &format!("account={}", dir.display())).await;
}

/// Codex goes on with a thread's last model unless the next one is named: so the chat's model is, and "Default"
/// is named too.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn codex_resumes_with_the_chosen_model(db: PgPool) {
    let o = Office::new(db).await;
    o.until("the worker says what it can do", 10, || async { sqlx::query_scalar::<_, bool>("SELECT 'change_model' = ANY(can) FROM workers WHERE id = $1").bind(o.worker).fetch_one(&o.db).await.unwrap() }).await;
    sqlx::query("UPDATE agents SET provider = 'codex'").execute(&o.db).await.unwrap();
    let root = o.root.to_str().unwrap().to_string();
    // The model named each time this chat's thread was started or resumed.
    let named = || -> Vec<(String, Option<String>)> {
        let all = std::fs::read_to_string(fake_dir().join("codex-log")).unwrap_or_default();
        all.lines()
            .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
            .filter(|v| v["params"]["cwd"].as_str().is_some_and(|c| c.starts_with(&root)))
            .map(|v| (v["method"].as_str().unwrap().to_string(), v["params"]["model"].as_str().map(str::to_string)))
            .collect()
    };
    let start = |m: Option<&str>| ("thread/start".to_string(), m.map(str::to_string));
    let resume = |m: &str| ("thread/resume".to_string(), Some(m.to_string()));

    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    assert_eq!(named(), [start(None)]);
    let set = async |model: Option<&str>| {
        sqlx::query("UPDATE sessions SET model = $2, local_server = CASE WHEN $2::text IS NULL THEN NULL ELSE '' END WHERE id = $1").bind(chat).bind(model).execute(&o.db).await.unwrap();
    };
    set(Some("gpt-old")).await;
    o.say(chat, "again").await;
    o.until("resumed on the new model", 10, || async { named().len() == 2 }).await;
    o.becomes(chat, "idle").await;
    assert_eq!(named()[1], resume("gpt-old"));
    // The same model: the process goes on.
    o.say(chat, "and again").await;
    o.becomes(chat, "idle").await;
    assert_eq!(named().len(), 2);
    set(None).await;
    o.say(chat, "back").await;
    o.until("resumed on the default", 10, || async { named().len() == 3 }).await;
    assert_eq!(named()[2], resume("gpt-best"));
}

/// Claude Code too goes on with a resumed chat's last model unless one is named.
#[sqlx::test(migrator = "scraptron::MIGRATOR")]
async fn claude_goes_back_to_its_default_model(db: PgPool) {
    let o = Office::new(db).await;
    sqlx::query("UPDATE agents SET model = ''").execute(&o.db).await.unwrap();
    let chat = o.chat("hello").await;
    o.becomes(chat, "idle").await;
    assert!(!starts(chat)[0].1.contains("--model="), "{:?}", starts(chat));
    for (model, want) in [(Some("haiku"), "--model=haiku "), (None, "--model=default ")] {
        let before = starts(chat).len();
        sqlx::query("UPDATE sessions SET model = $2, local_server = CASE WHEN $2::text IS NULL THEN NULL ELSE '' END WHERE id = $1").bind(chat).bind(model).execute(&o.db).await.unwrap();
        o.say(chat, "go on").await;
        o.until("started again on it", 10, || async { starts(chat).len() == before + 1 }).await;
        assert!(starts(chat)[before].1.contains(want), "{:?}", starts(chat));
        o.becomes(chat, "idle").await;
    }
}
