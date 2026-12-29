use std::env;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Sender};
use std::time::{Duration, Instant};

const JOURNAL_TIMEOUT: Duration = Duration::from_secs(2);

use anyhow::Result;
use serde_json::{Value, json};

// Send events to the same writer as sync. Missing Bun or an unwritable
// journal must never change the outcome of a maintenance command.
struct Journal {
    child: Child,
    id: String,
    events: Option<Sender<String>>,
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
        // Keep all pipe I/O off the command thread. A stalled writer must
        // neither block startup nor prevent a cleanup from finishing.
        let mut input = child.stdin.take()?;
        let output = child.stdout.take()?;
        let (ready, started) = mpsc::channel();
        let (events, queue) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut id = String::new();
            if BufReader::new(output).read_line(&mut id).is_err()
                || ready.send(id.trim().to_owned()).is_err()
            {
                return;
            }
            for line in queue {
                if writeln!(input, "{line}").is_err() {
                    break;
                }
            }
        });
        let id = started.recv_timeout(JOURNAL_TIMEOUT).unwrap_or_default();
        if id.is_empty() {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        Some(Self {
            child,
            id,
            events: Some(events),
        })
    }

    fn send(&self, value: &Value) {
        if let Some(events) = &self.events {
            let _ = events.send(value.to_string());
        }
    }
}

impl Drop for Journal {
    fn drop(&mut self) {
        drop(self.events.take());
        let deadline = Instant::now() + JOURNAL_TIMEOUT;
        while matches!(self.child.try_wait(), Ok(None)) {
            if Instant::now() >= deadline {
                let _ = self.child.kill();
                let _ = self.child.wait();
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

pub struct Report {
    journal: Option<Journal>,
    stream: bool,
    output_error: Option<std::io::Error>,
    previous: Instant,
    steps: Vec<Value>,
    warnings: Vec<Value>,
}

impl Report {
    fn output(&mut self, result: std::io::Result<()>) {
        if let Err(error) = result
            && error.kind() != std::io::ErrorKind::BrokenPipe
        {
            self.output_error.get_or_insert(error);
        }
    }

    pub fn step(&mut self, name: &str, mut fields: Value) {
        fields["event"] = json!("step");
        fields["name"] = json!(name);
        fields["dur_ms"] = json!(self.previous.elapsed().as_millis());
        self.previous = Instant::now();
        if let Some(log) = &mut self.journal {
            log.send(&fields);
        }
        if self.stream {
            if let Some(msg) = fields["msg"].as_str() {
                self.output(writeln!(std::io::stdout(), "{msg}"));
            }
        } else {
            self.steps.push(fields);
        }
    }

    pub fn warn(&mut self, code: &str, msg: &str) {
        let warning = json!({"event":"warn","code":code,"msg":msg});
        if let Some(log) = &mut self.journal {
            log.send(&warning);
        }
        if self.stream {
            self.output(writeln!(std::io::stderr(), "warning: {msg}"));
        } else {
            self.warnings.push(warning);
        }
    }
}

pub fn run(
    tool: &str,
    action: impl FnOnce(&mut Report) -> Result<i32>,
) -> Result<i32> {
    let mut report = Report {
        journal: Journal::start(tool),
        stream: false,
        output_error: None,
        previous: Instant::now(),
        steps: vec![],
        warnings: vec![],
    };
    let result = action(&mut report);
    let exit = result.as_ref().copied().unwrap_or(1);
    if let Some(log) = &mut report.journal {
        if exit != 0 {
            log.send(&json!({"event":"error","code":"maintenance-failed",
                "msg":result.as_ref().err().map(|e|e.to_string()).unwrap_or_else(||format!("{tool} exited with {exit}"))}));
        }
        log.send(&json!({"event":"end","exit":exit}));
    }
    result
}

pub fn execute(
    tool: &str,
    json: bool,
    action: impl FnOnce(&mut Report) -> Result<()>,
) -> Result<i32> {
    let result = run(tool, |report| {
        report.stream = !json;
        let result = action(report);
        if json {
            report.output(writeln!(
                std::io::stdout(),
                "{}",
                json!({
                    "ok": result.is_ok(), "steps":report.steps, "warnings":report.warnings,
                    "error":result.as_ref().err().map(|e|format!("{e:#}")),
                    "run_id":report.journal.as_ref().map(|log|&log.id),
                })
            ));
        }
        if let Some(error) = report.output_error.take() {
            if json || result.is_err() {
                let _ =
                    writeln!(std::io::stderr(), "Cannot write report: {error}");
            }
            result?;
            anyhow::bail!("Cannot write report: {error}");
        }
        result.map(|()| 0)
    });
    if json && result.is_err() {
        return Ok(1);
    }
    result
}
