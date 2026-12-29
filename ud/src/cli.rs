use std::ffi::OsString;
use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};

#[derive(Debug, Parser)]
#[command(
    name = "ud",
    version,
    about = "Run Unique's common development and workstation commands",
    disable_help_subcommand = true
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Reload terminal settings or check Neovim in a fresh instance.
    Reload(ReloadArgs),
    /// Preview cleanup or move matches to Trash.
    Clean(CleanArgs),
    /// Publish and list public files.
    Fs(crate::fs::FsArgs),
    /// Run common Go workflows.
    Go(Nested<GoCommand>),
    /// Run common Rust and Cargo workflows.
    Rs(Nested<RustCommand>),
    /// Open or inspect Markdown files.
    Md(Nested<MarkdownCommand>),
    /// Manage Nibiru CLI configuration and local processes.
    Nibi(Nested<NibiCommand>),
    /// Manage Docker Desktop and containers under WSL.
    Docker(Nested<DockerCommand>),
    /// Diagnose local workstation tools.
    Health(Nested<HealthCommand>),
    /// Diagnose workstation issues and verify explicit repairs.
    Doctor(Nested<DoctorCommand>),
    /// Lint files and report findings as path:line.
    Lint(Nested<LintCommand>),
    /// Inspect executable ud plugins.
    Plugin(Nested<PluginCommand>),
    /// Generate shell completion definitions.
    Completions(CompletionArgs),
    /// Run personal editing, navigation, and workstation shortcuts.
    #[command(alias = "q", alias = "cfg")]
    Quick(Nested<QuickCommand>),
    /// Show help for ud or one command path.
    #[command(alias = "h")]
    Help(HelpArgs),
    #[command(external_subcommand)]
    External(Vec<OsString>),
}

#[derive(Debug, Args)]
pub struct Nested<T: Subcommand> {
    #[command(subcommand)]
    pub command: Option<T>,
}

#[derive(Debug, Args)]
pub struct HelpArgs {
    /// Command path whose help should be displayed.
    pub command: Vec<String>,
}

#[derive(Debug, Args)]
pub struct CommandPreview {
    /// Print the underlying command without running it.
    #[arg(long)]
    pub cmd: bool,
}

#[derive(Debug, Args)]
pub struct CompletionArgs {
    /// Shell for which to generate completions.
    pub shell: CompletionShell,
}

#[derive(Debug, Clone, Copy, ValueEnum)]
pub enum CompletionShell {
    /// Bash completion function.
    Bash,
    /// Zsh completion function.
    Zsh,
}

#[derive(Debug, Subcommand)]
pub enum GoCommand {
    /// Run short Go tests.
    #[command(name = "test-short", alias = "ts")]
    TestShort(CommandPreview),
    /// Run Go integration tests.
    #[command(name = "test-int", alias = "ti")]
    TestIntegration(CommandPreview),
    /// Run all Go tests.
    #[command(alias = "t")]
    Test(CommandPreview),
    /// Run golangci-lint and apply fixes.
    Lint(CommandPreview),
    /// Run short tests and open an HTML coverage report.
    #[command(name = "cover-short", alias = "cs")]
    CoverShort(CommandPreview),
    /// Run all tests and open an HTML coverage report.
    #[command(alias = "c")]
    Cover(CommandPreview),
}

#[derive(Debug, Subcommand)]
pub enum RustCommand {
    /// Run tests for the current package when one is declared.
    #[command(name = "test-short", alias = "ts")]
    TestShort(CommandPreview),
    /// Run all Cargo tests.
    #[command(alias = "t")]
    Test(CommandPreview),
    /// Copy the shared rustfmt configuration and format the workspace.
    Fmt(CommandPreview),
    /// Build, lint, and format the workspace.
    Tidy(CommandPreview),
    /// Run Clippy and apply fixes.
    #[command(alias = "clippy")]
    Lint(CommandPreview),
    /// Run Clippy without changing files.
    #[command(name = "clippy-check")]
    ClippyCheck(CommandPreview),
}

#[derive(Debug, Subcommand)]
pub enum MarkdownCommand {
    /// Print installation details for the Markdown previewer.
    Show,
}

#[derive(Debug, Subcommand)]
pub enum NibiCommand {
    /// Set nibiru to a known network with JSON output.
    Cfg(Nested<NibiNetwork>),
    /// Print common Nibiru addresses from the environment.
    Addrs,
    /// Install the published Nibiru CLI through Bun.
    #[command(name = "get-nibiru", alias = "gn")]
    GetNibiru,
    /// Stop every nibid and nibiru process you own; requires --all.
    #[command(
        after_help = "Without --all, the command exits without sending a signal. With --all, it lists each matching PID owned by the current user, sends SIGTERM, and fails if any process is still running after 10 seconds."
    )]
    Stop(NibiStopArgs),
    /// Manage local Nibiru test keys.
    Keys(Nested<NibiKeysCommand>),
}

#[derive(Debug, Args, Clone, Copy)]
pub struct NibiStopArgs {
    /// Stop every nibid or nibiru process you own, not one selected node.
    #[arg(long)]
    pub all: bool,
}

