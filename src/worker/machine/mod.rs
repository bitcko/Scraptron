// SPDX-License-Identifier: Apache-2.0
//! The machine's own abilities for agents, the same on every tool: commands and apps, a browser, phones. The
//! server has checked who asks and in which mode (`routes/machine.rs`); here it is done, and ended with the chat.

pub mod browser;
mod commands;
pub mod detect;
mod phones;

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use uuid::Uuid;

use super::guard::Phones;
use super::outbox::Outbox;
use crate::protocol::{MachineAsk, Picture, WorkerMsg};

/// What a chat started ends when it asked for nothing for this long.
const UNUSED: Duration = Duration::from_secs(2 * 3600);

struct Chat {
    apps: Vec<commands::App>,
    browser: Arc<tokio::sync::Mutex<Option<browser::Browser>>>,
    phones: Vec<phones::Phone>,
    /// When it last asked for something.
    used: Instant,
    /// Of someone the machine is shared with: it gets phones of its own only.
    guest: bool,
}

impl Default for Chat {
    fn default() -> Chat {
        Chat { apps: vec![], browser: Arc::default(), phones: vec![], used: Instant::now(), guest: false }
    }
}

#[derive(Clone)]
pub struct Machine {
    out: Arc<Outbox>,
    root: PathBuf,
    chats: Arc<Mutex<HashMap<Uuid, Chat>>>,
    /// The agents' own adb server was started.
    adb: Arc<std::sync::atomic::AtomicBool>,
}

type Answer = Result<(Value, Option<Picture>), String>;

/// A chat's own folder among the assistants'.
fn own_folder(root: &Path, chat: Uuid) -> PathBuf {
    root.join("_assistants").join(chat.simple().to_string())
}

/// Where a chat of the CEO Manager, the Product Owner or the Scrum Master runs things, when `cwd` is one of
/// their folders (`Sessions::start`).
fn assistant_folder(root: &Path, cwd: &Path, chat: Uuid) -> Option<PathBuf> {
    let home = root.parent().unwrap_or(root).canonicalize().ok()?;
    let real = cwd.canonicalize().ok()?;
    let name = real.strip_prefix(&home).ok()?.to_str()?.to_string();
    ["manager", "product-owner", "scrum-master"].contains(&name.as_str()).then(|| own_folder(root, chat))
}

impl Machine {
    pub fn new(out: Arc<Outbox>, root: PathBuf) -> Machine {
        Machine { out, root, chats: Arc::default(), adb: Arc::default() }
    }

    /// Does one tool call and tells the server.
    pub async fn answer(&self, request_id: Uuid, chat: Uuid, cwd: &str, ask: MachineAsk, git: bool, phones: Phones) {
        let r = self.act(chat, cwd, ask, git, phones).await;
        self.out.send(match r {
            Ok((data, picture)) => WorkerMsg::MachineDone { request_id, ok: true, data, picture, error: String::new() },
            Err(error) => WorkerMsg::MachineDone { request_id, ok: false, data: Value::Null, picture: None, error },
        });
    }

