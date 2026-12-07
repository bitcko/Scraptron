// SPDX-License-Identifier: Apache-2.0
//! A person's own skills (`AgentSpec::skills`) where each tool finds them for one chat
//! (`docs/research/agent-tools-spike.md`): Claude Code a plugin folder (`--plugin-dir`), Codex an extra skills
//! root (`skills/extraRoots/set`), Gemini CLI the chat folder's `.agents/skills/` for the turn.

use std::path::{Path, PathBuf};

use crate::protocol::SkillSpec;

/// A path inside a skill's folder that stays inside it (the server checks too).
fn safe(path: &str) -> bool {
    !path.is_empty() && !path.starts_with('/') && !path.contains('\\') && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..")
}

fn write_skill(dir: &Path, s: &SkillSpec) -> std::io::Result<()> {
    for (path, text) in s.files.iter().filter(|(p, _)| safe(p)) {
        let file = dir.join(path);
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&file, text)?;
    }
    Ok(())
}

/// The chat's own skills folder under the worker's home, as a Claude Code plugin whose `skills/` is also what
/// Codex is pointed at. Written fresh each time; `None` when there are no skills.
pub fn session_dir(home: &Path, session: uuid::Uuid, skills: &[SkillSpec]) -> std::io::Result<Option<PathBuf>> {
    let dir = home.join("skills").join(&session.simple().to_string()[..12]);
    let _ = std::fs::remove_dir_all(&dir);
    if skills.is_empty() {
        return Ok(None);
    }
    std::fs::create_dir_all(dir.join(".claude-plugin"))?;
    std::fs::write(dir.join(".claude-plugin").join("plugin.json"), r#"{"name":"scraptron-skills","version":"1.0.0","description":"Skills Scraptron gives this chat"}"#)?;
    for s in skills.iter().filter(|s| safe(&s.name)) {
        write_skill(&dir.join("skills").join(&s.name), s)?;
    }
    Ok(Some(dir))
}

/// The folders this turn put in the chat folder for Gemini CLI, to take out after it.
#[derive(Debug, Default)]
pub struct Placed(Vec<PathBuf>);

/// Gemini CLI: each skill as `.agents/skills/scraptron-<name>/` in the chat folder (so a project's own skills
/// are never touched), hidden from git like the settings.
pub fn place_in(cwd: &Path, skills: &[SkillSpec]) -> std::io::Result<Placed> {
    let mut placed = Placed::default();
    for s in skills.iter().filter(|s| safe(&s.name)) {
        let dir = cwd.join(".agents").join("skills").join(format!("scraptron-{}", s.name));
        let _ = std::fs::remove_dir_all(&dir);
        write_skill(&dir, s)?;
        placed.0.push(dir);
    }
    if !placed.0.is_empty() {
        super::gemini::hide_from_git(cwd, "/.agents/skills/scraptron-*/");
    }
    Ok(placed)
}

impl Placed {
    pub fn remove(self) {
        for d in &self.0 {
            let _ = std::fs::remove_dir_all(d);
            // The folders above, only when nothing else is in them.
            if let Some(skills) = d.parent() {
                let _ = std::fs::remove_dir(skills);
                if let Some(agents) = skills.parent() {
                    let _ = std::fs::remove_dir(agents);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(name: &str) -> SkillSpec {
        SkillSpec { name: name.into(), files: [("SKILL.md".to_string(), format!("---\nname: {name}\ndescription: d\n---\nBody")), ("scripts/run.sh".to_string(), "echo hi".to_string()), ("../escape".to_string(), "x".to_string())].into() }
    }

    #[test]
    fn a_chats_skills_folder_is_a_plugin_and_stays_inside() {
        let home = std::env::temp_dir().join(format!("scraptron-skills-{}", uuid::Uuid::new_v4()));
        let id = uuid::Uuid::new_v4();
        let dir = session_dir(&home, id, &[skill("release-steps")]).unwrap().unwrap();
        assert!(dir.join(".claude-plugin/plugin.json").is_file());
        assert!(std::fs::read_to_string(dir.join("skills/release-steps/SKILL.md")).unwrap().contains("name: release-steps"));
        assert!(dir.join("skills/release-steps/scripts/run.sh").is_file());
        assert!(!dir.join("skills/escape").exists() && !home.join("skills").join("escape").exists(), "no file outside its folder");
        assert!(session_dir(&home, id, &[]).unwrap().is_none() && !dir.exists(), "none left when there are none");

        let cwd = home.join("work");
        std::fs::create_dir_all(cwd.join(".agents/skills/own")).unwrap();
        let placed = place_in(&cwd, &[skill("release-steps")]).unwrap();
        assert!(cwd.join(".agents/skills/scraptron-release-steps/SKILL.md").is_file());
        placed.remove();
        assert!(!cwd.join(".agents/skills/scraptron-release-steps").exists());
        assert!(cwd.join(".agents/skills/own").is_dir(), "the project's own skills stay");
        let _ = std::fs::remove_dir_all(&home);
    }
}
