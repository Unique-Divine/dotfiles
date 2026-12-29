#!/usr/bin/env bash
# Print a stable fingerprint for source files used by the installed ud binary.

set -Eeuo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
{
  printf '%s\0' "$repo_root/Cargo.toml" "$repo_root/Cargo.lock" \
    "$repo_root/linux/zsh/ud/shell.sh"
  find -L "$repo_root/ud" -type f -print0
} | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
