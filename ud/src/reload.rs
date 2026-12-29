//! Refresh one application, keeping the user's sessions alive.
use std::env;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use serde_json::json;

use crate::maintenance::Report;

pub fn run(target: &str, pid: Option<u32>, report: &mut Report) -> Result<()> {
    ensure!(
        target == "ghostty" || pid.is_none(),
        "--pid requires ghostty"
    );
    match target {
        "ghostty" => ghostty(pid, report),
        "hyprland" => crate::hypr::reload(report),
        "tmux" => tmux(report),
        "nvim" => nvim(report),
        _ => bail!("Unknown reload target: {target}"),
    }
}

// Config errors can include the contents of commands. Log the phase and
// exit status, keeping raw application output out of the JSONL stream.
pub(crate) fn check(
    command: &mut Command,
    name: &str,
    success: &str,
    failure: &str,
    report: &mut Report,
) -> Result<()> {
    let program = command.get_program().to_string_lossy().into_owned();
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("Could not launch {program}"))?;
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            let msg = if status.success() { success } else { failure };
            report.step(
                name,
                json!({"msg": msg, "program": program, "exit": status.code()}),
            );
            ensure!(status.success(), "{failure} ({status})");
            return Ok(());
        }
        if started.elapsed() >= Duration::from_secs(30) {
            let _ = child.kill();
            let _ = child.wait();
            report.step(
                name,
                json!({"msg": failure, "program": program, "timeout": true}),
            );
            bail!("{failure} (timed out after 30s)");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn home() -> Result<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .context("HOME is unset")
}

fn tmux(report: &mut Report) -> Result<()> {
    let config = home()?.join(".tmux.conf");
    ensure!(config.is_file(), "Missing ~/.tmux.conf");
    // tmux uses the calling pane's TMUX socket or its default server.
    check(
        Command::new("tmux")
            .args(["-N", "source-file", "-n"])
            .arg(&config),
        "tmux-parse",
        "tmux parsed ~/.tmux.conf",
        "Check the running tmux server and the syntax of ~/.tmux.conf",
        report,
    )?;
    check(
        Command::new("tmux").args(["-N", "source-file"]).arg(config),
        "tmux-source",
        "tmux sourced ~/.tmux.conf",
        "tmux failed during reload. Earlier commands may have taken effect",
        report,
    )
}

fn nvim(report: &mut Report) -> Result<()> {
    let config = match env::var_os("XDG_CONFIG_HOME").map(PathBuf::from) {
        Some(root) if root.is_absolute() => root,
        _ => home()?.join(".config"),
    };
    let dir = config
        .join(env::var_os("NVIM_APPNAME").unwrap_or_else(|| "nvim".into()));
    let init = ["init.lua", "init.vim"]
        .map(|name| dir.join(name))
        .into_iter()
        .find(|path| path.is_file())
        .context("Missing Neovim init.lua or init.vim")?;
    // Neovim can exit successfully after errors in the startup file.
    check(
        Command::new("nvim")
            .args(["--headless", "-n", "-i", "NONE", "-u"])
            .arg(init)
            // -c alone runs before VimEnter. Let startup callbacks finish.
            .args(["-c", "autocmd VimEnter * ++once lua vim.schedule(function() vim.cmd(vim.v.errmsg == '' and 'qa!' or 'cquit 1') end)"]),
        "nvim-start",
        "A fresh headless Neovim loaded the config. Existing buffers are untouched",
        "Neovim startup failed. Check startup errors in a fresh Neovim instance",
        report,
    )
}

