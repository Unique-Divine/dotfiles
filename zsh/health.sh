#!/usr/bin/env bash
set -Eeuo pipefail
source zsh/bashlib.sh

failed=0
manifest_path="$PWD/zsh/managed-links.txt"

if [[ "$(uname -s)" == Linux ]]; then
  if ! login_account="$(getent passwd "$EUID")"; then
    log_error "could not look up the login shell for UID $EUID"
    failed=1
  else
    login_shell="${login_account##*:}"
    if [[ "$login_shell" != */zsh ]]; then
      log_error "login shell is ${login_shell:-unset}; run: chsh -s \"\$(command -v zsh)\""
      failed=1
    fi
  fi
fi

bash_files=(
  symlinks.sh
  zsh/zshenv
  zsh/bashlib.sh
  zsh/aliases.sh
  zsh/quick.sh
  zsh/health.sh
  zsh/zinit-install.sh
  zsh/ud/shell.sh
  ud/source-hash.sh
  claude/native.sh
  cursor/native.sh
  grok/native.sh
)

zsh_files=(
  zsh/zshrc.zsh
  zsh/zinit.sh
  zsh/goenv-init.zsh
  zsh/docker-init.zsh
  zsh/completions.zsh
  zsh/ssh-agent.zsh
)

for file in "${bash_files[@]}"; do
  if ! bash -n "$file"; then
    failed=1
  fi
done

ud_binary="$HOME/.local/bin/ud"
ud_stamp="${XDG_STATE_HOME:-$HOME/.local/state}/ud/install.sha256"
ud_completion="${XDG_DATA_HOME:-$HOME/.local/share}/zsh/site-functions/_ud"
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
  log_error "ud Zsh completion is missing: $ud_completion (repair: just ud-install)"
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

# Verify a runtime path resolves to its dotfiles-managed source without
# changing either path. Repair any drift with `just sync`.
check_managed_link() {
  local source_path="$1"
  local runtime_path="$2"

  if [[ ! -L "$runtime_path" ]]; then
    log_error "managed link is missing: $runtime_path (repair: just sync)"
    return 1
  fi

  if [[ "$(readlink -f -- "$runtime_path")" != \
    "$(readlink -f -- "$source_path")" ]]; then
    log_error "managed link points to the wrong target: $runtime_path (repair: just sync)"
    return 1
  fi
}

if [[ ! -r "$manifest_path" ]]; then
  log_error "managed-links manifest is not readable: $manifest_path"
  failed=1
else
  while IFS=' ' read -r source_relative destination_relative scope; do
    [[ -z "$source_relative" || "$source_relative" == \#* ]] && continue

    destination_path="$(managed_link_destination "$destination_relative" "$scope")" ||
      continue
    if ! check_managed_link "$PWD/$source_relative" "$destination_path"; then
      failed=1
    fi
  done < "$manifest_path"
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

if ! bash codex/native.sh --check; then
  failed=1
fi

if ! bash codex/sandbox-health.sh; then
  failed=1
fi

if ! bun run codex/config.ts --check; then
  failed=1
fi

if ! bash grok/native.sh --check; then
  failed=1
fi

if ! bun run grok/config.ts --check; then
  failed=1
fi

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

if ! bun run grok/herdr.ts --check; then
  failed=1
fi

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
