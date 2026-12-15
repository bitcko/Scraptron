//! The agent tools Scraptron can run an agent on (Claude Code, Codex, Gemini CLI, Antigravity CLI), in one place.
//!
//! Everything that differs by tool matches on [`Tool`] without a catch-all arm, so adding one 
//! makes the compiler point at every place that has to learn about it. Ids are what the database, the API and
//! the worker protocol store (`agents.provider`, `worker_shares.providers`, the keys of a worker's tools).

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Tool {
    Claude,
    Codex,
    Gemini,
    Antigravity,
}

impl Tool {
    /// Every tool, in the order people see them.
    pub const ALL: &'static [Tool] = &[Tool::Claude, Tool::Codex, Tool::Gemini, Tool::Antigravity];

    /// Their ids, in the same order: the allowed values of `agents.provider` and of a share's tools.
    pub const IDS: &'static [&'static str] = &["claude", "codex", "gemini", "antigravity"];

    /// The id stored for it.
    pub fn id(self) -> &'static str {
        match self {
            Tool::Claude => "claude",
            Tool::Codex => "codex",
            Tool::Gemini => "gemini",
            Tool::Antigravity => "antigravity",
        }
    }

    /// Its name as people know it, in messages and the activity log.
    pub fn name(self) -> &'static str {
        match self {
            Tool::Claude => "Claude Code",
            Tool::Codex => "Codex",
            Tool::Gemini => "Gemini CLI",
            Tool::Antigravity => "Antigravity CLI",
        }
    }

    /// The tool with this id, if there is one.
    pub fn parse(id: &str) -> Option<Tool> {
        Tool::ALL.iter().copied().find(|t| t.id() == id)
    }

    /// The tool an agent runs on. An id this version doesn't know (a newer server's) runs on Claude Code, as
    /// before there was a choice; validation keeps unknown ids out of the database.
    pub fn of(provider: &str) -> Tool {
        Tool::parse(provider).unwrap_or(Tool::Claude)
    }

    /// What to say when a worker doesn't have it.
    pub fn missing(self) -> &'static str {
        match self {
            Tool::Claude => "Claude Code is not installed on this worker (no `claude` command found).",
            Tool::Codex => "Codex is not installed on this worker (npm i -g @openai/codex, then codex login).",
            Tool::Gemini => "Gemini CLI is not installed on this worker (npm i -g @google/gemini-cli, then run gemini once to sign in).",
            Tool::Antigravity => "Antigravity CLI is not installed on this worker (see antigravity.google/docs/cli, then run agy once to sign in with Google).",
        }
    }

    /// How its usual login is made on a machine, for "isn't signed in" messages.
    pub fn sign_in(self) -> &'static str {
        match self {
            Tool::Claude => "run `claude` and type /login",
            Tool::Codex => "run `codex login`",
            Tool::Gemini => "run `gemini` once and sign in",
            Tool::Antigravity => "run `agy` once and sign in with Google",
        }
    }

    /// `agents.source` for agents imported from this tool's own agent files; `None` when Scraptron can't import
    /// them yet.
    pub fn import_source(self) -> Option<&'static str> {
        match self {
            Tool::Claude => Some("claude-agents"),
            Tool::Codex => Some("codex-agents"),
            Tool::Gemini | Tool::Antigravity => None,
        }
    }

    /// The ids of the tools whose agent files can be imported.
    pub fn importable() -> Vec<&'static str> {
        Tool::ALL.iter().filter(|t| t.import_source().is_some()).map(|t| t.id()).collect()
    }

    /// Its owner is told when a worker doesn't have it. Gemini CLI and Antigravity CLI are extras: most machines
    /// won't have them.
    pub fn announce_missing(self) -> bool {
        match self {
            Tool::Claude | Tool::Codex => true,
            Tool::Gemini | Tool::Antigravity => false,
        }
    }

    /// Can run an assistant (the CEO Manager, the Product Owner, the Scrum Master), which must be held to
    /// Scraptron's tools only. Antigravity CLI has no way, per run, to take its own tools away.
    pub fn runs_assistants(self) -> bool {
        match self {
            Tool::Claude | Tool::Codex | Tool::Gemini => true,
            Tool::Antigravity => false,
        }
    }

    /// Can sign in to more accounts on one machine, each in a folder of its own. All of them can: Antigravity CLI's
    /// usual login is in the system's keychain, but run with the account's folder as its home it keeps that
    /// account's login in a file there instead.
    pub fn extra_accounts(self) -> bool {
        match self {
            Tool::Claude | Tool::Codex | Tool::Gemini | Tool::Antigravity => true,
        }
    }

    /// Can run on a model server on the worker (Ollama, LM Studio) instead of its own account.
    pub fn local_models(self) -> bool {
        match self {
            Tool::Claude | Tool::Codex => true,
            Tool::Gemini | Tool::Antigravity => false,
        }
    }

    /// Models people can pick when the tool itself can't list them. Claude Code has no list command, but it takes
    /// these aliases for the latest of each kind. `None`: ask the tool on the worker (`worker::models`).
    pub fn fixed_models(self) -> Option<&'static [&'static str]> {
        match self {
            Tool::Claude => Some(&["fable", "opus", "sonnet", "haiku"]),
            Tool::Codex | Tool::Gemini | Tool::Antigravity => None,
        }
    }

    /// The names joined for a sentence: "Claude Code or Codex".
    pub fn names_or() -> String {
        let names: Vec<&str> = Tool::ALL.iter().map(|t| t.name()).collect();
        match names.as_slice() {
            [] => String::new(),
            [one] => one.to_string(),
            [rest @ .., last] => format!("{} or {last}", rest.join(", ")),
        }
    }
}

impl fmt::Display for Tool {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}

#[cfg(test)]
mod tests {
    use super::Tool;

    #[test]
    fn ids_names_and_parsing_agree() {
        assert_eq!(Tool::ALL.iter().map(|t| t.id()).collect::<Vec<_>>(), Tool::IDS);
        for t in Tool::ALL {
            assert_eq!(Tool::parse(t.id()), Some(*t));
            assert_eq!(Tool::of(t.id()), *t);
        }
        assert_eq!(Tool::parse("gemini-ish"), None);
        assert_eq!(Tool::of("gemini-ish"), Tool::Claude, "unknown ids run as before");
        assert_eq!(Tool::names_or(), "Claude Code, Codex, Gemini CLI or Antigravity CLI");
        assert_eq!(Tool::importable(), ["claude", "codex"]);
        assert_eq!(Tool::Codex.to_string(), "Codex");
    }

    #[test]
    fn a_workers_tools_look_as_they_did_on_the_wire() {
        use crate::protocol::Tools;
        // What a worker from before sends: one field per tool.
        let old: Tools = serde_json::from_value(serde_json::json!({ "claude": "2.1.0", "codex": null, "git": "git 2.47" })).unwrap();
        assert_eq!(old.version(Tool::Claude), Some("2.1.0"));
        assert_eq!(old.version(Tool::Codex), None);
        assert_eq!(old.git.as_deref(), Some("git 2.47"));
        // What this one sends: every tool named, `null` when missing, `local` only when there is some.
        let now = serde_json::to_value(Tools::default().with(Tool::Codex, "0.172")).unwrap();
        assert_eq!(now, serde_json::json!({ "claude": null, "codex": "0.172", "gemini": null, "antigravity": null, "git": null }));
    }
}
