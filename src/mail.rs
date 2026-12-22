//! Email: password reset links, invites, demo accounts that are ready and demo reminders, sent through Amazon SES.
//!
//! Off unless `SCRAPTRON_MAIL_FROM` is set on a hosted server (links need the public address). Mail goes
//! out through the SES v2 API, signed here with SigV4 (no AWS SDK). Credentials come from the usual
//! `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` variables, else from the shared
//! credentials file `AWS_SHARED_CREDENTIALS_FILE` names (on Lightsail: the role keys Session Manager's agent
//! keeps fresh there), or else from the EC2 instance's role (IMDSv2), so no long-lived key is kept on the server.
//!
//! Sending never blocks a request and never fails one: a failure is logged (without the link, which is a
//! secret) and the person can ask again. `deliver` waits for SES, for who has to know whether it went out.

use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde_json::json;
use sha2::{Digest, Sha256};

/// Where mail goes.
pub enum Mailer {
    /// Amazon SES in `region`, from `from` ("Scraptron <no-reply@example.com>").
    Ses { region: String, from: String, creds: Mutex<Option<Creds>> },
    /// Kept in memory (tests).
    Memory(Mutex<Vec<Email>>),
}

/// One message, ready to send.
#[derive(Debug, Clone)]
pub struct Email {
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
    /// Where answers go when it isn't the sender (a contact form's visitor).
    pub reply_to: Option<String>,
}

#[derive(Clone)]
pub struct Creds {
    key: String,
    secret: String,
    token: Option<String>,
    /// From the instance role: fetch again a little before this.
    expires: Option<DateTime<Utc>>,
}

impl Mailer {
    /// From the environment: `SCRAPTRON_MAIL_FROM` turns mail on; `SCRAPTRON_SES_REGION` (or `AWS_REGION`)
    /// says where SES is.
    pub fn from_env() -> Option<Mailer> {
        let from = std::env::var("SCRAPTRON_MAIL_FROM").ok().filter(|v| !v.trim().is_empty())?;
        let region = std::env::var("SCRAPTRON_SES_REGION")
            .or_else(|_| std::env::var("AWS_REGION"))
            .unwrap_or_else(|_| "eu-north-1".into());
        Some(Mailer::Ses { region, from: from.trim().to_string(), creds: Mutex::new(None) })
    }

    pub fn memory() -> Mailer {
        Mailer::Memory(Mutex::new(Vec::new()))
    }

    /// What a memory mailer holds (tests).
    pub fn sent(&self) -> Vec<Email> {
        match self {
            Mailer::Memory(m) => m.lock().map(|v| v.clone()).unwrap_or_default(),
            Mailer::Ses { .. } => Vec::new(),
        }
    }

    /// Sends in the background.
    pub fn send(self: &std::sync::Arc<Self>, email: Email) {
        if let Mailer::Memory(m) = &**self {
            if let Ok(mut v) = m.lock() {
                v.push(email);
            }
            return;
        }
        let me = self.clone();
        tokio::task::spawn_blocking(move || {
            let subject = email.subject.clone();
            if let Err(e) = me.send_now(&email) {
                tracing::warn!("email \"{subject}\" not sent: {e}");
            } else {
                tracing::info!("email \"{subject}\" sent");
            }
        });
    }

    /// Sends and waits: true once SES took it. (It may still bounce later.)
    pub async fn deliver(self: &std::sync::Arc<Self>, email: Email) -> bool {
        if let Mailer::Memory(_) = &**self {
            self.send(email);
            return true;
        }
        let me = self.clone();
        let subject = email.subject.clone();
        let sent = tokio::task::spawn_blocking(move || me.send_now(&email)).await.map_err(anyhow::Error::from).and_then(|r| r);
        match &sent {
            Ok(()) => tracing::info!("email \"{subject}\" sent"),
            Err(e) => tracing::warn!("email \"{subject}\" not sent: {e}"),
        }
        sent.is_ok()
    }

