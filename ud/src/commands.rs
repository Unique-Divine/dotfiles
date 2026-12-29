use std::env;
use std::ffi::OsStr;
use std::fs;
use std::io::{self, IsTerminal, Read, Write};
use std::os::unix::fs as unix_fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use clap::CommandFactory;
use clap_complete::aot::{Shell, generate};

use crate::cli::{
    Cli, CommandPreview, CompletionShell, DockerCommand, GoCommand,
    HealthCommand, MarkdownCommand, NibiCommand, NibiKeysCommand, NibiNetwork,
    NibiStopArgs, QuickCommand, RustCommand,
};
use crate::process;

pub fn run_go(command: GoCommand) -> Result<i32> {
    match command {
        GoCommand::TestShort(preview) => run_go_script(
            "go test ./... -short 2>&1 | grep -Ev 'no test|no statement'",
            preview,
        ),
        GoCommand::TestIntegration(preview) => run_go_script(
            "go test ./... -run Integration 2>&1 | grep -Ev 'no test|no statement'",
            preview,
        ),
        GoCommand::Test(preview) => run_go_script(
            "go test ./... 2>&1 | grep -Ev 'no test|no statement'",
            preview,
        ),
        GoCommand::Lint(preview) => run_go_script(
            "golangci-lint run --allow-parallel-runners --fix",
            preview,
        ),
        GoCommand::CoverShort(preview) => run_go_coverage(
            "go test ./... -short -cover -coverprofile='/tmp/temp.out' 2>&1 | grep -Ev 'no test|no statement'",
            preview,
        ),
        GoCommand::Cover(preview) => run_go_coverage(
            "go test ./... -cover -coverprofile='/tmp/temp.out' 2>&1 | grep -Ev 'no test|no statement'",
            preview,
        ),
    }
}

fn run_go_script(script: &str, preview: CommandPreview) -> Result<i32> {
    process::run_shell(script, script, preview.cmd)
}

fn run_go_coverage(script: &str, preview: CommandPreview) -> Result<i32> {
    let code = process::run_shell(script, script, preview.cmd)?;
    if preview.cmd || code != 0 {
        return Ok(code);
    }

    let mut coverage = Command::new("go");
    coverage.args([
        "tool",
        "cover",
        "-html=/tmp/temp.out",
        "-o",
        "/tmp/coverage.html",
    ]);
    let code = process::run_quiet(coverage)?;
    if code != 0 {
        return Ok(code);
    }

    for (program, args) in [
        ("wslview", vec!["/tmp/coverage.html"]),
        ("open", vec!["/tmp/coverage.html"]),
        ("explorer.exe", vec!["/tmp/coverage.html"]),
    ] {
        let status = Command::new(program)
            .args(args)
            .stderr(Stdio::null())
            .status();
        if status.is_ok_and(|status| status.success()) {
            return Ok(0);
        }
    }
    println!("Coverage report generated:\n/tmp/coverage.html");
    Ok(0)
}

pub fn run_rust(command: RustCommand) -> Result<i32> {
    match command {
        RustCommand::TestShort(preview) => rust_test_short(preview),
        RustCommand::Test(preview) => {
            let mut command = Command::new("cargo");
            command.arg("test");
            process::run(command, "cargo test", preview.cmd)
        }
        RustCommand::Fmt(preview) => rust_fmt(preview),
        RustCommand::Tidy(preview) => rust_tidy(preview),
        RustCommand::Lint(preview) => {
            let mut command = Command::new("cargo");
            command.args(["clippy", "--fix", "--allow-dirty", "--allow-staged"]);
            process::run(
                command,
                "cargo clippy --fix --allow-dirty --allow-staged",
                preview.cmd,
            )
        }
        RustCommand::ClippyCheck(preview) => {
            let mut command = Command::new("cargo");
            command.arg("clippy");
            process::run(command, "cargo clippy", preview.cmd)
        }
    }
}

