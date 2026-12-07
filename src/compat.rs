//! Installs from before the rename to Scraptron (it was Scrapyard, and Agent HQ before that; its command
//! was `hq`). What people already have keeps working: their settings, their data folder, and machines
//! whose worker hasn't updated yet. New installs only ever see the new names.

use std::path::{Path, PathBuf};

/// Settings under their new names (`HQ_PORT` → `SCRAPTRON_PORT`), for those that aren't set there already.
fn renamed(vars: &[(String, String)]) -> Vec<(String, String)> {
    vars.iter()
        .filter_map(|(k, v)| k.strip_prefix("HQ_").filter(|k| !k.is_empty()).map(|k| (format!("SCRAPTRON_{k}"), v.clone())))
        .filter(|(k, _)| !vars.iter().any(|(x, _)| x == k))
        .collect()
}

/// Takes over settings with their old names, and drops those names: some hold secrets that are removed
/// from the environment later, under their new name only. Call first thing, while nothing else runs.
pub fn adopt_settings() {
    let vars: Vec<(String, String)> = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?))).collect();
    for (k, v) in renamed(&vars) {
        std::env::set_var(k, v);
    }
    for (k, _) in vars.iter().filter(|(k, _)| k.starts_with("HQ_")) {
        std::env::remove_var(k);
    }
}

/// The data folder: `~/.scraptron`, or an existing `~/.hq` where it is. It isn't moved: chats, git and
/// Claude Code know their worktrees by that path.
pub fn home_in(user: &Path) -> PathBuf {
    let (new, old) = (user.join(".scraptron"), user.join(".hq"));
    if !new.exists() && old.is_dir() {
        old
    } else {
        new
    }
}

/// A request header, also by its old name (`x-scraptron-token`, `x-hq-token`).
pub fn header<'a>(headers: &'a axum::http::HeaderMap, name: &str) -> Option<&'a str> {
    let old = name.replacen("x-scraptron-", "x-hq-", 1);
    headers.get(name).or_else(|| headers.get(old.as_str())).and_then(|v| v.to_str().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_settings_count_unless_the_new_ones_are_set() {
        let v = |l: &[(&str, &str)]| l.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<Vec<_>>();
        let vars = v(&[("HQ_PORT", "4780"), ("HQ_HOME", "/old"), ("SCRAPTRON_HOME", "/new"), ("HQX", "1"), ("MY_HQ_PORT", "2"), ("HQ_", "3")]);
        assert_eq!(renamed(&vars), v(&[("SCRAPTRON_PORT", "4780")]));
    }

    #[test]
    fn an_existing_data_folder_is_used_where_it_is() {
        let d = std::env::temp_dir().join(format!("scraptron-home-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(home_in(&d), d.join(".scraptron"), "a new install");
        std::fs::create_dir(d.join(".hq")).unwrap();
        assert_eq!(home_in(&d), d.join(".hq"), "its worktrees are known by this path");
        std::fs::create_dir(d.join(".scraptron")).unwrap();
        assert_eq!(home_in(&d), d.join(".scraptron"), "the new one wins once there is one");
        std::fs::remove_dir_all(d).unwrap();
    }
}
