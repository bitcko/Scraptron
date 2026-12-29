// SPDX-License-Identifier: Apache-2.0
//! Commands and apps that run for a chat (`run`, `read_output`, `stop_running`, `list_running`). The worker is
//! their parent, not the agent's own process, so an app is still up in the next turn, on every tool.

use std::collections::VecDeque;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

use super::Machine;
use crate::protocol::RunningApp;
use crate::worker::{guard, left};

/// Commands of one chat that may run at once.
pub const MAX_RUNNING: usize = 3;
/// How long `run` waits for the command to end or its app to answer. Below every tool's own limit on a call.
const ANSWER: Duration = Duration::from_secs(45);
/// The output kept of one command.
const KEEP: usize = 1 << 20;
/// The output one answer carries.
const SHOWN: usize = 12_000;
/// Ports given to apps, below those of emulators (`guard::EMULATORS`).
const PORTS: std::ops::Range<u16> = 5200..5440;

pub struct App {
    pub id: Uuid,
    pub command: String,
    pub port: u16,
    pub url: String,
    pub pid: u32,
    /// Its exit code (`-1` when a signal ended it), once nothing it started in the background runs either.
    pub ended: Option<i32>,
    /// It left something that went its own way (a build tool's helper): that ends with the chat.
    left: bool,
    output: Arc<Mutex<VecDeque<u8>>>,
}

impl App {
    pub fn short(&self) -> String {
        self.id.simple().to_string()[..8].to_string()
    }

    pub fn shown(&self) -> RunningApp {
        RunningApp { id: self.short(), command: self.command.clone(), url: self.url.clone(), here: false }
    }

    fn told(&self, lines: Option<usize>) -> Value {
        let mut v = json!({ "id": self.short(), "command": self.command, "status": if self.ended.is_some() { "ended" } else { "running" }, "output": tail(&self.output.lock().unwrap(), lines) });
        if let Some(code) = self.ended {
            v["exit_code"] = json!(code);
        } else if self.url.is_empty() {
            v["port"] = json!(self.port);
        } else {
            v["url"] = json!(self.url);
        }
        v
    }

    /// Whether anything of it may still run.
    pub fn lives(&self) -> bool {
        self.ended.is_none() || self.left
    }

    /// Asks it to end, with all it started; made to a moment later.
    pub fn end(&self) {
        if self.lives() {
            crate::os::end_marked(crate::os::CHAT_MARK, &self.id.to_string());
        }
        if self.ended.is_none() {
            crate::os::end_tree(self.pid, false);
            let pid = self.pid;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                // The group, not a later process with its number: a group lives only while a member does.
                crate::os::end_tree(pid, true);
            });
        }
    }
}

/// The last `lines` of what was said, without colours, cut to what one answer carries.
fn tail(out: &VecDeque<u8>, lines: Option<usize>) -> String {
    let bytes: Vec<u8> = out.iter().copied().collect();
    let text = crate::worker::accounts::plain(&String::from_utf8_lossy(&bytes)).replace('\r', "");
    let from = lines.map_or(0, |n| text.lines().count().saturating_sub(n.max(1)));
    let text = text.lines().skip(from).collect::<Vec<_>>().join("\n");
    let n = text.chars().count();
    if n <= SHOWN { text } else { format!("… (earlier output left out)\n{}", text.chars().skip(n - SHOWN).collect::<String>()) }
}

/// A port nothing listens on, not given out a moment ago.
fn free_port() -> Option<u16> {
    static NEXT: AtomicU16 = AtomicU16::new(0);
    let span = PORTS.end - PORTS.start;
    (0..span).map(|_| PORTS.start + NEXT.fetch_add(1, Ordering::Relaxed) % span).find(|p| {
        std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok() && std::net::TcpListener::bind(("0.0.0.0", *p)).is_ok()
    })
}

