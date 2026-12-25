#!/usr/bin/env bash
# Keep the previous distinct directories in most-recent-first order.
cd() {
  local previous=$PWD index
  if (( $# == 1 )); then
    case $1 in
      ...|....|.....|......)
        local dots=$1 parent=..
        while (( ${#dots} > 2 )); do
          parent+=/..
          dots=${dots%.}
        done
        set -- "$parent"
        ;;
      -[1-9]*)
        index=${1#-}
        if [[ $index =~ ^[0-9]+$ ]] && (( index < ${#DIRSTACK[@]} )); then
          set -- "${DIRSTACK[index]}"
        fi
        ;;
    esac
  fi
  builtin cd "$@" || return
  [[ $PWD != "$previous" ]] || return 0
  for ((index=${#DIRSTACK[@]}-1; index>0; index--)); do
    if [[ ${DIRSTACK[index]} == "$PWD" || ${DIRSTACK[index]} == "$previous" ]]; then
      builtin popd -n "+$index" >/dev/null
    fi
  done
  builtin pushd -n "$previous" >/dev/null
}
