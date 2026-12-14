use std::path::PathBuf;
use std::sync::Arc;

use sqlx::PgPool;

use crate::hub::Hub;

/// Shared by every request.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub security: Arc<Security>,
    /// Connected workers, the browser event stream and streamed text.
    pub hub: Arc<Hub>,
    /// The listener other machines' workers connect to (off unless turned on).
    pub net: Arc<crate::network::Net>,
    /// The listener that opens the app to other people (off unless turned on).
    pub app_net: Arc<crate::network::Net>,
    /// Built web UI (`web/dist`); `None` when the UI is served by Vite in development.
    pub web_dir: Option<PathBuf>,
}

/// Who may talk to the server.
pub struct Security {
    /// Random per start. The server puts it into the page it serves; API calls send it back.
    pub token: String,
    /// Random per start; only the manager's tools (`scraptron mcp`) hold it, and it only opens /api/pm/*.
    pub pm_token: String,
    /// `Host` header values that are accepted (blocks DNS rebinding).
    pub allowed_hosts: Vec<String>,
    /// `Origin` header values that are accepted (blocks other websites).
    pub allowed_origins: Vec<String>,
    /// Hosted mode (`--public-url`): the address people and workers use, e.g. https://scraptron.example.com.
    pub public: Option<Public>,
    /// Hosted mode, while there is no account yet: the one-time code that lets the owner sign up.
    pub setup_code: Option<String>,
    /// Encrypts secrets kept in the database (TOTP keys). Random unless `with_secrets` loads the saved key.
    pub secrets: crate::secret::SecretBox,
    /// The port the API listens on, on this machine (the HTTP MCP address calls it back over loopback).
    pub port: u16,
    /// Sends email (reset links, invites, demo sign-ups). Only in hosted mode, where links have an address.
    pub mail: Option<Arc<crate::mail::Mailer>>,
    /// Demo server: anyone may ask for an account, and every account made by an invite closes and is
    /// deleted after this many days (`SCRAPTRON_DEMO_DAYS`).
    pub demo_days: Option<i64>,
    /// Demo server: visitors may make their own account (`/auth/signup`). Off with `SCRAPTRON_DEMO_SIGNUP=off`:
    /// then only an admin makes demo accounts, from the contact requests (`routes/demo_requests.rs`).
    pub demo_signup: bool,
    /// Where the website's contact form goes (`SCRAPTRON_CONTACT_TO`, e.g. info@example.com). Needs email on.
    pub contact_to: Option<String>,
    /// reCAPTCHA for the contact form (`SCRAPTRON_RECAPTCHA_SECRET`): with it, a message needs a token Google passes.
    pub captcha: Option<crate::captcha::Captcha>,
    /// The website whose contact form posts here from the browser (`SCRAPTRON_SITE_URL` and its `www.`):
    /// a static page has no server of its own to pass the form on. Only `POST /api/contact` takes them.
    pub contact_origins: Vec<String>,
}

/// The server's public address in hosted mode.
#[derive(Debug, Clone)]
pub struct Public {
    /// `https://scraptron.example.com` (no trailing slash).
    pub url: String,
    /// `scraptron.example.com` (the `Host` header the proxy forwards).
    pub host: String,
    /// Served over HTTPS: cookies get `Secure`.
    pub secure: bool,
}

impl Public {
    pub fn parse(url: &str) -> anyhow::Result<Public> {
        let url = url.trim().trim_end_matches('/').to_string();
        let (scheme, rest) = url.split_once("://").ok_or_else(|| anyhow::anyhow!("SCRAPTRON_PUBLIC_URL must start with https:// (or http:// for a test)"))?;
        if !matches!(scheme, "https" | "http") || rest.is_empty() || rest.contains('/') {
            anyhow::bail!("SCRAPTRON_PUBLIC_URL must look like https://scraptron.example.com (no path)");
        }
        Ok(Public { host: rest.to_string(), secure: scheme == "https", url })
    }
}

