#!/usr/bin/env bash
set -euo pipefail

# Set shortcuts through the CLI. ~/.config/superwhisper also holds the license
# and cloud credentials, so do not link or commit that directory.
command -v superwhisper >/dev/null || exit 0

# Escape stays a Vim key while dictating.
shortcuts=(toggle "Ctrl+Alt+Space" cancel "Ctrl+Escape")

if ! current=$(superwhisper shortcuts show 2>/dev/null); then
  echo 'Superwhisper shortcuts deferred. Sync again from the desktop.'
  exit 0
fi
for ((i = 0; i < ${#shortcuts[@]}; i += 2)); do
  name=${shortcuts[i]} chord=${shortcuts[i + 1]}
  [[ $(jq -r --arg n "$name" '.shortcuts[$n]' <<<"$current") == "$chord" ]] ||
    superwhisper shortcuts set "$name" "$chord" >/dev/null
done
