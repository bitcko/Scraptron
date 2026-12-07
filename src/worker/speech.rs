// SPDX-License-Identifier: Apache-2.0
//! Speech to text on this machine, so a person's voice can stay on their own computers: whisper.cpp
//! (`whisper-cli` with a ggml model) or OpenAI's Whisper (`whisper`, the Python program). The audio comes
//! from the browser as 16 kHz mono WAV; the text goes back into the person's message box.

use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::protocol::SpeechTool;

/// The most a recording may take to turn into text.
const LIMIT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, PartialEq)]
pub enum Engine {
    /// whisper.cpp, with the model file it needs.
    WhisperCpp { model: PathBuf },
    /// OpenAI Whisper, which fetches its own model.
    Whisper,
}

/// A speech-to-text program found here.
#[derive(Debug, Clone, PartialEq)]
pub struct Speech {
    pub program: PathBuf,
    pub engine: Engine,
}

impl Speech {
    /// What the worker reports to the server (no paths).
    pub fn tool(&self) -> SpeechTool {
        match &self.engine {
            Engine::WhisperCpp { model } => SpeechTool { engine: "whisper.cpp".into(), model: model.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() },
            Engine::Whisper => SpeechTool { engine: "whisper".into(), model: "base".into() },
        }
    }
}

/// Where models go by default: `<home>/speech/`.
pub fn models_dir(home: &Path) -> PathBuf {
    home.join("speech")
}

/// What this machine has, if anything. `home` is Scraptron's folder (`~/.scraptron`).
pub fn detect(home: &Path) -> Option<Speech> {
    let program = std::env::var_os("SCRAPTRON_WHISPER").map(PathBuf::from);
    let model = std::env::var_os("SCRAPTRON_WHISPER_MODEL").map(PathBuf::from);
    detect_with(home, program, model)
}

fn fixed(name: &str) -> Vec<PathBuf> {
    if cfg!(unix) {
        ["/opt/homebrew/bin", "/usr/local/bin"].iter().map(|d| Path::new(d).join(name)).collect()
    } else {
        vec![]
    }
}

/// `detect`, with the settings given rather than read.
pub fn detect_with(home: &Path, program: Option<PathBuf>, model: Option<PathBuf>) -> Option<Speech> {
    let cpp = match program {
        Some(p) => Some(p).filter(|p| p.is_file()),
        None => crate::os::find_program("whisper-cli", fixed("whisper-cli")),
    };
    if let Some(program) = cpp {
        if let Some(model) = model.filter(|m| m.is_file()).or_else(|| first_model(&models_dir(home))) {
            return Some(Speech { program, engine: Engine::WhisperCpp { model } });
        }
    }
    crate::os::find_program("whisper", fixed("whisper")).map(|program| Speech { program, engine: Engine::Whisper })
}

/// The first `ggml-*.bin` in `dir`, by name.
fn first_model(dir: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("ggml-") && n.ends_with(".bin")))
        .collect();
    found.sort();
    found.into_iter().next()
}

/// Is this a WAV file (RIFF, WAVE)? Nothing else is passed to the programs.
pub fn is_wav(audio: &[u8]) -> bool {
    audio.len() > 44 && &audio[0..4] == b"RIFF" && &audio[8..12] == b"WAVE"
}

/// A language as the programs take it: two lowercase letters, or `None` for "find out".
fn language(l: &str) -> Option<&str> {
    (l.len() == 2 && l.bytes().all(|b| b.is_ascii_lowercase())).then_some(l)
}

/// The words in `audio` (a WAV file). `tmp` is a folder of the worker's own for the recording, which is
/// removed again afterwards.
pub async fn transcribe(speech: &Speech, tmp: &Path, audio: &[u8], lang: &str) -> Result<String, String> {
    if !is_wav(audio) {
        return Err("That recording isn't a WAV file.".into());
    }
    crate::os::make_private_dir(tmp).map_err(|e| format!("Couldn't make a folder for the recording: {e}"))?;
    let id = uuid::Uuid::new_v4();
    let file = tmp.join(format!("{id}.wav"));
    let out_dir = tmp.join(id.to_string());
    let result = async {
        tokio::fs::write(&file, audio).await.map_err(|e| format!("Couldn't keep the recording: {e}"))?;
        let mut cmd = tokio::process::Command::new(&speech.program);
        super::guard::scrub(&mut cmd);
        cmd.kill_on_drop(true).stdin(std::process::Stdio::null());
        match &speech.engine {
            Engine::WhisperCpp { model } => {
                // English-only models (`*.en.bin`) can't find out the language.
                let english_only = model.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with(".en.bin"));
                let l = if english_only { "en" } else { language(lang).unwrap_or("auto") };
                cmd.arg("-m").arg(model).arg("-f").arg(&file).args(["-nt", "-np", "-l", l]);
            }
            Engine::Whisper => {
                tokio::fs::create_dir_all(&out_dir).await.map_err(|e| format!("Couldn't make a folder for the text: {e}"))?;
                cmd.arg(&file).args(["--model", "base", "--output_format", "txt", "--verbose", "False", "--fp16", "False", "--output_dir"]).arg(&out_dir);
                if let Some(l) = language(lang) {
                    cmd.args(["--language", l]);
                }
            }
        }
        let out = tokio::time::timeout(LIMIT, cmd.output())
            .await
            .map_err(|_| format!("Speech to text took longer than {} seconds.", LIMIT.as_secs()))?
            .map_err(|e| format!("Couldn't run {}: {e}", speech.program.display()))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
            return Err(format!("Speech to text failed{}", if last.is_empty() { ".".to_string() } else { format!(": {}", last.chars().take(300).collect::<String>()) }));
        }
        let text = match speech.engine {
            Engine::WhisperCpp { .. } => String::from_utf8_lossy(&out.stdout).into_owned(),
            Engine::Whisper => tokio::fs::read_to_string(out_dir.join(format!("{id}.txt"))).await.map_err(|e| format!("Speech to text left no text: {e}"))?,
        };
        Ok(tidy(&text))
    }
    .await;
    let _ = tokio::fs::remove_file(&file).await;
    let _ = tokio::fs::remove_dir_all(&out_dir).await;
    result
}

