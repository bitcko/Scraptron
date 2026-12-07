//! Files people attach to their messages in a chat. The server keeps them (Postgres), the chat's worker fetches
//! them with its own token into the chat's working folder (`.scraptron/uploads/…`, out of git), and the
//! agent's prompt names where they are. A file is its person's until it is sent, then its chat's.
//! The CEO Manager, the Product Owner and the Scrum Master have no file tools: for them the server reads the
//! text out of the file (`crate::extract`) and they get it through Scraptron's `list_attachments` / `read_attachment`.

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use uuid::Uuid;

use crate::access::{Actor, Role};
use crate::auth::PmSession;
use crate::error::{ApiResult, AppError};
use crate::protocol::UploadRef;
use crate::state::AppState;

/// The biggest file taken.
pub const MAX_UPLOAD: usize = 20 << 20;
/// Most files one message carries.
pub const MAX_PER_MESSAGE: usize = 10;
/// Most files a person may have uploaded and not sent yet.
const MAX_WAITING: i64 = 20;

/// How much of a file's text one `read_attachment` answer carries (characters, about 10 000 tokens).
const PART: usize = 40_000;

/// The attachment tools (`/api/pm/attachments…`): every chat may read its own files.
pub fn pm() -> Router<AppState> {
    Router::new().route("/attachments", get(pm_list)).route("/attachments/read", post(pm_read))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/uploads", post(upload).layer(DefaultBodyLimit::max(MAX_UPLOAD + (1 << 20))))
        .route("/uploads/{id}", get(download).delete(remove))
}

/// A file as the chat and the person see it.
#[derive(Debug, Clone, Serialize, FromRow)]
pub struct Attachment {
    pub id: Uuid,
    pub name: String,
    pub size: i64,
    pub mime: String,
}

/// A file about to go with a message.
#[derive(Debug, Clone, FromRow)]
pub struct Upload {
    pub id: Uuid,
    pub name: String,
    pub size: i64,
    pub mime: String,
    pub sha256: String,
}

impl Upload {
    pub fn attachment(&self) -> Attachment {
        Attachment { id: self.id, name: self.name.clone(), size: self.size, mime: self.mime.clone() }
    }
    /// Where the worker puts it, relative to the chat's working folder.
    pub fn path(&self) -> String {
        path_of(self.id, &self.name)
    }
    pub fn reference(&self) -> UploadRef {
        UploadRef { id: self.id, path: self.path(), size: self.size as u64, sha256: self.sha256.clone() }
    }
}

/// `.scraptron/uploads/<first 8 of the id>/<name>`: the person's own file name, never colliding.
pub fn path_of(id: Uuid, name: &str) -> String {
    format!(".scraptron/uploads/{}/{name}", &id.simple().to_string()[..8])
}

/// A file name safe to put in a folder: its last part only, without control characters, slashes, colons,
/// a leading dot or dash, at most 120 characters. Nothing left: `file`.
pub fn clean_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last.chars().filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')).collect();
    let trimmed = kept.trim().trim_start_matches(['.', '-', ' ']).trim_end_matches(['.', ' ']);
    let name: String = trimmed.chars().take(120).collect();
    if name.is_empty() {
        "file".into()
    } else {
        name
    }
}

