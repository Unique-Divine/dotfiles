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
  local name="$1" expansion="$2" tool current=""
  shift 2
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

# eza and bat come from mise.
_dotfiles_alias ls eza eza
_dotfiles_alias la "ls -a" ls
_dotfiles_alias cat bat bat

_dotfiles_trash_rm() {
  if ! _dotfiles_has_command trash; then
    printf '%s\n' 'rm: trash is not installed. No files were removed.' >&2
    return 127
  fi
  command trash -v "$@"
}
alias rm=_dotfiles_trash_rm

_dotfiles_alias vi nvim nvim
_dotfiles_alias vim nvim nvim

# vv: short for "vim view". Piping to vv opens stdout in Neovim.
_dotfiles_alias vv "nvim -" nvim
_dotfiles_alias jqvv "jq | nvim -" jq nvim

# Core Unix
_dotfiles_alias grep "rg --color=auto" rg
_dotfiles_alias diff "diff --color=auto" diff
_dotfiles_alias df "df -h" df

# Navigate to last directory using single dash, similar to your oil.nvim setup.
alias -- -='cd -'
#  Jump to prev dir with `cd -`
#  The -- Prevents being parsed as a flag;

alias ess="2>&1"

_dotfiles_alias start "cmd.exe /C start" cmd.exe
# Ex: cmd.exe /C start https://google.com

# Git aliases and editor live in zsh/gitconfig.ini.

# Broadcast tx and open it in vim.
# alias tx="jq -rcs '.[0].txhash' | { read txhash; sleep 3; nibiru q tx \$txhash | jq '{txhash, height, code, logs, gas_used, gas_wanted, tx}' | vv}"
# Broadcast tx and save it to "txout.json"
# alias txout="jq -rcs '.[0].txhash' | { read txhash; sleep 3; nibiru q tx \$txhash | jq '{txhash, height, code, logs, gas_used, gas_wanted, tx}' >> txout.json}"

_dotfiles_alias ft focustime focustime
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

# tuicr copies with `xclip` only when XDG_SESSION_TYPE=x11; bin/xclip sends
# that to the Windows clipboard. See "xclip replacement" in README.md.
_dotfiles_alias tuicr "XDG_SESSION_TYPE=x11 tuicr" tuicr

unset -f _dotfiles_alias
