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

# Edit text files here in nvim. Open everything else in its desktop app.
if [[ $OSTYPE == linux* ]]; then
  open() {
    local item text=() desktop=()
    if (( $# == 0 )); then
      echo "Usage: open <file, folder or URL>..." >&2
      return 2
    fi
    for item; do
      if [[ -f $item ]]; then
        case $(file -bL --mime -- "$item") in
          inode/x-empty*) text+=("$item") ;;
          text/html*|image/*|*charset=binary) desktop+=("$item") ;;
          *) text+=("$item") ;;
        esac
      elif [[ -e $item || $item =~ ^[A-Za-z][A-Za-z0-9+.-]*: ]]; then
        desktop+=("$item")
      else
        echo "open: $item: No such file or directory" >&2
        return 1
      fi
    done
    for item in "${desktop[@]}"; do
      (xdg-open "$item" >/dev/null 2>&1 &)
    done
    if (( ${#text[@]} )); then
      nvim -- "${text[@]}"
    fi
  }
fi
