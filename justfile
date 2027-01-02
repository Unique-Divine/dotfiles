# Use this justfile by
# (1) installing just with mise (see mise/README.md for a fresh machine)
# (2) running the "just" command.

# Keep doc comments inside linewise recipes out of the shell and the output.
set ignore-comments

# Displays available recipes when running `just` or `just list`.
[private]
list:
  #!/usr/bin/env bash
  just --list

# Install ud, including its built-in public-file commands.
fs-install: ud-install

# Test file publishing and listing without cloud writes.
fs-test:
  cargo test --package ud --bin ud fs::
  cargo test --package ud --test ud_cli fs_

# Run the Rust, Bun, and Neovim test suites, and type-check Lua.
test: test-rust test-bun test-nvim test-nvim-config lua-check

# Run the Rust workspace tests with the locked dependencies.
test-rust:
  cargo test --workspace --locked

# Run `bun test` with four workers. Local runs cover the full suite by default.
test-bun:
  # The script `ci-bun.ts` uses `BUN_PR_FILES` to select test groups on PRs.
  # It forwards `--parallel=4` to Bun, which distributes files across workers.
  bun ./ci-bun.ts --parallel=4

# Run the full Bun suite serially to debug ordering or shared resources.
test-bun-serial:
  BUN_PR_FILES= bun ./ci-bun.ts

# Run just the shared and client status line tests.
test-statusline:
  bun test --parallel=4 ./gemini/statusline.test.ts ./aicli/statusline.test.ts ./claude/statusline.test.ts ./codex/statusline.test.ts

# Neovim Lua unit tests; no plugins load.
test-nvim:
  nvim --headless -u NONE -l nvim/tests/lsp_tooling_test.lua
  nvim --headless -u NONE -l nvim/tuicr.nvim/tests/tuicr_test.lua

# Start the real Neovim config with its installed plugins and language servers.
test-nvim-config:
  XDG_CONFIG_HOME="$PWD" nvim --headless -c 'luafile nvim/tests/config_test.lua'
  XDG_CONFIG_HOME="$PWD" nvim --headless -c 'luafile nvim/tests/format_test.lua'

alias t := test

# Check both Markdown providers with the installed plugins.
test-fastmd:
  command -v fastmd-lsp
  FASTMD_LSP=0 XDG_CONFIG_HOME="$PWD" nvim --headless -i NONE -n -c 'luafile nvim/tests/fastmd_lsp_test.lua'
  FASTMD_LSP=1 XDG_CONFIG_HOME="$PWD" nvim --headless -i NONE -n -c 'luafile nvim/tests/fastmd_lsp_test.lua'

# Type-check the Hyprland and Neovim Lua with lua-language-server.
lua-check:
  python3 -I lua_check.py

# Format the Hyprland and Neovim Lua with StyLua.
lua-fmt:
  stylua linux/omarchy/hypr nvim

# List unformatted Lua without changing it.
lua-fmt-check:
  stylua --check linux/omarchy/hypr nvim

# Copy the installed Hyprland's Lua types into dotfiles after an update.
lua-types-sync:
  cp /usr/share/hypr/stubs/hl.meta.lua linux/omarchy/hypr/types/hl.meta.lua
  cp /usr/share/licenses/hyprland/LICENSE linux/omarchy/hypr/types/LICENSE.hyprland

# Run the Rust ud CLI from this checkout.
ud *ARGS:
  cargo run --package ud -- {{ARGS}}

# Build the Rust ud CLI without installing it.
ud-build:
  cargo build --release --package ud