#[derive(Debug, Subcommand, Clone, Copy)]
pub enum NibiNetwork {
    /// Local Nibiru network.
    Local(NibiCfgArgs),
    /// Nibiru mainnet.
    Prod(NibiCfgArgs),
    /// Nibiru testnet.
    Test(NibiCfgArgs),
}

#[derive(Debug, Args, Clone, Copy)]
pub struct NibiCfgArgs {
    /// Use the network's archive RPC when available.
    #[arg(long)]
    pub archive: bool,
}

#[derive(Debug, Subcommand)]
pub enum NibiKeysCommand {
    /// Recover a local test key from a mnemonic read on standard input.
    #[command(
        name = "add-mnem",
        after_help = "Pipe the mnemonic on standard input, for example:\n  pass show path/to/mnemonic | ud nibi keys add-mnem --name alice --stdin\n\nThe mnemonic reaches `nibiru keys add --recover` only on standard input. This command uses the test keyring backend."
    )]
    AddMnemonic {
        /// Name for the local key.
        #[arg(long)]
        name: String,
        /// Read the mnemonic from standard input (required).
        #[arg(long, required = true)]
        stdin: bool,
    },
}

impl NibiKeysCommand {
    /// Return the key name; `--stdin` is the only input mode.
    pub fn key_name(self) -> String {
        match self {
            Self::AddMnemonic { name, .. } => name,
        }
    }
}

#[derive(Debug, Subcommand)]
pub enum DockerCommand {
    /// Stop containers and remove volumes for running Compose projects.
    #[command(name = "kill-all")]
    KillAll,
    /// Start Docker Desktop when it is not ready.
    Start,
    /// Stop Docker Desktop.
    Stop,
}

#[derive(Debug, Subcommand)]
pub enum HealthCommand {
    /// Check workstation SSH aliases with the private Boku configuration.
    Ssh(SshArgs),
    /// Diagnose gpg-agent and optionally restart it.
    Gpg {
        /// Restart gpg-agent and refresh its terminal binding.
        #[arg(long)]
        fix: bool,
    },
}

#[derive(Debug, Args)]
pub struct SshArgs {
    /// Test fresh, noninteractive connections.
    #[arg(long, conflicts_with = "fix")]
    pub live: bool,
    /// Restore managed configuration, preserving local changes.
    #[arg(long)]
    pub fix: bool,
    /// Print findings as a JSON array.
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Subcommand)]
pub enum DoctorCommand {
    /// Check the managed Super+H binding and compositor errors.
    Hyprland {
        /// Reload the saved configuration if the binding is missing.
        #[arg(long)]
        fix: bool,
        #[arg(long)]
        json: bool,
    },
    /// Check workstation SSH aliases with the private Boku configuration.
    Ssh(SshArgs),
    /// Probe gpg-agent without starting it.
    Gpg {
        /// Repair an unresponsive agent. A restart can clear cached passphrases.
        #[arg(long)]
        fix: bool,
        #[arg(long)]
        json: bool,
    },
}

#[derive(Debug, Subcommand)]
pub enum LintCommand {
    /// Check that each recipe has exactly one doc comment line.
    ///
    /// Finds files named justfile, Justfile, .justfile, or ending in .just
    /// under each directory, skipping gitignored files. Exits 1 on errors.
    Just {
        /// Files, directories, or quoted globs (default: current directory).
        paths: Vec<PathBuf>,
        /// Print only errors; info still counts in the summary.
        #[arg(long)]
        hide_info: bool,
    },
}

#[derive(Debug, Subcommand)]
pub enum PluginCommand {
    /// List built-in commands and installed plugins.
    List,
    /// Print validated metadata for one plugin.
    Info {
        /// Plugin command name without the ud- prefix.
        name: String,
    },
    /// Validate all plugins and discovery conflicts.
    Doctor,
}

#[derive(Debug, Subcommand)]
pub enum QuickCommand {
    /// Edit the dotfiles repository.
    Dotf(CommandPreview),
    /// Print the public IP and best-effort region.
    Ip,
    /// Open the personal music directory in Windows Explorer.
    Music(CommandPreview),
    /// Edit the notes workspace.
    Notes(CommandPreview),
    /// Edit ~/out.txt.
    Out(CommandPreview),
    /// Create or replace a symbolic link.
    Symlink {
        /// Existing file or directory that the link points to.
        src: PathBuf,
        /// Path at which to create the link.
        dst: PathBuf,
    },
    /// Open the installed agent skills directory.
    Skills(CommandPreview),
    /// Edit the text TODO list.
    Todos(CommandPreview),
    /// Force-quit and reopen Windows Wispr Flow from WSL.
    WisprReset,
}

#[derive(Debug, Args)]
pub struct CleanArgs {
    /// deps finds node_modules directories, zone finds :Zone.Identifier files.
    #[arg(value_parser = ["deps", "zone"])]
    pub target: String,
    #[arg(default_value = ".")]
    pub path: PathBuf,
    /// Move matches to Trash.
    #[arg(long)]
    pub run: bool,
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Args)]
pub struct ReloadArgs {
    #[arg(value_parser = ["ghostty", "tmux", "nvim", "hyprland"])]
    pub target: String,
    /// Select one Ghostty process when several are running.
    #[arg(long)]
    pub pid: Option<u32>,
    #[arg(long)]
    pub json: bool,
}
