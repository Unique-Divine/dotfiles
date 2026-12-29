# Dotfiles - Unique Divine

My personal development environment configuration optimized for Ubuntu 24.04 and
WSL, designed to provide a consistent and easily reproducible experience across
machines.

<h2>Table of Contents</h2>

<!-- toc -->
- [What's Included](#whats-included)
- [Quick Setup](#quick-setup)
- [Symlink Philosophy](#symlink-philosophy)
- [Features](#features)
  - [Sync and health checks](#sync-and-health-checks)
  - [AI agent skills](#ai-agent-skills)
  - [Neovim Configuration](#neovim-configuration)
  - [Terminal Environment: tmux, zsh, bun](#terminal-environment-tmux-zsh-bun)
  - [Herdr configuration](#herdr-configuration)
  - [Codex config](#codex-config)
  - [Claude Code config](#claude-code-config)
  - [WSL Clipboard Integration](#wsl-clipboard-integration)
- [Requirements](#requirements)
- [Benchmarks and Testing](#benchmarks-and-testing)
<!-- tocstop -->

## What's Included

- **Neovim**: Lua configuration with LSP, treesitter, and WSL clipboard integration
- **Tmux**: Terminal multiplexer with Vim-style navigation and session persistence
- **Zsh**: Shell configuration with Oh-My-Zsh, aliases, and developer tooling setup
- **Bash**: Utility scripts, color-coded logging, and environment detection
- **WSL Integration**: Seamless clipboard sharing between Ubuntu and Windows

## Architecture Decisions

- [ADR01: Keep Zsh Startup Offline-Safe](adr/01-offline-safe-zsh-startup.md)
- [ADR02: Manage Global JavaScript Tools With Bun](adr/02-locked-bun-global-tools.md)
- [ADR03: Pin Upstream CLI Binaries With mise](adr/03-mise-binary-versions.md)
- [ADR04: Reconcile Managed Links With Bun](adr/04-bun-managed-links.md)
- [ADR05: Use Terminal Theme Colors in Agent Status Lines](adr/05-ansi-colors-statusline.md)
- [ADR06: Select CI Checks in One Workflow](adr/06-ci-check-selection.md)
- [ADR07: Unify Vim Keybindings Across Coding CLIs](adr/07-unified-ai-cli-keybindings.md)

## Benchmarks and Testing


| Mode | Mean | Median | P95 |
| --- | ---: | ---: | ---: |
| Synchronous startup | 493.65 ms | 474.46 ms | 639.55 ms |
| Prompt ready | 841.24 ms | 756.90 ms | 1138.75 ms |


See the [benchmark log](benchmarks.md) for reverse-chronological performance
results across the shell, Neovim, and WSL clipboard setup.

```bash
# Run all tests
just test
# or
bun test

# Test clipboard functionality
bun test linux/zsh/clipboard.test.ts
```


The [root CI workflow](.github/workflows/ci.yml) uses
[shared path filters](.github/filters.yml) to select checks for PRs and
`main` pushes. Editing a filter selects its component alongside any other
matching paths. Changing the workflow itself selects every component.
[ADR06](adr/06-ci-check-selection.md) explains the setup and how to add a check.

| Component | Checks |
| --- | --- |
| Bun and shell scripts | `just typecheck`, `just test-bun` |
| Neovim | Headless Lua tests with the locked binary and no plugins |
| Root Cargo workspace | `just test-rust`, Clippy |
| Herdr | Nextest and the private D-Bus shutdown test |
| Herdr native inputs | Linux builds and smoke tests |
| Herdr release scripts and native inputs | Candidate validation |

`just test` runs the root Rust, Bun and Neovim suites. The CI summary lists
selected jobs. `CI result` requires every selected job to pass on the current
PR head. A cancellation on an older head reports the superseding commit.

### AI CLI status lines

Claude Code, Codex and [Antigravity CLI](gemini/README.md) use
[the same segment builder](aicli/statusline.ts).
Each client passes the directory, model, effort and context percentage to
`segments` and renders the returned text in order. Claude and AGY add Vim badges.
Run `just test-statusline` for these four suites or `just test-bun` for all
Bun tests. Run `just sync` after upgrading from the Python scripts or moving
Bun or the checkout, then reopen the clients.

### Bun Test Selection

The command `just test-bun` runs the [wrapper script `ci-bun.ts`](ci-bun.ts).
The script selects test files and calls `bun test --parallel=4`. Bun distributes
files across four workers. Tests within each file keep their usual order.

Local runs cover the full suite by default. To debug shared resources or test
order, run `just test-bun-serial`. Both recipes skip the root `zsh` symlink so
Bun runs each test under `linux/zsh` once.

The wrapper forwards flags to `bun test`. To print line and function coverage,
run `bun ./ci-bun.ts --parallel=4 --coverage`.

On pull requests, CI passes changed paths to the script through the
`BUN_PR_FILES` environment variable. The script selects matching groups and all
ungrouped tests. For example, a Codex config edit also exercises MCP clients,
Herdr settings, and Windows sync. Git helper edits include logging and Jiyuu.
The Bun job summary lists the groups selected. To replay a selection locally:

```sh
BUN_PR_FILES='["codex/config.ts","mcp/servers.ts"]' just test-bun
```

New tests inside a group follow its paths. Add dependencies to the group
when it starts reading another area. Update [the filters](.github/filters.yml)
for new input types and [routing cases](ci-routing.test.ts) alongside them.
Shared or unmatched Bun inputs, filter edits, missing path data and PRs with
100 or more Bun inputs fall back to the full suite whenever Bun is selected.
The full suite also runs on Bun-relevant pushes to `main`.

Manual `full` runs check all components. The weekly suite verifies macOS and Windows.
Only `herdr-ud/*` tag pushes in this repository run the publish job.
See [Herdr release verification](herdr-release/README.md#verify-a-release-candidate-before-merge)
for native build and publishing rules.


## Quick Setup

See [Agent CLI Onboarding](docs/agent-cli-onboarding.md) for executable
checks, vendor updates, sign-in, and first-launch verification.

On Omarchy, use the existing Boku checkout and launch Codex with
`codex -C "$HOME/boku"`. For a fresh machine, install Just and mise with
`omarchy pkg add just mise-bin` if those commands are missing. Then run
`just sync` from `~/boku/dotfiles`, or `ud boku sync` once `ud` is available.
The shared installer uses Omarchy's package helper for system dependencies,
including Go and Ghostty. It keeps the same mise and Bun tool pins.
Use the Neovim restore and recovery checks below after sync.

Run the following bootstrap in the first Bash session on Ubuntu 24.04. The account needs access
to the private Boku repository and its submodules. An unattended SSH setup
needs non-interactive sudo for the system package and Homebrew installs.
For a disposable recovery test, use a recursive Boku seed that pins the
reviewed dotfiles commit and set `REVIEWED_DOTFILES_SHA` to its full SHA
before setup.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git

# Clone the Boku workspace and its required submodules.
git clone --recurse-submodules git@github.com:Unique-Divine/boku.git "$HOME/boku"
cd "$HOME/boku/dotfiles"

# Check the recovery pin before installing tools.
if [[ -n "${REVIEWED_DOTFILES_SHA:-}" ]] &&
    [[ "$(git rev-parse HEAD)" != "$REVIEWED_DOTFILES_SHA" ]]; then
  printf 'Dotfiles checkout differs from the reviewed revision.\n' >&2
  exit 1
fi

# Install Just, Neovim, and the other CLI tools pinned in mise/mise.lock.
curl -fsSL https://mise.run | MISE_VERSION=v2026.11.5 sh
mkdir -p "$HOME/.config"
ln -sfn "$PWD/mise" "$HOME/.config/mise"
export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:$HOME/.bun/bin:$PATH"
mise trust "$PWD/mise/config.toml"
mise install --locked

# Install the remaining Ubuntu packages and Bun.
just i-bash

# Install Rust, Cargo, and the required development components.
just rust-install
. "$HOME/.cargo/env"

# Install Homebrew and the formulas in Brewfile, including Go for Mason.
if ! command -v brew >/dev/null; then
  NONINTERACTIVE=1 bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"
fi
just i-brew

# Install and reconcile the workstation tools and settings.
just sync

# Build and install the Boku, EVM, and CW3 plugins for the core ud CLI.
(cd "$HOME/boku" && just ud-plugin-install)
```

Run `just mise-install` to install or repair `kubectl` and Terraform.
The Terraform pin matches the version used in Nibiru infrastructure CI.
Check `mise which kubectl` and `kubectl version --client` before using it.
For GKE, keep the client within one minor version of every API server
according to the [Kubernetes version skew policy](https://kubernetes.io/releases/version-skew-policy/#kubectl).
The GKE authentication plugin is installed separately.

On native Linux and WSL, `just sync` links the startup files under
`linux/bash/` into your home directory. Existing files and symlinks are saved
as numbered backups such as `~/.bashrc.~1~`. File `.profile` sets portable
login paths. File `.bash_profile` loads that profile and the managed Bash
environment, then sources `.bashrc` in interactive shells. An interactive
non-login shell loads the Bash environment from `.bashrc` directly.

Use `exec bash -l` to reload the login path and `exec bash` to reload the
interactive non-login path. Ordinary `bash -c` commands inherit the parent
environment.

After installing `nvim`, restore Neovim plugins from the lazy.nvim lockfile:

```bash
just nvim-lazy-restore

# Restore external Neovim tools from nvim/mason.lock.
just nvim-mason-restore
```

The plugin restore retries incomplete Git operations and verifies each
installed commit against the checked-in lockfile. It keeps its working
lockfile separate from the checkout. After checking the pins, it builds and
verifies LuaSnip's jsregexp and Telescope's FZF library. Each build has a
five-minute deadline. Rerun the recipe to repair missing or unloadable
artifacts.

Fresh Linux installs use Bash. Sync switches a Zsh login to Bash and sets
up Ghostty and Herdr. Later syncs respect your account shell. To opt into
Zsh, run `chsh -s "$(command -v zsh)"` in an interactive terminal.

Open a fresh login session, return to the dotfiles checkout, and run
`just health`. On Ubuntu, `getent passwd "$(id -un)" | cut -d: -f7` checks
the account's configured login shell.

### Verify Recovery After Reboot

A recursive Boku clone uses the dotfiles revision in Boku's submodule
gitlink. Before a recovery test, verify the checkout matches the intended
revision and record it with the results.

```bash
git -C "$HOME/boku" rev-parse HEAD:dotfiles
git -C "$HOME/boku/dotfiles" rev-parse HEAD
```

On systems running systemd, enable the shared SSH agent once from the
target user's login.

```bash
systemctl --user daemon-reload
systemctl --user enable --now ssh-agent.service
```

Record the output of `cat /proc/sys/kernel/random/boot_id` before a planned
reboot. Reconnect with a fresh SSH login through the workstation's usual
route and confirm the boot ID changed. From that Zsh login, check the SSH
agent and run health again.

```bash
cat /proc/sys/kernel/random/boot_id
systemctl --user is-enabled ssh-agent.service
systemctl --user is-active ssh-agent.service
socket_exit=0
test -S "${SSH_AUTH_SOCK:-}" || socket_exit=$?
agent_exit=0
ssh-add -l || agent_exit=$?
printf 'SSH agent socket check exit=%s, ssh-add -l exit=%s\n' "$socket_exit" "$agent_exit"
cd "$HOME/boku/dotfiles" && just health
```

For `ssh-add -l`, exit 0 lists loaded identities, exit 1 means the agent
answered with no identities, and exit 2 means the agent was unreachable.
An empty agent is expected on a credential-free VM. To unlock local keys
after reboot, open an interactive Zsh terminal and respond to the
passphrase prompt. Run `ssh_setup` in that terminal to retry.
[Disposable VM Recovery](https://github.com/Unique-Divine/dotfiles/issues/95)


## Symlink Philosophy

This dotfiles repo uses symbolic links to maintain a single source of truth for all configurations. The advantages of this approach include:

- **Version control**: Track changes to your configurations over time
- **Portability**: Quickly set up identical environments across machines
- **Centralization**: Modify configs in one place and have changes propagate
- **Safety**: Original system files aren't modified, only linked to
- **Maintenance**: Updates to the repo instantly apply to all linked machines

[`linux/zsh/managed-links.jsonl`](linux/zsh/managed-links.jsonl) lists one link per JSON
line. The `src` path is relative to this checkout. The `dst` path is relative
to your home directory, or to `XDG_CONFIG_HOME` if it starts with the literal
prefix `$XDG_CONFIG_HOME/`. File `linux/zsh/zshenv` sets that variable to `~/.config`,
which is also the link tool's fallback.

Omit `os` to apply a link everywhere. Set it to `linux/base` for native Linux,
`linux/wsl` for WSL, `mac` for macOS, or `windows` for Windows. Entries scoped
to `linux/base` save existing destinations as numbered backups.

`just sync` applies the links, and `just health` checks the same mappings.
Both call `linux/zsh/symlinks.ts` with Bun. The
[`linux/zsh/retired-links.jsonl`](linux/zsh/retired-links.jsonl) manifest uses the same
fields. Sync removes a retired link only if it still points to its recorded
source.
See [Linux desktop config](linux/README.md) for Ghostty and the session files.

## Features

### Sync and health checks

`just sync` runs the established shell bootstrap, applies portable Codex
and Cursor CLI defaults, synchronizes managed AI skills, and runs
`just rust-install` before building Rust tools. It also links
[`linux/zsh/cargo-config.toml`](linux/zsh/cargo-config.toml) to `~/.cargo/config.toml`,
which builds Rust dev and test profiles with `debug = "line-tables-only"`:
backtraces keep file and line numbers, but debugger variable info is
dropped to keep `target/` small. `just health`
does not write: it checks executable versions for workstation tools,
including Rust, Go, Bun, Python, Kubectl, and the C/C++ build tools,
as well as Rust Analyzer, Clippy, Rustfmt, `rust-src`, Mason packages, and Codex,
Cursor CLI, or skills-sync drift with a nonzero exit status. Mason package
installation remains an explicit action.

On Omarchy, `just sync` enables Japanese input with Mozc while preserving
existing input methods. `just health` checks that Mozc is installed and
enabled. Use **Super + I** to switch between English and Japanese. If sync
runs outside the desktop session, it defers input setup until the next sync.

`just sync` starts `just mori-reindex` in the background when
[Mori](https://github.com/Unique-Divine/jiyuu/tree/main/mori) is installed. Sync
refreshes inactive repos using the clients' saved targets. For an explicit
foreground reindex and cross-repo link pass, run `just mori-reindex`, or add
`--plan` to preview it. Runs share a lock and keep their log and result in
`~/.cache/cbm-reindex/`. Run `just mori-status` to see the last result.

Global Bun CLI packages are declared in
[`bun/global/package.json`](bun/global/package.json), with transitive versions
recorded in its lockfile. Command `just sync` restores the installation and
command links. Command `just bun-health` checks it without installing
packages. See [Bun tool management](bun/README.md) for migration,
package changes, and publishing the Markdown TOC tool.

Claude Code uses its native installation. Commands `just sync` and
`just claude-install` install it when missing, while `just claude-health` checks
that the shell selects the native executable. The native installer manages
Claude updates independently of the Bun package lock.

Codex works the same way: `just sync` and `just codex-install` install the
standalone CLI with OpenAI's installer when it's missing
([`codex/native.sh`](codex/native.sh)). It is the only Codex install on every
machine. On Omarchy, the launcher and account switcher run whichever `codex` is
on `PATH`, so they use this copy too. The same commands remove Omarchy's
`openai-codex` package, which would be a second copy on its own update schedule.
Don't symlink `/usr/bin/codex` to the standalone instead: pacman owns that path
and can overwrite the link.

`just sync` installs the Cursor CLI before configuring its integrations.
Use `just cursor-install` to repair it and `just cursor-health` to check
the executable without signing in. See [Cursor CLI Config](cursor/README.md).

On Linux, `just sync` installs the pinned
[moshi-hook](https://getmoshi.app/docs/install-moshi-hook) and keeps its
systemd user service running. It turns the daemon's automatic updates
down to `ask`, so the pin decides the version. Pairing the host and writing
agent hook configs stay manual. A Moshi failure does not stop the sync. See [Moshi Hook](moshi/README.md).

Ubuntu's `just i-bash` installs the system Bubblewrap package for Codex.
On Ubuntu 24.04 with AppArmor active and the stock user namespace restriction
enabled, `just sync` enables Ubuntu's scoped Bubblewrap profile if the host has
no Bubblewrap policy of its own. AppArmor loads the profile again on reboot.
Sync leaves the user namespace sysctl and local profile overrides in place.
Run `just health` from a login shell to check the sandbox.

`just sync` initializes Jiyuu at the commit pinned by Boku and leaves a clean
detached checkout at that pin. For other checkouts, sync runs
[`git_mf main`](bin/git_mf). Uncommitted changes, a conflict, or a `main` branch
that diverged from `origin` leave Jiyuu untouched with a warning. A failed
fetch from `origin` stops the sync.

### Merging From main

`git_mf main` brings the current branch up to date with `origin/main`: a
fast-forward on `main`, and a merge commit on any other branch. A detached
checkout switches to `main`, or moves forward and stays detached when another
worktree has `main` checked out. Any other target works the same way. When the merge needs judgment, it stops without
changing anything. `git_mf main --agent` then hands the merge to `claude -p`,
or `codex exec` when Claude is missing, with the instructions in
[`git_mf.prompt.md`](bin/git_mf.prompt.md). Those instructions
also work when pasted into any agent chat.

Each run prints its plan (`git_mf: plan: ...`) and every command that changes
the repository (`RUN ...`). `git_mf main --dry-run` prints them without running
anything; only remote-tracking refs are fetched. It predicts conflicts with
`git merge-tree`, git's own merge engine, so the conflicted files it names are
the ones a real merge would hit. Extra flags go to `git merge`, and the plan
passes `-X` and `--allow-unrelated-histories` to `git merge-tree` too. It can't
predict hooks, which only run during a real merge, or flags such as `-s`,
`--squash`, and `--no-commit`, which it notes in the plan. `git_mf --help` lists the exit codes, and
[`git_mf.test.ts`](bin/git_mf.test.ts) checks each scenario's dry run against
its real run.

### Boku Run Log

`just sync` and `git_mf` record every run as JSONL under `~/.boku/runs/`
(`BOKU_HOME` moves it; `BOKU_RUNLOG=0` turns it off). Nested runs link, so a
sync reads as a tree. A `git_mf --agent` run also keeps the prompt, a redacted
copy of the agent's stream, its report with a Challenges section, and the
remerge diff showing how each conflict was resolved. Logging never changes an
exit code or what happens to the repository.

```bash
ud boku runs                        # recent runs (or: just runs)
ud boku runs show last --tree       # the latest run and its children
ud boku runs agent <id> --at 57     # the agent's stream around line 57
ud boku runs challenges --since 30d # what agents found hard
```

`sync` prunes runs older than 30 days. The writers are
[`runlog/runlog.sh`](runlog/runlog.sh) and
[`runlog/runlog.ts`](runlog/runlog.ts); the design, including the call stack,
is in [`docs/run-log-design.md`](docs/run-log-design.md).

### AI agent skills

Public skills are distributed from Unique-Divine/jiyuu under `jiyuu/ai-skills`
and omit `metadata.private`. Private skills are real directories in
`boku/priv-skills` and require `metadata.private: true`.
`just skills-sync --run` makes `priv-skills` a flat union by linking public
skills into it, then links both `$HOME/.cursor/skills` and
`$HOME/.agents/skills` to that union. Claude Code keeps its own `synced/`
tree in `$HOME/.claude/skills`, so that directory stays real and sync links
each union skill into it as `$HOME/.claude/skills/<skill-name>`. Sync removes
stale links into the union and leaves other entries alone.

Omarchy and Superwhisper ship skills of their own. Boku keeps copies in
`priv-skills`, so all machines have them and they can be edited. Sync says when
an installed app has newer ones. `just skills-import` lists the changes, and
`just skills-import --run` merges them into the copies and keeps local edits.
`~/.local/share/boku/skill-originals` holds the version last imported on this
machine, for that merge and for comparing; do not edit it.

A private skill can set `metadata.gh-repo: Owner/repository` to export a copy
into a private team checkout. Sync uses `$REPO/<repository>` by default, or
the relative path in `metadata.repo-dir`, and writes the copy under
`ai-skills/<skill-name>`. It also maintains relative link
`.agents/skills -> ../ai-skills` for teammates. Sync creates a missing
repository copy but never overwrites an existing one, so the team copy can
diverge from the private skill. Divergence prints one JSONL warning on stderr
(event `team_skill_export_diverged`, with `changed`, `onlySource`, and
`onlyRepo` paths) and does not fail health checks. A missing copy in an
existing checkout fails health checks until `--run` creates it. Missing team
checkouts are skipped and do not fail health checks.

Sync rejects duplicate names and unexpected link targets. The first
conversion from legacy copied runtime directories requires
`just skills-sync --run --migrate`; it refuses directories whose skills do not
match the canonical union.

See the [Codex skills documentation](https://developers.openai.com/codex/concepts/customization#skills).

### Neovim Configuration

- Light/dark theme toggle (Catppuccin/OneDark)
- Treesitter with support for modern languages including Astro
- LSP with auto-installation of language servers
- Harpoon, Telescope, and other navigation enhancements

### Terminal Environment: tmux, zsh, bun

- Tmux with Dracula theme and plugin manager. On Omarchy, sync and
  `omarchy refresh tmux` replace the stock `~/.config/tmux/tmux.conf`, which
  would override `~/.tmux.conf`.
- Zsh configured for Node.js, Rust, Go, and Python development
- Bun JavaScript/TypeScript runtime integration
- `tree-sitter-cli` support for Neovim parser installation on the `main` branch

### Herdr configuration

[`herdr-cfg/config.toml`](herdr-cfg/config.toml) is the managed configuration source.
The link manifest maps only this file to `~/.config/herdr/config.toml`. Herdr's
sessions and logs remain runtime-owned and are never linked or versioned.
Like the existing dotfiles links, sync replaces the runtime config with this
managed source. Backup/preservation or force-mode policies are deferred.

The checked-in configuration starts from Herdr 0.8.0's annotated defaults and
is validated against the vendored v0.9.4 fork. It enables saved pane history
and conversation restoration, and preserves the local keybindings and layout
commands. Print the installed binary's defaults with command:

```bash
herdr --default-config
```

Directory [`herdr`](herdr) contains Unique Divine's Herdr fork, with its own
Cargo workspace and lockfile. Build and install it with command
`just herdr-install`. Command `herdr build-info --json` reports the installed
fork's source, commit, upstream base, and update provider.
See [Herdr releases](herdr-release/README.md) for downloads and release tags.
See file [`herdr/UPSTREAM.md`](herdr/UPSTREAM.md) for provenance and upgrade
instructions, and file [`herdr-cfg/README.md`](herdr-cfg/README.md) for the
managed configuration and Codex scrolling settings.

### Codex config

[`codex/config.ts`](codex/config.ts) maintains portable defaults in
`$HOME/.codex/config.toml` while preserving local project and onboarding
state. Its `mcp_servers` table participates in the MCP union that [`mcp/`](mcp/README.md)
exports to the other tools. Run `bun run codex/config.ts` for its usage and
options.

### Claude Code config

Directory [`claude`](claude/README.md) manages Claude Code settings and MCP
servers. [`claude/config.ts`](claude/config.ts) merges owned keys, such as
empty commit and PR `attribution`, into `$HOME/.claude/settings.json`, and
adds the `rg` allow rule. [`claude/CLAUDE.md`](claude/CLAUDE.md) is linked to
`$HOME/.claude/CLAUDE.md` as global instructions.
[`claude/mcp.ts`](claude/mcp.ts) registers each Codex MCP server in Claude's
user scope. Stdio servers run through a launcher, so their secrets stay in
`$HOME/.codex/config.toml`.

### WSL Clipboard Integration

- A persistent Rust bridge that keeps one PowerShell clipboard process warm
- `pbcopy`, `pbpaste`, `wsl-pbcopy`, and `wsl-pbpaste` are symlinks to the one
  installed bridge binary; it dispatches by the command name
- Lossless UTF-8 text across the WSL/Windows boundary, including emoji and
  non-BMP Unicode; PowerShell performs the internal UTF-16 conversion
- `just sync` installs `~/.local/bin/wsl-clipboard` on WSL; its daemon starts
  only on the first copy or paste request
- `legacy-pbcopy` and `legacy-pbpaste` retain the old one-shot commands for
  diagnostics and performance comparison

#### xclip replacement

Linux tools that copy with `xclip` write to the X11 clipboard, which does not
reach Windows on WSL. `bin/xclip` replaces `xclip` with a Bun program
(`bin/xclip.ts`, linked as `bin/xclip`) that implements the xclip 0.13 command
line on top of `pbcopy` and `pbpaste`. Because `dotfiles/bin` comes before
`/usr/bin` on `PATH`, every program that runs `xclip` gets this one. The real
xclip doesn't need to be installed.

Known callers:

- **tuicr** copies reviews with `xclip -selection clipboard`, but only when
  `XDG_SESSION_TYPE=x11`. The `tuicr` alias in `linux/zsh/aliases.sh` sets it.
  Without it, tuicr uses its built-in X11 clipboard, which doesn't reach
  Windows.
- **herdr** reads the clipboard with `xclip -selection clipboard -out` when
  you paste into its own text boxes, such as copy-mode search. Copying from
  herdr on WSL uses OSC 52, not `xclip`.

Behavior:

| Feature | Support |
|---|---|
| `-i`/`-in` (default) and `-o`/`-out` | Copy stdin or files; paste to stdout |
| `-selection` | All selections map to the one Windows clipboard |
| `-r`/`-rmlastnl`, `-f`/`-filter` | Same as xclip |
| `-t`/`-target` | Text targets only; `-o -t TARGETS` lists them |
| `-l`, `-d`, `-noutf8`, `-quiet`, `-silent` | Accepted and ignored |
| `-verbose`, `-help`, `-version` | Commentary, help, and version on stderr |
| Option abbreviations | Unique prefixes, as in xclip (`-sel`, `-verb`) |
| Image targets (`image/png`) | Rejected with exit code 1 |

Arguments that are not options are treated as input files, as in xclip, so an
unknown option fails with `xclip: -bogus: No such file or directory`. Run
`bun test bin/xclip.test.ts` to check the behavior. The tests record xclip
0.13's behavior and use stand-in clipboard commands, except for one round trip
through the real Windows clipboard.

#### Remote or SSH WSL

The clipboard daemon needs a PowerShell process that can reach the logged-in
Windows desktop clipboard. An ordinary interactive WSL terminal starts the
daemon lazily. An SSH-hosted WSL process can start PowerShell without receiving
desktop clipboard access.

Use command `wsl-clipboard health` to verify the running daemon. It reports
the daemon, clipboard, runtime, and Windows task state without reading or
writing clipboard contents. Command `wsl-clipboard health --quiet` emits no
normal output and exits nonzero when the daemon cannot use the clipboard.

When an SSH-hosted session reports an unavailable clipboard, keep the Windows
user logged in and run:

```bash
wsl-clipboard windows-task install
wsl-clipboard health
```

The command registers `wsl-clipboard-interactive-daemon` for that Windows user
at logon and starts it immediately. The task starts the daemon in the active
WSL distro with the same runtime directory, so SSH clients can use the daemon's
PowerShell process. Use command `wsl-clipboard windows-task status` to inspect
it, or command `wsl-clipboard windows-task remove` to stop and unregister it.

The task is never installed automatically. A logged-out Windows user has no
desktop clipboard for the task to access.

## Requirements

- Ubuntu 24.04 (or compatible) on WSL2
- [Neovim setup and version requirements](nvim/README.md)
- Zsh with Oh-My-Zsh
- Tmux
- Bun and Node.js
- Cargo/Rust tools
- [mise](mise/README.md) for pinned CLI tools, including `just`, Neovim and
  `tree-sitter`
- `lua5.1` and `luarocks` for Lazy/LuaRocks health checks
