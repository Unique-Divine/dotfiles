use std::env;
use std::process::{Command, Stdio};

use anyhow::{Context, Result, ensure};
use serde_json::json;

use crate::{
    cli::{DoctorCommand, HealthCommand},
    commands, maintenance,
};

pub fn run(command: DoctorCommand) -> Result<i32> {
    match command {
        DoctorCommand::Hyprland { fix, json } => {
            maintenance::execute("ud-doctor", json, |report| {
                crate::hypr::doctor(fix, report)
            })
        }
        DoctorCommand::Ssh(args) => {
            let (live, fix) = (args.live, args.fix);
            // The private helper verifies effective settings after installation
            // and owns the existing SSH JSON array contract.
            maintenance::run("ud-doctor", |report| {
                let code = commands::run_health(HealthCommand::Ssh(args))?;
                report.step("ssh-check", json!({
                    "live":live,"fix":fix,"exit":code,
                    "msg":if code==0 {"SSH checks passed"} else {"Inspect SSH configuration findings"}
                }));
                Ok(code)
            })
        }
        DoctorCommand::Gpg { fix, json } => {
            maintenance::execute("ud-doctor", json, |report| gpg(fix, report))
        }
    }
}

// A socket file can survive a dead agent. Ask for its PID without allowing
// gpg-connect-agent to start a missing agent during a read-only check.
fn responsive() -> Result<bool> {
    let probe = Command::new("timeout")
        .args([
            "-k",
            "2",
            "5",
            "gpg-connect-agent",
            "--no-autostart",
            "GETINFO pid",
            "/bye",
        ])
        .stdin(Stdio::null())
        .output()
        .context("Cannot probe gpg-agent")?;
    ensure!(
        !matches!(probe.status.code(), Some(126 | 127)),
        "Cannot execute gpg-connect-agent"
    );
    Ok(probe.status.success() && probe.stdout.starts_with(b"D "))
}

fn gpg(fix: bool, report: &mut maintenance::Report) -> Result<()> {
    let healthy = responsive()?;
    let msg = if healthy {
        "GPG agent answered. For stuck pinentry or terminal issues, inspect ud health gpg"
    } else {
        "GPG agent did not answer"
    };
    report.step("gpg-probe", json!({"responsive":healthy, "msg":msg}));
    if healthy {
        return Ok(());
    }
    ensure!(fix, "Run ud doctor gpg --fix to restore the GPG agent");
    // Respect GNUPGHOME and avoid restarting systemd when it is set.
    let custom_home = env::var_os("GNUPGHOME").is_some_and(|v| !v.is_empty());
    if !custom_home {
        report.warn(
            "agent-restart",
            "Restarting the GPG service can clear cached passphrases",
        );
    }
    let status = if custom_home {
        Command::new("timeout")
            .args(["-k", "2", "10", "gpgconf"])
            .args(["--launch", "gpg-agent"])
            .status()?
    } else {
        Command::new("timeout")
            .args(["-k", "2", "20", "bash"])
            .arg(
                std::path::PathBuf::from(
                    env::var_os("DOTFILES").context("DOTFILES is unset")?,
                )
                .join("bin/gpg-agent-doctor"),
            )
            .arg("--fix")
            .stdout(Stdio::null())
            .status()?
    };
    report.step(
        "gpg-repair",
        json!({"exit":status.code(),"msg":"Attempted to restore the GPG agent"}),
    );
    ensure!(status.success(), "GPG repair failed. Check ud health gpg");
    let restored = responsive()?;
    let msg = if restored {
        "GPG agent responds after repair"
    } else {
        "GPG agent still unavailable"
    };
    report.step("gpg-verify", json!({"responsive":restored,"msg":msg}));
    ensure!(restored, "GPG agent still unavailable after repair");
    Ok(())
}
