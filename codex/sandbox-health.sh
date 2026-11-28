#!/usr/bin/env bash
# Verify the Ubuntu sandbox from an outer login shell.
set -Eeuo pipefail

[[ "$(uname -s)" == Linux && -r /etc/os-release ]] || exit 0
source /etc/os-release
[[ "${ID:-}" == ubuntu ]] || exit 0

if ! type -P bwrap >/dev/null; then
  echo 'Codex sandbox: install Bubblewrap with just i-bash.' >&2
  exit 1
fi

if ! timeout --kill-after=2s 8s codex sandbox \
  -c sandbox_mode=read-only -- /bin/true \
  </dev/null >/dev/null 2>&1; then
  printf '%s\n' 'Codex sandbox: read-only probe failed.' \
    'Check Ubuntu user namespace policy from an outer login shell.' >&2
  exit 1
fi