#[cfg(target_os = "linux")]
fn ghostty(pid: Option<u32>, report: &mut Report) -> Result<()> {
    use std::fs;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::fs::MetadataExt;

    // Compare the installed executable, since a process name alone can match
    // unrelated programs and SIGUSR2 terminates an unprepared process.
    let executable = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .find_map(|dir| fs::canonicalize(dir.join("ghostty")).ok())
        .context("Ghostty is missing from PATH")?;
    let uid = unsafe { libc::geteuid() };
    let eligible = |pid: u32| {
        let dir = PathBuf::from(format!("/proc/{pid}"));
        dir.metadata().is_ok_and(|meta| meta.uid() == uid)
            && fs::read_link(dir.join("exe"))
                .is_ok_and(|path| path == executable)
    };
    let pid = match pid {
        Some(pid) => pid,
        None => {
            let mut candidates = fs::read_dir("/proc")?.filter_map(|entry| {
                let pid = entry.ok()?.file_name().to_str()?.parse().ok()?;
                eligible(pid).then_some(pid)
            });
            let first = candidates
                .next()
                .context("No running Ghostty for this user")?;
            ensure!(
                candidates.next().is_none(),
                "Multiple Ghostty processes. Select one with --pid"
            );
            first
        }
    };
    ensure!(eligible(pid), "Expected a Ghostty PID owned by this user");
    // Bind signalling to this process even if another process reuses the PID.
    let raw = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if raw < 0 {
        return Err(std::io::Error::last_os_error())
            .context("Opening Ghostty pidfd");
    }
    // SAFETY: a successful pidfd_open returns a new owned descriptor.
    let fd = unsafe { OwnedFd::from_raw_fd(raw as i32) };
    ensure!(eligible(pid), "Ghostty process changed");
    // Refuse to validate a different config from the one being reloaded.
    let args = fs::read(format!("/proc/{pid}/cmdline"))?;
    ensure!(
        !args
            .split(|b| *b == 0)
            .take_while(|arg| *arg != b"-e")
            .any(|arg| arg.starts_with(b"--config-file")
                || arg.starts_with(b"--config-default-files")),
        "Cannot validate Ghostty with custom config flags"
    );
    check_config_root(pid.into(), "Ghostty")?;
    check(
        Command::new(&executable).arg("+validate-config"),
        "ghostty-validate",
        "Ghostty validated the default config",
        "Ghostty rejected the config. Run ghostty +validate-config for details",
        report,
    )?;
    // SIGUSR2 terminates an application unless it has registered a handler.
    let status = fs::read_to_string(format!("/proc/{pid}/status"))?;
    let caught = status
        .lines()
        .find_map(|line| line.strip_prefix("SigCgt:"))
        .context("Cannot confirm Ghostty signal handling")?;
    ensure!(
        u64::from_str_radix(caught.trim(), 16)? & (1 << (libc::SIGUSR2 - 1))
            != 0,
        "Ghostty is not accepting reload signals"
    );
    ensure!(eligible(pid), "Ghostty process changed");
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            fd.as_raw_fd(),
            libc::SIGUSR2,
            std::ptr::null::<libc::siginfo_t>(),
            0,
        )
    };
    if result < 0 {
        return Err(std::io::Error::last_os_error())
            .context("Sending Ghostty reload request");
    }
    report.step("ghostty-request", json!({
        "pid":pid, "msg":"Requested a Ghostty reload. The application provides no acknowledgment"
    }));
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn ghostty(_: Option<u32>, _: &mut Report) -> Result<()> {
    bail!("Ghostty reload requires Linux")
}

// Compare only the roots used to locate config files. Never log the
// process environment, which may include credentials.
pub(crate) fn check_config_root(pid: u64, app: &str) -> Result<()> {
    use std::fs;
    use std::os::unix::ffi::OsStrExt;
    let vars = fs::read(format!("/proc/{pid}/environ"))?;
    for key in ["HOME", "XDG_CONFIG_HOME"] {
        let prefix = format!("{key}=");
        let remote = vars
            .split(|b| *b == 0)
            .find_map(|entry| entry.strip_prefix(prefix.as_bytes()));
        ensure!(
            remote == env::var_os(key).as_deref().map(OsStrExt::as_bytes),
            "{app} uses a different {key}. Run from its configuration environment"
        );
    }
    Ok(())
}
