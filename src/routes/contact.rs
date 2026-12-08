//! The website's contact form (`POST /api/contact`): a visitor's message goes by email to the team's address
//! (`SCRAPTRON_CONTACT_TO`), with the visitor as Reply-To so answering it reaches them.
//!
//! Anyone may call it, so it only ever mails that one fixed address (never one the caller names) and is
//! limited per sender and per caller address. Off (404) unless the server sends email and has the address.

use axum::extract::State;
use axum::routing::post;
use axum::{Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::ClientIp;
use crate::error::{ApiResult, AppError};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new().route("/contact", post(send))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContactBody {
    name: String,
    email: String,
    #[serde(default)]
    organization: String,
    reason: String,
    message: String,
}

/// The reasons the website offers, by id (`landing/lib/contact.ts`).
const REASONS: &[(&str, &str)] = &[("install", "Private install or support"), ("demo", "A demo"), ("other", "Something else")];

/// One line of text: trimmed, at most `max` characters, no control characters (they could start new headers).
fn line(v: &str, max: usize, what: &str) -> Result<String, AppError> {
    let v = v.trim();
    if v.chars().count() > max {
        return Err(AppError::bad(format!("Keep the {what} under {max} characters.")));
    }
    if v.chars().any(char::is_control) {
        return Err(AppError::bad(format!("Write the {what} on one line.")));
    }
    Ok(v.to_string())
}

/// `POST /api/contact`: sends the message to the team's inbox.
async fn send(State(s): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<ContactBody>) -> ApiResult<Json<Value>> {
    let (Some(to), Some((mailer, _))) = (s.security.contact_to.as_deref(), s.security.mailer()) else {
        return Err(AppError::NotFound("Not found.".into()));
    };
    let name = line(&b.name, 100, "name")?;
    if name.is_empty() {
        return Err(AppError::bad("Write your name."));
    }
    let email = crate::validate::email(&b.email)?;
    let organization = line(&b.organization, 120, "organization")?;
    let reason = REASONS.iter().find(|(id, _)| *id == b.reason).map(|(_, label)| *label).ok_or_else(|| AppError::bad("Pick a reason."))?;
    let message = b.message.trim();
    let n = message.chars().count();
    if n < 10 {
        return Err(AppError::bad("Write a few words about what you have in mind (10 characters or more)."));
    }
    if n > 4000 {
        return Err(AppError::bad("Keep the message under 4000 characters."));
    }

    // Separate keys from sign-in's, so writing to us never locks anyone out of their account.
    let by_sender = format!("contact:{email}");
    let by_caller = format!("contact-from:{}", ip.map(|i| i.to_string()).unwrap_or_default());
    if s.hub.logins.blocked(&by_sender, None) || s.hub.logins.blocked(&by_caller, None) {
        return Err(AppError::TooMany("Too many messages from here. Wait 15 minutes and try again.".into()));
    }
    s.hub.logins.failed(&by_sender, None);
    s.hub.logins.failed(&by_caller, None);

    let m = crate::mail::ContactMessage { name: &name, email: &email, organization: &organization, reason, message };
    mailer.send(crate::mail::contact(to, &m));
    Ok(Json(json!({ "message": format!("Thanks, your message is on its way. We'll answer at {email}.") })))
}