# Install the Rust ud CLI at ~/.local/bin/ud unless its source is unchanged.
ud-install:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  ud_bin="$HOME/.local/bin/ud"
  legacy_ud="$PWD/linux/zsh/ud/ud.sh"
  bash ud/migrate-fs.sh --check

  if [[ -L "$ud_bin" ]]; then
    installed_target="$(readlink -m -- "$ud_bin")"
    legacy_target="$(readlink -m -- "$legacy_ud")"
    if [[ "$installed_target" == "$legacy_target" ||
          "$installed_target" == "$(readlink -m -- "$PWD/zsh/ud/ud.sh")" ]]; then
      unlink "$ud_bin"
    else
      echo "Refusing to replace unexpected ud symlink: $ud_bin" >&2
      exit 1
    fi
  elif [[ -e "$ud_bin" ]]; then
    if [[ ! -f "$ud_bin" || ! -x "$ud_bin" ]] || \
      ! "$ud_bin" --version 2>/dev/null | rg -q '^ud [0-9]'; then
      echo "Refusing to replace unexpected ud executable: $ud_bin" >&2
      exit 1
    fi
  fi

  ud_data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
  zsh_completion="$ud_data_dir/zsh/site-functions/_ud"
  bash_completion="$ud_data_dir/bash-completion/completions/ud"
  ud_state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/ud"
  ud_stamp="$ud_state_dir/install.sha256"
  # Checksums of the installed files, to notice if something replaced them.
  ud_installed="$ud_state_dir/installed-files.sha256"
  # Hash before building, so an edit made during the build triggers another one.
  ud_source_hash="$(bash ud/source-hash.sh)"
  if [[ "$(cat "$ud_stamp" 2>/dev/null)" == "$ud_source_hash" ]] &&
    sha256sum "$ud_bin" "$zsh_completion" "$bash_completion" 2>/dev/null |
      cmp -s - "$ud_installed"; then
    echo "ud is up to date"
    exit 0
  fi

  # A failed install must not leave the old hash beside a new binary.
  rm -f -- "$ud_stamp"
  cargo install --path ud --bin ud --locked --root "$HOME/.local" --force
  bash ud/migrate-fs.sh --apply
  install_ud_completion() {
    local shell="$1" destination="$2" directory temporary
    directory="$(dirname -- "$destination")"
    install -d -m 700 "$directory"
    if [[ -d "$destination" ]]; then
      printf 'Expected a completion file at %s\n' "$destination" >&2
      return 1
    fi
    temporary="$(mktemp "$directory/.ud.XXXXXX")"
    if ! "$ud_bin" completions "$shell" > "$temporary" ||
      ! mv -f -- "$temporary" "$destination"; then
      rm -f -- "$temporary"
      return 1
    fi
  }
  install_ud_completion zsh "$zsh_completion"
  install_ud_completion bash "$bash_completion"
  install -d -m 700 "$ud_state_dir"
  sha256sum "$ud_bin" "$zsh_completion" "$bash_completion" > "$ud_installed"
  ud_stamp_tmp="$(mktemp "$ud_state_dir/.install.XXXXXX")"
  printf '%s\n' "$ud_source_hash" > "$ud_stamp_tmp"
  chmod 600 "$ud_stamp_tmp"
  mv -f "$ud_stamp_tmp" "$ud_stamp"

# Benchmark Zsh synchronous startup or first input-ready prompt with `--mode`.
bench-zsh *ARGS:
  bun run linux/zsh/bench-zsh.ts {{ARGS}}

# Build the release WSL clipboard bridge without installing it.
clipboard-build:
  cargo build --release --package wsl-clipboard

# Install the release WSL clipboard bridge at ~/.local/bin/wsl-clipboard.
clipboard-install:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  cargo install --path clipboard --locked --root "$HOME/.local" --force
  for command_name in pbcopy pbpaste wsl-pbcopy wsl-pbpaste; do
    ln -sfn wsl-clipboard "$HOME/.local/bin/$command_name"
  done

# Install the gh-rev review-ledger CLI unless the installed build is current.
gh-rev-install:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  : "${REPO:?REPO must point to the directory containing boku}"
  gh_rev_dir="$REPO/boku/jiyuu/gh-rev"
  if [[ ! -f "$gh_rev_dir/Cargo.toml" ]]; then
    echo "gh-rev source is unavailable at $gh_rev_dir; run just sync from a Boku checkout." >&2
    exit 1
  fi
  gh_rev_bin="$HOME/.local/bin/gh-rev"
  # gh-rev reports the commit it was built from. A dirty build has no commit
  # that matches its source, so it always rebuilds.
  built_commit="$("$gh_rev_bin" --version 2>/dev/null |
    jq -r 'select(.dirty == false).commit' 2>/dev/null)" || built_commit=""
  if [[ -n "$built_commit" ]] && git -C "$gh_rev_dir/.." diff --quiet \
    "$built_commit" -- gh-rev Cargo.toml Cargo.lock 2>/dev/null; then
    echo "gh-rev is up to date"
    exit 0
  fi
  cargo install --path "$gh_rev_dir" --locked --root "$HOME/.local"
  "$gh_rev_bin" --help >/dev/null

# Install the watcher that marks active agent panes in tmux window labels.
tmux-agent-watch-install:
  cargo install --path "${REPO:?}/boku/jiyuu/tmux-agent-watch" --locked --root "$HOME/.local"

# Install Herdr source or a release, or check the managed release with --check.
herdr-install *ARGS:
  bun run herdr-release/install.ts {{ARGS}}

# Install or repair Codex, Claude Code, Cursor, AGY, and Grok Herdr hooks.
herdr-integrations:
  bun run herdr-cfg/integrations.ts --run
  bun run grok/herdr.ts --run

# Preview one agent per tab in the current workspace; use --run to move.
[positional-arguments]
herdr-flatten *ARGS:
  bun run herdr-cfg/flatten.ts "$@"

# Build and install the vendored Herdr binary from source.
[private]
herdr-install-source:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  if ! command -v cargo >/dev/null 2>&1; then
    echo "cargo is required to build vendored Herdr" >&2
    exit 1
  fi
  cargo install --path herdr --locked --root "$HOME/.local" --force

