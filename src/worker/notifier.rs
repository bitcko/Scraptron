// SPDX-License-Identifier: Apache-2.0
//! Shows a notification on this machine (macOS, Linux, Windows) when the server asks: a question from an
//! agent, a finished task, a plan waiting. Text goes as arguments or environment, never into a script.

use std::process::Stdio;

use tokio::process::Command;

/// Shows `title` and `body`. Quietly does nothing where no notifier is available.
pub fn show(title: &str, body: &str) {
    let Some(mut cmd) = command(&clean(title, 120), &clean(body, 240)) else { return };
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    super::guard::scrub(&mut cmd);
    match cmd.spawn() {
        Ok(mut child) => {
            tokio::spawn(async move {
                let _ = child.wait().await;
            });
        }
        Err(e) => tracing::debug!("worker: no notification shown: {e}"),
    }
}

/// One line of plain text, not starting with `-` (an option to some notifiers).
fn clean(s: &str, n: usize) -> String {
    let flat: String = s.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(n).collect();
    flat.trim_start_matches('-').trim().to_string()
}

fn command(title: &str, body: &str) -> Option<Command> {
    // Tests and people with their own tool: a program called with the title and the body.
    if let Some(p) = std::env::var_os("SCRAPTRON_NOTIFIER").filter(|p| !p.is_empty()) {
        let mut c = Command::new(p);
        c.arg(title).arg(body);
        return Some(c);
    }
    if cfg!(target_os = "macos") {
        let mut c = Command::new("/usr/bin/osascript");
        c.args(["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, body]);
        Some(c)
    } else if cfg!(windows) {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-Command", WINDOWS]).env("SCRAPTRON_NOTE_TITLE", title).env("SCRAPTRON_NOTE_BODY", body);
        Some(c)
    } else {
        let mut c = Command::new("notify-send");
        c.args(["--app-name=Scraptron", "--", title, body]);
        Some(c)
    }
}

/// A Windows toast with the title and body from the environment.
const WINDOWS: &str = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
$t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
$x = $t.GetElementsByTagName('text'); \
$x.Item(0).AppendChild($t.CreateTextNode($env:SCRAPTRON_NOTE_TITLE)) > $null; \
$x.Item(1).AppendChild($t.CreateTextNode($env:SCRAPTRON_NOTE_BODY)) > $null; \
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Scraptron').Show([Windows.UI.Notifications.ToastNotification]::new($t))";

#[cfg(test)]
mod tests {
    use super::clean;

    #[test]
    fn text_is_one_safe_line() {
        assert_eq!(clean("--help me\n now", 50), "help me now");
        assert_eq!(clean("a\u{7}b", 50), "ab");
        assert_eq!(clean("long text", 4), "long");
    }
}
