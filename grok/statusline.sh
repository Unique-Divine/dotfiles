#!/usr/bin/env bash
# Grok status line. Reads the session JSON on stdin and prints one line:
#   <path> <branch> <model> <context>
# The path shortens $HOME to "~". Grok keeps onedark for path, branch and model
# and omits the Vim badge because it does not send the editor mode.
#
# Usage: echo '{"workspace":{"current_dir":"/tmp"}}' | bash statusline.sh
set -euo pipefail

input=$(cat)
cwd=$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$input")
branch=$(jq -r '.workspace.branch // empty' <<<"$input")
model=$(jq -r '.model.display_name // .model.id // empty' <<<"$input")
context=$(jq -r '
  .context_window | select(.used_percentage | type == "number") |
  .context_window_size as $n |
  (if ($n | type) != "number" or $n <= 0 then ""
   elif $n >= 1000000 then " (\($n / 1000000 | round)M)"
   elif $n >= 1000 then " (\($n / 1000 | round)K)"
   else " (\($n))" end) as $size |
  (.used_percentage | round) as $pct |
  (if $pct >= 93 then 31 elif $pct >= 60 then 33 else 36 end) as $color |
  "\u001b[\($color)m󰧑 \($pct)%\($size)\u001b[0m"' <<<"$input")

# short_path replaces a leading $HOME with "~".
short_path() {
  case "$1" in
    "$HOME") printf '~' ;;
    "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;;
    *) printf '%s' "$1" ;;
  esac
}

out=""
if [ -n "$cwd" ]; then
  out+=$(printf '\033[38;2;97;175;239m %s\033[0m' "$(short_path "$cwd")")
fi
if [ -n "$branch" ]; then
  out+=$(printf '  \033[38;2;198;120;221m\xee\x82\xa0 %s\033[0m' "$branch")
fi
if [ -n "$model" ]; then
  out+=$(printf '  \033[38;2;152;195;121m%s\033[0m' "$model")
fi
if [ -n "$context" ]; then
  out+="  $context"
fi

printf '%s' "$out"
