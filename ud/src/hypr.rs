//! Check the managed Super+H binding without evaluating user config in doctor.
//! Repairs reapply the saved config and verify the result through compositor IPC.
use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;

use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};

use crate::maintenance::Report;

fn hyprctl(args: &[&str]) -> Result<Vec<u8>> {
    ensure!(
        env::var("HYPRLAND_INSTANCE_SIGNATURE").is_ok_and(|s| !s.is_empty()),
        "Run this command inside the target Hyprland session"
    );
    let output = Command::new("timeout")
        .args(["-k", "2", "10", "hyprctl"])
        .args(args)
        .output()
        .context("Could not run timeout for hyprctl")?;
    ensure!(output.status.code() != Some(124), "hyprctl timed out");
    ensure!(output.status.code() != Some(127), "hyprctl is unavailable");
    ensure!(
        output.status.success(),
        "hyprctl {} failed. Check the selected Hyprland session",
        args.join(" ")
    );
    Ok(output.stdout)
}

fn error_count(report: &mut Report) -> Result<usize> {
    let errors: Vec<String> =
        serde_json::from_slice(&hyprctl(&["-j", "configerrors"])?)
            .context("Could not read Hyprland configuration errors")?;
    // Hyprland 0.57 returns [""] when there are no errors.
    let count = errors.iter().filter(|s| !s.trim().is_empty()).count();
    report.step(
        "configerrors",
        json!({
            "target": "hyprland", "count": count,
            "msg": format!("Hyprland reports {count} configuration errors")
        }),
    );
    Ok(count)
}

// A compositor started with -c may use a completely different configuration.
// Never include the session's command line or Lua output in the journal.
fn validator() -> Result<Command> {
    let instances: Vec<Value> =
        serde_json::from_slice(&hyprctl(&["-j", "instances"])?)?;
    let signature = env::var("HYPRLAND_INSTANCE_SIGNATURE")?;
    let pid = instances
        .iter()
        .find(|instance| instance["instance"] == signature)
        .and_then(|instance| instance["pid"].as_u64())
        .context("Could not identify the active Hyprland session")?;
    crate::reload::check_config_root(pid, "Hyprland")?;
    let args = fs::read_to_string(format!("/proc/{pid}/cmdline"))
        .context("Could not identify the active Hyprland configuration")?;
    let mut cmd = Command::new("Hyprland");
    cmd.arg("--verify-config");
    let mut args = args.split('\0');
    if args.any(|arg| arg == "--config" || arg == "-c") {
        let path = Path::new(args.next().context("Missing config argument")?);
        ensure!(
            path.is_absolute(),
            "Cannot verify a relative Hyprland config path"
        );
        cmd.arg("--config").arg(path);
    }
    Ok(cmd)
}

pub fn reload(report: &mut Report) -> Result<()> {
    crate::reload::check(
        &mut validator()?,
        "validate",
        "Hyprland configuration validated",
        "Hyprland configuration failed validation",
        report,
    )?;
    let reply = hyprctl(&["reload", "config-only"])?;
    ensure!(reply.trim_ascii() == b"ok", "Hyprland rejected the reload");
    report.step(
        "reload",
        json!({
            "target": "hyprland", "mode": "config-only",
            "msg": "Hyprland acknowledged the config-only reload"
        }),
    );
    ensure!(
        error_count(report)? == 0,
        "Inspect the errors with hyprctl configerrors"
    );
    Ok(())
}

fn has_binding(report: &mut Report) -> Result<bool> {
    let binds: Vec<Value> = serde_json::from_slice(&hyprctl(&["-j", "binds"])?)
        .context("Could not read Hyprland bindings")?;
    // The Lua dispatcher argument is an opaque ID. Compare the description
    // and dispatcher exposed by the managed navigation.lua binding.
    let found = binds.iter().any(|bind| {
        bind["modmask"] == 64
            && bind["submap"] == ""
            && bind["key"] == "H"
            && bind["description"] == "Focus on left window"
            && bind["dispatcher"] == "HL.Dispatcher(focus)"
    });
    report.step(
        "verify-binding",
        json!({
            "target": "hyprland", "binding": "SUPER+H",
            "expected": "Focus on left window", "present": found,
            "msg": if found { "Managed Super+H binding is active" }
                   else { "Missing managed Super+H binding" }
        }),
    );
    Ok(found)
}

pub fn doctor(fix: bool, report: &mut Report) -> Result<()> {
    let errors = error_count(report)?;
    ensure!(
        fix || errors == 0,
        "Inspect the errors with hyprctl configerrors. After correcting the config, run ud doctor hyprland --fix"
    );
    if errors == 0 && has_binding(report)? {
        return Ok(());
    }
    ensure!(
        fix,
        "Run ud doctor hyprland --fix to reload the saved config"
    );
    reload(report)?;
    ensure!(
        has_binding(report)?,
        "Super+H is still missing. Check that your Hyprland config loads navigation.lua"
    );
    Ok(())
}
