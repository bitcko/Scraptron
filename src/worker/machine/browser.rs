// SPDX-License-Identifier: Apache-2.0
//! A browser for a chat (`browser_*`): this machine's Chrome without a window, in a fresh profile that goes with
//! the chat, never the person's own. Driven over Chrome's DevTools protocol, through a pipe: a port would be open
//! to every program of this machine, other chats' too. (Windows has no such pipe for us: a WebSocket there.)

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::protocol::Picture;
use crate::worker::{guard, left};

/// Messages to the browser and from it. Closed when it ends.
type Line = (mpsc::UnboundedSender<String>, mpsc::Receiver<String>);

/// How long the browser gets for one step.
const STEP: Duration = Duration::from_secs(20);
/// Console lines kept.
const LINES: usize = 200;

/// Lists what a person could use on the page, numbered for `ref`, and what it says.
const LOOK: &str = r#"(() => {
  const seen = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[onclick],[contenteditable=true]')]
    .filter(e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; }).slice(0, 120);
  window.__scraptron = seen;
  const cut = (t, n) => (t || '').replace(/\s+/g, ' ').trim().slice(0, n);
  return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 6000),
    elements: seen.map((e, i) => { const o = { ref: i + 1, kind: (e.getAttribute('role') || e.tagName).toLowerCase() + (e.type && e.tagName === 'INPUT' ? ':' + e.type : ''), label: cut(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || e.placeholder || e.name || e.title, 80) };
      if (e.value && e.type !== 'password') o.value = cut(e.value, 80); if (e.disabled) o.disabled = true; if (e.checked) o.checked = true; return o; }) };
})()"#;

/// Chrome or a browser made from it, as this system installs them.
pub fn find() -> Option<PathBuf> {
    let mut fixed: Vec<PathBuf> = std::env::var_os("SCRAPTRON_CHROME").map(PathBuf::from).into_iter().collect();
    if cfg!(target_os = "macos") {
        let homes = [PathBuf::from("/"), crate::os::home().unwrap_or_default()];
        for app in ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"] {
            fixed.extend(homes.iter().map(|h| h.join(format!("Applications/{app}.app/Contents/MacOS/{app}"))));
        }
    }
    if cfg!(windows) {
        for base in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].iter().filter_map(std::env::var_os).map(PathBuf::from) {
            fixed.extend(["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].map(|p| base.join(p)));
        }
    }
    if let Some(p) = fixed.iter().find(|p| p.is_file()) {
        return Some(p.clone());
    }
    ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"].iter().find_map(|n| crate::os::find_program(n, vec![]))
}

pub struct Browser {
    line: Line,
    /// The page's session.
    page: String,
    next: u64,
    /// What the page said, with failed requests.
    console: Vec<String>,
    /// `Page.loadEventFired` came since it was last cleared.
    loaded: bool,
    opened: bool,
    mark: Uuid,
    pid: u32,
    profile: PathBuf,
    root: PathBuf,
    /// It ended: the next page needs a new one.
    pub closed: bool,
    _child: tokio::process::Child,
}

/// Talks through the browser's own pipe: messages end with a zero byte.
fn pipe(mut to: tokio::process::ChildStdin, from: tokio::process::ChildStdout) -> Line {
    let (tx, mut asked) = mpsc::unbounded_channel::<String>();
    let (said, rx) = mpsc::channel(256);
    tokio::spawn(async move {
        while let Some(m) = asked.recv().await {
            if to.write_all(&[m.as_bytes(), b"\0"].concat()).await.is_err() {
                return;
            }
        }
    });
    tokio::spawn(async move {
        let mut from = tokio::io::BufReader::new(from);
        let mut m = vec![];
        while from.read_until(0, &mut m).await.is_ok_and(|n| n > 0) {
            m.pop();
            if said.send(String::from_utf8_lossy(&m).into_owned()).await.is_err() {
                return;
            }
            m.clear();
        }
    });
    (tx, rx)
}