/// The type a file's name says it is (never from the browser, never sniffed).
pub fn mime_of(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "txt" | "log" => "text/plain",
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// Pictures a browser may show inline from here; everything else downloads.
fn shown_inline(mime: &str) -> bool {
    matches!(mime, "image/png" | "image/jpeg" | "image/gif" | "image/webp")
}

/// "1.2 MB", "240 KB", "512 bytes".
fn size_text(n: i64) -> String {
    match n {
        n if n >= 1 << 20 => format!("{:.1} MB", n as f64 / f64::from(1 << 20)),
        n if n >= 1 << 10 => format!("{} KB", (n + 512) >> 10),
        1 => "1 byte".into(),
        n => format!("{n} bytes"),
    }
}

/// What the agent is told after the person's words: where the files are. An assistant (`assistant`: the
/// CEO Manager, the Product Owner, the Scrum Master) has no file tools, so it reads them with `read_attachment`.
pub fn prompt_note(files: &[Upload], assistant: bool) -> String {
    if files.is_empty() {
        return String::new();
    }
    if assistant {
        let list: Vec<String> = files.iter().map(|f| format!("- {} ({}, {})", f.name, f.mime, size_text(f.size))).collect();
        return format!("\n\n[Attached files:\n{}\nRead them with Scraptron's read_attachment tool (by name) before you plan; list_attachments shows every file in this chat.]", list.join("\n"));
    }
    let list: Vec<String> = files.iter().map(|f| format!("- {} ({}, {})", f.path(), f.mime, size_text(f.size))).collect();
    format!("\n\n[Attached files, saved in your working folder:\n{}\nRead them with your file tools; for Word, Excel, PowerPoint or a PDF you can't open, Scraptron's read_attachment tool gives the text.]", list.join("\n"))
}

/// The message's text and its files, for the agent.
pub fn with_note(text: &str, files: &[Upload], assistant: bool) -> String {
    format!("{text}{}", prompt_note(files, assistant))
}

/// What the chat keeps with the person's message.
pub fn message_data(files: &[Upload]) -> Option<serde_json::Value> {
    (!files.is_empty()).then(|| serde_json::json!({ "attachments": files.iter().map(Upload::attachment).collect::<Vec<_>>() }))
}

/// `user`'s files, not sent yet, in the order asked. Anything else (someone else's, sent already, gone) is
/// refused, so a message never goes with less than the person attached.
pub async fn waiting(db: &sqlx::PgPool, user: Uuid, ids: &[Uuid]) -> ApiResult<Vec<Upload>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut unique = ids.to_vec();
    unique.sort();
    unique.dedup();
    if unique.len() > MAX_PER_MESSAGE {
        return Err(AppError::bad(format!("A message can carry {MAX_PER_MESSAGE} files at most.")));
    }
    let found: Vec<Upload> = sqlx::query_as("SELECT id, name, size, mime, sha256 FROM chat_uploads WHERE id = ANY($1) AND user_id = $2 AND session_id IS NULL")
        .bind(&unique)
        .bind(user)
        .fetch_all(db)
        .await?;
    if found.len() != unique.len() {
        return Err(AppError::bad("One of the attached files was sent already or is gone. Attach it again."));
    }
    let mut out = Vec::new();
    for id in ids {
        if out.iter().any(|u: &Upload| u.id == *id) {
            continue;
        }
        out.extend(found.iter().find(|u| u.id == *id).cloned());
    }
    Ok(out)
}

/// Files of a waiting message (`session_queue.upload_ids`), in order.
pub async fn by_ids(db: &sqlx::PgPool, ids: &[Uuid]) -> Result<Vec<Upload>, sqlx::Error> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let found: Vec<Upload> = sqlx::query_as("SELECT id, name, size, mime, sha256 FROM chat_uploads WHERE id = ANY($1)").bind(ids).fetch_all(db).await?;
    Ok(ids.iter().filter_map(|id| found.iter().find(|u| u.id == *id).cloned()).collect())
}

/// The files now belong to chat `session` (and are sent, when `sent`).
pub async fn tie(db: &sqlx::PgPool, ids: &[Uuid], session: Uuid, sent: bool) -> Result<(), sqlx::Error> {
    if ids.is_empty() {
        return Ok(());
    }
    sqlx::query("UPDATE chat_uploads SET session_id = $2, sent_at = CASE WHEN $3 THEN now() ELSE sent_at END WHERE id = ANY($1)")
        .bind(ids)
        .bind(session)
        .bind(sent)
        .execute(db)
        .await?;
    Ok(())
}

