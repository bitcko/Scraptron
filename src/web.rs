//! Serves the built React app (`web/dist`, or the copy inside a release binary). The page signs in with a cookie (no token in it); every unknown
//! path that is not under /api falls back to it so client-side routes work on reload.

use axum::extract::State;
use axum::http::{header, StatusCode, Uri};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use tower_http::services::ServeDir;

use crate::state::AppState;

/// The page's policy on a server people run themselves: nothing leaves for another host.
const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; \
                   connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/// The same in hosted mode (`SCRAPTRON_PUBLIC_URL`), plus Google Analytics' hosts: `/analytics.js` loads
/// gtag.js there (on `*.scraptron.com` only), and gtag.js sends its hits to these.
const CSP_HOSTED: &str = "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; \
                          img-src 'self' data: blob: https:; connect-src 'self' https://*.google-analytics.com \
                          https://*.analytics.google.com https://www.googletagmanager.com; font-src 'self' data:; \
                          frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/// The page's Content-Security-Policy: Google's hosts only on a hosted server.
fn csp(hosted: bool) -> &'static str {
    if hosted {
        CSP_HOSTED
    } else {
        CSP
    }
}

pub fn attach(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    match &state.web_dir {
        Some(dir) => {
            let index = get(index).with_state(state.clone());
            router.fallback_service(ServeDir::new(dir).append_index_html_on_directories(false).fallback(index))
        }
        None if !ASSETS.is_empty() => router.fallback(embedded_file),
        None => router.fallback(|| async {
            Html("<p>Scraptron API is running. In development the UI is served by Vite: <a href=\"http://localhost:5173\">http://localhost:5173</a>.</p>")
        }),
    }
}

mod assets {
    include!(concat!(env!("OUT_DIR"), "/web_assets.rs"));
}
use assets::ASSETS;

/// This binary carries the web app (a release build).
pub fn embedded() -> bool {
    !ASSETS.is_empty()
}

fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// A file of the embedded web app; anything else is the app's page (its routes are the browser's).
async fn embedded_file(State(s): State<AppState>, uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    match ASSETS.iter().find(|(p, _)| *p == path && !p.ends_with("index.html")) {
        Some((p, bytes)) => {
            // Vite's assets have their hash in the name: they never change.
            let cache = if p.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
            ([(header::CONTENT_TYPE, content_type(p)), (header::CACHE_CONTROL, cache)], *bytes).into_response()
        }
        None => match ASSETS.iter().find(|(p, _)| *p == "index.html") {
            Some((_, html)) => page(&s, String::from_utf8_lossy(html).into_owned()),
            None => Html("UI not built.").into_response(),
        },
    }
}

fn page(s: &AppState, html: String) -> Response {
    (
        [
            (header::CONTENT_SECURITY_POLICY, csp(s.security.public.is_some())),
            (header::X_FRAME_OPTIONS, "DENY"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Html(html),
    )
        .into_response()
}

async fn index(State(s): State<AppState>) -> Response {
    let Some(dir) = &s.web_dir else {
        return Html("UI not built.").into_response();
    };
    match tokio::fs::read_to_string(dir.join("index.html")).await {
        Ok(html) => page(&s, html),
        Err(_) => Html("UI not built. Run `npm run build` in web/.").into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::{content_type, csp};

    #[test]
    fn embedded_files_have_their_type() {
        assert_eq!(content_type("assets/index-abc.js"), "text/javascript; charset=utf-8");
        assert_eq!(content_type("landing.html"), "text/html; charset=utf-8");
        assert_eq!(content_type("assets/x.woff2"), "font/woff2");
        assert_eq!(content_type("manifest.webmanifest"), "application/manifest+json");
        assert_eq!(content_type("weird"), "application/octet-stream");
    }

    #[test]
    fn only_a_hosted_page_may_reach_google_analytics() {
        let local = csp(false);
        assert!(local.contains("script-src 'self';"), "{local}");
        assert!(local.contains("connect-src 'self';"), "{local}");
        assert!(!local.contains("google"), "{local}");

        let hosted = csp(true);
        assert!(hosted.contains("script-src 'self' https://www.googletagmanager.com;"), "{hosted}");
        assert!(
            hosted.contains("connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com;"),
            "{hosted}"
        );
        // The rest stays as strict as the local policy: still no inline scripts, frames or other hosts.
        assert!(!hosted.contains("unsafe-eval") && !hosted.contains("script-src 'self' 'unsafe-inline'"), "{hosted}");
        for part in ["default-src 'self';", "frame-ancestors 'none';", "base-uri 'none';", "form-action 'none'", "img-src 'self' data: blob: https:;"] {
            assert!(local.contains(part) && hosted.contains(part), "{part}");
        }
    }
}
