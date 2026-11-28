#!/usr/bin/env bash
# Verify the Ubuntu sandbox from an outer login shell.
set -Eeuo pipefail

check_codex_sandbox() {
  local system_bwrap="$1"

  if [[ ! -f "$system_bwrap" || ! -x "$system_bwrap" ]]; then
    echo 'Codex sandbox: install or repair Bubblewrap with just i-bash.' >&2
    return 1
  fi

  if [[ ! "$system_bwrap" -ef "$(type -P bwrap)" ]]; then
    echo 'Codex sandbox: add the system Bubblewrap to the front of PATH.' >&2
    return 1
  fi

  if ! timeout --kill-after=2s 8s codex sandbox \
    -c sandbox_mode=read-only -- /bin/true \
    </dev/null >/dev/null 2>&1; then
    printf '%s\n' 'Codex sandbox: read-only probe failed.' \
      'Check Ubuntu user namespace policy from an outer login shell.' >&2
    return 1
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  [[ "$(uname -s)" == Linux && -r /etc/os-release ]] || exit 0
  source /etc/os-release
  [[ "${ID:-}" == ubuntu ]] || exit 0
  check_codex_sandbox /usr/bin/bwrap
fi
