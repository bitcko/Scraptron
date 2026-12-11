//! Reads agent files: Claude Code's (`~/.claude/agents/*.md`: YAML front matter + the system prompt) and
//! Codex's (`~/.codex/agents/*.toml`: `name`, `description`, `developer_instructions`, `model`).

use crate::tools::Tool;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct FoundAgent {
    pub name: String,
    /// First sentence of the description, as a short role line.
    pub role: String,
    pub description: String,
    /// The file body: the agent's system prompt.
    pub instructions: String,
    /// `inherit` and empty become "" (use the default model).
    pub model: String,
}

/// What a worker found in one tool's agent folder on its machine.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AgentFiles {
    /// The folder it read, as that machine names it.
    pub folder: String,
    #[serde(default)]
    pub agents: Vec<FoundAgent>,
    /// Why it couldn't read the folder; empty when it could.
    #[serde(default)]
    pub error: String,
}

/// Where a tool keeps its agents on this machine: `~/.claude/agents`, or Codex's (`$CODEX_HOME`, else `~/.codex`) `agents`.
pub fn agents_dir(tool: &str) -> Option<PathBuf> {
    let home = crate::os::home();
    match Tool::parse(tool)? {
        Tool::Claude => Some(home?.join(".claude").join("agents")),
        Tool::Codex => Some(std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| home.map(|h| h.join(".codex")))?.join("agents")),
        // Not imported yet (`Tool::import_source`).
        Tool::Gemini | Tool::Antigravity => None,
    }
}

/// Run on a worker: reads `tool`'s agent folder on this machine.
pub fn on_this_machine(tool: &str) -> AgentFiles {
    match agents_dir(tool) {
        Some(dir) => read_tool_dir(&dir, tool),
        None => AgentFiles { error: "This worker doesn't know where that tool keeps its agents.".into(), ..Default::default() },
    }
}

/// Reads a folder of `tool`'s agent files.
pub fn read_tool_dir(dir: &Path, tool: &str) -> AgentFiles {
    let folder = dir.display().to_string();
    let read = match Tool::of(tool) {
        Tool::Claude => read_dir(dir),
        Tool::Codex => read_codex_dir(dir),
        Tool::Gemini => Err(AppError::bad("Scraptron can't import Gemini CLI agents yet.")),
        Tool::Antigravity => Err(AppError::bad("Scraptron can't import Antigravity CLI agents yet.")),
    };
    match read {
        Ok(agents) => AgentFiles { folder, agents, error: String::new() },
        Err(e) => AgentFiles { folder, agents: vec![], error: e.to_string() },
    }
}

pub fn read_dir(dir: &Path) -> Result<Vec<FoundAgent>, AppError> {
    read_files(dir, "md", parse)
}

/// Codex's custom agents: one TOML file each.
pub fn read_codex_dir(dir: &Path) -> Result<Vec<FoundAgent>, AppError> {
    read_files(dir, "toml", parse_codex)
}