# Run the WSL clipboard bridge from the source workspace.
clipboard *ARGS:
  cargo run --package wsl-clipboard -- {{ARGS}}

# Apply shell, Cargo, agent CLI configs, and managed AI skills.
sync:
  #!/usr/bin/env bash
  # Covers the shell bootstrap, global Cargo config, portable Codex, Cursor
  # CLI, Claude Code, and Grok config, and the managed AI skills.
  set -Eeuo pipefail
  dotfiles_dir={{quote(justfile_directory())}}
  export DOTFILES="${DOTFILES:-$dotfiles_dir}"
  source linux/bash/bashlib.sh
  export REPO="$(dotfiles_repo_root "$DOTFILES")"
  export BOKU="${BOKU:-${REPO%/}/boku}"
  export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
  export PATH="$BUN_INSTALL/bin:$HOME/.local/bin:$PATH"
  # Each step goes to the Boku run log (ud boku runs show last --tree).
  source runlog/runlog.sh || true
  if ! declare -F runlog_start >/dev/null; then
    runlog_start() { :; }
    runlog_event() { :; }
    runlog_step() { shift; "$@"; }
    runlog_end() { :; }
  fi
  if ! declare -F runlog_trap_signals >/dev/null; then
    runlog_trap_signals() {
      trap 'exit 129' HUP
      trap 'exit 130' INT
      trap 'exit 143' TERM
    }
  fi
  runlog_start sync
  trap 'runlog_end $?' EXIT
  runlog_trap_signals
  i_bash_stamp="${XDG_CACHE_HOME:-$HOME/.cache}/dotfiles/i-bash.stamp"
  i_bash_max_age_seconds=$((24 * 60 * 60))
  if is_omarchy || [[ ! -f /usr/share/bash-completion/bash_completion || ! -f "$i_bash_stamp" || ! -x /usr/bin/bwrap || ! -x /usr/bin/protoc ]] || (( $(date +%s) \
    - $(stat --format='%Y' "$i_bash_stamp") >= i_bash_max_age_seconds )) ||
    bash codex/noble-apparmor.sh --needed; then
    runlog_step i-bash just i-bash
  else
    runlog_event step name=i-bash msg=skipped
  fi
  runlog_step bun-bootstrap just bun-bootstrap
  runlog_step codex-install just codex-install
  runlog_step rust-install just rust-install
  if ! command -v cargo >/dev/null; then
    export PATH="$HOME/.cargo/bin:$PATH"
  fi
  runlog_step grok-install just grok-install
  runlog_step bun-install bun install
  # Functions and sourced files run unwrapped: wrapping them in runlog_step
  # would turn off set -e inside them and change variable scope.
  main_bash_setup
  runlog_event step name=main-bash-setup msg=done
  # Remember a fresh installation across interrupted syncs and sudo failures.
  bash_state="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles"
  if [[ "$OSTYPE" == linux* && ! -L "$HOME/.config/dotfiles/bash-login.sh" &&
        ! -f "$bash_state/bash-defaults" ]]; then
    mkdir -p "$bash_state"
    touch "$bash_state/bash-first-install"
  fi
  bun --no-install "$DOTFILES/linux/zsh/symlinks.ts" apply
  runlog_event step name=symlinks msg=done
  if is_omarchy "${DOTFILES_OS_RELEASE:-/etc/os-release}" &&
    ! is_wsl >/dev/null; then
    runlog_step omarchy-clock bash "$DOTFILES/linux/omarchy/sync-clock.sh"
    runlog_step omarchy-input bash "$DOTFILES/linux/omarchy/sync-input.sh"
    runlog_step omarchy-superwhisper bash "$DOTFILES/linux/omarchy/sync-superwhisper.sh"
    runlog_step omarchy-tmux \
      "$DOTFILES/linux/omarchy/bin/omarchy-refresh-config" tmux/tmux.conf
  fi
  # Plugins are cosmetic, so a failed download must not stop the sync.
  runlog_step tmux-plugins just tmux-plugins || true
  runlog_step mise-install just mise-install
  runlog_step bash-bootstrap python3 linux/bash/bootstrap.py
  # Jiyuu provides gh-rev and the public skills that later steps install.
  runlog_step i-jiyuu just i-jiyuu
  runlog_step bun-sync just bun-sync
  runlog_step claude-install just claude-install
  runlog_step cursor-install just cursor-install
  # The vendor removes old releases, so a stale pin fails on a machine that
  # still needs the download. Moshi must never stop the rest of the sync.
  runlog_step moshi-install just moshi-install || true
  runlog_step ud-install just ud-install
  runlog_step ssh-sync just ssh-sync
  runlog_step herdr-install just herdr-install --sync
  runlog_step herdr-jiyuu-register just herdr-jiyuu-register
  runlog_step i-zinit just i-zinit
  runlog_step gh-rev-install just gh-rev-install
  runlog_step tmux-agent-watch-install just tmux-agent-watch-install || true
  if is_wsl >/dev/null; then
    runlog_step clipboard-install just clipboard-install
    runlog_step win-sync just win-sync
    if command -v powershell.exe >/dev/null && command -v wslpath >/dev/null; then
      runlog_step sharex-sync just sharex-sync
    else
      runlog_event step name=sharex-sync msg=skipped
    fi
  else
    runlog_event step name=clipboard-install msg=skipped
  fi
  runlog_step codex-config bun run codex/config.ts --run
  runlog_step gemini-config bun run gemini/config.ts --run
  runlog_step grok-config bun run grok/config.ts --run
  runlog_step cursor-cli-config bun run cursor/cli-config.ts --run
  runlog_step mcp-sync just mcp-sync --run
  # Sai ships outside the Jiyuu pins, as an installed CLI.
  runlog_step sai-sync just sai-sync || true
  runlog_step claude-config bun run claude/config.ts --run
  runlog_step herdr-integrations just herdr-integrations
  runlog_step skills-sync bun run skillsSync.ts --run
  # Refresh inactive repositories in the same cache used by Mori's MCP server.
  # Mori replays each client's saved targets during reindexing. Run an explicit
  # link command with those targets when index_status reports a stale client.
  mori_dir="$HOME/.local/share/mise/installs/github-unique-divine-jiyuu/latest"
  runlog_step mori-reindex env "PATH=$mori_dir:$PATH" \
    just mori-reindex --background --no-link || true
  runlog_step mori-prune python3 -I mise/prune_mori.py || true
  # Pruning old runs must never fail the sync.
  runlog_step prune bun run runlog/cli.ts prune || true

