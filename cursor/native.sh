#!/usr/bin/env bash
# Install or verify the Cursor CLI from https://cursor.com/docs/cli/installation.
set -Eeuo pipefail

mode="${1:---check}"
case "$mode" in
  --check|--run) ;;
  *) echo "Usage: bash cursor/native.sh [--check|--run]" >&2; exit 2 ;;
esac

local_bin="$HOME/.local/bin"
native_versions="$HOME/.local/share/cursor-agent/versions"
install_url="${CURSOR_INSTALL_URL:-https://cursor.com/install}"
probe_home="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-cursor.XXXXXX")"
trap 'rm -rf -- "$probe_home"' EXIT

probe() (
  # Even --version can initialize Cursor settings and cache files.
  cd "$probe_home"
  env -i HOME="$probe_home" PATH="$PATH" "$@"
)

find_cursor() {
  local name bin help version
  for name in agent cursor-agent; do
    bin="$(type -P "$name" || true)"
    [[ -n "$bin" && -f "$bin" && -x "$bin" ]] || continue
    [[ "$bin" == /* ]] || bin="$PWD/$bin"
    help="$(probe "$bin" --help 2>/dev/null)" || continue
    [[ $'\n'"$help"$'\n' == *$'\nStart the Cursor Agent\n'* ]] || continue
    version="$(probe "$bin" --version 2>/dev/null)" || continue
    [[ -n "$version" ]] || continue
    printf '%s\n' "$bin"
    return 0
  done
  return 1
}

if selected="$(find_cursor)"; then
  if [[ "$mode" == --check ]]; then
    printf '%s\n' "$selected"
  fi
  exit 0
fi

if [[ "$mode" == --run ]]; then
  for name in agent cursor-agent; do
    link="$local_bin/$name"
    if [[ -e "$link" || -L "$link" ]]; then
      # The official installer replaces both command links.
      resolved="$(readlink -m -- "$link")"
      if [[ ! -L "$link" || "$resolved" != "$native_versions/"*/cursor-agent ]]; then
        echo "Unexpected Cursor command at $link." \
          "Inspect it before running just cursor-install." >&2
        exit 1
      fi
    fi
  done
  # If the native command is already installed, report the PATH mismatch
  # instead of downloading a replacement that the calling shell cannot see.
  if ! PATH="$local_bin:$PATH" find_cursor >/dev/null; then
    curl -fsSL "$install_url" | env -i HOME="$HOME" PATH="$local_bin:$PATH" \
      SHELL=/bin/sh CURSOR_CONFIG_DIR="$probe_home" bash
  fi
  if find_cursor >/dev/null; then
    exit 0
  fi
fi

echo "Cursor CLI is missing, broken, or off PATH." \
  "Run just cursor-install and check ~/.local/bin on PATH." >&2
exit 1