/// Whether chat `session` is an assistant's (the CEO Manager, the Product Owner, the Scrum Master), which
/// reads files through `read_attachment` instead of from its folder.
pub async fn assistant_chat(db: &sqlx::PgPool, session: Uuid) -> Result<bool, sqlx::Error> {
    let kind: Option<String> = sqlx::query_scalar("SELECT a.kind FROM sessions s JOIN agents a ON a.id = s.agent_id WHERE s.id = $1").bind(session).fetch_optional(db).await?;
    Ok(kind.is_some_and(|k| k != "agent"))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct UploadQuery {
    name: String,
    /// The chat it is for: only someone who may drive it.
    session: Option<Uuid>,
}

/// `POST /api/uploads?name=…&session=…` with the file as the body: `{ id, name, size, mime }`.
async fn upload(State(s): State<AppState>, actor: Actor, Query(q): Query<UploadQuery>, body: Bytes) -> ApiResult<(StatusCode, Json<Attachment>)> {
    if let Some(id) = q.session {
        let chat = super::sessions::require_session(&s, &actor, id, Role::Editor).await?;
        super::sessions::require_driver(&s, &actor, &chat).await?;
    }
    if body.is_empty() {
        return Err(AppError::bad("That file is empty."));
    }
    if body.len() > MAX_UPLOAD {
        return Err(AppError::bad("That file is over 20 MB. Send a smaller one, or put it in the project's folder."));
    }
    let name = clean_name(&q.name);
    // Files nobody sent within a day are dropped.
    sqlx::query("DELETE FROM chat_uploads WHERE user_id = $1 AND session_id IS NULL AND created_at < now() - interval '1 day'").bind(actor.id).execute(&s.db).await?;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM chat_uploads WHERE user_id = $1 AND session_id IS NULL").bind(actor.id).fetch_one(&s.db).await?;
    if n >= MAX_WAITING {
        return Err(AppError::Conflict(format!("{MAX_WAITING} files are waiting to be sent. Send them, or remove some.")));
    }
    let sha = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect::<String>();
    let a: Attachment = sqlx::query_as("INSERT INTO chat_uploads (user_id, name, mime, size, sha256, data) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, size, mime")
        .bind(actor.id)
        .bind(&name)
        .bind(mime_of(&name))
        .bind(body.len() as i64)
        .bind(sha)
        .bind(body.as_ref())
        .fetch_one(&s.db)
        .await?;
    Ok((StatusCode::CREATED, Json(a)))
}

/// `DELETE /api/uploads/{id}`: one of your files, before it is sent.
async fn remove(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let n = sqlx::query("DELETE FROM chat_uploads WHERE id = $1 AND user_id = $2 AND session_id IS NULL").bind(id).bind(actor.id).execute(&s.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::not_found("File"));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(FromRow)]
struct Stored {
    user_id: Uuid,
    session_id: Option<Uuid>,
    name: String,
    mime: String,
    data: Vec<u8>,
}

/// The file's bytes, safely: no sniffing, no scripts, and only plain pictures shown inline.
fn serve(f: Stored) -> Response {
    let disposition = format!(
        "{}; filename=\"{}\"",
        if shown_inline(&f.mime) { "inline" } else { "attachment" },
        f.name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' { c } else { '_' }).collect::<String>()
    );
    let kind = if shown_inline(&f.mime) { f.mime.as_str() } else { "application/octet-stream" };
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, kind.to_string()),
            (header::CONTENT_DISPOSITION, disposition),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::CONTENT_SECURITY_POLICY, "sandbox; default-src 'none'".into()),
            (header::CACHE_CONTROL, "private, max-age=3600".into()),
        ],
        Body::from(f.data),
    )
        .into_response()
}

/// `GET /api/uploads/{id}`: for whoever uploaded it, or anyone who may see its chat.
async fn download(State(s): State<AppState>, actor: Actor, Path(id): Path<Uuid>) -> ApiResult<Response> {
    let f: Stored = sqlx::query_as("SELECT user_id, session_id, name, mime, data FROM chat_uploads WHERE id = $1").bind(id).fetch_optional(&s.db).await?.ok_or_else(|| AppError::not_found("File"))?;
    let allowed = f.user_id == actor.id
        || match f.session_id {
            Some(chat) => match super::sessions::fetch(&s.db, chat).await {
                Ok(c) => super::sessions::can_see(&s, &actor, &c).await?,
                Err(_) => false,
            },
            None => false,
        };
    if !allowed {
        return Err(AppError::not_found("File"));
    }
    Ok(serve(f))
}