/// Talks through the port the browser took, which it writes in its `profile`.
async fn socket(profile: &Path) -> Result<Line, String> {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::{protocol::WebSocketConfig, Message};
    let since = Instant::now();
    let address = loop {
        if let Some((port, path)) = std::fs::read_to_string(profile.join("DevToolsActivePort")).ok().and_then(|t| t.split_once('\n').map(|(p, w)| (p.trim().to_string(), w.trim().to_string()))).filter(|(_, w)| !w.is_empty()) {
            break format!("ws://127.0.0.1:{port}{path}");
        }
        if since.elapsed() > STEP {
            return Err("The browser didn't start on this machine.".into());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    // Pictures are bigger than the usual limit on one message.
    let config = WebSocketConfig::default().max_message_size(Some(64 << 20)).max_frame_size(Some(64 << 20));
    let (ws, _) = tokio::time::timeout(STEP, tokio_tungstenite::connect_async_with_config(&address, Some(config), false)).await.map_err(|_| "The browser didn't answer.")?.map_err(|e| format!("The browser didn't answer: {e}"))?;
    let (mut to, mut from) = ws.split();
    let (tx, mut asked) = mpsc::unbounded_channel::<String>();
    let (said, rx) = mpsc::channel(256);
    tokio::spawn(async move {
        while let Some(m) = asked.recv().await {
            if to.send(Message::Text(m.into())).await.is_err() {
                return;
            }
        }
    });
    tokio::spawn(async move {
        while let Some(Ok(m)) = from.next().await {
            if let Message::Text(t) = m {
                if said.send(t.to_string()).await.is_err() {
                    return;
                }
            }
        }
    });
    Ok((tx, rx))
}

impl Drop for Browser {
    fn drop(&mut self) {
        crate::os::end_tree(self.pid, true);
        crate::os::end_marked(crate::os::CHAT_MARK, &self.mark.to_string());
        left::forget(&self.root, self.mark);
        let dir = self.profile.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(700));
            let _ = std::fs::remove_dir_all(dir);
        });
    }
}