fn rust_test_short(preview: CommandPreview) -> Result<i32> {
    let package = current_package_name();
    let mut command = Command::new("cargo");
    command.arg("test").env("RUST_BACKTRACE", "1");
    let display = if let Some(package) = package {
        command.args(["--package", &package]);
        format!("RUST_BACKTRACE=1 cargo test --package \"{package}\"")
    } else {
        "RUST_BACKTRACE=1 cargo test".to_owned()
    };
    process::run(command, &display, preview.cmd)
}

fn current_package_name() -> Option<String> {
    let manifest = fs::read_to_string("Cargo.toml").ok()?;
    manifest.lines().find_map(|line| {
        let value = line.trim().strip_prefix("name")?.trim_start();
        let value = value.strip_prefix('=')?.trim();
        value
            .strip_prefix('"')
            .and_then(|value| value.strip_suffix('"'))
            .map(str::to_owned)
    })
}

fn rust_fmt(preview: CommandPreview) -> Result<i32> {
    let display = "cp \"$DOTFILES/rustfmt.toml\" . && cargo fmt --all";
    println!("{display}");
    if preview.cmd {
        return Ok(0);
    }
    let dotfiles = dotfiles_path()?;
    fs::copy(dotfiles.join("rustfmt.toml"), "rustfmt.toml")
        .context("failed to copy the shared rustfmt.toml")?;
    let mut command = Command::new("cargo");
    command.args(["fmt", "--all"]);
    process::run_quiet(command)
}

fn rust_tidy(preview: CommandPreview) -> Result<i32> {
    if preview.cmd {
        println!("cargo build && ud rs lint && ud rs fmt");
        return Ok(0);
    }

    let mut build = Command::new("cargo");
    build.arg("build");
    let code = process::run(build, "cargo build", false)?;
    if code != 0 {
        return Ok(code);
    }
    let code = run_rust(RustCommand::Lint(CommandPreview { cmd: false }))?;
    if code != 0 {
        return Ok(code);
    }
    run_rust(RustCommand::Fmt(CommandPreview { cmd: false }))
}

pub fn run_markdown(command: MarkdownCommand) -> i32 {
    match command {
        MarkdownCommand::Show => {
            println!("Use command: markdown-preview");
            println!("Install with: bun install -g @mryhryki/markdown-preview");
            0
        }
    }
}

pub fn run_completions(shell: CompletionShell) -> Result<i32> {
    let mut command = Cli::command();
    let binary_name = command.get_name().to_owned();
    let mut stdout = io::stdout();
    match shell {
        CompletionShell::Bash => {
            generate(Shell::Bash, &mut command, binary_name, &mut stdout);
        }
        CompletionShell::Zsh => {
            generate(Shell::Zsh, &mut command, binary_name, &mut stdout);
        }
    }
    Ok(0)
}

pub fn run_health(command: HealthCommand) -> Result<i32> {
    match command {
        HealthCommand::Ssh(crate::cli::SshArgs { live, fix, json }) => {
            let root = env::var_os("BOKU")
                .filter(|path| !path.is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    env::var_os("REPO").map(|p| PathBuf::from(p).join("boku"))
                })
                .or_else(|| dotfiles_path().ok()?.parent().map(Path::to_owned))
                .context("set BOKU to your private checkout for SSH health")?;
            let script = root.join("dotfiles-priv/ssh/health.ts");
            if !script.is_file() {
                bail!(
                    "private SSH health unavailable at {}. Check BOKU",
                    script.display()
                );
            }
            let mut cmd = Command::new("bun");
            cmd.arg(script);
            for (enabled, flag) in
                [(live, "--live"), (fix, "--fix"), (json, "--json")]
            {
                if enabled {
                    cmd.arg(flag);
                }
            }
            process::run_quiet(cmd)
        }
        HealthCommand::Gpg { fix } => {
            let doctor = dotfiles_path()?.join("bin/gpg-agent-doctor");
            let executable = fs::metadata(&doctor).is_ok_and(|metadata| {
                use std::os::unix::fs::PermissionsExt;
                metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
            });
            if !executable {
                bail!(
                    "GPG agent doctor is not executable: {}",
                    doctor.display()
                );
            }
            let mut command = Command::new("bash");
            command.arg(&doctor);
            if fix {
                command.arg("--fix");
            }
            process::run_quiet(command)
        }
    }
}

