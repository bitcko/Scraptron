//! The worker installer (`src/install.sh`) against a server that cuts the download, refuses it, or has no build.
#![cfg(unix)]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Command;

/// What the server does with one download.
#[derive(Clone, Copy)]
enum Answer {
    Cut,
    Whole,
    Status(&'static str),
}

/// Runs the installer against a server that gives `answers` in turn: whether it worked, what it said, and the
/// program it installed.
fn install(answers: &[Answer]) -> (bool, String, Option<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let server = format!("http://{}", listener.local_addr().unwrap());
    let answers = answers.to_vec();
    std::thread::spawn(move || {
        for a in answers {
            let (mut c, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8];
            while !head.ends_with(b"\r\n\r\n") && c.read(&mut byte).unwrap_or(0) == 1 {
                head.push(byte[0]);
            }
            assert!(String::from_utf8_lossy(&head).contains("Bearer test-token"));
            let reply = match a {
                Answer::Cut => "HTTP/1.1 200 OK\r\nContent-Length: 99999\r\nConnection: close\r\n\r\nhalf".to_string(),
                Answer::Whole => "HTTP/1.1 200 OK\r\nContent-Length: 13\r\nConnection: close\r\n\r\nthe program 1".to_string(),
                Answer::Status(s) => format!("HTTP/1.1 {s}\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno"),
            };
            c.write_all(reply.as_bytes()).unwrap();
        }
    });
    let home = std::env::temp_dir().join(format!("scraptron-installer-{}", uuid::Uuid::new_v4()));
    let out = Command::new("bash")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/src/install.sh"))
        .envs([("SCRAPTRON_SERVER", server.as_str()), ("SCRAPTRON_WORKER_TOKEN", "test-token"), ("SCRAPTRON_NO_START", "1")])
        .env("SCRAPTRON_HOME", &home)
        .output()
        .unwrap();
    let program = std::fs::read_to_string(home.join("bin/scraptron")).ok();
    assert!(!home.join("bin/scraptron.tmp").exists(), "half a download was left behind");
    let _ = std::fs::remove_dir_all(&home);
    (out.status.success(), String::from_utf8_lossy(&out.stderr).into_owned(), program)
}

#[test]
fn a_cut_download_is_tried_again() {
    let (ok, said, program) = install(&[Answer::Cut, Answer::Whole]);
    assert!(ok, "{said}");
    assert!(said.contains("Trying again (2 of 3)"), "{said}");
    assert_eq!(program.as_deref(), Some("the program 1"));
}

#[test]
fn a_download_cut_every_time_blames_the_connection() {
    let (ok, said, program) = install(&[Answer::Cut, Answer::Cut, Answer::Cut]);
    assert!(!ok && program.is_none());
    assert!(said.contains("cut off 3 times") && said.contains("Your token is not the problem"), "{said}");
}

#[test]
fn a_refusal_says_which_and_is_not_tried_again() {
    let (ok, said, _) = install(&[Answer::Status("401 Unauthorized")]);
    assert!(!ok && said.contains("doesn't know this token") && !said.contains("Trying again"), "{said}");
    let (ok, said, _) = install(&[Answer::Status("404 Not Found")]);
    assert!(!ok && said.contains("has no scraptron for") && !said.contains("Trying again"), "{said}");
}
