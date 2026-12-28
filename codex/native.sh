#!/usr/bin/env bash
# Install or verify the standalone Codex CLI.
#   --check  verify the install and that PATH selects it (default)
#   --run    install or repair it with OpenAI's installer
# Installer: https://learn.chatgpt.com/docs/codex/cli
set -Eeuo pipefail

mode="${1:---check}"
install_url="${CODEX_INSTALL_URL:-https://chatgpt.com/codex/install.sh}"
local_bin="$HOME/.local/bin/codex"

executable_file() {
  [[ -f "$1" && -x "$1" ]]
}

codex_ok() {
  local package_bin package_dir manifest
  executable_file "$local_bin" && "$local_bin" --version >/dev/null 2>&1 || return 1
  package_bin="$(readlink -f -- "$local_bin")" || return 1
  package_bin="${package_bin%/*}"
  executable_file "$package_bin/codex-code-mode-host" || return 1
  package_dir="${package_bin%/*}"
  manifest="$package_dir/codex-package.json"
  if [[ ! -f "$manifest" && "$package_bin" != */packages/standalone/*/bin ]]; then
    return 0
  fi
  [[ -f "$manifest" && -r "$manifest" ]] || return 1
  executable_file "$package_dir/codex-path/rg" || return 1
  if [[ "$(uname -s)" == Linux ]] &&
    ! executable_file "$package_dir/codex-resources/bwrap"; then
    return 1
  fi
  if grep -Eq '"execServer"[[:space:]]*:' "$manifest"; then
    executable_file "$package_bin/codex-exec-server" || return 1
  fi
}

# First codex on PATH. Omarchy's account dispatcher isn't an install: it runs
# the next codex on PATH.
selected_codex() {
  local bin
  while IFS= read -r bin; do
    [[ "$bin" == */omarchy/agent-accounts/bin/* ]] && continue
    printf '%s\n' "$bin"
    return
  done < <(type -aP codex)
}

case "$mode" in
  --run)
    if ! codex_ok; then
      curl -fsSL "$install_url" | CODEX_NON_INTERACTIVE=1 sh
    fi
    ;;
  --check) ;;
  *) echo "Usage: bash codex/native.sh [--check|--run]" >&2; exit 2 ;;
esac

if ! codex_ok; then
  echo "Codex at $local_bin or a companion executable is missing or broken. Run just codex-install to repair." >&2
  exit 1
fi

# The installer can create the launcher before this shell's PATH includes it.
if [[ "$mode" == --check ]]; then
  selected="$(selected_codex)"
  if [[ -z "$selected" || ! "$selected" -ef "$local_bin" ]]; then
    echo "Codex resolves to ${selected:-nothing}, expected $local_bin. Check PATH and remove other Codex installs." >&2
    exit 1
  fi
fi