    async fn act(&self, chat: Uuid, cwd: &str, ask: MachineAsk, git: bool, phones: Phones) -> Answer {
        // An assistant's tool starts in a folder that all its chats share, and reads settings there: what the
        // chat runs stays out of it, in a folder of its own.
        let own = assistant_folder(&self.root, Path::new(cwd), chat);
        if let Some(d) = &own {
            tokio::fs::create_dir_all(d).await.map_err(|e| format!("Couldn't make the chat's folder: {e}"))?;
        }
        let cwd = own.as_deref().unwrap_or(Path::new(cwd));
        // A chat's folder is always one of this worker's own.
        let dir = cwd.canonicalize().ok().filter(|d| self.root.canonicalize().is_ok_and(|r| d.starts_with(&r) && *d != r)).ok_or("The chat's folder isn't on this machine any more.")?;
        let cwd = dir.as_path();
        {
            let mut t = self.chats.lock().unwrap();
            let c = t.entry(chat).or_default();
            c.used = Instant::now();
            c.guest = phones == Phones::Guest;
        }
        let plain = |v: Value| Ok((v, None));
        let seen = |p: Picture| Ok((json!({}), Some(p)));
        match ask {
            MachineAsk::Run { command } => plain(self.run(chat, cwd, &command, git, phones).await?),
            MachineAsk::ListRunning {} => plain(self.list_running(chat)),
            MachineAsk::ReadOutput { id, lines } => plain(self.read_output(chat, &id, lines).await?),
            MachineAsk::StopRunning { id } => plain(self.stop_running(chat, &id).await?),
            MachineAsk::PhoneList {} => plain(self.phone_list(chat, cwd).await?),
            MachineAsk::PhoneStart { device } => plain(self.phone_start(chat, cwd, &device).await?),
            MachineAsk::PhoneInstall { path, device } => plain(self.phone_install(chat, cwd, &path, device.as_deref(), phones == Phones::All).await?),
            MachineAsk::PhoneOpen { target, device } => plain(self.phone_open(chat, cwd, &target, device.as_deref()).await?),
            MachineAsk::PhoneScreenshot { device } => seen(self.phone_screenshot(chat, cwd, device.as_deref()).await?),
            MachineAsk::PhoneReadScreen { device } => plain(self.phone_read(chat, cwd, device.as_deref()).await?),
            MachineAsk::PhoneTap { x, y, device } => plain(self.phone_tap(chat, cwd, x, y, device.as_deref()).await?),
            MachineAsk::PhoneType { text, device } => plain(self.phone_type(chat, cwd, &text, device.as_deref()).await?),
            MachineAsk::PhoneSwipe { x, y, to_x, to_y, device } => plain(self.phone_swipe(chat, cwd, (x, y), (to_x, to_y), device.as_deref()).await?),
            MachineAsk::PhoneStop { device } => plain(self.phone_stop(chat, cwd, device.as_deref()).await?),
            ask => self.browse(chat, cwd, ask).await,
        }
    }

    async fn browse(&self, chat: Uuid, cwd: &Path, ask: MachineAsk) -> Answer {
        let slot = self.chats.lock().unwrap().entry(chat).or_default().browser.clone();
        // One step at a time, in the order they were asked.
        let mut held = slot.lock().await;
        if held.is_none() {
            if !matches!(ask, MachineAsk::BrowserOpen { .. }) {
                return Err("No page is open. Open one with browser_open.".into());
            }
            *held = Some(browser::Browser::start(&self.root, cwd).await?);
        }
        let b = held.as_mut().ok_or("The browser closed.")?;
        let r = match ask {
            MachineAsk::BrowserOpen { url, width, height } => b.open(&url, width, height).await.map(|v| (v, None)),
            MachineAsk::BrowserScreenshot { full_page } => b.screenshot(full_page).await.map(|p| (json!({}), Some(p))),
            MachineAsk::BrowserRead {} => b.read().await.map(|v| (v, None)),
            MachineAsk::BrowserClick { element, text, x, y } => b.click(element, text.as_deref(), x.zip(y)).await.map(|v| (v, None)),
            MachineAsk::BrowserType { text, element, enter } => b.type_text(&text, element, enter).await.map(|v| (v, None)),
            MachineAsk::BrowserConsole {} => b.console().await.map(|v| (v, None)),
            _ => Err("This worker doesn't know that tool.".into()),
        };
        if b.closed {
            *held = None;
        }
        r
    }

    /// Tells the server what runs for a chat.
    fn tell(&self, chat: Uuid) {
        let apps = {
            let t = self.chats.lock().unwrap();
            t.get(&chat).map(|c| c.apps.iter().filter(|a| a.ended.is_none()).map(commands::App::shown).collect()).unwrap_or_default()
        };
        self.out.send(WorkerMsg::Apps { session_id: chat, apps });
    }

    /// The same for every chat: the server forgets when it restarts.
    pub fn tell_all(&self) {
        let chats: Vec<Uuid> = self.chats.lock().unwrap().iter().filter(|(_, c)| c.apps.iter().any(|a| a.ended.is_none())).map(|(id, _)| *id).collect();
        chats.into_iter().for_each(|c| self.tell(c));
    }

