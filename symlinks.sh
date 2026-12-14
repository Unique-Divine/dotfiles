#!/usr/bin/env bash

if [[ -z "${DOTFILES:-}" ]]; then
  echo 'ERROR: $DOTFILES is not set. Run this script through just sync.' >&2
  exit 1
fi

source "$DOTFILES/zsh/bashlib.sh" || exit 1

case "$(uname -s)" in
  Linux)
    if is_wsl >/dev/null; then
      link_os=linux/wsl
    else
      link_os=linux/base
    fi
    ;;
  Darwin) link_os=mac ;;
  MINGW*|MSYS*|CYGWIN*|Windows_NT) link_os=windows ;;
  *) link_os=other ;;
esac

bun --no-install "$DOTFILES/zsh/symlinks.ts" "${1:-apply}" --dotfiles "$DOTFILES" --os "$link_os"