impl Browser {
    pub async fn start(root: &Path, cwd: &Path) -> Result<Browser, String> {
        let bin = find().ok_or("This machine has no Chrome (or Chromium, Edge or Brave). Its owner can install Google Chrome; then try again.")?;
        let mark = Uuid::new_v4();
        let profile = std::env::temp_dir().join(format!("{}{mark}", guard::BROWSER_DIR));
        crate::os::make_private_dir(&profile).map_err(|e| format!("Could not make the browser's folder: {e}"))?;
        // Chrome reads file 3 and writes file 4: the shell puts them on what this worker holds.
        let mut cmd = if cfg!(unix) {
            let mut c = guard::browser_command(Path::new("/bin/sh"), root, cwd, &profile);
            c.args(["-c", "exec \"$@\" 3<&0 4>&1 </dev/null >/dev/null", "sh"]).arg(&bin).arg("--remote-debugging-pipe").stdin(Stdio::piped()).stdout(Stdio::piped());
            c
        } else {
            let mut c = guard::browser_command(&bin, root, cwd, &profile);
            c.arg("--remote-debugging-port=0").stdin(Stdio::null()).stdout(Stdio::null());
            c
        };
        cmd.args(["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio", "--password-store=basic", "--use-mock-keychain", "--window-size=1280,800"])
            .arg(format!("--user-data-dir={}", profile.display()))
            .current_dir(&profile)
            .env(crate::os::CHAT_MARK, mark.to_string())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        if guard::on() {
            // Chrome can't start its own sandbox within the guard's, and ends without it.
            cmd.arg("--no-sandbox");
        }
        cmd.arg("about:blank");
        crate::os::own_group(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| format!("Could not start the browser: {e}"))?;
        let pid = child.id().unwrap_or(0);
        left::note(root, mark, pid);
        let line = match (child.stdin.take(), child.stdout.take()) {
            (Some(i), Some(o)) => pipe(i, o),
            _ => match socket(&profile).await {
                Ok(l) => l,
                Err(e) => {
                    crate::os::end_tree(pid, true);
                    left::forget(root, mark);
                    let _ = std::fs::remove_dir_all(&profile);
                    return Err(e);
                }
            },
        };
        let mut b = Browser { line, page: String::new(), next: 0, console: vec![], loaded: false, opened: false, mark, pid, profile, root: root.to_path_buf(), closed: false, _child: child };
        let targets = b.call("Target.getTargets", json!({})).await?;
        let page = targets["targetInfos"].as_array().into_iter().flatten().find(|t| t["type"] == "page").and_then(|t| t["targetId"].as_str()).ok_or("The browser has no page.")?.to_string();
        let s = b.call("Target.attachToTarget", json!({ "targetId": page, "flatten": true })).await?;
        b.page = s["sessionId"].as_str().ok_or("The browser has no page.")?.to_string();
        for domain in ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"] {
            b.call(domain, json!({})).await?;
        }
        // Nothing lands on the person's disk.
        b.call("Page.setDownloadBehavior", json!({ "behavior": "deny" })).await?;
        Ok(b)
    }

    async fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next += 1;
        let id = self.next;
        self.send(id, method, params).await?;
        let wait = async {
            loop {
                let v = self.message().await?;
                if v["id"].as_u64() == Some(id) {
                    return match v["error"]["message"].as_str() {
                        Some(e) => Err(format!("The browser said: {e}")),
                        None => Ok(v["result"].clone()),
                    };
                }
            }
        };
        tokio::time::timeout(STEP, wait).await.map_err(|_| "The page didn't answer in time.".to_string())?
    }

    async fn send(&mut self, id: u64, method: &str, params: Value) -> Result<(), String> {
        let mut m = json!({ "id": id, "method": method, "params": params });
        if !self.page.is_empty() {
            m["sessionId"] = json!(self.page);
        }
        match self.line.0.send(m.to_string()) {
            Ok(()) => Ok(()),
            Err(_) => Err(self.gone()),
        }
    }

    fn gone(&mut self) -> String {
        self.closed = true;
        "The browser closed. Open the page again.".into()
    }

    /// The next message, with what it tells about the page noted.
    async fn message(&mut self) -> Result<Value, String> {
        loop {
            let Some(t) = self.line.1.recv().await else { return Err(self.gone()) };
            let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
            let p = &v["params"];
            let line = match v["method"].as_str() {
                Some("Page.loadEventFired") => {
                    self.loaded = true;
                    None
                }
                // An alert would hold the page, and every step after it, for ever.
                Some("Page.javascriptDialogOpening") => {
                    self.next += 1;
                    self.send(self.next, "Page.handleJavaScriptDialog", json!({ "accept": true })).await?;
                    Some(format!("{}: {}", p["type"].as_str().unwrap_or("dialog"), p["message"].as_str().unwrap_or("")))
                }
                Some("Runtime.consoleAPICalled") => {
                    let said: Vec<String> = p["args"].as_array().into_iter().flatten().map(|a| a["value"].as_str().map(str::to_string).or_else(|| a["description"].as_str().map(str::to_string)).unwrap_or_else(|| a["value"].to_string())).collect();
                    Some(format!("{}: {}", p["type"].as_str().unwrap_or("log"), said.join(" ")))
                }
                Some("Runtime.exceptionThrown") => Some(format!("error: {}", p["exceptionDetails"]["exception"]["description"].as_str().or(p["exceptionDetails"]["text"].as_str()).unwrap_or("an error"))),
                Some("Log.entryAdded") => Some(format!("{}: {} {}", p["entry"]["level"].as_str().unwrap_or("log"), p["entry"]["text"].as_str().unwrap_or(""), p["entry"]["url"].as_str().unwrap_or(""))),
                Some("Network.loadingFailed") if p["canceled"] != true => Some(format!("request failed: {}", p["errorText"].as_str().unwrap_or(""))),
                _ => None,
            };
            if let Some(l) = line {
                self.console.push(l.trim().chars().take(500).collect());
                let over = self.console.len().saturating_sub(LINES);
                self.console.drain(..over);
            }
            return Ok(v);
        }
    }

    /// Reads what comes for `d`, or until the page has loaded.
    async fn settle(&mut self, d: Duration, until_loaded: bool) -> Result<(), String> {
        let end = tokio::time::Instant::now() + d;
        while !(until_loaded && self.loaded) {
            match tokio::time::timeout_at(end, self.message()).await {
                Err(_) => break,
                Ok(r) => r?,
            };
        }
        Ok(())
    }

    async fn eval(&mut self, js: &str) -> Result<Value, String> {
        let r = self.call("Runtime.evaluate", json!({ "expression": js, "returnByValue": true, "awaitPromise": true })).await?;
        match r["exceptionDetails"].is_object() {
            true => Err("The page changed meanwhile. Read it again with browser_read.".into()),
            false => Ok(r["result"]["value"].clone()),
        }
    }

    fn must_be_open(&self) -> Result<(), String> {
        if self.opened { Ok(()) } else { Err("No page is open. Open one with browser_open.".into()) }
    }

    pub async fn open(&mut self, url: &str, width: Option<u32>, height: Option<u32>) -> Result<Value, String> {
        let url = page_address(url)?;
        let (w, h) = (width.unwrap_or(1280).clamp(240, 2560), height.unwrap_or(800).clamp(240, 2560));
        self.call("Emulation.setDeviceMetricsOverride", json!({ "width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < 768 })).await?;
        self.console.clear();
        self.loaded = false;
        let r = self.call("Page.navigate", json!({ "url": url })).await?;
        if let Some(e) = r["errorText"].as_str().filter(|e| !e.is_empty()) {
            return Err(format!("{url} didn't open: {e}. If it is your app, check with list_running that it runs, and its address."));
        }
        self.opened = true;
        self.settle(Duration::from_secs(15), true).await?;
        // What the page draws after it loaded.
        self.settle(Duration::from_millis(500), false).await?;
        self.read().await
    }

    pub async fn read(&mut self) -> Result<Value, String> {
        self.must_be_open()?;
        self.eval(LOOK).await
    }

    /// Lets the page react, and says what it shows then.
    async fn after(&mut self) -> Result<Value, String> {
        self.settle(Duration::from_millis(700), false).await?;
        self.read().await
    }

    pub async fn screenshot(&mut self, full: bool) -> Result<Picture, String> {
        self.must_be_open()?;
        let mut p = json!({ "format": "jpeg", "quality": 75 });
        if full {
            let m = self.call("Page.getLayoutMetrics", json!({})).await?;
            let s = &m["cssContentSize"];
            p["clip"] = json!({ "x": 0, "y": 0, "width": s["width"].as_f64().unwrap_or(1280.0).min(2560.0), "height": s["height"].as_f64().unwrap_or(800.0).min(8000.0), "scale": 1 });
            p["captureBeyondViewport"] = json!(true);
        }
        let r = self.call("Page.captureScreenshot", p).await?;
        Ok(Picture { mime: "image/jpeg".into(), data: r["data"].as_str().ok_or("The browser gave no picture.")?.to_string() })
    }

    /// Where to press for an element of the last read (`element`) or one that says `text`.
    async fn place(&mut self, element: Option<u32>, text: Option<&str>) -> Result<(f64, f64), String> {
        let pick = match (element, text) {
            (Some(n), _) => format!("(window.__scraptron || [])[{}]", i64::from(n) - 1),
            (None, Some(t)) => format!("(() => {{ const t = {}.trim().toLowerCase(), all = {LOOK} && window.__scraptron, says = e => (e.getAttribute('aria-label') || e.innerText || e.value || '').trim().toLowerCase(); return all.find(e => says(e) === t) || all.find(e => says(e).includes(t)); }})()", json!(t)),
            (None, None) => return Err("Say what to press: ref (from browser_read), text, or x and y.".into()),
        };
        let v = self.eval(&format!("(() => {{ const e = {pick}; if (!e || !e.isConnected) return null; e.scrollIntoView({{ block: 'center', inline: 'center', behavior: 'instant' }}); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()")).await?;
        match (v[0].as_f64(), v[1].as_f64()) {
            (Some(x), Some(y)) => Ok((x, y)),
            _ => Err("That isn't on the page (any more). Read it again with browser_read.".into()),
        }
    }

    pub async fn click(&mut self, element: Option<u32>, text: Option<&str>, at: Option<(f64, f64)>) -> Result<Value, String> {
        self.must_be_open()?;
        let (x, y) = match at {
            Some(p) if element.is_none() && text.is_none() => p,
            _ => self.place(element, text).await?,
        };
        self.press(x, y).await?;
        self.after().await
    }

    async fn press(&mut self, x: f64, y: f64) -> Result<(), String> {
        for (kind, buttons) in [("mouseMoved", 0), ("mousePressed", 1), ("mouseReleased", 0)] {
            let button = if kind == "mouseMoved" { "none" } else { "left" };
            self.call("Input.dispatchMouseEvent", json!({ "type": kind, "x": x, "y": y, "button": button, "buttons": buttons, "clickCount": 1 })).await?;
        }
        Ok(())
    }

    pub async fn type_text(&mut self, text: &str, element: Option<u32>, enter: bool) -> Result<Value, String> {
        self.must_be_open()?;
        if element.is_some() {
            let (x, y) = self.place(element, None).await?;
            self.press(x, y).await?;
            // Typed text takes the place of what the field had.
            self.eval("(() => { const e = document.activeElement; if (e && e.select) e.select(); return true; })()").await?;
        }
        if !text.is_empty() {
            self.call("Input.insertText", json!({ "text": text })).await?;
        }
        if enter {
            for kind in ["keyDown", "keyUp"] {
                self.call("Input.dispatchKeyEvent", json!({ "type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": if kind == "keyDown" { "\r" } else { "" } })).await?;
            }
        }
        self.after().await
    }

    pub async fn console(&mut self) -> Result<Value, String> {
        self.must_be_open()?;
        self.settle(Duration::from_millis(200), false).await?;
        Ok(json!({ "console": self.console }))
    }
}

/// An address a chat's browser may open: web pages only, so no file of the machine and none of the browser's own
/// pages. Without a scheme: `http` for this machine, else `https`.
fn page_address(url: &str) -> Result<String, String> {
    let url = url.trim();
    if url.is_empty() || url.len() > 4000 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Give the page's address, e.g. http://localhost:5200.".into());
    }
    let low = url.to_ascii_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") {
        return Ok(url.to_string());
    }
    let host = low.split(['/', '?', '#']).next().unwrap_or("");
    let port_or_none = host.split_once(':').is_none_or(|(_, p)| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    if low.contains("://") || !port_or_none || host.is_empty() {
        return Err("Only web pages open here (http:// or https://).".into());
    }
    let here = host.starts_with("localhost") || host.starts_with("127.0.0.1");
    Ok(format!("{}://{url}", if here { "http" } else { "https" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages_open() {
        assert_eq!(page_address("localhost:5200/a").unwrap(), "http://localhost:5200/a");
        assert_eq!(page_address("example.com").unwrap(), "https://example.com");
        assert_eq!(page_address(" https://a.b/c ").unwrap(), "https://a.b/c");
        for bad in ["file:///etc/passwd", "FILE:///etc", "chrome://settings", "javascript:alert(1)", "data:text/html,x", "view-source:http://a", "", "http://a b"] {
            assert!(page_address(bad).is_err(), "{bad}");
        }
    }

    /// The machine's Chrome, when it has one, on a page of this machine.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_page_is_read_used_and_seen() {
        if find().is_none() {
            return;
        }
        let home = std::env::temp_dir().canonicalize().unwrap().join(format!("scraptron-page-test-{}", Uuid::new_v4()));
        let root = home.join("workspaces");
        std::fs::create_dir_all(&root).unwrap();
        guard::protect(&root);
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let page = "<title>Shop</title><h1>Pelicans</h1><input placeholder=Name><button onclick=\"console.log('sold');alert('hey');this.textContent='Bought for '+document.querySelector('input').value\">Buy</button><script>null.x</script>";
            while let Ok((mut c, _)) = l.accept().await {
                let mut b = [0u8; 2048];
                let _ = c.read(&mut b).await;
                let _ = c.write_all(format!("HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{page}", page.len()).as_bytes()).await;
            }
        });
        let mut b = Browser::start(&root, &root).await.unwrap();
        assert!(b.read().await.unwrap_err().contains("browser_open"));
        let v = b.open(&format!("localhost:{port}"), None, None).await.unwrap();
        assert_eq!((v["title"].as_str(), v["elements"][1]["label"].as_str()), (Some("Shop"), Some("Buy")), "{v}");
        let v = b.type_text("Ann", Some(1), false).await.unwrap();
        assert_eq!(v["elements"][0]["value"], "Ann", "{v}");
        let v = b.click(None, Some("buy"), None).await.unwrap();
        assert!(v["text"].as_str().unwrap().contains("Bought for Ann"), "{v}");
        let said = b.console().await.unwrap().to_string();
        assert!(said.contains("sold") && said.contains("alert: hey") && said.contains("TypeError"), "{said}");
        let p = b.screenshot(false).await.unwrap();
        assert!(crate::b64::decode(&p.data).unwrap().starts_with(&[0xFF, 0xD8]), "a JPEG");
        assert!(b.click(Some(99), None, None).await.is_err());
        let pid = b.pid;
        drop(b);
        tokio::time::sleep(Duration::from_millis(1200)).await;
        assert!(!std::process::Command::new("kill").args(["-0", &pid.to_string()]).stderr(Stdio::null()).status().unwrap().success(), "it ends with its chat");
        let _ = std::fs::remove_dir_all(&home);
    }
}