# Update Sai and repair its agent launchers when Sai is installed.
sai-sync:
  #!/usr/bin/env bash
  set -euo pipefail
  if ! command -v sai >/dev/null; then
    echo "sai not on PATH; skipped"
    exit 0
  fi
  sai update

# Install the tmux plugin manager if missing, then the plugins in tmux.conf.
tmux-plugins:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  if ! command -v tmux >/dev/null; then
    echo "tmux not on PATH; skipped"
    exit 0
  fi
  tpm="$HOME/.tmux/plugins/tpm"
  if [[ ! -d "$tpm" ]]; then
    git clone --depth 1 https://github.com/tmux-plugins/tpm "$tpm"
  fi
  # A private server reads the current config. A running one may predate it.
  TMUX_TMPDIR="$(mktemp -d)"
  export TMUX_TMPDIR
  trap 'rm -rf "$TMUX_TMPDIR"' EXIT
  env -u TMUX "$tpm/bin/install_plugins"

# Install a pinned mise if missing, then the CLI tools in mise/mise.lock.
mise-install:
  #!/usr/bin/env bash
  # The lock pins gh, ripgrep, just, nvim, gmailctl, and others; see
  # mise/README.md.
  set -Eeuo pipefail
  mise_bin="$HOME/.local/bin/mise"
  if [[ ! -x "$mise_bin" ]]; then
    curl -fsSL https://mise.run | MISE_VERSION=v2026.11.5 sh
  fi
  "$mise_bin" install --locked
  # Link shims into ~/.local/bin for bash, sh, and agents with an older PATH.
  bun mise/links.ts --run

