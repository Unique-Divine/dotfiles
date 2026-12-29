use std::env;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::Instant;

use anyhow::Result;
use serde_json::{Value, json};

// Send events to the same writer as sync. Missing Bun or an unwritable
// journal must never change the outcome of a maintenance command.
struct Journal {
    child: Child,
}

impl Journal {
    fn start(tool: &str) -> Option<Self> {
        if env::var_os("BOKU_RUNLOG").as_deref() == Some("0".as_ref()) {
            return None;
        }
        let root = PathBuf::from(env::var_os("DOTFILES")?);
        let writer = root.join("runlog/ud.ts");
        if !writer.is_file() {
            return None;
        }
        let mut child = Command::new("bun")
            .args(["--no-env-file", "--no-install"])
            .arg(writer.canonicalize().ok()?)
            .arg(tool)
            .arg(env::current_dir().ok()?)
            .args(env::args_os().skip(1))
            .current_dir(root)
            .env_remove("BOKU_RUNLOG_STDOUT")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut id = String::new();
        let mut reader = BufReader::new(child.stdout.take()?);
        if reader.read_line(&mut id).is_err() || id.trim().is_empty() {
            drop(child.stdin.take());
            let _ = child.wait();
            return None;
        }
        Some(Self { child })
    }

    fn send(&mut self, value: &Value) {
        if let Some(input) = self.child.stdin.as_mut() {
            let _ = writeln!(input, "{value}");
        }
    }
}

impl Drop for Journal {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

pub struct Report {
    journal: Option<Journal>,
    previous: Instant,
}

impl Report {
    pub fn step(&mut self, name: &str, mut fields: Value) {
        fields["event"] = json!("step");
        fields["name"] = json!(name);
        fields["dur_ms"] = json!(self.previous.elapsed().as_millis());
        self.previous = Instant::now();
        if let Some(log) = &mut self.journal {
            log.send(&fields);
        }
    }
}

pub fn run(
    tool: &str,
    action: impl FnOnce(&mut Report) -> Result<i32>,
) -> Result<i32> {
    let mut report = Report {
        journal: Journal::start(tool),
        previous: Instant::now(),
    };
    let result = action(&mut report);
    let exit = result.as_ref().copied().unwrap_or(1);
    if let Some(log) = &mut report.journal {
        if exit != 0 {
            log.send(&json!({"event":"error","code":"maintenance-failed",
                "msg":format!("{tool} exited with {exit}")}));
        }
        log.send(&json!({"event":"end","exit":exit}));
    }
    result
}
