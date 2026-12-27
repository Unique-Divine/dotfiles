#!/usr/bin/env bash
# Claude Code status line, styled after the lualine setup in nvim/init.lua.
#
# Reads the session JSON that Claude Code passes on stdin and prints one line:
#   <mode> <path> <model> <context> <branch>
# The model has a short reasoning effort label, such as "Opus 5.6 (m)".
# The context segment is the percent of the context window in use: cyan, then
# yellow from 50% and red from 72%. The vim mode uses the same Japanese labels
# as lualine (普通 = NORMAL, 入れる = INSERT) on onedark colors. The path
# shortens $HOME to "~". The git
# branch is omitted outside a repository.
#
# Usage: echo '{"workspace":{"current_dir":"/tmp"}}' | bash statusline.sh

input=$(cat)
cwd=$(jq -r '.workspace.current_dir // .cwd // empty' <<<"$input")
mode=$(jq -r '.vim.mode // empty' <<<"$input")
model=$(jq -r '.model.display_name // .model.id // empty' <<<"$input")
effort=$(jq -r '.effort.level // empty' <<<"$input")

# mode_label maps a Claude Code vim mode to the lualine label.
mode_label() {
  case "$1" in
    NORMAL) echo "普通" ;;
    INSERT) echo "入れる" ;;
    *) echo "$1" ;;
  esac
}

# mode_bg prints the onedark background color for a vim mode as "R;G;B".
mode_bg() {
  case "$1" in
    NORMAL) echo "152;195;121" ;; # green
    INSERT) echo "97;175;239" ;;  # blue
    *) echo "198;120;221" ;;      # purple
  esac
}

# effort_label shortens an effort level. Keep the labels the same as
# EFFORT_LABELS in codex/statusline.py.
effort_label() {
  case "$1" in
    minimal) echo "min" ;;
    low) echo "l" ;;
    medium) echo "m" ;;
    high) echo "h" ;;
    xhigh) echo "xh" ;;
    ultra) echo "ult" ;;
    persistent) echo "per" ;;
    *) echo "$1" ;;
  esac
}

# short_path replaces a leading $HOME with "~".
short_path() {
  case "$1" in
    "$HOME") echo "~" ;;
    "$HOME"/*) echo "~${1#"$HOME"}" ;;
    *) echo "$1" ;;
  esac
}

out=""
if [ -n "$mode" ]; then
  out+=$(printf '\033[1;38;2;40;44;52;48;2;%sm %s \033[0m ' \
    "$(mode_bg "$mode")" "$(mode_label "$mode")")
fi

if [ -n "$cwd" ]; then
  out+=$(printf '\033[38;2;97;175;239m%s\033[0m' "$(short_path "$cwd")")
fi

# Model, from the robot glyph (nf-md-robot, U+F06A9). Orange marks Claude, since
# the Codex footer shows its model in cyan. Claude Code omits effort for models
# without it.
if [ -n "$model" ]; then
  [ -n "$effort" ] && model+=" ($(effort_label "$effort"))"
  out+=$(printf '  \033[38;5;166m\xf3\xb0\x9a\xa9 %s\033[0m' \
    "$model")
fi

# Context window use, from the brain glyph (nf-md-brain, U+F09D1). The field
# is null early in a session. Percent is of the model's full window.
ctx=$(jq -r '.context_window.used_percentage // empty | round' <<<"$input")
if [ -n "$ctx" ]; then
  color=36 # cyan
  [ "$ctx" -ge 50 ] && color=33 # yellow
  [ "$ctx" -ge 72 ] && color=31 # red
  out+=$(printf '  \033[%sm\xf3\xb0\xa7\x91 %s%%\033[0m' "$color" "$ctx")
fi

if [ -n "$cwd" ]; then
  branch=$(git -C "$cwd" --no-optional-locks branch --show-current 2>/dev/null)
  if [ -z "$branch" ]; then
    branch=$(git -C "$cwd" --no-optional-locks rev-parse --short HEAD 2>/dev/null)
  fi
  if [ -n "$branch" ]; then
    out+=$(printf '  \033[38;2;198;120;221m\xee\x82\xa0 %s\033[0m' "$branch")
  fi
fi

printf '%s' "$out"
