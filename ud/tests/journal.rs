use serde_json::Value;
use std::{fs, process::Command};

#[test]
fn failed_health_is_recorded_without_changing_its_exit() {
    if Command::new("bun").arg("--version").output().is_err() {
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_ud"));
    cmd.env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("DOTFILES", concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .env("BOKU", root.path())
        .env("BOKU_HOME", root.path())
        .env("BOKU_RUN_ID", "261001T120000Z-sync-abcd")
        .args(["health", "ssh"]);
    let output = cmd.output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    let day = fs::read_dir(root.path().join("runs"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let file = fs::read_dir(day)
        .unwrap()
        .flatten()
        .find(|e| e.file_name() != "index.jsonl")
        .unwrap();
    let contents = fs::read_to_string(file.path()).unwrap();
    assert!(contents.contains("private SSH health unavailable"));
    let events: Vec<Value> = contents
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(events[0]["parent_run_id"], "261001T120000Z-sync-abcd");
    assert_eq!(events.last().unwrap()["exit"], 1);
    assert!(events.iter().any(|v| v["event"] == "error"));
    for path in [file.path(), root.path().join("disabled")] {
        cmd.env("BOKU_HOME", &path);
        if !path.exists() {
            cmd.env("BOKU_RUNLOG", "0");
        }
        let retry = cmd.output().unwrap();
        assert_eq!(retry.status, output.status);
        assert_eq!(retry.stderr, output.stderr);
        assert!(!path.join("runs").exists());
    }
}

#[test]
fn output_failures_do_not_interrupt_the_journal() {
    use std::process::Stdio;
    if Command::new("bun").arg("--version").output().is_err() {
        return;
    }
    for (json, full) in
        [(false, false), (true, false), (false, true), (true, true)]
    {
        let home = tempfile::tempdir().unwrap();
        let sink = if full {
            Stdio::from(
                fs::OpenOptions::new()
                    .write(true)
                    .open("/dev/full")
                    .unwrap(),
            )
        } else {
            let (reader, writer) = std::io::pipe().unwrap();
            drop(reader);
            Stdio::from(writer)
        };
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_ud"));
        cmd.env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap())
            .env("DOTFILES", concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
            .env("BOKU_HOME", home.path())
            .stdout(sink)
            .args(["clean", "deps"])
            .arg(home.path());
        if full {
            cmd.stderr(
                fs::OpenOptions::new()
                    .write(true)
                    .open("/dev/full")
                    .unwrap(),
            );
        }
        if json {
            cmd.arg("--json");
        }
        assert_eq!(cmd.status().unwrap().code(), Some(i32::from(full)));
        let day = fs::read_dir(home.path().join("runs"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let file = fs::read_dir(day)
            .unwrap()
            .flatten()
            .find(|f| f.file_name() != "index.jsonl")
            .unwrap();
        let log = fs::read_to_string(file.path()).unwrap();
        let end: Value =
            serde_json::from_str(log.lines().last().unwrap()).unwrap();
        assert_eq!(end["event"], "end");
        assert_eq!(end["exit"], u8::from(full));
    }
}
