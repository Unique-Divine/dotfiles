#!/usr/bin/env bash

if _dotfiles_zoxide_init=$(zoxide init bash --no-cmd 2>/dev/null); then
  eval "$_dotfiles_zoxide_init"
fi
unset _dotfiles_zoxide_init
declare -F __zoxide_z >/dev/null || return 0

# Keep zsh-z's no-argument listing and its common query shortcuts.
z() {
  case "${1-}" in
    "") command zoxide query --list --score ;;
    -l) shift; command zoxide query --list --score -- "$@" ;;
    -e) shift; command zoxide query -- "$@" ;;
    -c)
      shift
      if (( $# == 0 )); then
        command zoxide query --base-dir "$PWD" --list --score
      else
        local target
        target=$(command zoxide query --base-dir "$PWD" --exclude "$PWD" -- "$@") &&
          __zoxide_cd "$target"
      fi
      ;;
    --add) shift; command zoxide add -- "$@" ;;
    -x)
      shift
      (( $# )) || set -- "$PWD"
      command zoxide remove -- "$@"
      ;;
    -h|--help)
      printf '%s\n' 'z [query|path|-]    Jump, or list scored directories with no arguments' \
        'z -l [query]        List matches' \
        'z -e <query>        Print the best match' \
        'z -c [query]        Search below the current directory' \
        'z --add <path>      Add a directory' \
        'z -x [path]         Remove a directory' \
        'zi [query]         Pick a match with fzf'
      ;;
    -|--) __zoxide_z "$@" ;;
    -*)
      printf 'z: unsupported option %s. See z --help.\n' "$1" >&2
      return 2
      ;;
    *) __zoxide_z "$@" ;;
  esac
}

zi() { __zoxide_zi "$@"; }

_dotfiles_z_complete() {
  # Complete stored paths directly so selecting one never submits the command.
  case "${COMP_WORDS[COMP_CWORD]}" in
    /*|./*|../*|~*|-*) return ;;
  esac
  mapfile -t COMPREPLY < <(
    command zoxide query --list -- "${COMP_WORDS[@]:1:COMP_CWORD}" 2>/dev/null
  )
}

complete -o filenames -o dirnames -o nosort -F _dotfiles_z_complete z
