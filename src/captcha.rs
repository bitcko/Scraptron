//! reCAPTCHA v3 for the website's contact form: the page asks Google for a token, the form sends it along,
//! and the server asks Google whether it came from a person before it emails the team.
//!
//! On when `SCRAPTRON_RECAPTCHA_SECRET` is set (with the contact form). The secret goes to Google in the
//! request body, never in a URL or a log. When Google can't be reached the message is refused (fails
//! closed): a bot must never get through because Google was slow.

use std::time::Duration;

use serde_json::Value;

/// The action the website's form names when it asks for a token (`landing/app/contact/contact-form.tsx`).
pub const ACTION: &str = "contact";

/// The lowest score Google may give a person when `SCRAPTRON_RECAPTCHA_MIN_SCORE` doesn't say.
const MIN_SCORE: f64 = 0.5;

/// Tokens are about 500 characters; anything far longer isn't one.
const MAX_TOKEN: usize = 4000;

pub enum Captcha {
    /// Google's check with the site's secret key.
    Google { secret: String, min_score: f64 },
    /// Tests: accepts exactly this token.
    Fixed(String),
}

impl Captcha {
    /// From the environment: `SCRAPTRON_RECAPTCHA_SECRET` turns it on; `SCRAPTRON_RECAPTCHA_MIN_SCORE`
    /// (0.0 to 1.0) says how sure Google must be that it's a person.
    pub fn from_env() -> Option<Captcha> {
        let secret = std::env::var("SCRAPTRON_RECAPTCHA_SECRET").ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())?;
        let min_score = std::env::var("SCRAPTRON_RECAPTCHA_MIN_SCORE")
            .ok()
            .and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|v| (0.0..=1.0).contains(v))
            .unwrap_or(MIN_SCORE);
        Some(Captcha::Google { secret, min_score })
    }

    /// Whether `token` came from a person on the contact form.
    pub async fn passes(&self, token: &str) -> bool {
        let token = token.trim();
        if token.is_empty() || token.len() > MAX_TOKEN {
            return false;
        }
        match self {
            Captcha::Fixed(t) => t == token,
            Captcha::Google { secret, min_score } => {
                let (secret, token, min) = (secret.clone(), token.to_string(), *min_score);
                let answer = tokio::task::spawn_blocking(move || -> anyhow::Result<Value> {
                    Ok(ureq::post("https://www.google.com/recaptcha/api/siteverify")
                        .timeout(Duration::from_secs(10))
                        .send_form(&[("secret", secret.as_str()), ("response", token.as_str())])?
                        .into_json()?)
                })
                .await;
                match answer {
                    Ok(Ok(v)) => judge(&v, min),
                    Ok(Err(e)) => {
                        tracing::warn!("reCAPTCHA not reached: {e}");
                        false
                    }
                    Err(e) => {
                        tracing::warn!("reCAPTCHA check stopped: {e}");
                        false
                    }
                }
            }
        }
    }
}

/// Google's answer is a pass when the token is good, was made for the contact form, and the score is high enough.
fn judge(v: &Value, min_score: f64) -> bool {
    v.get("success").and_then(Value::as_bool) == Some(true)
        && v.get("action").and_then(Value::as_str) == Some(ACTION)
        && v.get("score").and_then(Value::as_f64).is_some_and(|s| s >= min_score)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_good_token_for_the_form_with_a_high_score_passes() {
        assert!(judge(&json!({"success": true, "action": "contact", "score": 0.9}), 0.5));
        assert!(judge(&json!({"success": true, "action": "contact", "score": 0.5}), 0.5));
        assert!(!judge(&json!({"success": true, "action": "contact", "score": 0.3}), 0.5));
        assert!(!judge(&json!({"success": true, "action": "login", "score": 0.9}), 0.5));
        assert!(!judge(&json!({"success": false, "action": "contact", "score": 0.9}), 0.5));
        assert!(!judge(&json!({"success": true, "action": "contact"}), 0.5));
        assert!(!judge(&json!({"error-codes": ["invalid-input-secret"]}), 0.5));
    }

    #[tokio::test]
    async fn empty_or_huge_tokens_fail_without_asking() {
        let c = Captcha::Fixed("ok".into());
        assert!(c.passes(" ok ").await);
        assert!(!c.passes("").await);
        assert!(!c.passes("nope").await);
        assert!(!c.passes(&"x".repeat(MAX_TOKEN + 1)).await);
    }
}
