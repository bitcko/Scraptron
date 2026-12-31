use axum::routing::get;
use axum::Router;

use crate::error::AppError;
use crate::state::AppState;

/// How the CEO Manager, the Product Owner and the Scrum Master talk to people. Many who use Scraptron are new
/// to software, so all three explain in plain words; their briefs for agents stay exact.
macro_rules! plain_words {
    () => {
        "How you talk to people:
- Many people here are new to software. Write plain, simple English: short sentences, everyday words, one idea at a time.
- When you need a technical word (branch, pull request, merge, API, sprint, story points, backlog), explain it in a few words the first time, like \"a branch (a separate copy of the code to work in)\".
- Spell out short forms the first time (PR means pull request). Don't pile up jargon, and don't assume people know how git or a terminal works.
- Lead with what matters: what happened, what it means for them, and the one thing they should do next. Prefer a short list to a long paragraph.
- When something failed, say plainly what went wrong and how to fix it, without blame.
- If they ask how something works, explain it simply with a small example. Never make them feel slow for asking.
- The briefs, stories and tasks you write for agents stay precise and technical; plain words are for people.

"
    };
}

pub mod access_tokens;
pub mod accounts;
pub mod account;
pub mod contact;
mod demo_requests;
pub mod machine;
pub mod mcp_http;
pub mod mcp_servers;
pub mod skills;
pub mod security;
pub mod team;
pub mod memory;
pub mod notifications;
mod activity;
mod agents;
pub mod chats;
mod dashboard;
pub mod manager;
mod manager_org;
mod manager_watch;
mod manager_work;
pub mod permissions;
mod pm_app;
mod pm_board;
mod projects;
pub mod review;
pub mod product_owner;
pub mod issues;
pub mod retro;
pub mod scrum;
mod usage;
mod files;
mod backups;
pub mod health;
pub mod sessions;
pub mod speech;
pub mod uploads;
pub mod tasks;
mod teams;
pub mod workers;
mod workspace;

/// Everything under `/api` (the security guard runs before these).
pub fn router() -> Router<AppState> {
    Router::new()
        .merge(health::router())
        .nest("/projects", projects::router())
        .nest("/teams", teams::router())
        .nest("/agents", agents::router())
        .nest("/tasks", tasks::router())
        .route("/dashboard", get(dashboard::get))
        .route("/activity", get(activity::list))
        .nest("/sessions", sessions::router())
        .route("/workers", get(workers::list).post(workers::create))
        .route("/workers/network", get(workers::network).put(workers::set_network))
        .route("/workers/{id}", axum::routing::patch(workers::update).delete(workers::remove))
        .route("/workers/{id}/token", axum::routing::post(workers::rotate))
        .route("/workers/{id}/shares", get(workers::shares).post(workers::invite_share))
        .route("/repos/check", axum::routing::post(workers::check_repo))
        .route("/workers/{id}/files", get(workers::browse))
        .route("/workers/{id}/shares/{user_id}", axum::routing::patch(workers::update_share).delete(workers::remove_share))
        .merge(account::router())
        .merge(contact::router())
        .merge(demo_requests::router())
        .merge(access_tokens::router())
        .merge(accounts::router())
        .merge(mcp_servers::router())
        .merge(mcp_http::router())
        .merge(skills::router())
        .merge(security::router())
        .nest("/pm", pm_router())
        .merge(notifications::router())
        .merge(memory::router())
        .route("/worker/connect", get(workers::connect))
        .route("/worker/uploads/{id}", get(uploads::for_worker))
        .route("/events", get(workers::events))
        .merge(manager::router())
        .merge(manager_org::router())
        .merge(permissions::router())
        .merge(workspace::router())
        .merge(review::router())
        .merge(product_owner::router())
        .merge(issues::router())
        .merge(usage::router())
        .merge(files::router())
        .merge(speech::router())
        .merge(uploads::router())
        .merge(machine::router())
        .merge(backups::router())
        .merge(scrum::router())
        .fallback(|| async { AppError::NotFound("Not found.".into()) })
}

/// What agents' tools call (`scraptron mcp`), without the `/pm` in front.
pub fn pm_router() -> Router<AppState> {
    Router::new().merge(team::pm()).merge(memory::pm()).merge(manager::pm()).merge(manager_org::pm())
        .merge(manager_work::pm()).merge(pm_board::pm()).merge(pm_app::pm()).merge(permissions::pm()).merge(manager_watch::pm()).merge(review::pm()).merge(product_owner::pm()).merge(scrum::pm()).merge(uploads::pm()).merge(machine::pm())
}

