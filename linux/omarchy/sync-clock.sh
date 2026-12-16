#!/usr/bin/env bash
set -euo pipefail

if ! omarchy-shell shell ping >/dev/null 2>&1; then
  printf '%s\n' 'Omarchy clock linked. Sync again from the desktop to activate it.'
  exit 0
fi

clock_plugin_state() {
  omarchy plugin list --json | jq -r '
    .[] | select(.id == "ud.clock") |
    if .enabled then "enabled" else "disabled" end
  '
}

state=$(clock_plugin_state)
if [[ -z "$state" ]]; then
  omarchy-shell shell rescanPlugins >/dev/null
  for ((attempt = 0; attempt < 40; attempt++)); do
    state=$(clock_plugin_state)
    [[ -z "$state" ]] || break
    sleep 0.05
  done
fi

if [[ -z "$state" ]]; then
  printf '%s\n' 'Omarchy did not discover the linked ud.clock plugin.' >&2
  exit 1
fi
if [[ "$state" != enabled ]]; then
  omarchy plugin enable ud.clock
fi
if ! format=$(omarchy bar get ud.clock format) ||
  [[ "$format" != local-and-utc ]]; then
  omarchy bar set ud.clock format local-and-utc
fi