    /// An assistant's chat was deleted: what it kept in its folder goes with it.
    pub async fn forget_folder(&self, chat: Uuid) {
        let _ = tokio::fs::remove_dir_all(own_folder(&self.root, chat)).await;
    }

    /// Ends all a chat started: it was deleted, its folder is removed, or it may no longer.
    pub async fn end_chat(&self, chat: Uuid) {
        let Some(c) = self.chats.lock().unwrap().remove(&chat) else { return };
        let had = c.apps.iter().any(|a| a.ended.is_none());
        self.end(c).await;
        if had {
            self.out.send(WorkerMsg::Apps { session_id: chat, apps: vec![] });
        }
    }

    async fn end(&self, c: Chat) {
        c.apps.iter().for_each(commands::App::end);
        c.apps.iter().for_each(|a| super::left::forget(&self.root, a.id));
        c.browser.lock().await.take();
        let root = self.root.clone();
        let _ = tokio::task::spawn_blocking(move || c.phones.iter().for_each(|p| p.end(&root))).await;
    }

    /// The worker ends: everything goes, without waiting for it to agree.
    pub fn end_all(&self) {
        let all: Vec<Chat> = self.chats.lock().unwrap().drain().map(|(_, c)| c).collect();
        for c in all {
            for a in c.apps.iter().filter(|a| a.lives()) {
                if a.ended.is_none() {
                    crate::os::end_tree(a.pid, true);
                }
                crate::os::end_marked(crate::os::CHAT_MARK, &a.id.to_string());
                super::left::forget(&self.root, a.id);
            }
            if let Ok(mut b) = c.browser.try_lock() {
                b.take();
            }
            c.phones.iter().for_each(|p| p.end(&self.root));
        }
        self.end_adb();
    }

    /// Ends what nobody has used for a while, from time to time.
    pub async fn watch(self) {
        loop {
            tokio::time::sleep(Duration::from_secs(300)).await;
            let old: Vec<Uuid> = self.chats.lock().unwrap().iter().filter(|(_, c)| c.used.elapsed() > UNUSED).map(|(id, _)| *id).collect();
            for chat in old {
                tracing::info!(session = %chat, "worker: ending what it left running, unused for two hours");
                self.end_chat(chat).await;
            }
        }
    }
}

/// Where programs are found: the person's own PATH as their terminal has it (a worker started at login gets a
/// bare one), and where installers put things.
pub fn path() -> &'static OsStr {
    static PATH: std::sync::OnceLock<OsString> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").iter().flat_map(std::env::split_paths).collect();
        dirs.extend(shell_path().iter().flat_map(std::env::split_paths));
        if cfg!(unix) {
            dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from));
            dirs.extend(crate::os::home().iter().flat_map(|h| [".cargo/bin", ".bun/bin", ".local/bin"].map(|d| h.join(d))));
        }
        dirs.extend(phones::android_sdk().iter().flat_map(|s| [s.join("platform-tools"), s.join("emulator")]));
        let mut seen = std::collections::HashSet::new();
        dirs.retain(|d| d.is_absolute() && seen.insert(d.clone()));
        std::env::join_paths(dirs).unwrap_or_default()
    })
}

/// PATH as the person's shell sets it up (nvm, asdf and the like do it there), when it says so within 5 seconds.
fn shell_path() -> Option<OsString> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        let shell = std::env::var_os("SHELL").filter(|s| ["zsh", "bash"].iter().any(|n| Path::new(s).ends_with(n)))?;
        let mut child = std::process::Command::new(shell)
            .args(["-ilc", "printf '\\n<PATH>%s</PATH>\\n' \"$PATH\""])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok()?;
        let mut pipe = child.stdout.take()?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut b = vec![];
            let _ = std::io::Read::read_to_end(&mut pipe, &mut b);
            let _ = tx.send(b);
        });
        let out = rx.recv_timeout(Duration::from_secs(5));
        let _ = child.kill();
        let _ = child.wait();
        let out = out.ok()?;
        let find = |t: &[u8]| out.windows(t.len()).position(|w| w == t);
        let (a, b) = (find(b"<PATH>")? + 6, find(b"</PATH>")?);
        Some(OsString::from_vec(out.get(a..b)?.to_vec()))
    }
    #[cfg(not(unix))]
    None
}
