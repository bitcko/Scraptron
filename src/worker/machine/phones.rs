// SPDX-License-Identifier: Apache-2.0
//! Phones for a chat (`phone_*`): a fresh iOS Simulator (`simctl`, touched through `idb`) or an Android emulator
//! (`emulator`, `adb`). A chat's phone is a copy of its own that goes with the chat, so the person's simulators
//! keep their apps and data. One that runs already is used only when it is named, and never stopped. Real phones
//! are never touched.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU16, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use uuid::Uuid;

use super::Machine;
use crate::protocol::Picture;
use crate::worker::{guard, left};

/// Phones of one chat at once (an iPhone and an Android).
const MAX_PHONES: usize = 2;
/// How long one answer waits for a phone to start.
const START: Duration = Duration::from_secs(45);
const STEP: Duration = Duration::from_secs(30);
/// Console ports for emulators of chats (Android Studio takes them from 5554 up). Within `guard::EMULATORS`.
const PORTS: std::ops::Range<u16> = 5600..5680;
/// The longer side of a picture of an Android screen, about.
const SIDE: f64 = 1000.0;

const NO_APPS: &str = "Installing apps on iOS Simulators is off for agents on this machine, because an app there can read all of its owner's files. The owner can allow it: Workers, Edit on this machine. Web pages open on a simulator without it.";

/// A phone this chat started.
#[derive(Clone)]
pub struct Phone {
    pub name: String,
    /// The simulator's UDID, or the emulator's serial (`emulator-5600`).
    pub id: String,
    mark: Uuid,
    /// The emulator's process.
    pid: Option<u32>,
}

/// A phone to use, by its system.
#[derive(Clone, Debug, PartialEq)]
enum Kind {
    Ios(String),
    Android(String),
}

fn kind(id: &str) -> Kind {
    if id.starts_with("emulator-") { Kind::Android(id.into()) } else { Kind::Ios(id.into()) }
}

/// One simulator as `simctl list` tells it.
#[derive(Debug, Clone, PartialEq)]
struct Sim {
    name: String,
    udid: String,
    device_type: String,
    runtime: String,
    booted: bool,
}

fn sims(list: &Value) -> Vec<Sim> {
    let mut all: Vec<Sim> = list["devices"]
        .as_object()
        .into_iter()
        .flatten()
        .flat_map(|(runtime, ds)| ds.as_array().into_iter().flatten().map(move |d| (runtime, d)))
        .filter_map(|(runtime, d)| {
            let s = |k: &str| d[k].as_str().map(str::to_string);
            Some(Sim { name: s("name")?, udid: s("udid")?, device_type: s("deviceTypeIdentifier")?, runtime: runtime.clone(), booted: d["state"] == "Booted" })
        })
        .collect();
    // The newest system first.
    all.sort_by(|a, b| system(&b.runtime).cmp(&system(&a.runtime)));
    all
}

/// `…SimRuntime.iOS-26-5` as `("iOS", [26, 5])`.
fn system(runtime: &str) -> (String, Vec<u32>) {
    let mut parts = runtime.rsplit('.').next().unwrap_or("").split('-');
    let os = parts.next().unwrap_or("").to_string();
    (os, parts.filter_map(|p| p.parse().ok()).collect())
}

fn system_text(runtime: &str) -> String {
    let (os, v) = system(runtime);
    format!("{os} {}", v.iter().map(u32::to_string).collect::<Vec<_>>().join("."))
}

