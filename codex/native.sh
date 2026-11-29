#!/usr/bin/env bash
# Install or verify the standalone Codex CLI.
#   --check  verify Codex on PATH and its companion executables (default)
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
  local bin package_bin package_dir manifest
  bin="$(type -P codex || true)"
  # The installer can create the launcher before this shell's PATH includes it.
  if [[ "$mode" == --run ]]; then
    bin="${bin:-$local_bin}"
  fi
  executable_file "$bin" && "$bin" --version >/dev/null 2>&1 || return 1
  package_bin="$(readlink -f -- "$bin")" || return 1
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
  echo "Codex or a companion executable is missing or broken. Check PATH and run just codex-install to repair." >&2
  exit 1
fi
