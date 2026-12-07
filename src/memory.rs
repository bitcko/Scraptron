//! What agents remember between chats: their own notes per project, notes shared by a project's
//! agents, and the CEO Manager's notes per person. The latest notes go into every new chat's
//! instructions; agents add and remove them with the `remember` / `forget` tools.

use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

/// Longest note.
pub const MAX_NOTE: usize = 1000;
/// Most notes kept per place (one agent on one project, one project, one manager person).
pub const MAX_NOTES: i64 = 200;
/// Most notes put into a chat's instructions, newest first, and at most this many characters.
const BRIEF_NOTES: usize = 40;
const BRIEF_CHARS: usize = 6000;

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct Note {
    pub id: Uuid,
    pub agent_id: Option<Uuid>,
    pub project_id: Option<Uuid>,
    pub author: String,
    pub text: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    /// `agent` (one agent's), `project` (shared), `manager`.
    pub scope: String,
    /// The chat that wrote it.
    #[serde(skip)]
    pub session_id: Option<Uuid>,
}

pub const NOTE_SELECT: &str = "SELECT id, agent_id, project_id, author, text, created_at, updated_at, session_id,
    CASE WHEN agent_id IS NULL THEN 'project' WHEN project_id IS NULL THEN 'manager' ELSE 'agent' END AS scope FROM memories";

/// The note, tidied: trimmed, not empty, not too long.
pub fn clean(text: &str) -> Result<String, String> {
    let t = text.trim();
    if t.is_empty() {
        return Err("Write the note first.".into());
    }
    if t.chars().count() > MAX_NOTE {
        return Err(format!("Keep a note under {MAX_NOTE} characters; split it into several."));
    }
    Ok(t.to_string())
}

/// An agent's notes on a project, then the project's shared notes (newest first).
pub async fn for_agent(db: &PgPool, agent: Uuid, project: Uuid) -> Result<Vec<Note>, sqlx::Error> {
    sqlx::query_as(&format!(
        "{NOTE_SELECT} WHERE project_id = $2 AND (agent_id = $1 OR agent_id IS NULL) ORDER BY (agent_id IS NULL), updated_at DESC"
    ))
    .bind(agent)
    .bind(project)
    .fetch_all(db)
    .await
}

/// The manager's notes for one person.
pub async fn for_manager(db: &PgPool, manager: Uuid, user: Uuid) -> Result<Vec<Note>, sqlx::Error> {
    sqlx::query_as(&format!("{NOTE_SELECT} WHERE agent_id = $1 AND project_id IS NULL AND user_id = $2 ORDER BY updated_at DESC"))
        .bind(manager)
        .bind(user)
        .fetch_all(db)
        .await
}

/// The notes as instructions, and a digest that changes when someone else (not `session`) changed them.
pub fn brief(notes: &[Note], session: Option<Uuid>, manager: bool) -> (String, String) {
    let digest = notes
        .iter()
        .filter(|n| session.is_none() || n.session_id != session)
        .map(|n| format!("{}:{}", n.id, n.updated_at.timestamp_micros()))
        .collect::<Vec<_>>()
        .join("|");
    if notes.is_empty() {
        let s = if manager {
            "\n\nScraptron memory: you have no notes yet. Use `remember` to keep what matters for later chats (the CEO's preferences, decisions, what is planned next). Keep notes short, one fact each."
        } else {
            "\n\nScraptron memory: no notes yet for this project. When you learn something later chats should know (a decision, where something is, a gotcha, what's next), call `remember`; shared=true for what every agent on the project should know. Keep notes short, one fact each."
        };
        return (s.into(), digest);
    }
    let mut out = String::from(if manager {
        "\n\nScraptron memory: your notes from earlier chats with this CEO (newest first). Trust them unless the CEO says otherwise; `forget` outdated ones:"
    } else {
        "\n\nScraptron memory: notes from earlier chats (newest first). Yours are marked [you]; [team] notes are shared by every agent on this project. Trust them unless the code or the person says otherwise; `forget` outdated ones, `remember` new facts:"
    });
    let mut used = 0;
    for n in notes.iter().take(BRIEF_NOTES) {
        let tag = match n.scope.as_str() {
            "project" => format!("[team, by {}]", if n.author.is_empty() { "someone" } else { &n.author }),
            "agent" => "[you]".to_string(),
            _ => String::new(),
        };
        let line = format!("\n- {tag}{}{} (id {})", if tag.is_empty() { "" } else { " " }, n.text.replace('\n', " "), short(n.id));
        used += line.len();
        if used > BRIEF_CHARS {
            out.push_str("\n- … older notes left out; use `recall` to see all.");
            break;
        }
        out.push_str(&line);
    }
    (out, digest)
}

/// The first 8 characters of an id (what agents pass to `forget`).
pub fn short(id: Uuid) -> String {
    id.to_string()[..8].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(text: &str, scope: &str) -> Note {
        Note { id: Uuid::new_v4(), agent_id: None, project_id: None, author: "Kai".into(), text: text.into(), created_at: Utc::now(), updated_at: Utc::now(), scope: scope.into(), session_id: None }
    }

    #[test]
    fn brief_marks_whose_notes_and_ignores_own_changes() {
        let s = Uuid::new_v4();
        let mine = Note { session_id: Some(s), ..note("Auth uses JWT", "agent") };
        let team = note("Deploys go\nthrough CI", "project");
        let (text, d1) = brief(&[mine.clone(), team.clone()], Some(s), false);
        assert!(text.contains("[you] Auth uses JWT"));
        assert!(text.contains("[team, by Kai] Deploys go through CI"));
        assert!(text.contains(&short(team.id)));
        // A note this chat wrote doesn't count as news for it.
        assert!(!d1.contains(&mine.id.to_string()) && d1.contains(&team.id.to_string()));
        assert!(clean("  ").is_err());
        assert!(clean(&"x".repeat(MAX_NOTE + 1)).is_err());
        assert!(brief(&[], None, true).0.contains("no notes yet"));
    }
}
