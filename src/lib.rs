//! Scraptron server library: configuration, security, database access and the HTTP API.
//! `src/main.rs` is the command line around it; tests build the same router.

pub mod access;
pub mod activity;
pub mod auth;
pub mod b64;
pub mod backup;
pub mod captcha;
pub mod compat;
pub mod connect;
pub mod error;
pub mod extract;
pub mod hub;
pub mod mail;
pub mod demo;
pub mod import;
pub mod mcp;
pub mod memory;
pub mod network;
pub mod notify;
pub mod os;
pub mod person_mcp;
pub mod pg;
pub mod models;
pub mod protocol;
pub mod routes;
pub mod scheduler;
pub mod secret;
pub mod startup;
pub mod tools;
pub mod totp;
pub mod state;
pub mod validate;
pub mod web;
pub mod worker;

use axum::Router;
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;

pub use state::AppState;

/// Embedded migrations (`migrations/*.sql`).
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// Connects to Postgres and applies pending migrations.
pub async fn connect(database_url: &str) -> anyhow::Result<PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(database_url)
        .await?;
    MIGRATOR.run(&pool).await?;
    Ok(pool)
}

/// The whole app: API routes behind the security layer, then the web UI.
pub fn app(state: AppState) -> Router {
    let api = routes::router();
    // The worker installer and binaries also live on the main address (hosted: the only one).
    let router = Router::new()
        .nest("/api", api)
        .route("/install.sh", axum::routing::get(network::install_sh))
        .route("/install.ps1", axum::routing::get(network::install_ps1))
        .route("/download/scraptron", axum::routing::get(network::download))
        .route("/download/hq", axum::routing::get(network::download));
    let router = web::attach(router, &state);
    router
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::guard,
        ))
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .with_state(state)
}