    fn send_now(&self, email: &Email) -> anyhow::Result<()> {
        let Mailer::Ses { region, from, creds } = self else { return Ok(()) };
        let c = self.credentials(creds)?;
        let mut body = json!({
            "FromEmailAddress": from,
            "Destination": { "ToAddresses": [email.to] },
            "Content": { "Simple": {
                "Subject": { "Data": email.subject, "Charset": "UTF-8" },
                "Body": {
                    "Html": { "Data": email.html, "Charset": "UTF-8" },
                    "Text": { "Data": email.text, "Charset": "UTF-8" }
                }
            }}
        });
        if let Some(r) = &email.reply_to {
            body["ReplyToAddresses"] = json!([r]);
        }
        let body = body.to_string();
        let host = format!("email.{region}.amazonaws.com");
        let path = "/v2/email/outbound-emails";
        let now = Utc::now();
        let headers = sign(&c, region, "ses", "POST", &host, path, &body, now);
        let mut req = ureq::post(&format!("https://{host}{path}")).timeout(Duration::from_secs(20)).set("content-type", "application/json");
        for (k, v) in &headers {
            req = req.set(k, v);
        }
        match req.send_string(&body) {
            Ok(_) => Ok(()),
            Err(ureq::Error::Status(code, r)) => {
                let text = r.into_string().unwrap_or_default();
                if code == 403 {
                    // A role's keys may have just been replaced: fetch them again next time.
                    if let Ok(mut g) = creds.lock() {
                        *g = None;
                    }
                }
                anyhow::bail!("SES answered {code}: {}", text.chars().take(300).collect::<String>())
            }
            Err(e) => anyhow::bail!("SES not reached: {e}"),
        }
    }

    fn credentials(&self, cache: &Mutex<Option<Creds>>) -> anyhow::Result<Creds> {
        if let (Ok(key), Ok(secret)) = (std::env::var("AWS_ACCESS_KEY_ID"), std::env::var("AWS_SECRET_ACCESS_KEY")) {
            return Ok(Creds { key, secret, token: std::env::var("AWS_SESSION_TOKEN").ok(), expires: None });
        }
        // Read again for every message: the agent replaces these keys about every hour, and mail is rare.
        if let Some(path) = std::env::var_os("AWS_SHARED_CREDENTIALS_FILE").filter(|p| !p.is_empty()) {
            let text = std::fs::read_to_string(&path).map_err(|e| anyhow::anyhow!("can't read the AWS credentials file: {e}"))?;
            return shared_file_creds(&text).ok_or_else(|| anyhow::anyhow!("the AWS credentials file has no [default] keys"));
        }
        if let Some(c) = cache.lock().ok().and_then(|g| g.clone()) {
            if c.expires.is_none_or(|e| e - chrono::Duration::minutes(5) > Utc::now()) {
                return Ok(c);
            }
        }
        let c = instance_role()?;
        if let Ok(mut g) = cache.lock() {
            *g = Some(c.clone());
        }
        Ok(c)
    }
}

/// The `[default]` keys of an AWS shared credentials file (INI), as SSM Agent writes them on a hybrid machine.
fn shared_file_creds(text: &str) -> Option<Creds> {
    let mut in_default = false;
    let (mut key, mut secret, mut token) = (None, None, None);
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_default = line == "[default]";
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        if !in_default {
            continue;
        }
        let v = v.trim().to_string();
        match k.trim() {
            "aws_access_key_id" => key = Some(v),
            "aws_secret_access_key" => secret = Some(v),
            "aws_session_token" => token = Some(v),
            _ => {}
        }
    }
    Some(Creds { key: key.filter(|k| !k.is_empty())?, secret: secret.filter(|s| !s.is_empty())?, token, expires: None })
}

