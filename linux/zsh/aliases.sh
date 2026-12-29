#!/usr/bin/env bash

# ===================================================
# Unique Divine linux commands
# ===================================================

# Check for the executable even when a shell alias or function has the same name.
_dotfiles_has_command() {
  command -v -- "$1" >/dev/null 2>&1 || return 1
  if [[ -n "${ZSH_VERSION:-}" ]]; then
    whence -p -- "$1" >/dev/null 2>&1
  else
    type -aP -- "$1" >/dev/null 2>&1
  fi
}

_dotfiles_alias() {
  local mode="$1" name="$2" expansion="$3" tool current=""
  shift 3
  if [[ "$mode" == missing ]] && {
    alias -- "$name" >/dev/null 2>&1 || typeset -f "$name" >/dev/null 2>&1
  }; then
    return 0
  fi
  for tool in "$@"; do
    if ! _dotfiles_has_command "$tool"; then
      # On reload, remove a stale managed alias and leave local overrides alone.
      if [[ -n "${ZSH_VERSION:-}" ]]; then
        current="${aliases[$name]-}"
      elif (( BASH_VERSINFO[0] >= 4 )); then
        current="${BASH_ALIASES[$name]-}"
      fi
      if [[ "$current" == "$expansion" ]]; then
        unalias -- "$name"
      fi
      return 0
    fi
  done
  # The caller passes the complete alias text.
  # shellcheck disable=SC2139
  alias -- "$name=$expansion"
}

# Called during shared startup and again after interactive PATH setup.
_dotfiles_optional_aliases() {
  local mode="${1:-all}"
  # eza and bat come from mise.
  _dotfiles_alias "$mode" ls eza eza
  _dotfiles_alias "$mode" la "ls -a" ls
  _dotfiles_alias "$mode" cat bat bat

  _dotfiles_alias "$mode" vi nvim nvim
  _dotfiles_alias "$mode" vim nvim nvim
  # Piping to vv opens stdout in Neovim.
  _dotfiles_alias "$mode" vv "nvim -" nvim
  _dotfiles_alias "$mode" jqvv "jq | nvim -" jq nvim

  _dotfiles_alias "$mode" diff "diff --color=auto" diff
  _dotfiles_alias "$mode" df "df -h" df

  # Example: start https://google.com
  _dotfiles_alias "$mode" start "cmd.exe /C start" cmd.exe
  _dotfiles_alias "$mode" ft focustime focustime

  # On WSL, tuicr reaches the Windows clipboard only through bin/xclip, which
  # it runs only on X11.
  _dotfiles_alias "$mode" tuicr "XDG_SESSION_TYPE=x11 tuicr" tuicr wsl-clipboard
}
_dotfiles_optional_aliases

# grep is a function, not an alias. An alias named grep breaks shells that
# define grep() (Grok's command wrapper does this). The `function` keyword
# keeps a stale grep alias from expanding while this file is re-sourced.
if [[ -n "${ZSH_VERSION:-}" && "${aliases[grep]-}" == "rg --color=auto" ]] ||
  [[ -n "${BASH_VERSION:-}" && "$(alias grep 2>/dev/null)" == \
    "alias grep='rg --color=auto'" ]]; then
  unalias grep
fi
function grep {
  if _dotfiles_has_command rg; then
    command rg --color=auto "$@"
  else
    command grep "$@"
  fi
}

_dotfiles_trash_rm() {
  if ! _dotfiles_has_command trash; then
    printf '%s\n' 'rm: trash is not installed. No files were removed.' >&2
    return 127
  fi
  command trash -v "$@"
}
alias rm=_dotfiles_trash_rm

# Navigate to last directory using single dash, similar to your oil.nvim setup.
alias -- -='cd -'
#  Jump to prev dir with `cd -`
#  The -- Prevents being parsed as a flag;

alias ess="2>&1"

# Git aliases and editor live in linux/bash/gitconfig.ini.

# Broadcast tx and open it in vim.
# alias tx="jq -rcs '.[0].txhash' | { read txhash; sleep 3; nibiru q tx \$txhash | jq '{txhash, height, code, logs, gas_used, gas_wanted, tx}' | vv}"
# Broadcast tx and save it to "txout.json"
# alias txout="jq -rcs '.[0].txhash' | { read txhash; sleep 3; nibiru q tx \$txhash | jq '{txhash, height, code, logs, gas_used, gas_wanted, tx}' >> txout.json}"

# The shared Codex daemon keeps the environment of its first pane. Use a local
# process inside Herdr so SessionStart hooks report to the launching pane.
unalias codex 2>/dev/null || true
function codex {
  local codex_arg
  local codex_use_daemon=0
  for codex_arg in "$@"; do
    case "$codex_arg" in
      --no-daemon|--remote|--remote=*|agents)
        codex_use_daemon=1
        ;;
    esac
  done
  if [[ "${HERDR_ENV:-}" == 1 && "$codex_use_daemon" == 0 ]]; then
    FORCE_COLOR=1 command codex --no-daemon "$@"
  else
    FORCE_COLOR=1 command codex "$@"
  fi
}

# Keep `cursor` on the CLI. `agent update` rewrites ~/.local/bin/cursor
# as an IDE-forwarding shim.
_dotfiles_cursor_cli() {
  if ! _dotfiles_has_command agent; then
    printf '%s\n' 'cursor: agent is not installed. Install the Cursor CLI.' >&2
    return 127
  fi
  command agent "$@"
}
alias cursor=_dotfiles_cursor_cli