/// The Android SDK of this machine.
pub fn android_sdk() -> Option<PathBuf> {
    let mut c: Vec<PathBuf> = ["ANDROID_HOME", "ANDROID_SDK_ROOT"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
    if let Some(h) = crate::os::home() {
        c.extend(["Library/Android/sdk", "Android/Sdk"].map(|d| h.join(d)));
    }
    c.extend(std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Android/Sdk")));
    c.into_iter().find(|d| d.join("platform-tools").is_dir())
}

fn android(tool: &str) -> Result<PathBuf, String> {
    let exe = if cfg!(windows) { format!("{tool}.exe") } else { tool.to_string() };
    android_sdk()
        .map(|s| s.join(if tool == "emulator" { "emulator" } else { "platform-tools" }).join(exe))
        .filter(|p| p.is_file())
        .ok_or_else(|| "This machine has no Android SDK with an emulator. Its owner can install Android Studio and make a virtual device.".into())
}

fn no_xcode() -> String {
    if cfg!(target_os = "macos") { "This Mac has no iOS Simulator. Its owner can install Xcode, open it once and add an iOS version.".into() } else { "iOS Simulators need a Mac with Xcode. This machine isn't one.".into() }
}

pub fn idb() -> Option<PathBuf> {
    crate::os::find_program("idb", vec!["/opt/homebrew/bin/idb".into(), "/usr/local/bin/idb".into()]).filter(|_| cfg!(target_os = "macos"))
}

/// Text as one word for the phone's own shell, which reads what `adb shell` is given once more.
fn word(t: &str) -> String {
    format!("'{}'", t.replace('\'', "'\\''"))
}

/// What `input text` can type, as it wants it.
fn typed(text: &str) -> Result<String, String> {
    if !text.chars().all(|c| c.is_ascii() && !c.is_ascii_control()) {
        return Err("An Android emulator types plain English letters, digits and signs only, on one line.".into());
    }
    Ok(word(&text.replace(' ', "%s")))
}

/// An app's id (`com.example.shop`): a value for a command line, never an option.
fn app_id(id: &str) -> Result<&str, String> {
    let ok = id.starts_with(|c: char| c.is_ascii_alphanumeric()) && id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if ok { Ok(id) } else { Err("Give the app's id (e.g. com.example.shop) or an address to open (https://… or the app's own myapp://…).".into()) }
}

/// An address a phone may open: no file of the machine.
fn address(url: &str) -> Result<&str, String> {
    let scheme = url.split("://").next().unwrap_or("").to_ascii_lowercase();
    let ok = scheme.starts_with(|c: char| c.is_ascii_alphabetic()) && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    if !ok || matches!(scheme.as_str(), "file" | "content") || url.len() > 4000 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("That address can't be opened on a phone.".into());
    }
    Ok(url)
}

/// The port of an address of this machine.
fn local_port(url: &str) -> Option<u16> {
    let rest = url.split_once("://")?.1.split(['/', '?', '#']).next()?;
    let (host, port) = rest.split_once(':')?;
    matches!(host, "localhost" | "127.0.0.1").then(|| port.parse().ok())?
}

/// One attribute of an XML tag, with its entities read.
fn attribute(tag: &str, name: &str) -> String {
    let Some(rest) = tag.split_once(&format!(" {name}=\"")).map(|(_, r)| r) else { return String::new() };
    rest.split('"').next().unwrap_or("").replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&#10;", " ").replace("&amp;", "&")
}

/// What an Android screen shows (`uiautomator dump`), with where to tap in the picture's pixels.
fn android_elements(xml: &str, scale: f64) -> Vec<Value> {
    xml.split("<node").skip(1).filter_map(|t| {
        let t = t.split('>').next()?;
        let (text, about) = (attribute(t, "text"), attribute(t, "content-desc"));
        let label = if text.is_empty() { about } else { text };
        let press = attribute(t, "clickable") == "true";
        let kind = attribute(t, "class").rsplit('.').next().unwrap_or("").to_string();
        // A frame around other things says nothing; a button without words may still be wanted.
        if label.is_empty() && (!press || kind.ends_with("Layout") || kind == "View") {
            return None;
        }
        let b: Vec<f64> = attribute(t, "bounds").split(['[', ']', ',']).filter_map(|n| n.parse().ok()).collect();
        let [x, y, to_x, to_y] = b[..] else { return None };
        Some(json!({ "label": label, "kind": kind, "tappable": press, "x": ((x + to_x) / 2.0 / scale).round(), "y": ((y + to_y) / 2.0 / scale).round() }))
    }).take(150).collect()
}

/// The same for an iOS screen (`idb ui describe-all`), whose picture is as big as its points.
fn ios_elements(list: &Value) -> Vec<Value> {
    list.as_array().into_iter().flatten().filter_map(|e| {
        let label = [&e["AXLabel"], &e["title"], &e["AXValue"]].into_iter().find_map(|v| v.as_str().filter(|s| !s.is_empty()))?;
        let f = |k: &str| e["frame"][k].as_f64();
        Some(json!({ "label": label, "kind": e["type"].as_str().unwrap_or(""), "value": e["AXValue"], "x": (f("x")? + f("width")? / 2.0).round(), "y": (f("y")? + f("height")? / 2.0).round() }))
    }).take(150).collect()
}

/// `Physical size: 1080x2400` (an override, when set, comes last and counts).
fn screen_size(said: &str) -> Option<(f64, f64)> {
    let (w, h) = said.lines().filter_map(|l| l.rsplit(' ').next()?.trim().split_once('x')).next_back()?;
    Some((w.parse().ok()?, h.parse().ok()?))
}

impl Machine {
    /// Runs one of the phone programs, guarded like the chat's own commands, and gives what it printed.
    async fn tool(&self, cwd: &Path, bin: &Path, args: &[&str], mark: Option<Uuid>, limit: Duration) -> Result<Vec<u8>, String> {
        let mut c = guard::work_command(bin, &self.root, cwd, false, guard::Phones::All);
        c.args(args).current_dir(cwd).env("PATH", super::path()).stdin(Stdio::null()).kill_on_drop(true);
        if let Some(m) = mark {
            // `idb` leaves a helper running for the phone: it ends with it.
            c.env(crate::os::CHAT_MARK, m.to_string());
        }
        let out = tokio::time::timeout(limit, c.output()).await.map_err(|_| "The phone didn't answer in time. Try again in a moment.".to_string())?.map_err(|e| format!("{} didn't start: {e}", bin.display()))?;
        if out.status.success() {
            return Ok(out.stdout);
        }
        let said = format!("{}\n{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout));
        let said: Vec<&str> = said.lines().map(str::trim).filter(|l| !l.is_empty()).take(4).collect();
        Err(if said.is_empty() { "The phone refused that.".into() } else { said.join(" ").chars().take(500).collect() })
    }

    async fn simctl(&self, cwd: &Path, args: &[&str], limit: Duration) -> Result<Vec<u8>, String> {
        if !cfg!(target_os = "macos") {
            return Err(no_xcode());
        }
        let args: Vec<&str> = ["simctl"].iter().chain(args).copied().collect();
        self.tool(cwd, Path::new("/usr/bin/xcrun"), &args, None, limit).await
    }

    async fn adb(&self, cwd: &Path, serial: &str, args: &[&str]) -> Result<String, String> {
        let args: Vec<&str> = ["-s", serial].iter().chain(args).copied().collect();
        self.tool(cwd, &android("adb")?, &args, None, STEP).await.map(|o| String::from_utf8_lossy(&o).into_owned())
    }

    async fn idb(&self, cwd: &Path, udid: &str, args: &[&str]) -> Result<Vec<u8>, String> {
        let bin = idb().ok_or("Touching an iOS Simulator needs idb, which this Mac doesn't have. Its owner can install it: brew install facebook/fb/idb-companion, then pipx install fb-idb. Pictures, installing and opening work without it.")?;
        let mark = self.phones().into_iter().find(|(_, p)| p.id == udid).map(|(_, p)| p.mark);
        let mut all: Vec<&str> = args.to_vec();
        all.extend(["--udid", udid]);
        // What the agent typed comes last, after the end of the options.
        if let Some(i) = all.iter().position(|a| *a == "--") {
            let words: Vec<&str> = all.drain(i..all.len() - 2).collect();
            all.extend(words);
        }
        self.tool(cwd, &bin, &all, mark, STEP).await
    }

    /// The worker ends, and with it the adb server its emulators needed.
    pub(super) fn end_adb(&self) {
        let Ok(adb) = android("adb") else { return };
        if self.adb.swap(false, Ordering::Relaxed) {
            let _ = guard::work_command(&adb, &self.root, &self.root, false, guard::Phones::Own).as_std_mut().arg("kill-server").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        }
    }

    async fn all_sims(&self, cwd: &Path) -> Result<Vec<Sim>, String> {
        let out = self.simctl(cwd, &["list", "devices", "available", "-j"], STEP).await.map_err(|_| no_xcode())?;
        Ok(sims(&serde_json::from_slice(&out).unwrap_or_default()))
    }

    async fn avds(&self, cwd: &Path) -> Result<Vec<String>, String> {
        let out = self.tool(cwd, &android("emulator")?, &["-list-avds"], None, STEP).await?;
        // It may print notices too.
        Ok(String::from_utf8_lossy(&out).lines().map(str::trim).filter(|l| !l.is_empty() && !l.contains([' ', '|'])).map(str::to_string).collect())
    }

    /// Every phone chats started, with whose it is.
    fn phones(&self) -> Vec<(Uuid, Phone)> {
        self.chats.lock().unwrap().iter().flat_map(|(c, t)| t.phones.iter().map(|p| (*c, p.clone()))).collect()
    }

    fn guest(&self, chat: Uuid) -> bool {
        self.chats.lock().unwrap().get(&chat).is_some_and(|c| c.guest)
    }

    pub async fn phone_list(&self, chat: Uuid, cwd: &Path) -> Result<Value, String> {
        let (ios, droid) = tokio::join!(self.all_sims(cwd), self.avds(cwd));
        let all = self.phones();
        let mut can: Vec<Value> = vec![];
        let mut running: Vec<Value> = vec![];
        for s in ios.iter().flatten().filter(|s| !all.iter().any(|(_, p)| p.id == s.udid)) {
            let v = json!({ "device": s.name, "system": system_text(&s.runtime) });
            if s.booted {
                running.push(json!({ "device": s.name, "id": s.udid, "system": system_text(&s.runtime) }));
            }
            if !can.contains(&v) {
                can.push(v);
            }
        }
        can.truncate(60);
        can.extend(droid.iter().flatten().map(|n| json!({ "device": n, "system": "Android" })));
        let mine: Vec<Value> = all.iter().filter(|(c, _)| *c == chat).map(|(_, p)| json!({ "device": p.name, "id": p.id })).collect();
        let mut v = json!({ "yours": mine, "can_start": can });
        // What the person has open there is not for people the machine is shared with.
        if !self.guest(chat) {
            v["running_already"] = json!(running);
        }
        let missing: Vec<String> = [ios.err(), droid.err()].into_iter().flatten().collect();
        if !missing.is_empty() {
            v["missing"] = json!(missing);
        }
        Ok(v)
    }

    pub async fn phone_start(&self, chat: Uuid, cwd: &Path, device: &str) -> Result<Value, String> {
        let device = device.trim();
        let mine = |m: &Machine| m.phones().into_iter().filter(|(c, _)| *c == chat).map(|(_, p)| p).collect::<Vec<_>>();
        if let Some(p) = mine(self).into_iter().find(|p| p.id == device || p.name.eq_ignore_ascii_case(device)) {
            return self.wait_started(cwd, &p).await;
        }
        if mine(self).len() >= MAX_PHONES {
            return Err(format!("This chat has {MAX_PHONES} phones already. Stop one with phone_stop."));
        }
        let (ios, droid) = tokio::join!(self.all_sims(cwd), self.avds(cwd));
        let mark = Uuid::new_v4();
        let phone = if let Some(s) = ios.iter().flatten().find(|s| s.name.eq_ignore_ascii_case(device) || s.udid == device) {
            // Written down first: should this worker be killed, the next one deletes it.
            left::note_simulator(&self.root, mark);
            let out = self.simctl(cwd, &["create", &left::simulator_name(mark), &s.device_type, &s.runtime], STEP).await?;
            let id = String::from_utf8_lossy(&out).trim().to_string();
            Phone { name: s.name.clone(), id, mark, pid: None }
        } else if let Some(name) = droid.iter().flatten().find(|n| n.eq_ignore_ascii_case(device)) {
            self.start_emulator(cwd, name, mark).await?
        } else {
            let why = [ios.err(), droid.err()].into_iter().flatten().collect::<Vec<_>>().join(" ");
            return Err(format!("No phone called \"{device}\" is on this machine. phone_list names them. {why}").trim_end().to_string());
        };
        if let Some(phone) = self.hold(chat, phone.clone()) {
            let root = self.root.clone();
            let _ = tokio::task::spawn_blocking(move || phone.end(&root)).await;
            return Err("The chat was stopped.".into());
        }
        if let Kind::Ios(id) = kind(&phone.id) {
            if let Err(e) = self.simctl(cwd, &["boot", &id], START).await {
                self.phone_stop(chat, cwd, Some(&id)).await.ok();
                return Err(e);
            }
        }
        self.wait_started(cwd, &phone).await
    }

    /// Makes the phone the chat's. Given back when the chat ended while it was made: nobody else would end it.
    fn hold(&self, chat: Uuid, phone: Phone) -> Option<Phone> {
        match self.chats.lock().unwrap().get_mut(&chat) {
            Some(c) => c.phones.push(phone),
            None => return Some(phone),
        }
        None
    }

    async fn start_emulator(&self, cwd: &Path, name: &str, mark: Uuid) -> Result<Phone, String> {
        let adb = android("adb")?;
        let quiet = |mut c: tokio::process::Command| async move {
            let _ = tokio::time::timeout(STEP, c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status()).await;
        };
        // The key emulators ask for, on a machine that never used adb: written before the guard, which closes it.
        if let Some(key) = crate::os::home().map(|h| h.join(".android/adbkey")).filter(|k| !k.exists()) {
            let _ = key.parent().map(std::fs::create_dir_all);
            let mut c = tokio::process::Command::new(&adb);
            guard::scrub(&mut c);
            c.arg("keygen").arg(&key);
            quiet(c).await;
        }
        // Agents' own adb server, inside the guard: it connects phones to ports of this machine for whoever asks.
        self.adb.store(true, Ordering::Relaxed);
        let mut server = guard::work_command(&adb, &self.root, cwd, false, guard::Phones::Own);
        server.arg("start-server");
        quiet(server).await;
        let port = emulator_port().ok_or("Too many emulators run on this machine.")?;
        let mut c = guard::work_command(&android("emulator")?, &self.root, cwd, false, guard::Phones::Own);
        // Read-only: what the chat does there is gone with it, and the person's device stays as it is.
        c.args(["-avd", name, "-read-only", "-no-window", "-no-audio", "-no-boot-anim", "-port", &port.to_string()])
            .current_dir(cwd)
            .env(crate::os::CHAT_MARK, mark.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        crate::os::own_group(&mut c);
        let mut child = c.spawn().map_err(|e| format!("Could not start the emulator: {e}"))?;
        let pid = child.id().unwrap_or(0);
        left::note(&self.root, mark, pid);
        tokio::spawn(async move { child.wait().await });
        Ok(Phone { name: name.to_string(), id: format!("emulator-{port}"), mark, pid: Some(pid) })
    }

    async fn wait_started(&self, cwd: &Path, p: &Phone) -> Result<Value, String> {
        let since = Instant::now();
        let ready = match kind(&p.id) {
            Kind::Ios(id) => self.simctl(cwd, &["bootstatus", &id], START).await.is_ok(),
            Kind::Android(id) => loop {
                if self.adb(cwd, &id, &["shell", "getprop", "sys.boot_completed"]).await.is_ok_and(|o| o.trim() == "1") {
                    break true;
                }
                if since.elapsed() > START {
                    break false;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            },
        };
        Ok(match ready {
            true => json!({ "device": p.name, "id": p.id, "status": "ready" }),
            false => json!({ "device": p.name, "id": p.id, "status": "starting", "next": "It is still starting. Call phone_start with the same device again to wait for it." }),
        })
    }

    /// The phone a call is about: the named one, else the chat's own.
    async fn phone(&self, chat: Uuid, cwd: &Path, device: Option<&str>) -> Result<Kind, String> {
        let all = self.phones();
        let Some(d) = device.map(str::trim).filter(|d| !d.is_empty()) else {
            let mine: Vec<&Phone> = all.iter().filter(|(c, _)| *c == chat).map(|(_, p)| p).collect();
            return match mine[..] {
                [p] => Ok(kind(&p.id)),
                [] => Err("This chat has no phone yet. See phone_list, then start one with phone_start.".into()),
                _ => Err("This chat has more than one phone. Say which with device.".into()),
            };
        };
        let named = |p: &Phone| p.id == d || p.name.eq_ignore_ascii_case(d);
        if let Some((_, p)) = all.iter().find(|(c, p)| *c == chat && named(p)) {
            return Ok(kind(&p.id));
        }
        if all.iter().any(|(_, p)| p.id == d) {
            return Err("Another chat uses that phone. Start one of your own with phone_start.".into());
        }
        if self.guest(chat) {
            return Err("On a machine shared with you, a chat uses phones it started itself. Start one with phone_start.".into());
        }
        if d.strip_prefix("emulator-").is_some_and(|n| n.parse::<u16>().is_ok()) {
            return Ok(Kind::Android(d.into()));
        }
        let running = self.all_sims(cwd).await?.into_iter().find(|s| s.booted && (s.udid == d || s.name.eq_ignore_ascii_case(d)) && !all.iter().any(|(_, p)| p.id == s.udid));
        running.map(|s| Kind::Ios(s.udid)).ok_or_else(|| format!("\"{d}\" doesn't run. Start it with phone_start."))
    }

    pub async fn phone_install(&self, chat: Uuid, cwd: &Path, path: &str, device: Option<&str>, simulators: bool) -> Result<Value, String> {
        let phone = self.phone(chat, cwd, device).await?;
        let real = |p: &Path| p.canonicalize().ok();
        let file = real(&cwd.join(path)).ok_or_else(|| format!("There is no {path} in the chat's folder. Build the app first."))?;
        let built = crate::os::home().map(|h| h.join("Library/Developer/Xcode/DerivedData")).and_then(|d| real(&d));
        if !real(cwd).into_iter().chain(built).any(|d| file.starts_with(d)) {
            return Err("Only an app built in the chat's folder (or Xcode's DerivedData) can be installed.".into());
        }
        let name = file.to_string_lossy().into_owned();
        match phone {
            Kind::Ios(_) if !simulators => Err(NO_APPS.into()),
            Kind::Ios(id) => {
                if !name.ends_with(".app") {
                    return Err("An iOS Simulator takes an .app folder built for the simulator (xcodebuild -sdk iphonesimulator).".into());
                }
                self.simctl(cwd, &["install", &id, &name], Duration::from_secs(55)).await?;
                let info = file.join("Info.plist").to_string_lossy().into_owned();
                let app = self.tool(cwd, Path::new("/usr/bin/plutil"), &["-extract", "CFBundleIdentifier", "raw", "-o", "-", &info], None, STEP).await?;
                Ok(json!({ "installed": String::from_utf8_lossy(&app).trim(), "next": "Open it with phone_open." }))
            }
            Kind::Android(id) => {
                if !name.ends_with(".apk") {
                    return Err("An Android emulator takes an .apk file.".into());
                }
                let args = ["-s", &id, "install", "-r", "-t", "-g", &name];
                self.tool(cwd, &android("adb")?, &args, None, Duration::from_secs(55)).await?;
                Ok(json!({ "installed": path, "next": "Open it with phone_open and its application id." }))
            }
        }
    }

    pub async fn phone_open(&self, chat: Uuid, cwd: &Path, target: &str, device: Option<&str>) -> Result<Value, String> {
        let target = target.trim();
        let url = target.contains("://");
        let target = if url { address(target)? } else { app_id(target)? };
        match self.phone(chat, cwd, device).await? {
            Kind::Ios(id) if url => drop(self.simctl(cwd, &["openurl", &id, target], STEP).await?),
            Kind::Ios(id) => drop(self.simctl(cwd, &["launch", "--terminate-running-process", &id, target], STEP).await?),
            Kind::Android(id) if url => {
                // The emulator's own localhost is another machine: this port leads here.
                if let Some(p) = local_port(target) {
                    if guard::closed_ports().contains(&p) {
                        return Err("That port isn't open to agents.".into());
                    }
                    let p = format!("tcp:{p}");
                    self.adb(cwd, &id, &["reverse", &p, &p]).await?;
                }
                let said = self.adb(cwd, &id, &["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", &word(target)]).await?;
                if said.contains("Error") {
                    return Err("Nothing on the phone opens that address.".into());
                }
            }
            Kind::Android(id) => {
                let said = self.adb(cwd, &id, &["shell", "monkey", "-p", target, "-c", "android.intent.category.LAUNCHER", "1"]).await.map_err(|_| format!("{target} isn't on the phone, or has no screen to open."))?;
                if said.contains("No activities found") {
                    return Err(format!("{target} isn't on the phone, or has no screen to open."));
                }
            }
        }
        // What it draws first.
        tokio::time::sleep(Duration::from_secs(2)).await;
        Ok(json!({ "opened": target, "next": "Look at it with phone_screenshot." }))
    }

    /// How many of an Android screen's pixels one of its picture's stands for.
    async fn scale(&self, cwd: &Path, serial: &str) -> f64 {
        if !Path::new("/usr/bin/sips").is_file() {
            return 1.0;
        }
        let size = self.adb(cwd, serial, &["shell", "wm", "size"]).await.ok().and_then(|o| screen_size(&o));
        size.map_or(1.0, |(w, h)| (w.max(h) / SIDE).max(1.0))
    }

    pub async fn phone_screenshot(&self, chat: Uuid, cwd: &Path, device: Option<&str>) -> Result<Picture, String> {
        let phone = self.phone(chat, cwd, device).await?;
        let dir = std::env::temp_dir().join(format!("scraptron-phone-{}", Uuid::new_v4()));
        crate::os::make_private_dir(&dir).map_err(|e| format!("Could not keep the picture: {e}"))?;
        let r = self.shot(cwd, &phone, &dir).await;
        let _ = std::fs::remove_dir_all(&dir);
        let (mime, data) = r?;
        Ok(Picture { mime: mime.into(), data: crate::b64::encode(&data) })
    }

    async fn shot(&self, cwd: &Path, phone: &Kind, dir: &Path) -> Result<(&'static str, Vec<u8>), String> {
        let (raw, out) = (dir.join("raw.png"), dir.join("shot.jpg"));
        let (raw_name, out_name) = (raw.to_string_lossy().into_owned(), out.to_string_lossy().into_owned());
        let width = match phone {
            Kind::Ios(id) => {
                self.simctl(cwd, &["io", id, "screenshot", "--type=png", &raw_name], STEP).await?;
                let px = png_size(&std::fs::read(&raw).unwrap_or_default()).ok_or("The phone gave no picture.")?.0;
                // As wide as the screen's points, which taps are given in.
                match self.idb(cwd, id, &["describe", "--json"]).await.ok().and_then(|o| serde_json::from_slice::<Value>(&o).ok()).and_then(|v| v["screen_dimensions"]["width_points"].as_u64()) {
                    Some(points) if points > 0 => points as u32,
                    _ => px / 2,
                }
            }
            Kind::Android(id) => {
                let args = ["-s", id, "exec-out", "screencap", "-p"];
                let png = self.tool(cwd, &android("adb")?, &args, None, STEP).await?;
                let px = png_size(&png).ok_or("The phone gave no picture.")?.0;
                let scale = self.scale(cwd, id).await;
                if scale <= 1.0 {
                    return Ok(("image/png", png));
                }
                std::fs::write(&raw, png).map_err(|e| format!("Could not keep the picture: {e}"))?;
                (f64::from(px) / scale).round() as u32
            }
        };
        self.tool(cwd, Path::new("/usr/bin/sips"), &["-s", "format", "jpeg", "-s", "formatOptions", "75", "--resampleWidth", &width.max(1).to_string(), &raw_name, "--out", &out_name], None, STEP).await?;
        Ok(("image/jpeg", std::fs::read(&out).map_err(|_| "The phone gave no picture.")?))
    }

    pub async fn phone_read(&self, chat: Uuid, cwd: &Path, device: Option<&str>) -> Result<Value, String> {
        let phone = self.phone(chat, cwd, device).await?;
        // An app that is just opening shows nothing yet, or isn't there for the reader.
        let since = Instant::now();
        loop {
            let read = self.elements(cwd, &phone).await;
            if since.elapsed() > Duration::from_secs(30) || read.as_ref().is_ok_and(|e| !e.is_empty()) || idb().is_none() && matches!(phone, Kind::Ios(_)) {
                return match read? {
                    e if e.is_empty() => Err("The screen can't be read as text now: it is still busy, or shows no text. Look at it with phone_screenshot, or try again in a moment.".into()),
                    e => Ok(json!({ "elements": e })),
                };
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    async fn elements(&self, cwd: &Path, phone: &Kind) -> Result<Vec<Value>, String> {
        Ok(match phone {
            Kind::Ios(id) => ios_elements(&serde_json::from_slice(&self.idb(cwd, id, &["ui", "describe-all"]).await?).unwrap_or_default()),
            Kind::Android(id) => {
                let xml = self.adb(cwd, id, &["exec-out", "uiautomator", "dump", "/dev/tty"]).await?;
                android_elements(&xml, self.scale(cwd, id).await)
            }
        })
    }

    pub async fn phone_tap(&self, chat: Uuid, cwd: &Path, x: f64, y: f64, device: Option<&str>) -> Result<Value, String> {
        match self.phone(chat, cwd, device).await? {
            Kind::Ios(id) => drop(self.idb(cwd, &id, &["ui", "tap", "--", &whole(x, 1.0)?, &whole(y, 1.0)?]).await?),
            Kind::Android(id) => {
                let s = self.scale(cwd, &id).await;
                self.adb(cwd, &id, &["shell", "input", "tap", &whole(x, s)?, &whole(y, s)?]).await?;
            }
        }
        settled(json!({ "tapped": [x, y] })).await
    }

    pub async fn phone_swipe(&self, chat: Uuid, cwd: &Path, from: (f64, f64), to: (f64, f64), device: Option<&str>) -> Result<Value, String> {
        match self.phone(chat, cwd, device).await? {
            Kind::Ios(id) => drop(self.idb(cwd, &id, &["ui", "swipe", "--duration", "0.3", "--", &whole(from.0, 1.0)?, &whole(from.1, 1.0)?, &whole(to.0, 1.0)?, &whole(to.1, 1.0)?]).await?),
            Kind::Android(id) => {
                let s = self.scale(cwd, &id).await;
                self.adb(cwd, &id, &["shell", "input", "swipe", &whole(from.0, s)?, &whole(from.1, s)?, &whole(to.0, s)?, &whole(to.1, s)?, "300"]).await?;
            }
        }
        settled(json!({ "swiped": true })).await
    }

    pub async fn phone_type(&self, chat: Uuid, cwd: &Path, text: &str, device: Option<&str>) -> Result<Value, String> {
        if text.is_empty() || text.len() > 2000 {
            return Err("Give 1 to 2000 characters to type.".into());
        }
        match self.phone(chat, cwd, device).await? {
            Kind::Ios(id) => drop(self.idb(cwd, &id, &["ui", "text", "--", text]).await?),
            Kind::Android(id) => drop(self.adb(cwd, &id, &["shell", "input", "text", &typed(text)?]).await?),
        }
        settled(json!({ "typed": text.chars().count() })).await
    }

    pub async fn phone_stop(&self, chat: Uuid, _cwd: &Path, device: Option<&str>) -> Result<Value, String> {
        let d = device.map(str::trim).filter(|d| !d.is_empty());
        let gone: Vec<Phone> = {
            let mut t = self.chats.lock().unwrap();
            let Some(c) = t.get_mut(&chat) else { return Err("This chat has no phone.".into()) };
            let (gone, kept) = c.phones.drain(..).partition(|p| d.is_none_or(|d| p.id == d || p.name.eq_ignore_ascii_case(d)));
            c.phones = kept;
            gone
        };
        if gone.is_empty() {
            return Err("This chat didn't start that phone, so it can't stop it.".into());
        }
        let root = self.root.clone();
        let names: Vec<String> = gone.iter().map(|p| p.name.clone()).collect();
        let _ = tokio::task::spawn_blocking(move || gone.iter().for_each(|p| p.end(&root))).await;
        Ok(json!({ "stopped": names }))
    }
}

/// Two ports nothing listens on, not given to another chat a moment ago.
fn emulator_port() -> Option<u16> {
    static NEXT: AtomicU16 = AtomicU16::new(0);
    let pairs = PORTS.len() as u16 / 2;
    (0..pairs).map(|_| PORTS.start + NEXT.fetch_add(1, Ordering::Relaxed) % pairs * 2).find(|p| [*p, p + 1].iter().all(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok()))
}

impl Phone {
    /// Ends it and all it left. Takes a moment (a simulator is deleted): off the runtime.
    pub fn end(&self, root: &Path) {
        if let Some(pid) = self.pid {
            crate::os::end_tree(pid, true);
        }
        crate::os::end_marked(crate::os::CHAT_MARK, &self.mark.to_string());
        if self.pid.is_none() {
            left::delete_simulator(self.mark);
        }
        left::forget(root, self.mark);
    }
}

async fn settled(v: Value) -> Result<Value, String> {
    tokio::time::sleep(Duration::from_millis(500)).await;
    Ok(v)
}

/// A place on the screen as a whole number for a command line.
fn whole(n: f64, scale: f64) -> Result<String, String> {
    let n = (n * scale).round();
    if (0.0..=10_000.0).contains(&n) { Ok(format!("{n:.0}")) } else { Err("That place isn't on the screen. Take x and y from the last picture or phone_read_screen.".into()) }
}

/// Width and height of a PNG, from its header.
fn png_size(b: &[u8]) -> Option<(u32, u32)> {
    let n = |i: usize| Some(u32::from_be_bytes(b.get(i..i + 4)?.try_into().ok()?));
    if !b.starts_with(b"\x89PNG") { return None }
    Some((n(16)?, n(20)?)).filter(|(w, h)| *w > 0 && *h > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simulators_are_listed_newest_first() {
        let d = |n: &str, s: &str| json!({ "name": n, "udid": format!("U-{n}"), "state": s, "deviceTypeIdentifier": "T" });
        let v = json!({ "devices": { "com.apple.CoreSimulator.SimRuntime.iOS-9-3": [d("Old", "Shutdown")], "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [d("New", "Booted")] } });
        let s = sims(&v);
        assert_eq!((s[0].name.as_str(), s[0].booted, system_text(&s[0].runtime).as_str()), ("New", true, "iOS 26.5"));
        assert_eq!(s[1].name, "Old");
        assert!(sims(&json!({})).is_empty());
    }

    #[test]
    fn what_reaches_a_phones_shell_is_one_word() {
        assert_eq!(typed("a b'; rm -rf /").unwrap(), "'a%sb'\\'';%srm%s-rf%s/'");
        assert!(typed("é").is_err() && typed("a\nb").is_err());
        assert!(app_id("com.example.shop-2").is_ok());
        for bad in ["-p", "", "a b", "a;b", "$(x)"] {
            assert!(app_id(bad).is_err(), "{bad}");
        }
        assert!(address("https://a.b/c?d=1").is_ok() && address("myapp://home").is_ok());
        for bad in ["file:///etc/passwd", "FILE:///x", "content://x", "-a://x", "http://a b"] {
            assert!(address(bad).is_err(), "{bad}");
        }
        assert!(whole(-1.0, 1.0).is_err() && whole(f64::NAN, 1.0).is_err());
        assert_eq!(whole(100.4, 2.4).unwrap(), "241");
    }

    #[test]
    fn a_screen_is_read_in_the_pictures_pixels() {
        let xml = r#"<?xml version="1.0"?><hierarchy><node index="0" text="" content-desc="" clickable="false" class="a.b.Frame" bounds="[0,0][1080,2400]"><node index="1" text="Save &amp; go" content-desc="" clickable="true" class="android.widget.Button" bounds="[100,200][300,400]" /></node></hierarchy>"#;
        assert_eq!(android_elements(xml, 2.0), vec![json!({ "label": "Save & go", "kind": "Button", "tappable": true, "x": 100.0, "y": 150.0 })]);
        let ios = json!([{ "AXLabel": "Sign in", "type": "Button", "frame": { "x": 10, "y": 20, "width": 100, "height": 40 } }, { "AXLabel": null, "frame": {} }]);
        assert_eq!(ios_elements(&ios)[0]["x"], 60.0);
        assert_eq!(screen_size("Physical size: 1080x2400\nOverride size: 540x1200\n"), Some((540.0, 1200.0)));
        assert_eq!(local_port("http://localhost:5200/a"), Some(5200));
        assert_eq!(local_port("https://example.com:80"), None);
    }

    #[tokio::test]
    async fn a_guest_gets_phones_of_its_own_only() {
        let (m, cwd) = place();
        let (guest, owner) = (Uuid::new_v4(), Uuid::new_v4());
        m.chats.lock().unwrap().entry(guest).or_default().guest = true;
        assert!(m.phone(guest, &cwd, Some("emulator-5554")).await.unwrap_err().contains("shared with you"));
        assert_eq!(m.phone(owner, &cwd, Some("emulator-5554")).await.unwrap(), Kind::Android("emulator-5554".into()));
    }

    #[test]
    fn a_phone_made_too_late_is_given_back_and_ports_differ() {
        let (m, _) = place();
        let chat = Uuid::new_v4();
        let phone = Phone { name: "Pixel".into(), id: "emulator-5600".into(), mark: Uuid::new_v4(), pid: None };
        assert!(m.hold(chat, phone.clone()).is_some() && m.phones().is_empty());
        m.chats.lock().unwrap().entry(chat).or_default();
        assert!(m.hold(chat, phone).is_none() && m.phones().len() == 1);
        assert_ne!(emulator_port().unwrap(), emulator_port().unwrap());
    }

    /// Real phones of this machine, by hand: `SCRAPTRON_TEST_APP=…/Hello.app cargo test --lib real_ -- --ignored --nocapture`.
    /// Takes an iOS app with an "Add one" button that counts.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "starts a real simulator"]
    async fn real_iphone() {
        let (m, cwd) = place();
        let chat = Uuid::new_v4();
        m.chats.lock().unwrap().entry(chat).or_default();
        let app = std::env::var("SCRAPTRON_TEST_APP").unwrap();
        assert!(std::process::Command::new("cp").args(["-R", &app, &cwd.to_string_lossy()]).status().unwrap().success());
        let name = Path::new(&app).file_name().unwrap().to_string_lossy().into_owned();
        let t = Instant::now();
        let mut v = m.phone_start(chat, &cwd, "iPhone 17 Pro").await.unwrap();
        while v["status"] == "starting" {
            v = m.phone_start(chat, &cwd, "iPhone 17 Pro").await.unwrap();
        }
        println!("ready in {:?}: {v}", t.elapsed());
        assert!(m.phone_install(chat, &cwd, &name, None, false).await.unwrap_err().contains("off for agents"));
        assert!(m.phone_install(chat, &cwd, "/Applications/Safari.app", None, true).await.unwrap_err().contains("Only an app built"));
        let v = m.phone_install(chat, &cwd, &name, None, true).await.unwrap();
        let id = v["installed"].as_str().unwrap().to_string();
        m.phone_open(chat, &cwd, &id, None).await.unwrap();
        let seen = m.phone_read(chat, &cwd, None).await.unwrap();
        println!("{seen}");
        let b = seen["elements"].as_array().unwrap().iter().find(|e| e["label"] == "Add one").unwrap();
        m.phone_tap(chat, &cwd, b["x"].as_f64().unwrap(), b["y"].as_f64().unwrap(), None).await.unwrap();
        assert!(m.phone_read(chat, &cwd, None).await.unwrap().to_string().contains("count 1"));
        let p = m.phone_screenshot(chat, &cwd, None).await.unwrap();
        std::fs::write(std::env::temp_dir().join("scraptron-iphone.jpg"), crate::b64::decode(&p.data).unwrap()).unwrap();
        let udid = m.phones()[0].1.id.clone();
        m.phone_stop(chat, &cwd, None).await.unwrap();
        assert!(!m.all_sims(&cwd).await.unwrap().iter().any(|s| s.udid == udid), "deleted");
    }

    #[tokio::test]
    #[ignore = "starts a real emulator"]
    async fn real_android() {
        let (m, cwd) = place();
        let chat = Uuid::new_v4();
        m.chats.lock().unwrap().entry(chat).or_default();
        let name = std::env::var("SCRAPTRON_TEST_AVD").unwrap();
        let t = Instant::now();
        if name.starts_with("emulator-") {
            // One that runs already, by its name.
            println!("{}", m.phone_read(chat, &cwd, Some(&name)).await.unwrap());
            return;
        }
        let mut v = m.phone_start(chat, &cwd, &name).await.unwrap();
        while v["status"] == "starting" && t.elapsed() < Duration::from_secs(150) {
            v = m.phone_start(chat, &cwd, &name).await.unwrap();
        }
        println!("ready in {:?}: {v}", t.elapsed());
        // The phone's adb server connects it to a socket of this machine, but not to Docker's (here a stand-in).
        #[cfg(target_os = "macos")]
        {
            let dir = std::path::PathBuf::from(format!("/private/tmp/sc-{}", &Uuid::new_v4().simple().to_string()[..8]));
            std::fs::create_dir_all(&dir).unwrap();
            for f in ["plain.sock", "docker.sock"] {
                let l = std::os::unix::net::UnixListener::bind(dir.join(f)).unwrap();
                std::thread::spawn(move || l.incoming().flatten().for_each(|mut c| drop(std::io::Write::write_all(&mut c, b"reached\n"))));
            }
            let (adb, id) = (android("adb").unwrap(), v["id"].as_str().unwrap().to_string());
            let mut said = vec![];
            for f in ["plain.sock", "docker.sock"] {
                let a = format!("'{}' -s {id}", adb.display());
                let ask = format!("{a} reverse tcp:7001 localfilesystem:{}/{f}; {a} shell 'sleep 1 | nc -w 2 127.0.0.1 7001'; echo end", dir.display());
                said.push(m.run(chat, &cwd, &ask, true, guard::Phones::Own).await.unwrap()["output"].as_str().unwrap().to_string());
            }
            println!("{said:?}");
            assert!(said[0].contains("reached") && !said[1].contains("reached") && said[1].ends_with("end"), "{said:?}");
            let _ = std::fs::remove_dir_all(&dir);
        }
        m.phone_open(chat, &cwd, "com.android.settings", None).await.unwrap();
        let seen = m.phone_read(chat, &cwd, None).await.unwrap();
        println!("{seen}");
        let e = seen["elements"].as_array().unwrap().iter().find(|e| e["label"].as_str().unwrap().starts_with("Search")).unwrap();
        m.phone_tap(chat, &cwd, e["x"].as_f64().unwrap(), e["y"].as_f64().unwrap(), None).await.unwrap();
        tokio::time::sleep(Duration::from_secs(2)).await;
        m.phone_type(chat, &cwd, "bat it's", None).await.unwrap();
        assert!(m.phone_read(chat, &cwd, None).await.unwrap().to_string().contains("bat it's"));
        let p = m.phone_screenshot(chat, &cwd, None).await.unwrap();
        std::fs::write(std::env::temp_dir().join("scraptron-android.jpg"), crate::b64::decode(&p.data).unwrap()).unwrap();
        m.phone_stop(chat, &cwd, None).await.unwrap();
        assert!(m.phone_screenshot(chat, &cwd, None).await.unwrap_err().contains("no phone"));
        m.end_all();
        assert!(std::net::TcpStream::connect(("127.0.0.1", guard::adb_port())).is_err(), "the adb server goes with the worker");
    }

    fn place() -> (Machine, PathBuf) {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!("scraptron-phones-{}/workspaces", Uuid::new_v4()));
        let cwd = root.join("chat");
        std::fs::create_dir_all(&cwd).unwrap();
        guard::protect(&root);
        (Machine::new(std::sync::Arc::default(), root), cwd)
    }
}