fn read_files(dir: &Path, ext: &str, parse: fn(&str, &str) -> Option<FoundAgent>) -> Result<Vec<FoundAgent>, AppError> {
    let entries = std::fs::read_dir(dir)
        .map_err(|e| AppError::bad(format!("Cannot read {}: {e}", dir.display())))?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some(ext) || !path.is_file() {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        if let Some(a) = parse(&text, &stem) {
            out.push(a);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub fn parse(text: &str, fallback_name: &str) -> Option<FoundAgent> {
    let text = text.replace("\r\n", "\n");
    let rest = text.strip_prefix("---\n")?;
    let end = rest.find("\n---")?;
    let (front, body) = (&rest[..end], &rest[end + 4..]);
    let body = body.strip_prefix('\n').unwrap_or(body).trim().to_string();

    let mut name = String::new();
    let mut description = String::new();
    let mut model = String::new();
    let lines: Vec<&str> = front.lines().collect();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        if key.starts_with(' ') {
            continue;
        }
        let mut value = value.trim().to_string();
        if matches!(value.as_str(), ">" | ">-" | ">+" | "|" | "|-" | "|+") {
            let folded = value.starts_with('>');
            let mut block = Vec::new();
            while i < lines.len() && (lines[i].starts_with(' ') || lines[i].is_empty()) {
                block.push(lines[i].trim());
                i += 1;
            }
            value = if folded {
                block.join(" ")
            } else {
                block.join("\n")
            }
            .trim()
            .to_string();
        } else if value.len() >= 2
            && ((value.starts_with('"') && value.ends_with('"'))
                || (value.starts_with('\'') && value.ends_with('\'')))
        {
            value = value[1..value.len() - 1].to_string();
        }
        match key.trim() {
            "name" => name = value,
            "description" => description = value,
            "model" => model = value,
            _ => {}
        }
    }
    if name.is_empty() {
        name = fallback_name.to_string();
    }
    if name.is_empty() {
        return None;
    }
    if model == "inherit" {
        model.clear();
    }
    Some(FoundAgent {
        role: first_sentence(&description),
        name,
        description,
        instructions: body,
        model,
    })
}

/// A Codex agent file. Only its top-level text keys matter here; tables (`[mcp_servers.x]`) and other
/// values are passed over. The file stem stands in for a missing `name`.
pub fn parse_codex(text: &str, fallback_name: &str) -> Option<FoundAgent> {
    let keys = toml_strings(&text.replace("\r\n", "\n"));
    let get = |k: &str| keys.iter().find(|(key, _)| key == k).map(|(_, v)| v.trim().to_string()).unwrap_or_default();
    let mut name = get("name");
    if name.is_empty() {
        name = fallback_name.to_string();
    }
    if name.is_empty() {
        return None;
    }
    let description = get("description");
    Some(FoundAgent { role: first_sentence(&description), name, description, instructions: get("developer_instructions"), model: get("model") })
}

/// The top-level `key = "text"` pairs of a TOML file (basic, literal and multi-line strings), up to its first table.
fn toml_strings(src: &str) -> Vec<(String, String)> {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    let skip_line = |i: &mut usize| {
        while *i < c.len() && c[*i] != '\n' {
            *i += 1;
        }
    };
    loop {
        while i < c.len() && c[i].is_whitespace() {
            i += 1;
        }
        if i >= c.len() || c[i] == '[' {
            break;
        }
        if c[i] == '#' {
            skip_line(&mut i);
            continue;
        }
        let start = i;
        while i < c.len() && c[i] != '=' && c[i] != '\n' {
            i += 1;
        }
        if i >= c.len() || c[i] != '=' {
            continue;
        }
        let key: String = c[start..i].iter().collect::<String>().trim().trim_matches('"').to_string();
        i += 1;
        while i < c.len() && (c[i] == ' ' || c[i] == '\t') {
            i += 1;
        }
        let rest = |n: usize, s: &str| c[n..].iter().take(s.chars().count()).collect::<String>() == s;
        let value = if rest(i, "\"\"\"") || rest(i, "'''") {
            let quote = c[i];
            let basic = quote == '"';
            i += 3;
            if i < c.len() && c[i] == '\n' {
                i += 1;
            }
            let mut v = String::new();
            while i < c.len() && !(c[i] == quote && rest(i, if basic { "\"\"\"" } else { "'''" })) {
                if basic && c[i] == '\\' {
                    i = escape(&c, i, &mut v);
                } else {
                    v.push(c[i]);
                    i += 1;
                }
            }
            i += 3;
            // A string may end with up to two more quotes inside the closing three.
            while i < c.len() && c[i] == quote {
                v.push(quote);
                i += 1;
            }
            Some(v)
        } else if i < c.len() && (c[i] == '"' || c[i] == '\'') {
            let quote = c[i];
            i += 1;
            let mut v = String::new();
            while i < c.len() && c[i] != quote && c[i] != '\n' {
                if quote == '"' && c[i] == '\\' {
                    i = escape(&c, i, &mut v);
                } else {
                    v.push(c[i]);
                    i += 1;
                }
            }
            i += 1;
            Some(v)
        } else {
            // Not text (a number, a list over several lines…): skip it, brackets included.
            let mut depth = 0i32;
            while i < c.len() {
                match c[i] {
                    '[' | '{' => depth += 1,
                    ']' | '}' => depth -= 1,
                    '\n' if depth <= 0 => break,
                    _ => {}
                }
                i += 1;
            }
            None
        };
        skip_line(&mut i);
        if let Some(v) = value {
            out.push((key, v));
        }
    }
    out
}

/// One escape in a basic string (`c[i]` is the backslash); returns where reading goes on.
fn escape(c: &[char], i: usize, v: &mut String) -> usize {
    let Some(&e) = c.get(i + 1) else { return i + 1 };
    let simple = match e {
        'n' => Some('\n'),
        't' => Some('\t'),
        'r' => Some('\r'),
        '"' => Some('"'),
        '\\' => Some('\\'),
        'b' => Some('\u{8}'),
        'f' => Some('\u{c}'),
        _ => None,
    };
    if let Some(ch) = simple {
        v.push(ch);
        return i + 2;
    }
    if e == 'u' || e == 'U' {
        let n = if e == 'u' { 4 } else { 8 };
        let hex: String = c.iter().skip(i + 2).take(n).collect();
        if let Some(ch) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
            v.push(ch);
        }
        return i + 2 + n;
    }
    // A backslash at the end of a line joins it to the next, without the spaces between.
    if e == '\n' || e == ' ' || e == '\t' {
        let mut j = i + 1;
        while j < c.len() && c[j].is_whitespace() {
            j += 1;
        }
        return j;
    }
    v.push(e);
    i + 2
}

fn first_sentence(s: &str) -> String {
    let end = s.find(". ").map(|i| i + 1).unwrap_or(s.len());
    let mut out: String = s[..end].chars().take(120).collect();
    if out.ends_with('.') {
        out.pop();
    }
    out
}

/// A stable, pleasant colour per name (HSL hue from a hash).
pub fn color_for(name: &str) -> String {
    let mut h: u32 = 2166136261;
    for b in name.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(16777619);
    }
    let hue = (h % 360) as f64;
    let (s, l) = (0.5, 0.5);
    let c = (1.0 - (2.0 * l - 1.0_f64).abs()) * s;
    let x = c * (1.0 - ((hue / 60.0) % 2.0 - 1.0).abs());
    let m = l - c / 2.0;
    let (r, g, b) = match hue as u32 {
        0..=59 => (c, x, 0.0),
        60..=119 => (x, c, 0.0),
        120..=179 => (0.0, c, x),
        180..=239 => (0.0, x, c),
        240..=299 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let to = |v: f64| ((v + m) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", to(r), to(g), to(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_worker_reads_a_tool_folder_or_says_why_not() {
        let dir = std::env::temp_dir().join(format!("scraptron-agents-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("dev.md"), "---\nname: dev\ndescription: Builds.\n---\nBuild.\n").unwrap();
        let f = read_tool_dir(&dir, "claude");
        assert_eq!((f.agents.len(), f.error.as_str(), f.folder), (1, "", dir.display().to_string()));
        let gone = read_tool_dir(&dir.join("nope"), "codex");
        assert!(gone.agents.is_empty() && gone.error.contains("nope"), "{gone:?}");
        assert!(on_this_machine("bash").error.contains("doesn't know"));
        assert!(agents_dir("claude").is_none_or(|d| d.ends_with(".claude/agents")));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn parses_plain_front_matter() {
        let a = parse("---\nname: backend-dev\ndescription: Rust API developer. Use for endpoints.\ntools: Read, Bash\nmodel: inherit\n---\n\nYou build APIs.\n", "x").unwrap();
        assert_eq!(a.name, "backend-dev");
        assert_eq!(a.role, "Rust API developer");
        assert_eq!(a.description, "Rust API developer. Use for endpoints.");
        assert_eq!(a.instructions, "You build APIs.");
        assert_eq!(a.model, "");
    }

    #[test]
    fn parses_folded_description() {
        let a = parse("---\nname: hive-tester\ndescription: >-\n  Builds this mobile app,\n  runs Hive tests.\n---\nBody", "x").unwrap();
        assert_eq!(a.description, "Builds this mobile app, runs Hive tests.");
    }

    #[test]
    fn needs_front_matter() {
        assert!(parse("no front matter", "x").is_none());
    }

    #[test]
    fn parses_codex_agent_files() {
        let a = parse_codex(
            "# A reviewer\nname = \"reviewer\"\ndescription = 'Reads diffs. Use before a PR.'\nmodel = \"gpt-5-codex\"\nmodel_reasoning_effort = \"high\"\nnickname_candidates = [\n  \"Rex\",\n  \"Rae\",\n]\ndeveloper_instructions = \"\"\"\nYou review code.\nSay \"why\".\n\"\"\"\n\n[mcp_servers.docs]\nname = \"not this\"\n",
            "x",
        )
        .unwrap();
        assert_eq!(a.name, "reviewer");
        assert_eq!(a.role, "Reads diffs");
        assert_eq!(a.model, "gpt-5-codex");
        assert_eq!(a.instructions, "You review code.\nSay \"why\".");
    }

    #[test]
    fn codex_files_take_their_name_from_the_file() {
        let a = parse_codex("description = \"Writes \\\"docs\\\"\\n\"\ndeveloper_instructions = '''Keep it short.'''\n", "doc-writer").unwrap();
        assert_eq!(a.name, "doc-writer");
        assert_eq!(a.description, "Writes \"docs\"");
        assert_eq!(a.instructions, "Keep it short.");
        assert!(parse_codex("", "").is_none());
    }

    #[test]
    fn colours_are_hex_and_stable() {
        let c = color_for("copywriter");
        assert_eq!(c, color_for("copywriter"));
        assert_eq!(c.len(), 7);
    }
}