/// One paragraph: lines joined, whisper's markers for silence and noise left out.
fn tidy(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !matches!(*l, "[BLANK_AUDIO]" | "[MUSIC]" | "[NOISE]" | "(silence)"))
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("scraptron-speech-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A WAV header and a little silence.
    pub fn wav() -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        v.resize(64, 0);
        v
    }

    #[test]
    fn whisper_cpp_needs_a_model() {
        let home = dir();
        let program = home.join("whisper-cli");
        std::fs::write(&program, "").unwrap();
        // No model anywhere: whisper.cpp isn't offered (OpenAI's whisper may be, if this machine has it).
        let found = detect_with(&home, Some(program.clone()), None);
        assert!(found.as_ref().is_none_or(|s| s.engine == Engine::Whisper), "{found:?}");
        std::fs::create_dir_all(models_dir(&home)).unwrap();
        std::fs::write(models_dir(&home).join("ggml-small.bin"), "").unwrap();
        std::fs::write(models_dir(&home).join("ggml-base.en.bin"), "").unwrap();
        std::fs::write(models_dir(&home).join("notes.txt"), "").unwrap();
        let s = detect_with(&home, Some(program.clone()), None).unwrap();
        assert_eq!(s.engine, Engine::WhisperCpp { model: models_dir(&home).join("ggml-base.en.bin") });
        assert_eq!(s.tool(), SpeechTool { engine: "whisper.cpp".into(), model: "ggml-base.en.bin".into() });
        // A model named in the settings comes first.
        let named = home.join("mine.bin");
        std::fs::write(&named, "").unwrap();
        assert_eq!(detect_with(&home, Some(program), Some(named.clone())).unwrap().engine, Engine::WhisperCpp { model: named });
    }

    #[test]
    fn only_wav_is_taken() {
        assert!(is_wav(&wav()));
        assert!(!is_wav(b"OggS\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0"));
        assert!(!is_wav(b"RIFF"));
        assert_eq!(language("de"), Some("de"));
        assert_eq!(language("-l"), None);
        assert_eq!(language("auto"), None);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn transcribes_with_the_program_and_cleans_up() {
        let home = dir();
        let program = home.join("whisper-cli");
        // A stand-in: prints its arguments' language and the text, like `whisper-cli -nt -np`.
        std::fs::write(&program, "#!/bin/sh\nfor a; do last=$a; done\n[ -f \"$4\" ] || exit 3\necho \" Hello there.\"\necho \"[BLANK_AUDIO]\"\necho \" Language $last.\"\n").unwrap();
        crate::os::make_runnable(&program).unwrap();
        let model = home.join("ggml-tiny.bin");
        std::fs::write(&model, "").unwrap();
        let s = Speech { program, engine: Engine::WhisperCpp { model } };
        let tmp = home.join("tmp");
        assert_eq!(transcribe(&s, &tmp, &wav(), "de").await.unwrap(), "Hello there. Language de.");
        assert_eq!(transcribe(&s, &tmp, &wav(), "--evil").await.unwrap(), "Hello there. Language auto.");
        assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0, "the recording is gone");
        assert!(transcribe(&s, &tmp, b"not audio", "").await.unwrap_err().contains("WAV"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failing_program_says_why() {
        let home = dir();
        let program = home.join("whisper-cli");
        std::fs::write(&program, "#!/bin/sh\necho 'error: failed to load model' >&2\nexit 1\n").unwrap();
        crate::os::make_runnable(&program).unwrap();
        let s = Speech { program, engine: Engine::WhisperCpp { model: home.join("m.bin") } };
        let e = transcribe(&s, &home.join("tmp"), &wav(), "").await.unwrap_err();
        assert_eq!(e, "Speech to text failed: error: failed to load model");
    }
}