pub fn run_quick(command: QuickCommand) -> Result<i32> {
    match command {
        QuickCommand::Dotf(preview) => quick_helper("dotf", "dotf", preview),
        QuickCommand::Ip => quick_ip(),
        QuickCommand::Music(preview) => quick_helper("music", "music", preview),
        QuickCommand::Notes(preview) => quick_helper("notes", "notes", preview),
        QuickCommand::Out(preview) => {
            let home = env::var("HOME").context("HOME is not set")?;
            quick_helper("out", &format!("nvim {home}/out.txt"), preview)
        }
        QuickCommand::Symlink { src, dst } => quick_symlink(&src, &dst),
        QuickCommand::Skills(preview) => {
            quick_helper("skills", "skills", preview)
        }
        QuickCommand::Todos(preview) => quick_helper("todos", "todos", preview),
        QuickCommand::WisprReset => quick_wispr_reset(),
    }
}

fn quick_wispr_reset() -> Result<i32> {
    let mut command = Command::new("powershell.exe");
    command.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        include_str!("wispr-reset.ps1"),
    ]);
    process::run_quiet(command).context(
        "Wispr reset requires Windows PowerShell on PATH via WSL interop",
    )
}

fn quick_helper(
    name: &str,
    display: &str,
    preview: CommandPreview,
) -> Result<i32> {
    println!("{display}");
    if preview.cmd {
        return Ok(0);
    }
    run_shell_helper([OsStr::new("quick"), OsStr::new(name)])
}

fn quick_symlink(src: &Path, dst: &Path) -> Result<i32> {
    let parent = dst
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)
        .with_context(|| format!("failed to create {}", parent.display()))?;
    if dst.is_symlink() {
        fs::remove_file(dst)
            .with_context(|| format!("failed to replace {}", dst.display()))?;
    }
    unix_fs::symlink(src, dst).with_context(|| {
        format!(
            "failed to create symbolic link {} -> {}",
            dst.display(),
            src.display()
        )
    })?;
    Ok(0)
}

fn quick_ip() -> Result<i32> {
    let output = Command::new("curl")
        .args(["-s", "--max-time", "12", "https://api.ipify.org"])
        .output()
        .context("failed to query the public IP")?;
    let ip = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if !output.status.success() || ip.is_empty() {
        bail!("Unable to fetch public IP from https://api.ipify.org");
    }
    println!("{ip}");

    let url = format!(
        "http://ip-api.com/line/{ip}?fields=status,country,regionName,city"
    );
    let Ok(output) = Command::new("curl")
        .args(["-s", "--max-time", "12", &url])
        .output()
    else {
        return Ok(0);
    };
    let geo = String::from_utf8_lossy(&output.stdout);
    let mut lines = geo.lines();
    if lines.next() != Some("success") {
        return Ok(0);
    }
    let country = lines.next().unwrap_or_default();
    let region = lines.next().unwrap_or_default();
    let city = lines.next().unwrap_or_default();
    let location = [city, region, country]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    if !location.is_empty() {
        println!("Region: {location}");
    }
    Ok(0)
}

pub fn run_nibi(command: NibiCommand) -> Result<i32> {
    match command {
        NibiCommand::Cfg(network) => match network.command {
            Some(network) => configure_nibi(network),
            None => bail!("missing Nibiru network"),
        },
        NibiCommand::Addrs => {
            for name in [
                "ADDR_VAL",
                "ADDR_UD",
                "ADDR_DELPHI",
                "FAUCET_WEB",
                "FAUCET_DISCORD",
            ] {
                println!("{} {name}", env::var(name).unwrap_or_default());
            }
            Ok(0)
        }
        NibiCommand::GetNibiru => {
            run_shell_helper([OsStr::new("nibi-get-nibiru")])
        }
        NibiCommand::Stop(args) => stop_nibiru(args),
        NibiCommand::Keys(keys) => match keys.command {
            Some(command) => run_nibi_keys(command),
            None => bail!("missing Nibiru keys command"),
        },
    }
}

