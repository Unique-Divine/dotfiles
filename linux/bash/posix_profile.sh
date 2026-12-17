#!/usr/bin/env bash
# Keep this file POSIX-compatible for login shells that source ~/.profile.

if [ -d "$HOME/bin" ]; then
  PATH="$HOME/bin:$PATH"
fi
if [ -d "$HOME/.local/bin" ]; then
  PATH="$HOME/.local/bin:$PATH"
fi
export PATH

[ ! -r "$HOME/.cargo/env" ] || . "$HOME/.cargo/env"