/// Whether something answers on this port of this machine.
async fn answers(port: u16) -> bool {
    for host in ["127.0.0.1", "::1"] {
        if matches!(tokio::time::timeout(Duration::from_millis(300), tokio::net::TcpStream::connect((host, port))).await, Ok(Ok(_))) {
            return true;
        }
    }
    false
}

/// The port an app took on its own, when it doesn't listen on the one it was given.
async fn own_port(group: u32) -> Option<u16> {
    let out = tokio::process::Command::new("lsof").args(["-nP", "-a", "-g", &group.to_string(), "-iTCP", "-sTCP:LISTEN", "-Fn"]).stderr(Stdio::null()).output().await.ok()?;
    String::from_utf8_lossy(&out.stdout).lines().find_map(|l| l.strip_prefix('n')?.rsplit(':').next()?.parse().ok())
}

impl Machine {
    pub async fn run(&self, chat: Uuid, cwd: &Path, command: &str, git: bool, phones: guard::Phones) -> Result<Value, String> {
        let command = command.trim();
        if command.is_empty() {
            return Err("Give the command to run, e.g. \"npm install\" or \"npm run dev\".".into());
        }
        let id = Uuid::new_v4();
        let output: Arc<Mutex<VecDeque<u8>>> = Arc::default();
        let port = free_port().ok_or("No free port is left on this machine for an app.")?;
        let (shell, flag) = if cfg!(windows) { ("cmd", "/C") } else { ("/bin/sh", "-c") };
        let mut cmd = guard::work_command(Path::new(shell), &self.root, cwd, git, phones);
        cmd.arg(flag)
            .arg(command)
            .current_dir(cwd)
            .env("PATH", super::path())
            .env("PORT", port.to_string())
            // No tool opens a window of its own, or waits for an answer nobody can give.
            .env("BROWSER", "none")
            .env("CI", "true")
            .env(crate::os::CHAT_MARK, id.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::os::own_group(&mut cmd);
        let mut child = {
            let mut t = self.chats.lock().unwrap();
            let apps = &mut t.entry(chat).or_default().apps;
            if apps.iter().filter(|a| a.ended.is_none()).count() >= MAX_RUNNING {
                return Err(format!("{MAX_RUNNING} commands of this chat run already. Stop one with stop_running (list_running names them)."));
            }
            // What ended long ago makes room.
            while apps.len() >= 20 {
                match apps.iter().position(|a| a.ended.is_some()) {
                    Some(i) => {
                        let a = apps.remove(i);
                        a.end();
                        left::forget(&self.root, a.id);
                    }
                    None => break,
                }
            }
            let child = cmd.spawn().map_err(|e| format!("Could not start the command: {e}"))?;
            let pid = child.id().unwrap_or(0);
            // Should this worker be killed, the next one ends it, as it does agents.
            left::note(&self.root, id, pid);
            apps.push(App { id, command: command.to_string(), port, url: String::new(), pid, ended: None, left: false, output: output.clone() });
            child
        };
        self.tell(chat);
        for pipe in [child.stdout.take().map(|p| Box::new(p) as Box<dyn tokio::io::AsyncRead + Send + Unpin>), child.stderr.take().map(|p| Box::new(p) as Box<dyn tokio::io::AsyncRead + Send + Unpin>)].into_iter().flatten() {
            tokio::spawn(keep(pipe, output.clone()));
        }
        let (me, pid) = (self.clone(), child.id().unwrap_or(0));
        tokio::spawn(async move {
            let code = child.wait().await.ok().and_then(|s| s.code()).unwrap_or(-1);
            // Its last words are on their way.
            tokio::time::sleep(Duration::from_millis(150)).await;
            // `npm run dev &`: the shell is gone, the app isn't.
            let left = loop {
                let found = tokio::task::spawn_blocking(move || crate::os::marked(crate::os::CHAT_MARK, &id.to_string())).await.unwrap_or_default();
                if !found.iter().any(|(_, group)| *group == pid) {
                    break !found.is_empty();
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            };
            me.with_app(chat, id, |a| (a.ended, a.left) = (Some(code), left));
            if !left {
                left::forget(&me.root, id);
            }
            me.tell(chat);
        });
        let since = Instant::now();
        let mut looked = Instant::now();
        while since.elapsed() < ANSWER {
            tokio::time::sleep(Duration::from_millis(200)).await;
            match self.with_app(chat, id, |a| a.ended) {
                Some(None) => {}
                _ => break,
            }
            let mut found = answers(port).await.then_some(port);
            if found.is_none() && looked.elapsed() > Duration::from_secs(2) {
                looked = Instant::now();
                found = own_port(pid).await;
            }
            if let Some(p) = found {
                self.with_app(chat, id, |a| a.url = format!("http://localhost:{p}"));
                self.tell(chat);
                break;
            }
        }
        let mut v = self.with_app(chat, id, |a| a.told(None)).ok_or("It was stopped.")?;
        if v["status"] == "running" && v["url"].is_null() {
            v["next"] = json!("It still runs. Read what it says with read_output, or stop it with stop_running.");
        }
        Ok(v)
    }

    /// The app `id` (its first characters are enough) of this chat.
    fn find(&self, chat: Uuid, id: &str) -> Result<Uuid, String> {
        let t = self.chats.lock().unwrap();
        let apps = t.get(&chat).map(|c| c.apps.as_slice()).unwrap_or_default();
        let id = id.trim();
        apps.iter().find(|a| !id.is_empty() && a.id.simple().to_string().starts_with(id)).map(|a| a.id).ok_or_else(|| "Nothing with that id runs for this chat. list_running names what does.".into())
    }

    pub async fn read_output(&self, chat: Uuid, id: &str, lines: Option<usize>) -> Result<Value, String> {
        let app = self.find(chat, id)?;
        let (known, port, pid, ended) = self.with_app(chat, app, |a| (!a.url.is_empty(), a.port, a.pid, a.ended.is_some())).ok_or("It is gone.")?;
        if !known && !ended {
            let found = if answers(port).await { Some(port) } else { own_port(pid).await };
            if let Some(p) = found {
                self.with_app(chat, app, |a| a.url = format!("http://localhost:{p}"));
                self.tell(chat);
            }
        }
        self.with_app(chat, app, |a| a.told(Some(lines.unwrap_or(100)))).ok_or_else(|| "It is gone.".into())
    }

    pub async fn stop_running(&self, chat: Uuid, id: &str) -> Result<Value, String> {
        let app = self.find(chat, id)?;
        self.with_app(chat, app, |a| a.end());
        for _ in 0..50 {
            if self.with_app(chat, app, |a| a.ended.is_some()).unwrap_or(true) {
                return Ok(json!({ "stopped": id }));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err("It didn't end yet. Look again with list_running.".into())
    }

    pub fn list_running(&self, chat: Uuid) -> Value {
        let t = self.chats.lock().unwrap();
        let apps = t.get(&chat).map(|c| c.apps.iter().map(|a| a.told(Some(5))).collect::<Vec<_>>()).unwrap_or_default();
        json!({ "running": apps })
    }

    fn with_app<T>(&self, chat: Uuid, id: Uuid, f: impl FnOnce(&mut App) -> T) -> Option<T> {
        self.chats.lock().unwrap().get_mut(&chat)?.apps.iter_mut().find(|a| a.id == id).map(f)
    }
}

async fn keep(mut from: Box<dyn tokio::io::AsyncRead + Send + Unpin>, to: Arc<Mutex<VecDeque<u8>>>) {
    let mut buf = [0u8; 8192];
    while let Ok(n) = from.read(&mut buf).await {
        if n == 0 {
            return;
        }
        let mut o = to.lock().unwrap();
        o.extend(&buf[..n]);
        let over = o.len().saturating_sub(KEEP);
        o.drain(..over);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::worker::outbox::Outbox;

    fn machine() -> (Machine, std::path::PathBuf) {
        let home = std::env::temp_dir().canonicalize().unwrap().join(format!("scraptron-machine-{}", Uuid::new_v4()));
        let cwd = home.join("workspaces/chat");
        std::fs::create_dir_all(&cwd).unwrap();
        (Machine::new(Arc::new(Outbox::default()), home.join("workspaces")), cwd)
    }

    #[tokio::test]
    async fn a_command_ends_with_its_output_and_code() {
        let (m, cwd) = machine();
        let chat = Uuid::new_v4();
        let v = m.run(chat, &cwd, "echo hello; echo oops >&2; exit 3", true, guard::Phones::Own).await.unwrap();
        assert_eq!((v["status"].as_str(), v["exit_code"].as_i64()), (Some("ended"), Some(3)), "{v}");
        let out = v["output"].as_str().unwrap();
        assert!(out.contains("hello") && out.contains("oops"), "{v}");
        assert!(m.run(chat, &cwd, "  ", true, guard::Phones::Own).await.is_err());
    }

    #[tokio::test]
    async fn an_app_stays_up_on_a_port_of_its_own_until_stopped() {
        let (m, cwd) = machine();
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        let serve = "python3 -m http.server $PORT --bind 127.0.0.1";
        let (one, two) = tokio::join!(m.run(a, &cwd, serve, true, guard::Phones::Own), m.run(b, &cwd, serve, true, guard::Phones::Own));
        let (one, two) = (one.unwrap(), two.unwrap());
        assert!(one["url"].as_str().unwrap().starts_with("http://localhost:52") && one["url"] != two["url"], "{one} {two}");
        let port: u16 = one["url"].as_str().unwrap().rsplit(':').next().unwrap().parse().unwrap();
        let id = one["id"].as_str().unwrap();
        assert!(m.stop_running(b, id).await.is_err(), "another chat's");
        m.stop_running(a, id).await.unwrap();
        assert!(!answers(port).await);
        assert_eq!(m.read_output(a, id, None).await.unwrap()["status"], "ended");
        // The other goes with its chat.
        let port: u16 = two["url"].as_str().unwrap().rsplit(':').next().unwrap().parse().unwrap();
        m.end_chat(b).await;
        for _ in 0..40 {
            if !answers(port).await { return; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("it still answers");
    }

    /// An app that takes a port of its own choosing is found there.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn an_app_that_ignores_its_port_is_found() {
        let (m, cwd) = machine();
        let own = free_port().unwrap();
        let v = m.run(Uuid::new_v4(), &cwd, &format!("python3 -m http.server {own} --bind 127.0.0.1"), true, guard::Phones::Own).await.unwrap();
        assert_eq!(v["url"], format!("http://localhost:{own}"), "{v}");
        m.end_all();
    }

    #[tokio::test]
    async fn a_chat_runs_only_so_many() {
        let (m, cwd) = machine();
        let chat = Uuid::new_v4();
        let _held: Vec<_> = (0..MAX_RUNNING).map(|_| { let (m, cwd) = (m.clone(), cwd.clone()); tokio::spawn(async move { let _ = m.run(chat, &cwd, "sleep 30", true, guard::Phones::Own).await; }) }).collect();
        tokio::time::sleep(Duration::from_millis(700)).await;
        assert!(m.run(chat, &cwd, "echo more", true, guard::Phones::Own).await.unwrap_err().contains("run already"));
        m.end_all();
    }

    /// An app in a simulator runs outside the guard: no way there without the owner's yes.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn simulators_are_closed_until_allowed() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let ask = "xcrun simctl list devices available -j | grep -c udid";
        let v = m.run(Uuid::new_v4(), &cwd, ask, true, guard::Phones::Own).await.unwrap();
        assert_ne!(v["exit_code"], 0, "{v}");
    }

    /// Without **Git and GitHub** a chat's commands read the repository, but don't commit or reach the sign-ins.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn without_git_access_commands_dont_commit() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let setup = "git init -q . && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m one";
        assert!(std::process::Command::new("sh").args(["-c", setup]).current_dir(&cwd).status().unwrap().success());
        let ask = "git log --oneline | grep -c one; git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m two && echo committed; /usr/bin/ssh -V 2>&1 | grep -c OpenSSH; echo end";
        let v = m.run(Uuid::new_v4(), &cwd, ask, false, guard::Phones::Own).await.unwrap();
        let out = v["output"].as_str().unwrap();
        assert!(out.starts_with("1\n") && !out.contains("committed") && out.ends_with("0\nend"), "{v}");
        let v = m.run(Uuid::new_v4(), &cwd, ask, true, guard::Phones::Own).await.unwrap();
        let out = v["output"].as_str().unwrap();
        assert!(out.contains("committed") && out.ends_with("1\nend"), "{v}");
    }

    /// `npm run dev &`: the shell that started it is gone, and it is still the chat's app.
    #[tokio::test]
    async fn an_app_put_in_the_background_ends_too() {
        let (m, cwd) = machine();
        let chat = Uuid::new_v4();
        let v = m.run(chat, &cwd, "python3 -m http.server $PORT --bind 127.0.0.1 &", true, guard::Phones::Own).await.unwrap();
        assert_eq!(v["status"], "running", "{v}");
        let port: u16 = v["url"].as_str().unwrap().rsplit(':').next().unwrap().parse().unwrap();
        m.stop_running(chat, v["id"].as_str().unwrap()).await.unwrap();
        assert!(!answers(port).await);
        // One that left its group is no app, but goes with the chat.
        let alone = "python3 -c 'import os,time\nif os.fork()==0:\n os.setsid(); time.sleep(300)'; echo done";
        let v = m.run(chat, &cwd, alone, true, guard::Phones::Own).await.unwrap();
        assert_eq!(v["status"], "ended", "{v}");
        let id = m.chats.lock().unwrap()[&chat].apps[1].id.to_string();
        assert_eq!(crate::os::marked(crate::os::CHAT_MARK, &id).len(), 1);
        m.end_chat(chat).await;
        for _ in 0..50 {
            if crate::os::marked(crate::os::CHAT_MARK, &id).is_empty() { return; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("it still runs");
    }

    /// The ways to a simulator, and to the person's adb server, that need no simulator service.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn phones_have_no_back_door() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let home = crate::os::home().unwrap();
        let name = format!("scraptron-test-{}", Uuid::new_v4());
        let _ = std::fs::create_dir_all("/private/tmp/idb");
        // Short: a socket's path may be 104 characters long.
        let sock = format!("/private/tmp/idb/t{}.sock", &name[15..23]);
        let l = std::os::unix::net::UnixListener::bind(&sock).unwrap();
        std::thread::spawn(move || l.incoming().for_each(drop));
        let ask = format!("nc -U {sock} </dev/null && echo reached; touch /tmp/idb/{name} && echo wrote; mkdir -p ~/Library/Developer/CoreSimulator/{name} && echo made; mkdir -p ~/Library/Developer/{name} && echo beside; echo $ANDROID_ADB_SERVER_PORT; echo end");
        let v = m.run(Uuid::new_v4(), &cwd, &ask, true, guard::Phones::Own).await.unwrap();
        let made = home.join("Library/Developer/CoreSimulator").join(&name);
        assert!(!made.exists());
        // The same is open where the owner allowed it: the rules are what closes it.
        let open = m.run(Uuid::new_v4(), &cwd, &ask, true, guard::Phones::All).await.unwrap();
        assert!(open["output"].as_str().unwrap().starts_with("reached\nwrote\n"), "{open}");
        let _ = std::fs::remove_file(&sock);
        let _ = std::fs::remove_file(format!("/private/tmp/idb/{name}"));
        let _ = std::fs::remove_dir(&made);
        let out = v["output"].as_str().unwrap();
        for w in ["reached", "wrote", "made", "beside", "5037"] {
            assert!(!out.lines().any(|l| l == w), "{w}: {out}");
        }
        assert!(out.ends_with("end"), "{out}");
        // A guest's commands don't reach an emulator; the owner's do.
        let l = guard::EMULATORS.rev().find_map(|p| std::net::TcpListener::bind(("127.0.0.1", p)).ok()).unwrap();
        let ask = format!("nc -z 127.0.0.1 {} && echo reached; echo end", l.local_addr().unwrap().port());
        for (phones, reached) in [(guard::Phones::Guest, false), (guard::Phones::Own, true)] {
            let v = m.run(Uuid::new_v4(), &cwd, &ask, true, phones).await.unwrap();
            assert_eq!(v["output"].as_str().unwrap().lines().any(|l| l == "reached"), reached, "{v}");
        }
    }

    /// An app is built for the simulator without the simulators, by hand:
    /// `SCRAPTRON_TEST_XCODE=<folder with Hello.xcodeproj> cargo test --lib real_build -- --ignored --nocapture`.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "runs a real Xcode build"]
    async fn real_build() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let from = std::env::var("SCRAPTRON_TEST_XCODE").unwrap();
        assert!(std::process::Command::new("cp").args(["-R", &format!("{from}/Hello"), &format!("{from}/Hello.xcodeproj"), &cwd.to_string_lossy()]).status().unwrap().success());
        let chat = Uuid::new_v4();
        let mut v = m.run(chat, &cwd, "xcodebuild -project Hello.xcodeproj -scheme Hello -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build", true, guard::Phones::Own).await.unwrap();
        for _ in 0..180 {
            if v["status"] == "ended" { break; }
            tokio::time::sleep(Duration::from_secs(1)).await;
            v = m.read_output(chat, v["id"].as_str().unwrap(), None).await.unwrap();
        }
        assert!(v["exit_code"] == 0 && v["output"].as_str().unwrap().contains("BUILD SUCCEEDED"), "{v}");
        m.end_chat(chat).await;
    }

    /// Another chat's browser holds its sign-ins.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn a_browsers_folder_is_closed_to_commands() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let d = std::env::temp_dir().canonicalize().unwrap().join(format!("{}{}", guard::BROWSER_DIR, Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("Cookies"), "sweet").unwrap();
        let v = m.run(Uuid::new_v4(), &cwd, &format!("cat {0}/Cookies; ls {0}; echo end", d.display()), true, guard::Phones::All).await.unwrap();
        let _ = std::fs::remove_dir_all(&d);
        let out = v["output"].as_str().unwrap();
        assert!(out.ends_with("end") && !out.contains("sweet"), "{out}");
    }

    #[test]
    fn only_the_end_of_long_output_is_shown() {
        let out: VecDeque<u8> = (0..5000).flat_map(|n| format!("line {n}\n").into_bytes()).collect();
        assert_eq!(tail(&out, Some(2)), "line 4998\nline 4999");
        let all = tail(&out, None);
        assert!(all.starts_with("… (earlier") && all.ends_with("line 4999") && all.len() < SHOWN + 100);
    }

    /// The guard, run for real: a command writes in its chat's folder, not beside it, nor in the person's home.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn a_command_writes_only_where_it_may() {
        let (m, cwd) = machine();
        guard::protect(&m.root);
        let home = crate::os::home().unwrap();
        let name = format!(".scraptron-test-{}", Uuid::new_v4());
        std::fs::write(m.root.parent().unwrap().join("token"), "secret").unwrap();
        let v = m.run(Uuid::new_v4(), &cwd, &format!("echo a > in.txt && echo inside; echo b > \"$HOME/{name}\" && echo in-home; mkdir -p ~/.cargo/bin && echo c > ~/.cargo/bin/{name} && echo in-bin; cat ../../token; echo end"), true, guard::Phones::Own).await.unwrap();
        let out = v["output"].as_str().unwrap();
        assert!(out.contains("inside") && out.trim_end().ends_with("end"), "{out}");
        assert!(!out.contains("in-home") && !out.contains("in-bin") && !out.contains("secret"), "{out}");
        assert!(!home.join(&name).exists());
    }
}