fn configure_nibi(network: NibiNetwork) -> Result<i32> {
    let (rpc_url, archive_rpc_url, chain_id, archive) = match network {
        NibiNetwork::Local(args) => (
            "http://localhost:26657",
            None,
            "nibiru-localnet-0",
            args.archive,
        ),
        NibiNetwork::Prod(args) => (
            "https://rpc.nibiru.fi:443",
            Some("https://rpc.archive.nibiru.fi:443"),
            "cataclysm-1",
            args.archive,
        ),
        NibiNetwork::Test(args) => (
            "https://rpc.testnet-2.nibiru.fi:443",
            Some("https://rpc.archive.testnet-2.nibiru.fi:443"),
            "nibiru-testnet-2",
            args.archive,
        ),
    };
    let rpc_url = if archive {
        archive_rpc_url.unwrap_or(rpc_url)
    } else {
        rpc_url
    };
    for args in [
        vec!["config", "node", rpc_url],
        vec!["config", "chain-id", chain_id],
        vec!["config", "broadcast-mode", "sync"],
        vec!["config", "output", "json"],
        vec!["config"],
    ] {
        let mut command = Command::new("nibiru");
        command.args(args);
        let code = process::run_quiet(command)?;
        if code != 0 {
            return Ok(code);
        }
    }
    Ok(0)
}

fn run_nibi_keys(command: NibiKeysCommand) -> Result<i32> {
    let name = command.key_name();
    let stdin = io::stdin();
    if stdin.is_terminal() {
        bail!(
            "add-mnem reads the mnemonic from standard input; pipe it in, \
             for example: pass show path/to/mnemonic | ud nibi keys add-mnem \
             --name {name} --stdin"
        );
    }
    let mut input = String::new();
    stdin
        .lock()
        .read_to_string(&mut input)
        .context("failed to read the mnemonic from standard input")?;
    let mnemonic = input.trim();
    if mnemonic.is_empty() {
        bail!("standard input did not contain a mnemonic");
    }
    run_shell_helper_with_input(
        [
            OsStr::new("nibi-keys-add-mnem"),
            OsStr::new("--name"),
            OsStr::new(&name),
        ],
        format!("{mnemonic}\n").as_bytes(),
    )
}

/// Process names that `ud nibi stop --all` matches exactly with pgrep.
const NIBIRU_PROCESS_PATTERN: &str = "nibid|nibiru";
/// How long matched processes get to exit after SIGTERM.
const NIBIRU_STOP_TIMEOUT: Duration = Duration::from_secs(10);
const NIBIRU_STOP_POLL: Duration = Duration::from_millis(200);

fn stop_nibiru(args: NibiStopArgs) -> Result<i32> {
    if !args.all {
        bail!(
            "ud nibi stop sends no signal without --all. Run `ud nibi stop \
             --all` to stop every nibid and nibiru process you own."
        );
    }

    let uid = current_uid()?;
    let pids = find_nibiru_pids(&uid)?;
    if pids.is_empty() {
        println!("No nibiru processes you own are running.");
        println!("Done stopping nibiru processes.");
        return Ok(0);
    }

    for pid in &pids {
        println!("Found nibiru process {pid}");
    }
    let mut signaled = Vec::new();
    let mut unsignaled = Vec::new();
    for &pid in &pids {
        if send_signal("-TERM", pid)? {
            println!("Sent SIGTERM to process {pid}");
            signaled.push(pid);
        } else if send_signal("-0", pid)? {
            unsignaled.push(pid.to_string());
        } else {
            println!("Process {pid} exited before SIGTERM");
        }
    }
    if !unsignaled.is_empty() {
        bail!(
            "could not send SIGTERM to nibiru processes: {}",
            unsignaled.join(" ")
        );
    }

    let deadline = Instant::now() + NIBIRU_STOP_TIMEOUT;
    loop {
        let remaining = find_nibiru_pids(&uid)?
            .into_iter()
            .filter(|pid| signaled.contains(pid))
            .collect::<Vec<_>>();
        if remaining.is_empty() {
            println!("Done stopping nibiru processes.");
            return Ok(0);
        }
        if Instant::now() >= deadline {
            let remaining = remaining
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(" ");
            bail!(
                "nibiru processes still running after {} seconds: {remaining}",
                NIBIRU_STOP_TIMEOUT.as_secs()
            );
        }
        thread::sleep(NIBIRU_STOP_POLL);
    }
}