/// `GET /api/worker/uploads/{id}` with `Authorization: Bearer <worker token>`: a file for the worker that runs
/// its chat, and no other.
pub async fn for_worker(State(s): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> ApiResult<Response> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| AppError::Unauthorized("Worker token missing.".into()))?;
    let worker: Uuid = sqlx::query_scalar("SELECT id FROM workers WHERE token_hash = $1")
        .bind(super::workers::token_hash(token))
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Unknown worker token.".into()))?;
    let data: Vec<u8> = sqlx::query_scalar("SELECT u.data FROM chat_uploads u JOIN sessions c ON c.id = u.session_id WHERE u.id = $1 AND c.worker_id = $2")
        .bind(id)
        .bind(worker)
        .fetch_optional(&s.db)
        .await?
        .ok_or_else(|| AppError::not_found("File"))?;
    Ok((StatusCode::OK, [(header::CONTENT_TYPE, "application/octet-stream")], Body::from(data)).into_response())
}

/// A file of the calling chat, as `list_attachments` shows it.
#[derive(Serialize, FromRow)]
struct ChatFile {
    id: Uuid,
    name: String,
    mime: String,
    size: i64,
    sent_at: Option<chrono::DateTime<chrono::Utc>>,
}

async fn chat_files(s: &AppState, session: Uuid) -> ApiResult<Vec<ChatFile>> {
    Ok(sqlx::query_as("SELECT id, name, mime, size, sent_at FROM chat_uploads WHERE session_id = $1 ORDER BY created_at, name").bind(session).fetch_all(&s.db).await?)
}

/// `list_attachments`: the files people attached in this chat, oldest first.
async fn pm_list(State(s): State<AppState>, Extension(pm): Extension<PmSession>) -> ApiResult<Json<Value>> {
    super::sessions::fetch(&s.db, pm.0).await?;
    let files = chat_files(&s, pm.0).await?;
    let list: Vec<Value> = files.iter().map(|f| json!({ "id": f.id, "name": f.name, "type": f.mime, "size": size_text(f.size), "sent_at": f.sent_at })).collect();
    Ok(Json(json!({ "files": list, "note": if list.is_empty() { "No files were attached in this chat. Ask the person to attach them (the paperclip by the message box)." } else { "Read one with read_attachment and its name." } })))
}

#[derive(Deserialize)]
struct ReadBody {
    /// The file's name, its path as the prompt gave it, or its id (or the first 8 characters of it).
    file: String,
    /// Which part of a long file (1 for the first).
    #[serde(default)]
    part: Option<usize>,
}

/// The one file of `files` that `wanted` names: by id (or its start), then by name or a path ending in it.
fn pick<'a>(files: &'a [ChatFile], wanted: &str) -> Result<&'a ChatFile, String> {
    let w = wanted.trim();
    let name = w.rsplit(['/', '\\']).next().unwrap_or(w);
    let by_id: Vec<&ChatFile> = if w.len() >= 8 && w.chars().all(|c| c.is_ascii_hexdigit() || c == '-') { files.iter().filter(|f| f.id.to_string().starts_with(&w.to_ascii_lowercase())).collect() } else { vec![] };
    let found: Vec<&ChatFile> = if by_id.is_empty() { files.iter().filter(|f| f.name.eq_ignore_ascii_case(name)).collect() } else { by_id };
    // A path names its folder too (`.scraptron/uploads/<8 of the id>/<name>`).
    let found: Vec<&ChatFile> = if found.len() > 1 && w.contains('/') { found.into_iter().filter(|f| path_of(f.id, &f.name) == w).collect() } else { found };
    match found.as_slice() {
        [one] => Ok(one),
        [] => {
            let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
            Err(if names.is_empty() {
                "No files were attached in this chat. Ask the person to attach them (the paperclip by the message box).".into()
            } else {
                format!("No file called {w:?} in this chat. Its files: {}.", names.join(", "))
            })
        }
        many => Err(format!(
            "{} files are called {name:?}; give the id instead: {}.",
            many.len(),
            many.iter().map(|f| f.id.to_string()).collect::<Vec<_>>().join(", ")
        )),
    }
}

