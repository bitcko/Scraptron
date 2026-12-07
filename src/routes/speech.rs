//! Voice in chats: a person's recording becomes text on one of their own machines (whisper.cpp or Whisper
//! on a worker), and the text goes into their message box. Agents never get audio. Where no worker can,
//! the browser's own speech service is used instead, which the app says.

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::access::{self, Actor, Role};
use crate::error::{ApiResult, AppError};
use crate::protocol::ServerMsg;
use crate::state::AppState;

/// The longest recording taken: 5 minutes of 16 kHz mono 16-bit WAV is 9.6 MB.
pub const MAX_AUDIO: usize = 10 << 20;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/speech", get(info))
        .route("/speech/transcribe", post(transcribe).layer(DefaultBodyLimit::max(MAX_AUDIO + (1 << 20))))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SpeechQuery {
    /// The chat the words are for: its own worker is asked first.
    session: Option<Uuid>,
    /// Two lowercase letters, or empty: find out.
    language: String,
}

/// The worker that turns `actor`'s speech into text: the chat's own, when it can and they may drive the chat;
/// else one of their own machines. Never someone else's machine the chat doesn't already run on.
async fn pick(s: &AppState, actor: &Actor, session: Option<Uuid>) -> ApiResult<Option<(Uuid, String)>> {
    if let Some(id) = session {
        let chat = super::sessions::require_session(s, actor, id, Role::Editor).await?;
        super::sessions::require_driver(s, actor, &chat).await?;
        if let Some(w) = chat.worker_id.filter(|w| s.hub.is_online(*w)) {
            if access::run_access(&s.db, actor, w).await?.is_some() {
                let found: Option<String> = sqlx::query_scalar("SELECT name FROM workers WHERE id = $1 AND tools -> 'speech' IS NOT NULL").bind(w).fetch_optional(&s.db).await?;
                if let Some(name) = found {
                    return Ok(Some((w, name)));
                }
            }
        }
    }
    let own: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, name FROM workers WHERE (owner_id = $1 OR (owner_id IS NULL AND $2)) AND tools -> 'speech' IS NOT NULL ORDER BY is_local DESC, last_seen DESC NULLS LAST",
    )
    .bind(actor.id)
    .bind(actor.admin)
    .fetch_all(&s.db)
    .await?;
    Ok(own.into_iter().find(|(w, _)| s.hub.is_online(*w)))
}

/// `GET /api/speech?session=…`: which machine would turn this person's speech into text (`worker: null`: none,
/// so the browser's speech service is used).
async fn info(State(s): State<AppState>, actor: Actor, Query(q): Query<SpeechQuery>) -> ApiResult<Json<Value>> {
    let w = pick(&s, &actor, q.session).await?;
    Ok(Json(json!({ "worker": w.map(|(id, name)| json!({ "id": id, "name": name })) })))
}

/// `POST /api/speech/transcribe?session=…&language=…` with a WAV recording as the body: `{ text, worker_name }`.
async fn transcribe(State(s): State<AppState>, actor: Actor, Query(q): Query<SpeechQuery>, body: Bytes) -> ApiResult<Json<Value>> {
    if !q.language.is_empty() && (q.language.len() != 2 || !q.language.bytes().all(|b| b.is_ascii_lowercase())) {
        return Err(AppError::bad("The language must be two lowercase letters, like en, or left out."));
    }
    let worker = pick(&s, &actor, q.session).await?;
    if body.len() > MAX_AUDIO {
        return Err(AppError::bad("That recording is too long. Keep it under 5 minutes."));
    }
    if !crate::worker::speech::is_wav(&body) {
        return Err(AppError::bad("That recording isn't a WAV file."));
    }
    let (worker, name) = worker.ok_or_else(|| {
        AppError::Conflict("None of your machines can turn speech into text. Install whisper.cpp (with a model in ~/.scraptron/speech) or Whisper on one, or use your browser's speech service.".into())
    })?;
    let request_id = Uuid::new_v4();
    let rx = s.hub.expect_speech(request_id);
    if !s.hub.send(worker, ServerMsg::Transcribe { request_id, audio: crate::b64::encode(&body), language: q.language }) {
        s.hub.forget_speech(request_id);
        return Err(AppError::Conflict(format!("{name} went offline. Try again.")));
    }
    match tokio::time::timeout(std::time::Duration::from_secs(130), rx).await {
        Ok(Ok(Ok(text))) => Ok(Json(json!({ "text": text, "worker_name": name }))),
        Ok(Ok(Err(e))) => Err(AppError::bad(e)),
        _ => {
            s.hub.forget_speech(request_id);
            Err(AppError::Conflict(format!("{name} did not answer in time (an older worker can't turn speech into text; restart it).")))
        }
    }
}