/// Send `signal` to `pid` with kill(1); return whether kill succeeded.
fn send_signal(signal: &str, pid: u32) -> Result<bool> {
    let status = Command::new("kill")
        .args([signal, "--", &pid.to_string()])
        .stderr(Stdio::null())
        .status()
        .context("failed to run kill")?;
    Ok(status.success())
}

/// Return the effective user ID from `id -u`, which works on Linux and macOS.
fn current_uid() -> Result<String> {
    let output = Command::new("id")
        .arg("-u")
        .output()
        .context("failed to run id -u")?;
    let uid = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if !output.status.success() || uid.parse::<u32>().is_err() {
        bail!("id -u did not print a user ID");
    }
    Ok(uid)
}

/// List PIDs owned by `uid` whose process name is exactly nibid or nibiru.
fn find_nibiru_pids(uid: &str) -> Result<Vec<u32>> {
    let output = Command::new("pgrep")
        .args(["-u", uid, "-x", NIBIRU_PROCESS_PATTERN])
        .output()
        .context("failed to inspect nibiru processes")?;
    match output.status.code() {
        Some(0) => parse_pids(&String::from_utf8_lossy(&output.stdout)),
        // pgrep exits 1 when no process matches.
        Some(1) => Ok(Vec::new()),
        _ => bail!(
            "pgrep failed while inspecting nibiru processes: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ),
    }
}

fn parse_pids(text: &str) -> Result<Vec<u32>> {
    text.split_whitespace()
        .map(|pid| {
            pid.parse::<u32>()
                .with_context(|| format!("pgrep printed an invalid PID: {pid}"))
        })
        .collect()
}

pub fn run_docker(command: DockerCommand) -> Result<i32> {
    let operation = match command {
        DockerCommand::KillAll => "kill-all",
        DockerCommand::Start => "start",
        DockerCommand::Stop => "stop",
    };
    run_shell_helper([OsStr::new("docker"), OsStr::new(operation)])
}

fn dotfiles_path() -> Result<PathBuf> {
    env::var_os("DOTFILES")
        .map(PathBuf::from)
        .ok_or_else(|| anyhow!("DOTFILES is not set; source linux/zsh/zshenv"))
}

fn shell_helper_path() -> Result<PathBuf> {
    if let Some(path) = env::var_os("UD_SHELL_HELPER") {
        return Ok(PathBuf::from(path));
    }
    Ok(dotfiles_path()?.join("linux/zsh/ud/shell.sh"))
}

fn run_shell_helper<I, S>(args: I) -> Result<i32>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let helper = shell_helper_path()?;
    if !helper.is_file() {
        bail!("ud shell helper is missing: {}", helper.display());
    }
    let mut command = Command::new("bash");
    command.arg(&helper).args(args);
    process::run_quiet(command)
}

/// Run the shell helper with `input` as its standard input. Data that must
/// not appear in process arguments goes here.
fn run_shell_helper_with_input<I, S>(args: I, input: &[u8]) -> Result<i32>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let helper = shell_helper_path()?;
    if !helper.is_file() {
        bail!("ud shell helper is missing: {}", helper.display());
    }
    let mut child = Command::new("bash")
        .arg(&helper)
        .args(args)
        .stdin(Stdio::piped())
        .spawn()
        .context("failed to run bash")?;
    let mut child_stdin =
        child.stdin.take().context("failed to open helper stdin")?;
    let written = child_stdin.write_all(input);
    drop(child_stdin);
    let status = child.wait().context("failed to wait for bash")?;
    written.context("failed to write helper stdin")?;
    Ok(process::exit_code(status))
}