/// `read_attachment`: the text of one of this chat's files, in parts of about 40 000 characters.
async fn pm_read(State(s): State<AppState>, Extension(pm): Extension<PmSession>, Json(b): Json<ReadBody>) -> ApiResult<Json<Value>> {
    super::sessions::fetch(&s.db, pm.0).await?;
    let files = chat_files(&s, pm.0).await?;
    let f = pick(&files, &b.file).map_err(AppError::bad)?;
    let kept: Option<String> = sqlx::query_scalar("SELECT text FROM chat_uploads WHERE id = $1").bind(f.id).fetch_one(&s.db).await?;
    let text = match kept {
        Some(t) => t,
        None => {
            let data: Vec<u8> = sqlx::query_scalar("SELECT data FROM chat_uploads WHERE id = $1").bind(f.id).fetch_one(&s.db).await?;
            let name = f.name.clone();
            let t = tokio::task::spawn_blocking(move || crate::extract::text_of(&name, &data))
                .await
                .map_err(|_| AppError::bad(format!("{} couldn't be read. Ask the person for another copy, or for a PDF.", f.name)))?
                .map_err(AppError::bad)?;
            sqlx::query("UPDATE chat_uploads SET text = $2 WHERE id = $1").bind(f.id).bind(&t).execute(&s.db).await?;
            t
        }
    };
    let parts = crate::extract::parts(&text, PART);
    let n = parts.len().max(1);
    let part = b.part.unwrap_or(1);
    if part == 0 || part > n {
        return Err(AppError::bad(format!("{} has {n} part{}; ask for part 1 to {n}.", f.name, if n == 1 { "" } else { "s" })));
    }
    Ok(Json(json!({
        "name": f.name,
        "type": f.mime,
        "part": part,
        "parts": n,
        "text": parts.get(part - 1).copied().unwrap_or(""),
        "next": if part < n { format!("Read part {} next (read_attachment with part {}).", part + 1, part + 1) } else { "That is the end of the file.".to_string() },
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_in_their_folder() {
        assert_eq!(clean_name("report.pdf"), "report.pdf");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("C:\\Users\\me\\notes.txt"), "notes.txt");
        assert_eq!(clean_name("..."), "file");
        assert_eq!(clean_name(".env"), "env");
        assert_eq!(clean_name("-rf now.txt"), "rf now.txt");
        assert_eq!(clean_name("a\u{0}b\nc.md"), "abc.md");
        assert_eq!(clean_name(&"x".repeat(300)).len(), 120);
        assert_eq!(clean_name(""), "file");
        let id = Uuid::parse_str("3f2a9c1e-0000-4000-8000-000000000000").unwrap();
        assert_eq!(path_of(id, "report.pdf"), ".scraptron/uploads/3f2a9c1e/report.pdf");
    }

    #[test]
    fn types_come_from_the_name_and_only_pictures_show_inline() {
        assert_eq!(mime_of("A.PNG"), "image/png");
        assert_eq!(mime_of("notes"), "application/octet-stream");
        assert!(shown_inline(mime_of("x.webp")));
        assert!(!shown_inline(mime_of("x.svg")));
        assert!(!shown_inline(mime_of("x.html")));
    }

    #[test]
    fn the_agent_is_told_where_the_files_are() {
        let f = |name: &str, size| Upload { id: Uuid::parse_str("0b77d2aa-0000-4000-8000-000000000000").unwrap(), name: name.into(), size, mime: mime_of(name).into(), sha256: String::new() };
        assert_eq!(prompt_note(&[], false), "");
        assert_eq!(prompt_note(&[], true), "");
        assert_eq!(
            with_note("Plan from this", &[f("brief.docx", 30_000)], true),
            "Plan from this\n\n[Attached files:\n- brief.docx (application/vnd.openxmlformats-officedocument.wordprocessingml.document, 29 KB)\nRead them with Scraptron's read_attachment tool (by name) before you plan; list_attachments shows every file in this chat.]"
        );
        assert_eq!(
            with_note("Summarise this", &[f("report.pdf", 1_300_000), f("screen.png", 245_000)], false),
            "Summarise this\n\n[Attached files, saved in your working folder:\n- .scraptron/uploads/0b77d2aa/report.pdf (application/pdf, 1.2 MB)\n- .scraptron/uploads/0b77d2aa/screen.png (image/png, 239 KB)\nRead them with your file tools; for Word, Excel, PowerPoint or a PDF you can't open, Scraptron's read_attachment tool gives the text.]"
        );
        assert_eq!(size_text(512), "512 bytes");
        assert_eq!(size_text(1), "1 byte");
    }
}
