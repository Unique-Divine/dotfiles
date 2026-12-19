#!/usr/bin/env bash
set -Eeuo pipefail
source linux/bash/bashlib.sh

failed=0

if [[ "$(uname -s)" == Linux ]]; then
  if ! login_account="$(getent passwd "$EUID")"; then
    log_error "could not look up the login shell for UID $EUID"
    failed=1
  else
    login_shell="${login_account##*:}"
    case "$login_shell" in
      */bash|*/zsh) ;;
      *)
        log_error "unsupported login shell: ${login_shell:-unset}; choose Bash or Zsh"
        failed=1
        ;;
    esac
  fi
fi

bash_files=(
  linux/zsh/zshenv
  linux/bash/bashlib.sh
  linux/bash/bash_profile.sh
  linux/bash/bashrc.sh
  linux/zsh/aliases.sh
  linux/zsh/quick.sh
  linux/zsh/health.sh
  linux/zsh/zinit-install.sh
  linux/zsh/ud/shell.sh
  ud/source-hash.sh
  claude/native.sh
  cursor/native.sh
  grok/native.sh
)

zsh_files=(
  linux/zsh/zshrc.zsh
  linux/zsh/zinit.sh
  linux/zsh/goenv-init.zsh
  linux/zsh/docker-init.zsh
  linux/zsh/completions.zsh
  linux/zsh/ssh-agent.zsh
)

for file in "${bash_files[@]}"; do
  if ! bash -n "$file"; then
    failed=1
  fi
done

ud_binary="$HOME/.local/bin/ud"
ud_stamp="${XDG_STATE_HOME:-$HOME/.local/state}/ud/install.sha256"
ud_data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
if [[ ${login_shell:-} == */bash ]]; then
  ud_completion="$ud_data_dir/bash-completion/completions/ud"
else
  ud_completion="$ud_data_dir/zsh/site-functions/_ud"
fi
if [[ ! -f "$ud_binary" || ! -x "$ud_binary" || -L "$ud_binary" ]]; then
  log_error "Rust ud binary is missing or is not a regular executable: $ud_binary (repair: just ud-install)"
  failed=1
elif ! "$ud_binary" --version 2>/dev/null | rg -q '^ud [0-9]'; then
  log_error "ud executable does not identify itself as the Rust CLI: $ud_binary"
  failed=1
elif [[ ! -r "$ud_stamp" ]]; then
  log_error "ud installation fingerprint is missing: $ud_stamp (repair: just ud-install)"
  failed=1
else
  current_ud_hash="$(bash ud/source-hash.sh)"
  installed_ud_hash="$(<"$ud_stamp")"
  if [[ "$current_ud_hash" != "$installed_ud_hash" ]]; then
    log_error "installed ud binary is stale (repair: just ud-install)"
    failed=1
  fi
fi

if [[ ! -r "$ud_completion" ]]; then
  log_error "ud completion is missing: $ud_completion (repair: just ud-install)"
  failed=1
fi

# Recipe docs must be one comment line, or `just --list` truncates them.
if [[ -x "$ud_binary" ]] && ! "$ud_binary" lint just --hide-info "$PWD"; then
  log_error "justfile recipe docs span several lines (repair: join each into one line; details: ud lint just)"
  failed=1
fi

for file in "${zsh_files[@]}"; do
  if ! zsh -n "$file"; then
    failed=1
  fi
done

if ! bun --no-install linux/zsh/symlinks.ts check; then
  failed=1
fi

commit_msg_hook="$HOME/.config/git/hooks/commit-msg"
if [[ ! -x "$commit_msg_hook" ]]; then
  log_error "git commit-msg hook is missing or not executable: $commit_msg_hook (repair: just sync)"
  failed=1
fi

for tool in bun just codex nvim rsync; do
  if ! which_ok "$tool"; then
    failed=1
  fi
done

if which_ok nvim; then
  if ! MASON_LOCK_PATH="$PWD/nvim/mason.lock" \
    nvim --headless -u NONE -l nvim/mason-health.lua; then
    failed=1
  fi
fi

if ! which_ok bun; then
  exit 1
fi

if command -v tailscale >/dev/null && ! bun tailscale/health.ts; then
  failed=1
fi

if ! bun --no-install bun/sync.ts --check; then
  failed=1
fi

if ! bash claude/native.sh --check; then
  failed=1
fi

if is_omarchy; then
  if ! is_wsl >/dev/null && ! bash linux/omarchy/sync-input.sh --check; then
    failed=1
  fi
  if ! omarchy install ai cli --check codex || ! codex --version >/dev/null; then
    log_error "Codex check failed; run: just codex-install"
    failed=1
  fi
elif ! bash codex/native.sh --check; then
  failed=1
fi

if ! bash codex/sandbox-health.sh; then
  failed=1
fi

if ! bun run codex/config.ts --check; then
  failed=1
fi

# if ! bash grok/native.sh --check; then
#   failed=1
# fi

# if ! bun run grok/config.ts --check; then
#   failed=1
# fi

if ! bash cursor/native.sh --check; then
  failed=1
fi

if ! bun run cursor/cli-config.ts --check; then
  failed=1
fi

if ! bun run mcp/sync.ts --check; then
  failed=1
fi

if ! bun run mcp/discord.ts; then
  failed=1
fi

if ! bun run claude/config.ts --check; then
  failed=1
fi


if bun run herdr-release/install.ts --check; then
  herdr_config="$PWD/herdr-cfg/config.toml"
  runtime_herdr_config="$HOME/.config/herdr/config.toml"

  if ! HERDR_CONFIG_PATH="$herdr_config" herdr config check; then
    failed=1
  fi

  if [[ ! -L "$runtime_herdr_config" ]] || \
    [[ "$(readlink -f -- "$runtime_herdr_config" 2>/dev/null || true)" != \
       "$(readlink -f -- "$herdr_config")" ]]; then
    log_error "Herdr config link is missing or points outside dotfiles: $runtime_herdr_config"
    failed=1
  fi
else
  failed=1
fi

if ! bun run herdr-cfg/integrations.ts --check; then
  failed=1
fi

# if ! bun run grok/herdr.ts --check; then
#   failed=1
# fi

# Check the executable paths used by Herdr key bindings separately from PATH.
if which_ok herdr && ! bun run herdr-cfg/plugins.ts --check; then
  failed=1
fi

if ! which_ok herdr-tmux; then
  log_error "herdr-tmux is not installed; run: just mise-install"
  failed=1
fi

if is_wsl >/dev/null && [[ ! -x "$HOME/.local/bin/wsl-clipboard" ]]; then
  log_error "wsl-clipboard is not installed; run: just clipboard-install"
  failed=1
fi

if ! bun mise/health.ts --check; then
  failed=1
fi

if ! bun mise/links.ts --check; then
  failed=1
fi

if ! bun mise/dead-shims.ts --check; then
  failed=1
fi

zinit_home="${ZINIT_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zinit/zinit.git}"
if [[ ! -f "$zinit_home/zinit.zsh" ]]; then
  log_error "zinit is not installed; run: just sync"
  failed=1
fi

if ! REPO="$(dotfiles_repo_root "${DOTFILES:-$PWD}")" bun run skillsSync.ts --health; then
  failed=1
fi

exit "$failed"