/// The EC2 instance role's temporary keys, through IMDSv2.
fn instance_role() -> anyhow::Result<Creds> {
    let base = "http://169.254.169.254/latest";
    let t = Duration::from_secs(3);
    let token = ureq::put(&format!("{base}/api/token")).timeout(t).set("X-aws-ec2-metadata-token-ttl-seconds", "21600").call()?.into_string()?;
    let role = ureq::get(&format!("{base}/meta-data/iam/security-credentials/")).timeout(t).set("X-aws-ec2-metadata-token", &token).call()?.into_string()?;
    let role = role.lines().next().unwrap_or("").trim().to_string();
    anyhow::ensure!(!role.is_empty(), "the instance has no role");
    let v: serde_json::Value = ureq::get(&format!("{base}/meta-data/iam/security-credentials/{role}")).timeout(t).set("X-aws-ec2-metadata-token", &token).call()?.into_json()?;
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    Ok(Creds {
        key: s("AccessKeyId").ok_or_else(|| anyhow::anyhow!("no key from the instance role"))?,
        secret: s("SecretAccessKey").ok_or_else(|| anyhow::anyhow!("no secret from the instance role"))?,
        token: s("Token"),
        expires: s("Expiration").and_then(|e| DateTime::parse_from_rfc3339(&e).ok()).map(|d| d.with_timezone(&Utc)),
    })
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("any key length");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// AWS Signature Version 4 for one JSON request without a query string. Returns the headers to add.
#[allow(clippy::too_many_arguments)]
fn sign(c: &Creds, region: &str, service: &str, method: &str, host: &str, path: &str, body: &str, now: DateTime<Utc>) -> Vec<(String, String)> {
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date = now.format("%Y%m%d").to_string();
    let payload = hex(&Sha256::digest(body.as_bytes()));
    let mut headers: Vec<(String, String)> = vec![
        ("content-type".into(), "application/json".into()),
        ("host".into(), host.into()),
        ("x-amz-content-sha256".into(), payload.clone()),
        ("x-amz-date".into(), amz_date.clone()),
    ];
    if let Some(t) = &c.token {
        headers.push(("x-amz-security-token".into(), t.clone()));
    }
    headers.sort();
    let canonical_headers: String = headers.iter().map(|(k, v)| format!("{k}:{}\n", v.trim())).collect();
    let signed: String = headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");
    let canonical = format!("{method}\n{path}\n\n{canonical_headers}\n{signed}\n{payload}");
    let scope = format!("{date}/{region}/{service}/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let k = hmac(format!("AWS4{}", c.secret).as_bytes(), &date);
    let k = hmac(&k, region);
    let k = hmac(&k, service);
    let k = hmac(&k, "aws4_request");
    let signature = hex(&hmac(&k, &to_sign));
    let mut out: Vec<(String, String)> = headers.into_iter().filter(|(k, _)| k != "host" && k != "content-type").collect();
    out.push(("authorization".into(), format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed}, Signature={signature}", c.key)));
    out
}

// ----- the messages -----

/// Escapes text for HTML.
fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

/// One message in the house style: a card with the mark, a heading, a few short paragraphs, one
/// button and a quiet note under it. Every value is plain text; it is escaped here.
pub struct Letter<'a> {
    pub preheader: &'a str,
    pub heading: &'a str,
    pub paragraphs: Vec<String>,
    pub button: &'a str,
    pub url: &'a str,
    pub note: String,
}

impl Letter<'_> {
    pub fn to(&self, to: &str, subject: &str, site: &str) -> Email {
        Email { to: to.to_string(), subject: subject.chars().map(|c| if c.is_control() { ' ' } else { c }).collect(), html: self.html(site), text: self.text(site), reply_to: None }
    }

    fn text(&self, site: &str) -> String {
        let mut t = format!("{}\n\n", self.heading);
        for p in &self.paragraphs {
            t.push_str(p);
            t.push_str("\n\n");
        }
        t.push_str(&format!("{}: {}\n\n{}\n\n-- \nScraptron · {site}\n", self.button, self.url, self.note));
        t
    }

    fn html(&self, site: &str) -> String {
        let paragraphs: String = self
            .paragraphs
            .iter()
            .map(|p| format!(r#"<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#3f3f46;">{}</p>"#, esc(p)))
            .collect();
        let url = esc(self.url);
        format!(
            r##"<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>{heading}</title></head>
<body style="margin:0;padding:0;background:#f4f3fb;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4f3fb;">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f3fb;">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <tr><td style="padding:0 8px 20px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="width:30px;height:30px;background:#5038D7;border-radius:8px;text-align:center;vertical-align:middle;color:#ffffff;font-weight:700;font-size:16px;line-height:30px;">S</td>
        <td style="padding-left:10px;font-size:17px;font-weight:700;color:#18181b;letter-spacing:-0.2px;">Scraptron</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#ffffff;border-radius:16px;border:1px solid #e7e5f4;overflow:hidden;">
      <div style="height:4px;background:#5038D7;background-image:linear-gradient(90deg,#5038D7,#067C68);"></div>
      <div style="padding:36px 36px 32px;">
        <h1 style="margin:0 0 20px;font-size:22px;line-height:30px;font-weight:700;color:#18181b;letter-spacing:-0.3px;">{heading}</h1>
        {paragraphs}
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>
          <td style="border-radius:10px;background:#5038D7;">
            <a href="{url}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">{button}</a>
          </td>
        </tr></table>
        <p style="margin:0 0 6px;font-size:13px;line-height:20px;color:#71717a;">If the button doesn't work, copy this address into your browser:</p>
        <p style="margin:0 0 24px;font-size:13px;line-height:20px;word-break:break-all;"><a href="{url}" style="color:#5038D7;">{url}</a></p>
        <p style="margin:0;padding-top:20px;border-top:1px solid #f0eff7;font-size:13px;line-height:20px;color:#71717a;">{note}</p>
      </div>
    </td></tr>
    <tr><td style="padding:20px 8px 0;text-align:center;font-size:12px;line-height:18px;color:#a1a1aa;">
      Scraptron · run a company of AI coding agents<br><a href="{site}" style="color:#a1a1aa;">{site_label}</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>"##,
            heading = esc(self.heading),
            preheader = esc(self.preheader),
            button = esc(self.button),
            note = esc(&self.note),
            site = esc(site),
            site_label = esc(site.trim_start_matches("https://").trim_start_matches("http://")),
        )
    }
}

/// "9 December 2026 at 14:00 UTC"
pub fn when(t: DateTime<Utc>) -> String {
    t.format("%-d %B %Y at %H:%M UTC").to_string()
}

pub fn reset(to: &str, name: &str, url: &str, site: &str) -> Email {
    Letter {
        preheader: "Choose a new password for Scraptron. The link works once, for an hour.",
        heading: "Reset your password",
        paragraphs: vec![format!("Hi {name},"), "Someone, hopefully you, asked to reset the password of your Scraptron account. Choose a new one with the button below.".into()],
        button: "Choose a new password",
        url,
        note: "The link works once, for one hour. If you didn't ask for it, ignore this email: your password stays as it is.".into(),
    }
    .to(to, "Reset your Scraptron password", site)
}

/// An invite: to make an account, or to a project, a machine or a whole workspace.
#[allow(clippy::too_many_arguments)]
pub fn invite(to: &str, from: &str, kind: &str, target: &str, role: &str, url: &str, expires: DateTime<Utc>, site: &str) -> Email {
    let (subject, heading, what) = match kind {
        "project" => (format!("{from} invited you to {target} on Scraptron"), format!("Join {target}"), format!("{from} invited you to the project {target} on Scraptron as {}.", article(role))),
        "worker" => (format!("{from} shared a machine with you on Scraptron"), format!("Use {target}"), format!("{from} shared their machine {target} with you on Scraptron. Your agents can run on it.")),
        "workspace" => (format!("{from} invited you to their workspace on Scraptron"), format!("Join {from}'s workspace"), format!("{from} invited you to their whole Scraptron workspace as {}: every project, agent and team in it.", article(role))),
        _ => (format!("{from} invited you to Scraptron"), "You're invited to Scraptron".into(), format!("{from} invited you to make an account on Scraptron, where a team of AI coding agents plans and builds software.")),
    };
    Letter {
        preheader: &what,
        heading: &heading,
        paragraphs: vec![what.clone(), "Accept with the button below. If you don't have an account yet, you make one on the same page.".into()],
        button: "Accept the invite",
        url,
        note: format!("The invite is for {to} and works until {}. If you weren't expecting it, ignore this email.", when(expires)),
    }
    .to(to, &subject, site)
}

fn article(role: &str) -> String {
    match role {
        "editor" => "an editor".into(),
        "manager" => "a manager".into(),
        "viewer" => "a viewer".into(),
        "" => "a member".into(),
        r => format!("a {r}"),
    }
}

/// An admin made the visitor's demo account: they choose its password through `url` (a one-time link).
pub fn demo_ready(to: &str, name: &str, ends: DateTime<Utc>, url: &str, site: &str) -> Email {
    Letter {
        preheader: "Choose a password and sign in to your Scraptron demo.",
        heading: "Your demo account is ready",
        paragraphs: vec![
            format!("Hi {name},"),
            format!("Your Scraptron demo account is ready. Choose a password with the button below, then sign in at {site} with {to}."),
            format!("The account closes on {}. Then it is deleted with everything in it.", when(ends)),
        ],
        button: "Choose your password",
        url,
        note: "The link works once. If it doesn't work any more, use \u{201c}Forgot your password?\u{201d} on the sign-in page. If you didn't ask for a demo, ignore this email: the account is deleted by itself.".into(),
    }
    .to(to, "Your Scraptron demo account is ready", site)
}

/// A demo account closes within a day.
pub fn demo_ending(to: &str, name: &str, ends: DateTime<Utc>, install_url: &str, site: &str) -> Email {
    Letter {
        preheader: "Your Scraptron demo account closes tomorrow.",
        heading: "Your demo ends tomorrow",
        paragraphs: vec![
            format!("Hi {name},"),
            format!("Your Scraptron demo account closes on {}. Then it is deleted with everything in it: projects, tasks, chats, agents and notes.", when(ends)),
            "To keep working, install Scraptron on your own machine. It's free and open source.".into(),
        ],
        button: "Install Scraptron",
        url: install_url,
        note: "Your code is never kept on our server: agents work in git repositories on your own machines.".into(),
    }
    .to(to, "Your Scraptron demo ends tomorrow", site)
}

/// A demo account was closed and deleted.
pub fn demo_closed(to: &str, name: &str, install_url: &str, site: &str) -> Email {
    Letter {
        preheader: "Your Scraptron demo account was closed and deleted.",
        heading: "Your demo has ended",
        paragraphs: vec![
            format!("Hi {name},"),
            "Your Scraptron demo account was closed, and everything in it was deleted, as promised.".into(),
            "Thanks for trying it. When you're ready, install Scraptron on your own machine and keep your company of agents for good.".into(),
        ],
        button: "Install Scraptron",
        url: install_url,
        note: "This is the last email about your demo account.".into(),
    }
    .to(to, "Your Scraptron demo has ended", site)
}

/// What a visitor wrote in the website's contact form.
pub struct ContactMessage<'a> {
    pub name: &'a str,
    pub email: &'a str,
    pub organization: &'a str,
    pub reason: &'a str,
    pub message: &'a str,
    /// The admins' Demo requests page, where this message is kept.
    pub console: &'a str,
}

/// A contact form message for the team's inbox. Answering it goes to the visitor (Reply-To), never to the
/// sender address. Plain on purpose: it is read by the team, not sent to customers.
pub fn contact(to: &str, m: &ContactMessage) -> Email {
    let org = if m.organization.is_empty() { String::new() } else { format!("Organization: {}\n", m.organization) };
    let text = format!("{}\n\n--\nName: {}\nEmail: {}\n{org}Reason: {}\n\nAnswer this email to reply to {}. It is also on the Demo requests page: {}\n", m.message, m.name, m.email, m.reason, m.name, m.console);
    let row = |k: &str, v: &str| format!(r#"<tr><td style="padding:2px 12px 2px 0;color:#71717a;">{}</td><td style="padding:2px 0;color:#18181b;">{}</td></tr>"#, esc(k), esc(v));
    let mut rows = row("Name", m.name) + &row("Email", m.email);
    if !m.organization.is_empty() {
        rows += &row("Organization", m.organization);
    }
    rows += &row("Reason", m.reason);
    let html = format!(
        r#"<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Contact form</title></head>
<body style="margin:0;padding:24px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:24px;color:#18181b;">
<p style="margin:0 0 16px;white-space:pre-wrap;">{}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;padding-top:12px;border-top:1px solid #e4e4e7;font-size:14px;">{rows}</table>
<p style="margin:0;font-size:13px;color:#71717a;">Sent from the contact form on the website. Answer this email to reply to {}. It is also on the <a href="{}" style="color:#4f46e5;">Demo requests</a> page.</p>
</body></html>"#,
        esc(m.message),
        esc(m.name),
        esc(m.console),
    );
    let subject = format!("Contact: {} ({})", m.reason, m.name);
    Email {
        to: to.to_string(),
        subject: subject.chars().map(|c| if c.is_control() { ' ' } else { c }).collect(),
        html,
        text,
        reply_to: Some(m.email.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The file SSM Agent writes: other profiles are skipped, and a file without keys gives none.
    #[test]
    fn shared_credentials_file_default_profile() {
        let text = "[other]\naws_access_key_id = NOPE\n\n[default]\naws_access_key_id = AKIDEXAMPLE\naws_secret_access_key = s3cr3t\naws_session_token = tok\n";
        let c = shared_file_creds(text).unwrap();
        assert_eq!((c.key.as_str(), c.secret.as_str(), c.token.as_deref()), ("AKIDEXAMPLE", "s3cr3t", Some("tok")));
        assert!(shared_file_creds("[other]\naws_access_key_id = A\naws_secret_access_key = B\n").is_none());
        assert!(shared_file_creds("").is_none());
    }

    /// The example from AWS's SigV4 documentation shape: the signature is stable for fixed input.
    #[test]
    fn signing_is_deterministic_and_complete() {
        let c = Creds { key: "AKIDEXAMPLE".into(), secret: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY".into(), token: Some("tok".into()), expires: None };
        let t = DateTime::parse_from_rfc3339("2026-12-07T10:00:00Z").unwrap().with_timezone(&Utc);
        let a = sign(&c, "eu-north-1", "ses", "POST", "email.eu-north-1.amazonaws.com", "/v2/email/outbound-emails", "{}", t);
        let b = sign(&c, "eu-north-1", "ses", "POST", "email.eu-north-1.amazonaws.com", "/v2/email/outbound-emails", "{}", t);
        assert_eq!(a, b);
        let auth = &a.iter().find(|(k, _)| k == "authorization").unwrap().1;
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261207/eu-north-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature="));
        assert!(a.iter().any(|(k, v)| k == "x-amz-security-token" && v == "tok"));
    }

    #[test]
    fn letters_escape_what_people_typed() {
        let e = invite("a@b.c", "<script>", "project", "A & B", "editor", "https://x/invite/t", Utc::now(), "https://app.example.com");
        assert!(!e.html.contains("<script>"));
        assert!(e.html.contains("&lt;script&gt;"));
        assert!(e.html.contains("A &amp; B"));
        assert!(e.text.contains("https://x/invite/t"));
        assert!(e.subject.contains("A & B"));
    }

    #[test]
    fn a_ready_demo_names_the_address_the_end_and_the_link() {
        let ends = DateTime::parse_from_rfc3339("2026-12-18T14:00:00Z").unwrap().with_timezone(&Utc);
        let e = demo_ready("ada@example.com", "<b>Ada</b>", ends, "https://app.example.com/reset/t", "https://app.example.com");
        assert_eq!((e.to.as_str(), e.subject.as_str()), ("ada@example.com", "Your Scraptron demo account is ready"));
        for part in ["ada@example.com", "18 December 2026 at 14:00 UTC", "https://app.example.com/reset/t"] {
            assert!(e.text.contains(part) && e.html.contains(part), "{part}");
        }
        assert!(!e.html.contains("<b>Ada"));
    }

    #[test]
    fn contact_messages_escape_and_reply_to_the_visitor() {
        let m = ContactMessage { name: "Ada\r\nBcc: x@y.z", email: "ada@example.com", organization: "", reason: "A demo", message: "<b>hi</b>", console: "https://demo.example.com/demo-requests" };
        let e = contact("info@example.com", &m);
        assert_eq!(e.reply_to.as_deref(), Some("ada@example.com"));
        assert!(!e.subject.contains('\n') && !e.subject.contains('\r'));
        assert!(e.html.contains("&lt;b&gt;hi&lt;/b&gt;") && !e.html.contains("<b>hi"));
        assert!(!e.text.contains("Organization:"));
    }
}