impl Security {
    /// The manager token for one manager conversation: its tools can only act as that conversation
    /// (and so as the person who owns it).
    pub fn pm_token_for(&self, session: uuid::Uuid) -> String {
        crate::auth::sha256_hex(&format!("{}:{session}", self.pm_token))
    }

    pub fn new(token: String, port: u16, dev: bool) -> Self {
        let mut allowed_hosts = vec![format!("localhost:{port}"), format!("127.0.0.1:{port}")];
        let mut allowed_origins = vec![
            format!("http://localhost:{port}"),
            format!("http://127.0.0.1:{port}"),
        ];
        if dev {
            // Vite dev server proxies /api to us (it rewrites Host to our address; the browser's Origin stays).
            let vite = 5173u16;
            allowed_hosts.push(format!("localhost:{vite}"));
            allowed_origins.push(format!("http://localhost:{vite}"));
            allowed_origins.push(format!("http://127.0.0.1:{vite}"));
        }
        Self {
            pm_token: crate::auth::new_token(),
            token,
            allowed_hosts,
            allowed_origins,
            public: None,
            setup_code: None,
            secrets: crate::secret::SecretBox::random(),
            port,
            mail: None,
            demo_days: None,
            demo_signup: true,
            contact_to: None,
            captcha: None,
            contact_origins: Vec::new(),
        }
    }

    pub fn with_secrets(mut self, b: crate::secret::SecretBox) -> Self {
        self.secrets = b;
        self
    }

    pub fn with_mail(mut self, m: crate::mail::Mailer) -> Self {
        self.mail = Some(Arc::new(m));
        self
    }

    pub fn with_contact(mut self, to: String) -> Self {
        self.contact_to = Some(to);
        self
    }

    /// Lets the website at `site` (e.g. https://example.com, and https://www.example.com) send its contact
    /// form straight from the visitor's browser. Anything that isn't a plain https origin is ignored.
    pub fn with_contact_site(mut self, site: &str) -> Self {
        let site = site.trim().trim_end_matches('/');
        let Some(host) = site.strip_prefix("https://").filter(|h| !h.is_empty() && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':')) else {
            return self;
        };
        let bare = host.strip_prefix("www.").unwrap_or(host);
        for o in [format!("https://{bare}"), format!("https://www.{bare}")] {
            if !self.contact_origins.contains(&o) {
                self.contact_origins.push(o);
            }
        }
        self
    }

    /// The page's origin when it is the website and the request is the contact form, so it may post cross-origin.
    pub fn contact_origin<'a>(&self, path: &str, origin: Option<&'a str>) -> Option<&'a str> {
        origin.filter(|o| path == "/api/contact" && self.contact_to.is_some() && self.contact_origins.iter().any(|x| x == o))
    }

    pub fn with_captcha(mut self, c: crate::captcha::Captcha) -> Self {
        self.captcha = Some(c);
        self
    }

    pub fn with_demo(mut self, days: i64) -> Self {
        self.demo_days = Some(days);
        self
    }

    /// Demo server without public sign-up: admins make the accounts (the sign-in page shows sign-in only).
    pub fn without_signup(mut self) -> Self {
        self.demo_signup = false;
        self
    }

    /// The mailer and the public address links start with, when both are there.
    pub fn mailer(&self) -> Option<(&Arc<crate::mail::Mailer>, &str)> {
        Some((self.mail.as_ref()?, self.public.as_ref()?.url.as_str()))
    }

    /// Hosted mode: also accept the public address (the proxy forwards its Host; browsers send its Origin).
    pub fn hosted(mut self, public: Public, setup_code: Option<String>) -> Self {
        self.allowed_hosts.push(public.host.clone());
        self.allowed_origins.push(public.url.clone());
        self.public = Some(public);
        self.setup_code = setup_code;
        self
    }
}