# Register the pinned Herdr plugin binary with Herdr.
herdr-jiyuu-register:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  plugin_id=unique-divine.herdr-jiyuu
  plugin_data="${XDG_DATA_HOME:-$HOME/.local/share}"
  if [[ "$plugin_data" != /* ]]; then
    printf '%s\n' 'Herdr plugin data directory must be absolute.' >&2
    exit 1
  fi
  # Herdr records canonical manifest paths in the registry.
  if [[ -d "$plugin_data" ]]; then
    plugin_data="$(cd -P -- "$plugin_data" && pwd -P)"
  fi
  managed_root="${plugin_data%/}/herdr-jiyuu/plugin"
  existing=$("${HERDR_BIN_PATH:-herdr}" plugin list --plugin "$plugin_id" \
    --json | jq -ce '.result.plugins | arrays')
  if jq -e --arg root "$managed_root" '
    length == 0 or (length == 1 and
      (.[0] | .plugin_root == $root and .source.kind == "local" and
        .enabled == true))
  ' <<<"$existing" >/dev/null; then
    mise_bin="$HOME/.local/bin/mise"
    tool=herdr-jiyuu
    herdr_jiyuu=$("$mise_bin" which herdr-jiyuu --tool "$tool")
    current="$(cd -P -- "$(dirname "$herdr_jiyuu")" && pwd -P)/${herdr_jiyuu##*/}"
    install_dir=$("$mise_bin" where "$tool")
    install_dir="$(cd -P -- "$install_dir" && pwd -P)"
    # A manifest can outlive an older release after mise prunes its executable.
    managed_installs="${install_dir%/*}/"
    if jq -e --arg current "$current" --arg installs "$managed_installs" '
      length == 0 or (.[0]
        | [(.actions // [])[], (.panes // [])[] | .command[0]]
        | unique | length == 1 and (.[0] |
          . == $current or (type == "string" and
            startswith($installs) and
            (ltrimstr($installs)
              | test("^[0-9]+[.][0-9]+[.][0-9]+/herdr-jiyuu$")))))
    ' <<<"$existing" >/dev/null; then
      XDG_DATA_HOME="$plugin_data" "$herdr_jiyuu" plugin register
      exit 0
    fi
  fi
  printf '%s\n' "Keeping the existing $plugin_id registration."

# Test interrupted and repeated Mori recovery in a temporary home.
mori-recovery-smoke:
  python3 -I mise/mori-recovery-smoke.py

# Run gmailctl for a mailbox, e.g. just gmailctl work diff.
gmailctl MAILBOX *ARGS:
  @bun run email/gmailctl-run.ts {{MAILBOX}} {{ARGS}}

# Save a Google credentials.json encrypted in ~/.boku/gmail/secrets.
gmail-import-client FILE:
  @bun run email/secrets.ts import-client {{quote(FILE)}}

# Run the persistent Gmail JSONL archive transport.
gmail-bridge:
  bun run email/gmail-bridge.ts

# Test email filters, mailbox sync, and the Gmail bridge without live writes.
email-test:
  bun test email/

# Typecheck the email tooling with native Bun.
email-check:
  bun check email/*.ts

# Archive target inbox mail already archived in the source Gmail account.
mail-state-sync *ARGS:
  # Dry run unless --run is given.
  bun run email/mail-state-sync.ts {{ARGS}}

# Copy windows/ to %USERPROFILE%\dotfiles\windows (WSL only).
win-sync:
  #!/usr/bin/env bash
  # The copy keeps the Windows tools working while WSL is down.
  set -Eeuo pipefail
  for tool in wslpath rsync; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "win-sync: $tool is unavailable; skipping" >&2
      exit 0
    fi
  done
  cmd_exe="$(command -v cmd.exe || true)"
  cmd_exe="${cmd_exe:-/mnt/c/Windows/System32/cmd.exe}"
  if [[ ! -x "$cmd_exe" ]]; then
    echo "win-sync: Windows cmd.exe is unavailable; skipping" >&2
    exit 0
  fi
  win_home="$("$cmd_exe" /d /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r' || true)"
  if [[ -z "$win_home" || "$win_home" == "%USERPROFILE%" ]]; then
    echo "win-sync: could not read %USERPROFILE%; skipping" >&2
    exit 0
  fi
  win_home_path="$(wslpath -u "$win_home")"
  if [[ ! -d "$win_home_path" ]]; then
    echo "win-sync: Windows user profile is unavailable at $win_home_path" >&2
    exit 1
  fi
  dotfiles_root="$win_home_path/dotfiles"
  dest="$dotfiles_root/windows"
  if [[ -e "$dotfiles_root/.git" || -e "$dest/.git" ]]; then
    echo "win-sync: refusing to stage into a Git checkout at $dotfiles_root or $dest" >&2
    exit 1
  fi
  bun run windows/sharex/managed-hotkeys.ts --write
  mkdir -p "$dest"
  # Preserve tools staged from other branches. The ac CLI is WSL-only.
  rsync -rt --exclude '*.test.ts' --exclude 'audio-capture/ac/' \
    windows/ "$dest/"
  echo "synced windows/ -> $win_home\\dotfiles\\windows"

# Preview or sync WSL skills and portable MCP entries to native Windows Codex.
windows-codex-sync *ARGS:
  bun run windows/codex-sync.ts {{ARGS}}

# Build audio-capture on Windows into %LOCALAPPDATA%\Programs\audio-capture.
audio-capture-build: win-sync
  cd /mnt/c && cmd.exe /c '%USERPROFILE%\dotfiles\windows\audio-capture\build.cmd'

# Install audio-capture: build, Start Menu shortcut, Start with Windows.
audio-capture-install: win-sync
  cd /mnt/c && cmd.exe /c '%USERPROFILE%\dotfiles\windows\audio-capture\install.cmd --no-pause'

# Remove audio-capture's shortcuts and exe; keeps %USERPROFILE%\.audio-capture.
audio-capture-uninstall: win-sync
  cd /mnt/c && cmd.exe /c '%USERPROFILE%\dotfiles\windows\audio-capture\uninstall.cmd --no-pause'

# Run ac, the WSL CLI for audio-capture recordings (linked as ~/.local/bin/ac).
ac *ARGS:
  @bun run windows/audio-capture/ac/cli.ts {{ARGS}}

# Start audio-capture, or send ARGS (--toggle, --stop, --quit) to it.
audio-capture-run *ARGS:
  cd /mnt/c && powershell.exe -NoProfile -Command "Start-Process \"\$env:LOCALAPPDATA\Programs\audio-capture\audio-capture.exe\" {{ if ARGS == "" { "" } else { "-ArgumentList '" + ARGS + "'" } }}" > /dev/null 2>&1 < /dev/null

# Run the audio-capture unit tests against the built exe.
audio-capture-test:
  cd /mnt/c && "$(wslpath -u "$(cmd.exe /c 'echo %LOCALAPPDATA%' 2>/dev/null | tr -d '\r')")/Programs/audio-capture/audio-capture.exe" --self-test

# Generate the ShareX hotkey JSON used by Windows.
sharex-generate:
  bun run windows/sharex/managed-hotkeys.ts --write

# Reconcile managed ShareX hotkeys on the Windows host.
sharex-sync *ARGS: sharex-generate
  powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$(wslpath -w windows/sharex/Sync-ShareX.ps1)" {{ARGS}}

# Read the Boku run log (same as `ud boku runs`; see `just runs --help`).
[positional-arguments]
runs *ARGS:
  # Arguments pass through quoted, never re-parsed.
  bun run runlog/cli.ts "$@"

# Install SSH includes when the private workstation checkout supports this host.
ssh-sync:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  source linux/bash/bashlib.sh
  repo="$(dotfiles_repo_root "$PWD")"
  script="${BOKU:-$repo/boku}/dotfiles-priv/ssh/health.ts"
  if [[ -f "$script" ]]; then
    bun "$script" --sync
  fi

# Check required tools and drift without changing dotfile-managed state.
health:
  @command -v bun >/dev/null || { echo 'Bun is missing; run just bun-bootstrap' >&2; exit 1; }
  bun --no-install linux/zsh/health.ts

# Install Rustup and the active toolchain's required development components.
rust-install:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  if ! command -v rustup >/dev/null; then
    export PATH="$HOME/.cargo/bin:$PATH"
  fi
  if ! command -v rustup >/dev/null; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  fi
  if ! rustup show active-toolchain >/dev/null 2>&1; then
    rustup default stable
  fi
  rustup component add cargo rustc rustfmt clippy rust-analyzer rust-src

# Check domain registration (RDAP) and DNS; exit 1 on any FAIL finding.
domain-health *ARGS:
  # Default domains: uniquedivine.com dsn-braids.com. Add --json for machine
  # output.
  bun run domain/health.ts {{ARGS}}

# Show where RAM goes, grouped by process kind and the app that started it.
mem-health *ARGS:
  # Read-only. Groups cover language servers, agent sessions, and MCP and dev
  # servers. Add --json or --min-mb N.
  bun run mem/health.ts {{ARGS}}

# Restore the locked global Bun packages and their command and plugin links.
bun-sync:
  bun --no-install bun/sync.ts --run

# Inspect managed Bun packages and links without changing the installation.
bun-health:
  bun --no-install bun/sync.ts --check

# Refresh the global Bun lockfile after editing bun/global/package.json.
bun-lock:
  bun --no-install bun/sync.ts --lock

# Pin an exact registry release globally and refresh the lock (use this, never `bun add -g`).
bun-add SPEC:
  bun --no-install bun/sync.ts --add {{quote(SPEC)}}

# Remove a package from the global manifest and refresh the lock.
bun-drop NAME:
  bun --no-install bun/sync.ts --drop {{quote(NAME)}}

# Check offline that the global manifest uses exact pins matching its lock.
bun-policy:
  bun --no-install bun/sync.ts --policy

# Pin a published ud-mdtoc release in the managed global manifest.
bun-activate-mdtoc VERSION="0.1.0":
  bun --no-install bun/sync.ts --activate-mdtoc {{quote(VERSION)}}

# Install or verify the native Claude CLI and its command resolution.
claude-install:
  bash claude/native.sh --run

# Check the native Claude installation without installing or updating it.
claude-health:
  bash claude/native.sh --check

# Install or verify the Cursor CLI without signing in.
cursor-install:
  bash cursor/native.sh --run

# Verify the Cursor CLI without changing operator settings.
cursor-health:
  @bash cursor/native.sh --check

# Install the standalone Codex CLI and make it the only copy on Omarchy.
codex-install:
  #!/usr/bin/env bash
  set -euo pipefail
  source linux/bash/bashlib.sh
  bash codex/native.sh --run
  if is_omarchy; then
    export PATH="$HOME/.local/bin:$PATH"
    omarchy pkg drop openai-codex
    # Omarchy skips its package when it finds ours, along with this setup.
    omarchy install ai cli codex
    omarchy-agent-launcher codex
    omarchy-agent-integrate-herdr codex
  fi

# Install or verify the pinned Grok YOLO fork.
grok-install:
  bash grok/native.sh --run

# Install the pinned moshi-hook on Linux and keep its user service running.
moshi-install:
  bun moshi/install.ts --run

# Report what moshi-install would change, without changing it.
moshi-health:
  bun moshi/install.ts --check

# Restore Neovim plugins at the revisions in nvim/lazy-lock.json.
nvim-lazy-restore:
  python3 -I nvim/lazy_restore.py

# Restore missing Neovim tools from nvim/mason.lock.
nvim-mason-restore:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  if ! command -v go >/dev/null 2>&1; then
    printf 'Mason needs Go for Delve and gopls. Install Go through the platform setup in README.md.\n' >&2
    exit 1
  fi
  if ! go_root="$(env -u GOROOT go env GOROOT)"; then
    printf 'Could not read GOROOT from go env GOROOT.\n' >&2
    exit 1
  fi
  if [[ ! -d "$go_root" ]]; then
    printf 'Go installation root is missing: %s\n' "$go_root" >&2
    exit 1
  fi
  export GOROOT="$go_root"
  nvim --headless "+MasonRestore" +qa

# Reindex the Mori code graphs and relink them (--plan prints only).
mori-reindex *ARGS:
  @bun run mori/reindex.ts --run {{ARGS}}

# Serve the cross-repo map of Mori projects (default port 9750).
mori-map *ARGS:
  @bun run mori/xrepo.ts --serve {{ARGS}}

# Manage the always-indexed repos and their .cbmignore files (mori/repos.json; --capture, --add, --restore).
mori-repos *ARGS:
  @bun run mori/repos.ts {{ARGS}}

# Print the last mori-reindex run's result, or that one is running.
mori-status:
  @bun run mori/reindex.ts --status

# Preview or apply the MCP union (--from picks direction; --export/--import move Codex servers).
mcp-sync *ARGS:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  # The export payload carries credentials: keep it out of the run log and
  # its artifacts, and keep stdout to the payload alone.
  for arg in {{ARGS}}; do
    if [[ "$arg" == --export ]]; then exec bun run mcp/sync.ts {{ARGS}}; fi
  done
  source runlog/runlog.sh
  runlog_start mcp-sync {{ARGS}}
  trap 'runlog_end $?' EXIT
  runlog_trap_signals
  output="$(mktemp)"
  trap 'exit_status=$?; rm -f "$output"; runlog_end "$exit_status"' EXIT
  status=0
  runlog_step mcp-sync bun run mcp/sync.ts {{ARGS}} >"$output" 2>&1 || status=$?
  cat "$output"
  while IFS= read -r line; do
    if [[ "$line" == '! warning '* ]]; then
      runlog_event warn code=mcp-config msg="${line#'! warning '}"
    fi
  done < "$output"
  runlog_artifact mcp-plan "$output"
  exit "$status"

# Reconcile from Claude or Cursor, including differing names, then propagate.
mcp-ingest FROM="claude" *ARGS="":
  just mcp-sync --from "{{FROM}}" --run {{ARGS}}

# Migrate Discord MCP to shared or stdio mode. Add --run to apply.
discord-mcp MODE *ARGS:
  just mcp-sync --from codex --servers discord-mcp --discord-mode "{{MODE}}" {{ARGS}}

# Manage Claude configuration or MCPs, e.g. just claude config --check.
claude TOOL *ARGS:
  bun run claude/{{TOOL}}.ts {{ARGS}}

# Run the portable Codex config CLI. For options, run `just codex`.
codex *ARGS:
  bun run codex/config.ts {{ARGS}}

# Manage Antigravity CLI settings, e.g. just gemini --check.
gemini *ARGS:
  bun run gemini/config.ts {{ARGS}}

# Run the portable Grok config CLI. For options, run `just grok`.
grok *ARGS:
  bun run grok/config.ts {{ARGS}}

# Clone Zinit into XDG data if the checkout is missing.
[private]
i-zinit:
  bash linux/zsh/zinit-install.sh

# Initialize the pinned Jiyuu submodule and refresh local branches.
[private]
i-jiyuu:
  bash linux/zsh/sync-jiyuu.sh

# Install Homebrew packages from the checked-in Brewfile on Ubuntu.
i-brew:
  brew bundle --file Brewfile

# Install Bun if needed and expose the installed binary to login shells.
[private]
bun-bootstrap:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
  export PATH="$BUN_INSTALL/bin:$HOME/.local/bin:$PATH"
  if ! command -v bun >/dev/null 2>&1; then
    curl -fsSL https://bun.com/install | SHELL=/bin/sh bash
  fi
  bun_bin="$BUN_INSTALL/bin/bun"
  if [[ "$bun_bin" != /* ]]; then
    bun_bin="$PWD/$bun_bin"
  fi
  # A stable private target distinguishes our public link from user links.
  link="$HOME/.local/bin/bun"
  managed="$HOME/.local/lib/dotfiles/bun"
  default_bin="$HOME/.bun/bin/bun"
  [[ -f "$bun_bin" && -x "$bun_bin" ]] || exit 0
  current=
  if [[ -L "$link" ]]; then
    current="$(readlink "$link")"
    if [[ "$current" != "$managed" && "$current" != "$default_bin" ]]; then
      exit 0
    fi
  elif [[ -e "$link" ]]; then
    exit 0
  fi
  # Check each symlink in the selected path for cycles without comparing executables by inode.
  uses_managed=false
  target="$bun_bin"
  while [[ -L "$target" ]]; do
    target_dir="${target%/*}"
    if [[ "${target##*/}" == bun ]]; then
      [[ ! "$target_dir" -ef "${link%/*}" ]] || exit 0
      if [[ "$target_dir" -ef "${managed%/*}" ]]; then
        uses_managed=true
      fi
    fi
    # Keep filename newlines that Bash would strip from a bare command substitution.
    target="$(readlink "$target" && printf '.')"
    target="${target%$'\n.'}"
    [[ "$target" == /* ]] || target="$target_dir/$target"
  done
  if [[ "$uses_managed" == false &&
    ( ! -L "$managed" || "$(readlink "$managed")" != "$bun_bin" ) ]]; then
    if [[ ( -e "$managed" || -L "$managed" ) &&
      ( ! -L "$managed" || "$current" != "$managed" ) ]]; then
      printf 'Bun link target is occupied: %s\n' "$managed" >&2
      exit 1
    fi
    mkdir -p -- "${managed%/*}"
    ln -sfn -- "$bun_bin" "$managed"
  fi
  if [[ "$current" != "$managed" ]]; then
    mkdir -p -- "${link%/*}"
    ln -sfn -- "$managed" "$link"
  fi

# Install baseline Ubuntu/WSL shell dependencies.
i-bash:
  #!/usr/bin/env bash
  set -Eeuo pipefail
  export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
  export PATH="$BUN_INSTALL/bin:$HOME/.local/bin:$PATH"
  # System packages only; CLI tools such as gh, ripgrep, fzf and jq come from
  # mise (just mise-install).
  # Ask for sudo only when a package is missing, so a set-up machine syncs
  # without a password prompt (and over SSH without a terminal).
  apt_packages=(build-essential openssh-server ca-certificates gnupg \
    curl trash-cli clang-format protobuf-compiler sqlite3 pass unzip bubblewrap rsync bash-completion zsh)
  source linux/bash/bashlib.sh
  if is_omarchy; then
    omarchy pkg add base-devel openssh mosh ca-certificates gnupg curl trash-cli \
      clang protobuf sqlite pass unzip bubblewrap rsync bash-completion zsh go ghostty tailscale \
      telegram-desktop
    bash linux/omarchy/sync-telegram.sh
    just bun-bootstrap
    exit 0
  fi
  if is_wsl >/dev/null; then
    apt_packages+=(wslu)
  elif apt-cache show ghostty >/dev/null 2>&1; then
    apt_packages+=(ghostty)
  fi
  if bash codex/noble-apparmor.sh --needed; then
    apt_packages+=(apparmor-profiles)
  fi
  missing=()
  for pkg in "${apt_packages[@]}"; do
    # db:Status-Status is "installed" whatever the selection (install,
    # hold), so a held package doesn't count as missing.
    if [[ "$(dpkg-query -W -f='${db:Status-Status}' "$pkg" 2>/dev/null)" \
      != installed ]]; then
      missing+=("$pkg")
    fi
  done
  if (( ${#missing[@]} > 0 )); then
    echo "i-bash: installing ${missing[*]}"
    sudo apt-get update
    sudo apt-get install -y "${missing[@]}"
  fi
  if [[ ! -x /usr/bin/bwrap ]]; then
    echo "i-bash: repairing the Bubblewrap executable"
    sudo apt-get install -y --reinstall bubblewrap
    test -x /usr/bin/bwrap
  fi
  bash codex/noble-apparmor.sh --apply
  if ! command -v tailscale >/dev/null 2>&1; then
    curl -fsSL https://tailscale.com/install.sh | sh
  fi
  just bun-bootstrap
  bash codex/native.sh --run
  i_bash_cache_dir="${XDG_CACHE_HOME:-$HOME/.cache}/dotfiles"
  mkdir -p "$i_bash_cache_dir"
  touch "$i_bash_cache_dir/i-bash.stamp"

# Install shell dependencies needed by CI tests.
i-bash-ci:
  sudo apt install -y build-essential ripgrep gh zsh

# Repair or check the Cursor, Codex, and Claude Code skill links.
skills-sync *ARGS:
  # The links point at the skill directories tracked in the repositories.
  @bun run skillsSync.ts {{ARGS}}

# Show or import (--run) new versions of the Omarchy and Superwhisper skills.
skills-import *ARGS:
  @bun run skillsImport.ts {{ARGS}}

# Check TypeScript scripts
typecheck:
  bun check
