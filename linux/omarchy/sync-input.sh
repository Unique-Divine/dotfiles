#!/usr/bin/env bash
set -euo pipefail

profile="${FCITX_CONFIG_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/fcitx5}/profile"

input_ready() {
  pacman -Q fcitx5-mozc >/dev/null 2>&1 &&
    grep -Fxq 'Name=mozc' "$profile" 2>/dev/null
}

if input_ready; then
  exit 0
fi

if [[ ${1:-} == --check ]]; then
  echo 'Japanese input (Mozc) is missing; run just sync from the desktop.' >&2
  exit 1
fi

if ! omarchy-shell shell ping >/dev/null 2>&1; then
  echo 'Japanese input setup deferred. Sync again from the desktop.'
  exit 0
fi

omarchy setup input mozc
input_ready
